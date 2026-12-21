//! The insights bundle pairs every section summary with each sport that
//! travels it, so a section shared by a run and a ride holds a record in each.
//!
//! Scenario: an athlete with fourteen sports and 152 sections opens Insights.
//! Expected behaviour: the pairing is one pass over the summary list, not one
//! database read per sport. Asking per sport re-runs the whole summary query
//! fourteen times and discards thirteen of the results, which was measured at
//! a third of the bundle.
//!
//! Run: `cargo test --test app -p veloqrs -- insights_summary_fanout::`

use veloqrs::SectionSummary;
use veloqrs::persistence::sections::summaries_by_sport;

fn summary(id: &str, sports: &[&str], outings: u32, visits: u32) -> SectionSummary {
    SectionSummary {
        id: id.to_string(),
        sport_types: sports.iter().map(|t| t.to_string()).collect(),
        activity_count: outings,
        visit_count: visits,
        ..SectionSummary::default()
    }
}

fn sports(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| n.to_string()).collect()
}

fn pairs(got: &[(String, SectionSummary)]) -> Vec<(&str, &str)> {
    got.iter()
        .map(|(sport, s)| (sport.as_str(), s.id.as_str()))
        .collect()
}

#[test]
fn a_section_is_paired_with_every_sport_that_travels_it() {
    let summaries = vec![summary("shared", &["Run", "Ride"], 5, 9)];

    let got = summaries_by_sport(&summaries, &sports(&["Run", "Ride", "Swim"]), 3);

    assert_eq!(pairs(&got), vec![("Run", "shared"), ("Ride", "shared")]);
}

#[test]
fn a_section_below_the_outing_floor_earns_no_pair() {
    let summaries = vec![
        summary("returned", &["Run"], 3, 3),
        summary("once", &["Run"], 2, 2),
    ];

    let got = summaries_by_sport(&summaries, &sports(&["Run"]), 3);

    assert_eq!(pairs(&got), vec![("Run", "returned")]);
}
