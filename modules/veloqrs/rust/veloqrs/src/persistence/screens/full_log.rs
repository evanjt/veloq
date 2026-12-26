//! The full log: everything the engine did to the library, newest first, from
//! every store that keeps a record of it.
//!
//! A run and the section, route and activity changes it wrote are one entry,
//! matched by its key. A change no run on the log made stands alone: an edit,
//! a removal the source made, a change whose run was trimmed. The filters, the
//! switch for what changed nothing and the cursor are applied in the one
//! statement that reads the page, so a page costs the same statements on any
//! library.

use rusqlite::Connection;

use crate::persistence::job_registry::{FfiJobGroup, jobs_of, units_of};
use crate::persistence::job_runs::{BackgroundJob, JobRunEntry, entry_of};
// The section ledger's told kinds, the ones a run's page lists.
use crate::persistence::sections::history::pooled::RUN_LISTED_KINDS as SECTION_KINDS;
use crate::{FfiLogCursor, FfiLogEntry, FfiLogFilter, FfiLogPage, FfiLogQuery, FfiLogSource};

/// The entries a page of the log holds.
pub const LOG_PAGE: u32 = 50;

/// The sources in the order entries of one time list them, oldest rank first:
/// the rank is the position counted from one, and the cursor carries it.
const SOURCES: [FfiLogSource; 9] = [
    FfiLogSource::Run,
    FfiLogSource::Section,
    FfiLogSource::Route,
    FfiLogSource::Activity,
    FfiLogSource::RemoteWrite,
    FfiLogSource::Push,
    FfiLogSource::GarminCheck,
    FfiLogSource::Rebuild,
    FfiLogSource::Library,
];

fn rank_of(source: FfiLogSource) -> i64 {
    SOURCES
        .iter()
        .position(|listed| *listed == source)
        .map_or(0, |index| index as i64 + 1)
}

fn source_of(rank: i64) -> Option<FfiLogSource> {
    usize::try_from(rank - 1)
        .ok()
        .and_then(|index| SOURCES.get(index).copied())
}

/// The jobs whose runs find and keep sections.
const SECTION_JOBS: [BackgroundJob; 3] = [
    BackgroundJob::Detection,
    BackgroundJob::Cutover,
    BackgroundJob::PassRecount,
];

/// The job whose runs group routes.
const ROUTE_JOBS: [BackgroundJob; 1] = [BackgroundJob::RouteGrouping];

/// The jobs whose runs store, remove or store again whole activities.
const ACTIVITY_JOBS: [BackgroundJob; 7] = [
    BackgroundJob::Sync,
    BackgroundJob::GarminPull,
    BackgroundJob::CollectionImport,
    BackgroundJob::ActivityRefetch,
    BackgroundJob::TrackDownload,
    BackgroundJob::RecordingUpload,
    BackgroundJob::KeptFileRestore,
];

/// Epoch milliseconds of a ledger's text time, which SQLite writes to the
/// second in UTC. Every text time the log reads goes through this one
/// expression, so the ledgers sort beside the stores that keep milliseconds.
fn text_ms(column: &str) -> String {
    format!("(CAST(strftime('%s', {column}) AS INTEGER) * 1000)")
}

/// The jobs as a list of quoted tokens, for an `IN` in the statement.
fn tokens(jobs: &[BackgroundJob]) -> String {
    jobs.iter()
        .map(|job| format!("'{}'", job.token()))
        .collect::<Vec<_>>()
        .join(", ")
}

fn filter_code(filter: FfiLogFilter) -> i64 {
    match filter {
        FfiLogFilter::All => 0,
        FfiLogFilter::Sections => 1,
        FfiLogFilter::Routes => 2,
        FfiLogFilter::Activities => 3,
        FfiLogFilter::Downloads => 4,
        FfiLogFilter::Backups => 5,
        FfiLogFilter::Problems => 6,
    }
}

/// A row of the log's statement whose run no other run lists: the run's key
/// is on no row of the history, or it has none.
fn no_listed_run(alias: &str) -> String {
    format!(
        "({alias}.run_key IS NULL OR NOT EXISTS
            (SELECT 1 FROM job_run_log r WHERE r.run_key = {alias}.run_key))"
    )
}

/// The statement that reads one page. Its parameters: the filter's code, a
/// job's token or null, whether quiet entries are shown, the cursor's time,
/// source rank and id (null for the first page), and the rows to read.
fn page_sql() -> String {
    let route_listed = crate::persistence::route_changes::run_listed("g", "r.run_key");
    let section_ms = text_ms("h.at");
    let route_ms = text_ms("g.at");
    let activity_ms = text_ms("a.at");
    let no_run_section = no_listed_run("h");
    let no_run_route = no_listed_run("g");
    let no_run_activity = no_listed_run("a");
    let section_jobs = tokens(&SECTION_JOBS);
    let route_jobs = tokens(&ROUTE_JOBS);
    let activity_jobs = tokens(&ACTIVITY_JOBS);
    let download_jobs = tokens(jobs_of(FfiJobGroup::SyncAndDownloads));
    let backup_jobs = tokens(jobs_of(FfiJobGroup::BackupsAndExports));
    let restore = crate::persistence::library_events::LibraryEvent::RESTORE;
    let [
        run,
        section,
        route,
        activity,
        remote,
        push,
        check,
        rebuild,
        library,
    ] = SOURCES.map(rank_of);
    format!(
        "WITH runs AS (
            SELECT r.id, r.job, r.started_at, r.finished_at, r.outcome, r.handled, r.added,
                   r.changed, r.retired, r.failed, r.cause, r.ended_because, r.items_left,
                   (SELECT COUNT(*) FROM section_history h
                    WHERE h.run_key = r.run_key AND h.quiet = 0
                      AND h.kind IN ({SECTION_KINDS})) AS sections,
                   (SELECT COUNT(*) FROM route_history g WHERE {route_listed}) AS routes,
                   (SELECT COUNT(*) FROM activity_history a
                    WHERE a.run_key = r.run_key AND a.quiet = 0) AS activities,
                   COALESCE(
                       (SELECT h.section_id FROM section_history h
                        WHERE h.run_key = r.run_key AND h.quiet = 0
                          AND h.kind IN ({SECTION_KINDS})
                        ORDER BY h.id LIMIT 1),
                       (SELECT g.route_id FROM route_history g WHERE {route_listed}
                        ORDER BY g.id LIMIT 1)) AS subject,
                   COALESCE(
                       (SELECT h.kind FROM section_history h
                        WHERE h.run_key = r.run_key AND h.quiet = 0
                          AND h.kind IN ({SECTION_KINDS})
                        ORDER BY h.id LIMIT 1),
                       (SELECT g.kind FROM route_history g WHERE {route_listed}
                        ORDER BY g.id LIMIT 1)) AS subject_kind
            FROM job_run_log r
        ),
        logged(id, job, started_at, finished_at, outcome, handled, added, changed, retired,
            failed, cause, ended_because, items_left, at_ms, source, kind, subject, held,
            kept_name, sections, routes, activities, problem, quiet, from_version,
            to_version, detail) AS (
            SELECT id, job, started_at, finished_at, outcome, handled, added, changed,
                   retired, failed, cause, ended_because, items_left,
                   finished_at, {run}, COALESCE(subject_kind, ''), subject, 0, NULL,
                   sections, routes, activities,
                   (outcome = 'failed' OR failed > 0),
                   (added + changed + retired + failed + sections + routes + activities = 0
                    AND outcome != 'failed'),
                   NULL, NULL, NULL
            FROM runs
            UNION ALL
            SELECT h.id, NULL, NULL, NULL, NULL, 0, 0, 0, 0, 0, NULL, NULL, NULL,
                   {section_ms}, {section}, h.kind, h.section_id,
                   EXISTS (SELECT 1 FROM sections s WHERE s.id = h.section_id),
                   (SELECT s.name FROM sections s WHERE s.id = h.section_id),
                   0, 0, 0, 0,
                   (h.quiet != 0 OR h.kind = 'baseline'
                    OR COALESCE(h.actor, '') IN ('upgrade', 'restore')),
                   NULL, NULL, NULL
            FROM section_history h WHERE {no_run_section}
            UNION ALL
            SELECT g.id, NULL, NULL, NULL, NULL, 0, 0, 0, 0, 0, NULL, NULL, NULL,
                   {route_ms}, {route}, g.kind, g.route_id,
                   EXISTS (SELECT 1 FROM route_groups rg WHERE rg.id = g.route_id),
                   CASE WHEN json_valid(g.details) THEN
                       COALESCE(json_extract(g.details, '$.name.after'),
                                json_extract(g.details, '$.name.before')) END,
                   0, 0, 0, 0,
                   (g.quiet != 0 OR g.kind = 'baseline'
                    OR COALESCE(g.actor, '') IN ('upgrade', 'restore')),
                   NULL, NULL, NULL
            FROM route_history g WHERE {no_run_route}
            UNION ALL
            SELECT a.id, NULL, NULL, NULL, NULL, 0, 0, 0, 0, 0, NULL, NULL, NULL,
                   {activity_ms}, {activity}, a.event, a.activity_id,
                   EXISTS (SELECT 1 FROM activities x WHERE x.id = a.activity_id),
                   (SELECT m.name FROM activity_metrics m WHERE m.activity_id = a.activity_id),
                   0, 0, 0, 0, a.quiet != 0, NULL, NULL, a.field
            FROM activity_history a WHERE {no_run_activity}
            UNION ALL
            SELECT w.id, NULL, NULL, NULL, NULL, 0, 0, 0, 0, 0, NULL, NULL, NULL,
                   w.at * 1000, {remote}, w.method, NULL, 0, NULL,
                   0, 0, 0, 0, 0, NULL, NULL, w.summary
            FROM remote_writes w
            -- A browser's edit that the activity's own history also holds is
            -- listed there, once.
            WHERE NOT EXISTS (
                SELECT 1 FROM activity_history a
                WHERE a.activity_id = w.target_id AND a.at = datetime(w.at, 'unixepoch'))
            UNION ALL
            SELECT p.id, NULL, NULL, NULL, NULL, 0, 0, 0, 0, 0, NULL, NULL, NULL,
                   p.ts * 1000, {push}, p.outcome, p.activity_id,
                   EXISTS (SELECT 1 FROM activities x WHERE x.id = p.activity_id),
                   (SELECT m.name FROM activity_metrics m WHERE m.activity_id = p.activity_id),
                   0, 0, 0, p.outcome = 'failed',
                   p.outcome IN ('unchanged', 'not-news', 'nothing-worth-posting', 'owed',
                                 'notifications-off'),
                   NULL, NULL, NULL
            FROM push_runs p
            UNION ALL
            SELECT c.id, NULL, NULL, NULL, NULL, 0, 0, 0, 0, 0, NULL, NULL, NULL,
                   c.started_at + c.took_ms, {check}, c.outcome, NULL, 0, NULL,
                   0, 0, c.rides_new, c.outcome IN ('refused', 'failed'),
                   (c.rides_new = 0 AND c.rides_posted = 0
                    AND c.outcome NOT IN ('refused', 'failed')),
                   NULL, NULL, NULL
            FROM garmin_checks c
            UNION ALL
            SELECT b.id, NULL, NULL, NULL, NULL, 0, 0, 0, 0, 0, NULL, NULL, NULL,
                   b.at_ms, {rebuild}, b.cause, NULL, 0, NULL,
                   0, 0, 0, 1, 0, NULL, NULL, NULLIF(b.message, '')
            FROM library_rebuilds b
            UNION ALL
            SELECT e.id, NULL, NULL, NULL, NULL, 0, 0, 0, 0, 0, NULL, NULL, NULL,
                   e.at_ms, {library}, e.kind, NULL, 0, NULL,
                   0, 0, 0, 0, 0, e.from_version, e.to_version, NULL
            FROM library_events e
        )
        SELECT id, job, started_at, finished_at, outcome, handled, added, changed, retired,
               failed, cause, ended_because, items_left, at_ms, source, kind, subject,
               IFNULL(held, 0), kept_name, sections, routes, activities,
               IFNULL(problem, 0), IFNULL(quiet, 0), from_version, to_version, detail
        FROM logged
        WHERE at_ms IS NOT NULL
          AND (?3 OR IFNULL(quiet, 0) = 0 OR IFNULL(problem, 0) = 1)
          AND (?2 IS NULL OR (source = {run} AND job = ?2))
          AND (?4 IS NULL OR (at_ms, source, id) < (?4, ?5, ?6))
          AND CASE ?1
              WHEN 0 THEN 1
              WHEN 1 THEN source = {section}
                  OR (source = {run} AND (sections > 0 OR job IN ({section_jobs})))
              WHEN 2 THEN source = {route}
                  OR (source = {run} AND (routes > 0 OR job IN ({route_jobs})))
              WHEN 3 THEN source IN ({activity}, {remote}, {push})
                  OR (source = {run} AND (activities > 0 OR job IN ({activity_jobs})))
              WHEN 4 THEN source = {check} OR (source = {run} AND job IN ({download_jobs}))
              WHEN 5 THEN (source = {run} AND job IN ({backup_jobs}))
                  OR (source = {library} AND kind = '{restore}')
              WHEN 6 THEN IFNULL(problem, 0) = 1
              ELSE 0
          END
        ORDER BY at_ms DESC, source DESC, id DESC
        LIMIT ?7"
    )
}

/// The statement that reads when the log begins: the oldest time any of its
/// sources holds.
fn begins_sql() -> String {
    let earliest = text_ms("MIN(at)");
    format!(
        "SELECT MIN(t) FROM (
            SELECT MIN(finished_at) AS t FROM job_run_log
            UNION ALL SELECT {earliest} FROM section_history
            UNION ALL SELECT {earliest} FROM route_history
            UNION ALL SELECT {earliest} FROM activity_history
            UNION ALL SELECT MIN(at) * 1000 FROM remote_writes
            UNION ALL SELECT MIN(ts) * 1000 FROM push_runs
            UNION ALL SELECT MIN(started_at) FROM garmin_checks
            UNION ALL SELECT MIN(at_ms) FROM library_rebuilds
            UNION ALL SELECT MIN(at_ms) FROM library_events
        )"
    )
}

/// One row of the page's statement, before names are read.
struct LogRead {
    id: i64,
    at: i64,
    source: FfiLogSource,
    run: Option<JobRunEntry>,
    kind: String,
    subject: Option<String>,
    held: bool,
    kept_name: Option<String>,
    sections: u32,
    routes: u32,
    activities: u32,
    problem: bool,
    quiet: bool,
    from_version: Option<u32>,
    to_version: Option<u32>,
    detail: Option<String>,
}

/// Read one row. `None` for a source or a run this build does not know,
/// written by a newer one.
fn read_of(row: &rusqlite::Row<'_>) -> rusqlite::Result<Option<LogRead>> {
    let Some(source) = source_of(row.get(14)?) else {
        return Ok(None);
    };
    let run = if source == FfiLogSource::Run {
        let Some(run) = entry_of(row)? else {
            return Ok(None);
        };
        Some(run)
    } else {
        None
    };
    Ok(Some(LogRead {
        id: row.get(0)?,
        at: row.get(13)?,
        source,
        run,
        kind: row.get::<_, Option<String>>(15)?.unwrap_or_default(),
        subject: row.get(16)?,
        held: row.get(17)?,
        kept_name: row.get(18)?,
        sections: row.get(19)?,
        routes: row.get(20)?,
        activities: row.get(21)?,
        problem: row.get(22)?,
        quiet: row.get(23)?,
        from_version: row.get(24)?,
        to_version: row.get(25)?,
        detail: row.get(26)?,
    }))
}

/// One page of the full log under `query`, newest first, after `after`, the
/// last entry of the page before, or from the newest when `None`.
pub fn library_log(
    conn: &Connection,
    query: &FfiLogQuery,
    after: Option<&FfiLogCursor>,
) -> Result<FfiLogPage, crate::error::VeloqError> {
    library_log_read(conn, query, after)
        .map_err(|error| crate::error::VeloqError::database(error.to_string()))
}

fn library_log_read(
    conn: &Connection,
    query: &FfiLogQuery,
    after: Option<&FfiLogCursor>,
) -> rusqlite::Result<FfiLogPage> {
    let page = LOG_PAGE as usize;
    let mut stmt = conn.prepare_cached(&page_sql())?;
    let rows = stmt.query_map(
        rusqlite::params![
            filter_code(query.filter),
            query.job.map(BackgroundJob::token),
            query.show_quiet,
            after.map(|cursor| cursor.at),
            after.map(|cursor| rank_of(cursor.source)),
            after.map(|cursor| cursor.id),
            LOG_PAGE + 1,
        ],
        |row| {
            let cursor = FfiLogCursor {
                at: crate::WholeNumber(row.get(13)?),
                source: source_of(row.get(14)?).unwrap_or(FfiLogSource::Library),
                id: crate::WholeNumber(row.get(0)?),
            };
            Ok((cursor, read_of(row)?))
        },
    )?;
    let mut read: Vec<(FfiLogCursor, Option<LogRead>)> = rows.collect::<rusqlite::Result<_>>()?;
    let next = if read.len() > page {
        read.truncate(page);
        read.last().map(|(cursor, _)| cursor.clone())
    } else {
        None
    };
    let read: Vec<LogRead> = read.into_iter().filter_map(|(_, read)| read).collect();
    let entries = named(conn, read);
    let begins_at: Option<i64> = conn
        .prepare_cached(&begins_sql())?
        .query_row([], |row| row.get(0))?;
    Ok(FfiLogPage {
        entries,
        next,
        begins_at: begins_at.map(crate::WholeNumber),
    })
}

/// Whether the row's subject is a section: a section's own change, or a run
/// whose first change was to one.
fn names_section(read: &LogRead) -> bool {
    match read.source {
        FfiLogSource::Section => true,
        FfiLogSource::Run => read.sections > 0,
        _ => false,
    }
}

/// Whether the row's subject is a route.
fn names_route(read: &LogRead) -> bool {
    match read.source {
        FfiLogSource::Route => true,
        FfiLogSource::Run => read.sections == 0 && read.routes > 0,
        _ => false,
    }
}

/// The subjects of the rows `wanted` picks.
fn subjects<'a>(read: &'a [LogRead], wanted: fn(&LogRead) -> bool) -> Vec<&'a str> {
    read.iter()
        .filter(|row| wanted(row))
        .filter_map(|row| row.subject.as_deref())
        .collect()
}

/// The page's entries with the name the library shows for each section and
/// route now, read once for the page, else the name the row kept.
fn named(conn: &Connection, read: Vec<LogRead>) -> Vec<FfiLogEntry> {
    let sections = crate::persistence::sections::named::pooled::overlay_names_for(
        conn,
        &subjects(&read, names_section),
    );
    let routes =
        crate::persistence::routes::pooled::route_names_for(conn, &subjects(&read, names_route));
    read.into_iter()
        .map(|row| {
            let shown = row.subject.as_ref().and_then(|id| {
                if names_section(&row) {
                    sections.get(id).cloned()
                } else if names_route(&row) {
                    routes.get(id).cloned()
                } else {
                    None
                }
            });
            let opens = match row.source {
                FfiLogSource::Section
                | FfiLogSource::Route
                | FfiLogSource::Activity
                | FfiLogSource::Push
                    if row.held =>
                {
                    row.subject.clone()
                }
                _ => None,
            };
            FfiLogEntry {
                source: row.source,
                id: crate::WholeNumber(row.id),
                at: crate::WholeNumber(row.at),
                units: row.run.as_ref().map(|run| units_of(run.job)),
                run: row.run,
                kind: row.kind,
                opens,
                name: shown.or(row.kept_name).filter(|name| !name.is_empty()),
                sections: row.sections,
                routes: row.routes,
                activities: row.activities,
                problem: row.problem,
                quiet: row.quiet,
                from_version: row.from_version,
                to_version: row.to_version,
                detail: row.detail,
            }
        })
        .collect()
}
