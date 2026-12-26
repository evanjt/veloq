//! The ranking over hand-made candidates: what is gated, how each term
//! scores, what the caps keep and what the merge drops.

use super::rank::{self, Context};
use super::{efficiency, section_changed, section_pr, stale_pr};
use crate::{
    FfiInsightCandidate, FfiInsightRow, FfiLayoutBlock, FfiRankedSection, FfiRankedSectionsBySport,
    FfiSportFamily, FfiSportFamilyChoice,
};

const NOW: i64 = 1_782_000_000;
const DAY: i64 = 86_400;

fn candidate(category: &str, key: &str) -> FfiInsightCandidate {
    FfiInsightCandidate {
        category: category.to_string(),
        key: key.to_string(),
        args: Vec::new(),
        source_date: NOW as f64,
        section_id: None,
        route_id: None,
        sport_type: None,
        priority: 3,
        confidence: None,
        repetition_count: None,
        signal_delta: None,
        direction: None,
        verdict: None,
        rows: Vec::new(),
        history: Vec::new(),
        changes: Vec::new(),
    }
}

/// A recent record on `section`, set `days` ago, with its time as its number.
fn record(section: &str, days: i64) -> FfiInsightCandidate {
    let mut card = candidate(section_pr::CATEGORY, section_pr::RECORD);
    card.priority = 1;
    card.args = vec![super::number("best_time", 300.0)];
    card.source_date = (NOW - days * DAY) as f64;
    card.section_id = Some(section.to_string());
    card.sport_type = Some("Ride".to_string());
    card.rows = vec![row(section)];
    card
}

fn stale(section: &str) -> FfiInsightCandidate {
    let mut card = candidate(stale_pr::CATEGORY, stale_pr::SINGLE);
    card.priority = 2;
    card.args = vec![super::number("best_time", 300.0)];
    card.rows = vec![row(section)];
    card
}

fn heart_rate(section: &str) -> FfiInsightCandidate {
    let mut card = candidate(efficiency::CATEGORY, efficiency::MOVED);
    card.priority = 2;
    card.args = vec![super::number("hr_change", -4.0)];
    card.section_id = Some(section.to_string());
    card.sport_type = Some("Ride".to_string());
    card.rows = vec![row(section)];
    card
}

fn changed(name: &str) -> FfiInsightCandidate {
    let mut card = candidate(section_changed::CATEGORY, section_changed::RECUT);
    card.args = vec![super::text("name", name)];
    card.source_date = (NOW - 2 * DAY) as f64;
    card.section_id = Some("changed".to_string());
    card
}

fn row(section: &str) -> FfiInsightRow {
    FfiInsightRow {
        id: section.to_string(),
        sport_type: "Ride".to_string(),
    }
}

fn block(id: &str, shown: bool, families: &[bool]) -> FfiLayoutBlock {
    FfiLayoutBlock {
        id: id.to_string(),
        shown,
        anchor: false,
        sport_families: families
            .iter()
            .map(|on| FfiSportFamilyChoice {
                family: FfiSportFamily::Ride,
                on: *on,
            })
            .collect(),
    }
}

fn ranked_section(id: &str, relevance: f64) -> FfiRankedSection {
    FfiRankedSection {
        section_id: id.to_string(),
        section_name: id.to_string(),
        relevance_score: relevance,
        recency_score: 0.5,
        improvement_score: 0.5,
        improvement_change: None,
        improvement_basis: None,
        improvement_since: None,
        anomaly_score: 0.0,
        engagement_score: 0.5,
        traversal_count: 6,
        best_time_secs: 300.0,
        median_recent_secs: 310.0,
        days_since_last: 3,
        trend: 0,
        recent_efforts: Vec::new(),
        best_activity_id: None,
    }
}

fn run(candidates: Vec<FfiInsightCandidate>) -> rank::Ranked {
    run_with(candidates, &[], &[])
}

fn run_with(
    candidates: Vec<FfiInsightCandidate>,
    blocks: &[FfiLayoutBlock],
    sections: &[&FfiRankedSectionsBySport],
) -> rank::Ranked {
    rank::rank(
        candidates,
        &Context {
            blocks,
            sections,
            active_window_days: 28,
            now: NOW,
        },
    )
}

fn shown(ranked: &rank::Ranked) -> Vec<String> {
    ranked
        .cards
        .iter()
        .map(|card| card.rows.first().map_or(card.key.clone(), |r| r.id.clone()))
        .collect()
}

fn dropped(ranked: &rank::Ranked) -> Vec<(String, &str)> {
    ranked
        .dropped
        .iter()
        .map(|d| {
            let card = &d.candidate;
            (
                card.rows.first().map_or(card.key.clone(), |r| r.id.clone()),
                d.reason.as_str(),
            )
        })
        .collect()
}

fn score_of(card: FfiInsightCandidate) -> crate::FfiInsightScore {
    let ranked = run(vec![card]);
    assert_eq!(ranked.cards.len(), 1, "the one card is shown");
    ranked.scores[0].clone()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn four_records_and_a_cap_of_three_show_three_and_drop_the_fourth_on_the_cap() {
    let ranked = run(vec![
        record("a", 1),
        record("b", 2),
        record("c", 3),
        record("d", 4),
    ]);

    assert_eq!(shown(&ranked), ["a", "b", "c"]);
    assert_eq!(ranked.scores.len(), 3, "one score per shown card");
    assert_eq!(dropped(&ranked), [("d".to_string(), rank::CATEGORY_CAP)]);
    assert!(
        ranked.dropped[0].score.is_some(),
        "a capped card was scored"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_bundle_ranks_the_same_whatever_language_its_names_are_in() {
    let latin = score_of(changed("Col du Galibier"));
    let other = score_of(changed("ガリビエ峠"));

    assert_eq!(latin, other);
    // The place and the day it changed are two of the three.
    assert_eq!(latin.specificity, 5.0);
}

#[test]
fn specificity_counts_a_number_a_place_and_a_moment_other_than_now() {
    // A record names its section, times it and is dated by the day it was set.
    assert_eq!(score_of(record("a", 2)).specificity, 10.0);
    // A stale record names its section and times it, and is dated now.
    assert_eq!(score_of(stale("a")).specificity, 5.0);
    // A changed section's name is put in as it stands, so a figure in it
    // counts in every language.
    assert_eq!(score_of(changed("Climb 7")).specificity, 10.0);
    // A figure alone is worth nothing.
    let mut volume = candidate("period_comparison", super::period_comparison::WEEK);
    volume.args = vec![super::number("ratio", 0.2)];
    assert_eq!(score_of(volume).specificity, 0.0);
}

#[test]
fn a_signal_below_the_floor_scores_what_an_absence_scores() {
    let mut noise = heart_rate("a");
    noise.signal_delta = Some(0.2);
    let mut usable = heart_rate("a");
    usable.signal_delta = Some(1.0);
    let mut outlier = heart_rate("a");
    outlier.signal_delta = Some(3.5);

    assert_eq!(score_of(noise).signal, 0.0);
    assert_eq!(score_of(heart_rate("a")).signal, 0.0);
    assert_eq!(score_of(usable).signal, 10.0);
    assert_eq!(score_of(outlier).signal, 3.0);
}

#[test]
fn a_confidence_nobody_computed_is_worth_nothing() {
    let mut founded = record("a", 1);
    founded.confidence = Some(0.5);

    assert_eq!(score_of(record("a", 1)).confidence, 0.0);
    assert_eq!(score_of(founded).confidence, 15.0);
}

#[test]
fn every_term_adds_into_the_total() {
    let mut card = record("a", 1);
    card.confidence = Some(1.0);
    let score = score_of(card);

    // Priority 1 is five steps of 25, the category is worth 15, a self
    // comparison 5 and all three specifics 10.
    assert_eq!(score.base, 125.0);
    assert_eq!(score.category, 15.0);
    assert_eq!(score.temporal_self, 5.0);
    assert_eq!(score.total, 125.0 + 30.0 + 15.0 + 10.0 + 5.0);
}

#[test]
fn a_changed_section_compares_nothing_with_the_athletes_past() {
    assert_eq!(score_of(changed("Col")).temporal_self, 0.0);
}

#[test]
fn the_engines_relevance_of_the_section_orders_two_records() {
    let sections = FfiRankedSectionsBySport {
        sport_type: "Ride".to_string(),
        sections: vec![ranked_section("plain", 0.1), ranked_section("loved", 0.9)],
    };
    let ranked = run_with(
        vec![record("plain", 1), record("loved", 1)],
        &[],
        &[&sections],
    );

    assert_eq!(shown(&ranked), ["loved", "plain"]);
    assert!((ranked.scores[0].ranking - 18.0).abs() < 1e-9);
    assert!((ranked.scores[1].ranking - 2.0).abs() < 1e-9);
}

#[test]
fn a_relevance_read_for_another_sport_is_not_joined() {
    let sections = FfiRankedSectionsBySport {
        sport_type: "Run".to_string(),
        sections: vec![ranked_section("a", 0.9)],
    };
    let ranked = run_with(vec![record("a", 1)], &[], &[&sections]);

    assert_eq!(ranked.scores[0].ranking, 0.0);
}

#[test]
fn a_dated_card_is_kept_at_the_window_and_dropped_a_day_after() {
    let mut at_edge = candidate("section_trend", super::section_trend::KEY);
    at_edge.source_date = (NOW - 28 * DAY) as f64;
    let mut over = at_edge.clone();
    over.source_date = (NOW - 29 * DAY) as f64;

    assert_eq!(run(vec![at_edge]).cards.len(), 1);
    let ranked = run(vec![over]);
    assert!(ranked.cards.is_empty());
    assert_eq!(ranked.dropped[0].reason, rank::TOO_OLD);
    assert!(
        ranked.dropped[0].score.is_none(),
        "a gated card is not scored"
    );
}

#[test]
fn a_record_has_a_window_of_its_own() {
    let ranked = run(vec![record("fresh", 14), record("old", 15)]);

    assert_eq!(shown(&ranked), ["fresh"]);
    assert_eq!(dropped(&ranked), [("old".to_string(), rank::TOO_OLD)]);
}

#[test]
fn a_card_dated_now_is_never_too_old() {
    // A stale record is dated by the read, however old the record is.
    let mut card = stale("a");
    card.source_date = NOW as f64;
    assert_eq!(run(vec![card]).cards.len(), 1);
}

#[test]
fn a_hidden_category_takes_no_slot() {
    let blocks = [
        block(section_pr::CATEGORY, false, &[]),
        block(efficiency::CATEGORY, true, &[false, false]),
        block(stale_pr::CATEGORY, true, &[false, true]),
    ];
    let ranked = run_with(
        vec![record("a", 1), heart_rate("b"), stale("c")],
        &blocks,
        &[],
    );

    assert_eq!(shown(&ranked), ["c"]);
    assert_eq!(
        dropped(&ranked),
        [
            ("a".to_string(), rank::HIDDEN_CATEGORY),
            ("b".to_string(), rank::HIDDEN_CATEGORY),
        ]
    );
}

#[test]
fn an_improvement_waiting_past_the_cap_takes_a_declines_slot() {
    let mut decline = heart_rate("decline");
    decline.verdict = Some("declined".to_string());
    decline.confidence = Some(1.0);
    let mut neutral = heart_rate("neutral");
    neutral.confidence = Some(0.9);
    let mut improvement = heart_rate("improvement");
    improvement.verdict = Some("improved".to_string());

    let ranked = run(vec![decline.clone(), neutral.clone(), improvement.clone()]);
    assert_eq!(shown(&ranked), ["neutral", "improvement"]);
    assert_eq!(
        dropped(&ranked),
        [("decline".to_string(), rank::CATEGORY_CAP)]
    );

    let ranked = run(vec![decline.clone(), neutral]);
    assert_eq!(shown(&ranked), ["decline", "neutral"]);

    let mut lower_decline = heart_rate("lower-decline");
    lower_decline.verdict = Some("declined".to_string());
    lower_decline.confidence = Some(0.8);
    let ranked = run(vec![decline, lower_decline, improvement]);
    assert_eq!(shown(&ranked), ["decline", "improvement"]);
}

#[test]
fn the_list_holds_eight_cards_at_most() {
    let mut cards = Vec::new();
    for category in [
        "hrv_trend",
        "period_comparison",
        "fitness_milestone",
        "section_trend",
        "route",
        "strength_balance",
        "strength_progression",
        "section_changed",
        "efficiency_trend",
    ] {
        let mut card = candidate(category, category);
        card.rows = vec![row(category)];
        cards.push(card);
    }
    let ranked = run(cards);

    assert_eq!(ranked.cards.len(), 8);
    assert_eq!(dropped(&ranked).len(), 1);
    assert_eq!(ranked.dropped[0].reason, rank::SURFACE_CAP);
}

#[test]
fn a_story_on_a_section_a_record_covers_is_merged_into_the_record() {
    let ranked = run(vec![record("a", 1), stale("a"), heart_rate("b")]);

    assert_eq!(shown(&ranked), ["a", "b"]);
    assert_eq!(
        dropped(&ranked),
        [("a".to_string(), rank::COVERED_BY_RECORD)]
    );
}

#[test]
fn a_second_story_on_one_section_is_merged_into_the_first() {
    let mut strong = stale("a");
    strong.confidence = Some(1.0);
    let ranked = run(vec![strong, heart_rate("a")]);

    assert_eq!(shown(&ranked), ["a"]);
    assert_eq!(ranked.cards[0].category, stale_pr::CATEGORY);
    assert_eq!(
        dropped(&ranked),
        [("a".to_string(), rank::COVERED_BY_STORY)]
    );
}

#[test]
fn the_list_tells_two_section_stories_at_most() {
    let ranked = run(vec![stale("a"), heart_rate("b"), heart_rate("c")]);

    assert_eq!(ranked.cards.len(), 2);
    assert_eq!(ranked.dropped.len(), 1);
    assert_eq!(ranked.dropped[0].reason, rank::STORY_CAP);
}

#[test]
fn a_tie_of_scores_keeps_the_order_the_candidates_came_in() {
    let ranked = run(vec![record("b", 1), record("a", 1)]);
    assert_eq!(shown(&ranked), ["b", "a"]);
}

#[test]
fn a_story_its_own_record_covers_is_merged_even_when_the_story_ranks_first() {
    let mut story = stale("a");
    story.priority = 1;
    story.confidence = Some(1.0);
    let ranked = run(vec![story, record("a", 1)]);

    assert_eq!(ranked.cards.len(), 1);
    assert_eq!(ranked.cards[0].category, section_pr::CATEGORY);
    assert_eq!(
        dropped(&ranked),
        [("a".to_string(), rank::COVERED_BY_RECORD)]
    );
}

#[test]
fn a_story_in_another_sport_of_a_recorded_section_is_its_own() {
    let mut run_story = stale("a");
    run_story.rows[0].sport_type = "Run".to_string();
    let ranked = run(vec![record("a", 1), run_story]);
    assert_eq!(ranked.cards.len(), 2);

    let mut run_trend = heart_rate("a");
    run_trend.rows[0].sport_type = "Run".to_string();
    let ranked = run(vec![stale("a"), run_trend]);
    assert_eq!(ranked.cards.len(), 2, "a Ride story hides no Run story");
}

#[test]
fn a_well_founded_decline_stays_ahead_of_lower_cards_from_other_categories() {
    let mut decline = candidate(
        super::fitness_milestone::CATEGORY,
        super::fitness_milestone::EFTP_DOWN,
    );
    decline.priority = 2;
    decline.confidence = Some(1.0);
    decline.verdict = Some("declined".to_string());
    decline.args = vec![super::number("change", -10.0)];
    let mut cards: Vec<FfiInsightCandidate> = [
        "section_changed",
        "section_changed",
        "route",
        "route",
        "strength_balance",
        "strength_balance",
        "hrv_trend",
        "stale_pr",
    ]
    .iter()
    .enumerate()
    .map(|(index, category)| {
        let mut card = candidate(category, category);
        card.priority = 5;
        card.rows = vec![row(&format!("other-{index}"))];
        card
    })
    .collect();
    cards.push(decline);
    let ranked = run(cards);

    assert_eq!(ranked.cards.len(), 8);
    assert_eq!(ranked.cards[0].key, super::fitness_milestone::EFTP_DOWN);
}

#[test]
fn a_claim_standing_on_more_outranks_one_standing_on_less() {
    let mut counted = candidate("period_comparison", super::period_comparison::WEEK);
    counted.confidence = Some(0.1);
    let silent = candidate("period_comparison", super::period_comparison::WEEK);
    assert!(score_of(counted).total > score_of(silent).total);

    let mut many = record("a", 1);
    many.confidence = Some(0.8);
    let mut few = record("a", 1);
    few.confidence = Some(0.2);
    assert!(score_of(many).total > score_of(few).total);
}
