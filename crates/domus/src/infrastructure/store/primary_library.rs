use super::{Store, native_roots};
use crate::domain::library::PrimaryLibraryChange;
use crate::infrastructure::filesystem::StorageRole;
use crate::{Error, Result};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};

#[derive(Debug, serde::Serialize, ts_rs::TS)]
pub struct LibraryFolderUpdate {
    pub id: i64,
    pub completed_at: i64,
}

fn current_primary(connection: &Connection) -> Result<Option<i64>> {
    Ok(connection
        .query_row(
            "SELECT id FROM locations WHERE kind='main' AND retired=0",
            [],
            |row| row.get(0),
        )
        .optional()?)
}

fn require_backup_baseline(connection: &Connection, expected: &[i64]) -> Result<()> {
    let current = connection
        .prepare("SELECT id FROM locations WHERE kind='backup' AND retired=0 ORDER BY id")?
        .query_map([], |row| row.get::<_, i64>(0))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    if current != expected {
        return Err(Error::Conflict(
            "The backup list changed. Reload it before saving or applying changes.".into(),
        ));
    }
    Ok(())
}

pub(super) fn require_idle(connection: &Connection) -> Result<()> {
    let unfinished: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM jobs WHERE state NOT IN ('complete','cancelled'))
         OR EXISTS(SELECT 1 FROM worker_requests WHERE state!='complete')
         OR EXISTS(SELECT 1 FROM scans WHERE status='running')
         OR EXISTS(SELECT 1 FROM recovery_operations WHERE state!='complete')
         OR EXISTS(SELECT 1 FROM scratch_cleanup_admissions s WHERE NOT EXISTS(
            SELECT 1 FROM recovery_operations o WHERE o.entry_id=s.run_id*8+1 AND o.state='complete'))
         OR EXISTS(SELECT 1 FROM publication_replacement_journal
            WHERE state NOT IN ('published','restored','planned'))
         OR EXISTS(SELECT 1 FROM transfer_files WHERE state IN ('submitting','active'))",
        [],
        |row| row.get(0),
    )?;
    if unfinished {
        return Err(Error::Conflict(
            "Finish, cancel, or recover pending jobs, scans, and recovery work before changing host settings.".into(),
        ));
    }
    Ok(())
}

impl Store {
    pub(crate) fn library_folder_updates(
        &mut self,
        page: crate::domain::Page,
        active_revision: &str,
        runtime_ready: bool,
    ) -> Result<Vec<LibraryFolderUpdate>> {
        let behavior = if runtime_ready {
            TransactionBehavior::Immediate
        } else {
            TransactionBehavior::Deferred
        };
        let transaction = self.connection.transaction_with_behavior(behavior)?;
        if runtime_ready {
            transaction.execute(
                "UPDATE primary_library_changes
                 SET activation_confirmed_at=COALESCE(activation_confirmed_at, unixepoch())
                 WHERE state='active' AND request_token IS NOT NULL AND completed_at IS NOT NULL
                   AND configuration_revision=?1",
                [active_revision],
            )?;
        }
        let updates = transaction
            .prepare(
                "SELECT id, completed_at FROM primary_library_changes
             WHERE state='active' AND request_token IS NOT NULL AND completed_at IS NOT NULL
             AND (?1=0 OR id<?1) AND (configuration_revision<>?2 OR activation_confirmed_at IS NOT NULL)
             ORDER BY id DESC LIMIT ?3",
            )?
            .query_map(
                params![page.after(), active_revision, page.limit()],
                |row| {
                    Ok(LibraryFolderUpdate {
                        id: row.get(0)?,
                        completed_at: row.get(1)?,
                    })
                },
            )?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        transaction.commit()?;
        Ok(updates)
    }

    pub(crate) fn primary_library_target(&self, root: &str) -> Result<Option<i64>> {
        let id = self
            .connection
            .query_row("SELECT id FROM locations WHERE root=?1", [root], |row| {
                row.get(0)
            })
            .optional()?;
        if id.is_none() {
            let count: i64 =
                self.connection
                    .query_row("SELECT COUNT(*) FROM locations", [], |row| row.get(0))?;
            if count >= 100 {
                return Err(Error::Conflict(
                    "At most 100 current and previous library folders can be retained.".into(),
                ));
            }
        }
        Ok(id)
    }

    pub(crate) fn primary_library_selection(&self) -> Result<Option<i64>> {
        current_primary(&self.connection)
    }

    pub(crate) fn require_primary_library_idle(&self) -> Result<()> {
        require_idle(&self.connection)
    }

    pub(crate) fn approve_primary_library_change(
        &mut self,
        body: &str,
        revision: &str,
        previous: Option<i64>,
    ) -> Result<PrimaryLibraryChange> {
        self.approve_library_change(body, revision, previous, false, None)
    }

    pub(crate) fn approve_library_change(
        &mut self,
        body: &str,
        revision: &str,
        previous: Option<i64>,
        wait: bool,
        token: Option<&str>,
    ) -> Result<PrimaryLibraryChange> {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if let Some(token) = token {
            let existing: Option<i64> = transaction
                .query_row(
                    "SELECT id FROM primary_library_changes WHERE request_token=?1",
                    [token],
                    |row| row.get(0),
                )
                .optional()?;
            if let Some(id) = existing {
                let saved: (String, String) = transaction.query_row(
                    "SELECT body,expected_revision FROM primary_library_changes WHERE id=?1",
                    [id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )?;
                if saved.0 != body || saved.1 != revision {
                    return Err(Error::Conflict(
                        "This request ID belongs to a different folder review.".into(),
                    ));
                }
                transaction.commit()?;
                return self.primary_library_change(id);
            }
        }
        if !wait {
            require_idle(&transaction)?;
        }
        let account_pending: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM soulseek_account_changes WHERE state='activating')",
            [],
            |row| row.get(0),
        )?;
        if account_pending {
            return Err(Error::Conflict("Finish or cancel the pending Soulseek account change before changing library folders.".into()));
        }
        if current_primary(&transaction)? != previous {
            return Err(Error::Conflict(
                "The primary library changed. Review the location again.".into(),
            ));
        }
        if wait {
            let expected: Vec<i64> = serde_json::from_str::<serde_json::Value>(body)?["backup_set"]
                ["previous_ids"]
                .as_array()
                .ok_or(Error::Internal("backup baseline missing"))?
                .iter()
                .map(|value| value.as_i64().ok_or(Error::Internal("backup ID invalid")))
                .collect::<Result<_>>()?;
            require_backup_baseline(&transaction, &expected)?;
        }
        let pending: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM primary_library_changes
             WHERE state IN ('approved','activating'))",
            [],
            |row| row.get(0),
        )?;
        if pending {
            return Err(Error::Conflict(
                "A library folder change is already pending. Check its result before retrying."
                    .into(),
            ));
        }
        transaction.execute(
            "INSERT INTO primary_library_changes(body,expected_revision,previous_location_id,request_token)
             VALUES (?1,?2,?3,?4)",
            params![body, revision, previous, token],
        )?;
        let id = transaction.last_insert_rowid();
        transaction.commit()?;
        self.primary_library_change(id)
    }

    pub fn primary_library_change(&self, id: i64) -> Result<PrimaryLibraryChange> {
        Ok(self.connection.query_row(
            "SELECT id,state,location_id,configuration_revision,last_error,json_extract(body,'$.path')
             FROM primary_library_changes WHERE id=?1",
            [id],
            |row| {
                Ok(PrimaryLibraryChange {
                    id: row.get(0)?,
                    path: row.get(5)?,
                    state: row.get(1)?,
                    location_id: row.get(2)?,
                    configuration_revision: row.get(3)?,
                    last_error: row.get(4)?,
                })
            },
        )?)
    }

    pub(crate) fn pending_primary_library_change(&self) -> Result<Option<i64>> {
        Ok(self.pending_library_change()?.map(|(id, _, _)| id))
    }

    pub(crate) fn pending_library_change(&self) -> Result<Option<(i64, bool, bool)>> {
        Ok(self
            .connection
            .query_row(
                "SELECT id, COALESCE(json_extract(body,'$.backup'),0),
                 COALESCE(json_type(body,'$.backup_set')='object',0)
                 FROM primary_library_changes WHERE state IN ('approved','activating')",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?)
    }

    pub(crate) fn pending_backup_set(&self) -> Result<Option<i64>> {
        Ok(self
            .connection
            .query_row(
                "SELECT id FROM primary_library_changes
             WHERE state='approved' AND json_type(body,'$.backup_set')='object'",
                [],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub(crate) fn backup_change_by_token(&self, token: &str) -> Result<Option<i64>> {
        Ok(self
            .connection
            .query_row(
                "SELECT id FROM primary_library_changes WHERE request_token=?1",
                [token],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub(crate) fn backup_request_id(&self, id: i64) -> Result<String> {
        Ok(self.connection.query_row(
            "SELECT request_token FROM primary_library_changes WHERE id=?1",
            [id],
            |row| row.get(0),
        )?)
    }

    pub(crate) fn latest_backup_change(&self) -> Result<Option<i64>> {
        Ok(self.connection.query_row(
            "SELECT id FROM primary_library_changes WHERE request_token IS NOT NULL ORDER BY id DESC LIMIT 1",
            [], |row| row.get(0),
        ).optional()?)
    }

    pub(crate) fn backup_wait_reason(&self) -> Result<Option<String>> {
        let (jobs, requests, scans, recovery, cleanup, publications, transfers):
            (i64, i64, i64, i64, i64, i64, i64) = self.connection.query_row(
            "SELECT (SELECT count(*) FROM jobs WHERE state NOT IN ('complete','cancelled')),
             (SELECT count(*) FROM worker_requests WHERE state!='complete'),
             (SELECT count(*) FROM scans WHERE status='running'),
             (SELECT count(*) FROM recovery_operations WHERE state!='complete'),
             (SELECT count(*) FROM scratch_cleanup_admissions s WHERE NOT EXISTS(
               SELECT 1 FROM recovery_operations o WHERE o.entry_id=s.run_id*8+1 AND o.state='complete')),
             (SELECT count(*) FROM publication_replacement_journal
               WHERE state NOT IN ('published','restored','planned')),
             (SELECT count(*) FROM transfer_files WHERE state IN ('submitting','active'))",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?)),
        )?;
        match require_idle(&self.connection) {
            Ok(()) => Ok(None),
            Err(Error::Conflict(_)) => Ok(Some(format!(
                "Waiting for unfinished work: {jobs} jobs, {requests} worker requests, {scans} scans, {recovery} recovery operations, {cleanup} cleanup operations, {publications} publications, {transfers} transfers. Failed, paused, or interrupted work needs an explicit finish, cancellation, or recovery."
            ))),
            Err(error) => Err(error),
        }
    }

    pub(crate) fn library_location_retired(&self, id: i64) -> Result<bool> {
        Ok(self.connection.query_row(
            "SELECT retired=1 AND kind='backup' FROM locations WHERE id=?1",
            [id],
            |row| row.get(0),
        )?)
    }

    pub(crate) fn retained_library_count(&self) -> Result<i64> {
        Ok(self
            .connection
            .query_row("SELECT count(*) FROM locations", [], |row| row.get(0))?)
    }

    pub(crate) fn validate_backup_targets(
        &self,
        targets: &crate::infrastructure::server::configuration::BackupSetDraft,
    ) -> Result<()> {
        require_backup_baseline(&self.connection, &targets.previous_ids)?;
        let filesystem = self
            .filesystem
            .as_ref()
            .ok_or(Error::Internal("selected filesystem missing"))?;
        let mut additions = 0;
        for target in targets.primary.iter().chain(&targets.targets) {
            let existing =
                self.primary_library_target(&format!("storage-root:{}", target.root_id))?;
            if existing.is_none() {
                additions += 1;
            }
            if targets
                .primary
                .as_ref()
                .is_some_and(|primary| primary.root_id == target.root_id)
                || existing.is_none()
                || existing
                    .map(|id| self.library_location_retired(id))
                    .transpose()?
                    .unwrap_or(false)
            {
                let _lease = filesystem.open(&target.root_id, StorageRole::Media)?;
            }
        }
        if self.retained_library_count()? + additions > 100 {
            return Err(Error::Conflict(
                "At most 100 current and previous library folders can be retained.".into(),
            ));
        }
        Ok(())
    }

    pub(crate) fn require_active_backup_set(
        &self,
        id: i64,
        draft: &crate::infrastructure::server::configuration::BackupSetDraft,
        primary: Option<i64>,
    ) -> Result<()> {
        let change = self.primary_library_change(id)?;
        let expected_primary = if draft.primary.is_some() {
            change.location_id
        } else {
            primary
        };
        if change.state != "active"
            || current_primary(&self.connection)? != expected_primary
            || expected_primary.is_none()
        {
            return Err(Error::Conflict(
                "The backup change is not active on this host.".into(),
            ));
        }
        if let Some(target) = &draft.primary {
            let actual: String = self.connection.query_row(
                "SELECT root FROM locations WHERE id=?1 AND kind='main' AND retired=0",
                [expected_primary],
                |row| row.get(0),
            )?;
            if actual != format!("storage-root:{}", target.root_id) {
                return Err(Error::Conflict(
                    "The primary selection differs from its approval.".into(),
                ));
            }
        }
        let mut actual = self
            .connection
            .prepare("SELECT root FROM locations WHERE kind='backup' AND retired=0 ORDER BY root")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let mut expected: Vec<_> = draft
            .targets
            .iter()
            .map(|target| format!("storage-root:{}", target.root_id))
            .collect();
        actual.sort();
        expected.sort();
        if actual != expected {
            return Err(Error::Conflict(
                "The backup selection differs from its saved approval.".into(),
            ));
        }
        Ok(())
    }

    /// Native registration authority is checked before the atomic membership update.
    pub(crate) fn activate_backup_set(
        &mut self,
        id: i64,
        draft: &crate::infrastructure::server::configuration::BackupSetDraft,
        revision: &str,
    ) -> Result<()> {
        let saved = self.primary_library_change(id)?;
        let (_, _, primary) = self.primary_library_change_intent(id)?;
        if saved.state == "active" {
            return self.require_active_backup_set(id, draft, primary);
        }
        if saved.state != "activating" {
            return Err(Error::Conflict(
                "The backup change has no activation approval.".into(),
            ));
        }
        let filesystem = self
            .filesystem
            .as_ref()
            .ok_or(Error::Internal("selected filesystem is missing"))?;
        let mut registrations = Vec::new();
        let mut leases = Vec::new();
        for target in draft.primary.iter().chain(&draft.targets) {
            let root = format!("storage-root:{}", target.root_id);
            if let Some(location) = self.primary_library_target(&root)?
                && !draft
                    .primary
                    .as_ref()
                    .is_some_and(|primary| primary.root_id == target.root_id)
                && !self.library_location_retired(location)?
            {
                continue;
            }
            leases.push(filesystem.open(&target.root_id, StorageRole::Media)?);
            registrations.push((
                root,
                native_roots::SavedRoot::Logical(
                    filesystem.binding(&target.root_id, StorageRole::Media)?,
                ),
            ));
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_idle(&transaction)?;
        if current_primary(&transaction)? != primary
            || (primary.is_none() && draft.primary.is_none())
        {
            return Err(Error::Conflict("The primary library changed.".into()));
        }
        require_backup_baseline(&transaction, &draft.previous_ids)?;
        for (root, binding) in &registrations {
            native_roots::register(
                &transaction,
                root,
                "media",
                binding,
                self.filesystem.as_deref(),
                self.paired_media.as_deref(),
            )?;
        }
        transaction.execute(
            "UPDATE locations SET retired=1 WHERE kind='backup' AND retired=0",
            [],
        )?;
        let mut scan_ids = Vec::new();
        let active_primary = if let Some(target) = &draft.primary {
            transaction.execute(
                "UPDATE locations SET retired=1 WHERE kind='main' AND retired=0",
                [],
            )?;
            let root = format!("storage-root:{}", target.root_id);
            let existing: Option<i64> = transaction
                .query_row("SELECT id FROM locations WHERE root=?1", [&root], |row| {
                    row.get(0)
                })
                .optional()?;
            let location = if let Some(location) = existing {
                transaction.execute(
                    "UPDATE locations SET kind='main',retired=0 WHERE id=?1",
                    [location],
                )?;
                location
            } else {
                transaction.execute(
                    "INSERT INTO locations(root,kind) VALUES (?1,'main')",
                    [&root],
                )?;
                transaction.last_insert_rowid()
            };
            scan_ids.push(location);
            Some(location)
        } else {
            primary
        };
        for target in &draft.targets {
            let root = format!("storage-root:{}", target.root_id);
            let existing: Option<i64> = transaction
                .query_row(
                    "SELECT id FROM locations WHERE root=?1 AND kind='backup'",
                    [&root],
                    |row| row.get(0),
                )
                .optional()?;
            if let Some(location) = existing {
                transaction.execute("UPDATE locations SET retired=0 WHERE id=?1", [location])?;
                if !draft.previous_ids.contains(&location) {
                    scan_ids.push(location);
                }
            } else {
                let count: i64 =
                    transaction
                        .query_row("SELECT COUNT(*) FROM locations", [], |row| row.get(0))?;
                if count >= 100 {
                    return Err(Error::Conflict(
                        "At most 100 current and previous library folders can be retained.".into(),
                    ));
                }
                transaction.execute(
                    "INSERT INTO locations(root,kind) VALUES (?1,'backup')",
                    [&root],
                )?;
                scan_ids.push(transaction.last_insert_rowid());
            }
        }
        if transaction.execute(
            "UPDATE primary_library_changes SET state='active',location_id=?2,
             configuration_revision=?3,completed_at=unixepoch() WHERE id=?1 AND state='activating'",
            params![id, active_primary, revision],
        )? != 1
        {
            return Err(Error::Conflict("The backup activation changed.".into()));
        }
        if draft.automatic_scans {
            for location in scan_ids {
                transaction.execute(
                    "INSERT INTO library_change_scans(change_id,location_id) VALUES (?1,?2)",
                    params![id, location],
                )?;
            }
        }
        transaction.commit()?;
        drop(leases);
        Ok(())
    }

    pub(crate) fn library_change_scans(
        &self,
        change_id: i64,
    ) -> Result<Vec<crate::infrastructure::server::configuration::LibraryChangeScan>> {
        let mut statement = self.connection.prepare(
            "SELECT s.location_id,COALESCE(w.state,s.state),COALESCE(w.last_error,s.last_error)
             FROM library_change_scans s LEFT JOIN worker_requests w ON w.id=s.request_id
             WHERE s.change_id=?1 ORDER BY s.location_id LIMIT 100",
        )?;
        Ok(statement
            .query_map([change_id], |row| {
                Ok(
                    crate::infrastructure::server::configuration::LibraryChangeScan {
                        location_id: row.get(0)?,
                        state: row.get(1)?,
                        last_error: row.get(2)?,
                    },
                )
            })?
            .collect::<std::result::Result<_, _>>()?)
    }

    pub(crate) fn primary_library_change_intent(
        &self,
        id: i64,
    ) -> Result<(String, String, Option<i64>)> {
        Ok(self.connection.query_row(
            "SELECT body,expected_revision,previous_location_id FROM primary_library_changes WHERE id=?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?)
    }

    pub(crate) fn begin_primary_library_change(&mut self, id: i64) -> Result<()> {
        self.begin_library_change(id, false).map(|_| ())
    }

    pub(crate) fn begin_idle_backup_change(&mut self, id: i64) -> Result<bool> {
        self.begin_library_change(id, true)
    }

    fn begin_library_change(&mut self, id: i64, wait: bool) -> Result<bool> {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        match require_idle(&transaction) {
            Ok(()) => {}
            Err(Error::Conflict(_)) if wait => return Ok(false),
            Err(error) => return Err(error),
        }
        let intent: Option<(Option<i64>, String)> = transaction
            .query_row(
                "SELECT previous_location_id,body FROM primary_library_changes
             WHERE id=?1 AND state='approved'",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let Some((previous, body)) = intent else {
            if wait {
                return Ok(false);
            }
            return Err(Error::Conflict(
                "The saved library change is no longer approved.".into(),
            ));
        };
        if current_primary(&transaction)? != previous {
            return Err(Error::Conflict("The primary library changed.".into()));
        }
        let body: serde_json::Value = serde_json::from_str(&body)?;
        if body["backup_set"].is_object() {
            let backups: crate::infrastructure::server::configuration::BackupSetDraft =
                serde_json::from_value(body["backup_set"].clone())?;
            require_backup_baseline(&transaction, &backups.previous_ids)?;
        }
        transaction.execute(
            "UPDATE primary_library_changes SET state='activating' WHERE id=?1",
            [id],
        )?;
        transaction.commit()?;
        Ok(true)
    }

    pub(crate) fn fail_primary_library_change(&self, id: i64, error: &str) -> Result<()> {
        if self.connection.execute(
            "UPDATE primary_library_changes SET state='failed',last_error=?2,completed_at=unixepoch()
             WHERE id=?1 AND state IN ('approved','activating')",
            params![id, error],
        )? != 1
        {
            return Err(Error::Conflict(
                "The library folder change is no longer pending.".into(),
            ));
        }

        Ok(())
    }

    pub(crate) fn cancel_primary_library_change(&self, id: i64) -> Result<PrimaryLibraryChange> {
        if self.connection.execute(
            "UPDATE primary_library_changes SET state='failed',last_error='Cancelled before activation.',
             completed_at=unixepoch() WHERE id=?1 AND state='approved'",
            [id],
        )? != 1 {
            return Err(Error::Conflict("Only a saved change that has not started can be cancelled.".into()));
        }
        self.primary_library_change(id)
    }

    pub(crate) fn library_activation_matches(
        &self,
        root_id: &str,
        location_id: Option<i64>,
        previous: Option<i64>,
        backup: bool,
    ) -> Result<bool> {
        let Some(id) = location_id else {
            return Ok(false);
        };
        let primary = if backup { previous } else { location_id };
        if self.primary_library_selection()? != primary || primary.is_none() {
            return Ok(false);
        }
        Ok(self.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM locations WHERE id=?1 AND root=?2 AND kind=?3 AND retired=0)",
            params![id, format!("storage-root:{root_id}"), if backup { "backup" } else { "main" }],
            |row| row.get(0),
        )?)
    }

    /// Registration authority and native I/O are prepared before the transaction.
    /// Old locations and bindings remain available to history and recovery.
    pub(crate) fn activate_primary_library(
        &mut self,
        change_id: i64,
        root_id: &str,
        revision: &str,
        backup: bool,
    ) -> Result<()> {
        let saved = self.primary_library_change(change_id)?;
        let (_, _, previous) = self.primary_library_change_intent(change_id)?;
        if saved.state == "active" {
            if !self.library_activation_matches(root_id, saved.location_id, previous, backup)? {
                return Err(Error::Conflict(
                    "The saved library folder activation differs from this host.".into(),
                ));
            }
            return Ok(());
        }
        if saved.state != "activating" {
            return Err(Error::Conflict(
                "The library folder has no matching activation approval.".into(),
            ));
        }
        let filesystem = self
            .filesystem
            .as_ref()
            .ok_or(Error::Internal("selected filesystem is missing"))?;
        let lease = filesystem.open(root_id, StorageRole::Media)?;
        let binding =
            native_roots::SavedRoot::Logical(filesystem.binding(root_id, StorageRole::Media)?);
        let root = binding.key("");
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_idle(&transaction)?;
        if current_primary(&transaction)? != previous || (backup && previous.is_none()) {
            return Err(Error::Conflict("The primary library changed.".into()));
        }
        let existing: Option<i64> = transaction
            .query_row("SELECT id FROM locations WHERE root=?1", [&root], |row| {
                row.get(0)
            })
            .optional()?;
        if backup && existing.is_some() {
            return Err(Error::Conflict(
                "This folder already has a library location.".into(),
            ));
        }
        native_roots::register(
            &transaction,
            &root,
            "media",
            &binding,
            self.filesystem.as_deref(),
            self.paired_media.as_deref(),
        )?;
        if !backup {
            transaction.execute(
                "UPDATE locations SET retired=1 WHERE kind='main' AND retired=0",
                [],
            )?;
        }
        let location_id = if let Some(id) = existing {
            transaction.execute(
                "UPDATE locations SET kind='main',retired=0 WHERE id=?1",
                [id],
            )?;
            id
        } else {
            let count: i64 =
                transaction.query_row("SELECT COUNT(*) FROM locations", [], |row| row.get(0))?;
            if count >= 100 {
                return Err(Error::Conflict(
                    "At most 100 current and previous library folders can be retained.".into(),
                ));
            }
            transaction.execute(
                "INSERT INTO locations(root,kind) VALUES (?1,?2)",
                params![root, if backup { "backup" } else { "main" }],
            )?;
            transaction.last_insert_rowid()
        };
        if !backup {
            transaction.execute(
                "UPDATE library_scan_schedule SET last_request=NULL,last_error=NULL,
             next_due=(SELECT CASE WHEN interval_minutes IS NULL THEN NULL
                 ELSE unixepoch()+interval_minutes*60 END
                 FROM library_scan_settings ORDER BY version DESC LIMIT 1) WHERE id=1",
                [],
            )?;
        }
        if transaction.execute(
            "UPDATE primary_library_changes SET state='active',location_id=?2,
             configuration_revision=?3,completed_at=unixepoch()
             WHERE id=?1 AND state='activating'",
            params![change_id, location_id, revision],
        )? != 1
        {
            return Err(Error::Conflict(
                "The library folder activation changed.".into(),
            ));
        }
        transaction.commit()?;
        drop(lease);
        Ok(())
    }
}
