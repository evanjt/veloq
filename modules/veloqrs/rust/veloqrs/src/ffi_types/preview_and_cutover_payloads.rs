//! Preview and cutover payloads.

use super::*;
use serde::{Deserialize, Serialize};

/// How a proposed catalogue compares with the live one.
///
/// One record for both payloads that carry it, because it is one struct:
/// `diff_catalogues_public` produces it for the preview run and for the
/// cutover diff alike. The cutover persists it as JSON in a settings row, so
/// it keeps its serde derives; the preview hands it straight across.
#[derive(Debug, Clone, uniffi::Record, Serialize, Deserialize)]
pub struct FfiCatalogueCounts {
    pub current: u32,
    pub proposed: u32,
    pub unchanged: u32,
    pub changed: u32,
    pub new: u32,
    pub gone: u32,
}

/// One section in a preview payload, in the same shape the live catalogue and
/// a run's result both use.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPreviewSection {
    pub id: String,
    /// The live section this one was paired with, when it was paired.
    pub live_id: Option<String>,
    /// "unchanged" | "changed" | "new" | "gone"
    pub status: String,
    pub name: Option<String>,
    /// Delta+varint encoded coordinates (`codec::encode_polyline`). Bytes
    /// rather than the base64 the JSON payload carried, since a record has no
    /// reason to spell them.
    #[serde(with = "crate::remote::bytes")]
    pub polyline: Vec<u8>,
    pub visits: u32,
    pub distance_m: f64,
    pub elevation_gain_m: Option<f64>,
    pub avg_grade_percent: Option<f64>,
    pub pinned: bool,
}

/// What the run had to detect over.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPreviewPool {
    pub activities: u32,
    pub empty: u32,
    pub unreadable: u32,
}

/// One preview run's result.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPreviewResult {
    pub pool: FfiPreviewPool,
    /// `f64` rather than `u64`, since a record field TypeScript lifts as a
    /// bigint throws the first time a caller stringifies the record
    /// (`scripts/lint-ffi-bigint.mjs`).
    pub elapsed_ms: f64,
    pub config: FfiSectionConfig,
    pub counts: FfiCatalogueCounts,
    pub sections: Vec<FfiPreviewSection>,
}

/// The config the cutover replaced beside the one it wrote.
#[derive(Debug, Clone, uniffi::Record, Serialize, Deserialize)]
pub struct FfiCutoverSettingsReset {
    pub previous: FfiSectionConfig,
    pub current: FfiSectionConfig,
}

/// The stored cutover diff the change card reads.
///
/// Counts and the reset only: a section is a reference activity and the
/// indices of a pass over it, so a row per section put both catalogues'
/// geometry in a settings row for the life of the install. An older payload
/// still carries those rows and is read past rather than rejected.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCutoverDiff {
    pub token: String,
    /// None while elevation is owed: a promotion over a partial library stores
    /// the diff now and its counts once the library is whole.
    pub counts: Option<FfiCatalogueCounts>,
    /// Dropped alone when it is half readable, never taking the diff with it.
    pub settings_reset: Option<FfiCutoverSettingsReset>,
}
