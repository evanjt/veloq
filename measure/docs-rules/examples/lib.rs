// Worked examples of the route and section rules, printed through tracematch's own API.

#[test]
fn docs_rules() {
    let c = tracematch::MatchConfig::default();
    for amd in [15.0, 40.0, 53.0, 54.0, 100.0] {
        println!("RULE|route-match|average distance {amd} m|{:.1} % (counts from {} %)", tracematch::matching::amd_to_percentage(amd, c.perfect_threshold, c.zero_threshold), c.min_match_percentage);
    }
    for (m, n) in [(150.0, 50), (250.0, 50), (500.0, 50), (900.0, 50), (900.0, 200), (900.0, 201)] {
        println!("RULE|section-visits|{m} m section, {n} activities near|{} visits", tracematch::sections::required_visits_for_length(m, n));
    }
    println!("RULE|section-defaults|SectionConfig::default()|{:?}", tracematch::SectionConfig::default());
    println!("RULE|route-defaults|MatchConfig::default()|{c:?}");
}
