//! The detect and the preview hand tracematch the stored time streams.
//!
//! Scenario: five activities share one straight 25% climb, each arriving and
//! leaving on its own bearing. The climb is geometrically indistinguishable
//! from a cable car, so untimed the lift veto marks it and its ground
//! contributes no evidence, leaving nothing to cut. The stored streams say it
//! was walked at 1 m/s, which is the only thing that can tell the two apart.
//!
//! Expected behaviour: the untimed pool yields no section over the climb and
//! the timed pool does. A detect that passes `&[]` for seconds cannot tell
//! them apart, so both arms read as untimed and the test fails on the second.

use std::time::{Duration, Instant};
use tracematch::GpsPoint;
use veloqrs::FfiSectionConfig;
use veloqrs::PersistentEngine;
use veloqrs::objects::SectionPreview;
use veloqrs::persistence::persistent_engine_ffi::persistent_engine_init;
use veloqrs::persistence::run::FfiRunState;
use veloqrs::persistence::start::FfiStartOutcome;
use veloqrs::persistence::with_persistent_engine;

const BASE: (f64, f64) = (46.0, 7.0);
const M_PER_DEG_LAT: f64 = 111_320.0;
/// At 46 degrees north.
const M_PER_DEG_LNG: f64 = 77_330.0;

/// Metres per sample, and one second per metre, so every leg is walked at
/// 1 m/s: under the 1.5 m/s the velocity veto calls carried movement.
const STEP_M: f64 = 10.0;

fn offset(from: (f64, f64), bearing_deg: f64, metres: f64) -> (f64, f64) {
    let r = bearing_deg.to_radians();
    (
        from.0 + metres * r.cos() / M_PER_DEG_LAT,
        from.1 + metres * r.sin() / M_PER_DEG_LNG,
    )
}

/// `n` samples from `start` to `end`, rising linearly from `lo` to `hi`.
fn leg(start: (f64, f64), end: (f64, f64), n: usize, lo: f64, hi: f64) -> Vec<GpsPoint> {
    (0..n)
        .map(|i| {
            let t = i as f64 / (n - 1).max(1) as f64;
            GpsPoint::with_elevation(
                start.0 + (end.0 - start.0) * t,
                start.1 + (end.1 - start.1) * t,
                lo + (hi - lo) * t,
            )
        })
        .collect()
}

/// The shared climb: 790 m due north at 25%, straight enough and steep
/// enough to seed a lift span on geometry alone.
fn climb_top() -> (f64, f64) {
    offset(BASE, 0.0, 790.0)
}

/// Approach on `in_bearing`, the shared climb, then departure on
/// `out_bearing`. Both legs run 800 m, so no two approaches sit inside the
/// 200 m proximity threshold away from the climb itself.
fn track(in_bearing: f64, out_bearing: f64) -> Vec<GpsPoint> {
    let top = climb_top();
    let approach_start = offset(BASE, in_bearing, 800.0);
    let departure_end = offset(top, out_bearing, 800.0);

    let mut points = leg(approach_start, BASE, 81, 1000.0, 1000.0);
    points.extend_from_slice(&leg(BASE, top, 80, 1000.0, 1197.5)[1..]);
    points.extend_from_slice(&leg(top, departure_end, 81, 1197.5, 1197.5)[1..]);
    points
}

/// Five distinct routes over one climb, on five separate days.
const VARIANTS: [(f64, f64); 5] = [
    (200.0, 20.0),
    (230.0, 50.0),
    (260.0, 80.0),
    (290.0, 110.0),
    (320.0, 140.0),
];

/// 2024-01-01, then a week apart, so each traversal is its own occasion.
const FIRST_START: i64 = 1_704_067_200;
const WEEK: i64 = 7 * 86_400;

fn seed(engine: &mut PersistentEngine, timed: bool) {
    for (i, (into, out)) in VARIANTS.iter().enumerate() {
        let id = format!("a{i}");
        let points = track(*into, *out);
        let count = points.len();
        engine
            .add_activity(id.clone(), points, "hiking".to_string())
            .unwrap();
        engine
            .update_activity_metadata(&id, Some(FIRST_START + i as i64 * WEEK), None, None, None)
            .unwrap();

        if timed {
            let times: Vec<u32> = (0..count).map(|p| (p as f64 * STEP_M) as u32).collect();
            engine.set_time_streams_flat(&[id], &times, &[0]);
        }
    }
}

fn engine_with_corpus(path: &std::path::Path, timed: bool) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    seed(&mut engine, timed);
    engine
}

fn detected(engine: &mut PersistentEngine) -> usize {
    // A refused or aborted run sends nothing, and reading that as a detect
    // that cut nothing made every assertion below blame the corpus, or the
    // veto, for a run that never happened. `recv` answers with the phase.
    let (sections, _) = engine
        .detect_sections_background()
        .recv()
        .expect("the detect ran");
    let count = sections.len();
    engine.apply_sections(sections).unwrap();
    count
}

/// Scenario: the detect is refused rather than run. Three gates do that, the
/// detection switch, a backfill suspension and an owed cutover, all read by
/// `detection_refusal`, and each drops the
/// sender instead of sending an empty result.
///
/// Expected behaviour: `detected` fails naming the phase. It answered 0, and
/// every assertion in this file reads 0 as "the detector cut nothing", so on
/// 2026-09-19 one full-crate run reported a refusal as the lift veto holding
/// over a climb the streams say was walked.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[should_panic(expected = "the detect ran")]
fn a_refused_detect_is_not_a_detect_that_cut_nothing() {
    let _serial_state = super::serial_state();
    let dir = tempfile::TempDir::new().unwrap();
    let mut engine = engine_with_corpus(&dir.path().join("refused.db"), true);
    engine
        .set_detection_enabled(false)
        .expect("the switch is off");

    detected(&mut engine);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_untimed_pool_cuts_nothing_over_ground_the_lift_veto_marks() {
    let _serial_state = super::serial_state();
    let dir = tempfile::TempDir::new().unwrap();
    let mut engine = engine_with_corpus(&dir.path().join("untimed.db"), false);

    assert_eq!(
        detected(&mut engine),
        0,
        "geometry alone reads the climb as a cable car, so its ground carries no evidence"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stored_stream_reaches_the_detector_and_frees_the_ground_it_clears() {
    let _serial_state = super::serial_state();
    let dir = tempfile::TempDir::new().unwrap();
    let mut engine = engine_with_corpus(&dir.path().join("timed.db"), true);

    assert!(
        detected(&mut engine) > 0,
        "the streams say the climb was walked at 1 m/s, so the veto must not hold"
    );

    // The badge reads the stored flag, so the detector's verdict has to be
    // the one that reaches the screen: a walked climb is not lift ground.
    let mid = offset(BASE, 0.0, 395.0);
    let near_mid = |p: &GpsPoint| {
        tracematch::geo_utils::haversine_distance(p, &GpsPoint::new(mid.0, mid.1)) < 50.0
    };
    let over_climb: Vec<String> = engine
        .get_sections()
        .iter()
        .filter(|s| s.polyline.iter().any(near_mid))
        .map(|s| s.id.clone())
        .collect();
    assert!(!over_climb.is_empty(), "a section runs over the climb");
    for id in over_climb {
        let section = engine
            .section_detail_data(&id)
            .section
            .expect("the section reads back");
        assert!(
            !section.is_lift,
            "{id} was cut because the streams say it was walked, so it is not lift ground"
        );
    }
}

/// The preview proposes what a Keep would apply, so it reads the same pool
/// through the same seconds. One that ran untimed against a timed detect
/// would offer sections the detect then refuses, or drop the ones it cut.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_preview_sees_the_same_ground_as_the_detect() {
    let _serial_state = super::serial_state();
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("preview.db");
    assert!(persistent_engine_init(path.to_str().unwrap().to_string()));

    with_persistent_engine(|engine| {
        seed(engine, true);
        let count = detected(engine);
        assert!(
            count > 0,
            "the corpus must cut something for the preview to agree with"
        );
    })
    .expect("engine installed");

    let cfg = with_persistent_engine(|engine| engine.get_section_config()).expect("config");
    let preview = SectionPreview::new();
    let mid = offset(BASE, 0.0, 395.0);
    assert_eq!(
        preview
            .start(mid.0, mid.1, FfiSectionConfig::from(&cfg))
            .expect("start"),
        FfiStartOutcome::Started,
        "the climb sits inside a component"
    );

    let deadline = Instant::now() + Duration::from_secs(120);
    let payload = loop {
        match preview.progress().state {
            FfiRunState::Complete => break preview.take().expect("payload"),
            FfiRunState::Running => {}
            other => panic!("preview ended as {other:?}"),
        }
        assert!(Instant::now() < deadline, "preview never completed");
        std::thread::sleep(Duration::from_millis(50));
    };

    let counts = &payload.counts;

    assert!(
        counts.proposed > 0,
        "the preview must see the climb the detect cut, not lift ground: {counts:?}"
    );
    assert_eq!(
        counts.gone, 0,
        "an untimed preview reports the timed detect's sections as gone: {counts:?}"
    );
}
