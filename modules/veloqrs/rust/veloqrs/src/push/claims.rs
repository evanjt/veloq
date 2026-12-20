//! What each post-activity entry claimed, and the numbers it was judged on.
//!
//! `push_runs` says how a run ended and what the tray was handed. That is not
//! enough to answer a complaint: an athlete told of a PR who opens the screen
//! days later and sees another figure cannot be told whether the claim was
//! false when posted, or true and moved since by a recut, a regroup or a new
//! attempt. So each run that settles an entry also writes the rung, the sport
//! compared, the ids and times either side of the comparison, and whether the
//! ride's route had settled when the ladder read, from the same snapshot the
//! sentence was built from.
//!
//! The record describes the activity's data, so it goes with the activity
//! and is kept longer than the twenty-run ring. It stays on the device: it is
//! derived, never backed up, never logged and never sent anywhere.

use crate::notifications::ClaimFacts;
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

/// The most claims kept.
pub const KEPT_ROWS: i64 = 200;

/// The oldest claim kept, in days before the newest one written.
pub const KEPT_DAYS: i64 = 90;

/// Which way the activity reached the phone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClaimPath {
    /// The intervals.icu webhook, handled by the Android worker.
    Webhook,
    /// The intervals.icu webhook, handled by the iOS notification service
    /// extension.
    IosExtension,
    /// A Garmin original the phone pulled.
    GarminPull,
    /// A session read from a health store.
    HealthRead,
}

impl ClaimPath {
    /// The word stored. Stable, since old rows keep it.
    pub fn as_str(self) -> &'static str {
        match self {
            ClaimPath::Webhook => "webhook",
            ClaimPath::IosExtension => "ios-extension",
            ClaimPath::GarminPull => "garmin-pull",
            ClaimPath::HealthRead => "health-read",
        }
    }

    /// The path an intervals.icu push takes on this platform.
    pub fn of_webhook() -> Self {
        if cfg!(target_os = "ios") {
            ClaimPath::IosExtension
        } else {
            ClaimPath::Webhook
        }
    }
}

/// What a run knew about its entry beyond the title and body: the ladder's
/// finding and figures when it ran, and the run's own circumstances.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Claim {
    /// The id intervals.icu named the activity by, when the run had one.
    pub upstream_id: Option<String>,
    /// The webhook event the push carried, when the platform passed it on.
    pub event_type: Option<String>,
    /// The ladder's rung, `None` when the ladder did not run.
    pub rung: Option<&'static str>,
    /// The finding whole, with no name given up to the cap.
    pub sentence: Option<String>,
    /// The locale of the templates the sentence was built from.
    pub locale: Option<String>,
    /// Whether the route membership had settled when the ladder read: `None`
    /// for a run that waited on no regroup.
    pub settled: Option<bool>,
    pub facts: Option<ClaimFacts>,
}

/// One claim as written, for a reader.
#[derive(Debug, Clone, PartialEq)]
pub struct RecordedClaim {
    pub id: i64,
    pub ts: i64,
    pub activity_id: String,
    pub upstream_id: Option<String>,
    pub event_type: Option<String>,
    pub path: String,
    pub outcome: String,
    pub placement: String,
    pub rung: String,
    pub sport_type: Option<String>,
    pub title: String,
    pub body: String,
    pub sentence: Option<String>,
    pub locale: Option<String>,
    pub settled: Option<bool>,
    /// The figures as JSON, `{}` when the ladder did not run.
    pub facts: String,
    pub delivered_at: Option<i64>,
}

/// A claim as a screen reads it: what the entry said, and what it was judged
/// on.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiNotificationClaim {
    /// Seconds since the epoch.
    /// Unit: epoch_second.
    pub ts: f64,
    pub title: String,
    pub body: String,
    /// The ladder's rung, `none` for a plain entry.
    pub rung: String,
    /// `webhook`, `ios-extension`, `garmin-pull` or `health-read`.
    pub path: String,
    /// `post`, `withhold` or `replace`.
    pub placement: String,
    pub sport_type: Option<String>,
    /// The finding whole, when the ladder ran.
    pub sentence: Option<String>,
    /// Whether the route membership had settled when the ladder read.
    pub settled: Option<bool>,
    /// The figures the finding was judged on, as JSON.
    pub facts: String,
}

impl From<RecordedClaim> for FfiNotificationClaim {
    fn from(claim: RecordedClaim) -> Self {
        FfiNotificationClaim {
            ts: claim.ts as f64,
            title: claim.title,
            body: claim.body,
            rung: claim.rung,
            path: claim.path,
            placement: claim.placement,
            sport_type: claim.sport_type,
            sentence: claim.sentence,
            settled: claim.settled,
            facts: claim.facts,
        }
    }
}

/// The entry a claim is about, as the run settled it.
pub struct Settled<'a> {
    pub activity_id: &'a str,
    pub path: ClaimPath,
    pub outcome: &'a str,
    pub placement: super::runs::Placement,
    pub title: &'a str,
    pub body: &'a str,
}

fn placement_word(placement: super::runs::Placement) -> &'static str {
    match placement {
        super::runs::Placement::Post => "post",
        super::runs::Placement::Withhold => "withhold",
        super::runs::Placement::Replace => "replace",
    }
}

/// Write one claim and trim the table to [`KEPT_ROWS`] and [`KEPT_DAYS`], on
/// the caller's connection, so it lands in the transaction of the run it
/// belongs to.
///
/// A withheld entry is recorded with no delivery time: the tray was not
/// handed it.
pub(crate) fn write(conn: &Connection, settled: &Settled<'_>, claim: &Claim) -> SqlResult<()> {
    let facts = claim
        .facts
        .as_ref()
        .and_then(|facts| serde_json::to_string(facts).ok())
        .unwrap_or_else(|| "{}".to_string());
    let delivered = settled.placement != super::runs::Placement::Withhold;
    conn.prepare_cached(
        "INSERT INTO push_claims (ts, activity_id, upstream_id, event_type, path, outcome,
             placement, rung, sport_type, title, body, sentence, locale, settled, facts,
             delivered_at)
         VALUES (strftime('%s', 'now'), ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
             ?14, CASE WHEN ?15 THEN strftime('%s', 'now') END)",
    )?
    .execute(params![
        settled.activity_id,
        claim.upstream_id,
        claim.event_type,
        settled.path.as_str(),
        settled.outcome,
        placement_word(settled.placement),
        claim.rung.unwrap_or("none"),
        claim.facts.as_ref().and_then(|f| f.sport_type.clone()),
        settled.title,
        settled.body,
        claim.sentence,
        claim.locale,
        claim.settled,
        facts,
        delivered,
    ])?;
    conn.prepare_cached(
        "DELETE FROM push_claims
         WHERE ts < (SELECT MAX(ts) FROM push_claims) - ?1
            OR id NOT IN (SELECT id FROM push_claims ORDER BY id DESC LIMIT ?2)",
    )?
    .execute(params![KEPT_DAYS * 86_400, KEPT_ROWS])?;
    Ok(())
}

/// Mark the newest delivered claim for `activity_id` as not yet presented:
/// its entry was put forward while nothing was listening.
pub(crate) fn mark_undelivered(conn: &Connection, activity_id: &str) -> SqlResult<usize> {
    conn.execute(
        "UPDATE push_claims SET delivered_at = NULL
         WHERE id = (SELECT id FROM push_claims
                     WHERE activity_id = ?1 AND placement <> 'withhold'
                     ORDER BY id DESC LIMIT 1)",
        [activity_id],
    )
}

/// Stamp the newest undelivered claim for `activity_id` as presented now.
pub(crate) fn mark_delivered(conn: &Connection, activity_id: &str) -> SqlResult<usize> {
    conn.execute(
        "UPDATE push_claims SET delivered_at = strftime('%s', 'now')
         WHERE id = (SELECT id FROM push_claims
                     WHERE activity_id = ?1 AND placement <> 'withhold'
                     ORDER BY id DESC LIMIT 1)
           AND delivered_at IS NULL",
        [activity_id],
    )
}

/// The claims kept for `activity_id`, newest first.
pub fn claims_of(conn: &Connection, activity_id: &str) -> SqlResult<Vec<RecordedClaim>> {
    let mut stmt = conn.prepare(
        "SELECT id, ts, activity_id, upstream_id, event_type, path, outcome, placement, rung,
                sport_type, title, body, sentence, locale, settled, facts, delivered_at
         FROM push_claims WHERE activity_id = ?1 ORDER BY id DESC",
    )?;
    stmt.query_map([activity_id], read_row)?.collect()
}

/// The newest claim kept for `activity_id` whose entry reached the tray.
pub fn delivered_claim(conn: &Connection, activity_id: &str) -> SqlResult<Option<RecordedClaim>> {
    conn.query_row(
        "SELECT id, ts, activity_id, upstream_id, event_type, path, outcome, placement, rung,
                sport_type, title, body, sentence, locale, settled, facts, delivered_at
         FROM push_claims WHERE activity_id = ?1 AND delivered_at IS NOT NULL
         ORDER BY id DESC LIMIT 1",
        [activity_id],
        read_row,
    )
    .optional()
}

/// The claim written in the transaction of the run stamped `run_ts` for
/// `activity_id`. The two rows are written in one transaction and carry no
/// shared key, so the claim is the newest of the ride written no later than
/// the run and at most a second before it.
pub fn claim_of_run(
    conn: &Connection,
    activity_id: &str,
    run_ts: i64,
) -> SqlResult<Option<RecordedClaim>> {
    conn.query_row(
        "SELECT id, ts, activity_id, upstream_id, event_type, path, outcome, placement, rung,
                sport_type, title, body, sentence, locale, settled, facts, delivered_at
         FROM push_claims WHERE activity_id = ?1 AND ts BETWEEN ?2 - 1 AND ?2
         ORDER BY id DESC LIMIT 1",
        params![activity_id, run_ts],
        read_row,
    )
    .optional()
}

fn read_row(row: &rusqlite::Row<'_>) -> SqlResult<RecordedClaim> {
    Ok(RecordedClaim {
        id: row.get(0)?,
        ts: row.get(1)?,
        activity_id: row.get(2)?,
        upstream_id: row.get(3)?,
        event_type: row.get(4)?,
        path: row.get(5)?,
        outcome: row.get(6)?,
        placement: row.get(7)?,
        rung: row.get(8)?,
        sport_type: row.get(9)?,
        title: row.get(10)?,
        body: row.get(11)?,
        sentence: row.get(12)?,
        locale: row.get(13)?,
        settled: row.get(14)?,
        facts: row.get(15)?,
        delivered_at: row.get(16)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::PersistentEngine;
    use crate::push::runs::Placement;

    fn engine() -> (tempfile::TempDir, PersistentEngine) {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let db = tmp.path().join("routes.db");
        let engine = PersistentEngine::new(db.to_str().expect("path")).expect("engine");
        (tmp, engine)
    }

    fn settled(activity_id: &str) -> Settled<'_> {
        Settled {
            activity_id,
            path: ClaimPath::Webhook,
            outcome: "posted",
            placement: Placement::Post,
            title: "New PR",
            body: "PR on Hill",
        }
    }

    /// Scenario: a phone whose clock was corrected backwards between two
    /// claims, and a table past its row limit.
    ///
    /// Expected behaviour: the trim keeps the newest rows by insertion order,
    /// so the claim just written is never the one deleted.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_trim_keeps_the_newest_claims_by_insertion_order() {
        let (_tmp, engine) = engine();
        for n in 0..KEPT_ROWS {
            write(&engine.db, &settled(&format!("a{n}")), &Claim::default()).expect("the write");
        }
        engine
            .db
            .execute("UPDATE push_claims SET ts = ts + 600", [])
            .expect("a fast clock");

        write(&engine.db, &settled("late"), &Claim::default()).expect("the write");

        assert_eq!(claims_of(&engine.db, "late").expect("the read").len(), 1);
        assert!(claims_of(&engine.db, "a0").expect("the read").is_empty());
        let kept: i64 = engine
            .db
            .query_row("SELECT COUNT(*) FROM push_claims", [], |row| row.get(0))
            .expect("the count");
        assert_eq!(kept, KEPT_ROWS);
    }

    /// Scenario: a claim older than the kept window, and a new one written.
    ///
    /// Expected behaviour: the old claim goes, the new one stays.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_claim_past_the_kept_window_is_trimmed() {
        let (_tmp, engine) = engine();
        write(&engine.db, &settled("old"), &Claim::default()).expect("the write");
        engine
            .db
            .execute(
                "UPDATE push_claims SET ts = ts - ?1",
                [(KEPT_DAYS + 1) * 86_400],
            )
            .expect("an old claim");

        write(&engine.db, &settled("new"), &Claim::default()).expect("the write");

        assert!(claims_of(&engine.db, "old").expect("the read").is_empty());
        assert_eq!(claims_of(&engine.db, "new").expect("the read").len(), 1);
    }

    /// Scenario: a pulled ride's entry is put forward while no observer is
    /// registered, and later presented.
    ///
    /// Expected behaviour: the claim has no delivery time until the app says
    /// it presented the entry.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_owed_entry_is_delivered_only_once_presented() {
        let (_tmp, engine) = engine();
        write(&engine.db, &settled("a1"), &Claim::default()).expect("the write");

        mark_undelivered(&engine.db, "a1").expect("the mark");
        assert_eq!(delivered_claim(&engine.db, "a1").expect("the read"), None);

        mark_delivered(&engine.db, "a1").expect("the mark");
        assert!(
            delivered_claim(&engine.db, "a1")
                .expect("the read")
                .is_some()
        );
    }
}
