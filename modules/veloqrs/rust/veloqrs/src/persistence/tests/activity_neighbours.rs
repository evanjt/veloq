use super::{PersistentEngine, pooled};

const DAY: i64 = 86_400;
const NOW: i64 = 1_900_000_000;

fn engine_holding(rows: &[(&str, i64)]) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let rows: Vec<(String, i64, String)> = rows
        .iter()
        .map(|(key, date)| {
            (
                key.to_string(),
                *date,
                format!(r#"{{"id":"{key}","type":"Ride","name":"Ride {key}"}}"#),
            )
        })
        .collect();
    engine
        .upsert_activity_bodies_with_metrics(&rows)
        .expect("bodies");
    engine
}

fn neighbours(engine: &PersistentEngine, key: &str) -> (Option<String>, Option<String>) {
    let got = pooled::activity_neighbours(&engine.db, key).expect("neighbours");
    (got.newer, got.older)
}

fn some(key: &str) -> Option<String> {
    Some(key.to_string())
}

/// Scenario: an activity page steps to the activity before and after it in
/// the feed, which lists newest first and breaks a tie on the key, largest
/// first.
///
/// Expected behaviour: the newer neighbour is the row above in the feed, the
/// older one the row below, the newest has no newer and the oldest no older,
/// and two activities on one date follow the feed's tie order.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn neighbours_follow_the_feed_order() {
    let engine = engine_holding(&[
        ("i10", NOW),
        ("i20", NOW - DAY),
        ("i30", NOW - 2 * DAY),
        ("i31", NOW - 2 * DAY),
        ("i40", NOW - 3 * DAY),
    ]);

    assert_eq!(neighbours(&engine, "i10"), (None, some("i20")));
    assert_eq!(neighbours(&engine, "i20"), (some("i10"), some("i31")));
    assert_eq!(neighbours(&engine, "i31"), (some("i20"), some("i30")));
    assert_eq!(neighbours(&engine, "i30"), (some("i31"), some("i40")));
    assert_eq!(neighbours(&engine, "i40"), (some("i30"), None));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn neighbours_agree_with_the_feed_page_row_for_row() {
    let engine = engine_holding(&[
        ("i1", NOW - 5 * DAY),
        ("i2", NOW - 5 * DAY),
        ("i3", NOW - DAY),
        ("i4", NOW),
        ("i5", NOW - 9 * DAY),
    ]);
    let page = engine
        .feed_cards(&crate::FfiActivityBodiesQuery {
            filters: Default::default(),
            oldest_ts: None,
            newest_ts: None,
            needle: String::new(),
            sport_families: Vec::new(),
            offset: 0,
            limit: None,
            min_distance: None,
            max_distance: None,
            min_moving_time: None,
            max_moving_time: None,
            sort: None,
        })
        .expect("page");
    let order: Vec<String> = page.cards.into_iter().map(|card| card.id).collect();
    assert_eq!(order.len(), 5);

    for (at, key) in order.iter().enumerate() {
        let newer = at.checked_sub(1).map(|up| order[up].clone());
        let older = order.get(at + 1).cloned();
        assert_eq!(neighbours(&engine, key), (newer, older), "{key}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_lone_or_unknown_activity_has_no_neighbours() {
    let engine = engine_holding(&[("i1", NOW)]);

    assert_eq!(neighbours(&engine, "i1"), (None, None));
    assert_eq!(neighbours(&engine, "missing"), (None, None));
    assert_eq!(
        neighbours(&PersistentEngine::in_memory().expect("engine"), "i1"),
        (None, None)
    );
}
