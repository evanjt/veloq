//! Screen reads for the bests family.

use super::zones::positive;

/// The Best Efforts screen's sports, in the order it lists them, with the
/// curve each reads: power for a ride, pace otherwise.
pub(super) const BEST_EFFORT_SPORTS: [&str; 3] = ["Ride", "Run", "Swim"];

/// The power checkpoints, in seconds.
pub(crate) const POWER_CHECKPOINTS_S: [f64; 11] = [
    5.0, 15.0, 30.0, 60.0, 120.0, 300.0, 600.0, 1200.0, 1800.0, 3600.0, 7200.0,
];

/// The run checkpoints, in metres, with what each measures.
pub(crate) const RUN_CHECKPOINTS: [(f64, crate::FfiBestEffortKind); 8] = [
    (400.0, crate::FfiBestEffortKind::Distance),
    (800.0, crate::FfiBestEffortKind::Distance),
    (1000.0, crate::FfiBestEffortKind::Distance),
    (1609.34, crate::FfiBestEffortKind::Mile),
    (5000.0, crate::FfiBestEffortKind::Distance),
    (10000.0, crate::FfiBestEffortKind::Distance),
    (21097.5, crate::FfiBestEffortKind::HalfMarathon),
    (42195.0, crate::FfiBestEffortKind::Marathon),
];

/// The swim checkpoints, in metres.
pub(crate) const SWIM_CHECKPOINTS: [(f64, crate::FfiBestEffortKind); 5] = [
    (100.0, crate::FfiBestEffortKind::Distance),
    (200.0, crate::FfiBestEffortKind::Distance),
    (400.0, crate::FfiBestEffortKind::Distance),
    (800.0, crate::FfiBestEffortKind::Distance),
    (1500.0, crate::FfiBestEffortKind::Distance),
];

/// The climbing families the screen ranks, named by their base sport.
pub(crate) const CLIMB_SPORTS: [&str; 2] = ["Ride", "Run"];

#[cfg(test)]
thread_local! {
    static CLIMB_ROW_READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// How many times this thread has read a family's climb rows.
#[cfg(test)]
pub(crate) fn climb_row_reads() -> usize {
    CLIMB_ROW_READS.with(std::cell::Cell::get)
}

#[cfg(test)]
pub(crate) fn reset_climb_row_reads() {
    CLIMB_ROW_READS.with(|count| count.set(0));
}

/// A curve sample stands for a duration checkpoint only within a second of it.
pub(super) const DURATION_TOLERANCE_S: f64 = 1.0;

/// Distances are stored rounded to whole metres, so a fractional checkpoint
/// matches within a metre.
pub(super) const DISTANCE_TOLERANCE_M: f64 = 1.0;

/// `5s`, `1m`, `20m`, `1h`.
pub(super) fn duration_label(secs: f64) -> String {
    let secs = secs.round() as u64;
    if secs < 60 {
        format!("{secs}s")
    } else if secs < 3600 {
        format!("{}m", secs / 60)
    } else {
        format!("{}h", secs / 3600)
    }
}

/// The sample nearest `target` within `tolerance`, the first on a tie.
pub(super) fn nearest_within(points: &[f64], target: f64, tolerance: f64) -> Option<usize> {
    let mut best: Option<(usize, f64)> = None;
    for (i, point) in points.iter().enumerate() {
        let diff = (point - target).abs();
        if diff <= tolerance && best.is_none_or(|(_, d)| diff < d) {
            best = Some((i, diff));
        }
    }
    best.map(|(i, _)| i)
}

pub(crate) fn power_bests(
    curve: Option<&crate::persistence::curves::FfiPowerCurve>,
) -> Vec<crate::FfiBestEffort> {
    POWER_CHECKPOINTS_S
        .iter()
        .map(|&secs| {
            let index = curve.and_then(|c| nearest_within(&c.secs, secs, DURATION_TOLERANCE_S));
            let value = index.and_then(|i| positive(curve?.watts.get(i).copied()));
            let wkg = index.and_then(|i| positive(curve?.watts_per_kg.as_ref()?.get(i).copied()));
            crate::FfiBestEffort {
                kind: crate::FfiBestEffortKind::Duration,
                checkpoint: secs,
                value,
                time: None,
                activity_id: value
                    .and(index)
                    .and_then(|i| curve?.activity_ids.as_ref()?.get(i).cloned()),
                watts_per_kg: wkg,
                wkg_activity_id: wkg
                    .and(index)
                    .and_then(|i| curve?.wkg_activity_ids.as_ref()?.get(i).cloned()),
                activity: None,
                pace_metric_text: None,
                pace_imperial_text: None,
                is_new: false,
            }
        })
        .collect()
}

pub(crate) fn pace_bests(
    curve: Option<&crate::persistence::curves::FfiPaceCurve>,
    sport: &str,
    checkpoints: &[(f64, crate::FfiBestEffortKind)],
) -> Vec<crate::FfiBestEffort> {
    checkpoints
        .iter()
        .map(|&(metres, kind)| {
            let index =
                curve.and_then(|c| nearest_within(&c.distances, metres, DISTANCE_TOLERANCE_M));
            // A zero time is a distance the curve does not cover, and its pace
            // is stored as nought rather than as a best.
            let time = index.and_then(|i| positive(curve?.times.get(i).copied()));
            let value = time
                .and(index)
                .and_then(|i| positive(curve?.pace.get(i).copied()));
            let (pace_metric_text, pace_imperial_text) = value
                .and_then(|v| crate::units::sport_pace_text(v, sport))
                .unzip();
            crate::FfiBestEffort {
                kind,
                checkpoint: metres,
                value,
                time: value.and(time),
                activity_id: value
                    .and(index)
                    .and_then(|i| curve?.activity_ids.as_ref()?.get(i).cloned()),
                watts_per_kg: None,
                wkg_activity_id: None,
                activity: None,
                pace_metric_text,
                pace_imperial_text,
                is_new: false,
            }
        })
        .collect()
}

/// The best window per stored length in each of `sinces`, with the activity
/// holding it, for one climbing family. Each entry is the period from that
/// start (all time for `None`) to `until`. The family's rows are read once,
/// whatever the number of periods, and a tie goes to the lowest activity id.
pub(crate) fn climb_best_windows(
    conn: &rusqlite::Connection,
    sport: &str,
    sinces: &[Option<i64>],
    until: Option<i64>,
) -> rusqlite::Result<Vec<std::collections::HashMap<u32, (f64, String)>>> {
    let family = crate::sport::climbing_family(sport);
    let sql = format!(
        "SELECT b.window_s, b.vam, b.activity_id, a.start_date
         FROM activity_climb_bests b
         JOIN activities a ON a.id = b.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = a.id
         JOIN gps_tracks g ON g.activity_id = b.activity_id
         WHERE {} IN ({}) AND (?1 IS NULL OR a.start_date <= ?1)
           AND g.elevation_source IN ({}, {}) AND b.window_s != {}
         ORDER BY b.activity_id",
        crate::persistence::records::activity_sport_sql(),
        crate::sport::sql_list(&family),
        crate::persistence::ELEVATION_SOURCE_DEVICE,
        crate::persistence::ELEVATION_SOURCE_RECORDED,
        crate::persistence::climb_bests::NO_WINDOW_S
    );
    #[cfg(test)]
    CLIMB_ROW_READS.with(|count| count.set(count.get() + 1));
    let mut best: Vec<std::collections::HashMap<u32, (f64, String)>> =
        vec![std::collections::HashMap::new(); sinces.len()];
    let mut stmt = conn.prepare_cached(&sql)?;
    let rows = stmt.query_map(rusqlite::params![until], |row| {
        Ok((
            row.get::<_, u32>(0)?,
            row.get::<_, f64>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Option<i64>>(3)?,
        ))
    })?;
    for row in rows {
        let (window_s, vam, activity_id, start) = row?;
        if !vam.is_finite() {
            continue;
        }
        for (since, held) in sinces.iter().zip(best.iter_mut()) {
            let inside = since.is_none_or(|since| start.is_some_and(|start| start >= since));
            if inside && held.get(&window_s).is_none_or(|(top, _)| vam > *top) {
                held.insert(window_s, (vam, activity_id.clone()));
            }
        }
    }
    Ok(best)
}

/// One climbing family's best window per stored length over the period, each
/// with the activity holding it. The rows are kept per activity by the climb
/// writer, so this is a maximum per length and decodes no track.
pub(super) fn climb_bests(
    conn: &rusqlite::Connection,
    sport: &str,
    since: Option<i64>,
    until: Option<i64>,
) -> rusqlite::Result<crate::FfiClimbBests> {
    use crate::metrics::vertical_power::{CLIMB_WINDOWS_S, watts_per_kg_of_vam};

    let family = crate::sport::climbing_family(sport);
    // A track with no elevation names no series. One fetched with elevation
    // and no series named is owed its name, so it is not without elevation.
    let excluded_sql = format!(
        "SELECT COUNT(*)
         FROM activities a
         LEFT JOIN activity_metrics am ON am.activity_id = a.id
         JOIN gps_tracks g ON g.activity_id = a.id
         WHERE {} IN ({}) AND (?1 IS NULL OR a.start_date >= ?1)
           AND (?2 IS NULL OR a.start_date <= ?2)
           AND g.elevation_source = {} AND g.elevation_state != {}",
        crate::persistence::records::activity_sport_sql(),
        crate::sport::sql_list(&family),
        crate::persistence::ELEVATION_SOURCE_UNKNOWN,
        crate::persistence::ELEVATION_STATE_FETCHED,
    );
    let source_excluded: i64 = conn
        .prepare_cached(&excluded_sql)?
        .query_row(rusqlite::params![since, until], |row| row.get(0))?;
    let mut best_by_window = climb_best_windows(conn, sport, &[since], until)?.remove(0);
    let owed = crate::persistence::climb_bests::owed_among(conn, &family, since, until)?;
    Ok(crate::FfiClimbBests {
        sport: sport.to_string(),
        owed: u32::try_from(owed).unwrap_or(u32::MAX),
        source_excluded: u32::try_from(source_excluded).unwrap_or(u32::MAX),
        bests: CLIMB_WINDOWS_S
            .iter()
            .map(|&window_s| {
                let best = best_by_window.remove(&window_s);
                crate::FfiClimbBest {
                    label: duration_label(f64::from(window_s)),
                    window_s,
                    vam: best.as_ref().map(|(vam, _)| *vam),
                    watts_per_kg: best.as_ref().map(|(vam, _)| watts_per_kg_of_vam(*vam)),
                    activity_id: best.map(|(_, id)| id),
                    activity: None,
                    is_new: false,
                }
            })
            .collect(),
    })
}

/// Name the activity holding each best, in one read over every id the screen
/// shows. An id the device holds no metrics row for stays unnamed.
pub(super) fn name_best_activities(
    conn: &rusqlite::Connection,
    data: &mut crate::FfiBestEffortsData,
) -> rusqlite::Result<()> {
    let mut ids: Vec<String> = Vec::new();
    {
        let held = data
            .sports
            .iter()
            .flat_map(|s| s.efforts.iter().map(|e| e.activity_id.as_ref()))
            .chain(
                data.climbing
                    .iter()
                    .flat_map(|c| c.bests.iter().map(|b| b.activity_id.as_ref())),
            );
        for id in held.flatten() {
            if !ids.contains(id) {
                ids.push(id.clone());
            }
        }
    }
    let named = crate::persistence::strength::pooled::activity_names(conn, &ids)?;
    let name_of = |id: &Option<String>| {
        let id = id.as_ref()?;
        named.get(id).map(|(name, date)| crate::FfiActivityName {
            activity_id: id.clone(),
            name: name.clone(),
            date: *date as f64,
        })
    };
    for effort in data.sports.iter_mut().flat_map(|s| s.efforts.iter_mut()) {
        effort.activity = name_of(&effort.activity_id);
    }
    for best in data.climbing.iter_mut().flat_map(|c| c.bests.iter_mut()) {
        best.activity = name_of(&best.activity_id);
    }
    Ok(())
}
