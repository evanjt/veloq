//! How often the finding a push would post disagrees with the screens the
//! tap opens.
//!
//! It feeds the busiest GeoLife loggers to a fresh engine in date order. The
//! older part of each library arrives in batches; each of the newest arrives
//! alone, the way a push meets it: stored, attached to the standing
//! catalogue, regroup owed. The ladder is read there, then again once
//! detection and the regroup have run, and both readings are compared with
//! the activity's route attempts and section encounters as the settled
//! library shows them. It prints counts by rung and by sport and asserts
//! nothing. Nothing here prints a coordinate or a corpus id.
//!
//!     cargo test -p veloqrs --release --features real-corpus --lib \
//!         notification_agreement_measure -- --nocapture --ignored
//!
//! `NOTIFY_USERS` is how many loggers (default 3), `NOTIFY_LAST` how many of
//! each logger's newest activities are measured (default 200).

use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;

use tracematch::GpsPoint;

use crate::notifications::{Highlight, resolve_highlight_pooled};
use crate::persistence::fitness::performances::{is_comparable_attempt, route_performances};
use crate::persistence::{PersistentEngine, WorkerPoll};

use super::pass_timing_measure::geolife;

struct Ride {
    id: String,
    sport: String,
    start: i64,
    distance: f64,
    moving: u32,
    elapsed: u32,
    points: Vec<GpsPoint>,
    seconds: Vec<u32>,
}

fn epoch_of(date: &str) -> Option<i64> {
    let (y, rest) = date.split_once('-')?;
    let (m, rest) = rest.split_once('-')?;
    let d = rest.get(0..2)?;
    let (y, m, d): (i64, i64, i64) = (y.parse().ok()?, m.parse().ok()?, d.parse().ok()?);
    let a = (14 - m) / 12;
    let y2 = y + 4800 - a;
    let m2 = m + 12 * a - 3;
    let jdn = d + (153 * m2 + 2) / 5 + 365 * y2 + y2 / 4 - y2 / 100 + y2 / 400 - 32045;
    Some((jdn - 2_440_588) * 86_400)
}

fn metres(a: &GpsPoint, b: &GpsPoint) -> f64 {
    let (la, lb) = (a.latitude.to_radians(), b.latitude.to_radians());
    let dlat = lb - la;
    let dlon = (b.longitude - a.longitude).to_radians();
    let h = (dlat / 2.0).sin().powi(2) + la.cos() * lb.cos() * (dlon / 2.0).sin().powi(2);
    2.0 * 6_371_000.0 * h.sqrt().asin()
}

/// Distance over the track, and the seconds spent above a crawl.
fn distance_and_moving(points: &[GpsPoint], seconds: &[u32]) -> (f64, u32) {
    let mut distance = 0.0;
    let mut moving = 0.0;
    for i in 1..points.len() {
        let step = metres(&points[i - 1], &points[i]);
        distance += step;
        let dt = f64::from(seconds[i].saturating_sub(seconds[i - 1]));
        if dt > 0.0 && step / dt >= 0.3 {
            moving += dt;
        }
    }
    (distance, moving.round() as u32)
}

/// The busiest loggers' activities, each logger in date order.
fn load(users: usize) -> Vec<Vec<Ride>> {
    let root = std::env::var("LAB_GEOLIFE_DIR")
        .ok()
        .filter(|p| !p.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let corpus = match std::env::var("TRACEMATCH_CORPUS") {
                Ok(p) if !p.trim().is_empty() => PathBuf::from(p),
                _ => PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tracematch"),
            };
            corpus.join("geolife/Geolife Trajectories 1.3/Data")
        });
    assert!(root.is_dir(), "GeoLife directory missing");
    let (trajectories, _) = geolife::load_geolife(&root, 200, 5000);
    let mut by_user: BTreeMap<String, Vec<geolife::GeoTrajectory>> = BTreeMap::new();
    for t in trajectories {
        let user =
            t.id.split_once('_')
                .map(|(u, _)| u.to_string())
                .unwrap_or_default();
        by_user.entry(user).or_default().push(t);
    }
    let mut ranked: Vec<(String, Vec<geolife::GeoTrajectory>)> = by_user.into_iter().collect();
    ranked.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(a.0.cmp(&b.0)));
    ranked
        .into_iter()
        .take(users)
        .map(|(_, mut mine)| {
            mine.sort_by(|a, b| a.date.cmp(&b.date).then(a.id.cmp(&b.id)));
            mine.into_iter()
                .enumerate()
                .filter(|(_, t)| t.seconds.len() == t.points.len() && t.points.len() >= 2)
                .map(|(i, t)| {
                    let seconds: Vec<u32> = t.seconds.iter().map(|s| s.round() as u32).collect();
                    let (distance, moving) = distance_and_moving(&t.points, &seconds);
                    Ride {
                        // Renamed so no corpus id is printed.
                        id: format!("a{i:04}"),
                        sport: t.sport,
                        start: epoch_of(&t.date).unwrap_or(0) + i as i64,
                        distance,
                        moving,
                        elapsed: seconds.last().copied().unwrap_or(0),
                        points: t.points,
                        seconds,
                    }
                })
                .collect()
        })
        .collect()
}

fn store(engine: &mut PersistentEngine, r: &Ride) {
    engine
        .add_activity(r.id.clone(), r.points.clone(), r.sport.clone())
        .expect("add");
    engine
        .update_activity_metadata(
            &r.id,
            Some(r.start),
            None,
            Some(r.distance),
            Some(i64::from(r.elapsed)),
        )
        .expect("metadata");
    engine
        .set_activity_metrics(vec![crate::ActivityMetrics {
            activity_id: r.id.clone(),
            name: r.id.clone(),
            date: r.start,
            distance: r.distance,
            moving_time: r.moving,
            elapsed_time: r.elapsed,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: r.sport.clone(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        }])
        .expect("metrics");
    engine.store_time_streams_flat(std::slice::from_ref(&r.id), &r.seconds, &[0]);
}

/// Detection, its apply and the regroup, as the poll path runs them.
fn settle(engine: &mut PersistentEngine) {
    let handle = engine.detect_sections_background();
    let (main, cache) = handle.recv_state_with_cache();
    let (sections, processed) = match main {
        WorkerPoll::Ready(v) => v,
        _ => panic!("the detection worker did not answer"),
    };
    engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save");
    engine.backfill_section_performance_cache();
    let _ = engine.get_groups().len();
}

fn rung(h: &Highlight) -> &'static str {
    match h {
        Highlight::RoutePr { .. } => "route_pr",
        Highlight::SectionPr { .. } => "section_pr",
        Highlight::SectionPrMany { .. } => "section_pr_many",
        Highlight::RoutePrUnnamed { .. } => "route_pr_unnamed",
        Highlight::FasterOnRoute { .. } => "faster_on_route",
        Highlight::FtpMilestone { .. } | Highlight::PaceMilestone { .. } => "milestone",
        Highlight::StrengthMuscles { .. } | Highlight::StrengthRecord { .. } => "strength",
        Highlight::SectionSummary(_) => "section_summary",
        Highlight::SlowerOnRoute { .. } => "slower_on_route",
        Highlight::SlowerOnSection { .. } => "slower_on_section",
        Highlight::NewSection { .. } => "new_section",
        Highlight::None => "none",
    }
}

fn median(mut v: Vec<f64>) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(f64::total_cmp);
    let n = v.len();
    Some(if n % 2 == 1 {
        v[n / 2]
    } else {
        (v[n / 2 - 1] + v[n / 2]) / 2.0
    })
}

/// What the route screen shows for one activity.
#[derive(Default)]
struct RouteScreen {
    group_id: Option<String>,
    /// Comparable attempts in this activity's direction, itself included.
    attempts: u32,
    is_record: bool,
    comparable: bool,
    mine: f64,
    /// Earlier comparable attempts' moving times, oldest first.
    priors: Vec<f64>,
}

fn route_screen(conn: &rusqlite::Connection, id: &str) -> RouteScreen {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::routes::pooled as routes;
    let Some(group) = routes::group_holding(conn, id) else {
        return RouteScreen::default();
    };
    let excluded = routes::excluded_route_activity_ids(conn, &group.group_id);
    let match_info = routes::match_info(conn, &group.group_id);
    let metrics = activities::metrics_for_ids(conn, &group.activity_ids);
    let result = route_performances(
        &group.activity_ids,
        Some(&match_info),
        &excluded,
        |a| metrics.get(a).cloned(),
        Some(id),
        None,
    );
    let current = result.performances.iter().find(|p| p.is_current);
    let direction = current.map(|p| p.direction.as_str());
    RouteScreen {
        group_id: Some(group.group_id.clone()),
        attempts: result.attempt_count,
        is_record: current.is_some_and(|p| p.is_record),
        comparable: current.is_some_and(|p| is_comparable_attempt(p, direction)),
        mine: current.map_or(0.0, |p| f64::from(p.moving_time)),
        priors: result
            .performances
            .iter()
            .filter(|p| !p.is_current && is_comparable_attempt(p, direction))
            .map(|p| f64::from(p.moving_time))
            .collect(),
    }
}

/// The sections the ladder counts a record on, with the delta it would state,
/// in the order it walks them.
fn ladder_section_prs(conn: &rusqlite::Connection, id: &str) -> Vec<Pr> {
    let names = crate::persistence::sections::named::pooled::overlay_names(conn);
    let sections =
        crate::persistence::sections::queries::pooled::sections_for_activity(conn, id, &names);
    let sport = crate::persistence::activities::pooled::activity_sport(conn, id);
    let mut out = Vec::new();
    for section in &sections {
        let perf = crate::persistence::fitness::performances::pooled::section_performances(
            conn,
            &section.id,
            sport.as_deref(),
        );
        for best in [
            perf.best_forward_record.as_ref(),
            perf.best_reverse_record.as_ref(),
        ]
        .into_iter()
        .flatten()
        {
            if best.activity_id != id {
                continue;
            }
            if crate::persistence::records::is_section_record_pr(&perf, best) {
                let rival = crate::persistence::records::section_record_rival(&perf, best);
                let delta = rival
                    .map(|time| (time - best.best_time).round() as u32)
                    .filter(|s| *s > 0);
                out.push(Pr {
                    section: section.id.clone(),
                    delta,
                    mine: best.best_time,
                    rival,
                });
                break;
            }
        }
    }
    out
}

/// One section record: the lap, the best other outing it is judged against,
/// and the whole seconds between them.
struct Pr {
    section: String,
    delta: Option<u32>,
    mine: f64,
    rival: Option<f64>,
}

/// What the activity screen's section cards show.
struct SectionScreen {
    /// Every section with a card.
    cards: HashSet<String>,
    /// Per card: this activity's lap, the best other outing in its history,
    /// and the section's length.
    laps: BTreeMap<String, (f64, Option<f64>, f64)>,
    encounters: usize,
    /// Sections with a trophy, judged against the best other outing in the
    /// card's own history.
    prs: Vec<Pr>,
}

fn section_screen(conn: &rusqlite::Connection, id: &str) -> SectionScreen {
    let names = crate::persistence::sections::named::pooled::overlay_names(conn);
    let encounters = crate::persistence::fitness::derivations::pooled::activity_section_encounters(
        conn, id, &names,
    );
    let mut seen: HashSet<String> = HashSet::new();
    let mut prs = Vec::new();
    let mut laps: BTreeMap<String, (f64, Option<f64>, f64)> = BTreeMap::new();
    for e in &encounters {
        let rival = e
            .history_times
            .iter()
            .zip(&e.history_activity_ids)
            .filter(|(_, a)| a.as_str() != id)
            .map(|(t, _)| *t)
            .reduce(f64::min);
        laps.entry(e.section_id.clone())
            .or_insert((e.lap_time, rival, e.distance_meters));
    }
    for e in encounters.iter().filter(|e| e.is_pr) {
        if !seen.insert(e.section_id.clone()) {
            continue;
        }
        let rival = e
            .history_times
            .iter()
            .zip(&e.history_activity_ids)
            .filter(|(_, a)| a.as_str() != id)
            .map(|(t, _)| *t)
            .reduce(f64::min);
        let delta = rival
            .map(|r| (r - e.lap_time).round() as u32)
            .filter(|s| *s > 0);
        prs.push(Pr {
            section: e.section_id.clone(),
            delta,
            mine: e.lap_time,
            rival,
        });
    }
    let cards: HashSet<String> = encounters.iter().map(|e| e.section_id.clone()).collect();
    SectionScreen {
        encounters: cards.len(),
        cards,
        laps,
        prs,
    }
}

#[derive(Default)]
struct Tally(BTreeMap<(String, String), u32>);

impl Tally {
    fn add(&mut self, sport: &str, what: &str) {
        *self
            .0
            .entry((what.to_string(), sport.to_string()))
            .or_default() += 1;
    }

    fn print(&self, title: &str) {
        println!("\n== {title}");
        let mut by_what: BTreeMap<&str, BTreeMap<&str, u32>> = BTreeMap::new();
        for ((what, sport), n) in &self.0 {
            by_what.entry(what).or_default().insert(sport, *n);
        }
        for (what, sports) in by_what {
            let total: u32 = sports.values().sum();
            let parts: Vec<String> = sports.iter().map(|(s, n)| format!("{s} {n}")).collect();
            println!("  {what:<44} {total:>5}   {}", parts.join(", "));
        }
    }
}

/// What the ladder read for one activity beside its finding.
struct Ladder<'a> {
    route: Option<&'a crate::FfiActivityRouteHighlight>,
    prs: &'a [Pr],
    cards: &'a HashSet<String>,
}

/// One ladder reading against the settled screens: every class it disagrees
/// in, under `prefix`.
fn compare(
    tally: &mut Tally,
    prefix: &str,
    sport: &str,
    finding: &Highlight,
    ladder: &Ladder<'_>,
    route: &RouteScreen,
    sections: &SectionScreen,
) -> bool {
    let Ladder {
        route: ladder_route,
        prs: ladder_prs,
        cards: ladder_cards,
    } = *ladder;
    let mut any = false;
    let mut flag = |what: &str| {
        tally.add(sport, &format!("{prefix} {what}"));
        any = true;
    };
    let previous_best = route.priors.iter().copied().reduce(f64::min);
    match finding {
        Highlight::RoutePr {
            improvement_seconds,
            ..
        }
        | Highlight::RoutePrUnnamed {
            improvement_seconds,
            ..
        } => {
            if ladder_route.map(|r| r.route_id.as_str()) != route.group_id.as_deref() {
                flag("route pr: on another route than the screen's");
            } else if !route.is_record {
                flag("route pr: the screen shows no record");
            } else {
                let shown = previous_best
                    .map(|p| (p - route.mine).round() as u32)
                    .filter(|s| *s > 0);
                if shown != *improvement_seconds {
                    println!(
                        "  detail {prefix} {sport}: ladder delta {improvement_seconds:?} s, screen delta {shown:?} s"
                    );
                    flag("route pr: delta differs from the screen");
                }
            }
        }
        Highlight::FasterOnRoute { gain_seconds, .. } => {
            if ladder_route.map(|r| r.route_id.as_str()) != route.group_id.as_deref() {
                flag("faster: on another route than the screen's");
            }
            if !route.comparable {
                flag("faster: not a comparable attempt on the screen");
            }
            if median(route.priors.clone()).is_some_and(|m| route.mine > m) {
                flag("faster: slower than the median of earlier attempts");
            }
            let recent: Vec<f64> = route.priors.iter().rev().take(5).copied().collect();
            if median(recent).is_some_and(|m| route.mine > m) {
                flag("faster: slower than the median of the last five");
            }
            if !route.priors.is_empty() && route.priors.iter().all(|p| route.mine > *p) {
                flag("faster: slower on time than every earlier attempt");
            }
            if route.priors.last().is_some_and(|last| route.mine > *last) {
                flag("faster: slower than the attempt before it");
            }
            println!(
                "  detail {prefix} {sport}: faster, mine {} s, earlier attempts {:?}, gain {gain_seconds:?}",
                route.mine, route.priors
            );
        }
        Highlight::SectionPr { .. } | Highlight::SectionPrMany { .. } => {
            let shown: HashSet<&str> = sections.prs.iter().map(|p| p.section.as_str()).collect();
            let claimed: HashSet<&str> = ladder_prs.iter().map(|p| p.section.as_str()).collect();
            let unshown: Vec<&&str> = claimed.difference(&shown).collect();
            if unshown.iter().any(|s| !sections.cards.contains(**s)) {
                flag("section pr: a claimed section has no card");
            }
            if unshown.iter().any(|s| sections.cards.contains(**s)) {
                flag("section pr: a claimed section has a card and no trophy");
            }
            for s in unshown.iter().filter(|s| sections.cards.contains(***s)) {
                let (Some(then), Some(now)) = (
                    ladder_prs.iter().find(|p| p.section == **s),
                    sections.laps.get(**s),
                ) else {
                    continue;
                };
                let lap_moved = (then.mine - now.0).abs() >= 0.5;
                let rival_moved = match (then.rival, now.1) {
                    (Some(a), Some(b)) => (a - b).abs() >= 0.5,
                    (a, b) => a.is_some() != b.is_some(),
                };
                flag(match (lap_moved, rival_moved) {
                    (true, true) => "  trophy lost: this lap and the rival both re-timed",
                    (true, false) => "  trophy lost: this lap re-timed",
                    (false, true) => "  trophy lost: the rival re-timed or replaced",
                    (false, false) => "  trophy lost: same lap and rival, other verdict",
                });
            }
            let unclaimed: Vec<&&str> = shown.difference(&claimed).collect();
            if unclaimed.iter().any(|s| !ladder_cards.contains(**s)) {
                flag("section pr: a trophy on a section the ladder never saw");
            }
            if unclaimed.iter().any(|s| ladder_cards.contains(**s)) {
                flag("section pr: a trophy on a section the ladder saw without one");
            }
            if let Highlight::SectionPr {
                improvement_seconds,
                ..
            } = finding
                && let Some(first) = ladder_prs.first()
                && let Some(card) = sections.prs.iter().find(|p| p.section == first.section)
                && card.delta != *improvement_seconds
            {
                let why = if (card.mine - first.mine).abs() >= 0.01 {
                    "another lap of this activity"
                } else {
                    "another rival"
                };
                println!(
                    "  detail {prefix} {sport}: ladder {} s against {:?}, card {} s against {:?}",
                    first.mine, first.rival, card.mine, card.rival
                );
                flag(&format!("section pr: delta differs from the card, {why}"));
            }
        }
        _ => {
            if route.is_record {
                flag("silent: the route screen shows a record");
            }
            if sections
                .prs
                .iter()
                .any(|p| !ladder_cards.contains(&p.section))
            {
                flag("silent: a trophy on a section the ladder never saw");
            }
            if sections
                .prs
                .iter()
                .any(|p| ladder_cards.contains(&p.section))
            {
                flag("silent: a trophy on a section the ladder saw without one");
            }
        }
    }
    // A route record the ladder passed over for a lower rung.
    if route.is_record && matches!(finding, Highlight::FasterOnRoute { .. }) {
        flag("faster: the route screen shows a record");
    }
    any
}

/// One stored pass of an activity over a section.
#[derive(Clone)]
struct Pass {
    start: u32,
    end: u32,
    direction: String,
    lap: Option<f64>,
    projected: Option<f64>,
    distance: f64,
}

/// A section as one activity meets it: the stored line, and every pass on it.
struct LineSnap {
    digest: u64,
    /// The line held in memory, which the attach cuts against.
    memory_digest: u64,
    version: i64,
    length: f64,
    points: usize,
    mine: Vec<Pass>,
    /// Every other activity's passes, by activity and start index.
    others: BTreeMap<(String, u32), (u32, Option<f64>)>,
}

impl LineSnap {
    fn best(&self) -> Option<f64> {
        self.mine.iter().filter_map(|p| p.lap).reduce(f64::min)
    }

    fn spans(&self) -> Vec<(u32, u32)> {
        let mut v: Vec<(u32, u32)> = self.mine.iter().map(|p| (p.start, p.end)).collect();
        v.sort_unstable();
        v
    }
}

fn line_digest(line: &[GpsPoint]) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    for p in line {
        p.latitude.to_bits().hash(&mut h);
        p.longitude.to_bits().hash(&mut h);
    }
    h.finish()
}

/// The sections `id` has a pass on, and those named in `also`, as stored.
fn line_snaps(engine: &PersistentEngine, id: &str, also: &[String]) -> BTreeMap<String, LineSnap> {
    let conn = &engine.db;
    let mut ids: Vec<String> = conn
        .prepare("SELECT DISTINCT section_id FROM section_activities WHERE activity_id = ?")
        .and_then(|mut st| {
            st.query_map([id], |r| r.get::<_, String>(0))
                .map(|rows| rows.filter_map(Result::ok).collect())
        })
        .unwrap_or_default();
    for a in also {
        if !ids.contains(a) {
            ids.push(a.clone());
        }
    }
    let mut out = BTreeMap::new();
    for sid in ids {
        let Ok((version, length)) = conn.query_row(
            "SELECT COALESCE(version, 0), distance_meters FROM sections WHERE id = ?",
            [&sid],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, f64>(1)?)),
        ) else {
            continue;
        };
        let line =
            crate::persistence::sections::geometry::stored_line(conn, &sid).unwrap_or_default();
        let mut mine = Vec::new();
        let mut others = BTreeMap::new();
        let mut st = conn
            .prepare(
                "SELECT activity_id, start_index, end_index, direction, lap_time, projected_m,
                        distance_meters
                 FROM section_activities WHERE section_id = ? AND excluded = 0",
            )
            .unwrap();
        let rows = st
            .query_map([&sid], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, u32>(1)?,
                    r.get::<_, u32>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<f64>>(4)?,
                    r.get::<_, Option<f64>>(5)?,
                    r.get::<_, f64>(6)?,
                ))
            })
            .unwrap();
        for (activity, start, end, direction, lap, projected, distance) in rows.flatten() {
            if activity == id {
                mine.push(Pass {
                    start,
                    end,
                    direction,
                    lap,
                    projected,
                    distance,
                });
            } else {
                others.insert((activity, start), (end, lap));
            }
        }
        let memory_digest = engine
            .get_sections()
            .iter()
            .find(|s| s.id == sid)
            .map_or(0, |s| line_digest(&s.polyline));
        out.insert(
            sid,
            LineSnap {
                digest: line_digest(&line),
                memory_digest,
                version,
                length,
                points: line.len(),
                mine,
                others,
            },
        );
    }
    out
}

fn bucket(x: f64, edges: &[f64], unit: &str) -> String {
    for e in edges {
        if x < *e {
            return format!("under {e} {unit}");
        }
    }
    format!("{} {unit} or more", edges.last().copied().unwrap_or(0.0))
}

/// Where the attach's pass and the fold's pass over one section part, for a
/// section the activity had a pass on before the fold.
fn lap_class(before: &LineSnap, after: Option<&LineSnap>) -> &'static str {
    let Some(after) = after else {
        return "section gone";
    };
    if after.mine.is_empty() {
        return "no pass after the fold";
    }
    if after.digest != before.digest {
        "a: the line moved"
    } else if after.spans() != before.spans() {
        if after.memory_digest != before.memory_digest {
            "b: same stored line, other indices, memory line moved"
        } else {
            "b: same line, other indices"
        }
    } else {
        "c: same line, same indices"
    }
}

/// The attach against the fold, section by section, for one activity.
fn split_laps(
    engine: &PersistentEngine,
    tally: &mut Tally,
    sport: &str,
    id: &str,
    (before, after): (&BTreeMap<String, LineSnap>, &BTreeMap<String, LineSnap>),
    lost_and_retimed: &HashSet<String>,
    lost: &HashSet<String>,
) {
    let track = engine.get_gps_track(id).unwrap_or_default();
    let times =
        crate::persistence::sections::track_pool::load_time_streams_chunked(&engine.db, &[id])
            .unwrap_or_default();
    let times = times.get(id).map(Vec::as_slice);
    let mut timer = crate::persistence::sections::lap_timing::PassTimer::new(
        engine,
        after.keys().map(String::as_str),
    );
    for (sid, b) in before {
        if b.mine.is_empty() {
            continue;
        }
        let a = after.get(sid);
        let class = lap_class(b, a);
        let retimed = match (b.best(), a.and_then(LineSnap::best)) {
            (Some(x), Some(y)) => (x - y).abs() >= 0.5,
            (x, y) => x.is_some() != y.is_some(),
        };
        let word = if retimed { "re-timed" } else { "same time" };
        tally.add(sport, &format!("every attach pass: {class}, {word}"));
        if lost.contains(sid) {
            tally.add(sport, &format!("trophy lost: {class}, {word}"));
        }
        if lost_and_retimed.contains(sid) {
            tally.add(sport, &format!("trophy lost, lap re-timed: {class}"));
        }
        let Some(a) = a else { continue };
        let scope = if lost_and_retimed.contains(sid) {
            "lost+retimed"
        } else {
            "every"
        };
        if a.digest != b.digest {
            tally.add(
                sport,
                &format!(
                    "{scope} moved line: version {}",
                    if a.version != b.version {
                        "changed"
                    } else {
                        "same"
                    }
                ),
            );
            tally.add(
                sport,
                &format!(
                    "{scope} moved line: length by {}",
                    bucket((a.length - b.length).abs(), &[1.0, 10.0, 50.0, 200.0], "m")
                ),
            );
            tally.add(
                sport,
                &format!(
                    "{scope} moved line: length by {}",
                    bucket(
                        100.0 * (a.length - b.length).abs() / b.length.max(1.0),
                        &[1.0, 5.0, 20.0],
                        "%"
                    )
                ),
            );
            if a.spans() == b.spans() {
                tally.add(sport, &format!("{scope} moved line: same indices"));
            }
            if let (Some(x), Some(y)) = (b.best(), a.best()) {
                tally.add(
                    sport,
                    &format!(
                        "{scope} moved line: best lap by {}",
                        bucket((x - y).abs(), &[0.5, 2.0, 10.0, 60.0], "s")
                    ),
                );
            }
        } else if retimed || a.spans() != b.spans() {
            println!(
                "  detail same line {sport}: before {:?}, after {:?}",
                b.mine
                    .iter()
                    .map(|p| (p.start, p.end, p.direction.as_str(), p.lap, p.projected))
                    .collect::<Vec<_>>(),
                a.mine
                    .iter()
                    .map(|p| (p.start, p.end, p.direction.as_str(), p.lap, p.projected))
                    .collect::<Vec<_>>(),
            );
        }
        // The other activities' passes on this section across the fold.
        let mut other_retimed = 0;
        let mut other_recut = 0;
        for (key, (end, lap)) in &b.others {
            match a.others.get(key) {
                Some((end2, lap2)) => {
                    if end2 != end {
                        other_recut += 1;
                    }
                    let moved = match (lap, lap2) {
                        (Some(x), Some(y)) => (x - y).abs() >= 0.5,
                        (x, y) => x.is_some() != y.is_some(),
                    };
                    if moved {
                        other_retimed += 1;
                    }
                }
                None => other_recut += 1,
            }
        }
        let line = if a.digest == b.digest {
            "same line"
        } else {
            "moved line"
        };
        if other_retimed > 0 {
            tally.add(sport, &format!("others on a {line}: some pass re-timed"));
        }
        if other_recut > 0 {
            tally.add(
                sport,
                &format!("others on a {line}: some pass re-cut or gone"),
            );
        }
        if other_retimed == 0 && other_recut == 0 {
            tally.add(sport, &format!("others on a {line}: all as they were"));
        }
    }

    // The claim under test: over the line as the fold left it, the attach's
    // cut is the fold's row, and the stored time is the timer's.
    for (sid, a) in after {
        if a.mine.is_empty() {
            continue;
        }
        let line = crate::persistence::sections::geometry::stored_line(&engine.db, sid)
            .unwrap_or_default();
        let cut = crate::persistence::sections::compute_section_portions(
            id,
            &track,
            &line,
            &engine.section_config,
        );
        let mut fresh: Vec<(u32, u32)> = cut.iter().map(|p| (p.start_index, p.end_index)).collect();
        fresh.sort_unstable();
        let same_cut = fresh == a.spans();
        tally.add(
            sport,
            if same_cut {
                "after the fold: attach cut over the stored line is the fold's rows"
            } else {
                "after the fold: attach cut over the stored line differs from the fold's rows"
            },
        );
        tally.add(
            sport,
            if a.memory_digest == a.digest {
                "after the fold: memory line is the stored line"
            } else {
                "after the fold: memory line differs from the stored line"
            },
        );
        let word = if same_cut { "agreeing" } else { "differing" };
        let memory_line = engine
            .get_sections()
            .iter()
            .find(|s| s.id == *sid)
            .map(|s| s.polyline.clone())
            .unwrap_or_default();
        let spans_over = |line: &[GpsPoint]| {
            let mut v: Vec<(u32, u32)> = crate::persistence::sections::compute_section_portions(
                id,
                &track,
                line,
                &engine.section_config,
            )
            .iter()
            .map(|p| (p.start_index, p.end_index))
            .collect();
            v.sort_unstable();
            v
        };
        if !same_cut {
            tally.add(
                sport,
                if spans_over(&memory_line) == a.spans() {
                    "differing cut: the cut over the memory line is the fold's rows"
                } else {
                    "differing cut: the cut over the memory line differs too"
                },
            );
        }
        // The raw detection sections whose passes for this activity are the
        // rows the fold wrote.
        let raws: Vec<&tracematch::FrequentSection> = engine
            .raw_sections
            .as_deref()
            .unwrap_or_default()
            .iter()
            .filter(|raw| {
                let mut v: Vec<(u32, u32)> = raw
                    .activity_portions
                    .iter()
                    .filter(|p| p.activity_id == id)
                    .map(|p| (p.start_index, p.end_index))
                    .collect();
                v.sort_unstable();
                !v.is_empty() && v == a.spans()
            })
            .collect();
        if raws.is_empty() {
            tally.add(
                sport,
                &format!("{word} cut: no raw section holds the fold's rows"),
            );
        } else {
            let same_line = raws
                .iter()
                .any(|raw| line_digest(&raw.polyline) == a.digest);
            let cut_agrees = raws
                .iter()
                .any(|raw| spans_over(&raw.polyline) == a.spans());
            tally.add(
                sport,
                &format!(
                    "{word} cut: a raw section holds the fold's rows, its line {} the stored line",
                    if same_line { "is" } else { "is not" }
                ),
            );
            tally.add(
                sport,
                &format!(
                    "{word} cut: the cut over that raw line {} the fold's rows",
                    if cut_agrees { "is" } else { "is not" }
                ),
            );
            if !same_cut {
                let raw_m = tracematch::matching::calculate_route_distance(&raws[0].polyline);
                tally.add(
                    sport,
                    &format!(
                        "differing cut: raw line against stored line, length by {}",
                        bucket((raw_m - a.length).abs(), &[1.0, 10.0, 50.0, 200.0], "m")
                    ),
                );
            }
        }
        if !same_cut {
            println!(
                "  detail cut differs {sport}: fold {:?}, attach {:?}, line {} points {} m, track {} points, raw lines {:?} m",
                a.spans(),
                fresh,
                a.points,
                a.length.round(),
                track.len(),
                raws.iter()
                    .map(|r| tracematch::matching::calculate_route_distance(&r.polyline).round())
                    .collect::<Vec<_>>()
            );
        }
        for p in &a.mine {
            let t = timer.time(
                times,
                sid,
                id,
                &crate::persistence::sections::lap_timing::PassSpan {
                    direction: &p.direction,
                    start_index: p.start,
                    end_index: p.end,
                    distance_meters: p.distance,
                },
            );
            let same = match (p.lap, t.time) {
                (Some(x), Some(y)) => (x - y).abs() < 0.5,
                (x, y) => x.is_none() && y.is_none(),
            };
            tally.add(
                sport,
                if same {
                    "after the fold: stored lap is the timer's over the stored line"
                } else {
                    "after the fold: stored lap differs from the timer's over the stored line"
                },
            );
            if !same {
                println!(
                    "  detail stale time {sport}: stored {:?} (projected {:?}), timer {:?} (projected {:?})",
                    p.lap, p.projected, t.time, t.projected_m
                );
            }
        }
    }
}

#[test]
#[ignore = "measurement: reads the public corpus from disk and asserts nothing"]
fn notification_agreement_measure() {
    let users: usize = std::env::var("NOTIFY_USERS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3);
    let last: usize = std::env::var("NOTIFY_LAST")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(200);

    // The PR kind on, milestones and slower findings off.
    let gate = crate::notifications::preferences::NotificationGate::from(
        crate::notifications::preferences::NotificationTypes {
            section_pr: true,
            fitness_milestone: false,
            slower_than_usual: false,
            faster_than_usual: false,
            new_section: false,
            strength_session: false,
        },
    );
    let mut shape = Tally::default();
    let mut rungs_push = Tally::default();
    let mut rungs_settled = Tally::default();
    let mut moved = Tally::default();
    let mut disagree = Tally::default();
    let mut parted = Tally::default();
    let mut measured = 0u32;
    let mut posted_push = 0u32;
    let mut posted_settled = 0u32;
    let mut wrong_push = 0u32;
    let mut wrong_now = 0u32;
    let mut wrong_settled = 0u32;

    for (u, rides) in load(users).iter().enumerate() {
        let started = std::time::Instant::now();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        let split = rides.len().saturating_sub(last);
        let mut sports: BTreeMap<&str, usize> = BTreeMap::new();
        for r in rides {
            *sports.entry(r.sport.as_str()).or_default() += 1;
        }
        println!(
            "logger {u}: {} activities {sports:?}, {} arrive in batches, {} measured",
            rides.len(),
            split,
            rides.len() - split
        );
        for chunk in rides[..split].chunks(50) {
            for r in chunk {
                store(&mut engine, r);
            }
            settle(&mut engine);
        }

        for r in &rides[split..] {
            let sport = r.sport.as_str();
            // As the push meets it: stored, attached to the standing
            // catalogue, and the regroup it waits on committed. No detection.
            store(&mut engine, r);
            drop(engine.index_new_activity(&r.id).expect("index"));
            let _ = engine.get_groups().len();
            let ids = [r.id.clone()];
            let push = resolve_highlight_pooled(&engine.db, &r.id, &gate);
            let push_route = crate::persistence::fitness::derivations::pooled::route_highlights(
                &engine.db, &ids,
            )
            .into_iter()
            .next();
            let push_prs = ladder_section_prs(&engine.db, &r.id);
            let now_route = route_screen(&engine.db, &r.id);
            let now_sections = section_screen(&engine.db, &r.id);
            let push_in_group = now_route.group_id.is_some();
            let push_cards = now_sections.encounters;
            let attach_lines = line_snaps(&engine, &r.id, &[]);
            if compare(
                &mut disagree,
                "push/now",
                sport,
                &push,
                &Ladder {
                    route: push_route.as_ref(),
                    prs: &push_prs,
                    cards: &now_sections.cards,
                },
                &now_route,
                &now_sections,
            ) && push != Highlight::None
            {
                wrong_now += 1;
            }

            settle(&mut engine);
            let settled = resolve_highlight_pooled(&engine.db, &r.id, &gate);
            let settled_route = crate::persistence::fitness::derivations::pooled::route_highlights(
                &engine.db, &ids,
            )
            .into_iter()
            .next();
            let settled_prs = ladder_section_prs(&engine.db, &r.id);
            let route = route_screen(&engine.db, &r.id);
            let sections = section_screen(&engine.db, &r.id);
            {
                let also: Vec<String> = attach_lines.keys().cloned().collect();
                let fold_lines = line_snaps(&engine, &r.id, &also);
                let mut lost = HashSet::new();
                let mut lost_and_retimed = HashSet::new();
                if matches!(
                    push,
                    Highlight::SectionPr { .. } | Highlight::SectionPrMany { .. }
                ) {
                    for p in &push_prs {
                        if sections.prs.iter().any(|q| q.section == p.section) {
                            continue;
                        }
                        let Some(now) = sections.laps.get(&p.section) else {
                            continue;
                        };
                        lost.insert(p.section.clone());
                        if (p.mine - now.0).abs() >= 0.5 {
                            lost_and_retimed.insert(p.section.clone());
                        }
                    }
                }
                split_laps(
                    &engine,
                    &mut parted,
                    sport,
                    &r.id,
                    (&attach_lines, &fold_lines),
                    &lost_and_retimed,
                    &lost,
                );
            }

            measured += 1;
            shape.add(sport, "measured");
            if push_in_group {
                shape.add(sport, "in a route group at push time");
            }
            if push_cards > 0 {
                shape.add(sport, "section cards at push time");
            }
            if route.group_id.is_some() {
                shape.add(sport, "in a route group once settled");
            }
            if route.attempts >= 2 {
                shape.add(sport, "route with two or more comparable attempts");
            }
            if route.is_record {
                shape.add(sport, "route screen shows a record");
            }
            if sections.encounters > 0 {
                shape.add(sport, "section cards once settled");
            }
            if !sections.prs.is_empty() {
                shape.add(sport, "section card with a trophy");
            }
            if settled_route.is_some() {
                shape.add(sport, "route highlight row once settled");
            }

            rungs_push.add(sport, rung(&push));
            rungs_settled.add(sport, rung(&settled));
            if rung(&push) != rung(&settled) {
                moved.add(sport, &format!("{} -> {}", rung(&push), rung(&settled)));
            } else if push != settled {
                moved.add(sport, &format!("{} with other figures", rung(&push)));
            }

            if push != Highlight::None {
                posted_push += 1;
            }
            if settled != Highlight::None {
                posted_settled += 1;
            }
            if compare(
                &mut disagree,
                "push/settled",
                sport,
                &push,
                &Ladder {
                    route: push_route.as_ref(),
                    prs: &push_prs,
                    cards: &now_sections.cards,
                },
                &route,
                &sections,
            ) && push != Highlight::None
            {
                wrong_push += 1;
            }
            if compare(
                &mut disagree,
                "settled/settled",
                sport,
                &settled,
                &Ladder {
                    route: settled_route.as_ref(),
                    prs: &settled_prs,
                    cards: &sections.cards,
                },
                &route,
                &sections,
            ) && settled != Highlight::None
            {
                wrong_settled += 1;
            }

            // No rung though the screen shows a match.
            if matches!(push, Highlight::None) {
                if route.attempts >= 2 {
                    shape.add(sport, "no rung at push, route has other attempts");
                }
                if sections.encounters > 0 {
                    shape.add(sport, "no rung at push, section cards shown");
                }
            }
        }
        println!("logger {u}: {} s", started.elapsed().as_secs());
    }

    println!("\n{measured} activities measured");
    println!(
        "posted at push time: {posted_push}, of which disagree with the screens as they stand then: {wrong_now}, with the settled screens: {wrong_push}"
    );
    println!(
        "posted once settled: {posted_settled}, of which disagree with the settled screens: {wrong_settled}"
    );
    shape.print("shape, by sport");
    rungs_push.print("ladder at push time, by rung");
    rungs_settled.print("ladder once settled, by rung");
    moved.print("finding at push time against once settled");
    disagree.print("disagreements with the settled screens (an activity can be in several)");
    parted.print("the attach's pass against the fold's, section by section");
}
