//! The stored template bundle and the keys JavaScript pushes into it.

use super::*;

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
pub(super) const SECONDS_VALUE_FALLBACK: &str = "{{value}} s";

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
pub(super) fn install_name_words(stored: &NotificationTemplates) {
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
pub(super) fn date_pattern(stored: &NotificationTemplates, key: &str) -> Option<DatePattern> {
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
