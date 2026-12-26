//! Which insights the list shows, and in what order: the one owner of the
//! gates, the score, the caps and the merge of cards that tell one story.
//!
//! Each candidate is gated (a category the athlete hid, an event older than
//! its category's window), scored term by term, capped per category and in
//! total, and then merged where a record or an earlier story already covers
//! its section. The phone, the widget and the linked browser word the list
//! this returns and decide nothing again.
//!
//! The score reads the candidate and never its words, so a card ranks the
//! same in every language. Where a term used to be read off the English
//! sentence, it is read from what that sentence was made of: the numbers the
//! message carries, the place it names and the day it is dated by.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use super::{
    efficiency, fitness_milestone, hrv, period_comparison, route, section_changed, section_pr,
    section_trend, stale_pr, strength,
};
use crate::{
    FfiDroppedInsight, FfiInsightCandidate, FfiInsightScore, FfiLayoutBlock,
    FfiRankedSectionsBySport,
};

/// The athlete hid the category, or every sport family it holds.
pub const HIDDEN_CATEGORY: &str = "hidden_category";
/// The event the card reports is older than its category's window.
pub const TOO_OLD: &str = "too_old";
/// The category already holds as many cards as it may.
pub const CATEGORY_CAP: &str = "category_cap";
/// The list already holds as many cards as it may.
pub const SURFACE_CAP: &str = "surface_cap";
/// The list already tells as many section stories as it may.
pub const STORY_CAP: &str = "story_cap";
/// A recent record already covers every section the card is about.
pub const COVERED_BY_RECORD: &str = "covered_by_record";
/// A record or a stronger story already covers every section the card is about.
pub const COVERED_BY_STORY: &str = "covered_by_story";

/// Points between two adjacent priorities. Priority is the prior, and the step
/// lets the computed terms carry a card across one priority on a typical
/// spread, which reaches about 40 points and about 90 at the ceilings.
/// Unit: point.
const PRIORITY_STEP: f64 = 25.0;
/// What a confidence of 1 is worth.
/// Unit: point.
const CONFIDENCE_WEIGHT: f64 = 30.0;
/// What a section the engine rates at its ceiling is worth: under the priority
/// step, so alone it reorders within a priority and never across one.
/// Unit: point.
const RANKING_WEIGHT: f64 = 20.0;
/// A number, a place and a moment other than now, all three.
/// Unit: point.
const SPECIFIC_ALL_THREE: f64 = 10.0;
/// Two of the three. One alone is worth nothing.
/// Unit: point.
const SPECIFIC_TWO: f64 = 5.0;
/// A card that compares the athlete with their own past.
/// Unit: point.
const TEMPORAL_SELF: f64 = 5.0;
/// The flow corridor on |delta| in standard deviations: inside it a change is
/// worth the most, above it a little (surprising, possibly an outlier), and
/// below it nothing, never a penalty.
/// Unit: standard_deviation.
const SIGNAL_FLOOR: f64 = 0.5;
/// Unit: standard_deviation.
const SIGNAL_CEILING: f64 = 2.0;
/// Unit: point.
const SIGNAL_INSIDE: f64 = 10.0;
/// Unit: point.
const SIGNAL_ABOVE: f64 = 3.0;

/// The most cards the list shows.
/// Unit: count.
const MAX_TOTAL: usize = 8;
/// The most cards one category shows, unless it has its own.
/// Unit: count.
const MAX_PER_CATEGORY: usize = 2;
/// Records are the niche the list exists for, so they get more headroom.
/// Unit: count.
const MAX_RECORDS: usize = 3;
/// The most section stories, stale records and heart rate trends, the list
/// tells in total.
/// Unit: count.
const MAX_STORIES: usize = 2;
const DAY_SECS: f64 = 86_400.0;

/// What the category itself is worth.
fn category_base(category: &str) -> f64 {
    match category {
        section_pr::CATEGORY => 15.0,
        efficiency::CATEGORY => 12.0,
        stale_pr::CATEGORY | fitness_milestone::CATEGORY => 10.0,
        hrv::CATEGORY => 8.0,
        section_trend::CATEGORY | route::CATEGORY => 7.0,
        strength::BALANCE_CATEGORY | section_changed::CATEGORY => 6.0,
        period_comparison::CATEGORY => 5.0,
        strength::PROGRESSION_CATEGORY => 4.0,
        _ => 0.0,
    }
}

fn max_per_category(category: &str) -> usize {
    if category == section_pr::CATEGORY {
        MAX_RECORDS
    } else {
        MAX_PER_CATEGORY
    }
}

/// Whether a card is dated by the event it reports rather than by the read.
/// Only such a card can be too old, and only its date is a moment other than
/// now.
fn dated_by_event(card: &FfiInsightCandidate) -> bool {
    matches!(
        card.category.as_str(),
        section_pr::CATEGORY
            | section_trend::CATEGORY
            | fitness_milestone::CATEGORY
            | route::CATEGORY
            | section_changed::CATEGORY
    )
}

/// The oldest an event may be for its card to show.
/// Unit: day.
fn window_days(category: &str, active_window_days: u32) -> f64 {
    match category {
        section_pr::CATEGORY => f64::from(section_pr::RECENT_WINDOW_DAYS),
        _ => f64::from(active_window_days),
    }
}

/// Whether the card's message names one place: a section or a route, by the
/// name the athlete gave it or the engine found.
fn names_a_place(card: &FfiInsightCandidate) -> bool {
    match card.key.as_str() {
        section_pr::RECORD
        | section_pr::FASTER
        | stale_pr::SINGLE
        | route::RECORD
        | route::FASTER
        | route::SLOWER
        | efficiency::MOVED => true,
        section_changed::RECUT
        | section_changed::SPLIT
        | section_changed::RESTORED
        | section_changed::REVERTED => card
            .args
            .iter()
            .any(|arg| arg.name == "name" && arg.text.as_deref().is_some_and(|t| !t.is_empty())),
        _ => false,
    }
}

/// Whether the card states a figure. A number argument is printed as digits,
/// and a text argument is put in as it stands, so a digit in it shows in
/// every language.
fn states_a_number(card: &FfiInsightCandidate) -> bool {
    card.args.iter().any(|arg| {
        arg.number.is_some_and(f64::is_finite)
            || arg
                .text
                .as_deref()
                .is_some_and(|t| t.chars().any(|c| c.is_ascii_digit()))
    })
}

/// R5, proximal specificity (Bandura and Schunk 1981).
fn specificity(card: &FfiInsightCandidate) -> f64 {
    let count = [
        states_a_number(card),
        names_a_place(card),
        dated_by_event(card),
    ]
    .into_iter()
    .filter(|held| *held)
    .count();
    match count {
        3 => SPECIFIC_ALL_THREE,
        2 => SPECIFIC_TWO,
        _ => 0.0,
    }
}

/// R6, signal against noise (Csikszentmihalyi's flow corridor).
fn signal(card: &FfiInsightCandidate) -> f64 {
    let Some(delta) = card.signal_delta.filter(|d| d.is_finite()) else {
        return 0.0;
    };
    let size = delta.abs();
    if (SIGNAL_FLOOR..=SIGNAL_CEILING).contains(&size) {
        SIGNAL_INSIDE
    } else if size > SIGNAL_CEILING {
        SIGNAL_ABOVE
    } else {
        0.0
    }
}

/// R4, the population the claim stands on. An absence claims no weight.
fn confidence(card: &FfiInsightCandidate) -> f64 {
    card.confidence
        .filter(|c| c.is_finite())
        .map_or(0.0, |c| c.clamp(0.0, 1.0) * CONFIDENCE_WEIGHT)
}

/// R7, the temporal-self framing (Kappen 2018). Every card compares the
/// athlete with their own past except a changed section, which reports what
/// the detector did.
fn temporal_self(card: &FfiInsightCandidate) -> f64 {
    if card.category == section_changed::CATEGORY {
        0.0
    } else {
        TEMPORAL_SELF
    }
}

/// The one section and sport the card's ranking is read for. A changed
/// section names no sport, and a group names many, so neither has one.
fn ranked_pair(card: &FfiInsightCandidate) -> Option<(&str, &str)> {
    match card.key.as_str() {
        stale_pr::SINGLE => card
            .rows
            .first()
            .map(|row| (row.id.as_str(), row.sport_type.as_str())),
        section_pr::RECORD | section_pr::FASTER | efficiency::MOVED => {
            Some((card.section_id.as_deref()?, card.sport_type.as_deref()?))
        }
        _ => None,
    }
}

/// R9, what the engine says the section behind the card is worth: the one
/// blend the sections list sorts on, read and never weighed again here.
fn ranking(card: &FfiInsightCandidate, relevance: &HashMap<(&str, &str), f64>) -> f64 {
    ranked_pair(card)
        .and_then(|pair| relevance.get(&pair))
        .filter(|r| r.is_finite())
        .map_or(0.0, |r| r.clamp(0.0, 1.0) * RANKING_WEIGHT)
}

fn score(card: &FfiInsightCandidate, relevance: &HashMap<(&str, &str), f64>) -> FfiInsightScore {
    let base = (6.0 - f64::from(card.priority)) * PRIORITY_STEP;
    let confidence = confidence(card);
    let category = category_base(&card.category);
    let specificity = specificity(card);
    let temporal_self = temporal_self(card);
    let signal = signal(card);
    let ranking = ranking(card, relevance);
    FfiInsightScore {
        total: base + confidence + category + specificity + temporal_self + signal + ranking,
        base,
        confidence,
        category,
        specificity,
        temporal_self,
        signal,
        ranking,
    }
}

/// Whether the athlete hid the category: its own switch is off, or it holds
/// sport families and every one is off.
fn hidden(block: &FfiLayoutBlock) -> bool {
    !block.shown || (!block.sport_families.is_empty() && block.sport_families.iter().all(|f| !f.on))
}

/// What the ranking reads besides the candidates.
pub struct Context<'a> {
    /// The Insights categories in the athlete's layout.
    pub blocks: &'a [FfiLayoutBlock],
    /// The engine's ranked sections, per sport. The first row of a section and
    /// sport is the one read.
    pub sections: &'a [&'a FfiRankedSectionsBySport],
    /// Unit: day.
    pub active_window_days: u32,
    /// The read's clock, in the same frame as the candidates' dates.
    /// Unit: epoch_second.
    pub now: i64,
}

/// The list as it shows, each shown card's score, and every card left out.
pub struct Ranked {
    pub cards: Vec<FfiInsightCandidate>,
    pub scores: Vec<FfiInsightScore>,
    pub dropped: Vec<FfiDroppedInsight>,
}

struct Scored {
    card: FfiInsightCandidate,
    score: FfiInsightScore,
}

fn drop_scored(scored: Scored, reason: &str) -> FfiDroppedInsight {
    FfiDroppedInsight {
        candidate: scored.card,
        reason: reason.to_string(),
        score: Some(scored.score),
    }
}

fn is_verdict(card: &FfiInsightCandidate, verdict: &str) -> bool {
    card.verdict.as_deref() == Some(verdict)
}

/// Gate, score, cap and merge the candidates. They come in the order the
/// categories found them, which is the order a tie of scores keeps.
pub fn rank(candidates: Vec<FfiInsightCandidate>, context: &Context<'_>) -> Ranked {
    let mut dropped = Vec::new();

    // G0 and G1: a hidden category, and an event older than its window.
    let hidden: HashSet<&str> = context
        .blocks
        .iter()
        .filter(|block| hidden(block))
        .map(|block| block.id.as_str())
        .collect();
    let mut passed = Vec::with_capacity(candidates.len());
    for card in candidates {
        let reason = if hidden.contains(card.category.as_str()) {
            Some(HIDDEN_CATEGORY)
        } else if dated_by_event(&card)
            && (context.now as f64 - card.source_date) / DAY_SECS
                > window_days(&card.category, context.active_window_days)
        {
            Some(TOO_OLD)
        } else {
            None
        };
        match reason {
            Some(reason) => dropped.push(FfiDroppedInsight {
                candidate: card,
                reason: reason.to_string(),
                score: None,
            }),
            None => passed.push(card),
        }
    }

    // R4 to R9.
    let mut relevance: HashMap<(&str, &str), f64> = HashMap::new();
    for batch in context.sections {
        for section in &batch.sections {
            relevance
                .entry((section.section_id.as_str(), batch.sport_type.as_str()))
                .or_insert(section.relevance_score);
        }
    }
    let mut scored: Vec<Scored> = passed
        .into_iter()
        .map(|card| {
            let score = score(&card, &relevance);
            Scored { card, score }
        })
        .collect();
    // Highest score first, then the higher priority. The sort is stable.
    scored.sort_by(|a, b| {
        b.score
            .total
            .partial_cmp(&a.score.total)
            .unwrap_or(Ordering::Equal)
            .then_with(|| a.card.priority.cmp(&b.card.priority))
    });

    // D9: each category keeps its best, and an improvement waiting past the
    // cap takes the slot of the lowest decline the category kept, so a
    // decline never holds a slot an improvement would have filled.
    let mut by_category: Vec<(&str, Vec<usize>)> = Vec::new();
    for (index, s) in scored.iter().enumerate() {
        let category = s.card.category.as_str();
        match by_category.iter_mut().find(|(c, _)| *c == category) {
            Some((_, group)) => group.push(index),
            None => by_category.push((category, vec![index])),
        }
    }
    let mut eligible = vec![false; scored.len()];
    for (category, group) in &by_category {
        let limit = max_per_category(category).min(group.len());
        let mut selected = group[..limit].to_vec();
        for &waiting in &group[limit..] {
            if !is_verdict(&scored[waiting].card, "improved") {
                continue;
            }
            let Some(decline) = selected
                .iter()
                .rposition(|&i| is_verdict(&scored[i].card, "declined"))
            else {
                break;
            };
            selected[decline] = waiting;
        }
        for index in selected {
            eligible[index] = true;
        }
    }

    // D10: the list's own cap, over the score order.
    let mut kept: Vec<Scored> = Vec::new();
    for (index, s) in scored.into_iter().enumerate() {
        if kept.len() >= MAX_TOTAL {
            dropped.push(drop_scored(s, SURFACE_CAP));
        } else if !eligible[index] {
            dropped.push(drop_scored(s, CATEGORY_CAP));
        } else {
            kept.push(s);
        }
    }

    // The merge. A stale record or a heart rate trend is a story about a
    // section: one a record already covers says less than the record, and
    // two about one section say it twice, so the stronger one, first in
    // score order, stays. Every record is collected before anything is
    // merged, so a record covers a story wherever it ranks.
    let pair = |row: &crate::FfiInsightRow| (row.id.clone(), row.sport_type.clone());
    let record_pairs: HashSet<(String, String)> = kept
        .iter()
        .filter(|s| s.card.category == section_pr::CATEGORY)
        .flat_map(|s| s.card.rows.iter().map(pair))
        .collect();
    let mut story_pairs: HashSet<(String, String)> = HashSet::new();
    let mut stories = 0;
    let mut cards = Vec::with_capacity(kept.len());
    let mut scores = Vec::with_capacity(kept.len());
    for s in kept {
        let is_story = matches!(
            s.card.category.as_str(),
            stale_pr::CATEGORY | efficiency::CATEGORY
        );
        if is_story {
            if stories >= MAX_STORIES {
                dropped.push(drop_scored(s, STORY_CAP));
                continue;
            }
            let pairs: Vec<(String, String)> = s.card.rows.iter().map(pair).collect();
            if !pairs.is_empty() {
                if pairs.iter().all(|p| record_pairs.contains(p)) {
                    dropped.push(drop_scored(s, COVERED_BY_RECORD));
                    continue;
                }
                if pairs
                    .iter()
                    .all(|p| record_pairs.contains(p) || story_pairs.contains(p))
                {
                    dropped.push(drop_scored(s, COVERED_BY_STORY));
                    continue;
                }
            }
            stories += 1;
            story_pairs.extend(pairs);
        }
        cards.push(s.card);
        scores.push(s.score);
    }

    Ranked {
        cards,
        scores,
        dropped,
    }
}
