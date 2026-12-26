//! The thresholds the library holds over time: what each stored activity was
//! scored against, the cycling eFTP, and the stored threshold pace readings.
//!
//! This read answers what the stored activities, wellness days and pace
//! snapshots already carry and stores nothing new. The figures the athlete set
//! by hand, each from its own day, are answered by `sport_settings`.

use rusqlite::{Connection, OptionalExtension, params};

use crate::persistence::fitness::derivations::pooled::{SYNC_PACE_WINDOW_DAYS, ftp_trend_over};
use crate::persistence::screens::THRESHOLD_SPORTS;
use crate::{
    FfiEftpWindow, FfiSportThresholdHistory, FfiThresholdChange, FfiThresholdField,
    FfiThresholdHistory, FfiThresholdLane, FfiThresholdPace, FfiThresholdPaceReading,
    FfiThresholdPaceSource,
};

const DAY_SECONDS: i64 = 86_400;

/// The pace families read, by the sport that names them.
const PACE_SPORTS: [&str; 2] = ["Run", "Swim"];

/// A window of whole days, either end open.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Window {
    oldest: Option<chrono::NaiveDate>,
    newest: Option<chrono::NaiveDate>,
}

impl Window {
    pub(crate) fn new(
        oldest: Option<chrono::NaiveDate>,
        newest: Option<chrono::NaiveDate>,
    ) -> Self {
        Self { oldest, newest }
    }

    /// The first second of the window.
    fn start(self) -> i64 {
        self.oldest.map_or(i64::MIN, midnight)
    }

    /// The last second of the window.
    fn end(self) -> i64 {
        self.newest
            .map_or(i64::MAX, |day| midnight(day) + DAY_SECONDS - 1)
    }
}

fn midnight(day: chrono::NaiveDate) -> i64 {
    day.and_hms_opt(0, 0, 0)
        .map_or(0, |t| t.and_utc().timestamp())
}

/// One stored value of a figure: the activity that carried it and when.
struct Reading {
    activity_id: String,
    date: i64,
    value: f64,
}

/// A figure's changes over `window`, from its readings oldest first.
///
/// A change is a reading that differs from the one before it, never a row an
/// activity. The value in force on the window's first day is the last reading
/// before it.
fn lane(field: FfiThresholdField, readings: &[Reading], window: Window) -> FfiThresholdLane {
    let (start, end) = (window.start(), window.end());
    let mut before: Option<f64> = None;
    let mut in_force = None;
    let mut changes = Vec::new();
    for reading in readings.iter().take_while(|r| r.date <= end) {
        if before != Some(reading.value) && reading.date >= start {
            changes.push(FfiThresholdChange {
                activity_id: reading.activity_id.clone(),
                date: reading.date as f64,
                before,
                after: reading.value,
            });
        }
        if reading.date < start {
            in_force = Some(reading.value);
        }
        before = Some(reading.value);
    }
    FfiThresholdLane {
        field,
        in_force,
        changes,
    }
}

/// The number at `path` of the stored body, when it is a positive number.
fn body_number(path: &str) -> String {
    format!(
        "CASE WHEN json_type(raw, '$.{path}') IN ('integer', 'real')
              AND json_extract(raw, '$.{path}') > 0
         THEN json_extract(raw, '$.{path}') END"
    )
}

/// The figures a body carries, in the order `Scored::figures` holds them, with
/// the body path each is read from.
const FIGURES: [(FfiThresholdField, &str); 3] = [
    (FfiThresholdField::Ftp, "icu_ftp"),
    (FfiThresholdField::ThresholdHr, "lthr"),
    (FfiThresholdField::MaxHr, "athlete_max_hr"),
];

/// A stored activity's sport and the figures its body carries.
struct Scored {
    activity_id: String,
    date: i64,
    sport: String,
    /// Functional threshold power, threshold heart rate, maximum heart rate.
    figures: [Option<f64>; 3],
}

/// Each stored activity's figures up to `until`, oldest first.
fn scored_figures(conn: &Connection, until: i64) -> rusqlite::Result<Vec<Scored>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT activity_id, date, json_extract(raw, '$.type'),
                {}, {}, {}
         FROM activity_bodies WHERE date <= ?1
         ORDER BY date ASC, activity_id ASC",
        body_number(FIGURES[0].1),
        body_number(FIGURES[1].1),
        body_number(FIGURES[2].1),
    ))?;
    let rows = stmt.query_map(params![until], |row| {
        Ok(Scored {
            activity_id: row.get(0)?,
            date: row.get(1)?,
            sport: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
            figures: [row.get(3)?, row.get(4)?, row.get(5)?],
        })
    })?;
    rows.collect()
}

fn sport_lanes(conn: &Connection, window: Window) -> Vec<FfiSportThresholdHistory> {
    let rows = scored_figures(conn, window.end()).unwrap_or_else(|e| {
        log::warn!("veloqrs: [threshold_history] activity read failed: {e}");
        Vec::new()
    });
    THRESHOLD_SPORTS
        .iter()
        .map(|sport| {
            let family = crate::sport::family_of(sport);
            let lanes = FIGURES
                .iter()
                .enumerate()
                .map(|(slot, (field, _))| {
                    let readings: Vec<Reading> = rows
                        .iter()
                        .filter(|row| family.contains(&row.sport.as_str()))
                        .filter_map(|row| {
                            row.figures[slot].map(|value| Reading {
                                activity_id: row.activity_id.clone(),
                                date: row.date,
                                value,
                            })
                        })
                        .collect();
                    lane(*field, &readings, window)
                })
                .collect();
            FfiSportThresholdHistory {
                sport: (*sport).to_string(),
                lanes,
            }
        })
        .collect()
}

/// A figure an activity was scored against, and the reading before it.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiScoredAgainst {
    pub field: FfiThresholdField,
    pub before: f64,
    pub after: f64,
}

/// What one activity was scored against that differs from the last earlier
/// reading of the same figure in its sport family.
///
/// Reads the activity's own body and, for each figure it carries, the newest
/// earlier reading, so it never parses the library. Readings order as the full
/// read orders them (date, then id) and a figure with no earlier reading or no
/// change answers nothing.
pub(crate) fn scored_against(conn: &Connection, activity_id: &str) -> Vec<FfiScoredAgainst> {
    scored_against_read(conn, activity_id).unwrap_or_else(|e| {
        log::warn!("veloqrs: [threshold_history] scored-against read failed: {e}");
        Vec::new()
    })
}

fn scored_against_read(
    conn: &Connection,
    activity_id: &str,
) -> rusqlite::Result<Vec<FfiScoredAgainst>> {
    let own = conn
        .prepare_cached(&format!(
            "SELECT date, json_extract(raw, '$.type'), {}, {}, {}
             FROM activity_bodies WHERE activity_id = ?1",
            body_number(FIGURES[0].1),
            body_number(FIGURES[1].1),
            body_number(FIGURES[2].1),
        ))?
        .query_row(params![activity_id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                [row.get(2)?, row.get(3)?, row.get(4)?],
            ))
        })
        .optional()?;
    let Some((date, sport, figures)) = own else {
        return Ok(Vec::new());
    };
    let figures: [Option<f64>; 3] = figures;
    let in_a_lane = THRESHOLD_SPORTS
        .iter()
        .any(|lane| crate::sport::family_of(lane).contains(&sport.as_str()));
    if !in_a_lane {
        return Ok(Vec::new());
    }
    let family = crate::sport::sql_list(&crate::sport::family_of(&sport));
    let mut out = Vec::new();
    for (slot, (field, path)) in FIGURES.iter().enumerate() {
        let Some(after) = figures[slot] else { continue };
        let value = body_number(path);
        let before: Option<f64> = conn
            .prepare_cached(&format!(
                "SELECT {value} AS v FROM activity_bodies
                 WHERE (date < ?1 OR (date = ?1 AND activity_id < ?2))
                   AND json_extract(raw, '$.type') IN ({family})
                   AND v IS NOT NULL
                 ORDER BY date DESC, activity_id DESC LIMIT 1"
            ))?
            .query_row(params![date, activity_id], |row| row.get(0))
            .optional()?;
        if let Some(before) = before.filter(|before| *before != after) {
            out.push(FfiScoredAgainst {
                field: *field,
                before,
                after,
            });
        }
    }
    Ok(out)
}

/// The day the first stored wellness row falls on, which is how far back
/// "the whole library" reaches for the estimates.
fn first_wellness_day(conn: &Connection) -> Option<chrono::NaiveDate> {
    let first: Option<String> = conn
        .query_row("SELECT MIN(date) FROM wellness", [], |row| row.get(0))
        .ok()?;
    chrono::NaiveDate::parse_from_str(&first?, "%Y-%m-%d").ok()
}

/// The cycling eFTP over the window, from the one function the Fitness screen's
/// trend is read with.
fn eftp_window(conn: &Connection, window: Window, today: chrono::NaiveDate) -> FfiEftpWindow {
    let newest = window.newest.unwrap_or(today);
    let oldest = window
        .oldest
        .or_else(|| first_wellness_day(conn))
        .unwrap_or(newest);
    let lookback = (newest - oldest).num_days().max(0);
    let trend = ftp_trend_over(conn, &newest.format("%Y-%m-%d").to_string(), lookback);
    let (first, last) = (midnight(oldest), midnight(newest));
    let mut history = Vec::new();
    let mut history_days = Vec::new();
    for (point, day) in trend.history.into_iter().zip(trend.history_days) {
        if (first..=last).contains(&(point.date as i64)) {
            history.push(point);
            history_days.push(day);
        }
    }
    let (from, to) = (first as f64, window.end() as f64);
    FfiEftpWindow {
        history,
        history_days,
        changes: trend
            .changes
            .into_iter()
            .filter(|change| change.date >= from && change.date <= to)
            .collect(),
        coverage: crate::persistence::wellness::pooled::coverage(
            conn,
            &oldest.format("%Y-%m-%d").to_string(),
            &newest.format("%Y-%m-%d").to_string(),
        ),
    }
}

/// The stored critical speeds of the running and swimming families inside the
/// window, oldest first.
fn pace_readings(conn: &Connection, window: Window) -> Vec<FfiThresholdPaceReading> {
    let mut readings = Vec::new();
    for sport in PACE_SPORTS {
        let family = crate::sport::sql_list(&crate::sport::family_of(sport));
        let Ok(mut stmt) = conn.prepare(&format!(
            "SELECT date, critical_speed FROM pace_history
             WHERE sport_type IN ({family}) AND window_days = {SYNC_PACE_WINDOW_DAYS}
               AND date BETWEEN ?1 AND ?2 AND critical_speed > 0
             ORDER BY date ASC"
        )) else {
            continue;
        };
        let Ok(rows) = stmt.query_map(params![window.start(), window.end()], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, f64>(1)?))
        }) else {
            continue;
        };
        let text: fn(f64, bool) -> String = if crate::sport::is_swimming(sport) {
            crate::units::format_swim_pace
        } else {
            crate::units::format_pace_compact
        };
        readings.extend(rows.flatten().map(|(date, speed)| FfiThresholdPaceReading {
            sport: sport.to_string(),
            date: date as f64,
            pace: FfiThresholdPace {
                speed,
                source: FfiThresholdPaceSource::Stored,
                metric_text: text(speed, true),
                imperial_text: text(speed, false),
            },
        }));
    }
    readings.sort_by(|a, b| a.date.total_cmp(&b.date));
    readings
}

/// The thresholds over `window`, as of `today`.
pub(crate) fn threshold_history(
    conn: &Connection,
    window: Window,
    today: chrono::NaiveDate,
) -> FfiThresholdHistory {
    let activity_coverage = crate::persistence::activities::pooled::period_coverage(
        conn,
        window.start().max(0),
        window.end(),
    );
    FfiThresholdHistory {
        sports: sport_lanes(conn, window),
        eftp: eftp_window(conn, window, today),
        threshold_paces: pace_readings(conn, window),
        activity_coverage,
        complete_from: crate::persistence::activities::pooled::period_complete_from(
            conn,
            window.start().max(0),
            window.end(),
        )
        .map(|day| day.format("%Y-%m-%d").to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::RangeCoverage;
    use crate::persistence::PersistentEngine;
    use chrono::NaiveDate;

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn at(text: &str) -> i64 {
        midnight(day(text)) + 8 * 3600
    }

    fn open() -> PersistentEngine {
        PersistentEngine::in_memory().unwrap()
    }

    fn store(engine: &mut PersistentEngine, id: &str, date: &str, body: &str) {
        engine
            .upsert_activity_bodies(&[(id.to_string(), at(date), body.to_string())])
            .unwrap();
    }

    fn ride(engine: &mut PersistentEngine, id: &str, date: &str, ftp: u32) {
        store(
            engine,
            id,
            date,
            &format!(r#"{{"id":"{id}","type":"Ride","icu_ftp":{ftp}}}"#),
        );
    }

    fn ftp_lane(history: &FfiThresholdHistory, sport: &str) -> FfiThresholdLane {
        history
            .sports
            .iter()
            .find(|s| s.sport == sport)
            .unwrap()
            .lanes
            .iter()
            .find(|l| l.field == FfiThresholdField::Ftp)
            .unwrap()
            .clone()
    }

    fn read(
        engine: &PersistentEngine,
        oldest: Option<&str>,
        newest: Option<&str>,
    ) -> FfiThresholdHistory {
        threshold_history(
            &engine.db,
            Window::new(oldest.map(day), newest.map(day)),
            day("2026-03-01"),
        )
    }

    fn three_rides() -> PersistentEngine {
        let mut engine = open();
        ride(&mut engine, "a", "2026-01-05", 200);
        ride(&mut engine, "b", "2026-01-12", 200);
        ride(&mut engine, "c", "2026-01-19", 215);
        engine
    }

    /// Scenario: rides scored at FTP 200, 200 and 215.
    ///
    /// Expected behaviour: two change points, not one row an activity, the
    /// second with the value before it and the activity that first carried it.
    #[test]
    fn a_change_point_is_where_the_value_differs_from_the_one_before() {
        let lane = ftp_lane(&read(&three_rides(), None, None), "Ride");

        assert_eq!(lane.in_force, None);
        assert_eq!(lane.changes.len(), 2);
        assert_eq!(lane.changes[0].activity_id, "a");
        assert_eq!(
            (lane.changes[0].before, lane.changes[0].after),
            (None, 200.0)
        );
        assert_eq!(lane.changes[1].activity_id, "c");
        assert_eq!(
            (lane.changes[1].before, lane.changes[1].after),
            (Some(200.0), 215.0)
        );
    }

    /// Scenario: the window starts after the first ride.
    ///
    /// Expected behaviour: the value in force is the one the last earlier ride
    /// carried, and only the later change is listed.
    #[test]
    fn a_window_starting_late_answers_the_value_in_force() {
        let lane = ftp_lane(&read(&three_rides(), Some("2026-01-08"), None), "Ride");

        assert_eq!(lane.in_force, Some(200.0));
        assert_eq!(lane.changes.len(), 1);
        assert_eq!(lane.changes[0].activity_id, "c");
    }

    /// The window's last day is inclusive and later rides are not read.
    #[test]
    fn a_window_ending_early_leaves_later_changes_out() {
        let lane = ftp_lane(&read(&three_rides(), None, Some("2026-01-12")), "Ride");

        assert_eq!(lane.changes.len(), 1);
        assert_eq!(lane.changes[0].activity_id, "a");
    }

    #[test]
    fn a_sport_whose_activities_carry_no_figure_answers_none() {
        let mut engine = three_rides();
        store(&mut engine, "r", "2026-01-06", r#"{"id":"r","type":"Run"}"#);
        store(
            &mut engine,
            "z",
            "2026-01-07",
            r#"{"id":"z","type":"Run","icu_ftp":0,"lthr":"fast"}"#,
        );

        let history = read(&engine, None, None);
        let run = history.sports.iter().find(|s| s.sport == "Run").unwrap();

        assert!(
            run.lanes
                .iter()
                .all(|l| l.in_force.is_none() && l.changes.is_empty())
        );
    }

    /// Each sport family reads its own activities: a run's heart rate is not
    /// the ride's, and a virtual ride is a ride.
    #[test]
    fn heart_rate_figures_are_read_per_sport_family() {
        let mut engine = open();
        store(
            &mut engine,
            "v",
            "2026-01-05",
            r#"{"id":"v","type":"VirtualRide","lthr":160,"athlete_max_hr":185}"#,
        );
        store(
            &mut engine,
            "r",
            "2026-01-06",
            r#"{"id":"r","type":"Run","lthr":170,"athlete_max_hr":195}"#,
        );

        let history = read(&engine, None, None);
        let value = |sport: &str, field| {
            history
                .sports
                .iter()
                .find(|s| s.sport == sport)
                .unwrap()
                .lanes
                .iter()
                .find(|l| l.field == field)
                .unwrap()
                .changes
                .iter()
                .map(|c| c.after)
                .collect::<Vec<_>>()
        };

        assert_eq!(value("Ride", FfiThresholdField::ThresholdHr), vec![160.0]);
        assert_eq!(value("Ride", FfiThresholdField::MaxHr), vec![185.0]);
        assert_eq!(value("Run", FfiThresholdField::ThresholdHr), vec![170.0]);
        assert_eq!(value("Run", FfiThresholdField::MaxHr), vec![195.0]);
    }

    fn wellness_with_eftp(engine: &mut PersistentEngine, date: &str, eftp: f64) {
        engine
            .upsert_wellness(&[crate::persistence::wellness::WellnessRow {
                date: date.to_string(),
                ctl: None,
                atl: None,
                ramp_rate: None,
                hrv: None,
                resting_hr: None,
                weight: None,
                sleep_secs: None,
                sleep_score: None,
                soreness: None,
                fatigue: None,
                stress: None,
                mood: None,
                motivation: None,
                raw: Some(format!(
                    r#"{{"sportInfo":[{{"type":"Ride","eftp":{eftp}}}]}}"#
                )),
            }])
            .unwrap();
    }

    /// Scenario: estimates on three days, the window holding two.
    ///
    /// Expected behaviour: the estimates inside the window are answered,
    /// matching the Fitness trend for the same days, and the one outside is not.
    #[test]
    fn the_eftp_of_the_window_is_the_fitness_trends_over_the_same_days() {
        let mut engine = open();
        wellness_with_eftp(&mut engine, "2026-01-01", 230.0);
        wellness_with_eftp(&mut engine, "2026-02-10", 236.0);
        wellness_with_eftp(&mut engine, "2026-02-20", 241.0);

        let window = read(&engine, Some("2026-02-01"), Some("2026-02-28"));
        let trend = ftp_trend_over(&engine.db, "2026-02-28", 27);

        assert_eq!(window.eftp.history_days, vec!["2026-02-10", "2026-02-20"]);
        let kept: Vec<_> = trend
            .history
            .iter()
            .filter(|p| p.date >= midnight(day("2026-02-01")) as f64)
            .map(|p| p.value)
            .collect();
        assert_eq!(
            window
                .eftp
                .history
                .iter()
                .map(|p| p.value)
                .collect::<Vec<_>>(),
            kept
        );
        assert_eq!(window.eftp.coverage, RangeCoverage::Loaded);
    }

    #[test]
    fn the_activities_that_moved_the_eftp_are_listed_only_inside_the_window() {
        let engine = open();
        for (id, date, eftp) in [("a", "2026-01-05", 230.0), ("b", "2026-02-10", 236.0)] {
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics
                     (activity_id, name, date, distance, moving_time, elapsed_time,
                      elevation_gain, sport_type) VALUES (?, ?, ?, 0, 0, 0, 0, 'Ride')",
                    params![id, id, at(date)],
                )
                .unwrap();
            engine.set_eftp_change(id, at(date), eftp, 3.0, id).unwrap();
        }

        let window = read(&engine, Some("2026-02-01"), None);

        assert_eq!(
            window
                .eftp
                .changes
                .iter()
                .map(|c| c.activity_id.as_str())
                .collect::<Vec<_>>(),
            vec!["b"]
        );
    }

    /// Scenario: pace snapshots on three days, two inside the window.
    ///
    /// Expected behaviour: the readings inside are answered with their source
    /// and text, and a 42-day window only: other windows' rows are another
    /// reading of the same figure.
    #[test]
    fn a_stored_threshold_pace_reading_inside_the_window_carries_its_source() {
        let engine = open();
        for (date, sport, speed, window_days) in [
            ("2026-01-01", "Run", 3.5, 42),
            ("2026-02-10", "Run", 3.8, 42),
            ("2026-02-12", "Run", 3.9, 365),
            ("2026-02-15", "Swim", 1.2, 42),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO pace_history (date, sport_type, critical_speed, window_days)
                     VALUES (?, ?, ?, ?)",
                    params![at(date), sport, speed, window_days],
                )
                .unwrap();
        }

        let history = read(&engine, Some("2026-02-01"), Some("2026-02-28"));
        let got: Vec<_> = history
            .threshold_paces
            .iter()
            .map(|r| (r.sport.as_str(), r.pace.speed, r.pace.source))
            .collect();

        assert_eq!(
            got,
            vec![
                ("Run", 3.8, FfiThresholdPaceSource::Stored),
                ("Swim", 1.2, FfiThresholdPaceSource::Stored),
            ]
        );
        assert!(!history.threshold_paces[0].pace.metric_text.is_empty());
    }

    fn owed_row(engine: &PersistentEngine, id: &str, local: &str) {
        engine
            .db
            .execute(
                "INSERT INTO activity_census (athlete_id, intervals_id, start_date_local, icu_sync_date) VALUES ('i1', ?1, ?2, 'v1')",
                rusqlite::params![id, local],
            )
            .expect("owed row");
    }

    /// Scenario: a census library with owed rows on 3 and 10 March, read over all of March.
    ///
    /// Expected behaviour: the list is complete from the day after the newest owed row, and a
    /// window with no owed row names no day.
    #[test]
    fn a_census_window_is_complete_from_the_day_after_its_newest_owed_row() {
        let _serial = crate::test_globals::serial_global_state();
        let engine = open();
        engine.sign_in_for_test("i1").expect("athlete");
        owed_row(&engine, "x", "2026-03-03T07:00:00");
        owed_row(&engine, "y", "2026-03-10T07:00:00");
        let march = read(&engine, Some("2026-03-01"), Some("2026-03-31"));
        assert_eq!(march.complete_from.as_deref(), Some("2026-03-11"));
        let april = read(&engine, Some("2026-04-01"), Some("2026-04-30"));
        assert_eq!(april.complete_from, None);
    }

    /// Scenario: a library with no remote source holding one ride.
    ///
    /// Expected behaviour: nothing is owed, so no day is named.
    #[test]
    fn a_library_with_no_remote_source_names_no_complete_day() {
        let mut engine = open();
        ride(&mut engine, "a", "2026-01-05", 200);
        assert_eq!(read(&engine, None, None).complete_from, None);
    }

    /// Scenario: a Garmin library whose backfill cursor sits on 10 December.
    ///
    /// Expected behaviour: the list is complete from the cursor, and from nowhere once the
    /// backfill is done.
    #[test]
    fn a_garmin_window_is_complete_from_its_backfill_cursor() {
        let engine = open();
        crate::persistence::library_sources::add(
            &engine.db,
            crate::persistence::library_sources::FfiSourceKind::Garmin,
            Some(crate::persistence::library_sources::FfiSourceScheme::PersonalKey),
            None,
            1,
        )
        .expect("the Garmin source");
        let set = |key: &str, value: &str| {
            crate::persistence::library_sources::cursor_set(
                &engine.db,
                crate::persistence::library_sources::FfiSourceKind::Garmin,
                key,
                value,
                1,
            )
            .expect("the checkpoint");
        };
        set(crate::net::garmin::pull::CURSOR, "2026-12-10");
        let history = read(&engine, Some("2026-12-01"), Some("2026-12-31"));
        assert_eq!(history.complete_from.as_deref(), Some("2026-12-10"));
        let later = read(&engine, Some("2026-12-14"), Some("2026-12-31"));
        assert_eq!(later.complete_from, None);
        set(crate::net::garmin::pull::BACKFILL_DONE, "1");
        assert_eq!(read(&engine, Some("2026-12-01"), None).complete_from, None);
    }
}
