//! Power and pace curves, best efforts and a critical-power eFTP worked out on
//! the phone from a ride's own streams.
//!
//! A library with an intervals.icu account takes all of these from the server
//! (`persistence/curves.rs` parses them). A library read from Garmin files has
//! no server to ask, so this module is the one owner of the same figures for
//! it: a per-activity curve at the standard durations and distances, the
//! library curve over each window the charts offer as the best of the
//! activities in it, written as a `curve_bodies` row in the server body's
//! shape with `source = 'veloq'`, and the daily eFTP written to the wellness
//! body's `sportInfo` shape.
//!
//! Every library keeps each activity's figures as its streams are stored. A
//! library curve is written here for each key no server body is stored for,
//! and a body the server sent is never replaced by one written here: a stored
//! server body is read against the clock instead, its points whose rides left
//! the window giving way to the rides still in it. A window that closed before
//! today is worked out from the rides' figures alone. Only a library that
//! holds nothing from intervals.icu writes an eFTP from them.
//!
//! The model is a linear critical-power fit: work (or distance) against time
//! over the 3 to 20 minute points, whose slope is critical power (or speed)
//! and whose intercept is W' (or D'). It is a two-parameter fit of the athlete's
//! own bests and says so on the chart; it is not the server's model.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde_json::{Value, json};

use crate::net::offline_prefetch::{ALL_TIME_CURVE_DAYS, CURVE_DAYS, CURVE_KEYS};
use crate::net::types::StreamDto;
use crate::persistence::curves::{
    FfiPaceCurve, FfiPowerCurve, parse_pace_curve, parse_power_curve,
};
use crate::persistence::{bodies::CurveKind, codec};

use super::fitness_series::stored_ride_sql;
use super::hr_curve;
use crate::clock::Clock;

/// The `source` of a body worked out here.
pub(crate) const SOURCE_LOCAL: &str = "veloq";

/// The key that marks a `sportInfo` entry of a wellness day as Veloq's.
pub(crate) const ENTRY_MARK: &str = "source";

/// The model name the fit is written under.
pub(crate) const MODEL_KIND: &str = "CP_LINEAR";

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

/// The points of the fit, in seconds.
const FIT_FROM_S: f64 = 180.0;
const FIT_TO_S: f64 = 1200.0;

/// The trailing window the daily eFTP is fitted over.
const EFTP_WINDOW_DAYS: i64 = 90;
const DAY_S: i64 = 86_400;

/// The share of the 20 minute best taken as threshold when no fit is supported.
const EFTP_FRACTION: f64 = 0.95;
const EFTP_BEST_S: f64 = 1200.0;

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

/// The result of a critical-power or critical-speed fit.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct CriticalFit {
    /// Watts or metres a second.
    pub critical: f64,
    /// Joules or metres above critical.
    pub prime: f64,
    pub r2: f64,
}

/// The least-squares line through `(time, amount)` points, the amount being
/// work in joules or distance in metres: its slope is critical power or speed
/// and its intercept is W' or D'. Unsupported, so `None`, with fewer than three
/// points, a slope that is not positive or an intercept below nought.
pub(crate) fn critical_fit(points: &[(f64, f64)]) -> Option<CriticalFit> {
    if points.len() < 3 {
        return None;
    }
    let n = points.len() as f64;
    let (st, sa) = points
        .iter()
        .fold((0.0, 0.0), |(st, sa), (t, a)| (st + t, sa + a));
    let (mt, ma) = (st / n, sa / n);
    let sxx: f64 = points.iter().map(|(t, _)| (t - mt).powi(2)).sum();
    let sxy: f64 = points.iter().map(|(t, a)| (t - mt) * (a - ma)).sum();
    if sxx <= 0.0 {
        return None;
    }
    let slope = sxy / sxx;
    let intercept = ma - slope * mt;
    // A rounding error either side of nought is a fit that is exactly on it.
    if !(slope.is_finite() && intercept.is_finite()) || slope <= 0.0 || intercept < -1e-6 {
        return None;
    }
    let ss_tot: f64 = points.iter().map(|(_, a)| (a - ma).powi(2)).sum();
    let ss_res: f64 = points
        .iter()
        .map(|(t, a)| (a - (slope * t + intercept)).powi(2))
        .sum();
    let r2 = if ss_tot > 0.0 {
        1.0 - ss_res / ss_tot
    } else {
        1.0
    };
    Some(CriticalFit {
        critical: slope,
        prime: intercept.max(0.0),
        r2,
    })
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

/// The eFTP a power curve supports: the critical power of the fit when one is
/// supported, else 95 % of the 20 minute best. `None` when the curve reaches
/// neither.
pub(crate) fn eftp_of(best: &Best) -> Option<f64> {
    let fit = power_fit(best);
    if let Some(fit) = fit {
        return Some(fit.critical);
    }
    POWER_DURATIONS
        .iter()
        .position(|&d| f64::from(d) == EFTP_BEST_S)
        .map(|slot| best.values[slot])
        .filter(|w| *w > 0.0)
        .map(|w| w * EFTP_FRACTION)
}

fn power_fit(best: &Best) -> Option<CriticalFit> {
    let points: Vec<(f64, f64)> = POWER_DURATIONS
        .iter()
        .zip(&best.values)
        .filter(|(d, w)| (FIT_FROM_S..=FIT_TO_S).contains(&f64::from(**d)) && **w > 0.0)
        .map(|(d, w)| (f64::from(*d), w * f64::from(*d)))
        .collect();
    critical_fit(&points)
}

fn pace_fit(best: &Best) -> Option<CriticalFit> {
    let points: Vec<(f64, f64)> = PACE_DISTANCES
        .iter()
        .zip(&best.values)
        .filter(|(_, t)| (FIT_FROM_S..=FIT_TO_S).contains(*t))
        .map(|(d, t)| (*t, f64::from(*d)))
        .collect();
    critical_fit(&points)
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
    if let (Some(fit), Some(eftp)) = (power_fit(&best), eftp_of(&best)) {
        let mut model = json!({
            "type": MODEL_KIND,
            "criticalPower": fit.critical,
            "wPrime": fit.prime,
            "ftp": eftp,
        });
        if let Some(five) = POWER_DURATIONS.iter().position(|&d| d == 5)
            && best.values[five] > 0.0
        {
            model["pMax"] = json!(best.values[five]);
        }
        list.insert("powerModels".into(), json!([model]));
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
    if let Some(fit) = pace_fit(&best) {
        list.insert(
            "paceModels".into(),
            json!([{
                "type": "CS",
                "criticalSpeed": fit.critical,
                "dPrime": fit.prime,
                "r2": fit.r2,
            }]),
        );
    }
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

/// The imported rides no figures cover: the rides no connected intervals.icu
/// holder names that carry no load from anyone. Zero wherever the scorer has
/// run. A recording waiting for its upload and a `demo-` row, which is sample
/// data, are not.
pub(crate) fn imports_outside_server_figures(conn: &Connection) -> SqlResult<u32> {
    conn.query_row(
        &format!(
            "SELECT COUNT(*)
           FROM (SELECT id FROM activities UNION SELECT activity_id FROM activity_bodies) a
          WHERE {}
            AND NOT EXISTS (SELECT 1 FROM activity_metrics m
                            WHERE m.activity_id = a.id AND m.training_load IS NOT NULL)",
            crate::persistence::ride_sources::unserved_sql!("a.id"),
        ),
        [],
        |row| row.get(0),
    )
}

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
/// Empty figures, not an absent row, when the streams hold nothing to
/// summarise, except heart rate, which is absent for an activity with no
/// heart-rate stream.
fn ride_curves(
    conn: &Connection,
    id: &str,
    kinds: &[&'static str],
) -> Vec<(&'static str, Vec<f32>)> {
    let Some(raw) = crate::persistence::bodies::pooled::reconstruct_stream_body_quietly(
        conn,
        id,
        "time,watts,velocity_smooth,distance,heartrate",
    ) else {
        return kinds
            .iter()
            .filter(|k| **k != hr_curve::KIND)
            .map(|k| (*k, Vec::new()))
            .collect();
    };
    let streams: Vec<StreamDto> = serde_json::from_str(&raw).unwrap_or_default();
    let time_ok = finite_clock(&streams);
    let mut out = Vec::new();
    for &kind in kinds {
        let points = match kind {
            "power" => stream_values(&streams, "watts")
                .map(|watts| {
                    let per_second = resample_1hz(time_ok.as_deref(), &watts);
                    if per_second.is_empty() {
                        Vec::new()
                    } else {
                        mean_max(&per_second, &POWER_DURATIONS)
                    }
                })
                .unwrap_or_default(),
            hr_curve::KIND => match hr_curve::heart_rate_points(&streams) {
                Some(points) => points,
                None => continue,
            },
            _ => pace_points(&streams, time_ok.as_deref()),
        };
        out.push((kind, points));
    }
    out
}

fn pace_points(streams: &[StreamDto], time: Option<&[f64]>) -> Vec<f32> {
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
    best_times(&clock, &cumulative, &PACE_DISTANCES)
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
    rows.collect()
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
/// wall-clock second its figures row says it began at.
fn ride_named(conn: &Connection, id: &str) -> SqlResult<(bool, Option<i64>)> {
    conn.prepare_cached(concat!(
        "SELECT ",
        stored_ride_sql!("k.key"),
        ", (SELECT m.date FROM activity_metrics m WHERE m.activity_id = k.key)
           FROM (SELECT COALESCE(",
        crate::persistence::ride_sources::intervals_holder_sql!("?1"),
        ", ?1) AS key) k"
    ))?
    .query_row(params![id], |row| Ok((row.get(0)?, row.get(1)?)))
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
    dated: std::collections::HashMap<String, i64>,
    athletes: Vec<String>,
    seen: std::collections::HashMap<String, bool>,
}

impl PointJudge {
    fn new(conn: &Connection, body: &Value, from: Option<i64>) -> SqlResult<Self> {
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
            dated,
            athletes,
            seen: std::collections::HashMap::new(),
        })
    }

    /// Whether the point a body names `id` for still stands. It does not when
    /// its ride began before the window's start, or when the library no longer
    /// stores it: not stored here and gone from what intervals.icu holds. A
    /// ride intervals.icu holds that was never fetched stands on the body's
    /// own figure, and so does a point that names no ride.
    fn stands(&mut self, conn: &Connection, id: &str) -> SqlResult<bool> {
        if id.is_empty() {
            return Ok(true);
        }
        if let Some(&stands) = self.seen.get(id) {
            return Ok(stands);
        }
        let (stored, metrics_date) = ride_named(conn, id)?;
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
        let stands = !(gone || left);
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

/// The points of `window` at the standard durations or distances, for a fit.
fn best_in(window: &serde_json::Map<String, Value>, axis: &Axis) -> Best {
    let held = number_array(window, axis.key);
    let values = number_array(window, "values");
    let values = axis
        .points
        .iter()
        .map(|at| {
            held.iter()
                .position(|x| (*x - at).abs() < 1e-9)
                .and_then(|p| values.get(p).copied())
                .filter(|v| *v > 0.0)
                .unwrap_or(0.0)
        })
        .collect::<Vec<_>>();
    Best {
        owner: vec![None; values.len()],
        values,
    }
}

/// Replace the models of `window` with the fit of its own points, marked as
/// Veloq's, or take them out when the points support none.
fn refit_models(window: &mut serde_json::Map<String, Value>, axis: &Axis) {
    let best = best_in(window, axis);
    let model = match axis.name {
        "power" => match (power_fit(&best), eftp_of(&best)) {
            (Some(fit), Some(eftp)) => {
                let mut model = json!({
                    "type": MODEL_KIND,
                    "criticalPower": fit.critical,
                    "wPrime": fit.prime,
                    "ftp": eftp,
                    "source": SOURCE_LOCAL,
                });
                if let Some(five) = POWER_DURATIONS.iter().position(|&d| d == 5)
                    && best.values[five] > 0.0
                {
                    model["pMax"] = json!(best.values[five]);
                }
                Some(model)
            }
            _ => None,
        },
        _ => pace_fit(&best).map(|fit| {
            json!({
                "type": "CS",
                "criticalSpeed": fit.critical,
                "dPrime": fit.prime,
                "r2": fit.r2,
                "source": SOURCE_LOCAL,
            })
        }),
    };
    match model {
        Some(model) => {
            window.insert(axis.models.into(), json!([model]));
        }
        None => {
            window.remove(axis.models);
        }
    }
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
/// - When a point moved and intervals.icu is not connected, the model is
///   fitted on the phone from the points that stand and marked as Veloq's.
///   While it is connected the served model stays, since the next sync
///   replaces the body.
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
    let mut judge = PointJudge::new(conn, &body, from)?;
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
        refit_models(window, &axis);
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
/// the second it was written at.
fn stored_body_of(
    conn: &Connection,
    kind: &str,
    sport: &str,
    days: i64,
) -> SqlResult<Option<(String, bool, i64)>> {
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
        let served =
            |body: &Option<(String, bool, i64)>| body.as_ref().is_some_and(|(_, local, _)| !local);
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
                        && at.div_euclid(DAY_S) == now.div_euclid(DAY_S)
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
/// A kind whose streams hold nothing to summarise gets no row, so a later
/// write that brings the series is the one that makes it; an activity with no
/// heart-rate stream gets none either.
///
/// Answers whether any figure was stored.
pub(crate) fn summarise_streamed(conn: &Connection, id: &str) -> SqlResult<bool> {
    let sport: Option<String> = conn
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
        .flatten();
    let Some(sport) = sport else {
        return Ok(false);
    };
    let mut kinds = curve_kinds_for(&sport);
    kinds.push(hr_curve::KIND);
    let mut stored = false;
    for (kind, points) in ride_curves(conn, id, &kinds) {
        // A heart-rate stream that holds no reading still leaves its row, so
        // the backfill does not owe the activity again.
        if points.iter().any(|v| *v > 0.0) || (kind == hr_curve::KIND && !points.is_empty()) {
            store_ride_curve(conn, id, kind, &points)?;
            stored = true;
        }
    }
    Ok(stored)
}

/// The cycling eFTP of each day that holds a ride and that no source ahead of
/// Veloq gives one for: the fit over the rides in the 90 days up to and
/// including the day, served rides among them. A day whose stored figure
/// already equals the fit is not written again, so a build with nothing new
/// writes nothing. A day intervals.icu serves loses any figure fitted for it
/// earlier.
fn rebuild_daily_eftp(conn: &Connection) -> SqlResult<()> {
    let rides = load_rides(conn, "power", "Ride")?;
    let stored: std::collections::HashMap<String, f64> = conn
        .prepare("SELECT date, eftp FROM wellness_computed WHERE eftp IS NOT NULL")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<SqlResult<_>>()?;
    let served = served_eftp_days(conn)?;
    let mut in_force: std::collections::BTreeMap<String, f64> = served.clone();
    let mut days: Vec<i64> = rides.iter().map(|r| r.at.div_euclid(DAY_S)).collect();
    days.dedup();
    let mut owed = Vec::new();
    let mut wanted: std::collections::HashMap<String, (i64, f64, f64, String)> =
        std::collections::HashMap::new();
    for day in days {
        let date = chrono::DateTime::from_timestamp(day * DAY_S, 0)
            .map(|t| t.date_naive().to_string())
            .unwrap_or_default();
        if served.contains_key(&date) {
            continue;
        }
        let end = (day + 1) * DAY_S;
        let start = end - EFTP_WINDOW_DAYS * DAY_S;
        let inside: Vec<&RideCurve> = rides
            .iter()
            .filter(|r| (start..end).contains(&r.at))
            .collect();
        let best = best_of(&inside, POWER_DURATIONS.len(), Sense::Highest);
        let Some(eftp) = eftp_of(&best) else {
            continue;
        };
        let shown = eftp.round();
        let before = in_force
            .range(..date.clone())
            .next_back()
            .map(|(_, held)| *held);
        in_force.insert(date.clone(), shown);
        if let Some(before) = before.filter(|held| *held != shown)
            && let Some((id, name, at)) = highest_ride_of_day(&rides, day)
        {
            wanted.insert(id, (at, shown, shown - before, name));
        }
        if stored.get(&date).is_some_and(|held| *held == eftp) {
            continue;
        }
        owed.push((
            date,
            crate::persistence::wellness_store::Computed::Eftp(eftp),
        ));
    }
    crate::persistence::wellness_store::write_computed_days(conn, &owed)?;
    let now_served: Vec<String> = stored
        .keys()
        .filter(|date| served.contains_key(*date))
        .cloned()
        .collect();
    crate::persistence::wellness_store::clear_computed_eftp_on(conn, &now_served)?;
    reconcile_phone_marks(conn, &wanted)
}

/// The cycling eFTP intervals.icu served on each day, by date.
fn served_eftp_days(conn: &Connection) -> SqlResult<std::collections::BTreeMap<String, f64>> {
    let mut stmt =
        conn.prepare("SELECT date, raw FROM wellness_intervals WHERE raw IS NOT NULL")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut days = std::collections::BTreeMap::new();
    for row in rows {
        let (date, raw) = row?;
        if let Some(eftp) = crate::persistence::wellness_resolve::served_eftp(Some(&raw)).1 {
            days.insert(date, eftp.round());
        }
    }
    Ok(days)
}

/// The ride of the day whose own curve gives the highest eFTP: its id, name
/// and start. A tie goes to the earlier ride.
fn highest_ride_of_day(rides: &[RideCurve], day: i64) -> Option<(String, String, i64)> {
    rides
        .iter()
        .filter(|r| r.at.div_euclid(DAY_S) == day)
        .filter_map(|r| {
            let own = best_of(&[r], POWER_DURATIONS.len(), Sense::Highest);
            eftp_of(&own).map(|eftp| (eftp, r))
        })
        .fold(
            None,
            |top: Option<(f64, &RideCurve)>, (eftp, r)| match top {
                Some((held, _)) if held >= eftp => top,
                _ => Some((eftp, r)),
            },
        )
        .map(|(_, r)| (r.id.clone(), r.name.clone(), r.at))
}

/// Make the change marks the phone owns the `wanted` ones: each as the id's
/// `(start, eftp, delta, name)`. A mark whose ride carries intervals.icu's own
/// change in its body belongs to the server and is left as it is.
fn reconcile_phone_marks(
    conn: &Connection,
    wanted: &std::collections::HashMap<String, (i64, f64, f64, String)>,
) -> SqlResult<()> {
    let served_mark = "EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = e.activity_id
        AND CASE WHEN json_valid(b.raw)
                 THEN COALESCE(json_extract(b.raw, '$.icu_rolling_ftp_delta'), 0) ELSE 0 END != 0)";
    let held: std::collections::HashMap<String, (f64, f64)> = conn
        .prepare(&format!(
            "SELECT e.activity_id, e.eftp, e.delta FROM eftp_changes e WHERE NOT {served_mark}"
        ))?
        .query_map([], |row| Ok((row.get(0)?, (row.get(1)?, row.get(2)?))))?
        .collect::<SqlResult<_>>()?;
    for id in held.keys().filter(|id| !wanted.contains_key(*id)) {
        conn.execute("DELETE FROM eftp_changes WHERE activity_id = ?1", [id])?;
    }
    for (id, (at, eftp, delta, name)) in wanted {
        if held.get(id) == Some(&(*eftp, *delta)) {
            continue;
        }
        let theirs: bool = conn.query_row(
            &format!(
                "SELECT EXISTS (SELECT 1 FROM eftp_changes e WHERE e.activity_id = ?1 AND {served_mark})"
            ),
            [id],
            |row| row.get(0),
        )?;
        if !theirs {
            conn.execute(
                "INSERT OR REPLACE INTO eftp_changes (activity_id, date, eftp, delta, activity_name)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, at, eftp, delta, name],
            )?;
        }
    }
    Ok(())
}

/// The threshold pace reading of each day with a ride intervals.icu does not
/// serve, for runs and swims: the critical speed over the 42 days up to and
/// including the day, served rides among them. A day that already holds a
/// reading, from a server body or an earlier build, is left as it is.
fn rebuild_pace_history(conn: &Connection) -> SqlResult<()> {
    let window = super::derivations::pooled::SYNC_PACE_WINDOW_DAYS;
    for sport in ["Run", "Swim"] {
        let rides = load_rides(conn, "pace", sport)?;
        let unserved: std::collections::HashSet<String> = load_unserved_rides(conn, "pace", sport)?
            .into_iter()
            .map(|ride| ride.id)
            .collect();
        let mut days: Vec<i64> = rides
            .iter()
            .filter(|ride| unserved.contains(&ride.id))
            .map(|ride| ride.at.div_euclid(DAY_S))
            .collect();
        days.dedup();
        for day in days {
            let held: bool = conn.query_row(
                "SELECT EXISTS (SELECT 1 FROM pace_history
                  WHERE date = ?1 AND sport_type = ?2 AND window_days = ?3)",
                params![day * DAY_S, sport, window],
                |row| row.get(0),
            )?;
            if held {
                continue;
            }
            let end = (day + 1) * DAY_S;
            let inside: Vec<&RideCurve> = rides
                .iter()
                .filter(|r| (end - window * DAY_S..end).contains(&r.at))
                .collect();
            let best = best_of(&inside, PACE_DISTANCES.len(), Sense::Lowest);
            let Some(fit) =
                pace_fit(&best).filter(|fit| fit.critical.is_finite() && fit.critical > 0.0)
            else {
                continue;
            };
            conn.execute(
                "INSERT INTO pace_history (date, sport_type, critical_speed, d_prime, r2, window_days)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![day * DAY_S, sport, fit.critical, fit.prime, fit.r2, window],
            )?;
        }
    }
    Ok(())
}

/// Days the estimate of an FTP looks back over, the day itself included.
const ESTIMATE_YEAR_DAYS: i64 = 365;

/// The highest cycling eFTP the resolved wellness days hold in the year ending
/// on the day of `at`, whether the day's figure was served or fitted here.
/// `None` when no day in that year holds one. This is the one reader of the
/// stored daily eFTP as an FTP; nothing re-fits a curve.
pub(crate) fn highest_eftp_of_year(conn: &Connection, at: i64) -> Option<f64> {
    let end = chrono::DateTime::from_timestamp(at, 0)?.date_naive();
    let start = end - chrono::Duration::days(ESTIMATE_YEAR_DAYS - 1);
    let query = format!(
        "SELECT MAX(json_extract(j.value, '$.eftp')) FROM wellness w,
                json_each(w.raw, '$.sportInfo') j
         WHERE w.raw IS NOT NULL AND w.date >= ?1 AND w.date <= ?2
           AND json_extract(j.value, '$.type') IN ({})
           AND json_extract(j.value, '$.eftp') > 0",
        crate::sport::sql_list(crate::sport::CYCLING)
    );
    conn.query_row(&query, params![start.to_string(), end.to_string()], |row| {
        row.get::<_, Option<f64>>(0)
    })
    .ok()
    .flatten()
    .filter(|v| v.is_finite() && *v > 0.0)
}

/// Days the critical speed of a run is fitted over, the day itself included.
const PACE_ESTIMATE_DAYS: i64 = 90;

/// The critical speed, in metres per second, fitted over the stored pace curves
/// of the `sport` family's rides in the 90 days ending with the day of `at`.
/// `None` when those curves support no fit. This is the one reader of the stored
/// per-ride pace curves as a threshold speed.
pub(crate) fn critical_speed_of_trailing_days(
    conn: &Connection,
    sport: &str,
    at: i64,
) -> Option<f64> {
    let end = (at.div_euclid(DAY_S) + 1) * DAY_S;
    let (rides, _) = rides_ending(conn, "pace", sport, PACE_ESTIMATE_DAYS, end - 1).ok()?;
    let inside: Vec<&RideCurve> = rides
        .iter()
        .filter(|ride| ride.at >= end - PACE_ESTIMATE_DAYS * DAY_S)
        .collect();
    let best = best_of(&inside, PACE_DISTANCES.len(), Sense::Lowest);
    pace_fit(&best)
        .map(|fit| fit.critical)
        .filter(|v| v.is_finite() && *v > 0.0)
}

/// The day's wellness body with `eftp` set as its cycling `sportInfo` entry,
/// every other key kept. `None` when the body already carries a cycling entry
/// the server served, which stays as it is.
pub(crate) fn body_with_local_eftp(stored: Option<&str>, eftp: f64) -> Option<String> {
    let mut body: Value = stored
        .and_then(|raw| serde_json::from_str(raw).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}));
    let served = body
        .get("sportInfo")
        .and_then(Value::as_array)
        .is_some_and(|entries| {
            entries.iter().any(|e| {
                e.get("type")
                    .and_then(Value::as_str)
                    .is_some_and(crate::sport::is_cycling)
                    && e.get(ENTRY_MARK).and_then(Value::as_str) != Some(SOURCE_LOCAL)
            })
        });
    if served {
        return None;
    }
    let entries = body
        .as_object_mut()
        .and_then(|o| {
            o.entry("sportInfo")
                .or_insert_with(|| json!([]))
                .as_array_mut()
        })
        .map(|a| a.to_owned())
        .unwrap_or_default();
    let mut entries: Vec<Value> = entries
        .into_iter()
        .filter(|e| {
            !e.get("type")
                .and_then(Value::as_str)
                .is_some_and(crate::sport::is_cycling)
        })
        .collect();
    entries.push(json!({"type": "Ride", "eftp": eftp.round(), ENTRY_MARK: SOURCE_LOCAL}));
    body["sportInfo"] = Value::Array(entries);
    Some(body.to_string())
}

/// Bring the curves up to date with the activities stored: the library curve
/// of every key no server body is stored for, and in a library that holds
/// nothing from intervals.icu the figures of the rides stored without them
/// and the daily eFTP.
pub(crate) fn refresh(conn: &Connection, now: i64) -> SqlResult<()> {
    refresh_with(conn, now, false)
}

/// Work out, after a restore has placed rides, the figures a library with no
/// account builds from them: the curves of the rides not yet summarised, the
/// library curves and daily eFTP they move, and the fitness series. A restore
/// carries the rides and their streams but none of these, and the fold that
/// would make them runs only on a Garmin ingest or a new day, so the restored
/// library shows none until one of those. A library that holds anything from
/// intervals.icu gets the rides' figures and the library curves of keys with
/// no server body: a curve the backup carried is worked out again from them,
/// so they come first.
pub(crate) fn fold_restored(conn: &Connection, now: i64) -> SqlResult<()> {
    super::curve_backfill::summarise_owed(conn)?;
    refresh(conn, now)?;
    let today = local_stamp(now)[..10].to_string();
    super::fitness_series::refresh(conn, &today)?;
    Ok(())
}

/// The local build. Its library curves run per key, wherever no server body
/// is stored for it. A library that holds anything from intervals.icu leaves
/// the rides stored without figures to the backfill's own thread, and its
/// daily eFTP to the server.
fn refresh_with(conn: &Connection, now: i64, aged: bool) -> SqlResult<()> {
    let local_library = !intervals_connected(conn)?;
    if local_library {
        super::curve_backfill::summarise_owed(conn)?;
    }
    let wrote = rebuild_library_curves(conn, now, aged)?;
    rebuild_daily_eftp(conn)?;
    rebuild_pace_history(conn)?;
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

/// Whether a day has passed since the library was last folded: the newest day
/// the shown series holds a load for is before `today`, or a window curve was
/// built on an earlier day and so may hold a best from a ride that has since
/// left it. One read, no fold.
fn day_is_owed(conn: &Connection, now: i64, today: &str) -> SqlResult<bool> {
    conn.query_row(
        "SELECT COALESCE((SELECT MAX(date) FROM wellness
                           WHERE ctl IS NOT NULL OR atl IS NOT NULL) < ?5, 0)
             OR EXISTS(SELECT 1 FROM curve_bodies
                        WHERE source = ?1 AND gap = 0 AND days != ?2
                          AND updated_at / ?3 < ?4 / ?3)",
        params![SOURCE_LOCAL, ALL_TIME_CURVE_DAYS, DAY_S, now, today],
        |row| row.get(0),
    )
}

/// Roll a library over to the day `now` (wall-clock epoch seconds) names:
/// refold the fitness series from its last day through today, whoever served
/// the days before, and rebuild against today the window curves worked out
/// here for keys no server body is stored for. `true` when it had a day to
/// roll, so a second call on the same day does nothing.
pub(crate) fn settle_day(conn: &Connection, now: i64) -> SqlResult<bool> {
    let today = local_stamp(now)[..10].to_string();
    if !day_is_owed(conn, now, &today)? {
        return Ok(false);
    }
    refresh_with(conn, now, true)?;
    super::fitness_series::refresh(conn, &today)?;
    Ok(true)
}

#[cfg(test)]
#[path = "tests/curves_local.rs"]
mod tests;
