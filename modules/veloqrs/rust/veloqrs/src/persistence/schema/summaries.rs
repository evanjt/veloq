//! The section summaries the triggers keep: recounting them in bulk, the SQL
//! for a section's sports and visits, and whether a trigger carries its guard.

use super::*;

/// `schema_info` key whose presence suspends the summary recount the
/// `section_activities` insert triggers make. A bulk save sets it, writes its
/// rows, recounts them once with [`recount_section_summaries`] and removes it,
/// all inside one transaction, so a rollback takes the key with it.
pub(crate) const SECTION_SUMMARY_BULK_KEY: &str = "section_summary_bulk";

/// The `WHEN` clause that honours [`SECTION_SUMMARY_BULK_KEY`].
pub(super) const SUMMARY_TRIGGER_GUARD: &str =
    "WHEN NOT EXISTS (SELECT 1 FROM schema_info WHERE key = 'section_summary_bulk')";

/// Recount `visit_count`, `activity_count` and `sport_types` for every section
/// `predicate` selects, the same aggregates the triggers keep row by row.
pub(crate) fn recount_section_summaries(conn: &Connection, predicate: &str) -> SqlResult<usize> {
    conn.execute(
        &format!(
            "UPDATE sections SET
                 visit_count = ({}),
                 activity_count = (
                     SELECT COUNT(DISTINCT activity_id) FROM section_activities sa
                     WHERE sa.section_id = sections.id AND sa.excluded = 0),
                 sport_types = ({})
             WHERE {predicate}",
            visit_count_sql("sections.id"),
            section_sports_sql("sections.id")
        ),
        [],
    )
}

/// The sports a section offers, as a scalar subquery over its junction rows:
/// every sport that has a pass on it, an excluded one included because its laps
/// can still be restored, each under the sport the activity now carries. The
/// section page offers the same set at all time, so a list row cannot show a
/// sport the page has no entry for.
pub(crate) fn section_sports_sql(section_id: &str) -> String {
    format!(
        "SELECT GROUP_CONCAT(DISTINCT {}) FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         WHERE sa.section_id = {section_id}",
        crate::persistence::records::activity_sport_sql()
    )
}

/// The traversals a section holds, as a scalar subquery over its junction
/// rows: the included, complete ones. A partial overlap or a pass over a
/// fragment is not a traversal, so the list row counts what the section page
/// plots, and the two cannot disagree.
pub(crate) fn visit_count_sql(section_id: &str) -> String {
    format!(
        "SELECT COUNT(*) FROM section_activities sa
         JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = {section_id} AND sa.excluded = 0{}",
        crate::persistence::records::complete_traversal_clause("sa", "s")
    )
}

/// Whether the named trigger exists and its body carries `needle`.
pub(super) fn trigger_sql_contains(conn: &Connection, name: &str, needle: &str) -> bool {
    conn.query_row(
        "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
        params![name],
        |row| row.get::<_, String>(0),
    )
    .map(|sql| sql.contains(needle))
    .unwrap_or(false)
}

/// Recount `visit_count` alone for every section.
pub(super) fn recount_section_summaries_visits(conn: &Connection) -> SqlResult<usize> {
    conn.execute(
        &format!(
            "UPDATE sections SET visit_count = ({})",
            visit_count_sql("sections.id")
        ),
        [],
    )
}

/// Whether the named trigger exists and its body carries the bulk guard.
pub(super) fn trigger_has_guard(conn: &Connection, name: &str) -> bool {
    conn.query_row(
        "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
        params![name],
        |row| row.get::<_, String>(0),
    )
    .map(|sql| sql.contains(SECTION_SUMMARY_BULK_KEY))
    .unwrap_or(false)
}
