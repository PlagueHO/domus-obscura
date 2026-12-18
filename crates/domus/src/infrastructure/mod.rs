pub mod api;
pub mod artwork;
pub mod browser;
pub mod caa;
pub mod cache;
pub mod catalog;
pub mod certificates;
pub mod commons;
#[cfg(feature = "development-aspire")]
pub(crate) mod development_assets;
#[cfg(feature = "development-aspire")]
pub(crate) mod development_telemetry;
pub mod entra;
pub mod filesystem;
pub mod flac;
pub mod http;
pub mod identity;
pub(crate) mod library_metadata;
pub mod lifecycle;
mod local_file;
pub mod local_runtime;
pub mod mcp;
pub mod media;
pub mod mp3;
mod permissions;
#[cfg(test)]
pub(crate) use permissions::FilePermissions;
#[cfg(test)]
pub(crate) use permissions::private_fixture;
pub mod production_worker;
pub(crate) mod publication;
pub(crate) mod recovery_files;
pub mod server;
pub mod services;
pub mod shares;
pub mod sharing;
pub mod soulseek;
pub mod staging;
pub mod store;
#[cfg(target_os = "linux")]
pub mod systemd;
pub mod tls;
#[cfg(windows)]
pub mod windows_service;
pub mod worker;
