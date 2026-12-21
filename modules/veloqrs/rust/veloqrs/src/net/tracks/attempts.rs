//! The attempt-store side of the GPS track download.
//!
//! A bulk run asks for each activity under its own key, so a track that fails
//! is remembered by the engine and backs off on the store's schedule rather
//! than on a timer in the caller. A run re-offers its failures itself, up to
//! `MAX_TRACK_PASSES` passes, and what still fails is left in the store for the
//! next run to find held back.

use crate::persistence::attempts::{Claim, JobKey, Release};

use crate::persistence::start::FfiStartOutcome;

/// Passes in total, counting the first.
pub(crate) const MAX_TRACK_PASSES: u32 = 3;

/// The longest a run waits inside itself for a failed track to free. A key a
/// run before this one pushed far into its backoff is left to the next run.
pub(crate) const MAX_RETRY_WAIT_MS: i64 = 10_000;

pub(crate) fn track_key(activity_id: &str) -> JobKey {
    JobKey::new("gps_track", &[activity_id])
}

/// What a pass owes after asking the store about its ids.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct TrackClaims {
    /// Ids this pass holds the lease on, and so fetches.
    pub taken: Vec<String>,
    /// Ids another run holds. That run stores them, so this one neither
    /// fetches nor reports them.
    pub in_flight: Vec<String>,
    /// Ids still inside a backoff, with when the earliest frees.
    pub backing_off: Vec<String>,
    pub frees_at: Option<i64>,
}

pub(crate) fn sort_claims(verdicts: Vec<(String, Claim)>) -> TrackClaims {
    let mut claims = TrackClaims::default();
    for (id, verdict) in verdicts {
        match verdict {
            Claim::Taken => claims.taken.push(id),
            Claim::InFlight => claims.in_flight.push(id),
            Claim::BackingOff { until } => {
                claims.frees_at = Some(claims.frees_at.map_or(until, |at| at.min(until)));
                claims.backing_off.push(id);
            }
        }
    }
    claims
}

/// How a failed download is released. A failure that says nothing about the
/// activity frees the lease without growing the backoff.
pub(crate) fn failure_release(error: &str) -> Release {
    if says_nothing_about_the_activity(error) {
        Release::Deferred
    } else {
        Release::failed(FfiStartOutcome::Failed, Some(error))
    }
}

/// The error a refused session leaves on a download.
pub(crate) const UNAUTHORIZED_ERROR: &str = "unauthorized";

/// The error left when a downloaded track could not be written to the store.
pub(crate) const NOT_STORED_ERROR: &str = "the track did not store";

/// Whether a failure says nothing about the activity: the request never
/// reached the server or the budget held it back, the session was refused, or
/// the store could not take the track. None of these is the server's answer
/// about this ride, so none grows its backoff or counts toward giving it up.
pub(crate) fn says_nothing_about_the_activity(error: &str) -> bool {
    network_absent(error) || error == UNAUTHORIZED_ERROR || error == NOT_STORED_ERROR
}

/// Whether a failure says the network is absent or the request budget held
/// the request back, so a retry now is wasted and the failure says nothing
/// about the activity.
pub(crate) fn network_absent(error: &str) -> bool {
    error.starts_with("transport error") || held_back(error)
}

/// Whether the request budget, or the cooldown after a refusal, held the
/// download back. Nothing was sent, so the track is owed rather than failed.
pub(crate) fn held_back(error: &str) -> bool {
    error.starts_with(crate::net::transport::DEFERRED_ERROR_PREFIX)
}

/// How long a hold whose lift does not read is taken to last: the shortest
/// cooldown, after which a pass that comes too early is deferred again.
const UNREAD_HOLD: chrono::TimeDelta = chrono::TimeDelta::minutes(1);

/// How a run ended, from the failures of its last pass.
///
/// A lost connection comes first, because the online edge restarts the pass
/// and the budget is asked again then. A hold ends the run at the latest lift
/// it was told, so the pass starts once when the window has room rather than
/// once for every slot that frees.
pub(crate) fn run_end(failed: &[(String, String)]) -> crate::net::gps_pass::PassEnd {
    use crate::net::gps_pass::PassEnd;
    if failed
        .iter()
        .any(|(_, error)| network_absent(error) && !held_back(error))
    {
        return PassEnd::NetworkLost;
    }
    let held: Vec<&str> = failed
        .iter()
        .map(|(_, error)| error.as_str())
        .filter(|error| held_back(error))
        .collect();
    if held.is_empty() {
        return PassEnd::Settled;
    }
    let read = held
        .iter()
        .filter_map(|error| crate::net::transport::deferred_until(error))
        .max();
    PassEnd::HeldUntil(read.unwrap_or_else(|| chrono::Utc::now() + UNREAD_HOLD))
}

/// The ids a run still asks the server about: those not already refused for
/// good or given up on. Such an id is dropped, neither fetched nor reported, because the
/// server would answer with the same stream.
pub(crate) fn without_refused(ids: &[String], refused: &[String]) -> Vec<String> {
    ids.iter()
        .filter(|id| !refused.contains(id))
        .cloned()
        .collect()
}

/// Ask the store for each id. `None` when the install has closed.
pub(crate) fn claim_tracks(install: u64, ids: &[String], now: i64) -> Option<TrackClaims> {
    crate::persistence::with_persistent_engine_for(install, |engine| {
        let refused = crate::persistence::library::identity::account_of(
            &engine.db,
            crate::persistence::library::sources::FfiSourceKind::Intervals,
        )
        .map(|athlete_id| {
            let mut ids = engine.refused_track_ids(&athlete_id);
            ids.extend(engine.unavailable_track_ids(&athlete_id));
            ids
        })
        .unwrap_or_default();
        let verdicts = without_refused(ids, &refused)
            .into_iter()
            .map(|id| {
                // A store that cannot be read must not stop the download: the
                // id is fetched as if no record existed.
                let verdict = engine
                    .claim_job(&track_key(&id), now)
                    .unwrap_or(Claim::Taken);
                (id, verdict)
            })
            .collect();
        sort_claims(verdicts)
    })
}

/// The ids that failed on a server answer. A failure that says nothing about
/// the activity is not counted against it.
pub(crate) fn settled_failures(failed: &[(String, String)]) -> Vec<String> {
    failed
        .iter()
        .filter(|(_, error)| !says_nothing_about_the_activity(error))
        .map(|(id, _)| id.clone())
        .collect()
}

/// The server-answer failures a whole run saw, across every pass. A run is one
/// settled run however many passes it took, so the count is recorded once, at
/// the run's exit. An id that landed on a later pass is dropped, and one that
/// failed on a server answer stays counted when a later pass met a lost
/// connection.
#[derive(Debug, Default)]
pub(crate) struct SettledFailures {
    ids: Vec<String>,
}

impl SettledFailures {
    pub(crate) fn note_pass(&mut self, failed: &[(String, String)], landed: &[String]) {
        self.ids.retain(|id| !landed.contains(id));
        for id in settled_failures(failed) {
            if !self.ids.contains(&id) {
                self.ids.push(id);
            }
        }
    }

    pub(crate) fn into_ids(self) -> Vec<String> {
        self.ids
    }
}

/// Count a run's settled failures against their census rows, once.
pub(crate) fn record_settled_failures(install: u64, settled: &[String]) {
    if settled.is_empty() {
        return;
    }
    crate::persistence::with_persistent_engine_for(install, |engine| {
        if let Some(athlete_id) = crate::persistence::library::identity::account_of(
            &engine.db,
            crate::persistence::library::sources::FfiSourceKind::Intervals,
        ) {
            let _ = engine.record_track_fetch_outcomes(&athlete_id, &[], settled);
        }
    });
}

/// The leases a run holds on its tracks, from the claim until `release_tracks`
/// gives each back.
///
/// Dropped without a hand-over, which is an unwind out of the run, it gives
/// every one back as deferred: nothing is known of how the track fared, so
/// nothing is counted against it, and the next run takes it again.
#[must_use = "the leases are given back the moment the guard is dropped"]
pub(crate) struct TrackLeases {
    held: Vec<crate::persistence::attempts::ClaimGuard>,
}

impl TrackLeases {
    pub(crate) fn hold(install: u64, ids: &[String]) -> Self {
        Self {
            held: ids
                .iter()
                .map(|id| crate::persistence::attempts::ClaimGuard::new(install, track_key(id)))
                .collect(),
        }
    }

    /// The caller released every held lease itself.
    pub(crate) fn hand_over(&mut self) {
        for guard in self.held.drain(..) {
            guard.hand_over();
        }
    }
}

/// Give each lease back: landed ids are forgotten, the rest carry their error.
/// `refused` is the landed ids whose track the server can never supply, kept
/// so a later run does not ask for them. A landed id clears its failure count;
/// the failures themselves are counted once per run by `record_settled_failures`.
pub(crate) fn release_tracks(
    install: u64,
    landed: &[String],
    refused: &[(String, crate::persistence::TrackRefusalKind)],
    failed: &[(String, String)],
    unattempted: &[String],
    now: i64,
) {
    crate::persistence::with_persistent_engine_for(install, |engine| {
        if let Some(athlete_id) = crate::persistence::library::identity::account_of(
            &engine.db,
            crate::persistence::library::sources::FfiSourceKind::Intervals,
        ) {
            let _ = engine.record_track_refusals(&athlete_id, refused);
            let _ = engine.record_track_fetch_outcomes(&athlete_id, landed, &[]);
        }
        for id in landed {
            let _ = engine.release_job(&track_key(id), Release::Done, now);
        }
        for (id, error) in failed {
            let _ = engine.release_job(&track_key(id), failure_release(error), now);
        }
        for id in unattempted {
            let _ = engine.release_job(&track_key(id), Release::Deferred, now);
        }
    });
}

#[cfg(test)]
mod tests {
    use crate::net::transport::NetError;

    #[test]
    fn a_lost_network_is_not_a_settled_failure() {
        let failed = vec![
            ("a".to_string(), "transport error: timed out".to_string()),
            ("b".to_string(), "HTTP 500".to_string()),
        ];
        assert_eq!(settled_failures(&failed), vec!["b"]);
    }

    use super::*;

    /// Expected behaviour: a revoked key and a local store failure say nothing
    /// about the activity, so neither counts toward giving the track up, and
    /// neither is released as a failure that grows the backoff.
    #[test]
    fn a_refused_key_and_a_store_failure_are_not_settled_failures() {
        let failed = vec![
            ("a".to_string(), "unauthorized".to_string()),
            ("b".to_string(), "the track did not store".to_string()),
            ("c".to_string(), "HTTP 500".to_string()),
        ];
        assert_eq!(settled_failures(&failed), vec!["c"]);
        assert!(matches!(failure_release("unauthorized"), Release::Deferred));
        assert!(matches!(
            failure_release("the track did not store"),
            Release::Deferred
        ));
    }

    /// Scenario: a track fails with a server error on one pass and a lost
    /// connection on the next. The server's answer still counts.
    #[test]
    fn a_server_failure_stays_settled_after_a_later_lost_connection() {
        let mut run = SettledFailures::default();
        run.note_pass(&[failure("a", "HTTP 500")], &[]);
        run.note_pass(&[failure("a", "transport error: timed out")], &[]);
        assert_eq!(run.into_ids(), vec!["a"]);
    }

    #[test]
    fn a_track_that_lands_later_in_the_run_is_not_settled() {
        let mut run = SettledFailures::default();
        run.note_pass(&[failure("a", "HTTP 500"), failure("b", "HTTP 500")], &[]);
        run.note_pass(&[], &["a".to_string()]);
        assert_eq!(run.into_ids(), vec!["b"]);
    }

    /// Expected behaviour: a track the request budget held back is neither a
    /// settled failure counted against its census row, nor a reason to grow
    /// its backoff or to ask again within the run.
    #[test]
    fn a_deferral_is_neither_settled_nor_backed_off() {
        let deferred = NetError::Deferred {
            until: chrono::Utc::now(),
        }
        .to_string();
        let failed = vec![
            ("a".to_string(), deferred.clone()),
            ("b".to_string(), "HTTP 500".to_string()),
        ];
        assert_eq!(settled_failures(&failed), vec!["b"]);
        assert!(matches!(failure_release(&deferred), Release::Deferred));
        assert!(network_absent(&deferred));
    }

    fn failure(id: &str, error: impl Into<String>) -> (String, String) {
        (id.to_string(), error.into())
    }
}
