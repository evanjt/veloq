//! Scenario: a library from each shipped release holds rides intervals.icu
//! scored, rides whose figures Veloq worked out, a ride with no mark, a body
//! that is not JSON and figures that are not positive numbers, and is opened
//! by this build.
//!
//! Expected behaviour: the table the thresholds are now read from holds
//! exactly what a pass over the bodies of the scored rides read before the
//! upgrade, figure for figure and date for date, and still does once the
//! engine has opened the library and settled it.

use super::migration_support::*;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str = include_str!("../../src/migrations/m20261224_060246_served_thresholds.sql");

const PATHS: [&str; 3] = ["icu_ftp", "lthr", "athlete_max_hr"];

/// One figure a scored ride names: the ride, the body key, its sport, its
/// date and the figure.
type Served = (String, String, String, i64, f64);

fn migrate_to(conn: &mut Connection, upto: u32) {
    let scripts: Vec<M> = PersistentEngine::migration_scripts()[..upto as usize]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(scripts).to_latest(conn).expect("migrate");
}

/// What a pass over the bodies reads: every positive figure at each key on a
/// ride whose figures are marked intervals.icu's, under the sport its body
/// names. A body that is not JSON names nothing.
fn scanned(conn: &Connection) -> Vec<Served> {
    let mut out = Vec::new();
    for path in PATHS {
        let mut stmt = conn
            .prepare(
                "SELECT b.activity_id, json_extract(b.raw, '$.type'), b.date,
                        json_extract(b.raw, '$.' || ?1)
                 FROM ride_parts p
                 JOIN activity_bodies b ON b.activity_id = p.activity_id
                 WHERE p.part = 'figures' AND p.origin = 'intervals'
                   AND CASE WHEN json_valid(b.raw)
                            THEN json_type(b.raw, '$.type') = 'text'
                                 AND json_type(b.raw, '$.' || ?1) IN ('integer', 'real')
                                 AND json_extract(b.raw, '$.' || ?1) > 0
                            ELSE 0 END",
            )
            .expect("the scan");
        let rows = stmt
            .query_map([path], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    path.to_string(),
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, f64>(3)?,
                ))
            })
            .expect("read the scan")
            .collect::<Result<Vec<_>, _>>()
            .expect("read the scan");
        out.extend(rows);
    }
    out.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)));
    out
}

fn held(conn: &Connection) -> Vec<Served> {
    conn.prepare(
        "SELECT activity_id, field, sport, date, value FROM served_thresholds
         ORDER BY activity_id, field",
    )
    .expect("the table")
    .query_map([], |row| {
        Ok((
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            row.get(3)?,
            row.get(4)?,
        ))
    })
    .expect("read the table")
    .collect::<Result<_, _>>()
    .expect("read the table")
}

/// Store the rides the scenario names on the schema just before the table.
fn store_rides(conn: &Connection) {
    conn.execute_batch(
        r#"INSERT INTO activity_bodies (activity_id, date, raw) VALUES
             ('i60001', 1700000000,
              '{"id":"i60001","type":"Ride","icu_training_load":61,"icu_ftp":251,"lthr":166,"athlete_max_hr":189}'),
             ('i60002', 1700500000,
              '{"id":"i60002","type":"VirtualRide","icu_training_load":40,"icu_ftp":255.5,"athlete_max_hr":190}'),
             ('i60003', 1701000000,
              '{"id":"i60003","type":"Run","icu_training_load":70,"lthr":172,"athlete_max_hr":0}'),
             ('i60004', 1701500000,
              '{"id":"i60004","type":"Ride","icu_ftp":240,"icu_zone_times":[]}'),
             ('i60005', 1702000000,
              '{"id":"i60005","type":"Ride","icu_training_load":30,"icu_ftp":"fast","lthr":null}'),
             ('i60006', 1702500000, 'not json'),
             ('i60007', 1703000000,
              '{"id":"i60007","type":"Ride","icu_training_load":55,"icu_ftp":262}'),
             ('i60008', 1703500000,
              '{"id":"i60008","icu_training_load":55,"icu_ftp":270}');
           INSERT INTO ride_parts (activity_id, part, origin, stamped_at) VALUES
             ('i60001', 'figures', 'intervals', 1),
             ('i60002', 'figures', 'intervals', 1),
             ('i60003', 'figures', 'intervals', 1),
             ('i60004', 'figures', 'veloq', 1),
             ('i60005', 'figures', 'intervals', 1),
             ('i60006', 'figures', 'intervals', 1),
             ('i60008', 'figures', 'intervals', 1);"#,
    )
    .expect("the rides");
}

fn upgrade_keeps_what_the_scan_read(dir: &TempDir, release: &Release) {
    let path = dir.path().join("routes.db");
    let mut conn = match release.library {
        Some(dump) => {
            let conn = Connection::open(&path).expect("open fixture");
            replay_library(&conn, dump);
            conn
        }
        None => seed_at_version(&path, release.user_version),
    };
    migrate_to(&mut conn, version_before(SCRIPT));
    store_rides(&conn);
    let before = scanned(&conn);
    let ours: Vec<&str> = before
        .iter()
        .map(|row| row.0.as_str())
        .filter(|id| id.starts_with("i6000"))
        .collect();
    assert_eq!(
        ours,
        ["i60001", "i60001", "i60001", "i60002", "i60002", "i60003"],
        "{}: the scan reads the scored rides' positive figures and nothing else",
        release.name
    );

    migrate_to(&mut conn, latest_version());
    assert_eq!(held(&conn), before, "{}: after the migration", release.name);
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);
    let conn = Connection::open(&path).expect("reopen");
    assert_eq!(
        held(&conn),
        scanned(&conn),
        "{}: after the engine settled the library",
        release.name
    );
}

#[test]
fn an_upgrade_from_each_release_holds_the_figures_the_scored_rides_name() {
    let _serial_state = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().expect("tempdir");
        upgrade_keeps_what_the_scan_read(&dir, release);
    }
}
