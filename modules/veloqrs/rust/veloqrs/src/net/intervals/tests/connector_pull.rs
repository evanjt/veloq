//! Scenario: a coming session changed on the calendar is pulled onto the
//! athlete's own entry.
//!
//! Expected behaviour: each pulled field lands on the entry, nothing else
//! moves, and the entry sends back exactly what the calendar holds, so a
//! second pass owes nothing.

use super::{Context, divide, event_of, line_pulled, remote_of};
use crate::net::exchange::Fields;
use crate::persistence::week_plan::{WeekPlanKind, WeekPlanLine};
use serde_json::{Value, json};

fn session() -> WeekPlanLine {
    WeekPlanLine {
        id: "line-1".to_owned(),
        week: "2026-06-15".to_owned(),
        day: Some("2026-06-18".to_owned()),
        sport: "Ride".to_owned(),
        text: "Tempo".to_owned(),
        saved_workout_id: None,
        saved_workout_name: None,
        copied_from_activity_id: None,
        activity_ids: Vec::new(),
        steps: Vec::new(),
        follow: false,
        lines: Vec::new(),
        bar: Vec::new(),
        kind: WeekPlanKind::Session,
        end_day: None,
        starts_at: Some("06:30".to_owned()),
        planned_seconds: Some(3600.0),
        planned_metres: None,
        target_load: None,
        note: "Keep it easy".to_owned(),
        workout_id: None,
        workout: None,
        priority: None,
        goal_seconds: None,
        series_id: None,
        only_in_veloq: false,
        position: 0,
        created_at: 0.0,
        updated_at: 0.0,
    }
}

fn sent(line: &WeekPlanLine) -> Fields {
    event_of(line, Context::default()).entry.fields
}

#[test]
fn test_renamed_session_reads_the_new_name_and_sends_nothing_more() {
    let line = session();
    let mut there = sent(&line);
    there.insert("name".to_owned(), json!("Threshold"));
    there.insert("start_date_local".to_owned(), json!("2026-06-21T07:15:00"));
    there.insert("moving_time".to_owned(), json!(2700));
    there.insert("type".to_owned(), json!("Run"));
    there.insert(
        "description".to_owned(),
        json!("Felt flat\n\n- 10m 70%\n- 5m 90%"),
    );

    let pulled = line_pulled(&line, &there);
    assert_eq!(pulled.line.text, "Threshold");
    assert_eq!(pulled.line.day.as_deref(), Some("2026-06-21"));
    assert_eq!(pulled.line.week, "2026-06-15");
    assert_eq!(pulled.line.starts_at.as_deref(), Some("07:15"));
    assert_eq!(pulled.line.planned_seconds, Some(2700.0));
    assert_eq!(pulled.line.sport, "Run");
    assert_eq!(pulled.line.note, "Felt flat");
    assert_eq!(pulled.steps.as_deref(), Some("- 10m 70%\n- 5m 90%"));

    // What the entry now sends reads back the same, bar the steps' own fields.
    let again = sent(&pulled.line);
    for key in ["name", "start_date_local", "moving_time", "type"] {
        assert_eq!(again.get(key), there.get(key), "{key}");
    }
}

#[test]
fn test_pull_moves_the_week_and_clears_what_the_calendar_cleared() {
    let mut line = session();
    line.planned_seconds = Some(3600.0);
    let mut there = Fields::new();
    there.insert("start_date_local".to_owned(), json!("2026-06-22T00:00:00"));
    there.insert("moving_time".to_owned(), Value::Null);
    let pulled = line_pulled(&line, &there);
    assert_eq!(pulled.line.week, "2026-06-22");
    assert_eq!(pulled.line.day.as_deref(), Some("2026-06-22"));
    assert_eq!(pulled.line.starts_at, None);
    assert_eq!(pulled.line.planned_seconds, None);
    assert_eq!(pulled.line.text, "Tempo");
}

/// A line read back holds its last day, which a start moved there with no end
/// named moves with it, so the plan takes the line.
#[test]
fn test_a_start_moved_with_no_end_keeps_the_line_as_many_days_long() {
    let cases: [(Option<&str>, &str, Option<&str>, Option<&str>); 4] = [
        (
            Some("2026-06-18"),
            "2026-06-21T07:30:00",
            None,
            Some("2026-06-21"),
        ),
        (
            Some("2026-06-20"),
            "2026-06-19T00:00:00",
            None,
            Some("2026-06-21"),
        ),
        (None, "2026-06-21T00:00:00", None, None),
        (
            Some("2026-06-18"),
            "2026-06-21T00:00:00",
            Some("2026-06-24T00:00:00"),
            Some("2026-06-23"),
        ),
    ];
    for (end_day, start, end, want) in cases {
        let mut line = session();
        line.end_day = end_day.map(str::to_owned);
        let mut there = Fields::new();
        there.insert("start_date_local".to_owned(), json!(start));
        if let Some(end) = end {
            there.insert("end_date_local".to_owned(), json!(end));
        }
        let pulled = line_pulled(&line, &there);
        assert_eq!(
            pulled.line.end_day.as_deref(),
            want,
            "{end_day:?} to {start}"
        );
    }
}

#[test]
fn test_description_with_words_among_steps_changes_neither_note_nor_steps() {
    let line = session();
    let mut there = Fields::new();
    there.insert(
        "description".to_owned(),
        json!("- 10m 70%\nwords between\n- 5m 90%"),
    );
    let pulled = line_pulled(&line, &there);
    assert_eq!(pulled.line.note, "Keep it easy");
    assert_eq!(pulled.steps, None);
}

/// Where a description's steps begin and whether words among them are a
/// heading: one line set apart above a step, as the server's blocks are.
#[test]
fn test_description_divides_only_around_headings_set_apart() {
    let cases: [(&str, Option<(&str, &str)>); 6] = [
        (
            "Warmup\n- 10m 60%\n\n3x\n- 4m 100%\n- 2m 50%\n\nCooldown\n- 10m 60%",
            Some((
                "",
                "Warmup\n- 10m 60%\n\n3x\n- 4m 100%\n- 2m 50%\n\nCooldown\n- 10m 60%",
            )),
        ),
        (
            "Legs heavy\n\nMain set\n- 10m 70%\n\nEasy home\n- 5m 50%",
            Some(("Legs heavy", "Main set\n- 10m 70%\n\nEasy home\n- 5m 50%")),
        ),
        ("- 10m 70%\nwords between\n- 5m 90%", None),
        ("- 10m 70%\n\nwords after\n\n- 5m 90%", None),
        ("- 10m 70%\nlast words", None),
        ("Only words", Some(("Only words", ""))),
    ];
    for (description, expected) in cases {
        let divided = divide(description).map(|d| (d.note, d.steps));
        let expected = expected.map(|(note, steps)| (note.to_owned(), steps.to_owned()));
        assert_eq!(divided, expected, "{description:?}");
    }
}

#[test]
fn test_bulleted_note_reads_back_as_the_athlete_wrote_it() {
    let mut line = session();
    line.note = "- first\n- second".to_owned();
    let there = sent(&line);
    let read = remote_of(&json!({
        "id": 7,
        "description": there["description"],
    }))
    .unwrap();
    let pulled = line_pulled(&line, &read.fields);
    assert_eq!(pulled.line.note, "- first\n- second");
}
