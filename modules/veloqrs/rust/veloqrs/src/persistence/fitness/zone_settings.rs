//! The zone bounds a sport is judged against, by kind: the sport settings
//! intervals.icu holds, else Veloq's defaults.
//!
//! The thresholds screen and the scoring of a ride from its streams both read
//! a sport's bounds through [`zone_bounds`], so the bands a ride's zone times
//! are binned into are the ones the screen names. The bounds an earlier build
//! let the athlete set sit in `zone_settings` under the sport's family; a
//! restore places them back and nothing reads them.

use super::sport_settings::{POWER_ZONE_OPEN_TOP_PERCENT, SportSettings};
use crate::FfiZoneSource;

/// The kind of reading a list of bounds bins.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ZoneKind {
    /// Bounds are the upper edge of each zone as a percent of FTP, the last one
    /// [`POWER_ZONE_OPEN_TOP_PERCENT`] for a top zone with no upper edge.
    Power,
    /// Bounds are the upper edge of each zone in bpm, or, from the defaults, as
    /// a percent of maximum heart rate.
    HeartRate,
    /// Bounds are the upper edge of each zone as a percent of threshold pace
    /// read as a speed, the last one [`POWER_ZONE_OPEN_TOP_PERCENT`] for a top
    /// zone with no upper edge.
    Pace,
}

impl ZoneKind {
    /// The name a row of the table carries.
    fn name(self) -> &'static str {
        match self {
            Self::Power => "power",
            Self::HeartRate => "hr",
            Self::Pace => "pace",
        }
    }

    fn named(name: &str) -> Option<Self> {
        [Self::Power, Self::HeartRate, Self::Pace]
            .into_iter()
            .find(|kind| kind.name() == name)
    }
}

/// A sport's bounds of one kind, each the upper edge of a zone, in ascending
/// order. From the sport settings, heart rate edges are bpm; by default they
/// are percents of maximum heart rate.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiZoneBounds")]
#[serde(rename_all = "camelCase")]
pub struct ZoneBounds {
    /// Unit: varies.
    pub upper: Vec<f64>,
    pub source: FfiZoneSource,
}

/// The upper edge of each power zone as a percent of FTP when the sport
/// settings list none. Zone 7 has no upper edge.
pub(crate) const DEFAULT_POWER_ZONE_PERCENTS: [f64; 7] = [
    55.0,
    75.0,
    90.0,
    105.0,
    120.0,
    150.0,
    POWER_ZONE_OPEN_TOP_PERCENT,
];

/// The upper edge of each pace zone as a percent of threshold pace, read as a
/// speed, when the sport settings list none. Zone 7 has no upper edge.
pub(crate) const DEFAULT_PACE_ZONE_PERCENTS: [f64; 7] = [
    77.5,
    87.7,
    94.3,
    100.0,
    103.4,
    111.5,
    POWER_ZONE_OPEN_TOP_PERCENT,
];

/// The most bounds one list may hold.
const MOST_ZONES: usize = 10;

/// Whether a list of zone edges is one to use: it has edges and every one is positive.
pub(crate) fn usable_bounds(bounds: &[f64]) -> bool {
    !bounds.is_empty() && bounds.iter().all(|b| b.is_finite() && *b > 0.0)
}

/// Why a list of bounds a backup carries is refused, or `None` when it is one
/// to keep: between one and [`MOST_ZONES`] positive numbers, each above the one
/// before it.
fn refusal(upper: &[f64]) -> Option<String> {
    if upper.is_empty() {
        return Some("a list of zones needs at least one bound".into());
    }
    if upper.len() > MOST_ZONES {
        return Some(format!("a list of zones holds at most {MOST_ZONES} bounds"));
    }
    if let Some(bad) = upper.iter().find(|b| !(b.is_finite() && **b > 0.0)) {
        return Some(format!("{bad} is not a positive number"));
    }
    if upper.windows(2).any(|pair| pair[1] <= pair[0]) {
        return Some("each bound must be above the one before it".into());
    }
    None
}

/// `upper` with the open top zone's edge on the end for the kinds that have
/// one, so a list typed without it bins the same as one that carries it.
fn with_open_top(kind: ZoneKind, mut upper: Vec<f64>) -> Vec<f64> {
    let open = matches!(kind, ZoneKind::Power | ZoneKind::Pace);
    if open && upper.last() != Some(&POWER_ZONE_OPEN_TOP_PERCENT) {
        upper.push(POWER_ZONE_OPEN_TOP_PERCENT);
    }
    upper
}

/// The default bounds of `kind`: power as percents of FTP, pace as percents of
/// threshold pace, heart rate as percents of maximum heart rate.
pub(crate) fn default_bounds(kind: ZoneKind) -> Vec<f64> {
    match kind {
        ZoneKind::Power => DEFAULT_POWER_ZONE_PERCENTS.to_vec(),
        ZoneKind::Pace => DEFAULT_PACE_ZONE_PERCENTS.to_vec(),
        ZoneKind::HeartRate => crate::persistence::screens::DEFAULT_HR_ZONE_UPPER_FRACTIONS
            .iter()
            .map(|f| (f * 100.0).round())
            .collect(),
    }
}

/// `sport`'s bounds of `kind`: the sport settings entry that covers the
/// sport, else the defaults.
pub(crate) fn zone_bounds(settings: &SportSettings, sport: &str, kind: ZoneKind) -> ZoneBounds {
    let listed = settings.entry_for(sport).map(|entry| match kind {
        ZoneKind::Power => entry.power_zones.as_slice(),
        ZoneKind::HeartRate => entry.hr_zones.as_slice(),
        ZoneKind::Pace => entry.pace_zones.as_slice(),
    });
    match listed.filter(|upper| usable_bounds(upper)) {
        Some(upper) => ZoneBounds {
            upper: upper.to_vec(),
            source: FfiZoneSource::SportSettings,
        },
        None => ZoneBounds {
            upper: default_bounds(kind),
            source: FfiZoneSource::Default,
        },
    }
}

/// Replace the row of `kind` under `key`.
fn write_zones(
    conn: &rusqlite::Connection,
    key: &str,
    kind: ZoneKind,
    upper: &[f64],
    set_at: i64,
) -> rusqlite::Result<()> {
    let raw = serde_json::to_string(&with_open_top(kind, upper.to_vec()))
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    conn.execute(
        "INSERT INTO zone_settings (sport_key, kind, bounds_json, set_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (sport_key, kind)
         DO UPDATE SET bounds_json = excluded.bounds_json, set_at = excluded.set_at",
        rusqlite::params![key, kind.name(), raw, set_at],
    )?;
    Ok(())
}

/// Place one row a backup carried, as it was written. A row with a kind this
/// build does not know, or bounds it would refuse, is refused with `false`.
pub(crate) fn place_zone_row(
    conn: &rusqlite::Connection,
    key: &str,
    kind: &str,
    bounds_json: &str,
    set_at: i64,
) -> rusqlite::Result<bool> {
    let Some(kind) = ZoneKind::named(kind) else {
        return Ok(false);
    };
    let Ok(upper) = serde_json::from_str::<Vec<f64>>(bounds_json) else {
        return Ok(false);
    };
    if refusal(&upper).is_some() {
        return Ok(false);
    }
    write_zones(conn, key, kind, &upper, set_at)?;
    Ok(true)
}

#[cfg(test)]
#[path = "tests/zone_settings.rs"]
mod tests;
