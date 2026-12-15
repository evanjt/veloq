//! A FIT file split into its bytes without losing one.
//!
//! The file is cut into segments (a file may hold several, chained), each with its
//! raw header, its messages and its closing CRC, then a raw tail. A message is a
//! definition, kept as the bytes the file holds with its fields read out beside
//! them, or a data message, kept as its header byte and the raw slice of each
//! field. Nothing is decoded, validated or rewritten: a field of invalid values,
//! a reserved byte, a wrong CRC and a header CRC of zero all stay as written.
//!
//! Tokenising is total. Whenever a segment's header does not read, a message does
//! not fit, or a data message names a slot no definition has filled, everything
//! from that point on goes to the tail, so [`RawFit::to_bytes`] always gives the
//! input back.

/// The size of the header a FIT file may open with, besides the 14-byte one.
const SHORT_HEADER: usize = 12;
const LONG_HEADER: usize = 14;
/// Where the header's `.FIT` marker sits.
const SIGNATURE: std::ops::Range<usize> = 8..12;
const CRC_LEN: usize = 2;
const SLOTS: usize = 16;

/// One field a definition declares: its number, size in bytes and base type byte.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FieldDef {
    pub number: u8,
    pub size: u8,
    pub base_type: u8,
}

/// One developer field a definition declares: its number, size in bytes and the
/// index of the developer data it belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DeveloperFieldDef {
    pub number: u8,
    pub size: u8,
    pub developer_index: u8,
}

/// A definition message, with the bytes it was written as.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Definition<'a> {
    /// The whole message: header byte, reserved byte, architecture byte, global
    /// number, field and developer field definitions.
    pub raw: &'a [u8],
    pub local: u8,
    /// The architecture byte read as 0 little-endian and anything else big-endian.
    pub big_endian: bool,
    pub global: u16,
    pub fields: Vec<FieldDef>,
    pub developer_fields: Vec<DeveloperFieldDef>,
}

/// A data message: its one header byte and the raw bytes of its fields.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DataMessage<'a> {
    /// The header byte, normal or compressed timestamp.
    pub header: u8,
    /// The five-bit time offset a compressed timestamp header carries.
    pub time_offset: Option<u8>,
    pub local: u8,
    /// The bytes after the header byte, the fields and developer fields in order,
    /// cut by the sizes of the definition in the message's slot.
    pub body: &'a [u8],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Message<'a> {
    Definition(Box<Definition<'a>>),
    Data(DataMessage<'a>),
}

/// One file of a chain.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Segment<'a> {
    /// The header as written: 12 or 14 bytes, header CRC included.
    pub header: &'a [u8],
    pub messages: Vec<Message<'a>>,
    /// The two CRC bytes that close the segment, when the file holds them.
    pub crc: Option<&'a [u8]>,
}

/// A file as segments and a raw tail.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawFit<'a> {
    pub segments: Vec<Segment<'a>>,
    /// Every byte after the last segment that read in full, or from the point a
    /// parse stopped.
    pub tail: &'a [u8],
}

impl<'a> RawFit<'a> {
    /// Split `data` into segments and a tail. Never fails: bytes that do not
    /// read land in the tail.
    #[must_use]
    pub fn tokenise(data: &'a [u8]) -> Self {
        let mut segments = Vec::new();
        let mut at = 0;
        while at < data.len() {
            let Some((segment, end)) = read_segment(data, at) else {
                break;
            };
            segments.push(segment);
            at = end;
        }
        Self {
            segments,
            tail: &data[at..],
        }
    }

    /// The tokens written back in order.
    #[must_use]
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut out = Vec::new();
        for segment in &self.segments {
            out.extend_from_slice(segment.header);
            for message in &segment.messages {
                match message {
                    Message::Definition(d) => out.extend_from_slice(d.raw),
                    Message::Data(m) => {
                        out.push(m.header);
                        out.extend_from_slice(m.body);
                    }
                }
            }
            if let Some(crc) = segment.crc {
                out.extend_from_slice(crc);
            }
        }
        out.extend_from_slice(self.tail);
        out
    }
}

/// What a data message of one local slot is cut into.
struct Slot {
    sizes: Vec<usize>,
}

/// A segment starting at `start` and the offset it ends at, or `None` when no
/// segment header reads there. A segment whose messages stop reading early has no
/// CRC and ends where the parse stopped, so the rest of the file is the tail.
fn read_segment(data: &[u8], start: usize) -> Option<(Segment<'_>, usize)> {
    let rest = &data[start..];
    let header_len = usize::from(*rest.first()?);
    if header_len != SHORT_HEADER && header_len != LONG_HEADER {
        return None;
    }
    if rest.len() < header_len || &rest[SIGNATURE] != b".FIT" {
        return None;
    }
    let declared = u32::from_le_bytes(rest[4..8].try_into().ok()?) as usize;
    let body_start = start + header_len;
    let end = if declared == 0 {
        // A size of zero says nothing about where the data ends: it runs to the
        // closing CRC at the end of the file.
        data.len().saturating_sub(CRC_LEN).max(body_start)
    } else {
        body_start.saturating_add(declared).min(data.len())
    };

    let mut slots: [Option<Slot>; SLOTS] = std::array::from_fn(|_| None);
    let mut messages = Vec::new();
    let mut at = body_start;
    while at < end {
        let Some((message, next)) = read_message(data, at, end, &mut slots) else {
            // The rest goes to the tail: the segment is closed without a CRC at
            // the point the parse stopped.
            return Some((
                Segment {
                    header: &rest[..header_len],
                    messages,
                    crc: None,
                },
                at,
            ));
        };
        messages.push(message);
        at = next;
    }
    let crc = data.get(at..at + CRC_LEN).filter(|_| at == end);
    let after = if crc.is_some() { at + CRC_LEN } else { at };
    Some((
        Segment {
            header: &rest[..header_len],
            messages,
            crc,
        },
        after,
    ))
}

/// One message at `at`, within `end`, and the offset after it.
fn read_message<'a>(
    data: &'a [u8],
    at: usize,
    end: usize,
    slots: &mut [Option<Slot>; SLOTS],
) -> Option<(Message<'a>, usize)> {
    let byte = *data.get(at)?;
    if byte & 0x80 == 0 && byte & 0x40 != 0 {
        return read_definition(data, at, end, slots);
    }
    let (local, time_offset) = if byte & 0x80 != 0 {
        ((byte >> 5) & 0x03, Some(byte & 0x1F))
    } else {
        (byte & 0x0F, None)
    };
    let slot = slots[usize::from(local)].as_ref()?;
    let body_start = at + 1;
    let body_end = body_start + slot.sizes.iter().sum::<usize>();
    if body_end > end {
        return None;
    }
    Some((
        Message::Data(DataMessage {
            header: byte,
            time_offset,
            local,
            body: &data[body_start..body_end],
        }),
        body_end,
    ))
}

fn read_definition<'a>(
    data: &'a [u8],
    at: usize,
    end: usize,
    slots: &mut [Option<Slot>; SLOTS],
) -> Option<(Message<'a>, usize)> {
    let byte = data[at];
    let has_developer = byte & 0x20 != 0;
    let fixed = data.get(at..at + 6).filter(|_| at + 6 <= end)?;
    let big_endian = fixed[2] != 0;
    let global = if big_endian {
        u16::from_be_bytes([fixed[3], fixed[4]])
    } else {
        u16::from_le_bytes([fixed[3], fixed[4]])
    };
    let count = usize::from(fixed[5]);
    let mut cut = at + 6;
    let fields_end = cut + 3 * count;
    if fields_end > end {
        return None;
    }
    let (field_chunks, _) = data[cut..fields_end].as_chunks::<3>();
    let fields: Vec<FieldDef> = field_chunks
        .iter()
        .map(|f| FieldDef {
            number: f[0],
            size: f[1],
            base_type: f[2],
        })
        .collect();
    cut = fields_end;
    let mut developer_fields = Vec::new();
    if has_developer {
        let dev_count = usize::from(*data.get(cut).filter(|_| cut < end)?);
        let dev_end = cut + 1 + 3 * dev_count;
        if dev_end > end {
            return None;
        }
        let (dev_chunks, _) = data[cut + 1..dev_end].as_chunks::<3>();
        developer_fields = dev_chunks
            .iter()
            .map(|f| DeveloperFieldDef {
                number: f[0],
                size: f[1],
                developer_index: f[2],
            })
            .collect();
        cut = dev_end;
    }
    let local = byte & 0x0F;
    slots[usize::from(local)] = Some(Slot {
        sizes: fields
            .iter()
            .map(|f| usize::from(f.size))
            .chain(developer_fields.iter().map(|f| usize::from(f.size)))
            .collect(),
    });
    Some((
        Message::Definition(Box::new(Definition {
            raw: &data[at..cut],
            local,
            big_endian,
            global,
            fields,
            developer_fields,
        })),
        cut,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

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

    /// A definition of `global` in `local` with `(number, size, base)` fields.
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

    fn header(len: usize, data_size: u32, header_crc: Option<u16>) -> Vec<u8> {
        let mut h = vec![len as u8, 0x20, 0x54, 0x08];
        h.extend(data_size.to_le_bytes());
        h.extend(b".FIT");
        if len == LONG_HEADER {
            let value = header_crc.unwrap_or_else(|| crc(&h));
            h.extend(value.to_le_bytes());
        }
        h
    }

    fn segment(header_len: usize, data: &[u8], file_crc: Option<u16>) -> Vec<u8> {
        let mut file = header(header_len, data.len() as u32, None);
        file.extend_from_slice(data);
        let value = file_crc.unwrap_or_else(|| crc(&file));
        file.extend(value.to_le_bytes());
        file
    }

    /// A definition, a normal data message, a compressed timestamp one on a
    /// redefined slot and a developer field of NaN.
    fn ride_data() -> Vec<u8> {
        let mut d = definition(0, false, 20, &[(253, 4, 0x86), (3, 1, 0x02)]);
        d.extend([0x00, 1, 0, 0, 0, 150]);
        d.extend(definition(1, true, 20, &[(3, 2, 0x84)]));
        d.extend([0x01, 0x01, 0x2C]);
        // Slot 1 redefined with a developer field, then a compressed timestamp.
        let mut redefined = definition(1, false, 20, &[(3, 1, 0x02)]);
        redefined[0] |= 0x20;
        redefined.extend([1, 7, 4, 0]);
        d.extend(redefined);
        let mut data = vec![0x80 | (1 << 5) | 5, 0xFF];
        data.extend(f32::NAN.to_le_bytes());
        d.extend(data);
        d
    }

    fn assert_lossless(file: &[u8]) -> RawFit<'_> {
        let raw = RawFit::tokenise(file);
        assert_eq!(raw.to_bytes(), file);
        raw
    }

    #[test]
    fn a_ride_with_compressed_timestamps_and_developer_fields_round_trips() {
        let file = segment(14, &ride_data(), None);
        let raw = assert_lossless(&file);
        assert_eq!(raw.segments.len(), 1);
        assert!(raw.tail.is_empty());
        let messages = &raw.segments[0].messages;
        assert_eq!(messages.len(), 6);
        let Message::Data(compressed) = &messages[5] else {
            panic!("the last message is data");
        };
        assert_eq!(compressed.time_offset, Some(5));
        assert_eq!(compressed.local, 1);
        assert!(compressed.body.ends_with(&f32::NAN.to_le_bytes()));
        let Message::Data(big) = &messages[3] else {
            panic!("the big-endian data message");
        };
        assert_eq!(big.body, &[0x01, 0x2C][..]);
        let Message::Definition(def) = &messages[2] else {
            panic!("the big-endian definition");
        };
        assert!(def.big_endian);
        assert_eq!(def.global, 20);
    }

    #[test]
    fn invalid_values_stay_in_their_field_slices() {
        let mut d = definition(0, false, 20, &[(253, 4, 0x86)]);
        d.extend([0x00, 0xFF, 0xFF, 0xFF, 0xFF]);
        let file = segment(14, &d, None);
        let raw = assert_lossless(&file);
        let Message::Data(m) = &raw.segments[0].messages[1] else {
            panic!("data message");
        };
        assert_eq!(m.body, &[0xFF; 4][..]);
    }

    #[cfg(any(test, feature = "vault"))]
    mod boundaries {
        use super::*;

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn headers_of_twelve_and_fourteen_bytes_and_a_zero_header_crc() {
            let data = ride_data();
            for file in [segment(12, &data, None), segment(14, &data, None), {
                let mut f = header(14, data.len() as u32, Some(0));
                f.extend_from_slice(&data);
                f.extend([0, 0]);
                f
            }] {
                let raw = assert_lossless(&file);
                assert_eq!(raw.segments.len(), 1);
                assert!(raw.tail.is_empty());
                assert!(raw.segments[0].crc.is_some());
            }
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_wrong_file_crc_is_kept_as_written() {
            let file = segment(14, &ride_data(), Some(0xBEEF));
            let raw = assert_lossless(&file);
            assert_eq!(raw.segments[0].crc, Some(&[0xEF, 0xBE][..]));
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn chained_segments_and_trailing_bytes() {
            let mut file = segment(14, &ride_data(), None);
            file.extend(segment(12, &ride_data(), None));
            file.extend(segment(14, &ride_data(), None));
            file.extend([1, 2, 3]);
            let raw = assert_lossless(&file);
            assert_eq!(raw.segments.len(), 3);
            assert_eq!(raw.tail, &[1, 2, 3]);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_declared_size_of_zero_is_decomposed_to_the_closing_crc() {
            let data = ride_data();
            let mut file = header(14, 0, None);
            file.extend_from_slice(&data);
            file.extend([0x12, 0x34]);
            let raw = assert_lossless(&file);
            assert_eq!(raw.segments[0].messages.len(), 6);
            assert_eq!(raw.segments[0].crc, Some(&[0x12, 0x34][..]));
            assert!(raw.tail.is_empty());
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn truncation_at_every_length_loses_nothing() {
            let file = segment(14, &ride_data(), None);
            for len in 0..=file.len() {
                assert_lossless(&file[..len]);
            }
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn truncation_mid_message_sends_the_rest_to_the_tail() {
            let mut d = definition(0, false, 20, &[(253, 4, 0x86)]);
            d.extend([0x00, 1, 2]);
            let mut file = header(14, d.len() as u32, None);
            file.extend_from_slice(&d);
            let raw = assert_lossless(&file);
            assert_eq!(raw.segments[0].messages.len(), 1);
            assert_eq!(raw.tail, &[0x00, 1, 2]);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_data_message_with_no_definition_and_garbage_are_tail() {
            let file = segment(14, &[0x03, 1, 2, 3], None);
            let raw = assert_lossless(&file);
            assert!(raw.segments[0].messages.is_empty());
            assert!(!raw.tail.is_empty());
            let junk = [0xFFu8; 40];
            let raw = assert_lossless(&junk);
            assert!(raw.segments.is_empty());
            assert_eq!(raw.tail, &junk[..]);
            assert_lossless(&[]);
        }
    }
}
