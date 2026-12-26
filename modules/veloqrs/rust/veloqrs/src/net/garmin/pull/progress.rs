//! What the pull has done, as the settings screen reads it, and the rides it has given up on.

use super::*;

/// What the pull has done, read from the settings rows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Progress {
    /// Originals stored from Garmin.
    pub stored: u32,
    /// The first day the backfill has finished, `None` before the first pass.
    pub reached: Option<NaiveDate>,
    /// Whether the backfill has passed the oldest ride.
    pub backfill_done: bool,
    /// Rides whose original failed on [`SKIPS_TO_GIVE_UP`] passes, which no
    /// later pass tries until the athlete retries them.
    pub given_up: u32,
}

/// The pull's progress in the library open now.
pub fn progress_now() -> Progress {
    progress(&InstallStore(0))
}

pub(crate) fn progress(store: &dyn PullStore) -> Progress {
    progress_from(&|key| store.setting(key))
}

fn progress_from(setting: &dyn Fn(&str) -> Option<String>) -> Progress {
    Progress {
        stored: setting(STORED).and_then(|n| n.parse().ok()).unwrap_or(0),
        reached: setting(CURSOR).and_then(|d| NaiveDate::parse_from_str(&d, "%Y-%m-%d").ok()),
        backfill_done: setting(BACKFILL_DONE).is_some(),
        given_up: u32::try_from(
            parse_skipped(&setting(SKIPPED).unwrap_or_default())
                .values()
                .filter(|passes| **passes >= SKIPS_TO_GIVE_UP)
                .count(),
        )
        .unwrap_or(u32::MAX),
    }
}

/// The pull as the settings screen reads it: the process's state with the
/// checkpoints on this device. `None` while no Garmin key is held, since the
/// pull is not the athlete's then.
pub(crate) fn screen_read(conn: &rusqlite::Connection) -> Option<crate::FfiGarminPull> {
    crate::net::garmin_key::GARMIN_KEY.client()?;
    let mut seen = progress_from(&|key| checkpoint(conn, key));
    // A ride the athlete left alone is not one Retry would ask for.
    let given_up: std::collections::HashSet<String> =
        parse_skipped(&checkpoint(conn, SKIPPED).unwrap_or_default())
            .into_iter()
            .filter(|(_, passes)| *passes >= SKIPS_TO_GIVE_UP)
            .map(|(id, _)| id.to_string())
            .collect();
    let left_alone = crate::persistence::job_skips::left_alone(
        conn,
        crate::persistence::job_runs::BackgroundJob::GarminPull,
    )
    .unwrap_or_default()
    .iter()
    .filter(|id| given_up.contains(*id))
    .count();
    seen.given_up = seen
        .given_up
        .saturating_sub(u32::try_from(left_alone).unwrap_or(u32::MAX));
    Some(report(&state(), &seen))
}

/// [`PullState`] and [`Progress`] as the one record the screen shows.
pub(crate) fn report(state: &PullState, seen: &Progress) -> crate::FfiGarminPull {
    use crate::{FfiGarminHalt, FfiGarminPullPhase};
    let (phase, resume_at, halt) = match state {
        PullState::Idle => (FfiGarminPullPhase::Idle, None, None),
        PullState::Running => (FfiGarminPullPhase::Running, None, None),
        PullState::Done => (FfiGarminPullPhase::Done, None, None),
        PullState::Paused { until } => (
            FfiGarminPullPhase::Paused,
            Some(crate::WholeNumber(until.timestamp_millis())),
            None,
        ),
        PullState::Stopped(halt) => (
            FfiGarminPullPhase::Stopped,
            None,
            match halt {
                Halt::KeyRejected => Some(FfiGarminHalt::KeyRejected),
                Halt::NoActivityAccess => Some(FfiGarminHalt::NoActivityAccess),
                Halt::Unstorable => Some(FfiGarminHalt::Unstorable),
                Halt::Unreachable | Halt::Cancelled | Halt::Paused { .. } => {
                    Some(FfiGarminHalt::Unreachable)
                }
            },
        ),
    };
    crate::FfiGarminPull {
        phase,
        resume_at,
        halt,
        stored: seen.stored,
        reached_month: seen.reached.map(|d| d.format("%Y-%m").to_string()),
        backfill_done: seen.backfill_done,
        given_up: seen.given_up,
    }
}

pub(crate) fn parse_skipped(text: &str) -> HashMap<i64, u32> {
    text.split(',')
        .filter_map(|pair| {
            let (id, passes) = pair.split_once('=')?;
            Some((id.parse().ok()?, passes.parse().ok()?))
        })
        .collect()
}

/// The rides no later pass tries until the athlete retries them.
pub(super) fn given_up_ids(store: &dyn PullStore) -> HashSet<i64> {
    read_skipped(store)
        .into_iter()
        .filter(|(_, passes)| *passes >= SKIPS_TO_GIVE_UP)
        .map(|(id, _)| id)
        .collect()
}

pub(super) fn read_skipped(store: &dyn PullStore) -> HashMap<i64, u32> {
    parse_skipped(&store.setting(SKIPPED).unwrap_or_default())
}

/// Forget the rides given up, and the checkpoints that walked past them, so
/// the next pass lists the history again and tries each of them afresh. A ride
/// still being tried keeps its count, and so does everything stored. Changes
/// nothing when no ride is given up.
#[cfg(test)]
pub(crate) fn clear_given_up(store: &dyn PullStore) {
    clear_given_up_except(store, &std::collections::HashSet::new());
}

/// As [`clear_given_up`], keeping the rides in `left_alone` given up: the
/// athlete asked the pull to leave them.
pub(crate) fn clear_given_up_except(
    store: &dyn PullStore,
    left_alone: &std::collections::HashSet<i64>,
) {
    let mut skipped = read_skipped(store);
    let before = skipped.len();
    skipped.retain(|id, passes| *passes < SKIPS_TO_GIVE_UP || left_alone.contains(id));
    if skipped.len() == before {
        return;
    }
    if skipped.is_empty() {
        store.delete_setting(SKIPPED);
    } else {
        write_skipped(store, &skipped);
    }
    for key in [WATERMARK, CURSOR, FLOOR, BACKFILL_DONE] {
        store.delete_setting(key);
    }
}

pub(super) fn write_skipped(store: &dyn PullStore, skipped: &HashMap<i64, u32>) {
    let mut pairs: Vec<_> = skipped.iter().collect();
    pairs.sort();
    let text: Vec<String> = pairs
        .iter()
        .map(|(id, passes)| format!("{id}={passes}"))
        .collect();
    store.set_setting(SKIPPED, &text.join(","));
}
