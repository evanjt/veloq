//! Scenario: a ride arrives from one source while the library holds rows from
//! others.
//!
//! Expected behaviour: a reference already held decides first, then a
//! reference the arrival names for another source, then the ride's identity,
//! where a row holding another id of an exclusive kind is another ride; two
//! candidates place the ride nowhere and are returned.

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::ride_sources;
use tempfile::TempDir;

const START: i64 = 1_773_478_800;

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    (dir, engine)
}

fn store_row(engine: &PersistentEngine, key: &str) {
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            params![key, START, r#"{"type":"Ride"}"#],
        )
        .unwrap();
}

fn hold(engine: &PersistentEngine, key: &str, kind: SourceKind, account: &str, upstream: &str) {
    ride_sources::record(&engine.db, key, kind, account, upstream, 1).unwrap();
}

fn identity() -> RideIdentity {
    RideIdentity {
        device_serial: None,
        created_unix: None,
        start_local: START,
        start_utc: None,
        sport: "Ride".to_string(),
        elapsed_secs: None,
        multisport: false,
        distance_m: None,
        zone_inferred: false,
    }
}

fn arrival_i11<'a>(
    declared: &'a [(SourceKind, String)],
    identity: Option<&'a RideIdentity>,
) -> Arrival<'a> {
    Arrival {
        kind: SourceKind::Intervals,
        upstream_ref: "i11",
        declared,
        identity,
    }
}

fn row_held_by_garmin_and_i10(engine: &PersistentEngine) {
    store_row(engine, "row");
    hold(engine, "row", SourceKind::Garmin, "", "9");
    hold(engine, "row", SourceKind::Intervals, "a1", "i10");
}

#[test]
fn a_departed_intervals_reference_does_not_make_the_row_another_ride_when_declared() {
    let (_dir, engine) = engine();
    row_held_by_garmin_and_i10(&engine);
    ride_sources::depart(&engine.db, SourceKind::Intervals, "a1", "i10", 5).unwrap();
    let declared = [(SourceKind::Garmin, "9".to_string())];
    let placed = place(&engine.db, &arrival_i11(&declared, None)).unwrap();
    assert_eq!(placed, Placed::Declared("row".into()));
}

#[test]
fn a_departed_intervals_reference_does_not_make_the_row_another_ride_by_identity() {
    let (_dir, engine) = engine();
    row_held_by_garmin_and_i10(&engine);
    ride_sources::depart(&engine.db, SourceKind::Intervals, "a1", "i10", 5).unwrap();
    let id = identity();
    let placed = place(&engine.db, &arrival_i11(&[], Some(&id))).unwrap();
    assert_eq!(placed, Placed::Same("row".into()));
}

#[test]
fn a_reference_under_a_replaced_account_does_not_make_the_row_another_ride() {
    let (_dir, engine) = engine();
    store_row(&engine, "row");
    hold(&engine, "row", SourceKind::Intervals, "a1", "i10");
    engine
        .db
        .execute(
            "INSERT OR REPLACE INTO library_sources (kind, account_ref, enabled, added_at)
             VALUES ('intervals', 'a2', 1, 1)",
            [],
        )
        .unwrap();
    let id = identity();
    let placed = place(&engine.db, &arrival_i11(&[], Some(&id))).unwrap();
    assert_eq!(placed, Placed::Same("row".into()));
}

#[test]
fn a_live_intervals_reference_still_makes_the_row_another_ride() {
    let (_dir, engine) = engine();
    row_held_by_garmin_and_i10(&engine);
    let declared = [(SourceKind::Garmin, "9".to_string())];
    let placed = place(&engine.db, &arrival_i11(&declared, None)).unwrap();
    assert_eq!(placed, Placed::New { rivals: Vec::new() });
    let id = identity();
    let placed = place(&engine.db, &arrival_i11(&[], Some(&id))).unwrap();
    assert_eq!(placed, Placed::New { rivals: Vec::new() });
}

mod every_source_in_every_order {
    //! Scenario: one ride reaches the library from sets of two and three
    //! sources, each through the entry point production uses for it.
    //!
    //! Expected behaviour: whichever order they arrive in, one row holds the
    //! ride, every source that brought it is a live holder of that row, and
    //! a ride ten minutes later stays apart.

    use super::*;
    use crate::fit::synthetic::{Activity, outdoor_ride};
    use crate::net::garmin::ingest::{
        Ingested, ingest_into, link_to_row, place_file, prepare_file, settle,
    };
    use crate::net::garmin::wire::ListedActivity;
    use crate::persistence::health_session::{HealthSample, HealthSession, store_session};
    use crate::persistence::origin::file_source_key;
    use crate::persistence::recordings::FfiRecordingEntry;
    use crate::persistence::ride_sources::holders_of;
    use serde_json::json;

    const GARMIN_ID: i64 = 24_686_966_034;
    const UTC_START: i64 = 1_773_471_600;
    const HEALTH: SourceKind = SourceKind::HealthConnect;

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum Source {
        Phone,
        Garmin,
        Served,
        Stub,
        File,
        Health,
    }

    impl Source {
        fn kind(self) -> SourceKind {
            match self {
                Self::Phone => SourceKind::Phone,
                Self::Garmin => SourceKind::Garmin,
                Self::Served | Self::Stub => SourceKind::Intervals,
                Self::File => SourceKind::Files,
                Self::Health => HEALTH,
            }
        }
    }

    const FAMILIES: [&[Source]; 5] = [
        &[Source::Phone],
        &[Source::Garmin],
        &[Source::Served, Source::Stub],
        &[Source::File],
        &[Source::Health],
    ];

    fn engine() -> (TempDir, PersistentEngine) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        (dir, engine)
    }

    fn listed(id: i64) -> ListedActivity {
        serde_json::from_value(json!({
            "activityId": id,
            "activityName": "Lake loop",
            "startTimeLocal": "2026-03-14 09:00:00",
            "startTimeGMT": "2026-03-14 07:00:00",
            "activityType": {"typeKey": "cycling"},
            "duration": 28.0,
            "elapsedDuration": 30.0,
            "distance": 174.0
        }))
        .unwrap()
    }

    /// How one ride looks from each side: the Garmin original and every
    /// copy of it a file, a phone or a health store holds, against what
    /// intervals.icu serves of it.
    #[derive(Clone, Copy, Debug)]
    struct Shape {
        name: &'static str,
        /// The sport the device's file names, in intervals.icu's words.
        file_sport: &'static str,
        /// The sport intervals.icu serves.
        served_sport: &'static str,
        /// The exercise type a health store names.
        health_kind: &'static str,
        /// Seconds the served elapsed time is later than the file's.
        elapsed_delta: i64,
        /// Seconds the served moving time is later than the file's.
        moving_delta: i64,
        tracked: bool,
        /// Whether the served copy names the Garmin id.
        names_garmin: bool,
        /// What the served copy's `source` says.
        service: &'static str,
    }

    const PLAIN: Shape = Shape {
        name: "plain ride",
        file_sport: "Ride",
        served_sport: "Ride",
        health_kind: "BIKING",
        elapsed_delta: 0,
        moving_delta: 0,
        tracked: true,
        names_garmin: true,
        service: "GARMIN_CONNECT",
    };

    const SHAPES: [Shape; 8] = [
        PLAIN,
        Shape {
            name: "served one second longer",
            elapsed_delta: 1,
            ..PLAIN
        },
        Shape {
            name: "served one second shorter",
            elapsed_delta: -1,
            ..PLAIN
        },
        Shape {
            name: "strength with no track and a far longer moving time",
            file_sport: "WeightTraining",
            served_sport: "WeightTraining",
            health_kind: "STRENGTH_TRAINING",
            moving_delta: 1_100,
            tracked: false,
            ..PLAIN
        },
        Shape {
            name: "hike with a longer moving time",
            file_sport: "Hike",
            served_sport: "Hike",
            health_kind: "HIKING",
            moving_delta: 450,
            ..PLAIN
        },
        Shape {
            name: "other served as a walk",
            file_sport: "Other",
            served_sport: "Walk",
            health_kind: "OTHER",
            ..PLAIN
        },
        Shape {
            name: "other served as a workout",
            file_sport: "Other",
            served_sport: "Workout",
            health_kind: "OTHER",
            tracked: false,
            ..PLAIN
        },
        Shape {
            name: "virtual ride from a second service naming no Garmin id",
            file_sport: "VirtualRide",
            served_sport: "VirtualRide",
            health_kind: "BIKING",
            elapsed_delta: -14,
            names_garmin: false,
            service: "OAUTH_CLIENT",
            ..PLAIN
        },
    ];

    fn device_ride(shape: &Shape, serial: u32) -> Activity {
        let mut ride = outdoor_ride();
        let (sport, sub_sport) = crate::sport::to_fit(shape.file_sport);
        ride.sport = sport;
        ride.sub_sport = sub_sport;
        if !shape.tracked {
            for sample in &mut ride.samples {
                sample.position = None;
                sample.altitude = None;
            }
            ride.totals.ascent = None;
        }
        ride.device = Some((1, 3_990));
        ride.serial = Some(serial);
        ride.time_created = Some(UTC_START - 5_000 + i64::from(serial));
        ride
    }

    /// What the activities request returns for a served activity, with the
    /// fields it asks for: the wall clock and the UTC instant of the start.
    fn served_body(shape: &Shape, id: &str, start: i64) -> String {
        let mut body = json!({
            "id": id,
            "start_date_local": wall(start + 7_200),
            "start_date": format!("{}Z", wall(start)),
            "type": shape.served_sport,
            "name": "Morning ride",
            "moving_time": 28 + shape.moving_delta,
            "elapsed_time": 30 + shape.elapsed_delta,
            "distance": 174.0,
            "icu_training_load": 61.0,
            "source": shape.service,
        });
        if shape.names_garmin {
            body["external_id"] = json!(GARMIN_ID.to_string());
        }
        body.to_string()
    }

    fn stub_body(shape: &Shape, id: &str, start: i64) -> String {
        json!({
            "id": id,
            "start_date_local": wall(start + 7_200),
            "start_date": format!("{}Z", wall(start)),
            "type": shape.served_sport,
            "source": shape.service,
            "external_id": GARMIN_ID.to_string(),
            "_note": "not available via the API"
        })
        .to_string()
    }

    fn wall(unix: i64) -> String {
        chrono::DateTime::from_timestamp(unix, 0)
            .unwrap()
            .format("%Y-%m-%dT%H:%M:%S")
            .to_string()
    }

    fn pull_page(engine: &mut PersistentEngine, id: &str, raw: String) {
        let record: crate::net::intervals::wire::ActivityRecord =
            serde_json::from_str(&raw).unwrap();
        let date =
            crate::net::sync::start_date_to_timestamp(record.start_date_local.as_deref()).unwrap();
        let metrics = vec![crate::net::intervals::metrics_from_body(&raw, date, id).unwrap()];
        engine
            .store_synced_activity_bodies(
                "athlete",
                &[(id.to_string(), date, raw)],
                &[id.to_string()],
                metrics,
            )
            .expect("page stores");
    }

    fn health_session(shape: &Shape, record_id: &str, start_unix: i64) -> HealthSession {
        HealthSession {
            record_id: record_id.into(),
            kind: shape.health_kind.into(),
            start_unix,
            end_unix: Some(start_unix + 30),
            utc_offset_secs: Some(7_200),
            samples: (0..30)
                .map(|i| HealthSample {
                    unix: start_unix + i,
                    lat: shape.tracked.then_some(46.5 + i as f64 * 0.0001),
                    lon: shape.tracked.then_some(7.25 + i as f64 * 0.00005),
                    altitude: shape.tracked.then_some(500.0 + i as f64 * 0.5),
                    heart_rate: Some(120.0 + i as f64),
                    power: Some(200.0),
                    speed: Some(6.0),
                    cadence: Some(80.0),
                    distance: Some(i as f64 * 6.0),
                })
                .collect(),
            ..HealthSession::default()
        }
    }

    fn phone_entry(recording: &str, key: &str, start_unix: i64) -> FfiRecordingEntry {
        FfiRecordingEntry {
            id: recording.to_string(),
            kind: "fit".to_string(),
            fit_path: String::new(),
            streams_path: None,
            activity_type: "Ride".to_string(),
            name: "Ride".to_string(),
            start_time: (start_unix * 1000) as f64,
            duration_seconds: 30.0,
            distance_meters: 174.0,
            elevation_gain: None,
            avg_heartrate: None,
            paired_event_id: None,
            created_at: (start_unix * 1000) as f64,
            upload_status: "pending".to_string(),
            retry_count: 0,
            last_attempt_at: None,
            last_error: None,
            engine_activity_id: Some(key.to_string()),
            athlete_id: Some("athlete".to_string()),
            notes: None,
            rpe: None,
            name_typed: None,
            uploads: Vec::new(),
        }
    }

    /// The ride arrives from `source`, through the entry point production
    /// uses for it, at `start_unix` (UTC) on a zone two hours ahead.
    fn arrive(engine: &mut PersistentEngine, source: Source, shape: &Shape, start_unix: i64) {
        let offset = start_unix - UTC_START;
        let at_local = wall(start_unix + 7_200);
        let shifted = |mut ride: Activity| {
            ride.start_unix = start_unix;
            ride.time_created = ride.time_created.map(|made| made + start_unix - UTC_START);
            ride
        };
        match source {
            Source::Phone => {
                let recording = format!("r{offset}");
                let key = crate::persistence::recordings::provisional_activity_id(&recording);
                let fit = shifted(device_ride(shape, 7)).to_fit();
                let prepared = prepare_file(&key, &fit);
                let joined = crate::objects::activities::join_on_engine(
                    engine,
                    &key,
                    &recording,
                    &fit,
                    &prepared,
                    &Default::default(),
                )
                .unwrap();
                if joined.is_none() {
                    let prepared = prepared.expect("the recording decodes");
                    engine
                        .try_save_provisional_activity(&key, &prepared.coords, &prepared.body)
                        .unwrap();
                    engine
                        .insert_recording(&phone_entry(&recording, &key, start_unix))
                        .unwrap();
                }
            }
            Source::Garmin => {
                let id = GARMIN_ID + offset;
                let mut entry = listed(id);
                entry.start_time_local = Some(at_local.replace('T', " "));
                let fit = shifted(device_ride(shape, 5)).to_fit();
                ingest_into(engine, &entry, &fit).expect("garmin original");
            }
            Source::Served => {
                let id = format!("i{}", 500 + offset);
                pull_page(engine, &id, served_body(shape, &id, start_unix));
            }
            Source::Stub => {
                let id = format!("i{}", 500 + offset);
                pull_page(engine, &id, stub_body(shape, &id, start_unix));
            }
            Source::File => {
                let fit = shifted(device_ride(shape, 9)).to_fit();
                let key = file_source_key(&fit);
                let prepared = prepare_file(&key, &fit);
                let digest = crate::persistence::ride_sources::file_ref(&fit);
                let file = SourceKind::Files;
                if let Placed::Held(row) | Placed::Same(row) =
                    place_file(engine, &prepared, file, &digest, &[])
                {
                    link_to_row(engine, &row, file, &fit, &prepared, (file, digest.as_str()))
                        .unwrap();
                } else {
                    let kept = crate::net::garmin::ingest::Kept::Table { source: file };
                    let stored = settle(engine, &key, kept, &fit, prepared).unwrap();
                    assert!(matches!(stored, Ingested::Stored { .. }));
                }
            }
            Source::Health => {
                let record = format!("hc-{offset}");
                store_session(engine, HEALTH, &health_session(shape, &record, start_unix)).unwrap();
            }
        }
    }

    fn rows(engine: &PersistentEngine) -> Vec<String> {
        let mut statement = engine
            .db
            .prepare(
                "SELECT activity_id FROM activity_bodies
                 UNION SELECT id FROM activities ORDER BY 1",
            )
            .unwrap();
        statement
            .query_map([], |row| row.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    }

    /// Every ordered choice of two and of three sources, one family each.
    fn orders() -> Vec<Vec<Source>> {
        fn extend(
            chosen: &mut Vec<Source>,
            used: &mut [bool; 5],
            left: usize,
            into: &mut Vec<Vec<Source>>,
        ) {
            if left == 0 {
                into.push(chosen.clone());
                return;
            }
            for (family, members) in FAMILIES.iter().enumerate() {
                if used[family] {
                    continue;
                }
                used[family] = true;
                for source in *members {
                    chosen.push(*source);
                    extend(chosen, used, left - 1, into);
                    chosen.pop();
                }
                used[family] = false;
            }
        }
        let mut all = Vec::new();
        for size in [2, 3] {
            extend(&mut Vec::new(), &mut [false; 5], size, &mut all);
        }
        all
    }

    fn library(order: &[Source], shape: &Shape) -> (TempDir, PersistentEngine) {
        let (dir, mut engine) = engine();
        for source in order {
            arrive(&mut engine, *source, shape, UTC_START);
        }
        (dir, engine)
    }

    /// What is wrong with a library that should hold one ride from `order`.
    fn faults_of_one_ride(engine: &PersistentEngine, order: &[Source]) -> Vec<String> {
        let rows = rows(engine);
        if rows.len() != 1 {
            return vec![format!("{} rows: {rows:?}", rows.len())];
        }
        let row = &rows[0];
        let held = holders_of(&engine.db, row).unwrap();
        let mut faults: Vec<String> = order
            .iter()
            .filter(|source| {
                !held
                    .iter()
                    .any(|h| h.kind == source.kind() && h.gone_at.is_none())
            })
            .map(|source| format!("{source:?} is no live holder: {held:?}"))
            .collect();
        let counted: i64 = engine
            .db
            .query_row("SELECT COUNT(*) FROM activity_metrics", [], |r| r.get(0))
            .unwrap();
        if counted != 1 {
            faults.push(format!("{counted} metric rows"));
        }
        let library_keys: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM ride_sources WHERE kind = 'intervals'
                 AND (upstream_ref LIKE 'local-recording-%' OR upstream_ref LIKE 'src-%')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        if library_keys != 0 {
            faults.push(format!("{library_keys} library keys held as intervals ids"));
        }
        let offered = crate::persistence::garmin_link::originals_to_offer(&engine.db).unwrap();
        let held_by_intervals = order
            .iter()
            .any(|source| matches!(source, Source::Served | Source::Stub));
        if held_by_intervals && !offered.is_empty() {
            faults.push(format!(
                "offered again though intervals.icu holds it: {offered:?}"
            ));
        }
        if offered.len() > 1 {
            faults.push(format!("offered more than once: {offered:?}"));
        }
        if held_by_intervals {
            // An upload the library still owes is refused when it begins, since
            // intervals.icu already holds the ride.
            use crate::persistence::ride_uploads::{self, UploadKey, UploadTransition};
            for upload in ride_uploads::of_ride(&engine.db, row).unwrap() {
                if upload.upstream_ref.is_some() || upload.state == "localOnly" {
                    continue;
                }
                let key = UploadKey::new(&upload.activity_id, &upload.target, &upload.account_ref);
                let began =
                    ride_uploads::apply(&engine.db, &key, &UploadTransition::Begin, 1).unwrap();
                if began.applied {
                    faults.push(format!(
                        "the upload begins for a ride intervals.icu holds: {upload:?}"
                    ));
                }
            }
        }
        faults
    }

    fn assert_no_faults(faults: Vec<String>) {
        assert!(faults.is_empty(), "{}", faults.join("\n"));
    }

    #[test]
    fn one_ride_from_two_or_three_sources_is_one_row_in_every_order() {
        let mut faults = Vec::new();
        for order in orders() {
            let (_dir, engine) = library(&order, &PLAIN);
            faults.extend(
                faults_of_one_ride(&engine, &order)
                    .into_iter()
                    .map(|fault| format!("{order:?}: {fault}")),
            );
        }
        assert_no_faults(faults);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_ten_minutes_later_stays_apart_from_every_set_of_sources() {
        let mut faults = Vec::new();
        for order in orders() {
            let (_dir, mut engine) = library(&order, &PLAIN);
            arrive(&mut engine, order[0], &PLAIN, UTC_START + 600);
            let held = rows(&engine).len();
            if held != 2 {
                faults.push(format!(
                    "{order:?} then {:?} ten minutes on: {held} rows",
                    order[0]
                ));
            }
        }
        assert_no_faults(faults);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_measured_shapes_of_a_garmin_ride_and_its_served_copy_are_one_row_in_either_order() {
        let mut faults = Vec::new();
        for shape in SHAPES {
            let served: &[Source] = if shape.names_garmin {
                &[Source::Served, Source::Stub]
            } else {
                &[Source::Served]
            };
            for copy in served {
                for order in [vec![Source::Garmin, *copy], vec![*copy, Source::Garmin]] {
                    let (_dir, engine) = library(&order, &shape);
                    faults.extend(
                        faults_of_one_ride(&engine, &order)
                            .into_iter()
                            .map(|fault| format!("{} {order:?}: {fault}", shape.name)),
                    );
                }
                for order in [
                    [Source::Phone, *copy, Source::Garmin],
                    [Source::Phone, Source::Garmin, *copy],
                    [*copy, Source::Phone, Source::Garmin],
                    [*copy, Source::Garmin, Source::Phone],
                    [Source::Garmin, Source::Phone, *copy],
                    [Source::Garmin, *copy, Source::Phone],
                ] {
                    let (_dir, engine) = library(&order, &shape);
                    faults.extend(
                        faults_of_one_ride(&engine, &order)
                            .into_iter()
                            .map(|fault| format!("{} {order:?}: {fault}", shape.name)),
                    );
                }
            }
        }
        assert_no_faults(faults);
    }

    /// Expected behaviour: a device's file gives the ride its track and
    /// series in whatever order the sources arrive, a health store's copy
    /// gives neither while a device's file is held, and intervals.icu keeps
    /// the figures it serves.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_device_file_supplies_the_track_and_series_in_every_order() {
        use crate::persistence::ride_parts::{Part, origin_of};
        use crate::persistence::source_kind::Origin;
        let device = |origin: Option<Origin>| {
            matches!(
                origin,
                Some(Origin::Source(
                    SourceKind::Garmin | SourceKind::Files | SourceKind::Phone
                ))
            )
        };
        let mut faults = Vec::new();
        for order in orders() {
            let (_dir, engine) = library(&order, &PLAIN);
            let row = rows(&engine).remove(0);
            let part = |part| origin_of(&engine.db, &row, part).unwrap();
            if order.contains(&Source::Health)
                && order
                    .iter()
                    .any(|s| matches!(s, Source::Garmin | Source::File | Source::Phone))
                && (!device(part(Part::Track)))
            {
                faults.push(format!(
                    "{order:?}: the track came from {:?}",
                    part(Part::Track)
                ));
            }
            if order
                .iter()
                .any(|s| matches!(s, Source::Garmin | Source::File))
                && !device(part(Part::Series))
            {
                faults.push(format!(
                    "{order:?}: the series came from {:?}",
                    part(Part::Series)
                ));
            }
            if order.iter().any(|s| matches!(s, Source::Served))
                && part(Part::Figures) != Some(Origin::Source(SourceKind::Intervals))
            {
                faults.push(format!(
                    "{order:?}: the figures came from {:?}",
                    part(Part::Figures)
                ));
            }
        }
        assert_no_faults(faults);
    }
}
