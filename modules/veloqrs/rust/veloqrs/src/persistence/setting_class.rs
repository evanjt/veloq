//! The class of every internal setting, declared once.
//!
//! `clear()` deletes the settings that describe the library it removed, and
//! the record backup carries the ones that are the athlete's own choices. Both
//! read this table, so a key added here is cleared and carried the way its
//! class says, and a key left out of it is neither.

/// What a setting under `__` or another internal name describes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SettingClass {
    /// State of the library that was held: cursors, stamps, restore state, the
    /// export home. `clear()` deletes it and no record carries it.
    Library,
    /// A choice of the athlete about their library. `clear()` deletes it and
    /// a record carries it.
    Athlete,
    /// A choice about how this install behaves. It survives `clear()` and a
    /// record carries it.
    Preference,
}

impl SettingClass {
    /// Whether `clear()` deletes a setting of this class.
    pub(crate) const fn cleared(self) -> bool {
        !matches!(self, Self::Preference)
    }

    /// Whether a record backup carries a setting of this class.
    pub(crate) const fn carried(self) -> bool {
        !matches!(self, Self::Library)
    }
}

use super::settings_keys as keys;
use SettingClass::{Athlete, Library, Preference};

/// Every internal setting by exact key.
pub(crate) const INTERNAL_SETTINGS: &[(&str, SettingClass)] = &[
    (super::cutover::CUTOVER_KEY, Library),
    (super::cutover::CUTOVER_DIFF_KEY, Library),
    (super::cutover::CUTOVER_RUN_KEY, Library),
    (super::cutover::CUTOVER_PREVIOUS_CONFIG_KEY, Library),
    (super::cutover::CUTOVER_ARCHIVE_KEY, Library),
    (keys::DEMO_LIBRARY, Library),
    (keys::PLAN_EXCHANGE_QUESTION, Library),
    (keys::PLAN_EXCHANGE_PERMISSION, Library),
    (keys::PLAN_PAIRING_PERMISSION, Library),
    (keys::PLAN_DELETE_REFUSED, Library),
    (keys::LIBRARY_ID, Library),
    (keys::PLATFORM_RECORD_ANSWERED, Library),
    (keys::SECTION_HEALTH_CHECK_DONE, Library),
    (super::record_restore::PENDING_KEY, Library),
    (super::record_restore::OWED_KEY, Library),
    (super::record_restore::RESTORED_NUMBERS_KEY, Library),
    (super::record_restore::RESTORED_NAMES_KEY, Library),
    (super::record_restore::NOT_RESTORED_KEY, Library),
    (super::record_restore::NAMES_NOT_RESTORED_KEY, Library),
    (super::record_restore::UNAVAILABLE_KEY, Library),
    (super::record_restore::PAUSED_IMPORT_KEY, Library),
    (super::record_restore::REPLAY_KEY, Library),
    (super::record_restore::RIDES_KEY, Library),
    (super::record_restore::RIDES_ASKED_KEY, Library),
    // The athlete's answer that a key's carrier rides are let go names the
    // library that was held, so a new library asks again.
    (super::seal::pack_run::RIDES_RELEASED_SETTING, Library),
    (keys::EXPORT_HOME_LAT, Library),
    (keys::EXPORT_HOME_LNG, Library),
    (keys::EXPORT_ZONE_SEED, Library),
    (keys::GARMIN_CONNECTOR_ENABLED, Library),
    (keys::GARMIN_REFUSAL_NOTICED, Library),
    (keys::FILE_THRESHOLDS, Library),
    (keys::SYNC_LAST_SUCCESS_AT, Library),
    (keys::HELD_BACK_IN_LAST_DOWNLOAD, Library),
    (keys::BEST_EFFORTS_SEEN, Library),
    (super::climb_bests::JUDGEMENT_OWED_KEY, Library),
    (keys::WIDGET_CONTEXT, Library),
    // The key ids, digests and sizes of the sealed objects the last local
    // backup wrote name the library that went.
    (super::seal::activity::ACTIVITY_STATE_KEY, Library),
    (super::seal::wellness::WELLNESS_STATE_KEY, Library),
    // What an earlier build's daily eFTP fit last read, until the next fold
    // clears it.
    (super::fitness::curves_local::FITTED_EFTP_STATE_KEY, Library),
    // That an earlier build's fitted figures were cleared from this library.
    (
        super::fitness::curves_local::FITTED_FIGURES_CLEARED_KEY,
        Library,
    ),
    (crate::net::sync::OLDEST_ACTIVITY_DATE_KEY, Library),
    (crate::net::sync::ACTIVITY_YEAR_COUNTS_KEY, Library),
    (crate::net::sync::WELLNESS_ANSWERED_KEY, Library),
    // A pause the previous athlete chose would start the next library's
    // downloads held, and only a yes lifts it.
    (crate::net::stream_backfill::STREAM_HOLD_KEY, Library),
    (crate::net::original_backfill::ORIGINALS_HOLD_KEY, Library),
    // The codec the library's originals were last re-encoded at belongs to the
    // library's rows, so the next library starts its own walk.
    (super::originals::REENCODE_STAMP_KEY, Library),
    (crate::net::garmin::pull::PULL_HOLD_KEY, Library),
    (
        crate::net::import::rebuild::rederive::REDERIVE_HOLD_KEY,
        Library,
    ),
    (super::kept_ids::KEPT_IDS_KEY, Library),
    // The calendar days a list read whole name the account and library that
    // held them, so the next library reads its own.
    (super::calendar_store::COVERAGE_KEY, Library),
    // The plan exchange names the account it sends to, so a restore or the
    // next library starts with it off and nothing sent.
    (super::plan_links::EXCHANGE_KEY, Library),
    // The detector, the export privacy choices and the fitness and connector
    // choices decide what the next athlete sees, so they leave with the
    // library, and the record carries them.
    (keys::MATCH_MIN_MATCH_PCT, Athlete),
    (keys::MATCH_ENDPOINT_THRESHOLD, Athlete),
    (keys::SECTION_PROXIMITY_THRESHOLD, Athlete),
    (keys::SECTION_MIN_LENGTH, Athlete),
    (keys::SECTION_MIN_ACTIVITIES, Athlete),
    (keys::SECTION_CONFIG_JSON, Athlete),
    (keys::EXPORT_HOME_CHOSEN, Athlete),
    (keys::EXPORT_PRIVACY_RADIUS_M, Athlete),
    (keys::EXPORT_PRIVACY_LAST_RADIUS_M, Athlete),
    // intervals.icu's fitness and fatigue days, which no device computation
    // can derive and which set each day's constants for a ride's fitness
    // impact.
    (keys::FITNESS_MODEL_EVENTS, Athlete),
    // Only a backup made before the dated table carries it, and a restore
    // moves its figures into that table.
    (keys::THRESHOLD_OVERRIDES, Athlete),
    // The athlete's connector order and the connector wellness comes from
    // alone: what each wellness day shows.
    (super::wellness_order::ORDER_KEY, Athlete),
    (super::wellness_order::EXCLUSIVE_KEY, Athlete),
    // The daily plan reminder: whether it is on and at what time. A restore
    // brings the choice back and schedules nothing without permission.
    (keys::PLAN_REMINDER, Athlete),
    // Vibrate at each followed step: off when absent, so a restore of an older backup reads off.
    (keys::PLAN_STEP_VIBRATE, Athlete),
    // Whether the plan goes to the watch: off when absent, so a restore of an older backup reads off.
    (keys::PLAN_ON_WATCH, Athlete),
    ("__detection_enabled", Preference),
    ("__auto_backup_enabled", Preference),
    // An absent key reads as on, so a restore that dropped a switch the
    // athlete turned off would write the library to that destination again.
    ("__backup_icloud_enabled", Preference),
    ("__backup_folder_off", Preference),
    // The device copy the athlete chose: absent reads as off, so a restore
    // that dropped it writes nothing to the phone's shared folder.
    ("__backup_folder_on", Preference),
];

/// Every internal setting that is a family of keys under one prefix.
pub(crate) const INTERNAL_SETTING_PREFIXES: &[(&str, SettingClass)] = &[
    // The curve sweep's removal stamps and kept-departure markers name the
    // departed activities of the library that went.
    (keys::CURVE_REMOVED_AT_PREFIX, Library),
    (keys::CURVE_DEPARTED_PREFIX, Library),
    // What a watch named as held of the plan's settings describes a watch of this handset.
    (keys::WATCH_DAYS_SETTINGS_PREFIX, Library),
    (keys::FITNESS_MILESTONE_ANNOUNCED_PREFIX, Library),
    // A remembered Garmin check names the file the swap kept for it.
    (crate::net::garmin_swap::CHECK_KEY_PREFIX, Library),
    // The pace fit's per-sport state lists the days served for the rides held.
    (super::fitness::curves_local::PACE_FIT_STATE_PREFIX, Library),
    // When each athlete's whole intervals.icu list was last read.
    (super::activity::CENSUS_CHECKED_AT_PREFIX, Library),
    // Where the activity window starts, per athlete id.
    (super::activity::ACTIVITY_WINDOW_KEY_PREFIX, Athlete),
];

/// The class of `key`, or `None` when no declaration names it.
pub(crate) fn class_of(key: &str) -> Option<SettingClass> {
    INTERNAL_SETTINGS
        .iter()
        .find(|(k, _)| *k == key)
        .map(|(_, class)| *class)
        .or_else(|| {
            INTERNAL_SETTING_PREFIXES
                .iter()
                .find(|(prefix, _)| key.starts_with(prefix))
                .map(|(_, class)| *class)
        })
}

/// The exact keys of the classes `keep` accepts.
pub(crate) fn keys_where(
    keep: impl Fn(SettingClass) -> bool,
) -> impl Iterator<Item = &'static str> {
    INTERNAL_SETTINGS
        .iter()
        .filter(move |(_, class)| keep(*class))
        .map(|(key, _)| *key)
}

/// The prefixes of the classes `keep` accepts.
pub(crate) fn prefixes_where(
    keep: impl Fn(SettingClass) -> bool,
) -> impl Iterator<Item = &'static str> {
    INTERNAL_SETTING_PREFIXES
        .iter()
        .filter(move |(_, class)| keep(*class))
        .map(|(prefix, _)| *prefix)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::PersistentEngine;
    use crate::persistence::record_backup::is_record_setting;

    /// Scenario: every declared internal setting, and one key under every
    /// declared prefix, holds a value when the athlete deletes the library.
    /// Expected behaviour: only the preferences remain, so a key added to the
    /// declaration is cleared by its class and never by a second list.
    #[test]
    fn clear_leaves_only_the_preferences() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let seeded: Vec<(String, SettingClass)> = INTERNAL_SETTINGS
            .iter()
            .map(|(k, c)| (k.to_string(), *c))
            .chain(
                INTERNAL_SETTING_PREFIXES
                    .iter()
                    .map(|(p, c)| (format!("{p}athlete-x"), *c)),
            )
            .collect();
        for (key, _) in &seeded {
            engine.set_setting(key, "v").unwrap();
        }

        engine.clear().unwrap();

        for (key, class) in &seeded {
            // `clear()` mints a fresh library id, so a library key may exist
            // again; it must not hold what was seeded.
            let left = engine.get_setting(key).unwrap().as_deref() == Some("v");
            assert_eq!(left, !class.cleared(), "{key} ({class:?}) after clear()");
        }
    }

    /// Scenario: the sealed-object bookkeeping of a local backup and the fitted
    /// curve state hold rows named for the library that went.
    /// Expected behaviour: Delete library removes each, and no record carries them.
    #[test]
    fn clear_removes_backup_bookkeeping_and_curve_fit_state() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let keys = [
            crate::persistence::seal::activity::ACTIVITY_STATE_KEY,
            crate::persistence::seal::wellness::WELLNESS_STATE_KEY,
            "curves_local.fit.eftp",
            "curves_local.fit.pace.Run",
            "curves_local.fit.pace.Swim",
        ];
        for key in keys {
            engine.set_setting(key, "v").unwrap();
        }

        engine.clear().unwrap();

        for key in keys {
            assert_eq!(
                engine.get_setting(key).unwrap(),
                None,
                "{key} after clear()"
            );
            assert!(!is_record_setting(key), "{key} travelled");
        }
    }

    /// Scenario: the athlete let a recovery key's carrier rides go, then deleted
    /// the library.
    /// Expected behaviour: the answer is gone and no record carries it, so the
    /// same key typed again does not let a pack run count the rides the next
    /// library lacks as deleted.
    #[test]
    fn the_released_rides_answer_leaves_with_the_library() {
        let key = crate::persistence::seal::pack_run::RIDES_RELEASED_SETTING;
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine.set_setting(key, "ab12").unwrap();

        engine.clear().unwrap();

        assert_eq!(engine.get_setting(key).unwrap(), None);
        assert_eq!(class_of(key), Some(Library));
        assert!(!is_record_setting(key), "{key} travelled");
    }

    /// Expected behaviour: the record backup carries a declared key exactly
    /// when its class is carried.
    #[test]
    fn the_record_filter_follows_the_class() {
        for (key, class) in INTERNAL_SETTINGS {
            assert_eq!(is_record_setting(key), class.carried(), "{key}");
        }
        for (prefix, class) in INTERNAL_SETTING_PREFIXES {
            let key = format!("{prefix}athlete-x");
            assert_eq!(is_record_setting(&key), class.carried(), "{key}");
        }
    }

    #[test]
    fn a_declared_key_is_declared_once() {
        let mut seen = std::collections::HashSet::new();
        for (key, _) in INTERNAL_SETTINGS {
            assert!(seen.insert(*key), "{key} is declared twice");
        }
    }
}
