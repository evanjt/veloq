//! The route regroup that runs off the engine write lock.
//!
//! Grouping, the match percentages and the save run on a connection of their
//! own, and the engine lock is taken once at the end, to adopt what was saved.
//! A detection run regroups through the same compute and save, and one slot
//! keeps a single regroup in flight between that run and the worker here.

use crate::poison::Recover;
use rusqlite::{Connection, OptionalExtension, Result as SqlResult};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tracematch::{Bounds, MatchConfig, RouteGroup, RouteSignature};

use super::ActivityBoundsEntry;
use super::PersistentEngine;
use super::attempts::now_ms;
use super::codec::TrackRead;
use super::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunDetail, RunKey, RunOutcome, record_keyed_job_run_detail,
    write_keyed_run,
};
use super::route_identity::{
    RouteIdentity, advance_group_generation, load_identity, note_group_commit_off_engine,
    read_group_generation,
};
use super::routes::load_groups_from_db;
use super::sections::detection::{log_corrupt_tracks, pool_is_usable, worker_write};
use super::sections::track_pool::CorruptTrack;
use crate::{ActivityMatchInfo, GpsPoint};
use rstar::RTree;

/// Load all route signatures from the DB (standalone, no engine needed).
/// Returns the signatures that decoded and the ones that did not, so the
/// caller decides whether a reduced pool may be grouped over. A statement or
/// row that cannot be read is an error, never an empty pool.
pub(super) fn load_all_signatures(
    conn: &Connection,
) -> SqlResult<(Vec<RouteSignature>, Vec<CorruptTrack>)> {
    let mut stmt = conn.prepare(
        "SELECT activity_id, points, start_point_lat, start_point_lng,
                end_point_lat, end_point_lng, total_distance
         FROM signatures",
    )?;

    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Vec<u8>>(1)?,
            GpsPoint::new(row.get(2)?, row.get(3)?),
            GpsPoint::new(row.get(4)?, row.get(5)?),
            row.get::<_, f64>(6)?,
        ))
    })?;

    let mut signatures: Vec<RouteSignature> = Vec::new();
    let mut corrupt: Vec<CorruptTrack> = Vec::new();

    for row in rows {
        match decode_signature(row?) {
            Ok(signature) => signatures.push(signature),
            Err(track) => corrupt.push(track),
        }
    }

    Ok((signatures, corrupt))
}

/// One `signatures` row as the reads above take it: the id, the points blob,
/// the start and end points and the length.
type SignatureRow = (String, Vec<u8>, GpsPoint, GpsPoint, f64);

fn decode_signature(
    (id, blob, start_point, end_point, total_distance): SignatureRow,
) -> Result<RouteSignature, CorruptTrack> {
    let points: Vec<GpsPoint> = match TrackRead::from_blob(&blob) {
        TrackRead::Present(points) => points,
        TrackRead::Missing => Vec::new(),
        TrackRead::Corrupt(reason) => {
            return Err(CorruptTrack {
                activity_id: id,
                reason,
            });
        }
    };
    let bounds = Bounds::from_points(&points).unwrap_or(Bounds {
        min_lat: 0.0,
        max_lat: 0.0,
        min_lng: 0.0,
        max_lng: 0.0,
    });
    let center = bounds.center();
    Ok(RouteSignature {
        activity_id: id,
        points,
        total_distance,
        start_point,
        end_point,
        bounds,
        center,
    })
}

/// The signatures of `ids`, each looked up by key, skipping an id that has
/// none. `None` when one cannot be read or decoded, which leaves the decision
/// to the read of the whole pool and its tolerance for unreadable rows.
fn signatures_of<'a>(
    conn: &Connection,
    ids: impl IntoIterator<Item = &'a str>,
) -> Option<Vec<RouteSignature>> {
    let read = || -> SqlResult<Vec<SignatureRow>> {
        let mut stmt = conn.prepare_cached(
            "SELECT activity_id, points, start_point_lat, start_point_lng,
                    end_point_lat, end_point_lng, total_distance
             FROM signatures WHERE activity_id = ?1",
        )?;
        let mut rows = Vec::new();
        for id in ids {
            let row = stmt
                .query_row([id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Vec<u8>>(1)?,
                        GpsPoint::new(row.get(2)?, row.get(3)?),
                        GpsPoint::new(row.get(4)?, row.get(5)?),
                        row.get::<_, f64>(6)?,
                    ))
                })
                .optional()?;
            rows.extend(row);
        }
        Ok(rows)
    };
    let rows = match read() {
        Ok(rows) => rows,
        Err(error) => {
            log::warn!("veloqrs: [regroup] signatures unreadable by key: {error}");
            return None;
        }
    };
    let mut signatures = Vec::with_capacity(rows.len());
    for row in rows {
        match decode_signature(row) {
            Ok(signature) => signatures.push(signature),
            Err(track) => {
                log::warn!(
                    "veloqrs: [regroup] signature of {} unreadable: {}",
                    track.activity_id,
                    track.reason
                );
                return None;
            }
        }
    }
    Some(signatures)
}

/// The signatures of every one of `ids`, `None` when one has none or cannot
/// be read.
fn every_signature_of(conn: &Connection, ids: &[&str]) -> Option<Vec<RouteSignature>> {
    let signatures = signatures_of(conn, ids.iter().copied())?;
    (signatures.len() == ids.len()).then_some(signatures)
}

/// Members whose signatures are read at once to take their outlines.
const OUTLINE_READ_CHUNK: usize = 32;

/// The outline of every one of `ids`, each signature read a chunk at a time
/// and dropped once its outline is taken. `None` when one has no signature or
/// cannot be read.
fn outlines_of(conn: &Connection, ids: &[&str]) -> Option<Vec<tracematch::MemberOutline>> {
    let mut outlines = Vec::with_capacity(ids.len());
    for chunk in ids.chunks(OUTLINE_READ_CHUNK) {
        let signatures = every_signature_of(conn, chunk)?;
        outlines.extend(signatures.iter().map(tracematch::MemberOutline::of));
    }
    Some(outlines)
}

/// The signatures a regroup may group over, or `None` when it must keep the
/// catalogue it holds: the pool could not be read, too much of it is
/// unreadable, or nothing is left of it. Both regroup writers go through this,
/// so neither can dissolve routes and delete their names over a pool the other
/// would have refused.
pub(super) fn usable_signatures(conn: &Connection, context: &str) -> Option<Vec<RouteSignature>> {
    let (signatures, corrupt) = match load_all_signatures(conn) {
        Ok(pool) => pool,
        Err(e) => {
            log::error!(
                "veloqrs: [{context}] Keeping the existing groups: signatures unreadable: {e}"
            );
            return None;
        }
    };
    if !corrupt.is_empty() {
        log_corrupt_tracks(context, signatures.len(), &corrupt);
        if !pool_is_usable(signatures.len(), corrupt.len()) {
            log::error!(
                "veloqrs: [{context}] Keeping the existing groups: too much of the signature pool is unreadable to regroup over"
            );
            return None;
        }
    }
    if signatures.is_empty() {
        return None;
    }
    Some(signatures)
}

/// Which grouping a regroup runs over `signatures`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum GroupingMode {
    /// Only the signatures no live group holds are compared against the
    /// existing groups.
    Incremental,
    /// Every pair is evaluated again.
    Full,
}

/// Group `signatures` over the catalogue held in `existing_groups`, and say
/// which grouping ran. The one pipeline both regroup writers run: seed from
/// the groups that still have live members, split the pool into signatures
/// already grouped and new ones, and group incrementally unless there is
/// nothing to seed from, nothing new, nearly everything is new, or the match
/// rule changed (which re-evaluates pairs the incremental path never looks at).
pub(super) fn group_pool(
    signatures: &[RouteSignature],
    existing_groups: &[RouteGroup],
    chosen: &HashSet<String>,
    moved: &HashSet<String>,
    rule_changed: bool,
    match_config: &MatchConfig,
) -> (tracematch::GroupingResult, GroupingMode) {
    let live: HashSet<&str> = signatures.iter().map(|s| s.activity_id.as_str()).collect();
    let seed_groups = super::routes::groups_of_live_members(existing_groups, &live, moved);
    let already_grouped: HashSet<&str> = seed_groups
        .iter()
        .flat_map(|g| g.activity_ids.iter().map(|s| s.as_str()))
        .collect();
    let (existing_sigs, new_sigs): (Vec<_>, Vec<_>) = signatures
        .iter()
        .cloned()
        .partition(|s| already_grouped.contains(s.activity_id.as_str()));

    // A ride whose track moved is paired like a new one, but alone it leaves
    // the routes it left unjudged, which the whole pool does.
    let incremental = !seed_groups.is_empty()
        && new_sigs.iter().any(|s| !moved.contains(&s.activity_id))
        && (new_sigs.len() as f64) < (signatures.len() as f64 * 0.9)
        && !rule_changed;
    if incremental {
        log::info!(
            "[regroup] INCREMENTAL: {} new vs {} existing",
            new_sigs.len(),
            existing_sigs.len()
        );
        let result = tracematch::group_incremental_with_matches(
            &new_sigs,
            &super::routes::groups_keeping_chosen_representatives(&seed_groups, chosen),
            &existing_sigs,
            match_config,
        );
        (result, GroupingMode::Incremental)
    } else {
        log::info!("[regroup] FULL: {} signatures", signatures.len());
        let result = tracematch::group_signatures_parallel_with_matches(signatures, match_config);
        (result, GroupingMode::Full)
    }
}

/// Whether this process has a memory limit its grouping must stay under.
static MEMORY_LIMITED: AtomicBool = AtomicBool::new(false);

/// Mark the process as one with a memory limit, such as the iOS notification
/// extension, so a near grouping runs its pairs on one thread.
pub(crate) fn limit_grouping_memory() {
    MEMORY_LIMITED.store(true, Ordering::Release);
}

/// The pool a near grouping's pairs run on: one thread in a process with a
/// memory limit, so the resampled copies alive at once do not depend on how
/// many workers there are, and `None`, the app's own pool, everywhere else.
fn grouping_pool() -> Option<&'static rayon::ThreadPool> {
    static ONE: OnceLock<Option<rayon::ThreadPool>> = OnceLock::new();
    if !MEMORY_LIMITED.load(Ordering::Acquire) {
        return None;
    }
    ONE.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(1)
            .thread_name(|_| "veloq-group".to_string())
            .build()
            .ok()
    })
    .as_ref()
}

/// How far from a new ride's bounds another ride's bounds may lie and the two
/// still group. A ride's start and end, or a loop's start, have to come within
/// the endpoint threshold of the other ride; the pad is twice that, so the
/// conversion of metres to degrees, taken at one latitude of the box, cannot
/// leave a reachable ride out.
pub(super) fn reach_metres(match_config: &MatchConfig) -> f64 {
    2.0 * match_config.endpoint_threshold
}

/// What grouping the rides no held route holds reads, when it reads only the
/// signatures those rides can reach: the new rides' signatures, the held
/// routes the grouping can change with every member's signature, and the
/// routes it leaves as they are held.
pub(super) struct NearPool {
    pub(super) new: Vec<RouteSignature>,
    pub(super) reached: Vec<RouteGroup>,
    /// Which new rides and reached routes can group with one another. Each is
    /// grouped and measured alone, so only its members are held at once.
    components: Vec<ReachComponent>,
    untouched: Vec<RouteGroup>,
}

/// Indices into [`NearPool`]'s `new` and `reached`: the rides and routes that
/// are linked, directly or through each other, by what one ride reaches.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct ReachComponent {
    pub(super) new: Vec<usize>,
    pub(super) groups: Vec<usize>,
}

/// What a new ride reaches: another new ride or a reached route.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Reach {
    New(usize),
    Group(usize),
}

/// Split `new_count` new rides and `group_count` reached routes into the sets
/// that cannot affect one another, given what each new ride reaches. A ride
/// only groups with what it reaches, so two sets share no pair to compare and
/// grouping one at a time gives the grouping of all of them at once. Every
/// ride and route lands in exactly one set, in index order.
pub(super) fn reach_components(
    new_count: usize,
    group_count: usize,
    reaches: &[Vec<Reach>],
) -> Vec<ReachComponent> {
    fn root(parent: &mut [usize], mut at: usize) -> usize {
        while parent[at] != at {
            parent[at] = parent[parent[at]];
            at = parent[at];
        }
        at
    }
    let node = |reach: Reach| match reach {
        Reach::New(at) => at,
        Reach::Group(at) => new_count + at,
    };
    let mut parent: Vec<usize> = (0..new_count + group_count).collect();
    for (from, reached) in reaches.iter().enumerate() {
        for &to in reached {
            let (a, b) = (root(&mut parent, from), root(&mut parent, node(to)));
            if a != b {
                parent[a.max(b)] = a.min(b);
            }
        }
    }
    let mut at_root: BTreeMap<usize, ReachComponent> = BTreeMap::new();
    for at in 0..new_count + group_count {
        let found = at_root.entry(root(&mut parent, at)).or_default();
        if at < new_count {
            found.new.push(at);
        } else {
            found.groups.push(at - new_count);
        }
    }
    at_root.into_values().collect()
}

/// Read what grouping the rides no held route holds into `existing_groups`
/// needs, and no more. A ride's endpoints, or a loop's start, have to come
/// within the endpoint threshold of another ride's line for the two to group,
/// so `near` answers, from the bounds held in memory, which rides one new
/// signature can reach. Every member of a route holding one of those is read,
/// since the grouping measures and splits a route it adds to whole, and so is
/// every member of a route that lost a ride or holds a ride whose track moved.
///
/// `live` is every activity with a stored track. `None` when the whole pool
/// is grouped instead, as `group_pool` decides it: nothing is held to seed
/// from, nothing new is waiting, nearly everything is new, or a signature this
/// grouping needs cannot be read.
pub(super) fn near_pool(
    conn: &Connection,
    existing_groups: &[RouteGroup],
    live: &HashSet<&str>,
    near: impl Fn(&RouteSignature) -> Vec<String>,
    moved: &HashSet<String>,
) -> Option<NearPool> {
    let mut seed: Vec<RouteGroup> = Vec::new();
    let mut touched: BTreeSet<usize> = BTreeSet::new();
    for group in existing_groups {
        let Some(kept) = super::routes::held_members(group, live, moved) else {
            continue;
        };
        if kept.activity_ids.len() != group.activity_ids.len() || kept.representative_id.is_empty()
        {
            touched.insert(seed.len());
        }
        seed.push(kept);
    }
    if seed.is_empty() {
        return None;
    }
    let holder: HashMap<&str, usize> = seed
        .iter()
        .enumerate()
        .flat_map(|(at, group)| group.activity_ids.iter().map(move |id| (id.as_str(), at)))
        .collect();
    let mut pending: Vec<&str> = live
        .iter()
        .copied()
        .filter(|id| !holder.contains_key(id))
        .collect();
    // A route that lost a member, holds a moved track or has no reference is
    // grouped again from its own members whether or not anything is new.
    if pending.is_empty() && touched.is_empty() {
        return None;
    }
    if !pending.is_empty() && pending.len() as f64 >= live.len() as f64 * 0.9 {
        return None;
    }
    pending.sort_unstable();
    let new = if pending.is_empty() {
        Vec::new()
    } else {
        let new = signatures_of(conn, pending.iter().copied())?;
        if new.is_empty() {
            return None;
        }
        new
    };
    let new_at: HashMap<&str, usize> = new
        .iter()
        .enumerate()
        .map(|(at, signature)| (signature.activity_id.as_str(), at))
        .collect();
    let mut reaches: Vec<Vec<(usize, Option<usize>)>> = Vec::with_capacity(new.len());
    for signature in &new {
        let mut found = Vec::new();
        for id in near(signature) {
            if let Some(&at) = holder.get(id.as_str()) {
                touched.insert(at);
                found.push((at, None));
            } else if let Some(&at) = new_at.get(id.as_str()) {
                found.push((0, Some(at)));
            }
        }
        reaches.push(found);
    }
    let reached_at: HashMap<usize, usize> = touched
        .iter()
        .enumerate()
        .map(|(reached, &seeded)| (seeded, reached))
        .collect();
    let reaches: Vec<Vec<Reach>> = reaches
        .into_iter()
        .map(|found| {
            found
                .into_iter()
                .map(|(seeded, other)| match other {
                    Some(at) => Reach::New(at),
                    None => Reach::Group(reached_at[&seeded]),
                })
                .collect()
        })
        .collect();
    let components = reach_components(new.len(), touched.len(), &reaches);
    let mut reached = Vec::with_capacity(touched.len());
    let mut untouched = Vec::with_capacity(seed.len() - touched.len());
    for (at, group) in seed.into_iter().enumerate() {
        if touched.contains(&at) {
            reached.push(group);
        } else {
            untouched.push(group);
        }
    }
    Some(NearPool {
        new,
        reached,
        components,
        untouched,
    })
}

/// Group a [`NearPool`]: the new rides incrementally into the routes they
/// reach, as `group_pool` groups them into the whole catalogue, and every
/// route they do not reach as it is held. The members of one set of linked
/// rides and routes are grouped before the next set's: their outlines are
/// held, and their signatures read a chunk at a time and dropped, so what is
/// held does not rise with a reached route's member count. `None` when a
/// member's signature cannot be read.
pub(super) fn group_near(
    conn: &Connection,
    pool: NearPool,
    chosen: &HashSet<String>,
    match_config: &MatchConfig,
) -> Option<tracematch::GroupingResult> {
    log::info!(
        "[regroup] NEAR: {} new against {} of {} routes",
        pool.new.len(),
        pool.reached.len(),
        pool.reached.len() + pool.untouched.len()
    );
    let mut groups: Vec<RouteGroup> = Vec::new();
    let mut activity_matches = HashMap::new();
    for component in &pool.components {
        let reached: Vec<RouteGroup> = component
            .groups
            .iter()
            .map(|&at| pool.reached[at].clone())
            .collect();
        if component.new.is_empty() {
            // Nothing new reaches these routes, so each is grouped fresh from
            // its own members: it picks a reference, measures again and parts
            // if what it lost was the only link between two halves.
            let ids: Vec<&str> = reached
                .iter()
                .flat_map(|group| group.activity_ids.iter().map(String::as_str))
                .collect();
            let signatures = every_signature_of(conn, &ids)?;
            let result =
                tracematch::group_signatures_parallel_with_matches(&signatures, match_config);
            groups.extend(result.groups);
            activity_matches.extend(result.activity_matches);
            continue;
        }
        let new: Vec<RouteSignature> = component
            .new
            .iter()
            .map(|&at| pool.new[at].clone())
            .collect();
        let wanted: Vec<&str> = reached
            .iter()
            .flat_map(|group| group.activity_ids.iter().map(String::as_str))
            .collect();
        let outlines = outlines_of(conn, &wanted)?;
        let result = tracematch::group_incremental_with_loader(
            &new,
            &super::routes::groups_keeping_chosen_representatives(&reached, chosen),
            &outlines,
            |ids: &[&str]| every_signature_of(conn, ids),
            match_config,
            grouping_pool(),
        )?;
        groups.extend(result.groups);
        activity_matches.extend(result.activity_matches);
    }
    groups.sort_by(|a, b| a.group_id.cmp(&b.group_id));
    groups.extend(pool.untouched);
    Some(tracematch::GroupingResult {
        groups,
        activity_matches,
    })
}

/// The catalogue a background regroup starts from, as the engine held it when
/// the regroup was scheduled.
pub(crate) struct HeldCatalogue<'a> {
    /// The groups the engine held at `generation`.
    pub(crate) groups: &'a [RouteGroup],
    pub(crate) generation: u64,
    /// The members whose stored track was replaced since `groups` were drawn.
    pub(crate) moved_tracks: &'a HashSet<String>,
    /// Every stored track's bounds, which say which rides a new one can reach.
    pub(crate) reach: &'a RTree<ActivityBoundsEntry>,
}

/// Every stored match row, by route.
type HeldMatches = HashMap<String, Vec<ActivityMatchInfo>>;

/// Compute route groups from DB signatures and save them back, and say what
/// became of the save. Runs on the background thread so it doesn't block the
/// JS thread.
///
/// `held.groups` is the catalogue the engine held at `held.generation`. When a
/// group write has committed since, the save is refused and the committed
/// catalogue is what the run goes on with: it is newer than this grouping, and
/// the next foreground regroup starts from it.
pub(crate) fn recompute_and_save_groups(
    conn: &Connection,
    install: u64,
    match_config: &MatchConfig,
    held: &HeldCatalogue<'_>,
) -> (Vec<RouteGroup>, GroupSave) {
    recompute_and_save_groups_of(conn, install, match_config, held, None, None)
}

/// [`recompute_and_save_groups`] inside a detection run, whose own row the
/// apply files: the save writes its route history under `key` and no regroup
/// row of its own.
pub(crate) fn recompute_and_save_groups_for_detection(
    conn: &Connection,
    install: u64,
    match_config: &MatchConfig,
    held: &HeldCatalogue<'_>,
    key: &RunKey,
) -> (Vec<RouteGroup>, GroupSave) {
    recompute_and_save_groups_of(conn, install, match_config, held, None, Some(key))
}

/// [`recompute_and_save_groups`] for a pass of `run`, whose history row the
/// save writes beside the groups it commits.
fn recompute_and_save_groups_of(
    conn: &Connection,
    install: u64,
    match_config: &MatchConfig,
    held: &HeldCatalogue<'_>,
    run: Option<&GroupRun>,
    detection_key: Option<&RunKey>,
) -> (Vec<RouteGroup>, GroupSave) {
    let HeldCatalogue {
        groups: existing_groups,
        generation,
        moved_tracks,
        reach,
    } = *held;
    let start = Instant::now();

    // Grouping signatures an earlier matcher built would stamp them with the
    // current rule, and nothing would group them again.
    let Some(behind) = read_piece(|| super::routes::signatures_behind_matcher(conn)) else {
        return (existing_groups.to_vec(), GroupSave::Kept);
    };
    if behind {
        let rebuilt = worker_write(conn, install, || {
            super::routes::rebuild_signatures(conn, match_config).map(|_| ())
        });
        if let Err(e) = rebuilt {
            log::error!("[BG Groups] Keeping the existing groups: signature rebuild failed: {e}");
            return (existing_groups.to_vec(), GroupSave::Kept);
        }
    }

    let Some((chosen, rule_changed)) = read_piece(|| {
        (
            super::routes::routes_keeping_representative(conn, existing_groups),
            super::routes::groups_match_rule_changed(conn, match_config),
        )
    }) else {
        return (existing_groups.to_vec(), GroupSave::Kept);
    };

    // A few new rides are grouped from the signatures they can reach, as the
    // foreground regroup groups them. A rebuilt pool or a changed rule moves
    // routes no new ride reaches, and they group the whole pool.
    let near = if behind || rule_changed {
        None
    } else {
        let live: HashSet<&str> = reach
            .iter()
            .map(|entry| entry.activity_id.as_str())
            .collect();
        let Some(pool) = read_piece(|| {
            near_pool(
                conn,
                existing_groups,
                &live,
                |signature| {
                    super::activities::activities_near(
                        reach,
                        &signature.points,
                        reach_metres(match_config),
                    )
                },
                moved_tracks,
            )
        }) else {
            return (existing_groups.to_vec(), GroupSave::Kept);
        };
        pool
    };
    let sig_ms = start.elapsed().as_millis();

    let group_start = Instant::now();
    let near = near.and_then(|pool| group_near(conn, pool, &chosen, match_config));
    let bounded = near.is_some();
    let result = match near {
        Some(result) => result,
        None => {
            let signatures = match read_piece(|| usable_signatures(conn, "BG Groups")) {
                None => return (existing_groups.to_vec(), GroupSave::Kept),
                Some(None) => return (existing_groups.to_vec(), GroupSave::Refused),
                Some(Some(signatures)) => signatures,
            };
            group_pool(
                &signatures,
                existing_groups,
                &chosen,
                moved_tracks,
                rule_changed,
                match_config,
            )
            .0
        }
    };
    let group_ms = group_start.elapsed().as_millis();
    if let Some(run) = run {
        run.note_phase("signatures", sig_ms);
        run.note_phase("grouping", group_ms);
    }

    // The same assign-once remap the foreground writer runs. Without it this
    // path persists the raw Union-Find roots, re-keying the catalogue behind the
    // stable ids `route_names` and `activity_matches` are keyed on, and the user's
    // route names are orphaned by whichever writer happened to run last.
    let Some(mut identity) = read_piece(|| load_identity(conn, existing_groups)) else {
        return (existing_groups.to_vec(), GroupSave::Kept);
    };
    let Some(held) = read_piece(|| super::route_hold::read_held(conn)) else {
        return (existing_groups.to_vec(), GroupSave::Kept);
    };
    let (mut groups, id_map) =
        identity.remap_held(&held, existing_groups.to_vec(), result.groups, &chosen);

    for group in &mut groups {
        group.sport_type.clear();
    }

    // Measured here, before the write lock is taken: the percentages read the
    // stored tracks of the routes owed a measurement, and the lock is held only
    // for the rows.
    let measured_against: &[RouteGroup] = if rule_changed { &[] } else { existing_groups };
    // The grouping's match info re-keyed through the id map onto the stable
    // route ids, each member's direction with it.
    let mut reported: HeldMatches = HashMap::new();
    for (old_id, matches) in result.activity_matches {
        let id = id_map.get(&old_id).cloned().unwrap_or(old_id);
        reported.entry(id).or_default().extend(matches);
    }
    let Some((matches, owed)) = measure_group_matches(
        conn,
        measured_against,
        &groups,
        reported,
        match_config,
        moved_tracks,
        bounded,
    ) else {
        return (existing_groups.to_vec(), GroupSave::Kept);
    };

    // The save is refused unless the stored catalogue is still the one at
    // `generation`, which is `existing_groups`. After a near grouping it
    // writes only the rows of the routes that differ from it; a whole regroup
    // compares every row.
    let stored = super::routes::StoredCatalogue {
        groups: existing_groups,
        rematched: &owed,
        redrawn: moved_tracks,
    };
    let written = GroupWrite {
        groups: &groups,
        identity: &identity,
        matches: &matches,
    };
    let save = match save_groups_under(
        conn,
        install,
        &written,
        match_config,
        generation,
        bounded.then_some(&stored),
        run,
        detection_key,
    ) {
        Ok(GroupSave::Superseded) => {
            log::info!(
                "[BG Groups] A newer catalogue committed during the run, keeping it over this grouping"
            );
            return (load_groups_from_db(conn), GroupSave::Superseded);
        }
        Ok(save) => save,
        Err(e) => {
            log::error!("[BG Groups] Save failed: {}", e);
            GroupSave::Kept
        }
    };

    let total_ms = start.elapsed().as_millis();
    log::info!(
        "[BG Groups] Done: {} groups in {}ms (sigs={}ms, grouping={}ms)",
        groups.len(),
        total_ms,
        sig_ms,
        group_ms
    );

    (groups, save)
}

/// Run one read of the library under a suspension read hold, or `None` when
/// the engine is suspended and this thread may not wait. The hold covers the
/// read and ends with it, so a pass that groups or measures between reads
/// holds no read mark while it does.
fn read_piece<T>(read: impl FnOnce() -> T) -> Option<T> {
    let _hold = super::suspension::begin_read()?;
    Some(read())
}

/// Every stored match row, by route.
fn stored_matches(conn: &Connection) -> HeldMatches {
    let mut held: HeldMatches = HashMap::new();
    let Ok(mut stmt) = conn
        .prepare("SELECT route_id, activity_id, match_percentage, direction FROM activity_matches")
    else {
        return held;
    };
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, f64>(2)?,
            row.get::<_, String>(3)?,
        ))
    });
    for (route_id, activity_id, match_percentage, direction) in rows.into_iter().flatten().flatten()
    {
        if let Ok(direction) = direction.parse() {
            held.entry(route_id).or_default().push(ActivityMatchInfo {
                activity_id,
                match_percentage,
                direction,
            });
        }
    }
    held
}

/// The stored match rows of the routes of `groups` a grouping from a near
/// pool can owe a measurement: those `previous` does not hold as they are, those
/// holding a moved track, and those holding a row never measured. Every other
/// route kept its members and representative and holds a measured row for each,
/// so it owes nothing and its rows are not read. Returns the rows and the
/// routes they were read for.
fn moved_route_matches(
    conn: &Connection,
    previous: &[RouteGroup],
    groups: &[RouteGroup],
    moved_tracks: &HashSet<String>,
) -> SqlResult<(HeldMatches, HashSet<String>)> {
    let before: HashMap<&str, &RouteGroup> =
        previous.iter().map(|g| (g.group_id.as_str(), g)).collect();
    let mut routes: HashSet<String> = groups
        .iter()
        .filter(|group| {
            before.get(group.group_id.as_str()).is_none_or(|held| {
                held.representative_id != group.representative_id
                    || held.activity_ids != group.activity_ids
            }) || group
                .activity_ids
                .iter()
                .any(|id| moved_tracks.contains(id))
        })
        .map(|group| group.group_id.clone())
        .collect();
    {
        let mut stmt = conn.prepare_cached(
            "SELECT DISTINCT route_id FROM activity_matches WHERE match_percentage = 0",
        )?;
        for route in stmt.query_map([], |row| row.get::<_, String>(0))? {
            routes.insert(route?);
        }
    }
    let mut held: HeldMatches = HashMap::new();
    let mut stmt = conn.prepare_cached(
        "SELECT activity_id, match_percentage, direction FROM activity_matches
         WHERE route_id = ?1",
    )?;
    for route in &routes {
        for row in stmt.query_map([route], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, String>(2)?,
            ))
        })? {
            let (activity_id, match_percentage, direction) = row?;
            if let Ok(direction) = direction.parse() {
                held.entry(route.clone())
                    .or_default()
                    .push(ActivityMatchInfo {
                        activity_id,
                        match_percentage,
                        direction,
                    });
            }
        }
    }
    Ok((held, routes))
}

/// The match rows the worker's grouping owes, and the routes owing them. A
/// route that kept its members, its representative and their tracks since
/// `previous` keeps the rows already stored. Every other route takes each
/// member's direction from `reported`, the grouping's own keyed by the stable
/// route ids, over the rows already stored, then has its percentages measured
/// from the stored tracks. With `near`, the grouping kept every route it did
/// not reach as it was held, and only the rows of the routes that can owe a
/// measurement are read.
fn measure_group_matches(
    conn: &Connection,
    previous: &[RouteGroup],
    groups: &[RouteGroup],
    reported: HeldMatches,
    match_config: &MatchConfig,
    moved_tracks: &HashSet<String>,
    near: bool,
) -> Option<(HeldMatches, HashSet<String>)> {
    let refused = std::cell::Cell::new(false);
    let (mut held, scope) = if near {
        match read_piece(|| moved_route_matches(conn, previous, groups, moved_tracks))? {
            Ok((held, routes)) => (held, Some(routes)),
            Err(error) => {
                log::warn!("[BG Groups] Keeping the existing groups: match rows unread: {error}");
                return None;
            }
        }
    } else {
        (read_piece(|| stored_matches(conn))?, None)
    };
    let scoped: Vec<RouteGroup>;
    let owing: &[RouteGroup] = match &scope {
        Some(routes) => {
            scoped = groups
                .iter()
                .filter(|g| routes.contains(&g.group_id))
                .cloned()
                .collect();
            &scoped
        }
        None => groups,
    };
    let owed = super::routes::groups_owing_measurement(previous, owing, &held, moved_tracks);
    let only_members = super::routes::owed_members(previous, owing, &owed, &held, moved_tracks);
    for (id, matches) in reported {
        if !owed.contains(&id) {
            continue;
        }
        let kept = only_members.get(&id);
        let entry = held.entry(id).or_default();
        for info in matches {
            if kept.is_some_and(|ids| !ids.contains(&info.activity_id))
                && entry.iter().any(|m| m.activity_id == info.activity_id)
            {
                continue;
            }
            entry.retain(|m| m.activity_id != info.activity_id);
            entry.push(info);
        }
    }
    let live: HashSet<&str> = groups.iter().map(|g| g.group_id.as_str()).collect();
    held.retain(|id, _| live.contains(id.as_str()));
    for group in groups {
        if let Some(entry) = held.get_mut(&group.group_id) {
            let members: HashSet<&str> = group.activity_ids.iter().map(|s| s.as_str()).collect();
            entry.retain(|m| members.contains(m.activity_id.as_str()));
        }
    }
    let measured = super::routes::measure_match_percentages(
        groups,
        &held,
        match_config,
        |id| {
            let Some(read) = read_piece(|| super::codec::read_track(conn, id)) else {
                refused.set(true);
                return None;
            };
            match read {
                TrackRead::Present(points) => Some(points),
                _ => None,
            }
        },
        Some(&owed),
        &only_members,
        None,
    );
    (!refused.get()).then_some((measured, owed))
}

/// What became of a background group write.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum GroupSave {
    Committed,
    /// A group write committed after the run's snapshot, so nothing was written.
    /// That write need not have regrouped: a representative choice does not, so
    /// the regroup this run was for is still owed.
    Superseded,
    /// Nothing was written: a read was refused, or the save failed.
    Kept,
    /// Nothing was written: the signature pool was unusable, so grouping it
    /// would dissolve routes that stand.
    Refused,
}

impl GroupSave {
    /// Whether the regroup the run was for is still owed. Only a committed
    /// write settles it: a refused or failed one leaves stored rides out of
    /// their routes.
    pub(crate) fn owes_regroup(self) -> bool {
        self != GroupSave::Committed
    }
}

/// A catalogue a background regroup writes: the groups, the registry that
/// keyed them and their match rows.
pub(crate) struct GroupWrite<'a> {
    pub(crate) groups: &'a [RouteGroup],
    pub(crate) identity: &'a RouteIdentity,
    pub(crate) matches: &'a HeldMatches,
}

/// Save route groups and the registry that keyed them to DB (standalone, no
/// engine needed). One transaction: a failure mid-way would otherwise leave the
/// catalogue half-written, or the groups committed under ids the registry does
/// not know, which is the crash window the registry reconcile exists to heal.
///
/// The generation is compared inside that transaction, so no group write can
/// commit between the comparison and this one.
///
/// `run` is the regroup run the save is a pass of: a committed save writes the
/// run's history row in the same transaction, under the run's key, so the
/// groups and the run that wrote them land together.
pub(crate) fn save_groups_to_db(
    conn: &Connection,
    install: u64,
    written: &GroupWrite<'_>,
    match_config: &MatchConfig,
    generation: u64,
    stored: Option<&super::routes::StoredCatalogue<'_>>,
    run: Option<&GroupRun>,
) -> SqlResult<GroupSave> {
    save_groups_under(
        conn,
        install,
        written,
        match_config,
        generation,
        stored,
        run,
        None,
    )
}

/// [`save_groups_to_db`] that also holds `detection_key` for the route history
/// rows the save writes, for a pass inside a detection run that files its own
/// row.
#[allow(clippy::too_many_arguments)]
fn save_groups_under(
    conn: &Connection,
    install: u64,
    written: &GroupWrite<'_>,
    match_config: &MatchConfig,
    generation: u64,
    stored: Option<&super::routes::StoredCatalogue<'_>>,
    run: Option<&GroupRun>,
    detection_key: Option<&RunKey>,
) -> SqlResult<GroupSave> {
    let GroupWrite {
        groups,
        identity,
        matches,
    } = *written;
    #[cfg(test)]
    hold_group_write(conn, install, groups.len());
    let mut superseded = false;
    let written = worker_write(conn, install, || {
        if read_group_generation(conn)? != generation {
            superseded = true;
            return Err(rusqlite::Error::InvalidQuery);
        }
        // The route history rows this save writes name the run, and both
        // passes of one run share its rows.
        let prior_members: HashSet<String> = match (run, stored) {
            (None, _) => HashSet::new(),
            (Some(_), Some(stored)) => members_of(stored.groups),
            (Some(_), None) => members_of(&load_groups_from_db(conn)),
        };
        if let Some(key) = run.map(|run| &run.key).or(detection_key) {
            super::job_runs::hold_run_key(conn, key)?;
        }
        super::routes::write_group_catalogue(
            conn,
            groups,
            identity,
            matches,
            match_config,
            stored,
        )?;
        if run.is_some() || detection_key.is_some() {
            super::job_runs::release_run_key(conn)?;
        }
        advance_group_generation(conn)?;
        let lines = match stored {
            Some(stored) => super::route_lines::patch(conn, generation, groups, stored.redrawn),
            None => super::route_lines::rebuild(conn).map(|_| ()),
        };
        lines?;
        match run {
            Some(run) => {
                let (arrived, items) = arrivals(conn, &run.key, &prior_members, groups)?;
                write_keyed_run(
                    conn,
                    &regroup_job_run(conn, &run.key, GroupSave::Committed, placed_in(groups))?,
                    Some(run.started_at),
                    &run.key,
                    Some(&items),
                    Some(&run.detail()),
                )?;
                // The items a second pass carries from the first are capped,
                // and the count is not.
                conn.prepare_cached("UPDATE job_run_log SET arrived = ?2 WHERE run_key = ?1")?
                    .execute(rusqlite::params![run.key.as_str(), arrived])?;
                Ok(())
            }
            None => Ok(()),
        }
    });
    match written {
        Err(_) if superseded => Ok(GroupSave::Superseded),
        Err(e) => Err(e),
        Ok(()) => {
            note_group_commit_off_engine();
            Ok(GroupSave::Committed)
        }
    }
}

#[cfg(test)]
type GroupWriteHold = (String, u64, mpsc::Sender<usize>, mpsc::Receiver<()>);

#[cfg(test)]
static GROUP_WRITE_HOLD: std::sync::Mutex<Option<GroupWriteHold>> = std::sync::Mutex::new(None);

#[cfg(test)]
pub(crate) fn pause_next_group_write(
    path: &std::path::Path,
    install: u64,
) -> (mpsc::Receiver<usize>, mpsc::Sender<()>) {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (resume_tx, resume_rx) = mpsc::channel();
    *GROUP_WRITE_HOLD.lock().unwrap() = Some((
        path.to_string_lossy().into_owned(),
        install,
        entered_tx,
        resume_rx,
    ));
    (entered_rx, resume_tx)
}

#[cfg(test)]
fn hold_group_write(conn: &Connection, install: u64, group_count: usize) {
    let hold = {
        let mut slot = GROUP_WRITE_HOLD.lock().unwrap();
        if slot.as_ref().is_some_and(|(path, held_install, _, _)| {
            conn.path() == Some(path.as_str()) && *held_install == install
        }) {
            slot.take()
        } else {
            None
        }
    };
    if let Some((_, _, entered, resume)) = hold {
        let _ = entered.send(group_count);
        let _ = resume.recv();
    }
}

/// The libraries with a regroup in flight, on the worker below or inside a
/// detection run, by database path. Two at once on one library would each
/// group it and the second write would be refused over the first, so the
/// second does nothing instead. A regroup on another library groups other
/// rows and has nothing to wait for.
static REGROUP_SLOT: (Mutex<BTreeSet<String>>, Condvar) =
    (Mutex::new(BTreeSet::new()), Condvar::new());

/// The one regroup in flight on a library. Dropping it frees the slot,
/// however its holder ended.
pub(crate) struct RegroupClaim(String);

/// Take the library's slot, or `None` while another regroup holds it.
pub(crate) fn claim_regroup(db_path: &str) -> Option<RegroupClaim> {
    let mut held = REGROUP_SLOT.0.lock_recover();
    if !held.insert(db_path.to_owned()) {
        return None;
    }
    Some(RegroupClaim(db_path.to_owned()))
}

/// Whether a regroup holds the library's slot now, on the worker or inside a
/// detection run, which is what a screen reads to say routes are being
/// computed.
pub(crate) fn regroup_in_flight(db_path: &str) -> bool {
    REGROUP_SLOT.0.lock_recover().contains(db_path)
}

/// Whether a regroup holds any library's slot now.
pub(crate) fn any_regroup_in_flight() -> bool {
    !REGROUP_SLOT.0.lock_recover().is_empty()
}

impl Drop for RegroupClaim {
    fn drop(&mut self) {
        REGROUP_SLOT.0.lock_recover().remove(&self.0);
        REGROUP_SLOT.1.notify_all();
    }
}

/// Wait until no regroup is in flight on the library, and say whether that
/// happened within `limit`.
pub(crate) fn wait_for_regroup(db_path: &str, limit: Duration) -> bool {
    let held = REGROUP_SLOT.0.lock_recover();
    let (_held, wait) = REGROUP_SLOT
        .1
        .wait_timeout_while(held, limit, |held| held.contains(db_path))
        .unwrap_or_else(|e| e.into_inner());
    !wait.timed_out()
}

/// Wait until no regroup is in flight on any library, for a caller that holds
/// no path.
#[cfg(test)]
pub(crate) fn wait_for_every_regroup(limit: Duration) -> bool {
    let held = REGROUP_SLOT.0.lock_recover();
    let (_held, wait) = REGROUP_SLOT
        .1
        .wait_timeout_while(held, limit, |held| !held.is_empty())
        .unwrap_or_else(|e| e.into_inner());
    !wait.timed_out()
}

/// Wait, up to `limit`, until the library's route groups hold every activity
/// it has stored, and say whether they do.
///
/// A store only schedules the regroup that adds its activity to a route, so a
/// reader that answers for that activity at once reads it in none. This waits
/// on the regroup in flight, and when the flag is still set once it ends, as
/// it is when a detection run held the slot over a store it did not capture,
/// schedules the next and waits on that. `false` is the limit passing, or the
/// library closing or moving under the wait, and the caller reads what has
/// committed.
pub(crate) fn settle_regroup(install: u64, limit: Duration) -> bool {
    let deadline = Instant::now() + limit;
    let Some((_, db_path)) = super::read_pool::binding() else {
        return false;
    };
    loop {
        if !wait_for_regroup(&db_path, deadline.saturating_duration_since(Instant::now())) {
            return false;
        }
        let owed = super::with_persistent_engine_for(install, |engine| {
            if !engine.groups_dirty || !engine.detection_enabled() {
                Owed::Nothing
            } else if Instant::now() >= deadline {
                Owed::Late
            } else {
                // `None` is another regroup taking the slot since the wait.
                Owed::Pass(engine.schedule_regroup().map(Box::new))
            }
        });
        match owed {
            Some(Owed::Nothing) => return true,
            None | Some(Owed::Late) => return false,
            Some(Owed::Pass(Some(scheduled))) => scheduled.start(),
            Some(Owed::Pass(None)) => {}
        }
    }
}

/// What a settling reader finds once no regroup is in flight.
enum Owed {
    Nothing,
    Late,
    Pass(Option<Box<ScheduledRegroup>>),
}

/// Passes one schedule runs at most. A pass that ends with the regroup still
/// owed runs one more, and a second that also ends owed leaves the flag for the
/// next store to schedule, so a library that never stops syncing cannot keep
/// the worker spinning.
const MAX_PASSES: usize = 2;

/// What a regroup pass reads from the engine, taken under the lock hold that
/// schedules it.
#[doc(hidden)]
pub struct RegroupSnapshot {
    install: u64,
    db_path: String,
    match_config: MatchConfig,
    groups: Vec<RouteGroup>,
    generation: u64,
    epoch: u64,
    /// The members whose stored track was replaced before this snapshot.
    moved_tracks: HashSet<String>,
    /// Every stored track's bounds, which say which rides a new one can reach.
    reach: std::sync::Arc<RTree<ActivityBoundsEntry>>,
}

/// What became of a pass's compute and save, for the swap to adopt.
#[doc(hidden)]
pub struct RegroupComputed {
    install: u64,
    epoch: u64,
    save: GroupSave,
    /// The activities the pass placed into a route when its save committed,
    /// zero otherwise.
    handled: u32,
}

/// What a swap held the engine lock for, and whether the regroup is still
/// owed after it.
#[doc(hidden)]
#[derive(Debug, Clone, Copy)]
pub struct RegroupSwap {
    pub adopt: Duration,
    pub indicators: Duration,
    pub owed: bool,
}

impl RegroupSnapshot {
    /// Group the library, measure the match percentages and save the result,
    /// on a connection of this pass's own and with no engine lock held.
    #[doc(hidden)]
    pub fn compute(&self) -> RegroupComputed {
        self.compute_for(None)
    }

    /// [`compute`](Self::compute) as a pass of `run`, whose save writes the
    /// run's history row when it commits.
    fn compute_for(&self, run: Option<&GroupRun>) -> RegroupComputed {
        let start = Instant::now();
        let opened = super::refuse_memory_path(&self.db_path, "regroup")
            .map_err(|reason| log::error!("veloqrs: [regroup] {reason}"))
            .ok()
            .and_then(|()| Connection::open(&self.db_path).ok());
        let (groups, save) = match opened {
            Some(conn) => {
                let _ = conn.busy_timeout(Duration::from_secs(5));
                let _ = super::apply_write_pragmas(&conn);
                recompute_and_save_groups_of(
                    &conn,
                    self.install,
                    &self.match_config,
                    &HeldCatalogue {
                        groups: &self.groups,
                        generation: self.generation,
                        moved_tracks: &self.moved_tracks,
                        reach: &self.reach,
                    },
                    run,
                    None,
                )
            }
            None => {
                log::warn!("veloqrs: [regroup] No connection to compute on");
                (Vec::new(), GroupSave::Kept)
            }
        };
        let handled = if save == GroupSave::Committed {
            placed_in(&groups)
        } else {
            0
        };
        log::info!(
            "[RUST: PERF] regroup compute: {}ms ({:?})",
            start.elapsed().as_millis(),
            save
        );
        RegroupComputed {
            install: self.install,
            epoch: self.epoch,
            save,
            handled,
        }
    }
}

/// A scheduled regroup's run: its key, which every pass writes under, so the
/// passes are one row of the history, and when its first pass started.
pub(crate) struct GroupRun {
    pub(crate) key: RunKey,
    pub(crate) started_at: i64,
    /// Where the last pass's time went, written with the run.
    pub(crate) phases: std::sync::Mutex<Vec<(&'static str, u64)>>,
}

impl GroupRun {
    pub(crate) fn note_phase(&self, phase: &'static str, millis: u128) {
        let mut held = self.phases.lock().unwrap_or_else(|e| e.into_inner());
        held.retain(|(noted, _)| *noted != phase);
        held.push((phase, u64::try_from(millis).unwrap_or(u64::MAX)));
    }

    fn detail(&self) -> RunDetail {
        RunDetail {
            phases: self.phases.lock().unwrap_or_else(|e| e.into_inner()).clone(),
            ..RunDetail::default()
        }
    }
}

/// File the history row of `run` as its last pass left it: when the run
/// started, when that pass swapped, how its save ended and the activities it
/// placed. A pass whose save committed wrote the row already, in its own
/// transaction, and this updates it with the last pass's ending.
pub(crate) fn record_regroup_run(conn: &Connection, run: &GroupRun, save: GroupSave, handled: u32) {
    let job_run = match regroup_job_run(conn, &run.key, save, handled) {
        Ok(job_run) => job_run,
        Err(e) => {
            log::warn!("veloqrs: [regroup] Could not count the run's routes: {e}");
            return;
        }
    };
    record_keyed_job_run_detail(conn, &job_run, Some(run.started_at), &run.key, &run.detail());
    // The row keeps the arrivals the committed passes wrote, and a run that
    // committed nothing arrived zero, which tells it from a run written before
    // arrivals were kept.
    let kept = conn
        .prepare_cached("UPDATE job_run_log SET arrived = COALESCE(arrived, 0) WHERE run_key = ?1")
        .and_then(|mut stmt| stmt.execute([run.key.as_str()]))
        .and_then(|_| {
            conn.prepare_cached(
                "UPDATE job_runs SET arrived =
                     (SELECT arrived FROM job_run_log WHERE run_key = ?1)
                 WHERE job = ?2 AND finished_at = ?3",
            )?
            .execute(rusqlite::params![
                run.key.as_str(),
                BackgroundJob::RouteGrouping.token(),
                job_run.finished_at
            ])
        });
    if let Err(e) = kept {
        log::warn!("veloqrs: [regroup] Could not keep the run's arrivals: {e}");
    }
}

/// Every activity `groups` place into a route.
fn members_of(groups: &[RouteGroup]) -> HashSet<String> {
    groups
        .iter()
        .flat_map(|group| group.activity_ids.iter().cloned())
        .collect()
}

/// The activities a pass newly placed, as the run's `trigger` items, beside the
/// ones an earlier pass of the same run placed. The count is the whole of both.
fn arrivals(
    conn: &Connection,
    key: &RunKey,
    prior: &HashSet<String>,
    groups: &[RouteGroup],
) -> SqlResult<(u32, Vec<super::job_runs::RunItem>)> {
    use super::job_runs::{RunItem, RunItemRole};
    let before: u32 = conn
        .query_row(
            "SELECT COALESCE(arrived, 0) FROM job_run_log WHERE run_key = ?1",
            [key.as_str()],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or(0);
    let mut items: Vec<RunItem> = conn
        .prepare_cached(
            "SELECT item_id FROM job_run_items WHERE run_key = ?1 AND role = 'trigger'",
        )?
        .query_map([key.as_str()], |row| {
            Ok(RunItem::activity(
                RunItemRole::Trigger,
                row.get::<_, String>(0)?,
            ))
        })?
        .collect::<SqlResult<_>>()?;
    let mut new = 0u32;
    for id in groups.iter().flat_map(|group| &group.activity_ids) {
        if !prior.contains(id) {
            items.push(RunItem::activity(RunItemRole::Trigger, id.clone()));
            new = new.saturating_add(1);
        }
    }
    Ok((before.saturating_add(new), items))
}

/// The activities `groups` place into a route.
fn placed_in(groups: &[RouteGroup]) -> u32 {
    let placed: usize = groups.iter().map(|group| group.activity_ids.len()).sum();
    u32::try_from(placed).unwrap_or(u32::MAX)
}

/// A regroup's history row: how its last pass's save ended, the activities it
/// placed, and the routes every pass of the run formed, changed and retired,
/// read from the history rows held under the run's key. The failed count stays
/// zero, since a regroup has no measure of it.
fn regroup_job_run(
    conn: &Connection,
    key: &RunKey,
    save: GroupSave,
    handled: u32,
) -> SqlResult<JobRun> {
    let routes = super::route_changes::routes_of_run(conn, key.as_str())?;
    let outcome = match save {
        GroupSave::Committed => RunOutcome::Complete,
        GroupSave::Superseded => RunOutcome::Partial,
        GroupSave::Kept | GroupSave::Refused => RunOutcome::Failed,
    };
    // A superseded save gave way to a newer pass, which is stopping it.
    let ended_because = match save {
        GroupSave::Committed => FfiRunEnd::Finished,
        GroupSave::Superseded => FfiRunEnd::Stopped,
        GroupSave::Kept | GroupSave::Refused => {
            FfiRunEnd::error(super::job_failures::FfiJobFailureReason::Other)
        }
    };
    Ok(JobRun {
        job: BackgroundJob::RouteGrouping,
        finished_at: crate::WholeNumber(now_ms()),
        outcome,
        handled,
        added: routes.added,
        changed: routes.changed,
        retired: routes.retired,
        failed: 0,
        ended_because: Some(ended_because),
        left: None,
    })
}

/// A regroup whose snapshot is taken and whose slot is held, waiting to be
/// started once the lock hold that took it has ended. Started inside that hold,
/// its compute could read the database before the hold's own writes commit.
#[must_use = "a scheduled regroup runs only once started"]
pub struct ScheduledRegroup {
    claim: RegroupClaim,
    snapshot: RegroupSnapshot,
}

impl ScheduledRegroup {
    /// Run the passes on a thread of their own.
    pub fn start(self) {
        crate::threads::spawn_background("veloq-regroup", move || self.run());
    }

    /// Runs the passes, as one run under one key. A pass whose save commits
    /// writes the run's history row beside its groups, and the lock hold that
    /// adopts the last pass files that pass's ending on the same row, so the
    /// outcome and the count are the last pass's and the start the first's.
    fn run(self) {
        let ScheduledRegroup {
            claim,
            mut snapshot,
        } = self;
        let run = GroupRun {
            key: RunKey::mint(),
            started_at: now_ms(),
            phases: Default::default(),
        };
        for pass in 1..=MAX_PASSES {
            let computed = snapshot.compute_for(Some(&run));
            #[cfg(test)]
            hold_regroup_swap();
            // Stamped with the install the snapshot was taken against, so a
            // swap that outlived its library is refused by the lock.
            let next = super::with_persistent_engine_for(computed.install, |engine| {
                let swap = engine.swap_regroup(&computed);
                let next = (swap.owed && pass < MAX_PASSES).then(|| engine.regroup_snapshot());
                if next.is_none() {
                    record_regroup_run(&engine.db, &run, computed.save, computed.handled);
                }
                next
            })
            .flatten();
            match next {
                Some(next) => snapshot = next,
                None => break,
            }
        }
        drop(claim);
    }
}

impl PersistentEngine {
    /// The inputs a regroup pass works from, as this engine holds them now.
    #[doc(hidden)]
    pub fn regroup_snapshot(&self) -> RegroupSnapshot {
        RegroupSnapshot {
            install: super::engine_install(),
            db_path: self.db_path.clone(),
            match_config: self.match_config.clone(),
            groups: self.groups.clone(),
            generation: self.group_generation,
            epoch: self.groups_dirty_epoch,
            moved_tracks: self.moved_tracks.keys().cloned().collect(),
            reach: std::sync::Arc::clone(&self.spatial_index),
        }
    }

    /// Take the regroup slot and a snapshot under the lock hold the caller
    /// already has, for a worker the caller starts once that hold has ended.
    ///
    /// `None` when nothing is owed, or when a regroup is already in flight: a
    /// detection run that captured the flag decides at its apply what is still
    /// owed, and a worker pass reads a store made during it from the epoch.
    #[doc(hidden)]
    pub fn schedule_regroup(&mut self) -> Option<ScheduledRegroup> {
        if !self.groups_dirty {
            return None;
        }
        if let Err(reason) = self.worker_db_path("regroup") {
            log::error!("veloqrs: [regroup] Not scheduled: {reason}");
            return None;
        }
        let claim = claim_regroup(&self.db_path)?;
        Some(ScheduledRegroup {
            claim,
            snapshot: self.regroup_snapshot(),
        })
    }

    /// Adopt what a pass saved, in one lock hold: the groups it committed, or
    /// the catalogue already held when it committed nothing, with the regroup
    /// left owed unless the pass committed and nothing was stored since its
    /// snapshot. Then the indicators the new groups change.
    #[doc(hidden)]
    pub fn swap_regroup(&mut self, computed: &RegroupComputed) -> RegroupSwap {
        let committed = !computed.save.owes_regroup();
        let adopt_start = Instant::now();
        self.adopt_run_groups(computed.save.owes_regroup(), computed.epoch);
        let adopt = adopt_start.elapsed();
        let indicators_start = Instant::now();
        if committed {
            self.backfill_section_coverage();
        }
        // A route regroup moves no section badge. The coverage backfill above
        // does, on the sections whose rows it measured, so only those are
        // rewritten.
        if committed && let Err(e) = self.recompute_owed_indicators() {
            log::warn!("veloqrs: [regroup] Indicator recomputation failed: {}", e);
        }
        let indicators = indicators_start.elapsed();
        log::info!(
            "[RUST: PERF] regroup swap: {}ms (adopt={}ms, indicators={}ms, owed={})",
            (adopt + indicators).as_millis(),
            adopt.as_millis(),
            indicators.as_millis(),
            self.groups_dirty
        );
        RegroupSwap {
            adopt,
            indicators,
            owed: self.groups_dirty,
        }
    }
}

#[cfg(test)]
type SwapHold = (mpsc::Sender<()>, mpsc::Receiver<()>);

#[cfg(test)]
static REGROUP_SWAP_HOLD: Mutex<Option<SwapHold>> = Mutex::new(None);

/// Hold the next worker pass after its compute and before its swap takes the
/// lock. The first receiver hears the pass arrive, the sender lets it go on.
#[cfg(test)]
pub(crate) fn pause_next_regroup_swap() -> (mpsc::Receiver<()>, mpsc::Sender<()>) {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (resume_tx, resume_rx) = mpsc::channel();
    *REGROUP_SWAP_HOLD.lock().unwrap() = Some((entered_tx, resume_rx));
    (entered_rx, resume_tx)
}

#[cfg(test)]
fn hold_regroup_swap() {
    let hold = REGROUP_SWAP_HOLD.lock().unwrap().take();
    if let Some((entered, resume)) = hold {
        let _ = entered.send(());
        let _ = resume.recv();
    }
}

#[cfg(test)]
#[path = "tests/regroup_worker.rs"]
mod regroup_worker_tests;

#[cfg(test)]
#[path = "tests/foreground_regroup_guard.rs"]
mod foreground_regroup_guard_tests;

#[cfg(test)]
#[path = "tests/group_pool.rs"]
mod group_pool_tests;
