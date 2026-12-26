//! Scenario: an athlete keeps a short list for the week, a line on a day or on
//! no day, beside whatever plan a source supplies. They fill a week from the
//! one before, move a line a day on, and the library carries the list through
//! a backup, a sync of the source's calendar and an upload that changes an
//! activity's key.
//!
//! Expected behaviour: the one planned-events reader answers the athlete's
//! lines beside the source's events, each naming whose it is, a line never
//! with a numeric id; the source's calendar coming and going never touches a
//! line; a move past Sunday lands in the next week.

use serde_json::json;

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::calendar::pooled::{planned_events, stored_span};
use crate::persistence::library_sources::{self, FfiSourceKind};
use crate::persistence::plan_stand_ins::StandInChange;
use crate::persistence::week_plan::{StartableGroup, startable_entries};
use crate::strength::live_edit::{PlanStep, StartFrom};
use crate::types::ActivityMetrics;

/// Midnight of a day in the timebase the calendar and the metrics keep.
fn midnight(day: &str) -> i64 {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

/// The week of Monday 5 January 2026.
const MONDAY: &str = "2026-01-05";
const TUESDAY: &str = "2026-01-06";
const SUNDAY: &str = "2026-01-11";
const NEXT_MONDAY: &str = "2026-01-12";
const LAST_MONDAY: &str = "2025-12-29";

fn week_window() -> (i64, i64) {
    (midnight(MONDAY), midnight(SUNDAY) + 86_399)
}

fn draft(day: Option<&str>, sport: &str, text: &str) -> WeekPlanDraft {
    WeekPlanDraft {
        week: day.unwrap_or(MONDAY).to_owned(),
        day: day.map(str::to_owned),
        sport: sport.to_owned(),
        text: text.to_owned(),
        ..WeekPlanDraft::default()
    }
}

fn followed(day: &str, sport: &str, text: &str, follow: Option<bool>) -> WeekPlanDraft {
    WeekPlanDraft {
        follow,
        ..draft(Some(day), sport, text)
    }
}

fn add(engine: &PersistentEngine, draft: WeekPlanDraft) -> WeekPlanLine {
    let change = apply(&engine.db, WeekPlanCommand::Add { draft }, 100).unwrap();
    assert!(change.before.is_empty());
    change.after.into_iter().next().unwrap()
}

fn moved(engine: &PersistentEngine, id: &str, days: i32, with_later: bool) -> WeekPlanChange {
    apply(
        &engine.db,
        WeekPlanCommand::Move {
            id: id.to_owned(),
            days,
            with_later,
        },
        200,
    )
    .unwrap()
}

fn source_event(id: u64, day: &str, name: &str) -> (String, i64, String) {
    let body = json!({
        "id": id, "name": name, "category": "WORKOUT", "type": "Ride",
        "start_date_local": format!("{day}T00:00:00"), "moving_time": 3600,
        "icu_training_load": 50
    });
    (id.to_string(), midnight(day), body.to_string())
}

fn ride(id: &str, day: &str, sport: &str, name: &str) -> ActivityMetrics {
    ActivityMetrics {
        activity_id: id.into(),
        name: name.into(),
        date: midnight(day) + 8 * 3600,
        distance: 20_000.0,
        moving_time: 3_600,
        elapsed_time: 3_700,
        elevation_gain: 100.0,
        avg_hr: None,
        avg_power: None,
        sport_type: sport.into(),
        training_load: Some(40.0),
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    }
}

fn line_ids(lines: &[WeekPlanLine]) -> Vec<&str> {
    lines.iter().map(|line| line.id.as_str()).collect()
}

#[test]
fn a_line_is_answered_in_a_library_whose_calendar_source_is_removed() {
    let engine = PersistentEngine::in_memory().unwrap();
    library_sources::add(&engine.db, FfiSourceKind::Intervals, None, Some("i1"), 1).unwrap();
    library_sources::remove(&engine.db, FfiSourceKind::Intervals, 2).unwrap();
    let line = add(&engine, draft(Some(TUESDAY), "Run", "  Easy run, 40 min "));

    let (oldest, newest) = week_window();
    let events = planned_events(&engine.db, oldest, newest).unwrap();

    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event.owner, FfiPlanOwner::Athlete);
    assert_eq!(event.id, None, "a line never carries a numeric id");
    assert_eq!(event.key, line.id);
    assert_eq!(event.day, TUESDAY);
    assert_eq!(event.sport, "Run");
    assert_eq!(event.name, "Easy run, 40 min");
    assert_eq!(event.line.as_ref(), Some(&line));
    assert_eq!(event.paired_activity_id, None);
    assert_eq!(line.week, MONDAY);
}

#[test]
fn replacing_the_source_calendar_over_the_same_days_leaves_the_lines() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let (oldest, newest) = week_window();
    engine
        .replace_calendar_events(
            oldest,
            newest,
            &[source_event(7001, TUESDAY, "Threshold 4 x 8")],
        )
        .unwrap();
    let tuesday = add(&engine, draft(Some(TUESDAY), "WeightTraining", "Upper B"));
    let undated = add(&engine, draft(None, "Run", "Long run"));

    engine
        .replace_calendar_events(
            oldest,
            newest,
            &[source_event(7002, SUNDAY, "Recovery spin")],
        )
        .unwrap();

    let events = planned_events(&engine.db, oldest, newest).unwrap();
    let owned: Vec<(FfiPlanOwner, &str, Option<f64>)> = events
        .iter()
        .map(|event| (event.owner, event.key.as_str(), event.id))
        .collect();
    assert_eq!(
        owned,
        vec![
            (FfiPlanOwner::Athlete, tuesday.id.as_str(), None),
            (FfiPlanOwner::Source, "7002", Some(7002.0)),
        ]
    );
    assert_eq!(
        line_ids(&list_week(&engine.db, MONDAY).unwrap()),
        [undated.id.as_str(), tuesday.id.as_str()],
        "undated first, then by day"
    );
}

#[test]
fn a_backup_holding_lines_restores_them_and_an_older_one_restores_none() {
    let engine = PersistentEngine::in_memory().unwrap();
    let tuesday = add(&engine, draft(Some(TUESDAY), "Run", "Hills"));
    let undated = add(&engine, draft(None, "Ride", "Coffee ride"));
    let payload = crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
    assert_eq!(
        payload
            .entries
            .iter()
            .filter(|row| row.table == "week_plan_lines")
            .count(),
        2
    );
    let json = serde_json::to_string(&payload).unwrap();

    let mut fresh = PersistentEngine::in_memory().unwrap();
    let result = fresh.restore_record_json(&json).unwrap();
    assert_eq!(result.unplaced, 0);
    assert_eq!(
        list_week(&fresh.db, MONDAY).unwrap(),
        vec![undated.clone(), tuesday.clone()]
    );
    fresh.restore_record_json(&json).unwrap();
    assert_eq!(
        list_week(&fresh.db, MONDAY).unwrap().len(),
        2,
        "a second restore adds nothing"
    );

    let mut older = payload;
    older.entries.retain(|row| row.table != "week_plan_lines");
    let mut before_the_table = PersistentEngine::in_memory().unwrap();
    let result = before_the_table
        .restore_record_json(&serde_json::to_string(&older).unwrap())
        .unwrap();
    assert_eq!(result.unplaced, 0);
    assert!(list_week(&before_the_table.db, MONDAY).unwrap().is_empty());
}

/// A backup of every line the library holds, as a restore reads it.
fn backup_json(engine: &PersistentEngine) -> String {
    let payload = crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
    serde_json::to_string(&payload).unwrap()
}

#[test]
fn a_restore_keeps_every_line_the_backup_holds() {
    let backed = PersistentEngine::in_memory().unwrap();
    add(&backed, draft(Some(TUESDAY), "Run", "Easy run"));
    add(&backed, draft(Some(TUESDAY), "Run", "Easy run"));
    let mut fresh = PersistentEngine::in_memory().unwrap();
    let result = fresh.restore_record_json(&backup_json(&backed)).unwrap();
    assert_eq!(result.unplaced, 0);
    assert_eq!(
        list_week(&fresh.db, MONDAY).unwrap().len(),
        2,
        "two equal lines on one day are both the backup's"
    );

    let mut target = PersistentEngine::in_memory().unwrap();
    for i in 0..20 {
        add(&target, draft(None, "Run", &format!("held {i}")));
    }
    let past_cap = PersistentEngine::in_memory().unwrap();
    for i in 0..20 {
        add(&past_cap, draft(None, "Ride", &format!("backed {i}")));
    }
    let result = target.restore_record_json(&backup_json(&past_cap)).unwrap();
    assert_eq!(result.unplaced, 0);
    assert_eq!(
        list_week(&target.db, MONDAY).unwrap().len(),
        40,
        "placing a restore is never refused for a full week"
    );
}

#[test]
fn a_restored_session_follows_the_held_line_its_copy_merges_into() {
    let source = PersistentEngine::in_memory().unwrap();
    let copy = add(
        &source,
        draft(Some(TUESDAY), "WeightTraining", "Goblet squat 16kg 3x10"),
    );
    source
        .start_live_strength_session(
            &StartFrom::Plan {
                lines: vec![PlanStep::with_text("Goblet squat 16kg 3x10")],
                paired_event_id: None,
                line_id: Some(copy.id.clone()),
            },
            1_000,
        )
        .unwrap();

    let mut target = PersistentEngine::in_memory().unwrap();
    let held = add(
        &target,
        draft(Some(TUESDAY), "WeightTraining", "Goblet squat 16kg 3x10"),
    );
    target.restore_record_json(&backup_json(&source)).unwrap();

    let linked: Option<String> = target
        .db
        .query_row("SELECT line_id FROM strength_sessions", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(linked.as_deref(), Some(held.id.as_str()));
}

#[test]
fn a_line_the_rules_refuse_is_counted_as_not_restored_and_never_waits() {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, draft(Some(TUESDAY), "Run", "Easy"));
    let mut payload =
        crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
    for row in payload
        .entries
        .iter_mut()
        .filter(|row| row.table == "week_plan_lines")
    {
        row.values.insert("sport".into(), json!(" "));
    }
    let mut fresh = PersistentEngine::in_memory().unwrap();
    let result = fresh
        .restore_record_json(&serde_json::to_string(&payload).unwrap())
        .unwrap();
    assert_eq!(result.not_restored, 1);
    assert_eq!(result.unplaced, 0);
    assert!(list_week(&fresh.db, MONDAY).unwrap().is_empty());
}

#[test]
fn a_line_outside_the_rules_is_refused_with_the_list_as_it_was() {
    let engine = PersistentEngine::in_memory().unwrap();
    let refused =
        |draft: WeekPlanDraft| apply(&engine.db, WeekPlanCommand::Add { draft }, 1).is_err();
    assert!(
        refused(draft(Some(TUESDAY), "Run", "   ")),
        "neither text nor a workout"
    );
    assert!(refused(draft(Some(TUESDAY), " ", "Easy")), "no sport");
    assert!(refused(draft(
        Some(TUESDAY),
        "Run",
        &"x".repeat(MAX_TEXT_CHARS + 1)
    )));
    assert!(
        refused(WeekPlanDraft {
            week: NEXT_MONDAY.into(),
            ..draft(Some(TUESDAY), "Run", "Easy")
        }),
        "a day outside its week"
    );
    assert!(refused(draft(Some("2026-13-01"), "Run", "Easy")));
    assert!(refused(WeekPlanDraft {
        saved_workout_id: Some("no-such-workout".into()),
        ..draft(Some(TUESDAY), "WeightTraining", "")
    }));
    add(
        &engine,
        draft(Some(TUESDAY), "Run", &"é".repeat(MAX_TEXT_CHARS)),
    );
    for i in 1..MAX_LINES_PER_WEEK {
        add(&engine, draft(None, "Run", &format!("line {i}")));
    }
    assert!(refused(draft(None, "Run", "one too many")));
    assert_eq!(
        list_week(&engine.db, MONDAY).unwrap().len(),
        MAX_LINES_PER_WEEK
    );
}

#[test]
fn an_edit_a_remove_and_their_undo_put_the_line_back_as_it_was() {
    let engine = PersistentEngine::in_memory().unwrap();
    let line = add(&engine, draft(Some(TUESDAY), "Run", "Easy"));

    let edited = apply(
        &engine.db,
        WeekPlanCommand::Edit {
            id: line.id.clone(),
            draft: draft(None, "Ride", "Long ride"),
            clear: Vec::new(),
        },
        300,
    )
    .unwrap();
    assert_eq!(edited.before, vec![line.clone()]);
    assert_eq!(edited.after[0].day, None);
    assert_eq!(edited.after[0].text, "Long ride");
    assert_eq!(edited.after[0].updated_at, 300.0);

    let removed = apply(
        &engine.db,
        WeekPlanCommand::Remove {
            id: line.id.clone(),
        },
        400,
    )
    .unwrap();
    assert!(removed.after.is_empty());
    assert!(list_week(&engine.db, MONDAY).unwrap().is_empty());

    apply(
        &engine.db,
        WeekPlanCommand::Restore {
            lines: edited.before,
        },
        500,
    )
    .unwrap();
    assert_eq!(list_week(&engine.db, MONDAY).unwrap(), vec![line]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn filling_from_a_week_with_no_activities_offers_nothing() {
    let engine = PersistentEngine::in_memory().unwrap();
    let fill = fill_preview(&engine.db, MONDAY, LAST_MONDAY, None).unwrap();
    assert!(fill.lines.is_empty());
    assert_eq!(fill.from_week, LAST_MONDAY);
    assert_eq!(fill.from_end, "2026-01-04");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn filling_from_last_weeks_activities_keeps_their_days_and_leaves_out_what_is_listed() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_activity_metrics(vec![
            ride("i10", "2025-12-30", "Ride", "Lantern loop"),
            ride("i11", "2026-01-01", "WeightTraining", "Upper B"),
            ride("i12", "2026-01-05", "Run", "Not last week"),
        ])
        .unwrap();
    add(&engine, draft(Some(TUESDAY), "Ride", "lantern LOOP"));

    let fill = fill_preview(&engine.db, MONDAY, LAST_MONDAY, None).unwrap();
    assert!(fill.from_activities);
    assert_eq!(fill.lines.len(), 1, "Tuesday's ride is already listed");
    let strength = &fill.lines[0];
    assert_eq!(strength.day.as_deref(), Some("2026-01-08"));
    assert_eq!(strength.text, "Upper B");
    assert_eq!(strength.copied_from_activity_id.as_deref(), Some("i11"));
    assert_eq!(
        list_week(&engine.db, MONDAY).unwrap().len(),
        1,
        "a preview writes nothing"
    );

    let filled = apply(
        &engine.db,
        WeekPlanCommand::Fill {
            week: MONDAY.into(),
            drafts: fill.lines.clone(),
        },
        600,
    )
    .unwrap();
    assert_eq!(filled.after.len(), 1);
    assert_eq!(
        filled.after[0].copied_from_activity_id.as_deref(),
        Some("i11")
    );
    let again = apply(
        &engine.db,
        WeekPlanCommand::Fill {
            week: MONDAY.into(),
            drafts: fill.lines,
        },
        700,
    )
    .unwrap();
    assert!(again.after.is_empty(), "accepting twice adds nothing twice");

    let next = fill_preview(&engine.db, NEXT_MONDAY, MONDAY, None).unwrap();
    assert!(
        !next.from_activities,
        "a week with a list fills from the list"
    );
    assert_eq!(next.lines.len(), 2);
    assert!(
        next.lines
            .iter()
            .any(|l| l.day.as_deref() == Some("2026-01-13"))
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_week_holding_lines_and_activities_offers_either_and_is_listed_with_both_counts() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .set_activity_metrics(vec![
            ride("i10", "2025-12-30", "Ride", "Lantern loop"),
            ride("i11", "2026-01-01", "WeightTraining", "Upper B"),
            ride("i12", "2026-01-04", "Run", "Long run"),
            ride("i13", "2025-12-20", "Run", "Two weeks back"),
        ])
        .unwrap();
    let mut first = draft(Some(LAST_MONDAY), "Ride", "Tempo");
    first.week = LAST_MONDAY.into();
    let mut second = draft(None, "Run", "Easy");
    second.week = LAST_MONDAY.into();
    add(&engine, first);
    add(&engine, second);

    let weeks = fill_weeks(&engine.db, TUESDAY).unwrap();
    assert_eq!(
        weeks,
        vec![
            WeekPlanFillWeek {
                week: LAST_MONDAY.into(),
                planned: 2,
                done: 3,
                received: 0
            },
            WeekPlanFillWeek {
                week: "2025-12-15".into(),
                planned: 0,
                done: 1,
                received: 0
            },
        ],
        "newest first, the open week and empty weeks left out"
    );

    let done = fill_preview(&engine.db, MONDAY, LAST_MONDAY, Some(WeekPlanSource::Done)).unwrap();
    assert!(done.from_activities);
    let days: Vec<_> = done.lines.iter().map(|l| l.day.as_deref()).collect();
    assert_eq!(
        days,
        vec![Some("2026-01-06"), Some("2026-01-08"), Some("2026-01-11")]
    );
    let planned = fill_preview(
        &engine.db,
        MONDAY,
        LAST_MONDAY,
        Some(WeekPlanSource::Planned),
    )
    .unwrap();
    assert!(!planned.from_activities);
    assert_eq!(planned.lines.len(), 2);
    assert!(list_week(&engine.db, MONDAY).unwrap().is_empty());
}

/// Scenario: intervals.icu planned a one-hour ride on last Tuesday.
/// Expected behaviour: the received source offers one session on this Tuesday with an hour
/// planned, and the week is counted as holding one received entry.
#[test]
fn a_fill_copies_what_intervals_planned() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    library_sources::add(&engine.db, FfiSourceKind::Intervals, None, Some("i1"), 1).unwrap();
    let last_tuesday = "2025-12-30";
    engine
        .replace_calendar_events(
            midnight(LAST_MONDAY),
            midnight("2026-01-04") + 86_399,
            &[event_body(7101, last_tuesday, "WORKOUT", None)],
        )
        .unwrap();

    let fill = fill_preview(
        &engine.db,
        MONDAY,
        LAST_MONDAY,
        Some(WeekPlanSource::Received),
    )
    .unwrap();

    assert!(!fill.from_activities);
    assert_eq!(fill.lines.len(), 1);
    assert_eq!(fill.lines[0].day.as_deref(), Some(TUESDAY));
    assert_eq!(fill.lines[0].planned_seconds, Some(3600.0));
    let weeks = fill_weeks(&engine.db, MONDAY).unwrap();
    assert_eq!(weeks.len(), 1);
    assert_eq!(
        (weeks[0].planned, weeks[0].done, weeks[0].received),
        (0, 0, 1)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn at_most_twelve_weeks_are_listed() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let rows = (1..=14)
        .map(|n| {
            let day = chrono::NaiveDate::parse_from_str(MONDAY, "%Y-%m-%d").unwrap()
                - chrono::Duration::days(7 * n);
            ride(&format!("w{n}"), &day.to_string(), "Run", "Run")
        })
        .collect();
    engine.set_activity_metrics(rows).unwrap();
    let weeks = fill_weeks(&engine.db, MONDAY).unwrap();
    assert_eq!(weeks.len(), 12);
    assert_eq!(weeks[0].week, LAST_MONDAY);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn moving_sundays_line_one_day_lands_on_monday_of_the_next_week() {
    let engine = PersistentEngine::in_memory().unwrap();
    let sunday = add(&engine, draft(Some(SUNDAY), "Run", "Long run"));

    let change = moved(&engine, &sunday.id, 1, false);
    assert_eq!(change.before, vec![sunday.clone()]);
    assert_eq!(change.after[0].day.as_deref(), Some(NEXT_MONDAY));
    assert_eq!(change.after[0].week, NEXT_MONDAY);
    assert!(list_week(&engine.db, MONDAY).unwrap().is_empty());
    assert_eq!(list_week(&engine.db, NEXT_MONDAY).unwrap().len(), 1);

    moved(&engine, &sunday.id, -1, false);
    assert_eq!(
        list_week(&engine.db, MONDAY).unwrap()[0].day.as_deref(),
        Some(SUNDAY)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn moving_with_everything_after_twice_moves_each_later_line_twice() {
    let engine = PersistentEngine::in_memory().unwrap();
    let monday = add(&engine, draft(Some(MONDAY), "Run", "Before"));
    let tuesday = add(&engine, draft(Some(TUESDAY), "Run", "Hills"));
    let thursday = add(&engine, draft(Some("2026-01-08"), "Ride", "Tempo"));
    let saturday = add(&engine, draft(Some("2026-01-10"), "Run", "Long"));
    let undated = add(&engine, draft(None, "Swim", "Pool"));
    apply(
        &engine.db,
        WeekPlanCommand::Record {
            id: saturday.id.clone(),
            activity_id: "i77".into(),
        },
        150,
    )
    .unwrap();

    moved(&engine, &tuesday.id, 1, true);
    moved(&engine, &tuesday.id, 1, true);

    let day_of = |id: &str| {
        list_week(&engine.db, MONDAY)
            .unwrap()
            .into_iter()
            .chain(list_week(&engine.db, NEXT_MONDAY).unwrap())
            .find(|line| line.id == id)
            .unwrap()
            .day
    };
    assert_eq!(day_of(&monday.id).as_deref(), Some(MONDAY));
    assert_eq!(day_of(&tuesday.id).as_deref(), Some("2026-01-08"));
    assert_eq!(day_of(&thursday.id).as_deref(), Some("2026-01-10"));
    assert_eq!(
        day_of(&saturday.id).as_deref(),
        Some("2026-01-10"),
        "recorded from"
    );
    assert_eq!(day_of(&undated.id), None);
    assert!(
        apply(
            &engine.db,
            WeekPlanCommand::Move {
                id: undated.id.clone(),
                days: 1,
                with_later: false
            },
            1
        )
        .is_err(),
        "a line on no day has no day to move from"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_adopted_upload_keeps_the_join_and_a_removed_activity_clears_it() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let line = add(&engine, draft(Some(TUESDAY), "Run", "Hills"));
    let copy = add(
        &engine,
        WeekPlanDraft {
            copied_from_activity_id: Some("local-1".into()),
            ..draft(None, "WeightTraining", "Upper B")
        },
    );
    apply(
        &engine.db,
        WeekPlanCommand::Record {
            id: line.id.clone(),
            activity_id: "local-1".into(),
        },
        150,
    )
    .unwrap();

    crate::persistence::ride_rows::move_record_rows(&engine.db, "local-1", "i500").unwrap();
    let held = list_week(&engine.db, MONDAY).unwrap();
    let by_id = |id: &str| held.iter().find(|l| l.id == id).unwrap().clone();
    assert_eq!(by_id(&line.id).activity_ids, ["i500"]);
    assert_eq!(
        by_id(&copy.id).copied_from_activity_id.as_deref(),
        Some("i500")
    );

    engine
        .set_activity_metrics(vec![ride("i500", TUESDAY, "Run", "Hills")])
        .unwrap();
    engine.remove_activity("i500").unwrap();
    let held = list_week(&engine.db, MONDAY).unwrap();
    assert_eq!(held.len(), 2, "the lines stay");
    assert!(held.iter().all(|l| l.activity_ids.is_empty()));
    assert!(held.iter().all(|l| l.copied_from_activity_id.is_none()));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_line_leaves_the_sources_stored_span_alone() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    add(&engine, draft(Some(TUESDAY), "Run", "Hills"));
    assert_eq!(stored_span(&engine.db).unwrap(), None);

    let (oldest, newest) = week_window();
    engine
        .replace_calendar_events(oldest, newest, &[source_event(7001, SUNDAY, "Spin")])
        .unwrap();
    add(&engine, draft(Some("2026-03-03"), "Run", "Later"));
    assert_eq!(
        stored_span(&engine.db).unwrap(),
        Some((SUNDAY.to_owned(), SUNDAY.to_owned()))
    );
}

#[test]
fn recording_an_activity_joins_it_to_the_line_and_refuses_a_line_that_is_gone() {
    let engine = PersistentEngine::in_memory().unwrap();
    let line = add(&engine, draft(Some(TUESDAY), "Run", "Hills"));
    let record = |id: &str, activity: &str| {
        apply(
            &engine.db,
            WeekPlanCommand::Record {
                id: id.to_owned(),
                activity_id: activity.to_owned(),
            },
            200,
        )
    };

    let change = record(&line.id, "i500").unwrap();
    assert!(change.before[0].activity_ids.is_empty());
    assert_eq!(change.after[0].activity_ids, ["i500"]);
    assert!(change.pairs_before.is_empty());
    assert_eq!(
        change.pairs_after[0].origin,
        crate::persistence::plan_pairs::FfiPairOrigin::Recording
    );
    assert_eq!(change.after[0].text, "Hills");
    let held = list_week(&engine.db, MONDAY).unwrap();
    assert_eq!(held[0].activity_ids, ["i500"]);

    assert_eq!(
        record("no-such-line", "i500").unwrap_err(),
        "no such line".into()
    );
    assert!(
        record(&line.id, "  ").is_err(),
        "an empty activity id joins nothing"
    );
}

/// Scenario: a typed interval line is saved with and without the athlete's yes.
/// Expected behaviour: the reading comes back either way, and only the yes
/// makes the recorder follow it.
#[test]
fn a_line_answers_its_reading_and_follows_only_once_accepted() {
    let engine = PersistentEngine::in_memory().unwrap();
    let text = "4x8min hard, 2min easy";
    let accepted = add(&engine, followed(TUESDAY, "Run", text, Some(true)));
    assert!(accepted.follow);
    assert_eq!(accepted.steps.len(), 8);
    assert_eq!(accepted.steps[0].seconds, Some(480.0));
    assert!(!accepted.steps[0].rest);
    assert!(accepted.steps[1].rest);

    let plain = add(&engine, followed(TUESDAY, "Run", text, None));
    assert!(!plain.follow);
    assert_eq!(plain.steps.len(), 8);
}

/// Scenario: words typed in the sheet are read before any line is saved.
/// Expected behaviour: the reading is the one a saved line would answer, and
/// words that stay text, or a sport with no reading, answer no steps.
#[test]
fn typed_words_read_as_a_saved_line_would() {
    let engine = PersistentEngine::in_memory().unwrap();
    let text = "4x8min hard, 2min easy";
    let steps = read_text_steps(&engine.db, "Run", text);
    assert_eq!(steps.len(), 8);
    let saved = add(&engine, followed(TUESDAY, "Run", text, None));
    assert_eq!(steps, saved.steps);
    assert!(read_text_steps(&engine.db, "Run", "Easy spin").is_empty());
    assert!(read_text_steps(&engine.db, "WeightTraining", text).is_empty());
}

/// Scenario: a line that reads as text, or a sport with no reading, is saved
/// with the yes.
/// Expected behaviour: it has no steps and the yes is not kept.
#[test]
fn a_line_that_stays_text_has_no_steps_and_no_yes() {
    let engine = PersistentEngine::in_memory().unwrap();
    let text_only = add(&engine, followed(TUESDAY, "Run", "Easy spin", Some(true)));
    assert!(text_only.steps.is_empty());
    assert!(!text_only.follow);
    let strength = add(
        &engine,
        followed(TUESDAY, "WeightTraining", "4x8min", Some(true)),
    );
    assert!(strength.steps.is_empty());
    assert!(!strength.follow);
}

/// Scenario: an accepted line has its text edited.
/// Expected behaviour: the yes stays while the reading is the same and clears
/// when it changes, and the athlete's own switch in the edit wins.
#[test]
fn editing_the_text_clears_the_yes_only_when_the_reading_changes() {
    let engine = PersistentEngine::in_memory().unwrap();
    let line = add(
        &engine,
        followed(TUESDAY, "Run", "4x8min hard, 2min easy", Some(true)),
    );
    let edit = |text: &str, follow: Option<bool>| {
        let change = apply(
            &engine.db,
            WeekPlanCommand::Edit {
                id: line.id.clone(),
                draft: followed(TUESDAY, "Run", text, follow),
                clear: Vec::new(),
            },
            300,
        )
        .unwrap();
        change.after.into_iter().next().unwrap()
    };
    assert!(edit("4 x 8 min hard, 2 min easy", None).follow);
    let changed = edit("5x8min hard, 2min easy", None);
    assert_eq!(changed.steps.len(), 10);
    assert!(!changed.follow);
    assert!(edit("5x8min hard, 2min easy", Some(true)).follow);
    assert!(!edit("easy spin", Some(true)).follow);
}

/// Scenario: a library holding a line from before the yes existed is opened.
/// Expected behaviour: the line is kept and not accepted.
#[test]
fn a_line_stored_before_the_yes_existed_opens_unaccepted() {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE link_clock (revision INTEGER NOT NULL);
         CREATE TABLE link_marks (domain TEXT, item TEXT, revision INTEGER,
             PRIMARY KEY (domain, item));
         INSERT INTO link_clock VALUES (0);",
    )
    .unwrap();
    conn.execute_batch(include_str!(
        "../../migrations/m20261222_083857_week_plan_lines.sql"
    ))
    .unwrap();
    conn.execute(
        "INSERT INTO week_plan_lines (id, week_start, day, sport, text, position)
         VALUES ('plan-old', '2026-01-05', '2026-01-06', 'Run', '4x8min hard, 2min easy', 0)",
        [],
    )
    .unwrap();
    conn.execute_batch(include_str!(
        "../../migrations/m20261222_111140_week_plan_follow.sql"
    ))
    .unwrap();
    let follow: i64 = conn
        .query_row(
            "SELECT follow FROM week_plan_lines WHERE id = 'plan-old'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(follow, 0);
}

#[test]
fn a_line_holding_a_saved_workout_is_stored_as_strength() {
    let with_workout = WeekPlanDraft {
        saved_workout_id: Some("upper-b".into()),
        ..draft(Some(TUESDAY), "Ride", "")
    };
    assert_eq!(checked(&with_workout).unwrap().sport, STRENGTH_SPORT);
    assert_eq!(
        checked(&draft(Some(TUESDAY), "Ride", "Easy"))
            .unwrap()
            .sport,
        "Ride"
    );
}

#[test]
fn a_change_into_a_full_week_is_refused_as_a_full_week() {
    let engine = PersistentEngine::in_memory().unwrap();
    for i in 0..MAX_LINES_PER_WEEK {
        add(
            &engine,
            WeekPlanDraft {
                week: NEXT_MONDAY.to_owned(),
                ..draft(None, "Run", &format!("line {i}"))
            },
        );
    }
    let sunday = add(&engine, draft(Some(SUNDAY), "Run", "Long"));

    let moved_on = apply(
        &engine.db,
        WeekPlanCommand::Move {
            id: sunday.id.clone(),
            days: 1,
            with_later: false,
        },
        1,
    );
    assert_eq!(moved_on.unwrap_err(), WeekPlanRefusal::WeekFull);

    let added = apply(
        &engine.db,
        WeekPlanCommand::Add {
            draft: WeekPlanDraft {
                week: NEXT_MONDAY.to_owned(),
                ..draft(None, "Run", "one too many")
            },
        },
        1,
    );
    assert_eq!(added.unwrap_err(), WeekPlanRefusal::WeekFull);

    let other = apply(
        &engine.db,
        WeekPlanCommand::Add {
            draft: draft(Some(TUESDAY), " ", "Easy"),
        },
        1,
    );
    assert!(matches!(other.unwrap_err(), WeekPlanRefusal::Other(_)));
    assert_eq!(list_week(&engine.db, MONDAY).unwrap().len(), 1);
}

fn event_body(id: u64, day: &str, category: &str, paired: Option<&str>) -> (String, i64, String) {
    let mut body = json!({
        "id": id, "name": format!("{category} {id}"), "category": category, "type": "Ride",
        "start_date_local": format!("{day}T00:00:00"), "moving_time": 3600,
        "distance": 40_000.0,
    });
    if let Some(paired) = paired {
        body["paired_activity_id"] = json!(paired);
    }
    (id.to_string(), midnight(day), body.to_string())
}

/// Scenario: a Tuesday holds a note, a workout paired with a ride and an unrelated ride.
/// Expected behaviour: the day answers one entry, the workout, carrying the paired ride, and
/// the unrelated ride beside it; the note is not an entry.
#[test]
fn a_day_answers_its_workout_with_the_paired_activity_and_leaves_a_note_out() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let (oldest, newest) = week_window();
    engine
        .replace_calendar_events(
            oldest,
            newest,
            &[
                event_body(7001, TUESDAY, "NOTE", None),
                event_body(7002, TUESDAY, "WORKOUT", Some("i500")),
                event_body(7003, TUESDAY, "HOLIDAY", None),
            ],
        )
        .unwrap();
    engine
        .set_activity_metrics(vec![
            ride("i500", TUESDAY, "Ride", "Hill reps"),
            ride("i501", TUESDAY, "Run", "Shakeout"),
        ])
        .unwrap();

    let screen = week_screen(&engine.db, SUNDAY).unwrap();

    let slot = screen
        .slots
        .iter()
        .find(|slot| slot.day.as_deref() == Some(TUESDAY))
        .unwrap();
    assert_eq!(slot.entries.len(), 1);
    let entry = &slot.entries[0];
    assert_eq!(entry.key, "7002");
    assert_eq!(entry.owner, FfiPlanOwner::Source);
    assert!(!entry.editable);
    assert_eq!(entry.planned_moving_time, Some(3600.0));
    assert_eq!(entry.planned_distance, Some(40_000.0));
    assert_eq!(entry.activities.len(), 1);
    let done = &entry.activities[0];
    assert_eq!(
        (done.id.as_str(), done.name.as_str()),
        ("i500", "Hill reps")
    );
    assert_eq!(done.moving_time, 3_600.0);
    let others: Vec<&str> = slot
        .other_activities
        .iter()
        .map(|a| a.id.as_str())
        .collect();
    assert_eq!(others, ["i501"]);
}

/// Scenario: a week holds nothing, then a line is saved to the week after.
/// Expected behaviour: eight empty slots, Any day then Monday to Sunday, and the line answered
/// only for its own week, editable, with the activity recorded from it.
#[test]
fn an_empty_week_answers_eight_slots_and_a_line_answers_for_its_own_week() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let empty = week_screen(&engine.db, TUESDAY).unwrap();
    assert_eq!(empty.week, MONDAY);
    assert_eq!(empty.slots.len(), 8);
    assert_eq!(empty.slots[0].day, None);
    assert_eq!(empty.slots[1].day.as_deref(), Some(MONDAY));
    assert_eq!(empty.slots[7].day.as_deref(), Some(SUNDAY));
    assert!(empty.slots.iter().all(|s| s.entries.is_empty()));

    let next = add(
        &engine,
        WeekPlanDraft {
            week: NEXT_MONDAY.to_owned(),
            ..draft(Some("2026-01-14"), "Run", "Long run")
        },
    );
    let any_day = add(&engine, draft(None, "Run", "Anytime"));
    engine
        .set_activity_metrics(vec![ride("i9", "2026-01-14", "Run", "Parkrun")])
        .unwrap();
    apply(
        &engine.db,
        WeekPlanCommand::Record {
            id: next.id.clone(),
            activity_id: "i9".into(),
        },
        300,
    )
    .unwrap();

    assert!(
        week_screen(&engine.db, MONDAY)
            .unwrap()
            .slots
            .iter()
            .all(|s| s.entries.iter().all(|e| e.key != next.id))
    );
    let later = week_screen(&engine.db, NEXT_MONDAY).unwrap();
    let entry = later
        .slots
        .iter()
        .flat_map(|s| &s.entries)
        .find(|e| e.key == next.id)
        .unwrap();
    assert!(entry.editable);
    assert_eq!(entry.owner, FfiPlanOwner::Athlete);
    assert_eq!(entry.planned_moving_time, None);
    assert_eq!(entry.activities[0].name, "Parkrun");
    assert!(later.slots[0].entries.is_empty());
    let this_week = week_screen(&engine.db, MONDAY).unwrap();
    assert_eq!(this_week.slots[0].entries[0].key, any_day.id);
}

const SATURDAY: &str = "2026-01-10";

fn entry(kind: WeekPlanKind, day: Option<&str>, sport: &str, text: &str) -> WeekPlanDraft {
    WeekPlanDraft {
        kind: Some(kind),
        ..draft(day, sport, text)
    }
}

/// Scenario: the athlete writes each kind of entry with the least it needs: a
/// run of 45 minutes with no words, a race, the week's note, time away still
/// going and a target of eight hours. Each is edited to itself, removed and
/// put back, then carried by a backup to a fresh install.
/// Expected behaviour: every step answers the entry as it was first saved.
#[test]
fn each_kind_at_its_least_saves_edits_undoes_backs_up_and_restores_equal() {
    let least = [
        (
            "a run of 45 minutes",
            WeekPlanDraft {
                planned_seconds: Some(2_700.0),
                ..draft(Some(TUESDAY), "Run", "")
            },
        ),
        (
            "a race",
            entry(WeekPlanKind::Race, Some(SATURDAY), "Run", "City half"),
        ),
        (
            "the week's note",
            entry(WeekPlanKind::Note, None, "", "Travel Friday"),
        ),
        (
            "time away still going",
            entry(WeekPlanKind::Away, Some(TUESDAY), "", "Holiday"),
        ),
        (
            "a target of eight hours",
            WeekPlanDraft {
                planned_seconds: Some(28_800.0),
                ..entry(WeekPlanKind::Target, None, "", "")
            },
        ),
    ];
    for (what, least) in least {
        let engine = PersistentEngine::in_memory().unwrap();
        let line = add(&engine, least.clone());
        assert_eq!(line.kind, least.kind.unwrap_or_default(), "{what}");

        let edit = apply(
            &engine.db,
            WeekPlanCommand::Edit {
                id: line.id.clone(),
                draft: least,
                clear: Vec::new(),
            },
            300,
        )
        .unwrap_or_else(|e| panic!("{what}: {e}"));
        assert_eq!(
            edit.after,
            vec![WeekPlanLine {
                updated_at: 300.0,
                ..line.clone()
            }],
            "{what}: edited to itself"
        );
        apply(
            &engine.db,
            WeekPlanCommand::Remove {
                id: line.id.clone(),
            },
            400,
        )
        .unwrap();
        apply(
            &engine.db,
            WeekPlanCommand::Restore { lines: edit.before },
            500,
        )
        .unwrap();
        assert_eq!(
            list_week(&engine.db, MONDAY).unwrap(),
            vec![line.clone()],
            "{what}: undone"
        );

        let mut fresh = PersistentEngine::in_memory().unwrap();
        let result = fresh.restore_record_json(&backup_json(&engine)).unwrap();
        assert_eq!((result.not_restored, result.unplaced), (0, 0), "{what}");
        assert_eq!(
            list_week(&fresh.db, MONDAY).unwrap(),
            vec![line],
            "{what}: restored"
        );
    }
}

/// Scenario: each kind is written with a field it cannot hold, or without one
/// it needs.
/// Expected behaviour: each is refused and the week stays empty.
#[test]
fn each_kind_refuses_a_field_it_cannot_hold_or_a_missing_one_it_needs() {
    let engine = PersistentEngine::in_memory().unwrap();
    let refused = [
        (
            "a session with a priority",
            WeekPlanDraft {
                priority: Some(WeekPlanPriority::B),
                ..draft(Some(TUESDAY), "Run", "Easy")
            },
        ),
        (
            "a race with a target load",
            WeekPlanDraft {
                target_load: Some(300.0),
                ..entry(WeekPlanKind::Race, Some(SATURDAY), "Run", "City half")
            },
        ),
        (
            "a note with a sport",
            entry(WeekPlanKind::Note, None, "Run", "Travel Friday"),
        ),
        (
            "time away on no day",
            entry(WeekPlanKind::Away, None, "", "Holiday"),
        ),
        (
            "a target of a time and a distance",
            WeekPlanDraft {
                planned_seconds: Some(28_800.0),
                planned_metres: Some(100_000.0),
                ..entry(WeekPlanKind::Target, None, "", "")
            },
        ),
    ];
    for (what, draft) in refused {
        assert!(
            apply(&engine.db, WeekPlanCommand::Add { draft }, 1).is_err(),
            "{what}"
        );
    }
    assert!(list_week(&engine.db, MONDAY).unwrap().is_empty());
}

/// Scenario: an entry with a note and 45 minutes is edited by a page that
/// knows only the words, then by one that asks for the note to be emptied.
/// Expected behaviour: the first keeps the note and the time, the second
/// empties the note alone.
#[test]
fn an_edit_from_a_page_that_predates_a_field_keeps_it_and_clear_empties_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    let line = add(
        &engine,
        WeekPlanDraft {
            note: Some("Bring gels".into()),
            planned_seconds: Some(2_700.0),
            ..draft(Some(TUESDAY), "Run", "Easy run")
        },
    );
    let older_page: WeekPlanDraft = serde_json::from_value(json!({
        "week": MONDAY, "day": TUESDAY, "sport": "Run", "text": "Easy run by the river",
        "savedWorkoutId": null, "copiedFromActivityId": null, "follow": null
    }))
    .unwrap();
    let edit = |clear: Vec<WeekPlanField>| {
        apply(
            &engine.db,
            WeekPlanCommand::Edit {
                id: line.id.clone(),
                draft: older_page.clone(),
                clear,
            },
            300,
        )
        .unwrap()
        .after
        .remove(0)
    };

    let kept = edit(Vec::new());
    assert_eq!(
        (kept.text.as_str(), kept.note.as_str(), kept.planned_seconds),
        ("Easy run by the river", "Bring gels", Some(2_700.0))
    );
    let cleared = edit(vec![WeekPlanField::Note]);
    assert_eq!(
        (cleared.note.as_str(), cleared.planned_seconds),
        ("", Some(2_700.0))
    );
}

/// Scenario: a backup holds two runs on one day with the same words and
/// different notes, and the library already holds one of them.
/// Expected behaviour: the held one stands for its twin and the other is
/// placed, so the day holds both notes.
#[test]
fn two_entries_that_differ_only_in_their_note_restore_as_two() {
    let noted = |note: &str| WeekPlanDraft {
        note: Some(note.into()),
        ..draft(Some(TUESDAY), "Run", "Easy run")
    };
    let backed = PersistentEngine::in_memory().unwrap();
    add(&backed, noted("Bring gels"));
    add(&backed, noted("Bring a jacket"));
    let mut target = PersistentEngine::in_memory().unwrap();
    add(&target, noted("Bring gels"));

    target.restore_record_json(&backup_json(&backed)).unwrap();

    let mut notes: Vec<String> = list_week(&target.db, MONDAY)
        .unwrap()
        .into_iter()
        .map(|line| line.note)
        .collect();
    notes.sort();
    assert_eq!(notes, ["Bring a jacket", "Bring gels"]);
}

/// Scenario: a week holds a run with a typed 45 minutes and a note, an
/// accepted interval run with no typed time, an accepted one with a step set
/// by distance, and a half marathon race.
/// Expected behaviour: the planned entries answer the typed time and the
/// note, the sum of the steps only where every step is timed, and the race
/// as a race with its distance.
#[test]
fn a_planned_entry_answers_its_typed_time_its_note_and_a_fully_timed_reading() {
    use crate::persistence::calendar::FfiPlannedCategory;
    let engine = PersistentEngine::in_memory().unwrap();
    let typed = add(
        &engine,
        WeekPlanDraft {
            planned_seconds: Some(2_700.0),
            note: Some("Bring gels".into()),
            ..draft(Some(TUESDAY), "Run", "Easy run")
        },
    );
    let timed = add(
        &engine,
        followed(TUESDAY, "Run", "4x8min hard, 2min easy", Some(true)),
    );
    let by_distance = add(
        &engine,
        followed(TUESDAY, "Run", "4x1km hard, 2min easy", Some(true)),
    );
    assert!(by_distance.steps.iter().any(|step| step.seconds.is_none()));
    let race = add(
        &engine,
        WeekPlanDraft {
            planned_metres: Some(21_097.5),
            ..entry(WeekPlanKind::Race, Some(SATURDAY), "Run", "City half")
        },
    );

    let (oldest, newest) = week_window();
    let events = planned_events(&engine.db, oldest, newest).unwrap();
    let of = |line: &WeekPlanLine| events.iter().find(|e| e.key == line.id).unwrap();
    assert_eq!(of(&typed).moving_time, Some(2_700.0));
    assert_eq!(of(&typed).description.as_deref(), Some("Bring gels"));
    assert_eq!(of(&timed).moving_time, Some(2_400.0));
    assert_eq!(of(&by_distance).moving_time, None);
    assert_eq!(of(&race).category, FfiPlannedCategory::Race);
    assert_eq!(of(&race).distance, Some(21_097.5));

    let screen = week_screen(&engine.db, MONDAY).unwrap();
    let tuesday = &screen.slots[2];
    assert_eq!(tuesday.entries[0].planned_moving_time, Some(2_700.0));
}

/// Scenario: a race over a weekend and time away still going are moved on a
/// day.
/// Expected behaviour: the race keeps its two days and the time away stays
/// open.
#[test]
fn a_move_keeps_a_span_and_leaves_time_away_open() {
    let engine = PersistentEngine::in_memory().unwrap();
    let race = add(
        &engine,
        WeekPlanDraft {
            end_day: Some(SUNDAY.into()),
            ..entry(WeekPlanKind::Race, Some(SATURDAY), "Ride", "Stage race")
        },
    );
    let away = add(
        &engine,
        entry(WeekPlanKind::Away, Some(TUESDAY), "", "Holiday"),
    );
    let race = moved(&engine, &race.id, 1, false).after.remove(0);
    assert_eq!(
        (race.day.as_deref(), race.end_day.as_deref()),
        (Some(SUNDAY), Some("2026-01-12"))
    );
    let away = moved(&engine, &away.id, 1, false).after.remove(0);
    assert_eq!(
        (away.day.as_deref(), away.end_day),
        (Some("2026-01-07"), None)
    );
}

/// Scenario: a lift started from a plan line, one set ticked, is stopped and saved from its
/// review under a name the athlete typed.
///
/// Expected behaviour: the engine's own save writes the activity row under that name and joins
/// the line to it, so the app writes neither, and the lift is no longer live.
#[test]
fn a_lift_saved_from_its_review_writes_its_row_and_joins_its_line() {
    use crate::strength::live_edit::LiveEdit;
    use crate::strength::recording::{Reviewed, SettleContext, StrengthFinish};
    let dir = tempfile::TempDir::new().unwrap();
    let mut engine = PersistentEngine::in_memory().unwrap();
    let line = add(
        &engine,
        draft(Some(TUESDAY), "WeightTraining", "Goblet squat 16kg 3x10"),
    );
    engine
        .start_live_strength_session(
            &StartFrom::Plan {
                lines: vec![PlanStep::with_text("Goblet squat 16kg 3x10")],
                paired_event_id: None,
                line_id: Some(line.id.clone()),
            },
            1_000,
        )
        .unwrap();
    let tick = LiveEdit::CompleteSet {
        exercise: 0,
        set: 0,
        done: None,
    };
    engine.edit_live_strength_session(&tick, 1_100).unwrap();
    engine
        .edit_live_strength_session(&LiveEdit::Stop { at_last_set: false }, 1_200)
        .unwrap();
    let lift = engine.live_strength_session().unwrap().unwrap().id;
    let context = SettleContext {
        files_root: dir.path().to_path_buf(),
        library_account: None,
        signed_in: None,
        can_upload: true,
        default_name: "Strength".to_string(),
    };
    let reviewed = Reviewed {
        name: "Leg day",
        name_typed: true,
        keep_on_device: false,
    };

    let saved = engine
        .save_reviewed_lift(&lift, &reviewed, 1_300, &context)
        .unwrap();

    let StrengthFinish::Finished(entry) = saved else {
        panic!("the lift is saved");
    };
    assert_eq!(
        (entry.name.as_str(), entry.name_typed),
        ("Leg day", Some(true))
    );
    let row = entry.engine_activity_id.expect("an activity row");
    assert!(engine.has_stored_activity(&row));
    let joined = list_week(&engine.db, MONDAY)
        .unwrap()
        .into_iter()
        .find(|held| held.id == line.id)
        .and_then(|held| held.activity_ids.first().cloned());
    assert_eq!(joined.as_deref(), Some(row.as_str()));
    assert!(engine.live_strength_session().unwrap().is_none());
    assert!(matches!(
        engine.save_reviewed_lift(&lift, &reviewed, 1_400, &context),
        Err(crate::strength::recording::FinishError::NoLiveSession)
    ));
}

/// Scenario: on Tuesday the athlete has a session, one already recorded from, a note and time
/// away. The source has a workout, one changed in Veloq, one paired with a ride, a note, and a
/// workout on Wednesday. A session has no day.
/// Expected behaviour: Start offers the open session on the day, the source's workout with its
/// event number, the changed workout with none, and the session on no day, today's group first.
/// Start leaves out a line already recorded from, a note, time away, a paired workout and a
/// workout on another day.
#[test]
fn start_leaves_out_what_an_activity_answered_or_a_note_or_another_day_holds() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let wednesday = "2026-01-07";
    let open = add(&engine, draft(Some(TUESDAY), "Run", "Easy run"));
    let recorded = add(&engine, draft(Some(TUESDAY), "Run", "Tempo"));
    let anytime = add(&engine, draft(None, "Run", "Anytime"));
    add(&engine, entry(WeekPlanKind::Note, Some(TUESDAY), "", "Rest up"));
    add(&engine, entry(WeekPlanKind::Away, Some(TUESDAY), "", "Holiday"));

    let (oldest, newest) = week_window();
    engine
        .replace_calendar_events(
            oldest,
            newest,
            &[
                event_body(9001, TUESDAY, "WORKOUT", None),
                event_body(9002, TUESDAY, "WORKOUT", None),
                event_body(9003, TUESDAY, "WORKOUT", Some("i-paired")),
                event_body(9004, TUESDAY, "NOTE", None),
                event_body(9005, wednesday, "WORKOUT", None),
            ],
        )
        .unwrap();
    apply(
        &engine.db,
        WeekPlanCommand::StandIn {
            event_id: "9002".into(),
            change: StandInChange {
                name: Some("Threshold 3x10".into()),
                ..StandInChange::default()
            },
            restore: vec![],
        },
        150,
    )
    .unwrap();
    engine
        .set_activity_metrics(vec![
            ride("i-rec", TUESDAY, "Run", "Tempo"),
            ride("i-paired", TUESDAY, "Ride", "Hill reps"),
        ])
        .unwrap();
    apply(
        &engine.db,
        WeekPlanCommand::Record {
            id: recorded.id.clone(),
            activity_id: "i-rec".into(),
        },
        300,
    )
    .unwrap();

    let offered = startable_entries(&engine.db, TUESDAY).unwrap();

    let first_any = offered
        .iter()
        .position(|e| e.group == StartableGroup::AnyDay)
        .unwrap_or(offered.len());
    assert!(offered[..first_any].iter().all(|e| e.group == StartableGroup::Today));
    assert!(offered[first_any..].iter().all(|e| e.group == StartableGroup::AnyDay));

    let mut seen: Vec<(String, StartableGroup, Option<f64>)> = offered
        .iter()
        .map(|e| (e.key.clone(), e.group, e.event_id))
        .collect();
    let mut want = vec![
        (open.id.clone(), StartableGroup::Today, None),
        ("9001".to_owned(), StartableGroup::Today, Some(9001.0)),
        ("9002".to_owned(), StartableGroup::Today, None),
        (anytime.id.clone(), StartableGroup::AnyDay, None),
    ];
    seen.sort_by(|a, b| a.0.cmp(&b.0));
    want.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(seen, want);
}
