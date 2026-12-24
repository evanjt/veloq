//! Scenario: a day is held by several sources, each with some of its values.
//!
//! Expected behaviour: per group, the first source in the order that holds any
//! value of the group gives the whole group, so a form never mixes sources.
//! The order is an input.

use super::{DaySources, Order, Source, SourceDay, resolve_day};

fn day(rows: Vec<SourceDay>) -> DaySources {
    DaySources {
        date: "2031-03-04".to_string(),
        rows,
    }
}

fn row(source: Source) -> SourceDay {
    SourceDay {
        source,
        ..SourceDay::default()
    }
}

#[test]
fn load_is_never_mixed_across_sources() {
    let mut intervals = row(Source::INTERVALS);
    intervals.ctl = Some(60.0);
    let mut computed = row(Source::Veloq);
    computed.ctl = Some(55.0);
    computed.atl = Some(50.0);
    let resolved = resolve_day(&day(vec![computed, intervals]), &Order::default()).unwrap();
    assert_eq!(resolved.ctl, Some(60.0));
    assert_eq!(resolved.atl, None);
    assert_eq!(resolved.load_from, Some(Source::INTERVALS));
}

/// Scenario: an intervals.icu account was replaced, and a day its first
/// account served is held beside a Garmin row and a Veloq-computed one.
///
/// Expected behaviour: the departed row is shown only for a group no other
/// row gives, whatever the order says, and a group it gives names no source,
/// since intervals.icu is now another account's.
#[test]
fn a_departed_row_ranks_below_every_other_row_and_names_no_source() {
    let mut departed = row(Source::INTERVALS);
    departed.departed = true;
    departed.hrv = Some(40.0);
    departed.ctl = Some(60.0);
    let mut garmin = row(Source::GARMIN);
    garmin.hrv = Some(55.0);

    let resolved = resolve_day(&day(vec![departed.clone(), garmin]), &Order::default()).unwrap();

    assert_eq!(resolved.hrv, Some(55.0));
    assert_eq!(resolved.hrv_from, Some(Source::GARMIN));
    assert_eq!(resolved.ctl, Some(60.0), "no other row holds a load");
    assert_eq!(resolved.load_from, None);

    let alone = resolve_day(&day(vec![departed]), &Order::default()).unwrap();
    assert_eq!((alone.hrv, alone.hrv_from), (Some(40.0), None));
}
