use super::parse_cutover_diff;

const SETTINGS: &str = r#"{"proximityThreshold":25.0,"minSectionLength":500.0,
    "maxSectionLength":20000.0,"minActivities":3,"divergenceThreshold":0.35}"#;

fn diff_with(extra: &str) -> String {
    format!(
        r#"{{"token":"detector-v2","counts":{{"current":4,"proposed":5,"unchanged":3,
         "changed":1,"new":1,"gone":0}}{extra}}}"#
    )
}

#[test]
fn reads_the_counts_and_the_reset() {
    let diff = parse_cutover_diff(&diff_with(&format!(
        r#","settings_reset":{{"previous":{SETTINGS},"current":{SETTINGS}}}"#
    )))
    .expect("a diff");

    assert_eq!(diff.token, "detector-v2");
    let counts = diff.counts.expect("counts");
    assert_eq!(counts.proposed, 5);
    assert_eq!(counts.gone, 0);
    let reset = diff.settings_reset.expect("a reset");
    assert_eq!(reset.previous.min_activities, 3);
    assert_eq!(reset.current.proximity_threshold, 25.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_null_reset_is_a_diff_with_no_reset() {
    let diff = parse_cutover_diff(&diff_with(r#","settings_reset":null"#)).expect("a diff");
    assert!(diff.settings_reset.is_none());
}

#[test]
fn a_half_readable_reset_is_dropped_alone() {
    let diff = parse_cutover_diff(&diff_with(
        r#","settings_reset":{"previous":{"minActivities":3}}"#,
    ))
    .expect("the diff survives its reset");
    assert_eq!(diff.counts.expect("counts").current, 4);
    assert!(diff.settings_reset.is_none());
}

#[test]
fn an_older_payload_carrying_rows_is_read_past() {
    let diff =
        parse_cutover_diff(&diff_with(r#","sections":[{"id":"a"},{"id":"b"}]"#)).expect("a diff");
    assert_eq!(diff.counts.expect("counts").unchanged, 3);
}

/// Scenario: the diff is stored at a promotion over owed elevation, before
/// any counts exist.
/// Expected behaviour: the token and the reset are read, and the counts
/// read as none rather than as a diff that cannot be read.
#[test]
fn a_diff_stored_without_counts_is_read_as_staged() {
    let diff = parse_cutover_diff(r#"{"token":"detector-v2","counts":null,"settings_reset":null}"#)
        .expect("a staged diff");

    assert_eq!(diff.token, "detector-v2");
    assert!(diff.counts.is_none());
}

#[test]
fn nothing_readable_is_no_diff() {
    assert!(parse_cutover_diff("not json").is_none());
    assert!(parse_cutover_diff(r#"{"counts":{"current":1}}"#).is_none());
    assert!(parse_cutover_diff(r#"{"token":"t"}"#).is_none());
}
