//! The athlete's profile, resolved once: which name, sex and birth date the
//! library answers when several sources each give one.
//!
//! The first source in the order thresholds resolve in answers: intervals.icu,
//! then Garmin, then a file, then the phone's stores. intervals.icu's values
//! are read through from its stored body at resolve time and never copied
//! here. Every other value sits in `profile_values` under the source that
//! supplied it, as a [`FfiSourceKind`] word. Rows under `athlete`, which an
//! earlier build let the athlete set, are placed back by a restore and read by
//! nothing.

use chrono::Datelike;
use rusqlite::{Connection, params};

use super::fitness::sport_settings::{ThresholdSource, thresholds_now};
use super::library_sources::{self, FfiSourceKind};
use super::settings::{AthleteProfile, intervals_profile};

/// A profile field a source can supply.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiProfileField {
    /// The name the athlete goes by.
    Name,
    /// `M` or `F`.
    Sex,
    /// The athlete's birth date, `YYYY-MM-DD`.
    BirthDate,
}

impl FfiProfileField {
    const ALL: [Self; 3] = [Self::Name, Self::Sex, Self::BirthDate];

    /// The word the table stores.
    const fn as_str(self) -> &'static str {
        match self {
            Self::Name => "name",
            Self::Sex => "sex",
            Self::BirthDate => "birth_date",
        }
    }

    fn parse(word: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|field| field.as_str() == word)
    }

    fn of(self, profile: &AthleteProfile) -> Option<&str> {
        match self {
            Self::Name => profile.name.as_deref(),
            Self::Sex => profile.sex.as_deref(),
            Self::BirthDate => profile.birth_date.as_deref(),
        }
    }

    fn slot(self, profile: &mut AthleteProfile) -> &mut Option<String> {
        match self {
            Self::Name => &mut profile.name,
            Self::Sex => &mut profile.sex,
            Self::BirthDate => &mut profile.birth_date,
        }
    }
}

/// One profile field as the profile page shows it: the value the first source
/// gives, its source, and the other sources' values.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiProfileFieldEntry {
    pub field: FfiProfileField,
    /// The first source's value in precedence order.
    pub value: Option<String>,
    /// The source `value` came from.
    pub source: Option<FfiSourceKind>,
    /// The other sources' values, in precedence order after the one `value`
    /// came from. A value equal to it is still listed.
    pub others: Vec<FfiProfileOther>,
}

/// One source's value for a profile field.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiProfileOther {
    pub value: String,
    pub source: FfiSourceKind,
}

impl FfiProfileFieldEntry {
    /// Where [`Self::value`] came from, in the words a figure's source takes.
    fn origin(&self) -> Option<crate::FfiThresholdSource> {
        self.source.map(|kind| match kind {
            // intervals.icu's values come from its athlete profile.
            FfiSourceKind::Intervals => crate::FfiThresholdSource::Profile,
            other => ThresholdSource::of_kind(other).into(),
        })
    }
}

/// The source word an earlier build stored the athlete's own values under.
const ATHLETE: &str = "athlete";

/// `raw` read as a calendar day, written back as `YYYY-MM-DD`. A timestamp
/// after the day is cut off, since the date is the part a birth date carries.
pub(crate) fn calendar_day(raw: &str) -> Option<String> {
    let day = raw.get(..10).unwrap_or(raw);
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .ok()
        .map(|day| day.format("%Y-%m-%d").to_string())
}

/// The age in whole years on `today` of someone born on `birth`, a `YYYY-MM-DD`
/// date. A birthday counts from its own day. None when `birth` is not a
/// calendar day or falls after `today`.
pub(crate) fn age_on(birth: &str, today: chrono::NaiveDate) -> Option<u32> {
    let birth = chrono::NaiveDate::parse_from_str(birth, "%Y-%m-%d").ok()?;
    if birth > today {
        return None;
    }
    let mut years = today.year() - birth.year();
    if (today.month(), today.day()) < (birth.month(), birth.day()) {
        years -= 1;
    }
    u32::try_from(years).ok()
}

/// `value` as `field` stores it, or why it is refused: a blank value, a sex
/// other than `M` or `F`, or a birth date that is not a date or is after
/// `today`.
fn checked(
    field: FfiProfileField,
    value: &str,
    today: chrono::NaiveDate,
) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() {
        return Err(format!("an empty {}", field.as_str()));
    }
    match field {
        FfiProfileField::Name => Ok(value.to_string()),
        FfiProfileField::Sex => match value {
            "M" | "F" => Ok(value.to_string()),
            _ => Err(format!("{value} is not M or F")),
        },
        FfiProfileField::BirthDate => {
            let day = chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d")
                .map_err(|_| format!("{value} is not a YYYY-MM-DD date"))?;
            if day > today {
                return Err(format!("{value} is after today"));
            }
            Ok(day.format("%Y-%m-%d").to_string())
        }
    }
}

/// The value stored under `source` for `field`, if any.
fn stored(conn: &Connection, source: &str, field: FfiProfileField) -> Option<String> {
    let found = conn.query_row(
        "SELECT value FROM profile_values WHERE source = ?1 AND field = ?2",
        params![source, field.as_str()],
        |row| row.get(0),
    );
    match found {
        Ok(value) => Some(value),
        Err(rusqlite::Error::QueryReturnedNoRows) => None,
        Err(e) => {
            log::warn!("veloqrs: [profile] read failed: {e}");
            None
        }
    }
}

/// Each profile field with the value its sources give, over the intervals.icu
/// body already read.
fn entries(conn: &Connection, body: Option<&AthleteProfile>) -> Vec<FfiProfileFieldEntry> {
    // A removed intervals.icu keeps its stored body, which answers only after
    // every connected source has not.
    let mut order = super::wellness_order::threshold_order(conn);
    if library_sources::is_removed(conn, FfiSourceKind::Intervals).unwrap_or(false)
        && let Some(at) = order
            .iter()
            .position(|kind| *kind == FfiSourceKind::Intervals)
    {
        let intervals = order.remove(at);
        order.push(intervals);
    }
    FfiProfileField::ALL
        .into_iter()
        .map(|field| {
            let mut given = order
                .iter()
                .copied()
                .filter_map(|kind| {
                    let value = match kind {
                        FfiSourceKind::Intervals => {
                            body.and_then(|b| field.of(b)).map(str::to_string)
                        }
                        _ => stored(conn, kind.as_str(), field),
                    };
                    value.map(|value| (value, kind))
                })
                .collect::<Vec<_>>();
            let sourced = (!given.is_empty()).then(|| given.remove(0));
            FfiProfileFieldEntry {
                field,
                source: sourced.as_ref().map(|(_, kind)| *kind),
                value: sourced.map(|(value, _)| value),
                others: given
                    .into_iter()
                    .map(|(value, source)| FfiProfileOther { value, source })
                    .collect(),
            }
        })
        .collect()
}

/// Each profile field with the value its sources give, for the profile page.
pub fn profile_fields(conn: &Connection) -> Vec<FfiProfileFieldEntry> {
    entries(conn, intervals_profile(conn).as_ref())
}

/// The athlete's profile, resolved, from a connection that holds no engine
/// lock. Name, sex and birth date are the first source's; weight and resting
/// heart rate are what the thresholds resolve; every other field is the stored intervals.icu body's, and `id`
/// is only ever intervals.icu's. The Garmin switches are absent while the
/// intervals.icu source is removed. `None` when there is no body and no field
/// resolves.
pub fn athlete_profile(conn: &Connection) -> Option<AthleteProfile> {
    athlete_profile_on(conn, chrono::Local::now().date_naive())
}

/// [`athlete_profile`], with the day its age is read on given.
pub fn athlete_profile_on(conn: &Connection, today: chrono::NaiveDate) -> Option<AthleteProfile> {
    let body = intervals_profile(conn);
    let entries = entries(conn, body.as_ref());
    let held = thresholds_now(conn, "Ride");
    let weight = held.weight_kg;
    let weight_kg = weight.map(|f| f.value);
    let resting_hr = held.resting_hr.map(|f| f.value);
    if body.is_none()
        && weight_kg.is_none()
        && resting_hr.is_none()
        && entries.iter().all(|entry| entry.value.is_none())
    {
        return None;
    }
    let mut profile = body.unwrap_or_default();
    profile.weight_kg = weight_kg;
    profile.weight_source = weight.map(|f| f.source.into());
    profile.resting_hr = resting_hr;
    for entry in &entries {
        entry.field.slot(&mut profile).clone_from(&entry.value);
        if entry.field == FfiProfileField::Name {
            profile.name_source = entry.origin();
        }
    }
    // The switches describe the intervals.icu account, which the library no
    // longer holds once that source is removed; the stored body keeps them.
    let intervals_removed = library_sources::is_removed(conn, FfiSourceKind::Intervals)
        .unwrap_or_else(|e| {
            log::warn!("veloqrs: [profile] source read failed: {e}");
            false
        });
    if intervals_removed {
        profile.garmin_syncs_activities = None;
        profile.garmin_downloads_wellness = None;
        profile.garmin_uploads_workouts = None;
        profile.workout_upload_services = None;
    }
    let (system, source) = super::settings::resolve_unit_system(conn);
    profile.unit_system = Some(system.to_string());
    profile.unit_system_source = Some(source.to_string());
    profile.age_years = profile
        .birth_date
        .as_deref()
        .and_then(|birth| age_on(birth, today));
    Some(profile)
}

/// [`athlete_profile`] for a reader that draws the units in every library: one
/// with no body and no field still answers the unit system and what decided it.
pub fn athlete_profile_or_units(conn: &Connection) -> AthleteProfile {
    athlete_profile(conn).unwrap_or_else(|| {
        let (system, source) = super::settings::resolve_unit_system(conn);
        AthleteProfile {
            unit_system: Some(system.to_string()),
            unit_system_source: Some(source.to_string()),
            ..AthleteProfile::default()
        }
    })
}

/// Store `value` for `field` under `source`, replacing what that source gave
/// before.
fn upsert(
    conn: &Connection,
    source: &str,
    field: FfiProfileField,
    value: &str,
    seen_at: i64,
) -> rusqlite::Result<usize> {
    conn.execute(
        "INSERT INTO profile_values (source, field, value, seen_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (source, field) DO UPDATE
         SET value = excluded.value, seen_at = excluded.seen_at",
        params![source, field.as_str(), value, seen_at],
    )
}

/// The first of July of the year in which an athlete aged `age_years` on `at`
/// has that age, as `YYYY-MM-DD`. A file states an age and no birth date, so
/// the middle of the year stands in for one, and a birth date answered from
/// the files source is that approximation.
fn approximate_birth_date(age_years: u8, at: i64) -> Option<String> {
    use chrono::Datelike;
    let seen = chrono::DateTime::from_timestamp(at, 0)?.date_naive();
    let before_july = seen.month() < 7;
    let year = seen.year() - i32::from(age_years) - i32::from(before_july);
    chrono::NaiveDate::from_ymd_opt(year, 7, 1).map(|day| day.format("%Y-%m-%d").to_string())
}

/// Keep the sex and age an activity file at `at` carries as `source`'s sex and
/// approximate birth date. The newest file answers: a file older than
/// the one a value came from changes nothing. A value the file lacks writes
/// nothing.
pub(crate) fn record_file_profile(
    conn: &Connection,
    source: FfiSourceKind,
    at: i64,
    found: &crate::fit::FitThresholds,
) -> rusqlite::Result<()> {
    let sex = found.sex.map(String::from);
    let birth = found
        .age_years
        .and_then(|age| approximate_birth_date(age, at));
    for (field, value) in [
        (FfiProfileField::Sex, sex),
        (FfiProfileField::BirthDate, birth),
    ] {
        let Some(value) = value else { continue };
        conn.execute(
            "INSERT INTO profile_values (source, field, value, seen_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (source, field) DO UPDATE
             SET value = excluded.value, seen_at = excluded.seen_at
             WHERE excluded.seen_at >= profile_values.seen_at",
            params![source.as_str(), field.as_str(), value, at],
        )?;
    }
    Ok(())
}

/// Keep `value` for `field` as the one `source` supplied, read by the
/// profile beside intervals.icu's. A value outside the
/// field's rules writes nothing and reads `false`, as a placed backup row
/// does. intervals.icu's values are its stored body and never a row here.
pub(crate) fn record_source_value(
    conn: &Connection,
    source: FfiSourceKind,
    field: FfiProfileField,
    value: &str,
    today: chrono::NaiveDate,
    now: i64,
) -> rusqlite::Result<bool> {
    let Ok(value) = checked(field, value, today) else {
        return Ok(false);
    };
    upsert(conn, source.as_str(), field, &value, now)?;
    Ok(true)
}

/// Whether `source` supplied a value `forget_source` would remove.
pub(crate) fn holds_source(conn: &Connection, source: FfiSourceKind) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM profile_values WHERE source = ?1)",
        params![source.as_str()],
        |row| row.get(0),
    )
}

/// Remove every value `source` supplied, so the profile answers from what is
/// left. The rows an earlier build let the athlete set are not a source's and
/// stay.
pub(crate) fn forget_source(conn: &Connection, source: FfiSourceKind) -> rusqlite::Result<usize> {
    conn.execute(
        "DELETE FROM profile_values WHERE source = ?1",
        params![source.as_str()],
    )
}

/// Place a row a record backup carried. A source or field this build does not
/// know is dropped as placed, and so is an intervals.icu row, since that
/// source's values are its body. A value outside its field's rules is left
/// unplaced. A row the library saw later than the backup's stays.
pub(crate) fn place(
    conn: &Connection,
    source: &str,
    field: &str,
    value: &str,
    seen_at: i64,
    today: chrono::NaiveDate,
) -> rusqlite::Result<bool> {
    let known = source == ATHLETE
        || FfiSourceKind::parse(source).is_some_and(|kind| kind != FfiSourceKind::Intervals);
    let Some(field) = FfiProfileField::parse(field).filter(|_| known) else {
        return Ok(true);
    };
    let Ok(value) = checked(field, value, today) else {
        return Ok(false);
    };
    conn.execute(
        "INSERT INTO profile_values (source, field, value, seen_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (source, field) DO UPDATE
         SET value = excluded.value, seen_at = excluded.seen_at
         WHERE excluded.seen_at >= profile_values.seen_at",
        params![source, field.as_str(), value, seen_at],
    )?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Scenario: the stored intervals.icu body names the athlete `Bea` and a
    /// Garmin value says `Bee`; no source gives a sex.
    ///
    /// Expected behaviour: the name reads `Bea` from intervals.icu with Garmin's
    /// `Bee` in `others`; a field no source gives lists none.
    #[test]
    fn a_field_lists_the_values_other_sources_give() {
        let dir = tempfile::TempDir::new().unwrap();
        let engine = crate::persistence::PersistentEngine::new(
            dir.path().join("profile.db").to_str().unwrap(),
        )
        .unwrap();
        engine
            .set_athlete_profile(r#"{"id":"i1","name":"Bea"}"#)
            .unwrap();
        let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        record_source_value(
            &engine.db,
            FfiSourceKind::Garmin,
            FfiProfileField::Name,
            "Bee",
            today,
            1,
        )
        .unwrap();

        let entries = profile_fields(&engine.db);
        let entry = |field| entries.iter().find(|e| e.field == field).unwrap();
        let name = entry(FfiProfileField::Name);
        assert_eq!(name.value.as_deref(), Some("Bea"));
        assert_eq!(name.source, Some(FfiSourceKind::Intervals));
        assert_eq!(
            name.others,
            vec![FfiProfileOther {
                value: "Bee".into(),
                source: FfiSourceKind::Garmin,
            }]
        );
        assert!(entry(FfiProfileField::Sex).others.is_empty());
    }

    /// Scenario: an earlier build kept the name `Ada` the athlete typed, and
    /// the stored intervals.icu body names them `Bea`.
    ///
    /// Expected behaviour: the profile answers `Bea` from the body, and the
    /// athlete's row stays in the table, read by nothing.
    #[test]
    fn an_athletes_stored_value_does_not_answer_over_the_source() {
        let dir = tempfile::TempDir::new().unwrap();
        let engine = crate::persistence::PersistentEngine::new(
            dir.path().join("profile.db").to_str().unwrap(),
        )
        .unwrap();
        engine
            .set_athlete_profile(r#"{"id":"i1","name":"Bea"}"#)
            .unwrap();
        let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        assert!(place(&engine.db, ATHLETE, "name", "Ada", 1, today).unwrap());

        let profile = athlete_profile_on(&engine.db, today).unwrap();
        assert_eq!(profile.name.as_deref(), Some("Bea"));
        assert_eq!(
            profile.name_source,
            Some(crate::FfiThresholdSource::Profile)
        );
        let kept: i64 = engine
            .db
            .query_row(
                "SELECT count(*) FROM profile_values WHERE source = 'athlete'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(kept, 1);
    }
}
