use super::*;

impl PersistentEngine {
    // ========================================================================
    // Activity Management
    // ========================================================================

    /// Add an activity with the GPS coordinates intervals.icu sent for it.
    ///
    /// It leaves the Best Efforts judgement owed and does not settle it. A
    /// caller that stores several activities in one pass calls this for each
    /// and settles once when the pass ends, as the track download does. One
    /// activity on its own is a batch, so it is judged by
    /// [`Self::add_activities_batch`].
    pub fn add_activity(
        &mut self,
        id: String,
        coords: Vec<GpsPoint>,
        sport_type: String,
    ) -> SqlResult<Vec<String>> {
        self.store_activities(vec![(id, coords, sport_type)])
    }

    /// Add multiple activities intervals.icu sent in a single transaction with
    /// one R-tree rebuild, and judge the Best Efforts seen-state once after it
    /// commits, however many activities it holds.
    ///
    /// Reports the ids whose stored track was replaced with a different one.
    /// Everything derived from a track is stale for exactly those, and the
    /// caller is what announces it: this runs under the engine lock, and a
    /// reader woken here would wake into a lock it cannot take.
    pub fn add_activities_batch(
        &mut self,
        activities: Vec<(String, Vec<GpsPoint>, String)>,
    ) -> SqlResult<Vec<String>> {
        let mutated = self.store_activities(activities)?;
        self.settle_best_efforts_judgement();
        Ok(mutated)
    }

    /// The transaction behind [`Self::add_activity`] and
    /// [`Self::add_activities_batch`]: the rows, the climb rows, and the
    /// judgement marked owed. It never settles.
    pub(super) fn store_activities(
        &mut self,
        mut activities: Vec<(String, Vec<GpsPoint>, String)>,
    ) -> SqlResult<Vec<String>> {
        if activities.is_empty() {
            return Ok(Vec::new());
        }

        // A server id another row already claims is that row's: `ride_sources`
        // holds one row per server id, so a ride the
        // sync linked to a saved recording is stored under the recording's key.
        let server_ids: Vec<String> = activities.iter().map(|(id, ..)| id.clone()).collect();
        let claimed = self.local_ids_for_intervals_ids(&server_ids)?;
        for (id, ..) in &mut activities {
            if let Some(claimant) = claimed.get(id.as_str()) {
                id.clone_from(claimant);
            }
        }

        // An add that REPLACES a previously-synced activity with a
        // DIFFERENT track is a GPS mutation the catalogue must re-derive. Detect
        // it here, before the store overwrites the old track, so the ids can be
        // evicted from the processed set after commit (below). A verbatim
        // re-ingest (identical points) is NOT a mutation and must stay
        // idempotent, so compare the stored track, not just the id.
        //
        // The old track is kept for each one, since the tiles it reached hold
        // heat the new track may no longer lay down, and after the overwrite
        // only its bounds are left.
        let mut covered_before: HashMap<String, SweepGround> = HashMap::new();
        for (id, coords, _) in &activities {
            let Some(known) = self.activity_metadata.get(id) else {
                continue;
            };
            let stored = self.load_gps_track_blob(id);
            if stored
                .as_deref()
                .is_some_and(|stored| codec::track_matches(stored, coords))
            {
                continue;
            }
            let before = match stored.as_deref().map(TrackRead::from_blob) {
                Some(TrackRead::Present(points)) => SweepGround::Track(points),
                // Unreadable or gone: the box is the widest the old heat can be.
                _ => SweepGround::Bounds(known.bounds),
            };
            covered_before.insert(id.clone(), before);
        }
        let mutated_ids: Vec<String> = activities
            .iter()
            .filter(|(id, _, _)| covered_before.contains_key(id))
            .map(|(id, _, _)| id.clone())
            .collect();

        // Read before the loop inserts into the map, or every activity reads
        // as already known and nothing would ever be swept.
        let known_before: std::collections::HashSet<String> = activities
            .iter()
            .filter(|(id, _, _)| self.activity_metadata.contains_key(id))
            .map(|(id, _, _)| id.clone())
            .collect();
        // The climb bests are measured from the track and the sport, so a new
        // track, a different one or a sport change each measures them again.
        let climb_moved: Vec<&str> = activities
            .iter()
            .filter(|(id, _, sport)| {
                !known_before.contains(id)
                    || covered_before.contains_key(id)
                    || self
                        .activity_metadata
                        .get(id)
                        .is_some_and(|known| known.sport_type != *sport)
            })
            .map(|(id, _, _)| id.as_str())
            .collect();

        // The rollback arm every sibling writer has. Without it a failed write
        // left the connection inside the transaction, so every later `BEGIN`
        // failed with "cannot start a transaction within a transaction" and the
        // first sibling that does roll back discarded everything since.
        crate::persistence::begin_write_txn(&self.db)?;
        let written = self
            .write_activities_batch(&activities, Origin::INTERVALS)
            .and_then(|written| {
                super::super::climb_bests::refresh_all(&self.db, climb_moved.iter().copied())?;
                if !mutated_ids.is_empty() {
                    crate::persistence::new_ground::invalidate(&self.db, &mut self.new_ground)?;
                }
                Ok(written)
            });
        let written = match written {
            Ok(w) => {
                super::super::commit_write_txn(&self.db)?;
                w
            }
            Err(e) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(e);
            }
        };

        // In-memory only once the rows are on disk, or a rolled-back batch
        // leaves the catalogue claiming activities the database does not hold.
        for (id, metadata, signature) in written {
            if let Some(sig) = signature {
                self.signature_cache.put(id.clone(), sig);
            }
            self.activity_metadata.insert(id, metadata);
        }

        self.rebuild_spatial_index();

        // Evict the mutated activities so the next detect re-analyses them
        // (their new tracks now count as unprocessed). No-op when nothing
        // changed, so a routine re-sync of unchanged activities stays free.
        if !mutated_ids.is_empty() {
            for id in &mutated_ids {
                self.time_streams.pop(id);
            }
            self.evict_processed_activity_ids(&mutated_ids);
            self.forget_replaced_tracks_in_registry(&mutated_ids)?;
        }

        // A re-sync that hands back what is already stored changes nothing a
        // route or section was built from, so it owes no regrouping.
        if !climb_moved.is_empty() {
            self.set_groups_dirty(true);
            self.owe_detect(crate::persistence::sections::changes::ChangeBatch::Arrival);
        }
        for id in &mutated_ids {
            self.moved_tracks
                .insert(id.clone(), self.groups_dirty_epoch);
        }

        if let Some(tiles_path) = self.heatmap_tiles_path.clone() {
            let ground = ground_needing_tile_sweep(&activities, &known_before, &covered_before);
            if !ground.is_empty() {
                // Tile invalidation deletes files on disk, slow filesystem
                // I/O. Run it on a detached thread so it does not happen while
                // the engine write lock is held, which would convoy every
                // foreground read. The sweep needs only the path and the
                // ground, never `self`.
                spawn_tile_sweep(tiles_path, ground, "new activities");
            }
        }

        Ok(mutated_ids)
    }

    /// Commit all provisional rows before publishing them to any engine reader.
    pub fn save_provisional_activity(
        &mut self,
        id: &str,
        coords: Vec<GpsPoint>,
        body: &crate::FfiActivityBody,
    ) -> SqlResult<()> {
        self.save_provisional_activity_inner(id, &coords, body, false, None)
    }

    pub(crate) fn try_save_provisional_activity(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        body: &crate::FfiActivityBody,
    ) -> SqlResult<()> {
        self.save_provisional_activity_inner(id, coords, body, true, None)
    }

    /// [`Self::save_file_activity`] that gives up at once on a busy database,
    /// for the caller that retries: a recording saved on the phone with the
    /// series its own file holds.
    pub(crate) fn try_save_file_activity(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        body: &crate::FfiActivityBody,
        series: &FileSeries<'_>,
    ) -> SqlResult<()> {
        self.save_provisional_activity_inner(id, coords, body, true, Some(series))
    }

    /// Store an activity read from a file: its row, its track and its series
    /// in one transaction, so a failure leaves nothing of it behind. Storing a
    /// key already stored changes nothing.
    pub(crate) fn save_file_activity(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        body: &crate::FfiActivityBody,
        series: &FileSeries<'_>,
    ) -> SqlResult<()> {
        self.save_provisional_activity_inner(id, coords, body, false, Some(series))
    }

    /// Put the figures a decoder measures from a ride's samples into the
    /// stored body of `id` and its metrics row, in one transaction. Each of
    /// `keys` takes its value in `measured`, a body the current decoder built,
    /// or leaves the body when `measured` has none. Every other key of the
    /// body stays as stored. A figure that moves is noted under `run_key`.
    /// False when the body already holds them, or the ride has no body or no
    /// metrics row.
    pub(crate) fn rewrite_measured_figures(
        &mut self,
        id: &str,
        measured: &serde_json::Map<String, serde_json::Value>,
        keys: &[&str],
        run_key: &RunKey,
    ) -> SqlResult<bool> {
        let Some(held) = self.get_activity_body(id) else {
            return Ok(false);
        };
        let invalid = |e: serde_json::Error| rusqlite::Error::ToSqlConversionFailure(Box::new(e));
        let mut raw: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&held).map_err(invalid)?;
        let before = raw.clone();
        for key in keys {
            match measured.get(*key) {
                Some(value) => raw.insert((*key).to_string(), value.clone()),
                None => raw.remove(*key),
            };
        }
        self.store_body_fields(
            id,
            &before,
            raw,
            Some(history::Cause::Measured),
            Some(run_key),
        )
    }

    /// Fill the name and description the stored body of `id` takes from an
    /// index that lists the ride. A name is filled when the body has none of
    /// its own: it is blank, or it is the sport the engine names a ride by
    /// when no source gave one. A description is filled when the body has
    /// none. A field the athlete has edited is theirs, so it is left alone.
    /// False when nothing is filled, or the ride has no body or metrics row.
    pub(crate) fn fill_listed_text(
        &mut self,
        id: &str,
        name: Option<&str>,
        description: Option<&str>,
    ) -> SqlResult<bool> {
        let Some((before, raw)) = listed_text_fill(&self.db, id, name, description)? else {
            return Ok(false);
        };
        self.store_body_fields(id, &before, raw, None, None)
    }

    /// Follow the name and sport Garmin's list gives the Garmin row `id`. The
    /// name is taken when it differs from the source's last one, which the
    /// athlete's own name does not count as. The sport is taken when `type_key`
    /// differs from the one the list last gave, and only then, since the row's
    /// sport may come from a file that says more than the list's type. A row
    /// stored as Other is also taken when the list names a sport, unless it is
    /// a multisport race. The athlete's edit stays over either, and a body
    /// intervals.icu serves is left whole. False when nothing changes or the
    /// row is not held.
    pub(crate) fn follow_listed_fields(
        &mut self,
        id: &str,
        name: Option<&str>,
        type_key: Option<&str>,
    ) -> SqlResult<bool> {
        let Some(held) = self.get_activity_body(id) else {
            return Ok(false);
        };
        // A body intervals.icu serves is named and typed there, so Garmin's
        // list, which the pull reads last, must not write over it.
        if crate::persistence::ride_supply::served(&self.db, id)? {
            return Ok(false);
        }
        let invalid = |e: serde_json::Error| rusqlite::Error::ToSqlConversionFailure(Box::new(e));
        let mut raw: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&held).map_err(invalid)?;
        let before = raw.clone();
        let edits = crate::persistence::activity_edits::of(&self.db, id)?;
        let source = edits.source;
        if let Some(listed) = name.map(str::trim).filter(|n| !n.is_empty())
            && source.name.as_deref() != Some(listed)
        {
            raw.insert("name".to_string(), listed.into());
        }
        if let Some(type_key) = type_key {
            let last = raw
                .get(crate::net::garmin::ingest::LISTED_TYPE)
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned);
            let listed = crate::sport::from_type_key(type_key);
            let relisted = last.as_deref().is_some_and(|last| last != type_key);
            // A row stored as Other while the list names a sport was stored before
            // its file's sport was read, so the list corrects it. A multisport race
            // is Other by decision and is left as it is.
            // The body carries the athlete's sport over the source's once they set
            // one, so the source's own sport is read from beside the edit.
            let stored_type = match edits.edited.sport {
                Some(_) => source.sport.as_deref(),
                None => raw.get("type").and_then(serde_json::Value::as_str),
            };
            let corrected = listed != crate::sport::UNKNOWN
                && stored_type == Some(crate::sport::UNKNOWN)
                && !crate::persistence::ride_identity::marked_multisport(&self.db, id)?;
            if relisted || corrected {
                raw.insert("type".to_string(), listed.into());
            }
            if last.as_deref() != Some(type_key) {
                raw.insert(
                    crate::net::garmin::ingest::LISTED_TYPE.to_string(),
                    type_key.into(),
                );
            }
        }
        let retyped = raw.get("type") != before.get("type");
        let stored = self.store_body_fields(id, &before, raw, None, None)?;
        if stored && retyped {
            self.settle_after_retype(id);
        }
        Ok(stored)
    }

    /// Store `raw` as the body of `id`, with the metrics row it makes, in one
    /// transaction, when it differs from `before`. False when it does not, or
    /// the ride has no metrics row. A figure that moves is noted in the
    /// ride's history under `cause`, when one is given, naming `run_key`
    /// when a run makes the change.
    pub(super) fn store_body_fields(
        &mut self,
        id: &str,
        before: &serde_json::Map<String, serde_json::Value>,
        raw: serde_json::Map<String, serde_json::Value>,
        cause: Option<history::Cause>,
        run_key: Option<&RunKey>,
    ) -> SqlResult<bool> {
        if raw == *before {
            return Ok(false);
        }
        let date: Option<i64> = self
            .db
            .query_row(
                "SELECT date FROM activity_metrics WHERE activity_id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?;
        let Some(date) = date else {
            return Ok(false);
        };
        let raw = serde_json::Value::Object(raw).to_string();
        let metrics = metrics_from_body(&raw, date, id)?;
        crate::persistence::begin_write_txn(&self.db)?;
        let written = (|| {
            self.db.execute(
                "UPDATE activity_bodies SET raw = ?2, updated_at = strftime('%s', 'now')
                 WHERE activity_id = ?1",
                params![id, raw],
            )?;
            super::super::body_check::stamp(&self.db, id)?;
            if let Some(cause) = cause {
                let was = serde_json::Value::Object(before.clone()).to_string();
                history::note_figure_changes(&self.db, id, &was, &raw, cause, run_key)?;
            }
            self.write_activity_metrics(&[&metrics], true).map(|_| ())
        })();
        match written {
            Ok(()) => crate::persistence::commit_write_txn(&self.db)?,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        }
        self.cache_metrics(metrics);
        self.invalidate_perf_cache();
        Ok(true)
    }

    /// Give the stored body of `id` what a file says of the ride when its
    /// source outranks the one that gave the body: the figures it measured, the
    /// device, and the name and notes its source listed. With `series_replaced`
    /// set, a measured figure the file does not hold is taken out rather than
    /// kept from the source it replaces, since the series it was measured from
    /// are gone. The key, sport and start stay the row's, a name the file's
    /// source did not give leaves the held one, and a name or notes the athlete
    /// edited stay theirs. False when nothing changes, or the ride has no body
    /// or metrics row.
    pub(crate) fn take_file_body(
        &mut self,
        id: &str,
        body: &crate::FfiActivityBody,
        listed: (Option<&str>, Option<&str>),
        series_replaced: bool,
    ) -> SqlResult<bool> {
        let Some(held) = self.get_activity_body(id) else {
            return Ok(false);
        };
        let invalid = |e: serde_json::Error| rusqlite::Error::ToSqlConversionFailure(Box::new(e));
        let mut raw: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&held).map_err(invalid)?;
        let offered: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&body.raw).map_err(invalid)?;
        let before = raw.clone();
        if series_replaced {
            for field in crate::net::garmin::ingest::MEASURED_FIELDS {
                raw.remove(field);
            }
        }
        for field in crate::net::garmin::ingest::MEASURED_FIELDS {
            if let Some(value) = offered.get(field) {
                raw.insert(field.to_string(), value.clone());
            }
        }
        let given: Vec<&str> = crate::net::garmin::ingest::MEASURED_FIELDS
            .iter()
            .copied()
            .filter(|field| offered.contains_key(*field))
            .collect();
        crate::net::garmin::ingest::note_file_figures(&mut raw, &given, series_replaced);
        let edited: (bool, bool) = self
            .db
            .query_row(
                "SELECT name IS NOT NULL, description IS NOT NULL
                 FROM activity_edits WHERE activity_id = ?1",
                params![id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .unwrap_or((false, false));
        let (name, description) = listed;
        if let Some(name) = name.map(str::trim).filter(|n| !n.is_empty())
            && !edited.0
        {
            raw.insert("name".to_string(), name.into());
        }
        if let Some(description) = description.map(str::trim).filter(|d| !d.is_empty())
            && !edited.1
        {
            raw.insert("description".to_string(), description.into());
        }
        self.store_body_fields(id, &before, raw, Some(history::Cause::File), None)
    }

    /// Give the stored body of `id` the measured figures of `fields` it lacks
    /// that a file holds, as the figures of the series the file supplied. A
    /// figure the body holds stays. False when nothing is added, or the ride
    /// has no body.
    pub(crate) fn fill_file_figures(
        &mut self,
        id: &str,
        body: &crate::FfiActivityBody,
        fields: &[&str],
    ) -> SqlResult<bool> {
        let Some(held) = self.get_activity_body(id) else {
            return Ok(false);
        };
        let invalid = |e: serde_json::Error| rusqlite::Error::ToSqlConversionFailure(Box::new(e));
        let mut raw: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&held).map_err(invalid)?;
        let offered: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&body.raw).map_err(invalid)?;
        let before = raw.clone();
        for &field in fields {
            if !raw.contains_key(field)
                && let Some(value) = offered.get(field)
            {
                raw.insert(field.to_string(), value.clone());
            }
        }
        crate::net::garmin::ingest::note_file_figures(&mut raw, fields, false);
        self.store_body_fields(id, &before, raw, Some(history::Cause::File), None)
    }

    /// Whether a body and a metrics row are stored under `id`.
    pub(crate) fn has_stored_activity(&self, id: &str) -> bool {
        self.get_activity_body(id).is_some() && self.activity_metrics.contains_key(id)
    }

    /// The streams and clock an activity read from a file is stored with, in
    /// the index its track makes: `clock` has one second per point of
    /// `coords`, and `streams` carry one sample per point. With no track the
    /// streams are in the file's own samples and carry their `time`.
    pub(super) fn write_file_series(
        &self,
        id: &str,
        coords: &[GpsPoint],
        series: &FileSeries<'_>,
    ) -> SqlResult<()> {
        let index = if coords.is_empty() {
            SeriesIndex::Samples
        } else {
            SeriesIndex::Track
        };
        // The clock is stored before the series: the figures kept as the series
        // are written read their time from it, and without it they would count
        // each reading as one second.
        if !coords.is_empty() {
            self.record_elevation_state(&[(
                id.to_owned(),
                crate::net::tracks::run::elevation_state_of(coords),
            )])?;
            if series.clock.len() == coords.len() {
                self.store_time_stream(id, series.clock)?;
            }
        }
        if !series.streams.is_empty() {
            self.write_activity_streams(id, series.streams, index, Some(series.origin))?;
        }
        Ok(())
    }

    /// The write behind every row saved before a sync can hand its own: a
    /// recording at save time, which the phone gave, and with `series` an
    /// activity read from a file.
    pub(super) fn save_provisional_activity_inner(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        body: &crate::FfiActivityBody,
        nonblocking_begin: bool,
        series: Option<&FileSeries<'_>>,
    ) -> SqlResult<()> {
        if body.activity_id != id {
            return Err(rusqlite::Error::InvalidParameterName(
                "provisional activity id mismatch".into(),
            ));
        }
        let metrics = metrics_from_body(&body.raw, crate::ffi_types::int_from_wire(body.date), id)?;
        // The recording key is stable. A committed retry has nothing left to write,
        // including the heatmap count, which must only increase once per ride.
        if self.get_activity_body(id).is_some() && self.activity_metrics.contains_key(id) {
            return Ok(());
        }
        let track_replaced = !coords.is_empty() && self.activity_metadata.contains_key(id);
        let ground_moves = !coords.is_empty() && self.replaces_stored_track(id, coords);
        if nonblocking_begin {
            self.db.busy_timeout(std::time::Duration::ZERO)?;
        }
        let begin = crate::persistence::begin_write_txn(&self.db);
        if nonblocking_begin
            && let Err(error) = self.db.busy_timeout(std::time::Duration::from_secs(5))
        {
            if begin.is_ok() {
                crate::persistence::rollback_write_txn(&self.db);
            }
            return Err(error);
        }
        begin?;
        let result = (|| {
            let written = if coords.is_empty() {
                Vec::new()
            } else {
                if ground_moves {
                    crate::persistence::new_ground::invalidate(&self.db, &mut self.new_ground)?;
                }
                let written = self.write_activities_batch(
                    &[(id.to_owned(), coords.to_vec(), metrics.sport_type.clone())],
                    series.map_or(Origin::PHONE, |series| series.origin),
                )?;
                // The store resets the series to unknown, so it is recorded
                // after the points. Unknown while a recording keeps no altitude.
                self.record_elevation_source(&[(
                    id.to_owned(),
                    elevation_source_of(coords, ElevationSeries::Recorded),
                )])?;
                if let Some(series) = series {
                    self.write_file_series(id, coords, series)?;
                }
                super::super::climb_bests::refresh(&self.db, id)?;
                written
            };
            // With no track the body is what makes the ride stored, and the
            // figures kept as the series are written ask for a stored ride.
            self.write_body_rows(id, body, &metrics)?;
            if coords.is_empty()
                && let Some(series) = series
            {
                self.write_file_series(id, coords, series)?;
            }
            crate::persistence::commit_write_txn(&self.db)?;
            Ok::<_, rusqlite::Error>(written)
        })();
        let written = match result {
            Ok(written) => written,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        };
        self.cache_metrics(metrics);
        self.publish_written_track(id, coords, series, written, track_replaced);
        Ok(())
    }

    /// The body and metrics rows of an activity stored on the device.
    pub(super) fn write_body_rows(
        &self,
        id: &str,
        body: &crate::FfiActivityBody,
        metrics: &ActivityMetrics,
    ) -> SqlResult<()> {
        self.db.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw, updated_at) VALUES (?1, ?2, ?3, strftime('%s', 'now'))
             ON CONFLICT(activity_id) DO UPDATE SET date=excluded.date, raw=excluded.raw, updated_at=excluded.updated_at",
            params![id, crate::ffi_types::int_from_wire(body.date), body.raw],
        )?;
        super::super::body_check::stamp(&self.db, id)?;
        self.write_activity_metrics(&[metrics], true)?;
        Ok(())
    }

    /// Write the rows of an activity with no track inside the caller's
    /// transaction. Once that commits, the answer goes to
    /// [`Self::publish_untracked_activity`].
    pub(crate) fn write_untracked_activity(
        &self,
        body: &crate::FfiActivityBody,
    ) -> SqlResult<ActivityMetrics> {
        let id = body.activity_id.as_str();
        let metrics = metrics_from_body(&body.raw, crate::ffi_types::int_from_wire(body.date), id)?;
        self.write_body_rows(id, body, &metrics)?;
        Ok(metrics)
    }

    pub(crate) fn publish_untracked_activity(&mut self, metrics: ActivityMetrics) {
        let id = metrics.activity_id.clone();
        self.cache_metrics(metrics);
        self.publish_written_track(&id, &[], None, Vec::new(), false);
    }

    /// What a committed write of a track owes the engine's memory and the
    /// work derived from the track: the catalogue and signature of the points,
    /// the clock, the spatial index, the regrouping, the performance cache and
    /// the heatmap tiles the track covers.
    pub(super) fn publish_written_track(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        series: Option<&FileSeries<'_>>,
        written: Vec<(String, ActivityMetadata, Option<Arc<RouteSignature>>)>,
        track_replaced: bool,
    ) {
        let ground: Vec<SweepGround> = if written.is_empty() {
            Vec::new()
        } else {
            vec![SweepGround::Track(coords.to_vec())]
        };
        for (id, metadata, signature) in written {
            if let Some(signature) = signature {
                self.signature_cache.put(id.clone(), signature);
            }
            self.activity_metadata.insert(id, metadata);
        }
        if let Some(series) = series
            && !coords.is_empty()
            && series.clock.len() == coords.len()
        {
            self.time_streams.put(id.to_owned(), series.clock.to_vec());
        }
        self.rebuild_spatial_index();
        self.set_groups_dirty(true);
        if track_replaced {
            self.moved_tracks
                .insert(id.to_owned(), self.groups_dirty_epoch);
            // The next detect reads the new track rather than skipping it.
            self.evict_processed_activity_ids(&[id.to_owned()]);
        }
        use crate::persistence::sections::changes::ChangeBatch;
        let imported = series.is_some_and(|series| series.origin == Origin::FILES);
        self.owe_detect(if imported {
            ChangeBatch::Import
        } else {
            ChangeBatch::Arrival
        });
        self.invalidate_perf_cache();
        if let Some(path) = self.heatmap_tiles_path.clone()
            && !ground.is_empty()
        {
            spawn_tile_sweep(path, ground, "provisional activity");
        }
    }

    /// Give a stored ride the track and series its own file holds, when the
    /// ride has neither. `true` when they were written.
    ///
    /// A ride that holds a track or any series keeps what it has: a file never
    /// replaces a download or a recording. The row, its body and its metrics
    /// are not touched, and the sport the track is stored under is the body's
    /// own. A ride with no body, or a file with neither a track nor a series,
    /// writes nothing.
    pub(crate) fn store_file_series_for_row(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        series: &FileSeries<'_>,
    ) -> SqlResult<bool> {
        if coords.is_empty() && series.streams.is_empty() {
            return Ok(false);
        }
        let Some(body) = self.get_activity_body(id) else {
            return Ok(false);
        };
        let holds_any: bool = self.db.query_row(
            "SELECT EXISTS (SELECT 1 FROM gps_tracks WHERE activity_id = ?1)
                 OR EXISTS (SELECT 1 FROM activity_streams WHERE activity_id = ?1)",
            params![id],
            |row| row.get(0),
        )?;
        if holds_any {
            return Ok(false);
        }
        let sport = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|raw| raw.get("type")?.as_str().map(str::to_owned))
            .or_else(|| self.activity_metrics.get(id).map(|m| m.sport_type.clone()))
            .unwrap_or_else(|| crate::sport::UNKNOWN.to_string());
        crate::persistence::begin_write_txn(&self.db)?;
        let result = (|| {
            let written = if coords.is_empty() {
                Vec::new()
            } else {
                let written = self.write_activities_batch(
                    &[(id.to_owned(), coords.to_vec(), sport)],
                    series.origin,
                )?;
                self.record_elevation_source(&[(
                    id.to_owned(),
                    elevation_source_of(coords, ElevationSeries::Recorded),
                )])?;
                written
            };
            self.write_file_series(id, coords, series)?;
            if !coords.is_empty() {
                super::super::climb_bests::refresh(&self.db, id)?;
            }
            crate::persistence::commit_write_txn(&self.db)?;
            Ok::<_, rusqlite::Error>(written)
        })();
        let written = match result {
            Ok(written) => written,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        };
        self.publish_written_track(id, coords, Some(series), written, false);
        Ok(true)
    }

    /// The series of a file with no positions, for a stored ride that holds
    /// no track and no series: written by sample index, as a save of that file
    /// writes it. `false` when the ride holds a track or a series already, has
    /// no body, or the file gives no series.
    pub(super) fn store_file_series_by_sample(
        &mut self,
        id: &str,
        series: &FileSeries<'_>,
    ) -> SqlResult<bool> {
        if series.streams.is_empty() || self.get_activity_body(id).is_none() {
            return Ok(false);
        }
        let holds_series: bool = self.db.query_row(
            "SELECT EXISTS (SELECT 1 FROM activity_streams WHERE activity_id = ?1)",
            params![id],
            |row| row.get(0),
        )?;
        if holds_series {
            return Ok(false);
        }
        crate::persistence::begin_write_txn(&self.db)?;
        let result = self.write_activity_streams(
            id,
            series.streams,
            SeriesIndex::Samples,
            Some(series.origin),
        );
        match result {
            Ok(()) => crate::persistence::commit_write_txn(&self.db)?,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        }
        self.invalidate_perf_cache();
        Ok(true)
    }

    /// Give a ride that holds a track and no series the series and clock of
    /// its own file, placed on the track it holds. `true` when they were
    /// written.
    ///
    /// The track stays as stored. The file's series index its own track of
    /// `points` points, so they are placed only when the held track has as
    /// many: then each reading belongs to the held point at its index. The
    /// clock is written when it has one second per held point. A ride with no
    /// track and a file with no positions has its series written by sample
    /// index. A ride with any series, a ride with a track and a file with
    /// none, a track of another length and a file that gives neither series
    /// nor clock write nothing.
    pub(crate) fn store_file_series_on_track(
        &mut self,
        id: &str,
        points: usize,
        series: &FileSeries<'_>,
    ) -> SqlResult<bool> {
        let held = self.get_gps_track(id).map_or(0, |track| track.len());
        if held == 0 && points == 0 {
            return self.store_file_series_by_sample(id, series);
        }
        if held == 0 || held != points {
            return Ok(false);
        }
        let holds_series: bool = self.db.query_row(
            "SELECT EXISTS (SELECT 1 FROM activity_streams WHERE activity_id = ?1)",
            params![id],
            |row| row.get(0),
        )?;
        let clock = series.clock.len() == held;
        if holds_series || (!clock && series.streams.is_empty()) {
            return Ok(false);
        }
        crate::persistence::begin_write_txn(&self.db)?;
        let result = (|| {
            if clock {
                self.store_time_stream(id, series.clock)?;
            }
            if !series.streams.is_empty() {
                self.write_activity_streams(
                    id,
                    series.streams,
                    SeriesIndex::Track,
                    Some(series.origin),
                )?;
            }
            crate::persistence::commit_write_txn(&self.db)
        })();
        if let Err(error) = result {
            crate::persistence::rollback_write_txn(&self.db);
            return Err(error);
        }
        if clock {
            self.time_streams.put(id.to_owned(), series.clock.to_vec());
        }
        self.invalidate_perf_cache();
        Ok(true)
    }

    /// Give a stored ride the track and series of a file whose source
    /// outranks what gave the ones it holds, as the join's choice of supplier
    /// says. `true` when they were written.
    ///
    /// Every series held is replaced, so no reading of one thing is blended
    /// from two sources, and the track is written whatever its length, with
    /// what a replaced track owes its routes and sections. The row and its
    /// body are not touched: the caller writes the body the file gives. A file
    /// with no track writes nothing, since its series could not index the
    /// track the ride keeps, and neither does a ride with no body.
    pub(crate) fn replace_file_series_for_row(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        series: &FileSeries<'_>,
    ) -> SqlResult<bool> {
        if coords.is_empty() {
            return Ok(false);
        }
        let Some(body) = self.get_activity_body(id) else {
            return Ok(false);
        };
        let held_points = self.get_gps_track(id).map_or(0, |track| track.len());
        let sport = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|raw| raw.get("type")?.as_str().map(str::to_owned))
            .or_else(|| self.activity_metrics.get(id).map(|m| m.sport_type.clone()))
            .unwrap_or_else(|| crate::sport::UNKNOWN.to_string());
        let ground_moves = self.replaces_stored_track(id, coords);
        crate::persistence::begin_write_txn(&self.db)?;
        let result = (|| {
            if ground_moves {
                crate::persistence::new_ground::invalidate(&self.db, &mut self.new_ground)?;
            }
            self.db.execute(
                "DELETE FROM activity_streams WHERE activity_id = ?1",
                params![id],
            )?;
            let written = self.write_activities_batch(
                &[(id.to_owned(), coords.to_vec(), sport)],
                series.origin,
            )?;
            self.record_elevation_source(&[(
                id.to_owned(),
                elevation_source_of(coords, ElevationSeries::Recorded),
            )])?;
            self.write_file_series(id, coords, series)?;
            super::super::climb_bests::refresh(&self.db, id)?;
            crate::persistence::commit_write_txn(&self.db)?;
            Ok::<_, rusqlite::Error>(written)
        })();
        let written = match result {
            Ok(written) => written,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        };
        let track_replaced = held_points > 0;
        self.publish_written_track(id, coords, Some(series), written, track_replaced);
        if track_replaced {
            // The visits held address the old track's points.
            self.attach_after_store(id, true);
        }
        Ok(true)
    }

    /// Rewrite a stored ride from a fuller read of its own source. `true` when
    /// it was written.
    ///
    /// The caller judges the read fuller. The series held on the ride are
    /// replaced by `series`, and the body takes what `body` works out while
    /// the name, type and description held stay. The track is written when
    /// the ride has none or `coords` is longer than the one held, with what a
    /// replaced track owes its routes and sections; a held track of the same
    /// length stays, and the series are indexed on it. With no track and no
    /// `coords` the series stay on their own samples. A `coords` shorter than
    /// the held track cannot index the series, so it writes nothing, as does a
    /// ride none is stored for.
    pub(crate) fn refill_row(
        &mut self,
        id: &str,
        coords: &[GpsPoint],
        body: &crate::FfiActivityBody,
        series: &FileSeries<'_>,
    ) -> SqlResult<bool> {
        let Some(held) = self.get_activity_body(id) else {
            return Ok(false);
        };
        let held_points = self.get_gps_track(id).map_or(0, |track| track.len());
        if coords.len() < held_points {
            return Ok(false);
        }
        let retrack = coords.len() > held_points;
        let track_replaced = retrack && held_points > 0;
        let (raw, sport) = worked_body(&held, body)?;
        let metrics = metrics_from_body(&raw, crate::ffi_types::int_from_wire(body.date), id)?;
        crate::persistence::begin_write_txn(&self.db)?;
        let result = (|| {
            if track_replaced {
                crate::persistence::new_ground::invalidate(&self.db, &mut self.new_ground)?;
            }
            let written = if retrack {
                self.db.execute(
                    "DELETE FROM activity_streams WHERE activity_id = ?1",
                    params![id],
                )?;
                let written = self.write_activities_batch(
                    &[(id.to_owned(), coords.to_vec(), sport)],
                    series.origin,
                )?;
                self.record_elevation_source(&[(
                    id.to_owned(),
                    elevation_source_of(coords, ElevationSeries::Recorded),
                )])?;
                written
            } else {
                // The corrected altitude is indexed on the track, which stays.
                self.db.execute(
                    "DELETE FROM activity_streams WHERE activity_id = ?1 AND kind <> 'fixed_altitude'",
                    params![id],
                )?;
                Vec::new()
            };
            self.write_file_series(id, coords, series)?;
            if retrack {
                super::super::climb_bests::refresh(&self.db, id)?;
            }
            self.db.execute(
                "UPDATE activity_bodies SET raw = ?2, updated_at = strftime('%s', 'now')
                 WHERE activity_id = ?1",
                params![id, raw],
            )?;
            super::super::body_check::stamp(&self.db, id)?;
            self.write_activity_metrics(&[&metrics], true)?;
            crate::persistence::commit_write_txn(&self.db)?;
            Ok::<_, rusqlite::Error>(written)
        })();
        let written = match result {
            Ok(written) => written,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        };
        self.cache_metrics(metrics);
        if retrack {
            self.publish_written_track(id, coords, Some(series), written, track_replaced);
        } else {
            self.invalidate_perf_cache();
        }
        if track_replaced {
            // The visits held address the old track's points.
            self.attach_after_store(id, true);
        }
        Ok(true)
    }
}
