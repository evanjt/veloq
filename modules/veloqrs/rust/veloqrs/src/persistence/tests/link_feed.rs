//! Scenario: a copy of the library asks what changed since a revision, after
//! writes made through the engine's own paths.
//!
//! Expected behaviour: a write marks the domains and items its table declares
//! and nothing else, a removal is answered as gone until the item is stored
//! again, two writes before one read cost one revision, a read with nothing
//! new costs none, and a library replaced whole answers a copy of the old one
//! `reset`.

use super::{Changes, DomainChanges, changes_since, mint_epoch, sweep_gone};
use crate::GpsPoint;
use crate::persistence::PersistentEngine;
use crate::persistence::tables::Domain;
use rusqlite::Connection;

/// A library with no browser linked, whose feed is closed.
fn unlinked() -> PersistentEngine {
    PersistentEngine::in_memory().expect("in-memory engine")
}

/// A library with a browser linked, whose feed is open.
fn engine() -> PersistentEngine {
    let engine = unlinked();
    link(&engine.db, "fp-desk");
    engine
}

fn clock(db: &Connection) -> (String, i64) {
    db.query_row("SELECT epoch, revision FROM link_clock", [], |row| {
        Ok((row.get(0)?, row.get(1)?))
    })
    .expect("clock")
}

/// Settle what is pending and answer from the revision the library is at, so
/// the next answer holds only what a test writes after it.
fn settle(db: &Connection) -> Changes {
    let (epoch, revision) = clock(db);
    changes_since(db, &epoch, revision).expect("settle")
}

fn since(db: &Connection, revision: i64) -> Changes {
    let (epoch, _) = clock(db);
    changes_since(db, &epoch, revision).expect("changes")
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| (*s).to_string()).collect()
}

fn domain_of(changes: &Changes, domain: Domain) -> Option<&DomainChanges> {
    changes.domains.iter().find(|d| d.domain == domain)
}

fn names(changes: &Changes) -> Vec<Domain> {
    changes.domains.iter().map(|d| d.domain).collect()
}

fn track() -> Vec<GpsPoint> {
    (0..20)
        .map(|i| GpsPoint::new(46.5, 6.6 + f64::from(i) * 0.0002))
        .collect()
}

fn store(engine: &mut PersistentEngine, id: &str) {
    engine
        .add_activities_batch(vec![(id.to_string(), track(), "Ride".to_string())])
        .expect("store");
}

fn section(db: &Connection, id: &str) {
    db.execute(
        "INSERT INTO sections (id, section_type, sport_type, distance_meters)
         VALUES (?1, 'auto', 'Ride', 1200.0)",
        [id],
    )
    .expect("section");
}

fn member(db: &Connection, section_id: &str, activity_id: &str) {
    db.execute(
        "INSERT INTO section_activities (section_id, activity_id, start_index, end_index)
         VALUES (?1, ?2, 0, 10)",
        [section_id, activity_id],
    )
    .expect("member");
}

/// Link a browser, which opens the feed: until one is linked no copy exists
/// for the marks to serve.
fn link(db: &Connection, fingerprint: &str) {
    crate::persistence::linked_devices::add(db, "Desk", fingerprint, None, 1).expect("link");
}

fn total_changes(db: &Connection) -> i64 {
    db.query_row("SELECT total_changes()", [], |row| row.get(0))
        .expect("total changes")
}

/// Store an activity with ten section efforts, and count the rows written.
fn store_with_efforts(engine: &mut PersistentEngine, id: &str) -> i64 {
    let before = total_changes(&engine.db);
    store(engine, id);
    for n in 0..10 {
        let section_id = format!("{id}-sec-{n}");
        section(&engine.db, &section_id);
        member(&engine.db, &section_id, id);
    }
    total_changes(&engine.db) - before
}

fn drop_feed_triggers(db: &Connection) {
    let names: Vec<String> = db
        .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'trigger'
             AND name LIKE 'link\\_feed\\_%' ESCAPE '\\'",
        )
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert!(!names.is_empty());
    for name in names {
        db.execute_batch(&format!("DROP TRIGGER {name};")).unwrap();
    }
}

fn marks_after(db: &Connection, revision: i64) -> i64 {
    db.query_row(
        "SELECT count(*) FROM link_marks WHERE revision > ?1",
        [revision],
        |row| row.get(0),
    )
    .unwrap()
}

/// The feed serves linked browsers, so a library none was ever linked to pays
/// nothing for it, and a linked one pays one write a mark, however many rows
/// a store writes that name the same item.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unlinked_library_writes_no_mark_and_a_linked_one_writes_each_mark_once() {
    let mut fed = unlinked();
    let mut unfed = unlinked();
    drop_feed_triggers(&unfed.db);

    assert_eq!(
        store_with_efforts(&mut fed, "act-1"),
        store_with_efforts(&mut unfed, "act-1"),
        "the feed wrote with no browser linked"
    );
    let marks: i64 = fed
        .db
        .query_row("SELECT count(*) FROM link_marks", [], |row| row.get(0))
        .unwrap();
    assert_eq!(marks, 0);

    link(&fed.db, "fp-desk");
    link(&unfed.db, "fp-desk");
    let before = settle(&fed.db);
    let fed_writes = store_with_efforts(&mut fed, "act-2");
    let unfed_writes = store_with_efforts(&mut unfed, "act-2");

    assert_eq!(
        fed_writes - unfed_writes,
        marks_after(&fed.db, before.revision),
        "a mark was written more than once"
    );
    let changes = since(&fed.db, before.revision);
    assert_eq!(
        domain_of(&changes, Domain::Activities).unwrap().items,
        strings(&["act-2"])
    );
    let sections: Vec<String> = (0..10).map(|n| format!("act-2-sec-{n}")).collect();
    assert_eq!(
        domain_of(&changes, Domain::Sections).unwrap().items,
        sections
    );
}

/// A copy is kept only by a linked browser, so once the last one goes the
/// marks name items nobody asks about, and a browser linked later starts from
/// a full copy, since nothing was marked between.
#[test]
fn removing_the_last_browser_closes_the_feed_and_the_next_link_starts_a_new_copy() {
    let mut engine = engine();
    link(&engine.db, "fp-laptop");
    store(&mut engine, "act-1");
    let held = settle(&engine.db);
    let id = |fingerprint: &str| -> String {
        engine
            .db
            .query_row(
                "SELECT id FROM linked_devices WHERE fingerprint = ?1",
                [fingerprint],
                |row| row.get::<_, i64>(0),
            )
            .unwrap()
            .to_string()
    };

    let laptop = id("fp-laptop");
    crate::persistence::linked_devices::remove(&engine.db, &laptop).expect("remove one");
    assert!(marks_after(&engine.db, -1) > 0, "a browser is still linked");

    let desk = id("fp-desk");
    crate::persistence::linked_devices::remove(&engine.db, &desk).expect("remove the last");
    assert_eq!(marks_after(&engine.db, -1), 0);
    store(&mut engine, "act-2");
    assert_eq!(
        marks_after(&engine.db, -1),
        0,
        "a closed feed marked a write"
    );

    link(&engine.db, "fp-desk");
    let answer = changes_since(&engine.db, &held.epoch, held.revision).unwrap();
    assert!(
        answer.reset,
        "a copy from before the closed spell was read as current"
    );
    store(&mut engine, "act-3");
    let changes = since(&engine.db, answer.revision);
    assert_eq!(
        domain_of(&changes, Domain::Activities).unwrap().items,
        strings(&["act-3"])
    );
}

#[test]
fn storing_an_activity_marks_its_domains_and_item_and_the_next_read_is_empty() {
    let mut engine = engine();
    let before = settle(&engine.db);

    store(&mut engine, "act-1");
    let changes = since(&engine.db, before.revision);

    assert!(!changes.reset);
    assert_eq!(changes.revision, before.revision + 1);
    assert_eq!(names(&changes), vec![Domain::Activities, Domain::Series]);
    let activities = domain_of(&changes, Domain::Activities).unwrap();
    assert_eq!(activities.items, strings(&["act-1"]));
    assert!(activities.gone.is_empty());
    let series = domain_of(&changes, Domain::Series).unwrap();
    assert_eq!(series.items, strings(&["act-1"]));

    let again = since(&engine.db, changes.revision);
    assert_eq!(again.revision, changes.revision);
    assert!(again.domains.is_empty(), "{again:?}");
}

#[test]
fn removing_an_activity_answers_it_gone_and_storing_it_again_clears_that() {
    let mut engine = engine();
    store(&mut engine, "act-1");
    store(&mut engine, "act-2");
    let before = settle(&engine.db);

    engine.remove_activity("act-1").expect("remove");
    let removed = since(&engine.db, before.revision);
    let activities = domain_of(&removed, Domain::Activities).unwrap();
    assert_eq!(activities.gone, strings(&["act-1"]));
    assert!(activities.items.is_empty());

    store(&mut engine, "act-1");
    let stored = since(&engine.db, removed.revision);
    let activities = domain_of(&stored, Domain::Activities).unwrap();
    assert_eq!(activities.items, strings(&["act-1"]));
    assert!(activities.gone.is_empty());

    let from_the_start = since(&engine.db, before.revision);
    let activities = domain_of(&from_the_start, Domain::Activities).unwrap();
    assert_eq!(activities.items, strings(&["act-1"]));
    assert!(activities.gone.is_empty());
}

#[test]
fn a_row_that_only_describes_an_item_never_makes_it_gone() {
    let mut engine = engine();
    store(&mut engine, "act-1");
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics
                 (activity_id, date, distance, elapsed_time, elevation_gain, moving_time,
                  name, sport_type)
             VALUES ('act-1', 1, 1000.0, 60, 0.0, 60, 'x', 'Ride')
             ON CONFLICT (activity_id) DO NOTHING",
            [],
        )
        .expect("metrics");
    let before = settle(&engine.db);

    engine
        .db
        .execute(
            "DELETE FROM activity_metrics WHERE activity_id = 'act-1'",
            [],
        )
        .expect("delete the description");

    let changes = since(&engine.db, before.revision);
    let activities = domain_of(&changes, Domain::Activities).unwrap();
    assert_eq!(activities.items, strings(&["act-1"]));
    assert!(activities.gone.is_empty());
}

#[test]
fn a_recut_section_marks_it_and_the_activities_of_its_rewritten_rows_only() {
    let mut engine = engine();
    for id in ["act-1", "act-2", "act-3"] {
        store(&mut engine, id);
    }
    section(&engine.db, "sec-1");
    section(&engine.db, "sec-2");
    member(&engine.db, "sec-1", "act-1");
    member(&engine.db, "sec-2", "act-2");
    member(&engine.db, "sec-2", "act-3");
    let before = settle(&engine.db);

    engine
        .db
        .execute(
            "DELETE FROM section_activities WHERE section_id = 'sec-1'",
            [],
        )
        .expect("clear the rows");
    member(&engine.db, "sec-1", "act-1");
    engine
        .db
        .execute("UPDATE sections SET name = 'Recut' WHERE id = 'sec-1'", [])
        .expect("recut");

    let changes = since(&engine.db, before.revision);
    assert_eq!(names(&changes), vec![Domain::Activities, Domain::Sections]);
    assert_eq!(
        domain_of(&changes, Domain::Sections).unwrap().items,
        strings(&["sec-1"])
    );
    assert_eq!(
        domain_of(&changes, Domain::Activities).unwrap().items,
        strings(&["act-1"])
    );
}

#[test]
fn a_removed_route_group_is_gone_and_a_name_marks_its_route_not_the_domain_alone() {
    let engine = engine();
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, sport_type, activity_count, activity_ids, representative_id)
             VALUES ('grp-1', 'Ride', 0, '', 'act-1')",
            [],
        )
        .expect("group");
    let before = settle(&engine.db);

    engine
        .db
        .execute(
            "INSERT INTO route_names (route_id, custom_name) VALUES ('grp-1', 'Lake loop')",
            [],
        )
        .expect("name");
    let named = since(&engine.db, before.revision);
    assert_eq!(
        domain_of(&named, Domain::Routes).unwrap().items,
        strings(&["grp-1"])
    );

    engine
        .db
        .execute("DELETE FROM route_groups WHERE id = 'grp-1'", [])
        .expect("remove");
    let removed = since(&engine.db, named.revision);
    assert_eq!(
        domain_of(&removed, Domain::Routes).unwrap().gone,
        strings(&["grp-1"])
    );
}

#[test]
fn a_table_that_names_no_item_marks_its_domain_alone() {
    let engine = engine();
    let before = settle(&engine.db);

    engine
        .db
        .execute(
            "INSERT INTO settings (key, value, updated_at) VALUES ('probe', 'x', 1)",
            [],
        )
        .expect("setting");

    let changes = since(&engine.db, before.revision);
    assert_eq!(
        changes.domains,
        vec![DomainChanges {
            domain: Domain::Settings,
            items: Vec::new(),
            gone: Vec::new(),
        }]
    );
}

#[test]
fn a_table_no_link_read_reads_marks_nothing() {
    let engine = engine();
    let before = settle(&engine.db);

    engine
        .db
        .execute(
            "INSERT INTO job_runs (job, finished_at, outcome) VALUES ('probe', 1, 'ok')",
            [],
        )
        .expect("job run");

    let changes = since(&engine.db, before.revision);
    assert_eq!(changes.revision, before.revision);
    assert!(changes.domains.is_empty());
}

#[test]
fn two_writes_before_one_read_cost_one_revision() {
    let mut engine = engine();
    let before = settle(&engine.db);

    store(&mut engine, "act-1");
    store(&mut engine, "act-2");
    let changes = since(&engine.db, before.revision);

    assert_eq!(changes.revision, before.revision + 1);
    assert_eq!(
        domain_of(&changes, Domain::Activities).unwrap().items,
        strings(&["act-1", "act-2"])
    );
}

#[test]
fn a_read_with_nothing_new_does_not_advance_the_revision() {
    let mut engine = engine();
    store(&mut engine, "act-1");
    let first = settle(&engine.db);

    let second = since(&engine.db, first.revision);
    let third = since(&engine.db, first.revision);

    assert_eq!(second.revision, first.revision);
    assert_eq!(third.revision, first.revision);
    assert_eq!(clock(&engine.db).1, first.revision);
}

#[test]
fn a_copy_older_than_two_changes_is_answered_both() {
    let mut engine = engine();
    let origin = settle(&engine.db);
    store(&mut engine, "act-1");
    let first = since(&engine.db, origin.revision);
    store(&mut engine, "act-2");
    let second = since(&engine.db, first.revision);

    assert_eq!(second.revision, first.revision + 1);
    assert_eq!(
        domain_of(&second, Domain::Activities).unwrap().items,
        strings(&["act-2"])
    );
    let both = since(&engine.db, origin.revision);
    assert_eq!(
        domain_of(&both, Domain::Activities).unwrap().items,
        strings(&["act-1", "act-2"])
    );
}

#[test]
fn clearing_the_library_changes_the_epoch_and_the_old_epoch_is_told_to_reset() {
    let mut engine = engine();
    store(&mut engine, "act-1");
    let held = settle(&engine.db);

    engine.clear().expect("clear");

    let (epoch, _) = clock(&engine.db);
    assert_ne!(epoch, held.epoch);
    let answer = changes_since(&engine.db, &held.epoch, held.revision).unwrap();
    assert!(answer.reset);
    assert_eq!(answer.epoch, epoch);
    assert!(answer.domains.is_empty());
}

#[test]
fn clearing_the_library_leaves_no_mark_naming_what_it_held() {
    let mut engine = engine();
    store(&mut engine, "act-1");
    engine.remove_activity("act-1").expect("remove");
    store(&mut engine, "act-2");
    section(&engine.db, "sec-1");

    engine.clear().expect("clear");

    let named: i64 = engine
        .db
        .query_row(
            "SELECT count(*) FROM link_marks WHERE item <> ''",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        named, 0,
        "an item id of the library that went is still held"
    );
}

#[test]
fn a_derived_clear_changes_the_epoch() {
    let mut engine = engine();
    store(&mut engine, "act-1");
    let held = settle(&engine.db);

    engine.clear_derived().expect("derived clear");

    assert_ne!(clock(&engine.db).0, held.epoch);
}

#[test]
fn a_revision_the_library_never_reached_is_told_to_reset() {
    let engine = engine();
    let held = settle(&engine.db);

    let ahead = changes_since(&engine.db, &held.epoch, held.revision + 5).unwrap();
    assert!(ahead.reset);
    assert_eq!(ahead.revision, held.revision);
}

#[test]
fn minting_an_epoch_leaves_the_revision_and_the_marks() {
    let mut engine = engine();
    store(&mut engine, "act-1");
    let held = settle(&engine.db);

    mint_epoch(&engine.db).unwrap();

    let (epoch, revision) = clock(&engine.db);
    assert_ne!(epoch, held.epoch);
    assert_eq!(revision, held.revision);
    let marks: i64 = engine
        .db
        .query_row("SELECT count(*) FROM link_marks", [], |row| row.get(0))
        .unwrap();
    assert!(marks > 0);
}

#[test]
fn removal_marks_older_than_the_lifetime_are_swept_and_younger_ones_kept() {
    let engine = engine();
    engine
        .db
        .execute_batch(
            "INSERT INTO link_marks (domain, item, revision, gone, gone_at) VALUES
               ('activities', 'old', 1, 1, 1000),
               ('activities', 'edge', 1, 1, 1001),
               ('activities', 'live', 1, 0, NULL);",
        )
        .unwrap();

    let removed = sweep_gone(&engine.db, 1000 + 500 + 1, 500).unwrap();

    assert_eq!(removed, 1);
    let left: Vec<String> = engine
        .db
        .prepare("SELECT item FROM link_marks WHERE domain = 'activities' ORDER BY item")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(left, strings(&["edge", "live"]));
}

/// No live link holds a revision older than the link lifetime, so the pass
/// that removes lapsed links is the one that takes the removal marks no link
/// can still ask for. Without it the marks of every deleted item stay for good.
#[test]
fn removing_lapsed_links_sweeps_the_removal_marks_no_link_can_ask_for() {
    use veloq_link::pairing::LINK_TTL_SECS;
    let engine = engine();
    engine
        .db
        .execute_batch(
            "INSERT INTO link_marks (domain, item, revision, gone, gone_at) VALUES
               ('activities', 'old', 1, 1, 1000),
               ('activities', 'edge', 1, 1, 1001),
               ('activities', 'live', 1, 0, NULL);",
        )
        .unwrap();

    // A browser renewed at the sweep keeps the feed open.
    crate::persistence::linked_devices::add(
        &engine.db,
        "Laptop",
        "fp-laptop",
        None,
        1000 + LINK_TTL_SECS + 1,
    )
    .unwrap();
    crate::persistence::linked_devices::remove_lapsed(&engine.db, 1000 + LINK_TTL_SECS + 1)
        .unwrap();

    let left: Vec<String> = engine
        .db
        .prepare("SELECT item FROM link_marks WHERE domain = 'activities' ORDER BY item")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(left, strings(&["edge", "live"]));
}

/// Write the migration while it is being made, with
/// `UPDATE_LINK_FEED_MIGRATION=1 cargo test -p veloqrs --lib link_feed`. Once
/// the migration has shipped its checksum holds it, and a change to what the
/// declarations generate is a new migration.
#[test]
fn the_migration_is_what_the_declarations_generate() {
    if std::env::var("UPDATE_LINK_FEED_MIGRATION").is_ok_and(|v| v == "1") {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("src/migrations/m20261207_100508_link_feed.sql");
        std::fs::write(path, super::migration_sql()).expect("write the migration");
    }
    let on_disk = include_str!("../../migrations/m20261207_100508_link_feed.sql");
    assert_eq!(
        on_disk,
        super::migration_sql(),
        "a table's feeds changed: the migration that made the feed is checksummed, so add a \
         migration that makes the triggers the declarations now call for and leave this one"
    );
}

/// Write the migration while it is being made, with
/// `UPDATE_LINK_FEED_MIGRATION=1 cargo test -p veloqrs --lib link_feed`.
#[test]
fn the_gate_migration_is_what_the_declarations_generate() {
    let file = format!("src/migrations/{}", super::GATE_MIGRATION);
    if std::env::var("UPDATE_LINK_FEED_MIGRATION").is_ok_and(|v| v == "1") {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(&file);
        std::fs::write(path, super::gate_migration_sql()).expect("write the migration");
    }
    let on_disk = include_str!("../../migrations/m20261225_224252_link_feed_gate.sql");
    assert_eq!(
        on_disk,
        super::gate_migration_sql(),
        "a table's feeds changed: {file} is checksummed, so add a migration that makes the \
         triggers the declarations now call for and leave this one"
    );
}

/// Every feeding table's triggers are in a migration, the feed's own for the
/// tables it found and the table's own for one made since, so a fresh install
/// and an upgrade make them in the migration pass and not only at open.
#[test]
fn every_feeding_table_carries_its_triggers_in_a_migration() {
    let shipped: String = crate::persistence::PersistentEngine::migration_scripts().concat();
    for table in crate::persistence::tables::declared_tables() {
        let triggers = super::table_trigger_sql(table.name);
        assert!(
            shipped.contains(triggers.trim_end()),
            "{} feeds the change feed and no migration makes its triggers: end the \
             migration that makes it with `link_feed::table_trigger_sql`",
            table.name
        );
    }
}
