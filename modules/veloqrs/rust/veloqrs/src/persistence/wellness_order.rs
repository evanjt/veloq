//! The order the athlete gives the library's connectors, and the one
//! connector they may take wellness from alone.
//!
//! The one owner of both. They are two settings the record backup carries:
//! the connectors in order, and the connector wellness comes from only.
//! `wellness_resolve` is given the result as its [`Order`]; changing either
//! resolves every wellness day again from the rows each source holds, so
//! switching back gives back the days it had.

use rusqlite::{Connection, Result as SqlResult};

use super::library::sources::{self, FfiSourceKind};
use super::settings::{intervals_profile, setting_from};
use super::wellness_resolve::{DEFAULT_CONNECTORS, Order, Source};
use super::wellness_store::{in_savepoint, resolve_all};

/// The connectors in the athlete's order, a JSON list of source words.
pub(crate) const ORDER_KEY: &str = "__wellness_connector_order";
/// The one connector wellness comes from, as its source word. Absent when
/// the order decides.
pub(crate) const EXCLUSIVE_KEY: &str = "__wellness_exclusive";

/// The connectors the athlete orders and the one they chose, as the settings
/// screen shows them.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWellnessConnectors {
    /// The connected connectors that serve wellness, the first winning where
    /// two give the same figure.
    pub order: Vec<FfiSourceKind>,
    /// The connector wellness comes from alone, none when the order decides.
    pub exclusive: Option<FfiSourceKind>,
    /// Whether intervals.icu pulls the athlete's Garmin wellness, while a
    /// Garmin key is connected and the intervals.icu source is not removed.
    pub intervals_pulls_garmin: bool,
}

/// The connector a source kind is, none for a kind that serves no wellness.
fn connector(kind: FfiSourceKind) -> Option<Source> {
    match kind {
        FfiSourceKind::Intervals => Some(Source::INTERVALS),
        FfiSourceKind::Garmin => Some(Source::GARMIN),
        FfiSourceKind::HealthConnect => Some(Source::HEALTH_CONNECT),
        FfiSourceKind::AppleHealth => Some(Source::APPLE_HEALTH),
        FfiSourceKind::Files => Some(Source::FILES),
        FfiSourceKind::Phone => None,
    }
}

fn kind_of(source: Source) -> Option<FfiSourceKind> {
    DEFAULT_CONNECTORS
        .contains(&source)
        .then(|| FfiSourceKind::parse(source.as_str()))
        .flatten()
}

fn stored_order(conn: &Connection) -> SqlResult<Vec<Source>> {
    let words: Vec<String> = setting_from(conn, ORDER_KEY)?
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default();
    let mut order: Vec<Source> = Vec::new();
    for source in words
        .iter()
        .filter_map(|word| FfiSourceKind::parse(word))
        .filter_map(connector)
    {
        if !order.contains(&source) {
            order.push(source);
        }
    }
    Ok(order)
}

/// The exclusive connector, when it is still connected. One that was removed
/// would leave every day empty, so it reads as none.
fn stored_exclusive(conn: &Connection) -> SqlResult<Option<FfiSourceKind>> {
    let Some(kind) = setting_from(conn, EXCLUSIVE_KEY)?
        .as_deref()
        .and_then(FfiSourceKind::parse)
    else {
        return Ok(None);
    };
    Ok((connector(kind).is_some() && sources::is_enabled(conn, kind)?).then_some(kind))
}

/// The order the resolver tries sources in.
pub(crate) fn resolver_order(conn: &Connection) -> SqlResult<Order> {
    let exclusive = stored_exclusive(conn)?.and_then(connector);
    Ok(Order::from_connectors(&stored_order(conn)?, exclusive))
}

/// The order a library's sources answer a threshold in before the athlete
/// gives one: intervals.icu, Garmin, the files, then the phone's.
const THRESHOLD_DEFAULT: [FfiSourceKind; 6] = [
    FfiSourceKind::Intervals,
    FfiSourceKind::Garmin,
    FfiSourceKind::Files,
    FfiSourceKind::Phone,
    FfiSourceKind::HealthConnect,
    FfiSourceKind::AppleHealth,
];

/// The sources in the order a threshold is taken from them: the athlete's
/// connector order, then every kind it leaves out in the default order. A
/// removed source keeps its place; one that holds figures after removal,
/// intervals.icu, is read last by the caller. On a day before the earliest
/// ride intervals.icu scored, the caller reads it after the figures the others
/// gave in force on that day. A failed
/// read answers the default order.
pub(crate) fn threshold_order(conn: &Connection) -> Vec<FfiSourceKind> {
    let stored = stored_order(conn).unwrap_or_else(|e| {
        log::warn!("veloqrs: [thresholds] connector order read failed: {e}");
        Vec::new()
    });
    let mut order: Vec<FfiSourceKind> = Vec::new();
    for kind in stored
        .into_iter()
        .filter_map(kind_of)
        .chain(THRESHOLD_DEFAULT)
    {
        if !order.contains(&kind) {
            order.push(kind);
        }
    }
    order
}

/// Whether intervals.icu pulls the athlete's Garmin wellness. The stored
/// profile holds the switch, which reads as unknown once the intervals.icu
/// source is removed, so the removal is checked here as the profile checks it.
fn intervals_pulls_garmin(conn: &Connection) -> SqlResult<bool> {
    let says =
        intervals_profile(conn).and_then(|body| body.garmin_downloads_wellness) == Some(true);
    Ok(says
        && sources::is_enabled(conn, FfiSourceKind::Garmin)?
        && !sources::is_removed(conn, FfiSourceKind::Intervals)?)
}

/// The connected connectors in the athlete's order, which later ones follow
/// in the default order, and the exclusive choice.
pub fn connectors(conn: &Connection) -> SqlResult<FfiWellnessConnectors> {
    let stored = stored_order(conn)?;
    let ranked: Vec<Source> = stored
        .iter()
        .chain(DEFAULT_CONNECTORS.iter())
        .copied()
        .collect();
    let mut order: Vec<FfiSourceKind> = Vec::new();
    for source in ranked {
        if let Some(kind) = kind_of(source)
            && !order.contains(&kind)
            && sources::is_enabled(conn, kind)?
        {
            order.push(kind);
        }
    }
    Ok(FfiWellnessConnectors {
        order,
        exclusive: stored_exclusive(conn)?,
        intervals_pulls_garmin: intervals_pulls_garmin(conn)?,
    })
}

/// Write one setting inside the savepoint the caller holds, which the
/// settings writer's own transaction could not nest in.
fn write(conn: &Connection, key: &str, value: &str) -> SqlResult<()> {
    conn.execute(
        "INSERT INTO settings (key, value, updated_at)
         VALUES (?1, ?2, strftime('%s', 'now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value,
                                        updated_at = excluded.updated_at",
        [key, value],
    )?;
    Ok(())
}

/// Store the athlete's order and choice, and resolve every wellness day
/// again. A kind that serves no wellness is left out, and a choice that is
/// not connected is cleared. Answers the days the write changed, none when
/// the same order decides the same figures.
pub fn set_connectors(
    conn: &Connection,
    order: &[FfiSourceKind],
    exclusive: Option<FfiSourceKind>,
) -> SqlResult<Vec<String>> {
    let mut kept: Vec<FfiSourceKind> = order
        .iter()
        .copied()
        .filter(|kind| connector(*kind).is_some())
        .collect();
    // A source missing from the list is one that was removed, and it keeps
    // its place among the others so the days its rows still serve keep
    // their order.
    // The previous order is the stored list filled out with the default
    // order, since an athlete who never reordered has none stored. A kind the
    // list does not hold is kept only when it was removed.
    let stored = stored_order(conn)?;
    let previous: Vec<Source> = stored
        .iter()
        .chain(DEFAULT_CONNECTORS.iter())
        .copied()
        .fold(Vec::new(), |mut all, source| {
            if !all.contains(&source) {
                all.push(source);
            }
            all
        });
    for (place, source) in previous.into_iter().enumerate() {
        if let Some(kind) = kind_of(source)
            && !kept.contains(&kind)
            && (stored.contains(&source) || sources::is_removed(conn, kind)?)
        {
            kept.insert(place.min(kept.len()), kind);
        }
    }
    let words: Vec<&str> = kept.iter().map(|kind| kind.as_str()).collect();
    let json = serde_json::to_string(&words)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    let exclusive = match exclusive {
        Some(kind) if connector(kind).is_some() && sources::is_enabled(conn, kind)? => Some(kind),
        _ => None,
    };
    in_savepoint(conn, "wellness_connectors", |conn| {
        write(conn, ORDER_KEY, &json)?;
        match exclusive {
            Some(kind) => write(conn, EXCLUSIVE_KEY, kind.as_str())?,
            None => {
                conn.execute("DELETE FROM settings WHERE key = ?1", [EXCLUSIVE_KEY])?;
            }
        }
        resolve_all(conn)
    })
}

/// Clear the choice of `kind` as the one connector wellness comes from, and
/// resolve every day again so the days its removal leaves to the others show
/// them. Does nothing when `kind` was not the choice.
pub(crate) fn forget_source(conn: &Connection, kind: FfiSourceKind) -> SqlResult<Vec<String>> {
    let chosen = setting_from(conn, EXCLUSIVE_KEY)?
        .as_deref()
        .and_then(FfiSourceKind::parse);
    if chosen != Some(kind) {
        return Ok(Vec::new());
    }
    in_savepoint(conn, "wellness_forget_source", |conn| {
        conn.execute("DELETE FROM settings WHERE key = ?1", [EXCLUSIVE_KEY])?;
        resolve_all(conn)
    })
}

#[cfg(test)]
#[path = "tests/wellness_order.rs"]
mod tests;
