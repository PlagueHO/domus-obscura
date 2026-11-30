use super::*;
use crate::domain::Page;
use crate::infrastructure::server::configuration::{
    BackupLibrariesDraft, SaveBackupLibraries, SelectPrimaryLibrary,
};
use crate::infrastructure::store::StoreOpenMode;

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
    assert_eq!(source.begin_idle_backup_change()?, Some(id));
    let source = source.activate_stopped_primary(id)?;
    let mut store = source.open_store(StoreOpenMode::Existing)?;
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
    let store = source.open_store(StoreOpenMode::ReadCurrent)?;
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
    let id = save(
        &source,
        selection(&source, keep, &[first.path()])?,
        "restore-one",
    )?;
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
    assert!(!preview.confirmation_paths.is_empty());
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
                backup_ids: vec![],
                additions: vec![],
            })
            .is_err()
    );
    Ok(())
}
