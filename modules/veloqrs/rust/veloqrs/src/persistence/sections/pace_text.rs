//! Pace text for the speeds a section read carries, written once here so the
//! front end prints the engine's text and works none out.

use crate::sport::is_swimming;
use crate::sport::reads_as_pace;
use crate::units::{pace_unit_metres, sport_pace_text};
use crate::{
    CalendarDirectionBest, CalendarSummary, DirectionStats, FfiAttemptHistogram, FfiFocusRange,
    FfiPaceText, FfiPaceTick, FfiSectionChartPoint, FfiSectionPerformanceData,
    SectionPerformanceRecord, SectionPerformanceResult,
};

/// A speed as text for a sport read as a pace, `None` for any other sport.
pub(crate) fn text_of(speed: f64, sport: &str) -> Option<FfiPaceText> {
    sport_pace_text(speed, sport).map(|(metric_text, imperial_text)| FfiPaceText {
        metric_text,
        imperial_text,
    })
}

fn stamp_points(points: &mut [FfiSectionChartPoint], sport: &str) {
    for point in points {
        point.speed_pace = text_of(point.speed, sport);
    }
}

fn stamp_records(records: &mut [SectionPerformanceRecord], sport: &str) {
    for record in records {
        record.best_pace_text = text_of(record.best_pace, sport);
        record.avg_pace_text = text_of(record.avg_pace, sport);
        for lap in &mut record.laps {
            lap.pace_text = text_of(lap.pace, sport);
        }
    }
}

fn stamp_record(record: &mut Option<SectionPerformanceRecord>, sport: &str) {
    stamp_records(
        record
            .as_mut()
            .map(std::slice::from_mut)
            .unwrap_or_default(),
        sport,
    );
}

fn stamp_stats(stats: &mut Option<DirectionStats>, sport: &str) {
    if let Some(stats) = stats {
        stats.avg_pace_text = stats.avg_speed.and_then(|speed| text_of(speed, sport));
    }
}

fn stamp_best(best: &mut Option<CalendarDirectionBest>, sport: &str) {
    if let Some(best) = best {
        best.best_pace_text = text_of(best.best_pace, sport);
    }
}

fn stamp_calendar(calendar: &mut CalendarSummary, sport: &str) {
    stamp_best(&mut calendar.forward_pr, sport);
    stamp_best(&mut calendar.reverse_pr, sport);
    for year in &mut calendar.years {
        stamp_best(&mut year.forward, sport);
        stamp_best(&mut year.reverse, sport);
        for month in &mut year.months {
            stamp_best(&mut month.forward, sport);
            stamp_best(&mut month.reverse, sport);
        }
    }
}

fn stamp_performances(performances: &mut SectionPerformanceResult, sport: &str) {
    stamp_records(&mut performances.records, sport);
    stamp_record(&mut performances.best_forward_record, sport);
    stamp_record(&mut performances.best_reverse_record, sport);
    stamp_stats(&mut performances.forward_stats, sport);
    stamp_stats(&mut performances.reverse_stats, sport);
}

/// Pace steps, in seconds, a tick may be spaced at, smallest first.
const PACE_TICK_STEPS: [f64; 8] = [5.0, 10.0, 15.0, 30.0, 60.0, 120.0, 300.0, 600.0];

/// Most ticks an axis carries.
const MAX_PACE_TICKS: u32 = 5;

/// Marks at round pace values between the speeds `low` and `high`, fastest
/// first: multiples of the smallest step that leaves at most five of them, in
/// seconds per kilometre or mile, or per 100 m or 100 yd for a swim. Empty for
/// a sport read as a speed, and when fewer than two fall inside.
pub(crate) fn round_pace_ticks(
    low: f64,
    high: f64,
    sport: &str,
    is_metric: bool,
) -> Vec<FfiPaceTick> {
    if !reads_as_pace(sport) || !(low.is_finite() && high.is_finite() && low > 0.0 && high > low) {
        return Vec::new();
    }
    let unit_metres = pace_unit_metres(is_swimming(sport), is_metric);
    let fast = unit_metres / high;
    let slow = unit_metres / low;
    PACE_TICK_STEPS
        .iter()
        .map(|&step| {
            let first = (fast / step).ceil() as u32;
            let last = (slow / step).floor() as u32;
            (step, first, last)
        })
        .find(|&(_, first, last)| last >= first && last - first < MAX_PACE_TICKS)
        .map(|(step, first, last)| {
            (first..=last)
                .filter_map(|n| {
                    let speed = unit_metres / (f64::from(n) * step);
                    text_of(speed, sport).map(|pace| FfiPaceTick { speed, pace })
                })
                .collect::<Vec<_>>()
        })
        .filter(|ticks| ticks.len() >= 2)
        .unwrap_or_default()
}

pub(super) fn stamp_focus(focus: &mut Option<FfiFocusRange>, sport: &str) {
    if let Some(range) = focus {
        range.low_pace = text_of(range.low, sport);
        range.mid_pace = text_of((range.low + range.high) / 2.0, sport);
        range.high_pace = text_of(range.high, sport);
        range.pace_ticks_metric = round_pace_ticks(range.low, range.high, sport, true);
        range.pace_ticks_imperial = round_pace_ticks(range.low, range.high, sport, false);
    }
}

pub(super) fn stamp_histogram(histogram: &mut Option<FfiAttemptHistogram>, sport: &str) {
    if let Some(histogram) = histogram {
        histogram.edge_pace = histogram.edge_speeds.as_ref().and_then(|speeds| {
            crate::sport::reads_as_pace(sport)
                .then(|| speeds.iter().map(|&speed| text_of(speed, sport)).collect())
        });
    }
}

/// Writes pace text on every speed of a section read, for the sport it
/// answers. A read with no sport, or a sport read as a speed, carries none.
pub(crate) fn stamp_detail(data: &mut FfiSectionPerformanceData) {
    let Some(sport) = data.sport_type.clone() else {
        return;
    };
    stamp_points(&mut data.chart_data.points, &sport);
    stamp_points(&mut data.excluded_points, &sport);
    stamp_performances(&mut data.performances, &sport);
    stamp_records(&mut data.lap_records, &sport);
    stamp_focus(&mut data.scatter_focus.forward, &sport);
    stamp_focus(&mut data.scatter_focus.reverse, &sport);
    stamp_histogram(&mut data.histograms.forward, &sport);
    stamp_histogram(&mut data.histograms.reverse, &sport);
    if let Some(calendar) = &mut data.calendar_summary {
        stamp_calendar(calendar, &sport);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lap(pace: f64) -> crate::SectionLap {
        crate::SectionLap {
            pace_text: None,
            id: "l".into(),
            activity_id: "a".into(),
            time: 100.0,
            pace,
            distance: 500.0,
            direction: "same".into(),
            start_index: 0,
            end_index: 1,
            avg_hr: None,
            avg_power: None,
            coverage: None,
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

    #[test]
    fn a_lap_reads_as_pace_text_for_a_run_and_none_for_a_ride() {
        let mut record = crate::SectionPerformanceRecord {
            activity_id: "a".into(),
            activity_name: "a".into(),
            activity_date: crate::WholeNumber(0),
            laps: vec![lap(3.0)],
            lap_count: 1,
            best_time: 100.0,
            best_pace: 3.0,
            best_pace_text: None,
            best_forward_time: None,
            best_reverse_time: None,
            best_estimated: false,
            avg_time: 100.0,
            avg_pace: 3.0,
            avg_pace_text: None,
            direction: "same".into(),
            section_distance: 500.0,
        };
        stamp_records(std::slice::from_mut(&mut record), "Run");
        assert_eq!(
            record.laps[0].pace_text.as_ref().unwrap().metric_text,
            "5:33"
        );
        stamp_records(std::slice::from_mut(&mut record), "Ride");
        assert_eq!(record.laps[0].pace_text, None);
    }
}
