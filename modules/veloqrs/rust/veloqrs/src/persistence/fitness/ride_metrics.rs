//! A ride's time in each zone, worked out from its stored streams against the
//! zone edges and threshold a source gave.
//!
//! The time in each zone is a total of the ride's own readings, so it is the one
//! figure Veloq works out from a ride. A ride's load, intensity, normalised
//! power, efficiency and decoupling come from intervals.icu or are blank, and
//! nothing here estimates an edge or a threshold: a ride whose sport has no
//! zones a source or the athlete set, or no FTP for its power zones, keeps no
//! zone times rather than ones binned against default bands.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::atomic::AtomicBool;

use super::sport_settings::{POWER_ZONE_OPEN_TOP_PERCENT, SportSettings, thresholds_for};
use super::zone_settings::{ZoneKind, usable_bounds, zone_bounds};
use crate::persistence::activity_figures::{Library, Published, Tally, work_off};
use crate::persistence::ride_parts::{self, Part};
use crate::persistence::start::FfiStartOutcome;
use crate::persistence::{Origin, PersistentEngine, with_persistent_engine_for};

/// One ride's samples: the second each was taken, and its power and heart rate.
#[derive(Debug, Clone, Default)]
pub(crate) struct Samples {
    pub time: Vec<f64>,
    pub watts: Vec<Option<f64>>,
    pub heart_rate: Vec<Option<f64>>,
}

/// The edges and threshold a ride is binned against, each as a source or the
/// athlete gave it. An empty list is a sport with no zones of that kind given.
#[derive(Debug, Clone, Default)]
pub(crate) struct Judged {
    pub ftp: Option<f64>,
    /// The upper edge of each power zone as a percent of FTP.
    pub power_zones: Vec<f64>,
    /// The upper edge of each heart rate zone in bpm.
    pub hr_zone_bpm: Vec<f64>,
}

/// The time a ride spent in each zone. A kind the streams or the given edges
/// cannot bin is `None`.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct ZoneTimes {
    pub power_zone_seconds: Option<[u32; 7]>,
    /// The upper edge of each power zone as a percent of FTP that
    /// `power_zone_seconds` was binned against, ending in the open top edge.
    pub power_zone_percents: Option<Vec<f64>>,
    /// One entry per heart rate zone given.
    pub hr_zone_seconds: Option<Vec<u32>>,
    /// The upper edge of each heart rate zone in bpm that `hr_zone_seconds`
    /// was binned against.
    pub hr_zone_bpm: Option<Vec<f64>>,
}

/// The longest a reading is held to cover the seconds after it. A longer gap
/// is a stop of the recorder, and none of it counts as riding.
const MAX_HOLD_SECONDS: f64 = 10.0;

/// The window normalised power rolls its mean over, in seconds.
const ROLLING_WINDOW: usize = 30;

/// The zone slots a ride's power zone times are stored in. A reading above more
/// edges than that is counted in the last. Heart rate zone times have as many
/// slots as their bands.
const ZONE_SLOTS: usize = 7;

#[derive(Debug, Clone, Copy)]
struct Second {
    watts: Option<f64>,
    heart_rate: Option<f64>,
}

/// How long a reading on this clock stands for the seconds after it: the median
/// (the lower of two) of the positive steps between consecutive stamps, or the
/// longest step of up to [`MAX_HOLD_SECONDS`] that recurs, when that is longer.
/// A step recurs when it comes at least twice and in one step in twenty, so a
/// watch that writes a reading only on a change, one to eight seconds apart, is
/// held across its usual gaps, while a single stop of the recorder is still a
/// dropout. `None` when there is no step. The one rule the curves and the zone
/// times share, applied to each channel's own stamps.
pub(crate) fn usual_spacing(stamps: impl Iterator<Item = f64>) -> Option<f64> {
    let mut previous: Option<f64> = None;
    let mut steps: Vec<f64> = Vec::new();
    for stamp in stamps {
        if let Some(before) = previous.filter(|before| stamp > *before) {
            steps.push(stamp - before);
        }
        previous = Some(stamp);
    }
    steps.sort_by(f64::total_cmp);
    let median = steps.get(steps.len().saturating_sub(1) / 2).copied()?;
    let floor = (steps.len() / 20).max(2);
    let mut recurring = median;
    let mut i = 0;
    while i < steps.len() {
        let bucket = steps[i].round();
        let end = steps[i..].partition_point(|step| step.round() <= bucket) + i;
        if end - i >= floor && steps[end - 1] <= MAX_HOLD_SECONDS {
            recurring = recurring.max(steps[end - 1]);
        }
        i = end;
    }
    Some(recurring)
}

/// The longest gap a reading is held across on this clock: the usual spacing
/// of the stamps when that is wider than [`MAX_HOLD_SECONDS`], so a stream
/// that is read every fifteen seconds counts all of them.
pub(crate) fn hold_limit(time: &[f64]) -> f64 {
    usual_spacing(time.iter().copied()).map_or(MAX_HOLD_SECONDS, |u| u.max(MAX_HOLD_SECONDS))
}

/// The seconds the reading at `i` counts for: the gap to the next stamp,
/// rounded and at least one. The last reading, a stamp that does not advance
/// and a gap past `limit` (from [`hold_limit`]) count one.
pub(crate) fn held_seconds(time: &[f64], i: usize, limit: f64) -> usize {
    time.get(i + 1)
        .map(|next| next - time[i])
        .filter(|gap| *gap > 0.0 && *gap <= limit)
        .map_or(1, |gap| gap.round().max(1.0) as usize)
}

/// One channel with each reading held across the rows after it, for as long
/// as that channel's own usual spacing. A sensor that reads every few seconds
/// on a clock that ticks faster stands for the seconds it opens, and a gap
/// longer than its usual spacing is a dropout and stays empty. Held by the
/// channel's own spacing, so the scorer and the curves count one sensor alike.
pub(crate) fn hold_by_own_spacing(time: &[f64], values: &[Option<f64>]) -> Vec<Option<f64>> {
    let present = |i: usize| {
        values
            .get(i)
            .copied()
            .flatten()
            .filter(|v| v.is_finite())
            .and(time.get(i).copied())
            .filter(|t| t.is_finite())
    };
    let mut out: Vec<Option<f64>> = values.to_vec();
    let stamps = (0..time.len()).filter_map(present);
    let Some(spacing) = usual_spacing(stamps) else {
        return out;
    };
    let mut holding: Option<(f64, f64)> = None;
    for i in 0..time.len().min(values.len()) {
        if let Some(at) = present(i) {
            holding = values[i].map(|v| (at, v));
        } else if let (Some((from, v)), Some(now)) = (holding, time.get(i).copied())
            && now > from
            && now - from < spacing
        {
            out[i] = Some(v);
        }
    }
    out
}

/// A power reading: a finite number not below zero. 0 W is coasting, and a
/// reading.
fn watts_reading(v: f64) -> bool {
    v.is_finite() && v >= 0.0
}

/// A heart rate or cadence reading: a finite number above zero. A zero is a
/// dropout or a coast, and no reading.
fn beat_reading(v: f64) -> bool {
    v.is_finite() && v > 0.0
}

/// The reading at `i` of a held series, when `valid` takes it.
fn reading_at(series: &[Option<f64>], i: usize, valid: fn(f64) -> bool) -> Option<f64> {
    series.get(i).copied().flatten().filter(|v| valid(*v))
}

/// One entry per second ridden. A reading is held across the seconds up to
/// the next one, so a recorder that logs every few seconds still counts them
/// all, and a longer gap is dropped rather than counted.
fn seconds(samples: &Samples) -> Vec<Second> {
    let watts = hold_by_own_spacing(&samples.time, &samples.watts);
    let heart_rate = hold_by_own_spacing(&samples.time, &samples.heart_rate);
    let limit = hold_limit(&samples.time);
    let mut out = Vec::with_capacity(samples.time.len());
    for i in 0..samples.time.len() {
        let held = held_seconds(&samples.time, i, limit);
        let second = Second {
            watts: reading_at(&watts, i, watts_reading),
            heart_rate: reading_at(&heart_rate, i, beat_reading),
        };
        out.extend(std::iter::repeat_n(second, held));
    }
    out
}

/// The mean of a part of a ride's power, heart rate and cadence, each reading
/// weighted by the seconds it stands for under the same hold rule as the zone
/// times. A stream logged every seven seconds weighs seven times one logged
/// each second. Power keeps 0 W; a zero heart rate or cadence is no reading.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub(crate) struct RangeMeans {
    pub watts: Option<f64>,
    pub heart_rate: Option<f64>,
    pub cadence: Option<f64>,
}

/// The time-weighted means of a part of a ride, on the clock `time`. Each
/// series is aligned to `time`. `None` for a channel with no reading in the part.
pub(crate) fn range_means(
    time: &[f64],
    watts: &[Option<f64>],
    heart_rate: &[Option<f64>],
    cadence: &[Option<f64>],
) -> RangeMeans {
    let limit = hold_limit(time);
    let mean = |series: &[Option<f64>], valid: fn(f64) -> bool| {
        let held = hold_by_own_spacing(time, series);
        let (mut total, mut total_seconds) = (0.0, 0.0);
        for i in 0..time.len() {
            if let Some(v) = reading_at(&held, i, valid) {
                let weight = held_seconds(time, i, limit) as f64;
                total += v * weight;
                total_seconds += weight;
            }
        }
        (total_seconds > 0.0).then(|| total / total_seconds)
    };
    RangeMeans {
        watts: mean(watts, watts_reading),
        heart_rate: mean(heart_rate, beat_reading),
        cadence: mean(cadence, beat_reading),
    }
}

/// Normalised power of a run of power readings: the fourth root of the mean
/// fourth power of the 30 s rolling mean. `None` when the run is shorter than
/// the window.
fn normalised_power(watts: &[f64]) -> Option<f64> {
    if watts.len() < ROLLING_WINDOW {
        return None;
    }
    let mut window: f64 = watts[..ROLLING_WINDOW].iter().sum();
    let mut fourth = 0.0;
    let mut count = 0usize;
    for end in ROLLING_WINDOW..=watts.len() {
        let mean = window / ROLLING_WINDOW as f64;
        fourth += mean.powi(4);
        count += 1;
        if end < watts.len() {
            window += watts[end] - watts[end - ROLLING_WINDOW];
        }
    }
    Some((fourth / count as f64).powf(0.25))
}

/// The normalised power of a part of a ride, held by the same clock as the
/// zone times. `None` when the part has under half a minute of power.
pub(crate) fn range_normalised_power(time: &[f64], watts: &[Option<f64>]) -> Option<f64> {
    let samples = Samples {
        time: time.to_vec(),
        watts: watts.to_vec(),
        heart_rate: Vec::new(),
    };
    let run: Vec<f64> = seconds(&samples).iter().filter_map(|s| s.watts).collect();
    normalised_power(&run)
}

/// The slot, from 0, that `value` falls in among edges given as percents of
/// `reference`. An edge belongs to the zone below it, and a reading above every
/// edge, or above the edges of more zones than there are slots, is the last.
pub(crate) fn zone_of(value: f64, bounds_percent: &[f64], reference: f64, slots: usize) -> usize {
    // Compared as value times 100 against percent times the reference, so a
    // reading that lands on a bound is not split by rounding.
    bounds_percent
        .iter()
        .take_while(|percent| value * 100.0 > **percent * reference)
        .count()
        .min(slots - 1)
}

/// The time the streams of one ride spent in each zone `judged` gives.
pub(crate) fn zone_times(samples: &Samples, judged: &Judged) -> ZoneTimes {
    let seconds = seconds(samples);
    let ftp = judged.ftp.filter(|v| v.is_finite() && *v > 0.0);
    let mut out = ZoneTimes::default();
    if let Some(ftp) = ftp
        && usable_bounds(&judged.power_zones)
        && seconds.iter().any(|s| s.watts.is_some())
    {
        let bounds = judged.power_zones.as_slice();
        let mut zones = [0u32; ZONE_SLOTS];
        for w in seconds.iter().filter_map(|s| s.watts) {
            zones[zone_of(w, bounds, ftp, ZONE_SLOTS)] += 1;
        }
        out.power_zone_seconds = Some(zones);
        let mut edges: Vec<f64> = bounds
            .iter()
            .copied()
            .take_while(|p| *p < POWER_ZONE_OPEN_TOP_PERCENT)
            .take(ZONE_SLOTS - 1)
            .collect();
        edges.push(POWER_ZONE_OPEN_TOP_PERCENT);
        out.power_zone_percents = Some(edges);
    }
    // Edges in bpm are compared as percents of 100 bpm.
    if usable_bounds(&judged.hr_zone_bpm) && seconds.iter().any(|s| s.heart_rate.is_some()) {
        let bounds = judged.hr_zone_bpm.as_slice();
        let mut zones = vec![0u32; bounds.len()];
        for hr in seconds.iter().filter_map(|s| s.heart_rate) {
            zones[zone_of(hr, bounds, 100.0, bounds.len())] += 1;
        }
        out.hr_zone_seconds = Some(zones);
        out.hr_zone_bpm = Some(bounds.to_vec());
    }
    out
}

// ============================================================================
// Storage
// ============================================================================

/// The body keys the zone times are stored under, which are the ones
/// intervals.icu's own body names them by, with the FTP the power zones were
/// binned against. Every one is cleared before a ride is binned again, so a
/// kind the streams no longer give does not outlive the others.
pub(crate) const ZONE_KEYS: [&str; 5] = [
    "icu_zone_times",
    "icu_hr_zone_times",
    "icu_power_zones",
    "icu_hr_zones",
    "icu_ftp",
];

/// The body keys earlier builds wrote onto a ride they scored, beside its
/// zone times: its load, intensity, normalised power, efficiency factor and
/// decoupling, and the mark beside an FTP they estimated. Nothing writes them
/// now; the pass at open removes them.
pub(crate) const WORKED_OUT_KEYS: [&str; 6] = [
    "icu_training_load",
    "icu_intensity",
    "icu_weighted_avg_watts",
    "icu_efficiency_factor",
    "decoupling",
    "veloq_ftp_basis",
];

/// SQL for whether an earlier build worked out the figures of the ride keyed
/// by `key`: its figures carry Veloq's mark.
pub(crate) fn veloq_scored_sql(key: &str) -> String {
    origin_sql(key, Part::Figures, "=")
}

/// SQL for whether Veloq binned the zone times of the ride keyed by `key`.
pub(crate) fn veloq_zones_sql(key: &str) -> String {
    origin_sql(key, Part::Zones, "=")
}

/// SQL for whether `part` of the ride keyed by `key` has an origin that stands
/// in `relation` to Veloq's.
fn origin_sql(key: &str, part: Part, relation: &str) -> String {
    format!(
        "EXISTS (SELECT 1 FROM ride_parts vp
                  WHERE vp.activity_id = {key} AND vp.part = '{}' AND vp.origin {relation} '{}')",
        part.as_str(),
        Origin::Veloq.as_str(),
    )
}

/// The rows the backfill owes work: a stored row no connected intervals.icu
/// holder names, other than sample data, that has power or heart rate streams
/// and whose figures and zones nobody has marked, which zones or an FTP set
/// since may now bin. A recording waiting for its upload is owed too, so it
/// has zone times until the server's replace them.
pub(crate) fn owed_from_where() -> String {
    format!(
        "FROM activity_metrics m
     WHERE NOT {}
       AND m.activity_id NOT LIKE 'demo-%'
       AND NOT EXISTS (SELECT 1 FROM ride_parts p
                        WHERE p.activity_id = m.activity_id
                          AND p.part IN ('{}', '{}'))
       AND EXISTS (SELECT 1 FROM activity_streams s
                   WHERE s.activity_id = m.activity_id
                     AND s.kind IN ('watts', 'heartrate'))",
        crate::persistence::ride_sources::served_figures_sql!("m.activity_id"),
        Part::Figures.as_str(),
        Part::Zones.as_str(),
    )
}

/// Rows binned under one hold of the engine lock.
const PAGE: usize = 25;

static RUNNING: AtomicBool = AtomicBool::new(false);

/// How many rows the backfill owes work.
pub(crate) fn owed_count(conn: &Connection) -> SqlResult<u64> {
    conn.query_row(
        &format!("SELECT COUNT(*) {}", owed_from_where()),
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| count.max(0) as u64)
}

/// Clear what earlier builds worked out, then work the owed rows off in pages,
/// each under its own hold of the engine lock, so a sync or a read waits for
/// one page and not for the library. Stops when nothing is owed, when the
/// library it began against is replaced, or when a page fails.
///
/// Answers how many rides it changed, so the caller knows whether the screens'
/// figures moved.
fn run_pass(install: u64) -> usize {
    let mut changed = 0;
    match with_persistent_engine_for(install, PersistentEngine::clear_worked_out_figures) {
        Some(Ok(cleared)) if cleared > 0 => {
            changed += cleared;
            crate::observer::notify(crate::observer::Announcement::BodyStored {
                kind: "wellness".to_string(),
                activity_id: String::new(),
            });
        }
        Some(Ok(_)) | None => {}
        Some(Err(error)) => log::warn!("[Metrics] earlier figures not cleared: {error}"),
    }
    let tally = run_pass_in(&mut Published(install));
    if tally.error.is_none() {
        settle_day(install);
    }
    changed + tally.changed as usize
}

/// Work the owed rows off in pages and record the run.
pub(crate) fn run_pass_in(library: &mut impl Library) -> Tally {
    work_off(library, "zone times", |engine, attempted| {
        engine.backfill_zone_times_page_counted(attempted, PAGE)
    })
}

/// Roll the library's curves over to today when a day has passed since they
/// were built.
fn settle_day(install: u64) {
    let outcome = with_persistent_engine_for(install, |engine| {
        super::curves_local::settle_day(&engine.db, crate::persistence::streams::wall_now_seconds())
    });
    if let Some(Err(error)) = outcome {
        log::warn!("[Metrics] new day not rolled over: {error}");
    }
}

/// [`settle_day`] on a thread of its own, so the launch never waits on it.
fn roll_day_on_thread() {
    let install = crate::persistence::engine_install();
    crate::threads::spawn_named("veloq-dayroll", move || settle_day(install));
}

/// Start a pass on a thread of its own when rows are owed or an earlier
/// build's figures are held.
///
/// It reads only what is stored, so it needs no credential. The counts read
/// through the pool, so an empty queue costs two queries and no thread. It is
/// safe to ask at every open.
pub fn start_backfill() -> FfiStartOutcome {
    let owed = |conn: &Connection| -> SqlResult<bool> {
        Ok(owed_count(conn)? > 0 || super::fitness_series::owed(conn)?)
    };
    match crate::error::with_reader(owed) {
        Ok(Ok(false)) => {
            roll_day_on_thread();
            return FfiStartOutcome::NotOwed;
        }
        Ok(Ok(true)) => {}
        _ => return FfiStartOutcome::NotReady,
    }
    let Some(slot) = crate::threads::JobSlot::claim(&RUNNING) else {
        return FfiStartOutcome::Busy;
    };
    let install = crate::persistence::engine_install();
    let part = crate::persistence::activity_figures::Part::begin();
    crate::threads::spawn_named("veloq-ridescore", move || {
        let _slot = slot;
        part.set_out();
        if run_pass(install) > 0 {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
    });
    FfiStartOutcome::Started
}

/// The sample clock of one stored activity: its own `time` series when it was
/// stored without a track, else the track's clock. `None` when it has no clock
/// or the clock has a gap.
pub(crate) fn time_axis(
    conn: &Connection,
    id: &str,
    streams: &[crate::net::types::StreamDto],
) -> Option<Vec<f64>> {
    let time: Vec<f64> = match streams.iter().find(|s| s.kind == "time") {
        Some(time) => time.data.iter().map(|t| t.unwrap_or(f64::NAN)).collect(),
        None => crate::persistence::activities::pooled::time_stream(conn, id)?
            .into_iter()
            .map(f64::from)
            .collect(),
    };
    (!time.is_empty() && time.iter().all(|t| t.is_finite())).then_some(time)
}

/// The series of one stored activity as [`Samples`]. A series that does not
/// cover the same samples as the time axis is not used.
fn samples_of(conn: &Connection, id: &str) -> Option<Samples> {
    let streams = crate::persistence::streams::pooled::activity_streams(conn, id).ok()?;
    let time = time_axis(conn, id, &streams)?;
    let covered = time.len();
    let aligned = |kind: &str| {
        streams
            .iter()
            .find(|s| s.kind == kind)
            .map(|s| &s.data)
            .filter(|data| data.len() == covered)
            .cloned()
            .unwrap_or_default()
    };
    Some(Samples {
        time,
        watts: aligned("watts"),
        heart_rate: aligned("heartrate"),
    })
}

fn has_zones(z: &ZoneTimes) -> bool {
    z.power_zone_seconds.is_some() || z.hr_zone_seconds.is_some()
}

/// The body of a binned ride: `body` with the keys intervals.icu names zone
/// times by set from `z`.
fn zoned_body(mut body: Value, z: &ZoneTimes, ftp: Option<f64>) -> Value {
    let Some(map) = body.as_object_mut() else {
        return body;
    };
    for key in ZONE_KEYS {
        map.remove(key);
    }
    if let Some(zones) = z.power_zone_seconds {
        let zones: Vec<Value> = zones
            .iter()
            .enumerate()
            .map(|(i, secs)| json!({"id": format!("Z{}", i + 1), "secs": secs}))
            .collect();
        map.insert("icu_zone_times".into(), Value::Array(zones));
        if let Some(ftp) = ftp.filter(|v| v.is_finite()) {
            map.insert("icu_ftp".into(), json!(ftp));
        }
    }
    if let Some(edges) = &z.power_zone_percents {
        map.insert("icu_power_zones".into(), json!(edges));
    }
    if let Some(zones) = &z.hr_zone_seconds {
        map.insert("icu_hr_zone_times".into(), json!(zones));
    }
    if let Some(edges) = &z.hr_zone_bpm {
        map.insert("icu_hr_zones".into(), json!(edges));
    }
    body
}

fn serves_load(body: &Value) -> bool {
    body.get("icu_training_load").is_some_and(Value::is_number)
}

/// Record whose figures and zones the ride `id` holds, the same one for both.
/// `None` is a ride nobody scored.
pub(crate) fn mark_figures(conn: &Connection, id: &str, mark: Option<Origin>) -> SqlResult<()> {
    for part in [Part::Figures, Part::Zones] {
        match mark {
            Some(origin) => ride_parts::stamp_now(conn, id, part, origin)?,
            None => ride_parts::clear(conn, id, part)?,
        }
    }
    Ok(())
}

/// intervals.icu's when the stored body of `id` serves a load, else nobody's.
fn served_mark(conn: &Connection, id: &str) -> Option<Origin> {
    let raw = crate::persistence::activity::pooled::activity_body(conn, id)
        .ok()
        .flatten()?;
    let body = serde_json::from_str::<Value>(&raw).ok()?;
    serves_load(&body).then_some(Origin::INTERVALS)
}

/// intervals.icu's body for `id` has just replaced the stored one, so whatever
/// figures and zones the ride held give way to what that body serves.
pub(crate) fn take_served_figures(conn: &Connection, id: &str) -> SqlResult<()> {
    mark_figures(conn, id, served_mark(conn, id))
}

/// Settle the origin after a metrics row was written from the stored body.
/// Zone times Veloq binned stay Veloq's, and so do figures an earlier build
/// worked out until the pass at open removes them, since only a served body
/// replaces either ([`take_served_figures`]); otherwise the body says.
pub(crate) fn settle_written_figures(conn: &Connection, id: &str) -> SqlResult<()> {
    for part in [Part::Figures, Part::Zones] {
        if ride_parts::origin_of(conn, id, part)? == Some(Origin::Veloq) {
            return Ok(());
        }
    }
    take_served_figures(conn, id)
}

impl PersistentEngine {
    /// Work out a stored activity's time in each zone from its streams, against
    /// the zone edges and FTP in force on its date as a source or the athlete
    /// gave them, and store it beside the server columns, the zones marked as
    /// Veloq's. Answers whether anything was binned.
    ///
    /// A body that carries intervals.icu's load keeps every number it has and
    /// the row is marked `intervals`. A ride whose streams give no power and no
    /// heart rate, or whose sport has no zones given, keeps no zone times
    /// rather than zeros, and loses any Veloq binned before.
    pub(crate) fn settle_zone_times(&mut self, id: &str) -> SqlResult<bool> {
        let Some(raw) = self.get_activity_body(id) else {
            return Ok(false);
        };
        let Ok(body) = serde_json::from_str::<Value>(&raw) else {
            return Ok(false);
        };
        let Some((sport, date)) = self
            .db
            .query_row(
                "SELECT sport_type, date FROM activity_metrics WHERE activity_id = ?",
                params![id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()?
        else {
            return Ok(false);
        };
        let figures = ride_parts::origin_of(&self.db, id, Part::Figures)?;
        if figures != Some(Origin::Veloq) && serves_load(&body) {
            if figures != Some(Origin::INTERVALS) {
                crate::persistence::in_write_txn(&self.db, || {
                    mark_figures(&self.db, id, Some(Origin::INTERVALS))
                })?;
            }
            return Ok(false);
        }

        let Some(samples) = samples_of(&self.db, id) else {
            return Ok(false);
        };
        let settings = SportSettings::read(&self.db);
        let given = |kind: ZoneKind| {
            let bounds = zone_bounds(&settings, &sport, kind);
            if bounds.source == crate::FfiZoneSource::Default {
                Vec::new()
            } else {
                bounds.upper
            }
        };
        let judged = Judged {
            ftp: thresholds_for(&self.db, &sport, date).ftp.map(|t| t.value),
            power_zones: given(ZoneKind::Power),
            hr_zone_bpm: given(ZoneKind::HeartRate),
        };
        let zones = zone_times(&samples, &judged);
        let binned = has_zones(&zones);
        let ours = ride_parts::origin_of(&self.db, id, Part::Zones)? == Some(Origin::Veloq);
        if !binned && !ours {
            return Ok(false);
        }

        // With no zones given any more, a ride Veloq binned loses its zone
        // times rather than keep ones its sport no longer has.
        let zoned_value = zoned_body(body.clone(), &zones, judged.ftp);
        if zoned_value == body {
            crate::persistence::in_write_txn(&self.db, || {
                if !binned {
                    ride_parts::clear(&self.db, id, Part::Zones)
                } else if ride_parts::is_below_current(&self.db, id, Part::Zones)? {
                    // The current binning gives what is stored, so the zones
                    // stand under the current version.
                    ride_parts::stamp_now(&self.db, id, Part::Zones, Origin::Veloq)
                } else {
                    Ok(())
                }
            })?;
            return Ok(false);
        }
        let zoned = zoned_value.to_string();
        let row = crate::net::intervals::metrics_from_body(&zoned, date, id)?;
        crate::persistence::begin_write_txn(&self.db)?;
        let written = (|| {
            self.db.execute(
                "UPDATE activity_bodies SET raw = ?2, updated_at = strftime('%s', 'now')
                 WHERE activity_id = ?1",
                params![id, zoned],
            )?;
            crate::persistence::body_check::stamp(&self.db, id)?;
            self.write_activity_metrics(&[&row], true)?;
            if binned {
                ride_parts::stamp_now(&self.db, id, Part::Zones, Origin::Veloq)
            } else {
                ride_parts::clear(&self.db, id, Part::Zones)
            }
        })();
        match written {
            Ok(()) => crate::persistence::commit_write_txn(&self.db)?,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        }
        self.cache_metrics(row);
        self.invalidate_perf_cache();
        Ok(true)
    }

    /// Bin up to `limit` stored source rows that have power or heart rate
    /// streams and no figures or zones from anyone, which zones set since may
    /// now bin. Skips the ids in `attempted`, which gains the ones tried.
    /// Answers how many were tried.
    #[cfg(test)]
    pub(crate) fn backfill_zone_times_page(
        &mut self,
        attempted: &mut HashSet<String>,
        limit: usize,
    ) -> SqlResult<usize> {
        self.backfill_zone_times_page_counted(attempted, limit)
            .map(|(tried, _)| tried)
    }

    /// As [`Self::backfill_zone_times_page`], and how many of the rides it
    /// tried were binned.
    pub(crate) fn backfill_zone_times_page_counted(
        &mut self,
        attempted: &mut HashSet<String>,
        limit: usize,
    ) -> SqlResult<(usize, usize)> {
        let ids: Vec<String> = self
            .db
            .prepare(&format!(
                "SELECT m.activity_id {} ORDER BY m.date DESC",
                owed_from_where()
            ))?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<SqlResult<Vec<_>>>()?
            .into_iter()
            .filter(|id| !attempted.contains(id))
            .take(limit)
            .collect();
        let mut binned = 0;
        for id in &ids {
            attempted.insert(id.clone());
            if self.settle_zone_times(id)? {
                binned += 1;
            }
        }
        Ok((ids.len(), binned))
    }
}

#[cfg(test)]
#[path = "tests/ride_metrics.rs"]
mod tests;

#[cfg(test)]
#[path = "tests/ride_metrics_store.rs"]
mod store_tests;
