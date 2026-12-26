use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use serde_json::Value;
use tracematch::{GpsPoint, RouteGroup};

use super::{RouteChange, diff_routes};
use crate::persistence::{PersistentEngine, engine_install};
use crate::test_globals::{init_global_engine, serial_global_state};
use crate::with_persistent_engine;

fn group(id: &str, members: &[&str]) -> RouteGroup {
    RouteGroup {
        group_id: id.to_string(),
        representative_id: members[0].to_string(),
        activity_ids: members.iter().map(|m| m.to_string()).collect(),
        sport_type: String::new(),
        bounds: None,
        custom_name: None,
        best_time: None,
        avg_time: None,
        best_pace: None,
        best_activity_id: None,
    }
}

trait WithReference {
    fn with_reference(self, reference: &str) -> Self;
}

impl WithReference for RouteGroup {
    fn with_reference(mut self, reference: &str) -> Self {
        self.representative_id = reference.to_string();
        self
    }
}

fn ids(list: &[&str]) -> Vec<String> {
    list.iter().map(|id| id.to_string()).collect()
}

/// A change as (route, kind, in, out, routes), the shape the table reads.
type Shaped = (String, &'static str, Vec<String>, Vec<String>, Vec<String>);

fn shape(changes: &[RouteChange]) -> Vec<Shaped> {
    changes
        .iter()
        .map(|c| {
            (
                c.route_id.clone(),
                c.kind,
                c.activities_in.clone(),
                c.activities_out.clone(),
                c.routes.clone(),
            )
        })
        .collect()
}

#[test]
fn diff_routes_names_each_kind_and_nothing_for_an_unchanged_catalogue() {
    type Row = (
        &'static str,
        &'static str,
        Vec<String>,
        Vec<String>,
        Vec<String>,
    );
    let row = |route, kind, i: &[&str], o: &[&str], r: &[&str]| -> Row {
        (route, kind, ids(i), ids(o), ids(r))
    };
    type Case = (&'static str, Vec<RouteGroup>, Vec<RouteGroup>, Vec<Row>);
    let cases: Vec<Case> = vec![
        (
            "unchanged",
            vec![group("r_1", &["a", "b"]), group("r_2", &["c", "d"])],
            vec![
                group("r_2", &["d", "c"]).with_reference("c"),
                group("r_1", &["a", "b"]),
            ],
            vec![],
        ),
        (
            "a group of one is no route",
            vec![group("r_1", &["a"])],
            vec![group("r_1", &["a"]), group("r_2", &["b"])],
            vec![],
        ),
        (
            "formed",
            vec![group("r_1", &["a"])],
            vec![group("r_1", &["a", "b"])],
            vec![row("r_1", "formed", &["a", "b"], &[], &[])],
        ),
        (
            "joined and left",
            vec![group("r_1", &["a", "b", "c"])],
            vec![group("r_1", &["a", "b", "d"])],
            vec![
                row("r_1", "joined", &["d"], &[], &[]),
                row("r_1", "left", &[], &["c"], &[]),
            ],
        ),
        (
            "moved from one route to another",
            vec![group("r_1", &["a", "b", "c"]), group("r_2", &["d", "e"])],
            vec![
                group("r_1", &["a", "b"]),
                group("r_2", &["c", "d", "e"]).with_reference("d"),
            ],
            vec![
                row("r_1", "left", &[], &["c"], &["r_2"]),
                row("r_2", "joined", &["c"], &[], &["r_1"]),
            ],
        ),
        (
            "merged and absorbed",
            vec![group("r_1", &["a", "b"]), group("r_2", &["c", "d"])],
            vec![group("r_1", &["a", "b", "c", "d", "x"])],
            vec![
                row("r_1", "joined", &["x"], &[], &[]),
                row("r_1", "absorbed", &["c", "d"], &[], &["r_2"]),
                row("r_2", "merged", &[], &["c", "d"], &["r_1"]),
            ],
        ),
        (
            "split",
            vec![group("r_1", &["a", "b", "c", "d", "e"])],
            vec![group("r_1", &["a", "b", "c"]), group("r_4", &["d", "e"])],
            vec![
                row("r_1", "split", &[], &["d", "e"], &["r_4"]),
                row("r_4", "formed", &["d", "e"], &[], &["r_1"]),
            ],
        ),
        (
            "dissolved",
            vec![group("r_1", &["a", "b"]), group("r_2", &["c", "d"])],
            vec![group("r_1", &["a", "b"]), group("r_2", &["c"])],
            vec![row("r_2", "dissolved", &[], &["c", "d"], &[])],
        ),
        (
            "scattered is dissolved, not merged",
            vec![
                group("r_1", &["a", "b"]),
                group("r_2", &["c", "d"]),
                group("r_3", &["e", "f", "g", "h"]),
            ],
            vec![
                group("r_1", &["a", "b", "e", "f"]),
                group("r_2", &["c", "d", "g", "h"]),
            ],
            vec![
                row("r_1", "joined", &["e", "f"], &[], &["r_3"]),
                row("r_2", "joined", &["g", "h"], &[], &["r_3"]),
                row(
                    "r_3",
                    "dissolved",
                    &[],
                    &["e", "f", "g", "h"],
                    &["r_1", "r_2"],
                ),
            ],
        ),
    ];
    for (label, prior, next, want) in cases {
        let got = shape(&diff_routes(&prior, &next));
        let want: Vec<_> = want
            .into_iter()
            .map(|(route, kind, i, o, r)| (route.to_string(), kind, i, o, r))
            .collect();
        assert_eq!(got, want, "{label}");
    }

    let mut moved = group("r_1", &["a", "b"]);
    moved.representative_id = "b".to_string();
    let changes = diff_routes(&[group("r_1", &["a", "b"])], &[moved]);
    assert_eq!(changes.len(), 1, "{changes:?}");
    assert_eq!(changes[0].kind, "reference_moved");
    assert_eq!(
        changes[0].reference,
        (Some("a".to_string()), Some("b".to_string()))
    );
}

const WAIT: Duration = Duration::from_secs(20);

/// A line of 8 points running north from `lat`, `east_m` metres east.
fn course(lat: f64, east_m: f64) -> Vec<GpsPoint> {
    let lng = 7.3 + east_m / (111_194.9 * lat.to_radians().cos());
    (0..8)
        .map(|i| GpsPoint::new(lat + f64::from(i) * 0.001, lng))
        .collect()
}

fn store(engine: &mut PersistentEngine, id: &str, track: Vec<GpsPoint>) {
    engine
        .add_activity(id.to_string(), track, "Ride".to_string())
        .expect("add_activity");
}

/// Let the scheduled regroup run until nothing is owed.
fn regroup() {
    let install = with_persistent_engine(|_| engine_install()).expect("engine");
    let scheduled = with_persistent_engine(|engine| engine.schedule_regroup()).expect("engine");
    if let Some(scheduled) = scheduled {
        scheduled.start();
    }
    assert!(
        crate::persistence::regroup::settle_regroup(install, WAIT),
        "the regroup settled"
    );
}

/// Every history row: route, kind, details, quiet.
fn rows(engine: &PersistentEngine) -> Vec<(String, String, Value, bool)> {
    engine
        .db
        .prepare("SELECT route_id, kind, details, quiet FROM route_history ORDER BY id")
        .unwrap()
        .query_map([], |row| {
            let details: String = row.get(2)?;
            Ok((
                row.get(0)?,
                row.get(1)?,
                serde_json::from_str(&details).unwrap(),
                row.get(3)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// What the rows say each standing route holds now: its members, reference
/// and typed name.
type Replayed = BTreeMap<String, (BTreeSet<String>, Option<String>, Option<String>)>;

fn replay(rows: &[(String, String, Value, bool)]) -> Replayed {
    let mut routes: Replayed = BTreeMap::new();
    let list = |details: &Value, key: &str| -> Vec<String> {
        details[key]
            .as_array()
            .map(|ids| {
                ids.iter()
                    .map(|id| id.as_str().unwrap().to_string())
                    .collect()
            })
            .unwrap_or_default()
    };
    for (route, kind, details, _) in rows {
        let entry = routes.entry(route.clone()).or_default();
        if kind == "formed" || kind == "baseline" {
            entry.0.clear();
        }
        entry.0.extend(list(details, "activities_in"));
        for gone in list(details, "activities_out") {
            entry.0.remove(&gone);
        }
        if let Some(reference) = details["reference"]["after"].as_str() {
            entry.1 = Some(reference.to_string());
        }
        if details["name"].is_object() {
            entry.2 = details["name"]["after"].as_str().map(str::to_string);
        }
        if kind == "merged" || kind == "dissolved" {
            routes.remove(route);
        }
    }
    routes
}

fn live(engine: &mut PersistentEngine) -> Replayed {
    let names = engine.get_all_route_names();
    let typed: BTreeMap<String, String> = engine
        .db
        .prepare("SELECT route_id, custom_name FROM route_names")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let _ = names;
    engine
        .get_groups()
        .iter()
        .filter(|g| g.activity_ids.len() >= 2)
        .map(|g| {
            (
                g.group_id.clone(),
                (
                    g.activity_ids.iter().cloned().collect(),
                    Some(g.representative_id.clone()),
                    typed.get(&g.group_id).cloned(),
                ),
            )
        })
        .collect()
}

fn holder(engine: &mut PersistentEngine, member: &str) -> String {
    engine
        .get_groups()
        .iter()
        .find(|g| g.activity_ids.iter().any(|id| id == member))
        .map(|g| g.group_id.clone())
        .expect("a route holds the activity")
}

fn kinds_of(rows: &[(String, String, Value, bool)], route: &str) -> Vec<String> {
    rows.iter()
        .filter(|(r, ..)| r == route)
        .map(|(_, kind, ..)| kind.clone())
        .collect()
}

/// Scenario: 40 activities reach the library and the scheduled regroup forms
/// four routes. The athlete names one, an activity that runs between two
/// routes links them into one, its removal splits them again, and the
/// unchosen reference of a third route is removed, so the reference moves.
/// Expected behaviour: each change leaves its rows, a move of the reference
/// told only when the line moved 30 m, and replaying the rows gives every standing route's
/// members, reference and name as the library shows them. A clear of the
/// routes and the regroup after it write no row, the routes being the same.
#[test]
fn replaying_the_route_history_gives_the_live_routes() {
    let _serial = serial_global_state();
    let _dir = init_global_engine("route_history.db");
    with_persistent_engine(|engine| {
        for i in 0..10 {
            store(engine, &format!("a{i:02}"), course(46.20, 0.0));
            store(engine, &format!("b{i:02}"), course(46.20, 90.0));
        }
        store(engine, "c00", course(46.30, 0.0));
        for i in 1..10 {
            store(engine, &format!("c{i:02}"), course(46.30, 30.0));
        }
        for i in 0..9 {
            store(engine, &format!("e{i:02}"), course(46.40, 0.0));
        }
    })
    .expect("engine");
    regroup();

    let (river, lakeside, hill) = with_persistent_engine(|engine| {
        let river = holder(engine, "a00");
        engine.set_route_name(&river, Some("River loop")).unwrap();
        (river, holder(engine, "b00"), holder(engine, "c05"))
    })
    .expect("engine");
    assert_ne!(river, lakeside);

    with_persistent_engine(|engine| store(engine, "link", course(46.20, 45.0))).expect("engine");
    regroup();
    let merged = with_persistent_engine(|engine| holder(engine, "b00") == holder(engine, "a00"))
        .expect("engine");

    with_persistent_engine(|engine| engine.remove_activity("link").unwrap()).expect("engine");
    regroup();

    let reference = with_persistent_engine(|engine| {
        engine
            .get_groups()
            .iter()
            .find(|g| g.group_id == hill)
            .map(|g| g.representative_id.clone())
            .unwrap()
    })
    .expect("engine");
    with_persistent_engine(|engine| engine.remove_activity(&reference).unwrap()).expect("engine");
    regroup();

    let told = with_persistent_engine(|engine| {
        let rows = rows(engine);
        assert!(merged, "the link joined the two routes: {rows:#?}");
        let hill_kinds = kinds_of(&rows, &hill);
        assert_eq!(
            hill_kinds,
            ["formed", "left", "reference_moved"],
            "{rows:#?}"
        );
        let moved = rows
            .iter()
            .find(|(r, kind, ..)| *r == hill && kind == "reference_moved")
            .unwrap();
        let aside = |id: &str| id == "c00";
        let after = moved.2["reference"]["after"].as_str().unwrap();
        assert_eq!(
            !moved.3,
            aside(&reference) != aside(after),
            "a reference is told only when it moved 30 m aside: {moved:?}"
        );
        let linked = rows
            .iter()
            .find(|(r, kind, details, _)| {
                *r == river && kind == "reference_moved" && details["reference"]["after"] == "link"
            })
            .expect("the link took the reference");
        assert!(!linked.3, "a reference 45 m aside is told: {linked:?}");
        let kinds: BTreeSet<&str> = rows.iter().map(|(_, kind, ..)| kind.as_str()).collect();
        for kind in [
            "formed",
            "absorbed",
            "merged",
            "split",
            "left",
            "reference_moved",
        ] {
            assert!(kinds.contains(kind), "a {kind} row: {rows:#?}");
        }
        assert_eq!(replay(&rows), live(engine), "{rows:#?}");
        let unnamed: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM route_history h WHERE h.actor IS NOT 'athlete' AND NOT EXISTS
                     (SELECT 1 FROM job_run_log r WHERE r.run_key = h.run_key)",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            unnamed, 0,
            "every row but the athlete's names the regroup run that wrote it"
        );
        engine.clear_routes_and_sections().unwrap();
        rows.len()
    })
    .expect("engine");
    regroup();

    with_persistent_engine(|engine| {
        let again = rows(engine);
        assert_eq!(
            again.len(),
            told,
            "a clear writes nothing for the same routes: {again:#?}"
        );
        assert_eq!(replay(&again), live(engine), "{again:#?}");
    })
    .expect("engine");
}

fn moved_reference(from: &str, to: &str) -> RouteChange {
    RouteChange {
        route_id: "r_1".to_string(),
        kind: "reference_moved",
        activities_in: Vec::new(),
        activities_out: Vec::new(),
        routes: Vec::new(),
        count: (4, 4),
        reference: (Some(from.to_string()), Some(to.to_string())),
    }
}

/// Scenario: a route forms on one line, and its reference then moves twice,
/// 6 m aside and then 12 m further, 18 m from the first, and then to a line
/// 30 m from the first.
/// Expected behaviour: the small moves are quiet, and the move 30 m from the
/// last told reference is told, though it is 12 m from the one it replaced.
#[test]
fn a_new_reference_is_told_when_it_runs_far_from_the_last_told_one() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    for (id, east) in [("x", 0.0), ("y", 6.0), ("z", 18.0), ("w", 30.0)] {
        store(&mut engine, id, course(46.2, east));
    }
    let formed = RouteChange {
        kind: "formed",
        activities_in: ids(&["w", "x", "y", "z"]),
        count: (0, 4),
        reference: (None, Some("x".to_string())),
        ..moved_reference("x", "x")
    };
    let names = std::collections::HashMap::new();
    let actor = crate::persistence::sections::changes::Actor::Detector;
    for change in [
        formed,
        moved_reference("x", "y"),
        moved_reference("y", "z"),
        moved_reference("z", "w"),
    ] {
        super::write_changes_on(&engine.db, &[change], &names, actor).unwrap();
    }
    let quiet: Vec<(String, bool)> = rows(&engine)
        .into_iter()
        .map(|(_, kind, _, quiet)| (kind, quiet))
        .collect();
    let want = [
        ("formed", false),
        ("reference_moved", true),
        ("reference_moved", true),
        ("reference_moved", false),
    ];
    let want: Vec<(String, bool)> = want.iter().map(|(k, q)| (k.to_string(), *q)).collect();
    assert_eq!(quiet, want);
}

fn joined(members: &[&str], count: (usize, usize)) -> RouteChange {
    RouteChange {
        kind: "joined",
        activities_in: ids(members),
        count,
        reference: (Some("a".to_string()), Some("a".to_string())),
        ..moved_reference("a", "a")
    }
}

/// Scenario: two passes of one run each bring an activity into a route, and
/// a write outside any run brings a third.
/// Expected behaviour: the run's passes leave one row holding both
/// activities, its count running from before the first to after the second,
/// and the write outside the run leaves a row of its own.
#[test]
fn a_later_pass_of_one_run_extends_the_row_the_first_wrote() {
    let engine = PersistentEngine::in_memory().unwrap();
    let names = std::collections::HashMap::new();
    let actor = crate::persistence::sections::changes::Actor::Detector;
    let run = crate::persistence::job_runs::RunKey::mint();
    crate::persistence::job_runs::hold_run_key(&engine.db, &run).unwrap();
    for change in [joined(&["c"], (2, 3)), joined(&["d"], (3, 4))] {
        super::write_changes_on(&engine.db, &[change], &names, actor).unwrap();
    }
    crate::persistence::job_runs::release_run_key(&engine.db).unwrap();
    super::write_changes_on(&engine.db, &[joined(&["e"], (4, 5))], &names, actor).unwrap();

    let held: Vec<(Value, Option<String>)> = engine
        .db
        .prepare("SELECT details, run_key FROM route_history ORDER BY id")
        .unwrap()
        .query_map([], |row| {
            let details: String = row.get(0)?;
            Ok((serde_json::from_str(&details).unwrap(), row.get(1)?))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(held.len(), 2, "{held:?}");
    assert_eq!(held[0].0["activities_in"], serde_json::json!(["c", "d"]));
    assert_eq!(
        held[0].0["count"],
        serde_json::json!({"before": 2, "after": 4})
    );
    assert_eq!(held[0].1.as_deref(), Some(run.as_str()));
    assert_eq!(held[1].0["activities_in"], serde_json::json!(["e"]));
    assert_eq!(held[1].1, None);
}
