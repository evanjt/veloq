//! The one claim on the library's bulk writers.
//!
//! An import, a Garmin pull and a record restore each write rows and settle
//! the library's curves, so at most one of them runs at a time. The claim names
//! its holder, so a refusal can say who is running, and it is released when
//! dropped, however the holder ends.

use crate::poison::Recover;
use std::fmt;
use std::sync::Mutex;

/// Who holds the claim.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiWriterHolder {
    Import = 1,
    GarminPull = 2,
    RecordRestore = 3,
}

impl fmt::Display for FfiWriterHolder {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Import => "an import",
            Self::GarminPull => "the Garmin pull",
            Self::RecordRestore => "a record restore",
        })
    }
}

static HELD: Mutex<Option<FfiWriterHolder>> = Mutex::new(None);

/// The right to write the library in bulk, released when dropped.
#[derive(Debug)]
pub struct Claim(());

impl Drop for Claim {
    fn drop(&mut self) {
        *HELD.lock_recover() = None;
    }
}

/// Take the claim for `holder`, or name who holds it.
pub fn claim(holder: FfiWriterHolder) -> Result<Claim, FfiWriterHolder> {
    let mut held = HELD.lock_recover();
    match *held {
        Some(current) => Err(current),
        None => {
            *held = Some(holder);
            Ok(Claim(()))
        }
    }
}

/// Who holds the claim now.
pub fn holder() -> Option<FfiWriterHolder> {
    *HELD.lock_recover()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Scenario: one writer holds the claim and another asks.
    ///
    /// Expected behaviour: the second is refused and told the holder; the claim
    /// is free again once the first drops, including when it panics.
    #[test]
    fn a_second_writer_is_refused_and_told_the_holder() {
        let _serial = crate::test_globals::serial_global_state();
        let first = claim(FfiWriterHolder::Import).expect("free");
        assert_eq!(
            claim(FfiWriterHolder::RecordRestore).unwrap_err(),
            FfiWriterHolder::Import
        );
        assert_eq!(
            claim(FfiWriterHolder::GarminPull).unwrap_err(),
            FfiWriterHolder::Import
        );
        assert_eq!(holder(), Some(FfiWriterHolder::Import));
        drop(first);
        assert_eq!(holder(), None);
        assert!(claim(FfiWriterHolder::GarminPull).is_ok());
    }

    #[test]
    fn a_panicking_holder_releases_the_claim() {
        let _serial = crate::test_globals::serial_global_state();
        let ended = std::panic::catch_unwind(|| {
            let _claim = claim(FfiWriterHolder::Import).expect("free");
            panic!("holder ends");
        });
        assert!(ended.is_err());
        assert_eq!(holder(), None);
        assert!(claim(FfiWriterHolder::RecordRestore).is_ok());
    }
}
