//! Scenario: a day is held by several sources, each with some of its values.
//!
//! Expected behaviour: per group, the first source in the order that holds any
//! value of the group gives the whole group, so a form never mixes sources
//! and an HRV keeps its own method. The order is an input.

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
