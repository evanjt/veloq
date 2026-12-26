//! The repairs an open makes to the stored section and route catalogue: the
//! store path marks, the write bounds, the shown names, the list counts,
//! content ids and the intents ledger.

use super::*;

impl PersistentEngine {
    /// The marks and indexes that keep storing one activity from reading the
    /// whole library: the lap backfill's owed mark on every lap written and
    /// every time stream, series or kept mean stored, a rank measure leaving
    /// with its section, and indexes holding only the
    /// excluded passes, the superseded sections, the routes whose
    /// representative the athlete chose and the match rows never measured,
    /// which four probes on the store path ask for.
    ///
    /// Made on every open, like the ranking triggers, because a rebuild of a
    /// table drops the triggers and indexes on it. A mark is inserted when it is not there rather than with
    /// `OR IGNORE`, whose policy the statement firing the trigger overrides.
    pub(super) fn ensure_store_path_marks(conn: &Connection) -> SqlResult<()> {
        conn.execute_batch(
            "CREATE TRIGGER IF NOT EXISTS lap_backfill_owed_lap_ai AFTER INSERT ON section_activities
             WHEN NEW.end_index > NEW.start_index
               AND (NEW.lap_time IS NULL OR NEW.avg_hr IS NULL OR NEW.avg_power IS NULL)
             BEGIN
                 INSERT INTO lap_backfill_owed (activity_id) SELECT NEW.activity_id
                 WHERE NOT EXISTS (SELECT 1 FROM lap_backfill_owed WHERE activity_id = NEW.activity_id);
             END;

             CREATE TRIGGER IF NOT EXISTS lap_backfill_owed_lap_au
             AFTER UPDATE OF activity_id, start_index, end_index, lap_time, avg_hr, avg_power,
                 time_empty, hr_empty, power_empty ON section_activities
             WHEN NEW.end_index > NEW.start_index
               AND (NEW.lap_time IS NULL OR NEW.avg_hr IS NULL OR NEW.avg_power IS NULL)
             BEGIN
                 INSERT INTO lap_backfill_owed (activity_id) SELECT NEW.activity_id
                 WHERE NOT EXISTS (SELECT 1 FROM lap_backfill_owed WHERE activity_id = NEW.activity_id);
             END;

             CREATE TRIGGER IF NOT EXISTS lap_backfill_owed_times_ai AFTER INSERT ON time_streams
             BEGIN
                 INSERT INTO lap_backfill_owed (activity_id) SELECT NEW.activity_id
                 WHERE NOT EXISTS (SELECT 1 FROM lap_backfill_owed WHERE activity_id = NEW.activity_id);
             END;

             CREATE TRIGGER IF NOT EXISTS lap_backfill_owed_times_au AFTER UPDATE ON time_streams
             BEGIN
                 INSERT INTO lap_backfill_owed (activity_id) SELECT NEW.activity_id
                 WHERE NOT EXISTS (SELECT 1 FROM lap_backfill_owed WHERE activity_id = NEW.activity_id);
             END;

             CREATE TRIGGER IF NOT EXISTS lap_backfill_owed_series_ai AFTER INSERT ON activity_streams
             WHEN NEW.kind IN ('heartrate', 'watts')
             BEGIN
                 INSERT INTO lap_backfill_owed (activity_id) SELECT NEW.activity_id
                 WHERE NOT EXISTS (SELECT 1 FROM lap_backfill_owed WHERE activity_id = NEW.activity_id);
             END;

             CREATE TRIGGER IF NOT EXISTS lap_backfill_owed_series_au AFTER UPDATE ON activity_streams
             WHEN NEW.kind IN ('heartrate', 'watts')
             BEGIN
                 INSERT INTO lap_backfill_owed (activity_id) SELECT NEW.activity_id
                 WHERE NOT EXISTS (SELECT 1 FROM lap_backfill_owed WHERE activity_id = NEW.activity_id);
             END;

             CREATE TRIGGER IF NOT EXISTS lap_backfill_owed_kept_ai AFTER INSERT ON kept_lap_means
             BEGIN
                 INSERT INTO lap_backfill_owed (activity_id) SELECT NEW.activity_id
                 WHERE NOT EXISTS (SELECT 1 FROM lap_backfill_owed WHERE activity_id = NEW.activity_id);
             END;

             CREATE TRIGGER IF NOT EXISTS lap_backfill_owed_kept_au AFTER UPDATE ON kept_lap_means
             BEGIN
                 INSERT INTO lap_backfill_owed (activity_id) SELECT NEW.activity_id
                 WHERE NOT EXISTS (SELECT 1 FROM lap_backfill_owed WHERE activity_id = NEW.activity_id);
             END;

             CREATE TRIGGER IF NOT EXISTS section_rank_measures_sections_ad
             AFTER DELETE ON sections BEGIN
                 DELETE FROM section_rank_measures WHERE section_id = OLD.id;
             END;

             CREATE INDEX IF NOT EXISTS idx_section_activities_excluded
                 ON section_activities (section_id) WHERE excluded = 1;

             CREATE INDEX IF NOT EXISTS idx_sections_superseded_only
                 ON sections (superseded_by) WHERE superseded_by IS NOT NULL;

             CREATE INDEX IF NOT EXISTS idx_route_groups_chosen
                 ON route_groups (id, representative_id) WHERE representative_chosen = 1;

             CREATE INDEX IF NOT EXISTS idx_activity_matches_unmeasured
                 ON activity_matches (route_id) WHERE match_percentage = 0;",
        )
    }

    /// The indexes and the stamp that keep a detection apply from reading
    /// every section and every pass: an index holding only the sections a
    /// detection owns, which the apply's wipe and its reads before it ask for,
    /// an index holding only the passes with no coverage yet, which the
    /// coverage backfill after it asks for, and a stamp every write to a
    /// section the athlete owns sets afresh, so the lines of those sections
    /// are read again only after one of them changed.
    ///
    /// The derived index leads with the columns the predicate tests for
    /// equality, so it is chosen over the index on `disabled` alone. Made on
    /// every open, for the same reason as the marks above, and the stamp is
    /// set there when a library has none, so a library whose sections were
    /// written before the triggers has one to hold its lines under. A trigger
    /// updates that row rather than inserting it, so no conflict policy of the
    /// statement firing it applies. The stamp is a random value rather than a
    /// count, so a write a rollback undoes cannot leave a later write under the
    /// stamp a reader saw.
    pub(super) fn ensure_catalogue_write_bounds(conn: &Connection) -> SqlResult<()> {
        use sections::DURABLE_SECTIONS_STAMP_KEY as STAMP;
        let derived = sections::DERIVED_SECTION_PREDICATE;
        let owned = |row: &str| {
            format!(
                "({row}.section_type = 'custom' OR {row}.is_user_defined = 1
                  OR {row}.original_polyline_blob IS NOT NULL
                  OR {row}.original_polyline_json IS NOT NULL)"
            )
        };
        let (old, new) = (owned("OLD"), owned("NEW"));
        let stamp =
            format!("UPDATE schema_info SET value = hex(randomblob(8)) WHERE key = '{STAMP}';");
        conn.execute_batch(&format!(
            "CREATE INDEX IF NOT EXISTS idx_sections_derived
                 ON sections (section_type, is_user_defined, disabled) WHERE {derived};

             CREATE INDEX IF NOT EXISTS idx_section_activities_unmeasured
                 ON section_activities (section_id)
                 WHERE coverage IS NULL AND coverage_empty = 0 AND excluded = 0;

             CREATE TRIGGER IF NOT EXISTS durable_sections_stamp_ai
             AFTER INSERT ON sections WHEN {new}
             BEGIN {stamp} END;

             CREATE TRIGGER IF NOT EXISTS durable_sections_stamp_au
             AFTER UPDATE OF id, section_type, is_user_defined, disabled,
                 original_polyline_blob, original_polyline_json, polyline_blob, polyline_json,
                 representative_activity_id, rep_start_index, rep_end_index, rep_reversed,
                 bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng
             ON sections WHEN {old} OR {new}
             BEGIN {stamp} END;

             CREATE TRIGGER IF NOT EXISTS durable_sections_stamp_ad
             AFTER DELETE ON sections WHEN {old}
             BEGIN {stamp} END;

             INSERT OR IGNORE INTO schema_info (key, value)
             VALUES ('{STAMP}', hex(randomblob(8)));"
        ))
    }

    /// The stamp every write that can move the name a section's badges carry
    /// sets afresh: a row name or its disabled flag, a number of a section
    /// holding badges, a corridor name, the deletion of a section holding
    /// badges, and, while a corridor is named, a line or a section that could
    /// take or lose that name. The owed-badge pass compares the badges' names
    /// only once the stamp has moved since it last did.
    ///
    /// The catalogue write takes and writes again the sections that changed,
    /// whose badges are owed by their passes, so its own inserts and deletes
    /// leave the stamp alone under the bulk key it holds, and it moves the
    /// stamp itself when it moves a corridor name. Made on every open, as the
    /// rank triggers are, because the rebuilds of `sections` drop them.
    pub(super) fn ensure_shown_names_stamp(conn: &Connection) -> SqlResult<()> {
        use crate::persistence::indicators::SHOWN_NAMES_STAMP_KEY as STAMP;
        let stamp =
            format!("UPDATE schema_info SET value = hex(randomblob(8)) WHERE key = '{STAMP}';");
        let named = "EXISTS (SELECT 1 FROM section_intents WHERE kind = 'named')";
        let unbulked = "NOT EXISTS (SELECT 1 FROM schema_info WHERE key = 'section_summary_bulk')";
        let badged =
            |id: &str| format!("EXISTS (SELECT 1 FROM activity_indicators WHERE target_id = {id})");
        let (old_badged, new_badged) = (badged("OLD.section_id"), badged("NEW.section_id"));
        let deleted_badged = badged("OLD.id");
        conn.execute_batch(&format!(
            "CREATE TRIGGER IF NOT EXISTS shown_names_stamp_sections_au
             AFTER UPDATE OF name, disabled, polyline_blob ON sections
             WHEN OLD.name IS NOT NEW.name OR OLD.disabled IS NOT NEW.disabled
                  OR (OLD.polyline_blob IS NOT NEW.polyline_blob AND {named})
             BEGIN {stamp} END;

             CREATE TRIGGER IF NOT EXISTS shown_names_stamp_sections_ai
             AFTER INSERT ON sections WHEN {unbulked} AND {named}
             BEGIN {stamp} END;

             CREATE TRIGGER IF NOT EXISTS shown_names_stamp_sections_ad
             AFTER DELETE ON sections WHEN {unbulked} AND ({deleted_badged} OR {named})
             BEGIN {stamp} END;

             CREATE TRIGGER IF NOT EXISTS shown_names_stamp_numbers_ai
             AFTER INSERT ON section_numbers WHEN {new_badged}
             BEGIN {stamp} END;

             CREATE TRIGGER IF NOT EXISTS shown_names_stamp_numbers_au
             AFTER UPDATE ON section_numbers WHEN {old_badged} OR {new_badged}
             BEGIN {stamp} END;

             CREATE TRIGGER IF NOT EXISTS shown_names_stamp_numbers_ad
             AFTER DELETE ON section_numbers WHEN {old_badged}
             BEGIN {stamp} END;

             CREATE TRIGGER IF NOT EXISTS shown_names_stamp_intents_ai
             AFTER INSERT ON section_intents WHEN NEW.kind = 'named'
             BEGIN {stamp} END;

             CREATE TRIGGER IF NOT EXISTS shown_names_stamp_intents_au
             AFTER UPDATE ON section_intents WHEN OLD.kind = 'named' OR NEW.kind = 'named'
             BEGIN {stamp} END;

             CREATE TRIGGER IF NOT EXISTS shown_names_stamp_intents_ad
             AFTER DELETE ON section_intents WHEN OLD.kind = 'named'
             BEGIN {stamp} END;

             INSERT OR IGNORE INTO schema_info (key, value)
             VALUES ('{STAMP}', hex(randomblob(8)));"
        ))
    }

    /// The routes screen's stored counts and their triggers, the indexes its
    /// lists page through, the index its length range is read from the ends
    /// of, and the index that lists the sections with no name of their own.
    ///
    /// Made on every open, like the ranking triggers, because a rebuild of
    /// `sections` drops the triggers and the indexes and copies its rows
    /// without firing them. The counts are reseeded here for the same reason.
    /// A writer that replaces a row would skip the delete trigger, so sections
    /// and groups are written by insert, upsert or update only.
    ///
    /// Each order index leads with the removed flag, because a removed section
    /// follows every shown one, and ends with the id, which breaks ties. A
    /// group's ties are broken by its id too, the order routes are minted in,
    /// so a list reads the same however its groups came to be written. The
    /// count index that broke them by rowid is dropped.
    pub(super) fn ensure_route_list_counts(conn: &Connection) -> SqlResult<()> {
        use sections::queries::pooled::{SECTION_REMOVED, SECTION_USER_DEFINED};
        conn.execute_batch(&format!(
            r#"CREATE INDEX IF NOT EXISTS idx_sections_unnamed ON sections(id) WHERE name IS NULL;

CREATE INDEX IF NOT EXISTS idx_sections_list_visits
    ON sections({SECTION_REMOVED}, visit_count DESC, id);
CREATE INDEX IF NOT EXISTS idx_sections_list_distance
    ON sections({SECTION_REMOVED}, distance_meters DESC, id);
CREATE INDEX IF NOT EXISTS idx_sections_list_signature
    ON sections({SECTION_REMOVED}, COALESCE(rank_score, -1.0) DESC, id);
CREATE INDEX IF NOT EXISTS idx_sections_live_distance
    ON sections(distance_meters) WHERE COALESCE(disabled, 0) = 0 AND superseded_by IS NULL;
DROP INDEX IF EXISTS idx_route_groups_activity_count;
CREATE INDEX IF NOT EXISTS idx_route_groups_list_count
    ON route_groups(activity_count DESC, id);

CREATE TRIGGER IF NOT EXISTS section_list_counts_ai AFTER INSERT ON sections BEGIN
    INSERT INTO section_list_counts (section_type, user_defined, removed, n)
    VALUES (NEW.section_type, COALESCE(NEW.is_user_defined, 0) != 0,
            NEW.disabled != 0 OR NEW.superseded_by IS NOT NULL, 1)
    ON CONFLICT(section_type, user_defined, removed) DO UPDATE SET n = n + 1;
END;

CREATE TRIGGER IF NOT EXISTS section_list_counts_ad AFTER DELETE ON sections BEGIN
    INSERT INTO section_list_counts (section_type, user_defined, removed, n)
    VALUES (OLD.section_type, COALESCE(OLD.is_user_defined, 0) != 0,
            OLD.disabled != 0 OR OLD.superseded_by IS NOT NULL, -1)
    ON CONFLICT(section_type, user_defined, removed) DO UPDATE SET n = n - 1;
END;

CREATE TRIGGER IF NOT EXISTS section_list_counts_au
AFTER UPDATE OF section_type, is_user_defined, disabled, superseded_by ON sections BEGIN
    INSERT INTO section_list_counts (section_type, user_defined, removed, n)
    VALUES (OLD.section_type, COALESCE(OLD.is_user_defined, 0) != 0,
            OLD.disabled != 0 OR OLD.superseded_by IS NOT NULL, -1)
    ON CONFLICT(section_type, user_defined, removed) DO UPDATE SET n = n - 1;
    INSERT INTO section_list_counts (section_type, user_defined, removed, n)
    VALUES (NEW.section_type, COALESCE(NEW.is_user_defined, 0) != 0,
            NEW.disabled != 0 OR NEW.superseded_by IS NOT NULL, 1)
    ON CONFLICT(section_type, user_defined, removed) DO UPDATE SET n = n + 1;
END;

CREATE TRIGGER IF NOT EXISTS route_group_sizes_ai
AFTER INSERT ON route_groups WHEN NEW.activity_count IS NOT NULL BEGIN
    INSERT INTO route_group_sizes (activity_count, n) VALUES (NEW.activity_count, 1)
    ON CONFLICT(activity_count) DO UPDATE SET n = n + 1;
END;

CREATE TRIGGER IF NOT EXISTS route_group_sizes_ad
AFTER DELETE ON route_groups WHEN OLD.activity_count IS NOT NULL BEGIN
    INSERT INTO route_group_sizes (activity_count, n) VALUES (OLD.activity_count, -1)
    ON CONFLICT(activity_count) DO UPDATE SET n = n - 1;
END;

CREATE TRIGGER IF NOT EXISTS route_group_sizes_au_old
AFTER UPDATE OF activity_count ON route_groups WHEN OLD.activity_count IS NOT NULL BEGIN
    INSERT INTO route_group_sizes (activity_count, n) VALUES (OLD.activity_count, -1)
    ON CONFLICT(activity_count) DO UPDATE SET n = n - 1;
END;

CREATE TRIGGER IF NOT EXISTS route_group_sizes_au_new
AFTER UPDATE OF activity_count ON route_groups WHEN NEW.activity_count IS NOT NULL BEGIN
    INSERT INTO route_group_sizes (activity_count, n) VALUES (NEW.activity_count, 1)
    ON CONFLICT(activity_count) DO UPDATE SET n = n + 1;
END;

DELETE FROM section_list_counts;
INSERT INTO section_list_counts (section_type, user_defined, removed, n)
SELECT section_type, {SECTION_USER_DEFINED}, {SECTION_REMOVED}, COUNT(*)
FROM sections GROUP BY 1, 2, 3;

DELETE FROM route_group_sizes;
INSERT INTO route_group_sizes (activity_count, n)
SELECT activity_count, COUNT(*) FROM route_groups
WHERE activity_count IS NOT NULL GROUP BY activity_count;"#
        ))
    }

    /// Re-mint every clock-minted section id as a content id and re-key
    /// every table that holds it, once, in one transaction. Ids used to be
    /// `s_<millis>__<seq>`: unique, but two devices cutting the same ground
    /// could never agree. A content id is the global cell of the section's
    /// heart, so they can. Foreign keys are deferred to the
    /// commit, so parents and children move in any order.
    pub(super) fn ensure_content_ids(conn: &Connection) -> SqlResult<()> {
        const MARKER: &str = "content_ids_v1";
        let done: Option<String> = schema_info::get(conn, MARKER).ok().flatten();
        if done.is_some() {
            return Ok(());
        }
        let has_columns = conn
            .prepare("SELECT polyline_blob, polyline_json FROM sections LIMIT 0")
            .is_ok();
        if !has_columns {
            return Ok(());
        }
        // The triple arrived later than the blob. A database old enough to
        // reach here without it has nothing to rebuild from, so the read is
        // the blob alone on that path and the resolver's on every other.
        let has_reference = conn
            .prepare("SELECT rep_start_index FROM sections LIMIT 0")
            .is_ok();

        // Every clock-minted auto id with the line to anchor it, oldest
        // first so a shared cell resolves in first-seen order.
        type ClockMinted = (
            String,
            Option<Vec<u8>>,
            Option<String>,
            Option<String>,
            Option<u32>,
            Option<u32>,
        );
        let mut stmt = conn.prepare(if has_reference {
            "SELECT id, polyline_blob, polyline_json,
                    representative_activity_id, rep_start_index, rep_end_index
             FROM sections
             WHERE id GLOB 's_[0-9]*__[0-9]*'
             ORDER BY created_at, id"
        } else {
            "SELECT id, polyline_blob, polyline_json,
                    NULL, NULL, NULL
             FROM sections
             WHERE id GLOB 's_[0-9]*__[0-9]*'
             ORDER BY created_at, id"
        })?;
        let rows: Vec<ClockMinted> = stmt
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                ))
            })?
            .filter_map(|r| r.ok())
            .collect();
        drop(stmt);

        let mut taken: std::collections::BTreeSet<String> = conn
            .prepare("SELECT id FROM sections")?
            .query_map([], |row| row.get::<_, String>(0))?
            .filter_map(|r| r.ok())
            .collect();
        let mut renames: Vec<(String, String)> = Vec::new();
        for (old, blob, json, rep_id, start, end) in rows {
            // The blob is a cache, and the new id is a function of the line.
            // A cleared cache would leave the row on its clock-minted id for
            // ever, which is the one id two devices can never agree on.
            // Read forwards: the id comes from the line's heart, which a
            // direction does not move, and the rows predate the flag.
            let reference = sections::geometry::reference(rep_id.as_deref(), start, end, false);
            let Ok(polyline) =
                sections::geometry::line(conn, blob.as_deref(), json.as_deref(), reference)
            else {
                continue;
            };
            let Some(new) = sections::content_id_for(&polyline, &taken) else {
                continue;
            };
            taken.remove(&old);
            taken.insert(new.clone());
            renames.push((old, new));
        }

        let tx = crate::persistence::WriteTxn::begin(conn)?;
        tx.execute("PRAGMA defer_foreign_keys = ON", [])?;
        for (old, new) in &renames {
            for sql in [
                "UPDATE sections SET id = ?2 WHERE id = ?1",
                "UPDATE sections SET superseded_by = ?2 WHERE superseded_by = ?1",
                "UPDATE section_activities SET section_id = ?2 WHERE section_id = ?1",
                "UPDATE section_history SET section_id = ?2 WHERE section_id = ?1",
                "UPDATE section_geometry SET section_id = ?2 WHERE section_id = ?1",
                "UPDATE section_pins SET section_id = ?2 WHERE section_id = ?1",
                "UPDATE section_intents SET id = ?2 WHERE id = ?1",
                "UPDATE activity_indicators SET target_id = ?2
                 WHERE target_id = ?1 AND indicator_type IN ('section_pr', 'section_trend')",
            ] {
                tx.execute(sql, params![old, new])?;
            }
        }
        // The registry blob names the old ids; it reseeds from the rows.
        tx.execute(
            "DELETE FROM identity_state WHERE key = ?",
            params![sections::SECTION_IDENTITY_KEY],
        )?;
        schema_info::set(&tx, MARKER, "1")?;
        tx.commit()?;
        if !renames.is_empty() {
            log::info!(
                "veloqrs: [Schema] Re-keyed {} sections to content ids",
                renames.len()
            );
        }
        Ok(())
    }

    /// Backfill legacy auto-section names once. Migration 017 creates the
    /// named intent columns and 032 widens its key to `(id, kind)`.
    pub(super) fn ensure_section_intents_named_shape(conn: &Connection) -> SqlResult<()> {
        let backfill_done: Option<String> =
            schema_info::get(conn, "named_backfill_done").ok().flatten();
        if backfill_done.is_none() {
            Self::backfill_named_intents(conn)?;
            schema_info::set(conn, "named_backfill_done", "1")?;
        }
        Self::backfill_legacy_suppression_intents(conn)
    }

    /// Give every row hidden or replaced before suppression intents existed a
    /// disabled intent, once. Older builds recorded both only on the row, and
    /// the cutover's cold detect reads suppression from intents alone, so a
    /// hidden section's ground would come back under a new id.
    fn backfill_legacy_suppression_intents(conn: &Connection) -> SqlResult<()> {
        const MARKER: &str = "legacy_suppression_backfill_done";
        if schema_info::get(conn, MARKER)?.is_some() {
            return Ok(());
        }
        let has_reference = conn
            .prepare("SELECT rep_start_index, rep_end_index FROM sections LIMIT 0")
            .is_ok();
        let query = if has_reference {
            "SELECT id, polyline_json, polyline_blob,
                    representative_activity_id, rep_start_index, rep_end_index
             FROM sections WHERE disabled = 1 OR superseded_by IS NOT NULL"
        } else {
            "SELECT id, polyline_json, polyline_blob, NULL, NULL, NULL
             FROM sections WHERE disabled = 1 OR superseded_by IS NOT NULL"
        };
        type SuppressedRow = (
            String,
            Option<String>,
            Option<Vec<u8>>,
            Option<String>,
            Option<u32>,
            Option<u32>,
        );
        let rows: Vec<SuppressedRow> = conn
            .prepare(query)?
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                ))
            })?
            .flatten()
            .collect();
        let tx = crate::persistence::WriteTxn::begin(conn)?;
        let mut promoted = 0usize;
        for (id, polyline_json, blob, rep_id, start, end) in rows {
            // Read forwards: a footprint is the same ground whichever way the
            // line runs, and the rows predate the flag.
            let reference =
                super::super::sections::geometry::reference(rep_id.as_deref(), start, end, false);
            let Ok(polyline) = super::super::sections::geometry::line(
                conn,
                blob.as_deref(),
                polyline_json.as_deref(),
                reference,
            ) else {
                continue;
            };
            if polyline.is_empty() {
                continue;
            }
            promoted += tx.execute(
                "INSERT OR IGNORE INTO section_intents (id, kind, polyline_blob, created_at)
                 VALUES (?, 'disabled', ?, datetime('now'))",
                params![id, codec::serialize_track_points(&polyline)],
            )?;
        }
        tx.execute(
            "INSERT INTO schema_info (key, value) VALUES (?, '1')",
            params![MARKER],
        )?;
        tx.commit()?;
        if promoted > 0 {
            log::info!(
                "veloqrs: [Schema] Promoted {promoted} legacy hidden sections to disabled intents"
            );
        }
        Ok(())
    }

    pub(super) fn repair_orphan_supersession(conn: &Connection) -> SqlResult<()> {
        const MARKER: &str = "orphan_superseded_repair_done";
        if schema_info::get(conn, MARKER)?.is_some() {
            return Ok(());
        }
        let tx = crate::persistence::WriteTxn::begin(conn)?;
        tx.execute(
            "UPDATE sections SET superseded_by = NULL
             WHERE superseded_by IS NOT NULL
               AND NOT EXISTS (
                   SELECT 1 FROM sections owner WHERE owner.id = sections.superseded_by
               )",
            [],
        )?;
        tx.execute(
            "INSERT INTO schema_info (key, value) VALUES (?, '1')",
            params![MARKER],
        )?;
        tx.commit()
    }

    /// Promote legacy user names on auto rows into named intents. Before named
    /// corridors, `set_section_name` wrote plain row names that die with the
    /// row on the next re-cut; any auto-row name that is not a section
    /// handle ("<word> N", legacy "<sport> <word> N", in any shipped
    /// language) is user data and becomes a durable intent seeded with the
    /// row's footprint.
    fn backfill_named_intents(conn: &Connection) -> SqlResult<()> {
        Self::promote_legacy_named_rows(conn, conn, true)?;
        Ok(())
    }

    pub(crate) fn promote_legacy_named_rows(
        source: &Connection,
        destination: &Connection,
        clear_source_names: bool,
    ) -> SqlResult<usize> {
        use super::super::sections::is_section_handle;

        let has_reference = source
            .prepare("SELECT rep_start_index, rep_end_index FROM sections LIMIT 0")
            .is_ok();
        let query = if has_reference {
            "SELECT id, name, polyline_json, sport_type, polyline_blob,
                    representative_activity_id, rep_start_index, rep_end_index
             FROM sections WHERE section_type = 'auto' AND is_user_defined = 0
               AND name IS NOT NULL"
        } else {
            "SELECT id, name, polyline_json, sport_type, polyline_blob,
                    NULL, NULL, NULL
             FROM sections WHERE section_type = 'auto' AND is_user_defined = 0
               AND name IS NOT NULL"
        };
        let mut stmt = source.prepare(query)?;
        type NamedRow = (
            String,
            String,
            Option<String>,
            String,
            Option<Vec<u8>>,
            Option<String>,
            Option<u32>,
            Option<u32>,
        );
        let rows: Vec<NamedRow> = stmt
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                    row.get(7)?,
                ))
            })?
            .flatten()
            .collect();
        let mut promoted = 0usize;
        for (section_id, name, polyline_json, sport_type, polyline_blob, rep_id, start, end) in rows
        {
            if is_section_handle(&name) {
                continue;
            }
            // Read forwards: a footprint is the same ground whichever way the
            // line runs, and the rows predate the flag.
            let reference =
                super::super::sections::geometry::reference(rep_id.as_deref(), start, end, false);
            // A line that reads as empty would give the intent no footprint,
            // and one without a footprint never resolves, so the row keeps
            // its name instead.
            let Ok(polyline) = super::super::sections::geometry::line(
                source,
                polyline_blob.as_deref(),
                polyline_json.as_deref(),
                reference,
            ) else {
                continue;
            };
            if polyline.is_empty() {
                continue;
            }
            destination.execute(
                "INSERT OR IGNORE INTO section_intents (id, kind, polyline_blob, created_at, name, sport_type)
                 VALUES (?, 'named', ?, datetime('now'), ?, ?)",
                params![
                    format!("ni_bf_{section_id}"),
                    codec::serialize_track_points(&polyline),
                    name,
                    sport_type
                ],
            )?;
            // The intent is the name's home now; a surviving row copy would
            // resurface after an unname and make the name unremovable.
            if clear_source_names {
                source.execute(
                    "UPDATE sections SET name = NULL WHERE id = ?",
                    params![section_id],
                )?;
            }
            promoted += 1;
        }
        if promoted > 0 {
            log::info!(
                "veloqrs: [Schema] Promoted {promoted} legacy section names to named intents"
            );
        }
        Ok(promoted)
    }
}
