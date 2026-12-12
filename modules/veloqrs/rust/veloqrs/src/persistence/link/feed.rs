//! What changed in the library, kept by the tables that hold it.
//!
//! A client that keeps a copy of what the library answers needs one question
//! answered: what changed since the copy was made. Nothing in the library
//! stamps most of its rows, and a write site that names what it touched is a
//! list that a table added next year is missing from. So the answer is kept
//! where every write passes, in triggers, and the triggers are generated from
//! the one place that already says what each table is: the declaration in
//! [`crate::persistence::tables`], where a table names the domains it feeds and the column
//! that names the item a row belongs to.
//!
//! The feed is two tables. `link_clock` holds the library's epoch and its
//! revision. `link_marks` holds one row per domain, under the empty item, and
//! one per item a table names, with the revision it last changed at and
//! whether the item is gone. A trigger stamps the marks with `revision + 1`,
//! the revision the next read will settle: [`changes_since`] advances the
//! clock when any mark sits there, so two writes before one read cost one
//! revision and a read with nothing new costs none.
//!
//! The epoch tells a copy whether it belongs to this library. It is minted
//! when the tables are made and again by everything that replaces the library
//! whole, and a read that asks with another epoch is told to drop its copy.
//!
//! The migration that makes the tables and the triggers is the output of
//! [`migration_sql`], and a test regenerates it: a table that feeds a domain
//! and has no trigger in the migration fails until a migration adds it.

use std::fmt::Write;

use rusqlite::{Connection, Result as SqlResult, Transaction, TransactionBehavior, params};

use crate::persistence::tables::{Domain, Feed, declared_tables};

/// The prefix of every trigger the feed owns, so the schema can be asked how
/// many of them it holds.
pub const TRIGGER_PREFIX: &str = "link_feed_";

/// What changed since a revision, or that the copy asking is not of this
/// library.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Changes {
    /// The library's epoch.
    pub epoch: String,
    /// The revision the answer is settled at. A copy asks again from it.
    pub revision: i64,
    /// Set when the epoch asked with is not the library's, or the revision is
    /// one the library never reached. The copy holds nothing of this library
    /// and `domains` is empty.
    pub reset: bool,
    /// The domains whose mark is newer than the revision asked, in the order
    /// of [`Domain::ALL`].
    pub domains: Vec<DomainChanges>,
}

/// One domain's part of an answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DomainChanges {
    pub domain: Domain,
    /// The items that changed and still exist, in order.
    pub items: Vec<String>,
    /// The items removed, in order.
    pub gone: Vec<String>,
}

/// The statements that make the feed's two tables and seed the clock with an
/// epoch.
pub(crate) const TABLES_SQL: &str = "CREATE TABLE link_clock (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    epoch TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0
);

INSERT INTO link_clock (id, epoch, revision) VALUES (1, lower(hex(randomblob(16))), 0);

CREATE TABLE link_marks (
    domain TEXT NOT NULL,
    item TEXT NOT NULL,
    revision INTEGER NOT NULL,
    gone INTEGER NOT NULL DEFAULT 0,
    gone_at INTEGER,
    PRIMARY KEY (domain, item)
) WITHOUT ROWID;
";

const HEADER: &str = "-- The library's change feed. `link_clock` holds the epoch and the revision;
-- `link_marks` holds one mark per domain, under the empty item, and one per
-- item a table names, with the revision it last changed at and whether it is
-- gone. One trigger per feeding table and statement stamps the marks with the
-- next revision. The text below is written by `link_feed::migration_sql`,
-- from the feeds each table declares in `persistence/tables.rs`.
";

fn domain_mark(domain: Domain) -> String {
    format!(
        "    INSERT INTO link_marks (domain, item, revision)
    SELECT '{}', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;\n",
        domain.name()
    )
}

/// How a statement leaves the item's `gone` flag.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Presence {
    /// The row exists: an owner's item is no longer gone.
    Stored,
    /// The row was deleted: an owner's item is gone.
    Removed,
}

fn item_mark(feed: &Feed, column: &str, row: &str, presence: Presence, guard: &str) -> String {
    let (gone, gone_at, update) = match (feed.owns, presence) {
        (false, _) => ("0", "NULL", "revision = excluded.revision"),
        (true, Presence::Stored) => (
            "0",
            "NULL",
            "revision = excluded.revision, gone = 0, gone_at = NULL",
        ),
        (true, Presence::Removed) => (
            "1",
            "CAST(strftime('%s', 'now') AS INTEGER)",
            "revision = excluded.revision, gone = 1, gone_at = excluded.gone_at",
        ),
    };
    format!(
        "    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT '{domain}', CAST({row}.{column} AS TEXT), revision + 1, {gone}, {gone_at}
    FROM link_clock WHERE {row}.{column} IS NOT NULL{guard}
    ON CONFLICT (domain, item) DO UPDATE SET {update};\n",
        domain = feed.domain.name(),
    )
}

fn domain_marks(feeds: &[Feed]) -> String {
    let mut seen: Vec<Domain> = Vec::new();
    let mut sql = String::new();
    for feed in feeds {
        if !seen.contains(&feed.domain) {
            seen.push(feed.domain);
            sql.push_str(&domain_mark(feed.domain));
        }
    }
    sql
}

/// The item marks of one row. With `moved` the marks are for the row an update
/// left, and only where the column that names the item changed.
fn item_marks(feeds: &[Feed], row: &str, presence: Presence, moved: bool) -> String {
    let mut sql = String::new();
    for feed in feeds {
        let Some(column) = feed.item else { continue };
        let guard = if moved {
            format!(" AND OLD.{column} IS NOT NEW.{column}")
        } else {
            String::new()
        };
        sql.push_str(&item_mark(feed, column, row, presence, &guard));
    }
    sql
}

/// The three triggers of one table, as `CREATE TRIGGER IF NOT EXISTS`
/// statements, or nothing for a table that feeds no domain.
fn table_triggers(table: &str, feeds: &[Feed]) -> String {
    if feeds.is_empty() {
        return String::new();
    }
    let stored = format!(
        "{}{}",
        domain_marks(feeds),
        item_marks(feeds, "NEW", Presence::Stored, false)
    );
    // An update marks the row's item as it now stands and, when the column
    // that names the item moved, the item it left.
    let updated = format!(
        "{stored}{}",
        item_marks(feeds, "OLD", Presence::Removed, true)
    );
    let removed = format!(
        "{}{}",
        domain_marks(feeds),
        item_marks(feeds, "OLD", Presence::Removed, false)
    );
    let mut sql = String::new();
    for (suffix, event, body) in [
        ("ai", "INSERT", &stored),
        ("au", "UPDATE", &updated),
        ("ad", "DELETE", &removed),
    ] {
        let _ = write!(
            sql,
            "CREATE TRIGGER IF NOT EXISTS {TRIGGER_PREFIX}{table}_{suffix} AFTER {event} ON {table}
BEGIN
{body}END;

"
        );
    }
    sql
}

/// Every feed trigger the declarations call for, in schema order.
pub fn trigger_sql() -> String {
    declared_tables()
        .iter()
        .filter_map(|t| t.feeds.map(|feeds| table_triggers(t.name, feeds)))
        .collect()
}

/// How many feed triggers the declarations call for.
pub fn expected_trigger_count() -> usize {
    declared_tables()
        .iter()
        .filter(|t| t.feeds.is_some_and(|feeds| !feeds.is_empty()))
        .count()
        * 3
}

/// The migration that made the feed, counted from one.
const FEED_MIGRATION: usize = 114;

/// The text of the migration that makes the feed: the tables, an epoch, and the
/// triggers the declarations call for on the tables the schema held when it
/// ran. A migration is checksummed, so a change to what this writes is a new
/// migration, never an edit to that one, and a feeding table a later
/// migration makes carries its own [`table_trigger_sql`].
pub fn migration_sql() -> String {
    let held = &crate::persistence::PersistentEngine::tables_after_each()[FEED_MIGRATION - 1];
    let triggers: String = declared_tables()
        .iter()
        .filter(|t| held.contains(t.name))
        .filter_map(|t| t.feeds.map(|feeds| table_triggers(t.name, feeds)))
        .collect();
    format!("{HEADER}\n{TABLES_SQL}\n{}", triggers.trim_end()) + "\n"
}

/// The feed triggers the declaration calls for on one table, empty for a
/// table that feeds nothing or is not declared. A migration that makes a
/// feeding table ends with this text.
pub fn table_trigger_sql(table: &str) -> String {
    declared_tables()
        .iter()
        .find(|t| t.name == table)
        .and_then(|t| t.feeds.map(|feeds| table_triggers(t.name, feeds)))
        .unwrap_or_default()
}

/// Make the triggers the declarations call for, when the schema holds fewer
/// than that. A copy-swap rebuild of a feeding table drops the triggers
/// named on it with the old table, so every open asks.
pub(in crate::persistence) fn ensure_triggers(conn: &Connection) -> SqlResult<()> {
    let held: i64 = conn.query_row(
        "SELECT count(*) FROM sqlite_master
         WHERE type = 'trigger' AND name LIKE ?1 ESCAPE '\\'",
        [format!("{}%", TRIGGER_PREFIX.replace('_', "\\_"))],
        |row| row.get(0),
    )?;
    if usize::try_from(held).is_ok_and(|held| held >= expected_trigger_count()) {
        return Ok(());
    }
    conn.execute_batch(&trigger_sql())
}

/// Give the library an epoch no copy holds. Called by everything that replaces
/// the library whole, so a copy made before it drops itself at its next read.
pub fn mint_epoch(conn: &Connection) -> SqlResult<()> {
    conn.execute(
        "UPDATE link_clock SET epoch = lower(hex(randomblob(16)))",
        [],
    )?;
    Ok(())
}

/// The revision the next [`changes_since`] settles at: the clock's, plus one
/// when a mark sits past it. A read-only look, so a connection that cannot
/// write can tell a client the library moved.
pub fn next_revision(conn: &Connection) -> SqlResult<i64> {
    conn.query_row(
        "SELECT revision + EXISTS (SELECT 1 FROM link_marks WHERE revision > link_clock.revision)
         FROM link_clock",
        [],
        |row| row.get(0),
    )
}

/// What changed since `revision`, for a copy of the library with `epoch`.
///
/// One write transaction: the clock advances when any mark sits at the next
/// revision, then the answer reads the marks newer than the one asked. A copy
/// that asks with another epoch, or with a revision the library never reached
/// (a file restored from before it), is answered `reset` and nothing else.
pub fn changes_since(conn: &Connection, epoch: &str, revision: i64) -> SqlResult<Changes> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let (held_epoch, held_revision): (String, i64) =
        tx.query_row("SELECT epoch, revision FROM link_clock", [], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?;
    if held_epoch != epoch || revision > held_revision || revision < 0 {
        tx.commit()?;
        return Ok(Changes {
            epoch: held_epoch,
            revision: held_revision,
            reset: true,
            domains: Vec::new(),
        });
    }
    let pending: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM link_marks WHERE revision > ?1)",
        [held_revision],
        |row| row.get(0),
    )?;
    let settled = if pending {
        tx.execute("UPDATE link_clock SET revision = revision + 1", [])?;
        held_revision + 1
    } else {
        held_revision
    };

    let mut domains: Vec<DomainChanges> = Vec::new();
    {
        let mut stmt = tx.prepare(
            "SELECT domain, item, gone FROM link_marks WHERE revision > ?1
             ORDER BY domain, item",
        )?;
        let rows = stmt.query_map([revision], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, bool>(2)?,
            ))
        })?;
        for row in rows {
            let (name, item, gone) = row?;
            let Some(domain) = Domain::from_name(&name) else {
                continue;
            };
            let at = domains
                .iter()
                .position(|d| d.domain == domain)
                .unwrap_or_else(|| {
                    domains.push(DomainChanges {
                        domain,
                        items: Vec::new(),
                        gone: Vec::new(),
                    });
                    domains.len() - 1
                });
            if item.is_empty() {
                continue;
            }
            if gone {
                domains[at].gone.push(item);
            } else {
                domains[at].items.push(item);
            }
        }
    }
    domains.sort_by_key(|d| d.domain);
    tx.commit()?;
    Ok(Changes {
        epoch: held_epoch,
        revision: settled,
        reset: false,
        domains,
    })
}

/// Delete the removal marks older than `ttl_secs` at `now`. No copy made
/// within the link lifetime holds a revision older than that, so what a mark
/// said is no longer asked.
pub fn sweep_gone(conn: &Connection, now: i64, ttl_secs: i64) -> SqlResult<usize> {
    conn.execute(
        "DELETE FROM link_marks WHERE gone = 1 AND gone_at < ?1",
        params![now - ttl_secs],
    )
}

#[cfg(test)]
#[path = "../tests/link_feed.rs"]
mod tests;
