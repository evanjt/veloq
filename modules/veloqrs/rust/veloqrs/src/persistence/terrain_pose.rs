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
