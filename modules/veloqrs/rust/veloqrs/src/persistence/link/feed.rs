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
//! Only a linked browser keeps a copy, so the feed is open only while one is
//! linked: `link_clock.linked` is set by the first browser linked and cleared
//! with every mark by the last one removed, both by triggers on
//! `linked_devices`, and the feed triggers write nothing while it is clear.
//! Opening mints a new epoch, so a browser linked after a closed spell starts
//! from a full copy and misses nothing the closed feed did not mark. A mark
//! already at the next revision is left alone, so one store that writes many
//! rows naming an item writes its mark once.
//!
//! The migration that made the tables and the first triggers is the output of
//! [`migration_sql`], and the one that gated them is [`gate_migration_sql`].
//! Tests regenerate both: a table that feeds a domain and has no trigger in a
//! migration fails until a migration adds it.

use std::fmt::Write;

use rusqlite::{Connection, Result as SqlResult, params};

use crate::persistence::tables::{Domain, Feed, Table, declared_tables};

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

/// The trigger body a generator writes.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Body {
    /// The body the feed was made with, which the migration that made it
    /// holds: every write marks, and every row rewrites the marks it names.
    Shipped,
    /// Nothing is marked while no browser is linked, and a mark already at
    /// the next revision is left as it is.
    Gated,
}

/// Whether the feed is open, read by a gated trigger before it writes.
const OPEN: &str = "(SELECT linked FROM link_clock)";

fn domain_mark(domain: Domain, body: Body) -> String {
    let guard = match body {
        Body::Shipped => "",
        Body::Gated => "\n    WHERE link_marks.revision IS NOT excluded.revision",
    };
    format!(
        "    INSERT INTO link_marks (domain, item, revision)
    SELECT '{}', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision{guard};\n",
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

fn item_mark(
    feed: &Feed,
    column: &str,
    row: &str,
    presence: Presence,
    guard: &str,
    body: Body,
) -> String {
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
    // A describing table never moves `gone`, so only the revision can differ.
    let unchanged = match (body, feed.owns) {
        (Body::Shipped, _) => "",
        (Body::Gated, false) => "\n    WHERE link_marks.revision IS NOT excluded.revision",
        (Body::Gated, true) => {
            "\n    WHERE link_marks.revision IS NOT excluded.revision
       OR link_marks.gone IS NOT excluded.gone"
        }
    };
    format!(
        "    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT '{domain}', CAST({row}.{column} AS TEXT), revision + 1, {gone}, {gone_at}
    FROM link_clock WHERE {row}.{column} IS NOT NULL{guard}
    ON CONFLICT (domain, item) DO UPDATE SET {update}{unchanged};\n",
        domain = feed.domain.name(),
    )
}

fn domain_marks(feeds: &[Feed], body: Body) -> String {
    let mut seen: Vec<Domain> = Vec::new();
    let mut sql = String::new();
    for feed in feeds {
        if !seen.contains(&feed.domain) {
            seen.push(feed.domain);
            sql.push_str(&domain_mark(feed.domain, body));
        }
    }
    sql
}

/// The item marks of one row. With `moved` the marks are for the row an update
/// left, and only where the column that names the item changed.
fn item_marks(feeds: &[Feed], row: &str, presence: Presence, moved: bool, body: Body) -> String {
    let mut sql = String::new();
    for feed in feeds {
        let Some(column) = feed.item else { continue };
        let guard = if moved {
            format!(" AND OLD.{column} IS NOT NEW.{column}")
        } else {
            String::new()
        };
        sql.push_str(&item_mark(feed, column, row, presence, &guard, body));
    }
    sql
}

/// One trigger: its name, and its statement as `sqlite_master` holds it,
/// which is the `CREATE TRIGGER` text without `IF NOT EXISTS` or the closing
/// semicolon.
struct Trigger {
    name: String,
    stored: String,
}

impl Trigger {
    fn new(name: String, on: &str) -> Trigger {
        let stored = format!("CREATE TRIGGER {name} {on}");
        Trigger { name, stored }
    }

    /// The statement that makes it, skipped where it is already made.
    fn create(&self) -> String {
        let rest = &self.stored["CREATE TRIGGER ".len()..];
        format!("CREATE TRIGGER IF NOT EXISTS {rest};\n\n")
    }
}

/// The condition each of a table's triggers runs under: the feed is open, and
/// for a table that names its own bookkeeping, the row is not that.
fn when(unless: Option<(&str, &str)>, suffix: &str) -> String {
    let Some((column, value)) = unless else {
        return format!("WHEN {OPEN}\n");
    };
    let row = match suffix {
        "ai" => format!("NEW.{column} <> '{value}'"),
        "au" => format!("(NEW.{column} <> '{value}' OR OLD.{column} <> '{value}')"),
        _ => format!("OLD.{column} <> '{value}'"),
    };
    format!("WHEN {row} AND {OPEN}\n")
}

/// The three triggers of one table, or none for a table that feeds no domain.
fn table_triggers(
    table: &str,
    feeds: &[Feed],
    unless: Option<(&str, &str)>,
    body: Body,
) -> Vec<Trigger> {
    if feeds.is_empty() {
        return Vec::new();
    }
    let stored = format!(
        "{}{}",
        domain_marks(feeds, body),
        item_marks(feeds, "NEW", Presence::Stored, false, body)
    );
    // An update marks the row's item as it now stands and, when the column
    // that names the item moved, the item it left.
    let updated = format!(
        "{stored}{}",
        item_marks(feeds, "OLD", Presence::Removed, true, body)
    );
    let removed = format!(
        "{}{}",
        domain_marks(feeds, body),
        item_marks(feeds, "OLD", Presence::Removed, false, body)
    );
    [
        ("ai", "INSERT", &stored),
        ("au", "UPDATE", &updated),
        ("ad", "DELETE", &removed),
    ]
    .into_iter()
    .map(|(suffix, event, statements)| {
        let condition = match body {
            Body::Shipped => String::new(),
            Body::Gated => when(unless, suffix),
        };
        Trigger::new(
            format!("{TRIGGER_PREFIX}{table}_{suffix}"),
            &format!("AFTER {event} ON {table}\n{condition}BEGIN\n{statements}END"),
        )
    })
    .collect()
}

fn declared_triggers(table: &Table, body: Body) -> Vec<Trigger> {
    table
        .feeds
        .map(|feeds| table_triggers(table.name, feeds, table.feeds_unless, body))
        .unwrap_or_default()
}

/// The two triggers that open the feed when the first browser is linked and
/// close it when the last one goes. Opening mints an epoch, so no copy made
/// before a closed spell is read as current. Closing drops every mark, which
/// names items only a browser's copy could ask about.
fn gate_triggers() -> Vec<Trigger> {
    vec![
        Trigger::new(
            format!("{TRIGGER_PREFIX}linked_devices_ai"),
            "AFTER INSERT ON linked_devices
WHEN NOT (SELECT linked FROM link_clock)
BEGIN
    UPDATE link_clock SET linked = 1, epoch = lower(hex(randomblob(16)));
END",
        ),
        Trigger::new(
            format!("{TRIGGER_PREFIX}linked_devices_ad"),
            "AFTER DELETE ON linked_devices
WHEN NOT EXISTS (SELECT 1 FROM linked_devices)
BEGIN
    UPDATE link_clock SET linked = 0;
    DELETE FROM link_marks;
END",
        ),
    ]
}

/// Every trigger the feed holds now, in schema order, the gate's last.
fn current_triggers() -> Vec<Trigger> {
    let mut triggers: Vec<Trigger> = declared_tables()
        .iter()
        .flat_map(|t| declared_triggers(t, Body::Gated))
        .collect();
    triggers.extend(gate_triggers());
    triggers
}

fn create_all(triggers: &[Trigger]) -> String {
    triggers.iter().map(Trigger::create).collect()
}

/// Every feed trigger the declarations call for, in schema order.
pub fn trigger_sql() -> String {
    create_all(&current_triggers())
}

/// How many feed triggers the declarations call for.
pub fn expected_trigger_count() -> usize {
    current_triggers().len()
}

/// The migration that made the feed, counted from one.
const FEED_MIGRATION: usize = 114;

/// The migration that gated the feed on a linked browser.
pub const GATE_MIGRATION: &str = "m20261225_200224_link_feed_gate.sql";

/// The text of the migration that makes the feed: the tables, an epoch, and the
/// triggers the declarations call for on the tables the schema held when it
/// ran, in the body they shipped with. A migration is checksummed, so a change
/// to what this writes is a new migration, never an edit to that one.
pub fn migration_sql() -> String {
    let held = &crate::persistence::PersistentEngine::tables_after_each()[FEED_MIGRATION - 1];
    let triggers: Vec<Trigger> = declared_tables()
        .iter()
        .filter(|t| held.contains(t.name))
        .flat_map(|t| declared_triggers(t, Body::Shipped))
        .collect();
    format!(
        "{HEADER}\n{TABLES_SQL}\n{}",
        create_all(&triggers).trim_end()
    ) + "\n"
}

const GATE_HEADER: &str =
    "-- The change feed serves linked browsers, so it is open only while one is
-- linked. `link_clock.linked` is set when the first browser is linked and
-- cleared, with every mark, when the last one goes; the feed triggers write
-- nothing while it is clear, and leave a mark already at the next revision
-- as it is. A library with a browser linked keeps its epoch and its marks; one
-- with none drops the marks nothing will read. Every feed trigger is made
-- again with the new body. The text below is written by
-- `link_feed::gate_migration_sql`.

ALTER TABLE link_clock ADD COLUMN linked INTEGER NOT NULL DEFAULT 0;

UPDATE link_clock SET linked = EXISTS (SELECT 1 FROM linked_devices);

DELETE FROM link_marks WHERE NOT (SELECT linked FROM link_clock);
";

/// The text of the migration that gated the feed: the `linked` column, and
/// every trigger on the tables the schema held when it ran, dropped and made
/// with the gated body. A feeding table a later migration makes carries its
/// own [`table_trigger_sql`].
pub fn gate_migration_sql() -> String {
    let at = crate::persistence::PersistentEngine::migration_names()
        .iter()
        .position(|name| *name == GATE_MIGRATION)
        .expect("the gate migration is listed");
    let held = &crate::persistence::PersistentEngine::tables_after_each()[at + 1];
    let mut triggers: Vec<Trigger> = declared_tables()
        .iter()
        .filter(|t| held.contains(t.name))
        .flat_map(|t| declared_triggers(t, Body::Gated))
        .collect();
    triggers.extend(gate_triggers());
    let drops: String = triggers
        .iter()
        .map(|t| format!("DROP TRIGGER IF EXISTS {};\n", t.name))
        .collect();
    format!(
        "{GATE_HEADER}\n{drops}\n{}",
        create_all(&triggers).trim_end()
    ) + "\n"
}

/// The feed triggers the declaration calls for on one table, empty for a
/// table that feeds nothing or is not declared. A migration that makes a
/// feeding table ends with this text.
pub fn table_trigger_sql(table: &str) -> String {
    declared_tables()
        .iter()
        .find(|t| t.name == table)
        .map(|t| create_all(&declared_triggers(t, Body::Gated)))
        .unwrap_or_default()
}

/// Make each feed trigger the schema lacks, or holds with another body. A
/// copy-swap rebuild of a feeding table drops the triggers named on it with
/// the old table, and a trigger a past build made may say something else, so
/// every open asks.
pub(in crate::persistence) fn ensure_triggers(conn: &Connection) -> SqlResult<()> {
    let held: std::collections::HashMap<String, String> = conn
        .prepare(
            "SELECT name, sql FROM sqlite_master
             WHERE type = 'trigger' AND name LIKE ?1 ESCAPE '\\'",
        )?
        .query_map(
            [format!("{}%", TRIGGER_PREFIX.replace('_', "\\_"))],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?
        .collect::<SqlResult<_>>()?;
    let mut sql = String::new();
    for trigger in current_triggers() {
        if held.get(&trigger.name) == Some(&trigger.stored) {
            continue;
        }
        let _ = writeln!(sql, "DROP TRIGGER IF EXISTS {};", trigger.name);
        sql.push_str(&trigger.create());
    }
    if sql.is_empty() {
        return Ok(());
    }
    conn.execute_batch(&sql)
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
    let tx = crate::persistence::WriteTxn::begin(conn)?;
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
