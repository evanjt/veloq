//! Removing and clearing activities: the rows keyed on a ride, in-memory forgetting and the tile sweep.

use super::super::ride_sources::refillable_sql;
use super::*;

/// How much of a ride a removal takes.
#[derive(Clone, Copy)]
enum Removal {
    /// The ride and everything keyed on it.
    Ride,
    /// The stored track and series, which the ride's body and metrics outlive:
    /// the download is owed again.
    Track,
}

/// Why a ride's rows went. No default: a caller names it.
///
/// The first three are removals the athlete is told about, and write an
/// `activity_history` row. The rest move the ride's rows to another copy or
/// replace them, so the ride is still held and nothing was removed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RemovalCause {
    /// The census no longer carries it at intervals.icu.
    GoneAtIntervals,
    /// Deleted in the health store it came from.
    DeletedInHealthStore,
    /// The athlete removed it in Veloq.
    RemovedInVeloq,
    /// Joined another copy of the same ride.
    JoinedAnother,
    /// A race now held as its legs.
    CoveredByLegs,
    /// A changed health session replaced it.
    ReplacedByChangedSession,
}

impl RemovalCause {
    /// The token a history row carries, for a cause told as a removal.
    fn told_as(self) -> Option<&'static str> {
        match self {
            Self::GoneAtIntervals => Some("gone_at_intervals"),
            Self::DeletedInHealthStore => Some("deleted_in_health_store"),
            Self::RemovedInVeloq => Some("removed_in_veloq"),
            Self::JoinedAnother | Self::CoveredByLegs | Self::ReplacedByChangedSession => None,
        }
    }
}

impl RemovalCause {
    /// Who a section's ledger names for a removal told as one: the athlete's
    /// own, or the source's. A move to another copy is no removal.
    fn section_actor(self) -> Option<super::super::sections::changes::Actor> {
        use super::super::sections::changes::Actor;
        match self {
            Self::RemovedInVeloq => Some(Actor::Athlete),
            Self::GoneAtIntervals | Self::DeletedInHealthStore => Some(Actor::Source),
            Self::JoinedAnother | Self::CoveredByLegs | Self::ReplacedByChangedSession => None,
        }
    }
}

/// Write the history row of a removal, from what the rows hold before the
/// delete. A figure not held is left out.
fn write_removal_history(
    conn: &rusqlite::Connection,
    id: &str,
    cause: RemovalCause,
    run_key: Option<&crate::persistence::job_runs::RunKey>,
) -> SqlResult<()> {
    let Some(token) = cause.told_as() else {
        return Ok(());
    };
    let held: Option<(Option<String>, Option<String>, Option<i64>, Option<f64>)> = conn
        .query_row(
            "SELECT name, sport_type, date, distance FROM activity_metrics WHERE activity_id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;
    let body_start = super::super::body_check::read(conn, id)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|body| {
            body.get("start_date_local")
                .and_then(|v| v.as_str())
                .map(str::to_string)
        });
    let mut details = serde_json::Map::new();
    details.insert("cause".into(), token.into());
    if let Some((name, sport, date, distance)) = held {
        if let Some(name) = name.filter(|n| !n.is_empty()) {
            details.insert("name".into(), name.into());
        }
        if let Some(sport) = sport.filter(|s| !s.is_empty()) {
            details.insert("sport".into(), sport.into());
        }
        let start = body_start.or_else(|| {
            date.and_then(|d| chrono::DateTime::from_timestamp(d, 0))
                .map(|t| t.format("%Y-%m-%dT%H:%M:%S").to_string())
        });
        if let Some(start) = start {
            details.insert("start".into(), start.into());
        }
        if let Some(distance) = distance.filter(|d| d.is_finite()) {
            details.insert("distance".into(), distance.into());
        }
    } else if let Some(start) = body_start {
        details.insert("start".into(), start.into());
    }
    super::history::write_on(
        conn,
        run_key,
        &super::history::Change {
            activity_id: id.to_string(),
            event: "removed".to_string(),
            details: Some(serde_json::Value::Object(details)),
            ..super::history::Change::default()
        },
    )?;
    Ok(())
}

pub(super) struct RemovalMemory {
    identity: super::super::sections::SectionIdentity,
    sections: Vec<std::sync::Arc<FrequentSection>>,
    /// The removal took a track, so detection runs again over the rest.
    had_track: bool,
    /// What was removed, announced once the commit has landed.
    id: String,
    scope: Removal,
}

/// What a derived-data clear removed and what it kept.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct DerivedClear {
    pub sections_removed: u32,
    pub activities_removed: u32,
    pub activities_kept: u32,
}

/// Remove the detected catalogue and the route caches, keeping every
/// section the athlete touched. Returns how many sections went.
pub(crate) fn wipe_derived_catalogue(db: &rusqlite::Connection) -> SqlResult<usize> {
    let sections = super::super::sections::wipe_detected_sections(db)?;
    // Every indicator row the engine writes targets a section; the legacy
    // route kinds target route groups, which this wipe empties whole, so they
    // go too.
    db.execute(
        "DELETE FROM activity_indicators WHERE target_id NOT IN (SELECT id FROM sections)",
        [],
    )?;
    // An excluded match row is the athlete taking one attempt out of a route,
    // and the `activity_matches` entry in `persistence/tables.rs` declares it
    // the record part of an otherwise derived table. Both group writers hold
    // this policy through `write_group_catalogue` in `persistence/routes.rs`,
    // which keeps the row of every pair that survives a regroup, and so its
    // exclusion. This wipe was the one that did not,
    // so a clear took every exclusion the athlete had made.
    //
    // The spared row outlives its group until the next regroup re-mints one.
    // Nothing shows it: every read either joins through `sections` and
    // `section_activities`, which this wipe empties, or is keyed by a route id
    // that now has no group.
    // The routes go with their groups, so their ids, members and chosen
    // references are held for the regroup that follows to carry the names and
    // numbers by.
    super::super::route_hold::hold_routes_through_wipe(db)?;
    db.execute_batch(
        "DELETE FROM route_groups;
         DELETE FROM activity_matches WHERE excluded = 0;
         DELETE FROM overlap_cache;",
    )?;
    // The generation stays where it was, so the layer would still read as
    // current for the groups just deleted.
    super::super::route_lines::clear(db)?;
    Ok(sections)
}

/// What one activity's sweep deletes.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum SweepGround {
    /// Every tile in the box at every zoom, for a removed activity, whose
    /// bounds are all that survive its delete.
    Bounds(Bounds),
    /// The tiles `tiles_along_track` gives for the track at every zoom, which
    /// are the tiles a pass draws it into and so the only ones it changed.
    Track(Vec<GpsPoint>),
}

/// How far past a box the sweep reaches, for points that bled into a
/// neighbouring tile (about 111 m at the equator).
const SWEEP_MARGIN: f64 = 0.001;

/// The tile ranges a sweep of `bound` deletes, one per zoom.
fn bounds_ground_spans(
    bound: &Bounds,
    config: &crate::heatmap::raster::HeatmapConfig,
) -> Vec<crate::heatmap::raster::TileSpan> {
    crate::heatmap::raster::bounds_spans(
        bound.min_lat - SWEEP_MARGIN,
        bound.max_lat + SWEEP_MARGIN,
        bound.min_lng - SWEEP_MARGIN,
        bound.max_lng + SWEEP_MARGIN,
        config.min_zoom,
        config.max_zoom,
    )
}

/// Delete the heatmap tiles under `ground`, on a thread of its own, then mark
/// the set dirty and ask for the pass that redraws it.
///
/// Tile invalidation is file deletes on disk, tens of thousands of them for a
/// long ride's box. Run where the caller stands it holds the engine write
/// lock, or the JS thread, for the whole walk and convoys every foreground
/// read behind it. The sweep needs the path and the ground and never the
/// engine, so it takes neither until it asks for the pass.
///
/// The whole set is handed over at once rather than one call per activity: a
/// census reconcile removes as many activities as the athlete deleted, and a
/// thread apiece is worse than the hold it replaces.
pub(super) fn spawn_tile_sweep(tiles_path: String, ground: Vec<SweepGround>, reason: &'static str) {
    let count = ground.len();
    let registration = crate::persistence::register_tile_sweep();
    let cancel = registration.token();
    // Read under the caller's engine lock, so the pass is asked of this
    // library and not of one signed in while the sweep ran.
    let install = crate::persistence::engine_install();
    crate::threads::spawn_background("veloq-sweep", move || {
        // Held for the life of the sweep, the pass request included. Dropping
        // it takes this sweep's registration and leaves every sibling's, so a
        // sweep that ends cannot make another one unstoppable.
        let _registration = registration;
        let config = crate::heatmap::raster::HeatmapConfig::default();
        let path = std::path::Path::new(&tiles_path);
        let mut total_deleted = 0;
        let mut stopped = false;
        let mut swept: Vec<crate::heatmap::raster::TileSpan> = Vec::new();
        for one in &ground {
            // Per activity, which is the sweep's only boundary: one is a
            // bounded walk of one activity's tiles, and there are as many of
            // them as the caller handed over.
            if cancel.is_cancelled() {
                stopped = true;
                break;
            }
            swept.extend(match one {
                SweepGround::Bounds(bound) => bounds_ground_spans(bound, &config),
                SweepGround::Track(track) => {
                    crate::heatmap::raster::track_spans(track, config.min_zoom, config.max_zoom)
                }
            });
            total_deleted += match one {
                SweepGround::Bounds(bound) => crate::heatmap::raster::invalidate_tiles_in_bounds(
                    path,
                    bound.min_lat - SWEEP_MARGIN,
                    bound.max_lat + SWEEP_MARGIN,
                    bound.min_lng - SWEEP_MARGIN,
                    bound.max_lng + SWEEP_MARGIN,
                    config.min_zoom,
                    config.max_zoom,
                ),
                SweepGround::Track(track) => crate::heatmap::raster::invalidate_tiles_along_track(
                    path,
                    track,
                    config.min_zoom,
                    config.max_zoom,
                ),
            };
        }
        // Marked after the sweep, never before. A mark set first can be cleared
        // by a generation run that finishes between the mark and the delete, and
        // nothing then redraws the ground the sweep took.
        //
        // A cancelled sweep marks too, and must: it deleted tiles for the
        // ground it reached, and the ground it never reached still changed.
        // Either way the set is owed a redraw.
        crate::persistence::tiles::mark_tiles_swept(&tiles_path, &swept);
        if stopped {
            // The athlete stopped the heatmap work, so nothing asks for more.
            log::info!(
                "[heatmap] Sweep cancelled after {} tiles, the set stays dirty",
                total_deleted
            );
            return;
        }
        if total_deleted > 0 {
            log::info!(
                "[heatmap] Invalidated {} tiles for {} {}",
                total_deleted,
                count,
                reason
            );
        }
        // Only a deep tile is drawn when the map asks for it, so what this
        // deleted below that is a hole until a pass redraws it. A pass already
        // running refuses this one and runs again when it ends, because the
        // mark above moved under it.
        crate::persistence::tiles::request_tile_pass(&tiles_path, install);
    });
}

/// The kinds of attempt-store key whose first discriminant is an activity id.
const ATTEMPT_KINDS: [&str; 5] = [
    "gps_track",
    "streams",
    "detail",
    "intervals",
    crate::net::import::rebuild::ATTEMPT_KIND,
];

/// The tables keyed on an activity id that carry no foreign key to it, so a
/// removal has to clear them by hand. `overlap_cache` holds a pair, so it is
/// cleared by its own statement.
pub(super) const ACTIVITY_KEYED_TABLES: &[&str] = &[
    "ride_originals",
    "ride_original_extras",
    "original_absent",
    "original_backfill",
    "garmin_original_absent",
    "recorded_climbs",
    "file_track_checks",
    "stored_part_repairs",
    "temperature_checked",
    "phone_series_checked",
    "ride_identity",
    "ride_sources",
    "ride_parts",
    "served_thresholds",
    "manual_entries",
    "activity_sync_failures",
    "activity_held_back",
    "garmin_link_unresolved",
    "activity_bodies",
    "activity_metrics",
    "activity_indicators",
    "activity_matches",
    "activity_streams",
    "activity_stream_backfill",
    "activity_curves",
    "kept_lap_means",
    "stream_bodies",
    "interval_bodies",
    "exercise_sets",
    "strength_signatures",
    "swim_lengths",
    "pool_swims",
    "fit_file_status",
    "eftp_changes",
    "section_forced_matches",
    "section_rank_dirty_activity",
    "lap_backfill_owed",
    // What a notification claimed about the activity describes its data, so
    // it goes with it.
    "push_claims",
    "push_announced",
    // A digest row naming a removed ride would make the file be skipped as
    // read, so the ride never comes back from it. With the row gone the file
    // is read again.
    "import_seen",
    // Last, so the metrics delete trigger still reads the members when it
    // refigures the routes the activity was in.
    "route_members",
];

/// Record that an activity of this one's sport left intervals.icu now, under
/// `CURVE_REMOVED_AT_PREFIX`. Runs before the rows go, since it reads them.
///
/// The sport comes from the metrics row, else the track's, else the stored
/// body's type: an activity with no GPS has no `activities` row, and one
/// stored only as a body has no metrics row, and both depart all the same. One whose
/// departure was already stamped while it was kept for a section stamps
/// nothing, since the curves have been fetched again without it.
fn stamp_curve_removal(conn: &rusqlite::Connection, id: &str) -> SqlResult<()> {
    conn.execute(
        "INSERT INTO settings (key, value, updated_at)
         SELECT ?1 || sport, strftime('%s', 'now'), strftime('%s', 'now')
         FROM (SELECT COALESCE(
                   (SELECT sport_type FROM activity_metrics WHERE activity_id = ?2),
                   (SELECT sport_type FROM activities WHERE id = ?2),
                   (SELECT json_extract(raw, '$.type') FROM activity_bodies
                    WHERE activity_id = ?2)) AS sport)
         WHERE sport IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM settings WHERE key = ?3 || ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value,
                                        updated_at = excluded.updated_at",
        params![
            super::super::settings_keys::CURVE_REMOVED_AT_PREFIX,
            id,
            super::super::settings_keys::CURVE_DEPARTED_PREFIX
        ],
    )?;
    Ok(())
}

/// Stamp the sport of a departure the census keeps for a section, once.
///
/// The row stays, so every later census finds it gone again, and a stamp on
/// each would refetch the family's curves on every sync. The marker says the
/// departure has been counted, and is written in the same transaction as the
/// stamp so neither lands without the other.
pub(super) fn stamp_kept_departure(conn: &rusqlite::Connection, id: &str) -> SqlResult<()> {
    stamp_curve_removal(conn, id)?;
    let fresh = conn.execute(
        "INSERT INTO settings (key, value, updated_at)
         VALUES (?1 || ?2, strftime('%s', 'now'), strftime('%s', 'now'))
         ON CONFLICT(key) DO NOTHING",
        params![super::super::settings_keys::CURVE_DEPARTED_PREFIX, id],
    )?;
    // Only a new marker is a new departure: a daily census finds it again.
    if fresh > 0 {
        super::history::note_left_source(conn, id, "intervals", "section_drawn_from")?;
    }
    Ok(())
}

/// Whether a removal leaves what the athlete decided about the activity.
///
/// An activity gone upstream takes its decisions with it. One a clear drops
/// only because it falls outside the window is still on intervals.icu and
/// returns when the range widens, so its decisions stay: the `Record` tables
/// and the record part of a derived one, as `persistence/tables.rs` declares
/// them.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum KeepAthleteRows {
    Yes,
    No,
}

/// Delete every row keyed by `id` when `id` has no row on `activities`, which
/// is a copy that never held a track. Answers whether it deleted.
pub(super) fn drop_trackless_copy(
    db: &rusqlite::Connection,
    id: &str,
    kept: &str,
) -> SqlResult<bool> {
    let tracked: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?)",
        [id],
        |row| row.get(0),
    )?;
    if tracked {
        return Ok(false);
    }
    super::super::ride_rows::move_record_rows(db, id, kept)?;
    let source = super::history::holder_token(db, id).unwrap_or_else(|| "intervals".to_string());
    delete_activity_keyed_rows(db, id, KeepAthleteRows::No)?;
    super::history::note_joined(db, kept, id, Some(&source))?;
    Ok(true)
}

/// Delete the rows keyed on a removed activity that the foreign key cascade
/// does not reach. Every path that removes an activity calls this, so the
/// list is read in one place.
///
/// Only a few tables carry the foreign key, so the cascade reaches
/// `gps_tracks`, `signatures`, `time_streams`, `section_activities`,
/// `activity_new_ground` and `activity_climb_bests` among them and no
/// further. The rest were stranded, and `activity_bodies` is the feed, so a
/// removed activity went on rendering on the home screen with its metrics
/// intact. Deleted here rather than given foreign keys of their own: this runs
/// inside the caller's transaction, and ten new keys on live tables is a
/// migration on every install.
pub(super) fn delete_activity_keyed_rows(
    db: &rusqlite::Connection,
    id: &str,
    keep: KeepAthleteRows,
) -> SqlResult<()> {
    let metric_date = db
        .query_row(
            "SELECT date FROM activity_metrics WHERE activity_id = ?",
            [id],
            |row| row.get::<_, i64>(0),
        )
        .optional()?;
    let exercises = super::super::exercise_usage::detach(db, id)?;
    for table in ACTIVITY_KEYED_TABLES {
        let sql = match (keep, super::super::tables::declaration_of(table)) {
            (KeepAthleteRows::No, _) => format!("DELETE FROM {table} WHERE activity_id = ?1"),
            (KeepAthleteRows::Yes, Some(t))
                if t.class == super::super::tables::TableClass::Record =>
            {
                continue;
            }
            // A derived table with a record part carries the athlete's
            // decision in its `excluded` column.
            (KeepAthleteRows::Yes, Some(t)) if t.record_part.is_some() => {
                format!("DELETE FROM {table} WHERE activity_id = ?1 AND excluded = 0")
            }
            // A mirror table whose rows a record table also owns: only the
            // rows nothing claims are the server's to refill.
            (
                KeepAthleteRows::Yes,
                Some(super::super::tables::Table {
                    claimed_when: Some(claim),
                    ..
                }),
            ) => format!("DELETE FROM {table} WHERE activity_id = ?1 AND NOT ({claim})"),
            (KeepAthleteRows::Yes, _) => format!("DELETE FROM {table} WHERE activity_id = ?1"),
        };
        db.prepare_cached(&sql)?.execute(params![id])?;
    }
    // The attempt store keys on the activity inside a text key, so no foreign
    // key or column clears it: a removed activity would keep its failures.
    for kind in ATTEMPT_KINDS {
        let key = crate::persistence::attempts::JobKey::new(kind, &[id]);
        let prefix = format!("{}:", key.as_str());
        db.prepare_cached(
            "DELETE FROM job_attempts WHERE key = ?1 OR substr(key, 1, length(?2)) = ?2",
        )?
        .execute(params![key.as_str(), prefix])?;
    }
    super::super::exercise_usage::attach(db, id, &exercises)?;
    // The athlete's week plan keeps its lines when an activity goes, and only
    // stops naming it. A removal that keeps the athlete's rows keeps the join
    // too, for the sync that stores the activity again.
    if keep == KeepAthleteRows::No {
        super::super::week_plan::forget_activity(db, id)?;
    }
    // A critical speed snapshot is the library's reading, so a removed activity
    // leaves it and only stops being named as the one that moved it.
    db.prepare_cached("UPDATE pace_history SET activity_id = NULL WHERE activity_id = ?1")?
        .execute(params![id])?;
    // A past run's list keeps no activity the athlete has since let go.
    super::super::job_runs::forget_activity_items(db, id)?;
    // The overlap cache holds a pair, so the activity is either side of it.
    db.prepare_cached("DELETE FROM overlap_cache WHERE activity_a = ?1 OR activity_b = ?1")?
        .execute(params![id])?;
    db.prepare_cached("DELETE FROM settings WHERE key = ?1 || ?2")?
        .execute(params![
            super::super::settings_keys::CURVE_DEPARTED_PREFIX,
            id
        ])?;
    // The heatmap counts `activity_metrics` rows by day, so the day that row
    // sat on is counted again whichever path removed it.
    if let Some(date) = metric_date {
        super::super::schema::recompute_heatmap_day(db, date)?;
    }
    Ok(())
}

/// The ground a heatmap tile sweep is owed for: the tracks of the activities
/// new to the catalogue, and for each one whose track changed, its new track
/// and the ground it covered before.
///
/// The batch already draws this line for the processed set, where a verbatim
/// re-ingest is not a mutation and has to stay idempotent. The tile sweep did
/// not ask, so an unchanged activity had the tiles it reaches deleted, tiles
/// that were still correct, and the whole set marked dirty for a redraw
/// nothing needed. A routine sync is mostly unchanged activities.
///
/// A track and not its box: a loop round a town has the town inside its box,
/// and the store would otherwise delete every home tile it never crosses.
pub(super) fn ground_needing_tile_sweep(
    batch: &[(String, Vec<GpsPoint>, String)],
    known_before: &std::collections::HashSet<String>,
    covered_before: &HashMap<String, SweepGround>,
) -> Vec<SweepGround> {
    let mut owed = Vec::new();
    for (id, coords, _) in batch {
        let changed = covered_before.get(id);
        if known_before.contains(id) && changed.is_none() {
            continue;
        }
        owed.push(SweepGround::Track(coords.clone()));
        if let Some(before) = changed {
            owed.push(before.clone());
        }
    }
    owed
}

impl PersistentEngine {
    /// Sections that depend on this activity's stream: those whose current
    /// line is anchored to it (`sections_anchored_to`, the definition the
    /// census and the upload answer re-anchor by), and those holding a
    /// geometry version cut from it whose line is not stored yet.
    /// A version with its line stored reads without the ride, so it does not
    /// count. The athlete's delete refuses while any are listed.
    pub fn sections_referencing_activity(&self, id: &str) -> Vec<String> {
        let mut ids = self.sections_anchored_to(id);
        let unstored: Vec<String> = self
            .db
            .prepare(
                "SELECT DISTINCT section_id FROM section_geometry
                 WHERE rep_activity_id = ?1 AND length(blob) = 0",
            )
            .and_then(|mut stmt| {
                stmt.query_map(params![id], |row| row.get::<_, String>(0))
                    .map(|rows| rows.filter_map(|r| r.ok()).collect())
            })
            .unwrap_or_default();
        for section_id in unstored {
            if !ids.contains(&section_id) {
                ids.push(section_id);
            }
        }
        ids
    }

    /// Store the line of every geometry version cut from this activity, and
    /// answer the sections still holding a version that could not be stored,
    /// which the ride then has to stay for. For the athlete's delete, after
    /// it has found no section anchored to the ride.
    pub fn store_unanchored_lines_cut_from(&self, id: &str) -> SqlResult<Vec<String>> {
        crate::persistence::in_write_txn(&self.db, || self.materialise_geometry_cut_from(id))?;
        Ok(self.sections_referencing_activity(id))
    }

    /// Remove an activity the athlete removed.
    pub fn remove_activity(&mut self, id: &str) -> SqlResult<()> {
        self.remove_activity_for(id, RemovalCause::RemovedInVeloq)
    }

    /// Remove an activity for `cause`.
    pub(crate) fn remove_activity_for(&mut self, id: &str, cause: RemovalCause) -> SqlResult<()> {
        // Capture bounds before removal for heatmap tile invalidation
        let removed_bounds = self.activity_metadata.get(id).map(|m| m.bounds);

        // One transaction for the whole removal. The cascade, a visit_count
        // update per section the activity was in, the identity blob and the
        // processed set were separate autocommits, so deleting an activity in
        // a dozen sections paid fifteen fsyncs under the engine lock. The tile
        // sweep stays outside it: that is filesystem work, not a row.
        self.remove_activity_transaction(id, cause)?;

        self.forget_activity_in_memory(id);
        self.rebuild_spatial_index();

        if let Some(bounds) = removed_bounds {
            self.sweep_tiles_for(vec![bounds], "removed activities");
        }

        Ok(())
    }

    /// Remove an activity that left intervals.icu without sweeping its tiles,
    /// handing the caller the bounds the sweep would have covered.
    ///
    /// For a caller removing many in one hold: `remove_activity` spawns a
    /// sweep of its own, and a census reconcile that deleted two hundred
    /// activities would spawn two hundred threads, each overwriting the cancel
    /// token of the one before it. The caller sweeps once, at the end.
    ///
    /// The same transaction stamps the activity's sport for the curve sweep,
    /// so the curves the server drew with it are fetched again.
    #[doc(hidden)]
    pub fn remove_departed_activity(&mut self, id: &str) -> SqlResult<Option<Bounds>> {
        self.remove_departed_activity_in_run(id, None)
    }

    /// [`Self::remove_departed_activity`] for a run, whose key the history row
    /// of the removal carries.
    pub(crate) fn remove_departed_activity_in_run(
        &mut self,
        id: &str,
        run_key: Option<&crate::persistence::job_runs::RunKey>,
    ) -> SqlResult<Option<Bounds>> {
        let removed_bounds = self.activity_metadata.get(id).map(|m| m.bounds);

        crate::persistence::begin_write_txn(&self.db)?;
        let result = stamp_curve_removal(&self.db, id)
            .and_then(|()| self.remove_activity_rows(id, RemovalCause::GoneAtIntervals, run_key))
            .and_then(|memory| self.commit_activity_removal(memory));
        if result.is_err() {
            crate::persistence::rollback_write_txn(&self.db);
        }
        result?;

        self.forget_activity_in_memory(id);
        self.rebuild_spatial_index();
        Ok(removed_bounds)
    }

    /// Take a ride's stored track and series out of the library and out of
    /// every tier that holds them, keeping the ride, so its track is owed again.
    pub(crate) fn withdraw_track(&mut self, id: &str) -> SqlResult<()> {
        let removed_bounds = self.activity_metadata.get(id).map(|m| m.bounds);
        crate::persistence::begin_write_txn(&self.db)?;
        // The lines cut from the track are stored while it can still give them.
        let result = self
            .orphan_geometry_cut_from(id)
            .and_then(|_| self.remove_rows(id, Removal::Track, None, None))
            .and_then(|memory| self.commit_activity_removal(memory));
        if result.is_err() {
            crate::persistence::rollback_write_txn(&self.db);
        }
        result?;
        self.forget_track_in_memory(id);
        self.rebuild_spatial_index();
        if let Some(bounds) = removed_bounds {
            self.sweep_tiles_for(vec![bounds], "withdrawn track");
        }
        Ok(())
    }

    /// Bring a ride's signature row level with the track just written, inside
    /// the write that stored it. Answers whether the row now says something
    /// other than it did, which is when the ride's route no longer stands on
    /// what it was grouped from.
    fn level_signature_with(&self, id: &str, coords: &[GpsPoint]) -> SqlResult<bool> {
        let before = pooled::signature(&self.db, id);
        let after = RouteSignature::from_points(id, coords, &self.match_config);
        match &after {
            Some(signature) => self.store_signature(id, signature)?,
            None => {
                self.db
                    .execute("DELETE FROM signatures WHERE activity_id = ?1", [id])?;
            }
        }
        Ok(before.map(|b| b.points) != after.map(|a| a.points))
    }

    /// A ride whose track moved owes its route a regrouping from the new line.
    fn owe_regroup_of_moved(&mut self, id: &str) {
        self.set_groups_dirty(true);
        self.moved_tracks
            .insert(id.to_owned(), self.groups_dirty_epoch);
    }

    /// Write a ride's track back over a stored row that failed its check,
    /// keeping the ride, its series and its place in every section: the
    /// points are the ones the row held before it was damaged, so nothing
    /// measured from them moves. The row goes on naming the series it named,
    /// unless `source` is given, when the points come from a copy that says
    /// which series it carries.
    pub(crate) fn restore_stored_track(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        source: Option<u8>,
    ) -> SqlResult<()> {
        // Read first, because the write resets it.
        let source = source
            .or_else(|| self.elevation_source_of_track(id))
            .filter(|_| carries_elevation(coords))
            .unwrap_or(ELEVATION_SOURCE_UNKNOWN);
        let ground_moves = self.replaces_stored_track(id, coords);
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        if ground_moves {
            crate::persistence::new_ground::invalidate(&self.db, &mut self.new_ground)?;
        }
        self.store_gps_track(id, coords, None)?;
        self.record_elevation_state(&[(
            id.to_owned(),
            crate::net::tracks::run::elevation_state_of(coords),
        )])?;
        self.record_elevation_source(&[(id.to_owned(), source)])?;
        let moved = self.level_signature_with(id, coords)?;
        tx.commit()?;
        self.signature_cache.pop(&id.to_string());
        if moved {
            self.owe_regroup_of_moved(id);
        }
        self.invalidate_perf_cache();
        Ok(())
    }

    /// Write a ride's track again as the current code derives it from
    /// `origin`, with the clock read alongside it when that covers every
    /// point, and stamp the track as `origin`'s at the current version. The
    /// row goes on naming the elevation series it named.
    pub(crate) fn rederive_stored_track(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        clock: &[u32],
        origin: Origin,
    ) -> SqlResult<()> {
        let source = self
            .elevation_source_of_track(id)
            .filter(|_| carries_elevation(coords))
            .unwrap_or(ELEVATION_SOURCE_UNKNOWN);
        let clock_moved = clock.len() == coords.len()
            && !clock.is_empty()
            && self.load_time_stream(id).as_deref() != Some(clock);
        let ground_moves = self.replaces_stored_track(id, coords);
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        if ground_moves {
            crate::persistence::new_ground::invalidate(&self.db, &mut self.new_ground)?;
        }
        self.store_gps_track(id, coords, Some(origin))?;
        self.record_elevation_state(&[(
            id.to_owned(),
            crate::net::tracks::run::elevation_state_of(coords),
        )])?;
        self.record_elevation_source(&[(id.to_owned(), source)])?;
        if clock_moved {
            self.store_time_stream(id, clock)?;
        }
        let moved = self.level_signature_with(id, coords)?;
        tx.commit()?;
        if clock_moved {
            self.time_streams.put(id.to_string(), clock.to_vec());
            // The lap times the old clock produced must not survive it.
            self.clear_lap_times_for(&[id.to_string()]);
            self.evict_processed_activity_ids(&[id.to_string()]);
        }
        self.signature_cache.pop(&id.to_string());
        if moved {
            self.owe_regroup_of_moved(id);
        }
        self.invalidate_perf_cache();
        Ok(())
    }

    /// Write a ride's body back over a stored row that failed its check, from
    /// a source that holds one: the kept original or a sealed pack. `served` is
    /// whether intervals.icu served that body, and `None` when the source does
    /// not say, which leaves the ride as it was known.
    pub(crate) fn restore_stored_body(
        &mut self,
        id: &str,
        date: i64,
        raw: &str,
        served: Option<bool>,
    ) -> SqlResult<()> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        tx.execute(
            "UPDATE activity_bodies SET date = ?2, raw = ?3 WHERE activity_id = ?1",
            params![id, date, raw],
        )?;
        super::super::body_check::stamp(&tx, id)?;
        match served {
            Some(true) => super::bodies_sync::stamp_served(&tx, id)?,
            Some(false) => super::super::ride_parts::clear(&tx, id, Part::ServerFigures)?,
            None => {}
        }
        tx.commit()?;
        self.signature_cache.pop(&id.to_string());
        Ok(())
    }

    /// Let a ride's refused body go when intervals.icu sends it again, so the
    /// census owes the download. False for a ride that nothing sends again:
    /// one made here, read from a file, or without a census row.
    pub(crate) fn withdraw_body(&mut self, id: &str) -> SqlResult<bool> {
        let refills: bool = self.db.query_row(
            concat!(
                "SELECT EXISTS (SELECT 1 FROM (SELECT ?1 AS id) a WHERE ",
                refillable_sql!(),
                ")
                AND EXISTS (
                    SELECT 1 FROM activity_census c
                    WHERE c.intervals_id = ?1
                       OR c.intervals_id IN (SELECT upstream_ref FROM ride_holders
                                             WHERE activity_id = ?1 AND kind = 'intervals'
                                               AND connected = 1))"
            ),
            params![id],
            |row| row.get(0),
        )?;
        if !refills {
            return Ok(false);
        }
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        tx.execute(
            "DELETE FROM activity_bodies WHERE activity_id = ?1",
            params![id],
        )?;
        super::super::ride_parts::clear(&tx, id, Part::ServerFigures)?;
        tx.execute(
            "UPDATE activity_census SET fetched_sync_date = NULL
             WHERE intervals_id = ?1
                OR intervals_id IN (SELECT upstream_ref FROM ride_holders
                                    WHERE activity_id = ?1 AND kind = 'intervals'
                                      AND connected = 1)",
            params![id],
        )?;
        tx.commit()?;
        Ok(true)
    }

    /// `stamp_kept_departure` in a transaction of its own.
    pub(super) fn stamp_kept_departure(&mut self, id: &str) -> SqlResult<()> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        stamp_kept_departure(&tx, id)?;
        tx.commit()
    }

    fn remove_activity_transaction(&mut self, id: &str, cause: RemovalCause) -> SqlResult<()> {
        crate::persistence::begin_write_txn(&self.db)?;
        let result = self
            .remove_activity_rows(id, cause, None)
            .and_then(|memory| self.commit_activity_removal(memory));
        if result.is_err() {
            crate::persistence::rollback_write_txn(&self.db);
        }
        result
    }

    pub(super) fn commit_activity_removal(&mut self, memory: RemovalMemory) -> SqlResult<()> {
        // Judged inside the removal's transaction, so the removal stays one
        // commit. A failed judgement leaves the mark owed for the next read.
        super::super::climb_bests::settle_judgement(&self.db);
        super::super::commit_write_txn(&self.db)?;
        let announcement = crate::observer::Announcement::ActivitiesRemoved {
            ids: vec![memory.id.clone()],
            activity_gone: matches!(memory.scope, Removal::Ride),
        };
        self.apply_removal_memory(memory);
        crate::observer::notify(announcement);
        Ok(())
    }

    fn apply_removal_memory(&mut self, memory: RemovalMemory) {
        self.identity = memory.identity;
        self.sections = memory.sections;
        if memory.had_track {
            self.processed_activity_ids.clear();
            self.pending_processed_clear = false;
            self.forget_evidence_cache_in_memory();
        }
    }

    /// Hand a set of bounds to the detached sweep, if tiles are configured.
    pub(crate) fn sweep_tiles_for(&mut self, bounds: Vec<Bounds>, reason: &'static str) {
        if bounds.is_empty() {
            return;
        }
        let Some(tiles_path) = self.heatmap_tiles_path.clone() else {
            return;
        };
        // Marked here rather than after the sweep: the rows are already gone,
        // so the ground they drew is stale whatever the sweep manages. The
        // mark names that ground, so the pass redraws it and not the library.
        let config = crate::heatmap::raster::HeatmapConfig::default();
        let spans: Vec<crate::heatmap::raster::TileSpan> = bounds
            .iter()
            .flat_map(|bound| bounds_ground_spans(bound, &config))
            .collect();
        crate::persistence::tiles::mark_tiles_swept(&tiles_path, &spans);
        let ground = bounds.into_iter().map(SweepGround::Bounds).collect();
        spawn_tile_sweep(tiles_path, ground, reason);
    }

    /// Drop one activity from the tiers that hold it, after its rows are gone.
    ///
    /// The registry and processed set are published by the transaction owner.
    pub(crate) fn forget_activity_in_memory(&mut self, id: &str) {
        self.activity_metrics.remove(id);
        self.forget_track_in_memory(id);
    }

    /// Drop one activity's track from the tiers that hold it, leaving the
    /// activity's metrics.
    fn forget_track_in_memory(&mut self, id: &str) {
        self.activity_metadata.remove(id);
        self.signature_cache.pop(&id.to_string());
        self.section_cache.clear();
        self.time_streams.pop(&id.to_string());
        self.set_groups_dirty(true);
        self.owe_detect(crate::persistence::sections::changes::ChangeBatch::Removal);
        self.invalidate_perf_cache();
    }

    /// Every row a removal touches, with no transaction of its own so the
    /// caller commits them together.
    ///
    /// Returns the next registry and section tiers for publication after commit.
    pub(super) fn remove_activity_rows(
        &mut self,
        id: &str,
        cause: RemovalCause,
        run_key: Option<&crate::persistence::job_runs::RunKey>,
    ) -> SqlResult<RemovalMemory> {
        self.remove_rows(id, Removal::Ride, Some(cause), run_key)
    }

    /// What [`Self::remove_activity_rows`] removes, over `scope`.
    fn remove_rows(
        &mut self,
        id: &str,
        scope: Removal,
        cause: Option<RemovalCause>,
        run_key: Option<&crate::persistence::job_runs::RunKey>,
    ) -> SqlResult<RemovalMemory> {
        self.identity_restore_if_owed();
        let metric_date = self
            .db
            .query_row(
                "SELECT date FROM activity_metrics WHERE activity_id = ?",
                [id],
                |row| row.get::<_, i64>(0),
            )
            .optional()?;
        // Sections this activity contributes to, captured before the cascade
        // removes its junction rows. The delete trigger fires on the cascade
        // and keeps visit_count current; the recompute below is a redundant
        // backstop, kept because it is cheap and self-healing.
        let affected_sections: Vec<String> = self
            .db
            .prepare("SELECT DISTINCT section_id FROM section_activities WHERE activity_id = ?")
            .and_then(|mut stmt| {
                stmt.query_map([id], |row| row.get::<_, String>(0))
                    .map(|rows| rows.filter_map(|r| r.ok()).collect())
            })
            .unwrap_or_default();
        // What each of those sections held, to tell what the removal took.
        let held_before: Vec<(String, super::super::sections::changes::Members)> =
            match (scope, cause.and_then(RemovalCause::section_actor)) {
                (Removal::Ride, Some(_)) => affected_sections
                    .iter()
                    .map(|sid| {
                        super::super::sections::changes::members_on(&self.db, sid)
                            .map(|held| (sid.clone(), held))
                    })
                    .collect::<SqlResult<_>>()?,
                _ => Vec::new(),
            };

        // The history row reads the rows the delete is about to take.
        if let (Removal::Ride, Some(cause)) = (scope, cause) {
            write_removal_history(&self.db, id, cause, run_key)?;
        }
        if matches!(scope, Removal::Ride) {
            super::super::climb_bests::owe_judgement(&self.db)?;
        }
        // Remove from database (cascade deletes signature and track)
        let had_track = self
            .db
            .execute("DELETE FROM activities WHERE id = ?", params![id])?
            > 0;
        match scope {
            Removal::Ride => {
                self.db.execute(
                    "INSERT OR REPLACE INTO removed_rides (activity_id, removed_at)
                     VALUES (?1, CAST(strftime('%s', 'now') AS INTEGER))",
                    params![id],
                )?;
                super::super::strength_sessions::erase_finished_sessions_under(&self.db, id)?;
                delete_activity_keyed_rows(&self.db, id, KeepAthleteRows::No)?
            }
            Removal::Track => {
                for table in [
                    "activity_streams",
                    "activity_stream_backfill",
                    "activity_curves",
                    "kept_lap_means",
                ] {
                    self.db.execute(
                        &format!("DELETE FROM {table} WHERE activity_id = ?1"),
                        params![id],
                    )?;
                }
                for part in [Part::Track, Part::Series] {
                    super::super::ride_parts::clear(&self.db, id, part)?;
                }
            }
        }
        // Every activity after this one was measured against its ground.
        super::super::new_ground::invalidate(&self.db, &mut self.new_ground)?;
        if let Some(date) = metric_date {
            super::super::schema::recompute_heatmap_day(&self.db, date)?;
        }

        // Recompute visit_count on the sections the removed activity was in.
        for sid in &affected_sections {
            let _ = self.db.execute(
                &format!(
                    "UPDATE sections SET visit_count = ({}) WHERE id = ?",
                    super::super::schema::visit_count_sql("sections.id")
                ),
                params![sid],
            );
        }

        if let Some(actor) = cause.and_then(RemovalCause::section_actor) {
            for (sid, held) in &held_before {
                super::super::sections::changes::write_change_on(
                    &self.db,
                    super::super::sections::changes::ChangeDraft::new(
                        sid,
                        super::super::sections::history::KIND_ACTIVITY_REMOVED,
                        actor,
                    )
                    .details(Some(serde_json::json!({ "left": [id] }).to_string()))
                    .members_before(Some(held)),
                )?;
            }
        }

        // Prepare the registry and section tiers without publishing them.
        // Junction rows cascade-delete, but the append-only fold would keep the activity
        // as a phantom member of a carried section, and the next detect's save would
        // then try to re-insert its junction row against a deleted activity -
        // aborting the whole apply on a foreign-key violation.
        let mut identity = self.identity.clone();
        let mut sections = self.sections.clone();
        super::super::sections::purge_activity_from_tiers(&mut identity, &mut sections, id);
        let blob = super::super::sections::identity_blob_for(&identity).ok_or_else(|| {
            rusqlite::Error::ToSqlConversionFailure("Cannot encode section identity".into())
        })?;
        self.db.execute(
            "INSERT INTO identity_state (key, blob, updated_at)
             VALUES (?, ?, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
            params![super::super::sections::SECTION_IDENTITY_KEY, blob],
        )?;

        // The removed activity may have contributed to any section,
        // so the next detect must re-derive the catalogue without it. Its id is
        // now gone from `activity_metadata`, so it can never re-enter
        // `new_activity_ids`, a targeted eviction can't defeat the
        // no-new-activities short-circuit. Clear the whole processed set so the
        // next detect re-analyses the remaining library. One with no track
        // was never detected against, so it owes no re-analysis.
        if had_track {
            self.db.execute("DELETE FROM processed_activities", [])?;
            super::super::sections::detection::delete_evidence_rows(&self.db)?;
        }

        Ok(RemovalMemory {
            identity,
            sections,
            had_track,
            id: id.to_string(),
            scope,
        })
    }

    /// Clear all data. Every table the declaration does not call
    /// `TableClass::Meta` empties, because this is the logout path and
    /// anything left behind is one athlete's data shown to the next. Nothing
    /// cascades here: few tables carry an activity foreign key, so a
    /// table missing from this list survives indefinitely.
    ///
    /// The list stays hand-ordered because the order is a foreign-key order,
    /// not an alphabetical one; the strength session tables are the exception,
    /// taken in reverse from `SESSION_TABLES`. What holds it to the schema is
    /// `clear_wipes_every_table`, and what decides which tables belong in it is
    /// `persistence::tables`, read by that test rather than restated here.
    pub fn clear(&mut self) -> SqlResult<()> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        tx.execute_batch(
            "DELETE FROM section_activities;
             DELETE FROM sections;
             DELETE FROM section_numbers;
             DELETE FROM section_forced_matches;
             DELETE FROM section_history_activity;
             DELETE FROM section_history;
             DELETE FROM retired_section_ids;
             DELETE FROM retired_section_counts;
             DELETE FROM section_geometry;
             DELETE FROM section_pins;
             DELETE FROM watch_sections;
             DELETE FROM watch_section_choices;
             DELETE FROM section_intents;
             DELETE FROM identity_state;
             DELETE FROM route_groups;
             DELETE FROM route_line_layer;
             DELETE FROM route_names;
             DELETE FROM route_numbers;
             DELETE FROM heatmap_hidden_activities;
             DELETE FROM saved_views;
             DELETE FROM week_plan_lines;
             DELETE FROM library_sources;
             DELETE FROM athlete_thresholds;
             DELETE FROM profile_values;
             DELETE FROM zone_settings;
             DELETE FROM strength_equipment_bars;
             DELETE FROM strength_equipment_plates;
             DELETE FROM strength_equipment_fixed;
             DELETE FROM exercise_set_corrections;
             DELETE FROM activity_edits;
             DELETE FROM activity_labels;
             DELETE FROM activity_history;
             DELETE FROM route_history_activity;
             DELETE FROM route_history;
             DELETE FROM manual_entries;
             DELETE FROM gps_tracks;
             DELETE FROM activity_terrain_pose;
             DELETE FROM signatures;
             DELETE FROM activities;
             DELETE FROM activity_census;
             DELETE FROM activity_metrics;
             DELETE FROM activity_matches;
             DELETE FROM activity_bodies;
             DELETE FROM activity_indicators;
             DELETE FROM activity_heatmap;
             DELETE FROM time_streams;
             DELETE FROM stream_bodies;
             DELETE FROM activity_streams;
             DELETE FROM activity_stream_backfill;
             DELETE FROM interval_bodies;
             DELETE FROM curve_bodies;
             DELETE FROM activity_curves;
             DELETE FROM kept_lap_means;
             DELETE FROM calendar_event_bodies;
             DELETE FROM exercise_sets;
             DELETE FROM ride_originals;
             DELETE FROM ride_original_extras;
             DELETE FROM original_absent;
             DELETE FROM original_backfill;
             DELETE FROM garmin_original_absent;
             DELETE FROM library_rebuild_losses;
             DELETE FROM recorded_climbs;
             DELETE FROM file_track_checks;
             DELETE FROM temperature_checked;
             DELETE FROM phone_series_checked;
             DELETE FROM stored_part_repairs;
             DELETE FROM pack_state;
             DELETE FROM pack_carried;
             DELETE FROM ride_identity;
             DELETE FROM ride_sources;
             DELETE FROM ride_parts;
             DELETE FROM served_thresholds;
             DELETE FROM exercise_usage;
             DELETE FROM exercise_followers;
             DELETE FROM strength_signatures;
             DELETE FROM swim_lengths;
             DELETE FROM pool_swims;
             DELETE FROM fit_file_status;
             DELETE FROM wellness;
             DELETE FROM wellness_intervals;
             DELETE FROM wellness_upstream;
             DELETE FROM wellness_computed;
             DELETE FROM eftp_changes;
             DELETE FROM pace_history;
             DELETE FROM overlap_cache;
             DELETE FROM evidence_cache;
             DELETE FROM evidence_clusters;
             DELETE FROM evidence_cluster_members;
             DELETE FROM processed_activities;
             DELETE FROM athlete_profile;
             DELETE FROM job_attempts;
             DELETE FROM job_runs;
             DELETE FROM job_run_log;
             DELETE FROM job_run_items;
             DELETE FROM library_events;
             DELETE FROM activity_sync_failures;
             DELETE FROM activity_held_back;
             DELETE FROM garmin_link_unresolved;
             DELETE FROM push_runs;
             DELETE FROM push_claims;
             DELETE FROM garmin_checks;
             DELETE FROM push_announced;
             DELETE FROM sport_settings;
             DELETE FROM section_rank_inputs;
             DELETE FROM section_rank_measures;
             DELETE FROM section_rank_dirty;
             DELETE FROM section_rank_dirty_activity;
             DELETE FROM lap_backfill_owed;
             DELETE FROM section_list_counts;
             DELETE FROM retired_ground_lines;
             DELETE FROM retired_ground_pairs;
             DELETE FROM route_group_sizes;
             DELETE FROM route_members;
             DELETE FROM route_catalogue_figures;
             DELETE FROM route_counted_sports;
             DELETE FROM activity_sports;
             DELETE FROM sport_activity_counts;
             DELETE FROM linked_devices;
             DELETE FROM removed_links;
             DELETE FROM removed_rides;
             DELETE FROM merged_rides;
             DELETE FROM linked_watches;
             DELETE FROM linked_refusals;
             DELETE FROM import_entries;
             DELETE FROM import_runs;
             DELETE FROM import_seen;",
        )?;
        // `lift_pairs` is a device table, kept for the recordings that stay on
        // the handset, so only the parting survives: the sets set aside and
        // the edit and labels carried are the athlete's own text.
        tx.execute(
            "UPDATE lift_pairs SET partner_sets = NULL, carried = NULL",
            [],
        )?;
        // The session tables are the athlete's own, listed once in
        // `SESSION_TABLES` beside the record backup. Reversed, a child table
        // goes before the session row it hangs off.
        for table in super::super::strength_sessions::SESSION_TABLES.iter().rev() {
            tx.execute(&format!("DELETE FROM {table}"), [])?;
        }

        // Settings survive `clear()` on purpose, but detector, owner and record
        // restore keys describe the library that was just deleted. Left
        // behind, the next athlete to sign in inherits the previous one's
        // detector and a spent cutover token, with no surface to change
        // either, the demo marker keeps calling a real library demo, and the
        // restore state keeps the previous athlete's section names and
        // activity ids. The export home and the sync history are
        // the athlete's too, and the record zip carries every settings key, so
        // left behind they would go out in the next athlete's backup. The
        // Garmin pull's checkpoints describe the originals this library holds,
        // so left behind the next pull would skip the history it lacks.
        let cleared = super::super::setting_class::SettingClass::cleared;
        let mut stmt = tx.prepare("DELETE FROM settings WHERE key = ?")?;
        for key in super::super::setting_class::keys_where(cleared) {
            stmt.execute(params![key])?;
        }
        drop(stmt);
        schema_info::delete(&tx, super::super::routes::GROUPS_MATCH_RULE_KEY)?;
        // A rebuild's owed catalogue copy reads the set-aside file of the
        // library that went. Left owed, the next open would resume it.
        super::super::library::carry::forget(&tx)?;
        // No signature is left, so whatever is stored next is built by the
        // matcher in force.
        super::super::routes::stamp_signatures_matcher_revision(&tx)?;
        // The curve sweep's removal stamps and kept-departure markers name the
        // departed activities of the library that went, and the next sync
        // would read them as its own. A remembered Garmin check names the
        // same activities and the file the swap kept for them.
        for prefix in super::super::setting_class::prefixes_where(cleared) {
            tx.execute(
                "DELETE FROM settings WHERE substr(key, 1, length(?1)) = ?1",
                params![prefix],
            )?;
        }
        // A copy of the library that went is not a copy of the next one, and
        // an item mark names an activity, section or route of the one that
        // went. Those go last, since every delete above fed them; the domain
        // marks name nothing and stay with the clock.
        tx.execute("DELETE FROM link_marks WHERE item <> ''", [])?;
        super::super::link_feed::mint_epoch(&tx)?;
        // The library that went took its id, and the empty one is another.
        super::super::settings::mint_library_id(&tx)?;
        tx.commit()?;
        // A collection a linked browser was sending is the deleted library's
        // too, and its spool is the athlete's rides on disk. So is each file a
        // Garmin swap kept.
        crate::remote::import::forget_all_beside(&self.db_path);
        crate::remote::export::forget_all_beside(&self.db_path);
        crate::net::garmin_swap::forget_all();

        self.activity_metadata.clear();
        self.activity_metrics.clear();
        self.heatmap_hidden = Arc::new(std::collections::HashSet::new());
        self.set_spatial_index(RTree::new());
        self.signature_cache.clear();
        self.groups.clear();
        self.sections.clear();
        self.section_config = tracematch::sections::SectionConfig::default();
        self.match_config = tracematch::MatchConfig::default();
        self.processed_activity_ids.clear();
        self.forget_evidence_cache_in_memory();
        self.time_streams.clear();
        self.set_groups_dirty(false);
        self.sections_dirty = false;
        self.clear_memory_caches();

        // The registries are in memory as well as on disk. Without this the
        // deleted athlete's grounds stay live for the debounce window, so the
        // next athlete's first detect adopts their ids, names and tombstones.
        self.identity = super::super::sections::SectionIdentity::default();
        self.identity_unrestored = false;
        self.route_identity = super::super::route_identity::RouteIdentity::default();
        // The stored generation went with `identity_state`, and a background
        // regroup compares against this one, so a stale count refuses it.
        self.group_generation = 0;

        // The tiles on disk draw the library that was just deleted. Marking
        // the set owes it a draw, but a dirty pass only fills tiles that are
        // missing, so the tiles themselves are removed by the wipe's thread
        // in `clear_all_background` once this lock is released.
        self.mark_heatmap_dirty();

        Ok(())
    }

    /// Rebuild the file without its free pages and reset the log.
    ///
    /// A DELETE moves a page to the freelist with its bytes intact, so after
    /// `clear` the previous athlete's library is still in the file for anyone
    /// with a copy of it. VACUUM writes the rebuilt database through the log,
    /// and the log keeps the frames holding the old pages until a checkpoint
    /// resets it, so the truncating checkpoint comes after the VACUUM, never
    /// before. Neither can run inside a transaction, and the checkpoint waits
    /// out a reader through the busy timeout and reports it rather than
    /// failing.
    pub fn scrub_freed_pages(&self) -> SqlResult<()> {
        self.db.execute_batch("VACUUM")?;
        let busy: i64 = self
            .db
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0))?;
        if busy != 0 {
            log::warn!(
                "veloqrs: [Engine] a reader held the log through the wipe's checkpoint; the next checkpoint resets it"
            );
        }
        Ok(())
    }

    /// Clear detected route/section data, keeping GPS tracks, activities and
    /// user-defined sections intact. Used when route matching is toggled off
    /// to free section memory without losing the underlying GPS data (needed
    /// for heatmap).
    pub fn clear_routes_and_sections(&mut self) -> SqlResult<()> {
        // One commit, so a kill mid-wipe cannot leave the exclusions held and
        // their rows still in place, or the rows gone and nothing held.
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        wipe_derived_catalogue(&tx)?;
        tx.commit()?;

        self.groups.clear();
        self.load_sections()?;
        self.invalidate_evidence_cache();
        self.set_groups_dirty(true);
        self.sections_dirty = true;
        self.clear_memory_caches();

        log::info!("[engine] Cleared routes and sections (GPS tracks preserved)");
        Ok(())
    }

    /// Empty what the engine can re-derive and keep what the athlete made.
    ///
    /// The catalogue side is the detection wipe's own predicate and the
    /// activity side is the retention delete's reference exclusion, so a
    /// hand-cut, trimmed or disabled section and the stream its geometry is
    /// cut from survive by construction. The ledger, pins, intents, names,
    /// identity registry and cutover archive are records and are not touched.
    /// So is an excluded match row, which is the athlete taking one attempt
    /// out of a route: `wipe_derived_catalogue` spares it. A lap taken out of
    /// an auto section goes with the section's rows and is held for the
    /// re-detect, which puts it back on the re-minted id, and so does a drawn
    /// section's replacement of one.
    /// Every spared section comes back memberless until the next detect
    /// re-matches it.
    /// An activity is deleted only when intervals.icu sends it again; a key
    /// minted here, a row read from a file and one holding a file original
    /// stay even when linked to an intervals.icu page, and `activities_kept`
    /// counts them.
    #[doc(hidden)]
    pub fn clear_derived(&mut self) -> SqlResult<DerivedClear> {
        self.clear_derived_for(true)
    }

    /// `clear_derived`, told whether a credential is held to send the
    /// activities again. With none, no activity is deleted: the stored copy is
    /// the only one until the athlete signs in.
    pub fn clear_derived_for(&mut self, refills: bool) -> SqlResult<DerivedClear> {
        self.identity_restore_if_owed();
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let sections_removed = wipe_derived_catalogue(&tx)?;
        // A version that stores its line reads without its ride, so the ride is
        // not kept for it. Store the lines of those that do not yet, where the
        // stream still gives them: one it cannot rebuild keeps its ride.
        if refills {
            let unstored: Vec<String> = tx
                .prepare(
                    "SELECT DISTINCT rep_activity_id FROM section_geometry
                     WHERE rep_activity_id IS NOT NULL AND length(blob) = 0",
                )?
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<SqlResult<_>>()?;
            for activity_id in &unstored {
                super::super::sections::history::store_geometry_cut_from_on(
                    &tx,
                    activity_id,
                    false,
                )?;
            }
        }
        // Only a row every part of which comes back is the engine's to delete:
        // a key minted here, or an imported file's row, may be linked to a
        // page that serves no track, and has no other copy.
        let doomed = format!(
            "FROM activities a WHERE {} AND {REFERENCE_ACTIVITY_EXCLUSION}",
            super::super::ride_sources::CLEAR_DROPPABLE_SQL,
        );
        // A row that fails to read is an unreadable dormant reference, and the
        // clear stops there rather than keep going with a partial list.
        let removed_ids: Vec<String> = if refills {
            tx.prepare(&format!("SELECT a.id {doomed}"))?
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<SqlResult<_>>()?
        } else {
            Vec::new()
        };
        let mut activities_removed = 0;
        for id in &removed_ids {
            activities_removed += tx.execute("DELETE FROM activities WHERE id = ?1", [id])?;
        }
        for id in &removed_ids {
            delete_activity_keyed_rows(&tx, id, KeepAthleteRows::Yes)?;
        }
        super::super::new_ground::invalidate(&tx, &mut self.new_ground)?;
        super::super::schema::recompute_all_heatmap(&tx)?;
        let activities_kept: u32 =
            tx.query_row("SELECT COUNT(*) FROM activities", [], |row| row.get(0))?;
        tx.execute("DELETE FROM processed_activities", [])?;
        super::super::sections::detection::delete_evidence_rows(&tx)?;
        super::super::attempts::release_held_leases_in(&tx, self.lease_generation()?)?;
        // Every section and many activities are about to be derived again, so
        // a copy made before the clear is read again rather than patched.
        super::super::link_feed::mint_epoch(&tx)?;
        // A removed activity stays a phantom member of a carried section
        // otherwise, and the next apply would re-insert its junction row
        // against a foreign key that no longer resolves. The purged registry
        // is written once, inside the transaction, and published after it.
        let mut identity = self.identity.clone();
        let mut sections = self.sections.clone();
        for id in &removed_ids {
            super::super::sections::purge_activity_from_tiers(&mut identity, &mut sections, id);
        }
        let blob = super::super::sections::identity_blob_for(&identity).ok_or_else(|| {
            rusqlite::Error::ToSqlConversionFailure("Cannot encode section identity".into())
        })?;
        tx.execute(
            "INSERT INTO identity_state (key, blob, updated_at)
             VALUES (?, ?, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
            params![super::super::sections::SECTION_IDENTITY_KEY, blob],
        )?;
        let cleared = serde_json::json!({
            "sections_removed": sections_removed,
            "activities_removed": activities_removed,
            "activities_kept": activities_kept,
        });
        super::super::library_events::record(
            &tx,
            super::super::library_events::LibraryEvent::Clear,
            Some(&cleared),
        )?;
        tx.commit()?;

        self.identity = identity;
        self.sections = sections;
        for id in &removed_ids {
            self.activity_metrics.remove(id);
        }
        self.processed_activity_ids.clear();
        self.forget_evidence_cache_in_memory();
        self.signature_cache.clear();
        self.time_streams.clear();
        self.groups.clear();
        // Everything that cannot fail runs before the reloads that can, so a
        // failed reload leaves the dirty markers set rather than memory short
        // of what the commit just wrote.
        self.set_groups_dirty(true);
        self.sections_dirty = true;
        self.clear_memory_caches();
        self.mark_heatmap_dirty();
        self.load_metadata()?;
        self.load_sections()?;
        // A section load settles the flag, and the catalogue it just read is
        // the one the wipe emptied, so the next detect still has to re-cut.
        self.sections_dirty = true;

        log::info!(
            "[engine] Cleared derived data: {} sections, {} activities removed, {} kept",
            sections_removed,
            activities_removed,
            activities_kept
        );
        Ok(DerivedClear {
            sections_removed: sections_removed as u32,
            activities_removed: activities_removed as u32,
            activities_kept,
        })
    }

    /// Force re-computation of route groups and sections.
    ///
    /// This should be called when historical activities are added (e.g., cache expansion)
    /// to improve route quality with the new data. The next call to `get_groups()` or
    /// `get_sections()` will trigger re-computation with the expanded dataset.
    ///
    /// # Example
    /// ```no_run
    /// # use veloqrs::persistence::PersistentEngine;
    /// # let mut engine: PersistentEngine = unsafe { std::mem::zeroed() };
    /// // User expanded cache from 90 days to 1 year
    /// engine.mark_for_recomputation();
    /// // Next access to groups/sections will re-compute with improved data
    /// let groups = engine.get_groups();
    /// ```
    pub fn mark_for_recomputation(&mut self) {
        if !self.groups_dirty && !self.sections_dirty {
            self.set_groups_dirty(true);
            self.owe_detect(crate::persistence::sections::changes::ChangeBatch::History);
            log::info!("veloqrs: [PersistentEngine] Marked for re-computation (cache expanded)");
        }
    }

    /// Drop the marker of every kept departure this census no longer finds
    /// gone, so one that leaves again is stamped again.
    pub(super) fn forget_returned_departures(&self, vanished: &[String]) {
        let prefix = super::super::settings_keys::CURVE_DEPARTED_PREFIX;
        let marked: SqlResult<Vec<String>> = self
            .db
            .prepare("SELECT key FROM settings WHERE substr(key, 1, length(?1)) = ?1")
            .and_then(|mut stmt| stmt.query_map(params![prefix], |row| row.get(0))?.collect());
        let marked = match marked {
            Ok(marked) => marked,
            Err(e) => {
                log::warn!("veloqrs: [census] kept departure read failed: {}", e);
                return;
            }
        };
        for key in marked {
            let id = &key[prefix.len()..];
            if vanished.iter().any(|gone| gone == id) {
                continue;
            }
            match self
                .db
                .execute("DELETE FROM settings WHERE key = ?1", params![key])
            {
                Ok(_) => {
                    if let Err(e) = super::history::note_returned(&self.db, id, "intervals") {
                        log::warn!("veloqrs: [census] return of {} not noted: {}", id, e);
                    }
                }
                Err(e) => log::warn!(
                    "veloqrs: [census] kept departure {} not forgotten: {}",
                    id,
                    e
                ),
            }
        }
    }

    /// Move every section line sliced from this activity onto another stored
    /// stream, then store the line of every geometry version cut from it, so
    /// the row can be deleted without leaving a reference into a stream that
    /// is gone. The census and the upload answer delete such an activity, so
    /// both come through here first; the athlete's own delete refuses one.
    ///
    /// Moving comes before the delete because `section_activities` cascades
    /// on the activity and the candidate list would go with it. `successor`
    /// is a stored copy of the same ride, tried after every member.
    ///
    /// False when some section has nothing to move onto, or a geometry version
    /// cut from it could not be stored: the row has to stay, and its versions
    /// are left naming the stream that still exists.
    pub(crate) fn release_section_references(
        &mut self,
        activity_id: &str,
        successor: Option<&str>,
    ) -> bool {
        let mut stranded = false;
        for section_id in self.sections_anchored_to(activity_id) {
            match self.reanchor_section_reference(&section_id, activity_id, successor) {
                Ok(Some(_)) => {}
                Ok(None) => stranded = true,
                Err(e) => {
                    log::warn!(
                        "veloqrs: [removal] re-anchor of {} off {} failed: {}",
                        section_id,
                        activity_id,
                        e
                    );
                    stranded = true;
                }
            }
        }
        if stranded {
            return false;
        }
        let outcome = crate::persistence::in_write_txn(&self.db, || {
            self.materialise_geometry_cut_from(activity_id)?;
            self.db.query_row(
                "SELECT COUNT(*) FROM section_geometry
                 WHERE rep_activity_id = ?1 AND length(blob) = 0
                   AND rep_start_index IS NOT NULL AND rep_end_index IS NOT NULL",
                params![activity_id],
                |row| row.get::<_, i64>(0),
            )
        });
        match outcome {
            Ok(0) => {}
            Ok(empty) => {
                log::warn!(
                    "veloqrs: [removal] {} geometry versions of {} cannot be rebuilt, row kept",
                    empty,
                    activity_id
                );
                return false;
            }
            Err(e) => {
                log::warn!(
                    "veloqrs: [removal] geometry versions of {} not materialised, row kept: {}",
                    activity_id,
                    e
                );
                return false;
            }
        }
        true
    }
}
