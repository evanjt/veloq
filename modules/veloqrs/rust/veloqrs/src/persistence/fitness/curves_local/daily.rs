//! What an earlier build fitted on the phone and a day's eFTP a phone source
//! holds. Nothing is fitted here: a day shows the eFTP and the threshold pace a
//! source served, or none.

use rusqlite::{Connection, Result as SqlResult, params};
use serde_json::{Value, json};

use super::*;

/// Clear every daily eFTP an earlier build fitted here, with the change marks
/// it wrote from them and the state it kept of the fit. A day shows the eFTP a
/// source served, or none. A mark whose ride carries intervals.icu's own change
/// is the server's and stays. Answers how many days lost a fitted figure, so a
/// library holding none writes nothing.
pub(super) fn clear_fitted_eftp(conn: &Connection) -> SqlResult<usize> {
    let dates: Vec<String> = conn
        .prepare("SELECT date FROM wellness_computed WHERE eftp IS NOT NULL")?
        .query_map([], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    crate::persistence::wellness_store::clear_computed_eftp_on(conn, &dates)?;
    clear_phone_marks(conn)?;
    conn.execute(
        "DELETE FROM settings WHERE key = ?1",
        [FITTED_EFTP_STATE_KEY],
    )?;
    Ok(dates.len())
}

/// The keys earlier builds kept the state of the daily eFTP fit and of the pace
/// fit under, cleared with the figures those fits wrote.
pub(crate) const FITTED_EFTP_STATE_KEY: &str = "curves_local.fit.eftp";
pub(crate) const PACE_FIT_STATE_PREFIX: &str = "curves_local.fit.pace.";

/// Set once the figures an earlier build fitted have been cleared, so the
/// clearing never reaches a reading stored after it.
pub(crate) const FITTED_FIGURES_CLEARED_KEY: &str = "curves_local.fitted_figures_cleared";

/// Delete the eFTP change marks the phone wrote. A mark whose ride carries
/// intervals.icu's own change in its body belongs to the server and stays.
fn clear_phone_marks(conn: &Connection) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM eftp_changes
          WHERE NOT EXISTS (
                SELECT 1 FROM activity_bodies b WHERE b.activity_id = eftp_changes.activity_id
                   AND CASE WHEN json_valid(b.raw)
                            THEN COALESCE(json_extract(b.raw, '$.icu_rolling_ftp_delta'), 0)
                            ELSE 0 END != 0)",
        [],
    )?;
    Ok(())
}

/// Clear, once, the critical speeds an earlier build fitted on the phone and
/// the state it kept of them. The critical power models it wrote into library
/// curve bodies are not cleared here: those bodies are worked out again, with
/// no model, by the pass this one precedes.
///
/// The threshold pace history does not say which of its readings were fitted,
/// but a reading was fitted only for a day on which the library holds a run or
/// swim intervals.icu does not serve, and was never written over a day that
/// already held one. So a reading on such a day is taken out, and every other
/// reading, which only a server served, stays, as does the reading of the day
/// the stored server body ends on, which the server just served.
///
/// A mark in settings says it was done: a reading stored afterwards, served
/// on a day with a phone-only run, is not the clearing's.
pub(super) fn clear_fitted_figures(conn: &Connection) -> SqlResult<()> {
    if crate::persistence::settings::setting_from(conn, FITTED_FIGURES_CLEARED_KEY)?.is_some() {
        return Ok(());
    }
    let window = super::super::derivations::pooled::SYNC_PACE_WINDOW_DAYS;
    for sport in ["Run", "Swim"] {
        let family = crate::sport::sql_list(&crate::sport::family_of(sport));
        conn.execute(
            &format!(
                "DELETE FROM pace_history
                  WHERE sport_type = ?1 AND window_days = ?2
                    AND EXISTS (
                        SELECT 1 FROM activity_metrics m
                         WHERE m.sport_type IN ({family})
                           AND m.date >= pace_history.date
                           AND m.date < pace_history.date + {DAY_S}
                           AND {unserved})
                    AND date IS NOT (
                        SELECT CAST(strftime('%s', substr(
                                   json_extract(c.raw, '$.list[0].end_date_local'), 1, 10))
                                    AS INTEGER)
                          FROM curve_bodies c
                         WHERE c.kind = 'pace' AND c.sport = pace_history.sport_type
                           AND c.days = ?2 AND c.gap = 0 AND c.source != ?3
                           AND json_valid(c.raw))",
                unserved = crate::persistence::ride_sources::unserved_sql!("m.activity_id"),
            ),
            params![sport, window, SOURCE_LOCAL],
        )?;
    }
    conn.execute(
        "DELETE FROM settings WHERE substr(key, 1, length(?1)) = ?1",
        [PACE_FIT_STATE_PREFIX],
    )?;
    conn.execute(
        "INSERT INTO settings (key, value, updated_at)
         VALUES (?1, '1', strftime('%s', 'now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        [FITTED_FIGURES_CLEARED_KEY],
    )?;
    Ok(())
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
