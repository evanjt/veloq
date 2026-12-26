//! Every row or value an upgrade changes on purpose, with the migration that
//! changes it and why.
//!
//! The upgrade checks hold that a release's library comes through with every
//! row and value it had. What this ledger names is what they set aside, and
//! nothing else is: a change missing from it fails the check that meets it,
//! naming the table. A new entry is a decision that the athlete loses nothing
//! by the change, and its reason says what makes that so.

use super::migration_support::{CarryLoss, row_count, tables_at};
use super::released_upgrades::{Snapshot, Table, text, text_cell};
use rusqlite::Connection;
use std::collections::BTreeMap;

/// One deliberate change an upgrade makes to a table.
pub struct Change {
    pub table: &'static str,
    pub kind: Kind,
    pub by: By,
    pub reason: &'static str,
}

/// What makes a change.
pub enum By {
    /// A file under `src/migrations/`.
    Migration(&'static str),
    /// A function of the engine's own, run as the file opens.
    Hook(&'static str),
}

pub enum Kind {
    /// Every row is derived from other tables and rebuilt by the engine, so
    /// its rows may change freely and it need hold none.
    Cache,
    /// The table is dropped.
    TableDropped,
    /// The rows whose `column` holds `value` are rewritten or removed.
    RowsRewritten {
        column: &'static str,
        value: &'static str,
    },
    /// The column is dropped and its values discarded.
    ColumnDropped(&'static str),
    /// A null in the column may be filled. Every value it held stays.
    Filled(&'static str),
    /// The column is dropped and each value is held on a row of another table.
    Moved(Moved),
    /// Values that move by a rule no column pair can state. `held` names each
    /// value of the table's rows that the upgraded snapshot holds nowhere it
    /// went; `columns` and `rows` are what the comparison then sets aside.
    Rehomed {
        columns: &'static [&'static str],
        rows: Option<(&'static str, &'static str)>,
        held: fn(&Table, &Snapshot) -> Vec<String>,
    },
}

/// A column whose values moved to another table: each non-null value of
/// `column` must sit in `to_column` of a row of `to_table` whose `to_key`
/// holds the row's `key`, and whose columns in `with` hold the given text.
pub struct Moved {
    pub column: &'static str,
    pub key: &'static str,
    pub to_table: &'static str,
    pub to_column: &'static str,
    pub to_key: &'static str,
    pub with: &'static [(&'static str, &'static str)],
}

impl Moved {
    /// Each value of the moved column held nowhere it went.
    pub fn lost(&self, table: &str, was: &Table, after: &Snapshot) -> Vec<String> {
        let mut lost = Vec::new();
        let target = after.get(self.to_table);
        for row in &was.rows {
            let (Some(value), Some(key)) = (was.cell(row, self.column), was.cell(row, self.key))
            else {
                continue;
            };
            if value == "Null" {
                continue;
            }
            let held = target.is_some_and(|to| {
                to.rows.iter().any(|kept| {
                    to.cell(kept, self.to_key) == Some(key)
                        && to.cell(kept, self.to_column) == Some(value)
                        && self
                            .with
                            .iter()
                            .all(|(column, want)| to.cell(kept, column) == Some(&text_cell(want)))
                })
            });
            if !held {
                lost.push(format!(
                    "{table}.{}: {value} of {key} is held by no {} row",
                    self.column, self.to_table
                ));
            }
        }
        lost
    }
}

/// The upload columns of a recording, each held on its ride's `ride_uploads`
/// row to intervals.icu. The ones `recording_upload_lost` reads back by value.
const RECORDING_UPLOAD_COLUMNS: &[&str] = &[
    "upload_status",
    "retry_count",
    "last_attempt_at",
    "last_error",
    "intervals_activity_id",
    "engine_reconciled",
    "rpe_sent",
    "upload_in_doubt",
];

/// Each recording whose ride holds no upload row to intervals.icu, and each
/// state or upstream id that no upload row of its ride and account holds.
fn recording_upload_lost(was: &Table, after: &Snapshot) -> Vec<String> {
    let mut lost = Vec::new();
    let Some(uploads) = after.get("ride_uploads") else {
        return vec!["recordings: ride_uploads is gone".to_string()];
    };
    for row in &was.rows {
        let (Some(id), Some(engine), Some(account)) = (
            was.cell(row, "id"),
            was.cell(row, "engine_activity_id"),
            was.cell(row, "athlete_id"),
        ) else {
            continue;
        };
        let id = text(id).expect("a text key");
        // A recording never linked to a ride is held under the key the
        // migration gives it.
        let ride = text(engine)
            .map(str::to_owned)
            .unwrap_or_else(|| format!("local-recording-{id}"));
        let account = text(account).unwrap_or_default();
        let of_ride: Vec<&Vec<String>> = uploads
            .rows
            .iter()
            .filter(|r| {
                uploads.cell(r, "activity_id").and_then(text) == Some(ride.as_str())
                    && uploads.cell(r, "target").and_then(text) == Some("intervals")
            })
            .collect();
        if of_ride.is_empty() {
            lost.push(format!("recordings.{id}: no upload row for {ride}"));
            continue;
        }
        for (column, held_in) in [
            ("upload_status", "state"),
            ("intervals_activity_id", "upstream_ref"),
        ] {
            let Some(value) = was.cell(row, column).and_then(text) else {
                continue;
            };
            let found = of_ride.iter().any(|r| {
                uploads.cell(r, "account_ref").and_then(text) == Some(account)
                    && uploads.cell(r, held_in).and_then(text) == Some(value)
            });
            if !found {
                lost.push(format!(
                    "recordings.{column}: {value} of {id} is held by no upload row"
                ));
            }
        }
    }
    lost
}

/// The settings key a release stamped with the library's athlete.
const ATHLETE_STAMP: &str = "__athlete_id";

/// The athlete stamp held nowhere it moved to: a demo stamp becomes the demo
/// marker, an account becomes the intervals source's account.
fn athlete_stamp_lost(was: &Table, after: &Snapshot) -> Vec<String> {
    let mut lost = Vec::new();
    for row in &was.rows {
        if was.cell(row, "key").and_then(text) != Some(ATHLETE_STAMP) {
            continue;
        }
        let value = was
            .cell(row, "value")
            .and_then(text)
            .unwrap_or_default()
            .trim();
        let held = if value.is_empty() {
            true
        } else if value == "demo" {
            after.get("settings").is_some_and(|t| {
                t.rows.iter().any(|r| {
                    t.cell(r, "key").and_then(text) == Some("__demo_library")
                        && t.cell(r, "value").and_then(text) == Some("1")
                })
            })
        } else {
            after.get("library_sources").is_some_and(|t| {
                t.rows.iter().any(|r| {
                    t.cell(r, "kind").and_then(text) == Some("intervals")
                        && t.cell(r, "account_ref").and_then(text) == Some(value)
                })
            })
        };
        if !held {
            lost.push(format!(
                "settings.{ATHLETE_STAMP}: {value} is held by no source and no marker"
            ));
        }
    }
    lost
}

/// The word a section label carries before its number, as the 0.3.x builds
/// minted it.
const SECTION_LABEL_WORD: &str = "Section ";

/// A section name that is only the label a build minted, as its number.
fn label_number(name: &str) -> Option<&str> {
    name.strip_prefix(SECTION_LABEL_WORD)
        .filter(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// Each section name the upgraded snapshot no longer holds: a minted label is
/// held as the section's number, and any other name on the section itself.
/// Each plan line that named a saved lift and now holds neither a copy made
/// from that lift nor words of its own.
fn saved_lift_lost(was: &Table, after: &Snapshot) -> Vec<String> {
    let (Some(lines), Some(workouts)) = (after.get("week_plan_lines"), after.get("plan_workouts"))
    else {
        return vec!["week_plan_lines: the lines or their workouts are gone".to_string()];
    };
    let mut lost = Vec::new();
    for row in &was.rows {
        let (Some(id), Some(saved)) = (was.cell(row, "id"), was.cell(row, "saved_workout_id"))
        else {
            continue;
        };
        if saved == "Null" {
            continue;
        }
        let Some(line) = lines.rows.iter().find(|r| lines.cell(r, "id") == Some(id)) else {
            lost.push(format!("week_plan_lines: {id} is gone"));
            continue;
        };
        let copied = lines.cell(line, "workout_id").is_some_and(|workout| {
            workouts.rows.iter().any(|w| {
                workouts.cell(w, "id") == Some(workout)
                    && workouts.cell(w, "from_workout_id") == Some(saved)
            })
        });
        let worded = lines
            .cell(line, "text")
            .and_then(text)
            .is_some_and(|words| !words.trim().is_empty());
        if !copied && !worded {
            lost.push(format!("week_plan_lines: {id} lost {saved}"));
        }
    }
    lost
}

fn section_name_lost(was: &Table, after: &Snapshot) -> Vec<String> {
    let mut lost = Vec::new();
    let (Some(sections), Some(numbers)) = (after.get("sections"), after.get("section_numbers"))
    else {
        return vec!["sections: the sections or their numbers are gone".to_string()];
    };
    for row in &was.rows {
        let (Some(id), Some(name)) = (was.cell(row, "id"), was.cell(row, "name")) else {
            continue;
        };
        let named = |cell: &str| {
            sections.rows.iter().any(|r| {
                sections.cell(r, "id") == Some(id) && sections.cell(r, "name") == Some(cell)
            })
        };
        // A released label holds its own number while that is free, and
        // otherwise the section is numbered like any other.
        let held = match text(name).and_then(label_number) {
            Some(number) => {
                let number = format!("Integer({number})");
                let holder = numbers
                    .rows
                    .iter()
                    .find(|r| numbers.cell(r, "number") == Some(number.as_str()))
                    .and_then(|r| numbers.cell(r, "section_id"));
                let numbered = numbers
                    .rows
                    .iter()
                    .any(|r| numbers.cell(r, "section_id") == Some(id));
                // Free, the number would be this section's.
                numbered && holder.is_some()
            }
            None => named(name),
        };
        if !held {
            lost.push(format!("sections.name: {name} of {id} is held nowhere"));
        }
    }
    lost
}

pub const CHANGES: &[Change] = &[
    Change {
        table: "processed_activities",
        kind: Kind::Cache,
        by: By::Migration("012_v030.sql"),
        reason: "the set of rides section detection has read, emptied so each is read again with the new lap splitting",
    },
    Change {
        table: "activity_heatmap",
        kind: Kind::Cache,
        by: By::Migration("042_rebuild_activity_heatmap.sql"),
        reason: "the calendar rows are drawn from activity_metrics and are drawn again for every day",
    },
    Change {
        table: "section_catalogue_archive",
        kind: Kind::TableDropped,
        by: By::Migration("054_catalogue_archive_in_ledger.sql"),
        reason: "the archive is replaced by the ledger of the section catalogue, which holds what it archived",
    },
    Change {
        table: "section_catalogue_archive_members",
        kind: Kind::TableDropped,
        by: By::Migration("054_catalogue_archive_in_ledger.sql"),
        reason: "the archive's members go with the archive",
    },
    Change {
        table: "section_visible_count",
        kind: Kind::TableDropped,
        by: By::Migration("066_route_list_counts.sql"),
        reason: "a count read from the section rows, replaced by the list counts table",
    },
    Change {
        table: "activity_climb_bests",
        kind: Kind::Cache,
        by: By::Migration("m20261011_133214_climb_bests_remeasure.sql"),
        reason: "every climb best is measured from the ride's stream and is measured again for each activity left without one",
    },
    Change {
        table: "geocoded_places",
        kind: Kind::TableDropped,
        by: By::Migration("m20261018_165153_drop_geocoding.sql"),
        reason: "a place name an outside service answered, never typed by the athlete",
    },
    Change {
        table: "geocoded_names",
        kind: Kind::TableDropped,
        by: By::Migration("m20261018_165153_drop_geocoding.sql"),
        reason: "a name an outside service answered, kept apart from the names the athlete typed",
    },
    Change {
        table: "activity_climb_bests",
        kind: Kind::Cache,
        by: By::Migration("m20261109_160800_climb_bests_spike_remeasure.sql"),
        reason: "every climb best is measured from the ride's stream and is measured again for each activity left without one",
    },
    Change {
        table: "activity_climb_bests",
        kind: Kind::Cache,
        by: By::Migration("m20261216_043242_recorded_elevation.sql"),
        reason: "every climb best is measured from the ride's stream and is measured again for each activity left without one",
    },
    Change {
        table: "link_marks",
        kind: Kind::Cache,
        by: By::Migration("m20261216_043242_recorded_elevation.sql"),
        reason: "a mark is a trigger's note that a row changed, and clearing the climb bests marks each of them",
    },
    Change {
        table: "link_marks",
        kind: Kind::Cache,
        by: By::Hook("fill_calendar_columns"),
        reason: "a mark is a trigger's note that a row changed, and reading each received calendar event into its typed columns marks it",
    },
    Change {
        table: "activity_climb_bests",
        kind: Kind::Cache,
        by: By::Migration("m20261220_162948_climb_bests_family.sql"),
        reason: "every climb best is measured from the ride's stream and is measured again for each activity left without one",
    },
    Change {
        table: "section_rank_measures",
        kind: Kind::RowsRewritten {
            column: "section_id",
            value: "a section no row of sections holds",
        },
        by: By::Migration("m20261220_172854_rank_measure_orphans.sql"),
        reason: "a measure whose section is gone ranks nothing",
    },
    Change {
        table: "activities",
        kind: Kind::Moved(Moved {
            column: "intervals_id",
            key: "id",
            to_table: "ride_sources",
            to_column: "upstream_ref",
            to_key: "activity_id",
            with: &[("kind", "intervals")],
        }),
        by: By::Migration("m20261214_110000_drop_intervals_id_columns.sql"),
        reason: "a ride's intervals.icu id is the held intervals source of its key",
    },
    Change {
        table: "activity_bodies",
        kind: Kind::Moved(Moved {
            column: "intervals_id",
            key: "activity_id",
            to_table: "ride_sources",
            to_column: "upstream_ref",
            to_key: "activity_id",
            with: &[("kind", "intervals")],
        }),
        by: By::Migration("m20261214_110000_drop_intervals_id_columns.sql"),
        reason: "a body's intervals.icu id is the held intervals source of its ride",
    },
    Change {
        table: "recordings",
        kind: Kind::Rehomed {
            columns: RECORDING_UPLOAD_COLUMNS,
            rows: None,
            held: recording_upload_lost,
        },
        by: By::Migration("m20261214_110001_ride_uploads.sql"),
        reason: "a recording's upload state is its ride's upload row to intervals.icu, \
                 one row for two recordings of one ride, the earlier one's",
    },
    Change {
        table: "settings",
        kind: Kind::Rehomed {
            columns: &[],
            rows: Some(("key", ATHLETE_STAMP)),
            held: athlete_stamp_lost,
        },
        by: By::Migration("m20261214_133833_athlete_stamp.sql"),
        reason: "the athlete stamp becomes the demo marker or the intervals source's account",
    },
    Change {
        table: "week_plan_lines",
        kind: Kind::Rehomed {
            columns: &["saved_workout_id"],
            rows: None,
            held: saved_lift_lost,
        },
        by: By::Hook("copy_saved_lifts_to_entries"),
        reason: "a line owns a copy of the saved lift it named, which keeps the lift's id; a \
                 line whose lift was already deleted keeps its words or its sport's name",
    },
    Change {
        table: "sections",
        kind: Kind::Rehomed {
            columns: &["name"],
            rows: None,
            held: section_name_lost,
        },
        by: By::Migration("047_section_numbers.sql"),
        reason: "a detected section's stored label becomes its number and the row is left \
                 unnamed, so it is shown under the label its number makes",
    },
    Change {
        table: "section_activities",
        kind: Kind::Filled("lap_time"),
        by: By::Migration("m20261220_172853_lap_backfill_owed.sql"),
        reason: "a lap with no time is owed the backfill, which times it from the ride's stream",
    },
    Change {
        table: "section_activities",
        kind: Kind::Filled("lap_pace"),
        by: By::Migration("m20261220_172853_lap_backfill_owed.sql"),
        reason: "the backfill that times a lap writes its pace beside the time",
    },
    Change {
        table: "activity_heatmap",
        kind: Kind::Cache,
        by: By::Migration("m20261212_004046_heatmap_daily_total.sql"),
        reason: "the calendar rows are drawn from activity_metrics, and a file from before the \
                 daily total is drawn again",
    },
    Change {
        table: "activity_climb_bests",
        kind: Kind::Cache,
        by: By::Migration("m20261220_162948_climb_bests_family.sql"),
        reason: "each best is measured from the ride's stored track, and rows stored before \
                 the family and shown columns are cleared so the backfill measures them again",
    },
    Change {
        table: "section_rank_dirty",
        kind: Kind::Cache,
        by: By::Hook("refresh_rank_inputs"),
        reason: "the marks queue the sections whose ranking inputs are owed, and the refresh \
                 that fills them clears the queue",
    },
    Change {
        table: "section_rank_dirty_activity",
        kind: Kind::Cache,
        by: By::Hook("refresh_rank_inputs"),
        reason: "the marks queue the activities whose ranking inputs are owed, and the refresh \
                 that fills them clears the queue",
    },
    Change {
        table: "section_list_counts",
        kind: Kind::Cache,
        by: By::Migration("066_route_list_counts.sql"),
        reason: "the counts are kept by triggers from the sections table, so a row that no \
                 section accounts for is not kept",
    },
    Change {
        table: "route_group_sizes",
        kind: Kind::Cache,
        by: By::Migration("066_route_list_counts.sql"),
        reason: "the sizes are kept by triggers from the route groups, so a row that no \
                 group accounts for is not kept",
    },
    Change {
        table: "route_members",
        kind: Kind::Cache,
        by: By::Migration("m20261224_031119_route_catalogue_figures.sql"),
        reason: "the members are kept by triggers from the route groups, so a row no group accounts for is not kept",
    },
    Change {
        table: "route_catalogue_figures",
        kind: Kind::Cache,
        by: By::Migration("m20261224_031119_route_catalogue_figures.sql"),
        reason: "the figures are kept by triggers from the routes, their matches and metrics, so a row no route accounts for is not kept",
    },
    Change {
        table: "route_counted_sports",
        kind: Kind::Cache,
        by: By::Migration("m20261224_031119_route_catalogue_figures.sql"),
        reason: "the sports are kept by triggers from the routes, their matches and metrics, so a row no route accounts for is not kept",
    },
    Change {
        table: "route_catalogue_figures",
        kind: Kind::Cache,
        by: By::Migration("m20261224_061306_routes_screen_lookups.sql"),
        reason: "the climb per kilometre is kept by triggers from each route's representative body, so a figure no body accounts for is not kept",
    },
    Change {
        table: "activity_sports",
        kind: Kind::Cache,
        by: By::Migration("m20261224_061306_routes_screen_lookups.sql"),
        reason: "each activity's sport is kept by triggers from the metrics, so a row no activity accounts for is not kept",
    },
    Change {
        table: "sport_activity_counts",
        kind: Kind::Cache,
        by: By::Migration("m20261224_061306_routes_screen_lookups.sql"),
        reason: "the counts are kept by triggers from each activity's sport, so a row no activity accounts for is not kept",
    },
    Change {
        table: "activity_indicators",
        kind: Kind::Cache,
        by: By::Hook("recompute_indicators_if_stale"),
        reason: "the badges are computed from the sections and their laps, and a file written \
                 under an older indicator version is computed again",
    },
    Change {
        table: "activity_metrics",
        kind: Kind::ColumnDropped("power_zone_times"),
        by: By::Migration("041_remove_unused_metrics_copies.sql"),
        reason: "a stored copy of the zone times that nothing reads",
    },
    Change {
        table: "activity_metrics",
        kind: Kind::ColumnDropped("hr_zone_times"),
        by: By::Migration("041_remove_unused_metrics_copies.sql"),
        reason: "a stored copy of the zone times that nothing reads",
    },
    Change {
        table: "ftp_history",
        kind: Kind::TableDropped,
        by: By::Migration("041_remove_unused_metrics_copies.sql"),
        reason: "a stored history that nothing reads",
    },
    Change {
        table: "activity_matches",
        kind: Kind::RowsRewritten {
            column: "direction",
            value: "reverse",
        },
        by: By::Migration("m20261224_082718_representative_direction_same.sql"),
        reason: "a route's chosen reference was stored as reverse, and the reference is its own route's same direction, so the row says so and keeps its match",
    },
    Change {
        table: "activity_matches",
        kind: Kind::RowsRewritten {
            column: "direction",
            value: "partial",
        },
        by: By::Migration("m20261224_082718_representative_direction_same.sql"),
        reason: "a route's chosen reference was stored as partial, and the reference is its own route's same direction, so the row says so and keeps its match",
    },
    Change {
        table: "schema_info",
        kind: Kind::RowsRewritten {
            column: "key",
            value: "schema_version",
        },
        by: By::Hook("init_schema"),
        reason: "the version the file is at, stamped once the pass ends",
    },
    Change {
        table: "schema_info",
        kind: Kind::RowsRewritten {
            column: "key",
            value: "last_migration",
        },
        by: By::Hook("init_schema"),
        reason: "the time of the last schema pass",
    },
    Change {
        table: "schema_info",
        kind: Kind::RowsRewritten {
            column: "key",
            value: "indicator_version",
        },
        by: By::Hook("recompute_indicators_if_stale"),
        reason: "the indicator version the badges were computed under",
    },
];

/// What any open of a current file may change, so a second open is held to
/// changing nothing else.
pub const EVERY_OPEN: &[Change] = &[
    Change {
        table: "schema_info",
        kind: Kind::RowsRewritten {
            column: "key",
            value: "last_migration",
        },
        by: By::Hook("init_schema"),
        reason: "every open stamps the time of its schema pass, a pass that applied nothing too",
    },
    Change {
        table: "schema_info",
        kind: Kind::RowsRewritten {
            column: "key",
            value: "pre_upgrade_copy",
        },
        by: By::Hook("release"),
        reason: "an open with nothing to migrate forgets the copy the upgrade took once the \
                 detector cutover no longer owes it",
    },
];

/// Each migration's file name, in the order the chain applies them, read from
/// the list the engine compiles in.
pub fn migration_names() -> Vec<&'static str> {
    veloqrs::PersistentEngine::migration_names()
}

/// Whether the ledger names what a carry loss reports, its table and column,
/// as changed by the migration at its position, counted from 1, or by a hook
/// that ran at that step.
pub fn names_carry_loss(loss: &CarryLoss) -> bool {
    let (table, column) = (loss.table.as_str(), loss.column.as_deref());
    let names = migration_names();
    let Some(file) = names.get(loss.migration.wrapping_sub(1)) else {
        return false;
    };
    CHANGES.iter().any(|change| {
        let by = match change.by {
            By::Migration(name) => name == *file,
            By::Hook(name) => loss.hooks.contains(&name),
        };
        by && change.table == table
            && match (&change.kind, column) {
                (Kind::Cache | Kind::TableDropped, _) => true,
                (Kind::RowsRewritten { .. }, None) => true,
                (Kind::ColumnDropped(named) | Kind::Filled(named), Some(column)) => {
                    *named == column
                }
                (Kind::Moved(moved), Some(column)) => moved.column == column,
                (Kind::Rehomed { columns, .. }, Some(column)) => columns.contains(&column),
                _ => false,
            }
    })
}

/// The tables the ledger names as caches, which an upgrade may clear.
pub fn cache_tables() -> Vec<&'static str> {
    CHANGES
        .iter()
        .filter(|change| matches!(change.kind, Kind::Cache))
        .map(|change| change.table)
        .collect()
}

/// The rows each table holds, for a check that an upgrade kept every row:
/// a cache table is left out, since the upgrade may clear it and the engine
/// builds it again.
pub fn kept_row_counts(conn: &Connection) -> BTreeMap<String, i64> {
    let caches = cache_tables();
    tables_at(conn)
        .into_iter()
        .filter(|table| !caches.contains(&table.as_str()))
        .map(|table| {
            let count = row_count(conn, &table).expect("count");
            (table, count)
        })
        .collect()
}
