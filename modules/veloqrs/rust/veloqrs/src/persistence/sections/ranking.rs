//! Weighted section relevance ranking.

use super::super::PersistentEngine;
use super::progress::improvement_signal;

/// A ranked section's median has to move by this fraction before the chip
/// calls it improving or declining. Matches the feed card deadband.
pub(crate) const TREND_DEADBAND: f64 = 0.02;
pub(crate) const SECTION_TREND_MAX_AGE_DAYS: u32 = 28;

pub(crate) fn eligible_trend(trend: i8, days_since_last: u32, max_age_days: u32) -> Option<i8> {
    (trend != 0 && days_since_last <= max_age_days).then_some(trend)
}

// What a lap has to be before the ranking scores it: not a `partial` overlap,
// and covering enough of the section to stand as a traversal of it.
//
// The same two rules the indicators and the performances apply, and for the
// same reason. The backfill writes a lap time to any row whose end index is
// past its start, so a 200 m fragment of a 2 km section carries one, and
// without these the fragment enters the medians, takes `best_time_secs` and
// makes the trend read as a large gain, while the section screen and the feed
// badge for the same section go on showing the full lap.
use crate::persistence::records::complete_traversal_clause;

/// The same traversal join the per-sport read runs, with no sport filter and
/// the sport carried on each row, so one statement answers every sport.
const TRAVERSALS_BY_SPORT: &str =
    "SELECT s.id, s.name, sa.lap_time, am.date, am.sport_type, sa.direction,
                       sa.activity_id, sa.projected_m
                 FROM sections s
                 JOIN section_activities sa ON s.id = sa.section_id
                 JOIN activity_metrics am ON sa.activity_id = am.activity_id
                 WHERE sa.excluded = 0 AND sa.lap_time IS NOT NULL
                   AND s.disabled = 0 AND s.superseded_by IS NULL";

/// One section traversal, as the ranking query answers it. Rank is within one
/// sport: a run's lap and a ride's over the same ground are not comparable
/// efforts, so the rows are grouped by sport before any of them are scored.
struct TraversalRow {
    section_id: String,
    section_name: String,
    lap_time: f64,
    activity_date: i64,
    /// `same` or `reverse`, as the junction row stores it. A climb and a
    /// descent of one section are not comparable efforts.
    direction: String,
    /// The activity the traversal belongs to: the trend counts one time per
    /// activity, and the stored path matches it to a best time afterwards.
    activity_id: String,
    /// The lap's time was projected to a gate far enough to be an estimate,
    /// so it can be the section's best only when nothing better stands.
    estimated: bool,
}

/// The chart's headline best time, and whether it is an estimate: the shortest
/// time in the section's own direction.
///
/// A record is a beat over the same section and direction pair, which is what
/// `persistence/records.rs` writes, so a quicker traversal the other way is a
/// different effort and cannot be the best. A section only ever ridden in
/// reverse still has a best: with no forward traversal to pick from, the rule
/// applies to the direction that exists rather than answering nothing. An
/// attempt outside a route's distance band is never the best, and an
/// estimated lap is the best only when no lap timed on the ground stands in
/// its direction. The third value is whether that lap is the one the section's
/// record stands on, as `stamp_records` rang it over every included traversal.
fn best_time_secs(points: &[crate::FfiSectionChartPoint]) -> (Option<f64>, bool, bool) {
    quickest_of(points, |p| p.direction != "reverse")
        .or_else(|| quickest_of(points, |_| true))
        .map_or((None, false, false), |p| {
            (Some(f64::from(p.section_time)), p.estimated, p.is_best)
        })
}

/// The quickest counted attempt among the points `keep` admits. An attempt
/// outside a route's distance band is never counted, and an estimated lap
/// stands only when no lap timed on the ground does.
fn quickest_of(
    points: &[crate::FfiSectionChartPoint],
    keep: impl Fn(&crate::FfiSectionChartPoint) -> bool,
) -> Option<&crate::FfiSectionChartPoint> {
    let counted: Vec<_> = points
        .iter()
        .filter(|p| p.section_time > 0 && !p.outside_distance_band && keep(p))
        .collect();
    crate::persistence::records::standing_tier(counted, |p| p.estimated)
        .into_iter()
        .min_by_key(|p| p.section_time)
}

/// One direction's line under a card's stats: the quickest counted attempt
/// in that direction among the range's chart points, by the headline best's
/// rule, beside that direction's average. `None` when the direction has no
/// counted attempt. Read after the pace text is stamped, so both figures
/// carry it. The direction's record is read over the whole of `perf`, so a
/// range that holds no record lap still names it.
pub(crate) fn direction_line(
    points: &[crate::FfiSectionChartPoint],
    stats: Option<&crate::DirectionStats>,
    perf: &crate::SectionPerformanceResult,
    sport: Option<&str>,
    reverse: bool,
) -> Option<crate::FfiDirectionLine> {
    let best = quickest_of(points, |p| (p.direction == "reverse") == reverse)?;
    let record = crate::persistence::records::section_record_lap(perf, reverse);
    Some(crate::FfiDirectionLine {
        best_time_secs: f64::from(best.section_time),
        best_estimated: best.estimated,
        best_is_record: best.is_best,
        best_is_recent_record: crate::persistence::records::is_recent_when_record(
            best.is_best,
            best.activity_date,
            crate::clock::Clock::now().now_wall_seconds,
            crate::persistence::records::RECENT_RECORD_WINDOW_DAYS,
        ),
        record_time_secs: record.map(|(_, lap)| lap.time),
        record_activity_id: record.map(|(holder, _)| holder.activity_id.clone()),
        record_pace_text: record
            .zip(sport)
            .and_then(|((_, lap), sport)| super::pace_text::text_of(lap.pace, sport)),
        best_pace_text: best.speed_pace.clone(),
        avg_time_secs: stats.and_then(|s| s.avg_time),
        avg_pace_text: stats.and_then(|s| s.avg_pace_text.clone()),
    })
}

/// Rings the lap holding the section's record in each direction, judged on
/// float time over the whole of `perf`. A tie, a lone outing or an attempt
/// outside a route's distance band rings nothing.
fn stamp_records(
    points: &mut [crate::FfiSectionChartPoint],
    perf: &crate::SectionPerformanceResult,
) {
    let now = crate::clock::Clock::now().now_wall_seconds;
    for reverse in [false, true] {
        let Some((record, lap)) = crate::persistence::records::section_record_lap(perf, reverse)
        else {
            continue;
        };
        for point in points.iter_mut() {
            if point.lap_id == lap.id && point.activity_id == record.activity_id {
                point.is_best = true;
                point.is_recent_best = crate::persistence::records::is_recent_record(
                    point.activity_date,
                    now,
                    crate::persistence::records::RECENT_RECORD_WINDOW_DAYS,
                );
            }
        }
    }
}

impl PersistentEngine {
    /// Get sections ranked by weighted composite relevance score.
    ///
    /// For each section matching the sport type, computes a weighted score from:
    /// - Recency (0.35): exp(-days_since_last / 180.0), half-life ~125 days
    /// - Improvement signal (0.30): median of last 3 vs previous 3 efforts
    /// - Anomaly detection (0.20): z-score of most recent effort
    /// - Engagement (0.15): ln(traversal_count) / ln(max_traversal_count)
    ///
    /// Returns top `limit` sections sorted by relevance_score descending.
    pub fn get_ranked_sections(
        &self,
        sport_type: &str,
        limit: u32,
    ) -> Vec<crate::FfiRankedSection> {
        self.ranked_sections(sport_type, limit, None)
    }

    /// Ranked sections whose most recent traversal is at least
    /// `stale_threshold_days` old.
    ///
    /// The stale-PR insight wanted these and had nothing to ask for them with, so
    /// it took the whole ranked list for every sport with no limit and discarded
    /// all but the stale ones. The cut belongs in the query: it is one traversal
    /// join per sport per insights pass, and it grows with years of use rather
    /// than with the window asked for.
    ///
    /// The bound is on each section's latest traversal, not on the rows, because
    /// `best_time_secs` and the improvement signal are computed over every
    /// traversal a section has. Filtering rows by date would change the times.
    pub fn get_stale_ranked_sections(
        &self,
        sport_type: &str,
        stale_threshold_days: u32,
    ) -> Vec<crate::FfiRankedSection> {
        let cutoff = stale_cutoff(wall_now(), stale_threshold_days);
        self.ranked_sections(sport_type, u32::MAX, Some(cutoff))
    }

    /// Every sport's ranked sections, from one pass over the traversal join.
    ///
    /// The ranking is per sport and stays per sport: a run's lap and a ride's
    /// over the same ground are not comparable efforts. What was per sport and
    /// need not be is the read. Asking sport by sport walked
    /// `sections`-`section_activities`-`activity_metrics` once per sport for
    /// the same rows, so the cost grew with the number of sports an athlete
    /// has rather than with the number of sections.
    ///
    /// A sport with no traversals is still answered, with an empty list, so the
    /// caller's chips do not come and go with the data.
    pub fn get_ranked_sections_by_sports(
        &self,
        sport_types: &[String],
        limit: u32,
    ) -> Vec<crate::FfiRankedSectionsBySport> {
        self.ensure_named_overlay();
        let names = self.named_overlay_cached_names();
        pooled::ranked_sections_by_sports(&self.db, sport_types, limit, &names)
    }

    fn ranked_sections(
        &self,
        sport_type: &str,
        limit: u32,
        last_traversal_at_or_before: Option<i64>,
    ) -> Vec<crate::FfiRankedSection> {
        self.ensure_named_overlay();
        let names = self.named_overlay_cached_names();
        pooled::ranked_sections(
            &self.db,
            sport_type,
            limit,
            last_traversal_at_or_before,
            &names,
        )
    }

    /// Workout-section list for the home screen. Composes `get_ranked_sections`
    /// (or a visit-count fallback) with per-section performance lookups so TS
    /// receives enriched rows in a single FFI round-trip instead of N+1 calls.
    ///
    /// Both paths answer alike: the trend is `outing_trend` at
    /// `TREND_DEADBAND` (the last three outings against up to nine before, one
    /// time per activity, among those within its reach of the newest, so six
    /// are needed),
    /// the last time is the newest effort, days
    /// since is zero for today, and a missing name is the localised section
    /// word.
    pub fn get_workout_sections_for_sport(
        &mut self,
        sport_type: &str,
        limit: u32,
    ) -> Vec<crate::FfiWorkoutSection> {
        self.ensure_named_overlay();
        let names = self.named_overlay_cached_names();
        let candidates = pooled::workout_candidates(&self.db, sport_type, limit, &names);
        pooled::workout_sections(candidates, wall_now(), |id| {
            self.get_section_performances_filtered(id, Some(sport_type))
        })
    }
}

/// The record the Today banner calls a PR, with the time it beat.
fn banner_record(
    perf: &crate::SectionPerformanceResult,
) -> Option<(&crate::SectionPerformanceRecord, Option<f64>)> {
    crate::persistence::records::headline_section_record(perf).map(|(_, r)| {
        (
            r,
            crate::persistence::records::section_record_rival(perf, r),
        )
    })
}

fn enrich_from_ranked(
    rs: crate::FfiRankedSection,
    perf: crate::SectionPerformanceResult,
    now: i64,
) -> crate::FfiWorkoutSection {
    if perf.records.is_empty() {
        return crate::FfiWorkoutSection {
            id: rs.section_id,
            name: section_name_or_word(rs.section_name),
            pr_time_secs: positive(rs.best_time_secs),
            previous_best_time_secs: None,
            last_time_secs: positive(rs.median_recent_secs),
            days_since_last: Some(rs.days_since_last as i32),
            pr_days_ago: None,
            trend: Some(rs.trend),
        };
    }

    let banner = banner_record(&perf);
    let pr_time_secs = banner.map(|(r, _)| r.best_time);
    let pr_days_ago =
        banner.map(|(r, _)| crate::calendar_days_between(r.activity_date.0, now) as i32);
    let previous_best_time_secs = banner.and_then(|(_, rival)| rival);

    let mut sorted: Vec<_> = perf.records.clone();
    sorted.sort_by_key(|b| std::cmp::Reverse(b.activity_date));
    // A visit with no counted lap has no time to show, not a zero one.
    let last_time_secs = sorted
        .iter()
        .find(|r| r.best_time > 0.0)
        .map(|r| r.best_time);
    let days_since_last = sorted
        .first()
        .map(|r| crate::calendar_days_between(r.activity_date.0, now) as i32);

    crate::FfiWorkoutSection {
        id: rs.section_id,
        name: section_name_or_word(rs.section_name),
        pr_time_secs,
        previous_best_time_secs,
        last_time_secs,
        days_since_last,
        pr_days_ago,
        trend: Some(rs.trend),
    }
}

fn enrich_from_summary(
    summary: crate::SectionSummary,
    perf: crate::SectionPerformanceResult,
    now: i64,
) -> crate::FfiWorkoutSection {
    let banner = banner_record(&perf);
    let pr_time_secs = banner.map(|(r, _)| r.best_time);
    let pr_days_ago =
        banner.map(|(r, _)| crate::calendar_days_between(r.activity_date.0, now) as i32);
    let previous_best_time_secs = banner.and_then(|(_, rival)| rival);

    let mut sorted = perf.records.clone();
    sorted.sort_by_key(|b| std::cmp::Reverse(b.activity_date));
    // A visit with no counted lap has no time to show, not a zero one.
    let last_time_secs = sorted
        .iter()
        .find(|r| r.best_time > 0.0)
        .map(|r| r.best_time);
    let days_since_last = sorted
        .first()
        .map(|r| crate::calendar_days_between(r.activity_date.0, now) as i32);

    // The trend describes the effort last made, so it reads the laps in the
    // newest record's own direction, as the ranked read does.
    let latest_direction = sorted
        .iter()
        .find(|r| r.best_time > 0.0)
        .map(|r| r.direction.as_str());
    let outings = crate::stats::trend::quickest_per_outing(
        sorted
            .iter()
            .filter(|r| Some(r.direction.as_str()) == latest_direction)
            .map(|r| {
                (
                    r.activity_id.as_str(),
                    crate::stats::trend::DatedTime {
                        date: r.activity_date.0,
                        time: r.best_time,
                    },
                )
            }),
    );
    let trend = Some(crate::stats::trend::outing_trend(&outings, TREND_DEADBAND));

    let name = summary
        .name
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_default();
    let name = section_name_or_word(name);

    crate::FfiWorkoutSection {
        id: summary.id,
        name,
        pr_time_secs,
        previous_best_time_secs,
        last_time_secs,
        days_since_last,
        pr_days_ago,
        trend,
    }
}

fn section_name_or_word(name: String) -> String {
    if name.is_empty() {
        super::super::get_section_word()
    } else {
        name
    }
}

fn positive(v: f64) -> Option<f64> {
    (v > 0.0).then_some(v)
}

/// Freshness of a section's last traversal, the largest single term in the
/// relevance score.
///
/// 180 is the time constant, so the half-life is 180*ln2, about 125 days. A
/// fortnight-scale constant saturates within weeks, which flattens every
/// section that has gone unridden long enough to be worth resurfacing into the
/// same near-zero score and stops the term ranking anything.
pub(crate) fn recency_score(days_since_last: u32) -> f64 {
    (-f64::from(days_since_last) / 180.0).exp()
}

/// The recency term's weight in the relevance score.
pub(crate) const RECENCY_WEIGHT: f64 = 0.35;

/// The engagement term's weight in the relevance score.
pub(crate) const ENGAGEMENT_WEIGHT: f64 = 0.15;

/// How often a section is traversed against the most traversed one: the log of
/// its count over the log of the most, so a section traversed twice already
/// counts and the most traversed one is not far ahead of the next.
pub(crate) fn engagement_score(traversal_count: u32, max_traversal_count: usize) -> f64 {
    if traversal_count >= 2 && max_traversal_count >= 2 {
        f64::from(traversal_count).ln() / (max_traversal_count as f64).ln()
    } else if traversal_count >= 1 {
        0.1
    } else {
        0.0
    }
}

impl PersistentEngine {
    /// Section-detail chart payload. Iterates performance records + lap
    /// traversals already in Rust to emit one chart point per lap, plus
    /// best/avg/last summary stats and a speed-rank per point. Replaces the
    /// multiple `useMemo` passes in `useSectionChartData.ts`.
    ///
    /// `time_range_days` - 0 means "all time"; any positive value filters to
    /// activity dates within the last N days.
    /// `sport_filter` - optional sport type (e.g. "Ride") for cross-sport
    /// sections; `None` keeps everything.
    pub fn get_section_chart_data(
        &mut self,
        section_id: &str,
        time_range_days: u32,
        sport_filter: Option<&str>,
    ) -> crate::FfiSectionChartData {
        let perf = self.get_section_performances_filtered(section_id, sport_filter);
        chart_from(&perf, time_range_days)
    }
}

/// The chart the section detail screen draws, from an already-read set of
/// performances.
///
/// Pure arithmetic over `perf`, so the pooled reader and the lock holder
/// share it rather than each having a scatter of its own.
pub(crate) fn chart_from(
    perf: &crate::SectionPerformanceResult,
    time_range_days: u32,
) -> crate::FfiSectionChartData {
    chart_from_cutoff(perf, range_cutoff(time_range_days, wall_now()))
}

/// The earliest activity date a range admits: 0 days is all time, any other
/// value the last that many days. One cutoff serves every ranged figure on
/// the section screen, so none of them can disagree about a lap on its edge.
///
/// `now_wall` is the wall-clock now, the zone the activity dates are stamped in.
pub(crate) fn range_cutoff(time_range_days: u32, now_wall: i64) -> i64 {
    if time_range_days == 0 {
        i64::MIN
    } else {
        now_wall - (time_range_days as i64 * 86_400)
    }
}

/// The wall-clock now: activity dates hold the athlete's wall clock stamped as
/// UTC, so every comparison with them starts from this and never from the true
/// UTC instant.
pub(crate) fn wall_now() -> i64 {
    #[cfg(test)]
    if let Some(pinned) = pinned_wall::get() {
        return pinned;
    }
    crate::clock::Clock::now().now_wall_seconds
}

/// A wall clock a test holds still on its own thread, so a ranged read lands
/// on the day a fixture was made rather than on today.
#[cfg(test)]
pub(crate) mod pinned_wall {
    use std::cell::Cell;

    thread_local! {
        static PINNED: Cell<Option<i64>> = const { Cell::new(None) };
    }

    pub(crate) fn get() -> Option<i64> {
        PINNED.with(Cell::get)
    }

    /// Hold the wall clock at `wall_seconds` until the guard drops.
    pub(crate) fn pin(wall_seconds: i64) -> Guard {
        PINNED.with(|p| p.set(Some(wall_seconds)));
        Guard
    }

    pub(crate) struct Guard;

    impl Drop for Guard {
        fn drop(&mut self) {
            PINNED.with(|p| p.set(None));
        }
    }
}

/// The latest traversal date a section may have and still count as stale.
pub(crate) fn stale_cutoff(now_wall: i64, stale_threshold_days: u32) -> i64 {
    now_wall - i64::from(stale_threshold_days) * 86_400
}

/// [`chart_from`] over a cutoff already taken.
pub(crate) fn chart_from_cutoff(
    perf: &crate::SectionPerformanceResult,
    cutoff_ts: i64,
) -> crate::FfiSectionChartData {
    chart_from_window(perf, cutoff_ts, i64::MAX)
}

/// [`chart_from_cutoff`] over a range that also ends: only laps dated from
/// `cutoff_ts` to `until_ts`, both inclusive, are drawn.
pub(crate) fn chart_from_window(
    perf: &crate::SectionPerformanceResult,
    cutoff_ts: i64,
    until_ts: i64,
) -> crate::FfiSectionChartData {
    // Each direction's record, as `stamp_records` judges it: a point's gap is
    // taken against it, on float time and speed.
    let records = [false, true].map(|reverse| {
        crate::persistence::records::section_record_lap(perf, reverse)
            .map(|(_, lap)| (lap.time, lap.pace))
    });
    let gap = |direction: &str, time: f64, speed: f64, outside_band: bool| {
        let record = records[usize::from(direction == "reverse")].filter(|_| !outside_band);
        (
            record.map(|(record_time, _)| time - record_time),
            record.map(|(_, record_speed)| record_speed - speed),
        )
    };
    // One FfiSectionChartPoint per lap traversal, beside its float time, which
    // the ranks are judged on.
    let mut timed: Vec<(crate::FfiSectionChartPoint, f64)> = Vec::new();
    for record in &perf.records {
        if record.laps.is_empty() {
            let direction = if record.direction == "reverse" {
                "reverse"
            } else {
                "same"
            };
            if !record.best_pace.is_finite() || record.best_pace <= 0.0 {
                continue;
            }
            let (record_gap_secs, record_gap_speed) =
                gap(direction, record.best_time, record.best_pace, false);
            timed.push((
                crate::FfiSectionChartPoint {
                    speed_pace: None,
                    lap_id: record.activity_id.clone(),
                    activity_id: record.activity_id.clone(),
                    activity_name: record.activity_name.clone(),
                    activity_date: record.activity_date.0 as f64,
                    speed: record.best_pace,
                    section_time: record.best_time.round().max(0.0) as u32,
                    section_distance: record.section_distance,
                    direction: direction.to_string(),
                    is_best: false,
                    is_recent_best: false,
                    avg_power: None,
                    outside_distance_band: false,
                    match_percentage: None,
                    off_scale: crate::FfiOffScale::None,
                    record_gap_secs,
                    record_gap_speed,
                    record_gap_pace: None,
                    estimated: false,
                    rank: None,
                },
                record.best_time,
            ));
        } else {
            for lap in &record.laps {
                // A `partial` overlap is a fragment of the ground, never a
                // traversal the stats, the calendar or the record count.
                if lap.direction == "partial" {
                    continue;
                }
                let direction = if lap.direction == "reverse" {
                    "reverse"
                } else {
                    "same"
                };
                if !lap.pace.is_finite() || lap.pace <= 0.0 {
                    continue;
                }
                // The scatter marks the ring the athlete
                // reads as the fastest run. A fragment cannot hold it
                // any more than it can hold the record.
                if !crate::persistence::records::covers_enough_for_record(
                    lap.coverage,
                    lap.distance,
                    record.section_distance,
                ) {
                    continue;
                }
                let (record_gap_secs, record_gap_speed) =
                    gap(direction, lap.time, lap.pace, lap.outside_distance_band);
                timed.push((
                    crate::FfiSectionChartPoint {
                        speed_pace: None,
                        lap_id: lap.id.clone(),
                        activity_id: record.activity_id.clone(),
                        activity_name: record.activity_name.clone(),
                        activity_date: record.activity_date.0 as f64,
                        speed: lap.pace,
                        section_time: lap.time.round().max(0.0) as u32,
                        section_distance: if lap.distance > 0.0 {
                            lap.distance
                        } else {
                            record.section_distance
                        },
                        direction: direction.to_string(),
                        is_best: false,
                        is_recent_best: false,
                        avg_power: lap.avg_power,
                        outside_distance_band: lap.outside_distance_band,
                        match_percentage: lap.match_percentage,
                        off_scale: crate::FfiOffScale::None,
                        record_gap_secs,
                        record_gap_speed,
                        record_gap_pace: None,
                        estimated: lap.estimated,
                        rank: None,
                    },
                    lap.time,
                ));
            }
        }
    }

    // The record is the section's, so it is judged over every included
    // traversal and only then cut to the range: a range holding no record lap
    // marks nothing.
    timed
        .retain(|(p, _)| p.activity_date >= cutoff_ts as f64 && p.activity_date <= until_ts as f64);
    timed.sort_by(|(a, _), (b, _)| a.activity_date.total_cmp(&b.activity_date));
    super::progress::stamp_ranks(&mut timed);
    let mut points: Vec<crate::FfiSectionChartPoint> =
        timed.into_iter().map(|(point, _)| point).collect();
    stamp_records(&mut points, perf);
    let has_reverse_runs = points.iter().any(|p| p.direction == "reverse");

    let total_activities = {
        let mut ids: std::collections::HashSet<&str> = std::collections::HashSet::new();
        for p in &points {
            ids.insert(&p.activity_id);
        }
        ids.len() as u32
    };

    let (min_speed, max_speed) = if points.is_empty() {
        (0.0, 1.0)
    } else {
        let mut min = f64::INFINITY;
        let mut max = f64::NEG_INFINITY;
        for p in &points {
            if p.speed < min {
                min = p.speed;
            }
            if p.speed > max {
                max = p.speed;
            }
        }
        (min, max)
    };

    let first_activity_date = points
        .iter()
        .map(|p| p.activity_date)
        .min_by(f64::total_cmp);
    let last_activity_date = points
        .iter()
        .map(|p| p.activity_date)
        .max_by(f64::total_cmp);

    let (best_time_secs, best_time_estimated, best_time_is_record) = best_time_secs(&points);

    crate::FfiSectionChartData {
        points,
        min_speed,
        max_speed,
        has_reverse_runs,
        best_time_secs,
        best_time_estimated,
        best_time_is_record,
        first_activity_date,
        last_activity_date,
        total_activities,
    }
}

/// Every trend on the wire is the same three-way verdict `crate::stats::trend`
/// produces: -1 declining, 0 stable, 1 improving, and absent when there is not
/// enough history to say. A label built here would be a fifth encoding of it.
#[cfg(test)]
mod workout_trend_encoding_tests {
    use super::{enrich_from_ranked, enrich_from_summary};

    const NOW: i64 = 1_700_000_000;

    fn ranked(trend: i8) -> crate::FfiRankedSection {
        crate::FfiRankedSection {
            section_id: "sec_1".to_string(),
            section_name: "Hill".to_string(),
            relevance_score: 1.0,
            recency_score: 1.0,
            improvement_score: 0.0,
            improvement_change: None,
            improvement_basis: None,
            improvement_since: None,
            anomaly_score: 0.0,
            engagement_score: 0.0,
            traversal_count: 9,
            best_time_secs: 300.0,
            median_recent_secs: 320.0,
            days_since_last: 3,
            trend,
            recent_efforts: Vec::new(),
            best_activity_id: None,
        }
    }

    fn empty_performances() -> crate::SectionPerformanceResult {
        crate::SectionPerformanceResult {
            records: Vec::new(),
            best_forward_record: None,
            best_reverse_record: None,
            best_forward_is_pr: false,
            best_reverse_is_pr: false,
            forward_stats: None,
            reverse_stats: None,
            outing_copies: Vec::new(),
        }
    }

    fn record(activity_date: i64, best_time: f64) -> crate::SectionPerformanceRecord {
        crate::SectionPerformanceRecord {
            avg_pace_text: None,
            best_pace_text: None,
            activity_id: format!("act_{activity_date}"),
            activity_name: "Ride".to_string(),
            activity_date: crate::WholeNumber(activity_date),
            laps: Vec::new(),
            lap_count: 1,
            best_time,
            best_pace: 1000.0 / best_time,
            best_forward_time: Some(best_time),
            best_reverse_time: None,
            best_estimated: false,
            avg_time: best_time,
            avg_pace: 1000.0 / best_time,
            direction: "same".to_string(),
            section_distance: 1000.0,
        }
    }

    /// Scenario: a section's laps include a `partial` row long enough to pass
    /// the length rule while its coverage is unmeasured, and faster than the
    /// full laps.
    ///
    /// Expected behaviour: the chart plots the laps the stats and the record
    /// count, so the partial row is no dot, no rank 1 and no best, and the
    /// header's count, which is the chart's, matches the stats.
    #[test]
    fn a_partial_lap_is_not_plotted() {
        let lap = |id: &str, direction: &str, time: f64| crate::SectionLap {
            pace_text: None,
            id: id.to_string(),
            activity_id: "act".to_string(),
            time,
            pace: 1000.0 / time,
            distance: 900.0,
            direction: direction.to_string(),
            start_index: 0,
            end_index: 10,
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
        };
        let mut perf = empty_performances();
        perf.records.push(crate::SectionPerformanceRecord {
            laps: vec![lap("full", "same", 200.0), lap("part", "partial", 150.0)],
            lap_count: 2,
            ..record(1_700_000_000, 150.0)
        });

        let chart = super::chart_from(&perf, 0);

        let ids: Vec<&str> = chart.points.iter().map(|p| p.lap_id.as_str()).collect();
        assert_eq!(ids, vec!["full"]);
        assert_eq!(chart.best_time_secs, Some(200.0));
    }

    fn timed_record(
        activity_date: i64,
        time: f64,
        direction: &str,
    ) -> crate::SectionPerformanceRecord {
        let lap = crate::SectionLap {
            pace_text: None,
            id: format!("lap_{activity_date}"),
            activity_id: format!("act_{activity_date}"),
            time,
            pace: 1000.0 / time,
            distance: 1000.0,
            direction: direction.to_string(),
            start_index: 0,
            end_index: 10,
            avg_hr: None,
            avg_power: None,
            coverage: Some(1.0),
            excluded: false,
            outside_distance_band: false,
            match_percentage: None,
            is_record: false,
            is_recent_record: false,
            estimated: false,
            vam_m_per_h: None,
            vertical_w_per_kg: None,
        };
        crate::SectionPerformanceRecord {
            laps: vec![lap],
            direction: direction.to_string(),
            ..record(activity_date, time)
        }
    }

    /// Scenario: a section ridden both ways, the reverse run quicker.
    ///
    /// Expected behaviour: the chart's best time is the quickest run in the
    /// section's own direction, and a reverse-only section still has one.
    #[test]
    fn chart_best_time_is_the_quickest_in_the_sections_direction() {
        let both = out_and_back(&[
            (1_700_000_000, 300.0, "same"),
            (1_700_100_000, 250.0, "reverse"),
            (1_700_200_000, 280.0, "same"),
        ]);
        assert_eq!(super::chart_from(&both, 0).best_time_secs, Some(280.0));

        let reverse_only = out_and_back(&[(1_700_000_000, 250.0, "reverse")]);
        assert_eq!(
            super::chart_from(&reverse_only, 0).best_time_secs,
            Some(250.0)
        );
        assert_eq!(
            super::chart_from(&out_and_back(&[]), 0).best_time_secs,
            None
        );
    }

    /// Scenario: the section's record was set before the range starts.
    ///
    /// Expected behaviour: each direction's line names the record's time and
    /// activity whatever the range, while the range's best is still not the
    /// record. A direction with no record names none.
    #[test]
    fn a_ranged_direction_line_names_the_record_outside_the_range() {
        let perf = out_and_back(&[
            (1_700_000_000, 300.0, "same"),
            (1_700_200_000, 320.0, "same"),
        ]);
        let ranged = super::chart_from_cutoff(&perf, 1_700_100_000);
        let line = super::direction_line(&ranged.points, None, &perf, None, false).unwrap();
        assert_eq!(line.best_time_secs, 320.0);
        assert!(!line.best_is_record);
        assert_eq!(line.record_time_secs, Some(300.0));
        assert_eq!(line.record_activity_id.as_deref(), Some("act_1700000000"));

        let reverse = super::direction_line(&ranged.points, None, &perf, None, true);
        assert!(reverse.is_none());
    }

    /// Scenario: a section's record was set 13, 14 and 15 days ago, and a
    /// slower outing, not a record, was ridden today.
    ///
    /// Expected behaviour: the record shines through the window's edge and
    /// stops after it, on the direction line and on the ringed chart point,
    /// and a best that is not the record never shines whatever its date.
    #[test]
    fn a_record_shines_only_while_its_holder_is_recent() {
        let now = crate::clock::Clock::now().now_wall_seconds;
        let day = 86_400;
        // (label, days since the record was set, shines). The edge case sits an
        // hour inside the window, so the clock moving on while the test runs
        // cannot push it out.
        let cases = [
            ("thirteen_days_ago", 13, true),
            ("an_hour_inside_the_edge", 14, true),
            ("fifteen_days_ago", 15, false),
        ];
        for (label, days, shines) in cases {
            let perf = out_and_back(&[
                (now - days * day + 3_600, 300.0, "same"),
                (now - 40 * day, 320.0, "same"),
            ]);
            let chart = super::chart_from(&perf, 0);
            let line = super::direction_line(&chart.points, None, &perf, None, false).unwrap();
            assert!(line.best_is_record, "{label}");
            assert_eq!(line.best_is_recent_record, shines, "{label}");
            let ringed: Vec<_> = chart.points.iter().filter(|p| p.is_best).collect();
            assert_eq!(ringed.len(), 1, "{label}");
            assert_eq!(ringed[0].is_recent_best, shines, "{label}");
            assert!(
                chart
                    .points
                    .iter()
                    .filter(|p| !p.is_best)
                    .all(|p| !p.is_recent_best),
                "{label}"
            );
        }

        // A best that is not the record, ridden today, is not a record.
        let perf = out_and_back(&[
            (now - 60 * day, 300.0, "same"),
            (now - 30 * day, 320.0, "same"),
        ]);
        let ranged = super::chart_from_cutoff(&perf, now - 40 * day);
        let line = super::direction_line(&ranged.points, None, &perf, None, false).unwrap();
        assert!(!line.best_is_record);
        assert!(!line.best_is_recent_record);
    }

    /// Scenario: the quickest lap of a section was projected to a gate.
    ///
    /// Expected behaviour: the section's best is the quickest lap timed on the
    /// ground, and a direction with only estimated laps reports its best
    /// marked estimated.
    #[test]
    fn the_section_best_is_never_an_estimate_while_a_timed_lap_stands() {
        let mut quick = timed_record(1_700_200_000, 240.0, "same");
        quick.laps[0].estimated = true;
        let perf = crate::persistence::fitness::performances::laps::summarise(
            1000.0,
            vec![
                timed_record(1_700_000_000, 300.0, "same"),
                timed_record(1_700_100_000, 280.0, "same"),
                quick.clone(),
                timed_record(1_700_300_000, 250.0, "reverse"),
            ],
        );
        let forward = perf.best_forward_record.unwrap();
        assert_eq!(forward.best_time, 280.0);
        assert!(!forward.best_estimated);

        let mut only = timed_record(1_700_400_000, 250.0, "reverse");
        only.laps[0].estimated = true;
        let perf = crate::persistence::fitness::performances::laps::summarise(
            1000.0,
            vec![timed_record(1_700_000_000, 300.0, "same"), only, quick],
        );
        let reverse = perf.best_reverse_record.unwrap();
        assert_eq!(reverse.best_time, 250.0);
        assert!(reverse.best_estimated);
    }

    fn out_and_back(efforts: &[(i64, f64, &str)]) -> crate::SectionPerformanceResult {
        let records = efforts
            .iter()
            .map(|(date, time, direction)| timed_record(*date, *time, direction))
            .collect();
        crate::persistence::fitness::performances::laps::summarise(1000.0, records)
    }

    /// Scenario: forward climbs at 550, 570 and 585 s and one reverse descent
    /// at 340 s ridden last.
    ///
    /// Expected behaviour: the descent has beaten nothing in its own
    /// direction, so the banner's PR is the best climb, measured against the
    /// best climb ridden before it.
    #[test]
    fn the_banner_pr_is_a_strict_record_in_one_direction() {
        // (label, efforts as (date, time, direction), banner PR, the best earlier time it beat)
        type Case<'a> = (&'a str, &'a [(i64, f64, &'a str)], f64, f64);
        let cases: [Case; 2] = [
            (
                "the_banner_pr_is_a_strict_record_in_one_direction",
                &[
                    (1_700_000_000, 585.0, "same"),
                    (1_700_100_000, 550.0, "same"),
                    (1_700_200_000, 570.0, "same"),
                    (1_700_300_000, 340.0, "reverse"),
                ],
                550.0,
                585.0,
            ),
            (
                "the_most_recently_set_record_of_the_two_directions_is_the_banner_pr",
                &[
                    (1_700_000_000, 600.0, "same"),
                    (1_700_100_000, 550.0, "same"),
                    (1_700_200_000, 400.0, "reverse"),
                    (1_700_300_000, 380.0, "reverse"),
                ],
                380.0,
                400.0,
            ),
        ];
        for (label, efforts, pr, previous) in cases {
            let perf = out_and_back(efforts);

            let row = enrich_from_summary(summary(), perf, NOW);

            assert_eq!(row.pr_time_secs, Some(pr), "{label}");
            assert_eq!(row.previous_best_time_secs, Some(previous), "{label}");
        }
    }

    #[test]
    fn a_lone_reverse_lap_gives_no_banner_pr() {
        let perf = out_and_back(&[(1_700_000_000, 340.0, "reverse")]);

        let row = enrich_from_summary(summary(), perf, NOW);

        assert_eq!(row.pr_time_secs, None);
        assert_eq!(row.previous_best_time_secs, None);
        assert_eq!(row.pr_days_ago, None);
    }

    fn summary() -> crate::SectionSummary {
        crate::SectionSummary {
            id: "sec_1".to_string(),
            section_type: "auto".to_string(),
            name: Some("Hill".to_string()),
            distance_meters: 1000.0,
            visit_count: 12,
            activity_count: 12,
            representative_activity_id: None,
            confidence: 0.8,
            scale: None,
            bounds: None,
            elevation_gain_m: None,
            avg_grade_percent: None,
            elevation_loss_m: None,
            max_grade_percent: None,
            klass: None,
            is_lift: false,
            rank_score: None,
            sport_rank_score: None,
            created_at: "2024-01-01T00:00:00Z".to_string(),
            sport_types: vec!["Ride".to_string()],
            is_user_defined: false,
            disabled: false,
            superseded_by: None,
        }
    }

    /// Scenario: one section's traversal times served by the ranked path and
    /// by the visit-count fallback, with no stored name, ridden today.
    ///
    /// Expected behaviour: both paths give the same trend, last time, days
    /// since and name.
    #[test]
    fn both_paths_give_the_same_row_for_the_same_times() {
        let now = NOW;
        let times = [400.0, 400.0, 400.0, 380.0, 380.0, 380.0];
        let records: Vec<_> = times
            .iter()
            .enumerate()
            .map(|(i, t)| record(now - (5 - i as i64) * 86_400, *t))
            .collect();
        let perf = || crate::SectionPerformanceResult {
            records: records.clone(),
            ..empty_performances()
        };
        let mut unnamed = summary();
        unnamed.name = None;
        let fallback = enrich_from_summary(unnamed, perf(), NOW);

        let dated: Vec<_> = records
            .iter()
            .map(|r| crate::stats::trend::DatedTime {
                date: r.activity_date.0,
                time: r.best_time,
            })
            .collect();
        let mut rs = ranked(crate::stats::trend::outing_trend(
            &dated,
            super::TREND_DEADBAND,
        ));
        rs.section_name = String::new();
        rs.section_id = "sec_1".to_string();
        let ranked_row = enrich_from_ranked(rs, perf(), NOW);

        assert_eq!(fallback.trend, ranked_row.trend);
        assert_eq!(fallback.trend, Some(1));
        assert_eq!(fallback.name, ranked_row.name);
        assert_ne!(fallback.name, "sec_1");
        assert_eq!(fallback.last_time_secs, Some(380.0));
        assert_eq!(fallback.last_time_secs, ranked_row.last_time_secs);
    }

    /// Scenario: twelve outings on one section whose times scatter by a tenth
    /// and went nowhere, the newest the quickest of the twelve, and nine near
    /// 300 s then three at 240 s.
    ///
    /// Expected behaviour: the fallback trend is steady for the first and
    /// faster for the second, the verdict the stored path gives the same times.
    #[test]
    fn the_fallback_trend_shows_only_a_change_past_the_scatter() {
        let verdict = |times: &[f64]| {
            let records: Vec<_> = times
                .iter()
                .enumerate()
                .map(|(i, t)| record(1_700_000 + i as i64 * 86_400, *t))
                .collect();
            let perf = crate::SectionPerformanceResult {
                records,
                ..empty_performances()
            };
            enrich_from_summary(summary(), perf, NOW).trend
        };
        let noisy = [
            481.0, 461.0, 494.0, 497.0, 455.0, 424.0, 472.0, 493.0, 444.0, 523.0, 483.0, 405.0,
        ];
        assert_eq!(verdict(&noisy), Some(0));
        let mut moved = vec![
            300.0, 309.0, 291.0, 306.0, 294.0, 303.0, 297.0, 309.0, 291.0,
        ];
        moved.extend([240.0; 3]);
        assert_eq!(verdict(&moved), Some(1));
    }

    /// Scenario: five climbs of 550 to 585 s, then one descent of 340 s.
    ///
    /// Expected behaviour: the fallback trend reads only the descent's
    /// direction, so the descent does not look like a large improvement.
    #[test]
    fn a_last_lap_in_the_other_direction_does_not_move_the_fallback_trend() {
        let mut records: Vec<_> = (0..5)
            .map(|i| record(1_700_000 + i * 86_400, 550.0 + 8.0 * i as f64))
            .collect();
        let mut descent = record(1_700_000 + 5 * 86_400, 340.0);
        descent.direction = "reverse".to_string();
        records.push(descent);
        let perf = crate::SectionPerformanceResult {
            records,
            ..empty_performances()
        };
        assert_eq!(enrich_from_summary(summary(), perf, NOW).trend, Some(0));
    }

    /// Scenario: the chart's gold ring, the tooltip trophy and the section record
    /// were three picks by three rules.
    ///
    /// Expected behaviour: the engine stamps `is_best` on the one point that
    /// beats every other traversal of its direction by time, judged over the
    /// whole included history. A tie or a lone lap carries no stamp.
    mod the_chart_stamps_the_record {
        use super::super::chart_from_cutoff;

        fn lap(id: &str, time: f64, distance: f64, direction: &str) -> crate::SectionLap {
            crate::SectionLap {
                pace_text: None,
                id: id.to_string(),
                activity_id: format!("act-{id}"),
                time,
                pace: distance / time,
                distance,
                direction: direction.to_string(),
                start_index: 0,
                end_index: 10,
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

        fn perf(laps: Vec<(i64, crate::SectionLap)>) -> crate::SectionPerformanceResult {
            let records = laps
                .into_iter()
                .map(|(date, lap)| crate::SectionPerformanceRecord {
                    avg_pace_text: None,
                    best_pace_text: None,
                    activity_id: lap.activity_id.clone(),
                    activity_name: lap.id.clone(),
                    activity_date: crate::WholeNumber(date),
                    laps: vec![lap],
                    lap_count: 1,
                    best_time: 1.0,
                    best_pace: 1.0,
                    best_forward_time: None,
                    best_reverse_time: None,
                    best_estimated: false,
                    avg_time: 1.0,
                    avg_pace: 1.0,
                    direction: "same".to_string(),
                    section_distance: 400.0,
                })
                .collect();
            crate::SectionPerformanceResult {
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

        fn stamped(chart: &crate::FfiSectionChartData) -> Vec<String> {
            chart
                .points
                .iter()
                .filter(|p| p.is_best)
                .map(|p| p.lap_id.clone())
                .collect()
        }

        fn estimated(mut lap: crate::SectionLap) -> crate::SectionLap {
            lap.estimated = true;
            lap
        }

        #[test]
        fn an_estimated_lap_faster_than_every_timed_one_is_charted_and_holds_nothing() {
            let chart = chart_from_cutoff(
                &perf(vec![
                    (1_000, lap("a", 60.0, 400.0, "same")),
                    (2_000, lap("b", 58.0, 400.0, "same")),
                    (3_000, estimated(lap("quick", 50.0, 400.0, "same"))),
                ]),
                i64::MIN,
            );
            assert_eq!(chart.points.len(), 3);
            assert_eq!(stamped(&chart), vec!["b"]);
            assert_eq!(chart.best_time_secs, Some(58.0));
            assert!(!chart.best_time_estimated);
            let quick = chart.points.iter().find(|p| p.lap_id == "quick").unwrap();
            assert!(quick.estimated);
            assert_eq!(quick.record_gap_secs, Some(-8.0));
        }

        fn ranks_of(chart: &crate::FfiSectionChartData) -> Vec<(String, Option<u32>)> {
            let mut ranks: Vec<_> = chart
                .points
                .iter()
                .map(|p| (p.lap_id.clone(), p.rank))
                .collect();
            ranks.sort();
            ranks
        }

        #[test]
        fn an_estimated_lap_faster_than_every_timed_one_takes_no_rank() {
            let chart = chart_from_cutoff(
                &perf(vec![
                    (1_000, lap("a", 100.0, 400.0, "same")),
                    (2_000, lap("b", 104.0, 400.0, "same")),
                    (3_000, estimated(lap("quick", 95.0, 400.0, "same"))),
                ]),
                i64::MIN,
            );
            assert_eq!(
                ranks_of(&chart),
                vec![
                    ("a".to_string(), Some(1)),
                    ("b".to_string(), Some(2)),
                    ("quick".to_string(), None),
                ]
            );
            assert_eq!(stamped(&chart), vec!["a"]);
        }

        #[test]
        fn a_direction_with_only_estimated_laps_still_ranks_them() {
            let chart = chart_from_cutoff(
                &perf(vec![
                    (1_000, estimated(lap("a", 100.0, 400.0, "same"))),
                    (2_000, estimated(lap("b", 95.0, 400.0, "same"))),
                ]),
                i64::MIN,
            );
            assert_eq!(
                ranks_of(&chart),
                vec![("a".to_string(), Some(2)), ("b".to_string(), Some(1))]
            );
        }

        #[test]
        fn judges_the_record_over_the_whole_history_not_the_range() {
            let records = perf(vec![
                (1_000, lap("old-record", 40.0, 400.0, "same")),
                (9_000, lap("recent-a", 60.0, 400.0, "same")),
                (9_500, lap("recent-b", 55.0, 400.0, "same")),
            ]);

            let narrow = chart_from_cutoff(&records, 5_000);
            assert_eq!(narrow.points.len(), 2);
            assert!(stamped(&narrow).is_empty());

            let all = chart_from_cutoff(&records, i64::MIN);
            assert_eq!(stamped(&all), vec!["old-record"]);
        }
    }
}

/// The ranking reads over a pooled connection. The engine methods above
/// delegate here, so the write path and the read pool score identically.
pub(crate) mod pooled;

#[cfg(test)]
#[path = "tests/improvement_signal.rs"]
mod improvement_signal_tests;

#[cfg(test)]
#[path = "tests/rank_inputs.rs"]
mod rank_inputs_tests;

#[cfg(test)]
#[path = "tests/latest_direction.rs"]
mod latest_direction_tests;
