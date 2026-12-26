//! Screen reads for the engine family.

use super::pooled;

impl crate::persistence::PersistentEngine {
    /// This engine's connection, after dropping what the pooled reads
    /// remember. That cache belongs to the database the pool is bound to,
    /// which a caller holding an engine of its own need not share, so the
    /// reads below start cold rather than answer from another database's rows.
    pub(super) fn cold_connection(&self) -> &rusqlite::Connection {
        crate::persistence::read_cache::clear();
        &self.db
    }

    /// This engine's connection, so the gate that measures a screen read can
    /// count the virtual machine steps it takes. The app reads through the
    /// reader pool.
    #[doc(hidden)]
    pub fn measurement_connection(&mut self) -> &mut rusqlite::Connection {
        &mut self.db
    }

    /// The feed's filter bounds, on this engine's own connection, for the gate
    /// that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn feed_filter_bounds(
        &self,
        families: &[crate::FfiSportFamily],
    ) -> rusqlite::Result<crate::FfiFeedFilterBounds> {
        pooled::feed_filter_bounds(self.cold_connection(), families)
    }

    /// The calendar page's read, on this engine's own connection, for the gate
    /// that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn calendar_screen_data(
        &self,
        ask: &crate::FfiCalendarScreenAsk,
    ) -> Result<crate::FfiCalendarScreen, String> {
        pooled::calendar_screen_data(self.cold_connection(), ask).map_err(|e| e.to_string())
    }

    /// The backup screen's read, on this engine's own connection, for the gate
    /// that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn backup_screen_data(
        &self,
    ) -> Result<crate::FfiBackupScreenData, crate::error::VeloqError> {
        super::backup_screen_data_with(self.cold_connection(), false)
    }

    /// The jobs list's read, on this engine's own connection, for the gate
    /// that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn jobs_list_data(&self) -> Result<crate::FfiJobsListData, crate::error::VeloqError> {
        super::jobs_list_data(self.cold_connection())
    }

    /// The account page's read, on this engine's own connection, for the gate
    /// that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn account_screen_data(
        &self,
        offers: &[crate::persistence::library_sources::FfiSourceKind],
    ) -> Result<crate::FfiAccountScreenData, crate::error::VeloqError> {
        super::account_screen_data(self.cold_connection(), offers)
    }

    /// The cache settings' read, on this engine's own connection, for the gate
    /// that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn cache_screen_data(&self) -> Result<crate::FfiCacheScreenData, crate::error::VeloqError> {
        super::cache_screen_data(self.cold_connection())
    }

    /// The record screen's read, on this engine's own connection, for the gate
    /// that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn record_screen_data(
        &self,
    ) -> Result<crate::FfiRecordScreenData, crate::error::VeloqError> {
        super::record_screen_data(self.cold_connection())
    }

    /// The thresholds screen's read, on this engine's own connection, for the
    /// gate that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn thresholds_screen_data(&self) -> crate::FfiThresholdsScreenData {
        super::thresholds_screen_data(self.cold_connection())
    }

    /// One job's page, on this engine's own connection, for the gate that
    /// measures what each screen read hands across.
    #[doc(hidden)]
    pub fn job_detail_data(
        &self,
        job: crate::persistence::job_runs::BackgroundJob,
    ) -> Result<crate::FfiJobDetail, crate::error::VeloqError> {
        super::job_detail_data(self.cold_connection(), job)
    }

    /// One past run's detail, on this engine's own connection, for the gate
    /// that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn job_run_data(
        &self,
        id: crate::WholeNumber,
    ) -> Result<Option<crate::FfiJobRunDetail>, crate::error::VeloqError> {
        super::job_run_data(self.cold_connection(), id)
    }

    /// The exercise detail read, on this engine's own connection, for the gate
    /// that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn exercise_detail_data(
        &self,
        exercise_category: u16,
        exercise_name: Option<u16>,
    ) -> Result<crate::FfiExerciseDetailData, crate::error::VeloqError> {
        super::exercise_detail_data(self.cold_connection(), exercise_category, exercise_name)
    }

    /// The exercise index read, on this engine's own connection, for the gate
    /// that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn exercise_index_data(
        &self,
    ) -> Result<Vec<super::ExerciseIndexRow>, crate::error::VeloqError> {
        super::exercise_index_data(self.cold_connection())
    }

    /// The exercise picker's read, on this engine's own connection, for the
    /// gate that measures what each screen read hands across.
    #[doc(hidden)]
    pub fn exercise_picker_data(
        &self,
        equipment: &[String],
        region: Option<&str>,
        muscle: Option<&str>,
        query: &str,
        after: Option<(u16, u16)>,
        now: i64,
    ) -> Result<crate::FfiExercisePickerData, crate::error::VeloqError> {
        super::exercise_picker_data(
            self.cold_connection(),
            equipment,
            region,
            muscle,
            query,
            after,
            now,
        )
    }

    /// Everything the insights pipeline reads from the engine.
    ///
    /// Period stats and trends, plus the section and strength tail,
    /// in one call. The efficiency trends arrive already filtered and capped,
    /// so the generator renders what it is given rather than probing sections
    /// one by one.
    pub fn insights_data(&self, p: &crate::FfiInsightsParams) -> crate::FfiInsightsData {
        pooled::insights_data(self.cold_connection(), p)
    }

    /// Everything the activity detail screen paints with.
    ///
    /// `min_route_activities` filters the route groups the way the screen used
    /// to filter them after the fact.
    ///
    /// Both catalogues are narrowed to this activity before they cross the
    /// FFI. The screen asks one question of the route groups, which one holds
    /// this activity, and one of the custom sections, which of them name it,
    /// so handing over the whole of either made the payload and the work grow
    /// with the library on the mount path of every activity opened. The
    /// answers are unchanged: the group is the one the screen's own search
    /// would have found, and the custom list is the same filter it re-ran
    /// against what it was already given.
    ///
    /// **The GPS track and the stored upstream bodies are deliberately not
    /// here, and this is where that is written down.** The screen reads them
    /// through `get_gps_track`, `get_activity_record`, `get_activity_intervals`
    /// and `get_activity_streams`, and it should keep doing so.
    /// A track is the largest thing an activity owns and a body is the
    /// upstream JSON whole; pulling either in here would put both on the mount
    /// path of every activity opened, which is the cost the narrowing above
    /// exists to avoid. It would also buy nothing measurable: on the test handset, over
    /// eight opens of a real screen, everything the engine answers, this read
    /// and the stored track together, took 2 to 103 ms of an open that reached
    /// a usable map at 1.4 to 4.3 s. The wait is the WebView and its tiles.
    /// `get_gps_track` is read by four areas besides this one, so it is not
    /// one screen's read to fold in.
    pub fn activity_detail_data(
        &self,
        activity_id: &str,
        min_route_activities: u32,
    ) -> crate::FfiActivityDetailData {
        pooled::activity_detail_data(self.cold_connection(), activity_id, min_route_activities)
    }

    /// A matched section in the light record the detail screen draws from.
    ///
    /// `bounds` is the polyline's own extent rather than the catalogue's stored
    /// one: the screen does not read it, and computing it here keeps the record
    /// one shape everywhere.
    pub(super) fn matched_section(s: crate::sections::Section) -> crate::FfiSectionWithPolyline {
        let bounds = crate::Bounds::from_points(&s.polyline);
        let shown = crate::sections::shown_elevation(
            s.elevation_gain_m,
            s.elevation_loss_m,
            s.klass.as_deref(),
        );
        crate::FfiSectionWithPolyline {
            id: s.id,
            name: s.name,
            section_type: s.section_type.as_str().to_string(),
            sport_types: s.sport_types,
            visit_count: s.visit_count,
            distance_meters: s.distance_meters,
            activity_count: s.activity_ids.len() as u32,
            confidence: s.confidence.unwrap_or(0.0),
            scale: s.scale,
            bounds,
            encoded_polyline: crate::persistence::codec::encode_polyline(&s.polyline),
            is_user_defined: s.is_user_defined,
            disabled: s.disabled,
            superseded_by: s.superseded_by,
            elevation_gain_m: s.elevation_gain_m,
            elevation_loss_m: s.elevation_loss_m,
            avg_grade_percent: s.avg_grade_percent,
            max_grade_percent: s.max_grade_percent,
            elevation_m: shown.map(|(metres, _)| metres),
            elevation_is_loss: shown.is_some_and(|(_, loss)| loss),
            klass: s.klass,
            is_lift: s.is_lift,
            rank_score: s.rank_score,
            sport_rank_score: s.sport_rank_score,
            // The detail screen marks the encounter from the activity's own
            // indicators, so this record carries no section-level claim: only
            // the sections list asks for one, and only the paged read fills it.
            latest_is_record: false,
            latest_is_recent_record: false,
            wellness_link: None,
            trend: None,
            nearby_distance_meters: None,
            best_time_secs: None,
            last_attempt: None,
        }
    }

    /// Everything the section detail screen can paint before time streams land.
    ///
    /// The stream sync is asynchronous, so the reads that depend on lap times
    /// live in [`Self::section_detail_performance`] instead. This half covers
    /// the section itself, its activities and the stream gap
    /// the caller has to close.
    pub fn section_detail_data(&self, section_id: &str) -> crate::FfiSectionDetailData {
        pooled::section_detail_data(self.cold_connection(), section_id)
    }

    /// Everything the old-versus-new sections map draws: each retired section
    /// with its line, every catalogue row, and the pairs between them.
    pub fn retired_map_data(&self) -> crate::FfiRetiredMapData {
        (*pooled::retired_map_data(self.cold_connection())).clone()
    }

    /// Bring the stored ground pairs level with the catalogue, the work the
    /// background worker does, and say how many passes wrote. The pairs land
    /// in this engine's library, so an install that moves meanwhile never
    /// refuses them.
    #[doc(hidden)]
    pub fn level_retired_pairs(&self) -> rusqlite::Result<usize> {
        crate::persistence::sections::retired_map::level_at(
            crate::persistence::HELD_ENGINE,
            &self.db_path,
        )
    }

    /// The section detail reads that need lap times, so the caller runs this
    /// once the missing time streams have been fetched.
    ///
    /// Every read here answers one sport and one range, so the calendar, the
    /// lap list, the chart and the summary describe the same efforts. The
    /// delta curves come only once held, as the screen's own read serves them.
    pub fn section_detail_performance(
        &self,
        section_id: &str,
        time_range_days: u32,
        sport_filter: Option<&str>,
        highlight_activity_id: Option<&str>,
    ) -> crate::FfiSectionPerformanceData {
        pooled::section_detail_performance(
            self.cold_connection(),
            section_id,
            time_range_days,
            sport_filter,
            highlight_activity_id,
            crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
        )
    }

    /// Everything the route detail screen paints with that one sport and one
    /// range do not change.
    pub fn route_detail_data(&self, group_id: &str) -> crate::FfiRouteDetailData {
        pooled::route_detail_data(self.cold_connection(), group_id)
    }

    /// The route detail reads that answer one sport and one range, in the
    /// section performance read's shape and by its arithmetic. The delta
    /// curves come only once held, as the screen's own read serves them.
    pub fn route_detail_performance(
        &self,
        group_id: &str,
        time_range_days: u32,
        sport_filter: Option<&str>,
        highlight_activity_id: Option<&str>,
    ) -> crate::FfiSectionPerformanceData {
        pooled::route_detail_performance(
            self.cold_connection(),
            group_id,
            time_range_days,
            sport_filter,
            highlight_activity_id,
            crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
        )
    }

    /// One card's preview track, from the cached signature.
    ///
    /// The same line [`startup_data`] hands the first cards, so a card further
    /// down the feed draws from a hundred points rather than reading and
    /// boxing the four thousand of the stored track. `None` for an activity
    /// with no signature or an empty one: there is nothing to draw.
    pub fn preview_track(&self, activity_id: &str) -> Option<crate::FfiPreviewTrack> {
        pooled::preview_track(self.cold_connection(), activity_id)
    }

    /// The feed's first paint: the summary card and the preview tracks.
    ///
    /// Both are cheap, so this can run before the screen has anything to show.
    /// Preview tracks come from the cached route signatures rather than the
    /// full GPS track, which is a hundred points instead of four thousand.
    pub fn startup_data(
        &self,
        current_start: i64,
        current_end: i64,
        prev_start: i64,
        prev_end: i64,
        preview_activity_ids: &[String],
        remote_search: bool,
    ) -> crate::FfiStartupData {
        pooled::startup_data(
            self.cold_connection(),
            current_start,
            current_end,
            prev_start,
            prev_end,
            preview_activity_ids,
            remote_search,
        )
    }

    /// Everything launch writes and reads on the engine once the library's
    /// identity is settled.
    ///
    /// Launch took five round trips through the binding for this, and every one
    /// of them is a place a sync page write can hold first paint behind the
    /// write lock. The write goes first, so the stats come back from a library
    /// already carrying it.
    ///
    /// `heatmap_tiles_path` is the path when the athlete has heatmap tiles on
    /// and `None` when they do not, and the engine's copy goes with a clear or
    /// a reopen, which is why launch sets it every time.
    ///
    /// `held_ids` are the activity ids the phone keeps pictures and saved
    /// cameras for. The stats name the ones no stored activity has, so a
    /// removal made while the app was closed is swept without handing every
    /// stored id across the boundary.
    pub fn launch_data(
        &mut self,
        heatmap_tiles_path: Option<String>,
        held_ids: &[String],
    ) -> Result<crate::persistence::PersistentEngineStats, crate::error::VeloqError> {
        match heatmap_tiles_path {
            Some(path) => self.set_heatmap_tiles_path(path),
            None => self.clear_heatmap_tiles_path(),
        }
        let mut stats = self.stats()?;
        stats.unstored_candidate_ids = crate::persistence::ids_not_stored(&self.db, held_ids)?;
        Ok(stats)
    }

    /// Everything the home-screen widget snapshot is composed from.
    ///
    /// The latest activity is picked here rather than by handing every metric
    /// row across the boundary for the widget writer to scan.
    pub fn widget_snapshot_data(
        &self,
        current_start: i64,
        current_end: i64,
        prev_start: i64,
        prev_end: i64,
        sparkline_days: u32,
        max_gps_points: u32,
    ) -> crate::FfiWidgetSnapshotData {
        pooled::widget_snapshot_data(
            self.cold_connection(),
            current_start,
            current_end,
            prev_start,
            prev_end,
            sparkline_days,
            max_gps_points,
        )
    }

    /// Everything the Best Efforts screen paints with over one period. The
    /// app reads it through the pool, and this is the same read on the
    /// engine's connection.
    pub fn best_efforts_data(
        &self,
        days: i64,
        clock: crate::clock::Clock,
    ) -> rusqlite::Result<crate::FfiBestEffortsData> {
        pooled::best_efforts_data(self.cold_connection(), days, clock)
    }

    /// Judge the stored best efforts against what the athlete has seen, as the
    /// sync job does once it has stored curves.
    pub(crate) fn refresh_best_efforts_seen(
        &self,
        clock: crate::clock::Clock,
    ) -> rusqlite::Result<()> {
        crate::persistence::fitness::bests_seen::refresh(&self.db, clock)
    }

    /// Give the demo library a prior visit and judge it, so the page shows new
    /// bests. Run once the demo curves are stored.
    pub fn seed_demo_best_efforts_seen(&self, clock: crate::clock::Clock) -> rusqlite::Result<()> {
        crate::persistence::fitness::bests_seen::seed_demo_prior(&self.db, clock)
    }

    /// Begin a visit to the Best Efforts page: what is new is highlighted for
    /// this visit and counts as seen afterwards.
    pub fn begin_best_efforts_visit(&self, now: i64) -> rusqlite::Result<()> {
        // What a writer left unjudged is new or not before the visit shows it.
        self.settle_best_efforts_judgement();
        crate::persistence::fitness::bests_seen::begin_visit(&self.db, now)
    }

    /// Everything the fitness tab paints with that stays fixed while it is
    /// mounted, as of `today`, its range-led parts over each of `span_days`
    /// and its calendar parts over `windows`. The app reads it through the
    /// pool, and this is the same read on the engine's connection.
    pub fn fitness_screen_data(
        &self,
        today: &str,
        span_days: &[u32],
        windows: &crate::FfiFitnessScreenWindows,
    ) -> rusqlite::Result<crate::FfiFitnessScreenData> {
        pooled::fitness_screen_data(self.cold_connection(), today, span_days, windows)
    }

    /// Everything the map tab paints with: the engine total, the sport types
    /// the filter chips offer, and the activities inside the window.
    ///
    /// The app reads this through the pool, off the engine lock. This method
    /// is the same query on the write connection, for a caller that already
    /// holds the engine and for the tests that seed one.
    pub fn map_screen_data(
        &self,
        filter: &crate::FfiMapFilter,
        route_lines: bool,
        sections: bool,
    ) -> crate::FfiMapScreenData {
        // The write connection asks for the chips rather than taking them off
        // the read cache: a caller here may be part-way through a write, and
        // the cache only ever holds what is committed.
        let chips = pooled::available_sport_types(&self.db);
        pooled::screen_data(
            &self.db,
            filter,
            pooled::MapLayers {
                route_lines: route_lines.then_some(None),
                sections: sections.then_some(None),
                heatmap_follows_filter: true,
            },
            chips,
        )
    }

    /// Activities inside a date window.
    pub fn map_activities_filtered(
        &self,
        start_date: i64,
        end_date: i64,
    ) -> Vec<crate::persistence::MapActivityComplete> {
        pooled::map_activities_filtered(&self.db, start_date, end_date)
    }
}
