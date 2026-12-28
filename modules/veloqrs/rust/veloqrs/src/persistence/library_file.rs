//! The only place a SQLite file is opened.
//!
//! A library file is opened by `open_library`, and so is every copy made of it.
//! A file that came from outside the app, and a scratch copy of one, is opened
//! by `open_foreign`, which never takes the library's key. Every site goes
//! through one of the two, so a change to how the library opens is made once.
//! `scripts/check-rust-library-opens.mjs` refuses any other open.

use rusqlite::{Connection, OpenFlags, Result};

/// What a connection may do to the file it opens.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Access {
    /// Reads only, and the file must exist.
    ReadOnly,
    /// Reads and writes, and the file must exist, so a moved-aside file is not remade.
    ReadWrite,
    /// Reads and writes, and a missing file is created.
    Create,
}

// The flags `Connection::open` has always used, so no site changes behaviour.
fn flags(access: Access) -> OpenFlags {
    let base = match access {
        Access::ReadOnly => OpenFlags::SQLITE_OPEN_READ_ONLY,
        Access::ReadWrite => OpenFlags::SQLITE_OPEN_READ_WRITE,
        Access::Create => OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
    };
    base | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_URI
}

/// Open the library at `path`, or a copy made of it.
pub(crate) fn open_library(
    path: impl AsRef<std::path::Path>,
    access: Access,
) -> Result<Connection> {
    Connection::open_with_flags(path, flags(access))
}

/// Open a file from outside the app, or a scratch copy of one.
pub(crate) fn open_foreign(
    path: impl AsRef<std::path::Path>,
    access: Access,
) -> Result<Connection> {
    Connection::open_with_flags(path, flags(access))
}
