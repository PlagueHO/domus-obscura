use super::{ConfigurationService, digest};
use crate::infrastructure::filesystem::{native_file_identity, sync_directory};
use crate::infrastructure::permissions::FilePermissions;
use crate::infrastructure::store::{SavedSoulseekAccount, Store, StoreOpenMode};
use crate::infrastructure::worker::read_saved_credentials;
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SoulseekAccountSelection {
    pub(super) change_id: i64,
    pub(super) credentials_file: PathBuf,
}

/// Passwords are write-only. None retains the password from the reviewed version.
#[derive(Deserialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
pub struct SaveSoulseekAccount {
    pub expected_revision: String,
    pub request_token: String,
    pub username: String,
    pub password: Option<String>,
}

impl Drop for SaveSoulseekAccount {
    fn drop(&mut self) {
        std::mem::take(&mut self.username).into_bytes().fill(0);
        if let Some(password) = self.password.take() {
            password.into_bytes().fill(0);
        }
    }
}

#[derive(Serialize, ts_rs::TS)]
pub struct SoulseekAccountStatus {
    pub available: bool,
    pub reason: Option<String>,
    pub configured: bool,
    pub username: Option<String>,
    pub revision: String,
    pub request_token: Option<String>,
}

impl ConfigurationService {
    fn soulseek_account_revision(&self, account: Option<&SavedSoulseekAccount>) -> String {
        digest(
            format!(
                "{}:{}:{}",
                self.active_revision(),
                account.map_or(0, |account| account.id),
                account.map_or("", |account| account.identity.as_str()),
            )
            .as_bytes(),
        )
    }

    /// Reads only local saved settings. It never logs in or reports connection evidence.
    pub(crate) fn soulseek_account_status(&self) -> Result<SoulseekAccountStatus> {
        let reason = self
            .require_editable()
            .and_then(|()| {
                self.require_revision(
                    self.active_revision(),
                    &self.read_file(&self.directory()?)?.1,
                )
            })
            .err()
            .map(|error| error.to_string());
        let store = self.open_store(StoreOpenMode::ReadCurrent)?;
        let account = store.saved_soulseek_account()?;
        let username = account
            .as_ref()
            .map(|account| {
                let mut credentials = read_saved_credentials(&store.source(), account)?;
                Ok::<_, Error>(std::mem::take(&mut credentials.username))
            })
            .transpose()?;
        Ok(SoulseekAccountStatus {
            available: reason.is_none(),
            reason,
            configured: account.is_some(),
            username,
            revision: self.soulseek_account_revision(account.as_ref()),
            request_token: account.and_then(|account| account.request_token),
        })
    }

    /// Commits a new private account version without changing startup JSON,
    /// stopping work, making a connection, or mutating an existing credential file.
    pub(crate) fn save_soulseek_account(
        &self,
        request: SaveSoulseekAccount,
    ) -> Result<SoulseekAccountStatus> {
        self.require_editable()?;
        if request.request_token.len() != 32
            || !request
                .request_token
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit())
        {
            return Err(Error::InvalidInput(
                "Account save request ID must contain 32 hexadecimal characters.".into(),
            ));
        }
        let directory = self.directory()?;
        self.require_revision(self.active_revision(), &self.read_file(&directory)?.1)?;
        FilePermissions::current()?.check(&directory.directory_file()?, true)?;
        let mut store = self.open_store(StoreOpenMode::Existing)?;
        let _writer = store.source().state_lock("soulseek-account-settings")?;
        if let Some((id, revision, state, password_replaced)) =
            store.soulseek_account_request(&request.request_token)?
        {
            if revision != request.expected_revision
                || password_replaced != request.password.is_some()
                || !matches!(state.as_str(), "approved" | "active")
            {
                return Err(Error::Conflict("This account save request did not complete or belongs to another review. Refresh settings before saving again.".into()));
            }
            let saved = store.saved_soulseek_account_version(id)?;
            let credentials = read_saved_credentials(&store.source(), &saved)?;
            let matches = request.username == credentials.username
                && request
                    .password
                    .as_ref()
                    .is_none_or(|password| password == &credentials.password);
            if !matches {
                return Err(Error::Conflict(
                    "This request ID belongs to different account values.".into(),
                ));
            }
            return self.soulseek_account_status();
        }
        let account = store.saved_soulseek_account()?;
        if request.expected_revision != self.soulseek_account_revision(account.as_ref()) {
            return Err(Error::Conflict(
                "The saved account changed. Refresh settings before saving your changes.".into(),
            ));
        }
        let retained = if request.password.is_none() {
            account
                .as_ref()
                .map(|account| read_saved_credentials(&store.source(), account))
                .transpose()?
        } else {
            None
        };
        let password = request
            .password
            .as_deref()
            .or_else(|| {
                retained
                    .as_ref()
                    .map(|credentials| credentials.password.as_str())
            })
            .ok_or_else(|| {
                Error::InvalidInput("Enter a password for the first account save.".into())
            })?;
        crate::infrastructure::soulseek::validate_credentials(&request.username, password)?;
        let id = store.reserve_soulseek_account_settings(
            &request.expected_revision,
            &request.request_token,
            request.password.is_some(),
        )?;
        let result = (|| {
            use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
            use std::io::Write;
            #[derive(Serialize)]
            struct CredentialFile<'a> {
                username: &'a str,
                password: &'a str,
            }
            let mut bytes = serde_json::to_vec(&CredentialFile {
                username: &request.username,
                password,
            })?;
            let result = (|| {
                let mut options = cap_std::fs::OpenOptions::new();
                options
                    .write(true)
                    .create_new(true)
                    .follow(FollowSymlinks::No);
                #[cfg(unix)]
                {
                    use cap_std::fs::OpenOptionsExt;
                    options.mode(0o600);
                }
                let name = format!(".domus-soulseek-{id}.credentials.json");
                let mut file = directory.open_with(name, &options)?.into_std();
                FilePermissions::current()?.check(&file, true)?;
                file.write_all(&bytes)?;
                file.sync_all()?;
                let identity = native_file_identity(&file)?;
                sync_directory(&directory)?;
                self.require_editable()?;
                self.require_revision(self.active_revision(), &self.read_file(&directory)?.1)?;
                if request.expected_revision
                    != self.soulseek_account_revision(store.saved_soulseek_account()?.as_ref())
                {
                    return Err(Error::Conflict(
                        "The account changed during Save. The previous account is unchanged."
                            .into(),
                    ));
                }
                store.approve_soulseek_account(id, &identity)
            })();
            bytes.fill(0);
            result
        })();
        if result.is_err() {
            store.fail_preparing_soulseek_account(id)?;
        }
        result?;
        self.soulseek_account_status()
    }

    /// Retained startup references are recovered only against their exact
    /// published configuration. New account saves never use this legacy path.
    pub(crate) fn activate_configured_soulseek_account(&self, store: &Store) -> Result<()> {
        if let Some(selection) = &self.active.soulseek_account {
            self.require_soulseek_account_reference(selection)?;
            let saved = store.soulseek_account_intent(selection.change_id)?.1;
            let file = self.directory()?.open_file(std::ffi::OsStr::new(&format!(
                ".domus-soulseek-{}.credentials.json",
                selection.change_id
            )))?;
            FilePermissions::current()?.check(&file, true)?;
            if saved.as_deref() != Some(native_file_identity(&file)?.as_str()) {
                return Err(Error::Conflict(
                    "The retained account file was replaced.".into(),
                ));
            }
            store.complete_soulseek_account(selection.change_id, self.active_revision())?;
        }
        Ok(())
    }

    pub(crate) fn require_configured_soulseek_account(&self, store: &Store) -> Result<()> {
        if let Some(selection) = &self.active.soulseek_account {
            self.require_soulseek_account_reference(selection)?;
            if store.soulseek_account_state(selection.change_id)? != "active" {
                return Err(Error::Conflict(
                    "Recover the retained account activation before starting a worker.".into(),
                ));
            }
        }
        Ok(())
    }

    pub(super) fn require_soulseek_account_reference(
        &self,
        selection: &SoulseekAccountSelection,
    ) -> Result<()> {
        let expected = self
            .path
            .parent()
            .ok_or(Error::Internal("configuration parent missing"))?
            .join(format!(
                ".domus-soulseek-{}.credentials.json",
                selection.change_id
            ));
        if selection.change_id <= 0 || selection.credentials_file != expected {
            return Err(Error::Conflict(
                "The account file reference differs from its approval.".into(),
            ));
        }
        Ok(())
    }
}
