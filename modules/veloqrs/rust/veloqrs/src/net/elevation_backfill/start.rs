//! Starting a pass, and the cutover hand-over that ends it.

use super::*;

/// The one cut a drained pass owes, handed to whoever owns it.
///
/// An upgrading install is owed the detector cutover. It starts once the
/// newest slice is decided, so a pass that walked a longer queue has usually
/// handed it over already, and what is left to cut here is the re-cut over the
/// library the rest of the queue has since elevated. A pass whose slice was
/// the whole queue, or that never saw the slice decided, is the only thing
/// left that can hand the migration over. It has to hand over rather than
/// re-cut: the cutover archives the flat-era catalogue, switches the config
/// and then runs the same cold detect, so a bare re-cut here is both a
/// duplicate pass and the thing that retires the migration before it has
/// run. It stamps `DETECTOR_METHOD` on the catalogue, and
/// `cutover_is_owed` reads false from that stamp forever after.
///
/// Run inline rather than spawned, so the suspension guard this is called
/// under covers the migration too. Spawning would release it between the two
/// and let an ordinary conditioning detect land a catalogue for the archive to
/// snapshot instead of the flat-era one.
pub(super) fn terminal_cut(install: u64) -> bool {
    let owed =
        with_persistent_engine_for(install, |engine| engine.cutover_is_owed()).unwrap_or(false);
    if !owed {
        return start_final_detect(install);
    }
    hand_over_cutover()
}

/// The hand-over of a pass that finds the slice of the library decided, with
/// the rest of the queue still to walk. False when the cutover is not owed,
/// the slice is not decided yet, or the cutover did not run.
pub(super) fn cut_on_slice(install: u64) -> bool {
    let ready = read_for(install, |conn| {
        crate::persistence::cutover::pooled::cutover_is_owed(conn)
            && cutover_ready(conn).unwrap_or(false)
    })
    .unwrap_or(false);
    ready && hand_over_cutover()
}

/// Run the cutover inline, under the suspension the caller holds.
pub(super) fn hand_over_cutover() -> bool {
    match crate::persistence::cutover::run_cutover() {
        Ok(CutoverOutcome::Completed(_)) => true,
        // Owed a moment ago and not owed now, or a run already in flight:
        // either way something else is doing the cold detect this pass would
        // have started, so starting a second one duplicates it.
        Ok(CutoverOutcome::NotOwed) => false,
        // The athlete stopped it. The migration is still owed and the next
        // launch runs it again, so this pass starts nothing of its own: a
        // final detect here would rebuild the catalogue the cancel was asking
        // the app to stop rebuilding.
        Ok(CutoverOutcome::Cancelled) => false,
        // The switch went off under the pass. The migration stays owed for
        // the day it comes back on, and a plain re-cut is detection too.
        Ok(CutoverOutcome::SwitchedOff) => false,
        Err(e) => {
            log::warn!("[Elevation] cutover handover failed: {}", e);
            false
        }
    }
}

/// Start the single re-cut and drive it to a durable catalogue. Called with
/// the suspension guard still held, which is why it uses the unchecked engine
/// path: the guard blocks every other arm, so a slot this drains stays free.
///
/// Clearing the processed set is what makes it cold: it drops the evidence
/// cache, and with it the per-track lift candidates memoised on activity id
/// alone while the library was flat.
///
/// It also puts the identity registry back as the cutover left it. An ordinary
/// detect that ran while elevation was still landing folded partial-era ground
/// into the registry, so the cut would carry and freeze against ground a cold
/// cut never saw. What the registry held beyond that is kept as graves, so the
/// same ground returns under the id it had.
pub(super) fn start_final_detect(install: u64) -> bool {
    // The unchecked path below passes the switch the ordinary arms read, so it
    // is read here: a library that wants no detection wants no re-cut.
    if detection_switched_off() {
        log::info!("[Elevation] re-cut skipped: Route Matching off");
        return false;
    }
    // A run that predates the backfill may still hold the detection slot.
    // Wait on the shared poll until its worker has applied and freed it. The
    // cold re-cut below then supersedes whatever it wrote. The suspension
    // refuses every new start, so once the slot empties it stays empty.
    match wait_on_slot(DRIVER_POLL, false) {
        SlotWait::Idle => {}
        other => {
            // Bounded, because a worker that hangs rather than panicking never
            // reports `Died`. The re-cut is skipped and the ladder asks again.
            log::warn!(
                "[Elevation] re-cut skipped: could not drain the slot: {:?}",
                other
            );
            return false;
        }
    }

    // Held across check, spawn and install. Releasing it to spawn lets a loser
    // start a second worker that rewrites `route_groups` on its own connection
    // beside the winner, with both track pools resident.
    let mut guard = SECTION_DETECTION_HANDLE.lock_recover();
    if guard.is_some() || crate::persistence::sections::detection_slot::start_window_open() {
        // Something took the slot between the drain and here. The winning run
        // covers the same pool.
        return false;
    }

    let handle = with_persistent_engine_for(install, |engine| {
        engine.clear_processed_activity_ids();
        engine.section_identity_restore_for_final_cut();
        engine.detect_sections_background_unchecked_applying(
            crate::persistence::sections::detection::ApplyOn::Worker,
        )
    });

    let Some(handle) = handle else {
        return false;
    };

    let slot = handle.checkpoint_slot();
    crate::persistence::sections::detection_slot::record_started_run(&slot);
    *guard = Some(handle);
    drop(guard);
    slot.mark_installed(install);

    crate::threads::spawn_named("veloq-elev", || {
        // Bounded like the drain above: this thread outlives the call, so a
        // run that hangs would otherwise leave it polling for the life of the
        // process.
        match wait_on_slot(DRIVER_POLL, true) {
            SlotWait::Applied => {
                log::info!("[Elevation] re-cut applied");
            }
            SlotWait::Idle | SlotWait::Died => {}
            other => log::warn!("[Elevation] re-cut not followed to its end: {:?}", other),
        }
    });
    true
}

/// Start a backfill on a detached thread using the process credential.
///
/// The verdict names the refusal, so a caller can tell an empty queue, which
/// is the job finished, from a device that is merely offline. It is safe to
/// fire at every launch.
pub fn start_elevation_backfill() -> FfiStartOutcome {
    let before = crate::error::with_reader(pooled_elevation_backfill_remaining)
        .ok()
        .and_then(Result::ok);
    let outcome = start_pass();
    // A pass refused for want of a credential, or one that ends partial when
    // the connection goes away, needs the ladder. A switched-off library waits
    // for the setting write to arm a new one, and an empty queue has nothing
    // for a ladder to climb towards.
    if !detection_switched_off() && before != Some(0) {
        arm_resume_ladder(before);
    }
    outcome
}

/// What the engine starts on its own once it has a library and a credential.
///
/// Asked for, through `owed_work`, where either arrives: the library opening,
/// which a restore does too, and the credential being handed over. The queue in `gps_tracks` is the
/// only record of what is owed, so a library that has been replaced is asked
/// about afresh with nothing to clear. The pass refuses while Route Matching
/// is off, and with no credential nothing is armed, since the credential's
/// arrival asks again. A queue that is empty hands over to the detector
/// cutover, which answers held while any of it remains and refuses while Route
/// Matching is off; the pass that drains the queue hands over itself. A pass
/// refused for any reason, offline or paused included, asks the cutover too,
/// which starts once its newest slice is decided. The
/// stored climb rows owed to a library that predates them start first, on a
/// thread of their own, and so do the load and zone times owed to the source
/// rows that have streams and no figures, and so do the curve figures owed to
/// the intervals.icu activities whose streams were stored before those were
/// kept, and so does the repair of stored tracks and series that failed their
/// check, and so does the pass that writes again the parts stored under an
/// older derivation version. The tracks that do not carry what their device recorded are settled
/// last, by the pass when one runs and on a thread of its own when none does.
pub fn start_owed_work() -> FfiStartOutcome {
    start_owed_work_then(|| {})
}

/// [`start_owed_work`], calling `claimed` once the elevation pass has claimed
/// its slot or declined, before the cutover and the regroup are asked.
pub(crate) fn start_owed_work_then(claimed: impl FnOnce()) -> FfiStartOutcome {
    // A rebuild's catalogue copy comes first: every job below would fetch or
    // derive what it is about to bring across, and its end starts them.
    if crate::persistence::library::carry::start() {
        return FfiStartOutcome::Held;
    }
    // A day stored by an earlier release, with nothing owed, ends here rather
    // than waiting for an elevation pass that no queue will ever start.
    let _ = crate::error::with_reader(settle_upgrade_day);
    // The climb rows read only what is stored, so they are owed whatever the
    // credential and Route Matching say.
    crate::persistence::climb_bests::start_backfill();
    crate::net::import::rebuild::start_backfill();
    crate::net::import::rebuild::start_temperature_backfill();
    crate::net::import::rebuild::start_rederive_pass();
    crate::net::import::repair::start_pass();
    crate::persistence::fitness::ride_metrics::start_backfill();
    crate::persistence::fitness::curve_backfill::start_backfill();
    crate::persistence::new_ground::start_pass();
    let outcome = match with_persistent_engine(|engine| engine.detection_enabled()) {
        None => return FfiStartOutcome::NotReady,
        Some(false) => FfiStartOutcome::NotConfigured,
        Some(true) if crate::net::sync::current_session().is_none() => {
            crate::persistence::start::refusal_without_session_now()
        }
        Some(true) => start_elevation_backfill(),
    };
    claimed();
    // The cutover needs no network and answers for itself whether its slice is
    // decided, so a pass that was refused (offline, paused, busy) does not
    // hold it back. Only a started pass hands over on its own when it drains.
    if outcome != FfiStartOutcome::Started {
        crate::persistence::cutover::start_cutover();
    }
    // The open's load finds the regroup owed for any activity stored after the
    // last one, and only a sync tail would otherwise schedule it. A regroup
    // reads only stored tracks, so it is gated on Route Matching and not on
    // the credential. An owed or running cutover regroups in its own detect
    // and schedules what it leaves owed, so it is left the flag. Taken under
    // one hold and started after it, as the sync tail does.
    if let Some(scheduled) = with_persistent_engine(|engine| {
        (engine.detection_enabled()
            && !crate::persistence::cutover::pooled::cutover_holds_detection(&engine.db))
        .then(|| engine.schedule_regroup())
        .flatten()
    })
    .flatten()
    {
        scheduled.start();
    }
    // A track's elevation is shown and ranked whether or not Route Matching is
    // on, so this is not gated on it.
    start_source_pass();
    outcome
}

/// One attempt to put a pass on a thread, and why it was refused when it was.
pub(super) fn start_pass() -> FfiStartOutcome {
    // A rebuild's catalogue copy brings the tracks across; its end restarts
    // the downloads.
    if crate::persistence::library::carry::holds() {
        return FfiStartOutcome::Held;
    }
    // A queue that cannot be read is not an empty one, but it is also not a
    // queue a run could work, so this declines and the next launch asks again.
    // The two are separate answers: an empty queue is the job finished and
    // stops the caller asking, an unreadable one is worth asking about again.
    // The count reads through the pool, so a launch sync holding the write
    // lock for a page does not hold the JS thread that asked.
    let remaining = crate::error::with_reader(pooled_elevation_backfill_remaining);
    match remaining {
        Ok(Ok(n)) if n > 0 => {}
        Ok(Ok(_)) => return FfiStartOutcome::NotOwed,
        _ => {
            log::warn!("[Elevation] backfill deferred: queue unreadable");
            return FfiStartOutcome::NotReady;
        }
    }
    if detection_switched_off() {
        log::info!("[Elevation] backfill deferred: Route Matching off");
        return FfiStartOutcome::NotConfigured;
    }
    // The slot is claimed here, not on the thread, so a `Started` below means a
    // pass holds it: a second start in the same instant is refused rather
    // than spawning alongside, and anything waiting on the slot sees it
    // taken. A decline further down drops the guard and frees it again.
    let Some(slot) = BACKFILL.claim() else {
        log::warn!("[Elevation] backfill deferred: a pass already holds the slot");
        return FfiStartOutcome::Busy;
    };
    if let Some(hold) = crate::net::resume::downloads_hold() {
        log::info!(
            "[Elevation] backfill deferred: held until {} ({:?})",
            hold.until,
            hold.cause
        );
        return FfiStartOutcome::Held;
    }
    if elevation_backfill_paused() {
        log::warn!("[Elevation] backfill deferred: paused");
        // A pause that arrived while this start held the slot saw a run in
        // flight and left the phase to it, so it is set here.
        set_phase(BACKFILL_PHASE_PAUSED);
        return FfiStartOutcome::Held;
    }
    // The state TypeScript pushes is advisory, so this only declines on a
    // fresh offline. Unset or stale falls through and the pass runs, which is
    // exactly what happened before there was a state to read.
    if crate::net::connectivity::is_offline() {
        log::warn!("[Elevation] backfill deferred: offline");
        return FfiStartOutcome::Offline;
    }
    let Some(Ok(session)) = crate::net::sync::current_session() else {
        log::warn!("[Elevation] backfill deferred: no credential yet");
        return crate::persistence::start::refusal_without_session_now();
    };

    // Which library this pass belongs to, read here rather than on the
    // worker: a restore installing another database mid-splice would otherwise
    // take elevation computed from the old library's tracks.
    let install = engine_install();
    crate::threads::spawn_background("veloq-elev", move || {
        run_in_slot(slot, install, &session);
    });
    FfiStartOutcome::Started
}
