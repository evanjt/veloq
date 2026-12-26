//! The one matcher that decides whether a stored activity passes the feed's
//! filter. The page, the family counts and any later read over the same
//! filter call it, so a count and a list cannot disagree.
//!
//! A row reaches it as [`Facts`]: the metrics columns where the metrics row
//! was written, else the stored body, plus one `json_extract` over the body
//! for every other figure the filter reads. The extract is in the statement
//! only when a filter needs it.

use crate::persistence::name_fold::fold_name;
use crate::{FfiActivityBodiesQuery, FfiFeedFigure, FfiFeedFlag, FfiSportFamily};
use rusqlite::Row;
use serde_json::Value;

/// The body keys the probe reads, in the order the SQL names them.
const PROBE_KEYS: [&str; 21] = [
    "total_elevation_gain",
    "icu_training_load",
    "average_heartrate",
    "max_heartrate",
    "icu_average_watts",
    "icu_weighted_avg_watts",
    "icu_intensity",
    "average_speed",
    "average_cadence",
    "calories",
    "average_weather_temp",
    "average_temp",
    "elapsed_time",
    "icu_rpe",
    "feel",
    "trainer",
    "stream_types",
    "device_name",
    "tags",
    "description",
    "_note",
];

/// The columns every matched read selects first, before its own: the body,
/// then the metrics name, sport, distance and moving time. [`Matcher::columns`]
/// follows them, so a read's own columns start at [`OWN_COLUMNS_AT`].
pub(crate) const FACT_PREFIX: &str = "b.raw, m.name, m.sport_type, m.distance, m.moving_time";

/// [`FACT_PREFIX`] for a scan that pages: the body is selected only for a
/// row with no metrics, which is matched on its own payload. A page's rows
/// are read by key afterwards, so a scan does not copy every body out.
pub(crate) const SCAN_PREFIX: &str = "CASE WHEN m.name IS NULL OR m.sport_type IS NULL THEN b.raw END, m.name, m.sport_type, m.distance, m.moving_time";

/// The index of a read's own first column, after the prefix and the five
/// columns [`Matcher::columns`] answers.
pub(crate) const OWN_COLUMNS_AT: usize = 10;

/// What the matcher reads of one activity.
pub(crate) struct Facts {
    name: String,
    sport: String,
    distance: Option<f64>,
    moving_time: Option<f64>,
    probe: Vec<Value>,
    heatmap_hidden: bool,
    sync_failed: bool,
    in_import_run: bool,
    /// The labels the activity carries, as the library spells them.
    labels: Vec<String>,
}

impl Facts {
    /// The labels the activity carries. Empty unless the matcher read them.
    pub(crate) fn labels(&self) -> &[String] {
        &self.labels
    }

    pub(crate) fn sport(&self) -> &str {
        &self.sport
    }

    /// The facts of the row, columns 0 to 8. None when the body will not
    /// parse and the metrics row is missing: such a row matches nothing.
    pub(crate) fn read(row: &Row<'_>) -> rusqlite::Result<Option<Facts>> {
        let probe = row
            .get::<_, Option<String>>(5)?
            .and_then(|text| serde_json::from_str::<Vec<Value>>(&text).ok())
            .unwrap_or_default();
        let heatmap_hidden = row.get::<_, i64>(6)? != 0;
        let sync_failed = row.get::<_, i64>(7)? != 0;
        let in_import_run = row.get::<_, i64>(8)? != 0;
        let labels = row
            .get::<_, Option<String>>(9)?
            .map(|joined| joined.split(LABEL_SEPARATOR).map(str::to_owned).collect())
            .unwrap_or_default();
        let (name, sport, distance, moving_time) = match (
            row.get::<_, Option<String>>(1)?,
            row.get::<_, Option<String>>(2)?,
        ) {
            (Some(name), Some(sport)) => (
                name,
                sport,
                row.get::<_, Option<f64>>(3)?,
                row.get::<_, Option<f64>>(4)?,
            ),
            _ => match serde_json::from_str::<Value>(
                &row.get::<_, Option<String>>(0)?.unwrap_or_default(),
            ) {
                Ok(body) => (
                    body["name"].as_str().unwrap_or_default().to_owned(),
                    body["type"].as_str().unwrap_or_default().to_owned(),
                    body["distance"].as_f64(),
                    body["moving_time"].as_f64(),
                ),
                Err(_) => return Ok(None),
            },
        };
        Ok(Some(Facts {
            name,
            sport,
            distance,
            moving_time,
            probe,
            heatmap_hidden,
            sync_failed,
            in_import_run,
            labels,
        }))
    }

    fn key(&self, key: &str) -> Option<&Value> {
        let at = PROBE_KEYS.iter().position(|k| *k == key)?;
        self.probe.get(at).filter(|v| !v.is_null())
    }

    /// The stored climb as the body holds it, a 0 included. A total sums
    /// this, as the card's own figure does.
    pub(crate) fn stored_climb(&self) -> Option<f64> {
        self.key("total_elevation_gain").and_then(Value::as_f64)
    }

    /// What the activity climbed: the stored total, and none where it is 0
    /// with no altitude stream, since a 0 is a measurement only when
    /// altitude was recorded. [`climb_sql`] is the same rule over the body.
    pub(crate) fn climb(&self) -> Option<f64> {
        let total = self.stored_climb()?;
        let has_altitude = self
            .key("stream_types")
            .and_then(Value::as_array)
            .is_some_and(|types| types.iter().any(|t| t.as_str() == Some("altitude")));
        (total != 0.0 || has_altitude).then_some(total)
    }

    pub(crate) fn figure(&self, figure: FfiFeedFigure) -> Option<f64> {
        match figure {
            FfiFeedFigure::Climb => return self.climb(),
            FfiFeedFigure::ClimbPerKm => return climb_per_km(self.climb(), self.distance),
            FfiFeedFigure::AverageSpeed => {
                let stored = self.key("average_speed").and_then(Value::as_f64);
                return shown_average_speed(self.distance, self.moving_time, stored);
            }
            _ => {}
        }
        let stored = figure
            .body_keys()
            .iter()
            .find_map(|key| self.key(key).and_then(Value::as_f64));
        match figure {
            FfiFeedFigure::Cadence => {
                stored.map(|value| crate::sport::cadence_per_minute(&self.sport, value))
            }
            _ => stored,
        }
    }

    fn text(&self, key: &str) -> Option<&str> {
        self.key(key).and_then(Value::as_str)
    }

    fn flag(&self, flag: FfiFeedFlag) -> bool {
        match flag {
            FfiFeedFlag::Indoor => self.key("trainer").and_then(Value::as_bool) == Some(true),
            FfiFeedFlag::HasPower => self
                .figure(FfiFeedFigure::AveragePower)
                .is_some_and(|w| w > 0.0),
            FfiFeedFlag::HasHeartRate => self
                .figure(FfiFeedFigure::AverageHeartRate)
                .is_some_and(|bpm| bpm > 0.0),
            FfiFeedFlag::HasTrack => self
                .key("stream_types")
                .and_then(Value::as_array)
                .is_some_and(|types| types.iter().any(|t| t.as_str() == Some("latlng"))),
            FfiFeedFlag::HiddenFromHeatmap => self.heatmap_hidden,
            FfiFeedFlag::Labelled => !self.labels.is_empty(),
            FfiFeedFlag::NeedsAttention => self.sync_failed || self.key("_note").is_some(),
        }
    }
}

/// Climb over distance in kilometres. None without either, and under 1 km,
/// where the rate would be extrapolated.
pub(crate) fn climb_per_km(climb: Option<f64>, distance: Option<f64>) -> Option<f64> {
    let kilometres = distance? / 1000.0;
    (kilometres >= 1.0)
        .then(|| climb.map(|climb| climb / kilometres))
        .flatten()
}

/// The average speed an activity is shown with, in metres per second: the
/// distance over the moving time, and the stored average speed only where
/// either is missing or not positive. The stored figure is often over elapsed
/// time, which reads slow for a ride with stops. [`shown_average_speed_sql`]
/// is the same rule in SQL.
pub(crate) fn shown_average_speed(
    distance: Option<f64>,
    moving_time: Option<f64>,
    stored: Option<f64>,
) -> Option<f64> {
    let positive = |value: Option<f64>| value.filter(|v| v.is_finite() && *v > 0.0);
    positive(distance)
        .zip(positive(moving_time))
        .and_then(|(distance, seconds)| positive(Some(distance / seconds)))
        .or_else(|| positive(stored))
}

/// The SQL form of [`shown_average_speed`] over the body column `raw`, with
/// the distance and moving time as the caller reads them.
pub(crate) fn shown_average_speed_sql(raw: &str, distance: &str, moving_time: &str) -> String {
    let stored = format!("CAST(json_extract({raw}, '$.average_speed') AS REAL)");
    format!(
        "(CASE WHEN NOT json_valid({raw}) THEN NULL
              WHEN ({distance}) > 0 AND ({moving_time}) > 0
                  THEN CAST({distance} AS REAL) / {moving_time}
              WHEN {stored} > 0 THEN {stored}
              ELSE NULL END)"
    )
}

/// The SQL form of [`Facts::climb`] over the body column `raw`: the stored
/// total as a number, NULL where it is 0 with no altitude stream or is
/// missing.
pub(crate) fn climb_sql(raw: &str) -> String {
    let total = format!("CAST(json_extract({raw}, '$.total_elevation_gain') AS REAL)");
    format!(
        "(CASE WHEN NOT json_valid({raw}) THEN NULL
              WHEN {total} IS NULL THEN NULL
              WHEN {total} = 0 AND NOT EXISTS (
                  SELECT 1 FROM json_each({raw}, '$.stream_types') WHERE value = 'altitude')
                  THEN NULL
              ELSE {total} END)"
    )
}

/// Separates the labels of one activity in the column that carries them. It
/// is a control character, which no label may hold.
const LABEL_SEPARATOR: char = '\u{1f}';

pub(crate) struct Matcher<'q> {
    query: &'q FfiActivityBodiesQuery,
    needle: String,
    /// The folded keys of the label filter.
    label_keys: Vec<String>,
    /// Read the probe for every row, as a read of figures needs.
    probe_always: bool,
    /// Read the labels for every row, as a read grouped by label needs.
    labels_always: bool,
}

impl<'q> Matcher<'q> {
    pub(crate) fn new(query: &'q FfiActivityBodiesQuery) -> Self {
        Self {
            query,
            needle: fold_name(query.needle.trim()),
            label_keys: query
                .filters
                .labels
                .iter()
                .map(|label| crate::persistence::activity_labels::key_of(label))
                .collect(),
            probe_always: false,
            labels_always: false,
        }
    }

    /// A matcher for a read that sums figures, which the probe supplies for
    /// every row whatever the filter reads.
    pub(crate) fn for_figures(query: &'q FfiActivityBodiesQuery) -> Self {
        Self {
            probe_always: true,
            ..Self::new(query)
        }
    }

    /// A matcher for a read that sums figures by label, which reads the
    /// labels of every row as well.
    pub(crate) fn for_label_totals(query: &'q FfiActivityBodiesQuery) -> Self {
        Self {
            labels_always: true,
            ..Self::for_figures(query)
        }
    }

    /// Whether any narrowing is set, so an unfiltered read skips the match.
    pub(crate) fn is_active(&self) -> bool {
        !self.needle.is_empty()
            || !self.query.sport_families.is_empty()
            || self.query.has_size_bounds()
            || !self.query.filters.is_empty()
    }

    fn flagged(&self, flag: FfiFeedFlag) -> bool {
        self.query.filters.flags.iter().any(|f| f.flag == flag)
    }

    fn needs_probe(&self) -> bool {
        let filters = &self.query.filters;
        self.probe_always
            || !self.needle.is_empty()
            || !filters.figures.is_empty()
            || !filters.devices.is_empty()
            || !filters.flags.is_empty()
    }

    fn needs_labels(&self) -> bool {
        self.labels_always || !self.label_keys.is_empty() || self.flagged(FfiFeedFlag::Labelled)
    }

    /// The five columns after [`FACT_PREFIX`]: the probe, whether the
    /// heatmap hides the row, whether its last sync failed, whether the
    /// import run the filter names stored it and the row's labels joined. A column the filter does not
    /// read is a constant.
    pub(crate) fn columns(&self) -> String {
        let probe = if self.needs_probe() {
            let paths: Vec<String> = PROBE_KEYS.iter().map(|k| format!("'$.{k}'")).collect();
            format!(
                "CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, {}) END",
                paths.join(", ")
            )
        } else {
            "NULL".to_owned()
        };
        let hidden = if self.flagged(FfiFeedFlag::HiddenFromHeatmap) {
            "EXISTS (SELECT 1 FROM heatmap_hidden_activities h WHERE h.activity_id = b.activity_id)"
        } else {
            "0"
        };
        let failed = if self.flagged(FfiFeedFlag::NeedsAttention) {
            "EXISTS (SELECT 1 FROM activity_sync_failures f WHERE f.activity_id = b.activity_id)"
        } else {
            "0"
        };
        // The key a stored file's row takes is the file prefix and the head of
        // its digest, which the run's entries hold whole.
        let in_run = match self.query.filters.import_run {
            Some(run) => format!(
                "EXISTS (SELECT 1 FROM import_entries e
                         WHERE e.run_id = {run} AND e.outcome IN ('stored', 'ambiguous')
                           AND '{prefix}' || substr(e.sha256, 1, {digits}) = b.activity_id)",
                prefix = crate::persistence::origin::FILE_KEY_PREFIX,
                digits = crate::persistence::origin::FILE_KEY_DIGEST_HEX,
            ),
            None => "1".to_owned(),
        };
        let labels = if self.needs_labels() {
            "(SELECT group_concat(l.label, char(31)) FROM activity_labels l
              WHERE l.activity_id = b.activity_id)"
                .to_owned()
        } else {
            "NULL".to_owned()
        };
        format!("{probe}, {hidden}, {failed}, {in_run}, {labels}")
    }

    /// Whether the activity passes every narrowing. `with_families` false
    /// leaves the sport families out, which is how a chip counts what turning
    /// it on would list.
    pub(crate) fn admits(&self, facts: &Facts, with_families: bool) -> bool {
        let query = self.query;
        let filters = &query.filters;
        query.admits_size(facts.distance, facts.moving_time)
            && (filters.import_run.is_none() || facts.in_import_run)
            && (!with_families
                || query.sport_families.is_empty()
                || query
                    .sport_families
                    .contains(&FfiSportFamily::of(&facts.sport)))
            && (filters.sports.is_empty() || filters.sports.contains(&facts.sport))
            && (filters.devices.is_empty()
                || facts
                    .text("device_name")
                    .is_some_and(|device| filters.devices.iter().any(|d| d == device)))
            && self.admits_labels(facts)
            && self.admits_text(facts)
            && filters.figures.iter().all(|range| {
                if range.min.is_none() && range.max.is_none() {
                    return true;
                }
                facts.figure(range.figure).is_some_and(|value| {
                    range.min.is_none_or(|min| value >= min)
                        && range.max.is_none_or(|max| value <= max)
                })
            })
            && filters.flags.iter().all(|f| facts.flag(f.flag) == f.wanted)
    }

    /// Whether the activity carries any label the filter lists.
    fn admits_labels(&self, facts: &Facts) -> bool {
        self.label_keys.is_empty()
            || facts.labels.iter().any(|label| {
                let key = crate::persistence::activity_labels::key_of(label);
                self.label_keys.contains(&key)
            })
    }

    /// The search text against the name, sport, device, tags and description.
    fn admits_text(&self, facts: &Facts) -> bool {
        if self.needle.is_empty() {
            return true;
        }
        let hit = |text: &str| fold_name(text).contains(&self.needle);
        hit(&facts.name)
            || hit(&facts.sport)
            || facts.text("device_name").is_some_and(hit)
            || facts.text("description").is_some_and(hit)
            || facts
                .key("tags")
                .and_then(Value::as_array)
                .is_some_and(|tags| tags.iter().filter_map(Value::as_str).any(hit))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_figure_key_is_probed() {
        for figure in FfiFeedFigure::ALL {
            for key in figure.body_keys() {
                assert!(PROBE_KEYS.contains(key), "{key} is not probed");
            }
        }
    }
}
