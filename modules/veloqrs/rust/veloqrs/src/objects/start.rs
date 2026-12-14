//! The verdict on a request to start exclusive work.
//!
//! Every start in the engine used to answer with a bare `bool`, so "the slot is
//! held, ask again in a moment" and "there is no credential, this will never
//! work" reached TypeScript as the same `false`. Nothing downstream could
//! decide whether to retry, so retries were wired to unrelated edges instead:
//! a reconnect, a foreground, a settled sync. This carries the reason, and with
//! it the only thing a caller actually needs, whether waiting changes anything.

use crate::persistence::library::sources::FfiSourceKind;

/// Why a download cannot start with no intervals.icu session, from the sources
/// the library has connected.
///
/// Only intervals.icu refills a ride, so a library with it connected is not
/// set up until it signs in: sign-in would let the download run. A library
/// without it has nothing owed, because its tracks came with the files, the
/// Garmin originals or the phone, and a library with no source has no rides.
pub(crate) fn refusal_without_session(connected: &[FfiSourceKind]) -> FfiStartOutcome {
    if connected.contains(&FfiSourceKind::Intervals) {
        FfiStartOutcome::NotConfigured
    } else {
        FfiStartOutcome::NotOwed
    }
}

/// `refusal_without_session` over the library's connected sources. An engine
/// that cannot be read is not open yet.
pub(crate) fn refusal_without_session_now() -> FfiStartOutcome {
    let connected = crate::error::with_reader(|conn| {
        crate::persistence::library::sources::list(conn).map(|rows| {
            rows.into_iter()
                .filter(|source| source.enabled)
                .map(|source| source.kind)
                .collect::<Vec<_>>()
        })
    });
    match connected {
        Ok(Ok(kinds)) => refusal_without_session(&kinds),
        _ => FfiStartOutcome::NotReady,
    }
}

/// Why a start was refused, or that it was not refused at all.
///
/// The wire carries the variant's position, so the order here is the contract:
/// append, never reorder. The discriminants start at one so no member is falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiStartOutcome {
    /// The job is running.
    Started = 1,
    /// Something else holds the exclusive slot. Asking again once it frees
    /// starts the job unchanged.
    Busy = 2,
    /// A stage that does finish holds the work back: an elevation backfill
    /// mid-flight, or a detector cutover still owed.
    Held = 3,
    /// The engine is not open yet. Nothing is wrong, the caller is early.
    NotReady = 4,
    /// The athlete has to change something before this can run: there is no
    /// credential to sign the call with, or the work is switched off in
    /// Settings. No amount of waiting helps.
    NotConfigured = 5,
    /// There is no work to do. Refusing is the correct answer and will stay
    /// the correct answer.
    NotOwed = 6,
    /// The start threw rather than refusing. Rust never answers with this: it
    /// is the verdict TypeScript records when the FFI call itself fails, so a
    /// caught error is still a reason and not another bare `false`.
    Failed = 7,
    /// The device is offline, and the work needs the network. Only the
    /// elevation backfill sleeps on a connectivity edge. For every other
    /// caller this is a refusal to show, and the retry is the athlete's.
    Offline = 8,
}

/// A start verdict and the time a failed key becomes claimable again.
///
/// Only an attempt-store backoff has a deadline. Other `Held` refusals wait
/// for work whose end is not known when the start is refused.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStartResult {
    pub outcome: FfiStartOutcome,
    /// Epoch milliseconds. A floating-point wire value keeps this readable
    /// as a JavaScript number; present-day millisecond timestamps are exact.
    pub retry_at_ms: Option<f64>,
}

impl FfiStartResult {
    pub fn backing_off(until: i64) -> Self {
        Self {
            outcome: FfiStartOutcome::Held,
            retry_at_ms: Some(until as f64),
        }
    }

    pub fn is_retryable(self) -> bool {
        self.outcome.is_retryable()
    }

    pub fn started(self) -> bool {
        self.outcome.started()
    }
}

impl From<FfiStartOutcome> for FfiStartResult {
    fn from(outcome: FfiStartOutcome) -> Self {
        Self {
            outcome,
            retry_at_ms: None,
        }
    }
}

impl PartialEq<FfiStartOutcome> for FfiStartResult {
    fn eq(&self, other: &FfiStartOutcome) -> bool {
        self.outcome == *other
    }
}

impl FfiStartOutcome {
    /// Whether asking again later can change the answer.
    ///
    /// `Started` is not retryable: it has nothing to retry. This is the whole
    /// point of the type, so it lives in one place and no caller re-derives it.
    pub fn is_retryable(self) -> bool {
        matches!(
            self,
            FfiStartOutcome::Busy
                | FfiStartOutcome::Held
                | FfiStartOutcome::NotReady
                | FfiStartOutcome::Offline
        )
    }

    /// Whether the job is now running.
    pub fn started(self) -> bool {
        matches!(self, FfiStartOutcome::Started)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_with_only_files_or_health_owes_nothing_without_a_session() {
        assert_eq!(
            refusal_without_session(&[FfiSourceKind::Files]),
            FfiStartOutcome::NotOwed
        );
        assert_eq!(
            refusal_without_session(&[FfiSourceKind::Phone, FfiSourceKind::HealthConnect]),
            FfiStartOutcome::NotOwed
        );
        assert_eq!(
            refusal_without_session(&[FfiSourceKind::AppleHealth]),
            FfiStartOutcome::NotOwed
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_garmin_library_owes_nothing_without_a_session() {
        assert_eq!(
            refusal_without_session(&[FfiSourceKind::Garmin]),
            FfiStartOutcome::NotOwed
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_intervals_library_without_a_credential_is_not_configured() {
        assert_eq!(
            refusal_without_session(&[FfiSourceKind::Intervals]),
            FfiStartOutcome::NotConfigured
        );
        assert_eq!(
            refusal_without_session(&[FfiSourceKind::Garmin, FfiSourceKind::Intervals]),
            FfiStartOutcome::NotConfigured
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_with_no_source_owes_nothing_without_a_session() {
        assert_eq!(refusal_without_session(&[]), FfiStartOutcome::NotOwed);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_started_run_is_not_retryable() {
        assert!(FfiStartOutcome::Started.started());
        assert!(!FfiStartOutcome::Started.is_retryable());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn only_the_refusals_that_lift_are_retryable() {
        for outcome in [
            FfiStartOutcome::Busy,
            FfiStartOutcome::Held,
            FfiStartOutcome::NotReady,
            FfiStartOutcome::Offline,
        ] {
            assert!(outcome.is_retryable(), "{outcome:?} lifts on its own");
            assert!(!outcome.started());
        }
        for outcome in [
            FfiStartOutcome::NotConfigured,
            FfiStartOutcome::NotOwed,
            FfiStartOutcome::Failed,
        ] {
            assert!(
                !outcome.is_retryable(),
                "{outcome:?} does not lift on its own"
            );
            assert!(!outcome.started());
        }
    }
}
