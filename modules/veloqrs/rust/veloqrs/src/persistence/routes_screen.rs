//! The routes screen list read: a page of groups and a page of sections in the
//! order, search and filters asked for, with totals and counters.

use super::*;

/// The committed catalogue for the routes screen. A deferred regroup is
/// announced through the engine's reader-visible dirty flag.
pub(crate) fn pooled_routes_screen_data(
    conn: &Connection,
    query: crate::FfiRoutesScreenQuery,
) -> crate::FfiRoutesScreenData {
    routes_screen_data(conn, query, groups_dirty_for_readers())
}

/// A page of groups and a page of sections in the order, search and filters
/// asked for, with totals and counters over the whole catalogue. A list in an
/// order a stored column answers is paged in SQL; any other is walked.
pub(super) fn routes_screen_data(
    conn: &Connection,
    query: crate::FfiRoutesScreenQuery,
    groups_dirty: bool,
) -> crate::FfiRoutesScreenData {
    let (oldest_date, newest_date): (Option<i64>, Option<i64>) = conn
        .query_row(
            "SELECT MIN(date), MAX(date) FROM activity_metrics",
            [],
            |row| Ok((row.get(0).ok(), row.get(1).ok())),
        )
        .unwrap_or((None, None));
    let group_page = pooled_route_group_page(conn, &query);
    let now_wall = sections::ranking::wall_now();
    let section_page = pooled_route_section_page(conn, &query, now_wall);
    let activity_count = activities::pooled::activity_count(conn).unwrap_or(0);
    let (section_length_min_m, section_length_max_m) = section_length_bounds(conn);
    // The filters are drawn over the head read's ranges, and the screen keeps
    // them while it pages, so a later page does not work them out again.
    let route_bounds = if query.group_offset == 0 && query.section_offset == 0 {
        read_cache::route_bounds(conn, query.min_group_activity_count, || {
            route_catalogue_bounds(conn, query.min_group_activity_count)
        })
    } else {
        RouteBounds::default()
    };
    let (group_empty_reason, section_empty_reason) =
        catalogue_empty_reasons(conn, query.min_group_activity_count);
    // The retired screen's two figures, counted without building the list.
    let (ledger_retired_count, archived_retired_count) =
        sections::history::pooled::retired_counts(conn);
    crate::FfiRoutesScreenData {
        activity_count,
        group_count: group_page.total_count,
        section_count: section_page.total_count,
        oldest_date: oldest_date.map(|date| date as f64),
        newest_date: newest_date.map(|date| date as f64),
        groups: group_page.groups,
        sections: section_page.sections,
        has_more_groups: group_page.has_more,
        has_more_sections: section_page.has_more,
        groups_dirty,
        groups_hold: empty_reason::regroup_hold(conn, groups_dirty),
        filtered_group_count: group_page.filtered_count,
        filtered_section_count: section_page.filtered_count,
        section_length_min_m,
        section_length_max_m,
        route_length_min_m: route_bounds.length_m.map(|(least, _)| least),
        route_length_max_m: route_bounds.length_m.map(|(_, most)| most),
        route_usual_time_min_s: route_bounds.usual_time_s.map(|(least, _)| least),
        route_usual_time_max_s: route_bounds.usual_time_s.map(|(_, most)| most),
        route_sport_families: route_bounds.families,
        unaccepted_auto_count: section_page.unaccepted_auto_count,
        accepted_auto_count: section_page.accepted_auto_count,
        custom_count: section_page.custom_count,
        removed_count: section_page.removed_count,
        ledger_retired_count,
        archived_retired_count,
        available_sport_types: read_cache::sport_types(conn, || {
            screens::pooled::available_sport_types(conn)
        }),
        group_empty_reason,
        section_empty_reason,
    }
}

/// The shortest and longest section the list can show: every one not removed,
/// whatever the sport, search or filters, so the range the athlete drags does
/// not move as they drag it.
fn section_length_bounds(conn: &Connection) -> (Option<f64>, Option<f64>) {
    conn.query_row(
        "SELECT MIN(distance_meters), MAX(distance_meters) FROM sections
         WHERE COALESCE(disabled, 0) = 0 AND superseded_by IS NULL
           AND distance_meters IS NOT NULL",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .unwrap_or((None, None))
}

/// What the route filters are drawn over: every route the minimum leaves,
/// whatever the sport, search or filters, so a range the athlete drags does
/// not move as they drag it.
#[derive(Clone, Default)]
pub(crate) struct RouteBounds {
    length_m: Option<(f64, f64)>,
    usual_time_s: Option<(f64, f64)>,
    families: Vec<crate::FfiSportFamily>,
}

/// The routes the minimum leaves, with each one's counted attempts: members
/// that are not excluded from it and have a moving time. A route whose count
/// was never stored is counted from its members. Answered in SQL so that no
/// route or attempt row reaches Rust.
const CATALOGUE_ATTEMPTS: &str = "
    WITH routes AS (
        SELECT id, representative_id FROM route_groups
        WHERE COALESCE(activity_count,
                       CASE WHEN json_valid(activity_ids)
                            THEN json_array_length(activity_ids) END) >= ?1),
    counted AS (
        SELECT r.id AS route_id, m.sport_type, m.moving_time,
               ROW_NUMBER() OVER (PARTITION BY r.id ORDER BY m.moving_time) AS place,
               COUNT(*) OVER (PARTITION BY r.id) AS total
        FROM routes r
        JOIN route_groups g ON g.id = r.id AND json_valid(g.activity_ids)
        JOIN json_each(g.activity_ids) j
        JOIN activity_metrics m ON m.activity_id = j.value AND m.moving_time > 0
        WHERE NOT EXISTS (SELECT 1 FROM activity_matches x
                          WHERE x.route_id = r.id AND x.activity_id = j.value
                            AND x.excluded = 1))";

fn route_catalogue_bounds(conn: &Connection, min_group_activity_count: u32) -> RouteBounds {
    let range = |sql: &str| -> Option<(f64, f64)> {
        conn.query_row(sql, params![min_group_activity_count], |row| {
            Ok((row.get::<_, Option<f64>>(0)?, row.get::<_, Option<f64>>(1)?))
        })
        .ok()
        .and_then(|(least, most)| least.zip(most))
    };
    let length_m = range(
        "WITH routes AS (
            SELECT representative_id FROM route_groups
            WHERE COALESCE(activity_count,
                           CASE WHEN json_valid(activity_ids)
                                THEN json_array_length(activity_ids) END) >= ?1)
         SELECT MIN(m.distance), MAX(m.distance)
         FROM routes r JOIN activity_metrics m ON m.activity_id = r.representative_id
         WHERE m.distance > 0",
    );
    let usual_time_s = range(&format!(
        "{CATALOGUE_ATTEMPTS},
         usual AS (
            SELECT AVG(moving_time) AS time FROM counted
            WHERE place IN ((total + 1) / 2, (total + 2) / 2)
            GROUP BY route_id)
         SELECT MIN(time), MAX(time) FROM usual"
    ));
    let sports: Vec<String> = conn
        .prepare(&format!(
            "{CATALOGUE_ATTEMPTS} SELECT DISTINCT sport_type FROM counted"
        ))
        .and_then(|mut stmt| {
            stmt.query_map(params![min_group_activity_count], |row| row.get(0))
                .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default();
    let families: std::collections::BTreeSet<usize> = sports
        .iter()
        .map(|sport| {
            let family = crate::FfiSportFamily::of(sport);
            crate::FfiSportFamily::ALL
                .iter()
                .position(|f| *f == family)
                .unwrap_or(0)
        })
        .collect();
    RouteBounds {
        length_m,
        usual_time_s,
        families: families
            .into_iter()
            .map(|i| crate::FfiSportFamily::ALL[i])
            .collect(),
    }
}

/// The median moving time of the attempts in the chosen families, every family
/// when none is chosen. `None` when none is in them.
fn usual_time(
    attempts: &[routes::pooled::RouteAttempt],
    families: &[crate::FfiSportFamily],
) -> Option<f64> {
    let mut times: Vec<i64> = attempts
        .iter()
        .filter(|a| {
            families.is_empty() || families.contains(&crate::FfiSportFamily::of(&a.sport_type))
        })
        .map(|a| a.moving_time)
        .collect();
    times.sort_unstable();
    let mid = times.len() / 2;
    match times.len() {
        0 => None,
        n if n % 2 == 1 => Some(times[mid] as f64),
        _ => Some((times[mid - 1] + times[mid]) as f64 / 2.0),
    }
}

/// The moving time of a route's best attempt, by the rules the route's own
/// record keeps: one sport (a route ridden in two has no best), the forward
/// direction before the reverse, and only attempts within the usual distance
/// band of their sport and direction. A partial match never counts.
fn best_time(attempts: &[routes::pooled::RouteAttempt]) -> Option<i64> {
    use std::collections::HashMap;
    let mut timed = attempts
        .iter()
        .filter(|a| a.moving_time > 0 && a.distance > 0.0);
    let sport = &timed.next()?.sport_type;
    if !attempts
        .iter()
        .filter(|a| a.moving_time > 0 && a.distance > 0.0)
        .all(|a| &a.sport_type == sport)
    {
        return None;
    }
    let mut buckets: HashMap<tracematch::Direction, Vec<&routes::pooled::RouteAttempt>> =
        HashMap::new();
    for attempt in attempts
        .iter()
        .filter(|a| a.moving_time > 0 && a.distance > 0.0)
    {
        buckets.entry(attempt.direction).or_default().push(attempt);
    }
    let fastest = |direction| {
        let own = buckets.get(&direction)?;
        let distances: Vec<f64> = own.iter().map(|a| a.distance).collect();
        own.iter()
            .zip(crate::persistence::records::counted_for_route_record(
                sport, &distances,
            ))
            .filter_map(|(a, counted)| counted.then_some(a.moving_time))
            .min()
    };
    fastest(tracematch::Direction::Same).or_else(|| fastest(tracematch::Direction::Reverse))
}

/// Whether one attempt is in a chosen sport family and a chosen month, which
/// is judged on the one attempt.
fn attempt_matches(
    attempt: &routes::pooled::RouteAttempt,
    families: &[crate::FfiSportFamily],
    months: &[u32],
) -> bool {
    use chrono::Datelike;
    (families.is_empty() || families.contains(&crate::FfiSportFamily::of(&attempt.sport_type)))
        && (months.is_empty()
            || chrono::DateTime::from_timestamp(attempt.date, 0)
                .is_some_and(|at| months.contains(&at.month())))
}

/// The families the route list is narrowed to: the filters' own, or the one
/// sport the older single-sport query names.
fn chosen_families(query: &crate::FfiRoutesScreenQuery) -> Vec<crate::FfiSportFamily> {
    if !query.route_filters.sport_families.is_empty() {
        return query.route_filters.sport_families.clone();
    }
    query
        .group_sport_type
        .as_deref()
        .map(|sport| vec![crate::FfiSportFamily::of(sport)])
        .unwrap_or_default()
}

/// Narrows the routes by length, distance away, usual time, sport families and
/// months. The distance range does nothing while the athlete has no position.
fn retain_in_route_ranges(
    conn: &Connection,
    groups: &mut Vec<GroupSummary>,
    query: &crate::FfiRoutesScreenQuery,
) {
    let filters = &query.route_filters;
    if !filters.narrows() {
        return;
    }
    let within = |value: f64, least: Option<f64>, most: Option<f64>| {
        least.is_none_or(|least| value >= least) && most.is_none_or(|most| value <= most)
    };
    groups.retain(|g| {
        within(
            g.distance_meters,
            filters.min_length_m,
            filters.max_length_m,
        )
    });
    let located = query.user_lat.is_finite() && query.user_lng.is_finite();
    if located && (filters.min_away_m.is_some() || filters.max_away_m.is_some()) {
        let ids: Vec<&str> = groups
            .iter()
            .map(|g| g.representative_id.as_str())
            .collect();
        let starts = route_starts(conn, &ids);
        groups.retain(|g| {
            nearby_distance_meters(
                starts.get(&g.representative_id).copied(),
                g.bounds.as_ref(),
                query.user_lat,
                query.user_lng,
            )
            .is_some_and(|away| within(away, filters.min_away_m, filters.max_away_m))
        });
    }
    let by_climb = filters.min_climb_m.is_some()
        || filters.max_climb_m.is_some()
        || filters.min_climb_per_km.is_some()
        || filters.max_climb_per_km.is_some();
    if by_climb {
        let ids: Vec<&str> = groups
            .iter()
            .map(|g| g.representative_id.as_str())
            .collect();
        let climbs = routes::pooled::body_climbs(conn, &ids);
        groups.retain(|g| {
            let Some(&(climb, distance)) = climbs.get(&g.representative_id) else {
                return false;
            };
            let per_km = distance
                .filter(|metres| *metres >= 1_000.0)
                .map(|metres| climb / (metres / 1_000.0));
            within(climb, filters.min_climb_m, filters.max_climb_m)
                && (filters.min_climb_per_km.is_none() && filters.max_climb_per_km.is_none()
                    || per_km.is_some_and(|value| {
                        within(value, filters.min_climb_per_km, filters.max_climb_per_km)
                    }))
        });
    }
    let families = chosen_families(query);
    let by_attempt = !families.is_empty() || !filters.months.is_empty();
    let by_time = filters.min_usual_time_s.is_some() || filters.max_usual_time_s.is_some();
    if by_attempt || by_time {
        let ids: Vec<&str> = groups.iter().map(|g| g.group_id.as_str()).collect();
        let attempts = routes::pooled::route_attempts(conn, &ids);
        groups.retain(|g| {
            let Some(own) = attempts.get(&g.group_id) else {
                return false;
            };
            (!by_attempt
                || own
                    .iter()
                    .any(|a| attempt_matches(a, &families, &filters.months)))
                && (!by_time
                    || usual_time(own, &families).is_some_and(|time| {
                        within(time, filters.min_usual_time_s, filters.max_usual_time_s)
                    }))
        });
    }
}

/// Why each catalogue is empty, `None` for one that is not. Emptiness is the
/// catalogue's and not the page's: a search or a sport filter that leaves
/// nothing is a list that matched nothing, which the screen says on its own.
/// A route is a group with at least `min_group_activity_count` members, and a
/// group whose count was never stored may be one, so it counts.
fn catalogue_empty_reasons(
    conn: &Connection,
    min_group_activity_count: u32,
) -> (
    Option<crate::FfiCatalogueEmptyReason>,
    Option<crate::FfiCatalogueEmptyReason>,
) {
    let has_route = conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM route_groups
                             WHERE activity_count IS NULL OR activity_count >= ?1)",
            params![min_group_activity_count],
            |row| row.get::<_, bool>(0),
        )
        .unwrap_or(true);
    let has_section = !sections::queries::pooled::section_kind_counts(conn).is_empty();
    if has_route && has_section {
        return (None, None);
    }
    let state = empty_reason::detection_state(conn);
    let group_reason =
        (!has_route).then(|| empty_reason::empty_reason(&state, min_group_activity_count.max(1)));
    let section_reason = (!has_section).then(|| {
        let min_activities = settings::section_config_from(conn)
            .unwrap_or_default()
            .min_activities;
        empty_reason::empty_reason(&state, min_activities)
    });
    (group_reason, section_reason)
}

pub(super) struct PooledGroupPage {
    pub(super) groups: Vec<crate::FfiGroupWithPolyline>,
    pub(super) total_count: u32,
    pub(super) filtered_count: u32,
    pub(super) has_more: bool,
}

pub(super) fn pooled_route_group_page(
    conn: &Connection,
    query: &crate::FfiRoutesScreenQuery,
) -> PooledGroupPage {
    paged_group_page(conn, query).unwrap_or_else(|| walked_group_page(conn, query))
}

/// The page of a list ordered by member count, which neither searches nor
/// filters by sport, read through the count index, its totals from the stored
/// group sizes. `None` for any other list, and while a group has no stored
/// count for the index to place it by.
pub(super) fn paged_group_page(
    conn: &Connection,
    query: &crate::FfiRoutesScreenQuery,
) -> Option<PooledGroupPage> {
    // The count index is laid out most members first, so the other direction
    // is walked.
    let (sort, descending) = query.group_order();
    let by_count = sort == crate::FfiGroupSort::Activities && descending;
    if !by_count
        || !query.group_search.trim().is_empty()
        || query.group_sport_type.is_some()
        || query.route_filters.narrows()
    {
        return None;
    }
    let sizes = routes::pooled::group_sizes(conn)?;
    let filtered_count: u32 = sizes
        .iter()
        .filter(|(size, _)| *size >= query.min_group_activity_count)
        .map(|(_, n)| n)
        .sum();
    let mut page = routes::pooled::group_keys_page(
        conn,
        query.min_group_activity_count,
        query.group_offset,
        query.group_limit,
    );
    let has_more = filtered_count as usize > query.group_offset as usize + page.len();
    routes::pooled::name_groups(conn, &mut page);
    routes::pooled::fill_page_details(conn, &mut page);
    Some(PooledGroupPage {
        groups: pooled_group_rows(conn, page, query),
        // The minimum is the list's total, so a list that takes no search and
        // no sport has its total and its shown count equal.
        total_count: filtered_count,
        filtered_count,
        has_more,
    })
}

pub(super) fn walked_group_page(
    conn: &Connection,
    query: &crate::FfiRoutesScreenQuery,
) -> PooledGroupPage {
    let min_group_activity_count = query.min_group_activity_count;
    let group_needle = name_fold::fold_name(query.group_search.trim());
    let (group_sort, group_descending) = query.group_order();
    let group_offset = query.group_offset;
    let group_limit = query.group_limit;
    let user_lat = query.user_lat;
    let user_lng = query.user_lng;
    // Every group the catalogue holds, then the minimum activity count, the
    // sport and the search, then the order, and only then the page. Doing any of
    // it after the page would order fifty rows and call it the library.
    // Only a search and the name order read the shown name of every group, so
    // any other list reads names for its page alone.
    let reads_names = !group_needle.is_empty() || matches!(group_sort, crate::FfiGroupSort::Name);
    let mut raw_summaries = routes::pooled::group_keys(
        conn,
        matches!(group_sort, crate::FfiGroupSort::Distance)
            || query.route_filters.min_length_m.is_some()
            || query.route_filters.max_length_m.is_some(),
        reads_names,
    );
    // The list's total is the routes the minimum leaves: the sport and the
    // search narrow that total, and nothing widens it.
    if min_group_activity_count > 0 {
        raw_summaries.retain(|g| g.activity_count >= min_group_activity_count);
    }
    let total_groups = raw_summaries.len();
    if let Some(sport) = query.group_sport_type.as_deref() {
        routes::pooled::fill_page_details(conn, &mut raw_summaries);
        raw_summaries.retain(|g| in_sport_family(&g.sport_types, sport));
    }
    if !group_needle.is_empty() {
        raw_summaries.retain(|g| {
            g.custom_name
                .as_deref()
                .is_some_and(|n| name_fold::fold_name(n).contains(&group_needle))
        });
    }
    retain_in_route_ranges(conn, &mut raw_summaries, query);
    // The representative's distance is what the list shows, so it is what
    // the distance order has to read, and the summary carries it.
    let starts = if matches!(group_sort, crate::FfiGroupSort::Nearby) {
        let rep_ids: Vec<&str> = raw_summaries
            .iter()
            .map(|g| g.representative_id.as_str())
            .collect();
        route_starts(conn, &rep_ids)
    } else {
        Starts::new()
    };
    sort_pooled_groups(
        &mut raw_summaries,
        group_sort,
        group_descending,
        user_lat,
        user_lng,
        &starts,
    );
    let filtered_group_count = raw_summaries.len();
    let paged_summaries: Vec<_> = raw_summaries
        .into_iter()
        .skip(group_offset as usize)
        .take(group_limit as usize)
        .collect();
    let has_more_groups = filtered_group_count > (group_offset as usize + paged_summaries.len());

    let mut paged_summaries = paged_summaries;
    if !reads_names {
        routes::pooled::name_groups(conn, &mut paged_summaries);
    }
    routes::pooled::fill_page_details(conn, &mut paged_summaries);
    let groups = pooled_group_rows(conn, paged_summaries, query);

    PooledGroupPage {
        groups,
        total_count: total_groups as u32,
        filtered_count: filtered_group_count as u32,
        has_more: has_more_groups,
    }
}

fn pooled_group_rows(
    conn: &Connection,
    paged_summaries: Vec<GroupSummary>,
    query: &crate::FfiRoutesScreenQuery,
) -> Vec<crate::FfiGroupWithPolyline> {
    let (user_lat, user_lng) = (query.user_lat, query.user_lng);
    let families = chosen_families(query);
    let group_ids: Vec<&str> = paged_summaries
        .iter()
        .map(|g| g.group_id.as_str())
        .collect();
    let attempts = routes::pooled::route_attempts(conn, &group_ids);
    // Batch-load representative polylines from signatures table (1 query instead of N)
    let rep_ids: Vec<&str> = paged_summaries
        .iter()
        .map(|g| g.representative_id.as_str())
        .collect();
    let mut rep_polylines = routes::pooled::representative_polylines(conn, &rep_ids);
    // A representative with no signatures row still has its stored track, and
    // the row draws that strided here rather than fetching the whole track.
    let unsigned: Vec<&str> = rep_ids
        .iter()
        .copied()
        .filter(|id| !rep_polylines.contains_key(*id))
        .collect();
    rep_polylines.extend(routes::pooled::representative_track_previews(
        conn, &unsigned,
    ));

    let starts = route_starts(conn, &rep_ids);
    let groups: Vec<crate::FfiGroupWithPolyline> = paged_summaries
        .into_iter()
        .map(|g| {
            let encoded_polyline = rep_polylines
                .get(&g.representative_id)
                .cloned()
                .unwrap_or_default();
            crate::FfiGroupWithPolyline {
                nearby_distance_meters: nearby_distance_meters(
                    starts.get(&g.representative_id).copied(),
                    g.bounds.as_ref(),
                    user_lat,
                    user_lng,
                ),
                representative_id: g.representative_id,
                activity_count: g.activity_count,
                custom_name: g.custom_name,
                bounds: g.bounds,
                distance_meters: g.distance_meters,
                encoded_polyline,
                sport_types: g.sport_types,
                best_time: attempts
                    .get(&g.group_id)
                    .and_then(|own| best_time(own))
                    .map(|time| time as f64),
                usual_time_s: attempts
                    .get(&g.group_id)
                    .and_then(|own| usual_time(own, &families)),
                group_id: g.group_id,
            }
        })
        .collect();

    groups
}

pub(super) struct PooledSectionPage {
    pub(super) sections: Vec<crate::FfiSectionWithPolyline>,
    pub(super) total_count: u32,
    pub(super) filtered_count: u32,
    pub(super) has_more: bool,
    pub(super) unaccepted_auto_count: u32,
    pub(super) accepted_auto_count: u32,
    pub(super) custom_count: u32,
    pub(super) removed_count: u32,
}

pub(super) fn pooled_route_section_page(
    conn: &Connection,
    query: &crate::FfiRoutesScreenQuery,
    now_wall: i64,
) -> PooledSectionPage {
    paged_section_page(conn, query).unwrap_or_else(|| walked_section_page(conn, query, now_wall))
}

/// The order a stored column answers for this list, or `None` when it orders
/// by the shown name, by nearness to the athlete, or by the within-sport rank,
/// none of which is stored.
fn stored_section_order(
    query: &crate::FfiRoutesScreenQuery,
) -> Option<sections::queries::pooled::StoredSectionOrder> {
    use sections::queries::pooled::StoredSectionOrder;
    // The indexes are laid out high to low, so the other direction is walked.
    let (sort, descending) = query.section_order();
    if descending != sort.descending_by_default() {
        return None;
    }
    match sort {
        crate::FfiSectionSort::Visits => Some(StoredSectionOrder::Visits),
        crate::FfiSectionSort::Distance => Some(StoredSectionOrder::Distance),
        crate::FfiSectionSort::Signature if query.section_sport_type.is_none() => {
            Some(StoredSectionOrder::Signature)
        }
        crate::FfiSectionSort::Nearby
        | crate::FfiSectionSort::Signature
        | crate::FfiSectionSort::Name
        | crate::FfiSectionSort::Best
        | crate::FfiSectionSort::Last
        | crate::FfiSectionSort::Gain
        | crate::FfiSectionSort::Grade => None,
    }
}

/// The page of a list in a stored order, which neither searches nor filters by
/// sport, read through the order's index, its totals and counters from the
/// stored counts by kind. `None` for any other list.
pub(super) fn paged_section_page(
    conn: &Connection,
    query: &crate::FfiRoutesScreenQuery,
) -> Option<PooledSectionPage> {
    let order = stored_section_order(query)?;
    if !query.section_search.trim().is_empty()
        || query.section_sport_type.is_some()
        || query.section_filters.recent_record_days > 0
        || query.section_filters.only_wellness_links
        || query.section_filters.narrows_by_range()
    {
        return None;
    }
    let counts = sections::queries::pooled::section_kind_counts(conn);
    let shown: Vec<sections::queries::pooled::SectionKind> =
        sections::queries::pooled::SectionKind::ALL
            .into_iter()
            .filter(|kind| !kind.hidden_by(&query.section_filters))
            .collect();
    let filtered_count: u32 = counts
        .iter()
        .filter(|(kind, _)| shown.contains(kind))
        .map(|(_, n)| n)
        .sum();
    let page_ids = sections::queries::pooled::section_list_page_ids(
        conn,
        order,
        &shown,
        query.section_offset,
        query.section_limit,
    );
    let page_ids: Vec<&str> = page_ids.iter().map(String::as_str).collect();
    let has_more = filtered_count as usize > query.section_offset as usize + page_ids.len();
    let names = sections::named::pooled::overlay_names_for(conn, &page_ids);
    let page = sections::queries::pooled::section_summaries_by_ids(conn, &page_ids, &names);
    let counters = SectionCounters::of(counts.iter().copied());
    Some(PooledSectionPage {
        sections: pooled_section_rows(
            conn,
            page,
            None,
            query.user_lat,
            query.user_lng,
            query.section_filters.mark_wellness_links,
        ),
        total_count: counters.total(&query.section_filters),
        filtered_count,
        has_more,
        unaccepted_auto_count: counters.unaccepted_auto,
        accepted_auto_count: counters.accepted_auto,
        custom_count: counters.custom,
        removed_count: counters.removed,
    })
}

pub(super) fn walked_section_page(
    conn: &Connection,
    query: &crate::FfiRoutesScreenQuery,
    now_wall: i64,
) -> PooledSectionPage {
    use sections::queries::pooled::SectionKind;
    let section_needle = name_fold::fold_name(query.section_search.trim());
    let (section_sort, section_descending) = query.section_order();
    let section_filters = &query.section_filters;
    let section_offset = query.section_offset;
    let section_limit = query.section_limit;
    let within_sport = query.section_sport_type.is_some();
    let user_lat = query.user_lat;
    let user_lng = query.user_lng;
    // Removed sections are listed too, behind the Removed filter, so the
    // catalogue total counts only the visible ones. The catalogue is read for
    // the columns the filters and the order need, and only the page is read
    // in full.
    // Only a search and the name order read the shown name of every section,
    // so any other list builds names for its page alone.
    let reads_names =
        !section_needle.is_empty() || matches!(section_sort, crate::FfiSectionSort::Name);
    let all_names = reads_names.then(|| sections::named::pooled::overlay_names(conn));
    let mut raw_sections = sections::queries::pooled::section_list_keys(conn, all_names.as_deref());
    if let Some(sport) = query.section_sport_type.as_deref() {
        raw_sections.retain(|s| in_sport_family(&s.sport_types, sport));
    }
    // The counters are the catalogue's, not the page's, so they are taken
    // before anything is hidden or paged. A sport narrows them, except the
    // removed count, which is the whole catalogue's.
    let counters = SectionCounters::of(raw_sections.iter().map(|s| (SectionKind::of(s), 1)));
    let removed_count =
        SectionCounters::of(sections::queries::pooled::section_kind_counts(conn).into_iter())
            .removed;

    raw_sections.retain(|s| !SectionKind::of(s).hidden_by(section_filters));
    if section_filters.recent_record_days > 0 {
        let holders = screens::pooled::recent_record_section_ids(
            conn,
            now_wall,
            section_filters.recent_record_days,
            section_filters.recent_record_min_outings,
            query.section_sport_type.as_deref(),
        );
        raw_sections.retain(|s| holders.contains(&s.id));
    }
    let link_marks = (section_filters.only_wellness_links || section_filters.mark_wellness_links)
        .then(|| sections::correlations::pooled::wellness_link_marks(conn));
    if section_filters.only_wellness_links {
        raw_sections.retain(|s| link_marks.as_ref().is_some_and(|m| m.contains_key(&s.id)));
    }
    if !section_needle.is_empty() {
        raw_sections.retain(|s| {
            s.name
                .as_deref()
                .is_some_and(|n| name_fold::fold_name(n).contains(&section_needle))
        });
    }
    retain_in_ranges(conn, &mut raw_sections, query, now_wall);
    let timing = matches!(
        section_sort,
        crate::FfiSectionSort::Best | crate::FfiSectionSort::Last
    )
    .then(|| {
        sections::pooled::section_best_and_last(conn, None, query.section_sport_type.as_deref())
    });
    let starts = if matches!(section_sort, crate::FfiSectionSort::Nearby) {
        let ids: Vec<&str> = raw_sections.iter().map(|s| s.id.as_str()).collect();
        section_starts(conn, &ids)
    } else {
        Starts::new()
    };
    sort_pooled_sections(
        &mut raw_sections,
        section_sort,
        section_descending,
        within_sport,
        (user_lat, user_lng),
        timing.as_ref(),
        &starts,
    );
    // A removed section follows every visible one, in the same order.
    raw_sections.sort_by_key(|s| s.disabled || s.superseded_by.is_some());
    let filtered_section_count = raw_sections.len();
    let page_ids: Vec<&str> = raw_sections
        .iter()
        .skip(section_offset as usize)
        .take(section_limit as usize)
        .map(|s| s.id.as_str())
        .collect();
    let has_more_sections = filtered_section_count > (section_offset as usize + page_ids.len());
    let page_names;
    let names = match all_names.as_deref() {
        Some(names) => names,
        None => {
            page_names = sections::named::pooled::overlay_names_for(conn, &page_ids);
            &page_names
        }
    };
    let paged_sections =
        sections::queries::pooled::section_summaries_by_ids(conn, &page_ids, names);

    let sections = pooled_section_rows(
        conn,
        paged_sections,
        query.section_sport_type.as_deref(),
        user_lat,
        user_lng,
        section_filters.mark_wellness_links,
    );

    PooledSectionPage {
        sections,
        total_count: counters.total(&query.section_filters),
        filtered_count: filtered_section_count as u32,
        has_more: has_more_sections,
        unaccepted_auto_count: counters.unaccepted_auto,
        accepted_auto_count: counters.accepted_auto,
        custom_count: counters.custom,
        removed_count,
    }
}

/// Narrows the sections by the trend, the distance away, the length and the
/// days since last done, each read as the row shows it: the arrow from
/// `page_trends`, the distance from `nearby_distance_meters`, the last done in
/// the chosen sport. The distance range does nothing while the athlete has no
/// position.
fn retain_in_ranges(
    conn: &Connection,
    raw_sections: &mut Vec<SectionSummary>,
    query: &crate::FfiRoutesScreenQuery,
    now_wall: i64,
) {
    let filters = &query.section_filters;
    if !filters.narrows_by_range() {
        return;
    }
    let sport = query.section_sport_type.as_deref();
    let within = |value: f64, least: Option<f64>, most: Option<f64>| {
        least.is_none_or(|least| value >= least) && most.is_none_or(|most| value <= most)
    };
    raw_sections.retain(|s| {
        within(
            s.distance_meters,
            filters.min_length_m,
            filters.max_length_m,
        )
    });

    let located = query.user_lat.is_finite() && query.user_lng.is_finite();
    if located && (filters.min_away_m.is_some() || filters.max_away_m.is_some()) {
        let ids: Vec<&str> = raw_sections.iter().map(|s| s.id.as_str()).collect();
        let starts = section_starts(conn, &ids);
        raw_sections.retain(|s| {
            nearby_distance_meters(
                starts.get(&s.id).copied(),
                s.bounds.as_ref(),
                query.user_lat,
                query.user_lng,
            )
            .is_some_and(|away| within(away, filters.min_away_m, filters.max_away_m))
        });
    }
    if let Some(kind) = filters.kind {
        raw_sections.retain(|s| s.klass.as_deref() == Some(kind.klass()));
    }
    if filters.min_climb_m.is_some() || filters.max_climb_m.is_some() {
        raw_sections.retain(|s| {
            crate::sections::shown_elevation(
                s.elevation_gain_m,
                s.elevation_loss_m,
                s.klass.as_deref(),
            )
            .is_some_and(|(metres, _)| within(metres, filters.min_climb_m, filters.max_climb_m))
        });
    }
    if filters.min_grade_percent.is_some() || filters.max_grade_percent.is_some() {
        raw_sections.retain(|s| {
            s.avg_grade_percent.is_some_and(|grade| {
                within(grade, filters.min_grade_percent, filters.max_grade_percent)
            })
        });
    }
    if filters.trend_filter != 0 {
        let ids: Vec<&str> = raw_sections.iter().map(|s| s.id.as_str()).collect();
        let trends = sections::ranking::pooled::page_trends(conn, &ids, sport);
        let wanted = filters.trend_filter.signum();
        raw_sections.retain(|s| trends.get(&s.id).is_some_and(|t| t.signum() == wanted));
    }
    if let Some(days) = filters.max_days_since_last {
        let last = sections::pooled::section_best_and_last(conn, None, sport);
        let oldest = now_wall - i64::from(days) * 86_400;
        raw_sections.retain(|s| last.get(&s.id).is_some_and(|&(_, last)| last >= oldest));
    }
}

/// The sections list's total and its four counters, summed over kinds.
pub(super) struct SectionCounters {
    pub(super) visible: u32,
    pub(super) all: u32,
    pub(super) unaccepted_auto: u32,
    pub(super) accepted_auto: u32,
    pub(super) custom: u32,
    pub(super) removed: u32,
}

impl SectionCounters {
    /// The scope the list draws from: removed sections belong to it only while
    /// the Removed filter shows them, so the shown count never exceeds it.
    fn total(&self, filters: &crate::FfiSectionFilters) -> u32 {
        if filters.hide_disabled {
            self.visible
        } else {
            self.all
        }
    }

    pub(super) fn of(
        counts: impl Iterator<Item = (sections::queries::pooled::SectionKind, u32)>,
    ) -> Self {
        let mut counters = Self {
            visible: 0,
            all: 0,
            unaccepted_auto: 0,
            accepted_auto: 0,
            custom: 0,
            removed: 0,
        };
        for (kind, n) in counts {
            counters.all += n;
            if !kind.removed {
                counters.visible += n;
            }
            if kind.is_visible_auto() {
                if kind.user_defined {
                    counters.accepted_auto += n;
                } else {
                    counters.unaccepted_auto += n;
                }
            }
            if kind.removed {
                counters.removed += n;
            } else if kind.custom {
                counters.custom += n;
            }
        }
        counters
    }
}

/// Whether a group or section recorded in `sport_types` has any sport of `sport`'s family: a trail run
/// belongs to Run, a gravel ride to Ride. A sport with no family matches only itself.
pub(super) fn in_sport_family(sport_types: &[String], sport: &str) -> bool {
    let family = crate::sport::family_of(sport);
    sport_types.iter().any(|s| family.contains(&s.as_str()))
}

fn pooled_section_rows(
    conn: &Connection,
    paged_sections: Vec<SectionSummary>,
    selected_sport: Option<&str>,
    user_lat: f64,
    user_lng: f64,
    mark_wellness_links: bool,
) -> Vec<crate::FfiSectionWithPolyline> {
    // Batch-load section polylines (1 query instead of N)
    let section_ids: Vec<&str> = paged_sections.iter().map(|s| s.id.as_str()).collect();
    let section_polylines = sections::pooled::section_polylines(conn, &section_ids);
    let starts = section_starts(conn, &section_ids);
    let latest_is_record =
        sections::pooled::sections_where_latest_is_record(conn, &section_ids, selected_sport);
    let trends = sections::ranking::pooled::page_trends(conn, &section_ids, selected_sport);
    let timing = sections::pooled::section_best_and_last(conn, Some(&section_ids), selected_sport);
    let link_marks =
        mark_wellness_links.then(|| sections::correlations::pooled::wellness_link_marks(conn));

    let sections: Vec<crate::FfiSectionWithPolyline> = paged_sections
        .into_iter()
        .map(|s| {
            let encoded_polyline = section_polylines.get(&s.id).cloned().unwrap_or_default();
            let latest_is_record = latest_is_record.contains(&s.id);
            let trend = trends.get(&s.id).copied();
            let wellness_link = link_marks
                .as_ref()
                .and_then(|m| m.get(&s.id))
                .map(|mark| (*mark).to_string());
            let (best_time_secs, last_attempt) =
                timing.get(&s.id).map_or((None, None), |&(best, last)| {
                    (Some(best), Some(last as f64))
                });
            let shown = crate::sections::shown_elevation(
                s.elevation_gain_m,
                s.elevation_loss_m,
                s.klass.as_deref(),
            );
            crate::FfiSectionWithPolyline {
                best_time_secs,
                last_attempt,
                nearby_distance_meters: nearby_distance_meters(
                    starts.get(&s.id).copied(),
                    s.bounds.as_ref(),
                    user_lat,
                    user_lng,
                ),
                id: s.id,
                name: s.name,
                section_type: s.section_type,
                visit_count: s.visit_count,
                distance_meters: s.distance_meters,
                activity_count: s.activity_count,
                confidence: s.confidence,
                scale: s.scale,
                bounds: s.bounds,
                encoded_polyline,
                sport_types: s.sport_types,
                is_user_defined: s.is_user_defined,
                disabled: s.disabled,
                superseded_by: s.superseded_by,
                elevation_gain_m: s.elevation_gain_m,
                elevation_loss_m: s.elevation_loss_m,
                avg_grade_percent: s.avg_grade_percent,
                max_grade_percent: s.max_grade_percent,
                elevation_m: shown.map(|(metres, _)| metres),
                elevation_is_loss: shown.is_some_and(|(_, loss)| loss),
                klass: s.klass,
                is_lift: s.is_lift,
                rank_score: s.rank_score,
                sport_rank_score: s.sport_rank_score,
                latest_is_record,
                wellness_link,
                trend,
            }
        })
        .collect();

    sections
}

/// `ord` as is, or reversed when the list runs against its order's own
/// direction.
fn directed(ord: std::cmp::Ordering, against_default: bool) -> std::cmp::Ordering {
    if against_default { ord.reverse() } else { ord }
}

/// Orders sections by `sort` in the direction asked. The direction reverses the
/// order as a whole, ties included, except that a section with nothing to
/// order by (no rank, no bounds to measure from) stays last either way.
pub(super) fn sort_pooled_sections(
    sections: &mut [SectionSummary],
    sort: crate::FfiSectionSort,
    descending: bool,
    within_sport: bool,
    (user_lat, user_lng): (f64, f64),
    timing: Option<&std::collections::HashMap<String, (f64, i64)>>,
    starts: &Starts,
) {
    use std::cmp::Ordering;
    let against = descending != sort.descending_by_default();
    let by_id = |a: &SectionSummary, b: &SectionSummary| a.id.cmp(&b.id);
    match sort {
        crate::FfiSectionSort::Best | crate::FfiSectionSort::Last => {
            let key = |s: &SectionSummary| {
                timing.and_then(|t| t.get(&s.id)).map(|&(best, last)| {
                    if sort == crate::FfiSectionSort::Best {
                        best
                    } else {
                        // Newest first reads as the larger value first.
                        -(last as f64)
                    }
                })
            };
            sections.sort_by(|a, b| match (key(a), key(b)) {
                (None, None) => by_id(a, b),
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(ka), Some(kb)) => directed(
                    ka.partial_cmp(&kb)
                        .unwrap_or(Ordering::Equal)
                        .then_with(|| by_id(a, b)),
                    against,
                ),
            });
        }
        crate::FfiSectionSort::Nearby => {
            let near = |s: &SectionSummary| {
                nearby_distance_meters(
                    starts.get(&s.id).copied(),
                    s.bounds.as_ref(),
                    user_lat,
                    user_lng,
                )
            };
            sections.sort_by(|a, b| match (near(a), near(b)) {
                (None, None) => by_id(a, b),
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(da), Some(db)) => directed(
                    da.partial_cmp(&db)
                        .unwrap_or(Ordering::Equal)
                        .then_with(|| b.visit_count.cmp(&a.visit_count))
                        .then_with(|| by_id(a, b)),
                    against,
                ),
            });
        }
        crate::FfiSectionSort::Signature => {
            let score = |s: &SectionSummary| -> Option<f64> {
                if within_sport {
                    s.sport_rank_score.or(s.rank_score)
                } else {
                    s.rank_score
                }
            };
            sections.sort_by(|a, b| match (score(a), score(b)) {
                (None, None) => by_id(a, b),
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(sa), Some(sb)) => directed(
                    sb.partial_cmp(&sa)
                        .unwrap_or(Ordering::Equal)
                        .then_with(|| by_id(a, b)),
                    against,
                ),
            });
        }
        crate::FfiSectionSort::Distance => {
            sections.sort_by(|a, b| {
                directed(
                    b.distance_meters
                        .partial_cmp(&a.distance_meters)
                        .unwrap_or(Ordering::Equal)
                        .then_with(|| by_id(a, b)),
                    against,
                )
            });
        }
        // The name the list shows, which is the id where there is none. Typed
        // names come first by their fold, then the numbered handles by number.
        crate::FfiSectionSort::Name => {
            let section_word = get_section_word();
            sections.sort_by_cached_key(|s| {
                (
                    name_fold::name_order(s.name.as_deref().unwrap_or(&s.id), |name| {
                        sections::numbers::label_number(name, &section_word)
                    }),
                    s.id.clone(),
                )
            });
            if against {
                sections.reverse();
            }
        }
        crate::FfiSectionSort::Gain | crate::FfiSectionSort::Grade => {
            let key = |s: &SectionSummary| -> Option<f64> {
                if sort == crate::FfiSectionSort::Gain {
                    crate::sections::shown_elevation(
                        s.elevation_gain_m,
                        s.elevation_loss_m,
                        s.klass.as_deref(),
                    )
                    .map(|(metres, _)| metres)
                } else {
                    s.avg_grade_percent.filter(|grade| grade.is_finite())
                }
            };
            sections.sort_by(|a, b| match (key(a), key(b)) {
                (None, None) => by_id(a, b),
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(ka), Some(kb)) => directed(
                    kb.partial_cmp(&ka)
                        .unwrap_or(Ordering::Equal)
                        .then_with(|| by_id(a, b)),
                    against,
                ),
            });
        }
        crate::FfiSectionSort::Visits => {
            sections.sort_by(|a, b| {
                directed(
                    b.visit_count.cmp(&a.visit_count).then_with(|| by_id(a, b)),
                    against,
                )
            });
        }
    }
}

/// Orders groups by `sort` in the direction asked, as `sort_pooled_sections`
/// does: the direction reverses the order as a whole, and a group with no
/// bounds stays last in the nearness order either way.
fn sort_pooled_groups(
    groups: &mut [GroupSummary],
    sort: crate::FfiGroupSort,
    descending: bool,
    user_lat: f64,
    user_lng: f64,
    starts: &Starts,
) {
    use std::cmp::Ordering;
    let against = descending != sort.descending_by_default();
    match sort {
        crate::FfiGroupSort::Nearby => {
            let near = |g: &GroupSummary| {
                nearby_distance_meters(
                    starts.get(&g.representative_id).copied(),
                    g.bounds.as_ref(),
                    user_lat,
                    user_lng,
                )
            };
            groups.sort_by(|a, b| match (near(a), near(b)) {
                (None, None) => a.group_id.cmp(&b.group_id),
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(da), Some(db)) => directed(
                    da.partial_cmp(&db)
                        .unwrap_or(Ordering::Equal)
                        .then_with(|| b.activity_count.cmp(&a.activity_count)),
                    against,
                ),
            });
        }
        crate::FfiGroupSort::Distance => groups.sort_by(|a, b| {
            directed(
                b.distance_meters
                    .partial_cmp(&a.distance_meters)
                    .unwrap_or(Ordering::Equal)
                    .then_with(|| a.group_id.cmp(&b.group_id)),
                against,
            )
        }),
        crate::FfiGroupSort::Name => {
            let route_word = get_route_word();
            groups.sort_by_cached_key(|g| {
                (
                    name_fold::name_order(
                        g.custom_name.as_deref().unwrap_or(&g.group_id),
                        |name| routes::label_number(name, &route_word),
                    ),
                    g.group_id.clone(),
                )
            });
            if against {
                groups.reverse();
            }
        }
        // Ties keep the order the groups were written in, and the other
        // direction reverses it with the rest.
        crate::FfiGroupSort::Activities => {
            groups.sort_by_key(|group| std::cmp::Reverse(group.activity_count));
            if against {
                groups.reverse();
            }
        }
    }
}

#[cfg(test)]
mod sport_filter_tests {
    use super::{in_sport_family, sort_pooled_sections};
    use crate::{FfiSectionSort, SectionSummary};

    fn sports(names: &[&str]) -> Vec<String> {
        names.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_group_belongs_to_the_family_of_the_sport_asked() {
        let trail = sports(&["TrailRun"]);
        assert!(in_sport_family(&trail, "Run"));
        assert!(!in_sport_family(&trail, "Ride"));
        assert!(in_sport_family(&sports(&["Ride", "Run"]), "Ride"));
        assert!(in_sport_family(&sports(&["Yoga"]), "Yoga"));
        assert!(!in_sport_family(&[], "Run"));
    }

    fn ranked(id: &str, pooled: f64, sport: f64) -> SectionSummary {
        SectionSummary {
            id: id.to_string(),
            rank_score: Some(pooled),
            sport_rank_score: Some(sport),
            ..Default::default()
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn signature_reads_the_sport_rank_only_when_narrowed() {
        let order = |within_sport: bool| {
            let mut list = vec![ranked("a", 0.9, 0.1), ranked("b", 0.2, 0.8)];
            sort_pooled_sections(
                &mut list,
                FfiSectionSort::Signature,
                true,
                within_sport,
                (f64::NAN, f64::NAN),
                None,
                &crate::persistence::Starts::new(),
            );
            list.into_iter().map(|s| s.id).collect::<Vec<_>>()
        };
        assert_eq!(order(false), ["a", "b"]);
        assert_eq!(order(true), ["b", "a"]);
    }

    fn ids(list: Vec<SectionSummary>) -> Vec<String> {
        list.into_iter().map(|s| s.id).collect()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn signature_falls_back_to_the_pooled_rank_inside_a_sport() {
        let mut list = vec![
            SectionSummary {
                id: "a".into(),
                rank_score: Some(0.4),
                ..Default::default()
            },
            ranked("b", 0.1, 0.2),
        ];
        sort_pooled_sections(
            &mut list,
            FfiSectionSort::Signature,
            true,
            true,
            (f64::NAN, f64::NAN),
            None,
            &crate::persistence::Starts::new(),
        );
        assert_eq!(ids(list), ["a", "b"]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn signature_puts_an_unranked_section_last_and_breaks_ties_by_id() {
        let mut list = vec![
            ranked("c", 0.5, 0.5),
            SectionSummary {
                id: "unranked".into(),
                ..Default::default()
            },
            ranked("b", 0.9, 0.9),
            ranked("a", 0.9, 0.9),
        ];
        sort_pooled_sections(
            &mut list,
            FfiSectionSort::Signature,
            true,
            false,
            (f64::NAN, f64::NAN),
            None,
            &crate::persistence::Starts::new(),
        );
        assert_eq!(ids(list), ["a", "b", "c", "unranked"]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn distance_orders_longest_first_and_breaks_ties_by_id() {
        let section = |id: &str, distance_meters: f64| SectionSummary {
            id: id.into(),
            distance_meters,
            ..Default::default()
        };
        let mut list = vec![
            section("c", 400.0),
            section("a", 1200.0),
            section("b", 400.0),
        ];
        sort_pooled_sections(
            &mut list,
            FfiSectionSort::Distance,
            true,
            false,
            (f64::NAN, f64::NAN),
            None,
            &crate::persistence::Starts::new(),
        );
        assert_eq!(ids(list), ["a", "b", "c"]);
    }
}

#[cfg(test)]
mod counter_tests {
    use super::SectionCounters;

    /// A removed custom section is counted as removed only, so the Custom
    /// count matches the rows the list shows.
    #[test]
    fn a_removed_custom_section_is_counted_as_removed_only() {
        use crate::persistence::sections::queries::pooled::SectionKind;
        let kind = |custom, removed| SectionKind {
            custom,
            user_defined: false,
            removed,
        };
        let counters =
            SectionCounters::of([(kind(true, false), 2), (kind(true, true), 1)].into_iter());
        assert_eq!(counters.removed, 1);
        assert_eq!(counters.custom, 2);
        assert_eq!(counters.visible, 2);
    }
}

#[cfg(test)]
mod name_order_tests {
    use super::{sort_pooled_groups, sort_pooled_sections};
    use crate::persistence::GroupSummary;
    use crate::{FfiGroupSort, FfiSectionSort, SectionSummary};

    fn section(id: &str, shown: &str) -> SectionSummary {
        SectionSummary {
            id: id.into(),
            name: Some(shown.into()),
            ..Default::default()
        }
    }

    fn group(id: &str, shown: &str) -> GroupSummary {
        GroupSummary {
            group_id: id.into(),
            representative_id: String::new(),
            activity_count: 1,
            custom_name: Some(shown.into()),
            bounds: None,
            sport_types: Vec::new(),
            distance_meters: 0.0,
        }
    }

    fn section_ids(list: &mut [SectionSummary], descending: bool) -> Vec<String> {
        sort_pooled_sections(
            list,
            FfiSectionSort::Name,
            descending,
            false,
            (f64::NAN, f64::NAN),
            None,
            &crate::persistence::Starts::new(),
        );
        list.iter().map(|s| s.id.clone()).collect()
    }

    fn group_ids(list: &mut [GroupSummary], descending: bool) -> Vec<String> {
        sort_pooled_groups(
            list,
            FfiGroupSort::Name,
            descending,
            f64::NAN,
            f64::NAN,
            &crate::persistence::Starts::new(),
        );
        list.iter().map(|g| g.group_id.clone()).collect()
    }

    #[test]
    fn section_names_order_typed_names_first_then_handles_by_number() {
        let mut list = vec![
            section("s10", "Section 10"),
            section("zoo", "Zoo loop"),
            section("s2", "Section 2"),
            section("alpe", "Alpe"),
            section("s9", "Section 9"),
        ];
        assert_eq!(
            section_ids(&mut list, false),
            ["alpe", "zoo", "s2", "s9", "s10"]
        );
    }

    #[test]
    fn section_names_reversed_reverse_the_whole_order() {
        let mut list = vec![
            section("s10", "Section 10"),
            section("zoo", "Zoo loop"),
            section("s2", "Section 2"),
            section("alpe", "Alpe"),
        ];
        assert_eq!(section_ids(&mut list, true), ["s10", "s2", "zoo", "alpe"]);
    }

    #[test]
    fn route_names_order_typed_names_first_then_handles_by_number() {
        let mut list = vec![
            group("r10", "Route 10"),
            group("zoo", "Zoo loop"),
            group("r2", "Route 2"),
            group("alpe", "Alpe"),
        ];
        assert_eq!(group_ids(&mut list, false), ["alpe", "zoo", "r2", "r10"]);
    }

    #[test]
    fn route_names_reversed_reverse_the_whole_order() {
        let mut list = vec![
            group("r10", "Route 10"),
            group("zoo", "Zoo loop"),
            group("r2", "Route 2"),
            group("alpe", "Alpe"),
        ];
        assert_eq!(group_ids(&mut list, true), ["r10", "r2", "zoo", "alpe"]);
    }
}
