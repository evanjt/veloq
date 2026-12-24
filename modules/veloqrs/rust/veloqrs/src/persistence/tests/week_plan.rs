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
        saved_workout_id: None,
        copied_from_activity_id: None,
        follow: None,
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
    let fill = fill_preview(&engine.db, MONDAY, LAST_MONDAY).unwrap();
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

    let fill = fill_preview(&engine.db, MONDAY, LAST_MONDAY).unwrap();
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

    let next = fill_preview(&engine.db, NEXT_MONDAY, MONDAY).unwrap();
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
    engine
        .db
        .execute(
            "UPDATE week_plan_lines SET recorded_activity_id = 'i77' WHERE id = ?1",
            [&saturday.id],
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
    engine
        .db
        .execute(
            "UPDATE week_plan_lines SET recorded_activity_id = 'local-1' WHERE id = ?1",
            [&line.id],
        )
        .unwrap();

    crate::persistence::ride_rows::move_record_rows(&engine.db, "local-1", "i500").unwrap();
    let held = list_week(&engine.db, MONDAY).unwrap();
    let by_id = |id: &str| held.iter().find(|l| l.id == id).unwrap().clone();
    assert_eq!(
        by_id(&line.id).recorded_activity_id.as_deref(),
        Some("i500")
    );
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
    assert!(held.iter().all(|l| l.recorded_activity_id.is_none()));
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
    assert_eq!(change.before[0].recorded_activity_id, None);
    assert_eq!(
        change.after[0].recorded_activity_id.as_deref(),
        Some("i500")
    );
    assert_eq!(change.after[0].text, "Hills");
    let held = list_week(&engine.db, MONDAY).unwrap();
    assert_eq!(held[0].recorded_activity_id.as_deref(), Some("i500"));

    assert_eq!(record("no-such-line", "i500").unwrap_err(), "no such line".into());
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
