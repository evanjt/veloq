use crate::persistence::PersistentEngine;

/// Scenario: a sync stores several detail bodies in one call, one of them
/// recording the step it caused in the accepted eFTP.
/// Expected behaviour: the marker is left for it, as when the body is stored
/// alone, so the push that reads it straight after finds the step.
#[test]
fn a_bulk_stored_detail_body_leaves_the_marker_a_single_one_does() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let step = r#"{"type":"Ride","name":"Hill repeats","start_date_local":"2023-11-14T12:00:00",
        "icu_rolling_ftp":262,"icu_rolling_ftp_delta":6}"#;
    let flat = r#"{"type":"Ride","name":"Easy spin","start_date_local":"2023-11-15T12:00:00"}"#;

    engine
        .store_activity_detail_bodies(&[
            ("step".to_string(), 1_699_963_200, step.to_string()),
            ("flat".to_string(), 1_700_049_600, flat.to_string()),
        ])
        .unwrap();

    let markers = engine.eftp_changes();
    assert_eq!(markers.len(), 1);
    assert_eq!(markers[0].activity_id, "step");
    assert_eq!(markers[0].delta, 6.0);
}

/// Scenario: a ride's eFTP marker is set, set again to the same whole watts,
/// then to a different value.
/// Expected behaviour: only the different whole watt value writes a history
/// row, holding both values.
#[test]
fn a_replaced_marker_notes_the_old_watts_only_when_they_differ() {
    let engine = PersistentEngine::in_memory().unwrap();
    let rows = |engine: &PersistentEngine| {
        crate::persistence::activity::pooled::changes_of(&engine.db, "ride").unwrap()
    };

    engine
        .set_eftp_change("ride", 1, 262.0, 6.0, "Ride")
        .unwrap();
    engine
        .set_eftp_change("ride", 1, 262.2, 6.0, "Ride")
        .unwrap();
    assert!(rows(&engine).is_empty());

    engine
        .set_eftp_change("ride", 1, 255.0, -1.0, "Ride")
        .unwrap();
    let rows = rows(&engine);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].change.field.as_deref(), Some("eftp"));
    assert_eq!(rows[0].change.before_value.as_deref(), Some("262"));
    assert_eq!(rows[0].change.after_value.as_deref(), Some("255"));
}
