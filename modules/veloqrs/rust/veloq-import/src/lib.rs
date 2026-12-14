//! A collection of ride files read with no library behind it.
//!
//! The phone and a computer read a collection the same way: [`walk`] names and
//! reads each entry of a folder or an archive, [`fit`] says what a FIT file holds
//! and [`read_text_ride`] decodes a GPX or TCX into the same shape,
//! [`sidecar`] reads the names an export's index files give its rides, and
//! [`file_digest`] is the key a file is known by. Nothing here opens a database,
//! so what the phone already holds is a question for the phone.

pub mod fit;
pub mod fit_raw;
mod gpx;
pub mod scan;
pub mod sidecar;
mod tcx;
pub mod walk;
mod xml_ride;

use fit::FitActivity;

/// A GPX or TCX file decoded, with the format it is, or `None` when the head of
/// `bytes` opens neither document, which a FIT does not.
///
/// # Errors
///
/// The inner result fails when the document does not decode or holds no timed
/// point, naming the format.
pub fn read_text_ride(bytes: &[u8]) -> Option<Result<(FitActivity, &'static str), String>> {
    if !walk::has_xml_ride_root(bytes) {
        return None;
    }
    let head = &bytes[..bytes.len().min(2048)];
    let (decoded, format) = if head.windows(4).any(|w| w == b"<gpx") {
        (gpx::parse(bytes), "gpx")
    } else {
        (tcx::parse(bytes), "tcx")
    };
    Some(
        decoded
            .map(|activity| (activity, format))
            .map_err(|reason| format!("the {format} file did not decode: {reason}")),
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
