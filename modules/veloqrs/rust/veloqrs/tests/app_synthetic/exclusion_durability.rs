//! An exclusion is a user decision on a junction row. Every editing path
//! that rebuilds a section's junction rows must carry the flag across, and
//! every read that serves cached results must drop them when the flag
//! moves, or exclude quietly stops meaning anything.

#![cfg(feature = "synthetic")]

use tempfile::TempDir;
use tracematch::scenarios::{LifecycleConfig, LifecycleCorpus};
use veloqrs::{ActivityMetrics, PersistentEngine};

fn corpus() -> LifecycleCorpus {
    LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count: 30,
        bucket_b_delta_count: 0,
        bucket_e_delta_count: 0,
        parallel_street_count: 0,
        ..LifecycleConfig::default()
    })
}

/// An engine holding a detected catalogue, plus one auto section id and
/// one of its member activities to exclude.
fn engine_with_excludable(dir: &TempDir) -> (PersistentEngine, String, String) {
    let corpus = corpus();
    let path = dir.path().join("exclusion.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let mut metrics = Vec::new();
    let mut ids = Vec::new();
    let mut times: Vec<u32> = Vec::new();
    let mut offsets = Vec::new();
    for a in corpus.through_a() {
        engine
            .add_activity(a.id.clone(), a.gps_points.clone(), a.sport_type.clone())
            .unwrap();
        engine
            .update_activity_metadata(&a.id, Some(a.start_date_unix), None, None, None)
            .unwrap();
        // A 1 s-per-point stream so junction rows carry lap times and the
        // performance panel has records to serve.
        let n = a.gps_points.len() as u32;
        offsets.push(times.len() as u32);
        times.extend(0..n);
        ids.push(a.id.clone());
        metrics.push(ActivityMetrics {
            activity_id: a.id.clone(),
            name: a.id.clone(),
            date: a.start_date_unix,
            distance: 1000.0,
            moving_time: n,
            elapsed_time: n,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: a.sport_type.clone(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        });
    }
    offsets.push(times.len() as u32);
    engine.set_activity_metrics(metrics).unwrap();
    engine.set_time_streams_flat(&ids, &times, &offsets);
    let handle = engine.detect_sections_background();
    let (sections, _) = handle.recv().expect("the detect ran");
    engine.apply_sections(sections).unwrap();

    let section = engine
        .get_sections_by_type(None)
        .into_iter()
        .filter(|s| !s.is_user_defined)
        .max_by_key(|s| s.activity_ids.len())
        .expect("an auto section from 30 overlapping tracks");
    let member = section.activity_ids.first().cloned().unwrap();
    (engine, section.id, member)
}

fn excluded(engine: &PersistentEngine, section_id: &str) -> Vec<String> {
    engine.get_excluded_activity_ids(section_id)
}

/// An engine whose detected catalogue includes a member with several laps
/// on one section, plus that section's id and the excluded lap's index.
fn engine_with_lapped_member(dir: &TempDir) -> (PersistentEngine, String, u32) {
    let corpus = corpus();
    let track = corpus.bucket_c_single.lapped(3);
    let (engine, section_id, starts) = engine_with_member_track(dir, &corpus, track);
    (engine, section_id, starts[1])
}

/// An engine whose detected catalogue holds `act_lapped` with the given
/// track, plus a section that gives it several rows and those rows'
/// `start_index` values in ascending order.
fn engine_with_member_track(
    dir: &TempDir,
    corpus: &LifecycleCorpus,
    track: Vec<tracematch::GpsPoint>,
) -> (PersistentEngine, String, Vec<u32>) {
    let path = dir.path().join("exclusion_laps.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    for a in corpus.through_a() {
        engine
            .add_activity(a.id.clone(), a.gps_points.clone(), a.sport_type.clone())
            .unwrap();
        engine
            .update_activity_metadata(&a.id, Some(a.start_date_unix), None, None, None)
            .unwrap();
    }
    let base = &corpus.bucket_c_single;
    engine
        .add_activity("act_lapped".to_string(), track, base.sport_type.clone())
        .unwrap();
    engine
        .update_activity_metadata("act_lapped", Some(base.start_date_unix), None, None, None)
        .unwrap();
    let handle = engine.detect_sections_background();
    let (sections, _) = handle.recv().expect("the detect ran");
    engine.apply_sections(sections).unwrap();

    let candidate_ids: Vec<String> = engine
        .get_sections_for_activity("act_lapped")
        .iter()
        .map(|s| s.id.clone())
        .collect();
    let section = candidate_ids
        .iter()
        .filter_map(|id| engine.get_section_by_id(id))
        .filter(|s| !s.is_user_defined)
        .find(|s| {
            s.activity_portions
                .iter()
                .filter(|p| p.activity_id == "act_lapped")
                .count()
                >= 2
        })
        .expect("a section holding several act_lapped laps");
    let mut starts: Vec<u32> = section
        .activity_portions
        .iter()
        .filter(|p| p.activity_id == "act_lapped")
        .map(|p| p.start_index)
        .collect();
    starts.sort_unstable();
    (engine, section.id.clone(), starts)
}

/// An engine holding `act_lapped` with the given track and a section cut by
/// hand over `cut` (inclusive indices into that track), plus the section id
/// and the start index of each row `act_lapped` holds on it. The cut does not
/// depend on what the detector makes of the track.
fn engine_with_member_cut(
    dir: &TempDir,
    corpus: &LifecycleCorpus,
    track: Vec<tracematch::GpsPoint>,
    cut: (u32, u32),
) -> (PersistentEngine, String, Vec<u32>) {
    let path = dir.path().join("exclusion_cut.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let base = &corpus.bucket_c_single;
    let slice = track[cut.0 as usize..=cut.1 as usize].to_vec();
    engine
        .add_activity("act_lapped".to_string(), track, base.sport_type.clone())
        .unwrap();
    engine
        .update_activity_metadata("act_lapped", Some(base.start_date_unix), None, None, None)
        .unwrap();
    let section_id = engine
        .create_section(veloqrs::sections::CreateSectionParams {
            sport_type: base.sport_type.clone(),
            distance_meters: tracematch::matching::calculate_route_distance(&slice),
            polyline: slice,
            name: Some("Out and back".to_string()),
            source_activity_id: Some("act_lapped".to_string()),
            start_index: Some(cut.0),
            end_index: Some(cut.1),
        })
        .unwrap();
    engine.attach_new_activities(&["act_lapped".to_string()]);
    let mut starts: Vec<u32> = engine
        .get_section_by_id(&section_id)
        .expect("the cut section")
        .activity_portions
        .iter()
        .filter(|p| p.activity_id == "act_lapped")
        .map(|p| p.start_index)
        .collect();
    starts.sort_unstable();
    (engine, section_id, starts)
}

fn lapped_exclusions(engine: &PersistentEngine, section_id: &str) -> Vec<(String, u32)> {
    engine
        .get_excluded_section_laps(section_id)
        .into_iter()
        .filter(|(aid, _)| aid == "act_lapped")
        .collect()
}

#[test]
fn an_exclusion_survives_a_trim() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, member) = engine_with_excludable(&dir);
    engine.exclude_activity_from_section(&sid, &member).unwrap();
    assert_eq!(excluded(&engine, &sid), vec![member.clone()]);

    let len = engine.get_section_by_id(&sid).unwrap().polyline.len() as u32;
    engine.trim_section(&sid, 1, len - 2).unwrap();

    assert_eq!(
        excluded(&engine, &sid),
        vec![member],
        "trimming a section must not forget its exclusions"
    );
}

#[test]
fn an_exclusion_survives_a_bounds_reset() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, member) = engine_with_excludable(&dir);

    let len = engine.get_section_by_id(&sid).unwrap().polyline.len() as u32;
    engine.trim_section(&sid, 1, len - 2).unwrap();
    engine.exclude_activity_from_section(&sid, &member).unwrap();
    assert_eq!(excluded(&engine, &sid), vec![member.clone()]);

    engine.reset_section_bounds(&sid).unwrap();

    assert_eq!(
        excluded(&engine, &sid),
        vec![member],
        "resetting bounds must not forget exclusions"
    );
}

#[test]
fn an_excluded_activity_stays_out_of_the_member_list_after_a_trim() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, member) = engine_with_excludable(&dir);
    engine.exclude_activity_from_section(&sid, &member).unwrap();

    let len = engine.get_section_by_id(&sid).unwrap().polyline.len() as u32;
    engine.trim_section(&sid, 1, len - 2).unwrap();

    let after = engine.get_section_by_id(&sid).unwrap();
    assert!(
        !after.activity_ids.contains(&member),
        "the excluded activity returned as an included member"
    );
}

/// One excluded lap of a three-lap member must ride across a trim as
/// exactly one excluded lap: not lost, not widened to the whole activity.
#[test]
fn a_per_lap_exclusion_survives_a_trim() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, lap) = engine_with_lapped_member(&dir);
    engine.exclude_section_lap(&sid, "act_lapped", lap).unwrap();
    assert_eq!(lapped_exclusions(&engine, &sid).len(), 1);

    let len = engine.get_section_by_id(&sid).unwrap().polyline.len() as u32;
    engine.trim_section(&sid, 1, len - 2).unwrap();

    assert_eq!(
        lapped_exclusions(&engine, &sid).len(),
        1,
        "the excluded lap must survive the rebuild"
    );
    assert!(
        !excluded(&engine, &sid).contains(&"act_lapped".to_string()),
        "a per-lap exclusion must not widen to the whole activity"
    );
}

/// A re-attach that changes the member's lap count must still carry the
/// exclusion. It lands on the rebuilt traversal nearest the one the user
/// excluded, rather than being dropped because the row count moved.
#[test]
fn a_per_lap_exclusion_survives_a_recut_that_changes_the_lap_count() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, lap) = engine_with_lapped_member(&dir);
    engine.exclude_section_lap(&sid, "act_lapped", lap).unwrap();
    assert_eq!(lapped_exclusions(&engine, &sid).len(), 1);
    let laps = |dir: &TempDir| -> i64 {
        rusqlite::Connection::open(dir.path().join("exclusion_laps.db"))
            .and_then(|db| {
                db.query_row(
                    "SELECT COUNT(*) FROM section_activities WHERE activity_id = 'act_lapped'",
                    [],
                    |r| r.get(0),
                )
            })
            .expect("lap count")
    };
    let before = laps(&dir);

    let corpus = corpus();
    let base = &corpus.bucket_c_single;
    let mut four_passes = base.lapped(3);
    let mut back = base.gps_points.clone();
    back.reverse();
    four_passes.extend(back);
    engine
        .add_activity(
            "act_lapped".to_string(),
            four_passes,
            base.sport_type.clone(),
        )
        .unwrap();
    engine.attach_new_activities(&["act_lapped".to_string()]);

    assert!(
        laps(&dir) != before,
        "the fourth pass left the lap count unchanged, so this proves nothing"
    );
    assert_eq!(
        lapped_exclusions(&engine, &sid).len(),
        1,
        "the excluded lap must ride across a rebuild that changes the lap count"
    );
    assert!(
        !excluded(&engine, &sid).contains(&"act_lapped".to_string()),
        "a per-lap exclusion must not widen to the whole activity"
    );
}

/// A member rides out along the ground and back over it, and the user
/// excludes the return lap. The ride is then imported again without its
/// return, which rebuilds the member as one row, a whole lap away from the
/// excluded one: the exclusion must not land on it, and the activity stays
/// in the section's times. A trim cannot reach this, since a pass over the
/// whole line runs every stretch of it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_lap_exclusion_does_not_move_onto_a_lone_traversal_far_from_it_after_a_recut() {
    let dir = TempDir::new().unwrap();
    let corpus = corpus();
    let ground = &corpus.bucket_c_single.gps_points;
    let outward = ground[..200].to_vec();
    let mut track = outward.clone();
    let mut back = ground[..90].to_vec();
    back.reverse();
    track.extend(back);
    let (mut engine, sid, starts) = engine_with_member_cut(&dir, &corpus, track, (31, 89));
    assert_eq!(
        starts,
        vec![31, 200],
        "the member must hold two laps to start"
    );
    engine.exclude_section_lap(&sid, "act_lapped", 200).unwrap();
    assert_eq!(lapped_exclusions(&engine, &sid).len(), 1);

    engine
        .add_activity(
            "act_lapped".to_string(),
            outward,
            corpus.bucket_c_single.sport_type.clone(),
        )
        .unwrap();
    engine.attach_new_activities(&["act_lapped".to_string()]);

    let rows: Vec<u32> = engine
        .get_section_by_id(&sid)
        .unwrap()
        .activity_portions
        .iter()
        .filter(|p| p.activity_id == "act_lapped")
        .map(|p| p.start_index)
        .collect();
    assert_eq!(rows, vec![31], "the recut must leave one traversal");
    assert!(
        lapped_exclusions(&engine, &sid).is_empty(),
        "the exclusion moved onto a traversal far from the lap it named"
    );
    assert!(
        engine
            .get_section_by_id(&sid)
            .unwrap()
            .activity_ids
            .contains(&"act_lapped".to_string()),
        "the activity dropped out of the section's times"
    );
}

#[test]
fn an_exclusion_survives_a_reattach() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, member) = engine_with_excludable(&dir);
    engine.exclude_activity_from_section(&sid, &member).unwrap();

    engine.attach_new_activities(std::slice::from_ref(&member));

    assert_eq!(
        excluded(&engine, &sid),
        vec![member],
        "the attach path silently dropped the exclusion"
    );
}

/// Same for a single excluded lap: the re-attach keeps it a per-lap state.
#[test]
fn a_per_lap_exclusion_survives_a_reattach() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, lap) = engine_with_lapped_member(&dir);
    engine.exclude_section_lap(&sid, "act_lapped", lap).unwrap();

    engine.attach_new_activities(&["act_lapped".to_string()]);

    assert_eq!(
        lapped_exclusions(&engine, &sid).len(),
        1,
        "the excluded lap must survive the re-attach"
    );
    assert!(
        !excluded(&engine, &sid).contains(&"act_lapped".to_string()),
        "a per-lap exclusion must not widen to the whole activity"
    );
}

/// A re-detect over the same activity set keeps section ids stable, so it
/// must keep their exclusions too. The catalogue save may not treat the
/// junction rows as disposable.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_exclusion_survives_a_redetect() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, member) = engine_with_excludable(&dir);
    engine.exclude_activity_from_section(&sid, &member).unwrap();

    let handle = engine.detect_sections_background();
    let (sections, _) = handle.recv().expect("the detect ran");
    engine.apply_sections(sections).unwrap();

    assert_eq!(
        excluded(&engine, &sid),
        vec![member],
        "the catalogue save dropped the exclusion"
    );
}

/// Per-lap state must also ride across a re-detect of the same set.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_per_lap_exclusion_survives_a_redetect() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, lap) = engine_with_lapped_member(&dir);
    engine.exclude_section_lap(&sid, "act_lapped", lap).unwrap();

    let handle = engine.detect_sections_background();
    let (sections, _) = handle.recv().expect("the detect ran");
    engine.apply_sections(sections).unwrap();

    assert_eq!(
        lapped_exclusions(&engine, &sid).len(),
        1,
        "the excluded lap must survive the re-detect"
    );
    assert!(
        !excluded(&engine, &sid).contains(&"act_lapped".to_string()),
        "a per-lap exclusion must not widen to the whole activity"
    );
}

/// A detection save over a member that gained a pass rebuilds its rows
/// through the capture and reapply carry, not the attach path. The excluded
/// lap lands on one rebuilt row and does not widen to the whole activity.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_lap_exclusion_survives_a_detection_save_that_changes_the_row_count() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, lap) = engine_with_lapped_member(&dir);
    engine.exclude_section_lap(&sid, "act_lapped", lap).unwrap();
    let rows = |dir: &TempDir| -> i64 {
        rusqlite::Connection::open(dir.path().join("exclusion_laps.db"))
            .and_then(|db| {
                db.query_row(
                    "SELECT COUNT(*) FROM section_activities WHERE activity_id = 'act_lapped'",
                    [],
                    |r| r.get(0),
                )
            })
            .expect("row count")
    };
    let before = rows(&dir);

    let corpus = corpus();
    let base = &corpus.bucket_c_single;
    let mut four_passes = base.lapped(3);
    let mut back = base.gps_points.clone();
    back.reverse();
    four_passes.extend(back);
    engine
        .add_activity(
            "act_lapped".to_string(),
            four_passes,
            base.sport_type.clone(),
        )
        .unwrap();
    let handle = engine.detect_sections_background();
    let (sections, _) = handle.recv().expect("the detect ran");
    engine.apply_sections(sections).unwrap();

    assert!(
        rows(&dir) != before,
        "the extra pass left the row count unchanged, so this proves nothing"
    );
    assert_eq!(
        lapped_exclusions(&engine, &sid).len(),
        1,
        "exactly one rebuilt lap carries the exclusion"
    );
    assert!(
        !excluded(&engine, &sid).contains(&"act_lapped".to_string()),
        "a per-lap exclusion must not widen to the whole activity"
    );
}

/// The two editing paths without exclusion coverage: expand and reference
/// change both rebuild junction rows and must carry the flag. The expand
/// stays within the ground the members run: a line stretched past what a
/// member covers drops that member on the detector's own rule, and a row
/// that no longer exists carries nothing.
#[test]
fn an_exclusion_survives_an_expand() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, member) = engine_with_excludable(&dir);
    engine.exclude_activity_from_section(&sid, &member).unwrap();

    let section = engine.get_section_by_id(&sid).unwrap();
    let anchor = section.representative_activity_id.clone();
    let track = engine.get_gps_track(&anchor).expect("anchor track");
    let config = engine.get_section_config();
    let on_anchor = tracematch::track_portions(&anchor, &track, &section.polyline, &config);
    let (start, end) = on_anchor
        .iter()
        .map(|p| (p.start_index, p.end_index))
        .next()
        .expect("the anchor runs its own line");
    let grow = (end - start) / 10;
    let start = start.saturating_sub(grow);
    let end = (end + grow).min(track.len() as u32 - 1);
    engine
        .expand_section_bounds(&sid, &anchor, start, end)
        .unwrap();

    assert_eq!(
        excluded(&engine, &sid),
        vec![member],
        "expanding bounds must not forget exclusions"
    );
}

#[test]
fn an_exclusion_survives_a_reference_change() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, member) = engine_with_excludable(&dir);

    let section = engine.get_section_by_id(&sid).unwrap();
    let other = section
        .activity_ids
        .iter()
        .find(|a| **a != member)
        .cloned()
        .expect("a second member to take the reference");
    engine.exclude_activity_from_section(&sid, &member).unwrap();

    engine.set_section_reference(&sid, &other).unwrap();

    assert_eq!(
        excluded(&engine, &sid),
        vec![member],
        "changing the reference must not forget exclusions"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn excluding_refreshes_the_performance_panel() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, member) = engine_with_excludable(&dir);

    let before = engine.get_section_performances(&sid);
    assert!(
        before.records.iter().any(|r| r.activity_id == member),
        "member must appear before exclusion (records: {})",
        before.records.len()
    );

    engine.exclude_activity_from_section(&sid, &member).unwrap();

    let after = engine.get_section_performances(&sid);
    assert!(
        !after.records.iter().any(|r| r.activity_id == member),
        "excluded activity still served from the performance cache"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn including_refreshes_the_performance_panel() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, member) = engine_with_excludable(&dir);
    engine.exclude_activity_from_section(&sid, &member).unwrap();

    let before = engine.get_section_performances(&sid);
    assert!(!before.records.iter().any(|r| r.activity_id == member));

    engine.include_activity_in_section(&sid, &member).unwrap();

    let after = engine.get_section_performances(&sid);
    assert!(
        after.records.iter().any(|r| r.activity_id == member),
        "re-included activity still missing from the performance cache"
    );
}

fn indicator_rows(dir: &TempDir, section_id: &str, activity_id: &str) -> i64 {
    rusqlite::Connection::open(dir.path().join("exclusion.db"))
        .and_then(|db| {
            db.query_row(
                "SELECT COUNT(*) FROM activity_indicators WHERE target_id = ? AND activity_id = ?",
                rusqlite::params![section_id, activity_id],
                |r| r.get(0),
            )
        })
        .expect("indicator count")
}

/// Scenario: a badge row for a ride the section no longer counts.
/// Expected behaviour: the exclusion rewrites the section's badges in the same
/// call, so no caller of the engine method leaves them stale.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_engine_exclusion_rewrites_the_sections_badges() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, member) = engine_with_excludable(&dir);
    rusqlite::Connection::open(dir.path().join("exclusion.db"))
        .and_then(|db| {
            db.execute(
                "INSERT INTO activity_indicators
                 (activity_id, indicator_type, target_id, direction, computed_at)
                 VALUES ('ghost_ride', 'section_pr', ?, 'same', 0)",
                rusqlite::params![sid],
            )
        })
        .expect("seed a stale badge");
    assert_eq!(indicator_rows(&dir, &sid, "ghost_ride"), 1);

    engine.exclude_activity_from_section(&sid, &member).unwrap();

    assert_eq!(
        indicator_rows(&dir, &sid, "ghost_ride"),
        0,
        "the exclusion left the section's badges as they were"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn excluding_a_row_the_section_does_not_hold_is_refused() {
    let dir = TempDir::new().unwrap();
    let (mut engine, sid, _member) = engine_with_excludable(&dir);

    assert!(
        engine
            .exclude_activity_from_section(&sid, "no_such_ride")
            .is_err()
    );
    assert!(
        engine
            .include_activity_in_section(&sid, "no_such_ride")
            .is_err()
    );
    assert!(engine.exclude_section_lap(&sid, "no_such_ride", 0).is_err());
    assert!(engine.include_section_lap(&sid, "no_such_ride", 0).is_err());
}
