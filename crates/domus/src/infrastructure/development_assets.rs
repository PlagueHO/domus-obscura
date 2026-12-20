//! Explicit supervised development assets. API requests never pass through Vite.
use crate::{Error, Result};
use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderName, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Semaphore;

const NONCE: &str = "__DOMUS_CSP_NONCE__";
const MAX_ASSET: usize = 8 * 1024 * 1024;

#[derive(Clone)]
pub(crate) struct ContentPolicy(pub HeaderValue);

pub(crate) struct DevelopmentAssets {
    target: reqwest::Url,
    origin: String,
    vite_modules: Vec<String>,
    client: reqwest::Client,
    requests: Semaphore,
    upgrades: Arc<Semaphore>,
    shutdown: tokio::sync::watch::Sender<()>,
}

impl DevelopmentAssets {
    pub(crate) fn new(target: &str, origin: &str, vite_modules: Vec<String>) -> Result<Self> {
        super::tls::initialize_crypto()?;
        let target = local_target(target)?;
        Ok(Self {
            target,
            origin: origin.into(),
            vite_modules,
            client: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(3))
                .timeout(Duration::from_secs(15))
                .build()
                .map_err(|_| Error::InvalidInput("development asset client failed".into()))?,
            requests: Semaphore::new(16),
            upgrades: Arc::new(Semaphore::new(4)),
            shutdown: tokio::sync::watch::channel(()).0,
        })
    }

    pub(crate) async fn response(&self, mut request: Request) -> Response {
        match self.forward(&mut request).await {
            Ok(response) => response,
            Err(error) => {
                eprintln!("Development asset request failed: {error}");
                (
                    StatusCode::BAD_GATEWAY,
                    "development assets are unavailable",
                )
                    .into_response()
            }
        }
    }

    async fn forward(&self, request: &mut Request) -> Result<Response> {
        let _request = self
            .requests
            .try_acquire()
            .map_err(|_| Error::Conflict("development asset capacity reached".into()))?;
        let path = request.uri().path();
        // Reject URL normalization before Vite can reinterpret a checked path.
        let mut target = self.target.clone();
        target.set_path(path);
        // Vite decodes module paths before it recognizes its filesystem namespace.
        let encoded_namespace = path
            .split('/')
            .nth(1)
            .is_some_and(|segment| segment.contains('%'));
        if request.method() != Method::GET
            || target.path() != path
            || encoded_namespace
            || path == "/api"
            || path.starts_with("/api/")
            || path == "/auth"
            || path.starts_with("/auth/")
            || (path.starts_with("/@fs")
                && !path.strip_prefix("/@fs/").is_some_and(|path| {
                    self.vite_modules
                        .iter()
                        .any(|module| module == path.trim_start_matches('/'))
                }))
            || path.starts_with("//")
        {
            return Ok(StatusCode::NOT_FOUND.into_response());
        }
        let upgrade = request.headers().contains_key(header::UPGRADE);
        if upgrade
            && (path != "/@domus-hmr"
                || request
                    .headers()
                    .get(header::ORIGIN)
                    .and_then(|value| value.to_str().ok())
                    != Some(self.origin.as_str()))
        {
            return Ok(StatusCode::FORBIDDEN.into_response());
        }
        target.set_query(request.uri().query());
        let mut upstream = self.client.get(target);
        if upgrade {
            for name in [
                "connection",
                "upgrade",
                "sec-websocket-key",
                "sec-websocket-version",
                "sec-websocket-protocol",
            ] {
                if let Some(value) = request.headers().get(name) {
                    upstream = upstream.header(name, value);
                }
            }
            upstream = upstream.header(header::ORIGIN, &self.origin);
        }
        let mut upstream = upstream
            .send()
            .await
            .map_err(|_| Error::Conflict("Vite connection failed".into()))?;
        let status = upstream.status();
        let mut response = Response::builder().status(status);
        for name in [
            "content-type",
            "upgrade",
            "connection",
            "sec-websocket-accept",
            "sec-websocket-protocol",
        ] {
            if let Some(value) = upstream.headers().get(name) {
                response = response.header(HeaderName::from_static(name), value);
            }
        }
        if upgrade && status == StatusCode::SWITCHING_PROTOCOLS {
            let permit =
                self.upgrades.clone().try_acquire_owned().map_err(|_| {
                    Error::Conflict("development hot-reload capacity reached".into())
                })?;
            let incoming = hyper::upgrade::on(request);
            let mut outgoing = upstream
                .upgrade()
                .await
                .map_err(|_| Error::Conflict("Vite hot-reload upgrade failed".into()))?;
            let mut shutdown = self.shutdown.subscribe();
            tokio::spawn(async move {
                let _permit = permit;
                let result = tokio::select! {
                    _ = shutdown.changed() => return,
                    result = tokio::time::timeout(Duration::from_secs(1800), async {
                        let incoming = incoming.await.map_err(std::io::Error::other)?;
                        let mut incoming = hyper_util::rt::TokioIo::new(incoming);
                        tokio::io::copy_bidirectional(&mut incoming, &mut outgoing).await
                    }) => result,
                };
                match result {
                    Ok(Ok(_)) => {}
                    Ok(Err(error)) => {
                        eprintln!("Development hot-reload connection failed: {error}")
                    }
                    Err(_) => eprintln!("Development hot-reload connection timed out."),
                }
            });
            return response
                .body(Body::empty())
                .map_err(|_| Error::Internal("development upgrade response failed"));
        }
        let html = upstream
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| value.starts_with("text/html"));
        let mut bytes = Vec::new();
        while let Some(chunk) = upstream
            .chunk()
            .await
            .map_err(|_| Error::Conflict("Vite asset read failed".into()))?
        {
            if bytes.len() + chunk.len() > MAX_ASSET {
                return Err(Error::InvalidInput(
                    "Vite asset exceeds its size limit".into(),
                ));
            }
            bytes.extend_from_slice(&chunk);
        }
        let policy = if html && status.is_success() {
            let nonce = openidconnect::Nonce::new_random();
            let html = String::from_utf8(bytes)
                .map_err(|_| Error::InvalidInput("Vite HTML is not UTF-8".into()))?;
            bytes = html.replace(NONCE, nonce.secret()).into_bytes();
            Some(ContentPolicy(HeaderValue::from_str(&format!(
                "default-src 'self'; script-src 'self' 'nonce-{}'; style-src 'self' 'nonce-{}'; style-src-attr 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' {}; media-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
                nonce.secret(), nonce.secret(), self.origin.replacen("http", "ws", 1)
            )).map_err(|_| Error::Internal("development content policy failed"))?))
        } else {
            None
        };
        let mut response = response
            .body(Body::from(bytes))
            .map_err(|_| Error::Internal("development asset response failed"))?;
        if let Some(policy) = policy {
            response.extensions_mut().insert(policy);
        }
        Ok(response)
    }
}

fn local_target(value: &str) -> Result<reqwest::Url> {
    let url = reqwest::Url::parse(value)
        .map_err(|_| Error::InvalidInput("invalid Vite origin".into()))?;
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(Error::InvalidInput(
            "Vite requires an exact IPv4 loopback HTTP origin".into(),
        ));
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn development_assets_reject_remote_and_ambiguous_targets() {
        assert!(local_target("http://127.0.0.1:5173").is_ok());
        for value in [
            "https://127.0.0.1:5173",
            "http://localhost:5173",
            "http://192.0.2.1:5173",
            "http://127.0.0.1:5173/api",
            "http://user@127.0.0.1:5173",
            "http://127.0.0.1:5173?target=other",
        ] {
            assert!(local_target(value).is_err());
        }
    }

    #[tokio::test]
    async fn development_assets_keep_commands_and_credentials_out_of_vite()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let target = format!("http://{}", listener.local_addr()?);
        let app = axum::Router::new().fallback(|request: Request| async move {
            assert!(!request.headers().contains_key(header::COOKIE));
            assert!(!request.headers().contains_key(header::AUTHORIZATION));
            (
                [(header::CONTENT_TYPE, "text/html")],
                format!("<script nonce=\"{NONCE}\">connected</script>"),
            )
        });
        let server = tokio::spawn(async move { axum::serve(listener, app).await });
        let assets = DevelopmentAssets::new(
            &target,
            "http://127.0.0.1:8080",
            vec!["approved/env.mjs".into()],
        )?;
        for (method, path) in [
            (Method::POST, "/main.tsx"),
            (Method::GET, "/api/missing"),
            (Method::GET, "/auth/missing"),
            (Method::GET, "/@fs/private-config.json"),
            (Method::GET, "/@fs/approved/env.mjs/other"),
            (Method::GET, "/@fs/approved/other.mjs"),
            (Method::GET, "/@%66s/private-config.js"),
            (Method::GET, "/%40fs/private-config.js"),
            (Method::GET, "/%61pi/private.js"),
            (Method::GET, "/safe/../@fs/unapproved/source.ts"),
            (Method::GET, "/safe/%2e%2e/@fs/unapproved/source.ts"),
            (Method::GET, "/safe/.%2E/@fs/unapproved/source.ts"),
            (Method::GET, "/safe/%2E./@fs/unapproved/source.ts"),
            (Method::GET, "/safe/./source.ts"),
            (Method::GET, "/safe/%2E/source.ts"),
            (Method::GET, "/safe/../api/missing"),
            (Method::GET, "/safe/../@fs/approved/env.mjs"),
        ] {
            let request = Request::builder()
                .method(method)
                .uri(path)
                .body(Body::empty())?;
            assert_eq!(
                assets.response(request).await.status(),
                StatusCode::NOT_FOUND
            );
        }
        for path in [
            "/api.ts",
            "/@fs/approved/env.mjs",
            "/@fs//approved/env.mjs",
            "/safe/file%2ets",
        ] {
            let request = Request::builder().uri(path).body(Body::empty())?;
            assert_eq!(assets.response(request).await.status(), StatusCode::OK);
        }
        let request = Request::builder()
            .uri("/@domus-hmr")
            .header(header::UPGRADE, "websocket")
            .body(Body::empty())?;
        assert_eq!(
            assets.response(request).await.status(),
            StatusCode::FORBIDDEN
        );
        let request = Request::builder()
            .uri("/")
            .header(header::COOKIE, "private=secret")
            .header(header::AUTHORIZATION, "Bearer secret")
            .body(Body::empty())?;
        let response = assets.response(request).await;
        assert_eq!(response.status(), StatusCode::OK);
        let policy = response
            .extensions()
            .get::<ContentPolicy>()
            .ok_or("missing development CSP")?
            .0
            .to_str()?
            .to_owned();
        let bytes = axum::body::to_bytes(response.into_body(), MAX_ASSET).await?;
        let html = String::from_utf8(bytes.to_vec())?;
        assert!(!html.contains(NONCE));
        let nonce = html.split('"').nth(1).ok_or("missing development nonce")?;
        assert!(policy.contains(&format!("'nonce-{nonce}'")));
        assert!(policy.contains("ws://127.0.0.1:8080"));
        assert!(!policy.contains("script-src 'unsafe-inline'"));
        server.abort();
        let _ = server.await;
        Ok(())
    }
}
