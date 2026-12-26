//! The records a section's history keeps beside its line: the bests at each
//! change, the rebase that re-reads them, and the names that moved.

use super::*;

/// A section's records keyed by (sport, direction), each the holding
/// activity and its lap time.
pub(in crate::persistence::sections) type SectionRecords =
    std::collections::BTreeMap<(String, String), (String, f64)>;

/// The section's records as the junction rows stand now, one per sport and
/// direction under the one record rule: the fastest included full traversal,
/// when it beats every other outing's. A record is held within one sport, a
/// reverse traversal is a different effort, and a lone outing or a tie between
/// outings holds nothing.
pub(in crate::persistence::sections) fn current_prs_on(
    conn: &rusqlite::Connection,
    section_id: &str,
) -> SectionRecords {
    let complete = crate::persistence::records::complete_traversal_clause("sa", "s");
    let sport = crate::persistence::records::activity_sport_sql();
    let mut records = SectionRecords::new();
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT {sport}, sa.direction, sa.activity_id, sa.lap_time, sa.projected_m
         FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         LEFT JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = ? AND sa.excluded = 0 AND sa.lap_time IS NOT NULL{complete}
         ORDER BY 1, 2, sa.lap_time ASC, sa.activity_id ASC"
    )) else {
        return records;
    };
    let rows = stmt.query_map(params![section_id], |row| {
        Ok((
            (row.get::<_, String>(0)?, row.get::<_, String>(1)?),
            row.get::<_, String>(2)?,
            row.get::<_, f64>(3)?,
            super::super::lap_timing::is_estimated(row.get(4)?),
        ))
    });
    type Lap = (String, f64, bool);
    let mut laps: std::collections::BTreeMap<(String, String), Vec<Lap>> =
        std::collections::BTreeMap::new();
    if let Ok(rows) = rows {
        for (key, activity_id, lap_time, estimated) in rows.flatten() {
            laps.entry(key)
                .or_default()
                .push((activity_id, lap_time, estimated));
        }
    }
    let outings = crate::persistence::ride_identity::outings_among(
        conn,
        laps.values()
            .flatten()
            .map(|(activity_id, _, _)| activity_id.as_str()),
    );
    for (key, laps) in laps {
        let laps: Vec<(String, f64)> =
            crate::persistence::records::standing_tier(laps, |(_, _, estimated)| *estimated)
                .into_iter()
                .map(|(activity_id, time, _)| (activity_id, time))
                .collect();
        let Some((activity_id, time)) = laps.first() else {
            continue;
        };
        let held = crate::persistence::records::holds_section_record(
            *time,
            activity_id,
            laps.iter().map(|(a, t)| (a.as_str(), *t)),
            &outings,
        );
        if held {
            records.insert(key, (activity_id.clone(), *time));
        }
    }
    records
}

/// The records as the era snapshot stores them: a list of entries, each
/// naming its sport and direction, in that order.
pub(in crate::persistence::sections) fn prs_json(records: &SectionRecords) -> serde_json::Value {
    serde_json::Value::Array(
        records
            .iter()
            .map(|((sport, direction), (activity_id, time))| {
                serde_json::json!({
                    "sport": sport,
                    "direction": direction,
                    "activity_id": activity_id,
                    "time": time,
                })
            })
            .collect(),
    )
}

/// The records an era snapshot holds, or `None` when it holds them in a
/// shape keyed by sport alone. Such a snapshot took the fastest lap in either
/// direction and let a lone outing hold a record, so nothing compares with it.
pub(super) fn era_records(era: &serde_json::Value) -> Option<SectionRecords> {
    let Some(prs) = era.get("prs") else {
        return Some(SectionRecords::new());
    };
    let entries = prs.as_array()?;
    Some(
        entries
            .iter()
            .filter_map(|entry| {
                let text = |key: &str| entry.get(key).and_then(|v| v.as_str()).map(str::to_string);
                Some((
                    (text("sport")?, text("direction")?),
                    (text("activity_id")?, entry.get("time")?.as_f64()?),
                ))
            })
            .collect(),
    )
}

/// After a re-cut's junction rows are written, compare each record they hold
/// with the one the era snapshot the re-cut event carried, and write one
/// [`KIND_PR_REBASED`] row per sport and direction whose record moved. A
/// record that merely gained precision is not a move: times compare to the
/// millisecond.
pub(in crate::persistence::sections) fn record_pr_rebase_on(
    conn: &rusqlite::Connection,
    section_id: &str,
    recut_details: Option<&str>,
) -> rusqlite::Result<()> {
    let era: serde_json::Value = recut_details
        .and_then(|d| serde_json::from_str(d).ok())
        .unwrap_or(serde_json::Value::Null);
    let Some(before) = era_records(&era) else {
        return Ok(());
    };
    let now = current_prs_on(conn, section_id);
    let keys: std::collections::BTreeSet<&(String, String)> =
        before.keys().chain(now.keys()).collect();
    for key in keys {
        let (from_activity, from_time) = match before.get(key) {
            Some((a, t)) => (Some(a.clone()), Some(*t)),
            None => (None, None),
        };
        let (to_activity, to_time) = match now.get(key) {
            Some((a, t)) => (Some(a.clone()), Some(*t)),
            None => (None, None),
        };
        let same_time = match (from_time, to_time) {
            (Some(a), Some(b)) => (a - b).abs() < 0.001,
            (None, None) => true,
            _ => false,
        };
        if from_activity == to_activity && same_time {
            continue;
        }
        let (sport, direction) = key;
        let details = serde_json::json!({
            "sport": sport,
            "direction": direction,
            "from_activity_id": from_activity,
            "from_time": from_time,
            "to_activity_id": to_activity,
            "to_time": to_time,
            "basis": PR_BASIS_CURRENT_EXTENT,
        });
        write_change_on(
            conn,
            ChangeDraft::new(section_id, KIND_PR_REBASED, Actor::Detector)
                .details(Some(details.to_string())),
        )?;
    }
    Ok(())
}

/// Write the ledger rows for every typed name whose holder differs between
/// `before`, the section each intent stood on, and a resolution of the overlay
/// after the write: [`KIND_NAME_RELEASED`] on the section that showed it and
/// [`KIND_NAME_TAKEN`] on the one that shows it now. The overlay is derived at
/// read time, so a catalogue write is the only place a move can be seen: the
/// caller resolves it before and after the write. A name a restore placed
/// takes no row where it first lands: the record's ledger carries it.
pub(in crate::persistence::sections) fn record_name_moves_on(
    conn: &rusqlite::Connection,
    before: &std::collections::BTreeMap<String, Option<String>>,
    after: &super::super::named::NamedOverlay,
) -> rusqlite::Result<()> {
    for corridor in &after.corridors {
        let from = before
            .get(&corridor.intent_id)
            .and_then(|section| section.as_deref());
        let to = corridor.section_id.as_deref();
        if from == to {
            continue;
        }
        let details = serde_json::json!({
            "name": corridor.name,
            "from": from,
            "to": to,
        })
        .to_string();
        if let Some(from) = from {
            write_change_on(
                conn,
                ChangeDraft::new(from, KIND_NAME_RELEASED, Actor::Detector)
                    .details(Some(details.clone()))
                    .names(Some(&after.by_section)),
            )?;
        }
        // A restored name finding its ground for the first time is the restore
        // placing it, and the record's own ledger already says how the name came.
        let placed_by_restore = from.is_none()
            && corridor
                .intent_id
                .starts_with(crate::persistence::record_restore::RESTORED_INTENT_PREFIX);
        if let Some(to) = to.filter(|_| !placed_by_restore) {
            write_change_on(
                conn,
                ChangeDraft::new(to, KIND_NAME_TAKEN, Actor::Detector)
                    .details(Some(details))
                    .names(Some(&after.by_section)),
            )?;
        }
    }
    Ok(())
}
