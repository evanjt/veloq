//! The ladder and both renderings, against the real English templates.

use super::*;
use crate::persistence::PersistentEngine;
use preferences::NotificationTypes;

/// The gate with the PR and fitness milestone kinds as given.
fn gate(section_pr: bool, fitness_milestone: bool) -> NotificationGate {
    NotificationGate::from(NotificationTypes {
        section_pr,
        fitness_milestone,
        ..NotificationTypes::default()
    })
}

/// Every kind on but the slower one.
fn without_slower() -> NotificationGate {
    NotificationGate::from(NotificationTypes {
        slower_than_usual: false,
        ..NotificationTypes::default()
    })
}

/// The gate with every kind on except the ones `change` turns off.
fn gate_without_kind(change: impl FnOnce(&mut NotificationTypes)) -> NotificationGate {
    let mut types = NotificationTypes::default();
    change(&mut types);
    NotificationGate::from(types)
}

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
        section_pr: "Section PR on {{name}}".into(),
        section_pr_delta: "Section PR on {{name}} ({{delta}} faster)".into(),
        section_pr_estimated: Some("Section PR on {{name}} (about {{delta}} faster)".into()),
        section_pr_count: "PR on {{count}} sections".into(),
        section_pr_many: "Section PR on {{name}} and {{count}} more".into(),
        section_pr_many_one: "Section PR on {{name}} and one more".into(),
        faster_on_route: "Faster than usual on route {{name}}".into(),
        faster_on_route_delta: "Faster than usual on route {{name}} ({{delta}} faster)".into(),
        pr_attempts: Some(", fastest of {{count}}".into()),
        pr_attempts_stored: Some(", fastest of {{count}} stored".into()),
        ftp_milestone: "Cycling eFTP: {{current}}W (+{{change}}W)".into(),
        pace_milestone: Some("Critical speed: {{current}} ({{delta}} faster)".into()),
        swim_pace_milestone: Some("Swim CSS: {{current}} ({{delta}} faster)".into()),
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
        usual: Some(UsualTemplates {
            section_summary: "{{faster}} of {{total}} sections faster".into(),
            section_summary_slower: "{{faster}} of {{total}} sections faster, {{slower}} slower"
                .into(),
            slower_on_route: "{{name}} route: {{delta}} slower than usual".into(),
            slower_on_section: "{{name}} section: {{delta}} slower than usual".into(),
            new_section: "New section found: {{name}}".into(),
            new_section_unnamed: "New section found".into(),
        }),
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
        is_recent_pr: false,
        trend,
        trend_seconds: gain.map(|g| -f64::from(g)),
        usual_gap_seconds: (trend > 0).then(|| gain.map_or(0.0, f64::from)),
        usual_loss_seconds: (trend < 0).then(|| gain.map_or(0.0, |g| -f64::from(g))),
        time_delta_seconds: Some(20),
        pr_improvement_seconds: pr_improvement,
    }
}

fn prs(count: u32, name: &str, named: bool, improvement: Option<u32>) -> SectionFindings {
    SectionFindings {
        count,
        first_name: name.into(),
        first_named: named,
        first_improvement_seconds: improvement,
        ..SectionFindings::default()
    }
}

/// An activity over `total` sections with no record on any, `faster` and
/// `slower` of them against usual, the first slower one named as given.
fn against_usual(
    total: u32,
    faster: u32,
    slower: u32,
    first_slower: Option<(&str, u32)>,
) -> SectionFindings {
    SectionFindings {
        total,
        faster,
        slower,
        first_slower: first_slower.map(|(name, gap)| (name.to_string(), gap)),
        ..SectionFindings::default()
    }
}

#[test]
fn a_pr_names_what_it_is_the_fastest_of() {
    let pr = |attempts, partial| Highlight::RoutePr {
        route_name: "River Loop".into(),
        improvement_seconds: Some(55),
        scope: PrScope { attempts, partial },
    };
    assert_eq!(
        body_of(&pr(9, false), ""),
        "Route PR on River Loop (55 s faster), fastest of 9"
    );
    assert_eq!(
        body_of(&pr(9, true), ""),
        "Route PR on River Loop (55 s faster), fastest of 9 stored"
    );
    assert_eq!(
        body_of(&pr(0, true), ""),
        "Route PR on River Loop (55 s faster)",
        "no count, no claim about it"
    );
}

#[test]
fn a_bundle_without_the_count_clauses_words_the_pr_as_before() {
    let strings = Templates {
        pr_attempts: None,
        pr_attempts_stored: None,
        ..english()
    };
    let highlight = Highlight::RoutePrUnnamed {
        improvement_seconds: None,
        scope: PrScope {
            attempts: 4,
            partial: true,
        },
    };
    assert_eq!(notification_for(&highlight, "", &strings).body, "Route PR");
}

fn body_of(highlight: &Highlight, activity_name: &str) -> String {
    notification_for(highlight, activity_name, &english()).body
}

fn section_pr(improvement: Option<u32>, estimated: bool) -> Highlight {
    Highlight::SectionPr {
        section_name: "Climb 1".into(),
        named: true,
        improvement_seconds: improvement,
        estimated,
        scope: PrScope::default(),
    }
}

#[test]
fn every_finding_names_the_registry_kind_that_gates_it_or_recorded() {
    use crate::notifications::preferences::NOTIFICATION_TYPES;
    assert_eq!(section_pr(Some(3), false).notification_type(), "sectionPr");
    assert_eq!(
        Highlight::FasterOnRoute {
            route_name: "Loop".into(),
            gain_seconds: Some(4),
        }
        .notification_type(),
        "fasterThanUsual"
    );
    assert_eq!(
        Highlight::SlowerOnRoute {
            route_name: "Loop".into(),
            gap_seconds: 4,
        }
        .notification_type(),
        "slowerThanUsual"
    );
    assert_eq!(Highlight::None.notification_type(), "recorded");
    for kind in NOTIFICATION_TYPES {
        assert_ne!(kind.id(), "recorded");
    }
}

#[test]
fn a_section_gain_measured_on_estimated_laps_is_worded_as_an_estimate() {
    let body = body_of(&section_pr(Some(3), true), "Ride");
    assert!(
        body.starts_with("Section PR on Climb 1 (about 3 s faster)"),
        "{body}"
    );
    let timed = body_of(&section_pr(Some(3), false), "Ride");
    assert!(
        timed.starts_with("Section PR on Climb 1 (3 s faster)"),
        "{timed}"
    );
}

#[test]
fn an_estimated_gain_with_no_estimate_template_states_no_gain() {
    let mut strings = english();
    strings.section_pr_estimated = None;
    let body = notification_for(&section_pr(Some(3), true), "Ride", &strings).body;
    assert!(body.starts_with("Section PR on Climb 1"), "{body}");
    assert!(!body.contains("faster"), "{body}");
}

// ============================================================================
// The ladder
// ============================================================================

#[test]
fn a_named_route_pr_beats_everything() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", true, 1, None, None)),
        &prs(1, "Climb", true, None),
        &gate(true, true),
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
            scope: PrScope::default(),
        }
    );
}

#[test]
fn a_single_section_pr_names_the_section() {
    let picked = pick_highlight(
        None,
        &prs(1, "Climb", true, Some(8)),
        &gate(true, true),
        None,
    );

    assert_eq!(
        body_of(&picked, "Morning Ride"),
        "Section PR on Climb (8 s faster) - Morning Ride"
    );
}

#[test]
fn several_section_prs_name_the_first_and_count_the_rest() {
    let picked = pick_highlight(None, &prs(3, "Climb", true, None), &gate(true, true), None);

    assert_eq!(body_of(&picked, ""), "Section PR on Climb and 2 more");
}

#[test]
fn an_unnamed_route_pr_still_reads_as_a_pr() {
    let picked = pick_highlight(
        Some(&route("", true, 1, Some(75), None)),
        &SectionFindings::default(),
        &gate(true, true),
        None,
    );

    assert_eq!(body_of(&picked, ""), "Route PR (1:15 faster)");
}

/// The gate with every kind on and the options as given.
fn gate_with(options: preferences::NotificationOptions) -> NotificationGate {
    NotificationGate::new(NotificationTypes::default(), options)
}

fn pr_source(source: preferences::PrSource) -> preferences::NotificationOptions {
    preferences::NotificationOptions {
        pr_source: source,
        ..Default::default()
    }
}

/// Scenario: an activity holds a named route PR and one section PR.
///
/// Expected behaviour: `sections` announces the section, `routes` the route,
/// and a source with nothing to announce falls to the next rung.
#[test]
fn the_pr_source_picks_which_pr_is_announced() {
    use preferences::PrSource;
    let pick = |source, route_pr: bool, section_count| {
        pick_highlight(
            Some(&route("Lake Loop", route_pr, 1, Some(12), Some(30))),
            &prs(section_count, "Climb", true, Some(8)),
            &gate_with(pr_source(source)),
            None,
        )
    };

    assert!(matches!(
        pick(PrSource::Both, true, 1),
        Highlight::RoutePr { .. }
    ));
    assert!(matches!(
        pick(PrSource::Sections, true, 1),
        Highlight::SectionPr { .. }
    ));
    assert!(matches!(
        pick(PrSource::Routes, true, 1),
        Highlight::RoutePr { .. }
    ));
    assert!(matches!(
        pick(PrSource::Routes, false, 1),
        Highlight::FasterOnRoute { .. }
    ));
    assert!(matches!(
        pick(PrSource::Sections, true, 0),
        Highlight::FasterOnRoute { .. }
    ));
    assert!(matches!(
        pick(PrSource::Sections, true, 3),
        Highlight::SectionPrMany { .. }
    ));
}

/// Scenario: a route PR with no name, and `sections` chosen.
///
/// Expected behaviour: the unnamed route PR is a route PR, so it is skipped.
#[test]
fn an_unnamed_route_pr_is_a_route_pr_for_the_source() {
    let picked = pick_highlight(
        Some(&route("", true, 0, Some(12), None)),
        &SectionFindings::default(),
        &gate_with(pr_source(preferences::PrSource::Sections)),
        None,
    );
    assert_eq!(picked, Highlight::None);
}

#[test]
fn the_defaults_announce_every_pr_and_family() {
    let options = preferences::NotificationOptions::default();
    assert_eq!(options.pr_source, preferences::PrSource::Both);
    assert!(options.milestone_families.ftp);
    assert!(options.milestone_families.run_pace);
    assert!(options.milestone_families.swim_pace);
}

#[test]
fn an_upward_trend_without_a_pr_reads_faster_than_usual() {
    let picked = pick_highlight(
        Some(&route("Lake Loop", false, 1, None, Some(45))),
        &SectionFindings::default(),
        &gate(true, true),
        None,
    );

    assert_eq!(
        body_of(&picked, ""),
        "Faster than usual on route Lake Loop (45 s faster)"
    );
}

/// Scenario: the route's recent window beats the previous one, but this
/// attempt was no quicker than the attempts before it.
///
/// Expected behaviour: nothing is announced, because there is no gain over
/// usual to state.
#[test]
fn the_trend_rung_is_not_claimed_for_an_attempt_that_was_not_quicker() {
    let mut slower = route("Lake Loop", false, 1, None, None);
    slower.usual_gap_seconds = None;
    let picked = pick_highlight(
        Some(&slower),
        &SectionFindings::default(),
        &gate(true, true),
        None,
    );

    assert_eq!(picked, Highlight::None);
}

/// Scenario: a named route with an upward trend and a gain over usual, no PR,
/// and the faster-than-usual switch off.
///
/// Expected behaviour: the rung is skipped, so a fitness milestone the ride
/// caused is announced, and with none there is nothing to announce.
#[test]
fn faster_than_usual_off_falls_through_the_ladder() {
    let off = gate_without_kind(|types| types.faster_than_usual = false);
    let ride = route("Lake Loop", false, 1, None, Some(45));
    let milestone = Highlight::FtpMilestone {
        current_watts: 260,
        change_watts: 5,
    };

    assert_eq!(
        pick_highlight(
            Some(&ride),
            &SectionFindings::default(),
            &off,
            Some(milestone.clone())
        ),
        milestone
    );
    assert_eq!(
        pick_highlight(Some(&ride), &SectionFindings::default(), &off, None),
        Highlight::None
    );
}

/// Scenario: no record, no section faster out of seven, and the named route
/// twenty seconds slower than usual.
///
/// Expected behaviour: the slower finding names the route and says how far
/// off it was; with the slower kind off it is the plain entry.
#[test]
fn a_slower_named_route_says_how_far_off_unless_switched_off() {
    let coast = route("Coast Loop", false, -1, None, Some(-20));
    let sections = against_usual(7, 0, 4, Some(("Ridge Road", 8)));

    let picked = pick_highlight(Some(&coast), &sections, &gate(true, true), None);
    assert_eq!(
        body_of(&picked, ""),
        "Coast Loop route: 20 s slower than usual"
    );
    assert_eq!(picked.tier(), Tier::Recorded);

    let picked = pick_highlight(Some(&coast), &sections, &without_slower(), None);
    assert_eq!(picked, Highlight::None);
    assert_eq!(body_of(&picked, "Morning Ride"), "");
}

/// Scenario: no route, four of seven sections slower and none faster.
///
/// Expected behaviour: the first named slower section is the finding, and
/// with the slower kind off nothing is.
#[test]
fn a_slower_section_says_how_far_off_unless_switched_off() {
    let sections = against_usual(7, 0, 4, Some(("Ridge Road", 8)));

    let picked = pick_highlight(None, &sections, &gate(true, true), None);
    assert_eq!(
        body_of(&picked, ""),
        "Ridge Road section: 8 s slower than usual"
    );
    assert_eq!(
        pick_highlight(None, &sections, &without_slower(), None),
        Highlight::None
    );
}

/// Scenario: three of seven sections faster, none slower, and then four
/// slower beside them with the slower kind on and off.
///
/// Expected behaviour: the summary is the finding, and its slower count is
/// written only while the slower kind is on.
#[test]
fn faster_on_three_of_seven_sections_is_the_summary() {
    let picked = pick_highlight(None, &against_usual(7, 3, 0, None), &gate(true, true), None);
    assert_eq!(body_of(&picked, ""), "3 of 7 sections faster");

    let sections = against_usual(7, 3, 4, Some(("Ridge Road", 8)));
    let picked = pick_highlight(None, &sections, &gate(true, true), None);
    assert_eq!(body_of(&picked, ""), "3 of 7 sections faster, 4 slower");
    let picked = pick_highlight(None, &sections, &without_slower(), None);
    assert_eq!(body_of(&picked, ""), "3 of 7 sections faster");
}

/// Scenario: three of seven sections faster than usual, and the faster kind
/// switched off, with every kind off and with only the slower kind on.
///
/// Expected behaviour: no summary is written while the faster kind is off, so
/// "3 of 7 sections faster" never reaches the athlete. With every kind off the
/// entry is the plain one. With the slower kind on, a slower section still
/// says so on its own.
#[test]
fn faster_summary_is_written_only_while_the_faster_kind_is_on() {
    let every_kind_off = NotificationGate::from(NotificationTypes {
        section_pr: false,
        fitness_milestone: false,
        slower_than_usual: false,
        faster_than_usual: false,
        new_section: false,
        strength_session: false,
    });
    let faster_only = against_usual(7, 3, 0, None);
    assert!(faster_only.summary(&every_kind_off).is_none());
    assert_eq!(
        pick_highlight(None, &faster_only, &every_kind_off, None),
        Highlight::None
    );

    let faster_off = gate_without_kind(|types| types.faster_than_usual = false);
    let sections = against_usual(7, 3, 4, Some(("Ridge Road", 8)));
    assert!(sections.summary(&faster_off).is_none());
    assert_eq!(
        body_of(&pick_highlight(None, &sections, &faster_off, None), ""),
        "Ridge Road section: 8 s slower than usual"
    );
}

/// Scenario: a section PR on a ride that was also faster than usual on three
/// of its seven sections.
///
/// Expected behaviour: the summary follows the finding where there is room,
/// ahead of the activity name, and the sentence carries it whole.
#[test]
fn the_summary_follows_the_finding_when_there_is_room() {
    let finding = Highlight::SectionPr {
        section_name: "Ridge Road".into(),
        named: true,
        improvement_seconds: None,
        estimated: false,
        scope: PrScope::default(),
    };
    let summary = against_usual(7, 3, 4, None)
        .summary(&gate(true, true))
        .unwrap();
    let posted = notification_with_summary(&finding, Some(&summary), "Morning Ride", &english());
    assert_eq!(
        posted.body,
        "Section PR on Ridge Road · 3 of 7 sections faster, 4 slower"
    );
    assert!(units(&posted.body) <= NOTIFICATION_BODY_MAX);
    assert_eq!(
        posted.sentence.as_deref(),
        Some("Section PR on Ridge Road · 3 of 7 sections faster, 4 slower")
    );

    let long = Highlight::SectionPr {
        section_name: "Ridge".into(),
        named: true,
        improvement_seconds: Some(154),
        estimated: false,
        scope: PrScope::default(),
    };
    let posted = notification_with_summary(&long, Some(&summary), "", &english());
    assert_eq!(
        posted.body, "Section PR on Ridge (2:34 faster) · 3 of 7 sections faster",
        "the slower count gives way before the summary does"
    );
}

/// Scenario: a fitness step on a ride that was also faster than usual on its
/// named route and on most of its sections, and slower on another.
///
/// Expected behaviour: the order is record, milestone, faster than usual,
/// summary, slower than usual, new section.
#[test]
fn the_rungs_come_in_the_owners_order() {
    let step = || {
        Some(Highlight::FtpMilestone {
            current_watts: 285,
            change_watts: 12,
        })
    };
    let faster_route = route("Lake Loop", false, 1, None, Some(45));
    let mut sections = against_usual(7, 3, 4, Some(("Ridge Road", 8)));
    sections.new_section = Some(("Quarry Lane".into(), true));
    let all = gate(true, true);

    assert!(matches!(
        pick_highlight(Some(&faster_route), &sections, &all, step()),
        Highlight::FtpMilestone { .. }
    ));
    assert!(matches!(
        pick_highlight(Some(&faster_route), &sections, &all, None),
        Highlight::FasterOnRoute { .. }
    ));
    assert!(matches!(
        pick_highlight(None, &sections, &all, None),
        Highlight::SectionSummary(_)
    ));
    sections.faster = 0;
    assert!(matches!(
        pick_highlight(None, &sections, &all, None),
        Highlight::SlowerOnSection { .. }
    ));
    let found = pick_highlight(None, &sections, &without_slower(), None);
    assert_eq!(body_of(&found, ""), "New section found: Quarry Lane");
    sections.new_section = None;
    assert_eq!(
        pick_highlight(None, &sections, &without_slower(), None),
        Highlight::None
    );
}

/// Scenario: a ride that found a new section and has nothing else to say.
///
/// Expected behaviour: the new-section line follows its own switch. With it
/// off the ride falls through to the plain entry, and the finding names the
/// kind that gates it.
#[test]
fn new_section_off_falls_through_to_the_plain_entry() {
    let mut sections = SectionFindings::default();
    sections.new_section = Some(("Quarry Lane".into(), true));
    let on = gate_without_kind(|_| {});
    let found = pick_highlight(None, &sections, &on, None);
    assert_eq!(found.notification_type(), "newSection");
    let off = gate_without_kind(|types| types.new_section = false);
    assert_eq!(pick_highlight(None, &sections, &off, None), Highlight::None);
}

#[test]
fn a_milestone_is_the_last_rung_there_is() {
    let picked = pick_highlight(
        None,
        &SectionFindings::default(),
        &gate(true, true),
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

// ============================================================================
// The cap
// ============================================================================

// ============================================================================
// An activity with no name
// ============================================================================

// ============================================================================
// The title follows the ladder
// ============================================================================

// ============================================================================
// The sentence a screen shows
// ============================================================================

// ============================================================================
// Formatting
// ============================================================================

#[test]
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
fn a_delta_in_seconds_takes_the_unit_the_bundle_carries() {
    let japanese = Templates {
        route_pr_delta: "{{name}}のルートPR（{{delta}}短縮）".into(),
        seconds_value: "{{value}}秒".into(),
        ..english()
    };
    let picked = pick_highlight(
        Some(&route("Lake Loop", true, 1, Some(12), None)),
        &SectionFindings::default(),
        &gate(true, true),
        None,
    );

    let body = notification_for(&picked, "", &japanese).body;

    assert_eq!(body, "Lake LoopのルートPR（12秒短縮）");
}

/// Scenario: a bundle stored by a release from before the findings against
/// usual joined it, read by a handler woken before the app is next opened.
///
/// Expected behaviour: the other findings still render, and one against usual
/// leaves the plain entry rather than a dotted path.
#[test]
fn a_bundle_without_the_clauses_against_usual_leaves_the_plain_entry() {
    let mut pairs = stored_pairs();
    pairs.retain(|(key, _)| !USUAL_KEYS.contains(&key.as_str()));
    let stored = crate::persistence::settings::NotificationTemplates {
        locale: "en-AU".into(),
        templates: pairs.into_iter().collect(),
    };

    let strings = templates_from_stored(&stored).expect("the bundle");
    assert_eq!(strings.usual, None);
    let slower = Highlight::SlowerOnSection {
        section_name: "Ridge Road".into(),
        gap_seconds: 8,
    };
    assert_eq!(notification_for(&slower, "Morning Ride", &strings).body, "");
    let pr = Highlight::SectionPr {
        section_name: "Ridge Road".into(),
        named: true,
        improvement_seconds: None,
        estimated: false,
        scope: PrScope::default(),
    };
    let summary = SectionSummary {
        faster: 3,
        slower: 4,
        total: 7,
    };
    assert_eq!(
        notification_with_summary(&pr, Some(&summary), "", &strings).body,
        "Section PR on Ridge Road"
    );
}

// ============================================================================
// The bundle
// ============================================================================

/// Scenario: an athlete upgrades and a push arrives before the app opens, so
/// the stored bundle is the previous release's, written before bundles carried
/// a stamp.
///
/// Expected behaviour: the bundle is refused and no stored wording is rendered
/// over this release's numbers.
#[test]
fn a_bundle_from_another_release_is_refused() {
    let stamped: std::collections::BTreeMap<String, String> = stored_pairs().into_iter().collect();
    assert!(
        templates_from_stored(&crate::persistence::settings::NotificationTemplates {
            locale: "en-GB".into(),
            templates: stamped.clone(),
        })
        .is_some()
    );

    let mut unstamped = stamped.clone();
    unstamped.remove(RELEASE_KEY);
    unstamped.insert(
        "notifications.activityBody.fasterOnRouteDelta".into(),
        "{{name}} ({{delta}} off PR)".into(),
    );
    assert_eq!(
        templates_from_stored(&crate::persistence::settings::NotificationTemplates {
            locale: "en-GB".into(),
            templates: unstamped,
        }),
        None
    );

    let mut older = stamped;
    older.insert(RELEASE_KEY.into(), "0.0.1".into());
    assert_eq!(
        templates_from_stored(&crate::persistence::settings::NotificationTemplates {
            locale: "en-GB".into(),
            templates: older,
        }),
        None
    );
}

/// Scenario: a handler cold-starts a process whose name words are the
/// defaults, and the stored bundle carries the athlete's locale's words.
///
/// Expected behaviour: the push path reads the bundle's words before it reads
/// any name, so an unnamed section reads as the screen reads it.
#[test]
fn the_push_path_takes_the_name_words_from_the_bundle() {
    let _serial = crate::test_globals::serial_global_state();
    let tmp = tempfile::TempDir::new().expect("tempdir");
    let engine =
        PersistentEngine::new(&tmp.path().join("routes.db").to_string_lossy()).expect("the engine");
    let mut pairs = stored_pairs();
    pairs.push((ROUTE_WORD_KEY.to_string(), "Strecke".to_string()));
    pairs.push((SECTION_WORD_KEY.to_string(), "Abschnitt".to_string()));
    engine
        .set_notification_templates("de-DE", &pairs)
        .expect("the write");
    {
        let mut words = crate::persistence::NAME_TRANSLATIONS.write().unwrap();
        words.route_word = "Route".to_string();
        words.section_word = "Section".to_string();
    }

    build_notification_pooled(&engine.db, "a1", "Morning Ride", &gate(true, false));

    let words = crate::persistence::NAME_TRANSLATIONS.read().unwrap();
    assert_eq!(words.section_word, "Abschnitt");
    assert_eq!(words.route_word, "Strecke");
}

/// The keys the push site resolves, as it stores them.
fn stored_pairs() -> Vec<(String, String)> {
    pairs_of(english())
}

/// The keys a bundle's templates are stored under, with the optional ones left
/// out when the bundle has none.
pub(super) fn pairs_of(t: Templates) -> Vec<(String, String)> {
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
        ("insights.paceImproved", t.pace_milestone.unwrap()),
        ("insights.swimPaceImproved", t.swim_pace_milestone.unwrap()),
        (SECONDS_VALUE_KEY, t.seconds_value),
    ]
    .into_iter()
    .map(|(k, v)| (k, Some(v)))
    .chain([
        (
            "notifications.activityBody.sectionPrEstimated",
            t.section_pr_estimated,
        ),
        ("notifications.activityBody.prAttempts", t.pr_attempts),
        (
            "notifications.activityBody.prAttemptsStored",
            t.pr_attempts_stored,
        ),
        (STRENGTH_MUSCLES_KEY, t.strength_muscles),
    ])
    .filter_map(|(k, v)| Some((k, v?)))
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
    .chain(
        USUAL_KEYS
            .into_iter()
            .zip(t.usual.map_or_else(Vec::new, |u| {
                vec![
                    u.section_summary,
                    u.section_summary_slower,
                    u.slower_on_route,
                    u.slower_on_section,
                    u.new_section,
                    u.new_section_unnamed,
                ]
            })),
    )
    .chain([
        (
            MONTH_DAY_KEY,
            serde_json::to_string(&t.month_day.expect("a short date")).expect("the pattern"),
        ),
        (
            MONTH_DAY_YEAR_KEY,
            serde_json::to_string(&t.month_day_year.expect("a dated short date"))
                .expect("the pattern"),
        ),
    ])
    .map(|(k, v)| (k.to_string(), v))
    .chain([(
        RELEASE_KEY.to_string(),
        env!("CARGO_PKG_VERSION").to_string(),
    )])
    .chain(
        t.muscle_names
            .into_iter()
            .map(|(slug, name)| (muscle_name_key(&slug), name)),
    )
    .collect()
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
pub(super) fn every_locale() -> Vec<(String, Templates)> {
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
                section_pr_estimated: None,
                section_pr_count: body("sectionPrCount"),
                section_pr_many: body("sectionPrMany"),
                section_pr_many_one: body("sectionPrManyOne"),
                faster_on_route: body("fasterOnRoute"),
                faster_on_route_delta: body("fasterOnRouteDelta"),
                pr_attempts: Some(body("prAttempts")),
                pr_attempts_stored: Some(body("prAttemptsStored")),
                ftp_milestone: at(&["insights", "ftpIncrease"]),
                pace_milestone: Some(at(&["insights", "paceImproved"])),
                swim_pace_milestone: Some(at(&["insights", "swimPaceImproved"])),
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
                usual: Some(UsualTemplates {
                    section_summary: body("sectionSummary"),
                    section_summary_slower: body("sectionSummarySlower"),
                    slower_on_route: body("slowerOnRoute"),
                    slower_on_section: body("slowerOnSection"),
                    new_section: body("newSection"),
                    new_section_unnamed: body("newSectionUnnamed"),
                }),
            },
        ));
    }
    out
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

/// The section findings and the against-usual verdict, over performance
/// results written out by hand: no engine and no database.
mod findings_over_plain_performances {
    use super::{english, gate};
    use crate::notifications::{
        against_usual_on, notification_for, pick_highlight, section_findings_from,
    };
    use crate::sections::{Section, SectionType};
    use crate::types::{SectionLap, SectionPerformanceRecord, SectionPerformanceResult};

    /// One outing: its laps as `(direction, time)`, dated by `day`.
    fn outing(activity: &str, day: i64, laps: &[(&str, f64)]) -> SectionPerformanceRecord {
        let lap_of = |(direction, time): &(&str, f64)| SectionLap {
            pace_text: None,
            id: format!("{activity}-{direction}-{time}"),
            activity_id: activity.to_string(),
            time: *time,
            pace: 400.0 / time,
            distance: 400.0,
            direction: direction.to_string(),
            start_index: 0,
            end_index: 8,
            avg_hr: None,
            avg_power: None,
            coverage: Some(1.0),
            excluded: false,
            outside_distance_band: false,
            match_percentage: None,
            is_record: false,
            is_recent_record: false,
            estimated: false,
            vam_m_per_h: None,
            vertical_w_per_kg: None,
        };
        let best = laps.iter().map(|(_, t)| *t).fold(f64::INFINITY, f64::min);
        let direction_best = |wanted: &str| {
            laps.iter()
                .filter(|(direction, _)| *direction == wanted)
                .map(|(_, t)| *t)
                .reduce(f64::min)
        };
        SectionPerformanceRecord {
            activity_id: activity.to_string(),
            activity_name: activity.to_string(),
            activity_date: crate::WholeNumber(1_700_000_000 + day * 86_400),
            laps: laps.iter().map(lap_of).collect(),
            lap_count: laps.len() as u32,
            best_time: best,
            best_pace: 400.0 / best,
            best_pace_text: None,
            best_forward_time: direction_best("same"),
            best_reverse_time: direction_best("reverse"),
            best_estimated: false,
            avg_time: best,
            avg_pace: 400.0 / best,
            avg_pace_text: None,
            direction: laps[0].0.to_string(),
            section_distance: 400.0,
        }
    }

    /// The result a section read gives over records, oldest first: each
    /// direction's best is the outing with the fastest lap that way.
    fn performances(records: Vec<SectionPerformanceRecord>) -> SectionPerformanceResult {
        let best_in = |direction: &str| {
            records
                .iter()
                .filter_map(|r| {
                    let time = r
                        .laps
                        .iter()
                        .filter(|l| l.direction == direction)
                        .map(|l| l.time)
                        .fold(f64::INFINITY, f64::min);
                    time.is_finite().then(|| {
                        let mut best = r.clone();
                        best.direction = direction.to_string();
                        best.best_time = time;
                        best
                    })
                })
                .reduce(|a, b| if b.best_time < a.best_time { b } else { a })
        };
        SectionPerformanceResult {
            best_forward_record: best_in("same"),
            best_reverse_record: best_in("reverse"),
            records,
            ..Default::default()
        }
    }

    fn section(id: &str, name: &str) -> Section {
        Section {
            id: id.to_string(),
            section_type: SectionType::Auto,
            name: Some(name.to_string()).filter(|n| !n.is_empty()),
            sport_type: "Ride".to_string(),
            polyline: Vec::new(),
            distance_meters: 400.0,
            representative_activity_id: None,
            representative_range: None,
            representative_reversed: false,
            activity_ids: Vec::new(),
            visit_count: 0,
            confidence: None,
            observation_count: None,
            average_spread: None,
            point_density: None,
            scale: None,
            is_user_defined: false,
            stability: None,
            elevation_gain_m: None,
            avg_grade_percent: None,
            elevation_loss_m: None,
            max_grade_percent: None,
            straightness: None,
            klass: None,
            is_lift: false,
            rank_score: None,
            sport_rank_score: None,
            version: None,
            updated_at: None,
            created_at: "2026-01-01T00:00:00Z".to_string(),
            route_ids: None,
            source_activity_id: None,
            start_index: None,
            end_index: None,
            disabled: false,
            superseded_by: None,
            sport_types: vec!["Ride".to_string()],
        }
    }

    fn findings(
        sections: &[Section],
        activity: &str,
        by_section: &[(&str, Vec<SectionPerformanceRecord>)],
    ) -> crate::notifications::SectionFindings {
        section_findings_from(sections, activity, |id| {
            performances(
                by_section
                    .iter()
                    .find(|(section, _)| *section == id)
                    .map(|(_, records)| records.clone())
                    .unwrap_or_default(),
            )
        })
    }

    fn same(activity: &str, day: i64, time: f64) -> SectionPerformanceRecord {
        outing(activity, day, &[("same", time)])
    }

    #[test]
    fn a_first_outing_has_no_record_to_announce() {
        let found = findings(
            &[section("s0", "Climb 1")],
            "a1",
            &[("s0", vec![same("a1", 0, 80.0)])],
        );
        assert_eq!(found.count, 0);
        assert_eq!(found.total, 1);
    }

    #[test]
    fn a_first_reverse_outing_has_no_record_to_announce() {
        let records = vec![same("a1", 0, 80.0), outing("a2", 1, &[("reverse", 2.0)])];
        let found = findings(&[section("s0", "Climb 1")], "a2", &[("s0", records)]);
        assert_eq!(found.count, 0);
    }

    #[test]
    fn the_same_direction_needs_a_strict_beat() {
        let sections = [section("s0", "Climb 1")];
        let beat = findings(
            &sections,
            "a2",
            &[("s0", vec![same("a1", 0, 80.0), same("a2", 1, 79.0)])],
        );
        assert_eq!(beat.count, 1);
        assert_eq!(beat.first_improvement_seconds, Some(1));

        let tied_records = vec![
            same("a1", 0, 80.0),
            same("a2", 1, 79.0),
            same("a3", 2, 79.0),
        ];
        for activity in ["a2", "a3"] {
            let tied = findings(&sections, activity, &[("s0", tied_records.clone())]);
            assert_eq!(
                tied.count, 0,
                "{activity} only equals the other tied effort"
            );
        }
    }

    #[test]
    fn an_out_and_back_outing_is_compared_on_the_direction_it_beat() {
        let sections = [section("s0", "Climb 1")];
        let records = vec![
            outing("a1", 0, &[("same", 80.0), ("reverse", 78.0)]),
            same("a2", 1, 79.0),
        ];
        let found = findings(&sections, "a2", &[("s0", records)]);
        assert_eq!(found.count, 1);
        assert_eq!(found.first_improvement_seconds, Some(1));
    }

    #[test]
    fn a_sub_second_win_counts_and_reads_as_a_plain_record() {
        let sections = [section("s0", "Climb 1")];
        let found = findings(
            &sections,
            "a2",
            &[("s0", vec![same("a1", 0, 80.0), same("a2", 1, 79.6)])],
        );
        assert_eq!(found.count, 1, "a sub-second win is still a record");
        assert_eq!(found.first_improvement_seconds, None);

        let highlight = pick_highlight(None, &found, &gate(true, true), None);
        let body = notification_for(&highlight, "Morning Ride", &english()).body;
        assert!(body.starts_with("Section PR on Climb 1"), "{body}");
        assert!(!body.contains("faster"), "{body}");
        assert!(!body.contains("0 s"), "{body}");
    }

    #[test]
    fn the_gain_is_rounded_to_whole_seconds() {
        let found = findings(
            &[section("s0", "Climb 1")],
            "a2",
            &[("s0", vec![same("a1", 0, 80.0), same("a2", 1, 78.1)])],
        );
        assert_eq!(found.first_improvement_seconds, Some(2));
    }

    #[test]
    fn the_section_named_first_is_the_most_visited_with_ties_by_id() {
        let two_outings = vec![same("a1", 0, 80.0), same("a2", 1, 79.0)];
        let three_outings = vec![
            same("a0", -1, 90.0),
            same("a1", 0, 80.0),
            same("a2", 1, 79.0),
        ];
        let sections = [
            section("s0", "Climb 1"),
            section("s1", "Hill 2"),
            section("s2", "Ridge 3"),
        ];
        let found = findings(
            &sections,
            "a2",
            &[
                ("s0", two_outings.clone()),
                ("s1", three_outings),
                ("s2", two_outings),
            ],
        );
        assert_eq!(found.count, 3);
        assert_eq!(found.first_name, "Hill 2");
        let order: Vec<&str> = found.facts.iter().map(|f| f.section_id.as_str()).collect();
        assert_eq!(order, ["s1", "s0", "s2"]);
    }

    #[test]
    fn faster_and_slower_sections_are_counted_and_the_first_slower_one_is_named() {
        let history = |this: f64| {
            vec![
                same("h1", -3, 100.0),
                same("h2", -2, 100.0),
                same("h3", -1, 100.0),
                same("a1", 0, this),
            ]
        };
        let sections = [
            section("s0", "Climb 1"),
            section("s1", "Hill 2"),
            section("s2", "Ridge 3"),
        ];
        let found = findings(
            &sections,
            "a1",
            &[
                ("s0", history(90.0)),
                ("s1", history(110.0)),
                ("s2", history(100.4)),
            ],
        );
        assert_eq!(found.total, 3);
        assert_eq!(found.faster, 1);
        assert_eq!(found.slower, 1, "a gap inside the deadband claims nothing");
        assert_eq!(found.first_slower, Some(("Hill 2".to_string(), 10)));
    }

    #[test]
    fn against_usual_needs_three_earlier_efforts() {
        let few = performances(vec![
            same("h1", -2, 100.0),
            same("h2", -1, 100.0),
            same("a1", 0, 80.0),
        ]);
        assert_eq!(against_usual_on(&few, "a1"), None);
        assert_eq!(against_usual_on(&few, "missing"), None);
    }

    #[test]
    fn against_usual_signs_the_gap_and_rounds_it_to_whole_seconds() {
        let earlier = [
            same("h1", -3, 100.0),
            same("h2", -2, 100.0),
            same("h3", -1, 100.0),
        ];
        let with = |this: f64| {
            let mut records = earlier.to_vec();
            records.push(same("a1", 0, this));
            performances(records)
        };
        assert_eq!(against_usual_on(&with(90.0), "a1"), Some((1, 10)));
        assert_eq!(against_usual_on(&with(112.6), "a1"), Some((-1, 13)));
        assert_eq!(against_usual_on(&with(100.4), "a1"), None, "under a second");
    }

    #[test]
    fn against_usual_ignores_an_outing_with_no_counted_lap() {
        let earlier = [
            same("h1", -4, 100.0),
            same("h2", -3, 100.0),
            same("h3", -2, 100.0),
        ];
        let mut records = earlier.to_vec();
        records.push(same("a1", 0, 0.0));
        assert_eq!(against_usual_on(&performances(records), "a1"), None);

        let mut records = vec![same("z", -5, 0.0)];
        records.extend(earlier.to_vec());
        records.push(same("a1", 0, 90.0));
        assert_eq!(
            against_usual_on(&performances(records), "a1"),
            Some((1, 10))
        );
    }

    #[test]
    fn an_outing_with_no_counted_lap_is_not_faster_than_usual() {
        let mut half = same("a1", 0, 50.0);
        half.best_time = 0.0;
        half.best_forward_time = None;
        let records = vec![
            same("h1", -3, 100.0),
            same("h2", -2, 100.0),
            same("h3", -1, 100.0),
            half,
        ];
        assert_eq!(against_usual_on(&performances(records), "a1"), None);
    }

    #[test]
    fn an_earlier_outing_with_no_counted_lap_is_not_part_of_usual() {
        let mut half = same("h0", -4, 50.0);
        half.best_time = 0.0;
        half.best_forward_time = None;
        let records = vec![
            half,
            same("h1", -3, 100.0),
            same("h2", -2, 100.0),
            same("a1", 0, 90.0),
        ];
        assert_eq!(against_usual_on(&performances(records), "a1"), None);
    }

    #[test]
    fn against_usual_ignores_later_outings_and_the_other_direction() {
        let records = vec![
            same("h1", -4, 100.0),
            same("h2", -3, 100.0),
            outing("r1", -2, &[("reverse", 50.0)]),
            same("h3", -1, 100.0),
            same("a1", 0, 90.0),
            same("later", 1, 10.0),
        ];
        assert_eq!(
            against_usual_on(&performances(records), "a1"),
            Some((1, 10))
        );
    }

    /// Scenario: the earlier outings crossed the section both ways, so each is
    /// filed under its first direction and holds a reverse lap as well.
    ///
    /// Expected behaviour: a reverse outing is judged against those reverse
    /// laps, as the activity screen's card for the section judges it.
    #[test]
    fn against_usual_counts_the_reverse_laps_of_an_outing_both_ways() {
        let both_ways =
            |id: &str, day: i64| outing(id, day, &[("same", 120.0), ("reverse", 100.0)]);
        let records = vec![
            outing("r1", -5, &[("reverse", 60.0)]),
            outing("r2", -4, &[("reverse", 60.0)]),
            both_ways("b1", -3),
            both_ways("b2", -2),
            both_ways("b3", -1),
            outing("a1", 0, &[("reverse", 90.0)]),
        ];
        assert_eq!(
            against_usual_on(&performances(records), "a1"),
            Some((1, 10))
        );
    }
}

/// The pooled reader uses committed rows and the athlete's section names.
mod pooled_highlight {
    use super::{english, gate};
    use crate::notifications::{notification_for, resolve_highlight_pooled, section_findings_from};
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
        let announced = resolve_highlight_pooled(&engine.db, "a1", &gate(true, false));
        assert_eq!(
            announced,
            crate::notifications::Highlight::None,
            "the first outing has no rival to beat"
        );
        assert_eq!(
            resolve_highlight_pooled(&engine.db, "a1", &gate(false, false)),
            crate::notifications::Highlight::None
        );
    }

    #[test]
    fn test_section_notification_first_outing_has_no_pr() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let sections = engine.get_sections_for_activity("a1");
        let prs = section_findings_from(&sections, "a1", |id| engine.get_section_performances(id));
        assert_eq!(prs.count, 0);
    }

    fn add_section_outing(engine: &mut PersistentEngine, id: &str, direction: &str, time: f64) {
        add_section_outing_on(engine, id, direction, time, 1);
    }

    /// A record is measured against outings dated before it, so a rival the PR
    /// beat is placed a day earlier than the activity that holds the PR.
    fn add_earlier_section_outing(
        engine: &mut PersistentEngine,
        id: &str,
        direction: &str,
        time: f64,
    ) {
        add_section_outing_on(engine, id, direction, time, -1);
    }

    fn add_section_outing_on(
        engine: &mut PersistentEngine,
        id: &str,
        direction: &str,
        time: f64,
        days_after_a1: i64,
    ) {
        let coords: Vec<GpsPoint> = (0..8)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.3))
            .collect();
        engine
            .add_activity(id.to_string(), coords, "Ride".to_string())
            .unwrap();
        let mut second = engine.activity_metrics.get("a1").unwrap().clone();
        second.activity_id = id.to_string();
        second.name = id.to_string();
        second.date += days_after_a1 * 86_400;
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

    /// Dated a day before a1, so a1 sets its records against it.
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
        metrics.date -= 86_400;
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
        let prs = section_findings_from(&sections, "a1", |id| {
            engine.get_section_performances_filtered(id, Some("Ride"))
        });
        assert_eq!(prs.count, 2);
        assert_eq!(prs.first_name, "Hill 2");
    }

    /// Scenario: a ride holds a section PR, and the PR kind is scoped away
    /// from one sport family.
    ///
    /// Expected behaviour: the family in the list falls to the plain entry, a
    /// ride of another family keeps the PR.
    #[test]
    fn a_family_scoped_out_of_personal_bests_announces_no_section_pr() {
        use crate::FfiSportFamily::{Foot, Ride};
        use crate::notifications::preferences::NotificationOptions;
        use crate::notifications::{Highlight, NotificationGate};
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        add_earlier_section_outing(&mut engine, "a0", "same", old_time + 1.0);
        let scoped = |pr_sports| {
            NotificationGate::new(
                Default::default(),
                NotificationOptions {
                    pr_sports,
                    ..Default::default()
                },
            )
        };
        let resolve = |pr_sports| resolve_highlight_pooled(&engine.db, "a1", &scoped(pr_sports));
        assert!(matches!(resolve(vec![]), Highlight::SectionPr { .. }));
        assert!(matches!(resolve(vec![Foot]), Highlight::SectionPr { .. }));
        assert_eq!(resolve(vec![Ride]), Highlight::None);
    }

    /// Scenario: the account holds an older activity the device has not
    /// stored, and the section has two stored outings, the newer one fastest.
    ///
    /// Expected behaviour: the PR is worded with the laps it was judged over
    /// and says they are the stored ones. With the history held it says the
    /// count alone.
    #[test]
    fn a_section_pr_says_what_it_is_the_fastest_of() {
        use crate::notifications::{Highlight, PrScope};
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        add_earlier_section_outing(&mut engine, "a0", "same", old_time + 1.0);
        let scope = |highlight: Highlight| match highlight {
            Highlight::SectionPr { scope, .. } => scope,
            other => panic!("expected a section PR: {other:?}"),
        };
        assert_eq!(
            scope(resolve_highlight_pooled(
                &engine.db,
                "a1",
                &gate(true, false)
            )),
            PrScope {
                attempts: 2,
                partial: false
            }
        );
        engine
            .db
            .execute(
                "INSERT INTO activity_census (athlete_id, intervals_id, start_date_local)
                 VALUES ('athlete', 'older', '2020-01-01T08:00:00')",
                [],
            )
            .unwrap();
        let announced = resolve_highlight_pooled(&engine.db, "a1", &gate(true, false));
        assert_eq!(
            scope(announced.clone()),
            PrScope {
                attempts: 2,
                partial: true
            }
        );
        let body = notification_for(&announced, "Morning Ride", &english()).body;
        assert!(body.contains("fastest of 2 stored"), "{body}");
    }

    #[test]
    fn a_kept_section_pr_is_not_announced_while_route_matching_is_off() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section_pr(&tmp);
        let old_time = engine.get_section_performances("s0").records[0].best_time;
        add_earlier_section_outing(&mut engine, "a0", "same", old_time + 1.0);
        assert_ne!(
            resolve_highlight_pooled(&engine.db, "a1", &gate(true, false)),
            crate::notifications::Highlight::None,
            "the section PR is announced while detection is on"
        );
        engine.set_detection_enabled(false).unwrap();
        assert_eq!(
            resolve_highlight_pooled(&engine.db, "a1", &gate(true, false)),
            crate::notifications::Highlight::None
        );
    }

    /// Scenario: a ride that sets a section PR, and the next day's ride, which
    /// sets nothing but is the one the engine recorded as moving eFTP from 250 W
    /// to 256 W. The ride after it sets nothing and moved nothing.
    ///
    /// Expected behaviour: the PR ride's sentence is the PR and records no
    /// step; the eFTP ride carries the step, reads it the same on a second
    /// build, and the ride after it carries no step, only how far it was off
    /// its usual on the section.
    #[test]
    fn the_ride_that_moved_eftp_carries_the_step_beside_a_pr_on_the_day_before() {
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
        engine
            .set_eftp_change("a3", first_day + 86_400, 256.0, 6.0, "a3")
            .unwrap();
        let resolve = |id: &str| {
            let resolved = resolve_highlight_marked_pooled(&engine.db, id, &gate(true, true));
            (resolved.highlight, resolved.mark)
        };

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

        assert_eq!(
            resolve("a4"),
            (
                Highlight::SlowerOnSection {
                    section_name: "Climb 1".into(),
                    gap_seconds: 6
                },
                None
            )
        );
    }
}

/// How an activity did against usual on every section it crossed, from the
/// engine's own rows.
mod against_usual {
    use super::{english, gate};
    use crate::notifications::{notification_for, resolve_highlight_pooled};
    use crate::persistence::PersistentEngine;
    use crate::test_globals::serial_global_state;
    use rusqlite::params;
    use tempfile::TempDir;
    use tracematch::GpsPoint;

    /// Six rides a day apart, the last of them `today`, each over every
    /// section. `times[k]` holds section `k`'s six lap times, oldest first.
    fn engine_with_history(tmp: &TempDir, times: &[[f64; 6]]) -> PersistentEngine {
        let db = tmp.path().join("notification_against_usual.db");
        let db_path = db.to_str().unwrap();
        crate::persistence::read_pool::bind(db_path);
        let mut engine = PersistentEngine::new(db_path).unwrap();
        let coords: Vec<GpsPoint> = (0..8)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.3))
            .collect();
        let polyline = serde_json::to_string(
            &coords
                .iter()
                .map(|p| [p.latitude, p.longitude])
                .collect::<Vec<[f64; 2]>>(),
        )
        .unwrap();
        let rides = ["d0", "d1", "d2", "d3", "d4", "today"];
        for (day, id) in rides.iter().enumerate() {
            engine
                .add_activity((*id).to_string(), coords.clone(), "Ride".to_string())
                .unwrap();
            engine
                .set_activity_metrics(vec![crate::ActivityMetrics {
                    activity_id: (*id).to_string(),
                    name: (*id).to_string(),
                    date: 1_700_000_000 + day as i64 * 86_400,
                    distance: 400.0,
                    moving_time: 100,
                    elapsed_time: 100,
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
        }
        for (k, laps) in times.iter().enumerate() {
            let section = format!("s{k}");
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES (?1, 'auto', ?2, 'Ride', ?3, 400.0, 0, 1,
                        '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
                    params![section, format!("Hill {k}"), polyline],
                )
                .unwrap();
            for (id, lap) in rides.iter().zip(laps) {
                engine
                    .db
                    .execute(
                        "INSERT INTO section_activities (section_id, activity_id, direction,
                            start_index, end_index, distance_meters, lap_time, lap_pace)
                         VALUES (?1, ?2, 'same', 1, 8, 400.0, ?3, ?4)",
                        params![section, id, lap, 400.0 / lap],
                    )
                    .unwrap();
            }
        }
        engine
    }

    /// Today against the median of the three rides before it, the usual a
    /// route's "faster than usual" is judged by.
    const FASTER: [f64; 6] = [100.0, 100.0, 100.0, 85.0, 100.0, 90.0];
    const SLOWER: [f64; 6] = [100.0, 100.0, 100.0, 100.0, 100.0, 110.0];
    const STEADY: [f64; 6] = [100.0; 6];

    fn body(engine: &PersistentEngine, gate: &crate::notifications::NotificationGate) -> String {
        let highlight = resolve_highlight_pooled(&engine.db, "today", gate);
        notification_for(&highlight, "", &english()).body
    }

    /// Scenario: no record anywhere, three of seven sections faster than
    /// usual and four slower.
    ///
    /// Expected behaviour: the summary is the headline, with the slower count.
    #[test]
    fn three_of_seven_sections_faster_is_the_summary() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_history(
            &tmp,
            &[FASTER, FASTER, FASTER, SLOWER, SLOWER, SLOWER, SLOWER],
        );
        assert_eq!(
            body(&engine, &gate(true, false)),
            "3 of 7 sections faster, 4 slower"
        );
        let resolved = crate::notifications::resolve_highlight_marked_pooled(
            &engine.db,
            "today",
            &gate(true, false),
        );
        assert_eq!(resolved.highlight.rung(), "section_summary");
        assert_eq!(
            resolved.facts.usual,
            Some(crate::notifications::UsualFacts {
                announce_slower: true,
                total: 7,
                faster: 3,
                slower: 4,
                new_section: None,
            }),
            "the claim records the counts it stated"
        );
    }

    /// Scenario: no record and no section faster, four of seven slower.
    ///
    /// Expected behaviour: the slower finding names the section and how far
    /// off usual it was; no "0 of 7 faster" is ever written.
    #[test]
    fn nothing_faster_and_a_slower_section_says_how_far_off() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_history(
            &tmp,
            &[STEADY, STEADY, STEADY, SLOWER, SLOWER, SLOWER, SLOWER],
        );
        assert_eq!(
            body(&engine, &gate(true, false)),
            "Hill 3 section: 10 s slower than usual"
        );
    }

    /// Scenario: the same ride with the slower kind switched off.
    ///
    /// Expected behaviour: the plain entry, and a summary keeps its faster
    /// count without the slower one.
    #[test]
    fn the_slower_switch_off_leaves_the_plain_entry() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_history(
            &tmp,
            &[STEADY, STEADY, STEADY, SLOWER, SLOWER, SLOWER, SLOWER],
        );
        assert_eq!(body(&engine, &super::without_slower()), "");
        drop(engine);

        let tmp = TempDir::new().unwrap();
        let engine = engine_with_history(
            &tmp,
            &[FASTER, FASTER, FASTER, SLOWER, SLOWER, SLOWER, SLOWER],
        );
        assert_eq!(
            body(&engine, &super::without_slower()),
            "3 of 7 sections faster"
        );
    }

    /// Every ride arrived the day before, today's a minute ago, and the
    /// section was cut a moment after today's arrived.
    fn found_by_today(engine: &PersistentEngine, name: Option<&str>) {
        let now = chrono::Utc::now().timestamp();
        engine
            .db
            .execute(
                "UPDATE activities SET created_at = ?1 WHERE id != 'today'",
                [now - 86_400],
            )
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE activities SET created_at = ?1 WHERE id = 'today'",
                [now - 60],
            )
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE sections SET created_at = ?1, name = ?2 WHERE id = 's0'",
                params![
                    crate::persistence::sections::stamp(chrono::Utc::now()),
                    name
                ],
            )
            .unwrap();
    }

    /// Scenario: a section cut a moment after this ride arrived, over ground
    /// the rides before it had covered a day earlier.
    ///
    /// Expected behaviour: the ride found it, by name or as a new section.
    #[test]
    fn a_section_cut_after_this_ride_arrived_is_found_by_it() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_history(&tmp, &[STEADY, STEADY]);
        found_by_today(&engine, Some("Quarry Lane"));
        assert_eq!(
            body(&engine, &gate(true, false)),
            "New section found: Quarry Lane"
        );
        // An unnamed section reads as the word the screens give it.
        found_by_today(&engine, None);
        let word = engine
            .get_sections_for_activity("today")
            .into_iter()
            .find(|section| section.id == "s0")
            .and_then(|section| section.name)
            .unwrap();
        assert_eq!(
            body(&engine, &gate(true, false)),
            format!("New section found: {word}")
        );
    }

    /// Scenario: a restore stores every ride at once and detection cuts the
    /// sections a moment later; and a section cut long before this ride.
    ///
    /// Expected behaviour: neither was found by this ride.
    #[test]
    fn a_restore_or_an_old_section_finds_nothing() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_history(&tmp, &[STEADY, STEADY]);
        engine
            .db
            .execute(
                "UPDATE sections SET created_at = ?1",
                [crate::persistence::sections::stamp(chrono::Utc::now())],
            )
            .unwrap();
        assert_eq!(body(&engine, &gate(true, false)), "");

        found_by_today(&engine, Some("Quarry Lane"));
        engine
            .db
            .execute(
                "UPDATE sections SET created_at = '2026-01-01T00:00:00Z'",
                [],
            )
            .unwrap();
        assert_eq!(body(&engine, &gate(true, false)), "");
    }
}

/// The fitness step a ride caused, found by the engine from its own rows.
mod fitness_milestone {
    use super::{gate, store_significance};
    use crate::notifications::preferences;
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

    fn record_step(engine: &PersistentEngine, id: &str, date: i64, eftp: f64, delta: f64) {
        engine.set_eftp_change(id, date, eftp, delta, id).unwrap();
    }

    /// Scenario: an athlete rides and the push stores the ride's detail body,
    /// which names the eFTP intervals.icu accepted after it, 262 W, and the
    /// step it was, 6 W. No list window has run and wellness holds nothing.
    ///
    /// Expected behaviour: the body's figures are the ride's recorded step, and
    /// the ride carries the milestone with them.
    #[test]
    fn a_pushed_ride_states_the_step_its_own_body_names() {
        let mut engine = engine_with_rides(&[]);
        let body = r#"{"type":"Ride","name":"Lunch ride","start_date_local":"2023-11-14T12:00:00",
            "icu_rolling_ftp":262,"icu_rolling_ftp_delta":6}"#;
        engine
            .store_activity_detail_body("ride", RIDE_DATE + 3_600, body)
            .unwrap();
        let (eftp, delta, name) =
            crate::persistence::fitness::derivations::eftp_change_from_detail_body(body).unwrap();
        engine
            .set_eftp_change("ride", RIDE_DATE + 3_600, eftp, delta, &name)
            .unwrap();

        assert_eq!(
            fitness_milestone_pooled(&engine.db, "ride"),
            Some(Highlight::FtpMilestone {
                current_watts: 262,
                change_watts: 6
            })
        );
        let step = crate::persistence::fitness::derivations::pooled::activity_fitness_step(
            &engine.db, "ride",
        )
        .unwrap();
        assert_eq!(
            (step.before, step.after, step.unit.as_str()),
            (256.0, 262.0, "W")
        );
    }

    /// Scenario: detail bodies that record no eFTP step of a ride.
    ///
    /// Expected behaviour: none is read from a run's body, from a body whose
    /// delta is zero or absent, or from text that is not a body.
    #[test]
    fn a_body_with_no_ride_step_records_none() {
        use crate::persistence::fitness::derivations::eftp_change_from_detail_body as read;
        assert_eq!(
            read(r#"{"type":"Run","icu_rolling_ftp":262,"icu_rolling_ftp_delta":6}"#),
            None
        );
        assert_eq!(
            read(r#"{"type":"Ride","icu_rolling_ftp":262,"icu_rolling_ftp_delta":0}"#),
            None
        );
        assert_eq!(read(r#"{"type":"Ride","icu_rolling_ftp":262}"#), None);
        assert_eq!(read("not json"), None);
    }

    /// Scenario: wellness reads 262 W today against 256 W thirty days ago, and
    /// the ride's own recorded step is 255 W after a 2 W rise.
    ///
    /// Expected behaviour: the ride states its own step, 2 W, which is under
    /// the milestone step, so there is none. The wellness trend does not
    /// speak for it.
    #[test]
    fn the_wellness_trend_does_not_state_a_rides_step() {
        let engine = engine_with_rides(&[("ride", "Ride", RIDE_DATE + 3_600)]);
        for (offset, eftp) in [(-30, 256), (-1, 256), (0, 262)] {
            engine
                .db
                .execute(
                    "INSERT INTO wellness (date, raw) VALUES (?, ?)",
                    rusqlite::params![
                        day_string(offset),
                        format!(r#"{{"sportInfo":[{{"type":"Ride","eftp":{eftp}}}]}}"#)
                    ],
                )
                .unwrap();
        }
        record_step(&engine, "ride", RIDE_DATE + 3_600, 255.0, 2.0);

        assert_eq!(fitness_milestone_pooled(&engine.db, "ride"), None);
    }

    /// Scenario: a ride crosses a 6 W step, with the athlete's step at 10 W
    /// and then at 6 W.
    ///
    /// Expected behaviour: 10 W withholds the milestone, 6 W announces it.
    #[test]
    fn the_ftp_step_is_the_athletes_setting() {
        let engine = engine_with_rides(&[("ride", "Ride", RIDE_DATE + 3_600)]);
        record_step(&engine, "ride", RIDE_DATE + 3_600, 256.0, 6.0);
        let with_step = |watts| {
            store_significance(
                &engine,
                preferences::Significance {
                    ftp_step_watts: watts,
                    ..Default::default()
                },
            );
            fitness_milestone_pooled(&engine.db, "ride")
        };

        assert_eq!(with_step(10), None);
        assert!(matches!(with_step(6), Some(Highlight::FtpMilestone { .. })));
    }

    /// Scenario: a cycling ride crosses the FTP step with the FTP family off.
    ///
    /// Expected behaviour: the ride carries no milestone, and with it on the
    /// same ride carries it.
    #[test]
    fn a_family_switched_off_announces_no_step() {
        use crate::notifications::preferences::{MilestoneFamilies, NotificationOptions};
        let engine = engine_with_rides(&[("crossing", "Ride", RIDE_DATE + 3_600)]);
        record_step(&engine, "crossing", RIDE_DATE + 3_600, 256.0, 6.0);
        let families = |ftp| NotificationOptions {
            milestone_families: MilestoneFamilies {
                ftp,
                ..Default::default()
            },
            ..Default::default()
        };
        let resolve = |ftp| {
            resolve_highlight_pooled(
                &engine.db,
                "crossing",
                &crate::notifications::NotificationGate::new(Default::default(), families(ftp)),
            )
        };

        assert!(matches!(resolve(true), Highlight::FtpMilestone { .. }));
        assert!(!matches!(resolve(false), Highlight::FtpMilestone { .. }));
    }

    /// Scenario: a ride whose step is 6 W, announced, and a next-day ride.
    ///
    /// Expected behaviour: the next ride carries nothing, and the ride that
    /// announced it reads it again.
    #[test]
    fn a_step_is_announced_once() {
        let engine = engine_with_rides(&[
            ("crossing", "Ride", RIDE_DATE + 3_600),
            ("next-day", "Ride", RIDE_DATE + DAY + 3_600),
        ]);
        record_step(&engine, "crossing", RIDE_DATE + 3_600, 256.0, 6.0);
        record_step(&engine, "next-day", RIDE_DATE + DAY + 3_600, 256.0, 0.5);
        let mark = MilestoneMark {
            family: "cycling",
            step_day: day_string(0),
            activity_id: "crossing".into(),
        };
        assert!(fitness_milestone_pooled(&engine.db, "crossing").is_some());
        record_milestone(&engine.db, &mark).unwrap();

        assert_eq!(fitness_milestone_pooled(&engine.db, "next-day"), None);
        assert!(fitness_milestone_pooled(&engine.db, "crossing").is_some());
    }

    /// Scenario: a morning ride that moved nothing and an afternoon ride the
    /// engine recorded as raising eFTP from 250 W to 260 W.
    ///
    /// Expected behaviour: the afternoon ride carries the milestone and the
    /// morning ride does not.
    #[test]
    fn the_ride_that_moved_eftp_carries_the_step_not_the_first_of_the_day() {
        let engine = engine_with_rides(&[
            ("morning", "Ride", RIDE_DATE + 3_600),
            ("afternoon", "Ride", RIDE_DATE + 50_000),
        ]);
        record_step(&engine, "afternoon", RIDE_DATE + 50_000, 260.0, 10.0);

        assert_eq!(fitness_milestone_pooled(&engine.db, "morning"), None);
        assert_eq!(
            fitness_milestone_pooled(&engine.db, "afternoon"),
            Some(Highlight::FtpMilestone {
                current_watts: 260,
                change_watts: 10
            })
        );
    }

    #[test]
    fn ftp_steps_that_are_not_a_cycling_milestone_are_not_milestones() {
        // (label, sport, eFTP after, delta)
        let cases: [(&str, &str, f64, f64); 3] = [
            (
                "a_rise_under_the_step_is_not_a_milestone",
                "Ride",
                254.0,
                4.0,
            ),
            ("a_fall_in_ftp_is_not_a_milestone", "Ride", 240.0, -10.0),
            ("a_run_does_not_carry_the_cycling_step", "Run", 256.0, 6.0),
        ];
        for (label, sport, after, delta) in cases {
            let engine = engine_with_rides(&[("a", sport, RIDE_DATE + 3_600)]);
            record_step(&engine, "a", RIDE_DATE + 3_600, after, delta);

            assert_eq!(fitness_milestone_pooled(&engine.db, "a"), None, "{label}");
        }
    }

    fn pace_snapshot(engine: &PersistentEngine, sport: &str, speed: f64, day: i64, by: &str) {
        engine.save_pace_snapshot(sport, speed, None, None, RIDE_DATE + day * DAY, 42);
        if !by.is_empty() {
            engine
                .db
                .execute(
                    "UPDATE pace_history SET activity_id = ?1 WHERE sport_type = ?2 AND date = ?3",
                    rusqlite::params![by, sport, RIDE_DATE + day * DAY],
                )
                .unwrap();
        }
    }

    /// Scenario: a morning run and an afternoon run on one day, and a swim.
    /// The day's critical speed snapshot rose from 3.70 to 3.75 m/s and names
    /// the afternoon run as the one that moved it; the swim's day's CSS rose
    /// from 1.00 to 1.05 m/s and names the swim.
    ///
    /// Expected behaviour: the afternoon run states critical speed at its new
    /// pace and the seconds a kilometre it gained, 4:30 to 4:27, as the screen
    /// rounds each; the swim states CSS, 1:40 to 1:35 a hundred metres. The
    /// morning run carries nothing.
    #[test]
    fn the_activity_a_pace_snapshot_names_states_its_step() {
        let engine = engine_with_rides(&[
            ("morning", "Run", RIDE_DATE + 3_600),
            ("afternoon", "Run", RIDE_DATE + 50_000),
            ("swim", "Swim", RIDE_DATE + 3_600),
        ]);
        pace_snapshot(&engine, "Run", 3.70, -1, "");
        pace_snapshot(&engine, "Run", 3.75, 0, "afternoon");
        pace_snapshot(&engine, "Swim", 1.00, -1, "");
        pace_snapshot(&engine, "Swim", 1.05, 0, "swim");

        assert_eq!(fitness_milestone_pooled(&engine.db, "morning"), None);
        assert_eq!(
            fitness_milestone_pooled(&engine.db, "afternoon"),
            Some(Highlight::PaceMilestone {
                swim: false,
                current: "4:27 /km".into(),
                saved_seconds: 3,
            })
        );
        assert_eq!(
            fitness_milestone_pooled(&engine.db, "swim"),
            Some(Highlight::PaceMilestone {
                swim: true,
                current: "1:35 /100m".into(),
                saved_seconds: 5,
            })
        );
        let step = crate::persistence::fitness::derivations::pooled::activity_fitness_step(
            &engine.db,
            "afternoon",
        )
        .unwrap();
        assert_eq!(
            (step.before, step.after, step.unit.as_str()),
            (3.70, 3.75, "m/s")
        );
    }

    /// Scenario: an athlete who reads imperial swims, and the CSS snapshot
    /// naming the swim rose from 0.50 to 1.00 m/s.
    ///
    /// Expected behaviour: the pace is a hundred yards' and the gain over a
    /// minute is written as minutes and seconds.
    #[test]
    fn a_pace_step_is_stated_in_the_athletes_unit() {
        let engine = engine_with_rides(&[("swim", "Swim", RIDE_DATE + 3_600)]);
        engine
            .set_setting(
                crate::persistence::settings::UNIT_PREFERENCE_KEY,
                "imperial",
            )
            .unwrap();
        pace_snapshot(&engine, "Swim", 0.50, -1, "");
        pace_snapshot(&engine, "Swim", 1.00, 0, "swim");

        let highlight = fitness_milestone_pooled(&engine.db, "swim").unwrap();
        assert_eq!(
            highlight,
            Highlight::PaceMilestone {
                swim: true,
                current: "1:31 /100yd".into(),
                saved_seconds: 92,
            }
        );
        assert_eq!(
            crate::notifications::highlight_sentence(&highlight, &super::english()).as_deref(),
            Some("Swim CSS: 1:31 /100yd (1:32 faster)")
        );
    }

    /// Scenario: pace snapshots that are not a step this run caused: a rise
    /// naming no activity, a rise inside the trend's deadband, a fall, and a
    /// rise over a gap that held another run.
    ///
    /// Expected behaviour: none is a milestone.
    #[test]
    fn a_pace_snapshot_that_is_not_this_runs_step_is_not_stated() {
        let cases: [(&str, f64, f64, &str, bool); 4] = [
            ("a rise naming no activity", 3.70, 3.80, "", false),
            ("a rise inside the deadband", 3.70, 3.715, "run", false),
            ("a fall", 3.80, 3.70, "run", false),
            (
                "another run since the last snapshot",
                3.70,
                3.80,
                "run",
                true,
            ),
        ];
        for (label, before, after, by, between) in cases {
            let mut rides = vec![("run", "Run", RIDE_DATE + 3_600)];
            if between {
                rides.push(("between", "Run", RIDE_DATE - 2 * DAY + 3_600));
            }
            let engine = engine_with_rides(&rides);
            pace_snapshot(&engine, "Run", before, -4, "");
            pace_snapshot(&engine, "Run", after, 0, by);

            assert_eq!(fitness_milestone_pooled(&engine.db, "run"), None, "{label}");
        }
    }

    /// Scenario: a run's critical speed step, announced, then read again.
    ///
    /// Expected behaviour: the ladder marks it under the run family and
    /// records the critical speed either side of it as the claim's figures,
    /// and once recorded the run that announced it still reads it.
    #[test]
    fn a_pace_step_is_marked_for_its_family() {
        let engine = engine_with_rides(&[("run", "Run", RIDE_DATE + 3_600)]);
        pace_snapshot(&engine, "Run", 3.70, -1, "");
        pace_snapshot(&engine, "Run", 3.75, 0, "run");

        let resolved = crate::notifications::resolve_highlight_marked_pooled(
            &engine.db,
            "run",
            &gate(true, true),
        );
        let highlight = resolved.highlight;
        assert!(matches!(highlight, Highlight::PaceMilestone { .. }));
        assert_eq!(
            resolved.facts.milestone,
            Some(crate::notifications::MilestoneFacts::Pace {
                swim: false,
                before_metres_per_second: 3.70,
                after_metres_per_second: 3.75,
                day: day_string(0),
            })
        );
        let mark = resolved.mark.expect("the step is the sentence");
        assert_eq!(
            (mark.family, mark.step_day.as_str()),
            ("run", day_string(0).as_str())
        );
        record_milestone(&engine.db, &mark).unwrap();
        assert_eq!(fitness_milestone_pooled(&engine.db, "run"), Some(highlight));
    }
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
                side: None,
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

/// Scenario: a strength session that worked a muscle and set no record, with
/// the strength-session switch off, then on.
///
/// Expected behaviour: off, the entry is the plain one; on, it names the muscle.
/// A record the session set stays under the personal-best switch.
#[test]
fn strength_session_off_posts_the_plain_entry() {
    let (_tmp, engine) = lift_engine();
    curl_session(&engine, "today", 0, 30.0);
    let off = gate_without_kind(|types| types.strength_session = false);

    assert_eq!(
        resolve_highlight_pooled(&engine.db, "today", &off),
        Highlight::None
    );
    assert_eq!(
        resolve_highlight_pooled(&engine.db, "today", &gate(true, true)),
        Highlight::StrengthMuscles {
            muscles: vec!["biceps".into()]
        }
    );

    for (id, days) in [("a", 70), ("b", 50), ("c", 30), ("d", 10)] {
        curl_session(&engine, id, days, 20.0);
    }
    curl_session(&engine, "record", 0, 40.0);
    assert!(matches!(
        resolve_highlight_pooled(&engine.db, "record", &off),
        Highlight::StrengthRecord { .. }
    ));
}

/// Scenario: a stored claim names the rung its entry came from.
///
/// Expected behaviour: the rung gives the registry kind that names the channel,
/// and a rung from no version this knows is the recorded entry.
#[test]
fn a_stored_rung_names_the_kind_that_gates_it() {
    for (rung, kind) in [
        ("section_pr", "sectionPr"),
        ("strength_record", "sectionPr"),
        ("faster_on_route", "fasterThanUsual"),
        ("pace_milestone", "fitnessMilestone"),
        ("slower_on_section", "slowerThanUsual"),
        ("strength_muscles", "strengthSession"),
        ("new_section", "newSection"),
        ("none", "recorded"),
        ("a_rung_from_later", "recorded"),
    ] {
        assert_eq!(kind_for_rung(rung), kind, "{rung}");
    }
}

/// Scenario: the athlete turns Personal bests off for Strength, and a session
/// sets a volume record.
///
/// Expected behaviour: the record is not announced; the session falls to the
/// muscles it worked, and to the plain entry when that switch is off too.
#[test]
fn personal_bests_off_for_strength_hides_the_strength_record() {
    let (_tmp, engine) = lift_engine();
    for (id, days) in [("a", 70), ("b", 50), ("c", 30), ("d", 10)] {
        curl_session(&engine, id, days, 20.0);
    }
    curl_session(&engine, "record", 0, 40.0);
    let scoped = |types: NotificationTypes| {
        NotificationGate::new(
            types,
            preferences::NotificationOptions {
                pr_sports: vec![crate::FfiSportFamily::Strength],
                ..Default::default()
            },
        )
    };

    assert_eq!(
        resolve_highlight_pooled(&engine.db, "record", &scoped(NotificationTypes::default())),
        Highlight::StrengthMuscles {
            muscles: vec!["biceps".into()]
        }
    );
    let muscles_off = NotificationTypes {
        strength_session: false,
        ..NotificationTypes::default()
    };
    assert_eq!(
        resolve_highlight_pooled(&engine.db, "record", &scoped(muscles_off)),
        Highlight::None
    );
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
        resolve_highlight_pooled(&engine.db, "today", &gate(true, true)),
        Highlight::StrengthRecord {
            scope: StrengthScope::Muscle("biceps".into()),
            on: day_of(LIFT_DAY),
            since: Some(day_of(LIFT_DAY - 84 * DAY)),
        }
    );
    let built = build_notification_pooled(&engine.db, "today", "Arm day", &gate(true, true))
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

/// Store the athlete's significance choices on `engine`.
fn store_significance(engine: &PersistentEngine, significance: preferences::Significance) {
    preferences::write(
        &engine.db,
        &preferences::NotificationPreferences {
            enabled: true,
            options: preferences::NotificationOptions {
                significance,
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .unwrap();
}

/// Scenario: four sessions over ten weeks, then one that lifts more than any,
/// with the athlete's reach set to twelve weeks and then to six.
///
/// Expected behaviour: the record reaches back ten weeks, so twelve weeks
/// withholds it and six announces it. The strength screen's sentence moves
/// with it.
#[test]
fn the_strength_record_reach_is_the_athletes_setting() {
    let (_tmp, engine) = lift_engine();
    for (id, days) in [("a", 70), ("b", 50), ("c", 30), ("d", 10)] {
        curl_session(&engine, id, days, 20.0);
    }
    curl_session(&engine, "today", 0, 30.0);
    let announced = |weeks| {
        store_significance(
            &engine,
            preferences::Significance {
                strength_record_weeks: weeks,
                ..Default::default()
            },
        );
        (
            matches!(
                resolve_highlight_pooled(&engine.db, "today", &gate(true, true)),
                Highlight::StrengthRecord { .. }
            ),
            strength_record_sentence_pooled(&engine.db, "today").is_some(),
        )
    };

    assert_eq!(announced(12), (false, false));
    assert_eq!(announced(6), (true, true));
}

fn day_of(wall_seconds: i64) -> chrono::NaiveDate {
    chrono::DateTime::from_timestamp(wall_seconds, 0)
        .expect("a date")
        .date_naive()
}
