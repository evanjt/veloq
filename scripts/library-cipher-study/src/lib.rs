//! Linked into a shared library so the builds can be compared by size.
use rusqlite::Connection;

#[cfg(feature = "keyed")]
pub mod provider_abi;
#[cfg(feature = "rustcrypto")]
pub mod provider_rust;

// The C provider calls into its libcrypto; nothing in Rust does, so name it.
#[cfg(feature = "awslc")]
extern crate aws_lc_sys;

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

/// The provider's address, which keeps it in a binary whose only caller is the
/// cipher's C code.
pub fn provider_anchor() -> usize {
    #[cfg(feature = "rustcrypto")]
    return provider_rust::study_provider_setup as *const () as usize;
    #[cfg(not(feature = "rustcrypto"))]
    return 0;
}
