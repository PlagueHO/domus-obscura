use super::*;
use crate::infrastructure::server::configuration::SaveSoulseekAccount;
use crate::infrastructure::worker::{read_credentials, resolve_credentials};

fn account_request(source: &ConfigurationService) -> TestResult<SaveSoulseekAccount> {
    Ok(SaveSoulseekAccount {
        expected_revision: source.soulseek_account_status()?.revision,
        request_token: format!("{:032x}", rand::random::<u128>()),
        username: format!("fixture-{:016x}", rand::random::<u64>()),
        password: Some(format!("{:032x}", rand::random::<u128>())),
    })
}

fn duplicate(request: &SaveSoulseekAccount) -> SaveSoulseekAccount {
    SaveSoulseekAccount {
        expected_revision: request.expected_revision.clone(),
        request_token: request.request_token.clone(),
        username: request.username.clone(),
        password: request.password.clone(),
    }
}

#[test]
fn backend_configuration_soulseek_account_saved_validation_resolves_managed_accounts() -> TestResult
{
    for mode in ["local_acquisition", "worker_acquisition", "sharing"] {
        let mut fixture = Fixture::new(false)?;
        let staging = crate::infrastructure::permissions::private_test_directory()?;
        fixture.select_root(
            "staging",
            crate::infrastructure::filesystem::StorageRole::Staging,
            staging.path(),
        )?;
        let mut document: Value = serde_json::from_slice(&std::fs::read(&fixture.path)?)?;
        let acquisition = json!({
            "staging_root":staging.path(), "server":"8.8.8.8:2242",
            "acknowledge_plaintext_login":true
        });
        match mode {
            "local_acquisition" => document["local_acquisition"] = acquisition,
            "worker_acquisition" => {
                document["production_worker"] =
                    json!({"queue_capacity":64, "acquisition":acquisition});
            }
            _ => {
                let mut policy =
                    serde_json::to_value(crate::domain::sharing::SharePolicy::default())?;
                policy["access"] = json!("all");
                policy["roots"] = json!([{"binding_id":99,"alias":"Music"}]);
                document["production_worker"] = json!({
                    "queue_capacity":64, "sharing":{
                        "policy":policy, "account":{
                            "server":"8.8.8.8:2242", "acknowledge_plaintext_login":true
                        }
                    }
                });
            }
        }
        let bytes = serde_json::to_vec(&document)?;
        std::fs::write(&fixture.path, &bytes)?;
        fixture.source = ConfigurationService::open(&fixture.path)?;
        let mut store = fixture.source.open_store(StoreOpenMode::Current)?;
        drop(crate::infrastructure::staging::StagingRoot::open(
            &mut store,
            staging.path(),
        )?);
        drop(store);
        assert!(
            !fixture.source.validate_saved()?.errors.is_empty(),
            "{mode}"
        );
        let account = fixture
            .source
            .save_soulseek_account(account_request(&fixture.source)?)?;
        let result = fixture.source.validate_saved()?;
        assert!(
            result.errors.is_empty(),
            "{mode}: {}",
            serde_json::to_string(&result.errors)?
        );
        assert!(result.state.is_none());
        assert_eq!(std::fs::read(&fixture.path)?, bytes);
        assert_eq!(
            fixture.source.soulseek_account_status()?.revision,
            account.revision
        );
    }
    Ok(())
}

#[test]
fn backend_configuration_soulseek_account_saves_immediately_without_host_changes_or_secrets_in_sqlite()
-> TestResult {
    let fixture = Fixture::new(false)?;
    let original = std::fs::read(&fixture.path)?;
    let request = account_request(&fixture.source)?;
    let (username, password) = (
        request.username.clone(),
        request.password.clone().ok_or("password")?,
    );
    let status = fixture.source.save_soulseek_account(request)?;
    assert!(status.configured && status.available);
    assert_eq!(status.username.as_deref(), Some(username.as_str()));
    assert!(!serde_json::to_string(&status)?.contains(&password));
    assert_eq!(std::fs::read(&fixture.path)?, original);
    let store = fixture.source.open_store(StoreOpenMode::ReadCurrent)?;
    let credentials = read_credentials(&store.source(), Path::new(""))?;
    assert_eq!(
        (&credentials.username, &credentials.password),
        (&username, &password)
    );
    assert!(fixture.source.active.local_acquisition.is_none());
    assert!(fixture.source.active.production_worker.is_none());
    drop(store);
    let bytes = std::fs::read(&fixture.source.active.database)?;
    for secret in [username.as_bytes(), password.as_bytes()] {
        assert!(!bytes.windows(secret.len()).any(|window| window == secret));
    }
    Ok(())
}

#[test]
fn backend_configuration_soulseek_account_new_clients_read_current_settings_and_old_clients_stay_pinned()
-> TestResult {
    let fixture = Fixture::new(false)?;
    fixture
        .source
        .save_soulseek_account(account_request(&fixture.source)?)?;
    let source = fixture
        .source
        .open_store(StoreOpenMode::ReadCurrent)?
        .source();
    let (old_path, old) = resolve_credentials(&source, Path::new(""))?;
    let old_bytes = std::fs::read(&old_path)?;
    let mut request = account_request(&fixture.source)?;
    request.password = None;
    let username = request.username.clone();
    fixture.source.save_soulseek_account(request)?;
    let (new_path, new) = resolve_credentials(&source, Path::new(""))?;
    assert_ne!(new_path, old_path);
    assert_eq!(new.username, username);
    assert_eq!(new.password, old.password);
    let pinned = read_credentials(&source, &old_path)?;
    assert_eq!(
        (&pinned.username, &pinned.password),
        (&old.username, &old.password)
    );
    assert_eq!(std::fs::read(&old_path)?, old_bytes);

    let mut document: Value = serde_json::from_slice(&std::fs::read(&fixture.path)?)?;
    document["local_acquisition"] = json!({
        "staging_root":"staging", "server":"208.76.170.51:2242",
        "acknowledge_plaintext_login":true
    });
    std::fs::write(&fixture.path, serde_json::to_vec(&document)?)?;
    let loaded = ConfigurationService::open(&fixture.path)?;
    assert!(
        loaded
            .active
            .local_acquisition
            .as_ref()
            .ok_or("acquisition")?
            .credentials_file
            .as_os_str()
            .is_empty()
    );
    loaded.save_soulseek_account(account_request(&loaded)?)?;
    document["local_acquisition"]["credentials_file"] = "operator-account.json".into();
    std::fs::write(&fixture.path, serde_json::to_vec(&document)?)?;
    let loaded = ConfigurationService::open(&fixture.path)?;
    assert_eq!(
        loaded
            .active
            .local_acquisition
            .as_ref()
            .ok_or("acquisition")?
            .credentials_file,
        fixture.directory.path().join("operator-account.json")
    );
    std::fs::copy(
        &old_path,
        fixture.directory.path().join("operator-account.json"),
    )?;
    let explicit = read_credentials(
        &source,
        &fixture.directory.path().join("operator-account.json"),
    )?;
    assert_ne!(explicit.username, username);
    Ok(())
}

#[test]
fn backend_configuration_soulseek_account_retries_are_idempotent_and_stale_edits_do_not_overwrite()
-> TestResult {
    let fixture = Fixture::new(false)?;
    let stale = account_request(&fixture.source)?;
    let request = account_request(&fixture.source)?;
    let first = fixture.source.save_soulseek_account(duplicate(&request))?;
    let replay = fixture.source.save_soulseek_account(duplicate(&request))?;
    assert_eq!(first.revision, replay.revision);
    assert_eq!(first.request_token, replay.request_token);
    assert!(fixture.source.save_soulseek_account(stale).is_err());
    let mut changed = duplicate(&request);
    changed.password = Some("different-generated-password".into());
    assert!(fixture.source.save_soulseek_account(changed).is_err());
    let mut changed = duplicate(&request);
    changed.password = None;
    assert!(fixture.source.save_soulseek_account(changed).is_err());
    fixture
        .source
        .save_soulseek_account(account_request(&fixture.source)?)?;
    assert_ne!(
        fixture.source.save_soulseek_account(request)?.request_token,
        first.request_token
    );
    Ok(())
}

#[test]
fn backend_configuration_soulseek_account_saves_during_work_without_changing_jobs_or_blocking_library_approval()
-> TestResult {
    let fixture = Fixture::new(false)?;
    let job = fixture
        .source
        .open_store(StoreOpenMode::Existing)?
        .enqueue(1)?;
    fixture
        .source
        .save_soulseek_account(account_request(&fixture.source)?)?;
    fixture
        .source
        .save_soulseek_account(account_request(&fixture.source)?)?;
    assert_eq!(
        fixture
            .source
            .open_store(StoreOpenMode::ReadCurrent)?
            .job_state(job)?
            .as_deref(),
        Some("queued")
    );
    let fixture = Fixture::new(false)?;
    fixture
        .source
        .save_soulseek_account(account_request(&fixture.source)?)?;
    let primary = crate::infrastructure::permissions::private_test_directory()?;
    let preview = fixture
        .source
        .inspect_primary_library(primary.path().to_str().ok_or("path")?, false)?;
    fixture
        .source
        .approve_primary_library(SelectPrimaryLibrary {
            path: preview.path,
            expected_revision: preview.expected_revision,
            previous_location_id: preview.previous_location_id,
            review_token: preview.review_token,
            confirm_separation: true,
            backup: None,
        })?;
    Ok(())
}

#[test]
fn backend_configuration_soulseek_account_rejects_invalid_input_and_read_only_or_changed_host()
-> TestResult {
    let fixture = Fixture::new(false)?;
    for (username, password) in [
        ("bad\nusername".into(), Some("fixture".into())),
        ("fixture".into(), Some("bad\npassword".into())),
        ("fixture".into(), Some("é".repeat(65))),
        ("fixture".into(), None),
    ] {
        let mut request = account_request(&fixture.source)?;
        request.username = username;
        request.password = password;
        assert!(fixture.source.save_soulseek_account(request).is_err());
    }
    let mut invalid = account_request(&fixture.source)?;
    invalid.request_token = "invalid".into();
    assert!(fixture.source.save_soulseek_account(invalid).is_err());
    assert!(
        Fixture::new(true)?
            .source
            .save_soulseek_account(account_request(&fixture.source)?)
            .is_err()
    );
    let request = account_request(&fixture.source)?;
    let mut document: Value = serde_json::from_slice(&std::fs::read(&fixture.path)?)?;
    document["system_settings_read_only"] = true.into();
    std::fs::write(&fixture.path, serde_json::to_vec(&document)?)?;
    assert!(fixture.source.save_soulseek_account(request).is_err());
    Ok(())
}

#[test]
fn backend_configuration_soulseek_account_interrupted_save_and_collision_keep_the_previous_account()
-> TestResult {
    let fixture = Fixture::new(false)?;
    let before = fixture
        .source
        .save_soulseek_account(account_request(&fixture.source)?)?;
    let mut store = fixture.source.open_store(StoreOpenMode::Existing)?;
    let _writer = store.source().state_lock("soulseek-account-settings")?;
    let interrupted =
        store.reserve_soulseek_account_settings(&before.revision, &"1".repeat(32), true)?;
    drop(_writer);
    let collision = fixture.directory.path().join(format!(
        ".domus-soulseek-{}.credentials.json",
        interrupted + 1
    ));
    std::fs::write(&collision, "keep existing evidence")?;
    assert!(
        fixture
            .source
            .save_soulseek_account(account_request(&fixture.source)?)
            .is_err()
    );
    assert_eq!(
        fixture.source.soulseek_account_status()?.revision,
        before.revision
    );
    assert_eq!(
        std::fs::read_to_string(&collision)?,
        "keep existing evidence"
    );
    fixture
        .source
        .save_soulseek_account(account_request(&fixture.source)?)?;
    assert_ne!(
        fixture.source.soulseek_account_status()?.revision,
        before.revision
    );
    Ok(())
}

#[test]
fn backend_configuration_soulseek_account_replaced_private_file_fails_status_and_pinned_reads()
-> TestResult {
    let fixture = Fixture::new(false)?;
    fixture
        .source
        .save_soulseek_account(account_request(&fixture.source)?)?;
    let source = fixture
        .source
        .open_store(StoreOpenMode::ReadCurrent)?
        .source();
    let (path, _) = resolve_credentials(&source, Path::new(""))?;
    let moved = fixture.directory.path().join("retained-account.json");
    std::fs::rename(&path, &moved)?;
    assert!(fixture.source.soulseek_account_status().is_err());
    std::fs::write(&path, std::fs::read(&moved)?)?;
    assert!(fixture.source.soulseek_account_status().is_err());
    assert!(read_credentials(&source, &path).is_err());
    Ok(())
}

#[test]
fn backend_configuration_soulseek_account_legacy_recovery_requires_the_exact_published_revision()
-> TestResult {
    let fixture = Fixture::new(false)?;
    fixture
        .source
        .save_soulseek_account(account_request(&fixture.source)?)?;
    let mut store = fixture.source.open_store(StoreOpenMode::Existing)?;
    let account = store.saved_soulseek_account()?.ok_or("account")?;
    let mut document: Value = serde_json::from_slice(&std::fs::read(&fixture.path)?)?;
    document["soulseek_account"] = json!({"change_id":account.id,"credentials_file":fixture.directory.path().join(account.file_name())});
    let published = serde_json::to_vec(&document)?;
    std::fs::write(&fixture.path, &published)?;
    let candidate = ConfigurationService::open(&fixture.path)?;
    store.begin_soulseek_account(account.id, candidate.active_revision())?;
    assert!(fixture.source.soulseek_account_status().is_err());
    document["origin"] = "https://localhost:9443".into();
    document["listen"] = "127.0.0.1:9443".into();
    std::fs::write(&fixture.path, serde_json::to_vec(&document)?)?;
    assert!(
        ConfigurationService::open(&fixture.path)?
            .activate_configured_soulseek_account(&store)
            .is_err()
    );
    std::fs::write(&fixture.path, published)?;
    candidate.activate_configured_soulseek_account(&store)?;
    candidate.require_configured_soulseek_account(&store)?;
    assert!(candidate.soulseek_account_status()?.configured);
    Ok(())
}

#[test]
fn backend_configuration_soulseek_account_excludes_competing_writers_and_bounds_interrupted_history()
-> TestResult {
    let fixture = Fixture::new(false)?;
    let mut store = fixture.source.open_store(StoreOpenMode::Existing)?;
    let _writer = store.source().state_lock("soulseek-account-settings")?;
    assert!(
        fixture
            .source
            .save_soulseek_account(account_request(&fixture.source)?)
            .is_err()
    );
    for index in 0..100u128 {
        let id = store.reserve_soulseek_account_settings(
            fixture.source.active_revision(),
            &format!("{index:032x}"),
            true,
        )?;
        store.fail_preparing_soulseek_account(id)?;
    }
    assert!(
        store
            .reserve_soulseek_account_settings(
                fixture.source.active_revision(),
                &"f".repeat(32),
                true
            )
            .is_err()
    );
    assert!(store.saved_soulseek_account()?.is_none());
    Ok(())
}
