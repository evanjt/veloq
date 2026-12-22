//! Linked into a shared library so the two builds can be compared by size.
use rusqlite::Connection;

/// Opens a library and counts its tables, which keeps the SQLite build and its
/// backup interface reachable from the shared library's one export.
#[no_mangle]
pub extern "C" fn study_touch() -> i64 {
    let Ok(conn) = Connection::open_in_memory() else {
        return -1;
    };
    let Ok(mut dst) = Connection::open_in_memory() else {
        return -1;
    };
    let _ = conn.execute_batch("PRAGMA key = \"x'00'\"; CREATE TABLE t(a);");
    if let Ok(b) = rusqlite::backup::Backup::new(&conn, &mut dst) {
        let _ = b.run_to_completion(64, std::time::Duration::ZERO, None);
    }
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0))
        .unwrap_or(-1)
}
