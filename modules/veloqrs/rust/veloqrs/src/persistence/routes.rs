//! Route groups: loading, grouping, matching, representative routes, names.

use crate::persistence::schema_info;
use crate::persistence::sql::question_marks;
use crate::{ActivityMatchInfo, Bounds, Direction, GpsPoint, RouteGroup, RouteSignature};
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, Row, params, types::Type};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use super::record_restore::HELD_NUMBER_PREFIX;
use super::{GroupSummary, PersistentEngine, codec, get_route_word};

pub(crate) mod follower;

/// The engine-lock visit in which the groups were last announced, so a flag
/// cleared later in the same hold is not announced twice.
static GROUPS_ANNOUNCED_IN_HOLD: AtomicU64 = AtomicU64::new(u64::MAX);

/// `schema_info` key holding the digest of the match rule the stored groups
/// were made under.
pub(crate) const GROUPS_MATCH_RULE_KEY: &str = "groups_match_rule";

/// `schema_info` key holding the [`ROUTE_MATCHER_REVISION`] the stored
/// signatures were built under. Absent means revision 0.
pub(crate) const SIGNATURES_MATCHER_REVISION_KEY: &str = "signatures_matcher_revision";

/// Revision of the route matcher's code, bumped by hand whenever a change makes
/// the same track build a different signature, or the same two signatures pair
/// differently, with no [`tracematch::MatchConfig`] field moving.
///
/// It is folded into [`match_rule_digest`], so a bump reads as a changed rule
/// and both writers group the whole library again, and the stored signatures
/// are rebuilt from their tracks before that regroup. Revision 0 is the config
/// alone, which is the digest every group stamped before this constant carries.
pub(crate) const ROUTE_MATCHER_REVISION: u32 = 2;

/// Share of the travelled line within the active match rule's near-route distance.
pub(crate) fn live_overlap_percentage(
    track: &[GpsPoint],
    route: &[GpsPoint],
    config: &tracematch::MatchConfig,
) -> f64 {
    use rstar::{AABB, RTree};
    use tracematch::geo_utils::haversine_distance;
    use tracematch::matching::{amd_to_percentage, calculate_route_distance, resample_route};

    if track.len() < 2 || route.len() < 2 {
        return 0.0;
    }
    let sample = |points: &[GpsPoint]| {
        let count = ((calculate_route_distance(points) / 20.0).ceil() as usize + 1).clamp(2, 2000);
        resample_route(points, count)
    };
    let track = sample(track);
    let route = sample(route);
    let index = RTree::bulk_load(route.iter().map(|p| [p.latitude, p.longitude]).collect());
    let score: f64 = track
        .iter()
        .map(|point| {
            let lat_delta = config.zero_threshold / 110_000.0;
            let lon_delta = config.zero_threshold
                / (110_000.0 * point.latitude.to_radians().cos().abs().max(0.01));
            let bounds = AABB::from_corners(
                [point.latitude - lat_delta, point.longitude - lon_delta],
                [point.latitude + lat_delta, point.longitude + lon_delta],
            );
            let distance = index
                .locate_in_envelope_intersecting(&bounds)
                .map(|candidate| {
                    haversine_distance(point, &GpsPoint::new(candidate[0], candidate[1]))
                })
                .fold(f64::INFINITY, f64::min);
            amd_to_percentage(distance, config.perfect_threshold, config.zero_threshold)
        })
        .sum();
    score / track.len() as f64
}

/// The rule a grouping is made under, as the text stored beside the groups.
pub(crate) fn match_rule_digest(config: &tracematch::MatchConfig) -> String {
    match_rule_digest_at(config, ROUTE_MATCHER_REVISION)
}

/// [`match_rule_digest`] under an explicit matcher revision.
pub(crate) fn match_rule_digest_at(config: &tracematch::MatchConfig, revision: u32) -> String {
    if revision == 0 {
        format!("{config:?}")
    } else {
        format!("{config:?}|matcher_revision={revision}")
    }
}

/// Record the rule the groups just written were made under. Called inside the
/// transaction that writes them, so the two commit or roll back together.
pub(crate) fn stamp_groups_match_rule(
    conn: &Connection,
    config: &tracematch::MatchConfig,
) -> SqlResult<()> {
    schema_info::set(conn, GROUPS_MATCH_RULE_KEY, &match_rule_digest(config))
}

/// Record a rule for groups that carry none, which are groups saved before the
/// rule was stamped. They are taken to have been made under `config`, by the
/// matcher of that time, which is revision 0.
pub(crate) fn stamp_groups_match_rule_if_absent(
    conn: &Connection,
    config: &tracematch::MatchConfig,
) -> SqlResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO schema_info (key, value) VALUES (?, ?)",
        params![GROUPS_MATCH_RULE_KEY, match_rule_digest_at(config, 0)],
    )
    .map(|_| ())
}

/// Record the stored signatures as built under the current matcher revision.
pub(crate) fn stamp_signatures_matcher_revision(conn: &Connection) -> SqlResult<()> {
    schema_info::set(
        conn,
        SIGNATURES_MATCHER_REVISION_KEY,
        &ROUTE_MATCHER_REVISION.to_string(),
    )
}

/// Record a library holding no signature as at the current matcher revision,
/// so a new library's first regroup rebuilds nothing.
pub(crate) fn stamp_signatures_matcher_revision_if_empty(conn: &Connection) -> SqlResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO schema_info (key, value)
         SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM signatures)",
        params![
            SIGNATURES_MATCHER_REVISION_KEY,
            ROUTE_MATCHER_REVISION.to_string()
        ],
    )
    .map(|_| ())
}

/// Whether the stored signatures were built by an earlier matcher revision.
/// No stamp is revision 0. An unreadable stamp counts as current: a rebuild
/// that cannot write would hold every regroup back.
pub(crate) fn signatures_behind_matcher(conn: &Connection) -> bool {
    match schema_info::get(conn, SIGNATURES_MATCHER_REVISION_KEY) {
        Ok(Some(stored)) => stored
            .parse::<u32>()
            .map_or(true, |revision| revision < ROUTE_MATCHER_REVISION),
        Ok(None) => true,
        Err(error) => {
            log::warn!("veloqrs: [signatures_matcher_revision] read failed: {error}");
            false
        }
    }
}

/// Rebuild every stored signature from its stored track under the current
/// matcher, then stamp the revision. Runs inside the caller's transaction, so
/// the stamp commits with every row it vouches for and a kill part-way leaves
/// the old rows and the old stamp for the next regroup to redo. A signature
/// whose track is missing, unreadable or now too short to build one stays as
/// it was. Answers how many rows it rewrote.
pub(crate) fn rebuild_signatures(
    conn: &Connection,
    config: &tracematch::MatchConfig,
) -> SqlResult<usize> {
    let ids: Vec<String> = conn
        .prepare("SELECT activity_id FROM signatures")?
        .query_map([], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    let mut rebuilt = 0;
    for id in &ids {
        let Some(blob) = codec::track_blob(conn, id)? else {
            continue;
        };
        let codec::TrackRead::Present(points) = codec::TrackRead::of_row(conn, id, &blob) else {
            continue;
        };
        if let Some(signature) = RouteSignature::from_points(id, &points, config) {
            super::activities::write_signature(conn, id, &signature)?;
            // The bounds and the drawn line are derived from the same stored
            // points, so a ride held from before they were is brought level.
            if let Some(bounds) = tracematch::Bounds::from_points(&points) {
                conn.execute(
                    "UPDATE activities SET min_lat = ?, max_lat = ?, min_lng = ?, max_lng = ?
                     WHERE id = ?",
                    rusqlite::params![
                        bounds.min_lat,
                        bounds.max_lat,
                        bounds.min_lng,
                        bounds.max_lng,
                        id
                    ],
                )?;
            }
            super::activity_lines::write(conn, id, &points)?;
            rebuilt += 1;
        }
    }
    stamp_signatures_matcher_revision(conn)?;
    Ok(rebuilt)
}

/// Build the signature of every stored track that has none, under `config`.
/// A ride that arrives with its track and no signature, as a restored one
/// does, then reads as a signature no route holds, and the next load owes the
/// library a regroup. A track too short or unreadable to build one is left
/// alone. Answers how many rows it wrote.
pub(crate) fn build_missing_signatures(
    conn: &Connection,
    config: &tracematch::MatchConfig,
) -> SqlResult<usize> {
    let ids: Vec<String> = conn
        .prepare(
            "SELECT g.activity_id FROM gps_tracks g
             WHERE NOT EXISTS (SELECT 1 FROM signatures s WHERE s.activity_id = g.activity_id)",
        )?
        .query_map([], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    let mut built = 0;
    for id in &ids {
        let Some(blob) = codec::track_blob(conn, id)? else {
            continue;
        };
        let codec::TrackRead::Present(points) = codec::TrackRead::of_row(conn, id, &blob) else {
            continue;
        };
        if let Some(signature) = RouteSignature::from_points(id, &points, config) {
            super::activities::write_signature(conn, id, &signature)?;
            built += 1;
        }
    }
    Ok(built)
}

/// Whether the stored groups were made under a rule other than `config`. Only
/// a full regroup re-evaluates pairs of activities already grouped, so a
/// changed rule rules out the incremental path. An unreadable stamp counts as
/// changed, since a full regroup is the safe side of that doubt.
pub(crate) fn groups_match_rule_changed(
    conn: &Connection,
    config: &tracematch::MatchConfig,
) -> bool {
    match schema_info::get(conn, GROUPS_MATCH_RULE_KEY) {
        Ok(Some(stored)) => stored != match_rule_digest(config),
        Ok(None) => false,
        Err(error) => {
            log::warn!("veloqrs: [groups_match_rule] read failed: {error}");
            true
        }
    }
}

fn has_ungrouped_usable_signature(conn: &Connection, groups: &[RouteGroup]) -> SqlResult<bool> {
    let members: HashSet<&str> = groups
        .iter()
        .flat_map(|group| group.activity_ids.iter().map(String::as_str))
        .collect();
    let mut stmt = conn.prepare("SELECT activity_id FROM signatures")?;
    let mut unmatched = false;
    let mut signed: HashSet<String> = HashSet::new();
    for row in stmt.query_map([], |row| row.get::<_, String>(0))? {
        let id = row?;
        if !members.contains(id.as_str()) {
            unmatched = true;
        }
        signed.insert(id);
    }
    // A member whose signature is gone was removed after the groups were
    // stored, so the stored group is stale.
    if members.iter().any(|member| !signed.contains(*member)) {
        return Ok(true);
    }
    if !unmatched {
        return Ok(false);
    }

    let (signatures, corrupt) = super::regroup::load_all_signatures(conn)?;
    if !super::sections::detection::pool_is_usable(signatures.len(), corrupt.len()) {
        return Ok(false);
    }
    Ok(signatures
        .iter()
        .any(|signature| !members.contains(signature.activity_id.as_str())))
}

#[cfg(test)]
#[path = "tests/route_decode.rs"]
mod route_decode_tests;

#[cfg(test)]
#[path = "tests/route_numbers.rs"]
mod route_number_tests;

pub(super) fn decode_activity_ids(
    row: &Row<'_>,
    group_id: &str,
    json_column: usize,
    blob_column: usize,
) -> SqlResult<Vec<String>> {
    if let Some(blob) = row.get::<_, Option<Vec<u8>>>(blob_column)? {
        return codec::deserialize(&blob).map_err(|error| {
            log::error!("route_groups id={group_id}: invalid activity_ids_blob: {error}");
            rusqlite::Error::FromSqlConversionFailure(
                blob_column,
                Type::Blob,
                Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, error)),
            )
        });
    }
    let json: String = row.get(json_column)?;
    serde_json::from_str(&json).map_err(|error| {
        log::error!("route_groups id={group_id}: invalid activity_ids: {error}");
        rusqlite::Error::FromSqlConversionFailure(json_column, Type::Text, Box::new(error))
    })
}

fn decode_group_bounds(row: &Row<'_>) -> SqlResult<Option<Bounds>> {
    Ok(
        match (
            row.get::<_, Option<f64>>(3)?,
            row.get::<_, Option<f64>>(4)?,
            row.get::<_, Option<f64>>(5)?,
            row.get::<_, Option<f64>>(6)?,
        ) {
            (Some(min_lat), Some(max_lat), Some(min_lng), Some(max_lng)) => Some(Bounds {
                min_lat,
                max_lat,
                min_lng,
                max_lng,
            }),
            _ => None,
        },
    )
}

fn decode_group_row(row: &Row<'_>) -> SqlResult<RouteGroup> {
    let group_id: String = row.get(0)?;
    let activity_ids = decode_activity_ids(row, &group_id, 2, 7)?;
    Ok(RouteGroup {
        group_id,
        representative_id: row.get(1)?,
        activity_ids,
        sport_type: String::new(),
        bounds: decode_group_bounds(row)?,
        custom_name: None,
        best_time: None,
        avg_time: None,
        best_pace: None,
        best_activity_id: None,
    })
}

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
pub(super) fn groups_owing_measurement(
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
struct GroupMeasurement {
    tracks_loaded: usize,
    points_loaded: usize,
    pairs: usize,
}

/// One member's measured match against the representative: its id, the average
/// minimum distance both ways, its length, and its direction.
type MemberMeasurement = (String, f64, usize, Direction);

/// Measures every member of one route other than `representative_id` against
/// the representative. A route with no such member loads no track. Otherwise
/// the representative is loaded and indexed once, each member is loaded on its
/// own, and the pairs run in parallel. Everything loaded drops on return, so a
/// regroup holds one route's tracks at a time rather than the library's.
fn measure_group(
    representative_id: &str,
    members: &[String],
    load_track: &impl Fn(&str) -> Option<Vec<GpsPoint>>,
    match_config: &tracematch::MatchConfig,
) -> (Vec<MemberMeasurement>, GroupMeasurement) {
    use crate::sections::track_index::TrackIndex;
    use rayon::prelude::*;

    let mut stats = GroupMeasurement::default();
    if members.iter().all(|id| id == representative_id) {
        return (Vec::new(), stats);
    }
    let Some(rep_track) = load_track(representative_id).filter(|t| t.len() >= 2) else {
        return (Vec::new(), stats);
    };
    stats.tracks_loaded += 1;
    stats.points_loaded += rep_track.len();
    let rep_index = TrackIndex::new(Arc::new(rep_track));

    let mut loaded: Vec<(&String, Arc<Vec<GpsPoint>>)> = Vec::new();
    for id in members.iter().filter(|id| *id != representative_id) {
        if let Some(track) = load_track(id).filter(|t| t.len() >= 2) {
            stats.tracks_loaded += 1;
            stats.points_loaded += track.len();
            loaded.push((id, Arc::new(track)));
        }
    }
    stats.pairs = loaded.len();

    let results = loaded
        .par_iter()
        .map(|(id, activity_track)| {
            let rep_points = rep_index.points();
            let amd_1_to_2 = rep_index.average_min_distance_from(activity_track);
            let amd_2_to_1 =
                TrackIndex::new(Arc::clone(activity_track)).average_min_distance_from(rep_points);
            (
                (*id).clone(),
                (amd_1_to_2 + amd_2_to_1) / 2.0,
                activity_track.len(),
                endpoint_direction(activity_track, rep_points, match_config.endpoint_threshold),
            )
        })
        .collect();
    (results, stats)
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
/// than the stored one.
pub(super) fn measure_match_percentages(
    groups: &[RouteGroup],
    seed: &HashMap<String, Vec<ActivityMatchInfo>>,
    match_config: &tracematch::MatchConfig,
    load_track: impl Fn(&str) -> Option<Vec<GpsPoint>>,
    scope: Option<&HashSet<String>>,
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
            } else {
                matches.push(ActivityMatchInfo {
                    activity_id: representative_id.to_string(),
                    match_percentage: 100.0,
                    direction: Direction::Same,
                });
            }
        }

        let (results, stats) = measure_group(
            representative_id,
            &group.activity_ids,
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

/// Load route groups for a worker with its own database connection.
pub(super) fn load_groups_from_db(conn: &Connection) -> Vec<RouteGroup> {
    let mut stmt = match conn.prepare(
        "SELECT id, representative_id, activity_ids,
                bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                activity_ids_blob FROM route_groups",
    ) {
        Ok(stmt) => stmt,
        Err(error) => {
            log::warn!("route_groups: failed to prepare worker query: {error}");
            return Vec::new();
        }
    };
    match stmt.query_map([], decode_group_row) {
        Ok(rows) => rows
            .filter_map(|row| match row {
                Ok(group) => Some(group),
                Err(error) => {
                    log::warn!("Skipping malformed row during group loading: {error}");
                    None
                }
            })
            .collect(),
        Err(error) => {
            log::warn!("route_groups: failed to query worker rows: {error}");
            Vec::new()
        }
    }
}
#[cfg(test)]
#[path = "tests/route_match_percentages.rs"]
mod match_percentage_regressions;

#[cfg(test)]
#[path = "tests/route_measurement_scope.rs"]
mod measurement_scope_tests;

#[cfg(test)]
#[path = "tests/live_route_overlap.rs"]
mod live_route_overlap_tests;

#[cfg(test)]
#[path = "tests/route_follower.rs"]
mod route_follower_tests;

#[cfg(test)]
#[path = "tests/regroup_on_reopen.rs"]
mod regroup_on_reopen_tests;

#[cfg(test)]
#[path = "tests/matcher_revision_upgrade.rs"]
mod matcher_revision_upgrade_tests;

/// Insert route groups into an emptied `route_groups`, the one writer of its
/// rows. Every row carries its member count, which the size tally's triggers
/// and the route list's paged read key on: a row without one sends every list
/// read back to decoding each group's members.
pub(super) fn insert_route_groups<'a>(
    conn: &Connection,
    groups: impl IntoIterator<Item = &'a RouteGroup>,
) -> SqlResult<()> {
    // Dual-write: JSON for backward compatibility, blob for fast reads.
    let mut stmt = conn.prepare(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                                   bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                                   activity_count, activity_ids_blob)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )?;
    for group in groups {
        let activity_ids_json = serde_json::to_string(&group.activity_ids)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        let activity_ids_blob = codec::serialize(&group.activity_ids).ok();
        stmt.execute(params![
            group.group_id,
            group.representative_id,
            activity_ids_json,
            "",
            group.bounds.map(|b| b.min_lat),
            group.bounds.map(|b| b.max_lat),
            group.bounds.map(|b| b.min_lng),
            group.bounds.map(|b| b.max_lng),
            group.activity_ids.len() as u32,
            activity_ids_blob,
        ])?;
    }
    Ok(())
}

/// Replace the stored route catalogue with `groups`, inside the caller's
/// transaction: the groups, the athlete's representative choices, the names of
/// dissolved routes, the route numbers, the match rows, the registry and the
/// rule the groups were made under. Both group writers save through this, so a
/// regroup stores the same rows whichever of them ran it.
pub(super) fn write_group_catalogue(
    conn: &Connection,
    groups: &[RouteGroup],
    identity: &super::route_identity::RouteIdentity,
    matches: &HashMap<String, Vec<ActivityMatchInfo>>,
    match_config: &tracematch::MatchConfig,
) -> SqlResult<()> {
    let chosen = chosen_representatives(conn)?;
    // An excluded match row is the athlete taking one attempt out of a route,
    // the one record among the match rows, so it rides across for every pair
    // that survives.
    let excluded: Vec<(String, String)> = {
        let mut stmt =
            conn.prepare("SELECT route_id, activity_id FROM activity_matches WHERE excluded = 1")?;
        stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<SqlResult<_>>()?
    };
    conn.execute("DELETE FROM route_groups", [])?;
    conn.execute("DELETE FROM activity_matches", [])?;

    let mut sorted: Vec<&RouteGroup> = groups.iter().collect();
    sorted.sort_by(|a, b| mint_order(a, b));
    insert_route_groups(conn, sorted)?;
    mark_chosen_representatives(conn, &chosen)?;

    // A name outlives its route only while the id survives. The remap keeps that
    // id, so this drops only the names of routes the regroup actually dissolved,
    // and a later mint that reissues the id does not inherit it.
    let live: HashSet<&str> = groups.iter().map(|g| g.group_id.as_str()).collect();
    let named: Vec<String> = {
        let mut stmt = conn.prepare("SELECT route_id FROM route_names")?;
        stmt.query_map([], |row| row.get(0))?
            .collect::<SqlResult<_>>()?
    };
    let mut delete_name = conn.prepare("DELETE FROM route_names WHERE route_id = ?")?;
    for id in named.iter().filter(|id| !live.contains(id.as_str())) {
        delete_name.execute(params![id])?;
    }
    drop(delete_name);
    mint_route_numbers(conn, groups)?;

    // A match row is written only for a member of its route: a held map can
    // still carry an activity that left a route whose id survived, and every
    // reader of the rows takes them as membership.
    let mut insert = conn.prepare(
        "INSERT OR IGNORE INTO activity_matches (route_id, activity_id, match_percentage, direction)
         VALUES (?, ?, ?, ?)",
    )?;
    for group in groups {
        let members: HashSet<&str> = group.activity_ids.iter().map(|s| s.as_str()).collect();
        for m in matches.get(&group.group_id).into_iter().flatten() {
            if members.contains(m.activity_id.as_str()) {
                insert.execute(params![
                    group.group_id,
                    m.activity_id,
                    m.match_percentage,
                    m.direction.to_string(),
                ])?;
            }
        }
        // A member the grouping reported no pair for, or whose track is unreadable.
        for id in &group.activity_ids {
            insert.execute(params![group.group_id, id, 0.0f64, "same"])?;
        }
    }
    drop(insert);
    let mut exclude = conn.prepare(
        "UPDATE activity_matches SET excluded = 1 WHERE route_id = ? AND activity_id = ?",
    )?;
    for (route_id, activity_id) in &excluded {
        exclude.execute(params![route_id, activity_id])?;
    }
    drop(exclude);

    super::route_identity::write_identity(conn, identity)?;
    stamp_groups_match_rule(conn, match_config)
}

/// Each route whose representative the athlete chose, with that representative.
/// A writer that deletes and reinserts the groups reads this first and hands it
/// to [`mark_chosen_representatives`] after.
pub(super) fn chosen_representatives(conn: &Connection) -> SqlResult<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT id, representative_id FROM route_groups WHERE representative_chosen = 1",
    )?;
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

/// The routes a regroup carries the representative of: those whose
/// representative the athlete chose. Every other representative is the
/// grouping's own pick and is made again. When the record cannot be read,
/// every route in `prior` keeps its representative, so no choice is lost.
pub(super) fn routes_keeping_representative(
    conn: &Connection,
    prior: &[RouteGroup],
) -> HashSet<String> {
    match chosen_representatives(conn) {
        Ok(chosen) => chosen.into_iter().map(|(id, _)| id).collect(),
        Err(error) => {
            log::warn!("route_groups: chosen representatives unread, keeping every one: {error}");
            prior.iter().map(|group| group.group_id.clone()).collect()
        }
    }
}

/// `groups` as the incremental grouping takes them. It keeps an existing
/// group's representative while that is still a member, matched by group id,
/// so a representative the athlete did not choose is cleared and the grouping
/// makes its own pick there.
pub(super) fn groups_keeping_chosen_representatives(
    groups: &[RouteGroup],
    chosen: &HashSet<String>,
) -> Vec<RouteGroup> {
    groups
        .iter()
        .map(|group| {
            let mut group = group.clone();
            if !chosen.contains(&group.group_id) {
                group.representative_id.clear();
            }
            group
        })
        .collect()
}

/// The stored groups with every member that has no signature in the live pool
/// taken out, and the groups that leaves empty dropped. An activity removed
/// since the groups were written is still listed in them, and an incremental
/// regroup seeds from every listed id: the removed ride would stay in its
/// route, and stay its representative, until the next full regroup. A
/// representative that left is cleared so the grouping picks another.
pub(super) fn groups_of_live_members(
    groups: &[RouteGroup],
    live: &HashSet<&str>,
) -> Vec<RouteGroup> {
    groups
        .iter()
        .filter_map(|group| {
            let mut group = group.clone();
            group.activity_ids.retain(|id| live.contains(id.as_str()));
            if group.activity_ids.is_empty() {
                return None;
            }
            if !live.contains(group.representative_id.as_str()) {
                group.representative_id.clear();
            }
            Some(group)
        })
        .collect()
}

/// Record again each choice in `chosen` whose route, rewritten, still holds the
/// chosen representative. A route the regroup dissolved, or one whose chosen
/// representative left it, keeps no record.
pub(super) fn mark_chosen_representatives(
    conn: &Connection,
    chosen: &[(String, String)],
) -> SqlResult<()> {
    let mut mark = conn.prepare(
        "UPDATE route_groups SET representative_chosen = 1
         WHERE id = ? AND representative_id = ?",
    )?;
    for (route_id, representative_id) in chosen {
        mark.execute(params![route_id, representative_id])?;
    }
    Ok(())
}

/// The ride that completed `group` when its rides arrive in date order: the
/// second earliest member, by start date then id, or the only one of a group
/// of one. `None` when no member has a stored start date.
fn formation_key(conn: &Connection, group: &RouteGroup) -> Option<(i64, String)> {
    let mut stmt = conn
        .prepare_cached("SELECT start_date FROM activities WHERE id = ?1")
        .ok()?;
    let mut dated: Vec<(i64, &String)> = group
        .activity_ids
        .iter()
        .filter_map(|id| {
            stmt.query_row([id], |row| row.get::<_, Option<i64>>(0))
                .ok()
                .flatten()
                .map(|date| (date, id))
        })
        .collect();
    dated.sort();
    let (date, id) = dated.get(1).or_else(|| dated.first())?;
    Some((*date, (*id).clone()))
}

/// The order route numbers are handed out in: the order the groups would have
/// formed had their rides arrived one at a time in date order, so one batch
/// and the same rides a few at a time number alike. A group with no dated
/// member goes last, and the most activities then the id close each tie, so
/// two runs number the same way.
fn formation_order(
    a: (&RouteGroup, &Option<(i64, String)>),
    b: (&RouteGroup, &Option<(i64, String)>),
) -> std::cmp::Ordering {
    (a.1.is_none(), a.1)
        .cmp(&(b.1.is_none(), b.1))
        .then_with(|| mint_order(a.0, b.0))
}

/// The order the route rows are written in: most activities first, the id
/// closing it so two groups tied on the count do not swap places between
/// runs.
fn mint_order(a: &tracematch::RouteGroup, b: &tracematch::RouteGroup) -> std::cmp::Ordering {
    b.activity_ids
        .len()
        .cmp(&a.activity_ids.len())
        .then_with(|| a.group_id.cmp(&b.group_id))
}

/// The route word of every shipped language. A released build stored a minted
/// label in `route_names` in whichever of these was current at the time.
const SHIPPED_ROUTE_WORDS: [&str; 10] = [
    "Route",
    "Strecke",
    "Rute",
    "Ruta",
    "Trasa",
    "Rota",
    "Percorso",
    "Itinéraire",
    "ルート",
    "路线",
];

/// The number a stored name shows, when it reads as a route word and a
/// number, bare or behind a sport as released builds once minted it.
fn label_number(name: &str, route_word: &str) -> Option<u32> {
    let (label, digits) = name.rsplit_once(' ')?;
    let number: u32 = digits.parse().ok().filter(|n: &u32| *n > 0)?;
    if number.to_string() != digits {
        return None;
    }
    let word = label.rsplit_once(' ').map_or(label, |(sport, word)| {
        let sports = [
            "Ride",
            "Run",
            "Hike",
            "Walk",
            "Swim",
            "VirtualRide",
            "VirtualRun",
        ];
        if sports.contains(&sport) { word } else { label }
    });
    (word == route_word || SHIPPED_ROUTE_WORDS.contains(&word)).then_some(number)
}

fn stored_route_names(conn: &Connection) -> SqlResult<HashMap<String, String>> {
    let mut stmt = conn.prepare("SELECT route_id, custom_name FROM route_names")?;
    Ok(stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .filter_map(|row| match row {
            Ok(name) => Some(name),
            Err(error) => {
                log::warn!("Skipping malformed route name: {error:?}");
                None
            }
        })
        .collect())
}

pub(super) fn stored_route_numbers(conn: &Connection) -> SqlResult<HashMap<String, u32>> {
    let mut stmt = conn.prepare("SELECT route_id, number FROM route_numbers")?;
    Ok(stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .filter_map(|row| match row {
            Ok(number) => Some(number),
            Err(error) => {
                log::warn!("Skipping malformed route number: {error:?}");
                None
            }
        })
        .collect())
}

/// Why `set_route_name` changed nothing.
#[derive(Debug, PartialEq, Eq)]
pub enum RouteNameError {
    /// Another route is already shown under the name.
    Taken(String),
    Failed(String),
}

impl From<rusqlite::Error> for RouteNameError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Failed(error.to_string())
    }
}

impl std::fmt::Display for RouteNameError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Taken(name) => write!(f, "Another route is already named {name}"),
            Self::Failed(msg) => f.write_str(msg),
        }
    }
}

/// The label a route with no typed name is shown under.
fn numbered_label(route_word: &str, number: u32) -> String {
    format!("{route_word} {number}")
}

/// The name every route is shown under: the one the athlete typed, otherwise
/// its number behind `route_word`.
fn route_display_names(conn: &Connection, route_word: &str) -> SqlResult<HashMap<String, String>> {
    let mut names = stored_route_names(conn)?;
    for (route_id, number) in stored_route_numbers(conn)? {
        if route_id.starts_with(HELD_NUMBER_PREFIX) || names.contains_key(&route_id) {
            continue;
        }
        names.insert(route_id, numbered_label(route_word, number));
    }
    Ok(names)
}

/// `route_display_names` for `ids` alone, so a page of the list reads the
/// names it shows and not every route's.
fn route_display_names_for(
    conn: &Connection,
    route_word: &str,
    ids: &[&str],
) -> SqlResult<HashMap<String, String>> {
    let mut names = HashMap::new();
    let mut numbers = Vec::new();
    for chunk in ids.chunks(500) {
        let marks = question_marks(chunk.len());
        let bound = rusqlite::params_from_iter(chunk.iter());
        let mut stmt = conn.prepare(&format!(
            "SELECT route_id, custom_name FROM route_names WHERE route_id IN ({marks})"
        ))?;
        for row in stmt.query_map(bound, |row| Ok((row.get(0)?, row.get(1)?)))? {
            let (id, name): (String, String) = row?;
            names.insert(id, name);
        }
        let bound = rusqlite::params_from_iter(chunk.iter());
        let mut stmt = conn.prepare(&format!(
            "SELECT route_id, number FROM route_numbers WHERE route_id IN ({marks})"
        ))?;
        for row in stmt.query_map(bound, |row| Ok((row.get(0)?, row.get(1)?)))? {
            numbers.push(row?);
        }
    }
    for (route_id, number) in numbers {
        let route_id: String = route_id;
        if route_id.starts_with(HELD_NUMBER_PREFIX) || names.contains_key(&route_id) {
            continue;
        }
        names.insert(route_id, numbered_label(route_word, number));
    }
    Ok(names)
}

/// Give every group without a number one, within the caller's transaction.
/// A number stays with its route id when the group leaves, so a number is
/// never reissued to other ground and a group that returns keeps its own. A
/// number held for a restored route whose rides are not grouped here yet stays
/// held the same way.
///
/// A group whose stored name reads as a route word and a number holds that
/// number first when it is free, so a label kept from a released build never
/// shows beside an unnamed route minted to the same number. Every other group
/// takes the lowest number no route has held and no stored name shows, in
/// the order the groups would have formed had their rides arrived in date
/// order (`formation_order`). A restore lays names onto routes already numbered, so
/// a name's number is not always the one its own route holds.
pub(super) fn mint_route_numbers(conn: &Connection, groups: &[RouteGroup]) -> SqlResult<()> {
    let numbers = stored_route_numbers(conn)?;
    let names = stored_route_names(conn)?;
    let route_word = get_route_word();
    let mut taken: HashSet<u32> = numbers.values().copied().collect();
    let mut unnumbered: Vec<&RouteGroup> = groups
        .iter()
        .filter(|group| !numbers.contains_key(&group.group_id))
        .collect();
    let formed: HashMap<&str, Option<(i64, String)>> = unnumbered
        .iter()
        .map(|group| (group.group_id.as_str(), formation_key(conn, group)))
        .collect();
    unnumbered.sort_by(|a, b| {
        formation_order(
            (a, &formed[a.group_id.as_str()]),
            (b, &formed[b.group_id.as_str()]),
        )
    });

    let mut insert = conn.prepare("INSERT INTO route_numbers (route_id, number) VALUES (?, ?)")?;
    let mut rest = Vec::new();
    for group in unnumbered {
        let kept = names
            .get(&group.group_id)
            .and_then(|name| label_number(name, &route_word));
        match kept {
            Some(number) if taken.insert(number) => {
                insert.execute(params![group.group_id, number])?;
            }
            _ => rest.push(group),
        }
    }
    let shown: HashSet<u32> = names
        .values()
        .filter_map(|name| label_number(name, &route_word))
        .collect();
    let mut candidate = 1;
    for group in rest {
        while taken.contains(&candidate) || shown.contains(&candidate) {
            candidate += 1;
        }
        insert.execute(params![group.group_id, candidate])?;
        taken.insert(candidate);
    }
    Ok(())
}

#[cfg(test)]
type RepresentativeWriteHook = Box<dyn FnOnce() + Send>;

#[cfg(test)]
static BEFORE_REPRESENTATIVE_WRITE: std::sync::Mutex<Option<RepresentativeWriteHook>> =
    std::sync::Mutex::new(None);

/// Run `hook` once, at the next representative write, before its transaction
/// opens and after the choice has followed the database.
#[cfg(test)]
pub(crate) fn before_next_representative_write(hook: impl FnOnce() + Send + 'static) {
    *BEFORE_REPRESENTATIVE_WRITE.lock().unwrap() = Some(Box::new(hook));
}

impl PersistentEngine {
    // ========================================================================
    // Loading
    // ========================================================================

    /// Load route groups from database. A load that fails leaves the list
    /// the engine already holds.
    pub(super) fn load_groups(&mut self) -> SqlResult<()> {
        let held = std::mem::take(&mut self.groups);
        let loaded = self.read_groups();
        if loaded.is_err() {
            self.groups = held;
        }
        loaded
    }

    fn read_groups(&mut self) -> SqlResult<()> {
        // Before the rows: a commit landing between the two reads then leaves
        // this engine on newer groups under an older generation, which costs a
        // background regroup its write, never the other way about.
        self.group_generation = super::route_identity::read_group_generation(&self.db)?;

        // Scope the statement to release the borrow before load_route_names
        {
            let mut stmt = self.db.prepare(
                "SELECT id, representative_id, activity_ids,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                        activity_ids_blob
                 FROM route_groups",
            )?;

            self.groups = stmt
                .query_map([], decode_group_row)?
                .filter_map(|r| match r {
                    Ok(v) => Some(v),
                    Err(e) => {
                        log::warn!("Skipping malformed row during group loading: {:?}", e);
                        None
                    }
                })
                .collect();
        }

        // Load custom names and apply to groups
        self.load_route_names()?;

        // Load activity matches
        self.load_activity_matches()?;

        // If we have groups but no match info, force recompute to populate match percentages
        // This handles databases created before match percentage tracking was added
        let groups_count = self.groups.len();
        let matches_count = self.activity_matches.len();
        log::info!(
            "veloqrs: load_groups: {} groups, {} activity_matches entries",
            groups_count,
            matches_count
        );

        if !self.groups.is_empty() && self.activity_matches.is_empty() {
            log::info!(
                "veloqrs: Forcing groups recompute: groups exist but activity_matches is empty"
            );
            self.set_groups_dirty(true);
        } else if groups_match_rule_changed(&self.db, &self.match_config) {
            log::info!(
                "veloqrs: Forcing groups recompute: the match rule changed since they were made"
            );
            self.set_groups_dirty(true);
        } else if has_ungrouped_usable_signature(&self.db, &self.groups)? {
            if !self.groups_dirty {
                self.set_groups_dirty(true);
            }
        } else {
            self.set_groups_dirty(false);
        }

        // The stamps and the backfill are this pass's writes and share one
        // transaction. Each statement otherwise commits on its own, and most of
        // them change nothing, so a library paid one commit per member at every
        // launch and every adopt. Each is idempotent: a pass that rolls back is
        // made again by the next load.
        //
        // Backfill: ensure every group member has an activity_matches DB entry.
        // The grouping algorithm uses Union-Find which adds members transitively,
        // but only records match info for directly compared pairs.
        //
        // One prepared insert per member, not a probe and an insert. The key is
        // `(route_id, activity_id)`, so `OR IGNORE` leaves a row that already
        // carries a real percentage exactly where it was, and `changes()` is
        // the count the probe used to produce. This runs at launch and again
        // after every apply.
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        if !self.groups.is_empty() {
            stamp_groups_match_rule_if_absent(&tx, &self.match_config)?;
        }
        stamp_signatures_matcher_revision_if_empty(&tx)?;
        let mut backfilled = 0u32;
        if let Ok(mut stmt) = tx.prepare(
            "INSERT OR IGNORE INTO activity_matches (route_id, activity_id, match_percentage, direction)
             VALUES (?, ?, 0.0, 'same')",
        ) {
            for group in &self.groups {
                for activity_id in &group.activity_ids {
                    backfilled += stmt
                        .execute(rusqlite::params![&group.group_id, activity_id])
                        .unwrap_or(0) as u32;
                }
            }
        }
        tx.commit()?;
        if backfilled > 0 {
            // Reload matches to include the new entries
            self.load_activity_matches()?;
            log::info!(
                "veloqrs: Backfilled {} missing activity_matches entries from group member lists",
                backfilled
            );
        }

        // One-time migration: compute real AMD-based match percentages for
        // databases where all values are 0.0 (pre-fix data). Gated by a
        // schema_info flag so it runs exactly once per install.
        let already_migrated = schema_info::get(&self.db, "match_pct_backfilled_v1")
            .ok()
            .flatten()
            .is_some();

        if !already_migrated && !self.activity_matches.is_empty() {
            let rep_ids: std::collections::HashSet<&str> = self
                .groups
                .iter()
                .map(|g| g.representative_id.as_str())
                .collect();

            let has_any_nonzero = self
                .activity_matches
                .values()
                .flat_map(|matches| matches.iter())
                .any(|m| !rep_ids.contains(m.activity_id.as_str()) && m.match_percentage > 0.0);

            if !has_any_nonzero {
                log::info!(
                    "veloqrs: [migration] All non-representative match percentages are 0.0, \
                     running one-time AMD recalculation"
                );
                self.activity_matches = self.recalculate_match_percentages_from_tracks(None, None);
                match self.persist_match_percentages(None) {
                    Ok(()) => {
                        let _ = schema_info::set(&self.db, "match_pct_backfilled_v1", "1");
                    }
                    Err(e) => {
                        log::error!(
                            "veloqrs: [migration] Failed to persist match percentages: {}",
                            e
                        );
                    }
                }
            } else {
                let _ = schema_info::set(&self.db, "match_pct_backfilled_v1", "1");
            }
        }

        Ok(())
    }

    /// Number any group that has no number yet, then put every group's
    /// shown name on it.
    fn load_route_names(&mut self) -> SqlResult<()> {
        mint_route_numbers(&self.db, &self.groups)?;
        self.apply_route_names()
    }

    /// Put each group's shown name on the in-memory groups, in the current
    /// route word, and drop cached groups that carry the previous one.
    pub(crate) fn apply_route_names(&mut self) -> SqlResult<()> {
        let route_word = get_route_word();
        let names = route_display_names(&self.db, &route_word)?;
        for group in &mut self.groups {
            group.custom_name = names.get(&group.group_id).cloned();
        }
        self.route_names_word = route_word;
        Ok(())
    }

    // ========================================================================
    // Route Groups
    // ========================================================================

    /// How tightly rides group into routes, and the two settings rows behind
    /// it, in one place.
    ///
    /// The grouping is recomputed only when `groups_dirty` is set, and until
    /// this existed that flag was set by the activity ingestion paths alone.
    /// So the rule could change and the groups it made would stand until an
    /// unrelated import happened to dirty them. Guarded on equality for the
    /// same reason `set_section_config` is: re-sending the value already held
    /// is not a reason to regroup a whole library.
    pub fn set_match_strictness(
        &mut self,
        min_match_pct: f64,
        endpoint_threshold: f64,
    ) -> SqlResult<()> {
        if self.match_config.min_match_percentage == min_match_pct
            && self.match_config.endpoint_threshold == endpoint_threshold
        {
            return Ok(());
        }
        // Both rows go in one transaction and the rule is adopted only after
        // it commits, so memory and disk never differ and a failed write
        // leaves the rule and the groups as they were.
        let rows = [
            (
                crate::persistence::settings_keys::MATCH_MIN_MATCH_PCT.to_string(),
                min_match_pct.to_string(),
            ),
            (
                crate::persistence::settings_keys::MATCH_ENDPOINT_THRESHOLD.to_string(),
                endpoint_threshold.to_string(),
            ),
        ];
        self.set_settings(&rows)?;
        self.adopt_match_strictness(min_match_pct, endpoint_threshold);
        Ok(())
    }

    /// Put a strictness into effect in memory, for every path that changes
    /// it: the setter and a restored record. Answers whether it differed from
    /// the one in force; an equal one changes nothing.
    pub(crate) fn adopt_match_strictness(
        &mut self,
        min_match_pct: f64,
        endpoint_threshold: f64,
    ) -> bool {
        if self.match_config.min_match_percentage == min_match_pct
            && self.match_config.endpoint_threshold == endpoint_threshold
        {
            return false;
        }
        // Groups from before the rule was stamped were made under the rule
        // being replaced, and that has to be on record before it goes.
        if let Err(e) = stamp_groups_match_rule_if_absent(&self.db, &self.match_config) {
            log::warn!("veloqrs: [adopt_match_strictness] stamp failed: {}", e);
        }
        self.match_config.min_match_percentage = min_match_pct;
        self.match_config.endpoint_threshold = endpoint_threshold;
        self.set_groups_dirty(true);
        true
    }

    /// The strictness in force, as `(min_match_percentage, endpoint_threshold)`.
    pub fn match_strictness(&self) -> (f64, f64) {
        (
            self.match_config.min_match_percentage,
            self.match_config.endpoint_threshold,
        )
    }

    /// Whether the grouping is waiting to be recomputed.
    #[doc(hidden)]
    pub fn groups_are_dirty(&self) -> bool {
        self.groups_dirty
    }

    /// Get route groups, recomputing if dirty.
    pub fn get_groups(&mut self) -> &[RouteGroup] {
        if self.groups_dirty {
            self.recompute_groups();
        }
        if self.route_names_word != get_route_word()
            && let Err(error) = self.apply_route_names()
        {
            log::warn!("[get_groups] route names: {error}");
        }
        &self.groups
    }

    /// Reload groups from DB (e.g. after the background thread saved fresh
    /// groups). Clears the dirty flag so the next `get_groups()` won't
    /// re-trigger a synchronous recompute.
    pub fn reload_groups_from_db(&mut self) {
        if let Err(e) = self.load_groups_with_registry() {
            log::warn!("[reload_groups_from_db] Failed: {}", e);
        }
    }

    /// Adopt the groups and registry a background regroup has just committed,
    /// leaving a regroup that is owed still owed. The flag cannot tell the
    /// regroup this run answered from a store made while it ran, so it stays
    /// set and the next read regroups over the adopted catalogue.
    ///
    /// Every way a worker's commit reaches the engine ends here, so this is
    /// where readers are told the catalogue changed. The announcement is
    /// queued, and the reader it wakes reads through the lock this hold has.
    pub(crate) fn adopt_committed_groups(&mut self) {
        let dirty = self.groups_dirty;
        self.reload_groups_from_db();
        // Re-asserting a flag that was already set invalidates nothing new, so
        // the epoch stays where it was: a run reads a moved epoch as a store.
        self.groups_dirty = dirty;
        GROUPS_ANNOUNCED_IN_HOLD.store(super::engine_access_epoch(), Ordering::Release);
        crate::objects::observer::notify(crate::objects::observer::Announcement::GroupsChanged);
    }

    /// Adopt the groups a finished detection run or regroup pass left in the
    /// database. The grouping stays owed when the run could not commit its
    /// regroup, and when anything marked it stale after the run captured
    /// `epoch_at_spawn`: the run grouped the library as it stood at spawn, so a
    /// store made since is in no route yet.
    ///
    /// The lock take has already followed a commit made off the engine, so a
    /// generation that matches the database's has nothing left to load. A flag
    /// that stays set keeps its epoch: a regroup still in flight reads a moved
    /// epoch as a store, and re-asserting the flag stores nothing.
    pub(crate) fn adopt_run_groups(&mut self, regroup_owed: bool, epoch_at_spawn: u64) {
        let owed = regroup_owed || self.groups_dirty_epoch != epoch_at_spawn;
        if !regroup_owed {
            self.moved_tracks.retain(|_, epoch| *epoch > epoch_at_spawn);
        }
        let was_owed = self.groups_dirty;
        let current = super::route_identity::read_group_generation(&self.db)
            .is_ok_and(|generation| generation == self.group_generation);
        if !current {
            self.adopt_committed_groups();
        }
        if owed && was_owed {
            self.groups_dirty = true;
        } else {
            self.set_groups_dirty(owed);
        }
        // A lock take that followed the commit in an earlier hold announced the
        // new groups with the regroup still owed, and a reader it woke may have
        // read the flag between the two holds. Clearing it is a change that
        // reader has not seen. An announcement in this hold is read after it.
        if current
            && was_owed
            && !self.groups_dirty
            && GROUPS_ANNOUNCED_IN_HOLD.load(Ordering::Acquire) != super::engine_access_epoch()
        {
            crate::objects::observer::notify(crate::objects::observer::Announcement::GroupsChanged);
        }
    }

    /// Adopt a group write committed on another connection that no caller
    /// adopted, as when the cutover's wait gives up and its detect commits
    /// afterwards. The engine lock runs this before handing the engine to any
    /// caller once such a write has committed, so no reader acts on the groups
    /// that commit replaced. A write runs it again where a commit can land
    /// inside the same lock hold.
    pub(crate) fn follow_committed_groups(&mut self) {
        match super::route_identity::read_group_generation(&self.db) {
            Ok(generation) if generation != self.group_generation => {
                self.adopt_committed_groups();
            }
            Ok(_) => {}
            Err(e) => {
                log::warn!(
                    "veloqrs: [follow_committed_groups] generation read failed: {}",
                    e
                );
                // Unread, so the next lock take tries again.
                super::route_identity::note_group_commit_off_engine();
            }
        }
    }

    /// Load route groups and the registry that assigns their stable ids.
    pub(super) fn load_groups_with_registry(&mut self) -> SqlResult<()> {
        self.load_groups()?;
        if !self.route_identity_restore() {
            self.route_identity_reseed();
        }
        Ok(())
    }

    /// Rebuild the stored signatures when an earlier matcher revision built
    /// them. Answers false when the rebuild failed, and the regroup then waits
    /// for the next read rather than grouping the signatures it replaces.
    fn bring_signatures_to_matcher(&mut self) -> bool {
        if !signatures_behind_matcher(&self.db) {
            return true;
        }
        let started = std::time::Instant::now();
        let rebuilt = super::begin_write_txn(&self.db).and_then(|()| {
            match rebuild_signatures(&self.db, &self.match_config) {
                Ok(rebuilt) => super::commit_write_txn(&self.db).map(|()| rebuilt),
                Err(error) => {
                    super::rollback_write_txn(&self.db);
                    Err(error)
                }
            }
        });
        match rebuilt {
            Ok(rebuilt) => {
                self.signature_cache.clear();
                log::info!(
                    "veloqrs: [recompute_groups] rebuilt {} signatures for matcher revision {} in {}ms",
                    rebuilt,
                    ROUTE_MATCHER_REVISION,
                    started.elapsed().as_millis()
                );
                true
            }
            Err(e) => {
                log::error!(
                    "veloqrs: [recompute_groups] signature rebuild failed: {}",
                    e
                );
                false
            }
        }
    }

    /// Recompute route groups.
    fn recompute_groups(&mut self) {
        use std::time::Instant;
        let total_start = Instant::now();
        log::info!("[RUST: PERF] recompute_groups: starting...");

        // A background regroup can commit after the adopt meant for it, as the
        // cutover's detect does once its wait has given up. Remapping over the
        // groups that commit replaced would mint ids it already holds and carry
        // its names onto other routes, so the regroup starts from the commit.
        self.follow_committed_groups();

        // Grouping signatures an earlier matcher built would stamp them with
        // the current rule, and nothing would group them again.
        if !self.bring_signatures_to_matcher() {
            return;
        }

        // Phase 1: Load all signatures (Arc avoids full clone on cache hit)
        let sig_start = Instant::now();

        // One statement for the whole library. The signature cache holds 200,
        // so asking it per activity evicts what the same walk just loaded and
        // decodes every blob again on any library past that size. The pool is
        // judged as the background regroup judges it: a refusal keeps the
        // groups and names held and settles the flag, so the next read does
        // not regroup the same pool again.
        let Some(signatures) = super::regroup::usable_signatures(&self.db, "recompute_groups")
        else {
            self.set_groups_dirty(false);
            return;
        };
        let arc_sigs: Vec<std::sync::Arc<RouteSignature>> = signatures
            .into_iter()
            .filter(|sig| self.activity_metadata.contains_key(&sig.activity_id))
            .map(std::sync::Arc::new)
            .collect();
        let sig_ms = sig_start.elapsed().as_millis();

        log::info!(
            "[RUST: PERF] Phase 1 - Load signatures: {} from {} activities in {}ms",
            arc_sigs.len(),
            self.activity_metadata.len(),
            sig_ms
        );

        // Phase 2: Group signatures and capture match info.
        //
        // Take the incremental path when we have existing groups AND the
        // new-to-total ratio is small. `group_incremental` is O(N × M) vs
        // the full path's O(N²). For 550 activities with 3 new, that's
        // ~10× less work, and the full path dominates the wall clock
        // without it (4s of 9s on a full resync).
        let group_start = Instant::now();

        let chosen = routes_keeping_representative(&self.db, &self.groups);
        // A changed rule re-evaluates pairs the incremental path never looks at.
        let rule_changed = groups_match_rule_changed(&self.db, &self.match_config);
        let signatures: Vec<RouteSignature> = arc_sigs.iter().map(|a| a.as_ref().clone()).collect();
        let (result, _) = super::regroup::group_pool(
            &signatures,
            &self.groups,
            &chosen,
            rule_changed,
            &self.match_config,
        );

        let group_ms = group_start.elapsed().as_millis();
        log::info!(
            "[RUST: PERF] Phase 2 - Group signatures: {} groups in {}ms (uses simplified signatures)",
            result.groups.len(),
            group_ms
        );

        // Remap the freshly-grouped catalogue onto stable assign-once ids. The
        // grouping assigned each group the Union-Find root as its id (which the
        // full and incremental paths pick differently, re-keying to the min member
        // on a resync); the registry carries the prior stable id and the user's
        // representative onto the matching group by member overlap instead.
        let prior_groups = std::mem::take(&mut self.groups);
        let prior_matches = self.activity_matches.clone();
        let prior_identity = self.route_identity.clone();
        let (remapped, id_map) =
            self.route_identity_remap(prior_groups.clone(), result.groups, &chosen);
        self.groups = remapped;
        // A regroup rebuilds the in-memory groups from geometry; the names and
        // numbers live in `route_names` and `route_numbers` and ride back onto
        // the ids that survived.
        let names = self.get_all_route_names();
        for group in &mut self.groups {
            group.custom_name = names.get(&group.group_id).cloned();
        }
        // Only the routes whose members, representative or member tracks moved
        // are measured again; every other route keeps the rows it holds.
        let measured_against: &[RouteGroup] = if rule_changed { &[] } else { &prior_groups };
        let moved_tracks: HashSet<String> = self.moved_tracks.keys().cloned().collect();
        let owed = groups_owing_measurement(
            measured_against,
            &self.groups,
            &prior_matches,
            &moved_tracks,
        );
        // Re-key the grouping's match info (which carries each member's
        // direction) by the stable ids the remap assigned, or the direction
        // lookup in route highlights would miss the new id and default every
        // traversal to forward. The incremental path reports only the groups
        // that took a new member, so merge over what is already held and then
        // drop the ids the grouping no longer emits.
        for (old_id, matches) in result.activity_matches {
            let id = id_map.get(&old_id).cloned().unwrap_or(old_id);
            if owed.contains(&id) {
                self.activity_matches.insert(id, matches);
            }
        }
        let live: std::collections::HashSet<String> =
            self.groups.iter().map(|g| g.group_id.clone()).collect();
        self.activity_matches.retain(|id, _| live.contains(id));

        // Phase 3: Recalculate match percentages using ORIGINAL GPS tracks (not simplified signatures)
        // This captures actual GPS variation that was smoothed out by Douglas-Peucker
        // NOTE: This is the BOTTLENECK - see PERF logs inside this function
        self.activity_matches = measure_match_percentages(
            &self.groups,
            &self.activity_matches,
            &self.match_config,
            |id| self.load_gps_track_from_db(id),
            Some(&owed),
            None,
        );

        // Log match info computed
        let total_matches: usize = self.activity_matches.values().map(|v| v.len()).sum();
        log::info!(
            "[RUST: PERF] Phase 3 complete: {} groups with {} total match entries",
            self.groups.len(),
            total_matches
        );

        for group in &mut self.groups {
            group.sport_type.clear();
        }

        // Phase 4: Save to database
        let save_start = Instant::now();
        // `save_groups` writes the route registry blob in its own transaction
        // (mint counter + seniority), atomic with the groups it describes.
        if let Err(e) = self.save_groups() {
            log::error!("veloqrs: Failed to save groups to database: {}", e);
            self.groups = prior_groups;
            self.activity_matches = prior_matches;
            self.route_identity = prior_identity;
            self.set_groups_dirty(true);
            return;
        }
        let save_ms = save_start.elapsed().as_millis();
        self.set_groups_dirty(false);
        self.moved_tracks.clear();

        // Recompute materialised PR/trend indicators with updated route groups
        if let Err(e) = self.recompute_activity_indicators() {
            log::warn!(
                "veloqrs: [recompute_groups] Indicator recomputation failed: {}",
                e
            );
        }

        let total_ms = total_start.elapsed().as_millis();
        log::info!("[RUST: PERF] Phase 4 - Save groups: {}ms", save_ms);
        log::info!(
            "[RUST: PERF] recompute_groups TOTAL: {}ms (signatures={}ms + grouping={}ms + AMD_recalc=see_above + save={}ms)",
            total_ms,
            sig_ms,
            group_ms,
            save_ms
        );
    }

    /// Recalculate match percentages using original GPS tracks instead of simplified signatures.
    /// Uses AMD (Average Minimum Distance) for accurate track comparison.
    /// Recompute match percentages against each group's representative.
    ///
    /// `only_group` narrows the work to one group, which is what a tap that
    /// chooses a representative needs: the other groups' representatives have
    /// not moved, so their percentages cannot have changed. `None` does the whole
    /// library, which is what regrouping needs. Without the filter, choosing a
    /// representative for one route loaded and compared every track in every
    /// group, on the JS thread and under the write lock.
    fn recalculate_match_percentages_from_tracks(
        &self,
        only_group: Option<&str>,
        representative_override: Option<&str>,
    ) -> HashMap<String, Vec<ActivityMatchInfo>> {
        let scope = only_group.map(|id| HashSet::from([id.to_string()]));
        measure_match_percentages(
            &self.groups,
            &self.activity_matches,
            &self.match_config,
            |id| self.load_gps_track_from_db(id),
            scope.as_ref(),
            representative_override,
        )
    }

    /// Write in-memory match percentages back to SQLite.
    /// Writes every match value, including a drop to zero and the representative's self-match.
    ///
    /// `only_group` matches the recompute above: write back what was just
    /// recalculated and nothing else. One transaction, not one per row: every
    /// `UPDATE` used to autocommit, which is a disk sync each, on a user tap.
    fn persist_match_percentages(&self, only_group: Option<&str>) -> SqlResult<()> {
        super::begin_write_txn(&self.db)?;
        let result = self.write_match_percentages(only_group);
        match result {
            Ok(updated) => {
                super::commit_write_txn(&self.db)?;
                if updated > 0 {
                    log::info!("veloqrs: Persisted {} match percentages to DB", updated);
                }
                Ok(())
            }
            Err(e) => {
                // A partial write would leave percentages disagreeing with the
                // representative they were measured against.
                super::rollback_write_txn(&self.db);
                Err(e)
            }
        }
    }

    fn write_match_percentages(&self, only_group: Option<&str>) -> SqlResult<u32> {
        let mut stmt = self.db.prepare(
            "UPDATE activity_matches SET match_percentage = ?, direction = ?
             WHERE route_id = ? AND activity_id = ?",
        )?;
        let mut updated = 0u32;
        for (route_id, matches) in &self.activity_matches {
            if let Some(id) = only_group
                && route_id != id
            {
                continue;
            }
            for m in matches {
                updated += stmt.execute(params![
                    m.match_percentage,
                    m.direction.to_string(),
                    route_id,
                    m.activity_id
                ])? as u32;
            }
        }
        Ok(updated)
    }

    pub(super) fn save_groups(&mut self) -> SqlResult<()> {
        // The DELETE + rebuild below must be atomic: a failure mid-way would
        // otherwise permanently drop every route group and activity match.
        super::begin_write_txn(&self.db)?;

        let result = (|| -> SqlResult<u64> {
            write_group_catalogue(
                &self.db,
                &self.groups,
                &self.route_identity,
                &self.activity_matches,
                &self.match_config,
            )?;

            // Advanced without a compare: this write replaces the whole
            // catalogue from memory, so a background commit landing since the
            // engine last followed is overwritten along with its generation,
            // and memory and the database agree again.
            let generation = super::route_identity::advance_group_generation(&self.db)?;
            super::route_lines::rebuild(&self.db)?;
            Ok(generation)
        })();

        let committed = match result {
            Ok(generation) => super::commit_write_txn(&self.db).map(|()| generation),
            Err(error) => {
                super::rollback_write_txn(&self.db);
                Err(error)
            }
        };
        match committed {
            Ok(generation) => {
                self.group_generation = generation;
                // The held map is the seed the next measurement starts from, so
                // it keeps only the rows the save wrote.
                let members: HashMap<&str, HashSet<&str>> = self
                    .groups
                    .iter()
                    .map(|g| {
                        let ids = g.activity_ids.iter().map(String::as_str).collect();
                        (g.group_id.as_str(), ids)
                    })
                    .collect();
                let held: HashMap<String, Vec<ActivityMatchInfo>> =
                    std::mem::take(&mut self.activity_matches)
                        .into_iter()
                        .filter_map(|(route_id, mut rows)| {
                            let ids = members.get(route_id.as_str())?;
                            rows.retain(|m| ids.contains(m.activity_id.as_str()));
                            Some((route_id, rows))
                        })
                        .collect();
                self.activity_matches = held;
                // A group this save numbered is shown under that number at once,
                // not only after the next load. The save has committed either way.
                if let Err(error) = self.apply_route_names() {
                    log::warn!("[save_groups] route names: {error}");
                }
                Ok(())
            }
            Err(e) => Err(e),
        }
    }

    // ========================================================================
    // Group Queries
    // ========================================================================

    /// Get group summaries for the routes screen, from the one assembly the
    /// pooled read uses. A group's sports come from `activities` and fall back
    /// to `activity_metrics`, so they are known from ingest, before metrics.
    pub fn get_group_summaries(&self) -> Vec<GroupSummary> {
        pooled::group_summaries(&self.db)
    }

    // ========================================================================
    // Representative Routes
    // ========================================================================

    /// The stored representative's own track for a route group.
    pub fn get_representative_route(&self, group_id: &str) -> Option<Vec<GpsPoint>> {
        pooled::representative_route(&self.db, group_id)
    }

    // ========================================================================
    // Route Names
    // ========================================================================

    /// Whether a route other than `route_id` is shown under `name`, typed or
    /// numbered. Every write of a route name asks this one question.
    pub(crate) fn route_name_shown_by_another(
        &self,
        route_id: &str,
        name: &str,
    ) -> rusqlite::Result<bool> {
        Ok(route_display_names(&self.db, &get_route_word())?
            .into_iter()
            .any(|(id, shown)| id != route_id && shown == name))
    }

    /// Set the name the athlete typed for a route. `None`, or the route's own
    /// numbered label in the current language, clears it, so the route is
    /// shown under its number again and that label follows the language.
    ///
    /// A name another route is shown under, typed or numbered, is
    /// refused and changes nothing, so no two routes read alike.
    pub fn set_route_name(
        &mut self,
        route_id: &str,
        name: Option<&str>,
    ) -> Result<(), RouteNameError> {
        let route_word = get_route_word();
        let number: Option<u32> = self
            .db
            .query_row(
                "SELECT number FROM route_numbers WHERE route_id = ?",
                params![route_id],
                |row| row.get(0),
            )
            .optional()?;
        // A name reading as the route word and a number is a number label:
        // it clears for the route's own number and is refused for any other,
        // held or not, so clearing a typed name can never show two alike.
        let name = match name.and_then(|n| label_number(n, &route_word).map(|v| (n, v))) {
            Some((n, label)) => {
                if number != Some(label) {
                    return Err(RouteNameError::Taken(n.to_string()));
                }
                None
            }
            None => name,
        };
        if let Some(name) = name {
            let taken = route_display_names(&self.db, &route_word)?
                .into_iter()
                .any(|(id, shown)| id != route_id && shown == name);
            if taken {
                return Err(RouteNameError::Taken(name.to_string()));
            }
        }
        let typed = name;
        match typed {
            Some(name) => {
                self.db.execute(
                    "INSERT OR REPLACE INTO route_names (route_id, custom_name) VALUES (?, ?)",
                    params![route_id, name],
                )?;
            }
            None => {
                self.db.execute(
                    "DELETE FROM route_names WHERE route_id = ?",
                    params![route_id],
                )?;
            }
        }
        let shown = match typed {
            Some(name) => Some(name.to_string()),
            None => route_display_names_for(&self.db, &route_word, &[route_id])?.remove(route_id),
        };
        if let Some(group) = self.groups.iter_mut().find(|g| g.group_id == route_id) {
            group.custom_name = shown;
        }
        Ok(())
    }

    /// The name every route is shown under, keyed by route.
    pub fn get_all_route_names(&self) -> HashMap<String, String> {
        pooled::all_route_names(&self.db)
    }

    // ========================================================================
    // Route Activity Exclusion
    // ========================================================================

    /// Exclude an activity from a route's analysis.
    /// Sets the `excluded` flag to 1 on the activity_matches row.
    pub fn exclude_activity_from_route(
        &mut self,
        route_id: &str,
        activity_id: &str,
    ) -> Result<(), String> {
        self.db
            .execute(
                "UPDATE activity_matches SET excluded = 1 WHERE route_id = ? AND activity_id = ?",
                params![route_id, activity_id],
            )
            .map_err(|e| format!("Failed to exclude activity from route: {}", e))?;
        Ok(())
    }

    /// Re-include a previously excluded activity in a route's analysis.
    /// Sets the `excluded` flag back to 0 on the activity_matches row.
    pub fn include_activity_in_route(
        &mut self,
        route_id: &str,
        activity_id: &str,
    ) -> Result<(), String> {
        self.db
            .execute(
                "UPDATE activity_matches SET excluded = 0 WHERE route_id = ? AND activity_id = ?",
                params![route_id, activity_id],
            )
            .map_err(|e| format!("Failed to include activity in route: {}", e))?;
        Ok(())
    }

    /// Get activity IDs that are excluded from a route.
    pub fn get_excluded_route_activity_ids(&self, route_id: &str) -> Vec<String> {
        pooled::excluded_route_activity_ids(&self.db, route_id)
    }

    /// Choose a route's representative. A group write committed on another
    /// connection while the match percentages are recalculated refuses the
    /// write, and the choice runs again over the catalogue that write left,
    /// a bounded number of times.
    pub fn set_route_representative(
        &mut self,
        route_id: &str,
        activity_id: &str,
    ) -> Result<(), String> {
        const ATTEMPTS: usize = 3;
        for _ in 0..ATTEMPTS {
            match self.try_set_route_representative(route_id, activity_id, true)? {
                RepresentativeWrite::Written => return Ok(()),
                RepresentativeWrite::Superseded => {}
            }
        }
        Err(format!(
            "Route groups kept changing while choosing a representative for {route_id}"
        ))
    }

    /// Restore the representative chosen by route grouping for the current members.
    pub fn reset_route_representative(&mut self, route_id: &str) -> Result<(), String> {
        const ATTEMPTS: usize = 3;
        for _ in 0..ATTEMPTS {
            self.follow_committed_groups();
            let automatic = self.automatic_route_representative(route_id)?;
            match self.try_set_route_representative(route_id, &automatic, false)? {
                RepresentativeWrite::Written => return Ok(()),
                RepresentativeWrite::Superseded => {}
            }
        }
        Err(format!(
            "Route groups kept changing while resetting the representative for {route_id}"
        ))
    }

    fn automatic_route_representative(&mut self, route_id: &str) -> Result<String, String> {
        let members = self
            .groups
            .iter()
            .find(|group| group.group_id == route_id)
            .ok_or_else(|| format!("Route group {route_id} not found"))?
            .activity_ids
            .clone();
        let signatures: Vec<RouteSignature> = members
            .iter()
            .map(|id| {
                self.get_signature(id)
                    .map(|signature| signature.as_ref().clone())
                    .ok_or_else(|| format!("Route signature {id} not found"))
            })
            .collect::<Result<_, _>>()?;
        let groups = tracematch::group_signatures(&signatures, &self.match_config);
        if groups.len() != 1 || groups[0].activity_ids.len() != members.len() {
            return Err(format!("Route group {route_id} has changed during reset"));
        }
        Ok(groups[0].representative_id.clone())
    }

    fn try_set_route_representative(
        &mut self,
        route_id: &str,
        activity_id: &str,
        chosen: bool,
    ) -> Result<RepresentativeWrite, String> {
        self.follow_committed_groups();
        let member = self
            .groups
            .iter()
            .find(|g| g.group_id == route_id)
            .ok_or_else(|| format!("Route group {} not found", route_id))?
            .activity_ids
            .iter()
            .any(|id| id == activity_id);

        if !member {
            return Err(format!(
                "Activity {} is not a member of route {}",
                activity_id, route_id
            ));
        }

        let calculated = self
            .recalculate_match_percentages_from_tracks(Some(route_id), Some(activity_id))
            .remove(route_id)
            .unwrap_or_default();

        let Some(generation) =
            self.write_representative_selection(route_id, activity_id, chosen, &calculated)?
        else {
            return Ok(RepresentativeWrite::Superseded);
        };
        self.group_generation = generation;

        self.groups
            .iter_mut()
            .find(|group| group.group_id == route_id)
            .unwrap()
            .representative_id = activity_id.to_string();
        self.activity_matches
            .insert(route_id.to_string(), calculated);

        Ok(RepresentativeWrite::Written)
    }

    /// Write the choice and advance the generation, or `None` when a group
    /// write committed since this engine last followed the database, in which
    /// case nothing is written. Compared inside the write's own transaction,
    /// as the background regroup compares, so nothing commits in between.
    fn write_representative_selection(
        &mut self,
        route_id: &str,
        activity_id: &str,
        chosen: bool,
        calculated: &[ActivityMatchInfo],
    ) -> Result<Option<u64>, String> {
        #[cfg(test)]
        {
            let hook = BEFORE_REPRESENTATIVE_WRITE.lock().unwrap().take();
            if let Some(hook) = hook {
                hook();
            }
        }
        let mut superseded = false;
        let written = self.in_write_txn(|engine| {
            let stored = super::route_identity::read_group_generation(&engine.db)
                .map_err(|error| format!("DB read failed: {error}"))?;
            if stored != engine.group_generation {
                superseded = true;
                return Err(String::from("superseded"));
            }
            store_representative(
                &engine.db,
                route_id,
                activity_id,
                chosen,
                calculated,
                stored,
            )
        });
        match written {
            Err(_) if superseded => Ok(None),
            written => written.map(Some),
        }
    }
}

/// Write a route's representative and the match percentages measured against
/// it, advance the group generation, and redraw the route's line. Answers the
/// new generation. The caller holds the write transaction and has checked
/// `stored` is the generation it read.
fn store_representative(
    db: &Connection,
    route_id: &str,
    activity_id: &str,
    chosen: bool,
    calculated: &[ActivityMatchInfo],
    stored: u64,
) -> Result<u64, String> {
    let updated = db
        .execute(
            "UPDATE route_groups SET representative_id = ?, representative_chosen = ?
             WHERE id = ?",
            params![activity_id, chosen, route_id],
        )
        .map_err(|error| format!("DB update failed: {error}"))?;
    if updated != 1 {
        return Err(format!("Route group {route_id} is no longer stored"));
    }
    for item in calculated {
        db.execute(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(route_id, activity_id) DO UPDATE SET
                 match_percentage = excluded.match_percentage,
                 direction = excluded.direction",
            params![
                route_id,
                item.activity_id,
                item.match_percentage,
                item.direction.to_string()
            ],
        )
        .map_err(|error| format!("DB update failed: {error}"))?;
    }
    let generation = super::route_identity::advance_group_generation(db)
        .map_err(|error| format!("DB update failed: {error}"))?;
    super::route_lines::replace_representative(db, route_id, activity_id, stored)
        .map_err(|error| format!("DB update failed: {error}"))?;
    Ok(generation)
}

impl PersistentEngine {
    /// Make `activity_id` the athlete's chosen reference of the stored route
    /// `route_id`, from the database alone: a restore places it inside its own
    /// transaction, where the groups this engine holds may be older than the
    /// ones stored. `false` when the route is not stored or the ride is not
    /// one of its members. The engine follows the advanced generation on its
    /// next lock take.
    pub(crate) fn place_chosen_representative(
        &self,
        route_id: &str,
        activity_id: &str,
    ) -> Result<bool, String> {
        let group = self
            .db
            .query_row(
                "SELECT id, representative_id, activity_ids,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                        activity_ids_blob
                 FROM route_groups WHERE id = ?",
                [route_id],
                decode_group_row,
            )
            .optional()
            .map_err(|error| format!("DB read failed: {error}"))?;
        let Some(group) = group else {
            return Ok(false);
        };
        if !group.activity_ids.iter().any(|id| id == activity_id) {
            return Ok(false);
        }
        let calculated = measure_match_percentages(
            std::slice::from_ref(&group),
            &HashMap::new(),
            &self.match_config,
            |id| self.load_gps_track_from_db(id),
            None,
            Some(activity_id),
        )
        .remove(route_id)
        .unwrap_or_default();
        let stored = super::route_identity::read_group_generation(&self.db)
            .map_err(|error| format!("DB read failed: {error}"))?;
        store_representative(&self.db, route_id, activity_id, true, &calculated, stored)?;
        Ok(true)
    }
}

/// What became of one attempt at a representative choice.
enum RepresentativeWrite {
    Written,
    /// A group write committed between the follow and the write, so nothing
    /// was written and the choice is to run again over that write's groups.
    Superseded,
}

impl PersistentEngine {
    /// The routes each section's activities are grouped into, from the
    /// junction join, for a batch of sections in one statement. `DISTINCT`
    /// because the junction is keyed per pass, and an exclusion on either
    /// table keeps its row out, and a group under the routes list's floor is
    /// not a route. A section on no route is absent from the map.
    pub fn route_ids_for_sections(&self, section_ids: &[String]) -> HashMap<String, Vec<String>> {
        pooled::route_ids_for_sections(&self.db, section_ids)
    }

    /// The visible sections a route's activities pass through, from the same join.
    pub fn section_ids_for_route(&self, route_id: &str) -> Vec<String> {
        pooled::section_ids_for_route(&self.db, route_id)
    }
}

/// Route reads that need no engine, only its database.
///
/// The engine methods above are these same reads on the write connection, so
/// a pooled reader and a lock holder cannot answer differently.
pub(crate) mod pooled {
    /// The routes each of these sections is passed through on, from the same
    /// join the engine method used to run here.
    pub(crate) fn route_ids_for_sections(
        conn: &Connection,
        section_ids: &[String],
    ) -> HashMap<String, Vec<String>> {
        let mut out: HashMap<String, Vec<String>> = HashMap::new();
        if section_ids.is_empty() {
            return out;
        }
        let placeholders = crate::persistence::sql::question_marks(section_ids.len());
        // The floor is read off each matched group's own row. A group written
        // before the member count was stored has none, so its membership is
        // decoded, and only for that group.
        let floor = crate::persistence::route_lines::MIN_ROUTE_ACTIVITIES;
        let sql = format!(
            "SELECT DISTINCT sa.section_id, am.route_id, rg.activity_count,
                    CASE WHEN rg.activity_count IS NULL THEN rg.activity_ids END,
                    CASE WHEN rg.activity_count IS NULL THEN rg.activity_ids_blob END
             FROM section_activities sa
             JOIN activity_matches am ON am.activity_id = sa.activity_id
             JOIN route_groups rg ON rg.id = am.route_id
             WHERE sa.section_id IN ({placeholders}) AND sa.excluded = 0 AND am.excluded = 0
               AND (rg.activity_count IS NULL OR rg.activity_count >= {floor})
             ORDER BY sa.section_id, am.route_id"
        );
        let Ok(mut stmt) = conn.prepare(&sql) else {
            return out;
        };
        let rows = stmt.query_map(rusqlite::params_from_iter(section_ids.iter()), |row| {
            let route_id: String = row.get(1)?;
            let members = match row.get::<_, Option<u32>>(2)? {
                Some(count) => count,
                None => decode_activity_ids(row, &route_id, 3, 4)?.len() as u32,
            };
            Ok((row.get::<_, String>(0)?, route_id, members))
        });
        if let Ok(rows) = rows {
            for (section_id, route_id, members) in rows.filter_map(|r| r.ok()) {
                if members >= floor {
                    out.entry(section_id).or_default().push(route_id);
                }
            }
        }
        out
    }

    use std::collections::HashMap;

    use rusqlite::{Connection, OptionalExtension, Result as SqlResult, Row, params};

    use tracematch::{GpsPoint, RouteGroup};

    use super::{decode_activity_ids, decode_group_bounds, decode_group_row};

    pub(crate) fn representative_polylines(
        conn: &Connection,
        activity_ids: &[&str],
    ) -> HashMap<String, Vec<u8>> {
        if activity_ids.is_empty() {
            return HashMap::new();
        }
        let placeholders = crate::persistence::sql::question_marks(activity_ids.len());
        let query = format!(
            "SELECT activity_id, points FROM signatures WHERE activity_id IN ({placeholders})"
        );
        let Ok(mut stmt) = conn.prepare(&query) else {
            return HashMap::new();
        };
        let params: Vec<&dyn rusqlite::types::ToSql> = activity_ids
            .iter()
            .map(|id| id as &dyn rusqlite::types::ToSql)
            .collect();
        stmt.query_map(params.as_slice(), |row| {
            let id: String = row.get(0)?;
            let points_blob: Vec<u8> = row.get(1)?;
            let points: Vec<GpsPoint> = match super::codec::deserialize_points(&points_blob) {
                Ok(points) => points,
                Err(e) => {
                    log::error!("signatures {id}: points read failed: {e}");
                    return Ok(None);
                }
            };
            Ok(Some((
                id,
                crate::persistence::codec::encode_polyline(&points),
            )))
        })
        .map(|rows| rows.filter_map(Result::ok).flatten().collect())
        .unwrap_or_default()
    }

    /// Row lines for representatives with no signatures row, from their stored
    /// tracks, strided to the thumbnail's budget. One query for the page, and
    /// a representative with no readable track has no entry.
    pub(crate) fn representative_track_previews(
        conn: &Connection,
        activity_ids: &[&str],
    ) -> HashMap<String, Vec<u8>> {
        if activity_ids.is_empty() {
            return HashMap::new();
        }
        let placeholders = crate::persistence::sql::question_marks(activity_ids.len());
        let query = format!(
            "SELECT activity_id, track_data FROM gps_tracks WHERE activity_id IN ({placeholders})"
        );
        let Ok(mut stmt) = conn.prepare(&query) else {
            return HashMap::new();
        };
        let params: Vec<&dyn rusqlite::types::ToSql> = activity_ids
            .iter()
            .map(|id| id as &dyn rusqlite::types::ToSql)
            .collect();
        stmt.query_map(params.as_slice(), |row| {
            let id: String = row.get(0)?;
            let blob: Vec<u8> = row.get(1)?;
            let points = crate::persistence::codec::TrackRead::of_row(conn, &id, &blob)
                .into_option("representative_track_previews", &id)
                .filter(|points| points.len() > 1);
            Ok(points.map(|points| (id, crate::persistence::screens::preview_line(&points))))
        })
        .map(|rows| rows.filter_map(Result::ok).flatten().collect())
        .unwrap_or_default()
    }

    /// The match rows for one route, in the shape the performance arithmetic
    /// takes them.
    ///
    /// A row whose direction will not parse is skipped, which is what
    /// `load_activity_matches` does with it.
    pub(crate) fn match_info(conn: &Connection, route_id: &str) -> Vec<crate::ActivityMatchInfo> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT activity_id, match_percentage, direction FROM activity_matches
             WHERE route_id = ?",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map(params![route_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, String>(2)?,
            ))
        });
        let Ok(rows) = rows else {
            return Vec::new();
        };
        rows.flatten()
            .filter_map(|(activity_id, match_percentage, direction)| {
                Some(crate::ActivityMatchInfo {
                    activity_id,
                    match_percentage,
                    direction: direction.parse().ok()?,
                })
            })
            .collect()
    }

    /// Every route group, in the shape the route tab lists them in.
    ///
    /// The blob is the current encoding of the membership and the JSON column
    /// the one before it, the same order `load_groups` reads them in, so a
    /// library written by either release answers the same.
    #[cfg(test)]
    pub(crate) fn all_groups(conn: &Connection) -> Vec<RouteGroup> {
        let names = all_route_names(conn);
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, representative_id, activity_ids,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                    activity_ids_blob
             FROM route_groups",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| group_from_row(row, &names));
        match rows {
            Ok(rows) => rows.flatten().collect(),
            Err(e) => {
                log::warn!("[routes] groups: {e:?}");
                Vec::new()
            }
        }
    }

    /// Every route group's summary, sport types included.
    pub(crate) fn group_summaries(conn: &Connection) -> Vec<crate::persistence::GroupSummary> {
        let mut summaries = group_keys(conn, false, true);
        fill_page_details(conn, &mut summaries);
        summaries
    }

    /// Every route group's summary from stored columns alone: the count, the
    /// bounds, the name and the representative's distance. The membership is
    /// decoded only for a group with no stored count, and the sport types are
    /// left empty for `fill_page_details`, so the search, the filters and the
    /// order read one row per group and the page alone pays for its members.
    /// The representative's distance is joined in only when `with_distances`
    /// says the order needs it, and is otherwise left for `fill_page_details`.
    /// The groups come in the order they were written, which is the order a
    /// tie keeps.
    pub(crate) fn group_keys(
        conn: &Connection,
        with_distances: bool,
        with_names: bool,
    ) -> Vec<crate::persistence::GroupSummary> {
        let (distance, join) = if with_distances {
            (
                "COALESCE(m.distance, 0.0)",
                "LEFT JOIN activity_metrics m ON m.activity_id = route_groups.representative_id",
            )
        } else {
            ("0.0", "")
        };
        let names = if with_names {
            all_route_names(conn)
        } else {
            HashMap::new()
        };
        group_summaries_where(
            conn,
            distance,
            &format!("{join} ORDER BY route_groups.rowid"),
            [],
            &names,
        )
    }

    /// One page of the groups with at least `min_activities` members, most
    /// members first and ties in the order they were written, read through
    /// the count index so the read stops at the page. Only a group with a
    /// stored count is placed, so a caller checks `group_sizes` first.
    pub(crate) fn group_keys_page(
        conn: &Connection,
        min_activities: u32,
        offset: u32,
        limit: u32,
    ) -> Vec<crate::persistence::GroupSummary> {
        group_summaries_where(
            conn,
            "0.0",
            "WHERE route_groups.activity_count >= ?1
             ORDER BY route_groups.activity_count DESC, route_groups.rowid
             LIMIT ?2 OFFSET ?3",
            params![min_activities, limit, offset],
            &HashMap::new(),
        )
    }

    /// How many groups have each member count, from the stored sizes the
    /// group triggers keep, or `None` while a group written before the count
    /// was stored has none.
    pub(crate) fn group_sizes(conn: &Connection) -> Option<Vec<(u32, u32)>> {
        let uncounted: bool = conn
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM route_groups WHERE activity_count IS NULL)",
                [],
                |row| row.get(0),
            )
            .ok()?;
        if uncounted {
            return None;
        }
        let mut stmt = conn
            .prepare("SELECT activity_count, n FROM route_group_sizes WHERE n > 0")
            .ok()?;
        stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .ok()?
            .collect::<rusqlite::Result<Vec<_>>>()
            .ok()
    }

    fn group_summaries_where(
        conn: &Connection,
        distance: &str,
        tail: &str,
        bound: impl rusqlite::Params,
        names: &HashMap<String, String>,
    ) -> Vec<crate::persistence::GroupSummary> {
        let sql = format!(
            "SELECT route_groups.id, route_groups.representative_id, route_groups.activity_count,
                    route_groups.bounds_min_lat, route_groups.bounds_max_lat,
                    route_groups.bounds_min_lng, route_groups.bounds_max_lng,
                    {distance},
                    CASE WHEN route_groups.activity_count IS NULL THEN route_groups.activity_ids END,
                    CASE WHEN route_groups.activity_count IS NULL
                         THEN route_groups.activity_ids_blob END
             FROM route_groups {tail}"
        );
        let Ok(mut stmt) = conn.prepare(&sql) else {
            return Vec::new();
        };
        let rows = stmt.query_map(bound, |row| {
            let group_id: String = row.get(0)?;
            let activity_count = match row.get::<_, Option<u32>>(2)? {
                Some(count) => count,
                None => decode_activity_ids(row, &group_id, 8, 9)?.len() as u32,
            };
            Ok(crate::persistence::GroupSummary {
                custom_name: names.get(&group_id).cloned(),
                representative_id: row.get(1)?,
                activity_count,
                bounds: decode_group_bounds(row)?,
                distance_meters: row.get(7)?,
                sport_types: Vec::new(),
                group_id,
            })
        });
        match rows {
            Ok(rows) => rows.flatten().collect(),
            Err(e) => {
                log::warn!("[routes] groups: {e:?}");
                Vec::new()
            }
        }
    }

    /// The activities in each of `ids` and the representative's distance,
    /// the figure the route list shows, keyed by group. A group written
    /// before the count was stored is counted from its members.
    pub(crate) fn activity_counts_and_distances(
        conn: &Connection,
        ids: &[&str],
    ) -> HashMap<String, (u32, f64)> {
        let mut sizes = HashMap::new();
        for chunk in ids.chunks(500) {
            let marks = crate::persistence::sql::question_marks(chunk.len());
            for group in group_summaries_where(
                conn,
                "COALESCE(m.distance, 0.0)",
                &format!(
                    "LEFT JOIN activity_metrics m ON m.activity_id = route_groups.representative_id
                     WHERE route_groups.id IN ({marks})"
                ),
                rusqlite::params_from_iter(chunk.iter()),
                &HashMap::new(),
            ) {
                sizes.insert(
                    group.group_id,
                    (group.activity_count, group.distance_meters),
                );
            }
        }
        sizes
    }

    /// Name the groups of a page, reading the names of those routes alone.
    pub(crate) fn name_groups(
        conn: &Connection,
        summaries: &mut [crate::persistence::GroupSummary],
    ) {
        let ids: Vec<&str> = summaries.iter().map(|s| s.group_id.as_str()).collect();
        let names = super::route_display_names_for(conn, &super::get_route_word(), &ids)
            .unwrap_or_else(|error| {
                log::warn!("[routes] route names: {error:?}");
                HashMap::new()
            });
        for summary in summaries {
            summary.custom_name = names.get(&summary.group_id).cloned();
        }
    }

    /// The sport types of the activities in each of `summaries`, and the
    /// representative's distance, read for those groups only.
    pub(crate) fn fill_page_details(
        conn: &Connection,
        summaries: &mut [crate::persistence::GroupSummary],
    ) {
        if summaries.is_empty() {
            return;
        }
        let group_ids: Vec<&str> = summaries.iter().map(|s| s.group_id.as_str()).collect();
        let members = group_members(conn, &group_ids);
        let wanted: Vec<&str> = members.values().flatten().map(String::as_str).collect();
        let sports = activity_sports(conn, &wanted);
        let representatives: Vec<&str> = summaries
            .iter()
            .map(|s| s.representative_id.as_str())
            .collect();
        let distances = activity_distances(conn, &representatives);
        for summary in summaries {
            summary.distance_meters = distances
                .get(&summary.representative_id)
                .copied()
                .unwrap_or(0.0);
            summary.sport_types = members
                .get(&summary.group_id)
                .into_iter()
                .flatten()
                .filter_map(|id| sports.get(id))
                .cloned()
                .collect::<std::collections::BTreeSet<_>>()
                .into_iter()
                .collect();
        }
    }

    fn json_array(ids: &[&str]) -> String {
        serde_json::to_string(ids).unwrap_or_else(|_| "[]".to_string())
    }

    /// The member activity ids of each listed group. A group whose stored
    /// membership will not decode is left out, as `all_groups` leaves it out.
    fn group_members(conn: &Connection, group_ids: &[&str]) -> HashMap<String, Vec<String>> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, activity_ids, activity_ids_blob FROM route_groups
             WHERE id IN (SELECT value FROM json_each(?1))",
        ) else {
            return HashMap::new();
        };
        stmt.query_map(params![json_array(group_ids)], |row| {
            let group_id: String = row.get(0)?;
            let ids = decode_activity_ids(row, &group_id, 1, 2)?;
            Ok((group_id, ids))
        })
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
    }

    fn activity_distances(conn: &Connection, activity_ids: &[&str]) -> HashMap<String, f64> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT activity_id, distance FROM activity_metrics
             WHERE activity_id IN (SELECT value FROM json_each(?1))",
        ) else {
            return HashMap::new();
        };
        stmt.query_map(params![json_array(activity_ids)], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
    }

    /// The sport of each listed activity. An activity with no GPS row is read
    /// from its metrics row, and that second read happens only when some
    /// listed activity needs it.
    fn activity_sports(conn: &Connection, activity_ids: &[&str]) -> HashMap<String, String> {
        let read = |sql: &str, ids: &[&str]| -> HashMap<String, String> {
            let Ok(mut stmt) = conn.prepare(sql) else {
                return HashMap::new();
            };
            stmt.query_map(params![json_array(ids)], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .map(|rows| rows.flatten().collect())
            .unwrap_or_default()
        };
        let mut sports = read(
            "SELECT id, sport_type FROM activities
             WHERE id IN (SELECT value FROM json_each(?1))",
            activity_ids,
        );
        let missing: Vec<&str> = activity_ids
            .iter()
            .copied()
            .filter(|id| !sports.contains_key(*id))
            .collect();
        if !missing.is_empty() {
            sports.extend(read(
                "SELECT activity_id, sport_type FROM activity_metrics
                 WHERE activity_id IN (SELECT value FROM json_each(?1))",
                &missing,
            ));
        }
        sports
    }

    /// The start of each route's newest included attempt, in one statement.
    /// A route with none has no entry.
    pub(crate) fn route_last_dates(conn: &Connection) -> HashMap<String, f64> {
        let read = || -> SqlResult<HashMap<String, f64>> {
            conn.prepare(
                "SELECT m.route_id, MAX(am.date)
                 FROM activity_matches m
                 JOIN activity_metrics am ON am.activity_id = m.activity_id
                 WHERE m.excluded = 0
                 GROUP BY m.route_id",
            )?
            .query_map([], |row| Ok((row.get(0)?, row.get::<_, i64>(1)? as f64)))?
            .collect()
        };
        read().unwrap_or_else(|error| {
            log::warn!("[routes] last dates unreadable: {error:?}");
            HashMap::new()
        })
    }

    /// One route group by id, with its own name read and no other route's.
    pub(crate) fn group_by_id(conn: &Connection, group_id: &str) -> Option<RouteGroup> {
        let names = route_names_for(conn, &[group_id]);
        conn.query_row(
            "SELECT id, representative_id, activity_ids,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                    activity_ids_blob
             FROM route_groups WHERE id = ?",
            params![group_id],
            |row| group_from_row(row, &names),
        )
        .ok()
    }

    /// One `route_groups` row, with the name it is shown under.
    fn group_from_row(row: &Row<'_>, names: &HashMap<String, String>) -> SqlResult<RouteGroup> {
        let mut group = decode_group_row(row)?;
        group.custom_name = names.get(&group.group_id).cloned();
        Ok(group)
    }

    /// The route group `activity_id` is a member of, found through its match
    /// rows rather than by decoding every group. Every save writes a match row
    /// for each member, and the membership is checked against the group, so a
    /// row a regroup has not yet rewritten names no group it left.
    pub(crate) fn group_holding(conn: &Connection, activity_id: &str) -> Option<RouteGroup> {
        let route_ids: Vec<String> = conn
            .prepare("SELECT route_id FROM activity_matches WHERE activity_id = ?")
            .and_then(|mut stmt| {
                stmt.query_map(params![activity_id], |row| row.get(0))?
                    .collect::<SqlResult<_>>()
            })
            .unwrap_or_else(|error| {
                log::warn!("[routes] routes of {activity_id}: {error:?}");
                Vec::new()
            });
        route_ids
            .iter()
            .filter_map(|id| group_by_id(conn, id))
            .find(|group| group.activity_ids.iter().any(|id| id == activity_id))
    }

    /// The stored representative's own track for a route group.
    pub(crate) fn representative_route(conn: &Connection, group_id: &str) -> Option<Vec<GpsPoint>> {
        let representative_id: String = conn
            .query_row(
                "SELECT representative_id FROM route_groups WHERE id = ?1",
                params![group_id],
                |row| row.get(0),
            )
            .ok()?;
        crate::persistence::activities::pooled::gps_track(conn, &representative_id)
    }

    /// The representative the athlete chose for a route, or `None` while it
    /// is the grouping's own pick.
    pub(crate) fn chosen_representative(conn: &Connection, group_id: &str) -> Option<String> {
        conn.query_row(
            "SELECT representative_id FROM route_groups
             WHERE id = ?1 AND representative_chosen = 1",
            params![group_id],
            |row| row.get(0),
        )
        .optional()
        .unwrap_or_else(|error| {
            log::warn!("[routes] chosen representative of {group_id}: {error:?}");
            None
        })
    }

    /// The name every route is shown under, keyed by group: the one the
    /// athlete typed, otherwise its number behind the current route word.
    pub(crate) fn all_route_names(conn: &Connection) -> HashMap<String, String> {
        super::route_display_names(conn, &super::get_route_word()).unwrap_or_else(|error| {
            log::warn!("[routes] route names: {error:?}");
            HashMap::new()
        })
    }

    /// The names of `ids` alone, for a read that shows a few routes of many.
    pub(crate) fn route_names_for(conn: &Connection, ids: &[&str]) -> HashMap<String, String> {
        super::route_display_names_for(conn, &super::get_route_word(), ids).unwrap_or_else(
            |error| {
                log::warn!("[routes] route names: {error:?}");
                HashMap::new()
            },
        )
    }

    /// Every route group this activity has a match row in, with whether the
    /// athlete excluded it from that route. The group's own member list keeps
    /// an excluded activity, so the match row is the one record of it.
    pub(crate) fn activity_route_memberships(
        conn: &Connection,
        activity_id: &str,
    ) -> Vec<crate::FfiActivityMembership> {
        let rows: Vec<(String, bool)> = conn
            .prepare(
                "SELECT am.route_id, MAX(am.excluded) = 1 FROM activity_matches am
                 JOIN route_groups g ON g.id = am.route_id
                 WHERE am.activity_id = ? GROUP BY am.route_id ORDER BY am.route_id",
            )
            .and_then(|mut stmt| {
                stmt.query_map(params![activity_id], |row| Ok((row.get(0)?, row.get(1)?)))?
                    .collect::<SqlResult<_>>()
            })
            .unwrap_or_else(|error| {
                log::warn!("[routes] memberships of {activity_id}: {error:?}");
                Vec::new()
            });
        let ids: Vec<&str> = rows.iter().map(|(id, _)| id.as_str()).collect();
        let mut names = route_names_for(conn, &ids);
        rows.into_iter()
            .map(|(id, excluded)| crate::FfiActivityMembership {
                kind: "route".to_string(),
                name: names.remove(&id),
                id,
                excluded,
            })
            .collect()
    }

    /// The activities the athlete took out of a route group.
    pub(crate) fn excluded_route_activity_ids(conn: &Connection, route_id: &str) -> Vec<String> {
        let mut stmt = match conn.prepare(
            "SELECT DISTINCT activity_id FROM activity_matches WHERE route_id = ? AND excluded = 1",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map(params![route_id], |row| row.get(0))
            .map(|rows| {
                rows.filter_map(|r| match r {
                    Ok(v) => Some(v),
                    Err(e) => {
                        log::warn!(
                            "Skipping malformed row during excluded activity loading: {:?}",
                            e
                        );
                        None
                    }
                })
                .collect()
            })
            .unwrap_or_default()
    }

    /// The sections every activity on a route passes through.
    pub(crate) fn section_ids_for_route(conn: &Connection, route_id: &str) -> Vec<String> {
        let sql = format!(
            "SELECT DISTINCT sa.section_id
             FROM activity_matches am
             JOIN section_activities sa ON sa.activity_id = am.activity_id
             JOIN sections s ON s.id = sa.section_id
             WHERE am.route_id = ? AND am.excluded = 0 AND sa.excluded = 0 AND {}
             ORDER BY sa.section_id",
            super::PersistentEngine::VISIBLE_FILTER
        );
        let Ok(mut stmt) = conn.prepare(&sql) else {
            return Vec::new();
        };
        stmt.query_map(params![route_id], |row| row.get(0))
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    /// A signature whose points blob will not decode is left out of the
    /// polylines and the failure is logged, as the lock-holding read does.
    #[test]
    fn an_undecodable_signature_is_skipped_out_loud() {
        crate::test_log::capturing();
        let engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES ('garbled-sig', 'Ride', 0, 0, 0, 0)",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO signatures (activity_id, points, start_point_lat, start_point_lng,
                                         end_point_lat, end_point_lng, total_distance, point_count)
                 VALUES ('garbled-sig', x'ff', 0, 0, 0, 0, 0, 2)",
                [],
            )
            .unwrap();
        let out = super::pooled::representative_polylines(&engine.db, &["garbled-sig"]);
        assert!(out.is_empty());
        let said = crate::test_log::errors_with("signatures garbled-sig");
        assert_eq!(said.len(), 1, "{said:?}");
    }

    use rusqlite::params;

    use super::{PersistentEngine, formation_order, mint_order};
    use tracematch::GpsPoint;

    fn stored_names(engine: &PersistentEngine) -> Vec<(String, String)> {
        let mut rows: Vec<(String, String)> = engine.get_all_route_names().into_iter().collect();
        rows.sort();
        rows
    }

    /// Scenario: the groups table cannot be read when the groups are loaded again.
    /// Expected behaviour: the load reports the failure and the engine keeps the
    /// groups it already held, so the route list does not empty.
    #[test]
    fn a_failed_group_load_keeps_the_groups_already_held() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
                 VALUES ('r_1', 'rep_r_1', '[\"a\"]', 'Walk')",
                [],
            )
            .unwrap();
        engine.load_groups().unwrap();
        assert_eq!(engine.groups.len(), 1);

        engine
            .db
            .execute("ALTER TABLE route_groups RENAME TO route_groups_away", [])
            .unwrap();
        assert!(engine.load_groups().is_err());
        assert_eq!(engine.groups.len(), 1);
    }

    /// Scenario: the athlete typed "Walk Route 2" on one loop while another
    /// holds "Route 2", then the groups are loaded twice with a third unnamed
    /// group arriving between the loads.
    /// Expected behaviour: both stored names are untouched, the new group
    /// takes neither number, and the second load changes nothing.
    #[test]
    fn loading_groups_keeps_a_typed_sport_prefixed_name() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["r_1", "r_2"] {
            engine
                .db
                .execute(
                    "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
                 VALUES (?, ?, '[\"a\"]', 'Walk')",
                    params![id, format!("rep_{id}")],
                )
                .unwrap();
        }
        for (id, name) in [("r_1", "Walk Route 2"), ("r_2", "Route 2")] {
            engine
                .db
                .execute(
                    "INSERT INTO route_names (route_id, custom_name) VALUES (?, ?)",
                    params![id, name],
                )
                .unwrap();
        }

        engine.load_groups().unwrap();
        let stored = engine.get_all_route_names();
        assert_eq!(stored.get("r_1").map(String::as_str), Some("Walk Route 2"));
        assert_eq!(stored.get("r_2").map(String::as_str), Some("Route 2"));

        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('r_3', 'rep_r_3', '[\"a\"]', 'Walk')",
                [],
            )
            .unwrap();
        engine.load_groups().unwrap();
        let with_third = stored_names(&engine);
        let third = with_third
            .iter()
            .find(|(id, _)| id == "r_3")
            .map(|(_, name)| name.as_str())
            .expect("the third group is named");
        assert_ne!(third, "Route 2");
        assert_ne!(third, "Walk Route 2");
        assert_eq!(
            with_third.iter().filter(|(_, name)| name == third).count(),
            1
        );

        engine.load_groups().unwrap();
        assert_eq!(stored_names(&engine), with_third);
        assert_eq!(
            engine.get_all_route_names().get("r_1").map(String::as_str),
            Some("Walk Route 2")
        );
    }

    /// Scenario: one loop is named "River loop", then another is renamed to
    /// that name, and finally the second loop's typed name is cleared.
    /// Expected behaviour: the duplicate is refused as taken and changes
    /// nothing, and clearing removes the typed name so the automatic one shows.
    #[test]
    fn a_route_name_another_route_shows_is_refused_and_a_cleared_name_is_removed() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["r_a", "r_b"] {
            engine
                .db
                .execute(
                    "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
                 VALUES (?, ?, '[\"a\"]', 'Ride')",
                    params![id, format!("rep_{id}")],
                )
                .unwrap();
        }
        engine.load_groups().unwrap();
        engine.set_route_name("r_a", Some("River loop")).unwrap();
        engine.set_route_name("r_b", Some("Orchard loop")).unwrap();

        assert_eq!(
            engine.set_route_name("r_b", Some("River loop")),
            Err(super::RouteNameError::Taken("River loop".into()))
        );
        let stored = engine.get_all_route_names();
        assert_eq!(stored.get("r_b").map(String::as_str), Some("Orchard loop"));
        assert_eq!(stored.get("r_a").map(String::as_str), Some("River loop"));

        engine.set_route_name("r_b", None).unwrap();
        let shown = engine.get_all_route_names().remove("r_b");
        assert!(shown.is_some());
        assert_ne!(shown.as_deref(), Some("Orchard loop"));
        let typed: rusqlite::Result<String> = engine.db.query_row(
            "SELECT custom_name FROM route_names WHERE route_id = 'r_b'",
            [],
            |row| row.get(0),
        );
        assert!(matches!(typed, Err(rusqlite::Error::QueryReturnedNoRows)));
    }

    /// Scenario: three numbered routes, the third typed as "Hill climb", then
    /// the first is renamed to "Route 3", to an unheld "Route 9", and to its
    /// own label, and finally the third's typed name is cleared.
    /// Expected behaviour: a number label that is not the route's own is
    /// refused as taken and changes nothing, its own label clears the typed
    /// name, and after clearing no two routes are shown alike.
    #[test]
    fn a_typed_number_label_is_refused_unless_it_is_the_routes_own() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["r_1", "r_2", "r_3"] {
            engine
                .db
                .execute(
                    "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
                 VALUES (?, ?, '[\"a\"]', 'Ride')",
                    params![id, format!("rep_{id}")],
                )
                .unwrap();
        }
        engine.load_groups().unwrap();
        let word = super::get_route_word();
        let own = |engine: &PersistentEngine, id: &str| -> String {
            let n: u32 = engine
                .db
                .query_row(
                    "SELECT number FROM route_numbers WHERE route_id = ?",
                    params![id],
                    |row| row.get(0),
                )
                .unwrap();
            super::numbered_label(&word, n)
        };
        let typed_name_stored = |engine: &PersistentEngine, id: &str| -> bool {
            engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM route_names WHERE route_id = ?",
                    params![id],
                    |row| row.get::<_, u32>(0),
                )
                .unwrap()
                > 0
        };
        let third_label = own(&engine, "r_3");
        engine.set_route_name("r_3", Some("Hill climb")).unwrap();

        assert_eq!(
            engine.set_route_name("r_1", Some(&third_label)),
            Err(super::RouteNameError::Taken(third_label.clone()))
        );
        let unheld = super::numbered_label(&word, 9);
        assert_eq!(
            engine.set_route_name("r_1", Some(&unheld)),
            Err(super::RouteNameError::Taken(unheld.clone()))
        );
        assert!(!typed_name_stored(&engine, "r_1"));

        let first_label = own(&engine, "r_1");
        engine.set_route_name("r_1", Some(&first_label)).unwrap();
        assert!(!typed_name_stored(&engine, "r_1"));

        engine.set_route_name("r_3", None).unwrap();
        let mut shown: Vec<String> = ["r_1", "r_2", "r_3"]
            .iter()
            .map(|id| {
                engine
                    .get_all_route_names()
                    .remove(*id)
                    .unwrap_or_else(|| own(&engine, id))
            })
            .collect();
        shown.sort();
        shown.dedup();
        assert_eq!(shown.len(), 3);
    }

    #[test]
    fn renaming_a_warmed_group_updates_its_next_detail_read() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('r1', 'a1', '[\"a1\"]', 'Ride')",
                [],
            )
            .unwrap();
        assert_eq!(
            super::pooled::group_by_id(&engine.db, "r1")
                .unwrap()
                .custom_name,
            None
        );

        engine.set_route_name("r1", Some("Morning loop")).unwrap();

        assert_eq!(
            super::pooled::group_by_id(&engine.db, "r1")
                .unwrap()
                .custom_name
                .as_deref(),
            Some("Morning loop")
        );
    }

    #[test]
    fn loading_groups_drops_a_warmed_group_from_the_prior_generation() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('r1', 'a1', '[\"a1\"]', 'Ride')",
                [],
            )
            .unwrap();
        assert!(super::pooled::group_by_id(&engine.db, "r1").is_some());
        engine
            .db
            .execute("DELETE FROM route_groups WHERE id = 'r1'", [])
            .unwrap();

        engine.load_groups().unwrap();

        assert!(super::pooled::group_by_id(&engine.db, "r1").is_none());
    }

    #[test]
    fn a_failed_group_save_keeps_the_prior_catalogue_and_a_retry_due() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let track: Vec<GpsPoint> = (0..12)
            .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.0005, 7.0))
            .collect();
        engine
            .add_activity("a1".to_string(), track.clone(), "Ride".to_string())
            .unwrap();
        engine.get_groups();
        let before: Vec<Vec<String>> = engine
            .groups
            .iter()
            .map(|group| group.activity_ids.clone())
            .collect();
        let identity = engine.route_identity_blob();
        let route_id = engine.groups[0].group_id.clone();
        let stored_before: String = engine
            .db
            .query_row(
                "SELECT activity_ids FROM route_groups WHERE id = ?",
                [&route_id],
                |row| row.get(0),
            )
            .unwrap();
        engine
            .add_activity("a2".to_string(), track, "Ride".to_string())
            .unwrap();
        engine.db.commit_hook(Some(|| true)).unwrap();

        engine.recompute_groups();

        assert!(engine.groups_are_dirty());
        let after: Vec<Vec<String>> = engine
            .groups
            .iter()
            .map(|group| group.activity_ids.clone())
            .collect();
        assert_eq!(after, before);
        assert_eq!(engine.route_identity_blob(), identity);
        let stored_after: String = engine
            .db
            .query_row(
                "SELECT activity_ids FROM route_groups WHERE id = ?",
                [&route_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored_after, stored_before);
        engine.db.commit_hook(Some(|| false)).unwrap();
        assert!(
            engine
                .get_groups()
                .iter()
                .any(|group| group.activity_ids.contains(&"a2".to_string()))
        );
        assert!(!engine.groups_are_dirty());
    }

    #[test]
    fn a_removed_ride_is_dropped_from_its_stored_route_after_a_reload() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["a1", "a2", "a3"] {
            engine
                .add_activity(id.to_string(), loop_track(), "Ride".to_string())
                .unwrap();
        }
        engine.get_groups();
        engine.remove_activity("a3").unwrap();
        // A process kill drops the in-memory dirty flag and the loaded groups.
        engine.set_groups_dirty(false);

        engine.load_groups().unwrap();

        assert!(engine.groups_are_dirty());
        assert!(
            engine
                .get_groups()
                .iter()
                .all(|group| !group.activity_ids.contains(&"a3".to_string()))
        );
    }

    fn loop_track() -> Vec<GpsPoint> {
        (0..12)
            .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.0005, 7.0))
            .collect()
    }

    fn match_rows_naming(engine: &PersistentEngine, id: &str) -> i64 {
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM activity_matches WHERE activity_id = ?",
                [id],
                |row| row.get(0),
            )
            .unwrap()
    }

    #[test]
    fn an_incremental_regroup_drops_a_removed_member_from_its_route() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["a1", "a2", "a3"] {
            engine
                .add_activity(id.to_string(), loop_track(), "Ride".to_string())
                .unwrap();
        }
        assert_eq!(engine.get_groups().len(), 1);

        engine.remove_activity("a2").unwrap();
        engine
            .add_activity("a4".to_string(), loop_track(), "Ride".to_string())
            .unwrap();
        let groups = engine.get_groups().to_vec();

        assert_eq!(groups.len(), 1);
        let mut members = groups[0].activity_ids.clone();
        members.sort();
        assert_eq!(members, vec!["a1", "a3", "a4"]);
        let stored_count: i64 = engine
            .db
            .query_row(
                "SELECT activity_count FROM route_groups WHERE id = ?",
                [&groups[0].group_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored_count, 3);
        assert_eq!(match_rows_naming(&engine, "a2"), 0);
    }

    #[test]
    fn an_incremental_regroup_picks_a_new_representative_when_the_removed_one_held_the_role() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["a1", "a2", "a3"] {
            engine
                .add_activity(id.to_string(), loop_track(), "Ride".to_string())
                .unwrap();
        }
        let removed = engine.get_groups()[0].representative_id.clone();

        engine.remove_activity(&removed).unwrap();
        engine
            .add_activity("a4".to_string(), loop_track(), "Ride".to_string())
            .unwrap();
        let groups = engine.get_groups().to_vec();

        assert_eq!(groups.len(), 1);
        assert_ne!(groups[0].representative_id, removed);
        assert!(
            groups[0]
                .activity_ids
                .contains(&groups[0].representative_id)
        );
        assert_eq!(match_rows_naming(&engine, &removed), 0);
    }

    #[test]
    fn regroup_replaces_a_warmed_groups_members() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let track: Vec<GpsPoint> = (0..12)
            .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.0005, 7.0))
            .collect();
        engine
            .add_activity("a1".to_string(), track.clone(), "Ride".to_string())
            .unwrap();
        let group_id = engine.get_groups()[0].group_id.clone();
        assert_eq!(
            super::pooled::group_by_id(&engine.db, &group_id)
                .unwrap()
                .activity_ids,
            vec!["a1"]
        );

        engine
            .add_activity("a2".to_string(), track, "Ride".to_string())
            .unwrap();
        engine.get_groups();

        assert_eq!(
            super::pooled::group_by_id(&engine.db, &group_id)
                .unwrap()
                .activity_ids
                .len(),
            2
        );
    }

    #[test]
    fn every_catalogue_clear_drops_warmed_section_reads() {
        for clear in [0, 1, 2] {
            let mut engine = PersistentEngine::in_memory().unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at)
                 VALUES ('s1', 'auto', 'Section 1', 'Ride', '[]', 400.0, 0, 1,
                    '2026-01-01T00:00:00Z')",
                    [],
                )
                .unwrap();
            engine.load_sections().unwrap();
            assert!(engine.get_section_by_id("s1").is_some());

            match clear {
                0 => engine.clear().unwrap(),
                1 => engine.clear_routes_and_sections().unwrap(),
                _ => {
                    engine.clear_derived().unwrap();
                }
            }

            assert!(engine.get_section_by_id("s1").is_none(), "clear {clear}");
        }
    }

    /// Route numbers follow the order the groups formed in date order, then
    /// member count, then stable id.
    mod numbering_order {
        use super::{formation_order, mint_order};
        use std::cmp::Ordering;

        fn group(id: &str, sport: &str, members: usize) -> tracematch::RouteGroup {
            tracematch::RouteGroup {
                group_id: id.to_string(),
                representative_id: format!("{id}_0"),
                activity_ids: (0..members).map(|i| format!("{id}_{i}")).collect(),
                sport_type: sport.to_string(),
                bounds: None,
                custom_name: None,
                best_time: None,
                avg_time: None,
                best_pace: None,
                best_activity_id: None,
            }
        }

        fn formed(date: i64, id: &str) -> Option<(i64, String)> {
            Some((date, id.to_string()))
        }

        #[test]
        fn the_group_formed_first_is_numbered_first_whatever_its_size() {
            let small = group("g2", "Ride", 2);
            let big = group("g1", "Ride", 9);
            let (small_key, big_key) = (formed(100, "a"), formed(200, "b"));
            assert_eq!(
                formation_order((&small, &small_key), (&big, &big_key)),
                Ordering::Less
            );
            assert_eq!(
                formation_order((&big, &big_key), (&small, &small_key)),
                Ordering::Greater
            );
        }

        #[test]
        fn groups_formed_on_one_ride_fall_back_to_size_then_id() {
            let key = formed(100, "a");
            let (small, big) = (group("g1", "Ride", 2), group("g2", "Ride", 9));
            assert_eq!(
                formation_order((&big, &key), (&small, &key)),
                Ordering::Less
            );
        }

        #[test]
        fn a_group_with_no_dated_member_is_numbered_last() {
            let (dated, undated) = (group("g2", "Ride", 2), group("g1", "Ride", 9));
            assert_eq!(
                formation_order((&dated, &formed(5, "a")), (&undated, &None)),
                Ordering::Less
            );
        }

        #[test]
        fn the_bigger_group_is_numbered_first() {
            assert_eq!(
                mint_order(&group("g1", "Walk", 9), &group("g2", "Ride", 2)),
                Ordering::Less
            );
        }

        #[test]
        fn sport_does_not_rank_a_group() {
            assert_eq!(
                mint_order(&group("g1", "Walk", 4), &group("g2", "Ride", 4)),
                Ordering::Less,
                "tied on members, the id settles it, not the alphabet of the sports"
            );
            assert_eq!(
                mint_order(&group("g2", "Ride", 4), &group("g1", "Walk", 4)),
                Ordering::Greater
            );
        }

        #[test]
        fn a_tie_settles_on_the_id_so_two_runs_number_the_same_way() {
            let a = group("g1", "Ride", 4);
            let b = group("g2", "Ride", 4);
            assert_eq!(mint_order(&a, &b), Ordering::Less);
            assert_eq!(mint_order(&b, &a), Ordering::Greater);
            assert_eq!(mint_order(&a, &a), Ordering::Equal);
        }
    }

    /// Two sections over three activities, four routes, with one exclusion on
    /// each side of the join: `a3`'s pass through `s2` and `a2`'s match on `r4`.
    fn engine_with_routes_and_sections() -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        for id in ["a1", "a2", "a3"] {
            engine
                .add_activity(
                    id.to_string(),
                    vec![GpsPoint::new(46.2, 7.3), GpsPoint::new(46.21, 7.31)],
                    "Ride".to_string(),
                )
                .unwrap();
        }
        for sid in ["s1", "s2"] {
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES (?, 'auto', ?, 'Ride', '[]', 400.0, 0, 1, '2026-01-01T00:00:00Z',
                        46.2, 46.21, 7.3, 7.31)",
                    params![sid, sid],
                )
                .unwrap();
        }
        for (sid, aid, excluded) in [
            ("s1", "a1", 0),
            ("s1", "a2", 0),
            ("s2", "a2", 0),
            ("s2", "a3", 1),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters, excluded)
                     VALUES (?, ?, 'same', 0, 2, 400.0, ?)",
                    params![sid, aid, excluded],
                )
                .unwrap();
        }
        for (rid, aid, excluded) in [
            ("r1", "a1", 0),
            ("r2", "a1", 0),
            ("r2", "a2", 0),
            ("r3", "a3", 0),
            ("r4", "a2", 1),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO activity_matches (route_id, activity_id, match_percentage,
                        direction, excluded)
                     VALUES (?, ?, 100.0, 'same', ?)",
                    params![rid, aid, excluded],
                )
                .unwrap();
        }
        for rid in ["r1", "r2", "r3", "r4"] {
            engine
                .db
                .execute(
                    "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                        activity_count)
                     VALUES (?, 'a1', '[]', 'Ride', 2)",
                    params![rid],
                )
                .unwrap();
        }
        // The rows above stand in for a saved regroup; a dirty flag would
        // have `get_groups` rewrite them from the activities' empty signatures.
        engine.groups_dirty = false;
        engine
    }

    #[test]
    fn a_section_read_carries_the_routes_its_activities_are_grouped_into() {
        let engine = engine_with_routes_and_sections();

        let s1 = engine.get_section("s1").unwrap();
        assert_eq!(s1.route_ids, Some(vec!["r1".to_string(), "r2".to_string()]));

        let s2 = engine.get_section("s2").unwrap();
        assert_eq!(s2.route_ids, Some(vec!["r2".to_string()]));
    }

    #[test]
    fn a_section_names_only_the_routes_the_routes_list_shows() {
        let engine = engine_with_routes_and_sections();
        engine
            .db
            .execute(
                "UPDATE route_groups SET activity_count = 1 WHERE id = 'r1'",
                [],
            )
            .unwrap();

        let s1 = engine.get_section("s1").unwrap();
        assert_eq!(s1.route_ids, Some(vec!["r2".to_string()]));

        let routes = engine.route_ids_for_sections(&["s1".to_string(), "s2".to_string()]);
        assert_eq!(routes["s1"], vec!["r2"]);
        assert_eq!(routes["s2"], vec!["r2"]);
    }

    #[test]
    fn the_section_list_carries_route_ids_on_every_row() {
        let engine = engine_with_routes_and_sections();

        let mut sections = engine.get_sections_by_type(None);
        sections.sort_by(|a, b| a.id.cmp(&b.id));

        let routes: Vec<Option<Vec<String>>> = sections.into_iter().map(|s| s.route_ids).collect();
        assert_eq!(
            routes,
            vec![
                Some(vec!["r1".to_string(), "r2".to_string()]),
                Some(vec!["r2".to_string()]),
            ]
        );
    }

    #[test]
    fn the_batch_read_names_each_section_once_per_route_and_honours_both_exclusions() {
        let engine = engine_with_routes_and_sections();

        let routes = engine.route_ids_for_sections(&["s1".to_string(), "s2".to_string()]);

        assert_eq!(routes["s1"], vec!["r1", "r2"]);
        assert_eq!(routes["s2"], vec!["r2"]);
        assert!(engine.route_ids_for_sections(&[]).is_empty());
    }

    #[test]
    fn a_route_read_names_the_visible_sections_its_activities_pass_through() {
        let engine = engine_with_routes_and_sections();

        assert_eq!(engine.section_ids_for_route("r2"), vec!["s1", "s2"]);
        assert_eq!(engine.section_ids_for_route("r1"), vec!["s1"]);
        assert!(
            engine.section_ids_for_route("r3").is_empty(),
            "a3's pass is excluded"
        );
        assert!(
            engine.section_ids_for_route("r4").is_empty(),
            "a2's match is excluded"
        );
        assert!(engine.section_ids_for_route("r9").is_empty());

        engine
            .db
            .execute("UPDATE sections SET disabled = 1 WHERE id = 's2'", [])
            .unwrap();
        assert_eq!(engine.section_ids_for_route("r2"), vec!["s1"]);
    }

    #[test]
    fn a_section_no_route_covers_carries_an_empty_list_not_none() {
        let engine = engine_with_routes_and_sections();
        engine
            .db
            .execute("DELETE FROM activity_matches", [])
            .unwrap();

        assert_eq!(engine.get_section("s1").unwrap().route_ids, Some(vec![]));
    }
}

/// Counting the statements a regroup runs is how the signature load proves it
/// reads the table once rather than once per activity.
#[cfg(test)]
mod regroup_signature_reads {
    use crate::poison::Recover;
    use std::sync::Mutex;

    use super::PersistentEngine;
    use tracematch::GpsPoint;

    static SQL: Mutex<Vec<String>> = Mutex::new(Vec::new());

    fn record(sql: &str) {
        SQL.lock_recover().push(sql.to_string());
    }

    fn reset() {
        SQL.lock_recover().clear();
    }

    /// Statements that read one activity's signature row, the per-activity
    /// shape the LRU miss runs.
    fn per_activity_reads() -> usize {
        SQL.lock_recover()
            .iter()
            .filter(|sql| sql.contains("FROM signatures WHERE activity_id ="))
            .count()
    }

    fn track(seed: f64) -> Vec<GpsPoint> {
        (0..12)
            .map(|i| GpsPoint {
                latitude: 46.0 + seed * 0.01 + f64::from(i) * 0.0005,
                longitude: 7.0 + seed * 0.01,
                elevation: None,
            })
            .collect()
    }

    fn engine_with(activities: usize) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let batch: Vec<(String, Vec<GpsPoint>, String)> = (0..activities)
            .map(|i| {
                (
                    format!("a{i}"),
                    track(f64::from(i as u32)),
                    "Ride".to_string(),
                )
            })
            .collect();
        engine.add_activities_batch(batch).unwrap();
        engine
    }

    /// Scenario: the signature cache holds 200 entries and a regroup walks
    /// every activity through it, so past 200 the walk evicts what it just
    /// loaded and every regroup decodes every blob one row at a time.
    ///
    /// Expected behaviour: the regroup reads the signatures it needs in one
    /// statement, so a library twice the cache size costs no per-row reads.
    #[test]
    fn a_regroup_past_the_cache_size_reads_no_signature_row_by_itself() {
        let mut engine = engine_with(400);
        crate::test_trace::trace_statements!(engine.db, record);

        reset();
        let grouped = engine.get_groups().len();

        assert_eq!(
            per_activity_reads(),
            0,
            "the regroup read signatures one row at a time"
        );
        assert!(grouped > 0, "the regroup produced no groups at all");

        // The second pass is the one the cache was supposed to serve, and the
        // one that used to pay the whole walk again.
        reset();
        engine.groups_dirty = true;
        let again = engine.get_groups().len();

        assert_eq!(
            per_activity_reads(),
            0,
            "the second regroup read row by row"
        );
        assert_eq!(again, grouped, "the same library grouped differently");
        crate::test_trace::untrace(&mut engine.db);
    }
}
