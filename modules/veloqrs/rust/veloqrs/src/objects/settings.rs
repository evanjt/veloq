use crate::error::{VeloqError, engine_refused, with_engine_try, with_reader, with_reader_try};
use crate::persistence::library_sources::{FfiSourceKind, FfiSourceRun};

/// One key and the value to store under it.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct SettingPair {
    pub key: String,
    pub value: String,
}

#[derive(uniffi::Object)]
pub struct SettingsManager {
    pub(crate) _private: (),
}

/// Write settings rows on their own connection, never behind the engine
/// lock: a preference is written from the JavaScript thread, and the engine
/// lock can be held for a whole sync batch.
fn with_settings_writer<T>(
    write: impl FnOnce(&rusqlite::Connection) -> rusqlite::Result<T>,
) -> Result<T, VeloqError> {
    crate::persistence::settings_conn::with_settings_conn(write)
        .ok_or_else(engine_refused)?
        .map_err(VeloqError::from)
}

fn with_settings_writer_checked<T>(
    write: impl FnOnce(&rusqlite::Connection) -> Result<T, VeloqError>,
) -> Result<T, VeloqError> {
    crate::persistence::settings_conn::with_settings_conn(write).ok_or_else(engine_refused)?
}

fn write_setting_and_start(
    key: &str,
    value: &str,
    start_backfill: impl FnOnce(),
) -> Result<(), VeloqError> {
    with_settings_writer(|conn| {
        crate::persistence::settings::set_settings_on(conn, &[(key.to_string(), value.to_string())])
            .map(|_| ())
    })?;
    if key == crate::persistence::settings::settings_keys::DETECTION_ENABLED && value == "1" {
        start_backfill();
    }
    Ok(())
}

#[cfg(test)]
impl SettingsManager {
    fn new() -> std::sync::Arc<Self> {
        std::sync::Arc::new(Self { _private: () })
    }
}

#[uniffi::export]
impl SettingsManager {
    /// The athlete's profile, resolved: the name, sex and birth date the
    /// athlete set, else the first source's, over the stored intervals.icu
    /// body. None when there is no body and no field resolves.
    fn get_athlete_profile(
        &self,
    ) -> Result<Option<crate::persistence::settings::AthleteProfile>, VeloqError> {
        with_reader(crate::persistence::profile::athlete_profile)
    }

    /// Each profile field with what the athlete set and the sourced value
    /// that answers without it, for the profile editor.
    fn profile_fields(
        &self,
    ) -> Result<Vec<crate::persistence::profile::FfiProfileFieldEntry>, VeloqError> {
        with_reader(crate::persistence::profile::profile_fields)
    }

    /// Set the athlete's own value of a profile field, or clear it with
    /// `None` so the sourced value answers again. Sex takes `M` or `F`, a
    /// birth date `YYYY-MM-DD` no later than today; anything else, or a blank
    /// value, is refused and nothing is written.
    fn set_profile_field(
        &self,
        field: crate::persistence::profile::FfiProfileField,
        value: Option<String>,
    ) -> Result<(), VeloqError> {
        let today = chrono::Local::now().date_naive();
        let now = chrono::Utc::now().timestamp();
        with_settings_writer(|conn| {
            Ok(crate::persistence::profile::set_profile_field(
                conn,
                field,
                value.as_deref(),
                today,
                now,
            ))
        })?
        .map_err(|msg| VeloqError::ParseError { msg })
    }

    fn set_athlete_profile(&self, json: String) -> Result<(), VeloqError> {
        with_engine_try(|e| e.set_athlete_profile(&json))
    }

    /// The heart rate zone, numbered from 1, a reading falls in for a sport
    /// type, from the athlete's own zones. None when the reading is not a
    /// positive number.
    fn hr_zone_for(&self, sport_type: String, bpm: f64) -> Result<Option<u32>, VeloqError> {
        with_reader(|conn| crate::persistence::screens::hr_zone_for_sport(conn, &sport_type, bpm))
    }

    fn set_sport_settings(&self, json: String) -> Result<(), VeloqError> {
        with_engine_try(|e| e.set_sport_settings(&json))
    }

    /// The fixed export privacy facts shown when backup settings opens.
    /// Its `suggestion` is left empty: `export_home_suggestion` answers it for
    /// the sheet that offers it.
    fn backup_screen_data(&self) -> Result<crate::FfiBackupScreenData, VeloqError> {
        with_reader(|conn| crate::persistence::screens::backup_screen_data_with(conn, false))?
    }

    /// When the last backup ran, in milliseconds since the epoch, or nothing
    /// before the first.
    fn last_backup_at(&self) -> Result<Option<f64>, VeloqError> {
        with_reader(crate::persistence::screens::last_backup_at)?
    }

    /// The scopes a backup carries beside the metadata record.
    fn backup_scopes(&self) -> Result<Vec<crate::persistence::tables::FfiBackupScope>, VeloqError> {
        with_reader(crate::persistence::screens::backup_scopes)?
    }

    /// The id of the running backup for `cancel_run`, or nothing running. Read
    /// from the job, not the database.
    fn running_backup_run(&self) -> Option<f64> {
        crate::objects::record_backup_run().map(|run| run as f64)
    }

    /// Where the athlete's rides start and finish most often, for the sheet
    /// that offers it as the export home. None when a home is set or there is
    /// too little to cluster.
    fn export_home_suggestion(
        &self,
    ) -> Result<Option<crate::persistence::SuggestedHome>, VeloqError> {
        with_reader(|conn| {
            let setting = |key| crate::persistence::settings::setting_from(conn, key);
            let set =
                setting("__export_home_lat")?.is_some() && setting("__export_home_lng")?.is_some();
            Ok::<_, rusqlite::Error>(if set {
                None
            } else {
                crate::persistence::export::suggest_export_home_from(conn)
            })
        })?
        .map_err(|error| VeloqError::database(error.to_string()))
    }

    /// Turn one backup scope on or off for this install. Metadata is in every
    /// backup, so a choice for it is refused.
    fn set_backup_scope(
        &self,
        scope: crate::persistence::tables::FfiBackupScope,
        on: bool,
    ) -> Result<(), VeloqError> {
        if scope == crate::persistence::tables::FfiBackupScope::Metadata {
            return Err(VeloqError::database(
                "The metadata is in every backup".to_string(),
            ));
        }
        with_settings_writer(|conn| {
            crate::persistence::seal::scope_choice::set_scope(conn, scope.into(), on)
        })
    }

    /// The health platforms whose backup notice is owed: connected ones, and
    /// `connecting` when about to be, not yet accepted, while
    /// `outside_destinations` destinations outside the phone are set up and the
    /// backup scopes carry activity data or wellness.
    fn health_backup_notice_owed(
        &self,
        outside_destinations: u32,
        connecting: Option<crate::persistence::library_sources::FfiSourceKind>,
    ) -> Result<Vec<crate::persistence::library_sources::FfiSourceKind>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::health_notice::owed(
                conn,
                outside_destinations,
                connecting,
                cfg!(target_os = "ios"),
            )
        })
    }

    /// Record that the athlete accepted the backup notice for a health platform.
    fn accept_health_backup_notice(
        &self,
        kind: crate::persistence::library_sources::FfiSourceKind,
    ) -> Result<(), VeloqError> {
        with_settings_writer(|conn| crate::persistence::health_notice::accept(conn, kind))
    }

    /// The sports the record screen offers as chips, from the library.
    fn record_screen_data(&self) -> Result<crate::FfiRecordScreenData, VeloqError> {
        with_reader(crate::persistence::screens::record_screen_data)?
    }

    /// The stream history readout shown when cache settings opens.
    fn cache_screen_data(&self) -> Result<crate::FfiCacheScreenData, VeloqError> {
        with_reader(crate::persistence::screens::cache_screen_data)?
    }

    /// The account page's providers: each connected one once with its state
    /// and actions, the removed ones, and which of the kinds in `offers` can
    /// be added. `offers` is what this build and phone can connect.
    fn account_screen_data(
        &self,
        offers: Vec<FfiSourceKind>,
    ) -> Result<crate::FfiAccountScreenData, VeloqError> {
        with_reader(|conn| crate::persistence::screens::account_screen_data(conn, &offers))?
    }

    /// Every source the library has had, connected ones first. The session
    /// lives while one of them, or the library itself, remains.
    fn library_sources(
        &self,
    ) -> Result<Vec<crate::persistence::library_sources::FfiLibrarySourceEntry>, VeloqError> {
        sources_with_runs()
    }

    /// What the connected sources say together: whether any runs, when the
    /// earliest paused one resumes, and which failed and why. Every status
    /// surface reads this rather than one source's own state.
    fn library_state(
        &self,
    ) -> Result<crate::persistence::library_sources::FfiLibraryState, VeloqError> {
        use crate::persistence::library_sources::{library_state_in, ride_fates};
        let sources = sources_with_runs()?;
        let mut state = with_reader_try(|conn| library_state_in(conn, &sources))?;
        state.rides = with_reader_try(ride_fates)?;
        Ok(state)
    }

    /// Whether a connected source serves wellness, and which. With none, every
    /// wellness surface is hidden.
    fn wellness_source(
        &self,
    ) -> Result<crate::persistence::library_sources::FfiWellnessSource, VeloqError> {
        with_reader_try(crate::persistence::library_sources::wellness_source)
    }

    /// Connect a source to the library, or say again how it signs in. A
    /// removed source is connected again on the same row. A different account
    /// than the source held replaces it: the rides the first account brought
    /// stay, and the answer says how many. Returns what changed.
    fn add_library_source(
        &self,
        kind: crate::persistence::library_sources::FfiSourceKind,
        scheme: Option<crate::persistence::library_sources::FfiSourceScheme>,
        account_ref: Option<String>,
    ) -> Result<crate::persistence::library_sources::FfiSourceAdd, VeloqError> {
        let now = chrono::Utc::now().timestamp();
        with_settings_writer(|conn| {
            crate::persistence::library_sources::add(
                conn,
                kind,
                scheme,
                account_ref.as_deref(),
                now,
            )
        })
    }

    /// Say that the app started reading a phone health store, so the library
    /// answers running until `stamp_source` reports how the read ended. A
    /// source the engine pulls is refused.
    fn begin_source_read(
        &self,
        kind: crate::persistence::library_sources::FfiSourceKind,
    ) -> Result<(), VeloqError> {
        crate::persistence::library_sources::PLATFORM_READS.begin(kind)
    }

    /// Stamp a source the phone's own health store feeds with how its read
    /// ended: no reason is a success, a reason is a failure. A source the
    /// engine pulls is refused.
    fn stamp_source(
        &self,
        kind: crate::persistence::library_sources::FfiSourceKind,
        reason: Option<crate::net::sync::FfiSyncErrorReason>,
    ) -> Result<(), VeloqError> {
        use crate::persistence::library_sources::PLATFORM_READS;
        let now = chrono::Utc::now().timestamp();
        with_settings_writer_checked(|conn| PLATFORM_READS.finish(conn, kind, reason, now))
            // A writer that refused never reached the stamp, and the read is over.
            .inspect_err(|_| PLATFORM_READS.end(kind))?;
        crate::observer::notify(crate::observer::Announcement::SyncSettled);
        Ok(())
    }

    /// Disconnect a source from the library. The source is stopped first: the
    /// intervals.icu credential and the Garmin key the engine holds are
    /// forgotten, so no run starts on a removed source. Every ride, activity
    /// and day it brought stays; the profile values and dated thresholds it
    /// supplied go with it. Answers whether a connected source was removed,
    /// how many rides it left with no connected holder and which kinds are
    /// still connected.
    fn remove_library_source(
        &self,
        kind: crate::persistence::library_sources::FfiSourceKind,
    ) -> Result<crate::persistence::library_sources::FfiSourceRemoval, VeloqError> {
        use crate::persistence::library_sources::FfiSourceKind;
        let now = chrono::Utc::now().timestamp();
        match kind {
            FfiSourceKind::Intervals => crate::net::sync::clear_credentials_from_native(),
            FfiSourceKind::Garmin => crate::net::garmin_key::clear_garmin_key(),
            _ => {}
        }
        with_settings_writer(|conn| {
            crate::persistence::library_sources::remove_source(conn, kind, now)
        })
    }

    /// The connected connectors that serve wellness in the athlete's order,
    /// the first winning where two give the same figure, and the connector
    /// wellness comes from alone when one was chosen.
    fn wellness_connectors(
        &self,
    ) -> Result<crate::persistence::wellness_order::FfiWellnessConnectors, VeloqError> {
        with_reader_try(crate::persistence::wellness_order::connectors)
    }

    /// Store the athlete's connector order and the connector wellness comes
    /// from alone, none to let the order decide, and resolve every wellness
    /// day again. The resolve runs on a blocking thread, since it reads every
    /// day the library holds.
    async fn set_wellness_connectors(
        &self,
        order: Vec<FfiSourceKind>,
        exclusive: Option<FfiSourceKind>,
    ) -> Result<(), VeloqError> {
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                with_settings_writer(|conn| {
                    crate::persistence::wellness_order::set_connectors(conn, &order, exclusive)
                })
            })
            .await
            .unwrap_or_else(|e| {
                log::warn!("veloqrs: [SettingsManager] the wellness resolve thread died: {e}");
                Err(VeloqError::NotInitialized)
            })
    }

    /// The threshold figures of each offered sport, each with its source, and
    /// the default heart rate zone percentages.
    fn thresholds_screen_data(&self) -> Result<crate::FfiThresholdsScreenData, VeloqError> {
        with_reader(crate::persistence::screens::thresholds_screen_data)
    }

    /// Set one threshold figure for a sport's family by hand from the day
    /// `effective_from` (`YYYY-MM-DD`), or from the start of history when it is
    /// `None`, so rides before that day keep the figure in force on their own
    /// date. A `value` of `None` clears the figure set from that day, and the
    /// one before it answers again. A value that is not a positive number, or
    /// a day that is not a date, is refused.
    fn set_threshold_override(
        &self,
        sport: String,
        field: crate::FfiThresholdField,
        value: Option<f64>,
        effective_from: Option<String>,
    ) -> Result<(), VeloqError> {
        let from = crate::persistence::fitness::sport_settings::parse_effective_from(
            effective_from.as_deref(),
        )
        .map_err(|msg| VeloqError::ParseError { msg })?;
        with_settings_writer(|conn| {
            Ok(
                crate::persistence::fitness::sport_settings::set_threshold_override(
                    conn,
                    &sport,
                    field.into(),
                    value,
                    from,
                ),
            )
        })?
        .map_err(|msg| VeloqError::ParseError { msg })?;
        crate::persistence::fitness::ride_metrics::start_backfill();
        Ok(())
    }

    /// Set a sport family's zone bounds of one kind by hand, each the upper
    /// edge of a zone in ascending order: percents of FTP for power, with 999
    /// for an open top zone, and bpm for heart rate. `None` clears them, and
    /// the sport settings or the defaults answer again. A list that is empty,
    /// holds more than ten bounds, a bound that is not a positive number, or
    /// bounds out of order is refused.
    fn set_zones(
        &self,
        sport: String,
        kind: crate::FfiZoneKind,
        upper: Option<Vec<f64>>,
    ) -> Result<(), VeloqError> {
        with_settings_writer(|conn| {
            Ok(crate::persistence::fitness::zone_settings::set_zones(
                conn,
                &sport,
                kind.into(),
                upper.as_deref(),
            ))
        })?
        .map_err(|msg| VeloqError::ParseError { msg })
    }

    /// The bars, plates and fixed-weight pieces the athlete owns, in kilograms.
    /// Every list is empty when no setup is stored. Bars come in the order they
    /// were stored, plates and fixed pieces heaviest first.
    fn equipment_setup(&self) -> Result<crate::strength::loading::EquipmentSetup, VeloqError> {
        with_reader_try(crate::persistence::strength_equipment::read)
    }

    /// The stored equipment setup as a JSON document to share.
    fn equipment_setup_json(&self) -> Result<String, VeloqError> {
        with_reader_try(crate::persistence::export::strength::equipment_setup_json)
    }

    /// The setup an equipment document holds, under the rules a stored one is
    /// held to. A refusal names the field at fault. Nothing is stored.
    fn parse_equipment_setup_json(
        &self,
        json: String,
    ) -> Result<crate::strength::loading::EquipmentSetup, VeloqError> {
        crate::persistence::export::strength::parse_equipment_setup_json(&json)
    }

    /// Store `setup`, in kilograms, in place of the one held. An empty setup
    /// clears it. A weight or count that is not positive, a plate weight listed
    /// twice, or a fixed piece of one kind and weight listed twice is refused
    /// and changes nothing.
    fn replace_equipment_setup(
        &self,
        setup: crate::strength::loading::EquipmentSetup,
    ) -> Result<(), VeloqError> {
        with_settings_writer_checked(|conn| {
            crate::persistence::strength_equipment::replace(conn, &setup)
        })
    }

    /// How many activities widening the library's start from `from` to `to`
    /// (`YYYY-MM-DD`) would download.
    fn history_range_estimate(
        &self,
        from: String,
        to: String,
    ) -> Result<crate::FfiHistoryRangeEstimate, VeloqError> {
        with_reader(|conn| crate::persistence::screens::history_range_estimate(conn, &from, &to))?
    }

    /// The sections where the experimental features have something to show.
    fn experimental_examples(&self) -> Result<crate::FfiExperimentalExamples, VeloqError> {
        with_reader(crate::persistence::screens::experimental_examples)
    }

    /// Every engine job as one row: what it is doing, what it owes, what it
    /// waits on and its last run, with the day's request share and the newest
    /// past runs. Read when a job settles or activities land rather than on
    /// the progress poll.
    fn jobs_list_data(&self) -> Result<crate::FfiJobsListData, VeloqError> {
        with_reader(crate::persistence::screens::jobs_list_data)?
    }

    /// Take one control on one job, from the controls its row offers: pause,
    /// resume, run now, cancel the run, catch up faster or retry what it gave
    /// up on. Refused with the row's reason, and nothing is called, when the
    /// row does not offer it now. It sets a flag or starts a thread, so it
    /// returns at once.
    fn job_command(
        &self,
        job: crate::persistence::job_runs::BackgroundJob,
        control: crate::persistence::job_registry::FfiJobControl,
    ) -> Result<crate::persistence::job_registry::FfiJobCommandOutcome, VeloqError> {
        with_reader(|conn| crate::persistence::job_registry::run_command(conn, job, control))?
    }

    /// One job's page: its row, its progress with the activity in hand and the
    /// time left, what limits it and its last runs. Read on a tick while the
    /// page is open.
    fn job_detail_data(
        &self,
        job: crate::persistence::job_runs::BackgroundJob,
    ) -> Result<crate::FfiJobDetail, VeloqError> {
        with_reader(|conn| crate::persistence::screens::job_detail_data(conn, job))?
    }

    /// One page of the activities a job failed on for one reason, newest
    /// first. `after` is the last row of the page before, `None` for the
    /// first. A page holds at most 50.
    fn job_failure_activities(
        &self,
        job: crate::persistence::job_runs::BackgroundJob,
        reason: crate::persistence::job_failures::FfiJobFailureReason,
        after: Option<crate::persistence::job_failures::FfiFailureCursor>,
        limit: u32,
    ) -> Result<Vec<crate::persistence::job_failures::FfiFailedActivity>, VeloqError> {
        with_reader(move |conn| {
            crate::persistence::job_failures::job_failure_activities(
                conn,
                job,
                reason,
                after.as_ref(),
                limit,
            )
            .map_err(|error| VeloqError::database(error.to_string()))
        })?
    }

    /// What a trim at this home and radius would do to the stored library.
    ///
    /// The radius row shows a count rather than a number of metres, because
    /// metres do not say how much of an archive changes.
    fn export_privacy_preview(
        &self,
        home_lat: f64,
        home_lng: f64,
        radius_m: f64,
    ) -> Result<crate::persistence::ExportPrivacyPreview, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::export::export_privacy_preview_from(
                conn, home_lat, home_lng, radius_m,
            )
        })
    }

    /// The GPX file for one stored activity, read by its id with the elevation
    /// of each point, its name, sport and start. `None` when the activity has
    /// no stored track, or the export privacy trim leaves too little to be a
    /// track.
    fn build_activity_gpx_file(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::persistence::export::GpxFile>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::export::activity_gpx_file_from(conn, &activity_id).map(|gpx| {
                match gpx {
                    crate::persistence::export::ActivityGpx::Ready(file) => Some(file),
                    _ => None,
                }
            })
        })
    }

    /// The FIT file for one stored activity, written from its stored samples
    /// by the writer a sealed pack uses. `None` when the library holds no
    /// samples for it, or the export privacy trim leaves too little of its
    /// track.
    fn build_activity_fit_file(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::persistence::export::FitCourseFile>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::export::activity_fit_file_from(conn, &activity_id).map(|fit| {
                match fit {
                    crate::persistence::export::ActivityFit::Ready(file) => Some(file),
                    _ => None,
                }
            })
        })
    }

    /// The GPX file for a section's stored line, read by its id with the
    /// elevation of each point and the name the section is shown under. `None`
    /// when the export privacy trim leaves too little to be a track.
    fn build_section_gpx_file(
        &self,
        section_id: String,
        sport: Option<String>,
    ) -> Result<Option<crate::persistence::export::GpxFile>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::export::section_gpx_file_from(conn, &section_id, sport.as_deref())
        })
    }

    /// The GPX file for a route's representative track, read by the route's
    /// id with the elevation of each point and the name the route is shown
    /// under. `None` when the export privacy trim leaves too little to be a
    /// track.
    fn build_route_gpx_file(
        &self,
        group_id: String,
        sport: Option<String>,
    ) -> Result<Option<crate::persistence::export::GpxFile>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::export::route_gpx_file_from(conn, &group_id, sport.as_deref())
        })
    }

    /// The FIT course file for a section's stored line, read by its id with
    /// the elevation of each point. `None` when the export privacy trim leaves
    /// too little to be a line.
    fn build_section_fit_course(
        &self,
        section_id: String,
        sport: Option<String>,
    ) -> Result<Option<crate::persistence::export::FitCourseFile>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::export::section_fit_course_from(conn, &section_id, sport.as_deref())
        })
    }

    /// The FIT course file for a route's representative track, read by the
    /// route's id. `None` when the export privacy trim leaves too little to
    /// be a line.
    fn build_route_fit_course(
        &self,
        group_id: String,
        sport: Option<String>,
    ) -> Result<Option<crate::persistence::export::FitCourseFile>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::export::route_fit_course_from(conn, &group_id, sport.as_deref())
        })
    }

    /// The current engine install, moved by every wipe, restore and reopen.
    fn engine_install(&self) -> f64 {
        crate::persistence::engine_install() as f64
    }

    /// Get a single user preference by key.
    fn get_setting(&self, key: String) -> Result<Option<String>, VeloqError> {
        with_reader_try(|conn| crate::persistence::settings::setting_from(conn, &key))
    }

    /// Set a single user preference (upsert).
    fn set_setting(&self, key: String, value: String) -> Result<(), VeloqError> {
        write_setting_and_start(&key, &value, || {
            crate::net::elevation_backfill::start_elevation_backfill();
        })
    }

    /// Clear the fitness change the fitness read carries, once the athlete has
    /// seen it. A change recorded later is carried again.
    fn acknowledge_fitness_source_change(&self) -> Result<(), VeloqError> {
        with_settings_writer(|conn| {
            crate::persistence::fitness::fitness_series::acknowledge_source_change(conn)
        })
    }

    /// Store the blocks a screen draws and their order, as the athlete arranged
    /// them. The engine settles the list before it is stored: an id the screen
    /// does not have is dropped, a block the list lacks takes its default
    /// place, and an anchor stays shown. The next read of the screen returns
    /// the settled layout.
    fn set_screen_layout(
        &self,
        screen: String,
        blocks: Vec<crate::FfiLayoutChoice>,
    ) -> Result<(), VeloqError> {
        let screen =
            crate::persistence::screen_layout::Screen::from_name(&screen).ok_or_else(|| {
                VeloqError::NotFound {
                    msg: format!("no screen layout named {screen}"),
                }
            })?;
        let value = crate::persistence::screen_layout::encode(screen, &blocks);
        with_settings_writer(|conn| {
            crate::persistence::settings::set_settings_on(
                conn,
                &[(screen.settings_key().to_string(), value)],
            )
            .map(|_| ())
        })
    }

    /// Store the sport families an Insights category switches off, replacing its
    /// list. An empty list switches every family back on. A category that
    /// carries no sport stores nothing. The next read of the Insights layout
    /// returns the families with their new state.
    fn set_insights_sport_families(
        &self,
        category: String,
        off: Vec<crate::FfiSportFamily>,
    ) -> Result<(), VeloqError> {
        with_settings_writer(|conn| {
            crate::persistence::insights_sport_filter::write(conn, &category, &off)
        })
    }

    /// The purpose preset in force: the one the athlete chose, else the one the
    /// engine infers from the library, and whether a screen has been edited
    /// away from it.
    fn purpose_state(&self) -> Result<crate::FfiPurposeState, VeloqError> {
        with_reader(|conn| {
            let state = crate::persistence::screen_layout::purpose_state(conn);
            crate::FfiPurposeState {
                purpose: state.purpose.name().to_string(),
                inferred: state.inferred,
                custom: state.custom,
            }
        })
    }

    /// Choose a purpose preset. Every screen returns to that preset, so a layout
    /// edited earlier is dropped.
    fn set_purpose(&self, purpose: String) -> Result<(), VeloqError> {
        let purpose =
            crate::persistence::screen_layout::Purpose::from_name(&purpose).ok_or_else(|| {
                VeloqError::NotFound {
                    msg: format!("no purpose named {purpose}"),
                }
            })?;
        with_settings_writer(|conn| crate::persistence::screen_layout::set_purpose(conn, purpose))
    }

    /// What the feed's summary card shows. A choice an older build stored in
    /// its own shape is adopted first, once, so the card, its settings page and
    /// every widget placed with no choice of its own read this one.
    fn summary_card_choice(&self) -> Result<crate::widget_snapshot::SummaryPrefs, VeloqError> {
        with_settings_writer(|conn| {
            crate::persistence::summary_card_choice::adopt_legacy(conn)?;
            Ok(crate::persistence::summary_card_choice::read(conn))
        })
    }

    /// How many supporting metrics the summary card draws beside its hero, so
    /// the settings page offers no more than the engine keeps.
    fn summary_card_supporting_max(&self) -> u32 {
        crate::persistence::summary_card_choice::SUPPORTING_MAX as u32
    }

    /// Store what the summary card shows. The engine holds the choice to what
    /// the card can draw and answers what it stored.
    fn set_summary_card_choice(
        &self,
        choice: crate::widget_snapshot::SummaryPrefs,
    ) -> Result<crate::widget_snapshot::SummaryPrefs, VeloqError> {
        with_settings_writer(|conn| crate::persistence::summary_card_choice::write(conn, choice))
    }

    /// The athlete's notification choices: the switch, the consent and
    /// unregister bookkeeping, and one flag per kind of entry. A row a
    /// released build wrote reads with every kind it did not name on. `None`
    /// when no row is stored.
    fn notification_preferences(
        &self,
    ) -> Result<Option<crate::notifications::preferences::NotificationPreferences>, VeloqError>
    {
        with_reader_try(crate::notifications::preferences::read)
    }

    /// Store the athlete's notification choices, and answer what was stored.
    fn set_notification_preferences(
        &self,
        preferences: crate::notifications::preferences::NotificationPreferences,
    ) -> Result<crate::notifications::preferences::NotificationPreferences, VeloqError> {
        with_settings_writer(|conn| crate::notifications::preferences::write(conn, &preferences))
    }

    /// Set the type switches a preset names, leaving the rest of the row as it
    /// is, and answer what was stored. `Custom` names no switches.
    fn apply_notification_preset(
        &self,
        preset: crate::notifications::preferences::Preset,
    ) -> Result<crate::notifications::preferences::NotificationPreferences, VeloqError> {
        with_settings_writer(|conn| crate::notifications::preferences::write_preset(conn, preset))
    }

    /// Every kind of entry the athlete can turn off on its own, in the order
    /// the settings screen lists them, with the keys of its title and its
    /// description.
    fn notification_types(&self) -> Vec<crate::notifications::preferences::FfiNotificationType> {
        crate::notifications::preferences::notification_types()
    }

    /// The sport families the library holds, each with whether the Personal
    /// bests and Faster than usual kinds keep it. Answered even with no row
    /// stored, since every family the library holds is on then.
    fn notification_sport_families(
        &self,
    ) -> Result<crate::notifications::preferences::FfiNotificationSportFamilies, VeloqError> {
        with_reader(crate::notifications::preferences::sport_families)
    }

    /// Return a screen to the layout of the purpose in force.
    fn reset_screen_layout(&self, screen: String) -> Result<(), VeloqError> {
        let screen =
            crate::persistence::screen_layout::Screen::from_name(&screen).ok_or_else(|| {
                VeloqError::NotFound {
                    msg: format!("no screen layout named {screen}"),
                }
            })?;
        with_settings_writer(|conn| crate::persistence::screen_layout::reset_layout(conn, screen))
    }

    /// The names of the screens whose blocks the athlete arranges, in the order
    /// the engine keeps them. Each name is what the layout commands take.
    fn layout_screens(&self) -> Vec<String> {
        crate::persistence::screen_layout::Screen::ALL
            .iter()
            .map(|screen| screen.name().to_string())
            .collect()
    }

    /// The blocks a screen draws now, in the order the athlete's layout draws
    /// them: the layout the athlete stored, else the preset of the purpose in
    /// force. Hidden blocks are included.
    fn screen_layout(&self, screen: String) -> Result<Vec<crate::FfiLayoutBlock>, VeloqError> {
        let screen =
            crate::persistence::screen_layout::Screen::from_name(&screen).ok_or_else(|| {
                VeloqError::NotFound {
                    msg: format!("no screen layout named {screen}"),
                }
            })?;
        with_reader(|conn| crate::persistence::screen_layout::read(conn, screen))
    }

    /// Set several user preferences in one transaction, skipping each pair
    /// whose value is already stored. Returns how many were written.
    fn set_settings(&self, pairs: Vec<SettingPair>) -> Result<u32, VeloqError> {
        let owned: Vec<(String, String)> = pairs.into_iter().map(|p| (p.key, p.value)).collect();
        with_settings_writer(|conn| {
            crate::persistence::settings::set_settings_on(conn, &owned)
                .map(|written| written as u32)
        })
    }

    /// Hand the engine the notification templates for the locale the app is
    /// running in. Answers whether anything was written, which is false for
    /// the ordinary launch that re-pushes the bundle it pushed last time.
    ///
    /// This is what lets a push handler build a sentence with no JavaScript
    /// alive to resolve one. `set_name_translations` is the same gesture and
    /// keeps its two words in a process global, which a handler woken with the
    /// app killed cannot read; these land in the settings table.
    ///
    /// Call it once the bundle is in i18next's store and not before: a key
    /// resolves as itself until then, and a bundle of keys is what the handler
    /// would render.
    fn set_notification_templates(
        &self,
        locale: String,
        templates: Vec<SettingPair>,
    ) -> Result<bool, VeloqError> {
        with_engine_try(|e| {
            let owned: Vec<(String, String)> =
                templates.into_iter().map(|p| (p.key, p.value)).collect();
            e.set_notification_templates(&locale, &owned)
        })
    }

    /// Let the export home go, with the marker that one was chosen and the
    /// radius, so the export trim is off.
    fn disregard_export_home(&self) -> Result<(), VeloqError> {
        with_settings_writer(crate::persistence::settings::disregard_export_home_on)
    }

    /// Delete a single user preference.
    fn delete_setting(&self, key: String) -> Result<(), VeloqError> {
        with_settings_writer(|conn| crate::persistence::settings::delete_setting_on(conn, &key))
    }
}

#[cfg(test)]
impl SettingsManager {
    /// Where the athlete's rides start and finish most often, for the export
    /// privacy row to offer. A guess: the trim stays off until it is confirmed
    /// or replaced, and a library with too little to cluster answers none.
    pub(crate) fn suggest_export_home(
        &self,
    ) -> Result<Option<crate::persistence::SuggestedHome>, VeloqError> {
        with_reader(crate::persistence::export::suggest_export_home_from)
    }
}

#[cfg(test)]
#[path = "tests/settings_screen.rs"]
mod settings_screen_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::suspension::{
        entered_background, prepare_for_suspension, resume_after_suspension,
    };
    use crate::test_globals::{init_global_engine, serial_global_state};

    #[test]
    fn enabling_detection_starts_owed_elevation_after_the_setting_is_written() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("detection_setting.db");
        let mut starts = 0;

        write_setting_and_start("__detection_enabled", "0", || starts += 1).unwrap();
        assert_eq!(starts, 0);
        write_setting_and_start("theme", "dark", || starts += 1).unwrap();
        assert_eq!(starts, 0);
        write_setting_and_start("__detection_enabled", "1", || {
            assert_eq!(
                SettingsManager::new()
                    .get_setting("__detection_enabled".into())
                    .unwrap()
                    .as_deref(),
                Some("1")
            );
            starts += 1;
        })
        .unwrap();
        assert_eq!(starts, 1);
    }

    /// Expected behaviour: the Garmin name goes with the Garmin source when
    /// the athlete disconnects it, and the profile falls back to what is left,
    /// here nothing, since this library has no intervals.icu body.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removing_the_garmin_source_takes_its_name_out_of_the_profile() {
        use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme};

        let _guard = serial_global_state();
        let _tmp = init_global_engine("garmin_name_removed.db");
        let settings = SettingsManager::new();
        settings
            .add_library_source(
                FfiSourceKind::Garmin,
                Some(FfiSourceScheme::PersonalKey),
                None,
            )
            .unwrap();
        let account = crate::net::garmin_account::GarminAccount {
            display_name: Some("Invented Athlete".into()),
            account_id: None,
        };
        let written = crate::persistence::settings_conn::with_settings_conn(|conn| {
            crate::net::garmin_account::record_name(conn, &account, 2)
        })
        .unwrap()
        .unwrap();
        assert!(written);
        assert_eq!(
            settings
                .get_athlete_profile()
                .unwrap()
                .and_then(|profile| profile.name)
                .as_deref(),
            Some("Invented Athlete")
        );

        settings
            .remove_library_source(FfiSourceKind::Garmin)
            .unwrap();
        assert_eq!(settings.get_athlete_profile().unwrap(), None);
    }

    /// Expected behaviour: removing intervals.icu stops the source in the
    /// engine, so no credential is left for a run to start on.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removing_intervals_clears_the_engine_credential() {
        use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme};

        let _guard = serial_global_state();
        let _tmp = init_global_engine("intervals_removed.db");
        let _credentials = crate::net::sync::test_credentials();
        let settings = SettingsManager::new();
        settings
            .add_library_source(
                FfiSourceKind::Intervals,
                Some(FfiSourceScheme::ApiKey),
                Some("i4242".into()),
            )
            .unwrap();
        assert!(crate::net::sync::credentials_held());

        let answer = settings
            .remove_library_source(FfiSourceKind::Intervals)
            .unwrap();

        assert!(answer.removed);
        assert!(!crate::net::sync::credentials_held());
    }

    /// Expected behaviour: removing Garmin forgets the key the engine holds.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removing_garmin_clears_the_engine_key() {
        use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme};

        let _guard = serial_global_state();
        let _tmp = init_global_engine("garmin_key_removed.db");
        let settings = SettingsManager::new();
        settings
            .add_library_source(
                FfiSourceKind::Garmin,
                Some(FfiSourceScheme::PersonalKey),
                None,
            )
            .unwrap();
        crate::net::garmin_key::hold_garmin_key("invented-key");
        assert!(crate::net::garmin_key::GARMIN_KEY.client().is_some());

        settings
            .remove_library_source(FfiSourceKind::Garmin)
            .unwrap();

        assert!(crate::net::garmin_key::GARMIN_KEY.client().is_none());
    }

    #[test]
    fn a_setting_round_trips_and_a_delete_removes_it() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("settings.db");
        let settings = SettingsManager::new();

        assert_eq!(settings.get_setting("theme".into()).unwrap(), None);
        settings.set_setting("theme".into(), "dark".into()).unwrap();
        assert_eq!(
            settings.get_setting("theme".into()).unwrap().as_deref(),
            Some("dark")
        );
        settings
            .set_setting("theme".into(), "light".into())
            .unwrap();
        assert_eq!(
            settings.get_setting("theme".into()).unwrap().as_deref(),
            Some("light")
        );
        settings.delete_setting("theme".into()).unwrap();
        assert_eq!(settings.get_setting("theme".into()).unwrap(), None);
        settings.delete_setting("theme".into()).unwrap();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn activity_year_counts_read_pairs_and_ignore_bad_settings() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("year_counts.db");
        let settings = SettingsManager::new();

        assert!(
            settings
                .cache_screen_data()
                .unwrap()
                .activity_year_counts
                .is_empty()
        );
        settings
            .set_setting(
                crate::net::sync::ACTIVITY_YEAR_COUNTS_KEY.into(),
                r#"{"2024":12,"2025":34}"#.into(),
            )
            .unwrap();
        let counts = settings.cache_screen_data().unwrap().activity_year_counts;
        assert_eq!(counts.len(), 2);
        assert_eq!((counts[0].year, counts[0].count), (2024, 12));
        assert_eq!((counts[1].year, counts[1].count), (2025, 34));

        settings
            .set_setting(
                crate::net::sync::ACTIVITY_YEAR_COUNTS_KEY.into(),
                "malformed".into(),
            )
            .unwrap();
        assert!(
            settings
                .cache_screen_data()
                .unwrap()
                .activity_year_counts
                .is_empty()
        );
    }

    /// Run `write` on its own thread while another thread holds the engine
    /// write lock, and answer whether it returned before that lock was let go.
    /// The holder lets go once the write returns or the hang guard runs out,
    /// so a write that waits on the lock fails here rather than hanging.
    fn returns_while_the_engine_is_held(write: impl FnOnce() + Send + 'static) -> bool {
        const HANG_GUARD: std::time::Duration = std::time::Duration::from_secs(10);
        let (held_tx, held_rx) = std::sync::mpsc::channel::<()>();
        let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
        let holder = std::thread::spawn(move || {
            crate::persistence::with_persistent_engine(|_| {
                held_tx.send(()).unwrap();
                let _ = release_rx.recv_timeout(HANG_GUARD);
            })
        });
        held_rx.recv().unwrap();

        let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
        let writer = std::thread::spawn(move || {
            write();
            let _ = done_tx.send(());
        });
        let returned = done_rx.recv_timeout(HANG_GUARD).is_ok();
        let _ = release_tx.send(());
        holder.join().unwrap();
        writer.join().unwrap();
        returned
    }

    /// Scenario: the athlete flips a preference, such as a card's 3D switch,
    /// while a sync or a detection run holds the engine write lock for as long
    /// as its batch takes.
    ///
    /// Expected behaviour: every settings write returns while the lock is still
    /// held, and lands. A preference is a row no engine state mirrors, so the
    /// write has no reason to queue behind the engine, and on the JavaScript
    /// thread queuing is a frozen screen for the whole length of the batch.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn settings_writes_do_not_wait_for_the_engine_lock() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("settings_off_the_lock.db");

        assert!(
            returns_while_the_engine_is_held(|| {
                SettingsManager::new()
                    .set_settings(vec![SettingPair {
                        key: "overrides".into(),
                        value: "{\"a1\":{\"terrain3D\":false}}".into(),
                    }])
                    .unwrap();
            }),
            "a batch write waited for the engine lock"
        );
        assert!(
            returns_while_the_engine_is_held(|| {
                SettingsManager::new()
                    .set_setting("theme".into(), "dark".into())
                    .unwrap();
            }),
            "a single write waited for the engine lock"
        );

        let settings = SettingsManager::new();
        assert_eq!(
            settings.get_setting("overrides".into()).unwrap().as_deref(),
            Some("{\"a1\":{\"terrain3D\":false}}")
        );
        assert_eq!(
            settings.get_setting("theme".into()).unwrap().as_deref(),
            Some("dark")
        );

        assert!(
            returns_while_the_engine_is_held(|| {
                SettingsManager::new()
                    .delete_setting("theme".into())
                    .unwrap();
            }),
            "a delete waited for the engine lock"
        );
        assert_eq!(settings.get_setting("theme".into()).unwrap(), None);
        assert_eq!(
            crate::persistence::with_persistent_engine(|e| e.get_setting("overrides").unwrap())
                .flatten()
                .as_deref(),
            Some("{\"a1\":{\"terrain3D\":false}}"),
            "the engine's own connection sees the write"
        );
    }

    /// Scenario: another connection holds a write transaction for a moment
    /// when a preference is written.
    ///
    /// Expected behaviour: the write waits for it and lands, rather than
    /// failing at once with the database busy and leaving SQLite on the old
    /// value, which is the one the next launch reads.
    #[test]
    fn a_settings_write_waits_out_a_short_write_on_another_connection() {
        let _guard = serial_global_state();
        let tmp = init_global_engine("settings_busy.db");
        let path = tmp.path().join("settings_busy.db");

        let other = rusqlite::Connection::open(&path).unwrap();
        other.execute_batch("BEGIN IMMEDIATE").unwrap();
        let committer = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(200));
            other.execute_batch("COMMIT").unwrap();
        });

        let settings = SettingsManager::new();
        settings
            .set_settings(vec![SettingPair {
                key: "language".into(),
                value: "fr".into(),
            }])
            .unwrap();
        committer.join().unwrap();
        assert_eq!(
            settings.get_setting("language".into()).unwrap().as_deref(),
            Some("fr")
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_batch_write_counts_only_the_pairs_that_changed() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("settings.db");
        let settings = SettingsManager::new();
        let pair = |k: &str, v: &str| SettingPair {
            key: k.into(),
            value: v.into(),
        };

        assert_eq!(settings.set_settings(vec![]).unwrap(), 0);
        assert_eq!(
            settings
                .set_settings(vec![pair("a", "1"), pair("b", "2")])
                .unwrap(),
            2
        );
        assert_eq!(
            settings
                .set_settings(vec![pair("a", "1"), pair("b", "3")])
                .unwrap(),
            1
        );
        assert_eq!(
            settings.get_setting("b".into()).unwrap().as_deref(),
            Some("3")
        );
    }

    /// The two blobs are stored apart from the settings rows, and nothing
    /// short of a wipe empties them: the export that used to is gone with the
    /// sign-out that called it, so a re-login on the same account is instant
    /// and offline.
    #[test]
    fn profile_blobs_are_stored_apart_from_the_settings_rows() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("settings.db");
        let settings = SettingsManager::new();

        let stored_sport_settings = || {
            crate::persistence::with_persistent_engine(|engine| engine.get_sport_settings())
                .expect("engine")
        };
        assert_eq!(settings.get_athlete_profile().unwrap(), None);
        assert_eq!(stored_sport_settings(), None);
        settings
            .set_athlete_profile("{\"id\":\"i1\"}".into())
            .unwrap();
        settings.set_sport_settings("{\"ftp\":200}".into()).unwrap();
        settings.set_setting("kept".into(), "yes".into()).unwrap();
        assert_eq!(
            settings
                .get_athlete_profile()
                .unwrap()
                .and_then(|p| p.id)
                .as_deref(),
            Some("i1")
        );
        assert_eq!(stored_sport_settings().as_deref(), Some("{\"ftp\":200}"));

        assert_eq!(
            settings.get_setting("kept".into()).unwrap().as_deref(),
            Some("yes"),
            "a settings row is not a profile blob"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_library_offers_no_export_home_and_previews_nothing() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("settings.db");
        let settings = SettingsManager::new();

        assert!(settings.suggest_export_home().unwrap().is_none());
        let preview = settings.export_privacy_preview(46.2, 7.35, 500.0).unwrap();
        assert_eq!(
            (preview.with_track, preview.touched, preview.dropped),
            (0, 0, 0)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_call_reports_not_initialised_without_an_engine() {
        let _guard = serial_global_state();
        crate::persistence::clear_persistent_engine();
        let settings = SettingsManager::new();
        assert!(matches!(
            settings.get_setting("k".into()),
            Err(VeloqError::NotInitialized)
        ));
        assert!(matches!(
            settings.set_setting("k".into(), "v".into()),
            Err(VeloqError::NotInitialized)
        ));
        assert!(matches!(
            settings.cache_screen_data(),
            Err(VeloqError::NotInitialized)
        ));
        assert!(matches!(
            settings.get_athlete_profile(),
            Err(VeloqError::NotInitialized)
        ));
        assert!(matches!(
            settings.suggest_export_home(),
            Err(VeloqError::NotInitialized)
        ));
        assert!(matches!(
            settings.export_privacy_preview(46.2, 7.35, 500.0),
            Err(VeloqError::NotInitialized)
        ));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_settings_write_refused_by_a_suspension_reports_suspended() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("settings_suspended.db");
        entered_background();
        assert!(prepare_for_suspension(std::time::Duration::from_secs(10)));
        let settings = SettingsManager::new();

        let refused = settings.set_setting("during_suspension".into(), "written".into());
        assert!(
            matches!(refused, Err(VeloqError::Suspended)),
            "expected the suspended refusal, got {refused:?}"
        );
        assert_eq!(
            settings.get_setting("during_suspension".into()).unwrap(),
            None
        );

        resume_after_suspension();
        settings
            .set_setting("after_resume".into(), "written".into())
            .expect("a resumed engine takes settings writes");
        assert_eq!(
            settings
                .get_setting("after_resume".into())
                .unwrap()
                .as_deref(),
            Some("written")
        );
    }
}

#[cfg(test)]
#[path = "tests/settings_pooled.rs"]
mod settings_pooled_tests;

/// Where the intervals.icu sync stands, as a source's run.
fn intervals_run(status: &crate::net::sync::FfiSyncStatus) -> FfiSourceRun {
    use crate::net::sync::SyncState;
    match (status.state, status.retry_at_ms) {
        (SyncState::Syncing, _) => FfiSourceRun::Running,
        (_, Some(resumes_at_ms)) => FfiSourceRun::Paused { resumes_at_ms },
        _ => FfiSourceRun::Idle,
    }
}

/// Every source the library has had, each with its run read from the sync
/// service and the Garmin pull.
fn sources_with_runs()
-> Result<Vec<crate::persistence::library_sources::FfiLibrarySourceEntry>, VeloqError> {
    let mut sources = with_reader(crate::persistence::library_sources::list)??;
    fill_runs(&mut sources);
    Ok(sources)
}

/// Sets each source's state from the credentials held and its run from the
/// sync service, the Garmin pull and the health reads the app reports.
pub(crate) fn fill_runs(
    sources: &mut [crate::persistence::library_sources::FfiLibrarySourceEntry],
) {
    let intervals = crate::net::sync::sync_status();
    let garmin = crate::net::garmin::pull::state();
    crate::persistence::library::capabilities::apply_credentials(
        sources,
        crate::persistence::library::capabilities::HeldCredentials {
            intervals: crate::net::sync::credentials_held(),
            garmin: crate::net::garmin_key::GARMIN_KEY.client().is_some(),
        },
    );
    for source in sources {
        source.run = match source.kind {
            FfiSourceKind::Intervals => intervals_run(&intervals),
            FfiSourceKind::Garmin => garmin_run(&garmin),
            kind => crate::persistence::library_sources::PLATFORM_READS.run(kind),
        };
    }
}

/// Where the Garmin pull stands, as a source's run.
fn garmin_run(state: &crate::net::garmin::pull::PullState) -> FfiSourceRun {
    use crate::net::garmin::pull::PullState;
    match state {
        PullState::Running => FfiSourceRun::Running,
        PullState::Paused { until } => FfiSourceRun::Paused {
            resumes_at_ms: until.timestamp_millis() as f64,
        },
        PullState::Idle | PullState::Done | PullState::Stopped(_) => FfiSourceRun::Idle,
    }
}
