use super::error::{VeloqError, engine_refused, with_engine, with_reader};
use std::sync::Arc;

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
        .map_err(|error| VeloqError::database(format!("{}", error)))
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

#[uniffi::export]
impl SettingsManager {
    #[uniffi::constructor]
    fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }

    /// The stored athlete profile, typed, or none when none is stored or its
    /// body is not JSON.
    fn get_athlete_profile(
        &self,
    ) -> Result<Option<crate::persistence::settings::AthleteProfile>, VeloqError> {
        with_reader(crate::persistence::settings::athlete_profile)
    }

    fn set_athlete_profile(&self, json: String) -> Result<(), VeloqError> {
        with_engine(|e| {
            e.set_athlete_profile(&json)
                .map_err(|e| VeloqError::database(format!("{}", e)))
        })?
    }

    /// The heart rate zone, numbered from 1, a reading falls in for a sport
    /// type, from the athlete's own zones. None when the reading is not a
    /// positive number.
    fn hr_zone_for(&self, sport_type: String, bpm: f64) -> Result<Option<u32>, VeloqError> {
        with_reader(|conn| crate::persistence::screens::hr_zone_for_sport(conn, &sport_type, bpm))
    }

    fn set_sport_settings(&self, json: String) -> Result<(), VeloqError> {
        with_engine(|e| {
            e.set_sport_settings(&json)
                .map_err(|e| VeloqError::database(format!("{}", e)))
        })?
    }

    /// The fixed export privacy facts shown when backup settings opens.
    fn backup_screen_data(&self) -> Result<crate::FfiBackupScreenData, VeloqError> {
        with_reader(crate::persistence::screens::backup_screen_data)?
    }

    /// The sports the record screen offers as chips, from the library.
    fn record_screen_data(&self) -> Result<crate::FfiRecordScreenData, VeloqError> {
        with_reader(crate::persistence::screens::record_screen_data)?
    }

    /// The stream history readout shown when cache settings opens.
    fn cache_screen_data(&self) -> Result<crate::FfiCacheScreenData, VeloqError> {
        with_reader(crate::persistence::screens::cache_screen_data)?
    }

    /// Every source the library has had, connected ones first. The session
    /// lives while one of them, or the library itself, remains.
    fn library_sources(
        &self,
    ) -> Result<Vec<crate::persistence::library_sources::FfiLibrarySourceEntry>, VeloqError> {
        with_reader(crate::persistence::library_sources::list)?
            .map_err(|e| VeloqError::database(format!("{e}")))
    }

    /// Whether a connected source serves wellness, and which. With none, every
    /// wellness surface is hidden.
    fn wellness_source(
        &self,
    ) -> Result<crate::persistence::library_sources::FfiWellnessSource, VeloqError> {
        with_reader(crate::persistence::library_sources::wellness_source)?
            .map_err(|e| VeloqError::database(format!("{e}")))
    }

    /// Connect a source to the library, or say again how it signs in. A
    /// removed source is connected again on the same row. Returns whether
    /// anything changed.
    fn add_library_source(
        &self,
        kind: crate::persistence::library_sources::FfiSourceKind,
        scheme: Option<crate::persistence::library_sources::FfiSourceScheme>,
        account_ref: Option<String>,
    ) -> Result<bool, VeloqError> {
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

    /// Disconnect a source from the library. Every row it brought stays.
    /// Returns whether a connected source was removed.
    fn remove_library_source(
        &self,
        kind: crate::persistence::library_sources::FfiSourceKind,
    ) -> Result<bool, VeloqError> {
        let now = chrono::Utc::now().timestamp();
        with_settings_writer(|conn| crate::persistence::library_sources::remove(conn, kind, now))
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
        .map_err(|msg| VeloqError::ParseError { msg })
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

    /// Each background job's last run and what the jobs still owe, read when a
    /// job settles or activities land rather than on the progress poll.
    fn background_jobs_data(&self) -> Result<crate::FfiBackgroundJobsData, VeloqError> {
        with_reader(crate::persistence::screens::background_jobs_data)?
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
        with_reader(|conn| {
            crate::persistence::export::export_privacy_preview_from(
                conn, home_lat, home_lng, radius_m,
            )
            .map_err(|e| VeloqError::database(format!("{}", e)))
        })?
    }

    /// The GPX file for one stored activity, read by its id with the elevation
    /// of each point, its name, sport and start. `None` when the activity has
    /// no stored track, or the export privacy trim leaves too little to be a
    /// track.
    fn build_activity_gpx_file(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::persistence::export::GpxFile>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::export::activity_gpx_file_from(conn, &activity_id)
                .map(|gpx| match gpx {
                    crate::persistence::export::ActivityGpx::Ready(file) => Some(file),
                    _ => None,
                })
                .map_err(VeloqError::database)
        })?
    }

    /// The FIT file for one stored activity, written from its stored samples
    /// by the writer a sealed pack uses. `None` when the library holds no
    /// samples for it, or the export privacy trim leaves too little of its
    /// track.
    fn build_activity_fit_file(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::persistence::export::FitCourseFile>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::export::activity_fit_file_from(conn, &activity_id)
                .map(|fit| match fit {
                    crate::persistence::export::ActivityFit::Ready(file) => Some(file),
                    _ => None,
                })
                .map_err(VeloqError::database)
        })?
    }

    /// The GPX file for a section's stored line, read by its id with the
    /// elevation of each point and the name the section is shown under. `None`
    /// when the export privacy trim leaves too little to be a track.
    fn build_section_gpx_file(
        &self,
        section_id: String,
        sport: Option<String>,
    ) -> Result<Option<crate::persistence::export::GpxFile>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::export::section_gpx_file_from(conn, &section_id, sport.as_deref())
                .map_err(VeloqError::database)
        })?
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
        with_reader(|conn| {
            crate::persistence::export::route_gpx_file_from(conn, &group_id, sport.as_deref())
                .map_err(VeloqError::database)
        })?
    }

    /// The FIT course file for a section's stored line, read by its id with
    /// the elevation of each point. `None` when the export privacy trim leaves
    /// too little to be a line.
    fn build_section_fit_course(
        &self,
        section_id: String,
        sport: Option<String>,
    ) -> Result<Option<crate::persistence::export::FitCourseFile>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::export::section_fit_course_from(conn, &section_id, sport.as_deref())
                .map_err(VeloqError::database)
        })?
    }

    /// The FIT course file for a route's representative track, read by the
    /// route's id. `None` when the export privacy trim leaves too little to
    /// be a line.
    fn build_route_fit_course(
        &self,
        group_id: String,
        sport: Option<String>,
    ) -> Result<Option<crate::persistence::export::FitCourseFile>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::export::route_fit_course_from(conn, &group_id, sport.as_deref())
                .map_err(VeloqError::database)
        })?
    }

    /// The current engine install, moved by every wipe, restore and reopen.
    fn engine_install(&self) -> f64 {
        crate::persistence::engine_install() as f64
    }

    /// Get a single user preference by key.
    fn get_setting(&self, key: String) -> Result<Option<String>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::settings::setting_from(conn, &key)
                .map_err(|e| VeloqError::database(format!("{}", e)))
        })?
    }

    /// Set a single user preference (upsert).
    fn set_setting(&self, key: String, value: String) -> Result<(), VeloqError> {
        write_setting_and_start(&key, &value, || {
            crate::net::elevation_backfill::start_elevation_backfill();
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
        with_engine(|e| {
            let owned: Vec<(String, String)> =
                templates.into_iter().map(|p| (p.key, p.value)).collect();
            e.set_notification_templates(&locale, &owned)
                .map_err(|e| VeloqError::database(format!("{}", e)))
        })?
    }

    /// Set the stream retention window in days, then evict what now falls
    /// outside it. Zero keeps everything.
    fn set_stream_retention_days(&self, days: f64) -> Result<(), VeloqError> {
        let days = crate::ffi_types::int_from_wire(days);
        with_engine(|e| {
            e.set_stream_retention_days(days)
                .map_err(|e| VeloqError::database(format!("{}", e)))
        })??;
        crate::net::stream_backfill::release_autostart_hold();
        crate::net::stream_backfill::autostart_stream_backfill();
        Ok(())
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
                crate::objects::sync::ACTIVITY_YEAR_COUNTS_KEY.into(),
                r#"{"2024":12,"2025":34}"#.into(),
            )
            .unwrap();
        let counts = settings.cache_screen_data().unwrap().activity_year_counts;
        assert_eq!(counts.len(), 2);
        assert_eq!((counts[0].year, counts[0].count), (2024, 12));
        assert_eq!((counts[1].year, counts[1].count), (2025, 34));

        settings
            .set_setting(
                crate::objects::sync::ACTIVITY_YEAR_COUNTS_KEY.into(),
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
    fn stream_retention_defaults_to_keeping_everything_and_zero_says_so() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("settings.db");
        let settings = SettingsManager::new();

        // The FFI carries "keep everything" as zero, which is also what the
        // athlete sets to ask for it.
        let read = || settings.cache_screen_data().unwrap();
        assert_eq!(read().stream_retention_days, 0.0);
        assert_eq!(read().stream_store_bytes, 0.0);
        settings.set_stream_retention_days(30.0).unwrap();
        assert_eq!(read().stream_retention_days, 30.0);
        settings.set_stream_retention_days(0.0).unwrap();
        assert_eq!(read().stream_retention_days, 0.0);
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
