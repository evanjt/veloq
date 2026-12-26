//! The sets of a lift as the strength writer takes them, its heart rate, and a watch's file carrying the phone's sets.

use super::*;

/// The sets `activity_id` holds, as the strength writer takes them, or `None` when it holds
/// none. A finished phone session that claims the activity is the source, so its rests are
/// written; otherwise the stored sets are, with the athlete's corrected exercise. A stored set
/// with no start time follows the one before it, by duration.
pub(crate) fn activity_strength(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<StrengthSession>, String> {
    labelled_strength(conn, activity_id, SetLabels::Chosen)
}

/// [`activity_strength`] with each corrected set labelled as the file it was read from labelled
/// it, so the sets written back take their corrections again when they are stored.
pub(crate) fn activity_strength_as_file(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<StrengthSession>, String> {
    labelled_strength(conn, activity_id, SetLabels::File)
}

/// Which exercise a stored set is written with: the one the athlete chose, or the one the file
/// gave for a set the athlete corrected.
#[derive(Clone, Copy)]
enum SetLabels {
    Chosen,
    File,
}

fn labelled_strength(
    conn: &rusqlite::Connection,
    activity_id: &str,
    labels: SetLabels,
) -> Result<Option<StrengthSession>, String> {
    let failed = |e: rusqlite::Error| format!("Query failed: {}", e);
    let unit = athlete_weight_unit_on(conn).map_err(failed)?;
    if let Some(session) = finished_session_claiming(conn, activity_id).map_err(failed)? {
        let written = session.fit_session(unit);
        if !written.sets.is_empty() {
            return Ok(Some(written));
        }
    }
    let stored = exercise_sets(conn, activity_id).map_err(failed)?;
    let Some(start) = activity_start_unix(conn, activity_id)
        .map_err(failed)?
        .or_else(|| stored.iter().find_map(|s| s.start_time))
    else {
        return Ok(None);
    };
    let mut next = 0u32;
    let sets: Vec<WrittenSet> = stored
        .into_iter()
        .map(|set| {
            let start_offset_secs = set.start_time.map_or(next, |at| {
                u32::try_from((at - start).max(0)).unwrap_or(u32::MAX)
            });
            let duration_secs = set.duration_secs.unwrap_or(0.0).max(0.0);
            next = start_offset_secs.saturating_add(duration_secs.round() as u32);
            let rest = set.set_type == crate::fit::STORED_REST;
            let (category, name) = match (labels, set.corrected_from) {
                (SetLabels::File, Some(file)) => file,
                _ => (set.exercise_category, set.exercise_name),
            };
            WrittenSet {
                kind: if rest { SetKind::Rest } else { SetKind::Active },
                category: (!rest).then_some(category),
                name,
                repetitions: set.repetitions,
                weight_kg: set.weight_kg,
                start_offset_secs,
                duration_secs,
                side: set.side,
            }
        })
        .collect();
    Ok((!sets.is_empty()).then_some(StrengthSession {
        start_unix: start,
        sets,
        heart_rate: Vec::new(),
        weight_unit: unit,
    }))
}

/// The activity's start in UTC, from its activities row or else its metrics row. Both store
/// the wall clock read as UTC, which the body's offset takes back.
fn activity_start_unix(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> rusqlite::Result<Option<i64>> {
    let mut start = None;
    for sql in [
        "SELECT start_date FROM activities WHERE id = ?1",
        "SELECT date FROM activity_metrics WHERE activity_id = ?1",
    ] {
        start = conn
            .query_row(sql, [activity_id], |row| row.get::<_, Option<i64>>(0))
            .optional()?
            .flatten();
        if start.is_some() {
            break;
        }
    }
    let body: Option<String> = conn
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [activity_id],
            |row| row.get(0),
        )
        .optional()?;
    let offset = body.as_deref().and_then(body_utc_offset_secs).unwrap_or(0);
    Ok(start.map(|start| start - offset))
}

/// The strength file of an activity with no track. The recording's heart rate stream is the
/// file's when it holds a reading; a session's own readings stand in until then.
pub(super) fn trackless_strength_fit(
    mut strength: StrengthSession,
    recording: &FfiRecordingFit,
) -> Vec<u8> {
    let began = (recording.start_unix_millis / 1000.0).floor() as i64 - strength.start_unix;
    let streams = &recording.streams;
    let heart_rate = heart_rate_samples(&streams.time, &streams.heartrate, began);
    if !heart_rate.is_empty() {
        strength.heart_rate = heart_rate;
    }
    strength.to_fit()
}

/// The readings of a heart rate series on a clock of seconds after `began`, as offsets from a
/// session's start.
fn heart_rate_samples(time: &[f64], heart_rate: &[f64], began: i64) -> Vec<HeartRateSample> {
    time.iter()
        .zip(heart_rate)
        .filter_map(|(time, bpm)| {
            let bpm = reading(Some(bpm))?.round().clamp(1.0, 254.0) as u8;
            let offset = (began + time.floor() as i64).max(0);
            Some(HeartRateSample {
                offset_secs: u32::try_from(offset).unwrap_or(u32::MAX),
                bpm,
            })
        })
        .collect()
}

/// The heart rate stored under a row that has no recording to read, on the clock of `strength`.
/// Empty when the row holds none.
fn stored_heart_rate(
    conn: &rusqlite::Connection,
    activity_id: &str,
    strength: &StrengthSession,
) -> Result<Vec<HeartRateSample>, String> {
    let failed = |e: rusqlite::Error| format!("Query failed: {}", e);
    let streams =
        crate::persistence::streams::pooled::activity_streams(conn, activity_id).map_err(failed)?;
    let series = |kind: &str| -> Vec<f64> {
        streams
            .iter()
            .find(|s| s.kind == kind)
            .map(|s| s.data.iter().map(|v| v.unwrap_or(f64::NAN)).collect())
            .unwrap_or_default()
    };
    let began = activity_start_unix(conn, activity_id)
        .map_err(failed)?
        .map_or(0, |start| start - strength.start_unix);
    Ok(heart_rate_samples(
        &series("time"),
        &series("heartrate"),
        began,
    ))
}

/// Give `strength` the heart rate stored under `activity_id`, when the row holds any.
pub(super) fn fill_stored_heart_rate(
    conn: &rusqlite::Connection,
    activity_id: &str,
    strength: &mut StrengthSession,
) -> Result<(), String> {
    let heart_rate = stored_heart_rate(conn, activity_id, strength)?;
    if !heart_rate.is_empty() {
        strength.heart_rate = heart_rate;
    }
    Ok(())
}

/// Whether the heart rate stored under `activity_id` may leave the device with the phone's sets.
/// It may only when the series that gave it is stamped from a source that is not a health store,
/// and no reading filled into it came from one. The origins the row records decide it, not the
/// sources that hold the row, since a watch and a health store can both hold one row. The
/// athlete's own export does not ask this.
fn stored_heart_rate_may_upload(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<bool, String> {
    let failed = |e: rusqlite::Error| format!("Query failed: {}", e);
    let from_health = |origin: super::super::source_kind::Origin| matches!(origin, super::super::source_kind::Origin::Source(kind) if kind.is_health_store());
    let series = super::super::ride_parts::origin_of(
        conn,
        activity_id,
        super::super::ride_parts::Part::Series,
    )
    .map_err(failed)?;
    let filled =
        super::super::ride_supply::filled_from(conn, activity_id, "heartrate").map_err(failed)?;
    Ok(series.is_some_and(|origin| !from_health(origin))
        && filled.is_none_or(|(origin, _)| !from_health(origin)))
}

/// The file of a lift the phone recorded and another source also holds, as an upload and a
/// corrected file send it: the phone's sets, with the stored heart rate when
/// [`stored_heart_rate_may_upload`] allows it. `None` for an activity that is not such a pair.
/// An export hands out [`merged_lift_fit`] when the pair keeps a file from elsewhere, and this
/// file otherwise.
pub(crate) fn paired_lift_fit(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<Vec<u8>>, String> {
    let paired = super::super::lift_pairing::lift_pairing_of(conn, activity_id)
        .map_err(|e| format!("Query failed: {}", e))?
        .is_some_and(|pairing| pairing.paired);
    if !paired {
        return Ok(None);
    }
    let Some(mut strength) = activity_strength(conn, activity_id)? else {
        return Ok(None);
    };
    if stored_heart_rate_may_upload(conn, activity_id)? {
        fill_stored_heart_rate(conn, activity_id, &mut strength)?;
    }
    Ok(Some(strength.to_fit()))
}

/// The first FIT file `activity_id` keeps from a source other than this phone, the original
/// first, that takes the sets of `strength`, with them in place of its own. A file `shared` is
/// handed to somebody else drops the watch's personal data first.
pub(super) fn watch_file_with_sets(
    conn: &rusqlite::Connection,
    activity_id: &str,
    strength: &StrengthSession,
    shared: bool,
) -> Result<Option<Vec<u8>>, String> {
    Ok(
        super::super::originals::kept_formatted_files_of(conn, activity_id)
            .map_err(|e| format!("Query failed: {}", e))?
            .into_iter()
            .filter(|(source, format, _)| {
                *source != super::super::SourceKind::Phone && format == "fit"
            })
            .filter_map(|(_, _, watch)| {
                if shared {
                    veloq_import::fit_raw::without_personal_data(&watch)
                } else {
                    Some(watch)
                }
            })
            .find_map(|watch| crate::fit::strength::with_phone_sets(&watch, strength)),
    )
}

/// The file of a lift the phone recorded and a watch also holds: the watch's kept FIT file
/// whole, with the phone's sets in place of its own. `None` for an activity that is not such a
/// pair, that keeps no FIT file from elsewhere, or whose file does not take the sets. It is
/// handed out, never kept: the watch's file stays the original.
pub(crate) fn merged_lift_fit(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Result<Option<Vec<u8>>, String> {
    let paired = super::super::lift_pairing::lift_pairing_of(conn, activity_id)
        .map_err(|e| format!("Query failed: {}", e))?
        .is_some_and(|pairing| pairing.paired);
    if !paired {
        return Ok(None);
    }
    let Some(strength) = activity_strength(conn, activity_id)? else {
        return Ok(None);
    };
    watch_file_with_sets(conn, activity_id, &strength, false)
}
