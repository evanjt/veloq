//! A download's conditioning runs replay the whole ingest from where it began.
//!
//! A backfill stores its rides in the order the download finishes them, with
//! the newest the feed shows first, and a conditioning run fires every few
//! dozen stores. Each run applies every ride of the ingest stored so far, in
//! date order, to the registry as it stood before the ingest, so the view the
//! last run leaves is the view one detect of the same rides leaves. A run's
//! view is provisional until the download has ended and every stored ride has
//! been detected: the next run supersedes its ids and its ledger rows.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

use tempfile::TempDir;
use tracematch::{Direction, FrequentSection, GpsPoint, SectionPortion};

use crate::persistence::{PersistentEngine, codec};

/// A line of `n` points running north from `lat`, about 11 m apart.
fn line_at(lat: f64, n: u32) -> Vec<GpsPoint> {
    (0..n)
        .map(|i| GpsPoint::new(lat + f64::from(i) * 0.000_1, 7.0))
        .collect()
}

/// The corridor the seed cuts long.
fn long_line() -> Vec<GpsPoint> {
    line_at(46.0, 40)
}

/// Its first half, the re-cut the ingest's latest corridor ride proposes.
fn short_line() -> Vec<GpsPoint> {
    line_at(46.0, 20)
}

/// Ground the ingest forms a new section on.
fn elsewhere() -> Vec<GpsPoint> {
    line_at(46.5, 40)
}

/// Ground no cut covers: a ride there arrives and rides nothing.
fn nowhere() -> Vec<GpsPoint> {
    line_at(47.0, 40)
}

/// The second corridor cut `n` points long. Every ride on it runs the whole
/// of the longest cut.
fn ridge_line(n: u32) -> Vec<GpsPoint> {
    line_at(45.5, n)
}

/// Ground the seed forms a section on and the ingest dissolves.
fn hill() -> Vec<GpsPoint> {
    line_at(45.0, 40)
}

/// The ground a typed name was written over, longer than any section on it.
fn named_ground() -> Vec<GpsPoint> {
    line_at(44.5, 80)
}

/// The section that shows the name: the south end of the named ground.
fn col_line() -> Vec<GpsPoint> {
    line_at(44.5, 30)
}

/// Its neighbour, a short piece at the north end of the named ground.
fn saddle_line() -> Vec<GpsPoint> {
    line_at(44.5058, 12)
}

/// The neighbour cut long enough to cover more of the named ground than the
/// section that shows the name.
fn saddle_reach() -> Vec<GpsPoint> {
    line_at(44.5035, 35)
}

/// A raw detection cut `id` on `line`, each member passing the whole of it.
fn cut(id: &str, line: Vec<GpsPoint>, members: &[&str]) -> FrequentSection {
    let distance = tracematch::matching::calculate_route_distance(&line);
    let end = (line.len() - 1) as u32;
    FrequentSection {
        id: id.to_string(),
        name: None,
        sport_type: "Ride".to_string(),
        distance_meters: distance,
        point_density: vec![members.len() as u32; line.len()],
        representative_activity_id: members[0].to_string(),
        representative_range: Some((0, end)),
        representative_reversed: false,
        polyline: line,
        activity_ids: members.iter().map(|m| m.to_string()).collect(),
        visit_count: members.len() as u32,
        activity_portions: members
            .iter()
            .map(|m| SectionPortion {
                activity_id: m.to_string(),
                start_index: 0,
                end_index: end,
                distance_meters: distance,
                direction: Direction::Same,
            })
            .collect(),
        activity_traces: HashMap::new(),
        confidence: 0.9,
        observation_count: members.len() as u32,
        average_spread: 4.0,
        scale: None,
        is_user_defined: false,
        stability: 1.0,
        elevation_gain_m: None,
        avg_grade_percent: None,
        version: 0,
        updated_at: None,
        created_at: None,
        enrichment: Default::default(),
        rank: None,
    }
}

/// Midnight UTC on a day of 2026, as the store keeps a start date.
const fn day(n: i64) -> i64 {
    1_767_225_600 + n * 86_400
}

const SEED: [&str; 2] = ["seed-1", "seed-2"];

/// The seed's rides on the second corridor, which it cuts short.
const RIDGE_SEED: [&str; 2] = ["ridge-seed-1", "ridge-seed-2"];

/// The seed's rides on the hill.
const HILL_SEED: [&str; 2] = ["hill-seed-1", "hill-seed-2"];

/// The seed's rides on the section that shows the name.
const COL_SEED: [&str; 2] = ["col-seed-1", "col-seed-2"];

/// The seed's rides on its neighbour.
const SADDLE_SEED: [&str; 2] = ["saddle-seed-1", "saddle-seed-2"];

const SEEDS: [[&str; 2]; 5] = [SEED, RIDGE_SEED, HILL_SEED, COL_SEED, SADDLE_SEED];

/// The name the athlete typed over the named ground.
const TYPED_NAME: &str = "Gravel Saddle";

/// Each seed ride's track.
fn seed_track(id: &str) -> Vec<GpsPoint> {
    if RIDGE_SEED.contains(&id) {
        ridge_line(46)
    } else if HILL_SEED.contains(&id) {
        hill()
    } else if COL_SEED.contains(&id) {
        col_line()
    } else if SADDLE_SEED.contains(&id) {
        saddle_line()
    } else {
        long_line()
    }
}

/// The ingest's rides, each with its date and track. In date order: the ride
/// that leaves the hill uncut, the ride that reaches the neighbour of the
/// named section along the named ground, the two rides that form the new
/// section, the two that each lengthen the second corridor, the ride that
/// holds the neighbour short again, three that ride nothing, and last the one
/// ride that proposes cutting the corridor short. One sync per ride would have
/// shown that re-cut once, so it waits.
fn ride(id: &str) -> (i64, Vec<GpsPoint>) {
    match id {
        "hill-off" => (day(3), hill()),
        "saddle-reach" => (day(4), saddle_reach()),
        "saddle-short" => (day(9), saddle_line()),
        "away-1" => (day(5), elsewhere()),
        "away-2" => (day(6), elsewhere()),
        "ridge-1" => (day(7), ridge_line(46)),
        "ridge-2" => (day(8), ridge_line(46)),
        "idle-1" => (day(10), nowhere()),
        "idle-2" => (day(11), nowhere()),
        "idle-3" => (day(12), nowhere()),
        "corridor" => (day(13), long_line()),
        "after" => (day(14), nowhere()),
        other => panic!("no ride {other}"),
    }
}

/// The download's order: the newest two the feed shows first, then the rest
/// as the sync listed them. Each chunk is stored before one conditioning run.
/// The second corridor gains a rider in each of the first two, so the line
/// adopted for it moves from one provisional run to the next. The first run
/// alone cuts the named section's neighbour long, so the name moves onto it
/// there and nowhere else. The last run cuts no cluster the runs before it
/// did not.
const CHUNKS: [&[&str]; 3] = [
    &["corridor", "idle-3", "ridge-1", "hill-off", "saddle-reach"],
    &["away-1", "away-2", "ridge-2", "saddle-short"],
    &["idle-1", "idle-2"],
];

/// What detection cuts once `stored` are in the pool: the corridor cut short
/// with its one new rider, the second corridor two points longer for each
/// new rider, the hill until the ride that leaves it uncut, the section that
/// shows the name, its neighbour cut long while the ride that reaches along
/// the named ground is its only new rider, and the new ground once both its
/// rides are there.
fn catalogue(stored: &BTreeSet<&str>) -> Vec<FrequentSection> {
    let mut sections = Vec::new();
    let mut corridor: Vec<&str> = SEED.to_vec();
    if stored.contains("corridor") {
        corridor.push("corridor");
        sections.push(cut("raw-corridor", short_line(), &corridor));
    } else {
        sections.push(cut("raw-corridor", long_line(), &corridor));
    }
    let mut ridge: Vec<&str> = RIDGE_SEED.to_vec();
    ridge.extend(
        ["ridge-1", "ridge-2"]
            .into_iter()
            .filter(|id| stored.contains(id)),
    );
    let grown = 2 * (ridge.len() - RIDGE_SEED.len()) as u32;
    sections.push(cut("raw-ridge", ridge_line(40 + grown), &ridge));
    if !stored.contains("hill-off") {
        sections.push(cut("raw-hill", hill(), &HILL_SEED));
    }
    sections.push(cut("raw-col", col_line(), &COL_SEED));
    let mut saddle: Vec<&str> = SADDLE_SEED.to_vec();
    saddle.extend(
        ["saddle-reach", "saddle-short"]
            .into_iter()
            .filter(|id| stored.contains(id)),
    );
    let saddle_cut = if stored.contains("saddle-reach") && !stored.contains("saddle-short") {
        saddle_reach()
    } else {
        saddle_line()
    };
    sections.push(cut("raw-saddle", saddle_cut, &saddle));
    if stored.contains("away-1") && stored.contains("away-2") {
        sections.push(cut("raw-away", elsewhere(), &["away-1", "away-2"]));
    }
    sections
}

/// What the detector records of the cuts a run recomputes, those holding a
/// ride the run is the first to read: why each ends, and a fork where the new
/// ground leaves the second corridor.
fn boundary_records(
    engine: &PersistentEngine,
    cuts: &[FrequentSection],
) -> Vec<tracematch::BoundaryRecord> {
    let mut records = Vec::new();
    for cut in cuts {
        if cut
            .activity_ids
            .iter()
            .all(|id| engine.processed_activity_ids.contains(id))
        {
            continue;
        }
        let end = cut.polyline.last().expect("a cut has a line");
        records.push(tracematch::BoundaryRecord {
            latitude: end.latitude,
            longitude: end.longitude,
            section_ids: vec![cut.id.clone()],
            reason: tracematch::BoundaryReason::TrafficCliff {
                thin: 1,
                thick: cut.visit_count,
            },
        });
        if cut.id == "raw-away" {
            records.push(tracematch::BoundaryRecord {
                latitude: cut.polyline[0].latitude,
                longitude: cut.polyline[0].longitude,
                section_ids: vec!["raw-away".into(), "raw-ridge".into()],
                reason: tracematch::BoundaryReason::Fork {
                    through: 4,
                    needed: 1.5,
                    branch_leavers: 2,
                    branch_activity_ids: vec!["idle-1".into()],
                },
            });
        }
    }
    records
}

fn open(path: &std::path::Path) -> PersistentEngine {
    PersistentEngine::new(path.to_str().unwrap()).expect("engine")
}

fn store(engine: &mut PersistentEngine, id: &str) {
    let (date, track) = ride(id);
    engine
        .add_activity(id.into(), track, "Ride".into())
        .expect("add_activity");
    engine
        .update_activity_metadata(id, Some(date), None, None, None)
        .expect("update_activity_metadata");
}

/// A detect over everything stored: the apply, then the processed ids. A
/// detect with nothing new applies nothing, as the worker's does not.
fn detect(engine: &mut PersistentEngine, stored: &BTreeSet<&str>) {
    if !engine.detection_owed() {
        return;
    }
    let cuts = catalogue(stored);
    engine.boundary_records = boundary_records(engine, &cuts);
    let applied = engine.apply_sections(cuts);
    engine.boundary_records.clear();
    applied.expect("apply_sections");
    let ids: Vec<String> = engine.get_activity_ids();
    engine.save_processed_activity_ids(&ids).expect("processed");
}

/// An engine holding the corridor cut long, the second corridor cut short,
/// the hill, and the named section beside its neighbour, each from its two
/// seed rides. The name was typed over more ground than the named section
/// covers, and the athlete pinned the section that shows it.
fn seeded(dir: &TempDir) -> (PersistentEngine, std::path::PathBuf, BTreeSet<&'static str>) {
    let path = dir.path().join("ingest.db");
    let mut engine = open(&path);
    for seed in SEEDS {
        for (i, id) in seed.iter().enumerate() {
            engine
                .add_activity((*id).into(), seed_track(id), "Ride".into())
                .expect("add_activity");
            engine
                .update_activity_metadata(id, Some(day(i as i64)), None, None, None)
                .expect("update_activity_metadata");
        }
    }
    let stored: BTreeSet<&str> = SEEDS.concat().into_iter().collect();
    detect(&mut engine, &stored);
    assert_eq!(
        engine.get_sections().len(),
        5,
        "the seed holds the corridor, the second corridor, the hill, the col and the saddle"
    );
    let col = engine
        .get_sections()
        .iter()
        .find(|s| s.activity_ids.iter().any(|id| id == COL_SEED[0]))
        .expect("the seed formed the col")
        .id
        .clone();
    engine
        .db
        .execute(
            "INSERT INTO section_intents (id, kind, polyline_blob, created_at, name, sport_type)
             VALUES ('ni_typed', 'named', ?, datetime('now'), ?, 'Ride')",
            rusqlite::params![codec::serialize_track_points(&named_ground()), TYPED_NAME],
        )
        .expect("named intent");
    engine.pin_at_current_geometry(&col).expect("pin");
    assert_eq!(
        crate::persistence::sections::named::compute::compute_overlay(&engine.db)
            .by_section
            .get(&col)
            .map(String::as_str),
        Some(TYPED_NAME),
        "the col shows the name"
    );
    (engine, path, stored)
}

/// The id of the section the seed formed on the first corridor.
fn corridor_id(engine: &PersistentEngine) -> String {
    engine
        .get_sections()
        .iter()
        .find(|s| s.activity_ids.iter().any(|id| id == SEED[0]))
        .expect("the seed formed the corridor")
        .id
        .clone()
}

/// Every ingest ride stored, then one detect.
fn one_detect(dir: &TempDir) -> PersistentEngine {
    let (mut engine, _, mut stored) = seeded(dir);
    for id in CHUNKS.concat() {
        store(&mut engine, id);
        stored.insert(id);
    }
    detect(&mut engine, &stored);
    engine
}

/// A visible section's line, as coordinate bits, and its members.
type Shown = (Vec<(u64, u64)>, BTreeSet<String>);

/// What the athlete sees and the ledger keeps, with nothing that reads the
/// clock.
struct Outcome {
    /// Each visible section's id, line and members.
    view: BTreeMap<String, Shown>,
    /// The registry, birth stamps cleared.
    registry: Vec<u8>,
    /// Each ledger row's section, kind and details, in the order written.
    history: Vec<(String, String, Option<String>)>,
    /// Each geometry version kept, by section.
    geometry: Vec<(String, i64)>,
}

/// Field by field, so a failure names what differs.
fn assert_same(actual: &PersistentEngine, expected: &PersistentEngine) {
    let (actual, expected) = (outcome(actual), outcome(expected));
    let members = |o: &Outcome| -> BTreeMap<String, BTreeSet<String>> {
        o.view
            .iter()
            .map(|(id, (_, m))| (id.clone(), m.clone()))
            .collect()
    };
    assert_eq!(
        members(&actual),
        members(&expected),
        "the visible ids and members"
    );
    assert_eq!(actual.view, expected.view, "the visible lines");
    assert_eq!(actual.history, expected.history, "the ledger");
    assert_eq!(actual.geometry, expected.geometry, "the geometry versions");
    assert!(
        actual.registry == expected.registry,
        "the registries differ"
    );
}

fn outcome(engine: &PersistentEngine) -> Outcome {
    let view = engine
        .get_sections()
        .iter()
        .map(|s| {
            let line = s
                .polyline
                .iter()
                .map(|p| (p.latitude.to_bits(), p.longitude.to_bits()))
                .collect();
            (
                s.id.clone(),
                (line, s.activity_ids.iter().cloned().collect()),
            )
        })
        .collect();
    let mut identity = engine.identity.clone();
    for row in identity.rows.values_mut() {
        Arc::make_mut(&mut row.section).created_at = None;
    }
    for grave in identity.graves.values_mut() {
        grave.created_at = None;
    }
    let history = {
        let mut stmt = engine
            .db
            .prepare("SELECT section_id, kind, details FROM section_history ORDER BY id")
            .expect("prepare");
        stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .expect("query")
            .map(|r| r.expect("row"))
            .collect()
    };
    let geometry = {
        let mut stmt = engine
            .db
            .prepare(
                "SELECT section_id, version FROM section_geometry ORDER BY section_id, version",
            )
            .expect("prepare");
        stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .expect("query")
            .map(|r| r.expect("row"))
            .collect()
    };
    Outcome {
        view,
        registry: codec::serialize_named(&identity).expect("encode"),
        history,
        geometry,
    }
}

/// Store the chunks in download order with a conditioning run after each,
/// end the download and run the sync-end detect. `kill_after` drops the
/// engine and opens the library again after that many runs, as a process
/// killed mid-backfill comes back.
fn backfill(dir: &TempDir, kill_after: Option<usize>) -> PersistentEngine {
    let (mut engine, path, mut stored) = seeded(dir);
    engine.ingest_download_started();
    for (run, chunk) in CHUNKS.iter().enumerate() {
        for id in *chunk {
            store(&mut engine, id);
            stored.insert(id);
        }
        detect(&mut engine, &stored);
        if kill_after == Some(run + 1) {
            drop(engine);
            engine = open(&path);
            engine.load().expect("load");
            engine.ingest_download_started();
        }
    }
    engine.ingest_download_ended();
    detect(&mut engine, &stored);
    engine
}

/// Scenario: the ingest stored in download order with a conditioning run
/// after each chunk. Counted chunk by chunk, the re-cut that only the latest
/// ride proposes is confirmed once per run and applies on the third, and the
/// section the second run forms is minted again by the third, which cuts it
/// no longer and so passes no boundary record for it. The second corridor's
/// line is adopted longer by the first run and longer again by the second, and
/// the first run dissolves the hill, whose row is gone by the runs after it.
/// The first run alone moves the typed name off the pinned col onto its
/// neighbour.
/// Expected behaviour: the view, the ids, the registry and the ledger, every
/// row's details included, are those of one detect over the same rides, the
/// download's rows naming it as their batch, where
/// the re-cut waits, the adoption runs from the length the seed cut, the
/// dissolve records the hill's passes, the name never moves and the new
/// section's birth is explained by the records of its cut.
#[test]
fn a_backfill_run_by_run_ends_where_one_detect_of_its_rides_ends() {
    let _serial = crate::test_globals::serial_global_state();
    let reference = TempDir::new().expect("tempdir");
    let chunked = TempDir::new().expect("tempdir");
    let reference = one_detect(&reference);
    let chunked = backfill(&chunked, None);

    let expected = outcome(&reference);
    assert_eq!(
        expected.view.len(),
        5,
        "the corridor held long, the second corridor, the col, the saddle and the new ground"
    );
    let details = |kind: &str, reason: Option<&str>| -> Vec<serde_json::Value> {
        expected
            .history
            .iter()
            .filter(|(_, k, _)| k == kind)
            .filter_map(|(_, _, d)| serde_json::from_str::<serde_json::Value>(d.as_deref()?).ok())
            .filter(|d| reason.is_none_or(|r| d["reason"] == r))
            .collect()
    };
    let adopted = details("recut", Some("adopted"));
    assert_eq!(
        adopted.len(),
        1,
        "one detect adopts the second corridor once"
    );
    assert_eq!(
        adopted[0]["from_distance_m"],
        tracematch::matching::calculate_route_distance(&ridge_line(40)),
        "from the length the seed cut"
    );
    let dissolved = details("dissolved", None);
    assert_eq!(dissolved.len(), 1, "one detect dissolves the hill");
    let batch_of = |engine: &PersistentEngine| -> Option<String> {
        engine
            .db
            .query_row(
                "SELECT batch FROM section_history WHERE kind = 'dissolved'",
                [],
                |row| row.get(0),
            )
            .expect("the dissolved row")
    };
    assert_eq!(
        (
            batch_of(&chunked).as_deref(),
            batch_of(&reference).as_deref()
        ),
        (Some("history"), Some("arrival")),
        "a download's change says so, a detect of arrivals says that"
    );
    assert_eq!(dissolved[0]["visit_count"], 2, "with the passes it showed");
    assert!(
        dissolved[0]["name"].is_string(),
        "under the name it showed: {}",
        dissolved[0]
    );
    assert!(
        details("name_released", None).is_empty() && details("name_taken", None).is_empty(),
        "one detect leaves the name where it was"
    );
    let formed = details("formed", None);
    let new_ground = formed.last().expect("the ingest forms the new ground");
    assert_eq!(
        new_ground["boundaries"].as_array().map(Vec::len),
        Some(2),
        "explained by both records of its cut: {new_ground}"
    );

    assert_same(&chunked, &reference);
    assert!(!chunked.section_identity_ingest_base_held());
}

/// Scenario: the same backfill, the process killed after the second run and
/// the download resumed in the next one.
/// Expected behaviour: the ingest carries on from the registry it began on,
/// so the end is the same as an uninterrupted backfill's.
#[test]
fn a_backfill_killed_mid_way_resumes_the_same_ingest() {
    let _serial = crate::test_globals::serial_global_state();
    let reference = TempDir::new().expect("tempdir");
    let killed = TempDir::new().expect("tempdir");
    let reference = one_detect(&reference);
    let killed = backfill(&killed, Some(2));

    assert_same(&killed, &reference);
}

/// Scenario: the download ends while the last run's detect has not covered
/// every stored ride.
/// Expected behaviour: the ingest stays open until a detect covers them, and
/// closes after it.
#[test]
fn an_ingest_closes_only_once_every_stored_ride_is_detected() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let (mut engine, _, mut stored) = seeded(&dir);
    engine.ingest_download_started();
    for id in CHUNKS[0] {
        store(&mut engine, id);
        stored.insert(id);
    }
    detect(&mut engine, &stored);
    for id in CHUNKS[1] {
        store(&mut engine, id);
    }
    engine.ingest_download_ended();
    assert!(
        engine.section_identity_ingest_base_held(),
        "the rides stored after the last run are owed a detect"
    );

    for id in CHUNKS[1] {
        stored.insert(id);
    }
    detect(&mut engine, &stored);
    assert!(!engine.section_identity_ingest_base_held());
}

/// The recut rows of one section and the geometry versions it holds.
fn recuts_and_versions(engine: &PersistentEngine, id: &str) -> (Vec<Option<String>>, i64) {
    let recuts = engine
        .section_history(id)
        .into_iter()
        .filter(|event| event.kind == "recut")
        .map(|event| event.details)
        .collect();
    let versions = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM section_geometry WHERE section_id = ?",
            [id],
            |row| row.get(0),
        )
        .expect("count versions");
    (recuts, versions)
}

/// The shape a catalogue held for `section` before a detect replaced it.
fn outgoing_of(
    section: &FrequentSection,
    line: Vec<GpsPoint>,
) -> crate::persistence::sections::OutgoingShape {
    crate::persistence::sections::OutgoingShape {
        distance_meters: tracematch::matching::calculate_route_distance(&line),
        line,
        reference: crate::persistence::sections::section_reference(section)
            .map(|(id, start, end, reversed)| (id.to_string(), start, end, reversed)),
    }
}

/// Scenario: a detect adopts a line outright, over the same ground cut half
/// as long again, and the same cut is adopted a second time.
/// Expected behaviour: the first adoption versions the new line and writes one
/// recut row saying it was adopted, with both lengths; the second finds the
/// held line already that long and writes nothing.
#[test]
fn an_extended_line_is_adopted_into_the_ledger_once() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let (mut engine, _, _) = seeded(&dir);
    let id = corridor_id(&engine);
    let (recuts_before, versions_before) = recuts_and_versions(&engine, &id);

    let mut longer = cut("raw", line_at(46.0, 60), &SEED);
    longer.id = id.clone();
    let held = outgoing_of(&cut("raw", long_line(), &SEED), long_line());
    crate::persistence::sections::write_adoption_on(&engine.db, &longer, &held, None, None, None)
        .expect("adoption");

    let (recuts, versions) = recuts_and_versions(&engine, &id);
    assert_eq!(
        recuts.len(),
        recuts_before.len() + 1,
        "one recut row for one adoption"
    );
    assert_eq!(
        versions,
        versions_before + 1,
        "the adopted line is versioned"
    );
    let details: serde_json::Value =
        serde_json::from_str(recuts.last().unwrap().as_deref().expect("details"))
            .expect("details parse");
    assert_eq!(details["reason"], "adopted");
    assert_eq!(details["from_distance_m"], held.distance_meters);
    assert_eq!(details["to_distance_m"], longer.distance_meters);

    let held = outgoing_of(&longer, longer.polyline.clone());
    crate::persistence::sections::write_adoption_on(&engine.db, &longer, &held, None, None, None)
        .expect("adoption again");
    assert_eq!(
        recuts_and_versions(&engine, &id),
        (recuts, versions),
        "the same adopted line is not recorded again"
    );
}

/// Scenario: a detect adopts a longer line for a section whose activities are
/// two stored rides, beside a stored ride that is not one of them.
/// Expected behaviour: the recut row lists those activities as around it with the
/// count of them, and never the ride that is not on the section. It counts
/// the passes before the write and carries the records then held.
#[test]
fn an_adopted_line_names_the_activities_it_holds() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let (mut engine, _, _) = seeded(&dir);
    let id = corridor_id(&engine);

    let mut longer = cut("raw", line_at(46.0, 60), &SEED);
    longer.id = id.clone();
    let held = outgoing_of(&cut("raw", long_line(), &SEED), long_line());
    let prior = crate::persistence::sections::SectionPrior::read_on(&engine.db, &id)
        .expect("the passes before the write");
    crate::persistence::sections::write_adoption_on(
        &engine.db,
        &longer,
        &held,
        None,
        Some(&prior),
        None,
    )
    .expect("adoption");

    let (recuts, _) = recuts_and_versions(&engine, &id);
    let details: serde_json::Value =
        serde_json::from_str(recuts.last().unwrap().as_deref().expect("details"))
            .expect("details parse");
    assert_eq!(details["around_count"], SEED.len(), "{details}");
    assert_eq!(details["activities_before"], SEED.len(), "{details}");
    assert!(
        details["prs"].is_array(),
        "the records before the write ride on the row: {details}"
    );
    let mut around: Vec<&str> = details["around"]
        .as_array()
        .expect("the row lists its activities")
        .iter()
        .filter_map(|id| id.as_str())
        .collect();
    around.sort_unstable();
    assert_eq!(
        around, SEED,
        "the activities on the line, and no other: {details}"
    );
    assert_eq!(details["activities_after"], SEED.len());
    assert_eq!(
        details[crate::persistence::sections::history::AROUND_JUDGED],
        true
    );
}

/// Scenario: a detect adopts a line that moved neither the reference ride nor
/// the length by a twentieth.
/// Expected behaviour: nothing is written, no recut row and no version.
#[test]
fn an_unchanged_line_is_never_recorded_as_adopted() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let (engine, _, _) = seeded(&dir);
    let id = corridor_id(&engine);
    let before = recuts_and_versions(&engine, &id);

    let mut same = cut("raw", long_line(), &SEED);
    same.id = id.clone();
    let held = outgoing_of(&same, long_line());
    crate::persistence::sections::write_adoption_on(&engine.db, &same, &held, None, None, None)
        .expect("adoption");

    assert_eq!(recuts_and_versions(&engine, &id), before);
}

/// The run key each ledger row and line version names, every row's.
fn ledger_run_keys(engine: &PersistentEngine) -> Vec<Option<String>> {
    let mut stmt = engine
        .db
        .prepare(
            "SELECT run_key FROM section_history
             UNION ALL SELECT run_key FROM section_geometry",
        )
        .expect("prepare");
    stmt.query_map([], |row| row.get(0))
        .expect("query")
        .map(|r| r.expect("row"))
        .collect()
}

/// Scenario: a download whose rides arrive over three conditioning runs, after
/// a detect that formed the corridor.
/// Expected behaviour: the history lists the download as one detection run,
/// and every ledger row and line version the download left names it. The
/// rows the detect before it wrote name that detect, and none names no run.
#[test]
fn the_runs_of_one_download_are_one_run_that_every_row_they_left_names() {
    let _serial = crate::test_globals::serial_global_state();
    use crate::persistence::job_runs::{BackgroundJob, run_keys_of};
    let dir = TempDir::new().expect("tempdir");
    let (mut engine, _, mut stored) = seeded(&dir);
    let seed = run_keys_of(&engine.db, BackgroundJob::Detection).expect("history");
    assert_eq!(seed.len(), 1, "the seed's detect is one run: {seed:?}");
    let seed = seed[0].clone().expect("the seed's run has a key");
    let before = ledger_run_keys(&engine);
    assert!(!before.is_empty(), "the seed's detect formed the corridor");

    engine.ingest_download_started();
    for chunk in CHUNKS {
        for id in chunk {
            store(&mut engine, id);
            stored.insert(id);
        }
        detect(&mut engine, &stored);
    }
    engine.ingest_download_ended();
    assert!(!engine.section_identity_ingest_base_held());

    let runs = run_keys_of(&engine.db, BackgroundJob::Detection).expect("history");
    assert_eq!(
        runs.len(),
        2,
        "the seed's run and the download's, one row for its three runs: {runs:?}"
    );
    assert_eq!(runs[0].as_deref(), Some(seed.as_str()));
    let download = runs[1].clone().expect("the download's run has a key");
    assert_ne!(download, seed);

    let after = ledger_run_keys(&engine);
    let unnamed = after.iter().filter(|key| key.is_none()).count();
    assert_eq!(unnamed, 0, "every ledger row names its run: {after:?}");
    let of = |key: &str| after.iter().filter(|k| k.as_deref() == Some(key)).count();
    assert_eq!(
        of(&seed),
        before.len(),
        "the download took back none of the seed's rows"
    );
    assert!(of(&download) > 0, "the download wrote its rows: {after:?}");
    assert_eq!(
        of(&seed) + of(&download),
        after.len(),
        "every row names the seed's run or the download's: {after:?}"
    );
}

/// One detection run's history row: its key, its three change counts, and
/// the told ledger rows that carry its key, counted the same way.
struct CountedRun {
    id: i64,
    key: String,
    counts: (u32, u32, u32),
    ledger: (u32, u32, u32),
}

/// Every keyed detection run, oldest first.
fn counted_runs(engine: &PersistentEngine) -> Vec<CountedRun> {
    let mut stmt = engine
        .db
        .prepare(
            "SELECT id, run_key, added, changed, retired FROM job_run_log
             WHERE job = 'detection' AND run_key IS NOT NULL ORDER BY id",
        )
        .expect("prepare");
    let runs: Vec<(i64, String, (u32, u32, u32))> = stmt
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                (row.get(2)?, row.get(3)?, row.get(4)?),
            ))
        })
        .expect("query")
        .map(|r| r.expect("row"))
        .collect();
    runs.into_iter()
        .map(|(id, key, counts)| {
            let of = |kinds: &str| -> u32 {
                engine
                    .db
                    .query_row(
                        &format!(
                            "SELECT COUNT(*) FROM section_history
                             WHERE run_key = ?1 AND quiet = 0 AND kind IN ({kinds})"
                        ),
                        [&key],
                        |row| row.get(0),
                    )
                    .expect("count")
            };
            let ledger = (
                of("'formed', 'restored'"),
                of("'recut', 'split'"),
                of("'merged', 'dissolved'"),
            );
            CountedRun {
                id,
                key,
                counts,
                ledger,
            }
        })
        .collect()
}

/// The activities a run names as having arrived to start it.
fn arrived_of(engine: &PersistentEngine, run: &CountedRun) -> (u32, Vec<String>) {
    use crate::persistence::job_runs::{RunItemRole, job_run_items};
    let items = job_run_items(&engine.db, run.id)
        .expect("items")
        .unwrap_or_else(|| panic!("run {} keeps its items", run.key));
    let ids = items
        .items
        .into_iter()
        .filter(|item| item.role == RunItemRole::Trigger)
        .map(|item| item.id)
        .collect();
    (items.arrived, ids)
}

/// Scenario: a seed detect, a download whose rides arrive over three
/// conditioning runs, then one more ride and a detect of it alone. The
/// download forms the new ground, dissolves the hill and adopts the second
/// corridor's line longer, which the identity apply fires no event for.
/// Expected behaviour: each run's added, changed and retired equal the told
/// ledger rows under its key, so the adoption counts for nothing. The
/// download is one run, and the ride after it is the one activity its run
/// names as arrived.
#[test]
fn a_detection_run_counts_the_ledger_rows_it_wrote_and_the_rides_that_arrived() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let (mut engine, _, mut stored) = seeded(&dir);
    engine.ingest_download_started();
    for chunk in CHUNKS {
        for id in chunk {
            store(&mut engine, id);
            stored.insert(id);
        }
        detect(&mut engine, &stored);
    }
    engine.ingest_download_ended();
    store(&mut engine, "after");
    stored.insert("after");
    detect(&mut engine, &stored);

    let runs = counted_runs(&engine);
    assert_eq!(
        runs.len(),
        3,
        "the seed, the download as one run, and the ride after it"
    );
    for run in &runs {
        assert_eq!(
            run.counts, run.ledger,
            "run {} counts the told rows it wrote",
            run.key
        );
    }
    let download = &runs[1];
    assert_eq!(
        download.counts,
        (1, 0, 1),
        "the new ground formed, the hill dissolved; the second corridor grew under the told bar, so its adoption is no change"
    );
    let (arrived, ids) = arrived_of(&engine, download);
    let mut expected: Vec<String> = CHUNKS.concat().iter().map(|id| id.to_string()).collect();
    expected.sort();
    assert_eq!(
        arrived as usize,
        expected.len(),
        "every ride of the download arrived"
    );
    assert_eq!(ids, expected);

    let after = &runs[2];
    assert_eq!(after.counts, (0, 0, 0), "the ride after rides nothing");
    assert_eq!(
        arrived_of(&engine, after),
        (1, vec!["after".to_string()]),
        "the one ride stored since arrived, not the library"
    );
}
