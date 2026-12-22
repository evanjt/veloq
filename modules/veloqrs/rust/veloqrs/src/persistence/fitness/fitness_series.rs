//! Fitness, fatigue, form and ramp rate worked out from Veloq's own loads for
//! a library with no intervals.icu account.
//!
//! The daily sum of the loads stored on the activities is folded into two
//! exponentially weighted averages, fitness over the longer time constant and
//! fatigue over the shorter, and stored as Veloq's computed wellness figures,
//! which a day shows, marked `veloq`, where no source ahead of Veloq gives a
//! load. Form is the difference of the two and is not stored. The ramp rate
//! is the week's change in fitness.
//!
//! In a library intervals.icu serves, the same fold over the imported rides it
//! does not serve is the share every read adds to the server's figures.

use chrono::{Duration, NaiveDate};
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use crate::persistence::Origin;
use crate::persistence::screens::pooled::FITNESS_FTP_LOOKBACK_DAYS;
use crate::persistence::settings::settings_keys::FITNESS_SOURCE_CHANGE;
use crate::persistence::wellness_store::{self, Computed};
use std::collections::HashMap;

/// The `source` of a day whose figures are the server's plus Veloq's share of
/// the rides intervals.icu does not serve.
pub(crate) const SOURCE_SERVER_AND_VELOQ: &str = "intervals+veloq";

/// Whether the athlete shows Veloq's own fitness, fatigue, form and ramp rate.
/// On unless the setting is `"0"`.
pub(crate) fn use_computed_figures(conn: &Connection) -> bool {
    crate::persistence::settings::setting_from(
        conn,
        crate::persistence::settings::settings_keys::USE_COMPUTED_FIGURES,
    )
    .ok()
    .flatten()
    .as_deref()
        != Some("0")
}

/// Take Veloq's own fold off a day when the athlete switched the figures off:
/// a day marked `veloq` keeps no fitness, fatigue or ramp rate. Answers
/// whether it did.
pub(crate) fn hide_veloq_fold(
    show: bool,
    source: &mut Option<String>,
    ctl: &mut Option<f64>,
    atl: &mut Option<f64>,
    ramp_rate: &mut Option<f64>,
) -> bool {
    if show || source.as_deref() != Some(Origin::Veloq.as_str()) {
        return false;
    }
    *source = None;
    *ctl = None;
    *atl = None;
    *ramp_rate = None;
    true
}

/// Whether the athlete's switch is withholding the fitness, fatigue and form
/// the series shows now: the figures are off and the newest day the series
/// holds a load for is Veloq's own, a folded or a continued day. A library
/// whose newest load is a source's stays as that source gave it.
pub(crate) fn fold_withheld(conn: &Connection) -> SqlResult<bool> {
    if use_computed_figures(conn) {
        return Ok(false);
    }
    let newest: Option<Option<String>> = conn
        .query_row(
            "SELECT source FROM wellness
              WHERE ctl IS NOT NULL OR atl IS NOT NULL
              ORDER BY date DESC LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    Ok(newest.flatten().as_deref() == Some(Origin::Veloq.as_str()))
}

/// Whether any day through `last` (every day when `None`) holds a load figure
/// a source served. Without one the series is Veloq's fold throughout, which
/// already counts every ride.
fn serves_a_day(conn: &Connection, last: Option<NaiveDate>) -> SqlResult<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM wellness_intervals
                         WHERE (?1 IS NULL OR date <= ?1)
                           AND (ctl IS NOT NULL OR atl IS NOT NULL OR ramp_rate IS NOT NULL))",
        rusqlite::params![last.map(|last| last.to_string())],
        |row| row.get(0),
    )
}

/// Days between a day and the one its ramp rate is measured against.
const RAMP_DAYS: i64 = 7;

/// Two figures this close are the same figure.
const SAME: f64 = 1e-9;

/// The share of a day's load that enters an average over `days`.
pub(crate) fn smoothing_weight(days: u32) -> f64 {
    1.0 - (-1.0 / f64::from(days)).exp()
}

/// One day of the series.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Day {
    fitness: f64,
    fatigue: f64,
    ramp_rate: f64,
}

/// The load of one day, and the part of it that counts towards fitness.
struct Load {
    all: f64,
    fitness: f64,
}

/// SQL for whether the library stores the ride keyed by `$key`. A ride with a
/// track has an `activities` row; one with none, a session with no route or an
/// indoor ride, has its body alone.
macro_rules! stored_ride_sql {
    ($key:literal) => {
        concat!(
            "(EXISTS (SELECT 1 FROM activities a WHERE a.id = ",
            $key,
            ") OR EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = ",
            $key,
            "))"
        )
    };
}
pub(crate) use stored_ride_sql;

/// Every stored ride with a load.
const ALL_FROM_WHERE: &str = concat!(
    "FROM activity_metrics m
     WHERE m.training_load >= 0
       AND ",
    stored_ride_sql!("m.activity_id")
);

/// The rides intervals.icu does not serve whose load Veloq worked out: a ride
/// Veloq scored that no connected intervals.icu holder names. A ride a holder
/// names is in the server's figures and never here, even when the holder holds
/// it back as a stub: whether a stub's load is in the server's day is not known.
fn unserved_from_where() -> String {
    format!(
        "FROM activity_metrics m
     WHERE {} AND m.training_load >= 0
       AND {}
       AND {}
       AND NOT {}",
        super::ride_metrics::veloq_scored_sql("m.activity_id"),
        stored_ride_sql!("m.activity_id"),
        crate::persistence::ride_sources::unserved_sql!("m.activity_id"),
        crate::persistence::ride_sources::named_upstream_exists_sql!("m.activity_id"),
    )
}

/// The daily loads of the activities `from_where` selects, by local date.
fn daily_loads(conn: &Connection, from_where: &str) -> SqlResult<HashMap<NaiveDate, Load>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT date(m.date, 'unixepoch'), SUM(m.training_load),
                SUM(CASE WHEN m.sport_type = 'WeightTraining' THEN 0 ELSE m.training_load END)
           {from_where}
          GROUP BY 1"
    ))?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, f64>(1)?,
            row.get::<_, f64>(2)?,
        ))
    })?;
    let mut loads = HashMap::new();
    for row in rows {
        let (date, all, fitness) = row?;
        if let Ok(date) = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
            && all.is_finite()
            && fitness.is_finite()
        {
            loads.insert(date, Load { all, fitness });
        }
    }
    Ok(loads)
}

/// The series from `first` to `last`, a day at a time, each day's time
/// constants those in effect on it. Both averages start at nothing the day
/// before `first`.
fn series(
    loads: &HashMap<NaiveDate, Load>,
    first: NaiveDate,
    last: NaiveDate,
    days: &crate::persistence::screens::FitnessDaysModel,
) -> Vec<(NaiveDate, Day)> {
    let mut out: Vec<(NaiveDate, Day)> = Vec::new();
    let (mut fitness, mut fatigue) = (0.0, 0.0);
    let mut date = first;
    while date <= last {
        let (fitness_days, fatigue_days) = days.on(date);
        let load = loads.get(&date);
        fitness += (load.map_or(0.0, |l| l.fitness) - fitness) * smoothing_weight(fitness_days);
        fatigue += (load.map_or(0.0, |l| l.all) - fatigue) * smoothing_weight(fatigue_days);
        let week_ago = out
            .len()
            .checked_sub(RAMP_DAYS as usize)
            .map_or(0.0, |i| out[i].1.fitness);
        out.push((
            date,
            Day {
                fitness,
                fatigue,
                ramp_rate: fitness - week_ago,
            },
        ));
        date += Duration::days(1);
    }
    out
}

fn same(stored: Option<f64>, computed: f64) -> bool {
    stored.is_some_and(|s| (s - computed).abs() < SAME)
}

/// The series of every stored ride's load from the first day with one
/// through `last`, where a day a source ahead of Veloq serves is not folded
/// but shown as served and starts the days after it. Answers the days Veloq
/// owns and the served days, each with its fitness and fatigue as the screens
/// read them.
///
/// A served day shows the server's figure plus the share of the rides the
/// server does not serve. A run of unserved days starts from the figure on
/// the day before it, or from nothing when there is none, and folds every
/// stored load on its days, whoever scored it. The ramp rate reads the shown
/// fitness a week before, served or folded.
fn fold_around_served(
    loads: &HashMap<NaiveDate, Load>,
    served: &HashMap<NaiveDate, wellness_store::ServedLoad>,
    share: Option<&UnservedShare>,
    first: NaiveDate,
    last: NaiveDate,
    days: &crate::persistence::screens::FitnessDaysModel,
) -> Vec<(NaiveDate, Day, bool)> {
    let shared = |date: NaiveDate| {
        share
            .and_then(|share| share.on(&date.to_string()))
            .map_or((0.0, 0.0), |day| (day.fitness, day.fatigue))
    };
    let mut shown_fitness: HashMap<NaiveDate, f64> = served
        .iter()
        .filter_map(|(date, (ctl, _))| ctl.map(|ctl| (*date, ctl + shared(*date).0)))
        .collect();
    let seed = |date: NaiveDate| {
        served.get(&date).map_or((0.0, 0.0), |(ctl, atl)| {
            let (fitness, fatigue) = shared(date);
            (ctl.unwrap_or(0.0) + fitness, atl.unwrap_or(0.0) + fatigue)
        })
    };
    let (mut fitness, mut fatigue) = seed(first - Duration::days(1));
    let mut out = Vec::new();
    let mut date = first;
    while date <= last {
        let (fitness_days, fatigue_days) = days.on(date);
        let load = loads.get(&date);
        fitness += (load.map_or(0.0, |l| l.fitness) - fitness) * smoothing_weight(fitness_days);
        fatigue += (load.map_or(0.0, |l| l.all) - fatigue) * smoothing_weight(fatigue_days);
        let served_today = served.contains_key(&date);
        if served_today {
            let (ctl, atl) = served[&date];
            let (extra_fitness, extra_fatigue) = shared(date);
            fitness = ctl.map_or(fitness, |ctl| ctl + extra_fitness);
            fatigue = atl.map_or(fatigue, |atl| atl + extra_fatigue);
        }
        let week_ago = shown_fitness
            .get(&(date - Duration::days(RAMP_DAYS)))
            .copied()
            .unwrap_or(0.0);
        shown_fitness.insert(date, fitness);
        out.push((
            date,
            Day {
                fitness,
                fatigue,
                ramp_rate: fitness - week_ago,
            },
            served_today,
        ));
        date += Duration::days(1);
    }
    out
}

/// The earliest day a load can fall on and be folded. A date before it comes
/// from a file's unset or broken clock, and folding from it would write
/// hundreds of thousands of days ahead of the real history.
fn earliest_fitness_day() -> NaiveDate {
    NaiveDate::from_ymd_opt(1970, 1, 1).unwrap_or(NaiveDate::MIN)
}

/// Fold the daily loads into Veloq's computed wellness figures from the first
/// day with a load or a served figure through `today`, in a library with a
/// load. A load dated after `today` or before 1970 is not folded, and a
/// computed day outside the folded range is removed, and answer how many days were written or
/// cleared.
///
/// Owns the computed load figures. A day a source ahead of Veloq serves holds
/// none: a figure written for it before the server gave it is removed. Every
/// other day is folded, so a library intervals.icu serves or served reads a
/// figure on the days after its last served day and before its first. A day
/// whose figures are already what the series gives is not written again. The
/// day shows the series only where no source ahead of Veloq gives a load.
/// A day a source ahead of Veloq newly serves, within the days the fitness
/// chart draws before `today`, is recorded as a fitness change for the read.
pub(crate) fn refresh(conn: &Connection, today: &str) -> SqlResult<usize> {
    let recent_from = NaiveDate::parse_from_str(today, "%Y-%m-%d")
        .ok()
        .map(|today| today - Duration::days(FITNESS_FTP_LOOKBACK_DAYS));
    let today_date = NaiveDate::parse_from_str(today, "%Y-%m-%d").ok();
    let in_window = |date: &NaiveDate| {
        *date >= earliest_fitness_day() && today_date.is_none_or(|today| *date <= today)
    };
    let mut loads = daily_loads(conn, ALL_FROM_WHERE)?;
    loads.retain(|date, _| in_window(date));
    if loads.is_empty() {
        return Ok(0);
    }
    let mut served = wellness_store::served_load(conn)?;
    served.retain(|date, _| in_window(date));
    let Some(first) = loads.keys().chain(served.keys()).min().copied() else {
        return Ok(0);
    };
    let newest = loads
        .keys()
        .chain(served.keys())
        .max()
        .copied()
        .unwrap_or(first);
    let last = today_date.map_or(newest, |today| today.max(newest));
    let share = UnservedShare::read(conn, &last.to_string())?;
    let days = fold_around_served(
        &loads,
        &served,
        share.as_ref(),
        first,
        last,
        &crate::persistence::screens::FitnessDaysModel::read(conn),
    );
    let held = wellness_store::computed_load(conn, &first.to_string(), &last.to_string())?;
    let mut owed: Vec<(String, Computed)> = Vec::new();
    let mut now_served: Vec<String> = Vec::new();
    let mut moved: Vec<NaiveDate> = Vec::new();
    for (date, day, served) in &days {
        let key = date.to_string();
        let stored = held.get(&key);
        if *served {
            if stored.is_some_and(|(ctl, atl, ramp)| ctl.or(*atl).or(*ramp).is_some()) {
                if recent_from.is_some_and(|from| *date >= from) {
                    moved.push(*date);
                }
                now_served.push(key);
            }
        } else if !stored.is_some_and(|(ctl, atl, ramp)| {
            same(*ctl, day.fitness) && same(*atl, day.fatigue) && same(*ramp, day.ramp_rate)
        }) {
            owed.push((
                key,
                Computed::Load {
                    ctl: day.fitness,
                    atl: day.fatigue,
                    ramp_rate: day.ramp_rate,
                },
            ));
        }
    }
    wellness_store::write_computed_days(conn, &owed)?;
    now_served.extend(wellness_store::computed_load_outside(
        conn,
        &first.to_string(),
        &last.to_string(),
    )?);
    wellness_store::clear_computed_load(conn, &now_served)?;
    record_source_change(conn, &moved)?;
    Ok(owed.len() + now_served.len())
}

/// The fitness change a read carries: the first and last day of the recent
/// fitness that moved from Veloq's figures to intervals.icu's, until the
/// athlete acknowledges it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct SourceChange {
    pub(crate) first: String,
    pub(crate) last: String,
}

/// The change not yet acknowledged, if any.
pub(crate) fn source_change(conn: &Connection) -> SqlResult<Option<SourceChange>> {
    let stored = crate::persistence::settings::setting_from(conn, FITNESS_SOURCE_CHANGE)?;
    Ok(stored.and_then(|value| {
        let (first, last) = value.split_once(' ')?;
        Some(SourceChange {
            first: first.to_owned(),
            last: last.to_owned(),
        })
    }))
}

/// Record the days that just moved, widening a change the athlete has not
/// acknowledged yet, so the read carries one window until it is cleared.
fn record_source_change(conn: &Connection, days: &[NaiveDate]) -> SqlResult<()> {
    let (Some(first), Some(last)) = (days.iter().min(), days.iter().max()) else {
        return Ok(());
    };
    let (first, last) = match source_change(conn)? {
        Some(carried) => (
            carried.first.min(first.to_string()),
            carried.last.max(last.to_string()),
        ),
        None => (first.to_string(), last.to_string()),
    };
    conn.execute(
        "INSERT INTO settings (key, value, updated_at)
         VALUES (?1, ?2, strftime('%s', 'now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value,
                                        updated_at = excluded.updated_at",
        params![FITNESS_SOURCE_CHANGE, format!("{first} {last}")],
    )?;
    Ok(())
}

/// The fitness, fatigue and ramp rate of the imported rides intervals.icu does
/// not serve, in a library it serves.
///
/// The fold is linear in the loads at fixed time constants, so a day's figures
/// over every ride are the server's figures plus the fold of the unserved
/// loads alone, started at nothing the day before the first of them. Nothing
/// is stored: the server's rows stay as served, and every read adds the share
/// through [`UnservedShare::add`].
pub(crate) struct UnservedShare {
    first: NaiveDate,
    days: Vec<Day>,
}

impl UnservedShare {
    /// The share from the first unserved ride through `last`, the newest day
    /// the caller reads. `None` when there is no such ride, and when no day in
    /// that window is served, whose own fold already counts every ride.
    pub(crate) fn read(conn: &Connection, last: &str) -> SqlResult<Option<Self>> {
        if !use_computed_figures(conn) {
            return Ok(None);
        }
        let loads = daily_loads(conn, &unserved_from_where())?;
        let Some(first) = loads.keys().min().copied() else {
            return Ok(None);
        };
        let Ok(last) = NaiveDate::parse_from_str(last, "%Y-%m-%d") else {
            return Ok(None);
        };
        if last < first || !serves_a_day(conn, Some(last))? {
            return Ok(None);
        }
        let days = series(
            &loads,
            first,
            last,
            &crate::persistence::screens::FitnessDaysModel::read(conn),
        )
        .into_iter()
        .map(|(_, day)| day)
        .collect();
        Ok(Some(Self { first, days }))
    }

    /// [`Self::read`] for a reader that cannot fail: a share that cannot be
    /// read leaves the server's figures as they are, and says so in the log.
    pub(crate) fn read_or_none(conn: &Connection, last: &str) -> Option<Self> {
        Self::read(conn, last).unwrap_or_else(|error| {
            log::warn!("veloqrs: [fitness] unserved share read failed: {error}");
            None
        })
    }

    fn on(&self, date: &str) -> Option<Day> {
        let date = NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;
        let offset = usize::try_from((date - self.first).num_days()).ok()?;
        self.days.get(offset).copied()
    }

    /// A day's figures as the screens read them: the server's figure of
    /// `date` plus the share on it. A figure the server did not give stays
    /// absent, and a day marked `veloq` is Veloq's own fold, which already
    /// holds every ride.
    ///
    /// Answers whether the day now holds the share, which the day's `source`
    /// then says.
    pub(crate) fn add(
        &self,
        date: &str,
        source: Option<&str>,
        ctl: &mut Option<f64>,
        atl: &mut Option<f64>,
        ramp_rate: &mut Option<f64>,
    ) -> bool {
        if source == Some(Origin::Veloq.as_str()) {
            return false;
        }
        let Some(share) = self.on(date) else {
            return false;
        };
        let mut added = false;
        for (figure, part) in [
            (ctl, share.fitness),
            (atl, share.fatigue),
            (ramp_rate, share.ramp_rate),
        ] {
            if let Some(figure) = figure.as_mut() {
                *figure += part;
                added = true;
            }
        }
        added
    }
}

/// Clear the carried fitness change: the athlete has seen it. A change that
/// moves later is recorded again.
pub(crate) fn acknowledge_source_change(conn: &Connection) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM settings WHERE key = ?1",
        params![FITNESS_SOURCE_CHANGE],
    )?;
    Ok(())
}

/// How many rides the unserved share holds: zero while no day is served,
/// whose own fold counts every ride.
pub(crate) fn rides_in_share(conn: &Connection) -> SqlResult<u32> {
    let rides: u32 = conn.query_row(
        &format!(
            "SELECT COUNT(DISTINCT m.activity_id) {}",
            unserved_from_where()
        ),
        [],
        |row| row.get(0),
    )?;
    if rides == 0 || !use_computed_figures(conn) || !serves_a_day(conn, None)? {
        return Ok(0);
    }
    Ok(rides)
}

#[cfg(test)]
#[path = "tests/fitness_series.rs"]
mod tests;
