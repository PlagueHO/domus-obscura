use super::primary_library::PrimaryLibraryDraft;
use super::{ConfigurationService, MAXIMUM, digest};
use crate::domain::Page;
use crate::infrastructure::store::StoreOpenMode;
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
pub struct BackupLibrariesDraft {
    pub expected_revision: String,
    pub backup_ids: Vec<i64>,
    pub additions: Vec<String>,
}

#[derive(Serialize, ts_rs::TS)]
pub struct BackupLibrariesPreview {
    pub draft: BackupLibrariesDraft,
    pub review_token: String,
    pub confirmation_paths: Vec<String>,
    pub scan_only_paths: Vec<String>,
}

#[derive(Deserialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
pub struct SaveBackupLibraries {
    pub request_id: String,
    pub draft: BackupLibrariesDraft,
    pub review_token: String,
    pub confirm_separation: bool,
}

#[derive(Serialize, ts_rs::TS)]
pub struct BackupLibrariesChange {
    pub id: i64,
    pub state: String,
    pub paths: Vec<String>,
    pub configuration_revision: Option<String>,
    pub last_error: Option<String>,
    pub waiting_reason: Option<String>,
    pub runtime_ready: bool,
    pub review_token: String,
    pub request_id: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BackupTarget {
    pub root_id: String,
    pub path: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BackupSetDraft {
    pub targets: Vec<BackupTarget>,
    pub previous_ids: Vec<i64>,
    pub request: BackupLibrariesDraft,
}

impl ConfigurationService {
    pub(crate) fn inspect_backup_libraries(
        &self,
        request: BackupLibrariesDraft,
    ) -> Result<BackupLibrariesPreview> {
        self.backup_candidate(request).map(|(preview, _)| preview)
    }

    pub(crate) fn save_backup_libraries(&self, request: SaveBackupLibraries) -> Result<i64> {
        self.require_editable()?;
        if request.request_id.is_empty()
            || request.request_id.len() > 64
            || !request
                .request_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        {
            return Err(Error::InvalidInput(
                "The backup request ID is invalid.".into(),
            ));
        }
        if let Some(id) = self
            .open_store(StoreOpenMode::ReadCurrent)?
            .backup_change_by_token(&request.request_id)?
        {
            let store = self.open_store(StoreOpenMode::ReadCurrent)?;
            let (body, expected, _) = store.primary_library_change_intent(id)?;
            let saved: PrimaryLibraryDraft = serde_json::from_str(&body)?;
            if saved.backup_set.as_ref().map(|set| &set.request) != Some(&request.draft)
                || digest(&serde_json::to_vec(&(&expected, &saved))?) != request.review_token
            {
                return Err(Error::Conflict(
                    "This request ID belongs to a different backup review.".into(),
                ));
            }
            return Ok(id);
        }
        let (preview, candidate) = self.backup_candidate(request.draft)?;
        if preview.review_token != request.review_token {
            return Err(Error::Conflict(
                "The folders changed. Check the backup list again.".into(),
            ));
        }
        if !preview.confirmation_paths.is_empty() && !request.confirm_separation {
            return Err(Error::InvalidInput(
                "Confirm the exact folder relationships before saving.".into(),
            ));
        }
        let store = self.open_store(StoreOpenMode::ReadCurrent)?;
        let targets = &candidate
            .backup_set
            .as_ref()
            .ok_or(Error::Internal("backup draft missing"))?
            .targets;
        let current = store.locations(Page::new(0, 100)?)?;
        let current_roots: BTreeSet<_> = current
            .iter()
            .filter(|location| location.kind == "backup")
            .map(|location| location.root.as_str())
            .collect();
        let selected_roots: BTreeSet<_> = targets
            .iter()
            .map(|target| format!("storage-root:{}", target.root_id))
            .collect();
        if current_roots == selected_roots.iter().map(String::as_str).collect() {
            return Err(Error::InvalidInput(
                "The backup list has no changes.".into(),
            ));
        }
        let primary = store.primary_library_selection()?;
        drop(store);
        let body = serde_json::to_string(&candidate)?;
        if body.len() as u64 > MAXIMUM {
            return Err(Error::InvalidInput(
                "The backup selection exceeds 16 KiB.".into(),
            ));
        }
        Ok(self
            .open_store(StoreOpenMode::Existing)?
            .approve_library_change(
                &body,
                self.active_revision(),
                primary,
                true,
                Some(&request.request_id),
            )?
            .id)
    }

    fn backup_candidate(
        &self,
        request: BackupLibrariesDraft,
    ) -> Result<(BackupLibrariesPreview, PrimaryLibraryDraft)> {
        self.require_editable()?;
        if self.active.paired_media.is_some() {
            return Err(Error::Conflict(
                "Backup changes require native host storage.".into(),
            ));
        }
        if request.expected_revision != self.active_revision() {
            return Err(Error::Conflict(
                "The configuration changed. Reload the backup list.".into(),
            ));
        }
        self.require_revision(
            self.active_revision(),
            &self.read_file(&self.directory()?)?.1,
        )?;
        if request.backup_ids.len() + request.additions.len() > 99 {
            return Err(Error::InvalidInput(
                "At most 99 backups can be selected.".into(),
            ));
        }
        let store = self.open_store(StoreOpenMode::ReadCurrent)?;
        let locations = store.locations(Page::new(0, 100)?)?;
        let primary = locations
            .iter()
            .find(|location| location.kind == "main")
            .ok_or_else(|| {
                Error::Conflict("Set a primary library before changing backups.".into())
            })?;
        let root_id = primary
            .root
            .strip_prefix("storage-root:")
            .ok_or_else(|| {
                Error::Conflict("Backup changes require a native primary library.".into())
            })?
            .to_owned();
        let mut targets = Vec::new();
        let mut roots = BTreeSet::new();
        let mut ids = BTreeSet::new();
        for id in &request.backup_ids {
            if !ids.insert(*id) {
                return Err(Error::InvalidInput(
                    "A backup is selected more than once.".into(),
                ));
            }
            let location = locations
                .iter()
                .find(|location| location.id == *id && location.kind == "backup")
                .ok_or_else(|| {
                    Error::Conflict("A selected backup is no longer configured.".into())
                })?;
            let root = location.root.strip_prefix("storage-root:").ok_or_else(|| {
                Error::Conflict("Backup changes require native host storage.".into())
            })?;
            roots.insert(root.to_owned());
            targets.push(BackupTarget {
                root_id: root.into(),
                path: location
                    .display_path
                    .clone()
                    .ok_or(Error::Internal("backup display path missing"))?,
            });
        }
        let previous_ids = locations
            .iter()
            .filter(|location| location.kind == "backup")
            .map(|location| location.id)
            .collect();
        let mut storage = self
            .active
            .storage
            .clone()
            .ok_or(Error::Internal("storage selection missing"))?;
        let mut confirmation_paths = BTreeSet::new();
        let mut scan_only_paths = Vec::new();
        let mut new_locations = 0;
        for path in &request.additions {
            let (preview, candidate) = self.library_candidate(path, true, true, Some(storage))?;
            if !roots.insert(candidate.root_id.clone()) {
                return Err(Error::InvalidInput(
                    "The same backup folder is selected more than once.".into(),
                ));
            }
            if store
                .primary_library_target(&format!("storage-root:{}", candidate.root_id))?
                .is_none()
            {
                new_locations += 1;
            }
            let client = crate::infrastructure::filesystem::FilesystemClient::new(
                candidate.storage.clone(),
                self.active_revision().into(),
            )?;
            for other in client.required_relationship_confirmations(&candidate.root_id)? {
                confirmation_paths.insert(other);
                confirmation_paths.insert(preview.path.clone());
            }
            if candidate
                .storage
                .roots
                .iter()
                .any(|root| root.root_id == candidate.root_id && root.scan_only)
            {
                scan_only_paths.push(preview.path.clone());
            }
            targets.push(BackupTarget {
                root_id: candidate.root_id,
                path: preview.path,
            });
            storage = candidate.storage;
        }
        targets.sort_by(|left, right| left.root_id.cmp(&right.root_id));
        if store.retained_library_count()? + new_locations > 100 {
            return Err(Error::InvalidInput(
                "At most 100 current and previous library folders can be retained.".into(),
            ));
        }
        let candidate = PrimaryLibraryDraft {
            path: "Backup libraries".into(),
            root_id,
            storage,
            backup: true,
            backup_set: Some(BackupSetDraft {
                targets,
                previous_ids,
                request: request.clone(),
            }),
        };
        let review_token = digest(&serde_json::to_vec(&(self.active_revision(), &candidate))?);
        self.require_revision(
            self.active_revision(),
            &self.read_file(&self.directory()?)?.1,
        )?;
        Ok((
            BackupLibrariesPreview {
                draft: request,
                review_token,
                confirmation_paths: confirmation_paths.into_iter().collect(),
                scan_only_paths,
            },
            candidate,
        ))
    }

    pub(crate) fn backup_change(&self, id: i64) -> Result<BackupLibrariesChange> {
        let store = self.open_store(StoreOpenMode::ReadCurrent)?;
        let change = store.primary_library_change(id)?;
        let (body, expected, _) = store.primary_library_change_intent(id)?;
        let candidate: PrimaryLibraryDraft = serde_json::from_str(&body)?;
        let review_token = digest(&serde_json::to_vec(&(&expected, &candidate))?);
        let request_id = store.backup_request_id(id)?;
        let backups = candidate
            .backup_set
            .ok_or_else(|| Error::InvalidInput("This is not a backup-list change.".into()))?;
        let waiting_reason = if change.state == "approved" {
            Some(
                store
                    .backup_wait_reason()?
                    .unwrap_or_else(|| "Waiting for safe activation.".into()),
            )
        } else {
            None
        };
        Ok(BackupLibrariesChange {
            id,
            state: change.state,
            paths: backups
                .targets
                .into_iter()
                .map(|target| target.path)
                .collect(),
            configuration_revision: change.configuration_revision,
            last_error: change.last_error,
            waiting_reason,
            runtime_ready: false,
            review_token,
            request_id,
        })
    }

    pub(crate) fn latest_backup_change(&self) -> Result<Option<BackupLibrariesChange>> {
        self.open_store(StoreOpenMode::ReadCurrent)?
            .latest_backup_change()?
            .map(|id| self.backup_change(id))
            .transpose()
    }

    /// Approval stays passive until idle. The state transition closes database admission.
    pub(crate) fn begin_idle_backup_change(&self) -> Result<Option<i64>> {
        let mut store = self.open_store(StoreOpenMode::Existing)?;
        let Some(id) = store.pending_backup_set()? else {
            return Ok(None);
        };
        if let Err(error) = self.require_editable().and_then(|()| {
            self.require_revision(
                self.active_revision(),
                &self.read_file(&self.directory()?)?.1,
            )
        }) {
            store.fail_primary_library_change(id, &error.to_string())?;
            return Ok(None);
        }
        if store.backup_wait_reason()?.is_some() {
            return Ok(None);
        }
        match store.begin_idle_backup_change(id) {
            Ok(true) => Ok(Some(id)),
            Ok(false) => Ok(None),
            Err(Error::Conflict(reason)) => {
                if let Err(error) = store.fail_primary_library_change(id, &reason)
                    && store.primary_library_change(id)?.state != "failed"
                {
                    return Err(error);
                }
                Ok(None)
            }
            Err(error) => Err(error),
        }
    }
}
