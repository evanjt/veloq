//! One activity's stored line, answered as GeoJSON at the map page's own
//! origin.
//!
//! Scenario: the map page used to receive a long ride as GeoJSON text the
//! JavaScript side had decoded, rebuilt and stringified, half a megabyte per
//! copy. Expected behaviour: the page asks for `veloq-geo/track/<id>` and the
//! engine answers it from the stored track through a pooled read, so the text
//! is written once, in Rust, and parsed in MapLibre's worker. The line is the
//! points the chart scrubber indexes into: every stored point, less the ones
//! with no finite coordinate.
//!
//! Run: `cargo test --test app -p veloqrs -- basemap_geo_answer::`

use rusqlite::{Connection, params};
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::basemap::geo_answer;
use veloqrs::persistence::codec;
use veloqrs::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work;
use veloqrs::persistence::with_persistent_engine;

/// Six hours at one point every second.
const LONG_RIDE_POINTS: usize = 21_600;

fn init_global_engine() -> (TempDir, String) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("geo.db").to_string_lossy().into_owned();
    assert!(
        persistent_engine_init_without_owed_work(path.clone()),
        "the fixture database must open"
    );
    (dir, path)
}

/// A long ride that wanders both ways in both axes, so a sign or an axis swap
/// shows.
fn long_ride(seed: f64) -> Vec<GpsPoint> {
    (0..LONG_RIDE_POINTS)
        .map(|i| {
            let t = i as f64;
            GpsPoint::with_elevation(
                -33.871_234 + seed + (t * 0.001).sin() * 0.05,
                151.204_567 - (t * 0.0007).cos() * 0.08,
                12.0 + (t * 0.01).sin() * 4.0,
            )
        })
        .collect()
}

fn store_track(id: &str, points: Vec<GpsPoint>) {
    with_persistent_engine(|engine| {
        engine
            .add_activity(id.to_string(), points, "Ride".to_string())
            .expect("store the track")
    })
    .expect("the engine is open");
}

/// Write a track row in an older container, the only one that can hold a
/// non-finite coordinate, as a library synced by an earlier build does.
fn overwrite_track_blob(db_path: &str, id: &str, points: &[GpsPoint]) {
    let blob = codec::serialize_points(points).expect("legacy blob");
    let conn = Connection::open(db_path).expect("open beside the engine");
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .expect("busy timeout");
    let changed = conn
        .execute(
            "UPDATE gps_tracks SET track_data = ?, point_count = ? WHERE activity_id = ?",
            params![blob, points.len() as i64, id],
        )
        .expect("overwrite the track");
    assert_eq!(changed, 1, "the activity has a track row to overwrite");
}

fn json(bytes: &[u8]) -> serde_json::Value {
    serde_json::from_slice(bytes).expect("the answer is JSON")
}

/// The positions of the one `LineString` the answer carries.
fn line_positions(bytes: &[u8]) -> Vec<(f64, f64)> {
    let value = json(bytes);
    assert_eq!(value["type"], "Feature");
    assert_eq!(value["geometry"]["type"], "LineString");
    value["geometry"]["coordinates"]
        .as_array()
        .expect("coordinates")
        .iter()
        .map(|position| {
            let pair = position.as_array().expect("a position");
            assert_eq!(pair.len(), 2, "a position is [lng, lat] and nothing else");
            (pair[0].as_f64().unwrap(), pair[1].as_f64().unwrap())
        })
        .collect()
}

/// What the stored encoding decodes to, which is what every reader of the
/// track sees.
fn stored_points(points: &[GpsPoint]) -> Vec<GpsPoint> {
    codec::decode_polyline(&codec::encode_polyline(points)).expect("decode")
}

#[test]
fn a_long_ride_is_answered_as_one_line_matching_the_stored_points() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = init_global_engine();
    let ride = long_ride(0.0);
    store_track("ride-long", ride.clone());

    let body = geo_answer("track/ride-long").expect("a stored track answers");

    assert!(
        body.len() < 600_000,
        "{} bytes for {} points",
        body.len(),
        LONG_RIDE_POINTS
    );
    let positions = line_positions(&body);
    let expected = stored_points(&ride);
    assert_eq!(positions.len(), LONG_RIDE_POINTS);
    for (i, ((lng, lat), point)) in positions.iter().zip(&expected).enumerate() {
        assert!(
            (lng - point.longitude).abs() <= 1e-6 && (lat - point.latitude).abs() <= 1e-6,
            "position {i} is [{lng}, {lat}], stored ({}, {})",
            point.latitude,
            point.longitude
        );
    }
}

#[test]
fn a_point_with_no_finite_coordinate_is_left_off_the_line() {
    let _serial_state = super::serial_state();
    let (_dir, path) = init_global_engine();
    let mut ride = stored_points(&long_ride(0.0));
    store_track("ride-gap", ride.clone());
    ride[1_000].latitude = f64::NAN;
    ride[1_000].longitude = f64::NAN;
    overwrite_track_blob(&path, "ride-gap", &ride);

    let positions = line_positions(&geo_answer("track/ride-gap").expect("answer"));

    assert_eq!(positions.len(), LONG_RIDE_POINTS - 1);
    assert!(
        positions
            .iter()
            .all(|(lng, lat)| lng.is_finite() && lat.is_finite())
    );
}

#[test]
fn a_path_outside_the_id_alphabet_is_refused() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = init_global_engine();

    for path in [
        "track/../x",
        "track/",
        "track",
        "",
        "track/a/b",
        "track/a%2Fb",
        "track/a.b",
        "track/a b",
        "track/é",
    ] {
        assert_eq!(geo_answer(path), Err(400), "{path:?}");
    }
}

#[test]
fn a_re_ingest_that_replaces_the_track_changes_the_next_answer() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = init_global_engine();
    store_track("ride-again", long_ride(0.0)[..100].to_vec());
    let before = geo_answer("track/ride-again").expect("answer");

    store_track("ride-again", long_ride(0.25)[..100].to_vec());
    let after = geo_answer("track/ride-again").expect("answer");

    assert_ne!(before, after);
    let expected = stored_points(&long_ride(0.25)[..100]);
    let (_, lat) = line_positions(&after)[0];
    assert!((lat - expected[0].latitude).abs() <= 1e-6);
}

/// Store one activity with a short track starting `seed` degrees north of the
/// others, and its metrics row with the sport and date given.
fn store_kept(id: &str, sport: &str, seed: f64, date: i64) {
    let points = long_ride(seed)[..100].to_vec();
    with_persistent_engine(|engine| {
        engine
            .add_activity(id.to_string(), points, sport.to_string())
            .expect("store the track");
        engine
            .set_activity_metrics_extended(vec![veloqrs::FfiActivityMetrics {
                activity_id: id.to_string(),
                name: format!("Fixture {id}"),
                date: date as f64,
                distance: 1_000.0,
                moving_time: 300,
                elapsed_time: 300,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: sport.to_string(),
                training_load: None,
                ftp: None,
            }])
            .expect("store the metrics");
    })
    .expect("the engine is open");
}

/// The Map tab's read over the fixture's window, keeping the families given,
/// every family when there are none.
fn map_read(families: Vec<veloqrs::FfiSportFamily>) -> veloqrs::FfiMapScreenData {
    let filter = veloqrs::FfiMapFilter {
        sport_families: families,
        is_metric: true,
        ..veloqrs::FfiMapFilter::window(1_600_000_000, 1_800_000_000)
    };
    with_persistent_engine(|engine| engine.map_screen_data(&filter, false, false))
        .expect("the engine is open")
}

/// The features of an `activity-marks` answer.
fn marks(key: &str) -> Vec<serde_json::Value> {
    let body = geo_answer(&format!("activity-marks/{key}")).expect("a published key answers");
    let value = json(&body);
    assert_eq!(value["type"], "FeatureCollection");
    value["features"].as_array().expect("features").clone()
}

/// Scenario: the Map tab built a marker for every kept activity in
/// JavaScript, then stringified the set into the page on every filter change.
/// The page asks for the marks by URL now, under the key the map read answers.
///
/// Expected behaviour: a filter keeping three of five activities answers a key
/// whose marks are those three, one point each at the start the read stores,
/// carrying the id, the sport family and the date, and no feature id, which
/// would break the page's clustering. The whole library's key starts `all-`.
/// The set before the present one still answers, so a fetch that a newer read
/// overtook is served; one older than that is not found, and so is a key no
/// read published.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_map_reads_marks_are_its_kept_activities_at_their_starts() {
    let _serial_state = super::serial_state();
    let (_dir, _path) = init_global_engine();
    let runs = ["run-1", "run-2", "run-3"];
    for (i, id) in runs.iter().enumerate() {
        store_kept(
            id,
            "Run",
            0.01 * i as f64,
            1_700_000_000 + i as i64 * 86_400,
        );
    }
    store_kept("ride-1", "Ride", 0.2, 1_700_500_000);
    store_kept("ride-2", "Ride", 0.3, 1_700_600_000);

    let filtered = map_read(vec![veloqrs::FfiSportFamily::Run]);
    assert_eq!(filtered.activities.len(), 3);
    assert!(
        !filtered.marks_key.starts_with("all-"),
        "{}",
        filtered.marks_key
    );

    let features = marks(&filtered.marks_key);
    assert_eq!(features.len(), 3);
    for kept in &filtered.activities {
        let feature = features
            .iter()
            .find(|f| f["properties"]["id"] == kept.activity_id.as_str())
            .unwrap_or_else(|| panic!("{} has a mark", kept.activity_id));
        assert!(
            feature.get("id").is_none(),
            "no feature id on a clustered mark"
        );
        assert_eq!(feature["properties"]["family"], "Run");
        assert_eq!(feature["properties"]["date"], kept.date as i64);
        assert_eq!(feature["geometry"]["type"], "Point");
        let (lat, lng) = (
            kept.start_lat.expect("a stored start"),
            kept.start_lng.expect("a stored start"),
        );
        let position = feature["geometry"]["coordinates"]
            .as_array()
            .expect("a position");
        assert!((position[0].as_f64().unwrap() - lng).abs() <= 1e-6);
        assert!((position[1].as_f64().unwrap() - lat).abs() <= 1e-6);
    }

    assert_eq!(
        map_read(vec![veloqrs::FfiSportFamily::Run]).marks_key,
        filtered.marks_key
    );
    let whole = map_read(Vec::new());
    assert!(whole.marks_key.starts_with("all-"), "{}", whole.marks_key);
    assert_eq!(marks(&whole.marks_key).len(), 5);
    assert_eq!(
        marks(&filtered.marks_key).len(),
        3,
        "the set before is still served"
    );

    map_read(vec![veloqrs::FfiSportFamily::Ride]);
    assert_eq!(
        geo_answer(&format!("activity-marks/{}", filtered.marks_key)),
        Err(404),
        "two publishes later the set is gone, never answered with the present one"
    );
    assert_eq!(geo_answer("activity-marks/feedface"), Err(404));
}
