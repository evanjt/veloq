//! Scenario: a tokenised file is stored as columns and must come back byte for byte.

use super::*;
use veloq_import::fit_raw::RawFit;

fn crc(bytes: &[u8]) -> u16 {
    const TABLE: [u16; 16] = [
        0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800,
        0xB401, 0x5000, 0x9C01, 0x8801, 0x4400,
    ];
    bytes.iter().fold(0u16, |crc, byte| {
        let tmp = TABLE[(crc & 0xF) as usize];
        let crc = (crc >> 4) & 0x0FFF ^ tmp ^ TABLE[(byte & 0xF) as usize];
        let tmp = TABLE[(crc & 0xF) as usize];
        (crc >> 4) & 0x0FFF ^ tmp ^ TABLE[((byte >> 4) & 0xF) as usize]
    })
}

fn definition(local: u8, big: bool, global: u16, fields: &[(u8, u8, u8)]) -> Vec<u8> {
    let mut out = vec![0x40 | local, 0, u8::from(big)];
    out.extend(if big {
        global.to_be_bytes()
    } else {
        global.to_le_bytes()
    });
    out.push(fields.len() as u8);
    for &(n, s, b) in fields {
        out.extend([n, s, b]);
    }
    out
}

fn segment(data: &[u8], file_crc: Option<u16>) -> Vec<u8> {
    let mut file = vec![14u8, 0x20, 0x54, 0x08];
    file.extend((data.len() as u32).to_le_bytes());
    file.extend(b".FIT");
    let header_crc = crc(&file);
    file.extend(header_crc.to_le_bytes());
    file.extend_from_slice(data);
    let value = file_crc.unwrap_or_else(|| crc(&file));
    file.extend(value.to_le_bytes());
    file
}

/// Records with a timestamp, heart rate, a big-endian 16-bit field, a float,
/// a string, a compressed-timestamp message and a developer field.
fn ride() -> Vec<u8> {
    let mut d = definition(
        0,
        false,
        20,
        &[(253, 4, 0x86), (3, 1, 0x02), (7, 4, 0x88), (9, 3, 0x07)],
    );
    for i in 0..200u32 {
        d.push(0x00);
        d.extend((1_000_000 + i * 1000).to_le_bytes());
        d.push(if i % 17 == 0 {
            0xFF
        } else {
            120 + (i % 9) as u8
        });
        d.extend((i as f32 * 0.25).to_le_bytes());
        d.extend(b"ab\0");
    }
    d.extend(definition(1, true, 21, &[(3, 2, 0x84), (4, 8, 0x8F)]));
    for i in 0..50u64 {
        d.push(0x01);
        d.extend((300 + i as u16 * 3).to_be_bytes());
        d.extend((u64::MAX - i * 7919).to_be_bytes());
    }
    let mut redefined = definition(2, false, 20, &[(3, 1, 0x02)]);
    redefined[0] |= 0x20;
    redefined.extend([1, 7, 4, 0]);
    d.extend(redefined);
    d.extend([0x80 | (2 << 5) | 5, 0xFF]);
    d.extend(f32::NAN.to_le_bytes());
    segment(&d, None)
}

fn round_trip(file: &[u8]) -> Vec<u8> {
    let container = encode(&RawFit::tokenise(file));
    assert_eq!(decode(&container).unwrap(), file);
    container
}

#[test]
fn a_ride_with_every_field_shape_comes_back_byte_for_byte_and_smaller() {
    let file = ride();
    let container = round_trip(&file);
    assert!(container.len() * 2 < file.len());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sixty_four_bit_column_wraps_exactly() {
    let mut d = definition(0, false, 20, &[(4, 8, 0x8F), (5, 8, 0x8E)]);
    for v in [0u64, u64::MAX, 1, u64::MAX / 2 + 1, 7, u64::MAX - 3, 0] {
        d.push(0x00);
        d.extend(v.to_le_bytes());
        d.extend((v as i64).to_le_bytes());
    }
    round_trip(&segment(&d, None));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_big_endian_integer_column_wraps_at_its_own_width() {
    let mut d = definition(0, true, 20, &[(1, 2, 0x84), (2, 4, 0x86)]);
    for (a, b) in [
        (0u16, 0u32),
        (65535, u32::MAX),
        (1, 5),
        (65000, 4_000_000_000),
    ] {
        d.push(0x00);
        d.extend(a.to_be_bytes());
        d.extend(b.to_be_bytes());
    }
    round_trip(&segment(&d, None));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_wrong_crc_chained_segments_and_a_tail_are_kept() {
    let mut file = segment(&ride_data_small(), Some(0xBEEF));
    file.extend(segment(&ride_data_small(), None));
    file.extend([1, 2, 3, 4, 5]);
    round_trip(&file);
}

fn ride_data_small() -> Vec<u8> {
    let mut d = definition(0, false, 20, &[(253, 4, 0x86)]);
    d.extend([0x00, 1, 0, 0, 0, 0x00, 2, 0, 0, 0]);
    d
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn bytes_that_are_not_a_fit_file_and_an_empty_input_round_trip() {
    round_trip(b"");
    round_trip(b"not a fit file at all");
    let mut cut = ride();
    cut.truncate(cut.len() / 2);
    round_trip(&cut);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_container_with_an_unknown_version_is_refused() {
    let mut container = round_trip(&ride());
    container[0] = 9;
    assert_eq!(decode(&container), Err(FitColumnsError::Unsupported));
    assert_eq!(decode(&[]), Err(FitColumnsError::Truncated));
}

/// Scenario: an `hrv` message (78) holds up to five beat intervals in its `time`
/// array, in seconds at a scale of 1000, with 0xFFFF marking an unset slot.
/// Expected behaviour: the intervals come back in file order, an unset slot is
/// `None`, and a file without the message gives none.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn hrv_beat_intervals_come_back_in_order_with_invalid_slots_marked() {
    let mut d = definition(0, false, 78, &[(0, 10, 0x84)]);
    for beats in [
        [800u16, 810, 0xFFFF, 0xFFFF, 0xFFFF],
        [790, 0xFFFF, 805, 1000, 0xFFFF],
    ] {
        d.push(0x00);
        for beat in beats {
            d.extend(beat.to_le_bytes());
        }
    }
    let container = encode(&RawFit::tokenise(&segment(&d, None)));
    let beats = hrv_beat_intervals(&container).unwrap();
    let expected = [
        Some(0.8),
        Some(0.81),
        None,
        None,
        None,
        Some(0.79),
        None,
        Some(0.805),
        Some(1.0),
        None,
    ];
    assert_eq!(beats, expected);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_file_without_hrv_has_no_beat_intervals() {
    let container = encode(&RawFit::tokenise(&ride()));
    assert_eq!(hrv_beat_intervals(&container).unwrap(), Vec::new());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn hrv_beat_intervals_of_a_damaged_container_are_an_error() {
    let mut container = encode(&RawFit::tokenise(&ride()));
    container[0] = 9;
    assert_eq!(
        hrv_beat_intervals(&container),
        Err(FitColumnsError::Unsupported)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn one_column_is_read_without_the_rest_of_the_file() {
    let container = encode(&RawFit::tokenise(&ride()));
    let columns = columns_of(&container, 20, 3).unwrap();
    assert_eq!(columns.len(), 1);
    let first = &columns[0];
    assert_eq!(
        (first.size, first.base_type, first.big_endian),
        (1, 0x02, false)
    );
    assert_eq!(
        first.raw.len(),
        201,
        "200 records and the redefined message"
    );
    assert_eq!(first.raw[0], 0xFF);
    assert_eq!(first.raw[1], 121);
    assert!(columns_of(&container, 20, 99).unwrap().is_empty());
}

fn golden_dir() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/fit_columns")
}

/// The file behind each stored container, built here so no activity file is
/// tracked: a FIT file in the tree reads as personal activity data.
fn stored_original(name: &str) -> Vec<u8> {
    match name {
        "ride" => ride(),
        "wrong_crc_and_tail" => {
            let mut file = segment(&ride_data_small(), Some(0xBEEF));
            file.extend([9, 9, 9]);
            file
        }
        other => panic!("no original for stored container {other}"),
    }
}

/// Scenario: containers written once are kept, so a later decoder that cannot
/// read them fails here before it fails on a stored body.
#[test]
fn stored_containers_decode_to_their_files() {
    let dir = golden_dir();
    let mut names: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "columns"))
        .collect();
    names.sort();
    assert!(!names.is_empty());
    for path in names {
        let stem = path.file_stem().unwrap().to_str().unwrap();
        let container = std::fs::read(&path).unwrap();
        assert_eq!(
            decode(&container).unwrap(),
            stored_original(stem),
            "{}",
            path.display()
        );
    }
}

#[cfg(any(test, feature = "vault"))]
mod damage {
    use super::*;

    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    #[test]
    fn every_truncation_is_an_error() {
        let container = round_trip(&ride());
        for len in 0..container.len() {
            assert!(decode(&container[..len]).is_err(), "prefix {len}");
        }
    }

    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    #[test]
    fn a_flipped_bit_is_an_error_and_never_other_bytes() {
        let file = ride();
        let container = round_trip(&file);
        for bit in 0..container.len() * 8 {
            let mut damaged = container.clone();
            damaged[bit / 8] ^= 1 << (bit % 8);
            match decode(&damaged) {
                Err(_) => {}
                Ok(bytes) => assert_eq!(bytes, file, "bit {bit} gave other bytes"),
            }
        }
    }
}
