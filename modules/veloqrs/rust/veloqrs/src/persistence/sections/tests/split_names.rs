//! A split child with no name of its own reads as "{parent's shown name} / N"
//! when its parent shows a typed name, N being its part along the parent's
//! line. The name is composed at read and never stored, nests through further
//! splits, and counts as a shown name when another section is renamed.

use rusqlite::params;

use crate::persistence::PersistentEngine;

fn insert_row(engine: &PersistentEngine, id: &str, section_type: &str, name: Option<&str>) {
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                   distance_meters, is_user_defined)
             VALUES (?, ?, ?, 'Ride', '[]', 100.0, ?)",
            params![id, section_type, name, section_type == "custom"],
        )
        .unwrap();
}

fn birth(engine: &PersistentEngine, child: &str, parent: &str, line_order: u32) {
    let details = serde_json::json!({
        "split_from": parent,
        "discriminator": "2",
        "line_order": line_order,
    });
    engine
        .db
        .execute(
            "INSERT INTO section_history (section_id, at, kind, details)
             VALUES (?1, '2026-01-01T00:00:00Z', 'formed', ?2)",
            params![child, details.to_string()],
        )
        .unwrap();
}

/// Scenario: the read pool is bound to the athlete's library, whose own split
/// child has filled the pooled reads' cache, and a pooled read runs on an
/// engine opened apart from it, in memory or on another file.
///
/// Expected behaviour: the read answers from its own database's rows, so its
/// split children are named after their own parent.
#[test]
fn a_pooled_read_on_another_database_is_not_served_the_bound_librarys_lineage() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let bound_path = dir.path().join("bound.db");
    let bound_path = bound_path.to_str().expect("utf-8");
    let bound = PersistentEngine::new(bound_path).expect("bound library");
    insert_row(&bound, "ridge", "custom", Some("Ridge Road"));
    insert_row(&bound, "spur", "auto", None);
    birth(&bound, "spur", "ridge", 1);
    crate::persistence::read_pool::bind(bound_path);
    let filled = crate::persistence::sections::named::pooled::overlay_names(&bound.db);
    assert_eq!(filled["spur"], "Ridge Road / 1");

    let other_path = dir.path().join("other.db");
    let others = [
        PersistentEngine::in_memory().expect("in memory"),
        PersistentEngine::new(other_path.to_str().expect("utf-8")).expect("other file"),
    ];
    for other in &others {
        insert_row(other, "summit", "custom", Some("Harbour Climb"));
        insert_row(other, "lower", "auto", None);
        birth(other, "lower", "summit", 1);
        let names = crate::persistence::sections::named::pooled::overlay_names(&other.db);
        assert_eq!(
            names.get("lower").map(String::as_str),
            Some("Harbour Climb / 1"),
            "the read was served the bound library's lineage"
        );
    }
    crate::persistence::read_pool::close();
}
