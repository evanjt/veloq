//! The sweeps that settle what is still owed upstream: replacements, efforts and landed confirmation.

use super::*;

/// What the server's read-back of a landed upload says about it.
#[derive(Debug, PartialEq)]
pub(super) enum ReadBack {
    Present,
    /// The server's own 404, and nothing else.
    Gone,
    /// A network failure, a refused credential, a 500: not an answer, and the
    /// ride keeps its files.
    Unknown,
}

pub(super) fn read_back_verdict(answer: &FfiCallOutcome) -> ReadBack {
    match (answer.kind, answer.status) {
        (FfiCallKind::Ok, _) => ReadBack::Present,
        (_, Some(404)) => ReadBack::Gone,
        _ => ReadBack::Unknown,
    }
}

/// Finish what the uploads could not in the moment, under the install open
/// when it starts, in the order each step depends on the last: the provisional
/// row takes the server's id, an owed effort goes up, and a landed ride is read
/// back and, once intervals.icu has it and it owes nothing, deleted with its
/// files. A 200 from the upload says the server took the bytes, not that the
/// activity survived, so until it reads back the device's copy is the only one.
///
/// Answers whether it left work owed for a later sweep: an effort the server
/// refused, a read-back it did not answer, a Garmin offer or a reconcile that
/// could not be written.
pub(crate) fn sweep(uplink: &dyn Uplink, now_ms: &dyn Fn() -> i64) -> bool {
    let install = crate::persistence::engine_install();
    let mut owed = false;
    // Before the drain: an entry an earlier build kept as a file becomes a row.
    if let Some(Err(err)) = under(install, |e| e.adopt_manual_files()) {
        log::warn!("veloqrs: [upload] could not adopt manual entry files: {err}");
        owed = true;
    }
    let mut changed = reconcile_landed(install, &mut owed);
    // Read once: the requests below go under the credential held, so only that
    // athlete's rides are asked about, and with nobody signed in there is
    // nothing to ask with.
    if let Some(athlete) = uplink.signed_in() {
        changed |= offer_garmin_originals(install, &athlete, &mut owed);
        changed |= send_owed_pairings(install, &athlete, uplink, &mut owed);
        changed |= send_owed_efforts(install, &athlete, uplink, &mut owed);
        send_owed_replacements(install, &athlete, uplink, now_ms, &mut owed);
        changed |= confirm_landed(install, &athlete, uplink, now_ms, &mut owed);
    }
    if changed {
        notify(Announcement::RecordingsChanged);
    }
    owed
}

/// Queue the Garmin originals the upload owes, under the athlete signed in,
/// for those whose original is still kept, as a pending upload row of the
/// ride and nothing else. One without its file stays a complete local row and
/// is not offered. True when a row was queued; an offer that could not be
/// written sets `owed`.
pub(crate) fn offer_garmin_originals(install: u64, athlete: &str, owed: &mut bool) -> bool {
    let offers = match under(install, |e| e.garmin_uploads_owed()) {
        Some(Ok(offers)) => offers,
        Some(Err(_)) => {
            *owed = true;
            Vec::new()
        }
        None => Vec::new(),
    };
    let mut queued = false;
    for offer in offers {
        if !matches!(
            under(install, |e| original_of(&e.db, &offer.key)),
            Some(Ok(Some(_)))
        ) {
            continue;
        }
        let upload = RideUpload::new(
            &UploadKey::new(&offer.key, INTERVALS, athlete),
            UploadStatus::Pending.as_str(),
        );
        // A closed engine is not owed work: the next start's sweep finds the
        // offer again, as it does for a reconcile.
        match under(install, |e| ride_uploads::open(&e.db, &upload)) {
            Some(Ok(written)) => queued |= written,
            Some(Err(_)) => *owed = true,
            None => {}
        }
    }
    queued
}

/// Send intervals.icu the file of every lift recorded on the phone that a
/// correction changed after its upload landed, in place of the file it holds,
/// and settle each one that lands. The file is written beside the recordings
/// for the request and removed after it. Only the lifts that landed under
/// `athlete` are sent. A 404 settles the debt, any other refusal parks the
/// lift with its reason, and an answer that is no verdict on the file waits
/// longer after each try; a lift waiting sets `owed`.
pub(super) fn send_owed_replacements(
    install: u64,
    athlete: &str,
    uplink: &dyn Uplink,
    now_ms: &dyn Fn() -> i64,
    owed: &mut bool,
) {
    if !uplink.writes().replace_file {
        return;
    }
    let replacements = match under(install, |e| {
        e.owed_strength_file_replacements(athlete, now_ms())
    }) {
        Some(Ok(replacements)) => replacements,
        Some(Err(err)) => {
            *owed = true;
            log::warn!("veloqrs: [upload] could not read the owed file replacements: {err}");
            return;
        }
        None => return,
    };
    if replacements.is_empty() {
        // None is due, but one may be waiting out a failed try: the schedule
        // sweeps again only while the sweep says work is owed.
        match under(install, |e| e.strength_file_replacement_waiting(athlete)) {
            Some(Ok(waiting)) => *owed |= waiting,
            Some(Err(err)) => {
                *owed = true;
                log::warn!("veloqrs: [upload] could not read the waiting replacements: {err}");
            }
            None => {}
        }
        return;
    }
    let Some(dir) = recording_file(RECORDINGS_DIR) else {
        *owed = true;
        return;
    };
    for replacement in replacements {
        let path = dir.join(format!("replace-{}.fit", replacement.session_id));
        let staged =
            std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&path, &replacement.fit));
        if let Err(err) = staged {
            *owed = true;
            log::warn!(
                "veloqrs: [upload] could not stage the new file of {}: {err}",
                replacement.intervals_id
            );
            continue;
        }
        let filename = format!("{}.fit", replacement.intervals_id);
        let answer = uplink.replace_file(&replacement.intervals_id, &path, &filename);
        if let Err(err) = std::fs::remove_file(&path)
            && err.kind() != std::io::ErrorKind::NotFound
        {
            log::warn!(
                "veloqrs: [upload] could not delete {}: {err}",
                path.display()
            );
        }
        let mut fate = replacement_fate(&answer);
        if fate == ReplacementFate::Settled
            && answer.status != Some(404)
            && !refresh_description(install, uplink, &replacement)
        {
            fate = ReplacementFate::Wait(None);
        }
        let recorded = under(install, |e| match &fate {
            ReplacementFate::Settled => e
                .settle_strength_file_replacement(&replacement.session_id, replacement.revision)
                .map(|_| ()),
            ReplacementFate::Parked(reason) => e
                .park_strength_file_replacement(
                    &replacement.session_id,
                    replacement.revision,
                    reason,
                )
                .map(|_| ()),
            ReplacementFate::Wait(until_ms) => e
                .defer_strength_file_replacement(
                    &replacement.session_id,
                    replacement.revision,
                    |attempts| replacement_retry_at(now_ms(), attempts, *until_ms),
                )
                .map(|_| ()),
        });
        if !matches!(recorded, Some(Ok(()))) {
            *owed = true;
        } else if matches!(fate, ReplacementFate::Wait(_)) {
            *owed = true;
            log::warn!(
                "veloqrs: [upload] could not replace the file of {}, it is sent again later",
                replacement.intervals_id
            );
        }
    }
}

/// After a lift's file landed, put its new sets summary into the description
/// there, when intervals.icu still holds the text Veloq sent. A description the
/// athlete or intervals.icu changed since is theirs and is left alone. False
/// when the description could not be read or written, so the replacement is
/// tried again.
pub(super) fn refresh_description(
    install: u64,
    uplink: &dyn Uplink,
    replacement: &crate::persistence::strength_sessions::OwedFileReplacement,
) -> bool {
    if !uplink.writes().description {
        return true;
    }
    let planned = under(install, |e| -> rusqlite::Result<Option<(String, String)>> {
        let Some((sent, notes)) = e.strength_description_sent(&replacement.session_id)? else {
            return Ok(None);
        };
        let Some(session) = e.finished_strength_session_by_id(&replacement.session_id)? else {
            return Ok(None);
        };
        let summary = e
            .get_setting(crate::persistence::settings::settings_keys::STRENGTH_SUMMARY)?
            .as_deref()
            != Some("0");
        let unit = e.athlete_weight_unit()?;
        let new = crate::strength::summary::description(&session, summary, notes.as_deref(), unit);
        Ok(new.filter(|new| *new != sent).map(|new| (sent, new)))
    });
    let (sent, new) = match planned {
        Some(Ok(Some(planned))) => planned,
        Some(Ok(None)) | None => return true,
        Some(Err(err)) => {
            log::warn!("veloqrs: [upload] could not plan the new description: {err}");
            return false;
        }
    };
    match uplink.read_description(&replacement.intervals_id) {
        Ok(held) if held.as_deref() == Some(sent.as_str()) => {}
        Ok(_) => return true,
        Err(_) => return false,
    }
    if uplink
        .send_description(&replacement.intervals_id, &new)
        .kind
        != FfiCallKind::Ok
    {
        return false;
    }
    let kept = under(install, |e| {
        let notes = e
            .strength_description_sent(&replacement.session_id)
            .ok()
            .flatten()
            .and_then(|(_, notes)| notes);
        e.record_strength_description_sent(&replacement.session_id, Some(&new), notes.as_deref())
    });
    if let Some(Err(err)) = kept {
        log::warn!("veloqrs: [upload] could not keep the description sent: {err}");
    }
    true
}

/// What a replacement's answer means for the debt.
#[derive(Debug, PartialEq)]
pub(super) enum ReplacementFate {
    /// It landed, or the activity is gone from intervals.icu: nothing is owed.
    Settled,
    /// A refusal retrying cannot change: the reason the lift shows.
    Parked(String),
    /// No verdict on the file: sent again later, not before the time the
    /// answer named, when it named one.
    Wait(Option<i64>),
}

pub(super) fn replacement_fate(answer: &FfiCallOutcome) -> ReplacementFate {
    if answer.status == Some(404) {
        return ReplacementFate::Settled;
    }
    match classify(answer) {
        Verdict::Landed(_) => ReplacementFate::Settled,
        Verdict::PermissionBlocked => ReplacementFate::Parked(
            "intervals.icu does not let Veloq write to this activity".to_string(),
        ),
        Verdict::OtherAthlete => {
            ReplacementFate::Parked("the activity belongs to another account".to_string())
        }
        Verdict::Rejected(reason) => ReplacementFate::Parked(reason),
        Verdict::AuthExpired(_)
        | Verdict::Network(_)
        | Verdict::Deferred(_)
        | Verdict::Retriable(_) => ReplacementFate::Wait(answer.retry_at_ms.map(|ms| ms as i64)),
    }
}

/// The first wait after a failed replacement, doubled with each try.
pub(super) const REPLACEMENT_WAIT_MS: i64 = 5 * 60_000;
/// The longest a replacement waits between tries.
pub(super) const REPLACEMENT_WAIT_CAP_MS: i64 = 6 * 3_600_000;

/// When a replacement tried `attempts` times may be sent again.
pub(super) fn replacement_retry_at(now_ms: i64, attempts: i64, named_ms: Option<i64>) -> i64 {
    let doublings = u32::try_from(attempts.saturating_sub(1))
        .unwrap_or(u32::MAX)
        .min(16);
    let wait = REPLACEMENT_WAIT_MS
        .saturating_mul(1_i64 << doublings)
        .min(REPLACEMENT_WAIT_CAP_MS);
    (now_ms + wait).max(named_ms.unwrap_or(0))
}

/// Every recording as its upload sends it: the athlete each names is the
/// account its upload goes to.
pub(super) fn rows(install: u64) -> Vec<FfiRecordingEntry> {
    under(install, |e| e.list_recordings_as_sent())
        .and_then(Result::ok)
        .unwrap_or_default()
}

/// Whether the ride is one the signed-in athlete may settle: their own, or an
/// unstamped one from before the stamp existed.
pub(super) fn settled_by(ride: &FfiRecordingEntry, athlete: &str) -> bool {
    ride.athlete_id
        .as_deref()
        .is_none_or(|owner| owner == athlete)
}

/// Write the server's id onto every provisional row a landed upload could not
/// reach, an engine closed at the moment of the upload being the case this is
/// for.
pub(super) fn reconcile_landed(install: u64, owed: &mut bool) -> bool {
    let mut changed = false;
    for ride in rows(install) {
        match under(install, |e| e.reconcile_recording_upload(&ride.id)) {
            Some(Ok(reconciled)) => changed |= reconciled,
            Some(Err(err)) => {
                *owed = true;
                log::warn!(
                    "veloqrs: [upload] could not record the upload of {}: {err}",
                    ride.id
                );
            }
            None => return changed,
        }
    }
    changed
}

/// Send every pairing a landed upload could not, as its own request: the
/// upload already landed, and sending the file again would make a second
/// activity. A pairing the server refuses sets `owed`.
pub(super) fn send_owed_pairings(
    install: u64,
    athlete: &str,
    uplink: &dyn Uplink,
    owed: &mut bool,
) -> bool {
    let mut changed = false;
    if !uplink.writes().pairing {
        return changed;
    }
    for ride in rows(install) {
        if ride.upload_status != "uploaded" || ride.athlete_id.as_deref() != Some(athlete) {
            continue;
        }
        let (Some(upstream_ref), Some(event)) = (ride.intervals_ref(), planned_event(&ride)) else {
            continue;
        };
        if pairing_sent(install, &ride.id) {
            continue;
        }
        if uplink
            .send_pairing(ride.athlete_id.as_deref(), upstream_ref, event)
            .kind
            != FfiCallKind::Ok
        {
            *owed = true;
            log::warn!(
                "veloqrs: [upload] could not pair {}, the next sweep retries it",
                ride.id
            );
            continue;
        }
        changed |= mark_paired(install, &ride.id);
    }
    changed
}

/// Send every effort a landed upload could not, as its own request: the
/// upload already landed, and sending the file again would make a second
/// activity. An effort the server refuses sets `owed`.
pub(super) fn send_owed_efforts(
    install: u64,
    athlete: &str,
    uplink: &dyn Uplink,
    owed: &mut bool,
) -> bool {
    let mut changed = false;
    if !uplink.writes().effort {
        return changed;
    }
    for ride in rows(install) {
        if ride.upload_status != "uploaded"
            || ride.effort_sent()
            || ride.athlete_id.as_deref() != Some(athlete)
        {
            continue;
        }
        let (Some(upstream_ref), Some(rpe)) = (ride.intervals_ref(), ride.rpe) else {
            continue;
        };
        if uplink
            .send_rpe(ride.athlete_id.as_deref(), upstream_ref, rpe)
            .kind
            != FfiCallKind::Ok
        {
            *owed = true;
            log::warn!(
                "veloqrs: [upload] could not set the effort of {}, the next sweep retries it",
                ride.id
            );
            continue;
        }
        if let Some(Ok(())) = under(install, |e| e.set_recording_rpe_sent(&ride.id)) {
            changed = true;
        }
    }
    changed
}

/// Read every landed upload back. One the server has, owing nothing, is
/// confirmed, and its recording is deleted with its files once no upload of
/// its ride is left unconfirmed; one it answers 404 for parks with its files
/// kept; anything else is not an answer and waits for the next sweep.
///
/// A ride whose provisional row has not taken the server's id is left until
/// it has, since deleting the recording would lose the only record of the
/// reconcile still owed. One still owing its effort is read back, so a
/// vanished upload parks, but never confirmed: the effort lives only on its
/// row. A confirmed upload is not read back again, and its recording stays
/// while the ride is owed to another target.
pub(super) fn confirm_landed(
    install: u64,
    athlete: &str,
    uplink: &dyn Uplink,
    now_ms: &dyn Fn() -> i64,
    owed: &mut bool,
) -> bool {
    let mut changed = false;
    let writes = uplink.writes();
    if !writes.read_back {
        return changed;
    }
    for ride in rows(install) {
        if ride.upload_status != "uploaded"
            || !settled_by(&ride, athlete)
            || (ride.engine_activity_id.is_some() && !ride.linked())
        {
            continue;
        }
        let Some(upstream_ref) = ride.intervals_ref() else {
            continue;
        };
        let confirm = || match under(install, |e| e.confirm_recording_upload(&ride.id, now_ms())) {
            Some(Ok(may_go)) => may_go,
            Some(Err(err)) => {
                log::warn!(
                    "veloqrs: [upload] could not confirm the upload of {}: {err}",
                    ride.id
                );
                false
            }
            None => false,
        };
        let owes_effort = writes.effort && ride.rpe.is_some() && !ride.effort_sent();
        let owes_pairing =
            writes.pairing && planned_event(&ride).is_some() && !pairing_sent(install, &ride.id);
        if let Some(Ok(true)) = under(install, |e| e.recording_upload_confirmed(&ride.id)) {
            // A join confirms the upload without reading anything back, and the
            // effort and the pairing are requests of their own, so the row stays
            // while either is unsent.
            if !owes_effort && !owes_pairing && confirm() {
                changed |= delete_confirmed(install, &ride);
            }
            continue;
        }
        match read_back_verdict(&uplink.read_back(Some(athlete), upstream_ref)) {
            ReadBack::Present if owes_effort || owes_pairing => {}
            ReadBack::Present => {
                if confirm() {
                    changed |= delete_confirmed(install, &ride);
                }
            }
            ReadBack::Gone => {
                let rejected = UploadTransition::Rejected {
                    install: install as f64,
                    error: "intervals.icu no longer has this activity".to_string(),
                };
                if moved(install, &ride.id, rejected, now_ms()) {
                    log::warn!(
                        "veloqrs: [upload] {upstream_ref} is not on intervals.icu, keeping {}",
                        ride.id
                    );
                    changed = true;
                }
            }
            ReadBack::Unknown => *owed = true,
        }
    }
    changed
}

/// Delete a confirmed ride's recording, if it has one, and then the files its
/// row named. The row goes first: a file left behind by a failed removal is an
/// orphan, while a row left pointing at a deleted file would read as a ride
/// whose FIT went missing.
///
/// A Garmin file kept for the ride stays: every Garmin activity keeps its
/// original, as the intervals.icu pass keeps every one it serves.
pub(super) fn delete_confirmed(install: u64, ride: &FfiRecordingEntry) -> bool {
    match under(install, |e| e.delete_recording(&ride.id)) {
        Some(Ok(_)) => {}
        Some(Err(err)) => {
            log::warn!(
                "veloqrs: [upload] could not delete recording {}: {err}",
                ride.id
            );
            return false;
        }
        None => return false,
    }
    for stored in std::iter::once(ride.fit_path.as_str()).chain(ride.streams_path.as_deref()) {
        let Some(path) = recording_file(stored) else {
            continue;
        };
        if let Err(err) = std::fs::remove_file(&path)
            && err.kind() != std::io::ErrorKind::NotFound
        {
            log::warn!(
                "veloqrs: [upload] could not delete {}: {err}",
                path.display()
            );
        }
    }
    log::info!(
        "veloqrs: [upload] confirmed and deleted recording {}",
        ride.id
    );
    true
}
