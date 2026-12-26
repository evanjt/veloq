//! Why the routes or sections catalogue is empty.
//!
//! An empty list has several causes that end differently: a library with no
//! GPS tracks never fills, a detect that has not run will, a held detect waits
//! on whatever holds it, and a detect that found nothing needs more repeats.
//! The engine knows each of these, so it names the cause once and both lists
//! render it.

use crate::poison::Recover;
use crate::{FfiCatalogueEmptyReason, FfiDetectionHold};
use rusqlite::Connection;

/// The detection state an empty catalogue is explained from, read once per
/// screen read and shared by both lists.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct DetectionState {
    /// Nothing is stored and nothing is filling the library.
    pub library_empty: bool,
    /// Stored activities with a GPS track.
    pub gps_activities: u64,
    /// Of those, the ones no detect has seen.
    pub awaiting: u64,
    /// The running detect's phase and percent.
    pub running: Option<(String, u32)>,
    /// What is refusing a detect, ranked as the sections page ranks it.
    pub hold: Option<FfiDetectionHold>,
}

/// The reason for a catalogue that holds nothing. `min_activities` is the
/// threshold the catalogue's own detector applies.
///
/// A held detect only explains an empty list while something is owed: the
/// elevation download also holds a library every detect has already seen, and
/// there the honest answer is that nothing was found.
pub(crate) fn empty_reason(state: &DetectionState, min_activities: u32) -> FfiCatalogueEmptyReason {
    if state.library_empty {
        return FfiCatalogueEmptyReason::LibraryEmpty;
    }
    if state.gps_activities == 0 {
        return FfiCatalogueEmptyReason::NoGpsActivities;
    }
    if let Some((phase, percent)) = &state.running {
        return FfiCatalogueEmptyReason::Running {
            phase: phase.clone(),
            percent: *percent,
        };
    }
    let cutover_owed = state.hold == Some(FfiDetectionHold::Cutover);
    if state.awaiting > 0 || cutover_owed {
        if let Some(hold) = &state.hold {
            return FfiCatalogueEmptyReason::Held { hold: hold.clone() };
        }
        return FfiCatalogueEmptyReason::NotYetRun {
            awaiting: saturating_u32(state.awaiting),
        };
    }
    FfiCatalogueEmptyReason::NoneFound { min_activities }
}

/// Whether the library holds no activity and no source is filling it. A first
/// sync, a Garmin pull or an import still running leaves the other reasons'
/// words standing, since activities are about to arrive. A count that cannot
/// be read names no cause.
pub(crate) fn library_empty(conn: &Connection) -> bool {
    // One probe row, so the read costs the same in a library of any size.
    let stored = conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM activity_metrics)",
            [],
            |row| row.get::<_, bool>(0),
        )
        .unwrap_or(true);
    !stored && !library_filling()
}

fn library_filling() -> bool {
    use crate::net::garmin::pull::PullState;
    use crate::net::sync::SyncState;
    matches!(crate::net::sync::sync_status().state, SyncState::Syncing)
        || matches!(crate::net::garmin::pull::state(), PullState::Running)
        || crate::net::import::published()
            .as_ref()
            .is_some_and(super::job_registry::import_in_flight)
}

/// The detection state from committed rows and the process's running jobs. A
/// count that cannot be read counts as nothing owed, which leaves the list on
/// the reason the other figures give rather than on a hold nobody can see.
pub(crate) fn detection_state(conn: &Connection) -> DetectionState {
    DetectionState {
        library_empty: library_empty(conn),
        gps_activities: super::activities::pooled::activity_count(conn).unwrap_or(0) as u64,
        awaiting: super::sections::pooled::activities_awaiting_detection(conn).unwrap_or(0),
        running: running_detect(),
        hold: detection_hold(conn),
    }
}

/// What keeps an owed regroup from running, for a screen that shows the
/// routes it already has meanwhile.
///
/// The launch leaves an owed regroup to an owed or running cutover, which
/// regroups in its own detect, and the cutover waits behind the elevation
/// download. So while the cutover holds detection and no regroup is in flight,
/// the regroup waits on the same hold the sections page names. Any other owed
/// regroup is running or scheduled, and has no hold to name.
pub(crate) fn regroup_hold(conn: &Connection, groups_dirty: bool) -> Option<FfiDetectionHold> {
    if !groups_dirty {
        return None;
    }
    if conn.path().is_some_and(super::regroup::regroup_in_flight) {
        return None;
    }
    if !super::cutover::pooled::cutover_holds_detection(conn) {
        return None;
    }
    detection_hold(conn)
}

fn running_detect() -> Option<(String, u32)> {
    let handle = super::persistent_engine_ffi::SECTION_DETECTION_HANDLE.lock_recover();
    handle
        .as_ref()
        .map(|handle| (handle.get_progress().0, handle.progress.get_percent()))
}

/// What refuses a detect, in the order the sections page ranks it. The
/// elevation download answers ahead of the cutover because it runs first and
/// the cutover waits behind it, and a pause answers ahead of a pass because
/// the pause is what the athlete has to lift. A pause with nothing left to
/// download holds nothing up.
pub(crate) fn current_hold(conn: &Connection) -> Option<FfiDetectionHold> {
    detection_hold(conn)
}

fn detection_hold(conn: &Connection) -> Option<FfiDetectionHold> {
    use crate::net::elevation_backfill as backfill;
    let elevation_running =
        backfill::backfill_progress().phase == backfill::BACKFILL_PHASE_FETCHING;
    let remaining = if elevation_running {
        None
    } else {
        backfill::pooled_elevation_backfill_remaining(conn).ok()
    };
    hold_from(
        backfill::elevation_backfill_paused(),
        elevation_running,
        remaining.unwrap_or(0),
        super::cutover::pooled::cutover_holds_detection(conn),
    )
}

/// The ranking of [`detection_hold`] over its inputs. Owed elevation waits a
/// detect only while the cutover is still owed: once the new catalogue is
/// promoted, new activities detect and the owed history joins as it downloads,
/// which is progress and not a hold.
fn hold_from(
    paused: bool,
    elevation_running: bool,
    remaining: u64,
    cutover_holds: bool,
) -> Option<FfiDetectionHold> {
    let owed = remaining > 0;
    if paused && (owed || elevation_running) {
        return Some(FfiDetectionHold::ElevationPaused);
    }
    if elevation_running {
        return Some(FfiDetectionHold::ElevationRunning);
    }
    if owed && cutover_holds {
        return Some(FfiDetectionHold::ElevationWaiting {
            remaining: saturating_u32(remaining),
        });
    }
    if cutover_holds {
        return Some(FfiDetectionHold::Cutover);
    }
    None
}

fn saturating_u32(n: u64) -> u32 {
    n.try_into().unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(library_empty: bool, gps_activities: u64) -> DetectionState {
        DetectionState {
            library_empty,
            gps_activities,
            awaiting: 0,
            running: None,
            hold: None,
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_library_answers_before_gps_and_a_stored_indoor_one_does_not() {
        assert_eq!(
            empty_reason(&state(true, 0), 3),
            FfiCatalogueEmptyReason::LibraryEmpty
        );
        assert_eq!(
            empty_reason(&state(false, 0), 3),
            FfiCatalogueEmptyReason::NoGpsActivities
        );
    }
}
