//! The post-ride notification for a ride the phone brought in itself: a Garmin
//! original it pulled, or a session it read from a health store.
//!
//! intervals.icu announces a ride through a webhook the worker turns into a
//! push. A Garmin ride it serves as a stub may never be announced that way, so
//! the pull that stores the original announces it. The entry is built by the
//! same function the push builds it with and recorded in the same table, so
//! the ride is announced once whichever route reaches the phone first: the
//! record of one row of the ride stops the other.

use super::claims::ClaimPath;
use super::{
    Entry, PushRunOutcome, activity_notification_entry, fallback_entry, handler_gate, runs,
};
use crate::persistence::SourceKind;
use crate::persistence::library::capabilities::{
    FfiAvailability, FfiDataKind, library_capabilities,
};
use crate::persistence::library::pull::read_is_unprompted;
use crate::persistence::library::sources::{self, FfiSourceKind};
use chrono::{DateTime, Duration, NaiveDateTime, Utc};
use std::thread::JoinHandle;

/// How old a ride may be, from its start, and still be announced when the pull
/// stores it. The backfill and the first window reach back months: those rides
/// are history, not news.
pub(crate) const ANNOUNCE_WITHIN: Duration = Duration::hours(48);

/// Whether a ride that started at `start_gmt` (Garmin's `YYYY-MM-DD HH:MM:SS`
/// in UTC) is recent enough to announce at `now`. A start that cannot be read
/// is not announced.
pub(crate) fn is_recent(start_gmt: Option<&str>, now: DateTime<Utc>) -> bool {
    start_gmt
        .and_then(|t| NaiveDateTime::parse_from_str(t, "%Y-%m-%d %H:%M:%S").ok())
        .is_some_and(|start| is_news(start.and_utc(), now))
}

/// Whether a ride whose detail names `start_local` is recent enough to announce
/// at `now`. The start is intervals.icu's local wall-clock time, read as UTC the
/// way the ladder dates a ride, so it is off by the athlete's UTC offset. A start
/// that cannot be read is not announced.
pub(crate) fn is_recent_local(start_local: Option<&str>, now: DateTime<Utc>) -> bool {
    crate::net::sync::start_date_to_timestamp(start_local)
        .and_then(|at| DateTime::from_timestamp(at, 0))
        .is_some_and(|start| is_news(start, now))
}

fn is_news(start: DateTime<Utc>, now: DateTime<Utc>) -> bool {
    start <= now && now - start <= ANNOUNCE_WITHIN
}

/// Announce the ride `key`, newly placed by a read of the health store `store`,
/// when a launch or a return to the foreground asked for the read, the ride is
/// recent and the library can notify. The work runs on its own thread, since
/// the read stores each session on the app's thread; the handle is that thread.
pub(crate) fn announce_read_ride(
    install: u64,
    store: SourceKind,
    key: &str,
    start_unix: i64,
) -> Option<JoinHandle<()>> {
    let kind = match store {
        SourceKind::HealthConnect => FfiSourceKind::HealthConnect,
        SourceKind::AppleHealth => FfiSourceKind::AppleHealth,
        _ => return None,
    };
    let recent = DateTime::from_timestamp(start_unix, 0).is_some_and(|at| is_news(at, Utc::now()));
    if !recent || !read_is_unprompted(install, kind) || !library_notifies() {
        return None;
    }
    let key = key.to_string();
    std::thread::Builder::new()
        .name("veloq-announce".to_string())
        .spawn(move || {
            let settled = super::ready_stored_ride(install, &key);
            let name = crate::persistence::read_pool::with_read_conn(|conn| {
                conn.query_row(
                    "SELECT name FROM activity_metrics WHERE activity_id = ?1",
                    [&key],
                    |row| row.get::<_, String>(0),
                )
                .ok()
            })
            .flatten();
            announce_pulled_ride(
                install,
                &key,
                name.as_deref().unwrap_or_default(),
                Arrival {
                    path: ClaimPath::HealthRead,
                    settled,
                },
            );
        })
        .map_err(|e| log::warn!("[push] no thread to announce a ride: {e}"))
        .ok()
}

/// Whether a connected source lets the phone tell the athlete of a change.
fn library_notifies() -> bool {
    let Ok(Ok(mut sources)) = crate::error::with_reader(sources::list) else {
        return false;
    };
    crate::objects::settings::fill_runs(&mut sources);
    library_capabilities(&sources)
        .iter()
        .any(|c| c.kind == FfiDataKind::LocalNotify && c.availability == FfiAvailability::Supplied)
}

/// How a pulled ride reached the library, for the record of what its entry
/// claims.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Arrival {
    pub path: ClaimPath,
    /// Whether its route settled before the ladder read, `None` when nothing
    /// was waited on.
    pub settled: Option<bool>,
}

/// Whether the athlete's notification preferences let an entry post at all.
pub(crate) fn notifications_on() -> bool {
    let row = crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::settings::setting_from(
            conn,
            crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
        )
        .ok()
        .flatten()
    })
    .flatten();
    handler_gate(row.as_deref()).is_some()
}

/// Announce the stored ride `key`, once. Returns whether an entry was
/// put forward for the app to post: false when notifications are off, or when
/// a run for any row of this ride already put an entry in the tray.
pub(crate) fn announce_pulled_ride(install: u64, key: &str, name: &str, arrival: Arrival) -> bool {
    let row = crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::settings::setting_from(
            conn,
            crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
        )
        .ok()
        .flatten()
    })
    .flatten();
    let Some(gate) = handler_gate(row.as_deref()) else {
        return false;
    };
    let (outcome, mut entry, detail) = match activity_notification_entry(key, name, &gate) {
        Ok(Ok(entry)) => (PushRunOutcome::Posted, entry, None),
        Ok(Err(quiet)) => (
            quiet.outcome,
            Entry {
                claim: *quiet.claim,
                ..fallback_entry(Some(name))
            },
            None,
        ),
        Err(e) => (PushRunOutcome::Failed, fallback_entry(Some(name)), Some(e)),
    };
    entry.claim.settled = arrival.settled;
    let posts = runs::settle_for(
        install,
        key,
        outcome,
        detail.as_deref(),
        &runs::Posted {
            title: &entry.title,
            body: &entry.body,
            path: arrival.path,
            claim: &entry.claim,
        },
    ) == runs::Placement::Post;
    if posts {
        // Recorded owed until the app confirms it presented the entry: a
        // presentation that fails, or a process that dies first, leaves the
        // ride owed, so a later push still posts and a registration presents
        // it again.
        runs::mark_owed(install, key);
        if crate::observer::is_registered() {
            crate::observer::notify(crate::observer::Announcement::BodyStored {
                kind: RIDE_NOTIFICATION.to_string(),
                activity_id: key.to_string(),
            });
        }
    }
    posts
}

/// Present the rides still owed, now that an observer is registered. A ride
/// stays owed until `confirm_pulled_ride_posted`, so one the app failed to
/// present is presented again. Called at registration.
pub(crate) fn present_owed_rides() {
    let row = crate::persistence::read_pool::with_read_conn(|conn| {
        crate::persistence::settings::setting_from(
            conn,
            crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
        )
        .ok()
        .flatten()
    })
    .flatten();
    if handler_gate(row.as_deref()).is_none() {
        return;
    }
    let oldest = Utc::now().timestamp() - ANNOUNCE_WITHIN.num_seconds();
    for key in runs::owed_rides_since(crate::persistence::engine_install(), oldest) {
        crate::observer::notify(crate::observer::Announcement::BodyStored {
            kind: RIDE_NOTIFICATION.to_string(),
            activity_id: key,
        });
    }
}

/// Record that the app presented the entry for the pulled ride `key`, with the
/// title and body it showed. The ride is announced from here on, and a later
/// push for it posts nothing.
pub(crate) fn confirm_pulled_ride_posted(install: u64, key: &str, title: &str, body: &str) {
    runs::confirm_posted(install, key, title, body);
}

/// The title and body recorded for the pulled ride `key` when it was
/// announced: the entry the app posts. Whatever the ladder found, a plain entry
/// included, is what was recorded, so the app presents this rather than
/// building the entry a second time and finding a quiet ride empty. `None`
/// when no entry was recorded for the ride.
pub(crate) fn recorded_entry(key: &str) -> Option<crate::FfiPulledRideEntry> {
    crate::persistence::read_pool::with_read_conn(|conn| {
        conn.query_row(
            "SELECT posted_title, posted_body FROM push_runs
             WHERE activity_id = ? AND posted_title IS NOT NULL
             ORDER BY ts DESC, id DESC LIMIT 1",
            [key],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                ))
            },
        )
        .ok()
    })
    .flatten()
    .map(|(title, body)| crate::FfiPulledRideEntry { title, body })
}

/// The entry recorded for a pulled ride, as the app presents it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPulledRideEntry {
    pub title: String,
    pub body: String,
}

/// The `body_stored` kind that tells the app a pulled ride has an entry to post.
pub(crate) const RIDE_NOTIFICATION: &str = "ride_notification";

#[cfg(test)]
mod tests {
    use super::*;

    const PULLED: Arrival = Arrival {
        path: ClaimPath::GarminPull,
        settled: Some(true),
    };
    use crate::test_globals::serial_global_state;

    const KEY: &str = "src-garmin-7001";

    fn engine_with(preferences: &str) -> tempfile::TempDir {
        let tmp = crate::test_globals::seeded_global_engine();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting(
                    crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
                    preferences,
                )
                .expect("the preferences");
        })
        .expect("the engine");
        tmp
    }

    /// An intervals.icu stub of the ride: it names the Garmin id and nothing else.
    fn store_stub(id: &str, external: &str) {
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .execute(
                    "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, ?2)",
                    rusqlite::params![
                        id,
                        format!(r#"{{"id":"{id}","source":"GARMIN_CONNECT","external_id":"{external}"}}"#)
                    ],
                )
                .expect("the stub");
        })
        .expect("the engine");
    }

    /// The holder the pull records for the ride before it is announced.
    fn hold_garmin_original() {
        use crate::persistence::ride_sources::record;
        use crate::persistence::source_kind::SourceKind;
        crate::persistence::with_persistent_engine(|engine| {
            record(&engine.db, KEY, SourceKind::Garmin, "", "7001", 1).expect("the holder");
        })
        .expect("the engine");
    }

    fn posted_runs(id: &str) -> i64 {
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM push_runs WHERE activity_id = ?1 AND posted_title IS NOT NULL",
                    [id],
                    |row| row.get(0),
                )
                .expect("the count")
        })
        .expect("the engine")
    }

    fn webhook_for(id: &str) -> Option<serde_json::Value> {
        crate::net::sync::clear_test_credentials();
        super::super::activity_push_json(id, "i1", None)
            .expect("an answer")
            .map(|json| serde_json::from_str(&json).expect("json"))
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pulled_ride_no_push_announced_posts_one_entry() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();

        assert!(announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        assert_eq!(posted_runs(KEY), 1);
    }

    #[test]
    fn the_same_pulled_ride_is_not_announced_twice() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();

        assert!(announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        assert!(!announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        assert_eq!(posted_runs(KEY), 1);
    }

    #[test]
    fn a_quiet_pulled_ride_records_its_plain_entry_for_the_app_to_present() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();

        assert_eq!(
            recorded_entry(KEY),
            None,
            "nothing is recorded before the announcement"
        );
        assert!(announce_pulled_ride(install, KEY, "Morning Ride", PULLED));

        let entry = recorded_entry(KEY).expect("the recorded entry");
        assert!(!entry.title.is_empty());
        assert_eq!(entry.body, "Morning Ride");
    }

    #[test]
    fn a_webhook_after_a_confirmed_post_for_the_same_ride_posts_nothing() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        crate::observer::set_observer(Some(crate::observer::recorder::Recorder::new()));
        store_stub("i900", "7001");

        assert!(announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        let entry = recorded_entry(KEY).expect("the recorded entry");
        confirm_pulled_ride_posted(install, KEY, &entry.title, &entry.body);
        let answer = webhook_for("i900").expect("the push is answered");

        assert_eq!(answer["repeat"], true, "{answer}");
        assert_eq!(posted_runs("i900"), 0);
        crate::observer::set_observer(None);
    }

    #[test]
    fn a_ride_announced_to_an_observer_but_never_confirmed_still_posts_on_a_webhook() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        crate::observer::set_observer(Some(crate::observer::recorder::Recorder::new()));
        store_stub("i900", "7001");

        assert!(announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        let answer = webhook_for("i900").expect("the push is answered");

        assert_eq!(answer.get("repeat"), None, "{answer}");
        assert_eq!(posted_runs("i900"), 1);
        crate::observer::set_observer(None);
    }

    #[test]
    fn an_unconfirmed_ride_is_presented_again_at_registration_until_confirmed() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        let first = crate::observer::recorder::Recorder::new();
        crate::observer::set_observer(Some(first.clone()));

        assert!(announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        crate::observer::set_observer(None);

        let second = crate::observer::recorder::Recorder::new();
        crate::observer::set_observer(Some(second.clone()));
        crate::push::present_owed_rides();
        assert_eq!(
            second.events(),
            vec![format!("body_stored:{RIDE_NOTIFICATION}:{KEY}")]
        );

        confirm_pulled_ride_posted(install, KEY, "Ride recorded", "Morning Ride");
        crate::push::present_owed_rides();
        assert_eq!(
            second.events().len(),
            1,
            "a confirmed ride is not presented again"
        );
        crate::observer::set_observer(None);
    }

    #[test]
    fn an_owed_ride_is_not_presented_once_the_switch_is_off() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        crate::observer::set_observer(None);
        assert!(announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting(
                    crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
                    r#"{"enabled":false}"#,
                )
                .expect("the preferences");
        })
        .expect("the engine");

        let recorder = crate::observer::recorder::Recorder::new();
        crate::observer::set_observer(Some(recorder.clone()));
        crate::push::present_owed_rides();

        assert!(recorder.events().is_empty(), "{:?}", recorder.events());
        crate::observer::set_observer(None);
    }

    #[test]
    fn an_owed_ride_older_than_news_is_not_presented() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        crate::observer::set_observer(None);
        assert!(announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .execute(
                    "UPDATE push_runs SET ts = ts - 1209600 WHERE activity_id = ?1",
                    [KEY],
                )
                .expect("age the row");
        })
        .expect("the engine");

        let recorder = crate::observer::recorder::Recorder::new();
        crate::observer::set_observer(Some(recorder.clone()));
        crate::push::present_owed_rides();

        assert!(recorder.events().is_empty(), "{:?}", recorder.events());
        crate::observer::set_observer(None);
    }

    #[test]
    fn confirming_records_the_text_the_app_presented() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();

        assert!(announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        confirm_pulled_ride_posted(install, KEY, "Shown title", "Shown body");

        assert_eq!(
            recorded_entry(KEY),
            Some(crate::FfiPulledRideEntry {
                title: "Shown title".into(),
                body: "Shown body".into()
            })
        );
        assert_eq!(posted_runs(KEY), 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_pulled_with_no_observer_is_owed_and_a_later_webhook_still_posts() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        crate::observer::set_observer(None);
        store_stub("i900", "7001");

        announce_pulled_ride(install, KEY, "Morning Ride", PULLED);
        let answer = webhook_for("i900").expect("the push is answered");

        assert_eq!(answer.get("repeat"), None, "{answer}");
        assert_eq!(posted_runs("i900"), 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_owed_is_presented_when_an_observer_registers() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        crate::observer::set_observer(None);

        announce_pulled_ride(install, KEY, "Morning Ride", PULLED);
        let recorder = crate::observer::recorder::Recorder::new();
        crate::observer::set_observer(Some(recorder.clone()));
        crate::push::present_owed_rides();

        assert_eq!(
            recorder.events(),
            vec![format!("body_stored:{RIDE_NOTIFICATION}:{KEY}")]
        );
        confirm_pulled_ride_posted(install, KEY, "Ride recorded", "Morning Ride");
        crate::push::present_owed_rides();
        assert_eq!(
            recorder.events().len(),
            1,
            "a confirmed ride is not presented again"
        );
        crate::observer::set_observer(None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_webhook_first_leaves_the_pull_nothing_to_announce() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        store_stub("i900", "7001");
        hold_garmin_original();

        let answer = webhook_for("i900").expect("the push is answered");
        assert_eq!(answer.get("repeat"), None, "{answer}");
        runs::confirm_push_posted(
            install,
            "i900",
            answer["title"].as_str().expect("a title"),
            answer["body"].as_str().expect("a body"),
        );

        assert!(!announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        assert_eq!(posted_runs(KEY), 0);
    }

    /// Scenario: on a platform whose extension delivers every entry it is
    /// handed, a webhook run answers with repeat false.
    ///
    /// Expected behaviour: the entry is still recorded as posted, so the pull
    /// that follows does not announce the ride a second time.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_webhook_whose_platform_always_delivers_is_recorded_as_posted() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        store_stub("i900", "7001");
        hold_garmin_original();

        let json = super::super::settle_with(
            false,
            install,
            "i900",
            crate::push::runs::PushRunOutcome::Posted,
            None,
            super::super::Entry {
                title: "Route PR".into(),
                body: "Hill".into(),
                ..Default::default()
            },
            ClaimPath::of_webhook(),
        );
        assert!(!json.contains("repeat"), "{json}");

        assert!(!announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
    }

    /// Scenario: a webhook announced the ride under the intervals.icu id
    /// while nothing held it. The pull then stored the original, which took
    /// the id and absorbed the stub, so nothing is stored under the id any
    /// more.
    ///
    /// Expected behaviour: the run under the id counts as an announcement of
    /// the row that now holds it, so the pull announces nothing.
    #[test]
    fn a_webhook_announced_before_the_original_took_its_id_leaves_the_pull_nothing() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        let placement = runs::settle_for(
            install,
            "i900",
            PushRunOutcome::Posted,
            None,
            &runs::Posted {
                title: "Route PR",
                body: "Hill",
                path: ClaimPath::of_webhook(),
                claim: &crate::push::claims::Claim::default(),
            },
        );
        assert_eq!(placement, runs::Placement::Post);
        runs::confirm_push_posted(install, "i900", "Route PR", "Hill");
        hold_garmin_original();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .execute(
                    "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, '{}')",
                    [KEY],
                )
                .expect("the original");
            crate::persistence::ride_sources::link_intervals(&engine.db, KEY, "i900", 1)
                .expect("the link");
        })
        .expect("the engine");

        assert!(!announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        assert_eq!(posted_runs(KEY), 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn another_garmin_ride_is_announced_on_its_own() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":true}"#);
        let install = crate::persistence::engine_install();
        store_stub("i900", "7001");

        assert!(announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        assert!(announce_pulled_ride(
            install,
            "src-garmin-7002",
            "Evening Ride",
            PULLED
        ));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn notifications_off_announces_nothing() {
        let _guard = serial_global_state();
        let _tmp = engine_with(r#"{"enabled":false}"#);
        let install = crate::persistence::engine_install();

        assert!(!announce_pulled_ride(install, KEY, "Morning Ride", PULLED));
        assert_eq!(posted_runs(KEY), 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn only_a_ride_from_the_last_two_days_is_news() {
        let now = DateTime::parse_from_rfc3339("2026-10-25T12:00:00Z")
            .expect("a time")
            .with_timezone(&Utc);
        assert!(is_recent(Some("2026-10-25 08:00:00"), now));
        assert!(is_recent(Some("2026-10-23 12:00:01"), now));
        assert!(!is_recent(Some("2026-10-23 11:59:59"), now));
        assert!(
            !is_recent(Some("2026-10-26 08:00:00"), now),
            "a start in the future"
        );
        assert!(!is_recent(Some("not a time"), now));
        assert!(!is_recent(None, now));
    }
}
