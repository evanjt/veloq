use super::*;

/// Scenario: days whose total moving time sits on and either side of each
/// bracket bound, one made of two sessions.
///
/// Expected behaviour: a day's level is the bracket of its total, a bound
/// itself belonging to the lower level, and the row carries the total.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_heatmap_level_brackets_the_days_total_at_every_bound() {
    let mut conn = Connection::open_in_memory().unwrap();
    let scripts = PersistentEngine::migration_scripts();
    Migrations::new(scripts.iter().copied().map(M::up).collect())
        .to_latest(&mut conn)
        .unwrap();
    let days: [(&[i64], i64); 10] = [
        (&[0], 0),
        (&[1], 1),
        (&[2_700], 1),
        (&[1_350, 1_351], 2),
        (&[5_400], 2),
        (&[5_401], 3),
        (&[9_000], 3),
        (&[4_500, 4_501], 4),
        (&[9_001], 4),
        (&[30_000], 4),
    ];
    for (day, (sessions, _)) in days.iter().enumerate() {
        for (n, moving) in sessions.iter().enumerate() {
            conn.execute(
                "INSERT INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time,
                  elevation_gain, sport_type)
                 VALUES (?1, 'Ride', ?2, 1000, ?3, ?3, 0, 'Ride')",
                params![
                    format!("d{day}s{n}"),
                    1_704_067_200_i64 + day as i64 * 86_400 + n as i64 * 3_600,
                    moving
                ],
            )
            .unwrap();
        }
    }

    recompute_all_heatmap(&conn).unwrap();

    let rows: Vec<(i64, i64, i64)> = conn
        .prepare(
            "SELECT intensity, total_duration, activity_count FROM activity_heatmap ORDER BY date",
        )
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let expected: Vec<(i64, i64, i64)> = days
        .iter()
        .map(|(sessions, level)| (*level, sessions.iter().sum(), sessions.len() as i64))
        .collect();
    assert_eq!(rows, expected);
}

fn legacy_row(conn: &Connection, id: &str, lat: f64, flags: &str) {
    let polyline: Vec<tracematch::GpsPoint> = (0..20)
        .map(|i| tracematch::GpsPoint::new(lat + i as f64 * 0.0005, 7.0))
        .collect();
    conn.execute(
        "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
         VALUES (?, 'auto', 'Ride', ?, 900.0)",
        params![id, serde_json::to_string(&polyline).unwrap()],
    )
    .unwrap();
    if !flags.is_empty() {
        conn.execute(
            &format!("UPDATE sections SET {flags} WHERE id = ?"),
            params![id],
        )
        .unwrap();
    }
}

fn suppression_intents(conn: &Connection) -> Vec<(String, String)> {
    conn.prepare("SELECT id, kind FROM section_intents WHERE kind != 'named' ORDER BY id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// Scenario: a 0.3.x library hid a section with `disabled = 1` and replaced
/// another through `superseded_by`; neither wrote an intent, and the cold
/// detect at the cutover would otherwise re-emit the ground under a new id.
#[test]
fn legacy_disabled_and_superseded_rows_gain_a_disabled_intent_once() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    legacy_row(conn, "hidden", 46.0, "disabled = 1");
    legacy_row(conn, "successor", 46.1, "");
    legacy_row(conn, "replaced", 46.2, "superseded_by = 'successor'");
    legacy_row(conn, "shown", 46.3, "");
    conn.execute(
        "DELETE FROM schema_info WHERE key = 'legacy_suppression_backfill_done'",
        [],
    )
    .unwrap();

    PersistentEngine::ensure_section_intents_named_shape(conn).unwrap();

    let expected = vec![
        ("hidden".to_string(), "disabled".to_string()),
        ("replaced".to_string(), "disabled".to_string()),
    ];
    assert_eq!(suppression_intents(conn), expected);
    let (footprint, json): (Vec<u8>, Option<String>) = conn
        .query_row(
            "SELECT polyline_blob, polyline_json FROM section_intents WHERE id = 'hidden'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    let points = crate::persistence::codec::deserialize_points(&footprint).unwrap();
    assert_eq!(points.len(), 20);
    assert_eq!(json, None);

    // Enabling clears the intent; a second open must not bring it back.
    conn.execute("UPDATE sections SET disabled = 0 WHERE id = 'hidden'", [])
        .unwrap();
    engine.clear_section_intent("hidden").expect("clear");
    PersistentEngine::ensure_section_intents_named_shape(conn).unwrap();
    assert_eq!(
        suppression_intents(conn),
        vec![("replaced".to_string(), "disabled".to_string())]
    );
}

/// Scenario: a library upgraded while rides sit at every point in the queue:
/// one uploading when the app last closed, one pending after a failed attempt,
/// one never tried, one parked after attempts, and one uploaded.
/// Expected behaviour: each ride an attempt may already have reached the
/// server with is in doubt, so its next attempt looks for it first, and the
/// never-tried and uploaded rides are not.
#[test]
fn an_upgrade_puts_every_ride_an_attempt_may_have_reached_in_doubt() {
    let mut conn = Connection::open_in_memory().unwrap();
    let scripts = PersistentEngine::migration_scripts();
    let doubt = scripts
        .iter()
        .position(|sql| sql.contains("ADD COLUMN upload_in_doubt"))
        .expect("the migration adding the mark");
    Migrations::new(scripts[..doubt].iter().copied().map(M::up).collect())
        .to_latest(&mut conn)
        .unwrap();
    for (id, status, last_attempt) in [
        ("stranded", "uploading", None),
        ("retrying", "pending", Some(1_000i64)),
        ("fresh", "pending", None),
        ("parked", "failed", Some(2_000)),
        ("landed", "uploaded", Some(3_000)),
    ] {
        conn.execute(
            "INSERT INTO recordings (id, fit_path, activity_type, name, start_time,
                 duration_seconds, distance_meters, created_at, upload_status, last_attempt_at)
             VALUES (?1, '', 'Ride', 'Ride', 0, 60, 0, 0, ?2, ?3)",
            params![id, status, last_attempt],
        )
        .unwrap();
    }

    Migrations::new(scripts[..=doubt].iter().copied().map(M::up).collect())
        .to_latest(&mut conn)
        .unwrap();

    let mut stmt = conn
        .prepare("SELECT id FROM recordings WHERE upload_in_doubt = 1 ORDER BY id")
        .unwrap();
    let in_doubt: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(in_doubt, ["parked", "retrying", "stranded"]);
}

#[test]
fn a_library_made_at_an_earlier_schema_opens_at_the_current_one() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("earlier.db");
    {
        let conn = super::old_library::create_at_schema(&path, 57);
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 57);
    }

    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();

    let version: i64 = engine
        .db
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap();
    assert_eq!(version, i64::from(PersistentEngine::SCHEMA_VERSION));
}
