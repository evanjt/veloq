//! What each table holds, declared once.
//!
//! Four delete lists and one backup each answered this on their own. `clear()`
//! is a negative list, the detection wipe is a positive predicate,
//! `clear_routes_and_sections` is a third list and retention a fourth, and the
//! backup was the whole database file because nothing said which tables were
//! worth protecting. A table added next year lands in some of those and not
//! others, silently.
//!
//! So a table says what it is here, and the delete lists, the backup and the
//! tests read it. `every_table_declares_an_owner` holds this to `sqlite_master`
//! in both directions: a new table with no line here fails, and a line here for
//! a table a migration dropped fails too.
//!
//! The classes are decidable rather than a matter of taste:
//!
//! - `Mirror` is a copy of something intervals.icu holds. A sync refills it,
//!   no computation can. An activity imported from a file has no upstream
//!   copy, so it is not a mirror row: no sync refills it, and the backup does
//!   not carry it either, since the backup carries only what the athlete made
//!   on top of the intervals.icu data, such as names, sections and pins. A
//!   A sync refills only the rows `streams::SERVER_REFILLABLE_SQL` names, and
//!   a derived clear deletes only those: an imported or recorded activity is
//!   kept with its track, series and body.
//! - `Derived` is recomputable on device from mirror and record rows. Losing
//!   it costs time, never information.
//! - `Record` is athlete work that exists nowhere else. Losing it is data loss
//!   and it is exactly what a backup carries.
//! - `Identity` is the library's own registry of the ids it minted, with the
//!   tombstones and streaks that keep them stable across detects. Losing it
//!   costs this library its id stability, so a same-device salvage copies it
//!   like a record. An id names nothing in another library, so a backup does
//!   not carry it, and a restored library rebuilds its own from the sections
//!   it places. The browsers linked to the library are held the same way:
//!   trust given to this library, salvaged on the device, gone with a
//!   sign-out, never in a backup.
//! - `Meta` is the store's own version and configuration.
//! - `Device` is what this handset holds and no account does: rows naming
//!   files on its own filesystem. It is the athlete's own, like `Record`, but
//!   a sign-out does not take it, because the files it names stay on the disk
//!   either way and the ride they hold has reached no server.
//!
//! `Meta` and `Device` are the two classes that survive a logout, less the
//! settings `clear()` takes because they name the library it held.

/// What a table holds, and therefore who may delete it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TableClass {
    /// A copy of intervals.icu. Refilled by a sync.
    Mirror,
    /// Recomputable on device. Losing it costs time, not information.
    Derived,
    /// Athlete work that exists nowhere else.
    Record,
    /// This library's id registry. Salvaged on the same device, never
    /// carried to another library.
    Identity,
    /// The store's own version and configuration. Survives a logout, except
    /// the settings that name the library it held: `clear()` takes the
    /// athlete id and the detector's cutover and config with the data.
    Meta,
    /// This handset's own, naming files on its own filesystem. Survives a
    /// logout: the files stay on disk regardless, and a recording that has
    /// not reached intervals.icu exists nowhere else.
    Device,
}

/// One table's declaration.
pub struct Table {
    pub name: &'static str,
    pub class: TableClass,
    /// Why it is that class, in one line.
    pub reason: &'static str,
    /// Set on a derived table that also carries an athlete decision, naming
    /// the part a delete would destroy. A consumer that reads `class` alone
    /// and ignores this throws that decision away.
    pub record_part: Option<&'static str>,
    /// Set on a mirror table whose rows a record table can also own, as an SQL
    /// condition over the row that holds when one does. A delete of a removed
    /// activity's rows leaves those rows: they are the athlete's, and nothing
    /// refills them.
    pub claimed_when: Option<&'static str>,
}

const fn t(name: &'static str, class: TableClass, reason: &'static str) -> Table {
    Table {
        name,
        class,
        reason,
        record_part: None,
        claimed_when: None,
    }
}

const fn mixed(
    name: &'static str,
    class: TableClass,
    reason: &'static str,
    record_part: &'static str,
) -> Table {
    Table {
        name,
        class,
        reason,
        record_part: Some(record_part),
        claimed_when: None,
    }
}

const fn claimed(
    name: &'static str,
    class: TableClass,
    reason: &'static str,
    claimed_when: &'static str,
) -> Table {
    Table {
        name,
        class,
        reason,
        record_part: None,
        claimed_when: Some(claimed_when),
    }
}

use TableClass::{Derived, Device, Identity, Meta, Mirror, Record};

/// Every table in the schema, in the order `sqlite_master` lists them.
static TABLES: &[Table] = &[
    t(
        "activity_census",
        Mirror,
        "what intervals.icu says the account holds; a sync pulls it whole",
    ),
    t(
        "activity_climb_bests",
        Derived,
        "each climbing activity's best window per length, measured from its track and stream, \
         or one row saying it was measured and gave none",
    ),
    t(
        "activities",
        Mirror,
        "the activity list as intervals.icu holds it",
    ),
    t(
        "activity_bodies",
        Mirror,
        "the detail body the server sent, re-fetchable",
    ),
    t(
        "activity_heatmap",
        Derived,
        "per-day intensity, recomputed from activity metrics",
    ),
    t(
        "activity_indicators",
        Derived,
        "computed flags shown on a feed card",
    ),
    mixed(
        "activity_matches",
        Derived,
        "route membership, re-cut by every detect",
        "the `excluded` column is the athlete taking one attempt out of a route",
    ),
    t(
        "activity_metrics",
        Derived,
        "parsed out of the bodies above",
    ),
    t(
        "activity_streams",
        Mirror,
        "the server's series, quantised; a fetch refills it",
    ),
    t(
        "activity_new_ground",
        Derived,
        "how many of each activity's z17 tiles no earlier activity touched, rewritten whole by one pass",
    ),
    t(
        "activity_stream_backfill",
        Derived,
        "how many times the backfill asked upstream and got nothing storable",
    ),
    t(
        "athlete_profile",
        Mirror,
        "the athlete record intervals.icu holds",
    ),
    t(
        "calendar_event_bodies",
        Mirror,
        "planned workouts as the server sent them",
    ),
    t(
        "activity_curves",
        Derived,
        "each ride's best figure at the standard durations and distances, rebuilt from its streams",
    ),
    t(
        "curve_bodies",
        Mirror,
        "the server's power and pace curves, and in a library with no intervals.icu account the ones worked out on the phone",
    ),
    t(
        "evidence_cache",
        Derived,
        "why a section was cut, recomputed with it",
    ),
    claimed(
        "exercise_sets",
        Mirror,
        "strength sets as intervals.icu holds them; those of a session recorded on the phone \
         are written from the session tables, which a derived-data clear leaves",
        "EXISTS (SELECT 1 FROM strength_sessions s WHERE s.kind = 'finished' \
         AND s.activity_key = exercise_sets.activity_id)",
    ),
    claimed(
        "ride_originals",
        Identity,
        "the original file of a ride no connector can serve again, deflated; the athlete's own and salvaged on the device, but too large for the record backup, which carries it only once the backup reads `original_of`; a derived clear drops the original of a ride a connector serves again and keeps one an imported file supplied",
        "ride_originals.source = 'file'",
    ),
    t(
        "ride_identity",
        Identity,
        "what two stored rows are compared by to tell one ride from two: the start and sport, kept in step with each body, and the device serial number and file creation time of a ride read from a file; a derived clear leaves the rows of the rides it keeps",
    ),
    t(
        "exercise_usage",
        Derived,
        "each exercise's last day, session count and decayed use, rebuilt from the sets",
    ),
    t(
        "strength_signatures",
        Derived,
        "the sorted set of exercises each strength session used, rebuilt from the sets",
    ),
    t(
        "exercise_followers",
        Derived,
        "how often one exercise followed another in a session, rebuilt from the sets",
    ),
    t(
        "swim_lengths",
        Mirror,
        "a pool swim's lengths as its FIT file on intervals.icu holds them",
    ),
    t(
        "pool_swims",
        Mirror,
        "a pool swim's pool length as its FIT file on intervals.icu holds it",
    ),
    t(
        "fit_file_status",
        Derived,
        "bookkeeping for the local FIT parse",
    ),
    t(
        "eftp_changes",
        Mirror,
        "the activities the server says moved the accepted eFTP",
    ),
    t(
        "gps_tracks",
        Mirror,
        "the track intervals.icu holds, re-downloadable",
    ),
    t(
        "identity_state",
        Identity,
        "the section and route id registries and their tombstones, keyed by this library's ids",
    ),
    t(
        "interval_bodies",
        Mirror,
        "lap and interval bodies from the server",
    ),
    t(
        "activity_sync_failures",
        Derived,
        "the fault the last sync met readying an activity, which the next clean readying clears",
    ),
    t(
        "activity_held_back",
        Derived,
        "the activities intervals.icu holds but answers as an empty stub, rebuilt by the next list page that carries one",
    ),
    t(
        "garmin_link_unresolved",
        Derived,
        "the Garmin activities that matched more than one intervals.icu activity, rebuilt by the next link pass",
    ),
    t(
        "job_attempts",
        Derived,
        "what has been asked for and what it cost; losing it costs one attempt",
    ),
    t(
        "job_runs",
        Derived,
        "each background job's last run on this library; losing it costs the line until the job next runs",
    ),
    t(
        "overlap_cache",
        Derived,
        "a pairwise answer the detector recomputes",
    ),
    t(
        "pace_history",
        Mirror,
        "dated pace readings from the server",
    ),
    t(
        "processed_activities",
        Derived,
        "which activities a detect has already seen",
    ),
    t(
        "push_runs",
        Derived,
        "the last twenty native push runs and why each posted what it did",
    ),
    t(
        "retired_ground_lines",
        Derived,
        "the fingerprint of each line the retired map's ground pairs were measured at",
    ),
    t(
        "retired_ground_pairs",
        Derived,
        "which retired and current sections share ground, measured from their lines",
    ),
    t(
        "route_groups",
        Derived,
        "grouping output, re-cut by every detect",
    ),
    t(
        "route_group_sizes",
        Derived,
        "how many route groups have each member count, kept by triggers on the route groups table",
    ),
    t(
        "route_line_layer",
        Derived,
        "every route's line encoded for the map, rebuilt by every group write",
    ),
    t(
        "linked_devices",
        Identity,
        "browsers trusted to read this library, pinned by their certificates; a sign-out \
         unlinks them and a backup never carries them",
    ),
    t(
        "remote_writes",
        Identity,
        "what each linked browser changed, the last 200 writes; it goes with its browser, a \
         sign-out and a backup never carries it",
    ),
    t(
        "linked_connections",
        Identity,
        "when each linked browser connected, from which address and what it said it is, the last \
         50 per browser; it goes with its browser, a sign-out and a backup never carries it",
    ),
    t(
        "linked_watches",
        Identity,
        "the watches that said hello to this library, one row per platform; a sign-out takes \
         them and a backup never carries them",
    ),
    t(
        "linked_refusals",
        Identity,
        "how many offers from an unlinked certificate arrived each day, a count with no sender",
    ),
    t(
        "remote_identity",
        Device,
        "this phone's own certificate, which linked browsers pinned",
    ),
    t(
        "file_track_checks",
        Derived,
        "the record count of an imported file of a synced ride against the server's, which says whether the file's track stands in for the download; rebuilt when the file is read again",
    ),
    t(
        "pack_state",
        Derived,
        "what the last ride pack run sealed for each month, the digest of its bytes and the rides it listed; a month with no row is sealed again",
    ),
    t(
        "remote_spent",
        Device,
        "the pairing secrets this phone has spent, each until its invitation \
         expires; a backup never carries them",
    ),
    mixed(
        "recordings",
        Device,
        "rides this handset recorded, naming FIT files on its own disk",
        "the name, notes, effort and paired workout the athlete wrote, and the keys that name the ride; the file paths and upload state stay",
    ),
    t(
        "heatmap_hidden_activities",
        Record,
        "the activities the athlete hid from the heatmap, which a sync that refills the activities does not restore",
    ),
    t(
        "exercise_set_corrections",
        Record,
        "an exercise the athlete chose over the one the watch wrote, written onto the set again after every parse of its file",
    ),
    t("route_names", Record, "names the athlete typed"),
    t(
        "route_numbers",
        Record,
        "the number each route is shown under, which the athlete knows it by",
    ),
    t("schema_info", Meta, "the schema version"),
    mixed(
        "section_activities",
        Derived,
        "the laps a detect cut, re-cut by the next one",
        "the `excluded` column is the athlete taking one lap out of a section",
    ),
    t("section_geometry", Derived, "the shapes a detect drew"),
    t(
        "section_forced_matches",
        Record,
        "the rides the athlete attached to a section by hand",
    ),
    t(
        "section_history",
        Record,
        "the ledger of what happened to a section and when",
    ),
    t(
        "section_intents",
        Record,
        "hand cuts, trims and the athlete's own sections",
    ),
    t(
        "section_rank_dirty",
        Derived,
        "the sections whose stored ranking inputs are owed a recompute",
    ),
    t(
        "section_rank_dirty_activity",
        Derived,
        "the activities whose sections' stored ranking inputs are owed a recompute",
    ),
    t(
        "section_rank_inputs",
        Derived,
        "what the relevance ranking reads from each section's traversals, recomputed from them",
    ),
    t(
        "section_numbers",
        Record,
        "the number each section is shown under, which the athlete knows it by",
    ),
    t("section_pins", Record, "sections the athlete pinned"),
    t(
        "strength_sessions",
        Record,
        "strength sessions recorded on the phone and the workouts the athlete saved; side \
         and groups reach no server and the sets reach none until an upload lands",
    ),
    t(
        "strength_session_exercises",
        Record,
        "the exercises of a recorded or saved strength session, in order",
    ),
    t(
        "strength_session_sets",
        Record,
        "the planned and done sets of a recorded or saved strength session, with side and warm-up",
    ),
    t(
        "strength_session_groups",
        Record,
        "the rest planned after each group of exercises in a strength session",
    ),
    t(
        "strength_session_rests",
        Record,
        "the rest periods of a recorded strength session as they happened",
    ),
    t(
        "strength_session_heart_rate",
        Record,
        "the heart rate readings taken while a strength session was live",
    ),
    t(
        "section_list_counts",
        Derived,
        "how many sections of each kind the catalogue holds, kept by triggers on the sections table",
    ),
    mixed(
        "sections",
        Derived,
        "the catalogue a detect cuts",
        "rows the detector did not draw, which `DERIVED_SECTION_PREDICATE` is what excludes",
    ),
    t(
        "settings",
        Meta,
        "the store's own configuration, less the athlete id and detector keys a clear takes",
    ),
    t("signatures", Derived, "computed from the tracks"),
    t(
        "sport_settings",
        Mirror,
        "the sport settings body intervals.icu holds; a sync refills it",
    ),
    t(
        "stream_bodies",
        Mirror,
        "raw server payloads, budget-trimmed and re-fetchable",
    ),
    t(
        "time_streams",
        Mirror,
        "the server's time series for a track",
    ),
    t("wellness", Mirror, "the wellness rows intervals.icu holds"),
];

/// Every declaration, in schema order.
pub fn declared_tables() -> &'static [Table] {
    TABLES
}

/// What a table holds, or `None` for a name the declaration does not carry.
pub fn class_of(name: &str) -> Option<TableClass> {
    TABLES.iter().find(|t| t.name == name).map(|t| t.class)
}

/// A table's whole declaration, or `None` for a name it does not carry.
pub fn declaration_of(name: &str) -> Option<&'static Table> {
    TABLES.iter().find(|t| t.name == name)
}

/// Every table of one class, in schema order.
pub fn tables_of(class: TableClass) -> impl Iterator<Item = &'static str> {
    TABLES
        .iter()
        .filter(move |t| t.class == class)
        .map(|t| t.name)
}
