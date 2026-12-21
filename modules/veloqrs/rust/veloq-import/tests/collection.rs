//! A collection read on a computer with no library: the walk names and reads
//! every entry, the FIT peek and the text readers say what each ride is, and
//! each file is known by its digest.

use std::io::Write;
use std::ops::ControlFlow;
use std::path::Path;

use veloq_import::TextFault;
use veloq_import::walk::{self, Entry};

/// A ride recorded by the app, kept as hex text in the engine's fixtures.
fn recorded_ride() -> Vec<u8> {
    let hex: String = include_str!("../../veloqrs/tests/fixtures/recorded_ride_fit.hex")
        .split_whitespace()
        .collect();
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).expect("hex fixture"))
        .collect()
}

const GPX: &str = r#"<?xml version="1.0"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><type>running</type><trkseg>
    <trkpt lat="45.0000" lon="7.0000"><ele>372</ele><time>2024-05-01T07:00:00Z</time></trkpt>
    <trkpt lat="45.0010" lon="7.0020"><ele>380</ele><time>2024-05-01T07:01:00Z</time></trkpt>
  </trkseg></trk>
</gpx>"#;

const TCX: &str = r#"  <?xml version="1.0"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Activities><Activity Sport="Biking"><Lap><Track>
    <Trackpoint><Time>2024-05-02T08:00:00+02:00</Time><DistanceMeters>0</DistanceMeters></Trackpoint>
    <Trackpoint><Time>2024-05-02T08:00:30+02:00</Time><DistanceMeters>250</DistanceMeters></Trackpoint>
  </Track></Lap></Activity></Activities>
</TrainingCenterDatabase>"#;

fn gzip(bytes: &[u8]) -> Vec<u8> {
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(bytes).unwrap();
    encoder.finish().unwrap()
}

fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, bytes) in files {
        writer
            .start_file(*name, zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(bytes).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

/// A ustar archive of regular files.
fn tar_of(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    for (name, bytes) in files {
        let mut header = [0u8; 512];
        header[..name.len()].copy_from_slice(name.as_bytes());
        header[100..108].copy_from_slice(b"0000644\0");
        header[124..136].copy_from_slice(format!("{:011o}\0", bytes.len()).as_bytes());
        header[156] = b'0';
        header[257..263].copy_from_slice(b"ustar\0");
        header[148..156].copy_from_slice(b"        ");
        let sum: u32 = header.iter().map(|b| u32::from(*b)).sum();
        header[148..156].copy_from_slice(format!("{sum:06o}\0 ").as_bytes());
        out.extend_from_slice(&header);
        out.extend_from_slice(bytes);
        out.resize(out.len().next_multiple_of(512), 0);
    }
    out.extend_from_slice(&[0u8; 1024]);
    out
}

fn write(root: &Path, name: &str, bytes: &[u8]) {
    let path = root.join(name);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, bytes).unwrap();
}

/// Every entry the walk hands over from `resume_at`, with its number.
fn entries(root: &Path, resume_at: u64) -> Vec<(u64, Entry)> {
    let mut out = Vec::new();
    let walked = walk::walk(root, resume_at, &mut |idx, entry| {
        out.push((idx, entry));
        ControlFlow::Continue(())
    });
    assert!(walked.expect("the walk reads the folder").is_continue());
    out
}

fn summary((idx, entry): &(u64, Entry)) -> String {
    match entry {
        Entry::Fit { name, bytes } => format!("{idx} fit {name} {}", bytes.is_ok()),
        Entry::OtherFormat { name, bytes } => format!("{idx} text {name} {}", bytes.is_ok()),
        Entry::Skipped { name } => format!("{idx} skipped {name}"),
    }
}

/// Scenario: an export folder holding a zip of a ride, a gzipped GPX, a tar
/// holding a TCX, a misnamed ride, an index and the litter a platform leaves.
///
/// Expected behaviour: every entry is numbered and named below the folder in
/// one fixed order, rides by their extension or their FIT header, the index
/// skipped and the litter passed over, and a walk resumed at an entry numbers
/// the same entries the same way.
#[test]
fn a_folder_of_archives_walks_to_its_rides_with_no_library() {
    let ride = recorded_ride();
    let folder = tempfile::tempdir().unwrap();
    let root = folder.path();
    write(root, "a/rides.zip", &zip_of(&[("2024/ride.fit", &ride)]));
    write(root, "a/run.gpx.gz", &gzip(GPX.as_bytes()));
    write(root, "b/old.tar", &tar_of(&[("bike.tcx", TCX.as_bytes())]));
    write(root, "c/misnamed.bin", &ride);
    write(
        root,
        "c/activities.csv",
        b"Activity ID,Filename\n1,run.gpx.gz\n",
    );
    write(root, "c/.DS_Store", b"litter");

    let walked = entries(root, 0);
    assert_eq!(
        walked.iter().map(summary).collect::<Vec<_>>(),
        [
            "0 fit a/rides.zip/2024/ride.fit true",
            "1 text a/run.gpx.gz true",
            "2 text b/old.tar/bike.tcx true",
            "3 skipped c/activities.csv",
            "4 fit c/misnamed.bin true",
        ]
    );
    let resumed = entries(root, 2);
    assert_eq!(
        resumed.iter().map(summary).collect::<Vec<_>>(),
        walked[2..].iter().map(summary).collect::<Vec<_>>()
    );

    let same = walk::identity(root).unwrap();
    assert_eq!(walk::identity(root).unwrap(), same);
    write(root, "c/misnamed.bin", &ride[..ride.len() - 1]);
    assert_ne!(walk::identity(root).unwrap(), same);
}

/// Scenario: the recorded ride read by a peek and by a full decode.
///
/// Expected behaviour: the peek reads the start, clock, sport and device
/// figures the decode reads, without a library, and the file is an activity.
#[test]
fn a_peek_reads_the_ride_a_decode_reads_with_no_library() {
    use veloq_import::fit;
    let ride = recorded_ride();
    let peeked = fit::peek(&ride).unwrap();
    let decoded = fit::parse_fit_activity(&ride).unwrap();
    assert_eq!(peeked.start_unix, Some(decoded.start_unix));
    assert_eq!(peeked.utc_offset_secs, decoded.utc_offset_secs);
    assert_eq!(peeked.sport, decoded.sport);
    assert_eq!(peeked.sub_sport, decoded.sub_sport);
    assert_eq!(peeked.serial_number, decoded.serial_number);
    assert_eq!(peeked.time_created, decoded.time_created);
    assert_eq!(peeked.records as usize, decoded.samples.len());
    assert!(peeked.records > 0);
    assert_eq!(fit::file_type(&ride), Some(fit::FILE_TYPE_ACTIVITY));
    assert!(matches!(
        fit::peek(&ride[..ride.len() / 2]),
        Err(fit::FitParseError::Decode(_))
    ));
}

/// Scenario: a GPX run, a TCX ride that opens with whitespace, and a FIT.
///
/// Expected behaviour: each text file decodes to its ride in the shape a
/// decoded FIT has, with its sport and its points; a FIT is not a text ride.
#[test]
fn a_text_ride_decodes_by_its_root_element() {
    let (run, format) = veloq_import::read_text_ride(GPX.as_bytes())
        .expect("a GPX is a text ride")
        .expect("the GPX decodes");
    assert_eq!(format, "gpx");
    assert_eq!(run.start_unix, 1_714_546_800);
    assert_eq!(run.sport, Some(1));
    assert_eq!(run.samples.len(), 2);
    assert!(run.totals.distance.is_some_and(|d| d > 0.0));

    let (ride, format) = veloq_import::read_text_ride(TCX.as_bytes())
        .expect("a TCX is a text ride")
        .expect("the TCX decodes");
    assert_eq!(format, "tcx");
    assert_eq!(ride.start_unix, 1_714_629_600);
    assert_eq!(ride.utc_offset_secs, Some(7_200));
    assert_eq!(ride.sport, Some(2));
    assert_eq!(ride.totals.distance, Some(250.0));

    assert!(veloq_import::read_text_ride(&recorded_ride()).is_none());
    let broken = veloq_import::read_text_ride(b"<gpx><trk><trkseg></trk>")
        .expect("a GPX root is a text ride")
        .expect_err("a broken document does not decode");
    assert!(
        matches!(&broken, TextFault::Failed(reason) if reason.starts_with("the gpx file did not decode: ")),
        "{broken}"
    );
}

/// Scenario: a GPX of route points only, a TCX course whose trackpoints carry
/// no time, and a GPX with no points at all.
///
/// Expected behaviour: the route and the course are refused as no recording,
/// naming their format; the document with no points is a failure, as a broken
/// document is.
#[test]
fn a_route_or_course_without_timed_points_is_refused_as_no_recording() {
    let route = br#"<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><rte><rtept lat="46.0" lon="7.0"/><rtept lat="46.1" lon="7.1"/></rte></gpx>"#;
    let course = br#"<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Courses><Course><Name>Loop</Name><Track><Trackpoint><Position><LatitudeDegrees>47.0</LatitudeDegrees><LongitudeDegrees>8.0</LongitudeDegrees></Position></Trackpoint></Track></Course></Courses></TrainingCenterDatabase>"#;

    let refused = veloq_import::read_text_ride(route)
        .expect("a GPX is a text ride")
        .expect_err("a route has no recording");
    assert_eq!(refused, TextFault::NoRecording { format: "gpx" });

    let refused = veloq_import::read_text_ride(course)
        .expect("a TCX is a text ride")
        .expect_err("a course has no recording");
    assert_eq!(refused, TextFault::NoRecording { format: "tcx" });

    let empty = veloq_import::read_text_ride(b"<gpx/>")
        .expect("a GPX root is a text ride")
        .expect_err("a document with no points has no recording");
    assert!(
        matches!(&empty, TextFault::Failed(reason) if reason == "the gpx file did not decode: the GPX holds no track points"),
        "{empty:?}"
    );
}

/// Scenario: the digest a file is known by.
///
/// Expected behaviour: lowercase hex SHA-256 of the bytes, the key a computer
/// and the phone both compute for the same file.
#[test]
fn a_file_is_known_by_its_sha256() {
    assert_eq!(
        veloq_import::file_digest(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
}

/// Scenario: an export folder holding `activities.csv`, whose row names the
/// gzipped ride by its file and not by its activity id, beside a JSON summary
/// naming another ride by its start.
///
/// Expected behaviour: the index reads with no library to the name and
/// description the row gives that file, and to the name the summary gives the
/// start, and a folder with no index lists nothing.
#[test]
fn an_export_index_names_its_rides_with_no_library() {
    use veloq_import::sidecar;
    let folder = tempfile::tempdir().unwrap();
    let root = folder.path();
    write(
        root,
        "activities.csv",
        b"Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Filename\n\
          987,2024-05-01,Harbour loop,Ride,Windy,activities/123.fit.gz\n",
    );
    write(root, "activities/123.fit.gz", &gzip(&recorded_ride()));
    write(
        root,
        "summaries/rides.json",
        br#"[{"summarizedActivitiesExport":[{"name":"Ridge","beginTimestamp":1700000123456}]}]"#,
    );

    let (index, unread) = sidecar::read(root);
    assert!(unread.is_none());
    let listed = index
        .for_file("activities/123.fit.gz")
        .expect("the row lists the file");
    assert_eq!(listed.name.as_deref(), Some("Harbour loop"));
    assert_eq!(listed.description.as_deref(), Some("Windy"));
    assert!(index.for_file("activities/987.fit.gz").is_none());
    assert_eq!(
        index
            .for_start(1_700_000_123)
            .and_then(|l| l.name.as_deref()),
        Some("Ridge")
    );

    let bare = tempfile::tempdir().unwrap();
    write(bare.path(), "ride.fit", &recorded_ride());
    let (index, unread) = sidecar::read(bare.path());
    assert!(index.is_empty() && unread.is_none());
}

/// Every entry the walk of a folder holding one file hands over.
fn walk_one(name: &str, bytes: &[u8]) -> Vec<(u64, Entry)> {
    let folder = tempfile::tempdir().unwrap();
    write(folder.path(), name, bytes);
    entries(folder.path(), 0)
}

/// Scenario: an xz stream written with the SHA-256 integrity check, then the
/// same stream with one stored check byte changed.
///
/// Expected behaviour: the intact stream walks to the ride and the damaged one
/// is a failed entry, so the check is verified on every target.
#[test]
fn an_xz_stream_with_a_sha256_check_is_verified() {
    let ride = recorded_ride();
    let mut options = lzma_rust2::XzOptions::with_preset(0);
    options.set_check_sum_type(lzma_rust2::CheckType::Sha256);
    let mut writer = lzma_rust2::XzWriter::new(Vec::new(), options).unwrap();
    writer.write_all(&ride).unwrap();
    let intact = writer.finish().unwrap();

    let walked = walk_one("ride.fit.xz", &intact);
    assert!(
        matches!(walked.as_slice(), [(_, Entry::Fit { bytes: Ok(bytes), .. })] if **bytes == *ride),
        "{:?}",
        walked.iter().map(summary).collect::<Vec<_>>()
    );

    let mut damaged = intact.clone();
    let check_at = damaged.len() - 12 - 8 - 32;
    damaged[check_at] ^= 0xFF;
    let walked = walk_one("ride.fit.xz", &damaged);
    assert!(
        matches!(walked.as_slice(), [(_, Entry::Fit { bytes: Err(_), .. })]),
        "{:?}",
        walked.iter().map(summary).collect::<Vec<_>>()
    );
}
