//! Saved library observations describe files, never acquisition or edition proof.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, ts_rs::TS)]
pub struct LibraryTags {
    pub title: Option<String>,
    pub artists: Vec<String>,
    pub album_artists: Vec<String>,
    pub album: Option<String>,
    pub date: Option<String>,
    pub track: Option<String>,
    pub disc: Option<String>,
    pub identifiers: std::collections::BTreeMap<String, Vec<String>>,
    pub embedded_cover: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ts_rs::TS)]
pub struct LibraryAudio {
    pub format: Option<String>,
    pub sample_rate: Option<u32>,
    pub channels: Option<u8>,
    pub bits_per_sample: Option<u8>,
    pub bitrate_kbps: Option<u32>,
    pub duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ts_rs::TS)]
pub struct LibraryMetadata {
    pub tags: LibraryTags,
    pub audio: LibraryAudio,
    pub status: String,
    pub error: Option<String>,
    pub native_identity: Option<String>,
    pub modified_ns: Option<String>,
    pub size: Option<i64>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryArtist {
    pub id: i64,
    pub name: String,
    pub file_count: i64,
}

/// A saved JPEG entry id is used for the album's preview, when available.
#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryAlbum {
    pub id: i64,
    pub artist_id: i64,
    pub artist: String,
    pub title: String,
    pub folder: String,
    pub file_count: i64,
    pub cover: Option<i64>,
}

/// Items that start with one letter. `#` holds digits and symbols; `Other` sorts after Z.
#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryLetter {
    pub letter: String,
    pub count: i64,
}

/// Letter counts in name order, so the counts before a letter are its first row offset.
#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryLetters {
    pub artists: Vec<LibraryLetter>,
    pub albums: Vec<LibraryLetter>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LibraryIndexKind {
    Artists,
    Albums,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(untagged)]
pub enum LibraryIndexItem {
    Artist(LibraryArtist),
    Album(LibraryAlbum),
}

/// Letter counts, effective page offset and rows from the same saved-index snapshot.
#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryIndexPage {
    pub letters: Vec<LibraryLetter>,
    pub offset: i64,
    pub items: Vec<LibraryIndexItem>,
}

/// Counts and first-found items for one location. "Recent" means first indexed by Domus.
#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibrarySummary {
    pub artists: i64,
    pub albums: i64,
    pub songs: i64,
    pub recent_artists: Vec<LibraryArtist>,
    pub recent_albums: Vec<LibraryAlbum>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryFile {
    pub id: i64,
    pub relative_path: String,
    pub present: bool,
    pub scan_id: i64,
    pub observed_at: Option<i64>,
    pub metadata: LibraryMetadata,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryTrackPage {
    pub items: Vec<LibraryFile>,
    pub next: Option<String>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryCoverage {
    pub location_id: i64,
    pub coverage: String,
    pub observed_at: Option<i64>,
    pub last_error: Option<String>,
    pub metadata_files: i64,
    pub metadata_issues: i64,
    pub unobserved_files: i64,
    pub folder_state: Option<String>,
    pub folder_observed_at: Option<i64>,
    pub folder_error: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
pub struct LibraryMatchQuery {
    pub artist: String,
    pub album: Option<String>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryMatch {
    pub query_index: usize,
    pub artist_id: Option<i64>,
    pub albums: Vec<LibraryAlbum>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryMatches {
    pub coverage: LibraryCoverage,
    pub matches: Vec<LibraryMatch>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryFolderOption {
    pub root_id: String,
    pub display_path: String,
    pub paired: bool,
    pub location_id: Option<i64>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibrarySetup {
    pub primary_id: Option<i64>,
    pub primary_error: Option<String>,
    pub output_configured: bool,
    pub folders: Vec<LibraryFolderOption>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct PrimaryLibraryChange {
    pub id: i64,
    pub path: String,
    pub state: String,
    pub location_id: Option<i64>,
    pub configuration_revision: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryScanPolicy {
    pub version: i64,
    pub interval_minutes: Option<u32>,
    pub next_due: Option<i64>,
    pub last_request: Option<i64>,
    pub last_error: Option<String>,
}

#[derive(Debug, Deserialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
pub struct SaveLibraryScanPolicy {
    pub expected_version: i64,
    pub interval_minutes: Option<u32>,
}

/// Index comparison only. Equal paths and lengths do not prove equal bytes.
#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryDifference {
    pub path: String,
    pub difference: String,
}

#[derive(Debug, Serialize, ts_rs::TS)]
pub struct LibraryComparison {
    pub primary: LibraryCoverage,
    pub backup: LibraryCoverage,
    pub differences: Vec<LibraryDifference>,
}

pub fn library_key(text: &str) -> String {
    text.trim().to_lowercase()
}
