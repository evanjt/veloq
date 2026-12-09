//! How a reply crosses the data channel: as binary frames.
//!
//! Requests stay JSON text. A reply is one or more frames of at most
//! [`FRAME_BYTES`], each a [`FRAME_HEADER_BYTES`] header and a slice of the
//! reply, gzipped first when its text is over [`GZIP_OVER`]. [`Reassembler`] is
//! the reading half, for a client.
//!
//! The one binary message a client sends is an inbound frame, a slice of an
//! archive on its way to the phone after `import.begin` ([`import_frame`]).

use std::collections::HashMap;
use std::io::Read;

use serde_json::Value;

/// The raw size limit of one message on the data channel, header included.
/// Chrome refuses a message above 256 KiB whatever the peer advertises, and
/// str0m assumes 64 KiB when an offer advertises none, so 16 KiB is under
/// every limit and no peer's advertised size matters. `web/connect/link.ts`
/// holds the same number as `FRAME_BYTES`.
pub const FRAME_BYTES: usize = 16 * 1024;

/// The header every reply frame starts with, all numbers big-endian: a `u8`
/// version ([`FRAME_VERSION`]), a `u8` of flags ([`FRAME_GZIP`],
/// [`FRAME_LAST`], [`FRAME_RAW`]), the `u32` id of the request answered and the
/// `u32` of this frame's place in the reply, from 0. The id is what tells a
/// client one reply's frames from another's when several are in flight.
pub const FRAME_HEADER_BYTES: usize = 10;

/// The frame layout this build writes.
pub const FRAME_VERSION: u8 = 1;

/// Flag: the reply bytes, joined, are a gzip stream of the reply text.
pub const FRAME_GZIP: u8 = 1;

/// Flag: this is the last frame of its reply.
pub const FRAME_LAST: u8 = 2;

/// Flag: the reply bytes, joined, are the bytes of a file range and neither
/// text nor gzip. The archive they come from is deflated already.
pub const FRAME_RAW: u8 = 4;

/// A reply text longer than this is gzipped before it is cut.
pub const GZIP_OVER: usize = 4 * 1024;

/// The gzip level a reply is compressed at.
const GZIP_LEVEL: u32 = 6;

/// The most bytes a reassembled reply may hold, gunzipped. A reply past it is
/// refused rather than held, so a peer cannot make a client allocate without
/// bound.
pub const MAX_REPLY_BYTES: usize = 256 * 1024 * 1024;

/// The id a frame carries for an ask, or none when a frame cannot hold it. Id 0
/// is the id of events and of replies to requests that did not parse, and past
/// 32 bits there is no room in the header. This is the only rule for an id.
pub fn frame_id(id: u64) -> Option<u32> {
    u32::try_from(id).ok().filter(|id| *id != 0)
}

/// A reply as the binary frames that carry it. The request id comes from the
/// reply's own `id`; a reply with none, or with an id [`frame_id`] cannot hold,
/// goes under id 0, which a client never asks with.
pub fn frames(reply: &str) -> Vec<Vec<u8>> {
    let id = serde_json::from_str::<Value>(reply)
        .ok()
        .and_then(|reply| reply["id"].as_u64())
        .and_then(frame_id)
        .unwrap_or(0);

    let (flags, body) = if reply.len() > GZIP_OVER {
        let mut gzip = flate2::write::GzEncoder::new(
            Vec::with_capacity(reply.len() / 4),
            flate2::Compression::new(GZIP_LEVEL),
        );
        let packed =
            std::io::Write::write_all(&mut gzip, reply.as_bytes()).and_then(|()| gzip.finish());
        match packed {
            Ok(packed) => (FRAME_GZIP, packed),
            Err(_) => (0, reply.as_bytes().to_vec()),
        }
    } else {
        (0, reply.as_bytes().to_vec())
    };
    cut(id, flags, &body)
}

/// A reply of raw bytes as the binary frames that carry it, under id `id`,
/// each flagged [`FRAME_RAW`] and the last also [`FRAME_LAST`]. The bytes are
/// never compressed.
pub fn raw_frames(id: u32, bytes: &[u8]) -> Vec<Vec<u8>> {
    cut(id, FRAME_RAW, bytes)
}

/// The most bytes of an archive one inbound frame carries after `import.begin`.
pub const IMPORT_PAYLOAD_BYTES: usize = 16 * 1024;

/// The header of an inbound frame, laid out as a reply frame's: a `u8` version
/// ([`FRAME_VERSION`]), a `u8` of flags, none defined, the `u32` import id
/// `import.begin` answered and the `u32` place of the frame since that begin,
/// from 0, all big-endian.
pub const IMPORT_HEADER_BYTES: usize = FRAME_HEADER_BYTES;

/// One inbound frame carrying `payload`, at most [`IMPORT_PAYLOAD_BYTES`], as
/// frame `seq` of import `import_id`.
pub fn import_frame(import_id: u32, seq: u32, payload: &[u8]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(IMPORT_HEADER_BYTES + payload.len());
    frame.push(FRAME_VERSION);
    frame.push(0);
    frame.extend_from_slice(&import_id.to_be_bytes());
    frame.extend_from_slice(&seq.to_be_bytes());
    frame.extend_from_slice(payload);
    frame
}

fn cut(id: u32, flags: u8, body: &[u8]) -> Vec<Vec<u8>> {
    let mut chunks: Vec<&[u8]> = body.chunks(FRAME_BYTES - FRAME_HEADER_BYTES).collect();
    if chunks.is_empty() {
        chunks.push(&[]);
    }
    let last = chunks.len() - 1;
    chunks
        .into_iter()
        .enumerate()
        .map(|(seq, chunk)| {
            let mut frame = Vec::with_capacity(FRAME_HEADER_BYTES + chunk.len());
            frame.push(FRAME_VERSION);
            frame.push(flags | if seq == last { FRAME_LAST } else { 0 });
            frame.extend_from_slice(&id.to_be_bytes());
            frame.extend_from_slice(&(seq as u32).to_be_bytes());
            frame.extend_from_slice(chunk);
            frame
        })
        .collect()
}

/// A reply once its last frame has arrived.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Body {
    /// The reply text, gunzipped when it was gzipped.
    Text(String),
    /// The bytes of a file range.
    Raw(Vec<u8>),
}

/// Why a frame could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FrameError {
    /// Shorter than a header, or a layout version this build does not read.
    Malformed,
    /// A frame arrived out of its place in the reply.
    OutOfOrder,
    /// The reply is larger than [`MAX_REPLY_BYTES`], or its gzip stream is bad.
    Unreadable,
}

#[derive(Default)]
struct Partial {
    flags: u8,
    next: u32,
    bytes: Vec<u8>,
}

/// Joins the frames of replies in flight, which may interleave, into replies.
#[derive(Default)]
pub struct Reassembler {
    partial: HashMap<u32, Partial>,
}

impl Reassembler {
    /// Take one binary message. Returns the request id and reply once the
    /// message was the last frame of one.
    pub fn push(&mut self, message: &[u8]) -> Result<Option<(u32, Body)>, FrameError> {
        if message.len() < FRAME_HEADER_BYTES || message[0] != FRAME_VERSION {
            return Err(FrameError::Malformed);
        }
        let flags = message[1];
        let id = u32::from_be_bytes(message[2..6].try_into().expect("four bytes"));
        let seq = u32::from_be_bytes(message[6..10].try_into().expect("four bytes"));
        let held = self.partial.entry(id).or_default();
        if seq != held.next {
            self.partial.remove(&id);
            return Err(FrameError::OutOfOrder);
        }
        held.next += 1;
        held.flags |= flags & (FRAME_GZIP | FRAME_RAW);
        held.bytes.extend_from_slice(&message[FRAME_HEADER_BYTES..]);
        if held.bytes.len() > MAX_REPLY_BYTES {
            self.partial.remove(&id);
            return Err(FrameError::Unreadable);
        }
        if flags & FRAME_LAST == 0 {
            return Ok(None);
        }
        let done = self.partial.remove(&id).expect("held above");
        let body = if done.flags & FRAME_RAW != 0 {
            Body::Raw(done.bytes)
        } else {
            let text = if done.flags & FRAME_GZIP != 0 {
                let mut text = Vec::new();
                flate2::read::GzDecoder::new(done.bytes.as_slice())
                    .take(MAX_REPLY_BYTES as u64 + 1)
                    .read_to_end(&mut text)
                    .map_err(|_| FrameError::Unreadable)?;
                if text.len() > MAX_REPLY_BYTES {
                    return Err(FrameError::Unreadable);
                }
                text
            } else {
                done.bytes
            };
            Body::Text(String::from_utf8(text).map_err(|_| FrameError::Unreadable)?)
        };
        Ok(Some((id, body)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(id: u64, filler: usize) -> String {
        format!(r#"{{"id":{id},"result":"{}"}}"#, "a".repeat(filler))
    }

    /// A reply gzip cannot shrink much, so it spans several frames.
    fn noisy_reply(id: u64, size: usize) -> String {
        let mut state = 0x9E37_79B9u32;
        let noise: String = (0..size)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                char::from(b'A' + (state >> 8) as u8 % 26)
            })
            .collect();
        format!(r#"{{"id":{id},"result":"{noise}"}}"#)
    }

    #[test]
    fn a_short_reply_is_one_last_frame_under_its_id() {
        let frames = frames(&reply(7, 5));
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0][1], FRAME_LAST);
        assert_eq!(u32::from_be_bytes(frames[0][2..6].try_into().unwrap()), 7);
    }

    #[test]
    fn a_long_reply_is_gzipped_cut_and_read_back_whole() {
        let text = reply(9, GZIP_OVER * 40);
        let mut reader = Reassembler::default();
        let mut got = None;
        for frame in frames(&text) {
            got = reader.push(&frame).unwrap();
        }
        assert_eq!(got, Some((9, Body::Text(text))));
    }

    #[test]
    fn replies_in_flight_interleave_without_mixing() {
        let long = noisy_reply(2, 40_000);
        let (long_frames, short_frames) = (frames(&long), frames(&reply(3, 4)));
        assert!(long_frames.len() > 1);
        let mut reader = Reassembler::default();
        assert_eq!(reader.push(&long_frames[0]).unwrap(), None);
        assert_eq!(
            reader.push(&short_frames[0]).unwrap(),
            Some((3, Body::Text(reply(3, 4))))
        );
        let mut got = None;
        for frame in &long_frames[1..] {
            got = reader.push(frame).unwrap();
        }
        assert_eq!(got, Some((2, Body::Text(long))));
    }

    #[test]
    fn raw_frames_join_into_the_bytes_that_were_cut() {
        let bytes: Vec<u8> = (0..40_000u32).map(|n| n as u8).collect();
        let mut reader = Reassembler::default();
        let mut got = None;
        for frame in raw_frames(5, &bytes) {
            got = reader.push(&frame).unwrap();
        }
        assert_eq!(got, Some((5, Body::Raw(bytes))));
    }

    #[test]
    fn a_frame_out_of_its_place_ends_the_reply() {
        let frames = frames(&noisy_reply(4, 120_000));
        assert!(frames.len() > 2);
        let mut reader = Reassembler::default();
        assert_eq!(reader.push(&frames[1]), Err(FrameError::OutOfOrder));
        assert_eq!(reader.push(&[1, 2]), Err(FrameError::Malformed));
    }
}
