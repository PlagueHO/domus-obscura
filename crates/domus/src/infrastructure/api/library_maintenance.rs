use super::*;
use crate::domain::library::{
    LibraryComparison, LibraryScanPolicy, LibrarySetup, SaveLibraryScanPolicy,
};

#[derive(Deserialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
pub struct RegisterSelectedLibraryFolder {
    pub root_id: String,
    pub paired: bool,
    pub kind: String,
}

pub(super) async fn library_setup(State(api): State<Api>) -> ApiResult<Json<LibrarySetup>> {
    let mut setup = api.database(|store| store.library_setup_snapshot()).await?;
    if let Some(id) = setup.primary_id {
        setup.primary_error = api
            .check_location_availability(id)
            .await
            .err()
            .map(|error| error.to_string());
    }
    Ok(Json(setup))
}

pub(super) async fn register_selected_library_folder(
    State(api): State<Api>,
    Json(request): Json<RegisterSelectedLibraryFolder>,
) -> ApiResult<Json<Location>> {
    api.require_configuration_write().await?;
    Ok(Json(
        api.database(move |store| {
            store.register_selected_library_folder(&request.root_id, request.paired, &request.kind)
        })
        .await?,
    ))
}

pub(super) async fn initialize_library_output(
    State(api): State<Api>,
    Json(_request): Json<ScanLocation>,
) -> ApiResult<Json<i64>> {
    api.require_configuration_write().await?;
    Ok(Json(
        api.database(|store| {
            super::super::server::configuration::ConfigurationService::save_output_settings(
                store,
                None,
                &OutputSettings::default(),
            )
        })
        .await?,
    ))
}

pub(super) async fn library_scan_policy(
    State(api): State<Api>,
) -> ApiResult<Json<LibraryScanPolicy>> {
    Ok(Json(
        api.database(|store| store.library_scan_policy()).await?,
    ))
}

pub(super) async fn save_library_scan_policy(
    State(api): State<Api>,
    Json(policy): Json<SaveLibraryScanPolicy>,
) -> ApiResult<Json<LibraryScanPolicy>> {
    api.require_configuration_write().await?;
    if api.0.production_worker.is_none() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "Scheduled scans require a configured background worker.",
        ));
    }
    Ok(Json(
        api.database(move |store| store.save_library_scan_policy(&policy))
            .await?,
    ))
}

pub(super) async fn scan_library(
    State(api): State<Api>,
    Json(_request): Json<ScanLocation>,
) -> ApiResult<(StatusCode, Json<Location>)> {
    api.require_configuration_write().await?;
    if let Some(worker) = &api.0.production_worker {
        let capacity = worker.queue_capacity;
        let binding = worker.binding(&api.0.service_configuration)?;
        return Ok((
            StatusCode::ACCEPTED,
            Json(
                api.database(move |store| {
                    store.enqueue_library_scan(capacity, &binding)?;
                    store.location(store.primary_library_id()?)
                })
                .await?,
            ),
        ));
    }
    Ok((
        StatusCode::OK,
        Json(
            api.database(|store| {
                let primary = store.primary_library_id()?;
                crate::application::scan_library(store, primary)?;
                store.location(primary)
            })
            .await?,
        ),
    ))
}

#[derive(Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(super) struct ComparisonQuery {
    after: String,
    limit: u16,
}

impl Default for ComparisonQuery {
    fn default() -> Self {
        Self {
            after: String::new(),
            limit: 50,
        }
    }
}

pub(super) async fn library_backup_comparison(
    State(api): State<Api>,
    Path(id): Path<i64>,
    Query(query): Query<ComparisonQuery>,
) -> ApiResult<Json<LibraryComparison>> {
    Ok(Json(
        api.database(move |store| store.compare_library_backup(id, &query.after, query.limit))
            .await?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tower::ServiceExt;
    type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;

    fn command(
        path: &str,
        body: &str,
        csrf: bool,
    ) -> Result<axum::http::Request<axum::body::Body>> {
        let mut builder = axum::http::Request::builder()
            .uri(path)
            .method("POST")
            .header(header::HOST, "localhost:8443")
            .header(header::ORIGIN, "https://localhost:8443")
            .header(header::CONTENT_TYPE, "application/json");
        if csrf {
            builder = builder.header("x-domus-csrf", "1");
        }
        let mut request = builder
            .body(axum::body::Body::from(body.to_owned()))
            .map_err(|_| Error::Internal("invalid fixture request"))?;
        request
            .extensions_mut()
            .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 12345))));
        Ok(request)
    }

    #[tokio::test]
    async fn stalled_library_check_does_not_block_database_reads() -> TestResult {
        let directory = super::super::super::permissions::private_test_directory()?;
        let media = directory.path().join("media");
        std::fs::create_dir(&media)?;
        let backup = directory.path().join("backup");
        std::fs::create_dir(&backup)?;
        let store = Store::open(&directory.path().join("state.db"))?;
        let primary = crate::application::add_location(&store, &media, "main")?;
        let backup = crate::application::add_location(&store, &backup, "backup")?;
        let api = Api::development("https://localhost:8443", store)?;
        let (entered, waiting) = tokio::sync::oneshot::channel();
        let (release, blocked) = std::sync::mpsc::channel();
        let checking = api.clone();
        let task = tokio::spawn(async move {
            checking
                .library_check(primary, Duration::from_millis(100), move |_| {
                    entered
                        .send(())
                        .map_err(|_| Error::Internal("test receiver closed"))?;
                    blocked
                        .recv()
                        .map_err(|_| Error::Internal("test sender closed"))?;
                    Ok(())
                })
                .await
        });
        waiting.await?;
        assert!(matches!(task.await?, Err(Error::Busy(_))));
        tokio::time::timeout(
            Duration::from_secs(2),
            api.check_location_availability(backup),
        )
        .await??;

        let router = api.clone().router();
        for path in ["/api/queue", "/api/library/setup"] {
            let mut request = axum::http::Request::builder()
                .uri(path)
                .header(header::HOST, "localhost:8443")
                .body(axum::body::Body::empty())?;
            request
                .extensions_mut()
                .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 12345))));
            let timeout = if path == "/api/queue" { 2 } else { 7 };
            let response = tokio::time::timeout(
                Duration::from_secs(timeout),
                router.clone().oneshot(request),
            )
            .await??;
            assert_eq!(response.status(), StatusCode::OK);
            if path == "/api/library/setup" {
                let body = axum::body::to_bytes(response.into_body(), 64 * 1024).await?;
                let setup: serde_json::Value = serde_json::from_slice(&body)?;
                assert_eq!(setup["primary_id"], primary);
                assert!(
                    setup["primary_error"]
                        .as_str()
                        .is_some_and(|error| error.contains("timed out"))
                );
            }
        }

        release.send(())?;
        let permit = tokio::time::timeout(
            Duration::from_secs(2),
            api.0.library_check_slots.clone().acquire_many_owned(4),
        )
        .await??;
        drop(permit);
        Ok(())
    }

    #[tokio::test]
    async fn concurrent_library_checks_wait_for_a_running_check() -> TestResult {
        let directory = super::super::super::permissions::private_test_directory()?;
        let store = Store::open(&directory.path().join("state.db"))?;
        let api = Api::development("https://localhost:8443", store)?;
        let (entered, waiting) = tokio::sync::oneshot::channel();
        let (release, blocked) = std::sync::mpsc::channel();
        let first = api.clone();
        let task = tokio::spawn(async move {
            first
                .library_check(1, Duration::from_secs(2), move |_| {
                    entered
                        .send(())
                        .map_err(|_| Error::Internal("test receiver closed"))?;
                    blocked
                        .recv()
                        .map_err(|_| Error::Internal("test sender closed"))?;
                    Ok(())
                })
                .await
        });
        waiting.await?;
        let second = api.library_check(1, Duration::from_secs(2), |_| Ok(()));
        tokio::pin!(second);
        assert!(futures_util::poll!(&mut second).is_pending());
        release.send(())?;
        task.await??;
        second.await?;
        Ok(())
    }

    #[test]
    fn stalled_library_check_does_not_block_runtime_shutdown() -> TestResult {
        let directory = super::super::super::permissions::private_test_directory()?;
        let store = Store::open(&directory.path().join("state.db"))?;
        let api = Api::development("https://localhost:8443", store)?;
        let (entered, waiting) = std::sync::mpsc::channel();
        let (release, blocked) = std::sync::mpsc::channel();
        let (exited, exiting) = std::sync::mpsc::channel();
        let (finished, completion) = std::sync::mpsc::channel();
        let owner = std::thread::spawn(move || -> std::io::Result<()> {
            let runtime = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()?;
            let result =
                runtime.block_on(api.library_check(1, Duration::from_millis(100), move |_| {
                    entered
                        .send(())
                        .map_err(|_| Error::Internal("test receiver closed"))?;
                    blocked
                        .recv()
                        .map_err(|_| Error::Internal("test sender closed"))?;
                    exited
                        .send(())
                        .map_err(|_| Error::Internal("test receiver closed"))?;
                    Ok(())
                }));
            assert!(matches!(result, Err(Error::Busy(_))));
            drop(runtime);
            finished
                .send(())
                .map_err(|_| std::io::Error::other("test completion receiver closed"))?;
            Ok(())
        });
        waiting.recv_timeout(Duration::from_secs(5))?;
        let stopped = completion.recv_timeout(Duration::from_secs(2)).is_ok();
        release.send(())?;
        owner
            .join()
            .map_err(|_| std::io::Error::other("test runtime panicked"))??;
        exiting.recv_timeout(Duration::from_secs(2))?;
        assert!(stopped, "a stalled library check blocked runtime shutdown");
        Ok(())
    }

    #[tokio::test]
    async fn library_maintenance_commands_keep_policy_csrf_and_primary_guards() -> TestResult {
        for read_only in [false, true] {
            let directory = super::super::super::permissions::private_test_directory()?;
            let mut store = Store::open(&directory.path().join("state.db"))?;
            let mut ids = Vec::new();
            for kind in ["main", "backup"] {
                let path = directory.path().join(kind);
                std::fs::create_dir(&path)?;
                ids.push(crate::application::add_location(&store, &path, kind)?);
            }
            store.save_settings(None, &OutputSettings::default())?;
            let source = store.source();
            let router = Api::development("https://localhost:8443", store)?
                .with_system_settings_read_only(read_only)?
                .with_production_worker(
                    super::super::super::production_worker::WorkerConfiguration {
                        queue_capacity: 64,
                        acquisition: None,
                        sharing: None,
                    },
                )?
                .router();
            for path in ["/api/library/scan", "/api/library/setup/output"] {
                assert_eq!(
                    router
                        .clone()
                        .oneshot(command(path, "{}", false)?)
                        .await?
                        .status(),
                    StatusCode::FORBIDDEN
                );
            }
            assert_eq!(
                router
                    .clone()
                    .oneshot(command(
                        &format!("/api/locations/{}/scan", ids[1]),
                        "{}",
                        true,
                    )?)
                    .await?
                    .status(),
                if read_only {
                    StatusCode::FORBIDDEN
                } else {
                    StatusCode::CONFLICT
                }
            );
            for (path, body) in [
                (
                    "/api/library/primary/inspect",
                    r#"{"path":"D:\\generated-media"}"#,
                ),
                (
                    "/api/library/primary/changes",
                    r#"{"path":"D:\\generated-media","expected_revision":"fixture","previous_location_id":null,"review_token":"fixture","confirm_separation":true}"#,
                ),
                ("/api/library/primary/changes/1/activate", "{}"),
                ("/api/library/primary/changes/1/cancel", "{}"),
            ] {
                assert_eq!(
                    router
                        .clone()
                        .oneshot(command(path, body, false)?)
                        .await?
                        .status(),
                    StatusCode::FORBIDDEN,
                );
                if read_only {
                    assert_eq!(
                        router
                            .clone()
                            .oneshot(command(path, body, true)?)
                            .await?
                            .status(),
                        StatusCode::FORBIDDEN,
                    );
                }
            }
            assert_eq!(
                router
                    .clone()
                    .oneshot(command("/api/library/scan", "{}", true)?)
                    .await?
                    .status(),
                if read_only {
                    StatusCode::FORBIDDEN
                } else {
                    StatusCode::ACCEPTED
                }
            );
            assert_eq!(
                router
                    .clone()
                    .oneshot(command(
                        "/api/library/folders",
                        r#"{"root_id":"unselected","paired":false,"kind":"backup"}"#,
                        true,
                    )?)
                    .await?
                    .status(),
                if read_only {
                    StatusCode::FORBIDDEN
                } else {
                    StatusCode::CONFLICT
                }
            );
            let inspect = source.open(super::super::super::store::StoreOpenMode::ReadCurrent)?;
            assert_eq!(
                inspect.worker_requests(Page::new(0, 100)?)?.len(),
                usize::from(!read_only)
            );
            assert_eq!(inspect.location(ids[0])?.coverage, "unknown");
            assert_eq!(inspect.location(ids[1])?.coverage, "unknown");
            let mut schedule = command(
                "/api/library/scan-policy",
                r#"{"expected_version":1,"interval_minutes":1440}"#,
                true,
            )?;
            *schedule.method_mut() = axum::http::Method::PUT;
            assert_eq!(
                router.clone().oneshot(schedule).await?.status(),
                if read_only {
                    StatusCode::FORBIDDEN
                } else {
                    StatusCode::OK
                },
            );
            assert_eq!(
                inspect.library_scan_policy()?.interval_minutes,
                if read_only { None } else { Some(1440) },
            );
        }
        Ok(())
    }
}
