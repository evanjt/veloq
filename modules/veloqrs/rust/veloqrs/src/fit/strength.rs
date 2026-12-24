//! Writes a strength session as a FIT activity file: one `set` message per
//! exercise set and per rest, heart rate `record` messages with no position,
//! and the lap and session totals. Every standard field is one the FIT profile
//! defines, so `fit::parse::parse_fit_strength_sets` reads the sets back. A set's
//! side is the one developer field, which a reader that ignores it never sees.

use crate::fit::write::{
    BASE_ENUM, BASE_STRING, BASE_UINT8, BASE_UINT16, BASE_UINT32, FIT_EPOCH_UNIX,
    FIT_SET_TYPE_ACTIVE, FIT_SET_TYPE_REST, INVALID_UINT8, INVALID_UINT16, MESG_ACTIVITY,
    MESG_EVENT, MESG_LAP, MESG_RECORD, MESG_SESSION, activity_identity, definition, scaled_u32,
    wrap,
};
use crate::strength::weight::WeightUnit;
use veloq_import::fit_raw::{Definition, Message, RawFit};

const MESG_SET: u16 = 225;
const MESG_FIELD_DESCRIPTION: u16 = 206;
const MESG_DEVELOPER_DATA_ID: u16 = 207;
/// The bytes the data field gives the session id, its terminating zero included.
const SESSION_FIELD_BYTES: u8 = 32;

/// The developer data and the one field a watch's data field declares, on
/// local message types 8 and 9: field 0, a string named as the parser reads it.
fn declare_session_field(out: &mut Vec<u8>) {
    definition(out, 8, MESG_DEVELOPER_DATA_ID, &[(3, 1, BASE_UINT8)]);
    out.push(8);
    out.push(0);
    let name = crate::fit::parse::VELOQ_SESSION_FIELD;
    definition(
        out,
        9,
        MESG_FIELD_DESCRIPTION,
        &[
            (0, 1, BASE_UINT8),
            (1, 1, BASE_UINT8),
            (2, 1, BASE_UINT8),
            (3, (name.len() + 1) as u8, BASE_STRING),
        ],
    );
    out.push(9);
    out.extend_from_slice(&[0, 0, BASE_STRING]);
    out.extend_from_slice(name.as_bytes());
    out.push(0);
}

/// The developer data index the `side` field sits under, apart from the session field's.
const SIDE_DATA_INDEX: u8 = 1;

/// The local message types the developer field `side` is declared on.
const SIDE_LOCALS: [u8; 2] = [10, 11];

/// Declares the developer field `side` on set messages under the developer data index
/// `index`, on local message types 10 and 11: one byte, 0 none, 1 left, 2 right.
fn declare_side_field(out: &mut Vec<u8>, index: u8) {
    let [id_local, description_local] = SIDE_LOCALS;
    definition(out, id_local, MESG_DEVELOPER_DATA_ID, &[(3, 1, BASE_UINT8)]);
    out.push(id_local);
    out.push(index);
    let name = crate::fit::parse::SET_SIDE_FIELD;
    definition(
        out,
        description_local,
        MESG_FIELD_DESCRIPTION,
        &[
            (0, 1, BASE_UINT8),
            (1, 1, BASE_UINT8),
            (2, 1, BASE_UINT8),
            (3, (name.len() + 1) as u8, BASE_STRING),
        ],
    );
    out.push(description_local);
    out.extend_from_slice(&[index, 0, BASE_UINT8]);
    out.extend_from_slice(name.as_bytes());
    out.push(0);
}

/// What a `set` message records.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SetKind {
    Active,
    /// An active set the athlete marked as a warm-up. The profile has no
    /// warm-up value for `set_type`, so it is written as an active set.
    WarmUp,
    Rest,
}

/// The side of the body a one-sided set worked, as the developer field `side` holds it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SetSide {
    Left,
    Right,
}

impl SetSide {
    /// The field's value: 0 is no side, so a side is 1 or 2.
    fn field_value(side: Option<Self>) -> u8 {
        match side {
            None => 0,
            Some(Self::Left) => 1,
            Some(Self::Right) => 2,
        }
    }

    pub(crate) fn from_field_value(value: u8) -> Option<Self> {
        match value {
            1 => Some(Self::Left),
            2 => Some(Self::Right),
            _ => None,
        }
    }

    /// The word a stored set names its side with.
    pub fn stored(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Right => "right",
        }
    }

    /// The side a stored set names, `left` or `right`.
    pub fn from_stored(side: Option<&str>) -> Option<Self> {
        match side {
            Some("left") => Some(Self::Left),
            Some("right") => Some(Self::Right),
            _ => None,
        }
    }
}

/// One set or one rest, in the order done.
#[derive(Debug, Clone)]
pub struct WrittenSet {
    pub kind: SetKind,
    /// The profile's exercise category; `None` for a rest.
    pub category: Option<u16>,
    /// The profile's exercise name within the category.
    pub name: Option<u16>,
    pub repetitions: Option<u16>,
    pub weight_kg: Option<f64>,
    /// Seconds after the session's start.
    pub start_offset_secs: u32,
    pub duration_secs: f64,
    /// Written as the developer field `side` on the set message.
    pub side: Option<SetSide>,
}

#[derive(Debug, Clone, Copy)]
pub struct HeartRateSample {
    /// Seconds after the session's start.
    pub offset_secs: u32,
    pub bpm: u8,
}

#[derive(Debug, Clone)]
pub struct StrengthSession {
    pub start_unix: i64,
    pub sets: Vec<WrittenSet>,
    pub heart_rate: Vec<HeartRateSample>,
    /// The unit the athlete reads weights in; the weights themselves are kilograms.
    pub weight_unit: WeightUnit,
}

/// The FIT timestamp `offset` seconds after `start_unix`.
fn fit_time(start_unix: i64, offset: u32) -> u32 {
    (start_unix + i64::from(offset) - FIT_EPOCH_UNIX).clamp(0, i64::from(u32::MAX - 1)) as u32
}

impl StrengthSession {
    /// Seconds from the start to the last set's end or heart rate sample.
    pub fn elapsed_secs(&self) -> u32 {
        let sets = self.sets.iter().map(|s| {
            s.start_offset_secs
                .saturating_add(s.duration_secs.round().max(0.0) as u32)
        });
        let samples = self.heart_rate.iter().map(|s| s.offset_secs);
        sets.chain(samples).max().unwrap_or(0)
    }

    fn fit_time(&self, offset: u32) -> u32 {
        fit_time(self.start_unix, offset)
    }

    /// The FIT file bytes.
    pub fn to_fit(&self) -> Vec<u8> {
        self.fit_naming(None)
    }

    /// The file a watch's data field leaves when it follows the Veloq session
    /// `session_id`: the session message carries the id as the developer field
    /// [`crate::fit::parse::VELOQ_SESSION_FIELD`], 32 bytes as the field writes it.
    #[cfg(test)]
    pub(crate) fn to_fit_naming(&self, session_id: &str) -> Vec<u8> {
        self.fit_naming(Some(session_id))
    }

    fn fit_naming(&self, session_id: Option<&str>) -> Vec<u8> {
        let mut data = Vec::new();
        self.write_identity(&mut data);
        self.write_event(&mut data, 0, 0);
        self.write_records(&mut data);
        self.write_sets(&mut data, 4);
        self.write_event(&mut data, self.elapsed_secs(), 4);
        self.write_lap_and_session(&mut data, session_id);
        self.write_activity(&mut data);
        wrap(data)
    }

    fn write_identity(&self, out: &mut Vec<u8>) {
        activity_identity(out, self.fit_time(0));
    }

    /// An `event` message of the timer: `event_type` 0 starts it, 4 stops all.
    fn write_event(&self, out: &mut Vec<u8>, offset: u32, event_type: u8) {
        definition(
            out,
            2,
            MESG_EVENT,
            &[(253, 4, BASE_UINT32), (0, 1, BASE_ENUM), (1, 1, BASE_ENUM)],
        );
        out.push(2);
        out.extend_from_slice(&self.fit_time(offset).to_le_bytes());
        out.push(0); // event: timer
        out.push(event_type);
    }

    fn write_records(&self, out: &mut Vec<u8>) {
        if self.heart_rate.is_empty() {
            return;
        }
        definition(
            out,
            3,
            MESG_RECORD,
            &[(253, 4, BASE_UINT32), (3, 1, BASE_UINT8)],
        );
        for sample in &self.heart_rate {
            out.push(3);
            out.extend_from_slice(&self.fit_time(sample.offset_secs).to_le_bytes());
            out.push(sample.bpm);
        }
    }

    /// The `set` messages alone, on local message type `local`, for this
    /// writer and for a recording that holds sets beside its samples.
    pub(crate) fn write_sets(&self, out: &mut Vec<u8>, local: u8) {
        self.write_sets_under(out, local, SIDE_DATA_INDEX, true);
    }

    /// [`Self::write_sets`] with the side field declared under the developer data index
    /// `side_index`, for a file whose other developer fields already hold the usual one. With
    /// `declare` false the file already declares it there, and only the sets are written.
    fn write_sets_under(&self, out: &mut Vec<u8>, local: u8, side_index: u8, declare: bool) {
        if self.sets.is_empty() {
            return;
        }
        let sided = self.sets.iter().any(|set| set.side.is_some());
        if sided && declare {
            declare_side_field(out, side_index);
        }
        let header = out.len();
        definition(
            out,
            local,
            MESG_SET,
            &[
                (254, 4, BASE_UINT32),
                (0, 4, BASE_UINT32),
                (3, 2, BASE_UINT16),
                (4, 2, BASE_UINT16),
                (5, 1, BASE_UINT8),
                (6, 4, BASE_UINT32),
                (7, 2, BASE_UINT16),
                (8, 2, BASE_UINT16),
                (9, 1, BASE_ENUM),
                (10, 2, BASE_UINT16),
            ],
        );
        if sided {
            // Bit 5 of the header marks developer fields, listed after the
            // definition's own: number, size and developer data index.
            out[header] |= 0x20;
            out.extend_from_slice(&[1, 0, 1, side_index]);
        }
        for (index, set) in self.sets.iter().enumerate() {
            let duration = set.duration_secs.max(0.0);
            let end = set
                .start_offset_secs
                .saturating_add(duration.round() as u32);
            out.push(local);
            out.extend_from_slice(&self.fit_time(end).to_le_bytes());
            out.extend_from_slice(&scaled_u32(duration * 1000.0).to_le_bytes());
            out.extend_from_slice(&set.repetitions.unwrap_or(INVALID_UINT16).to_le_bytes());
            let weight = set.weight_kg.map_or(INVALID_UINT16, |kg| {
                (kg * 16.0).round().clamp(0.0, 65_534.0) as u16
            });
            out.extend_from_slice(&weight.to_le_bytes());
            out.push(match set.kind {
                SetKind::Rest => FIT_SET_TYPE_REST,
                SetKind::Active | SetKind::WarmUp => FIT_SET_TYPE_ACTIVE,
            });
            out.extend_from_slice(&self.fit_time(set.start_offset_secs).to_le_bytes());
            out.extend_from_slice(&set.category.unwrap_or(INVALID_UINT16).to_le_bytes());
            out.extend_from_slice(&set.name.unwrap_or(INVALID_UINT16).to_le_bytes());
            out.push(self.weight_unit.fit_value());
            out.extend_from_slice(&(index.min(usize::from(u16::MAX - 1)) as u16).to_le_bytes());
            if sided {
                out.push(SetSide::field_value(set.side));
            }
        }
    }

    fn heart_rate_totals(&self) -> (Option<u8>, Option<u8>) {
        let readings: Vec<u32> = self
            .heart_rate
            .iter()
            .filter(|s| s.bpm > 0 && s.bpm != INVALID_UINT8)
            .map(|s| u32::from(s.bpm))
            .collect();
        let Some(max) = readings.iter().max() else {
            return (None, None);
        };
        let avg = (readings.iter().sum::<u32>() as f64 / readings.len() as f64).round();
        (Some(avg as u8), Some(*max as u8))
    }

    /// One lap and one session over the whole recording. The timer runs the
    /// whole time, rests included. A `session_id` is written on the session
    /// as a developer string field, declared before the session.
    fn write_lap_and_session(&self, out: &mut Vec<u8>, session_id: Option<&str>) {
        let elapsed = self.elapsed_secs();
        let (avg_hr, max_hr) = self.heart_rate_totals();
        let end = self.fit_time(elapsed).to_le_bytes();
        let start = self.fit_time(0).to_le_bytes();
        let millis = scaled_u32(f64::from(elapsed) * 1000.0).to_le_bytes();

        definition(
            out,
            5,
            MESG_LAP,
            &[
                (253, 4, BASE_UINT32),
                (2, 4, BASE_UINT32),
                (7, 4, BASE_UINT32),
                (8, 4, BASE_UINT32),
                (15, 1, BASE_UINT8),
            ],
        );
        out.push(5);
        out.extend_from_slice(&end);
        out.extend_from_slice(&start);
        out.extend_from_slice(&millis);
        out.extend_from_slice(&millis);
        out.push(avg_hr.unwrap_or(INVALID_UINT8));

        if session_id.is_some() {
            declare_session_field(out);
        }
        let header = out.len();
        definition(
            out,
            6,
            MESG_SESSION,
            &[
                (253, 4, BASE_UINT32),
                (2, 4, BASE_UINT32),
                (5, 1, BASE_ENUM),
                (6, 1, BASE_ENUM),
                (7, 4, BASE_UINT32),
                (8, 4, BASE_UINT32),
                (16, 1, BASE_UINT8),
                (17, 1, BASE_UINT8),
                (26, 2, BASE_UINT16),
            ],
        );
        if session_id.is_some() {
            // A definition with developer fields sets bit 5 of its header and
            // lists them after its own: number, size and developer data index.
            out[header] |= 0x20;
            out.extend_from_slice(&[1, 0, SESSION_FIELD_BYTES, 0]);
        }
        out.push(6);
        out.extend_from_slice(&end);
        out.extend_from_slice(&start);
        let (sport, sub_sport) = crate::sport::to_fit("WeightTraining");
        out.push(sport);
        out.push(sub_sport);
        out.extend_from_slice(&millis);
        out.extend_from_slice(&millis);
        out.push(avg_hr.unwrap_or(INVALID_UINT8));
        out.push(max_hr.unwrap_or(INVALID_UINT8));
        out.extend_from_slice(&1u16.to_le_bytes());
        if let Some(id) = session_id {
            let mut field = [0u8; SESSION_FIELD_BYTES as usize];
            let bytes = &id.as_bytes()[..id.len().min(field.len() - 1)];
            field[..bytes.len()].copy_from_slice(bytes);
            out.extend_from_slice(&field);
        }
    }

    fn write_activity(&self, out: &mut Vec<u8>) {
        definition(
            out,
            7,
            MESG_ACTIVITY,
            &[
                (253, 4, BASE_UINT32),
                (0, 4, BASE_UINT32),
                (1, 2, BASE_UINT16),
                (2, 1, BASE_ENUM),
            ],
        );
        let elapsed = self.elapsed_secs();
        out.push(7);
        out.extend_from_slice(&self.fit_time(elapsed).to_le_bytes());
        out.extend_from_slice(&scaled_u32(f64::from(elapsed) * 1000.0).to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.push(0); // type: manual
    }
}

/// The local message type the phone's sets are declared on in a merged file.
const MERGED_SET_LOCAL: u8 = 4;
/// The developer data index fields, by message: `developer_data_id`'s and
/// `field_description`'s.
const DEVELOPER_INDEX_FIELDS: [(u16, u8); 2] =
    [(MESG_DEVELOPER_DATA_ID, 3), (MESG_FIELD_DESCRIPTION, 0)];
/// A FIT header's length without and with its own CRC.
const SHORT_HEADER: usize = 12;
const LONG_HEADER: usize = 14;
/// The local message types a FIT file has.
const SLOTS: usize = 16;

/// The watch's file `watch` with the sets of the phone's `phone` in place of its own. Every
/// other message it holds is copied byte for byte, definitions included: its records, laps,
/// device messages and developer fields. The phone's sets go where the watch's first set was,
/// or before its first lap, session or activity message when it kept none, each at the phone's
/// own clock time, and the side field is declared under a developer data index the watch does
/// not use. Only the sizes and checksums are written again.
///
/// `None` when the file does not tokenise whole, a set it holds carries a compressed
/// timestamp, or it takes every developer data index; the caller then writes the file from
/// its rows. The result is a file handed out, never one kept as an original.
pub(crate) fn with_phone_sets(watch: &[u8], phone: &StrengthSession) -> Option<Vec<u8>> {
    let raw = RawFit::tokenise(watch);
    if raw.segments.is_empty()
        || !raw.tail.is_empty()
        || raw.segments.iter().any(|segment| segment.crc.is_none())
    {
        return None;
    }
    let (at_segment, at_message) = where_sets_go(&raw);
    let mut sets = Vec::new();
    match declared_side_index(&raw, (at_segment, at_message)) {
        Some(index) => phone.write_sets_under(&mut sets, MERGED_SET_LOCAL, index, false),
        None => {
            phone.write_sets_under(
                &mut sets,
                MERGED_SET_LOCAL,
                free_developer_index(&raw)?,
                true,
            );
        }
    }
    let mut out = Vec::with_capacity(watch.len() + sets.len());
    for (index, segment) in raw.segments.iter().enumerate() {
        let mut body = Vec::with_capacity(watch.len());
        let mut slots: [Option<&Definition<'_>>; SLOTS] = [None; SLOTS];
        for (position, message) in segment.messages.iter().enumerate() {
            if (index, position) == (at_segment, at_message) {
                put_sets(&mut body, &sets, &slots);
            }
            match message {
                Message::Definition(def) => {
                    slots[usize::from(def.local)] = Some(def.as_ref());
                    body.extend_from_slice(def.raw);
                }
                Message::Data(data) => {
                    let def = slots[usize::from(data.local)]?;
                    if def.global == MESG_SET {
                        // A compressed timestamp counts from the message before it, so
                        // dropping one may move the time of the next.
                        if data.time_offset.is_some() {
                            return None;
                        }
                        continue;
                    }
                    body.push(data.header);
                    body.extend_from_slice(data.body);
                }
            }
        }
        if (index, segment.messages.len()) == (at_segment, at_message) {
            put_sets(&mut body, &sets, &slots);
        }
        out.extend(rewrap(segment.header, &body)?);
    }
    Some(out)
}

/// `sets` written into `body`, then the watch's own definition of every local message type
/// they declared, so each message of the watch's after them reads as it did.
fn put_sets(body: &mut Vec<u8>, sets: &[u8], slots: &[Option<&Definition<'_>>; SLOTS]) {
    if sets.is_empty() {
        return;
    }
    body.extend_from_slice(sets);
    for local in [MERGED_SET_LOCAL, SIDE_LOCALS[0], SIDE_LOCALS[1]] {
        if let Some(def) = slots[usize::from(local)] {
            body.extend_from_slice(def.raw);
        }
    }
}

/// Where the phone's sets go in the watch's file, as a segment and the message they go
/// before: the watch's first set, else its first lap, session or activity message, else the
/// end of its last segment.
fn where_sets_go(raw: &RawFit<'_>) -> (usize, usize) {
    let mut summary = None;
    for (index, segment) in raw.segments.iter().enumerate() {
        let mut slots: [Option<u16>; SLOTS] = [None; SLOTS];
        for (position, message) in segment.messages.iter().enumerate() {
            match message {
                Message::Definition(def) => slots[usize::from(def.local)] = Some(def.global),
                Message::Data(data) => match slots[usize::from(data.local)] {
                    Some(MESG_SET) => return (index, position),
                    Some(MESG_LAP | MESG_SESSION | MESG_ACTIVITY) if summary.is_none() => {
                        summary = Some((index, position));
                    }
                    _ => {}
                },
            }
        }
    }
    summary.unwrap_or_else(|| {
        let last = raw.segments.len().saturating_sub(1);
        (last, raw.segments.get(last).map_or(0, |s| s.messages.len()))
    })
}

/// The developer data index the watch's file already declares the `side` field under, before
/// the message at `at` (a segment and a position in it), when the sets can use it as it stands.
fn declared_side_index(raw: &RawFit<'_>, at: (usize, usize)) -> Option<u8> {
    let mut identified = [false; 256];
    let mut found = None;
    for (index, segment) in raw.segments.iter().enumerate() {
        let mut slots: [Option<&Definition<'_>>; SLOTS] = [None; SLOTS];
        for (position, message) in segment.messages.iter().enumerate() {
            if (index, position) >= at {
                return found.filter(|side: &u8| identified[usize::from(*side)]);
            }
            match message {
                Message::Definition(def) => slots[usize::from(def.local)] = Some(def.as_ref()),
                Message::Data(data) => {
                    let Some(def) = slots[usize::from(data.local)] else {
                        continue;
                    };
                    let field = |number: u8| {
                        let mut from = 0;
                        for candidate in &def.fields {
                            let size = usize::from(candidate.size);
                            if candidate.number == number {
                                return data.body.get(from..from + size);
                            }
                            from += size;
                        }
                        None
                    };
                    if def.global == MESG_DEVELOPER_DATA_ID
                        && let Some(&[developer]) = field(3)
                    {
                        identified[usize::from(developer)] = true;
                    } else if def.global == MESG_FIELD_DESCRIPTION
                        && let Some(&[developer]) = field(0)
                        && field(1) == Some(&[0])
                        && field(2) == Some(&[BASE_UINT8])
                        && field(3).is_some_and(|name| {
                            name.split(|byte| *byte == 0).next()
                                == Some(crate::fit::parse::SET_SIDE_FIELD.as_bytes())
                        })
                    {
                        found = Some(developer);
                    }
                }
            }
        }
    }
    found.filter(|side| identified[usize::from(*side)])
}

/// The lowest developer data index `raw` neither declares, describes a field under, nor
/// gives a developer field under. `None` when it takes them all.
fn free_developer_index(raw: &RawFit<'_>) -> Option<u8> {
    let mut taken = [false; 256];
    for segment in &raw.segments {
        let mut slots: [Option<&Definition<'_>>; SLOTS] = [None; SLOTS];
        for message in &segment.messages {
            match message {
                Message::Definition(def) => {
                    for field in &def.developer_fields {
                        taken[usize::from(field.developer_index)] = true;
                    }
                    slots[usize::from(def.local)] = Some(def.as_ref());
                }
                Message::Data(data) => {
                    let Some(def) = slots[usize::from(data.local)] else {
                        continue;
                    };
                    let mut at = 0;
                    for field in &def.fields {
                        if DEVELOPER_INDEX_FIELDS.contains(&(def.global, field.number))
                            && let Some(&index) = data.body.get(at)
                        {
                            taken[usize::from(index)] = true;
                        }
                        at += usize::from(field.size);
                    }
                }
            }
        }
    }
    (0..u8::MAX).find(|index| !taken[usize::from(*index)])
}

/// One segment of a FIT file around `body`, its header's size and both checksums written for
/// it. `None` for a body over the size a header can give.
fn rewrap(header: &[u8], body: &[u8]) -> Option<Vec<u8>> {
    let mut file = header.to_vec();
    file[4..8].copy_from_slice(&u32::try_from(body.len()).ok()?.to_le_bytes());
    if file.len() == LONG_HEADER {
        let sum = crate::fit::write::crc(&file[..SHORT_HEADER]);
        file[SHORT_HEADER..].copy_from_slice(&sum.to_le_bytes());
    }
    file.extend_from_slice(body);
    let sum = crate::fit::write::crc(&file);
    file.extend_from_slice(&sum.to_le_bytes());
    Some(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fit::inspect;
    use crate::fit::parse::parse_fit_strength_sets;
    use crate::fit::write::crc;

    fn session() -> StrengthSession {
        let set = |kind, category, name, reps, weight, start, duration| WrittenSet {
            kind,
            category,
            name,
            repetitions: reps,
            weight_kg: weight,
            start_offset_secs: start,
            duration_secs: duration,
            side: None,
        };
        StrengthSession {
            start_unix: 1_773_471_600,
            sets: vec![
                set(
                    SetKind::WarmUp,
                    Some(28),
                    Some(2),
                    Some(10),
                    Some(20.0),
                    0,
                    30.0,
                ),
                set(SetKind::Rest, None, None, None, None, 30, 60.0),
                set(
                    SetKind::Active,
                    Some(7),
                    Some(1),
                    Some(8),
                    Some(12.5),
                    90,
                    40.0,
                ),
                set(SetKind::Rest, None, None, None, None, 130, 45.0),
                set(SetKind::Active, Some(19), Some(0), None, None, 175, 60.0),
            ],
            heart_rate: (0..235u32)
                .step_by(5)
                .map(|offset_secs| HeartRateSample {
                    offset_secs,
                    bpm: 100 + (offset_secs / 5) as u8,
                })
                .collect(),
            weight_unit: WeightUnit::Kilogram,
        }
    }

    /// Scenario: the session message of a strength file names its sport by
    /// profile numbers, and the engine types a stored activity from them.
    ///
    /// Expected behaviour: the pairing reads back as `WeightTraining`.
    #[test]
    fn the_session_reads_back_as_weight_training() {
        let file = session().to_fit();
        let activity = crate::fit::parse_fit_activity(&file).expect("the file decodes");
        assert_eq!(
            crate::sport::from_fit(activity.sport, activity.sub_sport),
            "WeightTraining"
        );
    }

    /// Scenario: a dumbbell exercise, a warm-up, a rest and a hold are written
    /// and read back by the reader the engine uses on every strength file.
    #[test]
    fn written_sets_read_back_in_order() {
        let file = session().to_fit();
        let read = parse_fit_strength_sets(&file).expect("the file decodes");

        let rows: Vec<_> = read
            .iter()
            .map(|s| {
                (
                    s.set_order,
                    s.exercise_category,
                    s.exercise_name,
                    s.set_type,
                    s.repetitions,
                    s.weight_kg,
                    s.duration_secs,
                )
            })
            .collect();
        assert_eq!(
            rows,
            vec![
                (0, 28, Some(2), 0, Some(10), Some(20.0), Some(30.0)),
                (1, 0xFFFF, None, 1, None, None, Some(60.0)),
                (2, 7, Some(1), 0, Some(8), Some(12.5), Some(40.0)),
                (3, 0xFFFF, None, 1, None, None, Some(45.0)),
                (4, 19, Some(0), 0, None, None, Some(60.0)),
            ]
        );
        assert_eq!(read[2].start_time, Some(1_773_471_600 + 90));
    }

    /// Scenario: a one-arm row done left then right, with a rest and a two-sided set between.
    ///
    /// Expected behaviour: the sides come back by set, and the standard fields read as
    /// they do for a file with no sides.
    #[test]
    fn a_sets_side_is_kept_in_the_file() {
        use crate::fit::parse::parse_fit_set_sides;
        let mut sided = session();
        sided.sets[0].side = Some(SetSide::Left);
        sided.sets[2].side = Some(SetSide::Right);
        let file = sided.to_fit();
        assert_eq!(
            parse_fit_set_sides(&file).unwrap(),
            vec![Some(SetSide::Left), None, Some(SetSide::Right), None, None]
        );

        let rows = |file: &[u8]| {
            parse_fit_strength_sets(file)
                .unwrap()
                .iter()
                .map(|s| (s.repetitions, s.weight_kg, s.duration_secs, s.start_time))
                .collect::<Vec<_>>()
        };
        assert_eq!(rows(&file), rows(&session().to_fit()));
        let plain = parse_fit_set_sides(&session().to_fit()).unwrap();
        assert_eq!(plain, vec![None; 5]);
    }

    /// Scenario: a one-arm row done left then right is read as the library reads every
    /// strength file.
    ///
    /// Expected behaviour: each parsed set carries the side its file named, and a set that
    /// named none, or a file with no side field at all, carries none.
    #[test]
    fn a_parsed_set_carries_the_side_its_file_names() {
        let sides = |file: &[u8]| {
            parse_fit_strength_sets(file)
                .unwrap()
                .iter()
                .map(|set| set.side)
                .collect::<Vec<_>>()
        };
        let mut sided = session();
        sided.sets[0].side = Some(SetSide::Left);
        sided.sets[2].side = Some(SetSide::Right);
        assert_eq!(
            sides(&sided.to_fit()),
            vec![Some(SetSide::Left), None, Some(SetSide::Right), None, None]
        );
        assert_eq!(sides(&session().to_fit()), vec![None; 5]);
    }

    #[test]
    fn heart_rate_records_carry_no_position() {
        let file = session().to_fit();
        let info = inspect(&file).unwrap();
        assert_eq!(info.record_count, 47);
        assert!(
            info.fields
                .contains(&("record".into(), "heart_rate".into()))
        );
        assert!(
            !info
                .fields
                .contains(&("record".into(), "position_lat".into()))
        );
        assert!(
            !info
                .fields
                .contains(&("record".into(), "position_long".into()))
        );
        assert_eq!(info.device.as_deref(), Some("manufacturer 255 Veloq"));
        assert_eq!(info.start_unix, Some(1_773_471_600));
    }

    #[test]
    fn the_file_passes_the_header_and_crc_checks() {
        let file = session().to_fit();
        assert_eq!(file[0], 14);
        assert_eq!(&file[8..12], b".FIT");
        let data_size = u32::from_le_bytes(file[4..8].try_into().unwrap()) as usize;
        assert_eq!(file.len(), 14 + data_size + 2);
        let body = file.len() - 2;
        let stored = u16::from_le_bytes(file[body..].try_into().unwrap());
        assert_eq!(stored, crc(&file[..body]));
        let header_crc = u16::from_le_bytes(file[12..14].try_into().unwrap());
        assert_eq!(header_crc, crc(&file[..12]));
    }

    /// Scenario: a pound athlete's session. Expected behaviour: the file stores kilograms,
    /// carries the pound display unit, and reads back the same weight.
    #[test]
    fn a_pound_athlete_writes_the_pound_display_unit() {
        use crate::strength::weight::stored_weight_kg;
        let mut pounds = session();
        pounds.weight_unit = WeightUnit::Pound;
        pounds.sets[0].weight_kg = Some(stored_weight_kg(45.0, WeightUnit::Pound));
        let file = pounds.to_fit();
        assert_eq!(
            crate::fit::parse::strength_weight_unit(&file).unwrap(),
            Some(WeightUnit::Pound)
        );
        let read = parse_fit_strength_sets(&file).unwrap();
        let kg = read[0].weight_kg.unwrap();
        assert!((kg - 20.41).abs() < 0.07, "{kg}");
        let written = pounds.sets[0].weight_kg.unwrap();
        assert!((kg - written).abs() < 1.0 / 32.0);

        let metric = session().to_fit();
        assert_eq!(
            crate::fit::parse::strength_weight_unit(&metric).unwrap(),
            Some(WeightUnit::Kilogram)
        );
    }

    /// Scenario: the identity messages are shared with the workout writer.
    /// Expected behaviour: the activity file's bytes are those it was written with before.
    #[test]
    fn the_activity_file_bytes_are_unchanged() {
        let file = session().to_fit();
        assert_eq!(file.len(), 726);
        assert_eq!(file[file.len() - 2..], [0x0a, 0x07]);
    }

    /// A watch's lift of the same morning: its own guessed sets, a heart rate reading every
    /// five seconds, a lap, its device messages, and a developer field on the session.
    fn watch_lift() -> Vec<u8> {
        let mut watch = session();
        watch.start_unix -= 120;
        for set in &mut watch.sets {
            set.repetitions = set.repetitions.map(|reps| reps + 2);
            set.weight_kg = Some(5.0);
        }
        watch.sets[0].side = Some(SetSide::Right);
        watch.heart_rate = (0..400u32)
            .step_by(5)
            .map(|offset_secs| HeartRateSample {
                offset_secs,
                bpm: 90 + (offset_secs / 10) as u8,
            })
            .collect();
        watch.to_fit_naming("morning-lift")
    }

    /// The data messages of `file` other than its sets, each as its global number and raw bytes.
    fn messages_but_sets(file: &[u8]) -> Vec<(u16, u8, Vec<u8>)> {
        use veloq_import::fit_raw::{Message, RawFit};
        let raw = RawFit::tokenise(file);
        assert!(raw.tail.is_empty());
        let mut out = Vec::new();
        for segment in &raw.segments {
            let mut slots = [None; 16];
            for message in &segment.messages {
                match message {
                    Message::Definition(def) => slots[usize::from(def.local)] = Some(def.global),
                    Message::Data(data) => {
                        let global = slots[usize::from(data.local)].expect("defined");
                        if global != MESG_SET {
                            out.push((global, data.header, data.body.to_vec()));
                        }
                    }
                }
            }
        }
        out
    }

    fn set_rows(file: &[u8]) -> Vec<(u32, u16, Option<u16>, u8, Option<u16>, Option<f64>)> {
        parse_fit_strength_sets(file)
            .unwrap()
            .iter()
            .map(|s| {
                (
                    s.set_order,
                    s.exercise_category,
                    s.exercise_name,
                    s.set_type,
                    s.repetitions,
                    s.weight_kg,
                )
            })
            .collect()
    }

    /// Scenario: the watch recorded heart rate, a lap, its device and a developer field on its
    /// session, and guessed the sets; the phone logged the real sets, one of them one-sided.
    ///
    /// Expected behaviour: the merged file holds every message of the watch's but its sets
    /// byte for byte, the phone's sets at the phone's own times and sides, and decodes whole.
    #[test]
    fn a_merged_file_keeps_the_watchs_messages_and_takes_the_phones_sets() {
        let watch = watch_lift();
        let mut phone = session();
        phone.sets[2].side = Some(SetSide::Left);
        let merged = with_phone_sets(&watch, &phone).expect("the watch's file tokenises whole");

        assert_eq!(messages_but_sets(&merged), messages_but_sets(&watch));
        assert_eq!(set_rows(&merged), set_rows(&phone.to_fit()));
        let starts = |file: &[u8]| {
            parse_fit_strength_sets(file)
                .unwrap()
                .iter()
                .map(|s| (s.start_time, s.duration_secs))
                .collect::<Vec<_>>()
        };
        assert_eq!(starts(&merged), starts(&phone.to_fit()));
        assert_eq!(
            crate::fit::parse::parse_fit_set_sides(&merged).unwrap(),
            vec![None, None, Some(SetSide::Left), None, None]
        );

        let activity = crate::fit::parse_fit_activity(&merged).expect("the file decodes");
        let readings = |a: &crate::fit::FitActivity| {
            a.samples.iter().map(|s| s.heart_rate).collect::<Vec<_>>()
        };
        assert_eq!(
            readings(&activity),
            readings(&crate::fit::parse_fit_activity(&watch).unwrap())
        );
        assert!(readings(&activity).iter().any(Option::is_some));
        let lift = crate::fit::parse::parse_fit_watch_lift(&merged)
            .unwrap()
            .expect("the session's developer field still reads");
        assert_eq!(lift.session_id, "morning-lift");
        assert_eq!(lift.active_sets.len(), 3);
        let info = inspect(&merged).unwrap();
        assert_eq!(info.device.as_deref(), Some("manufacturer 255 Veloq"));
        assert!(
            info.fields
                .contains(&("lap".into(), "avg_heart_rate".into()))
        );

        let body = merged.len() - 2;
        let size = u32::from_le_bytes(merged[4..8].try_into().unwrap()) as usize;
        assert_eq!(merged.len(), 14 + size + 2);
        assert_eq!(
            u16::from_le_bytes(merged[12..14].try_into().unwrap()),
            crc(&merged[..12])
        );
        assert_eq!(
            u16::from_le_bytes(merged[body..].try_into().unwrap()),
            crc(&merged[..body])
        );
    }

    /// Scenario: the watch kept no sets at all, only heart rate and its lap.
    ///
    /// Expected behaviour: the phone's sets are written before the lap, and the rest is the
    /// watch's.
    #[test]
    fn a_watch_file_with_no_sets_takes_the_phones_before_its_lap() {
        let mut bare = session();
        bare.sets.clear();
        let watch = bare.to_fit();
        let merged = with_phone_sets(&watch, &session()).unwrap();
        assert_eq!(messages_but_sets(&merged), messages_but_sets(&watch));
        assert_eq!(set_rows(&merged), set_rows(&session().to_fit()));
        let order: Vec<u16> = {
            use veloq_import::fit_raw::{Message, RawFit};
            let raw = RawFit::tokenise(&merged);
            let mut slots = [0u16; 16];
            let mut order = Vec::new();
            for message in &raw.segments[0].messages {
                match message {
                    Message::Definition(def) => slots[usize::from(def.local)] = def.global,
                    Message::Data(data) => order.push(slots[usize::from(data.local)]),
                }
            }
            order
        };
        let first_set = order.iter().position(|g| *g == MESG_SET).unwrap();
        let lap = order.iter().position(|g| *g == MESG_LAP).unwrap();
        assert!(first_set < lap, "{order:?}");
    }

    /// Scenario: bytes that are not a whole FIT file are offered as the watch's.
    ///
    /// Expected behaviour: no merged file, so the caller writes its own.
    #[test]
    fn a_watch_file_that_does_not_read_whole_gives_no_merged_file() {
        assert!(with_phone_sets(b"not a fit file", &session()).is_none());
        let watch = watch_lift();
        assert!(with_phone_sets(&watch[..watch.len() - 1], &session()).is_none());
    }

    #[test]
    fn a_session_with_no_sets_or_heart_rate_still_decodes() {
        let empty = StrengthSession {
            start_unix: 1_773_471_600,
            sets: Vec::new(),
            heart_rate: Vec::new(),
            weight_unit: WeightUnit::Kilogram,
        };
        assert!(parse_fit_strength_sets(&empty.to_fit()).unwrap().is_empty());
    }

    #[test]
    fn the_session_message_names_the_strength_sport_and_totals() {
        let fields = crate::fit::message_fields(&session().to_fit()).unwrap();
        for name in ["sport", "sub_sport", "avg_heart_rate", "max_heart_rate"] {
            assert!(fields.contains(&("session".into(), name.into())), "{name}");
        }
        assert!(fields.contains(&("set".into(), "message_index".into())));
    }
}
