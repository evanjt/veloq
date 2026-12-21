use super::{ACTIVITY_FIELDS, ActivityRecord};

#[test]
fn test_activity_fields_request_and_parse_peak_metrics() {
    let fields: Vec<&str> = ACTIVITY_FIELDS.split(',').collect();
    assert!(fields.contains(&"max_heartrate"));
    assert!(fields.contains(&"icu_pm_p_max"));
    for absent in [
        "icu_average_hr",
        "icu_max_hr",
        "average_watts",
        "max_watts",
        "locality",
        "country",
    ] {
        assert!(!fields.contains(&absent));
    }

    let record: ActivityRecord = serde_json::from_str(
        r#"{"id":"42","max_heartrate":184,"icu_average_watts":210,"icu_pm_p_max":1012}"#,
    )
    .unwrap();
    assert_eq!(record.max_heartrate, Some(184.0));
    assert_eq!(record.icu_average_watts, Some(210.0));
    assert_eq!(record.icu_pm_p_max, Some(1012.0));
}
