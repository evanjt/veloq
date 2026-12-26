//! Strength: the month's snapshot, the most lopsided pair of muscles, and
//! each muscle whose weekly sets moved.
//!
//! The strength read has already judged each pair's balance and each muscle's
//! trend, so this decides which of them are worth a card: a month with enough
//! sets behind it, the worst pair that needs watching, and the muscles trained
//! enough to move.

use std::cmp::Ordering;

use crate::{
    FfiInsightCandidate, FfiInsightRow, FfiStrengthBalancePair, FfiStrengthInsightSeries,
    FfiStrengthProgression,
};

/// The snapshot and the progressions share a category, so the tab's cap
/// counts them together.
pub const PROGRESSION_CATEGORY: &str = "strength_progression";
pub const BALANCE_CATEGORY: &str = "strength_balance";

/// The month's sessions and sets. Arguments `sessions` and `sets`, counts.
pub const SNAPSHOT: &str = "strength.snapshot";
/// A pair leaning one way enough to watch. Argument `ratio`, heavier over
/// lighter. Its row is the pair.
pub const BALANCE_WATCH: &str = "strength_balance.watch";
/// A pair leaning one way past the watch, with the argument of
/// [`BALANCE_WATCH`].
pub const BALANCE_IMBALANCED: &str = "strength_balance.imbalanced";
/// A pair with only one side trained. No ratio, which is not a number.
pub const BALANCE_ONE_SIDED: &str = "strength_balance.one_sided";
/// A muscle's weekly sets rose. Argument `change`, the percent, absent for a
/// rise from nothing. Its row is the muscle.
pub const PROGRESSION_UP: &str = "strength_progression.up";
/// A muscle's weekly sets fell, with the argument of [`PROGRESSION_UP`].
pub const PROGRESSION_DOWN: &str = "strength_progression.down";

const SNAPSHOT_PRIORITY: u8 = 4;
const PROGRESSION_PRIORITY: u8 = 3;
/// A pair to watch is a lesser claim than one out of balance.
const WATCH_PRIORITY: u8 = 3;
const IMBALANCE_PRIORITY: u8 = 2;

/// Sets a month, or a muscle in it, needs before a card says anything about
/// it.
/// Unit: count.
pub const MIN_SETS: f64 = 4.0;

/// Weighted sets of a pair at which a balance claim is as well founded as it
/// gets.
const BALANCE_SATURATION: f64 = 8.0;
/// Trained weeks, or sessions, at which a progression or the snapshot is as
/// well founded as it gets.
const PROGRESSION_SATURATION: f64 = 6.0;

/// How far a status is from balanced, the worst first.
fn severity(status: &str) -> u8 {
    match status {
        "one-sided" => 4,
        "imbalanced" => 3,
        "watch" => 2,
        "balanced" => 1,
        _ => 0,
    }
}

/// Every strength card the series gives: the snapshot, the pair, then each
/// muscle in the series' order.
pub fn candidates(series: Option<&FfiStrengthInsightSeries>, now: i64) -> Vec<FfiInsightCandidate> {
    let Some(series) = series else {
        return Vec::new();
    };
    let monthly = &series.monthly;
    if monthly.activity_count == 0 || series.weekly.is_empty() {
        return Vec::new();
    }
    let mut found = Vec::new();
    if f64::from(monthly.total_sets) >= MIN_SETS {
        found.push(base(
            PROGRESSION_CATEGORY,
            SNAPSHOT,
            vec![
                super::number("sessions", f64::from(monthly.activity_count)),
                super::number("sets", f64::from(monthly.total_sets)),
            ],
            SNAPSHOT_PRIORITY,
            super::confidence_from(f64::from(monthly.activity_count), PROGRESSION_SATURATION),
            Vec::new(),
            now,
        ));
    }
    found.extend(balance(&monthly.balance, now));
    for progression in &series.progressions {
        let sets = monthly
            .muscle_volumes
            .iter()
            .rev()
            .find(|muscle| muscle.slug == progression.muscle_slug)
            .map_or(0.0, |muscle| muscle.weighted_sets);
        found.extend(progressed(progression, sets, now));
    }
    found
}

/// The worst pair, by status and then by ratio, when it leans far enough to
/// say.
fn balance(pairs: &[FfiStrengthBalancePair], now: i64) -> Option<FfiInsightCandidate> {
    let mut ordered: Vec<&FfiStrengthBalancePair> = pairs.iter().collect();
    ordered.sort_by(|a, b| {
        severity(&b.status).cmp(&severity(&a.status)).then_with(|| {
            b.ratio
                .unwrap_or(0.0)
                .partial_cmp(&a.ratio.unwrap_or(0.0))
                .unwrap_or(Ordering::Equal)
        })
    });
    let pair = ordered
        .into_iter()
        .find(|pair| matches!(pair.status.as_str(), "watch" | "imbalanced" | "one-sided"))?;
    let (key, priority) = match pair.status.as_str() {
        "watch" => (BALANCE_WATCH, WATCH_PRIORITY),
        "imbalanced" => (BALANCE_IMBALANCED, IMBALANCE_PRIORITY),
        _ => (BALANCE_ONE_SIDED, IMBALANCE_PRIORITY),
    };
    let args = pair
        .ratio
        .filter(|ratio| ratio.is_finite())
        .map(|ratio| vec![super::number("ratio", ratio)])
        .unwrap_or_default();
    // The sets on both sides are the whole population: a ratio from two sets
    // says far less about a habit than the same ratio from twenty.
    Some(base(
        BALANCE_CATEGORY,
        key,
        args,
        priority,
        super::confidence_from(
            pair.left_weighted_sets + pair.right_weighted_sets,
            BALANCE_SATURATION,
        ),
        vec![pair.id.clone()],
        now,
    ))
}

/// A muscle's card, when it was trained enough this month, trained at all in
/// the weeks compared, and its trend moved.
fn progressed(
    progression: &FfiStrengthProgression,
    monthly_sets: f64,
    now: i64,
) -> Option<FfiInsightCandidate> {
    if monthly_sets < MIN_SETS {
        return None;
    }
    let key = match progression.trend.as_str() {
        "up" => PROGRESSION_UP,
        "down" => PROGRESSION_DOWN,
        _ => return None,
    };
    // The weeks with any volume in them, not every week in the window: a
    // fortnight of training is not six weeks of evidence.
    let trained = progression
        .weekly_weighted_sets
        .iter()
        .filter(|sets| **sets > 0.0)
        .count();
    if trained == 0 {
        return None;
    }
    let args = progression
        .change_pct
        .filter(|change| change.is_finite())
        .map(|change| vec![super::number("change", change)])
        .unwrap_or_default();
    let mut card = base(
        PROGRESSION_CATEGORY,
        key,
        args,
        PROGRESSION_PRIORITY,
        super::confidence_from(trained as f64, PROGRESSION_SATURATION),
        vec![progression.muscle_slug.clone()],
        now,
    );
    card.signal_delta = progression.signal_delta.filter(|delta| delta.is_finite());
    // Weekly sets move with no judgement: the arrow points, the verdict says
    // only that it moved.
    card.direction = Some(progression.trend.clone());
    card.verdict = Some("moved".to_string());
    Some(card)
}

fn base(
    category: &str,
    key: &str,
    args: Vec<crate::FfiInsightArg>,
    priority: u8,
    confidence: f64,
    rows: Vec<String>,
    now: i64,
) -> FfiInsightCandidate {
    FfiInsightCandidate {
        category: category.to_string(),
        key: key.to_string(),
        args,
        source_date: now as f64,
        section_id: None,
        route_id: None,
        sport_type: None,
        priority,
        confidence: Some(confidence),
        repetition_count: None,
        signal_delta: None,
        direction: None,
        verdict: None,
        rows: rows
            .into_iter()
            .map(|id| FfiInsightRow {
                id,
                sport_type: String::new(),
            })
            .collect(),
        history: Vec::new(),
        changes: Vec::new(),
    }
}
