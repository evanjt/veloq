//! Whether a rule for ids and numbers can make a library grown one ride at a
//! time and a library given the same rides at once show the same section
//! under the same id and number.
//!
//! Each library is grown in one arrival order, and after every detect the
//! ledger rows it wrote are replayed into four labellings of the same
//! sections, so the ground every rule labels is the ground the engine cut:
//!
//! - `today`: the id and the number the library holds.
//! - `dated`: today's ids, the new sections of one detect numbered by the
//!   date of their earliest ride.
//! - `elder`: `dated`, and when a merge retires the section holding the lower
//!   number, the survivor takes that section's id and number and the retired
//!   one takes the survivor's.
//! - `final`: an id and a number read from the final catalogue alone, the id
//!   from the line's cell and the number from the place of the earliest ride.
//!   No history enters it, so it is the most any rule can agree on, and it
//!   reissues every number a re-cut moves.
//!
//! Sections are matched across two libraries by line and members, then by
//! shared ground. It prints counts and asserts nothing. Nothing here prints a
//! coordinate, a corpus id or a corpus directory name.
//!
//!     cargo test -p veloqrs --release --features real-corpus --lib \
//!         arrival_convergence -- --nocapture --ignored

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::PathBuf;

use tracematch::GpsPoint;

use super::PersistentEngine;
use crate::persistence::WorkerPoll;
use crate::persistence::sections::content_id_for;

#[path = "../../../../tracematch/examples/common/geolife.rs"]
mod geolife;

const RULES: [&str; 4] = ["today", "dated", "elder", "final"];
const WEEK: i64 = 7 * 86_400;

/// The place a new section takes among the sections of one detect: its
/// earliest ride's start, that ride, and how far along the ride it lies.
type FormationKey = (i64, String, usize);

/// One section of a final catalogue under every rule.
struct Section {
    kind: String,
    line: Vec<GpsPoint>,
    members: Vec<String>,
    name: Option<String>,
    /// Id and number, in the order of `RULES`.
    labels: [(String, i64); 4],
}

/// The labellings of one library, kept up after every detect.
#[derive(Default)]
struct Labels {
    starts: HashMap<String, i64>,
    mark: i64,
    /// Today's id to the id the elder rule shows it under.
    elder_id: BTreeMap<String, String>,
    /// The number each id holds when a detect numbers by date.
    dated: BTreeMap<String, i64>,
    highest: i64,
    merges: usize,
    swaps: usize,
    /// Each number the elder rule issued, with every section it has named.
    named: BTreeMap<i64, BTreeSet<String>>,
    /// What the final rule showed each section under after the last detect.
    shown_final: BTreeMap<String, (String, i64)>,
    detects: usize,
    /// Detects after which the final rule showed a section it already showed
    /// under another id or number, and how many ids and numbers moved.
    relabelling_detects: usize,
    final_ids_moved: usize,
    final_numbers_moved: usize,
}

fn digest(line: &[GpsPoint]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for p in line {
        for b in p
            .latitude
            .to_bits()
            .to_le_bytes()
            .into_iter()
            .chain(p.longitude.to_bits().to_le_bytes())
        {
            h ^= u64::from(b);
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
    h
}

fn live(engine: &mut PersistentEngine) -> Vec<crate::sections::Section> {
    engine
        .try_get_sections_by_type(None)
        .expect("sections")
        .into_iter()
        .filter(|s| !s.polyline.is_empty())
        .collect()
}

impl Labels {
    fn formation_key(
        &self,
        engine: &PersistentEngine,
        section: &crate::sections::Section,
    ) -> FormationKey {
        let Some((start, ride)) = section
            .activity_ids
            .iter()
            .map(|id| (self.starts.get(id).copied().unwrap_or(i64::MAX), id.clone()))
            .min()
        else {
            return (i64::MAX, String::new(), 0);
        };
        let middle = section.polyline[section.polyline.len() / 2];
        let along = engine
            .get_gps_track(&ride)
            .and_then(|track| {
                track
                    .iter()
                    .enumerate()
                    .min_by(|a, b| {
                        tracematch::geo_utils::haversine_distance(a.1, &middle)
                            .total_cmp(&tracematch::geo_utils::haversine_distance(b.1, &middle))
                    })
                    .map(|(i, _)| i)
            })
            .unwrap_or(0);
        (start, ride, along)
    }

    /// Bring every labelling up to the detect that has just been applied.
    fn after_detect(&mut self, engine: &mut PersistentEngine) {
        let sections = live(engine);
        let by_id: HashMap<&str, &crate::sections::Section> =
            sections.iter().map(|s| (s.id.as_str(), s)).collect();
        let numbered: Vec<String> = {
            let mut stmt = engine
                .db
                .prepare("SELECT section_id FROM section_numbers ORDER BY number")
                .unwrap();
            stmt.query_map([], |r| r.get(0))
                .unwrap()
                .map(Result::unwrap)
                .collect()
        };
        let mut fresh: Vec<(FormationKey, String)> = numbered
            .into_iter()
            .filter(|id| !self.dated.contains_key(id))
            .map(|id| {
                let key = by_id
                    .get(id.as_str())
                    .map_or((i64::MAX, String::new(), 0), |s| {
                        self.formation_key(engine, s)
                    });
                (key, id)
            })
            .collect();
        fresh.sort();
        for (_, id) in fresh {
            self.highest += 1;
            self.dated.insert(id.clone(), self.highest);
            self.elder_id.insert(id.clone(), id);
        }

        let merged: Vec<(i64, String, Option<String>)> = {
            let mut stmt = engine
                .db
                .prepare(
                    "SELECT id, section_id, details FROM section_history
                     WHERE id > ?1 AND kind = 'merged' ORDER BY id",
                )
                .unwrap();
            stmt.query_map([self.mark], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .unwrap()
                .map(Result::unwrap)
                .collect()
        };
        self.mark = engine
            .db
            .query_row(
                "SELECT COALESCE(MAX(id), 0) FROM section_history",
                [],
                |r| r.get(0),
            )
            .unwrap();
        for (_, retired, details) in merged {
            let Some(survivor) = details
                .as_deref()
                .and_then(|d| serde_json::from_str::<serde_json::Value>(d).ok())
                .and_then(|d| d.get("into").and_then(|v| v.as_str()).map(str::to_string))
            else {
                continue;
            };
            self.merges += 1;
            let (Some(gone), Some(kept)) = (
                self.elder_id.get(&retired).cloned(),
                self.elder_id.get(&survivor).cloned(),
            ) else {
                continue;
            };
            if self.dated[&gone] < self.dated[&kept] {
                self.swaps += 1;
                self.elder_id.insert(survivor, gone);
                self.elder_id.insert(retired, kept);
            }
        }
        for s in &sections {
            if let Some(shown) = self.elder_id.get(&s.id) {
                self.named
                    .entry(self.dated[shown])
                    .or_default()
                    .insert(s.id.clone());
            }
        }

        let now: BTreeMap<String, (String, i64)> = sections
            .iter()
            .filter(|s| !s.is_user_defined)
            .map(|s| s.id.clone())
            .zip(
                self.from_final(engine, &sections)
                    .into_iter()
                    .zip(&sections)
                    .filter(|(_, s)| !s.is_user_defined)
                    .map(|(label, _)| label),
            )
            .collect();
        let (mut ids, mut numbers) = (0, 0);
        for (id, (final_id, number)) in &now {
            if let Some((was_id, was_number)) = self.shown_final.get(id) {
                ids += usize::from(was_id != final_id);
                numbers += usize::from(was_number != number);
            }
        }
        self.detects += 1;
        self.relabelling_detects += usize::from(ids + numbers > 0);
        self.final_ids_moved += ids;
        self.final_numbers_moved += numbers;
        self.shown_final = now;
    }

    /// The id and the number each section of `sections` takes when both are
    /// read from this catalogue alone.
    fn from_final(
        &self,
        engine: &PersistentEngine,
        sections: &[crate::sections::Section],
    ) -> Vec<(String, i64)> {
        let mut order: Vec<(FormationKey, u64, usize)> = sections
            .iter()
            .enumerate()
            .map(|(i, s)| (self.formation_key(engine, s), digest(&s.polyline), i))
            .collect();
        order.sort();
        let mut taken = BTreeSet::new();
        let mut labels = vec![(String::new(), 0); sections.len()];
        for (place, (_, _, i)) in order.into_iter().enumerate() {
            let id = content_id_for(&sections[i].polyline, &taken).unwrap_or_default();
            taken.insert(id.clone());
            labels[i] = (id, place as i64 + 1);
        }
        labels
    }

    /// The final catalogue under every rule.
    fn read(&self, engine: &mut PersistentEngine) -> Vec<Section> {
        let sections = live(engine);
        let today: HashMap<String, i64> = {
            let mut stmt = engine
                .db
                .prepare("SELECT section_id, number FROM section_numbers")
                .unwrap();
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap()
                .map(Result::unwrap)
                .collect()
        };
        let from_final = self.from_final(engine, &sections);
        sections
            .into_iter()
            .enumerate()
            .map(|(i, s)| {
                let elder = self.elder_id.get(&s.id).cloned().unwrap_or(s.id.clone());
                let mut members = s.activity_ids.clone();
                members.sort();
                Section {
                    kind: if s.is_user_defined { "custom" } else { "auto" }.to_string(),
                    labels: [
                        (s.id.clone(), today.get(&s.id).copied().unwrap_or(0)),
                        (s.id.clone(), self.dated.get(&s.id).copied().unwrap_or(0)),
                        (elder.clone(), self.dated.get(&elder).copied().unwrap_or(0)),
                        from_final[i].clone(),
                    ],
                    line: s.polyline,
                    members,
                    name: s.name,
                }
            })
            .collect()
    }
}

/// What two final catalogues show differently.
#[derive(Default, Clone, Copy)]
struct Tally {
    base: usize,
    here: usize,
    /// Pairs with the same line and members.
    same: usize,
    /// Further pairs that share ground and differ in line or members.
    recut: usize,
    /// Per rule: pairs whose id differs, whose number differs, and sections
    /// whose id or number differs, a section with no partner among them.
    ids: [usize; 4],
    numbers: [usize; 4],
    either: [usize; 4],
    names: usize,
}

impl Tally {
    fn add(&mut self, other: &Tally) {
        self.base += other.base;
        self.here += other.here;
        self.same += other.same;
        self.recut += other.recut;
        self.names += other.names;
        for r in 0..4 {
            self.ids[r] += other.ids[r];
            self.numbers[r] += other.numbers[r];
            self.either[r] += other.either[r];
        }
    }

    fn print(&self, label: &str) {
        let pairs = self.same + self.recut;
        let alone = (self.base - pairs) + (self.here - pairs);
        println!(
            "  {label}: {} against {} sections, {} the same line and members, {} the same \
             ground cut differently, {} with no partner, {} pairs named differently",
            self.base, self.here, self.same, self.recut, alone, self.names
        );
        for (r, rule) in RULES.iter().enumerate() {
            println!(
                "    {rule:5}: id differs on {} pairs, number on {}, id or number on {} sections",
                self.ids[r], self.numbers[r], self.either[r]
            );
        }
    }
}

fn compare(base: &[Section], here: &[Section]) -> Tally {
    let mut pairs: Vec<(usize, usize)> = Vec::new();
    let mut used: BTreeSet<usize> = BTreeSet::new();
    let key = |s: &Section| (s.kind.clone(), digest(&s.line), s.members.clone());
    for (i, a) in base.iter().enumerate() {
        if let Some(j) = (0..here.len()).find(|j| !used.contains(j) && key(&here[*j]) == key(a)) {
            used.insert(j);
            pairs.push((i, j));
        }
    }
    let same = pairs.len();
    let paired: BTreeSet<usize> = pairs.iter().map(|p| p.0).collect();
    let mut scored: Vec<(f64, usize, usize)> = Vec::new();
    for (i, a) in base.iter().enumerate().filter(|(i, _)| !paired.contains(i)) {
        for (j, b) in here.iter().enumerate().filter(|(j, _)| !used.contains(j)) {
            let overlap = tracematch::mutual_overlap(&a.line, &b.line);
            if a.kind == b.kind && overlap >= 0.6 {
                scored.push((overlap, i, j));
            }
        }
    }
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
    let mut taken: BTreeSet<usize> = BTreeSet::new();
    for (_, i, j) in scored {
        if taken.contains(&i) || used.contains(&j) {
            continue;
        }
        taken.insert(i);
        used.insert(j);
        pairs.push((i, j));
    }
    let mut tally = Tally {
        base: base.len(),
        here: here.len(),
        same,
        recut: pairs.len() - same,
        ..Tally::default()
    };
    let alone = (base.len() - pairs.len()) + (here.len() - pairs.len());
    for (i, j) in &pairs {
        if base[*i].name != here[*j].name {
            tally.names += 1;
        }
    }
    for r in 0..4 {
        for (i, j) in &pairs {
            // A hand-cut section's id is the time it was cut.
            let id = base[*i].kind == "auto" && base[*i].labels[r].0 != here[*j].labels[r].0;
            let number = base[*i].labels[r].1 != here[*j].labels[r].1;
            tally.ids[r] += usize::from(id);
            tally.numbers[r] += usize::from(number);
            tally.either[r] += usize::from(id || number);
        }
        tally.either[r] += alone;
    }
    tally
}

// ---------------------------------------------------------------------------
// The fixture of the route and section proof
// ---------------------------------------------------------------------------

/// What the athlete does to one library between two syncs.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Edit {
    Rename,
    Trim,
    Merge,
}

fn edit(engine: &mut PersistentEngine, edit: Edit) {
    match edit {
        Edit::Rename => {
            let id = super::section_holding(engine, "ia0", "auto");
            engine.set_section_name(&id, Some("Lake trunk")).unwrap();
        }
        Edit::Trim => {
            let id = super::section_holding(engine, "ia0", "auto");
            let points = live(engine)
                .into_iter()
                .find(|s| s.id == id)
                .map_or(0, |s| s.polyline.len()) as u32;
            engine.trim_section(&id, 10, points - 30).unwrap();
        }
        Edit::Merge => {
            let first = super::section_holding(engine, "ic0", "auto");
            let second = super::section_holding(engine, "id0", "auto");
            engine.merge_user_sections(&first, &second).unwrap();
        }
    }
    super::settle(engine);
}

/// The fixture grown in `arrival`'s batches and settled, the athlete's edit
/// made after `edit_after` rides have arrived, or after the last.
fn fixture(
    arrival: super::Arrival,
    change: Option<(Edit, Option<usize>)>,
    trace: bool,
) -> (Vec<Section>, Labels) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("library.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine.sign_in_for_test(super::ATHLETE).unwrap();
    let mut config = engine.get_section_config();
    config.min_activities = 3;
    engine.set_section_config(config).unwrap();

    let mut rides = super::rides();
    let last = rides.len();
    rides.extend(super::settling("z"));
    let mut labels = Labels::default();
    for r in &rides {
        labels.starts.insert(r.id.clone(), r.start);
    }
    let mut batches = super::batches(last, arrival);
    batches.extend((last..rides.len()).map(|i| vec![i]));
    let mut arrived = 0;
    for batch in batches {
        for &i in &batch {
            super::sync_ride(&mut engine, &rides[i]);
        }
        super::settle(&mut engine);
        labels.after_detect(&mut engine);
        arrived += batch.len();
        if trace {
            let shown: Vec<String> = labels
                .read(&mut engine)
                .iter()
                .filter(|s| s.kind == "auto")
                .map(|s| {
                    format!(
                        "{}#{}/{}#{} {:.0}m x{}",
                        s.labels[0].0,
                        s.labels[0].1,
                        s.labels[2].0,
                        s.labels[2].1,
                        tracematch::matching::calculate_route_distance(&s.line),
                        s.members.len()
                    )
                })
                .collect();
            println!(
                "    after {}: {}",
                rides[*batch.last().unwrap()].id,
                shown.join("  ")
            );
        }
        if let Some((what, Some(at))) = change
            && arrived == at
        {
            edit(&mut engine, what);
            labels.after_detect(&mut engine);
        }
    }
    if let Some((what, None)) = change {
        edit(&mut engine, what);
        labels.after_detect(&mut engine);
    }
    (labels.read(&mut engine), labels)
}

fn history(label: &str, labels: &Labels) {
    let twice = labels.named.values().filter(|ids| ids.len() > 1).count();
    println!(
        "  {label}: {} numbers issued, {} merges, {} of them retired the lower number, \
         {} numbers named more than one section under the elder rule",
        labels.highest, labels.merges, labels.swaps, twice
    );
    println!(
        "  {label}: under the final rule {} of {} detects moved the id or number of a section \
         already shown, {} ids and {} numbers in all",
        labels.relabelling_detects,
        labels.detects,
        labels.final_ids_moved,
        labels.final_numbers_moved
    );
}

#[test]
#[ignore = "measurement: prints counts and asserts nothing"]
fn arrival_convergence_on_the_fixture() {
    let _serial = crate::test_globals::serial_global_state();
    println!("== the fixture, no edit (today's id#number / the elder rule's, per detect)");
    println!("  at once:");
    let (at_once, at_once_labels) = fixture(super::Arrival::AtOnce, None, true);
    println!("  oldest first:");
    let (oldest, oldest_labels) = fixture(super::Arrival::OldestFirst, None, true);
    history("at once", &at_once_labels);
    history("oldest first", &oldest_labels);
    compare(&at_once, &oldest).print("oldest first against at once");

    // The rides the fixture holds when every course has formed its sections
    // and the fourth rides of three courses are still to come.
    let between = 24;
    for what in [Edit::Rename, Edit::Trim, Edit::Merge] {
        println!("== the fixture, {what:?}");
        let (base, _) = fixture(super::Arrival::AtOnce, Some((what, None)), false);
        let (late, _) = fixture(super::Arrival::OldestFirst, Some((what, None)), false);
        let (mid, _) = fixture(
            super::Arrival::OldestFirst,
            Some((what, Some(between))),
            false,
        );
        compare(&base, &late).print("oldest first, edited after the last ride, against at once");
        compare(&base, &mid).print("oldest first, edited between syncs, against at once");
        compare(&late, &mid).print("edited between syncs against edited after the last ride");
    }
}

// ---------------------------------------------------------------------------
// The public corpus, a person at a time
// ---------------------------------------------------------------------------

struct Ride {
    id: String,
    sport: String,
    start: i64,
    points: Vec<GpsPoint>,
    seconds: Vec<u32>,
}

fn epoch_of(date: &str) -> Option<i64> {
    let (y, rest) = date.split_once('-')?;
    let (m, rest) = rest.split_once('-')?;
    let d = rest.get(0..2)?;
    let (y, m, d): (i64, i64, i64) = (y.parse().ok()?, m.parse().ok()?, d.parse().ok()?);
    let a = (14 - m) / 12;
    let y2 = y + 4800 - a;
    let m2 = m + 12 * a - 3;
    let jdn = d + (153 * m2 + 2) / 5 + 365 * y2 + y2 / 4 - y2 / 100 + y2 / 400 - 32045;
    Some((jdn - 2_440_588) * 86_400)
}

/// The busiest people of the corpus, each one's rides in date order.
fn people(most: usize, least_rides: usize) -> Vec<Vec<Ride>> {
    let root = std::env::var("LAB_GEOLIFE_DIR")
        .ok()
        .filter(|p| !p.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let corpus = match std::env::var("TRACEMATCH_CORPUS") {
                Ok(p) if !p.trim().is_empty() => PathBuf::from(p),
                _ => PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tracematch"),
            };
            corpus.join("geolife/Geolife Trajectories 1.3/Data")
        });
    assert!(root.is_dir(), "the public corpus is missing");
    let (trajectories, _) = geolife::load_geolife(&root, 200, 120);
    let mut by_person: BTreeMap<String, Vec<geolife::GeoTrajectory>> = BTreeMap::new();
    for t in trajectories {
        let person =
            t.id.split_once('_')
                .map(|(u, _)| u.to_string())
                .unwrap_or_default();
        by_person.entry(person).or_default().push(t);
    }
    let mut busiest: Vec<(String, Vec<geolife::GeoTrajectory>)> = by_person
        .into_iter()
        .filter(|(_, rides)| rides.len() >= least_rides)
        .collect();
    busiest.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(a.0.cmp(&b.0)));
    busiest
        .into_iter()
        .take(most)
        .map(|(_, mut rides)| {
            rides.sort_by(|a, b| a.date.cmp(&b.date).then(a.id.cmp(&b.id)));
            rides
                .into_iter()
                .enumerate()
                .map(|(i, t)| Ride {
                    id: format!("ride{i:03}"),
                    sport: t.sport,
                    start: epoch_of(&t.date).unwrap_or(0) + i as i64,
                    seconds: t.seconds.iter().map(|s| s.round() as u32).collect(),
                    points: t.points,
                })
                .collect()
        })
        .collect()
}

fn store_and_detect(engine: &mut PersistentEngine, rides: &[&Ride]) {
    for r in rides {
        engine
            .add_activity(r.id.clone(), r.points.clone(), r.sport.clone())
            .expect("add");
        engine
            .update_activity_metadata(&r.id, Some(r.start), None, None, None)
            .expect("metadata");
        if r.seconds.len() == r.points.len() {
            engine.set_time_streams_flat(std::slice::from_ref(&r.id), &r.seconds, &[0]);
        }
    }
    let handle = engine.detect_sections_background();
    let (main, cache) = handle.recv_state_with_cache();
    let (sections, processed) = match main {
        WorkerPoll::Ready(v) => v,
        _ => panic!("the detection worker did not answer"),
    };
    engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save");
}

/// One person's library grown in `batches`, then settled by rides on ground
/// of their own, one a detect.
fn person(rides: &[Ride], batches: &[Vec<usize>]) -> (Vec<Section>, Labels) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("library.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let mut labels = Labels::default();
    for r in rides {
        labels.starts.insert(r.id.clone(), r.start);
    }
    for batch in batches {
        let refs: Vec<&Ride> = batch.iter().map(|&i| &rides[i]).collect();
        store_and_detect(&mut engine, &refs);
        labels.after_detect(&mut engine);
    }
    for i in 0..=usize::from(tracematch::sections::DEFAULT_K) {
        let lat = -40.0 + i as f64;
        let filler = Ride {
            id: format!("settle{i}"),
            sport: "Ride".to_string(),
            start: 4_102_444_800 + i as i64 * 86_400,
            points: vec![GpsPoint::new(lat, 150.0), GpsPoint::new(lat, 150.005)],
            seconds: vec![0, 60],
        };
        store_and_detect(&mut engine, &[&filler]);
        labels.after_detect(&mut engine);
    }
    (labels.read(&mut engine), labels)
}

#[test]
#[ignore = "measurement: reads the public corpus from disk and asserts nothing"]
fn arrival_convergence_on_the_public_corpus() {
    let _serial = crate::test_globals::serial_global_state();
    let read = |name: &str, default: usize| {
        std::env::var(name)
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(default)
    };
    let everyone = people(
        read("CONVERGENCE_PEOPLE", 12),
        read("CONVERGENCE_RIDES", 25),
    );
    let mut totals = [Tally::default(); 3];
    let (mut issued, mut merges, mut swaps, mut twice) = (0, 0, 0, 0);
    let (mut detects, mut relabelling, mut ids_moved, mut numbers_moved) = (0, 0, 0, 0);
    for (p, rides) in everyone.iter().enumerate() {
        let started = std::time::Instant::now();
        let n = rides.len();
        let mut weekly: Vec<Vec<usize>> = Vec::new();
        for i in 0..n {
            match weekly.last_mut() {
                Some(week) if rides[week[0]].start / WEEK == rides[i].start / WEEK => week.push(i),
                _ => weekly.push(vec![i]),
            }
        }
        let (at_once, _) = person(rides, &[(0..n).collect()]);
        let (again, _) = person(rides, &[(0..n).collect()]);
        let (oldest, oldest_labels) = person(rides, &(0..n).map(|i| vec![i]).collect::<Vec<_>>());
        let (weeks, _) = person(rides, &weekly);
        println!(
            "== person {}: {n} rides over {} weeks ({} s)",
            p + 1,
            weekly.len(),
            started.elapsed().as_secs()
        );
        history("oldest first", &oldest_labels);
        issued += oldest_labels.highest;
        merges += oldest_labels.merges;
        swaps += oldest_labels.swaps;
        detects += oldest_labels.detects;
        relabelling += oldest_labels.relabelling_detects;
        ids_moved += oldest_labels.final_ids_moved;
        numbers_moved += oldest_labels.final_numbers_moved;
        twice += oldest_labels
            .named
            .values()
            .filter(|ids| ids.len() > 1)
            .count();
        for (t, (label, here)) in [
            ("at once, again", &again),
            ("oldest first against at once", &oldest),
            ("weekly batches against at once", &weeks),
        ]
        .into_iter()
        .enumerate()
        {
            let tally = compare(&at_once, here);
            tally.print(label);
            totals[t].add(&tally);
        }
        let tally = compare(&oldest, &weeks);
        tally.print("weekly batches against oldest first");
    }
    println!("== {} people together", everyone.len());
    println!(
        "  oldest first: {issued} numbers issued, {merges} merges, {swaps} of them retired the \
         lower number, {twice} numbers named more than one section under the elder rule"
    );
    println!(
        "  oldest first: under the final rule {relabelling} of {detects} detects moved the id or \
         number of a section already shown, {ids_moved} ids and {numbers_moved} numbers in all"
    );
    for (label, tally) in [
        "at once, again",
        "oldest first against at once",
        "weekly batches against at once",
    ]
    .iter()
    .zip(&totals)
    {
        tally.print(label);
    }
}
