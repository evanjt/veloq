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

fn ride_data_small() -> Vec<u8> {
    let mut d = definition(0, false, 20, &[(253, 4, 0x86)]);
    d.extend([0x00, 1, 0, 0, 0, 0x00, 2, 0, 0, 0]);
    d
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
