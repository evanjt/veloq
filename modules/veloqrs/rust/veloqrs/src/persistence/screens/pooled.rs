//! Screen reads that need no engine, only its database.
//!
//! These take a `Connection` rather than `&PersistentEngine`, which is what
//! lets the app run them on a pooled read-only connection while a write is in
//! flight. The cost of that, and the reason each one has to be moved
//! deliberately rather than swept: a pooled connection sees committed rows
//! only, never the engine's in-memory tier and never a write still inside its
//! transaction. So each function here reads the tables the memory tier is
//! loaded from, and the engine methods above are the same query on the write
//! connection.

mod route_history;
mod section_detail;
use crate::persistence::terrain_pose::stored as stored_pose;
use crate::persistence::{Origin, SourceKind, ride_parts::Part as RidePart};
pub use route_history::route_history;
pub(crate) use route_history::{route_history_count, route_recorded_since, route_retirement};
use rusqlite::Connection;
pub use section_detail::*;

mod calendar;
pub use calendar::*;

mod feed_bounds;
pub use feed_bounds::*;

pub(crate) mod map_frame;

mod fitness_tab;
pub use fitness_tab::*;

mod insights_tab;
pub use insights_tab::*;

mod map_tab;
pub use map_tab::*;

/// Everything the Best Efforts screen paints with over the last `days`
/// days to `now`, or over all time when `days` is 0.
///
/// The period is the screen's one parameter and every part of the screen
/// moves with it, so a toggle re-reads the whole of this and nothing it
/// did not need. Power and pace come from the curve bodies stored under
/// the period, and a sport whose body was never fetched says so, which is
/// the front end's cue to ask for it. Climbing comes from the rows the
/// climb writer keeps per activity.
pub fn best_efforts_data(
    conn: &Connection,
    days: i64,
    clock: crate::clock::Clock,
) -> rusqlite::Result<crate::FfiBestEffortsData> {
    let mut data = best_efforts_data_ending(conn, days, None, clock)?;
    // The seen-state is the row the sync judged and a visit moved: this read
    // takes it and works out nothing.
    let seen = crate::persistence::fitness::bests_seen::read_for_screens(conn);
    for sport in &mut data.sports {
        for effort in &mut sport.efforts {
            effort.is_new = seen.is_showing(
                &sport.sport,
                effort.checkpoint,
                days,
                effort.activity_id.as_deref(),
            );
        }
    }
    for family in &mut data.climbing {
        for best in &mut family.bests {
            best.is_new = seen.is_showing_climb(
                &family.sport,
                best.window_s,
                days,
                best.activity_id.as_deref(),
            );
        }
    }
    data.new_periods = seen
        .showing_periods()
        .into_iter()
        .map(|days| days as f64)
        .collect();
    Ok(data)
}

/// The power and pace sides of the Best Efforts screen over the `days` days to
/// `end`: one figure per checkpoint for each sport, read from its stored curve.
pub(crate) fn best_effort_sports(
    conn: &Connection,
    days: i64,
    end: Option<i64>,
    clock: crate::clock::Clock,
) -> rusqlite::Result<Vec<crate::FfiBestEffortsSport>> {
    use crate::persistence::curves::pooled::{pace_curve_ending, power_curve_ending};

    let mut sports = Vec::with_capacity(super::BEST_EFFORT_SPORTS.len());
    for sport in super::BEST_EFFORT_SPORTS {
        let (fetched, mut efforts) = if sport == "Ride" {
            let (fetched, curve) = power_curve_ending(conn, sport, days, end, clock)?;
            (fetched, super::power_bests(curve.as_ref()))
        } else {
            let (fetched, curve) = pace_curve_ending(conn, sport, days, false, end, clock)?;
            let checkpoints: &[(f64, crate::FfiBestEffortKind)] = if sport == "Run" {
                &super::RUN_CHECKPOINTS
            } else {
                &super::SWIM_CHECKPOINTS
            };
            (
                fetched,
                super::pace_bests(curve.as_ref(), sport, checkpoints),
            )
        };
        super::key_efforts_by_library(conn, &mut efforts)?;
        // A stored effort is proof enough, so a rider whose activity rows were pruned keeps the card.
        let held = efforts.iter().any(|e| e.value.is_some())
            || super::bests::library_holds(conn, sport, sport == "Ride")?;
        sports.push(crate::FfiBestEffortsSport {
            sport: sport.to_string(),
            held,
            fetched,
            efforts,
        });
    }
    Ok(sports)
}

/// [`best_efforts_data`] over the `days` days to `end`, in the wall-clock
/// seconds activity dates are kept in. An `end` before today is a period
/// no stored curve describes, so it is worked out from the per-ride
/// figures; `None`, or an `end` that falls today, is the period to now.
pub fn best_efforts_data_ending(
    conn: &Connection,
    days: i64,
    end: Option<i64>,
    clock: crate::clock::Clock,
) -> rusqlite::Result<crate::FfiBestEffortsData> {
    use crate::persistence::curves::pooled::closed_window_end;

    let sports = best_effort_sports(conn, days, end, clock)?;

    // Activity dates hold the wall clock, so the window edges are taken from it too.
    let until = closed_window_end(end, clock);
    let since = (days > 0).then(|| until.unwrap_or(clock.now_wall_seconds) - days * 86_400);
    let climbing = super::CLIMB_SPORTS
        .iter()
        .filter_map(
            |sport| match super::bests::library_holds(conn, sport, false) {
                Ok(true) => Some(super::climb_bests(conn, sport, since, until)),
                Ok(false) => None,
                Err(error) => Some(Err(error)),
            },
        )
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut data = crate::FfiBestEffortsData {
        sports,
        climbing,
        new_periods: Vec::new(),
    };
    super::name_best_activities(conn, &mut data)?;
    Ok(data)
}

/// Everything the map tab paints with.
///
/// The chips come from the read cache, which holds them until something
/// commits: they are a `DISTINCT` over every metrics row, asked on every
/// read of this screen, and they change only when a sync lands.
pub fn map_screen_data(
    conn: &Connection,
    filter: &crate::FfiMapFilter,
    layers: MapLayers,
) -> crate::FfiMapScreenData {
    let chips = crate::persistence::read_cache::sport_types(conn, || available_sport_types(conn));
    screen_data(conn, filter, layers, chips)
}

/// The section detail screen's performance bundle, read from SQLite alone.
///
/// Every part of it is arithmetic over one sport's performances, so the
/// engine method and this one share [`super::section_detail_from`] and
/// differ only in where the performances come from: the engine's LRU and
/// memory tier on one path, a pooled connection on the other. `curves`
/// says whether this read computes the lap curves or serves them only
/// once held.
pub fn section_detail_performance(
    conn: &Connection,
    section_id: &str,
    time_range_days: u32,
    sport_filter: Option<&str>,
    highlight_activity_id: Option<&str>,
    curves: crate::persistence::sections::lap_curves::pooled::CurveRead,
) -> crate::FfiSectionPerformanceData {
    section_detail_performance_to(
        conn,
        section_id,
        time_range_days,
        None,
        sport_filter,
        highlight_activity_id,
        curves,
    )
}

/// [`section_detail_performance`] over a range that ends at `range_end`
/// (epoch seconds on the activity dates' wall clock, inclusive) rather
/// than at now. `None` ends it now.
pub fn section_detail_performance_to(
    conn: &Connection,
    section_id: &str,
    time_range_days: u32,
    range_end: Option<i64>,
    sport_filter: Option<&str>,
    highlight_activity_id: Option<&str>,
    curves: crate::persistence::sections::lap_curves::pooled::CurveRead,
) -> crate::FfiSectionPerformanceData {
    use crate::persistence::fitness::performances::{laps, pooled};
    let sports = laps::sports(conn, section_id);
    let only_sport = match sports.as_slice() {
        [(sport, _)] => Some(sport.as_str()),
        _ => None,
    };
    let section_distance = laps::section_distance(conn, section_id);
    super::section_detail_from(
        &sports,
        section_distance,
        sport_filter,
        time_range_days,
        range_end,
        crate::FfiPerformanceSubject::Section,
        highlight_activity_id,
        crate::persistence::library::sources::wellness_source(conn)
            .map(|s| s.self_report)
            .unwrap_or(false),
        |oldest, newest| {
            crate::persistence::wellness::pooled::wellness_days_of_one_hrv_method(
                conn, oldest, newest,
            )
            .unwrap_or_default()
        },
        |sport| {
            crate::persistence::sections::lap_curves::pooled::cached_lap_curves(
                conn,
                section_id,
                sport.or(only_sport),
                curves,
            )
        },
        |sport, since, until| {
            // This section's name alone: the whole overlay grows with the catalogue.
            let names =
                crate::persistence::sections::named::pooled::overlay_names_for(conn, &[section_id]);
            section_efficiency_trend_of(conn, section_id, sport, &names, since, until)
        },
        || crate::persistence::sections::geometry::recorded_line(conn, section_id),
        |sport| pooled::untimed_section_passes(conn, section_id, sport),
        |sport, since, until| laps::untimed_traversals(conn, section_id, sport, since, until),
        |sport, rows| {
            // A section ridden in one sport reads the same rows with or without
            // the filter, so both ask for the one cached entry.
            let sport = sport.or(only_sport);
            match rows {
                laps::Rows::Included => {
                    pooled::cached_section_performances(conn, section_id, sport)
                }
                laps::Rows::Excluded => {
                    pooled::cached_excluded_section_performances(conn, section_id, sport)
                }
            }
        },
    )
}

/// Everything the home-screen widget snapshot is composed from.
///
/// The widget writer runs on every background transition and every settled
/// sync, so it used to take the engine write lock behind whatever the sync
/// was committing. Every read here is committed rows.
pub fn widget_snapshot_data(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
    sparkline_days: u32,
    max_gps_points: u32,
) -> crate::FfiWidgetSnapshotData {
    use crate::persistence::wellness::pooled as wellness;

    let today = crate::persistence::wellness::today_iso();
    let latest = crate::persistence::activities::pooled::latest_metrics(conn);

    let (latest_is_pr, latest_comparison, latest_gps) = match latest.as_ref() {
        Some(m) => {
            let ids = [m.activity_id.clone()];
            let highlights =
                crate::persistence::fitness::derivations::pooled::route_highlights(conn, &ids);
            let is_pr = holds_a_record(
                &highlights,
                &crate::persistence::indicators::pooled::activity_indicators(conn, &ids),
            );
            let comparison = latest_comparison(conn, m, highlights.first());
            let gps = crate::persistence::activities::pooled::gps_track(conn, &m.activity_id)
                .map(|points| super::stride_track(points, max_gps_points))
                .unwrap_or_default();
            (is_pr, comparison, gps)
        }
        None => (false, crate::WidgetLatestComparison::default(), Vec::new()),
    };

    crate::FfiWidgetSnapshotData {
        sparklines: wellness::sparklines_to(conn, sparkline_days, &today)
            .ok()
            .flatten(),
        summary: widget_summary_card(conn, current_start, current_end, prev_start, prev_end),
        latest: latest.map(crate::FfiActivityMetrics::from),
        latest_is_pr,
        latest_comparison,
        ramp_rate: wellness::latest_ramp_rate_to(conn, sparkline_days, &today),
        latest_gps,
        // The strength windows hang off the composer's clock, which reads them.
        ..Default::default()
    }
}

/// What the latest activity is measured against, from the same reads the
/// feed card and the route screen make: its place among the attempts at its
/// route, the sections it holds a record on, and, for an activity with no
/// route to be judged on, the load that sport usually carries.
fn latest_comparison(
    conn: &Connection,
    latest: &crate::ActivityMetrics,
    highlight: Option<&crate::FfiActivityRouteHighlight>,
) -> crate::WidgetLatestComparison {
    use crate::persistence::activities::pooled as activities;

    let route = highlight.and_then(|h| route_standing(conn, &latest.activity_id, h));
    let typical_load = if route.is_none() {
        activities::typical_training_load(
            conn,
            &latest.sport_type,
            &latest.activity_id,
            latest.date,
            TYPICAL_LOAD_DAYS,
        )
    } else {
        None
    };
    // The names overlay only renames a section, and a count needs none.
    let encounters = crate::persistence::fitness::derivations::pooled::activity_section_encounters(
        conn,
        &latest.activity_id,
        &std::collections::BTreeMap::new(),
    );
    crate::WidgetLatestComparison {
        route,
        section_pr_count: encounters.iter().filter(|e| e.is_pr).count() as u32,
        typical_load,
    }
}

/// The days before an activity the load it is judged against is taken from.
const TYPICAL_LOAD_DAYS: i64 = 28;

/// Where the activity stands among the attempts at the route `highlight`
/// names, read as the route screen reads it. None when there is no other
/// attempt to stand among.
fn route_standing(
    conn: &Connection,
    activity_id: &str,
    highlight: &crate::FfiActivityRouteHighlight,
) -> Option<crate::WidgetRouteStanding> {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::fitness::performances::{
        current_gap_seconds, is_comparable_attempt, route_performances,
    };
    use crate::persistence::routes::pooled as routes;

    let group = routes::group_by_id(conn, &highlight.route_id)?;
    let excluded = routes::excluded_route_activity_ids(conn, &highlight.route_id);
    let match_info = routes::match_info(conn, &highlight.route_id);
    let mut member_ids = group.activity_ids.clone();
    member_ids.push(activity_id.to_string());
    let metrics = activities::metrics_for_ids(conn, &member_ids);
    let outings = crate::persistence::ride_identity::outings_among(
        conn,
        member_ids.iter().map(String::as_str),
    );
    let result = route_performances(
        &group.activity_ids,
        Some(&match_info),
        &excluded,
        |id| metrics.get(id).cloned(),
        Some(activity_id),
        None,
        &outings,
    );
    if result.attempt_count < 2 {
        return None;
    }
    let direction = result
        .performances
        .iter()
        .find(|p| p.is_current)
        .map(|p| p.direction.as_str());
    Some(crate::WidgetRouteStanding {
        route_name: highlight.route_name.clone(),
        rank: result.current_rank,
        attempt_count: result.attempt_count,
        time_delta_seconds: current_gap_seconds(&result),
        prior_attempt_seconds: crate::persistence::fitness::performances::one_per_outing(
            &result.performances,
            &outings,
            Some(activity_id),
        )
        .iter()
        .filter(|p| !p.is_current && is_comparable_attempt(p, direction))
        .map(|p| p.moving_time)
        .collect(),
    })
}

/// Whether the activity holds a record, by either of the two things that
/// say so: the route highlight computed from its group, or an indicator a
/// detection run recorded against it.
pub(super) fn holds_a_record(
    route_highlights: &[crate::FfiActivityRouteHighlight],
    indicators: &[crate::FfiActivityIndicator],
) -> bool {
    route_highlights.iter().any(|r| r.is_pr)
        || indicators.iter().any(|i| i.indicator_type == "section_pr")
}

/// Everything the route detail screen paints with that one sport and one
/// range do not change: the route, its line and headline, exclusions and
/// signatures. Attempt times come from [`route_detail_performance`].
///
/// The route is the last saved grouping rather than one the engine would
/// regroup on the way past: a pooled reader sees committed rows, and
/// `route_groups` holds the previous grouping until something on the write
/// lock asks for a regroup. That deferred-regroup staleness is accepted and
/// announced to the athlete elsewhere, so this read inherits it rather than
/// fixing it.
pub fn route_detail_data(conn: &Connection, group_id: &str) -> crate::FfiRouteDetailData {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::routes::pooled as routes;

    let group = routes::group_by_id(conn, group_id);
    let activity_ids: Vec<String> = group
        .as_ref()
        .map(|g| g.activity_ids.clone())
        .unwrap_or_default();
    let excluded = routes::excluded_route_activity_ids(conn, group_id);
    let excluded_metrics = activities::metrics_for_ids(conn, &excluded);
    let excluded_attempts = excluded
        .iter()
        .map(|id| {
            let metrics = excluded_metrics.get(id);
            crate::FfiExcludedAttempt {
                activity_id: id.clone(),
                name: metrics.map(|m| m.name.clone()).unwrap_or_default(),
                date: metrics.map_or(0.0, |m| m.date as f64),
                moving_time: metrics.map_or(0, |m| m.moving_time),
            }
        })
        .collect();

    let representative = group
        .as_ref()
        .and_then(|g| activities::metrics_of(conn, &g.representative_id));
    let (distance_meters, elevation_gain_meters) =
        representative.map_or((0.0, 0.0), |m| (m.distance, m.elevation_gain));

    crate::FfiRouteDetailData {
        activity_count: activity_count(conn),
        distance_meters,
        elevation_gain_meters,
        encoded_representative: routes::representative_route(conn, group_id)
            .map(|points| crate::persistence::codec::encode_polyline(points.as_slice()))
            .unwrap_or_default(),
        excluded_attempts,
        map_signatures: activities::map_signatures_for_ids(conn, &activity_ids),
        missing_time_stream_ids: activities::time_streams_owed_upstream(conn, &activity_ids),
        group: group.map(|g| routes::ffi_group(conn, g)),
        blocks: crate::persistence::screen_layout::read(
            conn,
            crate::persistence::screen_layout::Screen::Route,
        ),
        imagery_sharp: activities::imagery_sharp_over(conn, &activity_ids),
        history_count: route_history_count(conn, group_id),
        recorded_since: route_recorded_since(conn, group_id),
        retirement: route_retirement(conn, group_id),
    }
}

/// The route detail screen's performance bundle, in the section
/// performance read's shape.
///
/// Each attempt enters [`super::section_detail_from`] as one lap over the
/// whole activity, so the calendar, the chart, the ranged bests, the trend,
/// the histogram, the correlations and the sport counts are the section's
/// arithmetic. What the route judges for itself travels on the attempt:
/// the distance band [`route_performances`] decides and the match. The lap
/// curves run along the route's representative line, and `curves` says
/// whether this read computes them or serves them only once held.
///
/// [`route_performances`]: crate::persistence::fitness::performances::route_performances
pub fn route_detail_performance(
    conn: &Connection,
    group_id: &str,
    time_range_days: u32,
    sport_filter: Option<&str>,
    highlight_activity_id: Option<&str>,
    curves: crate::persistence::sections::lap_curves::pooled::CurveRead,
) -> crate::FfiSectionPerformanceData {
    route_detail_performance_to(
        conn,
        group_id,
        time_range_days,
        None,
        sport_filter,
        highlight_activity_id,
        curves,
    )
}

/// [`route_detail_performance`] over a range that ends at `range_end`
/// (epoch seconds on the activity dates' wall clock, inclusive) rather
/// than at now. `None` ends it now.
pub fn route_detail_performance_to(
    conn: &Connection,
    group_id: &str,
    time_range_days: u32,
    range_end: Option<i64>,
    sport_filter: Option<&str>,
    highlight_activity_id: Option<&str>,
    curves: crate::persistence::sections::lap_curves::pooled::CurveRead,
) -> crate::FfiSectionPerformanceData {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::fitness::derivations::{Effort, efficiency_trend};
    use crate::persistence::fitness::performances::{
        excluded_route_performances, is_comparable_attempt, laps, one_per_outing, route_attempts,
        route_performances,
    };
    use crate::persistence::routes::pooled as routes;

    let group = routes::group_by_id(conn, group_id);
    let activity_ids: Vec<String> = group
        .as_ref()
        .map(|g| g.activity_ids.clone())
        .unwrap_or_default();
    let excluded = routes::excluded_route_activity_ids(conn, group_id);
    let match_info = routes::match_info(conn, group_id);
    // Read once: every sport's included and excluded attempts are taken
    // from the same members.
    let metrics = activities::metrics_for_ids(conn, &activity_ids);
    let metrics_of = |id: &str| metrics.get(id).cloned();
    let copies = crate::persistence::ride_identity::outings_among(
        conn,
        activity_ids.iter().map(String::as_str),
    );
    let route_distance = group
        .as_ref()
        .and_then(|g| activities::metrics_of(conn, &g.representative_id))
        .map_or(0.0, |m| m.distance);

    // Every sport that has taken the route and its attempts that count,
    // most first, ties by name. A sport with every attempt excluded is
    // listed at none, so its attempts can still be restored under it.
    let mut sports: Vec<(String, u32)> = Vec::new();
    for id in &activity_ids {
        let Some(m) = metrics.get(id.as_str()) else {
            continue;
        };
        let counts = u32::from(!excluded.contains(id));
        match sports.iter_mut().find(|(sport, _)| *sport == m.sport_type) {
            Some((_, outings)) => *outings += counts,
            None => sports.push((m.sport_type.clone(), counts)),
        }
    }
    sports.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    // A sport's included or excluded attempts, each one lap over the whole
    // activity.
    let attempts_of = |sport: Option<&str>, rows: laps::Rows| {
        let attempts = match rows {
            laps::Rows::Included => route_performances(
                &activity_ids,
                Some(&match_info),
                &excluded,
                metrics_of,
                None,
                sport,
                &copies,
            ),
            laps::Rows::Excluded => excluded_route_performances(
                &activity_ids,
                &match_info,
                &excluded,
                metrics_of,
                sport,
            ),
        };
        route_attempts(&attempts, route_distance, rows, &copies)
    };

    super::section_detail_from(
        &sports,
        None,
        sport_filter,
        time_range_days,
        range_end,
        crate::FfiPerformanceSubject::Route,
        highlight_activity_id,
        crate::persistence::library::sources::wellness_source(conn)
            .map(|s| s.self_report)
            .unwrap_or(false),
        |oldest, newest| {
            crate::persistence::wellness::pooled::wellness_days_of_one_hrv_method(
                conn, oldest, newest,
            )
            .unwrap_or_default()
        },
        |sport| {
            crate::persistence::sections::lap_curves::pooled::cached_route_lap_curves(
                conn,
                group_id,
                sport,
                curves,
                || attempts_of(sport, laps::Rows::Included),
            )
        },
        |sport, since, until| {
            let attempts = route_performances(
                &activity_ids,
                Some(&match_info),
                &excluded,
                metrics_of,
                None,
                Some(sport),
                &copies,
            );
            // Counted attempts with a heart rate, in the latest one's
            // direction: the way back is a different climb, as the
            // section trend and the ranking read it.
            // One effort per outing: a copy is the same ride again.
            let one_each = one_per_outing(&attempts.performances, &copies, None);
            let weighed: Vec<_> = one_each
                .iter()
                .filter(|p| is_comparable_attempt(p, None))
                .filter_map(|p| Some((p, p.avg_hr.filter(|hr| *hr > 0)?)))
                .collect();
            let latest_direction = weighed
                .iter()
                .max_by_key(|(p, _)| p.date)
                .map(|(p, _)| p.direction.as_str());
            let efforts: Vec<Effort> = weighed
                .iter()
                .filter(|(p, _)| is_comparable_attempt(p, latest_direction))
                .filter(|(p, _)| (since..=until).contains(&p.date.0))
                .map(|(p, hr)| Effort {
                    time_secs: f64::from(p.moving_time),
                    avg_hr: f64::from(*hr),
                    distance_meters: p.distance,
                    date: p.date.0,
                    avg_power: p.avg_power.filter(|w| *w > 0).map(f64::from),
                })
                .collect();
            let name = group
                .as_ref()
                .and_then(|g| g.custom_name.as_deref())
                .unwrap_or("Route");
            efficiency_trend(group_id, sport, name, &efforts)
        },
        || {
            let representative = &group.as_ref()?.representative_id;
            activities::recorded_track(conn, representative)
        },
        |_| Vec::new(),
        |_, _, _| 0,
        |sport, rows| std::sync::Arc::new(attempts_of(sport, rows)),
    )
}

/// Everything the activity detail screen paints with.
///
/// The engine path answers the counts and the sport from the memory tier and
/// the group from the lazily regrouped list; this one has committed rows
/// only, so it inherits the same deferred-regroup staleness the route detail
/// read above records.
pub fn activity_detail_data(
    conn: &Connection,
    activity_id: &str,
    min_route_activities: u32,
) -> crate::FfiActivityDetailData {
    let key_held = crate::net::garmin_key::GARMIN_KEY.client().is_some();
    activity_detail_data_with_key(conn, activity_id, min_route_activities, key_held)
}

/// [`activity_detail_data`] with the Garmin key's presence given, which the
/// activity's stub verdict reads.
/// A change names the activity, else it is unchanged once detection has
/// processed any copy of it, and pending before that.
fn change_state_of(
    conn: &Connection,
    activity_id: &str,
    changes: &[crate::persistence::sections::history::ActivityLedgerChange],
) -> crate::FfiActivityChangeState {
    use crate::FfiActivityChangeState as State;
    if !changes.is_empty() {
        return State::Changed;
    }
    let keys = crate::persistence::ride_sources::keys_of_ride(conn, activity_id)
        .unwrap_or_else(|_| vec![activity_id.to_string()]);
    let processed = keys.iter().any(|key| {
        conn.query_row(
            "SELECT 1 FROM processed_activities WHERE activity_id = ?1",
            [key],
            |_| Ok(()),
        )
        .is_ok()
    });
    if processed {
        State::Unchanged
    } else {
        State::Pending
    }
}

pub(crate) fn activity_detail_data_with_key(
    conn: &Connection,
    activity_id: &str,
    min_route_activities: u32,
    key_held: bool,
) -> crate::FfiActivityDetailData {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::fitness::derivations::pooled as derivations;
    use crate::persistence::indicators::pooled as indicators;
    use crate::persistence::routes::pooled as routes;
    use crate::persistence::sections::named::pooled as named;
    use crate::persistence::sections::queries::pooled as sections;

    let names = named::overlay_names(conn);

    let route_groups: Vec<crate::FfiRouteGroup> = routes::group_holding(conn, activity_id)
        .filter(|g| g.activity_ids.len() as u32 >= min_route_activities)
        .map(|g| routes::ffi_group(conn, g))
        .into_iter()
        .collect();
    let representative_signature = route_groups
        .first()
        .and_then(|g| {
            routes::representative_polylines(conn, &[g.representative_id.as_str()])
                .remove(&g.representative_id)
        })
        .unwrap_or_default();

    let matched = sections::sections_for_activity(conn, activity_id, &names);
    // The same dedup the engine path does: a custom section this activity
    // traverses is already in `matched_sections`.
    let matched_ids: std::collections::HashSet<&str> =
        matched.iter().map(|s| s.id.as_str()).collect();
    let custom: Vec<_> = sections::custom_sections_naming_activity(conn, activity_id, &names)
        .into_iter()
        .filter(|s| !matched_ids.contains(s.id.as_str()))
        .collect();

    let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
    let mut targets: Vec<(String, Vec<crate::GpsPoint>)> = Vec::new();
    for section in matched.iter().chain(custom.iter()) {
        if seen.insert(section.id.as_str()) {
            targets.push((section.id.clone(), section.polyline.clone()));
        }
    }

    let track = activities::gps_track(conn, activity_id).unwrap_or_default();
    let section_traces = super::section_traces(&track, &targets);

    let encounters = derivations::activity_section_encounters(conn, activity_id, &names);
    let pr_section_ids: Vec<String> = targets
        .iter()
        .filter(|(section_id, _)| {
            encounters
                .iter()
                .any(|r| r.section_id == *section_id && r.is_pr)
        })
        .map(|(section_id, _)| section_id.clone())
        .collect();

    let preview = super::activity_preview(&encounters, &pr_section_ids);

    let memberships: Vec<crate::FfiActivityMembership> =
        routes::activity_route_memberships(conn, activity_id)
            .into_iter()
            .chain(sections::activity_section_memberships(
                conn,
                activity_id,
                &names,
            ))
            .collect();

    let ids = [activity_id.to_string()];
    let activity_indicators = indicators::activity_indicators(conn, &ids);
    let section_card_count = crate::persistence::indicators::encounter_card_count(&encounters);
    let (max_hr, max_hr_source) = super::activity_max_hr(conn, activity_id);
    let hr_zones = super::activity_hr_zones_from(conn, activity_id);
    let body = activities::activity_body(conn, activity_id).ok().flatten();
    let provenance = crate::persistence::ride_sources::label_of(
        &crate::persistence::ride_sources::holders_of(conn, activity_id).unwrap_or_default(),
    );
    let provenance_writer = provenance
        .is_health_store()
        .then(|| crate::persistence::health_session::writing_app_of(conn, activity_id))
        .flatten();
    let power_zones = super::activity_power_zones(body.as_deref()).unwrap_or_default();
    let lost =
        crate::persistence::part_repairs::unreadable_parts(conn, activity_id).unwrap_or_default();
    let parts = crate::persistence::ride_parts::origins_of(conn, activity_id).unwrap_or_default();
    let part = |wanted| {
        parts
            .iter()
            .find(|stamped| stamped.part == wanted)
            .map(|stamped| stamped.origin)
    };
    let (figures_origin, _) = split_origin(part(RidePart::Figures));
    let (zones_origin, _) = split_origin(part(RidePart::Zones));
    let (series_origin, series_computed_here) = split_origin(part(RidePart::Series));
    let server_figures = part(RidePart::ServerFigures).is_some();
    let original = crate::persistence::originals::KeptOriginal::of(conn, activity_id);
    let export_sources =
        crate::persistence::export::activity_export_sources_with(conn, activity_id, &original);
    let ledger_changes =
        crate::persistence::sections::history::pooled::ledger_changes_naming_activity(
            conn,
            activity_id,
            &names,
        );
    crate::FfiActivityDetailData {
        exercise_groups: crate::persistence::strength::pooled::exercise_sets(conn, activity_id)
            .map(|sets| {
                crate::strength::aggregate::summarise_session(
                    crate::objects::strength::sets_to_ffi(activity_id, &sets),
                )
                .groups
            })
            .unwrap_or_default(),
        strength_record: crate::notifications::strength_record_sentence_pooled(conn, activity_id),
        lift_pairing: crate::persistence::lift_pairing::lift_pairing_of(conn, activity_id)
            .unwrap_or_else(|e| {
                log::warn!("veloqrs: [lifts] the pairing of {activity_id} was not read: {e}");
                None
            }),
        watch_question: crate::persistence::lift_pairing::ffi_watch_question_of(conn, activity_id)
            .unwrap_or_else(|e| {
                log::warn!(
                    "veloqrs: [lifts] the watch question of {activity_id} was not read: {e}"
                );
                None
            }),
        fitness_impact: activities::metrics_of(conn, activity_id).and_then(|metrics| {
            // The date is local wall-clock in epoch seconds.
            let days = chrono::DateTime::from_timestamp(metrics.date, 0)
                .map_or(super::DEFAULT_FITNESS_DAYS, |start| {
                    super::stored_fitness_days_on(conn, start.date_naive())
                });
            super::activity_load_impact(metrics.training_load, &metrics.sport_type, days)
        }),
        // Each card takes the step in its own unit, so the step passes whole.
        fitness_step: derivations::activity_fitness_step(conn, activity_id),
        notification_claim: crate::push::claims::delivered_claim(conn, activity_id)
            .ok()
            .flatten()
            .map(Into::into),
        activity_count: activity_count(conn),
        // The catalogue row and the track are written in one batch and the
        // track cascades from the row, so holding one is holding the other.
        has_gps_track: activities::has_activity(conn, activity_id).unwrap_or(false),
        has_samples: export_sources.has_samples,
        track_without_times: export_sources.track_without_times,
        fit_source: export_sources.fit_source,
        fit_kept_from: export_sources.fit_kept_from,
        section_count: sections::section_count(conn),
        route_groups,
        representative_signature,
        matched_sections: matched
            .into_iter()
            .map(crate::persistence::PersistentEngine::matched_section)
            .collect(),
        custom_sections: custom.into_iter().map(crate::FfiSection::from).collect(),
        encounters,
        memberships,
        section_card_count,
        highlights: crate::FfiActivityHighlightsBundle {
            section_counts: crate::persistence::indicators::section_counts_of(
                &ids,
                &activity_indicators,
                &crate::persistence::indicators::pooled::activity_starts(conn, &ids),
                crate::clock::Clock::now().now_wall_seconds as i64,
            ),
            indicators: activity_indicators,
            route_highlights: derivations::route_highlights(conn, &ids),
            new_ground: crate::persistence::new_ground::pooled::new_ground_of(conn, &ids),
            strength_cards: crate::objects::strength::strength_cards(conn, &ids),
        },
        section_traces,
        pr_section_ids,
        preview,
        max_hr,
        max_hr_source,
        hr_zone_seconds: hr_zones.iter().map(|band| band.seconds).sum(),
        hr_zones,
        summary: {
            let metrics = activities::metrics_of(conn, activity_id);
            super::activity_summary(
                body.as_deref(),
                &activities::activity_sport(conn, activity_id).unwrap_or_default(),
                metrics.as_ref().map_or(0.0, |m| m.distance),
                metrics.as_ref().map_or(0, |m| m.moving_time),
            )
        },
        power_zone_seconds: power_zones.iter().map(|band| band.seconds).sum(),
        power_zones,
        change_state: change_state_of(conn, activity_id, &ledger_changes),
        changed_section_count: ledger_changes
            .iter()
            .map(|change| change.section_id.as_str())
            .collect::<std::collections::HashSet<_>>()
            .len() as u32,
        ledger_changes,
        route_changes: route_history::route_changes_naming_activity(conn, activity_id),
        best_efforts: crate::persistence::fitness::bests_seen::activity_bests(conn, activity_id)
            .unwrap_or_else(|e| {
                log::warn!("veloqrs: [bests] the best efforts of {activity_id} were not read: {e}");
                Vec::new()
            }),
        intervals_id: crate::persistence::activities::intervals_web_id(
            activity_id,
            activities::stored_intervals_id(conn, activity_id).as_deref(),
        ),
        pool_swim: crate::persistence::strength::pooled::pool_swim(conn, activity_id)
            .unwrap_or_default(),
        sync_failure: crate::persistence::activity_sync_failures::of(conn, activity_id)
            .unwrap_or_default(),
        held_back: crate::persistence::activity_held_back::of(conn, activity_id)
            .unwrap_or_default(),
        stub: body
            .as_deref()
            .map_or(crate::net::garmin_swap::FfiStubVerdict::NotStub, |raw| {
                crate::persistence::activity::stub_of(conn, activity_id, raw, key_held)
            }),
        lost_track: lost.contains(&crate::persistence::part_repairs::Part::Track),
        original_unreadable: original.unreadable(),
        lost_series: lost
            .iter()
            .filter_map(|part| match part {
                crate::persistence::part_repairs::Part::Series(kind) => Some(kind.clone()),
                crate::persistence::part_repairs::Part::Track
                | crate::persistence::part_repairs::Part::Body
                | crate::persistence::part_repairs::Part::Original => None,
            })
            .collect(),
        provenance,
        provenance_writer,
        heatmap_hidden: crate::persistence::tiles::is_heatmap_hidden(conn, activity_id),
        replaced_climb: crate::persistence::recorded_climbs::replaced(conn, activity_id)
            .unwrap_or_else(|e| {
                log::warn!("veloqrs: [climbs] the climb of {activity_id} was not read: {e}");
                None
            }),
        edits: crate::persistence::activity_edits::of_with_changes(conn, activity_id)
            .unwrap_or_default(),
        labels: crate::persistence::activity_labels::of(conn, activity_id).unwrap_or_default(),
        plan_steps: crate::persistence::plan_step_logs::rows_of(conn, activity_id),
        plan_entry: crate::persistence::week_plan::activity_plan_entry(conn, activity_id)
            .unwrap_or_else(|e| {
                log::warn!("veloqrs: [plan] the entry of {activity_id} was not read: {e}");
                None
            }),
        plan_stay: crate::persistence::week_plan::activity_plan_stay(conn, activity_id),
        imagery_sharp: activities::imagery_sharp(conn, activity_id),
        terrain_pose: stored_pose(
            conn,
            activity_id,
            crate::persistence::terrain_pose::WindowClass::Sheet,
        ),
        terrain_pose_panel: stored_pose(
            conn,
            activity_id,
            crate::persistence::terrain_pose::WindowClass::Panel,
        ),
        blocks: crate::persistence::screen_layout::read(
            conn,
            crate::persistence::screen_layout::Screen::Activity,
        ),
        figures_origin,
        zones_origin,
        series_origin,
        series_computed_here,
        weather: activity_weather(conn, activity_id, series_origin),
        server_figures,
        supplied_parts: crate::persistence::ride_parts::supplied_by(conn, activity_id)
            .unwrap_or_default()
            .into_iter()
            .map(|(part, source)| crate::FfiSuppliedPart {
                part: part.as_str().to_string(),
                source,
            })
            .collect(),
        filled_series: crate::persistence::ride_supply::filled_series(conn, activity_id)
            .unwrap_or_default()
            .into_iter()
            .map(|(kind, source, lag_secs)| crate::FfiFilledSeries {
                kind,
                source,
                lag_secs: lag_secs as f64,
            })
            .collect(),
        places_summary: super::places::places_summary(conn, activity_id),
    }
}

/// The bounds of the activity's stored weather series, or `None` when it holds
/// none. At most five rows are decoded. The source is the origin stamped on
/// the series part: a row names none of its own, and an origin with no
/// weather source of its own is no weather.
fn activity_weather(
    conn: &Connection,
    activity_id: &str,
    series_origin: Option<SourceKind>,
) -> Option<crate::FfiActivityWeather> {
    use crate::persistence::streams::pooled::activity_series;
    let source = match series_origin {
        Some(SourceKind::Intervals) => crate::FfiWeatherSource::IntervalsIcu,
        _ => return None,
    };
    let read = |kind: &str| -> Vec<f64> {
        activity_series(conn, activity_id, kind)
            .unwrap_or_default()
            .into_iter()
            .flatten()
            .filter(|v| v.is_finite())
            .collect()
    };
    let bounds = |values: &[f64]| -> (Option<f64>, Option<f64>) {
        (
            values.iter().copied().reduce(f64::min),
            values.iter().copied().reduce(f64::max),
        )
    };
    let temp = read("weather_temp");
    let feels = read("feels_like");
    let wind = read("wind_speed");
    let gust = read("wind_gust");
    let deg = read("wind_deg");
    if [&temp, &feels, &wind, &gust, &deg]
        .iter()
        .all(|v| v.is_empty())
    {
        return None;
    }
    let (temp_min, temp_max) = bounds(&temp);
    let (feels_like_min, feels_like_max) = bounds(&feels);
    let (wind_min, wind_max) = bounds(&wind);
    let (_, gust_max) = bounds(&gust);
    let wind_from = (wind_max.is_some_and(|w| w > 0.0))
        .then(|| mean_bearing(&deg))
        .flatten();
    Some(crate::FfiActivityWeather {
        temp_min,
        temp_max,
        feels_like_min,
        feels_like_max,
        wind_min,
        wind_max,
        gust_max,
        wind_from,
        source,
    })
}

/// The vector mean of bearings in degrees, in [0, 360), `None` for none or
/// for bearings that cancel exactly.
fn mean_bearing(degrees: &[f64]) -> Option<f64> {
    let (sin, cos) = degrees.iter().fold((0.0_f64, 0.0_f64), |(s, c), d| {
        let r = d.to_radians();
        (s + r.sin(), c + r.cos())
    });
    if degrees.is_empty() || sin.hypot(cos) < 1e-9 {
        return None;
    }
    let mean = sin.atan2(cos).to_degrees().rem_euclid(360.0);
    // A mean a hair under 360 rounds up to the full circle.
    Some(if mean >= 360.0 { 0.0 } else { mean })
}

/// An origin as the source that gave a part, or that Veloq computed it.
fn split_origin(origin: Option<Origin>) -> (Option<SourceKind>, bool) {
    match origin {
        Some(Origin::Source(kind)) => (Some(kind), false),
        Some(Origin::Veloq) => (None, true),
        None => (None, false),
    }
}

/// The old-versus-new sections map, cached under the read stamp so a
/// selection change on the map reads nothing. It covers the whole
/// catalogue and every retired section.
pub fn retired_map_data(conn: &Connection) -> std::sync::Arc<crate::FfiRetiredMapData> {
    crate::persistence::read_cache::retired_map(conn, || {
        crate::persistence::sections::retired_map::retired_map_data(conn)
    })
}

/// The feed's first paint: the summary card and the preview tracks.
///
/// Both halves are committed rows, so a sync page mid-transaction delays
/// neither. What a card drawn here cannot show is the activity that sync
/// is still writing, which is the same thing it could not show a moment
/// earlier.
pub fn startup_data(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
    preview_activity_ids: &[String],
    remote_search: bool,
) -> crate::FfiStartupData {
    startup_data_refilling(
        conn,
        current_start,
        current_end,
        prev_start,
        prev_end,
        preview_activity_ids,
        remote_search,
    )
    .0
}

/// [`startup_data`] and the signatures rebuilt to draw its preview lines,
/// for the caller to write back with `persist_refilled_signatures`.
/// `remote_search` is the held source's answer to whether it searches, which
/// the caller reads from the sync service, not from the library.
pub fn startup_data_refilling(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
    preview_activity_ids: &[String],
    remote_search: bool,
) -> (crate::FfiStartupData, Vec<tracematch::RouteSignature>) {
    let mut refilled = Vec::new();
    let mut preview_tracks = Vec::with_capacity(preview_activity_ids.len());
    for id in preview_activity_ids {
        let (track, rebuilt) = preview_track_refilling(conn, id);
        preview_tracks.extend(track);
        refilled.extend(rebuilt);
    }
    let data = crate::FfiStartupData {
        summary_card: summary_card(conn, current_start, current_end, prev_start, prev_end),
        preview_tracks,
        sparklines: feed_sparklines(conn, &crate::persistence::wellness::today_iso()),
        remote_search,
        feed_card_blocks: crate::persistence::screen_layout::read(
            conn,
            crate::persistence::screen_layout::Screen::FeedCard,
        ),
        new_best_efforts_days: crate::persistence::fitness::bests_seen::read_for_screens(conn)
            .fresh_period_days()
            .map(|days| days as u32),
    };
    (data, refilled)
}

/// The feed card's plots ending on `today`, over the period the card stored.
/// A library shorter than the period gives the days it has.
pub(crate) fn feed_sparklines(
    conn: &Connection,
    today: &str,
) -> Option<crate::FfiWellnessSparklines> {
    use crate::persistence::summary_card_choice::{period_days, read};
    let days = period_days(&read(conn).period);
    crate::persistence::wellness::pooled::sparklines_to(conn, days, today)
        .ok()
        .flatten()
}

/// The week against the week before it, plus the three trends beside them.
pub fn summary_card(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
) -> crate::FfiSummaryCardData {
    use crate::persistence::fitness::derivations::pooled as fitness;
    let current_week = fitness::period_stats(conn, current_start, current_end);
    let prev_week = fitness::period_stats(conn, prev_start, prev_end);
    let whole = weeks_are_whole(conn, current_start, current_end, prev_start, prev_end);
    let (week_hours_trend, week_count_trend) = super::week_trends(&current_week, &prev_week, whole);
    crate::FfiSummaryCardData {
        wellness: crate::persistence::wellness::pooled::summary(conn),
        current_week,
        prev_week,
        week_hours_trend,
        week_count_trend,
        ftp_trend: fitness::ftp_trend_to(conn, &crate::persistence::wellness::today_iso()),
        run_pace_trend: fitness::pace_trend(conn, "Run"),
        swim_pace_trend: fitness::pace_trend(conn, "Swim"),
    }
}

/// Whether the device holds both weeks in full, so a move between them is
/// the account's and not a gap in what was downloaded.
fn weeks_are_whole(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
) -> bool {
    use crate::persistence::activities::pooled::period_is_covered;
    period_is_covered(conn, current_start, current_end)
        && period_is_covered(conn, prev_start, prev_end)
}

fn widget_summary_card(
    conn: &Connection,
    current_start: i64,
    current_end: i64,
    prev_start: i64,
    prev_end: i64,
) -> crate::WidgetSummaryCardData {
    use crate::persistence::fitness::derivations::pooled as fitness;
    let current_week = fitness::period_stats(conn, current_start, current_end);
    let prev_week = fitness::period_stats(conn, prev_start, prev_end);
    let whole = weeks_are_whole(conn, current_start, current_end, prev_start, prev_end);
    let (week_hours_trend, week_count_trend) = super::week_trends(&current_week, &prev_week, whole);
    crate::WidgetSummaryCardData {
        wellness: crate::persistence::wellness::pooled::widget_summary(conn),
        current_week,
        prev_week,
        week_hours_trend,
        week_count_trend,
        ftp_trend: fitness::ftp_trend_to(conn, &crate::persistence::wellness::today_iso()),
        run_pace_trend: fitness::pace_trend(conn, "Run"),
        swim_pace_trend: fitness::pace_trend(conn, "Swim"),
    }
}

/// One card's preview line, from the signature the read cache holds.
///
/// `None` for an activity with no signature or an empty one: there is
/// nothing to draw.
pub fn preview_track(conn: &Connection, activity_id: &str) -> Option<crate::FfiPreviewTrack> {
    preview_track_refilling(conn, activity_id).0
}

/// [`preview_track`] and, when the stored signature carries no elevation
/// over a track that does, the signature rebuilt from that track, which
/// the line is drawn from. The caller writes it back with
/// `persist_refilled_signatures`.
pub fn preview_track_refilling(
    conn: &Connection,
    activity_id: &str,
) -> (
    Option<crate::FfiPreviewTrack>,
    Option<tracematch::RouteSignature>,
) {
    let Some(stored) = crate::persistence::read_cache::signature(conn, activity_id, || {
        crate::persistence::activities::pooled::signature(conn, activity_id)
    }) else {
        return (None, None);
    };
    if stored.points.is_empty() {
        return (None, None);
    }
    let rebuilt = crate::persistence::activities::pooled::signature_with_track_elevation(
        conn,
        activity_id,
        &stored,
    );
    let points = rebuilt.as_ref().map_or(&stored.points, |r| &r.points);
    let track = crate::FfiPreviewTrack {
        activity_id: activity_id.to_string(),
        encoded_coords: crate::persistence::codec::encode_polyline(points),
    };
    (Some(track), rebuilt)
}
