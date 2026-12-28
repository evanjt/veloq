//! A migrated database built once per test run, so a test engine does not replay every migration.
//!
//! The template is the file `init_schema` leaves from an empty one, before the
//! library id is minted, so every engine copied from it still mints its own.
//! It is keyed on the migration files and the identity of the test binary, which holds the code that runs around them, and
//! lives in the build profile's directory, so a changed migration or hook
//! builds a new one and the old one is never read.

use std::cell::Cell;
use std::hash::{Hash, Hasher};
use std::path::PathBuf;

use rusqlite::Connection;
use rusqlite::backup::Backup;

use crate::persistence::PersistentEngine;

thread_local! {
    /// The migration passes this thread has run, a pass being an open that found
    /// migrations to apply. Kept per thread, so a pass another test runs on its
    /// own thread does not move the count this thread reads.
    pub(in crate::persistence) static MIGRATION_PASSES: Cell<usize> = const { Cell::new(0) };
    /// The times this thread read the migration scripts for their tables.
    pub(in crate::persistence) static SCRIPT_PARSES: Cell<usize> = const { Cell::new(0) };
}

/// The key of a template: the identity of the test binary and the migration scripts.
/// The schema pass runs code from many files of `persistence/`, so the binary
/// that contains all of it is the input, rather than a list of sources.
pub(in crate::persistence) fn key_for(
    exe_stem: &str,
    exe_len: u64,
    exe_mtime_nanos: u128,
    scripts: &[&str],
) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    exe_stem.hash(&mut hasher);
    exe_len.hash(&mut hasher);
    exe_mtime_nanos.hash(&mut hasher);
    scripts.len().hash(&mut hasher);
    for sql in scripts {
        sql.hash(&mut hasher);
    }
    hasher.finish()
}

fn template_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let meta = std::fs::metadata(&exe).ok()?;
    let nanos = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    let stem = exe.file_stem()?.to_string_lossy().into_owned();
    let scripts: Vec<&str> = PersistentEngine::migration_scripts().into_iter().collect();
    let key = key_for(&stem, meta.len(), nanos, &scripts);
    // target/<profile>/deps/<binary>
    let profile = exe.parent()?.parent()?;
    Some(profile.join(format!("veloq-test-template-{stem}-{key:016x}.db")))
}

fn build(path: &std::path::Path) -> rusqlite::Result<()> {
    // Each build writes a file of its own, so builders in one process do not
    // share a temporary file and cannot remove or rename one another's.
    static BUILDS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let seq = BUILDS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let temp = path.with_extension(format!("tmp{}-{seq}", std::process::id()));
    let built = (|| {
        let mut conn = super::super::library_file::open_library(
            &temp,
            super::super::library_file::Access::Create,
        )?;
        PersistentEngine::init_schema(&mut conn)?;
        conn.pragma_update(None, "journal_mode", "DELETE")
    })();
    if let Err(e) = built {
        let _ = std::fs::remove_file(&temp);
        return Err(e);
    }
    // A rename is atomic, so a process that loses the race reads a whole file.
    remove_stale(path);
    std::fs::rename(&temp, path).map_err(|e| {
        let _ = std::fs::remove_file(&temp);
        rusqlite::Error::ToSqlConversionFailure(Box::new(e))
    })
}

/// Remove the templates an earlier build of the same test binary left behind.
fn remove_stale(current: &std::path::Path) {
    let (Some(dir), Some(name)) = (current.parent(), current.file_name()) else {
        return;
    };
    let name = name.to_string_lossy();
    // veloq-test-template-<stem>-<16 hex>.db
    let Some(prefix) = name.len().checked_sub(3 + 16).map(|n| &name[..n]) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let other = entry.file_name().to_string_lossy().into_owned();
        if other.starts_with(prefix) && other.ends_with(".db") && other != *name {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Fill an empty in-memory connection with the migrated template. Returns
/// false when no template can be had, and the caller migrates as production does.
pub(in crate::persistence) fn load_into(dst: &mut Connection) -> bool {
    let Some(path) = template_path() else {
        return false;
    };
    load_from(&path, dst)
}

/// Fill `dst` from the template at `path`, building the file first when it is missing.
pub(in crate::persistence) fn load_from(path: &std::path::Path, dst: &mut Connection) -> bool {
    // Builders in this process wait for the first one, then find the file it
    // left. Other processes build their own temporary file, see `build`.
    static BUILDING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    {
        let _building = BUILDING
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if !path.exists() && build(path).is_err() {
            return false;
        }
    }
    let mut copy = || -> rusqlite::Result<()> {
        let src = super::super::library_file::open_library(
            path,
            super::super::library_file::Access::ReadOnly,
        )?;
        let backup = Backup::new(&src, dst)?;
        backup.run_to_completion(1000, std::time::Duration::ZERO, None)
    };
    copy().is_ok()
}

/// True when `db_path` is a file path with no database, `-wal` or `-journal` beside it.
pub(in crate::persistence) fn names_no_file(db_path: &str) -> bool {
    if db_path == ":memory:" || db_path.is_empty() || db_path.starts_with("file:") {
        return false;
    }
    ["", "-wal", "-journal"]
        .iter()
        .all(|suffix| !std::path::Path::new(&format!("{db_path}{suffix}")).exists())
}
