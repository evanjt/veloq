//! Post-migration hooks that move JSON columns into blobs.

use super::*;

impl PersistentEngine {
    /// Move section geometry out of `polyline_json` and into the blob columns.
    /// A post-migration hook, so it runs after the SQL chain, for databases
    /// below version 12.
    pub(super) fn migrate_polyline_json_to_blob(conn: &Connection) -> SqlResult<()> {
        let mut stmt = conn.prepare(
            "SELECT id, polyline_json, point_density_json FROM sections WHERE polyline_blob IS NULL AND polyline_json IS NOT NULL",
        )?;
        let rows: Vec<(String, String, Option<String>)> = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .filter_map(|r| r.ok())
            .collect();

        if rows.is_empty() {
            return Ok(());
        }

        log::info!(
            "veloqrs: [Migration] Converting {} section polylines from JSON to binary...",
            rows.len()
        );

        let mut update_stmt = conn.prepare(
            "UPDATE sections SET polyline_blob = ?, point_density_blob = ? WHERE id = ?",
        )?;

        let mut converted = 0u32;
        for (id, polyline_json, density_json) in &rows {
            let polyline_blob: Option<Vec<u8>> =
                serde_json::from_str::<Vec<GpsPoint>>(polyline_json)
                    .ok()
                    .map(|pts| super::codec::serialize_track_points(&pts));

            let density_blob: Option<Vec<u8>> = density_json
                .as_deref()
                .and_then(|j| serde_json::from_str::<Vec<u32>>(j).ok())
                .and_then(|d| super::codec::serialize(&d).ok());

            update_stmt.execute(params![polyline_blob, density_blob, id])?;
            converted += 1;
        }

        log::info!(
            "veloqrs: [Migration] Converted {}/{} section polylines to binary",
            converted,
            rows.len()
        );
        Ok(())
    }

    pub(super) fn migrate_route_group_ids_to_blob(conn: &Connection) -> SqlResult<()> {
        let mut stmt = conn
            .prepare("SELECT id, activity_ids FROM route_groups WHERE activity_ids_blob IS NULL")?;
        let rows: Vec<(String, String)> = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .filter_map(|r| r.ok())
            .collect();

        if rows.is_empty() {
            return Ok(());
        }

        log::info!(
            "veloqrs: [Migration] Converting {} route group activity_ids from JSON to binary...",
            rows.len()
        );

        let mut update =
            conn.prepare("UPDATE route_groups SET activity_ids_blob = ? WHERE id = ?")?;

        let mut converted = 0u32;
        for (id, json) in &rows {
            if let Ok(ids) = serde_json::from_str::<Vec<String>>(json)
                && let Ok(blob) = codec::serialize(&ids)
            {
                update.execute(rusqlite::params![blob, id])?;
                converted += 1;
            }
        }

        log::info!(
            "veloqrs: [Migration] Converted {}/{} route group activity_ids to binary",
            converted,
            rows.len()
        );
        Ok(())
    }
}
