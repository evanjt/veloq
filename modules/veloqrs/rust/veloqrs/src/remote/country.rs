//! The country an internet address was allocated to, from a table carried in
//! the binary so nothing is sent to an outside lookup.
//!
//! `data/country/table.bin` is written by `scripts/regenerate-country-table.mjs`
//! and dated by `data/country/SNAPSHOT`. It records where a block was first
//! allocated, not where an address is in use, so the answer is approximate.
//!
//! Layout, little-endian: `u32` IPv4 count, `u32` IPv6 count, the IPv4 records
//! (`start u32`, `end u32`, two-byte code), then the IPv6 records (`start u64`,
//! `end u64`, two-byte code) over the leading 64 bits of the address. Each
//! array is sorted by start and its ranges do not overlap.

use std::net::IpAddr;

static TABLE: &[u8] = include_bytes!("../../data/country/table.bin");

const HEADER: usize = 8;
const RECORD_V4: usize = 10;
const RECORD_V6: usize = 18;

/// The ISO 3166-1 alpha-2 code (upper case) of the country `remote` was
/// allocated to. `None` for an address in no range, and for a private,
/// loopback or link-local address, which belongs to no country.
pub fn country_of(remote: IpAddr) -> Option<[u8; 2]> {
    lookup(TABLE, remote)
}

fn lookup(table: &[u8], remote: IpAddr) -> Option<[u8; 2]> {
    let v4 = u32::from_le_bytes(table.get(0..4)?.try_into().ok()?) as usize;
    let v6 = u32::from_le_bytes(table.get(4..8)?.try_into().ok()?) as usize;
    match remote {
        IpAddr::V4(ip) => {
            if ip.is_private() || ip.is_loopback() || ip.is_link_local() {
                return None;
            }
            let records = table.get(HEADER..HEADER + v4 * RECORD_V4)?;
            search(
                records,
                RECORD_V4,
                u64::from(u32::from(ip)),
                |field| u64::from(u32::from_le_bytes(field.try_into().unwrap_or_default())),
                4,
            )
        }
        IpAddr::V6(ip) => {
            let first = ip.segments()[0];
            if ip.is_loopback() || first & 0xfe00 == 0xfc00 || first & 0xffc0 == 0xfe80 {
                return None;
            }
            let from = HEADER + v4 * RECORD_V4;
            let records = table.get(from..from + v6 * RECORD_V6)?;
            let prefix = (u128::from(ip) >> 64) as u64;
            search(
                records,
                RECORD_V6,
                prefix,
                |field| u64::from_le_bytes(field.try_into().unwrap_or_default()),
                8,
            )
        }
    }
}

/// Binary search over fixed-size records laid out as `start`, `end` (each
/// `width` bytes) then the code.
fn search(
    records: &[u8],
    size: usize,
    key: u64,
    read: impl Fn(&[u8]) -> u64,
    width: usize,
) -> Option<[u8; 2]> {
    let (mut low, mut high) = (0, records.len() / size);
    while low < high {
        let mid = low + (high - low) / 2;
        let record = &records[mid * size..(mid + 1) * size];
        let start = read(&record[..width]);
        let end = read(&record[width..2 * width]);
        if key < start {
            high = mid;
        } else if key > end {
            low = mid + 1;
        } else {
            return Some([record[2 * width], record[2 * width + 1]]);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};

    fn table(v4: &[(u32, u32, &[u8; 2])], v6: &[(u64, u64, &[u8; 2])]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend((v4.len() as u32).to_le_bytes());
        out.extend((v6.len() as u32).to_le_bytes());
        for (s, e, c) in v4 {
            out.extend(s.to_le_bytes());
            out.extend(e.to_le_bytes());
            out.extend(*c);
        }
        for (s, e, c) in v6 {
            out.extend(s.to_le_bytes());
            out.extend(e.to_le_bytes());
            out.extend(*c);
        }
        out
    }

    fn v4(a: u8, b: u8, c: u8, d: u8) -> IpAddr {
        IpAddr::V4(Ipv4Addr::new(a, b, c, d))
    }

    fn sample() -> Vec<u8> {
        table(
            &[
                (
                    u32::from(Ipv4Addr::new(5, 0, 0, 0)),
                    u32::from(Ipv4Addr::new(5, 0, 255, 255)),
                    b"NO",
                ),
                (
                    u32::from(Ipv4Addr::new(5, 2, 0, 0)),
                    u32::from(Ipv4Addr::new(5, 2, 0, 255)),
                    b"SE",
                ),
                (
                    u32::from(Ipv4Addr::new(10, 1, 0, 0)),
                    u32::from(Ipv4Addr::new(10, 1, 255, 255)),
                    b"XX",
                ),
            ],
            &[(0x2001_0db8_0000_0000, 0x2001_0db8_0000_00ff, b"FI")],
        )
    }

    #[test]
    fn address_inside_range_returns_its_code() {
        assert_eq!(lookup(&sample(), v4(5, 0, 7, 9)), Some(*b"NO"));
        assert_eq!(lookup(&sample(), v4(5, 2, 0, 128)), Some(*b"SE"));
    }

    #[test]
    fn first_and_last_address_of_a_range_return_its_code() {
        assert_eq!(lookup(&sample(), v4(5, 0, 0, 0)), Some(*b"NO"));
        assert_eq!(lookup(&sample(), v4(5, 0, 255, 255)), Some(*b"NO"));
        assert_eq!(lookup(&sample(), v4(5, 2, 0, 255)), Some(*b"SE"));
    }

    #[test]
    fn address_between_ranges_or_outside_all_returns_none() {
        assert_eq!(lookup(&sample(), v4(5, 1, 0, 0)), None);
        assert_eq!(lookup(&sample(), v4(4, 255, 255, 255)), None);
        assert_eq!(lookup(&sample(), v4(200, 0, 0, 1)), None);
    }

    #[test]
    fn private_loopback_and_link_local_return_none() {
        assert_eq!(lookup(&sample(), v4(10, 1, 2, 3)), None);
        assert_eq!(lookup(&sample(), v4(127, 0, 0, 1)), None);
        assert_eq!(lookup(&sample(), v4(169, 254, 1, 1)), None);
        assert_eq!(lookup(&sample(), IpAddr::V6(Ipv6Addr::LOCALHOST)), None);
        assert_eq!(lookup(&sample(), "fd00::1".parse().unwrap()), None);
        assert_eq!(lookup(&sample(), "fe80::1".parse().unwrap()), None);
    }

    #[test]
    fn ipv6_address_inside_range_returns_its_code() {
        assert_eq!(
            lookup(&sample(), "2001:db8::1".parse().unwrap()),
            Some(*b"FI")
        );
        assert_eq!(
            lookup(&sample(), "2001:db8:0:ff:ffff::1".parse().unwrap()),
            Some(*b"FI")
        );
        assert_eq!(
            lookup(&sample(), "2001:db8:0:100::1".parse().unwrap()),
            None
        );
    }

    #[test]
    fn truncated_table_returns_none() {
        assert_eq!(lookup(&sample()[..20], v4(5, 0, 7, 9)), None);
        assert_eq!(lookup(&[], v4(5, 0, 7, 9)), None);
    }

    #[test]
    fn embedded_table_answers_a_known_block() {
        assert_eq!(country_of(v4(10, 0, 0, 1)), None);
        assert!(country_of(v4(193, 5, 1, 1)).is_some());
    }

    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    #[test]
    fn embedded_table_is_sorted_and_non_overlapping() {
        let v4_count = u32::from_le_bytes(TABLE[0..4].try_into().unwrap()) as usize;
        let v6_count = u32::from_le_bytes(TABLE[4..8].try_into().unwrap()) as usize;
        assert_eq!(
            TABLE.len(),
            HEADER + v4_count * RECORD_V4 + v6_count * RECORD_V6
        );
        let mut previous_end: Option<u64> = None;
        for i in 0..v4_count {
            let r = &TABLE[HEADER + i * RECORD_V4..];
            let start = u64::from(u32::from_le_bytes(r[0..4].try_into().unwrap()));
            let end = u64::from(u32::from_le_bytes(r[4..8].try_into().unwrap()));
            assert!(start <= end);
            assert!(previous_end.is_none_or(|p| start > p));
            assert!(r[8].is_ascii_uppercase() && r[9].is_ascii_uppercase());
            previous_end = Some(end);
        }
        previous_end = None;
        let base = HEADER + v4_count * RECORD_V4;
        for i in 0..v6_count {
            let r = &TABLE[base + i * RECORD_V6..];
            let start = u64::from_le_bytes(r[0..8].try_into().unwrap());
            let end = u64::from_le_bytes(r[8..16].try_into().unwrap());
            assert!(start <= end);
            assert!(previous_end.is_none_or(|p| start > p));
            previous_end = Some(end);
        }
    }
}
