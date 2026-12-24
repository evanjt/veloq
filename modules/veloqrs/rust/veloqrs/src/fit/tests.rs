use super::*;
use crate::fit::write::{BASE_ENUM, BASE_UINT16, MESG_FILE_ID, definition, wrap};

/// A file holding only a `file_id` of `kind`, with the fields `fields` (a
/// number, size and base type each) before the type when `lead` is set.
pub(crate) fn file_of_type(kind: u8, lead: bool) -> Vec<u8> {
    let mut data = Vec::new();
    if lead {
        definition(
            &mut data,
            0,
            MESG_FILE_ID,
            &[(1, 2, BASE_UINT16), (0, 1, BASE_ENUM)],
        );
        data.push(0);
        data.extend_from_slice(&255u16.to_le_bytes());
    } else {
        definition(&mut data, 0, MESG_FILE_ID, &[(0, 1, BASE_ENUM)]);
        data.push(0);
    }
    data.push(kind);
    wrap(data)
}

/// Scenario: files open with a `file_id` naming what they are.
///
/// Expected behaviour: the type is read from the first message wherever the
/// type field sits in it; a file with no readable `file_id` has none.
#[test]
fn the_file_id_type_is_read_from_the_first_message() {
    assert_eq!(file_type(&file_of_type(4, false)), Some(4));
    assert_eq!(file_type(&file_of_type(32, true)), Some(32));
    assert_eq!(file_type(&file_of_type(6, false)), Some(6));
    let mut ride = crate::fit::synthetic::outdoor_ride();
    assert_eq!(file_type(&ride.to_fit()), None, "no file_id");
    ride.serial = Some(7);
    assert_eq!(file_type(&ride.to_fit()), Some(4));
    assert_eq!(file_type(&[]), None);
    assert_eq!(file_type(&[14, 0x20, 0, 0]), None);
    assert_eq!(file_type(&file_of_type(6, false)[..16]), None);
    assert_eq!(file_type(&[0xAB; 64]), None);
}

/// Scenario: a watch writes its monitoring and metrics files with a message of
/// another kind ahead of the `file_id`.
///
/// Expected behaviour: the type is read from the `file_id` past the leading
/// messages.
#[test]
fn the_file_id_type_is_read_past_leading_messages() {
    use veloq_import::testkit::led_fit;
    assert_eq!(file_type(&led_fit(105, 32)), Some(32));
    assert_eq!(file_type(&led_fit(324, 9)), Some(9));
    assert_eq!(file_type(&led_fit(105, 4)), Some(4));
}

/// Scenario: a file declares a developer field in a `field_description`
/// message, as running-power and trainer-app files do.
///
/// Expected behaviour: the file decodes, with the developer field's
/// message among the records, rather than failing as a whole.
#[test]
fn a_file_declaring_a_developer_field_decodes() {
    // The FIT SDK's developer data sample, held inline because no .fit file is tracked.
    let bytes: &[u8] = &[
        0x0e, 0x20, 0x68, 0x06, 0xa2, 0x00, 0x00, 0x00, 0x2e, 0x46, 0x49, 0x54, 0xbe, 0xd0, 0x40,
        0x00, 0x01, 0x00, 0x00, 0x04, 0x01, 0x02, 0x84, 0x00, 0x01, 0x00, 0x02, 0x02, 0x84, 0x03,
        0x04, 0x8c, 0x00, 0x00, 0x0f, 0x04, 0x23, 0x29, 0x00, 0x00, 0x06, 0xa5, 0x40, 0x00, 0x01,
        0x00, 0xcf, 0x02, 0x01, 0x10, 0x0d, 0x03, 0x01, 0x02, 0x00, 0x01, 0x01, 0x02, 0x03, 0x05,
        0x08, 0x0d, 0x15, 0x22, 0x37, 0x59, 0x90, 0xe9, 0x79, 0x62, 0xdb, 0x00, 0x40, 0x00, 0x01,
        0x00, 0xce, 0x05, 0x00, 0x01, 0x02, 0x01, 0x01, 0x02, 0x02, 0x01, 0x02, 0x03, 0x11, 0x07,
        0x08, 0x0a, 0x07, 0x00, 0x00, 0x00, 0x01, 0x64, 0x6f, 0x75, 0x67, 0x68, 0x6e, 0x75, 0x74,
        0x73, 0x5f, 0x65, 0x61, 0x72, 0x6e, 0x65, 0x64, 0x00, 0x64, 0x6f, 0x75, 0x67, 0x68, 0x6e,
        0x75, 0x74, 0x73, 0x00, 0x60, 0x00, 0x01, 0x00, 0x14, 0x04, 0x03, 0x01, 0x02, 0x04, 0x01,
        0x02, 0x05, 0x04, 0x86, 0x06, 0x02, 0x84, 0x01, 0x00, 0x01, 0x00, 0x00, 0x8c, 0x58, 0x00,
        0x00, 0xc7, 0x38, 0xb9, 0x80, 0x01, 0x00, 0x8f, 0x5a, 0x00, 0x03, 0x2c, 0x80, 0x8e, 0x40,
        0x02, 0x00, 0x90, 0x5c, 0x00, 0x05, 0xa9, 0x38, 0x8a, 0x10, 0x03, 0xd3, 0x9e,
    ];
    let records = super::decode(bytes).expect("developer field file decodes");
    assert!(
        records
            .iter()
            .any(|r| r.kind() == fitparser::profile::MesgNum::FieldDescription)
    );
    let parsed = super::parse_fit_activity(bytes);
    assert!(
        !matches!(&parsed, Err(super::FitParseError::Decode(m)) if m.contains("must be string")),
        "{parsed:?}"
    );
}

/// Scenario: a watch app writes a developer field under the name of a native
/// one, `heart_rate`, `cadence`, `power` or `distance`, with its own figure in
/// its own unit beside the watch's reading.
///
/// Expected behaviour: every sample keeps the watch's reading, and the app's
/// figure does not replace it. `decode` still returns the developer field
/// itself, since it returns every field of the file.
#[test]
fn a_developer_field_named_as_a_native_one_leaves_the_native_reading() {
    use crate::fit::synthetic::DeveloperField;
    for name in ["heart_rate", "cadence", "power", "distance"] {
        let mut ride = crate::fit::synthetic::outdoor_ride();
        for sample in &mut ride.samples {
            sample.heart_rate = Some(150);
        }
        ride.developer_field = Some(DeveloperField {
            name: name.to_string(),
            values: vec![7; ride.samples.len()],
        });
        let bytes = ride.to_fit();
        let parsed = parse_fit_activity(&bytes).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(parsed.samples.len(), ride.samples.len(), "{name}");
        for (i, (sample, native)) in parsed.samples.iter().zip(&ride.samples).enumerate() {
            let (read, expected) = match name {
                "heart_rate" => (sample.heart_rate, native.heart_rate.map(f64::from)),
                "cadence" => (sample.cadence, native.cadence.map(f64::from)),
                "power" => (sample.power, native.power.map(f64::from)),
                _ => (sample.distance, native.distance),
            };
            assert_eq!(read, expected, "{name}, sample {i}");
        }
        // The app's figure is the one byte of 7; the watch's own readings never are.
        let decoded = super::decode(&bytes).unwrap_or_else(|e| panic!("{name}: {e}"));
        let kept = decoded
            .iter()
            .filter(|r| r.kind() == fitparser::profile::MesgNum::Record)
            .flat_map(|r| r.fields())
            .filter(|f| f.name() == name && matches!(f.value(), fitparser::Value::UInt8(7)))
            .count();
        assert_eq!(kept, ride.samples.len(), "{name}: decode keeps the field");
    }
}

/// Scenario: a sample the watch has no reading for, while the app's developer
/// field carries a figure for that second.
///
/// Expected behaviour: the sample's heart rate stays unset. The app's figure
/// fills no native reading, because it is not the same quantity in the same
/// unit as the one it would replace.
#[test]
fn a_developer_figure_fills_no_missing_native_reading() {
    use crate::fit::synthetic::DeveloperField;
    let mut ride = crate::fit::synthetic::outdoor_ride();
    ride.samples[0].heart_rate = None;
    ride.developer_field = Some(DeveloperField {
        name: "heart_rate".to_string(),
        values: vec![7; ride.samples.len()],
    });
    let parsed = parse_fit_activity(&ride.to_fit()).expect("ride parses");
    assert_eq!(parsed.samples[0].heart_rate, None);
    assert_eq!(parsed.samples[1].heart_rate, Some(121.0));
}

/// Scenario: a ride's provisional row is written from the FIT the device
/// saved, at save time or by the replay at the next launch, so the track
/// has to come back out of the file the app's own writer produced.
///
/// Expected behaviour: every record's position, in order, in degrees.
#[test]
fn the_track_comes_back_out_of_a_fit_the_app_wrote() {
    let data = super::recorded_ride_fit();
    let track = super::parse::parse_fit_track(&data).expect("a readable FIT");
    assert_eq!(track.len(), 30);
    for (i, point) in track.iter().enumerate() {
        let lat = 46.948 + i as f64 * 0.0001;
        let lng = 7.4474 + i as f64 * 0.00005;
        assert!(
            (point.latitude - lat).abs() < 1e-6 && (point.longitude - lng).abs() < 1e-6,
            "point {i} read as {point:?}"
        );
    }
}

/// Scenario: a ride paused for part of its span is saved and never
/// uploaded, so the provisional row is the only row it will have.
///
/// Expected behaviour: the session's wall-clock span and top speed come
/// back out of the file the app's own writer produced.
#[test]
fn the_session_totals_come_back_out_of_a_fit_the_app_wrote() {
    let recording = super::parse::parse_fit_recording(&super::recorded_ride_fit()).unwrap();
    assert_eq!(recording.track.len(), 30);
    assert_eq!(recording.elapsed_seconds, Some(58.0));
    assert_eq!(recording.max_speed, Some(5.0));
}

fn leg(sport: u8, elapsed: f64, timer: f64, distance: f64) -> crate::fit::synthetic::Leg {
    crate::fit::synthetic::Leg {
        sport,
        sub_sport: 0,
        totals: crate::fit::synthetic::SessionTotals {
            elapsed_secs: Some(elapsed),
            timer_secs: Some(timer),
            distance: Some(distance),
            ascent: Some(40),
            max_speed: Some(3.0),
            max_heart_rate: Some(170),
            avg_heart_rate: Some(150),
            calories: Some(100),
            ..Default::default()
        },
    }
}

/// Scenario: a device writes a multisport as one Session per leg, with
/// every Record kept.
///
/// Expected behaviour: the totals are every session's, and the sport is
/// unset where the sessions differ.
#[test]
fn a_multisport_fit_totals_every_session_and_has_no_single_sport() {
    let mut file = crate::fit::synthetic::outdoor_ride();
    file.sport = 5;
    file.totals = leg(5, 1800.0, 1700.0, 1500.0).totals;
    file.totals.max_speed = Some(1.5);
    file.totals.max_heart_rate = Some(160);
    file.totals.avg_heart_rate = Some(130);
    file.legs = vec![leg(1, 3000.0, 2900.0, 10_000.0)];
    let data = file.to_fit();

    let activity = super::parse_fit_activity(&data).unwrap();
    assert_eq!(activity.sport, None);
    assert_eq!(activity.totals.distance, Some(11_500.0));
    assert_eq!(activity.totals.elapsed_secs, Some(4800.0));
    assert_eq!(activity.totals.moving_secs, Some(4600.0));
    assert_eq!(activity.totals.ascent, Some(80.0));
    assert_eq!(activity.totals.calories, Some(200.0));
    assert_eq!(activity.totals.max_speed, Some(3.0));
    assert_eq!(activity.totals.max_heart_rate, Some(170.0));
    let weighted = (130.0 * 1700.0 + 150.0 * 2900.0) / 4600.0;
    let avg = activity.totals.avg_heart_rate.unwrap();
    assert!((avg - weighted).abs() < 0.01, "{avg} vs {weighted}");
    assert_eq!(activity.totals.avg_power, None);

    let recording = super::parse::parse_fit_recording(&data).unwrap();
    assert_eq!(recording.elapsed_seconds, Some(4800.0));
    assert_eq!(recording.max_speed, Some(3.0));
}

#[test]
fn an_unreadable_fit_is_an_error_not_an_empty_track() {
    assert!(super::parse::parse_fit_track(&[]).is_err());
    assert!(super::parse::parse_fit_track(b"not a fit file").is_err());
}

fn kinds(streams: &[crate::net::types::StreamDto]) -> Vec<&str> {
    streams.iter().map(|s| s.kind.as_str()).collect()
}

fn stream<'a>(
    streams: &'a [crate::net::types::StreamDto],
    kind: &str,
) -> &'a crate::net::types::StreamDto {
    streams.iter().find(|s| s.kind == kind).expect(kind)
}

/// Scenario: a Garmin original is the only copy of a ride once the server
/// stops serving it, so everything a stored activity is made of has to come
/// out of the file.
///
/// Expected behaviour: the start in UTC with the wall clock's offset, the
/// sport numbers, every sensor series in intervals.icu's names and order at
/// the length of `time`, and the session totals.
#[test]
fn an_outdoor_ride_reads_back_its_start_series_and_totals() {
    let ride = crate::fit::synthetic::outdoor_ride();
    let activity = parse_fit_activity(&ride.to_fit()).expect("a readable FIT");

    assert_eq!(activity.start_unix, ride.start_unix);
    assert_eq!(activity.utc_offset_secs, Some(7_200));
    assert_eq!(activity.sport, Some(2));
    assert_eq!(activity.sub_sport, Some(0));

    let streams = activity.streams();
    assert_eq!(
        kinds(&streams),
        [
            "time",
            "latlng",
            "heartrate",
            "watts",
            "cadence",
            "altitude",
            "distance",
            "velocity_smooth"
        ]
    );
    assert!(streams.iter().all(|s| s.data.len() == 30));
    let time = stream(&streams, "time");
    assert_eq!(time.data[0], Some(0.0));
    assert_eq!(time.data[29], Some(29.0));
    assert_eq!(stream(&streams, "heartrate").data[3], Some(123.0));
    assert_eq!(stream(&streams, "watts").data[29], Some(229.0));
    assert_eq!(stream(&streams, "cadence").data[4], Some(84.0));
    let near = |got: Option<f64>, want: f64, tolerance: f64| {
        assert!(
            got.is_some_and(|v| (v - want).abs() <= tolerance),
            "{got:?} is not {want}"
        );
    };
    near(stream(&streams, "altitude").data[2], 501.0, 0.2);
    near(stream(&streams, "distance").data[5], 30.0, 0.01);
    near(stream(&streams, "velocity_smooth").data[7], 6.0, 0.001);
    let latlng = stream(&streams, "latlng");
    near(latlng.data[10], 46.501, 1e-6);
    near(latlng.data2.as_ref().unwrap()[10], 7.2505, 1e-6);

    let totals = &activity.totals;
    assert_eq!(totals.moving_secs, Some(28.0));
    assert_eq!(totals.elapsed_secs, Some(30.0));
    assert_eq!(totals.distance, Some(174.0));
    assert_eq!(totals.ascent, Some(15.0));
    near(totals.avg_speed, 6.2, 0.001);
    near(totals.max_speed, 6.5, 0.001);
    assert_eq!(totals.avg_heart_rate, Some(135.0));
    assert_eq!(totals.max_heart_rate, Some(149.0));
    assert_eq!(totals.avg_cadence, Some(82.0));
    assert_eq!(totals.avg_power, Some(214.0));
    assert_eq!(totals.max_power, Some(229.0));
    assert_eq!(totals.calories, Some(11.0));
}

/// Scenario: a head unit with a temperature sensor writes each second's
/// reading into its records and the ride's average into its session.
///
/// Expected behaviour: each record's reading and the session's average come
/// back, and the readings are a `temp` series after `velocity_smooth`, with
/// no reading where the record has none.
#[test]
fn a_ride_read_from_a_file_keeps_the_temperature_its_records_carry() {
    let mut ride = crate::fit::synthetic::outdoor_ride();
    for (sample, celsius) in ride.samples.iter_mut().zip([18.0, 19.0, 21.0]) {
        sample.temperature = Some(celsius);
    }
    ride.totals.avg_temperature = Some(19.0);
    let activity = parse_fit_activity(&ride.to_fit()).expect("a readable FIT");

    let readings: Vec<Option<f64>> = activity.samples.iter().map(|s| s.temperature).collect();
    assert_eq!(readings[..4], [Some(18.0), Some(19.0), Some(21.0), None]);
    assert_eq!(activity.totals.avg_temperature, Some(19.0));

    let streams = activity.streams();
    assert_eq!(kinds(&streams).last(), Some(&"temp"));
    let temp = stream(&streams, "temp");
    assert_eq!(temp.data[..4], [Some(18.0), Some(19.0), Some(21.0), None]);
}

/// Scenario: a sensor that reads below zero writes its negative readings, and
/// a file with no session average has the records' mean.
///
/// Expected behaviour: the sub-zero readings come back as readings, and the
/// average is the plain mean of the readings the records hold.
#[test]
fn a_ride_with_no_session_average_averages_its_records_below_zero_too() {
    let mut ride = crate::fit::synthetic::outdoor_ride();
    for (sample, celsius) in ride.samples.iter_mut().zip([-4.0, -2.0, 0.0]) {
        sample.temperature = Some(celsius);
    }
    let activity = parse_fit_activity(&ride.to_fit()).expect("a readable FIT");

    assert_eq!(activity.samples[0].temperature, Some(-4.0));
    assert_eq!(activity.totals.avg_temperature, Some(-2.0));
}

/// Scenario: a trainer ride has no fix and no altitude, and the device
/// writes those fields as invalid values.
///
/// Expected behaviour: no `latlng` and no `altitude` series, and an invalid
/// value is not read as a reading, while the sensors that did read stay.
fn ride_with(thresholds: Option<crate::fit::synthetic::Thresholds>) -> FitActivity {
    let mut ride = crate::fit::synthetic::outdoor_ride();
    ride.thresholds = thresholds;
    parse_fit_activity(&ride.to_fit()).expect("a readable FIT")
}

/// Scenario: a head unit writes its serial number and creation time into
/// `file_id`, and a program that wrote the file again writes neither.
///
/// Expected behaviour: the serial number and creation time come back
/// whole, and a file with no `file_id` leaves both unset.
#[test]
fn a_file_id_serial_and_creation_time_come_back_and_absent_ones_stay_unset() {
    let mut ride = crate::fit::synthetic::outdoor_ride();
    ride.device = Some((1, 3_990));
    ride.serial = Some(3_912_345_678);
    ride.time_created = Some(1_773_471_000);
    let activity = parse_fit_activity(&ride.to_fit()).expect("a readable FIT");
    assert_eq!(activity.serial_number, Some(3_912_345_678));
    assert_eq!(activity.time_created, Some(1_773_471_000));

    let bare = parse_fit_activity(&crate::fit::synthetic::outdoor_ride().to_fit()).unwrap();
    assert_eq!(bare.serial_number, None);
    assert_eq!(bare.time_created, None);
}

#[test]
fn the_laps_of_a_file_come_back_in_order_with_their_figures() {
    use crate::fit::synthetic::Lap;
    let mut ride = crate::fit::synthetic::outdoor_ride();
    ride.laps = vec![
        Lap {
            start: 0,
            elapsed_secs: 10.0,
            timer_secs: Some(9.0),
            distance: Some(60.0),
            avg_speed: Some(6.0),
            avg_heart_rate: Some(125),
            avg_power: Some(205),
            max_power: Some(209),
        },
        Lap {
            start: 10,
            elapsed_secs: 20.0,
            ..Lap::default()
        },
    ];
    let laps = parse_fit_activity(&ride.to_fit()).unwrap().laps;
    assert_eq!(laps.len(), 2);
    assert_eq!(laps[0].start_unix, ride.start_unix);
    assert_eq!(laps[0].elapsed_secs, Some(10.0));
    assert_eq!(laps[0].timer_secs, Some(9.0));
    assert_eq!(laps[0].distance, Some(60.0));
    assert_eq!(laps[0].avg_speed, Some(6.0));
    assert_eq!(laps[0].avg_heart_rate, Some(125.0));
    assert_eq!(laps[0].avg_power, Some(205.0));
    assert_eq!(laps[0].max_power, Some(209.0));
    assert_eq!(laps[1].start_unix, ride.start_unix + 10);
    assert_eq!(laps[1].distance, None);
    assert_eq!(laps[1].avg_power, None);
}

#[test]
fn the_athletes_thresholds_and_profile_come_back_out_of_the_file() {
    let activity = ride_with(Some(crate::fit::synthetic::Thresholds {
        ftp: Some(251),
        threshold_hr: Some(177),
        max_hr: Some(199),
        resting_hr: Some(56),
        weight_kg: Some(79.0),
        hr_calc_type: Some(3),
        pwr_calc_type: Some(1),
        hr_zone_bounds: vec![120, 140, 155, 170, 199],
        ..Default::default()
    }));

    let found = activity.thresholds.expect("thresholds");
    assert_eq!(found.ftp, Some(251.0));
    assert_eq!(found.threshold_hr, Some(177.0));
    assert_eq!(found.max_hr, Some(199.0));
    assert_eq!(found.resting_hr, Some(56.0));
    assert_eq!(found.weight_kg, Some(79.0));
    assert_eq!(found.hr_calc_type, Some(3));
    assert_eq!(found.pwr_calc_type, Some(1));
    assert_eq!(found.hr_zone_bounds, [120.0, 140.0, 155.0, 170.0, 199.0]);
}

#[test]
fn an_unreadable_activity_fit_is_an_error_not_an_empty_activity() {
    assert!(matches!(parse_fit_activity(&[]), Err(FitParseError::Empty)));
    let good = crate::fit::synthetic::outdoor_ride().to_fit();
    let mut flipped = good.clone();
    let last = flipped.len() - 1;
    flipped[last] ^= 0xFF;
    for data in [
        flipped,
        good[..good.len() / 2].to_vec(),
        b"not a fit file".to_vec(),
    ] {
        assert!(matches!(
            parse_fit_activity(&data),
            Err(FitParseError::Decode(_))
        ));
    }
    for data in oversized_headers() {
        assert!(matches!(
            parse_fit_activity(&data),
            Err(FitParseError::Decode(_))
        ));
    }
}

/// A header that claims 255 bytes in a 20-byte file, with a set and with a
/// zero header CRC, the two branches the decoder slices the header on.
fn oversized_headers() -> [Vec<u8>; 2] {
    let header = |crc: [u8; 2]| {
        let mut data = vec![255, 0x20, 0x54, 0x08, 0, 0, 0, 0, b'.', b'F', b'I', b'T'];
        data.extend_from_slice(&crc);
        data.extend_from_slice(&[0; 6]);
        data
    };
    [header([0x12, 0x34]), header([0, 0])]
}

/// The FIT CRC-16 the SDK specifies, over the header and over the file.
fn fit_crc(bytes: &[u8]) -> u16 {
    const TABLE: [u16; 16] = [
        0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800,
        0xB401, 0x5000, 0x9C01, 0x8801, 0x4400,
    ];
    bytes.iter().fold(0u16, |crc, byte| {
        let tmp = TABLE[(crc & 0xF) as usize];
        let crc = (crc >> 4) & 0x0FFF;
        let crc = crc ^ tmp ^ TABLE[(byte & 0xF) as usize];
        let tmp = TABLE[(crc & 0xF) as usize];
        let crc = (crc >> 4) & 0x0FFF;
        crc ^ tmp ^ TABLE[((byte >> 4) & 0xF) as usize]
    })
}

/// A FIT file of `Set` messages. Local message 0 writes `category` with
/// one slot and local message 1 with three, which is how a watch that
/// ranks candidates writes it.
pub(crate) fn fit_file(sets: &[(u8, u8, u16, &[u16])]) -> Vec<u8> {
    const SET: u16 = 225;
    let definition = |local: u8, slots: u8| {
        let mut bytes = vec![0x40 | local, 0, 0];
        bytes.extend_from_slice(&SET.to_le_bytes());
        bytes.push(3);
        bytes.extend_from_slice(&[5, 1, 0x00]); // set_type, enum
        bytes.extend_from_slice(&[3, 2, 0x84]); // repetitions, uint16
        bytes.extend_from_slice(&[7, 2 * slots, 0x84]); // category, uint16[]
        bytes
    };

    let mut data = definition(0, 1);
    data.extend(definition(1, 3));
    for (local, set_type, reps, category) in sets {
        data.push(*local);
        data.push(*set_type);
        data.extend_from_slice(&reps.to_le_bytes());
        for slot in *category {
            data.extend_from_slice(&slot.to_le_bytes());
        }
    }

    let mut file = vec![14, 0x20];
    file.extend_from_slice(&2132u16.to_le_bytes());
    file.extend_from_slice(&(data.len() as u32).to_le_bytes());
    file.extend_from_slice(b".FIT");
    let header_crc = fit_crc(&file);
    file.extend_from_slice(&header_crc.to_le_bytes());
    file.extend(data);
    let file_crc = fit_crc(&file);
    file.extend_from_slice(&file_crc.to_le_bytes());
    file
}

#[cfg(test)]
mod peek_tests {
    use super::{FitParseError, FitPeek, parse_fit_activity, peek};
    use crate::fit::synthetic::{Leg, indoor_ride, outdoor_ride};

    /// What a full decode says about the ride, in the peek's shape.
    fn decoded(data: &[u8]) -> FitPeek {
        let activity = parse_fit_activity(data).unwrap();
        FitPeek {
            start_unix: Some(activity.start_unix),
            utc_offset_secs: activity.utc_offset_secs,
            sport: activity.sport,
            sub_sport: activity.sub_sport,
            multisport: activity.multisport,
            serial_number: activity.serial_number,
            time_created: activity.time_created,
            records: u32::try_from(activity.samples.len()).unwrap(),
            positioned: activity.samples.iter().any(|s| s.position.is_some()),
            elapsed_secs: activity.totals.elapsed_secs,
            distance: activity.totals.distance,
        }
    }

    fn multisport_of_two_distances() -> Vec<u8> {
        let mut ride = outdoor_ride();
        ride.legs.push(Leg {
            sport: 1,
            sub_sport: 0,
            totals: ride.totals.clone(),
        });
        ride.to_fit()
    }

    /// Scenario: rides recorded outdoors, indoors, by a device that names its
    /// serial number, and as a multisport file of two sports.
    ///
    /// Expected behaviour: the peek reads the same start, clock, sport and
    /// device figures as a full decode, so a scan matches a file to the ride
    /// its store would match.
    #[test]
    fn a_peek_reads_the_ride_a_decode_reads() {
        let mut device = outdoor_ride();
        device.device = Some((1, 3_990));
        device.serial = Some(3_456_789_012);
        device.time_created = Some(device.start_unix + 4_000);
        let mut multisport = outdoor_ride();
        multisport.legs.push(Leg {
            sport: 1,
            sub_sport: 0,
            totals: multisport.totals.clone(),
        });
        for ride in [outdoor_ride(), indoor_ride(), device, multisport] {
            let data = ride.to_fit();
            assert_eq!(peek(&data).unwrap(), decoded(&data));
        }
        let summed = peek(&multisport_of_two_distances()).unwrap();
        assert_eq!(summed.distance, Some(348.0));
        assert_eq!(summed.elapsed_secs, Some(60.0));
        assert!(summed.multisport);
        assert!(!peek(&outdoor_ride().to_fit()).unwrap().multisport);
        assert!(peek(&outdoor_ride().to_fit()).unwrap().positioned);
        assert!(!peek(&indoor_ride().to_fit()).unwrap().positioned);
    }

    /// Scenario: a ride cut short, and an empty file.
    ///
    /// Expected behaviour: both are errors, as a full decode makes them.
    #[test]
    fn a_damaged_file_does_not_peek() {
        let ride = outdoor_ride().to_fit();
        assert!(matches!(peek(&ride[..600]), Err(FitParseError::Decode(_))));
        assert!(matches!(peek(&[]), Err(FitParseError::Empty)));
    }
}

/// Scenario: files drawn from a seed vary what devices vary: a developer
/// field on every record, power that reads watts, zero or nothing, and
/// records that skip seconds.
///
/// Expected behaviour: every record comes back at its own second, a zero
/// reading is zero and a missing one is none, and a developer field's values
/// come back in order beside the standard fields.
mod generated_files {
    use super::*;
    use crate::fit::recording::{FfiRecordingFit, FfiRecordingStreams};
    use crate::fit::synthetic::{PowerReading, Seeded, generated};

    fn check_activity_round_trip(seed: u64) {
        let file = generated(seed);
        let bytes = file.activity.to_fit();
        let parsed = parse_fit_activity(&bytes).unwrap_or_else(|e| panic!("seed {seed}: {e}"));
        assert_eq!(parsed.samples.len(), file.times.len(), "seed {seed}");
        for (i, sample) in parsed.samples.iter().enumerate() {
            let at = file.activity.start_unix + i64::from(file.times[i]);
            assert_eq!(sample.timestamp, at, "seed {seed} record {i}");
            let power = match file.power[i] {
                PowerReading::Watts(w) => Some(f64::from(w)),
                PowerReading::Zero => Some(0.0),
                PowerReading::Missing => None,
            };
            assert_eq!(sample.power, power, "seed {seed} record {i}");
        }
        let seen = super::decode(&bytes).unwrap_or_else(|e| panic!("seed {seed}: {e}"));
        let records = seen
            .iter()
            .filter(|r| r.kind() == fitparser::profile::MesgNum::Record);
        let developer: Vec<u8> = records
            .filter_map(|r| {
                r.fields()
                    .iter()
                    .find(|f| f.name() == "generated_field")
                    .and_then(|f| match f.value() {
                        fitparser::Value::UInt8(v) => Some(*v),
                        _ => None,
                    })
            })
            .collect();
        assert_eq!(
            developer,
            file.developer.clone().unwrap_or_default(),
            "seed {seed}"
        );
        let stored = crate::persistence::fit_columns::encode(
            &veloq_import::fit_raw::RawFit::tokenise(&bytes),
        );
        assert_eq!(
            crate::persistence::fit_columns::decode(&stored)
                .unwrap_or_else(|e| panic!("seed {seed}: {e}")),
            bytes,
            "seed {seed}: the stored original is the file"
        );
        let peeked = peek(&bytes).unwrap_or_else(|e| panic!("seed {seed}: {e}"));
        assert_eq!(peeked.records as usize, file.times.len(), "seed {seed}");
    }

    fn cadence_sport(rng: &mut Seeded) -> &'static str {
        let sports = ["Run", "TrailRun", "Walk", "Ride", "VirtualRide"];
        sports[rng.below(sports.len() as u64) as usize]
    }

    /// A recording on foot or on a bike with cadence in the unit the app
    /// stores it in, written and read back.
    fn check_cadence_round_trip(seed: u64) {
        let mut rng = Seeded::new(seed);
        let sport = cadence_sport(&mut rng);
        let on_foot = crate::sport::cadence_per_minute(sport, 1.0) > 1.0;
        let count = 3 + rng.below(20) as usize;
        let stored: Vec<f64> = (0..count)
            .map(|_| {
                if on_foot {
                    2.0 * (60.0 + rng.below(40) as f64)
                } else {
                    60.0 + rng.below(60) as f64
                }
            })
            .collect();
        let streams = FfiRecordingStreams {
            time: (0..count).map(|i| i as f64).collect(),
            cadence: stored.clone(),
            power: vec![Some(0.0); count],
            ..FfiRecordingStreams::default()
        };
        let fit = FfiRecordingFit {
            activity_type: sport.to_string(),
            start_unix_millis: 1_768_471_200_000.0,
            streams,
            laps: Vec::new(),
            paused_seconds: 0.0,
        };
        let parsed =
            parse_fit_activity(&fit.to_fit()).unwrap_or_else(|e| panic!("seed {seed}: {e}"));
        let read: Vec<f64> = parsed
            .samples
            .iter()
            .map(|s| crate::sport::cadence_per_minute(sport, s.cadence.expect("cadence")))
            .collect();
        assert_eq!(read, stored, "seed {seed} {sport}");
        assert!(
            parsed.samples.iter().all(|s| s.power == Some(0.0)),
            "seed {seed}: 0 W is a reading"
        );
    }

    /// The seed whose file carries developer fields, and every record of it.
    const DEVELOPER_FIELD_SEED: u64 = 0;
    /// The seed that writes a run, whose cadence is counted in strides.
    const FOOT_CADENCE_SEED: u64 = 1;
    /// The seed whose power holds zero readings and gaps.
    const ZERO_POWER_SEED: u64 = 0;

    #[test]
    fn a_file_with_a_developer_field_keeps_every_record() {
        assert!(generated(DEVELOPER_FIELD_SEED).developer.is_some());
        check_activity_round_trip(DEVELOPER_FIELD_SEED);
    }

    #[test]
    fn foot_cadence_comes_back_in_the_unit_it_was_stored() {
        let sport = cadence_sport(&mut Seeded::new(FOOT_CADENCE_SEED));
        assert!(matches!(sport, "Run" | "TrailRun" | "Walk"), "{sport}");
        check_cadence_round_trip(FOOT_CADENCE_SEED);
    }

    #[test]
    fn zero_power_stays_zero_and_missing_stays_none() {
        let file = generated(ZERO_POWER_SEED);
        assert!(file.power.contains(&PowerReading::Zero));
        check_activity_round_trip(ZERO_POWER_SEED);
        check_cadence_round_trip(ZERO_POWER_SEED);
    }
}
