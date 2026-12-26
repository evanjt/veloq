//! Where a ride is owed and where it has gone: one `ride_uploads` row per
//! ride, target and account.
//!
//! `ride_sources` answers which sources hold a ride, keyed by what each calls
//! it, so a ride owed to a target that has not named it yet cannot be a row
//! there. This table is that row: what the upload to the target has reached,
//! the reference the target gave it, the retry state and whether the ride's
//! own row has taken that reference. A row the target has read back is
//! stamped `confirmed_at` and stays, so the record of where a ride was sent
//! outlives the recording that sent it.
//!
//! The row is keyed by the ride, never by the recording, because every kind
//! of ride's bytes are keyed by the ride. `target` takes the kind words
//! `ride_sources` uses. `account_ref` is the account the upload goes to, the
//! empty string where nobody is named.
//!
//! The retry policy lives here rather than in TypeScript because the state it
//! reads and writes does, and splitting the two is how a load-modify-save over
//! one AsyncStorage key came to need a promise chain around every access.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, Row, params};

use super::{SourceKind, ride_sources};

/// The target an upload to intervals.icu is written under.
pub const INTERVALS: &str = SourceKind::Intervals.as_str();

/// Automatic retries before an upload parks as `failed` and waits for the
/// athlete. A failed upload never loses its bytes.
pub const MAX_AUTO_RETRIES: u32 = 5;
pub(crate) const BACKOFF_BASE_MS: i64 = 30_000;
const BACKOFF_CAP_MS: i64 = 60 * 60 * 1000;

/// The row of one ride's upload to one target under one account.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadKey {
    pub activity_id: String,
    pub target: String,
    pub account_ref: String,
}

impl UploadKey {
    pub fn new(activity_id: &str, target: &str, account_ref: &str) -> Self {
        Self {
            activity_id: activity_id.to_string(),
            target: target.to_string(),
            account_ref: account_ref.to_string(),
        }
    }
}

/// One ride's upload to one target, as the table holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RideUpload {
    pub activity_id: String,
    pub target: String,
    pub account_ref: String,
    /// Where the upload has got, one of [`UploadStatus`]'s words.
    pub state: String,
    /// What the target calls the ride, once it has answered with one.
    pub upstream_ref: Option<String>,
    /// Unit: count.
    pub attempts: u32,
    /// Unit: epoch_millisecond.
    pub last_attempt_at: Option<i64>,
    pub last_error: Option<String>,
    /// An attempt may have created the ride on the target without the answer
    /// saying so, and the next attempt looks for it first.
    pub in_doubt: bool,
    /// The ride's own row has taken `upstream_ref`.
    pub linked: bool,
    /// The target has the effort the athlete set.
    pub effort_sent: bool,
    /// A join or a held check closed the upload under a reference the target
    /// already held, so nothing was sent and `upstream_ref` is another
    /// file's id, not this ride's own.
    pub held: bool,
    /// When the target read the upload back. Unit: epoch_millisecond.
    pub confirmed_at: Option<i64>,
}

impl RideUpload {
    /// A fresh row in `state`, owing everything.
    pub fn new(key: &UploadKey, state: &str) -> Self {
        Self {
            activity_id: key.activity_id.clone(),
            target: key.target.clone(),
            account_ref: key.account_ref.clone(),
            state: state.to_string(),
            upstream_ref: None,
            attempts: 0,
            last_attempt_at: None,
            last_error: None,
            in_doubt: false,
            linked: false,
            effort_sent: false,
            held: false,
            confirmed_at: None,
        }
    }

    pub fn key(&self) -> UploadKey {
        UploadKey::new(&self.activity_id, &self.target, &self.account_ref)
    }
}

const SELECT: &str = "SELECT activity_id, target, account_ref, state, upstream_ref, attempts, \
     last_attempt_at, last_error, in_doubt, linked, effort_sent, confirmed_at, held FROM ride_uploads";

const KEY: &str = "activity_id = ?1 AND target = ?2 AND account_ref = ?3";

fn row_to_upload(row: &Row) -> SqlResult<RideUpload> {
    Ok(RideUpload {
        activity_id: row.get(0)?,
        target: row.get(1)?,
        account_ref: row.get(2)?,
        state: row.get(3)?,
        upstream_ref: row.get(4)?,
        attempts: u32::try_from(row.get::<_, i64>(5)?).unwrap_or(u32::MAX),
        last_attempt_at: row.get(6)?,
        last_error: row.get(7)?,
        in_doubt: row.get(8)?,
        linked: row.get(9)?,
        effort_sent: row.get(10)?,
        confirmed_at: row.get(11)?,
        held: row.get(12)?,
    })
}

/// One ride's upload to one target under one account.
pub fn get(conn: &Connection, key: &UploadKey) -> SqlResult<Option<RideUpload>> {
    conn.prepare_cached(&format!("{SELECT} WHERE {KEY}"))?
        .query_row(
            params![key.activity_id, key.target, key.account_ref],
            row_to_upload,
        )
        .optional()
}

/// Every upload of one ride, to any target.
pub fn of_ride(conn: &Connection, activity_id: &str) -> SqlResult<Vec<RideUpload>> {
    conn.prepare_cached(&format!(
        "{SELECT} WHERE activity_id = ?1 ORDER BY target, account_ref"
    ))?
    .query_map(params![activity_id], row_to_upload)?
    .collect()
}

/// Write `upload` as the ride's row for its target and account, or leave a
/// row already there alone. Answers whether a row was written.
pub fn open(conn: &Connection, upload: &RideUpload) -> SqlResult<bool> {
    let written = conn.execute(
        "INSERT OR IGNORE INTO ride_uploads (activity_id, target, account_ref, state,
             upstream_ref, attempts, last_attempt_at, last_error, in_doubt, linked, effort_sent,
             confirmed_at, held)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            upload.activity_id,
            upload.target,
            upload.account_ref,
            upload.state,
            upload.upstream_ref,
            i64::from(upload.attempts),
            upload.last_attempt_at,
            upload.last_error,
            upload.in_doubt,
            upload.linked,
            upload.effort_sent,
            upload.confirmed_at,
            upload.held,
        ],
    )?;
    Ok(written > 0)
}

/// When a pending upload becomes eligible for an automatic attempt, in epoch
/// milliseconds, and `None` for one that is not pending. One never tried is
/// eligible from the epoch, so it is always due. The backoff doubles per
/// attempt and caps at an hour.
pub fn eligible_at(state: &str, attempts: u32, last_attempt_at: Option<i64>) -> Option<i64> {
    if state != UploadStatus::Pending.as_str() {
        return None;
    }
    let Some(last) = last_attempt_at else {
        return Some(0);
    };
    let delay = BACKOFF_BASE_MS
        .saturating_mul(1i64 << attempts.min(32))
        .min(BACKOFF_CAP_MS);
    Some(last.saturating_add(delay))
}

/// The uploads to `target` due an automatic attempt at `now`, in the order
/// they were opened.
pub fn pending(conn: &Connection, target: &str, now: i64) -> SqlResult<Vec<RideUpload>> {
    let rows = conn
        .prepare_cached(&format!(
            "{SELECT} WHERE target = ?1 AND state = ?2 AND NOT {} ORDER BY rowid",
            super::job_skips::left_alone_sql!("recordingUpload", "ride_uploads.activity_id")
        ))?
        .query_map(
            params![target, UploadStatus::Pending.as_str()],
            row_to_upload,
        )?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(rows
        .into_iter()
        .filter(|u| {
            eligible_at(&u.state, u.attempts, u.last_attempt_at).is_some_and(|at| now >= at)
        })
        .collect())
}

/// Whether an upload of the ride to intervals.icu may have landed without its
/// answer: the target holds a file the library has no reference for.
pub fn in_doubt_for(conn: &Connection, activity_id: &str) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT 1 FROM ride_uploads WHERE activity_id = ?1 AND target = ?2 AND in_doubt = 1",
    )?
    .exists(params![activity_id, INTERVALS])
}

/// Whether any upload of the ride is not yet confirmed by its target, so the
/// bytes it would send must stay.
pub fn unsettled(conn: &Connection, activity_id: &str) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT 1 FROM ride_uploads WHERE activity_id = ?1 AND confirmed_at IS NULL",
    )?
    .exists(params![activity_id])
}

/// Whether the ride's own upload to intervals.icu landed as `intervals_id`.
/// An id held by any other route, a copy another source brought or a row the
/// ride was settled against, is not the id of a file this ride sent, and an
/// upload closed as held landed nothing.
pub fn landed_as(conn: &Connection, activity_id: &str, intervals_id: &str) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT 1 FROM ride_uploads
         WHERE activity_id = ?1 AND target = ?2 AND state = ?3 AND upstream_ref = ?4
           AND held = 0",
    )?
    .exists(params![
        activity_id,
        INTERVALS,
        UploadStatus::Uploaded.as_str(),
        intervals_id
    ])
}

/// The target read the landed upload back: stamp it confirmed at `now`. A row
/// confirmed already keeps its first stamp, and one that has not landed is
/// not confirmed. Answers whether the row is confirmed now.
pub fn confirm(conn: &Connection, key: &UploadKey, now: i64) -> SqlResult<bool> {
    conn.execute(
        &format!(
            "UPDATE ride_uploads SET confirmed_at = ?4
             WHERE {KEY} AND state = ?5 AND confirmed_at IS NULL"
        ),
        params![
            key.activity_id,
            key.target,
            key.account_ref,
            now,
            UploadStatus::Uploaded.as_str()
        ],
    )?;
    Ok(get(conn, key)?.is_some_and(|u| u.confirmed_at.is_some()))
}

/// Move every upload of the ride `from` to the ride `to`, as a provisional
/// row merged into the one that survives it does. Where `to` already holds a
/// row for the same target and account, that row is the ride's and the moved
/// one is dropped.
pub fn rekey(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    if from == to {
        return Ok(());
    }
    conn.execute(
        "UPDATE OR IGNORE ride_uploads SET activity_id = ?2 WHERE activity_id = ?1",
        params![from, to],
    )?;
    conn.execute(
        "DELETE FROM ride_uploads WHERE activity_id = ?1",
        params![from],
    )?;
    Ok(())
}

/// Move the upload row of a ride from the account it was written with to
/// `to`. Where `to` already holds a row for the same target, that row is the
/// ride's and the moved one is dropped.
pub fn adopt_account(conn: &Connection, key: &UploadKey, to: &str) -> SqlResult<()> {
    if key.account_ref == to {
        return Ok(());
    }
    conn.execute(
        "UPDATE OR IGNORE ride_uploads SET account_ref = ?4
         WHERE activity_id = ?1 AND target = ?2 AND account_ref = ?3",
        params![key.activity_id, key.target, key.account_ref, to],
    )?;
    conn.execute(
        "DELETE FROM ride_uploads WHERE activity_id = ?1 AND target = ?2 AND account_ref = ?3",
        params![key.activity_id, key.target, key.account_ref],
    )?;
    Ok(())
}

/// The uploads of the ride `from` follow it into the ride `to`, which it
/// joined. Where intervals.icu already holds `to`, its copy of the ride is
/// the one the upload would make, so each intervals.icu upload that has not
/// landed is closed as landed under that reference, and nothing is sent.
/// Otherwise the uploads are owed under `to`. Run inside the caller's
/// transaction, before the rows under `from` go.
pub(crate) fn settle_on_join(conn: &Connection, from: &str, to: &str, now: i64) -> SqlResult<()> {
    if from == to {
        return Ok(());
    }
    if let Some(held) = ride_sources::live_intervals_ref(conn, to) {
        let closed = conn.execute(
            "UPDATE ride_uploads
             SET state = 'uploaded', upstream_ref = ?3, linked = 1, in_doubt = 0, held = 1,
                 last_error = NULL, confirmed_at = COALESCE(confirmed_at, ?4)
             WHERE activity_id = ?1 AND target = ?2 AND state <> 'uploaded'",
            params![from, INTERVALS, held, now],
        )?;
        if closed > 0 {
            set_hold_lapsed(conn, false)?;
            closed_by_join()
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .insert(from.to_string());
        }
    }
    rekey(conn, from, to)
}

/// The keys whose upload a join closed because intervals.icu held the
/// activity, in this process. A sent upload leaves the same row behind, so the
/// row alone cannot say which it was; the answer to a save that follows the
/// join is read from here, and a restart forgets it.
fn closed_by_join() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static CLOSED: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> =
        std::sync::OnceLock::new();
    CLOSED.get_or_init(Default::default)
}

/// Whether a join closed the intervals.icu upload of the ride under `key`
/// because intervals.icu held the activity already. The answer is read once
/// and then forgotten, so the set does not outlive the save that asked.
pub(crate) fn take_closed_by_join(key: &str) -> bool {
    closed_by_join()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .remove(key)
}

/// Close the pending upload of an intervals.icu ride that intervals.icu holds
/// already, as landed under the reference it holds. Answers whether it was
/// closed, in which case nothing is to be sent.
fn close_if_held(conn: &Connection, key: &UploadKey, now: i64) -> SqlResult<bool> {
    if key.target != INTERVALS {
        return Ok(false);
    }
    let Some(held) = ride_sources::live_intervals_ref(conn, &key.activity_id) else {
        return Ok(false);
    };
    let closed = conn.execute(
        &format!(
            "UPDATE ride_uploads
             SET state = 'uploaded', upstream_ref = ?4, linked = 1, in_doubt = 0, held = 1,
                 last_error = NULL, confirmed_at = COALESCE(confirmed_at, ?5)
             WHERE {KEY} AND state = 'pending'"
        ),
        params![key.activity_id, key.target, key.account_ref, held, now],
    )?;
    Ok(closed > 0)
}

/// Mark the upload as one whose last attempt may have created the ride on the
/// target, or clear the mark.
pub fn set_in_doubt(conn: &Connection, key: &UploadKey, in_doubt: bool) -> SqlResult<()> {
    conn.execute(
        &format!("UPDATE ride_uploads SET in_doubt = ?4 WHERE {KEY}"),
        params![key.activity_id, key.target, key.account_ref, in_doubt],
    )?;
    Ok(())
}

/// The ride's row has taken the reference the target gave the upload.
pub fn set_linked(conn: &Connection, key: &UploadKey) -> SqlResult<()> {
    conn.execute(
        &format!("UPDATE ride_uploads SET linked = 1 WHERE {KEY}"),
        params![key.activity_id, key.target, key.account_ref],
    )?;
    Ok(())
}

/// Mark linked every upload of `activity_id` to `target` that the target
/// named `upstream_ref`, as a link written for the ride from another path does.
pub fn mark_linked(
    conn: &Connection,
    activity_id: &str,
    target: &str,
    upstream_ref: &str,
) -> SqlResult<()> {
    conn.execute(
        "UPDATE ride_uploads SET linked = 1
         WHERE activity_id = ?1 AND target = ?2 AND upstream_ref = ?3",
        params![activity_id, target, upstream_ref],
    )?;
    Ok(())
}

/// The target has the effort the athlete set.
pub fn set_effort_sent(conn: &Connection, key: &UploadKey) -> SqlResult<()> {
    conn.execute(
        &format!("UPDATE ride_uploads SET effort_sent = 1 WHERE {KEY}"),
        params![key.activity_id, key.target, key.account_ref],
    )?;
    Ok(())
}

/// The target has the ride's planned-workout pairing.
pub fn set_paired_sent(conn: &Connection, key: &UploadKey) -> SqlResult<()> {
    conn.execute(
        &format!("UPDATE ride_uploads SET paired_sent = 1 WHERE {KEY}"),
        params![key.activity_id, key.target, key.account_ref],
    )?;
    Ok(())
}

/// Whether the target has the ride's planned-workout pairing. A key with no
/// row reads as not sent.
pub fn paired_sent(conn: &Connection, key: &UploadKey) -> SqlResult<bool> {
    conn.query_row(
        &format!("SELECT paired_sent FROM ride_uploads WHERE {KEY}"),
        params![key.activity_id, key.target, key.account_ref],
        |row| row.get::<_, bool>(0),
    )
    .optional()
    .map(|sent| sent.unwrap_or(false))
}

/// How long a followed lift waits for its watch's copy. Unit: milliseconds.
pub const HOLD_MS: i64 = 24 * 60 * 60 * 1000;

/// Device-local: set when a held upload ran out its wait with no copy, and
/// cleared when a copy next arrives, so the lifts between go at once.
const HOLD_LAPSED: &str = "__upload_hold_lapsed";

/// Hold the upload until `until`, in epoch milliseconds.
pub fn set_hold(conn: &Connection, key: &UploadKey, until: i64) -> SqlResult<()> {
    conn.execute(
        &format!("UPDATE ride_uploads SET hold_until = ?4 WHERE {KEY}"),
        params![key.activity_id, key.target, key.account_ref, until],
    )?;
    Ok(())
}

/// When the pending upload of the ride `activity_id` to intervals.icu stops
/// waiting, `None` when it is not held.
pub fn hold_until(conn: &Connection, activity_id: &str) -> SqlResult<Option<i64>> {
    Ok(conn
        .query_row(
            "SELECT hold_until FROM ride_uploads
             WHERE activity_id = ?1 AND target = ?2 AND state = 'pending'",
            params![activity_id, INTERVALS],
            |row| row.get::<_, Option<i64>>(0),
        )
        .optional()?
        .flatten())
}

/// Let the upload go, its wait over or skipped by the athlete.
pub fn clear_hold(conn: &Connection, activity_id: &str) -> SqlResult<()> {
    conn.execute(
        "UPDATE ride_uploads SET hold_until = NULL WHERE activity_id = ?1 AND target = ?2",
        params![activity_id, INTERVALS],
    )?;
    Ok(())
}

/// Whether a followed lift ran out its wait with no copy and no copy has come
/// since.
pub fn hold_lapsed(conn: &Connection) -> SqlResult<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM settings WHERE key = ?1)",
        [HOLD_LAPSED],
        |row| row.get(0),
    )
}

/// Record that a wait ran out with no copy, or that a copy arrived.
pub fn set_hold_lapsed(conn: &Connection, lapsed: bool) -> SqlResult<()> {
    if lapsed {
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value, updated_at)
             VALUES (?1, '1', strftime('%s', 'now'))",
            [HOLD_LAPSED],
        )?;
    } else {
        conn.execute("DELETE FROM settings WHERE key = ?1", [HOLD_LAPSED])?;
    }
    Ok(())
}

/// Close the pending upload of `activity_id` under `held`, a lift another
/// source brought that is the same session. Nothing was sent, so the next sync
/// joins the two. Answers whether it was closed.
pub fn close_as_held(
    conn: &Connection,
    activity_id: &str,
    held: &str,
    now: i64,
) -> SqlResult<bool> {
    let closed = conn.execute(
        "UPDATE ride_uploads
         SET state = 'uploaded', upstream_ref = ?3, in_doubt = 0, held = 1, hold_until = NULL,
             last_error = NULL, confirmed_at = COALESCE(confirmed_at, ?4)
         WHERE activity_id = ?1 AND target = ?2 AND state = 'pending'",
        params![activity_id, INTERVALS, held, now],
    )?;
    Ok(closed > 0)
}

/// Release every upload the last launch left mid-flight, counting the attempt
/// and leaving it in doubt, and answer how many.
pub fn release_stranded(conn: &Connection, now: i64) -> SqlResult<usize> {
    conn.execute(
        &format!(
            "UPDATE ride_uploads
             SET attempts = attempts + 1,
                 last_attempt_at = ?1,
                 last_error = 'The app closed while this ride was uploading',
                 in_doubt = 1,
                 state = CASE WHEN attempts + 1 >= ?2 THEN 'failed' ELSE 'pending' END
             WHERE {}",
            UploadMove::ReleaseStranded.leaving_clause()
        ),
        params![now, i64::from(MAX_AUTO_RETRIES)],
    )
}

/// Release one upload a retired install left mid-flight, as
/// `release_stranded` does for every row, and answer whether it moved.
pub fn release_stranded_one(conn: &Connection, key: &UploadKey, now: i64) -> SqlResult<bool> {
    let changed = conn.execute(
        &format!(
            "UPDATE ride_uploads
             SET attempts = attempts + 1,
                 last_attempt_at = ?4,
                 last_error = 'The cache was cleared while this ride was uploading',
                 in_doubt = 1,
                 state = CASE WHEN attempts + 1 >= ?5 THEN 'failed' ELSE 'pending' END
             WHERE {KEY} AND {}",
            UploadMove::ReleaseStranded.leaving_clause()
        ),
        params![
            key.activity_id,
            key.target,
            key.account_ref,
            now,
            i64::from(MAX_AUTO_RETRIES)
        ],
    )?;
    Ok(changed > 0)
}

/// Stop the automatic uploads to `target` of every account but `account_ref`.
pub fn hold_other_accounts(conn: &Connection, target: &str, account_ref: &str) -> SqlResult<usize> {
    conn.execute(
        &format!(
            "UPDATE ride_uploads SET state = 'localOnly'
             WHERE target = ?1 AND account_ref <> ?2 AND {}",
            UploadMove::HoldForOtherAthlete.leaving_clause()
        ),
        params![target, account_ref],
    )
}

/// Requeue the permission-blocked uploads to `target` under `account_ref`,
/// and nobody else's.
pub fn release_permission_blocked(
    conn: &Connection,
    target: &str,
    account_ref: &str,
) -> SqlResult<usize> {
    conn.execute(
        &format!(
            "UPDATE ride_uploads SET state = 'pending', attempts = 0, last_attempt_at = NULL
             WHERE target = ?1 AND account_ref = ?2 AND {} AND NOT {}",
            UploadMove::ReleasePermissionBlocked.leaving_clause(),
            super::job_skips::left_alone_sql!("recordingUpload", "ride_uploads.activity_id")
        ),
        params![target, account_ref],
    )
}

/// Move every upload under the account `from` to the account `to`. A ride
/// that already has a row under `to` keeps it, and the row under `from` stays.
pub fn move_account(conn: &Connection, from: &str, to: &str) -> SqlResult<usize> {
    if from == to {
        return Ok(0);
    }
    conn.execute(
        "UPDATE OR IGNORE ride_uploads SET account_ref = ?2 WHERE account_ref = ?1",
        params![from, to],
    )
}

/// Queue the ride `activity_id` for intervals.icu under `account` again, at
/// the athlete's request, to be sent from its kept original. A ride with no
/// upload under the account opens one, and one that landed goes back to
/// `pending` with nothing of the landing kept. Either is marked in doubt, so
/// the send looks for the ride on the server before it posts.
///
/// Refused, writing nothing, while a live intervals.icu holder names the
/// ride, when no original is kept, or when a recording names the ride, whose
/// own upload is its recording's to send. Answers whether a row was queued.
pub fn reoffer(conn: &Connection, activity_id: &str, account: &str) -> SqlResult<bool> {
    let recorded: bool = conn.query_row(
        &format!(
            "SELECT EXISTS(SELECT 1 FROM recordings r WHERE {} = ?1)",
            super::recordings::ride_key_sql("r")
        ),
        params![activity_id],
        |row| row.get(0),
    )?;
    let kept: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM ride_originals WHERE activity_id = ?1)",
        params![activity_id],
        |row| row.get(0),
    )?;
    if recorded || !kept || ride_sources::live_intervals_ref(conn, activity_id).is_some() {
        return Ok(false);
    }
    let key = UploadKey::new(activity_id, INTERVALS, account);
    if get(conn, &key)?.is_none() {
        return open(
            conn,
            &RideUpload {
                in_doubt: true,
                ..RideUpload::new(&key, UploadStatus::Pending.as_str())
            },
        );
    }
    let changed = conn.execute(
        &format!(
            "UPDATE ride_uploads SET state = 'pending', upstream_ref = NULL, attempts = 0,
                 last_attempt_at = NULL, last_error = NULL, in_doubt = 1, linked = 0,
                 effort_sent = 0, held = 0, confirmed_at = NULL
             WHERE {KEY} AND {}",
            UploadMove::Reoffer.leaving_clause()
        ),
        params![key.activity_id, key.target, key.account_ref],
    )?;
    Ok(changed > 0)
}

/// Where an upload has got, as `state` stores it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum UploadStatus {
    Pending,
    Uploading,
    Uploaded,
    Failed,
    PermissionBlocked,
    LocalOnly,
}

impl UploadStatus {
    pub(crate) const ALL: [Self; 6] = [
        Self::Pending,
        Self::Uploading,
        Self::Uploaded,
        Self::Failed,
        Self::PermissionBlocked,
        Self::LocalOnly,
    ];

    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Uploading => "uploading",
            Self::Uploaded => "uploaded",
            Self::Failed => "failed",
            Self::PermissionBlocked => "permissionBlocked",
            Self::LocalOnly => "localOnly",
        }
    }

    pub(crate) fn parse(status: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.as_str() == status)
    }
}

/// The one state that stands for a ride's uploads in a list: the least
/// settled among them, in the order a failure, a block on a permission, an
/// attempt in flight, one waiting, one kept on the device and one landed.
/// A ride with no upload is `localOnly`.
pub fn summary_state<'a>(states: impl IntoIterator<Item = &'a str>) -> String {
    const LEAST_SETTLED_FIRST: [UploadStatus; 6] = [
        UploadStatus::Failed,
        UploadStatus::PermissionBlocked,
        UploadStatus::Uploading,
        UploadStatus::Pending,
        UploadStatus::LocalOnly,
        UploadStatus::Uploaded,
    ];
    let rank = |state: &str| {
        UploadStatus::parse(state)
            .and_then(|s| LEAST_SETTLED_FIRST.iter().position(|x| *x == s))
            .unwrap_or(0)
    };
    states
        .into_iter()
        .min_by_key(|s| rank(s))
        .unwrap_or(UploadStatus::LocalOnly.as_str())
        .to_string()
}

/// Every move an upload's state makes, the account-wide ones and the launch
/// release included, so the states each may leave from have one table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum UploadMove {
    Begin,
    Uploaded,
    Failed,
    Rejected,
    PermissionBlocked,
    HeldForAuth,
    HeldForNetwork,
    Requeue,
    ReleaseStranded,
    HoldForOtherAthlete,
    ReleasePermissionBlocked,
    Reoffer,
}

impl UploadMove {
    /// The states this move may leave from. A row in any other state refuses it.
    ///
    /// Only a request in flight has an outcome to report, so the failure and
    /// hold outcomes leave from `uploading` alone: a late one over a sign-in
    /// hold or a launch release would put the ride back in the queue. A
    /// success leaves from every state but `uploaded`, because the target
    /// holding the ride is a fact a refusal would lose and the next drain
    /// would duplicate. A rejection is read before the begin (the body is
    /// missing) and after the upload (the confirmation finds it gone). A
    /// requeue never takes a ride in flight or landed, since a pending row is
    /// what the drain sends. Only a re-offer leaves a landed ride, at the
    /// athlete's request once the target no longer holds it.
    pub(crate) const fn leaves_from(self) -> &'static [UploadStatus] {
        use UploadStatus as S;
        match self {
            Self::Begin => &[S::Pending],
            Self::Failed
            | Self::PermissionBlocked
            | Self::HeldForAuth
            | Self::HeldForNetwork
            | Self::ReleaseStranded => &[S::Uploading],
            Self::Rejected => &[S::Pending, S::Uploading, S::Uploaded],
            Self::Requeue => &[S::Pending, S::Failed, S::PermissionBlocked, S::LocalOnly],
            Self::Uploaded => &[
                S::Pending,
                S::Uploading,
                S::Failed,
                S::PermissionBlocked,
                S::LocalOnly,
            ],
            Self::HoldForOtherAthlete => &[S::Pending, S::Uploading, S::PermissionBlocked],
            Self::ReleasePermissionBlocked => &[S::PermissionBlocked],
            Self::Reoffer => &[S::Uploaded],
        }
    }

    fn allows(self, from: UploadStatus) -> bool {
        self.leaves_from().contains(&from)
    }

    /// `state IN (...)` over this move's from-set, for a statement that moves
    /// many rows at once.
    fn leaving_clause(self) -> String {
        let states: Vec<String> = self
            .leaves_from()
            .iter()
            .map(|s| format!("'{}'", s.as_str()))
            .collect();
        format!("state IN ({})", states.join(", "))
    }
}

/// One move of one upload, named by what happened rather than by where the
/// row ends up.
///
/// Every outcome carries `install`, the engine install the `Begin` it settles
/// answered, or for an outcome with no begin the install open when the work
/// that reached it started. The upload worker runs it under that install, so an
/// outcome that outlived a restore is refused rather than written into
/// another library.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UploadTransition {
    /// The request is about to go out.
    Begin,
    /// The target took the upload and answered this reference, `None` when
    /// it reported none. A success with no reference is still a success.
    Uploaded {
        install: f64,
        upstream_ref: Option<String>,
    },
    /// A retriable failure: the attempt is counted, and after the last one the
    /// ride parks as `failed`. The bytes are kept either way.
    Failed { install: f64, error: String },
    /// A rejection automatic retries cannot fix. The ride parks as `failed`.
    Rejected { install: f64, error: String },
    /// The grant lacks write permission.
    PermissionBlocked { install: f64 },
    /// A credential was refused. The ride waits with its attempts intact,
    /// because a 401 says nothing about the ride, and keeps the error so the
    /// library can say why it is waiting.
    HeldForAuth { install: f64, error: String },
    /// The transport failed, before or after the request reached the target.
    /// The ride waits with its attempts intact, stamped so the backoff still
    /// applies.
    HeldForNetwork { install: f64, error: String },
    /// A manual retry, or a requeue after an upgrade: back to `pending` with a
    /// clean slate.
    Requeue,
}

impl UploadTransition {
    pub(crate) fn upload_move(&self) -> UploadMove {
        match self {
            Self::Begin => UploadMove::Begin,
            Self::Uploaded { .. } => UploadMove::Uploaded,
            Self::Failed { .. } => UploadMove::Failed,
            Self::Rejected { .. } => UploadMove::Rejected,
            Self::PermissionBlocked { .. } => UploadMove::PermissionBlocked,
            Self::HeldForAuth { .. } => UploadMove::HeldForAuth,
            Self::HeldForNetwork { .. } => UploadMove::HeldForNetwork,
            Self::Requeue => UploadMove::Requeue,
        }
    }
}

/// Why a transition wrote nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UploadRefusal {
    /// No recording or upload has the id.
    NoRecording,
    /// The row's state is not one the transition may leave from.
    IllegalTransition,
    /// The ride is already uploaded under another reference.
    AnotherActivity,
}

/// What a transition did. A refusal is an answer, not an error, and writes
/// nothing, so a caller can stop on it.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfiUploadTransitionAnswer {
    pub applied: bool,
    pub refusal: Option<UploadRefusal>,
    /// The state the row was in when the transition read it, `None` when no
    /// row was read.
    pub found: Option<String>,
    /// The state the row is in now.
    pub status: Option<String>,
    /// The attempts counted against the ride now.
    pub retry_count: u32,
    /// The install the transition ran under. A begin's answer is the attempt,
    /// handed back with its outcome.
    pub install: f64,
}

impl FfiUploadTransitionAnswer {
    /// A refusal that read no row: the id is unknown, or the install moved.
    pub(crate) fn refused_unread(refusal: UploadRefusal, install: f64) -> Self {
        Self {
            applied: false,
            refusal: Some(refusal),
            found: None,
            status: None,
            retry_count: 0,
            install,
        }
    }
}

/// Write the link a landed upload owes the ride: the holder `ride_sources`
/// keeps for the target under the account the upload went to and, for
/// intervals.icu, the id on the ride's row. A target that is no source of a
/// library holds no ride, so its upload row is all that names it.
/// Answers whether the ride is linked to `upstream_ref` now.
///
/// An intervals.icu upload links here only when the ride's row is stored and
/// nothing else holds the id. A row not yet written, or a copy the sync stored
/// first under the id, is left for `record_upload`, which merges the two, and
/// the row stays unlinked until it has.
fn link_landed(
    conn: &Connection,
    key: &UploadKey,
    upstream_ref: &str,
    now: i64,
) -> SqlResult<bool> {
    let Some(kind) = SourceKind::parse(&key.target) else {
        return Ok(true);
    };
    let first_seen = now.div_euclid(1000);
    // The account the upload went to holds the ride. An upload under none is
    // held under the account the library's source of the target names.
    let account = if key.account_ref.is_empty() {
        ride_sources::account_for(conn, kind)?
    } else {
        key.account_ref.clone()
    };
    if kind != SourceKind::Intervals {
        ride_sources::record(
            conn,
            &key.activity_id,
            kind,
            &account,
            upstream_ref,
            first_seen,
        )?;
        return Ok(true);
    }
    let tracked: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?1)",
        [&key.activity_id],
        |row| row.get(0),
    )?;
    let stored: bool = tracked
        || conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
            [&key.activity_id],
            |row| row.get(0),
        )?;
    if !stored {
        return Ok(false);
    }
    // A holder that left intervals.icu names nothing now, so an upload sent
    // again after it left links as the ride's holder.
    if let Some(linked) = ride_sources::live_intervals_ref(conn, &key.activity_id) {
        return Ok(linked == upstream_ref);
    }
    if super::activity::synced_copy_of(conn, &key.activity_id, upstream_ref)?.is_some() {
        return Ok(false);
    }
    ride_sources::record(
        conn,
        &key.activity_id,
        kind,
        &account,
        upstream_ref,
        first_seen,
    )?;
    if tracked {
        super::activity::reopen_retired_elevation(conn, &key.activity_id)?;
    }
    Ok(true)
}

/// Apply one transition to one upload, if the table allows it from the state
/// the row is in, on `conn`, inside the caller's transaction. `now` is epoch
/// milliseconds.
///
/// A landing writes the ride's link in the same transaction, so a failure
/// between the state and the link leaves neither. The install an outcome
/// carries is not checked here, and the answer's `install` is 0.
pub fn apply(
    conn: &Connection,
    key: &UploadKey,
    transition: &UploadTransition,
    now: i64,
) -> SqlResult<FfiUploadTransitionAnswer> {
    let Some(found) = get(conn, key)? else {
        return Ok(FfiUploadTransitionAnswer::refused_unread(
            UploadRefusal::NoRecording,
            0.0,
        ));
    };
    let answer = |applied: bool, refusal: Option<UploadRefusal>, row: &RideUpload| {
        FfiUploadTransitionAnswer {
            applied,
            refusal,
            found: Some(found.state.clone()),
            status: Some(row.state.clone()),
            retry_count: row.attempts,
            install: 0.0,
        }
    };

    let from = UploadStatus::parse(&found.state);
    if let (UploadTransition::Uploaded { upstream_ref, .. }, Some(UploadStatus::Uploaded)) =
        (transition, from)
    {
        // The same answer twice is one upload. Another reference for a ride
        // that landed is refused rather than overwriting the first link.
        return Ok(if found.upstream_ref == *upstream_ref {
            answer(true, None, &found)
        } else {
            answer(false, Some(UploadRefusal::AnotherActivity), &found)
        });
    }
    if !from.is_some_and(|from| transition.upload_move().allows(from)) {
        return Ok(answer(
            false,
            Some(UploadRefusal::IllegalTransition),
            &found,
        ));
    }

    // Every write is guarded on the state read above, so the row cannot have
    // moved between the read and the write.
    let was = found.state.as_str();
    let (id, target, account) = (&key.activity_id, &key.target, &key.account_ref);
    let guarded = format!("{KEY} AND state = ?4");
    match transition {
        UploadTransition::Begin if close_if_held(conn, key, now)? => {
            let now_row = get(conn, key)?.unwrap_or_else(|| found.clone());
            return Ok(answer(
                false,
                Some(UploadRefusal::AnotherActivity),
                &now_row,
            ));
        }
        UploadTransition::Begin => conn.execute(
            &format!("UPDATE ride_uploads SET state = 'uploading' WHERE {guarded}"),
            params![id, target, account, was],
        )?,
        UploadTransition::Uploaded { upstream_ref, .. } => {
            let changed = conn.execute(
                &format!(
                    "UPDATE ride_uploads SET state = 'uploaded', upstream_ref = ?5,
                         last_error = NULL, in_doubt = 0
                     WHERE {guarded}"
                ),
                params![id, target, account, was, upstream_ref],
            )?;
            if changed > 0
                && let Some(upstream_ref) = upstream_ref
                && link_landed(conn, key, upstream_ref, now)?
            {
                set_linked(conn, key)?;
            }
            changed
        }
        UploadTransition::Failed { error, .. } => conn.execute(
            &format!(
                "UPDATE ride_uploads
                 SET attempts = attempts + 1,
                     last_attempt_at = ?5,
                     last_error = ?6,
                     state = CASE WHEN attempts + 1 >= ?7 THEN 'failed' ELSE 'pending' END
                 WHERE {guarded}"
            ),
            params![
                id,
                target,
                account,
                was,
                now,
                error,
                i64::from(MAX_AUTO_RETRIES)
            ],
        )?,
        UploadTransition::Rejected { error, .. } => {
            // The ride's row loses the reference the confirmation found gone,
            // so a manual retry reuses the provisional row.
            if let Some(upstream_ref) = found.upstream_ref.as_deref() {
                conn.execute(
                    "DELETE FROM ride_sources
                     WHERE kind = ?1 AND activity_id = ?2 AND upstream_ref = ?3",
                    params![target, id, upstream_ref],
                )?;
            }
            conn.execute(
                &format!(
                    "UPDATE ride_uploads SET state = 'failed', last_error = ?5,
                         last_attempt_at = ?6, upstream_ref = NULL, linked = 0
                     WHERE {guarded}"
                ),
                params![id, target, account, was, error, now],
            )?
        }
        UploadTransition::PermissionBlocked { .. } => conn.execute(
            &format!(
                "UPDATE ride_uploads SET state = 'permissionBlocked', last_attempt_at = ?5
                 WHERE {guarded}"
            ),
            params![id, target, account, was, now],
        )?,
        UploadTransition::HeldForAuth { error, .. } => conn.execute(
            &format!("UPDATE ride_uploads SET state = 'pending', last_error = ?5 WHERE {guarded}"),
            params![id, target, account, was, error],
        )?,
        UploadTransition::HeldForNetwork { error, .. } => conn.execute(
            &format!(
                "UPDATE ride_uploads SET state = 'pending', last_error = ?5, last_attempt_at = ?6
                 WHERE {guarded}"
            ),
            params![id, target, account, was, error, now],
        )?,
        UploadTransition::Requeue => conn.execute(
            &format!(
                "UPDATE ride_uploads SET state = 'pending', attempts = 0,
                     last_attempt_at = NULL, last_error = NULL
                 WHERE {guarded}"
            ),
            params![id, target, account, was],
        )?,
    };
    let now_row = get(conn, key)?.unwrap_or_else(|| found.clone());
    Ok(answer(true, None, &now_row))
}

#[cfg(test)]
#[path = "tests/ride_uploads.rs"]
mod tests;
