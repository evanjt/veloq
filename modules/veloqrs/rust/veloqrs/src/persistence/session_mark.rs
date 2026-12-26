//! Whether the last session opened this library, kept beside it so an Android
//! launch can open the library before JavaScript asks.
//!
//! A library file is not a session. The demo leaves one at the same path with
//! nobody signed in, and a launch with no session leaves the engine closed for
//! the login screen. So the mark is written only while JavaScript has handed
//! over a session and the foreground has this library open, and it goes when
//! the session ends (a sign-out, and the demo, which begins by taking the
//! credential away), when a wipe takes the library and when a restore closes
//! it. JavaScript keeps no copy: it reaches the mark only through the session
//! it gives the sync service.
//!
//! The mark is an empty file read by its presence alone, so the prewarm
//! decides without opening the database.

use crate::poison::Recover;
use std::sync::Mutex;

/// What sits after the database's name: `routes.db.session`.
pub(crate) const MARK_SUFFIX: &str = ".session";

struct Held {
    /// Whether JavaScript has handed over a session in this process.
    session: bool,
    /// The library the foreground has open, or none while it is closed.
    library: Option<String>,
}

// One lock for both, so a session ending cannot cross an open writing the mark.
static HELD: Mutex<Held> = Mutex::new(Held {
    session: false,
    library: None,
});

/// The mark beside `db_path`.
pub fn mark_path(db_path: &str) -> String {
    format!("{db_path}{MARK_SUFFIX}")
}

/// Whether the last session opened the library at `db_path`.
pub fn marked(db_path: &str) -> bool {
    std::path::Path::new(&mark_path(db_path)).is_file()
}

fn hold(db_path: &str) {
    // Only Android reads it; iOS may move its database into the App Group first.
    if cfg!(target_os = "ios") || db_path == super::MEMORY_DB_PATH || marked(db_path) {
        return;
    }
    if let Err(e) = std::fs::write(mark_path(db_path), b"") {
        log::warn!("veloqrs: [SessionMark] could not mark the library: {e}");
    }
}

fn forget(db_path: &str) {
    match std::fs::remove_file(mark_path(db_path)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => log::warn!("veloqrs: [SessionMark] could not remove the mark: {e}"),
    }
}

/// The foreground has the library at `db_path` open, newly or already.
pub(crate) fn library_opened(db_path: &str) {
    let mut held = HELD.lock_recover();
    held.library = Some(db_path.to_string());
    if held.session {
        hold(db_path);
    }
}

/// JavaScript handed over a session: an account's credential, or a library
/// kept with no account.
pub(crate) fn session_began() {
    let mut held = HELD.lock_recover();
    held.session = true;
    if let Some(library) = held.library.as_deref() {
        hold(library);
    }
}

/// JavaScript took the session away: a sign-out, a session end before a wipe,
/// or the demo beginning.
pub(crate) fn session_ended() {
    let mut held = HELD.lock_recover();
    held.session = false;
    if let Some(library) = held.library.as_deref() {
        forget(library);
    }
}

/// The engine closed for a restore or a re-open. Whatever file the next open
/// reads, the session marks it again only once it has opened it.
pub(crate) fn library_closed() {
    let mut held = HELD.lock_recover();
    if let Some(library) = held.library.take() {
        forget(&library);
    }
}

/// A wipe took the library at `db_path`. The re-open marks it again while the
/// session holds.
pub(crate) fn library_wiped(db_path: &str) {
    let _held = HELD.lock_recover();
    forget(db_path);
}

/// What [`prewarm`] did. The wire carries the position: append, never reorder.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(i32)]
pub enum Prewarm {
    /// This call opened the library.
    Opened = 1,
    /// Something had opened it already.
    AlreadyOpen = 2,
    /// There is no library file, so a first launch or a signed-out device.
    NoLibrary = 3,
    /// The file is not the last session's: the demo's leftover, or nobody
    /// signed in.
    NoSession = 4,
    /// The library owes an upgrade, which the launch opens off its thread
    /// with its progress and its pre-upgrade copy.
    UpgradeOwed = 5,
    /// The open was refused or failed. The launch reads why from the last
    /// init outcome and tries again.
    Refused = 6,
}

/// Open the library for the foreground before JavaScript asks, when the last
/// session opened it and it owes no upgrade. Otherwise touch nothing, and the
/// launch opens it as it always has.
///
/// The open is the one `open_if_closed` makes for the launch, with the spool
/// sweep and the owed work, except that a restore in flight in a live process
/// refuses it: only JavaScript reopens after a restore.
pub fn prewarm(db_path: String) -> Prewarm {
    if !std::path::Path::new(&db_path).is_file() {
        return Prewarm::NoLibrary;
    }
    if !marked(&db_path) {
        return Prewarm::NoSession;
    }
    if super::open_run::upgrade_pending(&db_path) {
        return Prewarm::UpgradeOwed;
    }
    match super::persistent_engine_ffi::open_if_closed(db_path, false) {
        Some(true) => Prewarm::Opened,
        Some(false) => Prewarm::AlreadyOpen,
        None => Prewarm::Refused,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::open_run::{self, FfiOpenPhase};
    use crate::persistence::start::FfiStartOutcome;
    use crate::test_globals::{init_global_engine, serial_global_state};

    /// The held session and library are process-wide, so each test leaves
    /// them as it found them.
    struct Clean;

    impl Clean {
        fn new() -> Self {
            session_ended();
            library_closed();
            Clean
        }
    }

    impl Drop for Clean {
        fn drop(&mut self) {
            session_ended();
            library_closed();
        }
    }

    fn engine_open() -> bool {
        crate::persistence::with_persistent_engine(|_| ()).is_some()
    }

    fn path_of(dir: &tempfile::TempDir, name: &str) -> String {
        dir.path().join(name).to_str().unwrap().to_string()
    }

    #[test]
    fn a_marked_current_library_opens_before_javascript_asks() {
        let _serial = serial_global_state();
        let _clean = Clean::new();
        let dir = init_global_engine("routes.db");
        let db_path = path_of(&dir, "routes.db");
        crate::persistence::clear_persistent_engine();
        std::fs::write(mark_path(&db_path), b"").unwrap();
        assert!(!engine_open());

        assert_eq!(prewarm(db_path.clone()), Prewarm::Opened);

        assert!(engine_open());
        assert_eq!(
            crate::persistence::persistent_engine_ffi::open_if_closed(db_path, false),
            Some(false)
        );
        assert!(engine_open());
    }

    #[test]
    fn a_library_that_is_not_the_last_sessions_stays_closed() {
        let _serial = serial_global_state();
        let _clean = Clean::new();
        let dir = init_global_engine("routes.db");
        let current = path_of(&dir, "routes.db");
        crate::persistence::clear_persistent_engine();

        // The demo's leftover: a current file with no mark.
        assert_eq!(prewarm(current.clone()), Prewarm::NoSession);
        assert!(!engine_open());

        // A marked file one schema behind owes an upgrade the launch runs.
        let behind = path_of(&dir, "behind.db");
        {
            let conn = rusqlite::Connection::open(&behind).unwrap();
            conn.execute_batch("CREATE TABLE t (id INTEGER)").unwrap();
            conn.pragma_update(None, "user_version", 12).unwrap();
        }
        std::fs::write(mark_path(&behind), b"").unwrap();
        assert_eq!(prewarm(behind.clone()), Prewarm::UpgradeOwed);
        assert!(!engine_open());
        assert_eq!(open_run::start_open(behind), FfiStartOutcome::Started);
        for _ in 0..600 {
            if open_run::open_progress().phase == FfiOpenPhase::Finished {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        crate::persistence::clear_persistent_engine();

        // No file at all, marked or not.
        let missing = path_of(&dir, "missing.db");
        std::fs::write(mark_path(&missing), b"").unwrap();
        assert_eq!(prewarm(missing), Prewarm::NoLibrary);
        assert!(!engine_open());
    }

    #[test]
    fn a_sign_out_takes_the_mark_away() {
        let _serial = serial_global_state();
        let _clean = Clean::new();
        let dir = tempfile::TempDir::new().unwrap();
        let db_path = path_of(&dir, "routes.db");
        library_opened(&db_path);
        session_began();
        assert!(marked(&db_path));

        session_ended();

        assert!(!marked(&db_path));
    }

    #[test]
    fn a_wipe_takes_the_mark_away() {
        let _serial = serial_global_state();
        let _clean = Clean::new();
        let dir = init_global_engine("routes.db");
        let db_path = path_of(&dir, "routes.db");
        library_opened(&db_path);
        session_began();
        assert!(marked(&db_path));

        crate::persistence::clear_all_background(None)
            .wait()
            .unwrap();

        assert!(!marked(&db_path));
    }
}
