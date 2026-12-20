//! The stored 3D pose of each activity: one row, written when the rule chose
//! it and deleted when the track it was chosen from is replaced.
//!
//! Derived data. A backup leaves it out and a restore chooses it again, and a
//! row at another rule version reads as absent.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use crate::terrain_pose::POSE_RULE_VERSION;
pub use crate::terrain_pose::rule::WindowClass;

/// The bearing and pitch an activity's 3D picture is drawn at.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiTerrainPose {
    /// Clockwise from north, the direction the camera faces.
    /// Unit: degree.
    pub bearing: f64,
    /// From looking straight down.
    /// Unit: degree.
    pub pitch: f64,
}

/// The pose stored for an activity in a window class under the current rule,
/// or none.
///
/// The one reader: the feed card, the activity read and the ask all come
/// through here, so a row at another version is absent everywhere at once.
pub(crate) fn stored(
    conn: &Connection,
    activity_id: &str,
    class: WindowClass,
) -> Option<FfiTerrainPose> {
    conn.prepare_cached(
        "SELECT bearing, pitch FROM activity_terrain_pose
         WHERE activity_id = ?1 AND window_class = ?2 AND rule_version = ?3",
    )
    .and_then(|mut stmt| {
        stmt.query_row(
            params![activity_id, class.as_str(), POSE_RULE_VERSION],
            |row| {
                Ok(FfiTerrainPose {
                    bearing: row.get(0)?,
                    pitch: row.get(1)?,
                })
            },
        )
        .optional()
    })
    .unwrap_or_else(|e| {
        log::warn!("veloqrs: [terrain_pose] could not read the pose of {activity_id}: {e}");
        None
    })
}

/// Keep the pose the current rule chose for an activity in a window class. A
/// track removed meanwhile takes its activity row with it, and the pose is
/// then not kept.
pub(crate) fn store(
    conn: &Connection,
    activity_id: &str,
    class: WindowClass,
    pose: FfiTerrainPose,
) -> SqlResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO activity_terrain_pose
             (activity_id, window_class, bearing, pitch, rule_version)
         SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM activities WHERE id = ?1)",
        params![
            activity_id,
            class.as_str(),
            pose.bearing,
            pose.pitch,
            POSE_RULE_VERSION
        ],
    )?;
    Ok(())
}

/// Forget every pose of an activity whose stored track is about to be replaced
/// by a different one. Called before the write, since it compares against the
/// track being replaced. The same track stored again keeps its pose.
pub(crate) fn clear_for_replaced_track(
    conn: &Connection,
    activity_id: &str,
    track_data: &[u8],
) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM activity_terrain_pose
         WHERE activity_id = ?1
           AND EXISTS (SELECT 1 FROM gps_tracks
                       WHERE activity_id = ?1 AND track_data IS NOT ?2)",
        params![activity_id, track_data],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::PersistentEngine;
    use crate::{GpsPoint, persistence::activities::pooled};

    const POSE: FfiTerrainPose = FfiTerrainPose {
        bearing: 130.0,
        pitch: 35.0,
    };

    fn climb(east: f64) -> Vec<GpsPoint> {
        (0..12)
            .map(|i| GpsPoint::new(46.20 + f64::from(i) * 0.002, east + f64::from(i) * 0.001))
            .collect()
    }

    fn library() -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        engine
            .add_activity("ride".into(), climb(7.35), "Ride".into())
            .expect("track");
        engine
            .upsert_activity_bodies_with_metrics(&[(
                "ride".into(),
                1_900_000_000,
                r#"{"id":"ride","name":"Ridge climb","type":"Ride","stream_types":["latlng"]}"#
                    .into(),
            )])
            .expect("body");
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        engine
    }

    fn card_pose(engine: &PersistentEngine) -> Option<FfiTerrainPose> {
        let query = crate::FfiActivityBodiesQuery {
            filters: Default::default(),
            oldest_ts: None,
            newest_ts: None,
            needle: String::new(),
            sport_families: Vec::new(),
            offset: 0,
            limit: None,
            min_distance: None,
            max_distance: None,
            min_moving_time: None,
            max_moving_time: None,
            sort: None,
        };
        let page = pooled::feed_card_page(&engine.db, &query).expect("page");
        assert_eq!(page.cards.len(), 1, "the ride is on the feed");
        page.cards[0].terrain_pose
    }

    fn detail_pose(engine: &PersistentEngine) -> Option<FfiTerrainPose> {
        crate::persistence::screens::pooled::activity_detail_data(&engine.db, "ride", 1)
            .terrain_pose
    }

    /// Scenario: a pose is stored, and later a pose from an earlier rule sits
    /// in the row instead.
    ///
    /// Expected behaviour: the feed card and the activity read both carry the
    /// stored pose, and neither carries one stored under another rule.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_card_and_the_activity_read_carry_the_pose_of_this_rule_only() {
        let engine = library();
        assert_eq!(card_pose(&engine), None);
        assert_eq!(detail_pose(&engine), None);

        store(&engine.db, "ride", WindowClass::Sheet, POSE).expect("store");
        assert_eq!(card_pose(&engine), Some(POSE));
        assert_eq!(detail_pose(&engine), Some(POSE));

        engine
            .db
            .execute(
                "UPDATE activity_terrain_pose SET rule_version = ?1",
                [POSE_RULE_VERSION - 1],
            )
            .expect("an earlier rule");
        assert_eq!(card_pose(&engine), None);
        assert_eq!(detail_pose(&engine), None);
        assert_eq!(stored(&engine.db, "ride", WindowClass::Sheet), None);
    }

    /// Scenario: a pose is stored for each window class of one activity.
    ///
    /// Expected behaviour: each class reads its own pose, the feed card and the activity read carry
    /// both, and a different track forgets both.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn each_window_class_keeps_its_own_pose_and_a_new_track_forgets_both() {
        let mut engine = library();
        let panel = FfiTerrainPose {
            bearing: 40.0,
            pitch: 50.0,
        };
        store(&engine.db, "ride", WindowClass::Panel, panel).expect("panel");
        assert_eq!(stored(&engine.db, "ride", WindowClass::Sheet), None);
        store(&engine.db, "ride", WindowClass::Sheet, POSE).expect("sheet");
        assert_eq!(stored(&engine.db, "ride", WindowClass::Panel), Some(panel));
        assert_eq!(stored(&engine.db, "ride", WindowClass::Sheet), Some(POSE));

        let detail =
            crate::persistence::screens::pooled::activity_detail_data(&engine.db, "ride", 1);
        assert_eq!(detail.terrain_pose, Some(POSE));
        assert_eq!(detail.terrain_pose_panel, Some(panel));

        engine
            .add_activity("ride".into(), climb(7.40), "Ride".into())
            .expect("another track");
        assert_eq!(stored(&engine.db, "ride", WindowClass::Sheet), None);
        assert_eq!(stored(&engine.db, "ride", WindowClass::Panel), None);
    }

    /// Scenario: an activity holding a pose has its elevation spliced in, the
    /// same track is stored again, and then a different track replaces it.
    ///
    /// Expected behaviour: the splice and the same track keep the pose, since
    /// the rule reads neither the track's altitude nor anything that did not
    /// change, and the different track takes it away.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_replaced_track_forgets_the_pose_and_an_elevation_splice_keeps_it() {
        let mut engine = library();
        store(&engine.db, "ride", WindowClass::Sheet, POSE).expect("store");

        let heights: Vec<f64> = (0..12).map(|i| 400.0 + f64::from(i) * 25.0).collect();
        assert!(
            engine
                .splice_track_elevation(
                    "ride",
                    &heights,
                    crate::persistence::ElevationSeries::Device
                )
                .expect("splice"),
            "the splice lands"
        );
        assert_eq!(
            stored(&engine.db, "ride", WindowClass::Sheet),
            Some(POSE),
            "the splice keeps it"
        );

        let held = pooled::gps_track(&engine.db, "ride").expect("track");
        engine
            .add_activity("ride".into(), held, "Ride".into())
            .expect("same track");
        assert_eq!(
            stored(&engine.db, "ride", WindowClass::Sheet),
            Some(POSE),
            "the same track keeps it"
        );

        engine
            .add_activity("ride".into(), climb(7.40), "Ride".into())
            .expect("another track");
        assert_eq!(
            stored(&engine.db, "ride", WindowClass::Sheet),
            None,
            "a new track forgets it"
        );
    }

    /// Scenario: the activity is removed while its pose is being chosen.
    ///
    /// Expected behaviour: the pose is not kept for a row that is gone.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pose_is_not_kept_for_an_activity_that_is_gone() {
        let engine = PersistentEngine::in_memory().expect("engine");
        store(&engine.db, "gone", WindowClass::Sheet, POSE).expect("store");
        let rows: i64 = engine
            .db
            .query_row("SELECT COUNT(*) FROM activity_terrain_pose", [], |r| {
                r.get(0)
            })
            .expect("count");
        assert_eq!(rows, 0);
    }
}
