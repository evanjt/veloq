//! The failures the athlete left alone.
//!
//! A job asks again for an activity whose work failed until it succeeds, and
//! lists it among its errors meanwhile. An activity that will never succeed (a
//! file that never reads, an activity the server always refuses) would keep the
//! job's error count up for good. The athlete can leave one alone: a row in
//! `job_skips`, keyed by the job and the activity, takes it out of that job's
//! queue, its error count and its list, and Retry all leaves it out. Asking
//! again removes the row, and so does a new version of the activity at its
//! source, as a withheld answer is reopened today. Leaving one alone deletes
//! nothing else.
//!
//! A job honours a skip only where its queue and its retry read this table, so
//! [`leaves_alone`] names those jobs in an exhaustive match: a job added
//! without an answer does not compile, and one whose queue does not read the
//! table never offers the control.

use rusqlite::{Connection, Result as SqlResult, params};

use super::job_runs::BackgroundJob;

/// SQL for whether `$subject` is left alone under the job whose token is
/// `$job`. Each queue and retry that honours a skip reads it.
macro_rules! left_alone_sql {
    ($job:literal, $subject:literal) => {
        concat!(
            "EXISTS (SELECT 1 FROM job_skips js WHERE js.job = '",
            $job,
            "' AND js.subject = ",
            $subject,
            ")"
        )
    };
}
pub(crate) use left_alone_sql;

/// Whether `job`'s queue and its Retry all leave out what the athlete left
/// alone, so its failed rows offer the control.
pub fn leaves_alone(job: BackgroundJob) -> bool {
    match job {
        BackgroundJob::StreamBackfill
        | BackgroundJob::ElevationBackfill
        | BackgroundJob::OriginalFiles
        | BackgroundJob::TrackDownload
        | BackgroundJob::PartRepair
        | BackgroundJob::RecordingUpload
        | BackgroundJob::GarminPull
        | BackgroundJob::CollectionImport => true,
        // Their failures name a kept file, or their queues do not read the
        // table.
        BackgroundJob::Sync
        | BackgroundJob::Detection
        | BackgroundJob::Cutover
        | BackgroundJob::PassRecount
        | BackgroundJob::LibraryCheck
        | BackgroundJob::TemperatureBackfill
        | BackgroundJob::PartRederive
        | BackgroundJob::Backup
        | BackgroundJob::ActivityRefetch
        | BackgroundJob::HeatmapTiles
        | BackgroundJob::NewGround
        | BackgroundJob::OfflineMap
        | BackgroundJob::RouteGrouping
        | BackgroundJob::GpxExport
        | BackgroundJob::ActivityFigures
        | BackgroundJob::LibraryCopy
        | BackgroundJob::KeptFileRestore
        | BackgroundJob::HealthRead
        | BackgroundJob::GarminSwap
        | BackgroundJob::PlanExchange => false,
    }
}

/// The version the census names now for the subject bound to `?1`, under
/// either of its ids. NULL when the census holds no row for it.
const CENSUS_VERSION: &str = concat!(
    "SELECT c.icu_sync_date FROM activity_census c
     WHERE (c.intervals_id = ?1 OR ",
    crate::persistence::ride_sources::intervals_names_sql!("?1", "c.intervals_id"),
    ")
     LIMIT 1"
);

/// Leave `subject` alone under `job`, at `at` (epoch milliseconds). False,
/// and nothing written, when the job does not honour a skip or no failure of
/// the job stands for the subject.
pub fn leave_alone(
    conn: &Connection,
    job: BackgroundJob,
    subject: &str,
    at: i64,
) -> SqlResult<bool> {
    if !leaves_alone(job) || !super::job_failures::stands(conn, job, subject)? {
        return Ok(false);
    }
    conn.execute(
        &format!(
            "INSERT INTO job_skips (job, subject, skipped_at, version)
             VALUES (?2, ?1, ?3, ({CENSUS_VERSION}))
             ON CONFLICT (job, subject) DO UPDATE SET
                skipped_at = excluded.skipped_at,
                version = excluded.version"
        ),
        params![subject, job.token(), at],
    )?;
    Ok(true)
}

/// Ask again for `subject` under `job`: its failure stands and lists again,
/// and the job's Retry all asks for it. False when it was not left alone.
pub fn ask_again(conn: &Connection, job: BackgroundJob, subject: &str) -> SqlResult<bool> {
    Ok(conn.execute(
        "DELETE FROM job_skips WHERE job = ?1 AND subject = ?2",
        params![job.token(), subject],
    )? > 0)
}

/// The subjects left alone under `job`.
pub(crate) fn left_alone(conn: &Connection, job: BackgroundJob) -> SqlResult<Vec<String>> {
    conn.prepare_cached("SELECT subject FROM job_skips WHERE job = ?1 ORDER BY subject")?
        .query_map([job.token()], |row| row.get(0))?
        .collect()
}

/// How many subjects are left alone under `job`.
pub fn left_alone_count(conn: &Connection, job: BackgroundJob) -> SqlResult<u32> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM job_skips WHERE job = ?1",
        [job.token()],
        |row| row.get(0),
    )?;
    Ok(u32::try_from(count.max(0)).unwrap_or(u32::MAX))
}

/// Lift every skip whose activity the census now names at another version
/// than the one it was left at. Run by each census write, beside the reopen of
/// the withheld answers.
pub(crate) fn lift_changed_on(conn: &Connection) -> SqlResult<u64> {
    const NOW: &str = concat!(
        "(SELECT c.icu_sync_date FROM activity_census c
          WHERE (c.intervals_id = job_skips.subject OR ",
        crate::persistence::ride_sources::intervals_names_sql!(
            "job_skips.subject",
            "c.intervals_id"
        ),
        ")
          LIMIT 1)"
    );
    let lifted = conn.execute(
        &format!(
            "DELETE FROM job_skips
              WHERE version IS NOT NULL
                AND {NOW} IS NOT NULL
                AND {NOW} IS NOT version"
        ),
        [],
    )?;
    Ok(lifted as u64)
}

/// Drop the skips of a removed activity, under every job.
pub(crate) fn forget(conn: &Connection, subject: &str) -> SqlResult<()> {
    conn.execute("DELETE FROM job_skips WHERE subject = ?1", [subject])?;
    Ok(())
}

/// Move the skips of the ride that goes to the ride that stays, inside the
/// caller's transaction. A skip the staying ride already holds under a job
/// stands, with the earlier time.
pub(crate) fn rehome(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    conn.execute(
        "INSERT INTO job_skips (job, subject, skipped_at, version)
         SELECT job, ?2, skipped_at, version FROM job_skips WHERE subject = ?1
         ON CONFLICT (job, subject) DO UPDATE SET
            skipped_at = MIN(skipped_at, excluded.skipped_at)",
        params![from, to],
    )?;
    forget(conn, from)
}

/// Place one skip a backup carried, as it was written.
pub(crate) fn place(
    conn: &Connection,
    job: &str,
    subject: &str,
    at: i64,
    version: Option<&str>,
) -> SqlResult<bool> {
    if BackgroundJob::from_token(job).is_none() {
        return Ok(false);
    }
    conn.execute(
        "INSERT INTO job_skips (job, subject, skipped_at, version) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (job, subject) DO NOTHING",
        params![job, subject, at, version],
    )?;
    Ok(true)
}
