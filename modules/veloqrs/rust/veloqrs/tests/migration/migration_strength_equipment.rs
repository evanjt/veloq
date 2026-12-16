//! Scenario: a library from before the athlete could store an equipment setup
//! is opened by this build, from the schema the first 0.4 release shipped.
//!
//! Expected behaviour: the upgrade keeps every row and reads no setup, and a
//! setup stored afterwards is still there when the library is opened again.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::strength_equipment::{read, replace};
use veloqrs::strength::loading::{Bar, BarKind, EquipmentSetup, FixedKind, FixedPiece, PlateStock};

const EQUIPMENT: [&str; 3] = [
    "strength_equipment_bars",
    "strength_equipment_plates",
    "strength_equipment_fixed",
];

const KEPT: [&str; 5] = [
    "activities",
    "activity_bodies",
    "gps_tracks",
    "activity_metrics",
    "exercise_sets",
];

#[test]
fn an_upgrade_from_0_4_0_keeps_every_row_and_starts_with_no_equipment() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    assert_eq!(release.user_version, 79);
    let before = {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
        KEPT.map(|table| row_count(&conn, table))
    };
    assert!(before[0].unwrap_or(0) > 0, "the fixture holds activities");

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open"));
    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(KEPT.map(|table| row_count(&conn, table)), before);
    assert_eq!(EQUIPMENT.map(|table| row_count(&conn, table)), [Some(0); 3]);
    assert_eq!(read(&conn).unwrap(), EquipmentSetup::default());

    let setup = EquipmentSetup {
        bars: vec![Bar {
            kind: BarKind::DumbbellHandle,
            weight_kg: 6.0,
            count: 2,
        }],
        plates: vec![PlateStock {
            weight_kg: 5.0,
            count: 8,
        }],
        fixed: vec![FixedPiece {
            kind: FixedKind::Kettlebell,
            weight_kg: 16.0,
            count: 1,
        }],
    };
    replace(&conn, &setup).unwrap();
    drop(conn);
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open again"));
    assert_eq!(read(&Connection::open(&path).unwrap()).unwrap(), setup);
}
