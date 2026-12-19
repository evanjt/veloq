//! The ladder and both renderings, against the real English templates.

use super::*;
use crate::persistence::PersistentEngine;

/// The real `en-AU` bundle, so a length assertion means something.
fn english() -> Templates {
    Templates {
        title_pr: "New PR".into(),
        title_faster: "Faster Than Usual".into(),
        title_recorded: "Activity Recorded".into(),
        a_section: "a section".into(),
        route_pr: "Route PR on {{name}}".into(),
        route_pr_delta: "Route PR on {{name}} ({{delta}} faster)".into(),
        route_pr_unnamed: "Route PR".into(),
        route_pr_unnamed_delta: "Route PR ({{delta}} faster)".into(),
        section_pr: "PR on {{name}}".into(),
        section_pr_delta: "PR on {{name}} ({{delta}} faster)".into(),
        section_pr_count: "PR on {{count}} sections".into(),
        section_pr_many: "PR on {{name}} and {{count}} more".into(),
        section_pr_many_one: "PR on {{name}} and one more".into(),
        faster_on_route: "Faster than usual on {{name}}".into(),
        faster_on_route_delta: "Faster than usual on {{name}} ({{delta}} faster)".into(),
        ftp_milestone: "Cycling eFTP: {{current}}W (+{{change}}W)".into(),
        pace_milestone: "Pace improved {{delta}}".into(),
        seconds_value: "{{value}} s".into(),
        strength_muscles: Some("Worked {{muscles}}".into()),
        muscle_names: english_muscle_names(),
        strength_records: Some(StrengthRecordTemplates {
            session_ever: "Most volume in a session".into(),
            session_since: "Most volume since {{date}}".into(),
            muscle_ever: "{{muscle}}: most volume in a session".into(),
            muscle_since: "{{muscle}}: most volume since {{date}}".into(),
            month: "Most volume in a month".into(),
        }),
        month_day: Some(english_date(false)),
        month_day_year: Some(english_date(true)),
    }
}

/// The `en-AU` short date as the app reads it from `Intl`: "23 Mar", and
/// "23 Mar 2025" in another year.
fn english_date(with_year: bool) -> DatePattern {
    use crate::widget_snapshot::DatePart;
    let part = |kind: &str, value: &str| DatePart {
        r#type: kind.into(),
        value: value.into(),
    };
    let mut parts = vec![part("day", ""), part("literal", " "), part("month", "")];
    if with_year {
        parts.extend([part("literal", " "), part("year", "")]);
    }
    DatePattern {
        parts,
        months: [
            "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
        ]
        .map(String::from)
        .to_vec(),
    }
}

fn english_muscle_names() -> std::collections::BTreeMap<String, String> {
    [
        ("chest", "Chest"),
        ("triceps", "Triceps"),
        ("lower-back", "Lower back"),
        ("quadriceps", "Quads"),
        ("gluteal", "Glutes"),
        ("biceps", "Biceps"),
    ]
    .into_iter()
    .map(|(slug, name)| (slug.to_string(), name.to_string()))
    .collect()
}

fn route(
    name: &str,
    is_pr: bool,
    trend: i8,
    pr_improvement: Option<u32>,
    gain: Option<i32>,
) -> crate::FfiActivityRouteHighlight {
    crate::FfiActivityRouteHighlight {
        activity_id: "a1".into(),
        route_id: "r1".into(),
        route_name: name.into(),
        label: crate::route_chip_label(name, is_pr),
        is_pr,
        trend,
        trend_seconds: gain.map(|g| -f64::from(g)),
        time_delta_seconds: Some(20),
        pr_improvement_seconds: pr_improvement,
    }
}

fn prs(count: u32, name: &str, named: bool, improvement: Option<u32>) -> SectionPrs {
    SectionPrs {
        count,
        first_name: name.into(),
        first_named: named,
        first_improvement_seconds: improvement,
    }
}

fn body_of(highlight: &Highlight, activity_name: &str) -> String {
    notification_for(highlight, activity_name, &english()).body
}

const LONG_ACTIVITY: &str = "Wednesday evening chaingang with the Thursday club, long version";
const LONG_ROUTE: &str = "The long way round past the reservoir and back over the ridge";

// ============================================================================
// The ladder
// ============================================================================

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_named_route_pr_beats_everything() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", true, 1, None, None)),
        &prs(1, "Climb", true, None),
        true,
        Some(Highlight::FtpMilestone {
            current_watts: 285,
            change_watts: 12,
        }),
    );

    assert_eq!(
        picked,
        Highlight::RoutePr {
            route_name: "Lake Loop".into(),
            improvement_seconds: None,
        }
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_single_section_pr_names_the_section() {
    let picked = pick_highlight(None, &prs(1, "Climb", true, Some(8)), true, None);

    assert_eq!(
        body_of(&picked, "Morning Ride"),
        "PR on Climb (8 s faster) - Morning Ride"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn several_section_prs_name_the_first_and_count_the_rest() {
    let picked = pick_highlight(None, &prs(3, "Climb", true, None), true, None);

    assert_eq!(body_of(&picked, ""), "PR on Climb and 2 more");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn two_section_prs_use_the_count_of_one_form() {
    let french = Templates {
        section_pr_many: "PR sur {{name}} et {{count}} autres".into(),
        section_pr_many_one: "PR sur {{name}} et un autre".into(),
        ..english()
    };
    let two = pick_highlight(None, &prs(2, "Climb", true, None), true, None);
    let three = pick_highlight(None, &prs(3, "Climb", true, None), true, None);

    assert_eq!(
        highlight_detail(&two, &french).as_deref(),
        Some("PR sur Climb et un autre")
    );
    assert_eq!(
        highlight_detail(&three, &french).as_deref(),
        Some("PR sur Climb et 2 autres")
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn unnamed_section_prs_read_as_a_section_or_a_count() {
    // (label, sections in the PR, expected body)
    let cases: [(&str, u32, &str); 2] = [
        (
            "several_unnamed_section_prs_keep_the_count_form",
            3,
            "PR on 3 sections",
        ),
        (
            "one_unnamed_section_pr_reads_as_a_section",
            1,
            "PR on a section",
        ),
    ];
    for (label, sections, expected) in cases {
        let picked = pick_highlight(None, &prs(sections, "", false, None), true, None);

        assert_eq!(body_of(&picked, ""), expected, "{label}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unnamed_route_pr_still_reads_as_a_pr() {
    let picked = pick_highlight(
        Some(&route("", true, 1, Some(75), None)),
        &SectionPrs::default(),
        true,
        None,
    );

    assert_eq!(body_of(&picked, ""), "Route PR (1:15 faster)");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_pr_category_off_suppresses_prs_but_keeps_route_identity() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", true, 1, Some(12), None)),
        &prs(2, "Climb", true, None),
        false,
        None,
    );

    assert_eq!(body_of(&picked, ""), "Faster than usual on Lake Loop");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_upward_trend_without_a_pr_reads_faster_than_usual() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", false, 1, None, Some(45))),
        &SectionPrs::default(),
        true,
        None,
    );

    assert_eq!(
        body_of(&picked, ""),
        "Faster than usual on Lake Loop (45 s faster)"
    );
}

/// The gain is the change between the median windows, so a zero or negative
/// one is not a gain and the plain form is what is true.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_trend_rung_never_claims_a_time_it_does_not_have() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", false, 1, None, Some(-30))),
        &SectionPrs::default(),
        true,
        None,
    );

    assert_eq!(body_of(&picked, ""), "Faster than usual on Lake Loop");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_downward_trend_is_never_surfaced() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", false, -1, None, None)),
        &SectionPrs::default(),
        true,
        None,
    );

    assert_eq!(picked, Highlight::None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_milestone_is_the_last_rung_there_is() {
    let picked = pick_highlight(
        None,
        &SectionPrs::default(),
        true,
        Some(Highlight::FtpMilestone {
            current_watts: 285,
            change_watts: 12,
        }),
    );

    assert_eq!(
        body_of(&picked, "Morning Ride"),
        "Cycling eFTP: 285W (+12W) - Morning Ride"
    );
    assert_eq!(picked.tier(), Tier::Recorded);
}

/// No floor rung. A distance-and-time line tells the athlete what they already
/// know they did, and it fired on every commute.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_with_nothing_in_it_says_nothing() {
    let picked = pick_highlight(None, &SectionPrs::default(), true, None);

    assert_eq!(picked, Highlight::None);
    assert_eq!(body_of(&picked, LONG_ACTIVITY), "");
    assert_eq!(
        notification_for(&picked, LONG_ACTIVITY, &english()).sentence,
        None
    );
}

// ============================================================================
// The cap
// ============================================================================

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_whole_route_pr_clause_and_its_delta_stay_inside_the_cap() {
    let picked = pick_highlight(
        Some(&route(LONG_ROUTE, true, 1, Some(12), None)),
        &SectionPrs::default(),
        true,
        None,
    );

    let body = body_of(&picked, LONG_ACTIVITY);

    assert!(units(&body) <= NOTIFICATION_BODY_MAX, "{body}");
    assert!(body.starts_with("Route PR on "), "{body}");
    assert!(body.contains("(12 s faster)"), "{body}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_route_name_is_truncated_and_the_delta_never_is() {
    let picked = pick_highlight(
        Some(&route(LONG_ROUTE, true, 1, Some(12), None)),
        &SectionPrs::default(),
        true,
        None,
    );

    let body = body_of(&picked, "Ride");

    assert!(body.contains('\u{2026}'), "{body}");
    assert!(!body.contains("back over the ridge"), "{body}");
    assert!(body.contains("(12 s faster)"), "{body}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_activity_name_is_dropped_rather_than_cutting_into_the_finding() {
    let picked = pick_highlight(
        Some(&route(LONG_ROUTE, true, 1, Some(12), None)),
        &SectionPrs::default(),
        true,
        None,
    );

    assert!(!body_of(&picked, LONG_ACTIVITY).contains("Wednesday"));
}

/// Scenario: an athlete names their commute and rides it daily, none of them a
/// PR and none faster than average.
///
/// Expected behaviour: a named route is not a result on its own, so nothing
/// is raised.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unremarkable_ride_on_a_named_route_raises_nothing() {
    let picked = pick_highlight(
        Some(&route("Work", false, 0, None, None)),
        &SectionPrs::default(),
        true,
        None,
    );

    assert_eq!(picked, Highlight::None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_short_name_is_kept_when_there_is_room_for_it() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", false, 1, None, None)),
        &SectionPrs::default(),
        true,
        None,
    );

    assert_eq!(
        body_of(&picked, "Ride"),
        "Faster than usual on Lake Loop - Ride"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_name_that_lands_exactly_on_the_cap_is_kept_whole() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", false, 1, None, None)),
        &SectionPrs::default(),
        true,
        None,
    );
    let detail = "Faster than usual on Lake Loop - ";
    let name = "x".repeat(NOTIFICATION_BODY_MAX - detail.len());

    let body = body_of(&picked, &name);

    assert_eq!(body, format!("{detail}{name}"));
    assert_eq!(units(&body), NOTIFICATION_BODY_MAX);
    assert!(!body.contains('\u{2026}'));
}

/// The activity name is what is left of the line, and a fragment of one is
/// worth less than the space it takes, so it goes whole or not at all.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_name_with_less_than_a_tail_of_room_is_dropped_rather_than_left_a_fragment() {
    let picked = pick_highlight(
        Some(&route(LONG_ROUTE, true, 1, Some(3665), None)),
        &SectionPrs::default(),
        true,
        None,
    );

    let body = body_of(&picked, "Morning Ride");

    assert!(body.ends_with("(1:01:05 faster)"), "{body}");
    assert!(!body.contains(" - "), "{body}");
    assert!(units(&body) <= NOTIFICATION_BODY_MAX, "{body}");
}

/// Scenario: a translated template is longer than the English it was sized
/// against, so the clause clears the cap with no name left to give.
///
/// Expected behaviour: the delta survives and the place name is what yields.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_longer_translation_gives_up_the_place_name_and_keeps_the_delta() {
    let mut portuguese = english();
    portuguese.faster_on_route_delta =
        "Mais rapido do que o habitual em {{name}} ({{delta}} do recorde)".into();
    let picked = pick_highlight(
        Some(&route(LONG_ROUTE, false, 1, None, Some(154))),
        &SectionPrs::default(),
        true,
        None,
    );

    let body = notification_for(&picked, "Ride", &portuguese).body;

    assert!(body.contains("(2:34 do recorde)"), "{body}");
    assert!(body.contains('\u{2026}'), "{body}");
}

/// Scenario: a clause that has given its place name back to `MIN_PLACE_NAME`
/// and is still over the cap.
///
/// Expected behaviour: it is cut here rather than by the lock screen, so the
/// cut is marked.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clause_with_no_name_left_to_give_is_cut_rather_than_collapsed() {
    let mut verbose = english();
    verbose.faster_on_route =
        "On the route known to everyone in the whole club as {{name}}, once again".into();
    let picked = pick_highlight(
        Some(&route(LONG_ROUTE, false, 1, None, None)),
        &SectionPrs::default(),
        true,
        None,
    );

    let body = notification_for(&picked, "Ride", &verbose).body;

    assert_eq!(units(&body), NOTIFICATION_BODY_MAX);
    assert!(body.ends_with('\u{2026}'), "{body}");
}

// ============================================================================
// An activity with no name
// ============================================================================

/// Scenario: the fetch returned nothing, which it does on three paths: no
/// credentials, the metadata poll exhausting its 15 s, and any thrown
/// exception. There is no name to put in the body.
///
/// Expected behaviour: the body carries whatever the engine still knows and
/// nothing else. It used to fall back to the notification's own title, so the
/// athlete got "Activity Recorded" over "Activity Recorded", which is strictly
/// worse than the generic notification it replaced.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_nameless_activity_is_the_finding_alone_with_no_dangling_separator() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", false, 1, None, None)),
        &SectionPrs::default(),
        true,
        None,
    );

    assert_eq!(body_of(&picked, ""), "Faster than usual on Lake Loop");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_nameless_activity_with_no_finding_is_empty() {
    let picked = pick_highlight(None, &SectionPrs::default(), true, None);

    assert_eq!(body_of(&picked, ""), "");
}

// ============================================================================
// The title follows the ladder
// ============================================================================

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_four_pr_rungs_are_titled_as_prs() {
    for picked in [
        pick_highlight(
            Some(&route("Lake Loop", true, 1, None, None)),
            &SectionPrs::default(),
            true,
            None,
        ),
        pick_highlight(
            Some(&route("", true, 1, None, None)),
            &SectionPrs::default(),
            true,
            None,
        ),
        pick_highlight(None, &prs(1, "Climb", true, None), true, None),
        pick_highlight(None, &prs(4, "Climb", true, None), true, None),
    ] {
        assert_eq!(
            notification_for(&picked, "Ride", &english()).title,
            "New PR",
            "{picked:?}"
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_trend_rung_is_titled_faster_than_usual() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", false, 1, None, None)),
        &SectionPrs::default(),
        true,
        None,
    );

    let built = notification_for(&picked, "Ride", &english());
    assert_eq!(built.tier, "faster");
    assert_eq!(built.title, "Faster Than Usual");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn route_identity_milestones_and_nothing_are_all_titled_recorded() {
    for picked in [
        pick_highlight(
            Some(&route("Lake Loop", false, 0, None, None)),
            &SectionPrs::default(),
            true,
            None,
        ),
        pick_highlight(
            None,
            &SectionPrs::default(),
            true,
            Some(Highlight::PaceMilestone {
                delta: "12s/km".into(),
            }),
        ),
        pick_highlight(None, &SectionPrs::default(), true, None),
    ] {
        let built = notification_for(&picked, "Ride", &english());
        assert_eq!(built.tier, "recorded", "{picked:?}");
        assert_eq!(built.title, "Activity Recorded", "{picked:?}");
    }
}

/// Suppressing PRs drops the title with the body: the athlete who switched
/// them off must not be told "New PR" over a route-identity line.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn suppressing_prs_drops_the_title_to_the_tier_the_body_came_from() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", true, 1, Some(12), None)),
        &prs(2, "Climb", true, None),
        false,
        None,
    );

    let built = notification_for(&picked, "Ride", &english());
    assert_eq!(built.tier, "faster");
    assert_eq!(built.body, "Faster than usual on Lake Loop - Ride");
}

// ============================================================================
// The sentence a screen shows
// ============================================================================

/// A screen has room the lock screen does not, and it must say the same thing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_sentence_gives_up_no_part_of_the_place_name() {
    let picked = pick_highlight(
        Some(&route(LONG_ROUTE, true, 1, Some(12), None)),
        &SectionPrs::default(),
        true,
        None,
    );

    let built = notification_for(&picked, LONG_ACTIVITY, &english());

    assert_eq!(
        built.sentence.as_deref(),
        Some(
            "Route PR on The long way round past the reservoir and back over the ridge (12 s faster)"
        )
    );
    assert!(built.body.contains('\u{2026}'));
}

// ============================================================================
// Formatting
// ============================================================================

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_delta_under_a_minute_is_seconds_and_above_it_is_m_ss() {
    let t = english();
    assert_eq!(format_duration_delta(0, &t), "0 s");
    assert_eq!(format_duration_delta(12, &t), "12 s");
    assert_eq!(format_duration_delta(59, &t), "59 s");
    assert_eq!(format_duration_delta(60, &t), "1:00");
    assert_eq!(format_duration_delta(154, &t), "2:34");
    assert_eq!(format_duration_delta(3665, &t), "1:01:05");
}

/// Scenario: a delta under a minute was written "12s" whatever the locale,
/// while the sentence around it was translated.
///
/// Expected behaviour: the seconds take the unit the pushed bundle carries.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_delta_in_seconds_takes_the_unit_the_bundle_carries() {
    let japanese = Templates {
        route_pr_delta: "{{name}}のルートPR（{{delta}}短縮）".into(),
        seconds_value: "{{value}}秒".into(),
        ..english()
    };
    let picked = pick_highlight(
        Some(&route("Lake Loop", true, 1, Some(12), None)),
        &SectionPrs::default(),
        true,
        None,
    );

    let body = notification_for(&picked, "", &japanese).body;

    assert_eq!(body, "Lake LoopのルートPR（12秒短縮）");
}

/// Scenario: a bundle stored by a push site from before the seconds unit
/// joined it, read by a handler woken before the app is next opened.
///
/// Expected behaviour: the notification still renders, with the SI symbol.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_bundle_without_the_seconds_unit_still_renders() {
    let mut pairs = stored_pairs();
    pairs.retain(|(key, _)| key != SECONDS_VALUE_KEY);
    let stored = crate::persistence::settings::NotificationTemplates {
        locale: "en-AU".into(),
        templates: pairs.into_iter().collect(),
    };

    let strings = templates_from_stored(&stored).expect("the bundle");
    assert_eq!(strings.seconds_value, "{{value}} s");
}

/// Every cap here was sized against JavaScript's `String.length`, which counts
/// UTF-16 units, so a name with an emoji in it has to cut in the same place as
/// the TypeScript renderer did or the screen and the lock screen disagree.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_cap_counts_what_javascript_counts() {
    assert_eq!(units("Lake Loop"), 9);
    assert_eq!(units("caf\u{e9}"), 4);
    assert_eq!(units("\u{1f6b4}"), 2);

    // A cut that would land inside a surrogate pair takes the whole character.
    let trimmed = trim("\u{1f6b4}\u{1f6b4}\u{1f6b4}", 5);
    assert_eq!(trimmed, "\u{1f6b4}\u{1f6b4}\u{2026}");
    assert_eq!(units(&trimmed), 5);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_template_keeps_a_placeholder_it_was_given_no_value_for() {
    assert_eq!(
        interpolate("On {{name}} in {{city}}", &[("name", "Lake Loop")]),
        "On Lake Loop in {{city}}"
    );
}

// ============================================================================
// The bundle
// ============================================================================

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stored_bundle_comes_back_as_it_went_in() {
    let tmp = tempfile::TempDir::new().expect("tempdir");
    let engine =
        PersistentEngine::new(&tmp.path().join("routes.db").to_string_lossy()).expect("the engine");

    assert_eq!(
        crate::persistence::settings::notification_templates_from(&engine.db).expect("the read"),
        None,
        "nothing pushed yet"
    );

    engine
        .set_notification_templates("en-AU", &stored_pairs())
        .expect("the write");

    let stored = crate::persistence::settings::notification_templates_from(&engine.db)
        .expect("the read")
        .expect("the bundle");
    assert_eq!(templates_from_stored(&stored), Some(english()));
}

/// Scenario: a native push handler cold-starts the process on an install whose
/// JavaScript has never pushed a bundle, so there is none to read.
///
/// Expected behaviour: no notification rather than a body of raw keys.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_stored_bundle_means_no_notification_rather_than_raw_keys() {
    let tmp = tempfile::TempDir::new().expect("tempdir");
    let engine =
        PersistentEngine::new(&tmp.path().join("routes.db").to_string_lossy()).expect("the engine");

    assert_eq!(
        build_notification_pooled(&engine.db, "a1", "Ride", true, false),
        None
    );
}

/// Scenario: the push site stored a bundle that is missing a key, which is an
/// older or newer push site than this reader.
///
/// Expected behaviour: none, so the caller posts nothing. A partial bundle
/// renders the missing rung as its own dotted path on a lock screen.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_bundle_missing_a_key_reads_as_none_rather_than_a_dotted_path() {
    let mut pairs = stored_pairs();
    pairs.retain(|(key, _)| key != "notifications.activityBody.fasterOnRoute");
    let stored = crate::persistence::settings::NotificationTemplates {
        locale: "en-AU".into(),
        templates: pairs.into_iter().collect(),
    };

    assert_eq!(templates_from_stored(&stored), None);
}

/// The keys the push site resolves, as it stores them.
fn stored_pairs() -> Vec<(String, String)> {
    let t = english();
    [
        ("notifications.activityPr.title", t.title_pr),
        ("notifications.activityFaster.title", t.title_faster),
        ("notifications.activityRecorded.title", t.title_recorded),
        ("notifications.activityBody.aSection", t.a_section),
        ("notifications.activityBody.routePr", t.route_pr),
        ("notifications.activityBody.routePrDelta", t.route_pr_delta),
        (
            "notifications.activityBody.routePrUnnamed",
            t.route_pr_unnamed,
        ),
        (
            "notifications.activityBody.routePrUnnamedDelta",
            t.route_pr_unnamed_delta,
        ),
        ("notifications.activityBody.sectionPr", t.section_pr),
        (
            "notifications.activityBody.sectionPrDelta",
            t.section_pr_delta,
        ),
        (
            "notifications.activityBody.sectionPrCount",
            t.section_pr_count,
        ),
        (
            "notifications.activityBody.sectionPrMany",
            t.section_pr_many,
        ),
        (
            "notifications.activityBody.sectionPrManyOne",
            t.section_pr_many_one,
        ),
        (
            "notifications.activityBody.fasterOnRoute",
            t.faster_on_route,
        ),
        (
            "notifications.activityBody.fasterOnRouteDelta",
            t.faster_on_route_delta,
        ),
        ("insights.ftpIncrease", t.ftp_milestone),
        ("insights.paceImproved", t.pace_milestone),
        (SECONDS_VALUE_KEY, t.seconds_value),
        (STRENGTH_MUSCLES_KEY, t.strength_muscles.unwrap()),
    ]
    .into_iter()
    .chain(
        STRENGTH_RECORD_KEYS
            .into_iter()
            .zip(t.strength_records.map_or_else(Vec::new, |r| {
                vec![
                    r.session_ever,
                    r.session_since,
                    r.muscle_ever,
                    r.muscle_since,
                    r.month,
                ]
            })),
    )
    .chain([
        (
            MONTH_DAY_KEY,
            serde_json::to_string(&english_date(false)).expect("the pattern"),
        ),
        (
            MONTH_DAY_YEAR_KEY,
            serde_json::to_string(&english_date(true)).expect("the pattern"),
        ),
    ])
    .map(|(k, v)| (k.to_string(), v))
    .chain(
        t.muscle_names
            .into_iter()
            .map(|(slug, name)| (muscle_name_key(&slug), name)),
    )
    .collect()
}

/// Scenario: the ladder against a real engine with an empty library, which is
/// what a handler sees when the activity it was woken for is not indexed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ladder_answers_nothing_for_an_activity_the_engine_does_not_hold() {
    let tmp = tempfile::TempDir::new().expect("tempdir");
    let engine =
        PersistentEngine::new(&tmp.path().join("routes.db").to_string_lossy()).expect("the engine");
    engine
        .set_notification_templates("en-AU", &stored_pairs())
        .expect("the write");

    let built =
        build_notification_pooled(&engine.db, "a1", "Morning Ride", true, false).expect("a built");

    assert_eq!(built.body, "");
    assert_eq!(built.tier, "recorded");
    assert_eq!(built.sentence, None);
}

// ============================================================================
// Every rung, every locale
// ============================================================================

/// The locale every fallback chain ends at, as the app's bundle loader has it.
const ROOT_LOCALE: &str = "en-GB";

/// The first bundle in `chain` holding a string at `path`, the way i18next
/// reads a key through a fallback chain: a regional bundle carries only what
/// differs from its base, so a key it omits is read from the next one.
fn resolved<'a>(chain: &'a [&serde_json::Value], path: &[&str]) -> Option<&'a str> {
    chain.iter().find_map(|bundle| {
        path.iter()
            .try_fold(*bundle, |node, key| node.get(key))
            .and_then(|v| v.as_str())
    })
}

/// The app's fallback chain for each locale, read from `LOCALE_FALLBACKS`
/// rather than copied here, so a bundle stored as overrides is checked with
/// the strings an athlete actually reads.
fn fallback_chains() -> std::collections::HashMap<String, Vec<String>> {
    let path =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../src/i18n/types.ts");
    let source = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("the fallback map at {}: {e}", path.display()));
    let start = source
        .find("export const LOCALE_FALLBACKS")
        .unwrap_or_else(|| panic!("{} has no LOCALE_FALLBACKS", path.display()));
    let block = &source[start..];
    let block = &block[..block.find("\n};").expect("the fallback map closes")];
    let unquote = |s: &str| s.trim().trim_matches('\'').to_string();
    let mut chains = std::collections::HashMap::new();
    for line in block.lines().skip(1) {
        let line = line.trim();
        let Some((key, rest)) = line.split_once(':') else {
            continue;
        };
        let Some(list) = rest.trim().strip_prefix('[') else {
            continue;
        };
        let list = list.split(']').next().unwrap_or("");
        chains.insert(
            unquote(key),
            list.split(',')
                .map(unquote)
                .filter(|s| !s.is_empty())
                .collect(),
        );
    }
    assert!(
        !chains.is_empty(),
        "no fallback chains in {}",
        path.display()
    );
    chains
}

/// The seventeen bundles the app ships, read from the tree rather than copied
/// here, so a template edited in one of them is checked by this. Each is
/// resolved through its fallback chain, so a regional bundle holding only its
/// overrides is checked with the strings it inherits.
///
/// A missing directory fails rather than skipping: a guard that goes quiet
/// when it cannot find its input is worth less than no guard at all.
fn every_locale() -> Vec<(String, Templates)> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../src/i18n/locales");
    let entries = std::fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("the locale bundles at {}: {e}", dir.display()));
    let mut bundles = std::collections::BTreeMap::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let raw = std::fs::read_to_string(&path).expect("the bundle");
        let json: serde_json::Value = serde_json::from_str(&raw).expect("the bundle parses");
        bundles.insert(
            path.file_stem().unwrap().to_string_lossy().to_string(),
            json,
        );
    }
    assert!(!bundles.is_empty(), "no bundles at {}", dir.display());

    let chains = fallback_chains();
    let mut out = Vec::new();
    for locale in bundles.keys() {
        let mut names = chains
            .get(locale)
            .unwrap_or_else(|| panic!("{locale} has no fallback chain"))
            .clone();
        names.push(ROOT_LOCALE.to_string());
        let mut chain: Vec<&serde_json::Value> = Vec::new();
        for name in &names {
            let bundle = bundles
                .get(name)
                .unwrap_or_else(|| panic!("{locale} falls back to {name}, which has no bundle"));
            if !chain.iter().any(|b| std::ptr::eq(*b, bundle)) {
                chain.push(bundle);
            }
        }
        let at = |path: &[&str]| -> String {
            resolved(&chain, path)
                .unwrap_or_else(|| panic!("{locale} resolves no {}", path.join(".")))
                .to_string()
        };
        let body = |key: &str| at(&["notifications", "activityBody", key]);
        out.push((
            locale.clone(),
            Templates {
                title_pr: at(&["notifications", "activityPr", "title"]),
                title_faster: at(&["notifications", "activityFaster", "title"]),
                title_recorded: at(&["notifications", "activityRecorded", "title"]),
                a_section: body("aSection"),
                route_pr: body("routePr"),
                route_pr_delta: body("routePrDelta"),
                route_pr_unnamed: body("routePrUnnamed"),
                route_pr_unnamed_delta: body("routePrUnnamedDelta"),
                section_pr: body("sectionPr"),
                section_pr_delta: body("sectionPrDelta"),
                section_pr_count: body("sectionPrCount"),
                section_pr_many: body("sectionPrMany"),
                section_pr_many_one: body("sectionPrManyOne"),
                faster_on_route: body("fasterOnRoute"),
                faster_on_route_delta: body("fasterOnRouteDelta"),
                ftp_milestone: at(&["insights", "ftpIncrease"]),
                pace_milestone: at(&["insights", "paceImproved"]),
                seconds_value: at(&["units", "secondsValue"]),
                strength_muscles: Some(body("strengthMuscles")),
                muscle_names: MUSCLES
                    .iter()
                    .map(|slug| {
                        let key = muscle_name_key(slug);
                        let path: Vec<&str> = key.split('.').collect();
                        (slug.to_string(), at(&path))
                    })
                    .collect(),
                strength_records: Some(StrengthRecordTemplates {
                    session_ever: body("strengthVolumeEver"),
                    session_since: body("strengthVolumeSince"),
                    muscle_ever: body("strengthMuscleEver"),
                    muscle_since: body("strengthMuscleSince"),
                    month: body("strengthMonthVolume"),
                }),
                // Longer than any short date the app's locales write, so the
                // cap is held to the worst.
                month_day: Some(long_date(false)),
                month_day_year: Some(long_date(true)),
            },
        ));
    }
    out
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_key_resolves_from_the_first_bundle_in_the_chain_that_holds_it() {
    let regional = serde_json::json!({ "n": { "title": "Regional" } });
    let base = serde_json::json!({ "n": { "title": "Base", "body": "Base body" } });
    let chain = [&regional, &base];

    assert_eq!(resolved(&chain, &["n", "title"]), Some("Regional"));
    assert_eq!(resolved(&chain, &["n", "body"]), Some("Base body"));
    assert_eq!(resolved(&chain, &["n", "missing"]), None);
    assert_eq!(resolved(&[], &["n", "title"]), None);
}

/// Long enough that the place-name cap is what decides, in every language.
const LONG_PLACE: &str = "Reservoir ridge and the long way back again";

/// Every rung the ladder can reach, with a place name no template can fit
/// whole and a delta of 2:34 where the rung carries one.
fn every_rung() -> Vec<(&'static str, Highlight, bool)> {
    vec![
        (
            "routePrDelta",
            Highlight::RoutePr {
                route_name: LONG_PLACE.into(),
                improvement_seconds: Some(154),
            },
            true,
        ),
        (
            "routePr",
            Highlight::RoutePr {
                route_name: LONG_PLACE.into(),
                improvement_seconds: None,
            },
            false,
        ),
        (
            "routePrUnnamedDelta",
            Highlight::RoutePrUnnamed {
                improvement_seconds: Some(154),
            },
            true,
        ),
        (
            "routePrUnnamed",
            Highlight::RoutePrUnnamed {
                improvement_seconds: None,
            },
            false,
        ),
        (
            "sectionPrDelta",
            Highlight::SectionPr {
                section_name: LONG_PLACE.into(),
                named: true,
                improvement_seconds: Some(154),
            },
            true,
        ),
        (
            "sectionPr",
            Highlight::SectionPr {
                section_name: LONG_PLACE.into(),
                named: true,
                improvement_seconds: None,
            },
            false,
        ),
        (
            "sectionPrUnnamed",
            Highlight::SectionPr {
                section_name: String::new(),
                named: false,
                improvement_seconds: None,
            },
            false,
        ),
        (
            "sectionPrMany",
            Highlight::SectionPrMany {
                section_name: LONG_PLACE.into(),
                named: true,
                count: 3,
            },
            false,
        ),
        (
            "sectionPrCount",
            Highlight::SectionPrMany {
                section_name: String::new(),
                named: false,
                count: 3,
            },
            false,
        ),
        (
            "fasterOnRouteDelta",
            Highlight::FasterOnRoute {
                route_name: LONG_PLACE.into(),
                gain_seconds: Some(154),
            },
            true,
        ),
        (
            "fasterOnRoute",
            Highlight::FasterOnRoute {
                route_name: LONG_PLACE.into(),
                gain_seconds: None,
            },
            false,
        ),
        (
            "ftpMilestone",
            Highlight::FtpMilestone {
                current_watts: 285,
                change_watts: 12,
            },
            false,
        ),
        (
            "paceMilestone",
            Highlight::PaceMilestone {
                delta: "154s/km".into(),
            },
            false,
        ),
        (
            "strengthMuscles",
            Highlight::StrengthMuscles {
                muscles: MUSCLES.iter().map(|s| s.to_string()).collect(),
            },
            false,
        ),
        (
            "strengthVolumeEver",
            strength_record(StrengthScope::Session, None),
            false,
        ),
        (
            "strengthVolumeSince",
            strength_record(StrengthScope::Session, Some((2024, 9, 23))),
            false,
        ),
        (
            "strengthMonthVolume",
            strength_record(StrengthScope::Month, None),
            false,
        ),
    ]
    .into_iter()
    .chain(MUSCLES.iter().flat_map(|slug| {
        let muscle = || StrengthScope::Muscle(slug.to_string());
        [
            ("strengthMuscleEver", strength_record(muscle(), None), false),
            (
                "strengthMuscleSince",
                strength_record(muscle(), Some((2025, 9, 23))),
                false,
            ),
            (
                "strengthMuscleSinceWithYear",
                strength_record(muscle(), Some((2024, 9, 23))),
                false,
            ),
        ]
    }))
    .collect()
}

/// A record on 15 June 2026, since `since` as year, month and day.
fn strength_record(scope: StrengthScope, since: Option<(i32, u32, u32)>) -> Highlight {
    Highlight::StrengthRecord {
        scope,
        on: chrono::NaiveDate::from_ymd_opt(2026, 6, 15).expect("a day"),
        since: since.map(|(y, m, d)| chrono::NaiveDate::from_ymd_opt(y, m, d).expect("a day")),
    }
}

/// "23 de sept.", and "23 de sept. de 2025" with the year.
fn long_date(with_year: bool) -> DatePattern {
    use crate::widget_snapshot::DatePart;
    let part = |kind: &str, value: &str| DatePart {
        r#type: kind.into(),
        value: value.into(),
    };
    let mut parts = vec![part("day", ""), part("literal", " de "), part("month", "")];
    if with_year {
        parts.extend([part("literal", " de "), part("year", "")]);
    }
    DatePattern {
        parts,
        months: vec!["sept.".to_string(); 12],
    }
}

/// Scenario: the place-name cap was sized against the English templates, and a
/// translated one is longer, so a composed clause can clear the cap on its own
/// with no name left to give.
///
/// Expected behaviour: giving the place name back is enough, in every locale
/// and on every rung. Asserting on the finished body would prove nothing,
/// since the last thing `notification_for` does is cut it to the cap: what has
/// to hold is that the clause fits before that cut, because past it the lock
/// screen loses the end of the finding rather than the end of a name.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn giving_the_place_name_back_makes_every_rung_fit_in_every_locale() {
    for (locale, strings) in every_locale() {
        for (rung, highlight, _) in every_rung() {
            let detail = highlight_detail(&highlight, &strings).expect("a clause");
            assert!(
                units(&detail) <= NOTIFICATION_BODY_MAX,
                "{locale}/{rung}: {} units, {detail}",
                units(&detail)
            );
        }
    }
}

/// And the body that carries it, with an activity name and without one.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_rung_fits_the_cap_in_every_locale() {
    for (locale, strings) in every_locale() {
        for (rung, highlight, _) in every_rung() {
            for activity_name in ["Wednesday evening chaingang with the Thursday club", ""] {
                let body = notification_for(&highlight, activity_name, &strings).body;
                assert!(
                    units(&body) <= NOTIFICATION_BODY_MAX,
                    "{locale}/{rung} with name {activity_name:?}: {} units, {body}",
                    units(&body)
                );
            }
        }
    }
}

/// The delta clause is what an Android lock screen must not drop: it is the
/// only reason the enrichment pipeline exists, so where a rung carries one it
/// survives whatever else does not.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_rung_with_a_delta_keeps_it_in_every_locale() {
    for (locale, strings) in every_locale() {
        for (rung, highlight, has_delta) in every_rung() {
            if !has_delta {
                continue;
            }
            let body = notification_for(
                &highlight,
                "Wednesday evening chaingang with the Thursday club",
                &strings,
            )
            .body;
            assert!(body.contains("2:34"), "{locale}/{rung}: {body}");
        }
    }
}

/// The pooled reader uses committed rows and the athlete's section names.
mod pooled_highlight {
    use super::english;
    use crate::notifications::{notification_for, resolve_highlight_pooled, section_prs_from};
    use crate::persistence::PersistentEngine;
    use crate::test_globals::serial_global_state;
    use rusqlite::params;
    use tempfile::TempDir;
    use tracematch::GpsPoint;

    /// One ride over one section it holds the record on.
    ///
    /// File-backed rather than in-memory, and serial, because the pooled
    /// overlay goes through `read_cache`, whose invalidation stamp is one
    /// process-wide `PRAGMA data_version` against a path. An in-memory engine
    /// has no path to stamp, so it reads whatever another test's database left
    /// in the slot and a rename here would not be seen.
    fn engine_with_a_section_pr(tmp: &TempDir) -> PersistentEngine {
        let db = tmp.path().join("notification_pooled.db");
        let db_path = db.to_str().unwrap();
        // File-backed is only half of it: nothing but `persistent_engine_init`
        // binds, so a test opening its own database leaves the stamp pointing
        // at whatever ran last and the slot holding that library's overlay.
        crate::persistence::read_pool::bind(db_path);
        let mut engine = PersistentEngine::new(db_path).unwrap();
        let coords: Vec<GpsPoint> = (0..8)
            .map(|i| GpsPoint {
                latitude: 46.2 + f64::from(i) * 0.001,
                longitude: 7.3,
                elevation: None,
            })
            .collect();
        engine
            .add_activity("a1".to_string(), coords.clone(), "Ride".to_string())
            .unwrap();
        let polyline = serde_json::to_string(
            &coords
                .iter()
                .map(|p| [p.latitude, p.longitude])
                .collect::<Vec<[f64; 2]>>(),
        )
        .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES ('s0', 'auto', 'Climb 1', 'Ride', ?, 400.0, 0, 1,
                    '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
                params![polyline],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters)
                 VALUES ('s0', 'a1', 'same', 1, 8, 400.0)",
                [],
            )
            .unwrap();
        // A lap has to have a time before it can be a record, and the metrics
        // row is what dates it.
        engine
            .set_activity_metrics(vec![crate::ActivityMetrics {
                activity_id: "a1".to_string(),
                name: "Morning Ride".to_string(),
                date: 1_700_000_000,
                distance: 400.0,
                moving_time: 8,
                elapsed_time: 8,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".to_string(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .unwrap();
        engine.set_time_streams_flat(&["a1".to_string()], &(0..8).collect::<Vec<u32>>(), &[0]);
        engine
    }

    #[test]
    fn test_pooled_section_pr_single_outing_has_no_pr() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_a_section_pr(&tmp);
        let announced = resolve_highlight_pooled(&engine.db, "a1", true, false);
        assert_eq!(
            announced,
            crate::notifications::Highlight::None,
            "the first outing has no rival to beat"
        );
        assert_eq!(
            resolve_highlight_pooled(&engine.db, "a1", false, false),
            crate::notifications::Highlight::None
        );
    }

    #[test]
    fn test_section_notification_first_outing_has_no_pr() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let sections = engine.get_sections_for_activity("a1");
        let prs = section_prs_from(&sections, "a1", |id| engine.get_section_performances(id));
        assert_eq!(prs.count, 0);
    }

    fn add_section_outing(engine: &mut PersistentEngine, id: &str, direction: &str, time: f64) {
        let coords: Vec<GpsPoint> = (0..8)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.3))
            .collect();
        engine
            .add_activity(id.to_string(), coords, "Ride".to_string())
            .unwrap();
        let mut second = engine.activity_metrics.get("a1").unwrap().clone();
        second.activity_id = id.to_string();
        second.name = id.to_string();
        second.date += 86_400;
        engine.set_activity_metrics(vec![second]).unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction, start_index, end_index, distance_meters, lap_time, lap_pace)
                 VALUES ('s0', ?1, ?2, 1, 8, 400.0, ?3, ?4)",
                params![id, direction, time, 400.0 / time],
            )
            .unwrap();
    }

    fn add_second_section(engine: &mut PersistentEngine) {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 SELECT 's1', section_type, 'Hill 2', sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng
                 FROM sections WHERE id = 's0'",
                [],
            )
            .unwrap();
    }

    fn add_activity_of(engine: &mut PersistentEngine, id: &str, sport: &str) {
        let coords: Vec<GpsPoint> = (0..8)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.3))
            .collect();
        engine
            .add_activity(id.to_string(), coords, sport.to_string())
            .unwrap();
        let mut metrics = engine.activity_metrics.get("a1").unwrap().clone();
        metrics.activity_id = id.to_string();
        metrics.name = id.to_string();
        metrics.sport_type = sport.to_string();
        metrics.date += 86_400;
        engine.set_activity_metrics(vec![metrics]).unwrap();
    }

    fn join_section(engine: &mut PersistentEngine, section: &str, activity: &str, time: f64) {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction, start_index, end_index, distance_meters, lap_time, lap_pace)
                 VALUES (?1, ?2, 'same', 1, 8, 400.0, ?3, ?4)",
                params![section, activity, time, 400.0 / time],
            )
            .unwrap();
    }

    #[test]
    fn test_section_notification_names_the_section_most_visited_in_the_activity_sport() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        add_second_section(&mut engine);
        let ride_time = engine.get_section_performances("s0").records[0].best_time;
        // Across every sport the first section has five outings and the second
        // three; among rides it has two and the second has three.
        add_activity_of(&mut engine, "ride2", "Ride");
        add_activity_of(&mut engine, "ride3", "Ride");
        for run in ["run1", "run2", "run3"] {
            add_activity_of(&mut engine, run, "Run");
            join_section(&mut engine, "s0", run, ride_time + 5.0);
        }
        join_section(&mut engine, "s0", "ride2", ride_time + 5.0);
        join_section(&mut engine, "s1", "a1", 4.0);
        join_section(&mut engine, "s1", "ride2", 10.0);
        join_section(&mut engine, "s1", "ride3", 10.0);

        let sections = engine.get_sections_for_activity("a1");
        assert_eq!(sections[0].id, "s0", "most visited across sports");
        let prs = section_prs_from(&sections, "a1", |id| {
            engine.get_section_performances_filtered(id, Some("Ride"))
        });
        assert_eq!(prs.count, 2);
        assert_eq!(prs.first_name, "Hill 2");
    }

    #[test]
    fn test_section_notification_same_direction_requires_strict_beat() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        add_section_outing(&mut engine, "a2", "same", old_time - 1.0);
        let sections = engine.get_sections_for_activity("a2");
        let beat = section_prs_from(&sections, "a2", |id| engine.get_section_performances(id));
        assert_eq!(beat.count, 1);

        add_section_outing(&mut engine, "a3", "same", old_time - 1.0);
        let tied = section_prs_from(&sections, "a2", |id| engine.get_section_performances(id));
        assert_eq!(tied.count, 0, "the earlier of two tied efforts");
        let sections = engine.get_sections_for_activity("a3");
        let later = section_prs_from(&sections, "a3", |id| engine.get_section_performances(id));
        assert_eq!(later.count, 0, "the later of two tied efforts");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_section_notification_first_reverse_outing_has_no_pr() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        add_section_outing(&mut engine, "a2", "reverse", 2.0);
        let sections = engine.get_sections_for_activity("a2");
        let prs = section_prs_from(&sections, "a2", |id| engine.get_section_performances(id));
        assert_eq!(prs.count, 0);
    }

    #[test]
    fn test_section_notification_out_and_back_compares_forward_lap() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction, start_index, end_index, distance_meters, lap_time, lap_pace)
                 VALUES ('s0', 'a1', 'reverse', 5, 7, 400.0, ?1, ?2)",
                params![old_time - 2.0, 400.0 / (old_time - 2.0)],
            )
            .unwrap();
        add_section_outing(&mut engine, "a2", "same", old_time - 1.0);
        let sections = engine.get_sections_for_activity("a2");
        let prs = section_prs_from(&sections, "a2", |id| engine.get_section_performances(id));
        assert_eq!(prs.count, 1);
        assert_eq!(prs.first_improvement_seconds, Some(1));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_section_notification_sub_second_pr_counts_without_a_delta() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        add_section_outing(&mut engine, "a2", "same", old_time - 0.4);
        let sections = engine.get_sections_for_activity("a2");
        let prs = section_prs_from(&sections, "a2", |id| engine.get_section_performances(id));
        assert_eq!(prs.count, 1, "a sub-second win is still a PR");
        assert_eq!(prs.first_improvement_seconds, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_section_notification_sub_second_pr_reads_as_plain_pr() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        add_section_outing(&mut engine, "a2", "same", old_time - 0.4);
        let sections = engine.get_sections_for_activity("a2");
        let prs = section_prs_from(&sections, "a2", |id| engine.get_section_performances(id));
        let highlight = crate::notifications::pick_highlight(None, &prs, true, None);
        let body = notification_for(&highlight, "Morning Ride", &english()).body;
        assert!(body.starts_with("PR on Climb 1"), "{body}");
        assert!(!body.contains("faster"), "{body}");
        assert!(!body.contains("0 s"), "{body}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_section_notification_gap_rounds_to_whole_seconds() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        add_section_outing(&mut engine, "a2", "same", old_time - 1.9);
        let sections = engine.get_sections_for_activity("a2");
        let prs = section_prs_from(&sections, "a2", |id| engine.get_section_performances(id));
        assert_eq!(prs.first_improvement_seconds, Some(2));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_library_has_no_pooled_highlight() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let db = tmp.path().join("notification_pooled_empty.db");
        let db_path = db.to_str().unwrap();
        crate::persistence::read_pool::bind(db_path);
        let engine = PersistentEngine::new(db_path).unwrap();
        assert_eq!(
            resolve_highlight_pooled(&engine.db, "a1", true, false),
            crate::notifications::Highlight::None
        );
    }

    /// The corridor name an athlete gave is resolved from the intent rather
    /// than read off the row, so a pooled ladder that skipped the overlay
    /// would name the section differently in the tray.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_pooled_highlight_uses_the_name_the_athlete_gave() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        add_section_outing(&mut engine, "a0", "same", old_time + 1.0);
        engine
            .set_section_name("s0", Some("Col de la Forclaz"))
            .unwrap();
        let announced = resolve_highlight_pooled(&engine.db, "a1", true, false);
        assert!(
            format!("{announced:?}").contains("Col de la Forclaz"),
            "the overlay name reaches the tray: {announced:?}"
        );
    }

    #[test]
    fn a_kept_section_pr_is_not_announced_while_route_matching_is_off() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        add_section_outing(&mut engine, "a0", "same", old_time + 1.0);
        assert_ne!(
            resolve_highlight_pooled(&engine.db, "a1", true, false),
            crate::notifications::Highlight::None,
            "the section PR is announced while detection is on"
        );
        engine.set_detection_enabled(false).unwrap();
        assert_eq!(
            resolve_highlight_pooled(&engine.db, "a1", true, false),
            crate::notifications::Highlight::None
        );
    }

    /// Scenario: eFTP steps from 250 W to 256 W on the day of a ride that sets
    /// a section PR. The next day's ride sets nothing, and so does the one
    /// after.
    ///
    /// Expected behaviour: the crossing day's sentence is the PR and records
    /// no step; the next day's ride carries the step, reads it the same on a
    /// second build, and the day after that has nothing left to announce once
    /// the step is recorded.
    #[test]
    fn a_pr_on_the_crossing_day_leaves_the_ftp_step_owed_to_the_next_ride() {
        use crate::notifications::{Highlight, record_milestone, resolve_highlight_marked_pooled};
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        add_section_outing(&mut engine, "a2", "same", old_time - 1.0);
        add_section_outing(&mut engine, "a3", "same", old_time + 5.0);
        add_section_outing(&mut engine, "a4", "same", old_time + 6.0);
        let first_day = 1_700_000_000 + 86_400;
        for (id, offset) in [("a2", 0), ("a3", 1), ("a4", 2)] {
            engine
                .db
                .execute(
                    "UPDATE activity_metrics SET date = ? WHERE activity_id = ?",
                    params![first_day + offset * 86_400, id],
                )
                .unwrap();
        }
        for offset in -45..=3_i64 {
            let day = chrono::DateTime::from_timestamp(first_day + offset * 86_400, 0)
                .unwrap()
                .format("%Y-%m-%d")
                .to_string();
            let eftp = if offset >= 0 { 256 } else { 250 };
            engine
                .db
                .execute(
                    "INSERT INTO wellness (date, raw) VALUES (?, ?)",
                    params![
                        day,
                        format!(r#"{{"sportInfo":[{{"type":"Ride","eftp":{eftp}}}]}}"#)
                    ],
                )
                .unwrap();
        }
        let resolve = |id: &str| resolve_highlight_marked_pooled(&engine.db, id, true, true);

        let (crossing, mark) = resolve("a2");
        assert!(
            matches!(crossing, Highlight::SectionPr { .. }),
            "{crossing:?}"
        );
        assert_eq!(mark, None, "a PR carries no step to record");

        let (next, mark) = resolve("a3");
        assert_eq!(
            next,
            Highlight::FtpMilestone {
                current_watts: 256,
                change_watts: 6
            }
        );
        let mark = mark.expect("the step is the sentence");
        assert_eq!(resolve("a3").0, next, "not recorded yet, so still owed");
        record_milestone(&engine.db, &mark).unwrap();
        assert_eq!(
            resolve("a3").0,
            next,
            "the ride that announced it reads it again"
        );

        assert_eq!(resolve("a4"), (Highlight::None, None));
    }
}

/// The fitness step a ride caused, found by the engine from its own rows.
mod fitness_milestone {
    use crate::notifications::{
        Highlight, MilestoneMark, fitness_milestone_pooled, record_milestone,
        resolve_highlight_pooled,
    };
    use crate::persistence::PersistentEngine;

    /// 2023-11-14 UTC, the day every ride here is dated.
    const RIDE_DATE: i64 = 1_699_920_000;
    const DAY: i64 = 86_400;

    fn engine_with_rides(rides: &[(&str, &str, i64)]) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let rows = rides
            .iter()
            .map(|(id, sport, date)| crate::ActivityMetrics {
                activity_id: id.to_string(),
                name: id.to_string(),
                date: *date,
                distance: 1000.0,
                moving_time: 300,
                elapsed_time: 300,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: sport.to_string(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            })
            .collect();
        engine.set_activity_metrics(rows).unwrap();
        engine
    }

    fn day_string(offset: i64) -> String {
        chrono::DateTime::from_timestamp(RIDE_DATE + offset * DAY, 0)
            .unwrap()
            .format("%Y-%m-%d")
            .to_string()
    }

    /// One eFTP per day from `days_before` days before the ride to `days_after`
    /// after it, the value given by `eftp_on(offset)`.
    fn write_eftp(
        engine: &PersistentEngine,
        days_before: i64,
        days_after: i64,
        eftp_on: impl Fn(i64) -> u32,
    ) {
        for offset in -days_before..=days_after {
            let raw = format!(
                r#"{{"sportInfo":[{{"type":"Ride","eftp":{}}}]}}"#,
                eftp_on(offset)
            );
            engine
                .db
                .execute(
                    "INSERT INTO wellness (date, raw) VALUES (?, ?)",
                    rusqlite::params![day_string(offset), raw],
                )
                .unwrap();
        }
    }

    /// Scenario: eFTP sat at 250 W for six weeks and reads 256 W on the day of
    /// the ride, a six watt rise on thirty days earlier.
    ///
    /// Expected behaviour: that ride carries the milestone with the current
    /// figure and the rise, and a ride the next day, with the same rise still
    /// standing, does not announce it a second time.
    #[test]
    fn the_ride_that_crosses_the_ftp_step_carries_it_once() {
        let engine = engine_with_rides(&[
            ("crossing", "Ride", RIDE_DATE + 3_600),
            ("next-day", "Ride", RIDE_DATE + DAY + 3_600),
        ]);
        write_eftp(&engine, 45, 1, |offset| if offset >= 0 { 256 } else { 250 });

        assert_eq!(
            fitness_milestone_pooled(&engine.db, "crossing"),
            Some(Highlight::FtpMilestone {
                current_watts: 256,
                change_watts: 6
            })
        );
        record_milestone(
            &engine.db,
            &MilestoneMark {
                family: "cycling",
                step_day: day_string(0),
                activity_id: "crossing".into(),
            },
        )
        .unwrap();
        assert_eq!(fitness_milestone_pooled(&engine.db, "next-day"), None);
        assert!(
            fitness_milestone_pooled(&engine.db, "crossing").is_some(),
            "the ride that announced it reads it again"
        );
    }

    /// Scenario: eFTP rose to 256 W on the day of a ride that nothing
    /// announced, and a ride the next day finds the rise standing.
    ///
    /// Expected behaviour: the next ride carries it, as a step is owed until an
    /// activity announces it. A rise that has stood past the thirty day
    /// lookback is no longer news.
    #[test]
    fn a_step_nothing_announced_is_owed_to_the_next_ride() {
        let engine = engine_with_rides(&[
            ("crossing", "Ride", RIDE_DATE + 3_600),
            ("next-day", "Ride", RIDE_DATE + DAY + 3_600),
            ("stale", "Ride", RIDE_DATE + 40 * DAY + 3_600),
        ]);
        write_eftp(
            &engine,
            45,
            41,
            |offset| if offset >= 0 { 256 } else { 250 },
        );

        assert!(fitness_milestone_pooled(&engine.db, "next-day").is_some());
        assert_eq!(fitness_milestone_pooled(&engine.db, "stale"), None);
    }

    /// Scenario: two rides on the day eFTP steps from 250 W to 256 W.
    ///
    /// Expected behaviour: only the earlier ride carries the milestone.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn only_the_earliest_ride_of_the_crossing_day_carries_the_ftp_step() {
        let engine = engine_with_rides(&[
            ("later", "Ride", RIDE_DATE + 7_200),
            ("earlier", "Ride", RIDE_DATE + 3_600),
        ]);
        write_eftp(&engine, 45, 0, |offset| if offset >= 0 { 256 } else { 250 });

        assert!(fitness_milestone_pooled(&engine.db, "earlier").is_some());
        assert_eq!(fitness_milestone_pooled(&engine.db, "later"), None);
    }

    /// Scenario: a morning ride that did not move eFTP and an afternoon ride
    /// the engine recorded as the one that raised it, on the day eFTP steps
    /// from 250 W to 260 W.
    ///
    /// Expected behaviour: the afternoon ride carries the milestone and the
    /// morning ride does not.
    #[test]
    fn the_ride_that_moved_eftp_carries_the_step_not_the_first_of_the_day() {
        let engine = engine_with_rides(&[
            ("morning", "Ride", RIDE_DATE + 3_600),
            ("afternoon", "Ride", RIDE_DATE + 50_000),
        ]);
        write_eftp(&engine, 45, 0, |offset| if offset >= 0 { 260 } else { 250 });
        engine
            .db
            .execute(
                "INSERT INTO eftp_changes (activity_id, date, eftp, delta, activity_name) \
                 VALUES ('afternoon', ?, 260, 10, 'afternoon')",
                [RIDE_DATE + 50_000],
            )
            .unwrap();

        assert_eq!(fitness_milestone_pooled(&engine.db, "morning"), None);
        assert_eq!(
            fitness_milestone_pooled(&engine.db, "afternoon"),
            Some(Highlight::FtpMilestone {
                current_watts: 260,
                change_watts: 10
            })
        );
    }

    /// Scenario: eFTP read 250 W thirty one days before the ride, 245 W thirty
    /// days before, and 250 W on every day since.
    ///
    /// Expected behaviour: eFTP did not rise on the ride's day, so no
    /// milestone is announced, although the thirty day baseline moved by 5 W.
    #[test]
    fn a_moving_baseline_with_unchanged_eftp_is_not_a_step() {
        let engine = engine_with_rides(&[("ride", "Ride", RIDE_DATE + 3_600)]);
        write_eftp(
            &engine,
            31,
            0,
            |offset| if offset == -30 { 245 } else { 250 },
        );

        assert_eq!(fitness_milestone_pooled(&engine.db, "ride"), None);
    }

    /// Scenario: a ride and a run on the crossing day, the run earlier.
    ///
    /// Expected behaviour: the run does not take the ride's milestone.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_earlier_activity_of_another_family_does_not_take_the_ftp_step() {
        let engine = engine_with_rides(&[
            ("run", "Run", RIDE_DATE + 1_800),
            ("ride", "Ride", RIDE_DATE + 3_600),
        ]);
        write_eftp(&engine, 45, 0, |offset| if offset >= 0 { 256 } else { 250 });

        assert!(fitness_milestone_pooled(&engine.db, "ride").is_some());
    }

    /// Expected behaviour: of two runs on the day of an improving snapshot,
    /// only the earlier carries the pace step.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn only_the_earliest_run_of_the_snapshot_day_carries_the_pace_step() {
        let engine = engine_with_rides(&[
            ("later", "Run", RIDE_DATE + 7_200),
            ("earlier", "Run", RIDE_DATE + 3_600),
        ]);
        engine.save_pace_snapshot("Run", 4.00, None, None, RIDE_DATE - 7 * DAY, 42);
        engine.save_pace_snapshot("Run", 4.10, None, None, RIDE_DATE + 1_800, 42);

        assert!(fitness_milestone_pooled(&engine.db, "earlier").is_some());
        assert_eq!(fitness_milestone_pooled(&engine.db, "later"), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn ftp_steps_that_are_not_a_cycling_milestone_are_not_milestones() {
        // (label, activity id, sport, eFTP from the day on, eFTP before it)
        let cases: [(&str, &str, &str, u32, u32); 3] = [
            (
                "a_rise_under_the_step_is_not_a_milestone",
                "ride",
                "Ride",
                254,
                250,
            ),
            ("a_fall_in_ftp_is_not_a_milestone", "ride", "Ride", 240, 250),
            (
                "a_run_does_not_carry_the_cycling_step",
                "run",
                "Run",
                256,
                250,
            ),
        ];
        for (label, id, sport, after, before) in cases {
            let engine = engine_with_rides(&[(id, sport, RIDE_DATE + 3_600)]);
            write_eftp(
                &engine,
                45,
                0,
                |offset| if offset >= 0 { after } else { before },
            );

            assert_eq!(fitness_milestone_pooled(&engine.db, id), None, "{label}");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unknown_activity_has_no_milestone() {
        let engine = engine_with_rides(&[]);
        write_eftp(&engine, 45, 0, |offset| if offset >= 0 { 256 } else { 250 });

        assert_eq!(fitness_milestone_pooled(&engine.db, "missing"), None);
    }

    /// Expected behaviour: the switch gates the milestone in the ladder the
    /// push handlers call, and a ride that crosses nothing keeps the ladder's
    /// other rungs.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_switch_gates_the_milestone_in_the_ladder() {
        let engine = engine_with_rides(&[("ride", "Ride", RIDE_DATE + 3_600)]);
        write_eftp(&engine, 45, 0, |offset| if offset >= 0 { 256 } else { 250 });

        assert!(matches!(
            resolve_highlight_pooled(&engine.db, "ride", true, true),
            Highlight::FtpMilestone { .. }
        ));
        assert_eq!(
            resolve_highlight_pooled(&engine.db, "ride", true, false),
            Highlight::None
        );
    }

    /// Scenario: the sync's snapshot on the day of a run raised critical
    /// speed from 4.00 to 4.10 m/s, about six seconds off the kilometre.
    ///
    /// Expected behaviour: that run carries the pace milestone with the saving
    /// in seconds per kilometre. A run the next day, with no newer snapshot,
    /// does not, and neither does a run on a day the snapshot got slower.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_run_on_the_day_of_an_improving_snapshot_carries_the_pace_step() {
        let engine = engine_with_rides(&[
            ("run", "Run", RIDE_DATE + 3_600),
            ("next-day", "Run", RIDE_DATE + DAY + 3_600),
        ]);
        engine.save_pace_snapshot("Run", 4.00, None, None, RIDE_DATE - 7 * DAY, 42);
        engine.save_pace_snapshot("Run", 4.10, None, None, RIDE_DATE + 1_800, 42);

        assert_eq!(
            fitness_milestone_pooled(&engine.db, "run"),
            Some(Highlight::PaceMilestone {
                delta: "6s/km".into()
            })
        );
        record_milestone(
            &engine.db,
            &MilestoneMark {
                family: "run",
                step_day: day_string(0),
                activity_id: "run".into(),
            },
        )
        .unwrap();
        assert_eq!(fitness_milestone_pooled(&engine.db, "next-day"), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_fitness_milestone_imperial_run_notification() {
        let engine = engine_with_rides(&[("run", "Run", RIDE_DATE + 3_600)]);
        engine
            .set_setting("veloq-unit-preference", "imperial")
            .unwrap();
        engine.save_pace_snapshot("Run", 4.00, None, None, RIDE_DATE - 7 * DAY, 42);
        engine.save_pace_snapshot("Run", 4.10, None, None, RIDE_DATE + 1_800, 42);

        let highlight = fitness_milestone_pooled(&engine.db, "run").unwrap();
        assert_eq!(
            crate::notifications::notification_for(&highlight, "Morning Run", &super::english())
                .body,
            "Pace improved 10s/mi - Morning Run"
        );
    }

    /// Scenario: the athlete's intervals.icu body says feet, the choice is `auto`, and
    /// no resolved row was ever written.
    ///
    /// Expected behaviour: the pace reads per mile.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_notification_pace_unit_follows_the_profile_on_auto() {
        let engine = engine_with_rides(&[("run", "Run", RIDE_DATE + 3_600)]);
        engine
            .set_athlete_profile(r#"{"measurement_preference":"feet"}"#)
            .unwrap();
        engine.save_pace_snapshot("Run", 4.00, None, None, RIDE_DATE - 7 * DAY, 42);
        engine.save_pace_snapshot("Run", 4.10, None, None, RIDE_DATE + 1_800, 42);

        let highlight = fitness_milestone_pooled(&engine.db, "run").unwrap();
        assert_eq!(
            crate::notifications::notification_for(&highlight, "Morning Run", &super::english())
                .body,
            "Pace improved 10s/mi - Morning Run"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_fitness_milestone_imperial_swim_notification() {
        let engine = engine_with_rides(&[("swim", "Swim", RIDE_DATE + 3_600)]);
        engine
            .set_setting("veloq-unit-preference", "imperial")
            .unwrap();
        engine.save_pace_snapshot("Swim", 1.00, None, None, RIDE_DATE - 7 * DAY, 42);
        engine.save_pace_snapshot("Swim", 1.05, None, None, RIDE_DATE + 1_800, 42);

        let highlight = fitness_milestone_pooled(&engine.db, "swim").unwrap();
        assert_eq!(
            crate::notifications::notification_for(&highlight, "Pool Swim", &super::english()).body,
            "Pace improved 4s/100yd - Pool Swim"
        );
    }

    /// Scenario: critical speed rose 4.00 to 4.03 m/s, about 0.75 %, under the
    /// trend table's three seconds a kilometre.
    ///
    /// Expected behaviour: the arrow reads flat, so no pace milestone is
    /// pushed; a swim at the same relative gain likewise.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_gain_inside_the_trend_deadband_is_not_a_pace_milestone() {
        let engine = engine_with_rides(&[
            ("run", "Run", RIDE_DATE + 3_600),
            ("swim", "Swim", RIDE_DATE + 3_600),
        ]);
        engine.save_pace_snapshot("Run", 4.00, None, None, RIDE_DATE - 7 * DAY, 42);
        engine.save_pace_snapshot("Run", 4.03, None, None, RIDE_DATE + 1_800, 42);
        engine.save_pace_snapshot("Swim", 1.00, None, None, RIDE_DATE - 7 * DAY, 42);
        engine.save_pace_snapshot("Swim", 1.0075, None, None, RIDE_DATE + 1_800, 42);

        assert_eq!(fitness_milestone_pooled(&engine.db, "run"), None);
        assert_eq!(fitness_milestone_pooled(&engine.db, "swim"), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_slower_snapshot_is_not_a_pace_milestone() {
        let engine = engine_with_rides(&[("run", "Run", RIDE_DATE + 3_600)]);
        engine.save_pace_snapshot("Run", 4.10, None, None, RIDE_DATE - 7 * DAY, 42);
        engine.save_pace_snapshot("Run", 4.00, None, None, RIDE_DATE + 1_800, 42);

        assert_eq!(fitness_milestone_pooled(&engine.db, "run"), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_swim_reports_its_saving_per_hundred_metres() {
        let engine = engine_with_rides(&[("swim", "Swim", RIDE_DATE + 3_600)]);
        engine.save_pace_snapshot("Swim", 1.00, None, None, RIDE_DATE - 7 * DAY, 42);
        engine.save_pace_snapshot("Swim", 1.05, None, None, RIDE_DATE + 1_800, 42);

        assert_eq!(
            fitness_milestone_pooled(&engine.db, "swim"),
            Some(Highlight::PaceMilestone {
                delta: "5s/100m".into()
            })
        );
    }
}

/// Scenario: a strength session whose stored sets work chest and triceps.
///
/// Expected behaviour: the notification names both muscle groups, whichever
/// PR and milestone categories the athlete has on, and a session with no
/// stored sets says nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_strength_session_names_the_muscles_its_sets_worked() {
    let tmp = tempfile::TempDir::new().expect("tempdir");
    let engine =
        PersistentEngine::new(&tmp.path().join("routes.db").to_string_lossy()).expect("the engine");
    engine
        .set_notification_templates("en-AU", &stored_pairs())
        .expect("the write");
    for id in ["lift", "bare"] {
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                     elapsed_time, elevation_gain, sport_type)
                 VALUES (?1, 'Push day', 1700000000, 0, 0, 0, 0, 'WeightTraining')",
                [id],
            )
            .expect("the metrics");
    }
    let bench_press = 0;
    engine
        .store_exercise_sets(
            "lift",
            &[crate::fit::FitExerciseSet {
                set_order: 0,
                exercise_category: bench_press,
                exercise_name: None,
                set_type: 0,
                repetitions: Some(8),
                weight_kg: Some(60.0),
                duration_secs: None,
                start_time: None,
                corrected_from: None,
            }],
        )
        .expect("the sets");

    for (announce_prs, announce_milestones) in [(true, true), (false, false)] {
        let built = build_notification_pooled(
            &engine.db,
            "lift",
            "Push day",
            announce_prs,
            announce_milestones,
        )
        .expect("a bundle is stored");
        assert_eq!(built.body, "Worked Chest, Triceps - Push day");
        assert_eq!(built.sentence.as_deref(), Some("Worked Chest, Triceps"));
    }
    let bare = build_notification_pooled(&engine.db, "bare", "Push day", true, true)
        .expect("a bundle is stored");
    assert_eq!(bare.body, "");
}

/// Scenario: a bundle stored before the strength clause joined it.
///
/// Expected behaviour: it still reads, and a strength session has nothing to say
/// rather than a dotted path on the lock screen.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_bundle_without_the_strength_clause_still_reads() {
    let mut pairs = stored_pairs();
    pairs.retain(|(key, _)| key != STRENGTH_MUSCLES_KEY);
    let stored = crate::persistence::settings::NotificationTemplates {
        locale: "en-AU".into(),
        templates: pairs.into_iter().collect(),
    };
    let strings = templates_from_stored(&stored).expect("an older bundle reads");

    let built = notification_for(
        &Highlight::StrengthMuscles {
            muscles: vec!["chest".into()],
        },
        "Push day",
        &strings,
    );
    assert_eq!(built.body, "");
}

// ============================================================================
// Strength records
// ============================================================================

/// The day the session under test happened, as wall-clock seconds: 15 June
/// 2026 at noon.
const LIFT_DAY: i64 = 1_781_524_800;
const DAY: i64 = 86_400;
const CURL: u16 = 7;
const SQUAT: u16 = 28;

/// A strength session of `(category, weight, reps)` sets, `days_before` the
/// session under test.
fn store_lift(engine: &PersistentEngine, id: &str, days_before: i64, sets: &[(u16, f64, u16)]) {
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                 elapsed_time, elevation_gain, sport_type)
             VALUES (?1, 'Lift', ?2, 0, 0, 0, 0, 'WeightTraining')",
            rusqlite::params![id, LIFT_DAY - days_before * DAY],
        )
        .expect("the metrics");
    let sets: Vec<crate::fit::FitExerciseSet> = sets
        .iter()
        .enumerate()
        .map(
            |(order, (category, weight, reps))| crate::fit::FitExerciseSet {
                set_order: order as u32,
                exercise_category: *category,
                exercise_name: None,
                set_type: 0,
                repetitions: Some(*reps),
                weight_kg: Some(*weight),
                duration_secs: None,
                start_time: None,
                corrected_from: None,
            },
        )
        .collect();
    engine.store_exercise_sets(id, &sets).expect("the sets");
}

fn lift_engine() -> (tempfile::TempDir, PersistentEngine) {
    let tmp = tempfile::TempDir::new().expect("tempdir");
    let engine =
        PersistentEngine::new(&tmp.path().join("routes.db").to_string_lossy()).expect("the engine");
    engine
        .set_notification_templates("en-AU", &stored_pairs())
        .expect("the write");
    (tmp, engine)
}

/// Scenario: twelve weeks ago a session curled 900 kg; four sessions since,
/// all inside the last ten weeks, curled 400 kg each and squatted far more than
/// today. Today curls 750 kg and squats little.
///
/// Expected behaviour: today is no session record, but its biceps volume is
/// the most since the session twelve weeks ago, and the push says so rather
/// than listing the muscles it worked, in the words the screen it opens shows.
#[test]
fn a_muscle_record_names_the_last_session_that_beat_it() {
    let (_tmp, engine) = lift_engine();
    store_lift(&engine, "old", 84, &[(CURL, 30.0, 10); 3]);
    for (id, days) in [("w9", 63), ("w7", 49), ("w5", 35), ("w3", 21)] {
        store_lift(
            &engine,
            id,
            days,
            &[
                (CURL, 20.0, 10),
                (CURL, 20.0, 10),
                (SQUAT, 100.0, 10),
                (SQUAT, 100.0, 10),
                (SQUAT, 100.0, 10),
            ],
        );
    }
    store_lift(
        &engine,
        "today",
        0,
        &[
            (CURL, 25.0, 10),
            (CURL, 25.0, 10),
            (CURL, 25.0, 10),
            (SQUAT, 60.0, 10),
        ],
    );

    assert_eq!(
        resolve_highlight_pooled(&engine.db, "today", true, true),
        Highlight::StrengthRecord {
            scope: StrengthScope::Muscle("biceps".into()),
            on: day_of(LIFT_DAY),
            since: Some(day_of(LIFT_DAY - 84 * DAY)),
        }
    );
    let built = build_notification_pooled(&engine.db, "today", "Arm day", true, true)
        .expect("a bundle is stored");
    assert_eq!(built.title, "New PR");
    assert_eq!(built.body, "Biceps: most volume since 23 Mar - Arm day");

    let opened = crate::persistence::screens::pooled::activity_detail_data(&engine.db, "today", 2);
    assert_eq!(opened.strength_record, built.sentence);
}

/// Curls of `weight` kg, ten reps, `days_before` the session under test.
fn curl_session(engine: &PersistentEngine, id: &str, days_before: i64, weight: f64) {
    store_lift(engine, id, days_before, &[(CURL, weight, 10)]);
}

/// Scenario: four sessions over ten weeks, then one that lifts more than any.
///
/// Expected behaviour: the session's volume is the most of any session, which
/// wins over the muscle it worked, and the date is left out.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_that_lifts_more_than_any_before_is_a_session_record() {
    let (_tmp, engine) = lift_engine();
    for (id, days) in [("a", 70), ("b", 50), ("c", 30), ("d", 10)] {
        curl_session(&engine, id, days, 20.0);
    }
    curl_session(&engine, "today", 0, 30.0);

    let built = build_notification_pooled(&engine.db, "today", "Arm day", true, true)
        .expect("a bundle is stored");
    assert_eq!(built.body, "Most volume in a session - Arm day");
}

/// Scenario: a session that beats everything before it, where what came before
/// is too little to make a record worth a push: three sessions, or four inside
/// six weeks.
///
/// Expected behaviour: the push names the muscles it worked, as before.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_record_over_too_short_a_history_is_not_announced() {
    for earlier in [vec![70, 50, 30], vec![40, 30, 20, 10]] {
        let (_tmp, engine) = lift_engine();
        for (n, days) in earlier.iter().enumerate() {
            curl_session(&engine, &format!("s{n}"), *days, 20.0);
        }
        curl_session(&engine, "today", 0, 30.0);

        assert_eq!(
            resolve_highlight_pooled(&engine.db, "today", true, true),
            Highlight::StrengthMuscles {
                muscles: vec!["biceps".into()]
            },
            "{earlier:?}"
        );
    }
}

/// Scenario: a record session, with the PR category switched off, and with a
/// bundle stored before the record clauses joined it.
///
/// Expected behaviour: both say which muscles it worked.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_record_falls_back_to_the_muscles_when_it_cannot_be_announced() {
    let (_tmp, engine) = lift_engine();
    for (id, days) in [("a", 70), ("b", 50), ("c", 30), ("d", 10)] {
        curl_session(&engine, id, days, 20.0);
    }
    curl_session(&engine, "today", 0, 30.0);

    let off = build_notification_pooled(&engine.db, "today", "Arm day", false, true)
        .expect("a bundle is stored");
    assert_eq!(off.body, "Worked Biceps - Arm day");

    let mut pairs = stored_pairs();
    pairs.retain(|(key, _)| !STRENGTH_RECORD_KEYS.contains(&key.as_str()));
    engine
        .set_notification_templates("en-AU", &pairs)
        .expect("the write");
    let older = build_notification_pooled(&engine.db, "today", "Arm day", true, true)
        .expect("an older bundle reads");
    assert_eq!(older.body, "Worked Biceps - Arm day");
}

/// Scenario: four earlier months of 1,000 kg each, then three June sessions of
/// 600 kg. The second takes June past every earlier month.
///
/// Expected behaviour: the second session announces the month, and neither the
/// first, short of it, nor the third, after it was already crossed, does.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_session_that_crosses_the_month_record_announces_it_once() {
    let (_tmp, engine) = lift_engine();
    for (id, days) in [("jan", 151), ("feb", 120), ("mar", 92), ("apr", 61)] {
        curl_session(&engine, id, days, 100.0);
    }
    curl_session(&engine, "first", 10, 60.0);
    curl_session(&engine, "today", 0, 60.0);
    curl_session(&engine, "third", -5, 60.0);

    let month = |id: &str| {
        matches!(
            resolve_highlight_pooled(&engine.db, id, true, true),
            Highlight::StrengthRecord {
                scope: StrengthScope::Month,
                since: None,
                ..
            }
        )
    };
    assert!(!month("first"));
    assert!(month("today"));
    assert!(!month("third"));
    let built = build_notification_pooled(&engine.db, "today", "Arm day", true, true)
        .expect("a bundle is stored");
    assert_eq!(built.body, "Most volume in a month - Arm day");
}

/// Scenario: records since a day under a year back, across the turn of the
/// year, and since a day more than a year back.
///
/// Expected behaviour: only the day a year or more back carries its year; on
/// the lock screen the year gives way when the clause will not fit, and a
/// bundle with no date pattern writes the day unambiguously.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn only_a_since_day_a_year_back_carries_the_year() {
    let within = strength_record(StrengthScope::Session, Some((2025, 12, 23)));
    let beyond = strength_record(StrengthScope::Session, Some((2025, 3, 1)));
    assert_eq!(
        highlight_sentence(&within, &english()).as_deref(),
        Some("Most volume since 23 Dec")
    );
    assert_eq!(
        highlight_sentence(&beyond, &english()).as_deref(),
        Some("Most volume since 1 Mar 2025")
    );

    let crowded = Templates {
        strength_records: english().strength_records.map(|t| StrengthRecordTemplates {
            muscle_since: "{{muscle}}: the most volume lifted on any day since {{date}}".into(),
            ..t
        }),
        ..english()
    };
    let muscle = strength_record(
        StrengthScope::Muscle("lower-back".into()),
        Some((2025, 3, 1)),
    );
    assert_eq!(
        highlight_detail(&muscle, &crowded).as_deref(),
        Some("Lower back: the most volume lifted on any day since 1 Mar")
    );
    assert_eq!(
        highlight_sentence(&muscle, &crowded).as_deref(),
        Some("Lower back: the most volume lifted on any day since 1 Mar 2025")
    );

    let undated = Templates {
        month_day: None,
        month_day_year: None,
        ..english()
    };
    assert_eq!(
        highlight_sentence(&within, &undated).as_deref(),
        Some("Most volume since 2025-12-23")
    );
}

fn day_of(wall_seconds: i64) -> chrono::NaiveDate {
    chrono::DateTime::from_timestamp(wall_seconds, 0)
        .expect("a date")
        .date_naive()
}
