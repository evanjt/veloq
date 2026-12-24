//! What the insights tab says, decided once.
//!
//! Each category's rules live here, and each candidate leaves with a message
//! key and its arguments rather than a sentence. The app, the widget and the
//! linked browser put a candidate into words and rank it; none of them decides
//! again whether it qualifies.
//!
//! A category is moved here one at a time and keeps its thresholds. One not
//! yet moved sends no candidate, and the app still makes its card from the
//! rest of the bundle.

pub mod route;
pub mod section_changed;
pub mod section_trend;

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
    section_trend::KEY,
    route::RECORD,
    route::FASTER,
    route::SLOWER,
    route::GROUP,
    section_changed::RECUT,
    section_changed::SPLIT,
    section_changed::RESTORED,
    section_changed::REVERTED,
];

/// What the insights read has already worked out, which the categories decide
/// from.
pub struct Inputs<'a> {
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
    /// The read's own clock.
    /// Unit: epoch_second.
    pub now: i64,
}

/// Every candidate the moved categories find in one read, in the order the
/// app's own generators made their cards: the ranking breaks a tie of scores
/// in this order.
pub fn candidates(inputs: &Inputs<'_>) -> Vec<crate::FfiInsightCandidate> {
    let mut found = Vec::new();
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
