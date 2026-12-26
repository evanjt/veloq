//! What the insights tab says, decided once.
//!
//! Each category's rules live here, and each candidate leaves with a message
//! key and its arguments rather than a sentence. The app, the widget and the
//! linked browser put a candidate into words and rank it; none of them decides
//! again whether it qualifies.
//!
//! Each category keeps the thresholds it had when the app decided it.

pub mod efficiency;
pub mod fitness_milestone;
pub mod hrv;
pub mod period_comparison;
pub mod rank;
pub mod route;
pub mod section_changed;
pub mod section_pr;
pub mod section_trend;
pub mod stale_pr;
pub mod strength;

#[cfg(test)]
mod rank_tests;
#[cfg(test)]
mod tests;

/// Every message key a candidate can carry. The app holds words for each one
/// in every language it ships, and a test on each side holds the two lists to
/// each other.
#[cfg_attr(
    not(test),
    expect(dead_code, reason = "the list the app's words are checked against")
)]
pub const MESSAGE_KEYS: &[&str] = &[
    section_pr::RECORD,
    section_pr::FASTER,
    hrv::RISING,
    hrv::STEADY,
    hrv::FALLING,
    hrv::LAST_TWO_DAYS,
    period_comparison::WEEK,
    period_comparison::AVERAGE,
    fitness_milestone::EFTP_UP,
    fitness_milestone::EFTP_DOWN,
    fitness_milestone::RUN_UP,
    fitness_milestone::RUN_DOWN,
    fitness_milestone::SWIM_UP,
    fitness_milestone::SWIM_DOWN,
    stale_pr::SINGLE,
    stale_pr::GROUP,
    section_trend::KEY,
    route::RECORD,
    route::FASTER,
    route::SLOWER,
    route::GROUP,
    section_changed::RECUT,
    section_changed::SPLIT,
    section_changed::RESTORED,
    section_changed::REVERTED,
    efficiency::MOVED,
    strength::SNAPSHOT,
    strength::BALANCE_WATCH,
    strength::BALANCE_IMBALANCED,
    strength::BALANCE_ONE_SIDED,
    strength::PROGRESSION_UP,
    strength::PROGRESSION_DOWN,
];

/// What the insights read has already worked out, which the categories decide
/// from.
pub struct Inputs<'a> {
    /// The recent section records, newest first.
    pub recent_prs: &'a [crate::FfiRecentPr],
    /// The HRV verdict over the read's window, when it took one.
    pub hrv_trend: Option<&'a crate::FfiHrvTrend>,
    /// The weeks the volume card compares.
    pub weeks: period_comparison::Weeks<'a>,
    /// The eFTP step the milestone reads.
    pub ftp: &'a crate::FfiFtpTrend,
    /// The running critical speed step.
    pub run_pace: &'a crate::FfiPaceTrend,
    /// The swimming CSS step.
    pub swim_pace: &'a crate::FfiPaceTrend,
    /// The sections whose record a fitness gain makes worth another go.
    pub stale_prs: &'a [crate::FfiStalePrOpportunity],
    /// Every eligible section trend per sport, the records and stale records
    /// already taken out.
    pub trend_sections: &'a [crate::FfiRankedSectionsBySport],
    /// Unit: count.
    pub trend_faster_count: u32,
    /// Unit: count.
    pub trend_slower_count: u32,
    /// Every route bucket holding a recent record or an eligible trend, after
    /// the athlete's sport filter.
    pub route_insights: &'a [crate::FfiRouteInsight],
    /// The read's counts over those rows.
    pub route_counts: route::Counts,
    /// The ledger's visible changes on live sections inside the asked window.
    pub section_changes: &'a [crate::FfiSectionChange],
    /// The heart rate trends at a matched pace, strongest evidence first.
    pub efficiency_trends: &'a [crate::FfiEfficiencyTrend],
    /// The month and weeks of strength work, when there is any.
    pub strength: Option<&'a crate::FfiStrengthInsightSeries>,
    /// The read's own clock.
    /// Unit: epoch_second.
    pub now: i64,
}

/// Every candidate one read finds, in the order the app made their cards
/// when it decided them: the ranking breaks a tie of scores in this order.
pub fn candidates(inputs: &Inputs<'_>) -> Vec<crate::FfiInsightCandidate> {
    let now = inputs.now;
    let mut found = section_pr::candidates(inputs.recent_prs, now);
    found.extend(hrv::candidate(inputs.hrv_trend, now));
    found.extend(period_comparison::candidate(&inputs.weeks, now));
    found.extend(fitness_milestone::candidates(
        inputs.ftp,
        inputs.run_pace,
        inputs.swim_pace,
        now,
    ));
    found.extend(stale_pr::candidate(inputs.stale_prs, now));
    found.extend(section_trend::candidate(
        inputs.trend_sections,
        inputs.trend_faster_count,
        inputs.trend_slower_count,
        inputs.now,
    ));
    found.extend(route::candidate(
        inputs.route_insights,
        &inputs.route_counts,
        inputs.now,
    ));
    found.extend(section_changed::candidates(inputs.section_changes));
    found.extend(efficiency::candidates(inputs.efficiency_trends, now));
    found.extend(strength::candidates(inputs.strength, now));
    found
}

/// A numeric argument by name.
pub(crate) fn number(name: &str, value: f64) -> crate::FfiInsightArg {
    crate::FfiInsightArg {
        name: name.to_string(),
        number: Some(value),
        text: None,
    }
}

/// A text argument by name, put into the words as it stands.
pub(crate) fn text(name: &str, value: &str) -> crate::FfiInsightArg {
    crate::FfiInsightArg {
        name: name.to_string(),
        number: None,
        text: Some(value.to_string()),
    }
}

/// How much population a claim stands on, against the count at which the
/// category's claim is as well founded as it gets. Nothing observed is no
/// ground at all.
pub(crate) fn confidence_from(observations: f64, saturation: f64) -> f64 {
    if !observations.is_finite() || observations <= 0.0 {
        return 0.0;
    }
    (observations / saturation).min(1.0)
}
