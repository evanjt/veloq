//! Scenario: a library's sources are read for the account page in each place a
//! provider can stand.
//!
//! Expected behaviour: a credential that is missing or refused reads as a key
//! needed, a run in progress outranks an old refusal, each state offers the
//! actions that work in it, and a removed provider can be added again.

use super::{account_screen_data, account_screen_from};
use crate::net::sync::FfiSyncErrorReason;
use crate::persistence::PersistentEngine;
use crate::persistence::library_sources::{
    FfiLibrarySourceEntry,
    FfiSourceKind::{self, AppleHealth, Files, Garmin, HealthConnect, Intervals, Phone},
    FfiSourceRun, FfiSourceScheme, FfiSourceState, add, clear_refusal, get, stamp_error,
};
use crate::{FfiProvider, FfiProviderAction as Action, FfiProviderState as State};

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

fn only(source: FfiLibrarySourceEntry) -> FfiProvider {
    let mut data = account_screen_from(&[source], &FfiSourceKind::ADDABLE);
    assert_eq!(data.providers.len(), 1);
    data.providers.remove(0)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_provider_with_no_credential_needs_one_whatever_its_run_says() {
    let mut source = entry(Garmin, None);
    source.run = FfiSourceRun::Paused {
        resumes_at_ms: 9000.0,
    };
    source.state = FfiSourceState::SignInNeeded;
    let provider = only(source);
    assert_eq!(provider.state, State::KeyNeeded);
    assert_eq!(provider.actions, vec![Action::Reconnect, Action::Remove]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn intervals_offers_the_other_sign_in_only_while_it_holds_one() {
    let refused = only(entry(Intervals, Some(FfiSyncErrorReason::Unauthorized)));
    assert_eq!(refused.state, State::KeyNeeded);
    assert_eq!(
        refused.actions,
        vec![Action::Reconnect, Action::UseApiKey, Action::Remove]
    );

    let mut signed_out = entry(Intervals, None);
    signed_out.state = FfiSourceState::SignInNeeded;
    let signed_out = only(signed_out);
    assert_eq!(signed_out.state, State::KeyNeeded);
    assert_eq!(signed_out.actions, vec![Action::Reconnect, Action::Remove]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_run_in_progress_or_held_back_outranks_an_old_refusal() {
    let mut source = entry(Garmin, Some(FfiSyncErrorReason::Unauthorized));
    source.run = FfiSourceRun::Running;
    let reading = only(source.clone());
    assert_eq!(reading.state, State::Reading);
    assert_eq!(reading.actions, vec![Action::Remove]);

    source.run = FfiSourceRun::Paused {
        resumes_at_ms: 9000.0,
    };
    let paused = only(source);
    assert_eq!(
        paused.state,
        State::Paused {
            resumes_at_ms: 9000.0
        }
    );
    assert_eq!(paused.actions, vec![Action::PullNow, Action::Remove]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_paused_intervals_sync_is_not_offered_a_pull_and_names_the_other_sign_in() {
    let mut source = entry(Intervals, None);
    source.scheme = Some(FfiSourceScheme::ApiKey);
    source.run = FfiSourceRun::Paused {
        resumes_at_ms: 9000.0,
    };
    assert_eq!(only(source).actions, vec![Action::UseOauth, Action::Remove]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failure_that_is_not_the_credential_leaves_the_provider_connected() {
    let unreachable = only(entry(Garmin, Some(FfiSyncErrorReason::Network)));
    assert_eq!(unreachable.state, State::Connected);
    assert_eq!(
        unreachable.last_error_reason,
        Some(FfiSyncErrorReason::Network)
    );
    assert_eq!(unreachable.actions, vec![Action::PullNow, Action::Remove]);

    let withdrawn = only(entry(
        HealthConnect,
        Some(FfiSyncErrorReason::PermissionWithdrawn),
    ));
    assert_eq!(withdrawn.state, State::Connected);
    assert_eq!(withdrawn.actions, vec![Action::Reconnect, Action::Remove]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_health_source_not_allowed_on_this_phone_needs_access_whatever_its_run_says() {
    for run in [FfiSourceRun::Idle, FfiSourceRun::Running] {
        for reason in [None, Some(FfiSyncErrorReason::PermissionWithdrawn)] {
            let mut source = entry(HealthConnect, reason);
            source.needs_access = true;
            source.run = run;
            let provider = only(source);
            assert_eq!(provider.state, State::AccessNeeded);
            assert_eq!(provider.actions, vec![Action::Reconnect, Action::Remove]);
        }
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_removed_provider_is_listed_apart_and_can_be_added_where_the_build_offers_it() {
    let mut garmin = entry(Garmin, Some(FfiSyncErrorReason::Unauthorized));
    garmin.enabled = false;
    garmin.state = FfiSourceState::Removed;
    garmin.last_success_at = Some(500.0);
    let sources = [entry(Files, None), garmin];

    let data = account_screen_from(&sources, &[AppleHealth, Phone, Garmin, Files]);
    assert_eq!(
        data.providers.iter().map(|p| p.kind).collect::<Vec<_>>(),
        vec![Files]
    );
    assert_eq!(data.removed.len(), 1);
    assert_eq!(data.removed[0].kind, Garmin);
    assert_eq!(data.removed[0].last_read_at, Some(500.0));
    assert_eq!(
        data.addable.iter().map(|a| a.kind).collect::<Vec<_>>(),
        vec![Garmin, AppleHealth],
        "kind order, never this phone"
    );

    let hidden = account_screen_from(&sources, &[]);
    assert!(hidden.addable.is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_accepted_key_clears_a_refusal_and_no_other_failure() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, Garmin, None, None, 100).unwrap();
    let after = |reason| {
        stamp_error(db, Garmin, reason).unwrap();
        clear_refusal(db, Garmin).unwrap();
        get(db, Garmin).unwrap().unwrap().last_error_reason
    };
    assert_eq!(after(FfiSyncErrorReason::Unauthorized), None);
    assert_eq!(
        after(FfiSyncErrorReason::Network),
        Some(FfiSyncErrorReason::Network)
    );
}

/// Expected behaviour: the name key of every kind is a string in the app's
/// root bundle, since a key with no string prints as itself on the row.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_kind_is_named_in_the_root_bundle() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../src/i18n/locales/en-GB.json");
    let bundle: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).expect("the bundle")).expect("parses");
    for kind in [Intervals, Garmin, Files, Phone, HealthConnect, AppleHealth] {
        let key = kind.label_key();
        let name = key
            .split('.')
            .try_fold(&bundle, |node, part| node.get(part));
        assert!(name.is_some_and(serde_json::Value::is_string), "{key}");
    }
}

/// Scenario: a library reads a Garmin key and an intervals.icu account, and
/// Garmin holds four rides: two intervals.icu holds too, one a file holds too
/// and one nothing else holds.
///
/// Expected behaviour: the read says what removing each provider leaves, the
/// rides kept by each other connected holder apart from those no other holds,
/// and the removal then leaves as many without a holder as it said. A holder
/// that is gone or whose source was removed keeps nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn removing_a_provider_is_told_by_holder_before_it_is_done() {
    use crate::persistence::library_sources::remove_source;
    use crate::persistence::profile::{FfiProfileField, record_source_value};
    use crate::persistence::ride_sources::{depart, record};
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, Garmin, None, None, 100).unwrap();
    add(db, Intervals, None, Some("a1"), 100).unwrap();
    for ride in ["both-1", "both-2", "filed", "alone", "server"] {
        db.execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES (?1, 'Ride', 0, 0, 0, 0)",
            [ride],
        )
        .unwrap();
        if ride != "server" {
            record(db, ride, Garmin, "", ride, 100).unwrap();
        }
    }
    for ride in ["both-1", "both-2", "alone", "server"] {
        record(db, ride, Intervals, "a1", ride, 100).unwrap();
    }
    depart(db, Intervals, "a1", "alone", 150).unwrap();
    record(db, "filed", Files, "", "filed", 100).unwrap();
    let today = chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
    record_source_value(db, Garmin, FfiProfileField::Name, "Ada", today, 100).unwrap();

    let told = |kind| {
        let data = account_screen_data(db, &[]).unwrap();
        let provider = data.providers.into_iter().find(|p| p.kind == kind);
        let removal = provider.expect("a connected provider").removal;
        let shared: Vec<_> = removal.shared.iter().map(|s| (s.kind, s.rides)).collect();
        (shared, removal.only_here, removal.forgets_profile)
    };
    assert_eq!(told(Garmin), (vec![(Files, 1), (Intervals, 2)], 1, true));
    assert_eq!(told(Intervals), (vec![(Garmin, 2)], 1, false));

    remove_source(db, Files, 200).unwrap();
    assert_eq!(told(Garmin), (vec![(Intervals, 2)], 2, true));

    let done = remove_source(db, Garmin, 300).unwrap();
    assert_eq!(done.rides_left_unheld, 2);
    assert_eq!(told(Intervals), (vec![], 3, false));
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_library_is_shown_what_adding_intervals_brings() {
    use crate::persistence::library::capabilities::{FfiDataKind as K, FfiNotifyTiming};
    let data = account_screen_from(&[entry(Garmin, None)], &FfiSourceKind::ADDABLE);
    assert_eq!(data.compare.now.notify, FfiNotifyTiming::OnOpen);
    let adding = data
        .compare
        .adding
        .iter()
        .find(|a| a.kind == Intervals)
        .expect("intervals.icu is addable");
    for kind in [K::Calendar, K::SelfReport, K::ActivityExtras] {
        assert!(adding.adds.contains(&kind), "{kind:?}");
    }
    assert_eq!(adding.set.notify, FfiNotifyTiming::Push);
    assert!(!data.compare.adding.iter().any(|a| a.kind == Garmin));
}
