//! The account page's read: every provider once, with its state and actions.

use crate::error::VeloqError;
use crate::net::sync::FfiSyncErrorReason;
use crate::persistence::fitness::sport_settings;
use crate::persistence::library::capabilities::{FfiAvailability, hypothetical_source, source_set};
use crate::persistence::library_sources::{
    self, FfiLibrarySourceEntry, FfiSourceKind, FfiSourceRun, FfiSourceScheme, FfiSourceState,
};
use crate::persistence::profile;
use crate::{
    FfiAccountScreenData, FfiAddableProvider, FfiAddingProvider, FfiProvider, FfiProviderAction,
    FfiProviderRemoval, FfiProviderState, FfiRemovedProvider, FfiSharedRides, FfiSourceComparison,
};

/// The account page's providers. `offers` is the kinds this build and phone
/// can connect, which only the app knows.
pub fn account_screen_data(
    conn: &rusqlite::Connection,
    offers: &[FfiSourceKind],
) -> Result<FfiAccountScreenData, VeloqError> {
    let mut sources =
        library_sources::list(conn).map_err(|error| VeloqError::database(error.to_string()))?;
    crate::objects::settings::fill_runs(&mut sources);
    let mut data = account_screen_from(&sources, offers);
    fill_removals(conn, &mut data.providers)
        .map_err(|error| VeloqError::database(error.to_string()))?;
    Ok(data)
}

/// Say for each provider what removing it would leave and delete, the other
/// holders in the order the providers are listed.
fn fill_removals(
    conn: &rusqlite::Connection,
    providers: &mut [FfiProvider],
) -> rusqlite::Result<()> {
    let held = library_sources::rides_by_holder(conn)?;
    let listed: Vec<_> = providers.iter().map(|provider| provider.kind).collect();
    for provider in providers {
        let kind = provider.kind;
        let rides_with = |also| {
            held.iter()
                .find(|held| held.kind == kind && held.also == also)
                .map(|held| held.rides)
        };
        provider.removal = FfiProviderRemoval {
            shared: listed
                .iter()
                .filter_map(|&other| {
                    Some(FfiSharedRides {
                        kind: other,
                        label_key: other.label_key().to_string(),
                        rides: rides_with(Some(other))?,
                    })
                })
                .collect(),
            only_here: rides_with(None).unwrap_or(0),
            forgets_profile: profile::holds_source(conn, kind)?
                || sport_settings::holds_source(conn, kind)?,
        };
    }
    Ok(())
}

/// [`account_screen_data`] from the library's sources, each with its state
/// settled against the held credentials and its run filled. What removing one
/// would do needs the database and is left empty.
pub(crate) fn account_screen_from(
    sources: &[FfiLibrarySourceEntry],
    offers: &[FfiSourceKind],
) -> FfiAccountScreenData {
    let connected = |kind| sources.iter().any(|s| s.enabled && s.kind == kind);
    let addable: Vec<FfiSourceKind> = FfiSourceKind::ADDABLE
        .into_iter()
        .filter(|kind| offers.contains(kind) && !connected(*kind))
        .collect();
    FfiAccountScreenData {
        compare: compare_adding(sources, &addable),
        providers: sources
            .iter()
            .filter(|source| source.enabled)
            .map(|source| {
                let state = provider_state(source, offers);
                FfiProvider {
                    kind: source.kind,
                    label_key: source.kind.label_key().to_string(),
                    scheme: source.scheme,
                    state,
                    last_read_at: source.last_success_at,
                    last_error_reason: source
                        .last_error_reason
                        .filter(|_| state != FfiProviderState::Unavailable),
                    actions: provider_actions(source, state),
                    removal: FfiProviderRemoval::default(),
                }
            })
            .collect(),
        removed: sources
            .iter()
            .filter(|source| !source.enabled)
            .map(|source| FfiRemovedProvider {
                kind: source.kind,
                label_key: source.kind.label_key().to_string(),
                scheme: source.scheme,
                last_read_at: source.last_success_at,
            })
            .collect(),
        addable: addable
            .into_iter()
            .map(|kind| FfiAddableProvider {
                kind,
                label_key: kind.label_key().to_string(),
            })
            .collect(),
    }
}

/// What the library's sources bring now, and with each of `addable` added. An
/// added intervals.icu signs in by OAuth, the sign-in that pushes.
fn compare_adding(
    sources: &[FfiLibrarySourceEntry],
    addable: &[FfiSourceKind],
) -> FfiSourceComparison {
    let now = source_set(sources);
    let supplied = |set: &crate::persistence::library::capabilities::FfiSourceSet| {
        set.rows
            .iter()
            .filter(|c| c.availability == FfiAvailability::Supplied)
            .map(|c| c.kind)
            .collect::<Vec<_>>()
    };
    let before = supplied(&now);
    let adding = addable
        .iter()
        .map(|&kind| {
            let scheme = (kind == FfiSourceKind::Intervals).then_some(FfiSourceScheme::Oauth);
            let mut with = sources.to_vec();
            with.push(hypothetical_source(kind, scheme));
            let set = source_set(&with);
            let adds = supplied(&set)
                .into_iter()
                .filter(|k| !before.contains(k))
                .collect();
            FfiAddingProvider { kind, set, adds }
        })
        .collect();
    FfiSourceComparison { now, adding }
}

/// A run in progress or held back outranks the refusal an earlier run left,
/// since the credential in use now may be a newer one. Nothing outranks a
/// permission this phone has not given or a credential that is not held, and a
/// health store this phone cannot read outranks them all.
fn provider_state(source: &FfiLibrarySourceEntry, offers: &[FfiSourceKind]) -> FfiProviderState {
    if matches!(
        source.kind,
        FfiSourceKind::HealthConnect | FfiSourceKind::AppleHealth
    ) && !offers.contains(&source.kind)
    {
        return FfiProviderState::Unavailable;
    }
    if source.needs_access {
        return FfiProviderState::AccessNeeded;
    }
    if source.state == FfiSourceState::SignInNeeded {
        return FfiProviderState::KeyNeeded;
    }
    match source.run {
        FfiSourceRun::Running => FfiProviderState::Reading,
        FfiSourceRun::Paused { resumes_at_ms } => FfiProviderState::Paused { resumes_at_ms },
        FfiSourceRun::Idle
            if source
                .last_error_reason
                .is_some_and(FfiSyncErrorReason::is_credential) =>
        {
            FfiProviderState::KeyNeeded
        }
        FfiSourceRun::Idle => FfiProviderState::Connected,
    }
}

/// What a provider allows in `state`, in the order a row offers it. An
/// intervals.icu source with no credential has no sign-in to swap for another.
fn provider_actions(
    source: &FfiLibrarySourceEntry,
    state: FfiProviderState,
) -> Vec<FfiProviderAction> {
    let credential_owed = matches!(
        state,
        FfiProviderState::KeyNeeded | FfiProviderState::AccessNeeded
    );
    let permission_withdrawn =
        source.last_error_reason == Some(FfiSyncErrorReason::PermissionWithdrawn);
    if state == FfiProviderState::Unavailable {
        return vec![FfiProviderAction::Remove];
    }
    let mut actions = Vec::new();
    if credential_owed || permission_withdrawn {
        actions.push(FfiProviderAction::Reconnect);
    } else if can_pull(source.kind, state) {
        actions.push(FfiProviderAction::PullNow);
    }
    if source.kind == FfiSourceKind::Intervals && source.state == FfiSourceState::Connected {
        actions.push(if source.scheme == Some(FfiSourceScheme::ApiKey) {
            FfiProviderAction::UseOauth
        } else {
            FfiProviderAction::UseApiKey
        });
    }
    actions.push(FfiProviderAction::Remove);
    actions
}

/// Whether a read of `kind` can be asked for now. Garmin's paused pass goes on
/// when asked; intervals.icu's waits for the time the server named.
fn can_pull(kind: FfiSourceKind, state: FfiProviderState) -> bool {
    match kind {
        FfiSourceKind::Files | FfiSourceKind::Phone => false,
        FfiSourceKind::Garmin => state != FfiProviderState::Reading,
        FfiSourceKind::Intervals | FfiSourceKind::HealthConnect | FfiSourceKind::AppleHealth => {
            state == FfiProviderState::Connected
        }
    }
}

#[cfg(test)]
#[path = "../tests/account_screen.rs"]
mod tests;
