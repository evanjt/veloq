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

#[test]
fn a_withdrawn_permission_answers_access_needed_with_reconnect() {
    let source = entry(HealthConnect, Some(FfiSyncErrorReason::PermissionWithdrawn));
    let mut data = account_screen_from(&[source], &[HealthConnect, Files]);
    let provider = data.providers.remove(0);
    assert_eq!(provider.state, State::AccessNeeded);
    assert_eq!(provider.actions, vec![Action::Reconnect, Action::Remove]);
    assert_eq!(
        provider.last_error_reason,
        Some(FfiSyncErrorReason::PermissionWithdrawn)
    );
}

#[test]
fn a_paused_source_with_a_withdrawn_permission_stays_paused() {
    let mut source = entry(HealthConnect, Some(FfiSyncErrorReason::PermissionWithdrawn));
    source.run = FfiSourceRun::Paused {
        resumes_at_ms: 42.0,
    };
    let mut data = account_screen_from(&[source], &[HealthConnect, Files]);
    let provider = data.providers.remove(0);
    assert_eq!(
        provider.state,
        State::Paused {
            resumes_at_ms: 42.0
        }
    );
}

/// Scenario: the page lists imported files and phone recordings beside Garmin.
///
/// Expected behaviour: only a source with a connection to end offers Remove.
/// Files and phone recordings stop nothing and re-enable on the next import,
/// so they offer none.
#[test]
fn files_and_phone_recordings_offer_no_removal() {
    use FfiSourceKind::{Garmin, Phone};
    for kind in [Files, Phone] {
        let mut data = account_screen_from(&[entry(kind, None)], &[]);
        let provider = data.providers.remove(0);
        assert!(!provider.actions.contains(&Action::Remove), "{kind:?}");
    }
    let mut data = account_screen_from(&[entry(Garmin, None)], &[]);
    assert!(data.providers.remove(0).actions.contains(&Action::Remove));
}

/// Scenario: a library with nothing connected is offered every kind it can add.
///
/// Expected behaviour: the offers read in the order the add sheet shows them,
/// intervals.icu first, then the phone's health store, Garmin and files, so the
/// sheet and the first screen agree on one order.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn addable_kinds_read_in_the_order_the_sheet_shows_them() {
    use FfiSourceKind::{Garmin, Intervals};
    let data = account_screen_from(&[], &[Intervals, Garmin, Files, HealthConnect, AppleHealth]);
    let order: Vec<FfiSourceKind> = data.addable.iter().map(|offer| offer.kind).collect();
    assert_eq!(order, [Intervals, HealthConnect, AppleHealth, Garmin, Files]);
}

/// Scenario: a library holds one source kind, then a second kind joins.
///
/// Expected behaviour: a lone source names no account, since there is no other
/// to tell it from; once a second kind is connected each provider names its
/// account, and a source with no known or an empty account names none. A
/// removed source's account is not named.
#[test]
fn a_second_kind_makes_each_provider_name_its_account() {
    use FfiSourceKind::{Garmin, Intervals};
    let mut garmin = entry(Garmin, None);
    garmin.account_ref = Some("garmin:55".to_string());
    let mut intervals = entry(Intervals, None);
    intervals.account_ref = Some("i100001".to_string());

    let alone = account_screen_from(std::slice::from_ref(&garmin), &[]);
    assert_eq!(alone.providers[0].account, None);

    let both = account_screen_from(&[intervals.clone(), garmin.clone()], &[]);
    let named: Vec<_> = both.providers.iter().map(|p| p.account.clone()).collect();
    assert_eq!(
        named,
        vec![Some("i100001".to_string()), Some("garmin:55".to_string())]
    );

    garmin.account_ref = Some(String::new());
    let unnamed = account_screen_from(&[intervals.clone(), garmin.clone()], &[]);
    assert_eq!(unnamed.providers[1].account, None);

    garmin.account_ref = Some("garmin:55".to_string());
    garmin.enabled = false;
    let removed = account_screen_from(&[intervals, garmin], &[]);
    assert_eq!(removed.providers.len(), 1);
    assert_eq!(removed.providers[0].account, None);
}

mod removal_stops {
    use super::super::account_screen_at;
    use crate::persistence::PersistentEngine;
    use crate::persistence::library::capabilities::FfiDataKind as Data;
    use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme, add};
    use crate::{FfiAccountScreenData, FfiProviderRemoval};

    const TODAY: i64 = 1_800_000_000 - 1_800_000_000 % 86_400;

    fn removal_of(data: &FfiAccountScreenData, kind: FfiSourceKind) -> FfiProviderRemoval {
        data.providers
            .iter()
            .find(|provider| provider.kind == kind)
            .expect("provider")
            .removal
            .clone()
    }

    /// Store `(id, date, category)` events as one calendar answer.
    fn events(engine: &mut PersistentEngine, events: &[(&str, i64, &str)]) {
        let rows: Vec<(String, i64, String)> = events
            .iter()
            .map(|(id, date, category)| {
                let day = chrono::DateTime::from_timestamp(*date, 0)
                    .expect("day")
                    .format("%Y-%m-%dT%H:%M:%S");
                let raw = format!(
                    "{{\"id\":\"{id}\",\"category\":\"{category}\",\"start_date_local\":\"{day}\"}}"
                );
                ((*id).to_string(), *date, raw)
            })
            .collect();
        let first = events.iter().map(|e| e.1).min().expect("an event");
        let last = events.iter().map(|e| e.1).max().expect("an event");
        engine
            .replace_calendar_events(first, last, &rows)
            .expect("events");
    }

    fn upload(db: &rusqlite::Connection, id: &str, state: &str, confirmed: Option<i64>) {
        db.execute(
            "INSERT INTO ride_uploads (activity_id, target, state, confirmed_at)
             VALUES (?1, 'intervals', ?2, ?3)",
            rusqlite::params![id, state, confirmed],
        )
        .expect("upload");
    }

    fn library() -> PersistentEngine {
        let engine = PersistentEngine::in_memory().expect("engine");
        add(
            &engine.db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::Oauth),
            Some("account"),
            1,
        )
        .unwrap();
        add(&engine.db, FfiSourceKind::Garmin, None, None, 1).unwrap();
        engine
    }

    #[test]
    fn removing_intervals_stops_what_only_it_supplies_and_counts_what_is_owed() {
        let mut engine = library();
        events(
            &mut engine,
            &[
                ("past", TODAY - 86_400, "WORKOUT"),
                ("today", TODAY, "WORKOUT"),
                ("later", TODAY + 3 * 86_400, "WORKOUT"),
            ],
        );
        let db = &engine.db;
        upload(db, "a", "pending", None);
        upload(db, "b", "failed", None);
        upload(db, "c", "uploaded", Some(5));
        upload(db, "d", "localOnly", None);

        let data = account_screen_at(db, &[], TODAY).expect("screen");
        let intervals = removal_of(&data, FfiSourceKind::Intervals);
        for kind in [
            Data::Calendar,
            Data::Search,
            Data::WriteBack,
            Data::RemotePush,
        ] {
            assert!(intervals.stops.contains(&kind), "{kind:?} should stop");
        }
        for kind in [Data::Activities, Data::Wellness] {
            assert!(!intervals.stops.contains(&kind), "{kind:?} should stay");
        }
        assert_eq!(intervals.hidden_planned, 2);
        assert_eq!(intervals.waiting_uploads, 2);

        let garmin = removal_of(&data, FfiSourceKind::Garmin);
        assert!(garmin.stops.is_empty());
        assert_eq!(garmin.hidden_planned, 0);
        assert_eq!(garmin.waiting_uploads, 0);
    }

    #[test]
    fn a_note_a_target_and_a_race_are_not_planned_workouts() {
        let mut engine = library();
        events(
            &mut engine,
            &[
                ("workout", TODAY + 86_400, "WORKOUT"),
                ("note", TODAY + 86_400, "NOTE"),
                ("target", TODAY + 2 * 86_400, "TARGET"),
                ("race", TODAY + 3 * 86_400, "RACE_A"),
            ],
        );
        let db = &engine.db;

        let data = account_screen_at(db, &[], TODAY).expect("screen");
        assert_eq!(
            removal_of(&data, FfiSourceKind::Intervals).hidden_planned,
            1
        );
    }

    #[test]
    fn a_source_alone_counts_nothing_when_nothing_is_stored() {
        let engine = library();
        let data = account_screen_at(&engine.db, &[], TODAY).expect("screen");
        let intervals = removal_of(&data, FfiSourceKind::Intervals);
        assert_eq!(intervals.hidden_planned, 0);
        assert_eq!(intervals.waiting_uploads, 0);
    }
}

mod source_overlap {
    use super::super::account_screen_at;
    use crate::persistence::PersistentEngine;
    use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme, add, stamp_success};
    use crate::persistence::ride_sources::record;

    const TODAY: i64 = 1_800_000_000 - 1_800_000_000 % 86_400;

    fn ride_on_day(engine: &PersistentEngine, id: &str, day: i64, kind: FfiSourceKind) {
        let db = &engine.db;
        db.execute(
            "INSERT OR IGNORE INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES (?1, 'Ride', 0, 0, 0, 0)",
            [id],
        )
        .expect("activity");
        db.execute(
            "INSERT OR IGNORE INTO ride_identity (activity_id, start_local) VALUES (?1, ?2)",
            rusqlite::params![id, day * 86_400 + 3_600],
        )
        .expect("identity");
        record(db, id, kind, "a1", id, 100).unwrap();
    }

    fn library(first_syncs_done: bool) -> PersistentEngine {
        let engine = PersistentEngine::in_memory().expect("engine");
        let db = &engine.db;
        add(
            db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::Oauth),
            Some("a1"),
            1,
        )
        .unwrap();
        add(
            db,
            FfiSourceKind::Garmin,
            Some(FfiSourceScheme::PersonalKey),
            Some("a1"),
            1,
        )
        .unwrap();
        if first_syncs_done {
            stamp_success(db, FfiSourceKind::Intervals, 2).unwrap();
            stamp_success(db, FfiSourceKind::Garmin, 2).unwrap();
        }
        for day in 0..6 {
            ride_on_day(&engine, &format!("i{day}"), day, FfiSourceKind::Intervals);
            ride_on_day(&engine, &format!("g{day}"), day, FfiSourceKind::Garmin);
        }
        engine
    }

    #[test]
    fn two_kinds_on_the_same_days_sharing_no_ride_are_carried_by_the_read() {
        let engine = library(true);
        let data = account_screen_at(&engine.db, &[], TODAY).expect("screen");
        let overlap = data.overlap.expect("overlap");
        assert_eq!(overlap.shared_days, 6);
        assert_eq!(overlap.intervals_rides, 6);
        assert_eq!(overlap.garmin_rides, 6);
        assert_eq!(overlap.shared_rides, 0);
    }

    #[test]
    fn the_overlap_waits_for_the_first_sync_of_both_sources() {
        let engine = library(false);
        let data = account_screen_at(&engine.db, &[], TODAY).expect("screen");
        assert_eq!(data.overlap, None);
        stamp_success(&engine.db, FfiSourceKind::Intervals, 2).unwrap();
        let data = account_screen_at(&engine.db, &[], TODAY).expect("screen");
        assert_eq!(data.overlap, None);
    }

    #[test]
    fn a_library_of_one_kind_carries_no_overlap() {
        let engine = PersistentEngine::in_memory().expect("engine");
        add(&engine.db, FfiSourceKind::Garmin, None, None, 1).unwrap();
        let data = account_screen_at(&engine.db, &[], TODAY).expect("screen");
        assert_eq!(data.overlap, None);
    }
}
