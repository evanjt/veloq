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
        // Compared as watts times 100 against percent times FTP, so a reading
        // that lands on a bound is not split by rounding.
        let below = self
            .power_zones
            .iter()
            .take_while(|percent| watts * 100.0 > **percent * ftp)
            .count();
        Some(below.min(self.power_zones.len() - 1) as u32 + 1)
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

/// The set cycling FTP: the `ftp` of the entry covering cycling, else the FTP
/// the newest cycling activity was analysed against.
pub(crate) fn cycling_ftp(conn: &rusqlite::Connection, settings: &SportSettings) -> Option<f64> {
    let set = settings
        .family_entry_for("Ride")
        .and_then(|entry| entry.ftp)
        .filter(|ftp| ftp.is_finite() && *ftp > 0.0);
    set.or_else(|| {
        let cycling = crate::sport::sql_list(&crate::sport::family_of("Ride"));
        conn.query_row(
            &format!(
                "SELECT ftp FROM activity_metrics
                 WHERE sport_type IN ({cycling}) AND ftp > 0
                 ORDER BY date DESC LIMIT 1"
            ),
            [],
            |row| row.get::<_, f64>(0),
        )
        .ok()
    })
}

/// The set running LTHR: the `lthr` of the entry covering running.
pub(crate) fn running_lthr(settings: &SportSettings) -> Option<f64> {
    settings
        .family_entry_for("Run")
        .and_then(|entry| entry.lthr)
        .filter(|lthr| lthr.is_finite() && *lthr > 0.0)
}

/// Where a threshold figure came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ThresholdSource {
    /// The athlete set it.
    Athlete,
    /// The sport settings body intervals.icu holds.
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
    /// What Veloq estimates from the athlete's own rides when no source gives a
    /// figure: the last rung.
    Estimate,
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
    /// The first second of the day a figure the athlete set holds from, unset
    /// for one that holds from the start of history and for every other source.
    pub from: Option<i64>,
}

impl Sourced {
    fn of(value: f64, source: ThresholdSource) -> Self {
        Self {
            value,
            source,
            from: None,
        }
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
    pub fitness_days: Option<Sourced>,
    pub fatigue_days: Option<Sourced>,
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
    /// The fitness time constant in days, the athlete's rather than a sport's.
    FitnessDays,
    /// The fatigue time constant in days, the athlete's rather than a sport's.
    FatigueDays,
}

impl From<ThresholdSource> for crate::FfiThresholdSource {
    fn from(source: ThresholdSource) -> Self {
        match source {
            ThresholdSource::Athlete => Self::Athlete,
            ThresholdSource::SportSettings => Self::SportSettings,
            ThresholdSource::Profile => Self::Profile,
            ThresholdSource::Wellness => Self::Wellness,
            ThresholdSource::Estimate => Self::Estimate,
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
            ThresholdField::FitnessDays => self.fitness_days,
            ThresholdField::FatigueDays => self.fatigue_days,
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

/// The fitness and fatigue days, filed under the athlete's key whichever sport
/// asks. They have no sport settings or file figure, and no profile fallback.
pub(crate) const DAYS_FIELDS: [ThresholdField; 2] =
    [ThresholdField::FitnessDays, ThresholdField::FatigueDays];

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
        .map(|(_, value)| value)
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

/// Keep what `source` says of `field` for `sport` at `at`, when it differs
/// from that source's figure in force then, so the rows grow by changes rather
/// than by activities. intervals.icu answers from its stored bodies and is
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
    let key = sport_key(sport);
    let rows = sourced_rows(conn, Some(source))?;
    if sourced_figure(&rows, source, Some(&key), field, at) == Some(value) {
        return Ok(false);
    }
    write_sourced(conn, source, &key, field, value, at)?;
    super::ride_metrics::note_threshold_written();
    Ok(true)
}

/// Keep what an activity file at `at` says of the athlete's thresholds, each
/// figure under the files source. A file that carries none, or none that
/// differ from the figures already in force at its date, writes nothing.
pub(crate) fn record_file_thresholds(
    conn: &rusqlite::Connection,
    sport: &str,
    at: i64,
    found: &crate::fit::FitThresholds,
) -> rusqlite::Result<()> {
    crate::persistence::profile::record_file_profile(conn, at, found)?;
    for (field, value) in [
        (ThresholdField::Ftp, found.ftp),
        (ThresholdField::ThresholdHr, found.threshold_hr),
        (ThresholdField::MaxHr, found.max_hr),
        (ThresholdField::RestingHr, found.resting_hr),
        (ThresholdField::WeightKg, found.weight_kg),
    ] {
        if let Some(value) = value {
            record_source_threshold(conn, FfiSourceKind::Files, sport, field, value, at)?;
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
                    write_hand_set(conn, &key, field, Some(value), None, 0)?;
                }
            }
        }
        conn.execute("DELETE FROM settings WHERE key = ?1", [OVERRIDE_KEY])?;
        Ok(())
    })
}

/// Replace the hand-set row of `field` under `key` that holds from `from`, or
/// remove it with a `value` of `None`.
fn write_hand_set(
    conn: &rusqlite::Connection,
    key: &str,
    field: ThresholdField,
    value: Option<f64>,
    from: Option<i64>,
    set_at: i64,
) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM athlete_thresholds
         WHERE source = ?1 AND sport_key = ?2 AND field = ?3 AND effective_from IS ?4",
        rusqlite::params![ATHLETE_SOURCE, key, field.name(), from],
    )?;
    if let Some(value) = value {
        conn.execute(
            "INSERT INTO athlete_thresholds
                 (source, sport_key, field, value, effective_from, set_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![ATHLETE_SOURCE, key, field.name(), value, from, set_at],
        )?;
    }
    Ok(())
}

/// The hand-set figure of `field` under `key` for a ride on `at`: the newest
/// row that holds by then, a row from the start of history after any dated
/// one. With `after`, the earliest row that starts later instead, which is
/// what a ride from before every set figure falls back to.
fn hand_set(
    conn: &rusqlite::Connection,
    key: &str,
    field: ThresholdField,
    at: i64,
    after: bool,
) -> Option<Sourced> {
    let sql = if after {
        "SELECT value, effective_from FROM athlete_thresholds
         WHERE source = ?4 AND sport_key = ?1 AND field = ?2 AND value > 0
           AND effective_from > ?3
         ORDER BY effective_from ASC LIMIT 1"
    } else {
        "SELECT value, effective_from FROM athlete_thresholds
         WHERE source = ?4 AND sport_key = ?1 AND field = ?2 AND value > 0
           AND (effective_from IS NULL OR effective_from <= ?3)
         ORDER BY effective_from IS NULL, effective_from DESC LIMIT 1"
    };
    let found = conn.query_row(
        sql,
        rusqlite::params![key, field.name(), at, ATHLETE_SOURCE],
        |row| Ok((row.get::<_, f64>(0)?, row.get::<_, Option<i64>>(1)?)),
    );
    match found {
        Ok((value, from)) => positive(Some(value)).map(|value| Sourced {
            value,
            source: ThresholdSource::Athlete,
            from,
        }),
        Err(rusqlite::Error::QueryReturnedNoRows) => None,
        Err(e) => {
            log::warn!("veloqrs: [thresholds] hand-set read failed: {e}");
            None
        }
    }
}

/// The key a hand-set `field` is filed under for `sport`.
fn override_key(sport: &str, field: ThresholdField) -> String {
    if PROFILE_FIELDS.contains(&field) || DAYS_FIELDS.contains(&field) {
        ATHLETE_KEY.to_string()
    } else {
        sport_key(sport)
    }
}

/// The thresholds and profile `sport` is judged against on `at`, each with its
/// source. The athlete's own figure in force on that day wins, then the
/// library's sources in its order ([`crate::persistence::wellness_order::threshold_order`]):
/// intervals.icu from its stored bodies, the sport settings and, for resting
/// heart rate and weight, the athlete profile; every other source from the
/// dated figures it gave, its newest at or before `at`, else its earliest
/// after. Resting heart rate and weight, which are the athlete's rather than a
/// sport's, fall back to a source's figure under any sport. A day before every
/// figure the athlete set, with nothing else to answer, takes the earliest of
/// them. Zone bounds are not answered here.
pub(crate) fn thresholds_for(
    conn: &rusqlite::Connection,
    sport: &str,
    at: i64,
) -> AthleteThresholds {
    let key = sport_key(sport);
    let rows = sourced_rows(conn, None).unwrap_or_else(|e| {
        log::warn!("veloqrs: [thresholds] sourced read failed: {e}");
        Vec::new()
    });
    let order = crate::persistence::wellness_order::threshold_order(conn);
    let body = SportSettings::read(conn);
    let entry = body.entry_for(sport);
    let profile = crate::persistence::settings::intervals_profile(conn);
    let wellness = wellness_before(conn, at);
    let mut out = AthleteThresholds::default();
    let put = |field: ThresholdField, slot: &mut Option<Sourced>| {
        let hand_key = override_key(sport, field);
        let icu = || {
            match field {
                ThresholdField::RestingHr => profile.as_ref().and_then(|p| p.resting_hr),
                ThresholdField::WeightKg => profile.as_ref().and_then(|p| p.weight_kg),
                _ => None,
            }
            .map(|value| Sourced::of(value, ThresholdSource::Profile))
            .or_else(|| {
                entry
                    .and_then(|e| match field {
                        ThresholdField::Ftp => positive(e.ftp),
                        ThresholdField::ThresholdHr => positive(e.lthr),
                        ThresholdField::MaxHr => positive(e.max_hr),
                        ThresholdField::ThresholdPace => positive(e.threshold_pace),
                        _ => None,
                    })
                    .map(|value| Sourced::of(value, ThresholdSource::SportSettings))
            })
        };
        let dated = |kind: FfiSourceKind| {
            sourced_figure(&rows, kind, Some(&key), field, at)
                .or_else(|| {
                    PROFILE_FIELDS
                        .contains(&field)
                        .then(|| sourced_figure(&rows, kind, None, field, at))
                        .flatten()
                })
                .map(|value| Sourced::of(value, ThresholdSource::of_kind(kind)))
        };
        let sourced = || {
            order.iter().find_map(|kind| match kind {
                FfiSourceKind::Intervals => icu(),
                other => dated(*other),
            })
        };
        *slot = hand_set(conn, &hand_key, field, at, false)
            .or_else(sourced)
            .or_else(|| wellness_figure(&wellness, field))
            .or_else(|| hand_set(conn, &hand_key, field, at, true))
            .or_else(|| estimate_figure(conn, sport, field, at));
    };
    put(ThresholdField::Ftp, &mut out.ftp);
    put(ThresholdField::ThresholdHr, &mut out.threshold_hr);
    put(ThresholdField::MaxHr, &mut out.max_hr);
    put(ThresholdField::RestingHr, &mut out.resting_hr);
    put(ThresholdField::WeightKg, &mut out.weight_kg);
    put(ThresholdField::ThresholdPace, &mut out.threshold_pace);
    put(ThresholdField::FitnessDays, &mut out.fitness_days);
    put(ThresholdField::FatigueDays, &mut out.fatigue_days);
    if out.threshold_hr.is_none() {
        out.threshold_hr = out.max_hr.map(|max| {
            Sourced::of(
                max.value * THRESHOLD_HR_SHARE_OF_MAX,
                ThresholdSource::Estimate,
            )
        });
    }
    out
}

/// The share of max heart rate Veloq takes as threshold heart rate when no
/// source gives one.
const THRESHOLD_HR_SHARE_OF_MAX: f64 = 0.87;

/// The resting heart rate Veloq assumes when no source and no wellness day
/// gives one.
const ASSUMED_RESTING_HR: f64 = 60.0;

/// A peak heart rate above this is a sensor fault and is not read as a max.
const MAX_PLAUSIBLE_PEAK_HR: f64 = 230.0;

/// What Veloq estimates for `field` when nothing else gives one. Cycling FTP:
/// the highest daily eFTP of the year ending on the day of `at`. Running
/// threshold pace: the critical speed of the stored pace curves of the 90 days
/// ending on that day. Max heart rate: the highest peak the sport's family has
/// stored up to that day.
/// Resting heart rate: an assumed figure. Threshold heart rate is derived from
/// the max heart rate the whole call resolved, in [`thresholds_for`].
fn estimate_figure(
    conn: &rusqlite::Connection,
    sport: &str,
    field: ThresholdField,
    at: i64,
) -> Option<Sourced> {
    let value = match field {
        ThresholdField::Ftp if crate::sport::is_cycling(sport) => {
            super::curves_local::highest_eftp_of_year(conn, at)
        }
        ThresholdField::ThresholdPace if crate::sport::is_running(sport) => {
            super::curves_local::critical_speed_of_trailing_days(conn, sport, at)
        }
        ThresholdField::MaxHr => highest_peak_hr(conn, sport, at),
        ThresholdField::RestingHr => Some(ASSUMED_RESTING_HR),
        _ => None,
    }?;
    Some(Sourced::of(value, ThresholdSource::Estimate))
}

/// The highest stored peak heart rate among the rides of `sport`'s family that
/// started by the end of the day of `at`, skipping a peak above
/// [`MAX_PLAUSIBLE_PEAK_HR`]. This is the one reader of peak heart rate as a max.
fn highest_peak_hr(conn: &rusqlite::Connection, sport: &str, at: i64) -> Option<f64> {
    let day_end = at
        .div_euclid(86_400)
        .saturating_add(1)
        .saturating_mul(86_400);
    let query = format!(
        "SELECT MAX(json_extract(raw, '$.max_heartrate')) FROM activity_bodies
         WHERE date < ?1 AND json_extract(raw, '$.type') IN ({})
           AND json_extract(raw, '$.max_heartrate') > 0
           AND json_extract(raw, '$.max_heartrate') <= ?2",
        crate::sport::sql_list(&crate::sport::family_of(sport))
    );
    conn.query_row(
        &query,
        rusqlite::params![day_end, MAX_PLAUSIBLE_PEAK_HR],
        |row| row.get::<_, Option<f64>>(0),
    )
    .ok()
    .flatten()
    .filter(|v| v.is_finite() && *v > 0.0)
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

/// Set one figure by hand from the start of `from`, or from the start of
/// history with `None`, or clear the figure set from that day with a `value`
/// of `None` so whatever held before it answers again. Rides before `from`
/// keep the figure in force on their own date. A profile figure is the
/// athlete's, whichever sport asks. A value that is not a positive number is
/// refused.
pub(crate) fn set_threshold_override(
    conn: &rusqlite::Connection,
    sport: &str,
    field: ThresholdField,
    value: Option<f64>,
    from: Option<chrono::NaiveDate>,
) -> Result<(), String> {
    if let Some(v) = value.filter(|v| !(v.is_finite() && *v > 0.0)) {
        return Err(format!("{v} is not a positive number"));
    }
    if DAYS_FIELDS.contains(&field)
        && let Some(v) = value
    {
        check_days(conn, field, v, from)?;
    }
    let from = from.map(|day| day.and_time(chrono::NaiveTime::MIN).and_utc().timestamp());
    write_hand_set(
        conn,
        &override_key(sport, field),
        field,
        value,
        from,
        chrono::Utc::now().timestamp(),
    )
    .map_err(|e| e.to_string())?;
    super::ride_metrics::note_threshold_written();
    if DAYS_FIELDS.contains(&field) {
        // The folded series is a function of the days, so every day from this
        // one on is worked out again.
        let today = crate::persistence::wellness::today_iso();
        super::fitness_series::refresh(conn, &today).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The longest time constant, in days, an athlete may set.
const MAX_DAYS: f64 = 365.0;

/// Refuse a days figure that is not a whole number from 1 to 365, or that
/// would not leave fatigue days under fitness days on the day it holds from.
/// The other figure is the athlete's in force that day, else the stored
/// events', else the default.
fn check_days(
    conn: &rusqlite::Connection,
    field: ThresholdField,
    value: f64,
    from: Option<chrono::NaiveDate>,
) -> Result<(), String> {
    if value.fract() != 0.0 || !(1.0..=MAX_DAYS).contains(&value) {
        return Err(format!(
            "{value} is not a whole number of days from 1 to 365"
        ));
    }
    let day = from.unwrap_or(chrono::NaiveDate::MIN);
    let at = day.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
    let (stored_fitness, stored_fatigue) =
        crate::persistence::screens::stored_fitness_days_on(conn, day);
    let other = |other: ThresholdField, stored: u32| {
        hand_set(conn, ATHLETE_KEY, other, at, false).map_or(f64::from(stored), |s| s.value)
    };
    let (fitness, fatigue) = if field == ThresholdField::FitnessDays {
        (value, other(ThresholdField::FatigueDays, stored_fatigue))
    } else {
        (other(ThresholdField::FitnessDays, stored_fitness), value)
    };
    if fatigue >= fitness {
        return Err(format!(
            "fatigue days ({fatigue}) must be fewer than fitness days ({fitness})"
        ));
    }
    Ok(())
}

/// The day a figure holds from, read from `YYYY-MM-DD`; `None` is the start of
/// history. Text that is not a date is refused.
pub(crate) fn parse_effective_from(day: Option<&str>) -> Result<Option<chrono::NaiveDate>, String> {
    day.map(|day| {
        chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
            .map_err(|_| format!("{day} is not a date as YYYY-MM-DD"))
    })
    .transpose()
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
        write_hand_set(conn, key, field, Some(value), from, set_at)?;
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
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unlisted_sport_takes_the_entry_for_unlisted_sports_and_a_family_has_no_fallback() {
        let settings = SportSettings::parse(Some(SETTINGS));

        assert_eq!(settings.entry_for("Walk").unwrap().max_hr, Some(192.0));
        assert!(settings.entry_for("Walk").unwrap().other);
        assert_eq!(
            settings.family_entry_for("VirtualRide").unwrap().ftp,
            Some(212.0)
        );
        assert_eq!(
            settings.entry_for("VirtualRide").unwrap().max_hr,
            Some(192.0)
        );
        assert!(settings.family_entry_for("Walk").is_none());
        assert!(settings.family_entry_for("Swim").is_none());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_first_entry_listing_a_sport_wins_over_a_later_one() {
        let settings = SportSettings::parse(Some(
            r#"[{"types":["Ride"],"ftp":200},{"types":["Ride","VirtualRide"],"ftp":300}]"#,
        ));
        assert_eq!(settings.entry_for("Ride").unwrap().ftp, Some(200.0));
        assert_eq!(
            settings.family_entry_for("VirtualRide").unwrap().ftp,
            Some(200.0)
        );
        assert_eq!(settings.entry_for("VirtualRide").unwrap().ftp, Some(300.0));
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn power_zones_place_nothing_without_a_reading_an_ftp_or_usable_bounds() {
        let settings = SportSettings::parse(Some(SETTINGS));
        let ride = settings.entry_for("Ride").unwrap();
        for (watts, ftp) in [(0.0, 180.0), (-5.0, 180.0), (f64::NAN, 180.0), (198.0, 0.0)] {
            assert_eq!(ride.zone_for_power(watts, ftp), None, "{watts} W at {ftp}");
        }

        let walk = settings.entry_for("Walk").unwrap();
        assert!(walk.power_zones.is_empty());
        assert_eq!(walk.zone_for_power(198.0, 180.0), None);

        let broken =
            SportSettings::parse(Some(r#"[{"types":["Ride"],"power_zones":[55,0,90,999]}]"#));
        assert_eq!(
            broken
                .entry_for("Ride")
                .unwrap()
                .zone_for_power(198.0, 180.0),
            None
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_body_that_is_not_an_array_has_no_entries() {
        for raw in [
            None,
            Some("{"),
            Some(r#"{"ftp":200}"#),
            Some("null"),
            Some("[]"),
        ] {
            let settings = SportSettings::parse(raw);
            assert!(settings.entry_for("Ride").is_none(), "{raw:?}");
            assert!(settings.family_entry_for("Ride").is_none(), "{raw:?}");
        }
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
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_with_only_files_answers_the_newest_files_figures() {
        let conn = settings_db();
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(240.0, 170.0)).unwrap();
        record_file_thresholds(&conn, "Ride", 20 * DAY, &read(251.0, 177.0)).unwrap();

        let now = thresholds_for(&conn, "GravelRide", 30 * DAY);
        assert_eq!(
            now.ftp,
            Some(Sourced {
                value: 251.0,
                source: ThresholdSource::File,
                from: None
            })
        );
        assert_eq!(now.threshold_hr.map(|t| t.value), Some(177.0));
        assert_eq!(now.max_hr.map(|t| t.value), Some(199.0));
        assert_eq!(now.weight_kg.map(|t| t.value), Some(79.0));
        assert_eq!(
            now.resting_hr.map(|t| t.source),
            Some(ThresholdSource::Estimate)
        );
    }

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
                record_file_thresholds(&conn, "Ride", days * DAY, &read(ftp, hr)).unwrap();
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_date_before_every_file_answers_the_earliest_file() {
        let conn = settings_db();
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(240.0, 170.0)).unwrap();
        assert_eq!(
            thresholds_for(&conn, "Ride", DAY).ftp.map(|t| t.value),
            Some(240.0)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sport_with_no_file_figures_answers_none_but_the_profile_follows_the_athlete() {
        let conn = settings_db();
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(240.0, 170.0)).unwrap();

        let run = thresholds_for(&conn, "Run", 20 * DAY);
        assert_eq!(run.ftp, None);
        assert_eq!(run.threshold_hr, None);
        assert_eq!(run.weight_kg.map(|t| t.value), Some(79.0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_with_no_figures_records_nothing() {
        let conn = settings_db();
        record_file_thresholds(&conn, "Ride", DAY, &crate::fit::FitThresholds::default()).unwrap();
        assert!(sourced_rows(&conn, None).unwrap().is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_repeating_the_figures_in_force_adds_no_record() {
        let conn = settings_db();
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(240.0, 170.0)).unwrap();
        let once = sourced_rows(&conn, None).unwrap();
        record_file_thresholds(&conn, "Ride", 20 * DAY, &read(240.0, 170.0)).unwrap();
        assert_eq!(sourced_rows(&conn, None).unwrap(), once);
    }

    #[test]
    fn what_the_athlete_sets_wins_over_the_files_and_clears_back_to_them() {
        let conn = settings_db();
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(240.0, 170.0)).unwrap();

        set_threshold_override(&conn, "GravelRide", ThresholdField::Ftp, Some(265.0), None)
            .unwrap();
        let set = thresholds_for(&conn, "Ride", 20 * DAY);
        assert_eq!(
            set.ftp,
            Some(Sourced {
                value: 265.0,
                source: ThresholdSource::Athlete,
                from: None
            })
        );
        assert_eq!(
            set.threshold_hr.map(|t| t.source),
            Some(ThresholdSource::File)
        );

        set_threshold_override(&conn, "Ride", ThresholdField::Ftp, None, None).unwrap();
        let cleared = thresholds_for(&conn, "Ride", 20 * DAY);
        assert_eq!(
            cleared.ftp,
            Some(Sourced {
                value: 240.0,
                source: ThresholdSource::File,
                from: None
            })
        );
    }

    #[test]
    fn a_profile_figure_set_under_one_sport_answers_for_every_sport() {
        let conn = settings_db();
        set_threshold_override(&conn, "Ride", ThresholdField::WeightKg, Some(70.0), None).unwrap();
        set_threshold_override(&conn, "Run", ThresholdField::RestingHr, Some(48.0), None).unwrap();
        set_threshold_override(&conn, "Ride", ThresholdField::Ftp, Some(250.0), None).unwrap();

        let run = thresholds_for(&conn, "Run", DAY);
        assert_eq!(
            run.weight_kg,
            Some(Sourced {
                value: 70.0,
                source: ThresholdSource::Athlete,
                from: None
            })
        );
        let ride = thresholds_for(&conn, "Ride", DAY);
        assert_eq!(ride.resting_hr.map(|t| t.value), Some(48.0));
        assert_eq!(run.ftp, None, "a sport figure stays with its sport");

        set_threshold_override(&conn, "Run", ThresholdField::WeightKg, None, None).unwrap();
        assert_eq!(thresholds_for(&conn, "Ride", DAY).weight_kg, None);
    }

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
        adopt_legacy_overrides(&conn).unwrap();
        assert_eq!(
            crate::persistence::settings::setting_from(&conn, OVERRIDE_KEY).unwrap(),
            None,
            "the map is gone once its figures are in the table"
        );

        let run = thresholds_for(&conn, "Run", DAY);
        assert_eq!(run.weight_kg.map(|t| t.value), Some(70.0), "Ride wins");
        assert_eq!(run.resting_hr.map(|t| t.value), Some(50.0));
        assert_eq!(run.threshold_pace.map(|t| t.value), Some(3.5));
        assert_eq!(
            thresholds_for(&conn, "Ride", DAY).ftp.map(|t| t.value),
            Some(250.0)
        );

        set_threshold_override(&conn, "Ride", ThresholdField::WeightKg, None, None).unwrap();
        assert_eq!(
            thresholds_for(&conn, "Run", DAY).weight_kg,
            None,
            "a cleared figure does not return from an old per-sport copy"
        );
        let weights: i64 = conn
            .query_row(
                "SELECT count(*) FROM athlete_thresholds WHERE field = 'weight_kg'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(weights, 0);
        adopt_legacy_overrides(&conn).unwrap();
        assert_eq!(
            thresholds_for(&conn, "Run", DAY).weight_kg,
            None,
            "a second open moves nothing back"
        );
    }

    fn day(text: &str) -> chrono::NaiveDate {
        chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn at(text: &str) -> i64 {
        day(text)
            .and_time(chrono::NaiveTime::MIN)
            .and_utc()
            .timestamp()
    }

    fn eftp_day(conn: &rusqlite::Connection, date: &str, eftp: f64) {
        conn.execute(
            "INSERT INTO wellness (date, raw) VALUES (?1, ?2)",
            rusqlite::params![
                date,
                format!(r#"{{"sportInfo":[{{"type":"Ride","eftp":{eftp}}}]}}"#)
            ],
        )
        .unwrap();
    }

    fn estimated_ftp(
        conn: &rusqlite::Connection,
        sport: &str,
        date: &str,
    ) -> Option<(f64, ThresholdSource)> {
        thresholds_for(conn, sport, at(date) + 3_600)
            .ftp
            .map(|t| (t.value, t.source))
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_with_no_ftp_takes_the_highest_daily_eftp_of_the_trailing_year() {
        let conn = settings_db();
        eftp_day(&conn, "2026-01-11", 210.0);
        eftp_day(&conn, "2026-04-11", 240.0);
        eftp_day(&conn, "2026-10-28", 120.0);
        let estimate = ThresholdSource::Estimate;
        assert_eq!(
            estimated_ftp(&conn, "Ride", "2026-10-28"),
            Some((240.0, estimate))
        );
        assert_eq!(
            estimated_ftp(&conn, "Ride", "2027-02-05"),
            Some((240.0, estimate))
        );
        assert_eq!(
            estimated_ftp(&conn, "Ride", "2027-05-01"),
            Some((120.0, estimate)),
            "the 240 has left the year"
        );
        assert_eq!(
            estimated_ftp(&conn, "Ride", "2026-01-05"),
            None,
            "no day holds one yet"
        );
        assert_eq!(
            estimated_ftp(&conn, "Run", "2026-10-28"),
            None,
            "a run takes no cycling estimate"
        );
    }

    fn peak_ride(conn: &rusqlite::Connection, id: &str, sport: &str, day: i64, peak: f64) {
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            rusqlite::params![
                id,
                day * DAY + 3_600,
                format!(r#"{{"type":"{sport}","max_heartrate":{peak}}}"#)
            ],
        )
        .unwrap();
    }

    fn heart_rates(
        conn: &rusqlite::Connection,
        sport: &str,
        day: i64,
    ) -> [Option<(f64, ThresholdSource)>; 3] {
        let found = thresholds_for(conn, sport, day * DAY + 3_600);
        [found.max_hr, found.threshold_hr, found.resting_hr].map(|t| t.map(|t| (t.value, t.source)))
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn max_hr_falls_to_the_highest_peak_of_the_sport_family_so_far() {
        let conn = settings_db();
        peak_ride(&conn, "a", "Ride", 10, 171.0);
        peak_ride(&conn, "b", "VirtualRide", 40, 184.0);
        peak_ride(&conn, "c", "Run", 20, 195.0);
        let estimate = ThresholdSource::Estimate;
        assert_eq!(
            heart_rates(&conn, "Ride", 10),
            [
                Some((171.0, estimate)),
                Some((171.0 * 0.87, estimate)),
                Some((60.0, estimate))
            ],
            "a ride counts on its own day"
        );
        assert_eq!(heart_rates(&conn, "Ride", 50)[0], Some((184.0, estimate)));
        assert_eq!(
            heart_rates(&conn, "Ride", 50)[1],
            Some((184.0 * 0.87, estimate))
        );
        assert_eq!(heart_rates(&conn, "Ride", 30)[0], Some((171.0, estimate)));
        assert_eq!(heart_rates(&conn, "Run", 50)[0], Some((195.0, estimate)));
        assert_eq!(heart_rates(&conn, "Ride", 5)[0], None, "no ride yet");
        assert_eq!(heart_rates(&conn, "Ride", 5)[1], None);
        assert_eq!(heart_rates(&conn, "Swim", 50)[0], None, "no swim has one");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_peak_above_the_sensor_ceiling_is_skipped() {
        let conn = settings_db();
        peak_ride(&conn, "a", "Ride", 10, 171.0);
        peak_ride(&conn, "b", "Ride", 20, 250.0);
        peak_ride(&conn, "c", "Ride", 30, 230.0);
        assert_eq!(heart_rates(&conn, "Ride", 15)[0].map(|t| t.0), Some(171.0));
        assert_eq!(heart_rates(&conn, "Ride", 25)[0].map(|t| t.0), Some(171.0));
        assert_eq!(heart_rates(&conn, "Ride", 35)[0].map(|t| t.0), Some(230.0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_max_hr_wins_and_threshold_hr_follows_it() {
        let conn = settings_db();
        peak_ride(&conn, "a", "Ride", 10, 171.0);
        set_threshold_override(&conn, "Ride", ThresholdField::MaxHr, Some(190.0), None).unwrap();
        let found = thresholds_for(&conn, "Ride", 20 * DAY);
        assert_eq!(
            found.max_hr.map(|t| (t.value, t.source)),
            Some((190.0, ThresholdSource::Athlete))
        );
        assert_eq!(
            found.threshold_hr.map(|t| (t.value, t.source)),
            Some((190.0 * 0.87, ThresholdSource::Estimate))
        );
        set_threshold_override(
            &conn,
            "Ride",
            ThresholdField::ThresholdHr,
            Some(165.0),
            None,
        )
        .unwrap();
        let found = thresholds_for(&conn, "Ride", 20 * DAY);
        assert_eq!(
            found.threshold_hr.map(|t| (t.value, t.source)),
            Some((165.0, ThresholdSource::Athlete))
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_figure_from_any_other_source_wins_over_the_estimate() {
        let conn = settings_db();
        eftp_day(&conn, "2026-01-11", 240.0);
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(200.0, 170.0)).unwrap();
        assert_eq!(
            estimated_ftp(&conn, "Ride", "2026-02-01"),
            Some((200.0, ThresholdSource::File)),
        );

        let conn = settings_db();
        eftp_day(&conn, "2026-01-11", 240.0);
        set_threshold_override(
            &conn,
            "Ride",
            ThresholdField::Ftp,
            Some(280.0),
            Some(day("2026-03-01")),
        )
        .unwrap();
        assert_eq!(
            estimated_ftp(&conn, "Ride", "2026-02-01"),
            Some((280.0, ThresholdSource::Athlete)),
            "a hand-set figure that starts later still wins for an earlier ride"
        );
    }

    /// A ride of `sport` on `date` whose stored pace curve is a constant `speed`
    /// in metres per second at every standard distance.
    fn pace_ride(conn: &rusqlite::Connection, id: &str, sport: &str, date: &str, speed: f64) {
        let points: Vec<f32> = super::super::curves_local::PACE_DISTANCES
            .iter()
            .map(|d| (f64::from(*d) / speed) as f32)
            .collect();
        conn.execute(
            "INSERT INTO activity_metrics (activity_id, date, sport_type) VALUES (?1, ?2, ?3)",
            rusqlite::params![id, at(date) + 3_600, sport],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO activity_curves (activity_id, kind, points) VALUES (?1, 'pace', ?2)",
            rusqlite::params![id, crate::persistence::codec::serialize(&points).unwrap()],
        )
        .unwrap();
    }

    fn estimated_pace(
        conn: &rusqlite::Connection,
        sport: &str,
        date: &str,
    ) -> Option<(f64, ThresholdSource)> {
        thresholds_for(conn, sport, at(date) + 7_200)
            .threshold_pace
            .map(|t| (t.value, t.source))
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_run_with_no_threshold_pace_takes_the_critical_speed_of_its_trailing_90_days() {
        let conn = settings_db();
        pace_ride(&conn, "a", "Run", "2026-03-01", 3.5);
        let estimate = ThresholdSource::Estimate;
        let (speed, source) = estimated_pace(&conn, "Run", "2026-03-01").expect("fitted");
        assert!((speed - 3.5).abs() < 1e-6);
        assert_eq!(source, estimate);
        assert!(
            estimated_pace(&conn, "Run", "2026-05-29").is_some(),
            "still inside the 90 days"
        );
        assert_eq!(
            estimated_pace(&conn, "Run", "2026-05-30"),
            None,
            "the curve is older than 90 days"
        );
        assert_eq!(
            estimated_pace(&conn, "Run", "2026-02-28"),
            None,
            "a ride the day before the curve has none yet"
        );
        assert!(
            estimated_pace(&conn, "TrailRun", "2026-03-02").is_some(),
            "a trail run is in the run family"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_threshold_pace_that_is_set_wins_over_the_critical_speed_estimate() {
        let conn = settings_db();
        pace_ride(&conn, "a", "Run", "2026-03-01", 3.5);
        set_threshold_override(&conn, "Run", ThresholdField::ThresholdPace, Some(4.0), None)
            .unwrap();
        assert_eq!(
            estimated_pace(&conn, "Run", "2026-03-02"),
            Some((4.0, ThresholdSource::Athlete))
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_swim_takes_no_critical_speed_estimate() {
        let conn = settings_db();
        pace_ride(&conn, "a", "Swim", "2026-03-01", 1.2);
        assert_eq!(estimated_pace(&conn, "Swim", "2026-03-02"), None);
    }

    fn wellness_day(
        conn: &rusqlite::Connection,
        date: &str,
        resting_hr: Option<f64>,
        weight: Option<f64>,
    ) {
        conn.execute(
            "INSERT INTO wellness (date, resting_hr, weight) VALUES (?1, ?2, ?3)",
            rusqlite::params![date, resting_hr, weight],
        )
        .unwrap();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn resting_hr_and_weight_fall_to_the_newest_wellness_day_at_or_before_the_ride() {
        let conn = settings_db();
        wellness_day(&conn, "2026-01-10", Some(52.0), Some(71.0));
        wellness_day(&conn, "2026-01-20", Some(48.0), None);
        let resting = |date: &str| {
            thresholds_for(&conn, "Ride", at(date) + 3_600)
                .resting_hr
                .map(|t| (t.value, t.source))
        };
        assert_eq!(
            resting("2026-01-15"),
            Some((52.0, ThresholdSource::Wellness))
        );
        assert_eq!(
            resting("2026-01-10"),
            Some((52.0, ThresholdSource::Wellness))
        );
        assert_eq!(
            resting("2026-01-25"),
            Some((48.0, ThresholdSource::Wellness))
        );
        assert_eq!(
            resting("2026-01-05"),
            Some((60.0, ThresholdSource::Estimate)),
            "no wellness day holds one yet"
        );
        assert_eq!(
            thresholds_for(&conn, "Ride", at("2026-01-25"))
                .weight_kg
                .map(|t| t.value),
            Some(71.0),
            "weight reads the newest day that holds a weight"
        );
        assert_eq!(
            thresholds_for(&conn, "Ride", at("2026-01-25")).ftp,
            None,
            "wellness answers no other figure"
        );

        set_threshold_override(&conn, "Ride", ThresholdField::RestingHr, Some(55.0), None).unwrap();
        for date in ["2026-01-05", "2026-01-15", "2026-01-25"] {
            assert_eq!(
                resting(date),
                Some((55.0, ThresholdSource::Athlete)),
                "{date}"
            );
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_wellness_figure_answers_before_a_figure_the_athlete_sets_for_a_later_day() {
        let conn = settings_db();
        wellness_day(&conn, "2026-01-10", Some(52.0), None);
        set_threshold_override(
            &conn,
            "Ride",
            ThresholdField::RestingHr,
            Some(55.0),
            Some(day("2026-02-01")),
        )
        .unwrap();
        let resting = |date: &str| {
            thresholds_for(&conn, "Ride", at(date))
                .resting_hr
                .map(|t| (t.value, t.source))
        };
        assert_eq!(
            resting("2026-01-15"),
            Some((52.0, ThresholdSource::Wellness))
        );
        assert_eq!(
            resting("2026-01-05"),
            Some((55.0, ThresholdSource::Athlete))
        );
    }

    #[test]
    fn a_figure_set_from_a_day_holds_from_that_day_and_leaves_earlier_days_alone() {
        let conn = settings_db();
        set_threshold_override(&conn, "Ride", ThresholdField::Ftp, Some(220.0), None).unwrap();
        set_threshold_override(
            &conn,
            "GravelRide",
            ThresholdField::Ftp,
            Some(250.0),
            Some(day("2026-01-01")),
        )
        .unwrap();
        set_threshold_override(
            &conn,
            "Ride",
            ThresholdField::Ftp,
            Some(265.0),
            Some(day("2026-06-01")),
        )
        .unwrap();

        let ftp = |when: &str| thresholds_for(&conn, "Ride", at(when)).ftp;
        assert_eq!(ftp("2025-12-31").map(|t| t.value), Some(220.0));
        assert_eq!(
            ftp("2026-01-01"),
            Some(Sourced {
                value: 250.0,
                source: ThresholdSource::Athlete,
                from: Some(at("2026-01-01"))
            }),
            "the first second of the day is in force"
        );
        assert_eq!(ftp("2026-05-31").map(|t| t.value), Some(250.0));
        assert_eq!(ftp("2026-07-01").map(|t| t.value), Some(265.0));

        set_threshold_override(
            &conn,
            "Ride",
            ThresholdField::Ftp,
            None,
            Some(day("2026-01-01")),
        )
        .unwrap();
        assert_eq!(
            ftp("2026-03-01").map(|t| t.value),
            Some(220.0),
            "clearing a dated figure hands its days back to the one before"
        );
        assert_eq!(ftp("2026-07-01").map(|t| t.value), Some(265.0));
    }

    #[test]
    fn a_day_before_every_figure_set_takes_the_files_and_else_the_earliest_set() {
        let conn = settings_db();
        set_threshold_override(
            &conn,
            "Ride",
            ThresholdField::Ftp,
            Some(250.0),
            Some(day("2026-01-01")),
        )
        .unwrap();
        set_threshold_override(
            &conn,
            "Ride",
            ThresholdField::Ftp,
            Some(270.0),
            Some(day("2026-06-01")),
        )
        .unwrap();
        assert_eq!(
            thresholds_for(&conn, "Ride", at("2025-03-01")).ftp,
            Some(Sourced {
                value: 250.0,
                source: ThresholdSource::Athlete,
                from: Some(at("2026-01-01"))
            }),
            "with nothing else known, a ride before the first figure still scores"
        );

        record_file_thresholds(&conn, "Ride", at("2025-02-01"), &read(230.0, 170.0)).unwrap();
        assert_eq!(
            thresholds_for(&conn, "Ride", at("2025-03-01")).ftp,
            Some(Sourced {
                value: 230.0,
                source: ThresholdSource::File,
                from: None
            })
        );
    }

    #[test]
    fn setting_the_same_day_again_replaces_its_figure() {
        let conn = settings_db();
        for value in [250.0, 255.0] {
            set_threshold_override(
                &conn,
                "Ride",
                ThresholdField::Ftp,
                Some(value),
                Some(day("2026-01-01")),
            )
            .unwrap();
        }
        let rows: i64 = conn
            .query_row("SELECT count(*) FROM athlete_thresholds", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(rows, 1);
        assert_eq!(
            thresholds_for(&conn, "Ride", at("2026-02-01"))
                .ftp
                .map(|t| t.value),
            Some(255.0)
        );
    }

    #[test]
    fn an_override_that_is_not_a_positive_number_is_refused_and_changes_nothing() {
        let conn = settings_db();
        for bad in [0.0, -5.0, f64::NAN, f64::INFINITY] {
            assert!(
                set_threshold_override(&conn, "Ride", ThresholdField::Ftp, Some(bad), None)
                    .is_err()
            );
        }
        assert_eq!(thresholds_for(&conn, "Ride", DAY).ftp, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_open_moves_the_stored_file_list_into_the_table_and_answers_as_before() {
        let conn = settings_db();
        store(
            &conn,
            FILE_KEY,
            &serde_json::json!([
                {"sport": "Ride", "at": 10 * DAY, "ftp": 240.0, "threshold_hr": 170.0, "weight_kg": 79.0},
                {"sport": "Run", "at": 15 * DAY, "threshold_hr": 180.0, "weight_kg": 75.0},
                {"sport": "Ride", "at": 20 * DAY, "ftp": 251.0, "threshold_hr": 177.0}
            ]),
        )
        .unwrap();

        adopt_file_thresholds(&conn).unwrap();

        assert_eq!(
            crate::persistence::settings::setting_from(&conn, FILE_KEY).unwrap(),
            None,
            "the list is gone once its figures are in the table"
        );
        let rows = sourced_rows(&conn, None).unwrap();
        assert_eq!(rows.len(), 7);
        assert!(rows.iter().all(|r| r.source == FfiSourceKind::Files));
        let file = |value: f64| {
            Some(Sourced {
                value,
                source: ThresholdSource::File,
                from: None,
            })
        };
        let ride = thresholds_for(&conn, "GravelRide", 30 * DAY);
        assert_eq!(ride.ftp, file(251.0));
        assert_eq!(ride.threshold_hr, file(177.0));
        assert_eq!(ride.weight_kg, file(79.0), "the Ride's own weight first");
        assert_eq!(thresholds_for(&conn, "Ride", 12 * DAY).ftp, file(240.0));
        assert_eq!(thresholds_for(&conn, "Ride", DAY).ftp, file(240.0));
        let run = thresholds_for(&conn, "Run", 30 * DAY);
        assert_eq!(run.threshold_hr, file(180.0));
        assert_eq!(run.weight_kg, file(75.0));
        assert_eq!(run.ftp, None);
        let swim = thresholds_for(&conn, "Swim", 30 * DAY);
        assert_eq!(
            swim.weight_kg,
            file(75.0),
            "the newest weight of any sport for a sport with none"
        );

        adopt_file_thresholds(&conn).unwrap();
        assert_eq!(
            sourced_rows(&conn, None).unwrap(),
            rows,
            "a second open moves nothing"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stored_file_list_that_does_not_parse_moves_nothing_and_goes() {
        let conn = settings_db();
        crate::persistence::settings::set_settings_on(&conn, &[(FILE_KEY.to_string(), "{".into())])
            .unwrap();
        adopt_file_thresholds(&conn).unwrap();
        assert_eq!(
            crate::persistence::settings::setting_from(&conn, FILE_KEY).unwrap(),
            None
        );
        assert!(sourced_rows(&conn, None).unwrap().is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_garmin_figure_answers_a_ride_the_athlete_set_nothing_for_and_loses_to_the_athletes() {
        let conn = settings_db();
        assert!(
            record_source_threshold(
                &conn,
                FfiSourceKind::Garmin,
                "Ride",
                ThresholdField::Ftp,
                260.0,
                at("2026-03-01"),
            )
            .unwrap()
        );
        let garmin = Some(Sourced {
            value: 260.0,
            source: ThresholdSource::Connector(FfiSourceKind::Garmin),
            from: None,
        });
        assert_eq!(
            thresholds_for(&conn, "GravelRide", at("2026-03-01") + 3_600).ftp,
            garmin
        );
        assert_eq!(
            crate::FfiThresholdSource::from(ThresholdSource::Connector(FfiSourceKind::Garmin)),
            crate::FfiThresholdSource::Garmin
        );

        set_threshold_override(
            &conn,
            "Ride",
            ThresholdField::Ftp,
            Some(280.0),
            Some(day("2026-02-01")),
        )
        .unwrap();
        let athlete = thresholds_for(&conn, "Ride", at("2026-03-01") + 3_600).ftp;
        assert_eq!(
            athlete.map(|t| (t.value, t.source)),
            Some((280.0, ThresholdSource::Athlete))
        );
        assert_eq!(
            thresholds_for(&conn, "Ride", at("2026-01-15")).ftp,
            garmin,
            "a day before the athlete's figure takes the source's"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_sources_answer_in_the_librarys_connector_order() {
        let conn = settings_db();
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(240.0, 170.0)).unwrap();
        record_source_threshold(
            &conn,
            FfiSourceKind::Garmin,
            "Ride",
            ThresholdField::Ftp,
            260.0,
            12 * DAY,
        )
        .unwrap();
        let ftp = |conn: &rusqlite::Connection| {
            thresholds_for(conn, "Ride", 20 * DAY)
                .ftp
                .map(|t| (t.value, t.source))
        };
        assert_eq!(
            ftp(&conn),
            Some((260.0, ThresholdSource::Connector(FfiSourceKind::Garmin))),
            "with no order Garmin answers before the files"
        );

        store(
            &conn,
            crate::persistence::wellness_order::ORDER_KEY,
            &serde_json::json!(["files", "garmin", "intervals"]),
        )
        .unwrap();
        assert_eq!(ftp(&conn), Some((240.0, ThresholdSource::File)));

        conn.execute(
            "INSERT INTO sport_settings (id, data) VALUES ('current', ?1)",
            [r#"[{"types":["Ride"],"ftp":300}]"#],
        )
        .unwrap();
        assert_eq!(ftp(&conn), Some((240.0, ThresholdSource::File)));
        store(
            &conn,
            crate::persistence::wellness_order::ORDER_KEY,
            &serde_json::json!(["intervals", "files"]),
        )
        .unwrap();
        assert_eq!(ftp(&conn), Some((300.0, ThresholdSource::SportSettings)));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removing_a_source_takes_its_figures_and_leaves_the_athletes() {
        let conn = settings_db();
        for kind in [FfiSourceKind::Garmin, FfiSourceKind::Files] {
            record_source_threshold(&conn, kind, "Ride", ThresholdField::MaxHr, 190.0, DAY)
                .unwrap();
        }
        set_threshold_override(&conn, "Ride", ThresholdField::Ftp, Some(250.0), None).unwrap();

        assert_eq!(forget_source(&conn, FfiSourceKind::Garmin).unwrap(), 1);

        let ride = thresholds_for(&conn, "Ride", 2 * DAY);
        assert_eq!(ride.max_hr.map(|t| t.source), Some(ThresholdSource::File));
        assert_eq!(ride.ftp.map(|t| t.source), Some(ThresholdSource::Athlete));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn intervals_and_a_figure_that_is_not_positive_write_no_row() {
        let conn = settings_db();
        for (kind, value) in [
            (FfiSourceKind::Intervals, 250.0),
            (FfiSourceKind::Garmin, 0.0),
            (FfiSourceKind::Garmin, f64::NAN),
        ] {
            assert!(
                !record_source_threshold(&conn, kind, "Ride", ThresholdField::Ftp, value, DAY)
                    .unwrap()
            );
        }
        assert!(sourced_rows(&conn, None).unwrap().is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_backup_row_lands_under_its_source_and_an_unknown_source_is_dropped_as_placed() {
        let conn = settings_db();
        assert!(place_threshold_row(&conn, "garmin", "Ride", "ftp", 260.0, Some(DAY), 0).unwrap());
        assert!(place_threshold_row(&conn, "athlete", "Ride", "ftp", 280.0, None, 0).unwrap());
        assert!(place_threshold_row(&conn, "elsewhere", "Ride", "ftp", 1.0, Some(DAY), 0).unwrap());
        assert!(place_threshold_row(&conn, "intervals", "Ride", "ftp", 1.0, Some(DAY), 0).unwrap());
        assert!(!place_threshold_row(&conn, "garmin", "Ride", "speed", 1.0, Some(DAY), 0).unwrap());

        let rows = sourced_rows(&conn, None).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].source, FfiSourceKind::Garmin);
        assert_eq!(
            thresholds_for(&conn, "Ride", 2 * DAY).ftp.map(|t| t.value),
            Some(280.0)
        );
    }

    #[test]
    fn a_file_figure_survives_a_record_backup_restored_into_an_empty_library() {
        let source = crate::persistence::PersistentEngine::in_memory().unwrap();
        record_file_thresholds(&source.db, "Ride", 10 * DAY, &read(240.0, 170.0)).unwrap();
        let payload =
            crate::persistence::record_backup::collect_record_payload(&source.db).unwrap();
        let json = serde_json::to_string(&payload).unwrap();

        let mut target = crate::persistence::PersistentEngine::in_memory().unwrap();
        target.restore_record_json(&json).unwrap();

        let restored = thresholds_for(&target.db, "Ride", 20 * DAY);
        assert_eq!(
            restored.ftp,
            Some(Sourced {
                value: 240.0,
                source: ThresholdSource::File,
                from: None
            })
        );
        assert_eq!(restored.weight_kg.map(|t| t.value), Some(79.0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_sport_settings_body_answers_before_the_files() {
        let conn = settings_db();
        conn.execute(
            "INSERT INTO sport_settings (id, data) VALUES ('current', ?)",
            [r#"[{"types":["Ride"],"ftp":300}]"#],
        )
        .unwrap();
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(240.0, 170.0)).unwrap();

        let found = thresholds_for(&conn, "Ride", 20 * DAY);
        assert_eq!(
            found.ftp,
            Some(Sourced {
                value: 300.0,
                source: ThresholdSource::SportSettings,
                from: None
            })
        );
        assert_eq!(
            found.threshold_hr.map(|t| t.source),
            Some(ThresholdSource::File)
        );
    }

    fn figure(
        screen: &crate::FfiThresholdsScreenData,
        sport: &str,
        field: crate::FfiThresholdField,
    ) -> (Option<f64>, Option<crate::FfiThresholdSource>) {
        let found = screen
            .sports
            .iter()
            .find(|s| s.sport == sport)
            .and_then(|s| s.figures.iter().find(|f| f.field == field))
            .unwrap();
        (found.value, found.source)
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_thresholds_screen_shows_the_files_then_the_athletes_figure_then_the_files_again() {
        use crate::{FfiThresholdField as Field, FfiThresholdSource as Source};
        let conn = settings_db();
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(240.0, 170.0)).unwrap();

        let screen = crate::persistence::screens::thresholds_screen_at(&conn, 20 * DAY);
        assert_eq!(
            figure(&screen, "Ride", Field::Ftp),
            (Some(240.0), Some(Source::File))
        );
        assert_eq!(figure(&screen, "Run", Field::Ftp), (None, None));
        assert_eq!(
            screen.hr_zone_default_percents,
            vec![60.0, 70.0, 80.0, 90.0, 100.0]
        );

        set_threshold_override(&conn, "Ride", ThresholdField::Ftp, Some(265.0), None).unwrap();
        let screen = crate::persistence::screens::thresholds_screen_at(&conn, 20 * DAY);
        assert_eq!(
            figure(&screen, "Ride", Field::Ftp),
            (Some(265.0), Some(Source::Athlete))
        );

        set_threshold_override(&conn, "Ride", ThresholdField::Ftp, None, None).unwrap();
        let screen = crate::persistence::screens::thresholds_screen_at(&conn, 20 * DAY);
        assert_eq!(
            figure(&screen, "Ride", Field::Ftp),
            (Some(240.0), Some(Source::File))
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_thresholds_screen_lists_a_runs_pace_before_its_power_and_heart_rates() {
        use crate::FfiThresholdField as Field;
        let conn = settings_db();
        let screen = crate::persistence::screens::thresholds_screen_at(&conn, 20 * DAY);
        let order = |sport: &str| -> Vec<Field> {
            screen
                .sports
                .iter()
                .find(|s| s.sport == sport)
                .unwrap()
                .figures
                .iter()
                .map(|f| f.field)
                .collect()
        };
        assert_eq!(
            order("Run"),
            vec![
                Field::ThresholdPace,
                Field::Ftp,
                Field::ThresholdHr,
                Field::MaxHr
            ]
        );
        assert_eq!(
            order("Ride"),
            vec![Field::Ftp, Field::ThresholdHr, Field::MaxHr]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_thresholds_screen_carries_each_sports_zone_bounds_with_their_source() {
        use crate::FfiZoneSource as Source;
        let conn = settings_db();
        conn.execute(
            "INSERT INTO sport_settings (id, data) VALUES ('current', ?)",
            [r#"[{"types":["Ride"],"hr_zones":[120,140,155,170,185],"power_zones":[55,75,90,105,120,150,999]},
                 {"types":["Run"],"hr_zones":[0,"x"]}]"#],
        )
        .unwrap();
        let screen = crate::persistence::screens::thresholds_screen_at(&conn, 20 * DAY);
        let of = |sport: &str| screen.sports.iter().find(|s| s.sport == sport).unwrap();

        let ride = of("Ride");
        assert_eq!(ride.hr_zones.source, Source::SportSettings);
        assert_eq!(ride.hr_zones.upper, vec![120.0, 140.0, 155.0, 170.0, 185.0]);
        assert_eq!(
            ride.power_zones,
            vec![55.0, 75.0, 90.0, 105.0, 120.0, 150.0, 999.0]
        );
        assert_eq!(ride.power_zone_source, Source::SportSettings);

        let run = of("Run");
        assert_eq!(run.hr_zones.source, Source::Default);
        assert_eq!(run.hr_zones.upper, vec![60.0, 70.0, 80.0, 90.0, 100.0]);
        assert_eq!(run.power_zone_source, Source::Default);
        assert_eq!(
            run.power_zones,
            crate::persistence::fitness::zone_settings::DEFAULT_POWER_ZONE_PERCENTS.to_vec(),
            "a sport with no listed power zones shows the bands its rides are scored by"
        );
    }

    /// Scenario: a files library sets its own power zones as percents of FTP
    /// and its own heart rate zones in bpm, over sport settings that list both.
    ///
    /// Expected behaviour: the screen names the athlete's bounds with the
    /// athlete as their source, and each edge in watts and bpm from them.
    #[test]
    fn the_thresholds_screen_names_the_athletes_zone_bounds_as_theirs() {
        use crate::FfiZoneSource as Source;
        use crate::persistence::fitness::zone_settings::{ZoneKind, set_zones};
        let conn = settings_db();
        conn.execute_batch(include_str!(
            "../../migrations/m20261209_104500_zone_settings.sql"
        ))
        .unwrap();
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(200.0, 170.0)).unwrap();
        conn.execute(
            "INSERT INTO sport_settings (id, data) VALUES ('current', ?)",
            [r#"[{"types":["Ride"],"hr_zones":[120,140,155,170,185],"power_zones":[55,75,999]}]"#],
        )
        .unwrap();
        set_zones(
            &conn,
            "Ride",
            ZoneKind::Power,
            Some(&[50.0, 70.0, 85.0, 100.0, 115.0, 140.0]),
        )
        .unwrap();
        set_zones(
            &conn,
            "Ride",
            ZoneKind::HeartRate,
            Some(&[110.0, 130.0, 150.0, 165.0, 180.0]),
        )
        .unwrap();

        let screen = crate::persistence::screens::thresholds_screen_at(&conn, 20 * DAY);
        let ride = screen.sports.iter().find(|s| s.sport == "Ride").unwrap();
        assert_eq!(ride.power_zone_source, Source::Athlete);
        assert_eq!(
            ride.power_zones,
            vec![50.0, 70.0, 85.0, 100.0, 115.0, 140.0, 999.0]
        );
        assert_eq!(
            ride.power_zone_watts,
            vec![
                Some(100.0),
                Some(140.0),
                Some(170.0),
                Some(200.0),
                Some(230.0),
                Some(280.0),
                None
            ]
        );
        assert_eq!(ride.hr_zones.source, Source::Athlete);
        assert_eq!(ride.hr_zones.upper, vec![110.0, 130.0, 150.0, 165.0, 180.0]);
        assert_eq!(ride.hr_zone_bpm, ride.hr_zones.upper);
    }

    /// Scenario: Run's pace zones are set by hand over sport settings that list
    /// their own, and Ride has none to show.
    ///
    /// Expected behaviour: the screen names the athlete's pace edges with the
    /// athlete as their source, the sport settings' before any are set, and the
    /// defaults when neither exists; a sport that is not judged by pace carries none.
    #[test]
    fn the_thresholds_screen_carries_the_pace_zones_of_a_pace_sport() {
        use crate::FfiZoneSource as Source;
        use crate::persistence::fitness::zone_settings::{ZoneKind, set_zones};
        let conn = settings_db();
        conn.execute_batch(include_str!(
            "../../migrations/m20261209_104500_zone_settings.sql"
        ))
        .unwrap();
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

        set_zones(
            &conn,
            "Run",
            ZoneKind::Pace,
            Some(&[80.0, 90.0, 100.0, 110.0, 999.0]),
        )
        .unwrap();
        let mine = of(&conn, "Run").pace_zones.unwrap();
        assert_eq!(mine.source, Source::Athlete);
        assert_eq!(mine.upper, vec![80.0, 90.0, 100.0, 110.0, 999.0]);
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
        record_file_thresholds(&conn, "Ride", 10 * DAY, &read(200.0, 170.0)).unwrap();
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
}
