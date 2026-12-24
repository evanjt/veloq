//! Fitness derivations: trends, aggregates, calendars, highlights.
//!
//! Built on top of stored activity metrics and section performances. Nothing
//! here mutates persisted state: the pace history is written by the curve
//! store when a sync stores a pace curve.

use chrono::{DateTime, Datelike};
use rusqlite::{Result as SqlResult, params};

use super::super::PersistentEngine;

/// The day's cycling eFTP, rounded: the first cycling `sportInfo` entry with a
/// positive finite estimate, or none when no cycling entry carries one. The
/// SQL readers below apply the same rule.
fn cycling_eftp(raw: &str) -> Option<u16> {
    let body: serde_json::Value = serde_json::from_str(raw).ok()?;
    body.get("sportInfo")?
        .as_array()?
        .iter()
        .filter(|e| {
            e.get("type")
                .and_then(|t| t.as_str())
                .is_some_and(crate::sport::is_cycling)
        })
        .find_map(|e| {
            let eftp = e.get("eftp")?.as_f64()?;
            (eftp.is_finite() && eftp > 0.0).then(|| eftp.round() as u16)
        })
}

/// The days the FTP trend reads, from a newest-first stream of stored bodies.
///
/// It pulls until it holds the newest day carrying a cycling estimate and the
/// newest one at least `lookback` days older, then stops. The whole table used
/// to be parsed for those two: wellness is upserted 365 days a sync and the
/// only delete is the full wipe, so it grows a year per year of use.
///
/// A day with no cycling estimate is skipped and never counts as the newest,
/// so a month off the bike is read through rather than reported as no trend.
/// An account that has never ridden reads to the end, which is the price of
/// knowing there is nothing.
///
/// Returned oldest first, which is the order the trend reads them in.
fn trend_days(rows: impl Iterator<Item = (String, String)>, lookback: i64) -> Vec<(String, u16)> {
    let mut days: Vec<(String, u16)> = Vec::new();
    let mut cutoff: Option<String> = None;
    for (date, raw) in rows {
        let Some(ftp) = cycling_eftp(&raw) else {
            continue;
        };
        let cutoff = cutoff.get_or_insert_with(|| day_offset(&date, -lookback));
        let old_enough = date.as_str() <= cutoff.as_str();
        days.push((date, ftp));
        if old_enough {
            break;
        }
    }
    days.reverse();
    days
}

/// A `YYYY-MM-DD` day shifted by whole days, in the same shape.
fn day_offset(date: &str, days: i64) -> String {
    match chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d") {
        Ok(d) => (d + chrono::Duration::days(days))
            .format("%Y-%m-%d")
            .to_string(),
        Err(_) => date.to_string(),
    }
}

/// Midnight UTC of a `YYYY-MM-DD` day, which is the unit the record carries.
fn epoch_seconds(date: &str) -> i64 {
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .ok()
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .map(|dt| dt.and_utc().timestamp())
        .unwrap_or(0)
}

/// The `YYYY-MM-DD` day a midnight-UTC stamp from [`epoch_seconds`] belongs to.
fn utc_day(epoch: f64) -> String {
    chrono::DateTime::from_timestamp(epoch as i64, 0)
        .map(|moment| moment.date_naive().to_string())
        .unwrap_or_default()
}

/// The summary card's reads, over a connection rather than the engine.
///
/// Every one of these was already a plain query on `self.db`, touching nothing
/// the engine holds in memory, which is what makes the feed's first paint
/// servable from a pooled read-only connection while a write is in flight. The
/// methods above are the same functions on the write connection.
/// One local day's recorded load from the loads of its activities, `None`
/// where an activity carries none. An explicit zero is a known load.
pub(crate) fn day_load(date: &str, loads: &[Option<f64>]) -> crate::FfiDayLoad {
    use crate::FfiDayLoadStatus::{Complete, Partial, Rest, Unavailable};
    let known: Vec<f64> = loads.iter().flatten().copied().collect();
    let (status, total) = match (loads.len(), known.len()) {
        (0, _) => (Rest, None),
        (_, 0) => (Unavailable, None),
        (all, some) => (
            if all == some { Complete } else { Partial },
            Some(known.iter().sum()),
        ),
    };
    crate::FfiDayLoad {
        date: date.to_string(),
        status,
        total,
        activity_count: loads.len() as u32,
    }
}

/// One effort over a section or a route: its time, its average heart rate,
/// the distance it covered, the day it was taken and its average power where
/// it carries one.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Effort {
    pub(crate) time_secs: f64,
    pub(crate) avg_hr: f64,
    pub(crate) distance_meters: f64,
    pub(crate) date: i64,
    pub(crate) avg_power: Option<f64>,
}

/// The smallest modelled change in heart rate at the reference load over the
/// whole window that an efficiency trend calls, as a fraction of the mean
/// heart rate.
const MIN_EFFICIENCY_CHANGE: f64 = 0.02;

/// Fewest efforts an efficiency trend takes a direction from, counted after
/// the effort-length floor.
pub(crate) const MIN_EFFICIENCY_DIRECTION_EFFORTS: usize = 8;

/// Fewest efforts an efficiency trend exists at all.
pub(crate) const MIN_EFFICIENCY_EFFORTS: usize = 3;

/// Shortest effort, in seconds, whose average heart rate is read: a shorter
/// one is still rising to its steady state.
const MIN_EFFICIENCY_EFFORT_SECS: f64 = 180.0;

/// Heart rate at a matched load over one sport's efforts on one piece of
/// ground, oldest first.
///
/// Effort mean heart rate is regressed on the day and on speed together (on
/// power for rides whose efforts carry it), so the day coefficient is the
/// change in heart rate at one load rather than a change in how fast the
/// efforts were ridden or run. Each point's `hr_at_reference_pace` is its
/// heart rate moved to the mean load by that fit. A section hands in one pooled
/// effort per activity and a route its counted attempts, so the two pages
/// draw one series by one rule, a section's laps pooled to one effort per
/// activity first. Efforts under 180 s are left out, and a
/// direction needs eight of what remains.
///
/// Buchheit, *Front Physiol* 5:73 (2014); Lamberts and Lambert, *J Strength
/// Cond Res* 23:1005 (2009).
pub(crate) fn efficiency_trend(
    subject_id: &str,
    sport_type: &str,
    subject_name: &str,
    efforts: &[Effort],
) -> Option<crate::FfiEfficiencyTrend> {
    struct Measured {
        date: f64,
        pace_secs_per_km: f64,
        avg_hr: f64,
        avg_power: Option<f64>,
    }
    let mut measured: Vec<Measured> = efforts
        .iter()
        .filter_map(|effort| {
            if effort.time_secs < MIN_EFFICIENCY_EFFORT_SECS || !effort.avg_hr.is_finite() {
                return None;
            }
            let distance_km = effort.distance_meters / 1000.0;
            if distance_km <= 0.0 {
                return None;
            }
            let pace_secs_per_km = effort.time_secs / distance_km;
            // Sanity check: pace should be reasonable (1 min/km to 30 min/km)
            if !(60.0..=1800.0).contains(&pace_secs_per_km) {
                return None;
            }
            Some(Measured {
                date: effort.date as f64,
                pace_secs_per_km,
                avg_hr: effort.avg_hr,
                avg_power: effort.avg_power.filter(|w| w.is_finite() && *w > 0.0),
            })
        })
        .collect();
    if measured.len() < MIN_EFFICIENCY_EFFORTS {
        return None;
    }
    measured.sort_by(|a, b| a.date.total_cmp(&b.date));

    // A ride matches on power over the efforts that carry it; every other
    // effort set, and a ride with too few power readings, matches on speed.
    let powered = measured.iter().filter(|m| m.avg_power.is_some()).count();
    let on_power = crate::sport::is_cycling(sport_type) && powered >= MIN_EFFICIENCY_EFFORTS;
    if on_power {
        measured.retain(|m| m.avg_power.is_some());
    }
    let load = |m: &Measured| -> f64 {
        if on_power {
            m.avg_power.unwrap_or_default()
        } else {
            1000.0 / m.pace_secs_per_km
        }
    };

    let first_date = measured[0].date;
    let count = measured.len();
    let time_range_days = (measured[count - 1].date - first_date) / 86400.0;
    let rows: Vec<(f64, f64, f64)> = measured
        .iter()
        .map(|m| ((m.date - first_date) / 86400.0, load(m), m.avg_hr))
        .collect();

    // Heart rate on day and load together; a series whose load never varies
    // is the day-only regression.
    let (change, load_coefficient) = match crate::stats::trend::adjusted_slope(&rows) {
        Some((change, coefficient)) => (Some(change), coefficient),
        None => {
            let day_only: Vec<(f64, f64)> = rows.iter().map(|(d, _, hr)| (*d, *hr)).collect();
            (crate::stats::trend::slope_change(&day_only), 0.0)
        }
    };

    let mean_load = rows.iter().map(|r| r.1).sum::<f64>() / count as f64;
    let mean_hr = rows.iter().map(|r| r.2).sum::<f64>() / count as f64;
    let points: Vec<crate::FfiEfficiencyPoint> = measured
        .iter()
        .zip(&rows)
        .map(|(m, (_, x, hr))| crate::FfiEfficiencyPoint {
            date: m.date,
            pace_secs_per_km: m.pace_secs_per_km,
            avg_hr: m.avg_hr,
            avg_power: m.avg_power,
            hr_at_reference_pace: hr - load_coefficient * (x - mean_load),
        })
        .collect();

    let efforts_needed = MIN_EFFICIENCY_DIRECTION_EFFORTS.saturating_sub(count) as u32;
    let hr_change_bpm = change.map_or(0.0, |c| c.size * time_range_days);
    let hr_change_interval_bpm = change.map_or(0.0, |c| {
        let margin = crate::stats::trend::t_critical_95(c.dof) * c.std_error * time_range_days;
        if margin.is_finite() { margin } else { 0.0 }
    });

    // A direction only when the interval excludes zero and the change over
    // the whole window is more than two per cent of the mean heart rate.
    let floor_per_day = if time_range_days > 0.0 {
        MIN_EFFICIENCY_CHANGE * mean_hr / time_range_days
    } else {
        f64::INFINITY
    };
    let verdict = match change {
        Some(change) if efforts_needed == 0 => {
            crate::stats::trend::classify_estimate(&change, floor_per_day)
        }
        _ => 0,
    };
    // A falling heart rate at the same load is drawn as the lower value.
    let direction = match verdict {
        -1 => crate::EfficiencyDirection::Improving,
        1 => crate::EfficiencyDirection::Worsening,
        _ => crate::EfficiencyDirection::Flat,
    };

    // The newest effort against the mean of the series it belongs to, on
    // heart rate at the reference load.
    let moved: Vec<f64> = points.iter().map(|p| p.hr_at_reference_pace).collect();
    let signal_delta = crate::stats::signal::mean(&moved).and_then(|mean| {
        crate::stats::signal::signal_delta(
            *moved.last().expect("points is not empty"),
            mean,
            &moved,
        )
    });

    Some(crate::FfiEfficiencyTrend {
        section_id: subject_id.to_string(),
        sport_type: sport_type.to_string(),
        section_name: subject_name.to_string(),
        points,
        direction,
        hr_change_bpm,
        hr_change_interval_bpm,
        reference_pace_secs_per_km: if on_power {
            None
        } else {
            Some(1000.0 / mean_load)
        },
        reference_power_watts: if on_power { Some(mean_load) } else { None },
        effort_count: count as u32,
        efforts_needed,
        signal_delta,
        comparison: None,
    })
}

/// One traversal of a section by one activity: an activity that lapped the
/// section holds several.
#[derive(Debug, Clone)]
pub(crate) struct Traversal {
    pub(crate) activity_id: String,
    pub(crate) effort: Effort,
}

/// Fewest activities the insight's comparison makes a claim from.
const EFFICIENCY_COMPARISON_MIN: usize = 8;

/// Activities in the comparison's recent block, from fifteen activities.
const EFFICIENCY_RECENT_BLOCK: usize = 5;

/// Most activities in the block the recent one is compared against.
const EFFICIENCY_BASELINE_BLOCK: usize = 10;

/// Most activities the comparison reads: the recent block and the block
/// before it at their full sizes.
const EFFICIENCY_COMPARISON_MAX: usize = EFFICIENCY_RECENT_BLOCK + EFFICIENCY_BASELINE_BLOCK;

/// Oldest effort, in days before the read, the comparison takes. The limit
/// only keeps a comparison from reaching back many years; the count of
/// activities decides the blocks.
const EFFICIENCY_COMPARISON_OLDEST_DAYS: i64 = 760;

/// How far past its 95 % margin the block difference must lie to be called.
const EFFICIENCY_COMPARISON_MARGINS: f64 = 1.25;

/// Days before the read the rule is evaluated again to decide whether a
/// claim is new.
pub(crate) const EFFICIENCY_NEW_CLAIM_DAYS: i64 = 28;

const DAY_SECS: i64 = 86_400;

/// The recent block and the earlier block for `activities` activities, or
/// `None` under eight. Fifteen or more compare the newest five against the
/// ten before; from eight to thirteen the recent block is `n - 5` held
/// between three and five, and fourteen compare four against ten.
pub(crate) fn efficiency_comparison_blocks(activities: usize) -> Option<(usize, usize)> {
    match activities {
        n if n < EFFICIENCY_COMPARISON_MIN => None,
        n if n >= EFFICIENCY_COMPARISON_MAX => {
            Some((EFFICIENCY_RECENT_BLOCK, EFFICIENCY_BASELINE_BLOCK))
        }
        n if n == EFFICIENCY_COMPARISON_MAX - 1 => {
            Some((EFFICIENCY_RECENT_BLOCK - 1, EFFICIENCY_BASELINE_BLOCK))
        }
        n => {
            // The earlier block keeps five, the recent one at least three.
            let recent = (n - 5).clamp(3, EFFICIENCY_RECENT_BLOCK);
            Some((recent, n - recent))
        }
    }
}

/// One activity's effort on the section: its laps of three minutes or more
/// pooled, heart rate and power weighted by time.
struct ActivityEffort {
    date: i64,
    pace_secs_per_km: f64,
    avg_hr: f64,
    avg_power: Option<f64>,
}

fn activity_efforts(traversals: &[Traversal], section_metres: f64) -> Vec<ActivityEffort> {
    let mut by_activity: std::collections::BTreeMap<&str, Vec<&Effort>> =
        std::collections::BTreeMap::new();
    for traversal in traversals {
        let effort = &traversal.effort;
        if effort.time_secs < MIN_EFFICIENCY_EFFORT_SECS
            || !effort.avg_hr.is_finite()
            || effort.avg_hr <= 0.0
        {
            continue;
        }
        by_activity
            .entry(&traversal.activity_id)
            .or_default()
            .push(effort);
    }
    by_activity
        .into_values()
        .filter_map(|laps| {
            let time: f64 = laps.iter().map(|e| e.time_secs).sum();
            let pace_secs_per_km = time / (laps.len() as f64 * section_metres / 1000.0);
            if !(60.0..=1800.0).contains(&pace_secs_per_km) {
                return None;
            }
            let avg_hr = laps.iter().map(|e| e.avg_hr * e.time_secs).sum::<f64>() / time;
            let powered = laps
                .iter()
                .map(|e| e.avg_power.filter(|w| w.is_finite() && *w > 0.0))
                .collect::<Option<Vec<f64>>>();
            let avg_power = powered.map(|watts| {
                watts
                    .iter()
                    .zip(&laps)
                    .map(|(w, e)| w * e.time_secs)
                    .sum::<f64>()
                    / time
            });
            Some(ActivityEffort {
                date: laps.iter().map(|e| e.date).min().unwrap_or_default(),
                pace_secs_per_km,
                avg_hr,
                avg_power,
            })
        })
        .collect()
}

/// A section's heart rate trend over its traversals, one effort per activity.
///
/// The laps of one activity share the day, the heat and the strap, so they are
/// pooled by [`activity_efforts`] before the fit: the floor, the degrees of
/// freedom and the effort count all count activities, as the insight's claim
/// does.
pub(crate) fn section_traversals_trend(
    section_id: &str,
    sport_type: &str,
    section_name: &str,
    section_metres: f64,
    traversals: &[Traversal],
) -> Option<crate::FfiEfficiencyTrend> {
    if section_metres <= 0.0 {
        return None;
    }
    let efforts: Vec<Effort> = activity_efforts(traversals, section_metres)
        .into_iter()
        .map(|e| Effort {
            time_secs: e.pace_secs_per_km * section_metres / 1000.0,
            avg_hr: e.avg_hr,
            distance_meters: section_metres,
            date: e.date,
            avg_power: e.avg_power,
        })
        .collect();
    efficiency_trend(section_id, sport_type, section_name, &efforts)
}

/// The comparison as read before `as_of`, an exclusive end.
struct Comparison {
    /// The compared efforts, oldest first, the recent block last.
    efforts: Vec<ActivityEffort>,
    recent: usize,
    on_power: bool,
    mean_load: f64,
    load_coefficient: f64,
    change: f64,
    margin: f64,
    direction: crate::EfficiencyDirection,
}

fn efficiency_comparison(
    sport_type: &str,
    section_metres: f64,
    traversals: &[Traversal],
    as_of: i64,
) -> Option<Comparison> {
    if section_metres <= 0.0 {
        return None;
    }
    let oldest = as_of - DAY_SECS - EFFICIENCY_COMPARISON_OLDEST_DAYS * DAY_SECS;
    let in_window: Vec<Traversal> = traversals
        .iter()
        .filter(|t| t.effort.date < as_of && t.effort.date >= oldest)
        .cloned()
        .collect();
    let mut efforts = activity_efforts(&in_window, section_metres);
    // A ride matches on power over the activities that carry it, as the
    // section's own trend does.
    let powered = efforts.iter().filter(|e| e.avg_power.is_some()).count();
    let on_power = crate::sport::is_cycling(sport_type) && powered >= MIN_EFFICIENCY_EFFORTS;
    if on_power {
        efforts.retain(|e| e.avg_power.is_some());
    }
    efforts.sort_by_key(|e| e.date);
    let skip = efforts.len().saturating_sub(EFFICIENCY_COMPARISON_MAX);
    efforts.drain(..skip);
    let (recent, baseline) = efficiency_comparison_blocks(efforts.len())?;
    efforts.drain(..efforts.len() - recent - baseline);

    let load = |e: &ActivityEffort| -> f64 {
        if on_power {
            e.avg_power.unwrap_or_default()
        } else {
            1000.0 / e.pace_secs_per_km
        }
    };
    let rows: Vec<(f64, f64, f64)> = efforts
        .iter()
        .enumerate()
        .map(|(i, e)| (if i < baseline { 0.0 } else { 1.0 }, load(e), e.avg_hr))
        .collect();
    // Heart rate on the block and the load together, so the load coefficient
    // is this section's own; a load that never varies leaves the difference
    // of the two blocks' means.
    let (change, load_coefficient) = match crate::stats::trend::adjusted_slope(&rows) {
        Some(fit) => fit,
        None => {
            let hr = |r: &(f64, f64, f64)| r.2;
            let older: Vec<f64> = rows[..baseline].iter().map(hr).collect();
            let newer: Vec<f64> = rows[baseline..].iter().map(hr).collect();
            (crate::stats::trend::mean_shift(&older, &newer)?, 0.0)
        }
    };
    let margin = crate::stats::trend::t_critical_95(change.dof) * change.std_error;
    let margin = if margin.is_finite() {
        margin
    } else {
        f64::INFINITY
    };
    let n = rows.len() as f64;
    let mean_load = rows.iter().map(|r| r.1).sum::<f64>() / n;
    let mean_hr = rows.iter().map(|r| r.2).sum::<f64>() / n;
    let called = change.size.is_finite()
        && change.size.abs() > EFFICIENCY_COMPARISON_MARGINS * margin
        && change.size.abs() > MIN_EFFICIENCY_CHANGE * mean_hr;
    // A falling heart rate at the same load is drawn as the lower value.
    let direction = match (called, change.size < 0.0) {
        (false, _) => crate::EfficiencyDirection::Flat,
        (true, true) => crate::EfficiencyDirection::Improving,
        (true, false) => crate::EfficiencyDirection::Worsening,
    };
    Some(Comparison {
        efforts,
        recent,
        on_power,
        mean_load,
        load_coefficient,
        change: change.size,
        margin,
        direction,
    })
}

/// The insight's heart rate claim for one section: its most recent
/// activities against the ones before them, as of the day starting at
/// `today_start`. `None` under eight activities.
///
/// One effort per activity, the newest fifteen at most and none over 760 days
/// old, split by [`efficiency_comparison_blocks`]. Heart rate is regressed on
/// a recent-or-earlier flag and on the load together, so the flag's
/// coefficient is the difference at one load. A direction is called only past
/// one and a quarter times its 95 % margin and past two per cent of the mean
/// heart rate; `hr_change_interval_bpm` is the plain margin. Pace reads the
/// section's length. A claim is new when an effort landed in the 28 days
/// before the read and the rule did not call the same direction then.
pub(crate) fn efficiency_claim(
    subject_id: &str,
    sport_type: &str,
    subject_name: &str,
    section_metres: f64,
    traversals: &[Traversal],
    today_start: i64,
) -> Option<crate::FfiEfficiencyTrend> {
    let as_of = today_start + DAY_SECS;
    let comparison = efficiency_comparison(sport_type, section_metres, traversals, as_of)?;
    let earlier = as_of - EFFICIENCY_NEW_CLAIM_DAYS * DAY_SECS;
    let landed = traversals
        .iter()
        .any(|t| t.effort.date >= earlier && t.effort.date < as_of);
    let held = efficiency_comparison(sport_type, section_metres, traversals, earlier)
        .is_some_and(|before| before.direction == comparison.direction);
    let is_new = comparison.direction != crate::EfficiencyDirection::Flat && landed && !held;
    Some(comparison_trend(
        subject_id,
        sport_type,
        subject_name,
        &comparison,
        is_new,
    ))
}

/// How strongly a claim's data back it: its change over its own 95 %
/// margin, the order the insight keeps its claims in. A perfect fit ranks
/// above any measured one.
pub(crate) fn efficiency_claim_evidence(trend: &crate::FfiEfficiencyTrend) -> f64 {
    if trend.hr_change_interval_bpm > 0.0 {
        trend.hr_change_bpm.abs() / trend.hr_change_interval_bpm
    } else {
        f64::INFINITY
    }
}

fn comparison_trend(
    subject_id: &str,
    sport_type: &str,
    subject_name: &str,
    comparison: &Comparison,
    is_new: bool,
) -> crate::FfiEfficiencyTrend {
    let load = |e: &ActivityEffort| -> f64 {
        if comparison.on_power {
            e.avg_power.unwrap_or_default()
        } else {
            1000.0 / e.pace_secs_per_km
        }
    };
    let points: Vec<crate::FfiEfficiencyPoint> = comparison
        .efforts
        .iter()
        .map(|e| crate::FfiEfficiencyPoint {
            date: e.date as f64,
            pace_secs_per_km: e.pace_secs_per_km,
            avg_hr: e.avg_hr,
            avg_power: e.avg_power,
            hr_at_reference_pace: e.avg_hr
                - comparison.load_coefficient * (load(e) - comparison.mean_load),
        })
        .collect();
    let baseline = points.len() - comparison.recent;
    let level = |points: &[crate::FfiEfficiencyPoint]| {
        crate::stats::signal::mean(
            &points
                .iter()
                .map(|p| p.hr_at_reference_pace)
                .collect::<Vec<_>>(),
        )
        .unwrap_or_default()
    };
    let moved: Vec<f64> = points.iter().map(|p| p.hr_at_reference_pace).collect();
    let signal_delta = crate::stats::signal::mean(&moved)
        .and_then(|mean| crate::stats::signal::signal_delta(*moved.last()?, mean, &moved));
    let comparison_record = crate::FfiEfficiencyComparison {
        recent_count: comparison.recent as u32,
        baseline_count: baseline as u32,
        recent_from: points[baseline].date,
        baseline_from: points[0].date,
        recent_hr_bpm: level(&points[baseline..]),
        baseline_hr_bpm: level(&points[..baseline]),
        is_new,
    };
    crate::FfiEfficiencyTrend {
        section_id: subject_id.to_string(),
        sport_type: sport_type.to_string(),
        section_name: subject_name.to_string(),
        effort_count: points.len() as u32,
        points,
        direction: comparison.direction,
        hr_change_bpm: comparison.change,
        hr_change_interval_bpm: if comparison.margin.is_finite() {
            comparison.margin
        } else {
            0.0
        },
        reference_pace_secs_per_km: if comparison.on_power {
            None
        } else {
            Some(1000.0 / comparison.mean_load)
        },
        reference_power_watts: comparison.on_power.then_some(comparison.mean_load),
        efforts_needed: 0,
        signal_delta,
        comparison: Some(comparison_record),
    }
}

pub(crate) mod pooled {

    /// The traversals an efficiency trend is drawn from, as a `WHERE` fragment
    /// to append after a condition on `sa`: included, timed, with heart rate,
    /// and a complete traversal of its section. The trend's read and the
    /// examples scan's gate both take this clause, so a section the gate passes
    /// is one the trend can judge.
    pub(crate) fn efficiency_effort_clause() -> String {
        let complete = crate::persistence::records::complete_traversal_clause("sa", "s");
        format!(
            " AND sa.excluded = 0
              AND sa.lap_time IS NOT NULL AND sa.avg_hr IS NOT NULL
              AND sa.lap_time > 0 AND sa.avg_hr > 0{complete}"
        )
    }

    /// The efficiency trend for one section, with its name and length handed
    /// in: the engine reads those off the in-memory catalogue and a pooled
    /// caller off the row, and neither belongs in this query. Only efforts
    /// dated at or after `since` are taken, `i64::MIN` for the whole record.
    pub(crate) fn section_efficiency_trend(
        conn: &Connection,
        section_id: &str,
        sport_type: &str,
        section_name: &str,
        section_distance_meters: f64,
        since: i64,
    ) -> Option<crate::FfiEfficiencyTrend> {
        section_efficiency_trend_between(
            conn,
            section_id,
            sport_type,
            section_name,
            section_distance_meters,
            since,
            i64::MAX,
        )
    }

    /// [`section_efficiency_trend`] over efforts dated from `since` to
    /// `until`, both inclusive.
    pub(crate) fn section_efficiency_trend_between(
        conn: &Connection,
        section_id: &str,
        sport_type: &str,
        section_name: &str,
        section_distance_meters: f64,
        since: i64,
        until: i64,
    ) -> Option<crate::FfiEfficiencyTrend> {
        if section_distance_meters <= 0.0 {
            return None;
        }
        let traversals = section_efficiency_traversals(conn, section_id, sport_type, since, until);
        super::section_traversals_trend(
            section_id,
            sport_type,
            section_name,
            section_distance_meters,
            &traversals,
        )
    }

    /// The insight's claim for one section, its recent activities against
    /// the ones before them as of the day starting at `today_start`: see
    /// [`super::efficiency_claim`].
    pub(crate) fn section_efficiency_claim(
        conn: &Connection,
        section_id: &str,
        sport_type: &str,
        section_name: &str,
        section_distance_meters: f64,
        today_start: i64,
    ) -> Option<crate::FfiEfficiencyTrend> {
        if section_distance_meters <= 0.0 {
            return None;
        }
        let traversals =
            section_efficiency_traversals(conn, section_id, sport_type, i64::MIN, i64::MAX);
        super::efficiency_claim(
            section_id,
            sport_type,
            section_name,
            section_distance_meters,
            &traversals,
            today_start,
        )
    }

    /// One sport's complete traversals of a section dated from `since` to
    /// `until`, oldest first, in the direction of the latest one.
    fn section_efficiency_traversals(
        conn: &Connection,
        section_id: &str,
        sport_type: &str,
        since: i64,
        until: i64,
    ) -> Vec<super::Traversal> {
        // Query section_activities joined with activity_metrics for date,
        // filtering to one sport's complete traversals with both lap_time and
        // avg_hr: a fragment's pace is its own ground's, not the section's,
        // and a ride's pace against a run's is not one series.
        let efforts = efficiency_effort_clause();
        let Ok(mut stmt) = conn
            .prepare(&format!(
                "SELECT sa.lap_time, sa.avg_hr, sa.distance_meters, am.date, sa.avg_power, sa.direction,
                        sa.activity_id
                 FROM section_activities sa
                 JOIN activity_metrics am ON sa.activity_id = am.activity_id
                 LEFT JOIN sections s ON s.id = sa.section_id
                 WHERE sa.section_id = ?1
                   AND am.sport_type = ?2
                   AND am.date >= ?3 AND am.date <= ?4{efforts}
                 ORDER BY am.date ASC"
            ))
            .map_err(|e| {
                log::warn!(
                    "[fitness] get_section_efficiency_trend: prepare failed for section {}: {}",
                    section_id,
                    e
                );
            })
        else {
            return Vec::new();
        };

        let rows: Vec<(super::Traversal, String)> = match stmt.query_map(
            rusqlite::params![section_id, sport_type, since, until],
            |row| {
                Ok((
                    super::Traversal {
                        activity_id: row.get(6)?,
                        effort: super::Effort {
                            time_secs: row.get(0)?,
                            avg_hr: row.get(1)?,
                            distance_meters: row.get(2)?,
                            date: row.get(3)?,
                            avg_power: row.get(4)?,
                        },
                    },
                    row.get(5)?,
                ))
            },
        ) {
            Ok(rows) => rows
                .filter_map(|r| match r {
                    Ok(row) => Some(row),
                    Err(e) => {
                        log::warn!("[fitness] get_section_efficiency_trend: skipping corrupt row for section {}: {}", section_id, e);
                        None
                    }
                })
                .collect(),
            Err(e) => {
                log::warn!("[fitness] get_section_efficiency_trend: query_map failed for section {}: {}", section_id, e);
                return Vec::new();
            }
        };

        // One direction of the ground is a different climb from the other, so
        // the trend reads the latest effort's direction, as the ranking does.
        let latest_direction = rows.last().map(|(_, direction)| direction.clone());
        rows.into_iter()
            .filter(|(_, direction)| Some(direction) == latest_direction.as_ref())
            .map(|(traversal, _)| traversal)
            .collect()
    }

    use std::collections::HashSet;

    /// How one traversal stands against the history of its section, direction
    /// and sport.
    #[derive(Debug, PartialEq)]
    pub(crate) struct EncounterStanding {
        pub is_pr: bool,
        pub rank: Option<u32>,
        pub best_time: Option<f64>,
    }

    /// The record decision for one traversal: `history` holds the laps of the
    /// section in this direction and sport as (activity id, time, estimated),
    /// the traversal's own among them.
    ///
    /// The laps that may stand for a record are timed on the ground when any
    /// is, else the estimated ones, the same tier every record surface applies.
    /// An estimated traversal stands only where that tier keeps estimates, and
    /// an incomplete one stands nowhere. This activity's own rows are not its
    /// rivals, so a lapped session cannot manufacture a record against its own
    /// laps, nor lose one.
    pub(crate) fn judge_encounter(
        activity_id: &str,
        lap_time: f64,
        complete: bool,
        estimated: bool,
        history: &[(&str, f64, bool)],
        outings: &crate::persistence::records::Outings,
    ) -> EncounterStanding {
        let standing = crate::persistence::records::standing_tier(history.to_vec(), |lap| lap.2);
        let rivals: Vec<f64> = standing
            .iter()
            .filter(|(id, _, _)| outings.key(id) != outings.key(activity_id))
            .map(|(_, time, _)| *time)
            .collect();
        let best_time = standing.iter().map(|lap| lap.1).min_by(f64::total_cmp);
        let eligible = complete && (!estimated || standing.iter().any(|lap| lap.2));
        let rank = if eligible {
            crate::persistence::records::podium_place(lap_time, &rivals)
        } else {
            None
        };
        let is_pr = eligible
            && crate::persistence::records::holds_section_record(
                lap_time,
                activity_id,
                standing.iter().map(|(id, time, _)| (*id, *time)),
                outings,
            );
        EncounterStanding {
            is_pr,
            rank,
            best_time,
        }
    }

    /// Every section this activity traversed, with the history each traversal
    /// is measured against.
    ///
    /// Two queries on committed rows and no memory tier, which is why the engine
    /// method is a one-line delegate to this. `names` is the named overlay, so an
    /// auto section the athlete named reads by that name rather than its row's.
    pub(crate) fn activity_section_encounters(
        conn: &Connection,
        activity_id: &str,
        names: &std::collections::BTreeMap<String, String>,
    ) -> Vec<crate::ffi_types::FfiSectionEncounter> {
        use crate::ffi_types::FfiSectionEncounter;

        let visible_filter = "s.disabled = 0 AND s.superseded_by IS NULL";
        // A record is only ever a complete traversal: not a `partial` overlap,
        // and covering enough of the section, the rule the section screen, the
        // ranking and the feed apply. A fragment stays an encounter, takes no
        // trophy, and is never anyone's rival.
        let complete = crate::persistence::records::complete_traversal_clause("sa", "s");
        let sport = crate::persistence::records::activity_sport_sql();
        let current_sport = crate::persistence::records::activity_sport_sql_for(
            "current_activity",
            "current_metrics",
        );

        // Get this activity's traversals with section metadata, a complete
        // traversal ahead of a fragment of the same pair.
        let query = format!(
            "SELECT sa.section_id, s.section_type, COALESCE(s.name, ''), sa.direction,
                    sa.distance_meters, COALESCE(sa.lap_time, 0.0), sa.lap_pace,
                    (1 = 1{complete}) AS complete, sa.start_index, sa.projected_m,
                    s.distance_meters
             FROM section_activities sa
             JOIN sections s ON s.id = sa.section_id
             WHERE sa.activity_id = ?1 AND sa.excluded = 0 AND {visible_filter}
             ORDER BY sa.section_id, sa.direction, complete DESC,
                      CASE WHEN sa.lap_time IS NULL OR sa.lap_time <= 0 THEN 1 ELSE 0 END,
                      CASE WHEN sa.projected_m >= {estimated_from} THEN 1 ELSE 0 END,
                      sa.lap_time ASC",
            estimated_from = crate::persistence::sections::lap_timing::ESTIMATED_FROM_PROJECTED_M
        );

        let mut stmt = match conn.prepare(&query) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };

        struct Traversal {
            section_id: String,
            section_type: String,
            section_name: String,
            direction: String,
            /// The pass's own GPS distance. Only the pace of the lap is read from
            /// it, and only for a partial pass.
            distance_meters: f64,
            /// The section's length, which every pace of a whole pass is over.
            section_m: f64,
            lap_time: f64,
            lap_pace: f64,
            complete: bool,
            start_index: u32,
            estimated: bool,
        }

        let passes: Vec<Traversal> = stmt
            .query_map(rusqlite::params![activity_id], |row| {
                let direction: String = row.get(3)?;
                let distance_meters: f64 = row.get(4)?;
                let lap_time: f64 = row.get(5)?;
                let stored: Option<f64> = row.get(6)?;
                let section_m: f64 = row.get(10)?;
                let lap_pace = crate::persistence::sections::lap_timing::stored_or_over(
                    stored,
                    &direction,
                    lap_time,
                    section_m,
                    distance_meters,
                );
                Ok(Traversal {
                    section_id: row.get(0)?,
                    section_type: row.get(1)?,
                    section_name: row.get(2)?,
                    direction,
                    distance_meters,
                    section_m,
                    lap_time,
                    lap_pace,
                    complete: row.get(7)?,
                    start_index: row.get::<_, i64>(8)?.max(0) as u32,
                    estimated: crate::persistence::sections::lap_timing::is_estimated(row.get(9)?),
                })
            })
            .ok()
            .map(|rows| {
                rows.filter_map(|r| r.ok())
                    .map(|mut pass: Traversal| {
                        if let Some(name) = names.get(&pass.section_id) {
                            pass.section_name = name.clone();
                        }
                        pass
                    })
                    .collect()
            })
            .unwrap_or_default();

        // A pair is placed where the track first enters it, whichever lap is
        // the best-timed one.
        let mut first_entry: std::collections::HashMap<(String, String), u32> =
            std::collections::HashMap::new();
        for pass in &passes {
            first_entry
                .entry((pass.section_id.clone(), pass.direction.clone()))
                .and_modify(|first| *first = (*first).min(pass.start_index))
                .or_insert(pass.start_index);
        }

        // Best-timed first, so the first pass of a pair represents it.
        let mut seen_pairs: HashSet<(String, String)> = HashSet::new();
        let complete_sections: HashSet<String> = passes
            .iter()
            .filter(|t| t.complete)
            .map(|t| t.section_id.clone())
            .collect();
        let mut traversals: Vec<Traversal> = passes
            .into_iter()
            .filter(|t| t.complete || !complete_sections.contains(t.section_id.as_str()))
            .filter(|t| seen_pairs.insert((t.section_id.clone(), t.direction.clone())))
            .map(|mut t| {
                if let Some(first) = first_entry.get(&(t.section_id.clone(), t.direction.clone())) {
                    t.start_index = *first;
                }
                t
            })
            .collect();
        traversals.sort_by(|a, b| {
            (a.start_index, &a.section_id, &a.direction).cmp(&(
                b.start_index,
                &b.section_id,
                &b.direction,
            ))
        });

        let mut encounters = Vec::new();
        let now = crate::clock::Clock::now().now_wall_seconds;
        let sport_name = crate::persistence::activities::pooled::activity_sport(conn, activity_id)
            .unwrap_or_default();

        for trav in &traversals {
            // History for this (section, direction), in this activity's sport: a
            // run's progress over shared ground is its own, not the rides'.
            let history_query = format!(
                "SELECT sa.lap_time, sa.activity_id, COALESCE(a.start_date, 0) as act_date,
                        sa.projected_m
                 FROM section_activities sa
                 JOIN activities a ON a.id = sa.activity_id
                 LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
                 LEFT JOIN sections s ON s.id = sa.section_id
                 WHERE sa.section_id = ?1 AND sa.direction = ?2
                   AND {sport} = (
                       SELECT {current_sport}
                       FROM activities current_activity
                       LEFT JOIN activity_metrics current_metrics
                         ON current_metrics.activity_id = current_activity.id
                       WHERE current_activity.id = ?3)
                   AND sa.excluded = 0 AND sa.lap_time IS NOT NULL AND sa.lap_time > 0{complete}
                 ORDER BY act_date ASC"
            );

            let mut history_times: Vec<f64> = Vec::new();
            let mut history_ids: Vec<String> = Vec::new();
            let mut history_dates: Vec<f64> = Vec::new();
            let mut history_estimated: Vec<bool> = Vec::new();

            if trav.direction != "partial" {
                let mut hist_stmt = match conn.prepare(&history_query) {
                    Ok(s) => s,
                    Err(_) => continue,
                };
                if let Ok(rows) = hist_stmt.query_map(
                    rusqlite::params![trav.section_id, trav.direction, activity_id],
                    |row| {
                        Ok((
                            row.get::<_, f64>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, i64>(2)? as f64,
                            crate::persistence::sections::lap_timing::is_estimated(row.get(3)?),
                        ))
                    },
                ) {
                    for (time, id, date, estimated) in rows.flatten() {
                        history_times.push(time);
                        history_ids.push(id);
                        history_dates.push(date);
                        history_estimated.push(estimated);
                    }
                }
            }
            debug_assert_eq!(history_times.len(), history_ids.len());

            let laps: Vec<(&str, f64, bool)> = history_ids
                .iter()
                .map(String::as_str)
                .zip(history_times.iter().copied())
                .zip(history_estimated.iter().copied())
                .map(|((id, time), estimated)| (id, time, estimated))
                .collect();
            let EncounterStanding {
                is_pr,
                rank,
                best_time,
            } = judge_encounter(
                activity_id,
                trav.lap_time,
                trav.complete,
                trav.estimated,
                &laps,
                &crate::persistence::ride_identity::outings_among(
                    conn,
                    laps.iter().map(|(id, _, _)| *id).chain([activity_id]),
                ),
            );

            let own_start = history_ids
                .iter()
                .position(|id| id == activity_id)
                .map_or(f64::NAN, |at| history_dates[at]);
            let is_recent_pr = crate::persistence::records::is_recent_when_record(
                is_pr,
                own_start,
                now,
                crate::persistence::records::RECENT_RECORD_WINDOW_DAYS,
            );

            let (lap_pace_metric_text, lap_pace_imperial_text) =
                crate::units::sport_pace_text(trav.lap_pace, &sport_name).unzip();
            // Every pace on the row is the same rule as the lap's stored pace: the
            // section's length over the time, so one lap shows one pace.
            let pace_of = |time: f64| {
                crate::persistence::sections::lap_timing::pace_over(
                    &trav.direction,
                    time,
                    trav.section_m,
                    trav.distance_meters,
                )
            };
            let (best_pace_metric_text, best_pace_imperial_text) = best_time
                .and_then(|best| crate::units::sport_pace_text(pace_of(best), &sport_name))
                .unzip();
            let (history_pace_metric_texts, history_pace_imperial_texts): (Vec<_>, Vec<_>) =
                if crate::sport::reads_as_pace(&sport_name) {
                    let is_swim = crate::sport::is_swimming(&sport_name);
                    history_times
                        .iter()
                        .map(|time| {
                            let speed = pace_of(*time);
                            (
                                crate::units::format_sport_pace(speed, is_swim, true),
                                crate::units::format_sport_pace(speed, is_swim, false),
                            )
                        })
                        .unzip()
                } else {
                    (Vec::new(), Vec::new())
                };
            encounters.push(FfiSectionEncounter {
                section_id: trav.section_id.clone(),
                section_type: trav.section_type.clone(),
                section_name: trav.section_name.clone(),
                direction: trav.direction.clone(),
                distance_meters: trav.distance_meters,
                start_index: trav.start_index,
                lap_time: trav.lap_time,
                lap_pace: trav.lap_pace,
                lap_pace_metric_text,
                lap_pace_imperial_text,
                is_pr,
                is_recent_pr,
                is_complete: trav.complete,
                rank,
                best_time,
                best_pace_metric_text,
                best_pace_imperial_text,
                visit_count: history_times.len() as u32,
                history_times,
                history_pace_metric_texts,
                history_pace_imperial_texts,
                history_activity_ids: history_ids,
                history_dates,
            });
        }

        encounters
    }

    use super::{day_offset, epoch_seconds, trend_days, utc_day};
    use chrono::{DateTime, Datelike};
    use rusqlite::{Connection, Result as SqlResult, params};

    /// The most buckets a window the caller names may answer.
    pub(crate) const TOTALS_MAX_BUCKETS: i64 = 1_000;

    /// The most buckets an all-time answer may hold, from the library's first
    /// activity to today. 10,000 weeks is about 192 years.
    pub(crate) const TOTALS_ALL_TIME_MAX_BUCKETS: i64 = 10_000;

    /// The date of the library's first activity, or none for an empty library.
    fn first_activity_ts(conn: &Connection) -> Result<Option<i64>, String> {
        conn.query_row("SELECT MIN(date) FROM activity_metrics", [], |row| {
            row.get::<_, Option<i64>>(0)
        })
        .map_err(|e| e.to_string())
    }

    /// The first day of the bucket holding `day`: Monday for a week, the 1st
    /// for a month, 1 January for a year.
    fn bucket_start(
        day: chrono::NaiveDate,
        bucket: crate::remote::protocol::FfiTotalsBucket,
    ) -> chrono::NaiveDate {
        use crate::remote::protocol::FfiTotalsBucket::{Month, Week, Year};
        match bucket {
            Week => day - chrono::Duration::days(i64::from(day.weekday().num_days_from_monday())),
            Month => day.with_day(1).unwrap_or(day),
            Year => day.with_day(1).and_then(|d| d.with_month(1)).unwrap_or(day),
        }
    }

    /// The first day of the bucket after the one starting at `start`.
    fn next_bucket(
        start: chrono::NaiveDate,
        bucket: crate::remote::protocol::FfiTotalsBucket,
    ) -> chrono::NaiveDate {
        use crate::remote::protocol::FfiTotalsBucket::{Month, Week, Year};
        match bucket {
            Week => start + chrono::Duration::days(7),
            Month => start
                .checked_add_months(chrono::Months::new(1))
                .unwrap_or(chrono::NaiveDate::MAX),
            Year => start
                .checked_add_months(chrono::Months::new(12))
                .unwrap_or(chrono::NaiveDate::MAX),
        }
    }

    fn add_figures(
        figures: &mut crate::remote::protocol::FfiTotalsFigures,
        row: &(f64, f64, f64, Option<f64>),
    ) {
        figures.count += 1;
        figures.moving_seconds += row.0;
        figures.metres += row.1;
        figures.climb_metres += row.2;
        match row.3 {
            Some(load) => figures.load += load,
            None => figures.loadless_count += 1,
        }
    }

    /// Count, moving time, distance, climb and load per bucket and sport
    /// family over `start_ts..=end_ts`, stamps in the wall-clock-as-UTC
    /// timebase `activity_metrics.date` holds, with each calendar year's
    /// running total from 1 January of the first year the window touches, so
    /// the first year's line carries what came before the window opened
    /// rather than starting at zero. `families` empty
    /// counts every family. Every bucket from the one holding the first day to
    /// the one holding the last is answered, a bucket with nothing included,
    /// and a bucket that ends after `today` is `partial`. A `start_ts` of none
    /// is all time: the window opens at the library's first activity, and an
    /// empty library answers no buckets. A window the caller names that would
    /// answer more than `TOTALS_MAX_BUCKETS` buckets is an error, and so is an
    /// all-time answer past `TOTALS_ALL_TIME_MAX_BUCKETS`.
    pub(crate) fn totals_series(
        conn: &Connection,
        start_ts: Option<i64>,
        end_ts: i64,
        bucket: crate::remote::protocol::FfiTotalsBucket,
        families: &[crate::FfiSportFamily],
        today: chrono::NaiveDate,
    ) -> Result<crate::remote::protocol::FfiLinkTotals, String> {
        use crate::remote::protocol::{
            FfiLinkTotals, FfiTotalsBucketRow, FfiTotalsCell, FfiTotalsFigures,
            FfiTotalsRunningDay, FfiTotalsYear,
        };
        use std::collections::BTreeMap;

        let day_of = |ts: i64| {
            DateTime::from_timestamp(ts, 0)
                .map(|t| t.date_naive())
                .ok_or_else(|| "the window holds a time that is not a date".to_string())
        };
        let first_day = match start_ts {
            Some(start) => Some(day_of(start)?),
            None => first_activity_ts(conn)?.map(day_of).transpose()?,
        };
        let mut starts = Vec::new();
        if let Some(first_day) = first_day {
            let cap = if start_ts.is_some() {
                TOTALS_MAX_BUCKETS
            } else {
                TOTALS_ALL_TIME_MAX_BUCKETS
            };
            let last = bucket_start(day_of(end_ts)?, bucket);
            let mut at = bucket_start(first_day, bucket);
            while at <= last {
                if starts.len() as i64 >= cap {
                    return Err(format!("the window holds more than {cap} buckets"));
                }
                starts.push(at);
                at = next_bucket(at, bucket);
            }
        }

        let lower_ts = start_ts.unwrap_or(i64::MIN);
        let read_from_ts = match first_day.filter(|_| start_ts.is_some()) {
            Some(day) => chrono::NaiveDate::from_ymd_opt(day.year(), 1, 1)
                .and_then(|jan_first| jan_first.and_hms_opt(0, 0, 0))
                .map_or(lower_ts, |at| at.and_utc().timestamp().min(lower_ts)),
            None => lower_ts,
        };
        let mut stmt = conn
            .prepare_cached(
                "SELECT date, sport_type, moving_time, distance, elevation_gain, training_load
                 FROM activity_metrics WHERE date BETWEEN ?1 AND ?2 ORDER BY date",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![read_from_ts, end_ts], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    (
                        row.get::<_, Option<f64>>(2)?.unwrap_or(0.0),
                        row.get::<_, Option<f64>>(3)?.unwrap_or(0.0),
                        row.get::<_, Option<f64>>(4)?.unwrap_or(0.0),
                        row.get::<_, Option<f64>>(5)?,
                    ),
                ))
            })
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;

        let mut cells: BTreeMap<(chrono::NaiveDate, usize), FfiTotalsFigures> = BTreeMap::new();
        let mut running: BTreeMap<i32, BTreeMap<u32, FfiTotalsFigures>> = BTreeMap::new();
        for (date, sport, figures) in &rows {
            let family = crate::FfiSportFamily::of(sport);
            if !families.is_empty() && !families.contains(&family) {
                continue;
            }
            let day = day_of(*date)?;
            let slot = crate::FfiSportFamily::ALL
                .iter()
                .position(|f| *f == family)
                .unwrap_or(0);
            if *date >= lower_ts {
                add_figures(
                    cells.entry((bucket_start(day, bucket), slot)).or_default(),
                    figures,
                );
            }
            add_figures(
                running
                    .entry(day.year())
                    .or_default()
                    .entry(day.ordinal())
                    .or_default(),
                figures,
            );
        }

        let buckets = starts
            .iter()
            .map(|start| {
                let mut total = FfiTotalsFigures::default();
                let cells = crate::FfiSportFamily::ALL
                    .iter()
                    .enumerate()
                    .filter_map(|(slot, family)| {
                        let figures = *cells.get(&(*start, slot))?;
                        total.count += figures.count;
                        total.moving_seconds += figures.moving_seconds;
                        total.metres += figures.metres;
                        total.climb_metres += figures.climb_metres;
                        total.load += figures.load;
                        total.loadless_count += figures.loadless_count;
                        Some(FfiTotalsCell {
                            family: *family,
                            figures,
                        })
                    })
                    .collect();
                FfiTotalsBucketRow {
                    start_day: start.format("%Y-%m-%d").to_string(),
                    partial: next_bucket(*start, bucket) > today,
                    cells,
                    total,
                }
            })
            .collect();

        let cumulative = running
            .into_iter()
            .map(|(year, days)| {
                let mut sum = FfiTotalsFigures::default();
                let days = days
                    .into_iter()
                    .map(|(day_of_year, figures)| {
                        sum.count += figures.count;
                        sum.moving_seconds += figures.moving_seconds;
                        sum.metres += figures.metres;
                        sum.climb_metres += figures.climb_metres;
                        sum.load += figures.load;
                        sum.loadless_count += figures.loadless_count;
                        FfiTotalsRunningDay {
                            day_of_year,
                            figures: sum,
                        }
                    })
                    .collect();
                FfiTotalsYear { year, days }
            })
            .collect();

        Ok(FfiLinkTotals {
            buckets,
            cumulative,
            coverage: crate::persistence::activities::pooled::period_coverage(
                conn, lower_ts, end_ts,
            ),
        })
    }

    /// Route highlights for `activity_ids`, read from committed rows. Only the
    /// groups holding a requested activity are loaded in full, and only their
    /// members' efforts, so the cost is the requested route rather than the
    /// library.
    pub fn route_highlights(
        conn: &Connection,
        activity_ids: &[String],
    ) -> Vec<crate::FfiActivityRouteHighlight> {
        route_highlights_counted(conn, activity_ids)
            .into_iter()
            .map(|(highlight, _)| highlight)
            .collect()
    }

    /// [`route_highlights`] with the attempts each one's bucket counts.
    pub fn route_highlights_counted(
        conn: &Connection,
        activity_ids: &[String],
    ) -> Vec<(crate::FfiActivityRouteHighlight, u32)> {
        use super::highlights::GroupView;
        use std::collections::{HashMap, HashSet};

        if activity_ids.is_empty() {
            log::debug!("route_highlights: groups=0 members=0 prs=0 trends=0");
            return Vec::new();
        }
        let requested: HashSet<&str> = activity_ids.iter().map(|s| s.as_str()).collect();

        let groups: Vec<(String, Vec<String>)> =
            group_membership_of(conn, &routes_matching(conn, activity_ids))
                .into_iter()
                .filter(|(_, members)| members.iter().any(|m| requested.contains(m.as_str())))
                .collect();
        if groups.is_empty() {
            log::debug!("route_highlights: groups=0 members=0 prs=0 trends=0");
            return Vec::new();
        }

        let views: Vec<GroupView<'_>> = groups
            .iter()
            .map(|(id, members)| GroupView {
                group_id: id.as_str(),
                activity_ids: members,
            })
            .collect();

        let group_ids: Vec<&str> = groups.iter().map(|(id, _)| id.as_str()).collect();
        let loaded = match_directions(conn, &group_ids);
        let mut directions: HashMap<&str, HashMap<&str, tracematch::Direction>> = HashMap::new();
        for (gid, members) in &groups {
            if let Some(by_activity) = loaded.get(gid.as_str()) {
                directions.insert(
                    gid.as_str(),
                    members
                        .iter()
                        .filter_map(|m| by_activity.get(m.as_str()).map(|dir| (m.as_str(), *dir)))
                        .collect(),
                );
            }
        }

        let member_ids: Vec<&str> = {
            let mut seen: HashSet<&str> = HashSet::new();
            groups
                .iter()
                .flat_map(|(_, members)| members.iter())
                .filter(|m| seen.insert(m.as_str()))
                .map(|m| m.as_str())
                .collect()
        };
        let efforts = member_efforts(conn, &member_ids);

        super::highlights::route_highlights(
            &views,
            &directions,
            &super::highlights::excluded_members(conn),
            &super::highlights::route_names(conn),
            |id| efforts.get(id).cloned(),
            activity_ids,
            &super::highlights::HighlightJudging {
                now: crate::clock::Clock::now().now_wall_seconds,
                trend_deadband: crate::notifications::preferences::Significance::on(conn)
                    .faster_deadband(),
                outings: &crate::persistence::ride_identity::outings_among(
                    conn,
                    member_ids.iter().copied(),
                ),
            },
        )
    }

    /// What `activity_id` was judged against on the route `route_id`, read
    /// from committed rows: the same bucket its route highlight is drawn from.
    pub fn route_comparison(
        conn: &Connection,
        activity_id: &str,
        route_id: &str,
    ) -> Option<super::highlights::RouteComparison> {
        use std::collections::HashMap;

        let (group_id, members) = group_membership_of(conn, &[route_id.to_string()])
            .into_iter()
            .next()?;
        let loaded = match_directions(conn, &[group_id.as_str()]);
        let directions: HashMap<&str, tracematch::Direction> = loaded
            .get(&group_id)
            .map(|by_activity| {
                by_activity
                    .iter()
                    .map(|(id, direction)| (id.as_str(), *direction))
                    .collect()
            })
            .unwrap_or_default();
        let excluded = super::highlights::excluded_members(conn);
        let member_ids: Vec<&str> = members.iter().map(String::as_str).collect();
        let efforts = member_efforts(conn, &member_ids);
        super::highlights::route_comparison(
            &super::highlights::GroupView {
                group_id: &group_id,
                activity_ids: &members,
            },
            Some(&directions),
            excluded.get(&group_id),
            activity_id,
            &|id| efforts.get(id).cloned(),
            &crate::persistence::ride_identity::outings_among(conn, member_ids.iter().copied()),
        )
    }

    /// The route buckets the insights panel names, read for the groups with an
    /// attempt inside the larger of the two windows.
    ///
    /// A record needs an attempt inside its window and a trend needs the
    /// newest attempt inside the active one, so a route with neither holds
    /// nothing to say and is never loaded. That keeps the read to the recent
    /// routes rather than the library.
    pub fn route_insights(
        conn: &Connection,
        p: &crate::FfiInsightsParams,
    ) -> Vec<crate::FfiRouteInsight> {
        use super::highlights::{GroupView, RouteInsightWindow};
        use std::collections::{HashMap, HashSet};

        let now = p.current_end as i64;
        let recent_since = now - i64::from(p.recent_pr_window_days) * SECONDS_PER_DAY;
        let active_since = now - i64::from(p.active_window_days) * SECONDS_PER_DAY;
        let since = recent_since.min(active_since);

        let route_ids = recently_attempted_routes(conn, since);
        if route_ids.is_empty() {
            return Vec::new();
        }
        let groups = group_membership_of(conn, &route_ids);
        let (loaded, excluded) = route_matches(conn, &route_ids);
        let views: Vec<GroupView<'_>> = groups
            .iter()
            .map(|(id, members)| GroupView {
                group_id: id.as_str(),
                activity_ids: members,
            })
            .collect();
        let mut directions: HashMap<&str, HashMap<&str, tracematch::Direction>> = HashMap::new();
        for (gid, members) in &groups {
            if let Some(by_activity) = loaded.get(gid.as_str()) {
                directions.insert(
                    gid.as_str(),
                    members
                        .iter()
                        .filter_map(|m| by_activity.get(m.as_str()).map(|dir| (m.as_str(), *dir)))
                        .collect(),
                );
            }
        }
        let member_ids: Vec<&str> = {
            let mut seen: HashSet<&str> = HashSet::new();
            groups
                .iter()
                .flat_map(|(_, members)| members.iter())
                .filter(|m| seen.insert(m.as_str()))
                .map(|m| m.as_str())
                .collect()
        };
        let efforts = member_efforts(conn, &member_ids);

        let mut rows = super::highlights::route_insights(
            &views,
            &directions,
            &excluded,
            &HashMap::new(),
            |id| efforts.get(id).cloned(),
            &RouteInsightWindow {
                now,
                recent_window_days: p.recent_pr_window_days,
                active_window_days: p.active_window_days,
                history_limit: p.history_limit,
                trend_deadband: crate::notifications::preferences::Significance::on(conn)
                    .faster_deadband(),
            },
            &crate::persistence::ride_identity::outings_among(conn, member_ids.iter().copied()),
        );
        let named: Vec<&str> = rows.iter().map(|r| r.route_id.as_str()).collect();
        let names = crate::persistence::routes::pooled::route_names_for(conn, &named);
        for row in &mut rows {
            row.route_name = names.get(&row.route_id).cloned().unwrap_or_default();
        }
        rows
    }

    /// The groups holding a member whose attempt is on or after `since`.
    fn recently_attempted_routes(conn: &Connection, since: i64) -> Vec<String> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT DISTINCT am.route_id
             FROM activity_metrics m
             CROSS JOIN activity_matches am ON am.activity_id = m.activity_id
             WHERE m.date >= ?1 AND am.excluded = 0",
        ) else {
            log::warn!("[highlights] recent routes prepare failed");
            return Vec::new();
        };
        let Ok(rows) = stmt.query_map(params![since], |row| row.get::<_, String>(0)) else {
            log::warn!("[highlights] recent routes query failed");
            return Vec::new();
        };
        rows.flatten().collect()
    }

    /// The routes holding a match row for any of `activity_ids`, found through
    /// the activity index so the read does not walk every route group. The
    /// group's own member list is checked by the caller, so a row a regroup has
    /// not rewritten names no group the activity left.
    fn routes_matching(conn: &Connection, activity_ids: &[String]) -> Vec<String> {
        let mut routes: Vec<String> = Vec::new();
        for chunk in activity_ids.chunks(500) {
            let marks = crate::persistence::sql::question_marks(chunk.len());
            let read = conn
                .prepare(&format!(
                    "SELECT DISTINCT route_id FROM activity_matches WHERE activity_id IN ({marks})"
                ))
                .and_then(|mut stmt| {
                    stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |row| row.get(0))?
                        .collect::<rusqlite::Result<Vec<String>>>()
                });
            match read {
                Ok(found) => routes.extend(found),
                Err(e) => log::warn!("[highlights] match rows: {e:?}"),
            }
        }
        routes.sort();
        routes.dedup();
        routes
    }

    /// `group_membership` for `ids` alone.
    fn group_membership_of(conn: &Connection, ids: &[String]) -> Vec<(String, Vec<String>)> {
        let mut out = Vec::new();
        for chunk in ids.chunks(500) {
            let marks = crate::persistence::sql::question_marks(chunk.len());
            let Ok(mut stmt) = conn.prepare(&format!(
                "SELECT id, activity_ids, activity_ids_blob FROM route_groups WHERE id IN ({marks})"
            )) else {
                log::warn!("[highlights] groups prepare failed");
                continue;
            };
            let rows = stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                let id: String = row.get(0)?;
                let members = crate::persistence::routes::decode_activity_ids(row, &id, 1, 2)?;
                Ok((id, members))
            });
            match rows {
                Ok(rows) => out.extend(rows.flatten()),
                Err(e) => log::warn!("[highlights] groups: {e:?}"),
            }
        }
        out
    }

    /// Which way round each activity ran each of `ids`, and its exclusions,
    /// from one read.
    #[allow(clippy::type_complexity)]
    fn route_matches(
        conn: &Connection,
        ids: &[String],
    ) -> (
        std::collections::HashMap<String, std::collections::HashMap<String, tracematch::Direction>>,
        std::collections::HashMap<String, std::collections::HashSet<String>>,
    ) {
        use std::collections::{HashMap, HashSet};

        let mut directions: HashMap<String, HashMap<String, tracematch::Direction>> =
            HashMap::new();
        let mut excluded_members: HashMap<String, HashSet<String>> = HashMap::new();
        for chunk in ids.chunks(500) {
            let marks = crate::persistence::sql::question_marks(chunk.len());
            let Ok(mut stmt) = conn.prepare(&format!(
                "SELECT route_id, activity_id, direction, excluded FROM activity_matches
                 WHERE route_id IN ({marks})"
            )) else {
                log::warn!("[highlights] matches prepare failed");
                continue;
            };
            let Ok(rows) = stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, bool>(3)?,
                ))
            }) else {
                log::warn!("[highlights] matches query failed");
                continue;
            };
            for (route_id, activity_id, direction, excluded) in rows.flatten() {
                if excluded {
                    excluded_members
                        .entry(route_id.clone())
                        .or_default()
                        .insert(activity_id.clone());
                }
                if excluded {
                    continue;
                }
                if let Ok(parsed) = direction.parse::<tracematch::Direction>() {
                    directions
                        .entry(route_id)
                        .or_default()
                        .insert(activity_id, parsed);
                }
            }
        }
        (directions, excluded_members)
    }

    /// Which way round each activity ran its group's route.
    ///
    /// A row whose direction will not parse is skipped, which is what
    /// `load_activity_matches` does with it, and the computation then treats
    /// the activity as forward like it treats one with no row at all.
    fn match_directions(
        conn: &Connection,
        group_ids: &[&str],
    ) -> std::collections::HashMap<String, std::collections::HashMap<String, tracematch::Direction>>
    {
        use std::collections::HashMap;

        let mut out: HashMap<String, HashMap<String, tracematch::Direction>> = HashMap::new();
        if group_ids.is_empty() {
            return out;
        }
        let placeholders = crate::persistence::sql::question_marks(group_ids.len());
        let sql = format!(
            "SELECT route_id, activity_id, direction FROM activity_matches WHERE excluded = 0 AND route_id IN ({placeholders})"
        );
        let mut stmt = match conn.prepare(&sql) {
            Ok(stmt) => stmt,
            Err(e) => {
                log::warn!("[highlights] matches: {e:?}");
                return out;
            }
        };
        let params: Vec<&dyn rusqlite::types::ToSql> = group_ids
            .iter()
            .map(|id| id as &dyn rusqlite::types::ToSql)
            .collect();
        let rows = stmt.query_map(params.as_slice(), |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        });
        let Ok(rows) = rows else {
            log::warn!("[highlights] matches query failed");
            return out;
        };
        for (route_id, activity_id, direction) in rows.flatten() {
            let Ok(parsed) = direction.parse::<tracematch::Direction>() else {
                continue;
            };
            out.entry(route_id).or_default().insert(activity_id, parsed);
        }
        out
    }

    /// The distance, time and date each member rode, for the speed and record
    /// arithmetic.
    fn member_efforts(
        conn: &Connection,
        activity_ids: &[&str],
    ) -> std::collections::HashMap<String, super::highlights::Effort> {
        use super::highlights::Effort;
        use std::collections::HashMap;

        let mut out: HashMap<String, Effort> = HashMap::new();
        // SQLite's default parameter limit is 999; stay well under it.
        const CHUNK: usize = 500;
        for chunk in activity_ids.chunks(CHUNK) {
            let placeholders = crate::persistence::sql::question_marks(chunk.len());
            let sql = format!(
                "SELECT activity_id, distance, moving_time, date, sport_type FROM activity_metrics
                 WHERE activity_id IN ({placeholders})"
            );
            let mut stmt = match conn.prepare(&sql) {
                Ok(stmt) => stmt,
                Err(e) => {
                    log::warn!("[highlights] efforts: {e:?}");
                    return out;
                }
            };
            let params: Vec<&dyn rusqlite::types::ToSql> = chunk
                .iter()
                .map(|id| id as &dyn rusqlite::types::ToSql)
                .collect();
            let rows = stmt.query_map(params.as_slice(), |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    Effort {
                        distance: row.get(1)?,
                        moving_time: row.get(2)?,
                        date: row.get(3)?,
                        sport_type: row.get(4)?,
                    },
                ))
            });
            match rows {
                Ok(rows) => out.extend(rows.flatten()),
                Err(e) => log::warn!("[highlights] efforts: {e:?}"),
            }
        }
        out
    }

    /// How far back the FTP comparison reaches. A daily series moves by a watt
    /// or two a week, so yesterday is noise and a month is a change the
    /// athlete would recognise.
    const FTP_LOOKBACK_DAYS: i64 = 30;

    /// How far back the pace trend will reach for something to compare against.
    ///
    /// The same shape as `FTP_LOOKBACK_DAYS` and the same reason: without it
    /// the card compares the newest snapshot with whichever of the last twenty
    /// differs, at any age, and calls that a move. Wider than the FTP one
    /// because a pace snapshot is written when the sync runs or the screen is
    /// opened rather than daily, so thirty days can hold very few.
    pub(super) const PACE_LOOKBACK_DAYS: i64 = 90;

    /// Seconds in a day. `pace_history` is keyed by a unix timestamp rather
    /// than the `YYYY-MM-DD` the wellness tables use, so the lookback is
    /// arithmetic rather than a date shift.
    const SECONDS_PER_DAY: i64 = 86_400;

    /// The window the sync writes, and so the only one the trend compares.
    ///
    /// The pace curve screen writes whatever range it is showing. Those rows
    /// are kept, because they are a real reading of a real range, and they are
    /// not compared with these.
    pub(crate) const SYNC_PACE_WINDOW_DAYS: i64 = 42;

    /// The smallest change in critical speed, in metres per second, that is a
    /// move: about a second off the kilometre. Under it the figure reads flat.
    pub(crate) const PACE_STEP_MPS: f64 = 0.02;

    /// Aggregated stats for a date range: count, total duration, distance, TSS.
    /// Zero on a failed read as well as on a quiet window.
    pub fn period_stats(conn: &Connection, start_ts: i64, end_ts: i64) -> crate::FfiPeriodStats {
        try_period_stats(conn, start_ts, end_ts).unwrap_or(crate::FfiPeriodStats {
            count: 0,
            total_duration: 0.0,
            total_distance: 0.0,
            total_tss: 0.0,
            loadless_count: 0,
        })
    }

    /// The totals of `[start_ts, end_ts)`, for windows that tile a span.
    ///
    /// `activity_metrics.date` is whole seconds and one window's end is the
    /// next one's start, so `period_stats`, inclusive at both ends, would count
    /// an activity at exactly that second in both.
    pub fn window_stats(conn: &Connection, start_ts: i64, end_ts: i64) -> crate::FfiPeriodStats {
        period_stats(conn, start_ts, end_ts - 1)
    }

    /// A date range's totals, or the error the read failed with.
    pub(crate) fn try_period_stats(
        conn: &Connection,
        start_ts: i64,
        end_ts: i64,
    ) -> SqlResult<crate::FfiPeriodStats> {
        conn.query_row(
            "SELECT COUNT(*), COALESCE(SUM(moving_time), 0), COALESCE(SUM(distance), 0),
                    COALESCE(SUM(training_load), 0),
                    COALESCE(SUM(training_load IS NULL), 0)
             FROM activity_metrics WHERE date BETWEEN ?1 AND ?2",
            params![start_ts, end_ts],
            |row| {
                Ok(crate::FfiPeriodStats {
                    count: row.get::<_, i64>(0)? as u32,
                    total_duration: row.get(1)?,
                    total_distance: row.get(2)?,
                    total_tss: row.get(3)?,
                    loadless_count: row.get::<_, i64>(4)? as u32,
                })
            },
        )
    }

    /// Recorded activity load per local calendar day over an inclusive window
    /// of wall-clock timestamps, oldest first. Days without activities are
    /// absent; `day_load` names such a day `Rest`.
    ///
    /// `activity_metrics.date` holds local wall time, so its date part is the
    /// athlete's local day with no timezone arithmetic.
    pub fn daily_activity_loads(
        conn: &Connection,
        start_ts: i64,
        end_ts: i64,
    ) -> Vec<crate::FfiDayLoad> {
        let mut stmt = match conn.prepare(
            "SELECT date(date, 'unixepoch'), training_load FROM activity_metrics
             WHERE date BETWEEN ?1 AND ?2 ORDER BY date",
        ) {
            Ok(stmt) => stmt,
            Err(e) => {
                log::warn!("veloqrs: [daily_load] prepare failed: {e}");
                return Vec::new();
            }
        };
        let rows = match stmt.query_map(params![start_ts, end_ts], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<f64>>(1)?))
        }) {
            Ok(rows) => rows.flatten(),
            Err(e) => {
                log::warn!("veloqrs: [daily_load] row walk failed: {e}");
                return Vec::new();
            }
        };
        let mut days: Vec<(String, Vec<Option<f64>>)> = Vec::new();
        for (date, load) in rows {
            match days.last_mut() {
                Some((last, loads)) if *last == date => loads.push(load),
                _ => days.push((date, vec![load])),
            }
        }
        days.iter()
            .map(|(date, loads)| super::day_load(date, loads))
            .collect()
    }

    /// The cycling eFTP recorded on or before `date`, as `YYYY-MM-DD`.
    ///
    /// The stale-PR card reads this at the record's own date. Days before the
    /// athlete's first wellness body, and days whose bodies carry no cycling
    /// entry, answer none: a card that cannot say what the fitness was when
    /// the record was set has nothing honest to claim.
    pub fn cycling_eftp_on_or_before(conn: &Connection, date: &str) -> Option<u16> {
        let mut stmt = conn
            .prepare(
                "SELECT raw FROM wellness
                 WHERE raw IS NOT NULL AND date <= ?
                 ORDER BY date DESC
                 LIMIT 400",
            )
            .ok()?;
        let rows = stmt
            .query_map(params![date], |row| row.get::<_, String>(0))
            .ok()?;
        rows.flatten().find_map(|raw| super::cycling_eftp(&raw))
    }

    /// The critical speed snapshot on or before `at`, epoch seconds, for the
    /// sport's family. None when the snapshots start after that date.
    pub fn pace_on_or_before(conn: &Connection, sport_type: &str, at: i64) -> Option<f64> {
        // The sync's window and no other, the same condition `pace_trend`
        // takes. The pace curve screen writes a snapshot of whatever range it
        // is showing, and a year curve's critical speed is the athlete's best
        // year where a six-week curve's is recent form: reading whichever row
        // is newest on or before a date otherwise reads two different facts on
        // two consecutive days, and the fall between them is read as the
        // athlete having got slower. A row from before the window column is of
        // an unknown range and is left out, so the card this feeds is quiet
        // until the next sync writes one rather than wrong.
        let query = format!(
            "SELECT critical_speed FROM pace_history
             WHERE sport_type IN ({}) AND date <= ? AND window_days = {}
             ORDER BY date DESC
             LIMIT 1",
            crate::sport::sql_list(&crate::sport::family_of(sport_type)),
            SYNC_PACE_WINDOW_DAYS
        );
        conn.query_row(&query, params![at], |row| row.get::<_, f64>(0))
            .ok()
            .filter(|speed| speed.is_finite() && *speed > 0.0)
    }

    /// The athlete's fitness in `sport` on the day of `at`, epoch seconds.
    ///
    /// eFTP for a cycling sport, critical speed for a running or swimming one,
    /// each the value recorded on or before that day. This is what the
    /// stale-PR card measures today's fitness against, so it is read at the
    /// record's own date rather than at a fixed window back from now.
    pub fn fitness_on(conn: &Connection, sport: &str, at: f64) -> Option<f64> {
        if !at.is_finite() {
            return None;
        }
        let seconds = at as i64;
        if crate::sport::is_cycling(sport) {
            let day = chrono::DateTime::from_timestamp(seconds, 0)?
                .date_naive()
                .format("%Y-%m-%d")
                .to_string();
            return cycling_eftp_on_or_before(conn, &day).map(f64::from);
        }
        if crate::sport::is_running(sport) || crate::sport::is_swimming(sport) {
            return pace_on_or_before(conn, sport, seconds);
        }
        None
    }

    /// The most points [`fitness_since`] carries. A record can be years old
    /// and eFTP is a value a day, so the line is thinned to what a chart a
    /// phone wide can draw.
    pub(crate) const FITNESS_SINCE_POINTS: usize = 90;

    /// The athlete's fitness in `sport` from the day of `since`, epoch
    /// seconds, to the newest value, oldest first.
    ///
    /// The first point is the value held on `since`, placed at `since`, so the
    /// line starts where the caller's own history does. With nothing recorded
    /// by then, the line starts at the first value recorded after. The
    /// stale-PR sheet draws it above the section's efforts.
    pub fn fitness_since(conn: &Connection, sport: &str, since: f64) -> Vec<crate::FfiSeriesPoint> {
        if !since.is_finite() {
            return Vec::new();
        }
        let first = fitness_on(conn, sport, since);
        let seconds = since as i64;
        let later: Vec<(f64, f64)> = if crate::sport::is_cycling(sport) {
            let Some(day) = chrono::DateTime::from_timestamp(seconds, 0) else {
                return Vec::new();
            };
            let day = day.date_naive().format("%Y-%m-%d").to_string();
            cycling_eftp_after(conn, &day)
        } else {
            pace_after(conn, sport, seconds)
        };
        let mut points: Vec<(f64, f64)> = first
            .map(|value| (value, since))
            .into_iter()
            .chain(later)
            .collect();

        if points.len() > FITNESS_SINCE_POINTS {
            let stride = points.len().div_ceil(FITNESS_SINCE_POINTS);
            let last = points[points.len() - 1];
            points = points.into_iter().step_by(stride).collect();
            // The newest value is the one the card compares, so it is never
            // the one a stride drops.
            if points.last() != Some(&last) {
                points.push(last);
            }
        }
        points
            .into_iter()
            .map(|(value, date)| crate::FfiSeriesPoint {
                value,
                date,
                activity_id: None,
                metric_text: None,
                imperial_text: None,
            })
            .collect()
    }

    /// Each day's cycling eFTP after `day`, as (watts, epoch seconds), oldest
    /// first. SQLite reads the estimate out of the body, so no body is parsed
    /// here.
    fn cycling_eftp_after(conn: &Connection, day: &str) -> Vec<(f64, f64)> {
        let query = format!(
            "SELECT w.date, json_extract(j.value, '$.eftp') FROM wellness w,
                    json_each(w.raw, '$.sportInfo') j
             WHERE w.raw IS NOT NULL AND w.date > ?
               AND json_extract(j.value, '$.type') IN ({})
               AND json_extract(j.value, '$.eftp') > 0
             ORDER BY w.date ASC, j.key ASC",
            crate::sport::sql_list(crate::sport::CYCLING)
        );
        let Ok(mut stmt) = conn.prepare(&query) else {
            return Vec::new();
        };
        let Ok(rows) = stmt.query_map(params![day], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
        }) else {
            return Vec::new();
        };
        let mut out: Vec<(f64, f64)> = Vec::new();
        let mut last_day: Option<String> = None;
        for (date, eftp) in rows.flatten() {
            // The first cycling entry of a day, the one `cycling_eftp` reads.
            if last_day.as_deref() == Some(date.as_str()) || !eftp.is_finite() {
                continue;
            }
            out.push((eftp.round(), epoch_seconds(&date) as f64));
            last_day = Some(date);
        }
        out
    }

    /// The sync window's critical-speed snapshots after `at`, as (m/s, epoch
    /// seconds), oldest first.
    fn pace_after(conn: &Connection, sport_type: &str, at: i64) -> Vec<(f64, f64)> {
        let query = format!(
            "SELECT critical_speed, date FROM pace_history
             WHERE sport_type IN ({}) AND date > ? AND window_days = {}
             ORDER BY date ASC",
            crate::sport::sql_list(&crate::sport::family_of(sport_type)),
            SYNC_PACE_WINDOW_DAYS
        );
        let Ok(mut stmt) = conn.prepare(&query) else {
            return Vec::new();
        };
        let Ok(rows) = stmt.query_map(params![at], |row| {
            Ok((row.get::<_, f64>(0)?, row.get::<_, i64>(1)?))
        }) else {
            return Vec::new();
        };
        rows.flatten()
            .filter(|(speed, _)| speed.is_finite() && *speed > 0.0)
            .map(|(speed, date)| (speed, date as f64))
            .collect()
    }

    pub fn ftp_trend_to(conn: &Connection, today: &str) -> crate::FfiFtpTrend {
        ftp_trend_over(conn, today, FTP_LOOKBACK_DAYS)
    }

    /// The default FTP comparison with enough history for a longer chart.
    pub fn ftp_trend_with_history(
        conn: &Connection,
        today: &str,
        history_days: i64,
    ) -> crate::FfiFtpTrend {
        ftp_trend_with_windows(conn, today, FTP_LOOKBACK_DAYS, history_days)
    }

    /// The FTP trend compared across `lookback_days` rather than the default
    /// month, with the history carrying the whole window it was read from.
    ///
    /// The card's thumbnail is a strip a few dozen pixels wide and keeps the
    /// tail of thirty days. A screen that plots the window asks for it and
    /// draws every day of it.
    pub fn ftp_trend_over(
        conn: &Connection,
        today: &str,
        lookback_days: i64,
    ) -> crate::FfiFtpTrend {
        ftp_trend_with_windows(conn, today, lookback_days, lookback_days)
    }

    /// The baseline for an Insights eFTP step reaches back no further than this
    /// from the newest reading. Older than that is not a month's change.
    const INSIGHT_BASELINE_MAX_DAYS: i64 = 112;

    /// A step card leaves this many days after the day the reading cleared the
    /// card's threshold against its baseline.
    const INSIGHT_STEP_LIFE_DAYS: i64 = 28;

    /// Watts a reading must move off its baseline to be a step, rising and
    /// falling. The Insights card's own thresholds.
    const INSIGHT_FTP_RISE_WATTS: i32 = 5;
    const INSIGHT_FTP_FALL_WATTS: i32 = 10;

    /// [`ftp_trend_to`] for the Insights cards: a baseline 30 to 112 days
    /// before the newest reading or none, and the trend dated by the day the
    /// reading first cleared the card's threshold against that baseline. A step
    /// older than [`INSIGHT_STEP_LIFE_DAYS`] has expired and carries no
    /// baseline. The Fitness screen and the threshold history keep
    /// [`ftp_trend_to`].
    pub fn ftp_trend_for_insights(conn: &Connection, today: &str) -> crate::FfiFtpTrend {
        let mut trend = ftp_trend_to(conn, today);
        let (Some(latest_date), Some(previous_date), Some(previous_ftp), Some(latest_ftp)) = (
            trend.latest_date,
            trend.previous_date,
            trend.previous_ftp,
            trend.latest_ftp,
        ) else {
            return trend;
        };
        let latest_day = utc_day(latest_date);
        let baseline_age = (latest_date - previous_date) / SECONDS_PER_DAY as f64;
        let rising = latest_ftp >= previous_ftp;
        let threshold = if rising {
            INSIGHT_FTP_RISE_WATTS
        } else {
            INSIGHT_FTP_FALL_WATTS
        };
        let step_day = daily_cycling_ftp(conn, today, FTP_LOOKBACK_DAYS)
            .ok()
            .and_then(|rows| {
                rows.into_iter()
                    .filter(|(date, _)| epoch_seconds(date) as f64 > previous_date)
                    .find(|(_, ftp)| {
                        let moved = i32::from(*ftp) - i32::from(previous_ftp);
                        if rising {
                            moved >= threshold
                        } else {
                            -moved >= threshold
                        }
                    })
                    .map(|(date, _)| date)
            })
            .unwrap_or(latest_day);
        let expired = crate::calendar_days_between(epoch_seconds(&step_day), epoch_seconds(today))
            > INSIGHT_STEP_LIFE_DAYS as _;
        if baseline_age > INSIGHT_BASELINE_MAX_DAYS as f64 || expired {
            trend.previous_ftp = None;
            trend.previous_date = None;
            trend.delta_watts = None;
            trend.sample_count = 1;
            trend.glyph =
                crate::stats::trend_table::glyph("ftp", Some(f64::from(latest_ftp)), None);
            trend.previous_source = None;
            trend.previous_computed = false;
        } else {
            trend.latest_date = Some(epoch_seconds(&step_day) as f64);
            (trend.latest_source, trend.latest_computed) = eftp_origin(conn, &step_day);
        }
        trend
    }

    /// [`pace_trend_through`] for the Insights cards, dated by the first
    /// snapshot at the new critical speed, and carrying no baseline once that
    /// snapshot is older than [`INSIGHT_STEP_LIFE_DAYS`] before `now`.
    pub fn pace_trend_for_insights(
        conn: &Connection,
        sport_type: &str,
        now: i64,
    ) -> crate::FfiPaceTrend {
        let mut trend = pace_trend_through(conn, sport_type, now);
        let Some(previous_date) = trend.previous_date else {
            return trend;
        };
        let step = trend
            .history
            .iter()
            .map(|point| point.date)
            .find(|date| *date > previous_date)
            .or(trend.latest_date);
        let Some(step) = step else {
            return trend;
        };
        if now as f64 - step > (INSIGHT_STEP_LIFE_DAYS * SECONDS_PER_DAY) as f64 {
            trend.previous_pace = None;
            trend.previous_date = None;
            trend.gain_percent = None;
            trend.delta_seconds = None;
            trend.previous_pace_metric_text = None;
            trend.previous_pace_imperial_text = None;
            trend.previous_pace_metric_parts = None;
            trend.previous_pace_imperial_parts = None;
            trend.glyph = Some("→".to_string());
        } else {
            trend.latest_date = Some(step);
        }
        trend
    }

    fn ftp_trend_with_windows(
        conn: &Connection,
        today: &str,
        lookback_days: i64,
        history_days: i64,
    ) -> crate::FfiFtpTrend {
        let changes = eftp_changes(conn);
        let lookback = u32::try_from(lookback_days).unwrap_or(0);
        let default = crate::FfiFtpTrend {
            changes: changes.clone(),
            history: Vec::new(),
            latest_ftp: None,
            latest_date: None,
            previous_ftp: None,
            previous_date: None,
            delta_watts: None,
            glyph: None,
            lookback_days: lookback,
            sample_count: 0,
            history_days: Vec::new(),
            latest_source: None,
            latest_computed: false,
            previous_source: None,
            previous_computed: false,
        };

        // The read stops at the day the longer window reaches back to, so a
        // call parses that window's bodies and not the whole history.
        let rows = match daily_cycling_ftp(conn, today, lookback_days.max(history_days)) {
            Ok(rows) if !rows.is_empty() => rows,
            _ => return default,
        };

        let history_limit = crate::persistence::screens::TREND_HISTORY_POINTS
            .max(u32::try_from(history_days.saturating_add(1)).unwrap_or(u32::MAX));
        let (latest_date, latest_ftp) = rows[rows.len() - 1].clone();
        let cutoff = day_offset(&latest_date, -lookback_days);

        // The newest day at or before the cutoff. Nothing that old means the
        // history is shorter than the window, and one value is not a trend.
        let previous_at = rows
            .iter()
            .rposition(|(date, _)| date.as_str() <= cutoff.as_str());
        let previous = previous_at.map(|at| &rows[at]);

        // Days from the one compared against to the newest, inclusive. With
        // nothing to compare against the trend stands on the single day it
        // holds, which is what the ranker should weigh it as.
        let sample_count = previous_at.map(|at| rows.len() - at).unwrap_or(1) as u32;

        // The chart keeps its history even when the step has a shorter window.
        let history =
            crate::persistence::screens::series_tail(rows.iter(), history_limit, |(date, ftp)| {
                (f64::from(*ftp), epoch_seconds(date) as f64)
            });
        let history_days = history.iter().map(|point| utc_day(point.date)).collect();
        let (latest_source, latest_computed) = eftp_origin(conn, &latest_date);
        let (previous_source, previous_computed) = previous
            .map(|(date, _)| eftp_origin(conn, date))
            .unwrap_or_default();
        crate::FfiFtpTrend {
            latest_source,
            latest_computed,
            previous_source,
            previous_computed,
            changes,
            latest_ftp: Some(latest_ftp),
            latest_date: Some(epoch_seconds(&latest_date) as f64),
            previous_ftp: previous.map(|(_, ftp)| *ftp),
            previous_date: previous.map(|(date, _)| epoch_seconds(date) as f64),
            delta_watts: previous.map(|(_, ftp)| latest_ftp as i32 - *ftp as i32),
            glyph: crate::stats::trend_table::glyph(
                "ftp",
                Some(f64::from(latest_ftp)),
                previous.map(|(_, ftp)| f64::from(*ftp)),
            ),
            lookback_days: lookback,
            sample_count,
            history,
            history_days,
        }
    }

    /// Where one day's eFTP came from: the connector that served it, or
    /// Veloq's own estimate (the flag). A day naming neither gives `(None,
    /// false)`.
    fn eftp_origin(
        conn: &Connection,
        day: &str,
    ) -> (
        Option<crate::persistence::library_sources::FfiSourceKind>,
        bool,
    ) {
        let word: Option<String> = conn
            .query_row(
                "SELECT eftp_from FROM wellness WHERE date = ?",
                [day],
                |r| r.get(0),
            )
            .ok()
            .flatten();
        let computed =
            word.as_deref() == Some(crate::persistence::wellness_resolve::Source::Veloq.as_str());
        (
            crate::persistence::wellness_resolve::Source::kind_of_word(word.as_deref()),
            computed,
        )
    }

    /// The stored days the trend needs, oldest first.
    ///
    /// Newest first out of SQLite and streamed, so when [`trend_days`] stops at
    /// the day it compares against SQLite stops stepping too, rather than
    /// fetching every body in a table that grows a year per year of use.
    fn daily_cycling_ftp(
        conn: &Connection,
        today: &str,
        lookback_days: i64,
    ) -> rusqlite::Result<Vec<(String, u16)>> {
        cycling_wellness_rows(conn, today, |rows| trend_days(rows, lookback_days))
    }

    /// Hands `read` the stored bodies on or before `today`, newest first, that
    /// carry a cycling `sportInfo` entry with a positive `eftp`. SQLite filters
    /// inside the JSON so a body without one is never fetched or parsed in
    /// Rust, and steps a row only when `read` pulls it.
    pub(crate) fn cycling_wellness_rows<T>(
        conn: &Connection,
        today: &str,
        read: impl FnOnce(&mut dyn Iterator<Item = (String, String)>) -> T,
    ) -> rusqlite::Result<T> {
        let query = format!(
            "SELECT date, raw FROM wellness
             WHERE raw IS NOT NULL AND date <= ?
               AND EXISTS (
                 SELECT 1 FROM json_each(wellness.raw, '$.sportInfo') j
                 WHERE json_extract(j.value, '$.type') IN ({})
                   AND json_extract(j.value, '$.eftp') > 0)
             ORDER BY date DESC",
            crate::sport::sql_list(crate::sport::CYCLING)
        );
        let mut stmt = conn.prepare(&query)?;
        let rows = stmt.query_map(params![today], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        Ok(read(&mut rows.flatten()))
    }

    pub fn pace_trend(conn: &Connection, sport_type: &str) -> crate::FfiPaceTrend {
        pace_trend_through(conn, sport_type, i64::MAX)
    }

    /// [`pace_trend`] as it stood at `through`, a unix timestamp: snapshots
    /// written later are not read.
    pub fn pace_trend_through(
        conn: &Connection,
        sport_type: &str,
        through: i64,
    ) -> crate::FfiPaceTrend {
        let default = crate::FfiPaceTrend {
            history: Vec::new(),
            latest_pace: None,
            latest_date: None,
            previous_pace: None,
            previous_date: None,
            gain_percent: None,
            delta_seconds: None,
            glyph: None,
            sample_count: 0,
            latest_pace_metric_text: None,
            latest_pace_imperial_text: None,
            previous_pace_metric_text: None,
            previous_pace_imperial_text: None,
            latest_pace_metric_parts: None,
            latest_pace_imperial_parts: None,
            previous_pace_metric_parts: None,
            previous_pace_imperial_parts: None,
        };

        // One window only. Two callers write this table with different ranges,
        // and a year curve's critical speed is the athlete's best year where a
        // 42-day curve's is the last six weeks. `window_days IS NULL` is a row
        // upgraded from before the column, of an unknown range, and an unknown
        // range is not the sync's just because most rows were.
        // Bound by date and not by row count: a daily syncer writes a row a
        // day, so a count cap would end the lookback inside a month.
        let family = crate::sport::sql_list(&crate::sport::family_of(sport_type));
        let query = format!(
            "SELECT critical_speed, date FROM pace_history
         WHERE sport_type IN ({family}) AND window_days = {SYNC_PACE_WINDOW_DAYS} AND date <= {through}
           AND date >= (SELECT MAX(date) FROM pace_history
                        WHERE sport_type IN ({family}) AND window_days = {SYNC_PACE_WINDOW_DAYS}
                          AND date <= {through}) - {lookback}
         ORDER BY date DESC",
            lookback = PACE_LOOKBACK_DAYS * SECONDS_PER_DAY
        );
        let mut stmt = match conn.prepare(&query) {
            Ok(s) => s,
            Err(_) => return default,
        };

        let rows: Vec<(f64, i64)> = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .ok()
            .map(|iter| iter.flatten().collect())
            .unwrap_or_default();

        if rows.is_empty() {
            return default;
        }

        let latest_speed = rows[0].0;
        let latest_date = rows[0].1;

        // The first row with a meaningfully different critical speed, >0.02 m/s
        // and about a second off the kilometre, and inside the lookback. The
        // bound is what stops the card reaching back through twenty snapshots
        // of any age and calling the difference a recent improvement, the way
        // `FTP_LOOKBACK_DAYS` bounds the FTP trend.
        let previous = rows
            .iter()
            .find(|(speed, _)| (speed - latest_speed).abs() > PACE_STEP_MPS);

        // The unit the sport is paced in. A swimmer reads seconds off the
        // hundred and a runner seconds off the kilometre, so the trend states
        // the move in the one its readers render.
        let (unit_metres, table_metric) = if crate::sport::is_swimming(sport_type) {
            (100.0, "css")
        } else {
            (1000.0, "thresholdPace")
        };
        let moved = previous.filter(|(speed, _)| *speed > 0.0 && latest_speed > 0.0);
        // Judged as pace, minutes per unit, which is the table's unit and the
        // polarity it was written for: a falling pace is a faster athlete.
        let minutes_per_unit = |speed: f64| unit_metres / speed / 60.0;
        let glyph = match moved {
            Some((speed, _)) => crate::stats::trend_table::glyph(
                table_metric,
                Some(minutes_per_unit(latest_speed)),
                Some(minutes_per_unit(*speed)),
            ),
            None if previous.is_none() => Some("→".to_string()),
            None => None,
        };

        let is_swim = crate::sport::is_swimming(sport_type);
        let text = |speed: f64, is_metric: bool| {
            crate::units::format_sport_pace(speed, is_swim, is_metric)
        };
        let parts =
            |speed: f64, is_metric: bool| crate::units::sport_pace_parts(speed, is_swim, is_metric);
        crate::FfiPaceTrend {
            latest_pace_metric_text: Some(text(latest_speed, true)),
            latest_pace_imperial_text: Some(text(latest_speed, false)),
            previous_pace_metric_text: previous.map(|(speed, _)| text(*speed, true)),
            previous_pace_imperial_text: previous.map(|(speed, _)| text(*speed, false)),
            latest_pace_metric_parts: parts(latest_speed, true),
            latest_pace_imperial_parts: parts(latest_speed, false),
            previous_pace_metric_parts: previous.and_then(|(speed, _)| parts(*speed, true)),
            previous_pace_imperial_parts: previous.and_then(|(speed, _)| parts(*speed, false)),
            latest_pace: Some(latest_speed),
            latest_date: Some(latest_date as f64),
            previous_pace: previous.map(|(speed, _)| *speed),
            previous_date: previous.map(|(_, date)| *date as f64),
            gain_percent: moved.map(|(speed, _)| (latest_speed - speed) / speed * 100.0),
            delta_seconds: moved.map(|(speed, _)| unit_metres / speed - unit_metres / latest_speed),
            glyph,
            sample_count: rows.len() as u32,
            // `rows` arrives newest first out of SQLite, so the series is
            // reversed into the oldest-first order every other one carries.
            history: crate::persistence::screens::with_pace_text(
                crate::persistence::screens::series_tail(
                    rows.iter().rev(),
                    crate::persistence::screens::TREND_HISTORY_POINTS,
                    |(speed, date)| (*speed, *date as f64),
                ),
                is_swim,
            ),
        }
    }

    /// A window's totals grouped by calendar month, oldest first, or the
    /// error the read failed with.
    pub(crate) fn monthly_stats(
        conn: &Connection,
        start_ts: i64,
        end_ts: i64,
    ) -> SqlResult<Vec<crate::FfiMonthlyStats>> {
        let mut stmt = conn.prepare(
            "SELECT CAST(strftime('%Y', date, 'unixepoch') AS INTEGER),
                    CAST(strftime('%m', date, 'unixepoch') AS INTEGER),
                    COUNT(*), COALESCE(SUM(moving_time), 0),
                    COALESCE(SUM(distance), 0), COALESCE(SUM(training_load), 0),
                    COALESCE(SUM(training_load IS NULL), 0)
             FROM activity_metrics
             WHERE date BETWEEN ?1 AND ?2
             GROUP BY 1, 2
             ORDER BY 1, 2",
        )?;

        stmt.query_map(params![start_ts, end_ts], |row| {
            Ok(crate::FfiMonthlyStats {
                year: row.get(0)?,
                month: row.get::<_, u32>(1)?,
                stats: crate::FfiPeriodStats {
                    count: row.get::<_, i64>(2)? as u32,
                    total_duration: row.get(3)?,
                    total_distance: row.get(4)?,
                    total_tss: row.get(5)?,
                    loadless_count: row.get::<_, i64>(6)? as u32,
                },
            })
        })?
        .collect()
    }

    /// Zone seconds summed over a sport's family for the activities dated in
    /// `start_ts..=end_ts`, stamps in the wall-clock-as-UTC timebase
    /// `activity_metrics.date` holds. `zone_type` is `"power"` or `"hr"`, and
    /// anything else, like a failed read, is empty.
    pub(crate) fn zone_distribution(
        conn: &Connection,
        sport_type: &str,
        zone_type: &str,
        start_ts: i64,
        end_ts: i64,
    ) -> Vec<f64> {
        let family = crate::sport::sql_list(&crate::sport::family_of(sport_type));
        // Use cached zone columns for 40-100x speedup (was 50-200ms, now 2-5ms)
        let prefix = match zone_type {
            "power" => "power_z",
            "hr" => "hr_z",
            _ => return Vec::new(),
        };
        let sums = (1..=crate::persistence::fitness::ZONE_COLUMNS)
            .map(|zone| format!("COALESCE(SUM({prefix}{zone}), 0)"))
            .collect::<Vec<_>>()
            .join(", ");
        let query = format!(
            "SELECT {sums}
             FROM activity_metrics
             WHERE sport_type IN ({family}) AND date BETWEEN ?1 AND ?2"
        );

        match conn.query_row(&query, params![start_ts, end_ts], |row| {
            (0..crate::persistence::fitness::ZONE_COLUMNS)
                .map(|zone| row.get(zone))
                .collect()
        }) {
            Ok(result) => result,
            Err(rusqlite::Error::QueryReturnedNoRows) => Vec::new(),
            Err(e) => {
                log::warn!(
                    "[fitness] get_zone_distribution query failed for sport={}, zone={}: {}",
                    sport_type,
                    zone_type,
                    e
                );
                Vec::new()
            }
        }
    }

    /// How a zone series groups days: Monday weeks or calendar months.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(crate) enum ZoneBucket {
        Week,
        Month,
    }

    impl ZoneBucket {
        pub(crate) fn parse(name: &str) -> Option<Self> {
            match name {
                "week" => Some(Self::Week),
                "month" => Some(Self::Month),
                _ => None,
            }
        }

        /// The first day of the bucket holding `day`.
        fn start_of(self, day: chrono::NaiveDate) -> chrono::NaiveDate {
            use chrono::Datelike;
            match self {
                Self::Week => {
                    day - chrono::Duration::days(day.weekday().num_days_from_monday() as i64)
                }
                Self::Month => day.with_day(1).unwrap_or(day),
            }
        }

        fn next(self, start: chrono::NaiveDate) -> chrono::NaiveDate {
            use chrono::Datelike;
            match self {
                Self::Week => start + chrono::Duration::days(7),
                Self::Month => {
                    let (year, month) = (start.year(), start.month());
                    let (year, month) = if month == 12 {
                        (year + 1, 1)
                    } else {
                        (year, month + 1)
                    };
                    chrono::NaiveDate::from_ymd_opt(year, month, 1).unwrap_or(start)
                }
            }
        }
    }

    /// The most buckets one series answers.
    pub(crate) const MAX_ZONE_BUCKETS: usize = 1000;

    /// [`zone_distribution`] for each week or month of `start_ts..=end_ts`, the
    /// same columns grouped by the bucket holding the activity's day. Every
    /// bucket from the one holding `start_ts` to the one holding `end_ts` is
    /// answered, an empty one as zeros, its start the bucket's first day at
    /// midnight in the same wall-clock timebase. An unknown zone type has no
    /// buckets, and a window of more than [`MAX_ZONE_BUCKETS`] is an error.
    pub(crate) fn zone_series(
        conn: &Connection,
        sport_type: &str,
        zone_type: &str,
        start_ts: i64,
        end_ts: i64,
        bucket: ZoneBucket,
    ) -> Result<crate::FfiZoneSeries, String> {
        let prefix = match zone_type {
            "power" => "power_z",
            "hr" => "hr_z",
            _ => {
                return Ok(crate::FfiZoneSeries {
                    names: Vec::new(),
                    buckets: Vec::new(),
                });
            }
        };
        let day_of = |ts: i64| {
            chrono::DateTime::from_timestamp(ts, 0)
                .map(|stamp| stamp.date_naive())
                .ok_or_else(|| "bad params: a window edge is out of range".to_string())
        };
        let first = bucket.start_of(day_of(start_ts)?);
        let last = bucket.start_of(day_of(end_ts)?);
        let mut starts = Vec::new();
        let mut cursor = first;
        while cursor <= last {
            if starts.len() == MAX_ZONE_BUCKETS {
                return Err(format!("bad params: more than {MAX_ZONE_BUCKETS} buckets"));
            }
            starts.push(cursor);
            cursor = bucket.next(cursor);
        }

        let columns = crate::persistence::fitness::ZONE_COLUMNS;
        let family = crate::sport::sql_list(&crate::sport::family_of(sport_type));
        let sums = (1..=columns)
            .map(|zone| format!("COALESCE(SUM({prefix}{zone}), 0)"))
            .collect::<Vec<_>>()
            .join(", ");
        let key = match bucket {
            ZoneBucket::Week => "date(date, 'unixepoch', 'weekday 0', '-6 days')",
            ZoneBucket::Month => "date(date, 'unixepoch', 'start of month')",
        };
        let query = format!(
            "SELECT {key}, {sums}
             FROM activity_metrics
             WHERE sport_type IN ({family}) AND date BETWEEN ?1 AND ?2
             GROUP BY 1"
        );
        let mut seconds_by_day: std::collections::HashMap<String, Vec<f64>> =
            std::collections::HashMap::new();
        let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![start_ts, end_ts], |row| {
                let day: String = row.get(0)?;
                let seconds = (1..=columns)
                    .map(|zone| row.get(zone))
                    .collect::<SqlResult<Vec<f64>>>()?;
                Ok((day, seconds))
            })
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (day, seconds) = row.map_err(|e| e.to_string())?;
            seconds_by_day.insert(day, seconds);
        }

        let settings = crate::persistence::fitness::sport_settings_from(conn);
        let buckets = starts
            .into_iter()
            .map(|day| {
                let seconds = seconds_by_day
                    .remove(&day.format("%Y-%m-%d").to_string())
                    .unwrap_or_else(|| vec![0.0; columns]);
                crate::FfiZoneBucket {
                    start_ts: first_ts(day) as f64,
                    shares: crate::persistence::fitness::whole_shares(&seconds),
                    seconds,
                }
            })
            .collect();
        Ok(crate::FfiZoneSeries {
            names: zone_names(settings.as_deref(), sport_type, zone_type),
            buckets,
        })
    }

    fn first_ts(day: chrono::NaiveDate) -> i64 {
        day.and_hms_opt(0, 0, 0)
            .map_or(0, |at| at.and_utc().timestamp())
    }

    /// The athlete's own zone names for a sport, from the cached sport
    /// settings body, at most one per stored zone column. Empty when the settings are missing, do not cover the
    /// sport, or carry no names for that zone type.
    pub(crate) fn zone_names(
        sport_settings: Option<&str>,
        sport_type: &str,
        zone_type: &str,
    ) -> Vec<String> {
        let settings =
            crate::persistence::fitness::sport_settings::SportSettings::parse(sport_settings);
        let Some(entry) = settings.family_entry_for(sport_type) else {
            return Vec::new();
        };
        let mut names = match zone_type {
            "power" => entry.power_zone_names.clone(),
            "hr" => entry.hr_zone_names.clone(),
            _ => return Vec::new(),
        };
        names.truncate(crate::persistence::fitness::ZONE_COLUMNS);
        names
    }

    /// [`zone_distribution`] with the athlete's zone names beside it.
    pub(crate) fn zone_distribution_named(
        conn: &Connection,
        sport_type: &str,
        zone_type: &str,
        start_ts: i64,
        end_ts: i64,
    ) -> crate::FfiZoneDistribution {
        let settings = crate::persistence::fitness::sport_settings_from(conn);
        let seconds = zone_distribution(conn, sport_type, zone_type, start_ts, end_ts);
        crate::FfiZoneDistribution {
            shares: crate::persistence::fitness::whole_shares(&seconds),
            seconds,
            names: zone_names(settings.as_deref(), sport_type, zone_type),
        }
    }

    /// Distinct sport types, the one with the most activities first and a tie
    /// by name, or the error the read failed with. Read from the stored count
    /// of each sport, so it steps once per sport and not once per activity.
    pub(crate) fn try_available_sport_types(conn: &Connection) -> SqlResult<Vec<String>> {
        let mut stmt = conn
            .prepare("SELECT sport_type FROM sport_activity_counts ORDER BY n DESC, sport_type")?;
        let rows = stmt.query_map([], |row| row.get(0))?;
        rows.collect()
    }

    /// Heatmap days within a `YYYY-MM-DD` window, oldest first, or the error
    /// the read failed with. A row that will not read is skipped.
    pub(crate) fn activity_heatmap(
        conn: &Connection,
        start_date: &str,
        end_date: &str,
    ) -> SqlResult<Vec<crate::FfiHeatmapDay>> {
        let mut stmt = conn.prepare(
            "SELECT date, intensity, max_duration, activity_count, total_duration
             FROM activity_heatmap
             WHERE date BETWEEN ?1 AND ?2
             ORDER BY date",
        )?;

        let rows = stmt.query_map(params![start_date, end_date], |row| {
            Ok(crate::FfiHeatmapDay {
                date: row.get(0)?,
                intensity: row.get::<_, u8>(1)?,
                max_duration: row.get(2)?,
                activity_count: row.get::<_, u32>(3)?,
                total_duration: row.get(4)?,
            })
        })?;
        Ok(rows.flatten().collect())
    }

    /// The fitness step one activity caused. For a ride, the eFTP step the
    /// engine recorded for it, in watts. For a run or a swim, the critical
    /// speed step from the snapshot before to the snapshot that names it, in
    /// metres per second. `None` when the activity moved nothing, is unknown,
    /// or its step cannot be told from what came between.
    pub(crate) fn activity_fitness_step(
        conn: &Connection,
        activity_id: &str,
    ) -> Option<super::ActivityFitnessStep> {
        let sport: String = conn
            .query_row(
                "SELECT sport_type FROM activity_metrics WHERE activity_id = ?",
                [activity_id],
                |row| row.get(0),
            )
            .ok()?;
        if crate::sport::is_cycling(&sport) {
            let (after, delta): (f64, f64) = conn
                .query_row(
                    "SELECT eftp, delta FROM eftp_changes WHERE activity_id = ?",
                    [activity_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .ok()?;
            return Some(super::ActivityFitnessStep {
                before: after - delta,
                after,
                unit: "W".to_string(),
                pace_metric_text: None,
                pace_imperial_text: None,
                seconds_metric: None,
                seconds_imperial: None,
            });
        }
        if crate::sport::is_running(&sport) || crate::sport::is_swimming(&sport) {
            return critical_speed_step(conn, activity_id, &sport);
        }
        None
    }

    /// The critical speed step the snapshot naming `activity_id` records: from
    /// the 42-day snapshot before it to that one.
    ///
    /// The step is the activity's only when nothing else could have moved the
    /// figure between the two: the earlier snapshot is inside the curve's
    /// window, so no point has aged out of it since, and no other activity of
    /// the family is dated after that snapshot's day and before this one's.
    fn critical_speed_step(
        conn: &Connection,
        activity_id: &str,
        sport: &str,
    ) -> Option<super::ActivityFitnessStep> {
        let family = crate::sport::sql_list(&crate::sport::family_of(sport));
        let (day, after): (i64, f64) = conn
            .query_row(
                &format!(
                    "SELECT date, critical_speed FROM pace_history
                     WHERE activity_id = ?1 AND sport_type IN ({family})
                       AND window_days = {SYNC_PACE_WINDOW_DAYS}
                     ORDER BY date DESC LIMIT 1"
                ),
                [activity_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .ok()?;
        let (earlier, before): (i64, f64) = conn
            .query_row(
                &format!(
                    "SELECT date, critical_speed FROM pace_history
                     WHERE sport_type IN ({family}) AND window_days = {SYNC_PACE_WINDOW_DAYS}
                       AND date < ?1
                     ORDER BY date DESC LIMIT 1"
                ),
                [day],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .ok()?;
        if earlier < day - SYNC_PACE_WINDOW_DAYS * SECONDS_PER_DAY {
            return None;
        }
        let others: i64 = conn
            .query_row(
                &format!(
                    "SELECT COUNT(*) FROM activity_metrics
                     WHERE sport_type IN ({family}) AND activity_id != ?1
                       AND date >= ?2 AND date < ?3"
                ),
                params![activity_id, earlier + SECONDS_PER_DAY, day],
                |row| row.get(0),
            )
            .ok()?;
        if others != 0 {
            return None;
        }
        let swim = crate::sport::is_swimming(sport);
        let metric = crate::units::pace_step_change(before, after, swim, true);
        let imperial = crate::units::pace_step_change(before, after, swim, false);
        Some(super::ActivityFitnessStep {
            before,
            after,
            unit: "m/s".to_string(),
            pace_metric_text: metric.as_ref().map(|(pace, _)| pace.clone()),
            pace_imperial_text: imperial.as_ref().map(|(pace, _)| pace.clone()),
            seconds_metric: metric.map(|(_, seconds)| seconds),
            seconds_imperial: imperial.map(|(_, seconds)| seconds),
        })
    }

    /// Every activity that moved the accepted eFTP, oldest first. A failed
    /// read is empty and logged.
    pub(crate) fn eftp_changes(conn: &Connection) -> Vec<crate::FfiEftpChange> {
        let mut stmt = match conn.prepare(
            "SELECT e.activity_id, e.date, e.eftp, e.delta, e.activity_name, m.sport_type
             FROM eftp_changes e
             JOIN activity_metrics m ON m.activity_id = e.activity_id
             ORDER BY e.date ASC, e.activity_id ASC",
        ) {
            Ok(stmt) => stmt,
            Err(e) => {
                log::warn!("veloqrs: [eftp_changes] query failed: {e}");
                return Vec::new();
            }
        };
        let rows = stmt.query_map([], |row| {
            Ok((
                crate::FfiEftpChange {
                    activity_id: row.get(0)?,
                    date: row.get(1)?,
                    eftp: row.get(2)?,
                    delta: row.get(3)?,
                    activity_name: row.get(4)?,
                },
                row.get::<_, String>(5)?,
            ))
        });
        match rows {
            Ok(rows) => rows
                .flatten()
                .filter_map(|(change, sport)| crate::sport::is_cycling(&sport).then_some(change))
                .collect(),
            Err(e) => {
                log::warn!("veloqrs: [eftp_changes] row walk failed: {e}");
                Vec::new()
            }
        }
    }
}

impl PersistentEngine {
    // ========================================================================
    // Aggregate Queries (SQL-based, for dashboard/stats/charts)
    // ========================================================================

    /// Get aggregated stats for a date range: count, total duration, distance, TSS.
    pub fn get_period_stats(&self, start_ts: i64, end_ts: i64) -> crate::FfiPeriodStats {
        pooled::period_stats(&self.db, start_ts, end_ts)
    }

    /// A window's totals grouped by calendar month, oldest first.
    ///
    /// Only months carrying an activity are returned. The caller plots a fixed
    /// twelve bars and reads a missing month as zero, which is what it means:
    /// returning a row of zeroes for every quiet month would be the same
    /// answer with more rows.
    ///
    /// The month is taken in local time, because that is what the athlete's
    /// year looks like to them. `date` is stored as the activity's local
    /// wall-clock start read as UTC (`sync.rs` builds it from
    /// `start_date_local`), so `'unixepoch'` with no `'localtime'` is what
    /// keeps a January 1st activity in January.
    pub fn get_monthly_stats(
        &self,
        start_ts: i64,
        end_ts: i64,
    ) -> SqlResult<Vec<crate::FfiMonthlyStats>> {
        pooled::monthly_stats(&self.db, start_ts, end_ts)
    }

    /// Aggregated zone distribution for a sport and its family, so a gravel
    /// ride's seconds reach the chart the athlete filtered to cycling, over
    /// the activities dated in `start_ts..=end_ts`.
    /// zone_type: "power" | "hr"
    pub fn get_zone_distribution(
        &self,
        sport_type: &str,
        zone_type: &str,
        start_ts: i64,
        end_ts: i64,
    ) -> Vec<f64> {
        pooled::zone_distribution(&self.db, sport_type, zone_type, start_ts, end_ts)
    }

    /// The cycling threshold now and a month ago, from the daily model
    /// estimate intervals.icu computes.
    ///
    /// Not `icu_ftp`: that is the athlete's configured setting, and on a real
    /// five-year account it holds one value throughout, so a trend read from it
    /// has no previous value and the delta never renders. The estimate is
    /// already on the device, in the wellness body's `sportInfo` entry for the
    /// sport, so this costs no request and no column.
    pub fn get_ftp_trend(&self) -> crate::FfiFtpTrend {
        self.get_ftp_trend_to(&crate::persistence::wellness::today_iso())
    }

    pub fn get_ftp_trend_to(&self, today: &str) -> crate::FfiFtpTrend {
        pooled::ftp_trend_to(&self.db, today)
    }

    pub fn get_ftp_trend_over_to(&self, today: &str, lookback_days: i64) -> crate::FfiFtpTrend {
        pooled::ftp_trend_over(&self.db, today, lookback_days)
    }

    /// The athlete's fitness in `sport` on the day of `at`, epoch seconds.
    pub fn fitness_on(&self, sport: &str, at: f64) -> Option<f64> {
        pooled::fitness_on(&self.db, sport, at)
    }

    /// The athlete's fitness in `sport` from `since`, epoch seconds, to now.
    pub fn fitness_since(&self, sport: &str, since: f64) -> Vec<crate::FfiSeriesPoint> {
        pooled::fitness_since(&self.db, sport, since)
    }

    /// Seed one critical-speed snapshot for a test, under the window it was
    /// read over. The window is part of the key. Production writes this table
    /// only from the curve store.
    #[cfg(test)]
    pub fn save_pace_snapshot(
        &self,
        sport_type: &str,
        critical_speed: f64,
        d_prime: Option<f64>,
        r2: Option<f64>,
        date: i64,
        window_days: i64,
    ) {
        let _ = self.db.execute(
            "INSERT OR REPLACE INTO pace_history
                 (date, sport_type, critical_speed, d_prime, r2, window_days)
             VALUES (?, ?, ?, ?, ?, ?)",
            rusqlite::params![date, sport_type, critical_speed, d_prime, r2, window_days],
        );
    }

    pub fn get_pace_trend(&self, sport_type: &str) -> crate::FfiPaceTrend {
        pooled::pace_trend(&self.db, sport_type)
    }

    /// Get distinct sport types from stored activities.
    ///
    /// Empty and failed are the same answer here, and a caller that can tell
    /// them apart wants `try_available_sport_types`: a sync that fetches
    /// nothing because the read failed leaves the athlete a chart saying
    /// there is no power data for years of rides.
    pub fn get_available_sport_types(&self) -> Vec<String> {
        self.try_available_sport_types().unwrap_or_default()
    }

    /// Distinct sport types, or the error the read failed with.
    pub fn try_available_sport_types(&self) -> SqlResult<Vec<String>> {
        pooled::try_available_sport_types(&self.db)
    }

    /// For each stored sport type, when its newest body was written here, as
    /// epoch seconds on this device's clock.
    ///
    /// Arrival, not start time: `activity_metrics.date` is local wall time
    /// read as UTC, so it cannot be compared with a fetch time, and a late
    /// upload or a reprocessed activity starts before a fetch it arrived
    /// after. `None` for a sport whose activities carry no stored body.
    pub fn try_latest_arrival_by_sport(&self) -> SqlResult<Vec<(String, Option<i64>)>> {
        let mut stmt = self.db.prepare(
            "SELECT m.sport_type, MAX(b.updated_at)
             FROM activity_metrics m
             LEFT JOIN activity_bodies b ON b.activity_id = m.activity_id
             GROUP BY m.sport_type",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect()
    }

    /// Each sport type's distinct activity days, as days since 1970-01-01 on
    /// the local wall clock the stored `date` carries.
    ///
    /// The curve sweep reads these to tell whether an activity has crossed a
    /// bounded window's edge since the stored curve was fetched.
    pub fn try_activity_days_by_sport(&self) -> SqlResult<Vec<(String, i64)>> {
        let mut stmt = self.db.prepare(
            "SELECT DISTINCT sport_type, date / 86400
             FROM activity_metrics",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect()
    }

    /// For each sport type an activity of which left intervals.icu, when the
    /// last one was removed here, as epoch seconds on this device's clock.
    ///
    /// The curve sweep reads these beside `try_latest_arrival_by_sport`: a
    /// removal changes what the server's curves would say as surely as an
    /// arrival does.
    pub fn try_curve_removals_by_sport(&self) -> SqlResult<Vec<(String, Option<i64>)>> {
        let mut stmt = self.db.prepare(
            "SELECT substr(key, length(?1) + 1), CAST(value AS INTEGER)
             FROM settings
             WHERE substr(key, 1, length(?1)) = ?1",
        )?;
        let rows = stmt.query_map(
            params![crate::persistence::settings_keys::CURVE_REMOVED_AT_PREFIX],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        rows.collect()
    }

    /// Get a calendar-aligned Year > Month performance summary for a section.
    /// Returns full history (no date range filter), for one sport when given.
    pub fn get_section_calendar_summary(
        &mut self,
        section_id: &str,
        sport_filter: Option<&str>,
    ) -> Option<crate::CalendarSummary> {
        let start = std::time::Instant::now();
        // Reuse get_section_performances - single source of truth for section times.
        // This ensures calendar values match chart PRs exactly (no proportional estimates
        // for activities without time streams, matching the strict behaviour).
        let perf_result = self.get_section_performances_filtered(section_id, sport_filter);
        let result = calendar_from(&perf_result);
        log::info!(
            "[PERF] get_section_calendar_summary({}) -> {} years in {:?}",
            section_id,
            result.as_ref().map(|r| r.years.len()).unwrap_or(0),
            start.elapsed()
        );
        result
    }

    /// Get aerobic efficiency trend for a section over one sport's traversals.
    ///
    /// Queries section_activities for traversals that have both lap_time and avg_hr,
    /// computes HR/pace ratio for each, and performs linear regression to detect
    /// improving aerobic efficiency (declining HR at the same pace).
    ///
    /// Returns None if fewer than 3 data points have both pace and HR data.
    pub fn get_section_efficiency_trend(
        &mut self,
        section_id: &str,
        sport_type: &str,
    ) -> Option<crate::FfiEfficiencyTrend> {
        let section = self.sections.iter().find(|s| s.id == section_id)?;
        let name = if section.is_user_defined {
            section
                .name
                .clone()
                .or_else(|| self.named_overlay_name(section_id))
        } else {
            self.named_overlay_name(section_id)
                .or_else(|| section.name.clone())
        }
        .unwrap_or_else(|| "Section".to_string());
        let distance_meters = section.distance_meters;
        pooled::section_efficiency_trend(
            &self.db,
            section_id,
            sport_type,
            &name,
            distance_meters,
            i64::MIN,
        )
    }

    // ========================================================================
    // Activity Section Highlights (batch PR detection)
    // ========================================================================

    /// Get section encounters for an activity: one entry per
    /// `(section, direction)`, represented by the activity's fastest pass.
    /// Includes this activity's time, PR status, visit count, and sparkline
    /// history. Individual laps are the `SectionLap` surface.
    pub fn get_activity_section_encounters(
        &self,
        activity_id: &str,
    ) -> Vec<crate::ffi_types::FfiSectionEncounter> {
        self.ensure_named_overlay();
        pooled::activity_section_encounters(
            &self.db,
            activity_id,
            &self.named_overlay_cached_names(),
        )
    }
}

/// The calendar the section detail screen draws, from an already-read set of
/// performances.
///
/// Pure arithmetic over `perf_result`, so the pooled reader and the lock
/// holder share it rather than each building a calendar of its own.
pub(crate) fn calendar_from(
    perf_result: &crate::SectionPerformanceResult,
) -> Option<crate::CalendarSummary> {
    if perf_result.records.is_empty() {
        return None;
    }

    // Get section distance from the first record
    let section_distance = perf_result
        .records
        .first()
        .map(|r| r.section_distance)
        .unwrap_or(0.0);

    // Each record has laps with per-direction data. Build per-activity,
    // per-direction entries, each carrying how many laps it stands for.
    struct DirPerf {
        activity_id: String,
        activity_name: String,
        activity_date: i64,
        /// Fastest standing lap as (time, pace); `None` when every lap of the
        /// outing is an estimate beside a timed lap elsewhere in the direction.
        best: Option<(f64, f64)>,
        is_reverse: bool,
        laps: u32,
    }

    let mut all_perfs: Vec<DirPerf> = Vec::new();

    // Every charted lap is a traversal, so each counts. Only the laps the
    // record judgement lets stand (timed when the direction has any) can hold
    // a best. Each record's laps in one direction are contiguous, so one entry
    // per outing and direction falls out of a single pass.
    for reverse in [false, true] {
        let charted = crate::persistence::records::charted_laps(perf_result, reverse);
        let has_timed = charted.iter().any(|(_, lap)| !lap.estimated);
        let mut outing: Option<&crate::SectionPerformanceRecord> = None;
        for (record, lap) in charted {
            if !outing.is_some_and(|open| std::ptr::eq(open, record)) {
                outing = Some(record);
                all_perfs.push(DirPerf {
                    activity_id: record.activity_id.clone(),
                    activity_name: record.activity_name.clone(),
                    activity_date: record.activity_date.0,
                    best: None,
                    is_reverse: reverse,
                    laps: 0,
                });
            }
            let perf = all_perfs
                .last_mut()
                .expect("an outing entry was pushed for this lap");
            perf.laps += 1;
            let stands = !has_timed || !lap.estimated;
            if stands && perf.best.is_none_or(|(time, _)| lap.time < time) {
                perf.best = Some((lap.time, lap.pace));
            }
        }
    }

    if all_perfs.is_empty() {
        return None;
    }

    fn to_dir_best(perf: &DirPerf, count: u32) -> Option<crate::CalendarDirectionBest> {
        let (best_time, best_pace) = perf.best?;
        Some(crate::CalendarDirectionBest {
            best_pace_text: None,
            count,
            best_time,
            best_pace,
            best_activity_id: perf.activity_id.clone(),
            best_activity_name: perf.activity_name.clone(),
        })
    }

    // Group by year, month, and direction
    use std::collections::BTreeMap;
    struct MonthDirData {
        total_count: u32,
        activities: std::collections::BTreeSet<String>,
        fwd_count: u32,
        fwd_best: Option<usize>,
        rev_count: u32,
        rev_best: Option<usize>,
    }
    struct YearData {
        months: BTreeMap<u32, MonthDirData>,
    }

    let mut years_map: BTreeMap<i32, YearData> = BTreeMap::new();

    for (i, perf) in all_perfs.iter().enumerate() {
        let dt = DateTime::from_timestamp(perf.activity_date, 0)
            .unwrap_or_default()
            .naive_utc();
        let year = dt.year();
        let month = dt.month();

        let year_data = years_map.entry(year).or_insert_with(|| YearData {
            months: BTreeMap::new(),
        });

        let md = year_data
            .months
            .entry(month)
            .or_insert_with(|| MonthDirData {
                total_count: 0,
                activities: std::collections::BTreeSet::new(),
                fwd_count: 0,
                fwd_best: None,
                rev_count: 0,
                rev_best: None,
            });

        md.total_count += perf.laps;
        md.activities.insert(perf.activity_id.clone());
        let (count, best) = if perf.is_reverse {
            (&mut md.rev_count, &mut md.rev_best)
        } else {
            (&mut md.fwd_count, &mut md.fwd_best)
        };
        *count += perf.laps;
        if let Some((time, _)) = perf.best {
            let beaten = best.is_none_or(|idx| all_perfs[idx].best.is_none_or(|(t, _)| time < t));
            if beaten {
                *best = Some(i);
            }
        }
    }

    // Build result (newest year first)
    let years: Vec<crate::CalendarYearSummary> = years_map
        .into_iter()
        .rev()
        .map(|(year, year_data)| {
            let year_activities = year_data
                .months
                .values()
                .flat_map(|md| md.activities.iter())
                .collect::<std::collections::BTreeSet<_>>()
                .len() as u32;
            let fwd_count: u32 = year_data.months.values().map(|md| md.fwd_count).sum();
            let rev_count: u32 = year_data.months.values().map(|md| md.rev_count).sum();
            let months: Vec<crate::CalendarMonthSummary> = year_data
                .months
                .into_iter()
                .map(|(month, md)| crate::CalendarMonthSummary {
                    month,
                    traversal_count: md.total_count,
                    activity_count: md.activities.len() as u32,
                    forward: md
                        .fwd_best
                        .and_then(|idx| to_dir_best(&all_perfs[idx], md.fwd_count)),
                    reverse: md
                        .rev_best
                        .and_then(|idx| to_dir_best(&all_perfs[idx], md.rev_count)),
                })
                .collect();

            let year_fwd_best = months
                .iter()
                .filter_map(|m| m.forward.as_ref())
                .min_by(|a, b| {
                    a.best_time
                        .partial_cmp(&b.best_time)
                        .unwrap_or(std::cmp::Ordering::Equal)
                });
            let year_rev_best = months
                .iter()
                .filter_map(|m| m.reverse.as_ref())
                .min_by(|a, b| {
                    a.best_time
                        .partial_cmp(&b.best_time)
                        .unwrap_or(std::cmp::Ordering::Equal)
                });

            let traversal_count = months.iter().map(|m| m.traversal_count).sum();

            crate::CalendarYearSummary {
                year,
                traversal_count,
                activity_count: year_activities,
                forward: year_fwd_best.map(|b| crate::CalendarDirectionBest {
                    count: fwd_count,
                    ..b.clone()
                }),
                reverse: year_rev_best.map(|b| crate::CalendarDirectionBest {
                    count: rev_count,
                    ..b.clone()
                }),
                months,
            }
        })
        .collect();

    // Overall counts and PRs by direction
    let fwd_total: u32 = all_perfs
        .iter()
        .filter(|p| !p.is_reverse)
        .map(|p| p.laps)
        .sum();
    let rev_total: u32 = all_perfs
        .iter()
        .filter(|p| p.is_reverse)
        .map(|p| p.laps)
        .sum();

    // The trophy is the section record's, so a tie, a lone outing or a
    // direction nobody has beaten carries none.
    let record_holder = |reverse: bool| {
        let (holder, _) = crate::persistence::records::section_record_lap(perf_result, reverse)?;
        all_perfs
            .iter()
            .find(|p| p.is_reverse == reverse && p.activity_id == holder.activity_id)
    };
    let forward_pr = record_holder(false);
    let reverse_pr = record_holder(true);

    let result = crate::CalendarSummary {
        years,
        forward_pr: forward_pr.and_then(|p| to_dir_best(p, fwd_total)),
        reverse_pr: reverse_pr.and_then(|p| to_dir_best(p, rev_total)),
        section_distance,
    };
    Some(result)
}

/// What one activity did to the accepted fitness figure: the value before it,
/// the value after, and the unit both are in.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiActivityFitnessStep")]
#[serde(rename_all = "camelCase")]
pub struct ActivityFitnessStep {
    /// Unit: watt.
    pub before: f64,
    /// Unit: watt.
    pub after: f64,
    /// `"W"` for a ride's eFTP, `"m/s"` for a run's critical speed or a
    /// swim's CSS.
    pub unit: String,
    /// The pace after the step per kilometre or per 100 m, with no unit. None
    /// for a ride, and for a step that leaves the printed pace unchanged.
    pub pace_metric_text: Option<String>,
    /// The pace after the step per mile or per 100 yd, with no unit.
    pub pace_imperial_text: Option<String>,
    /// Whole seconds the printed pace gained per kilometre or per 100 m,
    /// negative when it lost them.
    pub seconds_metric: Option<i32>,
    /// Whole seconds the printed pace gained per mile or per 100 yd, negative
    /// when it lost them.
    pub seconds_imperial: Option<i32>,
}

/// The activity that moved the critical speed snapshot of `sport` dated
/// `day`: of the activities holding a point the fit was drawn through,
/// `holders`, the one dated on that day. Each holder is named by the device's
/// id or by intervals.icu's. `None` when no holder is dated that day, and when
/// more than one is, since the move cannot then be given to either.
pub(crate) fn pace_snapshot_activity(
    conn: &rusqlite::Connection,
    sport: &str,
    day: i64,
    holders: &[String],
) -> SqlResult<Option<String>> {
    let family = crate::sport::sql_list(&crate::sport::family_of(sport));
    let mut stmt = conn.prepare(&format!(
        "SELECT m.activity_id FROM activity_metrics m
         WHERE m.sport_type IN ({family}) AND m.date >= ?2 AND m.date < ?3
           AND (m.activity_id = ?1 OR m.activity_id IN (
                SELECT activity_id FROM ride_sources
                WHERE kind = ?4 AND upstream_ref = ?1))"
    ))?;
    let mut found: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    for holder in holders {
        let rows = stmt.query_map(
            params![
                holder,
                day,
                day + 86_400,
                crate::persistence::SourceKind::Intervals.as_str()
            ],
            |row| row.get::<_, String>(0),
        )?;
        for row in rows {
            found.insert(row?);
        }
    }
    let mut found = found.into_iter();
    Ok(match (found.next(), found.next()) {
        (Some(one), None) => Some(one),
        _ => None,
    })
}

/// The eFTP an activity moved and by how much, from the two fields a list row
/// and a detail body both carry. `None` for anything but a cycling activity
/// whose accepted eFTP changed, or whose figures are not finite.
pub(crate) fn eftp_step_from_fields(
    sport: Option<&str>,
    eftp: Option<f64>,
    delta: Option<f64>,
) -> Option<(f64, f64)> {
    let (eftp, delta) = (eftp?, delta?);
    (delta != 0.0
        && eftp.is_finite()
        && delta.is_finite()
        && sport.is_some_and(crate::sport::is_cycling))
    .then_some((eftp, delta))
}

/// The eFTP change a pushed or fetched detail body records, with the
/// activity's name. `None` when the body records none.
pub(crate) fn eftp_change_from_detail_body(body: &str) -> Option<(f64, f64, String)> {
    #[derive(serde::Deserialize)]
    struct Fields {
        #[serde(rename = "type")]
        sport: Option<String>,
        name: Option<String>,
        icu_rolling_ftp: Option<f64>,
        icu_rolling_ftp_delta: Option<f64>,
    }
    let fields: Fields = serde_json::from_str(body).ok()?;
    let (eftp, delta) = eftp_step_from_fields(
        fields.sport.as_deref(),
        fields.icu_rolling_ftp,
        fields.icu_rolling_ftp_delta,
    )?;
    Some((eftp, delta, fields.name.unwrap_or_default()))
}

impl PersistentEngine {
    /// Record that an activity moved the accepted eFTP, or update the marker
    /// a previous sync wrote for it.
    pub fn set_eftp_change(
        &self,
        activity_id: &str,
        date: i64,
        eftp: f64,
        delta: f64,
        activity_name: &str,
    ) -> SqlResult<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO eftp_changes
             (activity_id, date, eftp, delta, activity_name)
             VALUES (?, ?, ?, ?, ?)",
            params![activity_id, date, eftp, delta, activity_name],
        )?;
        Ok(())
    }

    /// Every activity that moved the accepted eFTP, oldest first, which is the
    /// order the fitness plot draws them in.
    pub fn eftp_changes(&self) -> Vec<crate::FfiEftpChange> {
        pooled::eftp_changes(&self.db)
    }
}

pub(crate) mod highlights;

#[cfg(test)]
#[path = "tests/eftp_change_markers.rs"]
mod eftp_change_markers;

#[cfg(test)]
#[path = "tests/derivations_tests.rs"]
mod tests;

/// Scenario: an efficiency series whose efforts scatter a few per cent either
/// side of a constant cost, and one that moves cleanly over a long season;
/// then the insight's claim, a section's newest activities against the ones
/// before them, read at a fixed day.
///
/// Expected behaviour: the series calls a direction only when the slope's 95
/// per cent interval excludes zero and the modelled change is worth calling.
/// The claim compares one effort per activity within 760 days, calls a
/// direction only past 1.25 margins and 2 % of heart rate, and is new only
/// when an effort landed in the last 28 days and the claim did not hold then.
#[cfg(test)]
#[path = "tests/efficiency_direction_tests.rs"]
mod efficiency_direction_tests;
