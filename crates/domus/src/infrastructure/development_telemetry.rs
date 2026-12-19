//! Opt-in local diagnostics. Only fixed event fields and route templates leave the API.
use crate::{Error, Result};
use axum::body::Bytes;
use axum::http::{self, Method};
use opentelemetry::KeyValue;
use opentelemetry::logs::{LogRecord, Logger, LoggerProvider, Severity};
use opentelemetry::metrics::{Counter, Histogram, MeterProvider};
use opentelemetry::trace::{Span, SpanKind, Tracer, TracerProvider};
use opentelemetry_http::{HttpClient, HttpError};
use opentelemetry_otlp::{WithExportConfig, WithHttpConfig};
use opentelemetry_sdk::{Resource, logs, metrics, trace};
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::time::{Duration, Instant};

const EXPORT_TIMEOUT: Duration = Duration::from_secs(3);

pub(crate) struct DevelopmentTelemetry {
    traces: trace::SdkTracerProvider,
    logs: logs::SdkLoggerProvider,
    metrics: metrics::SdkMeterProvider,
    tracer: trace::SdkTracer,
    logger: logs::SdkLogger,
    count: Counter<u64>,
    duration: Histogram<f64>,
}

pub(crate) struct RequestTrace {
    span: trace::Span,
    started: Instant,
    method: &'static str,
    route: String,
}

impl DevelopmentTelemetry {
    /// Call on a blocking thread. The exporter owns bounded background queues.
    pub(crate) fn new() -> Result<Self> {
        let endpoint = std::env::var("OTEL_EXPORTER_OTLP_ENDPOINT")
            .map_err(|_| Error::InvalidInput("Aspire telemetry endpoint is missing".into()))?;
        let protocol = std::env::var("OTEL_EXPORTER_OTLP_PROTOCOL")
            .map_err(|_| Error::InvalidInput("Aspire telemetry protocol is missing".into()))?;
        let headers = std::env::var("OTEL_EXPORTER_OTLP_HEADERS").map_err(|_| {
            Error::InvalidInput("Aspire telemetry authentication is missing".into())
        })?;
        Self::configured(&endpoint, &protocol, &headers)
    }

    fn configured(endpoint: &str, protocol: &str, headers: &str) -> Result<Self> {
        let endpoint = checked_endpoint(endpoint, protocol)?;
        let headers = checked_headers(headers)?;
        super::tls::initialize_crypto()?;
        let client = ExportClient {
            endpoint: endpoint.clone(),
            key: http::HeaderValue::from_str(&headers["x-otlp-api-key"]).map_err(|_| {
                Error::InvalidInput("invalid local telemetry authentication".into())
            })?,
            client: reqwest::blocking::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(EXPORT_TIMEOUT)
                .timeout(EXPORT_TIMEOUT)
                .build()
                .map_err(|_| Error::Internal("telemetry client initialization failed"))?,
        };
        let resource = Resource::builder_empty().with_service_name("api").build();
        let exporter = opentelemetry_otlp::SpanExporter::builder()
            .with_http()
            .with_http_client(client.clone())
            .with_endpoint(format!("{endpoint}v1/traces"))
            .with_protocol(opentelemetry_otlp::Protocol::HttpBinary)
            .with_headers(headers.clone())
            .with_timeout(EXPORT_TIMEOUT)
            .with_retry_policy(opentelemetry_otlp::RetryPolicy::disabled())
            .build()
            .map_err(|_| Error::Internal("trace exporter initialization failed"))?;
        let processor = trace::BatchSpanProcessor::builder(exporter)
            .with_batch_config(
                trace::BatchConfigBuilder::default()
                    .with_max_queue_size(256)
                    .with_max_export_batch_size(64)
                    .with_scheduled_delay(Duration::from_secs(1))
                    .build(),
            )
            .build();
        let traces = trace::SdkTracerProvider::builder()
            .with_resource(resource.clone())
            .with_span_processor(processor)
            .build();
        let exporter = opentelemetry_otlp::LogExporter::builder()
            .with_http()
            .with_http_client(client.clone())
            .with_endpoint(format!("{endpoint}v1/logs"))
            .with_protocol(opentelemetry_otlp::Protocol::HttpBinary)
            .with_headers(headers.clone())
            .with_timeout(EXPORT_TIMEOUT)
            .with_retry_policy(opentelemetry_otlp::RetryPolicy::disabled())
            .build()
            .map_err(|_| Error::Internal("log exporter initialization failed"))?;
        let processor = logs::BatchLogProcessor::builder(exporter)
            .with_batch_config(
                logs::BatchConfigBuilder::default()
                    .with_max_queue_size(256)
                    .with_max_export_batch_size(64)
                    .with_scheduled_delay(Duration::from_secs(1))
                    .build(),
            )
            .build();
        let logs = logs::SdkLoggerProvider::builder()
            .with_resource(resource.clone())
            .with_log_processor(processor)
            .build();
        let exporter = opentelemetry_otlp::MetricExporter::builder()
            .with_http()
            .with_http_client(client)
            .with_endpoint(format!("{endpoint}v1/metrics"))
            .with_protocol(opentelemetry_otlp::Protocol::HttpBinary)
            .with_headers(headers)
            .with_timeout(EXPORT_TIMEOUT)
            .with_retry_policy(opentelemetry_otlp::RetryPolicy::disabled())
            .build()
            .map_err(|_| Error::Internal("metric exporter initialization failed"))?;
        let metrics = metrics::SdkMeterProvider::builder()
            .with_resource(resource)
            .with_reader(
                metrics::PeriodicReader::builder(exporter)
                    .with_interval(Duration::from_secs(5))
                    .build(),
            )
            .build();
        let meter = metrics.meter("domus.http");
        Ok(Self {
            tracer: traces.tracer("domus.http"),
            logger: logs.logger("domus.http"),
            count: meter.u64_counter("domus.http.server.requests").build(),
            duration: meter
                .f64_histogram("http.server.request.duration")
                .with_unit("s")
                .with_boundaries(vec![
                    0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1.0, 2.5, 5.0, 7.5, 10.0,
                ])
                .build(),
            traces,
            logs,
            metrics,
        })
    }

    pub(crate) fn begin(&self, method: &Method, route: &str) -> RequestTrace {
        let method = match *method {
            Method::GET => "GET",
            Method::POST => "POST",
            Method::PUT => "PUT",
            Method::PATCH => "PATCH",
            Method::DELETE => "DELETE",
            Method::HEAD => "HEAD",
            Method::OPTIONS => "OPTIONS",
            _ => "OTHER",
        };
        let span = self
            .tracer
            .span_builder(format!("{method} {route}"))
            .with_kind(SpanKind::Server)
            .with_attributes([
                KeyValue::new("http.request.method", method),
                KeyValue::new("http.route", route.to_owned()),
            ])
            .start(&self.tracer);
        RequestTrace {
            span,
            started: Instant::now(),
            method,
            route: route.into(),
        }
    }

    pub(crate) fn finish(&self, mut request: RequestTrace, status: u16) {
        let attributes = [
            KeyValue::new("http.request.method", request.method),
            KeyValue::new("http.route", request.route.clone()),
            KeyValue::new("http.response.status_code", i64::from(status)),
        ];
        request.span.set_attribute(attributes[2].clone());
        if status >= 500 {
            request
                .span
                .set_status(opentelemetry::trace::Status::error("HTTP server error"));
        }
        self.count.add(1, &attributes);
        self.duration
            .record(request.started.elapsed().as_secs_f64(), &attributes);
        let context = request.span.span_context();
        let mut record = self.logger.create_log_record();
        record.set_event_name("domus.http.request.completed");
        record.set_body("HTTP request completed".into());
        record.set_severity_number(Severity::Info);
        record.set_trace_context(
            context.trace_id(),
            context.span_id(),
            Some(context.trace_flags()),
        );
        record.add_attribute("http.request.method", request.method);
        record.add_attribute("http.route", request.route);
        record.add_attribute("http.response.status_code", i64::from(status));
        self.logger.emit(record);
        request.span.end();
    }

    pub(crate) fn shutdown(&self) -> Result<()> {
        let traces = self.traces.shutdown_with_timeout(Duration::from_secs(5));
        let logs = self.logs.shutdown_with_timeout(Duration::from_secs(5));
        let metrics = self.metrics.shutdown_with_timeout(Duration::from_secs(5));
        if traces.is_err() || logs.is_err() || metrics.is_err() {
            return Err(Error::Internal("local telemetry flush failed"));
        }
        Ok(())
    }
}

fn checked_endpoint(value: &str, protocol: &str) -> Result<reqwest::Url> {
    let url = reqwest::Url::parse(value)
        .map_err(|_| Error::InvalidInput("invalid local telemetry endpoint".into()))?;
    if protocol != "http/protobuf"
        || url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port().is_none()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(Error::InvalidInput(
            "telemetry requires an explicit loopback HTTP/protobuf receiver".into(),
        ));
    }
    Ok(url)
}

fn checked_headers(value: &str) -> Result<HashMap<String, String>> {
    let (_, value) = value
        .split_once('=')
        .filter(|(name, value)| {
            name.eq_ignore_ascii_case("x-otlp-api-key")
                && !value.is_empty()
                && value.len() <= 512
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-_+/=".contains(&byte))
        })
        .ok_or(Error::InvalidInput(
            "invalid local telemetry authentication".into(),
        ))?;
    Ok(HashMap::from([("x-otlp-api-key".into(), value.into())]))
}

#[derive(Clone)]
struct ExportClient {
    client: reqwest::blocking::Client,
    endpoint: reqwest::Url,
    key: http::HeaderValue,
}

impl std::fmt::Debug for ExportClient {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("LocalTelemetryClient")
            .finish_non_exhaustive()
    }
}

impl HttpClient for ExportClient {
    fn send_bytes<'a, 'b>(
        &'a self,
        mut request: http::Request<Bytes>,
    ) -> Pin<
        Box<dyn Future<Output = std::result::Result<http::Response<Bytes>, HttpError>> + Send + 'b>,
    >
    where
        Self: 'b,
        'a: 'b,
    {
        Box::pin(async move {
            let destination = reqwest::Url::parse(&request.uri().to_string());
            if !destination.is_ok_and(|url| {
                url.origin() == self.endpoint.origin()
                    && matches!(url.path(), "/v1/traces" | "/v1/logs" | "/v1/metrics")
                    && url.query().is_none()
                    && url.username().is_empty()
                    && url.password().is_none()
            }) {
                eprintln!("Local telemetry destination differs from the approved receiver.");
                return Err(
                    Box::new(std::io::Error::other("invalid local telemetry destination"))
                        as HttpError,
                );
            }
            request.headers_mut().clear();
            request.headers_mut().insert(
                http::header::CONTENT_TYPE,
                http::HeaderValue::from_static("application/x-protobuf"),
            );
            request
                .headers_mut()
                .insert("x-otlp-api-key", self.key.clone());
            match self.client.send_bytes(request).await {
                Ok(response) if response.status().is_success() => Ok(response),
                _ => {
                    eprintln!(
                        "Local telemetry export failed; check the authenticated dashboard receiver."
                    );
                    Err(
                        Box::new(std::io::Error::other("local telemetry export failed"))
                            as HttpError,
                    )
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn telemetry_rejects_remote_receivers_and_invalid_credentials() {
        assert!(checked_endpoint("http://127.0.0.1:18891", "http/protobuf").is_ok());
        for endpoint in [
            "http://192.0.2.1:4318",
            "http://user@localhost:4318",
            "http://localhost:4318?secret=x",
        ] {
            assert!(checked_endpoint(endpoint, "http/protobuf").is_err());
        }
        assert!(checked_endpoint("http://localhost:4318", "grpc").is_err());
        for headers in [
            "",
            "authorization=secret",
            "x-otlp-api-key=x,other=y",
            "x-otlp-api-key=x\r\nother:y",
        ] {
            assert!(checked_headers(headers).is_err());
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn telemetry_exports_authenticated_correlated_signals()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let endpoint = format!("http://{}", listener.local_addr()?);
        let (sender, mut received) = tokio::sync::mpsc::channel(16);
        let app = axum::Router::new().fallback(move |request: axum::extract::Request| {
            let sender = sender.clone();
            async move {
                assert_eq!(request.headers()["x-otlp-api-key"], "test-key");
                let path = request.uri().path().to_owned();
                let bytes = axum::body::to_bytes(request.into_body(), 1024 * 1024)
                    .await
                    .map_err(|_| axum::http::StatusCode::PAYLOAD_TOO_LARGE)?;
                sender
                    .send((path, bytes))
                    .await
                    .map_err(|_| axum::http::StatusCode::SERVICE_UNAVAILABLE)?;
                Ok::<_, axum::http::StatusCode>(axum::http::StatusCode::OK)
            }
        });
        let server = tokio::spawn(async move { axum::serve(listener, app).await });
        let telemetry = tokio::task::spawn_blocking(move || {
            DevelopmentTelemetry::configured(&endpoint, "http/protobuf", "x-otlp-api-key=test-key")
        })
        .await??;
        let request = telemetry.begin(&Method::GET, "/api/jobs/{id}");
        let trace_id = request.span.span_context().trace_id().to_bytes();
        let span_id = request.span.span_context().span_id().to_bytes();
        telemetry.finish(request, 200);
        tokio::task::spawn_blocking(move || telemetry.shutdown()).await??;
        let mut signals = HashMap::new();
        while let Ok((path, bytes)) = received.try_recv() {
            signals
                .entry(path)
                .or_insert_with(Vec::new)
                .extend_from_slice(&bytes);
        }
        for path in ["/v1/traces", "/v1/logs"] {
            let bytes = &signals[path];
            assert!(bytes.windows(trace_id.len()).any(|part| part == trace_id));
            assert!(bytes.windows(span_id.len()).any(|part| part == span_id));
            assert!(String::from_utf8_lossy(bytes).contains("/api/jobs/{id}"));
        }
        let metrics = String::from_utf8_lossy(&signals["/v1/metrics"]);
        assert!(metrics.contains("domus.http.server.requests"));
        assert!(metrics.contains("http.server.request.duration"));
        let duration_bounds: Vec<u8> = [
            0.005_f64, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1.0, 2.5, 5.0, 7.5, 10.0,
        ]
        .into_iter()
        .flat_map(f64::to_le_bytes)
        .collect();
        assert!(
            signals["/v1/metrics"]
                .windows(duration_bounds.len())
                .any(|bytes| bytes == duration_bounds),
            "exported duration histogram must use HTTP boundaries in seconds"
        );
        for bytes in signals.values() {
            let text = String::from_utf8_lossy(bytes);
            assert!(!text.contains("test-key"));
            assert!(!text.contains("process.command"));
        }
        server.abort();
        let _ = server.await;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn telemetry_unavailable_receiver_does_not_retry_or_delay_shutdown()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        use std::sync::{
            Arc,
            atomic::{AtomicUsize, Ordering},
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let endpoint = format!("http://{}", listener.local_addr()?);
        let count = Arc::new(AtomicUsize::new(0));
        let requests = count.clone();
        let app = axum::Router::new().fallback(move || {
            requests.fetch_add(1, Ordering::SeqCst);
            async {
                (
                    http::StatusCode::SERVICE_UNAVAILABLE,
                    [(http::header::RETRY_AFTER, "3600")],
                )
            }
        });
        let server = tokio::spawn(async move { axum::serve(listener, app).await });
        let telemetry = tokio::task::spawn_blocking(move || {
            DevelopmentTelemetry::configured(&endpoint, "http/protobuf", "x-otlp-api-key=test-key")
        })
        .await??;
        telemetry.finish(telemetry.begin(&Method::GET, "/api/session"), 200);
        let started = Instant::now();
        let result = tokio::task::spawn_blocking(move || telemetry.shutdown()).await?;
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(matches!(
            result,
            Err(Error::Internal("local telemetry flush failed"))
        ));
        assert_eq!(count.load(Ordering::SeqCst), 3);
        server.abort();
        let _ = server.await;
        Ok(())
    }
}
