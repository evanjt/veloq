//! The container a health session's canonical text is stored in, rebuilt byte
//! for byte.
//!
//! [`encode`] reads the text [`super::health_session::canonical_text`] wrote
//! back into the session and writes one deflate frame holding a head (the
//! session's scalar fields, the device and the length of each series) and then
//! one column per field of each series. A time column is the difference to the
//! value before it, zigzagged and written as a varint, so a time that goes
//! backwards stores like any other. A column of optional values is a presence
//! byte per reading and the values that are present. A column of doubles is
//! written in the smallest of three forms: a decimal scale (every value is an
//! integer over 10^k, stored as integer differences), the byte planes of the
//! values, or the byte planes of each value combined with the one before by exclusive or.
//!
//! [`decode`] rebuilds the text by serialising the session again, so the text
//! comes back only when it is the one serialisation writes. The caller that keeps
//! a body compares the rebuilt text with the input and stores the container
//! only when they are equal. The frame carries the length and CRC-32 of what it
//! inflates to, so a truncated or damaged container is an error and never a
//! different text.

use super::codec::{unzigzag, write_varint, zigzag};
use super::fit_columns::{Reader, Result, frame, malformed, unframe};
use super::health_session::{
    HealthCadenceReading, HealthDevice, HealthDistance, HealthLap, HealthReading, HealthRoutePoint,
    HealthSession,
};

const MODE_PLANES: u8 = 0;
const MODE_XOR_PLANES: u8 = 1;
const MODE_DECIMAL: u8 = 2;

/// The largest power of ten a decimal scale tries.
const MAX_SCALE: u8 = 9;
/// Integers a double holds exactly.
const EXACT_LIMIT: f64 = 9_007_199_254_740_992.0;

/// Write the session `text` holds as a container. `None` when `text` is not a
/// session text with its series apart.
#[must_use]
pub fn encode(text: &str) -> Option<Vec<u8>> {
    let session: HealthSession = serde_json::from_str(text).ok()?;
    if !session.samples.is_empty() {
        return None;
    }
    let mut out = Vec::new();
    write_head(&mut out, &session);
    write_route(&mut out, &session.route);
    for readings in [&session.heart_rate, &session.power, &session.speed] {
        write_readings(&mut out, readings);
    }
    write_cadence(&mut out, &session.cadence);
    write_distance(&mut out, &session.distance);
    write_laps(&mut out, &session.laps);
    Some(frame(&out))
}

/// Rebuild the text a container was written from.
///
/// # Errors
///
/// When the container is truncated, damaged or of a version this reader does
/// not know: never a different text.
pub fn decode(bytes: &[u8]) -> Result<Vec<u8>> {
    let payload = unframe(bytes)?;
    let mut r = Cursor {
        reader: Reader::new(&payload),
        cap: payload.len(),
    };
    let mut session = read_head(&mut r)?;
    let counts = r.counts::<6>()?;
    session.route = read_route(&mut r, counts[0])?;
    session.heart_rate = read_readings(&mut r, counts[1])?;
    session.power = read_readings(&mut r, counts[2])?;
    session.speed = read_readings(&mut r, counts[3])?;
    session.cadence = read_cadence(&mut r, counts[4])?;
    session.distance = read_distance(&mut r, counts[5])?;
    let laps = r.count()?;
    session.laps = read_laps(&mut r, laps)?;
    if !r.reader.finished() {
        return Err(malformed());
    }
    serde_json::to_vec(&session).map_err(|_| malformed())
}

/// A reader that refuses a length no payload could hold, so a damaged count
/// allocates nothing.
struct Cursor<'a> {
    reader: Reader<'a>,
    cap: usize,
}

impl Cursor<'_> {
    fn count(&mut self) -> Result<usize> {
        let n = self.reader.len()?;
        if n > self.cap {
            return Err(malformed());
        }
        Ok(n)
    }

    fn counts<const N: usize>(&mut self) -> Result<[usize; N]> {
        let mut out = [0; N];
        for slot in &mut out {
            *slot = self.count()?;
        }
        Ok(out)
    }

    fn int(&mut self) -> Result<i64> {
        Ok(unzigzag(self.reader.varint()?))
    }

    fn flag(&mut self) -> Result<bool> {
        match self.reader.byte()? {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err(malformed()),
        }
    }

    fn string(&mut self) -> Result<String> {
        let n = self.count()?;
        String::from_utf8(self.reader.take(n)?.to_vec()).map_err(|_| malformed())
    }

    fn opt_string(&mut self) -> Result<Option<String>> {
        if self.flag()? {
            Ok(Some(self.string()?))
        } else {
            Ok(None)
        }
    }

    fn opt_int(&mut self) -> Result<Option<i64>> {
        if self.flag()? {
            Ok(Some(self.int()?))
        } else {
            Ok(None)
        }
    }

    /// `n` integers written as differences.
    fn ints(&mut self, n: usize) -> Result<Vec<i64>> {
        let mut out = Vec::with_capacity(n);
        let mut last = 0i64;
        for _ in 0..n {
            last = last.wrapping_add(self.int()?);
            out.push(last);
        }
        Ok(out)
    }

    fn presence(&mut self, n: usize) -> Result<Vec<bool>> {
        (0..n).map(|_| self.flag()).collect()
    }

    fn opt_ints(&mut self, n: usize) -> Result<Vec<Option<i64>>> {
        let present = self.presence(n)?;
        let held = present.iter().filter(|p| **p).count();
        let mut values = self.ints(held)?.into_iter();
        Ok(present
            .into_iter()
            .map(|p| if p { values.next() } else { None })
            .collect())
    }

    fn doubles(&mut self, n: usize) -> Result<Vec<f64>> {
        let mode = self.reader.byte()?;
        match mode {
            MODE_PLANES | MODE_XOR_PLANES => {
                let width = n.checked_mul(8).ok_or_else(malformed)?;
                let planes = self.reader.take(width)?;
                let mut out = Vec::with_capacity(n);
                let mut last = 0u64;
                for i in 0..n {
                    let mut bytes = [0u8; 8];
                    for (p, byte) in bytes.iter_mut().enumerate() {
                        *byte = planes[p * n + i];
                    }
                    let mut bits = u64::from_le_bytes(bytes);
                    if mode == MODE_XOR_PLANES {
                        bits ^= last;
                    }
                    last = bits;
                    out.push(f64::from_bits(bits));
                }
                Ok(out)
            }
            MODE_DECIMAL => {
                let scale = self.reader.byte()?;
                if scale > MAX_SCALE {
                    return Err(malformed());
                }
                let divisor = 10f64.powi(i32::from(scale));
                Ok(self
                    .ints(n)?
                    .into_iter()
                    .map(|v| v as f64 / divisor)
                    .collect())
            }
            _ => Err(malformed()),
        }
    }

    fn opt_doubles(&mut self, n: usize) -> Result<Vec<Option<f64>>> {
        let present = self.presence(n)?;
        let held = present.iter().filter(|p| **p).count();
        let mut values = self.doubles(held)?.into_iter();
        Ok(present
            .into_iter()
            .map(|p| if p { values.next() } else { None })
            .collect())
    }
}

fn put_int(out: &mut Vec<u8>, value: i64) {
    write_varint(out, zigzag(value));
}

fn put_flag(out: &mut Vec<u8>, set: bool) {
    out.push(u8::from(set));
}

fn put_string(out: &mut Vec<u8>, value: &str) {
    write_varint(out, value.len() as u64);
    out.extend_from_slice(value.as_bytes());
}

fn put_opt_string(out: &mut Vec<u8>, value: Option<&str>) {
    put_flag(out, value.is_some());
    if let Some(value) = value {
        put_string(out, value);
    }
}

fn put_opt_int(out: &mut Vec<u8>, value: Option<i64>) {
    put_flag(out, value.is_some());
    if let Some(value) = value {
        put_int(out, value);
    }
}

fn put_ints(out: &mut Vec<u8>, values: impl IntoIterator<Item = i64>) {
    let mut last = 0i64;
    for value in values {
        put_int(out, value.wrapping_sub(last));
        last = value;
    }
}

fn put_opt_ints(out: &mut Vec<u8>, values: &[Option<i64>]) {
    for value in values {
        put_flag(out, value.is_some());
    }
    put_ints(out, values.iter().flatten().copied());
}

/// The integers `values` are over 10^k, for the smallest k that holds every
/// value exactly.
fn decimal_form(values: &[f64]) -> Option<(u8, Vec<i64>)> {
    (0..=MAX_SCALE).find_map(|scale| {
        let factor = 10f64.powi(i32::from(scale));
        let scaled = values
            .iter()
            .map(|&v| {
                let s = v * factor;
                let n = s.round();
                (s.is_finite() && n.abs() < EXACT_LIMIT && (n / factor).to_bits() == v.to_bits())
                    .then_some(n as i64)
            })
            .collect::<Option<Vec<_>>>()?;
        Some((scale, scaled))
    })
}

fn planes(bits: &[u64]) -> Vec<u8> {
    let n = bits.len();
    let mut out = vec![0u8; n * 8];
    for (i, value) in bits.iter().enumerate() {
        for (p, byte) in value.to_le_bytes().into_iter().enumerate() {
            out[p * n + i] = byte;
        }
    }
    out
}

/// The size a form takes once the frame deflates it.
fn framed_len(body: &[u8]) -> usize {
    super::originals::deflate(body).map_or(usize::MAX, |d| d.len())
}

fn put_doubles(out: &mut Vec<u8>, values: &[f64]) {
    let bits: Vec<u64> = values.iter().map(|v| v.to_bits()).collect();
    let mut previous = 0u64;
    let xored: Vec<u64> = bits
        .iter()
        .map(|&b| {
            let x = b ^ previous;
            previous = b;
            x
        })
        .collect();
    let mut forms = vec![
        (MODE_XOR_PLANES, planes(&xored)),
        (MODE_PLANES, planes(&bits)),
    ];
    if let Some((scale, ints)) = decimal_form(values) {
        let mut body = vec![scale];
        put_ints(&mut body, ints);
        forms.insert(0, (MODE_DECIMAL, body));
    }
    let (mode, body) = forms
        .into_iter()
        .min_by_key(|(_, body)| framed_len(body))
        .expect("the byte planes are always a form");
    out.push(mode);
    out.extend(body);
}

fn put_opt_doubles(out: &mut Vec<u8>, values: &[Option<f64>]) {
    for value in values {
        put_flag(out, value.is_some());
    }
    let held: Vec<f64> = values.iter().flatten().copied().collect();
    put_doubles(out, &held);
}

fn write_head(out: &mut Vec<u8>, session: &HealthSession) {
    put_string(out, &session.record_id);
    put_string(out, &session.kind);
    put_int(out, session.start_unix);
    put_opt_int(out, session.end_unix);
    put_opt_int(out, session.utc_offset_secs);
    put_opt_int(out, session.end_utc_offset_secs);
    put_opt_string(out, session.writing_app.as_deref());
    put_flag(out, session.device.is_some());
    if let Some(device) = &session.device {
        put_opt_string(out, device.manufacturer.as_deref());
        put_opt_string(out, device.model.as_deref());
        put_opt_string(out, device.kind.as_deref());
    }
    for n in [
        session.route.len(),
        session.heart_rate.len(),
        session.power.len(),
        session.speed.len(),
        session.cadence.len(),
        session.distance.len(),
    ] {
        write_varint(out, n as u64);
    }
}

fn read_head(r: &mut Cursor<'_>) -> Result<HealthSession> {
    let record_id = r.string()?;
    let kind = r.string()?;
    let start_unix = r.int()?;
    let end_unix = r.opt_int()?;
    let utc_offset_secs = r.opt_int()?;
    let end_utc_offset_secs = r.opt_int()?;
    let writing_app = r.opt_string()?;
    let device = if r.flag()? {
        Some(HealthDevice {
            manufacturer: r.opt_string()?,
            model: r.opt_string()?,
            kind: r.opt_string()?,
        })
    } else {
        None
    };
    Ok(HealthSession {
        record_id,
        kind,
        start_unix,
        end_unix,
        utc_offset_secs,
        end_utc_offset_secs,
        writing_app,
        device,
        ..HealthSession::default()
    })
}

fn write_route(out: &mut Vec<u8>, route: &[HealthRoutePoint]) {
    put_ints(out, route.iter().map(|p| p.time_ms));
    let lat: Vec<f64> = route.iter().map(|p| p.lat).collect();
    let lon: Vec<f64> = route.iter().map(|p| p.lon).collect();
    put_doubles(out, &lat);
    put_doubles(out, &lon);
    let optional: [fn(&HealthRoutePoint) -> Option<f64>; 7] = [
        |p| p.altitude,
        |p| p.horizontal_accuracy,
        |p| p.vertical_accuracy,
        |p| p.speed,
        |p| p.course,
        |p| p.speed_accuracy,
        |p| p.course_accuracy,
    ];
    for field in optional {
        let values: Vec<Option<f64>> = route.iter().map(field).collect();
        put_opt_doubles(out, &values);
    }
}

fn read_route(r: &mut Cursor<'_>, n: usize) -> Result<Vec<HealthRoutePoint>> {
    let times = r.ints(n)?;
    let lat = r.doubles(n)?;
    let lon = r.doubles(n)?;
    let mut optional = Vec::with_capacity(7);
    for _ in 0..7 {
        optional.push(r.opt_doubles(n)?);
    }
    Ok((0..n)
        .map(|i| HealthRoutePoint {
            time_ms: times[i],
            lat: lat[i],
            lon: lon[i],
            altitude: optional[0][i],
            horizontal_accuracy: optional[1][i],
            vertical_accuracy: optional[2][i],
            speed: optional[3][i],
            course: optional[4][i],
            speed_accuracy: optional[5][i],
            course_accuracy: optional[6][i],
        })
        .collect())
}

fn write_readings(out: &mut Vec<u8>, readings: &[HealthReading]) {
    put_ints(out, readings.iter().map(|p| p.start_ms));
    let ends: Vec<Option<i64>> = readings.iter().map(|p| p.end_ms).collect();
    put_opt_ints(out, &ends);
    let values: Vec<f64> = readings.iter().map(|p| p.value).collect();
    put_doubles(out, &values);
}

fn read_readings(r: &mut Cursor<'_>, n: usize) -> Result<Vec<HealthReading>> {
    let starts = r.ints(n)?;
    let ends = r.opt_ints(n)?;
    let values = r.doubles(n)?;
    Ok((0..n)
        .map(|i| HealthReading {
            start_ms: starts[i],
            end_ms: ends[i],
            value: values[i],
        })
        .collect())
}

fn write_cadence(out: &mut Vec<u8>, readings: &[HealthCadenceReading]) {
    put_ints(out, readings.iter().map(|p| p.start_ms));
    let ends: Vec<Option<i64>> = readings.iter().map(|p| p.end_ms).collect();
    put_opt_ints(out, &ends);
    let values: Vec<f64> = readings.iter().map(|p| p.value).collect();
    put_doubles(out, &values);
    for reading in readings {
        put_opt_string(out, reading.record_type.as_deref());
    }
}

fn read_cadence(r: &mut Cursor<'_>, n: usize) -> Result<Vec<HealthCadenceReading>> {
    let starts = r.ints(n)?;
    let ends = r.opt_ints(n)?;
    let values = r.doubles(n)?;
    (0..n)
        .map(|i| {
            Ok(HealthCadenceReading {
                start_ms: starts[i],
                end_ms: ends[i],
                value: values[i],
                record_type: r.opt_string()?,
            })
        })
        .collect()
}

fn write_distance(out: &mut Vec<u8>, readings: &[HealthDistance]) {
    put_ints(out, readings.iter().map(|p| p.start_ms));
    put_ints(out, readings.iter().map(|p| p.end_ms));
    let metres: Vec<f64> = readings.iter().map(|p| p.metres).collect();
    put_doubles(out, &metres);
}

fn read_distance(r: &mut Cursor<'_>, n: usize) -> Result<Vec<HealthDistance>> {
    let starts = r.ints(n)?;
    let ends = r.ints(n)?;
    let metres = r.doubles(n)?;
    Ok((0..n)
        .map(|i| HealthDistance {
            start_ms: starts[i],
            end_ms: ends[i],
            metres: metres[i],
        })
        .collect())
}

fn write_laps(out: &mut Vec<u8>, laps: &[HealthLap]) {
    write_varint(out, laps.len() as u64);
    put_ints(out, laps.iter().map(|l| l.start_unix));
    let elapsed: Vec<f64> = laps.iter().map(|l| l.elapsed_secs).collect();
    put_doubles(out, &elapsed);
    let distance: Vec<Option<f64>> = laps.iter().map(|l| l.distance).collect();
    put_opt_doubles(out, &distance);
    let starts: Vec<Option<i64>> = laps.iter().map(|l| l.start_ms).collect();
    put_opt_ints(out, &starts);
    let ends: Vec<Option<i64>> = laps.iter().map(|l| l.end_ms).collect();
    put_opt_ints(out, &ends);
}

fn read_laps(r: &mut Cursor<'_>, n: usize) -> Result<Vec<HealthLap>> {
    let start_unix = r.ints(n)?;
    let elapsed = r.doubles(n)?;
    let distance = r.opt_doubles(n)?;
    let start_ms = r.opt_ints(n)?;
    let end_ms = r.opt_ints(n)?;
    Ok((0..n)
        .map(|i| HealthLap {
            start_unix: start_unix[i],
            elapsed_secs: elapsed[i],
            distance: distance[i],
            start_ms: start_ms[i],
            end_ms: end_ms[i],
        })
        .collect())
}

#[cfg(test)]
#[path = "tests/health_columns.rs"]
mod tests;
