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
    assert_eq!(run.track_type.as_deref(), Some("running"));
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

fn tcx_activity(day: &str, sport: &str, metres: u32) -> String {
    format!(
        r#"<Activity Sport="{sport}"><Lap><Track>
<Trackpoint><Time>{day}T08:00:00Z</Time><DistanceMeters>0</DistanceMeters></Trackpoint>
<Trackpoint><Time>{day}T08:30:00Z</Time><DistanceMeters>{metres}</DistanceMeters></Trackpoint>
</Track></Lap></Activity>"#
    )
}

fn tcx_of(body: &str) -> String {
    format!(
        r#"<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">{body}</TrainingCenterDatabase>"#
    )
}

/// Scenario: a TCX with two separate activities on different days, 5 km then
/// 8 km, in either order; and a multisport session of two legs.
///
/// Expected behaviour: the two separate activities are refused by name, never
/// stored as one activity spanning both; the session's legs stay one activity.
#[test]
fn a_tcx_of_several_separate_activities_is_refused_and_a_multisport_session_is_one() {
    let oldest_first = tcx_of(&format!(
        "<Activities>{}{}</Activities>",
        tcx_activity("2024-05-01", "Running", 5000),
        tcx_activity("2024-05-03", "Running", 8000)
    ));
    let newest_first = tcx_of(&format!(
        "<Activities>{}{}</Activities>",
        tcx_activity("2024-05-03", "Running", 8000),
        tcx_activity("2024-05-01", "Running", 5000)
    ));
    for file in [oldest_first, newest_first] {
        let refused = veloq_import::read_text_ride(file.as_bytes())
            .expect("a TCX is a text ride")
            .expect_err("two activities are not one");
        assert!(
            matches!(&refused, TextFault::Failed(r) if r.contains("2 separate activities")),
            "{refused:?}"
        );
    }

    let session = tcx_of(&format!(
        "<MultiSportSession><FirstSport>{}</FirstSport><NextSport><Transition/>{}</NextSport></MultiSportSession>",
        tcx_activity("2024-05-01", "Running", 5000),
        tcx_activity("2024-05-01", "Biking", 8000).replace("08:", "09:")
    ));
    let (ride, _) = veloq_import::read_text_ride(session.as_bytes())
        .expect("a TCX is a text ride")
        .expect("a multisport session is one activity");
    assert_eq!(ride.sport, Some(1));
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

/// A 7z archive of `files`, their content coded with `method`.
fn seven_of(files: &[(&str, &[u8])], method: sevenz_rust2::EncoderMethod) -> Vec<u8> {
    let mut writer = sevenz_rust2::ArchiveWriter::new(std::io::Cursor::new(Vec::new())).unwrap();
    writer.set_content_methods(vec![sevenz_rust2::EncoderConfiguration::new(method)]);
    for (name, bytes) in files {
        writer
            .push_archive_entry(sevenz_rust2::ArchiveEntry::new_file(name), Some(*bytes))
            .unwrap();
    }
    writer.finish().unwrap().into_inner()
}

/// Rewrites the bytes at `offset` past the one place `needle` occurs in `bytes`,
/// so a coder declares the dictionary the test names.
fn declare(bytes: &mut [u8], needle: &[u8], offset: usize, with: &[u8]) {
    let hits: Vec<usize> = bytes
        .windows(needle.len())
        .enumerate()
        .filter(|(_, window)| *window == needle)
        .map(|(at, _)| at)
        .collect();
    assert_eq!(
        hits.len(),
        1,
        "the coder's properties occur once in the archive"
    );
    let at = hits[0] + offset;
    bytes[at..at + with.len()].copy_from_slice(with);
    seal(bytes);
}

/// Rewrites the unpack size of the one coder block whose properties `needle` names to
/// `size`, so the decoder's memory is judged by the size the header declares. The
/// archive's header is its last part, so it grows in place and the start header follows.
fn declare_unpack_size(bytes: &mut Vec<u8>, needle: &[u8], props_len: usize, size: u64) {
    let hits: Vec<usize> = bytes
        .windows(needle.len())
        .enumerate()
        .filter(|(_, window)| *window == needle)
        .map(|(at, _)| at)
        .collect();
    assert_eq!(
        hits.len(),
        1,
        "the coder's properties occur once in the archive"
    );
    let size_at = hits[0] + props_len;
    assert_eq!(
        bytes[size_at], 0x0C,
        "the coder's unpack size follows its properties"
    );
    let first = bytes[size_at + 1];
    assert!(first < 0xC0, "the declared size is one or two bytes long");
    let old_len = if first < 0x80 { 1 } else { 2 };
    let header_at = 32 + u64::from_le_bytes(bytes[12..20].try_into().unwrap()) as usize;
    let header_len = u64::from_le_bytes(bytes[20..28].try_into().unwrap());
    assert_eq!(header_at as u64 + header_len, bytes.len() as u64);
    let mut number = vec![0xFF];
    number.extend_from_slice(&size.to_le_bytes());
    bytes.splice(size_at + 1..size_at + 1 + old_len, number);
    let grown = header_len + 9 - old_len as u64;
    bytes[20..28].copy_from_slice(&grown.to_le_bytes());
    seal(bytes);
}

/// Recomputes the next-header CRC and the start-header CRC after a header byte
/// changed, so the archive still opens and the patched bytes are what is read.
fn seal(bytes: &mut [u8]) {
    let offset = u64::from_le_bytes(bytes[12..20].try_into().unwrap()) as usize;
    let size = u64::from_le_bytes(bytes[20..28].try_into().unwrap()) as usize;
    let next = crc32fast::hash(&bytes[32 + offset..32 + offset + size]);
    bytes[28..32].copy_from_slice(&next.to_le_bytes());
    let start = crc32fast::hash(&bytes[12..32]);
    bytes[8..12].copy_from_slice(&start.to_le_bytes());
}

/// Whether a 7z keeps its header coded, read from the start header.
fn header_is_coded(bytes: &[u8]) -> bool {
    let offset = u64::from_le_bytes(bytes[12..20].try_into().unwrap()) as usize;
    bytes[32 + offset] == 0x17
}

/// A zip holding one LZMA member of `plain` whose header declares `dict` bytes
/// of dictionary.
fn zip_with_lzma_member(name: &str, plain: &[u8], dict: u32) -> Vec<u8> {
    let mut encoder = lzma_rust2::LzmaWriter::new_no_header(
        Vec::new(),
        &lzma_rust2::LzmaOptions::with_preset(0),
        true,
    )
    .unwrap();
    encoder.write_all(plain).unwrap();
    let stream = encoder.finish().unwrap();
    let mut data = vec![0x09, 0x14, 0x05, 0x00, 0x5D];
    data.extend_from_slice(&dict.to_le_bytes());
    data.extend_from_slice(&stream);
    zip_with_member(name, plain, 14, &data)
}

/// A zip holding one xz member of `plain` whose first block declares the LZMA2
/// dictionary byte `dict_prop`, with the block header's CRC resealed.
fn zip_with_xz_member(name: &str, plain: &[u8], dict_prop: u8) -> Vec<u8> {
    let mut writer =
        lzma_rust2::XzWriter::new(Vec::new(), lzma_rust2::XzOptions::with_preset(0)).unwrap();
    writer.write_all(plain).unwrap();
    let mut data = writer.finish().unwrap();
    let header_at = 12;
    let header_len = (usize::from(data[header_at]) + 1) * 4;
    assert_eq!(data[header_at + 2], 0x21, "the first filter is LZMA2");
    data[header_at + 4] = dict_prop;
    let crc = crc32fast::hash(&data[header_at..header_at + header_len - 4]);
    data[header_at + header_len - 4..header_at + header_len].copy_from_slice(&crc.to_le_bytes());
    zip_with_member(name, plain, 95, &data)
}

/// A zip holding one member stored with `method`, its coded bytes `data`.
fn zip_with_member(name: &str, plain: &[u8], method: u16, data: &[u8]) -> Vec<u8> {
    let name = name.as_bytes();
    let crc = crc32fast::hash(plain);
    let (coded_len, plain_len) = (data.len() as u32, plain.len() as u32);
    let mut out = Vec::new();
    out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
    out.extend_from_slice(&20u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&method.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&crc.to_le_bytes());
    out.extend_from_slice(&coded_len.to_le_bytes());
    out.extend_from_slice(&plain_len.to_le_bytes());
    out.extend_from_slice(&(name.len() as u16).to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(name);
    out.extend_from_slice(data);

    let central_at = out.len() as u32;
    out.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
    out.extend_from_slice(&20u16.to_le_bytes());
    out.extend_from_slice(&20u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&method.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&crc.to_le_bytes());
    out.extend_from_slice(&coded_len.to_le_bytes());
    out.extend_from_slice(&plain_len.to_le_bytes());
    out.extend_from_slice(&(name.len() as u16).to_le_bytes());
    out.extend_from_slice(&[0; 2 + 2 + 2 + 2 + 4 + 4]);
    out.extend_from_slice(name);
    let central_size = out.len() as u32 - central_at;

    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&central_size.to_le_bytes());
    out.extend_from_slice(&central_at.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

/// The one failed entry a refused archive becomes, its reason naming the limit.
fn assert_refused_past_the_window(walked: &[(u64, Entry)]) {
    assert!(
        matches!(walked, [(_, Entry::Fit { bytes: Err(reason), .. })] if reason.detail.contains("limit")),
        "{:?}",
        walked
    );
}

/// The LZMA2 property byte that declares a 1 GiB dictionary.
const LZMA2_ONE_GIB: u8 = 0x24;

/// Scenario: a 7z whose LZMA2 content declares a 1 GiB dictionary and 1 GiB of
/// output, where the import reads with a 128 MiB window. A dictionary larger
/// than the declared output is sized to the output, so both are declared.
///
/// Expected behaviour: the archive is one failed entry naming the limit, and its
/// content is never decoded.
#[test]
fn a_seven_zip_whose_lzma2_dictionary_is_past_the_window_is_refused() {
    let mut bytes = seven_of(
        &[("notes.txt", b"notes\n")],
        sevenz_rust2::EncoderMethod::LZMA2,
    );
    assert!(!header_is_coded(&bytes));
    declare(&mut bytes, &[0x21, 0x21, 0x01], 3, &[LZMA2_ONE_GIB]);
    declare_unpack_size(&mut bytes, &[0x21, 0x21, 0x01], 4, 1 << 30);

    assert_refused_past_the_window(&walk_one("notes.7z", &bytes));
}

/// Scenario: a 7z whose LZMA content declares a 512 MiB dictionary and 512 MiB
/// of output.
///
/// Expected behaviour: the archive is one failed entry naming the limit.
#[test]
fn a_seven_zip_whose_lzma_block_is_past_the_window_is_refused() {
    let mut bytes = seven_of(
        &[("notes.txt", b"notes\n")],
        sevenz_rust2::EncoderMethod::LZMA,
    );
    assert!(!header_is_coded(&bytes));
    declare(
        &mut bytes,
        &[0x23, 0x03, 0x01, 0x01, 0x05],
        6,
        &[0, 0, 0, 0x20],
    );
    declare_unpack_size(&mut bytes, &[0x23, 0x03, 0x01, 0x01, 0x05], 10, 1 << 29);

    assert_refused_past_the_window(&walk_one("notes.7z", &bytes));
}

/// Scenario: a 7z whose header is coded with LZMA and declares a 512 MiB
/// dictionary and 512 MiB of output for it.
///
/// Expected behaviour: the archive is refused before its entries are listed.
#[test]
fn a_seven_zip_whose_coded_header_is_past_the_window_is_refused() {
    let names: Vec<String> = (0..40).map(|i| format!("day-{i:02}/notes.txt")).collect();
    let files: Vec<(&str, &[u8])> = names.iter().map(|n| (n.as_str(), &b"x"[..])).collect();
    let mut bytes = seven_of(&files, sevenz_rust2::EncoderMethod::LZMA2);
    assert!(header_is_coded(&bytes));
    declare(
        &mut bytes,
        &[0x23, 0x03, 0x01, 0x01, 0x05],
        6,
        &[0, 0, 0, 0x20],
    );
    declare_unpack_size(&mut bytes, &[0x23, 0x03, 0x01, 0x01, 0x05], 10, 1 << 29);

    assert_refused_past_the_window(&walk_one("notes.7z", &bytes));
}

/// Scenario: a 7z cut short inside its coded content, with its header intact.
///
/// Expected behaviour: the archive is one failed entry, and no ride is read from the
/// cut content.
#[test]
fn a_seven_zip_cut_short_in_its_content_is_one_failed_entry() {
    let ride = vec![b'a'; 4096];
    let bytes = seven_of(&[("notes.txt", &ride)], sevenz_rust2::EncoderMethod::COPY);
    let header_at = 32 + u64::from_le_bytes(bytes[12..20].try_into().unwrap()) as usize;
    let mut cut = bytes[..header_at].to_vec();
    cut.truncate(32 + 100);
    let walked = walk_one("notes.7z", &cut);
    assert!(
        matches!(walked.as_slice(), [(_, Entry::Fit { bytes: Err(_), .. })]),
        "{:?}",
        walked.iter().map(summary).collect::<Vec<_>>()
    );
}

/// Scenario: a 7z of two activities in separate blocks, with one byte of the
/// first one's content changed.
///
/// Expected behaviour: the first is one failed entry and the second is read
/// whole.
#[test]
fn a_seven_zip_entry_with_a_bad_checksum_does_not_lose_the_blocks_after_it() {
    let ride = recorded_ride();
    let mut bytes = seven_of(
        &[("a.fit", &ride), ("b.fit", &ride)],
        sevenz_rust2::EncoderMethod::COPY,
    );
    bytes[32 + ride.len() / 2] ^= 0xFF;

    let walked = walk_one("rides.7z", &bytes);
    assert!(
        matches!(
            walked.as_slice(),
            [
                (_, Entry::Fit { bytes: Err(_), .. }),
                (_, Entry::Fit { bytes: Ok(second), .. })
            ] if **second == *ride
        ),
        "{:?}",
        walked.iter().map(summary).collect::<Vec<_>>()
    );
}

/// Scenario: a solid 7z of three activities in one block, with one byte of the
/// first one's content changed.
///
/// Expected behaviour: the first is one failed entry and the two after it in
/// the same block are read whole.
#[test]
fn a_seven_zip_entry_with_a_bad_checksum_does_not_lose_the_entries_after_it_in_its_block() {
    let ride = recorded_ride();
    let mut writer = sevenz_rust2::ArchiveWriter::new(std::io::Cursor::new(Vec::new())).unwrap();
    writer.set_content_methods(vec![sevenz_rust2::EncoderConfiguration::new(
        sevenz_rust2::EncoderMethod::COPY,
    )]);
    let names = ["a.fit", "b.fit", "c.fit"];
    writer
        .push_archive_entries(
            names
                .iter()
                .map(|n| sevenz_rust2::ArchiveEntry::new_file(n))
                .collect(),
            names
                .iter()
                .map(|_| sevenz_rust2::SourceReader::new(ride.as_slice()))
                .collect(),
        )
        .unwrap();
    let mut bytes = writer.finish().unwrap().into_inner();
    bytes[32 + ride.len() / 2] ^= 0xFF;

    let walked = walk_one("rides.7z", &bytes);
    assert!(
        matches!(
            walked.as_slice(),
            [
                (_, Entry::Fit { bytes: Err(_), .. }),
                (_, Entry::Fit { bytes: Ok(second), .. }),
                (_, Entry::Fit { bytes: Ok(third), .. })
            ] if **second == *ride && **third == *ride
        ),
        "{:?}",
        walked.iter().map(summary).collect::<Vec<_>>()
    );
}

/// Scenario: a solid LZMA2 7z of a text file longer than the head read and two
/// activities, with the control byte of a later chunk of the text file made one
/// the decoder refuses.
///
/// Expected behaviour: the decoder error is past the head the walk reads, so the
/// text file reports nothing itself. The text file and each of the two
/// activities left in its block are a failed entry, and none is lost silently.
#[test]
fn a_seven_zip_block_that_stops_decoding_accounts_for_every_file_left_in_it() {
    let ride = recorded_ride();
    let mut state = 0x2545_F491u32;
    let noise: Vec<u8> = (0..300_000)
        .map(|_| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (state >> 24) as u8
        })
        .collect();
    let mut writer = sevenz_rust2::ArchiveWriter::new(std::io::Cursor::new(Vec::new())).unwrap();
    writer.set_content_methods(vec![sevenz_rust2::EncoderConfiguration::new(
        sevenz_rust2::EncoderMethod::LZMA2,
    )]);
    let content: [&[u8]; 3] = [&noise, &ride, &ride];
    writer
        .push_archive_entries(
            ["notes.txt", "a.fit", "b.fit"]
                .iter()
                .map(|n| sevenz_rust2::ArchiveEntry::new_file(n))
                .collect(),
            content
                .iter()
                .map(|c| sevenz_rust2::SourceReader::new(*c))
                .collect(),
        )
        .unwrap();
    let mut bytes = writer.finish().unwrap().into_inner();

    // The packed stream starts after the 32 byte start header. Walk its LZMA2
    // chunks to the second and give it a control byte no chunk can carry.
    let mut at = 32usize;
    let mut chunks = Vec::new();
    while bytes[at] != 0 {
        chunks.push(at);
        let control = bytes[at];
        let size =
            |from: usize| usize::from(u16::from_be_bytes([bytes[from], bytes[from + 1]])) + 1;
        at += if control < 0x80 {
            3 + size(at + 1)
        } else {
            5 + usize::from(control >= 0xC0) + size(at + 3)
        };
    }
    assert!(chunks.len() >= 2, "{} chunks", chunks.len());
    assert!(chunks[1] > 32 + 2048);
    bytes[chunks[1]] = 0x03;

    let walked = walk_one("rides.7z", &bytes);
    let failed: Vec<&str> = walked
        .iter()
        .filter_map(|(_, entry)| match entry {
            Entry::Fit {
                name,
                bytes: Err(_),
            } => Some(name.as_str()),
            _ => None,
        })
        .collect();
    assert!(
        failed.contains(&"rides.7z/a.fit") && failed.contains(&"rides.7z/b.fit"),
        "{:?}",
        walked.iter().map(summary).collect::<Vec<_>>()
    );
}

/// Scenario: a zip whose LZMA member declares a 512 MiB dictionary.
///
/// Expected behaviour: the member is one failed entry naming the limit, and it
/// is never inflated.
#[test]
fn a_zip_lzma_member_whose_dictionary_is_past_the_window_is_refused() {
    let zip = zip_with_lzma_member("notes.txt", b"notes\n", 0x2000_0000);

    assert_refused_past_the_window(&walk_one("notes.zip", &zip));
}

/// Scenario: a zip whose xz member declares a 512 MiB dictionary.
///
/// Expected behaviour: the member is one failed entry naming the limit, and it
/// is never inflated.
#[test]
fn a_zip_xz_member_whose_dictionary_is_past_the_window_is_refused() {
    let zip = zip_with_xz_member("notes.txt", b"notes\n", 34);

    assert_refused_past_the_window(&walk_one("notes.zip", &zip));
}

/// Scenario: a zip whose xz member declares a dictionary within the window.
///
/// Expected behaviour: the member inflates.
#[test]
fn a_zip_xz_member_within_the_window_inflates() {
    let ride = recorded_ride();
    let zip = zip_with_xz_member("ride.fit", &ride, 20);

    let walked = walk_one("ride.zip", &zip);
    assert!(
        matches!(walked.as_slice(), [(_, Entry::Fit { bytes: Ok(bytes), .. })] if **bytes == *ride),
        "{:?}",
        walked.iter().map(summary).collect::<Vec<_>>()
    );
}

/// Scenario: a 7z whose solid block holds a text file ahead of a ride, with
/// both within the window.
///
/// Expected behaviour: the text file is passed over, read through to reach the
/// ride, and the ride is read whole.
#[test]
fn a_seven_zip_skips_a_file_it_does_not_read_to_reach_the_ride_after_it() {
    let ride = recorded_ride();
    let bytes = seven_of(
        &[("notes.txt", b"notes\n"), ("ride.fit", &ride)],
        sevenz_rust2::EncoderMethod::LZMA2,
    );

    let walked = walk_one("rides.7z", &bytes);
    assert!(
        matches!(
            walked.as_slice(),
            [
                (_, Entry::Skipped { name: skipped }),
                (_, Entry::Fit { bytes: Ok(read), .. }),
            ] if skipped == "rides.7z/notes.txt" && **read == *ride
        ),
        "{:?}",
        walked.iter().map(summary).collect::<Vec<_>>()
    );
}

fn xz_of(bytes: &[u8]) -> Vec<u8> {
    let mut writer =
        lzma_rust2::XzWriter::new(Vec::new(), lzma_rust2::XzOptions::with_preset(0)).unwrap();
    writer.write_all(bytes).unwrap();
    writer.finish().unwrap()
}

fn bzip2_of(bytes: &[u8]) -> Vec<u8> {
    let mut encoder = bzip2::write::BzEncoder::new(Vec::new(), bzip2::Compression::fast());
    encoder.write_all(bytes).unwrap();
    encoder.finish().unwrap()
}

/// Scenario: a file is handed to the app under a name that may or may not say
/// what it is: a `.tgz`, a `.tar.xz`, a 7z, a ride with no extension or an
/// empty name, a zip saved as `.bin`, a gzipped FIT named `.fit`, a GPX and a
/// TCX with no extension, and files that are no ride at all.
///
/// Expected behaviour: a file the walk reads keeps its own name when the name
/// says what its bytes are, and gains the suffix of what the bytes are when it
/// does not. Walked under that name, each yields its one ride. A file that is
/// nothing the walk reads has no name to stage under.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_handed_over_file_is_staged_under_a_name_the_walk_opens() {
    let ride = recorded_ride();
    let tar = tar_of(&[("ride.fit", &ride)]);
    let cases: Vec<(&str, Vec<u8>, Option<&str>)> = vec![
        ("week.tgz", gzip(&tar), Some("week.tgz")),
        ("Week.TAR.GZ", gzip(&tar), Some("Week.TAR.GZ")),
        ("week.tar.xz", xz_of(&tar), Some("week.tar.xz")),
        ("week.tbz2", bzip2_of(&tar), Some("week.tbz2")),
        (
            "week.7z",
            seven_of(&[("ride.fit", &ride)], sevenz_rust2::EncoderMethod::LZMA2),
            Some("week.7z"),
        ),
        ("ride", ride.clone(), Some("ride.fit")),
        ("", ride.clone(), Some("activity.fit")),
        (
            "week.bin",
            zip_of(&[("ride.fit", &ride)]),
            Some("week.bin.zip"),
        ),
        ("ride.fit", gzip(&ride), Some("ride.fit.gz")),
        ("track", GPX.as_bytes().to_vec(), Some("track.gpx")),
        ("lap", TCX.as_bytes().to_vec(), Some("lap.tcx")),
        ("notes.txt", b"not a ride".to_vec(), None),
        ("settings.veloq", b"{\"version\":1}".to_vec(), None),
    ];
    for (name, bytes, expected) in cases {
        let staged = walk::staged_name(name, &bytes);
        assert_eq!(staged.as_deref(), expected, "{name:?}");
        let Some(staged) = staged else { continue };
        let dir = tempfile::TempDir::new().unwrap();
        write(dir.path(), &staged, &bytes);
        let rides: Vec<String> = entries(dir.path(), 0)
            .iter()
            .filter(|(_, entry)| !matches!(entry, Entry::Skipped { .. }))
            .map(summary)
            .collect();
        assert_eq!(rides.len(), 1, "{name:?} staged as {staged}: {rides:?}");
        assert!(
            rides[0].ends_with("true"),
            "{name:?} staged as {staged}: {rides:?}"
        );
    }
}

/// Scenario: a 7z whose LZMA2 content declares a 256 MiB dictionary over 400 MiB
/// of output, then the same with a 512 MiB dictionary.
///
/// Expected behaviour: the 256 MiB archive is not refused for its window, since
/// 7-Zip writes such dictionaries; the 512 MiB one is refused naming the limit.
#[test]
fn a_seven_zip_with_a_256_mib_dictionary_is_not_refused_for_its_window() {
    for (prop, refused) in [(0x20u8, false), (0x22u8, true)] {
        let mut bytes = seven_of(
            &[("notes.txt", b"notes\n")],
            sevenz_rust2::EncoderMethod::LZMA2,
        );
        declare(&mut bytes, &[0x21, 0x21, 0x01], 3, &[prop]);
        declare_unpack_size(&mut bytes, &[0x21, 0x21, 0x01], 4, 400 << 20);
        let walked = walk_one("notes.7z", &bytes);
        let window_refusal = matches!(
            walked.as_slice(),
            [(_, Entry::Fit { bytes: Err(reason), .. })] if reason.detail.contains("limit")
        );
        assert_eq!(window_refusal, refused, "{walked:?}");
    }
}

/// Scenario: a 7z of two files in separate blocks, walked by a visitor that
/// breaks on its first entry.
///
/// Expected behaviour: the visitor is called once and the walk returns Break, so
/// no later block is opened.
#[test]
fn a_seven_zip_walk_stops_at_the_first_break() {
    let ride = recorded_ride();
    let bytes = seven_of(
        &[("a.fit", &ride), ("b.fit", &ride)],
        sevenz_rust2::EncoderMethod::LZMA2,
    );
    let folder = tempfile::tempdir().unwrap();
    write(folder.path(), "two.7z", &bytes);
    let mut calls = 0;
    let walked = walk::walk(folder.path(), 0, &mut |_, _| {
        calls += 1;
        ControlFlow::Break(())
    });
    assert!(walked.expect("the walk reads the folder").is_break());
    assert_eq!(calls, 1);
}

/// A TCX of two laps, each of `time` seconds, 1,000 m and 60 kcal, with its
/// trackpoints at the given seconds from the first lap's start.
fn tcx_of_laps(time: u32, trackpoints: &[(u32, u32)]) -> String {
    let lap = |start: &str| {
        format!(
            "<Lap StartTime=\"{start}\"><TotalTimeSeconds>{time}</TotalTimeSeconds>\
             <DistanceMeters>1000</DistanceMeters><MaximumSpeed>5.5</MaximumSpeed>\
             <Calories>60</Calories>\
             <AverageHeartRateBpm><Value>140</Value></AverageHeartRateBpm>\
             <MaximumHeartRateBpm><Value>165</Value></MaximumHeartRateBpm>\
             <Cadence>85</Cadence>{{track}}</Lap>"
        )
    };
    let points: String = trackpoints
        .iter()
        .map(|(second, metres)| {
            format!(
                "<Trackpoint><Time>2024-05-03T08:{:02}:{:02}Z</Time>\
                 <DistanceMeters>{metres}</DistanceMeters></Trackpoint>",
                second / 60,
                second % 60
            )
        })
        .collect();
    let track = if points.is_empty() {
        String::new()
    } else {
        format!("<Track>{points}</Track>")
    };
    let second = format!("2024-05-03T08:{:02}:{:02}Z", time / 60, time % 60);
    format!(
        "<?xml version=\"1.0\"?><TrainingCenterDatabase \
         xmlns=\"http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2\">\
         <Activities><Activity Sport=\"Running\">{}{}</Activity></Activities>\
         </TrainingCenterDatabase>",
        lap("2024-05-03T08:00:00Z").replace("{track}", &track),
        lap(&second).replace("{track}", "")
    )
}

/// Scenario: a TCX of two laps, each 300 s, 1,000 m and 60 kcal, with
/// trackpoints across both.
///
/// Expected behaviour: both laps are read with their time, distance, speed,
/// heart rate and cadence, and the calories of the laps add up.
#[test]
fn a_tcx_keeps_its_laps_and_sums_their_calories() {
    let points = [(0, 0), (150, 500), (300, 1000), (450, 1500), (600, 2000)];
    let (ride, _) = veloq_import::read_text_ride(tcx_of_laps(300, &points).as_bytes())
        .expect("a TCX is a text ride")
        .expect("the TCX decodes");
    assert_eq!(ride.laps.len(), 2);
    assert_eq!(ride.laps[0].start_unix, 1_714_723_200);
    assert_eq!(ride.laps[1].start_unix, 1_714_723_500);
    assert_eq!(ride.laps[0].timer_secs, Some(300.0));
    assert_eq!(ride.laps[0].distance, Some(1000.0));
    assert_eq!(ride.laps[0].max_speed, Some(5.5));
    assert_eq!(ride.laps[0].avg_heart_rate, Some(140.0));
    assert_eq!(ride.laps[0].max_heart_rate, Some(165.0));
    assert_eq!(ride.laps[0].avg_cadence, Some(85.0));
    assert_eq!(ride.totals.calories, Some(120.0));
}

/// Scenario: two laps of 300 s whose trackpoints span 900 s.
///
/// Expected behaviour: the timers add to less than the elapsed span, which
/// shows the timer paused, so they are the moving time.
#[test]
fn lap_timers_shorter_than_the_elapsed_span_are_the_moving_time() {
    let points = [(0, 0), (300, 1000), (600, 1000), (900, 2000)];
    let (ride, _) = veloq_import::read_text_ride(tcx_of_laps(300, &points).as_bytes())
        .expect("a TCX is a text ride")
        .expect("the TCX decodes");
    assert_eq!(ride.totals.elapsed_secs, Some(900.0));
    assert_eq!(ride.totals.moving_secs, Some(600.0));
}

/// Scenario: a treadmill or pool session saved as laps with a time and a
/// distance and no track.
///
/// Expected behaviour: the activity is built from the laps, with the first
/// lap's start, the summed time and the summed distance.
#[test]
fn a_tcx_of_laps_with_no_trackpoints_is_built_from_the_laps() {
    let (ride, format) = veloq_import::read_text_ride(tcx_of_laps(300, &[]).as_bytes())
        .expect("a TCX is a text ride")
        .expect("laps alone are a recording");
    assert_eq!(format, "tcx");
    assert_eq!(ride.start_unix, 1_714_723_200);
    assert_eq!(ride.sport, Some(1));
    assert!(ride.samples.is_empty());
    assert_eq!(ride.laps.len(), 2);
    assert_eq!(ride.totals.distance, Some(2000.0));
    assert_eq!(ride.totals.moving_secs, Some(600.0));
    assert_eq!(ride.totals.calories, Some(120.0));
}

/// Scenario: a TCX with an Activity and a Lap that holds no time, no distance
/// and no track.
///
/// Expected behaviour: it is still a failure, as a document with no points is.
#[test]
fn a_lap_with_nothing_in_it_is_not_a_recording() {
    let empty = br#"<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Biking"><Lap StartTime="2024-05-03T08:00:00Z"></Lap></Activity></Activities></TrainingCenterDatabase>"#;
    let refused = veloq_import::read_text_ride(empty)
        .expect("a TCX is a text ride")
        .expect_err("an empty lap is no recording");
    assert!(matches!(refused, TextFault::Failed(_)), "{refused:?}");
}

fn gpx_of(name: &str, times: &[&str]) -> String {
    let points: String = times
        .iter()
        .enumerate()
        .map(|(i, time)| {
            format!(
                "<trkpt lat=\"46.{i}\" lon=\"7.0\"><time>{time}</time></trkpt>",
                i = 5000 + i * 10
            )
        })
        .collect();
    format!(
        "<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?><gpx version=\"1.1\"><trk><name>{name}</name><trkseg>{points}</trkseg></trk></gpx>"
    )
}

/// Scenario: a TCX course whose trackpoints each carry a time, as the schema
/// requires, saved from a route planner.
///
/// Expected behaviour: it is refused as no recording, since a course is a plan
/// and not something the athlete did.
#[test]
fn a_tcx_course_with_timed_trackpoints_is_refused_as_no_recording() {
    let course = tcx_of(
        "<Courses><Course><Name>Loop</Name><Lap><TotalTimeSeconds>60</TotalTimeSeconds><DistanceMeters>400</DistanceMeters></Lap><Track>\
         <Trackpoint><Time>2010-01-01T00:00:00Z</Time><Position><LatitudeDegrees>47.0</LatitudeDegrees><LongitudeDegrees>8.0</LongitudeDegrees></Position><DistanceMeters>0</DistanceMeters></Trackpoint>\
         <Trackpoint><Time>2010-01-01T00:01:00Z</Time><Position><LatitudeDegrees>47.001</LatitudeDegrees><LongitudeDegrees>8.0</LongitudeDegrees></Position><DistanceMeters>400</DistanceMeters></Trackpoint>\
         </Track></Course></Courses>",
    );
    let refused = veloq_import::read_text_ride(course.as_bytes())
        .expect("a TCX is a text ride")
        .expect_err("a course is not a recording");
    assert_eq!(refused, TextFault::NoRecording { format: "tcx" });
}

/// Scenario: a GPX from an older program whose times carry no zone, then one
/// whose times are not dates at all.
///
/// Expected behaviour: the first is an activity of 20 s read as UTC; the
/// second fails as unreadable, never as a planned route.
#[test]
fn times_with_no_zone_are_read_as_utc_and_unreadable_times_fail() {
    let zoneless = gpx_of(
        "Ride",
        &[
            "2015-06-01T07:00:00",
            "2015-06-01T07:00:10",
            "2015-06-01T07:00:20",
        ],
    );
    let (ride, _) = veloq_import::read_text_ride(zoneless.as_bytes())
        .expect("a GPX is a text ride")
        .expect("zoneless times decode");
    assert_eq!(ride.start_unix, 1_433_142_000);
    assert_eq!(ride.utc_offset_secs, None);
    assert_eq!(ride.totals.elapsed_secs, Some(20.0));

    let bare_offset = gpx_of(
        "Ride",
        &["2015-06-01T09:00:00+0200", "2015-06-01T09:00:10+0200"],
    );
    let (ride, _) = veloq_import::read_text_ride(bare_offset.as_bytes())
        .expect("a GPX is a text ride")
        .expect("an offset with no colon decodes");
    assert_eq!(ride.start_unix, 1_433_142_000);
    assert_eq!(ride.utc_offset_secs, Some(7_200));

    let unreadable = gpx_of("Ride", &["yesterday", "today"]);
    let fault = veloq_import::read_text_ride(unreadable.as_bytes())
        .expect("a GPX is a text ride")
        .expect_err("times that read as nothing are not a recording");
    assert!(matches!(fault, TextFault::Failed(_)), "{fault:?}");
}

/// Scenario: a GPX declared ISO-8859-1 with the byte 0xE8 in its name, the same
/// document in UTF-16 in both byte orders, and one declared windows-1252.
///
/// Expected behaviour: each decodes to the activity the UTF-8 file gives.
#[test]
fn a_gpx_in_another_encoding_decodes_as_the_utf8_one_does() {
    let times = ["2015-06-01T07:00:00Z", "2015-06-01T07:00:10Z"];
    let text = gpx_of("Gen\u{e8}ve", &times);
    let utf8 = text.replace("ISO-8859-1", "UTF-8");
    let (expected, _) = veloq_import::read_text_ride(utf8.as_bytes())
        .expect("a GPX is a text ride")
        .expect("the UTF-8 file decodes");

    let latin1: Vec<u8> = text.chars().map(|c| c as u8).collect();
    assert!(latin1.contains(&0xE8));
    let windows: Vec<u8> = text
        .replace("ISO-8859-1", "windows-1252")
        .chars()
        .map(|c| c as u8)
        .collect();
    let utf16 = |little: bool| {
        let mut bytes = if little {
            vec![0xFF, 0xFE]
        } else {
            vec![0xFE, 0xFF]
        };
        for unit in utf8.encode_utf16() {
            bytes.extend(if little {
                unit.to_le_bytes()
            } else {
                unit.to_be_bytes()
            });
        }
        bytes
    };
    for (what, file) in [
        ("iso-8859-1", latin1),
        ("windows-1252", windows),
        ("utf-16le", utf16(true)),
        ("utf-16be", utf16(false)),
    ] {
        let (ride, format) = veloq_import::read_text_ride(&file)
            .unwrap_or_else(|| panic!("{what} is a text ride"))
            .unwrap_or_else(|e| panic!("{what} decodes: {e}"));
        assert_eq!(format, "gpx", "{what}");
        assert_eq!(ride, expected, "{what}");
        assert!(veloq_import::walk::has_xml_ride_root(&file), "{what}");
    }
}
