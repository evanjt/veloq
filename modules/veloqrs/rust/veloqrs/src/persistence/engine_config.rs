//! The match and section detection rules the engine runs under, read and set.

use super::*;

impl PersistentEngine {
    /// Read-only access to the active `match_config.min_match_percentage`.
    /// Exposed so integration tests can verify persisted strictness without
    /// needing crate-private access to the whole `MatchConfig`.
    #[doc(hidden)]
    pub fn match_config_min_match_percentage(&self) -> f64 {
        self.match_config.min_match_percentage
    }

    /// Read-only access to the active `match_config.endpoint_threshold`.
    #[doc(hidden)]
    pub fn match_config_endpoint_threshold(&self) -> f64 {
        self.match_config.endpoint_threshold
    }

    /// Read-only accessors for `section_config` fields. Mirror the
    /// MatchConfig getters above so integration tests can verify
    /// persisted SectionConfig without crate-private access.
    pub fn get_section_config(&self) -> SectionConfig {
        self.section_config.clone()
    }

    #[doc(hidden)]
    pub fn section_config_proximity_threshold(&self) -> f64 {
        self.section_config.proximity_threshold
    }
    #[doc(hidden)]
    pub fn section_config_min_section_length(&self) -> f64 {
        self.section_config.min_section_length
    }
    #[doc(hidden)]
    pub fn section_config_min_activities(&self) -> u32 {
        self.section_config.min_activities
    }

    /// Set section configuration.
    ///
    /// Refused with `CutoverOwed` while the detector cutover is owed: the flip
    /// resets the config to the defaults, so a value written now would be
    /// reported as saved and then replaced.
    pub fn set_section_config(
        &mut self,
        config: SectionConfig,
    ) -> Result<(), sections::DetectionRefusal> {
        // A config identical to the active one is a NO-OP. The TS init path
        // re-sends the persisted config on every launch (GlobalDataSync applies
        // the strictness preset whenever detectionStrictness != 60), so without
        // this guard every launch would clear the processed set and force a full
        // re-detect for any user who has ever moved the strictness slider. Only a
        // GENUINE change runs the re-analysis tail below. Equality is exact, but
        // the config round-trips through the settings table as the same f64/u32
        // strings, so a re-sent config compares equal.
        if config == self.section_config {
            return Ok(());
        }
        if self.section_config_held() {
            return Err(sections::DetectionRefusal::CutoverOwed);
        }

        // Persist the chosen detection params alongside MatchConfig strictness
        // so a fresh engine load reflects the same choices without a TS
        // round-trip. The three slider keys and the whole-config blob (which
        // makes the TS launch re-apply a true no-op, see the
        // SECTION_CONFIG_JSON key doc) go in one transaction, and the config
        // is adopted only after it commits, so memory and disk never differ.
        let blob = serde_json::to_string(&config).map_err(|e| {
            log::warn!("veloqrs: [set_section_config] failed to serialise config blob: {e}");
            sections::DetectionRefusal::NotSaved
        })?;
        let rows = [
            (
                settings_keys::SECTION_PROXIMITY_THRESHOLD.to_string(),
                config.proximity_threshold.to_string(),
            ),
            (
                settings_keys::SECTION_MIN_LENGTH.to_string(),
                config.min_section_length.to_string(),
            ),
            (
                settings_keys::SECTION_MIN_ACTIVITIES.to_string(),
                config.min_activities.to_string(),
            ),
            (settings_keys::SECTION_CONFIG_JSON.to_string(), blob),
        ];
        self.set_settings(&rows).map_err(|e| {
            log::warn!("veloqrs: [set_section_config] failed to persist config: {e}");
            sections::DetectionRefusal::NotSaved
        })?;

        self.adopt_section_config(config);
        Ok(())
    }

    /// Put a section config that differs from the one in force into effect,
    /// for every path that changes it: the setter and a restored record.
    pub(crate) fn adopt_section_config(&mut self, config: SectionConfig) {
        self.section_config = config;
        // A config change alters what detection would find, so the
        // whole library must be re-analysed. The processed set is insert-only and
        // would otherwise short-circuit the next detect on the seen activities;
        // clearing it forces a full re-detect under the new config.
        self.clear_processed_activity_ids();
        self.owe_detect(sections::changes::ChangeBatch::Settings);
        // A config change invalidates the debounce, not the identities: the
        // registry is rebuilt from the catalogue so ids carry, and the next fold
        // applies the new params' answer in one step.
        self.section_identity_reseed_decisive();
    }
}
