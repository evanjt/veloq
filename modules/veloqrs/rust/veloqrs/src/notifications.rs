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

use crate::persistence::settings::NotificationTemplates;
use crate::strength::muscles::{MUSCLES, muscle_name_key};
pub use crate::strength::records::RecordScope as StrengthScope;
use crate::widget_snapshot::{DatePattern, write_date};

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
    pub section_pr_count: String,
    pub section_pr_many: String,
    /// The count-of-one form of `section_pr_many`, for languages whose plural clause is wrong at 1.
    pub section_pr_many_one: String,
    pub faster_on_route: String,
    pub faster_on_route_delta: String,
    /// `{{current}}` watts and `{{change}}` watts gained.
    pub ftp_milestone: String,
    /// `{{delta}}`, already carrying its unit.
    pub pace_milestone: String,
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

/// One rung's finding. Every seconds field is a real comparison or `None`: a
/// claim the engine could not support is absent rather than zero.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Highlight {
    /// A personal best over a matched route the athlete has named.
    RoutePr {
        route_name: String,
        improvement_seconds: Option<u32>,
    },
    /// A personal best over one section. `named` is false for an unnamed one.
    SectionPr {
        section_name: String,
        named: bool,
        improvement_seconds: Option<u32>,
    },
    /// Personal bests over several sections at once.
    SectionPrMany {
        section_name: String,
        named: bool,
        count: u32,
    },
    /// A personal best over a route with no name to show.
    RoutePrUnnamed { improvement_seconds: Option<u32> },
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
    /// The athlete's critical pace improved on the day of this ride. `delta`
    /// is the saving with its unit, such as `12s/km`.
    PaceMilestone { delta: String },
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
    /// Nothing worth a push, so there is no notification.
    None,
}

impl Highlight {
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
            | Highlight::None => Tier::Recorded,
        }
    }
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

/// A record's "since" day in the locale's order. A day less than a year back
/// reads as its latest occurrence, so the year is written only for one a year
/// or more back, and only when `with_year` allows it.
fn since_date(
    day: chrono::NaiveDate,
    on: chrono::NaiveDate,
    strings: &Templates,
    with_year: bool,
) -> String {
    let pattern = if with_year && (on - day).num_days() >= 365 {
        strings.month_day_year.as_ref()
    } else {
        strings.month_day.as_ref()
    };
    pattern
        .and_then(|pattern| write_date(pattern, day))
        .unwrap_or_else(|| day.format("%Y-%m-%d").to_string())
}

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
        } => Some(fit(
            &|place| match improvement_seconds {
                Some(delta) => interpolate(
                    &strings.route_pr_delta,
                    &[
                        ("name", place),
                        ("delta", &format_duration_delta(*delta, strings)),
                    ],
                ),
                None => interpolate(&strings.route_pr, &[("name", place)]),
            },
            route_name,
        )),
        Highlight::SectionPr {
            section_name,
            named,
            improvement_seconds,
        } => Some(fit(
            &|place| match improvement_seconds {
                Some(delta) => interpolate(
                    &strings.section_pr_delta,
                    &[
                        ("name", place),
                        ("delta", &format_duration_delta(*delta, strings)),
                    ],
                ),
                None => interpolate(&strings.section_pr, &[("name", place)]),
            },
            section_place(section_name, *named, strings),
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
        } => Some(match improvement_seconds {
            Some(delta) => interpolate(
                &strings.route_pr_unnamed_delta,
                &[("delta", &format_duration_delta(*delta, strings))],
            ),
            None => strings.route_pr_unnamed.clone(),
        }),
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
        Highlight::PaceMilestone { delta } => {
            Some(interpolate(&strings.pace_milestone, &[("delta", delta)]))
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
pub fn notification_for(
    highlight: &Highlight,
    activity_name: &str,
    strings: &Templates,
) -> FfiActivityNotification {
    let tier = highlight.tier();
    // The cap binds on what is posted, not on the name alone. A clause with no
    // name left to give up is cut here rather than by the lock screen.
    let clause = highlight_detail(highlight, strings).map(|d| trim(&d, NOTIFICATION_BODY_MAX));
    FfiActivityNotification {
        tier: tier.as_str().to_string(),
        title: tier.title(strings),
        body: clause
            .map(|c| compose(&c, activity_name))
            .unwrap_or_default(),
        sentence: highlight_sentence(highlight, strings),
    }
}

// ============================================================================
// The ladder
// ============================================================================

/// Whole seconds this activity's section PR improved on another outing in its
/// direction, rounded to the nearest second. A win under half a second rounds
/// to zero, which the caller treats as no delta.
fn section_pr_delta(
    result: &crate::types::SectionPerformanceResult,
    activity_id: &str,
) -> Option<u32> {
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
            return crate::persistence::records::section_record_gain(
                result,
                best.direction == "reverse",
            )
            .map(|gain| gain.round() as u32);
        }
    }
    None
}

/// What the section performance queries came back with, reduced to what the
/// ladder asks of them: how many of this activity's sections it holds the best
/// time on, and which one is named first.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SectionPrs {
    pub count: u32,
    pub first_name: String,
    pub first_named: bool,
    pub first_improvement_seconds: Option<u32>,
}

/// Walk the priority ladder, over what the engine answered rather than over
/// the engine.
///
/// A route PR, then a section PR, then a multi-section PR, then an unnamed
/// route PR, then faster than usual, then a known route, then a fitness
/// milestone. There is no floor rung: a distance-and-time line tells the
/// athlete what they already know they did, and it fired on every activity, so
/// an athlete who commutes five days a week got five pushes worth nothing.
///
/// `milestone` is the fitness step this activity caused, if any, found by
/// [`fitness_milestone_pooled`] from the engine's own rows.
pub fn pick_highlight(
    route: Option<&crate::FfiActivityRouteHighlight>,
    sections: &SectionPrs,
    announce_prs: bool,
    milestone: Option<Highlight>,
) -> Highlight {
    // Achievements first, gated by the PR category preference, then the
    // matched-route identity, then plain traversal counts.
    if announce_prs {
        if let Some(r) = route.filter(|r| r.is_pr && !r.route_name.is_empty()) {
            return Highlight::RoutePr {
                route_name: r.route_name.clone(),
                improvement_seconds: r.pr_improvement_seconds.filter(|s| *s > 0),
            };
        }
        if sections.count == 1 {
            return Highlight::SectionPr {
                section_name: sections.first_name.clone(),
                named: sections.first_named,
                improvement_seconds: sections.first_improvement_seconds,
            };
        }
        if sections.count > 1 {
            return Highlight::SectionPrMany {
                section_name: sections.first_name.clone(),
                named: sections.first_named,
                count: sections.count,
            };
        }
        if let Some(r) = route.filter(|r| r.is_pr) {
            return Highlight::RoutePrUnnamed {
                improvement_seconds: r.pr_improvement_seconds.filter(|s| *s > 0),
            };
        }
    }

    if let Some(r) = route.filter(|r| r.trend > 0 && !r.route_name.is_empty()) {
        return Highlight::FasterOnRoute {
            route_name: r.route_name.clone(),
            gain_seconds: r
                .trend_seconds
                .map(|s| (-s).round())
                .filter(|s| *s >= 1.0)
                .map(|s| s as u32),
        };
    }
    // A named route with no verdict on the time, and riding through a section,
    // are not results. Only notable rides notify, so this stops here rather
    // than announcing that the ride happened.

    milestone.unwrap_or(Highlight::None)
}

/// The smallest FTP step, in watts, that is a milestone.
const MIN_FTP_STEP_WATTS: i32 = 5;

/// Whether this activity is the earliest of its sport family on its day, by
/// start time and then id. A step is judged per day, so only that activity can
/// carry it; the day's other rides or runs would announce the same step again.
fn is_first_of_family_on_day(
    conn: &rusqlite::Connection,
    activity_id: &str,
    sport: &str,
    day_start: i64,
) -> bool {
    let same_family = |other: &str| {
        (crate::sport::is_cycling(sport) && crate::sport::is_cycling(other))
            || (crate::sport::is_running(sport) && crate::sport::is_running(other))
            || (crate::sport::is_swimming(sport) && crate::sport::is_swimming(other))
    };
    let Ok(mut stmt) = conn.prepare(
        "SELECT activity_id, sport_type FROM activity_metrics \
         WHERE date >= ? AND date < ? ORDER BY date, activity_id",
    ) else {
        return true;
    };
    let Ok(rows) = stmt.query_map([day_start, day_start + 86_400], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    }) else {
        return true;
    };
    rows.flatten()
        .find(|(_, other)| same_family(other))
        .is_none_or(|(first, _)| first == activity_id)
}

/// The cycling activity that last moved the accepted eFTP on the day starting
/// at `day_start`, from the engine's recorded changes. `None` when none did.
fn eftp_setter_on_day(conn: &rusqlite::Connection, day_start: i64) -> Option<String> {
    use crate::persistence::fitness::derivations::pooled as fitness;
    fitness::eftp_changes(conn)
        .into_iter()
        .rfind(|c| (day_start..day_start + 86_400).contains(&(c.date as i64)))
        .map(|c| c.activity_id)
}

/// The fitness step an activity caused, read from committed rows.
///
/// A step is pending until an activity has announced it. FTP is a thirty day
/// rise of [`MIN_FTP_STEP_WATTS`] or more, which starts on the first day of
/// the unbroken run of days that carry it; pace is the day of the snapshot
/// that improved it. Either belongs to the first activity of its sport family
/// on a day on or after that start, that is not already carrying a higher
/// rung, so a PR on the crossing day delays the step to the next activity
/// rather than losing it. Once an activity announces it ([`record_milestone`])
/// no other activity does, and the same activity still reads it, so building
/// its notification twice gives the same answer. A step that has stood for
/// the whole thirty day lookback is no longer news.
/// FTP is judged for cycling, running pace for runs and swim pace for swims.
/// The FTP step goes to the ride the engine recorded as moving eFTP that day,
/// or the earliest ride of the day when none is recorded, and only when eFTP
/// itself rose. A pace snapshot names no activity, so the earliest run or
/// swim of the day carries it.
#[cfg(test)]
pub fn fitness_milestone_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Option<Highlight> {
    pending_milestone(conn, activity_id).map(|(highlight, _)| highlight)
}

/// The step an activity announced: which family's, the day it began, and the
/// activity that carried it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MilestoneMark {
    pub family: &'static str,
    pub step_day: String,
    pub activity_id: String,
}

/// Days a step stays news: the window the FTP rise is measured across.
const MILESTONE_LOOKBACK_DAYS: i64 = 30;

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
) -> Option<(Highlight, MilestoneMark)> {
    use crate::persistence::fitness::derivations::pooled as fitness;
    let (sport, date): (String, i64) = conn
        .query_row(
            "SELECT sport_type, date FROM activity_metrics WHERE activity_id = ?",
            [activity_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()?;
    let day = chrono::DateTime::from_timestamp(date, 0)?.date_naive();
    let day_start = day.and_hms_opt(0, 0, 0)?.and_utc().timestamp();
    let day_text = |d: chrono::NaiveDate| d.format("%Y-%m-%d").to_string();
    let mark = |family: &'static str, step_day: String| MilestoneMark {
        family,
        step_day,
        activity_id: activity_id.to_string(),
    };

    if crate::sport::is_cycling(&sport) {
        let setter = eftp_setter_on_day(conn, day_start);
        let carries = match setter.as_deref() {
            Some(setter) => setter == activity_id,
            None => is_first_of_family_on_day(conn, activity_id, &sport, day_start),
        };
        if !carries {
            return None;
        }
        let on = fitness::ftp_trend_to(conn, &day_text(day));
        let before = fitness::ftp_trend_to(conn, &day_text(day - chrono::Duration::days(1)));
        // The figure itself has to have risen that day: the thirty day
        // baseline moves with the day, so a delta can cross the step while
        // eFTP stands still.
        if on.latest_ftp <= before.latest_ftp {
            return None;
        }
        let step = on.delta_watts.filter(|d| *d >= MIN_FTP_STEP_WATTS)?;
        let mut start = day;
        let mut broken = false;
        for back in 1..=MILESTONE_LOOKBACK_DAYS {
            let earlier = day - chrono::Duration::days(back);
            let standing = fitness::ftp_trend_to(conn, &day_text(earlier))
                .delta_watts
                .is_some_and(|d| d >= MIN_FTP_STEP_WATTS);
            if !standing {
                broken = true;
                break;
            }
            start = earlier;
        }
        if !broken {
            return None;
        }
        let step_day = day_text(start);
        if !step_is_pending(conn, "cycling", &step_day, activity_id) {
            return None;
        }
        return Some((
            Highlight::FtpMilestone {
                current_watts: on.latest_ftp?,
                change_watts: step as u32,
            },
            mark("cycling", step_day),
        ));
    }

    let metric = crate::persistence::settings::unit_system_on(conn) != "imperial";
    let (family, unit, factor) = if crate::sport::is_running(&sport) {
        if metric {
            ("Run", "s/km", 1.0)
        } else {
            ("Run", "s/mi", 1.0 / crate::units::KM_TO_MI)
        }
    } else if crate::sport::is_swimming(&sport) {
        if metric {
            ("Swim", "s/100m", 1.0)
        } else {
            ("Swim", "s/100yd", crate::units::YARDS_100_IN_METRES / 100.0)
        }
    } else {
        return None;
    };
    if !is_first_of_family_on_day(conn, activity_id, &sport, day_start) {
        return None;
    }
    let trend = fitness::pace_trend_through(conn, family, day_start + 86_399);
    let snapshot = trend.latest_date? as i64;
    if snapshot < day_start - MILESTONE_LOOKBACK_DAYS * 86_400 {
        return None;
    }
    let seconds = (trend.delta_seconds? * factor).round() as i64;
    // The arrow is the engine's one judgement of whether pace moved: a gain
    // inside the trend table's deadband reads flat and is not announced.
    let improved = trend.glyph.as_deref() == Some("↑");
    if seconds <= 0 || !improved {
        return None;
    }
    let step_day = day_text(chrono::DateTime::from_timestamp(snapshot, 0)?.date_naive());
    let family_key = if family == "Run" { "run" } else { "swim" };
    if !step_is_pending(conn, family_key, &step_day, activity_id) {
        return None;
    }
    Some((
        Highlight::PaceMilestone {
            delta: format!("{seconds}{unit}"),
        },
        mark(family_key, step_day),
    ))
}

/// What this activity did on every section it matched.
///
/// Takes the sections and a way to ask for one section's performances, so the
/// same walk serves a lock holder and a pooled reader and the two cannot
/// drift apart. The performances are those of the activity's own sport, and
/// the section named first is the one most traversed in that sport, ties by
/// id: a run is not announced on the section rides visit most.
fn section_prs_from(
    sections: &[crate::sections::Section],
    activity_id: &str,
    mut performances: impl FnMut(&str) -> crate::types::SectionPerformanceResult,
) -> SectionPrs {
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
    let mut prs = SectionPrs::default();
    let mut first = true;
    for (section, perf) in &ranked {
        let Some(improvement) = section_pr_delta(perf, activity_id) else {
            continue;
        };
        prs.count += 1;
        if first {
            first = false;
            let name = section.name.clone().unwrap_or_default();
            prs.first_named = !name.is_empty();
            prs.first_name = name;
            prs.first_improvement_seconds = Some(improvement).filter(|s| *s > 0);
        }
    }
    prs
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
/// when it set none, the primary groups of its active sets. `None` for a
/// session with no stored sets or none that works a primary group.
pub fn strength_highlight_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    announce_records: bool,
) -> Option<Highlight> {
    let sets = crate::persistence::strength::pooled::exercise_sets(conn, activity_id).ok()?;
    let muscles = primary_muscles(&sets);
    if announce_records && let Some(record) = strength_record_pooled(conn, activity_id, &muscles) {
        return Some(record);
    }
    (!muscles.is_empty()).then_some(Highlight::StrengthMuscles { muscles })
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
    announce_prs: bool,
    announce_milestones: bool,
) -> Highlight {
    resolve_highlight_marked_pooled(conn, activity_id, announce_prs, announce_milestones).0
}

/// [`resolve_highlight_pooled`] with the step the sentence announces, when it
/// is a fitness milestone, so the caller that posts it can [`record_milestone`].
pub fn resolve_highlight_marked_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    announce_prs: bool,
    announce_milestones: bool,
) -> (Highlight, Option<MilestoneMark>) {
    // A strength session has no track, route or fitness step to announce. What
    // it has is a volume record, under the PR category like a route or
    // section PR, and otherwise the muscles it worked, which is announced
    // whichever categories the athlete has on.
    if sport_of_metrics(conn, activity_id).is_some_and(|sport| crate::sport::is_strength(&sport)) {
        return (
            strength_highlight_pooled(conn, activity_id, announce_prs).unwrap_or(Highlight::None),
            None,
        );
    }
    let pending = announce_milestones
        .then(|| pending_milestone(conn, activity_id))
        .flatten();
    let milestone = pending.as_ref().map(|(highlight, _)| highlight.clone());
    let marked = |highlight: Highlight| {
        let mark = pending.map(|(_, mark)| mark).filter(|_| {
            matches!(
                highlight,
                Highlight::FtpMilestone { .. } | Highlight::PaceMilestone { .. }
            )
        });
        (highlight, mark)
    };
    // Route matching off means no route or section rung: a section the athlete
    // kept would otherwise still announce itself for a feature they switched off.
    if !crate::persistence::settings::detection_enabled_from(conn) {
        return marked(pick_highlight(
            None,
            &SectionPrs::default(),
            announce_prs,
            milestone,
        ));
    }
    let ids = [activity_id.to_string()];
    let route = crate::persistence::fitness::derivations::pooled::route_highlights(conn, &ids)
        .into_iter()
        .find(|h| h.activity_id == activity_id);
    let names = crate::persistence::sections::named::pooled::overlay_names(conn);
    let sections = crate::persistence::sections::queries::pooled::sections_for_activity(
        conn,
        activity_id,
        &names,
    );
    let sport = crate::persistence::activities::pooled::activity_sport(conn, activity_id);
    let prs = section_prs_from(&sections, activity_id, |id| {
        crate::persistence::fitness::performances::pooled::section_performances(
            conn,
            id,
            sport.as_deref(),
        )
    });
    marked(pick_highlight(
        route.as_ref(),
        &prs,
        announce_prs,
        milestone,
    ))
}

/// The key of the plain "an activity arrived" title.
///
/// Named because the push fallback reaches for it on its own: when the ladder
/// produced no sentence there is still an entry to post, and this is the only
/// string in the bundle that says so without claiming anything.
pub const RECORDED_TITLE_KEY: &str = "notifications.activityRecorded.title";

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

/// The key of the locale's day and month pattern, a JSON [`DatePattern`].
pub const MONTH_DAY_KEY: &str = "dates.monthDay";

/// The key of the same pattern with the year.
pub const MONTH_DAY_YEAR_KEY: &str = "dates.monthDayYear";

/// What a bundle stored before the seconds unit joined it is read with: the SI
/// symbol, rather than no notification until the app is next opened.
const SECONDS_VALUE_FALLBACK: &str = "{{value}} s";

/// The templates the last push stored, as the renderer wants them.
///
/// `None` when a key is missing, which is a bundle written by an older or
/// newer push site rather than anything a lock screen should be shown. The
/// caller posts nothing, and the generic tray entry stands.
pub fn templates_from_stored(stored: &NotificationTemplates) -> Option<Templates> {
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
        section_pr_count: at("notifications.activityBody.sectionPrCount")?,
        section_pr_many: at("notifications.activityBody.sectionPrMany")?,
        section_pr_many_one: at("notifications.activityBody.sectionPrManyOne")?,
        faster_on_route: at("notifications.activityBody.fasterOnRoute")?,
        faster_on_route_delta: at("notifications.activityBody.fasterOnRouteDelta")?,
        ftp_milestone: at("insights.ftpIncrease")?,
        pace_milestone: at("insights.paceImproved")?,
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
    })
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
    announce_prs: bool,
    announce_milestones: bool,
) -> Option<FfiActivityNotification> {
    build_notification_marked_pooled(
        conn,
        activity_id,
        activity_name,
        announce_prs,
        announce_milestones,
    )
    .map(|(notification, _)| notification)
}

/// [`build_notification_pooled`] with the milestone step the sentence
/// announces. The connection reads only, so the caller that posts the entry
/// records the step.
pub fn build_notification_marked_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    activity_name: &str,
    announce_prs: bool,
    announce_milestones: bool,
) -> Option<(FfiActivityNotification, Option<MilestoneMark>)> {
    let stored = crate::persistence::settings::notification_templates_from(conn).ok()??;
    let strings = templates_from_stored(&stored)?;
    let (mut highlight, mark) =
        resolve_highlight_marked_pooled(conn, activity_id, announce_prs, announce_milestones);
    // A bundle stored before the record clauses joined it cannot write a
    // record, and says what the session worked instead.
    if matches!(highlight, Highlight::StrengthRecord { .. }) && strings.strength_records.is_none() {
        highlight = strength_highlight_pooled(conn, activity_id, false).unwrap_or(Highlight::None);
    }
    Some((notification_for(&highlight, activity_name, &strings), mark))
}

#[cfg(test)]
mod tests;
