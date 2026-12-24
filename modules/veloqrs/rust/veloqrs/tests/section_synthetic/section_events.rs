//! The lifecycle emitter: the identity apply turns fired changes into
//! `section_history` and `section_geometry` rows, written inside the same
//! transaction as the catalogue save. What this file holds:
//! - two stories, vault because the ledger is not a core promise: corridor
//!   rides arrive a week apart and then fork, and ground is left and returned
//!   to. Each checks that every change fired is written once, that each row
//!   naming a geometry version decodes, that each child names its parent and
//!   that an activity near a change lists it on its own read,
//! - a promotion mutation (trim, reference change, accept, expand, reset)
//!   drops the pin,
//! - naming a section pins it against a re-cut of its ground.
//!
//! Synthetic geometry only; corridors sit >100 m apart so the 50 m ground
//! metric never bridges them.
//!
//! Run:
//!   cargo test -p veloqrs --features synthetic --test section_synthetic -- section_events::

use tracematch::scenarios::LifecycleActivity;
use tracematch::{GpsPoint, shares_ground};

use crate::fixture_support::{deg_lat, deg_lon};
use crate::lifecycle_support::*;

const DAY: i64 = 86_400;
const T0: i64 = 1_700_000_000;
const TRUNK_LEN_M: f64 = 2_000.0;
const STEP_M: f64 = 10.0;
const BASE_LAT: f64 = 46.0;
const BASE_LON: f64 = 7.10;

fn pt(north_m: f64, east_m: f64) -> GpsPoint {
    GpsPoint {
        latitude: BASE_LAT + deg_lat(north_m),
        longitude: BASE_LON + deg_lon(east_m, BASE_LAT),
        elevation: Some(500.0),
    }
}

fn corridor_ride(east_m: f64, jitter_m: f64) -> Vec<GpsPoint> {
    let mut pts = Vec::new();
    let mut d = 0.0;
    while d <= TRUNK_LEN_M {
        pts.push(pt(d, east_m + jitter_m));
        d += STEP_M;
    }
    pts
}

fn corridor_ground(east_m: f64) -> Vec<GpsPoint> {
    corridor_ride(east_m, 0.0)
}

fn act(id: String, day: i64, pts: Vec<GpsPoint>) -> LifecycleActivity {
    LifecycleActivity {
        id,
        sport_type: "Ride".to_string(),
        start_date_unix: T0 + day * DAY,
        gps_points: pts,
    }
}

/// `count` laterally jittered rides of one corridor, one per day.
fn corridor_rides(prefix: &str, east_m: f64, count: usize, day0: i64) -> Vec<LifecycleActivity> {
    (0..count)
        .map(|i| {
            let jitter = (i as f64 - (count as f64 - 1.0) / 2.0) * 1.5;
            act(
                format!("{prefix}_{i:02}"),
                day0 + i as i64,
                corridor_ride(east_m, jitter),
            )
        })
        .collect()
}

/// The busiest visible section on `ground`.
fn section_on(snap: &SectionSnapshot, ground: &[GpsPoint]) -> Option<(String, SectionFingerprint)> {
    snap.sections
        .iter()
        .filter(|(_, f)| shares_ground(&f.polyline, ground))
        .max_by_key(|(_, f)| f.visit_count)
        .map(|(id, f)| (id.clone(), f.clone()))
}

// ---------------------------------------------------------------- lineage

/// A ride that follows the trunk to its midpoint and peels east.
fn fork_ride(jitter_m: f64) -> Vec<GpsPoint> {
    let mut pts = Vec::new();
    let mut d = 0.0;
    while d <= TRUNK_LEN_M / 2.0 {
        pts.push(pt(d, jitter_m));
        d += STEP_M;
    }
    // North-east at 45 degrees for the second half.
    let leg = TRUNK_LEN_M / 2.0;
    let mut t = STEP_M;
    while t <= leg {
        let along = t / 2f64.sqrt();
        pts.push(pt(TRUNK_LEN_M / 2.0 + along, along + jitter_m));
        t += STEP_M;
    }
    pts
}

fn fork_rides(prefix: &str, count: usize, day0: i64) -> Vec<LifecycleActivity> {
    (0..count)
        .map(|i| {
            let jitter = (i as f64 - (count as f64 - 1.0) / 2.0) * 1.5;
            act(
                format!("{prefix}_{i:02}"),
                day0 + i as i64,
                fork_ride(jitter),
            )
        })
        .collect()
}

// ----------------------------------------------------------------- stories

/// Every row of a section's ledger, oldest first.
fn ledger(
    engine: &veloqrs::PersistentEngine,
    id: &str,
) -> Vec<veloqrs::persistence::sections::SectionHistoryEvent> {
    engine.section_history(id)
}

fn kinds(rows: &[veloqrs::persistence::sections::SectionHistoryEvent]) -> Vec<&str> {
    rows.iter().map(|row| row.kind.as_str()).collect()
}

fn details_of(row: &veloqrs::persistence::sections::SectionHistoryEvent) -> serde_json::Value {
    row.details
        .as_deref()
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or(serde_json::Value::Null)
}

/// No two rows of one ledger are the same change written twice, and each row
/// that names a geometry version has a line stored under it.
fn assert_written_once_and_decodable(engine: &veloqrs::PersistentEngine, id: &str) {
    let rows = ledger(engine, id);
    for (i, row) in rows.iter().enumerate() {
        for other in &rows[i + 1..] {
            assert!(
                (&row.kind, row.geometry_version, &row.details)
                    != (&other.kind, other.geometry_version, &other.details),
                "{id}: the {} row is written twice",
                row.kind
            );
        }
        if let Some(version) = row.geometry_version {
            let line = engine
                .section_geometry_polyline(id, version)
                .unwrap_or_else(|| panic!("{id}: the {} row names version {version}", row.kind));
            assert!(line.len() >= 2, "{id}: version {version} holds no line");
        }
    }
}

/// Scenario: rides of one corridor arrive a week apart, forking rides a week
/// apart after them, then filler rides on other ground run out the debounce.
/// Expected behaviour: each section was formed once, the trunk's ledger holds
/// a split or a re-cut and no change twice, each row naming a version decodes,
/// and each child the split made names the trunk as its parent and is named
/// by the trunk's split row. An activity on the trunk lists a fired change on
/// its own read and one on ground elsewhere lists none.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_corridor_that_forks_months_later_records_each_change_once() {
    let (mut engine, _dir) = fresh_engine();
    let trunk_rides = corridor_rides("ct", 0.0, 9, 0)
        .into_iter()
        .enumerate()
        .map(|(i, mut ride)| {
            ride.start_date_unix = T0 + i as i64 * 7 * DAY;
            ride
        })
        .collect::<Vec<_>>();
    for ride in &trunk_rides {
        ingest_step(&mut engine, "corridor", &[ride]);
    }
    let forks = fork_rides("cf", 9, 70)
        .into_iter()
        .enumerate()
        .map(|(i, mut ride)| {
            ride.start_date_unix = T0 + (70 + i as i64 * 7) * DAY;
            ride
        })
        .collect::<Vec<_>>();
    for ride in &forks {
        ingest_step(&mut engine, "fork", &[ride]);
    }
    drain(&mut engine, "fill", DEBOUNCE + 1);

    let live: Vec<String> = engine.get_sections().iter().map(|s| s.id.clone()).collect();
    assert!(!live.is_empty(), "corpus fault: no section stands");
    let mut fired = std::collections::BTreeSet::new();
    for id in &live {
        let rows = ledger(&engine, id);
        let formed = kinds(&rows).iter().filter(|k| **k == "formed").count();
        assert_eq!(formed, 1, "{id}: formed once, ledger {:?}", kinds(&rows));
        assert_written_once_and_decodable(&engine, id);
        for split in rows.iter().filter(|row| row.kind == "split") {
            assert!(
                !rows
                    .iter()
                    .any(|row| row.kind == "recut" && row.at == split.at),
                "{id}: one split wrote a split row and a re-cut row, ledger {:?}",
                kinds(&rows)
            );
        }
        fired.extend(rows.iter().map(|row| row.kind.clone()));
    }
    assert!(
        fired.contains("split") || fired.contains("recut"),
        "the fork changed no section, ledgers hold {fired:?}"
    );

    for lineage in engine.section_lineages() {
        let child_rows = ledger(&engine, &lineage.section_id);
        assert!(
            child_rows
                .iter()
                .any(|row| details_of(row)["split_from"] == lineage.parent_id.as_str()),
            "{}: its birth row does not name its parent",
            lineage.section_id
        );
        let names_child = ledger(&engine, &lineage.parent_id).iter().any(|row| {
            row.kind == "split"
                && details_of(row)["siblings"]
                    .as_array()
                    .is_some_and(|ids| ids.iter().any(|id| id == lineage.section_id.as_str()))
        });
        assert!(
            names_child,
            "{}: the parent's split row does not name it",
            lineage.section_id
        );
    }

    let mut listed = 0;
    for ride in trunk_rides.iter().chain(&forks) {
        for change in engine.activity_detail_data(&ride.id, 2).ledger_changes {
            let rows = ledger(&engine, &change.section_id);
            let row = rows
                .iter()
                .find(|row| row.id == change.event_id.0)
                .unwrap_or_else(|| panic!("{}: a change names no ledger row", ride.id));
            assert_eq!(row.kind, change.kind, "{}", ride.id);
            assert_eq!(row.at, change.at, "{}", ride.id);
            listed += 1;
        }
    }
    assert!(listed > 0, "no ride lists any change near it");
    assert!(
        engine
            .activity_detail_data("fill-0", 2)
            .ledger_changes
            .is_empty(),
        "a ride on other ground lists a change"
    );
}

/// Scenario: a corridor's rides are all removed and filler runs out the
/// debounce, then the rides come back.
/// Expected behaviour: the corridor's ledger reads formed, dissolved, restored,
/// once each, on the one id, with the restore versioned. Any merge row in any
/// ledger names a survivor that stands or is retired itself.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn ground_left_and_returned_to_reads_dissolved_then_restored_on_one_id() {
    let (mut engine, _dir) = fresh_engine();
    let rides_a = corridor_rides("ca", 0.0, 9, 0);
    let rides_b = corridor_rides("cb", 1_500.0, 9, 10);
    let mut pool = refs(&rides_a);
    pool.extend(refs(&rides_b));
    let cold = ingest_step(&mut engine, "cold", &pool).snapshot;
    let (id_a, fp_a) = section_on(&cold, &corridor_ground(0.0)).expect("corpus fault: corridor A");

    for aid in &fp_a.activity_ids {
        engine.remove_activity(aid).expect("remove_activity");
    }
    drain(&mut engine, "gone", DEBOUNCE);
    let left = ledger(&engine, &id_a);
    assert_eq!(
        kinds(&left),
        ["formed", "dissolved"],
        "the dissolve is written once"
    );
    assert_written_once_and_decodable(&engine, &id_a);

    let back: Vec<&LifecycleActivity> = rides_a
        .iter()
        .filter(|a| fp_a.activity_ids.contains(&a.id))
        .collect();
    let snap = ingest_step(&mut engine, "back", &back).snapshot;
    assert!(
        snap.sections.contains_key(&id_a),
        "the ground did not come back under its id"
    );
    let rows = ledger(&engine, &id_a);
    assert_eq!(kinds(&rows), ["formed", "dissolved", "restored"]);
    assert!(
        rows[2].geometry_version.is_some(),
        "the restore is not versioned"
    );
    assert_written_once_and_decodable(&engine, &id_a);

    let retired: Vec<String> = engine
        .retired_sections()
        .into_iter()
        .map(|r| r.section_id)
        .collect();
    for id in snap.sections.keys().cloned().chain(retired.clone()) {
        for row in ledger(&engine, &id).iter().filter(|r| r.kind == "merged") {
            let into = details_of(row)["into"]
                .as_str()
                .map(str::to_string)
                .unwrap_or_default();
            assert!(
                snap.sections.contains_key(&into) || retired.contains(&into),
                "{id}: a merge names no survivor"
            );
        }
    }
}

// ------------------------------------------------------------ PR re-basing

// ----------------------------------------------------------------- retired

/// A pin holds a stored line against the detector. A user who accepts,
/// trims, re-references or re-matches the section has taken it
/// over, and the pin goes with the edit rather than fighting it.
#[test]
fn a_promotion_mutation_drops_the_pin() {
    let (mut engine, _dir) = fresh_engine();
    let rides = corridor_rides("ca", 0.0, 9, 0);
    let snap = ingest_step(&mut engine, "cold", &refs(&rides)).snapshot;
    let (id, _) = section_on(&snap, &corridor_ground(0.0)).expect("corpus fault: no section");

    let pin = |engine: &mut veloqrs::PersistentEngine| {
        engine
            .revert_section_to_version(&id, 1)
            .expect("revert pins");
        assert_eq!(engine.pinned_section_version(&id), Some(1));
    };

    pin(&mut engine);
    let len = engine.get_section_by_id(&id).unwrap().polyline.len() as u32;
    engine.trim_section(&id, 1, len - 2).expect("trim");
    assert_eq!(
        engine.pinned_section_version(&id),
        None,
        "a trim drops the pin"
    );

    pin(&mut engine);
    let other = engine
        .get_section_by_id(&id)
        .unwrap()
        .activity_ids
        .into_iter()
        .find(|a| a != &rides[0].id)
        .expect("a second member");
    engine
        .set_section_reference(&id, &other)
        .expect("set reference");
    assert_eq!(
        engine.pinned_section_version(&id),
        None,
        "a reference change drops the pin"
    );

    // A trim and a reference change take the section over, so it is reset to
    // an auto section before an accept has something left to promote.
    engine.reset_section_bounds(&id).expect("back to auto");
    pin(&mut engine);
    engine.accept_section(&id).expect("accept");
    assert_eq!(
        engine.pinned_section_version(&id),
        None,
        "an accept drops the pin"
    );

    pin(&mut engine);
    let aid = rides[0].id.clone();
    let last = engine.get_gps_track(&aid).expect("a stored track").len() as u32 - 1;
    engine
        .expand_section_bounds(&id, &aid, 0, last)
        .expect("expand");
    assert_eq!(
        engine.pinned_section_version(&id),
        None,
        "an expand drops the pin"
    );

    pin(&mut engine);
    engine.reset_section_bounds(&id).expect("reset");
    assert_eq!(
        engine.pinned_section_version(&id),
        None,
        "a reset drops the pin"
    );
}

/// Naming an auto section makes its line the athlete's: the next detection
/// that would re-cut its ground leaves it whole, under its id and name.
#[test]
fn a_named_section_survives_a_recut_of_its_ground() {
    let (mut engine, _dir) = fresh_engine();
    let straight = corridor_rides("ca", 0.0, 9, 0);
    let snap = ingest_step(&mut engine, "cold", &refs(&straight)).snapshot;
    let (trunk, _) = section_on(&snap, &corridor_ground(0.0)).expect("corpus fault: no trunk");
    let line_before = engine.get_section_by_id(&trunk).unwrap().polyline;

    engine
        .set_section_name(&trunk, Some("Morning Berg"))
        .expect("name");
    assert_eq!(engine.pinned_section_version(&trunk), Some(1));
    engine
        .set_section_name(&trunk, Some("Berg Loop"))
        .expect("rename");
    assert_eq!(engine.pinned_section_version(&trunk), Some(1));

    let forked = fork_rides("cf", 9, 20);
    ingest_step(&mut engine, "fork", &refs(&forked));

    let kept = engine
        .get_section_by_id(&trunk)
        .expect("the named section survives the fork");
    assert_eq!(kept.polyline, line_before);
    assert_eq!(
        engine
            .get_all_section_names()
            .get(&trunk)
            .map(String::as_str),
        Some("Berg Loop")
    );
    assert_eq!(engine.pinned_section_version(&trunk), Some(1));
    assert!(
        engine
            .section_history(&trunk)
            .iter()
            .all(|e| e.kind != "split"),
        "a pinned section is not split"
    );
}
