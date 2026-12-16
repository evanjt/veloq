//! Scenario: a track's elevation is what its device recorded. An earlier build
//! stored upstream's corrected series where it found one, and before that a
//! series nothing named.
//!
//! Expected behaviour: a pass names what it stores, and the settle puts the
//! recorded series on every older track in place: no coordinate moves, nothing
//! enters the elevation queue, and what is measured from the elevation follows.
//! Until it has settled, a track on the corrected series offers none.

use super::*;
use crate::net::connectivity;
use crate::persistence::{
    ELEVATION_SOURCE_CORRECTED, ELEVATION_SOURCE_DEVICE, ELEVATION_SOURCE_UNKNOWN,
    ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNKNOWN,
};
use crate::test_globals::{init_global_engine, serial_global_state};
use tempfile::TempDir;

const POINTS: usize = 8;

fn line(seed: f64) -> Vec<GpsPoint> {
    (0..POINTS)
        .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
        .collect()
}

fn heights(base: f64) -> Vec<f64> {
    (0..POINTS).map(|i| base + i as f64 * 1.3).collect()
}

fn elevate(points: &[GpsPoint], series: &[f64]) -> Vec<GpsPoint> {
    points
        .iter()
        .zip(series)
        .map(|(p, e)| GpsPoint::with_elevation(p.latitude, p.longitude, *e))
        .collect()
}

/// A library holding each named track, stored flat.
fn library(ids: &[&str]) -> TempDir {
    let tmp = init_global_engine("elevation_series.db");
    connectivity::reset();
    reset_pause();
    with_persistent_engine(|engine| {
        for (i, id) in ids.iter().enumerate() {
            engine
                .add_activity(id.to_string(), line(i as f64 * 0.01), "Ride".into())
                .expect("add activity");
        }
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    })
    .expect("engine");
    tmp
}

/// A library of tracks a build before the column fetched elevation for:
/// elevated, fetched, and of unknown series.
fn fetched_library(ids: &[&str]) -> TempDir {
    let tmp = library(&[]);
    with_persistent_engine(|engine| {
        for (i, id) in ids.iter().enumerate() {
            let flat = line(i as f64 * 0.01);
            engine
                .add_activity(
                    id.to_string(),
                    elevate(&flat, &heights(500.0)),
                    "Ride".into(),
                )
                .expect("add activity");
        }
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        let states: Vec<(String, u8)> = ids
            .iter()
            .map(|id| (id.to_string(), ELEVATION_STATE_FETCHED))
            .collect();
        engine.record_elevation_state(&states).expect("state");
    })
    .expect("engine");
    tmp
}

fn source(id: &str) -> u8 {
    with_persistent_engine(|e| e.elevation_source_of_track(id))
        .expect("engine")
        .expect("stored")
}

fn state(id: &str) -> u8 {
    let state: i64 = with_persistent_engine(|e| {
        e.db.query_row(
            "SELECT elevation_state FROM gps_tracks WHERE activity_id = ?1",
            params![id],
            |row| row.get(0),
        )
    })
    .expect("engine")
    .expect("stored");
    u8::try_from(state).expect("a state")
}

fn blob(id: &str) -> Vec<u8> {
    with_persistent_engine(|e| {
        e.db.query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = ?1",
            params![id],
            |row| row.get(0),
        )
    })
    .expect("engine")
    .expect("blob")
}

fn owed() -> Vec<String> {
    with_persistent_engine(|e| e.tracks_owed_elevation_source())
        .expect("engine")
        .expect("queue")
}

fn walk_asking(answer: impl Fn(&str, Ask) -> Fetched) -> SourceWalk {
    let queue = owed();
    resolve_sources_with(
        engine_install(),
        &queue,
        || true,
        |ids, ask| ids.iter().map(|id| (id.clone(), answer(id, ask))).collect(),
    )
}

fn walk(answer: impl Fn(&str) -> Fetched) -> SourceWalk {
    walk_asking(|id, _| answer(id))
}

/// The library of [`fetched_library`] as an earlier build left it, each track
/// on the corrected series and naming it, with a clock a second a point.
fn corrected_library(ids: &[&str]) -> TempDir {
    let tmp = fetched_library(ids);
    with_persistent_engine(|engine| {
        let sources: Vec<(String, u8)> = ids
            .iter()
            .map(|id| (id.to_string(), ELEVATION_SOURCE_CORRECTED))
            .collect();
        engine.record_elevation_source(&sources).expect("source");
        for id in ids {
            let clock: Vec<u32> = (0..POINTS as u32).map(|i| i * 10).collect();
            engine.set_time_streams_flat(&[id.to_string()], &clock, &[0]);
        }
    })
    .expect("engine");
    tmp
}

fn store_series(id: &str, kind: &str, data: &[f64]) {
    let blob = crate::persistence::codec::encode_series_exact(
        &data.iter().copied().map(Some).collect::<Vec<_>>(),
    );
    with_persistent_engine(|e| {
        e.db.execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count, updated_at)
             VALUES (?1, ?2, ?3, ?4, 0)",
            params![id, kind, blob, data.len() as i64],
        )
    })
    .expect("engine")
    .expect("series");
}

fn series(id: &str, kind: &str) -> Option<Vec<Option<f64>>> {
    with_persistent_engine(|e| {
        crate::persistence::streams::pooled::activity_series(&e.db, id, kind)
    })
    .expect("engine")
}

fn stored(id: &str) -> Vec<GpsPoint> {
    with_persistent_engine(|e| e.get_gps_track(id))
        .expect("engine")
        .expect("track")
}

/// The elevation the activity is read as having, per point.
fn offered(id: &str) -> Vec<Option<f64>> {
    with_persistent_engine(|e| crate::persistence::activities::pooled::recorded_track(&e.db, id))
        .expect("engine")
        .expect("track")
        .iter()
        .map(|p| p.elevation)
        .collect()
}

fn queued_for_elevation() -> Vec<String> {
    with_persistent_engine(|e| e.tracks_missing_elevation())
        .expect("engine")
        .expect("queue")
        .into_iter()
        .map(|(id, _)| id)
        .collect()
}

/// Everything a settle may write about one track, as stored.
fn row_of(id: &str) -> (Vec<u8>, u8, u8, i64, Vec<String>) {
    let (attempts, mut kinds) = with_persistent_engine(|e| {
        let attempts =
            e.db.query_row(
                "SELECT elevation_attempts FROM gps_tracks WHERE activity_id = ?1",
                params![id],
                |row| row.get(0),
            )
            .expect("attempts");
        (attempts, e.stored_stream_kinds(id).expect("kinds"))
    })
    .expect("engine");
    kinds.sort();
    (blob(id), state(id), source(id), attempts, kinds)
}

/// The heights the codec gives back for `series`.
fn rounded(series: &[f64]) -> Vec<Option<f64>> {
    elevate(&line(0.0), series)
        .iter()
        .map(|p| p.elevation.map(|e| (e * 10.0).round() / 10.0))
        .collect()
}

/// Scenario: one track takes the splice, the other was re-processed upstream
/// and comes back whole.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_records_the_series_of_each_track_it_elevates() {
    let _serial = serial_global_state();
    let _dir = library(&["spliced", "replaced"]);
    let queue: Vec<(String, String)> = ["spliced", "replaced"]
        .iter()
        .map(|id| (id.to_string(), "Ride".to_string()))
        .collect();

    drain_queue_with(engine_install(), &queue, true, |ids, ask| {
        ids.iter()
            .map(|id| {
                let answer = match (id.as_str(), ask) {
                    ("spliced", _) => Fetched::Altitudes(heights(700.0)),
                    (_, Ask::Elevation) => Fetched::Altitudes(vec![1.0; POINTS + 2]),
                    (_, Ask::Track | Ask::Wide) => {
                        Fetched::Elevated(elevate(&line(0.01), &heights(800.0)), Vec::new())
                    }
                };
                (id.clone(), answer)
            })
            .collect()
    });

    assert_eq!(state("spliced"), ELEVATION_STATE_FETCHED);
    assert_eq!(source("spliced"), ELEVATION_SOURCE_DEVICE);
    assert_eq!(state("replaced"), ELEVATION_STATE_FETCHED);
    assert_eq!(source("replaced"), ELEVATION_SOURCE_DEVICE);
}

/// Only a fetched track that does not name a recorded series is owed the read.
/// A track still owed elevation goes through the backfill, and one whose
/// recorded series is named has nothing to settle.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_settle_queue_holds_only_fetched_tracks_with_no_recorded_series() {
    let _serial = serial_global_state();
    let _dir = fetched_library(&["unnamed", "corrected", "known", "phone", "demo-ride"]);
    with_persistent_engine(|e| {
        e.add_activity("flat".into(), line(0.5), "Ride".into())
            .expect("add flat");
        e.record_elevation_source(&[
            ("corrected".to_string(), ELEVATION_SOURCE_CORRECTED),
            ("known".to_string(), ELEVATION_SOURCE_DEVICE),
            (
                "phone".to_string(),
                crate::persistence::ELEVATION_SOURCE_RECORDED,
            ),
        ])
        .expect("source");
    })
    .expect("engine");

    let mut owed = owed();
    owed.sort();
    assert_eq!(owed, vec!["corrected".to_string(), "unnamed".to_string()]);
}

/// Scenario: upstream answers with the series the stored points carry.
/// Expected behaviour: the series is recorded and not a byte of the track
/// moves.
#[test]
fn a_track_carrying_the_answered_series_records_it_and_keeps_its_points() {
    let _serial = serial_global_state();
    let _dir = fetched_library(&["valley"]);
    let before = blob("valley");

    let walked = walk(|_| Fetched::Altitudes(heights(500.0)));

    assert_eq!(walked.recorded, 1);
    assert_eq!(source("valley"), ELEVATION_SOURCE_DEVICE);
    assert_eq!(state("valley"), ELEVATION_STATE_FETCHED);
    assert_eq!(blob("valley"), before, "the points are left as they are");
    assert!(owed().is_empty());
}

/// Scenario: a track an earlier build stored on the corrected series, whose
/// device fell a little over ground the corrected one climbs.
///
/// Expected behaviour: the recorded series takes the corrected one's place
/// with no coordinate moved, the climb is measured again from it, and the track
/// never enters the queue that holds detection and ends in a cold re-cut.
/// Before that it offers no elevation and no climb.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_on_the_corrected_series_takes_the_recorded_one_in_place() {
    let _serial = serial_global_state();
    let _dir = corrected_library(&["ridge"]);
    let coordinates = |points: &[GpsPoint]| -> Vec<(f64, f64)> {
        points.iter().map(|p| (p.latitude, p.longitude)).collect()
    };
    let before = coordinates(&stored("ridge"));
    let recorded: Vec<f64> = (0..POINTS).map(|i| 900.0 - i as f64 * 0.1).collect();
    assert!(offered("ridge").iter().all(Option::is_none));

    let walked = walk(|_| Fetched::Altitudes(recorded.clone()));

    assert_eq!(walked.restated, 1);
    assert_eq!(walked.handed_back, 0);
    assert_eq!(offered("ridge"), rounded(&recorded));
    assert_eq!(coordinates(&stored("ridge")), before);
    assert_eq!(state("ridge"), ELEVATION_STATE_FETCHED);
    assert_eq!(source("ridge"), ELEVATION_SOURCE_DEVICE);
    assert!(queued_for_elevation().is_empty());
    assert!(owed().is_empty());
}

/// Scenario: the same library, with one track whose recorded series the store
/// holds beside the corrected one, and one that holds heart rate alone.
///
/// Expected behaviour: the first settles with no request and no connection. The
/// series it carried becomes the held one, so both forms are still there. The
/// second stays owed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_held_recorded_series_settles_with_no_request() {
    let _serial = serial_global_state();
    let _dir = corrected_library(&["held", "bare"]);
    store_series("held", "altitude", &heights(650.0));
    store_series("held", "heartrate", &heights(120.0));
    store_series("bare", "heartrate", &heights(120.0));
    connectivity::set_online(false);

    assert_eq!(settle_held_elevation(engine_install()), 1);
    connectivity::reset();

    assert_eq!(source("held"), ELEVATION_SOURCE_DEVICE);
    assert_eq!(offered("held"), rounded(&heights(650.0)));
    assert_eq!(series("held", "altitude"), None, "the track holds it now");
    assert_eq!(
        series("held", "fixed_altitude"),
        Some(rounded(&heights(500.0)))
    );
    assert_eq!(owed(), vec!["bare".to_string()]);
}

/// Scenario: a held recorded series that covers another number of samples than
/// the track, or that was stored in the server's own index.
///
/// Expected behaviour: neither can be placed on the track, so it is asked for.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_held_series_that_does_not_address_the_track_settles_nothing() {
    let _serial = serial_global_state();
    let _dir = corrected_library(&["short", "samples"]);
    store_series("short", "altitude", &heights(650.0)[..POINTS - 1]);
    store_series("samples", "altitude", &heights(650.0));
    store_series("samples", "time", &heights(0.0));
    let before = [row_of("short"), row_of("samples")];

    assert_eq!(settle_held_elevation(engine_install()), 0);

    assert_eq!([row_of("short"), row_of("samples")], before);
    assert_eq!(owed().len(), 2);
}

/// Scenario: upstream holds only the corrected series for an activity.
///
/// Expected behaviour: the track settles as having no elevation and is not
/// asked for again. The corrected series stays as the other form where the
/// activity holds its series, and is not written as the first row of one that
/// holds none, which would stop the download of the rest.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_with_only_a_corrected_series_settles_with_no_elevation() {
    let _serial = serial_global_state();
    let _dir = corrected_library(&["stocked", "unstocked"]);
    store_series("stocked", "heartrate", &heights(120.0));

    let corrected_only = || {
        reduce_altitudes(Some(parse_streams(vec![StreamDto {
            kind: "fixed_altitude".to_string(),
            data: heights(500.0).into_iter().map(Some).collect(),
            data2: None,
            lists: None,
        }])))
    };
    let walked = walk(|_| corrected_only());

    assert_eq!(walked.without, 2);
    for id in ["stocked", "unstocked"] {
        assert!(stored(id).iter().all(|p| p.elevation.is_none()), "{id}");
        assert_eq!(stored(id).len(), POINTS);
        assert_eq!(state(id), ELEVATION_STATE_UNAVAILABLE);
        assert_eq!(source(id), ELEVATION_SOURCE_UNKNOWN);
    }
    assert!(series("stocked", "fixed_altitude").is_some());
    assert_eq!(series("unstocked", "fixed_altitude"), None);
    assert!(owed().is_empty());
    assert!(queued_for_elevation().is_empty());
}

/// Expected behaviour: a settle with no connection asks for nothing and leaves
/// every byte of the row as it was, still owed and still offering nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_offline_settle_leaves_the_track_owed() {
    let _serial = serial_global_state();
    let _dir = corrected_library(&["ridge"]);
    let before = row_of("ridge");
    connectivity::set_online(false);

    let walked = walk(|_| panic!("nothing is asked offline"));
    connectivity::reset();

    assert!(walked.stopped);
    assert_eq!(row_of("ridge"), before);
    assert_eq!(owed(), vec!["ridge".to_string()]);
    assert!(offered("ridge").iter().all(Option::is_none));
}

/// Expected behaviour: until a track has settled, the range figures, the shared
/// file and the chart say nothing of its elevation, and each of them reads the
/// recorded one once it has.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unsettled_track_shows_no_elevation_on_any_screen_or_file() {
    use crate::persistence::export::{ActivityGpx, activity_gpx_file_from};

    let _serial = serial_global_state();
    let _dir = corrected_library(&["ridge"]);
    let shown = || {
        with_persistent_engine(|e| {
            let range = crate::persistence::fitness::activity_range::activity_range(
                &e.db,
                "ridge",
                0,
                POINTS as u32,
            )
            .expect("range");
            let ActivityGpx::Ready(file) = activity_gpx_file_from(&e.db, "ridge").expect("file")
            else {
                panic!("the track has a file");
            };
            let body = e
                .read_stream_body("ridge", "altitude,latlng")
                .expect("body");
            let charted = serde_json::from_str::<Vec<serde_json::Value>>(&body.expect("a body"))
                .expect("a list of series")
                .iter()
                .any(|series| series["type"] == "altitude");
            (
                range.climb.is_some(),
                file.content.contains("<ele>"),
                charted,
            )
        })
        .expect("engine")
    };

    assert_eq!(shown(), (false, false, false));

    walk(|_| Fetched::Altitudes(heights(650.0)));

    assert_eq!(shown(), (true, true, true));
}

/// Expected behaviour: once a track has settled, settling it again, from the
/// store or from an answer that crossed with the first, writes nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_settle_changes_nothing() {
    let _serial = serial_global_state();
    let _dir = corrected_library(&["held", "asked", "flat"]);
    store_series("held", "altitude", &heights(650.0));
    let answer = |id: &str| match id {
        "flat" => Fetched::NoAltitude,
        _ => Fetched::Altitudes(heights(700.0)),
    };
    settle_held_elevation(engine_install());
    walk(answer);
    let ids = ["held", "asked", "flat"];
    let settled: Vec<_> = ids.iter().map(|id| row_of(id)).collect();

    assert_eq!(settle_held_elevation(engine_install()), 0);
    assert_eq!(walk(answer), SourceWalk::default());
    let crossed = with_persistent_engine(|e| {
        let restated = e.settle_elevation_source("asked", &heights(800.0));
        let without = e.settle_without_elevation("asked");
        (restated.expect("settle"), without.expect("settle"))
    })
    .expect("engine");

    assert_eq!(crossed, (SourceSettled::Missing, false));
    let after: Vec<_> = ids.iter().map(|id| row_of(id)).collect();
    assert_eq!(after, settled);
}

/// Scenario: the elevation-only answer covers more samples than the track. For
/// one activity the extra ones have no position, which only the whole-track ask
/// can tell. The other was re-processed upstream.
///
/// Expected behaviour: the first takes its elevation from the whole ask and
/// keeps its track. The second goes back to the elevation queue, offering
/// nothing until it has been replaced.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_series_of_another_length_is_placed_by_the_whole_track_or_handed_back() {
    let _serial = serial_global_state();
    let _dir = corrected_library(&["gappy", "moved"]);
    let coordinates_of = |id: &str| stored(id).iter().map(|p| p.latitude).collect::<Vec<_>>();
    let before = coordinates_of("gappy");

    let walked = walk_asking(|id, ask| match (ask, id) {
        (Ask::Elevation, _) => Fetched::Altitudes(vec![600.0; POINTS + 2]),
        (_, "gappy") => Fetched::Elevated(elevate(&line(0.0), &heights(600.0)), Vec::new()),
        _ => Fetched::Elevated(
            (0..POINTS + 2)
                .map(|i| GpsPoint::with_elevation(12.0 + i as f64 * 0.001, 99.0, 600.0))
                .collect(),
            Vec::new(),
        ),
    });

    assert_eq!((walked.restated, walked.handed_back), (1, 1));
    assert_eq!(offered("gappy"), rounded(&heights(600.0)));
    assert_eq!(coordinates_of("gappy"), before);
    assert_eq!(state("moved"), ELEVATION_STATE_UNKNOWN);
    assert_eq!(queued_for_elevation(), vec!["moved".to_string()]);
    assert!(offered("moved").iter().all(Option::is_none));
}

/// Scenario: an athlete's section was cut from a track on the corrected series.
///
/// Expected behaviour: when the track settles, the section keeps its id, its
/// ground and its rides, and its elevation figures are those of the recorded
/// series, in the row and in memory.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_cut_from_a_settled_track_follows_its_elevation() {
    let _serial = serial_global_state();
    let _dir = corrected_library(&["ridge"]);
    let id = with_persistent_engine(|e| {
        let polyline = e.get_gps_track("ridge").expect("track")[1..=6].to_vec();
        let distance_meters = tracematch::matching::calculate_route_distance(&polyline);
        e.create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline,
            distance_meters,
            name: None,
            source_activity_id: Some("ridge".to_string()),
            start_index: Some(1),
            end_index: Some(6),
        })
        .expect("section")
    })
    .expect("engine");
    let read = || {
        with_persistent_engine(|e| {
            let held = e
                .get_sections()
                .iter()
                .find(|s| s.id == id)
                .expect("the section is held")
                .clone();
            let row =
                crate::persistence::sections::geometry::stored_line(&e.db, &id).expect("line");
            let gain: Option<f64> =
                e.db.query_row(
                    "SELECT elevation_gain_m FROM sections WHERE id = ?1",
                    params![id],
                    |row| row.get(0),
                )
                .expect("gain");
            (held, row, gain)
        })
        .expect("engine")
    };
    let (before, ..) = read();
    assert!(before.elevation_gain_m.is_some_and(|g| g > 0.0));
    let recorded: Vec<f64> = (0..POINTS).map(|i| 900.0 + i as f64 * 20.0).collect();

    walk(|_| Fetched::Altitudes(recorded.clone()));

    let (held, row, gain) = read();
    let expected = tracematch::enrich(&row, before.distance_meters);
    assert_eq!(
        row.iter().map(|p| p.elevation).collect::<Vec<_>>(),
        rounded(&recorded)[1..=6].to_vec()
    );
    assert_eq!(gain, expected.elevation_gain_m);
    assert_eq!(held.elevation_gain_m, expected.elevation_gain_m);
    assert_eq!(
        held.enrichment.max_grade_percent,
        expected.max_grade_percent
    );
    assert_ne!(held.elevation_gain_m, before.elevation_gain_m);
    assert_eq!(held.polyline, row);
    assert_eq!(held.polyline.len(), before.polyline.len());
    assert_eq!(held.activity_ids, before.activity_ids);
    assert_eq!(held.distance_meters, before.distance_meters);
}

/// Scenario: a detect read its tracks before one of them settled, and lands
/// after it.
///
/// Expected behaviour: the catalogue it stores carries the elevation the track
/// holds now, under the ids it had.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_catalogue_cut_before_a_settle_is_stored_on_the_settled_elevation() {
    let _serial = serial_global_state();
    let _dir = corrected_library(&[]);
    let ids = ["a", "b", "c"];
    with_persistent_engine(|e| {
        for id in ids {
            e.add_activity(
                id.to_string(),
                elevate(&line(0.0), &heights(500.0)),
                "Ride".into(),
            )
            .expect("add");
        }
        crate::persistence::ride_sources::hold_stored_rides(&e.db);
        e.record_elevation_state(&ids.map(|id| (id.to_string(), ELEVATION_STATE_FETCHED)))
            .expect("state");
        e.record_elevation_source(&ids.map(|id| (id.to_string(), ELEVATION_SOURCE_CORRECTED)))
            .expect("source");
    })
    .expect("engine");
    let cut = with_persistent_engine(|e| {
        let (cut, _) = e
            .detect_sections_background()
            .recv()
            .expect("the detect ran");
        cut
    })
    .expect("engine");
    assert!(!cut.is_empty(), "the fixture cuts a section");

    let recorded: Vec<f64> = (0..POINTS).map(|i| 900.0 + i as f64 * 20.0).collect();
    assert_eq!(walk(|_| Fetched::Altitudes(recorded.clone())).restated, 3);
    let stored_sections = with_persistent_engine(|e| {
        e.apply_sections(cut.clone()).expect("apply");
        e.get_sections().to_vec()
    })
    .expect("engine");

    assert_eq!(stored_sections.len(), cut.len());
    for section in &stored_sections {
        assert!(
            section
                .polyline
                .iter()
                .all(|p| p.elevation.is_some_and(|e| e >= 900.0)),
            "{} kept the elevation it was cut with",
            section.id
        );
        assert_eq!(
            section.elevation_gain_m,
            tracematch::enrich(&section.polyline, section.distance_meters).elevation_gain_m
        );
    }
}

/// Scenario: upstream answers about the activity with no altitude to
/// compare, on every pass.
/// Expected behaviour: each answer counts against a track whose series nothing
/// names, since its points may be the phone's own. It leaves the settle queue
/// at the limit and stays as it is.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_upstream_never_answers_for_leaves_the_series_queue() {
    let _serial = serial_global_state();
    let _dir = fetched_library(&["quiet"]);

    for asked in 1..=ELEVATION_ATTEMPT_LIMIT {
        assert_eq!(owed(), vec!["quiet".to_string()], "owed before ask {asked}");
        let walked = walk(|_| Fetched::NoAltitude);
        assert_eq!(walked.unanswered, 1);
    }

    assert!(owed().is_empty());
    assert_eq!(source("quiet"), ELEVATION_SOURCE_UNKNOWN);
    assert_eq!(state("quiet"), ELEVATION_STATE_FETCHED);
}

/// A refused connection and a rejected credential say nothing about the
/// track, so neither counts against it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refused_ask_counts_nothing_and_a_rejected_credential_stops_the_walk() {
    let _serial = serial_global_state();
    let _dir = fetched_library(&["offline"]);

    let walked = walk(|_| Fetched::Failed(NetError::Transport("reset".into())));
    assert_eq!(walked, SourceWalk::default());
    assert!(!walked.unauthorized);

    let walked = walk(|_| Fetched::Failed(NetError::Unauthorized));
    assert!(walked.stopped);
    assert!(walked.unauthorized);
    assert_eq!(owed(), vec!["offline".to_string()], "still owed");
    assert_eq!(source("offline"), ELEVATION_SOURCE_UNKNOWN);
}
