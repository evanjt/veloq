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
pub(crate) const KEPT: i64 = 20;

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
    /// When the run started, in seconds since the epoch with the milliseconds
    /// kept, `None` for a run nothing timed.
    pub started: Option<f64>,
    /// Milliseconds fetching the detail body, `None` for a run that never
    /// reached it, as for each phase below.
    pub fetch_ms: Option<f64>,
    /// Milliseconds storing the ride and readying its bodies and index.
    pub index_ms: Option<f64>,
    /// Milliseconds waiting for the regroup that settles the ride's route.
    pub regroup_ms: Option<f64>,
    /// Milliseconds in the ride's section detection.
    pub sections_ms: Option<f64>,
    /// Milliseconds in what the sentence reads and the ladder that writes it.
    pub ladder_ms: Option<f64>,
}

/// When a run started and how long each phase it went through took, so a run
/// that answered late says where its time went.
///
/// A phase is `None` when the run never reached it, or failed before it
/// finished.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct RunTimes {
    /// Milliseconds since the epoch, `None` for a run nothing timed.
    pub started_ms: Option<i64>,
    /// Fetching the activity's detail body.
    pub fetch_ms: Option<f64>,
    /// Storing the ride and readying its bodies and index.
    pub index_ms: Option<f64>,
    /// Waiting for the regroup that settles the ride's route.
    pub regroup_ms: Option<f64>,
    /// The ride's section detection.
    pub sections_ms: Option<f64>,
    /// What the sentence reads and the ladder that writes it.
    pub ladder_ms: Option<f64>,
}

impl RunTimes {
    /// A run starting now, with no phase run yet.
    pub fn starting_now() -> Self {
        RunTimes {
            started_ms: Some(chrono::Utc::now().timestamp_millis()),
            ..RunTimes::default()
        }
    }
}

/// Run `phase`, and write how long it took, in milliseconds, into `slot`.
pub fn timed<T>(slot: &mut Option<f64>, phase: impl FnOnce() -> T) -> T {
    let start = std::time::Instant::now();
    let value = phase();
    *slot = Some(millis_since(start));
    value
}

/// The milliseconds since `start`.
pub fn millis_since(start: std::time::Instant) -> f64 {
    start.elapsed().as_secs_f64() * 1000.0
}

/// Record one run, and trim the table to the newest [`KEPT`].
///
/// Best effort, and deliberately so: a diagnostic that fails a push is worse
/// than no diagnostic. It takes the writer, which a sync page may be holding,
/// and the run is over by the time it is called, so nothing is waiting on it.
///
/// The run is one the platform ended before the engine ran it, so it carries
/// no times.
pub fn record(activity_id: &str, outcome: PushRunOutcome, detail: Option<&str>) {
    record_for(
        crate::persistence::engine_install(),
        activity_id,
        outcome,
        detail,
        &RunTimes::default(),
    );
}

/// [`record`] against the library a run started in, with the run's times. A
/// run that outlived its library leaves nothing in the next athlete's table.
pub fn record_for(
    install: u64,
    activity_id: &str,
    outcome: PushRunOutcome,
    detail: Option<&str>,
    times: &RunTimes,
) {
    writing(install, activity_id, |engine| {
        engine.record_push_run(activity_id, outcome.as_str(), detail, None, times)
    });
}

/// The entry a run answered with, the claim it makes, and when the run
/// started and how long its phases took.
pub struct Posted<'a> {
    pub title: &'a str,
    pub body: &'a str,
    pub path: super::claims::ClaimPath,
    pub claim: &'a super::claims::Claim,
    pub times: RunTimes,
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
        Some((&settled, posted.claim)),
        &posted.times,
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
    } else if owed_entry(&engine.db, activity_id)?
        .is_some_and(|(t, b)| t == posted.title && b == posted.body)
    {
        // Put forward for the app to present and not yet confirmed: the same
        // entry again adds nothing.
        Placement::Withhold
    } else if owed_entry(&engine.db, activity_id)?.is_some()
        && engine.last_posted_push(activity_id)?.is_none()
    {
        // An owed entry on a ride nothing has announced: a different entry
        // takes its place. Once an entry is confirmed the ride has had its
        // alert and `posts_again` judges, so an owed update never lets a
        // failed run or a plain line post as a new alert.
        Placement::Post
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
    let outcome = match outcome {
        Some(o) if o == PushRunOutcome::Owed.as_str() => {
            PushRunOutcome::Posted.as_str().to_string()
        }
        Some(o) => o,
        None => PushRunOutcome::Failed.as_str().to_string(),
    };
    announce(&tx, activity_id, &outcome, title, body)?;
    // An entry the platform confirmed ends the ride's debt to the app: the
    // owed update was either this entry or one it replaced, and presenting it
    // again at the next launch would alert twice.
    tx.execute(
        "UPDATE push_runs SET outcome = ?2 WHERE activity_id = ?1 AND outcome = ?3",
        rusqlite::params![
            activity_id,
            PushRunOutcome::Unchanged.as_str(),
            PushRunOutcome::Owed.as_str()
        ],
    )?;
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
            "SELECT ts, activity_id, outcome, detail, posted_title, posted_body, started_ms,
                    fetch_ms, index_ms, regroup_ms, sections_ms, ladder_ms
             FROM push_runs ORDER BY ts DESC, id DESC LIMIT ?",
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
                    started: row.get::<_, Option<i64>>(6)?.map(|ms| ms as f64 / 1000.0),
                    fetch_ms: row.get(7)?,
                    index_ms: row.get(8)?,
                    regroup_ms: row.get(9)?,
                    sections_ms: row.get(10)?,
                    ladder_ms: row.get(11)?,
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

    /// Scenario: a run posts an entry with a claim, a later run for another
    /// ride posts a plain entry with none.
    ///
    /// Expected behaviour: each run reads back with the title and body it
    /// posted, the claim written beside it, and its start and phase times;
    /// the run with no claim reads with none, never the other ride's, and the
    /// run nothing timed reads with no start and no phase.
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
            times: RunTimes {
                started_ms: Some(1_758_000_000_250),
                fetch_ms: Some(120.5),
                index_ms: Some(840.0),
                regroup_ms: Some(62.25),
                sections_ms: Some(337.0),
                ladder_ms: Some(18.75),
            },
        };
        settle_on(&mut engine, "a1", PushRunOutcome::Posted, None, &posted).expect("the run");
        engine
            .record_push_run(
                "a2",
                "failed",
                Some("no network"),
                None,
                &RunTimes::default(),
            )
            .expect("the write");

        let runs = read_from(&engine.db).expect("the read");

        assert_eq!(runs[0].activity_id, "a2");
        assert_eq!(runs[0].posted_title, None);
        assert_eq!(runs[0].claim, None);
        assert_eq!(runs[0].started, None, "a run nothing timed has no start");
        assert_eq!(
            [
                runs[0].fetch_ms,
                runs[0].index_ms,
                runs[0].regroup_ms,
                runs[0].sections_ms,
                runs[0].ladder_ms
            ],
            [None; 5]
        );
        assert_eq!(runs[1].started, Some(1_758_000_000.25));
        assert_eq!(
            [
                runs[1].fetch_ms,
                runs[1].index_ms,
                runs[1].regroup_ms,
                runs[1].sections_ms,
                runs[1].ladder_ms
            ],
            [
                Some(120.5),
                Some(840.0),
                Some(62.25),
                Some(337.0),
                Some(18.75)
            ]
        );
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
            times: RunTimes::default(),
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
                .record_push_run(
                    &format!("other{n}"),
                    "unchanged",
                    None,
                    None,
                    &RunTimes::default(),
                )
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
                    &RunTimes::default(),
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

    /// Mark the newest entry of `activity_id` owed, as the late section line does.
    fn owe(engine: &PersistentEngine, activity_id: &str) {
        engine
            .db
            .execute(
                "UPDATE push_runs SET outcome = ?2
                 WHERE id = (SELECT id FROM push_runs
                             WHERE activity_id = ?1 AND posted_title IS NOT NULL
                             ORDER BY ts DESC, id DESC LIMIT 1)",
                rusqlite::params![activity_id, PushRunOutcome::Owed.as_str()],
            )
            .expect("the mark");
    }

    fn owed(engine: &PersistentEngine) -> Vec<String> {
        let mut stmt = engine
            .db
            .prepare("SELECT DISTINCT activity_id FROM push_runs WHERE outcome = 'owed'")
            .expect("the query");
        stmt.query_map([], |row| row.get(0))
            .expect("the read")
            .collect::<rusqlite::Result<_>>()
            .expect("the rows")
    }

    /// Scenario: a ride's plain entry is confirmed, a late section line is
    /// settled and owed to the app, and the analysed event's run then fails
    /// with the plain line.
    ///
    /// Expected behaviour: the ride was alerted once, so the failed run
    /// withholds rather than posting over the owed highlight.
    #[test]
    fn a_failed_run_withholds_over_an_owed_highlight_on_an_announced_ride() {
        let (_tmp, mut engine) = engine();
        place(
            &mut engine,
            "a1",
            PushRunOutcome::NothingWorthPosting,
            "Activity Recorded",
            "Ride",
        );
        place_unconfirmed(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill",
        );
        owe(&engine, "a1");

        assert_eq!(
            place_unconfirmed(
                &mut engine,
                "a1",
                PushRunOutcome::Failed,
                "Activity Recorded",
                "Ride"
            ),
            Placement::Withhold
        );
    }

    /// Scenario: an owed highlight, then a different highlight the platform
    /// confirms in the tray.
    ///
    /// Expected behaviour: the confirmation ends the debt, so the next launch
    /// does not present the ride again.
    #[test]
    fn a_confirmed_entry_ends_the_debt_of_an_owed_one() {
        let (_tmp, mut engine) = engine();
        place(
            &mut engine,
            "a1",
            PushRunOutcome::NothingWorthPosting,
            "Activity Recorded",
            "Ride",
        );
        place_unconfirmed(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Hill",
        );
        owe(&engine, "a1");
        assert_eq!(owed(&engine), vec!["a1".to_string()]);

        place(
            &mut engine,
            "a1",
            PushRunOutcome::Posted,
            "New PR",
            "PR on Lake",
        );

        assert!(owed(&engine).is_empty());
    }

    /// Scenario: a ride nothing has announced holds an owed entry and the same
    /// entry runs again.
    ///
    /// Expected behaviour: it is withheld, and a different entry still posts.
    #[test]
    fn an_owed_entry_on_an_unannounced_ride_still_judges_alone() {
        let (_tmp, mut engine) = engine();
        place_unconfirmed(&mut engine, "a1", PushRunOutcome::Posted, "New PR", "PR");
        owe(&engine, "a1");

        assert_eq!(
            place_unconfirmed(&mut engine, "a1", PushRunOutcome::Posted, "New PR", "PR"),
            Placement::Withhold
        );
        assert_eq!(
            place_unconfirmed(&mut engine, "a1", PushRunOutcome::Failed, "Recorded", ""),
            Placement::Post
        );
    }
}
