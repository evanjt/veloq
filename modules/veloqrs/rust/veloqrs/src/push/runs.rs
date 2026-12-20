//! What each native push run did, kept where the Developer Dashboard can read
//! it.
//!
//! The Android worker has no JavaScript in its process, so it cannot reach the
//! `AsyncStorage` ring the background insight task writes, and a device build
//! logs at `Warn`, so an `info!` line reaches nobody with the phone in hand.
//! The engine is the one thing both the worker and the dashboard can see, so
//! the run goes in a table.
//!
//! Every run ends in exactly one [`PushRunOutcome`], including the ones that
//! post nothing. That is the whole point: "the tray shows only the placeholder"
//! has four answers and the athlete's phone could tell them apart from none of
//! them.

/// How one native push run ended.
///
/// Only notifications off is silent. The ladder finding nothing worth a
/// sentence, or no string bundle having been pushed yet (a fresh install whose
/// JavaScript has not had a full launch), post the plain entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushRunOutcome {
    Posted,
    NotificationsOff,
    AthleteMismatch,
    NothingWorthPosting,
    /// The ride is stored, but it started longer ago than a ride is news, so
    /// the push posts nothing for it.
    NotNews,
    NoStringBundle,
    Failed,
    /// The run had an entry for a ride the tray already held one for, and
    /// nothing in it was new, so it posted nothing.
    Unchanged,
    /// The entry was recorded while no observer was registered, so nothing
    /// presented it. It is not announced: a later push for the ride still
    /// posts, and the registration that follows presents it.
    Owed,
}

impl PushRunOutcome {
    /// The word stored and shown. Stable, since old rows keep it.
    pub fn as_str(self) -> &'static str {
        match self {
            PushRunOutcome::Posted => "posted",
            PushRunOutcome::NotificationsOff => "notifications-off",
            PushRunOutcome::AthleteMismatch => "athlete-mismatch",
            PushRunOutcome::NothingWorthPosting => "nothing-worth-posting",
            PushRunOutcome::NotNews => "not-news",
            PushRunOutcome::NoStringBundle => "no-string-bundle",
            PushRunOutcome::Failed => "failed",
            PushRunOutcome::Unchanged => "unchanged",
            PushRunOutcome::Owed => "owed",
        }
    }
}

/// How many runs are kept. Twenty is what the JavaScript task's ring holds,
/// and a dashboard list longer than that is scrolled past rather than read.
/// The newest posted entry of each ride is kept beyond this while the ride is
/// news, since the next run for the ride is compared with it.
const KEPT: i64 = 20;

/// One run of `activity_push_json`, as the dashboard shows it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPushRun {
    /// Seconds since the epoch, the unit every other date on the surface uses.
    pub ts: f64,
    pub activity_id: String,
    pub outcome: String,
    /// The sentence behind a `failed`, or nothing for the outcomes that are
    /// their own explanation.
    pub detail: Option<String>,
    /// The title and body the run put in the tray, `None` for a run that put
    /// nothing there.
    pub posted_title: Option<String>,
    pub posted_body: Option<String>,
    /// What the run's entry claimed and the figures behind it, `None` for a
    /// run that settled no entry.
    pub claim: Option<super::claims::FfiNotificationClaim>,
}

/// Record one run, and trim the table to the newest [`KEPT`].
///
/// Best effort, and deliberately so: a diagnostic that fails a push is worse
/// than no diagnostic. It takes the writer, which a sync page may be holding,
/// and the run is over by the time it is called, so nothing is waiting on it.
pub fn record(activity_id: &str, outcome: PushRunOutcome, detail: Option<&str>) {
    record_for(
        crate::persistence::engine_install(),
        activity_id,
        outcome,
        detail,
    );
}

/// [`record`] against the library a run started in. A run that outlived its
/// library leaves nothing in the next athlete's table.
pub fn record_for(install: u64, activity_id: &str, outcome: PushRunOutcome, detail: Option<&str>) {
    writing(install, activity_id, |engine| {
        engine.record_push_run(activity_id, outcome.as_str(), detail, None, KEPT)
    });
}

/// The entry a run answered with, and the claim it makes.
pub struct Posted<'a> {
    pub title: &'a str,
    pub body: &'a str,
    pub path: super::claims::ClaimPath,
    pub claim: &'a super::claims::Claim,
}

/// Record a run whose entry the handler posts unconditionally, with the title
/// and body it was handed, so later readers of the tray see it as posted, and
/// the claim beside it.
pub fn record_posted_for(
    install: u64,
    activity_id: &str,
    outcome: PushRunOutcome,
    detail: Option<&str>,
    posted: &Posted<'_>,
) {
    writing(install, activity_id, |engine| {
        record_settled(
            engine,
            activity_id,
            outcome.as_str(),
            detail,
            Placement::Post,
            posted,
        )
    });
}

/// One run and its claim, in one transaction.
pub(super) fn record_settled(
    engine: &mut crate::persistence::PersistentEngine,
    activity_id: &str,
    outcome: &str,
    detail: Option<&str>,
    placement: Placement,
    posted: &Posted<'_>,
) -> rusqlite::Result<()> {
    let in_tray = (placement != Placement::Withhold).then_some((posted.title, posted.body));
    let settled = super::claims::Settled {
        activity_id,
        path: posted.path,
        outcome,
        placement,
        title: posted.title,
        body: posted.body,
    };
    engine.record_push_run_claimed(
        activity_id,
        outcome,
        detail,
        in_tray,
        KEPT,
        Some((&settled, posted.claim)),
    )
}

/// Write down the fitness step an entry announced, so no other activity
/// announces it again.
pub fn record_milestone_for(
    install: u64,
    activity_id: &str,
    mark: &crate::notifications::MilestoneMark,
) {
    writing(install, activity_id, |engine| {
        crate::notifications::record_milestone(&engine.db, mark)
    });
}

/// The one take of the engine every run record goes through, against the
/// library the run started in, with the failure logged rather than returned.
fn writing<T>(
    install: u64,
    activity_id: &str,
    write: impl FnOnce(&mut crate::persistence::PersistentEngine) -> rusqlite::Result<T>,
) -> Option<T> {
    match crate::persistence::with_persistent_engine_for(install, write) {
        Some(Ok(value)) => Some(value),
        Some(Err(e)) => {
            log::warn!("[push] the run of {activity_id} was not recorded: {e}");
            None
        }
        None => {
            log::warn!("[push] the run of {activity_id} was not recorded: the engine is not open");
            None
        }
    }
}

/// What a run does with its entry, given what the tray already holds for the
/// ride.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Placement {
    /// Put the entry in the tray.
    Post,
    /// The tray already holds this, or something this adds nothing to.
    Withhold,
    /// The tray holds a highlight the ride's analysis no longer supports: the
    /// plain entry takes its place, and only while it is still there.
    Replace,
}

/// Whether an entry is worth putting in the tray, given the entry the platform
/// last confirmed for the same ride.
///
/// One alert per ride, ever. intervals.icu sends an uploaded and an analysed
/// event a minute apart and each is a run of its own. The first entry the
/// platform confirms is the alert; every later run either replaces it, only
/// while it is still in the tray and without a sound, or posts nothing. An
/// identical entry is never posted twice, and a plain entry never follows
/// another entry as a new alert. The one plain entry that does follow is the ladder
/// finding nothing after a run posted a highlight: the highlight is a claim
/// the event no longer supports, so the plain entry replaces it. A failed run
/// or a missing string bundle knows nothing about the claim and withholds.
///
/// `previous` is the outcome, title and body of the confirmed entry, and `outcome`
/// is how this run ended: [`PushRunOutcome::Posted`] for the ladder's
/// sentence, anything else for the plain entry.
pub fn posts_again(
    previous: Option<(&str, &str, &str)>,
    title: &str,
    body: &str,
    outcome: PushRunOutcome,
) -> Placement {
    let Some((previous_outcome, posted_title, posted_body)) = previous else {
        return Placement::Post;
    };
    // The tray already holds exactly this entry, whichever route recorded it.
    // A confirmed announcement is recorded as posted whatever it said, so a
    // plain entry equal to it is not a highlight to replace.
    if posted_title == title && posted_body == body {
        return Placement::Withhold;
    }
    if outcome != PushRunOutcome::Posted {
        let withdraws = outcome == PushRunOutcome::NothingWorthPosting
            && previous_outcome == PushRunOutcome::Posted.as_str();
        return if withdraws {
            Placement::Replace
        } else {
            Placement::Withhold
        };
    }
    // The athlete has been alerted once for this ride. A highlight that reads
    // differently, or follows the plain entry, takes the entry's place in the
    // tray and stays silent: where the athlete dismissed the entry, nothing
    // brings it back.
    Placement::Replace
}

/// Record a run that answered with an entry, and say whether the handler
/// should post it or replace the tray's entry with it: [`posts_again`] against the runs kept for this ride.
///
/// A run that posts nothing is recorded as [`PushRunOutcome::Unchanged`],
/// keeping its detail. The read and the write share one take of the engine, so
/// two runs for one ride cannot both read an empty tray. When the run cannot
/// be recorded the entry is posted: a second alert is a smaller loss than a
/// ride that reached the phone and left nothing in the tray.
pub fn settle_for(
    install: u64,
    activity_id: &str,
    outcome: PushRunOutcome,
    detail: Option<&str>,
    posted: &Posted<'_>,
) -> Placement {
    writing(install, activity_id, |engine| {
        settle_on(engine, activity_id, outcome, detail, posted)
    })
    .unwrap_or(Placement::Post)
}

/// [`settle_for`] on one engine, so the decision is testable without the
/// process-wide one.
pub fn settle_on(
    engine: &mut crate::persistence::PersistentEngine,
    activity_id: &str,
    outcome: PushRunOutcome,
    detail: Option<&str>,
    posted: &Posted<'_>,
) -> rusqlite::Result<Placement> {
    // One alert per ride, whichever route reached the phone first: a ride
    // announced under another id of its row, or another row of its Garmin
    // ride, is not announced again.
    let placement = if engine.ride_announced_elsewhere(activity_id)? {
        Placement::Withhold
    } else if let Some((title, body)) = owed_entry(&engine.db, activity_id)? {
        // Put forward for the app to present and not yet confirmed: the same
        // entry again adds nothing, and a different one takes its place.
        if title == posted.title && body == posted.body {
            Placement::Withhold
        } else {
            Placement::Post
        }
    } else {
        let previous = engine.last_posted_push(activity_id)?;
        posts_again(
            previous
                .as_ref()
                .map(|(o, t, b)| (o.as_str(), t.as_str(), b.as_str())),
            posted.title,
            posted.body,
            outcome,
        )
    };
    let recorded = if placement == Placement::Withhold {
        PushRunOutcome::Unchanged
    } else {
        outcome
    };
    record_settled(
        engine,
        activity_id,
        recorded.as_str(),
        detail,
        placement,
        posted,
    )?;
    Ok(placement)
}

/// The entry put forward for `activity_id` while nothing was listening, which
/// the app has not yet confirmed presenting.
fn owed_entry(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> rusqlite::Result<Option<(String, String)>> {
    use rusqlite::OptionalExtension;
    conn.query_row(
        "SELECT posted_title, COALESCE(posted_body, '') FROM push_runs
         WHERE activity_id = ?1 AND outcome = ?2 AND posted_title IS NOT NULL
         ORDER BY ts DESC, id DESC LIMIT 1",
        rusqlite::params![activity_id, PushRunOutcome::Owed.as_str()],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
}

/// [`settle_for`] for a platform whose handler posts every entry it is handed,
/// answering the placement and the title and body to hand it.
///
/// A platform that collapses entries by ride shows one entry per ride, so a
/// run with nothing to add must hand back the entry the tray holds, not its
/// own: the handler would otherwise overwrite the earlier sentence with the
/// server's line.
pub fn settle_delivering_for(
    install: u64,
    activity_id: &str,
    outcome: PushRunOutcome,
    detail: Option<&str>,
    posted: &Posted<'_>,
) -> (Placement, (String, String)) {
    writing(install, activity_id, |engine| {
        settle_delivering_on(engine, activity_id, outcome, detail, posted)
    })
    .unwrap_or_else(|| {
        (
            Placement::Post,
            (posted.title.to_string(), posted.body.to_string()),
        )
    })
}

/// [`settle_delivering_for`] on one engine.
pub fn settle_delivering_on(
    engine: &mut crate::persistence::PersistentEngine,
    activity_id: &str,
    outcome: PushRunOutcome,
    detail: Option<&str>,
    posted: &Posted<'_>,
) -> rusqlite::Result<(Placement, (String, String))> {
    let held = engine.last_posted_push(activity_id)?;
    let placement = settle_on(engine, activity_id, outcome, detail, posted)?;
    if placement != Placement::Withhold {
        // The extension posts whatever it is handed, so the hand-over is the
        // announcement: nothing reports back from it.
        announce(
            &engine.db,
            activity_id,
            outcome.as_str(),
            posted.title,
            posted.body,
        )?;
    }
    let entry = match (placement, held) {
        (Placement::Withhold, Some((_, held_title, held_body))) => (held_title, held_body),
        _ => (posted.title.to_string(), posted.body.to_string()),
    };
    Ok((placement, entry))
}

/// Mark the entry the newest run recorded for `activity_id` as owed: put
/// forward while nothing was listening, so not yet announced.
pub fn mark_owed(install: u64, activity_id: &str) {
    writing(install, activity_id, |engine| {
        let tx = crate::persistence::WriteTxn::begin(&engine.db)?;
        tx.execute(
            "UPDATE push_runs SET outcome = ?2
             WHERE id = (SELECT id FROM push_runs
                         WHERE activity_id = ?1 AND posted_title IS NOT NULL
                         ORDER BY ts DESC, id DESC LIMIT 1)",
            rusqlite::params![activity_id, PushRunOutcome::Owed.as_str()],
        )?;
        super::claims::mark_undelivered(&tx, activity_id)?;
        tx.commit()
    });
}

/// The rides with an owed entry, oldest first. They stay owed.
pub fn owed_rides(install: u64) -> Vec<String> {
    owed_rides_since(install, i64::MIN)
}

/// [`owed_rides`] whose entry was recorded at or after `oldest`, in unix seconds.
pub fn owed_rides_since(install: u64, oldest: i64) -> Vec<String> {
    writing(install, "owed", |engine| {
        let mut stmt = engine.db.prepare(
            "SELECT DISTINCT activity_id FROM push_runs WHERE outcome = ?1 AND ts >= ?2
             ORDER BY ts, id",
        )?;
        stmt.query_map(
            rusqlite::params![PushRunOutcome::Owed.as_str(), oldest],
            |row| row.get(0),
        )?
        .collect::<rusqlite::Result<Vec<String>>>()
    })
    .unwrap_or_default()
}

/// Settle the owed entry of `activity_id` as posted, recording the title and
/// body the app presented.
pub fn confirm_posted(install: u64, activity_id: &str, title: &str, body: &str) {
    writing(install, activity_id, |engine| {
        let tx = crate::persistence::WriteTxn::begin(&engine.db)?;
        tx.execute(
            "UPDATE push_runs SET outcome = ?2, posted_title = ?3, posted_body = ?4
             WHERE activity_id = ?1 AND outcome = ?5",
            rusqlite::params![
                activity_id,
                PushRunOutcome::Posted.as_str(),
                title,
                body,
                PushRunOutcome::Owed.as_str()
            ],
        )?;
        super::claims::mark_delivered(&tx, activity_id)?;
        announce(
            &tx,
            activity_id,
            PushRunOutcome::Posted.as_str(),
            title,
            body,
        )?;
        tx.commit()
    });
}

/// Record the entry the platform put in the tray for `activity_id`, the first
/// time as the ride's one alert. Later confirmations record what a replacement
/// left there.
///
/// The outcome is the one of the newest run that handed the platform this
/// title and body. An entry no run handed it, the plain one the Android worker
/// posts when the engine gave no answer, is recorded as a failed run's.
pub fn confirm_push_posted(install: u64, activity_id: &str, title: &str, body: &str) {
    writing(install, activity_id, |engine| {
        confirm_announced_on(engine, activity_id, title, body)
    });
}

/// [`confirm_push_posted`] on one engine.
pub fn confirm_announced_on(
    engine: &mut crate::persistence::PersistentEngine,
    activity_id: &str,
    title: &str,
    body: &str,
) -> rusqlite::Result<()> {
    use rusqlite::OptionalExtension;
    let tx = crate::persistence::WriteTxn::begin(&engine.db)?;
    let outcome: Option<String> = tx
        .query_row(
            "SELECT outcome FROM push_runs
             WHERE activity_id = ?1 AND posted_title = ?2 AND COALESCE(posted_body, '') = ?3
             ORDER BY ts DESC, id DESC LIMIT 1",
            rusqlite::params![activity_id, title, body],
            |row| row.get(0),
        )
        .optional()?;
    let outcome = outcome.unwrap_or_else(|| PushRunOutcome::Failed.as_str().to_string());
    announce(&tx, activity_id, &outcome, title, body)?;
    tx.commit()
}

/// Write the entry the platform holds for `activity_id`, keeping the time of
/// the first.
fn announce(
    conn: &rusqlite::Connection,
    activity_id: &str,
    outcome: &str,
    title: &str,
    body: &str,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO push_announced (activity_id, first_posted_at, title, body, outcome)
         VALUES (?1, strftime('%s', 'now'), ?2, ?3, ?4)
         ON CONFLICT(activity_id) DO UPDATE SET
             title = excluded.title, body = excluded.body, outcome = excluded.outcome",
        rusqlite::params![activity_id, title, body, outcome],
    )?;
    Ok(())
}

/// The kept runs, newest first, for the dashboard.
///
/// Off the read pool: the dashboard opens while the foreground is live and a
/// diagnostic has no business waiting on the writer.
pub fn recent() -> Vec<FfiPushRun> {
    crate::persistence::read_pool::with_read_conn(read_from)
        .unwrap_or_default()
        .unwrap_or_default()
}

/// The rows off one connection, so the SQL is testable without a pool.
pub fn read_from(conn: &rusqlite::Connection) -> Option<Vec<FfiPushRun>> {
    let mut stmt = conn
        .prepare(
            "SELECT ts, activity_id, outcome, detail, posted_title, posted_body FROM push_runs
             ORDER BY ts DESC, id DESC LIMIT ?",
        )
        .ok()?;
    let rows = stmt
        .query_map([KEPT], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                FfiPushRun {
                    ts: row.get::<_, i64>(0)? as f64,
                    activity_id: row.get(1)?,
                    outcome: row.get(2)?,
                    detail: row.get(3)?,
                    posted_title: row.get(4)?,
                    posted_body: row.get(5)?,
                    claim: None,
                },
            ))
        })
        .ok()?
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    Some(
        rows.into_iter()
            .map(|(ts, mut run)| {
                run.claim = super::claims::claim_of_run(conn, &run.activity_id, ts)
                    .ok()
                    .flatten()
                    .map(Into::into);
                run
            })
            .collect(),
    )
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_run_is_read_back_with_its_outcome_and_detail() {
        let (_tmp, mut engine) = engine();

        engine
            .record_push_run(
                "a1",
                PushRunOutcome::Failed.as_str(),
                Some("no network"),
                None,
                KEPT,
            )
            .expect("the write");

        let runs = read_from(&engine.db).expect("the read");
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].activity_id, "a1");
        assert_eq!(runs[0].outcome, "failed");
        assert_eq!(runs[0].detail.as_deref(), Some("no network"));
        assert!(runs[0].ts > 0.0, "the row is stamped");
    }

    /// Scenario: a run posts an entry with a claim, a later run for another
    /// ride posts a plain entry with none.
    ///
    /// Expected behaviour: each run reads back with the title and body it
    /// posted, and the claim written beside it; the run with no claim reads
    /// with none, never the other ride's.
    #[test]
    fn a_run_reads_back_with_its_posted_entry_and_its_claim() {
        let (_tmp, mut engine) = engine();
        let claim = super::super::claims::Claim {
            rung: Some("section-pr"),
            sentence: Some("A record on the Quarry Lap".to_string()),
            settled: Some(true),
            ..Default::default()
        };
        let posted = Posted {
            title: "New record",
            body: "A record on the Quarry Lap",
            path: super::super::claims::ClaimPath::Webhook,
            claim: &claim,
        };
        settle_on(&mut engine, "a1", PushRunOutcome::Posted, None, &posted).expect("the run");
        engine
            .record_push_run("a2", "failed", Some("no network"), None, KEPT)
            .expect("the write");

        let runs = read_from(&engine.db).expect("the read");

        assert_eq!(runs[0].activity_id, "a2");
        assert_eq!(runs[0].posted_title, None);
        assert_eq!(runs[0].claim, None);
        assert_eq!(runs[1].posted_title.as_deref(), Some("New record"));
        assert_eq!(
            runs[1].posted_body.as_deref(),
            Some("A record on the Quarry Lap")
        );
        let read = runs[1].claim.as_ref().expect("the claim");
        assert_eq!(read.rung, "section-pr");
        assert_eq!(read.path, "webhook");
        assert_eq!(read.settled, Some(true));
        assert_eq!(read.sentence.as_deref(), Some("A record on the Quarry Lap"));
    }

    /// Expected behaviour: the silent outcomes are told apart, which is the
    /// whole reason the table exists.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_three_silent_outcomes_are_distinguishable() {
        let (_tmp, mut engine) = engine();

        for outcome in [
            PushRunOutcome::NotificationsOff,
            PushRunOutcome::NothingWorthPosting,
            PushRunOutcome::NoStringBundle,
        ] {
            engine
                .record_push_run("a1", outcome.as_str(), None, None, KEPT)
                .expect("the write");
        }

        let words: Vec<String> = read_from(&engine.db)
            .expect("the read")
            .into_iter()
            .map(|r| r.outcome)
            .collect();
        assert_eq!(
            words,
            vec![
                "no-string-bundle",
                "nothing-worth-posting",
                "notifications-off"
            ],
            "newest first"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_table_keeps_only_the_newest_runs() {
        let (_tmp, mut engine) = engine();

        for i in 0..KEPT + 5 {
            engine
                .record_push_run(&format!("a{i}"), "posted", None, None, KEPT)
                .expect("the write");
        }

        let runs = read_from(&engine.db).expect("the read");
        assert_eq!(runs.len() as i64, KEPT);
        assert_eq!(
            runs[0].activity_id,
            format!("a{}", KEPT + 4),
            "newest first"
        );
        assert!(
            runs.iter().all(|r| r.activity_id != "a0"),
            "the oldest run was trimmed"
        );
    }

    /// Scenario: the dashboard is opened on an install that has had no push.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_table_reads_as_no_runs() {
        let (_tmp, engine) = engine();

        assert_eq!(read_from(&engine.db), Some(vec![]));
    }

    fn settle(
        engine: &mut PersistentEngine,
        activity_id: &str,
        outcome: PushRunOutcome,
        title: &str,
        body: &str,
    ) -> bool {
        place(engine, activity_id, outcome, title, body) != Placement::Withhold
    }

    fn place(
        engine: &mut PersistentEngine,
        activity_id: &str,
        outcome: PushRunOutcome,
        title: &str,
        body: &str,
    ) -> Placement {
        let placement = place_unconfirmed(engine, activity_id, outcome, title, body);
        if placement != Placement::Withhold {
            confirm_announced_on(engine, activity_id, title, body).expect("the confirm");
        }
        placement
    }

    /// A run whose entry the platform has not confirmed.
    fn place_unconfirmed(
        engine: &mut PersistentEngine,
        activity_id: &str,
        outcome: PushRunOutcome,
        title: &str,
        body: &str,
    ) -> Placement {
        settle_on(engine, activity_id, outcome, None, &posted(title, body)).expect("the write")
    }

    fn posted<'a>(title: &'a str, body: &'a str) -> Posted<'a> {
        static NO_CLAIM: std::sync::LazyLock<crate::push::claims::Claim> =
            std::sync::LazyLock::new(crate::push::claims::Claim::default);
        Posted {
            title,
            body,
            path: crate::push::claims::ClaimPath::Webhook,
            claim: &NO_CLAIM,
        }
    }

    /// Scenario: the uploaded event posts a highlight and the analysed event
    /// finds nothing worth a sentence, so the tray holds a claim the event no
    /// longer supports. A run that failed, or had no string bundle, knows
    /// nothing about the claim.
    ///
    /// Expected behaviour: only the ladder finding nothing replaces the entry,
    /// once; the plain entry is then what later runs compare against.
    #[test]
    fn a_plain_entry_replaces_a_highlight_only_when_the_ladder_found_nothing() {
        let (_tmp, mut engine) = engine();
        let highlight = |engine: &mut PersistentEngine, id| {
            place(engine, id, PushRunOutcome::Posted, "New PR", "PR on Hill")
        };

        assert_eq!(highlight(&mut engine, "a1"), Placement::Post);
        assert_eq!(
            place(
                &mut engine,
                "a1",
                PushRunOutcome::NothingWorthPosting,
                "Activity Recorded",
                "Ride"
            ),
            Placement::Replace
        );
        assert_eq!(
            place(
                &mut engine,
                "a1",
                PushRunOutcome::NothingWorthPosting,
                "Activity Recorded",
                "Ride"
            ),
            Placement::Withhold,
            "the tray holds the plain entry now"
        );
        assert_eq!(
            highlight(&mut engine, "a1"),
            Placement::Replace,
            "the ride was alerted once already"
        );

        assert_eq!(highlight(&mut engine, "a2"), Placement::Post);
        for outcome in [PushRunOutcome::Failed, PushRunOutcome::NoStringBundle] {
            assert_eq!(
                place(&mut engine, "a2", outcome, "Activity Recorded", ""),
                Placement::Withhold,
                "{outcome:?}"
            );
        }
    }

    /// Scenario: an activity's plain entry is confirmed in the tray, twenty-five
    /// runs for other activities follow, and the analysed event then finds a
    /// highlight for it.
    ///
    /// Expected behaviour: the ring has trimmed the activity's rows, but its
    /// announcement stands, so the highlight replaces the entry silently and
    /// never posts a second alert.
    #[test]
    fn an_announcement_outlives_the_run_ring() {
        let (_tmp, mut engine) = engine();
        place(
            &mut engine,
            "a1",
            PushRunOutcome::NothingWorthPosting,
            "Activity Recorded",
            "Morning Run",
        );
        confirm_announced_on(&mut engine, "a1", "Activity Recorded", "Morning Run")
            .expect("the confirm");
        for n in 0..25 {
            engine
                .record_push_run(&format!("other{n}"), "unchanged", None, None, KEPT)
                .expect("the run");
        }

        assert_eq!(
            place(
                &mut engine,
                "a1",
                PushRunOutcome::Posted,
                "New PR",
                "PR on Hill"
            ),
            Placement::Replace
        );
    }

    /// Scenario: the platform never confirmed a post, because the app could not
    /// post it.
    ///
    /// Expected behaviour: the run settled it, but nothing is announced, so a
    /// later identical run still posts.
    #[test]
    fn a_post_the_platform_never_confirmed_is_not_an_announcement() {
        let (_tmp, mut engine) = engine();
        let first = place_unconfirmed(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill",
        );
        let second = place_unconfirmed(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill",
        );

        assert_eq!((first, second), (Placement::Post, Placement::Post));
    }

    /// Scenario: on a platform whose extension posts every entry it is handed,
    /// a highlight is posted and a later run of the same ride has nothing to
    /// add (it failed, or the same sentence came again).
    ///
    /// Expected behaviour: the answer carries the entry the tray already
    /// holds, so the collapsed entry keeps the earlier sentence rather than
    /// reverting to the server's line. A run with something new answers its
    /// own entry.
    #[test]
    fn a_withheld_run_on_a_delivering_platform_answers_the_held_entry() {
        let (_tmp, mut engine) = engine();
        let answer = |engine: &mut PersistentEngine, outcome, title: &str, body: &str| {
            settle_delivering_on(engine, "a1", outcome, None, &posted(title, body))
                .expect("the write")
        };

        let (placement, entry) =
            answer(&mut engine, PushRunOutcome::Posted, "New PR", "PR on Hill");
        assert_eq!(placement, Placement::Post);
        assert_eq!(entry, ("New PR".to_string(), "PR on Hill".to_string()));

        let (placement, entry) = answer(
            &mut engine,
            PushRunOutcome::Failed,
            "Activity Recorded",
            "Ride",
        );
        assert_eq!(placement, Placement::Withhold);
        assert_eq!(entry, ("New PR".to_string(), "PR on Hill".to_string()));

        let (placement, entry) =
            answer(&mut engine, PushRunOutcome::Posted, "New PR", "PR on Hill");
        assert_eq!(placement, Placement::Withhold);
        assert_eq!(entry, ("New PR".to_string(), "PR on Hill".to_string()));

        let (placement, entry) = answer(
            &mut engine,
            PushRunOutcome::NothingWorthPosting,
            "Activity Recorded",
            "Ride",
        );
        assert_eq!(placement, Placement::Replace);
        assert_eq!(entry, ("Activity Recorded".to_string(), "Ride".to_string()));
    }

    /// Scenario: the uploaded event posts a highlight, the athlete dismisses
    /// it, and the analysed event a minute later builds the same sentence.
    ///
    /// Expected behaviour: the second run posts nothing and says so, so the
    /// phone sounds once and the dismissed entry stays dismissed.
    #[test]
    fn the_same_highlight_twice_for_one_ride_posts_once() {
        let (_tmp, mut engine) = engine();

        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));
        assert!(!settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));

        let runs = read_from(&engine.db).expect("the read");
        assert_eq!(runs[0].outcome, "unchanged");
        assert_eq!(runs[1].outcome, "posted");
    }

    /// Scenario: the uploaded event found nothing worth a sentence and posted
    /// the plain entry, and the analysed event finds a section PR.
    ///
    /// Expected behaviour: the highlight is posted, replacing the plain entry.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_highlight_after_the_plain_entry_is_posted() {
        let (_tmp, mut engine) = engine();

        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::NothingWorthPosting,
            "Activity Recorded",
            "Lunch Ride"
        ));
        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));
    }

    /// Scenario: both events find nothing, or the second finds less than the
    /// first did, or fails before the ladder ran.
    ///
    /// Expected behaviour: no second entry. A plain entry never follows another
    /// entry for the same ride, even when the name it carries changed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_plain_entry_never_follows_another_entry_for_the_ride() {
        let (_tmp, mut engine) = engine();

        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::NothingWorthPosting,
            "Activity Recorded",
            "Ride"
        ));
        assert!(!settle(
            &mut engine,
            "a1",
            PushRunOutcome::NothingWorthPosting,
            "Activity Recorded",
            "Lunch Ride"
        ));

        assert!(settle(
            &mut engine,
            "a2",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));
        assert!(!settle(
            &mut engine,
            "a2",
            PushRunOutcome::Failed,
            "Activity Recorded",
            ""
        ));
        assert!(!settle(
            &mut engine,
            "a2",
            PushRunOutcome::NoStringBundle,
            "New activity",
            "Lunch Ride"
        ));
    }

    /// Scenario: the analysed event's sentence differs from the one the
    /// uploaded event posted, because a section PR was written between them.
    ///
    /// Expected behaviour: the new sentence is posted, and compared against
    /// from then on rather than the first.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_different_highlight_is_posted_and_becomes_the_one_compared() {
        let (_tmp, mut engine) = engine();

        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "Faster Than Usual",
            "Faster than usual on Loop"
        ));
        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));
        assert!(!settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));
        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "Faster Than Usual",
            "Faster than usual on Loop"
        ));
    }

    /// Scenario: two rides land close together, each with its own sentence,
    /// and a run before them recorded nothing in the tray.
    ///
    /// Expected behaviour: each ride is judged against its own entries only,
    /// and a run that posted nothing is not an entry.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn each_ride_is_judged_against_its_own_entries() {
        let (_tmp, mut engine) = engine();
        engine
            .record_push_run(
                "a2",
                PushRunOutcome::NotificationsOff.as_str(),
                None,
                None,
                KEPT,
            )
            .expect("the write");

        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));
        assert!(settle(
            &mut engine,
            "a2",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));
    }

    /// Scenario: a run that failed and posted the plain entry is recorded as
    /// unchanged by the run after it.
    ///
    /// Expected behaviour: the reason stays on the row, so the dashboard still
    /// says why the run had nothing better.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unchanged_run_keeps_its_reason() {
        let (_tmp, mut engine) = engine();
        settle(
            &mut engine,
            "a1",
            PushRunOutcome::NothingWorthPosting,
            "Activity Recorded",
            "Ride",
        );

        assert_eq!(
            settle_on(
                &mut engine,
                "a1",
                PushRunOutcome::Failed,
                Some("no network"),
                &posted("Activity Recorded", "")
            )
            .expect("the write"),
            Placement::Withhold
        );

        let runs = read_from(&engine.db).expect("the read");
        assert_eq!(runs[0].outcome, "unchanged");
        assert_eq!(runs[0].detail.as_deref(), Some("no network"));
    }

    /// Scenario: a ride is posted, and then twenty-five runs for other rides
    /// are recorded, none of which posts anything. The same entry comes again
    /// for the first ride.
    ///
    /// Expected behaviour: the tray still holds the entry, so the repeat is
    /// withheld. A busy library does not forget a ride that is still news.
    #[test]
    fn a_posted_ride_is_remembered_past_runs_for_other_rides() {
        let (_tmp, mut engine) = engine();
        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));
        for i in 0..KEPT + 5 {
            engine
                .record_push_run(
                    &format!("b{i}"),
                    PushRunOutcome::Unchanged.as_str(),
                    None,
                    None,
                    KEPT,
                )
                .expect("the write");
        }

        assert_eq!(
            place(
                &mut engine,
                "a1",
                PushRunOutcome::Posted,
                "New PR",
                "PR on Hill"
            ),
            Placement::Withhold
        );
    }

    /// Scenario: a ride was posted three days ago, when it was news, and
    /// twenty-five runs for other rides have been recorded since.
    ///
    /// Expected behaviour: the ride is no longer news, so its entry is trimmed
    /// with the runs after it and the table holds the newest twenty.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_posted_entry_past_the_news_age_is_trimmed_with_the_runs_after_it() {
        let (_tmp, mut engine) = engine();
        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));
        engine
            .db
            .execute(
                "UPDATE push_runs SET ts = ts - ?1 WHERE activity_id = 'a1'",
                [3 * 86_400],
            )
            .expect("age the row");
        engine
            .db
            .execute(
                "UPDATE push_announced SET first_posted_at = first_posted_at - ?1
                 WHERE activity_id = 'a1'",
                [3 * 86_400],
            )
            .expect("age the announcement");
        for i in 0..KEPT + 5 {
            engine
                .record_push_run(
                    &format!("b{i}"),
                    PushRunOutcome::Unchanged.as_str(),
                    None,
                    None,
                    KEPT,
                )
                .expect("the write");
        }

        assert!(engine.last_posted_push("a1").expect("the read").is_none());
        assert_eq!(read_from(&engine.db).expect("the read").len() as i64, KEPT);
    }

    /// Scenario: a ride was posted an hour ago, and twenty-five runs for other
    /// rides have been recorded since.
    ///
    /// Expected behaviour: the ride is still news, so its entry stays on record
    /// for the next run to compare with, whatever the runs after it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_posted_entry_within_the_news_age_outlives_the_runs_after_it() {
        let (_tmp, mut engine) = engine();
        assert!(settle(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill"
        ));
        engine
            .db
            .execute(
                "UPDATE push_runs SET ts = ts - ?1 WHERE activity_id = 'a1'",
                [3_600],
            )
            .expect("age the row");
        engine
            .db
            .execute(
                "UPDATE push_announced SET first_posted_at = first_posted_at - ?1
                 WHERE activity_id = 'a1'",
                [3_600],
            )
            .expect("age the announcement");
        for i in 0..KEPT + 5 {
            engine
                .record_push_run(
                    &format!("b{i}"),
                    PushRunOutcome::Unchanged.as_str(),
                    None,
                    None,
                    KEPT,
                )
                .expect("the write");
        }

        assert!(engine.last_posted_push("a1").expect("the read").is_some());
    }
}
