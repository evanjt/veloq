//! Keeps the library's files out of the phone's own backup.
//!
//! The mark belongs to the file, so whichever process makes a library file
//! sets it: the app, the push extension and the widget refresh all open the
//! library. A mark that fails is logged and never fails the open, the copy or
//! the push that asked for it.

/// The files SQLite keeps beside a database, which a native open creates too.
const SIDECAR_SUFFIXES: [&str; 4] = ["", "-wal", "-shm", "-journal"];

/// Mark `path` and each sidecar of it that exists.
pub(crate) fn keep_library_out_of_backup(path: &str) {
    for suffix in SIDECAR_SUFFIXES {
        let file = format!("{path}{suffix}");
        if std::path::Path::new(&file).exists() {
            keep_out_of_backup(&file);
        }
    }
}

#[cfg(test)]
thread_local! {
    pub(crate) static MARKED: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}

#[cfg(test)]
fn keep_out_of_backup(path: &str) {
    MARKED.with(|marked| marked.borrow_mut().push(path.to_string()));
}

#[cfg(all(not(test), target_vendor = "apple"))]
fn keep_out_of_backup(path: &str) {
    use std::ffi::{c_char, c_void};

    type CfRef = *const c_void;

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFBooleanTrue: CfRef;
        static kCFURLIsExcludedFromBackupKey: CfRef;
        fn CFURLCreateFromFileSystemRepresentation(
            allocator: CfRef,
            buffer: *const c_char,
            length: isize,
            is_directory: u8,
        ) -> CfRef;
        fn CFURLSetResourcePropertyForKey(
            url: CfRef,
            key: CfRef,
            value: CfRef,
            error: *mut CfRef,
        ) -> u8;
        fn CFRelease(object: CfRef);
    }

    // SAFETY: the buffer outlives the call that copies it, the key and value
    // are CoreFoundation's own constants, and the created URL is released.
    unsafe {
        let url = CFURLCreateFromFileSystemRepresentation(
            std::ptr::null(),
            path.as_ptr().cast(),
            path.len() as isize,
            0,
        );
        if url.is_null() {
            log::warn!("veloqrs: [Backup] Could not mark '{}' out of backup", path);
            return;
        }
        let marked = CFURLSetResourcePropertyForKey(
            url,
            kCFURLIsExcludedFromBackupKey,
            kCFBooleanTrue,
            std::ptr::null_mut(),
        );
        CFRelease(url);
        if marked == 0 {
            log::warn!("veloqrs: [Backup] Could not mark '{}' out of backup", path);
        }
    }
}

#[cfg(all(not(test), not(target_vendor = "apple")))]
fn keep_out_of_backup(_path: &str) {}

#[cfg(test)]
pub(crate) fn marked_files() -> Vec<String> {
    MARKED.with(|marked| marked.borrow().clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::PersistentEngine;
    use tempfile::TempDir;

    fn clean() {
        MARKED.with(|marked| marked.borrow_mut().clear());
    }

    /// Scenario: the push extension opens the library before the app has.
    /// Expected behaviour: the file and its write-ahead log are marked by the
    /// open itself.
    #[test]
    fn a_push_open_marks_the_library_and_its_log() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db").to_string_lossy().into_owned();
        clean();

        let engine = PersistentEngine::new_for_push(&path).expect("open for push");

        let marked = marked_files();
        assert!(marked.contains(&path), "main file unmarked: {marked:?}");
        assert!(
            marked.contains(&format!("{path}-wal")),
            "log unmarked: {marked:?}"
        );
        drop(engine);
    }

    #[test]
    fn a_file_that_does_not_exist_is_not_marked() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("absent.db").to_string_lossy().into_owned();
        clean();

        keep_library_out_of_backup(&path);

        assert!(marked_files().is_empty());
    }
}
