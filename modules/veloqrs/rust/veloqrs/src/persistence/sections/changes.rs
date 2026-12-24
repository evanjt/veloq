//! The one writer of a section's ledger.
//!
//! Every live change to a section is a [`ChangeDraft`] stored by
//! [`write_change_on`], which fills in what every row holds: the actor, the
//! name the section showed, the measure of a moved line and the version a
//! reader compares it with. A restore places the rows a record carries
//! through [`place_carried_on`] and [`reform_carried_on`], which keep the
//! row's own marks. Nothing else inserts into `section_history`.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension, params};
use tracematch::GpsPoint;

use super::ledger_details;

/// Who made a change, stored by name in the row's `actor` column. A row
/// written before the column existed holds none, and reads as unknown.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Actor {
    /// A detection run, its adoption of a line, and what it moves with it.
    Detector,
    /// An edit the athlete made.
    Athlete,
    /// A step an upgrade or a one-off repair of older rows took.
    Upgrade,
    /// A restore placing what a record carries.
    Restore,
    /// The data source: an activity the source removed or replaced.
    Source,
}

impl Actor {
    const ALL: [Self; 5] = [
        Self::Detector,
        Self::Athlete,
        Self::Upgrade,
        Self::Restore,
        Self::Source,
    ];

    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Detector => "detector",
            Self::Athlete => "athlete",
            Self::Upgrade => "upgrade",
            Self::Restore => "restore",
            Self::Source => "source",
        }
    }

    /// The actor a stored name names, or `None` for one this build does not
    /// know, which a restore keeps as unknown rather than guessing.
    pub(crate) fn parse(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|actor| actor.as_str() == name)
    }
}

/// One change, as its writer hands it to [`write_change_on`].
pub(crate) struct ChangeDraft<'a> {
    pub(crate) section_id: &'a str,
    pub(crate) kind: &'a str,
    pub(crate) actor: Actor,
    pub(crate) details: Option<String>,
    pub(crate) geometry_version: Option<i64>,
    /// When the change happened, for a row that records something earlier
    /// than its write. `None` stamps the write.
    pub(crate) at: Option<&'a str>,
    /// The line before the change and the line after, for a change that
    /// moved it, so the row stores its own measure.
    pub(crate) lines: Option<(&'a [GpsPoint], &'a [GpsPoint])>,
    /// The corridor names the catalogue shows, when the writer already holds
    /// them. `None` resolves them for this one row.
    pub(crate) names: Option<&'a BTreeMap<String, String>>,
    /// Kept for the full log and left out of counts, insights and the
    /// activity page.
    pub(crate) quiet: bool,
    /// The work the change came with: an arrival, a download, an import.
    pub(crate) batch: Option<&'a str>,
}

impl<'a> ChangeDraft<'a> {
    pub(crate) fn new(section_id: &'a str, kind: &'a str, actor: Actor) -> Self {
        Self {
            section_id,
            kind,
            actor,
            details: None,
            geometry_version: None,
            at: None,
            lines: None,
            names: None,
            quiet: false,
            batch: None,
        }
    }

    pub(crate) fn details(mut self, details: Option<String>) -> Self {
        self.details = details;
        self
    }

    pub(crate) fn version(mut self, version: Option<i64>) -> Self {
        self.geometry_version = version;
        self
    }

    pub(crate) fn at(mut self, at: Option<&'a str>) -> Self {
        self.at = at;
        self
    }

    pub(crate) fn lines(mut self, before: &'a [GpsPoint], after: &'a [GpsPoint]) -> Self {
        self.lines = Some((before, after));
        self
    }

    pub(crate) fn names(mut self, names: Option<&'a BTreeMap<String, String>>) -> Self {
        self.names = names;
        self
    }
}

/// Store one change. Returns the row id. Connection-level, so the row lands
/// in the transaction of the change it records.
///
/// The row stores the name the section showed when it changed, under
/// `shown.name`, and for a re-cut or a split the `measured` object of the two
/// lines. A row that links a version names the version of the newest told row
/// before it in `before_version`, the line a reader compares it with.
pub(crate) fn write_change_on(conn: &Connection, draft: ChangeDraft<'_>) -> rusqlite::Result<i64> {
    let details = match draft.lines {
        Some((before, after)) => {
            ledger_details::with_measure(draft.details.as_deref(), draft.kind, before, after)
        }
        None => draft.details,
    };
    // An upgrade step that runs before the ledger holds the marks reads a
    // catalogue of that age too, so it stores the row as the ledger stood.
    if !marks_held_on(conn)? {
        conn.execute(
            "INSERT INTO section_history (section_id, at, kind, details, geometry_version)
             VALUES (?1, COALESCE(?2, datetime('now')), ?3, ?4, ?5)",
            params![
                draft.section_id,
                draft.at,
                draft.kind,
                details,
                draft.geometry_version,
            ],
        )?;
        return Ok(conn.last_insert_rowid());
    }
    let shown = shown_name_on(conn, draft.section_id, draft.names)?;
    let details = with_shown_name(details, shown);
    let before_version = match draft.geometry_version {
        Some(_) => newest_told_version_on(conn, draft.section_id, None)?,
        None => None,
    };
    insert_on(
        conn,
        &Row {
            section_id: draft.section_id,
            at: draft.at,
            kind: draft.kind,
            details: details.as_deref(),
            geometry_version: draft.geometry_version,
            quiet: draft.quiet,
            before_version,
            actor: Some(draft.actor.as_str()),
            batch: draft.batch,
        },
    )
}

/// A ledger row as a backed-up record carries it, placed on the section and
/// version a restore gave it here.
pub(crate) struct CarriedRow<'a> {
    pub(crate) section_id: &'a str,
    pub(crate) at: &'a str,
    pub(crate) kind: &'a str,
    pub(crate) details: Option<&'a str>,
    pub(crate) geometry_version: Option<i64>,
    pub(crate) quiet: bool,
    pub(crate) actor: Option<Actor>,
    pub(crate) batch: Option<&'a str>,
    /// Whether the row named a version before it. The number is the record's
    /// own and follows the restore's numbering, so it is found again here.
    pub(crate) named_before: bool,
}

impl<'a> CarriedRow<'a> {
    /// The marks a record's row holds beside its place. A record written
    /// before the marks reads as told, with no actor and no batch.
    pub(crate) fn from_values(
        values: &'a serde_json::Map<String, serde_json::Value>,
        section_id: &'a str,
        at: &'a str,
        kind: &'a str,
        geometry_version: Option<i64>,
    ) -> Self {
        let text = |key: &str| values.get(key).and_then(serde_json::Value::as_str);
        let integer = |key: &str| values.get(key).and_then(serde_json::Value::as_i64);
        Self {
            section_id,
            at,
            kind,
            details: text("details"),
            geometry_version,
            quiet: integer("quiet").is_some_and(|quiet| quiet != 0),
            actor: text("actor").and_then(Actor::parse),
            batch: text("batch"),
            named_before: integer("before_version").is_some(),
        }
    }

    /// The version before this row, in this library's numbers: the newest told
    /// row of the section dated before it. The restore places a record's rows
    /// in their order, so the told row the record named comes first.
    fn before_version_on(&self, conn: &Connection) -> rusqlite::Result<Option<i64>> {
        if !self.named_before {
            return Ok(None);
        }
        newest_told_version_on(conn, self.section_id, Some(self.at))
    }
}

/// Place a carried row as a row of its own. Returns the row id.
pub(crate) fn place_carried_on(conn: &Connection, row: &CarriedRow<'_>) -> rusqlite::Result<i64> {
    let before_version = row.before_version_on(conn)?;
    insert_on(
        conn,
        &Row {
            section_id: row.section_id,
            at: Some(row.at),
            kind: row.kind,
            details: row.details,
            geometry_version: row.geometry_version,
            quiet: row.quiet,
            before_version,
            actor: row.actor.map(Actor::as_str),
            batch: row.batch,
        },
    )
}

/// Put a carried row in the place of the first row of its kind this library
/// wrote on the section after it, as a forming the restored rides cut again
/// is the record's own. It is no run of this library's now, and the record
/// carries no run, so it names none. Returns how many rows it replaced.
pub(crate) fn reform_carried_on(
    conn: &Connection,
    row: &CarriedRow<'_>,
) -> rusqlite::Result<usize> {
    let before_version = row.before_version_on(conn)?;
    conn.execute(
        "UPDATE section_history SET at = ?2, details = ?3, geometry_version = ?4,
             run_key = NULL, quiet = ?6, before_version = ?7, actor = ?8, batch = ?9
         WHERE id = (SELECT id FROM section_history
                     WHERE section_id = ?1 AND kind = ?5 AND at > ?2
                     ORDER BY id LIMIT 1)",
        params![
            row.section_id,
            row.at,
            row.details,
            row.geometry_version,
            row.kind,
            row.quiet,
            before_version,
            row.actor.map(Actor::as_str),
            row.batch,
        ],
    )
}

struct Row<'a> {
    section_id: &'a str,
    at: Option<&'a str>,
    kind: &'a str,
    details: Option<&'a str>,
    geometry_version: Option<i64>,
    quiet: bool,
    before_version: Option<i64>,
    actor: Option<&'a str>,
    batch: Option<&'a str>,
}

fn insert_on(conn: &Connection, row: &Row<'_>) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO section_history
             (section_id, at, kind, details, geometry_version, quiet, before_version, actor, batch)
         VALUES (?1, COALESCE(?2, datetime('now')), ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            row.section_id,
            row.at,
            row.kind,
            row.details,
            row.geometry_version,
            row.quiet,
            row.before_version,
            row.actor,
            row.batch,
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Whether the ledger holds the marks of a change yet. An upgrade carries
/// older rows into the ledger in steps that run before the migration adding
/// them.
fn marks_held_on(conn: &Connection) -> rusqlite::Result<bool> {
    conn.prepare_cached(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('section_history') WHERE name = 'actor')",
    )?
    .query_row([], |row| row.get(0))
}

/// The version of the section's newest told row that links one: the newest
/// written, or with `before`, the newest dated before it.
fn newest_told_version_on(
    conn: &Connection,
    section_id: &str,
    before: Option<&str>,
) -> rusqlite::Result<Option<i64>> {
    conn.query_row(
        "SELECT geometry_version FROM section_history
         WHERE section_id = ?1 AND quiet = 0 AND geometry_version IS NOT NULL
           AND (?2 IS NULL OR at < ?2)
         ORDER BY at DESC, id DESC LIMIT 1",
        params![section_id, before],
        |row| row.get(0),
    )
    .optional()
}

/// The name the section shows: the athlete's own on a section of their own,
/// else the corridor name over it, else the name its row holds. A numbered
/// label is not a name: it follows the reader's language, so it is never
/// stored. `None` when the section has no row.
fn shown_name_on(
    conn: &Connection,
    section_id: &str,
    names: Option<&BTreeMap<String, String>>,
) -> rusqlite::Result<Option<String>> {
    let row: Option<(Option<String>, bool, String)> = conn
        .query_row(
            "SELECT name, COALESCE(is_user_defined, 0) != 0, section_type
             FROM sections WHERE id = ?",
            params![section_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    let Some((name, user_defined, section_type)) = row else {
        return Ok(None);
    };
    let own = user_defined
        || crate::sections::SectionType::parse(&section_type)
            .is_some_and(|kind| kind != crate::sections::SectionType::Auto);
    let overlay;
    let names = match names {
        Some(names) => names,
        None => {
            overlay = super::named::pooled::resolved_overlay(conn);
            &overlay.by_section
        }
    };
    Ok(super::queries::pooled::shown_name(
        section_id, own, name, names,
    ))
}

/// `details` with the shown name written in, under an object of its own so
/// the activity index does not read it as an activity id. Details that are
/// not an object are stored as they came.
fn with_shown_name(details: Option<String>, shown: Option<String>) -> Option<String> {
    let Some(shown) = shown else {
        return details;
    };
    let mut stored = match details.as_deref() {
        None => serde_json::Map::new(),
        Some(raw) => match serde_json::from_str(raw) {
            Ok(serde_json::Value::Object(stored)) => stored,
            _ => return details,
        },
    };
    stored.insert("shown".to_string(), serde_json::json!({ "name": shown }));
    Some(serde_json::Value::Object(stored).to_string())
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use tempfile::TempDir;
    use tracematch::{Direction, FrequentSection, GpsPoint, SectionPortion};

    use crate::persistence::PersistentEngine;

    /// A line of `n` points running north from `lat`, about 11 m apart.
    fn line_at(lat: f64, n: u32) -> Vec<GpsPoint> {
        (0..n)
            .map(|i| GpsPoint::new(lat + f64::from(i) * 0.000_1, 7.0))
            .collect()
    }

    /// A raw detection cut on `line`, each member passing the whole of it.
    fn cut(line: Vec<GpsPoint>, members: &[&str]) -> FrequentSection {
        let distance = tracematch::matching::calculate_route_distance(&line);
        let end = (line.len() - 1) as u32;
        FrequentSection {
            id: "raw".to_string(),
            name: None,
            sport_type: "Ride".to_string(),
            distance_meters: distance,
            point_density: vec![members.len() as u32; line.len()],
            representative_activity_id: members[0].to_string(),
            representative_range: Some((0, end)),
            representative_reversed: false,
            polyline: line,
            activity_ids: members.iter().map(|m| m.to_string()).collect(),
            visit_count: members.len() as u32,
            activity_portions: members
                .iter()
                .map(|m| SectionPortion {
                    activity_id: m.to_string(),
                    start_index: 0,
                    end_index: end,
                    distance_meters: distance,
                    direction: Direction::Same,
                })
                .collect(),
            activity_traces: HashMap::new(),
            confidence: 0.9,
            observation_count: members.len() as u32,
            average_spread: 4.0,
            scale: None,
            is_user_defined: false,
            stability: 1.0,
            elevation_gain_m: None,
            avg_grade_percent: None,
            version: 0,
            updated_at: None,
            created_at: None,
            enrichment: Default::default(),
            rank: None,
        }
    }

    fn store(engine: &mut PersistentEngine, id: &str, track: Vec<GpsPoint>) {
        engine
            .add_activity(id.into(), track, "Ride".into())
            .expect("add_activity");
    }

    /// Every ledger row of `section_id`, oldest first: its kind, its actor and
    /// the reason its details give.
    fn rows(engine: &PersistentEngine, section_id: &str) -> Vec<(String, Option<String>, String)> {
        engine
            .db
            .prepare(
                "SELECT kind, actor, COALESCE(json_extract(details, '$.reason'), '')
                 FROM section_history WHERE section_id = ? ORDER BY id",
            )
            .expect("prepare")
            .query_map([section_id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .expect("query")
            .collect::<rusqlite::Result<_>>()
            .expect("rows")
    }

    fn only(rows: &[(String, Option<String>, String)], kind: &str, reason: &str) -> Option<String> {
        let found: Vec<_> = rows
            .iter()
            .filter(|(k, _, r)| k == kind && r == reason)
            .collect();
        assert_eq!(
            found.len(),
            1,
            "one {kind} row with reason {reason:?}: {rows:?}"
        );
        found[0].1.clone()
    }

    /// An engine whose detect formed one section from two rides, three rides
    /// stored, and the section's id.
    fn formed(dir: &TempDir) -> (PersistentEngine, String) {
        let mut engine =
            PersistentEngine::new(dir.path().join("changes.db").to_str().unwrap()).expect("engine");
        for id in ["a-1", "a-2", "a-3"] {
            store(&mut engine, id, line_at(46.0, 80));
        }
        engine
            .apply_sections(vec![cut(line_at(46.0, 40), &["a-1", "a-2"])])
            .expect("form");
        let id = engine.get_sections()[0].id.clone();
        (engine, id)
    }

    /// A detect that re-cuts the section to its first half, with the event
    /// the emitter fires for it.
    fn recut_short(engine: &mut PersistentEngine, id: &str) {
        let mut shorter = cut(line_at(46.0, 20), &["a-1", "a-2", "a-3"]);
        shorter.id = id.to_string();
        let recut = crate::persistence::sections::identity::SectionLifecycleEvent {
            real_id: id.to_string(),
            kind: "recut",
            details: None,
            geometry: Some(shorter.polyline.clone()),
            reference: Some(("a-1".to_string(), 0, 19, false)),
        };
        engine.sections = vec![shorter.into()];
        engine.save_sections_with_events(&[recut]).expect("re-cut");
    }

    /// Scenario: a detect forms a section, a later detect re-cuts it with an
    /// event of its own, a third adopts a longer line outright, and the athlete
    /// puts the first line back.
    /// Expected behaviour: each change leaves one row, the detector's three
    /// naming the detector and the revert naming the athlete.
    #[test]
    fn a_recut_an_adoption_and_a_revert_each_leave_one_row_with_their_actor() {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, id) = formed(&dir);
        let first = engine
            .section_geometry_versions(&id)
            .first()
            .expect("the formed line is versioned")
            .version;

        recut_short(&mut engine, &id);

        let mut longer = cut(line_at(46.0, 60), &["a-2", "a-1", "a-3"]);
        longer.id = id.clone();
        engine.sections = vec![longer.into()];
        engine.save_sections_with_events(&[]).expect("adopt");

        engine
            .revert_section_to_version(&id, first)
            .expect("revert");

        let rows = rows(&engine, &id);
        let detector = Some("detector".to_string());
        assert_eq!(only(&rows, "formed", ""), detector, "{rows:?}");
        assert_eq!(only(&rows, "recut", ""), detector, "{rows:?}");
        assert_eq!(only(&rows, "recut", "adopted"), detector, "{rows:?}");
        assert_eq!(
            only(&rows, "reverted", ""),
            Some("athlete".to_string()),
            "{rows:?}"
        );
    }

    /// Scenario: the athlete names a detected section, and a detect then
    /// re-cuts it to half its length.
    /// Expected behaviour: the re-cut's row stores the name the section showed
    /// and how far the new line runs beside the old, and names the version
    /// it replaced, so it reads the same once the names or lines move on.
    #[test]
    fn a_recut_row_stores_the_shown_name_its_sideways_offset_and_the_version_before() {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, id) = formed(&dir);
        let first = engine.section_geometry_versions(&id)[0].version;
        engine
            .set_section_name(&id, Some("Lakeside drag"))
            .expect("name");

        recut_short(&mut engine, &id);

        let (name, sideways, before): (Option<String>, Option<f64>, Option<i64>) = engine
            .db
            .query_row(
                "SELECT json_extract(details, '$.shown.name'),
                        json_extract(details, '$.measured.sideways_m'), before_version
                 FROM section_history WHERE section_id = ? AND kind = 'recut'",
                [&id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("the re-cut row");
        assert_eq!(name.as_deref(), Some("Lakeside drag"));
        let sideways = sideways.expect("a measured sideways offset");
        assert!(
            sideways < 1.0,
            "the half runs on the old line: {sideways} m"
        );
        assert_eq!(before, Some(first));
    }
}
