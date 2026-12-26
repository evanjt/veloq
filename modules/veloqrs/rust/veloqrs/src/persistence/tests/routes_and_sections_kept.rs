//! Scenario: an athlete's rides reach the library in some order, at once, one
//! at a time oldest or newest first, or in shuffled batches, the athlete names,
//! pins, cuts, merges and excludes on top of what the detect found, and the
//! library is then restored: from a whole export (sealed and open), from the
//! packs a backup destination holds, or from the record alone with the rides
//! synced again in the same order.
//!
//! Expected behaviour: every route and section shows the same name, members,
//! representative, bests, pins, ledger, badges and place in every list the
//! screens sort, whatever the order the rides came in. Its id and number are
//! held across every restore, and across two libraries grown apart its line,
//! members, representative and bests are held too. Every saved view opens the
//! same route or section. All of it is read through the screen reads, and
//! every row of the route history comes back with the restore.
//!
//! A route or section is matched across two libraries by its members, so an
//! id that came back different is one difference and not every difference.
//! A difference a fix still owes is one line of `ALLOWED` with the behaviour
//! behind it, and a line that no longer occurs fails the test, so the list
//! only shrinks.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use serde_json::Value;
use tracematch::GpsPoint;

use super::PersistentEngine;
use super::archive_import::{ArchiveKey, import_rides, prepare};
use super::export::BulkExportProgress;
use super::library_export::{LibraryExportForm, LibraryExportOptions, write_library_export};
use super::library_export_tests::{RECOVERY_KEY, sealing};
use crate::{FfiGroupSort, FfiRoutesScreenQuery, FfiSectionSort};

const ATHLETE: &str = "i-athlete";
const DAY: i64 = 86_400;
/// 2024-03-04, a Monday, at 08:00 UTC.
const FIRST_START: i64 = 1_709_539_200;
/// The arrivals a pending section change waits out before the view takes it.
const DEBOUNCE: usize = tracematch::sections::DEFAULT_K as usize;

// ---------------------------------------------------------------------------
// The rides
// ---------------------------------------------------------------------------

/// A course as the corners it turns at, latitude and longitude.
type Course = &'static [(f64, f64)];

/// Eight courses: two that share a trunk and part ways at its end, two that
/// meet end to start, and four on ground of their own.
const COURSES: [(&str, Course, usize); 8] = [
    ("a", &[(46.000, 7.000), (46.012, 7.000), (46.012, 7.012)], 4),
    ("b", &[(46.000, 7.000), (46.012, 7.000), (46.012, 6.988)], 4),
    ("c", &[(46.100, 7.000), (46.112, 7.000)], 3),
    ("d", &[(46.112, 7.000), (46.112, 7.016)], 3),
    ("e", &[(46.200, 7.000), (46.210, 7.006), (46.210, 7.018)], 3),
    ("f", &[(46.300, 7.000), (46.312, 7.000), (46.312, 7.010)], 3),
    ("g", &[(46.400, 7.000), (46.408, 7.012)], 3),
    ("h", &[(46.500, 7.000), (46.512, 7.000)], 4),
];

struct Ride {
    id: String,
    start: i64,
    points: Vec<GpsPoint>,
    /// Seconds between two points, so each ride takes its own time.
    pace: u32,
}

/// A course ridden for the `n`th time: a point about every ten metres, a
/// metre or two to the side each time, and off the micro-degree grid a stored
/// track is read back on.
fn ridden(course: Course, n: usize) -> Vec<GpsPoint> {
    let side = n as f64 * 0.000_015 + 0.000_000_37;
    let mut points = Vec::new();
    for pair in course.windows(2) {
        let ((lat0, lng0), (lat1, lng1)) = (pair[0], pair[1]);
        let steps = (((lat1 - lat0).abs() + (lng1 - lng0).abs()) / 0.000_1).round() as usize;
        for s in 0..steps {
            let t = s as f64 / steps as f64;
            points.push(GpsPoint {
                latitude: lat0 + (lat1 - lat0) * t + side * 0.3,
                longitude: lng0 + (lng1 - lng0) * t + side,
                elevation: Some(400.0 + points.len() as f64 * 0.4),
            });
        }
    }
    let (lat, lng) = course[course.len() - 1];
    points.push(GpsPoint {
        latitude: lat + side * 0.3,
        longitude: lng + side,
        elevation: Some(400.0 + points.len() as f64 * 0.4),
    });
    points
}

/// Every ride, nine days apart over eight months, the courses taken in turn.
/// The last ride of `h` starts at the same second as the one before it, as an
/// import and its upstream copy can.
fn rides() -> Vec<Ride> {
    let mut out = Vec::new();
    let mut day = 0;
    for round in 0..4 {
        for (c, (name, course, count)) in COURSES.iter().enumerate() {
            if round >= *count {
                continue;
            }
            let start = if *name == "h" && round == 3 {
                out.last().map_or(0, |r: &Ride| r.start)
            } else {
                day += 1;
                FIRST_START + day * 9 * DAY
            };
            out.push(Ride {
                id: format!("i{name}{round}"),
                start,
                points: ridden(course, round),
                pace: 2 + ((c + round) % 3) as u32,
            });
        }
    }
    out
}

/// Rides on ground of their own, dated after every other, one an arrival: the
/// arrivals that carry any pending section change to the view.
fn settling(label: &str) -> Vec<Ride> {
    (0..=DEBOUNCE)
        .map(|i| {
            let lat = -40.0 + i as f64;
            Ride {
                id: format!("i{label}{i}"),
                start: 4_102_444_800 + i as i64 * DAY,
                points: vec![
                    GpsPoint::new(lat, 150.0),
                    GpsPoint::new(lat, 150.000_5),
                    GpsPoint::new(lat, 150.001),
                ],
                pace: 30,
            }
        })
        .collect()
}

/// What a sync stores for one ride: the census row, the body with its
/// figures, the track and its time stream.
fn sync_ride(engine: &mut PersistentEngine, ride: &Ride) {
    let local = chrono::DateTime::from_timestamp(ride.start, 0)
        .unwrap()
        .format("%Y-%m-%dT%H:%M:%S")
        .to_string();
    engine
        .record_activity_census(
            ATHLETE,
            &[crate::net::types::ActivityCensusEntry {
                id: ride.id.clone(),
                start_date_local: Some(local.clone()),
                icu_sync_date: Some("2024-12-01T10:00:00Z".to_string()),
                has_latlng: true,
                ..Default::default()
            }],
        )
        .unwrap();
    let seconds = (ride.points.len() as u32 - 1) * ride.pace;
    let raw = serde_json::json!({
        "id": ride.id,
        "type": "Ride",
        "name": format!("Ride {}", ride.id),
        "start_date_local": local,
        "distance": tracematch::matching::calculate_route_distance(&ride.points),
        "moving_time": seconds,
        "elapsed_time": seconds,
    })
    .to_string();
    engine
        .store_synced_activity_bodies(
            ATHLETE,
            &[(ride.id.clone(), ride.start, raw.clone())],
            std::slice::from_ref(&ride.id),
            vec![crate::net::intervals::metrics_from_body(&raw, ride.start, &ride.id).unwrap()],
        )
        .unwrap();
    engine
        .add_activity(ride.id.clone(), ride.points.clone(), "Ride".to_string())
        .unwrap();
    engine
        .record_elevation_state(&[(ride.id.clone(), super::ELEVATION_STATE_UNAVAILABLE)])
        .unwrap();
    let times: Vec<u32> = (0..ride.points.len() as u32)
        .map(|i| i * ride.pace)
        .collect();
    engine.store_time_stream(&ride.id, &times).unwrap();
}

/// The detect a sync runs after it stores rides, applied, the record rows
/// that wait for ground placed on it, the routes grouped again, and the
/// rankings and badges brought up to the traversals.
fn settle(engine: &mut PersistentEngine) {
    crate::test_globals::wait_for_regroup_workers();
    let (main, update) = engine.detect_sections_background().recv_with_cache();
    let (sections, processed) = main.expect("the detect ran");
    engine
        .apply_sections_with_cache(sections, update)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("processed ids");
    engine.retry_record_restore().expect("placing waiting rows");
    let _ = engine.get_groups().len();
    engine.refresh_section_rank_inputs();
    engine.recompute_activity_indicators().unwrap();
}

// ---------------------------------------------------------------------------
// Arrival
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Arrival {
    AtOnce,
    OldestFirst,
    NewestFirst,
    ShuffledBatches,
}

const ARRIVALS: [Arrival; 4] = [
    Arrival::AtOnce,
    Arrival::OldestFirst,
    Arrival::NewestFirst,
    Arrival::ShuffledBatches,
];

/// A fixed shuffle of `n` places.
fn shuffled(n: usize, seed: u64) -> Vec<usize> {
    let mut order: Vec<usize> = (0..n).collect();
    let mut s = seed;
    for i in (1..n).rev() {
        s = s
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        order.swap(i, ((s >> 33) as usize) % (i + 1));
    }
    order
}

/// The batches `n` things arrive in, each a list of places in date order.
fn batches(n: usize, arrival: Arrival) -> Vec<Vec<usize>> {
    match arrival {
        Arrival::AtOnce => vec![(0..n).collect()],
        Arrival::OldestFirst => (0..n).map(|i| vec![i]).collect(),
        Arrival::NewestFirst => (0..n).rev().map(|i| vec![i]).collect(),
        Arrival::ShuffledBatches => shuffled(n, 0x5eed)
            .chunks(5)
            .map(<[usize]>::to_vec)
            .collect(),
    }
}

/// The rides stored in `arrival`'s batches, the sync's derive after each.
fn arrive(engine: &mut PersistentEngine, rides: &[Ride], arrival: Arrival) {
    for batch in batches(rides.len(), arrival) {
        for &i in &batch {
            sync_ride(engine, &rides[i]);
        }
        settle(engine);
    }
}

// ---------------------------------------------------------------------------
// The library
// ---------------------------------------------------------------------------

/// The visible section of `kind` holding `ride` with the most visits, the
/// longest first among equals.
fn section_holding(engine: &PersistentEngine, ride: &str, kind: &str) -> String {
    let mut statement = engine
        .db
        .prepare(
            "SELECT s.id FROM sections s
             JOIN section_activities sa ON sa.section_id = s.id
             WHERE sa.activity_id = ?1 AND s.section_type = ?2 AND s.disabled = 0
               AND s.superseded_by IS NULL
             ORDER BY s.visit_count DESC, s.distance_meters DESC, s.polyline_json",
        )
        .unwrap();
    statement
        .query_row([ride, kind], |r| r.get(0))
        .unwrap_or_else(|_| panic!("no {kind} section holds {ride}"))
}

fn route_holding(engine: &mut PersistentEngine, ride: &str) -> String {
    engine
        .get_groups()
        .iter()
        .find(|g| g.activity_ids.iter().any(|a| a == ride))
        .unwrap_or_else(|| panic!("no route holds {ride}"))
        .group_id
        .clone()
}

/// A hand-cut section over points `from..=to` of `ride`'s track.
fn cut(
    engine: &mut PersistentEngine,
    ride: &str,
    from: u32,
    to: u32,
    name: Option<&str>,
) -> String {
    let track = engine.get_gps_track(ride).unwrap();
    let line = track[from as usize..=to as usize].to_vec();
    engine
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".to_string(),
            distance_meters: tracematch::matching::calculate_route_distance(&line),
            polyline: line,
            name: name.map(str::to_string),
            source_activity_id: Some(ride.to_string()),
            start_index: Some(from),
            end_index: Some(to),
        })
        .unwrap()
}

/// What the athlete made on top of what the detect found, aimed by ground so
/// every library takes the same edits whatever ids it minted.
fn athlete_work(engine: &mut PersistentEngine) {
    let now = FIRST_START + 300 * DAY;

    let named = section_holding(engine, "ie0", "auto");
    engine
        .set_section_name(&named, Some("Quarry climb"))
        .unwrap();
    engine.exclude_activity_from_section(&named, "ie2").unwrap();

    let pinned = section_holding(engine, "if0", "auto");
    let version: i64 = engine
        .db
        .query_row(
            "SELECT MAX(version) FROM section_geometry WHERE section_id = ?1",
            [&pinned],
            |r| r.get(0),
        )
        .unwrap();
    assert!(engine.pin_section_geometry(&pinned, version).unwrap());

    // A number is held for life, so the nearest an athlete comes to
    // renumbering is a name typed back to the section's own handle, which
    // shows it under its number again.
    let handled = section_holding(engine, "ih0", "auto");
    engine
        .set_section_name(&handled, Some("Harbour road"))
        .unwrap();
    let handle = format!(
        "Section {}",
        number(engine, "section_numbers", "section_id", &handled)
    );
    engine.set_section_name(&handled, Some(&handle)).unwrap();

    let removed = section_holding(engine, "ig0", "auto");
    engine.disable_section(&removed).unwrap();

    let first = section_holding(engine, "ic0", "auto");
    let second = section_holding(engine, "id0", "auto");
    engine.merge_user_sections(&first, &second).unwrap();

    let sprint = cut(engine, "ih0", 30, 100, Some("Harbour sprint"));
    let unnamed = cut(engine, "ig0", 20, 80, None);
    cut(engine, "ia0", 10, 60, None);
    let renamed = cut(engine, "if0", 10, 70, Some("Ridge"));
    engine
        .set_section_name(&renamed, Some("Ridge start"))
        .unwrap();

    let loop_route = route_holding(engine, "ia0");
    engine
        .set_route_name(&loop_route, Some("Lake loop"))
        .unwrap();
    let chosen = route_holding(engine, "ib0");
    engine.set_route_representative(&chosen, "ib2").unwrap();
    let trimmed = route_holding(engine, "ih0");
    engine.exclude_activity_from_route(&trimmed, "ih1").unwrap();

    for (name, address) in [
        ("Lake loop", format!("#/route/{loop_route}")),
        ("Chosen line", format!("#/route/{chosen}")),
        ("Quarry", format!("#/section/{named}")),
        ("Sprint", format!("#/section/{sprint}")),
        ("Unnamed cut", format!("#/section/{unnamed}")),
    ] {
        super::saved_views::save(&engine.db, name, &address, now).unwrap();
    }
    settle(engine);
}

/// A library grown from every ride in `arrival`'s batches, settled, and
/// worked on by the athlete.
fn grown(path: &Path, arrival: Arrival) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine.sign_in_for_test(ATHLETE).unwrap();
    let mut config = engine.get_section_config();
    config.min_activities = 3;
    engine.set_section_config(config).unwrap();
    arrive(&mut engine, &rides(), arrival);
    arrive(&mut engine, &settling("z"), Arrival::OldestFirst);
    athlete_work(&mut engine);
    engine
}

// ---------------------------------------------------------------------------
// Restore paths
// ---------------------------------------------------------------------------

/// The way a library came to be compared with the one it should equal.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Way {
    /// A library given its rides one at a time in date order, against the one
    /// given every ride at once, which folds them in date order: the same
    /// rides in the same sequence.
    InDateOrder,
    /// A library given its rides newest first or in shuffled batches, against
    /// the one given every ride at once.
    OutOfOrder,
    SealedExport,
    OpenExport,
    Destination,
    Metadata,
}

/// A whole-library export of `engine` in `form`.
fn exported(engine: &PersistentEngine, dir: &Path, form: LibraryExportForm) -> PathBuf {
    let path = dir.join("library.zip");
    let sealing = sealing();
    write_library_export(
        &engine.db,
        path.to_str().unwrap(),
        LibraryExportOptions {
            since: None,
            until: None,
            form,
        },
        (form == LibraryExportForm::Encrypted).then_some(&sealing),
        &BulkExportProgress::default(),
    )
    .unwrap();
    path
}

/// The export's record, then every ride it carries at once, as the restore
/// of an export file runs.
fn from_export(source: &PersistentEngine, dir: &Path, form: LibraryExportForm) -> PersistentEngine {
    let archive = exported(source, dir, form);
    let path = dir.join("restored.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let key = match form {
        LibraryExportForm::Encrypted => ArchiveKey::Secret(RECOVERY_KEY.as_bytes()),
        _ => ArchiveKey::None,
    };
    let prepared = prepare(&archive, key).unwrap();
    let record = prepared
        .record
        .as_ref()
        .expect("the archive holds a record");
    engine
        .restore_record_payload(record.payload.clone())
        .unwrap();
    let rides = import_rides(&engine.db, &archive, &prepared, &mut |name, _| {
        panic!("{name} holds no rows, every ride of this library has them")
    })
    .unwrap();
    assert_eq!(rides.refused, 0, "a ride was refused");
    let mut engine = reopened(engine, &path);
    settle(&mut engine);
    engine
}

/// The record a backup carries, restored on a fresh engine.
fn record_restored(source: &PersistentEngine, path: &Path) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let payload = super::record_backup::collect_record_payload(&source.db).unwrap();
    engine.restore_record_payload(payload).unwrap();
    engine
}

/// The library opened again, as the next launch opens it after rides landed
/// on the database through a connection of their own.
fn reopened(engine: PersistentEngine, path: &Path) -> PersistentEngine {
    drop(engine);
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine.load().unwrap();
    engine
}

/// The record, then the packs a destination holds, a month or more at a time
/// in `arrival`'s order, the library deriving after each.
fn from_destination(source: &PersistentEngine, dir: &Path, arrival: Arrival) -> PersistentEngine {
    use super::seal::pack::manifest_name;
    use super::seal::pack_restore::{import_pack, read_pack_offer};
    use super::seal::tests::{Counter, cheap_sealing};

    let staging = dir.join("destination");
    std::fs::create_dir_all(&staging).unwrap();
    let sealing = cheap_sealing(b"destination");
    super::seal::pack_run::run_pack_backup(
        &source.db,
        &staging,
        &sealing,
        &mut Counter(9),
        &|| None,
        &[],
    )
    .unwrap();
    let manifest = std::fs::read(staging.join(manifest_name(&sealing.key_id))).unwrap();
    let offer = read_pack_offer(&manifest, &sealing.dek).unwrap();
    let mut months: Vec<String> = offer.packs.iter().map(|p| p.name.clone()).collect();
    // The offer lists the newest month first.
    months.reverse();

    let path = dir.join("restored.db");
    let mut engine = record_restored(source, &path);
    for batch in batches(months.len(), arrival) {
        for &i in &batch {
            let bytes = std::fs::read(staging.join(&months[i])).unwrap();
            import_pack(&engine.db, &bytes, &sealing.dek).unwrap();
        }
        engine = reopened(engine, &path);
        settle(&mut engine);
    }
    engine
}

/// The record alone, then every ride synced again from intervals.icu in
/// `arrival`'s order.
fn from_metadata(source: &PersistentEngine, dir: &Path, arrival: Arrival) -> PersistentEngine {
    let path = dir.join("restored.db");
    let mut engine = record_restored(source, &path);
    let mut all = rides();
    all.extend(settling("z"));
    arrive(&mut engine, &all, arrival);
    engine
}

fn restored(source: &PersistentEngine, dir: &Path, how: Way, arrival: Arrival) -> PersistentEngine {
    match how {
        Way::InDateOrder | Way::OutOfOrder => {
            unreachable!("an arrival is compared between grown libraries")
        }
        Way::SealedExport => from_export(source, dir, LibraryExportForm::Encrypted),
        Way::OpenExport => from_export(source, dir, LibraryExportForm::Decrypted),
        Way::Destination => from_destination(source, dir, arrival),
        Way::Metadata => from_metadata(source, dir, arrival),
    }
}

// ---------------------------------------------------------------------------
// What the athlete sees
// ---------------------------------------------------------------------------

/// What the screens show of one route or section, fact by fact.
type Facts = BTreeMap<&'static str, String>;

#[derive(Default)]
struct Shown {
    routes: BTreeMap<String, Facts>,
    sections: BTreeMap<String, Facts>,
    /// Each section's stored versions by number, with the milestone mark the
    /// library holds on each.
    milestones: BTreeMap<String, BTreeMap<String, bool>>,
    /// Each saved view's name, with the route or section it opens.
    saved_views: BTreeMap<String, String>,
    /// The figures of the sections that left the list: removed by the athlete,
    /// and retired with their ledger kept.
    gone: Facts,
    /// Every route history row: its route, time, kind, details and whether it
    /// is told, the routes it names keyed by their members.
    route_history: BTreeSet<String>,
}

fn digest(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// `value` with every route and section id it holds replaced by the members
/// that route or section is matched on, so an id that came back different is
/// read as the one difference it is.
fn by_members(value: Value, ids: &HashMap<String, String>) -> Value {
    match value {
        Value::String(s) => Value::String(ids.get(&s).cloned().unwrap_or(s)),
        Value::Array(items) => {
            Value::Array(items.into_iter().map(|v| by_members(v, ids)).collect())
        }
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(k, v)| (k, by_members(v, ids)))
                .collect(),
        ),
        other => other,
    }
}

fn text(value: impl serde::Serialize, ids: &HashMap<String, String>) -> String {
    by_members(serde_json::to_value(value).unwrap(), ids).to_string()
}

/// The number a route or section holds, which its label shows when it has no
/// name of its own: read where it is stored, since a named one shows none.
fn number(engine: &PersistentEngine, table: &str, column: &str, id: &str) -> String {
    engine
        .db
        .query_row(
            &format!("SELECT number FROM {table} WHERE {column} = ?1"),
            [id],
            |r| r.get::<_, i64>(0),
        )
        .map_or_else(|_| "none".to_string(), |n| n.to_string())
}

fn query() -> FfiRoutesScreenQuery {
    FfiRoutesScreenQuery {
        group_limit: 1_000,
        section_limit: 1_000,
        min_group_activity_count: 2,
        ..FfiRoutesScreenQuery::default()
    }
}

const GROUP_SORTS: [FfiGroupSort; 3] = [
    FfiGroupSort::Activities,
    FfiGroupSort::Distance,
    FfiGroupSort::Name,
];
const SECTION_SORTS: [FfiSectionSort; 6] = [
    FfiSectionSort::Signature,
    FfiSectionSort::Visits,
    FfiSectionSort::Distance,
    FfiSectionSort::Name,
    FfiSectionSort::Best,
    FfiSectionSort::Last,
];

/// Every route and section as the screens show it, keyed by its members.
fn shown(engine: &PersistentEngine) -> Shown {
    crate::persistence::read_cache::clear();
    let list = super::routes_screen::routes_screen_data(&engine.db, query(), false);

    // Each route and section keyed by its members; two sections on the same
    // rides are told apart by their length.
    let mut ids: HashMap<String, String> = HashMap::new();
    for g in &list.groups {
        let detail = engine.route_detail_data(&g.group_id);
        let mut members = detail.group.map(|g| g.activity_ids).unwrap_or_default();
        members.sort();
        let key = format!("route [{}]", members.join(","));
        ids.insert(g.group_id.clone(), key);
    }
    let mut section_details = BTreeMap::new();
    let mut keyed: Vec<(String, f64, String)> = Vec::new();
    for s in &list.sections {
        let detail = engine.section_detail_data(&s.id);
        let mut members = detail
            .section
            .as_ref()
            .map(|d| d.activity_ids.clone())
            .unwrap_or_default();
        members.sort();
        keyed.push((
            format!("{} [{}]", s.section_type, members.join(",")),
            s.distance_meters,
            s.id.clone(),
        ));
        section_details.insert(s.id.clone(), detail);
    }
    keyed.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
    let mut seen: BTreeMap<String, usize> = BTreeMap::new();
    for (key, _, id) in &keyed {
        let n = seen.entry(key.clone()).or_default();
        *n += 1;
        let key = if *n == 1 {
            key.clone()
        } else {
            format!("{key} #{n}")
        };
        ids.insert(id.clone(), key);
    }

    let route_places: Vec<Vec<String>> = GROUP_SORTS
        .iter()
        .map(|sort| {
            let q = FfiRoutesScreenQuery {
                group_sort: *sort,
                ..query()
            };
            super::routes_screen::routes_screen_data(&engine.db, q, false)
                .groups
                .into_iter()
                .map(|g| g.group_id)
                .collect()
        })
        .collect();
    let section_places: Vec<Vec<String>> = SECTION_SORTS
        .iter()
        .map(|sort| {
            let q = FfiRoutesScreenQuery {
                section_sort: *sort,
                ..query()
            };
            super::routes_screen::routes_screen_data(&engine.db, q, false)
                .sections
                .into_iter()
                .map(|s| s.id)
                .collect()
        })
        .collect();
    let place = |lists: &[Vec<String>], id: &str| -> String {
        lists
            .iter()
            .map(|l| {
                l.iter()
                    .position(|x| x == id)
                    .map_or("-".to_string(), |p| p.to_string())
            })
            .collect::<Vec<_>>()
            .join(" ")
    };

    let mut rides: BTreeMap<String, crate::FfiActivityDetailData> = BTreeMap::new();
    let mut ride = |id: &str| -> crate::FfiActivityDetailData {
        rides
            .entry(id.to_string())
            .or_insert_with(|| engine.activity_detail_data(id, 2))
            .clone()
    };

    let mut out = Shown::default();
    for g in &list.groups {
        let key = &ids[&g.group_id];
        let detail = engine.route_detail_data(&g.group_id);
        let group = detail.group.clone().expect("a listed route reads");
        let mut excluded: Vec<String> = detail
            .excluded_attempts
            .iter()
            .map(|a| a.activity_id.clone())
            .collect();
        excluded.sort();
        let performance = engine.route_detail_performance(&g.group_id, 0, None, None);
        let mut badges = Vec::new();
        let mut members = group.activity_ids.clone();
        members.sort();
        for member in &members {
            for h in ride(member).highlights.route_highlights {
                if h.route_id == g.group_id {
                    badges.push(text(&h, &ids));
                }
            }
        }
        let mut facts = Facts::new();
        facts.insert("id", g.group_id.clone());
        facts.insert(
            "number",
            number(engine, "route_numbers", "route_id", &g.group_id),
        );
        facts.insert("name", format!("{:?}", g.custom_name));
        facts.insert("members", format!("{members:?} excluded {excluded:?}"));
        facts.insert("representative", group.representative_id.clone());
        facts.insert(
            "bests",
            text(
                (&performance.best_efforts, &performance.record_progression),
                &ids,
            ),
        );
        facts.insert("badges", badges.join(" "));
        facts.insert("list place", place(&route_places, &g.group_id));
        out.routes.insert(key.clone(), facts);
    }

    for s in &list.sections {
        let key = &ids[&s.id];
        let detail = &section_details[&s.id];
        let section = detail.section.clone().expect("a listed section reads");
        let mut members = section.activity_ids.clone();
        members.sort();
        let mut excluded = detail.excluded_activity_ids.clone();
        excluded.sort();
        let performance = engine.section_detail_performance(&s.id, 0, None, None);
        let mut badges = Vec::new();
        let mut ride_places = Vec::new();
        for member in &members {
            let data = ride(member);
            for i in &data.highlights.indicators {
                if i.target_id == s.id {
                    badges.push(format!(
                        "{member} {} {} {} {}",
                        i.indicator_type, i.direction, i.trend, i.lap_time
                    ));
                }
            }
            for e in &data.encounters {
                if e.section_id == s.id {
                    badges.push(format!(
                        "{member} {} pr={} rank={:?}",
                        e.direction, e.is_pr, e.rank
                    ));
                }
            }
            ride_places.push(format!(
                "{member}:{}",
                data.matched_sections
                    .iter()
                    .position(|m| m.id == s.id)
                    .map_or("-".to_string(), |p| p.to_string())
            ));
        }
        let versions: Vec<String> = detail
            .geometry_versions
            .iter()
            .map(|v| format!("{} pinned={}", v.version, v.pinned))
            .collect();
        // A row folds into another by that row's id in this library's
        // ledger table, so it is read as the other row's place in the ledger.
        let ledger = engine.linked_section_history(&s.id);
        let place_of = |id: f64| ledger.iter().position(|e| e.id == id);
        let history: Vec<String> = ledger
            .iter()
            .map(|e| {
                let mut details = e.details.clone();
                if let Some(summary) = details.as_mut().and_then(|d| d.summary.as_mut()) {
                    summary.folded_into = summary
                        .folded_into
                        .map(|id| place_of(id).map_or(-1.0, |place| place as f64));
                }
                format!(
                    "{} {} {:?}",
                    e.kind,
                    text(&details, &ids),
                    e.geometry_version
                )
            })
            .collect();
        let times: Vec<String> = ledger
            .iter()
            .map(|e| e.at.clone())
            .chain(
                detail
                    .geometry_versions
                    .iter()
                    .map(|v| v.created_at.clone()),
            )
            .collect();
        let mut facts = Facts::new();
        facts.insert("id", s.id.clone());
        facts.insert(
            "number",
            number(engine, "section_numbers", "section_id", &s.id),
        );
        facts.insert("name", format!("{:?}", s.name));
        facts.insert(
            "kind",
            format!(
                "{} user={} disabled={} superseded_by={}",
                s.section_type,
                s.is_user_defined,
                s.disabled,
                text(&s.superseded_by, &ids)
            ),
        );
        facts.insert(
            "line",
            format!(
                "{:.3} m {:016x}",
                s.distance_meters,
                digest(&s.encoded_polyline)
            ),
        );
        facts.insert("members", format!("{members:?} excluded {excluded:?}"));
        facts.insert(
            "representative",
            format!("{:?}", section.representative_activity_id),
        );
        facts.insert(
            "bests",
            text(
                (
                    &performance.best_efforts,
                    &performance.record_progression,
                    performance.best_forward_is_record,
                    performance.best_reverse_is_record,
                ),
                &ids,
            ),
        );
        facts.insert("pins", format!("{:?} {versions:?}", detail.pinned_version));
        facts.insert("ledger", history.join(" | "));
        facts.insert("ledger times", times.join(" "));
        facts.insert("badges", badges.join(" | "));
        facts.insert("list place", place(&section_places, &s.id));
        facts.insert("place in a ride", ride_places.join(" "));
        out.sections.insert(key.clone(), facts);
        out.milestones.insert(
            key.clone(),
            detail
                .geometry_versions
                .iter()
                .map(|v| (v.version.to_string(), v.milestone))
                .collect(),
        );
    }

    out.gone.insert("removed", list.removed_count.to_string());
    out.gone.insert(
        "retired",
        format!(
            "{} archived {}",
            list.ledger_retired_count, list.archived_retired_count
        ),
    );

    let mut stmt = engine
        .db
        .prepare("SELECT route_id, at, kind, details, quiet FROM route_history")
        .unwrap();
    out.route_history = stmt
        .query_map([], |row| {
            let route: String = row.get(0)?;
            let at: String = row.get(1)?;
            let kind: String = row.get(2)?;
            let details: Option<String> = row.get(3)?;
            let quiet: bool = row.get(4)?;
            let details = details
                .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
                .map_or_else(String::new, |d| by_members(d, &ids).to_string());
            let route = ids.get(&route).cloned().unwrap_or(route);
            Ok(format!("{route} {at} {kind} {details} quiet={quiet}"))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    drop(stmt);

    for view in super::saved_views::list(&engine.db).unwrap() {
        let target = view
            .address
            .rsplit_once('/')
            .and_then(|(_, id)| ids.get(id).cloned())
            .unwrap_or_else(|| format!("nothing ({})", view.address));
        out.saved_views.insert(view.name, target);
    }
    out
}

// ---------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------

/// A fact of a route or a section that came back different by a path, or
/// `PRESENT` for one shown by one library and not the other.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Difference {
    path: Way,
    kind: &'static str,
    fact: &'static str,
}

const PRESENT: &str = "(present)";

/// The fact a version's milestone mark is compared under, apart from the
/// version list, so a flipped mark is its own difference.
const MILESTONE: &str = "milestone";

/// Whether `fact` of the route or section under `key` is held equal on
/// `path`. Two libraries grown apart are each worked on by the athlete at
/// their own time, so the times their ledgers record differ, and so does the
/// id of each hand-cut section, which is the time it was cut.
fn compared(path: Way, key: &str, fact: &str) -> bool {
    let grown_apart = matches!(path, Way::InDateOrder | Way::OutOfOrder);
    !grown_apart || !(fact == "ledger times" || (fact == "id" && key.starts_with("custom ")))
}

fn compare(
    path: Way,
    label: &str,
    before: &Shown,
    after: &Shown,
    found: &mut BTreeSet<Difference>,
    report: &mut Vec<String>,
) {
    for (kind, old, new) in [
        ("route", &before.routes, &after.routes),
        ("section", &before.sections, &after.sections),
    ] {
        for key in old.keys().filter(|k| !new.contains_key(*k)) {
            found.insert(Difference {
                path,
                kind,
                fact: PRESENT,
            });
            report.push(format!(
                    "{label}: {kind} missing {key} {:?}",
                    old[key]
                        .iter()
                        .filter(|(f, _)| ["id", "name", "kind", "members", "number", "line"]
                            .contains(f))
                        .collect::<Vec<_>>()
                ));
        }
        for key in new.keys().filter(|k| !old.contains_key(*k)) {
            found.insert(Difference {
                path,
                kind,
                fact: PRESENT,
            });
            report.push(format!(
                    "{label}: {kind} extra {key} {:?}",
                    new[key]
                        .iter()
                        .filter(|(f, _)| ["id", "name", "kind", "members", "number", "line"]
                            .contains(f))
                        .collect::<Vec<_>>()
                ));
        }
        for (key, facts) in old {
            let Some(back) = new.get(key) else { continue };
            for (fact, value) in facts.iter().filter(|(f, _)| compared(path, key, f)) {
                let other = back.get(fact).map_or("(none)", String::as_str);
                if other != value {
                    found.insert(Difference { path, kind, fact });
                    report.push(format!(
                        "{label}: {kind} {key} {fact}: {value} became {other}"
                    ));
                }
            }
        }
    }
    for (key, marks) in &before.milestones {
        let Some(back) = after.milestones.get(key) else {
            continue;
        };
        for (version, mark) in marks {
            let Some(other) = back.get(version) else {
                continue;
            };
            if other != mark {
                found.insert(Difference {
                    path,
                    kind: "section",
                    fact: MILESTONE,
                });
                report.push(format!(
                    "{label}: section {key} version {version} milestone {mark} became {other}"
                ));
            }
        }
    }
    for (fact, value) in &before.gone {
        let back = after.gone.get(fact).map_or("(none)", String::as_str);
        if back != value {
            found.insert(Difference {
                path,
                kind: "sections gone",
                fact,
            });
            report.push(format!(
                "{label}: sections gone {fact}: {value} became {back}"
            ));
        }
    }
    for (name, target) in &before.saved_views {
        let back = after
            .saved_views
            .get(name)
            .map_or("(no view)", String::as_str);
        if back != target {
            found.insert(Difference {
                path,
                kind: "saved view",
                fact: "target",
            });
            report.push(format!(
                "{label}: saved view {name:?} opened {target}, now {back}"
            ));
        }
    }
}

// ---------------------------------------------------------------------------
// What a fix still owes
// ---------------------------------------------------------------------------

/// A difference that occurs today on each of the paths named: the kind, the
/// fact and every behaviour behind it. A line goes when its behaviours are
/// fixed, and the test fails until it does, on every path it names.
type Allowed = (
    &'static [Way],
    &'static str,
    &'static str,
    &'static [&'static str],
);

const EXPORTS: &[Way] = &[Way::SealedExport, Way::OpenExport];
/// The restores whose rides land after the record, a pack or a sync at a
/// time.
const OVER_PASSES: &[Way] = &[Way::Destination, Way::Metadata];
const GROWN_APART: &[Way] = &[Way::InDateOrder, Way::OutOfOrder];
const OUT_OF_ORDER: &[Way] = &[Way::OutOfOrder];
const IN_ORDER: &[Way] = &[Way::InDateOrder];

// What two libraries grown apart may show differently, as decided: lines,
// splits and members agree in every order, and ids and numbers agree only
// across a restore of one library.
const OTHER_SEQUENCE: &str = "rides that arrive newest first or in shuffled batches mint ids \
    and numbers in the order the ground was first seen, and every numbered label, badge label \
    and list order by name or by id follows them";
const HISTORY: &str = "a ledger records the re-cuts, splits and retirements its library lived \
    through, and the versions and retired sections they left, so two histories read apart";
const IN_DATE_ORDER: &str = "one fold of every ride cuts one catalogue, and a library grown one \
    ride at a time shows and retires sections along the way, each keeping its number for good, \
    so the numbers and a split child's id follow the history a library lived through, and every \
    numbered label and list order by name or by id follows them. A name the athlete typed is not \
    in it";

// What a fix still owes.
const RANKS_RECOMPUTED: &str = "a restore keeps every section id and recomputes the pooled \
    rank, so a section the library left unranked, or ranked from an earlier pooling, takes \
    another place in the lists ordered by it";

const ALLOWED: &[Allowed] = &[
    (OUT_OF_ORDER, "route", "id", &[OTHER_SEQUENCE]),
    (OUT_OF_ORDER, "route", "number", &[OTHER_SEQUENCE]),
    (OUT_OF_ORDER, "route", "name", &[OTHER_SEQUENCE]),
    (OUT_OF_ORDER, "route", "badges", &[OTHER_SEQUENCE]),
    (OUT_OF_ORDER, "route", "list place", &[OTHER_SEQUENCE]),
    (OUT_OF_ORDER, "section", "id", &[OTHER_SEQUENCE]),
    (OUT_OF_ORDER, "section", "number", &[OTHER_SEQUENCE]),
    (OUT_OF_ORDER, "section", "name", &[OTHER_SEQUENCE]),
    (OUT_OF_ORDER, "section", "list place", &[OTHER_SEQUENCE]),
    (GROWN_APART, "section", "ledger", &[HISTORY]),
    (GROWN_APART, "section", "pins", &[HISTORY]),
    (OUT_OF_ORDER, "section", MILESTONE, &[HISTORY]),
    (GROWN_APART, "sections gone", "retired", &[HISTORY]),
    (IN_ORDER, "section", "id", &[IN_DATE_ORDER]),
    (IN_ORDER, "section", "number", &[IN_DATE_ORDER]),
    (IN_ORDER, "section", "name", &[IN_DATE_ORDER]),
    (IN_ORDER, "section", "list place", &[IN_DATE_ORDER]),
    (EXPORTS, "section", "list place", &[RANKS_RECOMPUTED]),
    (OVER_PASSES, "section", "list place", &[RANKS_RECOMPUTED]),
];

/// The libraries compared in the core case: every ride at once against the
/// shuffled batches, the arrival that departs furthest from date order.
const SAMPLED_ARRIVALS: [Arrival; 2] = [Arrival::AtOnce, Arrival::ShuffledBatches];

#[test]
fn a_sampled_arrival_is_shown_the_same_after_any_restore() {
    shown_the_same_after_restore(&SAMPLED_ARRIVALS);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_route_and_section_is_shown_the_same_after_any_arrival_and_any_restore() {
    shown_the_same_after_restore(&ARRIVALS);
}

fn shown_the_same_after_restore(arrivals: &[Arrival]) {
    let _serial = crate::test_globals::serial_global_state();
    let mut found = BTreeSet::new();
    let mut report = Vec::new();

    let dirs: Vec<tempfile::TempDir> = arrivals
        .iter()
        .map(|_| tempfile::tempdir().unwrap())
        .collect();
    let sources: Vec<PersistentEngine> = arrivals
        .iter()
        .zip(&dirs)
        .map(|(arrival, dir)| grown(&dir.path().join("library.db"), *arrival))
        .collect();
    let views: Vec<Shown> = sources.iter().map(shown).collect();
    assert!(
        views[0].routes.len() >= 8 && views[0].sections.len() >= 12,
        "the library shows {} routes and {} sections, too few to prove anything",
        views[0].routes.len(),
        views[0].sections.len()
    );
    for (arrival, view) in arrivals.iter().zip(&views).skip(1) {
        let path = if *arrival == Arrival::OldestFirst {
            Way::InDateOrder
        } else {
            Way::OutOfOrder
        };
        compare(
            path,
            &format!("{arrival:?} against AtOnce"),
            &views[0],
            view,
            &mut found,
            &mut report,
        );
    }

    // A time the restore stamps differs only when it runs in a later second
    // than the library was built.
    std::thread::sleep(std::time::Duration::from_millis(1_100));
    for how in [
        Way::SealedExport,
        Way::OpenExport,
        Way::Destination,
        Way::Metadata,
    ] {
        for ((arrival, source), before) in arrivals.iter().zip(&sources).zip(&views) {
            let dir = tempfile::tempdir().unwrap();
            let engine = restored(source, dir.path(), how, *arrival);
            let after = shown(&engine);
            compare(
                how,
                &format!("{how:?} of {arrival:?}"),
                before,
                &after,
                &mut found,
                &mut report,
            );
            // A restored library writes rows of its own as its rides group
            // again, so the record's rows are each held among them.
            for row in before.route_history.difference(&after.route_history) {
                found.insert(Difference {
                    path: how,
                    kind: "route",
                    fact: "history",
                });
                report.push(format!("{how:?} of {arrival:?}: route history lost {row}"));
            }
        }
    }

    let allowed: BTreeSet<Difference> = ALLOWED
        .iter()
        .flat_map(|(paths, kind, fact, _)| {
            paths.iter().map(|path| Difference {
                path: *path,
                kind,
                fact,
            })
        })
        .collect();
    let unexplained: Vec<&Difference> = found.difference(&allowed).collect();
    // A line is shown to be gone only by every arrival, so the sample leaves it.
    let gone: Vec<&Difference> = if arrivals.len() == ARRIVALS.len() {
        allowed.difference(&found).collect()
    } else {
        Vec::new()
    };
    assert!(
        unexplained.is_empty() && gone.is_empty(),
        "shown different, and not allowed: {unexplained:#?}\n\
         allowed and no longer different, so the line goes: {gone:#?}\n\
         every difference:\n{}",
        report.join("\n")
    );
}

#[cfg(feature = "real-corpus")]
#[path = "arrival_convergence_measure.rs"]
mod arrival_convergence_measure;
