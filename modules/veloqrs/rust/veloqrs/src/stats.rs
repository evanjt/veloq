//! The statistics every trend, claim and signal reads, each decided once.

/// The baseline, window and population behind a claim, and the floor below
/// which the claim is not drawn.
pub(crate) mod claim;

/// Pearson's r with the sample size and the interval that travel with it.
pub(crate) mod correlation;

/// How far a series' newest reading sits from its own baseline, in deviations.
pub mod signal;

/// The one three-way better/worse/same verdict every trend reads.
pub(crate) mod trend;

/// The trend curves drawn over a section or route chart.
pub(crate) mod trend_curve;

/// The absolute thresholds and polarities every surface draws a trend arrow
/// from, and the source `src/shared/format/trendTable.generated.ts` is written
/// from.
pub(crate) mod trend_table;
