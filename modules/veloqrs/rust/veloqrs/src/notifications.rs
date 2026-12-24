//! What one activity was worth, as a sentence, built where both a native push
//! handler and JavaScript can reach it.
//!
//! The ladder and the two renderings used to be TypeScript
//! (`src/features/insights/lib/activityHighlight.ts` and
//! `activityNotificationBody.ts`). A push handler that runs with no JavaScript
//! can fetch and index an activity and then had nothing to turn that into a
//! line for the tray, and porting the ladder to Kotlin would have left iOS to
//! port it again to Swift.
//!
//! The templates stay in TypeScript, where every other string in the app
//! lives. JavaScript pushes the resolved bundle for the current locale into
//! the engine on launch and on a locale change, and a handler reads whatever
//! was last pushed. The strings are persisted rather than held in
//! memory because the handler that needs them most is the one that cold-starts
//! the process, with no JavaScript in it to push anything.

use crate::clock::day_count;
use crate::persistence::settings::NotificationTemplates;
use crate::strength::muscles::{MUSCLES, muscle_name_key};
pub use crate::strength::records::RecordScope as StrengthScope;
use crate::widget_snapshot::{DatePattern, write_date};
use preferences::{MilestoneFamily, NotificationGate, NotificationType};

/// Roughly what an Android lock screen shows of a body before it collapses the
/// line. iOS is more generous, around four lines, but truncates mid-word with
/// no ellipsis, so one cap serves both.
pub const NOTIFICATION_BODY_MAX: usize = 60;

/// A route or section name inside a detail clause.
const MAX_PLACE_NAME: usize = 24;

/// Below this there is no room for a name, only for a fragment of one, so the
/// activity name is dropped instead.
const MIN_NAME_TAIL: usize = 8;

/// Below this a place name is a fragment rather than a name, so the template
/// gets what is left and the cap does the rest.
const MIN_PLACE_NAME: usize = 6;

const SEPARATOR: &str = " - ";

/// Between a finding and the section summary that follows it.
const SUMMARY_SEPARATOR: &str = " · ";

/// The templates a sentence is built from, taken off whatever the last
/// push stored.
///
/// A struct rather than the stored map: a rung that reaches for a key the
/// bundle has not got is a compile error here instead of a dotted path on a
/// lock screen. `from_stored` is the one place the two shapes meet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Templates {
    pub title_pr: String,
    pub title_faster: String,
    pub title_recorded: String,
    pub a_section: String,
    pub route_pr: String,
    pub route_pr_delta: String,
    pub route_pr_unnamed: String,
    pub route_pr_unnamed_delta: String,
    pub section_pr: String,
    pub section_pr_delta: String,
    /// `{{name}}` and `{{delta}}`, for a gain measured on estimated laps.
    /// Absent from a bundle stored before it existed, which then states no gain.
    pub section_pr_estimated: Option<String>,
    pub section_pr_count: String,
    pub section_pr_many: String,
    /// The count-of-one form of `section_pr_many`, for languages whose plural clause is wrong at 1.
    pub section_pr_many_one: String,
    pub faster_on_route: String,
    pub faster_on_route_delta: String,
    /// `{{count}}`, the attempts a record is the fastest of, written to follow
    /// the sentence. `None` for a bundle stored before the key joined it,
    /// which words the record without the count.
    pub pr_attempts: Option<String>,
    /// The same when the history before the synced window is not stored.
    pub pr_attempts_stored: Option<String>,
    /// `{{current}}` watts and `{{change}}` watts gained.
    pub ftp_milestone: String,
    /// `{{current}}`, a run's critical speed as a pace with its unit, and
    /// `{{delta}}`, the time it gained over that unit. Absent from a bundle
    /// stored before it existed, which then states no pace step.
    pub pace_milestone: Option<String>,
    /// The same for a swim's CSS.
    pub swim_pace_milestone: Option<String>,
    /// `{{value}}` whole seconds in the locale's unit, for a delta under a minute.
    pub seconds_value: String,
    /// `{{muscles}}`, the names of the muscle groups a strength session worked.
    /// `None` for a bundle stored before the key joined it, which reads a
    /// strength session as having nothing to say.
    pub strength_muscles: Option<String>,
    /// Each muscle slug and its name in the locale, as the strength screen
    /// prints it. A slug the bundle does not name is left out of the clause.
    pub muscle_names: std::collections::BTreeMap<String, String>,
    /// The clauses a strength volume record is written with. `None` for a
    /// bundle stored before they joined it, which reads a record session as
    /// the muscles it worked.
    pub strength_records: Option<StrengthRecordTemplates>,
    /// The locale's day and month, for a record's "since", and the same with
    /// the year for a day a year or more back. `None` in a bundle stored
    /// before they joined it, which writes the date as `2026-03-03`.
    pub month_day: Option<DatePattern>,
    pub month_day_year: Option<DatePattern>,
    /// The clauses of the findings against usual and of a new section. `None`
    /// in a bundle stored before they joined it, which leaves those findings
    /// unwritten and the plain entry standing.
    pub usual: Option<UsualTemplates>,
}

/// The clauses of a finding against usual, and of a section this activity
/// found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UsualTemplates {
    /// `{{faster}}` of `{{total}}` sections faster than usual.
    pub section_summary: String,
    /// The same with `{{slower}}`, the sections slower than usual.
    pub section_summary_slower: String,
    /// `{{name}}` and `{{delta}}`: a route done slower than usual.
    pub slower_on_route: String,
    /// `{{name}}` and `{{delta}}`: a section done slower than usual.
    pub slower_on_section: String,
    /// `{{name}}`: a section this activity found.
    pub new_section: String,
    /// A section this activity found, with no name to show.
    pub new_section_unnamed: String,
}

/// The five clauses of a strength volume record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StrengthRecordTemplates {
    /// The session's volume, the most of any session.
    pub session_ever: String,
    /// `{{date}}`: the session's volume, the most since that day.
    pub session_since: String,
    /// `{{muscle}}`: one muscle group's volume, the most of any session.
    pub muscle_ever: String,
    /// `{{muscle}}` and `{{date}}`: one muscle group's, the most since that day.
    pub muscle_since: String,
    /// The calendar month's volume, the most of any month.
    pub month: String,
}

/// The enriched notification for one activity, and the same finding whole.
///
/// A screen has room the lock screen does not and must say the same thing, so
/// one ladder and one set of templates answer both: `body` is capped and gives
/// the place name back until the clause fits, `sentence` gives up nothing.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityNotification {
    /// `pr`, `faster` or `recorded`: which rung won, and so which title.
    pub tier: String,
    pub title: String,
    /// Empty when the ladder found nothing worth a push. That is how the tray
    /// decision takes the generic entry down rather than reposting the ride
    /// back at the athlete.
    pub body: String,
    /// The finding with no name given up to the cap, `None` for `none`.
    pub sentence: Option<String>,
}

/// The channel type of an entry no registry kind gates.
pub const RECORDED_TYPE: &str = "recorded";

/// Which rung the finding came from, and so which title goes with it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tier {
    Pr,
    Faster,
    Recorded,
}

impl Tier {
    fn as_str(self) -> &'static str {
        match self {
            Tier::Pr => "pr",
            Tier::Faster => "faster",
            Tier::Recorded => "recorded",
        }
    }

    fn title(self, strings: &Templates) -> String {
        match self {
            Tier::Pr => strings.title_pr.clone(),
            Tier::Faster => strings.title_faster.clone(),
            Tier::Recorded => strings.title_recorded.clone(),
        }
    }
}

/// What a personal best is the fastest of: the attempts the route or section
/// screen counts, and whether the history before the synced window is held.
///
/// `attempts` is zero when the count is unknown, which words the finding with
/// no count.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PrScope {
    pub attempts: u32,
    pub partial: bool,
}

impl PrScope {
    /// The clause that follows the sentence, or empty when it has no count.
    fn clause(self, strings: &Templates) -> String {
        if self.attempts == 0 {
            return String::new();
        }
        let template = if self.partial {
            &strings.pr_attempts_stored
        } else {
            &strings.pr_attempts
        };
        template
            .as_deref()
            .map(|t| interpolate(t, &[("count", &self.attempts.to_string())]))
            .unwrap_or_default()
    }
}

/// One rung's finding. Every seconds field is a real comparison or `None`: a
/// claim the engine could not support is absent rather than zero.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Highlight {
    /// A personal best over a matched route the athlete has named.
    RoutePr {
        route_name: String,
        improvement_seconds: Option<u32>,
        scope: PrScope,
    },
    /// A personal best over one section. `named` is false for an unnamed one.
    SectionPr {
        section_name: String,
        named: bool,
        improvement_seconds: Option<u32>,
        /// The gain was measured on estimated laps, so it is worded as one.
        estimated: bool,
        scope: PrScope,
    },
    /// Personal bests over several sections at once.
    SectionPrMany {
        section_name: String,
        named: bool,
        count: u32,
    },
    /// A personal best over a route with no name to show.
    RoutePrUnnamed {
        improvement_seconds: Option<u32>,
        scope: PrScope,
    },
    /// Faster than usual on the route, by the route insights' rule.
    /// `gain_seconds` is the change between the two median windows, never the
    /// gap to the best.
    FasterOnRoute {
        route_name: String,
        gain_seconds: Option<u32>,
    },
    /// The athlete's FTP crossed the milestone step on the day of this ride.
    FtpMilestone {
        current_watts: u16,
        change_watts: u32,
    },
    /// The critical speed of a run, or the CSS of a swim, that this activity
    /// raised. `current` is the new figure as a pace with its unit, as the
    /// screens print it, and `saved_seconds` the time it gained over that
    /// unit.
    PaceMilestone {
        swim: bool,
        current: String,
        saved_seconds: u32,
    },
    /// The muscle groups a strength session worked, as slugs, most worked
    /// first.
    StrengthMuscles { muscles: Vec<String> },
    /// A strength session that set a volume record. `on` is the session's own
    /// day, and `since` the day of the last session that lifted more, `None`
    /// when none ever did.
    StrengthRecord {
        scope: StrengthScope,
        on: chrono::NaiveDate,
        since: Option<chrono::NaiveDate>,
    },
    /// Sections done faster than usual, out of those this activity crossed,
    /// and those done slower when the slower kind is on.
    SectionSummary(SectionSummary),
    /// A named route done slower than usual, by `gap_seconds`.
    SlowerOnRoute {
        route_name: String,
        gap_seconds: u32,
    },
    /// A named section done slower than usual, by `gap_seconds`.
    SlowerOnSection {
        section_name: String,
        gap_seconds: u32,
    },
    /// A section that came into being with this activity.
    NewSection { section_name: String, named: bool },
    /// Nothing worth a push, so there is no notification.
    None,
}

/// How many of an activity's sections it did faster and slower than usual.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SectionSummary {
    pub faster: u32,
    /// Zero when the slower kind is off.
    pub slower: u32,
    pub total: u32,
}

/// The registry kind that gates the finding a rung names, as
/// [`Highlight::notification_type`] answers it, for a rung read back from a
/// stored claim. A rung this version does not know, or none, is `recorded`.
pub fn kind_for_rung(rung: &str) -> &'static str {
    use preferences::NotificationType as Kind;
    match rung {
        "route_pr" | "section_pr" | "section_pr_many" | "route_pr_unnamed" | "strength_record" => {
            Kind::SectionPr.id()
        }
        "faster_on_route" | "section_summary" => Kind::FasterThanUsual.id(),
        "ftp_milestone" | "pace_milestone" => Kind::FitnessMilestone.id(),
        "slower_on_route" | "slower_on_section" => Kind::SlowerThanUsual.id(),
        "strength_muscles" => Kind::StrengthSession.id(),
        "new_section" => Kind::NewSection.id(),
        _ => RECORDED_TYPE,
    }
}

impl Highlight {
    /// The rung the finding came from, as a claim record stores it.
    pub fn rung(&self) -> &'static str {
        match self {
            Highlight::RoutePr { .. } => "route_pr",
            Highlight::SectionPr { .. } => "section_pr",
            Highlight::SectionPrMany { .. } => "section_pr_many",
            Highlight::RoutePrUnnamed { .. } => "route_pr_unnamed",
            Highlight::FasterOnRoute { .. } => "faster_on_route",
            Highlight::FtpMilestone { .. } => "ftp_milestone",
            Highlight::PaceMilestone { .. } => "pace_milestone",
            Highlight::StrengthMuscles { .. } => "strength_muscles",
            Highlight::StrengthRecord { .. } => "strength_record",
            Highlight::SectionSummary(_) => "section_summary",
            Highlight::SlowerOnRoute { .. } => "slower_on_route",
            Highlight::SlowerOnSection { .. } => "slower_on_section",
            Highlight::NewSection { .. } => "new_section",
            Highlight::None => "none",
        }
    }

    /// The id of the registry kind that gates this finding, which names the
    /// Android channel it posts on, or `recorded` for a finding no kind gates.
    pub fn notification_type(&self) -> &'static str {
        use preferences::NotificationType as Kind;
        match self {
            Highlight::RoutePr { .. }
            | Highlight::SectionPr { .. }
            | Highlight::SectionPrMany { .. }
            | Highlight::RoutePrUnnamed { .. }
            | Highlight::StrengthRecord { .. } => Kind::SectionPr.id(),
            Highlight::FasterOnRoute { .. } | Highlight::SectionSummary(_) => {
                Kind::FasterThanUsual.id()
            }
            Highlight::FtpMilestone { .. } | Highlight::PaceMilestone { .. } => {
                Kind::FitnessMilestone.id()
            }
            Highlight::SlowerOnRoute { .. } | Highlight::SlowerOnSection { .. } => {
                Kind::SlowerThanUsual.id()
            }
            Highlight::StrengthMuscles { .. } => Kind::StrengthSession.id(),
            Highlight::NewSection { .. } => Kind::NewSection.id(),
            Highlight::None => RECORDED_TYPE,
        }
    }

    fn tier(&self) -> Tier {
        match self {
            Highlight::RoutePr { .. }
            | Highlight::SectionPr { .. }
            | Highlight::SectionPrMany { .. }
            | Highlight::RoutePrUnnamed { .. }
            | Highlight::StrengthRecord { .. } => Tier::Pr,
            Highlight::FasterOnRoute { .. } => Tier::Faster,
            Highlight::FtpMilestone { .. }
            | Highlight::PaceMilestone { .. }
            | Highlight::StrengthMuscles { .. }
            | Highlight::SectionSummary(_)
            | Highlight::SlowerOnRoute { .. }
            | Highlight::SlowerOnSection { .. }
            | Highlight::NewSection { .. }
            | Highlight::None => Tier::Recorded,
        }
    }
}

/// The version of [`ClaimFacts`]' shape, stored with each record so a reader
/// knows which fields a row can carry.
pub const CLAIM_FACTS_VERSION: u32 = 2;

/// The numbers a finding was judged on, read in the same snapshot as the
/// finding, so a record of the claim can show why it was made after a recut,
/// a regroup or a new attempt has moved the screens.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimFacts {
    pub version: u32,
    /// The sport the sections were compared within.
    pub sport_type: Option<String>,
    pub announce_prs: bool,
    pub announce_milestones: bool,
    pub detection_enabled: bool,
    /// The activity's route verdict and the bucket behind it, whichever rung
    /// won, so a route rung that was passed over says why.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub route: Option<RouteFacts>,
    /// Every section this activity holds the record on, most visited first.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub sections: Vec<SectionFacts>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub milestone: Option<MilestoneFacts>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub muscles: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strength_record: Option<StrengthRecordFacts>,
    /// How the activity did against usual on its sections, and a section it
    /// found. Since version 2.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usual: Option<UsualFacts>,
}

impl ClaimFacts {
    fn gated(gate: &NotificationGate) -> Self {
        ClaimFacts {
            version: CLAIM_FACTS_VERSION,
            sport_type: None,
            announce_prs: gate.allows(NotificationType::SectionPr),
            announce_milestones: gate.allows(NotificationType::FitnessMilestone),
            detection_enabled: false,
            route: None,
            sections: Vec::new(),
            milestone: None,
            muscles: Vec::new(),
            strength_record: None,
            usual: None,
        }
    }

    /// The strength finding's own figures, replacing any an earlier finding
    /// for the session left.
    fn note_strength(&mut self, highlight: &Highlight) {
        self.muscles.clear();
        self.strength_record = None;
        match highlight {
            Highlight::StrengthMuscles { muscles } => self.muscles = muscles.clone(),
            Highlight::StrengthRecord { scope, on, since } => {
                let day = |d: &chrono::NaiveDate| d.format("%Y-%m-%d").to_string();
                let (scope, muscle) = match scope {
                    StrengthScope::Session => ("session", None),
                    StrengthScope::Muscle(slug) => ("muscle", Some(slug.clone())),
                    StrengthScope::Month => ("month", None),
                };
                self.strength_record = Some(StrengthRecordFacts {
                    scope: scope.to_string(),
                    muscle,
                    on: day(on),
                    since: since.as_ref().map(day),
                });
            }
            _ => {}
        }
    }
}

/// The section counts against usual the summary and slower rungs read, and
/// the section the activity found, as a claim records them.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsualFacts {
    pub announce_slower: bool,
    /// Sections the activity has a time on in its sport.
    /// Unit: count.
    pub total: u32,
    /// Unit: count.
    pub faster: u32,
    /// Unit: count.
    pub slower: u32,
    /// The name of the section the activity found.
    pub new_section: Option<String>,
}

/// The volume record a strength session set, as its claim records it.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrengthRecordFacts {
    /// `session`, `muscle` or `month`.
    pub scope: String,
    pub muscle: Option<String>,
    pub on: String,
    /// The day of the last session that lifted more, `None` when none did.
    pub since: Option<String>,
}

/// The route highlight as the ladder read it, and what it compared.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteFacts {
    pub route_id: String,
    pub named: bool,
    pub is_pr: bool,
    /// Unit: code.
    pub trend: i8,
    /// Unit: second.
    pub trend_seconds: Option<f64>,
    /// How much quicker than usual, as faster than usual states it.
    /// Unit: second.
    pub usual_gap_seconds: Option<f64>,
    /// How much slower than usual, as slower than usual states it.
    /// Unit: second.
    pub usual_loss_seconds: Option<f64>,
    /// Unit: second.
    pub pr_improvement_seconds: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bucket: Option<crate::persistence::fitness::derivations::highlights::RouteComparison>,
}

/// One section the activity holds the record on, and the lap it beat.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SectionFacts {
    pub section_id: String,
    pub named: bool,
    pub reverse: bool,
    /// Unit: second.
    pub lap_time: f64,
    pub lap_estimated: bool,
    /// Unit: second.
    pub rival_time: f64,
    pub rival_activity_id: String,
    pub rival_estimated: bool,
    /// This activity's laps on the section.
    /// Unit: count.
    pub laps: u32,
    /// Laps on the section in the sport, which orders the sections and so
    /// picks the one named.
    /// Unit: count.
    pub visits: u32,
}

/// The fitness step a milestone announced, with the figures either side of it.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum MilestoneFacts {
    /// The eFTP change the ride itself recorded.
    Ftp {
        /// Unit: watt.
        before_watts: f64,
        /// Unit: watt.
        after_watts: f64,
        day: String,
    },
    /// The critical speed step of a run, or the CSS step of a swim, from the
    /// snapshot before to the one naming this activity.
    Pace {
        swim: bool,
        /// Unit: metre_per_second.
        before_metres_per_second: f64,
        /// Unit: metre_per_second.
        after_metres_per_second: f64,
        day: String,
    },
}

/// A resolved finding with what it was judged on.
#[derive(Debug, Clone, PartialEq)]
pub struct Resolved {
    pub highlight: Highlight,
    /// The section summary that follows the finding: `None` when the finding
    /// is the summary itself, or there is none to give.
    pub summary: Option<SectionSummary>,
    /// The step to write down once the sentence is the entry.
    pub mark: Option<MilestoneMark>,
    pub facts: ClaimFacts,
}

/// A built notification with the finding behind it, for the caller that
/// posts it and records the claim.
#[derive(Debug, Clone, PartialEq)]
pub struct Built {
    pub notification: FfiActivityNotification,
    pub mark: Option<MilestoneMark>,
    pub rung: &'static str,
    /// [`Highlight::notification_type`] of the finding.
    pub kind: &'static str,
    pub locale: String,
    pub facts: ClaimFacts,
}

// ============================================================================
// Rendering
// ============================================================================

/// What JavaScript's `String.prototype.length` counts, which is what every
/// cap here was sized against. A name with an emoji in it is two units per
/// emoji to `.length` and one `char` to Rust, and the two renderings have to
/// cut in the same place or the screen and the lock screen disagree.
fn units(value: &str) -> usize {
    value.chars().map(char::len_utf16).sum()
}

/// Trim to `max` units, marking the cut, so a name never runs off the end
/// silently.
fn trim(value: &str, max: usize) -> String {
    if units(value) <= max {
        return value.to_string();
    }
    // `max - 1` leaves room for the ellipsis. A cut that would land inside a
    // surrogate pair takes the whole character rather than half of one.
    let mut taken = 0usize;
    let mut out = String::new();
    for c in value.chars() {
        let next = taken + c.len_utf16();
        if next > max.saturating_sub(1) {
            break;
        }
        out.push(c);
        taken = next;
    }
    format!("{}\u{2026}", out.trim_end())
}

/// Substitute `{{name}}`, `{{delta}}` and `{{count}}` into a template.
///
/// The bundles carry no plural suffixes, checked across all seventeen: every
/// count template is one flat string, so i18next's plural resolution is not
/// something this has to reproduce.
fn interpolate(template: &str, params: &[(&str, &str)]) -> String {
    let mut out = template.to_string();
    for (key, value) in params {
        out = out.replace(&format!("{{{{{key}}}}}"), value);
    }
    out
}

/// A detail clause that fits, by giving the place name back to the template
/// until it does.
///
/// `MAX_PLACE_NAME` was sized against the English templates, and a translated
/// one is longer: "Faster than usual on X (2:34 faster)" is 56 characters in
/// English and 72 in Portuguese, so the clause cleared the cap on its own with
/// no name left to give and the lock screen dropped the delta. The delta is
/// the finding, so the name yields to it, and the clause is only cut outright
/// when there is no name left to take.
fn fit_detail(render: impl Fn(&str) -> String, raw_name: &str) -> String {
    let mut cap = MAX_PLACE_NAME;
    let mut out = render(&trim(raw_name, cap));
    while units(&out) > NOTIFICATION_BODY_MAX && cap > MIN_PLACE_NAME {
        cap = MIN_PLACE_NAME.max(cap.saturating_sub(units(&out) - NOTIFICATION_BODY_MAX));
        out = render(&trim(raw_name, cap));
    }
    out
}

/// The finding whole: the full place name and no cap.
fn whole(render: impl Fn(&str) -> String, raw_name: &str) -> String {
    render(raw_name)
}

/// The finding first, the activity name second.
///
/// The name used to lead, so a long one plus a user-renamed route pushed the
/// PR and its delta past the collapse, and the athlete saw only what they had
/// just uploaded. The detail is never truncated: it is the only reason the
/// enrichment pipeline exists. The name gives way, and is dropped outright
/// when what is left of it would be a fragment.
fn compose(detail: &str, activity_name: &str) -> String {
    // No name means no activity to describe: the ingest failed and the only
    // string available used to be the notification's own title.
    if activity_name.is_empty() {
        return detail.to_string();
    }
    let room = NOTIFICATION_BODY_MAX
        .saturating_sub(units(detail))
        .saturating_sub(units(SEPARATOR));
    if room < MIN_NAME_TAIL {
        return detail.to_string();
    }
    format!("{detail}{SEPARATOR}{}", trim(activity_name, room))
}

/// Format a time difference compactly: "12 s" under a minute, in the unit the
/// bundle carries, and "1:05" at or above. Unsigned; the surrounding wording
/// carries direction.
fn format_duration_delta(seconds: u32, strings: &Templates) -> String {
    if seconds < 60 {
        return interpolate(&strings.seconds_value, &[("value", &seconds.to_string())]);
    }
    crate::units::format_duration(f64::from(seconds))
}

/// An unnamed section reads as "a section" rather than as an empty name.
fn section_place<'a>(name: &'a str, named: bool, strings: &'a Templates) -> &'a str {
    if named { name } else { &strings.a_section }
}

/// A record's "since" day in the locale's order. A day in this year reads as
/// its latest occurrence, so the year is written only for a day in another
/// year, and only when `with_year` allows it.
fn since_date(
    day: chrono::NaiveDate,
    on: chrono::NaiveDate,
    strings: &Templates,
    with_year: bool,
) -> String {
    let other_year = veloq_link::window::year_differs(day_count(day), day_count(on));
    let pattern = if with_year && other_year {
        strings.month_day_year.as_ref()
    } else {
        strings.month_day.as_ref()
    };
    pattern
        .and_then(|pattern| write_date(pattern, day))
        .unwrap_or_else(|| day.format("%Y-%m-%d").to_string())
}

/// A personal best sentence with its count clause.
///
/// The delta is the finding and the name yields first, but when the count
/// clause still pushes the body past the cap the delta goes before the count
/// does: a count the athlete cannot read leaves the record unqualified.
fn fit_pr(
    fit: FitFn<'_>,
    scope: PrScope,
    strings: &Templates,
    delta: Option<u32>,
    name: &str,
    sentence: impl Fn(Option<u32>, &str) -> String,
) -> String {
    let clause = scope.clause(strings);
    let build = |delta: Option<u32>| fit(&|place| sentence(delta, place) + &clause, name);
    let out = build(delta);
    if delta.is_some() && !clause.is_empty() && units(&out) > NOTIFICATION_BODY_MAX {
        return build(None);
    }
    out
}

/// The section summary as a clause, with its slower count when `with_slower`
/// and there is one to give.
fn summary_clause(
    summary: &SectionSummary,
    strings: &Templates,
    with_slower: bool,
) -> Option<String> {
    let templates = strings.usual.as_ref()?;
    let faster = summary.faster.to_string();
    let total = summary.total.to_string();
    Some(if with_slower && summary.slower > 0 {
        interpolate(
            &templates.section_summary_slower,
            &[
                ("faster", &faster),
                ("total", &total),
                ("slower", &summary.slower.to_string()),
            ],
        )
    } else {
        interpolate(
            &templates.section_summary,
            &[("faster", &faster), ("total", &total)],
        )
    })
}

/// The finding followed by the section summary, when the whole fits inside
/// `limit`. The slower count gives way first, then the summary, and the
/// finding never does.
fn with_summary(
    clause: String,
    summary: Option<&SectionSummary>,
    strings: &Templates,
    limit: usize,
) -> String {
    let Some(summary) = summary else {
        return clause;
    };
    [true, false]
        .into_iter()
        .filter_map(|with_slower| summary_clause(summary, strings, with_slower))
        .map(|text| format!("{clause}{SUMMARY_SEPARATOR}{text}"))
        .find(|joined| units(joined) <= limit)
        .unwrap_or(clause)
}
/// Fits a sentence to the cap: a builder over a string, and the name.
type FitFn<'a> = &'a dyn Fn(&dyn Fn(&str) -> String, &str) -> String;

fn render(
    highlight: &Highlight,
    strings: &Templates,
    fit: impl Fn(&dyn Fn(&str) -> String, &str) -> String,
    limit: usize,
) -> Option<String> {
    match highlight {
        Highlight::RoutePr {
            route_name,
            improvement_seconds,
            scope,
        } => Some(fit_pr(
            &fit,
            *scope,
            strings,
            *improvement_seconds,
            route_name,
            |delta, place| match delta {
                Some(delta) => interpolate(
                    &strings.route_pr_delta,
                    &[
                        ("name", place),
                        ("delta", &format_duration_delta(delta, strings)),
                    ],
                ),
                None => interpolate(&strings.route_pr, &[("name", place)]),
            },
        )),
        Highlight::SectionPr {
            section_name,
            named,
            improvement_seconds,
            estimated,
            scope,
        } => Some(fit_pr(
            &fit,
            *scope,
            strings,
            *improvement_seconds,
            section_place(section_name, *named, strings),
            |delta, place| match (delta, estimated, &strings.section_pr_estimated) {
                (Some(delta), true, Some(template)) => interpolate(
                    template,
                    &[
                        ("name", place),
                        ("delta", &format_duration_delta(delta, strings)),
                    ],
                ),
                // An estimated gain with no template to word it states none.
                (Some(_), true, None) | (None, _, _) => {
                    interpolate(&strings.section_pr, &[("name", place)])
                }
                (Some(delta), false, _) => interpolate(
                    &strings.section_pr_delta,
                    &[
                        ("name", place),
                        ("delta", &format_duration_delta(delta, strings)),
                    ],
                ),
            },
        )),
        Highlight::SectionPrMany {
            section_name,
            named,
            count,
        } => Some(if *named {
            let rest = count - 1;
            fit(
                &|place| {
                    if rest == 1 {
                        interpolate(&strings.section_pr_many_one, &[("name", place)])
                    } else {
                        interpolate(
                            &strings.section_pr_many,
                            &[("name", place), ("count", &rest.to_string())],
                        )
                    }
                },
                section_name,
            )
        } else {
            interpolate(&strings.section_pr_count, &[("count", &count.to_string())])
        }),
        Highlight::RoutePrUnnamed {
            improvement_seconds,
            scope,
        } => Some(fit_pr(
            &|build: &dyn Fn(&str) -> String, _: &str| build(""),
            *scope,
            strings,
            *improvement_seconds,
            "",
            |delta, _| match delta {
                Some(delta) => interpolate(
                    &strings.route_pr_unnamed_delta,
                    &[("delta", &format_duration_delta(delta, strings))],
                ),
                None => strings.route_pr_unnamed.clone(),
            },
        )),
        Highlight::FasterOnRoute {
            route_name,
            gain_seconds,
        } => Some(fit(
            &|place| match gain_seconds {
                Some(delta) => interpolate(
                    &strings.faster_on_route_delta,
                    &[
                        ("name", place),
                        ("delta", &format_duration_delta(*delta, strings)),
                    ],
                ),
                None => interpolate(&strings.faster_on_route, &[("name", place)]),
            },
            route_name,
        )),
        Highlight::FtpMilestone {
            current_watts,
            change_watts,
        } => Some(interpolate(
            &strings.ftp_milestone,
            &[
                ("current", &current_watts.to_string()),
                ("change", &change_watts.to_string()),
            ],
        )),
        Highlight::PaceMilestone {
            swim,
            current,
            saved_seconds,
        } => {
            let template = if *swim {
                strings.swim_pace_milestone.as_ref()
            } else {
                strings.pace_milestone.as_ref()
            }?;
            Some(interpolate(
                template,
                &[
                    ("current", current),
                    ("delta", &format_duration_delta(*saved_seconds, strings)),
                ],
            ))
        }
        Highlight::StrengthMuscles { muscles } => {
            let names: Vec<&str> = muscles
                .iter()
                .filter_map(|slug| strings.muscle_names.get(slug))
                .map(String::as_str)
                .collect();
            if names.is_empty() {
                return None;
            }
            let template = strings.strength_muscles.as_ref()?;
            // The list gives up its last names until the clause fits, so the
            // lock screen never cuts one in half.
            let clause =
                |kept: usize| interpolate(template, &[("muscles", &names[..kept].join(", "))]);
            let kept = (1..=names.len())
                .rev()
                .find(|kept| units(&clause(*kept)) <= limit)
                .unwrap_or(1);
            Some(clause(kept))
        }
        Highlight::StrengthRecord { scope, on, since } => {
            let templates = strings.strength_records.as_ref()?;
            let clause = |date: Option<String>| -> Option<String> {
                Some(match (scope, date) {
                    (StrengthScope::Session, None) => templates.session_ever.clone(),
                    (StrengthScope::Session, Some(date)) => {
                        interpolate(&templates.session_since, &[("date", &date)])
                    }
                    (StrengthScope::Muscle(slug), date) => {
                        let muscle = strings.muscle_names.get(slug)?;
                        match date {
                            None => interpolate(&templates.muscle_ever, &[("muscle", muscle)]),
                            Some(date) => interpolate(
                                &templates.muscle_since,
                                &[("muscle", muscle), ("date", &date)],
                            ),
                        }
                    }
                    (StrengthScope::Month, _) => templates.month.clone(),
                })
            };
            let written = clause(since.map(|day| since_date(day, *on, strings, true)))?;
            // The year gives way when the clause will not fit. The day it leaves
            // reads as its latest occurrence, which is later than the one meant,
            // so the claim is weaker but still true.
            match since {
                Some(day) if units(&written) > limit => {
                    clause(Some(since_date(*day, *on, strings, false)))
                }
                _ => Some(written),
            }
        }
        Highlight::SectionSummary(summary) => {
            let full = summary_clause(summary, strings, true)?;
            if units(&full) <= limit {
                Some(full)
            } else {
                summary_clause(summary, strings, false)
            }
        }
        Highlight::SlowerOnRoute {
            route_name,
            gap_seconds,
        } => {
            let template = &strings.usual.as_ref()?.slower_on_route;
            let delta = format_duration_delta(*gap_seconds, strings);
            Some(fit(
                &|place| interpolate(template, &[("name", place), ("delta", &delta)]),
                route_name,
            ))
        }
        Highlight::SlowerOnSection {
            section_name,
            gap_seconds,
        } => {
            let template = &strings.usual.as_ref()?.slower_on_section;
            let delta = format_duration_delta(*gap_seconds, strings);
            Some(fit(
                &|place| interpolate(template, &[("name", place), ("delta", &delta)]),
                section_name,
            ))
        }
        Highlight::NewSection {
            section_name,
            named,
        } => {
            let templates = strings.usual.as_ref()?;
            Some(if *named {
                fit(
                    &|place| interpolate(&templates.new_section, &[("name", place)]),
                    section_name,
                )
            } else {
                templates.new_section_unnamed.clone()
            })
        }
        Highlight::None => None,
    }
}

/// The finding as a lock-screen clause, or `None` when there is nothing to say.
pub fn highlight_detail(highlight: &Highlight, strings: &Templates) -> Option<String> {
    render(
        highlight,
        strings,
        |r, name| fit_detail(r, name),
        NOTIFICATION_BODY_MAX,
    )
}

/// The same finding with nothing given up, for a screen.
pub fn highlight_sentence(highlight: &Highlight, strings: &Templates) -> Option<String> {
    render(highlight, strings, |r, name| whole(r, name), usize::MAX)
}

/// Build the notification for a resolved finding: title, capped body, and the
/// sentence whole.
#[cfg(test)]
pub fn notification_for(
    highlight: &Highlight,
    activity_name: &str,
    strings: &Templates,
) -> FfiActivityNotification {
    notification_with_summary(highlight, None, activity_name, strings)
}

/// [`notification_for`] with the section summary after the finding, where
/// there is room for it on the lock screen and always in the sentence.
pub fn notification_with_summary(
    highlight: &Highlight,
    summary: Option<&SectionSummary>,
    activity_name: &str,
    strings: &Templates,
) -> FfiActivityNotification {
    let tier = highlight.tier();
    // The cap binds on what is posted, not on the name alone. A clause with no
    // name left to give up is cut here rather than by the lock screen.
    let clause = highlight_detail(highlight, strings)
        .map(|d| trim(&d, NOTIFICATION_BODY_MAX))
        .map(|d| with_summary(d, summary, strings, NOTIFICATION_BODY_MAX));
    FfiActivityNotification {
        tier: tier.as_str().to_string(),
        title: tier.title(strings),
        body: clause
            .map(|c| compose(&c, activity_name))
            .unwrap_or_default(),
        sentence: highlight_sentence(highlight, strings)
            .map(|whole| with_summary(whole, summary, strings, usize::MAX)),
    }
}

// ============================================================================
// The ladder
// ============================================================================

/// The laps this activity's section PR was judged between, in the direction
/// it holds the record in: `None` when it holds none, or holds one with no
/// other outing to beat.
///
/// The delta a body states is the rival lap minus this one, rounded to the
/// nearest second, so a win under half a second rounds to zero, which the
/// caller treats as no delta, and it is an estimate when either lap is.
fn section_pr_comparison(
    result: &crate::types::SectionPerformanceResult,
    activity_id: &str,
) -> Option<(bool, crate::persistence::records::RecordComparison)> {
    for best in [
        result.best_forward_record.as_ref(),
        result.best_reverse_record.as_ref(),
    ]
    .into_iter()
    .flatten()
    {
        if best.activity_id != activity_id {
            continue;
        }
        if crate::persistence::records::is_section_record_pr(result, best) {
            let reverse = best.direction == "reverse";
            return crate::persistence::records::section_record_comparison(result, reverse)
                .map(|comparison| (reverse, comparison));
        }
    }
    None
}

/// The laps the section's record in the direction this activity holds it was
/// judged over, the figure it is the fastest of.
fn section_attempts(result: &crate::types::SectionPerformanceResult, activity_id: &str) -> u32 {
    [
        result.best_forward_record.as_ref(),
        result.best_reverse_record.as_ref(),
    ]
    .into_iter()
    .flatten()
    .find(|best| best.activity_id == activity_id)
    .map_or(0, |best| {
        crate::persistence::records::record_eligible_laps(result, best.direction == "reverse")
            .count() as u32
    })
}

/// What the section performance queries came back with, reduced to what the
/// ladder asks of them: how many of this activity's sections it holds the best
/// time on and which one is named first, how it did against usual on each,
/// and a section it found.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SectionFindings {
    pub count: u32,
    pub first_name: String,
    pub first_named: bool,
    pub first_improvement_seconds: Option<u32>,
    /// The first section's gain was measured on estimated laps.
    pub first_estimated: bool,
    /// Each section counted, in the order counted.
    pub facts: Vec<SectionFacts>,
    /// The outings in the direction the first PR was set, the figure it is
    /// the fastest of.
    pub first_attempts: u32,
    /// The sections this activity has a time on, in its sport.
    pub total: u32,
    /// Of those, the ones done faster than usual by a whole second or more.
    pub faster: u32,
    /// And the ones done slower than usual by a whole second or more.
    pub slower: u32,
    /// The first named section done slower than usual, in the order the
    /// sections are named in, and by how many whole seconds.
    pub first_slower: Option<(String, u32)>,
    /// A section that came into being with this activity: its name, and
    /// whether it has one.
    pub new_section: Option<(String, bool)>,
}

impl SectionFindings {
    /// The summary a finding carries: only when at least one section was
    /// faster than usual out of two or more, since "0 of 7 faster" says
    /// nothing and "1 of 1" is the section itself. Nothing is written while
    /// the faster kind is off, since the summary is a count of faster sections.
    /// The slower count is kept only while the slower kind is on.
    pub fn summary(&self, gate: &NotificationGate) -> Option<SectionSummary> {
        let faster_kept = gate.allows(NotificationType::FasterThanUsual);
        (faster_kept && self.faster > 0 && self.total >= 2).then(|| SectionSummary {
            faster: self.faster,
            slower: if gate.allows(NotificationType::SlowerThanUsual) {
                self.slower
            } else {
                0
            },
            total: self.total,
        })
    }
}

/// Walk the priority ladder, over what the engine answered rather than over
/// the engine.
///
/// A route PR, then a section PR, then a multi-section PR, then an unnamed
/// route PR, then a fitness milestone, then faster than usual on a route, then
/// the section summary, then slower than usual on a route and then on a
/// section, then a section this activity found. A strength session takes its
/// own path, whose record sits where the milestone does. There is no floor
/// rung: a distance-and-time line tells the athlete what they already know
/// they did, and it fired on every activity, so an athlete who commutes five
/// days a week got five pushes worth nothing. The plain entry stands instead.
///
/// `milestone` is the fitness step this activity caused, if any, found by
/// [`fitness_milestone_pooled`] from the engine's own rows. A rung whose kind
/// the gate does not allow is skipped, and the ride falls through to the next.
pub fn pick_highlight(
    route: Option<&crate::FfiActivityRouteHighlight>,
    sections: &SectionFindings,
    gate: &NotificationGate,
    milestone: Option<Highlight>,
) -> Highlight {
    // Achievements first, gated by the PR kind, then the matched-route
    // identity, then plain traversal counts.
    let route_pr = route.filter(|_| gate.allows_route_prs());
    if let Some(r) = route_pr.filter(|r| r.is_pr && !r.route_name.is_empty()) {
        return Highlight::RoutePr {
            route_name: r.route_name.clone(),
            improvement_seconds: r.pr_improvement_seconds.filter(|s| *s > 0),
            scope: PrScope::default(),
        };
    }
    if gate.allows_section_prs() {
        if sections.count == 1 {
            return Highlight::SectionPr {
                section_name: sections.first_name.clone(),
                named: sections.first_named,
                improvement_seconds: sections.first_improvement_seconds,
                estimated: sections.first_estimated,
                scope: PrScope::default(),
            };
        }
        if sections.count > 1 {
            return Highlight::SectionPrMany {
                section_name: sections.first_name.clone(),
                named: sections.first_named,
                count: sections.count,
            };
        }
    }
    if let Some(r) = route_pr.filter(|r| r.is_pr) {
        return Highlight::RoutePrUnnamed {
            improvement_seconds: r.pr_improvement_seconds.filter(|s| *s > 0),
            scope: PrScope::default(),
        };
    }

    if let Some(milestone) = milestone {
        return milestone;
    }

    // Faster than usual is said of this attempt's own time: the route's trend
    // is a verdict on the recent window, which this attempt can sit below.
    if let Some((r, gain)) = route
        .filter(|_| gate.allows(NotificationType::FasterThanUsual))
        .filter(|r| r.trend > 0 && !r.route_name.is_empty())
        .and_then(|r| Some((r, r.usual_gap_seconds?)))
    {
        return Highlight::FasterOnRoute {
            route_name: r.route_name.clone(),
            gain_seconds: Some(gain.round() as u32).filter(|s| *s >= 1),
        };
    }

    if let Some(summary) = sections.summary(gate) {
        return Highlight::SectionSummary(summary);
    }

    if gate.allows(NotificationType::SlowerThanUsual) {
        // Slower than usual is said of this attempt's own time, as faster is,
        // and under a second there is no claim.
        let route_gap = route
            .filter(|r| r.trend < 0 && !r.route_name.is_empty())
            .and_then(|r| r.usual_loss_seconds.map(|s| (s.round(), r)))
            .filter(|(gap, _)| *gap >= 1.0);
        if let Some((gap, r)) = route_gap {
            return Highlight::SlowerOnRoute {
                route_name: r.route_name.clone(),
                gap_seconds: gap as u32,
            };
        }
        if let Some((name, gap)) = &sections.first_slower {
            return Highlight::SlowerOnSection {
                section_name: name.clone(),
                gap_seconds: *gap,
            };
        }
    }

    if let Some((name, named)) = sections
        .new_section
        .as_ref()
        .filter(|_| gate.allows(NotificationType::NewSection))
    {
        return Highlight::NewSection {
            section_name: name.clone(),
            named: *named,
        };
    }
    // A named route with no verdict on the time, and riding through a section,
    // are not results. Only notable rides notify, so this stops here and the
    // plain entry says the activity arrived.
    Highlight::None
}

/// A personal best worded with what it is the fastest of.
///
/// `route_attempts` and the sections' own count come from the same reads the
/// route and section screens use, and `partial` says history before the
/// synced window is not stored, so the count is of what the device holds.
pub fn scoped(
    highlight: Highlight,
    route_attempts: u32,
    sections: &SectionFindings,
    partial: bool,
) -> Highlight {
    match highlight {
        Highlight::RoutePr {
            route_name,
            improvement_seconds,
            ..
        } => Highlight::RoutePr {
            route_name,
            improvement_seconds,
            scope: PrScope {
                attempts: route_attempts,
                partial,
            },
        },
        Highlight::RoutePrUnnamed {
            improvement_seconds,
            ..
        } => Highlight::RoutePrUnnamed {
            improvement_seconds,
            scope: PrScope {
                attempts: route_attempts,
                partial,
            },
        },
        Highlight::SectionPr {
            section_name,
            named,
            improvement_seconds,
            estimated,
            ..
        } => Highlight::SectionPr {
            section_name,
            named,
            improvement_seconds,
            estimated,
            scope: PrScope {
                attempts: sections.first_attempts,
                partial,
            },
        },
        other => other,
    }
}

/// The smallest FTP step, in watts, that is a milestone until the athlete sets
/// another.
const MIN_FTP_STEP_WATTS: u32 = 5;

/// The fitness step an activity caused, read from committed rows.
///
/// FTP is the eFTP step the engine recorded for this very activity, from the
/// accepted figure before it to the figure after it, when that is
/// the athlete's FTP step setting or more (five watts unless changed). The figures are the activity's own, not a
/// trend over wellness days, so the push and the activity screen state the
/// same step. A step is announced once: after [`record_milestone`] no other
/// activity of that day announces one, and the same activity still reads it, so
/// building its notification twice gives the same answer.
///
/// Pace is the critical speed of a run or the CSS of a swim, from the snapshot
/// before to the one that names this activity as having moved it, when it rose
/// by more than the trend's deadband. It is stated as the new pace and the time
/// gained over the athlete's unit, each rounded as the screens print a pace.
/// A snapshot that names no activity is stated for none.
#[cfg(test)]
pub fn fitness_milestone_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Option<Highlight> {
    pending_milestone(conn, activity_id, &NotificationGate::default())
        .map(|(highlight, _, _)| highlight)
}

/// The step an activity announced: which family's, the day it began, and the
/// activity that carried it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MilestoneMark {
    pub family: &'static str,
    pub step_day: String,
    pub activity_id: String,
}

fn announced_step(conn: &rusqlite::Connection, family: &str) -> Option<(String, String)> {
    let key = format!(
        "{}{family}",
        crate::persistence::settings_keys::FITNESS_MILESTONE_ANNOUNCED_PREFIX
    );
    let value = crate::persistence::settings::setting_from(conn, &key).ok()??;
    let (day, who) = value.split_once('|')?;
    Some((day.to_string(), who.to_string()))
}

/// Whether the step that began on `step_day` is still owed to `activity_id`:
/// nothing announced it, a step before it was the last announced, or this
/// activity is the one that announced it.
fn step_is_pending(
    conn: &rusqlite::Connection,
    family: &str,
    step_day: &str,
    activity_id: &str,
) -> bool {
    match announced_step(conn, family) {
        None => true,
        Some((day, who)) => day.as_str() < step_day || (day == step_day && who == activity_id),
    }
}

/// Write down that `mark.activity_id` announced its step.
pub fn record_milestone(conn: &rusqlite::Connection, mark: &MilestoneMark) -> rusqlite::Result<()> {
    let key = format!(
        "{}{}",
        crate::persistence::settings_keys::FITNESS_MILESTONE_ANNOUNCED_PREFIX,
        mark.family
    );
    let value = format!("{}|{}", mark.step_day, mark.activity_id);
    crate::persistence::settings::set_settings_on(conn, &[(key, value)]).map(|_| ())
}

fn pending_milestone(
    conn: &rusqlite::Connection,
    activity_id: &str,
    gate: &NotificationGate,
) -> Option<(Highlight, MilestoneMark, MilestoneFacts)> {
    let (sport, date): (String, i64) = conn
        .query_row(
            "SELECT sport_type, date FROM activity_metrics WHERE activity_id = ?",
            [activity_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()?;
    let day = chrono::DateTime::from_timestamp(date, 0)?.date_naive();
    let step =
        crate::persistence::fitness::derivations::pooled::activity_fitness_step(conn, activity_id)?;
    let step_day = day.format("%Y-%m-%d").to_string();
    let (highlight, family, facts) = if crate::sport::is_cycling(&sport) {
        let change = step.after - step.before;
        if change < f64::from(preferences::Significance::on(conn).ftp_step_watts) {
            return None;
        }
        (
            Highlight::FtpMilestone {
                current_watts: u16::try_from(step.after.round() as i64).ok()?,
                change_watts: change.round() as u32,
            },
            "cycling",
            MilestoneFacts::Ftp {
                before_watts: step.before,
                after_watts: step.after,
                day: step_day.clone(),
            },
        )
    } else {
        let swim = crate::sport::is_swimming(&sport);
        (
            pace_step(conn, &step, swim)?,
            if swim { "swim" } else { "run" },
            MilestoneFacts::Pace {
                swim,
                before_metres_per_second: step.before,
                after_metres_per_second: step.after,
                day: step_day.clone(),
            },
        )
    };
    let gated = match family {
        "cycling" => MilestoneFamily::Ftp,
        "swim" => MilestoneFamily::SwimPace,
        _ => MilestoneFamily::RunPace,
    };
    if !gate.allows_family(gated) || !step_is_pending(conn, family, &step_day, activity_id) {
        return None;
    }
    Some((
        highlight,
        MilestoneMark {
            family,
            step_day,
            activity_id: activity_id.to_string(),
        },
        facts,
    ))
}

/// A critical speed step as the pace the athlete reads: the new pace with its
/// unit and the whole seconds it gained, both as the printed paces round them.
/// `None` for a step inside the deadband or one that lost time.
fn pace_step(
    conn: &rusqlite::Connection,
    step: &crate::persistence::fitness::derivations::ActivityFitnessStep,
    swim: bool,
) -> Option<Highlight> {
    use crate::persistence::fitness::derivations::pooled::PACE_STEP_MPS;
    if step.after - step.before <= PACE_STEP_MPS {
        return None;
    }
    let metric = crate::persistence::settings::unit_system_on(conn) != "imperial";
    let (pace, saved) = crate::units::pace_step_change(step.before, step.after, swim, metric)?;
    Some(Highlight::PaceMilestone {
        swim,
        current: format!("{pace} {}", crate::units::pace_unit_label(swim, metric)),
        saved_seconds: u32::try_from(saved).ok()?,
    })
}

/// How this activity did against usual on one section: its own time in its
/// direction against the median of the three efforts before it in that
/// direction and within the trend's reach of it, the usual a route's "faster
/// than usual" is judged by, and the gap in whole seconds. `1` faster, `-1` slower; `None` with too few efforts
/// or a gap inside the deadband or under a second, which claims nothing.
fn against_usual_on(
    perf: &crate::types::SectionPerformanceResult,
    activity_id: &str,
) -> Option<(i8, u32)> {
    let mine = perf
        .records
        .iter()
        .position(|r| r.activity_id == activity_id)?;
    let this = &perf.records[mine];
    let own_time = |r: &crate::SectionPerformanceRecord| {
        if r.direction == "reverse" {
            r.best_reverse_time
        } else {
            r.best_forward_time
        }
    };
    let dated = |r: &crate::SectionPerformanceRecord| {
        own_time(r)
            // A zero is no time at all and would read as faster than any usual.
            .filter(|t| t.is_finite() && *t > 0.0)
            .map(|time| crate::stats::trend::DatedTime {
                date: r.activity_date.0,
                time,
            })
    };
    let this_effort = dated(this)?;
    // The records run oldest first, so what came after this activity is not
    // part of the usual it was judged against.
    let earlier: Vec<crate::stats::trend::DatedTime> = perf.records[..mine]
        .iter()
        .filter(|r| r.direction == this.direction)
        .filter_map(dated)
        .collect();
    let gap = crate::stats::trend::gap_to_usual(
        &earlier,
        this_effort,
        crate::persistence::sections::ranking::TREND_DEADBAND,
    )?;
    let whole = gap.abs().round();
    (whole >= 1.0).then_some((if gap < 0.0 { 1 } else { -1 }, whole as u32))
}

/// What this activity did on every section it matched.
///
/// Takes the sections and a way to ask for one section's performances, so the
/// same walk serves a lock holder and a pooled reader and the two cannot
/// drift apart. The performances are those of the activity's own sport, and
/// the section named first is the one most traversed in that sport, ties by
/// id: a run is not announced on the section rides visit most.
fn section_findings_from(
    sections: &[crate::sections::Section],
    activity_id: &str,
    mut performances: impl FnMut(&str) -> crate::types::SectionPerformanceResult,
) -> SectionFindings {
    let mut ranked: Vec<(
        &crate::sections::Section,
        crate::types::SectionPerformanceResult,
    )> = sections
        .iter()
        .map(|section| (section, performances(&section.id)))
        .collect();
    let visits = |perf: &crate::types::SectionPerformanceResult| -> u32 {
        perf.records.iter().map(|r| r.lap_count).sum()
    };
    ranked.sort_by(|(a, pa), (b, pb)| visits(pb).cmp(&visits(pa)).then_with(|| a.id.cmp(&b.id)));
    let mut prs = SectionFindings::default();
    let mut first = true;
    for (section, perf) in &ranked {
        if perf.records.iter().any(|r| r.activity_id == activity_id) {
            prs.total += 1;
        }
        match against_usual_on(perf, activity_id) {
            Some((1, _)) => prs.faster += 1,
            Some((_, gap)) => {
                prs.slower += 1;
                let name = section.name.clone().unwrap_or_default();
                if prs.first_slower.is_none() && !name.is_empty() {
                    prs.first_slower = Some((name, gap));
                }
            }
            None => {}
        }
        let Some((reverse, comparison)) = section_pr_comparison(perf, activity_id) else {
            continue;
        };
        let standing = comparison.standing();
        let improvement = standing.gain.round() as u32;
        let estimated = standing.estimated;
        let name = section.name.clone().unwrap_or_default();
        prs.count += 1;
        if first {
            first = false;
            prs.first_named = !name.is_empty();
            prs.first_name = name.clone();
            prs.first_improvement_seconds = Some(improvement).filter(|s| *s > 0);
            prs.first_estimated = estimated;
            prs.first_attempts = section_attempts(perf, activity_id);
        }
        prs.facts.push(SectionFacts {
            section_id: section.id.clone(),
            named: !name.is_empty(),
            reverse,
            lap_time: comparison.lap_time,
            lap_estimated: comparison.lap_estimated,
            rival_time: comparison.rival_time,
            rival_activity_id: comparison.rival_activity_id,
            rival_estimated: comparison.rival_estimated,
            laps: perf
                .records
                .iter()
                .find(|r| r.activity_id == activity_id)
                .map_or(0, |r| r.lap_count),
            visits: visits(perf),
        });
    }
    prs
}

/// How long after an activity arrives a section it completed still counts as
/// found by it, and how long before it every other traversal must have
/// arrived. A detection run follows an arrival by seconds to minutes; a
/// restore stores a whole library inside one such span, and a re-cut of the
/// catalogue comes long after, and neither found anything.
pub(crate) const NEW_SECTION_WINDOW_SECS: i64 = 3600;

/// A stored timestamp as seconds: RFC 3339 as the engine stamps it, or
/// SQLite's own `datetime('now')` form.
fn stamp_seconds(stamp: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(stamp)
        .map(|at| at.timestamp())
        .ok()
        .or_else(|| {
            chrono::NaiveDateTime::parse_from_str(stamp, "%Y-%m-%d %H:%M:%S")
                .ok()
                .map(|at| at.and_utc().timestamp())
        })
}

/// The first of `sections` this activity found: a detected section created
/// within the window after the activity arrived, every other traversal of
/// which had arrived at least the window before it.
fn new_section_from(
    conn: &rusqlite::Connection,
    sections: &[crate::sections::Section],
    activity_id: &str,
) -> Option<(String, bool)> {
    let arrived: i64 = conn
        .query_row(
            "SELECT created_at FROM activities WHERE id = ?",
            [activity_id],
            |row| row.get::<_, Option<i64>>(0),
        )
        .ok()??;
    sections.iter().find_map(|section| {
        if section.section_type != crate::sections::SectionType::Auto {
            return None;
        }
        let created = stamp_seconds(&section.created_at)?;
        if !(arrived..=arrived + NEW_SECTION_WINDOW_SECS).contains(&created) {
            return None;
        }
        let latest_other: Option<i64> = conn
            .query_row(
                "SELECT MAX(a.created_at) FROM section_activities sa
                 JOIN activities a ON a.id = sa.activity_id
                 WHERE sa.section_id = ?1 AND sa.activity_id != ?2",
                [&section.id, activity_id],
                |row| row.get(0),
            )
            .ok()?;
        if latest_other.is_none_or(|other| other > arrived - NEW_SECTION_WINDOW_SECS) {
            return None;
        }
        let name = section.name.clone().unwrap_or_default();
        let named = !name.is_empty();
        Some((name, named))
    })
}

/// The primary muscle groups of a session's active sets, as the strength
/// screen counts them, in the order they are listed.
fn primary_muscles(sets: &[crate::fit::FitExerciseSet]) -> Vec<String> {
    crate::strength::muscles::aggregate_muscle_groups(sets)
        .into_iter()
        .filter(|m| m.intensity == 2)
        .map(|m| m.slug)
        .collect()
}

/// The volume record a strength session set, as a finding: its total, then
/// one of its `primary` groups, then its month's total, as
/// [`crate::strength::records::volume_record`] judges them.
fn strength_record_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    primary: &[String],
) -> Option<Highlight> {
    let record = crate::strength::records::volume_record_pooled(conn, activity_id, primary)?;
    let day = |seconds: i64| chrono::DateTime::from_timestamp(seconds, 0).map(|d| d.date_naive());
    Some(Highlight::StrengthRecord {
        scope: record.scope,
        on: day(record.on)?,
        since: record.since.and_then(day),
    })
}

/// What a strength session is worth a push for, from its stored exercise sets.
///
/// With `announce_records`, a volume record the session set; otherwise, and
/// when it set none, the primary groups of its active sets, if
/// `announce_muscles`. `None` for a
/// session with no stored sets or none that works a primary group.
pub fn strength_highlight_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    announce_records: bool,
    announce_muscles: bool,
) -> Option<Highlight> {
    let sets = crate::persistence::strength::pooled::exercise_sets(conn, activity_id).ok()?;
    let muscles = primary_muscles(&sets);
    if announce_records && let Some(record) = strength_record_pooled(conn, activity_id, &muscles) {
        return Some(record);
    }
    (announce_muscles && !muscles.is_empty()).then_some(Highlight::StrengthMuscles { muscles })
}

/// The volume record a strength session set, worded whole as its push words
/// it, for the screen the push opens. Shown whichever categories the athlete
/// announces. `None` for any other sport, for a session that set none, and
/// before the app has stored a template bundle.
pub fn strength_record_sentence_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Option<String> {
    if !sport_of_metrics(conn, activity_id).is_some_and(|sport| crate::sport::is_strength(&sport)) {
        return None;
    }
    let sets = crate::persistence::strength::pooled::exercise_sets(conn, activity_id).ok()?;
    let record = strength_record_pooled(conn, activity_id, &primary_muscles(&sets))?;
    let stored = crate::persistence::settings::notification_templates_from(conn).ok()??;
    highlight_sentence(&record, &templates_from_stored(&stored)?)
}

fn sport_of_metrics(conn: &rusqlite::Connection, activity_id: &str) -> Option<String> {
    conn.query_row(
        "SELECT sport_type FROM activity_metrics WHERE activity_id = ?",
        [activity_id],
        |row| row.get(0),
    )
    .ok()
}

/// The notification highlight, read from committed SQLite rows.
///
/// A push can arrive while a sync page commits. Every read uses committed rows
/// so the handler does not wait for the engine lock.
#[cfg(test)]
pub fn resolve_highlight_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    gate: &NotificationGate,
) -> Highlight {
    resolve_highlight_marked_pooled(conn, activity_id, gate).highlight
}

/// [`resolve_highlight_pooled`] with the step the sentence announces, when it
/// is a fitness milestone, so the caller that posts it can [`record_milestone`],
/// and the figures the finding was judged on, read off the same connection.
pub fn resolve_highlight_marked_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    gate: &NotificationGate,
) -> Resolved {
    // The family the ride is in switches the PR and faster rungs off when the
    // athlete scoped that kind away from it. The sport is the one already
    // read, so the check costs no query. A strength session reads the same
    // scoped gate, so its record follows the Strength choice too.
    let metrics_sport = sport_of_metrics(conn, activity_id);
    let scoped_gate = metrics_sport
        .as_deref()
        .map(|sport| gate.for_family(crate::FfiSportFamily::of(sport)));
    let gate = scoped_gate.as_ref().unwrap_or(gate);
    let mut facts = ClaimFacts::gated(gate);
    // A strength session has no track, route or fitness step to announce. What
    // it has is a volume record, under the PR kind like a route or section
    // PR, and otherwise the muscles it worked, which is announced whichever
    // kinds the athlete has on.
    if metrics_sport
        .as_deref()
        .is_some_and(crate::sport::is_strength)
    {
        let highlight = strength_highlight_pooled(
            conn,
            activity_id,
            gate.allows(NotificationType::SectionPr),
            gate.allows(NotificationType::StrengthSession),
        )
        .unwrap_or(Highlight::None);
        facts.sport_type = metrics_sport;
        facts.note_strength(&highlight);
        return Resolved {
            highlight,
            summary: None,
            mark: None,
            facts,
        };
    }
    facts.announce_prs = gate.allows(NotificationType::SectionPr);
    let pending = pending_milestone(conn, activity_id, gate);
    let milestone = pending.as_ref().map(|(highlight, _, _)| highlight.clone());
    let marked = |highlight: Highlight, mut facts: ClaimFacts| {
        let is_milestone = matches!(
            highlight,
            Highlight::FtpMilestone { .. } | Highlight::PaceMilestone { .. }
        );
        let (mark, milestone_facts) = match pending {
            Some((_, mark, milestone_facts)) if is_milestone => (Some(mark), Some(milestone_facts)),
            _ => (None, None),
        };
        facts.milestone = milestone_facts;
        Resolved {
            highlight,
            summary: None,
            mark,
            facts,
        }
    };
    // Route matching off means no route or section rung: a section the athlete
    // kept would otherwise still announce itself for a feature they switched off.
    facts.detection_enabled = crate::persistence::settings::detection_enabled_from(conn);
    if !facts.detection_enabled {
        facts.sport_type = metrics_sport;
        return marked(
            pick_highlight(None, &SectionFindings::default(), gate, milestone),
            facts,
        );
    }
    let ids = [activity_id.to_string()];
    let route =
        crate::persistence::fitness::derivations::pooled::route_highlights_counted(conn, &ids)
            .into_iter()
            .find(|(h, _)| h.activity_id == activity_id);
    let route_attempts = route.as_ref().map_or(0, |(_, attempts)| *attempts);
    let route = route.map(|(h, _)| h);
    let names = crate::persistence::sections::named::pooled::overlay_names(conn);
    let sections = crate::persistence::sections::queries::pooled::sections_for_activity(
        conn,
        activity_id,
        &names,
    );
    let sport = crate::persistence::activities::pooled::activity_sport(conn, activity_id);
    let mut findings = section_findings_from(&sections, activity_id, |id| {
        crate::persistence::fitness::performances::pooled::section_performances(
            conn,
            id,
            sport.as_deref(),
        )
    });
    findings.new_section = new_section_from(conn, &sections, activity_id);
    facts.sport_type = sport.or(metrics_sport);
    facts.sections = findings.facts.clone();
    facts.usual = Some(UsualFacts {
        announce_slower: gate.allows(NotificationType::SlowerThanUsual),
        total: findings.total,
        faster: findings.faster,
        slower: findings.slower,
        new_section: findings.new_section.as_ref().map(|(name, _)| name.clone()),
    });
    facts.route = route.as_ref().map(|r| RouteFacts {
        route_id: r.route_id.clone(),
        named: !r.route_name.is_empty(),
        is_pr: r.is_pr,
        trend: r.trend,
        trend_seconds: r.trend_seconds,
        usual_gap_seconds: r.usual_gap_seconds,
        usual_loss_seconds: r.usual_loss_seconds,
        pr_improvement_seconds: r.pr_improvement_seconds,
        bucket: crate::persistence::fitness::derivations::pooled::route_comparison(
            conn,
            activity_id,
            &r.route_id,
        ),
    });
    let picked = pick_highlight(route.as_ref(), &findings, gate, milestone);
    let partial = crate::persistence::activity::pooled::history_not_stored(conn);
    let mut resolved = marked(scoped(picked, route_attempts, &findings, partial), facts);
    resolved.summary = findings
        .summary(gate)
        .filter(|_| !matches!(resolved.highlight, Highlight::SectionSummary(_)));
    resolved
}

/// The key of the plain "an activity arrived" title.
///
/// Named because the push fallback reaches for it on its own: when the ladder
/// produced no sentence there is still an entry to post, and this is the only
/// string in the bundle that says so without claiming anything.
pub const RECORDED_TITLE_KEY: &str = "notifications.activityRecorded.title";

/// The keys of a run's critical speed step and a swim's CSS step.
pub const PACE_MILESTONE_KEY: &str = "insights.paceImproved";
pub const SWIM_PACE_MILESTONE_KEY: &str = "insights.swimPaceImproved";

/// The seconds unit a delta under a minute is written with.
pub const SECONDS_VALUE_KEY: &str = "units.secondsValue";

/// The key of the clause naming the muscle groups a strength session worked.
pub const STRENGTH_MUSCLES_KEY: &str = "notifications.activityBody.strengthMuscles";

/// The keys of the five strength record clauses, in the order of
/// [`StrengthRecordTemplates`]'s fields.
pub const STRENGTH_RECORD_KEYS: [&str; 5] = [
    "notifications.activityBody.strengthVolumeEver",
    "notifications.activityBody.strengthVolumeSince",
    "notifications.activityBody.strengthMuscleEver",
    "notifications.activityBody.strengthMuscleSince",
    "notifications.activityBody.strengthMonthVolume",
];

/// The keys of the clauses against usual and of a new section, in the order
/// of [`UsualTemplates`]'s fields.
pub const USUAL_KEYS: [&str; 6] = [
    "notifications.activityBody.sectionSummary",
    "notifications.activityBody.sectionSummarySlower",
    "notifications.activityBody.slowerOnRoute",
    "notifications.activityBody.slowerOnSection",
    "notifications.activityBody.newSection",
    "notifications.activityBody.newSectionUnnamed",
];

/// The key of the locale's day and month pattern, a JSON [`DatePattern`].
pub const MONTH_DAY_KEY: &str = "dates.monthDay";

/// The key of the same pattern with the year.
pub const MONTH_DAY_YEAR_KEY: &str = "dates.monthDayYear";

/// The key the engine writes its own build version under when it stores a
/// bundle. A bundle holding another version, or none, was worded by a release
/// whose placeholders may mean something else, and is not rendered.
pub const RELEASE_KEY: &str = "release";

/// The keys the word for a generated route name and for a generated section
/// name are stored under.
pub const ROUTE_WORD_KEY: &str = "names.routeWord";
pub const SECTION_WORD_KEY: &str = "names.sectionWord";

/// What a bundle stored before the seconds unit joined it is read with: the SI
/// symbol, rather than no notification until the app is next opened.
const SECONDS_VALUE_FALLBACK: &str = "{{value}} s";

/// The templates the last push stored, as the renderer wants them.
///
/// `None` when a key is missing, which is a bundle written by an older or
/// newer push site rather than anything a lock screen should be shown. The
/// caller posts nothing, and the generic tray entry stands.
pub fn templates_from_stored(stored: &NotificationTemplates) -> Option<Templates> {
    if stored.templates.get(RELEASE_KEY).map(String::as_str) != Some(env!("CARGO_PKG_VERSION")) {
        return None;
    }
    let at = |key: &str| stored.templates.get(key).cloned();
    Some(Templates {
        title_pr: at("notifications.activityPr.title")?,
        title_faster: at("notifications.activityFaster.title")?,
        title_recorded: at(RECORDED_TITLE_KEY)?,
        a_section: at("notifications.activityBody.aSection")?,
        route_pr: at("notifications.activityBody.routePr")?,
        route_pr_delta: at("notifications.activityBody.routePrDelta")?,
        route_pr_unnamed: at("notifications.activityBody.routePrUnnamed")?,
        route_pr_unnamed_delta: at("notifications.activityBody.routePrUnnamedDelta")?,
        section_pr: at("notifications.activityBody.sectionPr")?,
        section_pr_delta: at("notifications.activityBody.sectionPrDelta")?,
        section_pr_estimated: at("notifications.activityBody.sectionPrEstimated"),
        section_pr_count: at("notifications.activityBody.sectionPrCount")?,
        section_pr_many: at("notifications.activityBody.sectionPrMany")?,
        section_pr_many_one: at("notifications.activityBody.sectionPrManyOne")?,
        faster_on_route: at("notifications.activityBody.fasterOnRoute")?,
        faster_on_route_delta: at("notifications.activityBody.fasterOnRouteDelta")?,
        pr_attempts: at("notifications.activityBody.prAttempts"),
        pr_attempts_stored: at("notifications.activityBody.prAttemptsStored"),
        ftp_milestone: at("insights.ftpIncrease")?,
        pace_milestone: at(PACE_MILESTONE_KEY),
        swim_pace_milestone: at(SWIM_PACE_MILESTONE_KEY),
        seconds_value: at(SECONDS_VALUE_KEY).unwrap_or_else(|| SECONDS_VALUE_FALLBACK.to_string()),
        strength_muscles: at(STRENGTH_MUSCLES_KEY),
        muscle_names: MUSCLES
            .iter()
            .filter_map(|slug| Some((slug.to_string(), at(&muscle_name_key(slug))?)))
            .collect(),
        strength_records: (|| {
            let [
                session_ever,
                session_since,
                muscle_ever,
                muscle_since,
                month,
            ] = STRENGTH_RECORD_KEYS;
            Some(StrengthRecordTemplates {
                session_ever: at(session_ever)?,
                session_since: at(session_since)?,
                muscle_ever: at(muscle_ever)?,
                muscle_since: at(muscle_since)?,
                month: at(month)?,
            })
        })(),
        month_day: date_pattern(stored, MONTH_DAY_KEY),
        month_day_year: date_pattern(stored, MONTH_DAY_YEAR_KEY),
        usual: (|| {
            let [
                section_summary,
                section_summary_slower,
                slower_on_route,
                slower_on_section,
                new_section,
                new_section_unnamed,
            ] = USUAL_KEYS;
            Some(UsualTemplates {
                section_summary: at(section_summary)?,
                section_summary_slower: at(section_summary_slower)?,
                slower_on_route: at(slower_on_route)?,
                slower_on_section: at(slower_on_section)?,
                new_section: at(new_section)?,
                new_section_unnamed: at(new_section_unnamed)?,
            })
        })(),
    })
}

/// Install the route and section words a bundle was resolved with, so a
/// process that never ran the app's launch names generated routes and sections
/// as the screens do. A bundle without them leaves the words as they are.
fn install_name_words(stored: &NotificationTemplates) {
    let (Some(route), Some(section)) = (
        stored.templates.get(ROUTE_WORD_KEY),
        stored.templates.get(SECTION_WORD_KEY),
    ) else {
        return;
    };
    if let Ok(mut words) = crate::persistence::NAME_TRANSLATIONS.write() {
        words.route_word.clone_from(route);
        words.section_word.clone_from(section);
    }
}

/// A stored date pattern, or `None` when it is absent or no longer parses.
fn date_pattern(stored: &NotificationTemplates, key: &str) -> Option<DatePattern> {
    serde_json::from_str::<DatePattern>(stored.templates.get(key)?)
        .ok()
        .filter(|pattern| !pattern.parts.is_empty())
}

/// The whole path from SQLite alone, for a push handler that must not wait.
pub fn build_notification_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    activity_name: &str,
    gate: &NotificationGate,
) -> Option<FfiActivityNotification> {
    build_notification_marked_pooled(conn, activity_id, activity_name, gate)
        .map(|built| built.notification)
}

/// [`build_notification_pooled`] with the milestone step the sentence
/// announces and the figures behind the finding. The connection reads only,
/// so the caller that posts the entry records the step and the claim.
pub fn build_notification_marked_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    activity_name: &str,
    gate: &NotificationGate,
) -> Option<Built> {
    let stored = crate::persistence::settings::notification_templates_from(conn).ok()??;
    let strings = templates_from_stored(&stored)?;
    install_name_words(&stored);
    let Resolved {
        mut highlight,
        summary,
        mark,
        mut facts,
    } = resolve_highlight_marked_pooled(conn, activity_id, gate);
    // A bundle stored before the record clauses joined it cannot write a
    // record, and says what the session worked instead.
    if matches!(highlight, Highlight::StrengthRecord { .. }) && strings.strength_records.is_none() {
        highlight = strength_highlight_pooled(
            conn,
            activity_id,
            false,
            gate.allows(NotificationType::StrengthSession),
        )
        .unwrap_or(Highlight::None);
        facts.note_strength(&highlight);
    }
    Some(Built {
        notification: notification_with_summary(
            &highlight,
            summary.as_ref(),
            activity_name,
            &strings,
        ),
        mark,
        rung: highlight.rung(),
        kind: highlight.notification_type(),
        locale: stored.locale,
        facts,
    })
}

pub mod preferences;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod replay_tests;
