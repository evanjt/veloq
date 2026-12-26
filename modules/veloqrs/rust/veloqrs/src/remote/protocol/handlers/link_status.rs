use super::*;

pub(in crate::remote::protocol) fn link_screen(
    screen: crate::FfiStrengthScreenData,
    unit: WeightUnit,
) -> FfiLinkStrengthScreen {
    FfiLinkStrengthScreen {
        weight_symbol: unit.symbol().to_string(),
        summary: link_summary(screen.summary, unit),
        weekly: screen
            .weekly
            .into_iter()
            .map(|week| link_summary(week, unit))
            .collect(),
        progressions: screen.progressions,
        exercises: screen
            .exercises
            .into_iter()
            .map(|muscle| FfiLinkMuscleExercises {
                muscle_slug: muscle.muscle_slug,
                exercises: muscle
                    .exercises
                    .into_iter()
                    .map(|exercise| FfiLinkExerciseSummary {
                        exercise_name: exercise.exercise_name,
                        exercise_category: exercise.exercise_category,
                        exercise_name_id: exercise.exercise_name_id,
                        total_sets: exercise.total_sets,
                        total_reps: exercise.total_reps,
                        volume: display_weight(exercise.volume_kg, unit),
                        activity_count: exercise.activity_count,
                        is_primary: exercise.is_primary,
                    })
                    .collect(),
            })
            .collect(),
        owed_count: screen.owed_count,
    }
}

pub(in crate::remote::protocol) fn link_summary(
    summary: crate::FfiStrengthSummary,
    unit: WeightUnit,
) -> FfiLinkStrengthSummary {
    FfiLinkStrengthSummary {
        start_ts: summary.start_ts,
        muscle_volumes: summary
            .muscle_volumes
            .into_iter()
            .map(|muscle| FfiLinkMuscleVolume {
                slug: muscle.slug,
                primary_sets: muscle.primary_sets,
                secondary_sets: muscle.secondary_sets,
                weighted_sets: muscle.weighted_sets,
                total_reps: muscle.total_reps,
                volume: display_weight(muscle.volume_kg, unit),
                exercise_names: muscle.exercise_names,
                shade: muscle.shade,
            })
            .collect(),
        activity_count: summary.activity_count,
        total_sets: summary.total_sets,
        balance: summary.balance,
        max_weighted_sets: summary.max_weighted_sets,
        shade_ceilings: summary.shade_ceilings,
    }
}

pub(in crate::remote::protocol) fn link_session(
    session: crate::FfiExerciseHistorySession,
    unit: WeightUnit,
) -> FfiLinkExerciseSession {
    FfiLinkExerciseSession {
        activity_id: session.activity_id,
        activity_name: session.activity_name,
        date: session.date,
        best_set: FfiLinkBestSet {
            repetitions: session.best_set.repetitions,
            weight: session
                .best_set
                .weight_kg
                .map(|kg| display_weight(kg, unit)),
        },
        estimated_one_rep_max: session
            .estimated_one_rep_max_kg
            .map(|kg| display_weight(kg, unit)),
        sets: session
            .sets
            .into_iter()
            .map(|set| FfiLinkSessionSet {
                set_order: set.set_order,
                repetitions: set.repetitions,
                weight: set.weight_kg.map(|kg| display_weight(kg, unit)),
                duration_secs: set.duration_secs,
                estimated_one_rep_max: set
                    .estimated_one_rep_max_kg
                    .map(|kg| display_weight(kg, unit)),
            })
            .collect(),
        volume: display_weight(session.volume_kg, unit),
        set_count: session.set_count,
        set_best_set_record: session.set_best_set_record,
        set_one_rep_record: session.set_one_rep_record,
        set_volume_record: session.set_volume_record,
    }
}

pub(in crate::remote::protocol) fn link_record(
    record: crate::FfiExerciseRecord,
    unit: WeightUnit,
) -> FfiLinkExerciseRecord {
    FfiLinkExerciseRecord {
        activity_id: record.activity_id,
        date: record.date,
        value: display_weight(record.value, unit),
    }
}

pub(in crate::remote::protocol) fn link_exercise(
    detail: crate::FfiExerciseDetailData,
    unit: WeightUnit,
) -> FfiLinkExerciseDetail {
    FfiLinkExerciseDetail {
        weight_symbol: unit.symbol().to_string(),
        exercise_category: detail.exercise_category,
        exercise_name_id: detail.exercise_name_id,
        exercise_name: detail.exercise_name,
        sessions: detail
            .sessions
            .into_iter()
            .map(|session| link_session(session, unit))
            .collect(),
        records: FfiLinkExerciseRecords {
            best_set: detail
                .records
                .best_set
                .map(|session| link_session(session, unit)),
            one_rep_max: detail
                .records
                .one_rep_max
                .map(|record| link_record(record, unit)),
            best_volume: detail
                .records
                .best_volume
                .map(|record| link_record(record, unit)),
        },
    }
}

pub(in crate::remote::protocol) fn views_list(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    to_result(&FfiLinkViewList {
        views: crate::persistence::saved_views::list(conn)?,
    })
}

pub(in crate::remote::protocol) fn views_save(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewSaveAsk = params(ask)?;
    let now = crate::clock::Clock::now().now_seconds;
    let saved = crate::persistence::saved_views::save(&engine.db, &ask.name, &ask.address, now)?;
    let verb = if saved.replaced { "Replaced" } else { "Saved" };
    Ok(Written {
        result: to_result(&saved)?,
        moved: "views",
        summary: format!("{verb} the view {}", saved.view.name),
        target_id: saved.view.id.clone(),
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn views_rename(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewRenameAsk = params(ask)?;
    let now = crate::clock::Clock::now().now_seconds;
    let view = crate::persistence::saved_views::rename(&engine.db, &ask.id, &ask.name, now)?;
    Ok(Written {
        result: to_result(&view)?,
        moved: "views",
        summary: format!("Renamed a view to {}", view.name),
        target_id: ask.id,
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn views_reorder(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewReorderAsk = params(ask)?;
    crate::persistence::saved_views::reorder(&engine.db, &ask.ids)?;
    done(
        "views",
        String::new(),
        format!("Arranged {} views", ask.ids.len()),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn views_remove(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewRemoveAsk = params(ask)?;
    let name = crate::persistence::saved_views::remove(&engine.db, &ask.id)?;
    done(
        "views",
        ask.id,
        format!("Removed the view {name}"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn strength_delete_workout(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkWorkoutAsk = params(ask)?;
    let removed = engine
        .delete_strength_workout(&ask.id)
        .map_err(|error| error.to_string())?;
    done(
        "strength",
        ask.id,
        format!(
            "Deleted a strength workout of {} exercises and {} sets",
            removed.exercise_count, removed.set_count
        ),
        Undo::not_kept(),
    )
}

/// Every recording in the library, whichever account it queues to.
pub(in crate::remote::protocol) fn recordings_list(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let _: FfiLinkRecordingsAsk = params(ask)?;
    let recordings =
        crate::persistence::recordings::pooled::list(conn).map_err(|error| error.to_string())?;
    to_result(&FfiLinkRecordingsAnswer { recordings })
}

/// One recording. An id with no row answers `null`.
pub(in crate::remote::protocol) fn recordings_get(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkRecordingAsk = params(ask)?;
    let recording = crate::persistence::recordings::pooled::recording(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkRecordingAnswer { recording })
}

pub(in crate::remote::protocol) fn settings_get(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkSettingsAsk = params(ask)?;
    let mut answer = FfiLinkSettingsAnswer {
        values: Vec::new(),
        refused: Vec::new(),
    };
    for key in ask.keys {
        if !SETTING_KEYS.contains(&key.as_str()) {
            answer.refused.push(key);
            continue;
        }
        let value = crate::persistence::settings::setting_from(conn, &key)
            .map_err(|error| error.to_string())?;
        answer.values.push(FfiLinkSettingValue { key, value });
    }
    to_result(&answer)
}

pub(in crate::remote::protocol) fn settings_preferences(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    use crate::remote::preferences::{
        FfiLinkPreferences, MAP_PREFERENCES_KEY, NOTIFICATION_PREFERENCES_KEY, decode_maps,
        decode_notifications,
    };
    let stored = |key: &str| {
        crate::persistence::settings::setting_from(conn, key).map_err(|error| error.to_string())
    };
    to_result(&FfiLinkPreferences {
        maps: decode_maps(stored(MAP_PREFERENCES_KEY)?.as_deref()),
        summary_card: crate::persistence::summary_card_choice::read(conn).into(),
        notifications: decode_notifications(stored(NOTIFICATION_PREFERENCES_KEY)?.as_deref()),
    })
}

pub(in crate::remote::protocol) fn settings_profile(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    to_result(&crate::persistence::profile::athlete_profile_or_units(conn))
}

pub(in crate::remote::protocol) fn settings_thresholds(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    to_result(&crate::persistence::screens::thresholds_screen_data(conn))
}

pub(in crate::remote::protocol) fn settings_threshold_history(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkThresholdHistoryAsk = params(ask)?;
    let day = |day: &Option<String>| day.as_deref().map(iso_day).transpose();
    let (oldest, newest) = (day(&ask.oldest)?, day(&ask.newest)?);
    if let (Some(oldest), Some(newest)) = (oldest, newest)
        && newest < oldest
    {
        return Err(bad("the window ends before it starts"));
    }
    let today = iso_day(&crate::persistence::wellness::today_iso())?;
    to_result(&crate::persistence::threshold_history::threshold_history(
        conn,
        crate::persistence::threshold_history::Window::new(oldest, newest),
        today,
    ))
}

pub(in crate::remote::protocol) fn status_jobs_list(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    let data =
        crate::persistence::screens::jobs_list_data(conn).map_err(|error| error.to_string())?;
    to_result(&data)
}

pub(in crate::remote::protocol) fn status_cache(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    let data =
        crate::persistence::screens::cache_screen_data(conn).map_err(|error| error.to_string())?;
    to_result(&data)
}

pub(in crate::remote::protocol) fn status_library(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    let data =
        crate::persistence::screens::library_status(conn).map_err(|error| error.to_string())?;
    to_result(&data)
}

pub(in crate::remote::protocol) fn status_backup(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    let data =
        crate::persistence::screens::backup_screen_data(conn).map_err(|error| error.to_string())?;
    to_result(&data)
}

pub(in crate::remote::protocol) fn status_linked_devices(
    conn: &Connection,
    caller: &Caller,
    _ask: Value,
) -> Result<Value, String> {
    let devices = crate::persistence::linked_devices::list(
        conn,
        caller.connections,
        crate::remote::service::now(),
    )
    .map_err(|error| error.to_string())?;
    let this_browser = crate::persistence::linked_devices::id_of(conn, caller.browser)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkDevicesAnswer {
        devices,
        this_browser,
    })
}

/// The asking browser's own connections, newest first, at most the limit it
/// names and the history keeps. A browser that is not linked is refused.
pub(in crate::remote::protocol) fn status_connections(
    conn: &Connection,
    caller: &Caller,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkConnectionsAsk = params(ask)?;
    let Some(device) = crate::persistence::linked_devices::id_of(conn, caller.browser)
        .map_err(|error| error.to_string())?
    else {
        return Err(crate::remote::scope::NOT_LINKED.into());
    };
    let limit = ask
        .limit
        .unwrap_or(crate::persistence::linked_devices::CONNECTION_ROWS)
        .min(crate::persistence::linked_devices::CONNECTION_ROWS);
    let connections = crate::persistence::linked_devices::recent_connections(conn, &device, limit)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkConnectionsAnswer { connections })
}

pub(in crate::remote::protocol) fn status_coverage(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    to_result(&crate::net::sync::library_coverage_of(conn))
}

pub(in crate::remote::protocol) fn status_sync(
    _conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    to_result(&crate::net::sync::sync_status())
}
