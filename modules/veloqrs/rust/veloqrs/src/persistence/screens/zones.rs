//! Screen reads for the zones family.

use crate::persistence::fitness::ride_metrics::zone_of;
use crate::persistence::fitness::ride_metrics::{held_seconds, hold_by_own_spacing, hold_limit};
use crate::persistence::fitness::sport_settings::POWER_ZONE_OPEN_TOP_PERCENT;
use crate::persistence::fitness::sport_settings::Sourced;
use crate::persistence::fitness::sport_settings::SportSettings;
use crate::persistence::fitness::sport_settings::SportSettingsEntry;
use crate::persistence::fitness::sport_settings::ThresholdSource;
use crate::persistence::fitness::sport_settings::thresholds_for;
use crate::persistence::fitness::zone_settings::ZoneKind;
use crate::persistence::fitness::zone_settings::default_bounds;
use crate::persistence::fitness::zone_settings::usable_bounds as usable_zone_bounds;

/// The max HR an activity is read against when no source carries one.
pub(super) const DEFAULT_MAX_HR: f64 = 190.0;

/// Whether a heart-rate change, rounded to a whole bpm, reaches the floor. A
/// smaller change reads as noise rather than adaptation.
pub(super) fn hr_change_clears_floor(hr_change_bpm: f64, min_bpm: u32) -> bool {
    (hr_change_bpm + 0.5).floor().abs() >= f64::from(min_bpm)
}

pub(super) fn positive(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v > 0.0)
}

/// The fitness and fatigue days intervals.icu uses when the athlete sets none.
pub(super) const DEFAULT_FITNESS_DAYS: (u32, u32) = (42, 7);

/// The fitness and fatigue days in effect on `date`: those of the latest
/// `FITNESS_DAYS` event dated on or before it. Each falls back to its default
/// when that event leaves it out or at zero, and both do when no such event
/// exists or the body will not parse.
pub(crate) fn fitness_days_on(events_json: &str, date: chrono::NaiveDate) -> (u32, u32) {
    let events: Vec<serde_json::Value> = serde_json::from_str(events_json).unwrap_or_default();
    let in_effect = events
        .iter()
        .filter(|event| event.get("category").and_then(|c| c.as_str()) == Some("FITNESS_DAYS"))
        .filter_map(|event| {
            let start = event.get("start_date_local")?.as_str()?.get(..10)?;
            let start = chrono::NaiveDate::parse_from_str(start, "%Y-%m-%d").ok()?;
            (start <= date).then_some((start, event))
        })
        .max_by_key(|(start, _)| *start)
        .map(|(_, event)| event);
    let days = |key: &str, default: u32| {
        in_effect
            .and_then(|event| event.get(key)?.as_u64())
            .and_then(|days| u32::try_from(days).ok())
            .filter(|days| *days > 0)
            .unwrap_or(default)
    };
    (
        days("ctl_days", DEFAULT_FITNESS_DAYS.0),
        days("atl_days", DEFAULT_FITNESS_DAYS.1),
    )
}

/// The fitness and fatigue days each date is folded at: the athlete's own
/// while intervals.icu is not connected, else the stored
/// fitness model events, else the defaults. Read once, so a fold over many
/// days asks the database nothing per day.
pub(crate) struct FitnessDaysModel {
    events: String,
    /// The athlete's figures as (first second held from, fitness days, days),
    /// oldest first; empty when intervals.icu is a source.
    athlete: Vec<(i64, bool, u32)>,
}

impl FitnessDaysModel {
    /// The model of the fitness model events alone, with no athlete figure.
    #[cfg(test)]
    pub(crate) fn from_events(events: &str) -> Self {
        Self {
            events: events.to_string(),
            athlete: Vec::new(),
        }
    }

    pub(crate) fn read(conn: &rusqlite::Connection) -> Self {
        let events = crate::persistence::settings::setting_from(
            conn,
            crate::persistence::settings_keys::FITNESS_MODEL_EVENTS,
        )
        .ok()
        .flatten()
        .unwrap_or_default();
        let athlete_applies = !crate::persistence::library_sources::is_enabled(
            conn,
            crate::persistence::library_sources::FfiSourceKind::Intervals,
        )
        .unwrap_or(true);
        Self {
            events,
            athlete: if athlete_applies {
                athlete_days(conn)
            } else {
                Vec::new()
            },
        }
    }

    /// The days in effect on `date`.
    pub(crate) fn on(&self, date: chrono::NaiveDate) -> (u32, u32) {
        let (events_fitness, events_fatigue) = fitness_days_on(&self.events, date);
        let at = date.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
        let held = |fitness: bool| {
            self.athlete
                .iter()
                .rev()
                .find(|(from, is_fitness, _)| *is_fitness == fitness && *from <= at)
                .map(|(_, _, days)| *days)
        };
        (
            held(true).unwrap_or(events_fitness),
            held(false).unwrap_or(events_fatigue),
        )
    }
}

/// Every days figure the athlete set, a figure from the start of history
/// sorted first.
fn athlete_days(conn: &rusqlite::Connection) -> Vec<(i64, bool, u32)> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT ifnull(effective_from, -9223372036854775808), field, value
           FROM athlete_thresholds
          WHERE source = 'athlete' AND sport_key = '__athlete'
            AND field IN ('fitness_days', 'fatigue_days')
            AND value >= 1
          ORDER BY 1",
    ) else {
        return Vec::new();
    };
    stmt.query_map([], |row| {
        let field: String = row.get(1)?;
        let value: f64 = row.get(2)?;
        Ok((row.get(0)?, field == "fitness_days", value as u32))
    })
    .map(|rows| rows.filter_map(Result::ok).collect())
    .unwrap_or_default()
}

/// [`FitnessDaysModel::on`] for one date, read from the database.
pub(crate) fn stored_fitness_days_on(
    conn: &rusqlite::Connection,
    date: chrono::NaiveDate,
) -> (u32, u32) {
    FitnessDaysModel::read(conn).on(date)
}

/// One activity's contribution to the fitness and fatigue load averages over
/// `days`, the fitness and fatigue time constants in effect on its date.
/// The rest-day baseline cancels prior-day decay from each difference.
pub(super) fn activity_load_impact(
    load: Option<f64>,
    sport_type: &str,
    (fitness_days, fatigue_days): (u32, u32),
) -> Option<crate::FfiActivityFitnessImpact> {
    let load = load.filter(|value| value.is_finite() && *value >= 0.0)?;
    let fitness_load = if sport_type == "WeightTraining" {
        0.0
    } else {
        load
    };
    let fitness =
        fitness_load * crate::persistence::fitness::fitness_series::smoothing_weight(fitness_days);
    let fatigue =
        load * crate::persistence::fitness::fitness_series::smoothing_weight(fatigue_days);
    Some(crate::FfiActivityFitnessImpact {
        fitness,
        fatigue,
        form: fitness - fatigue,
        fitness_days,
        fatigue_days,
    })
}

/// The upper edge of each percentage band of max HR, used when a sport lists no
/// zones of its own.
pub(crate) const DEFAULT_HR_ZONE_UPPER_FRACTIONS: [f64; 5] = [0.6, 0.7, 0.8, 0.9, 1.0];

/// The heart rate zone, numbered from 1, that `bpm` falls in for `sport_type`.
///
/// The bounds are the `hr_zones` of the matching sport settings entry, or the
/// entry marked `other` for an unlisted sport. Each is the upper edge of its
/// zone, so zone 1 starts at 0 and a bound belongs to the zone it closes.
/// A sport with no zones in bpm gets
/// [`DEFAULT_HR_ZONE_UPPER_FRACTIONS`] of its `max_hr`, and has no zone at all
/// when it carries no max HR either, since no figure is assumed for the
/// athlete. A reading above the top bound is the top zone, and a reading
/// that is not a positive number has none.
#[cfg(test)]
pub(super) fn hr_zone_number(
    sport_settings: Option<&str>,
    sport_type: &str,
    bpm: f64,
) -> Option<u32> {
    hr_zone_in(
        &SportSettings::parse(sport_settings),
        &[],
        None,
        sport_type,
        bpm,
    )
}

/// [`hr_zone_number`] over sport settings already parsed.
///
/// `athlete` is the bpm edges the athlete set by hand for the sport, empty when
/// none; they are read before the sport settings entry. `resolved_max_hr` is
/// the max HR the thresholds hold for the sport on the day, read before the
/// entry's own.
pub(crate) fn hr_zone_in(
    settings: &SportSettings,
    athlete: &[f64],
    resolved_max_hr: Option<f64>,
    sport_type: &str,
    bpm: f64,
) -> Option<u32> {
    let entry = settings.entry_for(sport_type);
    let has_zones =
        usable_zone_bounds(athlete) || entry.is_some_and(|e| usable_zone_bounds(&e.hr_zones));
    let max_hr = match positive(resolved_max_hr).or_else(|| positive(entry.and_then(|e| e.max_hr)))
    {
        Some(max_hr) => max_hr,
        None if has_zones => DEFAULT_MAX_HR,
        None => return None,
    };
    hr_zone_index(&hr_zone_bounds(&[], athlete, entry, max_hr), bpm)
}

/// The upper bpm edge of each heart rate zone, from the first source that has
/// any: the activity's own zones, the athlete's hand-set zones, the sport
/// settings entry's `hr_zones`, then
/// [`DEFAULT_HR_ZONE_UPPER_FRACTIONS`] of `max_hr`. A source holding a
/// non-positive or non-numeric bound is skipped whole. Live recording and the
/// saved activity chart both read their bands here.
pub(super) fn hr_zone_bounds(
    own_zones: &[f64],
    athlete_zones: &[f64],
    sport_entry: Option<&SportSettingsEntry>,
    max_hr: f64,
) -> Vec<f64> {
    if usable_zone_bounds(own_zones) {
        return own_zones.to_vec();
    }
    if usable_zone_bounds(athlete_zones) {
        return athlete_zones.to_vec();
    }
    let sport_zones = sport_entry.map_or(&[][..], |e| e.hr_zones.as_slice());
    if usable_zone_bounds(sport_zones) {
        return sport_zones.to_vec();
    }
    // Whole percents times the max, divided last, so an edge on a whole bpm
    // is exact: 0.6 * 190 is not 114.
    default_bounds(ZoneKind::HeartRate)
        .iter()
        .map(|percent| percent * max_hr / 100.0)
        .collect()
}

/// The zone, numbered from 1, that `bpm` falls in: a bound belongs to the zone
/// below it, as in the ride scorer, a reading above every bound is the top
/// zone, and a reading that is not a positive number has none.
pub(super) fn hr_zone_index(bounds: &[f64], bpm: f64) -> Option<u32> {
    if !bpm.is_finite() || bpm <= 0.0 || bounds.is_empty() {
        return None;
    }
    // Bounds in bpm are percents of 100 bpm.
    Some(zone_of(bpm, bounds, 100.0, bounds.len()) as u32 + 1)
}

/// The max HR the athlete's thresholds hold for `sport_type` on `at` (epoch
/// seconds): a hand-set figure, then the sport settings entry, then the files.
pub(crate) fn threshold_max_hr(
    conn: &rusqlite::Connection,
    sport_type: &str,
    at: i64,
) -> Option<f64> {
    crate::persistence::fitness::sport_settings::thresholds_for(conn, sport_type, at)
        .max_hr
        .map(|sourced| sourced.value)
}

/// [`hr_zone_number`] over the rows one connection holds, for the day `at`
/// (epoch seconds).
pub(crate) fn hr_zone_at(
    conn: &rusqlite::Connection,
    sport_type: &str,
    bpm: f64,
    at: i64,
) -> Option<u32> {
    let settings = SportSettings::read(conn);
    let athlete = crate::persistence::fitness::zone_settings::athlete_hr_bounds(conn, sport_type);
    let max_hr = threshold_max_hr(conn, sport_type, at);
    hr_zone_in(&settings, &athlete, max_hr, sport_type, bpm)
}

/// [`hr_zone_at`] for now, the live recording's classifier.
pub(crate) fn hr_zone_for_sport(
    conn: &rusqlite::Connection,
    sport_type: &str,
    bpm: f64,
) -> Option<u32> {
    hr_zone_at(conn, sport_type, bpm, chrono::Utc::now().timestamp())
}

/// The `type` a stored activity body names, `None` when it names none.
fn body_sport(body: Option<&str>) -> Option<String> {
    let body: serde_json::Value = serde_json::from_str(body?).ok()?;
    body.get("type")?.as_str().map(str::to_owned)
}

/// The max HR [`thresholds_for`] answers for one stored activity: its sport on
/// the day the activity was recorded.
fn activity_threshold_max_hr(
    conn: &rusqlite::Connection,
    activity_id: &str,
    sport: &str,
) -> Option<Sourced> {
    let at: i64 = conn
        .query_row(
            "SELECT date FROM activity_bodies WHERE activity_id = ?",
            rusqlite::params![activity_id],
            |row| row.get(0),
        )
        .ok()?;
    thresholds_for(conn, sport, at).max_hr
}

/// The max HR for one activity and where it came from, from the places it can
/// come from, in order: the top bound of the activity's own `icu_hr_zones`, the
/// athlete's hand-set figure or the file's from `threshold`, the `max_hr` of the
/// sport settings entry whose `types` holds the activity's `type`, Veloq's
/// estimate from the sport's highest stored peak, then [`DEFAULT_MAX_HR`]. `threshold` is what [`thresholds_for`] answers for the
/// activity's sport and day. When that answer is the sport settings entry, the
/// entry read below gives the same figure. Each source is raw JSON as stored,
/// and one that does not parse, or carries 0, is skipped.
pub(super) fn resolve_max_hr(
    body: Option<&str>,
    sport_settings: Option<&str>,
    threshold: Option<Sourced>,
) -> (f64, crate::FfiMaxHrSource) {
    let body: Option<serde_json::Value> = body.and_then(|b| serde_json::from_str(b).ok());
    max_hr_for(
        body.as_ref(),
        &SportSettings::parse(sport_settings),
        threshold,
    )
}

/// [`resolve_max_hr`] over a body and settings already parsed.
pub(super) fn max_hr_for(
    body: Option<&serde_json::Value>,
    sport_settings: &SportSettings,
    threshold: Option<Sourced>,
) -> (f64, crate::FfiMaxHrSource) {
    let own_zones = body
        .and_then(|b| b.get("icu_hr_zones"))
        .and_then(|z| z.as_array())
        .and_then(|z| z.last())
        .and_then(|top| top.as_f64());
    if let Some(top) = positive(own_zones) {
        return (top, crate::FfiMaxHrSource::ActivityZones);
    }

    let estimate = threshold
        .filter(|figure| figure.source == ThresholdSource::Estimate)
        .and_then(|figure| positive(Some(figure.value)));
    let athlete_or_file = threshold.and_then(|figure| {
        let source = match figure.source {
            ThresholdSource::Athlete => crate::FfiMaxHrSource::AthleteSet,
            ThresholdSource::File => crate::FfiMaxHrSource::File,
            ThresholdSource::Connector(_) => crate::FfiMaxHrSource::Connector,
            // The sport settings entry is read below. The athlete profile holds no max HR.
            ThresholdSource::SportSettings
            | ThresholdSource::Profile
            | ThresholdSource::Wellness
            | ThresholdSource::Estimate => {
                return None;
            }
        };
        Some((positive(Some(figure.value))?, source))
    });
    if let Some((value, source)) = athlete_or_file {
        return (value, source);
    }

    let sport = body
        .and_then(|b| b.get("type"))
        .and_then(|t| t.as_str())
        .and_then(|sport_type| sport_settings.entry_for(sport_type)?.max_hr);
    if let Some(sport) = positive(sport) {
        return (sport, crate::FfiMaxHrSource::SportSettings);
    }

    if let Some(estimate) = estimate {
        return (estimate, crate::FfiMaxHrSource::Estimate);
    }

    (DEFAULT_MAX_HR, crate::FfiMaxHrSource::Default)
}

/// [`resolve_max_hr`] over the rows one connection holds.
pub(super) fn activity_max_hr(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> (f64, crate::FfiMaxHrSource) {
    // A failed read falls back to the defaults, as every other part of this read does.
    let body = crate::persistence::activities::pooled::activity_body(conn, activity_id)
        .ok()
        .flatten();
    let sport_settings = crate::persistence::fitness::sport_settings_from(conn);
    let threshold = body_sport(body.as_deref())
        .and_then(|sport| activity_threshold_max_hr(conn, activity_id, &sport));
    resolve_max_hr(body.as_deref(), sport_settings.as_deref(), threshold)
}

/// The saved activity's zone bands and the time spent in each, or `None` when
/// there is no time to show.
///
/// Bands come from [`hr_zone_bounds`], so they match the live classifier. The
/// time in each is the activity's own `icu_hr_zone_times` when they sum to
/// something, else the heart rate stream bucketed against the bands, each
/// reading counting the [`held_seconds`] the ride scorer counts.
pub(super) fn activity_hr_zones(
    body: Option<&str>,
    sport_settings: Option<&str>,
    athlete_zones: &[f64],
    threshold: Option<Sourced>,
    heartrate: Option<&[Option<f64>]>,
    times: Option<&[u32]>,
) -> Option<Vec<crate::FfiHrZoneBand>> {
    let body_json: Option<serde_json::Value> = body.and_then(|b| serde_json::from_str(b).ok());
    let numbers = |key: &str| -> Vec<f64> {
        body_json
            .as_ref()
            .and_then(|b| b.get(key)?.as_array())
            .map(|a| a.iter().filter_map(|v| v.as_f64()).collect())
            .unwrap_or_default()
    };
    let sport_type = body_json
        .as_ref()
        .and_then(|b| b.get("type"))
        .and_then(|t| t.as_str());
    let settings = SportSettings::parse(sport_settings);
    let entry = sport_type.and_then(|t| settings.entry_for(t));
    let (max_hr, _) = max_hr_for(body_json.as_ref(), &settings, threshold);
    let bounds = hr_zone_bounds(&numbers("icu_hr_zones"), athlete_zones, entry, max_hr);

    let own_times = numbers("icu_hr_zone_times");
    let mut seconds = vec![0.0; bounds.len()];
    if own_times.iter().sum::<f64>() > 0.0 {
        for (slot, own) in seconds.iter_mut().zip(&own_times) {
            *slot = *own;
        }
    } else {
        let (heartrate, times) = (heartrate?, times?);
        let times: Vec<f64> = times.iter().map(|t| f64::from(*t)).collect();
        let heartrate = hold_by_own_spacing(&times, heartrate);
        let limit = hold_limit(&times);
        for (i, hr) in heartrate.iter().take(times.len()).enumerate() {
            if let Some(zone) = hr.and_then(|hr| hr_zone_index(&bounds, hr)) {
                seconds[zone as usize - 1] += held_seconds(&times, i, limit) as f64;
            }
        }
    }
    let total: f64 = seconds.iter().sum();
    if total <= 0.0 {
        return None;
    }
    let shares = crate::persistence::fitness::whole_shares(&seconds);
    Some(
        bounds
            .iter()
            .enumerate()
            .map(|(i, upper)| crate::FfiHrZoneBand {
                zone: i as u32 + 1,
                min_bpm: if i == 0 {
                    0
                } else {
                    bounds[i - 1].round() as u32
                },
                max_bpm: upper.round() as u32,
                seconds: seconds[i],
                percent: seconds[i] / total * 100.0,
                share: shares[i],
            })
            .collect(),
    )
}

/// [`activity_hr_zones`] over the rows one connection holds.
pub(crate) fn activity_hr_zones_from(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Vec<crate::FfiHrZoneBand> {
    let body = crate::persistence::activities::pooled::activity_body(conn, activity_id)
        .ok()
        .flatten();
    let sport_settings = crate::persistence::fitness::sport_settings_from(conn);
    let sport_type = body_sport(body.as_deref());
    let athlete_zones = sport_type
        .as_deref()
        .map(|t| crate::persistence::fitness::zone_settings::athlete_hr_bounds(conn, t))
        .unwrap_or_default();
    let threshold = sport_type
        .as_deref()
        .and_then(|sport| activity_threshold_max_hr(conn, activity_id, sport));
    let heartrate = conn
        .query_row(
            "SELECT data FROM activity_streams WHERE activity_id = ? AND kind = 'heartrate'",
            rusqlite::params![activity_id],
            |row| row.get::<_, Vec<u8>>(0),
        )
        .ok()
        .and_then(|blob| {
            crate::persistence::codec::decode_stored_series(conn, activity_id, "heartrate", &blob)
        });
    let times = conn
        .query_row(
            "SELECT times FROM time_streams WHERE activity_id = ?",
            rusqlite::params![activity_id],
            |row| row.get::<_, Vec<u8>>(0),
        )
        .ok()
        .and_then(
            |bytes| match crate::persistence::codec::deserialize::<Vec<u32>>(&bytes) {
                Ok(times) => Some(times),
                Err(error) => {
                    log::error!("time_streams {activity_id}: times read failed: {error}");
                    None
                }
            },
        );
    activity_hr_zones(
        body.as_deref(),
        sport_settings.as_deref(),
        &athlete_zones,
        threshold,
        heartrate.as_deref(),
        times.as_deref(),
    )
    .unwrap_or_default()
}

/// The summary intervals.icu stored with the activity. A field that is
/// missing, zero or not a number is `None`: a manual entry or a trainer ride
/// sends zeros for what it never measured, and a zero speed is not a reading.
/// Cadence is in the unit of `sport`, so a run's strides are steps.
///
/// The average shown is `distance` over the moving time, which the stored
/// summary wins over `moving_time` when it has one; the stored average speed
/// stands only when either is missing.
pub(super) fn activity_summary(
    body: Option<&str>,
    sport: &str,
    distance: f64,
    moving_time: u32,
) -> crate::FfiActivitySummary {
    let body: Option<serde_json::Value> = body.and_then(|b| serde_json::from_str(b).ok());
    let field = |name: &str| positive(body.as_ref()?.get(name)?.as_f64());
    let stored_moving = field("moving_time");
    let timed_speed = positive(
        stored_moving
            .or_else(|| positive(Some(f64::from(moving_time))))
            .map(|seconds| distance / seconds),
    );
    let average_speed = field("average_speed");
    let shown_average_speed = timed_speed.or(average_speed);
    let max_speed = field("max_speed");
    let pace = |speed: Option<f64>| {
        speed
            .and_then(|speed| crate::units::sport_pace_text(speed, sport))
            .unzip()
    };
    let (shown_average_pace_metric_text, shown_average_pace_imperial_text) =
        pace(shown_average_speed);
    let (max_pace_metric_text, max_pace_imperial_text) = pace(max_speed);
    crate::FfiActivitySummary {
        moving_time: stored_moving,
        elapsed_time: field("elapsed_time"),
        average_speed,
        max_speed,
        shown_average_speed,
        shown_average_pace_metric_text,
        shown_average_pace_imperial_text,
        max_pace_metric_text,
        max_pace_imperial_text,
        average_cadence: field("average_cadence")
            .map(|cadence| crate::sport::cadence_per_minute(sport, cadence)),
        cadence_unit: crate::sport::cadence_unit(sport),
    }
}

/// The FTP Veloq estimated, when that estimate judged the ride the body holds.
/// The scorer marks a body whose `icu_ftp` it took from an estimate, so a body
/// without the mark, or with no positive figure, answers `None`.
pub(crate) fn estimated_ftp(body: Option<&str>) -> Option<f64> {
    use crate::persistence::fitness::ride_metrics::{FTP_BASIS_ESTIMATE, FTP_BASIS_KEY};
    let body: serde_json::Value = serde_json::from_str(body?).ok()?;
    if body.get(FTP_BASIS_KEY)?.as_str()? != FTP_BASIS_ESTIMATE {
        return None;
    }
    positive(body.get("icu_ftp")?.as_f64())
}

/// The saved activity's power zone bands in watts and the time spent in each,
/// or `None` when there is no time to show or no bounds to place it in.
///
/// `icu_power_zones` holds the upper edge of each zone as a percent of the
/// activity's `icu_ftp`, ending in [`POWER_ZONE_OPEN_TOP_PERCENT`]. Every edge
/// below that sentinel closes a zone and the zone after the last one is open,
/// whether or not the sentinel was sent. A body with no positive FTP, or with an
/// edge that is not a positive number, has no bands. The time in each zone is
/// the activity's own `icu_zone_times`, placed by zone id.
pub(crate) fn activity_power_zones(body: Option<&str>) -> Option<Vec<crate::FfiPowerZoneBand>> {
    let body: serde_json::Value = serde_json::from_str(body?).ok()?;
    let ftp = positive(body.get("icu_ftp")?.as_f64())?;
    let percents: Vec<f64> = body
        .get("icu_power_zones")?
        .as_array()?
        .iter()
        .map(|v| v.as_f64().filter(|p| *p > 0.0))
        .collect::<Option<_>>()?;
    let uppers: Vec<u32> = percents
        .iter()
        .take_while(|p| **p < POWER_ZONE_OPEN_TOP_PERCENT)
        .map(|p| (p * ftp / 100.0).round() as u32)
        .collect();
    if uppers.is_empty() {
        return None;
    }
    let zone_times: Vec<crate::net::intervals::wire::ZoneTime> =
        serde_json::from_value(body.get("icu_zone_times")?.clone()).ok()?;
    let seconds = crate::net::intervals::power_zone_seconds(&zone_times, uppers.len() + 1);
    let total: f64 = seconds.iter().map(|s| f64::from(*s)).sum();
    if total <= 0.0 {
        return None;
    }
    let shares = crate::persistence::fitness::whole_shares(
        &seconds.iter().map(|s| f64::from(*s)).collect::<Vec<_>>(),
    );
    Some(
        seconds
            .iter()
            .enumerate()
            .map(|(i, secs)| crate::FfiPowerZoneBand {
                zone: i as u32 + 1,
                min_watts: if i == 0 { 0 } else { uppers[i - 1] },
                max_watts: uppers.get(i).copied(),
                seconds: f64::from(*secs),
                percent: f64::from(*secs) / total * 100.0,
                share: shares[i],
            })
            .collect(),
    )
}
