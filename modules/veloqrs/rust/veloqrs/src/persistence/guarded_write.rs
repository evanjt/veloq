//! The one way a write on a connection of its own reaches the library.
//!
//! Such a write does not pass the engine lock, so nothing else stops it
//! landing after a wipe or while the app is being suspended. Each one takes
//! the suspension hold, then the lifecycle lock, and answers whether the
//! library it was started against is still the open one before it writes. A
//! wipe holds the lifecycle lock across its commit and the move of the
//! install, so a guarded write lands wholly before it or is refused after.
//!
//! The hold is taken first, so a worker waiting out a suspension does not hold
//! the lifecycle lock. A long job writes in pieces, one call each, so the
//! suspension waits for one piece and the job pauses at the next.

use rusqlite::Connection;
use std::sync::MutexGuard;

use crate::poison::Recover;

/// Why a guarded write ran nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refused {
    /// The engine is suspended and this thread may not wait.
    Suspended,
    /// The library the caller started against is no longer the open one.
    Moved,
}

/// What a guarded write in a transaction answers when it did not land.
#[derive(Debug)]
pub(crate) enum Guarded<E> {
    Refused(Refused),
    /// The transaction could not begin or commit.
    Sql(rusqlite::Error),
    /// The write itself failed, and was rolled back.
    Failed(E),
}

struct Entered {
    // Declared first so the lock is given back before the hold ends.
    _lifecycle: MutexGuard<'static, ()>,
    _hold: super::suspension::Hold,
}

fn enter() -> Result<Entered, Refused> {
    let Some(hold) = super::suspension::begin_write() else {
        return Err(Refused::Suspended);
    };
    Ok(Entered {
        _lifecycle: super::ENGINE_LIFECYCLE.lock_recover(),
        _hold: hold,
    })
}

/// Run `write` under the hold and the lifecycle lock, and only while `moved`
/// answers false. For a write that opens its own transaction.
///
/// # Errors
///
/// [`Refused`], running nothing, when the engine is suspended or `moved`.
pub(crate) fn guarded<T>(
    moved: &dyn Fn() -> bool,
    write: impl FnOnce() -> T,
) -> Result<T, Refused> {
    let _entered = enter()?;
    if moved() {
        return Err(Refused::Moved);
    }
    Ok(write())
}

/// [`guarded`] around a write transaction on `conn`, with `moved` asked after
/// the transaction has begun, so the answer is the one the write lands under.
/// A transaction already open makes this a savepoint that commits with it. A
/// failed write rolls back.
///
/// # Errors
///
/// [`Guarded`] naming what stopped it. Only `Failed` and `Sql` can have
/// written anything, and `Failed` rolled it back.
pub(crate) fn guarded_txn<T, E>(
    conn: &Connection,
    moved: &dyn Fn() -> bool,
    write: impl FnOnce() -> Result<T, E>,
) -> Result<T, Guarded<E>> {
    let _entered = enter().map_err(Guarded::Refused)?;
    super::begin_write_txn(conn).map_err(Guarded::Sql)?;
    if moved() {
        super::rollback_write_txn(conn);
        return Err(Guarded::Refused(Refused::Moved));
    }
    match write() {
        Ok(value) => {
            super::commit_write_txn(conn).map_err(Guarded::Sql)?;
            Ok(value)
        }
        Err(error) => {
            super::rollback_write_txn(conn);
            Err(Guarded::Failed(error))
        }
    }
}
