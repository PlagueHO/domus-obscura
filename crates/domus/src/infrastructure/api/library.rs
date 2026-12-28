use super::*;
use crate::domain::library::*;

#[derive(Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(super) struct LibraryPageQuery {
    after: i64,
    offset: Option<i64>,
    limit: u16,
    artist: Option<i64>,
    folder: String,
}

impl Default for LibraryPageQuery {
    fn default() -> Self {
        Self {
            after: 0,
            offset: None,
            limit: 50,
            artist: None,
            folder: String::new(),
        }
    }
}

impl LibraryPageQuery {
    /// Rows to skip in name order, or `None` for the saved-id cursor order.
    fn name_page(&self) -> crate::Result<Option<Page>> {
        match self.offset {
            None => Ok(None),
            Some(_) if self.after != 0 || self.artist.is_some() => Err(crate::Error::InvalidInput(
                "offset cannot be combined with after or artist".into(),
            )),
            Some(offset) => Page::new(offset, self.limit).map(Some),
        }
    }
}

#[derive(Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(super) struct LibrarySearchQuery {
    q: String,
    after: i64,
    limit: u16,
}

impl Default for LibrarySearchQuery {
    fn default() -> Self {
        Self {
            q: String::new(),
            after: 0,
            limit: 50,
        }
    }
}

pub(super) async fn library_artists(
    State(api): State<Api>,
    Path(id): Path<i64>,
    Query(q): Query<LibraryPageQuery>,
) -> ApiResult<Json<Vec<LibraryArtist>>> {
    let by_name = q.name_page()?;
    let page = Page::new(q.after, q.limit)?;
    Ok(Json(
        api.database(move |store| match by_name {
            Some(page) => store.library_artists_by_name(id, page),
            None => store.library_artists(id, page),
        })
        .await?,
    ))
}

pub(super) async fn library_artist(
    State(api): State<Api>,
    Path((id, artist)): Path<(i64, i64)>,
) -> ApiResult<Json<LibraryArtist>> {
    Ok(Json(
        api.database(move |store| store.library_artist(id, artist))
            .await?,
    ))
}

pub(super) async fn library_letters(
    State(api): State<Api>,
    Path(id): Path<i64>,
) -> ApiResult<Json<LibraryLetters>> {
    Ok(Json(
        api.database(move |store| store.library_letters(id)).await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct LibraryIndexQuery {
    kind: LibraryIndexKind,
    offset: Option<i64>,
    letter: Option<String>,
    limit: Option<u16>,
}

pub(super) async fn library_index(
    State(api): State<Api>,
    Path(id): Path<i64>,
    Query(q): Query<LibraryIndexQuery>,
) -> ApiResult<Json<LibraryIndexPage>> {
    let page = Page::new(q.offset.unwrap_or_default(), q.limit.unwrap_or(50))?;
    Ok(Json(
        api.database(move |store| store.library_index(id, q.kind, page, q.letter.as_deref()))
            .await?,
    ))
}

pub(super) async fn library_summary(
    State(api): State<Api>,
    Path(id): Path<i64>,
) -> ApiResult<Json<LibrarySummary>> {
    Ok(Json(
        api.database(move |store| store.library_summary(id)).await?,
    ))
}

pub(super) async fn library_search_artists(
    State(api): State<Api>,
    Path(id): Path<i64>,
    Query(q): Query<LibrarySearchQuery>,
) -> ApiResult<Json<Vec<LibraryArtist>>> {
    let page = Page::new(q.after, q.limit)?;
    Ok(Json(
        api.database(move |store| store.library_search_artists(id, &q.q, page))
            .await?,
    ))
}

pub(super) async fn library_search_albums(
    State(api): State<Api>,
    Path(id): Path<i64>,
    Query(q): Query<LibrarySearchQuery>,
) -> ApiResult<Json<Vec<LibraryAlbum>>> {
    let page = Page::new(q.after, q.limit)?;
    Ok(Json(
        api.database(move |store| store.library_search_albums(id, &q.q, page))
            .await?,
    ))
}

pub(super) async fn library_search_tracks(
    State(api): State<Api>,
    Path(id): Path<i64>,
    Query(q): Query<LibrarySearchQuery>,
) -> ApiResult<Json<Vec<LibraryFile>>> {
    let page = Page::new(q.after, q.limit)?;
    Ok(Json(
        api.database(move |store| store.library_search_tracks(id, &q.q, page))
            .await?,
    ))
}

pub(super) async fn library_albums(
    State(api): State<Api>,
    Path(id): Path<i64>,
    Query(q): Query<LibraryPageQuery>,
) -> ApiResult<Json<Vec<LibraryAlbum>>> {
    let by_title = q.name_page()?;
    let page = Page::new(q.after, q.limit)?;
    Ok(Json(
        api.database(move |store| match by_title {
            Some(page) => store.library_albums_by_title(id, page),
            None => store.library_albums(id, q.artist, page),
        })
        .await?,
    ))
}

pub(super) async fn library_album(
    State(api): State<Api>,
    Path((id, album)): Path<(i64, i64)>,
) -> ApiResult<Json<LibraryAlbum>> {
    Ok(Json(
        api.database(move |store| store.library_album(id, album))
            .await?,
    ))
}

pub(super) async fn library_album_files(
    State(api): State<Api>,
    Path((id, album)): Path<(i64, i64)>,
    Query(q): Query<LibraryPageQuery>,
) -> ApiResult<Json<Vec<LibraryFile>>> {
    let page = Page::new(q.after, q.limit)?;
    Ok(Json(
        api.database(move |store| store.library_album_files(id, album, page))
            .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct LibraryTrackQuery {
    cursor: Option<String>,
    limit: Option<u16>,
}

pub(super) async fn library_album_tracks(
    State(api): State<Api>,
    Path((id, album)): Path<(i64, i64)>,
    Query(q): Query<LibraryTrackQuery>,
) -> ApiResult<Json<LibraryTrackPage>> {
    Ok(Json(
        api.database(move |store| {
            store.library_album_tracks(id, album, q.cursor.as_deref(), q.limit.unwrap_or(50))
        })
        .await?,
    ))
}

pub(super) async fn library_album_assets(
    State(api): State<Api>,
    Path((id, album)): Path<(i64, i64)>,
    Query(q): Query<LibraryPageQuery>,
) -> ApiResult<Json<Vec<LibraryFile>>> {
    let page = Page::new(q.after, q.limit)?;
    Ok(Json(
        api.database(move |store| store.library_album_assets(id, album, page))
            .await?,
    ))
}

pub(super) async fn library_file(
    State(api): State<Api>,
    Path((id, entry)): Path<(i64, i64)>,
) -> ApiResult<Json<LibraryFile>> {
    Ok(Json(
        api.database(move |store| store.library_file(id, entry))
            .await?,
    ))
}

pub(super) async fn library_coverage(
    State(api): State<Api>,
    Path(id): Path<i64>,
    Query(q): Query<LibraryPageQuery>,
) -> ApiResult<Json<LibraryCoverage>> {
    let folder = LibraryPath::parse(&q.folder)?;
    Ok(Json(
        api.database(move |store| store.library_coverage(id, &folder))
            .await?,
    ))
}

pub(super) async fn library_matches(
    State(api): State<Api>,
    Path(id): Path<i64>,
    Json(queries): Json<Vec<LibraryMatchQuery>>,
) -> ApiResult<Json<LibraryMatches>> {
    Ok(Json(
        api.database(move |store| store.library_matches(id, &queries))
            .await?,
    ))
}

#[derive(Deserialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
pub struct RefreshLibraryFolder {
    pub folder: String,
}

#[derive(Serialize, ts_rs::TS)]
pub struct LibraryRefresh {
    pub coverage: LibraryCoverage,
    pub request: Option<super::super::production_worker::WorkerRequest>,
}

pub(super) async fn library_refresh(
    State(api): State<Api>,
    Path(id): Path<i64>,
    Json(request): Json<RefreshLibraryFolder>,
) -> ApiResult<(StatusCode, Json<LibraryRefresh>)> {
    api.require_configuration_write().await?;
    let folder = LibraryPath::parse(&request.folder)?;
    if let Some(worker) = &api.0.production_worker {
        let capacity = worker.queue_capacity;
        let binding = worker.binding(&api.0.service_configuration)?;
        return Ok((
            StatusCode::ACCEPTED,
            Json(
                api.database(move |store| {
                    let request = store.enqueue_worker(
                        super::super::production_worker::WorkerOperation::RefreshFolder {
                            location_id: id,
                            folder: folder.as_str().into(),
                        },
                        capacity,
                        &binding,
                    )?;
                    Ok(LibraryRefresh {
                        coverage: store.library_coverage(id, &folder)?,
                        request: Some(request),
                    })
                })
                .await?,
            ),
        ));
    }
    Ok((
        StatusCode::OK,
        Json(
            api.database(move |store| {
                crate::application::refresh_library_folder(store, id, &folder)?;
                Ok(LibraryRefresh {
                    coverage: store.library_coverage(id, &folder)?,
                    request: None,
                })
            })
            .await?,
        ),
    ))
}

pub(super) async fn library_preview(
    State(api): State<Api>,
    Path((id, entry)): Path<(i64, i64)>,
) -> ApiResult<Response> {
    // Card grids ask for many covers at once; queue them because the processor rejects when full.
    let _slot = api
        .0
        .preview_slot
        .acquire()
        .await
        .map_err(|_| Error::Internal("library preview admission closed"))?;
    let bytes = api
        .database(move |store| crate::application::library_jpeg_input(store, id, entry))
        .await?;
    let preview = api
        .0
        .services
        .images
        .process_local(
            bytes,
            crate::application::services::images::ImageOptions {
                size: Some(crate::domain::ArtworkSize::Small),
                background: None,
            },
        )
        .await?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/jpeg"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        preview.jpeg,
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tower::ServiceExt;
    type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;

    fn request(
        path: &str,
        body: Option<&str>,
        csrf: bool,
    ) -> Result<axum::http::Request<axum::body::Body>> {
        let mut builder = axum::http::Request::builder()
            .uri(path)
            .header(header::HOST, "localhost:8443");
        if body.is_some() {
            builder = builder
                .method("POST")
                .header(header::ORIGIN, "https://localhost:8443")
                .header(header::CONTENT_TYPE, "application/json");
            if csrf {
                builder = builder.header("x-domus-csrf", "1");
            }
        }
        let mut request = builder
            .body(axum::body::Body::from(body.unwrap_or("").to_owned()))
            .map_err(|_| Error::Internal("invalid fixture request"))?;
        request
            .extensions_mut()
            .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 12345))));
        Ok(request)
    }

    #[tokio::test]
    async fn library_api_offline_refresh_is_guarded_read_only_and_job_free() -> TestResult {
        for read_only in [false, true] {
            let state = super::super::super::permissions::private_test_directory()?;
            let media = state.path().join("media");
            std::fs::create_dir(&media)?;
            let database = state.path().join("state.db");
            let store = Store::open(&database)?;
            let location = crate::application::add_location(&store, &media, "main")?;
            let api = Api::development("https://localhost:8443", store)?
                .with_system_settings_read_only(read_only)?
                .with_production_worker(
                    super::super::super::production_worker::WorkerConfiguration {
                        queue_capacity: 2,
                        acquisition: None,
                        sharing: None,
                    },
                )?;
            let router = api.router();
            let path = format!("/api/locations/{location}/library/refresh");
            assert_eq!(
                router
                    .clone()
                    .oneshot(request(&path, Some(r#"{"folder":""}"#), false)?)
                    .await?
                    .status(),
                StatusCode::FORBIDDEN
            );
            assert_eq!(
                router
                    .clone()
                    .oneshot(request(&path, Some(r#"{"folder":""}"#), true)?)
                    .await?
                    .status(),
                if read_only {
                    StatusCode::FORBIDDEN
                } else {
                    StatusCode::ACCEPTED
                }
            );
            let match_path = format!("/api/locations/{location}/library/matches");
            let matches = router
                .clone()
                .oneshot(request(
                    &match_path,
                    Some(r#"[{"artist":"A","album":"B"}]"#),
                    true,
                )?)
                .await?;
            assert_eq!(matches.status(), StatusCode::OK);
            let body: serde_json::Value = serde_json::from_slice(
                &axum::body::to_bytes(matches.into_body(), 1024 * 1024).await?,
            )?;
            assert_eq!(body["coverage"]["coverage"], "unknown");
            assert_eq!(body["matches"][0]["albums"], serde_json::json!([]));
            for bad in ["../escape", "a:b", "a\\b"] {
                let body = serde_json::json!({"folder":bad}).to_string();
                assert_eq!(
                    router
                        .clone()
                        .oneshot(request(&path, Some(&body), true)?)
                        .await?
                        .status(),
                    if read_only {
                        StatusCode::FORBIDDEN
                    } else {
                        StatusCode::BAD_REQUEST
                    }
                );
            }
            let store = Store::open_read_current(&database)?;
            assert!(store.jobs(Page::new(0, 200)?)?.is_empty());
            assert_eq!(store.location(location)?.coverage, "unknown");
            assert_eq!(
                store.worker_requests(Page::new(0, 200)?)?.len(),
                if read_only { 0 } else { 1 }
            );
        }
        Ok(())
    }

    #[tokio::test]
    async fn library_api_preview_queue_leaves_room_for_album_reads() -> TestResult {
        let state = super::super::super::permissions::private_test_directory()?;
        let media = state.path().join("media");
        std::fs::create_dir(&media)?;
        let store = Store::open(&state.path().join("state.db"))?;
        let location = crate::application::add_location(&store, &media, "main")?;
        let api = Api::development("https://localhost:8443", store)?;
        let router = api.router();
        let _processor = api.0.preview_slot.acquire().await?;
        let path = format!("/api/locations/{location}/library/files/1/preview");
        let mut waiting = Vec::new();
        for _ in 0..32 {
            let mut preview = Box::pin(router.clone().oneshot(request(&path, None, false)?));
            assert!(futures_util::poll!(&mut preview).is_pending());
            waiting.push(preview);
        }

        assert_eq!(
            router
                .clone()
                .oneshot(request(
                    &format!("/api/locations/{location}/library/albums"),
                    None,
                    false,
                )?)
                .await?
                .status(),
            StatusCode::OK
        );
        let mut excess = Box::pin(router.oneshot(request(&path, None, false)?));
        let std::task::Poll::Ready(response) = futures_util::poll!(&mut excess) else {
            panic!("excess previews must not wait for the processor");
        };
        assert_eq!(response?.status(), StatusCode::SERVICE_UNAVAILABLE);
        Ok(())
    }

    #[tokio::test]
    async fn library_api_previews_decode_and_reject_changed_assets() -> TestResult {
        use std::io::Cursor;
        let state = super::super::super::permissions::private_test_directory()?;
        let media = state.path().join("media");
        std::fs::create_dir(&media)?;
        let mut jpeg = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
            16,
            16,
            image::Rgb([30, 60, 90]),
        ))
        .write_to(&mut jpeg, image::ImageFormat::Jpeg)?;
        std::fs::write(media.join("folder.jpg"), jpeg.get_ref())?;
        let database = state.path().join("state.db");
        let mut store = Store::open(&database)?;
        let location = crate::application::add_location(&store, &media, "main")?;
        crate::application::scan_location(&mut store, location)?;
        let entry = store
            .browse(location, &LibraryPath::parse("")?, Page::new(0, 10)?)?
            .remove(0)
            .id;
        let router = Api::development("https://localhost:8443", store)?.router();
        let path = format!("/api/locations/{location}/library/files/{entry}/preview");
        let response = router.clone().oneshot(request(&path, None, false)?).await?;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "image/jpeg");
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        let bytes = axum::body::to_bytes(response.into_body(), 8 * 1024 * 1024).await?;
        assert!(bytes.starts_with(&[0xff, 0xd8]));
        assert_eq!(std::fs::read(media.join("folder.jpg"))?, *jpeg.get_ref());
        std::fs::write(media.join("folder.jpg"), b"not a JPEG")?;
        assert_eq!(
            router.oneshot(request(&path, None, false)?).await?.status(),
            StatusCode::CONFLICT
        );
        Ok(())
    }
}
