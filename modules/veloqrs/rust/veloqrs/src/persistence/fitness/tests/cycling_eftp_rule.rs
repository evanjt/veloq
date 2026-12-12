use super::cycling_eftp;

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_first_cycling_entry_with_an_estimate_is_read() {
    let raw = r#"{"sportInfo":[{"type":"MountainBikeRide"},{"type":"Ride","eftp":240}]}"#;
    assert_eq!(cycling_eftp(raw), Some(240));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_cycling_entry_without_a_positive_estimate_is_passed_over() {
    let zero = r#"{"sportInfo":[{"type":"Ride","eftp":0},{"type":"Ride","eftp":240}]}"#;
    let negative = r#"{"sportInfo":[{"type":"Ride","eftp":-5},{"type":"Ride","eftp":240}]}"#;
    assert_eq!(cycling_eftp(zero), Some(240));
    assert_eq!(cycling_eftp(negative), Some(240));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_day_with_no_positive_cycling_estimate_has_none() {
    let no_estimate = r#"{"sportInfo":[{"type":"MountainBikeRide"},{"type":"Ride"}]}"#;
    let zero = r#"{"sportInfo":[{"type":"Ride","eftp":0}]}"#;
    let run_only = r#"{"sportInfo":[{"type":"Run","eftp":300}]}"#;
    let no_sport_info = r#"{"id":"2026-09-05"}"#;
    assert_eq!(cycling_eftp(no_estimate), None);
    assert_eq!(cycling_eftp(zero), None);
    assert_eq!(cycling_eftp(run_only), None);
    assert_eq!(cycling_eftp(no_sport_info), None);
    assert_eq!(cycling_eftp("not json"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_run_entry_ahead_of_the_cycling_one_is_not_read_as_cycling() {
    let raw = r#"{"sportInfo":[{"type":"Run","eftp":300},{"type":"Ride","eftp":240}]}"#;
    assert_eq!(cycling_eftp(raw), Some(240));
}
