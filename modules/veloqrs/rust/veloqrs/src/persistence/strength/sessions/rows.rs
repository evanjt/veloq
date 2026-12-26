//! A session as its stored rows, written whole and read back.

use super::*;

pub(super) fn write_session(conn: &Connection, session: &StrengthSession) -> SqlResult<()> {
    // Every stored set has a key, whichever path made the session. The rule is
    // the one the live edits apply, so a later keying of the same sets agrees.
    let keyed;
    let session = if session.keys_given() {
        session
    } else {
        keyed = {
            let mut copy = session.clone();
            copy.key_sets();
            copy
        };
        &keyed
    };
    let id = session.id.as_str();
    for table in SESSION_TABLES[1..]
        .iter()
        .filter(|table| **table != HEART_RATE_TABLE && **table != PRESS_TABLE)
    {
        conn.execute(&format!("DELETE FROM {table} WHERE session_id = ?1"), [id])?;
    }
    // An upsert rather than a replace, so a column the session does not carry,
    // such as a replacement its file owes, survives a save.
    conn.execute(
        "INSERT INTO strength_sessions
         (id, kind, name, activity_key, intervals_id, started_at, ended_at,
          last_used_at, created_at, current_exercise, current_set, rest_started_at, notes,
          rest_target_secs, paired_event_id, line_id, next_set_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind, name = excluded.name, activity_key = excluded.activity_key,
          intervals_id = excluded.intervals_id, started_at = excluded.started_at,
          ended_at = excluded.ended_at, last_used_at = excluded.last_used_at,
          created_at = excluded.created_at, current_exercise = excluded.current_exercise,
          current_set = excluded.current_set, rest_started_at = excluded.rest_started_at,
          notes = excluded.notes, rest_target_secs = excluded.rest_target_secs,
          paired_event_id = excluded.paired_event_id, line_id = excluded.line_id,
          next_set_key = excluded.next_set_key",
        params![
            id,
            session.kind.as_str(),
            session.name,
            session.activity_key,
            session.intervals_id,
            session.started_at,
            session.ended_at,
            session.last_used_at,
            session.created_at,
            session.current_exercise,
            session.current_set,
            session.rest_started_at,
            (!session.notes.is_empty()).then(|| session.notes.join("\n")),
            session.rest_target_secs,
            session.paired_event_id,
            session.line_id,
            session.next_set_key,
        ],
    )?;
    let mut exercise_stmt = conn.prepare(
        "INSERT INTO strength_session_exercises
         (session_id, position, exercise_category, exercise_name, group_no, rest_secs)
         VALUES (?, ?, ?, ?, ?, ?)",
    )?;
    let mut set_stmt = conn.prepare(
        "INSERT INTO strength_session_sets
         (session_id, exercise_position, set_index, reps, weight_kg, duration_secs, side,
          warm_up, planned_reps, planned_weight_kg, planned_duration_secs, done, done_at,
          from_watch_file, set_key, done_edited_at, reps_edited_at, weight_edited_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )?;
    for (position, exercise) in session.exercises.iter().enumerate() {
        exercise_stmt.execute(params![
            id,
            position as i64,
            exercise.exercise_category,
            exercise.exercise_name,
            exercise.group_no,
            exercise.rest_secs,
        ])?;
        for (index, set) in exercise.sets.iter().enumerate() {
            set_stmt.execute(params![
                id,
                position as i64,
                index as i64,
                set.reps,
                set.weight_kg,
                set.duration_secs,
                set.side,
                set.warm_up,
                set.planned_reps,
                set.planned_weight_kg,
                set.planned_duration_secs,
                set.done,
                set.done_at,
                set.from_watch_file,
                set.key,
                set.done_edited_at,
                set.reps_edited_at,
                set.weight_edited_at,
            ])?;
        }
    }
    let mut group_stmt = conn.prepare(
        "INSERT OR REPLACE INTO strength_session_groups (session_id, group_no, rest_secs)
         VALUES (?, ?, ?)",
    )?;
    for group in &session.groups {
        group_stmt.execute(params![id, group.group_no, group.rest_secs])?;
    }
    let mut rest_stmt = conn.prepare(
        "INSERT INTO strength_session_rests (session_id, seq, started_at, duration_secs)
         VALUES (?, ?, ?, ?)",
    )?;
    for (seq, rest) in session.rests.iter().enumerate() {
        rest_stmt.execute(params![id, seq as i64, rest.started_at, rest.duration_secs])?;
    }
    Ok(())
}

pub(crate) fn read_session(conn: &Connection, id: &str) -> SqlResult<Option<StrengthSession>> {
    let head = conn
        .query_row(
            "SELECT kind, name, activity_key, intervals_id, started_at, ended_at,
                    last_used_at, created_at, current_exercise, current_set,
                    rest_started_at, notes, rest_target_secs, paired_event_id, line_id,
                    next_set_key
             FROM strength_sessions WHERE id = ?1",
            [id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                    row.get::<_, Option<i64>>(5)?,
                    row.get::<_, Option<i64>>(6)?,
                    row.get::<_, i64>(7)?,
                    row.get::<_, Option<u32>>(8)?,
                    row.get::<_, Option<u32>>(9)?,
                    row.get::<_, Option<i64>>(10)?,
                    row.get::<_, Option<String>>(11)?,
                    row.get::<_, Option<u32>>(12)?,
                    row.get::<_, Option<i64>>(13)?,
                    row.get::<_, Option<String>>(14)?,
                    row.get::<_, u32>(15)?,
                ))
            },
        )
        .optional()?;
    let Some((
        kind,
        name,
        activity_key,
        intervals_id,
        started_at,
        ended_at,
        last_used_at,
        created_at,
        current_exercise,
        current_set,
        rest_started_at,
        notes,
        rest_target_secs,
        paired_event_id,
        line_id,
        next_set_key,
    )) = head
    else {
        return Ok(None);
    };
    let kind = SessionKind::parse(&kind).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            0,
            rusqlite::types::Type::Text,
            format!("unknown session kind {kind:?}").into(),
        )
    })?;

    let mut exercises: Vec<SessionExercise> = conn
        .prepare(
            "SELECT exercise_category, exercise_name, group_no, rest_secs
             FROM strength_session_exercises WHERE session_id = ?1 ORDER BY position",
        )?
        .query_map([id], |row| {
            Ok(SessionExercise {
                exercise_category: row.get(0)?,
                exercise_name: row.get(1)?,
                group_no: row.get(2)?,
                rest_secs: row.get(3)?,
                sets: Vec::new(),
            })
        })?
        .collect::<SqlResult<_>>()?;
    let mut set_stmt = conn.prepare(
        "SELECT exercise_position, reps, weight_kg, duration_secs, side, warm_up,
                planned_reps, planned_weight_kg, planned_duration_secs, done, done_at,
                from_watch_file, set_key, done_edited_at, reps_edited_at, weight_edited_at
         FROM strength_session_sets WHERE session_id = ?1
         ORDER BY exercise_position, set_index",
    )?;
    let sets = set_stmt.query_map([id], |row| {
        Ok((
            row.get::<_, i64>(0)? as usize,
            SessionSet {
                reps: row.get(1)?,
                weight_kg: row.get(2)?,
                duration_secs: row.get(3)?,
                side: row.get(4)?,
                warm_up: row.get(5)?,
                planned_reps: row.get(6)?,
                planned_weight_kg: row.get(7)?,
                planned_duration_secs: row.get(8)?,
                done: row.get(9)?,
                done_at: row.get(10)?,
                from_watch_file: row.get(11)?,
                key: row.get(12)?,
                done_edited_at: row.get(13)?,
                reps_edited_at: row.get(14)?,
                weight_edited_at: row.get(15)?,
            },
        ))
    })?;
    for set in sets {
        let (position, set) = set?;
        if let Some(exercise) = exercises.get_mut(position) {
            exercise.sets.push(set);
        }
    }
    let groups = conn
        .prepare(
            "SELECT group_no, rest_secs FROM strength_session_groups
             WHERE session_id = ?1 ORDER BY group_no",
        )?
        .query_map([id], |row| {
            Ok(SessionGroup {
                group_no: row.get(0)?,
                rest_secs: row.get(1)?,
            })
        })?
        .collect::<SqlResult<_>>()?;
    let rests = conn
        .prepare(
            "SELECT started_at, duration_secs FROM strength_session_rests
             WHERE session_id = ?1 ORDER BY seq",
        )?
        .query_map([id], |row| {
            Ok(SessionRest {
                started_at: row.get(0)?,
                duration_secs: row.get(1)?,
            })
        })?
        .collect::<SqlResult<_>>()?;

    let heart_rate = conn
        .prepare(
            "SELECT at, bpm FROM strength_session_heart_rate
             WHERE session_id = ?1 ORDER BY at",
        )?
        .query_map([id], |row| {
            Ok(SessionHeartRate {
                at: row.get(0)?,
                bpm: row.get(1)?,
            })
        })?
        .collect::<SqlResult<_>>()?;

    Ok(Some(StrengthSession {
        id: id.to_string(),
        kind,
        name,
        activity_key,
        intervals_id,
        started_at,
        ended_at,
        last_used_at,
        created_at,
        exercises,
        groups,
        rests,
        current_exercise,
        current_set,
        rest_started_at,
        rest_target_secs,
        paired_event_id,
        line_id,
        heart_rate,
        notes: notes
            .map(|text| text.lines().map(str::to_string).collect())
            .unwrap_or_default(),
        next_set_key,
    }))
}
