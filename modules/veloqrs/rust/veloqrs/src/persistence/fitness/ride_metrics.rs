//! A ride's load, intensity, normalised power, zone times, efficiency factor and
//! decoupling, worked out from its stored streams and the athlete's thresholds.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};

use super::sport_settings::{POWER_ZONE_OPEN_TOP_PERCENT, SportSettings, thresholds_for};
use super::zone_settings::{
    DEFAULT_POWER_ZONE_PERCENTS, ZoneKind, default_bounds, usable_bounds, zone_bounds,
};
use crate::persistence::ride_parts::{self, Part};
use crate::persistence::start::FfiStartOutcome;
use crate::persistence::{Origin, PersistentEngine, with_persistent_engine_for};

/// One ride's samples: the second each was taken, and its power and heart rate.
#[derive(Debug, Clone, Default)]
pub(crate) struct Samples {
    pub time: Vec<f64>,
    pub watts: Vec<Option<f64>>,
    pub heart_rate: Vec<Option<f64>>,
    /// Speed in metres per second.
    pub speed: Vec<Option<f64>>,
}

/// The figures a ride is judged against.
#[derive(Debug, Clone, Default)]
pub(crate) struct Judged {
    pub ftp: Option<f64>,
    pub threshold_hr: Option<f64>,
    pub max_hr: Option<f64>,
    pub resting_hr: Option<f64>,
    /// Threshold pace as a speed in metres per second. Set only for a sport
    /// that is scored by pace.
    pub threshold_pace: Option<f64>,
    /// The upper edge of each power zone as a percent of FTP. Empty bins by
    /// [`DEFAULT_POWER_ZONE_PERCENTS`].
    pub power_zones: Vec<f64>,
    /// The upper edge of each heart rate zone in bpm, the athlete's or the
    /// sport settings'. Empty bins by the default heart rate bands, which are
    /// percents of `max_hr`.
    pub hr_zone_bpm: Vec<f64>,
    /// `ftp` is Veloq's own estimate, not a figure the athlete or a source gave.
    pub ftp_estimated: bool,
}

/// Which stream the load was worked out from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LoadBasis {
    Power,
    HeartRate,
    Pace,
}

/// What a ride's streams give. A figure the streams cannot give is `None`.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct RideMetrics {
    pub normalised_power: Option<f64>,
    /// Normalised power over FTP, 1.0 at threshold.
    pub intensity: Option<f64>,
    pub training_load: Option<f64>,
    pub load_basis: Option<LoadBasis>,
    pub power_zone_seconds: Option<[u32; 7]>,
    /// One entry per heart rate zone: as many as the bands the ride was binned
    /// against, so the default family gives five.
    pub hr_zone_seconds: Option<Vec<u32>>,
    /// The upper edge of each power zone as a percent of FTP that
    /// `power_zone_seconds` was binned against, ending in the open top edge.
    pub power_zone_percents: Option<Vec<f64>>,
    /// The upper edge of each heart rate zone in bpm that `hr_zone_seconds`
    /// was binned against.
    pub hr_zone_bpm: Option<Vec<f64>>,
    pub efficiency_factor: Option<f64>,
    /// First half against second half, in percent.
    pub decoupling: Option<f64>,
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

/// The steepness of the exponential weight a heart rate reserve fraction is
/// given in the heart rate load.
const HR_LOAD_STEEPNESS: f64 = 1.92;

#[derive(Debug, Clone, Copy)]
struct Second {
    watts: Option<f64>,
    heart_rate: Option<f64>,
    speed: Option<f64>,
}

/// The median (the lower of two) of the positive steps between consecutive stamps, or `None`
/// when there is no step.
fn usual_spacing(stamps: impl Iterator<Item = f64>) -> Option<f64> {
    let mut previous: Option<f64> = None;
    let mut steps: Vec<f64> = Vec::new();
    for stamp in stamps {
        if let Some(before) = previous.filter(|before| stamp > *before) {
            steps.push(stamp - before);
        }
        previous = Some(stamp);
    }
    steps.sort_by(f64::total_cmp);
    steps.get(steps.len().saturating_sub(1) / 2).copied()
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

/// One entry per second ridden. A reading is held across the seconds up to
/// the next one, so a recorder that logs every few seconds still counts them
/// all, and a longer gap is dropped rather than counted.
fn seconds(samples: &Samples) -> Vec<Second> {
    let at = |series: &[Option<f64>], i: usize| {
        series
            .get(i)
            .copied()
            .flatten()
            .filter(|v| v.is_finite() && *v >= 0.0)
    };
    let held_channel = |series: &[Option<f64>]| hold_by_own_spacing(&samples.time, series);
    let (watts, heart_rate, speed) = (
        held_channel(&samples.watts),
        held_channel(&samples.heart_rate),
        held_channel(&samples.speed),
    );
    let limit = hold_limit(&samples.time);
    let mut out = Vec::with_capacity(samples.time.len());
    for i in 0..samples.time.len() {
        let held = held_seconds(&samples.time, i, limit);
        let second = Second {
            watts: at(&watts, i),
            heart_rate: at(&heart_rate, i).filter(|hr| *hr > 0.0),
            speed: at(&speed, i),
        };
        out.extend(std::iter::repeat_n(second, held));
    }
    out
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

fn mean_heart_rate(seconds: &[Second]) -> Option<f64> {
    let (sum, n) = seconds
        .iter()
        .filter_map(|s| s.heart_rate)
        .fold((0.0, 0usize), |(sum, n), hr| (sum + hr, n + 1));
    (n > 0).then(|| sum / n as f64)
}

fn efficiency(seconds: &[Second], watts: &[f64]) -> Option<f64> {
    let np = normalised_power(watts)?;
    mean_heart_rate(seconds).map(|hr| np / hr)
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

/// The load a heart rate stream earns against a threshold: each second is
/// weighted by an exponential of its fraction of the heart rate reserve, and
/// an hour at threshold heart rate is a hundred.
fn heart_rate_load(seconds: &[Second], judged: &Judged) -> Option<f64> {
    let (threshold, max, rest) = (judged.threshold_hr?, judged.max_hr?, judged.resting_hr?);
    if !(max > rest && threshold > rest) {
        return None;
    }
    let weight = |hr: f64| {
        let fraction = ((hr - rest) / (max - rest)).clamp(0.0, 1.0);
        fraction * (HR_LOAD_STEEPNESS * fraction).exp()
    };
    let total: f64 = seconds
        .iter()
        .filter_map(|s| s.heart_rate)
        .map(weight)
        .sum();
    let at_threshold = weight(threshold);
    (total > 0.0 && at_threshold > 0.0).then(|| total / (3600.0 * at_threshold) * 100.0)
}

/// Whether a sport's threshold pace scores a ride that has no heart rate: the
/// sports the thresholds screen offers a pace for, matched by family so a
/// trail run or an open-water swim is paced like its sport.
fn scored_by_pace(sport: &str) -> bool {
    let family = crate::sport::family_of(sport);
    crate::persistence::screens::PACE_THRESHOLD_SPORTS
        .iter()
        .any(|paced| family.contains(paced))
}

/// The load a speed stream earns against a threshold pace: each second counts
/// the square of its speed over the threshold speed, so an hour at threshold
/// pace is a hundred. A second with no speed reading adds nothing.
fn pace_load(seconds: &[Second], judged: &Judged) -> Option<f64> {
    let threshold = judged
        .threshold_pace
        .filter(|v| v.is_finite() && *v > 0.0)?;
    if !seconds.iter().any(|s| s.speed.is_some()) {
        return None;
    }
    let total: f64 = seconds
        .iter()
        .filter_map(|s| s.speed)
        .map(|v| (v / threshold).powi(2))
        .sum();
    (total > 0.0).then(|| total / 3600.0 * 100.0)
}

/// Everything the streams of one ride give against `judged`.
pub(crate) fn compute(samples: &Samples, judged: &Judged) -> RideMetrics {
    let seconds = seconds(samples);
    let positive = |v: Option<f64>| v.filter(|v| v.is_finite() && *v > 0.0);
    let ftp = positive(judged.ftp);
    let has_power = seconds.iter().any(|s| s.watts.is_some());
    let watts: Vec<f64> = if has_power {
        seconds.iter().map(|s| s.watts.unwrap_or(0.0)).collect()
    } else {
        Vec::new()
    };

    let mut out = RideMetrics {
        normalised_power: normalised_power(&watts),
        ..RideMetrics::default()
    };
    if let (Some(np), Some(ftp)) = (out.normalised_power, ftp) {
        let intensity = np / ftp;
        out.intensity = Some(intensity);
        out.training_load = Some(seconds.len() as f64 / 3600.0 * np * intensity / ftp * 100.0);
        out.load_basis = Some(LoadBasis::Power);
    }
    if out.training_load.is_none()
        && let Some(load) = heart_rate_load(&seconds, judged)
    {
        out.training_load = Some(load);
        out.load_basis = Some(LoadBasis::HeartRate);
    }
    if out.training_load.is_none()
        && let Some(load) = pace_load(&seconds, judged)
    {
        out.training_load = Some(load);
        out.load_basis = Some(LoadBasis::Pace);
    }
    if let (true, Some(ftp)) = (has_power, ftp) {
        let bounds = if usable_bounds(&judged.power_zones) {
            judged.power_zones.as_slice()
        } else {
            &DEFAULT_POWER_ZONE_PERCENTS[..]
        };
        let mut zones = [0u32; ZONE_SLOTS];
        for w in &watts {
            zones[zone_of(*w, bounds, ftp, ZONE_SLOTS)] += 1;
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
    // Edges in bpm are percents of 100 bpm, so one comparison serves both. The
    // default bands are percents of max heart rate, the same family the ride
    // screen draws, so the scorer and the screen bin one ride the same way.
    let default_percent = default_bounds(ZoneKind::HeartRate);
    let hr_bins = if usable_bounds(&judged.hr_zone_bpm) {
        Some((judged.hr_zone_bpm.as_slice(), 100.0))
    } else {
        positive(judged.max_hr).map(|max| (default_percent.as_slice(), max))
    };
    if let Some((bounds, reference)) = hr_bins
        && seconds.iter().any(|s| s.heart_rate.is_some())
    {
        let mut zones = vec![0u32; bounds.len()];
        for hr in seconds.iter().filter_map(|s| s.heart_rate) {
            zones[zone_of(hr, bounds, reference, bounds.len())] += 1;
        }
        out.hr_zone_seconds = Some(zones);
        out.hr_zone_bpm = Some(bounds.iter().map(|b| b * reference / 100.0).collect());
    }
    if has_power {
        out.efficiency_factor = efficiency(&seconds, &watts);
        let half = seconds.len() / 2;
        let first = efficiency(&seconds[..half], &watts[..half]);
        let second = efficiency(&seconds[half..], &watts[half..]);
        if let (Some(first), Some(second)) = (first, second)
            && first > 0.0
        {
            out.decoupling = Some((first - second) / first * 100.0);
        }
    }
    out
}

// ============================================================================
// Storage
// ============================================================================

/// The body keys a scored ride writes, which are the ones intervals.icu's own
/// body names these figures by. Every one is cleared before a re-score, so a
/// figure the streams no longer give does not outlive the others.
pub(crate) const BODY_KEYS: [&str; 11] = [
    "icu_training_load",
    "icu_intensity",
    "icu_ftp",
    "icu_weighted_avg_watts",
    "icu_efficiency_factor",
    "decoupling",
    "icu_zone_times",
    "icu_hr_zone_times",
    "icu_power_zones",
    "icu_hr_zones",
    FTP_BASIS_KEY,
];

/// The body key that marks the FTP a ride was scored against as Veloq's
/// estimate, so the ride can be found and scored again when a figure arrives.
pub(crate) const FTP_BASIS_KEY: &str = "veloq_ftp_basis";

/// The value of [`FTP_BASIS_KEY`] for an estimated FTP.
pub(crate) const FTP_BASIS_ESTIMATE: &str = "estimate";

/// SQL for whether Veloq worked out the figures of the ride keyed by `$key`.
pub(crate) fn veloq_scored_sql(key: &str) -> String {
    figures_origin_sql(key, "=")
}

/// SQL for whether the figures of the ride keyed by `key` have an origin that
/// stands in `relation` to Veloq's.
fn figures_origin_sql(key: &str, relation: &str) -> String {
    format!(
        "EXISTS (SELECT 1 FROM ride_parts vp
                  WHERE vp.activity_id = {key} AND vp.part = '{}' AND vp.origin {relation} '{}')",
        Part::Figures.as_str(),
        Origin::Veloq.as_str(),
    )
}

/// The rows the backfill owes work: a stored row no connected intervals.icu
/// holder names, other than sample data, that has power or heart rate streams
/// and has figures from nobody or from Veloq with no load, which a threshold
/// set since may now give. A recording waiting for its upload is owed too, so
/// it has figures until the server's replace them. With `estimates`, also a
/// ride Veloq scored whose body says an estimated FTP judged it, which a figure given
/// since may replace.
fn owed_from_where(estimates: bool) -> String {
    let ours = veloq_scored_sql("m.activity_id");
    let others = figures_origin_sql("m.activity_id", "<>");
    let estimated = if estimates {
        format!(
            "
            OR ({ours}
                AND (SELECT json_extract(b.raw, '$.{FTP_BASIS_KEY}')
                     FROM activity_bodies b WHERE b.activity_id = m.activity_id)
                    = '{FTP_BASIS_ESTIMATE}')"
        )
    } else {
        String::new()
    };
    format!(
        "FROM activity_metrics m
     WHERE NOT {}
       AND m.activity_id NOT LIKE 'demo-%'
       AND NOT {others}
       AND (NOT {ours}
            OR m.training_load IS NULL{estimated})
       AND EXISTS (SELECT 1 FROM activity_streams s
                   WHERE s.activity_id = m.activity_id
                     AND s.kind IN ('watts', 'heartrate', 'velocity_smooth'))",
        crate::persistence::ride_sources::served_figures_sql!("m.activity_id"),
    )
}

/// Set when a threshold was written that a ride scored against an estimate
/// may now be judged by a higher rung of. The next pass takes it and scores
/// those rides again; a pull that changes no figure never sets it.
static ESTIMATES_OWED: AtomicBool = AtomicBool::new(false);

/// Note that a threshold figure changed, so the next pass also scores the
/// rides an estimate judged.
pub(crate) fn note_threshold_written() {
    ESTIMATES_OWED.store(true, Ordering::SeqCst);
}

/// Rows scored under one hold of the engine lock.
const PAGE: usize = 25;

static RUNNING: AtomicBool = AtomicBool::new(false);

/// How many rows the backfill owes work.
pub(crate) fn owed_count(conn: &Connection) -> SqlResult<u64> {
    conn.query_row(
        &format!(
            "SELECT COUNT(*) {}",
            owed_from_where(ESTIMATES_OWED.load(Ordering::SeqCst))
        ),
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| count.max(0) as u64)
}

/// Work the owed rows off in pages, each under its own hold of the engine
/// lock, so a sync or a read waits for one page and not for the library. Stops
/// when nothing is owed, when the library it began against is replaced, or
/// when a page fails.
///
/// Answers how many rides it scored, so the caller knows whether the screens'
/// figures moved.
fn run_pass(install: u64) -> usize {
    let mut attempted = HashSet::new();
    let mut scored = 0;
    let estimates = ESTIMATES_OWED.swap(false, Ordering::SeqCst);
    loop {
        match with_persistent_engine_for(install, |engine| {
            engine.backfill_ride_metrics_page_counted(&mut attempted, PAGE, estimates)
        }) {
            Some(Ok((0, _))) | None => {
                settle_fitness_series(install);
                settle_day(install);
                return scored;
            }
            Some(Ok((_, done))) => scored += done,
            Some(Err(error)) => {
                log::warn!("[Metrics] ride metrics backfill stopped: {error}");
                return scored;
            }
        }
        std::thread::yield_now();
    }
}

/// Fold the loads the pass settled into the wellness rows.
fn settle_fitness_series(install: u64) {
    let outcome = with_persistent_engine_for(install, |engine| {
        super::fitness_series::refresh(&engine.db, &crate::persistence::wellness::today_iso())
    });
    if let Some(Err(error)) = outcome {
        log::warn!("[Metrics] fitness series not worked out: {error}");
    }
}

/// Roll the library over to today when a day has passed since it was folded.
fn settle_day(install: u64) {
    let outcome = with_persistent_engine_for(install, |engine| {
        super::curves_local::settle_day(&engine.db, crate::persistence::streams::wall_now_seconds())
    });
    if let Some(Err(error)) = outcome {
        log::warn!("[Metrics] new day not rolled over: {error}");
    }
}

/// [`settle_day`] on a thread of its own, so the launch never waits on a fold.
fn roll_day_on_thread() {
    let install = crate::persistence::engine_install();
    crate::threads::spawn_named("veloq-dayroll", move || settle_day(install));
}

/// Start a pass on a thread of its own when rows are owed.
///
/// It reads only what is stored, so it needs no credential. The count reads
/// through the pool, so an empty queue costs one query and no thread. It is
/// safe to ask at every open.
pub fn start_backfill() -> FfiStartOutcome {
    match crate::error::with_reader(owed_count) {
        Ok(Ok(0)) => {
            roll_day_on_thread();
            return FfiStartOutcome::NotOwed;
        }
        Ok(Ok(_)) => {}
        _ => return FfiStartOutcome::NotReady,
    }
    if RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return FfiStartOutcome::Busy;
    }
    let install = crate::persistence::engine_install();
    crate::threads::spawn_named("veloq-ridescore", move || {
        if run_pass(install) > 0 {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
        RUNNING.store(false, Ordering::SeqCst);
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
        speed: aligned("velocity_smooth"),
    })
}

fn has_figures(m: &RideMetrics) -> bool {
    m.training_load.is_some()
        || m.normalised_power.is_some()
        || m.power_zone_seconds.is_some()
        || m.hr_zone_seconds.is_some()
        || m.efficiency_factor.is_some()
}

/// The body of a scored ride: `body` with the keys intervals.icu names these
/// figures by set from `m`.
fn scored_body(mut body: Value, m: &RideMetrics, ftp: Option<f64>, estimated: bool) -> Value {
    let Some(map) = body.as_object_mut() else {
        return body;
    };
    for key in BODY_KEYS {
        map.remove(key);
    }
    let finite = |v: f64| v.is_finite().then_some(v);
    let mut put = |key: &str, value: Option<f64>| {
        if let Some(v) = value.and_then(finite) {
            map.insert(key.into(), json!(v));
        }
    };
    put("icu_training_load", m.training_load);
    put("icu_intensity", m.intensity.map(|i| i * 100.0));
    if m.load_basis == Some(LoadBasis::Power) || m.power_zone_seconds.is_some() {
        put("icu_ftp", ftp);
    }
    put("icu_weighted_avg_watts", m.normalised_power);
    put("icu_efficiency_factor", m.efficiency_factor);
    put("decoupling", m.decoupling);
    if let Some(zones) = m.power_zone_seconds {
        let zones: Vec<Value> = zones
            .iter()
            .enumerate()
            .map(|(i, secs)| json!({"id": format!("Z{}", i + 1), "secs": secs}))
            .collect();
        map.insert("icu_zone_times".into(), Value::Array(zones));
    }
    if let Some(edges) = &m.power_zone_percents {
        map.insert("icu_power_zones".into(), json!(edges));
    }
    if let Some(zones) = &m.hr_zone_seconds {
        map.insert("icu_hr_zone_times".into(), json!(zones));
    }
    if let Some(edges) = &m.hr_zone_bpm {
        map.insert("icu_hr_zones".into(), json!(edges));
    }
    if estimated && map.contains_key("icu_ftp") {
        map.insert(FTP_BASIS_KEY.into(), json!(FTP_BASIS_ESTIMATE));
    }
    body
}

/// The samples whose time falls in `[from, to]` seconds from the start.
fn samples_between(samples: &Samples, from: f64, to: f64) -> Samples {
    let inside: Vec<usize> = (0..samples.time.len())
        .filter(|&i| samples.time[i] >= from && samples.time[i] <= to)
        .collect();
    let pick = |series: &[Option<f64>]| -> Vec<Option<f64>> {
        if series.is_empty() {
            return Vec::new();
        }
        inside.iter().map(|&i| series[i]).collect()
    };
    Samples {
        time: inside.iter().map(|&i| samples.time[i]).collect(),
        watts: pick(&samples.watts),
        heart_rate: pick(&samples.heart_rate),
        speed: pick(&samples.speed),
    }
}

/// An interval body with each lap's load and intensity set from the samples
/// inside it, scored as the ride is, or `None` when the body holds no laps or
/// nothing changes.
fn scored_laps(raw: &str, samples: &Samples, judged: &Judged) -> Option<String> {
    let before: Value = serde_json::from_str(raw).ok()?;
    let mut body = before.clone();
    let intervals = body.get_mut("icu_intervals")?.as_array_mut()?;
    for lap in intervals.iter_mut() {
        let Some(entry) = lap.as_object_mut() else {
            continue;
        };
        entry.remove("icu_training_load");
        entry.remove("icu_intensity");
        let (Some(from), Some(to)) = (
            entry.get("start_time").and_then(Value::as_f64),
            entry.get("end_time").and_then(Value::as_f64),
        ) else {
            continue;
        };
        let metrics = compute(&samples_between(samples, from, to), judged);
        let finite = |v: f64| v.is_finite().then_some(v);
        if let Some(load) = metrics.training_load.and_then(finite) {
            entry.insert("icu_training_load".into(), json!(load));
        }
        if let Some(intensity) = metrics.intensity.and_then(finite) {
            entry.insert("icu_intensity".into(), json!(intensity * 100.0));
        }
    }
    (body != before).then(|| body.to_string())
}

fn serves_load(body: &Value) -> bool {
    body.get("icu_training_load").is_some_and(Value::is_number)
}

/// Record who scored the ride `id`: the origin of its figures and zones, which
/// are always the same one. `None` is a ride nobody scored.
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
/// figures the ride held give way to what that body serves.
pub(crate) fn take_served_figures(conn: &Connection, id: &str) -> SqlResult<()> {
    mark_figures(conn, id, served_mark(conn, id))
}

/// Settle the origin after a metrics row was written from the stored body.
/// Veloq's figures stay Veloq's, since only a served body replaces them
/// ([`take_served_figures`]); otherwise the body says.
pub(crate) fn settle_written_figures(conn: &Connection, id: &str) -> SqlResult<()> {
    if ride_parts::origin_of(conn, id, Part::Figures)? == Some(Origin::Veloq) {
        return Ok(());
    }
    take_served_figures(conn, id)
}

impl PersistentEngine {
    /// Work out a stored activity's load, intensity, normalised power, zone
    /// times, efficiency factor and decoupling from its streams and the
    /// thresholds in force on its date, and store them beside the server
    /// columns marked as Veloq's. Answers whether anything was scored.
    ///
    /// A body that carries intervals.icu's load keeps every number it has and
    /// the row is marked `intervals`. A ride whose streams give no power and no
    /// heart rate, or whose sport has no threshold to judge it by, is left as
    /// it is, with no figures rather than zeros.
    pub(crate) fn settle_ride_metrics(&mut self, id: &str) -> SqlResult<bool> {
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
        let mark = ride_parts::origin_of(&self.db, id, Part::Figures)?;
        let ours = mark == Some(Origin::Veloq);
        if !ours && serves_load(&body) {
            if mark != Some(Origin::INTERVALS) {
                crate::persistence::in_write_txn(&self.db, || {
                    mark_figures(&self.db, id, Some(Origin::INTERVALS))
                })?;
            }
            return Ok(false);
        }

        let Some(samples) = samples_of(&self.db, id) else {
            return Ok(false);
        };
        let found = thresholds_for(&self.db, &sport, date);
        let value = |t: Option<super::sport_settings::Sourced>| t.map(|t| t.value);
        let settings = SportSettings::read(&self.db);
        let hr_zones = zone_bounds(&self.db, &settings, &sport, ZoneKind::HeartRate);
        let judged = Judged {
            power_zones: zone_bounds(&self.db, &settings, &sport, ZoneKind::Power).upper,
            // The default heart rate bands are percents of max heart rate, so
            // `compute` bins them from `max_hr` and this stays empty for them.
            hr_zone_bpm: if hr_zones.source == crate::FfiZoneSource::Default {
                Vec::new()
            } else {
                hr_zones.upper
            },
            ftp: value(found.ftp),
            ftp_estimated: found
                .ftp
                .is_some_and(|t| t.source == super::sport_settings::ThresholdSource::Estimate),
            threshold_hr: value(found.threshold_hr),
            max_hr: value(found.max_hr),
            resting_hr: value(found.resting_hr),
            threshold_pace: scored_by_pace(&sport)
                .then(|| value(found.threshold_pace))
                .flatten(),
        };
        let metrics = compute(&samples, &judged);
        if !has_figures(&metrics) {
            return Ok(false);
        }

        self.settle_lap_metrics(id, &samples, &judged)?;

        let scored_value = scored_body(body.clone(), &metrics, judged.ftp, judged.ftp_estimated);
        if scored_value == body && ours {
            // The current scoring gives what is stored, so the figures stand
            // under the current version.
            if ride_parts::is_below_current(&self.db, id, Part::Figures)?
                || ride_parts::is_below_current(&self.db, id, Part::Zones)?
            {
                crate::persistence::in_write_txn(&self.db, || {
                    mark_figures(&self.db, id, Some(Origin::Veloq))
                })?;
            }
            return Ok(false);
        }
        let scored = scored_value.to_string();
        let row = crate::net::intervals::metrics_from_body(&scored, date, id)?;
        crate::persistence::begin_write_txn(&self.db)?;
        let written = (|| {
            self.db.execute(
                "UPDATE activity_bodies SET raw = ?2, updated_at = strftime('%s', 'now')
                 WHERE activity_id = ?1",
                params![id, scored],
            )?;
            crate::persistence::body_check::stamp(&self.db, id)?;
            self.write_activity_metrics(&[&row], true)?;
            mark_figures(&self.db, id, Some(Origin::Veloq))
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

    /// Score the laps of a stored lap body, when the activity has one, with the
    /// same function and thresholds as the ride.
    fn settle_lap_metrics(
        &mut self,
        id: &str,
        samples: &Samples,
        judged: &Judged,
    ) -> SqlResult<()> {
        let Some(raw) = self.get_interval_body(id)? else {
            return Ok(());
        };
        if let Some(scored) = scored_laps(&raw, samples, judged) {
            self.rewrite_interval_body(id, &scored)?;
        }
        Ok(())
    }

    /// Settle up to `limit` stored source rows that have power or heart rate
    /// streams and either no mark or a Veloq mark with no load, which a
    /// threshold set since may now give. Skips the ids in `attempted`, which gains the
    /// ones tried. Answers how many were tried.
    #[cfg(test)]
    pub(crate) fn backfill_ride_metrics_page(
        &mut self,
        attempted: &mut HashSet<String>,
        limit: usize,
    ) -> SqlResult<usize> {
        self.backfill_ride_metrics_page_with(attempted, limit, false)
    }

    /// As [`Self::backfill_ride_metrics_page`], with the rides an estimate
    /// judged owed too when `estimates` is set.
    #[cfg(test)]
    pub(crate) fn backfill_ride_metrics_page_with(
        &mut self,
        attempted: &mut HashSet<String>,
        limit: usize,
        estimates: bool,
    ) -> SqlResult<usize> {
        self.backfill_ride_metrics_page_counted(attempted, limit, estimates)
            .map(|(tried, _)| tried)
    }

    /// As [`Self::backfill_ride_metrics_page`], and how many of the rides it
    /// tried were scored.
    pub(crate) fn backfill_ride_metrics_page_counted(
        &mut self,
        attempted: &mut HashSet<String>,
        limit: usize,
        estimates: bool,
    ) -> SqlResult<(usize, usize)> {
        let ids: Vec<String> = self
            .db
            .prepare(&format!(
                "SELECT m.activity_id {} ORDER BY m.date DESC",
                owed_from_where(estimates)
            ))?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<SqlResult<Vec<_>>>()?
            .into_iter()
            .filter(|id| !attempted.contains(id))
            .take(limit)
            .collect();
        let mut scored = 0;
        for id in &ids {
            attempted.insert(id.clone());
            if self.settle_ride_metrics(id)? {
                scored += 1;
            }
        }
        Ok((ids.len(), scored))
    }
}

#[cfg(test)]
#[path = "tests/ride_metrics.rs"]
mod tests;

#[cfg(test)]
#[path = "tests/ride_metrics_store.rs"]
mod store_tests;
