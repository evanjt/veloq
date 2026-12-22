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
pub(super) fn rebuild_daily_eftp(conn: &Connection) -> SqlResult<usize> {
    let rides = load_rides(conn, "power", "Ride")?;
    let stored: std::collections::HashMap<String, f64> = conn
        .prepare("SELECT date, eftp FROM wellness_computed WHERE eftp IS NOT NULL")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<SqlResult<_>>()?;
    let served = served_eftp_days(conn)?;
    let held = FitState::load(conn, EFTP_FIT_STATE_KEY, &eftp_digest(conn)?);
    let mut dirty = held
        .as_ref()
        .map(|held| held.changed_days(&rides, |_| false, EFTP_WINDOW_DAYS));
    if let (Some(held), Some(dirty)) = (&held, dirty.as_mut()) {
        dirty.extend(
            held.served
                .symmetric_difference(&served.keys().cloned().collect())
                .filter_map(|date| day_of_date(date)),
        );
    }
    let mut in_force: std::collections::BTreeMap<String, f64> = served.clone();
    let mut by_day: std::collections::BTreeMap<i64, Vec<&RideCurve>> =
        std::collections::BTreeMap::new();
    for ride in &rides {
        by_day
            .entry(ride.at.div_euclid(DAY_S))
            .or_default()
            .push(ride);
    }
    let mut fitted = 0;
    let mut owed = Vec::new();
    let mut wanted: std::collections::HashMap<String, (i64, f64, f64, String)> =
        std::collections::HashMap::new();
    for (&day, of_day) in &by_day {
        let date = chrono::DateTime::from_timestamp(day * DAY_S, 0)
            .map(|t| t.date_naive().to_string())
            .unwrap_or_default();
        if served.contains_key(&date) {
            continue;
        }
        let eftp = if dirty.as_ref().is_none_or(|dirty| dirty.contains(&day)) {
            fitted += 1;
            let end = (day + 1) * DAY_S;
            let inside = rides_between(&rides, end - EFTP_WINDOW_DAYS * DAY_S, end);
            eftp_of(&best_of(&inside, POWER_DURATIONS.len(), Sense::Highest))
        } else {
            stored.get(&date).copied()
        };
        let Some(eftp) = eftp else {
            continue;
        };
        let shown = eftp.round();
        let before = in_force
            .range(..date.clone())
            .next_back()
            .map(|(_, held)| *held);
        in_force.insert(date.clone(), shown);
        if let Some(before) = before.filter(|held| *held != shown)
            && let Some((id, name, at)) = highest_ride_of_day(of_day)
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
    reconcile_phone_marks(conn, &wanted)?;
    FitState::of(
        &rides,
        |_| false,
        served.into_keys().collect(),
        eftp_digest(conn)?,
    )
    .save(conn, EFTP_FIT_STATE_KEY)?;
    Ok(fitted)
}

/// The rides starting in `[from, to)`, out of rides sorted by start.
fn rides_between(rides: &[RideCurve], from: i64, to: i64) -> Vec<&RideCurve> {
    let lo = rides.partition_point(|r| r.at < from);
    let hi = rides.partition_point(|r| r.at < to);
    rides[lo..hi].iter().collect()
}

pub(crate) const EFTP_FIT_STATE_KEY: &str = "curves_local.fit.eftp";
pub(crate) const PACE_FIT_STATE_PREFIX: &str = "curves_local.fit.pace.";

/// What the last fit of a figure was made from: each ride's start and a hash of
/// its curve, the days intervals.icu served, and a digest of the figures it
/// left stored. A day whose window holds the same rides as then, with the
/// figures still as left, is not worked out again.
#[derive(Default, PartialEq, serde::Serialize, serde::Deserialize)]
struct FitState {
    rides: std::collections::BTreeMap<String, (i64, u64)>,
    served: std::collections::BTreeSet<String>,
    stored: String,
}

impl FitState {
    fn of(
        rides: &[RideCurve],
        flag: impl Fn(&RideCurve) -> bool,
        served: std::collections::BTreeSet<String>,
        stored: String,
    ) -> Self {
        Self {
            rides: rides
                .iter()
                .map(|r| (r.id.clone(), (r.at, curve_hash(r, flag(r)))))
                .collect(),
            served,
            stored,
        }
    }

    /// The state kept under `key`, when it was left beside `stored`.
    fn load(conn: &Connection, key: &str, stored: &str) -> Option<Self> {
        let raw = crate::persistence::settings::setting_from(conn, key).ok()??;
        serde_json::from_str::<Self>(&raw)
            .ok()
            .filter(|held| held.stored == stored)
    }

    fn save(&self, conn: &Connection, key: &str) -> SqlResult<()> {
        let raw = serde_json::to_string(self).unwrap_or_default();
        if crate::persistence::settings::setting_from(conn, key)?.as_deref() == Some(&raw) {
            return Ok(());
        }
        conn.execute(
            "INSERT INTO settings (key, value, updated_at)
             VALUES (?1, ?2, strftime('%s', 'now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, raw],
        )?;
        Ok(())
    }

    /// The days whose trailing window of `window` days holds a ride added,
    /// removed or changed since this state: each such ride's own day and the
    /// days after it that still reach it.
    fn changed_days(
        &self,
        rides: &[RideCurve],
        flag: impl Fn(&RideCurve) -> bool,
        window: i64,
    ) -> std::collections::BTreeSet<i64> {
        let mut starts: Vec<i64> = Vec::new();
        let mut now_held = std::collections::HashSet::new();
        for ride in rides {
            now_held.insert(ride.id.as_str());
            let sig = (ride.at, curve_hash(ride, flag(ride)));
            match self.rides.get(&ride.id) {
                Some(held) if *held == sig => {}
                Some((was, _)) => starts.extend([*was, ride.at]),
                None => starts.push(ride.at),
            }
        }
        starts.extend(
            self.rides
                .iter()
                .filter(|(id, _)| !now_held.contains(id.as_str()))
                .map(|(_, (was, _))| *was),
        );
        starts
            .into_iter()
            .flat_map(|at| {
                let day = at.div_euclid(DAY_S);
                day..day + window
            })
            .collect()
    }
}

/// A hash of a ride's curve and `flag`, the same across builds.
fn curve_hash(ride: &RideCurve, flag: bool) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut take = |byte: u8| {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    };
    take(u8::from(flag));
    for value in &ride.points {
        value
            .to_bits()
            .to_le_bytes()
            .into_iter()
            .for_each(&mut take);
    }
    hash
}

/// The count and sum, in thousandths, of the eFTP figures stored.
fn eftp_digest(conn: &Connection) -> SqlResult<String> {
    conn.query_row(
        "SELECT COUNT(eftp), COALESCE(SUM(CAST(ROUND(eftp * 1000) AS INTEGER)), 0)
           FROM wellness_computed WHERE eftp IS NOT NULL",
        [],
        |row| {
            Ok(format!(
                "{}:{}",
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?
            ))
        },
    )
}

/// The day number of a `YYYY-MM-DD` date.
fn day_of_date(date: &str) -> Option<i64> {
    let date = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;
    Some(
        date.and_hms_opt(0, 0, 0)?
            .and_utc()
            .timestamp()
            .div_euclid(DAY_S),
    )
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
fn highest_ride_of_day(of_day: &[&RideCurve]) -> Option<(String, String, i64)> {
    of_day
        .iter()
        .filter_map(|r| {
            let own = best_of(&[r], POWER_DURATIONS.len(), Sense::Highest);
            eftp_of(&own).map(|eftp| (eftp, *r))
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
pub(super) fn rebuild_pace_history(conn: &Connection) -> SqlResult<usize> {
    let window = super::super::derivations::pooled::SYNC_PACE_WINDOW_DAYS;
    let mut fitted = 0;
    for sport in ["Run", "Swim"] {
        let rides = load_rides(conn, "pace", sport)?;
        let unserved: std::collections::HashSet<String> = load_unserved_rides(conn, "pace", sport)?
            .into_iter()
            .map(|ride| ride.id)
            .collect();
        let is_unserved = |ride: &RideCurve| unserved.contains(&ride.id);
        let key = format!("{PACE_FIT_STATE_PREFIX}{sport}");
        let held = FitState::load(conn, &key, &pace_digest(conn, sport, window)?);
        let dirty = held
            .as_ref()
            .map(|held| held.changed_days(&rides, is_unserved, window));
        let mut days: Vec<i64> = rides
            .iter()
            .filter(|ride| unserved.contains(&ride.id))
            .map(|ride| ride.at.div_euclid(DAY_S))
            .filter(|day| dirty.as_ref().is_none_or(|dirty| dirty.contains(day)))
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
            fitted += 1;
            let end = (day + 1) * DAY_S;
            let inside = rides_between(&rides, end - window * DAY_S, end);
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
        FitState::of(
            &rides,
            is_unserved,
            std::collections::BTreeSet::new(),
            pace_digest(conn, sport, window)?,
        )
        .save(conn, &key)?;
    }
    Ok(fitted)
}

/// The count of threshold pace readings stored for `sport` over `window` days.
fn pace_digest(conn: &Connection, sport: &str, window: i64) -> SqlResult<String> {
    conn.query_row(
        "SELECT COUNT(*) FROM pace_history WHERE sport_type = ?1 AND window_days = ?2",
        params![sport, window],
        |row| Ok(row.get::<_, i64>(0)?.to_string()),
    )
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
