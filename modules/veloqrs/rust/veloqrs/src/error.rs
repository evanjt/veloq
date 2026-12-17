#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum VeloqError {
    #[error("Engine not initialised")]
    NotInitialized,
    #[error("Database error: {msg}")]
    Database { msg: String },
    #[error("Not found: {msg}")]
    NotFound { msg: String },
    #[error("Parse error: {msg}")]
    ParseError { msg: String },
    #[error("Reference activity: {msg}")]
    ReferenceActivity { msg: String },
    #[error("Basemap tile store: {msg}")]
    TileStore { msg: String },
    /// A job of that kind already holds its slot. Not a failure: the running
    /// one carries on, and a caller shows it as still running.
    #[error("Already running: {msg}")]
    Busy { msg: String },
    /// A rename to a name another section already shows. The athlete picks a
    /// different name, so a caller shows it as a refusal and not a failure.
    #[error("Another section is already named {name}")]
    NameTaken { name: String },
    /// The app is going into the background and the engine has stopped
    /// writing so that no lock on the library outlives the process. Asking
    /// again once the app is back in the foreground succeeds.
    #[error("Engine suspended while the app is in the background")]
    Suspended,
    /// A rename to a name another route is already shown under, refused as
    /// a section's is.
    #[error("Another route is already named {name}")]
    RouteNameTaken { name: String },
    /// The engine refused a change and wrote nothing, as a name already in use
    /// is refused. A caller shows it as a refusal and not a failure.
    #[error("Refused: {msg}")]
    Refused { msg: String },
    /// The athlete stopped the job before it finished. Not a failure: nothing
    /// was written, and a caller says it was cancelled.
    #[error("Cancelled")]
    Cancelled,
}

impl VeloqError {
    /// A database failure carrying `msg` as written. This is the one place a
    /// `Database` error is built, so every site names it the same way.
    ///
    /// A message that reports a damaged file also starts the library check,
    /// so the verdict is recorded without waiting for the schedule.
    pub(crate) fn database(msg: impl Into<String>) -> Self {
        let msg = msg.into();
        crate::persistence::library_check::check_after_corruption(&msg);
        Self::Database { msg }
    }
}

impl From<rusqlite::Error> for VeloqError {
    fn from(error: rusqlite::Error) -> Self {
        Self::database(error.to_string())
    }
}

/// A bare message is a database failure. An error that means something else,
/// such as a cancelled job, is mapped at its site.
impl From<String> for VeloqError {
    fn from(msg: String) -> Self {
        Self::database(msg)
    }
}

/// The answer for a call the engine gate refused and gave no engine for.
///
/// `Suspended` while the engine is suspended, since the app left the
/// foreground, and `NotInitialized` otherwise. [`with_engine`] and the settings
/// writer both answer through here, so the two cannot drift apart.
pub(crate) fn engine_refused() -> VeloqError {
    if crate::persistence::suspension::is_suspended() {
        VeloqError::Suspended
    } else {
        VeloqError::NotInitialized
    }
}

/// Execute a closure with a **write lock** on the persistent engine.
///
/// Use for a mutation, and for a read that needs engine memory: the in-memory
/// tiers, the section and match configs, or a lookup that fills an engine LRU.
/// A read that needs only committed SQLite rows goes through [`with_reader`]
/// and a pooled function on a `&Connection`, so it does not wait behind a
/// write in flight.
///
/// Poison recovery lives in `with_persistent_engine_at`: builds unwind on
/// panic, so a single panic under the write lock would otherwise turn every
/// later FFI call into a failure for the rest of the session.
#[track_caller]
pub fn with_engine<F, R>(f: F) -> Result<R, VeloqError>
where
    F: FnOnce(&mut crate::persistence::PersistentEngine) -> R,
{
    crate::persistence::with_persistent_engine_at(std::panic::Location::caller(), f)
        .ok_or_else(engine_refused)
}

/// [`with_engine`] for a closure that can fail, answering one `Result` with the
/// closure's error converted.
#[track_caller]
pub fn with_engine_try<F, R, E>(f: F) -> Result<R, VeloqError>
where
    F: FnOnce(&mut crate::persistence::PersistentEngine) -> Result<R, E>,
    E: Into<VeloqError>,
{
    with_engine(f)?.map_err(Into::into)
}

/// Execute a closure against a read-only connection, with **no engine lock**.
///
/// This is the path for a screen read that only needs SQLite. It does not wait
/// for a write in flight, because WAL serves it the last commit instead, and it
/// reaches no engine state at all: the closure gets a `Connection` and nothing
/// else, so the in-memory tier and anything a caller is part-way through
/// writing are both invisible to it. A read that needs either belongs on
/// `with_engine`.
pub fn with_reader<F, R>(f: F) -> Result<R, VeloqError>
where
    F: FnOnce(&rusqlite::Connection) -> R,
{
    crate::persistence::read_pool::with_read_conn(f).ok_or(VeloqError::NotInitialized)
}

/// [`with_reader`] for a closure that can fail, answering one `Result` with the
/// closure's error converted.
pub fn with_reader_try<F, R, E>(f: F) -> Result<R, VeloqError>
where
    F: FnOnce(&rusqlite::Connection) -> Result<R, E>,
    E: Into<VeloqError>,
{
    with_reader(f)?.map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use super::VeloqError;

    #[test]
    fn database_keeps_a_borrowed_message_verbatim() {
        let error = VeloqError::database("disk I/O failed");

        assert!(matches!(&error, VeloqError::Database { msg } if msg == "disk I/O failed"));
        assert_eq!(error.to_string(), "Database error: disk I/O failed");
    }

    #[test]
    fn database_accepts_an_owned_message() {
        let error = VeloqError::database(format!("row {} unreadable", 7));

        assert_eq!(error.to_string(), "Database error: row 7 unreadable");
    }

    #[test]
    fn database_accepts_an_empty_message() {
        let error = VeloqError::database("");

        assert_eq!(error.to_string(), "Database error: ");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_storage_error_and_a_message_convert_to_a_database_error() {
        let storage = VeloqError::from(rusqlite::Error::QueryReturnedNoRows);
        let message = VeloqError::from(String::from("disk I/O failed"));

        assert!(
            matches!(&storage, VeloqError::Database { msg } if msg == "Query returned no rows")
        );
        assert!(matches!(&message, VeloqError::Database { msg } if msg == "disk I/O failed"));
    }
}
