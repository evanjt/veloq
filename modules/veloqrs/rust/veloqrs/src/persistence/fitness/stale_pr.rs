//! Which sections a fitness gain makes worth revisiting.
//!
//! The selection is over rows, not over the engine, so the engine path and the
//! pooled path answer the same thing from the same code. Only the per-sport
//! read differs, and it is handed in.

use std::collections::HashSet;

/// Per-sport-category fitness improvement used by stale-PR detection.
///
/// `previous` is the athlete's fitness on the day the section record was set,
/// read per section, not a value from a fixed window. The cycling input is
/// intervals.icu's eFTP, an estimate off the power curve, so a rise there is a
/// measurement rather than an edit on the website.
pub(crate) struct FitnessGain {
    pub(crate) metric: &'static str, // "power" | "pace"
    pub(crate) current: f64,
    pub(crate) previous: f64,
    pub(crate) gain_percent: f64,
    pub(crate) unit: &'static str, // "W" | "/km" | "/100m"
}

/// What a sport's fitness is now, before any record is looked at.
///
/// The gain is per section from here, because the value it is measured
/// against is the one on the record's own date.
struct CurrentFitness {
    metric: &'static str,
    unit: &'static str,
    current: f64,
    /// When the latest reading was taken, epoch seconds.
    read_at: Option<f64>,
}

fn cycling_now(ftp: &crate::FfiFtpTrend) -> Option<CurrentFitness> {
    let current = ftp.latest_ftp? as f64;
    (current.is_finite() && current > 0.0).then_some(CurrentFitness {
        metric: "power",
        unit: "W",
        current,
        read_at: ftp.latest_date,
    })
}

fn pace_now(pace: &crate::FfiPaceTrend, unit: &'static str) -> Option<CurrentFitness> {
    let current = pace.latest_pace?;
    (current.is_finite() && current > 0.0).then_some(CurrentFitness {
        metric: "pace",
        unit,
        current,
        read_at: pace.latest_date,
    })
}

/// The gain from the fitness held when the record was set to the fitness now.
fn gain_since(now: &CurrentFitness, then: f64, min_gain_percent: f64) -> Option<FitnessGain> {
    if !then.is_finite() || then <= 0.0 || now.current <= then {
        return None;
    }
    let gain = ((now.current - then) / then) * 100.0;
    if gain < min_gain_percent {
        return None;
    }
    Some(FitnessGain {
        metric: now.metric,
        current: now.current,
        previous: then,
        gain_percent: (gain * 10.0).round() / 10.0,
        unit: now.unit,
    })
}

fn gain_for_sport<'a>(
    sport: &str,
    cycling: Option<&'a CurrentFitness>,
    running: Option<&'a CurrentFitness>,
    swimming: Option<&'a CurrentFitness>,
) -> Option<&'a CurrentFitness> {
    if crate::sport::is_cycling(sport) {
        cycling
    } else if crate::sport::is_running(sport) {
        running
    } else if crate::sport::is_swimming(sport) {
        swimming
    } else {
        None
    }
}

/// The oldest record, in days, that is offered. Q1363 sets it so a record from
/// a place visited once a year still counts.
pub(crate) const MAX_RECORD_AGE_DAYS: f64 = 760.0;

/// How far back the latest fitness reading may be, and how long ago fitness
/// must still have been below the gain: a gain older than this is not new.
pub(crate) const CROSSING_WINDOW_DAYS: f64 = 28.0;

const DAY_SECS: f64 = 86_400.0;

/// What the caller asks for, as scalars rather than as four arguments that
/// have twice been passed in the wrong order.
pub(crate) struct StalePrRequest<'a> {
    pub(crate) stale_threshold_days: u32,
    pub(crate) min_gain_percent: f64,
    pub(crate) max_opportunities: u32,
    /// Fewest traversals a section needs to be offered, so a card never
    /// rests on a section the repetition gate would reject by itself.
    pub(crate) min_traversals: u32,
    /// The moment the offers are read at, epoch seconds.
    pub(crate) now: f64,
    /// Sections already carrying a recent record, as (section, exact sport
    /// type). A record in one sport says nothing about the same ground in
    /// another, so only the sport that set it is excluded.
    pub(crate) exclude_section_sports: &'a HashSet<(String, String)>,
    /// Sections excluded in every sport, for a caller that names no sport.
    pub(crate) exclude_sections: &'a HashSet<String>,
}

/// The trends the gains are read off, whichever path read them.
pub(crate) struct StalePrTrends<'a> {
    pub(crate) ftp: &'a crate::FfiFtpTrend,
    pub(crate) run_pace: &'a crate::FfiPaceTrend,
    pub(crate) swim_pace: &'a crate::FfiPaceTrend,
}

/// The sections a fitness gain makes worth revisiting, best-visited first.
///
/// `stale_sections` is the per-sport read, handed in because the engine has it
/// through its own connection and the pooled path through the pool's. Nothing
/// else here touches a database.
///
/// `record_outings` judges a section's best, given as the section, its sport
/// and the best time: the outings in the direction of the record that time
/// holds, or `None` when it holds none, as a lone outing's, a tie's or a lap
/// no record counts. A section is offered only when its best is a record, and
/// the floor on traversals counts that direction's outings alone.
pub(crate) fn opportunities(
    trends: &StalePrTrends<'_>,
    sport_types: &[String],
    request: &StalePrRequest<'_>,
    mut stale_sections: impl FnMut(&str) -> Vec<(crate::FfiRankedSection, Option<f64>)>,
    mut fitness_at: impl FnMut(&str, f64) -> Option<f64>,
    mut record_outings: impl FnMut(&str, &str, f64) -> Option<u32>,
) -> Vec<crate::FfiStalePrOpportunity> {
    let cycling = cycling_now(trends.ftp);
    let running = pace_now(trends.run_pace, "/km");
    let swimming = pace_now(trends.swim_pace, "/100m");

    if cycling.is_none() && running.is_none() && swimming.is_none() {
        return Vec::new();
    }

    let mut out: Vec<crate::FfiStalePrOpportunity> = Vec::new();
    for sport in sport_types {
        let Some(now) =
            gain_for_sport(sport, cycling.as_ref(), running.as_ref(), swimming.as_ref())
        else {
            continue;
        };
        // A reading older than the window says nothing about fitness now.
        if !now
            .read_at
            .is_some_and(|at| request.now - at <= CROSSING_WINDOW_DAYS * DAY_SECS)
        {
            continue;
        }
        // Fitness a window ago, to tell a gain made now from one made long ago.
        // With no reading that old there is no crossing to show.
        let Some(window_ago) = fitness_at(sport, request.now - CROSSING_WINDOW_DAYS * DAY_SECS)
        else {
            continue;
        };
        let window_ago = CurrentFitness {
            metric: now.metric,
            unit: now.unit,
            current: window_ago,
            read_at: None,
        };

        // Relevance order is discarded below, so a cut by rank would only
        // hide eligible sections: ranking favours recent traversals, the
        // opposite of what staleness selects for. The staleness itself is
        // the cut, and it belongs in the query rather than in this loop,
        // which used to walk every section of every sport to keep a few.
        for (mut section, best_date) in stale_sections(sport) {
            if request.exclude_sections.contains(&section.section_id)
                || request
                    .exclude_section_sports
                    .contains(&(section.section_id.clone(), sport.clone()))
            {
                continue;
            }
            if section.traversal_count == 0
                || section.traversal_count < request.min_traversals
                || !section.best_time_secs.is_finite()
            {
                continue;
            }
            // The query bounds the latest traversal by a whole number of days
            // back from now; `days_since_last` is a calendar count, so the
            // boundary case is still checked here.
            if section.days_since_last < request.stale_threshold_days {
                continue;
            }
            // The fitness the record was set at, read at the record's own date.
            // No date, or no fitness recorded by then, and the card has nothing
            // to compare: it said "PR set at 250W" about a day the athlete may
            // never have ridden the section.
            if best_date.is_some_and(|date| request.now - date > MAX_RECORD_AGE_DAYS * DAY_SECS) {
                continue;
            }
            let Some(then) = best_date.and_then(|date| fitness_at(sport, date)) else {
                continue;
            };
            let Some(gain) = gain_since(now, then, request.min_gain_percent) else {
                continue;
            };
            if gain_since(&window_ago, then, request.min_gain_percent).is_some() {
                continue;
            }
            // Read last, since it computes the section's laps: only a section
            // that passed every other gate is asked.
            let Some(outings) = record_outings(&section.section_id, sport, section.best_time_secs)
            else {
                continue;
            };
            if outings < request.min_traversals {
                continue;
            }
            section.traversal_count = outings;

            let pace_text = |speed: f64, is_metric: bool| {
                (gain.metric == "pace").then(|| {
                    crate::units::format_sport_pace(speed, gain.unit == "/100m", is_metric)
                })
            };
            out.push(crate::FfiStalePrOpportunity {
                current_metric_text: pace_text(gain.current, true),
                current_imperial_text: pace_text(gain.current, false),
                previous_metric_text: pace_text(gain.previous, true),
                previous_imperial_text: pace_text(gain.previous, false),
                section_id: section.section_id,
                section_name: section.section_name,
                best_time_secs: section.best_time_secs,
                traversal_count: section.traversal_count,
                days_since_last: section.days_since_last,
                fitness_metric: gain.metric.to_string(),
                current_value: gain.current,
                previous_value: gain.previous,
                gain_percent: gain.gain_percent,
                unit: gain.unit.to_string(),
                sport_type: sport.clone(),
                // Straight across from the ranked section this was built from,
                // which already carries them.
                recent_efforts: section.recent_efforts,
                best_activity_id: section.best_activity_id,
                pr_date: best_date.unwrap_or_default(),
                // Read for the few kept, by `with_record_detail`.
                pr_power: None,
                pr_speed: None,
                pr_speed_metric_text: None,
                pr_speed_imperial_text: None,
                pr_share_percent: None,
                fitness_history: Vec::new(),
            });
        }
    }

    out.sort_by_key(|b| std::cmp::Reverse(b.traversal_count));
    out.truncate(request.max_opportunities as usize);
    out
}

/// The record effort as its traversal row stored it.
pub(crate) struct RecordEffort {
    /// Mean power over the traversal, absent with no power stream.
    pub(crate) avg_power: Option<f64>,
    /// The traversal's pace in metres per second: the section's length over the
    /// record's time, as the section screen prints it.
    pub(crate) lap_pace: f64,
}

/// The record's own numbers and the fitness line, for the opportunities kept.
///
/// Separate from the selection so the reads run for the few shown rather than
/// for every candidate. `record_effort` reads the record's traversal and
/// `fitness_since` the fitness from a date to now, as
/// [`crate::persistence::fitness::derivations::pooled::fitness_since`] does.
pub(crate) fn with_record_detail(
    mut offered: Vec<crate::FfiStalePrOpportunity>,
    mut record_effort: impl FnMut(&crate::FfiStalePrOpportunity) -> Option<RecordEffort>,
    mut fitness_since: impl FnMut(&str, f64) -> Vec<crate::FfiSeriesPoint>,
) -> Vec<crate::FfiStalePrOpportunity> {
    for o in &mut offered {
        record_in_efforts(o);
        let effort = if o.best_activity_id.is_some() {
            record_effort(o)
        } else {
            None
        };
        let positive = |v: &f64| v.is_finite() && *v > 0.0;
        if o.fitness_metric == "power" {
            o.pr_power = effort.and_then(|e| e.avg_power).filter(positive);
        } else {
            o.pr_speed = effort.map(|e| e.lap_pace).filter(positive);
            let is_swim = o.unit == "/100m";
            let text = |is_metric: bool| {
                o.pr_speed
                    .map(|speed| crate::units::format_sport_pace(speed, is_swim, is_metric))
            };
            o.pr_speed_metric_text = text(true);
            o.pr_speed_imperial_text = text(false);
        }
        o.pr_share_percent = o
            .pr_power
            .or(o.pr_speed)
            .filter(|_| positive(&o.previous_value))
            .map(|v| (v / o.previous_value * 1000.0).round() / 10.0);

        let since = o
            .recent_efforts
            .first()
            .map_or(o.pr_date, |first| first.date.min(o.pr_date));
        let mut line = fitness_since(&o.sport_type, since);
        // The day the gain is measured from is always on the line, with the
        // value the gain was measured from, so the sheet can mark it.
        if !line.iter().any(|p| p.date == o.pr_date) {
            let at = line.partition_point(|p| p.date < o.pr_date);
            line.insert(
                at,
                crate::FfiSeriesPoint {
                    value: o.previous_value,
                    date: o.pr_date,
                    activity_id: None,
                    metric_text: None,
                    imperial_text: None,
                },
            );
        }
        o.fitness_history = if o.fitness_metric == "pace" {
            crate::persistence::screens::with_pace_text(line, o.unit == "/100m")
        } else {
            line
        };
    }
    offered
}

/// Puts the record's own effort in front of the recent ones when the tail no
/// longer reaches back to it, so the chart always holds the record it names.
fn record_in_efforts(o: &mut crate::FfiStalePrOpportunity) {
    let held = o.recent_efforts.iter().any(|p| match &o.best_activity_id {
        Some(id) => p.activity_id.as_deref() == Some(id.as_str()),
        None => p.date == o.pr_date && p.value == o.best_time_secs,
    });
    if held {
        return;
    }
    let at = o.recent_efforts.partition_point(|p| p.date < o.pr_date);
    o.recent_efforts.insert(
        at,
        crate::FfiSeriesPoint {
            value: o.best_time_secs,
            date: o.pr_date,
            activity_id: o.best_activity_id.clone(),
            metric_text: None,
            imperial_text: None,
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A day, epoch seconds, so a record's date reads as one in a test.
    fn day(iso: &str) -> f64 {
        chrono::NaiveDate::parse_from_str(iso, "%Y-%m-%d")
            .expect("date")
            .and_hms_opt(0, 0, 0)
            .expect("midnight")
            .and_utc()
            .timestamp() as f64
    }

    fn ranked(
        id: &str,
        days_since_last: u32,
        traversals: u32,
    ) -> (crate::FfiRankedSection, Option<f64>) {
        (
            crate::FfiRankedSection {
                recent_efforts: Vec::new(),
                best_activity_id: None,
                section_id: id.to_string(),
                section_name: id.to_string(),
                relevance_score: 0.0,
                recency_score: 0.0,
                improvement_score: 0.0,
                improvement_change: None,
                improvement_basis: None,
                improvement_since: None,
                anomaly_score: 0.0,
                engagement_score: 0.0,
                traversal_count: traversals,
                best_time_secs: 300.0,
                median_recent_secs: 320.0,
                days_since_last,
                trend: 0,
            },
            Some(day("2026-03-01")),
        )
    }

    /// The day the offers are read on in every test below.
    fn today() -> f64 {
        day("2026-06-15")
    }

    fn days_before_today(days: i64) -> f64 {
        today() - (days * 86_400) as f64
    }

    fn ftp(latest: Option<u16>, previous: Option<u16>) -> crate::FfiFtpTrend {
        crate::FfiFtpTrend {
            changes: Vec::new(),
            history: Vec::new(),
            latest_ftp: latest,
            latest_date: latest.map(|_| days_before_today(1)),
            previous_ftp: previous,
            previous_date: None,
            delta_watts: None,
            glyph: None,
            lookback_days: 30,
            sample_count: 0,
            history_days: Vec::new(),
            latest_source: None,
            latest_computed: false,
            previous_source: None,
            previous_computed: false,
        }
    }

    fn flat_pace() -> crate::FfiPaceTrend {
        crate::FfiPaceTrend {
            history: Vec::new(),
            latest_pace: None,
            latest_date: Some(days_before_today(1)),
            previous_pace: None,
            previous_date: None,
            gain_percent: None,
            delta_seconds: None,
            glyph: None,
            sample_count: 0,
            latest_pace_metric_text: None,
            latest_pace_imperial_text: None,
            previous_pace_metric_text: None,
            previous_pace_imperial_text: None,
            latest_pace_metric_parts: None,
            latest_pace_imperial_parts: None,
            previous_pace_metric_parts: None,
            previous_pace_imperial_parts: None,
        }
    }

    fn request<'a>(exclude: &'a std::collections::HashSet<(String, String)>) -> StalePrRequest<'a> {
        static NO_SECTIONS: std::sync::LazyLock<std::collections::HashSet<String>> =
            std::sync::LazyLock::new(std::collections::HashSet::new);
        StalePrRequest {
            stale_threshold_days: 30,
            min_gain_percent: 3.0,
            max_opportunities: 10,
            min_traversals: 2,
            now: today(),
            exclude_section_sports: exclude,
            exclude_sections: &NO_SECTIONS,
        }
    }

    /// Scenario: the record was set in March at an eFTP of 230, the athlete is
    /// at 262 now, and thirty days ago they were at 250.
    ///
    /// Expected behaviour: the card is measured from 230, the value on the
    /// record's own day. It used to read "PR set at 250W", a number from a day
    /// the athlete may never have ridden the section.
    #[test]
    fn the_gain_is_measured_from_the_fitness_on_the_records_own_day() {
        let ftp = ftp(Some(262), Some(250));
        let pace = flat_pace();
        let trends = StalePrTrends {
            ftp: &ftp,
            run_pace: &pace,
            swim_pace: &pace,
        };
        let sports = vec!["Ride".to_string()];
        let mut section = ranked("col", 90, 6);
        section.1 = Some(day("2026-03-01"));
        let exclude = std::collections::HashSet::<(String, String)>::new();

        let out = opportunities(
            &trends,
            &sports,
            &request(&exclude),
            |_| vec![section.clone()],
            |sport, at| {
                assert_eq!(sport, "Ride");
                if at == days_before_today(28) {
                    return Some(230.0);
                }
                assert_eq!(at, day("2026-03-01"), "read at the record's date");
                Some(230.0)
            },
            |_, _, _| Some(6),
        );

        assert_eq!(out.len(), 1);
        assert_eq!(out[0].previous_value, 230.0);
        assert_eq!(out[0].current_value, 262.0);
        assert_eq!(out[0].gain_percent, 13.9);
    }

    fn with_record(
        id: &str,
        date: &str,
        activity: Option<&str>,
    ) -> (crate::FfiRankedSection, Option<f64>) {
        let (mut section, _) = ranked(id, 90, 6);
        section.best_activity_id = activity.map(str::to_string);
        (section, Some(day(date)))
    }

    fn effort(power: Option<f64>, lap_pace: f64) -> Option<RecordEffort> {
        Some(RecordEffort {
            avg_power: power,
            lap_pace,
        })
    }

    /// Scenario: two climbs whose records were set in March and in June, at an
    /// eFTP of 230 and 245, with the athlete at 262 now. The group card used to
    /// print the first one's 230 as if it held for both.
    ///
    /// Expected behaviour: each opportunity carries its own record date, the
    /// fitness on that date, the record's power and its share of that fitness.
    #[test]
    fn each_section_carries_its_own_record_day_power_and_share() {
        let ftp = ftp(Some(262), Some(250));
        let pace = flat_pace();
        let trends = StalePrTrends {
            ftp: &ftp,
            run_pace: &pace,
            swim_pace: &pace,
        };
        let sports = vec!["Ride".to_string()];
        let exclude = std::collections::HashSet::<(String, String)>::new();
        let sections = vec![
            with_record("march", "2026-03-01", Some("a-march")),
            with_record("june", "2026-06-01", Some("a-june")),
        ];

        let offered = opportunities(
            &trends,
            &sports,
            &request(&exclude),
            |_| sections.clone(),
            |_, at| {
                if at == day("2026-03-01") || at == days_before_today(28) {
                    Some(230.0)
                } else {
                    Some(245.0)
                }
            },
            |_, _, _| Some(6),
        );
        let out = with_record_detail(
            offered,
            |o| match o.best_activity_id.as_deref() {
                Some("a-march") => effort(Some(200.0), 0.0),
                Some("a-june") => effort(Some(240.0), 0.0),
                _ => None,
            },
            |_, _| Vec::new(),
        );

        let by_id = |id: &str| out.iter().find(|o| o.section_id == id).expect(id);
        let march = by_id("march");
        let june = by_id("june");
        assert_eq!(march.previous_value, 230.0);
        assert_eq!(june.previous_value, 245.0);
        assert_eq!(march.pr_date, day("2026-03-01"));
        assert_eq!(june.pr_date, day("2026-06-01"));
        assert_eq!(march.pr_power, Some(200.0));
        assert_eq!(june.pr_power, Some(240.0));
        assert_eq!(march.pr_share_percent, Some(87.0), "200 W of 230 W");
        assert_eq!(june.pr_share_percent, Some(98.0), "240 W of 245 W");
        assert_eq!(march.pr_speed, None, "a ride carries power, not speed");
    }

    /// Scenario: a runner's critical speed went from 3.0 to 4.0 m/s, a swimmer's
    /// from 1.0 to 1.25, and a rider's eFTP rose.
    ///
    /// Expected behaviour: each pace opportunity carries its current and
    /// previous pace as text in both unit systems, formatted for the sport's
    /// own distance, and the power opportunity carries none.
    #[test]
    fn a_pace_opportunity_carries_its_pace_text_in_both_unit_systems() {
        let ftp = ftp(Some(285), Some(250));
        let mut run = flat_pace();
        run.latest_pace = Some(4.0);
        let mut swim = flat_pace();
        swim.latest_pace = Some(1.25);
        let trends = StalePrTrends {
            ftp: &ftp,
            run_pace: &run,
            swim_pace: &swim,
        };
        let sports = vec!["Run".to_string(), "Swim".to_string(), "Ride".to_string()];
        let exclude = std::collections::HashSet::<(String, String)>::new();
        let out = opportunities(
            &trends,
            &sports,
            &request(&exclude),
            |_| vec![ranked("park", 90, 6)],
            |sport, _| match sport {
                "Run" => Some(3.0),
                "Swim" => Some(1.0),
                _ => Some(250.0),
            },
            |_, _, _| Some(6),
        );
        let of = |sport: &str| out.iter().find(|o| o.sport_type == sport).unwrap();

        let run = of("Run");
        assert_eq!(run.current_metric_text.as_deref(), Some("4:10"));
        assert_eq!(run.current_imperial_text.as_deref(), Some("6:42"));
        assert_eq!(run.previous_metric_text.as_deref(), Some("5:33"));
        assert_eq!(run.previous_imperial_text.as_deref(), Some("8:56"));

        let swim = of("Swim");
        assert_eq!(swim.current_metric_text.as_deref(), Some("1:20"));
        assert_eq!(swim.current_imperial_text.as_deref(), Some("1:13"));
        assert_eq!(swim.previous_metric_text.as_deref(), Some("1:40"));
        assert_eq!(swim.previous_imperial_text.as_deref(), Some("1:31"));

        let ride = of("Ride");
        assert_eq!(ride.current_metric_text, None);
        assert_eq!(ride.previous_imperial_text, None);
    }

    /// A run's record is a speed, and its share is of the critical speed held
    /// on the record's day.
    #[test]
    fn a_run_record_carries_its_speed_as_a_share_of_critical_speed() {
        let ftp = ftp(None, None);
        let mut run = flat_pace();
        run.latest_pace = Some(4.0);
        let swim = flat_pace();
        let trends = StalePrTrends {
            ftp: &ftp,
            run_pace: &run,
            swim_pace: &swim,
        };
        let sports = vec!["Run".to_string()];
        let exclude = std::collections::HashSet::<(String, String)>::new();
        let offered = opportunities(
            &trends,
            &sports,
            &request(&exclude),
            |_| vec![with_record("park", "2026-03-01", Some("r1"))],
            |_, _| Some(3.6),
            |_, _, _| Some(6),
        );
        // The record's stored pace: the section's 1,080 m over its 300 s, 3.6 m/s, all
        // of the critical speed.
        let out = with_record_detail(offered, |_| effort(Some(150.0), 3.6), |_, _| Vec::new());

        assert_eq!(out[0].pr_speed, Some(3.6));
        assert_eq!(out[0].pr_speed_metric_text.as_deref(), Some("4:38"));
        assert_eq!(out[0].pr_speed_imperial_text.as_deref(), Some("7:27"));
        assert_eq!(out[0].pr_power, None, "a run states its speed");
        assert_eq!(out[0].pr_share_percent, Some(100.0));
    }

    /// Scenario: a climbed section's best is the record of five outings, a
    /// descent's best was set by one outing, and a third section's best is a
    /// tie. Fitness has risen past the gate for all three.
    ///
    /// Expected behaviour: only the record is offered, with the outings of its
    /// own direction as its count, and a record over fewer outings than the
    /// floor asks is not offered either.
    #[test]
    fn only_a_best_that_is_a_record_is_offered_and_counted_by_its_own_outings() {
        let ftp = ftp(Some(262), Some(250));
        let pace = flat_pace();
        let trends = StalePrTrends {
            ftp: &ftp,
            run_pace: &pace,
            swim_pace: &pace,
        };
        let sports = vec!["Ride".to_string()];
        let exclude = std::collections::HashSet::<(String, String)>::new();
        let sections = vec![
            ranked("climb", 90, 6),
            ranked("descent", 90, 6),
            ranked("tie", 90, 6),
            ranked("few", 90, 6),
        ];
        let judged = |id: &str, sport: &str, time: f64| {
            assert_eq!((sport, time), ("Ride", 300.0));
            match id {
                "climb" => Some(5),
                "few" => Some(1),
                _ => None,
            }
        };

        let out = opportunities(
            &trends,
            &sports,
            &request(&exclude),
            |_| sections.clone(),
            |_, _| Some(230.0),
            |id, sport, time| judged(id, sport, time),
        );

        assert_eq!(out.len(), 1, "{out:?}");
        assert_eq!(out[0].section_id, "climb");
        assert_eq!(out[0].traversal_count, 5);
    }

    fn offered_at(
        record_age_days: i64,
        latest_reading_age_days: i64,
        fitness_on_day: impl Fn(f64) -> Option<f64>,
    ) -> usize {
        let mut ftp = ftp(Some(250), Some(240));
        ftp.latest_date = Some(days_before_today(latest_reading_age_days));
        let pace = flat_pace();
        let trends = StalePrTrends {
            ftp: &ftp,
            run_pace: &pace,
            swim_pace: &pace,
        };
        let sports = vec!["Ride".to_string()];
        let exclude = std::collections::HashSet::<(String, String)>::new();
        let mut section = ranked("col", 90, 6);
        section.1 = Some(days_before_today(record_age_days));
        opportunities(
            &trends,
            &sports,
            &request(&exclude),
            |_| vec![section.clone()],
            |_, at| fitness_on_day(at),
            |_, _, _| Some(6),
        )
        .len()
    }

    /// Scenario: a record five years old at 200 W, with eFTP steady at 250 W
    /// for two years, is above the record's level and has been for ever.
    ///
    /// Expected behaviour: no offer. Fitness that settled above an old low is
    /// not news.
    #[test]
    fn fitness_that_settled_above_an_old_record_offers_nothing() {
        let held = |at: f64| {
            Some(if at < days_before_today(730) {
                200.0
            } else {
                250.0
            })
        };
        assert_eq!(offered_at(5 * 365, 1, held), 0);
    }

    /// Scenario: a record 300 days old at 240 W, with eFTP 238 W until 28 days
    /// ago, now at 250 W.
    ///
    /// Expected behaviour: offered. A record 370 days old is offered too, since
    /// a place visited once a year still counts.
    #[test]
    fn a_fresh_crossing_of_the_gain_is_offered() {
        let at_record = |record_age: i64| {
            move |at: f64| {
                if at == days_before_today(record_age) {
                    Some(240.0)
                } else if at <= days_before_today(28) {
                    Some(238.0)
                } else {
                    Some(250.0)
                }
            }
        };
        assert_eq!(offered_at(300, 1, at_record(300)), 1);
        assert_eq!(offered_at(370, 1, at_record(370)), 1);
    }

    /// Scenario: the same record, with 250 W already held 40 days ago.
    ///
    /// Expected behaviour: not offered, the crossing is older than the window.
    /// No reading old enough to show the crossing offers nothing either.
    #[test]
    fn a_crossing_older_than_the_window_or_unread_is_not_offered() {
        let earlier = |at: f64| {
            if at == days_before_today(300) {
                Some(240.0)
            } else {
                Some(250.0)
            }
        };
        assert_eq!(offered_at(300, 1, earlier), 0);

        let no_old_reading = |at: f64| {
            if at == days_before_today(300) {
                Some(240.0)
            } else if at <= days_before_today(28) {
                None
            } else {
                Some(250.0)
            }
        };
        assert_eq!(offered_at(300, 1, no_old_reading), 0);
    }

    /// A latest reading older than the window, and a record past the age limit,
    /// each offer nothing even when the gain is fresh.
    #[test]
    fn a_stale_reading_or_a_record_past_the_age_limit_offers_nothing() {
        let crossing = |record_age: i64| {
            move |at: f64| {
                if at == days_before_today(record_age) {
                    Some(240.0)
                } else if at <= days_before_today(28) {
                    Some(238.0)
                } else {
                    Some(250.0)
                }
            }
        };
        assert_eq!(offered_at(300, 60, crossing(300)), 0);
        assert_eq!(offered_at(761, 1, crossing(761)), 0);
        assert_eq!(offered_at(760, 1, crossing(760)), 1);
    }
}
