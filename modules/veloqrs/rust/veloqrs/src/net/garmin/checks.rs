//! What each background Garmin check did, kept where the Developer Dashboard
//! can read it.
//!
//! The check runs in a process with no JavaScript, and a device build logs at
//! `Warn`, so the lane's refusal count and hold, which live in memory, and an
//! `info!` line reach nobody with the phone in hand. One row is written when a
//! check ends, however it ends, so "no Garmin alert came" has an answer: the
//! stored hold was running, the key was missing, Garmin refused, or the check
//! ran out of time.
//!
//! A row holds counts, words and times, and no key, token or ride content.

use chrono::{DateTime, Utc};
use rusqlite::{Connection, params};

/// How many rows are kept: a check every two hours is over a month of them.
pub(crate) const KEPT: i64 = 400;

/// What started a check.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Trigger {
    /// The system's periodic wake, with no JavaScript in the process.
    Background,
    /// A check the app started.
    App,
}

impl Trigger {
    fn as_str(self) -> &'static str {
        match self {
            Trigger::Background => "background",
            Trigger::App => "app",
        }
    }
}

/// How a check ended. The words are stable, since old rows keep them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CheckOutcome {
    Checked,
    /// The stored hold was still running, so no request was sent.
    Held,
    NoKey,
    /// The check ran, and the athlete has notifications off, so nothing posts.
    NotificationsOff,
    Offline,
    Refused,
    Failed,
    /// The deadline passed before every new ride was fetched.
    OutOfTime,
}

impl CheckOutcome {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            CheckOutcome::Checked => "checked",
            CheckOutcome::Held => "held",
            CheckOutcome::NoKey => "no-key",
            CheckOutcome::NotificationsOff => "notifications-off",
            CheckOutcome::Offline => "offline",
            CheckOutcome::Refused => "refused",
            CheckOutcome::Failed => "failed",
            CheckOutcome::OutOfTime => "out-of-time",
        }
    }
}

/// Whether the check paid a token exchange.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TokenUse {
    Reused,
    Exchanged,
}

impl TokenUse {
    fn as_str(self) -> &'static str {
        match self {
            TokenUse::Reused => "reused",
            TokenUse::Exchanged => "exchanged",
        }
    }
}

/// Which request a refusal met.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RequestKind {
    TokenExchange,
    List,
    Download,
}

impl RequestKind {
    fn as_str(self) -> &'static str {
        match self {
            RequestKind::TokenExchange => "token",
            RequestKind::List => "list",
            RequestKind::Download => "download",
        }
    }
}

/// A refusal a check met.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Refusal {
    pub status: u16,
    pub request: RequestKind,
    pub retry_after_secs: Option<u64>,
}

/// The client's running totals, read before and after a check.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Tally {
    pub sent: u64,
    pub refused: u64,
    pub last_refusal: Option<crate::net::governor::GarminRefusalNote>,
    pub exchanges: u32,
    pub request: RequestKind,
}

/// One check, as its row keeps it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CheckRecord {
    pub started_at: DateTime<Utc>,
    pub took: std::time::Duration,
    pub trigger: Trigger,
    pub outcome: CheckOutcome,
    pub requests: u32,
    pub token: Option<TokenUse>,
    pub refusal: Option<Refusal>,
    /// When the lane lifts, for a refusal or a hold.
    pub hold_until: Option<DateTime<Utc>>,
    pub listed: u32,
    pub new: u32,
    pub posted: u32,
    /// Seconds from a posted ride's end to its post: the smallest and the
    /// largest of the run.
    pub fastest_post_secs: Option<i64>,
    pub slowest_post_secs: Option<i64>,
}

impl CheckRecord {
    /// A check that ended before it asked Garmin anything.
    pub(crate) fn unsent(
        started_at: DateTime<Utc>,
        trigger: Trigger,
        outcome: CheckOutcome,
    ) -> Self {
        Self {
            started_at,
            took: std::time::Duration::ZERO,
            trigger,
            outcome,
            requests: 0,
            token: None,
            refusal: None,
            hold_until: None,
            listed: 0,
            new: 0,
            posted: 0,
            fastest_post_secs: None,
            slowest_post_secs: None,
        }
    }
}

/// Record one check, and trim the table to the newest `kept` rows.
pub(crate) fn write(conn: &Connection, record: &CheckRecord, kept: i64) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO garmin_checks (started_at, took_ms, trigger, outcome, requests, token,
             refusal_status, refusal_request, retry_after_secs, hold_until,
             rides_listed, rides_new, rides_posted, fastest_post_secs, slowest_post_secs)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            record.started_at.timestamp_millis(),
            i64::try_from(record.took.as_millis()).unwrap_or(i64::MAX),
            record.trigger.as_str(),
            record.outcome.as_str(),
            record.requests,
            record.token.map(TokenUse::as_str),
            record.refusal.map(|r| r.status),
            record.refusal.map(|r| r.request.as_str()),
            record
                .refusal
                .and_then(|r| r.retry_after_secs)
                .and_then(|s| i64::try_from(s).ok()),
            record.hold_until.map(|until| until.timestamp_millis()),
            record.listed,
            record.new,
            record.posted,
            record.fastest_post_secs,
            record.slowest_post_secs,
        ],
    )?;
    conn.execute(
        "DELETE FROM garmin_checks WHERE id NOT IN
             (SELECT id FROM garmin_checks ORDER BY started_at DESC, id DESC LIMIT ?)",
        params![kept],
    )?;
    Ok(())
}

/// One check as the Developer Dashboard shows it, beside a push run: when it
/// happened, how it ended and a sentence on what Garmin answered, then the
/// figures behind it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGarminCheck {
    /// Seconds since the epoch, the unit every other date on the surface uses.
    pub ts: f64,
    pub outcome: String,
    /// The refusal or hold in a sentence, or nothing for the outcomes that are
    /// their own explanation.
    pub detail: Option<String>,
    pub trigger: String,
    pub took_ms: u32,
    pub requests: u32,
    /// `reused` or `exchanged`, or nothing when no request was sent.
    pub token: Option<String>,
    pub refusal_status: Option<u32>,
    /// `token`, `list` or `download`.
    pub refusal_request: Option<String>,
    pub retry_after_secs: Option<u32>,
    /// Seconds since the epoch the lane lifts, for a refusal or a hold.
    pub hold_until: Option<f64>,
    pub rides_listed: u32,
    pub rides_new: u32,
    pub rides_posted: u32,
    pub fastest_post_secs: Option<f64>,
    pub slowest_post_secs: Option<f64>,
}

/// The newest [`KEPT`] rows, newest first, off one connection.
pub fn read_from(conn: &Connection, limit: i64) -> Option<Vec<FfiGarminCheck>> {
    let mut stmt = conn
        .prepare(
            "SELECT started_at, took_ms, trigger, outcome, requests, token, refusal_status,
                    refusal_request, retry_after_secs, hold_until, rides_listed, rides_new,
                    rides_posted, fastest_post_secs, slowest_post_secs
             FROM garmin_checks ORDER BY started_at DESC, id DESC LIMIT ?",
        )
        .ok()?;
    let rows = stmt
        .query_map([limit], |row| {
            let refusal_status: Option<u32> = row.get(6)?;
            let refusal_request: Option<String> = row.get(7)?;
            let retry_after_secs: Option<u32> = row.get(8)?;
            let hold_until: Option<i64> = row.get(9)?;
            let outcome: String = row.get(3)?;
            Ok(FfiGarminCheck {
                ts: row.get::<_, i64>(0)? as f64 / 1000.0,
                detail: detail_of(
                    &outcome,
                    refusal_status,
                    refusal_request.as_deref(),
                    retry_after_secs,
                ),
                outcome,
                took_ms: row.get(1)?,
                trigger: row.get(2)?,
                requests: row.get(4)?,
                token: row.get(5)?,
                refusal_status,
                refusal_request,
                retry_after_secs,
                hold_until: hold_until.map(|ms| ms as f64 / 1000.0),
                rides_listed: row.get(10)?,
                rides_new: row.get(11)?,
                rides_posted: row.get(12)?,
                fastest_post_secs: row.get::<_, Option<i64>>(13)?.map(|s| s as f64),
                slowest_post_secs: row.get::<_, Option<i64>>(14)?.map(|s| s as f64),
            })
        })
        .ok()?
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    Some(rows)
}

fn detail_of(
    outcome: &str,
    status: Option<u32>,
    request: Option<&str>,
    retry_after_secs: Option<u32>,
) -> Option<String> {
    if outcome != "refused" {
        return None;
    }
    let mut sentence = format!(
        "{} on the {} request",
        status.map_or_else(|| "refused".to_string(), |s| s.to_string()),
        request.unwrap_or("first")
    );
    if let Some(secs) = retry_after_secs {
        sentence.push_str(&format!(", retry after {secs}s"));
    }
    Some(sentence)
}

/// The newest checks off the read pool, for the Developer Dashboard. An
/// install with none, or with no open engine, answers none.
pub fn recent() -> Vec<FfiGarminCheck> {
    crate::persistence::read_pool::with_read_conn(|conn| read_from(conn, 50))
        .unwrap_or_default()
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::PersistentEngine;

    fn engine() -> (tempfile::TempDir, PersistentEngine) {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let db = tmp.path().join("routes.db");
        let engine = PersistentEngine::new(db.to_str().expect("path")).expect("engine");
        (tmp, engine)
    }

    fn record_at(ms: i64) -> CheckRecord {
        CheckRecord::unsent(
            DateTime::from_timestamp_millis(ms).expect("a time"),
            Trigger::Background,
            CheckOutcome::Checked,
        )
    }

    /// Scenario: four hundred checks are on file and another ends.
    ///
    /// Expected behaviour: the table holds four hundred rows, the oldest gone.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_401st_row_trims_the_oldest() {
        let (_tmp, engine) = engine();
        for n in 0..=KEPT {
            write(&engine.db, &record_at(1_000 + n), KEPT).expect("the write");
        }

        let rows = read_from(&engine.db, KEPT + 10).expect("the read");

        assert_eq!(rows.len(), KEPT as usize);
        assert_eq!(rows[0].ts, (1_000 + KEPT) as f64 / 1000.0, "newest first");
        assert_eq!(
            rows.last().expect("a row").ts,
            1_001.0 / 1000.0,
            "the first row was trimmed"
        );
    }

    /// Expected behaviour: a refusal reads back with its status, request,
    /// Retry-After and hold, and a sentence a person can read.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refusal_reads_back_with_its_figures() {
        let (_tmp, engine) = engine();
        let mut record = record_at(5_000);
        record.outcome = CheckOutcome::Refused;
        record.requests = 1;
        record.token = Some(TokenUse::Reused);
        record.refusal = Some(Refusal {
            status: 429,
            request: RequestKind::List,
            retry_after_secs: Some(600),
        });
        record.hold_until = DateTime::from_timestamp_millis(605_000);
        write(&engine.db, &record, KEPT).expect("the write");

        let row = read_from(&engine.db, 1).expect("the read").remove(0);

        assert_eq!(row.outcome, "refused");
        assert_eq!(row.refusal_status, Some(429));
        assert_eq!(row.refusal_request.as_deref(), Some("list"));
        assert_eq!(row.retry_after_secs, Some(600));
        assert_eq!(row.hold_until, Some(605.0));
        assert_eq!(row.token.as_deref(), Some("reused"));
        assert_eq!(
            row.detail.as_deref(),
            Some("429 on the list request, retry after 600s")
        );
    }
}
