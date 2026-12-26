//! Fitness derivations: trends, aggregates, calendars, highlights.
//!
//! Built on top of stored activity metrics and section performances. Nothing
//! here mutates persisted state: the pace history is written by the curve
//! store when a sync stores a pace curve.

use chrono::{DateTime, Datelike};
use rusqlite::{OptionalExtension, Result as SqlResult, params};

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

pub(crate) mod pooled;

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
        let result = calendar_from(
            &perf_result,
            crate::persistence::sections::ranking::wall_now(),
        );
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
    now: i64,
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

    let is_recent = |holder: Option<&DirPerf>| {
        holder.is_some_and(|p| {
            crate::persistence::records::is_recent_record(
                p.activity_date as f64,
                now,
                crate::persistence::records::RECENT_RECORD_WINDOW_DAYS,
            )
        })
    };
    let forward_best = forward_pr.and_then(|p| to_dir_best(p, fwd_total));
    let reverse_best = reverse_pr.and_then(|p| to_dir_best(p, rev_total));
    let result = crate::CalendarSummary {
        years,
        forward_pr_is_recent: forward_best.is_some() && is_recent(forward_pr),
        reverse_pr_is_recent: reverse_best.is_some() && is_recent(reverse_pr),
        forward_pr: forward_best,
        reverse_pr: reverse_best,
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
    /// Unit: second.
    pub seconds_metric: Option<i32>,
    /// Whole seconds the printed pace gained per mile or per 100 yd, negative
    /// when it lost them.
    /// Unit: second.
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
        let held: Option<f64> = self
            .db
            .query_row(
                "SELECT eftp FROM eftp_changes WHERE activity_id = ?",
                params![activity_id],
                |row| row.get(0),
            )
            .optional()?;
        self.db.execute(
            "INSERT OR REPLACE INTO eftp_changes
             (activity_id, date, eftp, delta, activity_name)
             VALUES (?, ?, ?, ?, ?)",
            params![activity_id, date, eftp, delta, activity_name],
        )?;
        if let Some(held) = held.filter(|held| held.round() != eftp.round()) {
            crate::persistence::activity::history::write_on(
                &self.db,
                None,
                &crate::persistence::activity::history::Change {
                    activity_id: activity_id.to_string(),
                    event: "figure_changed".to_string(),
                    field: Some("eftp".to_string()),
                    before_value: Some(format!("{}", held.round())),
                    after_value: Some(format!("{}", eftp.round())),
                    source: Some("intervals".to_string()),
                    actor: Some("sync".to_string()),
                    details: Some(serde_json::json!({"cause": "source_sent", "unit": "W"})),
                    ..Default::default()
                },
            )?;
        }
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
