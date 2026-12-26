//! A section found by a detection run that applied after the ride's entry was
//! posted.
//!
//! The push waits a limited time for the ride's detection, and past it the
//! run goes on and applies on its own. The entry already in the tray was built
//! without the section, so a ride that found one is announced a second time
//! as an update of that entry: the same tray identifier, and the sentence the
//! ladder now writes. A ride with no posted entry of its own is not touched,
//! and nor is one whose section is a restore's or a re-cut's, which the ladder
//! does not attribute to it.
//!
//! The iOS extension cannot run detection, and a second visible push there is
//! never sent: the activity screen reads the ladder when it opens, so the
//! finding shows on the next open.

use super::claims::ClaimPath;
use super::{PushRunOutcome, activity_notification_entry, handler_gate, runs};

/// Whether a late section updates the entry the tray holds.
const REPOSTS_LATE_SECTION: bool = !cfg!(target_os = "ios");

/// Look for rides whose posted entry a detection run that has just ended
/// outdated, on a thread of its own: the caller is the end of a detection
/// worker.
pub(crate) fn repost_after_detection(install: u64) {
    if !REPOSTS_LATE_SECTION {
        return;
    }
    let spawned = std::thread::Builder::new()
        .name("veloq-late-section".to_string())
        .spawn(move || {
            repost_late_sections(install);
        });
    if let Err(e) = spawned {
        log::warn!("[push] no thread to update an entry for a late section: {e}");
    }
}

/// The rides whose entry was updated: each posted within the window a section
/// still counts as found by it, and now has a "new section" sentence the entry
/// did not carry. Each is recorded as owed to the app, which presents it.
pub(crate) fn repost_late_sections(install: u64) -> Vec<String> {
    let since = chrono::Utc::now().timestamp() - crate::notifications::NEW_SECTION_WINDOW_SECS;
    let read = crate::persistence::read_pool::with_read_conn(|conn| {
        let row = crate::persistence::settings::setting_from(
            conn,
            crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
        )
        .ok()
        .flatten();
        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT r.activity_id, COALESCE(m.name, '')
                 FROM push_runs r
                 LEFT JOIN activity_metrics m ON m.activity_id = r.activity_id
                 WHERE r.posted_title IS NOT NULL AND r.ts >= ?1
                 ORDER BY r.ts, r.id",
            )
            .ok()?;
        let rides = stmt
            .query_map([since], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .ok()?
            .collect::<rusqlite::Result<Vec<_>>>()
            .ok()?;
        Some((row, rides))
    })
    .flatten();
    let Some((row, rides)) = read else {
        return Vec::new();
    };
    let Some(gate) = handler_gate(row.as_deref()) else {
        return Vec::new();
    };
    rides
        .into_iter()
        .filter(|(key, name)| repost_ride(install, key, name, &gate))
        .map(|(key, _)| key)
        .collect()
}

/// Update the entry of the ride `key` when the ladder now reads a section it
/// found. True when an entry was recorded for the app to present.
fn repost_ride(
    install: u64,
    key: &str,
    name: &str,
    gate: &crate::notifications::preferences::NotificationGate,
) -> bool {
    let mut times = runs::RunTimes::starting_now();
    let answer = runs::timed(&mut times.ladder_ms, || {
        activity_notification_entry(key, name, gate)
    });
    let Ok(Ok(entry)) = answer else {
        return false;
    };
    if entry.claim.rung != Some("new_section") {
        return false;
    }
    // A confirmed entry in the tray is replaced, an unconfirmed one is posted:
    // either way the update is owed to the app.
    let posts = runs::settle_for(
        install,
        key,
        PushRunOutcome::Posted,
        None,
        &runs::Posted {
            title: &entry.title,
            body: &entry.body,
            path: ClaimPath::of_webhook(),
            claim: &entry.claim,
            times,
        },
    ) != runs::Placement::Withhold;
    if posts {
        runs::mark_owed(install, key);
        if crate::observer::is_registered() {
            crate::observer::notify(crate::observer::Announcement::BodyStored {
                kind: super::pulled::RIDE_NOTIFICATION.to_string(),
                activity_id: key.to_string(),
            });
        }
    }
    posts
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_globals::serial_global_state;

    const ENABLED: &str = r#"{"enabled":true}"#;

    /// A global engine holding a ride that arrived a minute ago over a stretch
    /// six earlier rides, a day old, had covered, an entry posted for it with
    /// no section, and the string bundle.
    fn engine_with_posted_ride() -> tempfile::TempDir {
        let tmp = crate::test_globals::seeded_global_engine();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_notification_templates("en-AU", &super::super::tests::bundle())
                .expect("the bundle");
            engine
                .set_setting(
                    crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
                    ENABLED,
                )
                .expect("the preferences");
            let now = chrono::Utc::now().timestamp();
            engine
                .db
                .execute("UPDATE activities SET created_at = ?1", [now - 86_400])
                .expect("older rides");
            engine
                .db
                .execute(
                    "UPDATE activities SET created_at = ?1 WHERE id = 'a0'",
                    [now - 60],
                )
                .expect("the ride");
            engine
                .db
                .execute(
                    "INSERT OR REPLACE INTO activity_metrics (activity_id, name, date, distance,
                        moving_time, elapsed_time, elevation_gain, sport_type)
                     VALUES ('a0', 'Morning Ride', 1700000000, 400.0, 100, 100, 0, 'Ride')",
                    [],
                )
                .expect("the metrics");
        })
        .expect("the engine");
        tmp
    }

    /// Cut a section over the ride and two of the older ones, as a detection
    /// run that applied after the entry was posted.
    fn cut_a_section() {
        crate::persistence::with_persistent_engine(|engine| {
            let stamp = crate::persistence::sections::stamp(chrono::Utc::now());
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES ('s0', 'auto', 'Quarry Lane', 'Ride', '[[46.2,7.3],[46.21,7.3]]',
                        400.0, 0, 1, ?1, 46.2, 46.21, 7.3, 7.31)",
                    [stamp],
                )
                .expect("the section");
            for id in ["a0", "a1", "a2"] {
                engine
                    .db
                    .execute(
                        "INSERT INTO section_activities (section_id, activity_id, direction,
                            start_index, end_index, distance_meters, lap_time, lap_pace)
                         VALUES ('s0', ?1, 'same', 1, 8, 400.0, 100.0, 4.0)",
                        [id],
                    )
                    .expect("the traversal");
            }
        })
        .expect("the engine");
    }

    fn post_plain_entry(install: u64) {
        let claim = super::super::claims::Claim::default();
        let posted = runs::Posted {
            title: "Activity Recorded",
            body: "Morning Ride",
            path: ClaimPath::of_webhook(),
            claim: &claim,
            times: runs::RunTimes::default(),
        };
        let placement = runs::settle_for(
            install,
            "a0",
            PushRunOutcome::NothingWorthPosting,
            None,
            &posted,
        );
        assert_eq!(placement, runs::Placement::Post);
        crate::persistence::with_persistent_engine(|engine| {
            runs::confirm_announced_on(engine, "a0", posted.title, posted.body)
                .expect("the platform confirms the entry");
        })
        .expect("the engine");
    }

    /// Scenario: a ride's entry was posted with no section, then a detection
    /// run applies and cuts a section over it and two older rides.
    ///
    /// Expected behaviour: the ride's entry is rebuilt as "New section found",
    /// recorded as posted again and owed to the app, and the next run finds
    /// nothing more to say.
    #[test]
    fn a_section_cut_after_the_entry_posted_updates_the_entry() {
        let _guard = serial_global_state();
        let _tmp = engine_with_posted_ride();
        let install = crate::persistence::engine_install();
        post_plain_entry(install);
        assert!(repost_late_sections(install).is_empty(), "no section yet");

        cut_a_section();
        assert_eq!(repost_late_sections(install), vec!["a0".to_string()]);

        let (outcome, body): (String, String) =
            crate::persistence::with_persistent_engine(|engine| {
                engine
                    .db
                    .query_row(
                        "SELECT outcome, COALESCE(posted_body, '') FROM push_runs
                         WHERE activity_id = 'a0' AND posted_title IS NOT NULL
                         ORDER BY ts DESC, id DESC LIMIT 1",
                        [],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .expect("the newest entry")
            })
            .expect("the engine");
        assert!(body.starts_with("New section found: Quarry Lane"), "{body}");
        assert_eq!(outcome, PushRunOutcome::Owed.as_str());
        let owed = super::super::recorded_entry("a0").expect("the owed update");
        assert!(
            owed.replace,
            "an update of a confirmed entry is a replacement"
        );
        assert_eq!(owed.kind, "newSection", "it names its own channel");
        let held = crate::persistence::with_persistent_engine(|engine| {
            engine.last_posted_push("a0").expect("read")
        })
        .expect("the engine");
        assert_eq!(
            held.map(|(_, _, body)| body),
            Some("Morning Ride".to_string()),
            "the tray entry stays the confirmed one until the app confirms the update"
        );
        assert!(
            repost_late_sections(install).is_empty(),
            "the same sentence is not posted twice"
        );
    }

    /// Scenario: a ride with no entry of its own posted is on ground a section
    /// was just cut over.
    ///
    /// Expected behaviour: nothing is recorded or announced for it.
    #[test]
    fn a_ride_with_no_posted_entry_is_left_alone() {
        let _guard = serial_global_state();
        let _tmp = engine_with_posted_ride();
        let install = crate::persistence::engine_install();
        cut_a_section();

        assert!(repost_late_sections(install).is_empty());
        let kept = crate::persistence::with_persistent_engine(|engine| {
            engine.last_posted_push("a0").expect("read")
        })
        .expect("the engine");
        assert!(kept.is_none());
    }

    /// Scenario: the section is a re-cut that came long after the ride.
    ///
    /// Expected behaviour: the ladder attributes it to no ride, so the entry
    /// stays as posted.
    #[test]
    fn a_section_cut_long_after_the_ride_is_not_attributed() {
        let _guard = serial_global_state();
        let _tmp = engine_with_posted_ride();
        let install = crate::persistence::engine_install();
        post_plain_entry(install);
        cut_a_section();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .execute(
                    "UPDATE sections SET created_at = '2026-01-01T00:00:00Z'",
                    [],
                )
                .expect("age the section");
        })
        .expect("the engine");

        assert!(repost_late_sections(install).is_empty());
    }

    /// Scenario: notifications are switched off when the run applies.
    ///
    /// Expected behaviour: no entry is recorded.
    #[test]
    fn nothing_is_updated_with_notifications_off() {
        let _guard = serial_global_state();
        let _tmp = engine_with_posted_ride();
        let install = crate::persistence::engine_install();
        post_plain_entry(install);
        cut_a_section();
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting(
                    crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES,
                    r#"{"enabled":false}"#,
                )
                .expect("the preferences");
        })
        .expect("the engine");

        assert!(repost_late_sections(install).is_empty());
    }
}
