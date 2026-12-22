use super::*;
use crate::GpsPoint;
use crate::test_globals::{init_global_engine, serial_global_state};

const HOME_LAT: f64 = 46.2333;
const HOME_LNG: f64 = 7.36;

fn near_home(offset_m: f64) -> GpsPoint {
    GpsPoint::new(HOME_LAT + offset_m / 111_320.0, HOME_LNG)
}

fn away(km: f64) -> GpsPoint {
    GpsPoint::new(HOME_LAT + km * 1000.0 / 111_320.0, HOME_LNG)
}

#[test]
fn a_shared_track_loses_the_points_inside_the_configured_radius() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("trim_single_export.db");
    let settings = SettingsManager::new();
    let track: Vec<GpsPoint> = vec![
        near_home(5.0),
        near_home(60.0),
        away(1.0),
        away(2.0),
        near_home(40.0),
        near_home(3.0),
    ];

    let build = |id: &str, points: Vec<GpsPoint>| {
        crate::with_persistent_engine(|engine| {
            engine
                .add_activity(id.into(), points, "Ride".into())
                .expect("add");
        })
        .expect("engine");
        settings.build_activity_gpx_file(id.into()).unwrap()
    };
    settings
        .set_setting("__export_privacy_radius_m".into(), "0".into())
        .unwrap();
    let untrimmed = build("whole", track.clone()).unwrap();
    assert_eq!(untrimmed.content.matches("<trkpt").count(), track.len());
    assert_eq!(untrimmed.filename, "whole.gpx");

    for (key, value) in [
        ("__export_home_lat", HOME_LAT.to_string()),
        ("__export_home_lng", HOME_LNG.to_string()),
        ("__export_privacy_radius_m", "100".to_string()),
    ] {
        settings.set_setting(key.into(), value).unwrap();
    }
    let trimmed = build("trimmed", track).expect("a track that leaves the radius survives");
    assert_eq!(trimmed.content.matches("<trkpt").count(), 2);
    assert!(
        !trimmed
            .content
            .contains(&format!("lat=\"{:.6}\"", HOME_LAT))
    );

    let backyard: Vec<GpsPoint> = [5.0, 30.0, 10.0].iter().map(|m| near_home(*m)).collect();
    assert!(build("backyard", backyard).is_none());

    assert!(
        settings
            .build_activity_gpx_file("never-synced".into())
            .unwrap()
            .is_none()
    );
}
