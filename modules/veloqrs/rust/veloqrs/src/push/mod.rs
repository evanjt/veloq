//! What a push handler with no JavaScript calls, and the two boundaries it
//! calls it through: JNI on Android, plain C on iOS.
//!
//! A data push wakes the app process, and on a cold start there is no
//! JavaScript in it: nothing has opened the engine and nothing has set the
//! credential, both of which TypeScript does at launch. So the handler has to
//! carry what a session needs and hand it over in one call.
//!
//! Android's handler shares the app process; the iOS one is a Notification
//! Service Extension, a second process against the same App Group container.
//! Both arrive with an activity and athlete id, then hand over a database path
//! and a credential first.
//!
//! The surface is hand-written JNI rather than generated Kotlin bindings.
//! `uniffi-bindgen` has no way to generate a Kotlin binding without its
//! callback-interface initialisation, and a second installer of that vtable in
//! one process makes Rust dispatch a JavaScript-registered observer through
//! another language's handle map. `scripts/lint-one-observer-vtable.mjs`
//! refuses one. Four JNI symbols beside the tile store's are the whole cost of
//! avoiding the question. iOS has no JNI and the same objection, so `c.rs` is
//! the twin: plain C symbols in the static library, the shape `basemap/c.rs`
//! already uses for the tile scheme handler.
//!
//! The functions here hold the decisions and the two boundary files only
//! marshal, so everything below is tested on the host rather than on a device.

#[cfg(target_os = "android")]
mod jni;

mod c;
pub mod claims;
pub(crate) mod garmin;
pub(crate) mod garmin_check;
mod late_section;
pub(crate) mod pulled;
pub(crate) use late_section::repost_after_detection;
pub use pulled::FfiPulledRideEntry;
pub(crate) use pulled::{
    Arrival, announce_pulled_ride, announce_read_ride, confirm_pulled_ride_posted,
    is_recent as is_recent_ride, notifications_on, present_owed_rides, recorded_entry,
};
pub mod runs;

pub use claims::FfiNotificationClaim;
pub use garmin::hold_native_garmin_key;
pub(crate) use garmin::ready_stored_ride;
#[cfg(test)]
use garmin::set_step_limit;
pub use runs::{FfiPushRun, PushRunOutcome};

use crate::net::Source;
use crate::notifications::preferences::{NotificationGate, NotificationPreferences};
use chrono::{DateTime, Utc};

/// Open the engine and set the credential for a caller that arrived without
/// JavaScript, and say whether a fetch can now be attempted.
///
/// Neither half is overwritten if it is already there. A push can land while
/// the app is in the foreground, and re-opening the database would swap the
/// engine out from under the connection JavaScript is reading through, while a
/// credential JavaScript holds is the fresher of the two: a token refresh
/// writes it there first.
pub fn prepare_native_session(
    db_path: &str,
    auth_method: &str,
    secret: &str,
    athlete_id: &str,
) -> Result<(), String> {
    let Some(opened) =
        crate::persistence::persistent_engine_ffi::open_if_closed(db_path.to_string(), false)
    else {
        return Err(format!("the engine did not open at {db_path}"));
    };
    log::info!("[native session] open_if_closed opened={opened}");
    if crate::net::sync::current_transport().is_none() {
        crate::net::sync::set_credentials_from_native(auth_method, secret, athlete_id)?;
    }
    Ok(())
}

/// Open the engine for a caller that has no credential to set, so the run can
/// still be recorded and the plain entry can still read the stored title.
/// An engine that is already open is left as it is.
pub fn open_native_engine(db_path: &str) -> Result<(), String> {
    crate::persistence::persistent_engine_ffi::open_if_closed(db_path.to_string(), false)
        .map(|_| ())
        .ok_or_else(|| format!("the engine did not open at {db_path}"))
}

fn prepare_extension_session(
    db_path: &str,
    auth_method: &str,
    secret: &str,
    athlete_id: &str,
) -> Result<(), String> {
    if crate::persistence::persistent_engine_ffi::open_for_push_if_closed(db_path.to_string())
        .is_none()
    {
        return Err(format!(
            "the extension could not open the engine at {db_path}"
        ));
    }
    if crate::net::sync::current_transport().is_none() {
        crate::net::sync::set_credentials_from_native(auth_method, secret, athlete_id)?;
    }
    Ok(())
}

/// Which credential a handler that read the keychain itself should use, and
/// the athlete it belongs to.
///
/// The same order `AuthStore` hydrates in: OAuth first, an API key behind it,
/// and neither without an athlete id. A blank item is an absent one, which is
/// what a key written and then cleared reads as, and what `isValidCredential`
/// already rejects on the JavaScript side.
///
/// `None` is a handler with nothing to fetch with. On iOS that is the phone
/// rebooted and not yet unlocked, where `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`
/// has no key in memory and every read comes back empty.
pub fn native_auth_choice<'a>(
    access_token: Option<&'a str>,
    api_key: Option<&'a str>,
    athlete_id: Option<&'a str>,
) -> Option<(&'static str, &'a str, &'a str)> {
    let present = |value: Option<&'a str>| value.map(str::trim).filter(|v| !v.is_empty());
    let athlete = present(athlete_id)?;
    if let Some(token) = present(access_token) {
        return Some(("oauth", token, athlete));
    }
    Some(("api_key", present(api_key)?, athlete))
}

/// Open the engine and set the credential for a handler holding what the
/// keychain gave it rather than a method and a secret.
///
/// The iOS extension reads three items and cannot tell which session they
/// belong to; the choice is the same one `AuthStore` makes and belongs here
/// rather than in Swift, where nothing can test it. Refused before anything
/// is opened when there is no credential: a handler with none has nothing to
/// fetch with, and opening the database to discover that costs an athlete's
/// notification the time it takes.
///
/// It opens the way the extension's own process must, so a caller in the
/// app's process reads the keychain through [`native_auth_choice`] and opens
/// with [`prepare_native_session`] instead.
pub fn prepare_native_session_from_keychain(
    db_path: &str,
    access_token: Option<&str>,
    api_key: Option<&str>,
    athlete_id: Option<&str>,
) -> Result<(), String> {
    let (method, secret, athlete) = native_auth_choice(access_token, api_key, athlete_id)
        .ok_or_else(|| "the keychain held no credential this handler can use".to_string())?;
    prepare_extension_session(db_path, method, secret, athlete)
}

/// Most key names kept in a refusal reason, and the longest one kept whole.
/// A payload is the server's to shape, and the reason is a line on a screen.
const REASON_KEYS_KEPT: usize = 12;
const REASON_KEY_LENGTH: usize = 32;

/// The reason recorded for a push whose payload the extension could not read.
///
/// Built from key names alone, never their values: a payload carries ids and
/// can carry credentials, and the reason is stored and shown. `body` is
/// `None` when the payload has no developer data under that key. Names are
/// sorted so the same shape always reads the same, and trimmed so a hostile
/// payload cannot fill the table.
pub fn payload_refusal_reason(top_level: &[&str], body: Option<&[&str]>) -> String {
    fn list(keys: &[&str]) -> String {
        let mut names: Vec<String> = keys
            .iter()
            .map(|k| k.chars().take(REASON_KEY_LENGTH).collect())
            .collect();
        names.sort();
        names.dedup();
        let more = names.len().saturating_sub(REASON_KEYS_KEPT);
        names.truncate(REASON_KEYS_KEPT);
        let mut joined = names.join(",");
        if more > 0 {
            joined.push_str(&format!(",+{more}"));
        }
        format!("[{joined}]")
    }
    match body {
        Some(body) => format!(
            "payload not recognised: keys={} body={}",
            list(top_level),
            list(body)
        ),
        None => format!("payload not recognised: keys={}", list(top_level)),
    }
}

/// Record a run that ended before the engine answered, opening the engine at
/// `db_path` when it is not already open.
///
/// The extension's early exits (an unreadable payload, a keychain that would
/// not answer, a refused prepare) happen before anything has opened the
/// engine, and `push_runs` is written only through an open one. Best effort,
/// like every run record: it cannot fail the push it describes.
pub fn record_refusal(db_path: &str, activity_id: &str, reason: &str) {
    if crate::persistence::persistent_engine_ffi::open_for_push_if_closed(db_path.to_string())
        .is_none()
    {
        log::warn!(
            "[push] the refusal of {activity_id} was not recorded: the engine would not open"
        );
        return;
    }
    runs::record(activity_id, PushRunOutcome::Failed, Some(reason));
}

/// One activity's index summary as JSON, for a caller that speaks no UniFFI.
///
/// Three scalars and no strings, so it is written rather than serialised: the
/// type is a `uniffi::Record` shared with the JavaScript surface and giving it
/// a serde derive for one caller would put the wire format of the JSI path at
/// the mercy of a field rename here.
pub fn index_summary_json(summary: &crate::FfiIndexActivitySummary) -> String {
    format!(
        "{{\"matchedSections\":{},\"insertedPortions\":{},\"regroupScheduled\":{}}}",
        summary.matched_sections, summary.inserted_portions, summary.regroup_scheduled
    )
}

/// Fetch, store and index one activity, and answer with the summary as JSON.
///
/// `Ok(None)` is a ride with no usable track, which has nothing to index.
///
/// The error is a sentence the caller logs. It has no screen to put it on and
/// nothing to retry with that would go differently, so the shapes the JSI path
/// distinguishes are worth nothing here.
///
/// Runs against the library a push started in, so a wipe between the push's
/// start and the track's store refuses the write.
fn fetch_and_index_json_for(
    install: u64,
    activity_id: &str,
    sport_type: &str,
) -> Result<Option<String>, String> {
    crate::net::tracks::run::fetch_and_index_activity_for(
        install,
        activity_id,
        sport_type.to_string(),
    )
    .map(|summary| summary.as_ref().map(index_summary_json))
    .map_err(|e| e.to_string())
}

/// The title and body for one activity, as JSON, for a handler that speaks no
/// UniFFI.
///
/// The ladder and the templates are the same ones JavaScript reaches through
/// `activity_notification`, which is the whole reason this lives in the crate:
/// a Kotlin port would have left iOS to port it again to Swift.
///
/// `Ok(Err(..))` is no enriched sentence, and which of the two it was: the
/// ladder found nothing worth one, or no string bundle has been pushed yet.
/// Neither is a body of raw keys, and the two are told apart because on a
/// handset they are the difference between a quiet ride and an install whose
/// JavaScript has never had a full launch. Both handlers
/// post the plain entry of [`fallback_notification_json`] for either.
pub fn activity_notification_outcome(
    activity_id: &str,
    activity_name: &str,
    gate: &NotificationGate,
) -> Result<Result<String, PushRunOutcome>, String> {
    activity_notification_entry(activity_id, activity_name, gate).map(|built| {
        built
            .map(|entry| entry.json(runs::Placement::Post))
            .map_err(|quiet| quiet.outcome)
    })
}

/// The title and body to post, or why there is none, with what the ladder
/// read either way. See [`activity_notification_outcome`], which hands it on
/// as JSON.
fn activity_notification_entry(
    activity_id: &str,
    activity_name: &str,
    gate: &NotificationGate,
) -> Result<Result<Entry, Quiet>, String> {
    // Off the engine lock: the handler runs whenever the push lands, which is
    // as often as not while a sync page holds the writer.
    let built = crate::persistence::read_pool::with_read_conn(|conn| {
        crate::notifications::build_notification_marked_pooled(
            conn,
            activity_id,
            activity_name,
            gate,
        )
    })
    .ok_or_else(|| "the engine is not open".to_string())?;

    let Some(built) = built else {
        log::warn!("[push] no string bundle yet for {activity_id}");
        return Ok(Err(Quiet::from(PushRunOutcome::NoStringBundle)));
    };
    let claim = claims::Claim {
        rung: Some(built.rung),
        sentence: built.notification.sentence.clone(),
        locale: Some(built.locale),
        facts: Some(built.facts),
        ..claims::Claim::default()
    };
    if built.notification.body.is_empty() {
        log::warn!("[push] the ladder found nothing for {activity_id}");
        return Ok(Err(Quiet {
            claim: Box::new(claim),
            ..Quiet::from(PushRunOutcome::NothingWorthPosting)
        }));
    }

    // The step is written down once its sentence is the entry, so a later
    // activity does not announce it again and a step an earlier rung hid stays
    // owed.
    if let Some(mark) = built.mark {
        runs::record_milestone_for(crate::persistence::engine_install(), activity_id, &mark);
    }

    Ok(Ok(Entry {
        title: built.notification.title,
        body: built.notification.body,
        claim,
        kind: Some(built.kind),
    }))
}

/// One entry for the tray, as the handler is handed it, and what the run knew
/// about the claim it makes.
#[derive(Debug, Clone, Default, PartialEq)]
struct Entry {
    title: String,
    body: String,
    claim: claims::Claim,
    /// The registry kind that gated the finding, which names the Android
    /// channel. `None` for a plain entry, which reads `recorded`.
    kind: Option<&'static str>,
}

impl Entry {
    /// The answer a handler reads. `repeat` is an entry this ride already has
    /// in the tray with nothing new in it, which the Android worker does not
    /// post again. `replace` is the plain entry taking the place of a
    /// highlight the tray holds and the event no longer supports, which the
    /// Android worker posts only while that entry is still in the tray. The
    /// iOS extension cannot withhold a visible push, so it reads the title and
    /// body either way and ignores both flags.
    fn json(&self, placement: runs::Placement) -> String {
        self.json_for(placement, None)
    }

    /// [`Entry::json`] naming the key the library holds the ride under, which
    /// is what a tap opens and what the tray entry is tagged by. The push
    /// arrives under intervals.icu's id, and a ride a recording, a health
    /// session or a Garmin original already held is stored under that row's
    /// key instead, so the id alone opens a screen with nothing behind it.
    fn json_for(&self, placement: runs::Placement, key: Option<&str>) -> String {
        let flag = match placement {
            runs::Placement::Post => "",
            runs::Placement::Withhold => ",\"repeat\":true",
            runs::Placement::Replace => ",\"replace\":true",
        };
        let key = key.map_or_else(String::new, |key| format!(",\"key\":{}", json_string(key)));
        let kind = self.kind.unwrap_or(crate::notifications::RECORDED_TYPE);
        format!(
            "{{\"title\":{},\"body\":{},\"type\":{}{key}{flag}}}",
            json_string(&self.title),
            json_string(&self.body),
            json_string(kind)
        )
    }
}

/// Whether an entry the tray already holds is withheld rather than posted
/// again. The iOS extension delivers every visible push it is handed, so there
/// a repeated entry is still posted and its run is recorded as posted.
const REPEAT_POSTS_NOTHING: bool = !cfg!(target_os = "ios");

/// What the preferences row allows: `None` to post nothing, otherwise the
/// kinds a push may announce.
///
/// An absent or unreadable row is the default, which is off. A kind the row
/// does not name is that kind's default, which is on, so a row written before
/// a kind existed announces it there too.
pub fn handler_gate(row: Option<&str>) -> Option<NotificationGate> {
    NotificationPreferences::from_row(row).gate()
}

/// Whether the stored notification switch reads off, for a caller that has to
/// decide before any fallback entry is posted. `None` when the engine is not
/// open or the row cannot be read, and the caller then keeps its fallback.
pub fn notifications_switch_off() -> Option<bool> {
    let row = crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::settings::setting_from(
            conn,
            crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
        )
    })?
    .ok()?;
    Some(handler_gate(row.as_deref()).is_none())
}

/// What the detail body gave the push: the name the sentence carries, the
/// sport the track fetch is stored under, and whether upstream changed the
/// activity since this device last fetched it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActivityDetail {
    pub name: String,
    pub sport_type: String,
    pub moved: bool,
}

/// Record one activity's detail body the way a sync's detail fetch does: the
/// metrics row, which is what dates a lap so the ladder can call it a record,
/// the body itself, which the summary screen reads, and the census row marked
/// fetched at the version the body names, which is what stops the next list
/// page replacing the body with a summary and fetching it again.
///
/// The census row is the library owner's, since that is whose census a sync
/// writes. A library that names no owner gets none.
pub fn record_activity_detail(
    engine: &mut crate::persistence::PersistentEngine,
    activity_id: &str,
    body: &str,
) -> Result<ActivityDetail, String> {
    let record: crate::net::intervals::wire::ActivityRecord =
        serde_json::from_str(body).map_err(|e| format!("the body of {activity_id}: {e}"))?;
    let date = crate::net::sync::start_date_to_timestamp(record.start_date_local.as_deref())
        .ok_or_else(|| format!("the body of {activity_id} carries no start date"))?;
    let census = crate::net::types::ActivityCensusEntry::from(&record);
    let owner = crate::persistence::library::identity::account_of(
        &engine.db,
        crate::persistence::library::sources::FfiSourceKind::Intervals,
    )
    .filter(|_| !census.id.is_empty());
    let moved = engine
        .store_pushed_activity_detail(owner.as_deref(), activity_id, date, body, &census)
        .map_err(|e| e.to_string())?;
    Ok(ActivityDetail {
        name: record.name.unwrap_or_default(),
        sport_type: crate::sport::sport_or_unknown(record.activity_type.as_deref()).to_string(),
        moved,
    })
}

/// Whether the push brings the activity to what opens with no network, the
/// detail streams and the intervals beside the detail, or asks only the
/// narrow track the ladder needs.
///
/// The detail streams carry every series the charts read, several times the
/// bytes of the track, and the iOS notification service extension runs under
/// a memory ceiling that body has not been measured against. So it asks the
/// narrow track there, and the task the silent push wakes in the app's own
/// process readies the rest through `SyncManager::ready_activity_bodies`.
///
/// A strength session's FIT file is measured against that ceiling: fetched,
/// decoded and its sets stored inside the extension, it adds 5.8 MiB at peak
/// on the simulator, so the extension settles it rather than deferring it.
const PUSH_READIES_ACTIVITY: bool = !cfg!(target_os = "ios");

/// How long a push waits for the ride's route membership before the ladder
/// reads without it. A regroup adding a few rides to a library of 150 to 650
/// took 39 to 208 ms on a 2022 handset, so this covers a library many
/// times that, and leaves most of the 30 s an iOS extension is given.
const PUSH_REGROUP_LIMIT: std::time::Duration = std::time::Duration::from_secs(5);

/// Whether the push runs section detection for the ride before the ladder
/// reads, so a section the ride completes is one the ladder can name and every
/// section figure it states is read from the catalogue the opened screen shows.
///
/// Not in the iOS notification service extension: adding one activity to a
/// library of about 1,150 peaked at 99 MB on a host measurement, against a
/// ceiling of about 24 MB in that process. There the app's own task starts the
/// run once it readies the ride (`SyncManager::ready_activity_bodies`).
const PUSH_DETECTS_SECTIONS: bool = !cfg!(target_os = "ios");

/// How long a push waits for the ride's section detection before the ladder
/// reads without it. The same add took 337 ms at the median and 541 ms at p95
/// on that host, with a release build on a busy machine. The Android push runs
/// as expedited work, which has minutes rather than the twenty seconds of the
/// message callback, so this leaves room for a handset several times slower
/// and for a run already holding the slot. Past it the run goes on in the
/// background and applies when it ends, as it did before the push waited.
const PUSH_DETECTION_LIMIT: std::time::Duration = std::time::Duration::from_secs(10);

/// The title a fallback entry carries when no string bundle has been pushed
/// yet, so there is nothing to translate with.
///
/// English on purpose rather than a lookup: the case this exists for is a
/// fresh install whose JavaScript has never had a full launch, and the choice
/// is between this and no entry at all.
const FALLBACK_TITLE: &str = "New activity";

/// What a native entry hands its caller for an `Ok(None)` from
/// [`activity_push_json`]: the engine's own refusal, notifications off or an
/// athlete who differs, which posts nothing beyond what the server sent. It is
/// not null, because null is an entry that could not answer at all, which each
/// platform covers with a fallback entry of its own.
pub(crate) const SKIP_MARKER: &str = "{\"skip\":true}";

/// The plain entry to post when the ladder produced no sentence, or when a
/// step failed after the gate let the push through.
///
/// The stored title is used when there is one, so an athlete whose app has
/// launched at least once reads their own language. The body is the ride's
/// name when the run got far enough to learn it, and empty otherwise: the tap
/// target is the activity id, which the poster carries either way, so an entry
/// with no body still opens the ride.
pub fn fallback_notification_json(activity_name: Option<&str>) -> String {
    fallback_entry(activity_name).json(runs::Placement::Post)
}

/// The plain entry of [`fallback_notification_json`], before it is JSON.
fn fallback_entry(activity_name: Option<&str>) -> Entry {
    let title = crate::persistence::read_pool::with_read_conn(|conn| {
        let stored = crate::persistence::settings::notification_templates_from(conn).ok()??;
        stored
            .templates
            .get(crate::notifications::RECORDED_TITLE_KEY)
            .cloned()
    })
    .flatten()
    .unwrap_or_else(|| FALLBACK_TITLE.to_string());

    Entry {
        title,
        body: activity_name.unwrap_or_default().to_string(),
        claim: claims::Claim::default(),
        kind: None,
    }
}

/// One activity push, end to end, for a handler that speaks no UniFFI: the
/// gate, the detail body, the track and its index, then the sentence.
///
/// `Ok(None)` is the athlete's switch or a mismatched athlete id. The server no
/// longer sends the placeholder to Android, so this is the only thing that
/// posts, and every other outcome answers with an entry: the
/// enriched sentence when the ladder produced one, and the plain entry of
/// [`fallback_notification_json`] otherwise. A ride that reached the phone and
/// left no entry at all is the failure this exists to prevent.
///
/// `Err` is the engine not being open, which is a caller that skipped
/// `prepare`. A step that fails past the gate is not an error here: it is
/// recorded and answered with the plain entry, because the athlete's side of
/// it is the same either way.
///
/// Every outcome is written to `push_runs` before the answer
/// is handed back, because the log is not a record an athlete's phone keeps:
/// a device build logs at `Warn` and logcat is gone by the time anyone asks.
/// The Developer Dashboard reads the table.
///
/// The gate is read before anything is fetched. An athlete who turned
/// notifications off gets no fetch on their behalf either, which is what the
/// JavaScript task did.
///
/// `event_type` is the webhook event the platform read off the payload, when
/// it had one. It is written onto the run's claim record.
pub fn activity_push_json(
    activity_id: &str,
    incoming_athlete_id: &str,
    event_type: Option<&str>,
) -> Result<Option<String>, String> {
    activity_push_json_for(activity_id, incoming_athlete_id, event_type, Utc::now())
}

/// [`activity_push_json_for`] for a push that carried no event.
#[cfg(test)]
fn activity_push_json_at(
    activity_id: &str,
    incoming_athlete_id: &str,
    now: DateTime<Utc>,
) -> Result<Option<String>, String> {
    activity_push_json_for(activity_id, incoming_athlete_id, None, now)
}

/// [`activity_push_json`] with the instant a ride's age is read against, so a
/// test can name it.
fn activity_push_json_for(
    activity_id: &str,
    incoming_athlete_id: &str,
    event_type: Option<&str>,
    now: DateTime<Utc>,
) -> Result<Option<String>, String> {
    let with_event = |mut entry: Entry| {
        entry.claim.event_type = event_type.map(str::to_string);
        entry
    };
    // Taken before the session is read: every write this run makes is refused
    // once a wipe has moved the install, whatever the session still names.
    let install = crate::persistence::engine_install();
    if let Some(session) = crate::net::sync::current_session()
        && session?.account() != incoming_athlete_id
    {
        runs::record_for(install, activity_id, PushRunOutcome::AthleteMismatch, None);
        return Ok(None);
    }
    let row = crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::settings::setting_from(
            conn,
            crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
        )
        .map_err(|e| e.to_string())
    })
    .ok_or_else(|| "the engine is not open".to_string())?;
    let row = match row {
        Ok(row) => row,
        Err(e) => {
            log::warn!("[push] settings read failed for {activity_id}: {e}");
            let entry = with_event(fallback_entry(None));
            return Ok(Some(settle(
                install,
                &library_key_of(activity_id),
                PushRunOutcome::Failed,
                Some(&e),
                entry,
                claims::ClaimPath::of_webhook(),
            )));
        }
    };
    let Some(gate) = handler_gate(row.as_deref()) else {
        log::warn!("[push] notifications are off, leaving {activity_id} alone");
        runs::record_for(install, activity_id, PushRunOutcome::NotificationsOff, None);
        return Ok(None);
    };

    match activity_push_run(install, activity_id, incoming_athlete_id, &gate, now) {
        // The library is no longer the one this push started in or the
        // incoming athlete's, so nothing was written and the run says nothing:
        // the server's plain notification is what the athlete gets.
        Ok(None) => {
            log::warn!("[push] {activity_id} was dropped: the library changed under it");
            Ok(None)
        }
        // Stored and not announced. The answer is the skip marker, which posts
        // nothing beyond what the server sent, and the run records why. The run
        // is recorded under the ride's library key, as every other run is.
        Ok(Some(Pushed {
            key,
            run:
                PushRun {
                    answer: Err(quiet),
                    sections,
                },
        })) if quiet.outcome == PushRunOutcome::NotNews => {
            let detail = run_detail(None, sections.as_deref());
            runs::record_for(install, &key, PushRunOutcome::NotNews, detail.as_deref());
            Ok(None)
        }
        Ok(Some(Pushed { key, run })) => {
            let outcome = run
                .answer
                .as_ref()
                .err()
                .map_or(PushRunOutcome::Posted, |q| q.outcome);
            let why = run_detail(
                run.answer.as_ref().err().and_then(|q| q.detail.as_deref()),
                run.sections.as_deref(),
            );
            Ok(Some(settle(
                install,
                &key,
                outcome,
                why.as_deref(),
                with_event(entry_for_run(run.answer)),
                claims::ClaimPath::of_webhook(),
            )))
        }
        Err(e) => {
            log::warn!("[push] {activity_id} fell back to a plain entry: {e}");
            let entry = with_event(fallback_entry(None));
            Ok(Some(settle(
                install,
                &library_key_of(activity_id),
                PushRunOutcome::Failed,
                Some(&e),
                entry,
                claims::ClaimPath::of_webhook(),
            )))
        }
    }
}

/// Record a run that answered with an entry, and the claim it makes, and hand
/// the entry over marked as a repeat when the tray already holds it for this
/// ride.
///
/// `key` is the library key of the ride, never the id the push arrived under,
/// so a run is compared with every other announcement of the same row and the
/// answer names the row a tap opens.
fn settle(
    install: u64,
    key: &str,
    outcome: PushRunOutcome,
    detail: Option<&str>,
    entry: Entry,
    path: claims::ClaimPath,
) -> String {
    settle_with(
        REPEAT_POSTS_NOTHING,
        install,
        key,
        outcome,
        detail,
        entry,
        path,
    )
}

/// [`settle`] with the platform's choice passed in, so both are testable on
/// the host. Where a repeat posts nothing, the run is compared against the
/// tray and may be withheld. Where the handler delivers every entry it is
/// handed, the answer never marks a repeat: a run with nothing to add answers
/// the entry the tray holds, so the collapsed entry keeps its earlier sentence.
fn settle_with(
    repeat_posts_nothing: bool,
    install: u64,
    key: &str,
    outcome: PushRunOutcome,
    detail: Option<&str>,
    entry: Entry,
    path: claims::ClaimPath,
) -> String {
    let posted = runs::Posted {
        title: &entry.title,
        body: &entry.body,
        path,
        claim: &entry.claim,
    };
    if !repeat_posts_nothing {
        let (placement, (title, body)) =
            runs::settle_delivering_for(install, key, outcome, detail, &posted);
        let delivered = Entry {
            title,
            body,
            claim: entry.claim,
            kind: entry.kind,
        };
        let placement = match placement {
            runs::Placement::Withhold => runs::Placement::Post,
            other => other,
        };
        return delivered.json_for(placement, Some(key));
    }
    let placement = runs::settle_for(install, key, outcome, detail, &posted);
    entry.json_for(placement, Some(key))
}

/// The key the library holds the ride `activity_id` names under, read off the
/// pool. A library that cannot be read keeps the id.
fn library_key_of(activity_id: &str) -> String {
    crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::ride_sources::library_key(conn, activity_id).ok()
    })
    .flatten()
    .unwrap_or_else(|| activity_id.to_string())
}

/// A run that got past the gate: the key the ride was stored and judged
/// under, the sentence or why there is none, and what became of its section
/// detection.
struct Pushed {
    key: String,
    run: PushRun,
}

/// What the handler is handed for a run that got past the gate: the sentence,
/// or for a quiet ride the plain entry carrying the ride's name when the run
/// learned it.
fn entry_for_run(run: Result<Entry, Quiet>) -> Entry {
    run.unwrap_or_else(|quiet| Entry {
        claim: *quiet.claim,
        ..fallback_entry(quiet.activity_name.as_deref())
    })
}

/// What the run row says: the sentence behind a failure, then what became of
/// the ride's section detection, either alone when the other is absent.
fn run_detail(failure: Option<&str>, sections: Option<&str>) -> Option<String> {
    match (failure, sections) {
        (Some(failure), Some(sections)) => Some(format!("{failure}; {sections}")),
        (failure, sections) => failure.or(sections).map(str::to_string),
    }
}

/// A run that got past the gate: the sentence or why there is none, and what
/// the run row says about the ride's section detection.
struct PushRun {
    answer: Result<Entry, Quiet>,
    sections: Option<String>,
}

/// Run the ride's section detection before the ladder reads, where the
/// platform allows it, and say what became of it for the run row.
fn detect_before_ladder(install: u64, key: &str) -> Option<String> {
    if !PUSH_DETECTS_SECTIONS {
        return None;
    }
    sections_line(crate::objects::detection::detect_for_activity(
        install,
        key,
        PUSH_DETECTION_LIMIT,
    ))
}

/// The run row's line for how the ride's detection ended. Nothing for a ride
/// with no track or with route matching switched off, since the ladder reads
/// no section for either.
fn sections_line(detection: crate::objects::detection::ActivityDetection) -> Option<String> {
    use crate::objects::detection::ActivityDetection;
    let why = match detection {
        ActivityDetection::Detected => return Some("sections detected first".to_string()),
        ActivityDetection::NoTrack | ActivityDetection::SwitchedOff => return None,
        ActivityDetection::Refused(why) => why.to_string(),
        ActivityDetection::TimedOut => format!(
            "detection still running after {} s",
            PUSH_DETECTION_LIMIT.as_secs()
        ),
        ActivityDetection::Failed => "the detection run failed".to_string(),
    };
    Some(format!("sections left to a later run: {why}"))
}

/// Why a run produced no sentence, and what it had learned by then.
///
/// The name is carried out because the fallback entry wants it: a run that got
/// as far as the detail body knows what the ride is called even when the
/// ladder had nothing to say about it.
#[derive(Debug)]
struct Quiet {
    outcome: PushRunOutcome,
    activity_name: Option<String>,
    /// The sentence recorded beside a `failed` outcome.
    detail: Option<String>,
    /// What the ladder read when it ran, and the run's circumstances. Boxed,
    /// so a quiet run is not carried at the size of the figures.
    claim: Box<claims::Claim>,
}

impl From<PushRunOutcome> for Quiet {
    fn from(outcome: PushRunOutcome) -> Self {
        Quiet {
            outcome,
            activity_name: None,
            detail: None,
            claim: Box::default(),
        }
    }
}

/// The push itself, past the gate, answering with the sentence or with why
/// there is none.
///
/// Separate from [`activity_push_json`] so that every path out of it, the
/// early returns included, is recorded in one place rather than at each
/// `return`.
///
/// `Ok(None)` is a run that wrote nothing because the library changed under it.
fn activity_push_run(
    install: u64,
    activity_id: &str,
    incoming_athlete_id: &str,
    gate: &NotificationGate,
    now: DateTime<Utc>,
) -> Result<Option<Pushed>, String> {
    let session =
        crate::net::sync::current_session().ok_or_else(|| "no credentials set".to_string())??;
    // The upstream id is a read, so it comes off the pool rather than the
    // engine lock, which a sync page may be holding. A webhook's id is the
    // server's own, so with no holder yet it names the ride by the id it
    // arrived under.
    let upstream = crate::persistence::read_pool::with_read_conn(|conn| {
        let held = crate::persistence::activities::pooled::claiming_key(conn, activity_id)?;
        crate::persistence::ride_sources::intervals_ref_of(conn, &held)
    })
    .flatten()
    .unwrap_or_else(|| activity_id.to_string());
    let body = crate::runtime::block_on(crate::net::source::Source::activity_body(
        &session,
        &upstream,
        crate::net::governor::Lane::Interactive.into(),
    ))
    .map_err(|e| {
        if matches!(e, crate::net::transport::NetError::Unauthorized)
            && let Some(Ok(current)) = crate::net::sync::current_session()
        {
            crate::runtime::block_on(crate::net::sync::park_auth_expired(&current));
        }
        format!("the detail of {activity_id}: {e}")
    })?;

    // A ride too old to be news is still stored, readied and completed, but it
    // is not announced. A webhook can arrive for each file of a bulk upload, and
    // each old file would otherwise post an entry.
    let news = serde_json::from_str::<crate::net::intervals::wire::ActivityRecord>(&body)
        .is_ok_and(|record| pulled::is_recent_local(record.start_date_local.as_deref(), now));

    // The push names the activity by intervals.icu's id. The body goes through
    // the ride door first, so a row that already holds the ride, an uploaded
    // recording, a health session or a Garmin original, is given the id, and
    // everything below reads and writes that row's key. A second row is never
    // kept under the id beside it.
    let Some(library_key) = place_pushed(install, incoming_athlete_id, activity_id, &body)? else {
        return Ok(None);
    };
    let library_key = library_key.as_str();

    if let Ok(record) = serde_json::from_str::<crate::net::intervals::wire::ActivityRecord>(&body) {
        match garmin::complete(install, incoming_athlete_id, library_key, &body, &record) {
            garmin::Step::NotApplicable => {}
            garmin::Step::Dropped => return Ok(None),
            garmin::Step::Failed(why) => {
                log::warn!("[push] {activity_id} was not completed from Garmin: {why}");
            }
            garmin::Step::Completed { key, settled } => {
                let mut run = announce_completed(install, &key, gate, news)?;
                let claim = match &mut run.answer {
                    Ok(entry) => &mut entry.claim,
                    Err(quiet) => &mut *quiet.claim,
                };
                claim.upstream_id = Some(upstream);
                claim.settled = settled;
                return Ok(Some(Pushed { key, run }));
            }
        }
    }

    let Some(stored) = store_pushed_detail(
        install,
        incoming_athlete_id,
        library_key,
        &body,
        PUSH_READIES_ACTIVITY,
    )?
    else {
        return Ok(None);
    };
    crate::observer::notify(crate::observer::Announcement::BodyStored {
        kind: "activity_detail".to_string(),
        activity_id: library_key.to_string(),
    });
    let readied = ready_pushed_activity(install, &session, library_key, &upstream, &stored);
    // The index only scheduled the regroup that puts the ride in a route, and
    // the route rungs read committed membership, so the feed and the ladder
    // both wait for it.
    let settled = readied
        .is_ok()
        .then(|| crate::persistence::regroup::settle_regroup(install, PUSH_REGROUP_LIMIT));
    if settled == Some(false) {
        log::warn!("[push] {activity_id} is announced before its route settled");
    }
    // The rows are committed whether or not the rest of the bodies landed, so
    // the feed hears of the ride as it would from a sync: once, after the
    // index, and not for a library the install has moved away from.
    if crate::persistence::engine_install() == install {
        crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
    }
    readied?;
    let detail = stored.detail;
    // After the regroup and before the ladder, so the section rungs read the
    // catalogue with this ride in it rather than the one a later run replaces.
    // A ride too old to be news is detected too: its sections are stored data
    // the catalogue keeps, and only its announcement is withheld.
    let sections = detect_before_ladder(install, library_key);
    if !news {
        return Ok(Some(Pushed {
            key: library_key.to_string(),
            run: PushRun {
                answer: Err(PushRunOutcome::NotNews.into()),
                sections,
            },
        }));
    }

    // The pace milestone reads the critical speed snapshot a pace curve
    // stores, and a push is the first the library hears of this run or swim.
    // A failed fetch leaves the ladder reading what is stored.
    if let Err(e) = crate::runtime::block_on(crate::net::sync::ready_pace_curve(
        install,
        &session,
        &detail.sport_type,
    )) {
        log::warn!("[push] {activity_id} has no pace curve for its sentence: {e}");
    }

    // A strength session is announced by the muscles its sets worked, and the
    // sets come from the activity's FIT file, which nothing else has fetched
    // yet when the push is the first the library hears of the session.
    if crate::sport::is_strength(&detail.sport_type) {
        let downloaded = crate::runtime::block_on(settle_strength_sets(
            install,
            library_key,
            session.original_file(&upstream, crate::net::governor::Lane::Interactive.into()),
        ));
        if let Err(why) = downloaded {
            log::warn!("[push] {activity_id} has no sets for its sentence: {why}");
            return Ok(Some(Pushed {
                key: library_key.to_string(),
                run: PushRun {
                    answer: Err(Quiet {
                        outcome: PushRunOutcome::Failed,
                        activity_name: Some(detail.name),
                        detail: Some(why),
                        claim: Box::new(claims::Claim {
                            upstream_id: Some(upstream),
                            settled,
                            ..claims::Claim::default()
                        }),
                    }),
                    sections,
                },
            }));
        }
    }

    let mut answer =
        activity_notification_entry(library_key, &detail.name, gate)?.map_err(|quiet| Quiet {
            activity_name: Some(detail.name.clone()),
            ..quiet
        });
    let claim = match &mut answer {
        Ok(entry) => &mut entry.claim,
        Err(quiet) => &mut *quiet.claim,
    };
    claim.upstream_id = Some(upstream);
    claim.settled = settled;
    Ok(Some(Pushed {
        key: library_key.to_string(),
        run: PushRun { answer, sections },
    }))
}

/// Give the pushed activity `activity_id` to the row that already holds its
/// ride, through the ride door as a sync page does, and answer the key the
/// library holds it under.
///
/// `None` is a library that is not the one the push started in or not the
/// incoming athlete's, so nothing is linked.
fn place_pushed(
    install: u64,
    incoming_athlete_id: &str,
    activity_id: &str,
    body: &str,
) -> Result<Option<String>, String> {
    in_incoming_library(install, incoming_athlete_id, |engine| {
        engine
            .place_pushed_activity(activity_id, body)
            .map_err(|e| format!("the placing of {activity_id}: {e}"))
    })
}

/// Run `write` under the engine's write lock, in the library the push started
/// in, only while it is still the incoming athlete's.
///
/// `None` is a library that is not the one the push started in or not the
/// incoming athlete's: the install has moved, or the library names a different
/// athlete or none, which is what a wipe leaves. The check runs under the lock
/// the wipe takes, before the first write, so nothing of the ride is written.
/// Every write a push makes to the library goes through here.
fn in_incoming_library<T>(
    install: u64,
    incoming_athlete_id: &str,
    write: impl FnOnce(&mut crate::persistence::PersistentEngine) -> Result<T, String>,
) -> Result<Option<T>, String> {
    // A plain sign-out keeps the library, so the owner check below cannot see
    // it: the credential is what says the athlete asked to be forgotten.
    if !crate::net::sync::still_signed_in(incoming_athlete_id) {
        return Ok(None);
    }
    let taken = crate::persistence::with_persistent_engine_for(install, |engine| {
        let owner = crate::persistence::library::identity::account_of(
            &engine.db,
            crate::persistence::library::sources::FfiSourceKind::Intervals,
        );
        if owner.as_deref() != Some(incoming_athlete_id) {
            return Ok(None);
        }
        write(engine).map(Some)
    });
    match taken {
        Some(written) => written,
        // A closed engine and a moved install both answer `None`. A moved
        // install is the wipe's doing, not an error to report.
        None if crate::persistence::engine_install() != install => Ok(None),
        None => Err("the engine is not open".to_string()),
    }
}

/// The sentence for a ride the library holds complete under `key` without
/// intervals.icu's help: the feed hears of it as it would from a sync, and the
/// ladder reads the stored original.
///
/// A strength session's sets are not settled here: they come from the file
/// intervals.icu holds, which a stub has none of.
fn announce_completed(
    install: u64,
    key: &str,
    gate: &NotificationGate,
    news: bool,
) -> Result<PushRun, String> {
    crate::observer::notify(crate::observer::Announcement::BodyStored {
        kind: "activity_detail".to_string(),
        activity_id: key.to_string(),
    });
    if crate::persistence::engine_install() == install {
        crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
    }
    let sections = detect_before_ladder(install, key);
    if !news {
        return Ok(PushRun {
            answer: Err(PushRunOutcome::NotNews.into()),
            sections,
        });
    }
    let name = garmin::stored_name(key).unwrap_or_default();
    Ok(PushRun {
        answer: activity_notification_entry(key, &name, gate)?.map_err(|quiet| Quiet {
            activity_name: Some(name.clone()),
            ..quiet
        }),
        sections,
    })
}

/// Bring a strength session's exercise sets into the library before the ladder
/// reads them: nothing when the file has a settled verdict already, otherwise
/// the download is awaited and settled as the strength tab settles it. A file
/// upstream does not hold is a settled verdict, so it is not an error here;
/// any other failure is, and leaves the session owed for the next fetch.
async fn settle_strength_sets(
    install: u64,
    activity_id: &str,
    download: impl std::future::Future<Output = Result<Vec<u8>, crate::net::transport::NetError>>,
) -> Result<(), String> {
    let settled = crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::strength::pooled::is_fit_processed(conn, activity_id).unwrap_or(false)
    })
    .unwrap_or(false);
    if settled {
        return Ok(());
    }
    crate::objects::strength::settle_fit_download(install, activity_id, download.await)
        .await
        .map_err(|e| format!("the exercise sets of {activity_id}: {e}"))
}

/// The bodies the stored detail still owes, and the index of its track.
fn ready_pushed_activity(
    install: u64,
    session: &impl crate::net::Source,
    activity_id: &str,
    upstream: &str,
    stored: &StoredDetail,
) -> Result<(), String> {
    if PUSH_READIES_ACTIVITY {
        if let Some(gap) = &stored.owed {
            // The same step the sync's newest-activities pass takes, on the
            // lane of a request someone is waiting for. A body that fails is
            // left to the next sync, which asks for whatever is still owed, so
            // only a refused credential stops the push; the ladder reads
            // whatever did land.
            let readied = crate::runtime::block_on(crate::net::sync::ready_activity(
                install,
                session,
                gap,
                upstream,
                crate::net::governor::Lane::Interactive,
            ));
            match readied {
                Ok(()) => {}
                Err(crate::net::transport::NetError::Unauthorized) => {
                    if let Some(Ok(current)) = crate::net::sync::current_session() {
                        crate::runtime::block_on(crate::net::sync::park_auth_expired(&current));
                    }
                    return Err(format!("the bodies of {activity_id}: unauthorized"));
                }
                Err(e) => log::warn!("[push] {activity_id} still owes part of its bodies: {e}"),
            }
        }
        if !stored.indexed {
            // An activity with no track has nothing to index, and the ladder
            // still reads its metrics.
            match crate::net::tracks::run::index_stored_track(install, activity_id) {
                Ok(_) => {}
                // A moved install is the wipe's doing, and the ladder after
                // this reads nothing of this ride from the new library.
                Err(_) if crate::persistence::engine_install() != install => {}
                Err(e) => return Err(format!("the index of {activity_id}: {e}")),
            }
        }
    } else if needs_track_fetch(
        PUSH_READIES_ACTIVITY,
        stored.indexed,
        &stored.detail.sport_type,
    ) {
        // The track's own store and index move the token again, inside the
        // take that does the indexing, so a foreground that already took the
        // first bump is told about this one too. A ride with no track answers
        // `None` and the ladder reads its metrics, as it does where the stream
        // fetch readies the activity.
        fetch_and_index_json_for(install, activity_id, &stored.detail.sport_type)?;
    }
    Ok(())
}

/// Whether a push that does not ready the activity itself still has to fetch
/// its track to index it.
///
/// A sport that records no track has none to fetch, and asking for one fails
/// the push before a strength session's sets are settled. The sport module
/// names those sports, so this asks it and holds no list of its own.
fn needs_track_fetch(readies: bool, indexed: bool, sport_type: &str) -> bool {
    !readies && !indexed && !crate::sport::is_strength(sport_type)
}

/// What the push stored under the lock, and what is left for it to fetch.
struct StoredDetail {
    detail: ActivityDetail,
    /// What the activity still lacks for a screen that opens with no network,
    /// the detail aside, since it was just stored. Everything but the detail
    /// when upstream moved the version, because the streams and intervals
    /// stored here belong to the version before.
    owed: Option<crate::persistence::BodiesOwed>,
    /// Whether the track was already stored and is now indexed.
    indexed: bool,
}

/// Say a push wrote rows, after the last of them is committed.
///
/// A foreground that resumes between a bump and the index commit takes the
/// token, reloads without the junction rows and never reloads for them again.
/// So this follows the index, inside the same take of the lock.
fn note_push_write(engine: &mut crate::persistence::PersistentEngine, activity_id: &str) {
    if let Err(e) = engine.note_external_write() {
        log::warn!("[push] {activity_id} was written without a token: {e}");
    }
}

/// One take of the lock for the detail and, when the track is already stored
/// and nothing will replace it, the index. A webhook delivered twice, or one
/// that arrived before the track was indexed, has the track already, and
/// indexing is idempotent, so the second pass costs no network round trip.
///
/// `None` is a library that is not the one the push started in or not the
/// incoming athlete's: the install has moved, or the library names a different
/// athlete or none, which is what a wipe leaves. The check runs under the lock
/// the wipe takes, before the first write, so nothing of the ride is stored.
///
/// `readies` is [`PUSH_READIES_ACTIVITY`]: a track the streams fetch will
/// replace is indexed after it lands rather than here.
fn store_pushed_detail(
    install: u64,
    incoming_athlete_id: &str,
    activity_id: &str,
    body: &str,
    readies: bool,
) -> Result<Option<StoredDetail>, String> {
    let taken = in_incoming_library(install, incoming_athlete_id, |engine| {
        let detail = record_activity_detail(engine, activity_id, body)?;
        let owed = engine
            .activity_owing_bodies(activity_id, crate::net::sync::DETAIL_STREAM_TYPES_KEY)
            .map_err(|e| e.to_string())?;
        let owed = match owed {
            Some(gap) if detail.moved => Some(crate::persistence::BodiesOwed {
                detail: false,
                streams: true,
                intervals: true,
                ..gap
            }),
            None if detail.moved => Some(crate::persistence::BodiesOwed {
                activity_id: activity_id.to_string(),
                detail: false,
                streams: true,
                intervals: true,
                track: false,
                sport_type: detail.sport_type.clone(),
            }),
            Some(gap) => Some(crate::persistence::BodiesOwed {
                detail: false,
                ..gap
            }),
            None => None,
        }
        .filter(|gap| gap.streams || gap.intervals || gap.track);
        let replaces_track = readies && owed.as_ref().is_some_and(|g| g.streams || g.track);
        if replaces_track || !engine.has_activity(activity_id) {
            note_push_write(engine, activity_id);
            return Ok((
                StoredDetail {
                    detail,
                    owed,
                    indexed: false,
                },
                None,
            ));
        }
        let indexed = engine.index_new_activity(activity_id);
        note_push_write(engine, activity_id);
        let (_, scheduled) = indexed?;
        Ok((
            StoredDetail {
                detail,
                owed,
                indexed: true,
            },
            scheduled,
        ))
    })?;
    let Some((stored, scheduled)) = taken else {
        return Ok(None);
    };
    if let Some(scheduled) = scheduled {
        scheduled.start();
    }
    Ok(Some(stored))
}

/// A JSON string literal. The titles and bodies are translated and carry
/// whatever an athlete named a route, so quoting them is not optional.
fn json_string(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for c in value.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The gate with the PR and fitness milestone kinds as given, for the tests
/// that run a push end to end.
#[cfg(test)]
fn test_gate(section_pr: bool, fitness_milestone: bool) -> NotificationGate {
    NotificationGate::from(crate::notifications::preferences::NotificationTypes {
        section_pr,
        fitness_milestone,
        ..Default::default()
    })
}

/// The instant the push tests read a ride's age against. The September fixtures
/// start a few hours before it, inside the window a ride is news for. The Garmin
/// tests name their own instant.
#[cfg(test)]
fn test_now() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2026-09-18T12:00:00Z")
        .expect("a fixed instant")
        .with_timezone(&Utc)
}

#[cfg(test)]
#[path = "tests/pushed_activity.rs"]
mod pushed_activity_tests;

#[cfg(test)]
#[path = "tests/garmin_original.rs"]
mod garmin_original_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notifications::preferences::{NotificationType, NotificationTypes};
    use crate::test_globals::serial_global_state;

    /// Scenario: an iOS push for a strength session, which has no GPS track,
    /// reaches the sets it settles. The track fetch asks for nothing there.
    ///
    /// Expected behaviour: a push the handler does not ready asks for the
    /// track of a ride that is not yet indexed, and for no track of a strength
    /// session. A push that readies the activity leaves the index to the
    /// ladder, and an indexed track is never fetched again.
    #[test]
    fn a_strength_push_on_ios_asks_for_no_track() {
        assert!(needs_track_fetch(false, false, "Ride"));
        assert!(!needs_track_fetch(false, false, "WeightTraining"));
        assert!(!needs_track_fetch(false, true, "Ride"));
        assert!(!needs_track_fetch(true, false, "Ride"));
    }

    /// Scenario: the ride's section detection did not apply before the
    /// ladder read: it was held back, outlasted the wait, or failed.
    ///
    /// Expected behaviour: the run row says the sections were left to a later
    /// run and why, beside any failure the run itself recorded, and says
    /// nothing for a ride the ladder reads no section for.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_run_row_says_when_the_ladder_read_before_detection() {
        use crate::objects::detection::ActivityDetection;
        assert_eq!(
            sections_line(ActivityDetection::Detected).as_deref(),
            Some("sections detected first")
        );
        assert_eq!(
            sections_line(ActivityDetection::TimedOut).as_deref(),
            Some("sections left to a later run: detection still running after 10 s")
        );
        assert_eq!(
            sections_line(ActivityDetection::Refused("detection is held back")).as_deref(),
            Some("sections left to a later run: detection is held back")
        );
        assert_eq!(
            sections_line(ActivityDetection::Failed).as_deref(),
            Some("sections left to a later run: the detection run failed")
        );
        assert_eq!(sections_line(ActivityDetection::NoTrack), None);
        assert_eq!(sections_line(ActivityDetection::SwitchedOff), None);

        assert_eq!(
            run_detail(Some("no sets"), Some("sections detected first")).as_deref(),
            Some("no sets; sections detected first")
        );
        assert_eq!(
            run_detail(Some("no sets"), None).as_deref(),
            Some("no sets")
        );
        assert_eq!(run_detail(None, None), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_summary_is_json_a_java_caller_can_read() {
        let json = index_summary_json(&crate::FfiIndexActivitySummary {
            matched_sections: 3,
            inserted_portions: 5,
            regroup_scheduled: true,
        });

        assert_eq!(
            json,
            "{\"matchedSections\":3,\"insertedPortions\":5,\"regroupScheduled\":true}"
        );
    }

    /// Scenario: a data push cold-starts the process. Nothing has opened the
    /// engine, so the entry point has to.
    #[test]
    fn a_cold_start_opens_the_engine_at_the_path_it_was_given() {
        let _guard = serial_global_state();
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let db = tmp.path().join("routes.db");
        crate::persistence::clear_persistent_engine();

        prepare_native_session(&db.to_string_lossy(), "api_key", "a-secret", "i1")
            .expect("the session");

        assert!(crate::persistence::with_persistent_engine(|_| ()).is_some());
        assert!(db.exists(), "the file the handler named");
        assert!(
            crate::net::sync::current_transport().is_some(),
            "the credential the handler carried"
        );
        crate::persistence::clear_persistent_engine();
    }

    /// Scenario: the stored credential no longer decrypts, so a cold push
    /// reaches the handler with nothing to fetch with.
    ///
    /// Expected behaviour: the engine still opens, the failed run is recorded
    /// with its reason, and the plain entry carries the stored locale's title.
    #[test]
    fn an_engine_opened_without_a_credential_records_the_failure_and_reads_the_stored_title() {
        let _guard = serial_global_state();
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let db = tmp.path().join("routes.db");
        crate::persistence::clear_persistent_engine();
        {
            prepare_native_session(&db.to_string_lossy(), "api_key", "a-secret", "i1")
                .expect("the first launch");
            crate::persistence::with_persistent_engine(|engine| {
                engine
                    .set_notification_templates("en-AU", &bundle())
                    .expect("the write");
            })
            .expect("the engine");
            crate::persistence::clear_persistent_engine();
        }

        open_native_engine(&db.to_string_lossy()).expect("the engine without a credential");
        runs::record("a1", PushRunOutcome::Failed, Some("missing credential"));

        let kept = runs::recent();
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].activity_id, "a1");
        assert_eq!(kept[0].detail.as_deref(), Some("missing credential"));
        let stored = crate::persistence::with_persistent_engine(|engine| {
            engine
                .notification_templates()
                .ok()
                .flatten()
                .and_then(|t| {
                    t.templates
                        .get(crate::notifications::RECORDED_TITLE_KEY)
                        .cloned()
                })
        })
        .flatten()
        .expect("a stored title");
        assert!(fallback_notification_json(None).contains(&json_string(&stored)));
        crate::persistence::clear_persistent_engine();
    }

    /// Scenario: a handler on an install whose JavaScript has never pushed a
    /// string bundle.
    ///
    /// Expected behaviour: no notification, rather than a body of raw keys,
    /// and the outcome says which of the two silent ones it was.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_handler_with_no_string_bundle_has_no_sentence() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();

        assert_eq!(
            activity_notification_outcome("a1", "Morning Ride", &test_gate(true, false))
                .expect("the engine")
                .ok(),
            None
        );
        assert_eq!(
            activity_notification_outcome("a1", "Morning Ride", &test_gate(true, false))
                .expect("the engine"),
            Err(PushRunOutcome::NoStringBundle)
        );
    }

    /// Scenario: the ladder found nothing worth a push.
    ///
    /// Expected behaviour: the outcome says nothing was worth a sentence, and
    /// the caller answers with the plain entry.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_with_nothing_in_it_has_no_sentence() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_notification_templates("en-AU", &bundle())
                .expect("the write");
        })
        .expect("the engine");

        assert_eq!(
            activity_notification_outcome(
                "not-an-activity",
                "Morning Ride",
                &test_gate(true, false)
            )
            .expect("the engine")
            .ok(),
            None
        );
        assert_eq!(
            activity_notification_outcome(
                "not-an-activity",
                "Morning Ride",
                &test_gate(true, false)
            )
            .expect("the engine"),
            Err(PushRunOutcome::NothingWorthPosting),
            "a quiet ride is not an install with no string bundle"
        );
    }

    /// Scenario: a quiet ride whose name the run learned, with a string bundle
    /// stored.
    ///
    /// Expected behaviour: the answer is the stored title over the ride's name.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_quiet_ride_is_answered_with_the_stored_title_and_its_name() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_notification_templates("en-AU", &bundle())
                .expect("the write");
        })
        .expect("the engine");

        let json = entry_for_run(Err(Quiet {
            activity_name: Some("Morning Ride".to_string()),
            ..Quiet::from(PushRunOutcome::NothingWorthPosting)
        }))
        .json(runs::Placement::Post);

        assert_eq!(
            json,
            r#"{"title":"Activity Recorded","body":"Morning Ride","type":"recorded"}"#
        );
    }

    /// Scenario: a quiet ride on an install that has never had a string bundle.
    ///
    /// Expected behaviour: the English constant over the ride's name.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_quiet_ride_with_no_bundle_is_answered_with_the_constant_and_its_name() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();

        let json = entry_for_run(Err(Quiet {
            activity_name: Some("Morning Ride".to_string()),
            ..Quiet::from(PushRunOutcome::NoStringBundle)
        }))
        .json(runs::Placement::Post);

        assert_eq!(
            json,
            format!(
                "{{\"title\":\"{FALLBACK_TITLE}\",\"body\":\"Morning Ride\",\"type\":\"recorded\"}}"
            )
        );
    }

    #[test]
    fn an_entry_carries_its_kind_and_a_plain_one_reads_recorded() {
        let typed = Entry {
            title: "New PR".into(),
            body: "Hill".into(),
            kind: Some("sectionPr"),
            ..Default::default()
        };
        assert!(
            typed
                .json(runs::Placement::Post)
                .contains("\"type\":\"sectionPr\""),
        );
        assert!(
            Entry::default()
                .json(runs::Placement::Post)
                .contains("\"type\":\"recorded\""),
        );
    }

    /// The titles and bodies are translated and carry whatever an athlete
    /// named a route, so a quote in one must not end the JSON string.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_name_with_a_quote_in_it_is_escaped_rather_than_ending_the_string() {
        assert_eq!(json_string(r#"The "big" hill"#), r#""The \"big\" hill""#);
        assert_eq!(json_string("a\nb"), r#""a\nb""#);
        assert_eq!(json_string(r"back\slash"), r#""back\\slash""#);
    }

    /// The gate with every type on except the ones named.
    fn gate_without(off: &[NotificationType]) -> NotificationGate {
        let mut types = NotificationTypes::default();
        for kind in off {
            types.set(*kind, false);
        }
        NotificationGate::from(types)
    }

    /// Scenario: the switch and the type flags are one JSON row, and every
    /// release that shipped wrote it in its own shape. 0.3.8 had no
    /// `pendingUnregisterAthleteId`; 0.4.0 and 0.4.1 wrote it as null.
    ///
    /// Expected behaviour: each row resolves to a gate with every type on
    /// except those it stored false. An absent, unreadable or switched-off row
    /// posts nothing.
    #[test]
    fn every_released_row_resolves_to_its_gate() {
        let row_0_3_8 = r#"{"enabled":true,"privacyAccepted":true,"pendingUnregister":false,"categories":{"sectionPr":false,"fitnessMilestone":true}}"#;
        let row_0_4_0 = r#"{"enabled":true,"privacyAccepted":true,"pendingUnregister":false,"pendingUnregisterAthleteId":null,"categories":{"sectionPr":true,"fitnessMilestone":false}}"#;
        let row_0_4_1 = r#"{"enabled":true,"privacyAccepted":true,"pendingUnregister":false,"pendingUnregisterAthleteId":null,"categories":{"sectionPr":true,"fitnessMilestone":true}}"#;

        assert_eq!(
            handler_gate(Some(row_0_3_8)),
            Some(gate_without(&[NotificationType::SectionPr]))
        );
        assert_eq!(
            handler_gate(Some(row_0_4_0)),
            Some(gate_without(&[NotificationType::FitnessMilestone]))
        );
        assert_eq!(handler_gate(Some(row_0_4_1)), Some(gate_without(&[])));

        assert_eq!(handler_gate(None), None, "no row posts nothing");
        assert_eq!(handler_gate(Some("not json")), None);
        assert_eq!(handler_gate(Some("[true]")), None);
        assert_eq!(
            handler_gate(Some(
                r#"{"enabled":false,"pendingUnregister":true,"pendingUnregisterAthleteId":"i4242","categories":{"sectionPr":true,"fitnessMilestone":true}}"#
            )),
            None
        );
    }

    /// Scenario: a row a later build wrote, carrying a field and a type this
    /// build has never heard of, or a row whose categories are not an object.
    ///
    /// Expected behaviour: the unknown parts are ignored and every known type
    /// keeps what was stored, or its default where nothing was.
    #[test]
    fn a_field_this_build_does_not_know_is_ignored() {
        assert_eq!(
            handler_gate(Some(
                r#"{"enabled":true,"preset":"quiet","categories":{"sectionPr":false,"someLaterType":false}}"#
            )),
            Some(gate_without(&[NotificationType::SectionPr]))
        );
        assert_eq!(
            handler_gate(Some(r#"{"enabled":true}"#)),
            Some(gate_without(&[]))
        );
        assert_eq!(
            handler_gate(Some(r#"{"enabled":true,"categories":5}"#)),
            Some(gate_without(&[]))
        );
        assert_eq!(
            handler_gate(Some(r#"{"enabled":true,"categories":{"sectionPr":"no"}}"#)),
            Some(gate_without(&[]))
        );
    }

    /// Scenario: an athlete who never turned notifications on uploads a ride
    /// that set a section record. The JS task returns before the ladder on
    /// `!prefs.enabled`, and the native worker has to do the same.
    ///
    /// Expected behaviour: nothing, with the row absent and with it written
    /// off, on a ride the ladder would otherwise have a sentence for. The gate
    /// is read before the transport is asked for, so neither reaches the
    /// network in a process with no credential.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_push_honours_the_switch_before_it_writes_a_sentence() {
        let _guard = serial_global_state();
        let _tmp = global_engine_with_a_section_pr();
        crate::net::sync::clear_test_credentials();

        assert_eq!(
            activity_push_json_at("a1", "i1", test_now()),
            Ok(None),
            "no row"
        );

        write_preferences(r#"{"enabled":false,"categories":{"sectionPr":true}}"#);
        assert_eq!(
            activity_push_json_at("a1", "i1", test_now()),
            Ok(None),
            "switch off"
        );
    }

    /// Scenario: notifications are on and section PRs are off, and the ride's
    /// only story is a section PR. `activity_push_json` reads that flag off the
    /// row through `handler_gate` and hands it here.
    ///
    /// Expected behaviour: nothing. The flag reaches the ladder, which then
    /// has no rung left for this ride.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_sentence_honours_the_section_pr_flag() {
        let _guard = serial_global_state();
        let _tmp = global_engine_with_a_section_pr();

        assert_eq!(
            activity_notification_outcome("a1", "Morning Ride", &test_gate(false, false))
                .expect("the engine")
                .ok(),
            None
        );
    }

    /// Scenario: notifications are on and the row predates the category flags,
    /// so it carries none. `handler_gate` reads that as PRs on, which is
    /// asserted above, and the ladder is handed `true`.
    ///
    /// Expected behaviour: the section PR is announced.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_sentence_announces_a_section_pr_when_the_flag_is_on() {
        let _guard = serial_global_state();
        let _tmp = global_engine_with_a_section_pr();

        let json = activity_notification_outcome("a1", "Morning Ride", &test_gate(true, false))
            .expect("the engine")
            .expect("a notification");

        assert!(json.contains("Section PR on Climb 1"), "{json}");
        assert!(json.contains("\"title\":\"New PR\""), "{json}");
    }

    fn claims_of(activity_id: &str) -> Vec<claims::RecordedClaim> {
        crate::persistence::with_persistent_engine(|engine| {
            claims::claims_of(&engine.db, activity_id).expect("the read")
        })
        .expect("the engine")
    }

    /// Scenario: a ride holds the record on one section, beating the one
    /// earlier outing, and its run posts the section PR sentence after the
    /// route membership settled.
    ///
    /// Expected behaviour: one claim is recorded beside the run, naming the
    /// section, the sport compared and that the route had settled, with this
    /// lap and the rival's whose difference is the delta the body states.
    #[test]
    fn a_section_pr_push_records_the_numbers_behind_its_delta() {
        let _guard = serial_global_state();
        let _tmp = global_engine_with_a_section_pr();
        let install = crate::persistence::engine_install();

        let mut entry = activity_notification_entry("a1", "Morning Ride", &test_gate(true, false))
            .expect("the engine")
            .expect("a sentence");
        entry.claim.settled = Some(true);
        entry.claim.upstream_id = Some("a1".to_string());
        settle(
            install,
            "a1",
            PushRunOutcome::Posted,
            None,
            entry,
            claims::ClaimPath::Webhook,
        );

        let recorded = claims_of("a1");
        assert_eq!(recorded.len(), 1, "one claim for the one run");
        let claim = &recorded[0];
        assert_eq!(claim.rung, "section_pr");
        assert_eq!(claim.path, "webhook");
        assert_eq!(claim.outcome, "posted");
        assert_eq!(claim.sport_type.as_deref(), Some("Ride"));
        assert_eq!(claim.settled, Some(true));
        assert_eq!(claim.upstream_id.as_deref(), Some("a1"));
        assert_eq!(claim.locale.as_deref(), Some("en-AU"));
        assert!(claim.delivered_at.is_some(), "the entry went to the tray");
        let facts: serde_json::Value = serde_json::from_str(&claim.facts).expect("json facts");
        let section = &facts["sections"][0];
        assert_eq!(section["sectionId"], "s0", "{facts}");
        assert_eq!(section["reverse"], false, "{facts}");
        assert_eq!(section["rivalActivityId"], "a0", "{facts}");
        let lap = section["lapTime"].as_f64().expect("this lap");
        let rival = section["rivalTime"].as_f64().expect("the rival lap");
        let delta = (rival - lap).round() as u32;
        assert!(delta > 0, "{facts}");
        assert!(
            claim.body.contains(&format!("({delta} s faster)")),
            "the body states rival minus this: {} against {facts}",
            claim.body
        );
    }

    /// Scenario: a ride's run reaches the ladder before the regroup that puts
    /// it in its route has committed, and the ladder finds nothing, so the
    /// plain entry is posted.
    ///
    /// Expected behaviour: the claim says the route had not settled, so a miss
    /// from timing is told apart from a ride with nothing in it.
    #[test]
    fn a_push_read_before_its_route_settled_records_it_unsettled() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_notification_templates("en-AU", &bundle())
                .expect("the write");
        })
        .expect("the engine");
        let install = crate::persistence::engine_install();

        let quiet = activity_notification_entry("q1", "Loop", &test_gate(true, false))
            .expect("the engine")
            .expect_err("nothing worth a sentence");
        assert_eq!(quiet.outcome, PushRunOutcome::NothingWorthPosting);
        let mut entry = entry_for_run(Err(Quiet {
            activity_name: Some("Loop".to_string()),
            ..quiet
        }));
        entry.claim.settled = Some(false);
        settle(
            install,
            "q1",
            PushRunOutcome::NothingWorthPosting,
            None,
            entry,
            claims::ClaimPath::Webhook,
        );

        let recorded = claims_of("q1");
        assert_eq!(recorded.len(), 1);
        assert_eq!(recorded[0].settled, Some(false));
        assert_eq!(recorded[0].rung, "none");
        assert_eq!(recorded[0].outcome, "nothing-worth-posting");
        assert_eq!(recorded[0].body, "Loop");
    }

    /// The process-wide engine holding one strength session whose FIT file has
    /// no verdict yet, with the string bundle pushed.
    fn global_engine_with_a_strength_session() -> tempfile::TempDir {
        let tmp = crate::test_globals::init_global_engine("push_strength.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_notification_templates("en-AU", &bundle())
                .expect("the write");
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                         elapsed_time, elevation_gain, sport_type)
                     VALUES ('lift', 'Push day', 1700000000, 0, 0, 0, 0, 'WeightTraining')",
                    [],
                )
                .expect("the metrics");
        })
        .expect("the engine");
        tmp
    }

    fn bench_press_set() -> crate::fit::FitExerciseSet {
        crate::fit::FitExerciseSet {
            set_order: 0,
            exercise_category: 0,
            exercise_name: None,
            set_type: 0,
            repetitions: Some(8),
            weight_kg: Some(60.0),
            duration_secs: None,
            start_time: None,
            corrected_from: None,
        }
    }

    fn fit_processed(activity_id: &str) -> bool {
        crate::persistence::with_persistent_engine(|engine| {
            engine.is_fit_processed(activity_id).expect("the read")
        })
        .expect("the engine")
    }

    /// Scenario: a strength session whose sets are stored, chest and triceps.
    ///
    /// Expected behaviour: the sentence names both, and the file is not
    /// downloaded again.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_strength_session_with_stored_sets_is_announced_by_its_muscles() {
        let _guard = serial_global_state();
        let _tmp = global_engine_with_a_strength_session();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .store_exercise_sets("lift", &[bench_press_set()])
                .expect("the sets");
            engine
                .mark_fit_outcome("lift", crate::persistence::FitOutcome::Parsed)
                .expect("the verdict");
        })
        .expect("the engine");

        let settled = crate::runtime::block_on(settle_strength_sets(
            crate::persistence::engine_install(),
            "lift",
            async { panic!("a settled file is not downloaded again") },
        ));
        let json = activity_notification_outcome("lift", "Push day", &test_gate(true, true))
            .expect("the engine")
            .expect("a notification");

        assert_eq!(settled, Ok(()));
        assert!(json.contains("Worked Chest, Triceps"), "{json}");
    }

    /// Scenario: the download of a strength session's file fails on the network.
    ///
    /// Expected behaviour: the failure is reported with its reason, the session
    /// stays owed for the next fetch, and the ladder has nothing to say.
    #[test]
    fn a_failed_sets_download_is_reported_and_leaves_the_session_owed() {
        use crate::net::transport::NetError;
        let _guard = serial_global_state();
        let _tmp = global_engine_with_a_strength_session();

        let settled = crate::runtime::block_on(settle_strength_sets(
            crate::persistence::engine_install(),
            "lift",
            async {
                Err(NetError::Http {
                    status: 503,
                    body: String::new(),
                })
            },
        ));

        let why = settled.expect_err("a failed download is an error");
        assert!(why.starts_with("the exercise sets of lift"), "{why}");
        assert!(!fit_processed("lift"));
        assert_eq!(
            activity_notification_outcome("lift", "Push day", &test_gate(true, true))
                .expect("the engine")
                .ok(),
            None
        );
    }

    /// Scenario: upstream holds no file for the session.
    ///
    /// Expected behaviour: that is a settled verdict, not a failure, and the
    /// run falls back to the plain entry.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_session_upstream_holds_no_file_for_is_settled_without_an_error() {
        use crate::net::transport::NetError;
        let _guard = serial_global_state();
        let _tmp = global_engine_with_a_strength_session();

        let settled = crate::runtime::block_on(settle_strength_sets(
            crate::persistence::engine_install(),
            "lift",
            async {
                Err(NetError::Http {
                    status: 404,
                    body: String::new(),
                })
            },
        ));

        assert_eq!(settled, Ok(()));
        assert!(fit_processed("lift"));
    }

    /// Scenario: the tray holds only the placeholder and the phone is in
    /// hand. Which of the outcomes ended the run used to be a `log::info!`,
    /// which every device build drops at `Warn`.
    ///
    /// Expected behaviour: the run is in `push_runs` with the reason, where
    /// the Developer Dashboard reads it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_push_records_why_it_posted_nothing() {
        let _guard = serial_global_state();
        let _tmp = global_engine_with_a_section_pr();
        crate::net::sync::clear_test_credentials();
        write_preferences(r#"{"enabled":false,"categories":{"sectionPr":true}}"#);

        assert_eq!(activity_push_json_at("a1", "i1", test_now()), Ok(None));

        let recorded = runs::recent();
        assert_eq!(recorded.len(), 1);
        assert_eq!(recorded[0].activity_id, "a1");
        assert_eq!(recorded[0].outcome, "notifications-off");
    }

    /// Scenario: the gate is open and a step fails, which on a cold start is
    /// as ordinary as the phone being on a dead connection.
    ///
    /// Expected behaviour: the run carries the sentence the caller logs, so
    /// the failure is told apart from the three silent outcomes rather than
    /// reading as "nothing worth posting".
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_push_records_the_sentence_rather_than_a_silent_outcome() {
        let _guard = serial_global_state();
        let _tmp = global_engine_with_a_section_pr();
        crate::net::sync::clear_test_credentials();
        write_preferences(r#"{"enabled":true}"#);

        assert!(
            activity_push_json_at("a1", "i1", test_now())
                .expect("a fallback, not an error")
                .is_some()
        );

        let recorded = runs::recent();
        assert_eq!(recorded.len(), 1);
        assert_eq!(recorded[0].outcome, "failed");
        assert!(
            recorded[0].detail.is_some(),
            "the reason, not just the word"
        );
    }

    /// Scenario: the engine is not open, which is a worker that skipped
    /// `prepare` or one whose `prepare` was refused.
    ///
    /// Expected behaviour: an error the worker logs, not a silent `None` that
    /// reads as "nothing worth posting".
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_push_with_no_engine_is_told_so() {
        let _guard = serial_global_state();
        crate::persistence::clear_persistent_engine();

        assert!(activity_push_json_at("a1", "i1", test_now()).is_err());
    }

    /// Scenario: a worker with an unreadable credential asks the stored switch
    /// before it posts a fallback.
    ///
    /// Expected behaviour: off and an unwritten row read as off, on reads as on, and a closed engine reads as unknown so the fallback stays.
    #[test]
    fn the_stored_switch_reads_off_on_or_unknown() {
        let _guard = serial_global_state();
        crate::persistence::clear_persistent_engine();
        assert_eq!(notifications_switch_off(), None);

        let _tmp = crate::test_globals::init_global_engine("push_switch.db");
        assert_eq!(
            notifications_switch_off(),
            Some(true),
            "no row is the default, off"
        );
        write_preferences(r#"{"enabled":false}"#);
        assert_eq!(notifications_switch_off(), Some(true));
        write_preferences(r#"{"enabled":true}"#);
        assert_eq!(notifications_switch_off(), Some(false));
        crate::persistence::clear_persistent_engine();
    }

    /// What JavaScript's `persist` writes, as `setSetting` hands it to the
    /// engine.
    fn write_preferences(json: &str) {
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting(
                    crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
                    json,
                )
                .expect("the write");
        })
        .expect("the engine");
    }

    /// The process-wide engine holding one ride over one section it holds the
    /// record on, with the string bundle pushed, so the only thing between the
    /// handler and a sentence is the gate.
    ///
    /// The same rows as the parity fixture in `notifications::tests`, seeded
    /// through the global engine because the entry under test reads through
    /// the pool that `persistent_engine_init` binds.
    fn global_engine_with_a_section_pr() -> tempfile::TempDir {
        use tracematch::GpsPoint;
        let tmp = crate::test_globals::init_global_engine("push_gate.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_notification_templates("en-AU", &bundle())
                .expect("the write");
            let coords: Vec<GpsPoint> = (0..8)
                .map(|i| GpsPoint {
                    latitude: 46.2 + f64::from(i) * 0.001,
                    longitude: 7.3,
                    elevation: None,
                })
                .collect();
            engine
                .add_activity("a1".to_string(), coords.clone(), "Ride".to_string())
                .expect("add activity");
            engine
                .add_activity("a0".to_string(), coords.clone(), "Ride".to_string())
                .expect("add earlier activity");
            let polyline = serde_json::to_string(
                &coords
                    .iter()
                    .map(|p| [p.latitude, p.longitude])
                    .collect::<Vec<[f64; 2]>>(),
            )
            .expect("polyline");
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES ('s0', 'auto', 'Climb 1', 'Ride', ?, 400.0, 0, 1,
                        '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
                    rusqlite::params![polyline],
                )
                .expect("the section");
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters)
                     VALUES ('s0', 'a1', 'same', 0, 8, 400.0)",
                    [],
                )
                .expect("the lap");
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters, lap_time, lap_pace)
                     VALUES ('s0', 'a0', 'same', 0, 8, 400.0, 8.0, 50.0)",
                    [],
                )
                .expect("the earlier lap");
            let current = crate::ActivityMetrics {
                activity_id: "a1".to_string(),
                name: "Morning Ride".to_string(),
                date: 1_700_000_000,
                distance: 400.0,
                moving_time: 8,
                elapsed_time: 8,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".to_string(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            };
            let mut earlier = current.clone();
            earlier.activity_id = "a0".to_string();
            earlier.name = "Earlier Ride".to_string();
            earlier.date -= 86_400;
            engine
                .set_activity_metrics(vec![current, earlier])
                .expect("the metrics");
            engine.set_time_streams_flat(&["a1".to_string()], &(0..8).collect::<Vec<u32>>(), &[0]);
            engine.backfill_section_performance_cache();
        })
        .expect("the engine");
        tmp
    }

    /// The fifteen keys the push site resolves, as it stores them.
    pub(super) fn bundle() -> Vec<(String, String)> {
        [
            ("notifications.activityPr.title", "New PR"),
            ("notifications.activityFaster.title", "Faster Than Usual"),
            ("notifications.activityRecorded.title", "Activity Recorded"),
            ("notifications.activityBody.aSection", "a section"),
            ("notifications.activityBody.routePr", "Route PR on {{name}}"),
            (
                "notifications.activityBody.routePrDelta",
                "Route PR on {{name}} ({{delta}} faster)",
            ),
            ("notifications.activityBody.routePrUnnamed", "Route PR"),
            (
                "notifications.activityBody.routePrUnnamedDelta",
                "Route PR ({{delta}} faster)",
            ),
            (
                "notifications.activityBody.sectionPr",
                "Section PR on {{name}}",
            ),
            (
                "notifications.activityBody.sectionPrDelta",
                "Section PR on {{name}} ({{delta}} faster)",
            ),
            (
                "notifications.activityBody.sectionPrCount",
                "PR on {{count}} sections",
            ),
            (
                "notifications.activityBody.sectionPrMany",
                "Section PR on {{name}} and {{count}} more",
            ),
            (
                "notifications.activityBody.sectionPrManyOne",
                "Section PR on {{name}} and one more",
            ),
            (
                "notifications.activityBody.fasterOnRoute",
                "Faster than usual on route {{name}}",
            ),
            (
                "notifications.activityBody.fasterOnRouteDelta",
                "Faster than usual on route {{name}} ({{delta}} faster)",
            ),
            (
                "insights.ftpIncrease",
                "Cycling eFTP: {{current}}W (+{{change}}W)",
            ),
            (
                "insights.paceImproved",
                "Critical speed: {{current}} ({{delta}} faster)",
            ),
            (
                "insights.swimPaceImproved",
                "Swim CSS: {{current}} ({{delta}} faster)",
            ),
            (
                "notifications.activityBody.strengthMuscles",
                "Worked {{muscles}}",
            ),
            (
                "notifications.activityBody.sectionSummary",
                "{{faster}} of {{total}} sections faster",
            ),
            (
                "notifications.activityBody.sectionSummarySlower",
                "{{faster}} of {{total}} sections faster, {{slower}} slower",
            ),
            (
                "notifications.activityBody.slowerOnRoute",
                "{{delta}} slower than usual on route {{name}}",
            ),
            (
                "notifications.activityBody.slowerOnSection",
                "{{name}} section: {{delta}} slower than usual",
            ),
            (
                "notifications.activityBody.newSection",
                "New section found: {{name}}",
            ),
            (
                "notifications.activityBody.newSectionUnnamed",
                "New section found",
            ),
            ("strength.muscles.chest", "Chest"),
            ("strength.muscles.triceps", "Triceps"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
    }

    /// Scenario: the push lands while the app is in the foreground. The engine
    /// and the credential are JavaScript's, and both are fresher than what the
    /// handler carries.
    ///
    /// Expected behaviour: neither is replaced. Re-opening the file would swap
    /// the connection out from under the screens reading through it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_warm_process_keeps_the_engine_and_the_credential_it_has() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        let before =
            crate::persistence::with_persistent_engine(|engine| engine.get_activity_ids().len())
                .expect("the engine JavaScript opened");
        let other = tempfile::TempDir::new().expect("tempdir");
        let unused = other.path().join("routes.db");

        prepare_native_session(&unused.to_string_lossy(), "api_key", "b-secret", "i2")
            .expect("the session");

        assert!(!unused.exists(), "the handler's path is not opened");
        let after =
            crate::persistence::with_persistent_engine(|engine| engine.get_activity_ids().len())
                .expect("the same engine");
        assert_eq!(after, before);
    }

    /// The detail body a push fetches, as intervals.icu sends it, trimmed to
    /// the fields the row and the sentence take.
    fn detail_body(id: &str, name: &str, start: Option<&str>) -> String {
        let start = start
            .map(|s| format!(r#","start_date_local":"{s}""#))
            .unwrap_or_default();
        format!(
            r#"{{"id":"{id}","name":"{name}","type":"Run","moving_time":1800,"distance":5000.5{start}}}"#
        )
    }

    /// Scenario: the worker fetched the detail body for an activity the
    /// library has never seen.
    ///
    /// Expected behaviour: the metrics row exists and is dated, so the ladder
    /// can call a lap a record, and the body is readable under the push's id.
    #[test]
    fn recording_the_detail_writes_the_dated_metrics_row_and_the_body() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        let body = detail_body("i9", "Evening Run", Some("2026-09-17T18:30:00"));

        let detail = crate::persistence::with_persistent_engine(|engine| {
            record_activity_detail(engine, "i9", &body)
        })
        .expect("the engine")
        .expect("the record");

        assert_eq!(
            detail,
            ActivityDetail {
                name: "Evening Run".to_string(),
                sport_type: "Run".to_string(),
                moved: false,
            }
        );
        let (name, date, moving, sport): (String, i64, u32, String) =
            crate::persistence::with_persistent_engine(|engine| {
                engine
                    .db
                    .query_row(
                        "SELECT name, date, moving_time, sport_type FROM activity_metrics
                         WHERE activity_id = 'i9'",
                        [],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                    )
                    .expect("the row")
            })
            .expect("the engine");
        assert_eq!(name, "Evening Run");
        assert_eq!(date, 1_789_669_800);
        assert_eq!(moving, 1800);
        assert_eq!(sport, "Run");
        let stored =
            crate::persistence::with_persistent_engine(|engine| engine.get_activity_body("i9"))
                .expect("the engine");
        assert_eq!(stored.as_deref(), Some(body.as_str()));
    }

    /// Scenario: the body carries no start date, so there is nothing to date
    /// the lap with. A row dated zero would put the ride before every other
    /// and make every lap on it a record.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_body_with_no_start_date_records_nothing() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        let body = detail_body("i9", "Evening Run", None);

        let outcome = crate::persistence::with_persistent_engine(|engine| {
            record_activity_detail(engine, "i9", &body)
        })
        .expect("the engine");

        assert!(outcome.is_err());
        let rows: i64 = crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .query_row(
                    "SELECT count(*) FROM activity_metrics WHERE activity_id = 'i9'",
                    [],
                    |r| r.get(0),
                )
                .expect("the count")
        })
        .expect("the engine");
        assert_eq!(rows, 0);
    }

    /// Scenario: the athlete turned notifications off in Settings, and a push
    /// lands for a ride. Nothing has set a credential in this process.
    ///
    /// Expected behaviour: nothing is posted and nothing is fetched. The gate
    /// is read before the transport is asked for, so the missing credential is
    /// never reached.
    #[test]
    fn a_push_with_notifications_off_posts_nothing_and_fetches_nothing() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        crate::net::sync::clear_test_credentials();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting("veloq-notification-preferences", r#"{"enabled":false}"#)
                .expect("the write");
        })
        .expect("the engine");

        assert_eq!(activity_push_json_at("i9", "i1", test_now()), Ok(None));
    }

    /// Scenario: the same push with notifications on, in a process where no
    /// credential was set and the worker's read of the store found none.
    ///
    /// Expected behaviour: a plain entry all the same. Since the server stopped
    /// sending the placeholder to Android, this handler is the only thing that
    /// posts, and a failed step would otherwise leave a ride that reached the
    /// phone with no entry at all. The reason is in the recorded run.
    #[test]
    fn a_push_that_fails_past_the_gate_still_posts_a_plain_entry() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        crate::net::sync::clear_test_credentials();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting("veloq-notification-preferences", r#"{"enabled":true}"#)
                .expect("the write");
        })
        .expect("the engine");

        let json = activity_push_json_at("i9", "i1", test_now())
            .expect("not an error the worker drops")
            .expect("an entry");

        assert!(json.contains(FALLBACK_TITLE), "{json}");
        assert_eq!(
            runs::recent()[0].detail.as_deref(),
            Some("no credentials set"),
            "the reason is recorded rather than shown"
        );
    }

    /// Scenario: a push for an analysed ride reaches the handler with its
    /// event, and the run ends in the plain entry.
    ///
    /// Expected behaviour: the claim row for that ride names the event, and a
    /// push that carried none leaves it empty.
    #[test]
    fn a_push_writes_its_event_type_onto_the_claim() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        crate::net::sync::clear_test_credentials();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting("veloq-notification-preferences", r#"{"enabled":true}"#)
                .expect("the write");
        })
        .expect("the engine");

        activity_push_json_for("i9", "i1", Some("ACTIVITY_ANALYZED"), test_now())
            .expect("not an error the worker drops")
            .expect("an entry");
        activity_push_json_at("i8", "i1", test_now())
            .expect("not an error the worker drops")
            .expect("an entry");

        let with = claims_of(&library_key_of("i9"));
        assert_eq!(with.len(), 1);
        assert_eq!(with[0].event_type.as_deref(), Some("ACTIVITY_ANALYZED"));
        let without = claims_of(&library_key_of("i8"));
        assert_eq!(without[0].event_type, None);
    }

    /// Scenario: the uploaded and the analysed event for one ride each reach
    /// the handler, a minute apart, and both runs end in the plain entry.
    ///
    /// Expected behaviour: the second answer still carries the entry, which the
    /// iOS extension posts whatever it is told, and marks it a repeat, which
    /// the Android worker does not post again. The second run is recorded as
    /// unchanged with its reason, and another ride is not held back by it.
    #[test]
    fn a_second_push_for_one_ride_answers_with_a_repeat() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        crate::net::sync::clear_test_credentials();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting("veloq-notification-preferences", r#"{"enabled":true}"#)
                .expect("the write");
        })
        .expect("the engine");

        let first = activity_push_json_at("i9", "i1", test_now())
            .expect("an answer")
            .expect("an entry");
        let entry = serde_json::from_str::<serde_json::Value>(&first).expect("json");
        runs::confirm_push_posted(
            crate::persistence::engine_install(),
            "i9",
            entry["title"].as_str().expect("a title"),
            entry["body"].as_str().expect("a body"),
        );
        let second = activity_push_json_at("i9", "i1", test_now())
            .expect("an answer")
            .expect("an entry");
        let other = activity_push_json_at("i8", "i1", test_now())
            .expect("an answer")
            .expect("an entry");

        let read = |json: &str| serde_json::from_str::<serde_json::Value>(json).expect("json");
        assert_eq!(read(&first).get("repeat"), None, "{first}");
        assert_eq!(read(&second)["repeat"], true, "{second}");
        assert_eq!(read(&second)["title"], read(&first)["title"]);
        assert_eq!(read(&other).get("repeat"), None, "{other}");
        let recorded = runs::recent();
        assert_eq!(recorded[1].activity_id, "i9");
        assert_eq!(recorded[1].outcome, "unchanged");
        assert_eq!(recorded[1].detail.as_deref(), Some("no credentials set"));
        assert_eq!(recorded[2].outcome, "failed");
    }

    #[test]
    fn a_push_for_another_athlete_fetches_and_stores_nothing() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        crate::net::sync::clear_test_credentials();
        crate::net::sync::set_credentials_from_native("api_key", "secret", "i2")
            .expect("credential");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting("veloq-notification-preferences", r#"{"enabled":true}"#)
                .expect("preferences");
        })
        .expect("engine");

        assert_eq!(activity_push_json_at("i9", "i1", test_now()), Ok(None));
        assert_eq!(runs::recent()[0].outcome, "athlete-mismatch");
        let stored =
            crate::persistence::with_persistent_engine(|engine| engine.get_activity_body("i9"))
                .expect("engine");
        assert_eq!(stored, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_settings_read_error_posts_a_plain_entry_and_records_failure() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        crate::persistence::with_persistent_engine(|engine| {
            engine.db.execute("DROP TABLE settings", []).expect("drop");
        })
        .expect("engine");

        let json = activity_push_json_at("i9", "i1", test_now())
            .expect("fallback")
            .expect("entry");
        assert!(json.contains(FALLBACK_TITLE), "{json}");
        assert_eq!(runs::recent()[0].outcome, "failed");
    }

    /// Scenario: the ladder found nothing on an ordinary ride. The string
    /// bundle is stored, so the entry can be the athlete's own language.
    ///
    /// Expected behaviour: the stored "Activity Recorded" title and the ride's
    /// name, not the English constant.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_fallback_entry_uses_the_stored_title_when_there_is_one() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_notification_templates("en-AU", &bundle())
                .expect("the write");
        })
        .expect("the engine");

        let json = fallback_notification_json(Some("Morning Ride"));

        assert!(json.contains("\"title\":\"Activity Recorded\""), "{json}");
        assert!(json.contains("Morning Ride"), "{json}");
    }

    /// Scenario: a push lands before the first full launch of a fresh install,
    /// so nothing has pushed a string bundle and there is nothing to translate
    /// with.
    ///
    /// Expected behaviour: the entry is still posted, under the English
    /// constant, and it still names the ride.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_fallback_entry_with_no_string_bundle_still_names_the_ride() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();

        let json = fallback_notification_json(Some("Morning Ride"));

        assert!(json.contains(FALLBACK_TITLE), "{json}");
        assert!(json.contains("\"body\":\"Morning Ride\""), "{json}");
    }

    /// Scenario: the run failed before it read the detail body, so not even
    /// the ride's name is known.
    ///
    /// Expected behaviour: a title and an empty body. The tap target is the
    /// activity id, which the poster carries either way, so the athlete can
    /// still open the ride from the tray.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_fallback_entry_with_no_name_is_still_postable() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();

        let json = fallback_notification_json(None);

        assert_eq!(
            json,
            format!("{{\"title\":\"{FALLBACK_TITLE}\",\"body\":\"\",\"type\":\"recorded\"}}")
        );
    }

    /// The athlete's own choice is the one outcome that stays silent. A
    /// fallback here would post the entry they turned off.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn notifications_off_is_the_one_outcome_that_posts_nothing() {
        let _guard = serial_global_state();
        let _tmp = global_engine_with_a_section_pr();
        crate::net::sync::clear_test_credentials();
        write_preferences(r#"{"enabled":false,"categories":{"sectionPr":true}}"#);

        assert_eq!(activity_push_json_at("a1", "i1", test_now()), Ok(None));
    }

    fn stamp_library_owner(athlete_id: &str) {
        crate::persistence::with_persistent_engine(|engine| {
            engine.sign_in_for_test(athlete_id).expect("the stamp");
        })
        .expect("the engine");
    }

    fn metrics_rows(activity_id: &str) -> i64 {
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .query_row(
                    "SELECT count(*) FROM activity_metrics WHERE activity_id = ?",
                    [activity_id],
                    |r| r.get(0),
                )
                .expect("the count")
        })
        .expect("the engine")
    }

    /// Scenario: the library names the incoming athlete and the install is the
    /// one the push started in.
    ///
    /// Expected behaviour: the detail is stored.
    #[test]
    fn a_library_naming_the_incoming_athlete_stores_the_push() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        stamp_library_owner("i1");
        crate::net::sync::clear_test_credentials();
        crate::net::sync::set_credentials_from_native("api_key", "secret", "i1")
            .expect("credential");
        let body = detail_body("i9", "Evening Run", Some("2026-09-17T18:30:00"));

        let stored = store_pushed_detail(
            crate::persistence::engine_install(),
            "i1",
            "i9",
            &body,
            PUSH_READIES_ACTIVITY,
        )
        .expect("no error")
        .expect("stored");

        assert_eq!(stored.detail.name, "Evening Run");
        assert_eq!(metrics_rows("i9"), 1);
    }

    /// Scenario: the library's intervals.icu source was removed after the
    /// launch stamp named it, and a push arrives for that account.
    ///
    /// Expected behaviour: nothing is stored, and connecting the same account
    /// again stores the push.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_without_the_intervals_source_refuses_the_push() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        stamp_library_owner("i1");
        crate::persistence::with_persistent_engine(|engine| {
            crate::persistence::library::sources::remove(
                &engine.db,
                crate::persistence::library::sources::FfiSourceKind::Intervals,
                2,
            )
            .expect("removed");
        })
        .expect("the engine");
        crate::net::sync::clear_test_credentials();
        crate::net::sync::set_credentials_from_native("api_key", "secret", "i1")
            .expect("credential");
        let body = detail_body("i9", "Evening Run", Some("2026-09-17T18:30:00"));
        let push = || {
            store_pushed_detail(
                crate::persistence::engine_install(),
                "i1",
                "i9",
                &body,
                PUSH_READIES_ACTIVITY,
            )
            .expect("no error")
        };

        assert!(push().is_none());
        assert_eq!(metrics_rows("i9"), 0);

        stamp_library_owner("i1");
        assert!(push().is_some());
        assert_eq!(metrics_rows("i9"), 1);
    }

    /// Scenario: the athlete signed out while the detail request was in flight.
    /// The library still names them, since a plain sign-out keeps it.
    ///
    /// Expected behaviour: nothing is stored on a credential that was cleared.
    #[test]
    fn a_sign_out_during_the_fetch_refuses_the_push() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        stamp_library_owner("i1");
        crate::net::sync::clear_test_credentials();
        let body = detail_body("i9", "Evening Run", Some("2026-09-17T18:30:00"));

        let stored = store_pushed_detail(
            crate::persistence::engine_install(),
            "i1",
            "i9",
            &body,
            PUSH_READIES_ACTIVITY,
        )
        .expect("no error");

        assert!(stored.is_none());
        assert_eq!(metrics_rows("i9"), 0);
    }

    /// Scenario: a wipe emptied the library, so it names no athlete, while the
    /// session a push read at entry still names the old one.
    ///
    /// Expected behaviour: nothing is stored.
    #[test]
    fn a_library_naming_nobody_refuses_the_push() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        let body = detail_body("i9", "Evening Run", Some("2026-09-17T18:30:00"));

        let stored = store_pushed_detail(
            crate::persistence::engine_install(),
            "i1",
            "i9",
            &body,
            PUSH_READIES_ACTIVITY,
        )
        .expect("no error");

        assert!(stored.is_none());
        assert_eq!(metrics_rows("i9"), 0);
    }

    /// Scenario: the library names a different athlete from the push's.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_naming_another_athlete_refuses_the_push() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        stamp_library_owner("i2");
        let body = detail_body("i9", "Evening Run", Some("2026-09-17T18:30:00"));

        let stored = store_pushed_detail(
            crate::persistence::engine_install(),
            "i1",
            "i9",
            &body,
            PUSH_READIES_ACTIVITY,
        )
        .expect("no error");

        assert!(stored.is_none());
        assert_eq!(metrics_rows("i9"), 0);
    }

    /// Scenario: the install moved between the push's start and its write, the
    /// way a wipe moves it while the body is being fetched.
    ///
    /// Expected behaviour: the stamp the push took at entry is refused, and the
    /// run leaves no activity row and no `push_runs` row in the new library.
    #[test]
    fn a_push_started_before_a_wipe_writes_nothing_after_it() {
        let _guard = serial_global_state();
        let _tmp = crate::test_globals::seeded_global_engine();
        stamp_library_owner("i1");
        let started_in = crate::persistence::engine_install();
        crate::persistence::invalidate_engine_install();
        stamp_library_owner("i1");
        let body = detail_body("i9", "Evening Run", Some("2026-09-17T18:30:00"));

        let stored = store_pushed_detail(started_in, "i1", "i9", &body, PUSH_READIES_ACTIVITY)
            .expect("no error");
        runs::record_for(started_in, "i9", PushRunOutcome::Posted, None);

        assert!(stored.is_none());
        assert_eq!(metrics_rows("i9"), 0);
        assert!(runs::recent().is_empty());
    }

    /// Scenario: a push arrives for a ride after the athlete regenerated their
    /// key, so the detail fetch answers 401.
    ///
    /// Expected behaviour: a profile that confirms the refusal parks the
    /// service, and one that does not leaves the session standing.
    #[test]
    fn a_401_on_the_push_detail_parks_only_when_the_profile_confirms_it() {
        use crate::net::sync::{SYNC_SERVICE, SyncState};
        use httpmock::prelude::*;

        let _guard = serial_global_state();
        for (status, expected) in [(401, SyncState::AuthExpired), (200, SyncState::Idle)] {
            let server = MockServer::start();
            let _base = crate::net::sync::test_base_url(server.base_url());
            crate::net::sync::set_credentials_from_native("api_key", "key", "1")
                .expect("credential");
            server.mock(|when, then| {
                when.method(GET).path("/activity/a1");
                then.status(401);
            });
            server.mock(|when, then| {
                when.method(GET).path("/athlete/1");
                then.status(status)
                    .json_body(serde_json::json!({"id": "1"}));
            });

            let outcome = activity_push_run(
                crate::persistence::engine_install(),
                "a1",
                "1",
                &test_gate(false, false),
                test_now(),
            );

            assert!(outcome.is_err(), "a refused detail posts nothing");
            assert_eq!(SYNC_SERVICE.snapshot().state, expected, "profile {status}");
            crate::net::sync::clear_test_credentials();
        }
    }
}
