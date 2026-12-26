//! The Garmin pull and health platform sessions.

/// Where the Garmin pull stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiGarminPullPhase {
    /// No pass has run in this process; the next sync starts one.
    Idle,
    Running,
    /// Garmin asked for a pause; nothing is sent before `resume_at`.
    Paused,
    /// Every ride back to the oldest has been walked.
    Done,
    /// The pass ended on `halt`.
    Stopped,
}

/// Why a Garmin pass stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiGarminHalt {
    KeyRejected,
    Unreachable,
    Unstorable,
    /// Garmin took the key but refused the activity list.
    NoActivityAccess,
}

/// The Garmin pull's count, month and terminal state, for the settings screen.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGarminPull {
    pub phase: FfiGarminPullPhase,
    /// Milliseconds since the epoch that a paused pass resumes at.
    pub resume_at: Option<crate::WholeNumber>,
    /// Set when `phase` is `Stopped`.
    pub halt: Option<FfiGarminHalt>,
    /// Originals this device has stored from Garmin.
    /// Unit: count.
    pub stored: u32,
    /// The earliest month the history pull has finished, as `YYYY-MM`.
    pub reached_month: Option<String>,
    /// Whether the history pull has passed the oldest ride.
    pub backfill_done: bool,
    /// Rides whose original failed on every pass tried, which no pass lists
    /// again until the athlete retries them.
    /// Unit: count.
    pub given_up: u32,
}

/// What storing a health platform's exercise session did.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiHealthSessionOutcome {
    /// A new ride, stored under `key`. `ambiguous` is set when more than one
    /// held ride could have been its ride, so none was chosen.
    Stored { key: String, ambiguous: bool },
    /// The session was already held, and nothing was written.
    AlreadyHeld,
    /// The ride is one the library holds as `to`, which now also knows the
    /// session. No row was stored.
    Linked { to: String },
    /// The session did not parse, so nothing was stored and `reason` says why.
    /// The page and the read go on past it: it is answered at its own place.
    Refused { reason: String },
}
