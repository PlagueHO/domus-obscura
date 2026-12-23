use super::*;
use crate::domain::Page;
use crate::infrastructure::server::configuration::{
    BackupLibrariesDraft, SaveBackupLibraries, SelectPrimaryLibrary,
};
use crate::infrastructure::store::StoreOpenMode;
use std::collections::BTreeSet;

fn primary(source: ConfigurationService, path: &Path) -> TestResult<ConfigurationService> {
    let preview = source.inspect_primary_library(path.to_str().ok_or("path")?, false)?;
    let change = source.approve_primary_library(SelectPrimaryLibrary {
        path: preview.path,
        expected_revision: preview.expected_revision,
        previous_location_id: preview.previous_location_id,
        review_token: preview.review_token,
        confirm_separation: true,
        backup: None,
    })?;
    Ok(source.activate_stopped_primary(change.id)?)
}

fn selection(
    source: &ConfigurationService,
    ids: Vec<i64>,
    paths: &[&Path],
) -> TestResult<BackupLibrariesDraft> {
    Ok(BackupLibrariesDraft {
        expected_revision: source.active_revision().into(),
        primary_path: None,
        backup_ids: ids,
        additions: paths
            .iter()
            .map(|path| path.to_str().ok_or("path").map(String::from))
            .collect::<std::result::Result<_, _>>()?,
    })
}

fn save(
    source: &ConfigurationService,
    draft: BackupLibrariesDraft,
    request_id: &str,
) -> TestResult<i64> {
    let preview = source.inspect_backup_libraries(draft)?;
    Ok(source.save_backup_libraries(SaveBackupLibraries {
        request_id: request_id.into(),
        draft: preview.draft,
        review_token: preview.review_token,
        confirm_separation: true,
    })?)
}

#[test]
fn backup_library_batch_retains_media_history_and_restores_retired_identity() -> TestResult {
    let fixture = Fixture::new(false)?;
    let media = crate::infrastructure::permissions::private_test_directory()?;
    let first = crate::infrastructure::permissions::private_test_directory()?;
    let second = crate::infrastructure::permissions::private_test_directory()?;
    std::fs::write(first.path().join("original.txt"), "unchanged")?;
    let configuration_path = fixture.path.clone();
    let source = primary(fixture.source, media.path())?;
    let primary_id = source
        .open_store(StoreOpenMode::ReadCurrent)?
        .primary_library_selection()?;
    let original = std::fs::read(&source.path)?;
    assert!(save(&source, selection(&source, vec![], &[])?, "no-change").is_err());
    let too_many = BackupLibrariesDraft {
        expected_revision: source.active_revision().into(),
        primary_path: None,
        backup_ids: vec![1; 100],
        additions: vec![],
    };
    assert!(source.inspect_backup_libraries(too_many).is_err());
    let id = save(
        &source,
        selection(&source, vec![], &[first.path(), second.path()])?,
        "add-two",
    )?;
    assert_eq!(std::fs::read(&source.path)?, original);
    assert_eq!(source.backup_change(id)?.state, "approved");
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    assert!(
        store
            .library_folder_updates(Page::new(0, 20)?, source.active_revision(), true)?
            .is_empty()
    );
    drop(store);
    assert_eq!(source.begin_idle_backup_change()?, Some(id));
    let source = source.activate_stopped_primary(id)?;
    let first_update = id;
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    assert!(
        store
            .library_folder_updates(Page::new(0, 20)?, source.active_revision(), false)?
            .is_empty()
    );
    assert_eq!(
        store.library_folder_updates(Page::new(0, 20)?, source.active_revision(), true)?[0].id,
        first_update
    );
    drop(store);
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    assert_eq!(
        store.library_folder_updates(Page::new(0, 20)?, source.active_revision(), false)?[0].id,
        first_update
    );
    let locations = store.locations(Page::new(0, 100)?)?;
    assert_eq!(locations.len(), 3);
    assert_eq!(store.primary_library_selection()?, primary_id);
    let backup = locations
        .iter()
        .find(|location| library_path(location) == first.path())
        .ok_or("first backup")?;
    let backup_id = backup.id;
    crate::application::scan_library(&mut store, primary_id.ok_or("primary")?)?;
    let saved_location = serde_json::to_value(store.location(backup_id)?)?;
    let saved_entries = serde_json::to_value(store.browse(
        backup_id,
        &crate::domain::LibraryPath::parse("")?,
        Page::new(0, 100)?,
    )?)?;
    assert_eq!(saved_entries.as_array().ok_or("indexed files")?.len(), 1);
    let keep = locations
        .iter()
        .filter(|location| location.kind == "backup" && location.id != backup_id)
        .map(|location| location.id)
        .collect();
    drop(store);
    let id = save(&source, selection(&source, keep, &[])?, "remove-one")?;
    assert_eq!(source.begin_idle_backup_change()?, Some(id));
    let source = source.activate_stopped_primary(id)?;
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    let updates =
        store.library_folder_updates(Page::new(0, 20)?, source.active_revision(), true)?;
    assert_eq!(
        updates.iter().map(|update| update.id).collect::<Vec<_>>(),
        vec![id, first_update]
    );
    assert_eq!(
        store.library_folder_updates(Page::new(id, 1)?, source.active_revision(), false)?[0].id,
        first_update
    );
    assert_eq!(store.locations(Page::new(0, 100)?)?.len(), 2);
    assert_eq!(
        serde_json::to_value(store.location(backup_id)?)?,
        saved_location
    );
    assert!(store.library_location_retired(backup_id)?);
    assert_eq!(
        serde_json::to_value(store.browse(
            backup_id,
            &crate::domain::LibraryPath::parse("")?,
            Page::new(0, 100)?
        )?)?,
        saved_entries,
    );
    let keep = store
        .locations(Page::new(0, 100)?)?
        .iter()
        .filter(|location| location.kind == "backup")
        .map(|location| location.id)
        .collect();
    drop(store);
    let restored = selection(&source, keep, &[first.path()])?;
    let preview = source.inspect_backup_libraries(restored)?;
    assert!(preview.confirmations.is_empty());
    let id = source.save_backup_libraries(SaveBackupLibraries {
        request_id: "restore-one".into(),
        draft: preview.draft,
        review_token: preview.review_token,
        confirm_separation: false,
    })?;
    assert_eq!(source.begin_idle_backup_change()?, Some(id));
    let source = source.activate_stopped_primary(id)?;
    let store = source.open_store(StoreOpenMode::ReadCurrent)?;
    assert_eq!(store.locations(Page::new(0, 100)?)?.len(), 3);
    assert!(!store.library_location_retired(backup_id)?);
    assert_eq!(
        serde_json::to_value(store.browse(
            backup_id,
            &crate::domain::LibraryPath::parse("")?,
            Page::new(0, 100)?
        )?)?,
        saved_entries,
    );
    assert_eq!(
        serde_json::to_value(store.location(backup_id)?)?,
        saved_location
    );
    assert_eq!(store.primary_library_selection()?, primary_id);
    assert_eq!(
        std::fs::read_to_string(first.path().join("original.txt"))?,
        "unchanged"
    );
    source.require_configured_primary(&store)?;
    drop(store);
    drop(source);
    let source = ConfigurationService::open(&configuration_path)?;
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    source.activate_configured_primary(&mut store)?;
    source.activate_configured_primary(&mut store)?;
    source.require_configured_primary(&store)?;
    Ok(())
}

fn library_path(location: &crate::infrastructure::store::Location) -> PathBuf {
    PathBuf::from(location.display_path.as_deref().unwrap_or(""))
}

#[test]
fn backup_library_mixed_draft_waits_then_activates_atomically_with_exact_scan_targets() -> TestResult
{
    let fixture = Fixture::new(false)?;
    let old = crate::infrastructure::permissions::private_test_directory()?;
    let next = crate::infrastructure::permissions::private_test_directory()?;
    let retained = crate::infrastructure::permissions::private_test_directory()?;
    let removed = crate::infrastructure::permissions::private_test_directory()?;
    let added = crate::infrastructure::permissions::private_test_directory()?;
    std::fs::write(old.path().join("keep.txt"), "old media")?;
    let source = primary(fixture.source, old.path())?;
    let id = save(
        &source,
        selection(&source, vec![], &[retained.path(), removed.path()])?,
        "initial-backups",
    )?;
    assert_eq!(source.begin_idle_backup_change()?, Some(id));
    let source = source.activate_stopped_primary(id)?;
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    let old_id = store.primary_library_selection()?.ok_or("old primary")?;
    crate::application::scan_location(&mut store, old_id)?;
    let before = serde_json::to_value(store.location(old_id)?)?;
    let locations = store.locations(Page::new(0, 100)?)?;
    let retained_id = locations
        .iter()
        .find(|location| library_path(location) == retained.path())
        .ok_or("retained")?
        .id;
    let removed_id = locations
        .iter()
        .find(|location| library_path(location) == removed.path())
        .ok_or("removed")?
        .id;
    let job = store.enqueue(1)?;
    drop(store);
    let original = std::fs::read(&source.path)?;
    let mut draft = selection(&source, vec![retained_id], &[added.path()])?;
    draft.primary_path = Some(next.path().to_str().ok_or("next")?.into());
    let id = save(&source, draft, "mixed-folders")?;
    assert_eq!(source.begin_idle_backup_change()?, None);
    assert_eq!(std::fs::read(&source.path)?, original);
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    assert_eq!(store.locations(Page::new(0, 100)?)?.len(), 3);
    store.request_job_control(
        job,
        1,
        crate::infrastructure::store::JobControlAction::Cancel,
    )?;
    drop(store);
    assert_eq!(source.begin_idle_backup_change()?, Some(id));
    let mut blocked = source.open_store(StoreOpenMode::Existing)?;
    assert!(blocked.enqueue(1).is_err());
    blocked.dispatch_library_change_scans(source.active_revision(), 64, &"a".repeat(64), Ok(()))?;
    assert!(blocked.worker_requests(Page::new(0, 100)?)?.is_empty());
    drop(blocked);
    let source = source.activate_stopped_primary(id)?;
    let store = source.open_store(StoreOpenMode::ReadCurrent)?;
    let locations = store.locations(Page::new(0, 100)?)?;
    assert_eq!(locations.len(), 3);
    let new_primary = locations
        .iter()
        .find(|location| location.kind == "main")
        .ok_or("new primary")?;
    assert_eq!(library_path(new_primary), next.path());
    let added_id = locations
        .iter()
        .find(|location| library_path(location) == added.path())
        .ok_or("added")?
        .id;
    assert!(
        locations
            .iter()
            .any(|location| location.id == retained_id && location.kind == "backup")
    );
    assert!(store.library_location_retired(removed_id)?);
    assert_eq!(serde_json::to_value(store.location(old_id)?)?, before);
    let scans = source.backup_change(id)?.scans;
    let mut targets: Vec<_> = scans.iter().map(|scan| scan.location_id).collect();
    targets.sort();
    let mut expected = vec![new_primary.id, added_id];
    expected.sort();
    assert_eq!(targets, expected);
    assert!(scans.iter().all(|scan| scan.state == "pending"));
    assert_eq!(
        std::fs::read_to_string(old.path().join("keep.txt"))?,
        "old media"
    );
    source.require_configured_primary(&store)?;
    drop(store);
    drop(source);
    let source = ConfigurationService::open(&fixture.path)?;
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    source.activate_configured_primary(&mut store)?;
    assert_eq!(source.backup_change(id)?.scans.len(), 2);
    Ok(())
}

#[test]
fn backup_library_first_primary_and_backup_share_one_save() -> TestResult {
    let fixture = Fixture::new(false)?;
    let media = crate::infrastructure::permissions::private_test_directory()?;
    let backup = crate::infrastructure::permissions::private_test_directory()?;
    let mut draft = selection(&fixture.source, vec![], &[backup.path()])?;
    draft.primary_path = Some(media.path().to_str().ok_or("media")?.into());
    let id = save(&fixture.source, draft, "first-library")?;
    assert_eq!(fixture.source.begin_idle_backup_change()?, Some(id));
    let source = fixture.source.activate_stopped_primary(id)?;
    let store = source.open_store(StoreOpenMode::ReadCurrent)?;
    assert_eq!(store.locations(Page::new(0, 100)?)?.len(), 2);
    assert_eq!(source.backup_change(id)?.scans.len(), 2);
    source.require_configured_primary(&store)?;
    Ok(())
}

#[test]
fn backup_library_scan_dispatch_survives_queue_pressure_and_does_not_repeat_failed_work()
-> TestResult {
    let fixture = Fixture::new(false)?;
    let media = crate::infrastructure::permissions::private_test_directory()?;
    let first = crate::infrastructure::permissions::private_test_directory()?;
    let second = crate::infrastructure::permissions::private_test_directory()?;
    let mut draft = selection(&fixture.source, vec![], &[first.path(), second.path()])?;
    draft.primary_path = Some(media.path().to_str().ok_or("media")?.into());
    let id = save(&fixture.source, draft, "scan-intents")?;
    assert_eq!(fixture.source.begin_idle_backup_change()?, Some(id));
    let source = fixture.source.activate_stopped_primary(id)?;
    let revision = source.active_revision().to_owned();
    let binding = "a".repeat(64);
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    store.dispatch_library_change_scans(&revision, 1, &binding, Ok(()))?;
    let scans = store.library_change_scans(id)?;
    assert_eq!(
        scans.iter().filter(|scan| scan.state == "queued").count(),
        1
    );
    assert_eq!(
        scans.iter().filter(|scan| scan.state == "pending").count(),
        2
    );
    assert!(
        scans
            .iter()
            .filter(|scan| scan.state == "pending")
            .all(|scan| scan.last_error.is_some())
    );
    drop(store);
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    store.dispatch_library_change_scans(&revision, 1, &binding, Ok(()))?;
    assert_eq!(store.worker_requests(Page::new(0, 100)?)?.len(), 1);
    let host = store.start_worker_host("scan-test", &revision)?;
    let claim = store
        .claim_worker_request(&host, "scan")?
        .ok_or("scan request")?;
    let failed_location = match claim.request.operation {
        crate::infrastructure::production_worker::WorkerOperation::Scan { location_id } => {
            location_id
        }
        _ => return Err("wrong scan operation".into()),
    };
    store.finish_worker_request(&claim, "failed", Some("Generated scan failure"))?;
    store.dispatch_library_change_scans(&revision, 1, &binding, Ok(()))?;
    assert_eq!(store.worker_requests(Page::new(0, 100)?)?.len(), 1);
    let failed = store
        .library_change_scans(id)?
        .into_iter()
        .find(|scan| scan.location_id == failed_location)
        .ok_or("failed scan")?;
    assert_eq!(failed.state, "failed");
    assert_eq!(failed.last_error.as_deref(), Some("Generated scan failure"));
    assert_eq!(store.primary_library_change(id)?.state, "active");
    store.dismiss_worker(claim.request.id)?;
    for _ in 0..2 {
        store.dispatch_library_change_scans(&revision, 1, &binding, Ok(()))?;
        let claim = store
            .claim_worker_request(&host, "scan")?
            .ok_or("next scan")?;
        let location_id = match claim.request.operation {
            crate::infrastructure::production_worker::WorkerOperation::Scan { location_id } => {
                location_id
            }
            _ => return Err("wrong scan operation".into()),
        };
        assert_ne!(location_id, failed_location);
        crate::application::scan_location(&mut store, location_id)?;
        store.finish_worker_request(&claim, "complete", None)?;
    }
    store.dispatch_library_change_scans(&revision, 1, &binding, Ok(()))?;
    assert_eq!(store.worker_requests(Page::new(0, 100)?)?.len(), 3);
    assert_eq!(store.primary_library_change(id)?.state, "active");
    Ok(())
}

#[test]
fn backup_library_mixed_review_rejects_primary_collision_and_replacement() -> TestResult {
    let fixture = Fixture::new(false)?;
    let old = crate::infrastructure::permissions::private_test_directory()?;
    let next_parent = crate::infrastructure::permissions::private_test_directory()?;
    let next = next_parent.path().join("next");
    std::fs::create_dir(&next)?;
    let backup = crate::infrastructure::permissions::private_test_directory()?;
    let source = primary(fixture.source, old.path())?;
    let mut collision = selection(&source, vec![], &[&next])?;
    collision.primary_path = Some(next.to_str().ok_or("next")?.into());
    assert!(source.inspect_backup_libraries(collision).is_err());
    let mut draft = selection(&source, vec![], &[backup.path()])?;
    draft.primary_path = Some(next.to_str().ok_or("next")?.into());
    let id = save(&source, draft, "replace-primary")?;
    std::fs::rename(&next, next_parent.path().join("original"))?;
    std::fs::create_dir(&next)?;
    let original = std::fs::read(&source.path)?;
    assert_eq!(source.begin_idle_backup_change()?, Some(id));
    let source = source.activate_stopped_primary(id)?;
    assert_eq!(source.backup_change(id)?.state, "failed");
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    assert!(
        store
            .library_folder_updates(Page::new(0, 20)?, source.active_revision(), true)?
            .is_empty()
    );
    let locations = store.locations(Page::new(0, 100)?)?;
    assert_eq!(locations.len(), 1);
    assert_eq!(library_path(&locations[0]), old.path());
    assert!(source.backup_change(id)?.scans.is_empty());
    assert_eq!(std::fs::read(&source.path)?, original);
    Ok(())
}

#[test]
fn backup_library_waits_allows_new_jobs_then_closes_admission() -> TestResult {
    let media = crate::infrastructure::permissions::private_test_directory()?;
    let backup = crate::infrastructure::permissions::private_test_directory()?;
    let fixture = Fixture::new(false)?;
    let source = primary(fixture.source, media.path())?;
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    let first = store.enqueue(1)?;
    drop(store);
    let id = save(
        &source,
        selection(&source, vec![], &[backup.path()])?,
        "waiting",
    )?;
    assert_eq!(source.begin_idle_backup_change()?, None);
    assert!(
        source
            .backup_change(id)?
            .waiting_reason
            .ok_or("waiting reason")?
            .contains("1 jobs")
    );
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    let second = store.enqueue(1)?;
    for job in [first, second] {
        store.request_job_control(
            job,
            1,
            crate::infrastructure::store::JobControlAction::Cancel,
        )?;
    }
    drop(store);
    assert_eq!(source.begin_idle_backup_change()?, Some(id));
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    assert!(store.enqueue(1).is_err());
    let primary_id = store.primary_library_selection()?.ok_or("primary")?;
    assert!(store.begin_scan(primary_id).is_err());
    drop(store);
    let source = source.activate_stopped_primary(id)?;
    assert!(
        source
            .open_store(StoreOpenMode::Existing)?
            .enqueue(1)
            .is_ok()
    );
    Ok(())
}

#[test]
fn backup_library_batch_rejects_stale_duplicate_overlap_and_missing_confirmation() -> TestResult {
    let media = crate::infrastructure::permissions::private_test_directory()?;
    let backup = crate::infrastructure::permissions::private_test_directory()?;
    let fixture = Fixture::new(false)?;
    let source = primary(fixture.source, media.path())?;
    let original = std::fs::read(&source.path)?;
    assert!(
        source
            .inspect_backup_libraries(selection(&source, vec![], &[backup.path(), backup.path()])?)
            .is_err()
    );
    let nested = backup.path().join("nested");
    std::fs::create_dir(&nested)?;
    assert!(
        source
            .inspect_backup_libraries(selection(&source, vec![], &[backup.path(), &nested])?)
            .is_err()
    );
    let mut stale = selection(&source, vec![], &[backup.path()])?;
    stale.expected_revision = "0".repeat(64);
    assert!(source.inspect_backup_libraries(stale).is_err());
    assert!(
        source
            .inspect_backup_libraries(selection(&source, vec![999], &[])?)
            .is_err()
    );
    let preview = source.inspect_backup_libraries(selection(&source, vec![], &[backup.path()])?)?;
    assert!(!preview.confirmations.is_empty());
    let pairs: BTreeSet<_> = preview
        .confirmations
        .iter()
        .map(|pair| {
            assert!(pair.left.root_id < pair.right.root_id);
            assert!(pair.reason.contains("different storage mappings"));
            assert!(
                Path::new(&pair.left.path) == backup.path()
                    || Path::new(&pair.right.path) == backup.path()
            );
            assert!(pair.left.binding_revision > 0 && pair.right.binding_revision > 0);
            (&pair.left.root_id, &pair.right.root_id)
        })
        .collect();
    assert_eq!(pairs.len(), preview.confirmations.len());
    assert!(
        source
            .save_backup_libraries(SaveBackupLibraries {
                request_id: "unconfirmed".into(),
                draft: preview.draft,
                review_token: preview.review_token,
                confirm_separation: false,
            })
            .is_err()
    );
    assert_eq!(std::fs::read(&source.path)?, original);
    assert!(
        source
            .open_store(StoreOpenMode::ReadCurrent)?
            .pending_backup_set()?
            .is_none()
    );
    assert!(
        source
            .inspect_backup_libraries(selection(
                &source,
                vec![],
                &[source.path.parent().ok_or("parent")?]
            )?)
            .is_err()
    );
    Ok(())
}

#[test]
fn backup_library_review_deduplicates_pairs_without_requesting_unaffected_assurances() -> TestResult
{
    let fixture = Fixture::new(false)?;
    let media = crate::infrastructure::permissions::private_test_directory()?;
    let first = crate::infrastructure::permissions::private_test_directory()?;
    let second = crate::infrastructure::permissions::private_test_directory()?;
    let source = primary(fixture.source, media.path())?;
    let preview = source.inspect_backup_libraries(selection(
        &source,
        vec![],
        &[first.path(), second.path()],
    )?)?;
    let additions = BTreeSet::from([first.path(), second.path()]);
    let mut keys = BTreeSet::new();
    let mut between_additions = 0;
    for pair in &preview.confirmations {
        assert!(keys.insert((&pair.left.root_id, &pair.right.root_id)));
        let left = additions.contains(Path::new(&pair.left.path));
        let right = additions.contains(Path::new(&pair.right.path));
        assert!(left || right);
        if left && right {
            between_additions += 1;
        }
    }
    assert_eq!(between_additions, 1);
    Ok(())
}

#[test]
fn backup_library_save_is_idempotent_and_rechecks_replaced_roots() -> TestResult {
    let fixture = Fixture::new(false)?;
    let media = crate::infrastructure::permissions::private_test_directory()?;
    let parent = crate::infrastructure::permissions::private_test_directory()?;
    let backup = parent.path().join("backup");
    std::fs::create_dir(&backup)?;
    let source = primary(fixture.source, media.path())?;
    let preview = source.inspect_backup_libraries(selection(&source, vec![], &[&backup])?)?;
    let request = || SaveBackupLibraries {
        request_id: "same-request".into(),
        draft: preview.draft.clone(),
        review_token: preview.review_token.clone(),
        confirm_separation: true,
    };
    let id = source.save_backup_libraries(request())?;
    assert_eq!(source.save_backup_libraries(request())?, id);
    let mut different = request();
    different.draft.additions.clear();
    assert!(source.save_backup_libraries(different).is_err());
    std::fs::rename(&backup, parent.path().join("original"))?;
    std::fs::create_dir(&backup)?;
    let original = std::fs::read(&source.path)?;
    assert_eq!(source.begin_idle_backup_change()?, Some(id));
    let source = source.activate_stopped_primary(id)?;
    assert_eq!(source.backup_change(id)?.state, "failed");
    assert_eq!(std::fs::read(&source.path)?, original);
    assert_eq!(
        source
            .open_store(StoreOpenMode::ReadCurrent)?
            .locations(Page::new(0, 100)?)?
            .len(),
        1
    );
    Ok(())
}

#[test]
fn backup_library_published_batch_recovers_once_and_saved_retry_keeps_its_id() -> TestResult {
    let fixture = Fixture::new(false)?;
    let configuration = fixture.path.clone();
    let media = crate::infrastructure::permissions::private_test_directory()?;
    let backup = crate::infrastructure::permissions::private_test_directory()?;
    let source = primary(fixture.source, media.path())?;
    let preview = source.inspect_backup_libraries(selection(&source, vec![], &[backup.path()])?)?;
    let request = || SaveBackupLibraries {
        request_id: "recover-batch".into(),
        draft: preview.draft.clone(),
        review_token: preview.review_token.clone(),
        confirm_separation: true,
    };
    let id = source.save_backup_libraries(request())?;
    assert_eq!(source.begin_idle_backup_change()?, Some(id));
    let prepared = source.prepare_primary_activation(id)?;
    drop(source);
    let candidate = prepared.validate()?;
    prepared.publish(&candidate)?;
    drop(candidate);
    let source = ConfigurationService::open(&configuration)?;
    let mut store = source.open_store(StoreOpenMode::Existing)?;
    assert!(source.require_configured_primary(&store).is_err());
    source.activate_configured_primary(&mut store)?;
    source.activate_configured_primary(&mut store)?;
    source.require_configured_primary(&store)?;
    assert_eq!(store.locations(Page::new(0, 100)?)?.len(), 2);
    drop(store);
    assert_eq!(source.save_backup_libraries(request())?, id);
    let locked = Fixture::new(true)?;
    assert!(
        locked
            .source
            .inspect_backup_libraries(BackupLibrariesDraft {
                expected_revision: locked.source.active_revision().into(),
                primary_path: None,
                backup_ids: vec![],
                additions: vec![],
            })
            .is_err()
    );
    Ok(())
}
