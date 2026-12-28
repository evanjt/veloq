//! The scopes a backup carries, and which rows and columns of each table each scope holds.

use super::*;

/// What a backup scope holds. The athlete picks which of them a backup carries,
/// and wellness is never kept with the metadata.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum BackupScope {
    /// What the athlete decided about the library.
    Metadata,
    /// What was measured during an activity, or computed by a server from one.
    Activity,
    /// A measurement of the athlete's body or recovery taken outside an activity.
    Wellness,
}

impl BackupScope {
    /// The name a record carries for the scope.
    pub const fn name(self) -> &'static str {
        match self {
            BackupScope::Metadata => "metadata",
            BackupScope::Activity => "activity",
            BackupScope::Wellness => "wellness",
        }
    }

    /// Every scope, in the order a backup writes them.
    pub const ALL: [BackupScope; 3] = [
        BackupScope::Metadata,
        BackupScope::Activity,
        BackupScope::Wellness,
    ];
}

/// `BackupScope` on the wire. The order is the contract: append, never
/// reorder. The discriminants start at one so no member is falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiBackupScope {
    Metadata = 1,
    Activity = 2,
    Wellness = 3,
}

impl From<BackupScope> for FfiBackupScope {
    fn from(scope: BackupScope) -> Self {
        match scope {
            BackupScope::Metadata => FfiBackupScope::Metadata,
            BackupScope::Activity => FfiBackupScope::Activity,
            BackupScope::Wellness => FfiBackupScope::Wellness,
        }
    }
}

impl From<FfiBackupScope> for BackupScope {
    fn from(scope: FfiBackupScope) -> Self {
        match scope {
            FfiBackupScope::Metadata => BackupScope::Metadata,
            FfiBackupScope::Activity => BackupScope::Activity,
            FfiBackupScope::Wellness => BackupScope::Wellness,
        }
    }
}

/// Where the rows of one table go.
pub enum Scoping {
    /// Every row the backup carries from the table is in this scope.
    Whole(BackupScope),
    /// The rows divide: each entry is a scope and an SQL condition over the
    /// table's own columns that holds for the rows in it. The entries
    /// partition the table.
    Split(&'static [(BackupScope, &'static str)]),
    /// The rows stay whole and the columns divide: `keys` name the row and
    /// travel in every scope, and each part lists the other columns of one
    /// scope. A column the table's backup writes under a different name than
    /// its own (a manual entry's body) is listed by the name the record gives
    /// it.
    Columns {
        keys: &'static [&'static str],
        parts: &'static [(BackupScope, &'static [&'static str])],
    },
}

use BackupScope::{Activity, Metadata};

const SAVED_SESSION: &str = "session_id IN (SELECT id FROM strength_sessions WHERE kind = 'saved')";
const RECORDED_SESSION: &str =
    "session_id NOT IN (SELECT id FROM strength_sessions WHERE kind = 'saved')";

/// The scope of every `Record` and `Mirror` table and of each other table a
/// record backup names, in the order of `TABLES`.
static SCOPES: &[(&str, Scoping)] = &[
    ("activity_census", Scoping::Whole(Activity)),
    ("activities", Scoping::Whole(Activity)),
    ("activity_bodies", Scoping::Whole(Activity)),
    ("activity_streams", Scoping::Whole(Activity)),
    ("athlete_profile", Scoping::Whole(BackupScope::Wellness)),
    ("calendar_event_bodies", Scoping::Whole(Activity)),
    ("curve_bodies", Scoping::Whole(Activity)),
    ("exercise_sets", Scoping::Whole(Activity)),
    ("swim_lengths", Scoping::Whole(Activity)),
    ("ride_parts", Scoping::Whole(Activity)),
    ("pool_swims", Scoping::Whole(Activity)),
    ("eftp_changes", Scoping::Whole(Activity)),
    ("gps_tracks", Scoping::Whole(Activity)),
    ("interval_bodies", Scoping::Whole(Activity)),
    ("pace_history", Scoping::Whole(Activity)),
    ("sport_settings", Scoping::Whole(Metadata)),
    ("kept_lap_means", Scoping::Whole(Activity)),
    ("stream_bodies", Scoping::Whole(Activity)),
    ("time_streams", Scoping::Whole(Activity)),
    ("wellness_intervals", Scoping::Whole(BackupScope::Wellness)),
    ("wellness_upstream", Scoping::Whole(BackupScope::Wellness)),
    (
        "recordings",
        Scoping::Columns {
            keys: &["id", "athlete_id"],
            parts: &[
                (
                    Metadata,
                    &[
                        "name",
                        "notes",
                        "rpe",
                        "kind",
                        "activity_type",
                        "start_time",
                        "paired_event_id",
                        "upstream_ref",
                        "state",
                        "engine_reconciled",
                    ],
                ),
                (
                    Activity,
                    &[
                        "duration_seconds",
                        "distance_meters",
                        "elevation_gain",
                        "avg_heartrate",
                        "manual_body",
                    ],
                ),
            ],
        },
    ),
    (
        "lift_pairs",
        Scoping::Columns {
            keys: &["recording_id"],
            parts: &[(Metadata, &["parted_at"]), (Activity, &["partner_sets"])],
        },
    ),
    ("manual_entries", Scoping::Whole(Metadata)),
    ("heatmap_hidden_activities", Scoping::Whole(Metadata)),
    ("job_skips", Scoping::Whole(Metadata)),
    ("activity_history", Scoping::Whole(Metadata)),
    ("insight_outcomes", Scoping::Whole(Metadata)),
    ("activity_edits", Scoping::Whole(Metadata)),
    ("activity_labels", Scoping::Whole(Metadata)),
    ("library_sources", Scoping::Whole(Metadata)),
    (
        "athlete_thresholds",
        Scoping::Split(&[
            (Metadata, "field NOT IN ('weight_kg', 'resting_hr')"),
            (
                BackupScope::Wellness,
                "field IN ('weight_kg', 'resting_hr')",
            ),
        ]),
    ),
    ("profile_values", Scoping::Whole(BackupScope::Wellness)),
    ("zone_settings", Scoping::Whole(Metadata)),
    ("saved_views", Scoping::Whole(Metadata)),
    ("week_plan_lines", Scoping::Whole(Metadata)),
    ("plan_workouts", Scoping::Whole(Metadata)),
    ("plan_templates", Scoping::Whole(Metadata)),
    ("plan_pairs", Scoping::Whole(Metadata)),
    ("plan_places", Scoping::Whole(Metadata)),
    ("plan_step_logs", Scoping::Whole(Activity)),
    ("plan_stand_ins", Scoping::Whole(Metadata)),
    ("plan_links", Scoping::Whole(Metadata)),
    ("exercise_set_corrections", Scoping::Whole(Metadata)),
    ("route_names", Scoping::Whole(Metadata)),
    ("route_numbers", Scoping::Whole(Metadata)),
    ("route_history", Scoping::Whole(Metadata)),
    ("route_groups", Scoping::Whole(Metadata)),
    ("section_activities", Scoping::Whole(Metadata)),
    ("activity_matches", Scoping::Whole(Metadata)),
    ("section_forced_matches", Scoping::Whole(Metadata)),
    ("section_geometry", Scoping::Whole(Metadata)),
    ("section_history", Scoping::Whole(Metadata)),
    ("section_intents", Scoping::Whole(Metadata)),
    ("section_numbers", Scoping::Whole(Metadata)),
    ("section_pins", Scoping::Whole(Metadata)),
    ("watch_section_choices", Scoping::Whole(Metadata)),
    ("sections", Scoping::Whole(Metadata)),
    ("settings", Scoping::Whole(Metadata)),
    (
        "strength_sessions",
        Scoping::Split(&[(Metadata, "kind = 'saved'"), (Activity, "kind != 'saved'")]),
    ),
    (
        "strength_session_exercises",
        Scoping::Split(&[(Metadata, SAVED_SESSION), (Activity, RECORDED_SESSION)]),
    ),
    (
        "strength_session_sets",
        Scoping::Split(&[(Metadata, SAVED_SESSION), (Activity, RECORDED_SESSION)]),
    ),
    (
        "strength_session_groups",
        Scoping::Split(&[(Metadata, SAVED_SESSION), (Activity, RECORDED_SESSION)]),
    ),
    ("strength_session_rests", Scoping::Whole(Activity)),
    ("strength_watch_press", Scoping::Whole(Activity)),
    ("strength_session_heart_rate", Scoping::Whole(Activity)),
    ("strength_equipment_bars", Scoping::Whole(Metadata)),
    ("strength_equipment_plates", Scoping::Whole(Metadata)),
    ("strength_equipment_fixed", Scoping::Whole(Metadata)),
];

/// How a table divides between backup scopes, or `None` for a table that
/// declares none.
pub fn scoping_of(name: &str) -> Option<&'static Scoping> {
    SCOPES.iter().find(|(n, _)| *n == name).map(|(_, s)| s)
}

/// The tables a record backup carries that hold rows of `scope`, each with
/// the SQL condition naming those rows, in the order of `RECORD_TABLES`.
pub fn record_rows_of(scope: BackupScope) -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    for &(table, filter) in crate::persistence::record_backup::RECORD_TABLES {
        match scoping_of(table) {
            Some(Scoping::Whole(s)) if *s == scope => out.push((table, filter.to_string())),
            Some(Scoping::Split(parts)) => {
                for (s, condition) in *parts {
                    if *s == scope {
                        out.push((table, format!("({condition}) AND {filter}")));
                    }
                }
            }
            Some(Scoping::Columns { parts, .. }) if parts.iter().any(|(s, _)| *s == scope) => {
                out.push((table, filter.to_string()));
            }
            _ => {}
        }
    }
    out
}

/// Every declared table holding rows of `scope`, each with the SQL condition
/// naming those rows and, for a table that divides by column, the columns the
/// scope carries, in the order of the declaration. Unlike [`record_rows_of`] it
/// reads no object's list of tables, so it is what an object carrying a whole
/// scope reads.
pub fn scope_rows_of(scope: BackupScope) -> Vec<(&'static str, String, Option<Vec<&'static str>>)> {
    let mut out = Vec::new();
    for (table, scoping) in SCOPES {
        match scoping {
            Scoping::Whole(s) if *s == scope => out.push((*table, "1 = 1".to_string(), None)),
            Scoping::Split(parts) => {
                for (s, condition) in *parts {
                    if *s == scope {
                        out.push((*table, (*condition).to_string(), None));
                    }
                }
            }
            Scoping::Columns { parts, .. } if parts.iter().any(|(s, _)| *s == scope) => {
                out.push((*table, "1 = 1".to_string(), record_columns_of(table, scope)));
            }
            _ => {}
        }
    }
    out
}

/// The columns of `table` a backup of `scope` carries when the table divides
/// by column, keys included, none when the scope holds no part of it, or `None` for a table that does not.
pub fn record_columns_of(table: &str, scope: BackupScope) -> Option<Vec<&'static str>> {
    let Some(Scoping::Columns { keys, parts }) = scoping_of(table) else {
        return None;
    };
    let Some((_, names)) = parts.iter().find(|(s, _)| *s == scope) else {
        return Some(Vec::new());
    };
    let mut columns = keys.to_vec();
    columns.extend_from_slice(names);
    Some(columns)
}

/// The columns of `table` that `scope` carries beyond the row's keys, empty
/// for a table that does not divide by column or a scope holding no part of it.
pub fn part_columns_of(table: &str, scope: BackupScope) -> &'static [&'static str] {
    let Some(Scoping::Columns { parts, .. }) = scoping_of(table) else {
        return &[];
    };
    parts
        .iter()
        .find(|(s, _)| *s == scope)
        .map_or(&[], |(_, names)| *names)
}
