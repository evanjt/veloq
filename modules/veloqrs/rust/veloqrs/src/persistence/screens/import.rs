//! The import preview's screen read: what importing a scanned collection
//! would do, from the entries the scan recorded.

use crate::ffi_types::{
    FfiImportAddition, FfiImportCalendarMonth, FfiImportClass, FfiImportEntriesPage,
    FfiImportFailureGroup, FfiImportFilter, FfiImportFilterKind, FfiImportHalt,
    FfiImportListedEntry, FfiImportMonth, FfiImportOutcomeFilter, FfiImportPeriod, FfiImportReason,
    FfiImportRefusal, FfiImportResult, FfiImportResultEntry, FfiImportRunState, FfiImportSport,
    FfiImportSummary, FfiImportTotals, FfiImportYear,
};
use crate::held_ride;
use crate::persistence::import_runs::{self, Class, Refusal, RunState};
use rusqlite::{Connection, Result as SqlResult, params_from_iter, types::Value};

/// The most file names a refusal row carries.
const NAMES_PER_REASON: i64 = 3;

/// The refused classes, which a refusal row is read for.
const REFUSED: [(Class, FfiImportClass); 3] = [
    (Class::NotActivity, FfiImportClass::NotActivity),
    (Class::Unsupported, FfiImportClass::Unsupported),
    (Class::Unreadable, FfiImportClass::Unreadable),
];

impl FfiImportSummary {
    /// What importing the scanned run `run_id` would do. `None` when there is
    /// no such run or it could not be read.
    pub(crate) fn read(conn: &Connection, run_id: i64) -> Option<Self> {
        summarise(conn, run_id)
            .map_err(|e| log::warn!("veloqrs: [import] the summary was not read: {e}"))
            .ok()?
    }
}

fn summarise(conn: &Connection, run_id: i64) -> SqlResult<Option<FfiImportSummary>> {
    let Some(run) = import_runs::run(conn, run_id)? else {
        return Ok(None);
    };
    let span = import_runs::class_span(conn, run_id, Class::New)?;
    let possible_duplicates = possible_duplicates(conn, run_id)?;
    let (distance, elapsed) = conn.query_row(
        "SELECT coalesce(sum(distance_m), 0.0), coalesce(sum(elapsed_s), 0)
         FROM import_entries WHERE run_id = ?1 AND class = 'new' AND copy_of IS NULL",
        [run_id],
        |row| Ok((row.get::<_, f64>(0)?, row.get::<_, f64>(1)?)),
    )?;
    let (years, undated) = calendar(conn, run_id)?;
    Ok(Some(FfiImportSummary {
        run_id: u32::try_from(run.id).unwrap_or(u32::MAX),
        confirmed: !matches!(run.state, RunState::Scanning | RunState::Previewed),
        totals: FfiImportTotals::from(import_runs::class_counts(conn, run_id)?),
        possible_duplicates,
        first_start: span.first_start.map(|at| at as f64),
        last_start: span.last_start.map(|at| at as f64),
        distance,
        elapsed,
        sports: span
            .sports
            .into_iter()
            .map(|(sport, count)| FfiImportSport { sport, count })
            .collect(),
        years,
        undated,
        refusals: refusals(conn, run_id)?,
        wellness_days: run.wellness_found,
    }))
}

/// Add one class's count to a period.
fn add(period: &mut FfiImportPeriod, class: &str, n: u32) {
    match class {
        "new" => period.new += n,
        "enhances" => period.enhances += n,
        "held" => period.held += n,
        _ => {}
    }
}

/// The new, enhancing and held entries by the calendar year and month of the
/// ride's wall-clock start, newest first, and those with no start.
fn calendar(conn: &Connection, run_id: i64) -> SqlResult<(Vec<FfiImportYear>, FfiImportPeriod)> {
    let mut stmt = conn.prepare_cached(
        "SELECT CAST(strftime('%Y', coalesce(start_local, start_utc), 'unixepoch') AS INTEGER),
                CAST(strftime('%m', coalesce(start_local, start_utc), 'unixepoch') AS INTEGER),
                class, count(*)
         FROM import_entries
         WHERE run_id = ?1 AND class IN ('new', 'enhances', 'held') AND copy_of IS NULL
         GROUP BY 1, 2, class
         ORDER BY 1 DESC, 2 DESC",
    )?;
    let mut rows = stmt.query([run_id])?;
    let mut years: Vec<FfiImportYear> = Vec::new();
    let mut undated = FfiImportPeriod::default();
    while let Some(row) = rows.next()? {
        let year: Option<u32> = row.get(0)?;
        let month: Option<u32> = row.get(1)?;
        let class: String = row.get(2)?;
        let n: u32 = row.get(3)?;
        let (Some(year), Some(month)) = (year, month) else {
            add(&mut undated, &class, n);
            continue;
        };
        if years.last().is_none_or(|y| y.year != year) {
            years.push(FfiImportYear {
                year,
                counts: FfiImportPeriod::default(),
                months: Vec::new(),
            });
        }
        let Some(year) = years.last_mut() else {
            continue;
        };
        add(&mut year.counts, &class, n);
        if year.months.last().is_none_or(|m| m.month != month) {
            year.months.push(FfiImportMonth {
                month,
                counts: FfiImportPeriod::default(),
            });
        }
        if let Some(month) = year.months.last_mut() {
            add(&mut month.counts, &class, n);
        }
    }
    Ok((years, undated))
}

/// The refused entries by class and reason, the commonest first, each with its
/// first few names.
fn refusals(conn: &Connection, run_id: i64) -> SqlResult<Vec<FfiImportRefusal>> {
    let mut groups = conn.prepare_cached(
        "SELECT class, reason_kind, count(*) FROM import_entries
         WHERE run_id = ?1 AND class IN ('not_activity', 'unsupported', 'unreadable')
           AND copy_of IS NULL
         GROUP BY class, reason_kind
         ORDER BY count(*) DESC, class, reason_kind",
    )?;
    let mut names = conn.prepare_cached(
        "SELECT path FROM import_entries
         WHERE run_id = ?1 AND class = ?2 AND reason_kind IS ?3 AND copy_of IS NULL
         ORDER BY idx LIMIT ?4",
    )?;
    let found = groups
        .query_map([run_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, u32>(2)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let mut out = Vec::with_capacity(found.len());
    for (token, reason, count) in found {
        let Some((class, kind)) = REFUSED.iter().find(|(class, _)| class.token() == token) else {
            continue;
        };
        let names = names
            .query_map(
                rusqlite::params![run_id, class.token(), reason, NAMES_PER_REASON],
                |row| row.get::<_, String>(0),
            )?
            .collect::<SqlResult<Vec<_>>>()?;
        out.push(FfiImportRefusal {
            kind: *kind,
            reason: refused_as(reason.as_deref()),
            count,
            names,
        });
    }
    Ok(out)
}

impl FfiImportResult {
    /// The most entries one page of a result carries.
    pub(crate) const MAX_PAGE: u32 = 500;

    /// What run `run_id` did, from the entries it has walked. `None` when
    /// there is no such run or it could not be read.
    pub(crate) fn read(conn: &Connection, run_id: i64) -> Option<Self> {
        result_of(conn, run_id)
            .map_err(|e| log::warn!("veloqrs: [import] the result was not read: {e}"))
            .ok()?
    }

    /// The `limit` entries of run `run_id` under `filter` from the `offset`th,
    /// at most [`Self::MAX_PAGE`]: stored rides and possible duplicates newest
    /// start first, the rest in the collection's order. `reason` narrows a
    /// failed page to one reason.
    pub(crate) fn page(
        conn: &Connection,
        run_id: i64,
        filter: FfiImportOutcomeFilter,
        reason: Option<FfiImportReason>,
        offset: u32,
        limit: u32,
    ) -> Vec<FfiImportResultEntry> {
        result_page(
            conn,
            run_id,
            filter,
            reason,
            offset,
            limit.min(Self::MAX_PAGE),
        )
        .map_err(|e| log::warn!("veloqrs: [import] the result page was not read: {e}"))
        .unwrap_or_default()
    }
}

/// The entry's start by its own recorded fact, else the file's.
const START: &str = "coalesce(e.start_utc, s.start_utc)";

fn result_of(conn: &Connection, run_id: i64) -> SqlResult<Option<FfiImportResult>> {
    let Some(run) = import_runs::run(conn, run_id)? else {
        return Ok(None);
    };
    let (first_start, last_start, distance, elapsed) = conn.query_row(
        &format!(
            "SELECT min({START}), max({START}),
                    coalesce(sum(e.distance_m), 0.0),
                    coalesce(sum(coalesce(e.elapsed_s, s.elapsed_s)), 0)
             FROM import_entries e LEFT JOIN import_seen s ON s.sha256 = e.sha256
             WHERE e.run_id = ?1 AND e.outcome IN ('stored', 'ambiguous')"
        ),
        [run_id],
        |row| {
            Ok((
                row.get::<_, Option<i64>>(0)?,
                row.get::<_, Option<i64>>(1)?,
                row.get::<_, f64>(2)?,
                row.get::<_, f64>(3)?,
            ))
        },
    )?;
    let mut sports_stmt = conn.prepare_cached(
        "SELECT coalesce(e.sport, s.sport), count(*)
         FROM import_entries e LEFT JOIN import_seen s ON s.sha256 = e.sha256
         WHERE e.run_id = ?1 AND e.outcome IN ('stored', 'ambiguous')
           AND coalesce(e.sport, s.sport) IS NOT NULL
         GROUP BY 1 ORDER BY count(*) DESC, 1",
    )?;
    let sports = sports_stmt
        .query_map([run_id], |row| {
            Ok(FfiImportSport {
                sport: row.get(0)?,
                count: row.get(1)?,
            })
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let counts = run.counts;
    let failures = failure_groups(conn, run_id)?;
    Ok(Some(FfiImportResult {
        run_id: u32::try_from(run.id).unwrap_or(u32::MAX),
        state: match run.state {
            RunState::Scanning => FfiImportRunState::Scanning,
            RunState::Previewed => FfiImportRunState::Previewed,
            RunState::Running => FfiImportRunState::Running,
            RunState::Done => FfiImportRunState::Done,
            RunState::Stopped => FfiImportRunState::Stopped,
            RunState::Failed => FfiImportRunState::Failed,
        },
        halt: run.halt_reason.as_deref().and_then(halt_of),
        stored: counts.stored + counts.ambiguous,
        first_start: first_start.map(|at| at as f64),
        last_start: last_start.map(|at| at as f64),
        distance,
        elapsed,
        sports,
        linked: counts.linked,
        held: counts.held,
        possible_duplicates: possible_duplicates(conn, run_id)?,
        failed: counts.unreadable,
        failures,
        not_activity: counts.not_activity,
        copies: counts.copies,
        skipped: counts.unsupported,
        wellness_days: run.wellness_days,
        wellness_found: run.wellness_found,
        wellness_unread: run.wellness_unread,
    }))
}

/// How a run's recorded halt reads.
fn halt_of(reason: &str) -> Option<FfiImportHalt> {
    FfiImportHalt::of_run_reason(reason)
}

/// The failed entries by reason, the commonest first, each with its first
/// few names. A file that holds no activity is not a failure.
fn failure_groups(conn: &Connection, run_id: i64) -> SqlResult<Vec<FfiImportFailureGroup>> {
    let mut groups = conn.prepare_cached(
        "SELECT reason_kind, count(*) FROM import_entries
         WHERE run_id = ?1 AND outcome = 'unreadable'
         GROUP BY reason_kind
         ORDER BY count(*) DESC, reason_kind",
    )?;
    let mut names = conn.prepare_cached(
        "SELECT path FROM import_entries
         WHERE run_id = ?1 AND outcome = 'unreadable'
           AND reason_kind IS ?2
         ORDER BY idx LIMIT ?3",
    )?;
    let found = groups
        .query_map([run_id], |row| {
            Ok((row.get::<_, Option<String>>(0)?, row.get::<_, u32>(1)?))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let mut out = Vec::with_capacity(found.len());
    for (reason, count) in found {
        let names = names
            .query_map(rusqlite::params![run_id, reason, NAMES_PER_REASON], |row| {
                row.get::<_, String>(0)
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        out.push(FfiImportFailureGroup {
            reason: refused_as(reason.as_deref()),
            count,
            names,
        });
    }
    Ok(out)
}

/// The reason a `reason_kind` column holds, `None` for none. A token this
/// build does not know reads as unreadable, as an entry's own refusal does.
fn refused_as(kind: Option<&str>) -> Option<FfiImportReason> {
    Refusal::from_columns(kind.map(str::to_owned), None).map(|refusal| refusal.reason)
}

fn result_page(
    conn: &Connection,
    run_id: i64,
    filter: FfiImportOutcomeFilter,
    reason: Option<FfiImportReason>,
    offset: u32,
    limit: u32,
) -> SqlResult<Vec<FfiImportResultEntry>> {
    let (outcomes, order) = match filter {
        FfiImportOutcomeFilter::Stored => ("'stored', 'ambiguous'", "start DESC, e.idx DESC"),
        FfiImportOutcomeFilter::PossibleDuplicate => ("'ambiguous'", "start DESC, e.idx DESC"),
        FfiImportOutcomeFilter::Linked => ("'linked'", "e.idx"),
        FfiImportOutcomeFilter::Held => ("'held'", "e.idx"),
        FfiImportOutcomeFilter::NotActivity => ("'not_activity'", "e.idx"),
        FfiImportOutcomeFilter::Failed => ("'unreadable'", "e.idx"),
    };
    let mut stmt = conn.prepare(&format!(
        "SELECT e.idx, e.path, coalesce(s.activity_id, e.activity_id), {START} AS start, e.reason,
                e.rivals, e.reason_kind
         FROM import_entries e LEFT JOIN import_seen s ON s.sha256 = e.sha256
         WHERE e.run_id = ?1 AND e.outcome IN ({outcomes})
           AND (?2 IS NULL OR e.reason_kind = ?2)
         ORDER BY {order} LIMIT ?3 OFFSET ?4"
    ))?;
    let rows = stmt.query_map(
        rusqlite::params![
            run_id,
            reason.map(FfiImportReason::token),
            i64::from(limit),
            i64::from(offset)
        ],
        |row| {
            let refusal = Refusal::from_columns(row.get(6)?, row.get(4)?);
            Ok(FfiImportResultEntry {
                index: u32::try_from(row.get::<_, i64>(0)?.max(0)).unwrap_or(u32::MAX),
                name: row.get(1)?,
                ride_id: row.get(2)?,
                start: row.get::<_, Option<i64>>(3)?.map(|at| at as f64),
                reason: refusal.as_ref().map(|refusal| refusal.reason),
                detail: refusal.and_then(|refusal| refusal.detail),
                rivals: row
                    .get::<_, Option<String>>(5)?
                    .map(|rivals| rivals.split(',').map(str::to_owned).collect())
                    .unwrap_or_default(),
            })
        },
    )?;
    rows.collect()
}

/// The most entries one page of a list carries.
pub(crate) const MAX_PAGE: u32 = 500;

/// The start a list orders and groups an entry by: the wall-clock start, or
/// the UTC start for a file that gave none.
const ENTRY_START: &str = "coalesce(start_local, start_utc)";

impl FfiImportEntriesPage {
    /// The `limit` entries of run `run_id` that `filter` holds, from the
    /// `offset`th, newest start first and undated last, at most [`MAX_PAGE`].
    /// `None` when there is no such run or it could not be read.
    pub(crate) fn read(
        conn: &Connection,
        run_id: i64,
        filter: &FfiImportFilter,
        offset: u32,
        limit: u32,
    ) -> Option<Self> {
        entries_page(conn, run_id, filter, offset, limit.min(MAX_PAGE))
            .map_err(|e| log::warn!("veloqrs: [import] the entries were not read: {e}"))
            .ok()?
    }
}

/// The ride an entry names as its own. For an entry the import stored, that is
/// the ride it was stored as, recorded under its digest; otherwise the row the
/// scan named.
const STORED_RIDE: &str = "coalesce(CASE WHEN import_entries.outcome = 'ambiguous'
    THEN (SELECT s.activity_id FROM import_seen s WHERE s.sha256 = import_entries.sha256)
    END, import_entries.activity_id)";

/// The clause a possible duplicate is read by: a new entry the library held
/// rides it may repeat, not yet imported or imported as a ride of its own. A
/// pair is left out once its stored ride, or every one of its rivals, has been
/// removed from the library.
fn possible_duplicate_clause() -> String {
    format!(
        "class = 'new' AND copy_of IS NULL AND rivals IS NOT NULL
         AND (import_entries.outcome IS NULL OR import_entries.outcome = 'ambiguous')
         AND EXISTS (SELECT 1 FROM activity_metrics m
                     WHERE instr(',' || import_entries.rivals || ',', ',' || m.activity_id || ',') > 0)
         AND (import_entries.outcome IS NULL OR EXISTS (
                 SELECT 1 FROM activity_metrics m WHERE m.activity_id = {STORED_RIDE}))"
    )
}

/// The possible duplicates a run holds, counted as its list reads them.
fn possible_duplicates(conn: &Connection, run_id: i64) -> SqlResult<u32> {
    conn.query_row(
        &format!(
            "SELECT count(*) FROM import_entries WHERE run_id = ?1 AND {}",
            possible_duplicate_clause()
        ),
        [run_id],
        |row| row.get(0),
    )
}

/// The `WHERE` clause a filter stands for, and what it binds after the run.
fn condition(filter: &FfiImportFilter) -> (String, Vec<Value>) {
    let class = match filter.kind {
        FfiImportFilterKind::New => Some(Class::New),
        FfiImportFilterKind::Enhances => Some(Class::Enhances),
        FfiImportFilterKind::Held => Some(Class::Held),
        FfiImportFilterKind::NotActivity => Some(Class::NotActivity),
        FfiImportFilterKind::Unsupported => Some(Class::Unsupported),
        FfiImportFilterKind::Unreadable => Some(Class::Unreadable),
        FfiImportFilterKind::PossibleDuplicates => None,
    };
    let mut binds = Vec::new();
    let mut clause = match class {
        Some(class) => {
            binds.push(Value::from(class.token().to_string()));
            "class = ?2 AND copy_of IS NULL".to_string()
        }
        None => possible_duplicate_clause(),
    };
    if let Some(reason) = filter.reason {
        binds.push(Value::from(reason.token().to_string()));
        clause.push_str(&format!(" AND reason_kind = ?{}", binds.len() + 1));
    }
    (clause, binds)
}

fn entries_page(
    conn: &Connection,
    run_id: i64,
    filter: &FfiImportFilter,
    offset: u32,
    limit: u32,
) -> SqlResult<Option<FfiImportEntriesPage>> {
    let Some(run) = import_runs::run(conn, run_id)? else {
        return Ok(None);
    };
    let (condition, binds) = condition(filter);
    let bound = |extra: &[Value]| {
        let mut all = vec![Value::from(run_id)];
        all.extend(binds.iter().cloned());
        all.extend(extra.iter().cloned());
        params_from_iter(all)
    };
    let filter_args = || {
        let mut all = vec![Value::from(run_id)];
        all.extend(binds.iter().cloned());
        all
    };
    let count: u32 = conn.query_row(
        &format!("SELECT count(*) FROM import_entries WHERE run_id = ?1 AND {condition}"),
        bound(&[]),
        |row| row.get(0),
    )?;
    let (months, undated) = if offset == 0 {
        months(conn, &condition, filter_args())?
    } else {
        (Vec::new(), 0)
    };
    let last = binds.len() + 2;
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT idx, class, path, start_local, start_utc, sport, elapsed_s, distance_m,
                adds, reason, {STORED_RIDE}, rivals, listed_name, reason_kind
         FROM import_entries WHERE run_id = ?1 AND {condition}
         ORDER BY {ENTRY_START} IS NULL, {ENTRY_START} DESC, idx
         LIMIT ?{last} OFFSET ?{}",
        last + 1
    ))?;
    let rows = stmt
        .query_map(
            bound(&[
                Value::from(i64::from(limit)),
                Value::from(i64::from(offset)),
            ]),
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<i64>>(6)?,
                    row.get::<_, Option<f64>>(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, Option<String>>(9)?,
                    row.get::<_, Option<String>>(10)?,
                    row.get::<_, Option<String>>(11)?,
                    row.get::<_, Option<String>>(12)?,
                    row.get::<_, Option<String>>(13)?,
                ))
            },
        )?
        .collect::<SqlResult<Vec<_>>>()?;
    let held = |id: &str| held_ride(conn, id);
    let mut entries = Vec::with_capacity(rows.len());
    for (
        idx,
        class,
        path,
        local,
        utc,
        sport,
        elapsed,
        distance,
        adds,
        reason,
        activity,
        rivals,
        listed_name,
        reason_kind,
    ) in rows
    {
        let refusal = Refusal::from_columns(reason_kind, reason);
        let Some(kind) = kind_of(&class) else {
            continue;
        };
        let matched = match activity {
            Some(id) => held(&id)?,
            None => None,
        };
        let mut found = Vec::new();
        for id in rivals.iter().flat_map(|ids| ids.split(',')) {
            found.extend(held(id)?);
        }
        entries.push(FfiImportListedEntry {
            index: u32::try_from(idx.max(0)).unwrap_or(u32::MAX),
            kind,
            name: listed_name
                .unwrap_or_else(|| path.rsplit(['/', '\\']).next().unwrap_or(&path).to_string()),
            path,
            start_local: local.or(utc).map(|at| at as f64),
            sport,
            elapsed: elapsed.map(|s| s as f64),
            distance,
            adds: adds
                .iter()
                .flat_map(|adds| adds.split(','))
                .filter_map(|token| match token {
                    "original" => Some(FfiImportAddition::Original),
                    "track" => Some(FfiImportAddition::Track),
                    "series" => Some(FfiImportAddition::Series),
                    _ => None,
                })
                .collect(),
            reason: refusal.as_ref().map(|refusal| refusal.reason),
            detail: refusal.and_then(|refusal| refusal.detail),
            matched,
            rivals: found,
        });
    }
    Ok(Some(FfiImportEntriesPage {
        run_id: u32::try_from(run.id).unwrap_or(u32::MAX),
        count,
        months,
        undated,
        entries,
    }))
}

/// The class a stored token names, as the front end knows it.
fn kind_of(token: &str) -> Option<FfiImportClass> {
    [
        (Class::New, FfiImportClass::New),
        (Class::Enhances, FfiImportClass::Enhances),
        (Class::Held, FfiImportClass::Held),
    ]
    .into_iter()
    .chain(REFUSED)
    .find(|(class, _)| class.token() == token)
    .map(|(_, kind)| kind)
}

/// The filter's entries counted by calendar month of their start, newest
/// first, and those with no start.
fn months(
    conn: &Connection,
    condition: &str,
    args: Vec<Value>,
) -> SqlResult<(Vec<FfiImportCalendarMonth>, u32)> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT CAST(strftime('%Y', {ENTRY_START}, 'unixepoch') AS INTEGER),
                CAST(strftime('%m', {ENTRY_START}, 'unixepoch') AS INTEGER), count(*)
         FROM import_entries WHERE run_id = ?1 AND {condition}
         GROUP BY 1, 2 ORDER BY 1 DESC, 2 DESC"
    ))?;
    let mut months = Vec::new();
    let mut undated = 0;
    let mut rows = stmt.query(params_from_iter(args))?;
    while let Some(row) = rows.next()? {
        let count: u32 = row.get(2)?;
        match (row.get::<_, Option<u32>>(0)?, row.get::<_, Option<u32>>(1)?) {
            (Some(year), Some(month)) => months.push(FfiImportCalendarMonth { year, month, count }),
            _ => undated += count,
        }
    }
    Ok((months, undated))
}
