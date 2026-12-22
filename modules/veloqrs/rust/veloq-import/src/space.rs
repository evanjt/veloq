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
    use std::os::unix::ffi::OsStrExt;
    let mut probe = root;
    while !probe.exists() {
        probe = probe.parent()?;
    }
    let path = std::ffi::CString::new(probe.as_os_str().as_bytes()).ok()?;
    let mut stat = std::mem::MaybeUninit::<libc::statvfs>::zeroed();
    // SAFETY: `path` is a valid NUL-terminated string and `stat` is a writable
    // `statvfs` the call fills on success.
    if unsafe { libc::statvfs(path.as_ptr(), stat.as_mut_ptr()) } != 0 {
        return None;
    }
    // SAFETY: statvfs returned 0, so the struct is initialised.
    let stat = unsafe { stat.assume_init() };
    // The fields are `u64` on 64-bit targets and `u32` on 32-bit ones, so the
    // conversion is a no-op on some targets and widening on the rest.
    #[allow(clippy::useless_conversion)]
    let (blocks, block_bytes) = (u64::from(stat.f_bavail), u64::from(stat.f_frsize));
    Some(blocks.saturating_mul(block_bytes))
}

#[cfg(not(unix))]
pub fn free_space(_root: &Path) -> Option<u64> {
    None
}
