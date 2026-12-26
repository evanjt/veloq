//! The container a tokenised FIT file is stored in, rebuilt byte for byte.
//!
//! [`encode`] takes the tokens of `veloq_import::fit_raw` and writes one deflate
//! frame holding three parts: the layout (every segment's header, the message
//! order, each definition as an index into a dictionary of distinct definitions,
//! each closing CRC as written and the raw tail), a column directory, and the
//! columns. A column holds one field of one global message across the whole file,
//! keyed by global message, field number, size, base type and byte order.
//!
//! An integer column is stored as the difference to the value before it, modulo
//! 2^n for an n-bit field, zigzagged and written as a varint, and as the raw field
//! bytes when that is not smaller. Floats, strings, byte arrays, arrays and
//! developer fields are raw bytes. Nothing is validated or rewritten, so invalid
//! values, reserved bytes and wrong CRCs come back as they went in.
//!
//! The frame carries the length and CRC-32 of what it inflates to, so a truncated
//! or damaged container is an error and never different bytes.

use std::collections::HashMap;
use std::io::{Read, Write};

use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use veloq_import::fit_raw::{Definition, DeveloperFieldDef, FieldDef, Message, RawFit};

use super::codec::{read_varint, unzigzag, write_varint, zigzag};

/// The container layout version, the first byte.
pub(super) const VERSION: u8 = 1;
/// The frame codec byte: one raw deflate stream.
const CODEC_DEFLATE: u8 = 1;
/// Version, codec, inflated length and CRC-32 of the inflated bytes.
const FRAME_HEAD: usize = 1 + 1 + 4 + 4;

const MODE_RAW: u8 = 0;
const MODE_DELTA: u8 = 1;

const FIELD_STANDARD: u8 = 0;
const FIELD_DEVELOPER: u8 = 1;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum FitColumnsError {
    #[error("the container is shorter than its header")]
    Truncated,
    #[error("the container version or frame codec is not known")]
    Unsupported,
    #[error("the frame does not inflate to the length it declares")]
    BadFrame,
    #[error("the inflated bytes do not match their checksum")]
    BadChecksum,
    #[error("the container's layout or columns do not read")]
    Malformed,
}

pub(super) type Result<T> = std::result::Result<T, FitColumnsError>;

/// Which column a field's bytes sit in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct ColumnKey {
    kind: u8,
    global: u16,
    number: u8,
    size: u8,
    /// The base type byte, or the developer index of a developer field.
    base: u8,
    big_endian: bool,
}

/// The width in bytes of an integer base type.
fn integer_width(base_type: u8) -> Option<usize> {
    match base_type {
        0x00 | 0x01 | 0x02 | 0x0A => Some(1),
        0x83 | 0x84 | 0x8B => Some(2),
        0x85 | 0x86 | 0x8C => Some(4),
        0x8E..=0x90 => Some(8),
        _ => None,
    }
}

impl ColumnKey {
    /// The width of each value when the column can be delta coded: a standard
    /// field of an integer type holding exactly one value.
    fn delta_width(self) -> Option<usize> {
        if self.kind != FIELD_STANDARD {
            return None;
        }
        integer_width(self.base).filter(|w| *w == usize::from(self.size))
    }

    fn write(self, out: &mut Vec<u8>) {
        out.push(self.kind);
        out.extend(self.global.to_le_bytes());
        out.extend([self.number, self.size, self.base, u8::from(self.big_endian)]);
    }

    fn read(r: &mut Reader) -> Result<Self> {
        let kind = r.byte()?;
        let global = u16::from_le_bytes(r.take(2)?.try_into().map_err(|_| malformed())?);
        let [number, size, base, big_endian] = r.take(4)?.try_into().map_err(|_| malformed())?;
        if kind > FIELD_DEVELOPER || big_endian > 1 {
            return Err(malformed());
        }
        Ok(Self {
            kind,
            global,
            number,
            size,
            base,
            big_endian: big_endian == 1,
        })
    }
}

pub(super) fn malformed() -> FitColumnsError {
    FitColumnsError::Malformed
}

pub(super) struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    pub(super) fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, pos: 0 }
    }

    pub(super) fn byte(&mut self) -> Result<u8> {
        let b = *self.bytes.get(self.pos).ok_or_else(malformed)?;
        self.pos += 1;
        Ok(b)
    }

    pub(super) fn varint(&mut self) -> Result<u64> {
        read_varint(self.bytes, &mut self.pos).ok_or_else(malformed)
    }

    pub(super) fn len(&mut self) -> Result<usize> {
        usize::try_from(self.varint()?).map_err(|_| malformed())
    }

    pub(super) fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let end = self.pos.checked_add(n).ok_or_else(malformed)?;
        let slice = self.bytes.get(self.pos..end).ok_or_else(malformed)?;
        self.pos = end;
        Ok(slice)
    }

    pub(super) fn finished(&self) -> bool {
        self.pos == self.bytes.len()
    }
}

fn write_len(out: &mut Vec<u8>, n: usize) {
    write_varint(out, n as u64);
}

fn is_definition(header: u8) -> bool {
    header & 0x80 == 0 && header & 0x40 != 0
}

fn read_value(bytes: &[u8], big_endian: bool) -> u64 {
    let fold = |acc: u64, &b: &u8| (acc << 8) | u64::from(b);
    if big_endian {
        bytes.iter().fold(0, fold)
    } else {
        bytes.iter().rev().fold(0, fold)
    }
}

fn write_value(out: &mut Vec<u8>, value: u64, width: usize, big_endian: bool) {
    let le = value.to_le_bytes();
    if big_endian {
        out.extend(le[..width].iter().rev());
    } else {
        out.extend_from_slice(&le[..width]);
    }
}

fn mask(width: usize) -> u64 {
    if width >= 8 {
        u64::MAX
    } else {
        (1u64 << (8 * width)) - 1
    }
}

/// The distinct definitions in first-use order and the column each field of the
/// file goes to, in first-use order.
#[derive(Default)]
struct Columns {
    index: HashMap<ColumnKey, usize>,
    keys: Vec<ColumnKey>,
    raw: Vec<Vec<u8>>,
}

impl Columns {
    fn push(&mut self, key: ColumnKey, bytes: &[u8]) {
        let next = self.keys.len();
        let at = *self.index.entry(key).or_insert(next);
        if at == next {
            self.keys.push(key);
            self.raw.push(Vec::new());
        }
        self.raw[at].extend_from_slice(bytes);
    }
}

fn field_keys(def: &Definition) -> (Vec<ColumnKey>, Vec<ColumnKey>) {
    definition_keys(
        def.global,
        def.big_endian,
        &def.fields,
        &def.developer_fields,
    )
}

fn definition_keys(
    global: u16,
    big_endian: bool,
    fields: &[FieldDef],
    developer_fields: &[DeveloperFieldDef],
) -> (Vec<ColumnKey>, Vec<ColumnKey>) {
    let standard = fields
        .iter()
        .map(|f| ColumnKey {
            kind: FIELD_STANDARD,
            global,
            number: f.number,
            size: f.size,
            base: f.base_type,
            big_endian,
        })
        .collect();
    let developer = developer_fields
        .iter()
        .map(|f| ColumnKey {
            kind: FIELD_DEVELOPER,
            global,
            number: f.number,
            size: f.size,
            base: f.developer_index,
            big_endian,
        })
        .collect();
    (standard, developer)
}

/// Write `tokens` as a container.
///
/// # Panics
///
/// When `tokens` do not come from `RawFit::tokenise` (a data message whose slot
/// has no definition), or hold a file of 4 GiB or more.
#[must_use]
pub fn encode(tokens: &RawFit<'_>) -> Vec<u8> {
    let mut layout = Vec::new();
    let mut dictionary: Vec<&[u8]> = Vec::new();
    let mut dictionary_index: HashMap<&[u8], usize> = HashMap::new();
    let mut columns = Columns::default();

    write_len(&mut layout, tokens.segments.len());
    for segment in &tokens.segments {
        write_len(&mut layout, segment.header.len());
        layout.extend_from_slice(segment.header);
        write_len(&mut layout, segment.messages.len());
        let mut slots: [Option<(Vec<ColumnKey>, Vec<ColumnKey>)>; 16] =
            std::array::from_fn(|_| None);
        for message in &segment.messages {
            match message {
                Message::Definition(def) => {
                    layout.push(def.raw[0]);
                    let next = dictionary.len();
                    let id = *dictionary_index.entry(def.raw).or_insert(next);
                    if id == next {
                        dictionary.push(def.raw);
                    }
                    write_len(&mut layout, id);
                    slots[usize::from(def.local)] = Some(field_keys(def));
                }
                Message::Data(data) => {
                    layout.push(data.header);
                    let (standard, developer) = slots[usize::from(data.local)]
                        .as_ref()
                        .expect("the tokeniser reads a data message only after its definition");
                    let mut rest = data.body;
                    for key in standard.iter().chain(developer) {
                        let (bytes, after) = rest.split_at(usize::from(key.size));
                        columns.push(*key, bytes);
                        rest = after;
                    }
                }
            }
        }
        match segment.crc {
            Some(crc) => {
                layout.push(1);
                layout.extend_from_slice(crc);
            }
            None => layout.push(0),
        }
    }
    write_len(&mut layout, tokens.tail.len());
    layout.extend_from_slice(tokens.tail);

    let mut payload = Vec::new();
    write_len(&mut payload, layout.len());
    payload.extend(layout);
    write_len(&mut payload, dictionary.len());
    for raw in &dictionary {
        write_len(&mut payload, raw.len());
        payload.extend_from_slice(raw);
    }
    write_len(&mut payload, columns.keys.len());
    let mut stored = Vec::new();
    for (key, raw) in columns.keys.iter().zip(&columns.raw) {
        let (mode, count, bytes) = encode_column(*key, raw);
        key.write(&mut payload);
        payload.push(mode);
        write_len(&mut payload, count);
        write_len(&mut payload, bytes.len());
        stored.push(bytes);
    }
    for bytes in stored {
        payload.extend(bytes);
    }
    frame(&payload)
}

/// The mode, the number of values and the bytes a column is stored as.
fn encode_column(key: ColumnKey, raw: &[u8]) -> (u8, usize, Vec<u8>) {
    let size = usize::from(key.size);
    let count = raw.len().checked_div(size).unwrap_or(0);
    let Some(width) = key.delta_width() else {
        return (MODE_RAW, count, raw.to_vec());
    };
    let shift = u32::try_from(64 - 8 * width).expect("a width is at most eight bytes");
    let mut delta = Vec::new();
    let mut previous = 0u64;
    for chunk in raw.chunks_exact(width) {
        let value = read_value(chunk, key.big_endian);
        let diff = value.wrapping_sub(previous) & mask(width);
        let signed = (diff << shift).cast_signed() >> shift;
        write_varint(&mut delta, zigzag(signed));
        previous = value;
    }
    if delta.len() < raw.len() {
        (MODE_DELTA, count, delta)
    } else {
        (MODE_RAW, count, raw.to_vec())
    }
}

pub(super) fn frame(payload: &[u8]) -> Vec<u8> {
    #[cfg(test)]
    super::originals::count_deflate();
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::best());
    encoder
        .write_all(payload)
        .expect("writing to a vector does not fail");
    let deflated = encoder
        .finish()
        .expect("finishing a vector writer does not fail");
    let mut out = Vec::with_capacity(FRAME_HEAD + deflated.len());
    out.extend([VERSION, CODEC_DEFLATE]);
    out.extend(
        u32::try_from(payload.len())
            .expect("a stored file is under 4 GiB")
            .to_le_bytes(),
    );
    out.extend(crc32fast::hash(payload).to_le_bytes());
    out.extend(deflated);
    out
}

pub(super) fn unframe(bytes: &[u8]) -> Result<Vec<u8>> {
    if bytes.len() < FRAME_HEAD {
        return Err(FitColumnsError::Truncated);
    }
    if bytes[0] != VERSION || bytes[1] != CODEC_DEFLATE {
        return Err(FitColumnsError::Unsupported);
    }
    let declared = u32::from_le_bytes(bytes[2..6].try_into().expect("four bytes")) as usize;
    let crc = u32::from_le_bytes(bytes[6..10].try_into().expect("four bytes"));
    let mut inflated = Vec::new();
    // One byte past the declared length shows a stream that holds more.
    DeflateDecoder::new(&bytes[FRAME_HEAD..])
        .take(declared as u64 + 1)
        .read_to_end(&mut inflated)
        .map_err(|_| FitColumnsError::BadFrame)?;
    if inflated.len() != declared {
        return Err(FitColumnsError::BadFrame);
    }
    if crc32fast::hash(&inflated) != crc {
        return Err(FitColumnsError::BadChecksum);
    }
    Ok(inflated)
}

/// A definition message read back from its raw bytes.
struct ReadDefinition {
    local: u8,
    standard: Vec<ColumnKey>,
    developer: Vec<ColumnKey>,
}

fn read_definition(raw: &[u8]) -> Result<ReadDefinition> {
    let mut r = Reader::new(raw);
    let header = r.byte()?;
    if !is_definition(header) {
        return Err(malformed());
    }
    r.byte()?;
    let big_endian = r.byte()? != 0;
    let global_bytes: [u8; 2] = r.take(2)?.try_into().map_err(|_| malformed())?;
    let global = if big_endian {
        u16::from_be_bytes(global_bytes)
    } else {
        u16::from_le_bytes(global_bytes)
    };
    let count = usize::from(r.byte()?);
    let fields: Vec<FieldDef> = r
        .take(3 * count)?
        .as_chunks::<3>()
        .0
        .iter()
        .map(|[number, size, base_type]| FieldDef {
            number: *number,
            size: *size,
            base_type: *base_type,
        })
        .collect();
    let mut developer_fields = Vec::new();
    if header & 0x20 != 0 {
        let count = usize::from(r.byte()?);
        developer_fields = r
            .take(3 * count)?
            .as_chunks::<3>()
            .0
            .iter()
            .map(|[number, size, developer_index]| DeveloperFieldDef {
                number: *number,
                size: *size,
                developer_index: *developer_index,
            })
            .collect();
    }
    if !r.finished() {
        return Err(malformed());
    }
    let (standard, developer) = definition_keys(global, big_endian, &fields, &developer_fields);
    Ok(ReadDefinition {
        local: header & 0x0F,
        standard,
        developer,
    })
}

/// One column's raw field bytes and how far the layout has read into them.
struct ColumnCursor {
    size: usize,
    raw: Vec<u8>,
    at: usize,
}

fn decode_column(key: ColumnKey, mode: u8, count: usize, stored: &[u8]) -> Result<Vec<u8>> {
    let size = usize::from(key.size);
    match mode {
        MODE_RAW => {
            let expected = count.checked_mul(size).ok_or_else(malformed)?;
            if stored.len() != expected {
                return Err(malformed());
            }
            Ok(stored.to_vec())
        }
        MODE_DELTA => {
            let width = key.delta_width().ok_or_else(malformed)?;
            // Each value takes at least one byte of the stream.
            if count > stored.len() {
                return Err(malformed());
            }
            let mut r = Reader::new(stored);
            let mut out = Vec::with_capacity(count * width);
            let mut previous = 0u64;
            for _ in 0..count {
                let signed = unzigzag(r.varint()?);
                previous = previous.wrapping_add(signed.cast_unsigned()) & mask(width);
                write_value(&mut out, previous, width, key.big_endian);
            }
            if !r.finished() {
                return Err(malformed());
            }
            Ok(out)
        }
        _ => Err(malformed()),
    }
}

/// What a container's payload holds, before any column is expanded.
struct Parts<'a> {
    layout: &'a [u8],
    dictionary: Vec<(Vec<u8>, ReadDefinition)>,
    /// Each column's key, mode, value count and stored bytes, in first-use order.
    entries: Vec<(ColumnKey, u8, usize, &'a [u8])>,
}

fn read_parts(payload: &[u8]) -> Result<Parts<'_>> {
    let mut r = Reader::new(payload);
    let layout_len = r.len()?;
    let layout = r.take(layout_len)?;

    let dictionary_len = r.len()?;
    let mut dictionary = Vec::new();
    for _ in 0..dictionary_len.min(payload.len()) {
        let len = r.len()?;
        dictionary.push(read_definition_with_raw(r.take(len)?)?);
    }
    if dictionary.len() != dictionary_len {
        return Err(malformed());
    }

    let column_count = r.len()?;
    let mut directory = Vec::new();
    for _ in 0..column_count.min(payload.len()) {
        let key = ColumnKey::read(&mut r)?;
        let mode = r.byte()?;
        let count = r.len()?;
        let stored_len = r.len()?;
        directory.push((key, mode, count, stored_len));
    }
    if directory.len() != column_count {
        return Err(malformed());
    }
    let mut entries = Vec::with_capacity(directory.len());
    for (key, mode, count, stored_len) in directory {
        entries.push((key, mode, count, r.take(stored_len)?));
    }
    if !r.finished() {
        return Err(malformed());
    }
    Ok(Parts {
        layout,
        dictionary,
        entries,
    })
}

/// Rebuild the file `encode` was given the tokens of.
///
/// # Errors
///
/// When the container is truncated, damaged or of a version this reader does
/// not know: never different bytes.
pub fn decode(bytes: &[u8]) -> Result<Vec<u8>> {
    let payload = unframe(bytes)?;
    let parts = read_parts(&payload)?;
    let mut cursors = Vec::with_capacity(parts.entries.len());
    let mut index = HashMap::new();
    for (key, mode, count, stored) in &parts.entries {
        let raw = decode_column(*key, *mode, *count, stored)?;
        if index.insert(*key, cursors.len()).is_some() {
            return Err(malformed());
        }
        cursors.push(ColumnCursor {
            size: usize::from(key.size),
            raw,
            at: 0,
        });
    }

    let out = rebuild(parts.layout, &parts.dictionary, &index, &mut cursors)?;
    if cursors.iter().any(|c| c.at != c.raw.len()) {
        return Err(malformed());
    }
    Ok(out)
}

/// One standard field of one message, every value the file holds for it, as the
/// raw field bytes back to back in file order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Column {
    /// The bytes of one field in a message: a count of values times their width.
    pub size: u8,
    pub base_type: u8,
    pub big_endian: bool,
    pub raw: Vec<u8>,
}

/// The columns holding field `field` of the message with global number
/// `global`, without rebuilding the file. A field a file defines with another
/// size, base type or byte order is a column of its own, in first-use order.
/// Developer fields are not included.
///
/// # Errors
///
/// When the container is truncated, damaged or of a version this reader does
/// not know.
pub fn columns_of(bytes: &[u8], global: u16, field: u8) -> Result<Vec<Column>> {
    let payload = unframe(bytes)?;
    let parts = read_parts(&payload)?;
    let mut columns = Vec::new();
    for (key, mode, count, stored) in &parts.entries {
        if key.kind == FIELD_STANDARD && key.global == global && key.number == field {
            columns.push(Column {
                size: key.size,
                base_type: key.base,
                big_endian: key.big_endian,
                raw: decode_column(*key, *mode, *count, stored)?,
            });
        }
    }
    Ok(columns)
}

/// The `hrv` message's global number and its `time` field.
const HRV_MESSAGE: u16 = 78;
const HRV_TIME: u8 = 0;
const UINT16_BASE: u8 = 0x84;
const UINT16_INVALID: u16 = 0xFFFF;

/// The beat intervals of the `hrv` messages, in seconds and in file order. A slot
/// the device left unset (the invalid value of its type) is `None`, so a gap
/// stays a gap.
///
/// # Errors
///
/// When the container is truncated, damaged or of a version this reader does
/// not know.
pub fn hrv_beat_intervals(bytes: &[u8]) -> Result<Vec<Option<f64>>> {
    Ok(beats_of(&columns_of(bytes, HRV_MESSAGE, HRV_TIME)?))
}

/// The beat intervals of a file's tokens, the values [`hrv_beat_intervals`]
/// gives for the container [`encode`] writes from the same tokens, in the same
/// order. The fields are read where they sit, grouped as the container groups
/// them, so the file is not encoded to answer.
#[must_use]
pub fn hrv_beat_intervals_of_tokens(tokens: &RawFit<'_>) -> Vec<Option<f64>> {
    let mut columns: Vec<(ColumnKey, Vec<u8>)> = Vec::new();
    for segment in &tokens.segments {
        let mut slots: [Option<(Vec<ColumnKey>, Vec<ColumnKey>)>; 16] =
            std::array::from_fn(|_| None);
        for message in &segment.messages {
            match message {
                Message::Definition(def) => slots[usize::from(def.local)] = Some(field_keys(def)),
                Message::Data(data) => {
                    let Some((standard, developer)) = &slots[usize::from(data.local)] else {
                        continue;
                    };
                    let mut rest = data.body;
                    for key in standard.iter().chain(developer) {
                        let size = usize::from(key.size);
                        if rest.len() < size {
                            break;
                        }
                        let (bytes, after) = rest.split_at(size);
                        if key.kind == FIELD_STANDARD
                            && key.global == HRV_MESSAGE
                            && key.number == HRV_TIME
                        {
                            match columns.iter_mut().find(|(known, _)| known == key) {
                                Some((_, raw)) => raw.extend_from_slice(bytes),
                                None => columns.push((*key, bytes.to_vec())),
                            }
                        }
                        rest = after;
                    }
                }
            }
        }
    }
    let columns: Vec<Column> = columns
        .into_iter()
        .map(|(key, raw)| Column {
            size: key.size,
            base_type: key.base,
            big_endian: key.big_endian,
            raw,
        })
        .collect();
    beats_of(&columns)
}

/// The beat intervals held in the `time` columns of `hrv` messages, in column
/// order and then in file order within each column.
fn beats_of(columns: &[Column]) -> Vec<Option<f64>> {
    let mut beats = Vec::new();
    for column in columns {
        if column.base_type != UINT16_BASE {
            continue;
        }
        for &pair in column.raw.as_chunks::<2>().0 {
            let value = if column.big_endian {
                u16::from_be_bytes(pair)
            } else {
                u16::from_le_bytes(pair)
            };
            beats.push((value != UINT16_INVALID).then(|| f64::from(value) / 1000.0));
        }
    }
    beats
}

fn read_definition_with_raw(raw: &[u8]) -> Result<(Vec<u8>, ReadDefinition)> {
    let def = read_definition(raw)?;
    Ok((raw.to_vec(), def))
}

fn rebuild(
    layout: &[u8],
    dictionary: &[(Vec<u8>, ReadDefinition)],
    index: &HashMap<ColumnKey, usize>,
    cursors: &mut [ColumnCursor],
) -> Result<Vec<u8>> {
    let mut r = Reader::new(layout);
    let mut out = Vec::new();
    let segments = r.len()?;
    for _ in 0..segments {
        let header_len = r.len()?;
        out.extend_from_slice(r.take(header_len)?);
        let messages = r.len()?;
        let mut slots: [Option<usize>; 16] = [None; 16];
        for _ in 0..messages {
            let header = r.byte()?;
            if is_definition(header) {
                let id = r.len()?;
                let (raw, def) = dictionary.get(id).ok_or_else(malformed)?;
                if raw[0] != header {
                    return Err(malformed());
                }
                out.extend_from_slice(raw);
                slots[usize::from(def.local)] = Some(id);
            } else {
                out.push(header);
                let local = if header & 0x80 != 0 {
                    (header >> 5) & 0x03
                } else {
                    header & 0x0F
                };
                let id = slots[usize::from(local)].ok_or_else(malformed)?;
                let def = &dictionary[id].1;
                for key in def.standard.iter().chain(&def.developer) {
                    let column = &mut cursors[*index.get(key).ok_or_else(malformed)?];
                    let end = column.at + column.size;
                    out.extend_from_slice(column.raw.get(column.at..end).ok_or_else(malformed)?);
                    column.at = end;
                }
            }
        }
        match r.byte()? {
            0 => {}
            1 => out.extend_from_slice(r.take(2)?),
            _ => return Err(malformed()),
        }
    }
    let tail_len = r.len()?;
    out.extend_from_slice(r.take(tail_len)?);
    if !r.finished() {
        return Err(malformed());
    }
    Ok(out)
}

#[cfg(test)]
#[path = "tests/fit_columns.rs"]
mod tests;
