//! Scenario: received calendar events are stored, restored, read and refilled
//! through the store that owns their table.
//!
//! Expected behaviour: a calendar stored twice moves no change mark, a
//! restored activity object answers its events by the typed columns, a row an
//! older reader filled is filled again, an event hidden from the athlete or
//! absent is offered nowhere, each read uses its index, and an event's first
//! day is never after its last.

use super::{
    OFFERED_SPAN_SQL, OFFERED_WEEK_SQL, OFFERED_WORKOUTS_FROM_SQL, READER_VERSION, event_days,
    refill_stale,
};
use crate::persistence::PersistentEngine;
use crate::persistence::calendar::pooled::planned_events;
use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme, add};
use rusqlite::Connection;
use serde_json::json;

/// 2 January 2026, 00:00, as the store keys a local day.
const DAY: i64 = 1_767_312_000;
const ONE_DAY: i64 = 86_400;

fn library() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    add(
        &engine.db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::Oauth),
        Some("i40001"),
        1,
    )
    .expect("source");
    engine
}

fn iso_day(seconds: i64) -> String {
    chrono::DateTime::from_timestamp(seconds, 0)
        .expect("day")
        .format("%Y-%m-%d")
        .to_string()
}

fn workout(id: i64, day: i64, name: &str) -> serde_json::Value {
    json!({
        "id": id, "name": name, "category": "WORKOUT", "type": "Ride",
        "start_date_local": format!("{}T00:00:00", iso_day(day)),
        "moving_time": 3600, "icu_training_load": 55,
    })
}

fn rows(events: &[serde_json::Value], day: i64) -> Vec<(String, i64, String)> {
    events
        .iter()
        .map(|event| (event["id"].to_string(), day, event.to_string()))
        .collect()
}

fn store(engine: &mut PersistentEngine, day: i64, events: &[serde_json::Value]) {
    engine
        .replace_calendar_events(day, day + ONE_DAY - 1, &rows(events, day))
        .expect("store");
}

/// Read the change feed, so the next write takes a revision of its own.
fn settle(db: &Connection) {
    let (epoch, revision): (String, i64) = db
        .query_row("SELECT epoch, revision FROM link_clock", [], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .expect("clock");
    crate::persistence::link::feed::changes_since(db, &epoch, revision).expect("settle");
}

fn calendar_marks(db: &Connection) -> Vec<(String, i64)> {
    let mut stmt = db
        .prepare("SELECT item, revision FROM link_marks WHERE domain = 'calendar' ORDER BY item")
        .expect("marks");
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .expect("marks")
        .collect::<Result<_, _>>()
        .expect("marks")
}

fn names_in(db: &Connection, first: i64, last: i64) -> Vec<String> {
    planned_events(db, first, last)
        .expect("planned")
        .into_iter()
        .map(|event| event.name)
        .collect()
}

#[test]
fn storing_one_calendar_twice_moves_no_change_mark() {
    let mut engine = library();
    // A linked browser opens the change feed.
    crate::persistence::linked_devices::add(&engine.db, "Desk", "fp-desk", None, 1)
        .expect("link");
    let events = [
        workout(7001, DAY, "Hill repeats"),
        workout(7002, DAY, "Spin"),
    ];
    store(&mut engine, DAY, &events);
    settle(&engine.db);
    let first = calendar_marks(&engine.db);
    assert!(!first.is_empty(), "the first store marks the calendar");

    store(&mut engine, DAY, &events);
    settle(&engine.db);
    assert_eq!(calendar_marks(&engine.db), first);

    let changed = [
        workout(7001, DAY, "Hill repeats"),
        workout(7002, DAY, "Long spin"),
    ];
    store(&mut engine, DAY, &changed);
    let moved: Vec<String> = calendar_marks(&engine.db)
        .into_iter()
        .filter(|mark| !first.contains(mark))
        .map(|(item, _)| item)
        .collect();
    assert_eq!(
        moved,
        ["", "7002"],
        "only the changed event and the domain move"
    );
}

/// An activity object written before the typed columns carries the four the
/// table had then.
#[test]
fn an_activity_object_with_the_old_columns_restores_offline_and_answers_its_week() {
    use crate::persistence::seal::table_rows::{Cell, TableRows};
    let past = DAY - 30 * ONE_DAY;
    let event = workout(7101, past, "Tempo by the lake");
    let payload = crate::persistence::record_backup::RecordPayload {
        version: crate::persistence::record_backup::RECORD_VERSION,
        athlete_id: Some("i40001".into()),
        entries: Vec::new(),
        upstream_ids: Default::default(),
        merged_rides: Default::default(),
        rides: Default::default(),
        written_at: None,
        left_out: Vec::new(),
        library_rows: vec![TableRows {
            name: "calendar_event_bodies".into(),
            columns: ["event_id", "date", "raw", "updated_at"]
                .map(String::from)
                .to_vec(),
            rows: vec![vec![
                Some(Cell::Text("7101".into())),
                Some(Cell::Integer(past)),
                Some(Cell::Text(event.to_string())),
                Some(Cell::Integer(past)),
            ]],
        }],
        shown_sections: None,
        backup_scopes: Vec::new(),
        device_name: None,
        install_id: None,
    };
    let mut engine = library();

    engine.restore_activity_payload(payload).expect("restore");

    assert_eq!(
        names_in(&engine.db, past - 3 * ONE_DAY, past + 3 * ONE_DAY),
        ["Tempo by the lake"]
    );
    let (version, account): (i64, Option<String>) = engine
        .db
        .query_row(
            "SELECT reader_version, account_ref FROM calendar_event_bodies WHERE event_id = '7101'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("row");
    assert_eq!(version, READER_VERSION);
    assert_eq!(account.as_deref(), Some("i40001"));
}

#[test]
fn a_row_filled_by_an_older_reader_is_filled_again_from_an_equal_body() {
    let mut engine = library();
    store(&mut engine, DAY, &[workout(7201, DAY, "Over-unders")]);
    // What an older reader left: another name, and its own version.
    engine
        .db
        .execute(
            "UPDATE calendar_event_bodies SET name = 'stale', reader_version = 1",
            [],
        )
        .expect("age the row");

    let filled = refill_stale(&engine.db, 2, 50).expect("refill");

    assert_eq!(filled, 1);
    let (name, version): (String, i64) = engine
        .db
        .query_row(
            "SELECT name, reader_version FROM calendar_event_bodies",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("row");
    assert_eq!((name.as_str(), version), ("Over-unders", 2));
    assert_eq!(refill_stale(&engine.db, 2, 50).expect("refill"), 0);
}

#[test]
fn a_store_of_an_equal_body_fills_a_row_an_older_reader_left() {
    let mut engine = library();
    let events = [workout(7202, DAY, "Sweet spot")];
    store(&mut engine, DAY, &events);
    engine
        .db
        .execute(
            "UPDATE calendar_event_bodies SET name = NULL, reader_version = 0",
            [],
        )
        .expect("age the row");

    store(&mut engine, DAY, &events);

    let (name, version): (String, i64) = engine
        .db
        .query_row(
            "SELECT name, reader_version FROM calendar_event_bodies",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("row");
    assert_eq!((name.as_str(), version), ("Sweet spot", READER_VERSION));
}

#[test]
fn an_event_hidden_from_the_athlete_or_absent_is_in_no_total_and_not_planned() {
    let mut engine = library();
    let today = DAY;
    let mut hidden = workout(7302, today + ONE_DAY, "Coach's eyes only");
    hidden["hide_from_athlete"] = json!(true);
    store(
        &mut engine,
        today + ONE_DAY,
        &[
            workout(7301, today + ONE_DAY, "Easy spin"),
            hidden,
            workout(7303, today + ONE_DAY, "Dropped from the list"),
        ],
    );
    engine
        .db
        .execute(
            "UPDATE calendar_event_bodies SET absent_since = ?1 WHERE event_id = '7303'",
            [today],
        )
        .expect("mark absent");

    assert_eq!(
        names_in(&engine.db, today, today + 7 * ONE_DAY),
        ["Easy spin"]
    );
    let screen =
        crate::persistence::screens::account_screen_at(&engine.db, &[], today).expect("screen");
    let intervals = screen
        .providers
        .iter()
        .find(|provider| provider.kind == FfiSourceKind::Intervals)
        .expect("intervals");
    assert_eq!(intervals.removal.hidden_planned, 1);
}

#[test]
fn each_offered_read_uses_its_index() {
    let mut engine = library();
    store(&mut engine, DAY, &[workout(7401, DAY, "Threshold")]);
    for (sql, indexes) in [
        (
            OFFERED_WEEK_SQL,
            &[
                "idx_calendar_event_bodies_week",
                "idx_calendar_event_bodies_span",
            ][..],
        ),
        (OFFERED_SPAN_SQL, &["idx_calendar_event_bodies_week"][..]),
        (
            OFFERED_WORKOUTS_FROM_SQL,
            &["idx_calendar_event_bodies_week"][..],
        ),
    ] {
        let mut stmt = engine
            .db
            .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
            .expect("plan");
        let names = stmt.parameter_count();
        let blanks: Vec<Option<String>> = vec![None; names];
        let plan: Vec<String> = stmt
            .query_map(rusqlite::params_from_iter(blanks), |row| row.get(3))
            .expect("plan")
            .collect::<Result<_, _>>()
            .expect("plan");
        for index in indexes {
            assert!(
                plan.iter().any(|step| step.contains(index)),
                "{sql}\nplans {plan:?} without {index}"
            );
        }
    }
}

/// A small seeded generator, so every run walks the same cases.
struct SplitMix(u64);

impl SplitMix {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    fn below(&mut self, n: u64) -> i64 {
        (self.next() % n) as i64
    }
}

fn stamp(rng: &mut SplitMix, around: chrono::NaiveDate) -> String {
    let day = around + chrono::Duration::days(rng.below(9) - 4);
    // Midnight often, since it is where the days turn exclusive.
    let (hour, minute, second) = match rng.below(3) {
        0 => (0, 0, 0),
        _ => (rng.below(24), rng.below(60), rng.below(60)),
    };
    format!("{day}T{hour:02}:{minute:02}:{second:02}")
}

#[test]
fn an_events_first_day_is_never_after_its_last() {
    let mut rng = SplitMix(0x5eed_ca1e);
    let base = chrono::NaiveDate::from_ymd_opt(2026, 3, 28).expect("day");
    for _ in 0..5_000 {
        let start = stamp(&mut rng, base);
        let end = match rng.below(4) {
            0 => None,
            _ => Some(stamp(&mut rng, base)),
        };
        let days = event_days(Some(&start), end.as_deref()).expect("a dated start reads");
        assert!(
            days.first_day <= days.last_day,
            "{start} to {end:?} read as {days:?}"
        );
        assert_eq!(days.first_day, start[..10], "{start} to {end:?}");
    }
}

/// A start, an end, and the first day, last day and start time read from them.
type DateCase<'a> = (&'a str, Option<&'a str>, &'a str, &'a str, Option<&'a str>);

#[test]
fn event_days_follow_the_date_table() {
    let cases: [DateCase; 7] = [
        (
            "2026-03-02T00:00:00",
            None,
            "2026-03-02",
            "2026-03-02",
            None,
        ),
        (
            "2026-03-02T06:30:00",
            None,
            "2026-03-02",
            "2026-03-02",
            Some("06:30"),
        ),
        (
            "2026-03-02T00:00:00",
            Some("2026-03-02T00:00:00"),
            "2026-03-02",
            "2026-03-02",
            None,
        ),
        (
            "2026-03-02T09:00:00",
            Some("2026-03-01T00:00:00"),
            "2026-03-02",
            "2026-03-02",
            Some("09:00"),
        ),
        (
            "2026-03-02T00:00:00",
            Some("2026-03-09T00:00:00"),
            "2026-03-02",
            "2026-03-08",
            None,
        ),
        (
            "2026-03-02T00:00:00",
            Some("2026-03-04T18:00:00"),
            "2026-03-02",
            "2026-03-04",
            None,
        ),
        (
            "2026-03-02T18:00:00",
            Some("2026-03-03T00:00:00"),
            "2026-03-02",
            "2026-03-02",
            Some("18:00"),
        ),
    ];
    for (start, end, first, last, starts_at) in cases {
        let days = event_days(Some(start), end).expect("reads");
        assert_eq!(
            (
                days.first_day.as_str(),
                days.last_day.as_str(),
                days.starts_at.as_deref()
            ),
            (first, last, starts_at),
            "{start} to {end:?}"
        );
    }
    assert!(event_days(None, None).is_none());
    assert!(event_days(Some("soon"), None).is_none());
}
