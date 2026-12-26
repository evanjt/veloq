//! The three settings the athlete sets for Veloq on the watch, and which watch confirmed them.
//!
//! The athlete's choice is a `settings` row, so a backup carries it. A watch confirms a value only
//! in its own `held` answer, so a setting reads as waiting until the watch names the value chosen,
//! and a setting sent and never answered stays owed.

use std::collections::HashMap;

use rusqlite::{Connection, Result as SqlResult, params};
use serde_json::{Value, json};

/// A setting the watch reads: the key it is named by on the link, and the row that holds the
/// athlete's choice. Each starts on, which is how the field behaved before there were settings.
const SETTINGS: [(&str, &str); 3] = [
    ("show_sections", "watch_show_sections"),
    ("buzz_finish", "watch_buzz_finish"),
    ("buzz_rest", "watch_buzz_rest"),
];

/// One setting for one watch: the athlete's choice, and whether the watch confirmed it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWatchSetting {
    pub key: String,
    pub on: bool,
    pub confirmed: bool,
}

fn row_of(key: &str) -> Option<&'static str> {
    SETTINGS
        .iter()
        .find(|(k, _)| *k == key)
        .map(|(_, row)| *row)
}

fn chosen(conn: &Connection, row: &str) -> bool {
    super::settings::setting_from(conn, row)
        .ok()
        .flatten()
        .is_none_or(|value| value != "0")
}

/// Stores the athlete's choice for `key`. A key the watch does not read is refused.
pub(crate) fn set(conn: &Connection, key: &str, on: bool) -> Result<(), String> {
    let row = row_of(key).ok_or_else(|| format!("the watch has no setting {key}"))?;
    super::settings::set_settings_on(
        conn,
        &[(row.to_string(), if on { "1" } else { "0" }.to_string())],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

fn held(conn: &Connection, watch_id: &str) -> SqlResult<HashMap<String, bool>> {
    conn.prepare("SELECT key, held_value FROM watch_settings WHERE watch_id = ?1")?
        .query_map([watch_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? != 0))
        })?
        .collect()
}

/// Each setting with the athlete's choice and whether `watch_id` confirmed that value.
pub(crate) fn read(conn: &Connection, watch_id: &str) -> SqlResult<Vec<FfiWatchSetting>> {
    let held = held(conn, watch_id)?;
    Ok(SETTINGS
        .iter()
        .map(|(key, row)| {
            let on = chosen(conn, row);
            FfiWatchSetting {
                key: (*key).to_string(),
                on,
                confirmed: held.get(*key) == Some(&on),
            }
        })
        .collect())
}

/// What the watch is owed as a batch's `o`: every setting it has not confirmed at the chosen
/// value, 1 or 0. `None` when it holds them all.
pub(crate) fn owed(conn: &Connection, watch_id: &str) -> SqlResult<Option<Value>> {
    let mut owed = serde_json::Map::new();
    for setting in read(conn, watch_id)? {
        if !setting.confirmed {
            owed.insert(setting.key, json!(i32::from(setting.on)));
        }
    }
    Ok((!owed.is_empty()).then_some(Value::Object(owed)))
}

/// Records the settings a watch named as held, `{key: 1 or 0}`. A key the watch does not read or
/// a value that is not a number is passed over.
pub(crate) fn record_held(
    conn: &Connection,
    watch_id: &str,
    named: &serde_json::Map<String, Value>,
    now: i64,
) -> SqlResult<()> {
    let mut upsert = conn.prepare(
        "INSERT INTO watch_settings (watch_id, key, held_value, held_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (watch_id, key) DO UPDATE
         SET held_value = excluded.held_value, held_at = excluded.held_at",
    )?;
    for (key, value) in named {
        if let (Some(_), Some(number)) = (row_of(key), value.as_i64()) {
            upsert.execute(params![watch_id, key, i64::from(number != 0), now])?;
        }
    }
    Ok(())
}
