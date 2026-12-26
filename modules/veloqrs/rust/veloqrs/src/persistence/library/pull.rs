//! The one start of every connected source's pull.
//!
//! The library's enabled rows say which sources are asked and the declaration
//! table says how each is pulled, so no caller picks a source by how the
//! session signed in. An engine pull starts here. A phone store is read by the
//! app, so its source is handed back as owed. A source that is filled by an
//! import or a recording is passed over.

use super::capabilities::{Pull, declared};
use super::sources::{self, FfiSourceKind};
use crate::error::{VeloqError, with_reader};
use crate::net::garmin::pull::{self as garmin_pull, Refused};
use crate::net::writer::FfiWriterHolder;
use crate::persistence::start::{FfiStartOutcome, FfiStartResult};
use std::sync::{Mutex, PoisonError};

/// The install and the phone stores whose reads the last pull asked for on its
/// own, with no action of the athlete's behind it.
static UNPROMPTED_READS: Mutex<Option<(u64, Vec<FfiSourceKind>)>> = Mutex::new(None);

/// What asked for the library's sources to be pulled.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiPullTrigger {
    /// The app opened its library.
    Launch = 1,
    /// The app came back from the background.
    Foreground = 2,
    /// The athlete pulled to refresh.
    Refresh = 3,
    /// The library was emptied and is to be filled again.
    Wipe = 4,
    /// The athlete connected a source.
    Connected = 5,
    /// The system woke the app in the background to check for new rides.
    Background = 6,
}

impl FfiPullTrigger {
    /// Whether the pull goes ahead of the waits a source paces itself by: the
    /// athlete asked for current data, or for a source's first.
    const fn forces(self) -> bool {
        matches!(self, Self::Refresh | Self::Connected)
    }

    /// What the history names as having started the sync this pull starts.
    const fn sync_cause(self) -> crate::persistence::job_runs::SyncCause {
        use crate::persistence::job_runs::SyncCause;
        match self {
            Self::Launch => SyncCause::Launch,
            Self::Foreground => SyncCause::Foreground,
            Self::Refresh | Self::Connected => SyncCause::Pull,
            Self::Wipe | Self::Background => SyncCause::Schedule,
        }
    }

    /// Whether what the pull brings in arrives without the athlete's action,
    /// which is what makes a new ride news.
    const fn unprompted(self) -> bool {
        matches!(self, Self::Launch | Self::Foreground | Self::Background)
    }

    /// Whether a source that walks its history runs only the light check of
    /// what is new, as a wake with seconds to spend must.
    const fn light(self) -> bool {
        matches!(self, Self::Background)
    }
}

/// A connected source whose pull did not start.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRefusedPull {
    pub kind: FfiSourceKind,
    /// Why, and when the source may be asked again if that is known.
    pub start: FfiStartResult,
    /// Who is writing the library, when that is what refused the pull. The
    /// source's own pull is named when it is already running.
    pub held_by: Option<FfiWriterHolder>,
}

/// What became of each connected source that can be pulled.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPullAll {
    /// Sources whose pull the engine started.
    pub started: Vec<FfiSourceKind>,
    /// Phone stores the app reads and stores through the health ingest.
    pub owed: Vec<FfiSourceKind>,
    /// Sources whose pull did not start, each with why.
    pub refused: Vec<FfiRefusedPull>,
}

/// Start the pull of every connected source into the library open at
/// `install`. A refusal is part of the answer and stops no other source. The
/// error is a library that cannot be read.
pub(crate) fn pull_all(install: u64, trigger: FfiPullTrigger) -> Result<FfiPullAll, VeloqError> {
    let connected = with_reader(sources::list)?.map_err(|e| VeloqError::database(e.to_string()))?;
    let mut answer = FfiPullAll::default();
    let mut enabled: Vec<_> = connected
        .into_iter()
        .filter(|source| source.enabled)
        .collect();
    // intervals.icu runs first: what it serves, it serves in full, so Garmin's
    // original is fetched only for what it leaves.
    enabled.sort_by_key(|source| source.kind != FfiSourceKind::Intervals);
    for source in enabled {
        match declared(source.kind).pull {
            Pull::Engine => {
                let intervals_started = answer.started.contains(&FfiSourceKind::Intervals);
                if follows_intervals_run(source.kind, intervals_started) {
                    // The end of that run starts it, once the list is stored.
                    answer.started.push(source.kind);
                    continue;
                }
                match start_engine_pull(install, source.kind, trigger) {
                    Ok(()) => answer.started.push(source.kind),
                    Err(refused) => answer.refused.push(refused),
                }
            }
            Pull::Platform => answer.owed.push(source.kind),
            Pull::None => {}
        }
    }
    let unprompted = trigger.unprompted().then(|| (install, answer.owed.clone()));
    *UNPROMPTED_READS
        .lock()
        .unwrap_or_else(PoisonError::into_inner) = unprompted;
    Ok(answer)
}

/// Whether `kind` is left to the end of the intervals.icu run that has
/// started: Garmin's pull then follows that run, and starts by itself when the
/// run is refused.
const fn follows_intervals_run(kind: FfiSourceKind, intervals_started: bool) -> bool {
    intervals_started && matches!(kind, FfiSourceKind::Garmin)
}

/// Whether the read of `kind` into the library at `install` is one a launch or
/// a return to the foreground asked for. A read no pull asked for is not.
pub(crate) fn read_is_unprompted(install: u64, kind: FfiSourceKind) -> bool {
    UNPROMPTED_READS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .as_ref()
        .is_some_and(|(open, kinds)| *open == install && kinds.contains(&kind))
}

fn start_engine_pull(
    install: u64,
    kind: FfiSourceKind,
    trigger: FfiPullTrigger,
) -> Result<(), FfiRefusedPull> {
    let force = trigger.forces();
    let (start, held_by) = match kind {
        FfiSourceKind::Intervals => (
            crate::net::sync::start_full_sync_for(force, trigger.sync_cause()),
            None,
        ),
        FfiSourceKind::Garmin => garmin_start(install, force, trigger.light()),
        // A platform or import kind has no engine pull to start.
        FfiSourceKind::Files
        | FfiSourceKind::Phone
        | FfiSourceKind::HealthConnect
        | FfiSourceKind::AppleHealth => (FfiStartOutcome::NotOwed.into(), None),
    };
    if start.started() {
        return Ok(());
    }
    Err(FfiRefusedPull {
        kind,
        start,
        held_by,
    })
}

/// A forced pull also wakes a pass that is waiting out a pause, and a light
/// one runs the check of what is new rather than a pass.
fn garmin_start(
    install: u64,
    force: bool,
    light: bool,
) -> (FfiStartResult, Option<FfiWriterHolder>) {
    let started = if light {
        garmin_pull::start_light(install)
    } else if force {
        garmin_pull::pull_now(install)
    } else {
        garmin_pull::start(install)
    };
    match started {
        Ok(()) => (FfiStartOutcome::Started.into(), None),
        Err(Refused::NoKey) => (FfiStartOutcome::NotConfigured.into(), None),
        Err(Refused::Held(holder)) => (FfiStartOutcome::Busy.into(), Some(holder)),
        Err(Refused::Paused) => (FfiStartOutcome::Held.into(), None),
    }
}

#[cfg(test)]
#[path = "../tests/library_pull.rs"]
mod tests;
