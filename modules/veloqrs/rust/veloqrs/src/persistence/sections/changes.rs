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

/// What a change came with, stored by name in the row's `batch` column.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ChangeBatch {
    /// New activities synced in.
    Arrival,
    /// Older activities downloaded into a library that already had sections.
    History,
    /// Activities imported from files.
    Import,
    /// Activities removed from the library.
    Removal,
    /// A change to the section settings.
    Settings,
}

impl ChangeBatch {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Arrival => "arrival",
            Self::History => "history",
            Self::Import => "import",
            Self::Removal => "removal",
            Self::Settings => "settings",
        }
    }

    /// The batch a detect owing both answers to. A settings change re-cuts
    /// every line, so it outranks any arrival, and an arrival is the least
    /// specific cause.
    pub(crate) fn with(self, other: Self) -> Self {
        let rank = |batch: Self| match batch {
            Self::Arrival => 0,
            Self::Removal => 1,
            Self::Import => 2,
            Self::History => 3,
            Self::Settings => 4,
        };
        if rank(other) > rank(self) {
            other
        } else {
            self
        }
    }
}

/// The `schema_info` key under which a transaction holds the batch every
/// ledger row it writes takes, as the run key is held.
const HELD_BATCH: &str = "change_batch_held";

/// Hold `batch` for the ledger rows the transaction on `conn` writes from here.
pub(crate) fn hold_batch(conn: &Connection, batch: ChangeBatch) -> rusqlite::Result<()> {
    crate::persistence::schema_info::set(conn, HELD_BATCH, batch.as_str())
}

/// Stop holding a batch, before the transaction that held it commits.
pub(crate) fn release_batch(conn: &Connection) -> rusqlite::Result<()> {
    crate::persistence::schema_info::delete(conn, HELD_BATCH)
}

fn held_batch_on(conn: &Connection) -> rusqlite::Result<Option<String>> {
    conn.prepare_cached("SELECT value FROM schema_info WHERE key = ?1")?
        .query_row([HELD_BATCH], |row| row.get(0))
        .optional()
}

/// The passes each activity holds on a section, by activity.
pub(crate) type Members = BTreeMap<String, u32>;

/// The included passes of `section_id` as its junction rows stand.
pub(crate) fn members_on(conn: &Connection, section_id: &str) -> rusqlite::Result<Members> {
    conn.prepare_cached(
        "SELECT activity_id, COUNT(*) FROM section_activities
         WHERE section_id = ?1 AND excluded = 0 GROUP BY activity_id",
    )?
    .query_map([section_id], |row| Ok((row.get(0)?, row.get(1)?)))?
    .collect()
}

/// Most ids a ledger row lists under one key. The row also stores the true
/// count and the span of starts, so a long list loses no figure.
pub(crate) const LISTED_IDS: usize = 50;

/// The keys whose lists of activity ids the writer caps and counts.
const COUNTED_LISTS: [&str; 3] = ["around", "joined", "left"];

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
    /// `None` takes the batch the transaction holds.
    pub(crate) batch: Option<&'a str>,
    /// The passes the section held before the change. `None` for a change
    /// that moved no pass, whose before is its after.
    pub(crate) members_before: Option<&'a Members>,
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
            members_before: None,
        }
    }

    pub(crate) fn members_before(mut self, members: Option<&'a Members>) -> Self {
        self.members_before = members;
        self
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
    let lines = draft.lines;
    let details = match lines {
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
    let draft_marks = (
        draft.section_id,
        draft.kind,
        draft.actor,
        draft.geometry_version,
        lines,
    );
    let shown = shown_name_on(conn, draft.section_id, draft.names)?;
    let details = with_shown_name(details, shown);
    let after = members_on(conn, draft.section_id)?;
    let before = draft.members_before.unwrap_or(&after);
    let details = with_members(conn, details, draft.kind, before, &after)?;
    let held_batch = match draft.batch {
        Some(_) => None,
        None => held_batch_on(conn)?,
    };
    let batch = draft.batch.or(held_batch.as_deref());
    let before_version = match draft.geometry_version {
        Some(_) => newest_told_version_on(conn, draft.section_id, None)?,
        None => None,
    };
    let quiet = draft.quiet || is_quiet_recut(conn, &draft_marks, before_version);
    insert_on(
        conn,
        &Row {
            section_id: draft.section_id,
            at: draft.at,
            kind: draft.kind,
            details: details.as_deref(),
            geometry_version: draft.geometry_version,
            quiet,
            before_version,
            actor: Some(draft.actor.as_str()),
            batch,
        },
    )
}

/// `details` with the section's activities and passes before and after the
/// change written in. A re-cut or a split also lists the activities that
/// joined and left, and every list of activity ids is capped to the newest
/// [`LISTED_IDS`] beside its true count and the first and last start, held as
/// integers so the activity index reads no figure as an id. Details that are
/// not an object are stored as they came.
fn with_members(
    conn: &Connection,
    details: Option<String>,
    kind: &str,
    before: &Members,
    after: &Members,
) -> rusqlite::Result<Option<String>> {
    let mut stored = match details.as_deref() {
        None => serde_json::Map::new(),
        Some(raw) => match serde_json::from_str(raw) {
            Ok(serde_json::Value::Object(stored)) => stored,
            _ => return Ok(details),
        },
    };
    let visits = |members: &Members| members.values().map(|&n| u64::from(n)).sum::<u64>();
    stored.insert("activities_before".into(), before.len().into());
    stored.insert("activities_after".into(), after.len().into());
    stored.insert("visits_before".into(), visits(before).into());
    stored.insert("visits_after".into(), visits(after).into());
    if matches!(kind, "recut" | "split") {
        let joined: Vec<&String> = after
            .keys()
            .filter(|id| !before.contains_key(*id))
            .collect();
        let left: Vec<&String> = before
            .keys()
            .filter(|id| !after.contains_key(*id))
            .collect();
        for (key, ids) in [("joined", joined), ("left", left)] {
            if !ids.is_empty() {
                stored.insert(key.into(), serde_json::json!(ids));
            }
        }
    }
    for key in COUNTED_LISTS {
        let Some(ids) = stored.get(key).and_then(serde_json::Value::as_array) else {
            continue;
        };
        let ids: std::collections::BTreeSet<String> = ids
            .iter()
            .filter_map(|id| id.as_str().map(str::to_string))
            .collect();
        let listed = listed_ids_on(conn, ids)?;
        stored.insert(key.into(), serde_json::json!(listed.ids));
        stored.insert(format!("{key}_count"), listed.count.into());
        if let Some((first, last)) = listed.starts {
            stored.insert(format!("{key}_first_start"), first.into());
            stored.insert(format!("{key}_last_start"), last.into());
        }
    }
    Ok(Some(serde_json::Value::Object(stored).to_string()))
}

/// A list of activity ids as a row stores it.
struct ListedIds {
    /// The newest [`LISTED_IDS`], newest first, undated ones last.
    ids: Vec<String>,
    /// Every id the list holds.
    count: usize,
    /// The first and last start of the dated ones, in epoch seconds.
    starts: Option<(i64, i64)>,
}

fn listed_ids_on(
    conn: &Connection,
    ids: std::collections::BTreeSet<String>,
) -> rusqlite::Result<ListedIds> {
    let mut stmt = conn.prepare_cached("SELECT start_date FROM activities WHERE id = ?1")?;
    let mut dated: Vec<(Option<i64>, String)> = Vec::with_capacity(ids.len());
    for id in ids {
        let start: Option<i64> = stmt
            .query_row([&id], |row| row.get(0))
            .optional()?
            .flatten();
        dated.push((start, id));
    }
    let count = dated.len();
    let starts = dated.iter().filter_map(|(start, _)| *start).fold(
        None,
        |span: Option<(i64, i64)>, start| match span {
            None => Some((start, start)),
            Some((first, last)) => Some((first.min(start), last.max(start))),
        },
    );
    dated.sort_by(|a, b| match (a.0, b.0) {
        (Some(x), Some(y)) => y.cmp(&x).then_with(|| a.1.cmp(&b.1)),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => a.1.cmp(&b.1),
    });
    dated.truncate(LISTED_IDS);
    Ok(ListedIds {
        ids: dated.into_iter().map(|(_, id)| id).collect(),
        count,
        starts,
    })
}

/// How far the shared ground has to move, at the 95th percentile, for a
/// re-cut to be told. A smaller redraw of the same ground is noise.
const TOLD_SIDEWAYS_METRES: f64 = 25.0;

/// How far an end has to move for a re-cut to be told.
const TOLD_END_METRES: f64 = 50.0;

/// What a re-cut's classification reads of a draft: the section, kind, actor,
/// version and the two lines.
type DraftMarks<'a> = (
    &'a str,
    &'a str,
    Actor,
    Option<i64>,
    Option<(&'a [GpsPoint], &'a [GpsPoint])>,
);

/// Arrivals a section may be away before its return is a told change.
pub(crate) const QUIET_RETURN_ARRIVALS: u64 = 10;

/// The retired row a return undoes, when the section is back within
/// [`QUIET_RETURN_ARRIVALS`] arrivals and its line did not move past the told
/// bar from the last told line. A line that cannot be compared is told.
pub(crate) fn undoable_return_on(
    conn: &Connection,
    section_id: &str,
    away_steps: Option<u64>,
    returned: Option<&[GpsPoint]>,
) -> rusqlite::Result<Option<i64>> {
    let (Some(away), Some(returned)) = (away_steps, returned) else {
        return Ok(None);
    };
    if away > QUIET_RETURN_ARRIVALS {
        return Ok(None);
    }
    let Some(retired) = conn
        .query_row(
            "SELECT id FROM section_history
             WHERE section_id = ?1 AND quiet = 0 AND kind IN ('merged', 'dissolved')
             ORDER BY id DESC LIMIT 1",
            [section_id],
            |row| row.get::<_, i64>(0),
        )
        .optional()?
    else {
        return Ok(None);
    };
    let told_line = newest_told_version_on(conn, section_id, None)?
        .and_then(|version| {
            super::history::pooled::section_geometry_version(conn, section_id, version)
        })
        .map(|(line, _)| line)
        .filter(|line| line.len() >= 2);
    Ok(told_line
        .filter(|line| !moved_enough(line, returned))
        .map(|_| retired))
}

/// The marks of a return that undoes `retired`: the row it names, kept for
/// the full log beside what the return already said, such as the rides that
/// came back.
pub(crate) fn undoes_details(details: Option<&str>, retired: i64) -> String {
    let mut marks = details
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
        .filter(serde_json::Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}));
    marks["undoes"] = retired.into();
    marks.to_string()
}

/// Make the retired row a return undoes quiet, and recount the run that wrote
/// it, so that run's counts still equal its told rows.
pub(crate) fn settle_undone_on(conn: &Connection, retired: i64) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE section_history SET quiet = 1 WHERE id = ?1",
        [retired],
    )?;
    let key: Option<String> = conn.query_row(
        "SELECT run_key FROM section_history WHERE id = ?1",
        [retired],
        |row| row.get(0),
    )?;
    let Some(key) = key else {
        return Ok(());
    };
    let counts = super::identity::SectionChangeCounts::from_ledger(
        conn,
        &crate::persistence::job_runs::RunKey::from_stored(key.clone()),
    )?;
    let finished: Option<i64> = conn
        .query_row(
            "SELECT finished_at FROM job_run_log WHERE run_key = ?1",
            [&key],
            |row| row.get(0),
        )
        .optional()?;
    let Some(finished) = finished else {
        return Ok(());
    };
    conn.execute(
        "UPDATE job_run_log SET added = ?2, changed = ?3, retired = ?4 WHERE run_key = ?1",
        params![key, counts.added, counts.changed, counts.retired],
    )?;
    conn.execute(
        "UPDATE job_runs SET added = ?3, changed = ?4, retired = ?5
         WHERE job = (SELECT job FROM job_run_log WHERE run_key = ?1) AND finished_at = ?2",
        params![key, finished, counts.added, counts.changed, counts.retired],
    )?;
    Ok(())
}

/// Whether a detector's re-cut left the ground as the last told line had it.
/// The new line is compared with the line of the newest told row, so small
/// drifts add up until one is told, and a row that names no such line is
/// compared with the line the change replaced. A line that cannot be
/// compared is told.
fn is_quiet_recut(conn: &Connection, draft: &DraftMarks<'_>, told_version: Option<i64>) -> bool {
    let (section_id, kind, actor, version, lines) = *draft;
    if kind != "recut" || actor != Actor::Detector || version.is_none() {
        return false;
    }
    let Some((replaced, after)) = lines else {
        return false;
    };
    let told_line = told_version.and_then(|version| told_line_at(conn, section_id, version));
    let reference = told_line.as_deref().unwrap_or(replaced);
    !moved_enough(reference, after)
}

/// The line a reader compares the next version of `section_id` with: the line
/// of the newest told row that names a version. `None` when no such row names
/// a line that reads.
pub(crate) fn told_line_on(conn: &Connection, section_id: &str) -> Option<Vec<GpsPoint>> {
    let version = newest_told_version_on(conn, section_id, None).ok()??;
    told_line_at(conn, section_id, version)
}

fn told_line_at(conn: &Connection, section_id: &str, version: i64) -> Option<Vec<GpsPoint>> {
    super::history::pooled::section_geometry_version(conn, section_id, version)
        .map(|(line, _)| line)
        .filter(|line| line.len() >= 2)
}

/// Whether `after` is told against `reference`: the shared ground moved
/// [`TOLD_SIDEWAYS_METRES`] at the 95th percentile, or an end moved
/// [`TOLD_END_METRES`]. The ends are matched in whichever direction fits, so
/// a reversal alone moves nothing.
pub(crate) fn moved_enough(reference: &[GpsPoint], after: &[GpsPoint]) -> bool {
    use tracematch::geo_utils::haversine_distance as gap;
    if reference.len() < 2 || after.len() < 2 {
        return true;
    }
    let Some(sideways) = tracematch::sections::sideways_offset(after, reference, 0.95) else {
        return true;
    };
    if sideways >= TOLD_SIDEWAYS_METRES {
        return true;
    }
    let (a0, a1) = (&after[0], &after[after.len() - 1]);
    let (r0, r1) = (&reference[0], &reference[reference.len() - 1]);
    let same = gap(a0, r0).max(gap(a1, r1));
    let reversed = gap(a0, r1).max(gap(a1, r0));
    same.min(reversed) >= TOLD_END_METRES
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
    /// row of the section dated at or before it, since one pass writes both in
    /// the same second. The restore places a record's rows in their order, so
    /// the told row the record named comes first.
    fn before_version_on(&self, conn: &Connection) -> rusqlite::Result<Option<i64>> {
        if !self.named_before {
            return Ok(None);
        }
        newest_told_version_on(conn, self.section_id, Some(self.at))
    }
}

/// Whether the section's ledger already holds a row a record carries. The
/// keys an upgrade fills on an older row (its measure and its judged `around`
/// list) are left out of the comparison, so a backup taken before the upgrade
/// adds no second row beside the filled one.
pub(crate) fn holds_carried_on(
    conn: &Connection,
    section_id: &str,
    at: &str,
    kind: &str,
    details: Option<&str>,
    geometry_version: Option<i64>,
) -> rusqlite::Result<bool> {
    conn.prepare_cached(
        "SELECT EXISTS(SELECT 1 FROM section_history
             WHERE section_id = ?1 AND at = ?2 AND kind = ?3 AND geometry_version IS ?5
               AND (details IS ?4 OR CASE
                   WHEN NOT json_valid(details) OR NOT json_valid(?4) THEN 0
                   ELSE json_remove(details, '$.measured', '$.around', '$.around_judged',
                                    '$.around_unproven')
                      = json_remove(?4, '$.measured', '$.around', '$.around_judged',
                                    '$.around_unproven')
               END))",
    )?
    .query_row(
        params![section_id, at, kind, details, geometry_version],
        |row| row.get(0),
    )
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
           AND (?2 IS NULL OR at <= ?2)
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

    use super::moved_enough;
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
            away_steps: None,
        };
        engine.sections = vec![shorter.into()];
        engine.save_sections_with_events(&[recut]).expect("re-cut");
    }

    /// Scenario: a section formed from two activities is re-cut to its first
    /// half, one of them gone from it and a third on it, with every start
    /// dated.
    /// Expected behaviour: the formed row counts nothing before and two
    /// after, the re-cut row counts both sides, lists the activity that
    /// joined and the one that left with their counts and starts as
    /// integers, and each row names the arrival it came with.
    #[test]
    fn a_recut_row_counts_both_sides_and_names_who_joined_and_left() {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, id) = formed(&dir);
        for (i, aid) in ["a-1", "a-2", "a-3"].iter().enumerate() {
            engine
                .db
                .execute(
                    "UPDATE activities SET start_date = ?1 WHERE id = ?2",
                    rusqlite::params![1_700_000_000 + i as i64 * 86_400, aid],
                )
                .expect("date");
        }
        let mut shorter = cut(line_at(46.0, 20), &["a-2", "a-3"]);
        shorter.id = id.clone();
        let recut = crate::persistence::sections::identity::SectionLifecycleEvent {
            real_id: id.clone(),
            kind: "recut",
            details: None,
            geometry: Some(shorter.polyline.clone()),
            reference: Some(("a-2".to_string(), 0, 19, false)),
            away_steps: None,
        };
        engine.sections = vec![shorter.into()];
        engine.save_sections_with_events(&[recut]).expect("re-cut");

        let row = |kind: &str| -> (serde_json::Value, Option<String>) {
            let (details, batch): (String, Option<String>) = engine
                .db
                .query_row(
                    "SELECT details, batch FROM section_history
                     WHERE section_id = ? AND kind = ? ORDER BY id DESC LIMIT 1",
                    [&id, kind],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .expect("the row");
            (serde_json::from_str(&details).expect("details"), batch)
        };
        let (formed, formed_batch) = row("formed");
        assert_eq!(
            (&formed["activities_before"], &formed["activities_after"]),
            (&0.into(), &2.into()),
            "{formed}"
        );
        assert_eq!(formed_batch.as_deref(), Some("arrival"));

        let (recut, recut_batch) = row("recut");
        for (key, value) in [
            ("activities_before", 2),
            ("activities_after", 2),
            ("visits_before", 2),
            ("visits_after", 2),
            ("joined_count", 1),
            ("left_count", 1),
            ("joined_first_start", 1_700_172_800),
            ("left_last_start", 1_700_000_000),
        ] {
            assert_eq!(recut[key], value, "{key}: {recut}");
        }
        assert_eq!(recut["joined"], serde_json::json!(["a-3"]), "{recut}");
        assert_eq!(recut["left"], serde_json::json!(["a-1"]), "{recut}");
        assert_eq!(recut_batch.as_deref(), Some("arrival"));
    }

    /// `n` points running north from `lat`, `east_m` metres to the east.
    fn shifted(lat: f64, n: u32, east_m: f64) -> Vec<GpsPoint> {
        let lng = 7.0 + east_m / (111_194.9 * lat.to_radians().cos());
        (0..n)
            .map(|i| GpsPoint::new(lat + f64::from(i) * 0.000_1, lng))
            .collect()
    }

    /// Scenario: a re-cut redraws the ground a few metres aside, four small
    /// drifts follow, then a real move, a far end and an extension.
    /// Expected behaviour: the small redraw is quiet, the drifts add up and
    /// are told once they pass 25 m, and the three real moves are told.
    #[test]
    fn a_redraw_is_told_only_when_the_ground_or_an_end_moved_enough() {
        let base = line_at(46.0, 200);
        assert!(!moved_enough(&base, &shifted(46.0, 200, 6.0)), "6 m aside");
        let drift: Vec<bool> = (1..=4)
            .map(|step| moved_enough(&base, &shifted(46.0, 200, 8.0 * f64::from(step))))
            .collect();
        assert_eq!(drift, [false, false, false, true], "8 m drifts add up");
        assert!(moved_enough(&base, &shifted(46.0, 200, 30.0)), "30 m aside");
        assert!(
            moved_enough(&base, &line_at(46.0, 200)[..140]),
            "end 60 m+ in"
        );
        assert!(moved_enough(&base, &line_at(46.0, 250)), "25 % longer");
        let mut backwards = base.clone();
        backwards.reverse();
        assert!(
            !moved_enough(&base, &backwards),
            "a reversal alone is quiet"
        );
    }

    /// Scenario: a detect adopts a line outright, 6 m aside with the same
    /// ends, after a formed row.
    /// Expected behaviour: the adoption's row is stored quiet.
    #[test]
    fn an_adoption_of_ground_that_did_not_move_is_stored_quiet() {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, id) = formed(&dir);
        let mut aside = cut(shifted(46.0, 40, 6.0), &["a-2", "a-1", "a-3"]);
        aside.id = id.clone();
        aside.representative_activity_id = "a-2".to_string();
        engine.sections = vec![aside.into()];
        engine.save_sections_with_events(&[]).expect("adopt");
        let quiet: Vec<bool> = engine
            .db
            .prepare("SELECT quiet FROM section_history WHERE section_id = ? AND kind = 'recut'")
            .expect("prepare")
            .query_map([&id], |row| row.get(0))
            .expect("query")
            .collect::<rusqlite::Result<_>>()
            .expect("rows");
        assert_eq!(quiet, [true]);
        let told = engine.recent_section_changes(30);
        assert!(
            told.iter().all(|change| change.kind != "recut"),
            "a quiet row is not a recent change: {told:?}"
        );
    }

    /// Retire the section as a detect does, then bring it back `away` arrivals
    /// later on `line`. Returns the told kinds, oldest first, and the retired
    /// count the earlier run recorded.
    fn retired_then_back(away: u64, line: Vec<GpsPoint>) -> (Vec<String>, u32) {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, id) = formed(&dir);
        let event = |kind: &'static str, geometry, away_steps| {
            crate::persistence::sections::identity::SectionLifecycleEvent {
                real_id: id.clone(),
                kind,
                details: None,
                geometry,
                reference: geometry_reference(&id),
                away_steps,
            }
        };
        engine
            .save_sections_with_events(&[event("dissolved", None, None)])
            .expect("retire");
        engine
            .db
            .execute(
                "UPDATE section_history SET run_key = 'earlier' WHERE kind = 'dissolved'",
                [],
            )
            .expect("key");
        engine
            .db
            .execute(
                "INSERT INTO job_run_log (job, finished_at, outcome, retired, run_key)
                 VALUES ('detection', 1, 'complete', 1, 'earlier')",
                [],
            )
            .expect("run");
        let mut back = cut(line, &["a-1", "a-2"]);
        back.id = id.clone();
        let geometry = Some(back.polyline.clone());
        engine.sections = vec![back.into()];
        engine
            .save_sections_with_events(&[event("restored", geometry, Some(away))])
            .expect("restore");
        let told = engine
            .db
            .prepare(
                "SELECT kind FROM section_history
                 WHERE section_id = ? AND quiet = 0 AND kind IN ('dissolved', 'restored')
                 ORDER BY id",
            )
            .expect("prepare")
            .query_map([&id], |row| row.get(0))
            .expect("query")
            .collect::<rusqlite::Result<_>>()
            .expect("rows");
        let retired = engine
            .db
            .query_row(
                "SELECT retired FROM job_run_log WHERE run_key = 'earlier'",
                [],
                |row| row.get(0),
            )
            .expect("count");
        (told, retired)
    }

    fn geometry_reference(_id: &str) -> Option<(String, u32, u32, bool)> {
        Some(("a-1".to_string(), 0, 39, false))
    }

    /// Scenario: a section is retired and cut again on the same ground two
    /// arrivals later.
    /// Expected behaviour: neither row is told, and the run that retired it
    /// counts no retirement. Twelve arrivals later, or on ground that moved
    /// past the told bar, both rows are told and the run keeps its count.
    #[test]
    fn a_section_back_within_ten_arrivals_undoes_its_retirement() {
        let same = line_at(46.0, 40);
        assert_eq!(retired_then_back(2, same.clone()), (vec![], 0));
        assert_eq!(
            retired_then_back(10, same.clone()),
            (vec![], 0),
            "ten is still near"
        );
        let told = vec!["dissolved".to_string(), "restored".to_string()];
        assert_eq!(retired_then_back(12, same), (told.clone(), 1));
        assert_eq!(
            retired_then_back(2, shifted(46.0, 40, 40.0)),
            (told, 1),
            "ground that moved past the bar is a told return"
        );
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

    /// Scenario: an upgrade measured an old re-cut and judged its list, and a
    /// backup taken before the upgrade is restored onto the library.
    /// Expected behaviour: the backup's row is found as the one held, and a
    /// row that differs in anything else is not.
    #[test]
    fn a_held_row_is_found_whatever_the_upgrade_filled_on_it() {
        let conn = rusqlite::Connection::open_in_memory().expect("open");
        conn.execute_batch(
            "CREATE TABLE section_history (id INTEGER PRIMARY KEY, section_id TEXT,
                 at TEXT, kind TEXT, details TEXT, geometry_version INTEGER);
             INSERT INTO section_history (section_id, at, kind, details, geometry_version)
             VALUES ('s1', '2026-01-02 00:00:00', 'recut',
                     '{\"reason\":\"drift\",\"around\":[],\"measured\":{\"length_after\":600.0},\"around_judged\":true}',
                     2);",
        )
        .expect("seed");
        let holds = |details: Option<&str>| {
            super::holds_carried_on(
                &conn,
                "s1",
                "2026-01-02 00:00:00",
                "recut",
                details,
                Some(2),
            )
            .expect("read")
        };
        assert!(holds(Some(r#"{"reason":"drift","around":["ride-a"]}"#)));
        assert!(!holds(Some(r#"{"reason":"split","around":["ride-a"]}"#)));
        assert!(!holds(None));
        assert!(!holds(Some("not json")));
    }
}
