//! Screen reads for the sections family.

/// The section detail performance bundle, built from one sport's reads.
///
/// `read` answers a sport's included or excluded traversals over the whole
/// record: the lock holder from its caches, a pooled reader from SQLite.
/// Everything past that is arithmetic here, so the two paths give one answer,
/// and every figure on the screen is taken over one sport and one cutoff.
/// Each closure is one source a section and a route read differently.
#[allow(clippy::too_many_arguments)]
pub(crate) fn section_detail_from<R>(
    sports: &[(String, u32)],
    section_distance: Option<f64>,
    requested: Option<&str>,
    time_range_days: u32,
    range_end: Option<i64>,
    subject: crate::FfiPerformanceSubject,
    highlight: Option<&str>,
    self_report: bool,
    wellness_between: impl FnOnce(&str, &str) -> Vec<crate::FfiWellnessDay>,
    curves_of: impl FnOnce(Option<&str>) -> Option<std::sync::Arc<Option<crate::FfiSectionLapCurves>>>,
    efficiency_of: impl FnOnce(&str, i64, i64) -> Option<crate::FfiEfficiencyTrend>,
    line_of: impl FnOnce() -> Option<Vec<crate::GpsPoint>>,
    mut untimed_of: impl FnMut(Option<&str>) -> Vec<crate::SectionPerformanceRecord>,
    mut untimed_traversals_of: impl FnMut(Option<&str>, i64, i64) -> u32,
    mut read: R,
) -> crate::FfiSectionPerformanceData
where
    R: FnMut(
        Option<&str>,
        crate::persistence::fitness::performances::laps::Rows,
    ) -> std::sync::Arc<crate::SectionPerformanceResult>,
{
    use crate::persistence::fitness::performances::laps;
    use crate::persistence::sections::{chart_from_window, range_cutoff};

    let now = crate::persistence::sections::ranking::wall_now();
    let cutoff = range_cutoff(time_range_days, now);
    let until = range_end.unwrap_or(i64::MAX);
    let in_window =
        |r: &crate::SectionPerformanceRecord| (cutoff..=until).contains(&r.activity_date.0);

    // A sport is offered when it has a lap on the chart over the range, an
    // excluded lap to restore, or a pass that crosses no gate and is listed as
    // a partial lap. A sport with none would lead to an empty page. Its count
    // is the chart's laps plus the untimed passes that are complete
    // traversals, which is what the section's list row counts.
    let offered: Vec<(String, u32)> = sports
        .iter()
        .filter_map(|(sport, _)| {
            let timed = chart_from_window(&read(Some(sport), laps::Rows::Included), cutoff, until)
                .points
                .len() as u32;
            let restorable = read(Some(sport), laps::Rows::Excluded)
                .records
                .iter()
                .any(&in_window);
            let untimed = untimed_traversals_of(Some(sport), cutoff, until);
            let listed_only = untimed_of(Some(sport)).iter().any(&in_window);
            (timed + untimed > 0 || restorable || listed_only)
                .then(|| (sport.clone(), timed + untimed))
        })
        .collect();

    // A record is held within one sport, so ground more than one sport has
    // taken is answered for one of them: the one asked for, or the offered one
    // with the most traversals over the range. A tie keeps the sports' order,
    // which is most outings first.
    let most_traversed =
        offered
            .iter()
            .fold(None::<&(String, u32)>, |best, candidate| match best {
                Some(held) if held.1 >= candidate.1 => Some(held),
                _ => Some(candidate),
            });
    // The highlighted activity's own sport, read from which sport's laps hold
    // it, so opening a section or route from an activity lands where its
    // record was judged.
    let highlight_sport = highlight.and_then(|id| {
        offered.iter().map(|(sport, _)| sport).find(|sport| {
            [laps::Rows::Included, laps::Rows::Excluded]
                .into_iter()
                .any(|rows| {
                    read(Some(sport), rows)
                        .records
                        .iter()
                        .any(|r| r.activity_id == id)
                })
        })
    });
    let filter: Option<String> = match requested {
        Some(sport) => Some(sport.to_string()),
        None if sports.len() > 1 => highlight_sport
            .cloned()
            .or_else(|| most_traversed.map(|(sport, _)| sport.clone()))
            .or_else(|| sports.first().map(|(sport, _)| sport.clone())),
        None => None,
    };
    let sport_type = filter
        .clone()
        .or_else(|| sports.first().map(|(sport, _)| sport.clone()));

    let all = read(filter.as_deref(), laps::Rows::Included);
    let mut chart_data = chart_from_window(&all, cutoff, until);
    crate::persistence::sections::pace_gap::stamp_point_gaps(
        &mut chart_data.points,
        sport_type.as_deref(),
    );
    // Taken after the cached performances, so the highlighted attempt is no
    // part of any cache key and one cached read serves every activity.
    let scatter_focus = crate::persistence::sections::scatter_focus::scatter_focus(
        &mut chart_data.points,
        subject,
        highlight,
    );
    let performances = if time_range_days == 0 {
        all.as_ref().clone()
    } else {
        match all.records.first() {
            Some(first) => {
                let mut ranged = laps::summarise(
                    first.section_distance,
                    all.records
                        .iter()
                        .filter(|r| in_window(r))
                        .cloned()
                        .collect(),
                );
                ranged.outing_copies = all.outing_copies.clone();
                ranged
            }
            None => laps::empty(),
        }
    };

    let excluded = read(filter.as_deref(), laps::Rows::Excluded);
    let mut excluded_points = chart_from_window(&excluded, cutoff, until).points;
    for point in &mut excluded_points {
        // An excluded attempt is never a record, nor ranked or measured
        // against one.
        point.is_best = false;
        point.is_recent_best = false;
        point.rank = None;
        point.record_gap_secs = None;
        point.record_gap_speed = None;
    }
    crate::persistence::sections::scatter_focus::flag_against(
        &mut excluded_points,
        &scatter_focus,
        subject,
    );
    excluded_points.retain(|p| {
        !crate::persistence::sections::scatter_focus::is_undrawn(p, &scatter_focus, subject)
    });

    let sport_counts = offered
        .into_iter()
        .map(|(sport_type, count)| crate::FfiSectionSportCount { sport_type, count })
        .collect();

    let best_forward_is_record = shown_best_is_record(
        subject,
        &all,
        performances.best_forward_record.as_ref(),
        false,
    );
    let best_reverse_is_record = shown_best_is_record(
        subject,
        &all,
        performances.best_reverse_record.as_ref(),
        true,
    );
    let recent_of = |is_record: bool, shown: Option<&crate::SectionPerformanceRecord>| {
        crate::persistence::records::is_recent_when_record(
            is_record,
            shown.map_or(f64::NAN, |r| r.activity_date.0 as f64),
            crate::clock::Clock::now().now_wall_seconds as i64,
            crate::persistence::records::RECENT_RECORD_WINDOW_DAYS,
        )
    };
    let best_forward_is_recent_record =
        recent_of(best_forward_is_record, performances.best_forward_record.as_ref());
    let best_reverse_is_recent_record =
        recent_of(best_reverse_is_record, performances.best_reverse_record.as_ref());
    let trend_curves = crate::stats::trend_curve::trend_curves(&chart_data.points);
    let histograms = crate::persistence::sections::attempt_histogram::section_histograms(
        &chart_data.points,
        section_distance,
    );
    // Beside the other figures over the range's attempts and read by none of
    // them, before the scatter leaves any undrawn.
    let adjusted = crate::persistence::sections::grade_adjusted::grade_adjusted(
        &chart_data.points,
        &scatter_focus,
        subject,
        section_distance,
        sport_type.as_deref(),
        highlight,
        line_of,
    );
    let (grade_adjusted, grade_adjusted_withheld) = match adjusted {
        Ok(adjusted) => (Some(adjusted), None),
        Err(reason) => (None, Some(reason)),
    };
    let days = chart_data.points.iter().filter_map(|p| {
        crate::persistence::sections::correlations::local_day(p.activity_date as i64)
    });
    let wellness = match (days.clone().min(), days.max()) {
        (Some(oldest), Some(newest)) => wellness_between(&oldest, &newest),
        _ => Vec::new(),
    };
    let correlations = crate::persistence::sections::correlations::section_correlations(
        &all,
        cutoff,
        until,
        &wellness,
        self_report,
    );
    // Computed over the whole history against its reference, so a range only
    // filters which laps are drawn. `None` from the source leaves them owed.
    let whole_curves = curves_of(filter.as_deref());
    let curves_pending = whole_curves.is_none();
    let curves = whole_curves.as_deref().and_then(|curves| {
        curves.as_ref().and_then(|curves| {
            crate::persistence::sections::lap_curves::in_range(curves, cutoff, until, highlight)
        })
    });
    // Over the efforts the chart plots for the range, so the card never counts
    // efforts the header and the chart leave out.
    let efficiency_trend = sport_type
        .as_deref()
        .and_then(|sport| efficiency_of(sport, cutoff, until));
    // Over the whole record, like the ring: a range only filters what is drawn.
    let mut record_progression = crate::FfiRecordProgressions {
        forward: record_progression_of(subject, &all, false),
        reverse: record_progression_of(subject, &all, true),
    };
    // Over the range's counted efforts, before the scatter leaves any undrawn,
    // with the record falls read off the whole progression before it is cut
    // to what the scatter draws.
    let (best_efforts, progress) = crate::persistence::sections::progress::section_efforts(
        &chart_data.points,
        &all,
        [&record_progression.forward, &record_progression.reverse],
        sport_type.as_deref(),
        cutoff,
        until,
    );
    for (steps, range) in [
        (
            &mut record_progression.forward,
            scatter_focus.forward.as_ref(),
        ),
        (
            &mut record_progression.reverse,
            scatter_focus.reverse.as_ref(),
        ),
    ] {
        crate::persistence::sections::pace_gap::stamp_step_gains(steps, sport_type.as_deref());
        crate::persistence::sections::scatter_focus::limit_progression(steps, range, subject);
    }

    // Taken after the histograms, which still count the outside-band attempts
    // the scatter leaves undrawn, and the attempt list keeps every attempt.
    chart_data.points.retain(|p| {
        !crate::persistence::sections::scatter_focus::is_undrawn(p, &scatter_focus, subject)
    });

    let preview = page_preview(&performances);
    let mut data = crate::FfiSectionPerformanceData {
        best_forward_is_record,
        best_reverse_is_record,
        best_forward_is_recent_record,
        best_reverse_is_recent_record,
        sport_type,
        sport_counts,
        calendar_summary: crate::persistence::fitness::derivations::calendar_from(&all, now),
        lap_records: lap_records(
            subject,
            &all,
            &excluded.records,
            &untimed_of(filter.as_deref()),
            cutoff,
            until,
            now,
        ),
        performances,
        chart_data,
        excluded_points,
        trend_curves,
        histograms,
        correlations,
        correlation_floor: crate::persistence::sections::correlations::MIN_PAIRS as u32,
        curves,
        curves_pending,
        efficiency_trend,
        scatter_focus,
        record_progression,
        forward_line: None,
        reverse_line: None,
        preview,
        best_efforts,
        progress,
        grade_adjusted,
        grade_adjusted_withheld,
    };
    crate::persistence::sections::pace_text::stamp_detail(&mut data);
    data.forward_line = crate::persistence::sections::ranking::direction_line(
        &data.chart_data.points,
        data.performances.forward_stats.as_ref(),
        &all,
        data.sport_type.as_deref(),
        false,
    );
    data.reverse_line = crate::persistence::sections::ranking::direction_line(
        &data.chart_data.points,
        data.performances.reverse_stats.as_ref(),
        &all,
        data.sport_type.as_deref(),
        true,
    );
    data
}

/// The best and latest attempt a map sheet previews: the faster of the two
/// directions' bests, and the attempt with the newest date.
pub(crate) fn page_preview(result: &crate::SectionPerformanceResult) -> crate::FfiPagePreview {
    let effort = |r: &crate::SectionPerformanceRecord| crate::FfiPreviewEffort {
        activity_id: r.activity_id.clone(),
        activity_name: r.activity_name.clone(),
        time_seconds: r.best_time,
    };
    let best = [&result.best_forward_record, &result.best_reverse_record]
        .into_iter()
        .flatten()
        .min_by(|a, b| a.best_time.total_cmp(&b.best_time));
    // A visit with no counted lap has no time, so it is never the latest.
    let latest = result
        .records
        .iter()
        .filter(|r| r.best_time > 0.0)
        .max_by_key(|r| r.activity_date.0);
    crate::FfiPagePreview {
        best: best.map(effort),
        latest: latest.map(effort),
    }
}

/// What a map sheet previews of an activity's page: each record encounter on a
/// section the page draws, with the activity's time there.
pub(crate) fn activity_preview(
    encounters: &[crate::FfiSectionEncounter],
    pr_section_ids: &[String],
) -> crate::FfiActivityPreview {
    crate::FfiActivityPreview {
        records: encounters
            .iter()
            .filter(|e| e.is_pr && pr_section_ids.contains(&e.section_id))
            .map(|e| crate::FfiPreviewRecord {
                section_name: e.section_name.clone(),
                time_seconds: e.lap_time,
            })
            .collect(),
    }
}

/// Whether the best a direction shows is that direction's record: the same lap
/// as the best over the whole included history, and that history's record. A
/// ranged view's best that is not the whole record's is only the best of its
/// range.
pub(super) fn shown_best_is_record(
    subject: crate::FfiPerformanceSubject,
    all: &crate::SectionPerformanceResult,
    shown: Option<&crate::SectionPerformanceRecord>,
    reverse: bool,
) -> bool {
    let Some(shown) = shown else {
        return false;
    };
    let whole = if reverse {
        all.best_reverse_record.as_ref()
    } else {
        all.best_forward_record.as_ref()
    };
    let Some(whole) = whole else {
        return false;
    };
    whole.activity_id == shown.activity_id
        && whole.best_time == shown.best_time
        && match subject {
            crate::FfiPerformanceSubject::Section => {
                crate::persistence::records::is_section_record_pr(all, whole)
            }
            crate::FfiPerformanceSubject::Route => {
                crate::persistence::records::is_route_record_pr(all, whole)
            }
        }
}

/// The record progression of one direction under the rule of what is shown: a
/// route's waits for its floor of outings, a section's has none.
fn record_progression_of(
    subject: crate::FfiPerformanceSubject,
    all: &crate::SectionPerformanceResult,
    reverse: bool,
) -> Vec<crate::FfiRecordStep> {
    match subject {
        crate::FfiPerformanceSubject::Section => {
            crate::persistence::records::section_record_progression(all, reverse)
        }
        crate::FfiPerformanceSubject::Route => {
            crate::persistence::records::route_record_progression(all, reverse)
        }
    }
}

/// The lap list's rows: every lap of each activity dated at or after the
/// cutoff, the record lap of each direction over the whole included history
/// flagged, so a range filters the rows and never moves the record.
pub(super) fn lap_records(
    subject: crate::FfiPerformanceSubject,
    all: &crate::SectionPerformanceResult,
    excluded: &[crate::SectionPerformanceRecord],
    untimed: &[crate::SectionPerformanceRecord],
    cutoff: i64,
    until: i64,
    now: i64,
) -> Vec<crate::SectionPerformanceRecord> {
    let in_range = |records: &[crate::SectionPerformanceRecord]| -> Vec<_> {
        records
            .iter()
            .filter(|r| (cutoff..=until).contains(&r.activity_date.0))
            .cloned()
            .collect()
    };
    let (included, excluded, untimed) = (
        in_range(&all.records),
        in_range(excluded),
        in_range(untimed),
    );
    let record_laps: Vec<(&str, &str)> = [false, true]
        .into_iter()
        .filter_map(|reverse| match subject {
            crate::FfiPerformanceSubject::Section => {
                crate::persistence::records::section_record_lap(all, reverse)
            }
            crate::FfiPerformanceSubject::Route => {
                crate::persistence::records::route_record_lap(all, reverse)
            }
        })
        .map(|(record, lap)| (record.activity_id.as_str(), lap.id.as_str()))
        .collect();
    with_unlisted_laps(&included, &[&excluded, &untimed])
        .into_iter()
        .map(|mut record| {
            for lap in &mut record.laps {
                lap.is_record = !lap.excluded
                    && record_laps
                        .iter()
                        .any(|(activity, id)| *activity == record.activity_id && *id == lap.id);
                lap.is_recent_record = crate::persistence::records::is_recent_when_record(
                    lap.is_record,
                    record.activity_date.0 as f64,
                    now,
                    crate::persistence::records::RECENT_RECORD_WINDOW_DAYS,
                );
            }
            record
        })
        .collect()
}

/// Each activity's laps, the counted ones with the excluded and the untimed
/// ones in track order, so a lap the athlete excluded stays listed beside the
/// ones that count and a pass that crosses no gate is listed as a partial
/// one. An activity with every lap excluded is listed too: its laps are how
/// it comes back.
pub(super) fn with_unlisted_laps(
    included: &[crate::SectionPerformanceRecord],
    unlisted: &[&[crate::SectionPerformanceRecord]],
) -> Vec<crate::SectionPerformanceRecord> {
    let mut by_activity: std::collections::BTreeMap<&str, crate::SectionPerformanceRecord> =
        included
            .iter()
            .map(|r| (r.activity_id.as_str(), r.clone()))
            .collect();
    for record in unlisted.iter().copied().flatten() {
        match by_activity.get_mut(record.activity_id.as_str()) {
            Some(listed) => listed.laps.extend(record.laps.iter().cloned()),
            None => {
                by_activity.insert(record.activity_id.as_str(), record.clone());
            }
        }
    }
    let mut records: Vec<crate::SectionPerformanceRecord> = by_activity
        .into_values()
        .map(|mut record| {
            record.laps.sort_by_key(|lap| lap.start_index);
            record.lap_count = record.laps.len() as u32;
            record
        })
        .collect();
    records.sort_by(|a, b| {
        a.activity_date
            .cmp(&b.activity_date)
            .then_with(|| a.activity_id.cmp(&b.activity_id))
    });
    records
}

/// This activity's own line through each section it traversed.
///
/// Shared by the engine path and the pooled one: the arithmetic is over a track
/// and a set of polylines, and neither of those is a tier.
pub(super) fn section_traces(
    track: &[crate::GpsPoint],
    targets: &[(String, Vec<crate::GpsPoint>)],
) -> Vec<crate::FfiSectionTrace> {
    if track.len() < 3 {
        return Vec::new();
    }
    targets
        .iter()
        .filter(|(_, polyline)| polyline.len() >= 2)
        .filter_map(|(section_id, polyline)| {
            let tree = tracematch::sections::build_rtree(polyline);
            let trace = tracematch::sections::extract_activity_trace(track, polyline, &tree);
            if trace.is_empty() {
                return None;
            }
            Some(crate::FfiSectionTrace {
                section_id: section_id.clone(),
                encoded_coords: crate::persistence::codec::encode_polyline(&trace),
            })
        })
        .collect()
}

#[derive(Default)]
pub(super) struct SectionPrStanding {
    pub(super) standing_count: u32,
    pub(super) percentile_faster: Option<u32>,
    pub(super) previous_best_time: Option<f64>,
    pub(super) previous_best_date: Option<f64>,
    pub(super) delta_seconds: Option<f64>,
}

/// The passes of a section that may stand for its figures, both directions:
/// the same set the record and its standing are read from.
pub(super) fn section_traversals(records: &[crate::SectionPerformanceRecord]) -> u32 {
    [false, true]
        .into_iter()
        .map(|reverse| {
            crate::persistence::records::record_eligible_laps_in(records, reverse).count() as u32
        })
        .sum()
}

pub(super) fn section_pr_standing(
    records: &[crate::SectionPerformanceRecord],
    record: &crate::SectionPerformanceRecord,
    reverse: bool,
    outings: &crate::persistence::records::Outings,
) -> SectionPrStanding {
    let mut laps: Vec<_> =
        crate::persistence::records::record_eligible_laps_in(records, reverse).collect();
    let standing_count = laps.len() as u32;
    let Some(pr_index) = laps.iter().position(|(activity, lap)| {
        activity.activity_id == record.activity_id && lap.time == record.best_time
    }) else {
        return SectionPrStanding {
            standing_count,
            ..Default::default()
        };
    };
    laps.remove(pr_index);
    let slower = laps
        .iter()
        .filter(|(_, lap)| lap.time > record.best_time)
        .count();
    let percentile_faster = crate::persistence::records::share_slower(slower, standing_count)
        .map(|share| share.round() as u32);
    // A previous best is a lap from another outing, set before the record.
    let own_outing = outings.key(&record.activity_id);
    let previous = laps
        .into_iter()
        .filter(|(activity, _)| {
            outings.key(&activity.activity_id) != own_outing
                && activity.activity_date.0 < record.activity_date.0
        })
        .min_by(|(_, a), (_, b)| a.time.total_cmp(&b.time));
    SectionPrStanding {
        standing_count,
        percentile_faster,
        previous_best_time: previous.map(|(_, lap)| lap.time),
        previous_best_date: previous.map(|(activity, _)| activity.activity_date.0 as f64),
        delta_seconds: previous.map(|(_, lap)| lap.time - record.best_time),
    }
}
