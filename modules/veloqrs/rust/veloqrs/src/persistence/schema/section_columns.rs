//! The section columns an open denormalises and keeps current: the custom
//! reference, the geometry baseline, the visit counts, the summaries and the
//! ranking triggers.

use super::*;

impl PersistentEngine {
    /// Move a hand-cut section's source range across to the reference triple.
    ///
    /// `create_section` wrote `source_activity_id`, `start_index` and
    /// `end_index` and left the triple the resolver reads empty, so every
    /// section the athlete cut from a ride reads as having no provenance and
    /// cannot re-slice the stream it came from. The source range is inclusive
    /// and the triple is half-open, hence the `+ 1`. Scoped to rows that carry
    /// a source range that spans more than one point and no triple, which no
    /// other writer produces, and rerunnable because the same predicate stops
    /// matching once it has run.
    pub(super) fn backfill_custom_section_reference(conn: &Connection) -> SqlResult<()> {
        let repaired = conn.execute(
            "UPDATE sections
                SET rep_start_index = start_index,
                    rep_end_index = end_index + 1,
                    geometry_source = 'exact'
              WHERE source_activity_id IS NOT NULL
                AND source_activity_id <> ''
                AND start_index IS NOT NULL
                AND end_index > start_index
                AND rep_start_index IS NULL",
            [],
        )?;
        if repaired > 0 {
            log::info!(
                "veloqrs: [Migration] Gave {repaired} hand-cut sections their reference triple"
            );
        }
        Ok(())
    }

    /// Give every pre-ledger section a birth geometry version and one backdated
    /// event, so the first change to it has a prior to sit beside. One-shot and
    /// non-fatal: this runs on the open that quarantines a database it cannot
    /// migrate, and a missing baseline is a thinner history, not a broken one.
    pub(super) fn ensure_section_geometry_baseline(conn: &Connection, schema_from: i32) {
        match sections::history::seed_baseline_geometry_on(conn, schema_from) {
            Ok((0, 0)) => {}
            // A skipped section has an undecodable or empty line, which no
            // later open can improve on, so the marker still lands and the
            // count is the only record that it was passed over.
            Ok((seeded, skipped)) => log::info!(
                "veloqrs: [Migration] Seeded baseline geometry for {seeded} sections, skipped {skipped}"
            ),
            Err(e) => log::warn!("veloqrs: [Migration] Baseline geometry seeding failed: {e}"),
        }
    }

    /// Add the visit_count column, backfill it once, and create the
    /// recompute triggers. Idempotent and self-healing: the column is added only
    /// when absent (SQLite has no ADD COLUMN IF NOT EXISTS), the backfill runs only
    /// on that first add (a fresh column is all-zero), and the triggers use
    /// CREATE ... IF NOT EXISTS, except the insert trigger, which is recreated
    /// once when it predates the bulk guard. get_section_summaries then reads visit_count
    /// straight off the row instead of a per-open GROUP BY over the junction; the
    /// triggers keep it correct on every section_activities write,
    /// including the merge paths that reassign rows with UPDATE ... SET
    /// section_id (both sides recompute) and foreign-key cascade deletes
    /// (recursive_triggers only gates trigger re-entry, not user triggers
    /// under FK actions; probed live). remove_activity still recomputes the
    /// affected sections as a redundant backstop.
    pub(super) fn ensure_visit_count_denormalisation(conn: &Connection) -> SqlResult<()> {
        let has_column = conn
            .prepare("SELECT visit_count FROM sections LIMIT 0")
            .is_ok();
        // A database opened by a build whose trigger set missed row moves can
        // hold counts a merge left behind, so repair alongside the first add.
        let has_move_trigger: bool = conn
            .query_row(
                "SELECT COUNT(*) > 0 FROM sqlite_master
                 WHERE type = 'trigger' AND name = 'section_activities_visit_count_amove'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(false);
        if !has_column {
            conn.execute(
                "ALTER TABLE sections ADD COLUMN visit_count INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        // Triggers that predate the complete-traversal rule count every row,
        // fragments included, so they are replaced and the counts redone.
        let counts_fragments =
            !trigger_sql_contains(conn, "section_activities_visit_count_ai", "'partial'")
                || !trigger_sql_contains(
                    conn,
                    "section_activities_visit_count_section_au",
                    "'partial'",
                );
        if counts_fragments {
            conn.execute_batch(
                "DROP TRIGGER IF EXISTS section_activities_visit_count_ai;
                 DROP TRIGGER IF EXISTS section_activities_visit_count_ad;
                 DROP TRIGGER IF EXISTS section_activities_visit_count_au;
                 DROP TRIGGER IF EXISTS section_activities_visit_count_amove;",
            )?;
        }
        if !has_column || !has_move_trigger || counts_fragments {
            recount_section_summaries_visits(conn)?;
        }
        for name in [
            "section_activities_visit_count_ai",
            "section_activities_visit_count_au",
        ] {
            if !trigger_has_guard(conn, name) {
                conn.execute_batch(&format!("DROP TRIGGER IF EXISTS {name}"))?;
            }
        }
        let new_count = visit_count_sql("NEW.section_id");
        let old_count = visit_count_sql("OLD.section_id");
        conn.execute_batch(&format!(
            "CREATE TRIGGER IF NOT EXISTS section_activities_visit_count_ai
             AFTER INSERT ON section_activities {SUMMARY_TRIGGER_GUARD} BEGIN
                 UPDATE sections SET visit_count = ({new_count}) WHERE id = NEW.section_id;
             END;
             CREATE TRIGGER IF NOT EXISTS section_activities_visit_count_ad
             AFTER DELETE ON section_activities BEGIN
                 UPDATE sections SET visit_count = ({old_count}) WHERE id = OLD.section_id;
             END;
             CREATE TRIGGER IF NOT EXISTS section_activities_visit_count_au
             AFTER UPDATE OF excluded, direction, coverage, distance_meters ON section_activities
             {SUMMARY_TRIGGER_GUARD} BEGIN
                 UPDATE sections SET visit_count = ({new_count}) WHERE id = NEW.section_id;
             END;
             CREATE TRIGGER IF NOT EXISTS section_activities_visit_count_amove
             AFTER UPDATE OF section_id ON section_activities BEGIN
                 UPDATE sections SET visit_count = ({new_count}) WHERE id = NEW.section_id;
                 UPDATE sections SET visit_count = ({old_count}) WHERE id = OLD.section_id;
             END;
             CREATE TRIGGER IF NOT EXISTS section_activities_coverage_empty_indices_au
             AFTER UPDATE OF start_index, end_index ON section_activities
             WHEN NEW.coverage_empty = 1 BEGIN
                 UPDATE section_activities SET coverage_empty = 0
                 WHERE rowid = NEW.rowid;
             END;
             CREATE TRIGGER IF NOT EXISTS section_activities_coverage_empty_track_ai
             AFTER INSERT ON gps_tracks BEGIN
                 UPDATE section_activities SET coverage_empty = 0
                 WHERE activity_id = NEW.activity_id AND coverage_empty = 1;
             END;
             CREATE TRIGGER IF NOT EXISTS section_activities_coverage_empty_track_au
             AFTER UPDATE OF track_data ON gps_tracks BEGIN
                 UPDATE section_activities SET coverage_empty = 0
                 WHERE activity_id = NEW.activity_id AND coverage_empty = 1;
             END;
             CREATE TRIGGER IF NOT EXISTS section_activities_visit_count_section_au
             AFTER UPDATE OF distance_meters ON sections BEGIN
                 UPDATE sections SET visit_count = ({section_count}) WHERE id = NEW.id;
             END;",
            section_count = visit_count_sql("NEW.id"),
        ))?;
        Ok(())
    }

    /// Denormalise the two summary aggregates the section list reads on
    /// every render, `activity_count` (distinct included activities) and
    /// `sport_types` (their sports, comma-joined), onto the row, kept by
    /// triggers beside the visit_count ones so a junction change updates the
    /// summary in the same statement.
    pub(super) fn ensure_section_summary_denormalisation(conn: &Connection) -> SqlResult<()> {
        let has_columns = conn
            .prepare("SELECT activity_count, sport_types FROM sections LIMIT 0")
            .is_ok();
        if !has_columns {
            conn.execute_batch(
                "ALTER TABLE sections ADD COLUMN activity_count INTEGER NOT NULL DEFAULT 0;
                 ALTER TABLE sections ADD COLUMN sport_types TEXT;",
            )?;
        }
        let has_trigger: bool = conn
            .query_row(
                "SELECT COUNT(*) > 0 FROM sqlite_master
                 WHERE type = 'trigger' AND name = 'section_activities_summary_ai'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(false);
        let has_guard = trigger_has_guard(conn, "section_activities_summary_ai");
        let has_metrics_trigger = trigger_has_guard(conn, "activity_metrics_sports_ai");
        if has_columns && has_trigger && has_guard && has_metrics_trigger {
            return Ok(());
        }
        recount_section_summaries(conn, "1")?;
        // One body, four firings: the recount for whichever section the row
        // touched, on insert, delete, exclusion flip and section move.
        let recount = |key: &str| {
            format!(
                "UPDATE sections SET
                     activity_count = (
                         SELECT COUNT(DISTINCT activity_id) FROM section_activities
                         WHERE section_id = {key} AND excluded = 0),
                     sport_types = ({})
                 WHERE id = {key};",
                section_sports_sql(key)
            )
        };
        conn.execute_batch(&format!(
            "DROP TRIGGER IF EXISTS section_activities_summary_ai;
             DROP TRIGGER IF EXISTS section_activities_summary_ad;
             DROP TRIGGER IF EXISTS section_activities_summary_au;
             DROP TRIGGER IF EXISTS section_activities_summary_amove;
             CREATE TRIGGER section_activities_summary_ai
             AFTER INSERT ON section_activities {SUMMARY_TRIGGER_GUARD} BEGIN {new_} END;
             CREATE TRIGGER section_activities_summary_ad
             AFTER DELETE ON section_activities BEGIN {old} END;
             CREATE TRIGGER section_activities_summary_au
             AFTER UPDATE OF excluded ON section_activities BEGIN {new_} END;
             CREATE TRIGGER section_activities_summary_amove
             AFTER UPDATE OF section_id ON section_activities BEGIN {new_} {old} END;
             DROP TRIGGER IF EXISTS activity_metrics_sports_ai;
             DROP TRIGGER IF EXISTS activity_metrics_sports_au;
             CREATE TRIGGER activity_metrics_sports_ai
             AFTER INSERT ON activity_metrics {SUMMARY_TRIGGER_GUARD} BEGIN {sports} END;
             CREATE TRIGGER activity_metrics_sports_au
             AFTER UPDATE OF sport_type ON activity_metrics BEGIN {sports} END;",
            new_ = recount("NEW.section_id"),
            old = recount("OLD.section_id"),
            sports = format!(
                "UPDATE sections SET sport_types = ({})
                 WHERE id IN (SELECT section_id FROM section_activities
                              WHERE activity_id = NEW.activity_id);",
                section_sports_sql("sections.id")
            ),
        ))?;
        Ok(())
    }

    /// The triggers that keep the stored ranking inputs honest: any change to a
    /// traversal, to what makes one complete or a section visible, to an
    /// activity's date or sport, marks the section for a recompute.
    ///
    /// They are made on every open and not by the migration, because the
    /// rebuilds of `sections` and `section_activities` drop the triggers on
    /// those tables, and a trigger body that names a table a rebuild has
    /// dropped makes the rename fail. Each inserts with `ON CONFLICT DO
    /// NOTHING` and not `OR IGNORE`: a statement that fires a trigger imposes
    /// its own conflict policy on the trigger's inserts, so an `INSERT OR
    /// REPLACE` on the junction would otherwise fail on a section already
    /// marked.
    pub(super) fn ensure_section_rank_triggers(conn: &Connection) -> SqlResult<()> {
        conn.execute_batch(
            r#"CREATE TRIGGER IF NOT EXISTS section_rank_dirty_sections_au
AFTER UPDATE OF distance_meters, disabled, superseded_by ON sections BEGIN
    INSERT INTO section_rank_dirty (section_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS section_rank_dirty_sections_ad AFTER DELETE ON sections BEGIN
    DELETE FROM section_rank_inputs WHERE section_id = OLD.id;
    DELETE FROM section_rank_dirty WHERE section_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS section_rank_dirty_sa_ai AFTER INSERT ON section_activities BEGIN
    INSERT INTO section_rank_dirty (section_id) VALUES (NEW.section_id) ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS section_rank_dirty_sa_ad AFTER DELETE ON section_activities BEGIN
    INSERT INTO section_rank_dirty (section_id) VALUES (OLD.section_id) ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS section_rank_dirty_sa_au AFTER UPDATE ON section_activities BEGIN
    INSERT INTO section_rank_dirty (section_id) VALUES (OLD.section_id) ON CONFLICT DO NOTHING;
    INSERT INTO section_rank_dirty (section_id) VALUES (NEW.section_id) ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS section_rank_dirty_metrics_ai AFTER INSERT ON activity_metrics BEGIN
    INSERT INTO section_rank_dirty_activity (activity_id) VALUES (NEW.activity_id) ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS section_rank_dirty_metrics_au AFTER UPDATE OF date ON activity_metrics BEGIN
    INSERT INTO section_rank_dirty_activity (activity_id) VALUES (NEW.activity_id) ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS section_rank_dirty_metrics_sport_au AFTER UPDATE OF sport_type ON activity_metrics BEGIN
    INSERT INTO section_rank_dirty_activity (activity_id) VALUES (NEW.activity_id) ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS section_rank_dirty_metrics_ad AFTER DELETE ON activity_metrics BEGIN
    INSERT INTO section_rank_dirty_activity (activity_id) VALUES (OLD.activity_id) ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS section_rank_dirty_activities_au AFTER UPDATE OF sport_type ON activities BEGIN
    INSERT INTO section_rank_dirty_activity (activity_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
END;"#,
        )
    }
}
