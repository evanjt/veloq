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
/// way the ladder dates a ride, so it is off by the athlete's UTC offset, which
/// runs from UTC-12 to UTC+14. A start that cannot be read is not announced.
pub(crate) fn is_recent_local(start_local: Option<&str>, now: DateTime<Utc>) -> bool {
    crate::net::sync::start_date_to_timestamp(start_local)
        .and_then(|at| DateTime::from_timestamp(at, 0))
        .is_some_and(|start| is_news_within_offset(start, now))
}

/// Whether a ride whose detail names `start_utc` is recent enough to announce at
/// `now`. The UTC instant decides whenever the detail carries one that reads;
/// otherwise the local wall clock does, as [`is_recent_local`] judges it.
pub(crate) fn is_recent_detail(
    start_utc: Option<&str>,
    start_local: Option<&str>,
    now: DateTime<Utc>,
) -> bool {
    start_utc
        .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
        .map(|start| start.with_timezone(&Utc))
        .map_or_else(
            || is_recent_local(start_local, now),
            |start| is_news(start, now),
        )
}

fn is_news(start: DateTime<Utc>, now: DateTime<Utc>) -> bool {
    start <= now && now - start <= ANNOUNCE_WITHIN
}

/// The slack a local wall clock needs at each end: it may read this far ahead of
/// the instant the ride began (UTC+14), and its age may read this far more (UTC-12
/// against the 48 hour window).
const OFFSET_SLACK: Duration = Duration::hours(14);

fn is_news_within_offset(start: DateTime<Utc>, now: DateTime<Utc>) -> bool {
    start <= now + OFFSET_SLACK && now - start <= ANNOUNCE_WITHIN + OFFSET_SLACK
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
    let mut times = runs::RunTimes::starting_now();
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
    let answer = runs::timed(&mut times.ladder_ms, || {
        activity_notification_entry(key, name, &gate)
    });
    let (outcome, mut entry, detail) = match answer {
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
            times,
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
        let (title, body) = conn
            .query_row(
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
            .ok()?;
        // The ladder's rung and the placement the run was given are recorded
        // with the claim. A ride with none, from an earlier version, reads as
        // a recorded entry that is a first post.
        let (rung, placement) = conn
            .query_row(
                "SELECT rung, placement FROM push_claims
                 WHERE activity_id = ? AND placement <> 'withhold'
                 ORDER BY ts DESC, id DESC LIMIT 1",
                [key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .unwrap_or_default();
        Some(crate::FfiPulledRideEntry {
            title,
            body,
            kind: crate::notifications::kind_for_rung(&rung).to_string(),
            replace: placement == "replace",
        })
    })
    .flatten()
}

/// The entry recorded for a pulled ride, as the app presents it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPulledRideEntry {
    pub title: String,
    pub body: String,
    /// The registry kind that gates the finding, which names the Android
    /// channel. `recorded` for a plain entry.
    pub kind: String,
    /// An update of an entry the platform already confirmed, shown only while
    /// that entry is still in the tray.
    pub replace: bool,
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
                body: "Shown body".into(),
                kind: "recorded".into(),
                replace: false,
            })
        );
        assert_eq!(posted_runs(KEY), 1);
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
                times: runs::RunTimes::default(),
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

    /// Scenario: a ride that started an hour ago, read by an athlete in each
    /// zone from UTC-12 to UTC+14. The detail names only the local wall clock,
    /// which reads as UTC, so the start lands between nine hours behind and
    /// thirteen hours ahead of the instant it is judged at.
    ///
    /// Expected behaviour: the ride is news in every zone.
    #[test]
    fn a_local_start_an_hour_old_is_news_in_every_zone() {
        let now = DateTime::parse_from_rfc3339("2026-09-18T12:00:00Z")
            .expect("a fixed instant")
            .with_timezone(&Utc);
        let started = now - Duration::hours(1);
        for offset in -12..=14 {
            let local = (started + Duration::hours(offset))
                .format("%Y-%m-%dT%H:%M:%S")
                .to_string();
            assert!(
                is_recent_local(Some(&local), now),
                "a ride started an hour ago, read as {local} at UTC{offset:+}, was not news"
            );
        }
    }

    /// Scenario: a detail that carries the UTC start decides by it. Its local
    /// wall clock reads an hour ago, but the UTC start is fifty hours old.
    ///
    /// Expected behaviour: the ride is not news, and a detail with no UTC start
    /// falls back to the local reading.
    #[test]
    fn the_utc_start_decides_over_the_local_reading() {
        let now = DateTime::parse_from_rfc3339("2026-09-18T12:00:00Z")
            .expect("a fixed instant")
            .with_timezone(&Utc);
        assert!(!is_recent_detail(
            Some("2026-09-16T10:00:00Z"),
            Some("2026-09-18T11:00:00"),
            now
        ));
        assert!(is_recent_detail(
            Some("2026-09-18T11:00:00Z"),
            Some("2026-09-18T21:00:00"),
            now
        ));
        assert!(is_recent_detail(None, Some("2026-09-18T21:00:00"), now));
        assert!(is_recent_detail(
            Some("not a time"),
            Some("2026-09-18T21:00:00"),
            now
        ));
    }
}
