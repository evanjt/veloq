//! A ride read from a GPX or TCX file, in the shape a decoded FIT has.
//!
//! Both formats are a list of timed points, each with a position and, where
//! the recording carried them, elevation, heart rate, cadence and power. This
//! module owns the scan of the XML and the activity built from the points, so
//! the two readers differ only in the names they look for.
//!
//! A point with no time cannot be placed in the ride and is dropped; a file
//! none of whose points has a time has no start and is refused, as a FIT with
//! no date is.

use crate::TextFault;
use crate::fit::{
    FitActivity, FitSample, FitTotals, ascent, average_cadence, mean, moving_seconds,
};
use quick_xml::events::{BytesStart, Event};
use quick_xml::reader::Reader;

/// One timed point of a track, as the file wrote it.
#[derive(Debug, Default, Clone)]
pub(crate) struct Point {
    /// Unix seconds, and the offset from UTC the time was written with.
    pub time: Option<(i64, i64)>,
    /// Whether the point wrote a time element at all, readable or not.
    pub time_written: bool,
    pub position: Option<(f64, f64)>,
    pub altitude: Option<f64>,
    pub distance: Option<f64>,
    pub heart_rate: Option<f64>,
    pub cadence: Option<f64>,
    pub power: Option<f64>,
    pub speed: Option<f64>,
}

/// What a scan hands the format's reader for each element.
pub(crate) enum Item<'a> {
    Start(&'a BytesStart<'a>),
    Text(&'a str),
    End,
}

/// The local name of an element, without its namespace prefix.
pub(crate) fn local(start: &BytesStart<'_>) -> String {
    start.local_name().into_inner().to_owned()
}

/// An attribute's value by local name.
pub(crate) fn attribute(start: &BytesStart<'_>, name: &str) -> Option<String> {
    start.attributes().flatten().find_map(|a| {
        (a.key.local_name().into_inner() == name)
            .then(|| {
                a.normalized_value(quick_xml::XmlVersion::Implicit1_0)
                    .ok()
                    .map(|v| v.into_owned())
            })
            .flatten()
    })
}

/// The text of an XML ride file as UTF-8, whatever it was saved in: by its byte
/// order mark first, else by the encoding its declaration names. UTF-16 in
/// either byte order, ISO-8859-1 and windows-1252 are read; a byte that does
/// not decode becomes a replacement character, so one stray byte in a name
/// does not refuse the file. Bytes already in UTF-8 are handed back as they
/// are when valid.
pub(crate) fn utf8_text(bytes: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    use std::borrow::Cow;
    let utf16 = |body: &[u8], little: bool| -> Cow<'static, [u8]> {
        let units = body.chunks_exact(2).map(|pair| {
            if little {
                u16::from_le_bytes([pair[0], pair[1]])
            } else {
                u16::from_be_bytes([pair[0], pair[1]])
            }
        });
        Cow::Owned(
            char::decode_utf16(units)
                .map(|c| c.unwrap_or(char::REPLACEMENT_CHARACTER))
                .collect::<String>()
                .into_bytes(),
        )
    };
    if let Some(body) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return utf16(body, true);
    }
    if let Some(body) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        return utf16(body, false);
    }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    let declared = declared_encoding(bytes);
    let single_byte = |windows: bool| -> Cow<'static, [u8]> {
        Cow::Owned(
            bytes
                .iter()
                .map(|&b| match b {
                    0x80..=0x9F if windows => windows_1252(b),
                    _ => char::from(b),
                })
                .collect::<String>()
                .into_bytes(),
        )
    };
    match declared.as_deref() {
        Some("iso-8859-1" | "iso8859-1" | "latin1" | "latin-1" | "l1") => single_byte(false),
        Some("windows-1252" | "cp1252" | "iso-8859-15") => single_byte(true),
        _ => match String::from_utf8_lossy(bytes) {
            Cow::Borrowed(_) => Cow::Borrowed(bytes),
            Cow::Owned(text) => Cow::Owned(text.into_bytes()),
        },
    }
}

/// The encoding an XML declaration names, lowercase, from the head of an
/// ASCII-compatible document.
fn declared_encoding(bytes: &[u8]) -> Option<String> {
    let head = &bytes[..bytes.len().min(256)];
    let end = head.windows(2).position(|w| w == b"?>")?;
    let declaration = String::from_utf8_lossy(&head[..end]).to_ascii_lowercase();
    let after = &declaration[declaration.find("encoding")? + "encoding".len()..];
    let after = after.trim_start().strip_prefix('=')?.trim_start();
    let quote = after.chars().next().filter(|c| matches!(c, '"' | '\''))?;
    let value = &after[1..];
    Some(value[..value.find(quote)?].trim().to_string())
}

/// The character windows-1252 gives a byte in 0x80 to 0x9F, where it differs
/// from ISO-8859-1; the five bytes it leaves unassigned read as themselves.
fn windows_1252(byte: u8) -> char {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž',
        '\u{8F}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}',
        'ž', 'Ÿ',
    ];
    HIGH[usize::from(byte - 0x80)]
}

/// The most elements one document may hold open at once. A ride file nests a
/// dozen levels; the stack costs a string for each.
pub(crate) const MAX_DEPTH: usize = 256;

/// Walk the document, calling `visit` with the open elements' local names
/// (the current one last) and each start, text and end. The text of an element
/// arrives trimmed and only when it is not empty.
pub(crate) fn scan(bytes: &[u8], mut visit: impl FnMut(&[String], Item<'_>)) -> Result<(), String> {
    crate::fit::note_decode();
    let text = utf8_text(bytes);
    let mut reader = Reader::from_reader(&text[..]);
    reader.config_mut().trim_text(true);
    let mut stack: Vec<String> = Vec::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(_)) if stack.len() >= MAX_DEPTH => {
                return Err(format!("the XML nests deeper than {MAX_DEPTH} elements"));
            }
            Ok(Event::Start(start)) => {
                stack.push(local(&start));
                visit(&stack, Item::Start(&start));
            }
            Ok(Event::Empty(start)) => {
                stack.push(local(&start));
                visit(&stack, Item::Start(&start));
                visit(&stack, Item::End);
                stack.pop();
            }
            Ok(Event::Text(text)) => {
                let text: &str = &text;
                if !text.is_empty() {
                    visit(&stack, Item::Text(text));
                }
            }
            Ok(Event::End(_)) => {
                visit(&stack, Item::End);
                stack.pop();
            }
            Ok(Event::Eof) => return Ok(()),
            Ok(_) => {}
            Err(e) => {
                return Err(format!(
                    "the XML did not parse at byte {}: {e}",
                    reader.buffer_position()
                ));
            }
        }
    }
}

/// An XML dateTime as Unix seconds and the offset it was written with. A time
/// with no zone is read as UTC with offset 0, as the export index reader reads
/// a start with none, and an offset may be written with or without its colon.
pub(crate) fn parse_time(text: &str) -> Option<(i64, i64)> {
    let text = text.trim();
    if let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(text)
        .or_else(|_| chrono::DateTime::parse_from_str(text, "%Y-%m-%dT%H:%M:%S%.f%z"))
    {
        return Some((
            parsed.timestamp(),
            i64::from(parsed.offset().local_minus_utc()),
        ));
    }
    let naive = chrono::NaiveDateTime::parse_from_str(text, "%Y-%m-%dT%H:%M:%S%.f").ok()?;
    Some((naive.and_utc().timestamp(), 0))
}

/// A finite number from text.
pub(crate) fn number(text: &str) -> Option<f64> {
    text.trim().parse::<f64>().ok().filter(|v| v.is_finite())
}

/// The great-circle metres between two fixes, as the engine measures every
/// track.
fn haversine(a: (f64, f64), b: (f64, f64)) -> f64 {
    let point = |(latitude, longitude)| tracematch::GpsPoint {
        latitude,
        longitude,
        elevation: None,
    };
    tracematch::geo_utils::haversine_distance(&point(a), &point(b))
}

fn valid_fix(lat: f64, lon: f64) -> bool {
    (-90.0..=90.0).contains(&lat)
        && (-180.0..=180.0).contains(&lon)
        && !crate::fit::is_placeholder_fix(lat, lon)
}

/// Whether a start time can be a ride's: not before 1970, which is what an
/// unset clock writes, and not past tomorrow, which leaves room for a clock
/// and a time zone ahead of this one.
pub(crate) fn plausible_start(start_unix: i64) -> bool {
    let now = chrono::Utc::now().timestamp();
    (0..=now + 2 * 86_400).contains(&start_unix)
}

/// Build the activity from the points of the file, in file order.
///
/// `sport` is the profile's Sport number when the file names one. Distance is
/// the file's own cumulative figure when any sample carries one, else the
/// sum of the great-circle steps between fixes. Moving time is measured from
/// the samples; a TCX reader then applies its lap timers, and a GPX has none.
///
/// `format` names the document the points came from, for the refusal of a
/// document whose points carry no time.
pub(crate) fn activity(
    points: Vec<Point>,
    sport: Option<u8>,
    format: &'static str,
) -> Result<FitActivity, TextFault> {
    let timed: Vec<&Point> = points.iter().filter(|p| p.time.is_some()).collect();
    let (Some(first), Some(last)) = (timed.first(), timed.last()) else {
        // Times that were written and none of which read are a file this
        // reader cannot place, not a route that never had times.
        if points.iter().any(|p| p.time_written) {
            return Err(TextFault::Failed(
                "the file's times could not be read as dates".to_string(),
            ));
        }
        return Err(TextFault::NoRecording { format });
    };
    let (start_unix, offset) = first.time.unwrap_or_default();
    let end_unix = last.time.map_or(start_unix, |t| t.0);
    if !plausible_start(start_unix) {
        return Err(TextFault::Failed(
            "the file's first point is dated outside 1970 to now, so it is not a recording of a ride"
                .to_string(),
        ));
    }
    if end_unix < start_unix {
        return Err(TextFault::Failed(
            "the file's points run backwards in time".to_string(),
        ));
    }
    // The file's cumulative distance stands whenever any timed point carries
    // one; a point without it keeps none, and the sum between fixes never
    // fills it, so the two are not mixed in one series.
    let from_file = timed.iter().any(|p| p.distance.is_some());
    // With no fix there is nothing to walk, and a series of zeros would pass
    // for a recording that never moved.
    let routed = timed
        .iter()
        .any(|p| p.position.is_some_and(|(lat, lon)| valid_fix(lat, lon)));

    let mut samples = Vec::with_capacity(timed.len());
    let mut walked = 0.0;
    let mut previous: Option<(f64, f64)> = None;
    for point in &timed {
        let position = point.position.filter(|(lat, lon)| valid_fix(*lat, *lon));
        if let (Some(from), Some(to)) = (previous, position) {
            walked += haversine(from, to);
        }
        previous = position.or(previous);
        samples.push(FitSample {
            timestamp: point.time.map_or(start_unix, |t| t.0),
            position,
            altitude: point.altitude,
            heart_rate: point.heart_rate.filter(|v| *v > 0.0),
            cadence: point.cadence,
            distance: if from_file {
                point.distance
            } else {
                routed.then_some(walked)
            },
            speed: point.speed,
            power: point.power,
            temperature: None,
        });
    }

    let elapsed = (end_unix - start_unix) as f64;
    let distance = samples
        .iter()
        .rev()
        .find_map(|s| s.distance)
        .filter(|d| *d > 0.0);
    let heart = || samples.iter().filter_map(|s| s.heart_rate);
    let power = || samples.iter().filter_map(|s| s.power);
    let totals = FitTotals {
        moving_secs: moving_seconds(&samples, sport),
        elapsed_secs: Some(elapsed),
        distance,
        ascent: ascent(&samples),
        max_heart_rate: heart().reduce(f64::max),
        avg_heart_rate: mean(heart()),
        avg_cadence: average_cadence(&samples),
        max_power: power().reduce(f64::max),
        avg_power: mean(power()),
        ..FitTotals::default()
    };
    Ok(FitActivity {
        start_unix,
        utc_offset_secs: (offset != 0).then_some(offset),
        sport,
        samples,
        totals,
        ..FitActivity::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fix(second: i64, lat: f64, lon: f64) -> Point {
        Point {
            time: Some((1_700_000_000 + second, 0)),
            position: Some((lat, lon)),
            ..Point::default()
        }
    }

    #[test]
    fn a_track_dated_in_year_9999_or_year_one_is_refused() {
        for at in [253_402_214_400_i64, -62_135_596_800] {
            let points = (0..5)
                .map(|i| Point {
                    time: Some((at + i, 0)),
                    ..fix(i, 46.5, 6.5)
                })
                .collect();
            assert!(matches!(
                activity(points, None, "GPX"),
                Err(TextFault::Failed(_))
            ));
        }
    }

    #[test]
    fn a_ten_minute_stop_inside_an_hour_is_not_moving_time() {
        // 3 m/s for 25 minutes, 10 minutes still, 3 m/s for 25 minutes.
        let step = 0.0000270;
        let mut points = Vec::new();
        let mut lat = 46.5;
        for second in (0..=3600).step_by(10) {
            let stopped = (1500..2100).contains(&second);
            if !stopped && second > 0 {
                lat += step * 10.0;
            }
            points.push(fix(second, lat, 6.5));
        }
        let ride = activity(points, None, "GPX").expect("ride");
        let moving = ride.totals.moving_secs.expect("measured");
        assert_eq!(ride.totals.elapsed_secs, Some(3600.0));
        assert!((moving - 3000.0).abs() <= 20.0, "{moving}");
    }

    #[test]
    fn altitude_jitter_on_a_steady_climb_is_not_summed_step_by_step() {
        let points = (0..226)
            .map(|i| Point {
                altitude: Some(i as f64 * (10.0 / 225.0) + if i % 2 == 0 { 1.5 } else { -1.5 }),
                ..fix(i, 46.5 + i as f64 * 0.00001, 6.5)
            })
            .collect();
        let ride = activity(points, None, "GPX").expect("ride");
        let ascent = ride.totals.ascent.expect("altitude present");
        assert!((ascent - 10.0).abs() <= 1.0, "{ascent}");
    }

    #[test]
    fn a_track_with_no_altitude_has_no_ascent() {
        let points = (0..5).map(|i| fix(i, 46.5, 6.5)).collect();
        let ride = activity(points, None, "GPX").expect("ride");
        assert_eq!(ride.totals.ascent, None);
    }

    #[test]
    fn a_coasting_zero_is_not_averaged_into_the_cadence() {
        // Pedalling at 90 for three points, coasting at 0 for the third.
        let points = [90.0, 90.0, 0.0, 90.0]
            .into_iter()
            .enumerate()
            .map(|(i, cadence)| Point {
                cadence: Some(cadence),
                ..fix(i as i64, 46.5, 6.5)
            })
            .collect();
        let ride = activity(points, None, "GPX").expect("ride");
        assert_eq!(ride.totals.avg_cadence, Some(90.0));
    }

    #[test]
    fn a_track_that_only_coasts_has_no_average_cadence() {
        let points = (0..4)
            .map(|i| Point {
                cadence: Some(0.0),
                ..fix(i, 46.5, 6.5)
            })
            .collect();
        let ride = activity(points, None, "GPX").expect("ride");
        assert_eq!(ride.totals.avg_cadence, None);
    }

    #[test]
    fn a_track_with_no_positions_has_no_moving_time() {
        let points = (0..5)
            .map(|i| Point {
                time: Some((1_700_000_000 + i * 10, 0)),
                ..Point::default()
            })
            .collect();
        let ride = activity(points, None, "GPX").expect("ride");
        assert_eq!(ride.totals.moving_secs, None);
    }

    #[test]
    fn walked_distance_is_the_sum_of_great_circle_steps() {
        let fixes = [(46.5191, 6.5668), (46.5200, 6.5700), (46.5230, 6.5741)];
        let points = fixes
            .iter()
            .enumerate()
            .map(|(i, (lat, lon))| fix(i as i64, *lat, *lon))
            .collect();
        let ride = activity(points, None, "gpx").expect("a timed track builds");
        let expected: f64 = fixes.windows(2).map(|w| haversine(w[0], w[1])).sum();
        let walked = ride
            .samples
            .last()
            .and_then(|s| s.distance)
            .expect("distance");
        assert_eq!(walked, expected);
    }

    #[test]
    fn haversine_matches_the_mean_earth_radius_arc() {
        let one_degree = haversine((0.0, 0.0), (0.0, 1.0));
        assert!((one_degree - 111_195.08).abs() < 0.5, "{one_degree}");
        assert_eq!(haversine((46.0, 6.0), (46.0, 6.0)), 0.0);
    }

    #[test]
    fn a_placeholder_fix_has_no_position_and_adds_no_distance() {
        let fixes = [
            (46.5, 6.5),
            (46.5, 6.501),
            (0.0, 0.0),
            (46.5, 6.502),
            (46.5, 6.503),
        ];
        let points = fixes
            .iter()
            .enumerate()
            .map(|(i, (lat, lon))| fix(i as i64, *lat, *lon))
            .collect();
        let ride = activity(points, None, "GPX").expect("ride");
        assert_eq!(ride.samples[2].position, None);
        let expected = haversine((46.5, 6.5), (46.5, 6.501))
            + haversine((46.5, 6.501), (46.5, 6.502))
            + haversine((46.5, 6.502), (46.5, 6.503));
        assert_eq!(ride.totals.distance, Some(expected));
    }

    #[test]
    fn one_point_without_a_distance_keeps_the_files_cumulative_distance() {
        let points = (0..100)
            .map(|i| Point {
                time: Some((1_700_000_000 + i, 0)),
                distance: (i != 50).then_some(i as f64 * 10.0),
                ..Point::default()
            })
            .collect();
        let ride = activity(points, None, "TCX").expect("ride");
        assert_eq!(ride.totals.distance, Some(990.0));
        assert_eq!(ride.samples[50].distance, None);
        assert_eq!(ride.samples[51].distance, Some(510.0));
    }

    #[test]
    fn a_time_with_no_zone_or_no_colon_in_its_offset_is_read() {
        assert_eq!(parse_time("2015-06-01T07:00:00"), Some((1_433_142_000, 0)));
        assert_eq!(
            parse_time("2015-06-01T07:00:00.5"),
            Some((1_433_142_000, 0))
        );
        assert_eq!(
            parse_time("2015-06-01T09:00:00+0200"),
            Some((1_433_142_000, 7_200))
        );
        assert_eq!(parse_time("2015-06-01T07:00:00Z"), Some((1_433_142_000, 0)));
        assert_eq!(parse_time("yesterday"), None);
    }

    #[test]
    fn text_in_other_encodings_comes_out_as_utf8() {
        let latin1 = b"<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?><n>Gen\xE8ve</n>";
        assert!(
            String::from_utf8(utf8_text(latin1).into_owned())
                .unwrap()
                .contains("Genève")
        );
        let cp1252 = b"<?xml version='1.0' encoding='windows-1252'?><n>\x80</n>";
        assert!(
            String::from_utf8(utf8_text(cp1252).into_owned())
                .unwrap()
                .contains('€')
        );
        let stray = b"<n>a\xFFb</n>";
        assert!(
            String::from_utf8(utf8_text(stray).into_owned())
                .unwrap()
                .contains('\u{FFFD}')
        );
        assert!(matches!(
            utf8_text(b"<n>plain</n>"),
            std::borrow::Cow::Borrowed(_)
        ));
    }

    /// Every start, text and end the scan hands the reader, as one line each.
    fn events(xml: &str) -> Result<Vec<String>, String> {
        let mut out = Vec::new();
        scan(xml.as_bytes(), |stack, item| {
            out.push(match item {
                Item::Start(start) => format!("start {}", local(start)),
                Item::Text(text) => format!("text {text}"),
                Item::End => format!("end {}", stack.last().map_or("", String::as_str)),
            });
        })?;
        Ok(out)
    }

    #[test]
    fn a_namespace_prefix_is_not_part_of_the_name_the_readers_match() {
        let seen = events(
            r#"<a:trk xmlns:a="urn:a"><gpxtpx:hr xmlns:gpxtpx="urn:g">140</gpxtpx:hr></a:trk>"#,
        )
        .expect("well formed");
        assert_eq!(
            seen,
            ["start trk", "start hr", "text 140", "end hr", "end trk",]
        );
    }

    #[test]
    fn an_empty_element_is_a_start_then_an_end() {
        let seen = events("<a><b/></a>").expect("well formed");
        assert_eq!(seen, ["start a", "start b", "end b", "end a"]);
    }

    #[test]
    fn text_arrives_trimmed_and_blank_text_is_not_delivered() {
        let seen = events("<t>\n  2024-01-02T03:04:05Z  \n</t><u>  \n </u>").expect("well formed");
        assert_eq!(
            seen,
            [
                "start t",
                "text 2024-01-02T03:04:05Z",
                "end t",
                "start u",
                "end u",
            ]
        );
    }

    #[test]
    fn an_attribute_is_found_by_its_local_name_whatever_the_prefix() {
        let mut found = Vec::new();
        scan(
            br#"<trkpt lat="46.5" ext:lon="6.6" ext:missing="x"/>"#,
            |_, item| {
                if let Item::Start(start) = item {
                    found.push((
                        attribute(start, "lat"),
                        attribute(start, "lon"),
                        attribute(start, "absent"),
                    ));
                }
            },
        )
        .expect("well formed");
        assert_eq!(
            found,
            [(Some("46.5".to_string()), Some("6.6".to_string()), None)]
        );
    }

    #[test]
    fn an_attribute_value_has_its_entities_and_whitespace_resolved() {
        let mut value = None;
        scan(
            br#"<Activity Sport="Run&amp;Walk" tab="a	b"/>"#,
            |_, item| {
                if let Item::Start(start) = item {
                    value = attribute(start, "Sport").zip(attribute(start, "tab"));
                }
            },
        )
        .expect("well formed");
        assert_eq!(value, Some(("Run&Walk".to_string(), "a b".to_string())));
    }

    #[test]
    fn a_document_that_does_not_parse_is_refused_with_the_byte_it_failed_at() {
        let error = events("<a><b></a>").expect_err("mismatched end tag");
        assert!(
            error.starts_with("the XML did not parse at byte "),
            "{error}"
        );
    }

    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    #[test]
    fn nesting_past_the_cap_is_refused() {
        let nested = |depth: usize| "<a>".repeat(depth) + &"</a>".repeat(depth);
        assert!(scan(nested(MAX_DEPTH).as_bytes(), |_, _| {}).is_ok());
        let err = scan(nested(MAX_DEPTH + 1).as_bytes(), |_, _| {}).unwrap_err();
        assert!(err.contains("nests deeper"), "{err}");
    }
}
