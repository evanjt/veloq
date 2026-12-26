//! FIT activity files read without a library: the file's type from its first
//! message, a peek at the ride it holds without decoding its records, and the
//! full decode into the activity a stored ride is made of.
//!
//! Every enum field is left as its number, which is what the profile's tables
//! key on. A file comes from outside, so a malformed one settles as an error and
//! never as a panic.

use std::io::Cursor;

/// Errors from parsing a FIT binary file.
#[derive(Debug, thiserror::Error)]
pub enum FitParseError {
    #[error("FIT bytes empty")]
    Empty,
    #[error("FIT decode failed: {0}")]
    Decode(String),
    /// The file decodes but holds no session and no start: a monitoring,
    /// metrics or settings file rather than a recording.
    #[error("the file holds no activity")]
    NoActivity,
}

/// Decode a FIT file with every enum field left as its number.
///
/// By default the decoder names a one-element enum field, so a `category`
/// written with a single slot arrived as `"squat"` while the same field written
/// with three slots arrived as numbers. The numbers are what the category and
/// set type tables below key on, whichever way the device wrote the field.
///
/// The file comes from outside, so a malformed one has to settle as an error.
/// The decoder slices the header to the size the file's first byte claims, so a
/// claim past the end of the file is refused before it is called, and any other
/// panic inside it is caught and returned as a decode error.
pub fn decode(data: &[u8]) -> Result<Vec<fitparser::FitDataRecord>, FitParseError> {
    note_decode();
    refuse_short_header(data)?;
    let options = [fitparser::de::DecodeOption::ReturnNumericEnumValues]
        .into_iter()
        .collect();
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        fitparser::de::from_reader_with_options(&mut Cursor::new(data), &options)
    }))
    .map_err(|_| FitParseError::Decode("decoder panicked".to_string()))?
    .map_err(|e| FitParseError::Decode(e.to_string()))
}

/// The most data messages one file may hold. A message of one-byte fields is
/// two bytes in a file and a decoded record is far larger, so the count bounds
/// the work a crafted file asks for.
pub const MAX_MESSAGES: usize = 2_000_000;

/// The most `record` samples one activity may keep.
pub const MAX_SAMPLES: usize = 1_000_000;

/// Decode one data message with its developer fields dropped, so the readers
/// see the native fields only.
///
/// A developer field takes the name its `field_description` gives it, and an app
/// can give it the name of a native field: `heart_rate`, `cadence`, `power`,
/// `distance`. The decoder appends developer fields after the native ones, so a
/// reader that keys on names would take the app's figure, in the app's unit,
/// over the device's. Every reader here keys on native names, so the developer
/// fields are dropped before the message is decoded. [`decode`] keeps them,
/// since it returns every field of the file.
fn decode_native(
    processor: &mut fitparser::de::FitStreamProcessor,
    mut message: fitparser::de::FitDataMessage,
) -> fitparser::Result<fitparser::FitDataRecord> {
    message.developer_fields.clear();
    processor.decode_message(message)
}

/// Decode a FIT file one message at a time, handing each message of a named
/// type to `each` and dropping it before the next is read, so memory does not
/// grow with the number of messages. Enum fields stay numbers, and fields and
/// messages the profile does not name are left out, developer fields among
/// them. A file with more than [`MAX_MESSAGES`] messages is refused. The same
/// refusals as [`decode`] apply.
pub fn for_each_record(
    data: &[u8],
    each: impl FnMut(&fitparser::FitDataRecord) -> Result<(), FitParseError>,
) -> Result<(), FitParseError> {
    walk_records(data, &[], &[], each)
}

/// [`for_each_record`] with the developer fields named in `names` kept on the messages of the
/// `keep` types, for a reader that looks a developer field up by the name an app gave it.
/// Every other developer field is dropped, so one an app named after a native field never
/// replaces or fills the device's reading.
pub fn for_each_record_keeping_developer(
    data: &[u8],
    keep: &[fitparser::profile::MesgNum],
    names: &[&str],
    each: impl FnMut(&fitparser::FitDataRecord) -> Result<(), FitParseError>,
) -> Result<(), FitParseError> {
    walk_records(data, keep, names, each)
}

/// The name a `field_description` record gives its developer field, keyed by the developer
/// index and field number its values are written under.
fn described_field(record: &fitparser::FitDataRecord) -> Option<((u8, u8), String)> {
    let (mut index, mut number, mut name) = (None, None, None);
    for field in record.fields() {
        match (field.name(), field.value()) {
            ("developer_data_index", fitparser::Value::UInt8(v)) => index = Some(*v),
            ("field_definition_number", fitparser::Value::UInt8(v)) => number = Some(*v),
            ("field_name", fitparser::Value::String(v)) => name = Some(v.clone()),
            _ => {}
        }
    }
    Some(((index?, number?), name?))
}

fn walk_records(
    data: &[u8],
    keep: &[fitparser::profile::MesgNum],
    names: &[&str],
    mut each: impl FnMut(&fitparser::FitDataRecord) -> Result<(), FitParseError>,
) -> Result<(), FitParseError> {
    use fitparser::de::{DecodeOption, FitObject, FitStreamProcessor};
    note_decode();
    refuse_short_header(data)?;
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let failed = |e: fitparser::Error| FitParseError::Decode(e.to_string());
        let mut processor = FitStreamProcessor::new();
        processor.add_option(DecodeOption::ReturnNumericEnumValues);
        processor.add_option(DecodeOption::DropUnknownFields);
        let mut input = data;
        let mut messages = 0usize;
        let mut described = std::collections::HashMap::new();
        while !input.is_empty() {
            let (rest, object) = processor.deserialize_next(input).map_err(failed)?;
            input = rest;
            match object {
                FitObject::Crc(_) => {
                    processor.reset();
                    described.clear();
                }
                FitObject::DataMessage(message) => {
                    messages += 1;
                    if messages > MAX_MESSAGES {
                        return Err(FitParseError::Decode(format!(
                            "the file holds more than {MAX_MESSAGES} messages"
                        )));
                    }
                    // An unnamed message is still decoded: a compressed
                    // header's time offset reads against the last full time.
                    let kind = fitparser::profile::MesgNum::from(message.global_message_number());
                    let record = if keep.contains(&kind) {
                        let mut message = message;
                        message.developer_fields.retain(|key, _| {
                            described
                                .get(key)
                                .is_some_and(|name: &String| names.contains(&name.as_str()))
                        });
                        processor.decode_message(message)
                    } else {
                        decode_native(&mut processor, message)
                    }
                    .map_err(failed)?;
                    if kind == fitparser::profile::MesgNum::FieldDescription
                        && let Some((key, name)) = described_field(&record)
                    {
                        described.insert(key, name);
                    }
                    if fitparser::profile::MesgNum::is_named_variant(record.kind().as_i64()) {
                        each(&record)?;
                    }
                }
                FitObject::Header(_) | FitObject::DefinitionMessage(_) => {}
            }
        }
        Ok(())
    }))
    .map_err(|_| FitParseError::Decode("decoder panicked".to_string()))?
}

/// The `file_id` type of a file that is not an activity: 4 is an activity.
pub const FILE_TYPE_ACTIVITY: u8 = 4;

/// The most messages read looking for the `file_id`. A watch writes a few
/// messages of another kind ahead of it in its monitoring and metrics files,
/// and a file with none is not walked to its end.
const FILE_ID_SEARCH: usize = 64;

/// What a definition message says the data messages of its slot hold.
#[derive(Clone, Copy)]
struct Slot {
    global: u16,
    /// The bytes after a data message's header byte.
    size: usize,
    /// Where field 0, the `file_id` type, sits in those bytes.
    type_at: Option<usize>,
}

/// The type the `file_id` of a FIT file gives the file: 4 an activity, 6 a
/// course, 2 settings, 32 monitoring. The messages ahead of it are stepped
/// over by the sizes their definitions declare. `None` when no `file_id` that
/// carries a type is found among the first messages, and then the file is
/// read as before.
pub fn file_type(data: &[u8]) -> Option<u8> {
    let mut at = usize::from(*data.first()?);
    let mut slots: [Option<Slot>; 16] = [None; 16];
    for _ in 0..FILE_ID_SEARCH {
        let header = *data.get(at)?;
        let local = if header & 0x80 != 0 {
            (header >> 5) & 0x03
        } else if header & 0x40 != 0 {
            let (slot, next) = definition_at(data, at)?;
            slots[usize::from(header & 0x0F)] = Some(slot);
            at = next;
            continue;
        } else {
            header & 0x0F
        };
        let slot = slots[usize::from(local)]?;
        if slot.global == 0 {
            let value = *data.get(at + 1 + slot.type_at?)?;
            return (value != 0xFF).then_some(value);
        }
        at += 1 + slot.size;
    }
    None
}

/// The definition message at `at` and the offset after it.
fn definition_at(data: &[u8], at: usize) -> Option<(Slot, usize)> {
    let little_endian = *data.get(at + 2)? == 0;
    let global = [*data.get(at + 3)?, *data.get(at + 4)?];
    let global = if little_endian {
        u16::from_le_bytes(global)
    } else {
        u16::from_be_bytes(global)
    };
    let count = usize::from(*data.get(at + 5)?);
    let mut size = 0;
    let mut type_at = None;
    for i in 0..count {
        let field = at + 6 + 3 * i;
        let (number, field_size) = (*data.get(field)?, usize::from(*data.get(field + 1)?));
        if number == 0 && field_size == 1 {
            type_at = Some(size);
        }
        size += field_size;
    }
    let mut next = at + 6 + 3 * count;
    if data[at] & 0x20 != 0 {
        let developer = usize::from(*data.get(next)?);
        for i in 0..developer {
            size += usize::from(*data.get(next + 2 + 3 * i)?);
        }
        next += 1 + 3 * developer;
    }
    Some((
        Slot {
            global,
            size,
            type_at,
        },
        next,
    ))
}

#[cfg(feature = "decode-count")]
thread_local! {
    static DECODES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// The files decoded or peeked on this thread, for the tests that hold a path
/// to doing neither.
#[cfg(feature = "decode-count")]
pub fn decodes() -> usize {
    DECODES.with(std::cell::Cell::get)
}

/// Count one file read past its header, when the count is built.
pub(crate) fn note_decode() {
    #[cfg(feature = "decode-count")]
    DECODES.with(|n| n.set(n.get() + 1));
}

/// Refuse a file whose header claims more bytes than it has, which the decoder
/// would slice past.
fn refuse_short_header(data: &[u8]) -> Result<(), FitParseError> {
    let claimed = data.first().map_or(0, |&size| usize::from(size));
    if data.len() < claimed {
        return Err(FitParseError::Decode(format!(
            "header claims {claimed} bytes in a {}-byte file",
            data.len()
        )));
    }
    Ok(())
}

/// The FIT CRC-16 the SDK specifies.
pub fn crc(bytes: &[u8]) -> u16 {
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

/// How a FIT file ends, against the size each header declares and the
/// checksum that closes it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Closing {
    /// Each file in the bytes, one or several chained, is whole and its
    /// closing checksum matches.
    Whole,
    /// The bytes end before a header's declared size and its checksum: a copy
    /// that stopped early, at a message boundary or not.
    Cut,
    /// A file is whole and its checksum does not match its bytes, or a header
    /// is not a FIT header.
    Mismatch,
}

/// How the FIT bytes `data` end. [`walk_records`] resets on a checksum and
/// never requires one, so a file cut at a message boundary decodes. This is the
/// check that does require it.
pub fn closing(data: &[u8]) -> Closing {
    const SHORTEST_HEADER: usize = 12;
    if data.is_empty() {
        return Closing::Cut;
    }
    let mut rest = data;
    while !rest.is_empty() {
        let header = usize::from(rest[0]);
        if rest.len() < SHORTEST_HEADER.max(header) {
            return Closing::Cut;
        }
        if header < SHORTEST_HEADER || &rest[8..12] != b".FIT" {
            return Closing::Mismatch;
        }
        let size = u32::from_le_bytes([rest[4], rest[5], rest[6], rest[7]]) as usize;
        let Some(end) = header.checked_add(size).and_then(|n| n.checked_add(2)) else {
            return Closing::Cut;
        };
        if rest.len() < end {
            return Closing::Cut;
        }
        let stored = u16::from_le_bytes([rest[end - 2], rest[end - 1]]);
        if crc(&rest[..end - 2]) != stored {
            return Closing::Mismatch;
        }
        rest = &rest[end..];
    }
    Closing::Whole
}

/// What a FIT file says about the ride it holds, read without decoding its
/// records: the same start, sport, clock and device figures
/// [`parse_fit_activity`] reads, with a count of the records and whether any
/// carries a position.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FitPeek {
    /// The first session's start, else the first record's time.
    pub start_unix: Option<i64>,
    pub utc_offset_secs: Option<i64>,
    /// The sport every session shares, as [`FitActivity::sport`].
    pub sport: Option<u8>,
    pub sub_sport: Option<u8>,
    /// Whether the sessions name more than one sport, as
    /// [`FitActivity::multisport`].
    pub multisport: bool,
    pub serial_number: Option<u64>,
    pub time_created: Option<i64>,
    /// `record` messages in the file.
    pub records: u32,
    /// Whether a record carries a valid position.
    pub positioned: bool,
    /// The wall-clock seconds of every session, summed.
    pub elapsed_secs: Option<f64>,
    /// The metres of every session, summed.
    pub distance: Option<f64>,
}

/// The `record` message's position fields, by number.
const RECORD_POSITION_LAT: u8 = 0;
const RECORD_POSITION_LONG: u8 = 1;
/// The field every message keeps its full timestamp in.
const TIMESTAMP_FIELD: u8 = 253;

/// Read what a FIT file says about its ride from its messages as they stream
/// past: the `file_id`, `session` and `activity` messages are decoded, and a
/// `record` is only counted and timed from its raw fields. The file's checksum
/// is checked as a decode checks it, so a damaged file is an error here too,
/// and one with no session and no start is [`FitParseError::NoActivity`], as
/// its decode is.
pub fn peek(data: &[u8]) -> Result<FitPeek, FitParseError> {
    note_decode();
    if data.is_empty() {
        return Err(FitParseError::Empty);
    }
    refuse_short_header(data)?;
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| peek_stream(data)))
        .map_err(|_| FitParseError::Decode("decoder panicked".to_string()))?
}

/// The full time a message carries, from its own timestamp field or from the
/// five-bit offset a compressed header gives against the last full one.
fn message_time(message: &fitparser::de::FitDataMessage, last: &mut Option<u32>) -> Option<u32> {
    if let Some(fitparser::Value::UInt32(at)) = message.fields().get(&TIMESTAMP_FIELD) {
        *last = Some(*at);
        return Some(*at);
    }
    let offset = u32::from(message.time_offset()?);
    let previous = (*last)?;
    let at = previous + (offset.wrapping_sub(previous & 0x1F) & 0x1F);
    *last = Some(at);
    Some(at)
}

fn peek_stream(mut input: &[u8]) -> Result<FitPeek, FitParseError> {
    use fitparser::de::{DecodeOption, FitObject, FitStreamProcessor};
    use fitparser::profile::MesgNum;
    let failed = |e: fitparser::Error| FitParseError::Decode(e.to_string());
    let mut processor = FitStreamProcessor::new();
    processor.add_option(DecodeOption::ReturnNumericEnumValues);
    let mut out = FitPeek::default();
    let mut file = FitActivity::default();
    let mut sessions = Vec::new();
    let mut clock = (None, None);
    let mut first_record = None;
    let mut last_time = None;
    while !input.is_empty() {
        let (rest, object) = processor.deserialize_next(input).map_err(failed)?;
        input = rest;
        let message = match object {
            FitObject::Crc(_) => {
                processor.reset();
                continue;
            }
            FitObject::DataMessage(message) => message,
            FitObject::Header(_) | FitObject::DefinitionMessage(_) => continue,
        };
        let time = message_time(&message, &mut last_time);
        match MesgNum::from(message.global_message_number()) {
            MesgNum::Record => {
                out.records += 1;
                if first_record.is_none() {
                    first_record = time.map(|at| FIT_EPOCH_UNIX + i64::from(at));
                }
                let fields = message.fields();
                out.positioned |= fields.contains_key(&RECORD_POSITION_LAT)
                    && fields.contains_key(&RECORD_POSITION_LONG);
            }
            MesgNum::FileId => read_file_id(
                &mut file,
                &decode_native(&mut processor, message).map_err(failed)?,
            ),
            MesgNum::Session => {
                sessions.push(read_session(
                    &decode_native(&mut processor, message).map_err(failed)?,
                ));
            }
            MesgNum::Activity => {
                let record = decode_native(&mut processor, message).map_err(failed)?;
                for field in record.fields() {
                    if let fitparser::Value::Timestamp(at) = field.value() {
                        match field.name() {
                            "timestamp" => clock.0 = Some(*at),
                            "local_timestamp" => clock.1 = Some(*at),
                            _ => {}
                        }
                    }
                }
            }
            // A developer field's description is what reads its values later.
            MesgNum::FieldDescription | MesgNum::DeveloperDataId => {
                decode_native(&mut processor, message).map_err(failed)?;
            }
            _ => {}
        }
    }
    out.start_unix = sessions.first().and_then(|s| s.start).or(first_record);
    if out.start_unix.is_none() && sessions.is_empty() {
        return Err(FitParseError::NoActivity);
    }
    out.sport = common_sport(&sessions);
    out.multisport = names_several_sports(&sessions);
    let totals = combine_totals(&sessions);
    out.elapsed_secs = totals.elapsed_secs;
    out.distance = totals.distance;
    out.sub_sport = sessions.first().and_then(|s| s.sub_sport);
    let totals = combine_totals(&sessions);
    out.distance = totals.distance;
    out.elapsed_secs = totals.elapsed_secs;
    out.serial_number = file.serial_number;
    out.time_created = file.time_created;
    if let (Some(utc), Some(local)) = clock {
        out.utc_offset_secs = utc_offset_of(utc.timestamp(), &local);
    }
    Ok(out)
}

/// The profile's name for a file type number: `course` for 6, `monitoring_b`
/// for 32, `unknown_variant_N` for a number the profile does not name.
pub fn file_type_name(kind: u8) -> String {
    fitparser::profile::field_types::File::from(kind).to_string()
}

/// One `record` message: the readings a device took at one second.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FitSample {
    /// Unix seconds.
    pub timestamp: i64,
    /// Latitude and longitude in degrees, `None` where the device had no fix.
    pub position: Option<(f64, f64)>,
    /// Metres.
    pub altitude: Option<f64>,
    pub heart_rate: Option<f64>,
    pub cadence: Option<f64>,
    /// Metres from the start.
    pub distance: Option<f64>,
    /// Metres per second.
    pub speed: Option<f64>,
    pub power: Option<f64>,
    /// Degrees Celsius, `None` where the sensor had no reading.
    pub temperature: Option<f64>,
}

/// The session messages' totals combined. A figure the device did not write is
/// `None`, never zero.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FitTotals {
    /// The timer's seconds, which pauses do not run.
    pub moving_secs: Option<f64>,
    /// The wall-clock span in seconds, pauses included.
    pub elapsed_secs: Option<f64>,
    pub distance: Option<f64>,
    pub ascent: Option<f64>,
    pub avg_speed: Option<f64>,
    pub max_speed: Option<f64>,
    pub avg_heart_rate: Option<f64>,
    pub max_heart_rate: Option<f64>,
    pub avg_cadence: Option<f64>,
    pub avg_power: Option<f64>,
    pub max_power: Option<f64>,
    pub calories: Option<f64>,
    /// Degrees Celsius. Where the session wrote none, the mean of the records'
    /// readings, and `None` when the records hold none either.
    pub avg_temperature: Option<f64>,
}

/// The athlete figures a device writes into an activity file, from its
/// `zones_target`, `user_profile` and `time_in_zone` messages. A figure the
/// file does not carry is `None`, never zero.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FitThresholds {
    /// Functional threshold power, in watts.
    pub ftp: Option<f64>,
    /// Lactate threshold heart rate, in bpm.
    pub threshold_hr: Option<f64>,
    pub max_hr: Option<f64>,
    pub resting_hr: Option<f64>,
    pub weight_kg: Option<f64>,
    /// The athlete's sex from `user_profile.gender`: `F` or `M`. Any other
    /// value, and the invalid slot, is `None`.
    pub sex: Option<char>,
    /// The athlete's age in whole years from `user_profile.age`.
    pub age_years: Option<u8>,
    /// The profile's `hr_calc_type` number: how the device derives its heart
    /// rate zones (1 percent of max, 2 percent of reserve, 3 percent of LTHR).
    pub hr_calc_type: Option<u8>,
    /// The profile's `pwr_calc_type` number (1 is percent of FTP).
    pub pwr_calc_type: Option<u8>,
    /// The upper bpm edge of each heart rate zone, from `hr_zone_high_boundary`.
    pub hr_zone_bounds: Vec<f64>,
}

impl FitThresholds {
    fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// Read a figure from `record` into every slot still unset: the first
    /// message to carry a figure sets it.
    fn read(&mut self, record: &fitparser::FitDataRecord) {
        use fitparser::profile::MesgNum;
        let kind = record.kind();
        for field in record.fields() {
            let value = field.value();
            let positive = || finite_number(value).filter(|v| *v > 0.0);
            let slot = match (kind, field.name()) {
                (MesgNum::ZonesTarget | MesgNum::TimeInZone, "functional_threshold_power") => {
                    &mut self.ftp
                }
                (MesgNum::ZonesTarget | MesgNum::TimeInZone, "threshold_heart_rate") => {
                    &mut self.threshold_hr
                }
                (MesgNum::ZonesTarget | MesgNum::TimeInZone, "max_heart_rate") => &mut self.max_hr,
                (MesgNum::UserProfile | MesgNum::TimeInZone, "resting_heart_rate") => {
                    &mut self.resting_hr
                }
                (MesgNum::UserProfile, "weight") => &mut self.weight_kg,
                (MesgNum::UserProfile, "gender") => {
                    if self.sex.is_none() {
                        self.sex = match enum_number(value) {
                            Some(0) => Some('F'),
                            Some(1) => Some('M'),
                            _ => None,
                        };
                    }
                    continue;
                }
                (MesgNum::UserProfile, "age") => {
                    if self.age_years.is_none() {
                        self.age_years = positive().and_then(|v| u8::try_from(v as i64).ok());
                    }
                    continue;
                }
                (MesgNum::ZonesTarget | MesgNum::TimeInZone, "hr_calc_type") => {
                    if self.hr_calc_type.is_none() {
                        self.hr_calc_type = enum_number(value);
                    }
                    continue;
                }
                (MesgNum::ZonesTarget | MesgNum::TimeInZone, "pwr_calc_type") => {
                    if self.pwr_calc_type.is_none() {
                        self.pwr_calc_type = enum_number(value);
                    }
                    continue;
                }
                (MesgNum::TimeInZone, "hr_zone_high_boundary") => {
                    if self.hr_zone_bounds.is_empty() {
                        self.hr_zone_bounds = zone_bounds(value);
                    }
                    continue;
                }
                _ => continue,
            };
            if slot.is_none() {
                *slot = positive();
            }
        }
    }
}

/// The edges of a zone list, in order. A list holding anything but positive
/// numbers is read as none, so a half-written list never shifts the zones.
fn zone_bounds(value: &fitparser::Value) -> Vec<f64> {
    let items = match value {
        fitparser::Value::Array(items) => items.as_slice(),
        single => std::slice::from_ref(single),
    };
    items
        .iter()
        .map(|item| finite_number(item).filter(|v| *v > 0.0))
        .collect::<Option<Vec<_>>>()
        .unwrap_or_default()
}

/// Everything an activity file holds that a stored activity is made of.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FitActivity {
    /// The start in Unix seconds, UTC.
    pub start_unix: i64,
    /// Wall clock minus UTC in seconds, when the file says what the clock
    /// read.
    pub utc_offset_secs: Option<i64>,
    /// The profile's Sport and SubSport numbers.
    pub sport: Option<u8>,
    pub sub_sport: Option<u8>,
    /// Whether the sessions name more than one sport. A file that names no
    /// sport at all is not, though its `sport` is `None` too.
    pub multisport: bool,
    pub samples: Vec<FitSample>,
    pub totals: FitTotals,
    /// The recording device, from the file's `file_id` message: its product
    /// name, or its manufacturer when the product has none.
    pub device: Option<String>,
    /// The recording device's serial number and the time the file was created,
    /// in Unix seconds, from the same message. A file that was written again
    /// by another program carries its own, or none.
    pub serial_number: Option<u64>,
    pub time_created: Option<i64>,
    /// The athlete's thresholds and profile, `None` when the file carries none.
    pub thresholds: Option<FitThresholds>,
    /// The `lap` messages, in file order.
    pub laps: Vec<FitLap>,
    /// The sport a GPX track names in its `type`, as the file wrote it. The
    /// engine resolves it to a sport through the one table every label is read
    /// by, since this crate does not own that table.
    pub track_type: Option<String>,
    /// The handle of the plan entry a watch's data field followed, from the
    /// developer field [`PLAN_FIELD`] on the first lap or session that names one.
    pub plan_handle: Option<String>,
    /// The runs of one step number the watch's data field wrote on the records, in file order.
    pub steps: Vec<FitStepRun>,
}

/// A stretch of records that carried one followed step number.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FitStepRun {
    /// The step's number as the watch counted it, from 1.
    pub step: u8,
    /// Unix seconds of the run's first record.
    pub start_unix: i64,
    /// Unix seconds of the record after the run, or of its last when none follows.
    pub end_unix: i64,
}

/// One `lap` message: a stretch of the recording the device closed, by the
/// athlete's press or by its own rule. A figure the device did not write is
/// `None`, never zero.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FitLap {
    /// Unix seconds.
    pub start_unix: i64,
    /// The wall-clock span in seconds.
    pub elapsed_secs: Option<f64>,
    /// The timer's seconds, which pauses do not run.
    pub timer_secs: Option<f64>,
    /// Metres.
    pub distance: Option<f64>,
    /// Metres per second.
    pub avg_speed: Option<f64>,
    pub max_speed: Option<f64>,
    pub avg_heart_rate: Option<f64>,
    pub max_heart_rate: Option<f64>,
    pub avg_cadence: Option<f64>,
    pub avg_power: Option<f64>,
    pub max_power: Option<f64>,
}

fn read_lap(record: &fitparser::FitDataRecord) -> Option<FitLap> {
    let mut lap = FitLap::default();
    let mut start = None;
    let (mut avg_speed, mut enhanced_avg_speed) = (None, None);
    let (mut max_speed, mut enhanced_max_speed) = (None, None);
    for field in record.fields() {
        let value = field.value();
        match field.name() {
            "start_time" => start = timestamp_of(value),
            "total_elapsed_time" => lap.elapsed_secs = finite_number(value),
            "total_timer_time" => lap.timer_secs = finite_number(value),
            "total_distance" => lap.distance = finite_number(value),
            "avg_speed" => avg_speed = finite_number(value),
            "enhanced_avg_speed" => enhanced_avg_speed = finite_number(value),
            "max_speed" => max_speed = finite_number(value),
            "enhanced_max_speed" => enhanced_max_speed = finite_number(value),
            "avg_heart_rate" => lap.avg_heart_rate = finite_number(value),
            "max_heart_rate" => lap.max_heart_rate = finite_number(value),
            "avg_cadence" => lap.avg_cadence = finite_number(value),
            "avg_power" => lap.avg_power = finite_number(value),
            "max_power" => lap.max_power = finite_number(value),
            _ => {}
        }
    }
    lap.start_unix = start?;
    lap.avg_speed = enhanced_avg_speed.or(avg_speed);
    lap.max_speed = enhanced_max_speed.or(max_speed);
    Some(lap)
}

/// Seconds from the Unix epoch to the FIT epoch, 1989-12-31T00:00:00Z.
pub const FIT_EPOCH_UNIX: i64 = 631_065_600;

/// No zone is further than this from UTC, so an offset past it is a file that
/// does not mean what it says.
const MAX_UTC_OFFSET_SECS: i64 = 18 * 3600;

/// The developer field a watch's data field writes on its lap messages: the handle of the plan
/// entry the athlete followed. The session message has no room for it beside the session id, and
/// an older file carries it there.
pub const PLAN_FIELD: &str = "veloq_plan";

/// The developer field a watch's data field writes on every record: the number of the plan step
/// being followed, 0 when none is.
pub const STEP_FIELD: &str = "veloq_step";

/// The activity a FIT file records, from one decode.
///
/// The totals are every session message's, because the samples are: a
/// multisport device writes one session per leg and keeps every record. Times,
/// distance, ascent and calories add, maxima take the largest, and averages
/// are weighted by each session's timer time. The sport is the sessions' own
/// when they all agree and unset when they differ; the sub-sport and the start
/// are the first session's. A sensor the device had no
/// reading from at a second leaves that sample's field unset. A file with no
/// start time, on its session or on any record, is an error: an activity with
/// no date has no place in a library. With no session either, the file holds
/// no activity at all, [`FitParseError::NoActivity`].
pub fn parse_fit_activity(data: &[u8]) -> Result<FitActivity, FitParseError> {
    if data.is_empty() {
        return Err(FitParseError::Empty);
    }
    let mut activity = FitActivity::default();
    let mut sessions = Vec::new();
    let mut clock = (None, None);
    let mut thresholds = FitThresholds::default();
    let mut plan_handle = None;
    let mut marks: Vec<(i64, u8)> = Vec::new();
    // Sessions, laps and records keep their developer fields, for the plan handle and step alone.
    for_each_record_keeping_developer(
        data,
        &[
            fitparser::profile::MesgNum::Session,
            fitparser::profile::MesgNum::Lap,
            fitparser::profile::MesgNum::Record,
        ],
        &[PLAN_FIELD, STEP_FIELD],
        |record| {
            match record.kind() {
                fitparser::profile::MesgNum::ZonesTarget
                | fitparser::profile::MesgNum::UserProfile
                | fitparser::profile::MesgNum::TimeInZone => thresholds.read(record),
                fitparser::profile::MesgNum::Record => {
                    if let Some(sample) = sample_of(record) {
                        if activity.samples.len() >= MAX_SAMPLES {
                            return Err(FitParseError::Decode(format!(
                                "the file holds more than {MAX_SAMPLES} samples"
                            )));
                        }
                        marks.push((sample.timestamp, step_of(record)));
                        activity.samples.push(sample);
                    }
                }
                fitparser::profile::MesgNum::Session => {
                    if plan_handle.is_none() {
                        plan_handle = plan_handle_of(record);
                    }
                    sessions.push(read_session(record));
                }
                fitparser::profile::MesgNum::Lap => {
                    if plan_handle.is_none() {
                        plan_handle = plan_handle_of(record);
                    }
                    activity.laps.extend(read_lap(record));
                }
                fitparser::profile::MesgNum::FileId => read_file_id(&mut activity, record),
                fitparser::profile::MesgNum::Activity => {
                    for field in record.fields() {
                        if let fitparser::Value::Timestamp(at) = field.value() {
                            match field.name() {
                                "timestamp" => clock.0 = Some(*at),
                                "local_timestamp" => clock.1 = Some(*at),
                                _ => {}
                            }
                        }
                    }
                }
                _ => {}
            }
            Ok(())
        },
    )?;
    activity.plan_handle = plan_handle;
    activity.steps = step_runs(&marks);
    activity.thresholds = (!thresholds.is_empty()).then_some(thresholds);
    let session_start = sessions.first().and_then(|session| session.start);
    activity.sport = common_sport(&sessions);
    activity.multisport = names_several_sports(&sessions);
    activity.sub_sport = sessions.first().and_then(|session| session.sub_sport);
    activity.totals = combine_totals(&sessions);
    if activity.totals.avg_temperature.is_none() {
        activity.totals.avg_temperature =
            mean(activity.samples.iter().filter_map(|s| s.temperature));
    }
    activity.start_unix = session_start
        .or_else(|| activity.samples.first().map(|s| s.timestamp))
        .ok_or_else(|| {
            if sessions.is_empty() {
                FitParseError::NoActivity
            } else {
                FitParseError::Decode("the file holds no start time".to_string())
            }
        })?;
    if let (Some(utc), Some(local)) = clock {
        activity.utc_offset_secs = utc_offset_of(utc.timestamp(), &local);
    }
    Ok(activity)
}

/// The positions of a FIT file's samples and nothing else, one per `record`
/// message that has a timestamp, `None` where the device had no fix. They are
/// the positions [`parse_fit_activity`] keeps in `FitSample::position`, in the
/// same order, and the same refusals apply, but only the file's `record`
/// and `session` messages are read and no other field of a record is kept.
pub fn read_positions(data: &[u8]) -> Result<Vec<Option<(f64, f64)>>, FitParseError> {
    if data.is_empty() {
        return Err(FitParseError::Empty);
    }
    let mut positions = Vec::new();
    let mut session_start = None;
    let mut sessions = false;
    for_each_record(data, |record| {
        match record.kind() {
            fitparser::profile::MesgNum::Record => {
                if let Some(position) = position_of(record) {
                    if positions.len() >= MAX_SAMPLES {
                        return Err(FitParseError::Decode(format!(
                            "the file holds more than {MAX_SAMPLES} samples"
                        )));
                    }
                    positions.push(position);
                }
            }
            fitparser::profile::MesgNum::Session => {
                if !sessions {
                    sessions = true;
                    session_start = record
                        .fields()
                        .iter()
                        .find(|field| field.name() == "start_time")
                        .and_then(|field| timestamp_of(field.value()));
                }
            }
            _ => {}
        }
        Ok(())
    })?;
    if session_start.is_none() && positions.is_empty() {
        return Err(if sessions {
            FitParseError::Decode("the file holds no start time".to_string())
        } else {
            FitParseError::NoActivity
        });
    }
    Ok(positions)
}

/// One record message's position: `None` for a record with no timestamp, which
/// is no sample, and `Some(None)` for a sample with no fix.
fn position_of(record: &fitparser::FitDataRecord) -> Option<Option<(f64, f64)>> {
    let (mut timestamp, mut lat, mut lng) = (None, None, None);
    for field in record.fields() {
        match field.name() {
            "timestamp" => timestamp = timestamp_of(field.value()),
            "position_lat" => lat = semicircles_to_degrees(field.value()),
            "position_long" => lng = semicircles_to_degrees(field.value()),
            _ => {}
        }
    }
    timestamp?;
    Some(
        lat.zip(lng)
            .filter(|&(lat, lng)| !is_placeholder_fix(lat, lng)),
    )
}

/// What the first `file_id` message says about the device and the file. A
/// later one fills only what the first left unset.
fn read_file_id(activity: &mut FitActivity, record: &fitparser::FitDataRecord) {
    if activity.device.is_none() {
        activity.device = device_of(record);
    }
    for field in record.fields() {
        match (field.name(), field.value()) {
            ("serial_number", fitparser::Value::UInt32z(n) | fitparser::Value::UInt32(n))
                if activity.serial_number.is_none() && *n != 0 =>
            {
                activity.serial_number = Some(u64::from(*n));
            }
            ("time_created", value) if activity.time_created.is_none() => {
                activity.time_created = timestamp_of(value);
            }
            _ => {}
        }
    }
}

/// The device a `file_id` message names: the product name when it has one,
/// else the manufacturer.
fn device_of(record: &fitparser::FitDataRecord) -> Option<String> {
    let text = |name: &str| {
        record
            .fields()
            .iter()
            .find_map(|field| match field.value() {
                fitparser::Value::String(text)
                    if field.name() == name && !text.trim().is_empty() =>
                {
                    Some(text.trim().to_string())
                }
                _ => None,
            })
    };
    text("product_name").or_else(|| text("manufacturer"))
}

/// The speed, in metres per second, below which a recording of `sport` (the
/// profile's Sport number) is stopped. It is the recorder's auto-pause default
/// for the sport's family: 2 km/h cycling, 1 km/h running, and 0.5 km/h for
/// every other sport, which keeps a hike and an open water swim moving.
pub fn moving_speed_floor(sport: Option<u8>) -> f64 {
    const CYCLING_KMH: f64 = 2.0;
    const RUNNING_KMH: f64 = 1.0;
    const OTHER_KMH: f64 = 0.5;
    let kmh = match sport {
        Some(2) => CYCLING_KMH,
        Some(1) => RUNNING_KMH,
        _ => OTHER_KMH,
    };
    kmh / 3.6
}

/// The climb of a recording's altitudes by the engine's one gain rule: a
/// 3-point mean with a hysteresis anchor, never the sum of every step. `None`
/// when no sample carries an altitude; a single altitude climbs nothing.
pub fn ascent(samples: &[FitSample]) -> Option<f64> {
    let points: Vec<tracematch::GpsPoint> = samples
        .iter()
        .filter_map(|s| s.altitude.filter(|a| a.is_finite()))
        .map(|altitude| tracematch::GpsPoint::with_elevation(0.0, 0.0, altitude))
        .collect();
    if points.is_empty() {
        return None;
    }
    Some(tracematch::geo_utils::elevation_stats(&points).map_or(0.0, |(gain, _, _)| gain))
}

/// The mean cadence of the samples that read above zero. A cadence of zero is
/// a rider coasting, not a reading of zero, so it is left out of the average
/// as a sample with no reading is. `None` when no sample reads above zero, so
/// a ride that only coasted has no average cadence.
pub fn average_cadence(samples: &[FitSample]) -> Option<f64> {
    mean(
        samples
            .iter()
            .filter_map(|s| s.cadence.filter(|c| c.is_finite() && *c > 0.0)),
    )
}

/// The seconds a recording spent moving, at the sport's [`moving_speed_floor`].
///
/// Where samples carry a distance, the speed of a span is the distance
/// between two neighbouring distance readings over the seconds between them,
/// whatever other samples lie inside it, so a heart rate every second beside a
/// distance every ten still measures. Outside the first and last distance
/// reading a gap is measured by the later sample's own speed. `None` when the
/// measured spans cover under half of the recording's elapsed time, so a
/// recording with too little to measure from is never given moving time.
pub fn moving_seconds(samples: &[FitSample], sport: Option<u8>) -> Option<f64> {
    let floor = moving_speed_floor(sport);
    let first = samples.iter().position(|s| s.distance.is_some());
    let last = samples.iter().rposition(|s| s.distance.is_some());
    let mut measured = 0.0;
    let mut moving = 0.0;
    let mut count = |seconds: f64, speed: f64| {
        measured += seconds;
        if speed >= floor {
            moving += seconds;
        }
    };
    let mut anchor: Option<(i64, f64)> = None;
    for (i, pair) in samples.windows(2).enumerate() {
        let seconds = (pair[1].timestamp - pair[0].timestamp) as f64;
        let inside = first.zip(last).is_some_and(|(f, l)| i >= f && i < l);
        if inside {
            continue;
        }
        if seconds > 0.0
            && let Some(speed) = pair[1].speed
        {
            count(seconds, speed);
        }
    }
    for sample in samples {
        let Some(distance) = sample.distance else {
            continue;
        };
        if let Some((from, start)) = anchor {
            let seconds = (sample.timestamp - from) as f64;
            if seconds > 0.0 {
                count(seconds, (distance - start) / seconds);
            }
        }
        anchor = Some((sample.timestamp, distance));
    }
    let elapsed = samples.last()?.timestamp - samples.first()?.timestamp;
    (measured > 0.0 && measured * 2.0 >= elapsed as f64).then_some(moving)
}

/// The arithmetic mean of the values, `None` when there are none.
pub(crate) fn mean(values: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, n) = values.fold((0.0, 0_u32), |(s, n), v| (s + v, n + 1));
    (n > 0).then(|| sum / f64::from(n))
}

/// One record message as a sample, `None` for a record with no timestamp.
fn sample_of(record: &fitparser::FitDataRecord) -> Option<FitSample> {
    let mut sample = FitSample::default();
    let mut timestamp = None;
    let (mut lat, mut lng) = (None, None);
    let (mut altitude, mut enhanced_altitude) = (None, None);
    let (mut speed, mut enhanced_speed) = (None, None);
    for field in record.fields() {
        let value = field.value();
        match field.name() {
            "timestamp" => timestamp = timestamp_of(value),
            "position_lat" => lat = semicircles_to_degrees(value),
            "position_long" => lng = semicircles_to_degrees(value),
            "altitude" => altitude = signed_number(value),
            "enhanced_altitude" => enhanced_altitude = signed_number(value),
            "heart_rate" => sample.heart_rate = finite_number(value),
            "cadence" => sample.cadence = finite_number(value),
            "distance" => sample.distance = finite_number(value),
            "speed" => speed = finite_number(value),
            "enhanced_speed" => enhanced_speed = finite_number(value),
            "power" => sample.power = finite_number(value),
            "temperature" => sample.temperature = signed_number(value),
            _ => {}
        }
    }
    sample.timestamp = timestamp?;
    sample.position = lat
        .zip(lng)
        .filter(|&(lat, lng)| !is_placeholder_fix(lat, lng));
    // The decoder widens a 16-bit reading into its enhanced field, so the
    // enhanced one is the reading when both are present.
    sample.altitude = enhanced_altitude.or(altitude);
    sample.speed = enhanced_speed.or(speed);
    Some(sample)
}

/// One session message as it was written.
#[derive(Debug, Default)]
struct SessionReading {
    start: Option<i64>,
    sport: Option<u8>,
    sub_sport: Option<u8>,
    totals: FitTotals,
}

/// The plan handle a session or lap message names, its padding taken off.
fn plan_handle_of(record: &fitparser::FitDataRecord) -> Option<String> {
    let field = record.fields().iter().find(|f| f.name() == PLAN_FIELD)?;
    let fitparser::Value::String(text) = field.value() else {
        return None;
    };
    let handle = text.trim_end_matches('\0').trim();
    (!handle.is_empty()).then(|| handle.to_string())
}

/// The followed step a record names, 0 for none or no field.
fn step_of(record: &fitparser::FitDataRecord) -> u8 {
    record
        .fields()
        .iter()
        .find(|f| f.name() == STEP_FIELD)
        .and_then(|f| finite_number(f.value()))
        .filter(|n| *n <= f64::from(u8::MAX))
        .map_or(0, |n| n as u8)
}

/// Each unbroken run of one step number among the records, a run closing where the next record
/// begins so that steps meet without a gap.
fn step_runs(marks: &[(i64, u8)]) -> Vec<FitStepRun> {
    let mut runs: Vec<FitStepRun> = Vec::new();
    let mut open: Option<usize> = None;
    for (at, &(time, step)) in marks.iter().enumerate() {
        if let Some(index) = open
            && marks[at - 1].1 != step
        {
            runs[index].end_unix = time;
            open = None;
        }
        if step != 0 && open.is_none() {
            runs.push(FitStepRun {
                step,
                start_unix: time,
                end_unix: time,
            });
            open = Some(runs.len() - 1);
        }
    }
    if let (Some(index), Some(&(last, _))) = (open, marks.last()) {
        runs[index].end_unix = last;
    }
    runs
}

fn read_session(record: &fitparser::FitDataRecord) -> SessionReading {
    let mut session = SessionReading::default();
    // Developer fields follow the native ones, so the first of a name is the device's.
    let mut seen = std::collections::HashSet::new();
    let totals = &mut session.totals;
    let (mut max_speed, mut enhanced_max_speed) = (None, None);
    let (mut avg_speed, mut enhanced_avg_speed) = (None, None);
    for field in record.fields() {
        if !seen.insert(field.name()) {
            continue;
        }
        let value = field.value();
        match field.name() {
            "start_time" => session.start = timestamp_of(value),
            "sport" => session.sport = enum_number(value),
            "sub_sport" => session.sub_sport = enum_number(value),
            "total_timer_time" => totals.moving_secs = finite_number(value),
            "total_elapsed_time" => totals.elapsed_secs = finite_number(value),
            "total_distance" => totals.distance = finite_number(value),
            "total_ascent" => totals.ascent = finite_number(value),
            "avg_speed" => avg_speed = finite_number(value),
            "enhanced_avg_speed" => enhanced_avg_speed = finite_number(value),
            "max_speed" => max_speed = finite_number(value),
            "enhanced_max_speed" => enhanced_max_speed = finite_number(value),
            "avg_heart_rate" => totals.avg_heart_rate = finite_number(value),
            "max_heart_rate" => totals.max_heart_rate = finite_number(value),
            "avg_cadence" => totals.avg_cadence = finite_number(value),
            "avg_power" => totals.avg_power = finite_number(value),
            "max_power" => totals.max_power = finite_number(value),
            "total_calories" => totals.calories = finite_number(value),
            "avg_temperature" => totals.avg_temperature = signed_number(value),
            _ => {}
        }
    }
    totals.avg_speed = enhanced_avg_speed.or(avg_speed);
    totals.max_speed = enhanced_max_speed.or(max_speed);
    session
}

/// The sport every session shares, `None` when they differ or there are none.
fn common_sport(sessions: &[SessionReading]) -> Option<u8> {
    let first = sessions.first()?.sport;
    sessions
        .iter()
        .all(|session| session.sport == first)
        .then_some(first)
        .flatten()
}

/// Whether the sessions name more than one sport between them.
fn names_several_sports(sessions: &[SessionReading]) -> bool {
    let mut named = sessions.iter().filter_map(|session| session.sport);
    named
        .next()
        .is_some_and(|first| named.any(|sport| sport != first))
}

/// The sum of two readings, unset only when neither exists.
pub fn sum_of(a: Option<f64>, b: Option<f64>) -> Option<f64> {
    match (a, b) {
        (Some(a), Some(b)) => Some(a + b),
        (a, b) => a.or(b),
    }
}

/// The larger of two readings, unset only when neither exists.
pub fn max_of(a: Option<f64>, b: Option<f64>) -> Option<f64> {
    match (a, b) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (a, b) => a.or(b),
    }
}

/// The mean of a figure over the sessions that carry it, weighted by timer
/// time. Sessions with no timer time weigh equally when none has any.
fn weighted_mean(
    sessions: &[SessionReading],
    figure: impl Fn(&FitTotals) -> Option<f64>,
) -> Option<f64> {
    let carried: Vec<(f64, f64)> = sessions
        .iter()
        .filter_map(|session| {
            figure(&session.totals).map(|value| (value, session.totals.moving_secs.unwrap_or(0.0)))
        })
        .collect();
    let weight: f64 = carried.iter().map(|(_, w)| w).sum();
    if weight > 0.0 {
        Some(carried.iter().map(|(v, w)| v * w).sum::<f64>() / weight)
    } else if carried.is_empty() {
        None
    } else {
        Some(carried.iter().map(|(v, _)| v).sum::<f64>() / carried.len() as f64)
    }
}

fn combine_totals(sessions: &[SessionReading]) -> FitTotals {
    let sum = |figure: fn(&FitTotals) -> Option<f64>| {
        sessions
            .iter()
            .fold(None, |acc, s| sum_of(acc, figure(&s.totals)))
    };
    let max = |figure: fn(&FitTotals) -> Option<f64>| {
        sessions
            .iter()
            .fold(None, |acc, s| max_of(acc, figure(&s.totals)))
    };
    FitTotals {
        moving_secs: sum(|t| t.moving_secs),
        elapsed_secs: sum(|t| t.elapsed_secs),
        distance: sum(|t| t.distance),
        ascent: sum(|t| t.ascent),
        avg_speed: weighted_mean(sessions, |t| t.avg_speed),
        max_speed: max(|t| t.max_speed),
        avg_heart_rate: weighted_mean(sessions, |t| t.avg_heart_rate),
        max_heart_rate: max(|t| t.max_heart_rate),
        avg_cadence: weighted_mean(sessions, |t| t.avg_cadence),
        avg_power: weighted_mean(sessions, |t| t.avg_power),
        max_power: max(|t| t.max_power),
        calories: sum(|t| t.calories),
        avg_temperature: weighted_mean(sessions, |t| t.avg_temperature),
    }
}

/// A FIT timestamp as Unix seconds.
pub fn timestamp_of(value: &fitparser::Value) -> Option<i64> {
    match value {
        fitparser::Value::Timestamp(at) => Some(at.timestamp()),
        _ => None,
    }
}

/// The wall clock's offset from UTC at the end of the file.
///
/// The decoder reads a local timestamp as seconds after the FIT epoch laid on
/// the host's own clock, so the host's zone at that epoch is taken back out
/// first. What remains is the file's own clock minus its UTC one, whichever
/// zone this runs in.
fn utc_offset_of(utc_unix: i64, local: &chrono::DateTime<chrono::Local>) -> Option<i64> {
    use chrono::TimeZone;
    let epoch = chrono::NaiveDate::from_ymd_opt(1989, 12, 31)?.and_hms_opt(0, 0, 0)?;
    let epoch_on_host = chrono::Local
        .from_local_datetime(&epoch)
        .single()?
        .timestamp();
    let local_seconds = local.timestamp() - epoch_on_host;
    let utc_seconds = utc_unix - FIT_EPOCH_UNIX;
    Some(local_seconds - utc_seconds).filter(|offset| offset.abs() <= MAX_UTC_OFFSET_SECS)
}

/// A signed reading in its unit, unlike [`finite_number`] which refuses a
/// negative one: an altitude below sea level is a reading.
fn signed_number(value: &fitparser::Value) -> Option<f64> {
    let number = match value {
        fitparser::Value::Float64(v) => *v,
        fitparser::Value::Float32(v) => f64::from(*v),
        fitparser::Value::SInt8(v) => f64::from(*v),
        fitparser::Value::SInt16(v) => f64::from(*v),
        fitparser::Value::SInt32(v) => f64::from(*v),
        fitparser::Value::SInt64(v) => *v as f64,
        fitparser::Value::UInt8(v) => f64::from(*v),
        fitparser::Value::UInt16(v) => f64::from(*v),
        fitparser::Value::UInt32(v) => f64::from(*v),
        _ => return None,
    };
    number.is_finite().then_some(number)
}

/// The FIT invalid value for an enum field.
const INVALID_ENUM: i64 = 0xFF;

/// An enum field's number, left as a number by `decode`, or `None` when the
/// slot holds the invalid value.
pub fn enum_number(value: &fitparser::Value) -> Option<u8> {
    match value {
        fitparser::Value::SInt64(v) if *v != INVALID_ENUM => u8::try_from(*v).ok(),
        fitparser::Value::Enum(v) if i64::from(*v) != INVALID_ENUM => Some(*v),
        _ => None,
    }
}

/// A scaled FIT number as a finite, non-negative float.
pub fn finite_number(value: &fitparser::Value) -> Option<f64> {
    let number = match value {
        fitparser::Value::Float64(v) => *v,
        fitparser::Value::Float32(v) => f64::from(*v),
        fitparser::Value::UInt8(v) => f64::from(*v),
        fitparser::Value::UInt16(v) => f64::from(*v),
        fitparser::Value::UInt32(v) => f64::from(*v),
        fitparser::Value::SInt64(v) => *v as f64,
        _ => return None,
    };
    (number.is_finite() && number >= 0.0).then_some(number)
}

/// Whether a coordinate is the `0, 0` a logger writes while it has no fix. No
/// ride is recorded at that point in the Gulf of Guinea, so every reader of a
/// file drops it rather than keep it as a position.
#[must_use]
pub fn is_placeholder_fix(lat: f64, lng: f64) -> bool {
    lat == 0.0 && lng == 0.0
}

/// A FIT position is a signed 32-bit count of 2^-31 half turns.
pub fn semicircles_to_degrees(value: &fitparser::Value) -> Option<f64> {
    let semicircles = match value {
        fitparser::Value::SInt32(v) => f64::from(*v),
        fitparser::Value::SInt64(v) => *v as f64,
        fitparser::Value::Float64(v) => *v,
        _ => return None,
    };
    Some(semicircles * (180.0 / 2_147_483_648.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A FIT of one `file_id` definition and `records` data messages, with a
    /// 14-byte header and its closing checksum.
    fn tiny_fit(records: u8) -> Vec<u8> {
        let mut data = vec![0x40, 0, 0, 0, 0, 1, 0, 1, 0];
        for record in 0..records {
            data.extend([0x00, record]);
        }
        let mut file = vec![14, 0x20, 0x54, 0x08];
        file.extend((data.len() as u32).to_le_bytes());
        file.extend(b".FIT");
        let header_crc = crc(&file);
        file.extend(header_crc.to_le_bytes());
        file.extend(data);
        let file_crc = crc(&file);
        file.extend(file_crc.to_le_bytes());
        file
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_closes_whole_only_on_every_declared_byte_and_a_matching_checksum() {
        let whole = tiny_fit(3);
        let len = whole.len();
        let mut chained = tiny_fit(2);
        chained.extend(tiny_fit(1));
        let mut chained_cut = tiny_fit(2);
        chained_cut.extend(&tiny_fit(1)[..10]);
        let mut bad_checksum = whole.clone();
        bad_checksum[len - 1] ^= 0x01;
        let mut bad_byte = whole.clone();
        bad_byte[20] ^= 0x01;
        let mut not_fit = whole.clone();
        not_fit[8..12].copy_from_slice(b"FIT.");
        let mut padded = whole.clone();
        padded.push(0);
        let cases: [(&str, &[u8], Closing); 11] = [
            ("whole", &whole, Closing::Whole),
            ("two chained files", &chained, Closing::Whole),
            ("empty", &[], Closing::Cut),
            ("inside the header", &whole[..9], Closing::Cut),
            ("at a message boundary", &whole[..len - 2], Closing::Cut),
            ("inside a message", &whole[..len - 3], Closing::Cut),
            ("inside a chained file", &chained_cut, Closing::Cut),
            ("a wrong checksum", &bad_checksum, Closing::Mismatch),
            ("a wrong byte", &bad_byte, Closing::Mismatch),
            ("no FIT signature", &not_fit, Closing::Mismatch),
            ("a byte past the end", &padded, Closing::Cut),
        ];
        for (case, bytes, expected) in cases {
            assert_eq!(closing(bytes), expected, "{case}");
        }
    }

    const HIKING: Option<u8> = Some(17);
    const SWIMMING: Option<u8> = Some(5);
    const CYCLING: Option<u8> = Some(2);

    fn steady(seconds: i64, metres_per_second: f64, sport_gap: i64) -> Vec<FitSample> {
        (0..=seconds / sport_gap)
            .map(|i| FitSample {
                timestamp: 1_700_000_000 + i * sport_gap,
                distance: Some((i * sport_gap) as f64 * metres_per_second),
                ..FitSample::default()
            })
            .collect()
    }

    #[test]
    fn a_steep_hike_at_walking_pace_is_moving_the_whole_time() {
        let moving = moving_seconds(&steady(3600, 0.8, 1), HIKING).expect("measured");
        assert!((moving - 3600.0).abs() <= 1.0, "{moving}");
    }

    #[test]
    fn a_slow_open_water_swim_is_moving_the_whole_time() {
        let moving = moving_seconds(&steady(1800, 0.83, 1), SWIMMING).expect("measured");
        assert!((moving - 1800.0).abs() <= 1.0, "{moving}");
    }

    #[test]
    fn position_drift_is_not_moving_time_for_a_ride() {
        // 0.3 m/s is a stand-still drift at cycling pace.
        let moving = moving_seconds(&steady(600, 0.3, 1), CYCLING).expect("measured");
        assert_eq!(moving, 0.0);
    }

    #[test]
    fn a_sport_outside_the_three_families_takes_the_lowest_floor() {
        let moving = moving_seconds(&steady(600, 0.3, 1), None).expect("measured");
        assert!((moving - 600.0).abs() <= 1.0, "{moving}");
    }

    #[test]
    fn distance_readings_ten_seconds_apart_measure_the_seconds_between_them() {
        // A heart-rate-only sample every second, a distance every tenth.
        let samples: Vec<FitSample> = (0..=600)
            .map(|i| FitSample {
                timestamp: 1_700_000_000 + i,
                heart_rate: Some(120.0),
                distance: (i % 10 == 0).then_some(i as f64 * 1.2),
                ..FitSample::default()
            })
            .collect();
        let moving = moving_seconds(&samples, Some(11)).expect("measured");
        assert!((moving - 600.0).abs() <= 1.0, "{moving}");
    }

    #[test]
    fn a_stop_between_distance_readings_is_not_moving_time() {
        let mut samples = steady(600, 1.2, 10);
        let held = samples[30].distance;
        for sample in &mut samples[30..=40] {
            sample.distance = held;
        }
        let moving = moving_seconds(&samples, Some(11)).expect("measured");
        assert!((moving - 500.0).abs() <= 1.0, "{moving}");
    }

    #[test]
    fn samples_covering_a_sliver_of_the_elapsed_time_leave_it_unknown() {
        let mut samples = steady(10, 1.2, 1);
        samples.push(FitSample {
            timestamp: 1_700_000_000 + 3600,
            heart_rate: Some(100.0),
            ..FitSample::default()
        });
        assert_eq!(moving_seconds(&samples, Some(11)), None);
    }

    #[test]
    fn nothing_to_measure_from_is_unknown() {
        assert_eq!(moving_seconds(&[], HIKING), None);
    }

    fn cadences(values: &[Option<f64>]) -> Vec<FitSample> {
        values
            .iter()
            .map(|&cadence| FitSample {
                cadence,
                ..FitSample::default()
            })
            .collect()
    }

    #[test]
    fn average_cadence_leaves_out_the_coasting_zeros() {
        let samples = cadences(&[Some(90.0), Some(90.0), Some(0.0), Some(90.0)]);
        assert_eq!(average_cadence(&samples), Some(90.0));
    }

    #[test]
    fn average_cadence_leaves_out_a_sample_with_no_reading() {
        let samples = cadences(&[Some(80.0), None, Some(0.0), Some(100.0)]);
        assert_eq!(average_cadence(&samples), Some(90.0));
    }

    #[test]
    fn average_cadence_leaves_out_a_reading_that_is_not_finite() {
        let samples = cadences(&[Some(80.0), Some(f64::NAN), Some(f64::INFINITY), Some(100.0)]);
        assert_eq!(average_cadence(&samples), Some(90.0));
    }

    #[test]
    fn average_cadence_of_only_coasting_or_nothing_is_none() {
        assert_eq!(average_cadence(&cadences(&[Some(0.0), Some(0.0)])), None);
        assert_eq!(average_cadence(&cadences(&[None, None])), None);
        assert_eq!(average_cadence(&[]), None);
    }
}
