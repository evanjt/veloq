//! Screen reads for the strength family.

/// Each session of one named exercise: its working sets in order, its best set, its volume, and
/// which records it set when it happened. An exercise is its category and its name, so a leg
/// press and a back squat of one category keep separate histories; sets with no name are the
/// exercise of `exercise_name: None`.
pub fn exercise_detail_data(
    conn: &rusqlite::Connection,
    exercise_category: u16,
    exercise_name: Option<u16>,
) -> Result<crate::FfiExerciseDetailData, crate::error::VeloqError> {
    use crate::error::VeloqError;
    let rows = crate::persistence::strength::pooled::exercise_history(
        conn,
        exercise_category,
        exercise_name,
    )
    .map_err(|error| VeloqError::database(error.to_string()))?;
    Ok(exercise_detail_from_rows(
        exercise_category,
        exercise_name,
        rows,
    ))
}

pub(super) type HistoryRow = (String, String, i64, crate::fit::FitExerciseSet);

pub(super) fn exercise_detail_from_rows(
    exercise_category: u16,
    exercise_name_id: Option<u16>,
    rows: Vec<HistoryRow>,
) -> crate::FfiExerciseDetailData {
    let mut sessions: Vec<crate::FfiExerciseHistorySession> = Vec::new();
    let mut exercise_name = String::new();
    let mut volumes: Vec<crate::FfiExerciseRecord> = Vec::new();
    let mut held = (0.0_f64, 0.0_f64, 0.0_f64);
    for (activity_id, activity_name, date, set) in rows {
        let Some(set) = crate::objects::strength::sets_to_ffi(&activity_id, &[set])
            .into_iter()
            .next()
        else {
            continue;
        };
        if exercise_name.is_empty() {
            exercise_name = set.display_name.clone();
        }
        let estimate = estimated_one_rep_max(&set);
        let listed = crate::FfiExerciseSessionSet {
            set_order: set.set_order,
            repetitions: set.repetitions,
            weight_kg: set.weight_kg,
            duration_secs: set.duration_secs,
            estimated_one_rep_max_kg: estimate,
        };
        let weight = set.weight_kg.filter(|weight| weight.is_finite());
        let set_volume = crate::strength::volume::set_volume_kg(set.weight_kg, set.repetitions);
        if sessions
            .last()
            .is_none_or(|session| session.activity_id != activity_id)
        {
            seal_records(sessions.last_mut(), &mut held);
            sessions.push(crate::FfiExerciseHistorySession {
                activity_id: activity_id.clone(),
                activity_name,
                date: date as f64,
                estimated_one_rep_max_kg: None,
                best_set: set.clone(),
                sets: Vec::new(),
                volume_kg: 0.0,
                set_count: 0,
                set_best_set_record: false,
                set_one_rep_record: false,
                set_volume_record: false,
            });
        }
        let Some(session) = sessions.last_mut() else {
            continue;
        };
        session.sets.push(listed);
        session.estimated_one_rep_max_kg = [session.estimated_one_rep_max_kg, estimate]
            .into_iter()
            .flatten()
            .reduce(f64::max);
        session.set_count += 1;
        session.volume_kg += set_volume;
        let best_weight = session.best_set.weight_kg.filter(|w| w.is_finite());
        let best_reps = session.best_set.repetitions.unwrap_or(0);
        let beats = match (weight, best_weight) {
            (Some(weight), Some(best)) => {
                weight > best || (weight == best && set.repetitions.unwrap_or(0) > best_reps)
            }
            (Some(_), None) => true,
            (None, Some(_)) => false,
            (None, None) => {
                let reps = set.repetitions.unwrap_or(0);
                let hold = set.duration_secs.unwrap_or(0.0);
                let best_hold = session.best_set.duration_secs.unwrap_or(0.0);
                reps > best_reps || (reps == best_reps && hold > best_hold)
            }
        };
        if beats {
            session.best_set = set;
        }
    }
    seal_records(sessions.last_mut(), &mut held);
    for session in &sessions {
        volumes.push(crate::FfiExerciseRecord {
            activity_id: session.activity_id.clone(),
            date: session.date,
            value: session.volume_kg,
        });
    }
    let records = exercise_records(&sessions, volumes);
    let one_rep_max_change = one_rep_max_change(&sessions);
    crate::FfiExerciseDetailData {
        exercise_category,
        exercise_name_id,
        exercise_name,
        sessions,
        records,
        one_rep_max_change,
    }
}

/// The latest session's one-rep estimate less the first one's, in the order the sessions came.
pub(super) fn one_rep_max_change(
    sessions: &[crate::FfiExerciseHistorySession],
) -> Option<crate::FfiOneRepMaxChange> {
    let mut estimates = sessions
        .iter()
        .filter_map(|session| Some((session.date, session.estimated_one_rep_max_kg?)));
    let (since_date, first) = estimates.next()?;
    let (_, last) = estimates.next_back()?;
    Some(crate::FfiOneRepMaxChange {
        since_date,
        change_kg: last - first,
    })
}

/// How many of an exercise's latest one-rep estimates its index row carries.
pub(super) const INDEX_RECENT_SESSIONS: usize = 8;

/// One exercise of the index, at the identity its detail opens: the category and the name.
#[derive(Debug, Clone)]
pub struct ExerciseIndexRow {
    pub category: u16,
    /// The exercise's name within its category; `None` for sets recorded with none.
    pub name_id: Option<u16>,
    pub name: String,
    pub primary_muscles: Vec<String>,
    pub secondary_muscles: Vec<String>,
    /// Sessions with an active set of the exercise.
    pub sessions: u32,
    /// Epoch seconds of the first and the latest of them.
    pub first_done: i64,
    pub last_done: i64,
    /// The sessions and records `exercise_detail_data` gives the same exercise.
    pub detail: crate::FfiExerciseDetailData,
    /// The one-rep estimates of the latest sessions that have one, oldest first.
    pub recent_one_rep_max: Vec<crate::FfiExerciseRecord>,
}

/// Every exercise the athlete has done, latest first, from one read of the active sets.
pub fn exercise_index_data(
    conn: &rusqlite::Connection,
) -> Result<Vec<ExerciseIndexRow>, crate::error::VeloqError> {
    let rows = crate::persistence::strength::pooled::all_exercise_history(conn)
        .map_err(|error| crate::error::VeloqError::database(error.to_string()))?;
    let mut by_category: std::collections::BTreeMap<(u16, Option<u16>), Vec<HistoryRow>> =
        Default::default();
    for row in rows {
        by_category
            .entry((row.3.exercise_category, row.3.exercise_name))
            .or_default()
            .push(row);
    }
    let mut index: Vec<ExerciseIndexRow> = by_category
        .into_iter()
        .map(|((category, name_id), rows)| {
            let mut activities = std::collections::BTreeSet::new();
            let (mut first_done, mut last_done) = (i64::MAX, i64::MIN);
            for (activity_id, _, date, _) in &rows {
                activities.insert(activity_id.clone());
                first_done = first_done.min(*date);
                last_done = last_done.max(*date);
            }
            let detail = exercise_detail_from_rows(category, name_id, rows);
            let estimates: Vec<_> = detail
                .sessions
                .iter()
                .filter_map(|session| {
                    Some(crate::FfiExerciseRecord {
                        activity_id: session.activity_id.clone(),
                        date: session.date,
                        value: session.estimated_one_rep_max_kg?,
                    })
                })
                .collect();
            let recent_one_rep_max =
                estimates[estimates.len().saturating_sub(INDEX_RECENT_SESSIONS)..].to_vec();
            let (mut primary_muscles, mut secondary_muscles) = (Vec::new(), Vec::new());
            for muscle in crate::strength::muscles::exercise_muscle_groups(category, name_id) {
                let slug = muscle.slug.to_string();
                if muscle.intensity == 2 {
                    primary_muscles.push(slug);
                } else {
                    secondary_muscles.push(slug);
                }
            }
            ExerciseIndexRow {
                category,
                name_id,
                name: detail.exercise_name.clone(),
                primary_muscles,
                secondary_muscles,
                sessions: activities.len() as u32,
                first_done,
                last_done,
                detail,
                recent_one_rep_max,
            }
        })
        .collect();
    index.sort_by(|a, b| {
        b.last_done
            .cmp(&a.last_done)
            .then(a.category.cmp(&b.category))
            .then(a.name_id.cmp(&b.name_id))
    });
    Ok(index)
}

/// Flags a finished session against the best of every earlier one, which `held` carries as
/// (heaviest weight, one-rep estimate, volume). Only a strictly higher value sets a record.
pub(super) fn seal_records(
    session: Option<&mut crate::FfiExerciseHistorySession>,
    held: &mut (f64, f64, f64),
) {
    let Some(session) = session else {
        return;
    };
    let Some(weight) = session
        .best_set
        .weight_kg
        .filter(|weight| weight.is_finite())
    else {
        return;
    };
    if weight > held.0 {
        session.set_best_set_record = true;
        held.0 = weight;
    }
    if let Some(estimate) = session.estimated_one_rep_max_kg.filter(|e| *e > held.1) {
        session.set_one_rep_record = true;
        held.1 = estimate;
    }
    if session.volume_kg > held.2 {
        session.set_volume_record = true;
        held.2 = session.volume_kg;
    }
}

/// Later sessions win ties, so a record is dated when it was last matched.
pub(super) fn exercise_records(
    sessions: &[crate::FfiExerciseHistorySession],
    volumes: Vec<crate::FfiExerciseRecord>,
) -> crate::FfiExerciseRecords {
    let weight =
        |session: &&crate::FfiExerciseHistorySession| session.best_set.weight_kg.unwrap_or(0.0);
    let best_set = sessions
        .iter()
        .filter(|session| session.best_set.weight_kg.is_some_and(f64::is_finite))
        .max_by(|a, b| weight(a).total_cmp(&weight(b)))
        .cloned();
    let highest = |records: Vec<crate::FfiExerciseRecord>| {
        records
            .into_iter()
            .filter(|record| record.value > 0.0)
            .reduce(|best, next| if next.value >= best.value { next } else { best })
    };
    let one_rep_max = highest(
        sessions
            .iter()
            .filter_map(|session| {
                Some(crate::FfiExerciseRecord {
                    activity_id: session.activity_id.clone(),
                    date: session.date,
                    value: session.estimated_one_rep_max_kg?,
                })
            })
            .collect(),
    );
    crate::FfiExerciseRecords {
        best_set,
        one_rep_max,
        best_volume: highest(volumes),
    }
}

/// The exercise picker's list for the given filters. A filter word the catalogue does not
/// know matches nothing rather than being dropped, so a stale screen shows an empty list.
pub fn exercise_picker_data(
    conn: &rusqlite::Connection,
    equipment: &[String],
    region: Option<&str>,
    muscle: Option<&str>,
    query: &str,
    after: Option<(u16, u16)>,
    now: i64,
) -> Result<crate::FfiExercisePickerData, crate::error::VeloqError> {
    use crate::error::VeloqError;
    use crate::persistence::exercise_usage;
    use crate::strength::catalogue::{self, Equipment, Region};
    use crate::strength::exercise_picker::{self, PickerFilter};
    let database = |error: rusqlite::Error| VeloqError::database(error.to_string());
    let vocabulary = crate::FfiExercisePickerData {
        rows: Vec::new(),
        equipment: Equipment::ALL
            .iter()
            .map(|e| e.slug().to_string())
            .collect(),
        muscles: crate::strength::muscles::MUSCLES
            .iter()
            .filter_map(|slug| {
                crate::strength::muscles::muscle_region(slug).map(|region| crate::FfiPickerMuscle {
                    slug: (*slug).to_string(),
                    region: region.slug().to_string(),
                })
            })
            .collect(),
    };
    let equipment: Option<Vec<Equipment>> =
        equipment.iter().map(|s| Equipment::from_slug(s)).collect();
    let region = region.map(Region::from_slug);
    let (Some(equipment), true) = (equipment, region.is_none_or(|r| r.is_some())) else {
        return Ok(vocabulary);
    };
    if muscle.is_some_and(|m| !crate::strength::muscles::MUSCLES.contains(&m)) {
        return Ok(vocabulary);
    }
    let filter = PickerFilter {
        equipment,
        region: region.flatten(),
        muscle: muscle.map(str::to_string),
        query: query.to_string(),
    };
    let ranked = exercise_usage::ranked(conn, now).map_err(database)?;
    let followers = match after {
        Some((category, name)) => {
            exercise_usage::usually_next(conn, category, Some(name)).map_err(database)?
        }
        None => Vec::new(),
    };
    let rows = exercise_picker::pick(
        &filter,
        &crate::strength::labels::search,
        &ranked,
        &followers,
    )
        .into_iter()
        .map(|row| crate::FfiExercisePickerRow {
            category: row.category,
            name: row.name,
            label_key: row.label_key.to_string(),
            display_name: catalogue::display_name(row.category, row.name)
                .unwrap_or_else(|| catalogue::english(row.label_key)),
            equipment: catalogue::lookup(row.category, row.name)
                .map_or("other", |e| e.equipment.slug())
                .to_string(),
            last_done_days: row.last_done_days,
            usually_next: row.usually_next,
        })
        .collect();
    Ok(crate::FfiExercisePickerData { rows, ..vocabulary })
}

pub(super) fn estimated_one_rep_max(set: &crate::FfiExerciseSet) -> Option<f64> {
    let reps = set.repetitions.filter(|reps| (1..=10).contains(reps))?;
    Some(set.weight_kg? * (1.0 + f64::from(reps) / 30.0))
}
