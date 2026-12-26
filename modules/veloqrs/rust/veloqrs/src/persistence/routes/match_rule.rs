//! The match rule the stored groups were made under, the matcher revision the
//! signatures were built under, and the rebuild when either moves.

use super::*;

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
pub(crate) const ROUTE_MATCHER_REVISION: u32 = 4;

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
            super::super::activities::write_signature(conn, id, &signature)?;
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
            super::super::activity_lines::write(conn, id, &points)?;
            rebuilt += 1;
        }
    }
    stamp_signatures_matcher_revision(conn)?;
    Ok(rebuilt)
}

/// A ride that arrives with its track and no signature, as a restored one
/// does, reads as a signature no route holds, and the next load owes the
/// library a regroup, so a restore builds them. The activities owed one are
/// built one at a time, each its own guarded write. A track too short or
/// unreadable to build one is left alone.
pub(crate) fn ids_missing_signatures(conn: &Connection) -> SqlResult<Vec<String>> {
    conn.prepare(
        "SELECT g.activity_id FROM gps_tracks g
         WHERE NOT EXISTS (SELECT 1 FROM signatures s WHERE s.activity_id = g.activity_id)",
    )?
    .query_map([], |row| row.get(0))?
    .collect()
}

/// Build and store one activity's signature. False when its track is absent
/// or does not read, or holds too little to match.
pub(crate) fn build_signature(
    conn: &Connection,
    id: &str,
    config: &tracematch::MatchConfig,
) -> SqlResult<bool> {
    let Some(blob) = codec::track_blob(conn, id)? else {
        return Ok(false);
    };
    let codec::TrackRead::Present(points) = codec::TrackRead::of_row(conn, id, &blob) else {
        return Ok(false);
    };
    let Some(signature) = RouteSignature::from_points(id, &points, config) else {
        return Ok(false);
    };
    super::super::activities::write_signature(conn, id, &signature)?;
    Ok(true)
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

pub(super) fn has_ungrouped_usable_signature(
    conn: &Connection,
    groups: &[RouteGroup],
) -> SqlResult<bool> {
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

    let (signatures, corrupt) = super::super::regroup::load_all_signatures(conn)?;
    if !super::super::sections::detection::pool_is_usable(signatures.len(), corrupt.len()) {
        return Ok(false);
    }
    Ok(signatures
        .iter()
        .any(|signature| !members.contains(signature.activity_id.as_str())))
}
