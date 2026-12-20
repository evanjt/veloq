//! A released library replayed through the push one activity at a time, in
//! date order, with every finding checked against the screens its tap opens.
//!
//! Scenario: the library a 0.3.8 build wrote is opened, cut over and its laps
//! timed, then frozen. Every activity's own rows are taken out and given back
//! one activity at a time, oldest first, with the wellness and pace rows up to
//! its day, so each push is built from exactly what the library held when that
//! activity arrived. The push is resolved and posted as the handler posts it,
//! milestone mark included, and then the screens are read at the same instant:
//! the activity screen, the route and section screens filtered to the
//! activity's sport over all history, and the fitness screen's eFTP steps and
//! pace trend.
//!
//! Expected behaviour: every claim the push makes is a claim the opened screen
//! makes, with the same number, and a push that claims nothing is made for an
//! activity whose screens show nothing worth one. Every rung fires at least
//! once and at least three sports claim something, so the oracle cannot pass by
//! saying nothing.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use rusqlite::{Connection, params};
use tempfile::TempDir;

use super::preferences::{NotificationGate, NotificationTypes};
use super::{Highlight, Templates, notification_with_summary, record_milestone};
use crate::persistence::sections::lap_curves::pooled::CurveRead;

const FIXTURE: &str = include_str!("../../tests/fixtures/v12_demo.sql");

/// Every third ride steps the accepted eFTP, alternately past the milestone
/// and under it, so a step under it is seen not to be announced and a step
/// past it is seen on a ride that set no record.
const EFTP_STEP_EVERY: usize = 3;
const EFTP_STEPS: [f64; 2] = [6.0, 2.0];
const EFTP_START: f64 = 250.0;

/// Each day a run or a swim is recorded, its critical speed snapshot steps,
/// alternately past the deadband and under it, and names the day's activity
/// when it is the only one of its sport, so a step under the deadband is seen
/// not to be announced and a day of two activities is seen to name neither.
const PACE_START_MPS: [(&str, f64); 2] = [("Run", 2.5), ("Swim", 1.0)];
const PACE_STEPS_MPS: [f64; 2] = [0.05, 0.01];

/// What the ride's own body names as its eFTP, a per-activity estimate the
/// accepted figure is not always equal to.
const BODY_EFTP_OFFSET: f64 = -3.0;

/// The settled library every variant starts from.
struct Frozen {
    _dir: TempDir,
    path: PathBuf,
}

static FROZEN: OnceLock<Frozen> = OnceLock::new();

/// The settled library, built once per process. The caller holds the crate's
/// serial lock, since the build points the process-wide engine at it.
fn frozen() -> &'static Path {
    &FROZEN.get_or_init(freeze).path
}

fn freeze() -> Frozen {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    Connection::open(&path)
        .expect("open the fixture")
        .execute_batch(FIXTURE)
        .expect("replay the fixture");
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init(
            path.to_string_lossy().into_owned()
        ),
        "the released library opens"
    );
    settle_cutover();
    crate::persistence::clear_persistent_engine();

    // The writes go through an engine of the test's own, the process-wide one
    // having let the library go.
    let mut engine = crate::persistence::PersistentEngine::new(&path.to_string_lossy())
        .expect("reopen the settled library");
    time_streams_on_the_track(&mut engine);
    engine.backfill_section_performance_cache();
    let mut eftp = EFTP_START;
    for (n, (id, date)) in rides_oldest_first(&engine.db)
        .iter()
        .skip(1)
        .step_by(EFTP_STEP_EVERY)
        .enumerate()
    {
        let delta = EFTP_STEPS[n % EFTP_STEPS.len()];
        eftp += delta;
        engine
            .set_eftp_change(id, *date, eftp, delta, id)
            .expect("the eFTP step");
    }
    store_a_strength_session(&engine);
    drop(engine);

    let conn = Connection::open(&path).expect("open the settled library");
    overlay(&conn);
    let visible: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sections WHERE disabled = 0 AND superseded_by IS NULL",
            [],
            |row| row.get(0),
        )
        .expect("count sections");
    let timed: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM section_activities WHERE lap_time IS NOT NULL",
            [],
            |row| row.get(0),
        )
        .expect("count laps");
    assert!(visible > 0, "the cutover left no visible section");
    assert!(
        timed > 0,
        "no lap is timed, so no section claim can be judged"
    );
    drop(conn);
    Frozen { _dir: dir, path }
}

/// Let the cutover the released library owes run to its end: opening the
/// library starts it, and a run that has not started yet is started here.
fn settle_cutover() {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(300);
    loop {
        while crate::persistence::cutover::cutover_running() {
            assert!(
                std::time::Instant::now() < deadline,
                "the cutover did not settle"
            );
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if !crate::persistence::cutover::cutover_pending() {
            break;
        }
        match crate::persistence::cutover::run_cutover() {
            Ok(crate::persistence::cutover::CutoverOutcome::Completed(_)) => break,
            Err(_) => continue,
            other => panic!("the cutover did not complete: {other:?}"),
        }
    }
    crate::test_globals::wait_for_detection_workers();
    crate::test_globals::wait_for_regroup_workers();
    assert!(
        !crate::persistence::cutover::cutover_pending(),
        "the cutover is still owed"
    );
}

/// Every 0.3.x stored the raw time series, which is not in the track's index
/// space and times no lap. A sync replaces it with one sample per track point;
/// this stretches the stored series onto the track the same way.
fn time_streams_on_the_track(engine: &mut crate::persistence::PersistentEngine) {
    let ids: Vec<String> = engine
        .db
        .prepare("SELECT activity_id FROM time_streams ORDER BY activity_id")
        .expect("prepare")
        .query_map([], |row| row.get(0))
        .expect("query")
        .collect::<Result<_, _>>()
        .expect("ids");
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let streams =
        crate::persistence::sections::track_pool::load_time_streams_chunked(&engine.db, &refs);
    let mut kept = Vec::new();
    let mut flat = Vec::new();
    let mut offsets = Vec::new();
    for id in &ids {
        let (Some(times), Some(track)) = (streams.get(id), engine.get_gps_track(id)) else {
            continue;
        };
        if times.len() < 2 || track.len() < 2 {
            continue;
        }
        offsets.push(flat.len() as u32);
        let last = (times.len() - 1) as f64;
        let span = (track.len() - 1) as f64;
        flat.extend((0..track.len()).map(|i| times[(i as f64 * last / span).round() as usize]));
        kept.push(id.clone());
    }
    let stored = engine.store_time_streams_flat(&kept, &flat, &offsets);
    assert!(!stored.is_empty(), "no time stream was stored on its track");
}

/// Cycling activities with metrics, oldest first, with their dates.
fn rides_oldest_first(conn: &Connection) -> Vec<(String, i64)> {
    let rows: Vec<(String, String, i64)> = conn
        .prepare(
            "SELECT activity_id, sport_type, date FROM activity_metrics ORDER BY date, activity_id",
        )
        .expect("prepare")
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .expect("query")
        .collect::<Result<_, _>>()
        .expect("rows");
    rows.into_iter()
        .filter(|(_, sport, _)| crate::sport::is_cycling(sport))
        .map(|(id, _, date)| (id, date))
        .collect()
}

/// The library's one strength session, given the sets it was logged with.
fn store_a_strength_session(engine: &crate::persistence::PersistentEngine) {
    let id: String = engine
        .db
        .query_row(
            "SELECT activity_id FROM activity_metrics WHERE sport_type = 'WeightTraining'",
            [],
            |row| row.get(0),
        )
        .expect("the strength session");
    // Squat, bench press and curl, as the FIT exercise categories.
    let sets: Vec<crate::fit::FitExerciseSet> = [(28u16, 80.0, 8u16), (0, 60.0, 10), (7, 14.0, 12)]
        .iter()
        .cycle()
        .take(9)
        .enumerate()
        .map(
            |(order, (category, weight, reps))| crate::fit::FitExerciseSet {
                set_order: order as u32,
                exercise_category: *category,
                exercise_name: None,
                set_type: 0,
                repetitions: Some(*reps),
                weight_kg: Some(*weight),
                duration_secs: None,
                start_time: None,
                corrected_from: None,
            },
        )
        .collect();
    engine.store_exercise_sets(&id, &sets).expect("the sets");
}

/// What the released library lacks and a current one carries: bodies naming
/// each stepped ride's own eFTP, run and swim pace snapshots that name the
/// activity that moved them, one section direction timed only by estimate, and one section
/// the athlete made their own.
fn overlay(conn: &Connection) {
    for (id, date, eftp) in conn
        .prepare("SELECT activity_id, date, eftp FROM eftp_changes")
        .expect("prepare")
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, f64>(2)?,
            ))
        })
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("steps")
    {
        let mut body = serde_json::json!({
            "id": id,
            "type": "Ride",
            "icu_ftp": eftp + BODY_EFTP_OFFSET,
        });
        body[crate::persistence::fitness::ride_metrics::FTP_BASIS_KEY] =
            serde_json::Value::from(crate::persistence::fitness::ride_metrics::FTP_BASIS_ESTIMATE);
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            params![id, date, body.to_string()],
        )
        .expect("the body");
    }

    for (sport, start) in PACE_START_MPS {
        let days: Vec<(i64, i64, String)> = conn
            .prepare(
                "SELECT date - date % 86400, COUNT(*), MIN(activity_id) FROM activity_metrics
                 WHERE sport_type = ?1 GROUP BY 1 ORDER BY 1",
            )
            .expect("prepare")
            .query_map([sport], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .expect("query")
            .collect::<Result<_, _>>()
            .expect("days");
        let mut speed = start;
        for (step, (day, count, only)) in days.into_iter().enumerate() {
            speed += PACE_STEPS_MPS[step % PACE_STEPS_MPS.len()];
            let by = (count == 1).then_some(only);
            conn.execute(
                "INSERT OR REPLACE INTO pace_history
                     (date, sport_type, critical_speed, d_prime, r2, window_days, activity_id)
                 VALUES (?1, ?2, ?3, 200.0, 0.98, 42, ?4)",
                params![day, sport, speed, by],
            )
            .expect("the snapshot");
        }
    }

    // A route ridden six times or more is recorded at its representative's
    // length every time, so its attempts are comparable and its trend can
    // move.
    conn.execute(
        "UPDATE activity_metrics SET distance = (
             SELECT rep.distance FROM activity_matches am
             JOIN route_groups g ON g.id = am.route_id
             JOIN activity_metrics rep ON rep.activity_id = g.representative_id
             WHERE am.activity_id = activity_metrics.activity_id)
         WHERE activity_id IN (
             SELECT activity_id FROM activity_matches WHERE route_id IN (
                 SELECT route_id FROM activity_matches GROUP BY route_id HAVING COUNT(*) >= 6))",
        [],
    )
    .expect("one length per route");

    // The reverse laps of the run section run most in that direction, every
    // one projected past the gate, so its record stands on estimates alone.
    let estimated: String = conn
        .query_row(
            "SELECT sa.section_id FROM section_activities sa
             JOIN activity_metrics m ON m.activity_id = sa.activity_id
             WHERE sa.direction = 'reverse' AND sa.lap_time IS NOT NULL AND m.sport_type = 'Run'
             GROUP BY sa.section_id HAVING COUNT(DISTINCT sa.activity_id) >= 2
             ORDER BY COUNT(*) DESC, sa.section_id LIMIT 1",
            [],
            |row| row.get(0),
        )
        .expect("a run section ridden both ways by two runs or more");
    conn.execute(
        "UPDATE section_activities SET projected_m = 40.0
         WHERE section_id = ?1 AND direction = 'reverse'",
        [estimated],
    )
    .expect("estimate the direction");

    // The ride section with the most timed laps becomes the athlete's own,
    // drawn from its representative.
    let owned = conn
        .execute(
            "UPDATE sections SET section_type = 'custom', is_user_defined = 1,
                source_activity_id = representative_activity_id
         WHERE id = (SELECT sa.section_id FROM section_activities sa
                     JOIN sections s ON s.id = sa.section_id
                     WHERE sa.lap_time IS NOT NULL AND s.sport_type = 'Ride'
                     GROUP BY sa.section_id ORDER BY COUNT(*) DESC, sa.section_id LIMIT 1)",
            [],
        )
        .expect("own a section");
    assert_eq!(
        owned, 1,
        "no ride section has a timed lap to make the athlete's own"
    );
}

// ============================================================================
// The replay
// ============================================================================

/// Rows an activity owns, taken out before the replay and given back when it
/// arrives.
const BY_ACTIVITY: [&str; 6] = [
    "activity_metrics",
    "section_activities",
    "activity_matches",
    "exercise_sets",
    "activity_bodies",
    "eftp_changes",
];

/// The day rows, given back up to the arriving activity's day: the day column
/// and whether it holds a `YYYY-MM-DD` string or epoch seconds.
const BY_DAY: [(&str, bool); 3] = [
    ("wellness", true),
    ("wellness_computed", true),
    ("pace_history", false),
];

/// A copy of the settled library with every activity's rows held back.
struct Replay {
    _dir: TempDir,
    path: PathBuf,
    conn: Connection,
    /// Every activity with metrics, oldest first, and its local day.
    arrivals: Vec<(String, i64)>,
}

fn replay_of(settled: &Path) -> Replay {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    std::fs::copy(settled, &path).expect("copy the settled library");
    let conn = Connection::open(&path).expect("open the copy");
    for table in BY_ACTIVITY.iter().chain(BY_DAY.iter().map(|(t, _)| t)) {
        conn.execute_batch(&format!(
            "CREATE TEMP TABLE held_{table} AS SELECT * FROM main.{table};
             DELETE FROM main.{table};"
        ))
        .expect("hold the rows back");
    }
    let arrivals = conn
        .prepare("SELECT activity_id, date FROM held_activity_metrics ORDER BY date, activity_id")
        .expect("prepare")
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .expect("query")
        .collect::<Result<_, _>>()
        .expect("arrivals");
    Replay {
        _dir: dir,
        path,
        conn,
        arrivals,
    }
}

impl Replay {
    /// Give back one activity's rows, and the day rows up to its day.
    fn arrive(&self, activity_id: &str, date: i64) {
        self.arrive_without(activity_id, date, &[]);
    }

    /// As [`Replay::arrive`], leaving out the tables the engine writes itself
    /// when it places and indexes the activity.
    fn arrive_without(&self, activity_id: &str, date: i64, engine_owned: &[&str]) {
        let tables: Vec<&str> = BY_ACTIVITY
            .iter()
            .copied()
            .filter(|t| !engine_owned.contains(t))
            .collect();
        give_rows_back(&self.conn, &tables, activity_id, date);
    }
}

/// What a variant reads the screens and the push with.
#[derive(Clone, Copy)]
struct Reading {
    /// The range the route and section screens are read over, in days; 0 is
    /// all history. A ranged window ends on the arrival's own day.
    range_days: u32,
    /// Build every push again from the stored bundle in a process that holds
    /// none of the app's words, and require the same notification.
    cold_names: bool,
}

const ALL_HISTORY: Reading = Reading {
    range_days: 0,
    cold_names: false,
};

/// The route and section words a cold process holds before it reads the
/// bundle, chosen to differ from the bundle's own.
const COLD_ROUTE_WORD: &str = "Strecke";
const COLD_SECTION_WORD: &str = "Abschnitt";

fn set_name_words(route: &str, section: &str) {
    let mut words = crate::persistence::NAME_TRANSLATIONS.write().unwrap();
    words.route_word = route.to_string();
    words.section_word = section.to_string();
}

/// Store the en-GB bundle in the replay's library, as the app stores it at
/// launch, with the words generated names are built from.
fn store_bundle(replay: &Replay) {
    let mut pairs = super::tests::pairs_of(english());
    pairs.push((super::ROUTE_WORD_KEY.to_string(), "Route".to_string()));
    pairs.push((super::SECTION_WORD_KEY.to_string(), "Section".to_string()));
    let engine = crate::persistence::PersistentEngine::new(&replay.path.to_string_lossy())
        .expect("open the replay library");
    engine
        .set_notification_templates("en-GB", &pairs)
        .expect("store the bundle");
}

/// Give `tables` back for one activity, and the day rows up to its day, from
/// the held copies on `conn`.
fn give_rows_back(conn: &Connection, tables: &[&str], activity_id: &str, date: i64) {
    for table in tables {
        conn.execute(
            &format!("INSERT INTO main.{table} SELECT * FROM held_{table} WHERE activity_id = ?1"),
            [activity_id],
        )
        .expect("give the rows back");
    }
    let day = chrono::DateTime::from_timestamp(date, 0)
        .expect("a date")
        .format("%Y-%m-%d")
        .to_string();
    let end_of_day = date - date.rem_euclid(86_400) + 86_399;
    for (table, text) in BY_DAY {
        let bound: &dyn rusqlite::ToSql = if text { &day } else { &end_of_day };
        conn.execute(
            &format!("INSERT INTO main.{table} SELECT * FROM held_{table} WHERE date <= ?1"),
            [bound],
        )
        .expect("give the days back");
        conn.execute(
            &format!("DELETE FROM held_{table} WHERE date <= ?1"),
            [bound],
        )
        .expect("forget the days given back");
    }
    crate::persistence::read_cache::clear();
}

fn every_kind() -> NotificationGate {
    NotificationGate::from(NotificationTypes {
        section_pr: true,
        fitness_milestone: true,
        slower_than_usual: true,
        ..NotificationTypes::default()
    })
}

fn english() -> Templates {
    super::tests::every_locale()
        .into_iter()
        .find(|(locale, _)| locale == "en-GB")
        .map(|(_, templates)| templates)
        .expect("the en-GB bundle")
}

fn rung(highlight: &Highlight) -> &'static str {
    match highlight {
        Highlight::RoutePr { .. } => "route PR",
        Highlight::SectionPr { .. } => "section PR",
        Highlight::SectionPrMany { .. } => "several section PRs",
        Highlight::RoutePrUnnamed { .. } => "unnamed route PR",
        Highlight::FasterOnRoute { .. } => "faster than usual",
        Highlight::FtpMilestone { .. } => "eFTP milestone",
        Highlight::PaceMilestone { .. } => "pace milestone",
        Highlight::StrengthMuscles { .. } => "strength muscles",
        Highlight::StrengthRecord { .. } => "strength record",
        Highlight::SectionSummary(_) => "section summary",
        Highlight::SlowerOnRoute { .. } => "slower than usual on a route",
        Highlight::SlowerOnSection { .. } => "slower than usual on a section",
        Highlight::NewSection { .. } => "new section",
        Highlight::None => "none",
    }
}

/// What one arrival's push said, for a failure message that names it beside
/// what the screen showed.
struct Arrival<'a> {
    id: &'a str,
    sport: String,
    highlight: Highlight,
    body: String,
}

/// Disagreements, each a line naming the activity, its sport, the push and
/// what the screen showed instead.
#[derive(Default)]
struct Verdicts(Vec<String>);

impl Verdicts {
    fn check(&mut self, arrival: &Arrival<'_>, holds: bool, what: impl FnOnce() -> String) {
        if !holds {
            self.0.push(format!(
                "{} ({}): push {:?} \"{}\": {}",
                arrival.id,
                arrival.sport,
                arrival.highlight,
                arrival.body,
                what()
            ));
        }
    }
}

/// The section records the activity screen shows, by section, with the stated
/// gain the card's history gives: the best other outing in the record lap's
/// direction minus the record lap.
fn screen_section_records(
    detail: &crate::FfiActivityDetailData,
    activity_id: &str,
) -> BTreeMap<String, (String, Option<u32>)> {
    let mut out = BTreeMap::new();
    for encounter in detail.encounters.iter().filter(|e| e.is_pr) {
        let rival = encounter
            .history_times
            .iter()
            .zip(&encounter.history_activity_ids)
            .filter(|(_, id)| id.as_str() != activity_id)
            .map(|(time, _)| *time)
            .reduce(f64::min);
        let gain = rival
            .map(|rival| (rival - encounter.lap_time).round() as u32)
            .filter(|gain| *gain > 0);
        out.entry(encounter.section_id.clone())
            .or_insert((encounter.section_name.clone(), gain));
    }
    out
}

/// How the activity screen's section cards stand against usual: for each
/// section the activity timed, `Some((1, gap))` when faster, `Some((-1, gap))`
/// when slower, by whole seconds, and `None` when the card claims nothing.
/// The usual is read from each card's own history by the judge the pushes use.
fn screen_section_standings(
    detail: &crate::FfiActivityDetailData,
    activity_id: &str,
) -> BTreeMap<String, (String, Option<(i8, u32)>)> {
    let mut out = BTreeMap::new();
    for encounter in &detail.encounters {
        let Some(mine) = encounter
            .history_activity_ids
            .iter()
            .position(|id| id == activity_id)
        else {
            continue;
        };
        let standing = crate::stats::trend::gap_to_usual(
            &encounter.history_times[..mine],
            encounter.history_times[mine],
            crate::persistence::sections::ranking::TREND_DEADBAND,
        )
        .and_then(|gap| {
            let whole = gap.abs().round();
            (whole >= 1.0).then_some((if gap < 0.0 { 1 } else { -1 }, whole as u32))
        });
        out.entry(encounter.section_id.clone())
            .or_insert((encounter.section_name.clone(), standing));
    }
    out
}

/// The route screen, filtered to the activity's sport over all history:
/// whether this activity holds the record in its direction, and its gain over
/// the best other attempt in that direction the screen lists.
fn route_screen_record(
    conn: &Connection,
    group_id: &str,
    sport: &str,
    activity_id: &str,
    range_days: u32,
) -> (bool, Option<u32>) {
    let read = crate::persistence::screens::pooled::route_detail_performance(
        conn,
        group_id,
        range_days,
        Some(sport),
        Some(activity_id),
        CurveRead::Held,
    );
    let perf = &read.performances;
    for (best, is_record, reverse) in [
        (
            &perf.best_forward_record,
            read.best_forward_is_record,
            false,
        ),
        (&perf.best_reverse_record, read.best_reverse_is_record, true),
    ] {
        let Some(best) = best.as_ref().filter(|b| b.activity_id == activity_id) else {
            continue;
        };
        if !is_record {
            continue;
        }
        let rival = perf
            .records
            .iter()
            .filter(|r| r.activity_id != activity_id)
            .filter_map(|r| {
                if reverse {
                    r.best_reverse_time
                } else {
                    r.best_forward_time
                }
            })
            .reduce(f64::min);
        let gain = rival
            .map(|rival| (rival - best.best_time).round() as u32)
            .filter(|gain| *gain > 0);
        return (true, gain);
    }
    (false, None)
}

/// The section screen, filtered to the activity's sport over all history:
/// whether this activity holds the record in either direction.
fn section_screen_record(
    conn: &Connection,
    section_id: &str,
    sport: &str,
    activity_id: &str,
    range_days: u32,
) -> bool {
    let read = crate::persistence::screens::pooled::section_detail_performance(
        conn,
        section_id,
        range_days,
        Some(sport),
        Some(activity_id),
        CurveRead::Held,
    );
    let perf = &read.performances;
    (perf
        .best_forward_record
        .as_ref()
        .is_some_and(|b| b.activity_id == activity_id)
        && read.best_forward_is_record)
        || (perf
            .best_reverse_record
            .as_ref()
            .is_some_and(|b| b.activity_id == activity_id)
            && read.best_reverse_is_record)
}

/// Whether the record a section screen shows for this activity stands on an
/// estimated lap, in either direction.
fn section_record_is_estimated(
    conn: &Connection,
    section_id: &str,
    sport: &str,
    activity_id: &str,
    range_days: u32,
) -> bool {
    let read = crate::persistence::screens::pooled::section_detail_performance(
        conn,
        section_id,
        range_days,
        Some(sport),
        Some(activity_id),
        CurveRead::Held,
    );
    let perf = &read.performances;
    [&perf.best_forward_record, &perf.best_reverse_record]
        .into_iter()
        .flatten()
        .any(|b| b.activity_id == activity_id && b.best_estimated)
}

/// What the replay saw, for the floors the run is held to.
#[derive(Default)]
struct Seen {
    rungs: BTreeSet<&'static str>,
    claiming_sports: BTreeSet<String>,
    ftp_announced: BTreeMap<String, u32>,
    arrivals: usize,
}

/// Every arrival's push against its screens, read at the same instant.
fn replay_settled(replay: &Replay, strings: &Templates) -> (Verdicts, Seen) {
    replay_reading(replay, strings, ALL_HISTORY)
}

fn replay_reading(replay: &Replay, strings: &Templates, reading: Reading) -> (Verdicts, Seen) {
    let mut verdicts = Verdicts::default();
    let mut seen = Seen::default();
    for (id, date) in &replay.arrivals {
        replay.arrive(id, *date);
        judge_arrival(
            &replay.conn,
            id,
            *date,
            reading,
            strings,
            &mut verdicts,
            &mut seen,
        );
    }
    (verdicts, seen)
}

/// One arrival's push, resolved and posted as the handler posts it, against the
/// screens read on the same connection at the same instant.
fn judge_arrival(
    conn: &Connection,
    id: &str,
    date: i64,
    reading: Reading,
    strings: &Templates,
    verdicts: &mut Verdicts,
    seen: &mut Seen,
) {
    use crate::persistence::fitness::derivations::pooled as derivations;
    let range_days = reading.range_days;
    let gate = every_kind();
    {
        seen.arrivals += 1;
        if reading.cold_names {
            set_name_words("Route", "Section");
        }
        let _clock =
            (range_days > 0).then(|| crate::persistence::sections::ranking::pinned_wall::pin(date));
        let super::Resolved {
            highlight,
            summary,
            mark,
            ..
        } = super::resolve_highlight_marked_pooled(conn, id, &gate);
        let notification = notification_with_summary(&highlight, summary.as_ref(), id, strings);
        let cold = reading.cold_names.then(|| {
            set_name_words(COLD_ROUTE_WORD, COLD_SECTION_WORD);
            super::build_notification_marked_pooled(conn, id, id, &gate)
                .map(|built| built.notification)
        });
        if let Some(mark) = &mark {
            record_milestone(conn, mark).expect("record the step");
        }
        let sport =
            crate::persistence::activities::pooled::activity_sport(conn, id).unwrap_or_default();
        let detail =
            crate::persistence::screens::pooled::activity_detail_data_with_key(conn, id, 2, false);
        let arrival = Arrival {
            id,
            sport: sport.clone(),
            highlight: highlight.clone(),
            body: notification.body.clone(),
        };
        if let Some(cold) = cold {
            verdicts.check(
                &Arrival {
                    id,
                    sport: String::new(),
                    highlight: highlight.clone(),
                    body: notification.body.clone(),
                },
                cold.as_ref() == Some(&notification),
                || format!("a cold process builds {cold:?}, the app's words give {notification:?}"),
            );
        }
        let route = detail.highlights.route_highlights.first();
        let sections = screen_section_records(&detail, id);
        let steps: Vec<crate::FfiEftpChange> = derivations::eftp_changes(conn)
            .into_iter()
            .filter(|change| change.activity_id == *id)
            .collect();
        if !matches!(highlight, Highlight::None) {
            seen.rungs.insert(rung(&highlight));
            if !matches!(
                highlight,
                Highlight::StrengthMuscles { .. } | Highlight::StrengthRecord { .. }
            ) {
                seen.claiming_sports.insert(sport.clone());
            }
        }

        match &highlight {
            Highlight::RoutePr {
                route_name,
                improvement_seconds,
                ..
            } => {
                verdicts.check(&arrival, route.is_some_and(|r| r.is_pr), || {
                    "the activity screen's route card shows no record".into()
                });
                let group = detail.route_groups.first();
                verdicts.check(
                    &arrival,
                    group.and_then(|g| g.custom_name.as_deref()) == Some(route_name.as_str()),
                    || {
                        format!(
                            "the route screen is named {:?}",
                            group.map(|g| &g.custom_name)
                        )
                    },
                );
                if let Some(group) = group {
                    let (record, gain) =
                        route_screen_record(conn, &group.group_id, &sport, id, range_days);
                    verdicts.check(&arrival, record, || {
                        "the route screen shows no record for it".into()
                    });
                    verdicts.check(&arrival, gain == *improvement_seconds, || {
                        format!("the route screen's gain is {gain:?} s")
                    });
                }
                if let Some(gain) = improvement_seconds {
                    let worded = super::format_duration_delta(*gain, strings);
                    verdicts.check(&arrival, notification.body.contains(&worded), || {
                        format!("the body does not carry {worded}")
                    });
                }
            }
            Highlight::RoutePrUnnamed {
                improvement_seconds,
                ..
            } => {
                verdicts.check(&arrival, route.is_some_and(|r| r.is_pr), || {
                    "the activity screen's route card shows no record".into()
                });
                if let Some(group) = detail.route_groups.first() {
                    let (record, gain) =
                        route_screen_record(conn, &group.group_id, &sport, id, range_days);
                    verdicts.check(&arrival, record && gain == *improvement_seconds, || {
                        format!("the route screen shows record {record}, gain {gain:?} s")
                    });
                }
            }
            Highlight::SectionPr { section_name, .. } => {
                verdicts.check(&arrival, sections.len() == 1, || {
                    format!("the activity screen shows records on {:?}", sections.keys())
                });
                if let Some((section_id, (name, gain))) = sections.iter().next() {
                    verdicts.check(&arrival, name == section_name, || {
                        format!("the screen's record is on {name}")
                    });
                    verdicts.check(
                        &arrival,
                        section_screen_record(conn, section_id, &sport, id, range_days),
                        || "the section screen shows no record for it".into(),
                    );
                    let estimated =
                        section_record_is_estimated(conn, section_id, &sport, id, range_days);
                    match gain {
                        Some(gain) if !estimated => {
                            let worded = super::format_duration_delta(*gain, strings);
                            verdicts.check(&arrival, notification.body.contains(&worded), || {
                                format!("the screen's gain is {worded}")
                            });
                        }
                        Some(gain) => {
                            let exact = super::interpolate(
                                &strings.section_pr_delta,
                                &[
                                    ("name", name),
                                    ("delta", &super::format_duration_delta(*gain, strings)),
                                ],
                            );
                            verdicts.check(
                                &arrival,
                                notification.sentence.as_deref() != Some(exact.as_str()),
                                || "an estimated record is stated as an exact gain".into(),
                            );
                        }
                        None => {}
                    }
                }
            }
            Highlight::SectionPrMany { count, .. } => {
                verdicts.check(&arrival, sections.len() == *count as usize, || {
                    format!("the activity screen shows records on {:?}", sections.keys())
                });
                for section_id in sections.keys() {
                    verdicts.check(
                        &arrival,
                        section_screen_record(conn, section_id, &sport, id, range_days),
                        || format!("the section screen for {section_id} shows no record for it"),
                    );
                }
            }
            Highlight::FasterOnRoute {
                route_name,
                gain_seconds,
                ..
            } => {
                verdicts.check(
                    &arrival,
                    route.is_some_and(|r| r.trend > 0 && !r.is_pr),
                    || format!("the route card's trend is {:?}", route.map(|r| r.trend)),
                );
                let group = detail.route_groups.first();
                verdicts.check(
                    &arrival,
                    group.and_then(|g| g.custom_name.as_deref()) == Some(route_name.as_str()),
                    || {
                        format!(
                            "the route screen is named {:?}",
                            group.map(|g| &g.custom_name)
                        )
                    },
                );
                if let Some(group) = group {
                    let (record, _) =
                        route_screen_record(conn, &group.group_id, &sport, id, range_days);
                    verdicts.check(&arrival, !record, || {
                        "the route screen shows a record the push called faster than usual".into()
                    });
                }
                // The gain is this attempt's own margin over the attempts
                // before it, as the route card reads it.
                let card_gain = route
                    .and_then(|r| r.usual_gap_seconds)
                    .map(|s| s.round())
                    .filter(|s| *s >= 1.0)
                    .map(|s| s as u32);
                verdicts.check(&arrival, card_gain == *gain_seconds, || {
                    format!("the route card's gain is {card_gain:?} s")
                });
            }
            Highlight::FtpMilestone {
                current_watts,
                change_watts,
                ..
            } => {
                let step = steps.first();
                verdicts.check(
                    &arrival,
                    step.is_some_and(|s| {
                        s.delta >= 5.0
                            && s.eftp.round() as i64 == i64::from(*current_watts)
                            && s.delta.round() as i64 == i64::from(*change_watts)
                    }),
                    || format!("the fitness screen's step for it is {step:?}"),
                );
                *seen.ftp_announced.entry(id.to_string()).or_default() += 1;
            }
            Highlight::PaceMilestone {
                swim,
                current,
                saved_seconds,
            } => {
                let end_of_day = date - date.rem_euclid(86_400) + 86_399;
                let trend = derivations::pace_trend_through(conn, &sport, end_of_day);
                let shown = trend
                    .latest_pace_metric_text
                    .as_ref()
                    .map(|text| format!("{text} {}", crate::units::pace_unit_label(*swim, true)));
                verdicts.check(&arrival, shown.as_deref() == Some(current.as_str()), || {
                    format!("the fitness screen's pace is {shown:?}")
                });
                verdicts.check(
                    &arrival,
                    trend.delta_seconds.is_some_and(|gain| gain > 0.0),
                    || {
                        format!(
                            "the fitness screen's pace moved {:?} s",
                            trend.delta_seconds
                        )
                    },
                );
                let worded = super::format_duration_delta(*saved_seconds, strings);
                verdicts.check(&arrival, notification.body.contains(&worded), || {
                    format!("the body does not carry {worded}")
                });
            }
            Highlight::StrengthMuscles { muscles } => {
                let sets = crate::persistence::strength::pooled::exercise_sets(conn, id)
                    .unwrap_or_default();
                let shown: BTreeSet<String> =
                    crate::strength::muscles::aggregate_muscle_groups(&sets)
                        .into_iter()
                        .filter(|m| m.intensity == 2)
                        .map(|m| m.slug)
                        .collect();
                let claimed: BTreeSet<String> = muscles.iter().cloned().collect();
                verdicts.check(&arrival, claimed == shown, || {
                    format!("the muscle screen's primary groups are {shown:?}")
                });
                verdicts.check(&arrival, !detail.exercise_groups.is_empty(), || {
                    "the activity screen lists no exercise".into()
                });
            }
            Highlight::StrengthRecord { .. } => {
                verdicts.check(&arrival, detail.strength_record.is_some(), || {
                    "the activity screen states no strength record".into()
                });
            }
            Highlight::SectionSummary(summary) => {
                let standings = screen_section_standings(&detail, id);
                let count = |wanted: i8| {
                    standings
                        .values()
                        .filter(|(_, s)| s.is_some_and(|(sign, _)| sign == wanted))
                        .count() as u32
                };
                verdicts.check(
                    &arrival,
                    count(1) == summary.faster
                        && count(-1) == summary.slower
                        && standings.len() as u32 == summary.total,
                    || {
                        format!(
                            "the activity screen's sections are {} faster, {} slower, of {}",
                            count(1),
                            count(-1),
                            standings.len()
                        )
                    },
                );
                verdicts.check(&arrival, summary.faster > 0 && summary.total >= 2, || {
                    "the summary claims no faster section out of two".into()
                });
            }
            Highlight::SlowerOnRoute {
                route_name,
                gap_seconds,
            } => {
                verdicts.check(
                    &arrival,
                    route.is_some_and(|r| r.trend < 0 && !r.is_pr),
                    || format!("the route card's trend is {:?}", route.map(|r| r.trend)),
                );
                let group = detail.route_groups.first();
                verdicts.check(
                    &arrival,
                    group.and_then(|g| g.custom_name.as_deref()) == Some(route_name.as_str()),
                    || {
                        format!(
                            "the route screen is named {:?}",
                            group.map(|g| &g.custom_name)
                        )
                    },
                );
                if let Some(group) = group {
                    let (record, _) =
                        route_screen_record(conn, &group.group_id, &sport, id, range_days);
                    verdicts.check(&arrival, !record, || {
                        "the route screen shows a record the push called slower than usual".into()
                    });
                }
                let card_loss = route
                    .and_then(|r| r.usual_loss_seconds)
                    .map(|s| s.round())
                    .filter(|s| *s >= 1.0)
                    .map(|s| s as u32);
                verdicts.check(&arrival, card_loss == Some(*gap_seconds), || {
                    format!("the route card's loss is {card_loss:?} s")
                });
            }
            Highlight::SlowerOnSection {
                section_name,
                gap_seconds,
            } => {
                let standings = screen_section_standings(&detail, id);
                let shown = standings
                    .values()
                    .find(|(name, _)| name == section_name)
                    .map(|(_, standing)| *standing);
                verdicts.check(&arrival, shown == Some(Some((-1, *gap_seconds))), || {
                    format!("the activity screen's card for {section_name} stands {shown:?}")
                });
            }
            Highlight::NewSection {
                section_name,
                named,
            } => {
                let cards: Vec<&str> = detail
                    .encounters
                    .iter()
                    .map(|e| e.section_name.as_str())
                    .collect();
                verdicts.check(
                    &arrival,
                    if *named {
                        cards.contains(&section_name.as_str())
                    } else {
                        !cards.is_empty()
                    },
                    || format!("the activity screen's section cards are {cards:?}"),
                );
            }
            Highlight::None => {
                verdicts.check(&arrival, !route.is_some_and(|r| r.is_pr), || {
                    "the route card shows a record the push left out".into()
                });
                verdicts.check(&arrival, sections.is_empty(), || {
                    format!("the section cards show records on {:?}", sections.keys())
                });
            }
        }
        // A ride's own eFTP step is announced unless an earlier ride already
        // announced one that day.
        if let Some(step) = steps.first().filter(|s| s.delta >= 5.0) {
            let pr_first = matches!(
                highlight,
                Highlight::RoutePr { .. }
                    | Highlight::SectionPr { .. }
                    | Highlight::SectionPrMany { .. }
                    | Highlight::RoutePrUnnamed { .. }
                    | Highlight::FasterOnRoute { .. }
            );
            verdicts.check(
                &arrival,
                pr_first || matches!(highlight, Highlight::FtpMilestone { .. }),
                || format!("its eFTP step {step:?} was not announced"),
            );
        }
    }
}

const EVERY_RUNG: [&str; 10] = [
    "route PR",
    "section PR",
    "several section PRs",
    "faster than usual",
    "eFTP milestone",
    "pace milestone",
    "section summary",
    "slower than usual on a route",
    "slower than usual on a section",
    "strength muscles",
];

/// The verdicts are empty, no step was announced twice, every rung fired and
/// three sports or more claimed something.
fn assert_agreement(verdicts: &Verdicts, seen: &Seen, rungs: &[&'static str]) {
    assert!(
        verdicts.0.is_empty(),
        "{} of {} pushes disagree with their screens:\n{}",
        verdicts.0.len(),
        seen.arrivals,
        verdicts.0.join("\n")
    );
    assert!(
        seen.ftp_announced.values().all(|n| *n == 1),
        "a step was announced more than once: {:?}",
        seen.ftp_announced
    );
    for wanted in rungs {
        assert!(
            seen.rungs.contains(wanted),
            "no push reached the {wanted} rung, so its check proves nothing: {:?}",
            seen.rungs
        );
    }
    assert!(
        seen.claiming_sports.len() >= 3,
        "only {:?} claim anything",
        seen.claiming_sports
    );
}

/// The settled library, metric units, the en-GB bundle, the route and section
/// screens over all history.
#[test]
fn every_push_of_a_released_library_agrees_with_the_screen_it_opens() {
    let _serial = crate::test_globals::serial_global_state();
    let replay = replay_of(frozen());
    let (verdicts, seen) = replay_settled(&replay, &english());
    assert_agreement(&verdicts, &seen, &EVERY_RUNG);
}

// ============================================================================
// The replay with a detection run after each arrival
// ============================================================================

/// Rows an activity owns that the library keeps and detection does not
/// derive. The activity's track and series go through the engine, and its
/// section laps and route matches are what each detection and regroup write.
const KEPT_BY_ACTIVITY: [&str; 4] = [
    "activity_metrics",
    "exercise_sets",
    "activity_bodies",
    "eftp_changes",
];

/// What the engine derives from the tracks, emptied before the replay so each
/// arrival's detection and regroup build it again.
const DERIVED: [&str; 12] = [
    "activities",
    "gps_tracks",
    "signatures",
    "time_streams",
    "activity_heatmap",
    "activity_indicators",
    "processed_activities",
    "overlap_cache",
    "section_activities",
    "activity_matches",
    "sections",
    "route_groups",
];

/// An arriving activity's track and series, kept from the settled library.
struct Recording {
    sport: String,
    points: Vec<crate::GpsPoint>,
    /// One second count per track point, when the library holds the series.
    seconds: Option<Vec<u32>>,
}

/// The settled library with its tracks and series held outside it, behind the
/// process-wide engine, which owns the file.
struct Growing {
    _dir: TempDir,
    conn: Connection,
    arrivals: Vec<(String, i64)>,
    recordings: BTreeMap<String, Recording>,
}

fn growing_of(settled: &Path) -> Growing {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    std::fs::copy(settled, &path).expect("copy the settled library");

    let mut recordings = BTreeMap::new();
    {
        let engine = crate::persistence::PersistentEngine::new(&path.to_string_lossy())
            .expect("open the copy");
        let ids: Vec<String> = engine
            .db
            .prepare("SELECT id FROM activities ORDER BY id")
            .expect("prepare")
            .query_map([], |row| row.get(0))
            .expect("query")
            .collect::<Result<_, _>>()
            .expect("ids");
        let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
        let mut streams =
            crate::persistence::sections::track_pool::load_time_streams_chunked(&engine.db, &refs);
        for id in &ids {
            let Some(points) = engine.get_gps_track(id) else {
                continue;
            };
            let sport = engine
                .db
                .query_row(
                    "SELECT sport_type FROM activities WHERE id = ?1",
                    [id],
                    |row| row.get(0),
                )
                .expect("the sport");
            recordings.insert(
                id.clone(),
                Recording {
                    sport,
                    points,
                    seconds: streams.remove(id),
                },
            );
        }
    }

    let conn = Connection::open(&path).expect("open the copy");
    for table in KEPT_BY_ACTIVITY.iter().chain(BY_DAY.iter().map(|(t, _)| t)) {
        conn.execute_batch(&format!(
            "CREATE TEMP TABLE held_{table} AS SELECT * FROM main.{table};
             DELETE FROM main.{table};"
        ))
        .expect("hold the rows back");
    }
    let arrivals = conn
        .prepare("SELECT activity_id, date FROM held_activity_metrics ORDER BY date, activity_id")
        .expect("prepare")
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .expect("query")
        .collect::<Result<_, _>>()
        .expect("arrivals");
    for table in DERIVED {
        conn.execute(&format!("DELETE FROM main.{table}"), [])
            .expect("empty what detection derives");
    }

    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init(
            path.to_string_lossy().into_owned()
        ),
        "the emptied library opens"
    );
    Growing {
        _dir: dir,
        conn,
        arrivals,
        recordings,
    }
}

impl Growing {
    /// The activity's rows, track and series given to the engine, then section
    /// detection applied and the regroup run to its end, as a sync ends.
    fn arrive(&self, activity_id: &str, date: i64) {
        give_rows_back(&self.conn, &KEPT_BY_ACTIVITY, activity_id, date);
        let Some(recording) = self.recordings.get(activity_id) else {
            return;
        };
        let id = activity_id.to_string();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .add_activity(
                    id.clone(),
                    recording.points.clone(),
                    recording.sport.clone(),
                )
                .expect("store the track");
            engine
                .update_activity_metadata(&id, Some(date), None, None, None)
                .expect("store the start");
            if let Some(seconds) = &recording.seconds {
                engine.store_time_streams_flat(std::slice::from_ref(&id), seconds, &[0]);
            }
        })
        .expect("the engine");

        let handle = crate::persistence::with_persistent_engine(|engine| {
            engine.detect_sections_background()
        })
        .expect("the engine");
        let (main, cache) = handle.recv_state_with_cache();
        let crate::persistence::WorkerPoll::Ready((sections, processed)) = main else {
            panic!("detection gave no answer for {activity_id}");
        };
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .apply_sections_with_cache(sections, cache)
                .expect("apply the sections");
            engine
                .save_processed_activity_ids(&processed)
                .expect("save the processed set");
            if let Some(scheduled) = engine.schedule_regroup() {
                scheduled.start();
            }
        })
        .expect("the engine");
        crate::test_globals::wait_for_regroup_workers();
        crate::persistence::with_persistent_engine(|engine| {
            engine.backfill_section_performance_cache();
        })
        .expect("the engine");
        crate::persistence::read_cache::clear();
    }
}

/// Every push of a library grown one activity at a time, with section
/// detection and the regroup run after each arrival, agrees with the screens
/// read after that arrival's detection.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_push_after_a_detection_run_agrees_with_the_screens_it_opens() {
    let _serial = crate::test_globals::serial_global_state();
    let growing = growing_of(frozen());
    let strings = english();
    let mut verdicts = Verdicts::default();
    let mut seen = Seen::default();
    for (id, date) in &growing.arrivals {
        growing.arrive(id, *date);
        judge_arrival(
            &growing.conn,
            id,
            *date,
            ALL_HISTORY,
            &strings,
            &mut verdicts,
            &mut seen,
        );
    }
    crate::persistence::clear_persistent_engine();
    assert_agreement(&verdicts, &seen, &EVERY_RUNG);
}

/// Scenario: the same replay with the route and section screens read over the
/// last three months, the window ending on the arrival's own day.
///
/// Expected behaviour: a record the push claims is a record the ranged screen
/// shows, since the arrival is the newest lap in its own window.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_push_agrees_with_the_three_month_screens() {
    let _serial = crate::test_globals::serial_global_state();
    let replay = replay_of(frozen());
    let reading = Reading {
        range_days: 90,
        cold_names: false,
    };
    let (verdicts, seen) = replay_reading(&replay, &english(), reading);
    assert_agreement(&verdicts, &seen, &EVERY_RUNG);
}

/// Scenario: the push handler cold-starts, holding the stored bundle and
/// none of the words the app set at launch.
///
/// Expected behaviour: the notification built from the stored bundle is the
/// notification the app's own words give, for every arrival.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_cold_process_builds_the_notification_the_app_would() {
    let _serial = crate::test_globals::serial_global_state();
    let replay = replay_of(frozen());
    store_bundle(&replay);
    // Unnamed sections read as the word and a number, so the words the bundle
    // carries are the ones the sentences show.
    replay
        .conn
        .execute(
            "UPDATE sections SET name = NULL WHERE section_type != 'custom'",
            [],
        )
        .expect("unname the generated sections");
    let reading = Reading {
        range_days: 0,
        cold_names: true,
    };
    let (verdicts, seen) = replay_reading(&replay, &english(), reading);
    assert_agreement(&verdicts, &seen, &EVERY_RUNG);
}

/// The tables the engine fills when it indexes an arrival against the
/// catalogue: the activity's section laps and its route membership.
const ENGINE_OWNED: [&str; 2] = ["section_activities", "activity_matches"];

/// How long the handler's own wait for the regroup is given here.
const REGROUP_LIMIT: std::time::Duration = std::time::Duration::from_secs(60);

/// Scenario: the handler reads the ladder after it has placed and indexed the
/// activity and waited for the regroup, and before section detection folds the
/// activity in. Each arrival's laps and route membership are written by the
/// engine against the standing catalogue, not copied from the settled library.
///
/// Expected behaviour: every claim the push makes at that instant is a claim
/// the screens make at the same instant.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_push_read_at_push_time_agrees_with_the_screen_it_opens() {
    let _serial = crate::test_globals::serial_global_state();
    let replay = replay_of(frozen());
    let strings = english();
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init(
            replay.path.to_string_lossy().into_owned()
        ),
        "the replayed library opens"
    );
    let install = crate::persistence::engine_install();
    let mut verdicts = Verdicts::default();
    let mut seen = Seen::default();
    for (id, date) in &replay.arrivals {
        replay.arrive_without(id, *date, &ENGINE_OWNED);
        crate::persistence::with_persistent_engine_for(install, |engine| {
            engine.note_external_write().expect("note the arrival");
            let (_, scheduled) = engine.index_new_activity(id).expect("index the arrival");
            if let Some(scheduled) = scheduled {
                scheduled.start();
            }
        })
        .expect("the engine is open");
        assert!(
            crate::persistence::regroup::settle_regroup(install, REGROUP_LIMIT),
            "the regroup for {id} did not settle"
        );
        crate::persistence::read_cache::clear();
        judge_arrival(
            &replay.conn,
            id,
            *date,
            ALL_HISTORY,
            &strings,
            &mut verdicts,
            &mut seen,
        );
    }
    crate::persistence::clear_persistent_engine();
    assert_agreement(&verdicts, &seen, &EVERY_RUNG);
}
