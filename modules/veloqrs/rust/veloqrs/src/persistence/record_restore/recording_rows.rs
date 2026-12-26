//! Placing a record's recording rows: the files a restored recording takes, its
//! manual values, its figures and its words.

use super::*;

impl PersistentEngine {
    /// The file names a restored recording's row takes: the FIT when the ride's
    /// kept original holds it, and a manual entry's body once it is written
    /// back to the documents directory. Neither when the bytes cannot be had,
    /// and then the row is not offered to the upload queue.
    fn restored_files(&self, id: &str, kind: &str, ride: &str) -> (Option<String>, Option<String>) {
        if kind == "manual" {
            return (None, None);
        }
        let kept = matches!(
            super::super::originals::original_of(&self.db, ride),
            Ok(Some(_))
        );
        (kept.then(|| format!("{RECORDINGS_DIR}/{id}.fit")), None)
    }

    /// The typed values of a restored manual recording, under its ride's key.
    /// A record written before they were a table carries the body as text,
    /// which is read into a row. Whether the recording now holds its values.
    fn restore_manual_values(
        &self,
        id: &str,
        ride: &str,
        start_ms: i64,
        row: &RecordRow,
    ) -> Result<bool, String> {
        use super::super::manual_entries as entries;
        if let Some(body) = string(&row.values, "manual_body") {
            entries::adopt_body_under(&self.db, ride, id, start_ms, start_ms, body);
        }
        entries::rekey(&self.db, id, ride).map_err(|e| e.to_string())?;
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM manual_entries WHERE recording_id = ?1)",
                params![id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())
    }

    /// Put the measured columns of a recording this library holds back, by
    /// id. A recording it does not hold yet keeps the row waiting, so it takes
    /// them with its words.
    fn place_recording_figures(&self, id: &str, row: &RecordRow) -> Result<bool, String> {
        let held: Option<(Option<String>, i64, String)> = self
            .db
            .query_row(
                "SELECT engine_activity_id, start_time, kind FROM recordings WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some((ride, start, kind)) = held else {
            return Ok(false);
        };
        for column in measured_columns().iter().filter(|c| **c != "manual_body") {
            if let Some(value) = row.values.get(*column) {
                self.db
                    .execute(
                        &format!("UPDATE recordings SET {column} = ?1 WHERE id = ?2"),
                        params![value.as_f64(), id],
                    )
                    .map_err(|e| e.to_string())?;
            }
        }
        if kind == "manual"
            && let Some(ride) = ride
        {
            self.restore_manual_values(id, &ride, start, row)?;
        }
        Ok(true)
    }

    /// Put a recording's name, notes, effort and paired workout back.
    ///
    /// A recording this library holds takes the four on its row. One it does
    /// not hold is placed once the ride it names is stored, matched by the
    /// recording's own id, the key a recording is written under, or the id
    /// intervals.icu knows it by. A row that places is marked uploaded when
    /// intervals.icu has the ride. Otherwise it is offered to the upload queue
    /// again when the record says the upload was owed and the ride's kept
    /// original (or a manual entry's carried body) can be sent, and is local
    /// only when not.
    pub(super) fn place_recording_words(&self, row: &RecordRow) -> Result<bool, String> {
        let Some(id) = string(&row.values, "id") else {
            return Ok(false);
        };
        if !row.values.contains_key("name") {
            return self.place_recording_figures(id, row);
        }
        let words = params![
            string(&row.values, "name").unwrap_or_default(),
            string(&row.values, "notes"),
            integer(&row.values, "rpe"),
            integer(&row.values, "paired_event_id"),
            id,
        ];
        let updated = self
            .db
            .execute(
                "UPDATE recordings SET name = ?1, notes = ?2, rpe = ?3, paired_event_id = ?4
                 WHERE id = ?5",
                words,
            )
            .map_err(|e| e.to_string())?;
        if updated > 0 {
            return Ok(true);
        }
        // A record carries its ride's intervals.icu upload as `state` and
        // `upstream_ref`; one written before the upload was its own row
        // carries the recording's `upload_status` and `intervals_activity_id`.
        let upstream = string(&row.values, "upstream_ref")
            .or_else(|| string(&row.values, "intervals_activity_id"));
        let recorded_state =
            string(&row.values, "state").or_else(|| string(&row.values, "upload_status"));
        let ride: Option<String> = self
            .db
            .query_row(
                concat!(
                    "SELECT id FROM activities
                 WHERE id = ?1 OR id = 'local-' || ?1 OR id = 'local-recording-' || ?1
                    OR (?2 IS NOT NULL AND (id = ?2 OR id = ",
                    crate::persistence::ride_sources::intervals_holder_sql!("?2"),
                    "))
                 UNION ALL
                 SELECT activity_id FROM activity_bodies
                 WHERE activity_id = ?1 OR activity_id = 'local-' || ?1
                    OR activity_id = 'local-recording-' || ?1
                    OR (?2 IS NOT NULL AND activity_id = ?2)
                 LIMIT 1"
                ),
                params![id, upstream],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(ride) = ride else {
            return Ok(false);
        };
        let start = integer(&row.values, "start_time").unwrap_or_default();
        let kind = string(&row.values, "kind").unwrap_or("fit");
        let figure = |key: &str| row.values.get(key).and_then(Value::as_f64);
        let (fit_path, streams_path) = self.restored_files(id, kind, &ride);
        let holds_values = kind == "manual" && self.restore_manual_values(id, &ride, start, row)?;
        let sendable =
            upstream.is_none() && (fit_path.is_some() || streams_path.is_some() || holds_values);
        let owes_upload = sendable
            && matches!(
                recorded_state,
                Some("pending" | "uploading" | "permissionBlocked")
            );
        // An upload that had stopped for good stays stopped, with its file kept, so only the
        // athlete's Upload now sends it: the ride may have been deleted upstream on purpose.
        let parked = sendable && recorded_state == Some("failed");
        let status = if upstream.is_some() {
            "uploaded"
        } else if parked {
            "failed"
        } else if owes_upload {
            "pending"
        } else {
            "localOnly"
        };
        let rpe = integer(&row.values, "rpe");
        let athlete = string(&row.values, "athlete_id");
        // A record from before the column carries none, and its ride is as reconciled as
        // any the engine wrote.
        let reconciled = integer(&row.values, "engine_reconciled").is_none_or(|v| v != 0);
        // The upload is the ride's `ride_uploads` row.
        self.db
            .execute(
                "INSERT INTO recordings (id, kind, fit_path, streams_path, activity_type, name,
                     start_time, duration_seconds, distance_meters, elevation_gain, avg_heartrate,
                     paired_event_id, created_at, engine_activity_id, athlete_id,
                     notes, rpe)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?7, ?13, ?14,
                     ?15, ?16)",
                params![
                    id,
                    kind,
                    fit_path.unwrap_or_default(),
                    streams_path,
                    string(&row.values, "activity_type").unwrap_or("Ride"),
                    string(&row.values, "name").unwrap_or_default(),
                    start,
                    figure("duration_seconds").unwrap_or(0.0),
                    figure("distance_meters").unwrap_or(0.0),
                    figure("elevation_gain"),
                    figure("avg_heartrate"),
                    integer(&row.values, "paired_event_id"),
                    ride,
                    athlete,
                    string(&row.values, "notes"),
                    rpe,
                ],
            )
            .map_err(|e| e.to_string())?;
        let key = super::super::ride_uploads::UploadKey::new(
            &ride,
            super::super::ride_uploads::INTERVALS,
            athlete.unwrap_or_default(),
        );
        // The backup does not carry the doubt mark, and an attempt on the phone that
        // made it may have created the activity, so an owed upload is in doubt and
        // its next attempt looks for the activity before it posts.
        super::super::ride_uploads::open(
            &self.db,
            &super::super::ride_uploads::RideUpload {
                upstream_ref: upstream.map(str::to_owned),
                linked: reconciled,
                // A record from before the column reads as not held.
                held: upstream.is_some() && integer(&row.values, "held").is_some_and(|v| v != 0),
                in_doubt: owes_upload || parked,
                effort_sent: !((owes_upload || parked) && rpe.is_some()),
                last_error: parked
                    .then(|| string(&row.values, "last_error").map(str::to_owned))
                    .flatten(),
                ..super::super::ride_uploads::RideUpload::new(&key, status)
            },
        )
        .map_err(|e| e.to_string())?;
        ride_sources::record(
            &self.db,
            &ride,
            SourceKind::Phone,
            "",
            id,
            chrono::Utc::now().timestamp(),
        )
        .map_err(|e| e.to_string())?;
        Ok(true)
    }
}
