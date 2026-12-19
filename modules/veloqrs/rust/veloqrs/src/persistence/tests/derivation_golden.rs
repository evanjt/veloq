//! Scenario: a change to the decoder, the preparation or a codec makes the
//! same source store different bytes for a part.
//!
//! Expected behaviour: each part's digest over a fixed set of sources is
//! compared with the golden line for the part's current version. A digest that
//! differs under an unchanged version fails naming the part; a version with no
//! line fails until the line is written (a run with `UPDATE_DERIVATION_GOLDEN`
//! set appends it and never rewrites an older line); a line above the current
//! version fails.

use super::{FIGURES, LAPS, SERIES, TRACK, ZONES};
use crate::GpsPoint;
use crate::net::garmin::ingest::{Kept, settle};
use crate::net::import::rebuild::prepare_kept;
use crate::net::types::StreamDto;
use crate::persistence::origin::file_source_key;
use crate::persistence::{PersistentEngine, SourceKind};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::fmt::Write as _;

const GOLDEN: &str = include_str!("../../../tests/fixtures/derivation_golden.txt");
const UPDATE: &str = "UPDATE_DERIVATION_GOLDEN";

const PARTS: [(&str, i64); 5] = [
    ("track", TRACK),
    ("series", SERIES),
    ("laps", LAPS),
    ("figures", FIGURES),
    ("zones", ZONES),
];

fn hex(bytes: &[u8]) -> String {
    bytes.iter().fold(String::new(), |mut out, b| {
        let _ = write!(out, "{b:02x}");
        out
    })
}

fn iso(unix: i64) -> String {
    chrono::DateTime::from_timestamp(unix, 0)
        .unwrap()
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}

fn gpx() -> Vec<u8> {
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" creator=\"fixture\" \
         xmlns=\"http://www.topografix.com/GPX/1/1\" \
         xmlns:gpxtpx=\"http://www.garmin.com/xmlschemas/TrackPointExtension/v1\">\n\
         <trk><type>running</type><trkseg>\n",
    );
    for i in 0..40 {
        out.push_str(&format!(
            "<trkpt lat=\"{:.6}\" lon=\"7.000000\"><ele>{}</ele><time>{}</time>\
             <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>{}</gpxtpx:hr>\
             </gpxtpx:TrackPointExtension></extensions></trkpt>\n",
            46.0 + f64::from(i) * 0.0001,
            500 + i,
            iso(1_600_000_000 + i64::from(i)),
            140 + i
        ));
    }
    out.push_str("</trkseg></trk></gpx>\n");
    out.into_bytes()
}

fn tcx() -> Vec<u8> {
    let mut out = String::from(
        "<?xml version=\"1.0\"?>\n<TrainingCenterDatabase \
         xmlns=\"http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2\">\n\
         <Activities><Activity Sport=\"Biking\"><Id>x</Id><Lap StartTime=\"2020-09-13T12:26:40Z\">\
         <Track>\n",
    );
    for i in 0..40 {
        out.push_str(&format!(
            "<Trackpoint><Time>{}</Time><Position><LatitudeDegrees>{:.6}</LatitudeDegrees>\
             <LongitudeDegrees>8.000000</LongitudeDegrees></Position>\
             <AltitudeMeters>{}</AltitudeMeters><DistanceMeters>{}</DistanceMeters>\
             <HeartRateBpm><Value>{}</Value></HeartRateBpm><Cadence>85</Cadence>\
             <Extensions><TPX xmlns=\"http://www.garmin.com/xmlschemas/ActivityExtension/v2\">\
             <Watts>{}</Watts></TPX></Extensions></Trackpoint>\n",
            iso(1_600_000_000 + 3_600 + i64::from(i)),
            47.0 + f64::from(i) * 0.0001,
            400 + i,
            i * 10,
            130 + i,
            200 + i
        ));
    }
    out.push_str("</Track></Lap></Activity></Activities></TrainingCenterDatabase>\n");
    out.into_bytes()
}

fn health() -> Vec<u8> {
    include_bytes!("../../../tests/fixtures/health_columns/full.json").to_vec()
}

/// What each part of one stored ride holds, as the bytes the tables carry.
struct Stored {
    track: Vec<u8>,
    series: Vec<u8>,
    laps: Vec<u8>,
    figures: Vec<u8>,
    zones: Vec<u8>,
}

fn framed(out: &mut Vec<u8>, bytes: &[u8]) {
    out.extend((bytes.len() as u64).to_le_bytes());
    out.extend(bytes);
}

fn stored_of(db: &Connection, id: &str) -> Stored {
    let blob = |sql: &str| -> Vec<u8> {
        db.query_row(sql, [id], |r| r.get::<_, Vec<u8>>(0))
            .unwrap_or_default()
    };
    let mut series = Vec::new();
    let mut statement = db
        .prepare("SELECT kind, data FROM activity_streams WHERE activity_id = ?1 ORDER BY kind")
        .unwrap();
    let rows = statement
        .query_map([id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
        })
        .unwrap();
    for row in rows {
        let (kind, data) = row.unwrap();
        framed(&mut series, kind.as_bytes());
        framed(&mut series, &data);
    }
    let columns = |names: &[&str]| -> Vec<u8> {
        let sql = format!(
            "SELECT {} FROM activity_metrics WHERE activity_id = ?1",
            names
                .iter()
                .map(|n| format!("quote({n})"))
                .collect::<Vec<_>>()
                .join(" || '|' || ")
        );
        db.query_row(&sql, [id], |r| r.get::<_, String>(0))
            .map(String::into_bytes)
            .unwrap_or_default()
    };
    Stored {
        track: blob("SELECT track_data FROM gps_tracks WHERE activity_id = ?1"),
        series,
        laps: blob("SELECT CAST(raw AS BLOB) FROM interval_bodies WHERE activity_id = ?1"),
        figures: columns(&[
            "avg_hr",
            "avg_power",
            "date",
            "distance",
            "elapsed_time",
            "elevation_gain",
            "ftp",
            "moving_time",
            "name",
            "sport_type",
            "training_load",
        ]),
        zones: columns(&[
            "hr_z1", "hr_z2", "hr_z3", "hr_z4", "hr_z5", "hr_z6", "hr_z7", "power_z1", "power_z2",
            "power_z3", "power_z4", "power_z5", "power_z6", "power_z7",
        ]),
    }
}

/// Every fixture stored through the production path, in a fixed order.
fn stored_fixtures() -> Vec<Stored> {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let files: [(&str, Vec<u8>); 5] = [
        ("fit", crate::fit::recorded_ride_fit()),
        ("fit", crate::fit::synthetic::indoor_ride().to_fit()),
        ("gpx", gpx()),
        ("tcx", tcx()),
        ("health", health()),
    ];
    let mut stored = Vec::new();
    for (format, bytes) in files {
        let key = file_source_key(&bytes);
        let prepared = prepare_kept(&key, format, &bytes);
        settle(
            &mut engine,
            &key,
            Kept::Table {
                source: SourceKind::Files,
            },
            &bytes,
            prepared,
        )
        .unwrap_or_else(|e| panic!("a {format} fixture was not stored: {e}"));
        stored.push(stored_of(&engine.db, &key));
    }
    let served = "i1";
    let line: Vec<GpsPoint> = (0..20)
        .map(|i| GpsPoint::new(46.5 + f64::from(i) * 0.0001, 7.25))
        .collect();
    engine
        .add_activity(served.to_string(), line, "Ride".to_string())
        .unwrap();
    let series = |kind: &str, base: f64| StreamDto {
        kind: kind.to_string(),
        data: (0..20).map(|i| Some(base + f64::from(i))).collect(),
        data2: None,
        lists: None,
    };
    engine
        .store_activity_streams(
            served,
            &[series("heartrate", 120.0), series("watts", 200.0)],
        )
        .unwrap();
    stored.push(stored_of(&engine.db, served));
    stored
}

/// The digest of one part over every fixture.
fn digest(stored: &[Stored], part: &str) -> String {
    let mut all = Vec::new();
    for ride in stored {
        let bytes = match part {
            "track" => &ride.track,
            "series" => &ride.series,
            "laps" => &ride.laps,
            "figures" => &ride.figures,
            "zones" => &ride.zones,
            other => panic!("no part {other}"),
        };
        framed(&mut all, bytes);
    }
    hex(&Sha256::digest(&all))
}

#[derive(Debug, PartialEq)]
struct Line {
    part: String,
    version: i64,
    digest: String,
}

fn parse(golden: &str) -> Vec<Line> {
    golden
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(|l| {
            let mut words = l.split_whitespace();
            let (Some(part), Some(version), Some(digest)) =
                (words.next(), words.next(), words.next())
            else {
                panic!("malformed golden line: {l:?}")
            };
            Line {
                part: part.to_string(),
                version: version.parse().expect("a version number"),
                digest: digest.to_string(),
            }
        })
        .collect()
}

/// What the golden asks of the build: the lines to append when the golden
/// lacks the current version of a part, and the failures.
#[derive(Debug, Default, PartialEq)]
struct Verdict {
    missing: Vec<String>,
    failures: Vec<String>,
}

fn judge(golden: &str, current: &[(&str, i64, String)]) -> Verdict {
    let lines = parse(golden);
    let mut verdict = Verdict::default();
    for (part, version, digest) in current {
        let own = lines.iter().filter(|l| l.part == *part);
        if let Some(above) = own.clone().find(|l| l.version > *version) {
            verdict.failures.push(format!(
                "the golden holds {part} version {} above the current {version}",
                above.version
            ));
            continue;
        }
        match own.clone().find(|l| l.version == *version) {
            Some(line) if line.digest == *digest => {}
            Some(_) => verdict.failures.push(format!(
                "{part} at version {version} now stores different bytes from the same sources; \
                 raise its constant in persistence/derivation.rs"
            )),
            None => {
                verdict.missing.push(format!("{part} {version} {digest}"));
                verdict.failures.push(format!(
                    "{part} is at version {version} and the golden has no line for it; run with \
                     {UPDATE} set to append it"
                ));
            }
        }
    }
    verdict
}

#[test]
fn stored_parts_match_the_golden_for_their_version() {
    let stored = stored_fixtures();
    let current: Vec<(&str, i64, String)> = PARTS
        .iter()
        .map(|&(part, version)| (part, version, digest(&stored, part)))
        .collect();
    for (part, _, digest) in &current {
        assert!(
            *digest != digest_of_nothing(),
            "{part} stored nothing for every fixture"
        );
    }
    let verdict = judge(GOLDEN, &current);
    if std::env::var_os(UPDATE).is_some() && !verdict.missing.is_empty() {
        use std::io::Write as _;
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/derivation_golden.txt");
        let mut file = std::fs::OpenOptions::new().append(true).open(path).unwrap();
        for line in &verdict.missing {
            writeln!(file, "{line}").unwrap();
        }
        return;
    }
    assert!(
        verdict.failures.is_empty(),
        "{}",
        verdict.failures.join("\n")
    );
}

fn digest_of_nothing() -> String {
    let mut all = Vec::new();
    for _ in 0..6 {
        framed(&mut all, &[]);
    }
    hex(&Sha256::digest(&all))
}

fn current_of(digest: &str) -> Vec<(&'static str, i64, String)> {
    vec![("track", 2, digest.to_string())]
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_changed_digest_under_an_unchanged_version_names_the_part() {
    let verdict = judge("track 2 aaaa\n", &current_of("bbbb"));
    assert_eq!(verdict.failures.len(), 1);
    assert!(verdict.failures[0].starts_with("track at version 2"));
    assert!(verdict.missing.is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_raised_version_with_no_line_is_refused_and_offered() {
    let verdict = judge("track 1 aaaa\n", &current_of("bbbb"));
    assert_eq!(verdict.failures.len(), 1);
    assert_eq!(verdict.missing, vec!["track 2 bbbb".to_string()]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_raised_version_with_its_line_passes_beside_the_older_one() {
    let verdict = judge("track 1 aaaa\ntrack 2 bbbb\n", &current_of("bbbb"));
    assert_eq!(verdict, Verdict::default());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_line_above_the_current_version_is_refused() {
    let verdict = judge("track 2 aaaa\ntrack 3 bbbb\n", &current_of("aaaa"));
    assert_eq!(verdict.failures.len(), 1);
    assert!(verdict.failures[0].contains("above the current 2"));
}
