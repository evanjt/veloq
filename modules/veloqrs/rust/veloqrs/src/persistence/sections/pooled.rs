//! The catalogue reads a screen makes, over a pooled connection rather than
//! the engine's own: the stored rows, records and lines each list and map
//! reads, so the engine's methods and the pooled screens share one copy.

use rusqlite::types::Type;
use rusqlite::{Connection, params};

use super::{FrequentSection, SectionPortion};
use crate::sections::Section;

use crate::persistence::PersistentEngine;
use crate::persistence::schema_info;

/// The detection method that cut the stored catalogue.
pub(crate) fn catalogue_detection_method(conn: &Connection) -> Option<String> {
    schema_info::get(conn, super::CATALOGUE_METHOD_KEY)
        .ok()
        .flatten()
}

/// The sports a sport chip covers, as the JSON array the figure queries
/// match against: the chip's family, so a trail run counts under Run, as
/// it does in the routes list. `None` is no chip.
pub(crate) fn sport_family_json(sport: Option<&str>) -> Option<String> {
    sport.map(|sport| {
        serde_json::to_string(&crate::sport::family_of(sport)).unwrap_or_else(|_| "[]".into())
    })
}

/// Sections whose latest outing that could hold a record does hold one.
/// The candidates are the ones the record pass judges: complete, timed
/// traversals, in `sport` when one is selected, so a later fragment, an
/// untimed pass or another sport's outing neither takes the mark away nor
/// lends it.
pub(crate) fn sections_where_latest_is_record(
    conn: &Connection,
    section_ids: &[&str],
    sport: Option<&str>,
) -> std::collections::HashSet<String> {
    if section_ids.is_empty() {
        return std::collections::HashSet::new();
    }
    let placeholders = crate::persistence::sql::question_marks(section_ids.len());
    let sport_param = section_ids.len() + 1;
    let sport = sport_family_json(sport);
    let query = format!(
            "SELECT DISTINCT ai.target_id
             FROM activity_indicators ai
             WHERE ai.indicator_type = 'section_pr'
               AND ai.target_id IN ({placeholders})
               AND ai.activity_id = (
                 SELECT sa.activity_id
                 FROM section_activities sa
                 JOIN activities a ON a.id = sa.activity_id
                 LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
                 JOIN sections s ON s.id = sa.section_id
                 WHERE sa.section_id = ai.target_id
                   AND sa.excluded = 0
                   AND sa.lap_time IS NOT NULL
                   AND (?{sport_param} IS NULL OR {activity_sport} IN (SELECT value FROM json_each(?{sport_param})))
                   {complete}
                 ORDER BY a.start_date DESC, sa.activity_id DESC
                 LIMIT 1
               )",
            activity_sport = crate::persistence::records::activity_sport_sql(),
            complete = crate::persistence::records::complete_traversal_clause("sa", "s"),
        );
    let Ok(mut stmt) = conn.prepare(&query) else {
        return std::collections::HashSet::new();
    };
    let mut params: Vec<&dyn rusqlite::types::ToSql> = section_ids
        .iter()
        .map(|id| id as &dyn rusqlite::types::ToSql)
        .collect();
    params.push(&sport);
    stmt.query_map(params.as_slice(), |row| row.get::<_, String>(0))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// Each section's fastest timed pass and the start of its newest, over the
/// complete, timed, included traversals, in `sport` when one is selected.
/// `section_ids` of `None` reads every section. A section with no such
/// pass is absent.
pub(crate) fn section_best_and_last(
    conn: &Connection,
    section_ids: Option<&[&str]>,
    sport: Option<&str>,
) -> std::collections::HashMap<String, (f64, i64)> {
    let mut out = std::collections::HashMap::new();
    let scope = match section_ids {
        Some([]) => return out,
        Some(ids) => format!(
            "AND sa.section_id IN ({})",
            crate::persistence::sql::question_marks(ids.len())
        ),
        None => String::new(),
    };
    let sport_param = section_ids.map_or(0, <[&str]>::len) + 1;
    let sport = sport_family_json(sport);
    let query = format!(
            "SELECT sa.section_id, MIN(sa.lap_time), MAX(a.start_date)
             FROM section_activities sa
             JOIN activities a ON a.id = sa.activity_id
             LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
             JOIN sections s ON s.id = sa.section_id
             WHERE sa.excluded = 0
               AND sa.lap_time IS NOT NULL
               {scope}
               AND (?{sport_param} IS NULL OR {activity_sport} IN (SELECT value FROM json_each(?{sport_param})))
               {complete}
             GROUP BY sa.section_id",
            activity_sport = crate::persistence::records::activity_sport_sql(),
            complete = crate::persistence::records::complete_traversal_clause("sa", "s"),
        );
    let Ok(mut stmt) = conn.prepare(&query) else {
        return out;
    };
    let mut params: Vec<&dyn rusqlite::types::ToSql> = section_ids
        .unwrap_or(&[])
        .iter()
        .map(|id| id as &dyn rusqlite::types::ToSql)
        .collect();
    params.push(&sport);
    if let Ok(rows) = stmt.query_map(params.as_slice(), |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, f64>(1)?,
            row.get::<_, i64>(2)?,
        ))
    }) {
        for (id, best, last) in rows.flatten() {
            out.insert(id, (best, last));
        }
    }
    out
}

/// Stored catalogue rows and their portions, narrowed by sport and distinct
/// outings. A pin exempts only the outing floor, never the sport filter.
pub(crate) fn catalogue_section_rows(
    conn: &Connection,
    sport_type: Option<&str>,
    min_visits: Option<u32>,
) -> Vec<(Section, Vec<SectionPortion>)> {
    let sport = crate::persistence::records::activity_sport_sql();
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT s.id FROM sections s
             WHERE s.section_type IN ('auto', 'custom')
               AND s.disabled = 0 AND s.superseded_by IS NULL
               AND (?1 IS NULL OR EXISTS (
                    SELECT 1 FROM section_activities sa
                    JOIN activities a ON a.id = sa.activity_id
                    LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
                    WHERE sa.section_id = s.id AND sa.excluded = 0
                      AND {sport} = ?1
               ))
               AND (?2 = 0 OR EXISTS (SELECT 1 FROM section_pins p WHERE p.section_id = s.id)
                    OR (SELECT COUNT(DISTINCT sa.activity_id)
                        FROM section_activities sa
                        JOIN activities a ON a.id = sa.activity_id
                        LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
                        WHERE sa.section_id = s.id AND sa.excluded = 0
                          AND (?1 IS NULL OR {sport} = ?1)) >= ?2)
             ORDER BY s.id"
    )) else {
        return Vec::new();
    };
    let ids: Vec<String> = stmt
        .query_map(params![sport_type, min_visits.unwrap_or(0)], |row| {
            row.get(0)
        })
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default();
    ids.into_iter()
        .filter_map(|id| {
            let section = super::queries::pooled::section_raw(conn, &id)?;
            Some((section, section_portions(conn, &id)))
        })
        .collect()
}

/// The frequent-section view of the same stored catalogue rows.
pub(crate) fn catalogue_sections(
    conn: &Connection,
    sport_type: Option<&str>,
    min_visits: Option<u32>,
) -> Vec<FrequentSection> {
    catalogue_section_rows(conn, sport_type, min_visits)
        .into_iter()
        .map(|(section, portions)| to_frequent(section, portions))
        .collect()
}

/// How many stored activities have never been through a detect, counted
/// against the persisted processed set.
pub(crate) fn activities_awaiting_detection(conn: &Connection) -> rusqlite::Result<u64> {
    conn.query_row(
        "SELECT COUNT(*) FROM activities
             WHERE id NOT IN (SELECT activity_id FROM processed_activities)",
        [],
        |row| row.get::<_, i64>(0).map(|n| n.max(0) as u64),
    )
}

/// Whether one activity stores a track, and whether that track has been
/// through a detect, in that order.
pub(crate) fn activity_detection_state(
    conn: &Connection,
    activity_id: &str,
) -> rusqlite::Result<(bool, bool)> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?1),
                    EXISTS(SELECT 1 FROM processed_activities WHERE activity_id = ?1)",
        [activity_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
}

/// Ids of the shown sections the user has pinned, sorted. A hidden section
/// keeps its pin, so showing it again returns the line the athlete chose,
/// but detection and the preview must not freeze a line that is hidden.
pub(crate) fn pinned_section_ids(conn: &Connection) -> Vec<String> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT p.section_id FROM section_pins p
             WHERE NOT EXISTS (SELECT 1 FROM sections s
                               WHERE s.id = p.section_id AND s.disabled = 1)
             ORDER BY p.section_id",
    ) else {
        return Vec::new();
    };
    stmt.query_map([], |row| row.get::<_, String>(0))
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
}

/// One section's line as flat `[lat, lng, lat, lng, ...]`, or empty when
/// the section is absent or its line will not decode.
pub(crate) fn section_polyline(conn: &Connection, section_id: &str) -> Vec<f64> {
    match super::geometry::stored_line(conn, section_id) {
        Ok(points) => points
            .iter()
            .flat_map(|p| [p.latitude, p.longitude])
            .collect(),
        Err(e) => {
            log::error!("veloqrs: get_section_polyline decode error for {section_id}: {e}");
            Vec::new()
        }
    }
}

#[cfg(test)]
thread_local! {
    /// How many overlays this thread has built, each a decode and re-encode
    /// of every line in it.
    pub(crate) static MAP_SECTION_BUILDS: std::cell::Cell<usize> =
        const { std::cell::Cell::new(0) };
}

/// [`PersistentEngine::get_map_sections`] on a connection. `names` is the
/// corridor-name overlay: the engine passes its cached map, a pooled reader
/// `named::pooled::overlay_names`.
pub(crate) fn map_sections(
    conn: &Connection,
    sport_type: Option<&str>,
    min_visits: Option<u32>,
    names: &std::collections::BTreeMap<String, String>,
) -> Vec<crate::FfiMapSection> {
    #[cfg(test)]
    MAP_SECTION_BUILDS.with(|builds| builds.set(builds.get() + 1));
    let mut summaries = super::queries::pooled::section_summaries_filtered(conn, None, true, names);
    if let Some(sport) = sport_type {
        summaries.retain(|s| PersistentEngine::summary_covers_sport(s, sport));
    }
    // Outings, not passes, counted in the filtered sport, and a pin exempts
    // the floor: the same rule `get_sections_filtered` applies, so the
    // map's overlay does not change which sections it shows. With no floor
    // there is nothing to count.
    if let Some(min_visits) = min_visits.filter(|&min| min > 0) {
        let supported = super::queries::pooled::supported_section_ids(conn, sport_type, min_visits);
        summaries.retain(|s| supported.contains(&s.id));
    }
    if summaries.is_empty() {
        return Vec::new();
    }

    let ids: Vec<&str> = summaries.iter().map(|s| s.id.as_str()).collect();
    let mut polylines = section_polylines(conn, &ids);
    let mut last_dates = section_last_dates(conn);

    summaries
        .into_iter()
        .filter_map(|summary| {
            // A section whose line will not decode has nothing to draw, and
            // the map skipped it anyway once it counted the points.
            let encoded_polyline = polylines.remove(&summary.id)?;
            if encoded_polyline.is_empty() {
                return None;
            }
            let name = summary
                .name
                .clone()
                .or_else(|| names.get(&summary.id).cloned());
            let last_date = last_dates.remove(&summary.id);
            Some(crate::FfiMapSection {
                id: summary.id,
                name,
                sport_types: summary.sport_types,
                visit_count: summary.visit_count,
                distance_meters: summary.distance_meters,
                klass: summary.klass,
                max_grade_percent: summary.max_grade_percent,
                last_date,
                encoded_polyline,
            })
        })
        .collect()
}

/// The start of each section's newest traversal, in one statement: the
/// included, complete passes `visit_count` counts, dated by their
/// activity. A section with none has no entry.
pub(crate) fn section_last_dates(conn: &Connection) -> std::collections::HashMap<String, f64> {
    read_last_dates(conn, "", &[])
}

/// One section's newest traversal, by the same rule as `section_last_dates`.
pub(crate) fn section_last_date(conn: &Connection, section_id: &str) -> Option<f64> {
    read_last_dates(conn, " AND sa.section_id = ?", &[&section_id]).remove(section_id)
}

fn read_last_dates(
    conn: &Connection,
    extra_filter: &str,
    params: &[&dyn rusqlite::ToSql],
) -> std::collections::HashMap<String, f64> {
    let query = format!(
        "SELECT sa.section_id, MAX(am.date)
             FROM section_activities sa
             JOIN sections s ON s.id = sa.section_id
             JOIN activity_metrics am ON am.activity_id = sa.activity_id
             WHERE sa.excluded = 0{}{extra_filter}
             GROUP BY sa.section_id",
        crate::persistence::records::complete_traversal_clause("sa", "s")
    );
    let read = || -> rusqlite::Result<std::collections::HashMap<String, f64>> {
        conn.prepare(&query)?
            .query_map(params, |row| {
                Ok((row.get(0)?, row.get::<_, i64>(1)? as f64))
            })?
            .collect()
    };
    read().unwrap_or_else(|error| {
        log::warn!("veloqrs: [sections] last dates unreadable: {error}");
        std::collections::HashMap::new()
    })
}

/// Every named section's line in one query, encoded as it leaves the
/// engine. The map asks for a whole catalogue of them, so this is one
/// statement rather than a read per section.
pub(crate) fn section_polylines(
    conn: &Connection,
    section_ids: &[&str],
) -> std::collections::HashMap<String, Vec<u8>> {
    use std::collections::HashMap;
    if section_ids.is_empty() {
        return HashMap::new();
    }

    let placeholders = crate::persistence::sql::question_marks(section_ids.len());
    let query = format!(
        "SELECT id, polyline_blob, polyline_json, representative_activity_id,
                    rep_start_index, rep_end_index, rep_reversed
             FROM sections WHERE id IN ({})",
        placeholders
    );

    let mut stmt = match conn.prepare(&query) {
        Ok(s) => s,
        Err(e) => {
            log::error!("veloqrs: [sections] batch section polyline query failed: {e}");
            return HashMap::new();
        }
    };

    let params: Vec<&dyn rusqlite::types::ToSql> = section_ids
        .iter()
        .map(|id| id as &dyn rusqlite::types::ToSql)
        .collect();

    stmt.query_map(params.as_slice(), |row| {
        let section_id: String = row.get(0)?;
        let polyline_blob: Option<Vec<u8>> = row.get(1)?;
        let polyline_json: Option<String> = row.get(2)?;
        let rep: Option<String> = row.get(3)?;
        let rep_start: Option<u32> = row.get(4)?;
        let rep_end: Option<u32> = row.get(5)?;
        let rep_reversed: bool = row.get(6)?;
        let points = super::geometry::line(
            conn,
            polyline_blob.as_deref(),
            polyline_json.as_deref(),
            super::geometry::reference(rep.as_deref(), rep_start, rep_end, rep_reversed),
        )
        .unwrap_or_default();
        Ok((
            section_id,
            crate::persistence::codec::encode_polyline(&points),
        ))
    })
    .ok()
    .map(|iter| iter.filter_map(|r| r.ok()).collect())
    .unwrap_or_default()
}

pub(crate) fn section_portions(conn: &Connection, section_id: &str) -> Vec<SectionPortion> {
    let mut stmt = match conn.prepare(
        "SELECT sa.activity_id, sa.direction, sa.start_index, sa.end_index, sa.distance_meters
             FROM section_activities sa
             WHERE sa.section_id = ? AND sa.excluded = 0
             ORDER BY sa.start_index",
    ) {
        Ok(s) => s,
        Err(e) => {
            log::error!(
                "veloqrs: [PersistentEngine] section_portions query failed for {}: {}",
                section_id,
                e
            );
            return Vec::new();
        }
    };
    stmt.query_map(params![section_id], |row| {
        Ok(SectionPortion {
            activity_id: row.get(0)?,
            direction: {
                let s: String = row.get(1)?;
                s.parse().map_err(|_| {
                    rusqlite::Error::FromSqlConversionFailure(
                        1,
                        Type::Text,
                        Box::new(std::fmt::Error),
                    )
                })?
            },
            start_index: row.get(2)?,
            end_index: row.get(3)?,
            distance_meters: row.get(4)?,
        })
    })
    .map(|iter| iter.filter_map(|r| r.ok()).collect())
    .unwrap_or_default()
}

/// One stored section as the detail screens want it: the row, its
/// junction portions, and nothing the engine holds in memory. Lifted out
/// of `get_section_by_id` so the pooled read and the lock-holding one
/// cannot build a different record from the same row.
pub(crate) fn to_frequent(section: Section, portions: Vec<SectionPortion>) -> FrequentSection {
    FrequentSection {
        id: section.id,
        name: section.name,
        sport_type: section.sport_type,
        polyline: section.polyline,
        representative_activity_id: section.representative_activity_id.unwrap_or_default(),
        representative_range: section.representative_range,
        representative_reversed: section.representative_reversed,
        activity_ids: section.activity_ids,
        activity_portions: portions,
        visit_count: section.visit_count,
        distance_meters: section.distance_meters,
        activity_traces: std::collections::HashMap::new(),
        confidence: section.confidence.unwrap_or(0.0),
        observation_count: section.observation_count.unwrap_or(0),
        average_spread: section.average_spread.unwrap_or(0.0),
        point_density: section.point_density.unwrap_or_default(),
        scale: section.scale,
        is_user_defined: section.is_user_defined,
        stability: section.stability.unwrap_or(0.0),
        elevation_gain_m: section.elevation_gain_m,
        avg_grade_percent: section.avg_grade_percent,
        version: section.version.unwrap_or(1),
        updated_at: section.updated_at,
        created_at: Some(section.created_at),
        enrichment: tracematch::Enrichment {
            elevation_gain_m: section.elevation_gain_m,
            avg_grade_percent: section.avg_grade_percent,
            elevation_loss_m: section.elevation_loss_m,
            max_grade_percent: section.max_grade_percent,
            straightness: section.straightness,
            klass: section
                .klass
                .as_deref()
                .and_then(tracematch::SectionClass::parse),
            is_lift: section.is_lift,
        },
        rank: section.rank_score.map(|score| tracematch::RankFeatures {
            score,
            sport_score: section.sport_rank_score.unwrap_or(score),
            ..Default::default()
        }),
    }
}
