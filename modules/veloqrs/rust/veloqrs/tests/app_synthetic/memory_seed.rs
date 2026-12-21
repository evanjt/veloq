//! Scenario: a test seeds a memory engine by SQL. A second connection to
//! `:memory:` opens an empty database of its own, so the seed has to go
//! through the engine's own connection.
//!
//! Expected behaviour: rows written through the raw accessor are read back
//! through the engine.

use veloqrs::PersistentEngine;

#[test]
fn rows_seeded_through_the_raw_connection_are_read_by_the_engine() {
    let engine = PersistentEngine::in_memory().expect("memory engine");
    engine
        .raw_connection()
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                      start_date, name, distance_meters, duration_secs)
             VALUES ('seeded', 'Ride', 46.0, 46.1, 7.0, 7.1, 1700000000, 'Seeded', 1000.0, 300)",
            [],
        )
        .expect("seed activity");

    let conn = engine.raw_connection();
    conn.execute(
        "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                               distance_meters, disabled, version)
         VALUES ('s1', 'auto', 'Seeded Climb', 'Ride', '[]', 800.0, 0, 1)",
        [],
    )
    .expect("seed section");
    conn.execute(
        "INSERT INTO section_activities (section_id, activity_id, direction, start_index,
                                         end_index, distance_meters, lap_time, lap_pace, excluded)
         VALUES ('s1', 'seeded', 'same', 0, 0, 800.0, 240.0, 3.3, 0)",
        [],
    )
    .expect("seed traversal");

    let encounters = engine.get_activity_section_encounters("seeded");
    assert_eq!(encounters.len(), 1);
}
