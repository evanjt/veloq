//! The strength methods: exercises, workouts, the live session, equipment and set corrections.

use super::*;

pub(in crate::remote::protocol) fn strength_exercise(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkExerciseAsk = params(ask)?;
    let detail = crate::persistence::screens::exercise_detail_data(
        conn,
        ask.exercise_category,
        ask.exercise_name_id,
    )
    .map_err(|error| error.to_string())?;
    to_result(&link_exercise(detail, athlete_unit(conn)?))
}

pub(in crate::remote::protocol) fn link_index_row(
    row: crate::persistence::screens::ExerciseIndexRow,
    unit: WeightUnit,
) -> FfiLinkExerciseIndexRow {
    let records = row.detail.records;
    FfiLinkExerciseIndexRow {
        exercise_category: row.category,
        exercise_name_id: row.name_id,
        exercise_name: row.name,
        primary_muscles: row.primary_muscles,
        secondary_muscles: row.secondary_muscles,
        sessions: row.sessions,
        first_done: row.first_done as f64,
        last_done: row.last_done as f64,
        best_set: records.best_set.map(|session| link_session(session, unit)),
        one_rep_max: records.one_rep_max.map(|record| link_record(record, unit)),
        best_volume: records.best_volume.map(|record| link_record(record, unit)),
        recent_one_rep_max: row
            .recent_one_rep_max
            .into_iter()
            .map(|record| link_record(record, unit))
            .collect(),
    }
}

pub(in crate::remote::protocol) fn strength_exercises(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    let unit = athlete_unit(conn)?;
    let rows = crate::persistence::screens::exercise_index_data(conn)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkExerciseIndex {
        weight_symbol: unit.symbol().to_string(),
        exercises: rows
            .into_iter()
            .map(|row| link_index_row(row, unit))
            .collect(),
    })
}

pub(in crate::remote::protocol) fn strength_muscle(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkMuscleAsk = params(ask)?;
    let detail =
        crate::objects::strength::muscle_detail_from(conn, &ask.activity_id, &ask.muscle_slug)
            .map_err(|error| error.to_string())?;
    to_result(&detail)
}

pub(in crate::remote::protocol) fn draft_set(
    set: &crate::persistence::strength_sessions::SessionSet,
    unit: WeightUnit,
) -> FfiLinkDraftSet {
    FfiLinkDraftSet {
        reps: set.reps.or(set.planned_reps),
        weight: set
            .weight_kg
            .or(set.planned_weight_kg)
            .map(|kg| entered_weight(kg, unit)),
        duration_secs: set.duration_secs.or(set.planned_duration_secs),
        side: set.side.clone(),
        warm_up: set.warm_up,
    }
}

pub(in crate::remote::protocol) fn last_time_sets(
    last: &crate::persistence::exercise_usage::LastTime,
    unit: WeightUnit,
) -> Vec<FfiLinkDraftSet> {
    last.sets
        .iter()
        .map(|set| FfiLinkDraftSet {
            reps: set.reps,
            weight: set.weight_kg.map(|kg| entered_weight(kg, unit)),
            duration_secs: set.duration_secs,
            side: None,
            warm_up: false,
        })
        .collect()
}

pub(in crate::remote::protocol) fn strength_picker(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkPickerAsk = params(ask)?;
    let data = crate::persistence::screens::exercise_picker_data(
        conn,
        &ask.equipment,
        ask.region.as_deref(),
        ask.muscle.as_deref(),
        &ask.query,
        ask.after_category.zip(ask.after_name),
        crate::ffi_types::int_from_wire(ask.now_wall_seconds),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkExercisePicker {
        weight_symbol: athlete_unit(conn)?.symbol().to_string(),
        rows: data.rows,
        equipment: data.equipment,
        muscles: data.muscles,
    })
}

pub(in crate::remote::protocol) fn strength_last_time(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkLastTimeAsk = params(ask)?;
    let last = crate::persistence::exercise_usage::last_time(
        conn,
        ask.category,
        ask.name,
        crate::ffi_types::int_from_wire(ask.now_wall_seconds),
    )
    .map_err(|error| error.to_string())?;
    let unit = athlete_unit(conn)?;
    to_result(&FfiLinkLastTimeAnswer {
        weight_symbol: unit.symbol().to_string(),
        last_time: last.map(|last| FfiLinkLastTime {
            days_ago: last.days_ago,
            sets: last_time_sets(&last, unit),
        }),
    })
}

pub(in crate::remote::protocol) fn strength_groups(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::persistence::{exercise_usage, strength_signature};
    let ask: FfiLinkGroupsAsk = params(ask)?;
    let now = crate::ffi_types::int_from_wire(ask.now_wall_seconds);
    let unit = athlete_unit(conn)?;
    let recent = strength_signature::recent(conn, strength_signature::RECENT_GROUP_LIMIT)
        .map_err(|error| error.to_string())?;
    let mut groups = Vec::with_capacity(recent.len());
    for group in recent {
        let mut exercises = Vec::new();
        for (category, name) in strength_signature::exercises_of(&group.signature) {
            let last = exercise_usage::last_time(conn, category, name, now)
                .map_err(|error| error.to_string())?;
            exercises.push(FfiLinkDraftExercise {
                category,
                name,
                group_no: None,
                rest_secs: None,
                sets: last
                    .map(|last| last_time_sets(&last, unit))
                    .unwrap_or_default(),
            });
        }
        groups.push(FfiLinkStrengthGroup {
            signature: group.signature,
            times: group.times,
            last_done: group.last_done as f64,
            latest_activity_id: group.latest_activity_id,
            muscles: group.muscles,
            equipment: group
                .equipment
                .iter()
                .map(|kind| kind.slug().to_string())
                .collect(),
            exercises,
        });
    }
    to_result(&FfiLinkStrengthGroups {
        weight_symbol: unit.symbol().to_string(),
        groups,
    })
}

pub(in crate::remote::protocol) fn strength_workouts(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    let workouts = crate::persistence::strength_saved::saved_workouts(conn)
        .map_err(|error| error.to_string())?
        .into_iter()
        .map(|row| FfiLinkWorkoutRow {
            id: row.id,
            name: row.name,
            exercise_count: row.exercise_count,
            set_count: row.set_count,
            last_used_at: row.last_used_at.map(|at| at as f64),
            created_at: row.created_at as f64,
        })
        .collect();
    to_result(&FfiLinkWorkouts { workouts })
}

pub(in crate::remote::protocol) fn strength_live(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    use crate::persistence::strength_live::read_live;
    let unit = crate::persistence::strength_sessions::athlete_weight_unit_on(conn)
        .map_err(|e| e.to_string())?;
    let live = read_live(conn).map_err(|error| error.to_string())?;
    let session = live
        .as_ref()
        .map(|session| crate::objects::strength_live::session_to_ffi(session, unit, conn))
        .transpose()
        .map_err(|error| error.to_string())?;
    let exercise_volumes = session
        .as_ref()
        .map(|session| {
            session
                .exercises
                .iter()
                .map(|exercise| exercise.volume)
                .collect()
        })
        .unwrap_or_default();
    let setup = crate::persistence::strength_equipment::read(conn).map_err(|e| e.to_string())?;
    to_result(&FfiLinkLiveAnswer {
        session,
        focus: live.map(|session| {
            crate::objects::strength_live::focus_to_ffi(session.focus_state(unit, &setup))
        }),
        weight_symbol: unit.symbol().to_string(),
        exercise_volumes,
    })
}

pub(in crate::remote::protocol) fn strength_workout(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkWorkoutAsk = params(ask)?;
    let found = crate::persistence::strength_saved::saved_workout_of(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    let unit = athlete_unit(conn)?;
    let workout = found.map(|session| FfiLinkWorkout {
        id: session.id,
        name: session.name.unwrap_or_default(),
        exercises: session
            .exercises
            .iter()
            .map(|exercise| FfiLinkDraftExercise {
                category: exercise.exercise_category,
                name: exercise.exercise_name,
                group_no: exercise.group_no,
                rest_secs: exercise.rest_secs,
                sets: exercise
                    .sets
                    .iter()
                    .map(|set| draft_set(set, unit))
                    .collect(),
            })
            .collect(),
        groups: session
            .groups
            .iter()
            .map(|group| FfiLinkDraftGroup {
                group_no: group.group_no,
                rest_secs: group.rest_secs,
            })
            .collect(),
    });
    to_result(&FfiLinkWorkoutAnswer {
        weight_symbol: unit.symbol().to_string(),
        workout,
    })
}

/// The engine's exercises and groups from the builder's.
pub(in crate::remote::protocol) fn session_parts(
    exercises: Vec<FfiLinkDraftExercise>,
    groups: Vec<FfiLinkDraftGroup>,
    unit: WeightUnit,
) -> (
    Vec<crate::persistence::strength_sessions::SessionExercise>,
    Vec<crate::persistence::strength_sessions::SessionGroup>,
) {
    use crate::persistence::strength_sessions::{SessionExercise, SessionGroup, SessionSet};
    let exercises = exercises
        .into_iter()
        .map(|exercise| SessionExercise {
            exercise_category: exercise.category,
            exercise_name: exercise.name,
            group_no: exercise.group_no,
            rest_secs: exercise.rest_secs,
            sets: exercise
                .sets
                .into_iter()
                .map(|set| SessionSet {
                    reps: set.reps,
                    weight_kg: set.weight.map(|entered| stored_weight_kg(entered, unit)),
                    duration_secs: set.duration_secs,
                    side: set.side,
                    warm_up: set.warm_up,
                    ..SessionSet::default()
                })
                .collect(),
        })
        .collect();
    let groups = groups
        .into_iter()
        .map(|group| SessionGroup {
            group_no: group.group_no,
            rest_secs: group.rest_secs,
        })
        .collect();
    (exercises, groups)
}

pub(in crate::remote::protocol) fn strength_equipment(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let unit = athlete_unit(conn)?;
    let stored =
        crate::persistence::strength_equipment::read(conn).map_err(|error| error.to_string())?;
    let setup = (stored != Default::default()).then(|| FfiLinkEquipment {
        bars: stored
            .bars
            .iter()
            .map(|bar| FfiLinkBar {
                kind: bar.kind,
                weight: entered_weight(bar.weight_kg, unit),
                count: bar.count,
            })
            .collect(),
        plates: stored
            .plates
            .iter()
            .map(|plate| FfiLinkPlate {
                weight: entered_weight(plate.weight_kg, unit),
                count: plate.count,
            })
            .collect(),
        fixed: stored
            .fixed
            .iter()
            .map(|piece| FfiLinkFixedPiece {
                kind: piece.kind,
                weight: entered_weight(piece.weight_kg, unit),
                count: piece.count,
            })
            .collect(),
    });
    to_result(&FfiLinkEquipmentAnswer {
        weight_symbol: unit.symbol().to_string(),
        setup,
    })
}

pub(in crate::remote::protocol) fn strength_set_equipment(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSetEquipmentAsk = params(ask)?;
    let setup = match &ask.document {
        Some(document) => {
            crate::persistence::export::strength::parse_equipment_setup_json(document)
                .map_err(|error| error.to_string())?
        }
        None => {
            let bars: Vec<_> = ask
                .bars
                .iter()
                .map(|b| (b.kind, b.weight, b.count))
                .collect();
            let plates: Vec<_> = ask.plates.iter().map(|p| (p.weight, p.count)).collect();
            let fixed: Vec<_> = ask
                .fixed
                .iter()
                .map(|f| (f.kind, f.weight, f.count))
                .collect();
            EquipmentSetup::from_entered(athlete_unit(&engine.db)?, &bars, &plates, &fixed)
        }
    };
    if let Some((at, why)) = crate::persistence::strength_equipment::refusal(&setup) {
        return Err(format!("{at}: {why}"));
    }
    crate::persistence::strength_equipment::replace(&engine.db, &setup)
        .map_err(|error| error.to_string())?;
    done(
        "strength",
        "equipment".to_string(),
        format!(
            "Set the equipment setup: {} bars, {} plate sizes, {} fixed weights",
            setup.bars.len(),
            setup.plates.len(),
            setup.fixed.len()
        ),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn strength_restore_workout(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkRestoreWorkoutAsk = params(ask)?;
    let unit = athlete_unit(&engine.db)?;
    let (exercises, groups) = session_parts(ask.exercises, ask.groups, unit);
    engine
        .restore_strength_workout(
            &ask.id,
            &ask.name,
            exercises,
            groups,
            ask.created_at as i64,
            ask.last_used_at.map(|at| at as i64),
        )
        .map_err(|error| error.to_string())?;
    done(
        "strength",
        ask.id,
        format!("Restored a strength workout called {}", ask.name.trim()),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn strength_save_workout(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSaveWorkoutAsk = params(ask)?;
    let unit = athlete_unit(&engine.db)?;
    let (exercises, groups) = session_parts(ask.exercises, ask.groups, unit);
    let now = crate::clock::Clock::now().now_seconds;
    let saved = engine
        .save_strength_draft(ask.id.as_deref(), &ask.name, exercises, groups, now)
        .map_err(|error| error.to_string())?;
    let name = saved.name.clone().unwrap_or_default();
    Ok(Written {
        result: to_result(&FfiLinkWorkoutSaved {
            id: saved.id.clone(),
        })?,
        moved: "strength",
        summary: format!("Saved strength workout {name}"),
        target_id: saved.id,
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn strength_live_edit(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLiveEditAsk = params(ask)?;
    let now = crate::clock::Clock::now().now_seconds;
    let outcome = crate::objects::strength_live::edit_session(engine, &ask.edit, now)
        .map_err(|error| error.to_string())?;
    let id = outcome.session.id.clone();
    Ok(Written {
        result: to_result(&outcome)?,
        moved: "strength",
        summary: format!("Changed the live strength session ({:?})", ask.edit.kind),
        target_id: id,
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn strength_correct_sets(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkCorrectSetsAsk = params(ask)?;
    let session = crate::objects::strength::correct_session(
        &engine.db,
        &ask.activity_id,
        &ask.set_orders,
        ask.category,
        ask.name,
    )
    .map_err(|error| error.to_string())?;
    Ok(Written {
        result: to_result(&session)?,
        moved: "strength",
        summary: format!("Changed the exercise on {} sets", ask.set_orders.len()),
        target_id: ask.activity_id,
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn strength_revert_sets(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkRevertSetsAsk = params(ask)?;
    let session =
        crate::objects::strength::revert_session(&engine.db, &ask.activity_id, &ask.set_orders)
            .map_err(|error| error.to_string())?;
    Ok(Written {
        result: to_result(&session)?,
        moved: "strength",
        summary: format!(
            "Put the watch's exercise back on {} sets",
            ask.set_orders.len()
        ),
        target_id: ask.activity_id,
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn strength_rename_workout(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkWorkoutRenameAsk = params(ask)?;
    engine
        .rename_strength_workout(&ask.id, &ask.name)
        .map_err(|error| error.to_string())?;
    done(
        "strength",
        ask.id,
        format!("Renamed a strength workout to {}", ask.name.trim()),
        Undo::not_kept(),
    )
}
