use crate::error::{VeloqError, with_engine, with_engine_try, with_reader, with_reader_try};

pub(crate) fn with_week_bounds(mut params: crate::FfiInsightsParams) -> crate::FfiInsightsParams {
    let (current_start, current_end, prev_start, prev_end, chronic_start) =
        insights_week_bounds(crate::ffi_types::int_from_wire(params.current_end));
    params.current_start = current_start as f64;
    params.current_end = current_end as f64;
    params.prev_start = prev_start as f64;
    params.prev_end = prev_end as f64;
    params.chronic_start = chronic_start as f64;
    params
}

fn insights_week_bounds(now_wall_seconds: i64) -> (i64, i64, i64, i64, i64) {
    let (current_start, current_end, prev_start, prev_end) =
        crate::clock::week_bounds(now_wall_seconds);
    (
        current_start,
        current_end,
        prev_start,
        prev_end,
        prev_start - 28 * 86_400,
    )
}

fn week_plan_error(refusal: crate::persistence::week_plan::WeekPlanRefusal) -> VeloqError {
    use crate::persistence::week_plan::WeekPlanRefusal;
    match refusal {
        WeekPlanRefusal::WeekFull => VeloqError::WeekPlanFull,
        WeekPlanRefusal::Changed(id) => VeloqError::WeekPlanChanged { id },
        WeekPlanRefusal::PlanFull => VeloqError::Refused {
            msg: refusal.to_string(),
        },
        WeekPlanRefusal::Other(msg) => VeloqError::Refused { msg },
    }
}

#[derive(uniffi::Object)]
pub struct FitnessManager {
    pub(crate) _private: (),
}

#[cfg(test)]
impl FitnessManager {
    fn new() -> std::sync::Arc<Self> {
        std::sync::Arc::new(Self { _private: () })
    }
}

#[uniffi::export]
impl FitnessManager {
    /// A stored power curve, parsed, or `None` when that sport and window have
    /// never been fetched or the body will not parse. `None` means "ask for
    /// it", not "no data".
    ///
    /// The fetch time rides along with the curve rather than answering a second
    /// call, because a curve drawn offline says nothing about its own age and
    /// the screens that draw one already make an FFI hop per mount. The parse
    /// is here rather than in TypeScript because the body is the engine's and
    /// the caller is a chart drawing a frame.
    fn get_power_curve(
        &self,
        sport: String,
        days: f64,
    ) -> Result<Option<crate::persistence::curves::FfiPowerCurve>, VeloqError> {
        let days = crate::ffi_types::int_from_wire(days);
        let (_, curve) = with_reader_try(|conn| {
            crate::persistence::curves::pooled::power_curve_with_unserved(
                conn,
                &sport,
                days,
                crate::clock::Clock::now(),
            )
        })?;
        Ok(curve)
    }

    /// Everything the Best Efforts screen paints with over the last `days`
    /// days, or all time when `days` is 0. Off the engine lock, since it reads
    /// only committed rows.
    fn get_best_efforts_data(&self, days: f64) -> Result<crate::FfiBestEffortsData, VeloqError> {
        let days = crate::ffi_types::int_from_wire(days);
        let clock = crate::clock::Clock::now();
        // A best a writer left unjudged is judged before it is shown.
        crate::persistence::climb_bests::settle_before_read()?;
        with_reader_try(|conn| {
            crate::persistence::screens::pooled::best_efforts_data(conn, days, clock)
        })
    }

    /// A stored pace curve, parsed, keyed by sport, window and the gap flag,
    /// with the time it was fetched.
    fn get_pace_curve(
        &self,
        sport: String,
        days: f64,
        gap: bool,
    ) -> Result<Option<crate::persistence::curves::FfiPaceCurve>, VeloqError> {
        let days = crate::ffi_types::int_from_wire(days);
        let (_, curve) = with_reader_try(|conn| {
            crate::persistence::curves::pooled::pace_curve_with_unserved(
                conn,
                &sport,
                days,
                gap,
                crate::clock::Clock::now(),
            )
        })?;
        Ok(curve)
    }

    /// An activity's laps, or `None` if its body was never fetched or will not parse.
    fn get_activity_intervals(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::persistence::intervals::FfiActivityIntervals>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::intervals::activity_intervals(conn, &activity_id)
        })
    }

    /// The calendar events over an inclusive window, oldest first, each
    /// workout's steps walked into the lines a recording follows and the step
    /// bar the banner draws, zoned against the athlete's own settings.
    fn get_planned_events(
        &self,
        oldest_ts: f64,
        newest_ts: f64,
    ) -> Result<Vec<crate::persistence::calendar::FfiPlannedEvent>, VeloqError> {
        let oldest_ts = crate::ffi_types::int_from_wire(oldest_ts);
        let newest_ts = crate::ffi_types::int_from_wire(newest_ts);
        with_reader_try(|conn| {
            crate::persistence::calendar::pooled::planned_events(conn, oldest_ts, newest_ts)
        })
    }

    /// Make one write to the athlete's own week plan: add, edit, remove, move,
    /// fill or put lines back. Answers the lines it touched as they stood
    /// before and as they stand after, so an Undo restores the before. A write
    /// outside the rules is refused whole and changes nothing.
    fn change_week_plan(
        &self,
        command: crate::persistence::week_plan::WeekPlanCommand,
    ) -> Result<crate::persistence::week_plan::WeekPlanChange, VeloqError> {
        self.change_week_plan_all(vec![command])
    }

    /// Make a list of writes to the week plan as one change in one transaction:
    /// one refusal writes none. Answers every line they touched as it stood
    /// before and as it stands after, so one Undo puts them all back.
    fn change_week_plan_all(
        &self,
        commands: Vec<crate::persistence::week_plan::WeekPlanCommand>,
    ) -> Result<crate::persistence::week_plan::WeekPlanChange, VeloqError> {
        let now = crate::clock::Clock::now().now_seconds;
        with_engine(|engine| crate::persistence::week_plan::apply_all(&engine.db, commands, now))?
            .map_err(week_plan_error)
    }

    /// Undo a week plan change in one transaction. If any entry is not as the
    /// change left it, nothing is written and the entry is named.
    fn undo_week_plan(
        &self,
        change: crate::persistence::week_plan::WeekPlanChange,
    ) -> Result<crate::persistence::week_plan::WeekPlanChange, VeloqError> {
        let now = crate::clock::Clock::now().now_seconds;
        with_engine(|engine| crate::persistence::week_plan::undo(&engine.db, change, now))?
            .map_err(week_plan_error)
    }

    /// The athlete's lines for the week holding `week`, any day of it, each on
    /// a day of it or on none, in the order they were added.
    fn get_week_plan(
        &self,
        week: String,
    ) -> Result<Vec<crate::persistence::week_plan::WeekPlanLine>, VeloqError> {
        with_reader(|conn| crate::persistence::week_plan::list_week(conn, &week))?
            .map_err(|msg| VeloqError::Refused { msg })
    }

    /// One week, any day of it, as the Plan card draws it: Any day, then Monday
    /// to Sunday, each with its workouts and races and the activity that
    /// answered each.
    fn get_week_plan_screen(
        &self,
        week: String,
    ) -> Result<crate::persistence::week_plan::WeekPlanScreen, VeloqError> {
        with_reader(|conn| crate::persistence::week_plan::week_screen(conn, &week))?
            .map_err(|msg| VeloqError::Refused { msg })
    }

    /// One week of the plan in full, `week` any day of it, read against the
    /// athlete's `today`: planned beside done in its head, and the entries of
    /// any day and each day, the athlete's and the source's, with the
    /// activities that answered each.
    fn get_plan_week(
        &self,
        week: String,
        today: String,
    ) -> Result<crate::persistence::week_plan::PlanWeek, VeloqError> {
        with_reader(|conn| crate::persistence::week_plan::plan_week(conn, &week, &today))?
            .map_err(|msg| VeloqError::Refused { msg })
    }

    /// `count` weeks from the one holding `from` as rows, read against the
    /// athlete's `today`, with the next race, the first week held and the last
    /// one planned.
    fn get_plan_weeks(
        &self,
        from: String,
        count: u32,
        today: String,
    ) -> Result<crate::persistence::week_plan::PlanWeeks, VeloqError> {
        with_reader(|conn| crate::persistence::week_plan::plan_weeks(conn, &from, count, &today))?
            .map_err(|msg| VeloqError::Refused { msg })
    }

    /// The steps `text` reads as for `sport`, as a saved line with those words
    /// would answer them, empty when the line stays text. Writes nothing.
    fn read_week_plan_steps(
        &self,
        sport: String,
        text: String,
    ) -> Result<Vec<crate::persistence::week_plan::WeekPlanStep>, VeloqError> {
        with_reader(|conn| crate::persistence::week_plan::read_text_steps(conn, &sport, &text))
    }

    /// What filling the week holding `week` from the week holding `from_week`
    /// would add, both any day of their week, from its lines or its
    /// activities as `source` says. Writes nothing.
    fn week_plan_fill(
        &self,
        week: String,
        from_week: String,
        source: Option<crate::persistence::week_plan::WeekPlanSource>,
    ) -> Result<crate::persistence::week_plan::WeekPlanFill, VeloqError> {
        with_reader(|conn| {
            crate::persistence::week_plan::fill_preview(conn, &week, &from_week, source)
        })?
        .map_err(|msg| VeloqError::Refused { msg })
    }

    /// The weeks before the one holding `week` that a fill can copy from,
    /// newest first, each with the lines planned and the activities done.
    fn week_plan_fill_weeks(
        &self,
        week: String,
    ) -> Result<Vec<crate::persistence::week_plan::WeekPlanFillWeek>, VeloqError> {
        with_reader(|conn| crate::persistence::week_plan::fill_weeks(conn, &week))?
            .map_err(|msg| VeloqError::Refused { msg })
    }

    /// Zone time over the chosen sport families, none meaning every sport.
    fn get_zone_distribution(
        &self,
        families: Vec<String>,
        zone_type: String,
        start_ts: f64,
        end_ts: f64,
    ) -> Result<crate::FfiZoneDistribution, VeloqError> {
        let start_ts = crate::ffi_types::int_from_wire(start_ts);
        let end_ts = crate::ffi_types::int_from_wire(end_ts);
        with_reader(|conn| {
            crate::persistence::screens::pooled::family_zone_distribution(
                conn, &families, &zone_type, start_ts, end_ts,
            )
        })
    }

    /// Everything the fitness tab paints with that stays fixed while it is
    /// mounted: the cycling eFTP trend over the chart's three months with the
    /// activities that moved it, and the last stored running and swimming
    /// critical speeds, with the decoupling ride of each of `span_days` and
    /// the activities of the longest, and the calendar, the weekly card's
    /// every range and the year comparison over `windows`. Off the engine
    /// lock, since it reads only committed rows. Stale when the `activities`
    /// event fires.
    fn get_fitness_screen_data(
        &self,
        span_days: Vec<u32>,
        windows: crate::FfiFitnessScreenWindows,
    ) -> Result<crate::FfiFitnessScreenData, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::screens::pooled::fitness_screen_data(
                conn,
                &crate::persistence::wellness::today_iso(),
                &span_days,
                &windows,
            )
        })
    }

    fn get_summary_card_data(
        &self,
        now_wall_seconds: f64,
    ) -> Result<crate::FfiSummaryCardData, VeloqError> {
        let (current_start, current_end, prev_start, prev_end) =
            crate::clock::week_bounds(crate::ffi_types::int_from_wire(now_wall_seconds));
        with_reader(|conn| {
            crate::persistence::screens::pooled::summary_card(
                conn,
                current_start,
                current_end,
                prev_start,
                prev_end,
            )
        })
    }

    /// Recorded activity load per local day over an inclusive window of
    /// wall-clock timestamps, oldest first. A day with activities and no load
    /// reads `Unavailable`, one with only some `Partial`; days with no
    /// activities are absent.
    fn get_daily_activity_loads(
        &self,
        start_ts: f64,
        end_ts: f64,
    ) -> Result<Vec<crate::FfiDayLoad>, VeloqError> {
        let start_ts = crate::ffi_types::int_from_wire(start_ts);
        let end_ts = crate::ffi_types::int_from_wire(end_ts);
        with_reader(|conn| {
            crate::persistence::fitness::derivations::pooled::daily_activity_loads(
                conn, start_ts, end_ts,
            )
        })
    }

    /// Begin a visit to the Best Efforts page. The bests that are new since the
    /// last visit are marked in the reads that follow, and the next visit
    /// finds none marked. One row write.
    fn begin_best_efforts_visit(&self) -> Result<(), VeloqError> {
        let now = crate::clock::Clock::now().now_seconds;
        with_engine_try(|e| e.begin_best_efforts_visit(now))
    }

    /// Give the demo library a prior Best Efforts visit and judge it, so a
    /// demo visit shows new bests. Call after the demo curves are stored.
    fn seed_demo_best_efforts_seen(&self) -> Result<(), VeloqError> {
        let clock = crate::clock::Clock::now();
        with_engine_try(|e| e.seed_demo_best_efforts_seen(clock))
    }

    /// Sync a batch of wellness rows from the intervals.icu API into SQLite.
    /// Idempotent on `date`; call whenever the TS wellness query refreshes.
    fn upsert_wellness(
        &self,
        rows: Vec<crate::persistence::wellness::WellnessRow>,
    ) -> Result<(), VeloqError> {
        with_engine_try(|e| e.upsert_wellness(&rows))
    }

    /// Compose one read of the health platform `source`'s vitals into days and
    /// store them, on a worker thread: a night is filed on the day it ends,
    /// sleep two sources recorded counts once, and a day keeps the zone it was
    /// first cut by. The types the read covered clear the platform's stored
    /// figure a covered day no longer holds. Resolves to the watermark and the zones the reader holds
    /// next, each absent where the held one stays. A failed write rejects, so
    /// the reader moves neither.
    async fn store_health_platform_readings(
        &self,
        source: crate::persistence::library_sources::FfiSourceKind,
        readings: crate::persistence::wellness_days::HealthPlatformReadings,
    ) -> Result<crate::persistence::wellness_days::HealthPlatformStored, VeloqError> {
        let stored = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                with_engine_try(|e| e.store_health_platform_readings(source, &readings))
            })
            .await
            .map_err(|e| VeloqError::database(format!("The wellness write thread died: {e}")))??;
        // One announcement for the write, and none when it changed no day, so
        // a screen refreshes exactly when what it shows moved.
        if !stored.changed.is_empty() {
            crate::observer::notify(crate::observer::Announcement::BodyStored {
                kind: "wellness".to_string(),
                activity_id: String::new(),
            });
        }
        Ok(stored)
    }

    /// Stored wellness days over an inclusive date window, oldest first, with
    /// whether the window was pulled at all.
    /// Typed: every field the wellness and fitness screens render, so nothing
    /// parses a body to draw a chart, and a chart with no days can say whether
    /// they were never downloaded.
    fn get_wellness_days(
        &self,
        oldest: String,
        newest: String,
    ) -> Result<crate::FfiWellnessDays, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::wellness::pooled::days_with_coverage(conn, &oldest, &newest)
        })
    }

    /// Sparkline arrays (fitness/fatigue/form/hrv/rhr) over the trailing
    /// `days` window. Returns `None` until wellness has been synced at
    /// least once. Replaces the 5 parallel useMemo passes in
    /// `useSummaryCardData.ts` - TS is now a thin pass-through.
    fn get_wellness_sparklines(
        &self,
        days: u32,
    ) -> Result<Option<crate::FfiWellnessSparklines>, VeloqError> {
        with_reader_try(|conn| {
            crate::persistence::wellness::pooled::sparklines_to(
                conn,
                days,
                &crate::persistence::wellness::today_iso(),
            )
        })
    }

    /// Batch insights data: combines period stats, trends, recent PRs
    /// and the section and strength tail. Reduces the Insights hook to a single
    /// round-trip.
    ///
    /// Read through the pool, so opening the tab while a sync page commits does
    /// not wait out the write. What the engine path answers from memory is the
    /// section list, which is loaded from the rows this reads. The
    /// metrics load that replaces the memory tier is 2.5 ms on a
    /// 1,598-activity library against a 100 ms mount budget
    /// (`tests/insights_pool_cost.rs`).
    fn get_insights_data(
        &self,
        params: crate::FfiInsightsParams,
    ) -> Result<crate::FfiInsightsData, VeloqError> {
        let params = with_week_bounds(params);
        with_reader(|conn| crate::persistence::screens::pooled::insights_data(conn, &params))
    }

    /// The feed's first paint: the summary card and the GPS preview tracks.
    /// `params.current_end` supplies wall-clock now; the rest of the insights
    /// bundle is fetched by the insights tab when it opens, not here.
    ///
    /// Read on a worker thread, off the engine lock: the feed's first paint is
    /// committed rows and nothing the engine holds in memory, so a sync page
    /// mid-transaction does not hold the first screen, and the JS thread keeps
    /// drawing while it runs.
    async fn get_startup_data(
        &self,
        params: crate::FfiInsightsParams,
        preview_activity_ids: Vec<String>,
    ) -> Result<crate::FfiStartupData, VeloqError> {
        let params = with_week_bounds(params);
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                let install = crate::persistence::engine_install();
                let remote_search = crate::net::sync::SYNC_SERVICE.remote_search_offered();
                let (data, refilled) = with_reader(|conn| {
                    crate::persistence::screens::pooled::startup_data_refilling(
                        conn,
                        crate::ffi_types::int_from_wire(params.current_start),
                        crate::ffi_types::int_from_wire(params.current_end),
                        crate::ffi_types::int_from_wire(params.prev_start),
                        crate::ffi_types::int_from_wire(params.prev_end),
                        &preview_activity_ids,
                        remote_search,
                    )
                })?;
                crate::persistence::activities::persist_refilled_signatures(install, &refilled);
                Ok(data)
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))?
    }

    /// The home-screen widget snapshot, as the JSON the widgets read, composed
    /// from the engine's rows and the context the app hands over. The Android
    /// push worker composes the same file from the stored context, so there is
    /// one composer whichever process writes it.
    ///
    /// `now_seconds` stamps the snapshot and `now_wall_seconds` is the same
    /// moment on the zoneless wall clock activity dates are recorded in, which
    /// is what the week bounds and the relative dates are judged on.
    ///
    /// `sample` is the library the widgets draw while no account is signed in.
    /// With one, the snapshot is composed from it and marked as the sample,
    /// whatever the engine holds.
    fn compose_widget_snapshot(
        &self,
        ctx: crate::widget_snapshot::FfiWidgetContext,
        now_seconds: f64,
        now_wall_seconds: f64,
        sample: Option<crate::FfiSampleLibrary>,
    ) -> Result<String, VeloqError> {
        let now_seconds = crate::ffi_types::int_from_wire(now_seconds);
        let now_wall_seconds = crate::ffi_types::int_from_wire(now_wall_seconds);
        let clock = crate::clock::Clock {
            now_seconds,
            now_wall_seconds,
        };
        // A sample library is composed in a scratch database of its own, so the
        // athlete's database is neither read nor written and need not be open.
        if let Some(sample) = sample {
            // A sample's strength sessions carry the demo corpus's sets, the ones
            // the demo library settles its own strength sessions from.
            let exercise_sets = crate::strength::demo::sample_sets(
                sample.activities.iter().map(|r| r.activity_id.as_str()),
            );
            let library = crate::widget_snapshot::SampleLibrary {
                athlete_json: sample.athlete_json,
                sport_settings_json: sample.sport_settings_json,
                wellness: sample.wellness,
                activities: sample
                    .activities
                    .into_iter()
                    .map(|r| {
                        (
                            r.activity_id,
                            crate::ffi_types::int_from_wire(r.date),
                            r.raw,
                        )
                    })
                    .collect(),
                exercise_sets,
            };
            return crate::widget_snapshot::sample_snapshot_json(&library, &ctx, clock)
                .map_err(|e| VeloqError::database(format!("sample widget snapshot: {e}")));
        }
        // Off the engine lock: every read behind this is committed rows. The
        // writer runs on every background transition and every settled sync,
        // which is exactly when the lock is held by the sync itself.
        with_reader(|conn| crate::widget_snapshot::snapshot_json(conn, &ctx, clock))
    }

    /// Store the widget context, so a push handler with no JavaScript can
    /// compose the snapshot the app would. Answers whether anything was
    /// written.
    ///
    /// The app hands it over on every refresh, so the comparison is read off
    /// the pool first and the engine lock is taken only for a context that
    /// changed, which is a locale, a unit or a setting and not a sync.
    fn set_widget_context(
        &self,
        ctx: crate::widget_snapshot::FfiWidgetContext,
    ) -> Result<bool, VeloqError> {
        let context_json = crate::widget_snapshot::context_row(&ctx);
        let held = with_reader(|conn| {
            crate::persistence::settings::setting_from(
                conn,
                crate::persistence::settings::settings_keys::WIDGET_CONTEXT,
            )
            .ok()
            .flatten()
        })?;
        if held.as_deref() == Some(context_json.as_str()) {
            return Ok(false);
        }
        with_engine_try(|e| e.set_widget_context(&ctx))
    }
}

#[cfg(test)]
impl FitnessManager {}

#[cfg(test)]
#[path = "tests/fitness_pooled.rs"]
mod fitness_pooled_tests;

#[cfg(test)]
#[path = "tests/fitness_week_bounds.rs"]
mod fitness_week_bounds_tests;

#[cfg(test)]
#[path = "tests/fitness_widget_context.rs"]
mod fitness_widget_context_tests;
