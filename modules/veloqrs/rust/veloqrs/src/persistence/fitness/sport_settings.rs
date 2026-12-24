//! The athlete's sport settings, read once into typed entries.
//!
//! The sync stores the `sportSettings` array the athlete body carries as it
//! arrived. Every reader here takes it through [`SportSettings`], so the rule
//! for which entry covers a sport lives in one place. Each field is read
//! leniently: a key that is missing, `null` or of another type reads as unset
//! rather than failing the entry, and keys not modelled here are ignored.

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::persistence::library::sources::FfiSourceKind;

/// One entry of the athlete's sport settings, as the athlete endpoint sends it.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub(crate) struct SportSettingsEntry {
    /// The activity types the entry covers. Entries that are not strings are dropped.
    #[serde(deserialize_with = "strings")]
    pub types: Vec<String>,
    /// Whether this is the entry for every sport no other entry lists.
    #[serde(deserialize_with = "flag")]
    pub other: bool,
    /// The set threshold power, in watts.
    #[serde(deserialize_with = "number")]
    pub ftp: Option<f64>,
    /// The set lactate threshold heart rate, in bpm.
    #[serde(deserialize_with = "number")]
    pub lthr: Option<f64>,
    /// The set maximum heart rate, in bpm.
    #[serde(deserialize_with = "number")]
    pub max_hr: Option<f64>,
    /// The set threshold pace, as a speed in metres per second.
    #[serde(deserialize_with = "number")]
    pub threshold_pace: Option<f64>,
    /// The upper bpm edge of each heart rate zone. Bounds that are not numbers are dropped.
    #[serde(deserialize_with = "numbers")]
    pub hr_zones: Vec<f64>,
    /// The upper edge of each power zone as a percent of FTP, the last one
    /// [`POWER_ZONE_OPEN_TOP_PERCENT`] for a top zone with no upper edge.
    /// Bounds that are not numbers are dropped.
    #[serde(deserialize_with = "numbers")]
    pub power_zones: Vec<f64>,
    /// The upper edge of each pace zone as a percent of threshold pace, the
    /// last one [`POWER_ZONE_OPEN_TOP_PERCENT`] for a top zone with no upper
    /// edge. Bounds that are not numbers are dropped.
    #[serde(deserialize_with = "numbers")]
    pub pace_zones: Vec<f64>,
    /// The athlete's names for the heart rate zones, empty unless every one is a string.
    #[serde(deserialize_with = "names")]
    pub hr_zone_names: Vec<String>,
    /// The athlete's names for the power zones, empty unless every one is a string.
    #[serde(deserialize_with = "names")]
    pub power_zone_names: Vec<String>,
}

/// The value intervals.icu puts last in a list of power zones for a top zone
/// with no upper edge.
pub(crate) const POWER_ZONE_OPEN_TOP_PERCENT: f64 = 999.0;

impl SportSettingsEntry {
    /// The power zone, numbered from 1, that `watts` falls in at `ftp`. Each
    /// bound is the top of its zone and belongs to it, and a reading over the
    /// last bound is the top zone. `None` when the entry lists no zones, a
    /// bound is not positive, or `watts` or `ftp` is not a positive number.
    pub(crate) fn zone_for_power(&self, watts: f64, ftp: f64) -> Option<u32> {
        let positive = |v: f64| v.is_finite() && v > 0.0;
        if !positive(watts) || !positive(ftp) || self.power_zones.is_empty() {
            return None;
        }
        if !self.power_zones.iter().all(|bound| positive(*bound)) {
            return None;
        }
        let slot =
            super::ride_metrics::zone_of(watts, &self.power_zones, ftp, self.power_zones.len());
        Some(slot as u32 + 1)
    }
}

/// Every entry of the stored sport settings, in their stored order.
#[derive(Debug, Clone, Default)]
pub(crate) struct SportSettings(Vec<SportSettingsEntry>);

impl SportSettings {
    /// The entries of a stored body. A body that is absent or is not a JSON
    /// array has none, and an element that is not an object is skipped.
    pub(crate) fn parse(raw: Option<&str>) -> Self {
        let entries = raw
            .and_then(|raw| serde_json::from_str::<Vec<Value>>(raw).ok())
            .unwrap_or_default()
            .into_iter()
            .filter_map(|entry| SportSettingsEntry::deserialize(entry).ok())
            .collect();
        Self(entries)
    }

    /// The stored sport settings on any connection.
    pub(crate) fn read(conn: &rusqlite::Connection) -> Self {
        Self::parse(super::sport_settings_from(conn).as_deref())
    }

    /// The first entry listing `sport`, else the entry for unlisted sports.
    pub(crate) fn entry_for(&self, sport: &str) -> Option<&SportSettingsEntry> {
        self.0
            .iter()
            .find(|entry| entry.types.iter().any(|t| t == sport))
            .or_else(|| self.0.iter().find(|entry| entry.other))
    }

    /// The first entry listing any sport of `sport`'s family, with no fallback.
    pub(crate) fn family_entry_for(&self, sport: &str) -> Option<&SportSettingsEntry> {
        let family = crate::sport::family_of(sport);
        self.0
            .iter()
            .find(|entry| entry.types.iter().any(|t| family.contains(&t.as_str())))
    }
}

/// [`thresholds_for`] as they stand now. Activity dates are wall-clock seconds, so
/// the moment is the device's wall clock, never the UTC instant.
pub(crate) fn thresholds_now(conn: &rusqlite::Connection, sport: &str) -> AthleteThresholds {
    thresholds_now_on(conn, sport, crate::clock::Clock::now())
}

/// [`thresholds_now`] with the clock given.
pub(crate) fn thresholds_now_on(
    conn: &rusqlite::Connection,
    sport: &str,
    clock: crate::clock::Clock,
) -> AthleteThresholds {
    thresholds_for(conn, sport, clock.now_wall_seconds)
}

/// The cycling FTP the fitness tab shows on `at`, as the Thresholds page
/// answers it.
pub(crate) fn cycling_ftp(conn: &rusqlite::Connection, at: i64) -> Option<f64> {
    thresholds_for(conn, "Ride", at)
        .ftp
        .map(|figure| figure.value)
}

/// The running LTHR the fitness tab shows on `at`, as the Thresholds page
/// answers it.
pub(crate) fn running_lthr(conn: &rusqlite::Connection, at: i64) -> Option<f64> {
    thresholds_for(conn, "Run", at)
        .threshold_hr
        .map(|figure| figure.value)
}

/// Where a threshold figure came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ThresholdSource {
    /// intervals.icu's figure for the sport: its sport settings body, or the
    /// figure on a ride it scored when that dates the day better.
    SportSettings,
    /// The athlete profile intervals.icu holds: weight and resting heart rate
    /// belong to the athlete, not to a sport.
    Profile,
    /// The newest figure the athlete's own activity files carry.
    File,
    /// The resolved wellness day at or before the ride that holds the figure:
    /// resting heart rate and weight only.
    Wellness,
    /// A dated figure another connected source gave, named by its kind. The
    /// files kind reads as [`ThresholdSource::File`] and intervals.icu answers
    /// from its stored bodies, so neither is held here.
    Connector(FfiSourceKind),
}

impl ThresholdSource {
    /// What a dated row filed under `kind` reads as.
    pub(crate) const fn of_kind(kind: FfiSourceKind) -> Self {
        match kind {
            FfiSourceKind::Files => Self::File,
            other => Self::Connector(other),
        }
    }
}

/// A threshold figure and where it came from.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Sourced {
    pub value: f64,
    pub source: ThresholdSource,
}

impl Sourced {
    pub(crate) const fn of(value: f64, source: ThresholdSource) -> Self {
        Self { value, source }
    }
}

/// The thresholds and profile figures a sport is judged against on a date.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct AthleteThresholds {
    pub ftp: Option<Sourced>,
    pub threshold_hr: Option<Sourced>,
    pub max_hr: Option<Sourced>,
    pub resting_hr: Option<Sourced>,
    pub weight_kg: Option<Sourced>,
    /// Threshold pace as a speed in metres per second.
    pub threshold_pace: Option<Sourced>,
}

/// One of the figures [`AthleteThresholds`] holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ThresholdField {
    Ftp,
    ThresholdHr,
    MaxHr,
    RestingHr,
    WeightKg,
    ThresholdPace,
    /// The fitness time constant in days, held only in the rows an earlier
    /// build let the athlete set.
    FitnessDays,
    /// The fatigue time constant in days, held only in the rows an earlier
    /// build let the athlete set.
    FatigueDays,
}

impl From<ThresholdSource> for crate::FfiThresholdSource {
    fn from(source: ThresholdSource) -> Self {
        match source {
            ThresholdSource::SportSettings => Self::SportSettings,
            ThresholdSource::Profile => Self::Profile,
            ThresholdSource::Wellness => Self::Wellness,
            ThresholdSource::File | ThresholdSource::Connector(FfiSourceKind::Files) => Self::File,
            ThresholdSource::Connector(FfiSourceKind::Garmin) => Self::Garmin,
            ThresholdSource::Connector(FfiSourceKind::Phone) => Self::Phone,
            ThresholdSource::Connector(FfiSourceKind::HealthConnect) => Self::HealthConnect,
            ThresholdSource::Connector(FfiSourceKind::AppleHealth) => Self::AppleHealth,
            // No row is filed under intervals.icu: it answers from the body.
            ThresholdSource::Connector(FfiSourceKind::Intervals) => Self::SportSettings,
        }
    }
}

impl From<crate::FfiThresholdField> for ThresholdField {
    fn from(field: crate::FfiThresholdField) -> Self {
        match field {
            crate::FfiThresholdField::Ftp => Self::Ftp,
            crate::FfiThresholdField::ThresholdHr => Self::ThresholdHr,
            crate::FfiThresholdField::MaxHr => Self::MaxHr,
            crate::FfiThresholdField::RestingHr => Self::RestingHr,
            crate::FfiThresholdField::WeightKg => Self::WeightKg,
            crate::FfiThresholdField::ThresholdPace => Self::ThresholdPace,
            crate::FfiThresholdField::FitnessDays => Self::FitnessDays,
            crate::FfiThresholdField::FatigueDays => Self::FatigueDays,
        }
    }
}

impl ThresholdField {
    /// The name a stored row files the figure under.
    pub(crate) const fn name(self) -> &'static str {
        match self {
            Self::Ftp => "ftp",
            Self::ThresholdHr => "threshold_hr",
            Self::MaxHr => "max_hr",
            Self::RestingHr => "resting_hr",
            Self::WeightKg => "weight_kg",
            Self::ThresholdPace => "threshold_pace",
            Self::FitnessDays => "fitness_days",
            Self::FatigueDays => "fatigue_days",
        }
    }
}

impl AthleteThresholds {
    pub(crate) fn get(&self, field: ThresholdField) -> Option<Sourced> {
        match field {
            ThresholdField::Ftp => self.ftp,
            ThresholdField::ThresholdHr => self.threshold_hr,
            ThresholdField::MaxHr => self.max_hr,
            ThresholdField::RestingHr => self.resting_hr,
            ThresholdField::WeightKg => self.weight_kg,
            ThresholdField::ThresholdPace => self.threshold_pace,
            // The days are the fitness model's, read by `FitnessDaysModel`.
            ThresholdField::FitnessDays | ThresholdField::FatigueDays => None,
        }
    }
}

/// The figures one source gives, each unset where it gives none.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Figures {
    #[serde(skip_serializing_if = "Option::is_none")]
    ftp: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    threshold_hr: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_hr: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    resting_hr: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    weight_kg: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    threshold_pace: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fitness_days: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fatigue_days: Option<f64>,
}

impl Figures {
    fn slot(&mut self, field: ThresholdField) -> &mut Option<f64> {
        match field {
            ThresholdField::Ftp => &mut self.ftp,
            ThresholdField::ThresholdHr => &mut self.threshold_hr,
            ThresholdField::MaxHr => &mut self.max_hr,
            ThresholdField::RestingHr => &mut self.resting_hr,
            ThresholdField::WeightKg => &mut self.weight_kg,
            ThresholdField::ThresholdPace => &mut self.threshold_pace,
            ThresholdField::FitnessDays => &mut self.fitness_days,
            ThresholdField::FatigueDays => &mut self.fatigue_days,
        }
    }

    fn get(&self, field: ThresholdField) -> Option<f64> {
        let mut copy = *self;
        *copy.slot(field)
    }

    fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

const FIELDS: [ThresholdField; 8] = [
    ThresholdField::Ftp,
    ThresholdField::ThresholdHr,
    ThresholdField::MaxHr,
    ThresholdField::RestingHr,
    ThresholdField::WeightKg,
    ThresholdField::ThresholdPace,
    ThresholdField::FitnessDays,
    ThresholdField::FatigueDays,
];

/// The profile figures belong to the athlete rather than to a sport, so they
/// are answered from any sport's file when the asked sport's holds none.
const PROFILE_FIELDS: [ThresholdField; 2] = [ThresholdField::RestingHr, ThresholdField::WeightKg];

/// The key the athlete's own profile figures are filed under in the override
/// map, beside the sport keys.
const ATHLETE_KEY: &str = "__athlete";

/// The dated list of file figures an earlier version kept in the settings,
/// which [`adopt_file_thresholds`] moves into the table under the files source.
const FILE_KEY: &str = crate::persistence::settings::settings_keys::FILE_THRESHOLDS;
/// The undated map of hand-set figures an earlier version kept in the settings,
/// which [`adopt_legacy_overrides`] moves into the dated table.
const OVERRIDE_KEY: &str = crate::persistence::settings::settings_keys::THRESHOLD_OVERRIDES;

/// The word the athlete's own rows are filed under, beside the source kinds.
const ATHLETE_SOURCE: &str = "athlete";

/// One dated set of figures read from an activity file, as the legacy list
/// holds it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct FileRecord {
    sport: String,
    /// The activity's start in Unix seconds.
    at: i64,
    #[serde(flatten)]
    figures: Figures,
}

/// The key a sport's figures are filed under: its family's first sport, so a
/// gravel ride and a road ride share one set of thresholds.
pub(crate) fn sport_key(sport: &str) -> String {
    crate::sport::family_of(sport)
        .first()
        .copied()
        .unwrap_or(sport)
        .to_string()
}

fn positive(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v > 0.0)
}

/// One dated figure a source gave.
#[derive(Debug, Clone, PartialEq)]
struct SourcedRow {
    source: FfiSourceKind,
    sport: String,
    field: String,
    value: f64,
    /// The moment the source said it, in Unix seconds.
    at: i64,
}

/// Every dated figure a source gave, `only` one source's when named. A row
/// under a source word this build does not know is skipped.
fn sourced_rows(
    conn: &rusqlite::Connection,
    only: Option<FfiSourceKind>,
) -> rusqlite::Result<Vec<SourcedRow>> {
    let mut stmt = conn.prepare_cached(
        "SELECT source, sport_key, field, value, effective_from FROM athlete_thresholds
         WHERE source != ?1 AND (?2 IS NULL OR source = ?2)
           AND value > 0 AND effective_from IS NOT NULL",
    )?;
    let rows = stmt.query_map(
        rusqlite::params![ATHLETE_SOURCE, only.map(FfiSourceKind::as_str)],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, f64>(3)?,
                row.get::<_, i64>(4)?,
            ))
        },
    )?;
    let mut out = Vec::new();
    for row in rows {
        let (source, sport, field, value, at) = row?;
        if let Some(source) = FfiSourceKind::parse(&source) {
            out.push(SourcedRow {
                source,
                sport,
                field,
                value,
                at,
            });
        }
    }
    Ok(out)
}

/// The figure `source` gives for `field` in force at `at`: its newest row at
/// or before `at`, else its earliest after. `sport` of `None` reads every
/// sport's rows.
fn sourced_figure(
    rows: &[SourcedRow],
    source: FfiSourceKind,
    sport: Option<&str>,
    field: ThresholdField,
    at: i64,
) -> Option<f64> {
    sourced_reading(rows, source, sport, field, at).map(|(_, value)| value)
}

/// As [`sourced_figure`], with the moment the row answering holds from.
fn sourced_reading(
    rows: &[SourcedRow],
    source: FfiSourceKind,
    sport: Option<&str>,
    field: ThresholdField,
    at: i64,
) -> Option<(i64, f64)> {
    let carrying = || {
        rows.iter()
            .filter(|r| r.source == source && r.field == field.name())
            .filter(|r| sport.is_none_or(|s| r.sport == s))
            .map(|r| (r.at, r.value))
    };
    carrying()
        .filter(|(when, _)| *when <= at)
        .max_by_key(|(when, _)| *when)
        .or_else(|| carrying().min_by_key(|(when, _)| *when))
}

/// Replace the row `source` filed for `field` under `key` at `at`.
fn write_sourced(
    conn: &rusqlite::Connection,
    source: FfiSourceKind,
    key: &str,
    field: ThresholdField,
    value: f64,
    at: i64,
) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM athlete_thresholds
         WHERE source = ?1 AND sport_key = ?2 AND field = ?3 AND effective_from = ?4",
        rusqlite::params![source.as_str(), key, field.name(), at],
    )?;
    conn.execute(
        "INSERT INTO athlete_thresholds (source, sport_key, field, value, effective_from, set_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
        rusqlite::params![source.as_str(), key, field.name(), value, at],
    )?;
    Ok(())
}

/// Keep what `source` says of `field` for `sport` on the day of `at`, one row
/// per stated day. A figure that agrees with its neighbours is still kept: a
/// file brought in later may carry another figure for a day between them, and
/// only the days each file named tell which days that figure then governs, so no
/// order of arrival gives a different answer. A day already holding the same
/// figure writes nothing. intervals.icu answers from its stored bodies and is
/// never a row, and a value that is not a positive number writes nothing.
/// Reads whether a row was written.
pub(crate) fn record_source_threshold(
    conn: &rusqlite::Connection,
    source: FfiSourceKind,
    sport: &str,
    field: ThresholdField,
    value: f64,
    at: i64,
) -> rusqlite::Result<bool> {
    let Some(value) = positive(Some(value)).filter(|_| source != FfiSourceKind::Intervals) else {
        return Ok(false);
    };
    use rusqlite::OptionalExtension;
    let key = sport_key(sport);
    let day = at.div_euclid(86_400) * 86_400;
    let held: Option<f64> = conn
        .query_row(
            "SELECT value FROM athlete_thresholds
             WHERE source = ?1 AND sport_key = ?2 AND field = ?3 AND effective_from = ?4",
            rusqlite::params![source.as_str(), key, field.name(), day],
            |row| row.get(0),
        )
        .optional()?;
    if held == Some(value) {
        return Ok(false);
    }
    write_sourced(conn, source, &key, field, value, day)?;
    Ok(true)
}

/// The source the figures of an original held by `holder` are kept under:
/// Garmin for a Garmin original, so its place in the order and its removal
/// reach them, and the files source for every other original.
pub(crate) const fn file_figure_source(holder: FfiSourceKind) -> FfiSourceKind {
    match holder {
        FfiSourceKind::Garmin => FfiSourceKind::Garmin,
        _ => FfiSourceKind::Files,
    }
}

/// Keep what an activity file at `at` says of the athlete's thresholds, each
/// figure under the source that held the file (see [`file_figure_source`]). A
/// file that carries none, or none that differ from the figures already in
/// force at its date, writes nothing.
pub(crate) fn record_file_thresholds(
    conn: &rusqlite::Connection,
    holder: FfiSourceKind,
    sport: &str,
    at: i64,
    found: &crate::fit::FitThresholds,
) -> rusqlite::Result<()> {
    let source = file_figure_source(holder);
    crate::persistence::profile::record_file_profile(conn, source, at, found)?;
    for (field, value) in [
        (ThresholdField::Ftp, found.ftp),
        (ThresholdField::ThresholdHr, found.threshold_hr),
        (ThresholdField::MaxHr, found.max_hr),
        (ThresholdField::RestingHr, found.resting_hr),
        (ThresholdField::WeightKg, found.weight_kg),
    ] {
        if let Some(value) = value {
            record_source_threshold(conn, source, sport, field, value, at)?;
        }
    }
    Ok(())
}

/// Whether `source` gave a figure `forget_source` would remove.
pub(crate) fn holds_source(
    conn: &rusqlite::Connection,
    source: FfiSourceKind,
) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM athlete_thresholds WHERE source = ?1 AND source != ?2)",
        rusqlite::params![source.as_str(), ATHLETE_SOURCE],
        |row| row.get(0),
    )
}

/// Remove every figure `source` gave, so the thresholds answer from what is
/// left. The athlete's own figures are not a source's and stay.
pub(crate) fn forget_source(
    conn: &rusqlite::Connection,
    source: FfiSourceKind,
) -> rusqlite::Result<usize> {
    conn.execute(
        "DELETE FROM athlete_thresholds WHERE source = ?1 AND source != ?2",
        rusqlite::params![source.as_str(), ATHLETE_SOURCE],
    )
}

/// Run `work` inside the savepoint `name`, rolled back when it fails.
fn in_savepoint(
    conn: &rusqlite::Connection,
    name: &str,
    work: impl FnOnce() -> rusqlite::Result<()>,
) -> rusqlite::Result<()> {
    conn.execute_batch(&format!("SAVEPOINT {name}"))?;
    match work() {
        Ok(()) => conn.execute_batch(&format!("RELEASE {name}")),
        Err(e) => {
            conn.execute_batch(&format!("ROLLBACK TO {name}; RELEASE {name}"))?;
            Err(e)
        }
    }
}

/// Move the dated list of file figures an earlier version kept in the
/// settings into the table under the files source, each figure at the moment
/// its file gave it, and remove the list. A list that does not parse moves
/// nothing and goes. Runs on every open, and does nothing when no list is
/// stored.
pub(crate) fn adopt_file_thresholds(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    let Some(raw) = crate::persistence::settings::setting_from(conn, FILE_KEY)? else {
        return Ok(());
    };
    let records: Vec<FileRecord> = serde_json::from_str(&raw).unwrap_or_default();
    in_savepoint(conn, "adopt_file_thresholds", || {
        for record in &records {
            for field in FIELDS {
                if let Some(value) = positive(record.figures.get(field)) {
                    write_sourced(
                        conn,
                        FfiSourceKind::Files,
                        &record.sport,
                        field,
                        value,
                        record.at,
                    )?;
                }
            }
        }
        conn.execute("DELETE FROM settings WHERE key = ?1", [FILE_KEY])?;
        Ok(())
    })
}

/// The legacy hand-set map by key. A profile figure filed under a sport by an
/// earlier version, or by a backup made then, moves to the athlete's key: the
/// Ride key first, then the others in key order, and only where the athlete
/// has none.
fn legacy_overrides(raw: &str) -> std::collections::BTreeMap<String, Figures> {
    let mut overrides: std::collections::BTreeMap<String, Figures> =
        serde_json::from_str(raw).unwrap_or_default();
    let mut sports: Vec<String> = overrides
        .keys()
        .filter(|k| k.as_str() != ATHLETE_KEY)
        .cloned()
        .collect();
    sports.sort_by_key(|k| k != "Ride");
    for sport in sports {
        for field in PROFILE_FIELDS {
            let moved = overrides.get_mut(&sport).and_then(|f| f.slot(field).take());
            if let Some(value) = moved {
                let athlete = overrides.entry(ATHLETE_KEY.to_string()).or_default();
                athlete.slot(field).get_or_insert(value);
            }
        }
    }
    overrides.retain(|_, figures| !figures.is_empty());
    overrides
}

/// Move the undated map an earlier version kept in the settings into the
/// dated table, every figure holding from the start of history, and remove
/// the map. A figure already held undated is replaced by the map's. Runs on
/// every open and after a restore of a backup made before the table, and does
/// nothing when no map is stored.
pub(crate) fn adopt_legacy_overrides(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    let Some(raw) = crate::persistence::settings::setting_from(conn, OVERRIDE_KEY)? else {
        return Ok(());
    };
    in_savepoint(conn, "adopt_legacy_overrides", || {
        for (key, figures) in legacy_overrides(&raw) {
            for field in FIELDS {
                if let Some(value) = positive(figures.get(field)) {
                    write_hand_set(conn, &key, field, value, None, 0)?;
                }
            }
        }
        conn.execute("DELETE FROM settings WHERE key = ?1", [OVERRIDE_KEY])?;
        Ok(())
    })
}

/// Replace the athlete's row of `field` under `key` that holds from `from`.
/// The rows an earlier build let the athlete set are written back by a
/// restore and by the adoption of the legacy map, and read by nothing.
fn write_hand_set(
    conn: &rusqlite::Connection,
    key: &str,
    field: ThresholdField,
    value: f64,
    from: Option<i64>,
    set_at: i64,
) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM athlete_thresholds
         WHERE source = ?1 AND sport_key = ?2 AND field = ?3 AND effective_from IS ?4",
        rusqlite::params![ATHLETE_SOURCE, key, field.name(), from],
    )?;
    conn.execute(
        "INSERT INTO athlete_thresholds
             (source, sport_key, field, value, effective_from, set_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        rusqlite::params![ATHLETE_SOURCE, key, field.name(), value, from, set_at],
    )?;
    Ok(())
}

/// The body key a ride intervals.icu scored carries `field` under, for the
/// figures it names on each ride. The others it answers from its sport
/// settings and profile alone.
fn served_path(field: ThresholdField) -> Option<&'static str> {
    match field {
        ThresholdField::Ftp => Some("icu_ftp"),
        ThresholdField::ThresholdHr => Some("lthr"),
        ThresholdField::MaxHr => Some("athlete_max_hr"),
        _ => None,
    }
}

/// What the rides intervals.icu scored in one sport family say of one figure
/// around a day.
#[derive(Clone, Copy)]
struct ServedSpan {
    /// The date of the newest such ride.
    newest: i64,
    /// The figure on the newest such ride at or before the day.
    before: Option<f64>,
    /// The figure on the earliest such ride after the day.
    after: Option<f64>,
}

/// The figure at `path` on the rides intervals.icu scored in `sport`'s family
/// around `at`, `None` when no such ride carries it. A ride intervals.icu
/// scored is one whose figures are marked its own, so a ride Veloq binned,
/// whose body carries the FTP Veloq binned it against, is not read.
///
/// Read from `served_thresholds`, which the schema keeps in step with every
/// body and every mark, as three index seeks per sport of the family, so the
/// cost does not grow with the rides the library holds.
fn served_span(
    conn: &rusqlite::Connection,
    sport: &str,
    path: &str,
    at: i64,
) -> rusqlite::Result<Option<ServedSpan>> {
    let mut newest: Option<i64> = None;
    let mut before: Option<(i64, f64)> = None;
    let mut after: Option<(i64, f64)> = None;
    for kind in crate::sport::family_of(sport) {
        let latest = served_edge(
            conn,
            "SELECT date, value FROM served_thresholds
             WHERE field = ?1 AND sport = ?2
             ORDER BY date DESC LIMIT 1",
            rusqlite::params![path, kind],
        )?;
        newest = newest.max(latest.map(|(date, _)| date));
        let on_or_before = served_edge(
            conn,
            "SELECT date, value FROM served_thresholds
             WHERE field = ?1 AND sport = ?2 AND date <= ?3
             ORDER BY date DESC LIMIT 1",
            rusqlite::params![path, kind, at],
        )?;
        if let Some(found) = on_or_before
            && before.is_none_or(|held| found.0 > held.0)
        {
            before = Some(found);
        }
        let later = served_edge(
            conn,
            "SELECT date, value FROM served_thresholds
             WHERE field = ?1 AND sport = ?2 AND date > ?3
             ORDER BY date ASC LIMIT 1",
            rusqlite::params![path, kind, at],
        )?;
        if let Some(found) = later
            && after.is_none_or(|held| found.0 < held.0)
        {
            after = Some(found);
        }
    }
    Ok(newest.map(|newest| ServedSpan {
        newest,
        before: before.map(|(_, value)| value),
        after: after.map(|(_, value)| value),
    }))
}

/// The date and figure of the one served row `sql` seeks, if any.
fn served_edge(
    conn: &rusqlite::Connection,
    sql: &str,
    params: impl rusqlite::Params,
) -> rusqlite::Result<Option<(i64, f64)>> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(sql)?
        .query_row(params, |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()
}

/// intervals.icu's figure for one field on one day.
struct IntervalsFigure {
    figure: Option<Sourced>,
    /// Whether intervals.icu vouches for the day. It does not for a day
    /// earlier than every ride it scored that carries the figure, and then a
    /// figure another source gave in force on the day answers first.
    vouches: bool,
}

/// What each source of the library says of a sport's thresholds on one day,
/// read once so the figure in force and the other sources' figures come from
/// the same closures.
pub(crate) struct SourceReads<'a> {
    conn: &'a rusqlite::Connection,
    key: String,
    at: i64,
    rows: Vec<SourcedRow>,
    order: Vec<FfiSourceKind>,
    body: SportSettings,
    sport: &'a str,
    profile: Option<crate::persistence::settings::AthleteProfile>,
    wellness: (Option<f64>, Option<f64>),
    intervals_removed: bool,
    /// The scored-rides read per body path, taken once however many figures
    /// ask.
    spans: std::cell::RefCell<std::collections::HashMap<&'static str, Option<ServedSpan>>>,
}

impl<'a> SourceReads<'a> {
    pub(crate) fn new(conn: &'a rusqlite::Connection, sport: &'a str, at: i64) -> Self {
        let rows = sourced_rows(conn, None).unwrap_or_else(|e| {
            log::warn!("veloqrs: [thresholds] sourced read failed: {e}");
            Vec::new()
        });
        Self {
            conn,
            key: sport_key(sport),
            at,
            rows,
            order: crate::persistence::wellness_order::threshold_order(conn),
            body: SportSettings::read(conn),
            sport,
            profile: crate::persistence::settings::intervals_profile(conn),
            wellness: wellness_before(conn, at),
            intervals_removed: crate::persistence::library::sources::is_removed(
                conn,
                FfiSourceKind::Intervals,
            )
            .unwrap_or(false),
            spans: Default::default(),
        }
    }

    /// intervals.icu's figure from its stored bodies. Resting heart rate and
    /// weight come from its profile, then the sport settings. FTP, threshold
    /// heart rate and maximum heart rate are dated by the rides it scored in
    /// the sport's family: on or after the newest of them the sport settings
    /// answer, as the athlete's current value; between them the figure on the
    /// newest at or before the day; before the earliest of them it does not
    /// vouch for the day, and offers the earliest ride's figure. With no such
    /// ride nothing dates the sport settings, and they vouch for every day.
    fn intervals(&self, field: ThresholdField) -> IntervalsFigure {
        let vouched = |figure: Option<Sourced>| IntervalsFigure {
            figure,
            vouches: true,
        };
        let profile = self.profile.as_ref();
        let from_profile = match field {
            ThresholdField::RestingHr => profile.and_then(|p| p.resting_hr),
            ThresholdField::WeightKg => profile.and_then(|p| p.weight_kg),
            _ => None,
        };
        if let Some(value) = from_profile {
            return vouched(Some(Sourced::of(value, ThresholdSource::Profile)));
        }
        let settings = self
            .body
            .entry_for(self.sport)
            .and_then(|e| match field {
                ThresholdField::Ftp => positive(e.ftp),
                ThresholdField::ThresholdHr => positive(e.lthr),
                ThresholdField::MaxHr => positive(e.max_hr),
                ThresholdField::ThresholdPace => positive(e.threshold_pace),
                _ => None,
            })
            .map(|value| Sourced::of(value, ThresholdSource::SportSettings));
        let Some(path) = served_path(field) else {
            return vouched(settings);
        };
        let cached = self.spans.borrow().get(path).copied();
        let span = cached.unwrap_or_else(|| {
            let read = served_span(self.conn, self.sport, path, self.at).unwrap_or_else(|e| {
                log::warn!("veloqrs: [thresholds] scored rides read failed: {e}");
                None
            });
            self.spans.borrow_mut().insert(path, read);
            read
        });
        let served = |value: f64| Sourced::of(value, ThresholdSource::SportSettings);
        match span {
            None => vouched(settings),
            Some(span) if self.at >= span.newest => {
                vouched(settings.or_else(|| span.before.map(served)))
            }
            Some(ServedSpan {
                before: Some(value),
                ..
            }) => vouched(Some(served(value))),
            Some(span) => IntervalsFigure {
                figure: span.after.map(served).or(settings),
                vouches: false,
            },
        }
    }

    /// A non-intervals source's figure from its dated rows, with the moment
    /// the row answering holds from.
    fn dated(&self, kind: FfiSourceKind, field: ThresholdField) -> Option<(i64, Sourced)> {
        sourced_reading(&self.rows, kind, Some(&self.key), field, self.at)
            .or_else(|| {
                PROFILE_FIELDS
                    .contains(&field)
                    .then(|| sourced_reading(&self.rows, kind, None, field, self.at))
                    .flatten()
            })
            .map(|(when, value)| (when, Sourced::of(value, ThresholdSource::of_kind(kind))))
    }

    /// Each source's figure for `field`, in the library's order, the sources
    /// that give none left out. For resting heart rate and weight the measured
    /// wellness day at or before the date stands first, ahead of every undated
    /// or stamped figure (intervals.icu's profile, a file's, a Garmin
    /// original's), which answer only when no such day holds the figure. On a
    /// day intervals.icu does not vouch for, the other sources' figures in
    /// force on the day come first in their order, then intervals.icu's, then
    /// the figures the others gave only after the day.
    fn sources(&self, field: ThresholdField) -> Vec<Sourced> {
        let mut out: Vec<Sourced> = wellness_figure(&self.wellness, field).into_iter().collect();
        let intervals = (!self.intervals_removed).then(|| self.intervals(field));
        let deferred = intervals.as_ref().is_some_and(|i| !i.vouches);
        let mut after_the_day = Vec::new();
        for kind in &self.order {
            match kind {
                FfiSourceKind::Intervals => out.extend(
                    intervals
                        .as_ref()
                        .filter(|i| i.vouches)
                        .and_then(|i| i.figure),
                ),
                other => match self.dated(*other, field) {
                    Some((when, figure)) if deferred && when > self.at => {
                        after_the_day.push(figure);
                    }
                    Some((_, figure)) => out.push(figure),
                    None => {}
                },
            }
        }
        if deferred {
            out.extend(intervals.and_then(|i| i.figure));
            out.extend(after_the_day);
        }
        out
    }

    /// What a removed intervals.icu last said, which answers after every
    /// connected source and the wellness days.
    fn last_read(&self, field: ThresholdField) -> Option<Sourced> {
        if self.intervals_removed {
            self.intervals(field).figure
        } else {
            None
        }
    }
}

/// Every source's figure for `field` of `sport` in force on `at`, in the
/// library's order, the wellness day for resting heart rate and weight first.
/// The first of the list is the figure [`thresholds_for`] answers from a
/// source. A source that gives none is absent, one that agrees with another
/// is still listed, and the athlete's own figures are not sources.
pub(crate) fn source_figures(
    conn: &rusqlite::Connection,
    sport: &str,
    field: ThresholdField,
    at: i64,
) -> Vec<Sourced> {
    SourceReads::new(conn, sport, at).source_figures(field)
}

/// The thresholds and profile `sport` is judged against on `at`, each with its
/// source: for resting heart rate and weight the wellness day at or before
/// `at`, then the library's sources in its order ([`crate::persistence::wellness_order::threshold_order`]):
/// intervals.icu from its stored bodies, the sport settings and, for resting
/// heart rate and weight, the athlete profile, which once it is removed answers
/// only after every connected source and the wellness days; every other source from the
/// dated figures it gave, its newest at or before `at`, else its earliest
/// after. FTP and the heart rate thresholds intervals.icu dates by the rides
/// it scored, and on a day before the earliest of them the figures the other
/// sources gave in force on that day answer ahead of it (see
/// `SourceReads::sources`). Resting heart rate and weight, which are the athlete's rather than a
/// sport's, fall back to a source's figure under any sport. The figures an
/// earlier build let the athlete set are not read. A figure no source gives is
/// unset: nothing is estimated from the athlete's rides, peaks or eFTP, and
/// threshold heart rate is not taken from max heart rate. Zone bounds are not
/// answered here.
pub(crate) fn thresholds_for(
    conn: &rusqlite::Connection,
    sport: &str,
    at: i64,
) -> AthleteThresholds {
    SourceReads::new(conn, sport, at).thresholds()
}

impl SourceReads<'_> {
    /// [`source_figures`] over reads already taken.
    pub(crate) fn source_figures(&self, field: ThresholdField) -> Vec<Sourced> {
        let mut figures = self.sources(field);
        figures.extend(self.last_read(field));
        figures
    }

    /// The one figure of [`thresholds_for`] for `field`, read alone.
    pub(crate) fn figure(&self, field: ThresholdField) -> Option<Sourced> {
        // A removed intervals.icu keeps its stored bodies, so what it last said
        // answers only once every connected source and the wellness days have not.
        self.sources(field)
            .into_iter()
            .next()
            .or_else(|| self.last_read(field))
    }

    /// [`thresholds_for`] over reads already taken.
    pub(crate) fn thresholds(&self) -> AthleteThresholds {
        let mut out = AthleteThresholds::default();
        let put = |field: ThresholdField, slot: &mut Option<Sourced>| {
            *slot = self.figure(field);
        };
        put(ThresholdField::Ftp, &mut out.ftp);
        put(ThresholdField::ThresholdHr, &mut out.threshold_hr);
        put(ThresholdField::MaxHr, &mut out.max_hr);
        put(ThresholdField::RestingHr, &mut out.resting_hr);
        put(ThresholdField::WeightKg, &mut out.weight_kg);
        put(ThresholdField::ThresholdPace, &mut out.threshold_pace);
        out
    }
}

/// The resting heart rate and weight of the newest resolved wellness days at
/// or before the day of `at`, each from the newest day that holds it, read in
/// one query.
fn wellness_before(conn: &rusqlite::Connection, at: i64) -> (Option<f64>, Option<f64>) {
    let Some(day) = chrono::DateTime::from_timestamp(at, 0).map(|t| t.date_naive().to_string())
    else {
        return (None, None);
    };
    conn.query_row(
        "SELECT
             (SELECT resting_hr FROM wellness
               WHERE date <= ?1 AND resting_hr > 0 ORDER BY date DESC LIMIT 1),
             (SELECT weight FROM wellness
               WHERE date <= ?1 AND weight > 0 ORDER BY date DESC LIMIT 1)",
        [day],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .unwrap_or((None, None))
}

/// What the wellness days answer for `field`: resting heart rate and weight
/// only.
fn wellness_figure(
    wellness: &(Option<f64>, Option<f64>),
    field: ThresholdField,
) -> Option<Sourced> {
    match field {
        ThresholdField::RestingHr => wellness.0,
        ThresholdField::WeightKg => wellness.1,
        _ => None,
    }
    .map(|value| Sourced::of(value, ThresholdSource::Wellness))
}

/// Place one row a backup carried, as it was written: the athlete's under
/// `athlete`, a source's under its kind word. A row with no field this build
/// knows, or a value that is not a positive number, is refused with `false`.
/// A row under a source this build does not know, or under intervals.icu,
/// whose figures are its bodies, is dropped as placed, and so is a source's
/// row with no moment.
pub(crate) fn place_threshold_row(
    conn: &rusqlite::Connection,
    source: &str,
    key: &str,
    field: &str,
    value: f64,
    from: Option<i64>,
    set_at: i64,
) -> rusqlite::Result<bool> {
    let Some(field) = FIELDS.into_iter().find(|f| f.name() == field) else {
        return Ok(false);
    };
    if positive(Some(value)).is_none() {
        return Ok(false);
    }
    if source == ATHLETE_SOURCE {
        write_hand_set(conn, key, field, value, from, set_at)?;
        return Ok(true);
    }
    let kind = FfiSourceKind::parse(source).filter(|kind| *kind != FfiSourceKind::Intervals);
    if let (Some(kind), Some(at)) = (kind, from) {
        write_sourced(conn, kind, key, field, value, at)?;
    }
    Ok(true)
}

fn strings<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    Ok(match Value::deserialize(d)? {
        Value::Array(items) => items
            .into_iter()
            .filter_map(|item| match item {
                Value::String(s) => Some(s),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    })
}

fn flag<'de, D: Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
    Ok(Value::deserialize(d)?.as_bool() == Some(true))
}

fn number<'de, D: Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    Ok(Value::deserialize(d)?.as_f64())
}

fn numbers<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<f64>, D::Error> {
    Ok(match Value::deserialize(d)? {
        Value::Array(items) => items.iter().filter_map(Value::as_f64).collect(),
        _ => Vec::new(),
    })
}

fn names<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    Ok(match Value::deserialize(d)? {
        Value::Array(items) => items
            .into_iter()
            .map(|item| match item {
                Value::String(s) => Some(s),
                _ => None,
            })
            .collect::<Option<Vec<_>>>()
            .unwrap_or_default(),
        _ => Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const SETTINGS: &str = r#"[
        {"types":["Ride","GravelRide"],"other":false,"ftp":212,"lthr":171,"max_hr":198,
         "hr_zones":[130,145,160,170,185,198],"power_zones":[55,75,90,105,120,150,999],
         "hr_zone_names":["Easy","Steady"],"power_zone_names":["Spin",4],"sft_type":"x"},
        7,
        {"types":["Run",3],"lthr":"fast","hr_zones":[150,"x",170],"max_hr":null},
        {"types":["Other"],"other":true,"max_hr":192}
    ]"#;

    #[test]
    fn entries_read_the_wire_shape_and_unset_what_they_cannot_read() {
        let settings = SportSettings::parse(Some(SETTINGS));
        assert_eq!(
            settings.0.len(),
            3,
            "an element that is not an object is skipped"
        );

        let ride = settings.entry_for("GravelRide").unwrap();
        assert_eq!(ride.ftp, Some(212.0));
        assert_eq!(ride.lthr, Some(171.0));
        assert_eq!(ride.max_hr, Some(198.0));
        assert_eq!(
            ride.hr_zones,
            vec![130.0, 145.0, 160.0, 170.0, 185.0, 198.0]
        );
        assert_eq!(ride.hr_zone_names, vec!["Easy", "Steady"]);
        assert!(
            ride.power_zone_names.is_empty(),
            "one name that is not a string empties the list"
        );
        assert!(!ride.other);

        let run = settings.entry_for("Run").unwrap();
        assert_eq!(run.types, vec!["Run"]);
        assert_eq!(run.lthr, None);
        assert_eq!(run.max_hr, None);
        assert_eq!(run.hr_zones, vec![150.0, 170.0]);
    }

    #[test]
    fn a_threshold_pace_is_read_as_a_speed_and_unset_when_not_a_number() {
        let settings = SportSettings::parse(Some(
            r#"[{"types":["Run"],"threshold_pace":3.65},{"types":["Swim"],"threshold_pace":"fast"}]"#,
        ));
        assert_eq!(
            settings.entry_for("Run").unwrap().threshold_pace,
            Some(3.65)
        );
        assert_eq!(settings.entry_for("Swim").unwrap().threshold_pace, None);
    }

    #[test]
    fn power_zones_place_watts_against_the_ftp_with_the_top_zone_open() {
        let settings = SportSettings::parse(Some(SETTINGS));
        let ride = settings.entry_for("Ride").unwrap();
        assert_eq!(
            ride.power_zones,
            vec![55.0, 75.0, 90.0, 105.0, 120.0, 150.0, 999.0]
        );

        assert_eq!(ride.zone_for_power(198.0, 180.0), Some(5), "110 % of FTP");
        assert_eq!(
            ride.zone_for_power(99.0, 180.0),
            Some(1),
            "a reading on a bound belongs to the zone it tops"
        );
        assert_eq!(ride.zone_for_power(99.5, 180.0), Some(2));
        assert_eq!(ride.zone_for_power(400.0, 180.0), Some(7));
        assert_eq!(
            ride.zone_for_power(5000.0, 180.0),
            Some(7),
            "past the open top is still the top zone"
        );
        assert_eq!(ride.zone_for_power(1.0, 180.0), Some(1));
    }

    fn store(
        conn: &rusqlite::Connection,
        key: &str,
        value: &serde_json::Value,
    ) -> rusqlite::Result<()> {
        crate::persistence::settings::set_settings_on(conn, &[(key.to_string(), value.to_string())])
            .map(|_| ())
    }

    fn settings_db() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER);
             CREATE TABLE sport_settings (id TEXT PRIMARY KEY, data TEXT);
             CREATE TABLE athlete_profile (id TEXT PRIMARY KEY, data TEXT);
             CREATE TABLE wellness (date TEXT PRIMARY KEY, resting_hr REAL, weight REAL, raw TEXT);
             CREATE TABLE activity_metrics (activity_id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '',
                 date INTEGER NOT NULL, distance REAL NOT NULL DEFAULT 0,
                 moving_time INTEGER NOT NULL DEFAULT 0, sport_type TEXT NOT NULL);
             CREATE TABLE activity_curves (activity_id TEXT NOT NULL, kind TEXT NOT NULL,
                 points BLOB NOT NULL, PRIMARY KEY (activity_id, kind));
             CREATE TABLE activity_bodies (activity_id TEXT PRIMARY KEY, date INTEGER NOT NULL, raw TEXT NOT NULL);",
        )
        .unwrap();
        conn.execute_batch(crate::persistence::link_feed::TABLES_SQL)
            .unwrap();
        conn.execute_batch(include_str!(
            "../../migrations/m20261209_010100_athlete_thresholds.sql"
        ))
        .unwrap();
        conn.execute_batch(include_str!(
            "../../migrations/m20261214_115138_threshold_sources.sql"
        ))
        .unwrap();
        conn
    }

    fn read(ftp: f64, lthr: f64) -> crate::fit::FitThresholds {
        crate::fit::FitThresholds {
            ftp: Some(ftp),
            threshold_hr: Some(lthr),
            max_hr: Some(199.0),
            weight_kg: Some(79.0),
            ..Default::default()
        }
    }

    const DAY: i64 = 86_400;

    #[test]
    fn a_date_between_or_before_figures_answers_the_file_it_falls_under() {
        // (label, files recorded in order as (days back, FTP, HR),
        //  reads as (days back, expected FTP))
        let cases = vec![
            (
                "a_date_between_two_files_answers_the_earlier_file",
                vec![(10, 240.0, 170.0), (20, 251.0, 177.0)],
                vec![(15, 240.0), (10, 240.0)],
            ),
            (
                "an_older_file_ingested_late_does_not_replace_a_newer_figure",
                vec![(20, 251.0, 177.0), (10, 240.0, 170.0)],
                vec![(30, 251.0), (12, 240.0)],
            ),
        ];
        for (label, files, reads) in cases {
            let conn = settings_db();
            for (days, ftp, hr) in files {
                record_file_thresholds(
                    &conn,
                    FfiSourceKind::Files,
                    "Ride",
                    days * DAY,
                    &read(ftp, hr),
                )
                .unwrap();
            }
            for (days, expected) in reads {
                assert_eq!(
                    thresholds_for(&conn, "Ride", days * DAY)
                        .ftp
                        .map(|t| t.value),
                    Some(expected),
                    "{label}"
                );
            }
        }
    }

    /// Scenario: a backfill stores the newest month first, so a file that agrees
    /// with a stored one arrives before an older file with another figure.
    ///
    /// Expected behaviour: every file's own day answers that file's figure, in
    /// any order the files arrive.
    #[test]
    fn a_figure_that_agrees_with_a_neighbour_survives_an_older_file_that_differs() {
        let order = |files: &[(i64, f64)]| {
            let conn = settings_db();
            for (days, ftp) in files {
                record_file_thresholds(
                    &conn,
                    FfiSourceKind::Files,
                    "Ride",
                    days * DAY,
                    &read(*ftp, 170.0),
                )
                .unwrap();
            }
            conn
        };
        let ftp_on = |conn: &rusqlite::Connection, days: i64| {
            thresholds_for(conn, "Ride", days * DAY)
                .ftp
                .map(|t| t.value)
        };
        let conn = order(&[(30, 251.0), (20, 251.0), (10, 240.0)]);
        assert_eq!(ftp_on(&conn, 20), Some(251.0));
        assert_eq!(ftp_on(&conn, 30), Some(251.0));
        assert_eq!(ftp_on(&conn, 10), Some(240.0));

        let conn = order(&[(10, 251.0), (30, 251.0), (20, 240.0)]);
        assert_eq!(ftp_on(&conn, 30), Some(251.0));
        assert_eq!(ftp_on(&conn, 20), Some(240.0));
        assert_eq!(ftp_on(&conn, 10), Some(251.0));
    }

    /// Scenario: the same files in every order, from a seeded shuffle.
    ///
    /// Expected behaviour: each file's own day answers that file's figure.
    #[test]
    fn every_order_of_arrival_gives_each_file_its_own_figure() {
        let files: Vec<(i64, f64)> = (1..=12)
            .map(|day| (day * 3, if day % 4 < 2 { 251.0 } else { 240.0 }))
            .collect();
        let mut seed = 0x2545_f491_4f6c_dd1d_u64;
        for _ in 0..40 {
            let mut shuffled = files.clone();
            for i in (1..shuffled.len()).rev() {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                shuffled.swap(i, (seed % (i as u64 + 1)) as usize);
            }
            let conn = settings_db();
            for (days, ftp) in &shuffled {
                record_file_thresholds(
                    &conn,
                    FfiSourceKind::Files,
                    "Ride",
                    days * DAY,
                    &read(*ftp, 170.0),
                )
                .unwrap();
            }
            for (days, ftp) in &files {
                assert_eq!(
                    thresholds_for(&conn, "Ride", days * DAY)
                        .ftp
                        .map(|t| t.value),
                    Some(*ftp),
                    "day {days} in order {shuffled:?}"
                );
            }
        }
    }

    #[test]
    fn a_measured_wellness_day_outranks_a_weight_a_file_carries_from_before_it() {
        let conn = settings_db();
        record_file_thresholds(
            &conn,
            FfiSourceKind::Files,
            "Ride",
            DAY,
            &crate::fit::FitThresholds {
                weight_kg: Some(75.0),
                resting_hr: Some(52.0),
                ..Default::default()
            },
        )
        .unwrap();
        conn.execute(
            "INSERT INTO wellness (date, resting_hr, weight) VALUES ('1970-01-21', 48, 70.2)",
            [],
        )
        .unwrap();
        let weight = |days: i64| thresholds_for(&conn, "Ride", days * DAY).weight_kg;
        let resting = |days: i64| thresholds_for(&conn, "Ride", days * DAY).resting_hr;
        let after = weight(25).unwrap();
        assert_eq!(
            (after.value, after.source),
            (70.2, ThresholdSource::Wellness)
        );
        assert_eq!(resting(25).map(|t| t.value), Some(48.0));
        let before = weight(15).unwrap();
        assert_eq!((before.value, before.source), (75.0, ThresholdSource::File));
        assert_eq!(resting(15).map(|t| t.value), Some(52.0));
        let listed = source_figures(&conn, "Ride", ThresholdField::WeightKg, 25 * DAY);
        assert_eq!(
            listed.iter().map(|f| f.value).collect::<Vec<_>>(),
            vec![70.2, 75.0]
        );
    }

    #[test]
    fn a_wellness_day_at_or_before_the_ride_outranks_the_undated_profile() {
        let conn = settings_db();
        conn.execute(
            "INSERT INTO athlete_profile (id, data) VALUES ('current', ?1)",
            [r#"{"icu_weight":75,"icu_resting_hr":50}"#],
        )
        .unwrap();
        for (date, hr, kg) in [("1970-01-11", 62, 83.0), ("1970-01-21", 48, 69.0)] {
            conn.execute(
                "INSERT INTO wellness (date, resting_hr, weight) VALUES (?1, ?2, ?3)",
                rusqlite::params![date, hr, kg],
            )
            .unwrap();
        }
        let read = |days: i64| {
            let t = thresholds_for(&conn, "Ride", days * DAY);
            let (w, r) = (t.weight_kg.unwrap(), t.resting_hr.unwrap());
            ((w.value, w.source), (r.value, r.source))
        };
        let wellness = ThresholdSource::Wellness;
        assert_eq!(read(15), ((83.0, wellness), (62.0, wellness)));
        assert_eq!(read(25), ((69.0, wellness), (48.0, wellness)));
        let profile = ThresholdSource::Profile;
        assert_eq!(read(5), ((75.0, profile), (50.0, profile)));
        let listed = source_figures(&conn, "Ride", ThresholdField::WeightKg, 25 * DAY);
        assert_eq!(
            listed.iter().map(|f| f.value).collect::<Vec<_>>(),
            vec![69.0, 75.0]
        );
    }

    #[test]
    fn a_wellness_weight_with_no_resting_hr_leaves_the_profile_resting_hr() {
        let conn = settings_db();
        conn.execute(
            "INSERT INTO athlete_profile (id, data) VALUES ('current', ?1)",
            [r#"{"icu_weight":75,"icu_resting_hr":50}"#],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO wellness (date, weight) VALUES ('1970-01-11', 83.0)",
            [],
        )
        .unwrap();
        let t = thresholds_for(&conn, "Ride", 15 * DAY);
        assert_eq!(
            t.weight_kg.map(|f| (f.value, f.source)),
            Some((83.0, ThresholdSource::Wellness))
        );
        assert_eq!(
            t.resting_hr.map(|f| (f.value, f.source)),
            Some((50.0, ThresholdSource::Profile))
        );
    }

    /// Scenario: an earlier build kept an FTP of 300 the athlete typed, and
    /// the sport settings say 250.
    ///
    /// Expected behaviour: the sport settings answer, and with no source at
    /// all the athlete's row answers nothing.
    #[test]
    fn an_athletes_stored_figure_answers_before_no_source() {
        let conn = settings_db();
        place_threshold_row(&conn, ATHLETE_SOURCE, "Ride", "ftp", 300.0, None, 0).unwrap();
        place_threshold_row(
            &conn,
            ATHLETE_SOURCE,
            ATHLETE_KEY,
            "weight_kg",
            70.0,
            None,
            0,
        )
        .unwrap();
        assert_eq!(
            thresholds_for(&conn, "Ride", DAY),
            AthleteThresholds::default()
        );

        conn.execute(
            "INSERT INTO sport_settings (id, data) VALUES ('current', ?)",
            [r#"[{"types":["Ride"],"ftp":250}]"#],
        )
        .unwrap();
        let read = thresholds_for(&conn, "Ride", DAY);
        assert_eq!(
            read.ftp.map(|t| (t.value, t.source)),
            Some((250.0, ThresholdSource::SportSettings))
        );
        assert_eq!(read.weight_kg, None);
        let rows: i64 = conn
            .query_row(
                "SELECT count(*) FROM athlete_thresholds WHERE source = 'athlete'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(rows, 2, "the stored rows are kept as written");
    }

    /// Scenario: an earlier version kept the athlete's figures as one map by
    /// sport, with a weight under two sports.
    ///
    /// Expected behaviour: an open moves the map into the table under the
    /// athlete, the profile figure under the athlete's key with Ride's value,
    /// removes the map, and a second open moves nothing more. No threshold is
    /// read from the moved rows.
    #[test]
    fn a_stored_per_sport_profile_override_moves_to_the_athlete_and_keeps_its_sport_figures() {
        let conn = settings_db();
        store(
            &conn,
            OVERRIDE_KEY,
            &serde_json::json!({
                "Ride": {"ftp": 250.0, "weight_kg": 70.0},
                "Run": {"weight_kg": 80.0, "resting_hr": 50.0, "threshold_pace": 3.5}
            }),
        )
        .unwrap();
        let moved = |conn: &rusqlite::Connection| {
            let mut stmt = conn
                .prepare(
                    "SELECT sport_key, field, value FROM athlete_thresholds
                     WHERE source = 'athlete' ORDER BY sport_key, field",
                )
                .unwrap();
            stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, f64>(2)?,
                ))
            })
            .unwrap()
            .map(Result::unwrap)
            .collect::<Vec<_>>()
        };
        let expected = vec![
            ("Ride".to_string(), "ftp".to_string(), 250.0),
            ("Run".to_string(), "threshold_pace".to_string(), 3.5),
            ("__athlete".to_string(), "resting_hr".to_string(), 50.0),
            ("__athlete".to_string(), "weight_kg".to_string(), 70.0),
        ];
        adopt_legacy_overrides(&conn).unwrap();
        assert_eq!(moved(&conn), expected, "Ride's weight wins");
        assert_eq!(
            crate::persistence::settings::setting_from(&conn, OVERRIDE_KEY).unwrap(),
            None,
            "the map is gone once its figures are in the table"
        );
        assert_eq!(
            thresholds_for(&conn, "Run", DAY),
            AthleteThresholds::default()
        );

        adopt_legacy_overrides(&conn).unwrap();
        assert_eq!(moved(&conn), expected, "a second open moves nothing");
    }

    #[test]
    fn a_file_figure_survives_a_record_backup_restored_into_an_empty_library() {
        let source = crate::persistence::PersistentEngine::in_memory().unwrap();
        record_file_thresholds(
            &source.db,
            FfiSourceKind::Files,
            "Ride",
            10 * DAY,
            &read(240.0, 170.0),
        )
        .unwrap();
        let payload =
            crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();
        let json = serde_json::to_string(&payload).unwrap();

        let mut target = crate::persistence::PersistentEngine::in_memory().unwrap();
        target.restore_record_json(&json).unwrap();

        let restored = thresholds_for(&target.db, "Ride", 20 * DAY);
        assert_eq!(
            restored.ftp,
            Some(Sourced::of(240.0, ThresholdSource::File))
        );
        assert_eq!(restored.weight_kg.map(|t| t.value), Some(79.0));
    }

    /// Scenario: an earlier build kept power zones as percents of FTP and
    /// heart rate zones in bpm the athlete typed, over sport settings that list
    /// both.
    ///
    /// Expected behaviour: the screen names the sport settings' bounds, and
    /// each edge in watts and bpm from them.
    #[test]
    fn the_thresholds_screen_names_the_sport_settings_bounds_over_a_stored_row() {
        use crate::FfiZoneSource as Source;
        use crate::persistence::fitness::zone_settings::place_zone_row;
        let conn = settings_db();
        conn.execute_batch(include_str!(
            "../../migrations/m20261209_104500_zone_settings.sql"
        ))
        .unwrap();
        record_file_thresholds(
            &conn,
            FfiSourceKind::Files,
            "Ride",
            10 * DAY,
            &read(200.0, 170.0),
        )
        .unwrap();
        conn.execute(
            "INSERT INTO sport_settings (id, data) VALUES ('current', ?)",
            [r#"[{"types":["Ride"],"hr_zones":[120,140,155,170,185],"power_zones":[55,75,999]}]"#],
        )
        .unwrap();
        assert!(place_zone_row(&conn, "Ride", "power", "[50,70,85,100,115,140]", 0).unwrap());
        assert!(place_zone_row(&conn, "Ride", "hr", "[110,130,150,165,180]", 0).unwrap());

        let screen = crate::persistence::screens::thresholds_screen_at(&conn, 20 * DAY);
        let ride = screen.sports.iter().find(|s| s.sport == "Ride").unwrap();
        assert_eq!(ride.power_zone_source, Source::SportSettings);
        assert_eq!(ride.power_zones, vec![55.0, 75.0, 999.0]);
        assert_eq!(ride.power_zone_watts, vec![Some(110.0), Some(150.0), None]);
        assert_eq!(ride.hr_zones.source, Source::SportSettings);
        assert_eq!(ride.hr_zones.upper, vec![120.0, 140.0, 155.0, 170.0, 185.0]);
        assert_eq!(ride.hr_zone_bpm, ride.hr_zones.upper);
    }

    /// Scenario: Run's sport settings list pace zones, and Ride has none to show.
    ///
    /// Expected behaviour: the screen names the sport settings' pace edges, the
    /// defaults before any are listed; a sport that is not judged by pace
    /// carries none.
    #[test]
    fn the_thresholds_screen_carries_the_pace_zones_of_a_pace_sport() {
        use crate::FfiZoneSource as Source;
        let conn = settings_db();
        let of = |conn: &rusqlite::Connection, sport: &str| {
            crate::persistence::screens::thresholds_screen_at(conn, 20 * DAY)
                .sports
                .into_iter()
                .find(|s| s.sport == sport)
                .unwrap()
        };
        let defaults = of(&conn, "Run").pace_zones.expect("run has pace zones");
        assert_eq!(defaults.source, Source::Default);
        assert_eq!(defaults.upper.last(), Some(&999.0));

        conn.execute(
            "INSERT INTO sport_settings (id, data) VALUES ('current', ?)",
            [r#"[{"types":["Run"],"threshold_pace":3.5,"pace_zones":[78,88,95,100,104,112,999]}]"#],
        )
        .unwrap();
        let listed = of(&conn, "Run").pace_zones.unwrap();
        assert_eq!(listed.source, Source::SportSettings);
        assert_eq!(
            listed.upper,
            vec![78.0, 88.0, 95.0, 100.0, 104.0, 112.0, 999.0]
        );
        assert!(of(&conn, "Ride").pace_zones.is_none());
    }

    /// Scenario: the power edges are percents of FTP and the heart rate edges
    /// are bpm or percents of maximum heart rate, so a page multiplied them.
    ///
    /// Expected behaviour: the screen read carries each edge in watts and in
    /// bpm, the open top as absent, and an edge with nothing to scale by as
    /// absent too.
    #[test]
    fn the_thresholds_screen_carries_each_zone_edge_in_absolute_units() {
        let conn = settings_db();
        record_file_thresholds(
            &conn,
            FfiSourceKind::Files,
            "Ride",
            10 * DAY,
            &read(200.0, 170.0),
        )
        .unwrap();
        conn.execute(
            "INSERT INTO sport_settings (id, data) VALUES ('current', ?)",
            [r#"[{"types":["Ride"],"max_hr":190,"hr_zones":[120,140,155,170,185],"power_zones":[55,75,999]},
                 {"types":["Run"],"max_hr":200}]"#],
        )
        .unwrap();
        let screen = crate::persistence::screens::thresholds_screen_at(&conn, 20 * DAY);
        let of = |sport: &str| screen.sports.iter().find(|s| s.sport == sport).unwrap();

        let ride = of("Ride");
        assert_eq!(ride.power_zone_watts, vec![Some(110.0), Some(150.0), None]);
        assert_eq!(ride.hr_zone_bpm, vec![120.0, 140.0, 155.0, 170.0, 185.0]);

        let run = of("Run");
        assert!(run.power_zone_watts.is_empty());
        assert_eq!(run.hr_zone_bpm, vec![120.0, 140.0, 160.0, 180.0, 200.0]);
    }

    /// Scenario: a library holds rides and runs with power, heart rate and
    /// pace streams, a peak heart rate on each body, and an eFTP served for a
    /// day, and no source gives a threshold.
    ///
    /// Expected behaviour: every threshold and the resting heart rate are
    /// unset for both sports. Nothing is worked out from the streams, the
    /// peaks or the served eFTP.
    #[test]
    fn a_library_with_streams_and_no_source_answers_no_threshold() {
        use crate::net::types::StreamDto;
        let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
        let at = 1_700_000_000_i64;
        let stream = |kind: &str, data: Vec<f64>| StreamDto {
            kind: kind.into(),
            data: data.into_iter().map(Some).collect(),
            data2: None,
            lists: None,
        };
        let add = |id: &str, sport: &str, start: i64, streams: Vec<StreamDto>| {
            engine
                .db
                .execute(
                    "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                             start_date, name, distance_meters, duration_secs)
                     VALUES (?1, ?2, 0, 0, 0, 0, ?3, ?1, 0, 0)",
                    rusqlite::params![id, sport, start],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                                   elapsed_time, elevation_gain, sport_type)
                     VALUES (?1, ?1, ?2, 0, 0, 0, 0, ?3)",
                    rusqlite::params![id, start, sport],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
                    rusqlite::params![
                        id,
                        start,
                        serde_json::json!({"type": sport, "max_heartrate": 184}).to_string()
                    ],
                )
                .unwrap();
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
            engine.store_trackless_streams(id, &streams).unwrap();
        };
        let clock: Vec<f64> = (0..=1500).map(f64::from).collect();
        for day in 0..3 {
            let start = at - day * DAY;
            add(
                &format!("ride-{day}"),
                "Ride",
                start,
                vec![
                    stream("time", clock.clone()),
                    stream("watts", vec![260.0; clock.len()]),
                    stream("heartrate", vec![160.0; clock.len()]),
                ],
            );
            add(
                &format!("run-{day}"),
                "Run",
                start + 7200,
                vec![
                    stream("time", clock.clone()),
                    stream(
                        "distance",
                        clock
                            .iter()
                            .map(|t| {
                                if *t <= 120.0 {
                                    t * 5.5
                                } else {
                                    660.0 + (t - 120.0) * 3.8
                                }
                            })
                            .collect(),
                    ),
                    stream("heartrate", vec![165.0; clock.len()]),
                ],
            );
        }
        engine
            .db
            .execute(
                "INSERT INTO wellness (date, raw) VALUES ('2023-11-10', ?1)",
                [r#"{"sportInfo":[{"type":"Ride","eftp":262}]}"#],
            )
            .unwrap();
        crate::persistence::fitness::curves_local::refresh(&engine.db, at + DAY).unwrap();

        let mut filled = Vec::new();
        for sport in ["Ride", "Run"] {
            let found = thresholds_for(&engine.db, sport, at + 3 * 3600);
            for field in [
                ThresholdField::Ftp,
                ThresholdField::ThresholdHr,
                ThresholdField::MaxHr,
                ThresholdField::RestingHr,
                ThresholdField::ThresholdPace,
            ] {
                if let Some(figure) = found.get(field) {
                    filled.push((sport, field.name(), figure));
                }
            }
        }
        assert!(filled.is_empty(), "{filled:#?}");
    }

    /// Scenario: the figures the rides intervals.icu scored name are read from
    /// a table the schema keeps beside the bodies and the marks, through every
    /// write of either, in either order.
    ///
    /// Expected behaviour: each read answers what a pass over the bodies
    /// would: the newest scored ride of the sport's family that names a
    /// positive figure, and nothing from a ride no longer marked
    /// intervals.icu's or no longer stored.
    #[test]
    fn the_served_figures_follow_every_write_of_a_body_and_of_its_mark() {
        let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
        let db = &engine.db;
        let at = 1_700_000_000_i64;
        let body = |id: &str, sport: &str, date: i64, max_hr: serde_json::Value| {
            let raw = serde_json::json!({
                "id": id, "type": sport, "icu_training_load": 50, "athlete_max_hr": max_hr,
            });
            db.execute(
                "INSERT OR REPLACE INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
                rusqlite::params![id, date, raw.to_string()],
            )
            .unwrap();
        };
        let mark = |id: &str, origin: &str| {
            db.execute(
                "INSERT INTO ride_parts (activity_id, part, origin, stamped_at)
                 VALUES (?1, 'figures', ?2, 0)
                 ON CONFLICT (activity_id, part) DO UPDATE SET origin = excluded.origin",
                rusqlite::params![id, origin],
            )
            .unwrap();
        };
        let max_hr = |sport: &str| thresholds_for(db, sport, at).max_hr.map(|s| s.value);

        body("i1", "Ride", at - 10 * DAY, serde_json::json!(181));
        assert_eq!(max_hr("Ride"), None, "a body with no mark is nobody's");
        mark("i1", "intervals");
        assert_eq!(
            max_hr("Ride"),
            Some(181.0),
            "the mark written after the body"
        );

        mark("i2", "intervals");
        body("i2", "VirtualRide", at - 5 * DAY, serde_json::json!(184));
        assert_eq!(
            max_hr("Ride"),
            Some(184.0),
            "the mark written before the body, and the newest ride of the family answers"
        );
        assert_eq!(max_hr("Run"), None, "another family's rides say nothing");

        body("i2", "VirtualRide", at - 5 * DAY, serde_json::json!(186));
        assert_eq!(max_hr("Ride"), Some(186.0), "a body stored again");
        db.execute(
            "UPDATE activity_bodies SET raw = json_set(raw, '$.athlete_max_hr', 187)
             WHERE activity_id = 'i2'",
            [],
        )
        .unwrap();
        assert_eq!(max_hr("Ride"), Some(187.0), "a body rewritten in place");

        body("i3", "Ride", at - DAY, serde_json::json!(0));
        mark("i3", "intervals");
        body("i4", "Ride", at - DAY, serde_json::json!("fast"));
        mark("i4", "intervals");
        db.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('i5', ?1, 'not json')",
            [at - DAY],
        )
        .unwrap();
        mark("i5", "intervals");
        assert_eq!(
            max_hr("Ride"),
            Some(187.0),
            "a zero, a word and a body that is not JSON name no figure"
        );

        mark("i2", "veloq");
        assert_eq!(
            max_hr("Ride"),
            Some(181.0),
            "figures Veloq worked out are not read"
        );
        mark("i2", "intervals");
        assert_eq!(max_hr("Ride"), Some(187.0));
        db.execute("DELETE FROM activity_bodies WHERE activity_id = 'i2'", [])
            .unwrap();
        assert_eq!(
            max_hr("Ride"),
            Some(181.0),
            "a removed body takes its figure"
        );
        crate::persistence::ride_parts::clear(
            db,
            "i1",
            crate::persistence::ride_parts::Part::Figures,
        )
        .unwrap();
        assert_eq!(max_hr("Ride"), None, "a cleared mark takes its figure");

        let held: i64 = db
            .query_row("SELECT count(*) FROM served_thresholds", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(held, 0, "no row outlives the ride it was read from");
    }
}
