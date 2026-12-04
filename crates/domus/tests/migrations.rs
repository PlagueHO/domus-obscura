use domus::infrastructure::store::Store;
#[path = "support/private.rs"]
mod private;
use private::tempdir;

#[test]
fn schema_one_upgrades_without_losing_existing_jobs() -> Result<(), Box<dyn std::error::Error>> {
    let data = tempdir()?;
    let database = data.path().join("state.db");
    let old = rusqlite::Connection::open(&database)?;
    old.execute_batch(include_str!("../migrations/001_initial.sql"))?;
    old.pragma_update(None, "user_version", 1)?;
    old.execute(
        "INSERT INTO jobs(plan_version, state) VALUES (1, 'queued')",
        [],
    )?;
    drop(old);
    let store = Store::open(&database)?;
    assert_eq!(store.job_state(1)?.as_deref(), Some("queued"));
    assert!(store.question(1).is_err());
    drop(store);
    let current = rusqlite::Connection::open(&database)?;
    let version: i64 = current.pragma_query_value(None, "user_version", |row| row.get(0))?;
    assert_eq!(version, 39);
    Ok(())
}

#[test]
fn soulseek_account_upgrade_preserves_the_saved_legacy_account()
-> Result<(), Box<dyn std::error::Error>> {
    let data = tempdir()?;
    let database = data.path().join("account-upgrade.db");
    let old = rusqlite::Connection::open(&database)?;
    let mut migrations =
        std::fs::read_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations"))?
            .map(|entry| entry.map(|entry| entry.path()))
            .collect::<Result<Vec<_>, _>>()?;
    migrations.sort();
    for migration in migrations.iter().take(38) {
        old.execute_batch(&std::fs::read_to_string(migration)?)?;
    }
    old.execute_batch("PRAGMA user_version=38;")?;
    old.execute(
        "INSERT INTO soulseek_account_changes(id,expected_revision,state,file_identity) VALUES(7,?1,'approved','fixture-native-identity')",
        ["a".repeat(64)],
    )?;
    drop(old);
    drop(Store::open(&database)?);
    let current = rusqlite::Connection::open(&database)?;
    let retained: (i64,String,String,Option<String>,Option<bool>) = current.query_row(
        "SELECT id,state,file_identity,request_token,password_replaced FROM soulseek_account_changes",
        [], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?,row.get(4)?)),
    )?;
    assert_eq!(
        retained,
        (
            7,
            "approved".into(),
            "fixture-native-identity".into(),
            None,
            None
        )
    );
    current.execute(
        "INSERT INTO soulseek_account_changes(expected_revision,state,file_identity,request_token,password_replaced) VALUES(?1,'approved','new-fixture-identity',?2,0)",
        ["b".repeat(64),"c".repeat(32)],
    )?;
    assert!(
        current
            .execute(
                "UPDATE soulseek_account_changes SET password_replaced=1 WHERE id=8",
                []
            )
            .is_err()
    );
    assert_eq!(
        current.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))?,
        39
    );
    Ok(())
}

#[test]
fn settings_limit_upgrade_preserves_immutable_versions_and_plan_references()
-> Result<(), Box<dyn std::error::Error>> {
    use domus::domain::OutputSettings;

    let data = tempdir()?;
    let database = data.path().join("settings-upgrade.db");
    let old = rusqlite::Connection::open(&database)?;
    let mut migrations =
        std::fs::read_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations"))?
            .map(|entry| entry.map(|entry| entry.path()))
            .collect::<Result<Vec<_>, _>>()?;
    migrations.sort();
    for migration in migrations.iter().take(32) {
        old.execute_batch(&std::fs::read_to_string(migration)?)?;
    }
    let old_settings = serde_json::to_string(&OutputSettings::default())?;
    old.execute_batch("PRAGMA foreign_keys=ON; PRAGMA user_version=32;")?;
    old.execute(
        "INSERT INTO settings_versions(id,body,created_at) VALUES (17,?1,123)",
        [&old_settings],
    )?;
    old.execute(
        "INSERT INTO jobs(id,plan_version,state) VALUES (8,1,'queued')",
        [],
    )?;
    old.execute(
        "INSERT INTO job_plans(job_id,version,settings_version,body)
         VALUES (8,1,17,'{}')",
        [],
    )?;
    drop(old);

    drop(Store::open(&database)?);

    let current = rusqlite::Connection::open(&database)?;
    current.pragma_update(None, "foreign_keys", "ON")?;
    let version: i64 = current.pragma_query_value(None, "user_version", |row| row.get(0))?;
    assert_eq!(version, 39);
    let preserved: (String, i64) = current.query_row(
        "SELECT body,created_at FROM settings_versions WHERE id=17",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    assert_eq!(preserved, (old_settings, 123));
    assert!(
        current
            .execute(
                "INSERT INTO settings_versions(body) VALUES (?1)",
                [format!("\"{}\"", "x".repeat(20_000))],
            )
            .is_ok()
    );
    assert!(
        current
            .execute("UPDATE settings_versions SET body='{}' WHERE id=17", [])
            .is_err()
    );
    assert!(
        current
            .execute("DELETE FROM settings_versions WHERE id=17", [])
            .is_err()
    );
    let violations: i64 =
        current.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })?;
    assert_eq!(violations, 0);
    Ok(())
}

#[test]
fn a_newer_database_is_not_downgraded() -> Result<(), Box<dyn std::error::Error>> {
    let data = tempdir()?;
    let database = data.path().join("state.db");
    let connection = rusqlite::Connection::open(&database)?;
    connection.pragma_update(None, "user_version", 99)?;
    drop(connection);
    assert!(Store::open(&database).is_err());
    let connection = rusqlite::Connection::open(&database)?;
    let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    assert_eq!(version, 99);
    Ok(())
}

#[test]
fn legacy_library_entries_upgrade_to_unknown_metadata_without_io()
-> Result<(), Box<dyn std::error::Error>> {
    use domus::domain::{LibraryPath, Page};
    let data = tempdir()?;
    let database = data.path().join("legacy-library.db");
    let old = rusqlite::Connection::open(&database)?;
    let mut migrations =
        std::fs::read_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations"))?
            .map(|entry| entry.map(|e| e.path()))
            .collect::<Result<Vec<_>, _>>()?;
    migrations.sort();
    for migration in migrations.iter().take(24) {
        old.execute_batch(&std::fs::read_to_string(migration)?)?;
    }
    old.execute_batch(
        "INSERT INTO locations(id,root,kind,coverage,observed_at) VALUES (1,'unavailable legacy root','main','complete',123);
         INSERT INTO scans(id,location_id,status,owner,lease_until) VALUES (1,1,'complete','legacy',0);
         INSERT INTO entries(id,location_id,relative_path,parent_path,kind,size,scan_id)
         VALUES (1,1,'track.mp3','','file',123,1);
         PRAGMA user_version=24;",
    )?;
    drop(old);
    let store = Store::open(&database)?;
    assert_eq!(store.library_file(1, 1)?.metadata.status, "unobserved");
    assert_eq!(
        store
            .library_coverage(1, &LibraryPath::parse("")?)?
            .unobserved_files,
        1
    );
    assert!(store.library_artists(1, Page::new(0, 10)?)?.is_empty());
    assert_eq!(store.location(1)?.observed_at, Some(123));
    Ok(())
}

#[test]
fn cache_root_upgrade_preserves_existing_bindings_and_reservations()
-> Result<(), Box<dyn std::error::Error>> {
    let data = tempdir()?;
    let database = data.path().join("state.db");
    let raw = rusqlite::Connection::open(&database)?;
    let mut migrations =
        std::fs::read_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations"))?
            .map(|entry| entry.map(|entry| entry.path()))
            .collect::<Result<Vec<_>, _>>()?;
    migrations.sort();
    for migration in migrations.iter().take(20) {
        raw.execute_batch(&std::fs::read_to_string(migration)?)?;
    }
    raw.pragma_update(None, "user_version", 20)?;
    raw.execute("INSERT INTO private_roots(id,root,kind,created_at) VALUES (17,'generated-staging','staging',123)", [])?;
    raw.execute("INSERT INTO filesystem_roots(root,kind,identity,body,bound_at) VALUES ('generated-staging','staging','generated-id','{}',456)", [])?;
    assert!(
        raw.execute(
            "INSERT INTO private_roots(root,kind) VALUES ('no-cache-yet','cache')",
            []
        )
        .is_err()
    );
    drop(raw);
    drop(Store::open(&database)?);
    let current = rusqlite::Connection::open(&database)?;
    let saved: (i64, String, i64) = current.query_row(
        "SELECT id,kind,created_at FROM private_roots WHERE root='generated-staging'",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    assert_eq!(saved, (17, "staging".into(), 123));
    let native: (String, String, i64) = current.query_row(
        "SELECT identity,body,bound_at FROM filesystem_roots WHERE root='generated-staging'",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    assert_eq!(native, ("generated-id".into(), "{}".into(), 456));
    assert!(current.execute("DELETE FROM private_roots", []).is_err());
    assert!(
        current
            .execute("UPDATE private_roots SET root='other'", [])
            .is_err()
    );
    assert!(current.execute("DELETE FROM filesystem_roots", []).is_err());
    assert!(
        current
            .execute("UPDATE filesystem_roots SET identity='other'", [])
            .is_err()
    );
    current.execute(
        "INSERT INTO private_roots(root,kind) VALUES ('generated-cache','cache')",
        [],
    )?;
    let id = current.last_insert_rowid();
    assert!(
        id > 17,
        "upgrade must preserve the private root ID sequence"
    );
    Ok(())
}

#[test]
fn legacy_catalog_timing_requires_acknowledgment_without_losing_cache()
-> Result<(), Box<dyn std::error::Error>> {
    let data = tempdir()?;
    for pending in [false, true] {
        let database = data.path().join(format!("{pending}.db"));
        let old = rusqlite::Connection::open(&database)?;
        for migration in [
            include_str!("../migrations/001_initial.sql"),
            include_str!("../migrations/002_questions.sql"),
            include_str!("../migrations/003_question_versions.sql"),
            include_str!("../migrations/004_plans.sql"),
            include_str!("../migrations/005_claim_generations.sql"),
            include_str!("../migrations/006_sessions.sql"),
            include_str!("../migrations/007_transfers.sql"),
            include_str!("../migrations/008_catalog.sql"),
        ] {
            old.execute_batch(migration)?;
        }
        old.pragma_update(None, "user_version", 8)?;
        if pending {
            old.execute(
                "UPDATE catalog_gate SET generation=2, lease_until_ms=1, next_request_ms=1",
                [],
            )?;
        }
        old.execute(
            "INSERT INTO catalog_cache VALUES ('fixture', x'01', zeroblob(32), 1, 2, 1)",
            [],
        )?;
        drop(old);
        let mut store = Store::open(&database)?;
        assert_eq!(
            matches!(
                store.catalog_status()?.state,
                domus::infrastructure::store::CatalogProviderState::Paused
            ),
            pending
        );
        if pending {
            assert!(store.claim_catalog_request().is_err());
            assert!(store.resume_catalog_requests(false).is_err());
            store.resume_catalog_requests(true)?;
            assert!(matches!(
                store.catalog_status()?.state,
                domus::infrastructure::store::CatalogProviderState::Backoff
            ));
        }
        let current = rusqlite::Connection::open(&database)?;
        let count: i64 =
            current.query_row("SELECT count(*) FROM catalog_cache", [], |row| row.get(0))?;
        assert_eq!(count, 1);
    }
    Ok(())
}
