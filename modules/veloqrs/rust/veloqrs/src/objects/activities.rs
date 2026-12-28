use crate::error::{VeloqError, with_engine, with_engine_try, with_reader, with_reader_try};
use crate::persistence::sections::conditioning;
use std::sync::Arc;

/// What the activity list paints under its cards for a batch of ids: the one
/// function the phone's highlight read and the link's answer both call.
pub(crate) fn highlights_bundle(
    conn: &rusqlite::Connection,
    activity_ids: &[String],
) -> crate::FfiActivityHighlightsBundle {
    let indicators =
        crate::persistence::indicators::pooled::activity_indicators(conn, activity_ids);
    crate::FfiActivityHighlightsBundle {
        section_counts: crate::persistence::indicators::section_counts_of(
            activity_ids,
            &indicators,
            &crate::persistence::indicators::pooled::activity_starts(conn, activity_ids),
            crate::clock::Clock::now().now_wall_seconds as i64,
        ),
        indicators,
        route_highlights: crate::persistence::fitness::derivations::pooled::route_highlights(
            conn,
            activity_ids,
        ),
        new_ground: crate::persistence::new_ground::pooled::new_ground_of(conn, activity_ids),
        strength_cards: super::strength::strength_cards(conn, activity_ids),
    }
}

#[derive(uniffi::Object)]
pub struct ActivityManager {
    pub(crate) _private: (),
}

/// The chart series an activity has for a series selection, and whether the
/// cached body is old enough to be touched. The phone's read and the link's
/// are this one: the series are `None` when neither the cached body nor the
/// stored points and times can answer the selection.
pub(crate) fn chart_streams_read(
    conn: &rusqlite::Connection,
    activity_id: &str,
    types: &str,
    packed: bool,
) -> rusqlite::Result<(Option<crate::FfiActivityStreams>, bool)> {
    let (body, stale) = crate::persistence::bodies::pooled::stream_body(conn, activity_id, types)?;
    let sport = crate::persistence::activities::pooled::activity_sport(conn, activity_id);
    let mut streams = body.and_then(|body| {
        crate::net::chart_streams::chart_streams_in_shape(
            &body,
            sport.as_deref().unwrap_or_default(),
            packed,
        )
    });
    // A track still carrying the corrected series shows no elevation until
    // the recorded one is fetched, which is a different answer from having none.
    if let Some(streams) = streams.as_mut()
        && streams.no_elevation
        && crate::persistence::activities::elevation_can_still_be_asked(conn, activity_id)?
    {
        streams.no_elevation = false;
        streams.elevation_owed = true;
    }
    Ok((streams, stale))
}

impl ActivityManager {
    pub fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }
}

#[uniffi::export]
impl ActivityManager {
    /// Store tracks from flat lat/lng pairs, `offsets` naming the pair each
    /// activity starts at. `elevations` is empty, or holds one recorded height
    /// in metres for each pair, NaN where there is none.
    pub fn add(
        &self,
        activity_ids: Vec<String>,
        all_coords: Vec<f64>,
        offsets: Vec<u32>,
        sport_types: Vec<String>,
        elevations: Vec<f64>,
    ) -> Result<(), VeloqError> {
        if !elevations.is_empty() && elevations.len() != all_coords.len() / 2 {
            return Err(VeloqError::database(format!(
                "elevations length {} does not match the {} points",
                elevations.len(),
                all_coords.len() / 2
            )));
        }
        if offsets.len() != activity_ids.len() {
            return Err(VeloqError::database(format!(
                "offsets length {} does not match activity_ids length {}",
                offsets.len(),
                activity_ids.len()
            )));
        }
        if !all_coords.len().is_multiple_of(2) {
            return Err(VeloqError::database(format!(
                "all_coords length {} is not an even count of lat/lon values",
                all_coords.len()
            )));
        }
        let (mutated, install, scheduled) = with_engine(|engine| {
            let install = crate::persistence::engine_install();
            let mut batch = Vec::with_capacity(activity_ids.len());
            for (i, id) in activity_ids.iter().enumerate() {
                let start = offsets[i] as usize;
                let end = offsets
                    .get(i + 1)
                    .map(|&o| o as usize)
                    .unwrap_or(all_coords.len() / 2);
                let coords = track_of(&all_coords, &elevations, start, end);
                let sport = sport_types.get(i).cloned().unwrap_or_default();
                batch.push((id.clone(), coords, sport));
            }
            // Read before the batch is consumed, and recorded after it lands,
            // since storing a track resets both columns.
            let elevated: Vec<String> = batch
                .iter()
                .filter(|(_, coords, _)| coords.iter().any(|p| p.elevation.is_some()))
                .map(|(id, ..)| id.clone())
                .collect();
            let mutated = engine.add_activities_batch(batch)?;
            let states: Vec<(String, u8)> = elevated
                .iter()
                .map(|id| (id.clone(), crate::persistence::ELEVATION_STATE_FETCHED))
                .collect();
            let sources: Vec<(String, u8)> = elevated
                .into_iter()
                .map(|id| (id, crate::persistence::ELEVATION_SOURCE_DEVICE))
                .collect();
            engine
                .record_elevation_state(&states)
                .and_then(|()| engine.record_elevation_source(&sources))?;
            // Junction rows now, so a stored ride shows its sections and PRs
            // without waiting on a detect run, which may be suspended.
            let (_, scheduled) = engine.attach_new_activities(&activity_ids);
            Ok::<_, VeloqError>((mutated, install, scheduled))
        })??;
        if let Some(scheduled) = scheduled {
            scheduled.start();
        }
        // Announced after `with_engine` has let the lock go: the reader this
        // wakes reads the new track through that same lock. An add that
        // replaced a stored track with a different one is the only case, so a
        // routine re-sync announces nothing.
        if !mutated.is_empty() {
            crate::observer::notify(crate::observer::Announcement::GpsTracksMutated(mutated));
        }
        // A batch stored through the FFI is a stored batch like any other:
        // the engine owns the detection run that follows it.
        conditioning::note_stored_for(install, activity_ids.len() as u32);
        conditioning::condition_pending();
        Ok(())
    }

    /// Store the recording atomically; detection sees it only after commit.
    /// Answers the key the ride is stored under, which the recording names.
    ///
    /// The track is read from the FIT the save wrote, on the worker, so it
    /// never crosses the bridge and the launch replay of a failed write reads
    /// the same file the save did. `None` is a manual entry, which has no file
    /// and gets a row with no track. A FIT that cannot be read fails the save
    /// rather than storing a ride with no track.
    ///
    /// A ride another source already stored, such as a Garmin push, gets no
    /// row of its own: the phone joins that row, its file is linked to it, and
    /// the answer is that row's key.
    async fn save_provisional(
        &self,
        activity_id: String,
        fit_path: Option<String>,
        body: crate::FfiActivityBody,
    ) -> Result<String, VeloqError> {
        // Taken at the call, not when the worker runs: a restore or an account
        // switch can reopen the engine before the worker is scheduled.
        let install = crate::persistence::engine_install();
        run_provisional_worker(move || {
            let (coords, body, laps, series) = match fit_path {
                Some(path) => {
                    let data = fit_bytes(&path)?;
                    let typed = typed_edit(&body);
                    if let Some(row) = join_stored_ride(install, &activity_id, &data, &typed)? {
                        return Ok(row);
                    }
                    let recording = fit_recording(&data)?;
                    let body = with_session_totals(body, &recording)?;
                    // The series and the clock the file holds, in the index
                    // of the track they were built with, so the row keeps its
                    // own readings when no copy ever comes from elsewhere. A
                    // file whose series cannot be built keeps its track alone.
                    match phone_series(&activity_id, &data) {
                        Some(prepared) => {
                            let coords: Vec<f64> = prepared
                                .coords
                                .iter()
                                .flat_map(|p| [p.latitude, p.longitude])
                                .collect();
                            (coords, body, file_laps(&data), Some(prepared))
                        }
                        None => {
                            let coords: Vec<f64> = recording
                                .track
                                .iter()
                                .flat_map(|p| [p.latitude, p.longitude])
                                .collect();
                            (coords, body, file_laps(&data), None)
                        }
                    }
                }
                None => (Vec::new(), body, None, None),
            };
            save_provisional_for(
                install,
                &activity_id,
                coords,
                &body,
                laps,
                series
                    .as_ref()
                    .map(|p| (p.streams.as_slice(), p.clock.as_slice())),
            )?;
            Ok(activity_id)
        })
        .await
    }

    /// The recording identity survives retries before its library update lands.
    fn provisional_id(&self, recording_id: String) -> String {
        crate::persistence::recordings::provisional_activity_id(&recording_id)
    }

    /// Keep when each followed step of a saved recording began and ended, in
    /// seconds of the saved activity, beside what each step planned. Answers
    /// false when no log was kept, past its bound even without its words, and
    /// the activity stands either way.
    fn store_plan_step_log(
        &self,
        activity_id: String,
        steps: Vec<crate::persistence::plan_step_logs::FfiLoggedStep>,
    ) -> Result<bool, VeloqError> {
        with_engine_try(|e| {
            crate::persistence::plan_step_logs::store(
                &e.db,
                &activity_id,
                &steps,
                crate::clock::Clock::now().now_seconds,
            )
            .map_err(|err| VeloqError::database(err.to_string()))
        })
    }

    /// The bearing and pitch an activity's 3D picture is drawn at: the stored
    /// pose, or one chosen now on the elevation tiles around its track and
    /// stored. None when it has no track or a tile cannot be had, and then a
    /// second ask soon after is answered none without trying again. The pose
    /// is the window class's own: a tall window with the side panel is picked
    /// over its own frames.
    async fn resolve_terrain_pose(
        &self,
        activity_id: String,
        window_class: crate::persistence::terrain_pose::WindowClass,
    ) -> Result<Option<crate::persistence::terrain_pose::FfiTerrainPose>, VeloqError> {
        crate::terrain_pose::resolve(activity_id, window_class).await
    }

    fn get_ids(&self) -> Result<Vec<String>, VeloqError> {
        with_reader_try(crate::persistence::activities::pooled::activity_ids)
    }

    /// The tracks a GPS pass still owes between two local days, inclusive,
    /// newest first: the census marks a track upstream, the body is stored,
    /// the device holds no track and the engine has not given up on it. Each
    /// carries what `start_fetch_and_store` takes. Empty when no athlete is set.
    fn get_gps_fetch_candidates(
        &self,
        oldest: String,
        newest: String,
    ) -> Result<Vec<crate::ffi::ActivitySportMapping>, VeloqError> {
        with_reader(|conn| {
            let athlete_id = crate::persistence::library::identity::account_of(
                conn,
                crate::persistence::library::sources::FfiSourceKind::Intervals,
            );
            athlete_id
                .map(|id| {
                    crate::persistence::activities::pooled::gps_fetch_candidates(
                        conn, &id, &oldest, &newest,
                    )
                })
                .unwrap_or_default()
        })
    }

    /// The activities whose track the engine has given up on, newest first,
    /// each with its stored name. Empty when no athlete is set.
    fn get_given_up_tracks(&self) -> Result<crate::FfiGivenUpTracks, VeloqError> {
        with_reader(|conn| {
            let athlete_id = crate::persistence::library::identity::account_of(
                conn,
                crate::persistence::library::sources::FfiSourceKind::Intervals,
            );
            athlete_id
                .map(|id| crate::persistence::activities::pooled::given_up_tracks(conn, &id))
                .unwrap_or_default()
        })
    }

    /// Whether the library already holds this activity.
    ///
    /// An in-memory `contains_key`, so the answer is one boolean rather than
    /// the whole id list. The push task asked `get_ids().includes(id)`, which
    /// lifted every id string across the bridge to decide one thing.
    fn has(&self, activity_id: String) -> Result<bool, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::activities::pooled::has_activity(conn, &activity_id)
        })
    }

    pub fn get_count(&self) -> Result<u32, VeloqError> {
        with_reader_try(crate::persistence::activities::pooled::activity_count)
    }

    /// Store untyped activity bodies. Demo mode seeds the same table a live
    /// sync writes, so every downstream read is identical in both modes.
    fn upsert_activity_bodies(&self, rows: Vec<crate::FfiActivityBody>) -> Result<(), VeloqError> {
        if rows.is_empty() {
            return Ok(());
        }
        with_engine_try(|e| {
            let mapped: Vec<(String, i64, String)> = rows
                .into_iter()
                .map(|r| {
                    (
                        r.activity_id,
                        crate::ffi_types::int_from_wire(r.date),
                        r.raw,
                    )
                })
                .collect();
            e.upsert_activity_bodies_with_metrics(&mapped)
        })
    }

    /// One stored activity typed as the detail screen reads it, or None when
    /// the engine has not got it.
    ///
    /// A caller after a single activity uses this rather than the window read
    /// below: the table is keyed by the id, so this is one row instead of a
    /// page of them read to find it. `is_detail` says whether
    /// the row is still the list form the detail fetch replaces. A read that
    /// fails is an error rather than `None`, so the screen reads again instead
    /// of waiting for a download of a body it already holds.
    fn get_activity_record(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::FfiActivityRecord>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::activities::pooled::activity_record(conn, &activity_id)
        })
    }

    /// What the detail screen finds under an activity id: the record, or why
    /// there is none. A removed activity and one whose details are lost beyond
    /// repair are told apart from one not yet downloaded, so the screen does
    /// not wait for a download that cannot come. A read that fails is an
    /// error.
    fn get_activity_read(&self, activity_id: String) -> Result<crate::FfiActivityRead, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::activities::pooled::activity_read(conn, &activity_id)
        })
    }

    /// The feed's read: one typed card per stored activity in a window,
    /// newest first, narrowed by a search and a sport chip and then paged. A
    /// search or a chip reaches every stored activity, not only the windows
    /// the feed has paged in.
    fn get_feed_cards(
        &self,
        query: crate::FfiActivityBodiesQuery,
    ) -> Result<crate::FfiFeedCardsPage, VeloqError> {
        let page = with_reader_try(|conn| {
            crate::persistence::activities::pooled::feed_card_page(conn, &query)
        });
        crate::net::owed_work::feed_answered();
        page
    }

    /// The first and last stored start, read from the metrics alone. The
    /// feed's first page needs these two dates and not the filter ranges.
    fn get_feed_date_span(&self) -> Result<crate::FfiFeedDateSpan, VeloqError> {
        with_reader_try(crate::persistence::screens::pooled::feed_date_span)
    }

    /// The span of the library the feed's filter bars draw across. The bars
    /// read it rather than a constant, so a library of ten years and one of
    /// three draw their own range. Sport families narrow the distance and
    /// duration bounds to those sports; none takes the whole library.
    fn get_feed_filter_bounds(
        &self,
        sport_families: Vec<crate::FfiSportFamily>,
    ) -> Result<crate::FfiFeedFilterBounds, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::screens::pooled::feed_filter_bounds(conn, &sport_families)
        })
    }

    /// Display names for a batch of activity ids, for a caller that holds ids
    /// and has to draw something an athlete recognises.
    ///
    /// Batched rather than one call per id: a caller drawing a row of chips
    /// would otherwise make a blocking FFI hop each, on a screen where a
    /// transition is already running. Ids the engine has no name for are
    /// absent from the answer rather than carrying an empty string, so the
    /// caller can tell "no name" from "a blank name" and fall back to the id.
    fn get_activity_names(
        &self,
        activity_ids: Vec<String>,
    ) -> Result<Vec<crate::FfiActivityName>, VeloqError> {
        with_reader(|conn| {
            let named = crate::persistence::strength::pooled::activity_names(conn, &activity_ids)?;
            // In the order asked for, so the caller does not re-sort what it
            // already had in the right order.
            Ok(activity_ids
                .iter()
                .filter_map(|id| {
                    named.get(id).map(|(name, date)| crate::FfiActivityName {
                        activity_id: id.clone(),
                        name: name.clone(),
                        date: *date as f64,
                    })
                })
                .collect())
        })?
    }

    /// Store an activity's interval payload directly, for demo seeding.
    fn set_interval_body(&self, activity_id: String, raw: String) -> Result<(), VeloqError> {
        with_engine_try(|e| e.set_interval_body(&activity_id, &raw))
    }

    /// Store a curve payload directly, for demo seeding. `kind` is
    /// "power" or "pace".
    fn set_curve_body(
        &self,
        kind: String,
        sport: String,
        days: f64,
        gap: bool,
        raw: String,
    ) -> Result<(), VeloqError> {
        let days = crate::ffi_types::int_from_wire(days);
        let kind = match kind.as_str() {
            "power" => crate::persistence::bodies::CurveKind::Power,
            "pace" => crate::persistence::bodies::CurveKind::Pace,
            other => {
                return Err(VeloqError::ParseError {
                    msg: format!("unknown curve kind: {}", other),
                });
            }
        };
        with_engine_try(|e| e.set_curve_body(kind, &sport, days, gap, &raw))
    }

    /// Replace the calendar events in a window, for demo seeding.
    fn replace_calendar_events(
        &self,
        oldest_ts: f64,
        newest_ts: f64,
        rows: Vec<crate::FfiCalendarEventBody>,
    ) -> Result<(), VeloqError> {
        let oldest_ts = crate::ffi_types::int_from_wire(oldest_ts);
        let newest_ts = crate::ffi_types::int_from_wire(newest_ts);
        with_engine_try(|e| {
            let mapped: Vec<(String, i64, String)> = rows
                .into_iter()
                .map(|r| (r.event_id, crate::ffi_types::int_from_wire(r.date), r.raw))
                .collect();
            e.replace_calendar_events(oldest_ts, newest_ts, &mapped)
        })
    }

    /// The series the detail screen asks for, which the first-use pass also
    /// stores a body for. The front end reads the list here and keeps none.
    pub fn detail_stream_types(&self) -> Vec<String> {
        crate::net::sync::DETAIL_STREAM_TYPES
            .iter()
            .map(|t| (*t).to_string())
            .collect()
    }

    /// An activity's chart series for a series selection: from the cached
    /// server body, or one rebuilt from the points and times the ingest
    /// already stored, with cadence in the unit of the activity's sport.
    /// `None` when neither can answer the selection, which is what makes the
    /// caller fetch. The body is parsed here and its series cross as float
    /// buffers, so the JavaScript thread parses nothing.
    fn get_activity_streams(
        &self,
        activity_id: String,
        types: String,
    ) -> Result<Option<crate::FfiActivityStreams>, VeloqError> {
        let install = crate::persistence::engine_install();
        let (streams, stale) =
            with_reader_try(|conn| chart_streams_read(conn, &activity_id, &types, false))?;
        if stale {
            let touched = crate::persistence::try_with_persistent_engine_for(install, |engine| {
                engine.try_touch_stream_body(&activity_id, &types)
            });
            if let Some(Err(error)) = touched
                && !matches!(
                    error.sqlite_error_code(),
                    Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
                )
            {
                return Err(VeloqError::database(error.to_string()));
            }
        }
        Ok(streams)
    }

    fn set_time_streams(
        &self,
        activity_ids: Vec<String>,
        all_times: Vec<u32>,
        offsets: Vec<u32>,
    ) -> Result<(), VeloqError> {
        with_engine(|e| {
            e.set_time_streams_flat(&activity_ids, &all_times, &offsets);
        })
    }

    pub fn get_missing_time_streams(
        &self,
        activity_ids: Vec<String>,
    ) -> Result<Vec<String>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::activities::pooled::time_streams_owed_upstream(conn, &activity_ids)
        })
    }

    /// The stored track, coordinate-encoded like every other track that leaves
    /// the engine.
    ///
    /// It used to box an `FfiGpsPoint` per point, and seven callers unboxed them
    /// again. On the detail screen that read re-runs on every `activities`
    /// announcement, over a ride of tens of thousands of points, which is the
    /// cost the encoding exists to avoid.
    fn get_gps_track(&self, activity_id: String) -> Result<Vec<u8>, VeloqError> {
        with_reader(|conn| {
            let points = crate::persistence::activities::pooled::gps_track(conn, &activity_id)
                .unwrap_or_default();
            crate::persistence::codec::encode_polyline(&points)
        })
    }

    /// One feed card's preview line, from the cached signature.
    ///
    /// The same thing `get_startup_data` hands the first cards. A card that
    /// asks for `get_gps_track` instead pays a full decode of the stored blob
    /// and one boxed record per point, for a thumbnail that draws at about a
    /// hundred.
    fn get_preview_track(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::FfiPreviewTrack>, VeloqError> {
        // Off the engine lock, like the feed bundle this serves a card of.
        let install = crate::persistence::engine_install();
        let (track, refilled) = with_reader(|conn| {
            crate::persistence::screens::pooled::preview_track_refilling(conn, &activity_id)
        })?;
        if let Some(signature) = refilled {
            crate::persistence::activities::persist_refilled_signatures(install, &[signature]);
        }
        Ok(track)
    }

    /// What one activity was worth, as the title and body a lock screen shows
    /// and the same finding whole for a screen.
    ///
    /// `None` when no templates have been pushed yet, which is a body of raw
    /// keys avoided rather than a failure. The engine reads the kinds the
    /// athlete has on from the stored choices, and finds the step itself. The
    /// master switch is the caller's: it has already decided to post.
    fn activity_notification(
        &self,
        activity_id: String,
        activity_name: String,
    ) -> Result<Option<crate::FfiActivityNotification>, VeloqError> {
        // Off the engine lock: every read behind the ladder is committed rows,
        // and a push lands as often as not while a sync page is committing.
        with_reader(|conn| {
            let gate = crate::notifications::preferences::read(conn)
                .ok()
                .flatten()
                .unwrap_or_default()
                .types_gate();
            crate::notifications::build_notification_pooled(
                conn,
                &activity_id,
                &activity_name,
                &gate,
            )
        })
    }

    /// The title and body recorded when the pulled Garmin ride `activity_id`
    /// was announced, which is the entry the app posts. `None` when none was
    /// recorded.
    fn pulled_ride_entry(&self, activity_id: String) -> Option<crate::FfiPulledRideEntry> {
        crate::push::recorded_entry(&activity_id)
    }

    /// Record that the app presented the entry for the pulled Garmin ride
    /// `activity_id`, with the title and body it showed. Until then the ride is
    /// owed, so a failed presentation is retried and a later push still posts.
    fn confirm_pulled_ride_posted(&self, activity_id: String, title: String, body: String) {
        crate::push::confirm_pulled_ride_posted(
            crate::persistence::engine_install(),
            &activity_id,
            &title,
            &body,
        );
    }

    pub fn remove(&self, activity_id: String) -> Result<(), VeloqError> {
        with_engine_try(|e| {
            // A line a section draws from this ride is the ride's to keep. A
            // version cut from it that no section draws now is stored first,
            // and only one that cannot be stored holds the ride.
            let mut referencing = e.sections_anchored_to(&activity_id);
            if referencing.is_empty() {
                referencing = e.store_unanchored_lines_cut_from(&activity_id)?;
            }
            if !referencing.is_empty() {
                return Err(VeloqError::ReferenceActivity {
                    msg: referencing.join(","),
                });
            }
            Ok(e.remove_activity_for(
                &activity_id,
                crate::persistence::activity::removal::RemovalCause::RemovedInVeloq,
            )?)
        })
    }

    /// Set the athlete's name, sport, description and effort on one activity,
    /// each `None` for the source's value; all `None` clears the edit. A later
    /// sync keeps it, and nothing is sent to the source. With `changed` given,
    /// only those fields of `edit` are written, over the edit the activity holds
    /// when the write runs, so a field set elsewhere meanwhile stays.
    ///
    /// A new sport settles the library's curves again, so the write runs on a
    /// worker thread and the caller is not held while the engine is.
    async fn set_activity_edit(
        &self,
        activity_id: String,
        edit: crate::persistence::activity_edits::ActivityEdit,
        changed: Option<Vec<crate::persistence::activity_edits::ActivityEditField>>,
    ) -> Result<(), VeloqError> {
        run_provisional_worker(move || {
            with_engine_try(|e| e.set_activity_edit_fields(&activity_id, changed.as_deref(), &edit))
        })
        .await
    }

    /// Pair the lift `phone_id` this phone recorded with `partner_id`, a
    /// recording of the same workout from elsewhere on its day: the phone's
    /// session, sets, sources and file move to `partner_id` and the phone's
    /// own row goes. Answers the key the pair is held under.
    async fn pair_lift(&self, phone_id: String, partner_id: String) -> Result<String, VeloqError> {
        run_provisional_worker(move || {
            with_engine(|e| e.pair_lift(&phone_id, &partner_id))?
                .map_err(|e| VeloqError::database(e.to_string()))
        })
        .await
    }

    /// Where `activity_id` sits: this library's copy and every service or
    /// store that holds it, held it or was sent it, with each one's status,
    /// what it gave and what can be done there. Read on a worker thread.
    async fn activity_places(
        &self,
        activity_id: String,
    ) -> Result<crate::persistence::screens::places::FfiActivityPlaces, VeloqError> {
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                with_reader_try(|conn| {
                    crate::persistence::screens::places::activity_places(conn, &activity_id)
                })
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))?
    }

    /// Part the pair `activity_id`: the recording that joined it is stored
    /// again on its own from its own file, and the phone's recording is not
    /// paired by itself again. Answers the key of the activity that left.
    async fn part_lift(&self, activity_id: String) -> Result<String, VeloqError> {
        run_provisional_worker(move || {
            with_engine(|e| e.part_lift(&activity_id))?
                .map_err(|e| VeloqError::database(e.to_string()))
        })
        .await
    }

    /// Add `add` to every activity in `activity_ids` and take `remove` off
    /// them, as one change: every activity changes or none does. Answers, per
    /// label, the activities it changed, which an undo reverses. Nothing is
    /// sent to a source.
    fn set_activity_labels(
        &self,
        activity_ids: Vec<String>,
        add: Vec<String>,
        remove: Vec<String>,
    ) -> Result<Vec<crate::persistence::activity_labels::LabelChange>, VeloqError> {
        with_engine_try(|e| e.set_activity_labels(&activity_ids, &add, &remove))
    }

    /// Rename a label on every activity that carries it, merging it into `to`
    /// where `to` is held already. Answers the activities that carried `from`.
    fn rename_label(&self, from: String, to: String) -> Result<Vec<String>, VeloqError> {
        with_engine_try(|e| e.rename_label(&from, &to))
    }

    /// Take a label off every activity, answering the ones that carried it.
    fn remove_label(&self, label: String) -> Result<Vec<String>, VeloqError> {
        with_engine_try(|e| e.remove_label(&label))
    }

    /// Every label of the library with how many activities carry it, the most
    /// used first.
    fn library_labels(
        &self,
    ) -> Result<Vec<crate::persistence::activity_labels::LibraryLabel>, VeloqError> {
        with_reader_try(crate::persistence::activity_labels::library_labels)
    }

    /// Store an exercise session a health platform handed over, or link it to
    /// the ride the library already holds. `source` is the health store and
    /// `session_json` is the session with its series joined by time
    /// (`persistence::health_session::HealthSession`).
    fn store_health_session(
        &self,
        source: crate::persistence::SourceKind,
        session_json: String,
    ) -> Result<crate::FfiHealthSessionOutcome, VeloqError> {
        use crate::persistence::health_session::{Stored, parse_session};
        let session = match parse_session(&session_json) {
            Ok(session) => session,
            Err(reason) => return Ok(refused_session(reason)),
        };
        // The announcement runs on its own thread, which nothing waits for.
        let (stored, _announcing) = store_read_session(source, &session)?;
        let outcome = match stored {
            Stored::Row {
                key,
                tracked,
                ambiguous,
            } => {
                if tracked {
                    conditioning::note_stored_for(crate::persistence::engine_install(), 1);
                    conditioning::condition_pending();
                }
                crate::FfiHealthSessionOutcome::Stored { key, ambiguous }
            }
            Stored::AlreadyHeld => crate::FfiHealthSessionOutcome::AlreadyHeld,
            Stored::Linked { to } => crate::FfiHealthSessionOutcome::Linked { to },
        };
        crate::persistence::library_sources::PLATFORM_READS
            .note_outcomes(source, std::slice::from_ref(&outcome));
        Ok(outcome)
    }

    /// Store a page of exercise sessions a health platform handed over, each
    /// as `store_health_session` stores one, on a worker thread. The page's
    /// scores, curves and fitness series are worked out once, and its rides
    /// are announced once. Each session parses on its own: one that does not
    /// is answered `Refused` at its place and the rest are stored. The answers
    /// keep the page's order, one for each session handed over.
    async fn store_health_sessions(
        &self,
        source: crate::persistence::SourceKind,
        sessions_json: Vec<String>,
    ) -> Result<Vec<crate::FfiHealthSessionOutcome>, VeloqError> {
        use crate::persistence::health_session::parse_page;
        let mut sessions = Vec::new();
        // Per position of the page: `None` for a session taken, `Some` for the reason it was refused.
        let mut refusals = Vec::with_capacity(sessions_json.len());
        for parsed in parse_page(&sessions_json) {
            match parsed {
                Ok(session) => {
                    sessions.push(session);
                    refusals.push(None);
                }
                Err(reason) => refusals.push(Some(reason)),
            }
        }
        let stored = if sessions.is_empty() {
            Vec::new()
        } else {
            run_provisional_worker(move || store_read_page(source, &sessions)).await?
        };
        let mut stored = stored.into_iter();
        let outcomes: Vec<crate::FfiHealthSessionOutcome> = refusals
            .into_iter()
            .map(|refusal| match refusal {
                Some(reason) => Ok(refused_session(reason)),
                None => stored.next().ok_or_else(|| {
                    VeloqError::database("the page stored fewer sessions than it was given")
                }),
            })
            .collect::<Result<_, VeloqError>>()?;
        crate::persistence::library_sources::PLATFORM_READS.note_outcomes(source, &outcomes);
        Ok(outcomes)
    }

    /// The record ids of the health store's sessions stored within the last two
    /// days that a read hands over again, newest first, at most one page. A
    /// series record written after a session was read is no change to the
    /// session, so the read asks for these again.
    fn recent_health_sessions(
        &self,
        source: crate::persistence::SourceKind,
        now: f64,
    ) -> Result<Vec<String>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::health_session::recent_sessions(conn, source, now as i64)
        })?
        .map_err(|e| VeloqError::database(e.to_string()))
    }

    /// Take a session the platform deleted out of the library. The ride the
    /// session made goes unless another source also holds it. `true` when a
    /// ride was removed.
    async fn remove_health_session(
        &self,
        source: crate::persistence::SourceKind,
        record_id: String,
    ) -> Result<bool, VeloqError> {
        use crate::persistence::health_session::{Removed, remove_session};
        run_provisional_worker(move || {
            let removed = with_engine(|e| remove_session(e, source, &record_id))?
                .map_err(|e| VeloqError::database(e.to_string()))?;
            Ok(removed == Removed::Row)
        })
        .await
        .inspect(|removed| {
            if *removed {
                crate::persistence::library_sources::PLATFORM_READS.note_removed(source, 1);
            }
        })
    }

    /// Settle the source's held sessions that a full read of `from_unix` to
    /// `to_unix` (session starts, Unix seconds) did not deliver, as a reported
    /// deletion would. A session outside the range is left alone. Returns how
    /// many rides were removed.
    async fn settle_unseen_health_sessions(
        &self,
        source: crate::persistence::SourceKind,
        seen_ids: Vec<String>,
        from_unix: f64,
        to_unix: f64,
    ) -> Result<u32, VeloqError> {
        run_provisional_worker(move || {
            with_engine(|e| {
                crate::persistence::health_session::settle_unseen_sessions(
                    e,
                    source,
                    &seen_ids,
                    from_unix as i64,
                    to_unix as i64,
                )
            })?
            .map_err(|e| VeloqError::database(e.to_string()))
        })
        .await
        .inspect(|removed| {
            crate::persistence::library_sources::PLATFORM_READS.note_removed(source, *removed);
        })
    }

    fn debug_clone(&self, source_id: String, count: u32) -> Result<u32, VeloqError> {
        with_engine(|e| e.debug_clone_activity(&source_id, count))
    }

    /// Combined activity-list highlight bundle: section indicators (PRs +
    /// trends), route highlights and the strength cards for the same batch of
    /// activity IDs in a single FFI round-trip. Consumed by
    /// `useActivitySectionHighlights`.
    fn get_highlights_bundle(
        &self,
        activity_ids: Vec<String>,
    ) -> Result<crate::FfiActivityHighlightsBundle, VeloqError> {
        with_reader(|conn| highlights_bundle(conn, &activity_ids))
    }

    /// Everything the activity detail screen paints with, in one engine lock:
    /// engine counts, route groups, matched and custom sections, encounters,
    /// indicator highlights, this activity's portion of each section it
    /// traverses, and the sections where it holds the record.
    ///
    /// `min_route_activities` filters the returned route groups here, so the
    /// screen does not filter them after the fact.
    fn get_detail_data(
        &self,
        activity_id: String,
        min_route_activities: u32,
    ) -> Result<crate::FfiActivityDetailData, VeloqError> {
        // Off the engine lock: every read behind this is committed rows, and the
        // screen is opened from a notification or a deep link, where a sync is
        // very often mid-page and holding the writer.
        with_reader(|conn| {
            crate::persistence::screens::pooled::activity_detail_data(
                conn,
                &activity_id,
                min_route_activities,
            )
        })
    }
}

use crate::persistence::activity::edits::ActivityEdit;

/// Busy refusals the provisional save has slept past since process start. A
/// count is how a test sees the save inside its retry loop, where it must not
/// be holding the engine, rather than guessing at it with a sleep.
pub(crate) static PROVISIONAL_BUSY_RETRIES: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);

/// The bytes of a recording's FIT.
///
/// The app names the file by its documents-directory URI, so the scheme is
/// dropped before it is opened.
fn fit_bytes(path: &str) -> Result<Vec<u8>, VeloqError> {
    let path = crate::net::transport::strip_file_scheme(path);
    std::fs::read(path)
        .map_err(|e| VeloqError::database(format!("the recording's FIT could not be read: {e}")))
}

/// The row of another source that holds the ride the recording under the key
/// `activity_id` saved as `fit`, once the phone has joined it: the phone is
/// recorded as one of the row's sources and the file is linked to it, which
/// keeps the fuller original and supplies a track and series the row lacks.
///
/// `None` leaves the save to store the recording's own row: the door found no
/// row of the ride, the key names no recording, the key already holds the
/// ride from an earlier save.
fn join_stored_ride(
    install: u64,
    activity_id: &str,
    fit: &[u8],
    typed: &ActivityEdit,
) -> Result<Option<String>, VeloqError> {
    use crate::net::garmin::ingest::prepare_file;

    let Some(recording_id) = crate::persistence::recordings::recording_id_of(activity_id) else {
        return Ok(None);
    };
    let prepared = prepare_file(activity_id, fit);
    let joined = crate::persistence::with_persistent_engine_for(install, |engine| {
        join_on_engine(engine, activity_id, recording_id, fit, &prepared, typed)
    });
    match joined {
        Some(joined) => joined,
        None if crate::persistence::engine_install() != install => Err(VeloqError::database(
            "the library changed before the recording was saved",
        )),
        None => Err(VeloqError::NotInitialized),
    }
}

/// The name, notes and effort the athlete typed at save, read from the
/// recording's body. A field the body does not carry is `None`. The name is
/// the athlete's only when the body marks it `name_typed`: a suggestion they
/// left alone would otherwise hide the title of the row the recording joins.
fn typed_edit(body: &crate::FfiActivityBody) -> ActivityEdit {
    let raw: serde_json::Value = serde_json::from_str(&body.raw).unwrap_or_default();
    let name_typed = raw["name_typed"].as_bool().unwrap_or(false);
    ActivityEdit {
        name: raw["name"]
            .as_str()
            .filter(|_| name_typed)
            .map(str::to_owned),
        sport: None,
        description: raw["description"].as_str().map(str::to_owned),
        rpe: raw["icu_rpe"]
            .as_f64()
            .and_then(|v| crate::persistence::activity::edits::rpe_of(Some(v))),
    }
}

/// [`join_stored_ride`] on the open engine. A finished strength session that
/// holds the key moves with the recording: its sets replace those of the row
/// joined, since they are the athlete's own entries, and the session is kept
/// under that row. What the athlete typed at save, `typed`, becomes their edit
/// of the row joined in the same transaction, filling only the fields they had
/// not already edited there.
pub(crate) fn join_on_engine(
    engine: &mut crate::persistence::PersistentEngine,
    activity_id: &str,
    recording_id: &str,
    fit: &[u8],
    prepared: &Result<
        crate::net::garmin::ingest::Prepared,
        crate::net::garmin::ingest::IngestError,
    >,
    typed: &ActivityEdit,
) -> Result<Option<String>, VeloqError> {
    use crate::net::garmin::ingest::{link_to_row, place_file};
    use crate::persistence::SourceKind;
    use crate::persistence::ride_door::Placed;

    if engine.has_stored_activity(activity_id) {
        return Ok(None);
    }
    if let Some(row) =
        join_stored_watch_file(engine, activity_id, recording_id, fit, prepared, typed)?
    {
        return Ok(Some(row));
    }
    let row = match place_file(engine, prepared, SourceKind::Phone, recording_id, &[]) {
        Placed::Held(row) | Placed::Declared(row) | Placed::Same(row) if row != activity_id => row,
        _ => return Ok(None),
    };
    let known_as = (SourceKind::Phone, recording_id);
    let database = |e: &dyn std::fmt::Display| VeloqError::database(e.to_string());
    move_to_row(engine, activity_id, recording_id, &row, typed).map_err(|e| database(&e))?;
    link_to_row(engine, &row, SourceKind::Phone, fit, prepared, known_as)
        .map_err(|e| database(&e))?;
    Ok(Some(row))
}

/// Move a recording from its own key to the row it joined, in one transaction:
/// a finished lift's partner sets are set aside, the session is rehomed, the
/// upload is settled, the phone's source moves and the recording names the row.
/// Both joins end here, so neither leaves the recording on a key with no row.
fn move_to_row(
    engine: &mut crate::persistence::PersistentEngine,
    activity_id: &str,
    recording_id: &str,
    row: &str,
    typed: &ActivityEdit,
) -> rusqlite::Result<()> {
    crate::persistence::climb_bests::in_connection_write_txn(&engine.db, |_| {
        if crate::persistence::strength_sessions::claims(&engine.db, activity_id)? {
            crate::persistence::lift_pairing::set_aside_partner_sets(
                &engine.db,
                recording_id,
                row,
            )?;
        }
        engine.rehome_sessions_held_by(activity_id, row, None)?;
        let laid = crate::persistence::activity::edits::lay_typed(&engine.db, row, typed)?;
        crate::persistence::lift_pairing::note_laid(&engine.db, recording_id, &laid)?;
        crate::persistence::ride_uploads::settle_on_join(
            &engine.db,
            activity_id,
            row,
            chrono::Utc::now().timestamp_millis(),
        )?;
        // The recording's own key holds no row from here on: the phone is a
        // source of the row it joined, and the recording names that row.
        engine.db.execute(
            "UPDATE OR IGNORE ride_sources SET activity_id = ?2
             WHERE activity_id = ?1 AND kind = 'phone'",
            rusqlite::params![activity_id, row],
        )?;
        engine.db.execute(
            "UPDATE recordings SET engine_activity_id = ?2 WHERE id = ?1",
            rusqlite::params![recording_id, row],
        )?;
        Ok(())
    })?;
    engine.reload_cached_metrics(row);
    Ok(())
}

/// The join of a finished lift to the row a watch's file named it by, stored
/// before the phone saved the lift. The file's active sets are read before the
/// session's own replace them, and the sets the phone missed are filled from
/// them. `None` when no stored file names the session held by `activity_id`.
fn join_stored_watch_file(
    engine: &mut crate::persistence::PersistentEngine,
    activity_id: &str,
    recording_id: &str,
    fit: &[u8],
    prepared: &Result<
        crate::net::garmin::ingest::Prepared,
        crate::net::garmin::ingest::IngestError,
    >,
    typed: &ActivityEdit,
) -> Result<Option<String>, VeloqError> {
    use crate::net::garmin::ingest::link_to_row;
    use crate::persistence::SourceKind;

    let database = |e: &dyn std::fmt::Display| VeloqError::database(e.to_string());
    let Some(session) = engine
        .finished_strength_session_for(activity_id)
        .map_err(|e| database(&e))?
    else {
        return Ok(None);
    };
    let Some(row) = crate::persistence::ride_identity::row_naming_session(&engine.db, &session.id)
        .map_err(|e| database(&e))?
        .filter(|row| row != activity_id)
    else {
        return Ok(None);
    };
    let parted = |key: &str| crate::persistence::lift_pairing::holds_parted(&engine.db, key);
    if parted(activity_id).map_err(|e| database(&e))? || parted(&row).map_err(|e| database(&e))? {
        return Ok(None);
    }
    let active_sets: Vec<crate::fit::FitExerciseSet> = engine
        .get_exercise_sets(&row)
        .map_err(|e| database(&e))?
        .into_iter()
        .filter(|set| set.set_type == crate::fit::STORED_ACTIVE)
        .collect();
    move_to_row(engine, activity_id, recording_id, &row, typed).map_err(|e| database(&e))?;
    let known_as = (SourceKind::Phone, recording_id);
    link_to_row(engine, &row, SourceKind::Phone, fit, prepared, known_as)
        .map_err(|e| database(&e))?;
    let lift = crate::fit::FitWatchLift {
        session_id: session.id,
        active_sets,
    };
    if let Err(e) = engine.fill_from_watch_file(&row, &lift) {
        log::warn!("veloqrs: [garmin] sets of {row} not filled from the watch: {e}");
    }
    Ok(Some(row))
}

/// What a recording's FIT holds: its track and its session totals.
fn fit_recording(data: &[u8]) -> Result<crate::fit::FitRecording, VeloqError> {
    let parse_error =
        |e| VeloqError::database(format!("the recording's FIT could not be parsed: {e}"));
    let mut recording = crate::fit::parse::parse_fit_recording(data).map_err(parse_error)?;
    recording.totals = crate::fit::parse_fit_activity(data)
        .map_err(parse_error)?
        .totals;
    Ok(recording)
}

/// The laps a recording's FIT holds, as the interval body a file import
/// stores them in, with the file's sample count. `None` for a file with fewer
/// than two laps. A file whose activity does not decode stores no laps; its
/// track and totals are still saved from the same bytes.
fn file_laps(data: &[u8]) -> Option<(String, u32)> {
    let activity = crate::fit::parse_fit_activity(data).ok()?;
    let body = crate::persistence::intervals::lap_body(&activity)?;
    Some((
        body,
        u32::try_from(activity.samples.len()).unwrap_or(u32::MAX),
    ))
}

/// The body with the session figures the ride's FIT records.
///
/// The elapsed time, moving time, distance, ascent, average heart rate and top
/// speed are the file's. A ride that never uploads keeps this row for good, so
/// the row takes them from the file by the engine's own rules rather than from
/// figures the app would have to sum alongside it. A figure the file does not
/// carry leaves the body's own.
fn with_session_totals(
    mut body: crate::FfiActivityBody,
    recording: &crate::fit::FitRecording,
) -> Result<crate::FfiActivityBody, VeloqError> {
    let totals = &recording.totals;
    let figures = [
        ("elapsed_time", recording.elapsed_seconds.map(f64::round)),
        ("max_speed", recording.max_speed),
        ("moving_time", totals.moving_secs.map(f64::round)),
        ("distance", totals.distance),
        ("total_elevation_gain", totals.ascent),
        ("average_heartrate", totals.avg_heart_rate),
    ];
    if figures.iter().all(|(_, value)| value.is_none()) {
        return Ok(body);
    }
    let mut raw: serde_json::Map<String, serde_json::Value> = serde_json::from_str(&body.raw)
        .map_err(|e| {
            VeloqError::database(format!("the provisional body is not a JSON object: {e}"))
        })?;
    for (key, value) in figures {
        let Some(value) = value else { continue };
        let number = if value.fract() == 0.0 && matches!(key, "elapsed_time" | "moving_time") {
            (value as i64).into()
        } else {
            value.into()
        };
        raw.insert(key.into(), number);
    }
    body.raw = serde_json::Value::Object(raw).to_string();
    Ok(body)
}

/// The track, series and clock a phone recording's FIT holds, or `None` when
/// its series cannot be built. A file with no positions, an indoor session,
/// still gives its series, held by sample index.
fn phone_series(activity_id: &str, data: &[u8]) -> Option<crate::net::garmin::ingest::Prepared> {
    crate::net::garmin::ingest::prepare_file(activity_id, data)
        .ok()
        .filter(|prepared| !prepared.streams.is_empty())
}

/// The provisional save, written into the library that was open at `install`.
/// With `laps`, the file's interval body is stored in the same engine call as
/// the row, so a busy retry repeats both.
fn save_provisional_for(
    install: u64,
    activity_id: &str,
    coords: Vec<f64>,
    body: &crate::FfiActivityBody,
    laps: Option<(String, u32)>,
    series: Option<(&[crate::net::types::StreamDto], &[u32])>,
) -> Result<(), VeloqError> {
    if !coords.len().is_multiple_of(2) {
        return Err(VeloqError::database(
            "provisional coordinates must be lat/lon pairs",
        ));
    }
    let has_track = !coords.is_empty();
    let points: Vec<crate::GpsPoint> = coords
        .as_chunks::<2>()
        .0
        .iter()
        .map(|p| crate::GpsPoint::new(p[0], p[1]))
        .collect();
    let started = std::time::Instant::now();
    let stored = loop {
        let result = crate::persistence::with_persistent_engine_for(install, |engine| {
            let existed = engine.get_activity_body(activity_id).is_some();
            let saved = match series {
                Some((streams, clock)) => engine.try_save_file_activity(
                    activity_id,
                    &points,
                    body,
                    &crate::persistence::activities::FileSeries {
                        streams,
                        clock,
                        origin: crate::persistence::Origin::PHONE,
                    },
                ),
                None => engine.try_save_provisional_activity(activity_id, &points, body),
            }
            .and_then(|()| match &laps {
                Some((laps, file_records)) => engine.store_file_laps(
                    activity_id,
                    laps,
                    *file_records,
                    crate::persistence::Origin::PHONE,
                ),
                None => Ok(()),
            });
            saved.map(|()| !existed)
        });
        match result {
            Some(Ok(stored)) => break stored,
            Some(Err(error))
                if matches!(
                    error.sqlite_error_code(),
                    Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
                ) && started.elapsed() < std::time::Duration::from_secs(5) =>
            {
                PROVISIONAL_BUSY_RETRIES.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            Some(Err(error)) => {
                return Err(VeloqError::database(error.to_string()));
            }
            None if crate::persistence::engine_install() != install => {
                return Err(VeloqError::database(
                    "the library changed before the recording was saved",
                ));
            }
            None => return Err(VeloqError::NotInitialized),
        }
    };
    if has_track && stored {
        conditioning::note_stored_for(install, 1);
        conditioning::condition_pending();
    }
    // A recording waits for its row before the schedule may send it.
    crate::net::connectivity::nudge();
    Ok(())
}

async fn run_provisional_worker<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, VeloqError> + Send + 'static,
) -> Result<T, VeloqError> {
    crate::runtime::ASYNC_RUNTIME
        .spawn_blocking(move || {
            pause_provisional_worker();
            work()
        })
        .await
        .map_err(|error| {
            VeloqError::database(format!("Provisional activity worker failed: {error}"))
        })?
}

#[cfg(not(test))]
fn pause_provisional_worker() {}

/// One activity's points out of the flat buffer, held to the same gate as a
/// downloaded track so a caller that skips its own check stores nothing bad.
fn track_of(
    all_coords: &[f64],
    elevations: &[f64],
    start: usize,
    end: usize,
) -> Vec<crate::GpsPoint> {
    (start..end)
        .filter_map(|j| {
            let lat = *all_coords.get(j * 2)?;
            let lng = *all_coords.get(j * 2 + 1)?;
            let elevation = elevations.get(j).copied().filter(|e| e.is_finite());
            crate::net::types::is_storable(lat, lng).then_some(crate::GpsPoint {
                latitude: lat,
                longitude: lng,
                elevation,
            })
        })
        .collect()
}

#[cfg(test)]
static PROVISIONAL_WORKER_GATE: std::sync::Mutex<
    Option<(std::sync::mpsc::Sender<()>, std::sync::mpsc::Receiver<()>)>,
> = std::sync::Mutex::new(None);

#[cfg(test)]
fn pause_provisional_worker() {
    let gate = PROVISIONAL_WORKER_GATE.lock().unwrap().take();
    if let Some((started, release)) = gate {
        started.send(()).unwrap();
        release.recv().unwrap();
    }
}

/// Store a session a health store's read handed over, and announce the ride
/// when the session placed a new one that is news. The handle is the
/// announcement's thread.
pub(crate) fn store_read_session(
    source: crate::persistence::SourceKind,
    session: &crate::persistence::health_session::HealthSession,
) -> Result<
    (
        crate::persistence::health_session::Stored,
        Option<std::thread::JoinHandle<()>>,
    ),
    VeloqError,
> {
    use crate::persistence::health_session::{Stored, key_of, store_session};
    let own_key = key_of(source, &session.record_id);
    let (held, stored) = with_engine(|e| {
        // A held ride gaining its route also answers with its row.
        let held = e.has_stored_activity(&own_key);
        (held, store_session(e, source, session))
    })?;
    let stored = stored.map_err(|e| VeloqError::database(e.to_string()))?;
    let announcing = match &stored {
        Stored::Row { key, .. } if !held => crate::push::announce_read_ride(
            crate::persistence::engine_install(),
            source,
            key,
            session.start_unix,
        ),
        _ => None,
    };
    Ok((stored, announcing))
}

/// The answer to a session that did not parse: nothing is stored, and the read
/// goes on past it. The reason is logged here, where the refusal is made.
fn refused_session(reason: String) -> crate::FfiHealthSessionOutcome {
    log::warn!("veloqrs: [HealthSession] a session was refused: {reason}");
    crate::FfiHealthSessionOutcome::Refused { reason }
}

/// Store a page of sessions a health store's read handed over and announce
/// the rides that are news, once for the page.
fn store_read_page(
    source: crate::persistence::SourceKind,
    sessions: &[crate::persistence::health_session::HealthSession],
) -> Result<Vec<crate::FfiHealthSessionOutcome>, VeloqError> {
    use crate::persistence::health_session::{Stored, key_of, store_page};
    let (held, stored) = with_engine(|e| {
        let held: Vec<bool> = sessions
            .iter()
            .map(|s| e.has_stored_activity(&key_of(source, &s.record_id)))
            .collect();
        (held, store_page(e, source, sessions))
    })?;
    let install = crate::persistence::engine_install();
    let mut tracked_rows = 0;
    let mut outcomes = Vec::with_capacity(stored.len());
    let mut failure = None;
    for ((stored, held), session) in stored.into_iter().zip(held).zip(sessions) {
        match stored {
            Ok(Stored::Row {
                key,
                tracked,
                ambiguous,
            }) => {
                if tracked {
                    tracked_rows += 1;
                }
                if !held {
                    // The announcement runs on its own thread, which nothing waits for.
                    let _announcing =
                        crate::push::announce_read_ride(install, source, &key, session.start_unix);
                }
                outcomes.push(crate::FfiHealthSessionOutcome::Stored { key, ambiguous });
            }
            Ok(Stored::AlreadyHeld) => outcomes.push(crate::FfiHealthSessionOutcome::AlreadyHeld),
            Ok(Stored::Linked { to }) => {
                outcomes.push(crate::FfiHealthSessionOutcome::Linked { to });
            }
            Err(e) => failure = failure.or(Some(VeloqError::database(e.to_string()))),
        }
    }
    if tracked_rows > 0 {
        conditioning::note_stored_for(install, tracked_rows);
        conditioning::condition_pending();
    }
    failure.map_or(Ok(outcomes), Err)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Scenario: an activity updated from an earlier build holds a track whose
    /// elevation is the corrected series, so the engine shows none of it until
    /// the recorded one is fetched.
    ///
    /// Expected behaviour: the chart answer says the elevation is owed and
    /// not that the activity has none; an activity that never had any still
    /// says it has none.
    mod owed_elevation {
        use super::*;
        use crate::GpsPoint;
        use crate::persistence::PersistentEngine;

        fn flat(elevated: bool) -> Vec<GpsPoint> {
            (0..30)
                .map(|n| {
                    let lng = 7.0 + f64::from(n) * 0.0001;
                    if elevated {
                        GpsPoint::with_elevation(46.0, lng, 400.0 + f64::from(n))
                    } else {
                        GpsPoint::new(46.0, lng)
                    }
                })
                .collect()
        }

        fn streams_of(engine: &PersistentEngine, id: &str) -> crate::FfiActivityStreams {
            chart_streams_read(&engine.db, id, "latlng", false)
                .unwrap()
                .0
                .expect("a body rebuilt from the track")
        }

        #[test]
        fn a_track_owed_its_elevation_is_not_one_with_none() {
            let _serial = crate::test_globals::serial_global_state();
            let mut engine = PersistentEngine::in_memory().unwrap();
            engine
                .add_activities_batch(vec![
                    ("owed".into(), flat(true), "Run".into()),
                    ("flat".into(), flat(false), "Run".into()),
                ])
                .unwrap();
            engine
                .db
                .execute(
                    "UPDATE gps_tracks SET elevation_source = ?1 WHERE activity_id = 'owed'",
                    [i64::from(crate::persistence::ELEVATION_SOURCE_CORRECTED)],
                )
                .unwrap();

            crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);

            let owed = streams_of(&engine, "owed");
            assert!(owed.elevation_owed);
            assert!(!owed.no_elevation);

            let none = streams_of(&engine, "flat");
            assert!(!none.elevation_owed);
            assert!(none.no_elevation);
        }

        fn owed_engine() -> PersistentEngine {
            let mut engine = PersistentEngine::in_memory().unwrap();
            engine
                .add_activities_batch(vec![("owed".into(), flat(true), "Run".into())])
                .unwrap();
            engine
                .db
                .execute(
                    "UPDATE gps_tracks SET elevation_source = ?1 WHERE activity_id = 'owed'",
                    [i64::from(crate::persistence::ELEVATION_SOURCE_CORRECTED)],
                )
                .unwrap();
            engine
        }

        #[test]
        fn a_track_the_walk_gave_up_on_is_not_owed() {
            let _serial = crate::test_globals::serial_global_state();
            let engine = owed_engine();
            crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
            engine
                .db
                .execute(
                    "UPDATE gps_tracks SET elevation_attempts = ?1 WHERE activity_id = 'owed'",
                    [i64::from(
                        crate::net::elevation_backfill::ELEVATION_ATTEMPT_LIMIT,
                    )],
                )
                .unwrap();

            let streams = streams_of(&engine, "owed");
            assert!(!streams.elevation_owed);
            assert!(streams.no_elevation);
        }

        #[test]
        fn a_track_no_live_intervals_holder_names_is_not_owed() {
            let _serial = crate::test_globals::serial_global_state();
            let engine = owed_engine();

            let streams = streams_of(&engine, "owed");
            assert!(!streams.elevation_owed);
            assert!(streams.no_elevation);
        }

        #[test]
        fn a_held_back_track_is_not_owed() {
            let _serial = crate::test_globals::serial_global_state();
            let engine = owed_engine();
            crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
            engine
                .db
                .execute(
                    "INSERT INTO activity_held_back (activity_id) VALUES ('owed')",
                    [],
                )
                .unwrap();

            assert!(!streams_of(&engine, "owed").elevation_owed);
        }
    }

    /// Scenario: a sync holds the engine while the athlete pairs or parts a
    /// lift, or a health read settles the workouts it did not see.
    ///
    /// Expected behaviour: each call hands its work to the blocking pool, so
    /// the first poll returns pending at once instead of waiting for the lock
    /// on the thread that polled it.
    mod heavy_writes_off_the_caller {
        use super::*;
        use crate::test_globals::{init_global_engine, serial_global_state};
        use std::future::Future;
        use std::pin::Pin;
        use std::sync::mpsc;
        use std::task::{Context, Poll, Waker};
        use std::time::Duration;

        fn pending_at_once<F: Future>(future: &mut Pin<Box<F>>) -> bool {
            matches!(
                future
                    .as_mut()
                    .poll(&mut Context::from_waker(Waker::noop())),
                Poll::Pending
            )
        }

        #[test]
        fn heavy_engine_writes_return_pending_while_the_engine_is_held() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("heavy_writes.db");
            let (held_tx, held_rx) = mpsc::channel();
            let (release_tx, release_rx) = mpsc::channel::<()>();
            let holder = std::thread::spawn(move || {
                with_engine(|_| {
                    held_tx.send(()).unwrap();
                    release_rx.recv().unwrap();
                })
                .unwrap();
            });
            held_rx
                .recv_timeout(Duration::from_secs(10))
                .expect("the holder must take the engine");

            let manager = ActivityManager::new();
            let mut pair = Box::pin(manager.pair_lift("phone-1".into(), "watch-1".into()));
            let mut part = Box::pin(manager.part_lift("watch-1".into()));
            let mut settle = Box::pin(manager.settle_unseen_health_sessions(
                crate::persistence::SourceKind::HealthConnect,
                vec![],
                0.0,
                1.0,
            ));
            let mut edit = Box::pin(manager.set_activity_edit(
                "act-1".into(),
                crate::persistence::activity_edits::ActivityEdit::default(),
                None,
            ));
            let mut remove = Box::pin(manager.remove_health_session(
                crate::persistence::SourceKind::HealthConnect,
                "record-1".into(),
            ));
            assert!(pending_at_once(&mut pair), "pair_lift waited on the caller");
            assert!(pending_at_once(&mut part), "part_lift waited on the caller");
            assert!(
                pending_at_once(&mut settle),
                "settle_unseen_health_sessions waited on the caller"
            );
            assert!(
                pending_at_once(&mut edit),
                "set_activity_edit waited on the caller"
            );
            assert!(
                pending_at_once(&mut remove),
                "remove_health_session waited on the caller"
            );

            release_tx.send(()).unwrap();
            holder.join().unwrap();
            // Each worker finishes before the library the test holds is let go.
            let _ = crate::runtime::block_on(pair);
            let _ = crate::runtime::block_on(part);
            let _ = crate::runtime::block_on(settle);
            let _ = crate::runtime::block_on(edit);
            let _ = crate::runtime::block_on(remove);
        }
    }

    /// Scenario: an athlete saves a ride while a `.veloqdb` restore or an
    /// account switch closes and reopens the engine, and the save's worker is
    /// scheduled after the reopen.
    ///
    /// Expected behaviour: the save belongs to the library open when it was
    /// made. It is refused, and the new library holds no row for the ride.
    mod provisional_install {
        use super::*;
        use crate::test_globals::{init_global_engine, serial_global_state};
        use std::sync::mpsc;
        use std::time::Duration;

        const ID: &str = "local-recording-r1";

        fn body() -> crate::FfiActivityBody {
            crate::FfiActivityBody {
                activity_id: ID.into(),
                date: 1000.0,
                raw: format!(
                    "{{\"id\":\"{ID}\",\"name\":\"Ride\",\"type\":\"Ride\",\"distance\":50,\"moving_time\":30}}"
                ),
            }
        }

        fn track() -> Vec<f64> {
            vec![46.0, 7.0, 46.001, 7.001]
        }

        /// A FIT the app's own writer produced: 30 positions, on disk where
        /// the save would have left it.
        fn fit() -> Option<String> {
            static FILE: std::sync::OnceLock<tempfile::NamedTempFile> = std::sync::OnceLock::new();
            let file = FILE.get_or_init(|| {
                let file = tempfile::NamedTempFile::new().unwrap();
                std::fs::write(file.path(), crate::fit::recorded_ride_fit()).unwrap();
                file
            });
            Some(file.path().to_string_lossy().into_owned())
        }

        /// Rows for the ride in the open library: track, body, metrics.
        fn rows() -> (i64, i64, i64) {
            with_engine(|engine| {
                let count = |table: &str| -> i64 {
                    engine
                        .db
                        .query_row(
                            &format!("SELECT COUNT(*) FROM {table} WHERE activity_id = ?1"),
                            [ID],
                            |r| r.get(0),
                        )
                        .unwrap()
                };
                (
                    count("gps_tracks"),
                    count("activity_bodies"),
                    count("activity_metrics"),
                )
            })
            .expect("an open engine")
        }

        #[test]
        fn a_save_from_the_library_before_a_reopen_writes_nothing() {
            let _serial = serial_global_state();
            let _first = init_global_engine("provisional_first.db");
            let started_against = crate::persistence::engine_install();

            let _second = init_global_engine("provisional_second.db");
            assert_ne!(crate::persistence::engine_install(), started_against);

            let saved = save_provisional_for(started_against, ID, track(), &body(), None, None);

            assert!(saved.is_err(), "a save for the old library is refused");
            assert_eq!(rows(), (0, 0, 0), "the new library holds nothing for it");
            assert!(
                with_engine(|engine| !engine.has_activity(ID)
                    && engine.get_activity_body(ID).is_none()
                    && !engine.activity_metrics.contains_key(ID))
                .unwrap(),
                "nor does the memory tier"
            );
        }

        #[test]
        fn a_queued_save_from_before_a_reopen_writes_nothing() {
            let _serial = serial_global_state();
            let _first = init_global_engine("provisional_queued_first.db");
            let (started_tx, started_rx) = mpsc::channel();
            let (release_tx, release_rx) = mpsc::channel();
            *PROVISIONAL_WORKER_GATE.lock().unwrap() = Some((started_tx, release_rx));

            let manager = ActivityManager::new();
            let save = crate::runtime::ASYNC_RUNTIME
                .spawn(async move { manager.save_provisional(ID.into(), fit(), body()).await });
            started_rx
                .recv_timeout(Duration::from_secs(10))
                .expect("the save worker must reach its gate");

            let _second = init_global_engine("provisional_queued_second.db");
            release_tx.send(()).unwrap();
            let saved = crate::runtime::block_on(save).expect("the worker must finish");

            assert!(
                matches!(saved, Err(VeloqError::Database { .. })),
                "a save queued for the old library is refused: {saved:?}"
            );
            assert_eq!(rows(), (0, 0, 0), "the new library holds nothing for it");
            assert!(
                with_engine(|engine| !engine.has_activity(ID)
                    && engine.get_activity_body(ID).is_none()
                    && !engine.activity_metrics.contains_key(ID))
                .unwrap(),
                "nor does the memory tier"
            );

            let manager = ActivityManager::new();
            crate::runtime::block_on(manager.save_provisional(ID.into(), fit(), body()))
                .expect("a new save belongs to the reopened library");
            assert_eq!(rows(), (1, 1, 1));
        }

        #[test]
        fn a_save_into_the_library_it_started_against_still_lands() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_current.db");

            save_provisional_for(
                crate::persistence::engine_install(),
                ID,
                track(),
                &body(),
                None,
                None,
            )
            .expect("the save");

            assert_eq!(rows(), (1, 1, 1));
        }

        /// Scenario: the ride's provisional row is written from the FIT the
        /// save left on disk, so the track never crosses the bridge and the
        /// launch replay has the same source the save had.
        #[test]
        fn a_save_from_a_fit_stores_the_track_the_file_holds() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_fit.db");

            crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                fit(),
                body(),
            ))
            .expect("the save");

            assert_eq!(rows(), (1, 1, 1));
            let points = with_engine(|engine| engine.get_gps_track(ID))
                .unwrap()
                .expect("a stored track");
            assert_eq!(points.len(), 30);
            assert!((points[0].latitude - 46.948).abs() < 1e-6);
        }

        /// Scenario: the athlete records a ride on the phone with a chest
        /// strap and has no intervals.icu copy to give it a series later.
        ///
        /// Expected behaviour: the row holds the recording's own heart rate
        /// and power, one value per stored point, and a clock for the track.
        #[test]
        fn a_save_from_a_fit_keeps_the_series_and_the_clock_the_file_holds() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_fit_series.db");
            let file = tempfile::NamedTempFile::new().unwrap();
            std::fs::write(file.path(), crate::fit::synthetic::outdoor_ride().to_fit()).unwrap();

            crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                Some(file.path().to_string_lossy().into_owned()),
                body(),
            ))
            .expect("the save");

            let (streams, clock_points) = with_engine(|engine| {
                (
                    engine.load_activity_streams(ID).unwrap(),
                    engine
                        .db
                        .query_row(
                            "SELECT point_count FROM time_streams WHERE activity_id = ?1",
                            [ID],
                            |r| r.get::<_, i64>(0),
                        )
                        .ok(),
                )
            })
            .unwrap();
            let heart_rate = streams
                .iter()
                .find(|s| s.kind == "heartrate")
                .expect("a heart rate stream");
            assert_eq!(heart_rate.data.len(), 30);
            assert_eq!(heart_rate.data[3], Some(123.0));
            assert!(streams.iter().any(|s| s.kind == "watts"));
            assert_eq!(clock_points, Some(30), "a clock for the track");
        }

        /// A trainer session has no positions, and its file still holds the
        /// heart rate and power. The row keeps them by sample index, stamped
        /// to the phone.
        #[test]
        fn a_save_from_an_indoor_fit_keeps_the_series_the_file_holds() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_indoor_fit_series.db");
            let file = tempfile::NamedTempFile::new().unwrap();
            std::fs::write(file.path(), crate::fit::synthetic::indoor_ride().to_fit()).unwrap();

            crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                Some(file.path().to_string_lossy().into_owned()),
                body(),
            ))
            .expect("the save");

            let (streams, origin) = with_engine(|engine| {
                (
                    engine.load_activity_streams(ID).unwrap(),
                    crate::persistence::ride_parts::origin_of(
                        &engine.db,
                        ID,
                        crate::persistence::ride_parts::Part::Series,
                    )
                    .unwrap(),
                )
            })
            .unwrap();
            let heart_rate = streams
                .iter()
                .find(|s| s.kind == "heartrate")
                .expect("a heart rate stream");
            assert_eq!(heart_rate.data.len(), 30);
            assert_eq!(heart_rate.data[3], Some(123.0));
            assert!(streams.iter().any(|s| s.kind == "watts"));
            assert_eq!(origin, Some(crate::persistence::Origin::PHONE));
        }

        /// A manual entry has no file, so the body it was handed is the row.
        #[test]
        fn a_save_with_no_fit_keeps_the_body_s_own_times() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_manual_totals.db");

            crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                None,
                body(),
            ))
            .expect("the save");

            let raw = with_engine(|engine| engine.get_activity_body(ID))
                .unwrap()
                .expect("a body");
            assert_eq!(raw, body().raw);
        }

        /// A file that is gone or unreadable is a failed save, retried at the
        /// next launch, never a ride stored with no track.
        #[test]
        fn a_save_from_a_missing_fit_writes_nothing() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_missing_fit.db");

            let saved = crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                Some("/nowhere/ride.fit".into()),
                body(),
            ));

            assert!(
                matches!(saved, Err(VeloqError::Database { .. })),
                "{saved:?}"
            );
            assert_eq!(rows(), (0, 0, 0));
        }
    }

    /// Scenario: the watch's strength original reaches the library, then the
    /// athlete finishes the live workout on the phone and the save runs.
    ///
    /// Expected behaviour: the phone joins the watch's row. The session and
    /// its sets sit on that row, and the phone's own key holds nothing. A
    /// session that started ten minutes later is another workout.
    pub(crate) mod strength_join {
        use super::*;
        use crate::fit::strength::{SetKind, StrengthSession as WatchSession, WrittenSet};
        use crate::persistence::PersistentEngine;
        use crate::persistence::strength_live::{LiveEdit, PlanStep, StartFrom};
        use crate::strength::recording::{FinishRecording, StrengthFinish};

        pub(crate) const START: i64 = 1_800_000_000;

        /// A watch's strength file started at `start`: three sets of thirty
        /// seconds, `spacing` seconds apart.
        pub(crate) fn watch_fit_at(start: i64, spacing: u32) -> Vec<u8> {
            let sets = (0..3)
                .map(|i| WrittenSet {
                    kind: SetKind::Active,
                    category: Some(28),
                    name: Some(1),
                    repetitions: Some(10),
                    weight_kg: Some(16.0),
                    start_offset_secs: spacing * i,
                    duration_secs: 30.0,
                    side: None,
                })
                .collect();
            WatchSession {
                start_unix: start,
                sets,
                heart_rate: Vec::new(),
                weight_unit: crate::strength::weight::WeightUnit::Kilogram,
            }
            .to_fit()
        }

        fn store_watch_copy(engine: &mut PersistentEngine) -> String {
            store_watch_at(engine, 9001, START, 60)
        }

        /// Store the Garmin original `id` of a watch lift started at `start`,
        /// its sets `spacing` seconds apart, and answer the key it took or
        /// the row it joined.
        pub(crate) fn store_watch_at(
            engine: &mut PersistentEngine,
            id: i64,
            start: i64,
            spacing: u32,
        ) -> String {
            store_watch_as(engine, id, start, spacing, "strength_training")
        }

        /// [`store_watch_at`] for a watch that filed the session under the
        /// activity type `type_key`.
        fn store_watch_as(
            engine: &mut PersistentEngine,
            id: i64,
            start: i64,
            spacing: u32,
            type_key: &str,
        ) -> String {
            let gmt = chrono::DateTime::from_timestamp(start, 0)
                .unwrap()
                .format("%Y-%m-%d %H:%M:%S")
                .to_string();
            let listed: crate::net::garmin::wire::ListedActivity =
                serde_json::from_value(serde_json::json!({
                    "activityId": id,
                    "activityName": "Strength",
                    "startTimeLocal": gmt,
                    "startTimeGMT": gmt,
                    "activityType": {"typeKey": type_key},
                }))
                .unwrap();
            crate::net::garmin::ingest::ingest_into(engine, &listed, &watch_fit_at(start, spacing))
                .unwrap();
            crate::persistence::origin::garmin_source_key(id)
        }

        /// Finish a live workout of four done sets started at `start`, as the
        /// recording `r1`, and answer the FIT it wrote.
        pub(crate) fn finish_on_phone(
            engine: &PersistentEngine,
            dir: &std::path::Path,
            start: i64,
        ) -> Vec<u8> {
            finish_as(engine, dir, start, "r1")
        }

        /// [`finish_on_phone`] as the recording `recording_id`.
        pub(crate) fn finish_as(
            engine: &PersistentEngine,
            dir: &std::path::Path,
            start: i64,
            recording_id: &str,
        ) -> Vec<u8> {
            engine
                .start_live_strength_session(
                    &StartFrom::Plan {
                        lines: vec![PlanStep::with_text("Goblet squat 16kg 4x10")],
                        paired_event_id: None,
                        line_id: None,
                    },
                    start,
                )
                .unwrap();
            for set in 0..4 {
                let edit = LiveEdit::CompleteSet {
                    exercise: 0,
                    set,
                    done: None,
                };
                engine
                    .edit_live_strength_session(&edit, start + 60 * (i64::from(set) + 1))
                    .unwrap();
            }
            let finished = engine
                .finish_strength_recording(&FinishRecording {
                    recording_id,
                    name: "Strength",
                    athlete_id: None,
                    now: start + 600,
                    rpe: None,
                    keep_on_device: false,
                    files_root: dir,
                    save_as_workout: false,
                })
                .unwrap();
            assert!(matches!(finished, StrengthFinish::Finished(_)));
            std::fs::read(dir.join(format!("recordings/{recording_id}.fit"))).unwrap()
        }

        pub(crate) fn sets_under(engine: &PersistentEngine, key: &str) -> i64 {
            engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM exercise_sets WHERE activity_id = ?1",
                    [key],
                    |r| r.get(0),
                )
                .unwrap()
        }

        pub(crate) fn join(engine: &mut PersistentEngine, fit: &[u8]) -> Option<String> {
            let key = "local-recording-r1";
            let prepared = crate::net::garmin::ingest::prepare_file(key, fit);
            join_on_engine(
                engine,
                key,
                "r1",
                fit,
                &prepared,
                &crate::persistence::activity::edits::ActivityEdit::default(),
            )
            .unwrap()
        }

        pub(crate) fn join_typed(
            engine: &mut PersistentEngine,
            fit: &[u8],
            typed: &crate::persistence::activity::edits::ActivityEdit,
        ) -> Option<String> {
            let key = "local-recording-r1";
            let prepared = crate::net::garmin::ingest::prepare_file(key, fit);
            join_on_engine(engine, key, "r1", fit, &prepared, typed).unwrap()
        }

        fn owe_upload(engine: &PersistentEngine, key: &str, state: &str) {
            use crate::persistence::ride_uploads::{self, INTERVALS, RideUpload, UploadKey};
            let upload = RideUpload::new(&UploadKey::new(key, INTERVALS, ""), state);
            ride_uploads::open(&engine.db, &upload).unwrap();
        }

        fn uploads_of(engine: &PersistentEngine, key: &str) -> Vec<(String, Option<String>)> {
            crate::persistence::ride_uploads::of_ride(&engine.db, key)
                .unwrap()
                .into_iter()
                .map(|u| (u.state, u.upstream_ref))
                .collect()
        }

        /// Scenario: the phone's lift owes an upload and joins a watch row
        /// that intervals.icu does not hold.
        ///
        /// Expected behaviour: the upload is owed under the joined row's key
        /// and none stays under the recording's own key.
        #[test]
        fn a_joined_lift_owes_its_upload_under_the_joined_row() {
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let watch_row = store_watch_copy(&mut engine);
            let fit = finish_on_phone(&engine, dir.path(), START + 20);
            owe_upload(&engine, "local-recording-r1", "pending");

            join(&mut engine, &fit);

            assert!(uploads_of(&engine, "local-recording-r1").is_empty());
            assert_eq!(
                uploads_of(&engine, &watch_row),
                vec![("pending".to_string(), None)]
            );
        }

        /// Scenario: the same join, the joined row already held by
        /// intervals.icu as i200.
        ///
        /// Expected behaviour: the upload is closed as uploaded under that
        /// reference, so nothing is sent and no second activity is made.
        #[test]
        fn a_lift_joining_a_row_intervals_holds_is_not_uploaded() {
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let watch_row = store_watch_copy(&mut engine);
            crate::persistence::ride_sources::record(
                &engine.db,
                &watch_row,
                crate::persistence::SourceKind::Intervals,
                "i77",
                "i200",
                1,
            )
            .unwrap();
            let fit = finish_on_phone(&engine, dir.path(), START + 20);
            owe_upload(&engine, "local-recording-r1", "pending");

            join(&mut engine, &fit);

            assert!(uploads_of(&engine, "local-recording-r1").is_empty());
            assert_eq!(
                uploads_of(&engine, &watch_row),
                vec![("uploaded".to_string(), Some("i200".to_string()))]
            );
            assert_eq!(sets_under(&engine, &watch_row), 4);
        }

        /// Scenario: the athlete typed a name, notes and an effort at save,
        /// and the recording joins a watch row stored before the save.
        ///
        /// Expected behaviour: the joined row reads all three as the
        /// athlete's edit, in its body, its metrics and its edit row.
        #[test]
        fn what_was_typed_at_save_is_the_edit_of_the_row_joined() {
            use crate::persistence::activity::edits::{self, ActivityEdit};
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let watch_row = store_watch_copy(&mut engine);
            let fit = finish_on_phone(&engine, dir.path(), START + 20);
            let typed = ActivityEdit {
                name: Some("Hill repeats with Sam".into()),
                description: Some("Legs felt heavy".into()),
                rpe: Some(8),
                ..ActivityEdit::default()
            };

            join_typed(&mut engine, &fit, &typed);

            let held = edits::of(&engine.db, &watch_row).unwrap().edited;
            assert_eq!(held.name.as_deref(), Some("Hill repeats with Sam"));
            assert_eq!(held.description.as_deref(), Some("Legs felt heavy"));
            assert_eq!(held.rpe, Some(8));
            assert_eq!(
                crate::persistence::activities::pooled::metrics_of(&engine.db, &watch_row)
                    .unwrap()
                    .name,
                "Hill repeats with Sam"
            );
        }

        /// The edit `typed_edit` reads from a recording's body carrying `fields`.
        fn typed_from_body(
            fields: serde_json::Value,
        ) -> crate::persistence::activity::edits::ActivityEdit {
            super::super::typed_edit(&crate::FfiActivityBody {
                activity_id: "local-recording-r1".into(),
                date: 0.0,
                raw: fields.to_string(),
            })
        }

        /// Scenario: the recording is saved with the name the app suggested,
        /// which the athlete never changed, and joins a watch row that
        /// already has its own title.
        ///
        /// Expected behaviour: the row keeps its title and holds no name
        /// edit, while the notes and effort the athlete did set still land.
        #[test]
        fn a_suggested_name_does_not_rename_the_row_joined() {
            use crate::persistence::activity::edits;
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let watch_row = store_watch_copy(&mut engine);
            let before = crate::persistence::activities::pooled::metrics_of(&engine.db, &watch_row)
                .unwrap()
                .name;
            let fit = finish_on_phone(&engine, dir.path(), START + 20);
            let typed = typed_from_body(serde_json::json!({
                "name": "Morning Run",
                "name_typed": false,
                "description": "Legs felt heavy",
                "icu_rpe": 6,
            }));

            join_typed(&mut engine, &fit, &typed);

            let held = edits::of(&engine.db, &watch_row).unwrap().edited;
            assert_eq!(held.name, None);
            assert_eq!(held.description.as_deref(), Some("Legs felt heavy"));
            assert_eq!(held.rpe, Some(6));
            assert_eq!(
                crate::persistence::activities::pooled::metrics_of(&engine.db, &watch_row)
                    .unwrap()
                    .name,
                before
            );
        }

        /// Scenario: a body that names nothing about its name, and one that
        /// marks it typed.
        ///
        /// Expected behaviour: only the marked one gives its name to the row.
        #[test]
        fn only_a_typed_name_is_read_as_the_athletes_edit() {
            let unmarked = typed_from_body(serde_json::json!({ "name": "Morning Run" }));
            let untyped =
                typed_from_body(serde_json::json!({ "name": "Morning Run", "name_typed": false }));
            let typed = typed_from_body(
                serde_json::json!({ "name": "Club intervals", "name_typed": true }),
            );

            assert_eq!(unmarked.name, None);
            assert_eq!(untyped.name, None);
            assert_eq!(typed.name.as_deref(), Some("Club intervals"));
        }

        /// Scenario: the athlete had already named the watch row and rated
        /// it, then saved the recording with another name and effort and notes.
        ///
        /// Expected behaviour: the name and effort the athlete set on the row
        /// stay, and the notes they had not are filled.
        #[test]
        fn what_was_typed_at_save_fills_only_fields_not_already_edited() {
            use crate::persistence::activity::edits::{self, ActivityEdit};
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let watch_row = store_watch_copy(&mut engine);
            engine
                .set_activity_edit(
                    &watch_row,
                    &ActivityEdit {
                        name: Some("Kept".into()),
                        rpe: Some(3),
                        ..ActivityEdit::default()
                    },
                )
                .unwrap();
            let fit = finish_on_phone(&engine, dir.path(), START + 20);
            let typed = ActivityEdit {
                name: Some("Typed".into()),
                description: Some("Notes".into()),
                rpe: Some(9),
                ..ActivityEdit::default()
            };

            join_typed(&mut engine, &fit, &typed);

            let held = edits::of(&engine.db, &watch_row).unwrap().edited;
            assert_eq!(held.name.as_deref(), Some("Kept"));
            assert_eq!(held.rpe, Some(3));
            assert_eq!(held.description.as_deref(), Some("Notes"));
        }

        /// Scenario: the athlete typed a name, notes and an effort at save, the
        /// lift joined the watch's row, and they later part the pair.
        ///
        /// Expected behaviour: the watch's row holds none of the three, and
        /// the phone's activity holds them as its own edit.
        #[test]
        fn parting_a_lift_joined_at_save_hands_back_what_was_typed() {
            use crate::persistence::activity::edits::{self, ActivityEdit};
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let watch_row = store_watch_at(&mut engine, 9001, START, 600);
            let fit = finish_on_phone(&engine, dir.path(), START + 180);
            let typed = ActivityEdit {
                name: Some("Hill repeats with Sam".into()),
                description: Some("Legs felt heavy".into()),
                rpe: Some(8),
                ..ActivityEdit::default()
            };
            assert_eq!(
                join_typed(&mut engine, &fit, &typed).as_deref(),
                Some(watch_row.as_str())
            );

            let phone = engine.part_lift(&watch_row).unwrap();

            assert_eq!(
                edits::of(&engine.db, &watch_row).unwrap().edited,
                ActivityEdit::default()
            );
            assert_eq!(edits::of(&engine.db, &phone).unwrap().edited, typed);
        }

        /// Scenario: the watch's row already carried the athlete's own name
        /// and effort, the typed values filled only the notes, and the pair
        /// is parted.
        ///
        /// Expected behaviour: the name and effort stay on the watch's row;
        /// only the notes go back.
        #[test]
        fn parting_a_lift_joined_at_save_keeps_what_was_edited_before() {
            use crate::persistence::activity::edits::{self, ActivityEdit};
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let watch_row = store_watch_at(&mut engine, 9001, START, 600);
            engine
                .set_activity_edit(
                    &watch_row,
                    &ActivityEdit {
                        name: Some("Kept".into()),
                        rpe: Some(3),
                        ..ActivityEdit::default()
                    },
                )
                .unwrap();
            let fit = finish_on_phone(&engine, dir.path(), START + 180);
            let typed = ActivityEdit {
                name: Some("Typed".into()),
                description: Some("Notes".into()),
                rpe: Some(9),
                ..ActivityEdit::default()
            };
            join_typed(&mut engine, &fit, &typed);

            let phone = engine.part_lift(&watch_row).unwrap();

            let watch = edits::of(&engine.db, &watch_row).unwrap().edited;
            assert_eq!(watch.name.as_deref(), Some("Kept"));
            assert_eq!(watch.rpe, Some(3));
            assert_eq!(watch.description, None);
            let phone = edits::of(&engine.db, &phone).unwrap().edited;
            assert_eq!(phone.description.as_deref(), Some("Notes"));
            assert_eq!(phone.name, None);
        }

        #[test]
        fn a_phone_finish_after_the_watch_copy_joins_its_row() {
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let watch_row = store_watch_copy(&mut engine);
            let fit = finish_on_phone(&engine, dir.path(), START + 20);

            let joined = join(&mut engine, &fit);

            assert_eq!(joined.as_deref(), Some(watch_row.as_str()));
            let session = engine
                .finished_strength_session_for(&watch_row)
                .unwrap()
                .expect("the session is held by the watch's row");
            assert_eq!(session.activity_key.as_deref(), Some(watch_row.as_str()));
            assert_eq!(sets_under(&engine, &watch_row), 4);
            assert_eq!(sets_under(&engine, "local-recording-r1"), 0);
        }

        /// The watch's file names the live session and is stored as its own
        /// ride before the phone finishes the lift. Returns the session's id,
        /// the watch's row and the phone's FIT.
        fn lift_with_stored_watch_file(
            engine: &mut PersistentEngine,
            dir: &std::path::Path,
        ) -> (String, String, Vec<u8>) {
            let (session_id, watch_row) = live_lift_with_stored_watch_file(engine);
            let finished = engine
                .finish_strength_recording(&FinishRecording {
                    recording_id: "r1",
                    name: "Strength",
                    athlete_id: None,
                    // After the watch's last set: a file set begun after the finish fills nothing.
                    now: START + 900,
                    rpe: None,
                    keep_on_device: false,
                    files_root: dir,
                    save_as_workout: false,
                })
                .unwrap();
            assert!(matches!(finished, StrengthFinish::Finished(_)));
            let phone_fit = std::fs::read(dir.join("recordings/r1.fit")).unwrap();
            (session_id, watch_row, phone_fit)
        }

        /// The live lift with one set ticked on the phone, and the watch's file naming it stored
        /// as its own ride. Returns the session's id and the watch's row.
        fn live_lift_with_stored_watch_file(engine: &mut PersistentEngine) -> (String, String) {
            engine
                .start_live_strength_session(
                    &StartFrom::Plan {
                        lines: vec![PlanStep::with_text("Goblet squat 16kg 3x10")],
                        paired_event_id: None,
                        line_id: None,
                    },
                    START,
                )
                .unwrap();
            engine
                .edit_live_strength_session(&LiveEdit::Begin, START)
                .unwrap();
            let heard_at = START + 641;
            engine
                .edit_live_strength_session(
                    &LiveEdit::CompleteSet {
                        exercise: 0,
                        set: 0,
                        done: None,
                    },
                    heard_at,
                )
                .unwrap();
            let session_id = engine.live_strength_session().unwrap().unwrap().id;
            let sets = (0..3)
                .map(|i| WrittenSet {
                    kind: SetKind::Active,
                    category: Some(28),
                    name: Some(1),
                    repetitions: Some(12),
                    weight_kg: Some(20.0),
                    start_offset_secs: 100 * i,
                    duration_secs: 40.0,
                    side: None,
                })
                .collect();
            let fit = WatchSession {
                start_unix: START + 600,
                sets,
                heart_rate: Vec::new(),
                weight_unit: crate::strength::weight::WeightUnit::Kilogram,
            }
            .to_fit_naming(&session_id);
            let gmt = chrono::DateTime::from_timestamp(START + 600, 0)
                .unwrap()
                .format("%Y-%m-%d %H:%M:%S")
                .to_string();
            let listed: crate::net::garmin::wire::ListedActivity =
                serde_json::from_value(serde_json::json!({
                    "activityId": 9002,
                    "activityName": "Strength",
                    "startTimeLocal": gmt,
                    "startTimeGMT": gmt,
                    "activityType": {"typeKey": "strength_training"},
                }))
                .unwrap();
            crate::net::garmin::ingest::ingest_into(engine, &listed, &fit).unwrap();
            let watch_row = crate::persistence::origin::garmin_source_key(9002);
            assert!(engine.has_stored_activity(&watch_row));
            (session_id, watch_row)
        }

        /// Scenario: the athlete stops a lift on the phone and leaves its review, and the watch's
        /// own file of the lift is stored a minute later with the sets the phone missed.
        ///
        /// Expected behaviour: the engine's next look saves the lift at once, without the 3 h
        /// wait, joined to the watch's row with the missed sets filled from its file.
        #[test]
        fn a_lift_whose_watch_copy_is_stored_saves_itself_joined_to_it() {
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let (session_id, watch_row) = live_lift_with_stored_watch_file(&mut engine);
            engine
                .edit_live_strength_session(&LiveEdit::Stop { at_last_set: false }, START + 900)
                .unwrap();
            let context = crate::strength::recording::SettleContext {
                files_root: dir.path().to_path_buf(),
                library_account: None,
                signed_in: None,
                can_upload: true,
                default_name: "Strength".to_string(),
            };

            let settled = engine.settle_due_lift(START + 960, &context).unwrap();
            engine.place_settled_lifts();

            assert!(settled.is_some());
            assert!(engine.live_strength_session().unwrap().is_none());
            let session = engine.get_strength_session(&session_id).unwrap().unwrap();
            assert_eq!(session.activity_key.as_deref(), Some(watch_row.as_str()));
            assert_eq!(
                session.exercises[0].sets.iter().filter(|s| s.done).count(),
                3
            );
        }

        /// Scenario: the watch's file names the live session and is stored as
        /// its own ride before the phone finishes and saves the lift. The
        /// watch's activity began ten minutes after the phone's lift.
        ///
        /// Expected behaviour: the save joins the stored file by the session it
        /// names, one row holds the session, the sets the phone missed are
        /// filled from the file, the recording names the joined row and the
        /// phone is a source of it, paired, with the watch's sets set aside.
        #[test]
        fn a_watch_file_stored_before_the_save_joins_by_its_session() {
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let (session_id, watch_row, phone_fit) =
                lift_with_stored_watch_file(&mut engine, dir.path());

            let joined = join(&mut engine, &phone_fit);

            assert_eq!(joined.as_deref(), Some(watch_row.as_str()));
            let session = engine.get_strength_session(&session_id).unwrap().unwrap();
            assert_eq!(session.activity_key.as_deref(), Some(watch_row.as_str()));
            let done: Vec<(bool, bool)> = session.exercises[0]
                .sets
                .iter()
                .map(|set| (set.done, set.from_watch_file))
                .collect();
            assert_eq!(done, vec![(true, false), (true, true), (true, true)]);
            assert_eq!(sets_under(&engine, "local-recording-r1"), 0);

            let recording = engine.get_recording("r1").unwrap().unwrap();
            assert_eq!(
                recording.engine_activity_id.as_deref(),
                Some(watch_row.as_str())
            );
            let phone_sources: i64 = engine
                .db
                .query_row(
                    "SELECT COUNT(*) FROM ride_sources
                     WHERE activity_id = ?1 AND kind = 'phone' AND upstream_ref = 'r1'",
                    [&watch_row],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(phone_sources, 1);
            assert!(
                crate::persistence::lift_pairing::lift_pairing_of(&engine.db, &watch_row)
                    .unwrap()
                    .expect("the joined lift has a page")
                    .paired
            );
            let aside: Option<Vec<u8>> = engine
                .db
                .query_row(
                    "SELECT partner_sets FROM lift_pairs WHERE recording_id = 'r1'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert!(aside.is_some(), "the watch's sets are set aside");
        }

        /// Scenario: the same join, the watch's row already held by
        /// intervals.icu as i200, the phone's lift owing an upload.
        ///
        /// Expected behaviour: the recording reads uploaded and nothing stays
        /// owed under its own key, so nothing is sent again.
        #[test]
        fn a_lift_joining_a_watch_file_intervals_holds_is_not_uploaded() {
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let (_, watch_row, phone_fit) = lift_with_stored_watch_file(&mut engine, dir.path());
            crate::persistence::ride_sources::record(
                &engine.db,
                &watch_row,
                crate::persistence::SourceKind::Intervals,
                "i77",
                "i200",
                1,
            )
            .unwrap();
            owe_upload(&engine, "local-recording-r1", "pending");

            join(&mut engine, &phone_fit);

            assert!(uploads_of(&engine, "local-recording-r1").is_empty());
            assert_eq!(
                uploads_of(&engine, &watch_row),
                vec![("uploaded".to_string(), Some("i200".to_string()))]
            );
            let recording = engine.get_recording("r1").unwrap().unwrap();
            assert_eq!(recording.upload_status, "uploaded");
        }

        #[test]
        fn a_session_ten_minutes_later_keeps_its_own_row() {
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let watch_row = store_watch_copy(&mut engine);
            let fit = finish_on_phone(&engine, dir.path(), START + 600);

            assert_eq!(join(&mut engine, &fit), None);
            assert_eq!(sets_under(&engine, &watch_row), 3);
            assert_eq!(sets_under(&engine, "local-recording-r1"), 4);
        }

        #[test]
        fn a_phone_lift_started_three_minutes_into_the_watch_lift_joins_its_row() {
            let dir = tempfile::tempdir().unwrap();
            let mut engine =
                PersistentEngine::new(dir.path().join("library.db").to_str().unwrap()).unwrap();
            let watch_row = store_watch_at(&mut engine, 9001, START, 600);
            let fit = finish_on_phone(&engine, dir.path(), START + 180);

            assert_eq!(join(&mut engine, &fit).as_deref(), Some(watch_row.as_str()));
            assert_eq!(sets_under(&engine, &watch_row), 4);
            assert_eq!(sets_under(&engine, "local-recording-r1"), 0);

            assert_eq!(
                engine.part_lift(&watch_row).unwrap(),
                "local-recording-r1",
                "the pair the door made parts by hand"
            );
            assert_eq!(sets_under(&engine, "local-recording-r1"), 4);
            assert_eq!(
                sets_under(&engine, &watch_row),
                3,
                "the watch keeps no file, and its sets come back from those set aside"
            );
        }
    }
}

#[cfg(test)]
#[path = "tests/activity_reads.rs"]
mod activity_reads_tests;
