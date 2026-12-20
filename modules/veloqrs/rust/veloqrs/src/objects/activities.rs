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
    let streams = body.and_then(|body| {
        crate::net::chart_streams::chart_streams_in_shape(
            &body,
            sport.as_deref().unwrap_or_default(),
            packed,
        )
    });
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
            let (coords, body, laps) = match fit_path {
                Some(path) => {
                    let data = fit_bytes(&path)?;
                    if let Some(row) = join_stored_ride(install, &activity_id, &data)? {
                        return Ok(row);
                    }
                    let recording = fit_recording(&data)?;
                    let body = with_session_totals(body, &recording)?;
                    let coords = recording
                        .track
                        .iter()
                        .flat_map(|p| [p.latitude, p.longitude])
                        .collect();
                    (coords, body, file_laps(&data))
                }
                None => (Vec::new(), body, None),
            };
            save_provisional_for(install, &activity_id, coords, &body, laps)?;
            Ok(activity_id)
        })
        .await
    }

    /// The recording identity survives retries before its library update lands.
    fn provisional_id(&self, recording_id: String) -> String {
        crate::persistence::recordings::provisional_activity_id(&recording_id)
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

    /// The feed's read: one typed card per stored activity in a window,
    /// newest first, narrowed by a search and a sport chip and then paged. A
    /// search or a chip reaches every stored activity, not only the windows
    /// the feed has paged in.
    fn get_feed_cards(
        &self,
        query: crate::FfiActivityBodiesQuery,
    ) -> Result<crate::FfiFeedCardsPage, VeloqError> {
        with_reader_try(|conn| crate::persistence::activities::pooled::feed_card_page(conn, &query))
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
            crate::persistence::activities::pooled::activities_missing_time_streams(
                conn,
                &activity_ids,
            )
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
            let referencing = e.sections_referencing_activity(&activity_id);
            if !referencing.is_empty() {
                return Err(VeloqError::ReferenceActivity {
                    msg: referencing.join(","),
                });
            }
            Ok(e.remove_activity(&activity_id)?)
        })
    }

    /// Set the athlete's name, sport, description and effort on one activity,
    /// each `None` for the source's value; all `None` clears the edit. A later
    /// sync keeps it, and nothing is sent to the source.
    fn set_activity_edit(
        &self,
        activity_id: String,
        edit: crate::persistence::activity_edits::ActivityEdit,
    ) -> Result<(), VeloqError> {
        with_engine_try(|e| e.set_activity_edit(&activity_id, &edit))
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
        use crate::persistence::health_session::{HealthSession, Stored};
        let session: HealthSession =
            serde_json::from_str(&session_json).map_err(|e| VeloqError::ParseError {
                msg: format!("the session did not parse: {e}"),
            })?;
        // The announcement runs on its own thread, which nothing waits for.
        let (stored, _announcing) = store_read_session(source, &session)?;
        Ok(match stored {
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
        })
    }

    /// Take a session the platform deleted out of the library. The ride the
    /// session made goes unless another source also holds it. `true` when a
    /// ride was removed.
    fn remove_health_session(
        &self,
        source: crate::persistence::SourceKind,
        record_id: String,
    ) -> Result<bool, VeloqError> {
        use crate::persistence::health_session::{Removed, remove_session};
        let removed = with_engine(|e| remove_session(e, source, &record_id))?
            .map_err(|e| VeloqError::database(e.to_string()))?;
        Ok(removed == Removed::Row)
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
/// ride from an earlier save, or a finished strength session holds the key,
/// whose sets are stored under it before the save.
fn join_stored_ride(
    install: u64,
    activity_id: &str,
    fit: &[u8],
) -> Result<Option<String>, VeloqError> {
    use crate::net::garmin::ingest::{link_to_row, place_file, prepare_file};
    use crate::persistence::SourceKind;
    use crate::persistence::ride_door::Placed;

    let Some(recording_id) = crate::persistence::recordings::recording_id_of(activity_id) else {
        return Ok(None);
    };
    let prepared = prepare_file(activity_id, fit);
    let joined = crate::persistence::with_persistent_engine_for(install, |engine| {
        if engine.has_stored_activity(activity_id)
            || crate::persistence::strength_sessions::claims(&engine.db, activity_id)?
        {
            return Ok(None);
        }
        let row = match place_file(engine, &prepared, SourceKind::Phone, recording_id, &[]) {
            Placed::Held(row) | Placed::Declared(row) | Placed::Same(row) if row != activity_id => {
                row
            }
            _ => return Ok(None),
        };
        let known_as = (SourceKind::Phone, recording_id);
        link_to_row(engine, &row, SourceKind::Phone, fit, &prepared, known_as)
            .map_err(|e| VeloqError::database(e.to_string()))?;
        Ok(Some(row))
    });
    match joined {
        Some(joined) => joined,
        None if crate::persistence::engine_install() != install => Err(VeloqError::database(
            "the library changed before the recording was saved",
        )),
        None => Err(VeloqError::NotInitialized),
    }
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

/// The provisional save, written into the library that was open at `install`.
/// With `laps`, the file's interval body is stored in the same engine call as
/// the row, so a busy retry repeats both.
fn save_provisional_for(
    install: u64,
    activity_id: &str,
    coords: Vec<f64>,
    body: &crate::FfiActivityBody,
    laps: Option<(String, u32)>,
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
            let saved = engine
                .try_save_provisional_activity(activity_id, &points, body)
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

#[cfg(test)]
mod tests {
    use super::*;

    /// Scenario: a ride is saved and never uploads, so its provisional row is
    /// the only record of it, and the app's own body carries figures it
    /// summed from its streams.
    ///
    /// Expected behaviour: moving time, distance, ascent and average heart
    /// rate are the FIT session's, not the body's.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_provisional_row_takes_its_session_figures_from_the_fit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ride.fit");
        std::fs::write(&path, crate::fit::synthetic::outdoor_ride().to_fit()).unwrap();
        let recording = fit_recording(&fit_bytes(path.to_str().unwrap()).unwrap()).unwrap();
        let body = crate::FfiActivityBody {
            activity_id: "local-x".into(),
            date: 1000.0,
            raw: r#"{"id":"local-x","moving_time":999,"distance":1,"total_elevation_gain":500,"average_heartrate":99,"average_speed":1}"#.into(),
        };
        let body = with_session_totals(body, &recording).unwrap();
        let raw: serde_json::Value = serde_json::from_str(&body.raw).unwrap();
        assert_eq!(raw["moving_time"], 28);
        assert_eq!(raw["distance"], 174.0);
        assert_eq!(raw["total_elevation_gain"], 15.0);
        assert_eq!(raw["average_heartrate"], 135.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn add_stores_only_the_points_a_downloaded_track_would_store() {
        let coords = [f64::NAN, 0.0, -37.8, 144.9, -37.81, 144.95, 91.0, 0.0];
        let track = track_of(&coords, &[], 0, 4);
        assert_eq!(
            track,
            vec![
                crate::GpsPoint::new(-37.8, 144.9),
                crate::GpsPoint::new(-37.81, 144.95)
            ]
        );
        assert_eq!(
            track_of(&coords, &[], 1, 2),
            vec![crate::GpsPoint::new(-37.8, 144.9)]
        );
        assert!(track_of(&coords, &[], 0, 1).is_empty());
        assert!(track_of(&[], &[], 0, 0).is_empty());
    }

    // The flat-buffer guards reject malformed input before touching the engine,
    // so these cases short-circuit without an initialised PERSISTENT_ENGINE.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn add_rejects_offsets_length_mismatch() {
        let mgr = ActivityManager::new();
        let result = mgr.add(
            vec!["a".to_string(), "b".to_string()],
            vec![1.0, 2.0],
            vec![0],
            vec!["Ride".to_string()],
            vec![],
        );
        assert!(result.is_err());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn add_rejects_odd_coord_count() {
        let mgr = ActivityManager::new();
        let result = mgr.add(
            vec!["a".to_string()],
            vec![1.0, 2.0, 3.0],
            vec![0],
            vec!["Ride".to_string()],
            vec![],
        );
        assert!(result.is_err());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn add_rejects_elevations_that_do_not_match_the_points() {
        let mgr = ActivityManager::new();
        let result = mgr.add(
            vec!["a".to_string()],
            vec![1.0, 2.0, 1.1, 2.1],
            vec![0],
            vec!["Ride".to_string()],
            vec![10.0],
        );
        assert!(result.is_err());
    }

    /// Scenario: a re-ingest can replace a stored track with a different one,
    /// which moves the preview line every feed card draws. Nothing said which
    /// activities that happened to, so the card's only option was re-reading
    /// its track on every activities event.
    ///
    /// Scenario: a push lands while a sync page commits, and the handler asks
    /// what the activity was worth so the tray entry says something.
    ///
    /// Expected behaviour: the notification read finishes while the writer
    /// still holds the engine lock.
    mod notification_under_a_writer {
        use super::*;
        use crate::test_globals::{
            init_global_engine, read_while_writer_holds, serial_global_state,
        };

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_ladder_does_not_wait_for_a_writer() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("notification_under_a_writer.db");

            let built = read_while_writer_holds(|| {
                ActivityManager::new()
                    .activity_notification("a1".to_string(), "Morning Ride".to_string())
                    .expect("the ladder reads while a writer holds the engine")
            });
            assert!(
                built.is_none(),
                "no templates have been pushed, so there is nothing to post"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_native_notification_path_does_not_wait_either() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("notification_json_under_a_writer.db");

            let outcome = read_while_writer_holds(|| {
                crate::push::activity_notification_outcome(
                    "a1",
                    "Morning Ride",
                    &crate::notifications::preferences::NotificationGate::default(),
                )
                .expect("the native path reads while a writer holds the engine")
            });
            assert_eq!(
                outcome,
                Err(crate::push::PushRunOutcome::NoStringBundle),
                "no templates, so the handler posts nothing"
            );
        }
    }

    /// Expected behaviour: the store announces the ids whose track moved, and
    /// announces nothing for a batch that moved none.
    mod mutations {
        use super::*;
        use crate::observer::recorder::Recorder;
        use crate::observer::{flush, set_observer};
        use crate::test_globals::{init_global_engine, serial_global_state};

        /// Two points, as a flat lat/lng buffer with one activity's offsets.
        fn buffer(second_lat: f64) -> (Vec<f64>, Vec<u32>) {
            (vec![46.2, 7.3, second_lat, 7.31], vec![0])
        }

        fn add(id: &str, second_lat: f64) {
            let (coords, offsets) = buffer(second_lat);
            ActivityManager::new()
                .add(
                    vec![id.to_string()],
                    coords,
                    offsets,
                    vec!["Ride".to_string()],
                    vec![],
                )
                .expect("the add");
        }

        fn gps_events(recorder: &Recorder) -> Vec<String> {
            recorder
                .events()
                .into_iter()
                .filter(|event| event.starts_with("gps_tracks_mutated:"))
                .collect()
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_replaced_track_is_announced_and_a_verbatim_re_ingest_is_not() {
            let _serial = serial_global_state();
            let _suspended = conditioning::suspend_detection();
            let _dir = init_global_engine("activity_mutations.db");
            add("a1", 46.21);

            let recorder = Recorder::new();
            set_observer(Some(recorder.clone()));

            add("a1", 46.21);
            flush();
            assert!(
                gps_events(&recorder).is_empty(),
                "a sync re-storing what it already holds moved nothing: {:?}",
                gps_events(&recorder)
            );

            add("a1", 47.5);
            flush();
            assert_eq!(
                gps_events(&recorder),
                vec!["gps_tracks_mutated:a1".to_string()],
                "the replaced track is named for its card"
            );

            crate::observer::flush();
            set_observer(None);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_activity_the_library_never_held_is_not_a_mutation() {
            let _serial = serial_global_state();
            let _suspended = conditioning::suspend_detection();
            let _dir = init_global_engine("activity_first_add.db");

            let recorder = Recorder::new();
            set_observer(Some(recorder.clone()));

            add("a1", 46.21);
            flush();

            assert!(
                gps_events(&recorder).is_empty(),
                "a first sync is every activity arriving, and nothing is stale: {:?}",
                gps_events(&recorder)
            );
            crate::observer::flush();
            set_observer(None);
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

            let saved = save_provisional_for(started_against, ID, track(), &body(), None);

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

        /// A FIT written to a fresh file, which the caller keeps alive for the
        /// save to read.
        fn fit_file(data: &[u8]) -> tempfile::NamedTempFile {
            let file = tempfile::NamedTempFile::new().unwrap();
            std::fs::write(file.path(), data).unwrap();
            file
        }

        /// The ride's interval body as the engine holds it.
        fn stored_interval_body() -> Option<String> {
            with_engine(|engine| engine.get_interval_body(ID))
                .unwrap()
                .unwrap()
        }

        /// Scenario: a recording whose FIT holds three laps is saved and never
        /// uploaded, so the provisional row is the only row the ride will have.
        ///
        /// Expected behaviour: the ride's interval body is the three laps the
        /// file holds, as a file import stores them.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_save_from_a_fit_with_laps_stores_them_as_the_interval_body() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_fit_laps.db");
            let file = fit_file(&crate::fit::synthetic::outdoor_ride_with_laps(&[
                (0, 10.0),
                (10, 10.0),
                (20, 9.0),
            ]));

            crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                Some(file.path().to_string_lossy().into_owned()),
                body(),
            ))
            .expect("the save");

            let body = stored_interval_body().expect("an interval body");
            let laps = crate::persistence::intervals::parse_activity_intervals(&body)
                .expect("a readable body")
                .intervals;
            assert_eq!(laps.len(), 3);
        }

        /// Scenario: a recording whose FIT holds one lap is saved, and one lap
        /// is the whole ride.
        ///
        /// Expected behaviour: no interval body is written.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_save_from_a_fit_with_one_lap_stores_no_interval_body() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_fit_one_lap.db");
            let file = fit_file(&crate::fit::synthetic::outdoor_ride_with_laps(&[(0, 29.0)]));

            crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                Some(file.path().to_string_lossy().into_owned()),
                body(),
            ))
            .expect("the save");

            assert_eq!(stored_interval_body(), None);
        }

        /// Scenario: the app names the ride's FIT by its documents-directory
        /// URI, `file://` scheme and all, as every recording path it holds is.
        ///
        /// Expected behaviour: the file is read and the row is written, so a
        /// ride that never uploads still reaches the feed.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_save_from_a_fit_named_by_its_file_uri_stores_the_track() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_fit_uri.db");
            let uri = format!("file://{}", fit().expect("a FIT path"));

            crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                Some(uri),
                body(),
            ))
            .expect("the save");

            assert_eq!(rows(), (1, 1, 1));
        }

        /// Scenario: a ride paused inside its span is saved and never
        /// uploaded, so the provisional row is the only row it will ever
        /// have. The body the app hands over carries its moving time alone.
        ///
        /// Expected behaviour: the row's elapsed time is the span the FIT
        /// records and its top speed and moving time the session's, in the
        /// metrics and the body alike.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_save_from_a_fit_takes_the_session_times_and_top_speed_the_file_holds() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_fit_totals.db");
            let body = crate::FfiActivityBody {
                activity_id: ID.into(),
                date: 1000.0,
                raw: format!(
                    "{{\"id\":\"{ID}\",\"name\":\"Ride\",\"type\":\"Ride\",\"distance\":290,\"moving_time\":30,\"elapsed_time\":30,\"max_speed\":0}}"
                ),
            };

            crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                fit(),
                body,
            ))
            .expect("the save");

            let (metrics, raw) = with_engine(|engine| {
                (
                    engine.activity_metrics.get(ID).cloned().expect("metrics"),
                    engine.get_activity_body(ID).expect("a body"),
                )
            })
            .unwrap();
            assert_eq!(metrics.elapsed_time, 58);
            assert_eq!(metrics.moving_time, 58);
            let stored: serde_json::Value = serde_json::from_str(&raw).unwrap();
            assert_eq!(stored["elapsed_time"], 58);
            assert_eq!(stored["moving_time"], 58);
            assert_eq!(stored["max_speed"], 5.0);
        }

        /// The start of the synthetic ride a Garmin original is written from,
        /// in Unix seconds.
        const RIDE_START: i64 = 1_773_471_600;
        const GARMIN_RIDE: i64 = 18_342_901_776;

        /// Store the Garmin original of the synthetic ride, as a push does,
        /// and answer its key.
        fn store_garmin_original() -> String {
            let listed: crate::net::garmin::wire::ListedActivity =
                serde_json::from_value(serde_json::json!({
                    "activityId": GARMIN_RIDE,
                    "activityName": "Lake loop",
                    "startTimeLocal": "2026-03-14 09:00:00",
                    "startTimeGMT": "2026-03-14 07:00:00",
                    "activityType": {"typeKey": "cycling"},
                    "duration": 30.0,
                    "elapsedDuration": 30.0,
                    "distance": 174.0
                }))
                .unwrap();
            let fit = crate::fit::synthetic::outdoor_ride().to_fit();
            crate::persistence::with_persistent_engine(|e| {
                crate::net::garmin::ingest::ingest_into(e, false, &listed, &fit)
                    .expect("the original is stored")
            })
            .unwrap();
            crate::persistence::origin::garmin_source_key(GARMIN_RIDE)
        }

        /// The phone's FIT of a 30 s ride starting `offset` seconds after the
        /// synthetic ride, written by the app's own writer, on disk.
        fn phone_fit(offset: i64) -> (tempfile::NamedTempFile, String) {
            let time: Vec<f64> = (0..30).map(f64::from).collect();
            let fit = crate::fit::recording::FfiRecordingFit {
                activity_type: "Ride".into(),
                start_unix_millis: ((RIDE_START + offset) * 1000) as f64,
                streams: crate::fit::recording::FfiRecordingStreams {
                    latitude: time.iter().map(|i| 46.5 + i * 0.0001).collect(),
                    longitude: time.iter().map(|i| 7.25 + i * 0.00005).collect(),
                    altitude: vec![f64::NAN; 30],
                    heartrate: vec![130.0; 30],
                    power: vec![None; 30],
                    cadence: vec![0.0; 30],
                    speed: vec![6.0; 30],
                    distance: time.iter().map(|i| i * 6.0).collect(),
                    time,
                },
                laps: Vec::new(),
                paused_seconds: 0.0,
            }
            .to_fit();
            let file = tempfile::NamedTempFile::new().unwrap();
            std::fs::write(file.path(), fit).unwrap();
            let path = file.path().to_string_lossy().into_owned();
            (file, path)
        }

        /// Every key the library holds a body under.
        fn stored_keys() -> Vec<String> {
            with_engine(|engine| {
                let mut stmt = engine
                    .db
                    .prepare("SELECT activity_id FROM activity_bodies ORDER BY activity_id")
                    .unwrap();
                stmt.query_map([], |r| r.get::<_, String>(0))
                    .unwrap()
                    .map(Result::unwrap)
                    .collect::<Vec<_>>()
            })
            .unwrap()
        }

        fn sources_of(key: &str) -> Vec<(String, String)> {
            with_engine(|engine| {
                let mut stmt = engine
                    .db
                    .prepare(
                        "SELECT kind, upstream_ref FROM ride_sources
                         WHERE activity_id = ?1 ORDER BY kind, upstream_ref",
                    )
                    .unwrap();
                stmt.query_map([key], |r| Ok((r.get(0)?, r.get(1)?)))
                    .unwrap()
                    .map(Result::unwrap)
                    .collect::<Vec<_>>()
            })
            .unwrap()
        }

        /// One page of intervals.icu holding the synthetic ride under `id`.
        fn sync_ride(id: &str) {
            let raw = serde_json::json!({
                "id": id,
                "type": "Ride",
                "name": "Lake loop",
                "start_date_local": "2026-03-14T09:00:00",
                "start_date": "2026-03-14T07:00:00Z",
                "moving_time": 28,
                "elapsed_time": 30,
                "distance": 174.0,
            })
            .to_string();
            let local = RIDE_START + 7_200;
            let metrics = crate::net::intervals::metrics_from_body(&raw, local, id).unwrap();
            crate::persistence::with_persistent_engine(|e| {
                e.store_synced_activity_bodies(
                    "athlete",
                    &[(id.to_string(), local, raw)],
                    &[id.to_string()],
                    vec![metrics],
                )
                .unwrap()
            })
            .unwrap();
        }

        /// The recording `r1` as the app writes it once the save answers, under
        /// the key the save gave and with the id its upload was answered with.
        fn uploaded_recording(engine_activity_id: &str, intervals_id: &str) {
            let entry = crate::persistence::recordings::FfiRecordingEntry {
                id: "r1".into(),
                kind: "fit".into(),
                fit_path: String::new(),
                streams_path: None,
                activity_type: "Ride".into(),
                name: "Ride".into(),
                start_time: (RIDE_START * 1000) as f64,
                duration_seconds: 30.0,
                distance_meters: 174.0,
                elevation_gain: None,
                avg_heartrate: None,
                paired_event_id: None,
                created_at: (RIDE_START * 1000) as f64,
                upload_status: "uploaded".into(),
                retry_count: 0,
                last_attempt_at: None,
                last_error: None,
                engine_activity_id: Some(engine_activity_id.into()),
                athlete_id: None,
                notes: None,
                rpe: None,
                uploads: Vec::new(),
            };
            crate::persistence::with_persistent_engine(|e| {
                e.insert_recording(&entry).unwrap();
                e.db.execute(
                    "UPDATE ride_uploads SET upstream_ref = ?1 WHERE activity_id = ?2",
                    rusqlite::params![intervals_id, engine_activity_id],
                )
                .unwrap();
                e.reconcile_recording_upload("r1").unwrap();
            })
            .unwrap();
        }

        /// Scenario: a Garmin push stores a ride, then the athlete saves the
        /// phone's recording of the same ride, and its upload is answered.
        ///
        /// Expected behaviour: the library holds one row, the Garmin one,
        /// which the save answers and which gains the phone as a source. The
        /// upload answer gives that row its intervals.icu id, and a sync of
        /// the id stores no further row.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_save_of_a_ride_a_garmin_push_stored_joins_that_row() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_joins_garmin.db");
            let garmin = store_garmin_original();
            let (_file, path) = phone_fit(5);

            let saved = crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                Some(path),
                body(),
            ))
            .expect("the save");

            assert_eq!(saved, garmin);
            assert_eq!(stored_keys(), vec![garmin.clone()]);
            assert_eq!(
                sources_of(&garmin),
                vec![
                    ("garmin".to_string(), GARMIN_RIDE.to_string()),
                    ("phone".to_string(), "r1".to_string()),
                ]
            );

            uploaded_recording(&saved, "i77");
            sync_ride("i77");

            assert_eq!(stored_keys(), vec![garmin.clone()]);
            assert!(sources_of(&garmin).contains(&("intervals".to_string(), "i77".to_string())));
        }

        /// Scenario: the same, saved a second time, as the launch replay does
        /// for a save whose answer never reached the app.
        ///
        /// Expected behaviour: the second save answers the same row and stores
        /// nothing further.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_second_save_of_a_joined_ride_answers_the_same_row() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_joins_twice.db");
            let garmin = store_garmin_original();
            let (_file, path) = phone_fit(5);
            let save = || {
                crate::runtime::block_on(ActivityManager::new().save_provisional(
                    ID.into(),
                    Some(path.clone()),
                    body(),
                ))
                .expect("the save")
            };

            assert_eq!(save(), garmin);
            assert_eq!(save(), garmin);
            assert_eq!(stored_keys(), vec![garmin]);
        }

        /// Scenario: a strength session finished under the recording's key,
        /// whose sets are stored on that key before the save, at the start of
        /// a stored ride of the same sport.
        ///
        /// Expected behaviour: the save keeps its own row, so the sets stay
        /// with the ride they were stored on.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_strength_finish_keeps_its_own_row() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_strength_keeps_key.db");
            store_garmin_original();
            crate::persistence::with_persistent_engine(|e| {
                e.db.execute(
                    "INSERT INTO strength_sessions
                         (id, kind, activity_key, started_at, ended_at, created_at)
                     VALUES ('s1', 'finished', ?1, ?2, ?2, ?2)",
                    rusqlite::params![ID, RIDE_START],
                )
                .unwrap();
            })
            .unwrap();
            let (_file, path) = phone_fit(5);

            let saved = crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                Some(path),
                body(),
            ))
            .expect("the save");

            assert_eq!(saved, ID);
            assert!(stored_keys().contains(&ID.to_string()));
        }

        /// Scenario: a ride ten minutes from the stored one is saved.
        ///
        /// Expected behaviour: it is another ride, stored under its own key.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_save_ten_minutes_from_a_stored_ride_keeps_its_own_row() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_ten_minutes_away.db");
            let garmin = store_garmin_original();
            let (_file, path) = phone_fit(600);

            let saved = crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                Some(path),
                body(),
            ))
            .expect("the save");

            assert_eq!(saved, ID);
            let mut expected = vec![garmin.clone(), ID.to_string()];
            expected.sort();
            assert_eq!(stored_keys(), expected);
            assert_eq!(
                sources_of(&garmin),
                vec![("garmin".to_string(), GARMIN_RIDE.to_string())]
            );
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

        /// A manual entry has no file, and its row is the body and metrics.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_save_with_no_fit_writes_a_trackless_row() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_no_fit.db");

            crate::runtime::block_on(ActivityManager::new().save_provisional(
                ID.into(),
                None,
                body(),
            ))
            .expect("the save");

            assert_eq!(rows(), (0, 1, 1));
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_save_with_no_engine_open_is_not_initialised() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_closed.db");
            let install = crate::persistence::engine_install();
            crate::persistence::clear_persistent_engine();

            let saved = save_provisional_for(install, ID, track(), &body(), None);

            assert!(
                matches!(saved, Err(VeloqError::NotInitialized)),
                "{saved:?}"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn odd_coordinates_are_refused_before_the_engine() {
            let _serial = serial_global_state();
            let _dir = init_global_engine("provisional_odd.db");

            let saved = save_provisional_for(
                crate::persistence::engine_install(),
                ID,
                vec![46.0, 7.0, 46.001],
                &body(),
                None,
            );

            assert!(
                matches!(saved, Err(VeloqError::Database { .. })),
                "{saved:?}"
            );
            assert_eq!(rows(), (0, 0, 0));
        }
    }
}

#[cfg(test)]
#[path = "tests/activity_reads.rs"]
mod activity_reads_tests;

#[cfg(test)]
#[path = "tests/activity_provisional.rs"]
mod activity_provisional_tests;

#[cfg(test)]
#[path = "tests/activity_names_pooled.rs"]
mod activity_names_pooled_tests;

#[cfg(test)]
#[path = "tests/activity_set_pooled.rs"]
mod activity_set_pooled_tests;
