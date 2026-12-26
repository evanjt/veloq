//! Reading the engine side of the snapshot off the database and writing the stored row.

use super::*;

// ============================================================================
// Reading and writing
// ============================================================================

/// The strength window in the wall-clock seconds an activity's date is
/// recorded in: today and the 29 days before it, as the strength screen
/// bounds its 30 days.
pub fn strength_bounds(now_wall_seconds: i64) -> (i64, i64) {
    trailing_days_bounds(now_wall_seconds, STRENGTH_WINDOW_DAYS)
}

/// The engine's side of the snapshot, read off `conn` for the week `clock` falls in.
pub fn data_from(conn: &rusqlite::Connection, clock: Clock) -> FfiWidgetSnapshotData {
    let (current_start, current_end, prev_start, prev_end) = week_bounds(clock.now_wall_seconds);
    let (strength_start, strength_end) = strength_bounds(clock.now_wall_seconds);
    FfiWidgetSnapshotData {
        strength_last30: crate::objects::strength::widget_strength_window(
            conn,
            strength_start,
            strength_end,
        )
        .unwrap_or_default(),
        athlete_sex: athlete_sex(conn),
        form_as_percent: crate::persistence::wellness::reads_form_as_percent(conn),
        // The lines cover a year, but a ramp rate older than six weeks is not today's.
        ramp_rate: crate::persistence::wellness::pooled::latest_ramp_rate_to(
            conn,
            FORM_HISTORY_DAYS,
            &crate::persistence::wellness::today_iso(),
        ),
        ..crate::persistence::screens::pooled::widget_snapshot_data(
            conn,
            current_start,
            current_end,
            prev_start,
            prev_end,
            crate::persistence::summary_card_choice::LONGEST_PERIOD_DAYS,
            ROUTE_OUTLINE_MAX_POINTS as u32,
        )
    }
}

/// The athlete's sex as the resolved profile answers it, or none when no
/// profile gives one.
pub(super) fn athlete_sex(conn: &rusqlite::Connection) -> Option<String> {
    crate::persistence::profile::athlete_profile(conn)?.sex
}

/// The library's snapshot data: `data_from`, less the wellness readings no
/// connected source serves (HRV, RHR and weight) when none does, so a
/// files-only library does not draw figures it never brought. Fitness, form
/// and the ramp rate are not wellness readings and stay. A sample library is
/// composed from `data_from` directly and keeps its wellness.
pub(super) fn library_data_from(
    conn: &rusqlite::Connection,
    clock: Clock,
) -> FfiWidgetSnapshotData {
    let mut data = data_from(conn, clock);
    let serves_wellness = crate::persistence::library_sources::wellness_source(conn)
        .map(|source| source.available)
        .unwrap_or(false);
    if !serves_wellness {
        if let Some(sparklines) = data.sparklines.as_mut() {
            sparklines.hrv.clear();
            sparklines.hrv_read.clear();
            sparklines.rhr.clear();
            sparklines.rhr_read.clear();
        }
        let wellness = std::mem::take(&mut data.summary.wellness);
        data.summary.wellness = WidgetWellnessSummary {
            hrv: None,
            hrv_trend: None,
            hrv_date: None,
            hrv_previous: None,
            hrv_previous_date: None,
            hrv_basis: None,
            rhr: None,
            rhr_trend: None,
            rhr_date: None,
            rhr_previous: None,
            rhr_previous_date: None,
            rhr_basis: None,
            weight: None,
            weight_trend: None,
            weight_date: None,
            weight_previous: None,
            weight_previous_date: None,
            weight_basis: None,
            ..wellness
        };
    }
    data
}

/// The snapshot as the file holds it.
pub fn snapshot_json(conn: &rusqlite::Connection, ctx: &FfiWidgetContext, clock: Clock) -> String {
    let ctx = with_stored_card_choice(conn, ctx);
    let mut snapshot = compose(&library_data_from(conn, clock), &ctx, clock);
    snapshot.garmin_check_wanted = crate::push::garmin_check::wanted_on(conn);
    snapshot.plan = compose_plan(conn, clock);
    serialise(&snapshot)
}

/// `ctx` with the summary card the athlete stored in place of the copy the
/// context carries, which is as old as the last time the app handed one over.
/// A widget placed with no choice of its own follows this card; a placement's
/// own pick is applied over it by the widget. With nothing stored, the
/// context's copy stands.
pub(super) fn with_stored_card_choice(
    conn: &rusqlite::Connection,
    ctx: &FfiWidgetContext,
) -> FfiWidgetContext {
    let mut ctx = ctx.clone();
    if let Some(choice) = crate::persistence::summary_card_choice::stored_choice(conn) {
        ctx.summary_card = Some(choice);
    }
    ctx
}

/// The snapshot as the file holds it, marked as being from the last sync: for
/// a refresh that redrew the widget from stored rows because its pull did not
/// land. The mark carries the time that sync finished, so the widget shows the
/// age of the numbers and not the age of the redraw.
pub fn snapshot_json_as_of_last_sync(
    conn: &rusqlite::Connection,
    ctx: &FfiWidgetContext,
    clock: Clock,
) -> String {
    let ctx = with_stored_card_choice(conn, ctx);
    let mut snapshot = compose(&library_data_from(conn, clock), &ctx, clock);
    snapshot.garmin_check_wanted = crate::push::garmin_check::wanted_on(conn);
    snapshot.plan = compose_plan(conn, clock);
    snapshot.data_as_of = last_sync_seconds(conn);
    snapshot.display.data_as_of_label = Some(translate(&ctx, "time.asOfLastSync").to_string());
    serialise(&snapshot)
}

/// The rows of a sample library, in the shapes the stores take them: what the
/// widgets draw while no account is signed in.
pub struct SampleLibrary {
    pub athlete_json: String,
    pub sport_settings_json: String,
    pub wellness: Vec<crate::persistence::wellness::WellnessRow>,
    /// Activity id, start time in seconds and the untyped body.
    pub activities: Vec<(String, i64, String)>,
    /// The strength sets, each under its activity id.
    pub exercise_sets: Vec<(String, crate::fit::FitExerciseSet)>,
}

/// The snapshot of a sample library, marked as one. The rows go into a scratch
/// database that is dropped with the call, so the athlete's own database is
/// neither read nor written and a later sign-in meets nothing left behind.
pub fn sample_snapshot_json(
    library: &SampleLibrary,
    ctx: &FfiWidgetContext,
    clock: Clock,
) -> rusqlite::Result<String> {
    let mut scratch = crate::persistence::PersistentEngine::in_memory()?;
    scratch.set_athlete_profile(&library.athlete_json)?;
    scratch.set_sport_settings(&library.sport_settings_json)?;
    scratch.upsert_wellness(&library.wellness)?;
    scratch.upsert_activity_bodies_with_metrics(&library.activities)?;
    let mut sessions: std::collections::BTreeMap<&str, Vec<crate::fit::FitExerciseSet>> =
        std::collections::BTreeMap::new();
    for (activity_id, set) in &library.exercise_sets {
        sessions.entry(activity_id).or_default().push(set.clone());
    }
    for (activity_id, sets) in &sessions {
        scratch.settle_exercise_sets(activity_id, sets, crate::persistence::Origin::INTERVALS)?;
    }
    let ctx = FfiWidgetContext {
        demo: true,
        ..ctx.clone()
    };
    Ok(serialise(&compose(
        &data_from(&scratch.db, clock),
        &ctx,
        clock,
    )))
}

pub(super) fn serialise(snapshot: &WidgetSnapshot) -> String {
    serde_json::to_string(snapshot).unwrap_or_default()
}

/// When the last clean sync finished, in seconds, or none when the library has
/// recorded none or the row does not parse.
pub(super) fn last_sync_seconds(conn: &rusqlite::Connection) -> Option<i64> {
    let stamp = crate::persistence::settings::setting_from(
        conn,
        crate::persistence::settings::settings_keys::SYNC_LAST_SUCCESS_AT,
    )
    .ok()??;
    chrono::DateTime::parse_from_rfc3339(&stamp)
        .ok()
        .map(|at| at.timestamp())
}

/// The context as the stored row holds it. Every map is written in key order,
/// so the same context always writes the same row.
pub fn context_row(ctx: &FfiWidgetContext) -> String {
    serde_json::to_value(ctx)
        .and_then(|row| serde_json::to_string(&row))
        .unwrap_or_default()
}

/// The context the app last stored, or none before it has stored one. A row
/// that no longer parses reads as none, so a caller leaves the file it has, and
/// so does a context for a sample library, whose file is the app's to write.
pub fn stored_context(conn: &rusqlite::Connection) -> Option<FfiWidgetContext> {
    let json = crate::persistence::settings::setting_from(
        conn,
        crate::persistence::settings::settings_keys::WIDGET_CONTEXT,
    )
    .ok()??;
    serde_json::from_str::<FfiWidgetContext>(&json)
        .ok()
        .filter(|ctx| !ctx.sample)
}

/// The snapshot for a caller with no JavaScript, from the stored context and
/// the device clock. None when the engine is not open or the app has never
/// stored a context, and then the widgets keep the file they have.
pub fn native_snapshot_json() -> Option<String> {
    crate::persistence::read_pool::with_read_conn(|conn| {
        let ctx = stored_context(conn)?;
        Some(snapshot_json(conn, &ctx, Clock::now()))
    })
    .flatten()
}

/// [`native_snapshot_json`], marked as being from the last sync.
pub fn native_snapshot_json_as_of_last_sync() -> Option<String> {
    crate::persistence::read_pool::with_read_conn(|conn| {
        let ctx = stored_context(conn)?;
        Some(snapshot_json_as_of_last_sync(conn, &ctx, Clock::now()))
    })
    .flatten()
}
