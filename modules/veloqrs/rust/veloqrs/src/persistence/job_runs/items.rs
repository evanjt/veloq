//! The items a run names: what each is, the rows written for them and the reads of a run's list.

use super::*;

/// The most items a run keeps for each role. Its counts stay the true totals.
pub const ITEMS_PER_ROLE: usize = 500;

/// What a run did with one item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum RunItemRole {
    /// It arrived to start the run, as a notice of a new activity does.
    Trigger,
    Added,
    Changed,
    Removed,
    Failed,
    /// The run passed over it, for the reason it gives.
    Skipped,
}

impl RunItemRole {
    pub(crate) const ALL: [Self; 6] = [
        Self::Trigger,
        Self::Added,
        Self::Changed,
        Self::Removed,
        Self::Failed,
        Self::Skipped,
    ];

    pub fn token(self) -> &'static str {
        match self {
            Self::Trigger => "trigger",
            Self::Added => "added",
            Self::Changed => "changed",
            Self::Removed => "removed",
            Self::Failed => "failed",
            Self::Skipped => "skipped",
        }
    }

    /// The role a stored token names, `None` for one this build does not know.
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|role| role.token() == token)
    }
}

/// What kind of thing a run touched.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum RunItemKind {
    /// A stored activity, by its key.
    Activity,
    Section,
    /// A file, by its name.
    File,
    /// A recording made on the phone.
    Recording,
    /// A month, as `YYYY-MM`.
    Month,
    /// An import of a collection.
    Import,
    /// An index the library keeps.
    Index,
}

impl RunItemKind {
    pub(crate) const ALL: [Self; 7] = [
        Self::Activity,
        Self::Section,
        Self::File,
        Self::Recording,
        Self::Month,
        Self::Import,
        Self::Index,
    ];

    pub fn token(self) -> &'static str {
        match self {
            Self::Activity => "activity",
            Self::Section => "section",
            Self::File => "file",
            Self::Recording => "recording",
            Self::Month => "month",
            Self::Import => "import",
            Self::Index => "index",
        }
    }

    /// The kind a stored token names, `None` for one this build does not know.
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.token() == token)
    }
}

/// One item a run touched, as the run names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunItem {
    pub role: RunItemRole,
    pub kind: RunItemKind,
    /// The item's own id: an activity's key, a file's name.
    pub id: String,
    /// The part of the item the row is about, empty for the whole item, so one
    /// activity can appear once for each part a run repaired.
    pub detail: String,
    /// What the item was called when the run touched it, shown only when the
    /// library no longer opens it.
    pub label: Option<String>,
    /// Why it failed or was skipped, as the token of a run's end
    /// ([`FfiRunEnd::token`]), so the app words it in the athlete's language.
    pub reason: Option<String>,
}

impl RunItem {
    pub fn new(role: RunItemRole, kind: RunItemKind, id: impl Into<String>) -> Self {
        Self {
            role,
            kind,
            id: id.into(),
            detail: String::new(),
            label: None,
            reason: None,
        }
    }

    pub fn activity(role: RunItemRole, id: impl Into<String>) -> Self {
        Self::new(role, RunItemKind::Activity, id)
    }

    #[must_use]
    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = detail.into();
        self
    }

    #[must_use]
    pub fn with_label(mut self, label: impl Into<String>) -> Self {
        self.label = Some(label.into());
        self
    }

    #[must_use]
    pub fn with_reason(mut self, reason: impl Into<String>) -> Self {
        self.reason = Some(reason.into());
        self
    }

    /// Whether a ledger already holds this change under the run's key. The
    /// section ledger keeps every section a run added, changed or removed, so
    /// a second copy here could only disagree with it. The recount rewrites
    /// a section's rows and writes nothing to that ledger, so its sections
    /// are named here.
    pub(super) fn ledger_holds(&self, job: BackgroundJob) -> bool {
        job != BackgroundJob::PassRecount
            && self.kind == RunItemKind::Section
            && matches!(
                self.role,
                RunItemRole::Added | RunItemRole::Changed | RunItemRole::Removed
            )
    }
}

/// Drop every past run's item naming the activity `id`, inside the caller's
/// removal: a run's list keeps nothing the athlete has let go.
pub(crate) fn forget_activity_items(conn: &Connection, id: &str) -> SqlResult<()> {
    conn.prepare_cached("DELETE FROM job_run_items WHERE item_kind = ?1 AND item_id = ?2")?
        .execute(params![RunItemKind::Activity.token(), id])?;
    Ok(())
}

/// One item of a past run, as the reader resolves it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunItemRead {
    pub role: RunItemRole,
    pub kind: RunItemKind,
    /// The id the run named.
    pub id: String,
    pub detail: String,
    /// The key the item opens under now, the one a merge moved it to, `None`
    /// when the library no longer holds it.
    pub opens: Option<String>,
    /// The library's name for it, else the label the run kept.
    pub name: Option<String>,
    pub reason: Option<String>,
}

/// What one past run touched.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunItems {
    /// Items that arrived to start the run.
    /// Unit: count.
    pub arrived: u32,
    /// Items the run passed over.
    /// Unit: count.
    pub skipped: u32,
    /// The kept items, by role, kind and id.
    pub items: Vec<RunItemRead>,
}

/// What the run with history id `entry_id` touched. `None` when the history no
/// longer holds the run or it recorded no items, every run from before items
/// were kept included. An item this build does not know, written by a newer
/// one, is left out.
pub fn job_run_items(conn: &Connection, entry_id: i64) -> SqlResult<Option<RunItems>> {
    use rusqlite::OptionalExtension;
    let found: Option<(Option<String>, Option<u32>, Option<u32>)> = conn
        .prepare_cached("SELECT run_key, arrived, skipped FROM job_run_log WHERE id = ?1")?
        .query_row([entry_id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .optional()?;
    let Some((Some(key), Some(arrived), Some(skipped))) = found else {
        return Ok(None);
    };
    let mut stmt = conn.prepare_cached(
        "SELECT role, item_kind, item_id, detail, label, reason
         FROM job_run_items WHERE run_key = ?1
         ORDER BY role, item_kind, item_id, detail",
    )?;
    let stored = stmt
        .query_map([key], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let mut items = Vec::with_capacity(stored.len());
    for (role, kind, id, detail, label, reason) in stored {
        let (Some(role), Some(kind)) = (
            RunItemRole::from_token(&role),
            RunItemKind::from_token(&kind),
        ) else {
            log::warn!("veloqrs: [job_runs] Skipping a run item {role} {kind}");
            continue;
        };
        let (opens, name) = match kind {
            RunItemKind::Activity => match opened_activity(conn, &id)? {
                Some((key, name)) => (Some(key), name.or(label)),
                None => (None, label),
            },
            _ => (None, label),
        };
        items.push(RunItemRead {
            role,
            kind,
            id,
            detail,
            opens,
            name,
            reason,
        });
    }
    items.sort_by(|a, b| {
        (a.role, a.kind, &a.id, &a.detail).cmp(&(b.role, b.kind, &b.id, &b.detail))
    });
    Ok(Some(RunItems {
        arrived,
        skipped,
        items,
    }))
}

impl RunItemRole {
    /// The role as the app reads a group by.
    pub(crate) fn ffi(self) -> crate::FfiRunRole {
        match self {
            Self::Trigger => crate::FfiRunRole::Trigger,
            Self::Added => crate::FfiRunRole::Added,
            Self::Changed => crate::FfiRunRole::Changed,
            Self::Removed => crate::FfiRunRole::Removed,
            Self::Failed => crate::FfiRunRole::Failed,
            Self::Skipped => crate::FfiRunRole::Skipped,
        }
    }

    pub(crate) fn of_ffi(role: crate::FfiRunRole) -> Self {
        match role {
            crate::FfiRunRole::Trigger => Self::Trigger,
            crate::FfiRunRole::Added => Self::Added,
            crate::FfiRunRole::Changed => Self::Changed,
            crate::FfiRunRole::Removed => Self::Removed,
            crate::FfiRunRole::Failed => Self::Failed,
            crate::FfiRunRole::Skipped => Self::Skipped,
        }
    }
}

impl RunItemKind {
    /// The kind as the app reads a group by.
    pub(crate) fn ffi(self) -> crate::FfiRunThing {
        match self {
            Self::Activity => crate::FfiRunThing::Activity,
            Self::Section => crate::FfiRunThing::Section,
            Self::File => crate::FfiRunThing::File,
            Self::Recording => crate::FfiRunThing::Recording,
            Self::Month => crate::FfiRunThing::Month,
            Self::Import => crate::FfiRunThing::Import,
            Self::Index => crate::FfiRunThing::Index,
        }
    }

    /// The kind the items table holds a thing under, `None` for a route,
    /// which only its ledger names.
    pub(crate) fn of_ffi(thing: crate::FfiRunThing) -> Option<Self> {
        Some(match thing {
            crate::FfiRunThing::Activity => Self::Activity,
            crate::FfiRunThing::Section => Self::Section,
            crate::FfiRunThing::File => Self::File,
            crate::FfiRunThing::Recording => Self::Recording,
            crate::FfiRunThing::Month => Self::Month,
            crate::FfiRunThing::Import => Self::Import,
            crate::FfiRunThing::Index => Self::Index,
            crate::FfiRunThing::Route => return None,
        })
    }
}

/// A run that kept what it touched: its key, and how many items arrived to
/// start it and how many it passed over, counted before the list was capped.
pub(crate) struct RecordedRun {
    pub(crate) key: String,
    pub(crate) arrived: u32,
    pub(crate) skipped: u32,
}

/// The history run `entry_id` when it kept what it touched, `None` for a run
/// that did not, every run from before items were kept included.
pub(crate) fn recorded_run(conn: &Connection, entry_id: i64) -> SqlResult<Option<RecordedRun>> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(
        "SELECT run_key, arrived, skipped FROM job_run_log
         WHERE id = ?1 AND run_key IS NOT NULL AND arrived IS NOT NULL",
    )?
    .query_row([entry_id], |row| {
        Ok(RecordedRun {
            key: row.get(0)?,
            arrived: row.get(1)?,
            skipped: row.get::<_, Option<u32>>(2)?.unwrap_or_default(),
        })
    })
    .optional()
}

/// How many items the run under `key` keeps of each role and kind, in role
/// then kind order. A role and kind this build does not know is left out.
pub(crate) fn run_item_counts(
    conn: &Connection,
    key: &str,
) -> SqlResult<Vec<(RunItemRole, RunItemKind, u32)>> {
    let mut stmt = conn.prepare_cached(
        "SELECT role, item_kind, COUNT(*) FROM job_run_items
         WHERE run_key = ?1 GROUP BY role, item_kind",
    )?;
    let rows = stmt.query_map([key], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, u32>(2)?,
        ))
    })?;
    let mut counts = Vec::new();
    for row in rows {
        let (role, kind, count) = row?;
        if let (Some(role), Some(kind)) = (
            RunItemRole::from_token(&role),
            RunItemKind::from_token(&kind),
        ) {
            counts.push((role, kind, count));
        }
    }
    counts.sort();
    Ok(counts)
}

/// The run's items of one role and kind, by id, `limit` of them after the
/// first `offset`, each named and opened as the library holds it now. An
/// activity, a section or a recording the library no longer holds reads its
/// kept label and opens nothing. A month, a file, an import and an index have
/// no page.
/// The activities a run changed: its kept items, each with the figures its
/// history rows say changed, then the activities only those rows name. The
/// parameters are those of the plain read, whose first three it ignores past
/// the key.
const CHANGED_ACTIVITY_ROWS: &str = "
    WITH figures AS (
        SELECT activity_id, group_concat(field, ', ') AS fields FROM (
            SELECT DISTINCT activity_id, field FROM activity_history
            WHERE run_key = ?1 AND event = 'figure_changed' AND field IS NOT NULL
            ORDER BY activity_id, field)
        GROUP BY activity_id)
    SELECT item_id, CASE WHEN detail = '' THEN COALESCE(fields, '') ELSE detail END,
           label, reason
    FROM (
        SELECT i.item_id, i.detail, i.label, i.reason, f.fields
        FROM job_run_items i LEFT JOIN figures f ON f.activity_id = i.item_id
        WHERE i.run_key = ?1 AND i.role = ?2 AND i.item_kind = ?3
        UNION ALL
        SELECT f.activity_id, '', NULL, NULL, f.fields FROM figures f
        WHERE NOT EXISTS (SELECT 1 FROM job_run_items i
                          WHERE i.run_key = ?1 AND i.role = ?2 AND i.item_kind = ?3
                            AND i.item_id = f.activity_id))
    ORDER BY item_id, detail LIMIT ?4 OFFSET ?5";

/// How many activities only the run's figure rows name, past its kept items.
pub(crate) fn run_figure_only_count(conn: &Connection, key: &str) -> SqlResult<u32> {
    conn.prepare_cached(
        "SELECT COUNT(DISTINCT h.activity_id) FROM activity_history h
         WHERE h.run_key = ?1 AND h.event = 'figure_changed'
           AND NOT EXISTS (SELECT 1 FROM job_run_items i
                           WHERE i.run_key = ?1 AND i.role = 'changed'
                             AND i.item_kind = 'activity' AND i.item_id = h.activity_id)",
    )?
    .query_row([key], |row| row.get(0))
}

pub(crate) fn run_item_rows(
    conn: &Connection,
    key: &str,
    role: RunItemRole,
    kind: RunItemKind,
    offset: u32,
    limit: u32,
) -> SqlResult<Vec<crate::FfiRunRow>> {
    use rusqlite::OptionalExtension;
    // The activities a run changed also carry the figures its history rows
    // name, and an activity only those rows name is listed too.
    let sql = if (role, kind) == (RunItemRole::Changed, RunItemKind::Activity) {
        CHANGED_ACTIVITY_ROWS
    } else {
        "SELECT item_id, detail, label, reason FROM job_run_items
         WHERE run_key = ?1 AND role = ?2 AND item_kind = ?3
         ORDER BY item_id, detail LIMIT ?4 OFFSET ?5"
    };
    let stored: Vec<(String, String, Option<String>, Option<String>)> = conn
        .prepare_cached(sql)?
        .query_map(
            params![key, role.token(), kind.token(), limit, offset],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )?
        .collect::<SqlResult<_>>()?;
    let section_names = if kind == RunItemKind::Section {
        let ids: Vec<&str> = stored.iter().map(|row| row.0.as_str()).collect();
        super::super::sections::named::pooled::overlay_names_for(conn, &ids)
    } else {
        std::collections::BTreeMap::new()
    };
    let mut rows = Vec::with_capacity(stored.len());
    for (id, detail, label, reason) in stored {
        let (opens, name) = match kind {
            RunItemKind::Activity => match opened_activity(conn, &id)? {
                Some((key, name)) => (Some(key), name.or(label)),
                None => (None, label),
            },
            RunItemKind::Section => {
                let held: Option<(String, Option<String>)> = conn
                    .prepare_cached("SELECT section_type, name FROM sections WHERE id = ?1")?
                    .query_row([&id], |row| Ok((row.get(0)?, row.get(1)?)))
                    .optional()?;
                match held {
                    Some((section_type, name)) => {
                        let overlay = section_names.get(&id).cloned();
                        let name = if section_type == "auto" {
                            overlay.or(name)
                        } else {
                            name.or(overlay)
                        };
                        (Some(id.clone()), name.or(label))
                    }
                    None => (None, label),
                }
            }
            RunItemKind::Recording => {
                let held: Option<String> = conn
                    .prepare_cached("SELECT name FROM recordings WHERE id = ?1")?
                    .query_row([&id], |row| row.get(0))
                    .optional()?;
                match held {
                    Some(name) => (
                        Some(id.clone()),
                        Some(name).filter(|name| !name.is_empty()).or(label),
                    ),
                    None => (None, label),
                }
            }
            _ => (None, label),
        };
        rows.push(crate::FfiRunRow {
            id,
            opens,
            name,
            detail,
            reason: reason.as_deref().and_then(FfiRunEnd::from_token),
            section_change: None,
            route_change: None,
        });
    }
    Ok(rows)
}

/// The run's failed items under `key`, each reason with how many items it
/// names, largest first. An item failed for a reason that is no error of its
/// own, such as giving up after its tries, reads as another cause.
pub(crate) fn run_failures(
    conn: &Connection,
    key: &str,
) -> SqlResult<Vec<super::super::job_failures::FfiJobFailureCount>> {
    use super::super::job_failures::{FfiJobFailureCount, FfiJobFailureReason as R};
    let mut stmt = conn.prepare_cached(
        "SELECT reason, COUNT(DISTINCT item_kind || ':' || item_id) FROM job_run_items
         WHERE run_key = ?1 AND role = ?2 GROUP BY reason",
    )?;
    let rows = stmt.query_map(params![key, RunItemRole::Failed.token()], |row| {
        Ok((row.get::<_, Option<String>>(0)?, row.get::<_, u32>(1)?))
    })?;
    let mut by_reason = std::collections::BTreeMap::<R, u32>::new();
    for row in rows {
        let (token, count) = row?;
        let reason = match token.as_deref().and_then(FfiRunEnd::from_token) {
            Some(FfiRunEnd::Error { reason }) => reason,
            Some(FfiRunEnd::Offline) => R::Offline,
            Some(FfiRunEnd::ServerWait) => R::ServerRefused,
            _ => R::Other,
        };
        *by_reason.entry(reason).or_default() += count;
    }
    let mut failures: Vec<FfiJobFailureCount> = by_reason
        .into_iter()
        .map(|(reason, activities)| FfiJobFailureCount { reason, activities })
        .collect();
    failures.sort_by(|a, b| {
        b.activities
            .cmp(&a.activities)
            .then(a.reason.cmp(&b.reason))
    });
    Ok(failures)
}

/// The key an activity opens under and the library's name for it, `None`
/// when nothing is stored under the id or the key a merge moved it to.
fn opened_activity(conn: &Connection, id: &str) -> SqlResult<Option<(String, Option<String>)>> {
    use rusqlite::OptionalExtension;
    let held = |key: &str| -> SqlResult<bool> {
        conn.prepare_cached("SELECT 1 FROM activity_bodies WHERE activity_id = ?1")?
            .query_row([key], |_| Ok(()))
            .optional()
            .map(|found| found.is_some())
    };
    let key = if held(id)? {
        id.to_string()
    } else {
        let key = super::super::ride_sources::stored_key(conn, id)?;
        if key == id || !held(&key)? {
            return Ok(None);
        }
        key
    };
    let name: Option<String> = conn
        .prepare_cached("SELECT name FROM activity_metrics WHERE activity_id = ?1")?
        .query_row([&key], |row| row.get(0))
        .optional()?
        .flatten();
    Ok(Some((key, name.filter(|name| !name.is_empty()))))
}
