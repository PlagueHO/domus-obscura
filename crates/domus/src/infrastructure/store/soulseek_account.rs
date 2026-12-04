use super::Store;
use crate::{Error, Result};
use rusqlite::{OptionalExtension, TransactionBehavior, params};

/// Only version and request metadata belong in SQLite, never credentials.
pub(crate) struct SavedSoulseekAccount {
    pub(crate) id: i64,
    pub(crate) identity: String,
    pub(crate) request_token: Option<String>,
}

impl SavedSoulseekAccount {
    pub(crate) fn file_name(&self) -> String {
        format!(".domus-soulseek-{}.credentials.json", self.id)
    }
}

impl Store {
    pub(crate) fn fail_preparing_soulseek_account(&self, id: i64) -> Result<()> {
        self.connection.execute(
            "UPDATE soulseek_account_changes SET state='failed',last_error='Account save did not complete. The previous account is unchanged.',completed_at=unixepoch()
             WHERE id=?1 AND state='preparing'",
            [id],
        )?;
        Ok(())
    }

    pub(crate) fn saved_soulseek_account_version(&self, id: i64) -> Result<SavedSoulseekAccount> {
        self.connection
            .query_row(
                "SELECT id,file_identity,request_token FROM soulseek_account_changes
             WHERE id=?1 AND state IN ('approved','active')",
                [id],
                |row| {
                    Ok(SavedSoulseekAccount {
                        id: row.get(0)?,
                        identity: row.get(1)?,
                        request_token: row.get(2)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| {
                Error::Conflict("The saved Soulseek account version is unavailable.".into())
            })
    }

    pub(crate) fn saved_soulseek_account(&self) -> Result<Option<SavedSoulseekAccount>> {
        let uncertain: bool = self.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM soulseek_account_changes WHERE state='activating')",
            [],
            |row| row.get(0),
        )?;
        if uncertain {
            return Err(Error::Conflict("An earlier account activation is unconfirmed. Recover the host configuration before saving another account.".into()));
        }
        Ok(self
            .connection
            .query_row(
                "SELECT id,file_identity,request_token FROM soulseek_account_changes
             WHERE state IN ('approved','active') ORDER BY id DESC LIMIT 1",
                [],
                |row| {
                    Ok(SavedSoulseekAccount {
                        id: row.get(0)?,
                        identity: row.get(1)?,
                        request_token: row.get(2)?,
                    })
                },
            )
            .optional()?)
    }

    pub(crate) fn soulseek_account_request(
        &self,
        token: &str,
    ) -> Result<Option<(i64, String, String, bool)>> {
        Ok(self.connection.query_row(
            "SELECT id,expected_revision,state,password_replaced FROM soulseek_account_changes WHERE request_token=?1",
            [token], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        ).optional()?)
    }

    /// The caller holds the cross-process account writer lock. An interrupted
    /// file is retained, but it never replaces the last fully saved account.
    pub(crate) fn reserve_soulseek_account_settings(
        &mut self,
        revision: &str,
        token: &str,
        password_replaced: bool,
    ) -> Result<i64> {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let blocked: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM soulseek_account_changes WHERE state='activating')
             OR (SELECT COUNT(*) FROM soulseek_account_changes)>=100",
            [],
            |row| row.get(0),
        )?;
        if blocked {
            return Err(Error::Conflict("Account recovery is required or the 100 retained account versions limit was reached. The saved account is unchanged.".into()));
        }
        transaction.execute(
            "UPDATE soulseek_account_changes SET state='failed',last_error='Interrupted before account save completed.',completed_at=unixepoch() WHERE state='preparing'",
            [],
        )?;
        transaction.execute(
            "INSERT INTO soulseek_account_changes(expected_revision,request_token,password_replaced) VALUES (?1,?2,?3)",
            params![revision,token,password_replaced],
        )?;
        let id = transaction.last_insert_rowid();
        transaction.commit()?;
        Ok(id)
    }

    pub(crate) fn soulseek_account_state(&self, id: i64) -> Result<String> {
        self.connection
            .query_row(
                "SELECT state FROM soulseek_account_changes WHERE id=?1",
                [id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| Error::InvalidInput("Soulseek account change was not found.".into()))
    }

    pub(crate) fn approve_soulseek_account(&self, id: i64, identity: &str) -> Result<()> {
        if self.connection.execute(
            "UPDATE soulseek_account_changes SET state='approved',file_identity=?2 WHERE id=?1 AND state='preparing'",
            params![id, identity],
        )? != 1 {
            return Err(Error::Conflict("The account save is no longer preparing.".into()));
        }
        Ok(())
    }

    pub(crate) fn soulseek_account_intent(&self, id: i64) -> Result<(String, Option<String>)> {
        Ok(self.connection.query_row(
            "SELECT expected_revision,file_identity FROM soulseek_account_changes WHERE id=?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?)
    }

    #[cfg(test)]
    pub(crate) fn begin_soulseek_account(&mut self, id: i64, revision: &str) -> Result<()> {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        super::primary_library::require_idle(&transaction)?;
        if transaction.execute(
            "UPDATE soulseek_account_changes SET state='activating',candidate_revision=?2 WHERE id=?1 AND state='approved'", params![id, revision],
        )? != 1 {
            return Err(Error::Conflict("The requested account change is no longer approved.".into()));
        }
        transaction.commit()?;
        Ok(())
    }

    pub(crate) fn complete_soulseek_account(&self, id: i64, revision: &str) -> Result<()> {
        if self.soulseek_account_state(id)? == "active" {
            return Ok(());
        }
        if self.connection.execute(
            "UPDATE soulseek_account_changes SET state='active',configuration_revision=?2,completed_at=unixepoch()
             WHERE id=?1 AND state='activating' AND candidate_revision=?2", params![id, revision],
        )? != 1 {
            return Err(Error::Conflict("The account has no matching activation approval.".into()));
        }
        Ok(())
    }
}
