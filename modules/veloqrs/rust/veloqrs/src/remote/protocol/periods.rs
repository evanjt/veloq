//! `fitness.periods`: any two windows set against each other, the totals and
//! each sport family, every move judged by the trend table.
//!
//! The judgement is [`crate::persistence::screens::stat_trend`], the one the
//! summary card uses, so an arrow here never disagrees with an arrow there.

use super::{bad, params, to_result};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// An inclusive window of wall-clock seconds.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPeriodWindow {
    /// Unit: epoch_second.
    pub start_ts: f64,
    /// Unit: epoch_second.
    pub end_ts: f64,
}

/// What `fitness.periods` is asked: two windows, and the sport families to
/// report, where none named means every family with activity in either window.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPeriodsAsk {
    pub current: FfiLinkPeriodWindow,
    pub previous: FfiLinkPeriodWindow,
    #[serde(default)]
    pub sport_families: Vec<String>,
}

/// One window's totals.
#[derive(Debug, Clone, Default, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPeriodTotals {
    /// Unit: count.
    pub count: u32,
    /// Unit: second.
    pub duration: f64,
    /// Unit: metre.
    pub distance: f64,
    /// Unit: metre.
    pub climb: f64,
    /// The recorded loads summed, an activity with none adding nothing.
    /// Unit: tss.
    pub load: f64,
    /// How many of `count` carry no recorded load.
    /// Unit: count.
    pub loadless_count: u32,
}

/// Two windows' totals and the move between them.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPeriodComparison {
    pub current: FfiLinkPeriodTotals,
    pub previous: FfiLinkPeriodTotals,
    pub count: Option<crate::FfiStatTrend>,
    pub duration: Option<crate::FfiStatTrend>,
    pub distance: Option<crate::FfiStatTrend>,
    pub climb: Option<crate::FfiStatTrend>,
    pub load: Option<crate::FfiStatTrend>,
}

/// One sport family's comparison.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFamilyComparison {
    pub family: String,
    pub current: FfiLinkPeriodTotals,
    pub previous: FfiLinkPeriodTotals,
    pub count: Option<crate::FfiStatTrend>,
    pub duration: Option<crate::FfiStatTrend>,
    pub distance: Option<crate::FfiStatTrend>,
    pub climb: Option<crate::FfiStatTrend>,
    pub load: Option<crate::FfiStatTrend>,
}

/// Fitness, fatigue and form on a window's last day, as the screens print them.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWindowForm {
    /// Unit: iso_date.
    pub date: String,
    /// Unit: tss.
    pub fitness: Option<f64>,
    /// Unit: tss.
    pub fatigue: Option<f64>,
    /// Fitness less fatigue.
    /// Unit: tss.
    pub form: Option<f64>,
}

/// What `fitness.periods` answers.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPeriods {
    pub total: FfiLinkPeriodComparison,
    pub families: Vec<FfiLinkFamilyComparison>,
    pub current_coverage: crate::RangeCoverage,
    pub previous_coverage: crate::RangeCoverage,
    pub current_form: Option<FfiLinkWindowForm>,
    pub previous_form: Option<FfiLinkWindowForm>,
}

/// The windows as whole seconds, refused when one ends before it starts or is
/// not a number.
pub(super) fn check(ask: &FfiLinkPeriodsAsk) -> Result<[(i64, i64); 2], String> {
    let one = |w: &FfiLinkPeriodWindow| {
        if !w.start_ts.is_finite() || !w.end_ts.is_finite() {
            return Err(bad("a window edge is not a number"));
        }
        if w.end_ts < w.start_ts {
            return Err(bad("a window ends before it starts"));
        }
        Ok((
            crate::ffi_types::int_from_wire(w.start_ts),
            crate::ffi_types::int_from_wire(w.end_ts),
        ))
    };
    Ok([one(&ask.current)?, one(&ask.previous)?])
}

pub(super) fn fitness_periods(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkPeriodsAsk = params(ask)?;
    check(&ask)?;
    let periods = compare(conn, &ask).map_err(|error| error.to_string())?;
    to_result(&periods)
}

/// Every family's totals in one window, and the sum of them.
fn window_totals(
    conn: &Connection,
    (start, end): (i64, i64),
) -> rusqlite::Result<BTreeMap<String, FfiLinkPeriodTotals>> {
    let mut stmt = conn.prepare(
        "SELECT sport_type, COUNT(*), COALESCE(SUM(moving_time), 0),
                COALESCE(SUM(distance), 0), COALESCE(SUM(elevation_gain), 0),
                COALESCE(SUM(training_load), 0),
                COALESCE(SUM(training_load IS NULL), 0)
         FROM activity_metrics WHERE date BETWEEN ?1 AND ?2 GROUP BY sport_type",
    )?;
    let rows = stmt.query_map(rusqlite::params![start, end], |row| {
        Ok((
            row.get::<_, String>(0)?,
            FfiLinkPeriodTotals {
                count: row.get::<_, i64>(1)? as u32,
                duration: row.get(2)?,
                distance: row.get(3)?,
                climb: row.get(4)?,
                load: row.get(5)?,
                loadless_count: row.get::<_, i64>(6)? as u32,
            },
        ))
    })?;
    let mut families: BTreeMap<String, FfiLinkPeriodTotals> = BTreeMap::new();
    for row in rows {
        let (sport, totals) = row?;
        let family = families
            .entry(crate::sport::sport_family_key(&sport))
            .or_default();
        family.count += totals.count;
        family.duration += totals.duration;
        family.distance += totals.distance;
        family.climb += totals.climb;
        family.load += totals.load;
        family.loadless_count += totals.loadless_count;
    }
    Ok(families)
}

fn sum(families: &BTreeMap<String, FfiLinkPeriodTotals>) -> FfiLinkPeriodTotals {
    families
        .values()
        .fold(FfiLinkPeriodTotals::default(), |mut all, one| {
            all.count += one.count;
            all.duration += one.duration;
            all.distance += one.distance;
            all.climb += one.climb;
            all.load += one.load;
            all.loadless_count += one.loadless_count;
            all
        })
}

/// The five moves, judged as the summary card judges its four: hours to the
/// tenth, distance in kilometres, climb and load in whole points. Each is
/// absent when `judged` is false, and the load also when the two windows'
/// shares of activities with no load differ too much to compare.
fn moves(
    current: &FfiLinkPeriodTotals,
    previous: &FfiLinkPeriodTotals,
    judged: bool,
) -> [Option<crate::FfiStatTrend>; 5] {
    use crate::persistence::screens::stat_trend;
    if !judged {
        return [None, None, None, None, None];
    }
    let hours = |t: &FfiLinkPeriodTotals| (t.duration / 3600.0 * 10.0).round() / 10.0;
    let (count, prev_count) = (f64::from(current.count), f64::from(previous.count));
    let (km, prev_km) = (current.distance / 1000.0, previous.distance / 1000.0);
    let (climb, prev_climb) = (current.climb.round(), previous.climb.round());
    let (load, prev_load) = (current.load.round(), previous.load.round());
    [
        stat_trend("weekCount", (count, prev_count), count, prev_count),
        stat_trend(
            "weekHours",
            (hours(current), hours(previous)),
            current.duration,
            previous.duration,
        ),
        stat_trend("weekDistance", (km, prev_km), km, prev_km),
        stat_trend("weekClimb", (climb, prev_climb), climb, prev_climb),
        if crate::persistence::screens::loadless_shares_comparable(
            (current.count, current.loadless_count),
            (previous.count, previous.loadless_count),
        ) {
            stat_trend("weekTss", (load, prev_load), load, prev_load)
        } else {
            None
        },
    ]
}

/// The form on the last day of a window, from the wellness row stored for it.
fn form_on_last_day(conn: &Connection, end: i64) -> Option<FfiLinkWindowForm> {
    let date = chrono::DateTime::from_timestamp(end, 0)?
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let row = crate::persistence::wellness::pooled::wellness_days(conn, &date, &date)
        .ok()?
        .into_iter()
        .next()?;
    let whole = |load: Option<f64>| load.filter(|v| v.is_finite()).map(f64::round);
    Some(FfiLinkWindowForm {
        fitness: whole(row.ctl),
        fatigue: whole(row.atl),
        form: crate::form::form_in_unit(row.ctl, row.atl, false),
        date,
    })
}

/// Two windows set against each other. The windows are inclusive and already
/// checked, see [`check`].
///
/// No move is judged while either window is not fully on the device, and a
/// family with no activity in one window has none either, since a total
/// against nothing is not a change.
pub(crate) fn compare(
    conn: &Connection,
    ask: &FfiLinkPeriodsAsk,
) -> rusqlite::Result<FfiLinkPeriods> {
    use crate::persistence::activities::pooled::period_coverage;
    let [current_window, previous_window] = check(ask).unwrap_or_default();
    let current = window_totals(conn, current_window)?;
    let previous = window_totals(conn, previous_window)?;
    let current_coverage = period_coverage(conn, current_window.0, current_window.1);
    let previous_coverage = period_coverage(conn, previous_window.0, previous_window.1);
    let whole = current_coverage != crate::RangeCoverage::NotFetched
        && previous_coverage != crate::RangeCoverage::NotFetched;

    let (all_now, all_before) = (sum(&current), sum(&previous));
    let [count, duration, distance, climb, load] = moves(&all_now, &all_before, whole);

    let mut names: Vec<String> = current.keys().chain(previous.keys()).cloned().collect();
    names.sort_unstable();
    names.dedup();
    let families = names
        .into_iter()
        .filter(|name| {
            ask.sport_families.is_empty() || ask.sport_families.iter().any(|f| f == name)
        })
        .map(|name| {
            let now = current.get(&name).cloned().unwrap_or_default();
            let before = previous.get(&name).cloned().unwrap_or_default();
            let in_both = now.count > 0 && before.count > 0;
            let [count, duration, distance, climb, load] = moves(&now, &before, whole && in_both);
            FfiLinkFamilyComparison {
                family: name,
                current: now,
                previous: before,
                count,
                duration,
                distance,
                climb,
                load,
            }
        })
        .collect();

    Ok(FfiLinkPeriods {
        total: FfiLinkPeriodComparison {
            current: all_now,
            previous: all_before,
            count,
            duration,
            distance,
            climb,
            load,
        },
        families,
        current_coverage,
        previous_coverage,
        current_form: form_on_last_day(conn, current_window.1),
        previous_form: form_on_last_day(conn, previous_window.1),
    })
}

#[cfg(test)]
#[path = "../tests/periods.rs"]
mod tests;
