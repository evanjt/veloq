//! The athlete's notification choices: the switch, the consent and unregister
//! bookkeeping beside it, and one flag per kind of entry.
//!
//! One settings row holds them as JSON. Every release since 0.3.8 wrote that
//! row from JavaScript, so a row is read field by field: a field that is
//! missing or of the wrong type takes its default, and a field this build does
//! not know is ignored. The engine is the only writer from here on, so the
//! shape a push handler reads and the shape the settings screen writes are the
//! one struct.

use crate::persistence::settings::settings_keys::NOTIFICATION_PREFERENCES;
use serde::Serialize;
use serde_json::Value;

/// One kind of entry the athlete can turn off on its own. The ladder's rungs
/// each belong to one, and a rung whose kind is off is skipped, so the ride
/// falls through to the next rung.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotificationType {
    /// Route and section PRs, every PR rung of the ladder.
    SectionPr,
    /// A step in FTP, run pace or swim pace.
    FitnessMilestone,
    /// A route or section done slower than usual, as its own finding and as
    /// the slower count beside a faster one.
    SlowerThanUsual,
    /// The faster-than-usual rung, a route ridden quicker than the athlete's
    /// usual.
    FasterThanUsual,
    /// The line naming the muscle groups a strength session worked.
    StrengthSession,
}

/// Every kind, in the order the ladder reaches them and the settings screen
/// lists them.
pub const NOTIFICATION_TYPES: [NotificationType; 5] = [
    NotificationType::SectionPr,
    NotificationType::FasterThanUsual,
    NotificationType::FitnessMilestone,
    NotificationType::SlowerThanUsual,
    NotificationType::StrengthSession,
];

impl NotificationType {
    /// The key the row stores the flag under, which is also the id the
    /// settings screen names the row by. Stored, so never renamed.
    pub fn id(self) -> &'static str {
        match self {
            NotificationType::SectionPr => "sectionPr",
            NotificationType::FitnessMilestone => "fitnessMilestone",
            NotificationType::SlowerThanUsual => "slowerThanUsual",
            NotificationType::FasterThanUsual => "fasterThanUsual",
            NotificationType::StrengthSession => "strengthSession",
        }
    }

    /// The translation key of the row's title.
    pub fn label_key(self) -> &'static str {
        match self {
            NotificationType::SectionPr => "notifications.settings.sectionPr",
            NotificationType::FitnessMilestone => "notifications.settings.fitnessMilestone",
            NotificationType::SlowerThanUsual => "notifications.settings.slowerThanUsual",
            NotificationType::FasterThanUsual => "notifications.settings.fasterThanUsual",
            NotificationType::StrengthSession => "notifications.settings.strengthSession",
        }
    }

    /// The translation key of the line under the row's title.
    pub fn description_key(self) -> &'static str {
        match self {
            NotificationType::SectionPr => "notifications.settings.sectionPrDescription",
            NotificationType::FitnessMilestone => {
                "notifications.settings.fitnessMilestoneDescription"
            }
            NotificationType::SlowerThanUsual => {
                "notifications.settings.slowerThanUsualDescription"
            }
            NotificationType::FasterThanUsual => {
                "notifications.settings.fasterThanUsualDescription"
            }
            NotificationType::StrengthSession => {
                "notifications.settings.strengthSessionDescription"
            }
        }
    }

    /// Whether the kind is on for an athlete who never touched it.
    pub fn default_on(self) -> bool {
        match self {
            NotificationType::SectionPr
            | NotificationType::FitnessMilestone
            | NotificationType::SlowerThanUsual
            | NotificationType::FasterThanUsual
            | NotificationType::StrengthSession => true,
        }
    }

    pub fn from_id(id: &str) -> Option<NotificationType> {
        NOTIFICATION_TYPES.into_iter().find(|kind| kind.id() == id)
    }
}

/// One flag per kind, stored under `categories`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct NotificationTypes {
    pub section_pr: bool,
    pub fitness_milestone: bool,
    pub slower_than_usual: bool,
    #[uniffi(default = true)]
    pub faster_than_usual: bool,
    #[uniffi(default = true)]
    pub strength_session: bool,
}

impl Default for NotificationTypes {
    fn default() -> Self {
        NotificationTypes {
            section_pr: NotificationType::SectionPr.default_on(),
            fitness_milestone: NotificationType::FitnessMilestone.default_on(),
            slower_than_usual: NotificationType::SlowerThanUsual.default_on(),
            faster_than_usual: NotificationType::FasterThanUsual.default_on(),
            strength_session: NotificationType::StrengthSession.default_on(),
        }
    }
}

impl NotificationTypes {
    pub fn is_on(&self, kind: NotificationType) -> bool {
        match kind {
            NotificationType::SectionPr => self.section_pr,
            NotificationType::FitnessMilestone => self.fitness_milestone,
            NotificationType::SlowerThanUsual => self.slower_than_usual,
            NotificationType::FasterThanUsual => self.faster_than_usual,
            NotificationType::StrengthSession => self.strength_session,
        }
    }

    pub fn set(&mut self, kind: NotificationType, on: bool) {
        match kind {
            NotificationType::SectionPr => self.section_pr = on,
            NotificationType::FitnessMilestone => self.fitness_milestone = on,
            NotificationType::SlowerThanUsual => self.slower_than_usual = on,
            NotificationType::FasterThanUsual => self.faster_than_usual = on,
            NotificationType::StrengthSession => self.strength_session = on,
        }
    }

    /// The flags a stored `categories` value holds, each kind's default where
    /// it holds none.
    fn from_value(value: Option<&Value>) -> NotificationTypes {
        let mut types = NotificationTypes::default();
        if let Some(Value::Object(stored)) = value {
            for kind in NOTIFICATION_TYPES {
                if let Some(on) = stored.get(kind.id()).and_then(Value::as_bool) {
                    types.set(kind, on);
                }
            }
        }
        types
    }
}

/// Which personal bests are announced.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum PrSource {
    /// Route and section PRs.
    #[default]
    Both = 1,
    /// Section PRs only.
    Sections = 2,
    /// Route PRs only.
    Routes = 3,
}

impl PrSource {
    fn from_value(value: Option<&Value>) -> PrSource {
        match value.and_then(Value::as_str) {
            Some("sections") => PrSource::Sections,
            Some("routes") => PrSource::Routes,
            _ => PrSource::Both,
        }
    }
}

/// One family of fitness step.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MilestoneFamily {
    Ftp,
    RunPace,
    SwimPace,
}

/// One flag per family of fitness step, stored under `milestoneFamilies`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct MilestoneFamilies {
    #[uniffi(default = true)]
    pub ftp: bool,
    #[uniffi(default = true)]
    pub run_pace: bool,
    #[uniffi(default = true)]
    pub swim_pace: bool,
}

impl Default for MilestoneFamilies {
    fn default() -> Self {
        MilestoneFamilies {
            ftp: true,
            run_pace: true,
            swim_pace: true,
        }
    }
}

impl MilestoneFamilies {
    pub fn is_on(&self, family: MilestoneFamily) -> bool {
        match family {
            MilestoneFamily::Ftp => self.ftp,
            MilestoneFamily::RunPace => self.run_pace,
            MilestoneFamily::SwimPace => self.swim_pace,
        }
    }

    fn from_value(value: Option<&Value>) -> MilestoneFamilies {
        let flag = |name: &str| {
            value
                .and_then(|stored| stored.get(name))
                .and_then(Value::as_bool)
                .unwrap_or(true)
        };
        MilestoneFamilies {
            ftp: flag("ftp"),
            run_pace: flag("runPace"),
            swim_pace: flag("swimPace"),
        }
    }
}

/// How large a change has to be to be worth saying, stored under
/// `significance`. Each reads as today's figure where the row holds none, and
/// is held inside its bounds wherever it is read or written.
///
/// Whatever guards a claim's accuracy (the PR margin, section coverage, the
/// route distance band, the 60-unit cap) is not here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct Significance {
    /// How much quicker than usual a route attempt has to be, in whole
    /// per cent of the usual time. The route screen's trend uses the same.
    #[uniffi(default = 2)]
    pub faster_percent: u32,
    /// The smallest eFTP step, in watts, that is a fitness milestone.
    #[uniffi(default = 5)]
    pub ftp_step_watts: u32,
    /// How far back, in whole weeks, a strength record has to reach.
    #[uniffi(default = 8)]
    pub strength_record_weeks: u32,
}

impl Significance {
    pub const FASTER_PERCENT: std::ops::RangeInclusive<u32> = 1..=20;
    pub const FTP_STEP_WATTS: std::ops::RangeInclusive<u32> = 1..=50;
    pub const STRENGTH_RECORD_WEEKS: std::ops::RangeInclusive<u32> = 1..=52;

    /// The same choices, each held inside its bounds.
    pub fn clamped(self) -> Significance {
        let within = |value: u32, bounds: &std::ops::RangeInclusive<u32>| {
            value.clamp(*bounds.start(), *bounds.end())
        };
        Significance {
            faster_percent: within(self.faster_percent, &Self::FASTER_PERCENT),
            ftp_step_watts: within(self.ftp_step_watts, &Self::FTP_STEP_WATTS),
            strength_record_weeks: within(self.strength_record_weeks, &Self::STRENGTH_RECORD_WEEKS),
        }
    }

    /// The deadband a route's time trend is judged by, as a fraction.
    pub fn faster_deadband(&self) -> f64 {
        f64::from(self.faster_percent) / 100.0
    }

    /// The span a strength record has to reach back, in seconds.
    pub fn strength_record_span_seconds(&self) -> i64 {
        i64::from(self.strength_record_weeks) * 7 * 86_400
    }

    /// The choices stored on `conn`, today's figures where there is no row.
    /// Every comparison and the screen that shows its result read them here.
    pub fn on(conn: &rusqlite::Connection) -> Significance {
        read(conn)
            .ok()
            .flatten()
            .map_or_else(Significance::default, |stored| stored.options.significance)
    }

    fn from_value(value: Option<&Value>) -> Significance {
        let stored = Significance::default();
        let figure = |name: &str, default: u32| {
            value
                .and_then(|value| value.get(name))
                .and_then(Value::as_u64)
                .and_then(|figure| u32::try_from(figure).ok())
                .unwrap_or(default)
        };
        Significance {
            faster_percent: figure("fasterPercent", stored.faster_percent),
            ftp_step_watts: figure("ftpStepWatts", stored.ftp_step_watts),
            strength_record_weeks: figure("strengthRecordWeeks", stored.strength_record_weeks),
        }
        .clamped()
    }
}

impl Default for Significance {
    fn default() -> Self {
        Significance {
            faster_percent: 2,
            ftp_step_watts: super::MIN_FTP_STEP_WATTS,
            strength_record_weeks: 8,
        }
    }
}

/// What each kind covers, stored under `options`. A row without it, or
/// without a field of it, reads as everything on.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct NotificationOptions {
    pub pr_source: PrSource,
    pub milestone_families: MilestoneFamilies,
    pub significance: Significance,
    /// The sport families whose personal bests are not announced.
    #[uniffi(default = [])]
    pub pr_sports: Vec<crate::FfiSportFamily>,
    /// The sport families whose faster-than-usual findings are not announced.
    #[uniffi(default = [])]
    pub faster_sports: Vec<crate::FfiSportFamily>,
}

impl NotificationOptions {
    fn from_value(value: Option<&Value>) -> NotificationOptions {
        let stored = value.filter(|value| value.is_object());
        NotificationOptions {
            pr_source: PrSource::from_value(stored.and_then(|stored| stored.get("prSource"))),
            milestone_families: MilestoneFamilies::from_value(
                stored.and_then(|stored| stored.get("milestoneFamilies")),
            ),
            significance: Significance::from_value(
                stored.and_then(|stored| stored.get("significance")),
            ),
            pr_sports: families_from_value(stored.and_then(|stored| stored.get("prSports"))),
            faster_sports: families_from_value(
                stored.and_then(|stored| stored.get("fasterSports")),
            ),
        }
    }
}

/// A named set of type switches the settings screen offers in one row.
/// `Custom` is what the row reads as once the switches differ from the last
/// preset applied, and it is never applied by name.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum Preset {
    /// Every kind on.
    #[default]
    Everything,
    /// Personal bests and fitness milestones on, faster-than-usual and
    /// strength sessions off.
    BigNewsOnly,
    /// The switches differ from the last preset applied.
    Custom,
}

impl Preset {
    fn from_value(value: Option<&Value>) -> Option<Preset> {
        match value.and_then(Value::as_str)? {
            "everything" => Some(Preset::Everything),
            "bigNewsOnly" => Some(Preset::BigNewsOnly),
            "custom" => Some(Preset::Custom),
            _ => None,
        }
    }
}

/// The families a stored list names, each once. A name this build does not
/// know, and an entry of the wrong type, are ignored.
fn families_from_value(value: Option<&Value>) -> Vec<crate::FfiSportFamily> {
    let mut families = Vec::new();
    for entry in value.and_then(Value::as_array).into_iter().flatten() {
        if let Ok(family) = serde_json::from_value::<crate::FfiSportFamily>(entry.clone())
            && !families.contains(&family)
        {
            families.push(family);
        }
    }
    families
}

/// The whole row.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPreferences {
    /// The master switch. Off on install.
    pub enabled: bool,
    /// The privacy notice was accepted.
    pub privacy_accepted: bool,
    /// An unregister of the push token failed and is retried on the next open.
    pub pending_unregister: bool,
    /// The athlete that retry is for, kept because a sign-out deletes the
    /// credential the retry would otherwise read.
    pub pending_unregister_athlete_id: Option<String>,
    #[serde(rename = "categories")]
    pub types: NotificationTypes,
    pub options: NotificationOptions,
    /// The preset the switches were last set from, or `Custom`.
    pub preset: Preset,
}

impl NotificationPreferences {
    /// Set the type switches a preset names, and record the preset. A switch
    /// a preset does not name keeps its value. `Everything` also turns every
    /// sport family back on. `Custom` names no switches, so it only records
    /// that the switches are no longer a preset.
    pub fn apply_preset(&mut self, preset: Preset) {
        match preset {
            Preset::Everything => {
                self.types = NotificationTypes::default();
                self.options.pr_sports.clear();
                self.options.faster_sports.clear();
            }
            Preset::BigNewsOnly => {
                self.types.section_pr = true;
                self.types.fitness_milestone = true;
                self.types.faster_than_usual = false;
                self.types.strength_session = false;
            }
            Preset::Custom => {}
        }
        self.preset = preset;
    }

    /// The stored row as the athlete's choices. An absent or unreadable row is
    /// the defaults, which is off.
    ///
    /// An earlier release stored `enabled` beside `privacyAccepted` false: the
    /// athlete turned notifications on and granted the system permission, so
    /// that answer is the consent.
    pub fn from_row(row: Option<&str>) -> NotificationPreferences {
        let Some(Value::Object(stored)) = row.and_then(|row| serde_json::from_str(row).ok()) else {
            return NotificationPreferences::default();
        };
        let flag = |name: &str| stored.get(name).and_then(Value::as_bool).unwrap_or(false);
        let enabled = flag("enabled");
        let types = NotificationTypes::from_value(stored.get("categories"));
        NotificationPreferences {
            enabled,
            privacy_accepted: enabled || flag("privacyAccepted"),
            pending_unregister: flag("pendingUnregister"),
            pending_unregister_athlete_id: stored
                .get("pendingUnregisterAthleteId")
                .and_then(Value::as_str)
                .map(str::to_string),
            types,
            options: NotificationOptions::from_value(stored.get("options")),
            preset: Preset::from_value(stored.get("preset")).unwrap_or(
                if types == NotificationTypes::default() {
                    Preset::Everything
                } else {
                    Preset::Custom
                },
            ),
        }
    }

    /// The row as it is stored.
    pub fn to_row(&self) -> String {
        serde_json::to_string(self).expect("the preferences are plain JSON")
    }

    /// What a push may announce: `None` while the switch is off, which posts
    /// nothing at all.
    pub fn gate(&self) -> Option<NotificationGate> {
        self.enabled
            .then(|| NotificationGate(self.types, self.options.clone()))
    }

    /// The kinds the athlete has on, whatever the switch says. For a caller
    /// that has already decided to post, such as the debug repost.
    pub fn types_gate(&self) -> NotificationGate {
        NotificationGate(self.types, self.options.clone())
    }
}

/// The kinds a push may announce, once the switch has let it through.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NotificationGate(NotificationTypes, NotificationOptions);

impl From<NotificationTypes> for NotificationGate {
    fn from(types: NotificationTypes) -> Self {
        NotificationGate(types, NotificationOptions::default())
    }
}

impl Default for NotificationGate {
    /// Every kind on.
    fn default() -> Self {
        NotificationGate(NotificationTypes::default(), NotificationOptions::default())
    }
}

impl NotificationGate {
    pub fn new(types: NotificationTypes, options: NotificationOptions) -> Self {
        NotificationGate(types, options)
    }

    pub fn allows(&self, kind: NotificationType) -> bool {
        self.0.is_on(kind)
    }

    /// The gate for an activity of `family`: the PR kind and the faster kind
    /// are off when the family is in that kind's list, so their rungs are
    /// skipped and the ride falls through to the next. The other kinds are
    /// not scoped by sport.
    pub fn for_family(&self, family: crate::FfiSportFamily) -> NotificationGate {
        let mut types = self.0;
        if self.1.pr_sports.contains(&family) {
            types.set(NotificationType::SectionPr, false);
        }
        if self.1.faster_sports.contains(&family) {
            types.set(NotificationType::FasterThanUsual, false);
        }
        NotificationGate(types, self.1.clone())
    }

    /// Whether route PRs are announced, given the PR kind is on.
    pub fn allows_route_prs(&self) -> bool {
        self.allows(NotificationType::SectionPr) && self.1.pr_source != PrSource::Sections
    }

    /// Whether section PRs are announced, given the PR kind is on.
    pub fn allows_section_prs(&self) -> bool {
        self.allows(NotificationType::SectionPr) && self.1.pr_source != PrSource::Routes
    }

    /// Whether a step of the family is announced, given the milestone kind is on.
    pub fn allows_family(&self, family: MilestoneFamily) -> bool {
        self.allows(NotificationType::FitnessMilestone) && self.1.milestone_families.is_on(family)
    }
}

/// One kind as the settings screen lists it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FfiNotificationType {
    pub id: String,
    pub label_key: String,
    pub description_key: String,
    pub default_on: bool,
}

/// Every kind, in the order the settings screen lists them.
pub fn notification_types() -> Vec<FfiNotificationType> {
    NOTIFICATION_TYPES
        .into_iter()
        .map(|kind| FfiNotificationType {
            id: kind.id().to_string(),
            label_key: kind.label_key().to_string(),
            description_key: kind.description_key().to_string(),
            default_on: kind.default_on(),
        })
        .collect()
}

/// The stored choices, read from committed rows. `None` when no row is
/// stored, which reads as the defaults.
pub fn read(conn: &rusqlite::Connection) -> rusqlite::Result<Option<NotificationPreferences>> {
    let row = crate::persistence::settings::setting_from(conn, NOTIFICATION_PREFERENCES)?;
    Ok(row.map(|row| NotificationPreferences::from_row(Some(&row))))
}

/// The sport families the Personal bests and Faster than usual pages draw a
/// switch for: each family the library holds, in the engine's family order,
/// with whether that kind keeps it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FfiNotificationSportFamilies {
    pub pr_sports: Vec<crate::FfiSportFamilyChoice>,
    pub faster_sports: Vec<crate::FfiSportFamilyChoice>,
}

/// The families the library holds, each with whether the two sport lists keep
/// it. A family is kept unless the stored row lists it, so a row with no sport
/// list keeps every family.
pub fn sport_families(conn: &rusqlite::Connection) -> FfiNotificationSportFamilies {
    let options = read(conn)
        .ok()
        .flatten()
        .map(|preferences| preferences.options)
        .unwrap_or_default();
    let held = crate::persistence::insights_sport_filter::library_families(conn);
    let choices = |off: &[crate::FfiSportFamily]| {
        held.iter()
            .map(|&family| crate::FfiSportFamilyChoice {
                family,
                on: !off.contains(&family),
            })
            .collect()
    };
    FfiNotificationSportFamilies {
        pr_sports: choices(&options.pr_sports),
        faster_sports: choices(&options.faster_sports),
    }
}

/// Store the choices, and answer what was stored. The significance bounds are
/// held, and a save that changes a switch without changing the preset it names
/// reads as Custom.
pub fn write(
    conn: &rusqlite::Connection,
    preferences: &NotificationPreferences,
) -> rusqlite::Result<NotificationPreferences> {
    let previous = read(conn)?;
    let mut settled = settle_preset(previous.as_ref(), preferences.clone());
    settled.options.significance = settled.options.significance.clamped();
    crate::persistence::settings::set_settings_on(
        conn,
        &[(NOTIFICATION_PREFERENCES.to_string(), settled.to_row())],
    )?;
    Ok(settled)
}

/// Set the switches a preset names over the stored row, store that, and answer
/// what was stored. The other fields of the row are kept.
pub fn write_preset(
    conn: &rusqlite::Connection,
    preset: Preset,
) -> rusqlite::Result<NotificationPreferences> {
    let mut preferences = read(conn)?.unwrap_or_default();
    preferences.apply_preset(preset);
    crate::persistence::settings::set_settings_on(
        conn,
        &[(NOTIFICATION_PREFERENCES.to_string(), preferences.to_row())],
    )?;
    Ok(preferences)
}

/// The preset the incoming row reads as. A save that changes a switch, or a
/// sport family on or off, while it names the same preset as the stored row
/// has moved off that preset, so it is Custom. One that names a different
/// preset, such as a reset, keeps the preset it names.
pub fn settle_preset(
    stored: Option<&NotificationPreferences>,
    incoming: NotificationPreferences,
) -> NotificationPreferences {
    let mut settled = incoming;
    if let Some(stored) = stored {
        let switches_moved = settled.types != stored.types
            || settled.options.pr_sports != stored.options.pr_sports
            || settled.options.faster_sports != stored.options.faster_sports;
        if switches_moved && settled.preset == stored.preset {
            settled.preset = Preset::Custom;
        }
    }
    settled
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Scenario: the row a released build wrote is read and written back by
    /// this one, as happens the first time the athlete touches a switch.
    ///
    /// Expected behaviour: the written row reads back as the same choices, in
    /// the field names JavaScript and the backup mirror read.
    #[test]
    fn a_row_written_back_reads_the_same() {
        let stored = r#"{"enabled":true,"privacyAccepted":true,"pendingUnregister":true,"pendingUnregisterAthleteId":"i4242","categories":{"sectionPr":false,"fitnessMilestone":true,"slowerThanUsual":false,"fasterThanUsual":false,"strengthSession":true},"options":{"prSource":"routes","milestoneFamilies":{"ftp":true,"runPace":false,"swimPace":true},"significance":{"fasterPercent":5,"ftpStepWatts":10,"strengthRecordWeeks":12},"prSports":["foot"],"fasterSports":["ride","water"]},"preset":"custom"}"#;
        let preferences = NotificationPreferences::from_row(Some(stored));
        assert_eq!(
            preferences,
            NotificationPreferences {
                enabled: true,
                privacy_accepted: true,
                pending_unregister: true,
                pending_unregister_athlete_id: Some("i4242".to_string()),
                types: NotificationTypes {
                    section_pr: false,
                    fitness_milestone: true,
                    slower_than_usual: false,
                    faster_than_usual: false,
                    strength_session: true,
                },
                options: NotificationOptions {
                    pr_source: PrSource::Routes,
                    milestone_families: MilestoneFamilies {
                        ftp: true,
                        run_pace: false,
                        swim_pace: true,
                    },
                    significance: Significance {
                        faster_percent: 5,
                        ftp_step_watts: 10,
                        strength_record_weeks: 12,
                    },
                    pr_sports: vec![crate::FfiSportFamily::Foot],
                    faster_sports: vec![crate::FfiSportFamily::Ride, crate::FfiSportFamily::Water],
                },
                preset: Preset::Custom,
            }
        );
        let written: Value = serde_json::from_str(&preferences.to_row()).unwrap();
        let original: Value = serde_json::from_str(stored).unwrap();
        assert_eq!(written, original);
    }

    /// Scenario: a row a released build wrote, from before the slower switch
    /// existed.
    ///
    /// Expected behaviour: the slower switch reads on, its default, and the
    /// switches the row holds keep their values.
    #[test]
    fn a_row_from_before_the_slower_switch_reads_it_on() {
        let preferences = NotificationPreferences::from_row(Some(
            r#"{"enabled":true,"privacyAccepted":true,"categories":{"sectionPr":false,"fitnessMilestone":true}}"#,
        ));
        let gate = preferences.gate().unwrap();
        assert!(gate.allows(NotificationType::SlowerThanUsual));
        assert!(!gate.allows(NotificationType::SectionPr));
        assert!(gate.allows(NotificationType::FitnessMilestone));
    }

    /// Scenario: a row from 0.3.x, 0.4.0 or 0.4.1 carries no significance, and
    /// a hand-edited or newer row carries figures outside the bounds or of the
    /// wrong type.
    ///
    /// Expected behaviour: an absent field reads as today's figure, a figure
    /// out of bounds is held at the nearest bound, and a wrong type is today's
    /// figure.
    #[test]
    fn significance_reads_today_s_figures_and_holds_its_bounds() {
        let read = |row: &str| {
            NotificationPreferences::from_row(Some(row))
                .options
                .significance
        };
        assert_eq!(read(r#"{"enabled":true}"#), Significance::default());
        assert_eq!(
            read(r#"{"options":{"significance":{"fasterPercent":5}}}"#),
            Significance {
                faster_percent: 5,
                ..Default::default()
            }
        );
        assert_eq!(
            read(
                r#"{"options":{"significance":{"fasterPercent":0,"ftpStepWatts":900,"strengthRecordWeeks":"x"}}}"#
            ),
            Significance {
                faster_percent: 1,
                ftp_step_watts: 50,
                strength_record_weeks: 8,
            }
        );
        assert_eq!(Significance::default().faster_deadband(), 0.02);
        assert_eq!(
            Significance::default().strength_record_span_seconds(),
            56 * 86_400
        );
    }

    /// Scenario: a device a released build left holding `enabled` true beside
    /// `privacyAccepted` false, a pair the athlete reached by turning
    /// notifications on and granting the system permission.
    ///
    /// Expected behaviour: read as consented, so the athlete is not asked again.
    #[test]
    fn a_row_without_options_reads_as_everything_on() {
        for row in [
            r#"{"enabled":true}"#,
            r#"{"enabled":true,"options":5}"#,
            r#"{"enabled":true,"options":{"prSource":"nonsense","milestoneFamilies":{"ftp":"x"}}}"#,
        ] {
            let read = NotificationPreferences::from_row(Some(row));
            assert_eq!(read.options, NotificationOptions::default(), "{row}");
        }
    }

    /// Scenario: the athlete picks Big news only on a fresh install, where every
    /// switch is on.
    ///
    /// Expected behaviour: the faster-than-usual and strength switches go off,
    /// the personal bests and fitness milestones stay on, the slower switch is
    /// left as it was, and the row reads as Big news only.
    #[test]
    fn big_news_only_turns_off_the_faster_and_strength_switches() {
        let mut preferences = NotificationPreferences::default();
        preferences.apply_preset(Preset::BigNewsOnly);
        assert_eq!(
            preferences.types,
            NotificationTypes {
                section_pr: true,
                fitness_milestone: true,
                slower_than_usual: true,
                faster_than_usual: false,
                strength_session: false,
            }
        );
        assert_eq!(preferences.preset, Preset::BigNewsOnly);
    }

    /// Scenario: the slower switch was off before Big news only was picked.
    ///
    /// Expected behaviour: it stays off, because a preset writes only the
    /// switches it names.
    #[test]
    fn big_news_only_leaves_the_slower_switch_as_it_was() {
        let mut preferences = NotificationPreferences::default();
        preferences
            .types
            .set(NotificationType::SlowerThanUsual, false);
        preferences.apply_preset(Preset::BigNewsOnly);
        assert!(!preferences.types.slower_than_usual);
    }

    /// Scenario: the athlete picks Everything after Big news only, with a sport
    /// family switched off, which is also how the page's reset is written.
    ///
    /// Expected behaviour: every kind and every sport family is on again, and
    /// the row reads as Everything.
    #[test]
    fn everything_turns_every_switch_back_on() {
        let mut preferences = NotificationPreferences::default();
        preferences.apply_preset(Preset::BigNewsOnly);
        preferences.options.pr_sports = vec![crate::FfiSportFamily::Foot];
        preferences.options.faster_sports = vec![crate::FfiSportFamily::Ride];
        preferences.apply_preset(Preset::Everything);
        assert_eq!(preferences.types, NotificationTypes::default());
        assert!(preferences.options.pr_sports.is_empty());
        assert!(preferences.options.faster_sports.is_empty());
        assert_eq!(preferences.preset, Preset::Everything);
    }

    /// Scenario: the athlete switches one sport family off for personal bests
    /// while the row names Everything.
    ///
    /// Expected behaviour: the row reads as Custom, as it does for a kind
    /// switch, and the family the athlete turned off is the one written.
    #[test]
    fn switching_a_sport_family_off_reports_custom() {
        let stored = NotificationPreferences {
            preset: Preset::Everything,
            ..Default::default()
        };
        let mut edited = stored.clone();
        edited.options.pr_sports = vec![crate::FfiSportFamily::Foot];
        let settled = settle_preset(Some(&stored), edited);
        assert_eq!(settled.preset, Preset::Custom);
        assert_eq!(settled.options.pr_sports, [crate::FfiSportFamily::Foot]);
    }

    /// Scenario: the athlete changes one switch after Big news only, which is
    /// the only way a row can differ from the preset it was set from.
    ///
    /// Expected behaviour: the row reads as Custom, and the switch the athlete
    /// set is the one that was written.
    #[test]
    fn editing_one_row_after_a_preset_reports_custom() {
        let mut stored = NotificationPreferences::default();
        stored.apply_preset(Preset::BigNewsOnly);
        let mut edited = stored.clone();
        edited.types.set(NotificationType::FasterThanUsual, true);
        let settled = settle_preset(Some(&stored), edited);
        assert_eq!(settled.preset, Preset::Custom);
        assert!(settled.types.faster_than_usual);
    }

    /// Scenario: a save that changes no switch, such as one that edits only the
    /// athlete's privacy answer or the PR source.
    ///
    /// Expected behaviour: the preset the row held is kept.
    #[test]
    fn a_save_that_changes_no_switch_keeps_the_preset() {
        let mut stored = NotificationPreferences::default();
        stored.apply_preset(Preset::BigNewsOnly);
        let mut edited = stored.clone();
        edited.options.pr_source = PrSource::Routes;
        assert_eq!(
            settle_preset(Some(&stored), edited).preset,
            Preset::BigNewsOnly
        );
    }

    /// Scenario: the athlete resets the row, which writes Everything with every
    /// switch on over a row that reads as Custom.
    ///
    /// Expected behaviour: the row reads as Everything, not Custom, because the
    /// preset it names changed along with the switches.
    #[test]
    fn reset_writes_everything_over_a_custom_row() {
        let mut stored = NotificationPreferences::default();
        stored.types.set(NotificationType::SectionPr, false);
        stored.preset = Preset::Custom;
        let reset = NotificationPreferences {
            preset: Preset::Everything,
            ..Default::default()
        };
        assert_eq!(
            settle_preset(Some(&stored), reset).preset,
            Preset::Everything
        );
    }

    /// Scenario: a row a released build wrote before presets existed, with every
    /// switch it knows on.
    ///
    /// Expected behaviour: it reads as Everything, and each kind is allowed
    /// through the gate the same as before the preset field was added.
    #[test]
    fn a_row_from_before_presets_reads_as_everything_with_its_gate_unchanged() {
        let stored = r#"{"enabled":true,"privacyAccepted":true,"categories":{"sectionPr":true,"fitnessMilestone":true,"slowerThanUsual":true}}"#;
        let preferences = NotificationPreferences::from_row(Some(stored));
        assert_eq!(preferences.preset, Preset::Everything);
        let gate = preferences.gate().unwrap();
        for kind in NOTIFICATION_TYPES {
            assert!(gate.allows(kind), "{} is on", kind.id());
        }
    }

    /// Scenario: a row from before presets existed, whose switches were set by
    /// hand to something no preset names.
    ///
    /// Expected behaviour: it reads as Custom rather than Everything, so the
    /// row does not claim a preset the switches do not hold.
    #[test]
    fn a_row_from_before_presets_with_hand_set_switches_reads_as_custom() {
        let stored = r#"{"enabled":true,"categories":{"sectionPr":false}}"#;
        assert_eq!(
            NotificationPreferences::from_row(Some(stored)).preset,
            Preset::Custom
        );
    }

    /// Expected behaviour: a row with no sport lists reads both empty, an
    /// unknown family name or a wrong type is ignored, and a repeat is kept once.
    #[test]
    fn the_sport_lists_read_empty_and_ignore_what_they_do_not_know() {
        use crate::FfiSportFamily::{Foot, Ride};
        let read = |row: &str| NotificationPreferences::from_row(Some(row)).options;
        let none = read(r#"{"enabled":true}"#);
        assert!(none.pr_sports.is_empty() && none.faster_sports.is_empty());
        let odd =
            read(r#"{"options":{"prSports":["foot","kayak",5,"foot"],"fasterSports":"ride"}}"#);
        assert_eq!(odd.pr_sports, vec![Foot]);
        assert!(odd.faster_sports.is_empty());
        let gate = read(r#"{"options":{"fasterSports":["ride"]}}"#);
        let gate = NotificationGate::new(NotificationTypes::default(), gate);
        assert!(
            !gate
                .for_family(Ride)
                .allows(NotificationType::FasterThanUsual)
        );
        assert!(gate.for_family(Ride).allows(NotificationType::SectionPr));
        assert!(
            gate.for_family(Foot)
                .allows(NotificationType::FasterThanUsual)
        );
    }

    /// A library with one activity of each sport given, and the tables the
    /// preferences row and the sport read reach.
    fn library_holding(sports: &[&str]) -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER);
             CREATE TABLE activity_metrics (activity_id TEXT PRIMARY KEY, distance REAL NOT NULL,
                 moving_time INTEGER NOT NULL, sport_type TEXT NOT NULL);",
        )
        .unwrap();
        for (n, sport) in sports.iter().enumerate() {
            conn.execute(
                "INSERT INTO activity_metrics VALUES (?1, 0, 0, ?2)",
                rusqlite::params![format!("activity-{n}"), sport],
            )
            .unwrap();
        }
        conn
    }

    /// Scenario: the library holds a run and a walk, which is the foot family,
    /// and the athlete has switched foot off for personal bests.
    ///
    /// Expected behaviour: the personal bests list has run on and foot off, in
    /// the engine's family order and no other family. The faster list has both
    /// on, since it was not changed. With no row stored, every family is on.
    #[test]
    fn the_sport_families_read_what_the_library_holds_and_which_are_on() {
        use crate::FfiSportFamily::{Foot, Run};
        let conn = library_holding(&["Run", "Walk"]);
        let mut stored = NotificationPreferences::default();
        stored.options.pr_sports = vec![Foot];
        write(&conn, &stored).unwrap();

        let families = sport_families(&conn);

        let choice = |family, on| crate::FfiSportFamilyChoice { family, on };
        assert_eq!(families.pr_sports, [choice(Run, true), choice(Foot, false)]);
        assert_eq!(
            families.faster_sports,
            [choice(Run, true), choice(Foot, true)]
        );
        let fresh = library_holding(&["Run"]);
        assert_eq!(sport_families(&fresh).pr_sports, [choice(Run, true)]);
    }

    #[test]
    fn an_enabled_row_carries_its_consent() {
        let preferences =
            NotificationPreferences::from_row(Some(r#"{"enabled":true,"privacyAccepted":false}"#));
        assert!(preferences.privacy_accepted);
        assert!(!NotificationPreferences::from_row(Some(r#"{"enabled":false}"#)).privacy_accepted);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_kind_has_its_own_id_and_reads_back_from_it() {
        let ids: std::collections::BTreeSet<&str> =
            NOTIFICATION_TYPES.iter().map(|kind| kind.id()).collect();
        assert_eq!(ids.len(), NOTIFICATION_TYPES.len());
        for kind in NOTIFICATION_TYPES {
            assert_eq!(NotificationType::from_id(kind.id()), Some(kind));
            let mut types = NotificationTypes::default();
            types.set(kind, !kind.default_on());
            let row = format!(
                r#"{{"enabled":true,"categories":{{"{}":{}}}}}"#,
                kind.id(),
                !kind.default_on()
            );
            let gate = NotificationPreferences::from_row(Some(&row))
                .gate()
                .unwrap();
            assert_eq!(gate, NotificationGate::from(types));
        }
        assert_eq!(NotificationType::from_id("nothing"), None);
    }

    /// The settings screen draws each kind's title and description from the
    /// keys here, which no source scan of `t('…')` reaches. A key the reference
    /// bundle lacks would draw as its own dotted path.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_kind_names_keys_the_reference_bundle_holds() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../src/i18n/locales/en-GB.json");
        let raw = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("the reference bundle at {}: {e}", path.display()));
        let bundle: Value = serde_json::from_str(&raw).expect("the bundle parses");
        let held = |key: &str| {
            key.split('.')
                .try_fold(&bundle, |node, part| node.get(part))
                .and_then(Value::as_str)
                .is_some_and(|text| !text.is_empty())
        };
        for kind in NOTIFICATION_TYPES {
            assert!(held(kind.label_key()), "{} has no title", kind.id());
            assert!(
                held(kind.description_key()),
                "{} has no description",
                kind.id()
            );
        }
    }
}
