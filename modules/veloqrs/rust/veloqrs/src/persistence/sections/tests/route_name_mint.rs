use super::*;

#[test]
fn test_recompute_saves_numbers_before_reload() {
    let _serial = crate::test_globals::serial_global_state();
    let engine = crate::PersistentEngine::in_memory().unwrap();
    for (id, latitude) in [("a", 40.0), ("b", 50.0)] {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?, 'Ride', ?, ?, 10.0, 10.0)",
                params![id, latitude, latitude + 0.04],
            )
            .unwrap();
        let points: Vec<GpsPoint> = (0..40)
            .map(|i| GpsPoint::new(latitude + i as f64 * 0.001, 10.0))
            .collect();
        let bounds = Bounds::from_points(&points).unwrap();
        let signature = RouteSignature {
            activity_id: id.to_string(),
            start_point: points[0],
            end_point: *points.last().unwrap(),
            bounds,
            center: bounds.center(),
            total_distance: 4000.0,
            points,
        };
        engine.store_signature(id, &signature).unwrap();
    }
    let (groups, _) = recompute_and_save_groups(
        &engine.db,
        crate::persistence::engine_install(),
        &MatchConfig::default(),
        &crate::persistence::regroup::HeldCatalogue {
            groups: &[],
            generation: engine.group_generation,
            moved_tracks: &HashSet::new(),
            reach: &engine.spatial_index,
        },
    );
    let numbered: u32 = engine
        .db
        .query_row("SELECT COUNT(*) FROM route_numbers", [], |row| row.get(0))
        .unwrap();
    assert_eq!(numbered as usize, groups.len());
    assert!(!groups.is_empty());
}
