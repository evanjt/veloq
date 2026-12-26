use super::*;

/// Which archive `export.begin` writes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLinkExportForm {
    /// The sealed objects a backup carrier holds. The phone seals them, and the
    /// keys never leave it.
    Encrypted,
    /// Open files: the record as JSON and each ride as a FIT file. The phone
    /// unseals them, so the page holds no key.
    Decrypted,
    /// A zip of one GPX file a ride that has a track, shortened by the export
    /// privacy trim.
    Gpx,
    /// A zip of one FIT file a ride that has samples, shortened by the same trim.
    Fit,
    /// One CSV of the activity list: a row an activity, the stored summary
    /// figures in base units.
    Table,
}

/// What `export.begin` is asked: which rides the library export carries and
/// in which form.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FfiLinkExportBeginAsk {
    /// Keep the rides that start at this local wall-clock time or later, in
    /// seconds as if that clock read UTC, the space activity dates are stored in; the record and the
    /// library tables are written whole whatever this says.
    /// Unit: second.
    pub since: Option<f64>,
    /// Keep the rides that start at this local wall-clock time or earlier, in
    /// seconds as if that clock read UTC, the space activity dates are stored in; the record and the
    /// library tables are written whole whatever this says.
    /// Unit: second.
    pub until: Option<f64>,
    /// Which archive to write.
    pub form: FfiLinkExportForm,
    /// Keep the rides in these sport families, named as the activity feed
    /// groups them (`Ride`, `Winter`, `Run`, `Water`, `Foot`, `Strength`,
    /// `Other`). Absent or empty keeps every sport. With `keys`, a ride must
    /// be in both. The record and the library tables are written whole.
    pub sports: Option<Vec<String>>,
    /// Keep the rides with these activity keys. Absent or empty keeps every
    /// ride. At most 5000 keys; a longer list is refused.
    pub keys: Option<Vec<String>>,
}

/// What `export.estimate` answers for the options an `export.begin` would take.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportEstimate {
    /// The rides the export would keep.
    /// Unit: count.
    pub rides: u32,
    /// An upper estimate of the bytes the kept rides' entries take: the size of
    /// their stored rows and kept originals with a margin for the files built
    /// from them. The record and the library tables are not in it.
    /// Unit: byte.
    pub bytes: f64,
}

/// What `export.begin` answers: the id of the spool the export is written to.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportBegun {
    pub export_id: String,
}

/// What `export.status` and `export.done` are asked: which export.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportRef {
    pub export_id: String,
}

/// What `export.status` answers. `state` is `building`, `ready` or `failed`.
/// `bytes` is the archive's length once it is ready and what is written so far
/// before, and `sha256` is the lowercase hex digest of the ready archive.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportStatus {
    pub state: String,
    /// Bytes, a whole number below 2^53.
    /// Unit: byte.
    pub bytes: f64,
    /// Unit: count.
    pub rides: u32,
    /// Unit: count.
    pub rides_done: u32,
    pub sha256: Option<String>,
    /// Why a failed export failed.
    pub error: Option<String>,
    /// Rides whose kept original failed its check, so the archive carries the
    /// FIT built from their rows and no original. Known once the export is ready.
    pub unreadable_originals: Vec<crate::persistence::library_export::UnreadableOriginal>,
}

/// What `export.read` is asked: a range of the finished archive.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportReadAsk {
    pub export_id: String,
    /// Bytes from the start of the archive, a whole number below 2^53.
    /// Unit: byte.
    pub offset: f64,
    /// At most 1 MiB, a whole number.
    /// Unit: byte.
    pub length: f64,
}

/// What `export.read` answers: not JSON. The reply is binary frames carrying
/// the bytes of the range under [`FRAME_RAW`], and a failure is a text reply
/// with an `error`. The record names the one field that describes the frames.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportBytes {
    /// Unit: byte.
    pub length: f64,
}

/// What `import.begin` is asked: the archive the page will send, by name,
/// size and the SHA-256 of its bytes in lowercase hex.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportBeginAsk {
    pub name: String,
    /// Bytes, a whole number below 2^53.
    /// Unit: byte.
    pub size: f64,
    pub sha256: String,
}

/// What `import.begin` answers: the id the binary frames carry, and how many
/// bytes of this archive the phone already holds, so a page whose link dropped
/// sends only the rest.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportBegun {
    /// Unit: identifier.
    pub import_id: u32,
    /// Bytes, a whole number below 2^53.
    /// Unit: byte.
    pub offset: f64,
}

/// What `import.check` is asked: the SHA-256 of each file the page holds, in
/// lowercase hex.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportCheckAsk {
    /// At most 1000 digests.
    pub sha256s: Vec<String>,
}

/// One digest `import.check` was asked about.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportKnown {
    pub sha256: String,
    /// Whether the phone holds this file, so the page need not send it.
    pub held: bool,
    /// The row the file was read into, when it is held as a ride.
    pub activity_id: Option<String>,
}

/// What `import.check` answers: one entry per digest asked, in the order asked.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportChecked {
    pub files: Vec<FfiLinkImportKnown>,
}

/// What `import.commit`, `import.confirm`, `import.cancel` and `import.status`
/// are asked: which import, by the id `import.begin` answered.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportRef {
    /// Unit: identifier.
    pub import_id: u32,
}

/// What `import.commit` answers once the archive is whole and its scan has
/// begun. The scan and the job that stores it are named by the import id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportCommitted {
    /// Unit: identifier.
    pub job_id: u32,
}

/// What `import.entries` is asked: which import, which filter of its entries
/// and which page of them.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportEntriesAsk {
    /// Unit: identifier.
    pub import_id: u32,
    pub filter: crate::ffi_types::FfiImportFilter,
    /// Unit: count.
    pub offset: u32,
    /// At most 500.
    /// Unit: count.
    pub limit: u32,
}

/// What `import.entries` answers: one page of the entries a filter holds,
/// newest start first, with the filter's count and, on the first page, its
/// months. `page` is null until the import has been scanned.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportEntries {
    pub page: Option<crate::ffi_types::FfiImportEntriesPage>,
}

/// What `import.summary` answers: what importing the scanned archive would do,
/// as the app's own preview reads it. `summary` is null until the import has
/// been scanned.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportSummary {
    pub summary: Option<crate::ffi_types::FfiImportSummary>,
}

/// Which import `import.result` reads: one the link holds by its id, or a
/// past run of the phone's history by its run id. `importId` wins when both
/// are given.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportResultAsk {
    /// Unit: identifier.
    #[serde(default)]
    pub import_id: Option<u32>,
    /// Unit: identifier.
    #[serde(default)]
    pub run_id: Option<u32>,
}

/// What `import.result` answers: what the import did. `result` is null when
/// the import has not been scanned or no such run exists.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportResult {
    pub result: Option<crate::ffi_types::FfiImportResult>,
}

/// Which page of an import's result `import.resultPage` reads: the import by
/// its id, or a past run by its run id (`importId` wins when both are given),
/// the outcome to list, for a failed page the one reason to narrow to (the
/// empty string meaning none was recorded), and the page.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportResultPageAsk {
    /// Unit: identifier.
    #[serde(default)]
    pub import_id: Option<u32>,
    /// Unit: identifier.
    #[serde(default)]
    pub run_id: Option<u32>,
    pub filter: crate::ffi_types::FfiImportOutcomeFilter,
    #[serde(default)]
    pub reason: Option<crate::ffi_types::FfiImportReason>,
    /// Unit: count.
    pub offset: u32,
    /// At most 500.
    /// Unit: count.
    pub limit: u32,
}

/// What `import.resultPage` answers: the entries of the page, empty when
/// there is no such import or run.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportResultPage {
    pub entries: Vec<crate::ffi_types::FfiImportResultEntry>,
}

/// A file the import job could not make a ride of.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportFailure {
    pub name: String,
    pub key: Option<String>,
    pub reason: crate::ffi_types::FfiImportReason,
    /// What the failure itself said, for a report; never shown as the reason.
    pub detail: Option<String>,
}

/// What `import.status` answers: where one import stands and what its job has
/// walked. `state` is `idle` for an id the phone does not hold, `receiving`
/// while its bytes arrive, `scanning`, `scanned` once its preview can be read,
/// then `running`, `done` or `stopped` once the athlete confirmed it. A stopped
/// import says why in `stopped`: `cancelled`, `unreadable`, `unstorable` or `storage`.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportStatus {
    pub state: String,
    pub stopped: Option<String>,
    pub detail: Option<String>,
    /// Unit: count.
    pub seen: u32,
    /// Unit: count.
    pub stored: u32,
    /// Unit: count.
    pub already_stored: u32,
    /// Files that could not be read or did not store.
    /// Unit: count.
    pub failed: u32,
    /// Files of a format the import reads that hold no activity, never among
    /// `failed`.
    /// Unit: count.
    #[serde(default)]
    pub not_activity: u32,
    /// Entries whose bytes an earlier entry of the same collection held.
    /// Unit: count.
    #[serde(default)]
    pub copies: u32,
    /// Unit: count.
    pub other_format: u32,
    /// Unit: count.
    pub skipped: u32,
    /// Files stored as a row of their own although more than one row could be
    /// their ride.
    /// Unit: count.
    #[serde(default)]
    pub ambiguous: u32,
    pub current: Option<String>,
    pub failures: Vec<FfiLinkImportFailure>,
    /// The import run the job is, the id `feed.page` narrows to by
    /// `filters.importRun`. None before a scan has made one.
    /// Unit: identifier.
    #[serde(default)]
    pub run_id: Option<u32>,
}
