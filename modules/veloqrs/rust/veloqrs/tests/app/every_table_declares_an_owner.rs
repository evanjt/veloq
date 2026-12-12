//! Four delete lists and one backup each answered "what is record and what is
//! cache" on their own, so a table added next year is safe in one of them and
//! forgotten by the other three. `persistence::tables` is the single answer,
//! and this holds it to the schema the way `clear_wipes_every_table` holds the
//! logout delete: driven from `sqlite_master`, never from a hand-kept list.

use std::collections::BTreeSet;

use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::tables::{TableClass, declared_tables};

fn schema_tables() -> (TempDir, BTreeSet<String>) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("owners.db");
    PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let conn = Connection::open(&path).expect("second connection");
    let mut stmt = conn
        .prepare(
            "SELECT name FROM sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .expect("read schema");
    let names = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .expect("query")
        .map(|r| r.expect("name"))
        .collect();
    (dir, names)
}

#[test]
fn every_table_in_the_schema_declares_an_owner() {
    let (_dir, present) = schema_tables();
    assert!(present.len() > 20, "schema looks unmigrated: {present:?}");

    let declared: BTreeSet<String> = declared_tables()
        .iter()
        .map(|t| t.name.to_string())
        .collect();

    let undeclared: Vec<&String> = present.difference(&declared).collect();
    assert!(
        undeclared.is_empty(),
        "these tables say nothing about what they hold, so no delete list or \
         backup can decide about them: {undeclared:?}"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_declaration_names_no_table_the_schema_lost() {
    let (_dir, present) = schema_tables();
    let stale: Vec<&'static str> = declared_tables()
        .iter()
        .map(|t| t.name)
        .filter(|n| !present.contains(*n))
        .collect();
    assert!(
        stale.is_empty(),
        "declared but not in the schema, so a migration dropped them and the \
         declaration was not followed: {stale:?}"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_table_is_declared_twice() {
    let names: Vec<&'static str> = declared_tables().iter().map(|t| t.name).collect();
    let unique: BTreeSet<&'static str> = names.iter().copied().collect();
    assert_eq!(
        names.len(),
        unique.len(),
        "a table declared twice can be read as two different things"
    );
}

/// The logout delete keeps exactly what the declaration calls `Meta` or
/// `Device`. Without this the survivor list is a second, quieter declaration.
#[test]
fn only_meta_and_device_tables_survive_the_logout_delete() {
    let (_dir, present) = schema_tables();
    let path_dir = TempDir::new().expect("tempdir");
    let path = path_dir.path().join("clear.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine.set_setting("__a_setting", "kept").expect("setting");
    engine.clear().expect("clear");

    let conn = Connection::open(&path).expect("second connection");
    for name in &present {
        let count: i64 = conn
            .query_row(&format!("SELECT count(*) FROM \"{name}\""), [], |r| {
                r.get(0)
            })
            .unwrap_or(0);
        let class = veloqrs::persistence::tables::class_of(name)
            .unwrap_or_else(|| panic!("{name} declares no owner"));
        if count > 0 {
            assert!(
                class == TableClass::Meta || class == TableClass::Device,
                "{name} has rows after clear(), so it is not derived, mirror or record"
            );
        }
    }
}

/// A record table is the only kind whose loss is not recoverable, so the
/// classes must be spelled out rather than left to a reader of the delete
/// lists.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_class_is_used_and_the_record_set_is_named() {
    let record: Vec<&'static str> = declared_tables()
        .iter()
        .filter(|t| t.class == TableClass::Record)
        .map(|t| t.name)
        .collect();
    assert_eq!(
        record,
        vec![
            "heatmap_hidden_activities",
            "activity_edits",
            "activity_labels",
            "library_sources",
            "athlete_thresholds",
            "zone_settings",
            "saved_views",
            "exercise_set_corrections",
            "route_names",
            "route_numbers",
            "section_forced_matches",
            "section_history",
            "section_intents",
            "section_numbers",
            "section_pins",
            "strength_sessions",
            "strength_session_exercises",
            "strength_session_sets",
            "strength_session_groups",
            "strength_session_rests",
            "strength_session_heart_rate",
        ],
        "the record set changed, which changes what a backup has to carry"
    );

    for class in [
        TableClass::Mirror,
        TableClass::Record,
        TableClass::Identity,
        TableClass::Derived,
        TableClass::Meta,
        TableClass::Device,
    ] {
        assert!(
            declared_tables().iter().any(|t| t.class == class),
            "{class:?} is declared by nothing, so it is a class with no meaning"
        );
    }
}

/// A few tables hold rows that are not the athlete's own beside one decision apiece. A
/// consumer that treats them as purely derived throws that decision away, so
/// the declaration says so rather than leaving it to the reader.
#[test]
fn a_derived_table_holding_an_athlete_decision_says_so() {
    let mixed: Vec<(&'static str, &'static str)> = declared_tables()
        .iter()
        .filter_map(|t| t.record_part.map(|p| (t.name, p)))
        .collect();
    let names: Vec<&'static str> = mixed.iter().map(|(n, _)| *n).collect();
    assert_eq!(
        names,
        vec![
            "activity_matches",
            "recordings",
            "section_activities",
            "sections"
        ]
    );
    for (name, part) in mixed {
        assert!(
            !part.is_empty(),
            "{name} claims a record part and does not say what it is"
        );
    }
}

/// The tables `classify` calls `Record`, `Identity` or `Device` that name `activities` in
/// an `ON DELETE CASCADE` foreign key.
fn kept_tables_cascading_from_activities(
    conn: &Connection,
    classify: impl Fn(&str) -> Option<TableClass>,
) -> Vec<String> {
    let names: Vec<String> = conn
        .prepare(
            "SELECT name FROM sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .and_then(|mut s| {
            s.query_map([], |r| r.get::<_, String>(0))
                .map(|rows| rows.filter_map(Result::ok).collect())
        })
        .expect("read schema");
    names
        .into_iter()
        .filter(|name| {
            matches!(
                classify(name),
                Some(TableClass::Record | TableClass::Identity | TableClass::Device)
            )
        })
        .filter(|name| {
            conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_list(?1)
                   WHERE \"table\" = 'activities' AND on_delete = 'CASCADE')",
                [name],
                |r| r.get::<_, bool>(0),
            )
            .expect("foreign keys")
        })
        .collect()
}

/// A clear removes activities, so a record table cascading from `activities`
/// loses the athlete's rows through the foreign key, where no delete list and
/// no clear test would see it. The declaration says the table is kept; the
/// schema has to agree.
#[test]
fn no_record_or_device_table_cascades_from_activities() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("cascade.db");
    PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let conn = Connection::open(&path).expect("second connection");

    let cascading =
        kept_tables_cascading_from_activities(&conn, veloqrs::persistence::tables::class_of);

    assert!(
        cascading.is_empty(),
        "these are declared the athlete's or the device's, and deleting an \
         activity empties them: {cascading:?}"
    );
}

/// The check above passes vacuously on a schema that has no such table, so
/// it is shown to catch one.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_cascade_check_catches_a_record_table_that_cascades() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("cascade.db");
    PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let conn = Connection::open(&path).expect("second connection");
    conn.execute_batch(
        "CREATE TABLE athlete_notes (
             activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
             note TEXT NOT NULL
         );
         CREATE TABLE athlete_labels (
             activity_id TEXT NOT NULL REFERENCES activities(id),
             label TEXT NOT NULL
         );",
    )
    .expect("two new tables");

    let classify = |name: &str| match name {
        "athlete_notes" | "athlete_labels" => Some(TableClass::Record),
        other => veloqrs::persistence::tables::class_of(other),
    };

    assert_eq!(
        kept_tables_cascading_from_activities(&conn, classify),
        vec!["athlete_notes".to_string()]
    );
}

/// A table says what it feeds in the change feed, even when that is nothing, so
/// a table added next year cannot reach the library unread by the copies of it.
#[test]
fn every_table_says_what_it_feeds() {
    let silent: Vec<&'static str> = declared_tables()
        .iter()
        .filter(|t| t.feeds.is_none())
        .map(|t| t.name)
        .collect();
    assert!(
        silent.is_empty(),
        "these tables do not say which domains a write to them marks, `feeds_none` \
         included: {silent:?}"
    );
}

/// The feed is kept by triggers on the tables that feed it. A table declared
/// with a domain and no trigger in the schema marks nothing, so a copy of the
/// library never learns of a write to it.
#[test]
fn every_feeding_table_has_its_triggers_in_the_schema() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("feeds.db");
    PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let conn = Connection::open(&path).expect("second connection");
    let triggers: BTreeSet<String> = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")
        .expect("read schema")
        .query_map([], |r| r.get::<_, String>(0))
        .expect("query")
        .map(|r| r.expect("name"))
        .collect();

    let mut missing = Vec::new();
    for table in declared_tables() {
        let feeds = table.feeds.unwrap_or(&[]);
        if feeds.is_empty() {
            continue;
        }
        for suffix in ["ai", "au", "ad"] {
            let name = format!("link_feed_{}_{suffix}", table.name);
            if !triggers.contains(&name) {
                missing.push(name);
            }
        }
    }
    assert!(
        missing.is_empty(),
        "declared as feeding a domain with no trigger in the schema; add a migration that \
         makes them: {missing:?}"
    );
}

/// A feed names the column that names the item. A column the table does not
/// have is a trigger that fails on the first write to the table.
#[test]
fn every_item_column_a_table_feeds_by_exists() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("columns.db");
    PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let conn = Connection::open(&path).expect("second connection");

    for table in declared_tables() {
        for feed in table.feeds.unwrap_or(&[]) {
            let Some(column) = feed.item else { continue };
            let found: i64 = conn
                .query_row(
                    "SELECT count(*) FROM pragma_table_info(?1) WHERE name = ?2",
                    [table.name, column],
                    |r| r.get(0),
                )
                .expect("columns");
            assert_eq!(found, 1, "{} has no column {column}", table.name);
        }
    }
}
