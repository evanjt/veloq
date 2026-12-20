//! Settings: key-value storage for user preferences.
//!
//! Consolidates AsyncStorage preferences into SQLite so a single database
//! backup captures the complete app state.

use std::collections::BTreeMap;

use rusqlite::{OptionalExtension, Result as SqlResult, params};
use serde::{Deserialize, Serialize};

use super::PersistentEngine;

/// Reserved setting keys owned by Rust internals. The double-underscore
/// prefix distinguishes them from user-facing preferences set via
/// `SettingsManager.set_setting`. TS code should treat these as opaque.
pub mod settings_keys {
    /// The rest between sets, in seconds, a new workout's exercises start
    /// with. Unset or zero means none.
    pub const STRENGTH_SET_REST: &str = "veloq-strength-set-rest";
    /// How a section's card is laid out: a JSON list of block ids, each shown or
    /// hidden, in the order they are drawn. Read through `screen_layout`.
    pub const LAYOUT_SECTION: &str = "veloq-layout-section";
    /// How the fitness tab's cards are laid out, in the same shape as
    /// [`LAYOUT_SECTION`].
    pub const LAYOUT_FITNESS: &str = "veloq-layout-fitness";
    /// How an activity's detail is laid out, lanes included, in the same shape
    /// as [`LAYOUT_SECTION`].
    pub const LAYOUT_ACTIVITY: &str = "veloq-layout-activity";
    /// How a route's detail is laid out, in the same shape as [`LAYOUT_SECTION`].
    pub const LAYOUT_ROUTE: &str = "veloq-layout-route";
    /// Which stats a feed card draws and in what order, in the same shape as
    /// [`LAYOUT_SECTION`].
    pub const LAYOUT_FEED_CARD: &str = "veloq-layout-feed-card";
    /// Which Insights categories the athlete hides, in the same shape as
    /// [`LAYOUT_SECTION`]. The engine ranks the cards whatever this holds.
    pub const LAYOUT_INSIGHTS: &str = "veloq-layout-insights";
    /// The sport families switched off for each Insights category that carries
    /// a sport, as JSON. Read through `insights_sport_filter`.
    pub const INSIGHTS_SPORT_FILTER: &str = "veloq-insights-sport-filter";
    /// What the feed's summary card shows: its hero, its sparkline and its
    /// supporting metrics, as JSON. Read through `summary_card_choice`.
    pub const SUMMARY_CARD: &str = "veloq-summary-card";
    /// The summary card as builds up to 0.4.0 stored it. Adopted into
    /// [`SUMMARY_CARD`] once and deleted.
    pub const LEGACY_SUMMARY_CARD: &str = "dashboard_summary_card";
    /// The purpose preset the athlete chose, by name. Absent until they choose
    /// one, and then the engine infers it from the library. Read through
    /// `screen_layout`.
    pub const PURPOSE: &str = "veloq-purpose";
    /// Whether a Garmin original no intervals.icu activity holds is uploaded
    /// to intervals.icu (`"true"`). Off unless the athlete switched it on.
    pub const GARMIN_UPLOAD: &str = "veloq-garmin-upload";
    /// The experimental choices the athlete made, as JSON written by the
    /// front end. Read through `experimental_chosen`, which holds the rule for
    /// what a choice needs from it.
    pub const EXPERIMENTAL: &str = "veloq-experimental";
    /// Whether a strength session's upload carries a plain-text summary of its
    /// sets in the description. On unless `"0"`.
    pub const STRENGTH_SUMMARY: &str = "veloq-strength-summary";
    /// Whether Veloq's own fitness, fatigue, form and ramp-rate figures are
    /// shown: the share of rides intervals.icu does not serve, and the fold of
    /// a library with no intervals.icu account. On unless `"0"`. Carried by a
    /// backup with the other settings.
    pub const USE_COMPUTED_FIGURES: &str = "veloq-use-computed-figures";
    /// Which best efforts the athlete has seen and which are new since, as
    /// JSON owned by `fitness::bests_seen`. Device-local: a backup does not
    /// carry it and `clear` removes it.
    pub const BEST_EFFORTS_SEEN: &str = "__best_efforts_seen";
    /// The first and last day, `YYYY-MM-DD`, of the recent fitness that moved
    /// from Veloq's own figures to intervals.icu's, written as `<first> <last>`
    /// and carried by every fitness read until the athlete acknowledges it.
    /// Device-local: a backup does not carry it and `clear` removes it.
    pub const FITNESS_SOURCE_CHANGE: &str = "__fitness_source_change";
    /// Prefix of one key per sport family (`cycling`, `run`, `swim`), valued
    /// `<day the step began>|<activity that announced it>`. A fitness
    /// milestone is announced once; the step stays pending until an activity
    /// carries it. Device-local: a backup does not carry it and `clear`
    /// removes it.
    pub const FITNESS_MILESTONE_ANNOUNCED_PREFIX: &str = "__fitness_milestone_announced:";
    /// Minimum match percentage threshold (f64 stored as decimal string).
    pub const MATCH_MIN_MATCH_PCT: &str = "__match_min_match_pct";
    /// Endpoint distance threshold in metres (f64 stored as decimal string).
    pub const MATCH_ENDPOINT_THRESHOLD: &str = "__match_endpoint_threshold";

    /// SectionConfig.proximity_threshold in metres (f64 stored as decimal string).
    pub const SECTION_PROXIMITY_THRESHOLD: &str = "__section_proximity_threshold";
    /// SectionConfig.min_section_length in metres (f64 stored as decimal string).
    pub const SECTION_MIN_LENGTH: &str = "__section_min_length";
    /// SectionConfig.min_activities (u32 stored as decimal string).
    pub const SECTION_MIN_ACTIVITIES: &str = "__section_min_activities";
    /// The WHOLE SectionConfig as a JSON blob. The individual keys above persist
    /// the strictness-slider fields; this captures every field so a restart
    /// restores the EXACT config that was last set. Without it the load path
    /// rebuilds `default()` + the three slider fields, and the TS launch re-apply
    /// (which spreads the current config and re-sets whatever it holds) then
    /// reads as a genuine change every boot, clearing the processed set and
    /// renumbering every section. Preferred by the loader; the individual keys remain as a
    /// pre-blob-install fallback.
    pub const SECTION_CONFIG_JSON: &str = "__section_config_json";

    /// Every row the section config is read from.
    pub const SECTION_CONFIG_KEYS: &[&str] = &[
        SECTION_PROXIMITY_THRESHOLD,
        SECTION_MIN_LENGTH,
        SECTION_MIN_ACTIVITIES,
        SECTION_CONFIG_JSON,
    ];

    /// Prefix of one key per sport type, valued with the epoch second an
    /// activity of that sport last left intervals.icu and was removed here.
    /// The curve sweep reads it as an arrival: the server's stored curves
    /// were drawn with that activity in them, and a removal only lowers the
    /// family's newest body, so nothing else would mark them stale.
    pub const CURVE_REMOVED_AT_PREFIX: &str = "__curve_removed_at:";

    /// Prefix of one key per activity that left intervals.icu and was kept
    /// for a section with no other member. Its departure has stamped its
    /// sport under `CURVE_REMOVED_AT_PREFIX` once, so a later census that
    /// finds it gone again, or the removal once the section can do without
    /// it, stamps nothing more. Deleted with the activity's rows.
    pub const CURVE_DEPARTED_PREFIX: &str = "__curve_departed:";

    /// The library holds the demo fixtures, written where they are loaded.
    /// Demo data belongs to no account, so a real sign-in clears it without
    /// asking and Try Demo keeps it. It describes the data, so a clear takes
    /// it with the library.
    pub const DEMO_LIBRARY: &str = "__demo_library";

    /// The library's own identity, a UUID minted at its first open. It names
    /// no source, so a library filled from files has one, and a source signed in later adopts the library rather than
    /// meeting a stranger's. A clear ends the library and mints another; a
    /// record backup leaves it out, so a restore keeps the id of the library
    /// it lands in.
    pub const LIBRARY_ID: &str = "__library_id";

    /// This library wrote the device-backup record zip, or the athlete has
    /// answered its offer. It describes the library, so a clear takes it.
    pub const PLATFORM_RECORD_ANSWERED: &str = "__platform_record_answered";

    /// The one-shot section redetect has been spent on this library. It
    /// describes the library, so a clear takes it and a record backup leaves it
    /// out: a restored library starts with it unset and is checked again.
    pub const SECTION_HEALTH_CHECK_DONE: &str = "__section_health_check_done";

    /// The field set the stored activity list bodies were fetched with. A
    /// build that asks for another set refetches every stored activity once
    /// and then writes its own here, so a field added to the request reaches
    /// rides already on the device and not only the ones the census still
    /// owes. It describes the bodies rather than the athlete, so a clear
    /// leaves it: an emptied library holds no body fetched with another set.
    pub const ACTIVITY_BODY_FIELDS: &str = "__activity_body_fields";

    /// Whether the athlete wants section detection at all. Absent means yes:
    /// the feature is on by default and an install that never touched the
    /// switch must not read as opted out.
    pub const DETECTION_ENABLED: &str = "__detection_enabled";

    /// Where the athlete lives, and how much of a track around it an export
    /// leaves behind. Absent or a zero radius means an export is exactly what
    /// it was before this existed.
    /// The thresholds and profile figures read out of the athlete's own
    /// activity files, as a dated list an earlier version kept. The open moves
    /// them into the `athlete_thresholds` table under the files source and
    /// removes the key.
    pub const FILE_THRESHOLDS: &str = "__file_thresholds";
    /// The thresholds and profile figures the athlete set by hand, by sport,
    /// as an earlier version kept them: undated. The open and a restore move
    /// them into the `athlete_thresholds` table and remove the key.
    pub const THRESHOLD_OVERRIDES: &str = "__threshold_overrides";

    pub const EXPORT_HOME_LAT: &str = "__export_home_lat";
    pub const EXPORT_HOME_LNG: &str = "__export_home_lng";
    /// That an export home was chosen, which a backup carries in place of the
    /// home itself. With a radius and no home stored, the export trim reads it
    /// and cuts both ends of every track by the radius until the athlete sets
    /// the home again or disregards it.
    pub const EXPORT_HOME_CHOSEN: &str = "__export_home_chosen";
    pub const EXPORT_PRIVACY_RADIUS_M: &str = "__export_privacy_radius_m";

    /// Whether a Garmin Personal key was connected, as earlier builds kept it.
    /// The Garmin row of `library_sources` holds it now: the migration moved
    /// it there, and a restore of a record backup those builds wrote turns it
    /// into that row, so a device without the key reads "Key needed".
    pub const GARMIN_CONNECTOR_ENABLED: &str = "__garmin_connector_enabled";

    /// The athlete's fitness model events as intervals.icu answers them, the
    /// dated fitness and fatigue days among them. One small list read whole,
    /// so it is a key rather than a table. It belongs to the athlete, so a
    /// clear takes it.
    pub const FITNESS_MODEL_EVENTS: &str = "__fitness_model_events";

    /// When the last sync finished, written by the app's sync health. It
    /// belongs to the library that synced, so a clear takes it.
    pub const SYNC_LAST_SUCCESS_AT: &str = "sync.last_success_at";

    /// How many activities the last download newly marked as held back by
    /// intervals.icu, as a decimal string. It belongs to the library that
    /// downloaded, so a clear takes it, and a backup does not carry it.
    pub const HELD_BACK_IN_LAST_DOWNLOAD: &str = "sync.held_back_in_last_download";

    /// The anchor of the last Apple Health page stored, and the first
    /// wellness day not yet read. Both name this install's place in the
    /// phone's health store, so they are left out of a backup and not placed
    /// by a restore, and the next read starts from the store's own history.
    pub const APPLE_HEALTH_ANCHOR: &str = "apple_health.anchor";
    pub const APPLE_HEALTH_WELLNESS_READ_FROM: &str = "apple_health.wellness_read_from";
    /// The changes token and the last stored session start of the Health
    /// Connect read, as JSON. It names this install's place in the phone's
    /// health store, so it is left out of a backup and not placed by a restore.
    pub const HEALTH_CONNECT_SYNC_STATE: &str = "health_connect_sync_state";
    /// The first wellness day Health Connect has not yet given. Left out of a
    /// backup as the sync state is, so a restored install reads again.
    pub const HEALTH_CONNECT_WELLNESS_READ_FROM: &str = "health_connect.wellness_read_from";

    /// The notification templates for the locale JavaScript last resolved,
    /// with the locale tag beside them, as one JSON blob. A push handler
    /// woken with the app killed formats from this: the crate holds no
    /// bundles of its own and there is no i18next in that process.
    ///
    /// One key rather than fifteen so a locale change is one write and can
    /// never leave half of one bundle beside half of another.
    pub const NOTIFICATION_TEMPLATES: &str = "__notification_templates";

    /// What the widget snapshot needs that only the app knows, as the JSON
    /// `widget_snapshot::FfiWidgetContext` reads: the translated words, the date
    /// names, the palette, the summary card settings and the recent sports. A
    /// push handler that writes the snapshot with no JavaScript composes from it.
    pub const WIDGET_CONTEXT: &str = "__widget_context";

    /// Bumped by a push handler that wrote to the database, and read by the
    /// foreground to tell whether its in-memory tiers still speak for the
    /// file.
    ///
    /// A counter rather than a flag: the foreground has to tell "nothing has
    /// happened" from "something happened and I have already taken it", and a
    /// flag someone has to clear races a second push arriving between the read
    /// and the clear. The bump is one `UPDATE`, so two processes cannot lose
    /// one another's.
    pub const EXTERNAL_WRITE_TOKEN: &str = "__external_write_token";

    /// The notification switch and its category flags, as JavaScript's
    /// preferences store persists them: one JSON row, `{enabled, categories:
    /// {sectionPr, fitnessMilestone}, ...}`. The key is the store's, at
    /// `src/features/settings/stores/NotificationPreferencesStore.ts`, since
    /// `setSetting` writes it here as well as to AsyncStorage. A push handler
    /// with no JavaScript reads the switch from this row.
    pub const NOTIFICATION_PREFERENCES: &str = "veloq-notification-preferences";

    /// The request budget the governor keeps: until when a refusal's
    /// cooldown holds (an RFC 3339 instant, empty for none), the budget day
    /// and the backfill requests admitted on it, this install's offset on the
    /// daily reset in seconds, and the cooldown ladder's rung. They describe
    /// the device's use of the shared limits rather than the library, so a
    /// clear leaves them.
    pub const REQUEST_BUDGET_COOLDOWN_UNTIL: &str = "__request_budget_cooldown_until";
    /// The end of the `Retry-After` the last refusal carried (an RFC 3339
    /// instant, empty for none).
    pub const REQUEST_BUDGET_ASKED_UNTIL: &str = "__request_budget_asked_until";
    pub const REQUEST_BUDGET_DAY: &str = "__request_budget_day";
    pub const REQUEST_BUDGET_BACKFILL_TODAY: &str = "__request_budget_backfill_today";
    pub const REQUEST_BUDGET_DAY_OFFSET: &str = "__request_budget_day_offset";
    pub const REQUEST_BUDGET_LADDER_STEP: &str = "__request_budget_ladder_step";
    /// The budget day that carries the upgrade share (a `YYYY-MM-DD` date,
    /// empty for none yet). Rows an earlier release wrote for a one-time burst
    /// are no longer read and are left where they are.
    pub const REQUEST_BUDGET_UPGRADE_DAY: &str = "__request_budget_upgrade_day";
    /// Whether the athlete lifted the backfill's day cap (`1`, else `0` or
    /// empty). It lifts nothing unless the held credential is a personal key.
    pub const REQUEST_BUDGET_BACKFILL_CAP_LIFTED: &str = "__request_budget_backfill_cap_lifted";
    /// Whether the athlete asked an upgrade's catch-up to draw at the install's
    /// own daily share (`1`, else `0` or empty).
    pub const REQUEST_BUDGET_CATCH_UP_FASTER: &str = "__request_budget_catch_up_faster";

    /// Until when Garmin's lane is held after a refusal (an RFC 3339 instant).
    /// It describes this device's use of Garmin rather than the library, so a
    /// clear leaves it and no backup carries it, and a background check in a
    /// process of its own reads it before it sends anything.
    pub const GARMIN_HOLD_UNTIL: &str = "__garmin_hold_until";
}

/// The request budget the settings rows hold, from any connection. `None`
/// when no day has been written, which is an install that has never sent a
/// backfill request; a value that will not parse reads as absent.
pub fn request_budget_from(
    conn: &rusqlite::Connection,
) -> SqlResult<Option<crate::net::governor::StoredBudget>> {
    let Some(day) = setting_from(conn, settings_keys::REQUEST_BUDGET_DAY)?
        .and_then(|raw| chrono::NaiveDate::parse_from_str(&raw, "%Y-%m-%d").ok())
    else {
        return Ok(None);
    };
    let number = |key: &str| -> SqlResult<u32> {
        Ok(setting_from(conn, key)?
            .and_then(|raw| raw.parse::<u32>().ok())
            .unwrap_or(0))
    };
    let cooldown_until = setting_from(conn, settings_keys::REQUEST_BUDGET_COOLDOWN_UNTIL)?
        .and_then(|raw| chrono::DateTime::parse_from_rfc3339(&raw).ok())
        .map(|at| at.with_timezone(&chrono::Utc));
    let asked_until = setting_from(conn, settings_keys::REQUEST_BUDGET_ASKED_UNTIL)?
        .and_then(|raw| chrono::DateTime::parse_from_rfc3339(&raw).ok())
        .map(|at| at.with_timezone(&chrono::Utc));
    let upgrade_day = setting_from(conn, settings_keys::REQUEST_BUDGET_UPGRADE_DAY)?
        .and_then(|raw| chrono::NaiveDate::parse_from_str(&raw, "%Y-%m-%d").ok());
    Ok(Some(crate::net::governor::StoredBudget {
        cooldown_until,
        asked_until,
        day,
        backfill_today: number(settings_keys::REQUEST_BUDGET_BACKFILL_TODAY)?,
        day_offset_secs: number(settings_keys::REQUEST_BUDGET_DAY_OFFSET)?,
        ladder_step: number(settings_keys::REQUEST_BUDGET_LADDER_STEP)?,
        upgrade_day,
        backfill_cap_lifted: setting_from(conn, settings_keys::REQUEST_BUDGET_BACKFILL_CAP_LIFTED)?
            .is_some_and(|raw| raw == "1"),
        catch_up_faster: setting_from(conn, settings_keys::REQUEST_BUDGET_CATCH_UP_FASTER)?
            .is_some_and(|raw| raw == "1"),
    }))
}

/// Write the request budget to the settings rows, every key in one
/// transaction, so another process never reads a cooldown beside the count of
/// another moment.
pub fn set_request_budget_on(
    conn: &rusqlite::Connection,
    stored: &crate::net::governor::StoredBudget,
) -> SqlResult<usize> {
    let pairs = [
        (
            settings_keys::REQUEST_BUDGET_COOLDOWN_UNTIL,
            stored
                .cooldown_until
                .map(|at| at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
                .unwrap_or_default(),
        ),
        (
            settings_keys::REQUEST_BUDGET_ASKED_UNTIL,
            stored
                .asked_until
                .map(|at| at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
                .unwrap_or_default(),
        ),
        (
            settings_keys::REQUEST_BUDGET_DAY,
            stored.day.format("%Y-%m-%d").to_string(),
        ),
        (
            settings_keys::REQUEST_BUDGET_BACKFILL_TODAY,
            stored.backfill_today.to_string(),
        ),
        (
            settings_keys::REQUEST_BUDGET_DAY_OFFSET,
            stored.day_offset_secs.to_string(),
        ),
        (
            settings_keys::REQUEST_BUDGET_LADDER_STEP,
            stored.ladder_step.to_string(),
        ),
        (
            settings_keys::REQUEST_BUDGET_UPGRADE_DAY,
            stored
                .upgrade_day
                .map(|day| day.format("%Y-%m-%d").to_string())
                .unwrap_or_default(),
        ),
        (
            settings_keys::REQUEST_BUDGET_BACKFILL_CAP_LIFTED,
            u8::from(stored.backfill_cap_lifted).to_string(),
        ),
        (
            settings_keys::REQUEST_BUDGET_CATCH_UP_FASTER,
            u8::from(stored.catch_up_faster).to_string(),
        ),
    ]
    .map(|(key, value)| (key.to_string(), value));
    set_settings_on(conn, &pairs)
}

/// The governor's budget kept in the settings rows, through the settings
/// write connection, so a request never waits on the engine lock to learn
/// whether it may go. With no library open it holds nothing, and the budget
/// runs on what it has in memory.
pub struct RequestBudgetRows;

impl crate::net::governor::BudgetStore for RequestBudgetRows {
    fn load(&self) -> Option<crate::net::governor::StoredBudget> {
        super::settings_conn::with_settings_conn(request_budget_from)?.unwrap_or_else(|e| {
            log::warn!("veloqrs: [budget] could not read the request budget: {e}");
            None
        })
    }

    fn save(&self, stored: &crate::net::governor::StoredBudget) {
        if let Some(Err(e)) =
            super::settings_conn::with_settings_conn(|conn| set_request_budget_on(conn, stored))
        {
            log::warn!("veloqrs: [budget] could not write the request budget: {e}");
        }
    }
}

/// Until when Garmin's lane is held, as the settings row keeps it. `None` when
/// no refusal has been kept or the row will not parse.
pub fn garmin_hold_from(
    conn: &rusqlite::Connection,
) -> SqlResult<Option<chrono::DateTime<chrono::Utc>>> {
    Ok(setting_from(conn, settings_keys::GARMIN_HOLD_UNTIL)?
        .and_then(|raw| chrono::DateTime::parse_from_rfc3339(&raw).ok())
        .map(|at| at.with_timezone(&chrono::Utc)))
}

/// Keep the end of Garmin's hold in the settings row.
pub fn set_garmin_hold_on(
    conn: &rusqlite::Connection,
    until: chrono::DateTime<chrono::Utc>,
) -> SqlResult<usize> {
    set_settings_on(
        conn,
        &[(
            settings_keys::GARMIN_HOLD_UNTIL.to_string(),
            until.to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        )],
    )
}

/// Garmin's hold kept in its settings row, through the settings write
/// connection, the way [`RequestBudgetRows`] keeps the request budget. With no
/// library open it holds nothing, and the lane runs on its hold in memory.
pub struct GarminHoldRow;

impl crate::net::governor::GarminHoldStore for GarminHoldRow {
    fn load(&self) -> Option<chrono::DateTime<chrono::Utc>> {
        super::settings_conn::with_settings_conn(garmin_hold_from)?.unwrap_or_else(|e| {
            log::warn!("veloqrs: [garmin] could not read the lane's hold: {e}");
            None
        })
    }

    fn save(&self, until: chrono::DateTime<chrono::Utc>) {
        if let Some(Err(e)) =
            super::settings_conn::with_settings_conn(|conn| set_garmin_hold_on(conn, until))
        {
            log::warn!("veloqrs: [garmin] could not keep the lane's hold: {e}");
        }
    }
}

/// What a push handler needs to write a sentence: the resolved templates for
/// one locale, keyed by their i18next path, and the tag they were resolved
/// for.
///
/// The templates interpolate `{{name}}`, `{{delta}}` and `{{count}}` and
/// nothing else, and no locale carries a plural variant of any of them, so
/// formatting one is a substitution rather than a locale rule.
///
/// Ordered, so the stored JSON is byte-stable for one bundle and the launch
/// that re-pushes what it pushed last time compares equal and writes nothing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NotificationTemplates {
    pub locale: String,
    pub templates: BTreeMap<String, String>,
}

/// The templates the last push left, read from whatever connection the caller
/// holds, so a screen or a push handler can take this off the engine's write
/// lock and through the read pool.
///
/// A stored blob that no longer parses reads as none, so a handler falls back
/// to its own wording rather than failing.
pub fn notification_templates_from(
    conn: &rusqlite::Connection,
) -> SqlResult<Option<NotificationTemplates>> {
    let json: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            params![settings_keys::NOTIFICATION_TEMPLATES],
            |row| row.get(0),
        )
        .optional()?;
    Ok(json.and_then(|json| serde_json::from_str(&json).ok()))
}

/// One setting from a connection that holds no engine lock, or `None` when
/// the row is absent.
pub fn setting_from(conn: &rusqlite::Connection, key: &str) -> SqlResult<Option<String>> {
    conn.query_row(
        "SELECT value FROM settings WHERE key = ?",
        params![key],
        |row| row.get(0),
    )
    .optional()
}

/// Whether the athlete chose the experimental `feature` in the
/// [`settings_keys::EXPERIMENTAL`] row.
///
/// A row written under a master switch holds `enabled` beside the choices, and
/// a choice made while that master was off never showed anything, so the row
/// counts only when `enabled` is `true` or absent. The front end folds the same
/// row in `experimentalFromStored`, and the contract test runs both readers on
/// one set of rows.
pub(crate) fn experimental_chosen(setting: Option<&str>, feature: &str) -> bool {
    let Some(row) = setting.and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
    else {
        return false;
    };
    if row
        .get("enabled")
        .is_some_and(|master| !matches!(master, serde_json::Value::Bool(true)))
    {
        return false;
    }
    row.get("features")
        .and_then(|features| features.get(feature))
        == Some(&serde_json::Value::Bool(true))
}

/// Whether section detection is switched on, from a connection that holds no
/// engine lock.
///
/// The switch used to live in TypeScript alone, so the engine kept cutting
/// the catalogue on every sync while the screens looked away.
/// Absent, unreadable or anything but "0" reads as on: the failure mode of
/// a lost setting has to be the feature working, not silently off.
pub fn detection_enabled_from(conn: &rusqlite::Connection) -> bool {
    !matches!(
        setting_from(conn, settings_keys::DETECTION_ENABLED)
            .ok()
            .flatten()
            .as_deref(),
        Some("0")
    )
}

/// Whether Route Matching is switched off, read through the pool so the
/// background work that asks never waits on the engine lock.
///
/// The one answer to which owed work a library runs on its own: with the
/// switch off the elevation backfill and the detector cutover do not run, so
/// nothing waits on them either. An engine that cannot answer reads as on,
/// like an absent row.
pub(crate) fn detection_switched_off() -> bool {
    matches!(crate::error::with_reader(detection_enabled_from), Ok(false))
}

/// Give the library on `conn` its own id when it has none, and leave one it
/// has. Every open calls it, so a library is named from its first open,
/// including one a build before this left behind.
pub(crate) fn mint_library_id(conn: &rusqlite::Connection) -> SqlResult<()> {
    let bytes: Vec<u8> = conn.query_row("SELECT randomblob(16)", [], |row| row.get(0))?;
    conn.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%s', 'now'))
         ON CONFLICT(key) DO NOTHING",
        params![settings_keys::LIBRARY_ID, uuid_v4(&bytes)],
    )?;
    Ok(())
}

/// A version 4 UUID from 16 random bytes, in its lower-case hyphenated form.
fn uuid_v4(random: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&random[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let mut id = String::with_capacity(36);
    for (index, byte) in bytes.iter().enumerate() {
        if matches!(index, 4 | 6 | 8 | 10) {
            id.push('-');
        }
        let _ = write!(id, "{byte:02x}");
    }
    id
}

/// Upsert several settings in one transaction on `conn`, skipping each pair
/// whose value is already stored. Returns how many were written.
///
/// The transaction is taken immediate. A deferred one reads first and then
/// asks to write, and under WAL a write another connection committed in
/// between makes that upgrade fail at once with the database locked, never
/// waiting out the busy timeout. The preference then never reached SQLite,
/// which is the copy the next launch reads.
pub fn set_settings_on(
    conn: &rusqlite::Connection,
    pairs: &[(String, String)],
) -> SqlResult<usize> {
    if pairs.is_empty() {
        return Ok(0);
    }
    let tx = crate::persistence::WriteTxn::begin(conn)?;
    let mut written = 0usize;
    {
        let mut read = tx.prepare("SELECT value FROM settings WHERE key = ?")?;
        let mut write = tx.prepare(
            "INSERT INTO settings (key, value, updated_at)
             VALUES (?, ?, strftime('%s', 'now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value,
                                            updated_at = excluded.updated_at",
        )?;
        for (key, value) in pairs {
            let stored: Option<String> =
                read.query_row(params![key], |row| row.get(0)).optional()?;
            if stored.as_deref() == Some(value.as_str()) {
                continue;
            }
            write.execute(params![key, value])?;
            written += 1;
        }
    }
    tx.commit()?;
    Ok(written)
}

/// Turn the export trim off and forget the home, held or only marked.
pub fn disregard_export_home_on(conn: &rusqlite::Connection) -> SqlResult<()> {
    for key in [
        settings_keys::EXPORT_HOME_CHOSEN,
        settings_keys::EXPORT_PRIVACY_RADIUS_M,
        settings_keys::EXPORT_HOME_LAT,
        settings_keys::EXPORT_HOME_LNG,
    ] {
        delete_setting_on(conn, key)?;
    }
    Ok(())
}

/// Delete one setting on `conn`.
pub fn delete_setting_on(conn: &rusqlite::Connection, key: &str) -> SqlResult<()> {
    conn.execute("DELETE FROM settings WHERE key = ?", params![key])?;
    Ok(())
}

/// The match config the settings rows hold, from a connection that holds no
/// engine lock. A missing or unparseable value keeps the default.
pub fn match_config_from(conn: &rusqlite::Connection) -> SqlResult<tracematch::MatchConfig> {
    let mut config = tracematch::MatchConfig::default();
    if let Some(raw) = setting_from(conn, settings_keys::MATCH_MIN_MATCH_PCT)?
        && let Ok(v) = raw.parse::<f64>()
    {
        config.min_match_percentage = v;
    }
    if let Some(raw) = setting_from(conn, settings_keys::MATCH_ENDPOINT_THRESHOLD)?
        && let Ok(v) = raw.parse::<f64>()
    {
        config.endpoint_threshold = v;
    }
    Ok(config)
}

/// The section config the settings rows hold, from a connection that holds no
/// engine lock. The whole-config blob restores every field, so the launch
/// re-apply of the same preset compares equal and no-ops. Installs written
/// before the blob existed, and a blob that does not parse, fall back to the
/// individual slider keys over the default.
pub fn section_config_from(conn: &rusqlite::Connection) -> SqlResult<tracematch::SectionConfig> {
    if let Some(json) = setting_from(conn, settings_keys::SECTION_CONFIG_JSON)? {
        match serde_json::from_str::<tracematch::SectionConfig>(&json) {
            Ok(config) => return Ok(config),
            Err(e) => log::warn!(
                "veloqrs: [section_config_from] config blob unparseable, falling back to slider keys: {}",
                e
            ),
        }
    }

    let mut config = tracematch::SectionConfig::default();
    if let Some(raw) = setting_from(conn, settings_keys::SECTION_PROXIMITY_THRESHOLD)?
        && let Ok(v) = raw.parse::<f64>()
    {
        config.proximity_threshold = v;
    }
    if let Some(raw) = setting_from(conn, settings_keys::SECTION_MIN_LENGTH)?
        && let Ok(v) = raw.parse::<f64>()
    {
        config.min_section_length = v;
    }
    if let Some(raw) = setting_from(conn, settings_keys::SECTION_MIN_ACTIVITIES)?
        && let Ok(v) = raw.parse::<u32>()
    {
        config.min_activities = v;
    }
    Ok(config)
}

/// The cached athlete profile JSON from a connection that holds no engine
/// lock, or `None` when none is cached or the read fails.
pub fn athlete_profile_from(conn: &rusqlite::Connection) -> Option<String> {
    conn.query_row(
        "SELECT data FROM athlete_profile WHERE id = 'current'",
        [],
        |row| row.get(0),
    )
    .ok()
}

/// The athlete's profile as the screens and the widget read it.
///
/// [`crate::persistence::profile::athlete_profile`] answers it resolved: the
/// name, sex and birth date the athlete set win, then the stored intervals.icu
/// body's, then the other sources'. Every other field is the body's, typed once
/// here. The body is stored as it arrived and carries far more. Each field is
/// read leniently: missing, `null` or of another type reads as absent and costs
/// the record nothing else.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct AthleteProfile {
    /// The intervals.icu athlete id, as `i123`. A number on the wire reads as its digits.
    pub id: Option<String>,
    pub name: Option<String>,
    /// Where `name` came from: `athlete` for the athlete's own, `profile` for
    /// the intervals.icu profile, else the source that gave it. Set on the
    /// record the engine answers, absent without a name and on the typed body.
    pub name_source: Option<crate::FfiThresholdSource>,
    /// The URL of the athlete's medium profile photo.
    pub profile_medium: Option<String>,
    /// `M` or `F`.
    pub sex: Option<String>,
    /// The athlete's birth date, `YYYY-MM-DD`.
    pub birth_date: Option<String>,
    /// The athlete's age in whole years on the day the profile is read, from
    /// `birth_date`. Absent without one.
    /// Unit: year.
    pub age_years: Option<u32>,
    /// `meters` or `feet`, the units the athlete chose on intervals.icu.
    pub measurement_preference: Option<String>,
    /// The unit system the athlete reads in, `metric` or `imperial`: the choice
    /// stored under `veloq-unit-preference`, else `measurement_preference`, else
    /// the device's. Set on the record the engine answers, absent on the typed
    /// body.
    pub unit_system: Option<String>,
    /// What decided `unit_system`: `athlete` (the choice), `intervals.icu` (the
    /// profile) or `device`.
    pub unit_system_source: Option<String>,
    /// Whether the athlete reads form as a share of fitness rather than as
    /// absolute TSB, from `icu_form_as_percent`. Absent on a body from before
    /// the setting existed.
    pub form_as_percent: Option<bool>,
    /// The athlete's weight in kilograms. The record the engine answers holds
    /// what the thresholds resolve: the athlete's own figure, then the body's
    /// `icu_weight`, else `weight`, then the files'. Absent unless positive.
    /// Unit: kilogram.
    pub weight_kg: Option<f64>,
    /// Where `weight_kg` came from. Set on the record the engine answers,
    /// absent without a weight and on the typed body.
    pub weight_source: Option<crate::FfiThresholdSource>,
    /// The athlete's resting heart rate, from `icu_resting_hr`. Absent unless
    /// positive.
    /// Unit: beat_per_minute.
    pub resting_hr: Option<f64>,
    /// `icu_garmin_sync_activities`: intervals.icu imports the athlete's Garmin
    /// activities itself.
    pub garmin_syncs_activities: Option<bool>,
    /// `icu_garmin_download_wellness`: intervals.icu pulls Garmin wellness.
    pub garmin_downloads_wellness: Option<bool>,
    /// `icu_garmin_upload_workouts`: intervals.icu sends planned workouts to Garmin.
    pub garmin_uploads_workouts: Option<bool>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct AthleteBody {
    #[serde(deserialize_with = "lenient_id")]
    id: Option<String>,
    #[serde(deserialize_with = "lenient")]
    name: Option<String>,
    #[serde(deserialize_with = "lenient")]
    profile_medium: Option<String>,
    #[serde(deserialize_with = "lenient")]
    sex: Option<String>,
    #[serde(deserialize_with = "lenient")]
    icu_date_of_birth: Option<String>,
    #[serde(deserialize_with = "lenient")]
    measurement_preference: Option<String>,
    #[serde(deserialize_with = "lenient")]
    icu_form_as_percent: Option<bool>,
    #[serde(deserialize_with = "lenient")]
    icu_weight: Option<f64>,
    #[serde(deserialize_with = "lenient")]
    weight: Option<f64>,
    #[serde(deserialize_with = "lenient")]
    icu_resting_hr: Option<f64>,
    #[serde(deserialize_with = "lenient")]
    icu_garmin_sync_activities: Option<bool>,
    #[serde(deserialize_with = "lenient")]
    icu_garmin_download_wellness: Option<bool>,
    #[serde(deserialize_with = "lenient")]
    icu_garmin_upload_workouts: Option<bool>,
}

fn lenient<'de, D, T>(d: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    let value = serde_json::Value::deserialize(d)?;
    Ok(serde_json::from_value(value).ok())
}

fn lenient_id<'de, D>(d: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(match serde_json::Value::deserialize(d)? {
        serde_json::Value::String(id) => Some(id),
        serde_json::Value::Number(id) => Some(id.to_string()),
        _ => None,
    })
}

impl From<AthleteBody> for AthleteProfile {
    fn from(body: AthleteBody) -> Self {
        let positive = |kg: Option<f64>| kg.filter(|kg| kg.is_finite() && *kg > 0.0);
        Self {
            id: body.id,
            name: body.name,
            name_source: None,
            profile_medium: body.profile_medium,
            sex: body.sex,
            birth_date: body
                .icu_date_of_birth
                .as_deref()
                .and_then(crate::persistence::profile::calendar_day),
            age_years: None,
            measurement_preference: body.measurement_preference,
            unit_system: None,
            unit_system_source: None,
            form_as_percent: body.icu_form_as_percent,
            weight_kg: positive(body.icu_weight).or(positive(body.weight)),
            weight_source: None,
            resting_hr: positive(body.icu_resting_hr),
            garmin_syncs_activities: body.icu_garmin_sync_activities,
            garmin_downloads_wellness: body.icu_garmin_download_wellness,
            garmin_uploads_workouts: body.icu_garmin_upload_workouts,
        }
    }
}

/// The settings row holding the athlete's choice of unit system: `auto`,
/// `metric` or `imperial`.
pub(crate) const UNIT_PREFERENCE_KEY: &str = "veloq-unit-preference";

/// The settings row holding the system of measurement the device reports,
/// `metric` or `imperial`, which only the platform knows and the front end
/// writes at launch.
pub(crate) const DEVICE_UNIT_SYSTEM_KEY: &str = "veloq-device-unit-system";

/// The unit system the athlete reads in and what decided it. The stored choice
/// when it is `metric` or `imperial`; on `auto` the stored intervals.icu
/// profile's `measurement_preference` (`feet` is imperial, any other value
/// metric); else the device's; with none of those, metric.
pub(crate) fn resolve_unit_system(conn: &rusqlite::Connection) -> (&'static str, &'static str) {
    let system = |value: &str| {
        if value == "imperial" {
            "imperial"
        } else {
            "metric"
        }
    };
    let choice = setting_from(conn, UNIT_PREFERENCE_KEY).ok().flatten();
    if let Some(choice @ ("metric" | "imperial")) = choice.as_deref() {
        return (system(choice), "athlete");
    }
    if let Some(preference) = intervals_profile(conn).and_then(|p| p.measurement_preference) {
        let system = if preference == "feet" {
            "imperial"
        } else {
            "metric"
        };
        return (system, "intervals.icu");
    }
    let device = setting_from(conn, DEVICE_UNIT_SYSTEM_KEY).ok().flatten();
    (system(device.as_deref().unwrap_or("metric")), "device")
}

/// The unit system the athlete reads in, `metric` or `imperial`, on any
/// connection.
pub(crate) fn unit_system_on(conn: &rusqlite::Connection) -> &'static str {
    resolve_unit_system(conn).0
}

/// The stored intervals.icu athlete body, typed, from a connection that holds
/// no engine lock. `None` when none is stored, the read fails, or the body is
/// not a JSON object, which the store keeps as given.
pub(crate) fn intervals_profile(conn: &rusqlite::Connection) -> Option<AthleteProfile> {
    let body = athlete_profile_from(conn)?;
    serde_json::from_str::<AthleteBody>(&body)
        .ok()
        .map(AthleteProfile::from)
}

impl PersistentEngine {
    /// Get a single setting by key.
    pub fn get_setting(&self, key: &str) -> SqlResult<Option<String>> {
        setting_from(&self.db, key)
    }

    /// Set a single setting (upsert).
    ///
    /// An unchanged value is not written, which is most calls: they come from a
    /// store persisting on launch what it just read.
    ///
    /// The commit is no longer what it costs. Measured on the test handset in release on
    /// a quiet machine, median of forty, three runs: a write that changes the
    /// value is 0.021 to 0.048 ms and the unchanged early return 0.005 to
    /// 0.012 ms. The same write against a rollback journal at `synchronous`
    /// FULL, on the same handset, is 2.9 to 9.5 ms with a p95 of 13.5, which is
    /// the two fsyncs this used to pay on the thread that asked.
    pub fn set_setting(&self, key: &str, value: &str) -> SqlResult<()> {
        let stored = self.get_setting(key)?;
        if stored.as_deref() == Some(value) {
            return Ok(());
        }
        let upsert = "INSERT INTO settings (key, value, updated_at)
             VALUES (?, ?, strftime('%s', 'now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at";
        self.db.execute(upsert, params![key, value])?;
        Ok(())
    }

    /// Upsert several settings in one transaction, skipping each pair whose
    /// value is already stored. Returns how many were written.
    ///
    /// One transaction per call, so a launch that changes six keys takes one
    /// commit and one lock hold rather than six (`set_setting` has the
    /// measured cost of a single write). Nothing is written when every pair
    /// is unchanged, so the common launch still takes no commit at all.
    pub fn set_settings(&self, pairs: &[(String, String)]) -> SqlResult<usize> {
        set_settings_on(&self.db, pairs)
    }

    /// Whether section detection is switched on, read from the connection the
    /// engine holds. [`detection_enabled_from`] is the same answer without
    /// the engine lock.
    pub fn detection_enabled(&self) -> bool {
        detection_enabled_from(&self.db)
    }

    /// Turn section detection on or off for this library.
    pub fn set_detection_enabled(&self, enabled: bool) -> SqlResult<()> {
        self.set_setting(
            settings_keys::DETECTION_ENABLED,
            if enabled { "1" } else { "0" },
        )
    }

    /// Store the notification templates JavaScript resolved for the locale it
    /// is running in, replacing whatever was held. Answers whether anything
    /// was written, which is false for the ordinary launch that re-pushes the
    /// bundle it pushed last time.
    ///
    /// An empty bundle is refused rather than stored: it would leave a handler
    /// holding a locale tag and no sentence to put an activity in, which is
    /// worse than holding the previous locale's.
    pub fn set_notification_templates(
        &self,
        locale: &str,
        templates: &[(String, String)],
    ) -> SqlResult<bool> {
        if templates.is_empty() {
            return Err(rusqlite::Error::InvalidParameterName(
                "notification templates: an empty bundle".to_string(),
            ));
        }
        let mut held = NotificationTemplates {
            locale: locale.to_string(),
            templates: templates.iter().cloned().collect(),
        };
        held.templates.insert(
            crate::notifications::RELEASE_KEY.to_string(),
            env!("CARGO_PKG_VERSION").to_string(),
        );
        let json = serde_json::to_string(&held)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        let before = self.get_setting(settings_keys::NOTIFICATION_TEMPLATES)?;
        if before.as_deref() == Some(json.as_str()) {
            return Ok(false);
        }
        self.set_setting(settings_keys::NOTIFICATION_TEMPLATES, &json)?;
        Ok(true)
    }

    /// Store the widget context the app resolved, replacing whatever was held.
    /// Answers whether anything was written, which is false for the ordinary
    /// refresh that hands over the context it handed over last time.
    pub fn set_widget_context(
        &self,
        ctx: &crate::widget_snapshot::FfiWidgetContext,
    ) -> SqlResult<bool> {
        let json = crate::widget_snapshot::context_row(ctx);
        if self.get_setting(settings_keys::WIDGET_CONTEXT)?.as_deref() == Some(json.as_str()) {
            return Ok(false);
        }
        self.set_setting(settings_keys::WIDGET_CONTEXT, &json)?;
        Ok(true)
    }

    /// The templates the last push left, or none on an install whose app has
    /// never started.
    pub fn notification_templates(&self) -> SqlResult<Option<NotificationTemplates>> {
        notification_templates_from(&self.db)
    }

    /// Delete a single setting.
    pub fn delete_setting(&self, key: &str) -> SqlResult<()> {
        delete_setting_on(&self.db, key)
    }

    /// Apply persisted match-strictness overrides to the in-memory `match_config`.
    /// Called from `load()` so a fresh engine instance reflects the user's last
    /// chosen strictness without any TS round-trip.
    pub(crate) fn load_match_strictness_from_settings(&mut self) -> SqlResult<()> {
        self.match_config = match_config_from(&self.db)?;
        Ok(())
    }

    /// Mirror of `load_match_strictness_from_settings` for `section_config`.
    pub(crate) fn load_section_config_from_settings(&mut self) -> SqlResult<()> {
        self.section_config = section_config_from(&self.db)?;
        Ok(())
    }

    /// Whether the section config is fixed at the validated default because
    /// the detector cutover is still owed. Every writer of it asks this: the
    /// setter refuses, and a record restore leaves its keys alone, so the flip
    /// has no athlete value to replace and report as the upgrade's reset.
    pub(crate) fn section_config_held(&self) -> bool {
        self.cutover_is_owed()
    }

    /// Whether a settings row under `key` is one the section config is read
    /// from and so is held while [`Self::section_config_held`].
    pub(crate) fn is_held_section_config_key(&self, key: &str) -> bool {
        settings_keys::SECTION_CONFIG_KEYS.contains(&key) && self.section_config_held()
    }

    /// Put into effect the configs the settings rows hold after something
    /// other than their setters wrote them, as those setters would: a changed
    /// section config re-detects the library and a changed strictness
    /// regroups it. Equal configs change nothing.
    pub(crate) fn adopt_stored_detection_configs(&mut self) -> SqlResult<()> {
        let section = section_config_from(&self.db)?;
        if section != self.section_config && !self.section_config_held() {
            self.adopt_section_config(section);
        }
        let matching = match_config_from(&self.db)?;
        self.adopt_match_strictness(matching.min_match_percentage, matching.endpoint_threshold);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::garmin_account::record_name;
    use crate::net::governor::StoredBudget;
    use crate::persistence::library_sources::{self, FfiSourceKind, FfiSourceScheme};
    use crate::persistence::profile::{
        FfiProfileField, FfiProfileFieldEntry, athlete_profile, athlete_profile_on,
        athlete_profile_or_units, profile_fields, set_profile_field,
    };

    fn at(rfc3339: &str) -> chrono::DateTime<chrono::Utc> {
        chrono::DateTime::parse_from_rfc3339(rfc3339)
            .unwrap()
            .with_timezone(&chrono::Utc)
    }

    /// Expected behaviour: what one process writes, a relaunch or another
    /// process reads back exactly, and a cleared cooldown reads as none.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_request_budget_round_trips_through_the_settings_rows() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("budget.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        assert_eq!(request_budget_from(&engine.db).unwrap(), None);

        let held = StoredBudget {
            cooldown_until: Some(at("2026-03-04T10:10:00Z")),
            asked_until: Some(at("2026-03-04T10:08:00Z")),
            day: chrono::NaiveDate::from_ymd_opt(2026, 3, 4).unwrap(),
            backfill_today: 412,
            day_offset_secs: 1_234,
            ladder_step: 2,
            upgrade_day: chrono::NaiveDate::from_ymd_opt(2026, 3, 3),
            backfill_cap_lifted: true,
            catch_up_faster: true,
        };
        assert_eq!(set_request_budget_on(&engine.db, &held).unwrap(), 9);
        drop(engine);

        let reopened = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        assert_eq!(request_budget_from(&reopened.db).unwrap(), Some(held));
        assert_eq!(
            set_request_budget_on(&reopened.db, &held).unwrap(),
            0,
            "an unchanged budget writes nothing"
        );

        let cleared = StoredBudget {
            cooldown_until: None,
            asked_until: None,
            backfill_today: 413,
            backfill_cap_lifted: false,
            catch_up_faster: false,
            ..held
        };
        assert_eq!(set_request_budget_on(&reopened.db, &cleared).unwrap(), 5);
        assert_eq!(request_budget_from(&reopened.db).unwrap(), Some(cleared));
    }

    /// Scenario: Garmin refuses a request and holds its lane, and the library
    /// is opened again by another process.
    ///
    /// Expected behaviour: the hold's end reads back to the second, and a row
    /// that will not parse reads as no hold.
    #[test]
    fn the_garmin_hold_outlives_the_process_that_wrote_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("garmin-hold.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        assert_eq!(garmin_hold_from(&engine.db).unwrap(), None);
        let until = chrono::DateTime::parse_from_rfc3339("2026-10-25T13:00:00Z")
            .unwrap()
            .with_timezone(&chrono::Utc);
        set_garmin_hold_on(&engine.db, until).unwrap();
        drop(engine);

        let reopened = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        assert_eq!(garmin_hold_from(&reopened.db).unwrap(), Some(until));
        reopened
            .set_setting(settings_keys::GARMIN_HOLD_UNTIL, "later")
            .unwrap();
        assert_eq!(garmin_hold_from(&reopened.db).unwrap(), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_request_budget_value_that_will_not_parse_reads_as_absent() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("budget.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        engine
            .set_setting(settings_keys::REQUEST_BUDGET_DAY, "yesterday")
            .unwrap();
        assert_eq!(request_budget_from(&engine.db).unwrap(), None);

        engine
            .set_setting(settings_keys::REQUEST_BUDGET_DAY, "2026-03-04")
            .unwrap();
        engine
            .set_setting(settings_keys::REQUEST_BUDGET_COOLDOWN_UNTIL, "soon")
            .unwrap();
        engine
            .set_setting(settings_keys::REQUEST_BUDGET_BACKFILL_TODAY, "-4")
            .unwrap();
        let read = request_budget_from(&engine.db).unwrap().unwrap();
        assert_eq!(read.cooldown_until, None);
        assert_eq!(read.backfill_today, 0);
    }

    fn engine_holding_profile(body: &str) -> (tempfile::TempDir, PersistentEngine) {
        let dir = tempfile::tempdir().unwrap();
        let engine =
            PersistentEngine::new(dir.path().join("profile.db").to_str().unwrap()).unwrap();
        engine.set_athlete_profile(body).unwrap();
        (dir, engine)
    }

    /// Expected behaviour: the fields the screens and the widget read come
    /// off the stored body typed, the weight from `icu_weight` when the body
    /// leaves `weight` null, which is how the athlete endpoint sends it.
    #[test]
    fn the_stored_athlete_body_reads_into_a_typed_profile() {
        let (_dir, engine) = engine_holding_profile(
            r#"{"id":"i1","name":"Test Rider","profile_medium":"https://example.test/a.png","sex":"F","measurement_preference":"feet","icu_form_as_percent":true,"weight":null,"icu_weight":78.9,"sportSettings":[]}"#,
        );
        let profile = athlete_profile(&engine.db).expect("a stored profile");
        assert_eq!(
            profile,
            AthleteProfile {
                id: Some("i1".into()),
                name: Some("Test Rider".into()),
                name_source: Some(crate::FfiThresholdSource::Profile),
                profile_medium: Some("https://example.test/a.png".into()),
                sex: Some("F".into()),
                measurement_preference: Some("feet".into()),
                form_as_percent: Some(true),
                weight_kg: Some(78.9),
                weight_source: Some(crate::FfiThresholdSource::Profile),
                unit_system: Some("imperial".into()),
                unit_system_source: Some("intervals.icu".into()),
                ..AthleteProfile::default()
            }
        );
    }

    /// Scenario: the athlete's intervals.icu body says feet and the device is metric.
    ///
    /// Expected behaviour: on `auto` the profile decides and the record says so;
    /// a stated choice wins; with no body the device answers; with nothing, metric.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_unit_system_resolves_from_the_choice_then_the_profile_then_the_device() {
        let (_dir, engine) = engine_holding_profile(r#"{"measurement_preference":"feet"}"#);
        engine
            .set_setting(DEVICE_UNIT_SYSTEM_KEY, "metric")
            .unwrap();
        engine.set_setting(UNIT_PREFERENCE_KEY, "auto").unwrap();
        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(profile.unit_system.as_deref(), Some("imperial"));
        assert_eq!(profile.unit_system_source.as_deref(), Some("intervals.icu"));
        assert_eq!(unit_system_on(&engine.db), "imperial");

        engine.set_setting(UNIT_PREFERENCE_KEY, "metric").unwrap();
        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(profile.unit_system.as_deref(), Some("metric"));
        assert_eq!(profile.unit_system_source.as_deref(), Some("athlete"));
        assert_eq!(unit_system_on(&engine.db), "metric");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn without_a_profile_body_the_device_answers_and_then_metric() {
        let dir = tempfile::tempdir().unwrap();
        let engine = PersistentEngine::new(dir.path().join("unit.db").to_str().unwrap()).unwrap();
        assert_eq!(resolve_unit_system(&engine.db), ("metric", "device"));
        engine
            .set_setting(DEVICE_UNIT_SYSTEM_KEY, "imperial")
            .unwrap();
        assert_eq!(resolve_unit_system(&engine.db), ("imperial", "device"));
        assert_eq!(unit_system_on(&engine.db), "imperial");
    }

    /// Expected behaviour: a body that names no unit leaves the device to decide.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_body_without_a_measurement_preference_leaves_the_device_to_decide() {
        let (_dir, engine) = engine_holding_profile(r#"{"name":"Test Rider"}"#);
        engine
            .set_setting(DEVICE_UNIT_SYSTEM_KEY, "imperial")
            .unwrap();
        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(profile.unit_system.as_deref(), Some("imperial"));
        assert_eq!(profile.unit_system_source.as_deref(), Some("device"));
    }

    /// Expected behaviour: the three Garmin switches read as the athlete set
    /// them, and an absent or mistyped one reads as unknown rather than off.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_garmin_switches_read_as_set_and_unknown_when_absent() {
        let (_dir, engine) = engine_holding_profile(
            r#"{"icu_garmin_sync_activities":true,"icu_garmin_download_wellness":false,"icu_garmin_upload_workouts":"yes"}"#,
        );
        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(profile.garmin_syncs_activities, Some(true));
        assert_eq!(profile.garmin_downloads_wellness, Some(false));
        assert_eq!(profile.garmin_uploads_workouts, None);
    }

    /// Expected behaviour: the Garmin switches describe the intervals.icu
    /// account, so once that source is removed they read as unknown while the
    /// stored body still holds them. Connecting it again restores them.
    #[test]
    fn the_garmin_switches_read_unknown_while_the_intervals_source_is_removed() {
        let (_dir, engine) = engine_holding_profile(
            r#"{"name":"Test Rider","icu_garmin_sync_activities":true,"icu_garmin_download_wellness":false,"icu_garmin_upload_workouts":true}"#,
        );
        library_sources::add(
            &engine.db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::ApiKey),
            None,
            1,
        )
        .unwrap();
        library_sources::remove_source(&engine.db, FfiSourceKind::Intervals, 2).unwrap();

        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(profile.garmin_syncs_activities, None);
        assert_eq!(profile.garmin_downloads_wellness, None);
        assert_eq!(profile.garmin_uploads_workouts, None);
        assert_eq!(profile.name.as_deref(), Some("Test Rider"));

        library_sources::add(
            &engine.db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::ApiKey),
            None,
            3,
        )
        .unwrap();
        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(profile.garmin_syncs_activities, Some(true));
        assert_eq!(profile.garmin_downloads_wellness, Some(false));
        assert_eq!(profile.garmin_uploads_workouts, Some(true));
    }

    /// Expected behaviour: a library with a body and no intervals.icu source
    /// row, as an upgraded library reads before its first credential push,
    /// keeps the switches the body holds.
    #[test]
    fn the_garmin_switches_hold_for_a_body_with_no_intervals_source_row() {
        let (_dir, engine) = engine_holding_profile(r#"{"icu_garmin_sync_activities":true}"#);
        assert_eq!(
            athlete_profile(&engine.db).unwrap().garmin_syncs_activities,
            Some(true)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_athlete_body_reads_as_a_profile_of_absent_fields() {
        let (_dir, engine) = engine_holding_profile("{}");
        assert_eq!(
            athlete_profile(&engine.db),
            Some(AthleteProfile {
                unit_system: Some("metric".into()),
                unit_system_source: Some("device".into()),
                ..AthleteProfile::default()
            })
        );
    }

    /// Expected behaviour: a field of an unexpected type reads as absent and
    /// costs the record nothing else, and an id sent as a number still names
    /// the athlete.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_field_of_another_shape_reads_as_absent_without_losing_the_rest() {
        let (_dir, engine) = engine_holding_profile(
            r#"{"id":42,"name":7,"sex":"M","measurement_preference":null,"icu_form_as_percent":"yes","icu_weight":"heavy","weight":81.5}"#,
        );
        let profile = athlete_profile(&engine.db).expect("a stored profile");
        assert_eq!(
            profile,
            AthleteProfile {
                id: Some("42".into()),
                sex: Some("M".into()),
                weight_kg: Some(81.5),
                weight_source: Some(crate::FfiThresholdSource::Profile),
                unit_system: Some("metric".into()),
                unit_system_source: Some("device".into()),
                ..AthleteProfile::default()
            }
        );
    }

    #[test]
    fn the_intervals_weight_is_read_before_the_plain_one() {
        let (_dir, engine) = engine_holding_profile(r#"{"icu_weight":90,"weight":82}"#);
        assert_eq!(athlete_profile(&engine.db).unwrap().weight_kg, Some(90.0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_weight_the_athlete_set_reaches_the_profile_with_and_without_a_body() {
        let (_dir, engine) = empty_engine();
        crate::persistence::fitness::sport_settings::set_threshold_override(
            &engine.db,
            "Ride",
            crate::persistence::fitness::sport_settings::ThresholdField::WeightKg,
            Some(79.0),
            None,
        )
        .unwrap();
        assert_eq!(athlete_profile(&engine.db).unwrap().weight_kg, Some(79.0));

        engine
            .set_athlete_profile(r#"{"icu_weight":68.5,"icu_resting_hr":48}"#)
            .unwrap();
        let held = athlete_profile(&engine.db).unwrap();
        assert_eq!((held.weight_kg, held.resting_hr), (Some(79.0), Some(48.0)));
    }

    #[test]
    fn a_weight_that_is_not_positive_reads_as_absent() {
        let (_dir, engine) = engine_holding_profile(r#"{"icu_weight":0,"weight":-3}"#);
        assert_eq!(athlete_profile(&engine.db).unwrap().weight_kg, None);
    }

    fn empty_engine() -> (tempfile::TempDir, PersistentEngine) {
        let dir = tempfile::tempdir().unwrap();
        let engine =
            PersistentEngine::new(dir.path().join("profile.db").to_str().unwrap()).unwrap();
        (dir, engine)
    }

    fn day(ymd: &str) -> chrono::NaiveDate {
        chrono::NaiveDate::parse_from_str(ymd, "%Y-%m-%d").unwrap()
    }

    const TODAY: &str = "2026-06-01";

    fn set(engine: &PersistentEngine, field: FfiProfileField, value: Option<&str>) {
        set_profile_field(&engine.db, field, value, day(TODAY), 1_700_000_000).unwrap();
    }

    fn entry(engine: &PersistentEngine, field: FfiProfileField) -> FfiProfileFieldEntry {
        profile_fields(&engine.db)
            .into_iter()
            .find(|entry| entry.field == field)
            .expect("every field is answered")
    }

    /// Expected behaviour: a library that never fetched intervals.icu still
    /// has a profile once the athlete names themselves, and the editor reads
    /// the name as the athlete's own.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_name_the_athlete_set_makes_a_profile_without_an_intervals_body() {
        let (_dir, engine) = empty_engine();
        set(&engine, FfiProfileField::Name, Some("Ada"));

        let profile = athlete_profile(&engine.db).expect("a profile from the athlete's name");
        assert_eq!(profile.name.as_deref(), Some("Ada"));
        assert_eq!(profile.id, None, "the id stays the intervals.icu id");
        let name = entry(&engine, FfiProfileField::Name);
        assert_eq!(name.athlete_value.as_deref(), Some("Ada"));
        assert_eq!(name.sourced_value, None);
        assert_eq!(name.sourced_from, None);
    }

    /// Expected behaviour: the profile names where its name and weight came
    /// from, and a library with nothing still says the device decided the units.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_profile_names_the_origin_of_each_value_it_shows() {
        let (_dir, engine) = engine_holding_profile(r#"{"name":"Bea","icu_weight":70}"#);
        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(
            profile.name_source,
            Some(crate::FfiThresholdSource::Profile)
        );
        assert_eq!(
            profile.weight_source,
            Some(crate::FfiThresholdSource::Profile)
        );

        set(&engine, FfiProfileField::Name, Some("Ada"));
        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(
            profile.name_source,
            Some(crate::FfiThresholdSource::Athlete)
        );

        let (_dir, engine) = empty_engine();
        assert_eq!(athlete_profile(&engine.db), None);
        let units = athlete_profile_or_units(&engine.db);
        assert_eq!(units.unit_system_source.as_deref(), Some("device"));
        assert_eq!((units.name_source, units.weight_source), (None, None));
    }

    /// Expected behaviour: the athlete's name answers over intervals.icu's,
    /// and clearing it gives intervals.icu's back, named as its source.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_athletes_name_wins_over_the_intervals_body_and_a_clear_restores_it() {
        let (_dir, engine) = engine_holding_profile(r#"{"id":"i9","name":"Bea","sex":"F"}"#);
        set(&engine, FfiProfileField::Name, Some("Ada"));
        assert_eq!(
            athlete_profile(&engine.db).unwrap().name.as_deref(),
            Some("Ada")
        );
        let name = entry(&engine, FfiProfileField::Name);
        assert_eq!(name.athlete_value.as_deref(), Some("Ada"));
        assert_eq!(name.sourced_value.as_deref(), Some("Bea"));
        assert_eq!(name.sourced_from, Some(FfiSourceKind::Intervals));

        set(&engine, FfiProfileField::Name, None);
        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(profile.name.as_deref(), Some("Bea"));
        assert_eq!(profile.sex.as_deref(), Some("F"));
        let name = entry(&engine, FfiProfileField::Name);
        assert_eq!(name.athlete_value, None);
        assert_eq!(name.sourced_value.as_deref(), Some("Bea"));
        assert_eq!(name.sourced_from, Some(FfiSourceKind::Intervals));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_intervals_birth_date_is_read_from_the_body() {
        let (_dir, engine) = engine_holding_profile(r#"{"icu_date_of_birth":"1990-05-01"}"#);
        assert_eq!(
            athlete_profile(&engine.db).unwrap().birth_date.as_deref(),
            Some("1990-05-01")
        );
        assert_eq!(
            entry(&engine, FfiProfileField::BirthDate).sourced_from,
            Some(FfiSourceKind::Intervals)
        );
    }

    /// Expected behaviour: the profile answers the athlete's age in whole years
    /// on the day it is read, a birthday counting from its own day, and answers
    /// none for a birth date after that day.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_profile_answers_the_age_on_the_day_it_is_read() {
        let (_dir, engine) = engine_holding_profile(r#"{"icu_date_of_birth":"1990-05-01"}"#);
        let age_on = |today: &str| {
            athlete_profile_on(&engine.db, day(today))
                .unwrap()
                .age_years
        };
        assert_eq!(age_on("2026-12-14"), Some(36));
        assert_eq!(age_on("2026-05-01"), Some(36));
        assert_eq!(age_on("2026-04-30"), Some(35));
        assert_eq!(age_on("1990-04-30"), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_age_follows_the_birth_date_the_athlete_set() {
        let (_dir, engine) = empty_engine();
        set(&engine, FfiProfileField::BirthDate, Some("1990-05-01"));
        assert_eq!(
            athlete_profile_on(&engine.db, day("2026-12-14"))
                .unwrap()
                .age_years,
            Some(36)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn no_birth_date_answers_no_age() {
        let (_dir, engine) = engine_holding_profile(r#"{"id":"i1","icu_date_of_birth":null}"#);
        assert_eq!(
            athlete_profile_on(&engine.db, day(TODAY))
                .unwrap()
                .age_years,
            None
        );
    }

    /// Expected behaviour: a field nobody supplied reads as absent, and a
    /// birth date that is not a calendar day reads as absent rather than
    /// passed on.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_absent_or_malformed_intervals_birth_date_reads_as_absent() {
        for body in [
            r#"{"icu_date_of_birth":null}"#,
            r#"{"icu_date_of_birth":"May 1990"}"#,
            r#"{"icu_date_of_birth":"1990-02-30"}"#,
            r#"{"icu_date_of_birth":19900501}"#,
        ] {
            let (_dir, engine) = engine_holding_profile(body);
            assert_eq!(
                athlete_profile(&engine.db).unwrap().birth_date,
                None,
                "{body}"
            );
        }
    }

    /// Expected behaviour: a sex other than `M` or `F`, a birth date after
    /// today and one that is not a date are refused, and nothing is written,
    /// so the value the athlete had before still answers.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sex_or_birth_date_outside_the_rules_is_refused_and_writes_nothing() {
        let (_dir, engine) = empty_engine();
        let refused = |field: FfiProfileField, value: &str| {
            set_profile_field(&engine.db, field, Some(value), day(TODAY), 1)
                .expect_err(&format!("{value} is refused"));
        };
        refused(FfiProfileField::Sex, "X");
        refused(FfiProfileField::Sex, "");
        refused(FfiProfileField::BirthDate, "2026-06-02");
        refused(FfiProfileField::BirthDate, "1 May 1990");
        refused(FfiProfileField::Name, "   ");
        let rows: i64 = engine
            .db
            .query_row("SELECT count(*) FROM profile_values", [], |row| row.get(0))
            .unwrap();
        assert_eq!(rows, 0);
        assert_eq!(athlete_profile(&engine.db), None);

        set(&engine, FfiProfileField::BirthDate, Some(TODAY));
        set(&engine, FfiProfileField::Sex, Some("M"));
        refused(FfiProfileField::Sex, "X");
        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(profile.sex.as_deref(), Some("M"));
        assert_eq!(profile.birth_date.as_deref(), Some(TODAY));
    }

    /// Expected behaviour: with no athlete value and no intervals.icu body, a
    /// field answers from Garmin before a file, and a source this build does
    /// not rank answers nothing over them.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn without_the_athlete_or_intervals_garmin_answers_before_a_file() {
        let (_dir, engine) = empty_engine();
        engine
            .db
            .execute_batch(
                "INSERT INTO profile_values (source, field, value, seen_at) VALUES
                     ('files', 'name', 'From a file', 1),
                     ('garmin', 'name', 'From Garmin', 2),
                     ('files', 'sex', 'F', 3);",
            )
            .unwrap();
        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(profile.name.as_deref(), Some("From Garmin"));
        assert_eq!(profile.sex.as_deref(), Some("F"));
        assert_eq!(
            entry(&engine, FfiProfileField::Sex).sourced_from,
            Some(FfiSourceKind::Files)
        );
    }

    fn garmin_account(name: &str) -> crate::net::garmin_account::GarminAccount {
        crate::net::garmin_account::GarminAccount {
            display_name: Some(name.into()),
            account_id: None,
        }
    }

    fn connect_garmin(engine: &PersistentEngine) {
        library_sources::add(
            &engine.db,
            FfiSourceKind::Garmin,
            Some(FfiSourceScheme::PersonalKey),
            None,
            1,
        )
        .unwrap();
    }

    /// Expected behaviour: a library with no intervals.icu body and a
    /// connected Garmin source is named by the name Garmin's account carries,
    /// the editor reads it as Garmin's, and a later read replaces it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_garmin_account_name_makes_the_profile_without_an_intervals_body() {
        let (_dir, engine) = empty_engine();
        connect_garmin(&engine);

        let written = record_name(&engine.db, &garmin_account("Invented Athlete"), 2).unwrap();
        assert!(written);
        let profile = athlete_profile(&engine.db).expect("a profile from the Garmin name");
        assert_eq!(profile.name.as_deref(), Some("Invented Athlete"));
        let name = entry(&engine, FfiProfileField::Name);
        assert_eq!(name.athlete_value, None);
        assert_eq!(name.sourced_from, Some(FfiSourceKind::Garmin));

        record_name(&engine.db, &garmin_account("Invented Athlete Two"), 3).unwrap();
        assert_eq!(
            athlete_profile(&engine.db).unwrap().name.as_deref(),
            Some("Invented Athlete Two")
        );
    }

    /// Expected behaviour: the intervals.icu name answers over Garmin's, and
    /// the name the athlete set answers over both.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_intervals_and_the_athletes_names_win_over_the_garmin_name() {
        let (_dir, engine) = engine_holding_profile(r#"{"id":"i9","name":"Bea"}"#);
        connect_garmin(&engine);

        record_name(&engine.db, &garmin_account("Invented Athlete"), 2).unwrap();
        assert_eq!(
            athlete_profile(&engine.db).unwrap().name.as_deref(),
            Some("Bea")
        );
        assert_eq!(
            entry(&engine, FfiProfileField::Name).sourced_from,
            Some(FfiSourceKind::Intervals)
        );

        set(&engine, FfiProfileField::Name, Some("Ada"));
        assert_eq!(
            athlete_profile(&engine.db).unwrap().name.as_deref(),
            Some("Ada")
        );
    }

    /// Expected behaviour: a blank name writes nothing, and nothing is written
    /// while the Garmin source is not connected, so a removed source's name
    /// cannot come back from a read that was in flight.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_garmin_name_is_not_written_when_blank_or_when_the_source_is_off() {
        let (_dir, engine) = empty_engine();
        assert!(!record_name(&engine.db, &garmin_account("Invented Athlete"), 2).unwrap());
        assert_eq!(athlete_profile(&engine.db), None);

        connect_garmin(&engine);
        assert!(!record_name(&engine.db, &garmin_account("   "), 2).unwrap());
        assert_eq!(athlete_profile(&engine.db), None);
    }

    /// Expected behaviour: the athlete's values travel in a record backup and
    /// come back on a fresh library, where they answer the profile.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_record_backup_carries_the_athletes_profile_values() {
        let (_dir, engine) = empty_engine();
        set(&engine, FfiProfileField::Name, Some("Ada"));
        set(&engine, FfiProfileField::BirthDate, Some("1990-05-01"));
        let payload =
            crate::persistence::record_backup::collect_record_payload(&engine.db).unwrap();
        let json = serde_json::to_string(&payload).unwrap();

        let (_fresh_dir, mut fresh) = empty_engine();
        let result = fresh.restore_record_json(&json).unwrap();
        assert_eq!(result.unplaced, 0);
        let profile = athlete_profile(&fresh.db).expect("the restored profile");
        assert_eq!(profile.name.as_deref(), Some("Ada"));
        assert_eq!(profile.birth_date.as_deref(), Some("1990-05-01"));
        assert_eq!(
            entry(&fresh, FfiProfileField::Name)
                .athlete_value
                .as_deref(),
            Some("Ada")
        );
    }

    fn file_at(ymd: &str, sex: Option<char>, age: Option<u8>) -> (i64, crate::fit::FitThresholds) {
        let at = day(ymd).and_hms_opt(8, 0, 0).unwrap().and_utc().timestamp();
        let found = crate::fit::FitThresholds {
            sex,
            age_years: age,
            ..Default::default()
        };
        (at, found)
    }

    fn keep(engine: &PersistentEngine, ymd: &str, sex: Option<char>, age: Option<u8>) {
        let (at, found) = file_at(ymd, sex, age);
        crate::persistence::fitness::sport_settings::record_file_thresholds(
            &engine.db, "Ride", at, &found,
        )
        .unwrap();
    }

    /// Scenario: a library holds only files, and a ride written at 34 by a
    /// female athlete is ingested.
    ///
    /// Expected behaviour: the profile answers sex `F` from the files source
    /// and a birth date on the first of July whose age on the ride's date is
    /// 34.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_fills_the_profiles_sex_and_an_approximate_birth_date() {
        let (_dir, engine) = empty_engine();
        keep(&engine, "2026-05-10", Some('F'), Some(34));

        let profile = athlete_profile(&engine.db).expect("a profile from the file");
        assert_eq!(profile.sex.as_deref(), Some("F"));
        assert_eq!(profile.birth_date.as_deref(), Some("1991-07-01"));
        let sex = entry(&engine, FfiProfileField::Sex);
        assert_eq!(sex.sourced_from, Some(FfiSourceKind::Files));
        assert_eq!(
            entry(&engine, FfiProfileField::BirthDate).sourced_from,
            Some(FfiSourceKind::Files)
        );

        keep(&engine, "2026-09-10", Some('F'), Some(35));
        assert_eq!(
            athlete_profile(&engine.db).unwrap().birth_date.as_deref(),
            Some("1991-07-01"),
            "after the first of July the same year is 35"
        );
    }

    /// Expected behaviour: the newest file's figures answer, an older file
    /// written later changes nothing, and a file with no profile message
    /// writes nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_older_file_never_replaces_a_newer_files_sex_or_birth_date() {
        let (_dir, engine) = empty_engine();
        keep(&engine, "2026-05-10", Some('F'), Some(34));
        keep(&engine, "2025-03-01", Some('M'), Some(32));
        keep(&engine, "2026-06-01", None, None);

        let profile = athlete_profile(&engine.db).unwrap();
        assert_eq!(profile.sex.as_deref(), Some("F"));
        assert_eq!(profile.birth_date.as_deref(), Some("1991-07-01"));

        keep(&engine, "2026-07-20", Some('M'), Some(35));
        assert_eq!(
            athlete_profile(&engine.db).unwrap().sex.as_deref(),
            Some("M"),
            "a newer file replaces"
        );
    }

    /// Expected behaviour: a sex the athlete set answers over a file's.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_athletes_sex_wins_over_a_files() {
        let (_dir, engine) = empty_engine();
        set(&engine, FfiProfileField::Sex, Some("M"));
        keep(&engine, "2026-05-10", Some('F'), Some(34));

        let sex = entry(&engine, FfiProfileField::Sex);
        assert_eq!(sex.athlete_value.as_deref(), Some("M"));
        assert_eq!(sex.sourced_value.as_deref(), Some("F"));
        assert_eq!(
            athlete_profile(&engine.db).unwrap().sex.as_deref(),
            Some("M")
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_body_that_is_not_json_or_no_body_reads_as_no_profile() {
        let (_dir, engine) = engine_holding_profile("not json");
        assert_eq!(athlete_profile(&engine.db), None);

        let dir = tempfile::tempdir().unwrap();
        let empty = PersistentEngine::new(dir.path().join("none.db").to_str().unwrap()).unwrap();
        assert_eq!(athlete_profile(&empty.db), None);
    }
}
