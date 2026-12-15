//! Scenario: rides held by sources under accounts, some of which are later
//! removed, switched to another account or stop serving a ride.
//!
//! Expected behaviour: one id from two accounts is two holders, and a holder
//! is connected only while its source is enabled under its account and it has
//! not left.

use super::{
    FILE, Holder, INTERVALS, PHONE, account_for, depart, garmin_id_of, holders_of, holds,
    link_intervals, named_upstream, record, refills_whole_ride,
};
use crate::persistence::PersistentEngine;
use crate::persistence::library_sources::{self, FfiSourceKind};
use rusqlite::Connection;

fn holder_rows(db: &Connection) -> i64 {
    db.query_row("SELECT count(*) FROM ride_sources", [], |row| row.get(0))
        .unwrap()
}

fn connected(db: &Connection, activity_id: &str) -> Vec<(String, String, bool)> {
    holders_of(db, activity_id)
        .unwrap()
        .into_iter()
        .map(|h| (h.kind, h.account_ref, h.connected))
        .collect()
}

fn view_connected(db: &Connection, kind: &str, account_ref: &str, upstream_ref: &str) -> i64 {
    db.query_row(
        "SELECT connected FROM ride_holders
         WHERE kind = ?1 AND account_ref = ?2 AND upstream_ref = ?3",
        [kind, account_ref, upstream_ref],
        |row| row.get(0),
    )
    .unwrap()
}

#[test]
fn one_id_from_two_accounts_is_two_holders() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;

    record(db, "ride-a", INTERVALS, "a1", "i5", 1).unwrap();
    record(db, "ride-b", INTERVALS, "a2", "i5", 2).unwrap();

    assert_eq!(holder_rows(db), 2);
    assert!(holds(db, INTERVALS, "a1", "i5").unwrap());
    assert!(holds(db, INTERVALS, "a2", "i5").unwrap());
    assert!(!holds(db, INTERVALS, "a3", "i5").unwrap());

    record(db, "ride-c", INTERVALS, "a1", "i5", 3).unwrap();
    assert_eq!(holder_rows(db), 2, "a held source keeps the row it named");
    assert_eq!(holders_of(db, "ride-c").unwrap(), Vec::<Holder>::new());
}

#[test]
fn a_holder_is_connected_only_under_its_own_enabled_account() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;
    library_sources::add(db, FfiSourceKind::Intervals, None, Some("a1"), 10).unwrap();
    record(db, "ride-a", INTERVALS, "a1", "i5", 1).unwrap();
    record(db, "ride-b", INTERVALS, "a2", "i6", 1).unwrap();
    record(db, "ride-c", INTERVALS, "", "i7", 1).unwrap();

    assert_eq!(view_connected(db, INTERVALS, "a1", "i5"), 1);
    assert_eq!(
        view_connected(db, INTERVALS, "a2", "i6"),
        0,
        "another account's holder"
    );
    assert_eq!(
        view_connected(db, INTERVALS, "", "i7"),
        1,
        "a holder with no account"
    );
    assert_eq!(
        connected(db, "ride-a"),
        vec![(INTERVALS.to_string(), "a1".to_string(), true)]
    );

    library_sources::remove(db, FfiSourceKind::Intervals, 20).unwrap();
    assert_eq!(view_connected(db, INTERVALS, "a1", "i5"), 0);
    assert_eq!(view_connected(db, INTERVALS, "", "i7"), 0);
    assert_eq!(
        connected(db, "ride-a"),
        vec![(INTERVALS.to_string(), "a1".to_string(), false)]
    );
}

#[test]
fn a_holder_of_a_source_the_library_never_had_is_not_connected() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;
    record(db, "ride-a", "garmin", "", "4242", 1).unwrap();

    assert_eq!(view_connected(db, "garmin", "", "4242"), 0);
}

#[test]
fn a_departed_holder_is_not_connected_and_keeps_its_first_stamp() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;
    library_sources::add(db, FfiSourceKind::Intervals, None, Some("a1"), 10).unwrap();
    record(db, "ride-a", INTERVALS, "a1", "i5", 1).unwrap();

    assert!(depart(db, INTERVALS, "a1", "i5", 100).unwrap());
    assert!(!depart(db, INTERVALS, "a1", "i5", 200).unwrap());
    let holders = holders_of(db, "ride-a").unwrap();
    assert_eq!(holders.len(), 1, "a departed holder keeps its row");
    assert_eq!(holders[0].gone_at, Some(100));
    assert!(!holders[0].connected);
    assert_eq!(view_connected(db, INTERVALS, "a1", "i5"), 0);
    assert!(
        holds(db, INTERVALS, "a1", "i5").unwrap(),
        "the ride is still known by the id"
    );

    record(db, "ride-a", INTERVALS, "a1", "i5", 300).unwrap();
    let holders = holders_of(db, "ride-a").unwrap();
    assert_eq!(holders[0].gone_at, None, "the source holds it again");
    assert!(holders[0].connected);
}

#[test]
fn departing_a_holder_the_library_lacks_stamps_nothing() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;
    record(db, "ride-a", INTERVALS, "a1", "i5", 1).unwrap();

    assert!(!depart(db, INTERVALS, "a2", "i5", 100).unwrap());
    assert_eq!(holders_of(db, "ride-a").unwrap()[0].gone_at, None);
}

#[test]
fn each_holder_reads_the_source_of_its_own_kind() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;
    library_sources::add(db, FfiSourceKind::HealthConnect, None, None, 10).unwrap();
    library_sources::add(db, FfiSourceKind::AppleHealth, None, None, 10).unwrap();
    record(db, "ride-a", "health-connect", "", "hc-1", 1).unwrap();
    record(db, "ride-a", "apple-health", "", "ah-1", 1).unwrap();
    record(db, "ride-a", FILE, "", "c0ffee", 1).unwrap();

    let words: Vec<(String, String)> = db
        .prepare("SELECT kind, source_kind FROM ride_holders ORDER BY kind")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        words,
        vec![
            ("apple-health".to_string(), "apple_health".to_string()),
            ("file".to_string(), "files".to_string()),
            ("health-connect".to_string(), "health_connect".to_string()),
        ]
    );
    assert_eq!(view_connected(db, "health-connect", "", "hc-1"), 1);
    assert_eq!(view_connected(db, "apple-health", "", "ah-1"), 1);
    assert_eq!(
        view_connected(db, FILE, "", "c0ffee"),
        1,
        "the file holder connected the files source as it was written"
    );

    library_sources::remove(db, FfiSourceKind::Files, 20).unwrap();
    assert_eq!(view_connected(db, FILE, "", "c0ffee"), 0);
}

#[test]
fn a_holder_takes_the_account_its_source_names() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;
    assert_eq!(account_for(db, INTERVALS).unwrap(), "");

    library_sources::add(db, FfiSourceKind::Intervals, None, Some("a1"), 10).unwrap();
    library_sources::add(db, FfiSourceKind::Garmin, None, Some("g9"), 10).unwrap();
    library_sources::add(db, FfiSourceKind::Phone, None, None, 10).unwrap();

    assert_eq!(account_for(db, INTERVALS).unwrap(), "a1");
    assert_eq!(account_for(db, "garmin").unwrap(), "g9");
    assert_eq!(account_for(db, FILE).unwrap(), "");
    assert_eq!(account_for(db, PHONE).unwrap(), "");
    assert_eq!(account_for(db, "health-connect").unwrap(), "");

    library_sources::remove(db, FfiSourceKind::Intervals, 20).unwrap();
    assert_eq!(
        account_for(db, INTERVALS).unwrap(),
        "a1",
        "a removed source still names its account"
    );
}

#[test]
fn a_synced_link_is_held_under_the_intervals_account() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;
    library_sources::add(db, FfiSourceKind::Intervals, None, Some("a1"), 10).unwrap();
    db.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES ('local-up', 'Ride', 0, 0, 0, 0)",
        [],
    )
    .unwrap();
    assert!(link_intervals(db, "local-up", "i601", 20).unwrap());

    assert_eq!(
        connected(db, "local-up")
            .into_iter()
            .filter(|(kind, _, _)| kind == INTERVALS)
            .collect::<Vec<_>>(),
        vec![(INTERVALS.to_string(), "a1".to_string(), true)]
    );
}

#[test]
fn only_intervals_refills_a_whole_ride() {
    assert!(refills_whole_ride(INTERVALS));
    for kind in ["garmin", FILE, PHONE, "health-connect", "apple-health"] {
        assert!(!refills_whole_ride(kind), "{kind}");
    }
}

/// Scenario: a Garmin original linked into a file's row, a Garmin ride whose
/// Garmin holder has left, and a ride no Garmin source holds.
///
/// Expected behaviour: the Garmin id is the live Garmin holder's, whatever key
/// the row carries, so the linked original names its id. A departed holder and
/// a ride with none name no id.
#[test]
fn the_garmin_id_is_the_live_garmin_holders_whatever_the_key() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;
    record(db, "src-file-ab12", "garmin", "", "555", 1).unwrap();
    record(db, "src-garmin-666", "garmin", "", "666", 1).unwrap();
    depart(db, "garmin", "", "666", 100).unwrap();
    record(db, "local-ride", FILE, "", "c0ffee", 1).unwrap();

    assert_eq!(garmin_id_of(db, "src-file-ab12"), Some(555));
    assert_eq!(garmin_id_of(db, "src-garmin-666"), None);
    assert_eq!(garmin_id_of(db, "local-ride"), None);
}

/// One ride with a track, a metrics row and a section lap awaiting its
/// stream, so each queue that asks upstream for a stream or a body can list it.
fn seed_asked_ride(db: &Connection, id: &str) {
    db.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
         VALUES (?1, 'Ride', 0, 0, 0, 0, 1)",
        [id],
    )
    .unwrap();
    db.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
         VALUES (?1, X'00', 0, 0)",
        [id],
    )
    .unwrap();
    db.execute(
        "INSERT INTO activity_metrics (activity_id, name, date, distance,
            moving_time, elapsed_time, elevation_gain, sport_type)
         VALUES (?1, ?1, 1, 3000.0, 600, 600, 10.0, 'Ride')",
        [id],
    )
    .unwrap();
}

fn queues_naming(engine: &PersistentEngine, id: &str) -> Vec<&'static str> {
    let db = &engine.db;
    let mut out = Vec::new();
    if engine
        .activities_missing_interval_bodies()
        .unwrap()
        .iter()
        .any(|k| k == id)
    {
        out.push("interval bodies");
    }
    if crate::net::elevation_backfill::pooled_elevation_owed_ids(db)
        .unwrap()
        .contains(id)
    {
        out.push("elevation");
    }
    out
}

/// Scenario: a ride kept after intervals.icu stopped serving it, and a ride
/// whose intervals.icu source was removed.
///
/// Expected behaviour: no queue asks upstream for either, the id upstream is
/// answered only by a connected holder, and the ride comes back when the
/// source is added again.
#[test]
fn a_ride_is_asked_for_only_through_a_connected_intervals_holder() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;
    library_sources::add(db, FfiSourceKind::Intervals, None, Some("a1"), 10).unwrap();
    for id in ["local-5", "local-6", "local-up"] {
        seed_asked_ride(db, id);
    }
    record(db, "local-5", INTERVALS, "a1", "i5", 1).unwrap();
    record(db, "local-6", INTERVALS, "a1", "i6", 1).unwrap();
    record(db, "local-up", INTERVALS, "a1", "i903", 1).unwrap();

    assert_eq!(named_upstream(db, "local-up").as_deref(), Some("i903"));
    assert_eq!(queues_naming(&engine, "local-up").len(), 2);
    assert_eq!(queues_naming(&engine, "local-5").len(), 2);

    depart(db, INTERVALS, "a1", "i5", 5).unwrap();
    assert_eq!(named_upstream(db, "local-5"), None);
    assert_eq!(queues_naming(&engine, "local-5"), Vec::<&str>::new());
    assert_eq!(
        queues_naming(&engine, "local-5"),
        Vec::<&str>::new(),
        "second read"
    );
    assert_eq!(
        crate::persistence::activities::pooled::stored_intervals_id(db, "local-5"),
        None
    );

    library_sources::remove(db, FfiSourceKind::Intervals, 20).unwrap();
    assert_eq!(named_upstream(db, "local-6"), None);
    assert_eq!(queues_naming(&engine, "local-6"), Vec::<&str>::new());

    library_sources::add(db, FfiSourceKind::Intervals, None, Some("a1"), 30).unwrap();
    assert_eq!(named_upstream(db, "local-6").as_deref(), Some("i6"));
    assert_eq!(queues_naming(&engine, "local-6").len(), 2);
}
