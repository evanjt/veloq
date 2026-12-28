//! Scenario: one library holds every kind of plan row at once: each entry
//! kind, a repeat, time off over New Year and time off still going, a lift and
//! an endurance workout, a saved workout and a saved plan, a step log, pairs
//! by the athlete, by a recording and by the source and one refused, links in
//! every state, a changed and a hidden received workout, received events of
//! every category with an unknown and an unreadable one, a departed event with
//! a pair, and every plan setting. The library is then restored, rebuilt and
//! upgraded.
//!
//! Expected behaviour: each case does to each plan table what the plan says,
//! and the walk names the first row that came back otherwise. A record
//! restored into an empty library places every entry, workout, saved plan,
//! change and pair as it was, brings an agreed link back unconfirmed with
//! nothing asked, leaves out a deletion owed and a link whose entry is gone,
//! carries no step log, event or watch row, and leaves the exchange off with
//! the reminder kept. A record restored over the library it came from changes
//! nothing. A rebuild salvages every row and leaves the exchange off.

use std::collections::BTreeMap;
use std::path::Path;

use rusqlite::Connection;
use rusqlite::types::ValueRef;
use serde_json::json;

use super::PersistentEngine;
use super::calendar::FfiPlanOwner;
use super::library_sources::{FfiSourceKind, FfiSourceScheme};
use super::plan_links::{Exchange, LinkState, PlanLink};
use super::plan_stand_ins::StandInChange;
use super::plan_step_logs::FfiLoggedStep;
use super::plan_templates::TemplateEntry;
use super::record_backup::RecordScope;
use super::settings_keys as keys;
use super::tables::declared_tables;
use super::week_plan::{
    TimeOffInside, WeekPlanChange, WeekPlanCommand, WeekPlanDraft, WeekPlanKind,
    WeekPlanPriority, apply,
};

const ACCOUNT: &str = "i-planner";
const DAY: i64 = 86_400;
/// 28 December 2026, 08:00 UTC: the Monday of the week that holds New Year.
const NOW: i64 = 1_798_416_000 + 8 * 3_600;
const PAST_WEEK: &str = "2026-12-21";
const WEEK: &str = "2026-12-28";
const NEXT_WEEK: &str = "2027-01-04";
const LAST_DAY: &str = "2027-01-10";
const WATCH: &str = "watch-1";

const STEPS: &str = r#"{"v":1,"items":[{"type":"repeat","count":4,"steps":[{"type":"step","kind":"work","length":{"by":"time","seconds":480.0}},{"type":"step","kind":"recover","length":{"by":"time","seconds":120.0}}]}]}"#;
const STEPS_CHANGED: &str = r#"{"v":1,"items":[{"type":"repeat","count":3,"steps":[{"type":"step","kind":"work","length":{"by":"time","seconds":600.0}},{"type":"step","kind":"recover","length":{"by":"time","seconds":180.0}}]}]}"#;

/// The link that names an entry no longer held.
const GONE_LINE: &str = "line-gone";

fn midnight(day: &str) -> i64 {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

fn event(id: u64, day: &str, fields: serde_json::Value) -> (String, i64, String) {
    let mut body = json!({"id": id, "start_date_local": format!("{day}T00:00:00")});
    for (key, value) in fields.as_object().unwrap() {
        body[key] = value.clone();
    }
    (id.to_string(), midnight(day), body.to_string())
}

/// Every category a calendar sends, one the build does not know, and a body
/// that does not parse.
fn received_events() -> Vec<(String, i64, String)> {
    let mut events = vec![
        event(
            8101,
            "2026-12-29",
            json!({"category": "WORKOUT", "type": "Ride", "name": "Threshold 4x8",
                   "start_date_local": "2026-12-29T18:00:00", "moving_time": 4200,
                   "icu_training_load": 78, "description": "4x8 at threshold"}),
        ),
        event(
            8102,
            "2026-12-31",
            json!({"category": "WORKOUT", "type": "Run", "name": "Tempo 40", "moving_time": 2400}),
        ),
        event(
            8103,
            "2027-01-02",
            json!({"category": "RACE_A", "type": "Run", "name": "City half"}),
        ),
        event(8104, "2026-12-30", json!({"category": "NOTE", "name": "Travel"})),
        event(
            8105,
            "2026-12-30",
            json!({"category": "HOLIDAY", "name": "Coast",
                   "end_date_local": "2027-01-02T00:00:00"}),
        ),
        event(8106, "2026-12-22", json!({"category": "SICK", "name": "Cold"})),
        event(8107, "2026-12-23", json!({"category": "INJURED", "name": "Calf"})),
        event(
            8108,
            WEEK,
            json!({"category": "TARGET", "name": "Week load", "load_target": 400}),
        ),
        event(8109, WEEK, json!({"category": "SEASON_START", "name": "Season"})),
        event(
            8110,
            WEEK,
            json!({"category": "PLAN", "name": "Base", "plan_name": "Base"}),
        ),
        event(8111, WEEK, json!({"category": "SET_EFTP", "name": "eFTP"})),
        event(8112, WEEK, json!({"category": "FITNESS_DAYS", "name": "Fitness"})),
        event(8113, WEEK, json!({"category": "MYSTERY", "name": "Unknown kind"})),
        event(
            8115,
            "2026-12-22",
            json!({"category": "WORKOUT", "type": "Ride", "name": "Endurance",
                   "paired_activity_id": "i-ride-past"}),
        ),
        event(
            8116,
            WEEK,
            json!({"category": "WORKOUT", "type": "Ride", "name": "Easy spin"}),
        ),
        event(
            8117,
            "2027-01-05",
            json!({"category": "RACE_C", "type": "Ride", "name": "Club crit"}),
        ),
    ];
    events.push(("8114".into(), midnight("2026-12-29"), "not json".into()));
    events
}

fn write(db: &Connection, command: WeekPlanCommand) -> WeekPlanChange {
    let shown = format!("{command:?}");
    apply(db, command, NOW).unwrap_or_else(|e| panic!("{shown}: {e:?}"))
}

fn add(db: &Connection, draft: WeekPlanDraft) -> String {
    write(db, WeekPlanCommand::Add { draft }).after.remove(0).id
}

fn draft(week: &str, day: Option<&str>, sport: &str, text: &str) -> WeekPlanDraft {
    WeekPlanDraft {
        week: week.into(),
        day: day.map(str::to_owned),
        sport: sport.into(),
        text: text.into(),
        ..WeekPlanDraft::default()
    }
}

/// The account the calendar names, adding the intervals.icu source when the
/// library holds none.
fn calendar_account(engine: &PersistentEngine) -> String {
    if let Some(held) = super::calendar_store::calendar_account(&engine.db).unwrap() {
        return held;
    }
    super::library_sources::add(
        &engine.db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::Oauth),
        Some(ACCOUNT),
        NOW,
    )
    .unwrap();
    super::calendar_store::calendar_account(&engine.db)
        .unwrap()
        .expect("the calendar names the account just added")
}

fn link(account: &str, subject: &str, state: LinkState) -> PlanLink {
    PlanLink {
        connector: "intervals".into(),
        account_ref: account.into(),
        subject: subject.into(),
        remote_id: None,
        external_id: None,
        made_here: false,
        state,
        agreed_local: None,
        agreed_remote: None,
        theirs: None,
        last_body: None,
        asked_at: None,
        reason: None,
        updated_at: NOW,
    }
}

/// Write every kind of plan row into `engine`, through the writes the app
/// makes wherever one exists.
fn seed(engine: &mut PersistentEngine) {
    let account = calendar_account(engine);
    engine
        .replace_calendar_events(
            midnight(PAST_WEEK),
            midnight(LAST_DAY) + DAY - 1,
            &received_events(),
        )
        .unwrap();
    // What an account change leaves on the event the earlier account sent.
    engine
        .db
        .execute(
            "UPDATE calendar_event_bodies SET account_ref = 'i-earlier', departed_at = ?1
             WHERE event_id = '8115'",
            [NOW - DAY],
        )
        .unwrap();
    let db = &engine.db;

    let ride = write(
        db,
        WeekPlanCommand::AddSteps {
            draft: WeekPlanDraft {
                starts_at: Some("06:00".into()),
                ..draft(WEEK, Some("2026-12-29"), "Ride", "Over-unders")
            },
            body: STEPS.into(),
        },
    )
    .after
    .remove(0)
    .id;
    // An entry whose workout the athlete changed after writing it.
    write(
        db,
        WeekPlanCommand::Steps {
            id: ride.clone(),
            body: STEPS_CHANGED.into(),
        },
    );
    let lift_saved = engine
        .save_strength_draft(
            None,
            "Upper B",
            vec![super::strength_sessions::SessionExercise {
                exercise_category: 28,
                exercise_name: Some(1),
                group_no: None,
                rest_secs: Some(90),
                sets: vec![super::strength_sessions::SessionSet {
                    reps: Some(8),
                    weight_kg: Some(60.0),
                    ..Default::default()
                }],
            }],
            vec![],
            NOW,
        )
        .unwrap()
        .id;
    let db = &engine.db;
    let lift = add(
        db,
        WeekPlanDraft {
            saved_workout_id: Some(lift_saved),
            ..draft(WEEK, Some("2026-12-29"), "WeightTraining", "")
        },
    );
    let race = add(
        db,
        WeekPlanDraft {
            kind: Some(WeekPlanKind::Race),
            priority: Some(WeekPlanPriority::B),
            goal_seconds: Some(5_400.0),
            ..draft(WEEK, Some("2027-01-02"), "Run", "City half")
        },
    );
    let note = add(
        db,
        WeekPlanDraft {
            kind: Some(WeekPlanKind::Note),
            ..draft(WEEK, Some("2026-12-30"), "", "Travel day")
        },
    );
    let week_note = add(
        db,
        WeekPlanDraft {
            kind: Some(WeekPlanKind::Note),
            ..draft(WEEK, None, "", "Easy week")
        },
    );
    let target = add(
        db,
        WeekPlanDraft {
            kind: Some(WeekPlanKind::Target),
            target_load: Some(420.0),
            ..draft(WEEK, None, "", "")
        },
    );
    let tempo = add(
        db,
        WeekPlanDraft {
            planned_metres: Some(10_000.0),
            note: Some("Flat route by the river".into()),
            only_in_veloq: Some(true),
            ..draft(WEEK, Some("2026-12-31"), "Run", "Tempo")
        },
    );
    // Time off over New Year, and time off still going.
    write(
        db,
        WeekPlanCommand::TimeOff {
            draft: WeekPlanDraft {
                kind: Some(WeekPlanKind::Away),
                end_day: Some("2027-01-02".into()),
                ..draft(WEEK, Some("2026-12-31"), "", "Coast")
            },
            inside: TimeOffInside::Leave,
        },
    );
    add(
        db,
        WeekPlanDraft {
            kind: Some(WeekPlanKind::Away),
            ..draft(NEXT_WEEK, Some("2027-01-08"), "", "Still away")
        },
    );
    write(
        db,
        WeekPlanCommand::Repeat {
            id: None,
            draft: WeekPlanDraft {
                planned_seconds: Some(2_700.0),
                ..draft(PAST_WEEK, Some("2026-12-22"), "Run", "Hill reps")
            },
            every: 1,
            days: vec![],
            weeks: 3,
        },
    );
    let past = add(db, draft(PAST_WEEK, Some("2026-12-23"), "Ride", "Recovery ride"));
    let same = add(db, draft(WEEK, Some(WEEK), "Ride", "Easy spin"));
    write(
        db,
        WeekPlanCommand::Same {
            line_id: same,
            event_id: "8116".into(),
        },
    );

    // A changed and a hidden received workout.
    write(
        db,
        WeekPlanCommand::StandIn {
            event_id: "8101".into(),
            change: StandInChange {
                name: Some("Threshold 3x10".into()),
                planned_seconds: Some(3_900.0),
                ..StandInChange::default()
            },
            restore: vec![],
        },
    );
    write(
        db,
        WeekPlanCommand::Hide {
            event_id: "8102".into(),
        },
    );

    // Pairs by a recording, by the athlete on their line and on a received
    // event, on the departed event, and one the athlete refused.
    write(
        db,
        WeekPlanCommand::Record {
            id: lift.clone(),
            activity_id: "i-lift-1".into(),
        },
    );
    for (activity, owner, entry) in [
        ("i-ride-1", FfiPlanOwner::Athlete, past.as_str()),
        ("i-ride-2", FfiPlanOwner::Source, "8101"),
        ("i-ride-past", FfiPlanOwner::Source, "8115"),
    ] {
        write(
            db,
            WeekPlanCommand::Assign {
                activity_id: activity.into(),
                owner,
                entry: entry.into(),
            },
        );
    }
    write(
        db,
        WeekPlanCommand::Part {
            activity_id: "i-ride-3".into(),
        },
    );

    assert!(
        super::plan_step_logs::store(
            db,
            "i-ride-1",
            &[
                FfiLoggedStep {
                    text: "Warm up".into(),
                    rest: false,
                    planned_seconds: Some(600.0),
                    planned_metres: None,
                    targets: vec![],
                    start_seconds: Some(0.0),
                    end_seconds: Some(602.0),
                },
                FfiLoggedStep {
                    text: "Easy".into(),
                    rest: true,
                    planned_seconds: Some(1_200.0),
                    planned_metres: None,
                    targets: vec![],
                    start_seconds: Some(602.0),
                    end_seconds: None,
                },
            ],
            NOW,
        )
        .unwrap(),
        "the step log was not kept"
    );
    super::plan_templates::write(
        db,
        None,
        "Base block",
        2,
        vec![TemplateEntry {
            week: 1,
            weekday: Some(1),
            span_days: 0,
            kind: WeekPlanKind::Session,
            sport: "Run".into(),
            text: "Easy 40".into(),
            follow: false,
            starts_at: None,
            planned_seconds: Some(2_400.0),
            planned_metres: None,
            note: String::new(),
            only_in_veloq: false,
            workout: None,
        }],
        NOW,
    )
    .unwrap();
    super::plan_workouts::save_steps_for_reuse(db, "Ride", "Over-unders", STEPS, NOW).unwrap();
    // A chosen place on a session: a route the library holds.
    db.execute(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
         VALUES ('route-river', 'rep-river', '[\"a\"]', 'Run')",
        [],
    )
    .unwrap();
    write(
        db,
        WeekPlanCommand::Place {
            owner: FfiPlanOwner::Athlete,
            entry: past.clone(),
            place: Some(super::plan_places::PlaceRef {
                kind: super::nearby_routes::NearbyKind::Route,
                id: "route-river".into(),
            }),
        },
    );

    // A link in every state the exchange writes, and one whose entry is gone.
    let links = [
        PlanLink {
            asked_at: Some(NOW),
            ..link(&account, &tempo, LinkState::Owed)
        },
        PlanLink {
            remote_id: Some("9201".into()),
            ..link(&account, &race, LinkState::Unconfirmed)
        },
        PlanLink {
            remote_id: Some("9202".into()),
            external_id: Some(super::plan_links::external_id_of(&ride)),
            made_here: true,
            agreed_local: Some(r#"{"name":"Over-unders"}"#.into()),
            agreed_remote: Some(r#"{"name":"Over-unders"}"#.into()),
            ..link(&account, &ride, LinkState::Linked)
        },
        PlanLink {
            remote_id: Some("9203".into()),
            theirs: Some("Upper body B, heavier".into()),
            ..link(&account, &lift, LinkState::KeptBoth)
        },
        PlanLink {
            remote_id: Some("9204".into()),
            ..link(&account, &note, LinkState::RemovedThere)
        },
        PlanLink {
            reason: Some("Not taken by intervals.icu".into()),
            ..link(&account, &target, LinkState::Refused)
        },
        PlanLink {
            remote_id: Some("8103".into()),
            last_body: Some(r#"{"id":8103,"category":"RACE_A"}"#.into()),
            ..link(
                &account,
                &super::plan_links::event_subject("8103"),
                LinkState::Removing,
            )
        },
        PlanLink {
            remote_id: Some("9205".into()),
            ..link(&account, &week_note, LinkState::Leaving)
        },
        PlanLink {
            remote_id: Some("9206".into()),
            ..link(&account, GONE_LINE, LinkState::Linked)
        },
    ];
    for planned in &links {
        super::plan_links::put(db, planned).unwrap();
    }

    for (key, value) in [
        (keys::PLAN_REMINDER, r#"{"on":true,"time":"06:30"}"#.to_owned()),
        (keys::PLAN_STEP_VIBRATE, "1".to_owned()),
        (keys::PLAN_ON_WATCH, "1".to_owned()),
        (watch_days_key().as_str(), "1,1".to_owned()),
    ] {
        engine.set_setting(key, &value).unwrap();
    }
    super::plan_links::set_exchange(
        &engine.db,
        Some(&Exchange {
            account,
            leaving: false,
        }),
    )
    .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO watch_plan_entries
                 (watch_id, entry_handle, made_revision, held_revision, held_at)
             VALUES (?1, ?2, 3, 3, ?3)",
            rusqlite::params![WATCH, super::watch_plan::line_handle(&ride), NOW],
        )
        .unwrap();
}

fn watch_days_key() -> String {
    format!("{}{WATCH}", keys::WATCH_DAYS_SETTINGS_PREFIX)
}

/// Every plan table the declaration names, received events and the watch's
/// rows included.
fn plan_tables() -> Vec<&'static str> {
    declared_tables()
        .iter()
        .map(|table| table.name)
        .filter(|name| {
            *name == "week_plan_lines"
                || *name == super::calendar_store::TABLE
                || name.starts_with("plan_")
                || name.starts_with("watch_plan_")
        })
        .collect()
}

/// The plan's settings, as a table of their own for the walk.
fn plan_setting_keys() -> Vec<String> {
    vec![
        keys::PLAN_REMINDER.to_owned(),
        keys::PLAN_STEP_VIBRATE.to_owned(),
        keys::PLAN_ON_WATCH.to_owned(),
        watch_days_key(),
        super::plan_links::EXCHANGE_KEY.to_owned(),
        super::calendar_store::COVERAGE_KEY.to_owned(),
    ]
}

const SETTINGS: &str = "settings";

fn assert_every_plan_table_seeded(db: &Connection, library: &str) {
    for table in plan_tables() {
        let held: i64 = db
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .unwrap();
        assert!(
            held > 0,
            "{library}: the seed writes no row of {table}, so no case proves it"
        );
    }
    for key in plan_setting_keys() {
        assert!(
            super::settings::setting_from(db, &key).unwrap().is_some(),
            "{library}: the seed sets no {key}"
        );
    }
}

// ---------------------------------------------------------------------------
// The walk
// ---------------------------------------------------------------------------

/// A table's rows by primary key, each as column and value.
type Rows = BTreeMap<String, BTreeMap<String, String>>;

fn canonical(value: ValueRef<'_>) -> String {
    match value {
        ValueRef::Null => "NULL".to_owned(),
        ValueRef::Integer(i) => format!("int {i}"),
        ValueRef::Real(f) => format!("real {:016x} ({f})", f.to_bits()),
        ValueRef::Text(t) => text(&String::from_utf8_lossy(t)),
        ValueRef::Blob(b) => format!("blob {}", b.len()),
    }
}

fn text(value: &str) -> String {
    format!("text {value:?}")
}

fn rows(db: &Connection, table: &str) -> Rows {
    if table == SETTINGS {
        return plan_setting_keys()
            .into_iter()
            .filter_map(|key| {
                let value = super::settings::setting_from(db, &key).unwrap()?;
                Some((key, BTreeMap::from([("value".to_owned(), text(&value))])))
            })
            .collect();
    }
    let columns: Vec<(String, i64)> = db
        .prepare(&format!("SELECT name, pk FROM pragma_table_info('{table}')"))
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let mut keys: Vec<(i64, usize)> = columns
        .iter()
        .enumerate()
        .filter(|(_, (_, pk))| *pk > 0)
        .map(|(at, (_, pk))| (*pk, at))
        .collect();
    keys.sort_unstable();
    let mut statement = db.prepare(&format!("SELECT * FROM {table}")).unwrap();
    let mut found = statement.query([]).unwrap();
    let mut out = Rows::new();
    while let Some(row) = found.next().unwrap() {
        let values: Vec<String> = (0..columns.len())
            .map(|at| canonical(row.get_ref(at).unwrap()))
            .collect();
        let key = keys
            .iter()
            .map(|(_, at)| values[*at].clone())
            .collect::<Vec<_>>()
            .join(" | ");
        out.insert(
            key,
            columns
                .iter()
                .map(|(name, _)| name.clone())
                .zip(values)
                .collect(),
        );
    }
    out
}

/// The first row of `table` that came back other than wanted: missing, with a
/// column changed, or extra. Only the columns `want` holds are compared.
fn first_difference(table: &str, want: &Rows, got: &Rows) -> Option<String> {
    for (key, row) in want {
        let Some(back) = got.get(key) else {
            return Some(format!("{table}: lost {key}, which held {row:?}"));
        };
        for (column, value) in row {
            let came = back.get(column).map_or("(no column)", String::as_str);
            if came != value {
                return Some(format!("{table}.{column} at {key}: {value} came back {came}"));
            }
        }
    }
    got.keys()
        .find(|key| !want.contains_key(*key))
        .map(|key| format!("{table}: gained {key}, which holds {:?}", got[key]))
}

/// Every plan table and the plan's settings, as `db` holds them now.
type Snapshot = BTreeMap<&'static str, Rows>;

fn snapshot(db: &Connection) -> Snapshot {
    let mut tables = plan_tables();
    tables.push(SETTINGS);
    tables.into_iter().map(|table| (table, rows(db, table))).collect()
}

/// Walk every plan table and the plan's settings: what was held `before`, put
/// through `expected`, against what `after` holds. Fails naming the case and
/// the first row that differs.
fn walk(case: &str, before: Snapshot, after: &Connection, expected: &dyn Fn(&str, Rows) -> Rows) {
    for (table, held) in before {
        let want = expected(table, held);
        if let Some(found) = first_difference(table, &want, &rows(after, table)) {
            panic!("{case}: {found}");
        }
    }
}

/// The columns a restore writes as its own order or time, never compared.
fn without_rewrites(table: &str, mut rows: Rows) -> Rows {
    for (rewritten, column, _) in super::record_backup::RESTORE_REWRITES {
        if *rewritten == table {
            for row in rows.values_mut() {
                row.remove(*column);
            }
        }
    }
    rows
}

/// What a record backup to a file, a folder or iCloud brings back into an
/// empty library, by the plan's table of cases.
fn restored_record(table: &str, rows: Rows) -> Rows {
    let rows = without_rewrites(table, rows);
    match table {
        "plan_links" => rows
            .into_iter()
            .filter(|(_, row)| {
                let state = &row["state"];
                *state != text("removing")
                    && *state != text("leaving")
                    && row["subject"] != text(GONE_LINE)
            })
            .map(|(key, mut row)| {
                if row["state"] == text("linked") || row["state"] == text("kept_both") {
                    row.insert("state".into(), text("unconfirmed"));
                }
                row.insert("asked_at".into(), "NULL".into());
                row.insert("last_body".into(), "NULL".into());
                (key, row)
            })
            .collect(),
        // Activity data and this handset's watch are in no metadata record.
        "plan_step_logs" | "calendar_event_bodies" | "watch_plan_entries" => Rows::new(),
        SETTINGS => rows
            .into_iter()
            .filter(|(key, _)| {
                [keys::PLAN_REMINDER, keys::PLAN_STEP_VIBRATE, keys::PLAN_ON_WATCH]
                    .contains(&key.as_str())
            })
            .collect(),
        _ => rows,
    }
}

/// What a rebuild of a damaged file carries: every row as it was, and of the
/// settings only the athlete's choices.
fn rebuilt(table: &str, rows: Rows) -> Rows {
    match table {
        SETTINGS => rows
            .into_iter()
            .filter(|(key, _)| {
                [keys::PLAN_REMINDER, keys::PLAN_STEP_VIBRATE, keys::PLAN_ON_WATCH]
                    .contains(&key.as_str())
            })
            .collect(),
        _ => rows,
    }
}

fn record_json(db: &Connection) -> String {
    serde_json::to_string(
        &super::record_backup::collect_record_payload_for(db, RecordScope::Automatic).unwrap(),
    )
    .unwrap()
}

/// Restore `source`'s metadata record into an empty library and walk it.
fn restore_into_empty(library: &str, source: &PersistentEngine) {
    let json = record_json(&source.db);
    let mut fresh = PersistentEngine::in_memory().unwrap();
    fresh.restore_record_json(&json).unwrap();
    walk(
        &format!("{library}, restored into an empty library"),
        snapshot(&source.db),
        &fresh.db,
        &restored_record,
    );
    assert_eq!(
        super::plan_links::on_for(&fresh.db).unwrap(),
        None,
        "{library}: the restored library sends with no turn of the switch"
    );
}

// ---------------------------------------------------------------------------
// The cases
// ---------------------------------------------------------------------------

/// Scenario: the seeded library's metadata record, as a file, a folder or
/// iCloud holds it, restored into an empty library.
/// Expected behaviour: every entry, workout, saved plan, change and pair comes
/// back as it was. An agreed link comes back unconfirmed with nothing asked.
/// A deletion owed and a link whose entry is gone stay behind. No step log,
/// event or watch row comes. The exchange is off and the reminder kept.
#[test]
fn a_metadata_record_restored_into_an_empty_library_places_every_plan_row() {
    let mut source = PersistentEngine::in_memory().unwrap();
    seed(&mut source);
    assert_every_plan_table_seeded(&source.db, "a fresh library");
    restore_into_empty("a fresh library", &source);
}

/// Scenario: the seeded library restores its own record over itself.
/// Expected behaviour: the row held wins everywhere, so no plan row and no
/// plan setting changes.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_record_restored_over_the_library_it_came_from_changes_no_plan_row() {
    let mut library = PersistentEngine::in_memory().unwrap();
    seed(&mut library);
    let before = snapshot(&library.db);
    let json = record_json(&library.db);
    library.restore_record_json(&json).unwrap();
    walk(
        "a record restored over its own library",
        before,
        &library.db,
        &|_, rows| rows,
    );
}

/// Scenario: the seeded library's file is damaged and rebuilt into a new one.
/// Expected behaviour: every plan row is salvaged as it was, received events
/// with their account and departure. The athlete's plan settings stay and the
/// exchange and the calendar's coverage do not.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rebuild_of_the_library_file_salvages_every_plan_row() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::tempdir().unwrap();
    let damaged = dir.path().join("damaged.db");
    let mut source = PersistentEngine::new(damaged.to_str().unwrap()).unwrap();
    seed(&mut source);
    let before = snapshot(&source.db);
    source
        .db
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
        .unwrap();
    drop(source);

    let rebuilt_path = dir.path().join("rebuilt.db");
    let target = PersistentEngine::new(rebuilt_path.to_str().unwrap()).unwrap();
    target.salvage_ledger_from(damaged.to_str().unwrap());
    walk("a rebuild", before, &target.db, &rebuilt);
}

/// Scenario: each shipped release's library and a fresh one, opened by this
/// build, seeded with every kind of plan row, then backed up and restored
/// into an empty library.
/// Expected behaviour: every plan table holds the seed after the upgrade, and
/// the restore does to each what it does on a fresh library.
#[test]
fn every_upgraded_release_holds_the_seed_and_restores_it_into_an_empty_library() {
    let _serial = crate::test_globals::serial_global_state();
    for (release, dump) in [
        (
            "0.3.x",
            include_str!("../../../tests/fixtures/v12_demo.sql"),
        ),
        (
            "0.4.0",
            include_str!("../../../tests/fixtures/v79_library.sql"),
        ),
        (
            "0.4.1",
            include_str!("../../../tests/fixtures/v81_library.sql"),
        ),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("released.db");
        Connection::open(&path)
            .unwrap()
            .execute_batch(dump)
            .unwrap_or_else(|e| panic!("{release}: the fixture does not load: {e}"));
        let mut upgraded = open_upgraded(&path, release);
        seed(&mut upgraded);
        assert_every_plan_table_seeded(&upgraded.db, release);
        restore_into_empty(release, &upgraded);
    }
}

fn open_upgraded(path: &Path, release: &str) -> PersistentEngine {
    PersistentEngine::new(path.to_str().unwrap())
        .unwrap_or_else(|e| panic!("{release}: the upgrade does not open: {e}"))
}

// ---------------------------------------------------------------------------
// The 0.5.0 development library
// ---------------------------------------------------------------------------

/// What a 0.5.0 development library held before a line had a kind: a line on
/// a day, one on no day, one the athlete accepted the steps of, one an
/// activity was recorded from, one naming a saved lift it still holds and one
/// naming a lift already deleted.
const DEVELOPMENT_ROWS: &str = r#"
    INSERT INTO week_plan_lines
        (id, week_start, day, sport, text, saved_workout_id, copied_from_activity_id,
         recorded_activity_id, position, created_at, updated_at, follow)
    VALUES
        ('dev-day', '2026-12-21', '2026-12-22', 'Run', 'Easy by the river',
         NULL, NULL, NULL, 0, 5, 5, 0),
        ('dev-any', '2026-12-21', NULL, 'Ride', 'Coffee ride',
         NULL, NULL, NULL, 1, 6, 6, 0),
        ('dev-followed', '2026-12-21', '2026-12-23', 'Run', '4x8min hard, 2min easy',
         NULL, NULL, NULL, 2, 7, 7, 1),
        ('dev-recorded', '2026-12-21', '2026-12-24', 'Ride', 'Hill repeats',
         NULL, 'i500', 'i501', 3, 8, 9, 0),
        ('dev-saved', '2026-12-21', '2026-12-25', 'WeightTraining', '',
         'saved-upper-b', NULL, NULL, 4, 10, 10, 0),
        ('dev-lift-gone', '2026-12-21', '2026-12-26', 'WeightTraining', '',
         'saved-gone', NULL, NULL, 5, 11, 11, 0);
    INSERT INTO strength_sessions (id, kind, name, created_at)
        VALUES ('saved-upper-b', 'saved', 'Upper B', 3);
    INSERT INTO strength_session_exercises
        (session_id, position, exercise_category, exercise_name, rest_secs)
        VALUES ('saved-upper-b', 0, 28, 1, 90);
    INSERT INTO strength_session_sets
        (session_id, exercise_position, set_index, reps, weight_kg, planned_reps,
         planned_weight_kg)
        VALUES ('saved-upper-b', 0, 0, 8, 60.0, 8, 60.0),
               ('saved-upper-b', 0, 1, 8, 60.0, 8, 60.0);
"#;

/// Write at `path` a library as a 0.5.0 development build left it, from the
/// migrations it ran, holding [`DEVELOPMENT_ROWS`].
fn development_library(path: &Path) {
    let kinds = include_str!("../../migrations/m20261225_161036_week_plan_entry_kinds.sql");
    let before = PersistentEngine::migration_scripts()
        .iter()
        .position(|script| *script == kinds)
        .expect("the migration that gives a line its kind is listed");
    let old = crate::persistence::schema::old_library::create_at_schema(path, before);
    old.execute_batch(DEVELOPMENT_ROWS)
        .expect("the development library takes its rows");
}

fn count(db: &Connection, sql: &str) -> i64 {
    db.query_row(sql, [], |row| row.get(0)).unwrap()
}

/// Scenario: a 0.5.0 development library from before a line had a kind,
/// opened by this build, seeded with every kind of plan row, then backed up
/// and restored into an empty library.
/// Expected behaviour: every development line is kept, its recorded activity
/// moved into a pair and its saved lift copied, every plan table holds the
/// seed beside them, and the restore does to each what it does on a fresh
/// library.
#[test]
fn a_development_library_keeps_its_lines_holds_the_seed_and_restores_it_into_an_empty_library() {
    let _serial = crate::test_globals::serial_global_state();
    let release = "a 0.5.0 development library";
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("development.db");
    development_library(&path);
    let mut upgraded = open_upgraded(&path, release);

    let db = &upgraded.db;
    assert_eq!(
        count(db, "SELECT COUNT(*) FROM week_plan_lines WHERE id LIKE 'dev-%'"),
        6,
        "{release}: a line was lost"
    );
    assert_eq!(
        count(
            db,
            "SELECT COUNT(*) FROM plan_pairs
             WHERE activity_id = 'i501' AND owner = 'athlete' AND entry = 'dev-recorded'"
        ),
        1,
        "{release}: the recorded activity is not the line's pair"
    );
    assert_eq!(
        count(
            db,
            "SELECT COUNT(*) FROM week_plan_lines l
             JOIN plan_workouts w ON w.id = l.workout_id
             WHERE l.id = 'dev-saved' AND w.from_workout_id = 'saved-upper-b'"
        ),
        1,
        "{release}: the line naming a saved lift owns no copy of it"
    );

    seed(&mut upgraded);
    assert_every_plan_table_seeded(&upgraded.db, release);
    restore_into_empty(release, &upgraded);
}

// ---------------------------------------------------------------------------
// The cases left
// ---------------------------------------------------------------------------

/// What a backup with activity data brings back into an empty library: the
/// record's rows, and the step logs and received events the activity object
/// carries. A received event takes the payload's account, which the account
/// case proves, so its account is not compared here.
fn restored_with_activity_data(table: &str, rows: Rows) -> Rows {
    match table {
        "plan_step_logs" => without_rewrites(table, rows),
        "calendar_event_bodies" => without_rewrites(table, rows)
            .into_iter()
            .map(|(key, mut row)| {
                row.remove("account_ref");
                (key, row)
            })
            .collect(),
        _ => restored_record(table, rows),
    }
}

/// Scenario: the seeded library is backed up with its activity data, the
/// record and the activity object, and both are restored into an empty
/// library.
/// Expected behaviour: the record's rows come back as they do alone, and every
/// step log and received event comes back with them. The exchange is off.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_backup_with_activity_data_restores_step_logs_and_received_events_too() {
    let mut source = PersistentEngine::in_memory().unwrap();
    seed(&mut source);
    let record = record_json(&source.db);
    let activity = super::record_backup::collect_activity_payload(&source.db).unwrap();

    let mut fresh = PersistentEngine::in_memory().unwrap();
    fresh.restore_record_json(&record).unwrap();
    fresh.restore_activity_payload(activity).unwrap();
    walk(
        "a backup with activity data, restored into an empty library",
        snapshot(&source.db),
        &fresh.db,
        &restored_with_activity_data,
    );
    assert_eq!(
        super::plan_links::on_for(&fresh.db).unwrap(),
        None,
        "the restored library sends with no turn of the switch"
    );
}

/// The plan's rows while the account that sent the received events does not
/// hold the source: each event of the account departs at `departed`, and the
/// calendar's coverage is gone. With `None`, the account is back and every
/// event is as it was. The account an event is filed under is the switch's
/// own business and not compared.
fn under_another_account(table: &str, rows: Rows, departed: Option<i64>) -> Rows {
    match table {
        "calendar_event_bodies" => rows
            .into_iter()
            .map(|(key, mut row)| {
                row.remove("account_ref");
                if let Some(at) = departed
                    && row["departed_at"] == "NULL"
                {
                    row.insert("departed_at".into(), format!("int {at}"));
                }
                (key, row)
            })
            .collect(),
        SETTINGS => rows
            .into_iter()
            .filter(|(key, _)| key != super::calendar_store::COVERAGE_KEY)
            .collect(),
        _ => rows,
    }
}

/// Scenario: another intervals.icu account takes the seeded library's source,
/// and later the first account takes it back.
/// Expected behaviour: every entry, stand-in, pair, link and step log stays.
/// The first account's events depart and the exchange reads off, and the
/// coverage is cleared. When the account returns its events are drawn again,
/// and the one that departed earlier stays departed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn another_account_taking_the_source_keeps_every_plan_row_and_gives_the_events_back() {
    let mut library = PersistentEngine::in_memory().unwrap();
    seed(&mut library);
    let before = snapshot(&library.db);
    let switched = NOW + DAY;
    super::library_sources::add(
        &library.db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::Oauth),
        Some("i-other"),
        switched,
    )
    .unwrap();
    walk(
        "another account takes the source",
        before.clone(),
        &library.db,
        &|table, rows| under_another_account(table, rows, Some(switched)),
    );
    assert_eq!(
        super::plan_links::on_for(&library.db).unwrap(),
        None,
        "the exchange reads on under another account"
    );

    super::library_sources::add(
        &library.db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::Oauth),
        Some(ACCOUNT),
        switched + DAY,
    )
    .unwrap();
    walk(
        "the first account takes the source back",
        before,
        &library.db,
        &|table, rows| under_another_account(table, rows, None),
    );
}

/// Scenario: the intervals.icu source of the seeded library is removed on New
/// Year's Day, as removing the source and signing out both remove it.
/// Expected behaviour: no plan row and no plan setting changes. A received
/// workout before the removal is still drawn, and a received race after it is
/// not.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn removing_the_source_keeps_every_plan_row_and_draws_the_days_before_it() {
    let mut library = PersistentEngine::in_memory().unwrap();
    seed(&mut library);
    let before = snapshot(&library.db);
    super::library_sources::remove_source(
        &library.db,
        FfiSourceKind::Intervals,
        midnight("2027-01-01"),
    )
    .unwrap();
    walk("the source removed", before, &library.db, &|_, rows| rows);

    let drawn: Vec<f64> = super::calendar::pooled::planned_events(
        &library.db,
        midnight(PAST_WEEK),
        midnight(LAST_DAY) + DAY - 1,
    )
    .unwrap()
    .into_iter()
    .filter_map(|planned| planned.id)
    .collect();
    assert!(
        drawn.contains(&8101.0),
        "a received workout before the removal is not drawn: {drawn:?}"
    );
    assert!(
        !drawn.contains(&8117.0),
        "a received race after the removal is drawn: {drawn:?}"
    );
}

/// Scenario: the seeded library is deleted, and in a second library the
/// athlete tries the demo over it, which deletes the library and marks it a
/// demo.
/// Expected behaviour: no plan row and no plan setting is left. In the demo,
/// an entry written afterwards is put on no watch and the exchange is off.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn deleting_the_library_or_trying_the_demo_over_it_leaves_no_plan_row() {
    let _serial = crate::test_globals::serial_global_state();
    for demo in [false, true] {
        let case = if demo {
            "Try Demo over a real library"
        } else {
            "delete library"
        };
        let mut library = PersistentEngine::in_memory().unwrap();
        seed(&mut library);
        let before = snapshot(&library.db);
        library.clear().unwrap();
        if demo {
            library
                .set_setting(super::settings_keys::DEMO_LIBRARY, "1")
                .unwrap();
        }
        walk(case, before, &library.db, &|_, _| Rows::new());
        if demo {
            add(&library.db, draft(WEEK, Some(WEEK), "Ride", "Demo spin"));
            assert!(
                super::watch_plan::gather(&library.db, WEEK)
                    .unwrap()
                    .is_empty(),
                "{case}: a demo entry is put on a watch"
            );
            assert_eq!(
                super::plan_links::on_for(&library.db).unwrap(),
                None,
                "{case}: the demo sends"
            );
        }
    }
}

/// Scenario: a backup from a later 0.5.x build carries the seeded record and
/// rows of a table this build does not know, and is restored into an empty
/// library.
/// Expected behaviour: every plan row this build knows is placed as from its
/// own record, and the rows it does not know are counted for the athlete.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_backup_from_a_newer_build_places_what_this_build_knows_and_counts_the_rest() {
    let mut source = PersistentEngine::in_memory().unwrap();
    seed(&mut source);
    let mut payload: serde_json::Value = serde_json::from_str(&record_json(&source.db)).unwrap();
    let entries = payload["entries"].as_array_mut().unwrap();
    for id in ["routine-1", "routine-2", "routine-3"] {
        entries.push(json!({"table": "planning_routines", "values": {"id": id, "name": "Base"}}));
    }

    let mut fresh = PersistentEngine::in_memory().unwrap();
    let result = fresh.restore_record_json(&payload.to_string()).unwrap();
    assert_eq!(
        result.unknown_rows, 3,
        "the rows of the newer build are not counted"
    );
    walk(
        "a backup from a newer build, restored into an empty library",
        snapshot(&source.db),
        &fresh.db,
        &restored_record,
    );
}

// ---------------------------------------------------------------------------
// No request after a restore
// ---------------------------------------------------------------------------

fn on<R>(f: impl FnOnce(&mut PersistentEngine) -> R) -> R {
    crate::persistence::with_persistent_engine(f).expect("the library is open")
}

/// Grant calendar writing, as the app stores the athlete's grant, so only the
/// switch can keep a pass from asking.
fn grant_calendar_writing(engine: &PersistentEngine) {
    engine
        .db
        .execute(
            "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?1, ?2, 0)",
            rusqlite::params![
                "veloq-upload-permission",
                json!({"grantedScopes": "ACTIVITY:WRITE,CALENDAR:WRITE"}).to_string()
            ],
        )
        .unwrap();
}

/// Scenario: a library signed in to the account, calendar writing granted,
/// takes the seeded record, then the seeded activity object, then the record
/// again over itself. After each, every kind of exchange pass runs against a
/// server that answers anything.
/// Expected behaviour: no pass starts and the server has had no request. With
/// the switch then turned on, the same pass asks, so the silence was the
/// restore's.
#[test]
fn no_restore_of_the_plan_sends_a_request() {
    use crate::net::sync::plan_exchange::{Cause, Ended, pass};
    let _serial = crate::test_globals::serial_global_state();
    let mut source = PersistentEngine::in_memory().unwrap();
    seed(&mut source);
    let record = record_json(&source.db);
    let activity = super::record_backup::collect_activity_payload(&source.db).unwrap();

    let server = httpmock::MockServer::start();
    let anything = server.mock(|when, then| {
        when.any_request();
        then.status(500);
    });
    let governor = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    let transport = crate::net::transport::Transport::with_governor(
        server.base_url(),
        crate::net::governor::AuthMethod::ApiKey("k"),
        governor,
    )
    .unwrap();
    let session = crate::net::intervals::IntervalsSession::new(transport, ACCOUNT);
    let exchange = |cause| {
        crate::runtime::block_on(pass(crate::persistence::engine_install(), &session, cause)).0
    };

    let _library = crate::test_globals::init_global_engine("plan-proof-restored.db");
    on(|engine| {
        engine.sign_in_for_test(ACCOUNT).unwrap();
        grant_calendar_writing(engine);
    });
    let restores: [(&str, &dyn Fn(&mut PersistentEngine)); 3] = [
        ("the record, into an empty library", &|engine: &mut PersistentEngine| {
            engine.restore_record_json(&record).unwrap();
        }),
        ("the activity object", &|engine: &mut PersistentEngine| {
            engine.restore_activity_payload(activity.clone()).unwrap();
        }),
        ("the record, over the library it made", &|engine: &mut PersistentEngine| {
            engine.restore_record_json(&record).unwrap();
        }),
    ];
    for (case, restore) in restores {
        on(|engine| restore(engine));
        for cause in [Cause::Sync, Cause::Change, Cause::SendNow] {
            assert_eq!(exchange(cause), Ended::NotRun, "{case}, {cause:?}");
        }
        assert_eq!(anything.calls(), 0, "{case}: the server was asked");
    }

    on(|engine| {
        grant_calendar_writing(engine);
        super::plan_links::set_exchange(
            &engine.db,
            Some(&Exchange {
                account: ACCOUNT.to_owned(),
                leaving: false,
            }),
        )
        .unwrap();
    });
    exchange(Cause::SendNow);
    assert!(
        anything.calls() > 0,
        "a pass with the switch on asks nothing, so the silence above proves nothing"
    );
}

// ---------------------------------------------------------------------------
// The byte budget and a long history
// ---------------------------------------------------------------------------

/// Write `count` received events before the seeded weeks, five a day, as an
/// account with years of calendar holds them.
fn history(engine: &mut PersistentEngine, count: u64) {
    let days = count.div_ceil(5) as i64;
    let first = midnight(PAST_WEEK) - days * DAY;
    let events: Vec<(String, i64, String)> = (0..count)
        .map(|i| {
            let day = chrono::DateTime::from_timestamp(first + (i / 5) as i64 * DAY, 0)
                .unwrap()
                .format("%Y-%m-%d")
                .to_string();
            let category = ["WORKOUT", "NOTE", "RACE_C", "WORKOUT", "TARGET"][(i % 5) as usize];
            event(
                100_000 + i,
                &day,
                json!({"category": category, "type": "Ride", "name": format!("Past {i}"),
                       "moving_time": 3_600}),
            )
        })
        .collect();
    engine
        .replace_calendar_events(first, midnight(PAST_WEEK) - 1, &events)
        .unwrap();
}

/// Scenario: the seeded library beside ten thousand received events has its
/// plan filled to within a few hundred bytes of the 24 MB budget. Its record is
/// written and opened in an empty library, then opened again over a library
/// whose own plan already fills the budget.
/// Expected behaviour: the record is written under the restore's limit and
/// opens with every plan row. One more note is then refused in plain words,
/// and the restore over a full plan is not refused: it places as much as the
/// restore into an empty library did.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_plan_at_its_byte_budget_backs_up_and_restores_and_refuses_one_more_note() {
    use super::plan_workouts::{PLAN_BYTE_BUDGET, bytes_used};
    let mut source = PersistentEngine::in_memory().unwrap();
    seed(&mut source);
    history(&mut source, 10_000);
    let wrapper = r#"{"v":99,"pad":""}"#.len() as u64 + "Filler".len() as u64;
    let room = PLAN_BYTE_BUDGET - bytes_used(&source.db).unwrap() - 200 - wrapper;
    let filler = json!({"v": 99, "pad": "x".repeat(room as usize)}).to_string();
    source
        .db
        .execute(
            "INSERT INTO plan_workouts (id, shape, sport, name, body, created_at, updated_at)
             VALUES ('workout-filler', 'steps', 'Ride', 'Filler', ?1, ?2, ?2)",
            rusqlite::params![filler, NOW],
        )
        .unwrap();
    let used = bytes_used(&source.db).unwrap();
    assert!(
        used <= PLAN_BYTE_BUDGET && used + 1_000 > PLAN_BYTE_BUDGET,
        "the plan holds {used} bytes, not its budget of {PLAN_BYTE_BUDGET}"
    );

    let record = record_json(&source.db);
    assert!(
        (record.len() as u64) < super::record_backup::RECORD_JSON_LIMIT,
        "a full plan writes a record of {} bytes, past what a restore reads",
        record.len()
    );
    let mut reopened = PersistentEngine::in_memory().unwrap();
    let placed = reopened.restore_record_json(&record).unwrap();
    walk(
        "a plan at its budget, restored into an empty library",
        snapshot(&source.db),
        &reopened.db,
        &restored_record,
    );

    let refused = apply(
        &reopened.db,
        WeekPlanCommand::Add {
            draft: WeekPlanDraft {
                note: Some("n".repeat(1_500)),
                ..draft(WEEK, Some(WEEK), "Run", "One more")
            },
        },
        NOW,
    )
    .expect_err("a plan past its budget takes one more note");
    assert_eq!(refused, super::week_plan::WeekPlanRefusal::PlanFull);
    assert!(
        refused.to_string().starts_with("The plan is full."),
        "the refusal is not in plain words: {refused}"
    );

    let mut full = PersistentEngine::in_memory().unwrap();
    full.db
        .execute(
            "INSERT INTO plan_workouts (id, shape, sport, name, body, created_at, updated_at)
             VALUES ('workout-held', 'steps', 'Ride', 'Held', ?1, ?2, ?2)",
            rusqlite::params![
                json!({"v": 99, "pad": "y".repeat(PLAN_BYTE_BUDGET as usize)}).to_string(),
                NOW
            ],
        )
        .unwrap();
    let over = full
        .restore_record_json(&record)
        .expect("a restore past the budget is refused");
    assert_eq!(
        (over.placed, over.unplaced),
        (placed.placed, placed.unplaced),
        "a restore over a full plan places less than one into an empty library"
    );
    assert!(bytes_used(&full.db).unwrap() > PLAN_BYTE_BUDGET);
}

/// Steps SQLite's virtual machine takes to run `read` on `db`.
fn vm_steps(db: &mut Connection, read: impl FnOnce(&Connection)) -> usize {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};
    let steps = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&steps);
    db.progress_handler(
        1,
        Some(move || {
            counted.fetch_add(1, Ordering::Relaxed);
            false
        }),
    )
    .unwrap();
    read(db);
    db.progress_handler(1, None::<fn() -> bool>).unwrap();
    steps.load(Ordering::Relaxed)
}

/// What a week read and a weeks list cost and answered, against the seeded
/// library beside `history` received events in the years before it.
fn plan_reads(history_events: u64) -> (usize, usize, Vec<usize>, usize) {
    let mut library = PersistentEngine::in_memory().unwrap();
    seed(&mut library);
    history(&mut library, history_events);
    let db = &mut library.db;
    let mut entries = Vec::new();
    let week = vm_steps(db, |db| {
        entries = super::week_plan::plan_week(db, WEEK, WEEK)
            .unwrap()
            .days
            .iter()
            .map(|day| day.entries.len())
            .collect();
    });
    let mut rows = 0;
    let weeks = vm_steps(db, |db| {
        rows = super::week_plan::plan_weeks(db, PAST_WEEK, 4, WEEK)
            .unwrap()
            .rows
            .len();
    });
    (week, weeks, entries, rows)
}

/// Scenario: the seeded weeks are read, as a week and as a list of four
/// weeks, beside a hundred received events in the years before, then beside
/// ten thousand.
/// Expected behaviour: both answer the same entries and rows, and each read
/// takes the same steps however long the history is.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn ten_thousand_received_events_cost_a_week_and_the_weeks_list_no_more_than_a_hundred() {
    let (week_short, weeks_short, entries_short, rows_short) = plan_reads(100);
    let (week_long, weeks_long, entries_long, rows_long) = plan_reads(10_000);
    assert_eq!(entries_long, entries_short, "the week answers other entries");
    assert_eq!(rows_long, rows_short, "the weeks list answers other rows");
    assert_eq!(
        week_long, week_short,
        "a week read stepped {week_long} beside 10,000 events and {week_short} beside 100"
    );
    assert_eq!(
        weeks_long, weeks_short,
        "the weeks list stepped {weeks_long} beside 10,000 events and {weeks_short} beside 100"
    );
}
