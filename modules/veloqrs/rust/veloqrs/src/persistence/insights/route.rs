//! Route records and trends: one card, about one route or about all of them.
//!
//! The read has already decided which route buckets hold a recent record or an
//! eligible trend and counted each kind, so this decides only which card they
//! make: one row is a card about that route, two or more one card over all of
//! them stating the read's counts.

use std::cmp::Ordering;

use crate::{FfiInsightCandidate, FfiInsightRow, FfiRouteInsight};

pub const CATEGORY: &str = "route";

/// One route set a recent record. Argument `best_time`, in seconds.
pub const RECORD: &str = "route.record";
/// One route's recent times are faster. Arguments `best_time` and, where the
/// read measured it, `change`: the recent median less the earlier one, in
/// seconds, negative faster, and `since`, the oldest compared attempt's date
/// in epoch seconds.
pub const FASTER: &str = "route.faster";
/// One route's recent times are slower, with the arguments of [`FASTER`].
pub const SLOWER: &str = "route.slower";
/// Several routes: arguments `records`, `faster` and `slower`, all counts.
pub const GROUP: &str = "route.group";

/// A card holding a recent record outranks a trend.
const RECORD_PRIORITY: u8 = 2;
const TREND_PRIORITY: u8 = 3;

/// Counted attempts of a route at which the claim is as well founded as it
/// gets.
const CONFIDENCE_SATURATION: f64 = 10.0;

const DAY_SECS: i64 = 86_400;

/// The read's counts over the rows it sends.
pub struct Counts {
    /// Unit: count.
    pub records: u32,
    /// Unit: count.
    pub faster: u32,
    /// Unit: count.
    pub slower: u32,
}

/// The card, or none when no route qualifies.
pub fn candidate(
    rows: &[FfiRouteInsight],
    counts: &Counts,
    now: i64,
) -> Option<FfiInsightCandidate> {
    let first = rows.first()?;
    let has_record = rows.iter().any(|row| row.is_recent_record);
    // The thinnest row, so one thin route does not carry a group through a
    // gate it would fail alone; and the freshest, so the card is only as stale
    // as its least stale route.
    let thinnest = rows.iter().map(|row| row.attempt_count).min().unwrap_or(0);
    let newest_age = rows
        .iter()
        .map(|row| row.days_since_last)
        .min()
        .unwrap_or(0);

    let (key, args, route_id, sport_type, direction, verdict) = if rows.len() == 1 {
        let (key, args, direction, verdict) = single(first);
        (
            key,
            args,
            Some(first.route_id.clone()),
            Some(first.sport_type.clone()),
            direction,
            verdict,
        )
    } else {
        // A record counts as better, and a tie between better and slower
        // routes is no improvement.
        let better = counts.records + counts.faster;
        let (direction, verdict) = match better.cmp(&counts.slower) {
            Ordering::Greater => ("up", "improved"),
            Ordering::Less => ("down", "declined"),
            Ordering::Equal => ("flat", "flat"),
        };
        (
            GROUP,
            vec![
                super::number("records", f64::from(counts.records)),
                super::number("faster", f64::from(counts.faster)),
                super::number("slower", f64::from(counts.slower)),
            ],
            None,
            None,
            Some(direction),
            Some(verdict),
        )
    };

    Some(FfiInsightCandidate {
        category: CATEGORY.to_string(),
        key: key.to_string(),
        args,
        source_date: (now - i64::from(newest_age) * DAY_SECS) as f64,
        section_id: None,
        route_id,
        sport_type,
        priority: if has_record {
            RECORD_PRIORITY
        } else {
            TREND_PRIORITY
        },
        confidence: Some(super::confidence_from(
            f64::from(thinnest),
            CONFIDENCE_SATURATION,
        )),
        repetition_count: Some(thinnest),
        signal_delta: None,
        direction: direction.map(str::to_string),
        verdict: verdict.map(str::to_string),
        rows: rows
            .iter()
            .map(|row| FfiInsightRow {
                id: row.route_id.clone(),
                sport_type: row.sport_type.clone(),
            })
            .collect(),
        history: Vec::new(),
        changes: Vec::new(),
    })
}

type Single = (
    &'static str,
    Vec<crate::FfiInsightArg>,
    Option<&'static str>,
    Option<&'static str>,
);

/// One route's message, its arguments and the move it reports. A record keeps
/// its record sentence and reports no move; a trend states the read's change
/// between the two median windows where it measured one.
fn single(row: &FfiRouteInsight) -> Single {
    let mut args = vec![super::number("best_time", row.best_time)];
    if row.is_recent_record {
        return (RECORD, args, None, None);
    }
    let key = if row.trend > 0 { FASTER } else { SLOWER };
    let mut moved = (None, None);
    if let Some(change) = row.trend_seconds.filter(|change| change.is_finite()) {
        args.push(super::number("change", change));
        moved = if change < 0.0 {
            (Some("down"), Some("improved"))
        } else {
            (Some("up"), Some("declined"))
        };
    }
    if let Some(since) = row.trend_since.filter(|since| since.is_finite()) {
        args.push(super::number("since", since));
    }
    (key, args, moved.0, moved.1)
}
