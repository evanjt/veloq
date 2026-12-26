//! Power and pace curves and best efforts worked out on the phone from a
//! ride's own streams.
//!
//! A library with an intervals.icu account takes all of these from the server
//! (`persistence/curves.rs` parses them). A library read from Garmin files has
//! no server to ask, so this module is the one owner of the same figures for
//! it: a per-activity curve at the standard durations and distances, the
//! library curve over each window the charts offer as the best of the
//! activities in it, written as a `curve_bodies` row in the server body's
//! shape with `source = 'veloq'`. No model is fitted here: a critical power,
//! critical speed or eFTP is one a source served, or none, and so is a day's
//! threshold pace.
//!
//! Every library keeps each activity's figures as its streams are stored. A
//! library curve is written here for each key no server body is stored for,
//! and a body the server sent is never replaced by one written here: a stored
//! server body is read against the clock instead, its points whose rides left
//! the window giving way to the rides still in it. A window that closed before
//! today is worked out from the rides' figures alone.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde_json::{Value, json};

use crate::net::offline_prefetch::{ALL_TIME_CURVE_DAYS, CURVE_DAYS, CURVE_KEYS};
use crate::net::types::StreamDto;
use crate::persistence::curves::{
    FfiPaceCurve, FfiPowerCurve, parse_pace_curve, parse_power_curve,
};
use crate::persistence::{bodies::CurveKind, codec};

use super::hr_curve;
use super::ride_metrics::{hold_by_own_spacing, usual_spacing};
use crate::clock::Clock;
use crate::persistence::ride_sources::stored_ride_sql;

/// The `source` of a body worked out here.
pub(crate) const SOURCE_LOCAL: &str = "veloq";

/// The key that marks a `sportInfo` entry of a wellness day as Veloq's.
pub(crate) const ENTRY_MARK: &str = "source";

/// The durations a ride's power is summarised at, in seconds. The best-efforts
/// checkpoints (5 s to 2 h) are all in it.
pub(crate) const POWER_DURATIONS: [u32; 61] = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 40, 45, 60, 75, 90, 120, 150, 180, 210, 240,
    270, 300, 330, 360, 390, 420, 450, 480, 510, 540, 570, 600, 660, 720, 780, 840, 900, 960, 1020,
    1080, 1140, 1200, 1320, 1440, 1500, 1560, 1800, 2100, 2400, 2700, 3000, 3300, 3600, 4500, 5400,
    7200,
];

/// The distances a ride's pace is summarised at, in metres. The best-efforts
/// checkpoints are all in it, the mile and half marathon to the metre the
/// screen matches them at.
pub(crate) const PACE_DISTANCES: [u32; 20] = [
    100, 200, 300, 400, 500, 800, 1000, 1500, 1609, 2000, 3000, 3200, 4000, 5000, 8000, 10000,
    15000, 21098, 30000, 42195,
];

const DAY_S: i64 = 86_400;

/// A ride longer than this is not summarised: its stream is a recording left
/// running, and 24 hours of one-second samples is the most worth holding.
const MAX_RIDE_S: usize = 86_400;

/// An activity's samples at one per second from its first, a missing sample
/// and a gap in the clock both reading as nought. Without a clock the samples
/// are taken to be one second apart.
pub(crate) fn resample_1hz(time: Option<&[f64]>, values: &[Option<f64>]) -> Vec<f64> {
    let Some(time) = time else {
        return values
            .iter()
            .map(|v| v.filter(|v| v.is_finite()).unwrap_or(0.0))
            .collect();
    };
    let Some(first) = time.first().copied() else {
        return Vec::new();
    };
    let mut out: Vec<f64> = Vec::new();
    for (t, v) in time.iter().zip(values) {
        let at = (t - first).round();
        if !at.is_finite() || at < 0.0 || at as usize >= MAX_RIDE_S {
            continue;
        }
        let at = at as usize;
        if out.len() <= at {
            out.resize(at + 1, 0.0);
        }
        out[at] = v.filter(|v| v.is_finite()).unwrap_or(0.0).max(0.0);
    }
    out
}

/// A channel's readings as one value per second from the first stamp, the one
/// reading of the power curve, the heart rate curve and the scorer's holds: a
/// reading stands for the seconds up to the next one on its own channel's
/// usual spacing, and a longer gap is a dropout that stays nought.
pub(crate) fn held_per_second(time: Option<&[f64]>, values: &[Option<f64>]) -> Vec<f64> {
    let Some(clock) = time else {
        return resample_1hz(None, values);
    };
    let held = hold_by_own_spacing(clock, values);
    let mut per_second = resample_1hz(Some(clock), &held);
    hold_across_cadence(clock, &mut per_second);
    per_second
}

/// A sensor that reads every few seconds holds each reading until the next
/// one: a stream whose usual spacing is `n` seconds has each reading stand for
/// the `n` seconds it opens, so a steady ten-second stream is unbroken. A gap
/// longer than the usual spacing is still a dropout and stays nought.
fn hold_across_cadence(clock: &[f64], per_second: &mut [f64]) {
    let first = clock.first().copied().unwrap_or(0.0);
    let seconds: Vec<Option<usize>> = clock
        .iter()
        .map(|t| {
            let at = (t - first).round();
            (at >= 0.0 && (at as usize) < per_second.len()).then_some(at as usize)
        })
        .collect();
    let Some(cadence) = usual_spacing(clock.iter().copied().filter(|t| t.is_finite())) else {
        return;
    };
    for pair in seconds.windows(2) {
        let (Some(from), Some(to)) = (pair[0], pair[1]) else {
            continue;
        };
        if to > from + 1 && (to - from) as f64 <= cadence.round() {
            let held = per_second[from];
            per_second[from + 1..to].fill(held);
        }
    }
}

/// The best mean of `per_second` over each of `durations`, nought where the
/// ride is shorter than the duration.
pub(crate) fn mean_max(per_second: &[f64], durations: &[u32]) -> Vec<f32> {
    let mut prefix = Vec::with_capacity(per_second.len() + 1);
    prefix.push(0.0);
    let mut total = 0.0;
    for v in per_second {
        total += v;
        prefix.push(total);
    }
    durations
        .iter()
        .map(|&d| {
            let d = d as usize;
            if d == 0 || d > per_second.len() {
                return 0.0;
            }
            let best = (0..=per_second.len() - d)
                .map(|i| prefix[i + d] - prefix[i])
                .fold(0.0_f64, f64::max);
            (best / d as f64) as f32
        })
        .collect()
}

/// The shortest time taken to cover each of `distances`, in seconds, nought
/// where the ride is shorter. `time` and `distance` are the activity's own
/// samples, `distance` the cumulative metres; the effort starts at a sample
/// and ends where the distance is reached, interpolated between two.
pub(crate) fn best_times(time: &[f64], distance: &[f64], distances: &[u32]) -> Vec<f32> {
    let n = time.len().min(distance.len());
    let mut cumulative = Vec::with_capacity(n);
    let mut top = f64::NEG_INFINITY;
    for d in &distance[..n] {
        top = top.max(if d.is_finite() { *d } else { top.max(0.0) });
        cumulative.push(top);
    }
    distances
        .iter()
        .map(|&target| {
            let target = f64::from(target);
            let mut best = f64::INFINITY;
            let mut j = 0;
            for i in 0..n {
                if j < i {
                    j = i;
                }
                while j < n && cumulative[j] - cumulative[i] < target {
                    j += 1;
                }
                if j >= n {
                    break;
                }
                let reached = if j == i {
                    time[i]
                } else {
                    let (d0, d1) = (cumulative[j - 1], cumulative[j]);
                    let want = cumulative[i] + target;
                    let share = if d1 > d0 {
                        (want - d0) / (d1 - d0)
                    } else {
                        1.0
                    };
                    time[j - 1] + share * (time[j] - time[j - 1])
                };
                best = best.min(reached - time[i]);
            }
            if best.is_finite() && best > 0.0 {
                best as f32
            } else {
                0.0
            }
        })
        .collect()
}

/// The fastest a body of this sport covers ground between two readings, in
/// metres a second. A step faster than this is a bad fix, never an effort: the
/// recorder refuses the same jumps, and a pace best that took one would hold
/// the record for good. Swimming is judged by its own, lower ceiling.
pub(crate) fn pace_speed_ceiling(sport: &str) -> f64 {
    if crate::sport::is_swimming(sport) {
        4.0
    } else if crate::sport::WALKING.contains(&sport) {
        8.0
    } else {
        12.5
    }
}

/// [`best_times`] with every effort broken at a step faster than `ceiling`
/// metres a second: the readings either side of it each begin an effort of
/// their own, so the rest of the activity still counts.
pub(crate) fn best_times_below(
    time: &[f64],
    distance: &[f64],
    distances: &[u32],
    ceiling: f64,
) -> Vec<f32> {
    let n = time.len().min(distance.len());
    let mut top = f64::NEG_INFINITY;
    let mut cumulative = Vec::with_capacity(n);
    for d in &distance[..n] {
        top = top.max(if d.is_finite() { *d } else { top.max(0.0) });
        cumulative.push(top);
    }
    let mut best = vec![0.0_f32; distances.len()];
    let mut from = 0;
    for end in 1..=n {
        let broken = end < n && {
            let dt = time[end] - time[end - 1];
            dt > 0.0 && (cumulative[end] - cumulative[end - 1]) / dt > ceiling
        };
        if end < n && !broken {
            continue;
        }
        for (slot, taken) in best_times(&time[from..end], &cumulative[from..end], distances)
            .into_iter()
            .enumerate()
        {
            if taken > 0.0 && (best[slot] == 0.0 || taken < best[slot]) {
                best[slot] = taken;
            }
        }
        from = end;
    }
    best
}

/// What `best` holds at each width of a library curve and which activity it
/// came from.
pub(crate) struct Best {
    pub values: Vec<f64>,
    pub owner: Vec<Option<usize>>,
}

/// An activity's curve with what the library body names it by.
#[derive(Debug, Clone)]
pub(crate) struct RideCurve {
    pub id: String,
    pub name: String,
    pub distance: f64,
    pub moving_time: f64,
    /// Local wall-clock epoch seconds, as `activity_metrics.date` keeps them.
    pub at: i64,
    pub points: Vec<f32>,
}

/// Which way a curve improves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Sense {
    /// Power: the most watts held.
    Highest,
    /// Pace: the fewest seconds taken. Nought is a distance not covered.
    Lowest,
}

/// The best of `rides` at each of `width` points. The first ride to hold a
/// value keeps it against an equal one.
pub(crate) fn best_of(rides: &[&RideCurve], width: usize, sense: Sense) -> Best {
    let mut values = vec![0.0; width];
    let mut owner = vec![None; width];
    for (index, ride) in rides.iter().enumerate() {
        for (slot, &value) in ride.points.iter().take(width).enumerate() {
            let value = f64::from(value);
            if value <= 0.0 {
                continue;
            }
            let better = match sense {
                Sense::Highest => value > values[slot],
                Sense::Lowest => values[slot] == 0.0 || value < values[slot],
            };
            if better {
                values[slot] = value;
                owner[slot] = Some(index);
            }
        }
    }
    Best { values, owner }
}

/// The local `YYYY-MM-DDTHH:MM:SS` of a wall-clock epoch.
pub(crate) fn local_stamp(at: i64) -> String {
    chrono::DateTime::from_timestamp(at, 0)
        .map(|t| t.naive_utc().format("%Y-%m-%dT%H:%M:%S").to_string())
        .unwrap_or_default()
}

/// The window a library curve covers, in the body's fields.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Window {
    pub days: i64,
    pub now: i64,
    pub earliest: i64,
}

impl Window {
    pub(crate) fn start(&self) -> i64 {
        if self.days == ALL_TIME_CURVE_DAYS {
            self.earliest
        } else {
            self.now - self.days * DAY_S
        }
    }

    fn add_to(&self, list: &mut serde_json::Map<String, Value>) {
        list.insert("start_date_local".into(), json!(local_stamp(self.start())));
        list.insert("end_date_local".into(), json!(local_stamp(self.now)));
        if self.days != ALL_TIME_CURVE_DAYS {
            list.insert("days".into(), json!(self.days));
        }
    }
}

fn activities_of(rides: &[&RideCurve], used: &[usize], weight: Option<f64>) -> Value {
    let mut out = serde_json::Map::new();
    for &index in used {
        let ride = rides[index];
        out.insert(
            ride.id.clone(),
            json!({
                "id": ride.id,
                "name": ride.name,
                "distance": ride.distance,
                "moving_time": ride.moving_time,
                "training_load": 0,
                "icu_weight": weight.unwrap_or(0.0),
                "start_date_local": local_stamp(ride.at),
                "race": false,
            }),
        );
    }
    Value::Object(out)
}

fn used_rides(owners: &[Option<usize>]) -> Vec<usize> {
    let mut used: Vec<usize> = owners.iter().flatten().copied().collect();
    used.sort_unstable();
    used.dedup();
    used
}

/// The library power curve over `rides` in the server body's shape, or `None`
/// when no ride reaches any duration.
pub(crate) fn power_body(
    rides: &[&RideCurve],
    window: Window,
    weight: Option<f64>,
) -> Option<String> {
    let best = best_of(rides, POWER_DURATIONS.len(), Sense::Highest);
    let held: Vec<usize> = (0..POWER_DURATIONS.len())
        .filter(|&slot| best.values[slot] > 0.0)
        .collect();
    if held.is_empty() {
        return None;
    }
    let ids: Vec<&str> = held
        .iter()
        .filter_map(|&slot| best.owner[slot].map(|i| rides[i].id.as_str()))
        .collect();
    let mut list = serde_json::Map::new();
    window.add_to(&mut list);
    list.insert(
        "secs".into(),
        json!(held.iter().map(|&s| POWER_DURATIONS[s]).collect::<Vec<_>>()),
    );
    list.insert(
        "values".into(),
        json!(held.iter().map(|&s| best.values[s]).collect::<Vec<_>>()),
    );
    list.insert("activity_id".into(), json!(ids));
    if let Some(kg) = weight.filter(|w| *w > 0.0) {
        list.insert("weight".into(), json!(kg));
        list.insert(
            "watts_per_kg".into(),
            json!(
                held.iter()
                    .map(|&s| best.values[s] / kg)
                    .collect::<Vec<_>>()
            ),
        );
        list.insert("wkg_activity_id".into(), json!(ids));
    }
    let used = used_rides(&best.owner);
    Some(
        json!({
            "list": [Value::Object(list)],
            "activities": activities_of(rides, &used, weight),
            "source": SOURCE_LOCAL,
        })
        .to_string(),
    )
}

/// The library pace curve over `rides` in the server body's shape, or `None`
/// when no ride covers any distance.
pub(crate) fn pace_body(rides: &[&RideCurve], window: Window) -> Option<String> {
    let best = best_of(rides, PACE_DISTANCES.len(), Sense::Lowest);
    let held: Vec<usize> = (0..PACE_DISTANCES.len())
        .filter(|&slot| best.values[slot] > 0.0)
        .collect();
    if held.is_empty() {
        return None;
    }
    let mut list = serde_json::Map::new();
    window.add_to(&mut list);
    list.insert(
        "distance".into(),
        json!(held.iter().map(|&s| PACE_DISTANCES[s]).collect::<Vec<_>>()),
    );
    list.insert(
        "values".into(),
        json!(held.iter().map(|&s| best.values[s]).collect::<Vec<_>>()),
    );
    list.insert(
        "activity_id".into(),
        json!(
            held.iter()
                .filter_map(|&s| best.owner[s].map(|i| rides[i].id.as_str()))
                .collect::<Vec<_>>()
        ),
    );
    let used = used_rides(&best.owner);
    Some(
        json!({
            "list": [Value::Object(list)],
            "activities": activities_of(rides, &used, None),
            "source": SOURCE_LOCAL,
        })
        .to_string(),
    )
}

// ============================================================================
// Storage
// ============================================================================

/// Whether intervals.icu is a connected source of the library.
pub(crate) fn intervals_connected(conn: &Connection) -> SqlResult<bool> {
    crate::persistence::library_sources::is_enabled(
        conn,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
    )
}

pub(crate) fn stream_values(streams: &[StreamDto], kind: &str) -> Option<Vec<Option<f64>>> {
    streams
        .iter()
        .find(|s| s.kind == kind && !s.data.is_empty())
        .map(|s| s.data.clone())
}

/// The activity's clock in seconds, when every sample of it is a number.
pub(crate) fn finite_clock(streams: &[StreamDto]) -> Option<Vec<f64>> {
    let time: Vec<f64> = stream_values(streams, "time")?
        .into_iter()
        .map(|v| v.unwrap_or(f64::NAN))
        .collect();
    time.iter().all(|v| v.is_finite()).then_some(time)
}

/// The curves of `kinds` one activity's stored streams make: power for a sport
/// that measures it, pace for one that is run or swum, heart rate for any.
/// A kind whose streams were read and hold no figure comes back with empty
/// points, so it is settled. One whose streams are absent or cannot be read
/// is left out, so it stays owed. Heart rate is left out for an activity with
/// no heart-rate stream.
fn ride_curves(
    conn: &Connection,
    id: &str,
    sport: &str,
    kinds: &[&'static str],
) -> Vec<(&'static str, Vec<f32>)> {
    let Some(raw) = crate::persistence::bodies::pooled::reconstruct_stream_body_quietly(
        conn,
        id,
        "time,watts,velocity_smooth,distance,heartrate",
    ) else {
        return Vec::new();
    };
    let Ok(streams) = serde_json::from_str::<Vec<StreamDto>>(&raw) else {
        return Vec::new();
    };
    let time_ok = finite_clock(&streams);
    let mut out = Vec::new();
    for &kind in kinds {
        let points = match kind {
            "power" => {
                let Some(watts) = stream_values(&streams, "watts") else {
                    continue;
                };
                let per_second = held_per_second(time_ok.as_deref(), &watts);
                if per_second.is_empty() {
                    Vec::new()
                } else {
                    mean_max(&per_second, &POWER_DURATIONS)
                }
            }
            hr_curve::KIND => match hr_curve::heart_rate_points(&streams) {
                Some(points) => points,
                None => continue,
            },
            _ => {
                if stream_values(&streams, "distance").is_none()
                    && stream_values(&streams, "velocity_smooth").is_none()
                {
                    continue;
                }
                pace_points(&streams, time_ok.as_deref(), pace_speed_ceiling(sport))
            }
        };
        // A figure that is all zero is no figure: an empty row settles it.
        let points = if kind != hr_curve::KIND && !points.iter().any(|v| *v > 0.0) {
            Vec::new()
        } else {
            points
        };
        out.push((kind, points));
    }
    out
}

fn pace_points(streams: &[StreamDto], time: Option<&[f64]>, ceiling: f64) -> Vec<f32> {
    let distance = stream_values(streams, "distance");
    let speed = stream_values(streams, "velocity_smooth");
    let length = distance
        .as_ref()
        .or(speed.as_ref())
        .map_or(0, |series| series.len());
    if length < 2 {
        return Vec::new();
    }
    let clock: Vec<f64> = match time {
        Some(t) if t.len() == length => t.to_vec(),
        _ => (0..length).map(|i| i as f64).collect(),
    };
    let cumulative: Vec<f64> = match distance {
        Some(d) => {
            let mut last = 0.0;
            d.into_iter()
                .map(|v| {
                    last = v.filter(|v| v.is_finite()).unwrap_or(last);
                    last
                })
                .collect()
        }
        None => {
            let speed = speed.unwrap_or_default();
            let mut total = 0.0;
            let mut out = Vec::with_capacity(length);
            for i in 0..length {
                if i > 0 {
                    let dt = (clock[i] - clock[i - 1]).max(0.0);
                    total += speed[i].filter(|v| v.is_finite()).unwrap_or(0.0).max(0.0) * dt;
                }
                out.push(total);
            }
            out
        }
    };
    best_times_below(&clock, &cumulative, &PACE_DISTANCES, ceiling)
}

pub(crate) fn curve_kinds_for(sport: &str) -> Vec<&'static str> {
    if crate::sport::is_cycling(sport) {
        vec!["power"]
    } else if crate::sport::is_running(sport)
        || crate::sport::is_swimming(sport)
        || crate::sport::shows_pace(sport)
    {
        vec!["pace"]
    } else {
        Vec::new()
    }
}

/// One activity's stored best figures of a kind, aligned with
/// `POWER_DURATIONS` or `PACE_DISTANCES`. `None` when the activity has no row
/// or its row holds no figures.
pub(crate) fn stored_curve(conn: &Connection, id: &str, kind: &str) -> SqlResult<Option<Vec<f32>>> {
    let blob: Option<Vec<u8>> = conn
        .query_row(
            "SELECT points FROM activity_curves WHERE activity_id = ?1 AND kind = ?2",
            params![id, kind],
            |row| row.get(0),
        )
        .optional()?;
    Ok(blob
        .and_then(|blob| codec::deserialize::<Vec<f32>>(&blob).ok())
        .filter(|points| !points.is_empty()))
}

fn store_ride_curve(conn: &Connection, id: &str, kind: &str, points: &[f32]) -> SqlResult<()> {
    let blob = codec::serialize(&points.to_vec())
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
    conn.execute(
        "INSERT INTO activity_curves (activity_id, kind, points) VALUES (?1, ?2, ?3)
         ON CONFLICT(activity_id, kind) DO UPDATE SET points = excluded.points",
        params![id, kind, blob],
    )?;
    Ok(())
}

fn load_rides(conn: &Connection, kind: &str, sport: &str) -> SqlResult<Vec<RideCurve>> {
    let family = crate::sport::sql_list(&crate::sport::family_of(sport));
    let mut stmt = conn.prepare(&format!(
        "SELECT m.activity_id, m.name, m.distance, m.moving_time, m.date, c.points
           FROM activity_curves c JOIN activity_metrics m ON m.activity_id = c.activity_id
          WHERE c.kind = ?1 AND m.sport_type IN ({family})
          ORDER BY m.date, m.activity_id"
    ))?;
    let rows = stmt.query_map(params![kind], |row| {
        let blob: Vec<u8> = row.get(5)?;
        Ok(RideCurve {
            id: row.get(0)?,
            name: row.get(1)?,
            distance: row.get(2)?,
            moving_time: row.get::<_, i64>(3)? as f64,
            at: row.get(4)?,
            points: codec::deserialize(&blob).unwrap_or_default(),
        })
    })?;
    // An empty row only settles an activity that holds no figure, and must not
    // move a window's earliest date.
    rows.filter(|ride| ride.as_ref().map_or(true, |ride| !ride.points.is_empty()))
        .collect()
}

/// The rides in the window that intervals.icu does not serve: those no
/// connected intervals.icu holder names. A recording waiting to upload and
/// sample data are not.
fn load_unserved_rides(conn: &Connection, kind: &str, sport: &str) -> SqlResult<Vec<RideCurve>> {
    let unserved: std::collections::HashSet<String> = {
        let mut stmt = conn.prepare(concat!(
            "SELECT m.activity_id FROM activity_metrics m
              WHERE ",
            crate::persistence::ride_sources::unserved_sql!("m.activity_id")
        ))?;
        stmt.query_map([], |row| row.get(0))?
            .collect::<SqlResult<_>>()?
    };
    Ok(load_rides(conn, kind, sport)?
        .into_iter()
        .filter(|ride| unserved.contains(&ride.id))
        .collect())
}

/// The axis a body of `kind` is keyed by, and which way its values improve.
struct Axis {
    name: &'static str,
    sense: Sense,
    key: &'static str,
    points: Vec<f64>,
    models: &'static str,
}

fn axis_of(kind: CurveKind) -> Axis {
    match kind {
        CurveKind::Power => Axis {
            name: "power",
            sense: Sense::Highest,
            key: "secs",
            points: POWER_DURATIONS.iter().map(|&d| f64::from(d)).collect(),
            models: "powerModels",
        },
        CurveKind::Pace => Axis {
            name: "pace",
            sense: Sense::Lowest,
            key: "distance",
            points: PACE_DISTANCES.iter().map(|&d| f64::from(d)).collect(),
            models: "paceModels",
        },
    }
}

/// Where the ride a body names by `id` stands in the library: whether it is
/// stored, through its intervals.icu holder or by its own key, and the
/// wall-clock second its figures row says it began at, and the sport that row
/// holds, which carries the athlete's edit.
fn ride_named(conn: &Connection, id: &str) -> SqlResult<(bool, Option<i64>, Option<String>)> {
    conn.prepare_cached(concat!(
        "SELECT ",
        stored_ride_sql!("k.key"),
        ", (SELECT m.date FROM activity_metrics m WHERE m.activity_id = k.key),
           (SELECT m.sport_type FROM activity_metrics m WHERE m.activity_id = k.key)
           FROM (SELECT COALESCE(",
        crate::persistence::ride_sources::intervals_holder_sql!("?1"),
        ", ?1) AS key) k"
    ))?
    .query_row(params![id], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?))
    })
}

/// The census row of `id` under any of `athletes`: whether intervals.icu holds
/// the ride, and the day it began on when the census says.
fn census_of(
    conn: &Connection,
    athletes: &[String],
    id: &str,
) -> SqlResult<Option<Option<String>>> {
    let mut stmt = conn.prepare_cached(
        "SELECT start_date_local FROM activity_census
          WHERE athlete_id = ?1 AND intervals_id = ?2",
    )?;
    for athlete in athletes {
        if let Some(start) = stmt
            .query_row(params![athlete, id], |row| row.get::<_, Option<String>>(0))
            .optional()?
        {
            return Ok(Some(start));
        }
    }
    Ok(None)
}

/// The wall-clock epoch second of a local `YYYY-MM-DDTHH:MM:SS` stamp.
fn wall_seconds_of(stamp: &str) -> Option<i64> {
    chrono::NaiveDateTime::parse_from_str(stamp.get(..19)?, "%Y-%m-%dT%H:%M:%S")
        .ok()
        .map(|t| t.and_utc().timestamp())
}

/// What a body's points are judged against: the start of its window, the
/// dates the body itself gives its activities, and the athletes the census of
/// what intervals.icu holds is kept for. With no census, a ride the library
/// does not store may simply not have been fetched.
struct PointJudge {
    from: Option<i64>,
    family: Vec<String>,
    dated: std::collections::HashMap<String, i64>,
    athletes: Vec<String>,
    seen: std::collections::HashMap<String, bool>,
}

impl PointJudge {
    fn new(conn: &Connection, body: &Value, from: Option<i64>, sport: &str) -> SqlResult<Self> {
        let dated = body
            .get("activities")
            .and_then(Value::as_object)
            .map(|activities| {
                activities
                    .iter()
                    .filter_map(|(id, activity)| {
                        let stamp = activity.get("start_date_local")?.as_str()?;
                        Some((id.clone(), wall_seconds_of(stamp)?))
                    })
                    .collect()
            })
            .unwrap_or_default();
        let athletes = conn
            .prepare_cached("SELECT DISTINCT athlete_id FROM activity_census")?
            .query_map([], |row| row.get(0))?
            .collect::<SqlResult<_>>()?;
        Ok(Self {
            from,
            family: crate::sport::family_of(sport)
                .into_iter()
                .map(str::to_owned)
                .collect(),
            dated,
            athletes,
            seen: std::collections::HashMap::new(),
        })
    }

    /// Whether the point a body names `id` for still stands. It does not when
    /// its ride began before the window's start, when the athlete has since
    /// edited its sport out of the curve's family, or when the library no
    /// longer stores it: not stored here and gone from what intervals.icu
    /// holds. A
    /// ride intervals.icu holds that was never fetched stands on the body's
    /// own figure, and so does a point that names no ride.
    fn stands(&mut self, conn: &Connection, id: &str) -> SqlResult<bool> {
        if id.is_empty() {
            return Ok(true);
        }
        if let Some(&stands) = self.seen.get(id) {
            return Ok(stands);
        }
        let (stored, metrics_date, held_sport) = ride_named(conn, id)?;
        let census = if stored {
            None
        } else {
            census_of(conn, &self.athletes, id)?
        };
        let gone = !stored && !self.athletes.is_empty() && census.is_none();
        let began = metrics_date
            .filter(|_| stored)
            .or_else(|| self.dated.get(id).copied())
            .or_else(|| census.flatten().as_deref().and_then(wall_seconds_of));
        let left = matches!((self.from, began), (Some(from), Some(began)) if began < from);
        let retyped = stored
            && held_sport
                .as_deref()
                .is_some_and(|held| !self.family.iter().any(|sport| sport == held));
        let stands = !(gone || left || retyped);
        self.seen.insert(id.to_string(), stands);
        Ok(stands)
    }
}

fn string_array(window: &serde_json::Map<String, Value>, key: &str) -> Option<Vec<String>> {
    window.get(key).and_then(Value::as_array).map(|items| {
        items
            .iter()
            .map(|v| v.as_str().unwrap_or_default().to_string())
            .collect()
    })
}

/// Take out each point of `window` whose ride no longer stands, from every
/// array that runs alongside the axis. A per-kilogram best whose own ride no
/// longer stands takes the point's watts over the body's weight. Answers the
/// points taken out or rewritten and the ids they named.
fn drop_points_that_left(
    conn: &Connection,
    window: &mut serde_json::Map<String, Value>,
    axis_key: &str,
    judge: &mut PointJudge,
) -> SqlResult<(u32, Vec<String>)> {
    let Some(ids) = string_array(window, "activity_id") else {
        return Ok((0, Vec::new()));
    };
    let wkg_ids = string_array(window, "wkg_activity_id");
    let weight = window
        .get("weight")
        .and_then(Value::as_f64)
        .filter(|w| *w > 0.0);
    let mut moved = 0u32;
    let mut gone: Vec<String> = Vec::new();
    for index in (0..ids.len()).rev() {
        let id = &ids[index];
        if !judge.stands(conn, id)? {
            for key in [
                axis_key,
                "values",
                "activity_id",
                "watts_per_kg",
                "wkg_activity_id",
            ] {
                if let Some(Value::Array(items)) = window.get_mut(key)
                    && index < items.len()
                {
                    items.remove(index);
                }
            }
            moved += 1;
            gone.push(id.clone());
            continue;
        }
        let Some(wkg_id) = wkg_ids.as_ref().and_then(|w| w.get(index)) else {
            continue;
        };
        if wkg_id == id || judge.stands(conn, wkg_id)? {
            continue;
        }
        let value = number_array(window, "values").get(index).copied();
        if let (Some(value), Some(kg)) = (value, weight) {
            set_point(window, "watts_per_kg", index, false, json!(value / kg));
            set_point(window, "wkg_activity_id", index, false, json!(id));
        } else {
            set_point(window, "watts_per_kg", index, false, json!(0.0));
            set_point(window, "wkg_activity_id", index, false, json!(""));
        }
        moved += 1;
        gone.push(wkg_id.clone());
    }
    Ok((moved, gone))
}

/// Lay the best of `rides` over `window`: at each duration or distance a ride
/// that beats the body's point replaces it and names itself as its activity,
/// and one the body lacks is added. Answers the points laid and the rides that
/// own them.
fn lay_rides_over(
    window: &mut serde_json::Map<String, Value>,
    rides: &[&RideCurve],
    axis: &Axis,
) -> (u32, Vec<usize>) {
    let best = best_of(rides, axis.points.len(), axis.sense);
    let weight = window
        .get("weight")
        .and_then(Value::as_f64)
        .filter(|w| *w > 0.0);
    let mut owned: Vec<usize> = Vec::new();
    let mut points = 0u32;
    for (slot, &at) in axis.points.iter().enumerate() {
        let (value, Some(ride)) = (best.values[slot], best.owner[slot]) else {
            continue;
        };
        let held: Vec<f64> = number_array(window, axis.key);
        let position = held.iter().position(|x| (*x - at).abs() < 1e-9);
        let current = position.and_then(|p| number_array(window, "values").get(p).copied());
        let better = match (axis.sense, current) {
            (_, None) => true,
            (Sense::Highest, Some(c)) => value > c,
            (Sense::Lowest, Some(c)) => c <= 0.0 || value < c,
        };
        if !better {
            continue;
        }
        let id = Value::String(rides[ride].id.clone());
        let index = position.unwrap_or_else(|| held.iter().take_while(|x| **x < at).count());
        let adding = position.is_none();
        set_point(window, axis.key, index, adding, json!(at));
        set_point(window, "values", index, adding, json!(value));
        set_id(window, "activity_id", index, adding, held.len(), &id);
        if let Some(kg) = weight.filter(|_| axis.name == "power") {
            let per_kg = value / kg;
            let old = position
                .and_then(|p| number_array(window, "watts_per_kg").get(p).copied())
                .unwrap_or(0.0);
            if window.contains_key("watts_per_kg") && (adding || per_kg > old) {
                set_point(window, "watts_per_kg", index, adding, json!(per_kg));
                set_id(window, "wkg_activity_id", index, adding, held.len(), &id);
            }
        }
        if !owned.contains(&ride) {
            owned.push(ride);
        }
        points += 1;
    }
    (points, owned)
}

/// The one reader of a stored server curve body, read against `clock`.
///
/// - Each point whose ride began before the window's start, or that the
///   library no longer stores, is taken out. The all-time curve has no start,
///   so only the second takes a point out of it. A ride intervals.icu holds
///   that the library never fetched is not gone: its point stands, dated by
///   the census or the body.
/// - The best of the stored rides in the window is laid over what is left:
///   the rides intervals.icu does not serve always, and every ride with
///   stored figures once a point was taken out or intervals.icu is not
///   connected. The grade adjusted pace curve has no such figures, so nothing
///   is laid over it.
/// - When a point moved and intervals.icu is not connected, the served model
///   is taken out: it described points that no longer stand, and none is
///   fitted in its place. While it is connected the served model stays, since
///   the next sync replaces the body.
///
/// The rides laid over are marked as Veloq's and the body counts the points
/// they own. A body no point moved in comes back as it was, byte for byte, and
/// so does a body worked out on the phone, which its own build keeps current.
pub(crate) fn read_served_body(
    conn: &Connection,
    kind: CurveKind,
    sport: &str,
    days: i64,
    gap: bool,
    raw: &str,
    clock: Clock,
) -> SqlResult<String> {
    let Ok(mut body) = serde_json::from_str::<Value>(raw) else {
        return Ok(raw.to_string());
    };
    if body.get("source").and_then(Value::as_str) == Some(SOURCE_LOCAL) {
        return Ok(raw.to_string());
    }
    let axis = axis_of(kind);
    let from = (days != ALL_TIME_CURVE_DAYS).then(|| clock.now_wall_seconds - days * DAY_S);
    let connected = crate::persistence::library_sources::is_enabled(
        conn,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
    )?;
    let mut judge = PointJudge::new(conn, &body, from, sport)?;
    let Some(window) = body
        .get_mut("list")
        .and_then(|list| list.get_mut(0))
        .and_then(Value::as_object_mut)
    else {
        return Ok(raw.to_string());
    };
    let (dropped, gone) = drop_points_that_left(conn, window, axis.key, &mut judge)?;
    let rides: Vec<RideCurve> = if gap {
        Vec::new()
    } else if dropped > 0 || !connected {
        load_rides(conn, axis.name, sport)?
    } else {
        load_unserved_rides(conn, axis.name, sport)?
    };
    let refs: Vec<&RideCurve> = rides
        .iter()
        .filter(|ride| from.is_none_or(|from| ride.at >= from))
        .collect();
    let (laid, owned) = lay_rides_over(window, &refs, &axis);
    if dropped == 0 && laid == 0 {
        return Ok(raw.to_string());
    }
    if !connected {
        window.remove(axis.models);
    }
    let named: std::collections::HashSet<String> = ["activity_id", "wkg_activity_id"]
        .iter()
        .filter_map(|key| string_array(window, key))
        .flatten()
        .collect();
    let weight = window
        .get("weight")
        .and_then(Value::as_f64)
        .filter(|w| *w > 0.0)
        .unwrap_or(0.0);
    let activities = body
        .as_object_mut()
        .map(|map| map.entry("activities").or_insert_with(|| json!({})));
    if let Some(Value::Object(activities)) = activities {
        for id in gone.iter().filter(|id| !named.contains(*id)) {
            activities.remove(id);
        }
        for ride in owned {
            let ride = refs[ride];
            activities.insert(
                ride.id.clone(),
                json!({
                    "id": ride.id,
                    "name": ride.name,
                    "distance": ride.distance,
                    "moving_time": ride.moving_time,
                    "training_load": 0,
                    "icu_weight": weight,
                    "start_date_local": local_stamp(ride.at),
                    "race": false,
                    "source": SOURCE_LOCAL,
                }),
            );
        }
    }
    if laid > 0 {
        body["localPoints"] = json!(laid);
    }
    Ok(body.to_string())
}

fn number_array(window: &serde_json::Map<String, Value>, key: &str) -> Vec<f64> {
    window
        .get(key)
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(Value::as_f64).collect())
        .unwrap_or_default()
}

/// Set element `index` of the array under `key`, inserting there when `adding`.
fn set_point(
    window: &mut serde_json::Map<String, Value>,
    key: &str,
    index: usize,
    adding: bool,
    value: Value,
) {
    let Some(Value::Array(items)) = window.get_mut(key) else {
        return;
    };
    if adding {
        items.insert(index.min(items.len()), value);
    } else if let Some(item) = items.get_mut(index) {
        *item = value;
    }
}

/// [`set_point`] for an id array, created padded with empty ids when the body
/// names none, so each point keeps the id at its own index.
fn set_id(
    window: &mut serde_json::Map<String, Value>,
    key: &str,
    index: usize,
    adding: bool,
    width: usize,
    id: &Value,
) {
    window
        .entry(key)
        .or_insert_with(|| Value::Array(vec![Value::String(String::new()); width]));
    set_point(window, key, index, adding, id.clone());
}

/// Write `raw` as the library body for the key, unless the server holds one.
/// `None` takes a body written here back out, which is a window that no
/// longer holds any ride.
fn write_local_body(
    conn: &Connection,
    kind: CurveKind,
    sport: &str,
    days: i64,
    raw: Option<&str>,
    now: i64,
) -> SqlResult<()> {
    let kind = match kind {
        CurveKind::Power => "power",
        CurveKind::Pace => "pace",
    };
    match raw {
        Some(raw) => {
            conn.execute(
                "INSERT INTO curve_bodies (kind, sport, days, gap, raw, updated_at, source)
                 VALUES (?1, ?2, ?3, 0, ?4, ?5, ?6)
                 ON CONFLICT(kind, sport, days, gap) DO UPDATE SET
                    raw = excluded.raw, updated_at = excluded.updated_at
                  WHERE curve_bodies.source = ?6",
                params![kind, sport, days, raw, now, SOURCE_LOCAL],
            )?;
        }
        None => {
            conn.execute(
                "DELETE FROM curve_bodies
                  WHERE kind = ?1 AND sport = ?2 AND days = ?3 AND gap = 0 AND source = ?4",
                params![kind, sport, days, SOURCE_LOCAL],
            )?;
        }
    }
    Ok(())
}

/// The athlete's weight in force at `at`, for the per-kilogram series.
fn weight_at(conn: &Connection, at: i64) -> Option<f64> {
    super::sport_settings::thresholds_for(conn, "Ride", at)
        .weight_kg
        .map(|w| w.value)
}

/// The body stored for a key: its text, whether it was worked out here and
/// the second it was written at, which a row stored without one lacks.
fn stored_body_of(
    conn: &Connection,
    kind: &str,
    sport: &str,
    days: i64,
) -> SqlResult<Option<(String, bool, Option<i64>)>> {
    conn.query_row(
        "SELECT raw, source = ?4, updated_at FROM curve_bodies
          WHERE kind = ?1 AND sport = ?2 AND days = ?3 AND gap = 0",
        params![kind, sport, days, SOURCE_LOCAL],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .optional()
}

/// A body without the dates of its window, which move with every build.
fn undated(raw: &str) -> Option<Value> {
    let mut body: Value = serde_json::from_str(raw).ok()?;
    if let Some(window) = body
        .get_mut("list")
        .and_then(|list| list.get_mut(0))
        .and_then(Value::as_object_mut)
    {
        window.remove("start_date_local");
        window.remove("end_date_local");
    }
    Some(body)
}

/// Work out the library curve of every key no server body is stored for,
/// from the stored figures of every ride. A body written earlier the same day
/// that holds the same points is left as it is unless `aged`, so a second
/// build with nothing new writes nothing. Answers whether any body was
/// written or taken out.
fn rebuild_library_curves(conn: &Connection, now: i64, aged: bool) -> SqlResult<bool> {
    let mut wrote = false;
    for key in CURVE_KEYS.iter().filter(|key| !key.gap) {
        let kind_name = match key.kind {
            CurveKind::Power => "power",
            CurveKind::Pace => "pace",
        };
        let held = CURVE_DAYS
            .iter()
            .map(|&days| Ok((days, stored_body_of(conn, kind_name, key.sport, days)?)))
            .collect::<SqlResult<Vec<_>>>()?;
        let served = |body: &Option<(String, bool, Option<i64>)>| {
            body.as_ref().is_some_and(|(_, local, _)| !local)
        };
        if held.iter().all(|(_, body)| served(body)) {
            continue;
        }
        let rides = load_rides(conn, kind_name, key.sport)?;
        let weight = (key.kind == CurveKind::Power)
            .then(|| weight_at(conn, now))
            .flatten();
        for (days, stored) in held {
            if served(&stored) {
                continue;
            }
            let inside: Vec<&RideCurve> = rides
                .iter()
                .filter(|r| days == ALL_TIME_CURVE_DAYS || r.at >= now - days * DAY_S)
                .collect();
            let window = Window {
                days,
                now,
                earliest: inside.iter().map(|r| r.at).min().unwrap_or(now),
            };
            let body = match key.kind {
                CurveKind::Power => power_body(&inside, window, weight),
                CurveKind::Pace => pace_body(&inside, window),
            };
            let unchanged = match (&stored, &body) {
                (None, None) => true,
                (Some((raw, _, at)), Some(built)) => {
                    !aged
                        && at.is_some_and(|at| at.div_euclid(DAY_S) == now.div_euclid(DAY_S))
                        && undated(raw) == undated(built)
                }
                _ => false,
            };
            if unchanged {
                continue;
            }
            write_local_body(conn, key.kind, key.sport, days, body.as_deref(), now)?;
            wrote = true;
        }
    }
    Ok(wrote)
}

/// Whether a window ending at `end` closed before today, both read as the
/// wall-clock epoch seconds activity dates are kept in. A stored curve ends
/// today, so a window that closed earlier cannot be read from one.
pub(crate) fn ends_before_today(end: i64, now_wall: i64) -> bool {
    end.div_euclid(DAY_S) < now_wall.div_euclid(DAY_S)
}

/// The rides of `kind` for `sport` inside the `days` days to `end`, with the
/// window they make. `days` 0 is every ride up to `end`.
pub(crate) fn rides_ending(
    conn: &Connection,
    kind: &str,
    sport: &str,
    days: i64,
    end: i64,
) -> SqlResult<(Vec<RideCurve>, Window)> {
    let from = (days != ALL_TIME_CURVE_DAYS).then(|| end - days * DAY_S);
    let rides: Vec<RideCurve> = load_rides(conn, kind, sport)?
        .into_iter()
        .filter(|ride| ride.at <= end && from.is_none_or(|from| ride.at >= from))
        .collect();
    let window = Window {
        days,
        now: end,
        earliest: rides.iter().map(|r| r.at).min().unwrap_or(end),
    };
    Ok((rides, window))
}

/// The power curve of the rides inside the `days` days to `end`, worked out
/// from their per-ride figures and marked as Veloq's own, or `None` when no
/// ride reaches a duration. `days` 0 is every ride up to `end`. `computed_at`
/// stamps the curve.
pub(crate) fn power_curve_ending(
    conn: &Connection,
    sport: &str,
    days: i64,
    end: i64,
    computed_at: i64,
) -> SqlResult<Option<FfiPowerCurve>> {
    let (rides, window) = rides_ending(conn, "power", sport, days, end)?;
    let inside: Vec<&RideCurve> = rides.iter().collect();
    let body = power_body(&inside, window, weight_at(conn, end));
    Ok(body.and_then(|body| parse_power_curve(&body, sport, computed_at)))
}

/// The pace curve of the rides inside the `days` days to `end`, as
/// [`power_curve_ending`] reads power. It is never grade adjusted: the
/// per-ride figures hold the pace as run.
pub(crate) fn pace_curve_ending(
    conn: &Connection,
    sport: &str,
    days: i64,
    end: i64,
    computed_at: i64,
) -> SqlResult<Option<FfiPaceCurve>> {
    let (rides, window) = rides_ending(conn, "pace", sport, days, end)?;
    let inside: Vec<&RideCurve> = rides.iter().collect();
    let body = pace_body(&inside, window);
    Ok(body.and_then(|body| parse_pace_curve(&body, sport, computed_at)))
}

/// Keep the per-ride figures of an activity whose streams were just stored.
/// This is the one writer of those rows, in every library: the library curves
/// worked out on the phone, a window that closed before today and the points a
/// stored server body reads in place of a ride that left its window all read
/// them.
///
/// A kind whose streams were read and hold no figure gets an empty row, so
/// the backfill does not owe it again and a later write that brings a figure
/// replaces it. A kind with no readable series gets no row, and stays owed; an
/// activity with no heart-rate stream gets none either.
///
/// Answers whether any figure was stored.
pub(crate) fn summarise_streamed(conn: &Connection, id: &str) -> SqlResult<bool> {
    match compute_streamed(conn, id)? {
        Some(summary) => store_summary(conn, &summary),
        None => Ok(false),
    }
}

/// The figures of one activity worked out from its stored streams, with what
/// they were worked out from, so the write can tell they are still current.
pub(crate) struct Summary {
    id: String,
    sport: String,
    streams: String,
    curves: Vec<(&'static str, Vec<f32>)>,
}

fn ride_sport(conn: &Connection, id: &str) -> SqlResult<Option<String>> {
    Ok(conn
        .query_row(
            concat!(
                "SELECT COALESCE(
                    (SELECT sport_type FROM activity_metrics WHERE activity_id = ?1),
                    (SELECT sport_type FROM activities WHERE id = ?1))
                  WHERE ",
                stored_ride_sql!("?1")
            ),
            params![id],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten())
}

/// The kinds and sizes of the activity's stored series: a write between the
/// read and the store changes it.
fn streams_mark(conn: &Connection, id: &str) -> SqlResult<String> {
    conn.query_row(
        "SELECT COALESCE(group_concat(kind || ':' || length(data), ','), '')
           FROM (SELECT kind, data FROM activity_streams WHERE activity_id = ?1 ORDER BY kind)",
        params![id],
        |row| row.get(0),
    )
}

/// Work out an activity's figures without writing, so a reader connection can
/// do it off the engine lock. `None` when it is no stored ride.
pub(crate) fn compute_streamed(conn: &Connection, id: &str) -> SqlResult<Option<Summary>> {
    let Some(sport) = ride_sport(conn, id)? else {
        return Ok(None);
    };
    let streams = streams_mark(conn, id)?;
    let mut kinds = curve_kinds_for(&sport);
    kinds.push(hr_curve::KIND);
    let curves = ride_curves(conn, id, &sport, &kinds);
    Ok(Some(Summary {
        id: id.to_string(),
        sport,
        streams,
        curves,
    }))
}

/// Store a summary, unless the activity's sport or streams changed since it
/// was worked out: the write that changed them kept its own figures.
/// Answers whether any figure was stored.
pub(crate) fn store_summary(conn: &Connection, summary: &Summary) -> SqlResult<bool> {
    let id = summary.id.as_str();
    if ride_sport(conn, id)?.as_deref() != Some(summary.sport.as_str())
        || streams_mark(conn, id)? != summary.streams
    {
        return Ok(false);
    }
    let mut stored = false;
    for (kind, points) in &summary.curves {
        let kind = *kind;
        // A heart-rate stream that holds no reading still leaves its row, so
        // the backfill does not owe the activity again.
        let figure = points.iter().any(|v| *v > 0.0);
        if figure || kind != hr_curve::KIND || !points.is_empty() {
            store_ride_curve(conn, id, kind, points)?;
            stored |= figure || kind == hr_curve::KIND;
        }
    }
    Ok(stored)
}

/// Bring the curves up to date with the activities stored: the library curve
/// of every key no server body is stored for, and in a library that holds
/// nothing from intervals.icu the figures of the rides stored without them.
/// A daily eFTP, a critical speed or a model an earlier build fitted is
/// cleared.
pub(crate) fn refresh(conn: &Connection, now: i64) -> SqlResult<()> {
    refresh_with(conn, now, false)
}

/// Fold the curves the rides stored so far into the library curves, at the
/// wall clock. A pass that stores rides' curves ends with this, so a library
/// whose curves came back, from a restore above all, shows its figures the same
/// day and not at the next fold.
pub(crate) fn fold_stored_result(conn: &Connection) -> SqlResult<()> {
    refresh(conn, crate::persistence::streams::wall_now_seconds())
}

/// [`fold_stored_result`] for a pass that has nowhere to report a failure:
/// the figures are derived, so a failed fold is logged and the next one
/// repeats it.
pub(crate) fn fold_stored(conn: &Connection) {
    if let Err(e) = fold_stored_result(conn) {
        log::warn!("[Curves] figures not folded after the rides' curves were stored: {e}");
    }
}

/// Work out, after a restore has placed rides, the figures a library with no
/// account builds from them: the curves of the rides not yet summarised and
/// the library curves they move. A restore carries the rides and their
/// streams but none of these, and the build that would make them runs only on
/// a Garmin ingest or a new day, so the restored library shows none until one
/// of those. A library that holds anything from intervals.icu gets the rides'
/// figures and the library curves of keys with no server body: a curve the
/// backup carried is worked out again from them, so they come first.
pub(crate) fn fold_restored(conn: &Connection, now: i64) -> SqlResult<()> {
    super::curve_backfill::summarise_owed(conn)?;
    refresh(conn, now)
}

/// The local build. Its library curves run per key, wherever no server body
/// is stored for it. A library that holds anything from intervals.icu leaves
/// the rides stored without figures to the backfill's own thread.
fn refresh_with(conn: &Connection, now: i64, aged: bool) -> SqlResult<()> {
    let local_library = !intervals_connected(conn)?;
    if local_library {
        super::curve_backfill::summarise_owed(conn)?;
    }
    clear_fitted_figures(conn)?;
    let wrote = rebuild_library_curves(conn, now, aged)?;
    clear_fitted_eftp(conn)?;
    if !local_library {
        return Ok(());
    }
    if !(wrote || aged) {
        return Ok(());
    }
    let local = Clock::now();
    super::bests_seen::refresh(
        conn,
        Clock {
            now_seconds: now,
            now_wall_seconds: now + (local.now_wall_seconds - local.now_seconds),
        },
    )
}

/// Whether a day has passed since a window curve worked out here was built,
/// so it may hold a best from a ride that has since left the window. One
/// read, no build.
fn day_is_owed(conn: &Connection, now: i64) -> SqlResult<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM curve_bodies
                        WHERE source = ?1 AND gap = 0 AND days != ?2
                          AND updated_at / ?3 < ?4 / ?3)",
        params![SOURCE_LOCAL, ALL_TIME_CURVE_DAYS, DAY_S, now],
        |row| row.get(0),
    )
}

/// Roll a library over to the day `now` (wall-clock epoch seconds) names:
/// rebuild against today the window curves worked out here for keys no server
/// body is stored for. Writes no wellness day. `true` when it had a day to
/// roll, so a second call on the same day does nothing.
pub(crate) fn settle_day(conn: &Connection, now: i64) -> SqlResult<bool> {
    if !day_is_owed(conn, now)? {
        return Ok(false);
    }
    refresh_with(conn, now, true)?;
    Ok(true)
}

mod daily;
pub(crate) use daily::{
    FITTED_EFTP_STATE_KEY, FITTED_FIGURES_CLEARED_KEY, PACE_FIT_STATE_PREFIX, body_with_local_eftp,
};
use daily::{clear_fitted_eftp, clear_fitted_figures};

#[cfg(test)]
#[path = "tests/curves_local.rs"]
mod tests;
