//! Screen reads for the status family.

use super::history::activity_year_counts;
use crate::persistence::fitness::sport_settings::POWER_ZONE_OPEN_TOP_PERCENT;
use crate::persistence::fitness::sport_settings::{SportSettings, ThresholdField};

/// When the last backup ran, in milliseconds since the epoch: one settings
/// row, with no activity row read.
pub fn last_backup_at(
    conn: &rusqlite::Connection,
) -> Result<Option<f64>, crate::error::VeloqError> {
    crate::persistence::settings::setting_from(conn, LAST_BACKUP_KEY)
        .map(|raw| raw.and_then(|raw| raw.parse::<f64>().ok()))
        .map_err(|error| crate::error::VeloqError::database(error.to_string()))
}

const LAST_BACKUP_KEY: &str = "__last_auto_backup";
/// Written with the stamp: `"1"` when the record it stamped was sealed. Absent
/// on a stamp an older build left, which therefore reads as plain.
const LAST_RECORD_SEALED_KEY: &str = "__last_auto_backup_sealed";

/// The scopes a backup carries beside the metadata record.
pub fn backup_scopes(
    conn: &rusqlite::Connection,
) -> Result<Vec<crate::persistence::tables::FfiBackupScope>, crate::error::VeloqError> {
    crate::persistence::seal::scope_choice::chosen_scopes(conn, cfg!(target_os = "ios"))
        .map(|scopes| scopes.into_iter().map(Into::into).collect())
        .map_err(|error| crate::error::VeloqError::database(error.to_string()))
}

/// The fixed facts on backup settings, read from one SQLite snapshot, with the
/// home suggestion the Connect site shows.
pub fn backup_screen_data(
    conn: &rusqlite::Connection,
) -> Result<crate::FfiBackupScreenData, crate::error::VeloqError> {
    backup_screen_data_with(conn, true)
}

/// The backup screen read. The home suggestion clusters every ride's start, so
/// it is worked out only when `offer_home` asks, and the screen that offers it
/// asks for it on its own.
pub fn backup_screen_data_with(
    conn: &rusqlite::Connection,
    offer_home: bool,
) -> Result<crate::FfiBackupScreenData, crate::error::VeloqError> {
    use crate::error::VeloqError;
    let setting = |key| {
        crate::persistence::settings::setting_from(conn, key)
            .map_err(|error| VeloqError::database(error.to_string()))
    };
    let home_lat = setting("__export_home_lat")?;
    let home_lng = setting("__export_home_lng")?;
    let radius_m = setting("__export_privacy_radius_m")?;
    let suggestion = if !offer_home || (home_lat.is_some() && home_lng.is_some()) {
        None
    } else {
        crate::persistence::export::suggest_export_home_from(conn)
    };
    let count = |key| -> Result<u32, VeloqError> {
        Ok(setting(key)?.and_then(|raw| raw.parse().ok()).unwrap_or(0))
    };
    let status = backup_status(conn)?;
    let wellness_written_at = crate::persistence::seal::wellness::wellness_carried_at(conn)
        .map_err(VeloqError::database)?;
    let scopes =
        crate::persistence::seal::scope_choice::chosen_scopes(conn, cfg!(target_os = "ios"))
            .map_err(|error| VeloqError::database(error.to_string()))?;
    let scopes_hold_wellness = scopes.contains(&crate::persistence::tables::BackupScope::Wellness);
    // Packs are not sent while activity data is off, so nothing is owing.
    let sending_packs = scopes.contains(&crate::persistence::tables::BackupScope::Activity);
    let export_trim = crate::persistence::export::PrivacyTrim::activity_state(conn)
        .map_err(VeloqError::database)?;
    Ok(crate::FfiBackupScreenData {
        export_trim,
        last_backup_at: status.last_backup_at,
        destinations: status.destinations,
        sealed: status.sealed,
        record_sealed: status.record_sealed,
        scopes: scopes.into_iter().map(Into::into).collect(),
        rides_total: status.rides_total,
        rides_backed_up: if sending_packs {
            status.rides_backed_up
        } else {
            0
        },
        months_pending: if sending_packs {
            status.months_pending
        } else {
            0
        },
        months_total: if sending_packs {
            status.months_total
        } else {
            0
        },
        resealing: sending_packs && status.resealing,
        wellness_unprotected: if scopes_hold_wellness && wellness_written_at.is_some() {
            Vec::new()
        } else {
            crate::persistence::wellness_unprotected::wellness_unprotected(
                conn,
                chrono::Local::now().date_naive(),
                cfg!(target_os = "ios"),
            )
            .map_err(|error| VeloqError::database(error.to_string()))?
        },
        wellness_written_at: wellness_written_at.map(|seconds| seconds as f64 * 1000.0),
        wellness_held: crate::persistence::seal::wellness::wellness_held(conn)
            .map_err(VeloqError::database)?,
        rides_no_source_returns: crate::persistence::origin::count_rides_no_source_returns(conn)
            .map_err(|error| VeloqError::database(error.to_string()))?,
        home_lat,
        home_lng,
        radius_m,
        suggestion,
        not_restored: count(crate::persistence::record_restore::NOT_RESTORED_KEY)?,
        names_not_restored: count(crate::persistence::record_restore::NAMES_NOT_RESTORED_KEY)?,
        record_backup_run: crate::objects::record_backup_run().map(|run| run as f64),
        catch_up: catch_up_data_under(
            conn,
            crate::net::governor::backfill_allowance_now(),
            crate::net::governor::backfill_day_today(),
            crate::net::governor::GOVERNOR.catch_up_faster(crate::net::governor::GOVERNOR.now()),
            crate::net::governor::originals_daily_limit()
                .map_or((0, 0), |limit| (limit.per_day, limit.used)),
        )?,
    })
}

/// What the library still has to download, under the backfill's allowance as
/// the governor holds it: `allowance` is the one a later day draws against,
/// `today` the figure today draws with what is drawn of it, and `faster`
/// whether the athlete already asked for the install's own share. `originals`
/// is the original files' own day figure and what they have drawn of it: they
/// draw a tenth of the backfill's share, so their days are counted at that pace
/// and the longer of the two is shown. `None` while nothing is owed, so the page
/// shows no section.
pub(crate) fn catch_up_data_under(
    conn: &rusqlite::Connection,
    allowance: crate::net::governor::Allowance,
    today: (Option<u32>, u32),
    faster: bool,
    originals: (u32, u32),
) -> Result<Option<crate::FfiCatchUp>, crate::error::VeloqError> {
    let database = |error: rusqlite::Error| crate::error::VeloqError::database(error.to_string());
    let cover = crate::net::stream_backfill::owed_cover(conn).map_err(database)?;
    if cover.covered == 0 {
        return Ok(None);
    }
    let (_, bytes) = crate::net::stream_backfill::queue_estimate(conn).map_err(database)?;
    let held = crate::persistence::originals::originals_linked_count(conn).map_err(database)?;
    let narrow = |count: u64| u32::try_from(count).unwrap_or(u32::MAX);
    let total = narrow(held).max(narrow(cover.covered));
    let owed = narrow(cover.covered);
    let left_today = crate::net::governor::share_left(today.0, today.1).unwrap_or_default();
    let shipped = crate::net::governor::BACKFILL_ALLOWANCE.per_day;
    let series_days = crate::net::governor::days_to_draw(cover.series, allowance, left_today);
    let original_days = crate::net::governor::days_to_draw(
        cover.originals,
        crate::net::governor::Allowance {
            per_fifteen_minutes: None,
            per_day: (originals.0 > 0).then_some(originals.0),
        },
        originals.0.saturating_sub(originals.1),
    );
    Ok(Some(crate::FfiCatchUp {
        total,
        owed,
        lossless_percent: narrow(u64::from(total - owed) * 100 / u64::from(total)),
        bytes: bytes as f64,
        per_day: if cover.series == 0 && cover.originals > 0 && originals.0 > 0 {
            Some(originals.0)
        } else {
            allowance.per_day
        },
        days_left: series_days.max(original_days),
        can_go_faster: !faster
            && allowance
                .per_day
                .zip(shipped)
                .is_some_and(|(pace, own)| pace < own),
    }))
}

/// Days a destination may trail the newest copy before the screen names it, so
/// a night offline says nothing.
pub const BEHIND_AFTER_DAYS: f64 = 3.0;

/// Mark each destination whose last backup trails the newest by more than
/// `BEHIND_AFTER_DAYS`.
fn mark_behind(
    mut destinations: Vec<crate::FfiBackupDestination>,
) -> Vec<crate::FfiBackupDestination> {
    let newest = destinations
        .iter()
        .map(|destination| destination.last_at)
        .fold(f64::NEG_INFINITY, f64::max);
    for destination in &mut destinations {
        destination.behind = newest - destination.last_at > BEHIND_AFTER_DAYS * 86_400_000.0;
    }
    destinations
}

pub(super) struct BackupStatus {
    last_backup_at: Option<f64>,
    destinations: Vec<crate::FfiBackupDestination>,
    sealed: bool,
    record_sealed: bool,
    rides_total: u32,
    rides_backed_up: u32,
    months_pending: u32,
    months_total: u32,
    resealing: bool,
}

/// The one line the backup screen shows: the stamp the last backup left, the
/// destinations that took one with the rides each holds sealed, how much of
/// the library every destination a run reached holds sealed, and whether a
/// destination still holds months under a key the library has left.
pub(super) fn backup_status(
    conn: &rusqlite::Connection,
) -> Result<BackupStatus, crate::error::VeloqError> {
    let database = |error: rusqlite::Error| crate::error::VeloqError::database(error.to_string());
    let setting =
        |key: &str| crate::persistence::settings::setting_from(conn, key).map_err(database);
    let last_backup_at = setting(LAST_BACKUP_KEY)?.and_then(|raw| raw.parse::<f64>().ok());
    let record_sealed = setting(LAST_RECORD_SEALED_KEY)?.as_deref() == Some("1");
    let held =
        crate::persistence::seal::pack_run::rides_held_by_destination(conn).map_err(database)?;
    let destinations = setting(crate::persistence::seal::pack_run::DESTINATION_STAMPS_KEY)?
        .and_then(|raw| {
            serde_json::from_str::<std::collections::BTreeMap<String, serde_json::Value>>(&raw).ok()
        })
        .map(|stamps| {
            stamps
                .into_iter()
                .filter_map(|(id, stamp)| {
                    let last_at = stamp.get("at")?.as_f64()?;
                    let rides_backed_up = held.get(&id).copied().unwrap_or(0);
                    Some(crate::FfiBackupDestination {
                        id,
                        last_at,
                        rides_backed_up,
                        behind: false,
                    })
                })
                .collect()
        })
        .map(mark_behind)
        .unwrap_or_default();
    let count = |sql: &str| -> Result<u32, crate::error::VeloqError> {
        conn.query_row(sql, [], |row| row.get::<_, i64>(0))
            .map(|n| u32::try_from(n).unwrap_or(u32::MAX))
            .map_err(database)
    };
    let rides_total = count("SELECT COUNT(*) FROM activity_bodies")?;
    let months_total =
        count("SELECT COUNT(DISTINCT strftime('%Y-%m', date, 'unixepoch')) FROM activity_bodies")?;
    let resealing = crate::persistence::seal::pack_run::some_destination_holds_a_retired_key(conn)
        .map_err(database)?;
    let sealed = count("SELECT COUNT(*) FROM pack_state")? > 0;
    let held_by_all = crate::persistence::seal::pack_run::months_held_by_every_destination(conn)
        .map_err(database)?;
    let (rides_backed_up, months_pending) = if let Some(held_by_all) = held_by_all {
        let mut statement = conn
            .prepare("SELECT month, rides FROM pack_state")
            .map_err(database)?;
        let sealed_rides: Vec<(String, i64)> = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(database)?
            .collect::<Result<_, _>>()
            .map_err(database)?;
        let rides = sealed_rides
            .iter()
            .filter(|(month, _)| held_by_all.contains(month))
            .map(|(_, rides)| u32::try_from(*rides).unwrap_or(0))
            .fold(0u32, u32::saturating_add);
        let mut statement = conn
            .prepare("SELECT DISTINCT strftime('%Y-%m', date, 'unixepoch') FROM activity_bodies")
            .map_err(database)?;
        let months: Vec<String> = statement
            .query_map([], |row| row.get(0))
            .map_err(database)?
            .collect::<Result<_, _>>()
            .map_err(database)?;
        let pending = months
            .iter()
            .filter(|month| !held_by_all.contains(*month))
            .count();
        (rides, u32::try_from(pending).unwrap_or(u32::MAX))
    } else {
        (
            count("SELECT COALESCE(SUM(rides), 0) FROM pack_state WHERE carried = 1")?,
            count(
                "SELECT COUNT(*) FROM (
                     SELECT DISTINCT strftime('%Y-%m', date, 'unixepoch') AS month
                     FROM activity_bodies
                 ) m
                 WHERE m.month NOT IN (SELECT month FROM pack_state WHERE carried = 1)",
            )?,
        )
    };
    Ok(BackupStatus {
        last_backup_at,
        destinations,
        sealed,
        record_sealed,
        rides_total,
        rides_backed_up,
        months_pending,
        months_total,
        resealing,
    })
}

/// The record screen's read: the library's sports, most activities first.
pub fn record_screen_data(
    conn: &rusqlite::Connection,
) -> Result<crate::FfiRecordScreenData, crate::error::VeloqError> {
    let database = |error: rusqlite::Error| crate::error::VeloqError::database(error.to_string());
    let library_sports = conn
        .prepare_cached(
            "SELECT sport_type FROM activity_metrics
             WHERE sport_type != ''
             GROUP BY sport_type
             ORDER BY COUNT(*) DESC, sport_type ASC",
        )
        .and_then(|mut stmt| stmt.query_map([], |row| row.get(0))?.collect())
        .map_err(database)?;
    Ok(crate::FfiRecordScreenData { library_sports })
}

/// The stored-size readout on cache settings, read from one SQLite snapshot.
pub fn cache_screen_data(
    conn: &rusqlite::Connection,
) -> Result<crate::FfiCacheScreenData, crate::error::VeloqError> {
    let stream_store_bytes = crate::persistence::streams::pooled::store_bytes(conn)
        .map_err(|error| crate::error::VeloqError::database(error.to_string()))?;
    let database = |error: rusqlite::Error| crate::error::VeloqError::database(error.to_string());
    let original_store_bytes =
        crate::persistence::originals::originals_bytes(conn).map_err(database)?;
    let pages: i64 = conn
        .query_row("PRAGMA page_count", [], |row| row.get(0))
        .map_err(database)?;
    let page_size: i64 = conn
        .query_row("PRAGMA page_size", [], |row| row.get(0))
        .map_err(database)?;
    let library_bytes = pages.saturating_mul(page_size);
    Ok(crate::FfiCacheScreenData {
        stream_store_bytes: stream_store_bytes as f64,
        original_store_bytes: original_store_bytes as f64,
        working_data_bytes: (library_bytes - original_store_bytes).max(0) as f64,
        activity_year_counts: activity_year_counts(conn)?,
    })
}

/// The library by year and source: how many activities hold a track, streams
/// or a kept original, and the bytes the last two take. The totals are summed
/// here so no page adds anything up.
pub fn library_status(
    conn: &rusqlite::Connection,
) -> Result<crate::FfiLibraryStatus, crate::error::VeloqError> {
    use crate::persistence::ride_sources::{holders_by_ride, label_of};
    use chrono::Datelike;
    use std::collections::BTreeMap;
    let database = |error: rusqlite::Error| crate::error::VeloqError::database(error.to_string());
    let mut stmt = conn
        .prepare(
            "SELECT m.activity_id, m.date,
                    EXISTS (SELECT 1 FROM gps_tracks g WHERE g.activity_id = m.activity_id),
                    (SELECT COUNT(*) FROM activity_streams s WHERE s.activity_id = m.activity_id),
                    (SELECT COALESCE(SUM(LENGTH(s.data)), 0) FROM activity_streams s
                      WHERE s.activity_id = m.activity_id),
                    (SELECT COALESCE(SUM(LENGTH(o.body)), 0) FROM ride_originals o
                      WHERE o.activity_id = m.activity_id),
                    EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = m.activity_id)
             FROM activity_metrics m",
        )
        .map_err(database)?;
    let holders = holders_by_ride(conn).map_err(database)?;
    let mut rows = stmt.query([]).map_err(database)?;
    let blank = |year, source| crate::FfiLibraryRow {
        year,
        source,
        activities: 0,
        with_track: 0,
        with_streams: 0,
        with_original: 0,
        stream_bytes: 0.0,
        original_bytes: 0.0,
        first_start: 0.0,
        last_start: 0.0,
    };
    let mut cells: BTreeMap<(u32, u8), crate::FfiLibraryRow> = BTreeMap::new();
    let mut by_year: BTreeMap<u32, crate::FfiLibraryRow> = BTreeMap::new();
    let mut by_source: BTreeMap<u8, crate::FfiLibraryRow> = BTreeMap::new();
    let mut total = blank(None, None);
    while let Some(row) = rows.next().map_err(database)? {
        let key: String = row.get(0).map_err(database)?;
        let start: i64 = row.get(1).map_err(database)?;
        let has_track: bool = row.get(2).map_err(database)?;
        let streams: i64 = row.get(3).map_err(database)?;
        let stream_bytes: i64 = row.get(4).map_err(database)?;
        let original_bytes: i64 = row.get(5).map_err(database)?;
        let has_original: bool = row.get(6).map_err(database)?;
        let year = chrono::DateTime::from_timestamp(start, 0)
            .map(|at| at.year().max(0) as u32)
            .unwrap_or(0);
        let source = label_of(holders.get(&key).map_or(&[][..], Vec::as_slice));
        let rank = source as u8;
        let add = |target: &mut crate::FfiLibraryRow| {
            if target.activities == 0 {
                target.first_start = start as f64;
                target.last_start = start as f64;
            } else {
                target.first_start = target.first_start.min(start as f64);
                target.last_start = target.last_start.max(start as f64);
            }
            target.activities += 1;
            target.with_track += u32::from(has_track);
            target.with_streams += u32::from(streams > 0);
            target.with_original += u32::from(has_original);
            target.stream_bytes += stream_bytes as f64;
            target.original_bytes += original_bytes as f64;
        };
        add(cells
            .entry((year, rank))
            .or_insert_with(|| blank(Some(year), Some(source))));
        add(by_year
            .entry(year)
            .or_insert_with(|| blank(Some(year), None)));
        add(by_source
            .entry(rank)
            .or_insert_with(|| blank(None, Some(source))));
        add(&mut total);
    }
    let mut sources = crate::persistence::library_sources::list(conn).map_err(database)?;
    crate::objects::settings::fill_runs(&mut sources);
    let state =
        crate::persistence::library_sources::library_state_in(conn, &sources).map_err(database)?;
    Ok(crate::FfiLibraryStatus {
        sources,
        state,
        rows: cells.into_values().collect(),
        by_year: by_year.into_values().collect(),
        by_source: by_source.into_values().collect(),
        total,
        check: crate::persistence::library_check::last_check(conn).map_err(database)?,
        rebuilds: crate::persistence::library_rebuild::rebuilds(conn).map_err(database)?,
    })
}

/// The sport families the thresholds screen offers, by the sport type that
/// keys their figures.
pub(crate) const THRESHOLD_SPORTS: [&str; 3] = ["Ride", "Run", "Swim"];

/// The sports scored by threshold pace when a ride has no heart rate, and
/// which the thresholds screen offers a threshold pace for. The scorer reads
/// the same list, so a sport is paced in the screen exactly when it is scored
/// by pace.
pub(crate) const PACE_THRESHOLD_SPORTS: [&str; 2] = ["Run", "Swim"];

/// The figures a sport's card offers, in the order the screen lists them. A
/// swim has no power, so its card carries no FTP.
const RIDE_FIELDS: [(crate::FfiThresholdField, ThresholdField); 3] = [
    (crate::FfiThresholdField::Ftp, ThresholdField::Ftp),
    (
        crate::FfiThresholdField::ThresholdHr,
        ThresholdField::ThresholdHr,
    ),
    (crate::FfiThresholdField::MaxHr, ThresholdField::MaxHr),
];
const RUN_FIELDS: [(crate::FfiThresholdField, ThresholdField); 4] = [
    (
        crate::FfiThresholdField::ThresholdPace,
        ThresholdField::ThresholdPace,
    ),
    RIDE_FIELDS[0],
    RIDE_FIELDS[1],
    RIDE_FIELDS[2],
];
const SWIM_FIELDS: [(crate::FfiThresholdField, ThresholdField); 3] = [
    (
        crate::FfiThresholdField::ThresholdPace,
        ThresholdField::ThresholdPace,
    ),
    RIDE_FIELDS[1],
    RIDE_FIELDS[2],
];

/// The figures a sport's card offers, the ones the screen lists for it.
fn offered_figures(sport: &str) -> &'static [(crate::FfiThresholdField, ThresholdField)] {
    match sport {
        "Swim" => &SWIM_FIELDS,
        "Run" => &RUN_FIELDS,
        _ => &RIDE_FIELDS,
    }
}

/// Whether a sport is measured in power, so its card carries an FTP and power
/// zones. Swimming is not.
fn offers_power(sport: &str) -> bool {
    !crate::sport::is_swimming(sport)
}

/// The thresholds screen's read: each offered sport's figures as they stand now.
pub fn thresholds_screen_data(conn: &rusqlite::Connection) -> crate::FfiThresholdsScreenData {
    thresholds_screen_on(conn, crate::clock::Clock::now())
}

/// [`thresholds_screen_data`] with the clock given: activity dates are wall-clock
/// seconds, so the wall clock is the moment, not the UTC instant.
pub(crate) fn thresholds_screen_on(
    conn: &rusqlite::Connection,
    clock: crate::clock::Clock,
) -> crate::FfiThresholdsScreenData {
    thresholds_screen_at(conn, clock.now_wall_seconds)
}

/// [`thresholds_screen_data`] as of `at`, in Unix seconds.
pub(crate) fn thresholds_screen_at(
    conn: &rusqlite::Connection,
    at: i64,
) -> crate::FfiThresholdsScreenData {
    use crate::persistence::fitness::sport_settings::SourceReads;
    use crate::persistence::fitness::zone_settings::{ZoneKind, default_bounds, zone_bounds};
    let profile_fields = [
        (
            crate::FfiThresholdField::RestingHr,
            ThresholdField::RestingHr,
        ),
        (crate::FfiThresholdField::WeightKg, ThresholdField::WeightKg),
    ];
    let figures = |reads: &SourceReads,
                   found: &crate::persistence::fitness::sport_settings::AthleteThresholds,
                   list: &[(crate::FfiThresholdField, ThresholdField)]| {
        list.iter()
            .map(|(ffi, field)| {
                let sourced = found.get(*field);
                crate::FfiThresholdFigure {
                    field: *ffi,
                    value: sourced.map(|s| s.value),
                    source: sourced.map(|s| s.source.into()),
                    others: other_sources(reads, *field, sourced.map(|s| s.source)),
                }
            })
            .collect::<Vec<_>>()
    };
    let settings = SportSettings::read(conn);
    let sports = THRESHOLD_SPORTS
        .iter()
        .map(|sport| {
            let reads = SourceReads::new(conn, sport, at);
            let found = reads.thresholds();
            let power = zone_bounds(&settings, sport, ZoneKind::Power);
            let ftp = found
                .get(ThresholdField::Ftp)
                .map(|s| s.value)
                .filter(|ftp| *ftp > 0.0)
                .filter(|_| offers_power(sport));
            let hr_zones = zone_bounds(&settings, sport, ZoneKind::HeartRate);
            let max_hr = found.get(ThresholdField::MaxHr).map(|s| s.value);
            crate::FfiSportThresholds {
                power_zone_watts: power_zone_watts(&power.upper, ftp),
                hr_zone_bpm: hr_zone_bpm(&hr_zones, max_hr),
                hr_zones,
                pace_zones: PACE_THRESHOLD_SPORTS
                    .contains(sport)
                    .then(|| zone_bounds(&settings, sport, ZoneKind::Pace)),
                power_zones: if offers_power(sport) {
                    power.upper
                } else {
                    Vec::new()
                },
                power_zone_source: power.source,
                sport: (*sport).to_string(),
                figures: figures(&reads, &found, offered_figures(sport)),
            }
        })
        .collect();
    let profile_reads = SourceReads::new(conn, THRESHOLD_SPORTS[0], at);
    let mut profile = figures(&profile_reads, &profile_reads.thresholds(), &profile_fields);
    profile.extend(fitness_days_figures(conn, at));
    crate::FfiThresholdsScreenData {
        sports,
        profile,
        hr_zone_default_percents: default_bounds(ZoneKind::HeartRate),
    }
}

/// Each source's value for `field` of `sport` at `at` other than the one the
/// figure in force is read from. When the figure is a fallback no source in
/// the list gave, every source is listed.
fn other_sources(
    reads: &crate::persistence::fitness::sport_settings::SourceReads,
    field: ThresholdField,
    in_force: Option<crate::persistence::fitness::sport_settings::ThresholdSource>,
) -> Vec<crate::FfiThresholdOther> {
    let mut listed = reads.source_figures(field);
    if listed
        .first()
        .is_some_and(|first| Some(first.source) == in_force)
    {
        listed.remove(0);
    }
    listed
        .into_iter()
        .map(|s| crate::FfiThresholdOther {
            value: s.value,
            source: s.source.into(),
        })
        .collect()
}

/// The fitness and fatigue days in force at `at` with their source: the
/// fitness model events intervals.icu served, else the defaults.
fn fitness_days_figures(conn: &rusqlite::Connection, at: i64) -> [crate::FfiThresholdFigure; 2] {
    let day =
        chrono::DateTime::from_timestamp(at, 0).map_or(chrono::NaiveDate::MIN, |t| t.date_naive());
    let (fitness, fatigue) = super::stored_fitness_days_on(conn, day);
    let served =
        crate::persistence::fitness::curves_local::intervals_connected(conn).unwrap_or(true);
    let figure =
        |field: crate::FfiThresholdField, value: u32, default: u32| crate::FfiThresholdFigure {
            field,
            value: Some(f64::from(value)),
            source: Some(if served || value != default {
                crate::FfiThresholdSource::IntervalsIcu
            } else {
                crate::FfiThresholdSource::Default
            }),
            others: Vec::new(),
        };
    [
        figure(
            crate::FfiThresholdField::FitnessDays,
            fitness,
            super::DEFAULT_FITNESS_DAYS.0,
        ),
        figure(
            crate::FfiThresholdField::FatigueDays,
            fatigue,
            super::DEFAULT_FITNESS_DAYS.1,
        ),
    ]
}

/// Each power zone's upper edge in watts at `ftp`, the open top as `None`.
/// Empty with no FTP, since a percent of nothing is not an edge.
pub(super) fn power_zone_watts(percents: &[f64], ftp: Option<f64>) -> Vec<Option<f64>> {
    let Some(ftp) = ftp else {
        return Vec::new();
    };
    percents
        .iter()
        .map(|p| (*p < POWER_ZONE_OPEN_TOP_PERCENT).then(|| (p * ftp / 100.0).round()))
        .collect()
}

/// Each heart rate zone's upper edge in bpm: the sport's own edges as listed, else the default percents of `max_hr`, empty when none is
/// known.
pub(super) fn hr_zone_bpm(
    zones: &crate::persistence::fitness::zone_settings::ZoneBounds,
    max_hr: Option<f64>,
) -> Vec<f64> {
    match zones.source {
        crate::FfiZoneSource::SportSettings => zones.upper.clone(),
        crate::FfiZoneSource::Default => match max_hr.filter(|m| *m > 0.0) {
            Some(max) => zones
                .upper
                .iter()
                .map(|p| (p * max / 100.0).round())
                .collect(),
            None => Vec::new(),
        },
    }
}

/// The runs the jobs page lists under Recent.
const RECENT_RUNS: u32 = 3;

/// The jobs list: every job in the registry as one row, from one SQLite
/// snapshot on a connection that holds no engine lock.
pub fn jobs_list_data(
    conn: &rusqlite::Connection,
) -> Result<crate::FfiJobsListData, crate::error::VeloqError> {
    jobs_list_data_under(conn, &crate::persistence::job_registry::LiveJobs::now(conn))
}

/// The jobs list with the jobs' process state as `live` holds it. The owed
/// work is counted and no statement returns a row per activity, so the read
/// runs the same statements on any library.
pub(crate) fn jobs_list_data_under(
    conn: &rusqlite::Connection,
    live: &crate::persistence::job_registry::LiveJobs,
) -> Result<crate::FfiJobsListData, crate::error::VeloqError> {
    use crate::persistence::job_registry::{OwedWork, job_rows};
    use crate::persistence::job_runs::job_runs;
    let database = |error: rusqlite::Error| crate::error::VeloqError::database(error.to_string());
    let owed = OwedWork::read(conn, live).map_err(database)?;
    let runs = job_runs(conn).map_err(database)?;
    let (share_today, drawn_today) = crate::net::governor::backfill_day_today();
    let left_today = crate::net::governor::share_left(share_today, drawn_today).unwrap_or_default();
    let allowance = crate::net::governor::backfill_allowance_now();
    let mut rows = job_rows(live, &owed, &runs);
    // The health read has a row only while a health store is connected.
    if !health_store_connected(conn).map_err(database)? {
        rows.retain(|row| row.job != crate::persistence::job_runs::BackgroundJob::HealthRead);
    }
    // The swap has a row only while the Garmin update is chosen.
    if live.swap.is_none() {
        rows.retain(|row| row.job != crate::persistence::job_runs::BackgroundJob::GarminSwap);
    }
    // The exchange has a row only while its switch is on.
    if crate::persistence::plan_links::exchange(conn).map_err(database)?.is_none() {
        rows.retain(|row| row.job != crate::persistence::job_runs::BackgroundJob::PlanExchange);
    }
    let recent = crate::persistence::job_runs::job_run_history_that_changed(conn, RECENT_RUNS)
        .map_err(database)?;
    Ok(crate::FfiJobsListData {
        headline: crate::persistence::job_registry::FfiJobsHeadline::of(&rows),
        recent,
        rows,
        daily_limit: live.daily_limit,
        staged_history: staged_history_read(conn, allowance, left_today),
    })
}

/// Whether a phone health store is a connected source of the library.
fn health_store_connected(conn: &rusqlite::Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM library_sources
         WHERE kind IN ('health_connect', 'apple_health') AND removed_at IS NULL)",
        [],
        |row| row.get(0),
    )
}

/// The staged cut's history progress with the days the tracks still owed take
/// on `allowance`, after what is `left_today`. `None` when no cut is joining.
fn staged_history_read(
    conn: &rusqlite::Connection,
    allowance: crate::net::governor::Allowance,
    left_today: u32,
) -> Option<crate::FfiStagedHistory> {
    crate::persistence::cutover::pooled::staged_history(conn).map(|(done, total)| {
        crate::FfiStagedHistory {
            done,
            total,
            days_to_finish: crate::net::governor::days_to_draw(
                u64::from(total.saturating_sub(done)),
                allowance,
                left_today,
            ),
        }
    })
}

/// One job's page: its row as the list serves it, its progress with the
/// activity in hand and the engine's estimate of the time left, what limits it
/// and its last runs.
pub fn job_detail_data(
    conn: &rusqlite::Connection,
    job: crate::persistence::job_runs::BackgroundJob,
) -> Result<crate::FfiJobDetail, crate::error::VeloqError> {
    job_detail_data_under(
        conn,
        job,
        &crate::persistence::job_registry::LiveJobs::now(conn),
    )
}

/// One run of a job's history, opened from its page: start, finish, counts,
/// why it ended, what it left, what it touched by name and what failed. `None`
/// when the history no longer holds the run.
pub fn job_run_data(
    conn: &rusqlite::Connection,
    id: crate::WholeNumber,
) -> Result<Option<crate::FfiJobRunDetail>, crate::error::VeloqError> {
    crate::persistence::job_detail::job_run_detail(conn, id.0)
        .map_err(|error| crate::error::VeloqError::database(error.to_string()))
}

/// A later page of one group of a run, after the `offset` rows already shown:
/// fifty at most, empty once the group holds no more.
pub fn job_run_rows(
    conn: &rusqlite::Connection,
    id: crate::WholeNumber,
    role: crate::FfiRunRole,
    thing: crate::FfiRunThing,
    offset: u32,
) -> Result<Vec<crate::FfiRunRow>, crate::error::VeloqError> {
    crate::persistence::job_detail::job_run_rows(conn, id.0, role, thing, offset)
        .map_err(|error| crate::error::VeloqError::database(error.to_string()))
}

/// The job's runs older than the last one its page lists, newest first, a page
/// of twenty at most.
pub fn job_runs_before(
    conn: &rusqlite::Connection,
    job: crate::persistence::job_runs::BackgroundJob,
    before: &crate::FfiRunCursor,
) -> Result<Vec<crate::FfiJobDetailRun>, crate::error::VeloqError> {
    crate::persistence::job_detail::job_runs_before(conn, job, before)
        .map_err(|error| crate::error::VeloqError::database(error.to_string()))
}

/// The job's page with the jobs' process state as `live` holds it. Counts and
/// keyed lookups only, so the read runs the same statements on any library.
pub(crate) fn job_detail_data_under(
    conn: &rusqlite::Connection,
    job: crate::persistence::job_runs::BackgroundJob,
    live: &crate::persistence::job_registry::LiveJobs,
) -> Result<crate::FfiJobDetail, crate::error::VeloqError> {
    crate::persistence::job_detail::job_detail(conn, job, live)
        .map_err(|error| crate::error::VeloqError::database(error.to_string()))
}
