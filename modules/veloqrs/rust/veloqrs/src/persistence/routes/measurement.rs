//! How closely each member follows its route's representative, and in which
//! direction, measured a chunk of members at a time.

use super::*;

/// The direction of `track` against `representative`, judged by the same
/// endpoint rule the grouping applies to signatures, so a member the grouping
/// never compared against the representative still gets a measured direction.
fn endpoint_direction(
    track: &[GpsPoint],
    representative: &[GpsPoint],
    endpoint_threshold: f64,
) -> Direction {
    let signature = |points: &[GpsPoint]| {
        let (start, end) = (points[0], points[points.len() - 1]);
        let bounds = tracematch::Bounds::from_points(&[start, end]).unwrap();
        tracematch::RouteSignature {
            activity_id: String::new(),
            points: vec![start, end],
            total_distance: 0.0,
            start_point: start,
            end_point: end,
            bounds,
            center: bounds.center(),
        }
    };
    tracematch::matching::determine_direction_by_endpoints(
        &signature(track),
        &signature(representative),
        endpoint_threshold,
    )
}

/// The direction stored for a member: `Partial` under the partial threshold,
/// otherwise the endpoint direction.
pub(super) fn direction_for_percentage(
    percentage: f64,
    endpoint_direction: Direction,
) -> Direction {
    if percentage < tracematch::PARTIAL_MATCH_PERCENTAGE {
        Direction::Partial
    } else {
        endpoint_direction
    }
}

/// The routes of `groups` whose match percentages a regroup measures again.
///
/// A stored percentage was measured from one member's track against one
/// representative's track, so it stands while its route keeps the members and
/// representative it had in `previous` and none of their tracks is in
/// `moved_tracks`. A route `previous` does not hold is owed, and so is one with a
/// member `held` has no row for, or only the zero row both backfills write
/// before anything is measured. A caller whose match rule changed passes no
/// `previous`, since every percentage was measured under the old thresholds.
pub(in crate::persistence) fn groups_owing_measurement(
    previous: &[RouteGroup],
    groups: &[RouteGroup],
    held: &HashMap<String, Vec<ActivityMatchInfo>>,
    moved_tracks: &HashSet<String>,
) -> HashSet<String> {
    let previous: HashMap<&str, &RouteGroup> = previous
        .iter()
        .map(|group| (group.group_id.as_str(), group))
        .collect();
    let members =
        |group: &RouteGroup| -> HashSet<String> { group.activity_ids.iter().cloned().collect() };
    groups
        .iter()
        .filter(|group| {
            let Some(before) = previous.get(group.group_id.as_str()) else {
                return true;
            };
            let measured: HashMap<&str, f64> = held
                .get(&group.group_id)
                .into_iter()
                .flatten()
                .map(|m| (m.activity_id.as_str(), m.match_percentage))
                .collect();
            before.representative_id != group.representative_id
                || members(before) != members(group)
                || group.activity_ids.iter().any(|id| {
                    moved_tracks.contains(id)
                        || measured
                            .get(id.as_str())
                            .is_none_or(|percentage| *percentage == 0.0)
                })
        })
        .map(|group| group.group_id.clone())
        .collect()
}

/// What measuring one route's members cost, for the log lines.
#[derive(Default)]
pub(super) struct GroupMeasurement {
    pub(super) tracks_loaded: usize,
    pub(super) points_loaded: usize,
    pub(super) pairs: usize,
    /// The most tracks held at once: the representative and one chunk.
    pub(super) peak_tracks_held: usize,
}

/// One member's measured match against the representative: its id, the average
/// minimum distance both ways, its length, and its direction.
pub(super) type MemberMeasurement = (String, f64, usize, Direction);

/// Members loaded and compared together. A route's pass holds the
/// representative, its index and one chunk of members, whatever the route's size.
pub(super) const MEASURE_CHUNK: usize = 8;

/// Measures the members of one route other than `representative_id` against
/// the representative, only those in `only` when it is given. A route with no
/// such member loads no track. Otherwise the representative is loaded and
/// indexed once, members are loaded a chunk at a time, and each chunk's pairs
/// run in parallel before the chunk drops.
pub(super) fn measure_group(
    representative_id: &str,
    members: &[String],
    only: Option<&HashSet<String>>,
    load_track: &impl Fn(&str) -> Option<Vec<GpsPoint>>,
    match_config: &tracematch::MatchConfig,
) -> (Vec<MemberMeasurement>, GroupMeasurement) {
    use crate::sections::track_index::TrackIndex;
    use rayon::prelude::*;

    let mut stats = GroupMeasurement::default();
    let to_measure: Vec<&String> = members
        .iter()
        .filter(|id| id.as_str() != representative_id)
        .filter(|id| only.is_none_or(|ids| ids.contains(id.as_str())))
        .collect();
    if to_measure.is_empty() {
        return (Vec::new(), stats);
    }
    let Some(rep_track) = load_track(representative_id).filter(|t| t.len() >= 2) else {
        return (Vec::new(), stats);
    };
    stats.tracks_loaded += 1;
    stats.points_loaded += rep_track.len();
    let rep_index = TrackIndex::new(Arc::new(rep_track));

    let mut results = Vec::new();
    for chunk in to_measure.chunks(MEASURE_CHUNK) {
        let mut loaded: Vec<(&String, Arc<Vec<GpsPoint>>)> = Vec::new();
        for id in chunk {
            if let Some(track) = load_track(id).filter(|t| t.len() >= 2) {
                stats.tracks_loaded += 1;
                stats.points_loaded += track.len();
                loaded.push((id, Arc::new(track)));
            }
        }
        stats.pairs += loaded.len();
        stats.peak_tracks_held = stats.peak_tracks_held.max(1 + loaded.len());
        let measured: Vec<MemberMeasurement> = loaded
            .par_iter()
            .map(|(id, activity_track)| {
                let rep_points = rep_index.points();
                let amd_1_to_2 = rep_index.average_min_distance_from(activity_track);
                let amd_2_to_1 = TrackIndex::new(Arc::clone(activity_track))
                    .average_min_distance_from(rep_points);
                (
                    (*id).clone(),
                    (amd_1_to_2 + amd_2_to_1) / 2.0,
                    activity_track.len(),
                    endpoint_direction(activity_track, rep_points, match_config.endpoint_threshold),
                )
            })
            .collect();
        results.extend(measured);
    }
    (results, stats)
}

/// The members of `group` whose percentage a regroup measures again, or `None`
/// when the whole route is owed. With the representative unchanged since
/// `previous`, a stored percentage and direction stand for a member whose track
/// has not moved and which holds a measured row, so only the rest are owed.
pub(super) fn members_owing_measurement(
    previous: &[RouteGroup],
    group: &RouteGroup,
    held: &HashMap<String, Vec<ActivityMatchInfo>>,
    moved_tracks: &HashSet<String>,
) -> Option<HashSet<String>> {
    let before = previous.iter().find(|p| p.group_id == group.group_id)?;
    if before.representative_id != group.representative_id {
        return None;
    }
    let measured: HashMap<&str, f64> = held
        .get(&group.group_id)
        .into_iter()
        .flatten()
        .map(|m| (m.activity_id.as_str(), m.match_percentage))
        .collect();
    Some(
        group
            .activity_ids
            .iter()
            .filter(|id| {
                moved_tracks.contains(*id)
                    || measured
                        .get(id.as_str())
                        .is_none_or(|percentage| *percentage == 0.0)
            })
            .cloned()
            .collect(),
    )
}

/// The member filter for every owed route: each route that keeps its
/// representative names only the members owed a measurement.
pub(in crate::persistence) fn owed_members(
    previous: &[RouteGroup],
    groups: &[RouteGroup],
    owed: &HashSet<String>,
    held: &HashMap<String, Vec<ActivityMatchInfo>>,
    moved_tracks: &HashSet<String>,
) -> HashMap<String, HashSet<String>> {
    groups
        .iter()
        .filter(|g| owed.contains(&g.group_id))
        .filter_map(|g| {
            members_owing_measurement(previous, g, held, moved_tracks)
                .map(|members| (g.group_id.clone(), members))
        })
        .collect()
}

/// Each member's match against its route's representative, measured on the
/// stored tracks rather than the simplified signatures. `seed` carries any
/// percentage already held. The direction is measured again against the
/// representative on every call, because a stored one belongs to whichever
/// representative it was measured against. Both regroup writers call this,
/// so the foreground and the worker cannot measure differently.
///
/// Routes are measured one at a time, so the tracks held at once are one
/// route's. `scope` narrows the work to the groups it names, and no track of
/// any other group is loaded; their percentages are returned as `seed` holds
/// them. `representative_override` measures against a representative other
/// than the stored one. `only_members` narrows an in-scope route to the
/// members it names, which keep every other row as `seed` holds it; a route
/// it does not name is measured whole.
pub(in crate::persistence) fn measure_match_percentages(
    groups: &[RouteGroup],
    seed: &HashMap<String, Vec<ActivityMatchInfo>>,
    match_config: &tracematch::MatchConfig,
    load_track: impl Fn(&str) -> Option<Vec<GpsPoint>>,
    scope: Option<&HashSet<String>>,
    only_members: &HashMap<String, HashSet<String>>,
    representative_override: Option<&str>,
) -> HashMap<String, Vec<ActivityMatchInfo>> {
    use crate::matching::amd_to_percentage;
    use std::time::Instant;

    let func_start = Instant::now();

    let in_scope = |group: &RouteGroup| scope.is_none_or(|ids| ids.contains(&group.group_id));

    log::info!(
        "veloqrs: [PERF] recalculate_match_percentages: {} of {} groups, parallel AMD via rayon",
        groups.iter().filter(|g| in_scope(g)).count(),
        groups.len()
    );

    let mut calculated = seed.clone();
    let mut total = GroupMeasurement::default();
    let mut skipped_self = 0u32;

    for group in groups.iter().filter(|g| in_scope(g)) {
        let representative_id = representative_override.unwrap_or(&group.representative_id);
        if group.activity_ids.iter().any(|id| id == representative_id) {
            skipped_self += 1;
            let matches = calculated.entry(group.group_id.clone()).or_default();
            if let Some(info) = matches
                .iter_mut()
                .find(|m| m.activity_id == representative_id)
            {
                info.match_percentage = 100.0;
                // The representative is its own route's same direction, whatever
                // it was measured as against the representative before it.
                info.direction = Direction::Same;
            } else {
                matches.push(ActivityMatchInfo {
                    activity_id: representative_id.to_string(),
                    match_percentage: 100.0,
                    direction: Direction::Same,
                });
            }
        }

        let only = if representative_override.is_some() {
            None
        } else {
            only_members.get(&group.group_id)
        };
        let (results, stats) = measure_group(
            representative_id,
            &group.activity_ids,
            only,
            &load_track,
            match_config,
        );
        total.tracks_loaded += stats.tracks_loaded;
        total.points_loaded += stats.points_loaded;
        total.pairs += stats.pairs;

        let matches = calculated.entry(group.group_id.clone()).or_default();
        for (activity_id, avg_amd, activity_len, direction) in results {
            let new_percentage = amd_to_percentage(
                avg_amd,
                match_config.perfect_threshold,
                match_config.zero_threshold,
            );
            if let Some(match_info) = matches.iter_mut().find(|m| m.activity_id == activity_id) {
                log::debug!(
                    "veloqrs: recalc match % for {}: {:.1}% -> {:.1}% (AMD: {:.1}m, {} points)",
                    activity_id,
                    match_info.match_percentage,
                    new_percentage,
                    avg_amd,
                    activity_len
                );
                match_info.match_percentage = new_percentage;
                match_info.direction = direction_for_percentage(new_percentage, direction);
            } else {
                matches.push(ActivityMatchInfo {
                    activity_id,
                    match_percentage: new_percentage,
                    direction: direction_for_percentage(new_percentage, direction),
                });
            }
        }
    }

    log::info!(
        "[RUST: PERF] Track loading: {} tracks, {} total points",
        total.tracks_loaded,
        total.points_loaded
    );
    log::info!(
        "[RUST: PERF] AMD work: {} pairs computed ({} AMD calls), {} self-comparisons skipped",
        total.pairs,
        total.pairs * 2,
        skipped_self
    );
    log::info!(
        "[RUST: PERF] recalculate_match_percentages TOTAL: {}ms",
        func_start.elapsed().as_millis()
    );
    calculated
}
