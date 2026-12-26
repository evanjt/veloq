//! Turns the vitals a phone health store holds into one record per day and
//! stores them as the platform's days.
//!
//! A day is the local calendar day of the reading. A night of sleep belongs to
//! the day it ends, and what was slept is summed, with time two sources both
//! recorded counted once. HRV is the day's mean, stored with the method the
//! store measures by, so RMSSD and SDNN are never compared. Resting heart rate
//! is the day's last reading, body mass the day's last weighing, and steps
//! are the day's counts summed.
//!
//! The watermark moves to the day after the last day composed, and never past
//! today, which can still gain readings. The reader starts a trailing window
//! before it, so a day composed again replaces the platform's earlier write of
//! it, and a read reaches a day before the first day it keeps, so a night that
//! ends on that day is whole. A read of a long history may come in pages: a
//! page keeps the days before its last, reading a day past them, and the next
//! page keeps from that day, so a night at the edge of two pages is whole in
//! the page that keeps its day, and no day is written from part of its read.
//!
//! A store that names no zone for a reading gives the phone's zone at the time
//! of the read, so a day read again after a flight would be cut by another
//! zone and its readings would move a day. The reader keeps the offset each
//! day was first cut by, and a reading falls on the held day its instant lies
//! in under that day's offset. A day not yet held is cut by the offset of its
//! earliest reading and held from then on.

use std::collections::BTreeMap;
use std::collections::HashMap;

use rusqlite::Result as SqlResult;

use super::PersistentEngine;
use super::library::sources::FfiSourceKind;
use super::wellness::{HealthPlatformDay, HealthReadCoverage};

/// A silence this long between two asleep stages ends the night.
const NIGHT_GAP_SECS: f64 = 3.0 * 3600.0;

/// Offsets run from -12 h to +14 h, so a held day lies at most two days from
/// the day a reading's own offset names.
const NEIGHBOURS: [i64; 5] = [0, -1, 1, -2, 2];

/// A reading of one vital, with the offset of the place it was taken.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiHealthPlatformReading")]
pub struct HealthPlatformReading {
    /// Unix seconds.
    pub unix: f64,
    pub value: f64,
    pub utc_offset_secs: f64,
    /// The local day the store already summed this reading into, which is its
    /// day when given.
    pub date: Option<String>,
}

/// An interval asleep.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiHealthPlatformSleep")]
pub struct HealthPlatformSleep {
    pub start_unix: f64,
    pub end_unix: f64,
    pub utc_offset_secs: f64,
    /// When the night this belongs to ended. Absent, the intervals with less
    /// than three hours between them are one night, ending with the last.
    pub night_end_unix: Option<f64>,
}

/// Days cut by one zone: every day from `from` to `to`, both included.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWellnessZoneRun")]
pub struct WellnessZoneRun {
    pub from: String,
    pub to: String,
    pub utc_offset_secs: f64,
}

/// One read of a health store's vitals, as the store gave them.
#[derive(Debug, Clone, Default, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiHealthPlatformReadings")]
pub struct HealthPlatformReadings {
    /// Beats per minute.
    pub resting_hr: Vec<HealthPlatformReading>,
    /// Milliseconds, measured by `hrv_method`.
    pub hrv: Vec<HealthPlatformReading>,
    /// Kilograms.
    pub body_mass: Vec<HealthPlatformReading>,
    pub sleep: Vec<HealthPlatformSleep>,
    /// Step counts; the counts of one local day are summed.
    pub steps: Vec<HealthPlatformReading>,
    /// `rmssd` or `sdnn`.
    pub hrv_method: String,
    /// The zone each day already read was cut by.
    pub zones: Vec<WellnessZoneRun>,
    /// The first day kept, YYYY-MM-DD; every day from the first composed when
    /// absent. The read starts a day before it.
    pub since_date: Option<String>,
    /// The first day not kept, YYYY-MM-DD; every day to the last composed when
    /// absent. A page that is not the last stops here, the read reaching a
    /// day past it, and the next page keeps from this day.
    pub until_date: Option<String>,
    /// The first day not yet read before this read, YYYY-MM-DD.
    pub watermark: Option<String>,
    /// Today's local date, YYYY-MM-DD, past which the watermark never moves.
    pub today: String,
    /// The figure types the read asked the store for: `hrv`, `restingHr`,
    /// `weight`, `sleep` or `steps`. A covered figure the read does not give
    /// on a covered day is one the store no longer holds, so the platform's
    /// stored figure is cleared. None listed, nothing is cleared.
    pub scope_kinds: Vec<String>,
    /// The first day the read can see when it reads whole; the beginning when
    /// absent.
    pub scope_earliest: Option<String>,
}

/// What a read stored, and what the reader holds after it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiHealthPlatformStored")]
pub struct HealthPlatformStored {
    /// The dates whose shown day changed.
    pub changed: Vec<String>,
    /// The watermark to hold now; absent, the held one stays.
    pub watermark: Option<String>,
    /// The zones to hold now, with the days this read held for the first time;
    /// absent, the held ones stay.
    pub zones: Option<Vec<WellnessZoneRun>>,
}

/// The days of one read, and the reader's state after it, before any write.
#[derive(Debug, Clone, PartialEq)]
pub struct ComposedDays {
    /// Oldest first, from `since_date` on.
    pub days: Vec<HealthPlatformDay>,
    pub watermark: Option<String>,
    pub zones: Option<Vec<WellnessZoneRun>>,
}

fn moved(date: chrono::NaiveDate, days: i64) -> Option<String> {
    let moved = date.checked_add_signed(chrono::TimeDelta::try_days(days)?)?;
    Some(moved.format("%Y-%m-%d").to_string())
}

/// The local date of an instant, or `None` when the instant is not a number
/// or lies outside the calendar.
fn local_date(unix: f64, utc_offset_secs: f64) -> Option<String> {
    let local = unix + utc_offset_secs;
    if !local.is_finite() {
        return None;
    }
    let epoch = chrono::NaiveDate::from_ymd_opt(1970, 1, 1)?;
    moved(epoch, (local / 86_400.0).floor() as i64)
}

/// `date` moved by `days`. A date that does not parse, or would leave the
/// calendar, stays as it is.
fn shift_date(date: &str, days: i64) -> String {
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .ok()
        .and_then(|d| moved(d, days))
        .unwrap_or_else(|| date.to_string())
}

fn held_offset(runs: &[WellnessZoneRun], date: &str) -> Option<f64> {
    runs.iter()
        .find(|run| run.from.as_str() <= date && date <= run.to.as_str())
        .map(|run| run.utc_offset_secs)
}

/// Cuts readings into days by the held zones, and keeps, for each day not held,
/// the offset of its earliest reading, which is the zone it is held by after.
struct DayCutter<'a> {
    runs: &'a [WellnessZoneRun],
    /// Each day not held, with its earliest reading's instant and offset.
    fresh: HashMap<String, (f64, f64)>,
}

impl<'a> DayCutter<'a> {
    fn new(runs: &'a [WellnessZoneRun]) -> Self {
        Self {
            runs,
            fresh: HashMap::new(),
        }
    }

    /// The day of a reading; `given` is a day the store already cut it into.
    fn day(&mut self, unix: f64, utc_offset_secs: f64, given: Option<&str>) -> Option<String> {
        let date = match given {
            Some(date) => date.to_string(),
            None => self.held_day(unix, utc_offset_secs)?,
        };
        if held_offset(self.runs, &date).is_none() {
            let earlier = self.fresh.get(&date).is_some_and(|&(seen, _)| seen <= unix);
            if !earlier {
                self.fresh.insert(date.clone(), (unix, utc_offset_secs));
            }
        }
        Some(date)
    }

    fn held_day(&self, unix: f64, utc_offset_secs: f64) -> Option<String> {
        let own = local_date(unix, utc_offset_secs)?;
        if self.runs.is_empty() {
            return Some(own);
        }
        for step in NEIGHBOURS {
            let date = if step == 0 {
                own.clone()
            } else {
                shift_date(&own, step)
            };
            if let Some(held) = held_offset(self.runs, &date)
                && local_date(unix, held).as_deref() == Some(date.as_str())
            {
                return Some(date);
            }
        }
        Some(own)
    }

    /// The held runs with the days of `dates` this read held for the first
    /// time. Neighbouring runs of one offset join, across days that hold
    /// nothing.
    fn runs_with<'d>(&self, dates: impl Iterator<Item = &'d str>) -> Vec<WellnessZoneRun> {
        let added = dates.filter_map(|date| {
            self.fresh.get(date).map(|&(_, offset)| WellnessZoneRun {
                from: date.to_string(),
                to: date.to_string(),
                utc_offset_secs: offset,
            })
        });
        let mut all: Vec<WellnessZoneRun> = self.runs.iter().cloned().chain(added).collect();
        all.sort_by(|a, b| a.from.cmp(&b.from));
        let mut joined: Vec<WellnessZoneRun> = Vec::new();
        for run in all {
            match joined.last_mut() {
                Some(last) if last.utc_offset_secs == run.utc_offset_secs => {
                    if run.to > last.to {
                        last.to = run.to;
                    }
                }
                _ => joined.push(run),
            }
        }
        joined
    }
}

/// The readings of each day, each day's in time order, read order kept on a tie.
fn by_day(
    list: &[HealthPlatformReading],
    cut: &mut DayCutter<'_>,
) -> BTreeMap<String, Vec<HealthPlatformReading>> {
    let mut days: BTreeMap<String, Vec<HealthPlatformReading>> = BTreeMap::new();
    for r in list {
        if !r.value.is_finite() || !r.unix.is_finite() {
            continue;
        }
        let Some(date) = cut.day(r.unix, r.utc_offset_secs, r.date.as_deref()) else {
            continue;
        };
        days.entry(date).or_default().push(r.clone());
    }
    for group in days.values_mut() {
        group.sort_by(|a, b| a.unix.total_cmp(&b.unix));
    }
    days
}

/// Gives each interval that names no night end the end of its night: intervals
/// whose gap to the one before is under `NIGHT_GAP_SECS` are one night, as the
/// stages a watch writes are, so a stage that ends before midnight is filed
/// with the rest of the night and not on the day before.
fn nights_ended(list: Vec<HealthPlatformSleep>) -> Vec<HealthPlatformSleep> {
    let (mut out, mut bare): (Vec<_>, Vec<_>) =
        list.into_iter().partition(|s| s.night_end_unix.is_some());
    bare.sort_by(|a, b| a.start_unix.total_cmp(&b.start_unix));
    let close = |group: &mut Vec<HealthPlatformSleep>, out: &mut Vec<HealthPlatformSleep>| {
        // The first interval with the latest end closes the night.
        let mut last = 0;
        for (i, s) in group.iter().enumerate() {
            if s.end_unix > group[last].end_unix {
                last = i;
            }
        }
        let (end, offset) = (group[last].end_unix, group[last].utc_offset_secs);
        for s in group.drain(..) {
            out.push(HealthPlatformSleep {
                night_end_unix: Some(end),
                utc_offset_secs: offset,
                ..s
            });
        }
    };
    let mut group: Vec<HealthPlatformSleep> = Vec::new();
    let mut group_end = f64::NEG_INFINITY;
    for s in bare {
        if !group.is_empty() && s.start_unix - group_end >= NIGHT_GAP_SECS {
            close(&mut group, &mut out);
        }
        group_end = if group.is_empty() {
            s.end_unix
        } else {
            group_end.max(s.end_unix)
        };
        group.push(s);
    }
    if !group.is_empty() {
        close(&mut group, &mut out);
    }
    out
}

/// An asleep block with the night it belongs to.
struct SleepBlock {
    start_unix: f64,
    end_unix: f64,
    night_end_unix: f64,
    utc_offset_secs: f64,
}

/// The asleep intervals with their overlaps merged, so samples one night holds
/// from two sources count once. Intervals that only touch stay apart, so the
/// stages of one source keep summing. A merged block belongs to the latest
/// night end among its intervals, with that interval's offset.
fn sleep_blocks(list: &[HealthPlatformSleep]) -> Vec<SleepBlock> {
    let mut valid = nights_ended(
        list.iter()
            .filter(|s| {
                let secs = s.end_unix - s.start_unix;
                secs.is_finite() && secs > 0.0
            })
            .cloned()
            .collect(),
    );
    valid.sort_by(|a, b| a.start_unix.total_cmp(&b.start_unix));
    let mut blocks: Vec<SleepBlock> = Vec::new();
    for s in valid {
        let night_end_unix = s.night_end_unix.unwrap_or(s.end_unix);
        match blocks.last_mut() {
            Some(last) if s.start_unix < last.end_unix => {
                last.end_unix = last.end_unix.max(s.end_unix);
                if night_end_unix > last.night_end_unix {
                    last.night_end_unix = night_end_unix;
                    last.utc_offset_secs = s.utc_offset_secs;
                }
            }
            _ => blocks.push(SleepBlock {
                start_unix: s.start_unix,
                end_unix: s.end_unix,
                night_end_unix,
                utc_offset_secs: s.utc_offset_secs,
            }),
        }
    }
    blocks
}

fn empty_day(date: &str) -> HealthPlatformDay {
    HealthPlatformDay {
        date: date.to_string(),
        hrv: None,
        hrv_method: None,
        resting_hr: None,
        weight: None,
        sleep_secs: None,
        steps: None,
    }
}

fn day_of<'m>(
    days: &'m mut BTreeMap<String, HealthPlatformDay>,
    date: &str,
) -> &'m mut HealthPlatformDay {
    days.entry(date.to_string())
        .or_insert_with(|| empty_day(date))
}

/// The days a read holds from `since_date` to before `until_date`, oldest
/// first, with the watermark and the zones the reader holds after storing them.
pub fn compose_days(readings: &HealthPlatformReadings) -> ComposedDays {
    let mut cut = DayCutter::new(&readings.zones);
    let mut days: BTreeMap<String, HealthPlatformDay> = BTreeMap::new();
    for (date, group) in by_day(&readings.resting_hr, &mut cut) {
        day_of(&mut days, &date).resting_hr = group.last().map(|r| r.value);
    }
    for (date, group) in by_day(&readings.body_mass, &mut cut) {
        day_of(&mut days, &date).weight = group.last().map(|r| r.value);
    }
    for (date, group) in by_day(&readings.hrv, &mut cut) {
        let day = day_of(&mut days, &date);
        let sum: f64 = group.iter().fold(0.0, |sum, r| sum + r.value);
        day.hrv = Some(sum / group.len() as f64);
        day.hrv_method = Some(readings.hrv_method.clone());
    }
    for (date, group) in by_day(&readings.steps, &mut cut) {
        day_of(&mut days, &date).steps = Some(group.iter().fold(0.0, |sum, r| sum + r.value));
    }
    let mut slept: BTreeMap<String, f64> = BTreeMap::new();
    for block in sleep_blocks(&readings.sleep) {
        let Some(date) = cut.day(block.night_end_unix, block.utc_offset_secs, None) else {
            continue;
        };
        *slept.entry(date).or_insert(0.0) += block.end_unix - block.start_unix;
    }
    for (date, secs) in slept {
        day_of(&mut days, &date).sleep_secs = Some(crate::WholeNumber(secs.round() as i64));
    }
    let since = readings.since_date.as_deref();
    let until = readings.until_date.as_deref();
    let days: Vec<HealthPlatformDay> = days
        .into_values()
        .filter(|d| since.is_none_or(|since| d.date.as_str() >= since))
        .filter(|d| until.is_none_or(|until| d.date.as_str() < until))
        .collect();
    let Some(last) = days.last().map(|d| d.date.clone()) else {
        return ComposedDays {
            days,
            watermark: None,
            zones: None,
        };
    };
    let after = shift_date(&last, 1);
    let next = if after < readings.today {
        after
    } else {
        readings.today.clone()
    };
    // The trailing window never moves the watermark back.
    let watermark = match readings.watermark.as_deref() {
        Some(held) if next.as_str() <= held => None,
        _ => Some(next),
    };
    let first_held = days.iter().any(|d| cut.fresh.contains_key(&d.date));
    let zones = first_held.then(|| cut.runs_with(days.iter().map(|d| d.date.as_str())));
    ComposedDays {
        days,
        watermark,
        zones,
    }
}

impl PersistentEngine {
    /// Compose the days of one read of a health store and store them as the
    /// platform `kind`'s days, each figure replacing the platform's stored
    /// figure of that day. Returns the dates whose shown day changed, with the
    /// watermark and the zones the reader holds after the write. A failed
    /// write returns neither, so the read is made again.
    pub fn store_health_platform_readings(
        &mut self,
        kind: FfiSourceKind,
        readings: &HealthPlatformReadings,
    ) -> SqlResult<HealthPlatformStored> {
        let composed = compose_days(readings);
        // The coverage ends on the later of today and the last day composed,
        // and is honoured with no days, since a read that finds nothing is the
        // store saying every covered figure is gone.
        let floor = readings.since_date.as_deref().unwrap_or("1970-01-01");
        let from = match readings.scope_earliest.as_deref() {
            Some(earliest) if earliest > floor => earliest,
            _ => floor,
        };
        let before_until = readings.until_date.as_deref().map(|u| shift_date(u, -1));
        let to = match (&before_until, composed.days.last()) {
            // A page covers only the days it keeps, so the next page's days are not cleared.
            (Some(day), _) => day.as_str(),
            (None, Some(last)) if last.date > readings.today => last.date.as_str(),
            _ => readings.today.as_str(),
        };
        let coverage =
            (!readings.scope_kinds.is_empty() && from <= to).then(|| HealthReadCoverage {
                from: from.to_string(),
                to: to.to_string(),
                kinds: readings.scope_kinds.clone(),
            });
        let changed = self.write_health_platform_read(kind, &composed.days, coverage.as_ref())?;
        Ok(HealthPlatformStored {
            changed,
            watermark: composed.watermark,
            zones: composed.zones,
        })
    }
}

#[cfg(test)]
mod tests {
    //! Scenario: a phone health store hands over a read of sleep, resting
    //! heart rate, HRV, body mass and steps, each reading with the offset of
    //! the place it was taken.
    //!
    //! Expected behaviour: a night across midnight is filed on the day it
    //! ends; two sources of one night count once; a held day keeps its offset
    //! after a flight; a night split across two overlapping pages is one
    //! night; the watermark never moves back or past today.

    use super::*;
    use crate::WholeNumber;

    const DAY: f64 = 86_400.0;
    const HOUR: f64 = 3600.0;
    /// 2026-03-10T00:00:00Z.
    const MARCH_10: f64 = 1_773_100_800.0;
    const SYDNEY: f64 = 11.0 * HOUR;
    const HONOLULU: f64 = -10.0 * HOUR;

    fn at(unix: f64, value: f64, offset: f64) -> HealthPlatformReading {
        HealthPlatformReading {
            unix,
            value,
            utc_offset_secs: offset,
            date: None,
        }
    }

    fn asleep(start: f64, end: f64, offset: f64) -> HealthPlatformSleep {
        HealthPlatformSleep {
            start_unix: start,
            end_unix: end,
            utc_offset_secs: offset,
            night_end_unix: None,
        }
    }

    fn night_of(start: f64, end: f64, night_end: f64) -> HealthPlatformSleep {
        HealthPlatformSleep {
            night_end_unix: Some(night_end),
            ..asleep(start, end, 0.0)
        }
    }

    fn run(from: &str, to: &str, offset: f64) -> WellnessZoneRun {
        WellnessZoneRun {
            from: from.into(),
            to: to.into(),
            utc_offset_secs: offset,
        }
    }

    fn read() -> HealthPlatformReadings {
        HealthPlatformReadings {
            hrv_method: "sdnn".into(),
            today: "2026-03-12".into(),
            ..HealthPlatformReadings::default()
        }
    }

    #[derive(Default)]
    struct Want {
        hrv: Option<f64>,
        hrv_method: Option<&'static str>,
        resting_hr: Option<f64>,
        weight: Option<f64>,
        sleep_secs: Option<i64>,
        steps: Option<f64>,
    }

    fn day(date: &str, want: Want) -> HealthPlatformDay {
        HealthPlatformDay {
            date: date.into(),
            hrv: want.hrv,
            hrv_method: want.hrv_method.map(str::to_string),
            resting_hr: want.resting_hr,
            weight: want.weight,
            sleep_secs: want.sleep_secs.map(WholeNumber),
            steps: want.steps,
        }
    }

    fn sleep_day(date: &str, secs: f64) -> HealthPlatformDay {
        day(
            date,
            Want {
                sleep_secs: Some(secs as i64),
                ..Want::default()
            },
        )
    }

    /// The headline cases, one read each: what the read holds and the days it makes.
    #[test]
    fn composes_the_days_of_a_read() {
        let cases: Vec<(&str, HealthPlatformReadings, Vec<HealthPlatformDay>)> = vec![
            (
                "a night across midnight is summed into the day it ends",
                HealthPlatformReadings {
                    sleep: vec![
                        asleep(MARCH_10 - 2.0 * HOUR, MARCH_10 + HOUR, 0.0),
                        asleep(MARCH_10 + 2.0 * HOUR, MARCH_10 + 7.0 * HOUR, 0.0),
                    ],
                    ..read()
                },
                vec![sleep_day("2026-03-10", 8.0 * HOUR)],
            ),
            (
                "stages that end before midnight are filed under the day the night ends",
                HealthPlatformReadings {
                    sleep: vec![
                        asleep(MARCH_10 - 2.0 * HOUR, MARCH_10 - HOUR - 600.0, 0.0),
                        asleep(MARCH_10 - HOUR - 600.0, MARCH_10 - 1200.0, 0.0),
                        asleep(MARCH_10 - 1200.0, MARCH_10 + 6.0 * HOUR, 0.0),
                    ],
                    ..read()
                },
                vec![sleep_day("2026-03-10", 8.0 * HOUR)],
            ),
            (
                "a nap hours after the night is added to its own day",
                HealthPlatformReadings {
                    sleep: vec![
                        asleep(MARCH_10 - 2.0 * HOUR, MARCH_10 + 6.0 * HOUR, 0.0),
                        asleep(MARCH_10 + 14.0 * HOUR, MARCH_10 + 15.0 * HOUR, 0.0),
                    ],
                    ..read()
                },
                vec![sleep_day("2026-03-10", 9.0 * HOUR)],
            ),
            (
                "a night two sources recorded counts once",
                HealthPlatformReadings {
                    sleep: vec![
                        asleep(MARCH_10 - HOUR, MARCH_10 + 7.0 * HOUR, 0.0),
                        asleep(MARCH_10 - HOUR, MARCH_10 + 7.0 * HOUR, 0.0),
                    ],
                    ..read()
                },
                vec![sleep_day("2026-03-10", 8.0 * HOUR)],
            ),
            (
                "the overlap of two partly agreeing sources counts once",
                HealthPlatformReadings {
                    sleep: vec![
                        asleep(MARCH_10 - HOUR, MARCH_10 + 3.0 * HOUR, 0.0),
                        asleep(MARCH_10 + HOUR, MARCH_10 + 7.0 * HOUR, 0.0),
                    ],
                    ..read()
                },
                vec![sleep_day("2026-03-10", 8.0 * HOUR)],
            ),
            (
                "a stage inside another of the same night adds nothing",
                HealthPlatformReadings {
                    sleep: vec![
                        asleep(MARCH_10 - HOUR, MARCH_10 + 7.0 * HOUR, 0.0),
                        asleep(MARCH_10 + 2.0 * HOUR, MARCH_10 + 3.0 * HOUR, 0.0),
                    ],
                    ..read()
                },
                vec![sleep_day("2026-03-10", 8.0 * HOUR)],
            ),
            (
                "abutting stages of one source sum, as they do not overlap",
                HealthPlatformReadings {
                    sleep: vec![
                        asleep(MARCH_10 - HOUR, MARCH_10 + 3.0 * HOUR, 0.0),
                        asleep(MARCH_10 + 3.0 * HOUR, MARCH_10 + 7.0 * HOUR, 0.0),
                    ],
                    ..read()
                },
                vec![sleep_day("2026-03-10", 8.0 * HOUR)],
            ),
            (
                "a night is on the local day, by the offset of the interval",
                // Ends 06:00 UTC, 04:00 on the 10th at -02:00.
                HealthPlatformReadings {
                    sleep: vec![asleep(MARCH_10 - HOUR, MARCH_10 + 6.0 * HOUR, -2.0 * HOUR)],
                    ..read()
                },
                vec![sleep_day("2026-03-10", 7.0 * HOUR)],
            ),
            (
                "a session's stages are filed on the day its session ends, an awake hour left out",
                // Light 22:00 to 23:00, deep 00:00 to 06:00, and a second app's
                // 01:00 to 05:00 of the same night; then the next night whole.
                HealthPlatformReadings {
                    sleep: vec![
                        night_of(
                            MARCH_10 - 2.0 * HOUR,
                            MARCH_10 - HOUR,
                            MARCH_10 + 6.0 * HOUR,
                        ),
                        night_of(MARCH_10, MARCH_10 + 6.0 * HOUR, MARCH_10 + 6.0 * HOUR),
                        night_of(
                            MARCH_10 + HOUR,
                            MARCH_10 + 5.0 * HOUR,
                            MARCH_10 + 5.0 * HOUR,
                        ),
                        night_of(
                            MARCH_10 + 23.0 * HOUR,
                            MARCH_10 + DAY + 6.0 * HOUR,
                            MARCH_10 + DAY + 6.0 * HOUR,
                        ),
                    ],
                    ..read()
                },
                vec![
                    sleep_day("2026-03-10", 7.0 * HOUR),
                    sleep_day("2026-03-11", 7.0 * HOUR),
                ],
            ),
            (
                "HRV is the day's mean with its method, the last resting rate and weighing stand",
                HealthPlatformReadings {
                    hrv: vec![
                        at(MARCH_10 + 100.0, 40.0, 0.0),
                        at(MARCH_10 + 200.0, 60.0, 0.0),
                    ],
                    resting_hr: vec![at(MARCH_10 + 300.0, 52.0, 0.0)],
                    body_mass: vec![
                        at(MARCH_10 + 500.0, 70.5, 0.0),
                        at(MARCH_10 + 400.0, 71.0, 0.0),
                    ],
                    ..read()
                },
                vec![day(
                    "2026-03-10",
                    Want {
                        hrv: Some(50.0),
                        hrv_method: Some("sdnn"),
                        resting_hr: Some(52.0),
                        weight: Some(70.5),
                        ..Want::default()
                    },
                )],
            ),
            (
                "steps of one day are summed, and a count that is no number is passed over",
                HealthPlatformReadings {
                    steps: vec![
                        at(MARCH_10 + HOUR, 3000.0, 0.0),
                        at(MARCH_10 + 2.0 * HOUR, 5412.0, 0.0),
                        at(MARCH_10 + DAY + 60.0, f64::NAN, 0.0),
                    ],
                    ..read()
                },
                vec![day(
                    "2026-03-10",
                    Want {
                        steps: Some(8412.0),
                        ..Want::default()
                    },
                )],
            ),
            (
                "a day before the first day kept is read but not handed over",
                // The night began on the evening of the 9th; the 9th's reading is dropped.
                HealthPlatformReadings {
                    sleep: vec![asleep(MARCH_10 - 2.0 * HOUR, MARCH_10 + 6.0 * HOUR, 0.0)],
                    resting_hr: vec![at(MARCH_10 - HOUR, 49.0, 0.0)],
                    since_date: Some("2026-03-10".into()),
                    ..read()
                },
                vec![sleep_day("2026-03-10", 8.0 * HOUR)],
            ),
            (
                "a day total the store already cut is on the day it names",
                HealthPlatformReadings {
                    steps: vec![HealthPlatformReading {
                        date: Some("2026-03-11".into()),
                        ..at(MARCH_10 + DAY + HOUR, 9000.0, SYDNEY)
                    }],
                    zones: vec![run("2026-03-10", "2026-03-10", HONOLULU)],
                    ..read()
                },
                vec![day(
                    "2026-03-11",
                    Want {
                        steps: Some(9000.0),
                        ..Want::default()
                    },
                )],
            ),
        ];
        for (name, readings, want) in cases {
            assert_eq!(compose_days(&readings).days, want, "{name}");
        }
    }

    #[test]
    fn a_read_with_nothing_composes_nothing_and_moves_nothing() {
        let composed = compose_days(&read());
        assert!(composed.days.is_empty());
        assert_eq!(composed.watermark, None);
        assert_eq!(composed.zones, None);
    }

    #[test]
    fn the_watermark_moves_past_the_last_day_and_never_past_today_or_back() {
        let one = |today: &str, watermark: Option<&str>| HealthPlatformReadings {
            resting_hr: vec![at(MARCH_10, 50.0, 0.0)],
            today: today.into(),
            watermark: watermark.map(str::to_string),
            ..read()
        };
        assert_eq!(
            compose_days(&one("2026-03-12", None)).watermark.as_deref(),
            Some("2026-03-11")
        );
        // Today can still gain readings, so it stays open.
        assert_eq!(
            compose_days(&one("2026-03-10", None)).watermark.as_deref(),
            Some("2026-03-10")
        );
        // A day read again inside the trailing window leaves a later watermark where it is.
        assert_eq!(
            compose_days(&one("2026-03-20", Some("2026-03-15"))).watermark,
            None
        );
        assert_eq!(
            compose_days(&one("2026-03-20", Some("2026-03-11"))).watermark,
            None
        );
    }

    #[test]
    fn a_held_day_keeps_its_offset_after_a_flight() {
        // 07:00 on the 10th in Sydney, 20:00 on the 9th in UTC.
        let weigh_in = MARCH_10 - 4.0 * HOUR;
        let first = compose_days(&HealthPlatformReadings {
            body_mass: vec![at(weigh_in, 71.0, SYDNEY)],
            today: "2026-03-10".into(),
            ..read()
        });
        let weighed = day(
            "2026-03-10",
            Want {
                weight: Some(71.0),
                ..Want::default()
            },
        );
        assert_eq!(first.days, vec![weighed.clone()]);
        let zones = first.zones.expect("a first read holds its day");
        assert_eq!(zones, vec![run("2026-03-10", "2026-03-10", SYDNEY)]);

        // Landed in London: the store names no zone, so the instant comes back at the phone's.
        let again = compose_days(&HealthPlatformReadings {
            body_mass: vec![at(weigh_in, 71.0, 0.0)],
            zones,
            watermark: first.watermark,
            today: "2026-03-11".into(),
            ..read()
        });
        assert_eq!(again.days, vec![weighed]);
        // Nothing new was held, so the held zones stay as they are.
        assert_eq!(again.zones, None);
    }

    #[test]
    fn a_held_day_across_the_date_line_stays_and_a_new_day_takes_its_own_zone() {
        // 01:00 on the 11th in UTC: 15:00 on the 10th in Honolulu, 12:00 on the 11th in Sydney.
        let afternoon = MARCH_10 + DAY + HOUR;
        // 10:00 on the 12th in Sydney.
        let next_morning = MARCH_10 + DAY + 23.0 * HOUR;
        let composed = compose_days(&HealthPlatformReadings {
            resting_hr: vec![at(afternoon, 50.0, SYDNEY), at(next_morning, 48.0, SYDNEY)],
            zones: vec![run("2026-03-10", "2026-03-10", HONOLULU)],
            ..read()
        });
        let rested = |date: &str, bpm: f64| {
            day(
                date,
                Want {
                    resting_hr: Some(bpm),
                    ..Want::default()
                },
            )
        };
        assert_eq!(
            composed.days,
            vec![rested("2026-03-10", 50.0), rested("2026-03-12", 48.0)]
        );
        assert_eq!(
            composed.zones,
            Some(vec![
                run("2026-03-10", "2026-03-10", HONOLULU),
                run("2026-03-12", "2026-03-12", SYDNEY),
            ])
        );
    }

    #[test]
    fn days_of_one_zone_are_held_as_one_run_and_a_zone_change_as_the_next() {
        let composed = compose_days(&HealthPlatformReadings {
            resting_hr: vec![
                at(MARCH_10 + HOUR, 50.0, 0.0),
                at(MARCH_10 + 3.0 * DAY + HOUR, 49.0, 0.0),
                at(MARCH_10 + 4.0 * DAY + HOUR, 48.0, SYDNEY),
            ],
            today: "2026-03-20".into(),
            ..read()
        });
        assert_eq!(
            composed.zones,
            Some(vec![
                run("2026-03-10", "2026-03-13", 0.0),
                run("2026-03-14", "2026-03-14", SYDNEY),
            ])
        );
    }

    /// Two pages that meet on the 10th: the first keeps the days before it
    /// and the second keeps from it, each reading a day past what it keeps,
    /// so both hold the night that crosses midnight into the 10th. The first
    /// files none of it on the 9th and the second files it whole on the 10th.
    #[test]
    fn a_night_split_across_two_pages_is_one_night() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let evening = asleep(MARCH_10 - 2.0 * HOUR, MARCH_10, 0.0);
        let morning = asleep(MARCH_10, MARCH_10 + 6.0 * HOUR, 0.0);
        let first = engine
            .store_health_platform_readings(
                FfiSourceKind::AppleHealth,
                &HealthPlatformReadings {
                    resting_hr: vec![at(MARCH_10 - 12.0 * HOUR, 50.0, 0.0)],
                    sleep: vec![evening.clone(), morning.clone()],
                    until_date: Some("2026-03-10".into()),
                    ..read()
                },
            )
            .unwrap();
        assert_eq!(first.watermark.as_deref(), Some("2026-03-10"));
        let second = engine
            .store_health_platform_readings(
                FfiSourceKind::AppleHealth,
                &HealthPlatformReadings {
                    resting_hr: vec![at(MARCH_10 - 12.0 * HOUR, 50.0, 0.0)],
                    sleep: vec![evening, morning],
                    since_date: Some("2026-03-10".into()),
                    watermark: first.watermark.clone(),
                    zones: first.zones.clone().unwrap_or_default(),
                    ..read()
                },
            )
            .unwrap();
        assert_eq!(second.watermark.as_deref(), Some("2026-03-11"));
        let slept = |date: &str| -> Option<i64> {
            engine
                .db
                .query_row(
                    "SELECT sleep_secs FROM wellness_upstream WHERE date = ?1",
                    [date],
                    |r| r.get(0),
                )
                .unwrap()
        };
        assert_eq!(slept("2026-03-09"), None);
        assert_eq!(slept("2026-03-10"), Some(8 * 3600));
    }

    /// A weighing the store no longer holds goes from the platform's day when
    /// the read covered weight, and stays when it did not.
    #[test]
    fn a_covered_figure_the_read_no_longer_holds_is_cleared() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .store_health_platform_readings(
                FfiSourceKind::AppleHealth,
                &HealthPlatformReadings {
                    body_mass: vec![at(MARCH_10 + HOUR, 71.0, 0.0)],
                    ..read()
                },
            )
            .unwrap();
        let again = |kinds: Vec<String>| HealthPlatformReadings {
            since_date: Some("2026-03-09".into()),
            scope_kinds: kinds,
            ..read()
        };
        let kept = engine
            .store_health_platform_readings(
                FfiSourceKind::AppleHealth,
                &again(vec!["steps".into()]),
            )
            .unwrap();
        assert!(kept.changed.is_empty());
        let cleared = engine
            .store_health_platform_readings(
                FfiSourceKind::AppleHealth,
                &again(vec!["weight".into()]),
            )
            .unwrap();
        assert_eq!(cleared.changed, vec!["2026-03-10".to_string()]);
    }

    /// A page that ends before a day it did not read leaves that day's figure alone.
    #[test]
    fn a_page_clears_only_the_days_it_keeps() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .store_health_platform_readings(
                FfiSourceKind::AppleHealth,
                &HealthPlatformReadings {
                    body_mass: vec![at(MARCH_10 + HOUR, 71.0, 0.0)],
                    ..read()
                },
            )
            .unwrap();
        let page = |until: &str| HealthPlatformReadings {
            since_date: Some("2026-03-01".into()),
            until_date: Some(until.into()),
            scope_kinds: vec!["weight".into()],
            ..read()
        };
        let early = engine
            .store_health_platform_readings(FfiSourceKind::AppleHealth, &page("2026-03-10"))
            .unwrap();
        assert!(early.changed.is_empty());
        let reaching = engine
            .store_health_platform_readings(FfiSourceKind::AppleHealth, &page("2026-03-11"))
            .unwrap();
        assert_eq!(reaching.changed, vec!["2026-03-10".to_string()]);
    }

    #[test]
    fn a_failed_write_hands_back_no_watermark() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let refused = engine.store_health_platform_readings(
            FfiSourceKind::Intervals,
            &HealthPlatformReadings {
                resting_hr: vec![at(MARCH_10, 50.0, 0.0)],
                ..read()
            },
        );
        assert!(refused.is_err());
    }
}
