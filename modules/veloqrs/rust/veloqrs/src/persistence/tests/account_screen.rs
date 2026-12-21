//! Scenario: a library's sources are read for the account page in each place a
//! provider can stand.
//!
//! Expected behaviour: a credential that is missing or refused reads as a key
//! needed, a run in progress outranks an old refusal, each state offers the
//! actions that work in it, and a removed provider can be added again.

use super::account_screen_from;
use crate::net::sync::FfiSyncErrorReason;
use crate::persistence::library_sources::{
    FfiLibrarySourceEntry,
    FfiSourceKind::{self, AppleHealth, Files, HealthConnect},
    FfiSourceRun, FfiSourceState,
};
use crate::{FfiProviderAction as Action, FfiProviderState as State};

fn entry(kind: FfiSourceKind, reason: Option<FfiSyncErrorReason>) -> FfiLibrarySourceEntry {
    FfiLibrarySourceEntry {
        kind,
        scheme: None,
        account_ref: None,
        enabled: true,
        state: FfiSourceState::Connected,
        added_at: 1.0,
        removed_at: None,
        last_success_at: None,
        last_error: reason.map(|r| r.as_word().to_string()),
        last_error_reason: reason,
        needs_access: false,
        run: FfiSourceRun::Idle,
    }
}

#[test]
fn a_health_source_this_phone_cannot_read_offers_removal_only() {
    for (held, offered) in [(AppleHealth, HealthConnect), (HealthConnect, AppleHealth)] {
        for needs_access in [true, false] {
            let mut source = entry(held, Some(FfiSyncErrorReason::PermissionWithdrawn));
            source.needs_access = needs_access;
            let mut data = account_screen_from(&[source], &[offered, Files]);
            let provider = data.providers.remove(0);
            assert_eq!(provider.state, State::Unavailable);
            assert_eq!(provider.actions, vec![Action::Remove]);
            assert_eq!(provider.last_error_reason, None);
        }
    }
}
