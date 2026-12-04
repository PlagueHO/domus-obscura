use super::primary_library::PrimaryLibraryDraft;
use super::{ConfigurationService, MAXIMUM, digest};
use crate::domain::Page;
use crate::infrastructure::filesystem::RelationshipConfirmation;
use crate::infrastructure::store::StoreOpenMode;
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
pub struct BackupLibrariesDraft {
    pub expected_revision: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub primary_path: Option<String>,
    pub backup_ids: Vec<i64>,
    pub additions: Vec<String>,
}

#[derive(Serialize, ts_rs::TS)]
pub struct BackupLibrariesPreview {
    pub draft: BackupLibrariesDraft,
    pub review_token: String,
    pub confirmations: Vec<RelationshipConfirmation>,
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
    // A different revision passed the current API and configured worker readiness checks.
    pub historical: bool,
    pub review_token: String,
    pub request_id: String,
    pub draft: BackupLibrariesDraft,
    pub scans: Vec<LibraryChangeScan>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryChangeScan {
    pub location_id: i64,
    pub state: String,
    pub last_error: Option<String>,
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
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub automatic_scans: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub primary: Option<BackupTarget>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous_primary: Option<i64>,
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
                "The folder request ID is invalid.".into(),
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
                    "This request ID belongs to a different folder review.".into(),
                ));
            }
            return Ok(id);
        }
        let (preview, candidate) = self.backup_candidate(request.draft)?;
        if preview.review_token != request.review_token {
            return Err(Error::Conflict(
                "The folders changed. Review the folder changes again.".into(),
            ));
        }
        if !preview.confirmations.is_empty() && !request.confirm_separation {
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
        if candidate
            .backup_set
            .as_ref()
            .is_some_and(|set| set.primary.is_none())
            && current_roots == selected_roots.iter().map(String::as_str).collect()
        {
            return Err(Error::InvalidInput(
                "The library folders have no changes.".into(),
            ));
        }
        let primary = store.primary_library_selection()?;
        drop(store);
        let body = serde_json::to_string(&candidate)?;
        if body.len() as u64 > MAXIMUM {
            return Err(Error::InvalidInput(
                "The folder selection exceeds 16 KiB.".into(),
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
                "Library folder changes require native host storage.".into(),
            ));
        }
        if request.expected_revision != self.active_revision() {
            return Err(Error::Conflict(
                "The configuration changed. Reload the library folders.".into(),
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
        let primary = locations.iter().find(|location| location.kind == "main");
        let active_storage = self
            .active
            .storage
            .as_ref()
            .ok_or(Error::Internal("storage selection missing"))?;
        let active_digest = active_storage.selection_digest()?;
        let mut storage = active_storage.clone();
        let mut confirmations = BTreeSet::new();
        let mut scan_only_paths = Vec::new();
        let mut new_locations = 0;
        let selected_primary = if let Some(path) = &request.primary_path {
            let (preview, candidate) = self.library_candidate(path, false, true, Some(storage))?;
            if store
                .primary_library_target(&format!("storage-root:{}", candidate.root_id))?
                .is_none()
            {
                new_locations += 1;
            }
            storage = candidate.storage;
            Some(BackupTarget {
                root_id: candidate.root_id,
                path: preview.path,
            })
        } else {
            None
        };
        let root_id = match &selected_primary {
            Some(target) => target.root_id.clone(),
            None => primary
                .and_then(|location| location.root.strip_prefix("storage-root:"))
                .ok_or_else(|| {
                    Error::Conflict("Select a native primary library before saving folders.".into())
                })?
                .to_owned(),
        };
        let mut targets = Vec::new();
        let mut roots = BTreeSet::from([root_id.clone()]);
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
            if !roots.insert(root.to_owned()) {
                return Err(Error::InvalidInput(
                    "The primary folder cannot also be a backup.".into(),
                ));
            }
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
            targets.push(BackupTarget {
                root_id: candidate.root_id,
                path: preview.path,
            });
            storage = candidate.storage;
        }
        let client = crate::infrastructure::filesystem::FilesystemClient::new(
            storage.clone(),
            self.active_revision().into(),
        )?;
        for target in selected_primary.iter().chain(
            targets
                .iter()
                .filter(|target| request.additions.contains(&target.path)),
        ) {
            for pair in client.required_relationship_confirmations(&target.root_id)? {
                let established = active_storage.topology_assurances.iter().any(|assurance| {
                    assurance.selection_digest == active_digest
                        && assurance.left.root_id == pair.left.root_id
                        && assurance.left.binding_revision == pair.left.binding_revision
                        && assurance.right.root_id == pair.right.root_id
                        && assurance.right.binding_revision == pair.right.binding_revision
                }) && [&pair.left, &pair.right].into_iter().all(|reviewed| {
                    let old = active_storage
                        .roots
                        .iter()
                        .find(|root| root.root_id == reviewed.root_id);
                    let new = storage
                        .roots
                        .iter()
                        .find(|root| root.root_id == reviewed.root_id);
                    old.zip(new).is_some_and(|(old, new)| {
                        old == new
                            && active_storage
                                .providers
                                .iter()
                                .find(|provider| provider.scope == old.provider_scope)
                                == storage
                                    .providers
                                    .iter()
                                    .find(|provider| provider.scope == new.provider_scope)
                    })
                });
                if !established {
                    confirmations.insert(pair);
                }
            }
            if client.media_scan_only(&target.root_id)? {
                scan_only_paths.push(target.path.clone());
            }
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
                automatic_scans: true,
                primary: selected_primary,
                previous_primary: primary.map(|location| location.id),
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
                confirmations: confirmations.into_iter().collect(),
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
            historical: false,
            review_token,
            request_id,
            draft: backups.request,
            scans: store.library_change_scans(id)?,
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
