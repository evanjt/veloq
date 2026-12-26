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
pub(crate) mod pooled {
    use std::collections::{BTreeMap, HashMap};

    use rusqlite::Connection;

    use super::{stale_cutoff, wall_now};

    use super::complete_traversal_clause;

    use super::{
        ENGAGEMENT_WEIGHT, RECENCY_WEIGHT, TRAVERSALS_BY_SPORT, TREND_DEADBAND, TraversalRow,
        engagement_score, improvement_signal, recency_score,
    };

    /// The sections a workout list is built over, before any performance is
    /// read: the ranked list, or when nothing ranks, the outing-floored
    /// traversal sort over summaries.
    pub(crate) enum WorkoutCandidates {
        Ranked(Vec<crate::FfiRankedSection>),
        Summaries(Vec<crate::sections::SectionSummary>),
    }

    pub(crate) fn workout_candidates(
        conn: &Connection,
        sport_type: &str,
        limit: u32,
        names: &BTreeMap<String, String>,
    ) -> WorkoutCandidates {
        let ranked = ranked_sections(conn, sport_type, limit, None, names);
        if !ranked.is_empty() {
            return WorkoutCandidates::Ranked(ranked);
        }

        // Fallback: traversal sort over summaries, floored on outings.
        let mut summaries: Vec<_> =
            crate::persistence::sections::queries::pooled::section_summaries_filtered(
                conn, None, true, names,
            )
            .into_iter()
            .filter(|s| crate::persistence::PersistentEngine::summary_covers_sport(s, sport_type))
            .filter(|s| s.activity_count >= 5)
            .collect();
        summaries.sort_by_key(|b| std::cmp::Reverse(b.visit_count));
        summaries.truncate(limit as usize);
        WorkoutCandidates::Summaries(summaries)
    }

    /// The workout rows, each candidate enriched with its performances. The
    /// lock holder reads those through its own cache and a pooled reader
    /// through the reader's, and both give the same set.
    pub(crate) fn workout_sections(
        candidates: WorkoutCandidates,
        now: i64,
        mut performances: impl FnMut(&str) -> crate::SectionPerformanceResult,
    ) -> Vec<crate::FfiWorkoutSection> {
        match candidates {
            WorkoutCandidates::Ranked(ranked) => ranked
                .into_iter()
                .map(|rs| {
                    let perf = performances(&rs.section_id);
                    super::enrich_from_ranked(rs, perf, now)
                })
                .collect(),
            WorkoutCandidates::Summaries(summaries) => summaries
                .into_iter()
                .filter_map(|summary| {
                    let perf = performances(&summary.id);
                    if perf.records.is_empty() {
                        return None;
                    }
                    Some(super::enrich_from_summary(summary, perf, now))
                })
                .collect(),
        }
    }

    /// What the relevance score needs from one section's history in one sport.
    ///
    /// Everything but the recency, the engagement and the card's strip of
    /// recent efforts: those depend on today's date, on the other sections or
    /// on the laps the card keeps, so they are worked out when the read
    /// composes a ranked section. Stored in `section_rank_inputs`.
    pub(super) struct RankInputs {
        section_id: String,
        section_name: String,
        traversal_count: u32,
        last_date: i64,
        improvement_score: f64,
        improvement_change: Option<f64>,
        improvement_basis: Option<crate::FfiImprovementBasis>,
        improvement_since: Option<f64>,
        anomaly_score: f64,
        best_time_secs: f64,
        best_date: Option<f64>,
        median_recent_secs: f64,
        trend: i8,
    }

    fn basis_to_i64(basis: crate::FfiImprovementBasis) -> i64 {
        match basis {
            crate::FfiImprovementBasis::MedianOfThree => 0,
            crate::FfiImprovementBasis::FirstToLast => 1,
        }
    }

    fn basis_from_i64(value: i64) -> crate::FfiImprovementBasis {
        if value == 1 {
            crate::FfiImprovementBasis::FirstToLast
        } else {
            crate::FfiImprovementBasis::MedianOfThree
        }
    }

    /// One section's inputs from its traversals in one sport, oldest first.
    ///
    /// Improvement, anomaly, best, median and trend describe the
    /// effort the athlete last made, so they read the laps in the latest lap's
    /// own direction. The count and the last date keep counting every lap.
    fn inputs_of(rows: &[&TraversalRow]) -> RankInputs {
        let latest_direction = rows.last().map(|r| r.direction.as_str());
        let dir_efforts: Vec<crate::stats::trend::DatedTime> = rows
            .iter()
            .filter(|r| Some(r.direction.as_str()) == latest_direction)
            .map(|r| crate::stats::trend::DatedTime {
                date: r.activity_date,
                time: r.lap_time,
            })
            .collect();
        let dir_times: Vec<f64> = dir_efforts.iter().map(|e| e.time).collect();
        // The trend counts outings, not passes: the quickest lap of each
        // activity, so laps of one outing cannot fill a window.
        let outings = crate::stats::trend::quickest_per_outing(
            rows.iter()
                .filter(|r| Some(r.direction.as_str()) == latest_direction)
                .map(|r| {
                    (
                        r.activity_id.as_str(),
                        crate::stats::trend::DatedTime {
                            date: r.activity_date,
                            time: r.lap_time,
                        },
                    )
                }),
        );

        // The improvement and the trend count back from the newest effort and
        // stop at the reach, so a section ridden a lot years ago is not judged
        // against those years.
        let improvement = improvement_signal(&crate::stats::trend::within_reach(
            &dir_efforts,
            dir_efforts.last().map_or(0, |e| e.date),
        ));

        // Z-score of the most recent effort against the efforts in its direction
        let anomaly_score = if dir_times.len() >= 3 {
            let mean = dir_times.iter().sum::<f64>() / dir_times.len() as f64;
            let variance =
                dir_times.iter().map(|t| (t - mean).powi(2)).sum::<f64>() / dir_times.len() as f64;
            let std_dev = variance.sqrt();
            if std_dev > 0.0 {
                let latest = *dir_times.last().unwrap();
                // Normalise: z of 0 = 0, z of 3+ = 1.0
                (((latest - mean) / std_dev).abs() / 3.0).min(1.0)
            } else {
                0.0
            }
        } else {
            0.0
        };

        // The best and its date read the laps that may stand for a record: an
        // estimated lap is the best only in a direction with no other.
        let standing = crate::persistence::records::standing_tier(
            rows.iter()
                .copied()
                .filter(|r| Some(r.direction.as_str()) == latest_direction)
                .collect(),
            |r| r.estimated,
        );
        let best_time_secs = standing
            .iter()
            .map(|r| r.lap_time)
            .fold(f64::INFINITY, f64::min);
        // The date of that fastest lap, which is what the stale-PR card reads
        // the athlete's fitness at. Ties take the earliest, since that is when
        // the standard was first set.
        let best_date = standing
            .iter()
            .filter(|r| r.lap_time.is_finite())
            .min_by(|a, b| a.lap_time.total_cmp(&b.lap_time))
            .map(|r| r.activity_date as f64);

        let median_recent_secs = if dir_times.len() >= 3 {
            let n = dir_times.len();
            let mut recent: Vec<f64> = dir_times[n.saturating_sub(3)..].to_vec();
            recent.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            recent[recent.len() / 2]
        } else if !dir_times.is_empty() {
            let mut all = dir_times.clone();
            all.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            all[all.len() / 2]
        } else {
            0.0
        };

        RankInputs {
            section_id: rows[0].section_id.clone(),
            section_name: rows[0].section_name.clone(),
            traversal_count: rows.len() as u32,
            last_date: rows.last().map(|r| r.activity_date).unwrap_or(0),
            improvement_score: improvement.score,
            improvement_change: improvement.change,
            improvement_basis: improvement.basis,
            improvement_since: improvement.since.map(|date| date as f64),
            anomaly_score,
            best_time_secs: if best_time_secs.is_finite() {
                best_time_secs
            } else {
                0.0
            },
            best_date,
            median_recent_secs,
            trend: crate::stats::trend::outing_trend(&outings, TREND_DEADBAND),
        }
    }

    /// The ranked section a section's inputs make, with the terms that depend
    /// on the other sections and on today.
    fn compose(
        inputs: &RankInputs,
        max_traversal_count: usize,
        now_secs: i64,
        recent_efforts: Vec<crate::FfiSeriesPoint>,
    ) -> crate::FfiRankedSection {
        let days_since_last = crate::calendar_days_between(inputs.last_date, now_secs);
        let recency_score = recency_score(days_since_last);

        let engagement_score = engagement_score(inputs.traversal_count, max_traversal_count);

        let relevance_score = RECENCY_WEIGHT * recency_score
            + 0.30 * inputs.improvement_score
            + 0.20 * inputs.anomaly_score
            + ENGAGEMENT_WEIGHT * engagement_score;

        crate::FfiRankedSection {
            section_id: inputs.section_id.clone(),
            section_name: inputs.section_name.clone(),
            relevance_score,
            recency_score,
            improvement_score: inputs.improvement_score,
            improvement_change: inputs.improvement_change,
            improvement_basis: inputs.improvement_basis,
            improvement_since: inputs.improvement_since,
            anomaly_score: inputs.anomaly_score,
            engagement_score,
            traversal_count: inputs.traversal_count,
            best_time_secs: inputs.best_time_secs,
            median_recent_secs: inputs.median_recent_secs,
            days_since_last,
            trend: inputs.trend,
            recent_efforts,
            best_activity_id: None,
        }
    }

    /// The traversals of every section the scope selects, grouped by the
    /// activity's sport, oldest first within a section. The scope is an `AND`
    /// clause over `s`, or empty for every section.
    fn try_traversals_by_sport(
        conn: &Connection,
        scope: &str,
    ) -> rusqlite::Result<HashMap<String, Vec<TraversalRow>>> {
        let sql = format!(
            "{}{}{} ORDER BY s.id, am.date ASC, sa.activity_id, sa.start_index",
            TRAVERSALS_BY_SPORT,
            complete_traversal_clause("sa", "s"),
            scope
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut by_sport = HashMap::new();
        collect_traversals(&mut stmt, [], &mut by_sport)?;
        Ok(by_sport)
    }

    /// The traversals of the named sections only, one keyed read each, so the
    /// cost follows the sections named and not the sections the library holds.
    /// Sections come out one after another, which is the order
    /// `inputs_by_sport` groups by.
    fn try_traversals_of_sections(
        conn: &Connection,
        section_ids: &[String],
    ) -> rusqlite::Result<HashMap<String, Vec<TraversalRow>>> {
        let sql = format!(
            "{}{} AND s.id = ? ORDER BY am.date ASC, sa.activity_id, sa.start_index",
            TRAVERSALS_BY_SPORT,
            complete_traversal_clause("sa", "s"),
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut by_sport = HashMap::new();
        for id in section_ids {
            collect_traversals(&mut stmt, [id], &mut by_sport)?;
        }
        Ok(by_sport)
    }

    fn collect_traversals<P: rusqlite::Params>(
        stmt: &mut rusqlite::Statement<'_>,
        params: P,
        by_sport: &mut HashMap<String, Vec<TraversalRow>>,
    ) -> rusqlite::Result<()> {
        let rows = stmt.query_map(params, |row| {
            Ok((
                row.get::<_, String>(4)?,
                TraversalRow {
                    section_id: row.get(0)?,
                    section_name: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    lap_time: row.get(2)?,
                    activity_date: row.get(3)?,
                    direction: row.get(5)?,
                    activity_id: row.get(6)?,
                    estimated: crate::persistence::sections::lap_timing::is_estimated(row.get(7)?),
                },
            ))
        })?;
        for row in rows {
            let (sport, row) = row?;
            by_sport.entry(sport).or_default().push(row);
        }
        Ok(())
    }

    /// The ids of the sections the marks name, read once so every statement
    /// after it is keyed by id and none scans a table to find them.
    fn dirty_section_ids(conn: &Connection) -> rusqlite::Result<Vec<String>> {
        let mut stmt = conn.prepare(DIRTY_SECTIONS)?;
        stmt.query_map([], |r| r.get(0))?.collect()
    }

    /// Every traversal of every visible section, grouped by sport. The scan
    /// the stored inputs replace, kept as the reference they are tested
    /// against.
    #[cfg(test)]
    pub(super) fn traversals_by_sport(conn: &Connection) -> HashMap<String, Vec<TraversalRow>> {
        try_traversals_by_sport(conn, "").unwrap_or_default()
    }

    /// Each section's inputs in each sport, from rows ordered by section.
    fn inputs_by_sport(by_sport: HashMap<String, Vec<TraversalRow>>) -> Vec<(String, RankInputs)> {
        let mut out = Vec::new();
        for (sport, rows) in by_sport {
            let mut start = 0;
            while start < rows.len() {
                let id = &rows[start].section_id;
                let end = rows[start..]
                    .iter()
                    .position(|r| &r.section_id != id)
                    .map_or(rows.len(), |n| start + n);
                let group: Vec<&TraversalRow> = rows[start..end].iter().collect();
                out.push((sport.clone(), inputs_of(&group)));
                start = end;
            }
        }
        out
    }

    /// The sections the triggers have marked since their rows were last
    /// written, directly or through an activity whose date or sport changed.
    const DIRTY_SECTIONS: &str = "SELECT section_id FROM section_rank_dirty
         UNION SELECT section_id FROM section_activities
               WHERE activity_id IN (SELECT activity_id FROM section_rank_dirty_activity)";

    /// Whether any mark stands.
    fn anything_marked(conn: &Connection) -> rusqlite::Result<bool> {
        conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM section_rank_dirty)
                 OR EXISTS (SELECT 1 FROM section_rank_dirty_activity)",
            [],
            |r| r.get(0),
        )
    }

    /// Recompute the stored inputs of every section the triggers have marked,
    /// and clear the marks, in one savepoint. Called as a write commits, so a
    /// read finds nothing marked and never touches a traversal it does not
    /// keep.
    pub(crate) fn refresh_rank_inputs(conn: &Connection) -> rusqlite::Result<usize> {
        if !anything_marked(conn)? {
            return Ok(0);
        }
        conn.execute_batch("SAVEPOINT rank_inputs")?;
        let written = (|| -> rusqlite::Result<usize> {
            let dirty = dirty_section_ids(conn)?;
            let fresh = inputs_by_sport(try_traversals_of_sections(conn, &dirty)?);
            let mut delete =
                conn.prepare("DELETE FROM section_rank_inputs WHERE section_id = ?")?;
            for id in &dirty {
                delete.execute([id])?;
            }
            let mut insert = conn.prepare(
                "INSERT OR REPLACE INTO section_rank_inputs
                    (section_id, sport_type, traversal_count, last_date, improvement_score,
                     improvement_change, improvement_basis, improvement_since, anomaly_score,
                     best_time_secs, best_date, median_recent_secs, trend)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )?;
            for (sport, i) in &fresh {
                insert.execute(rusqlite::params![
                    i.section_id,
                    sport,
                    i.traversal_count,
                    i.last_date,
                    i.improvement_score,
                    i.improvement_change,
                    i.improvement_basis.map(basis_to_i64),
                    i.improvement_since,
                    i.anomaly_score,
                    i.best_time_secs,
                    i.best_date,
                    i.median_recent_secs,
                    i.trend,
                ])?;
            }
            // The badges are owed the same sections the marks name, and the
            // marks are about to go.
            crate::persistence::indicators::ensure_owed_table(conn)?;
            let mut owe =
                conn.prepare("INSERT OR IGNORE INTO temp.indicator_owed (section_id) VALUES (?)")?;
            for id in &dirty {
                owe.execute([id])?;
            }
            conn.execute("DELETE FROM section_rank_dirty", [])?;
            conn.execute("DELETE FROM section_rank_dirty_activity", [])?;
            Ok(fresh.len())
        })();
        match written {
            Ok(n) => {
                conn.execute_batch("RELEASE SAVEPOINT rank_inputs")?;
                Ok(n)
            }
            Err(e) => {
                let _ = conn.execute_batch(
                    "ROLLBACK TO SAVEPOINT rank_inputs; RELEASE SAVEPOINT rank_inputs",
                );
                Err(e)
            }
        }
    }

    /// Every visible section's inputs by sport: the stored rows of the
    /// sections nothing has marked, and a fresh computation over the traversals
    /// of the ones something has.
    ///
    /// Both halves read one snapshot. A commit between them that marked a
    /// section the stored half kept would rank it twice, and one that cleared
    /// a mark the stored half skipped would drop it.
    /// Each visible section with a counted traversal in one of the sports, as
    /// (section id, traversals, last date), the traversals and the date taken
    /// over those sports alone. Read from the stored rank inputs.
    pub(crate) fn traversals_in(conn: &Connection, sports: &[&str]) -> Vec<(String, u32, i64)> {
        let mut by_section: BTreeMap<String, (u32, i64)> = BTreeMap::new();
        let by_sport = read_inputs(conn);
        for sport in sports {
            for inputs in by_sport.get(*sport).into_iter().flatten() {
                let entry = by_section
                    .entry(inputs.section_id.clone())
                    .or_insert((0, i64::MIN));
                entry.0 += inputs.traversal_count;
                entry.1 = entry.1.max(inputs.last_date);
            }
        }
        by_section
            .into_iter()
            .filter(|(_, (count, _))| *count > 0)
            .map(|(id, (count, last))| (id, count, last))
            .collect()
    }

    fn read_inputs(conn: &Connection) -> HashMap<String, Vec<RankInputs>> {
        if let Err(e) = conn.execute_batch("SAVEPOINT rank_read") {
            log::error!("veloqrs: [RankedSections] Failed to open the read: {}", e);
            return read_inputs_unscoped(conn);
        }
        let by_sport = read_inputs_unscoped(conn);
        if let Err(e) = conn.execute_batch("RELEASE SAVEPOINT rank_read") {
            log::error!("veloqrs: [RankedSections] Failed to close the read: {}", e);
            let _ =
                conn.execute_batch("ROLLBACK TO SAVEPOINT rank_read; RELEASE SAVEPOINT rank_read");
        }
        by_sport
    }

    fn read_inputs_unscoped(conn: &Connection) -> HashMap<String, Vec<RankInputs>> {
        let mut by_sport: HashMap<String, Vec<RankInputs>> = HashMap::new();
        let stored = conn.prepare(&format!(
            "SELECT i.sport_type, i.section_id, s.name, i.traversal_count, i.last_date,
                    i.improvement_score, i.improvement_change, i.improvement_basis,
                    i.anomaly_score, i.best_time_secs, i.best_date, i.median_recent_secs,
                    i.trend, i.improvement_since
             FROM section_rank_inputs i
             JOIN sections s ON s.id = i.section_id
             WHERE s.disabled = 0 AND s.superseded_by IS NULL
               AND i.section_id NOT IN ({DIRTY_SECTIONS})"
        ));
        match stored {
            Ok(mut stmt) => {
                let rows = stmt.query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        RankInputs {
                            section_id: row.get(1)?,
                            section_name: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
                            traversal_count: row.get(3)?,
                            last_date: row.get(4)?,
                            improvement_score: row.get(5)?,
                            improvement_change: row.get(6)?,
                            improvement_basis: row.get::<_, Option<i64>>(7)?.map(basis_from_i64),
                            anomaly_score: row.get(8)?,
                            best_time_secs: row.get(9)?,
                            best_date: row.get(10)?,
                            median_recent_secs: row.get(11)?,
                            trend: row.get(12)?,
                            improvement_since: row.get(13)?,
                        },
                    ))
                });
                match rows {
                    Ok(iter) => {
                        for (sport, inputs) in iter.filter_map(|r| r.ok()) {
                            by_sport.entry(sport).or_default().push(inputs);
                        }
                    }
                    Err(e) => log::error!("veloqrs: [RankedSections] Query failed: {}", e),
                }
            }
            Err(e) => log::error!("veloqrs: [RankedSections] Failed to prepare query: {}", e),
        }
        if !anything_marked(conn).unwrap_or(true) {
            return by_sport;
        }
        match dirty_section_ids(conn).and_then(|ids| try_traversals_of_sections(conn, &ids)) {
            Ok(rows) => {
                for (sport, inputs) in inputs_by_sport(rows) {
                    by_sport.entry(sport).or_default().push(inputs);
                }
            }
            Err(e) => log::error!("veloqrs: [RankedSections] Query failed: {}", e),
        }
        by_sport
    }

    /// Traversals a ranked section carries for its card's graphic. Enough to
    /// read a direction off a strip, and far short of a library of laps.
    const SECTION_HISTORY_POINTS: u32 = 20;

    /// The tail of each kept section's record chart, oldest first: one point
    /// per outing, the best counted lap in the direction the record was set
    /// in, as `record_direction_series` reads it. Only the sections a read
    /// keeps are read.
    fn recent_efforts(
        conn: &Connection,
        sport: &str,
        section_ids: &[&str],
    ) -> HashMap<String, Vec<crate::FfiSeriesPoint>> {
        section_ids
            .iter()
            .filter_map(|id| {
                let series = crate::persistence::records::record_direction_series(conn, id, sport);
                if series.is_empty() {
                    return None;
                }
                let tail = crate::persistence::screens::activity_series_tail(
                    series.iter(),
                    SECTION_HISTORY_POINTS,
                    |pass| (pass.time, pass.date as f64, Some(pass.activity_id.clone())),
                );
                Some((id.to_string(), tail))
            })
            .collect()
    }

    /// The activity each ranked section's best time was set in: the traversal
    /// in this sport at the stored best time on the stored best date, the
    /// lowest activity id when several match. The rank inputs keep the time
    /// and the date and not the activity, so the match is made here, for the
    /// sections a read keeps, in one statement per chunk. A section with no
    /// match is absent, which a stale cache can cause, and never a guess.
    /// `wanted` is (section id, best time, best date).
    fn best_activities(
        conn: &Connection,
        sport: &str,
        wanted: &[(&str, f64, f64)],
    ) -> HashMap<String, String> {
        let mut out: HashMap<String, String> = HashMap::new();
        for chunk in wanted.chunks(200) {
            let rows = vec!["(?, ?, ?)"; chunk.len()].join(", ");
            let sql = format!(
                "WITH want(section_id, lap_time, date) AS (VALUES {rows})
                 SELECT w.section_id, sa.activity_id
                 FROM want w
                 JOIN sections s ON s.id = w.section_id
                 JOIN section_activities sa ON s.id = sa.section_id
                 JOIN activity_metrics am ON sa.activity_id = am.activity_id
                 WHERE am.sport_type = ? AND sa.excluded = 0
                   AND sa.lap_time = w.lap_time AND am.date = w.date{}
                 ORDER BY w.section_id, sa.activity_id",
                complete_traversal_clause("sa", "s")
            );
            let mut params: Vec<rusqlite::types::Value> = Vec::with_capacity(chunk.len() * 3 + 1);
            for (id, time, date) in chunk {
                params.push((*id).to_string().into());
                params.push((*time).into());
                params.push((*date as i64).into());
            }
            params.push(sport.to_string().into());
            let mut stmt = match conn.prepare(&sql) {
                Ok(s) => s,
                Err(e) => {
                    log::error!("veloqrs: [RankedSections] Failed to prepare query: {}", e);
                    continue;
                }
            };
            let found = stmt.query_map(rusqlite::params_from_iter(params), |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            });
            match found {
                Ok(iter) => {
                    for (section, activity) in iter.filter_map(|r| r.ok()) {
                        out.entry(section).or_insert(activity);
                    }
                }
                Err(e) => log::error!("veloqrs: [RankedSections] Query failed: {}", e),
            }
        }
        out
    }

    /// The laps and best activities read for some sections of one sport.
    pub(crate) struct Enrichment {
        efforts: HashMap<String, Vec<crate::FfiSeriesPoint>>,
        best_activities: HashMap<String, String>,
    }

    impl Enrichment {
        /// Sets the laps and the best activity on `section`, empty and absent
        /// for one that was not asked for.
        pub(crate) fn apply(
            &self,
            section_id: &str,
            recent_efforts: &mut Vec<crate::FfiSeriesPoint>,
            best_activity_id: &mut Option<String>,
        ) {
            *recent_efforts = self.efforts.get(section_id).cloned().unwrap_or_default();
            *best_activity_id = self.best_activities.get(section_id).cloned();
        }
    }

    /// Reads the laps and the best activity for the sections a read keeps,
    /// one sport's, in a statement per chunk of sections. `wanted` is
    /// (section id, best time, stored best date), a section once.
    pub(crate) fn enrichment(
        conn: &Connection,
        sport: &str,
        wanted: &[(&str, f64, Option<f64>)],
    ) -> Enrichment {
        let ids: Vec<&str> = wanted.iter().map(|(id, _, _)| *id).collect();
        let dated: Vec<(&str, f64, f64)> = wanted
            .iter()
            .filter_map(|(id, time, date)| Some((*id, *time, (*date)?)))
            .collect();
        Enrichment {
            efforts: recent_efforts(conn, sport, &ids),
            best_activities: best_activities(conn, sport, &dated),
        }
    }

    /// Enriches `ranked`, one sport's sections each beside its best date.
    fn enrich_sport(
        conn: &Connection,
        sport: &str,
        ranked: &mut [(crate::FfiRankedSection, Option<f64>)],
    ) {
        let wanted: Vec<(&str, f64, Option<f64>)> = ranked
            .iter()
            .map(|(r, date)| (r.section_id.as_str(), r.best_time_secs, *date))
            .collect();
        let found = enrichment(conn, sport, &wanted);
        for (r, _) in ranked {
            found.apply(
                &r.section_id.clone(),
                &mut r.recent_efforts,
                &mut r.best_activity_id,
            );
        }
    }

    /// The record traversal's stored mean power and pace: the traversal in
    /// `activity_id` at the record's time, as [`best_activity`] matched it. The
    /// pace is the section's length over the time, the one the section screen
    /// prints, not the pass's own GPS distance. `None` when no stored traversal
    /// matches.
    pub(crate) fn record_effort(
        conn: &Connection,
        section_id: &str,
        activity_id: &str,
        lap_time: f64,
    ) -> Option<crate::persistence::fitness::stale_pr::RecordEffort> {
        conn.query_row(
            &format!(
                "SELECT sa.avg_power, sa.lap_pace, sa.direction, sa.distance_meters,
                        s.distance_meters
                 FROM sections s
                 JOIN section_activities sa ON s.id = sa.section_id
                 WHERE s.id = ?1 AND sa.activity_id = ?2 AND sa.excluded = 0
                   AND sa.lap_time = ?3{}
                 ORDER BY sa.start_index
                 LIMIT 1",
                complete_traversal_clause("sa", "s")
            ),
            rusqlite::params![section_id, activity_id, lap_time],
            |row| {
                let stored: Option<f64> = row.get(1)?;
                let direction: String = row.get(2)?;
                let pass_m: f64 = row.get(3)?;
                let section_m: f64 = row.get(4)?;
                Ok(crate::persistence::fitness::stale_pr::RecordEffort {
                    avg_power: row.get(0)?,
                    lap_pace: crate::persistence::sections::lap_timing::stored_or_over(
                        stored, &direction, lap_time, section_m, pass_m,
                    ),
                })
            },
        )
        .ok()
    }

    /// One sport's inputs scored and cut to `limit`, each beside its stored
    /// best date, with nothing read from the traversals. With a cutoff, only
    /// the sections whose newest traversal is at least that old are scored,
    /// so the engagement term is normalised over them alone.
    fn score_sport(
        mut inputs: Vec<RankInputs>,
        limit: u32,
        last_traversal_at_or_before: Option<i64>,
        names: &BTreeMap<String, String>,
    ) -> Vec<(crate::FfiRankedSection, Option<f64>)> {
        if let Some(cutoff) = last_traversal_at_or_before {
            inputs.retain(|i| i.last_date <= cutoff);
        }
        if inputs.is_empty() {
            return Vec::new();
        }
        for i in &mut inputs {
            if let Some(name) = names.get(&i.section_id) {
                i.section_name = name.clone();
            }
        }
        inputs.sort_by(|a, b| a.section_id.cmp(&b.section_id));
        let now_secs = wall_now();
        // Ensure ln(max) > 0
        let max_traversal_count = inputs
            .iter()
            .map(|i| i.traversal_count as usize)
            .max()
            .unwrap_or(1)
            .max(2);

        let mut ranked: Vec<(crate::FfiRankedSection, &RankInputs)> = inputs
            .iter()
            .map(|i| (compose(i, max_traversal_count, now_secs, Vec::new()), i))
            .collect();
        ranked.sort_by(|a, b| {
            b.0.relevance_score
                .partial_cmp(&a.0.relevance_score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        ranked.truncate(limit as usize);
        ranked.into_iter().map(|(r, i)| (r, i.best_date)).collect()
    }

    /// One sport's inputs scored, cut to `limit`, with the laps read for the
    /// sections that stay. With a cutoff, only the sections whose newest
    /// traversal is at least that old are scored, so the engagement term is
    /// normalised over them alone.
    fn rank_sport_with_dates(
        conn: &Connection,
        sport: &str,
        inputs: Vec<RankInputs>,
        limit: u32,
        last_traversal_at_or_before: Option<i64>,
        names: &BTreeMap<String, String>,
    ) -> Vec<(crate::FfiRankedSection, Option<f64>)> {
        let mut ranked = score_sport(inputs, limit, last_traversal_at_or_before, names);
        enrich_sport(conn, sport, &mut ranked);
        ranked
    }

    fn rank_sport(
        conn: &Connection,
        sport: &str,
        inputs: Vec<RankInputs>,
        limit: u32,
        last_traversal_at_or_before: Option<i64>,
        names: &BTreeMap<String, String>,
    ) -> Vec<crate::FfiRankedSection> {
        rank_sport_with_dates(
            conn,
            sport,
            inputs,
            limit,
            last_traversal_at_or_before,
            names,
        )
        .into_iter()
        .map(|(section, _)| section)
        .collect()
    }

    /// One sport's ranked sections, optionally only the stale ones.
    pub(crate) fn ranked_sections(
        conn: &Connection,
        sport_type: &str,
        limit: u32,
        last_traversal_at_or_before: Option<i64>,
        names: &BTreeMap<String, String>,
    ) -> Vec<crate::FfiRankedSection> {
        let start = std::time::Instant::now();
        let inputs = read_inputs(conn).remove(sport_type).unwrap_or_default();
        let ranked = rank_sport(
            conn,
            sport_type,
            inputs,
            limit,
            last_traversal_at_or_before,
            names,
        );
        log::info!(
            "veloqrs: [RankedSections] Ranked sport_type={} in {:?} (returning top {})",
            sport_type,
            start.elapsed(),
            ranked.len()
        );
        ranked
    }

    /// One sport's sections whose newest traversal is at least `days` old,
    /// scored and not enriched: the caller enriches what it keeps.
    pub(crate) fn stale_scored_sections(
        conn: &Connection,
        sport_type: &str,
        stale_threshold_days: u32,
        names: &BTreeMap<String, String>,
    ) -> Vec<(crate::FfiRankedSection, Option<f64>)> {
        let cutoff = stale_cutoff(wall_now(), stale_threshold_days);
        let inputs = read_inputs(conn).remove(sport_type).unwrap_or_default();
        score_sport(inputs, u32::MAX, Some(cutoff), names)
    }

    /// One sport's scored sections, each beside its stored best date.
    pub(crate) type ScoredSport = (String, Vec<(crate::FfiRankedSection, Option<f64>)>);

    /// Every sport's sections scored and ordered, with neither laps nor best
    /// activity read, each beside its stored best date. The caller cuts the
    /// lists and enriches what it keeps with [`enrich_sport`].
    pub(crate) fn scored_sections_by_sports(
        conn: &Connection,
        sport_types: &[String],
        names: &BTreeMap<String, String>,
    ) -> Vec<ScoredSport> {
        let mut by_sport = read_inputs(conn);
        sport_types
            .iter()
            .map(|sport| {
                let inputs = by_sport.remove(sport).unwrap_or_default();
                (sport.clone(), score_sport(inputs, u32::MAX, None, names))
            })
            .collect()
    }

    /// The ranked sections per sport, from one read of the stored inputs.
    pub(crate) fn ranked_sections_by_sports(
        conn: &Connection,
        sport_types: &[String],
        limit: u32,
        names: &BTreeMap<String, String>,
    ) -> Vec<crate::FfiRankedSectionsBySport> {
        let start = std::time::Instant::now();
        let mut by_sport = read_inputs(conn);

        let ranked: Vec<crate::FfiRankedSectionsBySport> = sport_types
            .iter()
            .map(|sport| crate::FfiRankedSectionsBySport {
                sections: rank_sport(
                    conn,
                    sport,
                    by_sport.remove(sport).unwrap_or_default(),
                    limit,
                    None,
                    names,
                ),
                sport_type: sport.clone(),
            })
            .collect();

        log::info!(
            "veloqrs: [RankedSections] Ranked {} sports from one read in {:?}",
            sport_types.len(),
            start.elapsed()
        );
        ranked
    }

    pub(crate) fn page_trends(
        conn: &Connection,
        section_ids: &[&str],
        selected_sport: Option<&str>,
    ) -> HashMap<String, i8> {
        if section_ids.is_empty() {
            return HashMap::new();
        }
        let ids: std::collections::HashSet<&str> = section_ids.iter().copied().collect();
        let now = wall_now();
        let mut chosen: HashMap<String, (u32, String, i8, u32)> = HashMap::new();
        for chunk in section_ids.chunks(400) {
            let marks = crate::persistence::sql::question_marks(chunk.len());
            let sql = format!(
                "SELECT section_id, sport_type, traversal_count, last_date, trend
                 FROM section_rank_inputs WHERE section_id IN ({marks})
                   AND section_id NOT IN ({DIRTY_SECTIONS})"
            );
            if let Ok(mut stmt) = conn.prepare(&sql)
                && let Ok(rows) = stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                })
            {
                for row in rows.flatten() {
                    keep_page_trend(&mut chosen, row, selected_sport, now);
                }
            }
        }
        if anything_marked(conn).unwrap_or(true)
            && let Ok(rows) =
                dirty_section_ids(conn).and_then(|ids| try_traversals_of_sections(conn, &ids))
        {
            for (sport, input) in inputs_by_sport(rows) {
                if ids.contains(input.section_id.as_str()) {
                    keep_page_trend(
                        &mut chosen,
                        (
                            input.section_id,
                            sport,
                            input.traversal_count,
                            input.last_date,
                            input.trend,
                        ),
                        selected_sport,
                        now,
                    );
                }
            }
        }
        chosen
            .into_iter()
            .filter_map(|(id, (_, _, trend, days))| {
                super::eligible_trend(trend, days, super::SECTION_TREND_MAX_AGE_DAYS)
                    .map(|trend| (id, trend))
            })
            .collect()
    }

    /// Keeps the sport a section is most used in, among the sports the
    /// selection admits, and its trend and days since last. The eligibility
    /// checks run after the choice, on that sport alone: a sport whose trend
    /// is steady or stale does not hand the section to a lesser-used sport.
    fn keep_page_trend(
        chosen: &mut HashMap<String, (u32, String, i8, u32)>,
        row: (String, String, u32, i64, i8),
        selected_sport: Option<&str>,
        now: i64,
    ) {
        let (id, sport, count, last_date, trend) = row;
        if selected_sport
            .is_some_and(|selected| !crate::sport::family_of(selected).contains(&sport.as_str()))
        {
            return;
        }
        let days = crate::calendar_days_between(last_date, now);
        let replaces = chosen.get(&id).is_none_or(|(best, best_sport, _, _)| {
            count > *best || (count == *best && sport < *best_sport)
        });
        if replaces {
            chosen.insert(id, (count, sport, trend, days));
        }
    }

    /// The improvement change and basis the ranking gives one section's
    /// forward efforts, each a date and a lap time.
    #[cfg(test)]
    pub(crate) fn ranked_improvement(
        efforts: &[(i64, f64)],
    ) -> (Option<f64>, Option<crate::FfiImprovementBasis>) {
        let rows = efforts
            .iter()
            .enumerate()
            .map(|(i, &(activity_date, lap_time))| TraversalRow {
                section_id: "ground".to_string(),
                section_name: "ground".to_string(),
                lap_time,
                activity_date,
                direction: "same".to_string(),
                activity_id: format!("outing-{i}"),
                estimated: false,
            })
            .collect();
        score_traversals(rows, 1, &BTreeMap::new())
            .first()
            .map_or((None, None), |ranked| {
                (ranked.improvement_change, ranked.improvement_basis)
            })
    }

    /// The scoring over traversals already in memory, with no stored inputs:
    /// the reference the stored path is tested against.
    #[cfg(test)]
    pub(super) fn score_traversals(
        rows: Vec<TraversalRow>,
        limit: u32,
        names: &BTreeMap<String, String>,
    ) -> Vec<crate::FfiRankedSection> {
        score_traversals_with(rows, limit, names, |_| None)
    }

    /// `score_traversals` with each section's chart tail taken from the stored
    /// record series, the way a read does, rather than from every traversal.
    #[cfg(test)]
    pub(super) fn score_traversals_charting_the_record(
        conn: &Connection,
        sport: &str,
        rows: Vec<TraversalRow>,
        limit: u32,
        names: &BTreeMap<String, String>,
    ) -> Vec<crate::FfiRankedSection> {
        score_traversals_with(rows, limit, names, |id| {
            Some(
                recent_efforts(conn, sport, &[id])
                    .remove(id)
                    .unwrap_or_default(),
            )
        })
    }

    #[cfg(test)]
    fn score_traversals_with(
        rows: Vec<TraversalRow>,
        limit: u32,
        names: &BTreeMap<String, String>,
        record_tail: impl Fn(&str) -> Option<Vec<crate::FfiSeriesPoint>>,
    ) -> Vec<crate::FfiRankedSection> {
        let mut rows = rows;
        for row in &mut rows {
            if let Some(name) = names.get(&row.section_id) {
                row.section_name = name.clone();
            }
        }
        let mut by_section: BTreeMap<String, Vec<&TraversalRow>> = BTreeMap::new();
        for row in &rows {
            by_section
                .entry(row.section_id.clone())
                .or_default()
                .push(row);
        }
        let inputs: Vec<RankInputs> = by_section.values().map(|g| inputs_of(g)).collect();
        let max_traversal_count = inputs
            .iter()
            .map(|i| i.traversal_count as usize)
            .max()
            .unwrap_or(1)
            .max(2);
        let now_secs = wall_now();
        let mut ranked: Vec<crate::FfiRankedSection> = inputs
            .iter()
            .map(|i| {
                let rows = &by_section[&i.section_id];
                let efforts = record_tail(&i.section_id).unwrap_or_else(|| {
                    crate::persistence::screens::activity_series_tail(
                        rows.iter(),
                        SECTION_HISTORY_POINTS,
                        |r| {
                            (
                                r.lap_time,
                                r.activity_date as f64,
                                Some(r.activity_id.clone()),
                            )
                        },
                    )
                });
                let mut section = compose(i, max_traversal_count, now_secs, efforts);
                section.best_activity_id = i.best_date.and_then(|date| {
                    rows.iter()
                        .filter(|r| {
                            r.lap_time == i.best_time_secs && r.activity_date as f64 == date
                        })
                        .map(|r| r.activity_id.clone())
                        .min()
                });
                section
            })
            .collect();
        ranked.sort_by(|a, b| {
            b.relevance_score
                .partial_cmp(&a.relevance_score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        ranked.truncate(limit as usize);
        ranked
    }
}

#[cfg(test)]
#[path = "tests/improvement_signal.rs"]
mod improvement_signal_tests;

#[cfg(test)]
#[path = "tests/rank_inputs.rs"]
mod rank_inputs_tests;

#[cfg(test)]
#[path = "tests/latest_direction.rs"]
mod latest_direction_tests;
