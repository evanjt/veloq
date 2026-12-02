//! The three stored preference objects a linked browser shows, decoded into
//! named fields. The phone keeps each as one JSON string; the browser is told
//! the choices in them and nothing the phone keeps for itself, such as consent
//! flags and a pending unregister.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// The choices in the map preferences.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMapPreferences {
    /// `light`, `dark` or `satellite`.
    pub default_style: String,
    /// The Explore map's own style, none while it follows the default.
    pub explore_style: Option<String>,
    /// `off`, `smart` or `always`.
    pub terrain_mode: String,
    /// The sports that differ from the default, by activity type.
    pub sports: Vec<FfiLinkSportMapPreference>,
}

/// One sport's own map style and 3D terrain mode, each none where the sport
/// follows the default.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSportMapPreference {
    pub activity_type: String,
    pub style: Option<String>,
    pub terrain_mode: Option<String>,
}

/// The choices in the home summary card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSummaryCardPreferences {
    pub enabled: bool,
    /// `fitness`, `form` or `hrv`.
    pub hero_metric: String,
    pub show_sparkline: bool,
    pub supporting_metrics: Vec<String>,
}

/// The notification choices: the switch and the categories.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNotificationPreferences {
    pub enabled: bool,
    pub section_pr: bool,
    pub fitness_milestone: bool,
}

/// What `settings.preferences` answers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPreferences {
    pub maps: FfiLinkMapPreferences,
    pub summary_card: FfiLinkSummaryCardPreferences,
    pub notifications: FfiLinkNotificationPreferences,
}

pub const MAP_PREFERENCES_KEY: &str = "veloq-map-preferences";
pub const SUMMARY_CARD_KEY: &str = "dashboard_summary_card";
pub const NOTIFICATION_PREFERENCES_KEY: &str = "veloq-notification-preferences";

const MAP_STYLES: [&str; 3] = ["light", "dark", "satellite"];
const TERRAIN_MODES: [&str; 3] = ["off", "smart", "always"];
const HERO_METRICS: [&str; 3] = ["fitness", "form", "hrv"];
const METRICS: [&str; 10] = [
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

fn object(stored: Option<&str>) -> Option<serde_json::Map<String, Value>> {
    match serde_json::from_str(stored?).ok()? {
        Value::Object(map) => Some(map),
        _ => None,
    }
}

fn choice<'a>(value: Option<&'a Value>, allowed: &[&str]) -> Option<&'a str> {
    value
        .and_then(Value::as_str)
        .filter(|text| allowed.contains(text))
}

fn flag(value: Option<&Value>, default: bool) -> bool {
    value.and_then(Value::as_bool).unwrap_or(default)
}

fn default_maps() -> FfiLinkMapPreferences {
    FfiLinkMapPreferences {
        default_style: "light".into(),
        explore_style: None,
        terrain_mode: "smart".into(),
        sports: Vec::new(),
    }
}

fn boolean_mode(on: bool) -> &'static str {
    if on { "always" } else { "off" }
}

/// The map preferences as the phone reads them: an unreadable object, or a
/// default style the phone does not offer, is the defaults. An earlier release
/// stored 3D terrain as booleans, which read as `always` and `off`.
pub fn decode_maps(stored: Option<&str>) -> FfiLinkMapPreferences {
    let Some(map) = object(stored) else {
        return default_maps();
    };
    let Some(default_style) = choice(map.get("defaultStyle"), &MAP_STYLES) else {
        return default_maps();
    };
    let terrain_mode = match map.get("terrain3DDefault").and_then(Value::as_bool) {
        Some(on) => boolean_mode(on),
        None => choice(map.get("terrain3DMode"), &TERRAIN_MODES).unwrap_or("smart"),
    };
    let mut sports: BTreeMap<String, FfiLinkSportMapPreference> = BTreeMap::new();
    if let Some(Value::Object(styles)) = map.get("activityTypeStyles") {
        for (activity_type, value) in styles {
            if let Some(style) = choice(Some(value), &MAP_STYLES) {
                sport_entry(&mut sports, activity_type).style = Some(style.to_string());
            }
        }
    }
    let legacy = matches!(map.get("terrain3DByType"), Some(Value::Object(_)));
    let terrain_by_type = map.get(if legacy {
        "terrain3DByType"
    } else {
        "terrain3DModeByType"
    });
    if let Some(Value::Object(modes)) = terrain_by_type {
        for (activity_type, value) in modes {
            let mode = if legacy {
                value.as_bool().map(boolean_mode)
            } else {
                choice(Some(value), &TERRAIN_MODES)
            };
            if let Some(mode) = mode {
                sport_entry(&mut sports, activity_type).terrain_mode = Some(mode.to_string());
            }
        }
    }
    FfiLinkMapPreferences {
        default_style: default_style.to_string(),
        explore_style: choice(map.get("globalMapStyle"), &MAP_STYLES).map(str::to_string),
        terrain_mode: terrain_mode.to_string(),
        sports: sports.into_values().collect(),
    }
}

fn sport_entry<'a>(
    sports: &'a mut BTreeMap<String, FfiLinkSportMapPreference>,
    activity_type: &str,
) -> &'a mut FfiLinkSportMapPreference {
    sports
        .entry(activity_type.to_string())
        .or_insert_with(|| FfiLinkSportMapPreference {
            activity_type: activity_type.to_string(),
            style: None,
            terrain_mode: None,
        })
}

fn default_summary_card() -> FfiLinkSummaryCardPreferences {
    FfiLinkSummaryCardPreferences {
        enabled: true,
        hero_metric: "fitness".into(),
        show_sparkline: true,
        supporting_metrics: ["fitness", "ftp", "weekHours", "weight"]
            .map(String::from)
            .into(),
    }
}

/// The summary card as the phone reads it. A hero the card cannot draw is
/// replaced by the default hero; a metric the phone does not know, or a
/// switch that is not a boolean, is the default card.
pub fn decode_summary_card(stored: Option<&str>) -> FfiLinkSummaryCardPreferences {
    let default = default_summary_card();
    let Some(map) = object(stored) else {
        return default;
    };
    for key in ["enabled", "showSparkline"] {
        if map.get(key).is_some_and(|value| !value.is_boolean()) {
            return default;
        }
    }
    let hero_metric = match map.get("heroMetric") {
        None => default.hero_metric.clone(),
        Some(value) => match choice(Some(value), &METRICS) {
            Some(metric) if HERO_METRICS.contains(&metric) => metric.to_string(),
            Some(_) => default.hero_metric.clone(),
            None => return default,
        },
    };
    let supporting_metrics = match map.get("supportingMetrics") {
        None => default.supporting_metrics.clone(),
        Some(Value::Array(items)) => {
            let mut metrics = Vec::new();
            for item in items {
                match choice(Some(item), &METRICS) {
                    Some(metric) => metrics.push(metric.to_string()),
                    None => return default,
                }
            }
            metrics
        }
        Some(_) => return default,
    };
    FfiLinkSummaryCardPreferences {
        enabled: flag(map.get("enabled"), default.enabled),
        hero_metric,
        show_sparkline: flag(map.get("showSparkline"), default.show_sparkline),
        supporting_metrics,
    }
}

/// The notification choices as the phone reads them. The consent flag and the
/// pending unregister are read by the phone alone and never copied.
pub fn decode_notifications(stored: Option<&str>) -> FfiLinkNotificationPreferences {
    let map = object(stored).unwrap_or_default();
    let categories = match map.get("categories") {
        Some(Value::Object(categories)) => Some(categories),
        _ => None,
    };
    let category = |name: &str| flag(categories.and_then(|c| c.get(name)), true);
    FfiLinkNotificationPreferences {
        enabled: flag(map.get("enabled"), false),
        section_pr: category("sectionPr"),
        fitness_milestone: category("fitnessMilestone"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_preferences_name_each_choice() {
        let stored = r#"{"defaultStyle":"dark","globalMapStyle":"satellite",
            "activityTypeStyles":{"Ride":"light","Run":"satellite"},
            "terrain3DMode":"always",
            "terrain3DModeByType":{"Run":"off","Swim":"smart"}}"#;
        let maps = decode_maps(Some(stored));
        assert_eq!(maps.default_style, "dark");
        assert_eq!(maps.explore_style.as_deref(), Some("satellite"));
        assert_eq!(maps.terrain_mode, "always");
        let sport = |name: &str| {
            maps.sports
                .iter()
                .find(|sport| sport.activity_type == name)
                .cloned()
                .unwrap()
        };
        assert_eq!(sport("Ride").style.as_deref(), Some("light"));
        assert_eq!(sport("Ride").terrain_mode, None);
        assert_eq!(sport("Run").style.as_deref(), Some("satellite"));
        assert_eq!(sport("Run").terrain_mode.as_deref(), Some("off"));
        assert_eq!(sport("Swim").style, None);
        assert_eq!(sport("Swim").terrain_mode.as_deref(), Some("smart"));
        assert_eq!(maps.sports.len(), 3);
    }

    #[test]
    fn legacy_boolean_terrain_reads_as_a_mode() {
        let maps = decode_maps(Some(
            r#"{"defaultStyle":"light","terrain3DDefault":true,"terrain3DByType":{"Run":false}}"#,
        ));
        assert_eq!(maps.terrain_mode, "always");
        assert_eq!(maps.sports[0].terrain_mode.as_deref(), Some("off"));
    }

    #[test]
    fn missing_or_malformed_map_preferences_are_the_defaults() {
        let defaults = FfiLinkMapPreferences {
            default_style: "light".into(),
            explore_style: None,
            terrain_mode: "smart".into(),
            sports: Vec::new(),
        };
        assert_eq!(decode_maps(None), defaults);
        assert_eq!(decode_maps(Some("not json")), defaults);
        assert_eq!(decode_maps(Some("[1]")), defaults);
        assert_eq!(decode_maps(Some(r#"{"defaultStyle":"neon"}"#)), defaults);
    }

    #[test]
    fn summary_card_names_the_hero_and_supporting_metrics() {
        let card = decode_summary_card(Some(
            r#"{"enabled":false,"heroMetric":"hrv","showSparkline":false,
                "supportingMetrics":["ftp","weight"]}"#,
        ));
        assert!(!card.enabled);
        assert_eq!(card.hero_metric, "hrv");
        assert!(!card.show_sparkline);
        assert_eq!(card.supporting_metrics, ["ftp", "weight"]);
    }

    #[test]
    fn missing_or_malformed_summary_card_is_the_default_card() {
        let default = FfiLinkSummaryCardPreferences {
            enabled: true,
            hero_metric: "fitness".into(),
            show_sparkline: true,
            supporting_metrics: vec![
                "fitness".into(),
                "ftp".into(),
                "weekHours".into(),
                "weight".into(),
            ],
        };
        assert_eq!(decode_summary_card(None), default);
        assert_eq!(decode_summary_card(Some("{")), default);
        assert_eq!(
            decode_summary_card(Some(r#"{"heroMetric":"steps"}"#)),
            default
        );
    }

    #[test]
    fn a_hero_the_card_cannot_draw_is_the_default_hero() {
        let card = decode_summary_card(Some(r#"{"heroMetric":"weight","enabled":false}"#));
        assert_eq!(card.hero_metric, "fitness");
        assert!(!card.enabled);
    }

    #[test]
    fn notifications_carry_the_choices_and_no_bookkeeping() {
        let stored = r#"{"enabled":true,"privacyAccepted":true,"pendingUnregister":true,
            "pendingUnregisterAthleteId":"i4242",
            "categories":{"sectionPr":false,"fitnessMilestone":true}}"#;
        let notifications = decode_notifications(Some(stored));
        assert_eq!(
            notifications,
            FfiLinkNotificationPreferences {
                enabled: true,
                section_pr: false,
                fitness_milestone: true,
            }
        );
        let wire = serde_json::to_string(&notifications).unwrap();
        assert!(!wire.contains("i4242"), "{wire}");
        assert!(!wire.to_lowercase().contains("privacy"), "{wire}");
        assert!(!wire.to_lowercase().contains("pending"), "{wire}");
    }

    #[test]
    fn missing_or_malformed_notifications_are_off_with_both_categories_on() {
        let default = FfiLinkNotificationPreferences {
            enabled: false,
            section_pr: true,
            fitness_milestone: true,
        };
        assert_eq!(decode_notifications(None), default);
        assert_eq!(decode_notifications(Some("nope")), default);
        assert_eq!(decode_notifications(Some(r#"{"categories":5}"#)), default);
    }
}
