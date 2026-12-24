//! How a direction's efforts over a range stand and have moved: each counted
//! effort's rank by time, the quickest five, the improvement between the
//! latest efforts and the ones before, and how often the record fell.
//!
//! The improvement is computed here once, for the section ranking and the
//! section read alike, so the two never state different figures for the same
//! efforts.

use std::collections::HashMap;

use crate::stats::trend::DatedTime;
use crate::{
    FfiEffortProgress, FfiRecordStep, FfiSectionBestEffort, FfiSectionBestEfforts,
    FfiSectionChartPoint, FfiSectionProgress, SectionPerformanceResult,
};

/// The efforts a direction lists as its best.
pub(crate) const BEST_EFFORTS: u32 = 5;

/// What the improvement term compared, kept beside the clamped score so an
/// explanation can state the real change.
pub(crate) struct ImprovementSignal {
    /// The 0..1 ranking term, 0.5 when nothing was compared.
    pub score: f64,
    /// Signed fraction of the earlier time the athlete got faster by, before
    /// clamping: +0.14 is 14% faster, -1.5 is 150% slower. Absent when fewer
    /// than three efforts exist or the earlier time is not positive.
    pub change: Option<f64>,
    pub basis: Option<crate::FfiImprovementBasis>,
    /// The date of the oldest effort compared, in epoch seconds, absent when
    /// nothing was.
    pub since: Option<i64>,
}

impl ImprovementSignal {
    const NOTHING: Self = Self {
        score: 0.5,
        change: None,
        basis: None,
        since: None,
    };
}

/// Lap times in date order. Six or more compare the median of the latest three
/// with the median of the three before, three to five compare last with first.
///
/// Every effort given is counted: the ranking passes only those within reach of
/// the newest ([`crate::stats::trend::within_reach`]), and the section page
/// passes the range the athlete chose and states how far back it went.
pub(crate) fn improvement_signal(efforts: &[DatedTime]) -> ImprovementSignal {
    let n = efforts.len();
    let time = |at: usize| efforts[at].time;
    let (earlier, later, basis, compared) = if n >= 6 {
        let median = |from: usize| {
            let mut sorted = [time(from), time(from + 1), time(from + 2)];
            sorted.sort_by(f64::total_cmp);
            sorted[1]
        };
        (
            median(n - 6),
            median(n - 3),
            crate::FfiImprovementBasis::MedianOfThree,
            &efforts[n - 6..],
        )
    } else if n >= 3 {
        (
            time(0),
            time(n - 1),
            crate::FfiImprovementBasis::FirstToLast,
            efforts,
        )
    } else {
        return ImprovementSignal::NOTHING;
    };
    if earlier > 0.0 {
        // A positive change is faster, which is improving for a time.
        let change = (earlier - later) / earlier;
        ImprovementSignal {
            score: (change.clamp(-1.0, 1.0) + 1.0) / 2.0,
            change: Some(change),
            basis: Some(basis),
            since: compared.iter().map(|effort| effort.date).min(),
        }
    } else {
        ImprovementSignal::NOTHING
    }
}

/// Ranks each counted attempt within its direction by its float time, 1 for
/// the quickest. Equal times rank the older attempt first, since it set the
/// mark first, and two laps of one outing keep their order. An attempt outside
/// a route's distance band, or with no positive time, is not counted and has no
/// rank. Only a direction's standing tier is ranked, the one that may hold its
/// record: an estimated lap is charted and has no place unless no lap in its
/// direction was timed. `timed` is in date order, each point beside its float
/// time.
pub(crate) fn stamp_ranks(timed: &mut [(FfiSectionChartPoint, f64)]) {
    for (point, _) in timed.iter_mut() {
        point.rank = None;
    }
    for reverse in [false, true] {
        let counted: Vec<usize> = timed
            .iter()
            .enumerate()
            .filter(|(_, (point, time))| {
                (point.direction == "reverse") == reverse && counts(point, *time)
            })
            .map(|(index, _)| index)
            .collect();
        let mut counted =
            crate::persistence::records::standing_tier(counted, |&index| timed[index].0.estimated);
        counted.sort_by(|&a, &b| {
            timed[a]
                .1
                .total_cmp(&timed[b].1)
                .then_with(|| {
                    timed[a]
                        .0
                        .activity_date
                        .total_cmp(&timed[b].0.activity_date)
                })
                .then_with(|| a.cmp(&b))
        });
        for (place, index) in counted.into_iter().enumerate() {
            timed[index].0.rank = Some(place as u32 + 1);
        }
    }
}

fn counts(point: &FfiSectionChartPoint, time: f64) -> bool {
    !point.outside_distance_band && time.is_finite() && time > 0.0
}

/// Each direction's best efforts and progress over the range the ranked
/// `points` were cut to. `perf` is the whole included history the points were
/// read from, which holds each lap's float time and heart rate, and
/// `progressions` each direction's record progression over it, forward first.
pub(crate) fn section_efforts(
    points: &[FfiSectionChartPoint],
    perf: &SectionPerformanceResult,
    progressions: [&[FfiRecordStep]; 2],
    sport: Option<&str>,
    cutoff: i64,
    until: i64,
) -> (FfiSectionBestEfforts, FfiSectionProgress) {
    let laps: HashMap<(&str, &str), (f64, Option<f64>)> = perf
        .records
        .iter()
        .flat_map(|record| {
            let whole = record.laps.is_empty().then_some((
                (record.activity_id.as_str(), record.activity_id.as_str()),
                (record.best_time, None),
            ));
            record
                .laps
                .iter()
                .map(|lap| {
                    (
                        (record.activity_id.as_str(), lap.id.as_str()),
                        (lap.time, lap.avg_hr),
                    )
                })
                .chain(whole)
        })
        .collect();
    let [forward, reverse] = [false, true].map(|reverse| {
        let ranked: Vec<(&FfiSectionChartPoint, f64, Option<f64>)> = points
            .iter()
            .filter(|p| (p.direction == "reverse") == reverse)
            .filter_map(|p| {
                laps.get(&(p.activity_id.as_str(), p.lap_id.as_str()))
                    .map(|&(time, hr)| (p, time, hr))
            })
            .filter(|&(p, time, _)| counts(p, time))
            .collect();
        let steps = progressions[usize::from(reverse)];
        (
            best_efforts(&ranked, sport),
            progress(&ranked, steps, cutoff, until),
        )
    });
    (
        FfiSectionBestEfforts {
            forward: forward.0,
            reverse: reverse.0,
        },
        FfiSectionProgress {
            forward: forward.1,
            reverse: reverse.1,
        },
    )
}

fn best_efforts(
    ranked: &[(&FfiSectionChartPoint, f64, Option<f64>)],
    sport: Option<&str>,
) -> Vec<FfiSectionBestEffort> {
    let mut best: Vec<FfiSectionBestEffort> = ranked
        .iter()
        .filter_map(|&(point, time_secs, avg_hr)| {
            let rank = point.rank.filter(|&rank| rank <= BEST_EFFORTS)?;
            Some(FfiSectionBestEffort {
                rank,
                activity_id: point.activity_id.clone(),
                lap_id: point.lap_id.clone(),
                activity_name: point.activity_name.clone(),
                activity_date: point.activity_date,
                time_secs,
                speed: point.speed,
                pace_text: sport.and_then(|sport| super::pace_text::text_of(point.speed, sport)),
                avg_hr,
                avg_power: point.avg_power,
                is_record: point.is_best,
                is_recent_record: point.is_recent_best,
                estimated: point.estimated,
            })
        })
        .collect();
    best.sort_by_key(|effort| effort.rank);
    best
}

/// `None` for a direction with no counted effort. The improvement reads the
/// efforts in date order, as the ranking does; a record fall is a progression
/// step past the first dated inside the range.
fn progress(
    ranked: &[(&FfiSectionChartPoint, f64, Option<f64>)],
    steps: &[FfiRecordStep],
    cutoff: i64,
    until: i64,
) -> Option<FfiEffortProgress> {
    if ranked.is_empty() {
        return None;
    }
    let efforts: Vec<DatedTime> = ranked
        .iter()
        .map(|&(point, time, _)| DatedTime {
            date: point.activity_date as i64,
            time,
        })
        .collect();
    let improvement = improvement_signal(&efforts);
    // The first step is where the record starts, so it falls from nothing,
    // whatever gain the record is credited with over a later rival.
    let falls: Vec<f64> = steps
        .iter()
        .skip(1)
        .map(|step| step.activity_date)
        .filter(|&date| date >= cutoff as f64 && date <= until as f64)
        .collect();
    Some(FfiEffortProgress {
        effort_count: ranked.len() as u32,
        improvement_change: improvement.change,
        improvement_basis: improvement.basis,
        improvement_since: improvement.since.map(|date| date as f64),
        record_falls: falls.len() as u32,
        latest_record_fall: falls.into_iter().max_by(f64::total_cmp),
    })
}
