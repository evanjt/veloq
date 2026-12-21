//! Handing one auto section back to the registry, which a reset, an enable
//! and a reset of the reference all do, must cost the one section and not the
//! registry. Planning it against every held row is a step over the whole
//! catalogue on a tap, and the cost grows with the library.
//!
//! Scenario: forty auto sections held by the registry, and one more, with an
//! excluded member, that the registry let go and is now asked to readmit.
//! Expected behaviour: no identity plan runs, every held entry is exactly as
//! it was, and the readmitted section is held under its own real id with its
//! excluded member.

use tracematch::GpsPoint;

pub(super) const LAT: f64 = 46.2;
pub(super) const LNG: f64 = 7.3;
/// About 3.8 km apart at this latitude, so no two lines share a corridor.
pub(super) const SPACING_DEG: f64 = 0.05;
const STEP_DEG: f64 = 0.0001;
const POINTS: usize = 200;

pub(super) fn line(lng: f64) -> Vec<GpsPoint> {
    (0..POINTS)
        .map(|i| GpsPoint::new(LAT + i as f64 * STEP_DEG, lng))
        .collect()
}

fn portion(activity: &str, distance: f64) -> tracematch::SectionPortion {
    tracematch::SectionPortion {
        activity_id: activity.into(),
        start_index: 0,
        end_index: POINTS as u32 - 1,
        distance_meters: distance,
        direction: tracematch::Direction::Same,
    }
}

pub(super) fn auto_section(
    id: &str,
    polyline: Vec<GpsPoint>,
    members: &[&str],
) -> tracematch::FrequentSection {
    let distance = tracematch::matching::calculate_route_distance(&polyline);
    tracematch::FrequentSection {
        id: id.into(),
        name: None,
        sport_type: "Ride".into(),
        polyline,
        representative_activity_id: members[0].into(),
        representative_range: Some((0, POINTS as u32 - 1)),
        representative_reversed: false,
        activity_ids: members.iter().map(|m| (*m).into()).collect(),
        activity_portions: members.iter().map(|m| portion(m, distance)).collect(),
        visit_count: members.len() as u32,
        distance_meters: distance,
        activity_traces: Default::default(),
        confidence: 0.8,
        observation_count: members.len() as u32,
        average_spread: 10.0,
        point_density: vec![1; POINTS],
        scale: Some("medium".to_string()),
        is_user_defined: false,
        stability: 1.0,
        version: 1,
        updated_at: None,
        created_at: None,
        elevation_gain_m: None,
        avg_grade_percent: None,
        enrichment: Default::default(),
        rank: None,
    }
}
