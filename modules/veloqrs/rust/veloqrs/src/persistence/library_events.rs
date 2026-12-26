//! What happened to the library itself, kept for the full log: an upgrade, a
//! restore and a clear of derived data. No other store holds these. The runs,
//! the ledgers and the checks each keep their own rows, and this table keeps
//! only what none of them does.
//!
//! The one writer of `library_events`. Each event is written in the step that
//! makes it, so a step that fails leaves no line. A wipe writes none: the
//! sign-out it serves leaves nothing behind.

use rusqlite::{Connection, Result as SqlResult, params};

/// What happened to the library, as the token its row holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LibraryEvent {
    /// The schema moved from one version to another on open.
    Upgrade { from: i32, to: i32 },
    /// A backup's record was placed in the library.
    Restore,
    /// The athlete cleared what the engine derives.
    Clear,
}

impl LibraryEvent {
    pub(crate) const UPGRADE: &'static str = "upgrade";
    pub(crate) const RESTORE: &'static str = "restore";
    pub(crate) const CLEAR: &'static str = "clear";

    fn token(self) -> &'static str {
        match self {
            Self::Upgrade { .. } => Self::UPGRADE,
            Self::Restore => Self::RESTORE,
            Self::Clear => Self::CLEAR,
        }
    }
}

/// Write `event` now, with what it counted as `details`, inside the caller's
/// transaction when it holds one.
pub(crate) fn record(
    conn: &Connection,
    event: LibraryEvent,
    details: Option<&serde_json::Value>,
) -> SqlResult<()> {
    let (from, to) = match event {
        LibraryEvent::Upgrade { from, to } => (Some(from), Some(to)),
        _ => (None, None),
    };
    conn.prepare_cached(
        "INSERT INTO library_events (at_ms, kind, from_version, to_version, details)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?
    .execute(params![
        super::attempts::now_ms(),
        event.token(),
        from,
        to,
        details.map(serde_json::Value::to_string),
    ])?;
    Ok(())
}
