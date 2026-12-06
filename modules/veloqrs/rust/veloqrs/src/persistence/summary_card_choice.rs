//! What the feed's summary card shows: its hero, whether the hero draws its
//! sparkline, and the supporting metrics beside it.
//!
//! The choice is stored under one settings key and decoded here, so the card,
//! its settings page and every widget placed with no choice of its own read
//! the same one. A widget placement that chose its own hero or supporting row
//! keeps that choice: this is only the default it falls back to.
//!
//! Builds up to 0.4.0 stored the choice as a JSON blob the app wrote under
//! another key. That blob is adopted once: decoded, written under the key, and
//! deleted, so it is never read again. A backup taken by such a build restores
//! the blob, and the next adoption takes it over the key, since a blob present
//! is always newer than the key it was adopted into.

use crate::widget_snapshot::SummaryPrefs;
use rusqlite::Connection;

use crate::persistence::settings::settings_keys::{LEGACY_SUMMARY_CARD, SUMMARY_CARD};

/// The metrics the card can draw as its hero, each with its own sparkline, in
/// the picker's order.
pub const HERO_METRICS: &[&str] = &["fitness", "form", "hrv"];

/// Every metric the card can draw.
pub const METRICS: &[&str] = &[
    "hrv",
    "rhr",
    "weekHours",
    "weekCount",
    "ftp",
    "thresholdPace",
    "css",
    "fitness",
    "form",
    "weight",
];

/// How many supporting metrics the card draws beside its hero.
pub const SUPPORTING_MAX: usize = 4;

/// The card an athlete who has chosen nothing sees.
pub fn default_choice() -> SummaryPrefs {
    SummaryPrefs {
        enabled: true,
        hero_metric: "fitness".to_string(),
        show_sparkline: true,
        supporting_metrics: vec![
            "ftp".to_string(),
            "weekHours".to_string(),
            "weight".to_string(),
        ],
    }
}

/// A stored value read as a choice, or `None` when it is not one.
///
/// A field the value lacks takes the default. A field of the wrong type, a
/// hero or supporting metric the card does not know, makes the whole value
/// unreadable, since a value no build wrote is not a choice anyone made. A
/// known metric that cannot be the hero becomes fitness, the hero every build
/// has offered.
pub fn decode(json: &str) -> Option<SummaryPrefs> {
    let value: serde_json::Value = serde_json::from_str(json).ok()?;
    let object = value.as_object()?;
    let fallback = default_choice();

    let flag = |name: &str, default: bool| match object.get(name) {
        None => Some(default),
        Some(serde_json::Value::Bool(b)) => Some(*b),
        Some(_) => None,
    };
    let enabled = flag("enabled", fallback.enabled)?;
    let show_sparkline = flag("showSparkline", fallback.show_sparkline)?;

    let hero = match object.get("heroMetric") {
        None => fallback.hero_metric.clone(),
        Some(serde_json::Value::String(id)) if METRICS.contains(&id.as_str()) => id.clone(),
        Some(_) => return None,
    };
    let supporting = match object.get("supportingMetrics") {
        None => fallback.supporting_metrics.clone(),
        Some(serde_json::Value::Array(items)) => items
            .iter()
            .map(|item| {
                item.as_str()
                    .filter(|id| METRICS.contains(id))
                    .map(str::to_string)
            })
            .collect::<Option<Vec<_>>>()?,
        Some(_) => return None,
    };

    Some(settle(SummaryPrefs {
        enabled,
        hero_metric: hero,
        show_sparkline,
        supporting_metrics: supporting,
    }))
}

/// The choice held to what the card can draw: a hero it offers, each
/// supporting metric known and listed once, and no more of them than it draws.
pub fn settle(choice: SummaryPrefs) -> SummaryPrefs {
    let hero_metric = if HERO_METRICS.contains(&choice.hero_metric.as_str()) {
        choice.hero_metric
    } else {
        "fitness".to_string()
    };
    let mut supporting_metrics: Vec<String> = Vec::with_capacity(SUPPORTING_MAX);
    for id in choice.supporting_metrics {
        if supporting_metrics.len() == SUPPORTING_MAX {
            break;
        }
        if METRICS.contains(&id.as_str()) && !supporting_metrics.contains(&id) {
            supporting_metrics.push(id);
        }
    }
    SummaryPrefs {
        enabled: choice.enabled,
        hero_metric,
        show_sparkline: choice.show_sparkline,
        supporting_metrics,
    }
}

fn encode(choice: &SummaryPrefs) -> String {
    serde_json::to_string(choice).unwrap_or_default()
}

fn stored(conn: &Connection, key: &str) -> Option<String> {
    crate::persistence::settings::setting_from(conn, key)
        .ok()
        .flatten()
}

/// The choice the athlete stored, or `None` when they have stored none. A
/// blob not yet adopted is read as the choice, so a read before the adoption
/// shows what the adoption will write.
pub fn stored_choice(conn: &Connection) -> Option<SummaryPrefs> {
    stored(conn, LEGACY_SUMMARY_CARD)
        .and_then(|blob| decode(&blob))
        .or_else(|| stored(conn, SUMMARY_CARD).and_then(|value| decode(&value)))
}

/// The choice the card draws: the stored one, else the default.
pub fn read(conn: &Connection) -> SummaryPrefs {
    stored_choice(conn).unwrap_or_else(default_choice)
}

/// Store `choice`, settled, and answer what was stored.
pub fn write(conn: &Connection, choice: SummaryPrefs) -> rusqlite::Result<SummaryPrefs> {
    let settled = settle(choice);
    crate::persistence::settings::set_settings_on(
        conn,
        &[(SUMMARY_CARD.to_string(), encode(&settled))],
    )?;
    Ok(settled)
}

/// Take the blob an older build stored over the key, and delete it, in one
/// transaction. A blob that is not a choice is deleted and the key kept.
/// Answers whether there was a blob to adopt.
pub fn adopt_legacy(conn: &Connection) -> rusqlite::Result<bool> {
    let Some(blob) = stored(conn, LEGACY_SUMMARY_CARD) else {
        return Ok(false);
    };
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    if let Some(choice) = decode(&blob) {
        tx.execute(
            "INSERT INTO settings (key, value, updated_at)
             VALUES (?1, ?2, strftime('%s', 'now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value,
                                            updated_at = excluded.updated_at",
            rusqlite::params![SUMMARY_CARD, encode(&choice)],
        )?;
    }
    tx.execute("DELETE FROM settings WHERE key = ?1", [LEGACY_SUMMARY_CARD])?;
    tx.commit()?;
    Ok(true)
}

#[cfg(test)]
#[path = "tests/summary_card_choice.rs"]
mod tests;
