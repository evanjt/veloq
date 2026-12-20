//! The daily figures worked out here from a library's rides: the cycling eFTP of
//! each day, and the threshold pace of each day of a run or swim.

use rusqlite::{Connection, Result as SqlResult, params};
use serde_json::{Value, json};

use super::*;

/// The cycling eFTP of each day that holds a ride and that no source ahead of
/// Veloq gives one for: the fit over the rides in the 90 days up to and
/// including the day, served rides among them. A day whose stored figure
/// already equals the fit is not written again, so a build with nothing new
/// writes nothing. A day intervals.icu serves loses any figure fitted for it
/// earlier.
pub(super) fn rebuild_daily_eftp(conn: &Connection) -> SqlResult<()> {
    let rides = load_rides(conn, "power", "Ride")?;
    let stored: std::collections::HashMap<String, f64> = conn
        .prepare("SELECT date, eftp FROM wellness_computed WHERE eftp IS NOT NULL")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<SqlResult<_>>()?;
    let served = served_eftp_days(conn)?;
    let mut in_force: std::collections::BTreeMap<String, f64> = served.clone();
    let mut days: Vec<i64> = rides.iter().map(|r| r.at.div_euclid(DAY_S)).collect();
    days.dedup();
    let mut owed = Vec::new();
    let mut wanted: std::collections::HashMap<String, (i64, f64, f64, String)> =
        std::collections::HashMap::new();
    for day in days {
        let date = chrono::DateTime::from_timestamp(day * DAY_S, 0)
            .map(|t| t.date_naive().to_string())
            .unwrap_or_default();
        if served.contains_key(&date) {
            continue;
        }
        let end = (day + 1) * DAY_S;
        let start = end - EFTP_WINDOW_DAYS * DAY_S;
        let inside: Vec<&RideCurve> = rides
            .iter()
            .filter(|r| (start..end).contains(&r.at))
            .collect();
        let best = best_of(&inside, POWER_DURATIONS.len(), Sense::Highest);
        let Some(eftp) = eftp_of(&best) else {
            continue;
        };
        let shown = eftp.round();
        let before = in_force
            .range(..date.clone())
            .next_back()
            .map(|(_, held)| *held);
        in_force.insert(date.clone(), shown);
        if let Some(before) = before.filter(|held| *held != shown)
            && let Some((id, name, at)) = highest_ride_of_day(&rides, day)
        {
            wanted.insert(id, (at, shown, shown - before, name));
        }
        if stored.get(&date).is_some_and(|held| *held == eftp) {
            continue;
        }
        owed.push((
            date,
            crate::persistence::wellness_store::Computed::Eftp(eftp),
        ));
    }
    crate::persistence::wellness_store::write_computed_days(conn, &owed)?;
    let now_served: Vec<String> = stored
        .keys()
        .filter(|date| served.contains_key(*date))
        .cloned()
        .collect();
    crate::persistence::wellness_store::clear_computed_eftp_on(conn, &now_served)?;
    reconcile_phone_marks(conn, &wanted)
}

/// The cycling eFTP intervals.icu served on each day, by date.
fn served_eftp_days(conn: &Connection) -> SqlResult<std::collections::BTreeMap<String, f64>> {
    let mut stmt =
        conn.prepare("SELECT date, raw FROM wellness_intervals WHERE raw IS NOT NULL")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut days = std::collections::BTreeMap::new();
    for row in rows {
        let (date, raw) = row?;
        if let Some(eftp) = crate::persistence::wellness_resolve::served_eftp(Some(&raw)).1 {
            days.insert(date, eftp.round());
        }
    }
    Ok(days)
}

/// The ride of the day whose own curve gives the highest eFTP: its id, name
/// and start. A tie goes to the earlier ride.
fn highest_ride_of_day(rides: &[RideCurve], day: i64) -> Option<(String, String, i64)> {
    rides
        .iter()
        .filter(|r| r.at.div_euclid(DAY_S) == day)
        .filter_map(|r| {
            let own = best_of(&[r], POWER_DURATIONS.len(), Sense::Highest);
            eftp_of(&own).map(|eftp| (eftp, r))
        })
        .fold(
            None,
            |top: Option<(f64, &RideCurve)>, (eftp, r)| match top {
                Some((held, _)) if held >= eftp => top,
                _ => Some((eftp, r)),
            },
        )
        .map(|(_, r)| (r.id.clone(), r.name.clone(), r.at))
}

/// Make the change marks the phone owns the `wanted` ones: each as the id's
/// `(start, eftp, delta, name)`. A mark whose ride carries intervals.icu's own
/// change in its body belongs to the server and is left as it is.
fn reconcile_phone_marks(
    conn: &Connection,
    wanted: &std::collections::HashMap<String, (i64, f64, f64, String)>,
) -> SqlResult<()> {
    let served_mark = "EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = e.activity_id
        AND CASE WHEN json_valid(b.raw)
                 THEN COALESCE(json_extract(b.raw, '$.icu_rolling_ftp_delta'), 0) ELSE 0 END != 0)";
    let held: std::collections::HashMap<String, (f64, f64)> = conn
        .prepare(&format!(
            "SELECT e.activity_id, e.eftp, e.delta FROM eftp_changes e WHERE NOT {served_mark}"
        ))?
        .query_map([], |row| Ok((row.get(0)?, (row.get(1)?, row.get(2)?))))?
        .collect::<SqlResult<_>>()?;
    for id in held.keys().filter(|id| !wanted.contains_key(*id)) {
        conn.execute("DELETE FROM eftp_changes WHERE activity_id = ?1", [id])?;
    }
    for (id, (at, eftp, delta, name)) in wanted {
        if held.get(id) == Some(&(*eftp, *delta)) {
            continue;
        }
        let theirs: bool = conn.query_row(
            &format!(
                "SELECT EXISTS (SELECT 1 FROM eftp_changes e WHERE e.activity_id = ?1 AND {served_mark})"
            ),
            [id],
            |row| row.get(0),
        )?;
        if !theirs {
            conn.execute(
                "INSERT OR REPLACE INTO eftp_changes (activity_id, date, eftp, delta, activity_name)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, at, eftp, delta, name],
            )?;
        }
    }
    Ok(())
}

/// The threshold pace reading of each day with a ride intervals.icu does not
/// serve, for runs and swims: the critical speed over the 42 days up to and
/// including the day, served rides among them. A day that already holds a
/// reading, from a server body or an earlier build, is left as it is.
pub(super) fn rebuild_pace_history(conn: &Connection) -> SqlResult<()> {
    let window = super::super::derivations::pooled::SYNC_PACE_WINDOW_DAYS;
    for sport in ["Run", "Swim"] {
        let rides = load_rides(conn, "pace", sport)?;
        let unserved: std::collections::HashSet<String> = load_unserved_rides(conn, "pace", sport)?
            .into_iter()
            .map(|ride| ride.id)
            .collect();
        let mut days: Vec<i64> = rides
            .iter()
            .filter(|ride| unserved.contains(&ride.id))
            .map(|ride| ride.at.div_euclid(DAY_S))
            .collect();
        days.dedup();
        for day in days {
            let held: bool = conn.query_row(
                "SELECT EXISTS (SELECT 1 FROM pace_history
                  WHERE date = ?1 AND sport_type = ?2 AND window_days = ?3)",
                params![day * DAY_S, sport, window],
                |row| row.get(0),
            )?;
            if held {
                continue;
            }
            let end = (day + 1) * DAY_S;
            let inside: Vec<&RideCurve> = rides
                .iter()
                .filter(|r| (end - window * DAY_S..end).contains(&r.at))
                .collect();
            let best = best_of(&inside, PACE_DISTANCES.len(), Sense::Lowest);
            let Some(fit) =
                pace_fit(&best).filter(|fit| fit.critical.is_finite() && fit.critical > 0.0)
            else {
                continue;
            };
            let by = crate::persistence::fitness::derivations::pace_snapshot_activity(
                conn,
                sport,
                day * DAY_S,
                &pace_fit_holders(&best, &inside),
            )?;
            conn.execute(
                "INSERT INTO pace_history
                 (date, sport_type, critical_speed, d_prime, r2, window_days, activity_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    day * DAY_S,
                    sport,
                    fit.critical,
                    fit.prime,
                    fit.r2,
                    window,
                    by
                ],
            )?;
        }
    }
    Ok(())
}

/// Days the estimate of an FTP looks back over, the day itself included.
const ESTIMATE_YEAR_DAYS: i64 = 365;

/// The highest cycling eFTP the resolved wellness days hold in the year ending
/// on the day of `at`, whether the day's figure was served or fitted here.
/// `None` when no day in that year holds one. This is the one reader of the
/// stored daily eFTP as an FTP; nothing re-fits a curve.
pub(crate) fn highest_eftp_of_year(conn: &Connection, at: i64) -> Option<f64> {
    let end = chrono::DateTime::from_timestamp(at, 0)?.date_naive();
    let start = end - chrono::Duration::days(ESTIMATE_YEAR_DAYS - 1);
    let query = format!(
        "SELECT MAX(json_extract(j.value, '$.eftp')) FROM wellness w,
                json_each(w.raw, '$.sportInfo') j
         WHERE w.raw IS NOT NULL AND w.date >= ?1 AND w.date <= ?2
           AND json_extract(j.value, '$.type') IN ({})
           AND json_extract(j.value, '$.eftp') > 0",
        crate::sport::sql_list(crate::sport::CYCLING)
    );
    conn.query_row(&query, params![start.to_string(), end.to_string()], |row| {
        row.get::<_, Option<f64>>(0)
    })
    .ok()
    .flatten()
    .filter(|v| v.is_finite() && *v > 0.0)
}

/// Days the critical speed of a run is fitted over, the day itself included.
const PACE_ESTIMATE_DAYS: i64 = 90;

/// The critical speed, in metres per second, fitted over the stored pace curves
/// of the `sport` family's rides in the 90 days ending with the day of `at`.
/// `None` when those curves support no fit. This is the one reader of the stored
/// per-ride pace curves as a threshold speed.
pub(crate) fn critical_speed_of_trailing_days(
    conn: &Connection,
    sport: &str,
    at: i64,
) -> Option<f64> {
    let end = (at.div_euclid(DAY_S) + 1) * DAY_S;
    let (rides, _) = rides_ending(conn, "pace", sport, PACE_ESTIMATE_DAYS, end - 1).ok()?;
    let inside: Vec<&RideCurve> = rides
        .iter()
        .filter(|ride| ride.at >= end - PACE_ESTIMATE_DAYS * DAY_S)
        .collect();
    let best = best_of(&inside, PACE_DISTANCES.len(), Sense::Lowest);
    pace_fit(&best)
        .map(|fit| fit.critical)
        .filter(|v| v.is_finite() && *v > 0.0)
}

/// The day's wellness body with `eftp` set as its cycling `sportInfo` entry,
/// every other key kept. `None` when the body already carries a cycling entry
/// the server served, which stays as it is.
pub(crate) fn body_with_local_eftp(stored: Option<&str>, eftp: f64) -> Option<String> {
    let mut body: Value = stored
        .and_then(|raw| serde_json::from_str(raw).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}));
    let served = body
        .get("sportInfo")
        .and_then(Value::as_array)
        .is_some_and(|entries| {
            entries.iter().any(|e| {
                e.get("type")
                    .and_then(Value::as_str)
                    .is_some_and(crate::sport::is_cycling)
                    && e.get(ENTRY_MARK).and_then(Value::as_str) != Some(SOURCE_LOCAL)
            })
        });
    if served {
        return None;
    }
    let entries = body
        .as_object_mut()
        .and_then(|o| {
            o.entry("sportInfo")
                .or_insert_with(|| json!([]))
                .as_array_mut()
        })
        .map(|a| a.to_owned())
        .unwrap_or_default();
    let mut entries: Vec<Value> = entries
        .into_iter()
        .filter(|e| {
            !e.get("type")
                .and_then(Value::as_str)
                .is_some_and(crate::sport::is_cycling)
        })
        .collect();
    entries.push(json!({"type": "Ride", "eftp": eftp.round(), ENTRY_MARK: SOURCE_LOCAL}));
    body["sportInfo"] = Value::Array(entries);
    Some(body.to_string())
}
