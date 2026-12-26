//! What the feed's summary card shows: its hero, whether the hero draws its
//! sparkline, the period its plot covers, and the supporting metrics beside it.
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
pub const HERO_METRICS: &[&str] = &["fitness", "form", "hrv", "weekHours"];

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

/// The periods the card's plot steps through, in the Fitness page's order,
/// each under the app's period id with the trailing days it covers.
pub const PERIODS: [(&str, u32); 5] = [("7d", 7), ("1m", 30), ("3m", 90), ("6m", 180), ("1y", 365)];

/// Where [`DEFAULT_PERIOD`] sits in [`PERIODS`].
const DEFAULT_PERIOD_AT: usize = 1;

/// The period the card opens on, one month, and the one an unknown id reads as.
pub const DEFAULT_PERIOD: &str = PERIODS[DEFAULT_PERIOD_AT].0;

/// The longest period, which is how much of each line the widget snapshot carries.
pub const LONGEST_PERIOD_DAYS: u32 = PERIODS[PERIODS.len() - 1].1;

/// `period` as an id the card offers with its days, or the default's entry
/// for one it does not.
fn period_entry(period: &str) -> (&'static str, u32) {
    PERIODS
        .iter()
        .copied()
        .find(|(id, _)| *id == period)
        .unwrap_or(PERIODS[DEFAULT_PERIOD_AT])
}

/// `period` as an id the card offers, or the default for one it does not.
pub fn period_id(period: &str) -> &'static str {
    period_entry(period).0
}

/// The days `period` covers, or the default's for one the card does not offer.
pub fn period_days(period: &str) -> u32 {
    period_entry(period).1
}

/// The card an athlete who has chosen nothing sees.
pub fn default_choice() -> SummaryPrefs {
    SummaryPrefs {
        enabled: true,
        hero_metric: "fitness".to_string(),
        show_sparkline: true,
        show_fatigue_line: false,
        supporting_metrics: vec![
            "ftp".to_string(),
            "weekHours".to_string(),
            "weight".to_string(),
        ],
        period: DEFAULT_PERIOD.to_string(),
    }
}

/// The card a library with no fitness to draw sees: the week's time leads,
/// with its count and weight beside it, and no eFTP slot.
fn week_choice() -> SummaryPrefs {
    SummaryPrefs {
        hero_metric: "weekHours".to_string(),
        show_sparkline: false,
        supporting_metrics: vec!["weekCount".to_string(), "weight".to_string()],
        ..default_choice()
    }
}

/// The card an athlete who has chosen nothing sees in this library.
///
/// Fitness leads when a source brings it (intervals.icu is connected), when
/// the library already holds a served day of it, and in the demo library.
/// Otherwise the week's time leads. It follows what the library's sources can
/// bring and never one day's reading, so the card keeps its shape. A library
/// that cannot be read as such keeps the fitness card.
pub fn default_for(conn: &Connection) -> SummaryPrefs {
    use crate::persistence::library::sources::{fitness_held, is_enabled};
    use crate::persistence::settings::settings_keys::DEMO_LIBRARY;

    let demo = stored(conn, DEMO_LIBRARY).is_some();
    let brings_fitness = || -> rusqlite::Result<bool> {
        Ok(is_enabled(
            conn,
            crate::persistence::library::sources::FfiSourceKind::Intervals,
        )? || fitness_held(conn)?)
    };
    if demo || brings_fitness().unwrap_or(true) {
        default_choice()
    } else {
        week_choice()
    }
}

/// A stored value read as a choice, or `None` when it is not one.
///
/// A field the value lacks takes the default. A field of the wrong type, a
/// hero or supporting metric the card does not know, makes the whole value
/// unreadable, since a value no build wrote is not a choice anyone made. A
/// known metric that cannot be the hero becomes fitness, the hero every build
/// has offered. The period is the exception: builds up to 0.4.1 stored none,
/// so a period missing or unknown reads as the default and the rest stands.
pub fn decode(json: &str) -> Option<SummaryPrefs> {
    decode_over(json, &default_choice())
}

/// [`decode`] with a field the value lacks taking `fallback`'s.
fn decode_over(json: &str, fallback: &SummaryPrefs) -> Option<SummaryPrefs> {
    let value: serde_json::Value = serde_json::from_str(json).ok()?;
    let object = value.as_object()?;

    let flag = |name: &str, default: bool| match object.get(name) {
        None => Some(default),
        Some(serde_json::Value::Bool(b)) => Some(*b),
        Some(_) => None,
    };
    let enabled = flag("enabled", fallback.enabled)?;
    let show_sparkline = flag("showSparkline", fallback.show_sparkline)?;
    let show_fatigue_line = flag("showFatigueLine", fallback.show_fatigue_line)?;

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
    let period = object
        .get("period")
        .and_then(serde_json::Value::as_str)
        .map_or(DEFAULT_PERIOD, period_id);

    Some(settle(SummaryPrefs {
        enabled,
        hero_metric: hero,
        show_sparkline,
        show_fatigue_line,
        supporting_metrics: supporting,
        period: period.to_string(),
    }))
}

/// The choice held to what the card can draw: a hero it offers, each
/// supporting metric known and listed once, no more of them than it draws, and
/// a period it steps through.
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
        show_fatigue_line: choice.show_fatigue_line,
        supporting_metrics,
        period: period_id(&choice.period).to_string(),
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
    let fallback = default_for(conn);
    stored(conn, LEGACY_SUMMARY_CARD)
        .and_then(|blob| decode_over(&blob, &fallback))
        .or_else(|| stored(conn, SUMMARY_CARD).and_then(|value| decode_over(&value, &fallback)))
}

/// The choice the card draws: the stored one, else the default.
pub fn read(conn: &Connection) -> SummaryPrefs {
    stored_choice(conn).unwrap_or_else(|| default_for(conn))
}

/// The choice as stored: the hero and the supporting row only when they
/// differ from `default`, so a period or a switch never freezes a headline
/// nobody chose and the default can move with the library.
fn encode_over(choice: &SummaryPrefs, default: &SummaryPrefs) -> String {
    let mut value = serde_json::to_value(choice).unwrap_or_default();
    if let Some(object) = value.as_object_mut() {
        if choice.hero_metric == default.hero_metric {
            object.remove("heroMetric");
        }
        if choice.supporting_metrics == default.supporting_metrics {
            object.remove("supportingMetrics");
        }
    }
    value.to_string()
}

/// Store `choice`, settled, and answer what was stored.
pub fn write(conn: &Connection, choice: SummaryPrefs) -> rusqlite::Result<SummaryPrefs> {
    let settled = settle(choice);
    crate::persistence::settings::set_settings_on(
        conn,
        &[(
            SUMMARY_CARD.to_string(),
            encode_over(&settled, &default_for(conn)),
        )],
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
    let tx = crate::persistence::WriteTxn::begin(conn)?;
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
