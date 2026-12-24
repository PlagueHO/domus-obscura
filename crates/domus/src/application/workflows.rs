//! UI-independent application operations shared by HTTP, CLI and worker callers.
//!
//! Transport adapters retain authentication, Origin/CSRF guards and output
//! formatting. This module owns only the policy and Store orchestration.

use crate::Result;
use crate::domain::LibraryPath;
use crate::domain::{OutputSettings, Page};
use crate::infrastructure::store::{
    ArtworkDecision, JobControl, JobControlAction, PlanRequest, SettingsVersion, Store, StoredPlan,
    TagReview,
};
use std::path::Path;

pub fn settings(store: &Store) -> Result<Option<SettingsVersion>> {
    store.settings()
}

pub fn save_settings(
    store: &mut Store,
    expected_version: Option<i64>,
    settings: &OutputSettings,
) -> Result<i64> {
    store.save_settings(expected_version, settings)
}

pub fn create_job(store: &mut Store) -> Result<i64> {
    store.enqueue(1)
}

pub fn prepare_plan(store: &mut Store, request: PlanRequest) -> Result<StoredPlan> {
    store.prepare_plan(request)
}

pub fn plan(store: &Store, job: i64, version: i64) -> Result<StoredPlan> {
    store.plan(job, version)
}

pub fn approve_plan(store: &mut Store, job: i64, version: i64) -> Result<()> {
    store.approve_plan(job, version)
}

pub fn publication_destinations(
    store: &Store,
    job: i64,
    version: i64,
) -> Result<Vec<crate::infrastructure::store::PublicationDestination>> {
    store.publication_destinations(job, version)
}

pub fn source_candidate(
    store: &Store,
    id: i64,
) -> Result<crate::infrastructure::store::SourceCandidate> {
    store.source_candidate(id)
}

pub fn approve_source_candidate(
    store: &mut Store,
    id: i64,
    plan_version: i64,
    review_sha256: &str,
    acknowledge_exact_edition_and_permitted_download: bool,
) -> Result<crate::infrastructure::store::SourceCandidate> {
    store.approve_source_candidate(
        id,
        plan_version,
        review_sha256,
        acknowledge_exact_edition_and_permitted_download,
    )
}

pub fn check_artwork(store: &mut Store, job: i64, version: i64) -> Result<Option<ArtworkDecision>> {
    store.check_artwork(job, version)
}

pub fn artwork_decision(store: &Store, id: i64) -> Result<ArtworkDecision> {
    store.artwork_decision(id)
}

pub fn resume_artwork(store: &mut Store, id: i64, version: i64) -> Result<String> {
    store.resume_artwork(id, version)
}

pub fn tag_review(store: &Store, job: i64, version: i64, page: Page) -> Result<Option<TagReview>> {
    store.tag_review(job, version, page)
}

pub fn approve_tag_review(store: &mut Store, job: i64, version: i64, sha256: &str) -> Result<()> {
    store.approve_tag_review(job, version, sha256)
}

pub fn resume_tag_review(store: &mut Store, job: i64, version: i64, sha256: &str) -> Result<()> {
    store.resume_tag_review(job, version, sha256)
}

pub fn request_job_control(
    store: &mut Store,
    job: i64,
    version: i64,
    action: JobControlAction,
) -> Result<JobControl> {
    store.request_job_control(job, version, action)
}

pub fn job_control(store: &Store, id: i64) -> Result<JobControl> {
    store.job_control(id)
}

pub fn continue_job_control(store: &mut Store, id: i64, version: i64) -> Result<String> {
    store.continue_job_control(id, version)
}

pub fn answer_question(store: &mut Store, id: i64, plan_version: i64, choice: &str) -> Result<()> {
    store.answer(id, plan_version, choice)
}

pub fn add_paired_location(store: &Store, root_id: &str, kind: &str) -> Result<i64> {
    store.add_paired_location(root_id, kind)
}

pub fn bind_location(store: &Store, location: i64, expected: &str) -> Result<()> {
    store.bind_location(location, expected)
}

pub fn bind_staging_root(store: &Store, root: &Path, expected: &str) -> Result<()> {
    store.bind_staging_root(root, expected)
}

pub fn location(store: &Store, location: i64) -> Result<crate::infrastructure::store::Location> {
    store.location(location)
}

pub fn browse(
    store: &Store,
    location: i64,
    folder: &LibraryPath,
    page: Page,
) -> Result<Vec<crate::infrastructure::store::Entry>> {
    store.browse(location, folder, page)
}
