//! Swapping Garmin's file into each new Garmin ride on intervals.icu, when the
//! athlete has switched that on.
//!
//! The switch is a settings row whose value is the moment it was turned on, so
//! "never a ride imported before the switch" needs no second row. A pass runs
//! after a sync, looks at the rides intervals.icu imported from Garmin in the
//! last 48 hours, and hands each one not yet handled to the per-ride swap in
//! [`super::garmin_swap`], which keeps the earlier file and reads the new one
//! back. The first refusal or mismatch turns the switch off and keeps its
//! outcome as a token. Nothing here looks at history older than the window.

use chrono::{DateTime, Duration, Utc};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};

static ACTIVE: AtomicBool = AtomicBool::new(false);

use crate::net::garmin_swap::{FfiSwapOutcome, FfiSwapResult, SwapLink};

/// The moment the athlete turned the switch on, or `"false"` when it is off.
pub(crate) const SWITCH: &str = "veloq-garmin-auto-swap";
/// The outcome token that turned the switch off, shown beside it until it is
/// turned on. The tokens are those [`stop_token`] gives.
pub(crate) const STOPPED: &str = "veloq-garmin-auto-swap-stopped";
/// The imports in the window already swapped or found not to need it, one id
/// per line.
pub(crate) const HANDLED: &str = "veloq-garmin-auto-swap-handled";

/// The settings rows the pass keeps, which stay on this device.
pub(crate) const SETTING_KEYS: [&str; 3] = [SWITCH, STOPPED, HANDLED];

/// Hours after intervals.icu's import a ride is still swapped.
const WINDOW_HOURS: i64 = 48;

/// An activity intervals.icu imported from Garmin.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Imported {
    pub id: String,
    /// When intervals.icu created it, or its start when it wrote no `created`.
    pub when: String,
}

/// What a pass reads and writes on the device.
pub(crate) trait AutoStore {
    fn setting(&self, key: &str) -> Option<String>;
    fn set_setting(&self, key: &str, value: &str);
    /// Garmin imports whose time falls from `earliest` to `now`, newest first.
    fn recent_imports(&self, earliest: DateTime<Utc>, now: DateTime<Utc>) -> Vec<Imported>;
}

/// The moment a switch value says it was turned on, `None` when it is off.
pub(crate) fn switched_on_since(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value.trim())
        .ok()
        .map(|t| t.with_timezone(&Utc))
}

/// Whether the athlete chose the Garmin update in the experimental row, which
/// is what lets a Garmin write to intervals.icu run.
///
/// A row written under a master switch holds `enabled` beside the choices, and
/// a choice made while that master was off never showed anything, so the row
/// counts only when `enabled` is `true` or absent. The front end folds the same
/// row in `experimentalFromStored`, and the contract test runs both readers on
/// one set of rows.
pub(crate) fn garmin_writes_chosen(setting: Option<&str>) -> bool {
    let Some(row) = setting.and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
    else {
        return false;
    };
    if row
        .get("enabled")
        .is_some_and(|master| !matches!(master, serde_json::Value::Bool(true)))
    {
        return false;
    }
    row.get("features")
        .and_then(|features| features.get("garminUpdate"))
        == Some(&serde_json::Value::Bool(true))
}

/// intervals.icu writes `created` with an offset, or without one in UTC.
fn created_at(text: &str) -> Option<DateTime<Utc>> {
    if let Ok(t) = DateTime::parse_from_rfc3339(text) {
        return Some(t.with_timezone(&Utc));
    }
    chrono::NaiveDateTime::parse_from_str(text, "%Y-%m-%dT%H:%M:%S%.f")
        .ok()
        .map(|t| t.and_utc())
}

/// The token kept for an outcome that means intervals.icu or the file cannot
/// take the swap, so the switch goes off, or `None` for an outcome that does
/// not stop it. The front end words these tokens, so they are not the engine's
/// wording and do not change with it.
fn stop_token(outcome: FfiSwapOutcome) -> Option<&'static str> {
    match outcome {
        FfiSwapOutcome::Mismatch => Some("mismatch"),
        FfiSwapOutcome::Refused => Some("refused"),
        FfiSwapOutcome::PermissionBlocked => Some("permissionblocked"),
        FfiSwapOutcome::AuthExpired => Some("authexpired"),
        _ => None,
    }
}

/// Whether a ride needs no further try: it was swapped, holds nothing more, or
/// is not an exact import. A call that could not be made is tried again.
fn settled(outcome: FfiSwapOutcome) -> bool {
    matches!(
        outcome,
        FfiSwapOutcome::Replaced | FfiSwapOutcome::Unchanged | FfiSwapOutcome::NotEligible
    )
}

/// One pass: swap each import in the window that was created after the switch
/// and not yet handled, through `swap`.
pub(crate) fn run(
    store: &dyn AutoStore,
    now: DateTime<Utc>,
    mut swap: impl FnMut(&str) -> FfiSwapResult,
) {
    if !garmin_writes_chosen(
        store
            .setting(crate::persistence::settings::settings_keys::EXPERIMENTAL)
            .as_deref(),
    ) {
        return;
    }
    let Some(since) = store.setting(SWITCH).as_deref().and_then(switched_on_since) else {
        return;
    };
    let earliest = since.max(now - Duration::hours(WINDOW_HOURS));
    let in_window: Vec<String> = store
        .recent_imports(earliest, now)
        .into_iter()
        .filter(|i| created_at(&i.when).is_some_and(|t| t >= earliest && t <= now))
        .map(|i| i.id)
        .collect();
    let mut handled: HashSet<String> = store
        .setting(HANDLED)
        .unwrap_or_default()
        .lines()
        .filter(|id| in_window.iter().any(|w| w == id))
        .map(str::to_string)
        .collect();
    for id in &in_window {
        if handled.contains(id) {
            continue;
        }
        let result = swap(id);
        if let Some(token) = stop_token(result.outcome) {
            store.set_setting(STOPPED, token);
            store.set_setting(SWITCH, "false");
            break;
        }
        if settled(result.outcome) {
            handled.insert(id.clone());
        }
    }
    let kept: Vec<&str> = in_window
        .iter()
        .map(String::as_str)
        .filter(|id| handled.contains(*id))
        .collect();
    store.set_setting(HANDLED, &kept.join("\n"));
}

/// The library open at one install.
pub(crate) struct InstallStore(pub(crate) u64);

impl AutoStore for InstallStore {
    fn setting(&self, key: &str) -> Option<String> {
        crate::objects::error::with_reader(|conn| {
            crate::persistence::settings::setting_from(conn, key)
                .ok()
                .flatten()
        })
        .ok()
        .flatten()
    }

    fn set_setting(&self, key: &str, value: &str) {
        let written =
            crate::persistence::with_persistent_engine_for(self.0, |e| e.set_setting(key, value));
        if !matches!(written, Some(Ok(()))) {
            log::warn!("veloqrs: [garmin] an automatic swap setting did not store: {key}");
        }
    }

    fn recent_imports(&self, earliest: DateTime<Utc>, now: DateTime<Utc>) -> Vec<Imported> {
        crate::objects::error::with_reader(|conn| recent_imports_in(conn, earliest, now))
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default()
    }
}

/// The Garmin imports in `conn` whose time falls from `earliest` to `now`,
/// newest first. A ride with no `created` time is dated by its start instead,
/// so a stub that carries none is still caught.
///
/// The source and the window are applied in SQL before any rows are read, and
/// there is no row limit: a limit taken before the filter lets other rows
/// newer than the ride push it out of the result.
pub(crate) fn recent_imports_in(
    conn: &rusqlite::Connection,
    earliest: DateTime<Utc>,
    now: DateTime<Utc>,
) -> rusqlite::Result<Vec<Imported>> {
    let mut stmt = conn.prepare(
        "SELECT c.intervals_id, COALESCE(c.created, c.start_date_local), b.raw
         FROM activity_census c
         JOIN activity_bodies b ON b.activity_id = c.intervals_id
         WHERE json_valid(b.raw)
           AND json_extract(b.raw, '$.source') = 'GARMIN_CONNECT'
           AND julianday(COALESCE(c.created, c.start_date_local)) BETWEEN julianday(?1) AND julianday(?2)
         ORDER BY julianday(COALESCE(c.created, c.start_date_local)) DESC",
    )?;
    let rows = stmt.query_map(
        rusqlite::params![
            earliest.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        ],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        },
    )?;
    Ok(rows
        .filter_map(Result::ok)
        .filter(|(_, _, raw)| crate::net::garmin::pull::body_is_from_garmin(raw))
        .map(|(id, when, _)| Imported { id, when })
        .collect())
}

/// The swap one import takes in a pass: the same one the athlete asks for on a
/// ride, so a stub is replaced and a served ride is compared and kept.
pub(crate) fn swap_import(link: &dyn SwapLink, id: &str) -> FfiSwapResult {
    crate::net::garmin_swap::replace(link, id)
}

/// Run a pass for the library open at `install` on a thread of its own, unless
/// the switch is off or no Garmin key is held.
pub(crate) fn start(install: u64) {
    let store = InstallStore(install);
    if store
        .setting(SWITCH)
        .as_deref()
        .and_then(switched_on_since)
        .is_none()
        || crate::objects::garmin_key::GARMIN_KEY.client().is_none()
    {
        return;
    }
    let _ = spawn_pass(&ACTIVE, move || {
        run(&store, Utc::now(), |id| {
            swap_import(&crate::net::garmin_swap::Live, id)
        });
    });
}

/// Holds the pass latch. The latch clears when the guard drops, so a pass that
/// panics frees it as it unwinds, and so does a thread that never starts.
struct Slot(&'static AtomicBool);

impl Slot {
    fn claim(latch: &'static AtomicBool) -> Option<Self> {
        latch
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| Slot(latch))
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Run `pass` on a thread of its own while `latch` is claimed. Returns the
/// thread, or `None` when a pass already holds the latch.
fn spawn_pass(
    latch: &'static AtomicBool,
    pass: impl FnOnce() + Send + 'static,
) -> Option<std::thread::JoinHandle<()>> {
    let slot = Slot::claim(latch)?;
    Some(crate::threads::spawn_named("garmin-autoswap", move || {
        let _slot = slot;
        pass();
    }))
}

#[cfg(test)]
#[path = "tests/garmin_auto_swap.rs"]
mod tests;
