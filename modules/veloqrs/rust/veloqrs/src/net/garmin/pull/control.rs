//! The writer claim a pass or a restore takes, and starting, pausing and stopping the pull.

use super::*;

/// How long a restore waits for a running pass to stop at its next activity.
const RESTORE_WAIT: std::time::Duration = std::time::Duration::from_secs(60);

/// The writer claim a record restore holds. A pass it stopped starts again
/// when the restore ends.
#[derive(Debug)]
pub(crate) struct RestoreClaim {
    claim: Option<crate::net::writer::Claim>,
    restart: Option<u64>,
}

impl Drop for RestoreClaim {
    fn drop(&mut self) {
        self.claim = None;
        if let Some(install) = self.restart {
            let _ = start(install);
        }
    }
}

/// The writer claim for a record restore at `install`. A running pass is asked
/// to stop at its next activity and waited for, since its checkpoints keep
/// what it did; a pass asleep in a hold holds no claim and is not stopped.
/// Any other holder is named in the refusal.
pub(crate) async fn claim_for_restore(install: u64) -> Result<RestoreClaim, FfiWriterHolder> {
    claim_for(FfiWriterHolder::RecordRestore, install).await
}

/// The writer claim for `holder`, a bulk writer of the library at `install`
/// that may wait for the Garmin pass: the pass is asked to stop at its next
/// activity and waited for, and starts again when the returned claim drops.
pub(crate) async fn claim_for(
    holder: FfiWriterHolder,
    install: u64,
) -> Result<RestoreClaim, FfiWriterHolder> {
    use crate::net::writer::claim;
    let held = match claim(holder) {
        Ok(claim) => {
            return Ok(RestoreClaim {
                claim: Some(claim),
                restart: None,
            });
        }
        Err(held) => held,
    };
    if held != FfiWriterHolder::GarminPull {
        return Err(held);
    }
    stop();
    let deadline = std::time::Instant::now() + RESTORE_WAIT;
    loop {
        tokio::time::sleep(CLAIM_POLL).await;
        match claim(holder) {
            Ok(claim) => {
                return Ok(RestoreClaim {
                    claim: Some(claim),
                    restart: Some(install),
                });
            }
            Err(held) if std::time::Instant::now() >= deadline => return Err(held),
            Err(_) => {}
        }
    }
}

/// Why a pass did not start.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refused {
    /// No Garmin key is held.
    NoKey,
    /// This holder is writing the library, a running pass included.
    Held(FfiWriterHolder),
    /// The athlete paused the pull, and only they lift it.
    Paused,
}

/// The setting holding the athlete's pause of the pull.
pub(crate) const PULL_HOLD_KEY: &str = "garmin_pull_hold";

/// Whether the athlete has paused the pull, read on `conn`.
pub(crate) fn paused_on(conn: &rusqlite::Connection) -> bool {
    crate::net::backfill_pass::hold_stored(conn, PULL_HOLD_KEY).unwrap_or(false)
}

/// Whether the athlete has paused the pull. Every start asks, so no trigger
/// (a sync, the webhook, a key change) walks past their pause.
fn athlete_paused() -> bool {
    crate::error::with_reader(paused_on).unwrap_or(false)
}

/// Pause the pull: store the hold and stop the pass at its next ride. The
/// checkpoints stay, so a resume goes on from the month it reached.
pub(crate) fn pause(conn: &rusqlite::Connection) {
    if crate::net::backfill_pass::store_hold(conn, PULL_HOLD_KEY).is_err() {
        log::warn!(
            "veloqrs: [garmin] the pause could not be recorded, so the next launch may start again"
        );
    }
    stop();
}

/// Lift the athlete's pause and start a pass from the checkpoints.
pub(crate) fn resume(conn: &rusqlite::Connection, install: u64) -> Result<(), Refused> {
    let _ = crate::net::backfill_pass::lift_hold(conn, PULL_HOLD_KEY);
    start(install)
}

/// Start a pass for the library open at `install` on a thread of its own, or
/// say why not.
pub(crate) fn start(install: u64) -> Result<(), Refused> {
    if athlete_paused() {
        return Err(Refused::Paused);
    }
    if wake_lapsed_hold(Utc::now()) {
        return Ok(());
    }
    let client = crate::net::garmin_key::GARMIN_KEY
        .client()
        .ok_or(Refused::NoKey)?;
    let mut active = Active::take().map_err(Refused::Held)?;
    CANCEL.store(false, Ordering::SeqCst);
    RESUME_NOW.store(false, Ordering::SeqCst);
    set_state(PullState::Running);
    crate::threads::spawn_named("veloq-garmin", move || {
        let end = crate::runtime::block_on(run_settled(
            &client,
            &InstallStore(install),
            || chrono::Local::now().date_naive(),
            &CANCEL,
            &mut active,
        ));
        set_state(match end {
            Ok(()) => PullState::Done,
            Err(Halt::Cancelled) => PullState::Idle,
            Err(halt) => PullState::Stopped(halt),
        });
        drop(active);
    });
    Ok(())
}

/// Start a light check for the library open at `install` on a thread of its
/// own, or say why not. It holds the writer claim as a pass does, and leaves
/// the pull's state as the last pass left it.
pub(crate) fn start_light(install: u64) -> Result<(), Refused> {
    let (client, active) = take_light()?;
    crate::threads::spawn_named("veloq-garmin", move || {
        let _active = active;
        if let Err(halt) = run_light(&client, install, None, Trigger::App) {
            log::warn!("veloqrs: [garmin] the light check stopped: {halt:?}");
        }
    });
    Ok(())
}

/// Run a light check for the library open at `install` on this thread, for a
/// background wake with no JavaScript, stopping before its next ride once
/// `deadline` has passed. `token` is one an earlier process exchanged and the
/// caller kept; the client takes it when it is still good. Answers the
/// check's end and the client it ran with, whose token the caller keeps.
pub(crate) fn light_check_now(
    install: u64,
    token: Option<&str>,
    deadline: std::time::Instant,
) -> Result<(Result<Checked, Halt>, std::sync::Arc<GarminClient>), Refused> {
    let (client, active) = match take_light() {
        Ok(taken) => taken,
        Err(Refused::NoKey) => {
            InstallStore(install).record_check(&CheckRecord::unsent(
                Utc::now(),
                Trigger::Background,
                CheckOutcome::NoKey,
            ));
            return Err(Refused::NoKey);
        }
        Err(refused) => return Err(refused),
    };
    if let Some(token) = token {
        client.adopt_token(token);
    }
    let end = run_light(&client, install, Some(deadline), Trigger::Background);
    drop(active);
    Ok((end, client))
}

/// The held key's client and the writer claim, or why a check cannot start.
fn take_light() -> Result<(std::sync::Arc<GarminClient>, Active), Refused> {
    if athlete_paused() {
        return Err(Refused::Paused);
    }
    let client = crate::net::garmin_key::GARMIN_KEY
        .client()
        .ok_or(Refused::NoKey)?;
    let active = Active::take().map_err(Refused::Held)?;
    CANCEL.store(false, Ordering::SeqCst);
    Ok((client, active))
}

fn run_light(
    client: &GarminClient,
    install: u64,
    deadline: Option<std::time::Instant>,
    trigger: Trigger,
) -> Result<Checked, Halt> {
    crate::runtime::block_on(light_check(
        client,
        &InstallStore(install),
        Utc::now(),
        chrono::Local::now().date_naive(),
        deadline,
        &CANCEL,
        trigger,
    ))
}

/// Whether a pass holds the Garmin lane now, running or paused.
pub(crate) fn is_active() -> bool {
    LANE.load(Ordering::SeqCst)
}

/// Ask a paused pass to go on now rather than at the end of the pause. Garmin's
/// own hold still applies: the next request is deferred again if it has not
/// lifted.
pub(crate) fn request_resume() {
    RESUME_NOW.store(true, Ordering::SeqCst);
}

/// Wake a paused pass whose hold has lapsed, so a start does not wait out the
/// rest of its step. Answers whether a pass was woken.
fn wake_lapsed_hold(now: DateTime<Utc>) -> bool {
    let lapsed = matches!(state(), PullState::Paused { until } if until <= now);
    if lapsed {
        request_resume();
    }
    lapsed
}

/// The athlete's pull now: a paused pass goes on at once, and a stopped or
/// idle one starts, or says why not.
pub(crate) fn pull_now(install: u64) -> Result<(), Refused> {
    if athlete_paused() {
        return Err(Refused::Paused);
    }
    if matches!(state(), PullState::Paused { .. }) {
        request_resume();
        return Ok(());
    }
    start(install)
}

/// Retry the rides given up: clear them and start a pass. Refused while a
/// pass runs or sleeps out a hold, since it reads and writes the same rows.
/// Returns whether a pass started.
pub(crate) fn retry_given_up(install: u64) -> bool {
    if is_active() || crate::net::garmin_key::GARMIN_KEY.client().is_none() {
        return false;
    }
    let left_alone: std::collections::HashSet<i64> = crate::error::with_reader(|conn| {
        crate::persistence::job_skips::left_alone(
            conn,
            crate::persistence::job_runs::BackgroundJob::GarminPull,
        )
    })
    .ok()
    .and_then(Result::ok)
    .unwrap_or_default()
    .iter()
    .filter_map(|id| id.parse().ok())
    .collect();
    clear_given_up_except(&InstallStore(install), &left_alone);
    start(install).is_ok()
}

/// A webhook named `activity_id`: start a pass when the stored body says
/// Garmin supplied it. The pass keeps Garmin's pacing, which the lane owns.
pub(crate) fn pull_for_webhook(install: u64, activity_id: &str) -> bool {
    let from_garmin = crate::error::with_reader(|conn| {
        conn.query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [activity_id],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .is_some_and(|raw| body_is_from_garmin(&raw))
    })
    .unwrap_or(false);
    from_garmin && start(install).is_ok()
}

/// Stop the pass at its next ride. The checkpoints stay.
pub(crate) fn stop() {
    CANCEL.store(true, Ordering::SeqCst);
}

/// Stop the pass and wait, without holding a thread, until it has let go of
/// the lane, so nothing it would write lands after the caller's own write. A
/// pass asleep in a hold hears the stop within a step of its sleep. Answers
/// whether a pass held the lane when it was asked, so the caller can start one
/// again once it has written.
pub(crate) async fn stop_and_wait() -> bool {
    let was_active = is_active();
    stop();
    let deadline = std::time::Instant::now() + RESTORE_WAIT;
    while is_active() && std::time::Instant::now() < deadline {
        tokio::time::sleep(CLAIM_POLL).await;
    }
    was_active
}
