//! Telling apart why a database would not open: corruption, a file that cannot
//! be one, a full disk, and the failures worth retrying.

/// SQLite error codes that mean the file itself is unusable, as opposed
/// to a transient I/O or logic error.
pub(crate) fn is_corruption_error(e: &rusqlite::Error) -> bool {
    matches!(
        e.sqlite_error_code(),
        Some(rusqlite::ErrorCode::DatabaseCorrupt) | Some(rusqlite::ErrorCode::NotADatabase)
    )
}

/// Whether the file at this path can be a SQLite database at all.
///
/// Every SQLite database opens with the 16 bytes `SQLite format 3\0`. Absent
/// and zero-length without a populated WAL are new: SQLite creates the file on
/// open and writes the header on the first write. A zero-length main file with
/// a populated WAL is damaged, since a fresh database cannot have written a
/// log before its first page. Other bytes with the wrong header are not a
/// database, whatever a log beside them could rebuild.
///
/// The check exists because inferring corruption from a failed open stops
/// working under WAL: SQLite rebuilds the schema out of a healthy log beside a
/// ruined main file, the open succeeds, the load returns cleanly, and the
/// athlete's library reads as zero activities with nothing said. Sixteen bytes
/// cost nothing against a launch budget of 200 ms, and an unreadable file is
/// treated as new rather than corrupt so a permissions failure still takes the
/// open path that reports it. An intact header does not prove its later pages
/// are sound. Damage there reaches the open and load paths instead.
pub(crate) fn file_can_be_a_database(path: &str) -> bool {
    use std::io::Read;
    pub(super) const HEADER: &[u8; 16] = b"SQLite format 3\0";

    let mut file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(_) => return true,
    };
    let mut head = [0u8; 16];
    let mut read = 0;
    while read < head.len() {
        match file.read(&mut head[read..]) {
            Ok(0) => break,
            Ok(n) => read += n,
            Err(_) => return true,
        }
    }
    if read == 0 {
        return std::fs::metadata(format!("{path}-wal"))
            .map(|meta| meta.len() == 0)
            .unwrap_or(true);
    }
    read == head.len() && &head == HEADER
}

/// Whether SQLite refused a write because the device has no space left.
///
/// SQLite reports a write that failed with no space left on the device as
/// SQLITE_FULL, the same code a connection capped by `max_page_count` gets, so
/// this one code covers both.
pub(crate) fn is_disk_full(e: &rusqlite::Error) -> bool {
    e.sqlite_error_code() == Some(rusqlite::ErrorCode::DiskFull)
}

/// What a transient open failure waits for before the same file can open.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TransientOpenFailure {
    /// Contention, a momentary memory shortage or a WAL locking race, which
    /// a retry can clear.
    Retry,
    /// Storage or permissions have to change before opening again.
    StorageUnavailable,
}

/// Classifies SQLite failures that leave a healthy library on disk. They must
/// not quarantine it.
pub(crate) fn transient_open_failure(e: &rusqlite::Error) -> Option<TransientOpenFailure> {
    use rusqlite::ErrorCode;
    match e.sqlite_error_code()? {
        ErrorCode::DatabaseBusy
        | ErrorCode::DatabaseLocked
        | ErrorCode::OutOfMemory
        | ErrorCode::FileLockingProtocolFailed => Some(TransientOpenFailure::Retry),
        ErrorCode::CannotOpen
        | ErrorCode::DiskFull
        | ErrorCode::SystemIoFailure
        | ErrorCode::ReadOnly => Some(TransientOpenFailure::StorageUnavailable),
        _ => None,
    }
}
