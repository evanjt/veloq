//! The free space on a volume, and the margin an import leaves on it.
//!
//! One owner for both, so a copy the import makes and a spool the engine
//! accounts for stop at the same line on the phone.

use std::path::Path;

/// The free space an import leaves untouched, so the database and the phone's
/// other apps can still write while it runs.
pub const FREE_SPACE_MARGIN: u64 = 256 * 1024 * 1024;

/// The bytes free to this process on the volume holding `root`, `None` where
/// that cannot be read.
#[cfg(unix)]
pub fn free_space(root: &Path) -> Option<u64> {
    let mut probe = root;
    while !probe.exists() {
        probe = probe.parent()?;
    }
    let stat = rustix::fs::statvfs(probe).ok()?;
    Some(stat.f_bavail.saturating_mul(stat.f_frsize))
}

#[cfg(not(unix))]
pub fn free_space(_root: &Path) -> Option<u64> {
    None
}
