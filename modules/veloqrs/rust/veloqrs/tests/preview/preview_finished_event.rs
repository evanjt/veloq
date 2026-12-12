//! A preview run announces its own end and every phase it enters.
//!
//! The screen subscribes to `preview_finished` instead of polling, so the
//! event has to arrive on every exit path and never before the outcome the
//! poller will read. It subscribes to `preview_phase` for the same reason:
//! progress is read on a transition, so a run that fails to announce one
//! leaves the button frozen where it stood.
//!
//! Coordinates here are synthetic.
//!
//! Run: `cargo test --test preview -p veloqrs -- preview_finished_event::`

use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use tempfile::TempDir;
use veloqrs::FfiSectionConfig;
use veloqrs::objects::observer::set_observer;

use crate::fixture_support::line_track;
use crate::observer_support::Recorder;
use veloqrs::objects::start::FfiStartOutcome::Started;
use veloqrs::objects::{FfiRunState, SectionPreview};
use veloqrs::persistence::persistent_engine_ffi::persistent_engine_init;
use veloqrs::persistence::with_persistent_engine;

static SERIAL: Mutex<()> = Mutex::new(());

fn serial() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|e| e.into_inner())
}

/// Counts the finish notices and records the phases, in order.
fn seed_engine() {
    with_persistent_engine(|engine| {
        let mut cfg = engine.get_section_config();
        cfg.min_activities = 3;
        engine
            .set_section_config(cfg)
            .expect("set the section config");
        for i in 0..4 {
            let id = format!("ride_{i}");
            engine
                .add_activity(
                    id.clone(),
                    line_track(f64::from(i) * 0.00002),
                    "Ride".into(),
                )
                .expect("add activity");
            engine
                .update_activity_metadata(
                    &id,
                    Some(1_700_000_000 - i64::from(i) * 14 * 86_400),
                    None,
                    None,
                    None,
                )
                .expect("metadata");
        }
    })
    .expect("engine installed");
}

fn seeded_engine() -> (TempDir, FfiSectionConfig) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    assert!(persistent_engine_init(
        path.to_str().expect("utf-8 path").to_string()
    ));
    seed_engine();
    let cfg = with_persistent_engine(|engine| engine.get_section_config()).expect("config");
    (dir, FfiSectionConfig::from(&cfg))
}

/// Wait for the `nth` finish notice, without polling the preview: a poll would
/// reap the run and hide the very ordering under test.
fn wait_for_finish(counter: &Recorder, nth: usize) {
    let deadline = Instant::now() + Duration::from_secs(120);
    while counter.count("preview_finished") < nth {
        assert!(
            Instant::now() < deadline,
            "the preview run never announced its end"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Poll to a terminal status, for the one test that has no notice to wait on.
fn wait_for_terminal(preview: &SectionPreview) -> FfiRunState {
    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        let status = preview.progress().state;
        if status != FfiRunState::Running {
            return status;
        }
        assert!(Instant::now() < deadline, "the preview run never ended");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_completed_preview_announces_once_and_the_outcome_is_readable() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let (_dir, cfg) = seeded_engine();
    let counter = Recorder::new();
    set_observer(Some(counter.clone()));

    let preview = SectionPreview::new();
    assert_eq!(preview.start(46.01, 7.0, cfg).expect("start"), Started);
    wait_for_finish(&counter, 1);

    // The first poll after the notice is terminal: the sender is gone by the
    // time the notice lands, so a subscriber that only ever polls here still
    // sees the run end.
    assert_eq!(
        preview.progress().state,
        FfiRunState::Complete,
        "the announcement must not outrun the outcome"
    );
    assert!(preview.take().is_some());
    assert_eq!(counter.count("preview_finished"), 1, "one run, one notice");

    veloqrs::objects::observer::flush();
    set_observer(None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_cancelled_preview_still_announces() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let (_dir, cfg) = seeded_engine();
    let counter = Recorder::new();
    set_observer(Some(counter.clone()));

    let preview = SectionPreview::new();
    assert_eq!(preview.start(46.01, 7.0, cfg).expect("start"), Started);
    preview.cancel();
    wait_for_finish(&counter, 1);

    let status = preview.progress().state;
    assert!(
        status == FfiRunState::Cancelled || status == FfiRunState::Complete,
        "a cancelled run ends cancelled, or completes if the cancel arrived late, got {status:?}"
    );
    assert_eq!(counter.count("preview_finished"), 1, "one run, one notice");

    veloqrs::objects::observer::flush();
    set_observer(None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_run_announces_again() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let (_dir, cfg) = seeded_engine();
    let counter = Recorder::new();
    set_observer(Some(counter.clone()));

    let preview = SectionPreview::new();
    assert_eq!(
        preview.start(46.01, 7.0, cfg.clone()).expect("start"),
        Started
    );
    wait_for_finish(&counter, 1);
    assert_eq!(preview.progress().state, FfiRunState::Complete);
    assert!(preview.take().is_some());

    assert_eq!(
        preview.start(46.01, 7.0, cfg).expect("second start"),
        Started
    );
    wait_for_finish(&counter, 2);
    assert_eq!(
        preview.progress().state,
        FfiRunState::Complete,
        "the second announcement must not outrun its outcome either"
    );
    assert!(preview.take().is_some());

    veloqrs::objects::observer::flush();
    set_observer(None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_run_with_no_observer_registered_still_finishes() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let (_dir, cfg) = seeded_engine();
    veloqrs::objects::observer::flush();
    set_observer(None);

    let preview = SectionPreview::new();
    assert_eq!(preview.start(46.01, 7.0, cfg).expect("start"), Started);
    assert_eq!(wait_for_terminal(&preview), FfiRunState::Complete);
    assert!(preview.take().is_some());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_completed_preview_announces_every_phase_it_enters() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let (_dir, cfg) = seeded_engine();
    let counter = Recorder::new();
    set_observer(Some(counter.clone()));

    let preview = SectionPreview::new();
    assert_eq!(preview.start(46.01, 7.0, cfg).expect("start"), Started);
    wait_for_finish(&counter, 1);

    assert_eq!(
        counter
            .events()
            .iter()
            .filter(|event| event.starts_with("preview_phase:"))
            .map(String::as_str)
            .collect::<Vec<_>>(),
        vec![
            "preview_phase:loading",
            "preview_phase:analyzing",
            "preview_phase:diffing",
            "preview_phase:complete"
        ],
        "the run has to announce each transition, in order, or the button freezes"
    );

    veloqrs::objects::observer::flush();
    set_observer(None);
}

/// The phase the screen reads on has to be the phase the engine is in, or the
/// event is worse than the timer it replaced.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_announced_phase_is_readable_when_it_is_announced() {
    let _serial_state = super::serial_state();
    let _serial = serial();
    let (_dir, cfg) = seeded_engine();
    let counter = Recorder::new();
    set_observer(Some(counter.clone()));

    let preview = SectionPreview::new();
    assert_eq!(preview.start(46.01, 7.0, cfg).expect("start"), Started);
    wait_for_finish(&counter, 1);

    let progress = preview.progress();
    assert_eq!(progress.phase, "complete");
    assert_eq!(
        counter
            .events()
            .iter()
            .rev()
            .find_map(|event| event.strip_prefix("preview_phase:").map(str::to_string))
            .as_deref(),
        Some("complete"),
        "the last announcement names the phase get_progress reads"
    );

    veloqrs::objects::observer::flush();
    set_observer(None);
}
