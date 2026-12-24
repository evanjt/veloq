//! Which value a wellness day shows, decided once.
//!
//! A day is held by several sources: the intervals.icu row, the rows each
//! upstream device or platform wrote, and the figures Veloq computes. Per
//! group of values the first source in the order that holds any value of the
//! group gives the whole group, so a form never mixes sources and an HRV
//! always keeps the method of the row it came from. The order is an input, the
//! athlete's connector order; [`PRECEDENCE`] is the default.
//!
//! Pure: no connection, no clock. A resolved day's `updated_at` is the newest
//! stamp among the rows it used, or among every row of a day no row gives a
//! value, so resolving again with nothing changed gives the same stamp.

use serde_json::Value;

use super::fitness::curves_local::{ENTRY_MARK, SOURCE_LOCAL, body_with_local_eftp};
use super::source_kind::SourceKind;

/// Where a wellness figure came from.
pub(crate) type Source = super::source_kind::Origin;

impl Source {
    /// The connector kind a stored word names, `None` for Veloq's own
    /// computed figures and for a word this build does not know.
    pub(crate) fn kind_of_word(word: Option<&str>) -> Option<SourceKind> {
        word.and_then(SourceKind::parse)
    }
}

/// A set of values that resolve together.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Group {
    /// Fitness, fatigue and ramp rate.
    Load,
    Eftp,
    /// HRV with its method.
    Hrv,
    RestingHr,
    /// Sleep seconds with its score.
    Sleep,
    Steps,
    Vo2max,
    Weight,
    BodyFat,
    /// Soreness, fatigue, stress, mood and motivation.
    SelfReport,
}

impl Group {
    /// Whether the athlete's single-source choice governs the group: the
    /// figures a device measures. Load and eFTP are computed over
    /// intervals.icu's days and the self-report scores come from it alone.
    pub(crate) fn follows_exclusive(self) -> bool {
        !matches!(self, Group::Load | Group::Eftp | Group::SelfReport)
    }
}

const DEVICES: &[Source] = &[
    Source::INTERVALS,
    Source::GARMIN,
    Source::HEALTH_CONNECT,
    Source::APPLE_HEALTH,
    Source::FILES,
];
const LOCAL_LAST: &[Source] = &[Source::INTERVALS, Source::Veloq];

/// The default order, group by group. intervals.icu is the hub the athlete
/// curates and the only self-report source; a device key follows; phone
/// aggregators relay the same devices, Health Connect's RMSSD ahead of Apple
/// Health's SDNN; an export's files, which nothing refreshes, follow every
/// live source; Veloq's computed figures stand in last.
pub(crate) const PRECEDENCE: &[(Group, &[Source])] = &[
    (Group::Load, LOCAL_LAST),
    (Group::Eftp, LOCAL_LAST),
    (Group::Hrv, DEVICES),
    (Group::RestingHr, DEVICES),
    (Group::Sleep, DEVICES),
    (Group::Steps, DEVICES),
    (Group::Vo2max, DEVICES),
    (Group::Weight, DEVICES),
    (Group::BodyFat, DEVICES),
    (Group::SelfReport, &[Source::INTERVALS]),
];

/// How far back each upstream source gives wellness days again after the
/// library is lost: `None` has no limit, `Some(n)` reaches `n` days before
/// today, `Some(0)` gives nothing back. A file row has no upstream, Health
/// Connect reads 30 days without the history permission, and a Garmin key,
/// Apple Health and intervals.icu refill the whole history they hold.
pub(crate) const REFILL_DAYS: &[(Source, Option<i64>)] = &[
    (Source::GARMIN, None),
    (Source::HEALTH_CONNECT, Some(30)),
    (Source::APPLE_HEALTH, None),
    (Source::FILES, Some(0)),
];

/// The connector order an athlete who never reordered has: the default of
/// every group's [`PRECEDENCE`] read as one list.
pub(crate) const DEFAULT_CONNECTORS: [Source; 5] = [
    Source::INTERVALS,
    Source::GARMIN,
    Source::HEALTH_CONNECT,
    Source::APPLE_HEALTH,
    Source::FILES,
];

/// The order sources are tried in, per group.
#[derive(Debug, Clone)]
pub(crate) struct Order(Vec<(Group, Vec<Source>)>);

impl Default for Order {
    fn default() -> Self {
        Order(
            PRECEDENCE
                .iter()
                .map(|(group, sources)| (*group, sources.to_vec()))
                .collect(),
        )
    }
}

impl Order {
    /// The order the athlete's connector list gives. Each group tries the
    /// connectors it takes in the listed order, those the list leaves out
    /// after them in the default order. Veloq's own figures stay last
    /// whatever the list. `exclusive` takes the connector's rows alone for the
    /// measured groups, so one that connector does not serve resolves empty.
    /// Load, eFTP and the self-reported scores ignore it: intervals.icu alone
    /// serves them, and hiding them would blank fitness, fatigue and form.
    pub(crate) fn from_connectors(connectors: &[Source], exclusive: Option<Source>) -> Self {
        let groups = PRECEDENCE.iter().map(|(group, defaults)| {
            let takes = |s: &Source| *s != Source::Veloq && defaults.contains(s);
            let mut sources: Vec<Source> = Vec::new();
            for s in connectors.iter().chain(defaults.iter()) {
                if takes(s) && !sources.contains(s) {
                    sources.push(*s);
                }
            }
            if let Some(only) = exclusive.filter(|_| group.follows_exclusive()) {
                sources.retain(|s| *s == only);
            }
            if defaults.contains(&Source::Veloq) {
                sources.push(Source::Veloq);
            }
            (*group, sources)
        });
        Order(groups.collect())
    }

    /// The sources tried for `group`, first to last.
    pub(crate) fn of(&self, group: Group) -> &[Source] {
        self.0
            .iter()
            .find(|(g, _)| *g == group)
            .map_or(&[], |(_, sources)| sources.as_slice())
    }
}

/// What one source holds of one day.
#[derive(Debug, Clone, Default)]
pub(crate) struct SourceDay {
    pub source: Source,
    /// Whether an account that has since been replaced served the row. It is
    /// shown where no connected source gives the group, and ranks below every
    /// row that is not departed, whatever the order says. It names no source:
    /// the source of that kind is now another account's.
    pub departed: bool,
    pub ctl: Option<f64>,
    pub atl: Option<f64>,
    pub ramp_rate: Option<f64>,
    pub eftp: Option<f64>,
    pub hrv: Option<f64>,
    pub hrv_method: Option<String>,
    pub resting_hr: Option<f64>,
    pub sleep_secs: Option<i64>,
    pub sleep_score: Option<f64>,
    pub steps: Option<f64>,
    pub vo2max: Option<f64>,
    pub weight: Option<f64>,
    pub body_fat: Option<f64>,
    pub soreness: Option<i32>,
    pub fatigue: Option<i32>,
    pub stress: Option<i32>,
    pub mood: Option<i32>,
    pub motivation: Option<i32>,
    /// The untyped body; read for the intervals.icu row only.
    pub raw: Option<String>,
    pub updated_at: i64,
}

/// Every row that holds one day.
#[derive(Debug, Clone)]
pub(crate) struct DaySources {
    pub date: String,
    pub rows: Vec<SourceDay>,
}

/// The day as it shows.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct ResolvedDay {
    pub date: String,
    pub ctl: Option<f64>,
    pub atl: Option<f64>,
    pub ramp_rate: Option<f64>,
    pub load_from: Option<Source>,
    pub eftp: Option<f64>,
    pub eftp_from: Option<Source>,
    pub hrv: Option<f64>,
    pub hrv_method: Option<String>,
    pub hrv_from: Option<Source>,
    pub resting_hr: Option<f64>,
    pub resting_hr_from: Option<Source>,
    pub sleep_secs: Option<i64>,
    pub sleep_score: Option<f64>,
    pub sleep_from: Option<Source>,
    pub steps: Option<f64>,
    pub steps_from: Option<Source>,
    pub vo2max: Option<f64>,
    pub vo2max_from: Option<Source>,
    pub weight: Option<f64>,
    pub weight_from: Option<Source>,
    pub body_fat: Option<f64>,
    pub body_fat_from: Option<Source>,
    pub soreness: Option<i32>,
    pub fatigue: Option<i32>,
    pub stress: Option<i32>,
    pub mood: Option<i32>,
    pub motivation: Option<i32>,
    pub self_report_from: Option<Source>,
    /// The intervals.icu body, with Veloq's cycling eFTP entry when eFTP
    /// resolves to Veloq.
    pub raw: Option<String>,
    /// The newest `updated_at` among the rows the day used, or among all of
    /// them when it used none.
    pub updated_at: i64,
}

/// The eFTP a served cycling entry of an intervals.icu body gives, and
/// whether the body carries a served cycling entry at all.
pub(crate) fn served_eftp(raw: Option<&str>) -> (bool, Option<f64>) {
    let Some(Value::Object(body)) = raw.and_then(|r| serde_json::from_str(r).ok()) else {
        return (false, None);
    };
    let entry = body
        .get("sportInfo")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .find(|e| {
            e.get("type")
                .and_then(Value::as_str)
                .is_some_and(crate::sport::is_cycling)
                && e.get(ENTRY_MARK).and_then(Value::as_str) != Some(SOURCE_LOCAL)
        });
    (
        entry.is_some(),
        entry
            .and_then(|e| e.get("eftp"))
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite()),
    )
}

/// Resolve one day: per group, the first source in `order` whose row holds a
/// value of the group, a departed row only when no other row does. A group a
/// departed row gives names no source. `None` when no row holds the day.
pub(crate) fn resolve_day(day: &DaySources, order: &Order) -> Option<ResolvedDay> {
    if day.rows.is_empty() {
        return None;
    }
    let mut used: Vec<usize> = Vec::new();
    let mut pick = |group: Group, holds: &dyn Fn(&SourceDay) -> bool| -> Option<usize> {
        let first_held = |departed: bool| {
            order.of(group).iter().find_map(|source| {
                day.rows
                    .iter()
                    .position(|row| row.source == *source && row.departed == departed && holds(row))
            })
        };
        let found = first_held(false).or_else(|| first_held(true))?;
        if !used.contains(&found) {
            used.push(found);
        }
        Some(found)
    };
    let rows = &day.rows;
    let from = |at: Option<usize>| at.filter(|&i| !rows[i].departed).map(|i| rows[i].source);
    let mut out = ResolvedDay {
        date: day.date.clone(),
        ..ResolvedDay::default()
    };

    let at = pick(Group::Load, &|r| {
        r.ctl.is_some() || r.atl.is_some() || r.ramp_rate.is_some()
    });
    if let Some(i) = at {
        (out.ctl, out.atl, out.ramp_rate) = (rows[i].ctl, rows[i].atl, rows[i].ramp_rate);
    }
    out.load_from = from(at);

    let intervals_body = rows
        .iter()
        .find(|r| r.source == Source::INTERVALS)
        .and_then(|r| r.raw.as_deref());
    let (served, _) = served_eftp(intervals_body);
    let at = pick(Group::Eftp, &|r| match r.source {
        Source::INTERVALS => served_eftp(r.raw.as_deref()).1.is_some(),
        _ => r.eftp.is_some(),
    });
    out.raw = intervals_body.map(str::to_string);
    if let Some(i) = at {
        out.eftp_from = from(Some(i));
        if rows[i].source == Source::INTERVALS {
            out.eftp = served_eftp(rows[i].raw.as_deref()).1;
        } else if !served {
            out.eftp = rows[i].eftp;
            if let Some(eftp) = rows[i].eftp
                && let Some(body) = body_with_local_eftp(intervals_body, eftp)
            {
                out.raw = Some(body);
            }
        } else {
            out.eftp_from = None;
        }
    }

    let at = pick(Group::Hrv, &|r| r.hrv.is_some());
    if let Some(i) = at {
        // intervals.icu names no method: its `hrv` is RMSSD, and SDNN is
        // served apart as `hrvSDNN`.
        let method = match rows[i].source {
            Source::INTERVALS => Some("rmssd".to_string()),
            _ => rows[i].hrv_method.clone(),
        };
        (out.hrv, out.hrv_method) = (rows[i].hrv, method);
    }
    out.hrv_from = from(at);

    let at = pick(Group::RestingHr, &|r| r.resting_hr.is_some());
    out.resting_hr = at.and_then(|i| rows[i].resting_hr);
    out.resting_hr_from = from(at);

    let at = pick(Group::Sleep, &|r| {
        r.sleep_secs.is_some() || r.sleep_score.is_some()
    });
    if let Some(i) = at {
        (out.sleep_secs, out.sleep_score) = (rows[i].sleep_secs, rows[i].sleep_score);
    }
    out.sleep_from = from(at);

    let at = pick(Group::Steps, &|r| r.steps.is_some());
    out.steps = at.and_then(|i| rows[i].steps);
    out.steps_from = from(at);

    let at = pick(Group::Vo2max, &|r| r.vo2max.is_some());
    out.vo2max = at.and_then(|i| rows[i].vo2max);
    out.vo2max_from = from(at);

    let at = pick(Group::Weight, &|r| r.weight.is_some());
    out.weight = at.and_then(|i| rows[i].weight);
    out.weight_from = from(at);

    let at = pick(Group::BodyFat, &|r| r.body_fat.is_some());
    out.body_fat = at.and_then(|i| rows[i].body_fat);
    out.body_fat_from = from(at);

    let at = pick(Group::SelfReport, &|r| {
        r.soreness.is_some()
            || r.fatigue.is_some()
            || r.stress.is_some()
            || r.mood.is_some()
            || r.motivation.is_some()
    });
    if let Some(i) = at {
        let r = &rows[i];
        (
            out.soreness,
            out.fatigue,
            out.stress,
            out.mood,
            out.motivation,
        ) = (r.soreness, r.fatigue, r.stress, r.mood, r.motivation);
    }
    out.self_report_from = from(at);

    // intervals.icu's row is the day as served, its body and its empty values
    // included, so the day is as new as that row even where it gave no group.
    if let Some(i) = rows.iter().position(|r| r.source == Source::INTERVALS)
        && !used.contains(&i)
    {
        used.push(i);
    }
    // A day only empty rows hold uses none of them, and is as new as the
    // newest, so its stamp never comes from the clock.
    if used.is_empty() {
        used.extend(0..rows.len());
    }
    out.updated_at = used.iter().map(|&i| rows[i].updated_at).max().unwrap_or(0);
    Some(out)
}

#[cfg(test)]
#[path = "tests/wellness_resolve.rs"]
mod tests;
