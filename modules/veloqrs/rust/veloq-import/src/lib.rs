//! A collection of ride files read with no library behind it.
//!
//! The phone and a computer read a collection the same way: [`walk`] names and
//! reads each entry of a folder or an archive, [`fit`] says what a FIT file holds
//! and [`read_text_ride`] decodes a GPX or TCX into the same shape,
//! [`sidecar`] reads the names an export's index files give its rides, and
//! [`file_digest`] is the key a file is known by. Nothing here opens a database,
//! so what the phone already holds is a question for the phone.

#![forbid(unsafe_code)]

pub mod fit;
pub mod fit_raw;
mod gpx;
pub mod scan;
pub mod sidecar;
pub mod space;
pub mod survey;
mod tcx;
#[cfg(any(test, feature = "testkit"))]
pub mod testkit;
pub mod walk;
pub mod wellness;
pub mod wellness_fit;
mod xml_ride;

use fit::FitActivity;
pub use walk::{Format, READABLE, Readable};

/// Why a GPX or TCX document is not a ride.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TextFault {
    /// The document parses and holds route, way or track points, none of them
    /// timed: a planned route or a course, which is not a recording.
    NoRecording { format: &'static str },
    /// The document does not parse, or holds no points at all, or its timed
    /// points cannot be a ride.
    Failed(String),
}

impl std::fmt::Display for TextFault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TextFault::NoRecording { format } => {
                write!(f, "the {format} holds no timed recording")
            }
            TextFault::Failed(reason) => f.write_str(reason),
        }
    }
}

/// A GPX or TCX file decoded, with the format it is, or `None` when the head of
/// `bytes` opens neither document, which a FIT does not.
///
/// # Errors
///
/// The inner result fails with [`TextFault::NoRecording`] when the document
/// holds points and none of them is timed, and with [`TextFault::Failed`]
/// when it does not decode or holds no points, naming the format.
pub fn read_text_ride(bytes: &[u8]) -> Option<Result<(FitActivity, &'static str), TextFault>> {
    if !walk::has_xml_ride_root(bytes) {
        return None;
    }
    let text = xml_ride::utf8_text(bytes);
    let head = &text[..text.len().min(2048)];
    let (decoded, format) = if head.windows(4).any(|w| w == b"<gpx") {
        (gpx::parse(bytes), "gpx")
    } else {
        (tcx::parse(bytes), "tcx")
    };
    Some(
        decoded
            .map(|activity| (activity, format))
            .map_err(|fault| match fault {
                TextFault::Failed(reason) => {
                    TextFault::Failed(format!("the {format} file did not decode: {reason}"))
                }
                recording @ TextFault::NoRecording { .. } => recording,
            }),
    )
}

/// The lowercase hex SHA-256 of a file's bytes, the key the phone and every
/// client know the file by.
pub fn file_digest(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let digest = veloq_link::digest::sha256(&[bytes]);
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}
