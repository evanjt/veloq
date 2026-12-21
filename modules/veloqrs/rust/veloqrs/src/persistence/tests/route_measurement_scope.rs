//! Which routes a regroup measures again. A route whose members, representative
//! and member tracks are what its stored percentages were measured over keeps
//! those percentages, and only the rest load tracks and run the comparison.

use super::*;

/// Scenario: a background regroup snapshots the moves at one epoch, and a
/// track is replaced again while it runs.
///
/// Expected behaviour: its commit settles only the moves its snapshot saw, and a
/// regroup that committed nothing settles none.
#[test]
fn a_committed_regroup_settles_only_the_moves_its_snapshot_saw() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine.moved_tracks = HashMap::from([("seen".to_string(), 3), ("later".to_string(), 5)]);

    engine.adopt_run_groups(true, 4);
    assert_eq!(
        engine.moved_tracks.len(),
        2,
        "an uncommitted regroup settles nothing"
    );

    engine.adopt_run_groups(false, 4);
    assert_eq!(
        engine.moved_tracks.keys().collect::<Vec<_>>(),
        ["later"],
        "a move made after the snapshot is still owed"
    );
}
