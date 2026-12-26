//! Each wellness variable's relationship to attempt speed on one section.
//!
//! One point per activity per direction: the activity's fastest counted lap.
//! Laps of one activity share a wellness day, so counting each would repeat the
//! same x and inflate `n`. Which laps count is the chart's rule, so this reads
//! the chart's points and cannot disagree with the scatter about an attempt.

use std::collections::HashMap;

use crate::stats::correlation::{
    Correlation, adjust_family, attempts_to_clear_holm, correlate_controlled,
};
use crate::{FfiCorrelation, FfiSectionCorrelation, FfiWellnessDay};

/// Complete pairs a variable needs before the panel may show a figure for it.
/// Eleven with the date held fixed leaves the 7 degrees of freedom a plain r
/// had at ten.
pub const MIN_PAIRS: usize = 11;

type Variable = (&'static str, fn(&FfiWellnessDay) -> Option<f64>);

const VARIABLES: [Variable; 12] = [
    ("ctl", |d| d.ctl),
    ("atl", |d| d.atl),
    ("hrv", |d| d.hrv),
    ("resting_hr", |d| d.resting_hr),
    ("weight", |d| d.weight),
    ("sleep_secs", |d| d.sleep_secs),
    ("sleep_score", |d| d.sleep_score),
    ("soreness", |d| d.soreness.map(f64::from)),
    ("fatigue", |d| d.fatigue.map(f64::from)),
    ("stress", |d| d.stress.map(f64::from)),
    ("mood", |d| d.mood.map(f64::from)),
    ("motivation", |d| d.motivation.map(f64::from)),
];

/// The variables only an athlete's own daily report records.
const SELF_REPORT: [&str; 5] = ["soreness", "fatigue", "stress", "mood", "motivation"];

/// Strength token for a coefficient: |r| bands, with an interval that reaches
/// zero reading as no clear link whatever r is.
fn strength_of(r: f64, low: f64, high: f64) -> &'static str {
    if low <= 0.0 && high >= 0.0 {
        return "none";
    }
    match r.abs() {
        s if s >= 0.7 => "very_strong",
        s if s >= 0.5 => "strong",
        s if s >= 0.3 => "moderate",
        s if s >= 0.1 => "weak",
        _ => "very_weak",
    }
}

/// The strength token and which way the input goes when speed rises, for one
/// result. Only a mover with an interval clear of zero names a side.
fn reading_of(result: &Correlation) -> (&'static str, Option<&'static str>) {
    match result {
        Correlation::Mover(e) => {
            let strength = strength_of(e.r, e.low, e.high);
            if strength == "none" {
                ("none", None)
            } else {
                (strength, Some(if e.r > 0.0 { "higher" } else { "lower" }))
            }
        }
        _ => ("none", None),
    }
}

/// The size of link a row is asked to be able to show: the card's own
/// moderate band.
const TARGET_R: f64 = 0.3;

/// What a row says about its link, apart from strength: `mover`,
/// `too_few_to_tell` (with how many more attempts a link of [`TARGET_R`] would
/// need to clear Holm's first step at this family size), `no_clear_link`, or
/// `none` for a row with no coefficient. The split between the two
/// inconclusive readings is on the row's attempts, never on its observed r.
fn verdict_of(result: &Correlation, family_size: usize) -> (&'static str, Option<u32>) {
    match result {
        Correlation::Mover(_) => ("mover", None),
        Correlation::Inconclusive(e) => {
            let needed = attempts_to_clear_holm(TARGET_R, family_size, e.controls);
            if e.n < needed {
                ("too_few_to_tell", Some((needed - e.n) as u32))
            } else {
                ("no_clear_link", None)
            }
        }
        _ => ("none", None),
    }
}

/// Display order inside a direction: movers, then inconclusive, then the rows
/// with no coefficient.
fn rank_of(result: &Correlation) -> u8 {
    match result {
        Correlation::Mover(_) => 0,
        Correlation::Inconclusive(_) => 1,
        _ => 2,
    }
}

fn pairs_of(result: &Correlation) -> usize {
    match result {
        Correlation::TooFew { n } | Correlation::Undefined { n } => *n,
        Correlation::Inconclusive(e) | Correlation::Mover(e) => e.n,
    }
}

/// The attempt's local day. Stored dates are the athlete's wall clock read as
/// UTC, so the UTC calendar date is the day the wellness row is stamped with.
pub(crate) fn local_day(activity_date: i64) -> Option<String> {
    chrono::DateTime::from_timestamp(activity_date, 0).map(|t| t.format("%Y-%m-%d").to_string())
}

/// Correlations for the counted attempts of `all` from `cutoff` to `until`, `same`
/// direction first. A variable no attempt of a direction has a value for is
/// left out: the athlete does not record it. A mover is labelled under Holm's
/// correction across the variables of its direction that carry an estimate.
/// With `self_report` false the five self-report variables are left out before
/// the family forms, so the family counts exactly the rows that carry a
/// coefficient. Each direction's rows come movers first by |r| descending,
/// then inconclusive, then those with no coefficient.
pub(crate) fn section_correlations(
    all: &crate::SectionPerformanceResult,
    cutoff: i64,
    until: i64,
    wellness: &[FfiWellnessDay],
    self_report: bool,
) -> Vec<FfiSectionCorrelation> {
    let points = crate::persistence::sections::chart_from_window(all, cutoff, until).points;
    let by_day: HashMap<&str, &FfiWellnessDay> =
        wellness.iter().map(|d| (d.date.as_str(), d)).collect();

    let mut out = Vec::new();
    for direction in ["same", "reverse"] {
        let mut fastest: HashMap<&str, (f64, i64)> = HashMap::new();
        for p in points
            .iter()
            .filter(|p| p.direction == direction && !p.outside_distance_band)
        {
            let entry = fastest
                .entry(p.activity_id.as_str())
                .or_insert((p.speed, p.activity_date as i64));
            if p.speed > entry.0 {
                *entry = (p.speed, p.activity_date as i64);
            }
        }
        let mut attempts: Vec<(f64, i64, Option<&FfiWellnessDay>)> = fastest
            .into_values()
            .map(|(speed, date)| {
                let day = local_day(date);
                (
                    speed,
                    date,
                    day.and_then(|d| by_day.get(d.as_str()).copied()),
                )
            })
            .collect();
        // HashMap order is arbitrary and the coefficient sums floats.
        attempts.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));

        // The sources of the HRV the direction's attempts read, so the row can
        // name where its figures came from rather than the library's source.
        let mut hrv_sources: Vec<crate::persistence::library_sources::FfiSourceKind> = Vec::new();
        for kind in attempts
            .iter()
            .filter_map(|(_, _, d)| d.filter(|d| d.hrv.is_some()).and_then(|d| d.hrv_source))
        {
            if !hrv_sources.contains(&kind) {
                hrv_sources.push(kind);
            }
        }
        hrv_sources.sort_by_key(|kind| kind.as_str());

        let speeds: Vec<Option<f64>> = attempts.iter().map(|(s, _, _)| Some(*s)).collect();
        // The date is held fixed so a drift speed and a variable share over the
        // seasons is not read as a link between them.
        let days: Vec<Option<f64>> = attempts
            .iter()
            .map(|(_, date, _)| Some(*date as f64 / 86_400.0))
            .collect();
        let (names, family): (Vec<&str>, Vec<Correlation>) = VARIABLES
            .iter()
            .filter_map(|(name, read)| {
                if !self_report && SELF_REPORT.contains(name) {
                    return None;
                }
                let values: Vec<Option<f64>> =
                    attempts.iter().map(|(_, _, d)| d.and_then(read)).collect();
                if values.iter().all(Option::is_none) {
                    return None;
                }
                Some((
                    *name,
                    correlate_controlled(&values, &speeds, &days, MIN_PAIRS),
                ))
            })
            .unzip();
        // Every variable is a test of the same speeds, so one direction's
        // variables are one family and a mover is held to the family's rate.
        let was_mover: Vec<bool> = family.iter().map(Correlation::is_mover).collect();
        let (family, family_size) = adjust_family(family);
        let largest_n = family.iter().map(pairs_of).max().unwrap_or(0) as u32;
        let mut rows: Vec<(&str, Correlation, bool)> = names
            .into_iter()
            .zip(family)
            .zip(was_mover)
            .map(|((name, result), was)| {
                let demoted = was && !result.is_mover();
                (name, result, demoted)
            })
            .collect();
        rows.sort_by(|a, b| {
            rank_of(&a.1)
                .cmp(&rank_of(&b.1))
                .then_with(|| match (&a.1, &b.1) {
                    (Correlation::Mover(x), Correlation::Mover(y)) => {
                        y.r.abs().total_cmp(&x.r.abs())
                    }
                    _ => std::cmp::Ordering::Equal,
                })
        });
        out.extend(rows.into_iter().map(|(name, result, demoted)| {
            let (strength, faster_when) = reading_of(&result);
            let (reading, attempts_needed) = verdict_of(&result, family_size);
            FfiSectionCorrelation {
                direction: direction.to_string(),
                variable: name.to_string(),
                result: FfiCorrelation::from(result),
                family_size: family_size as u32,
                strength: strength.to_string(),
                faster_when: faster_when.map(str::to_string),
                largest_n,
                reading: reading.to_string(),
                attempts_needed,
                demoted,
                hrv_sources: if name == "hrv" {
                    hrv_sources.clone()
                } else {
                    Vec::new()
                },
            }
        }));
    }
    out
}

/// What a section's wellness card can say: `found` when a row clears Holm,
/// `enough` when every row has the attempts to tell and none is a link, and
/// `None` when any row is still short of them or the card has no row at all.
pub(crate) fn link_mark(rows: &[FfiSectionCorrelation]) -> Option<&'static str> {
    if rows.iter().any(|r| r.reading == "mover") {
        return Some("found");
    }
    let short = |r: &FfiSectionCorrelation| {
        r.reading == "too_few_to_tell" || matches!(r.result, FfiCorrelation::TooFew { .. })
    };
    let judged = rows.iter().any(|r| r.reading == "no_clear_link");
    (judged && !rows.iter().any(short)).then_some("enough")
}

/// The link mark of each section that has one. `performances_of` answers a
/// section's counted attempts over its whole history; a section with fewer
/// attempts than a row needs is skipped without the arithmetic.
pub(crate) fn link_marks<I, P>(
    ids: I,
    mut performances_of: impl FnMut(&str) -> P,
    wellness: &[FfiWellnessDay],
    self_report: bool,
) -> HashMap<String, &'static str>
where
    I: IntoIterator<Item = String>,
    P: std::borrow::Borrow<crate::SectionPerformanceResult>,
{
    let mut marks = HashMap::new();
    if wellness.is_empty() {
        return marks;
    }
    for id in ids {
        let performances = performances_of(&id);
        let all = performances.borrow();
        if all.records.len() < MIN_PAIRS {
            continue;
        }
        let rows = section_correlations(all, i64::MIN, i64::MAX, wellness, self_report);
        if let Some(mark) = link_mark(&rows) {
            marks.insert(id, mark);
        }
    }
    marks
}

pub(crate) mod pooled {
    use std::collections::HashMap;
    use std::sync::Arc;

    use rusqlite::Connection;

    /// The link mark of every shown section, from SQLite alone and held until
    /// the database moves.
    pub(crate) fn wellness_link_marks(conn: &Connection) -> Arc<HashMap<String, &'static str>> {
        crate::persistence::read_cache::wellness_links(conn, || {
            use crate::persistence::fitness::performances::{laps, pooled};
            let wellness = crate::persistence::wellness::pooled::wellness_days_of_one_hrv_method(
                conn,
                "0000-01-01",
                "9999-12-31",
            )
            .unwrap_or_default();
            let self_report = crate::persistence::library::sources::wellness_source(conn)
                .map(|s| s.self_report)
                .unwrap_or(false);
            let ids = crate::persistence::sections::queries::pooled::section_list_keys(conn, None)
                .into_iter()
                .filter(|s| !s.disabled && s.superseded_by.is_none())
                .map(|s| s.id);
            super::link_marks(
                ids,
                |id| {
                    // The sport the detail screen opens on: the one with the
                    // most outings, which `sports` lists first.
                    let sport = laps::sports(conn, id).into_iter().next().map(|(s, _)| s);
                    pooled::section_performances(conn, id, sport.as_deref())
                },
                &wellness,
                self_report,
            )
        })
    }
}

impl From<Correlation> for FfiCorrelation {
    fn from(c: Correlation) -> Self {
        match c {
            Correlation::TooFew { n } => FfiCorrelation::TooFew { n: n as u32 },
            Correlation::Undefined { n } => FfiCorrelation::Undefined { n: n as u32 },
            Correlation::Inconclusive(e) => FfiCorrelation::Inconclusive {
                r: e.r,
                n: e.n as u32,
                low: e.low,
                high: e.high,
            },
            Correlation::Mover(e) => FfiCorrelation::Mover {
                r: e.r,
                n: e.n as u32,
                low: e.low,
                high: e.high,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{SectionLap, SectionPerformanceRecord, SectionPerformanceResult};

    const DAY: i64 = 86_400;
    // 2023-11-14 22:13:20 as a wall clock read as UTC.
    const BASE: i64 = 1_700_000_000;

    fn lap(id: &str, pace: f64, direction: &str, coverage: Option<f64>) -> SectionLap {
        SectionLap {
            pace_text: None,
            id: id.into(),
            activity_id: String::new(),
            time: 800.0 / pace,
            pace,
            distance: 800.0,
            direction: direction.into(),
            start_index: 0,
            end_index: 10,
            avg_hr: None,
            avg_power: None,
            coverage,
            excluded: false,
            outside_distance_band: false,
            match_percentage: None,
            is_record: false,
            is_recent_record: false,
            estimated: false,
            vam_m_per_h: None,
            vertical_w_per_kg: None,
        }
    }

    fn record(id: &str, date: i64, laps: Vec<SectionLap>) -> SectionPerformanceRecord {
        SectionPerformanceRecord {
            avg_pace_text: None,
            best_pace_text: None,
            activity_id: id.into(),
            activity_name: id.into(),
            activity_date: crate::WholeNumber(date),
            lap_count: laps.len() as u32,
            best_time: 0.0,
            best_pace: 0.0,
            best_forward_time: None,
            best_reverse_time: None,
            best_estimated: false,
            avg_time: 0.0,
            avg_pace: 0.0,
            direction: "same".into(),
            section_distance: 800.0,
            laps,
        }
    }

    fn result(records: Vec<SectionPerformanceRecord>) -> SectionPerformanceResult {
        SectionPerformanceResult {
            records,
            best_forward_record: None,
            best_reverse_record: None,
            best_forward_is_pr: false,
            best_reverse_is_pr: false,
            forward_stats: None,
            reverse_stats: None,
            outing_copies: Vec::new(),
        }
    }

    fn day(date: i64, f: impl FnOnce(&mut FfiWellnessDay)) -> FfiWellnessDay {
        let mut d = FfiWellnessDay {
            date: local_day(date).unwrap(),
            ctl: None,
            atl: None,
            ramp_rate: None,
            hrv: None,
            resting_hr: None,
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            sport_load: Vec::new(),
            source: None,
            load_source: None,
            hrv_source: None,
            resting_hr_source: None,
            weight_source: None,
            sleep_source: None,
            body_source: None,
            hrv_method: None,
            load_computed: false,
            steps: None,
            steps_source: None,
            vo2max: None,
            vo2max_source: None,
            body_fat: None,
            garmin: None,
        };
        f(&mut d);
        d
    }

    /// `n` activities on successive days, speed 3.0 + 0.01 * i plus a bounded wiggle,
    /// hrv 50 + 20 * speed (alternating offset so the series is not perfectly collinear in weight).
    fn series(n: usize) -> (SectionPerformanceResult, Vec<FfiWellnessDay>) {
        let mut records = Vec::new();
        let mut wellness = Vec::new();
        for i in 0..n {
            let date = BASE + i as i64 * DAY;
            let speed = 3.0 + 0.01 * i as f64 + 0.1 * ((i * 5) % 7) as f64;
            records.push(record(
                &format!("a{i}"),
                date,
                vec![lap(&format!("l{i}"), speed, "same", Some(1.0))],
            ));
            wellness.push(day(date, |d| {
                d.hrv = Some(50.0 + 20.0 * speed + if i % 2 == 0 { 0.3 } else { -0.3 });
                d.weight = Some(70.0);
            }));
        }
        (result(records), wellness)
    }

    fn find<'a>(
        out: &'a [FfiSectionCorrelation],
        direction: &str,
        variable: &str,
    ) -> Option<&'a FfiCorrelation> {
        out.iter()
            .find(|c| c.direction == direction && c.variable == variable)
            .map(|c| &c.result)
    }

    #[test]
    fn twelve_attempts_whose_speed_rises_with_hrv_are_a_mover() {
        let (perf, wellness) = series(12);
        let out = section_correlations(&perf, i64::MIN, i64::MAX, &wellness, true);
        match find(&out, "same", "hrv") {
            Some(FfiCorrelation::Mover { n, r, .. }) => {
                assert_eq!(*n, 12);
                assert!(*r > 0.99);
            }
            other => panic!("expected a mover, got {other:?}"),
        }
    }

    #[test]
    fn nine_attempts_are_too_few_for_every_recorded_variable() {
        let (perf, wellness) = series(9);
        let out = section_correlations(&perf, i64::MIN, i64::MAX, &wellness, true);
        assert!(!out.is_empty());
        for c in &out {
            assert!(
                matches!(c.result, FfiCorrelation::TooFew { n: 9 }),
                "{} gave {:?}",
                c.variable,
                c.result
            );
        }
    }

    #[test]
    fn a_reverse_lap_never_enters_the_same_list() {
        let (mut perf, wellness) = series(11);
        for r in &mut perf.records {
            r.laps.push(lap("rev", 2.5, "reverse", Some(1.0)));
        }
        let out = section_correlations(&perf, i64::MIN, i64::MAX, &wellness, true);
        assert!(matches!(
            find(&out, "same", "hrv"),
            Some(FfiCorrelation::Mover { n: 11, .. })
        ));
        // Reverse speed is constant, so it is undefined rather than a result.
        assert!(matches!(
            find(&out, "reverse", "hrv"),
            Some(FfiCorrelation::Undefined { n: 11 })
        ));
    }

    /// A deterministic stream of standard normal draws, so a seed names one
    /// library and the rates below are the same on every run.
    struct Noise(u64);

    impl Noise {
        fn uniform(&mut self) -> f64 {
            self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            z ^= z >> 31;
            ((z >> 11) as f64 + 0.5) / (1u64 << 53) as f64
        }

        fn normal(&mut self) -> f64 {
            let (u, v) = (self.uniform(), self.uniform());
            (-2.0 * u.ln()).sqrt() * (std::f64::consts::TAU * v).cos()
        }
    }

    /// Thirty attempts on successive days with every wellness variable drawn
    /// independently of speed, except `hrv` when `hrv_weight` is non-zero:
    /// then it carries that share of the speed's own draw.
    fn noise_library(
        seed: u64,
        hrv_weight: f64,
    ) -> (SectionPerformanceResult, Vec<FfiWellnessDay>) {
        let mut noise = Noise(seed);
        let mut records = Vec::new();
        let mut wellness = Vec::new();
        for i in 0..30 {
            let date = BASE + i as i64 * DAY;
            let pull = noise.normal();
            records.push(record(
                &format!("a{i}"),
                date,
                vec![lap(&format!("l{i}"), 4.0 + 0.3 * pull, "same", Some(1.0))],
            ));
            let mut draw = || noise.normal();
            let scale = |x: f64| (50.0 + 10.0 * x).round() as i32;
            let hrv = hrv_weight * pull + (1.0 - hrv_weight * hrv_weight).sqrt() * draw();
            wellness.push(FfiWellnessDay {
                date: local_day(date).unwrap(),
                ctl: Some(60.0 + 5.0 * draw()),
                atl: Some(70.0 + 8.0 * draw()),
                ramp_rate: None,
                hrv: Some(55.0 + 6.0 * hrv),
                resting_hr: Some(48.0 + 3.0 * draw()),
                weight: Some(70.0 + 0.8 * draw()),
                sleep_secs: Some(27_000.0 + 2_000.0 * draw()),
                sleep_score: Some(75.0 + 8.0 * draw()),
                soreness: Some(scale(draw())),
                fatigue: Some(scale(draw())),
                stress: Some(scale(draw())),
                mood: Some(scale(draw())),
                motivation: Some(scale(draw())),
                sport_load: Vec::new(),
                source: None,
                load_source: None,
                hrv_source: None,
                resting_hr_source: None,
                weight_source: None,
                sleep_source: None,
                body_source: None,
                hrv_method: None,
                load_computed: false,
                steps: None,
                steps_source: None,
                vo2max: None,
                vo2max_source: None,
                body_fat: None,
                garmin: None,
            });
        }
        (result(records), wellness)
    }

    fn interval_excludes_zero(c: &FfiSectionCorrelation) -> bool {
        match c.result {
            FfiCorrelation::Mover { low, high, .. }
            | FfiCorrelation::Inconclusive { low, high, .. } => low > 0.0 || high < 0.0,
            _ => false,
        }
    }

    /// Scenario: twelve wellness variables with no relationship to speed,
    /// thirty attempts, over many libraries.
    /// Expected behaviour: a library shows a mover about one time in twenty,
    /// the family-wise rate, although some variable's own 95 per cent
    /// interval misses zero in close to half of them.
    #[test]
    fn noise_across_twelve_variables_is_a_mover_about_one_library_in_twenty() {
        const LIBRARIES: u64 = 400;
        let mut unadjusted = 0;
        let mut labelled = 0;
        for seed in 0..LIBRARIES {
            let (perf, wellness) = noise_library(seed, 0.0);
            let out = section_correlations(&perf, i64::MIN, i64::MAX, &wellness, true);
            assert_eq!(out.len(), 12, "every variable is tested");
            if out.iter().any(interval_excludes_zero) {
                unadjusted += 1;
            }
            if out
                .iter()
                .any(|c| matches!(c.result, FfiCorrelation::Mover { .. }))
            {
                labelled += 1;
            }
        }
        let unadjusted = unadjusted as f64 / LIBRARIES as f64;
        let labelled = labelled as f64 / LIBRARIES as f64;
        assert!(
            unadjusted > 0.3,
            "the noise should fool an unadjusted reading often, it did {unadjusted}"
        );
        assert!(
            labelled <= 0.07,
            "a mover appeared in {labelled} of noise libraries"
        );
    }

    /// Scenario: one variable carries a strong relationship to speed, r about
    /// 0.8 over thirty attempts, among eleven that carry none.
    /// Expected behaviour: it is still a mover after the family is accounted
    /// for, so the correction cannot pass by labelling nothing.
    #[test]
    fn a_strong_relationship_among_noise_stays_a_mover() {
        for seed in 0..50 {
            let (perf, wellness) = noise_library(seed, 0.8);
            let out = section_correlations(&perf, i64::MIN, i64::MAX, &wellness, true);
            match find(&out, "same", "hrv") {
                Some(FfiCorrelation::Mover { n: 30, .. }) => {}
                other => panic!("seed {seed}: expected a mover, got {other:?}"),
            }
        }
    }

    fn late_speed(i: i64) -> f64 {
        3.0 + 0.01 * i as f64 + 0.1 * ((i * 5) % 7) as f64
    }

    #[test]
    fn a_late_evening_start_joins_its_own_days_row() {
        // 23:30 on the day of BASE's midnight.
        let midnight = BASE - BASE % DAY;
        let late = midnight + 23 * 3600 + 1800;
        let mut records = Vec::new();
        let mut wellness = Vec::new();
        for i in 0..11i64 {
            let date = if i == 0 {
                late
            } else {
                midnight + (i + 1) * DAY
            };
            records.push(record(
                &format!("a{i}"),
                date,
                vec![lap("l", late_speed(i), "same", Some(1.0))],
            ));
            wellness.push(day(date, |d| {
                d.hrv = Some(50.0 + 20.0 * late_speed(i) + (i % 3) as f64 * 0.3)
            }));
        }
        // A row for the next day with a wild value must not be picked up.
        wellness.push(day(midnight + DAY, |d| d.hrv = Some(1000.0)));
        let out = section_correlations(&result(records), i64::MIN, i64::MAX, &wellness, true);
        match find(&out, "same", "hrv") {
            Some(FfiCorrelation::Mover { n: 11, r, .. }) => assert!(*r > 0.9),
            other => panic!("got {other:?}"),
        }
    }

    #[test]
    fn the_hrv_row_names_the_sources_of_the_days_it_read() {
        use crate::persistence::library_sources::FfiSourceKind;
        let (all, mut wellness) = series(12);
        for (i, d) in wellness.iter_mut().enumerate() {
            d.hrv_source = Some(if i % 2 == 0 {
                FfiSourceKind::Garmin
            } else {
                FfiSourceKind::Intervals
            });
        }
        // A day with no HRV names nothing, whatever source its row carries.
        wellness[0].hrv = None;
        wellness[0].hrv_source = Some(FfiSourceKind::AppleHealth);
        let out = section_correlations(&all, i64::MIN, i64::MAX, &wellness, true);
        let hrv: Vec<_> = out.iter().filter(|c| c.variable == "hrv").collect();
        assert_eq!(hrv.len(), 1);
        assert_eq!(
            hrv[0].hrv_sources,
            vec![FfiSourceKind::Garmin, FfiSourceKind::Intervals]
        );
        assert!(
            out.iter()
                .filter(|c| c.variable != "hrv")
                .all(|c| c.hrv_sources.is_empty())
        );
    }
}
