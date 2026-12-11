//! A migrated database built once per test run, so a test engine does not replay every migration.
//!
//! The template is the file `init_schema` leaves from an empty one, before the
//! library id is minted, so every engine copied from it still mints its own.
//! It is keyed on the migration files and the code that runs around them, and
//! lives in the build profile's directory, so a changed migration or hook
//! builds a new one and the old one is never read.

use std::hash::{Hash, Hasher};
use std::path::PathBuf;
use std::sync::atomic::AtomicUsize;

use rusqlite::Connection;
use rusqlite::backup::Backup;

use crate::persistence::PersistentEngine;

/// The migration passes this process has run, a pass being an open that found
/// migrations to apply.
pub(in crate::persistence) static MIGRATION_PASSES: AtomicUsize = AtomicUsize::new(0);

fn template_key() -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    for sql in PersistentEngine::migration_scripts() {
        sql.hash(&mut hasher);
    }
    include_str!("../schema.rs").hash(&mut hasher);
    include_str!("../cutover.rs").hash(&mut hasher);
    hasher.finish()
}

fn template_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    // target/<profile>/deps/<binary>
    let profile = exe.parent()?.parent()?;
    Some(profile.join(format!("veloq-test-template-{:016x}.db", template_key())))
}

fn build(path: &std::path::Path) -> rusqlite::Result<()> {
    let temp = path.with_extension(format!("tmp{}", std::process::id()));
    let _ = std::fs::remove_file(&temp);
    {
        let mut conn = Connection::open(&temp)?;
        PersistentEngine::init_schema(&mut conn)?;
        conn.pragma_update(None, "journal_mode", "DELETE")?;
    }
    // A rename is atomic, so a process that loses the race reads a whole file.
    std::fs::rename(&temp, path).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))
}

/// Fill an empty in-memory connection with the migrated template. Returns
/// false when no template can be had, and the caller migrates as production does.
pub(in crate::persistence) fn load_into(dst: &mut Connection) -> bool {
    let Some(path) = template_path() else {
        return false;
    };
    if !path.exists() && build(&path).is_err() {
        return false;
    }
    let mut copy = || -> rusqlite::Result<()> {
        let src = Connection::open_with_flags(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let backup = Backup::new(&src, dst)?;
        backup.run_to_completion(1000, std::time::Duration::ZERO, None)
    };
    copy().is_ok()
}
