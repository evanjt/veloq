//! Which source supplies each part of a ride more than one source holds.
//!
//! A join is a source reaching a ride the library already holds under another
//! key: an imported file, a Garmin original, a recording made on this phone or
//! a health store's session. Every join asks [`choose`] which parts it gives,
//! so a ride reads the same whichever source arrived first. The answer reads
//! what gave each part from `ride_parts`:
//!
//! - A device's own file (a Garmin original, an imported file, a recording made
//!   on this phone) outranks a health store's copy, which holds what a device
//!   wrote as the store kept it.
//! - What intervals.icu serves stays: a join replaces none of its body, track
//!   or laps, and its figures stay where it serves them.
//! - Between two sources of one standing a part stays with the one that gave it.
//! - A part the ride does not hold is taken from a device's file that offers
//!   it. A health store's copy fills no gap, which stays owed to a download.
//! - The athlete's name and notes outrank every source: the body write keeps
//!   an edit whatever the join gives.
//!
//! The track and the series are one choice, since the series index the track,
//! and the laps follow the series they address. The figures and zones are
//! worked out again from what the join leaves, so no join chooses them.

use rusqlite::{Connection, Result as SqlResult, params};

use super::codec;
use super::originals;
use super::ride_identity;
use super::ride_parts::{self, Part};
use super::source_kind::{Origin, SourceKind};
use crate::GpsPoint;

/// How far a source speaks for a ride's own parts: a health store's copy, a
/// device's file, then what intervals.icu serves.
const fn standing(kind: SourceKind) -> u8 {
    match kind {
        SourceKind::HealthConnect | SourceKind::AppleHealth => 1,
        SourceKind::Garmin | SourceKind::Files | SourceKind::Phone => 2,
        SourceKind::Intervals => 3,
    }
}

/// Whether a source of `offered` gives a part `held` gave until now. A part
/// nothing gave is taken, and one worked out on this phone is not a source's
/// to give.
#[must_use]
pub const fn outranks(offered: SourceKind, held: Option<Origin>) -> bool {
    match held {
        None => true,
        Some(Origin::Source(kind)) => standing(offered) > standing(kind),
        Some(Origin::Veloq) => false,
    }
}

/// What a join takes from the source it offers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Supply {
    /// The name, notes, device and measured totals.
    pub body: bool,
    /// The track and series, replacing the ones the ride holds.
    pub track: bool,
}

impl Supply {
    /// Whether the join gives the ride anything.
    #[must_use]
    pub const fn any(self) -> bool {
        self.body || self.track
    }
}

/// What gave the ride's track, else its series.
fn track_origin(conn: &Connection, row: &str) -> SqlResult<Option<Origin>> {
    Ok(
        ride_parts::origin_of(conn, row, Part::Track)?.or(ride_parts::origin_of(
            conn,
            row,
            Part::Series,
        )?),
    )
}

/// What gave the ride's body: its own stamp, else intervals.icu when it serves
/// the ride, else what gave its track, series or sets.
fn body_origin(conn: &Connection, row: &str) -> SqlResult<Option<Origin>> {
    let stub = super::activity_held_back::of(conn, row)?.is_some();
    for part in [
        Part::Body,
        Part::ServerFigures,
        Part::Track,
        Part::Series,
        Part::Strength,
    ] {
        // A stub is no figures: intervals.icu names the ride and serves none
        // of it, whatever stamp an older sync left.
        if stub && matches!(part, Part::ServerFigures) {
            continue;
        }
        if let Some(origin) = ride_parts::origin_of(conn, row, part)? {
            return Ok(Some(origin));
        }
    }
    Ok(None)
}

/// Whether the ride holds a track or any series.
pub(crate) fn holds_track(conn: &Connection, row: &str) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM gps_tracks WHERE activity_id = ?1)
             OR EXISTS (SELECT 1 FROM activity_streams WHERE activity_id = ?1)",
    )?
    .query_row(params![row], |r| r.get(0))
}

/// Which parts a source of `offered` gives the ride `row` it joins, holding a
/// track when `offers_track` is set.
///
/// The track and series replace the ride's own when the source outranks what
/// gave them and holds a track to index its series on. A ride holding neither
/// is filled by the join's own rule, which this leaves to the caller. A ride
/// whose track, series and body carry no stamp is one stored before parts were
/// stamped, and keeps what it holds.
///
/// # Errors
///
/// Fails when the stamps cannot be read.
pub fn choose(
    conn: &Connection,
    row: &str,
    offered: SourceKind,
    offers_track: bool,
) -> SqlResult<Supply> {
    let track = match track_origin(conn, row)? {
        Some(held) => offers_track && outranks(offered, Some(held)),
        None => false,
    } && holds_track(conn, row)?;
    let body = match body_origin(conn, row)? {
        Some(held) => outranks(offered, Some(held)),
        None => false,
    };
    Ok(Supply { body, track })
}

/// How many times as long as the ride's own record a joining file must run
/// to cover it: a recording that stopped early, or a stub, against the whole
/// of the ride.
const COVER_FACTOR: i64 = 2;

/// How far a point of the shorter track may lie from the longer, in metres,
/// and still be on its path.
const AGREEING_METRES: f64 = 200.0;

/// Whether a file of `offered` seconds covers a ride recorded for `held`
/// seconds by a clear margin. A ride with no length, or none above zero, is a
/// stub every file covers.
#[must_use]
pub fn covers(held: Option<i64>, offered: Option<i64>) -> bool {
    let Some(offered) = offered.filter(|&secs| secs > 0) else {
        return false;
    };
    held.filter(|&secs| secs > 0)
        .is_none_or(|held| offered >= held.saturating_mul(COVER_FACTOR))
}

/// The most points of the shorter track checked against the longer.
const PATH_SAMPLES: usize = 64;

/// The ground a track covers, in metres, summed along its points. A device
/// that saves a point every few seconds holds fewer points over a longer path,
/// so the count of points does not say which track is shorter.
fn path_metres(track: &[GpsPoint]) -> f64 {
    track
        .windows(2)
        .map(|pair| {
            super::distance::haversine_distance_meters(
                pair[0].latitude,
                pair[0].longitude,
                pair[1].latitude,
                pair[1].longitude,
            )
        })
        .sum()
}

/// Whether the held track and the file's track are one path: most of the
/// shorter, by ground covered, lies on the longer, whichever starts first. A file that began late
/// or stopped early is still the ride, and two people who start together and
/// part are not. A held track of no points agrees with any.
#[must_use]
pub fn tracks_agree(held: &[GpsPoint], offered: &[GpsPoint]) -> bool {
    if held.is_empty() {
        return true;
    }
    if offered.is_empty() {
        return false;
    }
    let (shorter, longer) = if path_metres(held) <= path_metres(offered) {
        (held, offered)
    } else {
        (offered, held)
    };
    let step = shorter.len().div_ceil(PATH_SAMPLES);
    let (mut checked, mut far) = (0usize, 0usize);
    for point in shorter.iter().step_by(step) {
        checked += 1;
        let near = longer.iter().any(|other| {
            super::distance::haversine_distance_meters(
                point.latitude,
                point.longitude,
                other.latitude,
                other.longitude,
            ) <= AGREEING_METRES
        });
        if !near {
            far += 1;
        }
    }
    far * 2 <= checked
}

/// Whether a file that joined a row by its start alone is another ride: both
/// hold a track and the two are not one path. Two people who start together
/// share a start and not a route, so a track is the only tell. A row or a file
/// with no track has nothing to disagree with.
#[must_use]
pub fn apart_tracks(held: &[GpsPoint], offered: &[GpsPoint]) -> bool {
    !held.is_empty() && !offered.is_empty() && !tracks_agree(held, offered)
}

/// The track `row` holds, empty for a row that holds none.
#[must_use]
pub fn held_track(conn: &Connection, row: &str) -> Vec<GpsPoint> {
    codec::read_track(conn, row)
        .into_option("held_track", row)
        .unwrap_or_default()
}

/// Whether intervals.icu serves the ride's body, whose figures a join leaves.
pub fn served(conn: &Connection, row: &str) -> SqlResult<bool> {
    Ok(body_origin(conn, row)? == Some(Origin::Source(SourceKind::Intervals)))
}

/// What a join of `offered` takes from a ride it covers by a clear margin,
/// whatever stood behind the parts the ride holds: the track and the series
/// when the file holds a track, and the body's measured totals. A ride
/// intervals.icu serves in full takes nothing, and neither does one whose
/// track the file's does not agree with.
///
/// # Errors
///
/// Fails when the stamps cannot be read.
pub fn cover(
    conn: &Connection,
    row: &str,
    held_secs: Option<i64>,
    offered_secs: Option<i64>,
    agrees: bool,
    offers_track: bool,
) -> SqlResult<Supply> {
    if !agrees || !covers(held_secs, offered_secs) || served(conn, row)? {
        return Ok(Supply::default());
    }
    Ok(Supply {
        body: true,
        track: offers_track,
    })
}

/// What a join of `offered` takes from a ride that holds a track and no series,
/// such as a recording the phone saved alone: the series, indexed on the
/// file's track, when the two are one path. A track a source of a higher
/// standing gave, or the phone worked out itself, is left alone, and so is a
/// health store's copy, which fills no gap. The body stays with its holder.
///
/// # Errors
///
/// Fails when the stamps cannot be read.
pub fn fill_series(
    conn: &Connection,
    row: &str,
    offered: SourceKind,
    agrees: bool,
    offers_track: bool,
) -> SqlResult<Supply> {
    if !agrees || !offers_track || offered.is_health_store() {
        return Ok(Supply::default());
    }
    let track = match ride_parts::origin_of(conn, row, Part::Track)? {
        Some(Origin::Source(held)) => standing(held) <= standing(offered),
        Some(Origin::Veloq) => false,
        None => true,
    };
    let bare: bool = conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM gps_tracks WHERE activity_id = ?1)
                 AND NOT EXISTS (SELECT 1 FROM activity_streams WHERE activity_id = ?1)",
        )?
        .query_row(params![row], |r| r.get(0))?;
    Ok(Supply {
        body: false,
        track: track && bare,
    })
}

/// Whether the source `kind` gave the ride any part it holds.
///
/// # Errors
///
/// Fails when the stamps cannot be read.
pub fn gave_any(conn: &Connection, row: &str, kind: SourceKind) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM ride_parts WHERE activity_id = ?1 AND origin = ?2)",
    )?
    .query_row(params![row, Origin::from(kind).as_str()], |r| r.get(0))
}

/// What a joining source's file becomes beside the original a ride holds.
enum Keeping {
    /// Held beside the original and never becoming it.
    SetAside,
    /// Replaces a health store's copy as the original.
    Replace,
    /// Kept as the original when it is the fuller one.
    Fuller,
}

/// How a file of `source` is kept by a join that gave the ride parts when
/// `gave` is set.
fn keeping(conn: &Connection, row: &str, source: SourceKind, gave: bool) -> SqlResult<Keeping> {
    if source.is_health_store() && !gave {
        return Ok(Keeping::SetAside);
    }
    let held_copy = originals::original_format_of(conn, row)?.as_deref() == Some("health");
    if gave && held_copy && !source.is_health_store() {
        return Ok(Keeping::Replace);
    }
    Ok(Keeping::Fuller)
}

/// Which parts a join of `source` gives the ride `row`, whichever of the three
/// rules gives them: [`choose`] for the track and body a source of higher
/// standing replaces, [`cover`] for a file that runs well past the ride, and
/// [`fill_series`] for a ride holding a track and no series. `agrees` is
/// whether the file's track is the ride's path, and `offered_secs` the file's
/// elapsed seconds.
///
/// # Errors
///
/// Fails when the stamps cannot be read.
pub fn joining(
    conn: &Connection,
    row: &str,
    source: SourceKind,
    offers_track: bool,
    agrees: bool,
    offered_secs: Option<i64>,
) -> SqlResult<Supply> {
    let chosen = choose(conn, row, source, offers_track)?;
    let covered = cover(
        conn,
        row,
        ride_identity::elapsed_of(conn, row)?,
        offered_secs,
        agrees,
        offers_track,
    )?;
    let filled = fill_series(conn, row, source, agrees, offers_track)?;
    Ok(Supply {
        body: chosen.body || covered.body || filled.body,
        track: chosen.track || covered.track || filled.track,
    })
}

/// Whether [`keep_offered`] would make `bytes` the original of `row`.
///
/// # Errors
///
/// Fails when the originals cannot be read.
pub fn would_become_original(
    conn: &Connection,
    row: &str,
    source: SourceKind,
    bytes: &[u8],
    gave: bool,
) -> SqlResult<bool> {
    Ok(match keeping(conn, row, source, gave)? {
        Keeping::SetAside => false,
        Keeping::Replace => true,
        Keeping::Fuller => {
            let held = conn
                .prepare_cached("SELECT 1 FROM ride_originals WHERE activity_id = ?1")?
                .exists([row])?;
            !held || originals::would_replace(conn, row, bytes)?
        }
    })
}

/// Keep the file a joining source offers. A health store's copy that gave the
/// ride nothing is held beside the original and never becomes it, so the ride
/// is not named by it or rebuilt from it. A device's file that gave the ride
/// its parts replaces a health store's copy as the original. Any other file is
/// kept as the original when it is the fuller one.
///
/// # Errors
///
/// Fails when the file cannot be kept.
pub fn keep_offered(
    conn: &Connection,
    row: &str,
    source: SourceKind,
    format: &str,
    bytes: &[u8],
    gave: bool,
    now: i64,
) -> SqlResult<()> {
    match keeping(conn, row, source, gave)? {
        Keeping::SetAside => originals::set_aside(conn, row, source, format, bytes, now),
        Keeping::Replace => originals::replace_original(conn, row, source, format, bytes, now),
        Keeping::Fuller => originals::keep_fuller(conn, row, source, format, bytes, now),
    }
}

/// The streams a lag is read from, in the order they are trusted: power, then
/// speed, then cadence.
const WATTS: &str = "watts";
const VELOCITY: &str = "velocity_smooth";
const CADENCE: &str = "cadence";
const LAG_STREAMS: [&str; 3] = [WATTS, VELOCITY, CADENCE];

/// The furthest a sample stands for a second, in seconds. Measured on 17
/// real pairs: recorders write one sample every 1 to 5 s, so 10 s bridges a
/// missed sample and no more.
const HOLD_SECONDS: i64 = 10;
/// The largest clock offset searched either way, in seconds. A sensor that
/// records by itself was out by 183 to 435 s on the measured pairs.
const MAX_LAG_SECONDS: i64 = 600;
/// The correlation a series must reach at its best lag. Measured: a true
/// pairing of power, road speed or cadence reached 0.89 or more, and speed
/// between a trainer's head unit and a virtual ride reached 0.41 at most.
const MIN_CORRELATION: f64 = 0.85;
/// The seconds both series must hold at a lag for its correlation to count.
const MIN_SHARED_SECONDS: usize = 300;

/// A recording's own clock: its start in Unix seconds and each sample's
/// seconds from it.
#[derive(Debug, Clone, Copy)]
pub struct Clock<'a> {
    pub start_unix: i64,
    pub seconds: &'a [u32],
}

/// One series of a recording, a value or a gap per sample of its clock.
#[derive(Debug, Clone, Copy)]
pub struct Channel<'a> {
    pub name: &'a str,
    pub values: &'a [Option<f64>],
}

/// A recording of an activity: its clock and the series that run on it.
#[derive(Debug, Clone, Copy)]
pub struct Recording<'a> {
    pub clock: Clock<'a>,
    pub streams: &'a [Channel<'a>],
}

/// One series with the clock it runs on.
#[derive(Debug, Clone, Copy)]
pub struct Samples<'a> {
    pub clock: Clock<'a>,
    pub values: &'a [Option<f64>],
}

/// A series on whole seconds of the wall clock, each second taking the nearest
/// sample when one lies within [`HOLD_SECONDS`] of it. The nearest sample
/// rather than the last one, so a series at 5 s does not read 2 s late.
struct Timeline {
    origin: i64,
    values: Vec<Option<f64>>,
}

impl Timeline {
    fn new(samples: Samples<'_>) -> Self {
        let at = |i: usize| samples.clock.start_unix + i64::from(samples.clock.seconds[i]);
        let n = samples.clock.seconds.len().min(samples.values.len());
        if n == 0 {
            return Self {
                origin: 0,
                values: Vec::new(),
            };
        }
        let origin = (0..n).map(at).min().unwrap_or(0) - HOLD_SECONDS;
        let end = (0..n).map(at).max().unwrap_or(origin) + HOLD_SECONDS;
        let mut values = vec![None; usize::try_from(end - origin + 1).unwrap_or(0)];
        let mut nearest = 0;
        for (slot, value) in values.iter_mut().enumerate() {
            let second = origin + i64::try_from(slot).unwrap_or(0);
            while nearest + 1 < n && (at(nearest + 1) - second).abs() < (at(nearest) - second).abs()
            {
                nearest += 1;
            }
            if (at(nearest) - second).abs() <= HOLD_SECONDS {
                *value = samples.values[nearest].filter(|v| v.is_finite());
            }
        }
        Self { origin, values }
    }

    fn at(&self, second: i64) -> Option<f64> {
        let slot = usize::try_from(second - self.origin).ok()?;
        self.values.get(slot).copied().flatten()
    }

    /// The Pearson correlation of this series with `other` read `lag` seconds
    /// later, and the seconds both hold.
    fn correlation(&self, other: &Self, lag: i64) -> Option<(f64, usize)> {
        let (mut n, mut sx, mut sy, mut sxx, mut syy, mut sxy) = (0_usize, 0.0, 0.0, 0.0, 0.0, 0.0);
        for (i, held) in self.values.iter().enumerate() {
            let Some(x) = *held else { continue };
            let second = self.origin + i64::try_from(i).unwrap_or(0) + lag;
            let Some(y) = other.at(second) else { continue };
            n += 1;
            sx += x;
            sy += y;
            sxx += x * x;
            syy += y * y;
            sxy += x * y;
        }
        if n == 0 {
            return None;
        }
        let count = n as f64;
        let cov = sxy - sx * sy / count;
        let var_x = sxx - sx * sx / count;
        let var_y = syy - sy * sy / count;
        if var_x <= f64::EPSILON || var_y <= f64::EPSILON {
            return None;
        }
        Some((cov / (var_x * var_y).sqrt(), n))
    }

    /// The lag in range whose correlation is highest over enough shared seconds.
    fn best_lag(&self, other: &Self) -> Option<(i64, f64)> {
        let mut best: Option<(i64, f64)> = None;
        for lag in -MAX_LAG_SECONDS..=MAX_LAG_SECONDS {
            let Some((r, shared)) = self.correlation(other, lag) else {
                continue;
            };
            if shared >= MIN_SHARED_SECONDS && best.is_none_or(|(_, top)| r > top) {
                best = Some((lag, r));
            }
        }
        best
    }
}

fn channel<'a>(recording: &Recording<'a>, name: &str) -> Option<Samples<'a>> {
    let found = recording.streams.iter().find(|c| c.name == name)?;
    holds_reading(found.values).then_some(Samples {
        clock: recording.clock,
        values: found.values,
    })
}

/// The seconds to add to the held recording's clock to read the offered one,
/// found from the first of power, speed and cadence both carry whose best
/// correlation reaches 0.85 over 300 shared seconds. `None` when none does:
/// the wall clock alone is never an answer.
#[must_use]
pub fn lag_between(held: &Recording<'_>, offered: &Recording<'_>) -> Option<i64> {
    LAG_STREAMS.iter().find_map(|name| {
        let (a, b) = (channel(held, name)?, channel(offered, name)?);
        let (lag, r) = Timeline::new(a).best_lag(&Timeline::new(b))?;
        (r >= MIN_CORRELATION).then_some(lag)
    })
}

/// Whether any sample is a reading. A gap is none, and for heart rate so is
/// zero. A series with one valid sample is held and is never filled in part.
#[must_use]
pub fn holds_reading(samples: &[Option<f64>]) -> bool {
    samples
        .iter()
        .any(|v| v.is_some_and(|x| x.is_finite() && x != 0.0))
}

/// The offered series on the held recording's samples: each takes the offered
/// value at its own second plus `lag` when a sample lies within
/// [`HOLD_SECONDS`] of it, else a gap.
#[must_use]
pub fn laid_on(held: &Clock<'_>, offered: &Samples<'_>, lag: i64) -> Vec<Option<f64>> {
    let timeline = Timeline::new(*offered);
    held.seconds
        .iter()
        .map(|&s| timeline.at(held.start_unix + i64::from(s) + lag))
        .collect()
}

/// The readings a second recording may fill where a ride holds none: what a
/// sensor reads of the athlete or the air. The track, distance, speed and
/// altitude are the ride's own measure of its motion, so another recording's
/// are a second reading of the same thing and are never laid beside them.
pub const FILLED_READINGS: [&str; 4] = ["heartrate", "watts", "cadence", "temp"];

/// The readings a second recording gives a ride, laid on the ride's samples.
#[derive(Debug, Clone, PartialEq)]
pub struct Fill {
    /// The seconds added to the ride's clock to read the offered recording.
    pub lag: i64,
    /// Each reading the ride held none of, in [`FILLED_READINGS`] order, one
    /// value or gap per sample of the ride.
    pub readings: Vec<(&'static str, Vec<Option<f64>>)>,
}

/// What `offered` gives the ride recorded as `held`: each of
/// [`FILLED_READINGS`] the ride holds no reading of and the offered recording
/// does, laid on the ride's samples at the lag [`lag_between`] finds. A
/// reading the ride holds any of is never filled in part, and none is filled
/// when the two cannot be lined up, so the clocks alone place nothing. `None`
/// when nothing is filled.
#[must_use]
pub fn fill(held: &Recording<'_>, offered: &Recording<'_>) -> Option<Fill> {
    fn reading<'a>(recording: &Recording<'a>, name: &str) -> Option<&'a [Option<f64>]> {
        recording
            .streams
            .iter()
            .find(|c| c.name == name)
            .map(|c| c.values)
            .filter(|values| holds_reading(values))
    }
    let wanted: Vec<(&'static str, &[Option<f64>])> = FILLED_READINGS
        .iter()
        .filter(|name| reading(held, name).is_none())
        .filter_map(|&name| Some((name, reading(offered, name)?)))
        .collect();
    if wanted.is_empty() {
        return None;
    }
    let lag = lag_between(held, offered)?;
    let readings: Vec<_> = wanted
        .into_iter()
        .map(|(name, values)| {
            let samples = Samples {
                clock: offered.clock,
                values,
            };
            (name, laid_on(&held.clock, &samples, lag))
        })
        .filter(|(_, laid)| holds_reading(laid))
        .collect();
    (!readings.is_empty()).then_some(Fill { lag, readings })
}

/// The source a reading of the ride `row` was filled from and the lag it was
/// read at, `None` for a reading the ride's own source gave or one it does not
/// hold.
///
/// # Errors
///
/// Fails when the row cannot be read.
pub fn filled_from(conn: &Connection, row: &str, kind: &str) -> SqlResult<Option<(Origin, i64)>> {
    use rusqlite::OptionalExtension;
    let found: Option<(Option<String>, Option<i64>)> = conn
        .prepare_cached(
            "SELECT filled_from, filled_lag FROM activity_streams
             WHERE activity_id = ?1 AND kind = ?2",
        )?
        .query_row(params![row, kind], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    Ok(found.and_then(|(from, lag)| Some((Origin::parse(from.as_deref()?)?, lag.unwrap_or(0)))))
}

/// Every series of the ride `row` that a second recording filled, with the
/// source it was read from and the lag it was read at, in kind order. A series
/// the ride's own source gave is left out.
///
/// # Errors
///
/// Fails when the rows cannot be read.
pub fn filled_series(conn: &Connection, row: &str) -> SqlResult<Vec<(String, SourceKind, i64)>> {
    let kinds: Vec<String> = conn
        .prepare_cached(
            "SELECT kind FROM activity_streams
             WHERE activity_id = ?1 AND filled_from IS NOT NULL ORDER BY kind",
        )?
        .query_map(params![row], |r| r.get(0))?
        .collect::<SqlResult<_>>()?;
    let mut filled = Vec::with_capacity(kinds.len());
    for kind in kinds {
        if let Some((Origin::Source(source), lag)) = filled_from(conn, row, &kind)? {
            filled.push((kind, source, lag));
        }
    }
    Ok(filled)
}

/// A recording's series as [`Channel`]s, those whose length is its clock's.
fn channels_of<'a>(
    streams: &'a [crate::net::types::StreamDto],
    samples: usize,
) -> Vec<Channel<'a>> {
    streams
        .iter()
        .filter(|s| s.data.len() == samples)
        .map(|s| Channel {
            name: s.kind.as_str(),
            values: &s.data,
        })
        .collect()
}

/// A clock series in whole seconds, `None` when any sample has none.
fn seconds_of(time: &[f64]) -> Option<Vec<u32>> {
    time.iter()
        .map(|&t| (t.is_finite() && t >= 0.0).then(|| t.round() as u32))
        .collect()
}

/// When the ride `row` started, in Unix seconds: the start its file recorded,
/// else the UTC start its body names.
fn start_unix_of(conn: &Connection, row: &str, body: &str) -> SqlResult<Option<i64>> {
    use rusqlite::OptionalExtension;
    let recorded: Option<i64> = conn
        .prepare_cached("SELECT start_utc FROM ride_identity WHERE activity_id = ?1")?
        .query_row(params![row], |r| r.get(0))
        .optional()?
        .flatten();
    Ok(recorded.or_else(|| {
        let raw: serde_json::Value = serde_json::from_str(body).ok()?;
        chrono::DateTime::parse_from_rfc3339(raw.get("start_date")?.as_str()?)
            .ok()
            .map(|at| at.timestamp())
    }))
}

/// A second recording of a ride, as a join offers it: its series, the clock
/// they run on, and its start in Unix seconds.
#[derive(Debug, Clone, Copy)]
pub struct Offered<'a> {
    pub streams: &'a [crate::net::types::StreamDto],
    pub clock: &'a [u32],
    pub start_unix: i64,
    pub origin: Origin,
}

impl super::PersistentEngine {
    /// Give the stored ride `row` each reading it holds none of that the
    /// offered recording carries, lined up by [`fill`], and name the
    /// recording's source on each. The kinds filled, none when nothing was.
    ///
    /// The ride's other series, its track and the stamp of what gave them
    /// stay, and so do its laps, which address its own samples.
    pub(crate) fn fill_missing_readings(
        &mut self,
        row: &str,
        offered: &Offered<'_>,
    ) -> SqlResult<Vec<&'static str>> {
        let Some(body) = self.get_activity_body(row) else {
            return Ok(Vec::new());
        };
        let Some(start_unix) = start_unix_of(&self.db, row, &body)? else {
            return Ok(Vec::new());
        };
        let held_streams = self.load_activity_streams(row)?;
        let Some(held_clock) =
            crate::persistence::fitness::ride_metrics::time_axis(&self.db, row, &held_streams)
                .as_deref()
                .and_then(seconds_of)
        else {
            return Ok(Vec::new());
        };
        let held_channels = channels_of(&held_streams, held_clock.len());
        let offered_channels = channels_of(offered.streams, offered.clock.len());
        let held = Recording {
            clock: Clock {
                start_unix,
                seconds: &held_clock,
            },
            streams: &held_channels,
        };
        let offered_recording = Recording {
            clock: Clock {
                start_unix: offered.start_unix,
                seconds: offered.clock,
            },
            streams: &offered_channels,
        };
        let Some(found) = fill(&held, &offered_recording) else {
            return Ok(Vec::new());
        };
        // A ride whose series carry their own `time` is in its samples' index.
        let index = if held_streams.iter().any(|s| s.kind == "time") {
            super::streams::SeriesIndex::Samples
        } else {
            super::streams::SeriesIndex::Track
        };
        let streams: Vec<crate::net::types::StreamDto> = found
            .readings
            .iter()
            .map(|(kind, data)| crate::net::types::StreamDto {
                kind: (*kind).to_string(),
                data: data.clone(),
                data2: None,
                lists: None,
            })
            .collect();
        super::in_write_txn(&self.db, || {
            self.write_filled_streams(row, &streams, index, (offered.origin, found.lag))
        })?;
        self.invalidate_perf_cache();
        Ok(found.readings.iter().map(|(kind, _)| *kind).collect())
    }
}

#[cfg(test)]
mod lag_tests {
    use super::*;

    /// A seeded stream of numbers in [0, 1).
    struct Seeded(u64);

    impl Seeded {
        fn next(&mut self) -> f64 {
            self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^= z >> 31;
            (z >> 11) as f64 / (1u64 << 53) as f64
        }
    }

    /// A ride's value at each second: random targets 15 to 40 s apart, joined by lines.
    fn ride(seed: u64, seconds: usize) -> Vec<f64> {
        let mut rng = Seeded(seed);
        let mut out = Vec::with_capacity(seconds);
        let mut from = rng.next() * 10.0;
        while out.len() < seconds {
            let to = rng.next() * 10.0;
            let span = 15 + (rng.next() * 25.0) as usize;
            for k in 0..span {
                out.push(from + (to - from) * k as f64 / span as f64);
            }
            from = to;
        }
        out.truncate(seconds);
        out
    }

    const START: i64 = 1_700_000_000;

    /// A recording of `truth` every `step` seconds, whose own clock reads the
    /// ride `shift` seconds late.
    struct Made {
        start: i64,
        clock: Vec<u32>,
        values: Vec<Option<f64>>,
    }

    fn record(truth: &[f64], step: usize, shift: i64) -> Made {
        let picks: Vec<usize> = (0..truth.len()).step_by(step).collect();
        Made {
            start: START + shift,
            clock: picks.iter().map(|&p| p as u32).collect(),
            values: picks.iter().map(|&p| Some(truth[p])).collect(),
        }
    }

    fn clock(m: &Made) -> Clock<'_> {
        Clock {
            start_unix: m.start,
            seconds: &m.clock,
        }
    }

    fn lag(held: (&'static str, &Made), offered: (&'static str, &Made)) -> Option<i64> {
        lag_of(&[held], &[offered])
    }

    fn streams<'a>(c: &'a [(&'static str, Vec<Option<f64>>)]) -> Vec<Channel<'a>> {
        c.iter()
            .map(|(n, v)| Channel {
                name: n,
                values: v.as_slice(),
            })
            .collect()
    }

    fn lag_of(held: &[(&'static str, &Made)], offered: &[(&'static str, &Made)]) -> Option<i64> {
        let channels = |side: &[(&'static str, &Made)]| -> Vec<(&'static str, Vec<Option<f64>>)> {
            side.iter().map(|(n, m)| (*n, m.values.clone())).collect()
        };
        let (h, o) = (channels(held), channels(offered));
        let (hs, os) = (streams(&h), streams(&o));
        lag_between(
            &Recording {
                clock: clock(held[0].1),
                streams: &hs,
            },
            &Recording {
                clock: clock(offered[0].1),
                streams: &os,
            },
        )
    }

    #[test]
    fn speed_at_two_rates_with_a_late_clock_finds_the_lag() {
        let truth = ride(1, 1800);
        let held = record(&truth, 1, 0);
        let offered = record(&truth, 5, 249);
        let found = lag((VELOCITY, &held), (VELOCITY, &offered)).expect("a lag");
        assert!((found - 249).abs() <= 1, "found {found}");
    }

    #[test]
    fn power_is_preferred_to_a_speed_series_that_disagrees() {
        let watts = ride(2, 1800);
        let held_power = record(&watts, 1, 0);
        let offered_power = record(&watts, 1, 7);
        let speed = ride(3, 1900);
        let mut held_speed = record(&watts, 1, 0);
        held_speed.values = speed[..1800].iter().map(|v| Some(*v)).collect();
        let mut offered_speed = record(&watts, 1, 7);
        offered_speed.values = speed[83..1883].iter().map(|v| Some(*v)).collect();
        let found = lag_of(
            &[(VELOCITY, &held_speed), (WATTS, &held_power)],
            &[(VELOCITY, &offered_speed), (WATTS, &offered_power)],
        );
        assert_eq!(found, Some(7));
    }

    /// Scenario: a ride holds speed and a few seconds of heart rate, and a
    /// second recording of it holds speed, heart rate and power.
    ///
    /// Expected behaviour: only power is filled, at the lag the speed gives;
    /// the heart rate the ride holds any of is not filled in part.
    #[test]
    fn fill_gives_only_a_reading_the_ride_holds_none_of() {
        let speed = ride(11, 900);
        let watts = ride(12, 900);
        let held = record(&speed, 1, 0);
        let offered = record(&speed, 1, 7);
        let mut patchy = vec![None; 900];
        patchy[10] = Some(130.0);
        let held_channels = [(VELOCITY, held.values.clone()), ("heartrate", patchy)];
        let offered_channels = [
            (VELOCITY, offered.values.clone()),
            ("heartrate", vec![Some(140.0); 900]),
            (WATTS, watts.iter().map(|w| Some(*w)).collect()),
        ];
        let (hs, os) = (streams(&held_channels), streams(&offered_channels));

        let found = fill(
            &Recording {
                clock: clock(&held),
                streams: &hs,
            },
            &Recording {
                clock: clock(&offered),
                streams: &os,
            },
        )
        .expect("power is filled");

        assert_eq!(found.lag, 7);
        assert_eq!(found.readings.len(), 1);
        let (kind, laid) = &found.readings[0];
        assert_eq!(*kind, WATTS);
        let expected: Vec<Option<f64>> = watts.iter().map(|w| Some(*w)).collect();
        assert_eq!(laid, &expected);
    }

    #[test]
    fn unrelated_speed_series_give_no_lag() {
        let held = record(&ride(5, 1800), 1, 0);
        let offered = record(&ride(6, 1800), 1, 0);
        assert_eq!(lag((VELOCITY, &held), (VELOCITY, &offered)), None);
    }

    #[test]
    fn a_pair_sharing_two_hundred_seconds_gives_no_lag() {
        let truth = ride(7, 1800);
        let held = record(&truth[..300], 1, 0);
        let offered = record(&truth[100..], 1, 100);
        assert_eq!(lag((VELOCITY, &held), (VELOCITY, &offered)), None);
    }

    #[test]
    fn a_pair_sharing_only_heart_rate_gives_no_lag() {
        let truth = ride(8, 1800);
        let held = record(&truth, 1, 0);
        let offered = record(&truth, 1, 0);
        assert_eq!(lag(("heartrate", &held), ("heartrate", &offered)), None);
    }

    #[test]
    fn a_series_only_one_side_carries_is_not_compared() {
        let truth = ride(9, 1800);
        let held = record(&truth, 1, 0);
        let offered = record(&truth, 1, 12);
        assert_eq!(lag((WATTS, &held), (VELOCITY, &offered)), None);
    }

    #[test]
    fn holds_reading_needs_one_valid_sample() {
        assert!(!holds_reading(&[]));
        assert!(!holds_reading(&[None, None]));
        assert!(!holds_reading(&[Some(0.0), None, Some(0.0)]));
        assert!(holds_reading(&[None, Some(0.0), Some(61.0)]));
    }

    #[test]
    fn laid_on_reads_each_held_second_from_the_offered_clock() {
        let truth = ride(10, 600);
        let held = record(&truth, 1, 0);
        let mut offered = record(&truth[..400], 5, 249);
        offered.values = offered
            .values
            .iter()
            .enumerate()
            .map(|(i, v)| v.map(|x| x + 100.0 * (i as f64 / 1000.0)))
            .collect();
        let laid = laid_on(
            &clock(&held),
            &Samples {
                clock: clock(&offered),
                values: &offered.values,
            },
            249,
        );
        assert_eq!(laid.len(), held.clock.len());
        for (s, got) in laid.iter().enumerate().take(400) {
            let k = ((s + 2) / 5).min(79);
            let want = offered.values[k].unwrap();
            assert_eq!(*got, Some(want), "second {s}");
        }
        for got in &laid[411..] {
            assert_eq!(*got, None, "the offered recording had stopped");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn lags_at_the_search_edges_are_found() {
        let truth = ride(11, 1800);
        for edge in [-600_i64, 600] {
            let held = record(&truth, 1, 0);
            let offered = record(&truth, 1, edge);
            assert_eq!(lag((VELOCITY, &held), (VELOCITY, &offered)), Some(edge));
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_correlation_just_under_the_bar_gives_no_lag() {
        let truth = ride(12, 1800);
        let mean = truth.iter().sum::<f64>() / truth.len() as f64;
        let sd =
            (truth.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / truth.len() as f64).sqrt();
        let mut rng = Seeded(99);
        let noise: Vec<f64> = (0..truth.len())
            .map(|_| (rng.next() - 0.5) * 12f64.sqrt())
            .collect();
        let mixed = |k: f64| -> Vec<f64> {
            truth
                .iter()
                .zip(&noise)
                .map(|(t, n)| t + k * sd * n)
                .collect()
        };
        let held = record(&truth, 1, 0);
        let under = record(&mixed(0.75), 1, 30);
        let over = record(&mixed(0.48), 1, 30);
        assert_eq!(lag((VELOCITY, &held), (VELOCITY, &under)), None);
        assert_eq!(lag((VELOCITY, &held), (VELOCITY, &over)), Some(30));
    }
}

#[cfg(test)]
mod agree_tests {
    use super::*;

    /// A straight road north, one point every `step` seconds at 8 m/s.
    fn road(points: usize, step: usize) -> Vec<GpsPoint> {
        (0..points)
            .map(|i| GpsPoint {
                latitude: 46.0 + (i * step) as f64 * 8.0 / 111_195.0,
                longitude: 6.0,
                elevation: None,
            })
            .collect()
    }

    #[test]
    fn a_sparse_file_with_fewer_points_over_a_longer_path_agrees_with_a_cut_short_recording() {
        let short_dense = road(1800, 1);
        let long_sparse = road(1543, 7);
        assert!(tracks_agree(&short_dense, &long_sparse));
        assert!(tracks_agree(&long_sparse, &short_dense));
        assert!(!apart_tracks(&short_dense, &long_sparse));
    }

    #[test]
    fn tracks_on_different_roads_still_disagree() {
        let a = road(1800, 1);
        let b: Vec<GpsPoint> = road(1543, 7)
            .into_iter()
            .map(|p| GpsPoint {
                longitude: 6.5,
                ..p
            })
            .collect();
        assert!(!tracks_agree(&a, &b));
        assert!(!tracks_agree(&b, &a));
    }
}
