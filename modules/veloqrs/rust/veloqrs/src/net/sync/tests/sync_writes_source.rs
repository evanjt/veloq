//! Scenario: each write driven over a source that records what it was asked,
//! through the same credential step the live writes take.
//!
//! Expected behaviour: the write reaches the source with what the caller gave
//! it, unchanged, and the id the source answers comes back; a credential that
//! belongs to another athlete sends nothing.

use super::*;
use crate::net::recording_source::{RecordingSource, asked};

fn indoor_entry() -> ManualEntry {
    ManualEntry {
        sport: "VirtualRide".into(),
        name: "Lunch spin".into(),
        start_local: "2026-03-04T12:00:00".into(),
        elapsed_s: 3600,
        moving_s: Some(3500),
        distance_m: Some(30_000.0),
        elevation_gain_m: None,
        avg_heartrate_bpm: Some(141.0),
        description: Some("legs heavy".into()),
        trainer: true,
        commute: false,
        external_ref: "rec-7".into(),
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_manual_entry_reaches_the_source_create_with_its_body_unchanged() {
    let source = RecordingSource::new();
    let activity = indoor_entry();
    let body = format!("{activity:?}");

    let outcome = crate::runtime::block_on(write_with(
        source.clone(),
        Some("i1".into()),
        move |s| async move { manual_activity_job(&s, &activity).await },
    ));

    assert_eq!(outcome.kind, FfiCallKind::Ok, "{}", outcome.message);
    assert_eq!(outcome.id.as_deref(), Some("a9"));
    assert_eq!(
        source.calls(),
        vec![asked("create_activity", &[&body], Lane::Interactive)]
    );
}

#[test]
fn a_credential_for_another_athlete_sends_nothing() {
    let source = RecordingSource::new();
    let activity = indoor_entry();

    let outcome = crate::runtime::block_on(write_with(
        source.clone(),
        Some("i2".into()),
        move |s| async move { manual_activity_job(&s, &activity).await },
    ));

    assert_eq!(outcome.kind, FfiCallKind::OtherAthlete);
    assert_eq!(source.calls(), Vec::new());
}

#[test]
fn an_upload_reaches_the_source_with_its_file_and_details() {
    let source = RecordingSource::new();

    let outcome = crate::runtime::block_on(write_with(source.clone(), None, move |s| async move {
        upload_file_job(
            &s,
            UploadFile {
                path: "/rides/r.fit",
                filename: "r.fit",
                external_ref: "rec-7",
                name: Some("Hill reps"),
                description: None,
                paired_event_id: Some(12),
                device_name: None,
            },
        )
        .await
    }));

    assert_eq!(outcome.kind, FfiCallKind::Ok, "{}", outcome.message);
    assert_eq!(outcome.id.as_deref(), Some("a9"));
    assert_eq!(
        source.calls(),
        vec![asked(
            "upload_activity",
            &["/rides/r.fit", "r.fit", "rec-7", "Hill reps", "", "12"],
            Lane::Interactive
        )]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_landed_lookup_hands_the_listed_window_to_the_matcher() {
    let mut source = RecordingSource::new();
    source.listed = vec![
        ListedUpload {
            upstream_ref: "a1".into(),
            external_ref: Some("other".into()),
            ..ListedUpload::default()
        },
        ListedUpload {
            upstream_ref: "a2".into(),
            external_ref: Some("rec-7".into()),
            ..ListedUpload::default()
        },
    ];

    let outcome = crate::runtime::block_on(write_with(source.clone(), None, move |s| async move {
        landed_activity_job(&s, "2026-03-03", "2026-03-05", |listed| {
            listed
                .iter()
                .find(|a| a.external_ref.as_deref() == Some("rec-7"))
                .map(|a| a.upstream_ref.clone())
        })
        .await
    }));

    assert_eq!(outcome.kind, FfiCallKind::Ok, "{}", outcome.message);
    assert_eq!(outcome.id.as_deref(), Some("a2"));
    assert_eq!(
        source.calls(),
        vec![asked(
            "activities_between",
            &["2026-03-03", "2026-03-05"],
            Lane::Interactive
        )]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_effort_names_the_activity_and_answers_its_id() {
    let source = RecordingSource::new();

    let outcome = crate::runtime::block_on(write_with(source.clone(), None, move |s| async move {
        activity_rpe_job(&s, "a5".into(), 7).await
    }));

    assert_eq!(outcome.kind, FfiCallKind::Ok, "{}", outcome.message);
    assert_eq!(outcome.id.as_deref(), Some("a5"));
    assert_eq!(
        source.calls(),
        vec![asked(
            "update_activity_rpe",
            &["a5", "7"],
            Lane::Interactive
        )]
    );
}

#[test]
fn a_file_replacement_reaches_the_source_with_the_intervals_flag() {
    let source = RecordingSource::new();

    let outcome = crate::runtime::block_on(write_with(source.clone(), None, move |s| async move {
        replace_file_job(&s, "i88", "/swap/g.fit", "g.fit", true).await
    }));

    assert_eq!(outcome.kind, FfiCallKind::Ok, "{}", outcome.message);
    assert_eq!(outcome.id.as_deref(), Some("i88"));
    assert_eq!(
        source.calls(),
        vec![asked(
            "replace_activity_file",
            &["i88", "/swap/g.fit", "g.fit", "true"],
            Lane::Interactive
        )]
    );
}
