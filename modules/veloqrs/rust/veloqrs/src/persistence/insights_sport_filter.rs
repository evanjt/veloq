//! The sport families an athlete switches off for each Insights category.
//!
//! Six categories carry a sport: a record, a trend, a route, an efficiency
//! trend, a stale record and a section change. The rest are not about one
//! sport and take no list. The engine is the one writer and reader, and the
//! insights read narrows each category's own rows before it states a count.

use crate::FfiSportFamily;
use rusqlite::Connection;
use std::collections::{BTreeMap, BTreeSet};

pub const SECTION_PR: &str = "section_pr";
pub const STALE_PR: &str = "stale_pr";
pub const SECTION_TREND: &str = "section_trend";
pub const ROUTE: &str = "route";
pub const EFFICIENCY_TREND: &str = "efficiency_trend";
pub const SECTION_CHANGED: &str = "section_changed";

/// The categories that carry a sport.
pub const CATEGORIES: [&str; 6] = [
    SECTION_PR,
    STALE_PR,
    SECTION_TREND,
    ROUTE,
    EFFICIENCY_TREND,
    SECTION_CHANGED,
];

/// The family names a stored list may hold, as [`FfiSportFamily::name`] gives
/// them in lower case.
fn family_key(family: FfiSportFamily) -> String {
    family.name().to_lowercase()
}

/// What is switched off, by category. Empty by default.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct InsightsSportFilter {
    off: BTreeMap<String, BTreeSet<String>>,
}

impl InsightsSportFilter {
    /// Whether `category` drops the rows of `sport`, by the family the sport is in.
    pub fn hides(&self, category: &str, sport: &str) -> bool {
        self.off
            .get(category)
            .is_some_and(|families| families.contains(&crate::sport::sport_family_key(sport)))
    }

    /// Whether `category` has any family switched off.
    pub fn filters(&self, category: &str) -> bool {
        self.off.get(category).is_some_and(|f| !f.is_empty())
    }

    /// Whether `category` keeps the rows of `family`.
    pub fn keeps_family(&self, category: &str, family: FfiSportFamily) -> bool {
        !self
            .off
            .get(category)
            .is_some_and(|families| families.contains(&family_key(family)))
    }

    fn decode(stored: Option<&str>) -> Self {
        let parsed: BTreeMap<String, Vec<String>> = stored
            .and_then(|json| serde_json::from_str(json).ok())
            .unwrap_or_default();
        let known: BTreeSet<String> = FfiSportFamily::ALL.into_iter().map(family_key).collect();
        let off = parsed
            .into_iter()
            .filter(|(category, _)| CATEGORIES.contains(&category.as_str()))
            .map(|(category, families)| {
                let kept: BTreeSet<String> =
                    families.into_iter().filter(|f| known.contains(f)).collect();
                (category, kept)
            })
            .filter(|(_, families)| !families.is_empty())
            .collect();
        Self { off }
    }

    #[cfg(test)]
    fn encode(&self) -> String {
        serde_json::to_string(&self.off).unwrap_or_default()
    }
}

/// The sport families the library holds, in the engine's family order. A family
/// is held when one activity's sport falls in it.
pub fn library_families(conn: &Connection) -> Vec<FfiSportFamily> {
    let sports: Vec<String> = conn
        .prepare("SELECT DISTINCT sport_type FROM activity_metrics")
        .and_then(|mut stmt| {
            stmt.query_map([], |row| row.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()
        })
        .unwrap_or_default();
    let held: Vec<FfiSportFamily> = sports
        .iter()
        .map(|sport| FfiSportFamily::of(sport))
        .collect();
    FfiSportFamily::ALL
        .into_iter()
        .filter(|family| held.contains(family))
        .collect()
}

/// The filter the settings hold. A value that does not decode, a category
/// without a sport and a family nobody knows are all ignored.
pub fn read(conn: &Connection) -> InsightsSportFilter {
    let stored = crate::persistence::settings::setting_from(
        conn,
        crate::persistence::settings::settings_keys::INSIGHTS_SPORT_FILTER,
    )
    .ok()
    .flatten();
    InsightsSportFilter::decode(stored.as_deref())
}

/// No engine export calls it yet, so it is built for tests only.
///
/// Store the families switched off for `category`, replacing its list. An
/// empty list switches every family back on. A category with no sport is not
/// stored.
#[cfg(test)]
pub fn write(
    conn: &Connection,
    category: &str,
    families: &[FfiSportFamily],
) -> rusqlite::Result<()> {
    if !CATEGORIES.contains(&category) {
        return Ok(());
    }
    let mut filter = read(conn);
    if families.is_empty() {
        filter.off.remove(category);
    } else {
        filter.off.insert(
            category.to_string(),
            families.iter().map(|f| family_key(*f)).collect(),
        );
    }
    crate::persistence::settings::set_settings_on(
        conn,
        &[(
            crate::persistence::settings::settings_keys::INSIGHTS_SPORT_FILTER.to_string(),
            filter.encode(),
        )],
    )
    .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unknown_family_or_category_in_the_stored_value_is_ignored() {
        let stored =
            r#"{"section_trend":["run","nonsense"],"hrv_trend":["run"],"route":["nonsense"]}"#;
        let filter = InsightsSportFilter::decode(Some(stored));
        assert!(filter.hides(SECTION_TREND, "Run"));
        assert!(!filter.hides(SECTION_TREND, "Ride"));
        assert!(!filter.hides("hrv_trend", "Run"));
        assert!(!filter.filters(ROUTE));
        assert_eq!(
            InsightsSportFilter::decode(Some("not json")),
            Default::default()
        );
    }
}
