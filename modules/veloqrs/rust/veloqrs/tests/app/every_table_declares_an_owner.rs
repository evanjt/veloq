//! Four delete lists and one backup each answered "what is record and what is
//! cache" on their own, so a table added next year is safe in one of them and
//! forgotten by the other three. `persistence::tables` is the single answer,
//! and this holds it to the schema the way `clear_wipes_every_table` holds the
//! logout delete: driven from `sqlite_master`, never from a hand-kept list.

use std::collections::BTreeSet;

use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::tables::{
    BackupScope, Scoping, TableClass, declared_tables, record_columns_of, record_rows_of,
    scoping_of,
};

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
            "manual_entries",
            "heatmap_hidden_activities",
            "activity_edits",
            "activity_labels",
            "library_sources",
            "athlete_thresholds",
            "profile_values",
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
            "strength_equipment_bars",
            "strength_equipment_plates",
            "strength_equipment_fixed",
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
            "route_groups",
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

#[test]
fn every_record_and_mirror_table_declares_a_backup_scope() {
    let carried: BTreeSet<&str> = BackupScope::ALL
        .into_iter()
        .flat_map(record_rows_of)
        .map(|(table, _)| table)
        .collect();
    for table in declared_tables() {
        let declares = scoping_of(table.name).is_some();
        let carries = carried.contains(table.name);
        match table.class {
            TableClass::Record | TableClass::Mirror => assert!(
                declares,
                "{} is {:?} and says no backup scope",
                table.name, table.class
            ),
            TableClass::Derived | TableClass::Identity | TableClass::Meta | TableClass::Device => {
                assert_eq!(
                    declares, carries,
                    "{} ({:?}) declares a scope only for the record part a backup names",
                    table.name, table.class
                );
            }
        }
    }
    for table in carried {
        assert!(
            scoping_of(table).is_some(),
            "{table} is carried without a scope"
        );
    }
}

/// A scope a table declares is held by an object that carries it: a table
/// declared for the metadata scope is one the record backup names, so a table
/// can never say a backup carries it while no object does.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_metadata_scoped_table_is_named_by_the_record_backup() {
    let carried: BTreeSet<&str> = record_rows_of(BackupScope::Metadata)
        .into_iter()
        .map(|(table, _)| table)
        .collect();
    for table in declared_tables() {
        let holds_metadata = match scoping_of(table.name) {
            Some(Scoping::Whole(scope)) => *scope == BackupScope::Metadata,
            Some(Scoping::Split(parts)) => parts.iter().any(|(s, _)| *s == BackupScope::Metadata),
            Some(Scoping::Columns { parts, .. }) => {
                parts.iter().any(|(s, _)| *s == BackupScope::Metadata)
            }
            None => false,
        };
        assert!(
            !holds_metadata || carried.contains(table.name),
            "{} declares the metadata scope and no record backup object carries it",
            table.name
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_split_table_names_a_condition_for_each_scope_once() {
    for table in declared_tables() {
        if let Some(Scoping::Split(parts)) = scoping_of(table.name) {
            let scopes: BTreeSet<BackupScope> = parts.iter().map(|(s, _)| *s).collect();
            assert_eq!(scopes.len(), parts.len(), "{} repeats a scope", table.name);
        }
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_metadata_scope_carries_no_body_or_heart_rate_measurement() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("scopes.db");
    PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let conn = Connection::open(&path).expect("second connection");
    conn.execute_batch(
        "INSERT INTO strength_sessions (id, kind, name, created_at) VALUES
             ('rec', 'finished', 'Legs', 1), ('plan', 'saved', 'Push day', 2);
         INSERT INTO strength_session_exercises (session_id, position, exercise_category)
             VALUES ('rec', 0, 1), ('plan', 0, 1);
         INSERT INTO strength_session_heart_rate (session_id, at, bpm) VALUES ('rec', 10, 120);
         INSERT INTO athlete_thresholds (sport_key, field, value, effective_from, set_at) VALUES
             ('Ride', 'ftp', 250, NULL, 1),
             ('', 'weight_kg', 70, NULL, 1),
             ('', 'resting_hr', 48, NULL, 1);",
    )
    .expect("seed");

    let count = |scope: BackupScope, table: &str| -> i64 {
        record_rows_of(scope)
            .into_iter()
            .filter(|(t, _)| *t == table)
            .map(|(t, filter)| {
                conn.query_row(
                    &format!("SELECT count(*) FROM {t} WHERE {filter}"),
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .expect("filter runs")
            })
            .sum()
    };

    assert_eq!(
        count(BackupScope::Metadata, "strength_session_heart_rate"),
        0
    );
    assert_eq!(
        count(BackupScope::Activity, "strength_session_heart_rate"),
        1
    );
    assert_eq!(count(BackupScope::Metadata, "athlete_thresholds"), 1);
    assert_eq!(count(BackupScope::Wellness, "athlete_thresholds"), 2);
    assert_eq!(count(BackupScope::Metadata, "strength_sessions"), 1);
    assert_eq!(count(BackupScope::Activity, "strength_sessions"), 1);
    assert_eq!(
        count(BackupScope::Metadata, "strength_session_exercises"),
        1
    );
    assert_eq!(
        count(BackupScope::Activity, "strength_session_exercises"),
        1
    );
}

/// Scenario: a recorded ride's figures and a manual entry's body are measured
/// during an activity, so a metadata-only backup must not name them.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_recording_splits_its_measured_columns_from_its_athlete_written_ones() {
    let columns =
        |scope| record_columns_of("recordings", scope).expect("recordings split by column");
    let metadata = columns(BackupScope::Metadata);
    let activity = columns(BackupScope::Activity);

    for measured in [
        "duration_seconds",
        "distance_meters",
        "elevation_gain",
        "avg_heartrate",
        "manual_body",
    ] {
        assert!(!metadata.contains(&measured), "{measured} is in Metadata");
        assert!(
            activity.contains(&measured),
            "{measured} is not in Activity"
        );
    }
    for written in [
        "name",
        "notes",
        "rpe",
        "kind",
        "activity_type",
        "start_time",
        "paired_event_id",
        "upstream_ref",
        "state",
    ] {
        assert!(metadata.contains(&written), "{written} is not in Metadata");
    }
    for key in ["id", "athlete_id"] {
        assert!(
            metadata.contains(&key) && activity.contains(&key),
            "{key} keys both"
        );
    }
    assert!(
        metadata
            .iter()
            .filter(|c| !["id", "athlete_id"].contains(c))
            .all(|c| !activity.contains(c)),
        "a column is in both scopes"
    );
    assert_eq!(
        record_columns_of("recordings", BackupScope::Wellness),
        Some(vec![])
    );
    assert_eq!(record_columns_of("sections", BackupScope::Metadata), None);
}
