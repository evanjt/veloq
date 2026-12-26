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
//! A table also says what it feeds: the domains of the library a link read
//! answers about, and the column that names the item a row belongs to. The
//! change feed's triggers are generated from those lines, so a write to any
//! table marks what it changed without a write site naming it. A table no
//! link read reads says so with `feeds_none`.
//!
//! The classes are decidable rather than a matter of taste:
//!
//! - `Mirror` is a copy of what an upstream source holds (intervals.icu, a
//!   Garmin key, a health platform). A sync refills it, no computation can.
//!   An activity imported from a file has no upstream copy, so it is not a
//!   mirror row: no sync refills it, and the backup does not carry it either,
//!   since the backup carries only what the athlete made on top of the
//!   intervals.icu data, such as names, sections and pins. A
//!   derived clear deletes only the rows `ride_sources::CLEAR_DROPPABLE_SQL` names:
//!   an imported or recorded activity is kept with its track, series and body,
//!   even once linked to an intervals.icu page.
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
//! A backup the athlete configures carries three scopes, and `SCOPES` below
//! says which one each table it carries belongs to. The rule that decides it:
//!
//! - `Wellness`: a measurement of the athlete's body or recovery that is not
//!   taken during an activity: what each source served of a wellness day
//!   (`wellness_intervals` and `wellness_upstream`), the weight and resting
//!   heart rate rows of `athlete_thresholds`, the athlete's and every
//!   source's, `athlete_profile`, and
//!   the profile values in `profile_values`.
//! - `Activity`: anything measured during an activity or computed by a server
//!   from one: the activities and every table keyed by one, tracks, streams,
//!   curves, recorded strength sessions with their exercises, sets, groups,
//!   rests and heart rate, and the planned workout bodies.
//! - `Metadata`: what the athlete decided about the library: names, sections,
//!   intents, history, pins, forced matches, exclusions, numbers, hidden
//!   activities, edits, labels, saved views, sources, zone bounds, the training
//!   thresholds, exercise corrections, saved strength workouts and the
//!   athlete-written columns of recordings.
//!   A recording's figures and a manual entry's body are `Activity`.
//!
//! Every `Record` and `Mirror` table declares a scope, and so does each other
//! table a record backup names, for its record part. `Derived`, `Identity` and
//! `Meta` tables declare none unless they are named there. A table whose rows
//! split between scopes declares the split as a row predicate.
//!
//! `Meta` and `Device` are the two classes that survive a logout, less the
//! settings `clear()` takes because they name the library it held.

/// What a table holds, and therefore who may delete it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TableClass {
    /// A copy of what an upstream source holds (intervals.icu, a Garmin key,
    /// a health platform). Refilled by a sync.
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

/// A part of the library a link read answers about. A table that feeds one
/// marks it in the change feed whenever a row is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Domain {
    /// The activity list, each activity's figures, flags and recorded rides.
    Activities,
    /// An activity's track, streams, laps and curves.
    Series,
    /// The section catalogue and each section's membership and standing.
    Sections,
    /// Route groups, their names and numbers.
    Routes,
    /// Wellness days and the fitness figures drawn from them.
    Wellness,
    /// Strength sessions, sets and what is derived from them.
    Strength,
    /// Planned workouts.
    Calendar,
    /// Settings, the athlete's profile and thresholds, which word and measure
    /// every answer, and the pages the athlete saved.
    Settings,
}

impl Domain {
    /// Every domain, in the order the feed answers them.
    pub const ALL: [Domain; 8] = [
        Domain::Activities,
        Domain::Series,
        Domain::Sections,
        Domain::Routes,
        Domain::Wellness,
        Domain::Strength,
        Domain::Calendar,
        Domain::Settings,
    ];

    /// The name a mark and an answer carry.
    pub const fn name(self) -> &'static str {
        match self {
            Domain::Activities => "activities",
            Domain::Series => "series",
            Domain::Sections => "sections",
            Domain::Routes => "routes",
            Domain::Wellness => "wellness",
            Domain::Strength => "strength",
            Domain::Calendar => "calendar",
            Domain::Settings => "settings",
        }
    }

    /// The domain a mark's name stands for.
    pub fn from_name(name: &str) -> Option<Domain> {
        Domain::ALL.into_iter().find(|d| d.name() == name)
    }
}

/// What one table marks when a row of it is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Feed {
    pub domain: Domain,
    /// The column that names the item the row belongs to. Without one the
    /// write marks only the domain.
    pub item: Option<&'static str>,
    /// Set when a row of the table is the item itself, so deleting it is the
    /// item's removal and storing it again undoes that. A table that only
    /// describes an item marks it changed and never gone.
    pub owns: bool,
}

const fn domain(domain: Domain) -> Feed {
    Feed {
        domain,
        item: None,
        owns: false,
    }
}

const fn item(domain: Domain, column: &'static str) -> Feed {
    Feed {
        domain,
        item: Some(column),
        owns: false,
    }
}

const fn owner(domain: Domain, column: &'static str) -> Feed {
    Feed {
        domain,
        item: Some(column),
        owns: true,
    }
}

/// Which line of a rebuild's loss report a table's unread rows land on. A
/// table that holds the athlete's own rows says so by declaring one, and every
/// `Record` table that declares none lands on `Other`, so a new table is
/// reported until it says otherwise.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Loss {
    /// Counted by a line of its own beside the others, so not summed again.
    Named,
    /// What the athlete set on an activity: edits, labels, entries typed by
    /// hand.
    Details,
    /// Strength sessions, their sets and rests, equipment, set corrections.
    Lifts,
    /// A file kept because no source serves it again.
    Files,
    /// Any other record of the athlete's.
    Other,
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
    /// What a write to the table marks in the change feed. `None` is a table
    /// that has not said, which `every_table_declares_an_owner` refuses; a
    /// table no link read reads says `feeds_none`.
    pub feeds: Option<&'static [Feed]>,
    /// A column and the value that marks a row as the library's own
    /// bookkeeping, which no linked read shows, so writing it marks nothing.
    pub feeds_unless: Option<(&'static str, &'static str)>,
    /// The line of a loss report this table's unread rows count on, when the
    /// class alone does not say. See `Table::loss`.
    pub loss: Option<Loss>,
    /// Set on a mirror table whose rows no sync refills: a source with no
    /// reach into the past, or a file, gave them once. A rebuild that lost a
    /// row of it keeps the rows it read and never empties the table.
    pub unrefillable: bool,
}

impl Table {
    /// The line of a loss report this table's unread rows land on, or `None`
    /// for a table that holds nothing the athlete owns.
    pub fn loss(&self) -> Option<Loss> {
        self.loss.or(match self.class {
            Record => Some(Loss::Other),
            _ => None,
        })
    }

    const fn losing(mut self, loss: Loss) -> Table {
        self.loss = Some(loss);
        self
    }

    const fn feeds(mut self, feeds: &'static [Feed]) -> Table {
        self.feeds = Some(feeds);
        self
    }

    const fn unrefillable(mut self) -> Table {
        self.unrefillable = true;
        self
    }

    const fn feeds_unless(
        mut self,
        feeds: &'static [Feed],
        column: &'static str,
        value: &'static str,
    ) -> Table {
        self.feeds = Some(feeds);
        self.feeds_unless = Some((column, value));
        self
    }

    const fn feeds_none(self) -> Table {
        self.feeds(&[])
    }
}

const fn t(name: &'static str, class: TableClass, reason: &'static str) -> Table {
    Table {
        name,
        class,
        reason,
        record_part: None,
        claimed_when: None,
        feeds: None,
        feeds_unless: None,
        loss: None,
        unrefillable: false,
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
        feeds: None,
        feeds_unless: None,
        loss: None,
        unrefillable: false,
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
        feeds: None,
        feeds_unless: None,
        loss: None,
        unrefillable: false,
    }
}

use Domain::{Activities, Calendar, Routes, Sections, Series, Settings, Strength, Wellness};
use TableClass::{Derived, Device, Identity, Meta, Mirror, Record};

/// Every table in the schema, in the order `sqlite_master` lists them.
static TABLES: &[Table] = &[
    t(
        "link_clock",
        Meta,
        "the change feed's epoch, its revision and whether a browser is linked, one row; the epoch changes whenever the library is replaced whole or the first browser links",
    )
    .feeds_none(),
    t(
        "link_marks",
        Meta,
        "what changed at which revision, a mark per domain and per item, with the items removed, written only while a browser is linked; a backup and an export never carry it, and removing the last browser, as a sign-out does, removes every mark",
    )
    .feeds_none(),
    t(
        "activity_census",
        Mirror,
        "what intervals.icu says the account holds; a sync pulls it whole",
    ).feeds_none(),
    t(
        "activity_climb_bests",
        Derived,
        "each climbing activity's best window per length, measured from its track and stream, \
         or one row saying it was measured and gave none",
    ).feeds(&[item(Series, "activity_id")]),
    t(
        "activities",
        Mirror,
        "the activity list as intervals.icu holds it",
    ).feeds(&[owner(Activities, "id")]),
    t(
        "activity_bodies",
        Mirror,
        "the detail body the server sent, re-fetchable",
    ).feeds(&[item(Activities, "activity_id")]),
    t(
        "activity_heatmap",
        Derived,
        "per-day intensity, recomputed from activity metrics",
    ).feeds(&[domain(Activities)]),
    t(
        "activity_indicators",
        Derived,
        "computed flags shown on a feed card",
    ).feeds(&[item(Activities, "activity_id")]),
    mixed(
        "activity_matches",
        Derived,
        "route membership, re-cut by every detect",
        "the `excluded` column is the athlete taking one attempt out of a route",
    ).feeds(&[item(Routes, "route_id"), item(Activities, "activity_id")]),
    t(
        "activity_metrics",
        Derived,
        "parsed out of the bodies above",
    ).feeds(&[item(Activities, "activity_id")]),
    t(
        "activity_streams",
        Mirror,
        "the server's series, quantised; a fetch refills it",
    ).feeds(&[item(Series, "activity_id")]),
    t(
        "activity_new_ground",
        Derived,
        "how many of each activity's z17 tiles no earlier activity touched, rewritten whole by one pass",
    ).feeds(&[item(Activities, "activity_id")]),
    t(
        "activity_stream_backfill",
        Derived,
        "how many times the backfill asked upstream and got nothing storable",
    ).feeds_none(),
    t(
        "athlete_profile",
        Mirror,
        "the athlete record intervals.icu holds",
    ).feeds(&[domain(Settings)]),
    t(
        "calendar_event_bodies",
        Mirror,
        "planned workouts as each account's calendar sent them. A sync refills only the connected \
         account's, so a rebuild keeps a removed or replaced account's rows",
    ).feeds(&[item(Calendar, "event_id")]).unrefillable(),
    t(
        "activity_curves",
        Derived,
        "each ride's best figure at the standard durations and distances, rebuilt from its streams; a ride whose streams a retention prune removed travels with its rows, since nothing rebuilds them",
    ).feeds(&[item(Series, "activity_id")]),
    t(
        "kept_lap_means",
        Mirror,
        "the heart rate and power a lap averaged before a retention prune removed its series, which nothing refills",
    ).feeds_none(),
    t(
        "curve_bodies",
        Mirror,
        "the server's power and pace curves, and in a library with no intervals.icu account the ones worked out on the phone",
    ).feeds(&[domain(Series)]),
    t(
        "evidence_cache",
        Derived,
        "why a section was cut, recomputed with it",
    ).feeds_none(),
    t(
        "evidence_clusters",
        Derived,
        "the clusters the evidence cache holds and the latitude each projects at, written and cleared with it",
    ).feeds_none(),
    t(
        "evidence_cluster_members",
        Derived,
        "which activities each stored evidence cluster holds, written and cleared with it",
    ).feeds_none(),
    claimed(
        "exercise_sets",
        Mirror,
        "strength sets as intervals.icu holds them; those of a session recorded on the phone \
         are written from the session tables, which a derived-data clear leaves",
        "EXISTS (SELECT 1 FROM strength_sessions s WHERE s.kind = 'finished' \
         AND s.activity_key = exercise_sets.activity_id)",
    ).feeds(&[item(Strength, "activity_id")]),
    claimed(
        "ride_originals",
        Identity,
        "the original file of a ride no connector can serve again, deflated, and when its body was first found failing its digest with nothing to restore it from; the athlete's own and salvaged on the device, but too large for the record backup, which carries it only once the backup reads `original_of`; a derived clear drops the original of a ride a connector serves again and keeps one an imported file or a phone recording supplied",
        "ride_originals.source IN ('files', 'phone')",
    ).feeds(&[item(Series, "activity_id")]).losing(Loss::Files),
    claimed(
        "ride_original_extras",
        Identity,
        "the files of a ride set aside because the original holds a message or field they lack, or they hold one it lacks, deflated and keyed by digest; they follow the original, which a derived clear keeps when an imported file or a phone recording supplied it",
        "EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = ride_original_extras.activity_id AND o.source IN ('files', 'phone'))",
    ).feeds_none().losing(Loss::Files),
    t(
        "manual_entries",
        Record,
        "what the athlete typed for an activity with no file, kept after intervals.icu has it, since the activity it became is rewritten by every sync",
    ).feeds_none().losing(Loss::Details),
    t(
        "original_absent",
        Derived,
        "the activities intervals.icu was asked for an original file and holds none for, so the fetch does not ask again; a derived clear empties it, and the next pass asks once more",
    ).feeds_none(),
    t(
        "original_backfill",
        Derived,
        "the activities whose original file intervals.icu refused with a 403 or answered with an error about that activity, at the version the census named, so the fetch does not ask for them ahead of every older file; a new version, Try again or a derived clear empties it, and the next pass asks once more",
    ).feeds_none(),
    t(
        "garmin_original_absent",
        Derived,
        "the activities Garmin was asked for an original file and holds none for, a mark of its own so a ride intervals.icu also holds is still owed that source's answer; a derived clear empties it, and the next pass asks once more",
    ).feeds_none(),
    t(
        "garmin_skip_causes",
        Derived,
        "why each Garmin ride the pull passed over was last passed over, with its name and start, so the error list says the real reason; a derived clear empties it, and a ride given up before this table reads as an unknown cause",
    ).feeds_none(),
    t(
        "recorded_climbs",
        Derived,
        "the climb total of each activity intervals.icu corrected from map heights, as its device recorded it; a derived clear empties it, and the next pass reads the files again",
    ).feeds_none(),
    t(
        "ride_sources",
        Identity,
        "every upstream a ride is known by: the intervals.icu id, the Garmin id, the digest of a file or the phone that recorded it, each under the account its source holds it under and stamped with when the source stopped serving it, so a source linked into another ride's row is still known as held, one id from two accounts is two holders, and the `ride_holders` view reads which holders are connected",
    ).feeds_none(),
    claimed(
        "ride_parts",
        Mirror,
        "which source gave each part of a ride and since when, the version of the derivation that \
         wrote it and the version the re-derive pass last looked at it under, written with the part and gone with it; the sets of a session recorded on the phone outlive a derived clear, and so does \
         the row that names the phone as theirs",
        "ride_parts.part = 'strength' AND EXISTS (SELECT 1 FROM strength_sessions s \
         WHERE s.kind = 'finished' AND s.activity_key = ride_parts.activity_id)",
    ).feeds_none(),
    t(
        "served_thresholds",
        Derived,
        "the FTP and heart rate thresholds each ride intervals.icu scored names, dated by the \
         ride; triggers on the bodies and on the figures mark keep it, so any write of either \
         derives it again",
    ).feeds_none(),
    t(
        "ride_identity",
        Identity,
        "what two stored rows are compared by to tell one ride from two: the start and sport, kept in step with each body, and the device serial number and file creation time of a ride read from a file; a derived clear leaves the rows of the rides it keeps",
    ).feeds_none(),
    t(
        "exercise_usage",
        Derived,
        "each exercise's last day, session count and decayed use, rebuilt from the sets",
    ).feeds(&[domain(Strength)]),
    t(
        "strength_signatures",
        Derived,
        "the sorted set of exercises each strength session used, rebuilt from the sets",
    ).feeds(&[domain(Strength)]),
    t(
        "exercise_followers",
        Derived,
        "how often one exercise followed another in a session, rebuilt from the sets",
    ).feeds(&[domain(Strength)]),
    t(
        "swim_lengths",
        Mirror,
        "a pool swim's lengths as its FIT file on intervals.icu holds them",
    ).feeds(&[item(Series, "activity_id")]),
    t(
        "pool_swims",
        Mirror,
        "a pool swim's pool length as its FIT file on intervals.icu holds it",
    ).feeds(&[item(Series, "activity_id")]),
    t(
        "fit_file_status",
        Derived,
        "bookkeeping for the local FIT parse",
    ).feeds_none(),
    t(
        "eftp_changes",
        Mirror,
        "the activities the server says moved the accepted eFTP",
    ).feeds(&[domain(Wellness)]),
    t(
        "gps_tracks",
        Mirror,
        "the track intervals.icu holds, re-downloadable",
    ).feeds(&[item(Series, "activity_id")]),
    t(
        "identity_state",
        Identity,
        "the section and route id registries and their tombstones, keyed by this library's ids",
    ).feeds_none(),
    t(
        "interval_bodies",
        Mirror,
        "lap and interval bodies from the server",
    ).feeds(&[item(Series, "activity_id")]),
    t(
        "activity_sync_failures",
        Derived,
        "the fault the last sync met readying an activity, which the next clean readying clears",
    ).feeds_none(),
    t(
        "activity_terrain_pose",
        Derived,
        "the 3D bearing and pitch chosen for each activity from its track and the elevation tiles, chosen again on the next ask",
    ).feeds_none(),
    t(
        "activity_held_back",
        Derived,
        "the activities intervals.icu holds but answers as an empty stub, rebuilt by the next list page that carries one",
    ).feeds_none(),
    t(
        "garmin_checks",
        Derived,
        "the newest background Garmin checks and how each ended; losing it costs the record of past checks",
    ).feeds_none(),
    t(
        "garmin_link_unresolved",
        Derived,
        "the Garmin activities that matched more than one intervals.icu activity, rebuilt by the next link pass",
    ).feeds_none(),
    t(
        "job_attempts",
        Derived,
        "what has been asked for and what it cost; losing it costs one attempt",
    ).feeds_none(),
    t(
        "job_runs",
        Derived,
        "each background job's last run on this library; losing it costs the line until the job next runs",
    ).feeds_none(),
    t(
        "job_run_log",
        Derived,
        "the background jobs' and the sync's past runs on this library; losing it costs the history before the next run",
    ).feeds_none(),
    t(
        "job_run_items",
        Derived,
        "the activities and files each past run touched; losing it costs the list of what those runs touched",
    ).feeds_none(),
    t(
        "library_events",
        Derived,
        "the upgrades, restores and clears of derived data this library went through; losing it costs those lines of the full log",
    ).feeds_none(),
    t(
        "overlap_cache",
        Derived,
        "a pairwise answer the detector recomputes",
    ).feeds_none(),
    t(
        "pace_history",
        Mirror,
        "dated pace readings from the server",
    ).feeds(&[domain(Settings)]),
    t(
        "processed_activities",
        Derived,
        "which activities a detect has already seen",
    ).feeds_none(),
    t(
        "push_announced",
        Derived,
        "the entry the platform last put in the tray for each activity; losing it lets a later event alert for an activity already announced",
    ).feeds_none(),
    t(
        "push_claims",
        Derived,
        "what each post-activity entry claimed and the figures it was judged on; losing it costs the explanation of entries already posted",
    ).feeds_none(),
    t(
        "push_runs",
        Derived,
        "the last twenty native push runs and how each ended",
    ).feeds_none(),
    t(
        "retired_ground_lines",
        Derived,
        "the fingerprint of each line the retired map's ground pairs were measured at",
    ).feeds(&[domain(Sections)]),
    t(
        "retired_ground_pairs",
        Derived,
        "which retired and current sections share ground, measured from their lines",
    ).feeds(&[domain(Sections)]),
    mixed(
        "route_groups",
        Derived,
        "grouping output, re-cut by every detect",
        "the representative where `representative_chosen` is set, the ride the athlete picked as the route's reference",
    ).feeds(&[owner(Routes, "id")]),
    t(
        "route_group_sizes",
        Derived,
        "how many route groups have each member count, kept by triggers on the route groups table",
    ).feeds_none(),
    t(
        "route_members",
        Derived,
        "which activities each route holds, from its stored list, kept by triggers on the route groups table",
    ).feeds_none(),
    t(
        "route_catalogue_figures",
        Derived,
        "each route's usual time, length and climb per kilometre, which the route filters are drawn over, kept by triggers",
    ).feeds_none(),
    t(
        "route_counted_sports",
        Derived,
        "the sports each route's counted attempts were in, kept by triggers",
    ).feeds_none(),
    t(
        "activity_sports",
        Derived,
        "each activity's sport, kept by triggers on the metrics so a replaced row's old sport is known",
    ).feeds_none(),
    t(
        "sport_activity_counts",
        Derived,
        "how many activities each sport holds, which orders the sport chips, kept by triggers",
    ).feeds_none(),
    t(
        "route_line_layer",
        Derived,
        "every route's line encoded for the map, rebuilt by every group write",
    ).feeds(&[domain(Routes)]),
    t(
        "linked_devices",
        Identity,
        "browsers trusted to read this library, pinned by their certificates; a sign-out \
         unlinks them and a backup never carries them",
    ).feeds_none(),
    t(
        "watch_sections",
        Identity,
        "the revision of each section composed for each watch and the one the watch last \
         named as held; a sign-out takes them and a backup never carries them",
    ).feeds_none(),
    t(
        "remote_writes",
        Identity,
        "what each linked browser changed, the last 200 writes and up to 500 deletes, imports and \
         exports for 90 days, with what each kept write replaced so the phone can put it back; \
         removing the browser copies it to the removed list, a sign-out takes it and a backup \
         never carries it",
    ).feeds_none(),
    t(
        "removed_links",
        Identity,
        "the computers that are no longer linked, with who removed each and when, for 90 days or \
         until the athlete clears the list; a sign-out takes them and a backup never carries them",
    ).feeds_none(),
    t(
        "removed_rides",
        Identity,
        "the rides this library removed itself, so a backup set's ride that has no row is told from a ride the athlete deleted; a sign-out takes them and a backup never carries them",
    ).feeds_none(),
    t(
        "merged_rides",
        Identity,
        "the key each ride that joined another went under and the key it joined, so an address naming the key that went opens the row that stays; a sign-out takes them and a backup carries no row of them, only the pair for each key its entries name",
    ).feeds_none(),
    t(
        "removed_link_writes",
        Identity,
        "what each removed computer had changed, with what each kept write replaced, copied from \
         its write log when it was removed; \
         it goes with its removed entry, a sign-out takes it and a backup never carries it",
    ).feeds_none(),
    t(
        "linked_connections",
        Identity,
        "when each linked browser connected, from which address, by which route and what it said it \
         is, the last 50 per browser; it goes with its browser, a sign-out and a backup never \
         carries it",
    ).feeds_none(),
    t(
        "linked_watches",
        Identity,
        "the watches that said hello to this library, one row per platform; a sign-out takes \
         them and a backup never carries them",
    ).feeds_none(),
    t(
        "linked_refusals",
        Identity,
        "how many offers from an unlinked certificate arrived each day, a count with no sender",
    ).feeds_none(),
    t(
        "remote_identity",
        Device,
        "this phone's own certificate, which linked browsers pinned",
    ).feeds_none(),
    t(
        "file_track_checks",
        Derived,
        "the record count of an imported file of a synced ride against the server's, which says whether the file's track stands in for the download; rebuilt when the file is read again",
    ).feeds_none(),
    t(
        "stored_part_repairs",
        Derived,
        "the tracks and series of rides that failed their check, owed a repair from the kept original or the source, or marked as lost when neither holds them",
    ).feeds_none(),
    t(
        "temperature_checked",
        Derived,
        "the rides whose kept original has been read for the temperature it carries, so a file with none is decoded once; rebuilt when the original is read again",
    ).feeds_none(),
    t(
        "phone_series_checked",
        Derived,
        "the phone recordings whose file has been read for the series and clock an earlier save left out, so a file that cannot give them is read once; rebuilt when the file is read again",
    ).feeds_none(),
    t(
        "pack_state",
        Derived,
        "what the last ride pack run sealed for each month, the digest of its bytes and the rides it listed; a month with no row is sealed again",
    ).feeds_none(),
    t(
        "pack_carried",
        Derived,
        "each backup destination's record of the month packs it took, the key and target it took them under and the rides each holds",
    ).feeds_none(),
    t(
        "import_runs",
        Identity,
        "each import of files this library ran, where it came from, how far it walked and what \
         each outcome counted; a sign-out takes them and a backup never carries them",
    ).feeds_none(),
    t(
        "import_entries",
        Identity,
        "each entry of an import run by its number, its path, size, digest and what became of \
         it; a sign-out takes them and a backup never carries them",
    ).feeds_none(),
    t(
        "import_seen",
        Identity,
        "every file this library read, by the digest of its bytes, with what became of it and \
         what it said about its ride; a sign-out takes them and a backup never carries them",
    ).feeds_none(),
    t(
        "link_wakes",
        Device,
        "what this phone registered with the link relay for each link's wake, kept past its \
         link until the relay is told to remove it; a backup never carries them",
    ).feeds_none(),
    t(
        "strength_watch_link",
        Device,
        "where the watch following the live strength session stands: the last \
         event applied, the phone's moves and the plan last sent; a backup never \
         carries it",
    ).feeds_none(),
    mixed(
        "lift_pairs",
        Device,
        "each phone lift paired with a recording of it from elsewhere: the sets that \
         recording had before the phone's replaced them, and when the athlete parted the \
         pair by hand, after which the ride door pairs it with nothing again; a wipe \
         keeps the parting and empties the sets and the carried edit and labels",
        "the parting and the sets set aside, by the phone recording's id",
    ).feeds_none(),
    t(
        "remote_spent",
        Device,
        "the pairing secrets this phone has spent, each until its invitation \
         expires; a backup never carries them",
    ).feeds_none(),
    mixed(
        "recordings",
        Device,
        "rides this handset recorded, naming FIT files on its own disk",
        "the name, notes, effort and paired workout the athlete wrote, the keys that name the ride, and the state and reference of its ride's intervals.icu upload; the file paths and retry state stay",
    ).feeds(&[domain(Activities)]),
    t(
        "ride_uploads",
        Device,
        "where each ride is owed and where it has gone, one row per ride, target and account, with the retry state this handset's queue drives, kept after the target confirms the ride; a backup carries the state and reference of a recording's intervals.icu upload on its recording, and the retry state stays",
    ).feeds(&[domain(Activities)]),
    t(
        "heatmap_hidden_activities",
        Record,
        "the activities the athlete hid from the heatmap, which a sync that refills the activities does not restore",
    ).feeds(&[item(Activities, "activity_id")]),
    t(
        "activity_history",
        Record,
        "what changed on an activity and when this library noticed: figures a sync rewrote, \
         removals, joined and separated copies, edits and passed bests; kept past the activity \
         it names, until a sign-out",
    ).feeds(&[item(Activities, "activity_id")]),
    t(
        "activity_edits",
        Record,
        "the name, sport, description and effort the athlete set on an activity, laid over \
         every body a sync stores for it; what the source last said rides along so a cleared \
         field reads the source's again",
    ).feeds(&[item(Activities, "activity_id")]).losing(Loss::Details),
    t(
        "activity_labels",
        Record,
        "the labels the athlete put on an activity, each with its folded key, kept past the \
         activity's removal so a sync that stores it again finds them",
    ).feeds(&[item(Activities, "activity_id")]).losing(Loss::Details),
    t(
        "library_sources",
        Record,
        "the sources the athlete connected to the library, each with how it signs in, whose \
         account and whether it is connected now, a removed one kept and stamped; when it last \
         answered and where its pull stands are this device's, and a restore places neither",
    ).feeds_none(),
    t(
        "athlete_thresholds",
        Record,
        "the thresholds and profile figures the athlete set by hand, each from the day it holds, \
         and the dated figures each source gave, under that source",
    ).feeds(&[domain(Settings)]),
    t(
        "profile_values",
        Record,
        "the name, sex and birth date the athlete set, and those a source other than \
         intervals.icu supplied, one row per source and field",
    ).feeds(&[domain(Settings)]),
    t(
        "zone_settings",
        Record,
        "the zone bounds the athlete set by hand, one list per sport and kind",
    ).feeds(&[domain(Settings)]),
    t(
        "saved_views",
        Record,
        "the pages the athlete named and kept, each a name and a page address in the order they arranged them",
    ).feeds(&[domain(Settings)]),
    t(
        "week_plan_lines",
        Record,
        "the lines the athlete wrote for a week, each on a day of it or on none, with the past \
         activity a fill copied it from",
    ).feeds(&[domain(Calendar)]),
    t(
        "plan_workouts",
        Record,
        "the workout each plan entry owns, a copy of the saved one it came from, so a change to \
         that saved workout never rewrites a week",
    ).feeds(&[domain(Calendar)]),
    t(
        "plan_pairs",
        Record,
        "which plan entry the athlete said an activity answered, their line or a received event, \
         or that it was in no plan, over the source's own pairing; kept while the entry is not \
         held, until it is",
    ).feeds(&[domain(Calendar), item(Activities, "activity_id")]),
    t(
        "exercise_set_corrections",
        Record,
        "an exercise the athlete chose over the one the watch wrote, written onto the set again after every parse of its file",
    ).feeds(&[item(Strength, "activity_id")]).losing(Loss::Lifts),
    t("route_names", Record, "names the athlete typed").feeds(&[item(Routes, "route_id")]).losing(Loss::Named),
    t(
        "route_numbers",
        Record,
        "the number each route is shown under, which the athlete knows it by",
    ).feeds(&[item(Routes, "route_id")]),
    t(
        "route_history",
        Record,
        "what happened to a route and when: formed, joined, left, merged, absorbed, split, \
         dissolved and a new reference, with the activities each change moved; kept past the \
         route it names, until a sign-out",
    ).feeds(&[item(Routes, "route_id")]),
    t(
        "route_history_activity",
        Derived,
        "the activity ids each route history row names, kept level with the history by triggers",
    ).feeds_none(),
    t(
        "schema_migrations",
        Meta,
        "the migrations the library has applied, by name",
    ).feeds_none(),
    t("schema_info", Meta, "the schema version").feeds_none(),
    t(
        "library_rebuild_losses",
        Derived,
        "the activities a rebuild lost that no source sends again, by day, sport and source, under the rebuild that lost them; a sign-out empties it because it names the athlete's activities, no backup carries it, and a rebuild writes its own and does not copy the old file's",
    ).feeds_none(),
    t(
        "library_rebuilds",
        Meta,
        "why each of the last five rebuilds of the library file happened, with what it carried across; a sign-out keeps it and no backup carries it",
    ).feeds_none(),
    mixed(
        "section_activities",
        Derived,
        "the laps a detect cut, re-cut by the next one",
        "the `excluded` column is the athlete taking one lap out of a section",
    ).feeds(&[item(Sections, "section_id"), item(Activities, "activity_id")]),
    t(
        "section_geometry",
        Record,
        "the line each section had at each version, which no detect draws again",
    ).feeds(&[item(Sections, "section_id")]),
    t(
        "section_forced_matches",
        Record,
        "the rides the athlete attached to a section by hand",
    ).feeds(&[item(Sections, "section_id"), item(Activities, "activity_id")]),
    t(
        "section_history",
        Record,
        "the ledger of what happened to a section and when",
    ).feeds(&[item(Sections, "section_id")]).losing(Loss::Named),
    t(
        "section_history_activity",
        Derived,
        "the activity ids each ledger row names, kept level with the ledger by triggers",
    ).feeds_none(),
    t(
        "section_intents",
        Record,
        "hand cuts, trims and the athlete's own sections",
    ).feeds(&[domain(Sections)]).losing(Loss::Named),
    t(
        "section_rank_dirty",
        Derived,
        "the sections whose stored ranking inputs are owed a recompute",
    ).feeds_none(),
    t(
        "section_rank_dirty_activity",
        Derived,
        "the activities whose sections' stored ranking inputs are owed a recompute",
    ).feeds_none(),
    t(
        "lap_backfill_owed",
        Derived,
        "the activities whose laps the lap backfill owes a look, marked by every lap written and every stream stored",
    ).feeds_none(),
    t(
        "section_rank_measures",
        Derived,
        "what the catalogue ranking measured of each section from its riders' tracks, measured again from them",
    ).feeds_none(),
    t(
        "section_rank_inputs",
        Derived,
        "what the relevance ranking reads from each section's traversals, recomputed from them",
    ).feeds(&[item(Sections, "section_id")]),
    t(
        "section_numbers",
        Record,
        "the number each section is shown under, which the athlete knows it by",
    ).feeds(&[item(Sections, "section_id")]),
    t("section_pins", Record, "sections the athlete pinned").feeds(&[item(Sections, "section_id")]).losing(Loss::Named),
    t(
        "watch_section_choices",
        Record,
        "sections the athlete always includes on the watch or leaves off it",
    ).feeds_none().losing(Loss::Named),
    t(
        "strength_sessions",
        Record,
        "strength sessions recorded on the phone and the workouts the athlete saved; side \
         and groups reach no server and the sets reach none until an upload lands",
    ).feeds(&[domain(Strength)]).losing(Loss::Lifts),
    t(
        "strength_session_exercises",
        Record,
        "the exercises of a recorded or saved strength session, in order",
    ).feeds(&[domain(Strength)]).losing(Loss::Lifts),
    t(
        "strength_session_sets",
        Record,
        "the planned and done sets of a recorded or saved strength session, with side and warm-up",
    ).feeds(&[domain(Strength)]).losing(Loss::Lifts),
    t(
        "strength_session_groups",
        Record,
        "the rest planned after each group of exercises in a strength session",
    ).feeds(&[domain(Strength)]).losing(Loss::Lifts),
    t(
        "strength_session_rests",
        Record,
        "the rest periods of a recorded strength session as they happened",
    ).feeds(&[domain(Strength)]).losing(Loss::Lifts),
    t(
        "strength_watch_press",
        Record,
        "every press a watch sent for a recorded strength session, stored before it was \
         acknowledged, with what became of it, so a press held for the athlete is kept",
    ).feeds_none(),
    t(
        "strength_session_heart_rate",
        Record,
        "the heart rate readings taken while a strength session was live",
    ).feeds(&[domain(Strength)]).losing(Loss::Lifts),
    t(
        "strength_equipment_bars",
        Record,
        "the bars and dumbbell handles the athlete owns, in the order they listed them",
    ).feeds(&[domain(Strength)]).losing(Loss::Lifts),
    t(
        "strength_equipment_plates",
        Record,
        "the plates the athlete owns, a row per size with how many",
    ).feeds(&[domain(Strength)]).losing(Loss::Lifts),
    t(
        "strength_equipment_fixed",
        Record,
        "the fixed-weight dumbbells and kettlebells the athlete owns, a row per kind and weight",
    ).feeds(&[domain(Strength)]).losing(Loss::Lifts),
    t(
        "retired_section_ids",
        Derived,
        "each section the ledger lists as retired and whether it holds an archived row, kept by triggers on the ledger and the sections table",
    ).feeds_none(),
    t(
        "retired_section_counts",
        Derived,
        "how many retired sections hold an archived row and how many do not, kept by triggers",
    ).feeds_none(),
    t(
        "section_list_counts",
        Derived,
        "how many sections of each kind the catalogue holds, kept by triggers on the sections table",
    ).feeds_none(),
    mixed(
        "sections",
        Derived,
        "the catalogue a detect cuts",
        "rows the detector did not draw, which `DERIVED_SECTION_PREDICATE` is what excludes",
    ).feeds(&[owner(Sections, "id")]),
    t(
        "settings",
        Meta,
        "the store's own configuration, less the athlete id and detector keys a clear takes",
    ).feeds_unless(
        &[domain(Settings)],
        "key",
        crate::persistence::climb_bests::JUDGEMENT_OWED_KEY,
    ),
    t("signatures", Derived, "computed from the tracks").feeds_none(),
    t(
        "activity_lines",
        Derived,
        "each activity's track thinned for drawing many together, computed from the tracks",
    ).feeds(&[item(Series, "activity_id")]),
    t(
        "sport_settings",
        Mirror,
        "the sport settings body intervals.icu holds; a sync refills it",
    ).feeds(&[domain(Settings)]),
    t(
        "stream_bodies",
        Mirror,
        "raw server payloads, budget-trimmed and re-fetchable",
    ).feeds(&[item(Series, "activity_id")]),
    t(
        "time_streams",
        Mirror,
        "the server's time series for a track",
    ).feeds(&[item(Series, "activity_id")]),
    t(
        "wellness",
        Derived,
        "each wellness day as it shows, resolved from what each source holds of it",
    ).feeds(&[item(Wellness, "date")]),
    t(
        "wellness_computed",
        Derived,
        "the fitness series and eFTP earlier builds worked out of a day, which the pass at open clears",
    ).feeds_none(),
    t(
        "wellness_intervals",
        Mirror,
        "the wellness days intervals.icu holds, as it served them",
    ).feeds_none(),
    t(
        "wellness_upstream",
        Mirror,
        "the wellness days a Garmin key, a health platform or a file holds, a row per day and source, \
         with what the source answered of the day kept whole",
    ).feeds_none().unrefillable(),
];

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
    ("activity_history", Scoping::Whole(Metadata)),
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
    ("plan_pairs", Scoping::Whole(Metadata)),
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

/// What happens to a table's rows for an activity when two rows of one ride
/// settle onto one key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OnMerge {
    /// `ride_rows::move_record_rows` moves the rows to the key that stays.
    Follows,
    /// The rows are the going key's own and stay under it, with the reason.
    Stays(&'static str),
    /// The rows are dropped with the going key, with the reason.
    Dropped(&'static str),
}

/// Each table keyed by an activity that holds an athlete's decision or a
/// record, and what a merge does to it.
const MERGE_RULES: &[(&str, OnMerge)] = &[
    ("activity_edits", OnMerge::Follows),
    ("plan_pairs", OnMerge::Follows),
    ("activity_labels", OnMerge::Follows),
    ("heatmap_hidden_activities", OnMerge::Follows),
    ("exercise_set_corrections", OnMerge::Follows),
    ("manual_entries", OnMerge::Follows),
    ("section_forced_matches", OnMerge::Follows),
    ("section_activities", OnMerge::Follows),
    ("activity_matches", OnMerge::Follows),
    ("ride_sources", OnMerge::Follows),
    ("ride_originals", OnMerge::Follows),
    ("ride_original_extras", OnMerge::Follows),
    ("ride_uploads", OnMerge::Follows),
    (
        "ride_identity",
        OnMerge::Stays("it describes the going key's own body, which the merge removes"),
    ),
    (
        "removed_rides",
        OnMerge::Stays("it is the tombstone of the going key, written when that row is removed"),
    ),
    (
        "activity_history",
        OnMerge::Stays(
            "a row names the key the ride had when the change was written, and a read follows the join",
        ),
    ),
    (
        "import_entries",
        OnMerge::Stays(
            "it is the import run's own account of a file, whatever key the ride settles on",
        ),
    ),
    (
        "import_seen",
        OnMerge::Stays("it is what this library read of a file, whatever key the ride settles on"),
    ),
];

/// What a merge does to a table's rows, or `None` for a table that has not said.
pub fn merge_rule_of(name: &str) -> Option<OnMerge> {
    MERGE_RULES
        .iter()
        .find(|(n, _)| *n == name)
        .map(|(_, r)| *r)
}
