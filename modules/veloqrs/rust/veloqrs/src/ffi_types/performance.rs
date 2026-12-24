//! Performance correlations.

/// One wellness variable's relationship to attempt speed in one direction.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionCorrelation {
    /// `same` or `reverse`.
    pub direction: String,
    /// Stable snake_case token: `ctl`, `hrv`, `resting_hr`, `sleep_secs`...
    pub variable: String,
    pub result: FfiCorrelation,
    /// Variables of this direction that carried an estimate: the family the
    /// mover label was Holm-adjusted across. The same on every row of a
    /// direction, and 0 when none of them had enough pairs.
    /// Unit: count.
    pub family_size: u32,
    /// How strong the link reads: `none`, `very_weak`, `weak`, `moderate`,
    /// `strong` or `very_strong`. `none` for a row with no clear link or no
    /// coefficient, and for a mover whose interval reaches zero.
    pub strength: String,
    /// Which way the input goes when speed rises: `higher` or `lower`, `None`
    /// when the row names no clear link.
    pub faster_when: Option<String>,
    /// The largest pair count over this direction's rows, for the line shown
    /// when none carries a coefficient. The same on every row of a direction.
    /// Unit: count.
    pub largest_n: u32,
    /// What the row says about its link: `mover`, `too_few_to_tell`,
    /// `no_clear_link`, or `none` for a row with no coefficient. A row that
    /// does not show a link is `too_few_to_tell` when its attempts are under
    /// what a link of moderate size needs, and `no_clear_link` otherwise.
    pub reading: String,
    /// For `too_few_to_tell`: how many more attempts a moderate link would
    /// need to clear Holm's first step at this direction's family size.
    /// Unit: count.
    pub attempts_needed: Option<u32>,
    /// A mover that did not hold after adjusting for the family: its interval
    /// excludes zero but Holm's step-down did not keep it.
    pub demoted: bool,
    /// On the `hrv` row, the sources that gave the HRV of this direction's
    /// attempts, so the card names them rather than the library's source.
    /// Empty on every other row, and where no attempt read an HRV.
    pub hrv_sources: Vec<crate::persistence::library_sources::FfiSourceKind>,
}

/// A correlation, or the reason there is none. An enum so a coefficient cannot
/// be read off a state that has none.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiCorrelation {
    /// Fewer complete pairs than the floor.
    TooFew { n: u32 },
    /// One series never varies.
    Undefined { n: u32 },
    /// No relationship that holds across the direction's family: the 95 per
    /// cent interval spans zero, or excludes it but not by enough to survive
    /// Holm's correction.
    Inconclusive { r: f64, n: u32, low: f64, high: f64 },
    /// Holds under Holm's correction across the family, so the 95 per cent
    /// interval excludes zero too.
    Mover { r: f64, n: u32, low: f64, high: f64 },
}
