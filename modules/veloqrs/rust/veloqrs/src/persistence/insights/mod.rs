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
pub const MESSAGE_KEYS: &[&str] = &[section_trend::KEY];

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
    /// The read's own clock.
    /// Unit: epoch_second.
    pub now: i64,
}

/// Every candidate the moved categories find in one read.
pub fn candidates(inputs: &Inputs<'_>) -> Vec<crate::FfiInsightCandidate> {
    let mut found = Vec::new();
    found.extend(section_trend::candidate(
        inputs.trend_sections,
        inputs.trend_faster_count,
        inputs.trend_slower_count,
        inputs.now,
    ));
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

/// How much population a claim stands on, against the count at which the
/// category's claim is as well founded as it gets. Nothing observed is no
/// ground at all.
pub(crate) fn confidence_from(observations: f64, saturation: f64) -> f64 {
    if !observations.is_finite() || observations <= 0.0 {
        return 0.0;
    }
    (observations / saturation).min(1.0)
}
