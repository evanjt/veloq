//! Assign-once route identity: the route half of the identity layer.
//!
//! A route group's `group_id` was the Union-Find ROOT of its member set, which
//! the full and incremental grouping paths pick differently, so the first
//! incremental resync re-keys a group to its MIN member, orphaning anything keyed
//! to the old id (the name via `route_names`). The representative is found
//! through the members, so it never depended on the id. This layer mirrors the section registry: it owns a stable id
//! per route over time, carried forward by MEMBER overlap rather than
//! re-derived from the churning root.
//!
//! Two deliberate differences from the section registry:
//!
//! - MATCH METRIC. A route IS its member set, so identity is carried by Jaccard of
//!   `activity_ids` (local set math here, no geometry, no tracematch round-trip),
//!   not ground coverage. Mutual-best pairing with total tie-breaks, so the plan
//!   is a deterministic function of the two member-set families (no HashMap-order
//!   leak into the persisted id).
//! - ID SCHEME. Routes mint a DETERMINISTIC ordinal `r_<n>`. Sections mint
//!   content ids from the sport and heart cell with the next free ordinal, or
//!   a clock `s_<ts>__<seq>` for a section with no line. The route snapshot's
//!   signature is id-INCLUDED (a cold group's representative is already a
//!   deterministic pick over its members), so the route id makes the catalogue
//!   byte-stable across two runs,
//!   the double-run determinism routes are held to.
//!   Minted in sorted-member order so the assignment does not depend on the
//!   grouping HashMap's iteration order. Per-device ids need no global uniqueness;
//!   reseed adopts existing ids and continues the counter past them.
//!
//! Scope is identity + keying only (no hysteresis debounce, a route has no
//! non-monotone reform to damp). This layer only stops the `route_names` row
//! being orphaned by keying it to the surviving stable id.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::atomic::{self, AtomicBool};

use rusqlite::{Connection, Result as SqlResult};

use serde::{Deserialize, Serialize};

use crate::persistence::PersistentEngine;
use crate::persistence::codec;
use crate::persistence::kept_ids::kept_route_floor;
use tracematch::RouteGroup;

/// `identity_state.key` for the route registry blob.
pub(crate) const ROUTE_IDENTITY_KEY: &str = "route_identity";

/// `identity_state.key` for the route catalogue's generation.
pub(crate) const ROUTE_GROUPS_GENERATION_KEY: &str = "route_groups_generation";

/// Version byte on the persisted route-registry blob. Bump on any
/// serialisation-breaking change to [`RouteIdentity`]; an old byte then reseeds.
pub(crate) const ROUTE_IDENTITY_BLOB_VERSION: u8 = 1;

/// Per-route identity state: the seniority ordinal of each live stable id plus
/// the monotonic counter that both mints `r_<n>` ids and stamps `first_seen`.
/// Persisted as one blob, and reseeded from the DB groups when there is none.
/// `#[serde(default)]` + the blob version tag keep an
/// older persisted blob readable (or gracefully reseeding) across a field change.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct RouteIdentity {
    /// Stable route id -> seniority ordinal (lower = more senior, wins a merge).
    /// Holds exactly the currently-live ids; a dropped route's id is pruned (no
    /// tombstone, routes carry no re-emergence machinery).
    first_seen: BTreeMap<String, u64>,
    /// Monotonic: the source of both a fresh `r_<n>` id and a fresh `first_seen`.
    /// Only grows within a session; reseed lifts it past any adopted `r_<n>`.
    ordinal: u64,
    /// Route id -> the absorbed route's chosen reference the last remap carried
    /// onto it. Held for the next catalogue write, which stores it as chosen.
    #[serde(skip)]
    pub(super) carried_picks: BTreeMap<String, String>,
}

/// The highest ordinal already baked into an `r_<n>` group id, or 0. Both reseed
/// (fresh adoption) and restore (crash-window reconcile) lift the mint counter
/// past this so a later mint cannot collide with an id already persisted in
/// `route_groups`, whose PK is `group_id`.
fn max_adopted_route_ordinal(groups: &[RouteGroup]) -> u64 {
    groups
        .iter()
        .filter_map(|g| g.group_id.strip_prefix("r_").and_then(|n| n.parse().ok()))
        .max()
        .unwrap_or(0)
}

fn route_id_order(a: &str, b: &str) -> Ordering {
    let numeric = |id: &str| id.strip_prefix("r_").and_then(|n| n.parse::<u64>().ok());
    match (numeric(a), numeric(b)) {
        (Some(a_number), Some(b_number)) => a_number.cmp(&b_number).then_with(|| a.cmp(b)),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => a.cmp(b),
    }
}

/// Seed the registry from the groups already persisted, adopting each existing
/// `group_id` as its stable id so an install keeps its route ids and simply stops
/// re-deriving them, no migration. Seniority follows numeric minted-id order,
/// then other ids in string order; the mint counter is lifted past
/// any adopted `r_<n>` so a later mint cannot collide.
pub(crate) fn reseed_identity(groups: &[RouteGroup]) -> RouteIdentity {
    let mut ids: Vec<String> = groups.iter().map(|g| g.group_id.clone()).collect();
    ids.sort_by(|a, b| route_id_order(a, b));

    let mut ri = RouteIdentity::default();
    for id in &ids {
        ri.ordinal += 1;
        ri.first_seen.insert(id.clone(), ri.ordinal);
    }
    ri.ordinal = ri.ordinal.max(max_adopted_route_ordinal(groups));
    ri
}

/// The route registry as a version-tagged serde blob, or None on failure.
pub(crate) fn identity_blob(state: &RouteIdentity) -> Option<Vec<u8>> {
    codec::serialize(state)
        .map(|body| codec::tag_blob(ROUTE_IDENTITY_BLOB_VERSION, body))
        .ok()
}

/// Restore the registry from its persisted blob, or None when there is no blob,
/// the version byte mismatches, or it fails to decode. An unreadable blob heals
/// to a reseed by the caller, never to a failed load.
pub(crate) fn restore_identity(conn: &Connection) -> Option<RouteIdentity> {
    let bytes: Vec<u8> = conn
        .query_row(
            "SELECT blob FROM identity_state WHERE key = ?",
            rusqlite::params![ROUTE_IDENTITY_KEY],
            |row| row.get(0),
        )
        .ok()?;
    let Some(body) = codec::untag_blob(ROUTE_IDENTITY_BLOB_VERSION, &bytes) else {
        log::warn!("veloqrs: [restore_identity] blob version mismatch, reseeding");
        return None;
    };
    match codec::deserialize::<RouteIdentity>(body) {
        Ok(state) => Some(state),
        Err(e) => {
            log::error!("identity_state {ROUTE_IDENTITY_KEY}: blob decode failed, reseeding: {e}");
            None
        }
    }
}

/// The registry either writer needs before a regroup: the persisted blob when it
/// reads, reconciled past the ids `groups` already holds, otherwise a reseed off
/// those groups. The reconcile covers the crash window between the group commit
/// and the registry write, where a stale blob's counter sits BELOW an `r_<n>`
/// already live as a group PK and the next mint would collide with it.
///
/// Either way the counter stays past every id a restore recorded, so a mint
/// never gives a recorded route's id to other ground.
pub(crate) fn load_identity(conn: &Connection, groups: &[RouteGroup]) -> RouteIdentity {
    let mut state = match restore_identity(conn) {
        Some(mut state) => {
            let floor = max_adopted_route_ordinal(groups);
            if state.ordinal < floor {
                state.ordinal = floor;
            }
            state
        }
        None => reseed_identity(groups),
    };
    state.ordinal = state.ordinal.max(kept_route_floor(conn));
    state
}

/// Which committed route catalogue `conn` holds, zero before the first group write.
///
/// A background regroup groups over the catalogue the engine held at its spawn
/// and commits long after. A group write the engine commits meanwhile, a
/// foreground regroup or a representative the athlete chose, is newer than that
/// snapshot, and the worker's wholesale write would put its names and
/// representatives back on older ground. So every group write advances this
/// inside its own transaction, and the worker compares it there, holding the
/// write lock, against the generation it captured at spawn.
pub(crate) fn read_group_generation(conn: &Connection) -> SqlResult<u64> {
    match conn.query_row(
        "SELECT blob FROM identity_state WHERE key = ?",
        rusqlite::params![ROUTE_GROUPS_GENERATION_KEY],
        |row| row.get::<_, Vec<u8>>(0),
    ) {
        Ok(bytes) => Ok(bytes.try_into().map(u64::from_le_bytes).unwrap_or_default()),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(0),
        Err(e) => Err(e),
    }
}

/// Set once a group write commits on a connection other than the engine's,
/// which only the background regroup does. The engine lock takes it and has
/// the engine follow that commit before any reader runs, so no reader answers
/// from the groups it replaced, and a lock take with nothing to follow pays for
/// one atomic load rather than a query.
static GROUPS_COMMITTED_OFF_ENGINE: AtomicBool = AtomicBool::new(false);

/// Record a group write committed off the engine's connection. Called after
/// the commit, never inside the transaction: a reader that took the mark
/// before the commit was visible would find nothing to follow and clear it.
pub(crate) fn note_group_commit_off_engine() {
    GROUPS_COMMITTED_OFF_ENGINE.store(true, atomic::Ordering::Release);
}

/// Whether a group write has committed off the engine since the last take.
pub(crate) fn take_group_commit_off_engine() -> bool {
    GROUPS_COMMITTED_OFF_ENGINE.load(atomic::Ordering::Acquire)
        && GROUPS_COMMITTED_OFF_ENGINE.swap(false, atomic::Ordering::AcqRel)
}

/// Advance the route catalogue's generation and return the new one. The caller
/// runs this inside the transaction that writes the groups.
pub(crate) fn advance_group_generation(conn: &Connection) -> SqlResult<u64> {
    let next = read_group_generation(conn)?.wrapping_add(1);
    conn.execute(
        "INSERT INTO identity_state (key, blob, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
        rusqlite::params![ROUTE_GROUPS_GENERATION_KEY, next.to_le_bytes().to_vec()],
    )?;
    Ok(next)
}

/// Persist the registry. The caller runs this inside the same transaction as the
/// group write, so the registry commits atomically with the groups it describes.
pub(crate) fn write_identity(conn: &Connection, state: &RouteIdentity) -> SqlResult<()> {
    let Some(blob) = identity_blob(state) else {
        return Ok(());
    };
    conn.execute(
        "INSERT INTO identity_state (key, blob, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
        rusqlite::params![ROUTE_IDENTITY_KEY, blob],
    )?;
    Ok(())
}

impl PersistentEngine {
    /// Test-only fingerprint of the route registry state (first_seen + ordinal),
    /// for asserting a restart restores it exactly. Behind `synthetic`.
    #[cfg(feature = "synthetic")]
    pub fn route_identity_fingerprint(&self) -> Vec<u8> {
        codec::serialize(&self.route_identity).unwrap_or_default()
    }

    /// The registry this engine holds, as [`write_identity`] would store it.
    #[cfg(test)]
    pub(crate) fn route_identity_blob(&self) -> Option<Vec<u8>> {
        identity_blob(&self.route_identity)
    }

    /// Restore the route registry from its persisted blob. Returns false, so the
    /// caller reseeds from the DB groups, when the blob is missing or unreadable.
    pub(crate) fn route_identity_restore(&mut self) -> bool {
        let Some(mut state) = restore_identity(&self.db) else {
            return false;
        };
        let floor = max_adopted_route_ordinal(&self.groups);
        if state.ordinal < floor {
            state.ordinal = floor;
        }
        self.route_identity = state;
        true
    }

    /// Seed the registry from the groups already loaded from the DB.
    pub(crate) fn route_identity_reseed(&mut self) {
        self.route_identity = reseed_identity(&self.groups);
    }

    /// Remap a freshly-grouped catalogue onto stable ids against `prior`, the
    /// previous `self.groups`. See [`RouteIdentity::remap`].
    #[cfg(test)]
    pub(crate) fn route_identity_remap(
        &mut self,
        prior: Vec<RouteGroup>,
        new_groups: Vec<RouteGroup>,
        chosen: &HashSet<String>,
    ) -> (Vec<RouteGroup>, HashMap<String, String>) {
        let floor = kept_route_floor(&self.db);
        self.route_identity.ordinal = self.route_identity.ordinal.max(floor);
        let held = super::route_hold::read_held(&self.db);
        self.route_identity
            .remap_held(&held, prior, new_groups, chosen)
    }
}

impl RouteIdentity {
    /// The routes whose chosen reference the last remap carried from an absorbed
    /// route, each with that reference.
    pub(crate) fn carried_picks(&self) -> &BTreeMap<String, String> {
        &self.carried_picks
    }

    /// Forget the carried picks once a write has stored them.
    #[cfg(test)]
    pub(crate) fn clear_carried_picks(&mut self) {
        self.carried_picks.clear();
    }

    /// Whether the registry holds `id` as a live route's id.
    pub(crate) fn holds(&self, id: &str) -> bool {
        self.first_seen.contains_key(id)
    }

    /// Carry the route under `from` on as `to`, keeping its seniority.
    pub(crate) fn rekey(&mut self, from: &str, to: &str) {
        if let Some(seniority) = self.first_seen.remove(from) {
            self.first_seen.insert(to.to_string(), seniority);
        }
    }

    /// A fresh `r_<n>` past `floor` that `taken` does not hold.
    pub(crate) fn mint_past(&mut self, floor: u64, taken: &BTreeSet<String>) -> String {
        self.ordinal = self.ordinal.max(floor);
        loop {
            self.ordinal += 1;
            let id = format!("r_{}", self.ordinal);
            if !taken.contains(&id) {
                return id;
            }
        }
    }

    /// Remap a freshly-grouped catalogue (`new_groups`, still carrying churning
    /// UF-root ids and the grouping's own representatives) onto stable ids,
    /// matching each group to a prior by member-set overlap. A carry inherits the
    /// prior's stable id, and its representative when `chosen` holds the prior's
    /// id and the representative is still a member, so the athlete's pick
    /// survives the regroup while the grouping's pick is made again. A group
    /// matching no prior mints a fresh deterministic id. `prior` is the
    /// previously persisted groups, the source of the ids and reps being carried.
    ///
    /// Returns the remapped groups and the `old_group_id -> stable_id` map, so the
    /// caller can re-key anything the grouping keyed by the old UF-root id, chiefly
    /// `activity_matches`, whose per-member DIRECTION would otherwise be orphaned
    /// (leaving route highlights to read a wrong forward/back split).
    pub(crate) fn remap(
        &mut self,
        prior: Vec<RouteGroup>,
        new_groups: Vec<RouteGroup>,
        chosen: &HashSet<String>,
    ) -> (Vec<RouteGroup>, HashMap<String, String>) {
        self.ordinal = self.ordinal.max(max_adopted_route_ordinal(&prior));
        self.carried_picks.clear();
        let np = prior.len();
        let nc = new_groups.len();
        let prior_members: Vec<BTreeSet<&str>> = prior
            .iter()
            .map(|g| g.activity_ids.iter().map(String::as_str).collect())
            .collect();
        let new_members: Vec<BTreeSet<&str>> = new_groups
            .iter()
            .map(|g| g.activity_ids.iter().map(String::as_str).collect())
            .collect();

        // Jaccard overlap of the pairs that share a member, per candidate and per
        // prior, each list in ascending index order.
        let by_candidate = overlap_scores(&prior_members, &new_members);
        let mut by_prior: Vec<Vec<(usize, f64)>> = vec![Vec::new(); np];
        for (j, row) in by_candidate.iter().enumerate() {
            for &(i, score) in row {
                by_prior[i].push((j, score));
            }
        }

        // Each candidate nominates the SENIOR prior it best overlaps (merge rule):
        // more overlap, then earlier first_seen, then more members, then smaller id.
        let cand_pick: Vec<Option<usize>> = by_candidate
            .iter()
            .map(|row| {
                let mut best: Option<(usize, f64)> = None;
                for &(i, score) in row {
                    let take = match best {
                        None => true,
                        Some((b, bscore)) => self.senior_prior_wins(score, i, bscore, b, &prior),
                    };
                    if take {
                        best = Some((i, score));
                    }
                }
                best.map(|(i, _)| i)
            })
            .collect();

        // Each prior nominates the candidate it best overlaps (split rule): more
        // overlap, then more members, then the smaller member set, then index.
        let prior_pick: Vec<Option<usize>> = by_prior
            .iter()
            .map(|row| {
                let mut best: Option<(usize, f64)> = None;
                for &(j, score) in row {
                    let take = match best {
                        None => true,
                        Some((b, bscore)) => {
                            better_candidate(score, &new_members[j], j, bscore, &new_members[b], b)
                        }
                    };
                    if take {
                        best = Some((j, score));
                    }
                }
                best.map(|(j, _)| j)
            })
            .collect();

        // A carry is confirmed only where the two nominations agree.
        let mut carrier_of: Vec<Option<usize>> = vec![None; nc];
        for (i, &pick) in prior_pick.iter().enumerate() {
            if let Some(j) = pick
                && cand_pick[j] == Some(i)
            {
                carrier_of[j] = Some(i);
            }
        }

        let mut out: Vec<Option<RouteGroup>> = vec![None; nc];
        let mut new_first_seen: BTreeMap<String, u64> = BTreeMap::new();
        let mut id_map: HashMap<String, String> = HashMap::with_capacity(nc);

        // Carries first: inherit the prior's stable id, seniority, and the rep
        // the athlete chose.
        for j in 0..nc {
            let Some(i) = carrier_of[j] else { continue };
            let stable_id = prior[i].group_id.clone();
            let mut g = new_groups[j].clone();
            if chosen.contains(&stable_id)
                && new_members[j].contains(prior[i].representative_id.as_str())
            {
                g.representative_id = prior[i].representative_id.clone();
            } else if !chosen.contains(&stable_id) {
                // An unchosen carrier takes the chosen reference of the absorbed
                // route that shares the most members with the group.
                let absorbed = (0..np)
                    .filter(|&p| {
                        p != i
                            && chosen.contains(&prior[p].group_id)
                            && new_members[j].contains(prior[p].representative_id.as_str())
                    })
                    .max_by_key(|&p| {
                        (
                            prior_members[p].intersection(&new_members[j]).count(),
                            std::cmp::Reverse(prior[p].group_id.as_str()),
                        )
                    });
                if let Some(p) = absorbed {
                    g.representative_id = prior[p].representative_id.clone();
                    self.carried_picks
                        .insert(stable_id.clone(), g.representative_id.clone());
                }
            }
            id_map.insert(g.group_id.clone(), stable_id.clone());
            g.group_id = stable_id.clone();
            let fs = self.first_seen.get(&stable_id).copied().unwrap_or_else(|| {
                self.ordinal += 1;
                self.ordinal
            });
            new_first_seen.insert(stable_id, fs);
            out[j] = Some(g);
        }

        // Mints, in sorted-member order so the id assignment is independent of the
        // grouping HashMap's iteration order.
        let mut mint_order: Vec<usize> = (0..nc).filter(|&j| carrier_of[j].is_none()).collect();
        mint_order.sort_by(|&a, &b| new_members[a].cmp(&new_members[b]));
        for j in mint_order {
            self.ordinal += 1;
            let id = format!("r_{}", self.ordinal);
            let mut g = new_groups[j].clone();
            id_map.insert(g.group_id.clone(), id.clone());
            g.group_id = id.clone();
            new_first_seen.insert(id, self.ordinal);
            out[j] = Some(g);
        }

        self.first_seen = new_first_seen;
        (out.into_iter().flatten().collect(), id_map)
    }

    /// Whether prior `i` beats prior `b` for a candidate's merge nomination: more
    /// overlap, then more senior (earlier first_seen), then more members, then a
    /// smaller id. Total, so the nomination never depends on iteration order.
    fn senior_prior_wins(
        &self,
        jac_i: f64,
        i: usize,
        jac_b: f64,
        b: usize,
        prior: &[RouteGroup],
    ) -> bool {
        match jac_i.total_cmp(&jac_b) {
            std::cmp::Ordering::Greater => true,
            std::cmp::Ordering::Less => false,
            std::cmp::Ordering::Equal => {
                let fi = self.first_seen.get(&prior[i].group_id).copied();
                let fb = self.first_seen.get(&prior[b].group_id).copied();
                match (fi, fb) {
                    (Some(a), Some(c)) if a != c => a < c,
                    _ => match prior[i]
                        .activity_ids
                        .len()
                        .cmp(&prior[b].activity_ids.len())
                    {
                        std::cmp::Ordering::Greater => true,
                        std::cmp::Ordering::Less => false,
                        std::cmp::Ordering::Equal => {
                            route_id_order(&prior[i].group_id, &prior[b].group_id) == Ordering::Less
                        }
                    },
                }
            }
        }
    }
}

/// Jaccard overlap of every prior/candidate pair that shares a member, listed
/// per candidate in ascending prior index. A pair with no shared member is
/// absent, so the work and the result are bounded by the shared memberships and
/// not by the product of the two group counts.
fn overlap_scores(
    prior_members: &[BTreeSet<&str>],
    new_members: &[BTreeSet<&str>],
) -> Vec<Vec<(usize, f64)>> {
    let mut owners: HashMap<&str, Vec<usize>> = HashMap::new();
    for (i, members) in prior_members.iter().enumerate() {
        for &id in members {
            owners.entry(id).or_default().push(i);
        }
    }
    new_members
        .iter()
        .map(|cand| {
            let mut hits: BTreeMap<usize, usize> = BTreeMap::new();
            for id in cand {
                for &i in owners.get(id).into_iter().flatten() {
                    *hits.entry(i).or_default() += 1;
                }
            }
            hits.into_iter()
                .map(|(i, inter)| {
                    let uni = prior_members[i].len() + cand.len() - inter;
                    (i, inter as f64 / uni as f64)
                })
                .collect()
        })
        .collect()
}

/// Whether candidate `(jac_j, mj)` at index `j` beats `(jac_b, mb)` at index `b`
/// for a prior's split nomination: more overlap, then more members, then the
/// smaller member set (lexicographic), then a smaller index. Total.
fn better_candidate(
    jac_j: f64,
    mj: &BTreeSet<&str>,
    j: usize,
    jac_b: f64,
    mb: &BTreeSet<&str>,
    b: usize,
) -> bool {
    match jac_j.total_cmp(&jac_b) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => match mj.len().cmp(&mb.len()) {
            std::cmp::Ordering::Greater => true,
            std::cmp::Ordering::Less => false,
            std::cmp::Ordering::Equal => match mj.cmp(mb) {
                std::cmp::Ordering::Less => true,
                std::cmp::Ordering::Greater => false,
                std::cmp::Ordering::Equal => j < b,
            },
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::PersistentEngine;

    fn group(id: &str, members: &[&str]) -> RouteGroup {
        RouteGroup {
            group_id: id.to_string(),
            representative_id: members[0].to_string(),
            activity_ids: members.iter().map(|s| s.to_string()).collect(),
            sport_type: "Ride".to_string(),
            bounds: None,
            custom_name: None,
            best_time: None,
            avg_time: None,
            best_pace: None,
            best_activity_id: None,
        }
    }

    fn id_sets<'a>(groups: &'a [Vec<&'a str>]) -> Vec<BTreeSet<&'a str>> {
        groups.iter().map(|g| g.iter().copied().collect()).collect()
    }

    /// Disjoint singletons score no pairs: the result holds only the pairs that
    /// share a member, never one entry per prior-by-candidate cell.
    #[test]
    fn overlap_scores_omit_disjoint_pairs() {
        let ids: Vec<String> = (0..3000).map(|n| format!("a{n}")).collect();
        let groups: Vec<Vec<&str>> = ids.iter().map(|s| vec![s.as_str()]).collect();
        let sets = id_sets(&groups);
        let scores = overlap_scores(&sets, &sets);
        assert_eq!(scores.len(), 3000);
        let pairs: usize = scores.iter().map(Vec::len).sum();
        assert_eq!(pairs, 3000);
        for (j, row) in scores.iter().enumerate() {
            assert_eq!(row, &vec![(j, 1.0)]);
        }
    }

    /// Two priors overlap one candidate and two candidates overlap one prior:
    /// scores are Jaccard, listed per candidate in ascending prior index.
    #[test]
    fn overlap_scores_cover_merge_and_split() {
        let priors = [vec!["a", "b"], vec!["c", "d"], vec!["e", "f", "g"]];
        let cands = [vec!["a", "b", "c"], vec!["e", "f"], vec!["g", "x"]];
        let scores = overlap_scores(&id_sets(&priors), &id_sets(&cands));
        assert_eq!(scores[0], vec![(0, 2.0 / 3.0), (1, 1.0 / 4.0)]);
        assert_eq!(scores[1], vec![(2, 2.0 / 3.0)]);
        assert_eq!(scores[2], vec![(2, 1.0 / 4.0)]);
    }

    /// A merge and a split in one regroup resolve to the same ids the dense
    /// scan gave: the senior prior carries the merge, the larger overlap the split.
    #[test]
    fn remap_resolves_merge_and_split_together() {
        let mut identity = RouteIdentity {
            first_seen: [
                ("r_1".to_string(), 1u64),
                ("r_2".to_string(), 2),
                ("r_3".to_string(), 3),
            ]
            .into_iter()
            .collect(),
            ordinal: 3,
            ..Default::default()
        };
        let prior = vec![
            group("r_1", &["a", "b"]),
            group("r_2", &["c", "d"]),
            group("r_3", &["e", "f", "g"]),
        ];
        let new_groups = vec![
            group("u1", &["a", "b", "c"]),
            group("u2", &["e", "f"]),
            group("u3", &["g", "x"]),
        ];
        let (out, map) = identity.remap(prior, new_groups, &HashSet::new());
        assert_eq!(map["u1"], "r_1");
        assert_eq!(map["u2"], "r_3");
        assert_eq!(map["u3"], "r_4");
        assert_eq!(out.len(), 3);
    }

    /// Crash between the group commit and the registry blob write: `route_groups`
    /// holds `r_5` but the surviving blob's counter is still at a pre-crash 2.
    /// Restore succeeds (skipping reseed's counter-lift), so without a reconcile
    /// the next mint would re-issue `r_5` and collide with a live group PK.
    #[test]
    fn restore_reconciles_ordinal_past_saved_groups() {
        let mut engine = PersistentEngine::in_memory().unwrap();

        // A group `r_5` survived the crash (in memory here it stands for the
        // committed route_groups row load() would have read before restore runs).
        engine.groups = vec![group("r_5", &["a1", "a2"])];

        // Persist a STALE blob: a pre-crash generation whose counter never learned
        // about the r_5 mint.
        engine.route_identity = RouteIdentity {
            first_seen: [("r_2".to_string(), 2u64)].into_iter().collect(),
            ordinal: 2,
            ..Default::default()
        };
        let stale = engine.route_identity_blob().expect("blob serialises");
        engine
            .db
            .execute(
                "INSERT INTO identity_state (key, blob, updated_at)
                 VALUES (?, ?, datetime('now'))
                 ON CONFLICT(key) DO UPDATE SET blob = excluded.blob",
                rusqlite::params![ROUTE_IDENTITY_KEY, stale],
            )
            .unwrap();
        engine.route_identity = RouteIdentity::default();

        assert!(
            engine.route_identity_restore(),
            "a stale blob still decodes"
        );
        assert_eq!(
            engine.route_identity.ordinal, 5,
            "restore must lift the counter past the saved r_5, not trust the stale 2"
        );

        // A brand-new disjoint group must mint past the reconciled floor, never
        // re-issuing the live r_5.
        let prior = engine.groups.clone();
        let (remapped, _id_map) =
            engine.route_identity_remap(prior, vec![group("uf_x", &["b1"])], &HashSet::new());
        assert_eq!(remapped.len(), 1);
        assert_ne!(
            remapped[0].group_id, "r_5",
            "a fresh mint must not collide with the live group id"
        );
        assert_eq!(remapped[0].group_id, "r_6");
    }

    /// A restored blob AHEAD of the loaded groups keeps its counter, the
    /// reconcile only lifts, never rewinds, so live seniority is preserved.
    #[test]
    fn restore_keeps_counter_when_blob_leads_groups() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine.groups = vec![group("r_3", &["a1"])];
        engine.route_identity = RouteIdentity {
            first_seen: [("r_3".to_string(), 3u64)].into_iter().collect(),
            ordinal: 9,
            ..Default::default()
        };
        let blob = engine.route_identity_blob().expect("blob serialises");
        engine
            .db
            .execute(
                "INSERT INTO identity_state (key, blob, updated_at)
                 VALUES (?, ?, datetime('now'))
                 ON CONFLICT(key) DO UPDATE SET blob = excluded.blob",
                rusqlite::params![ROUTE_IDENTITY_KEY, blob],
            )
            .unwrap();
        engine.route_identity = RouteIdentity::default();

        assert!(engine.route_identity_restore());
        assert_eq!(
            engine.route_identity.ordinal, 9,
            "the counter must not rewind to the max adopted id when the blob leads"
        );
    }
}

#[cfg(test)]
#[path = "tests/route_identity.rs"]
mod identity_regressions;
