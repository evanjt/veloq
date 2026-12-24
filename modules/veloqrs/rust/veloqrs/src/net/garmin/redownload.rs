//! Fetching a damaged kept original from Garmin again.
//!
//! A kept original whose body no longer matches its digest reads as absent.
//! When the ride came from Garmin, Garmin serves the file again, so it is
//! downloaded and stored through [`keep_original`] under the row's own key. A
//! ride from a source that does not serve originals, or a download Garmin
//! refuses or answers with something that is not a FIT file, leaves the ride as
//! it was and says so. A download that could not be made at all is told apart
//! from those, since only a refusal says Garmin holds nothing to fetch.

use crate::persistence::SourceKind;
use crate::persistence::originals::{keep_original, original_of};
use crate::persistence::ride_sources::garmin_id_of;
use rusqlite::{Connection, OptionalExtension, params};

/// Where the original of a Garmin activity can be had again.
pub trait OriginalSource {
    /// The original FIT of `garmin_id`, `Ok(None)` when Garmin holds none.
    ///
    /// # Errors
    ///
    /// Fails with the reason when the download cannot be made.
    fn original(&self, garmin_id: i64) -> Result<Option<Vec<u8>>, String>;
}

/// What a read of a ride's original found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Redownloaded {
    /// The original reads, or none is kept: nothing was done.
    Intact,
    /// The damaged original was replaced by a fresh download.
    Downloaded,
    /// The ride's source does not serve originals: the next step owns it.
    NotServed,
    /// Garmin answered that it holds no file, or sent something that is not
    /// one: the ride is unchanged and asking again will not help.
    Refused(String),
    /// The download could not be made (no key, no network, a rate limit or a
    /// server error): the ride is unchanged and Garmin may still hold the file.
    Unavailable(String),
}

/// Replace the damaged original of `key` with a fresh download from `source`.
///
/// # Errors
///
/// Fails when the library cannot be read or written.
pub fn redownload_original(
    conn: &Connection,
    key: &str,
    source: &dyn OriginalSource,
    now: i64,
) -> rusqlite::Result<Redownloaded> {
    let row = conn
        .prepare_cached("SELECT format FROM ride_originals WHERE activity_id = ?1")?
        .query_row(params![key], |r| r.get::<_, String>(0))
        .optional()?;
    let Some(format) = row else {
        return Ok(Redownloaded::Intact);
    };
    if original_of(conn, key)?.is_some() {
        return Ok(Redownloaded::Intact);
    }
    let Some(garmin_id) = garmin_id_of(conn, key) else {
        return Ok(Redownloaded::NotServed);
    };
    let fit = match source.original(garmin_id) {
        Ok(Some(fit)) => fit,
        Ok(None) => return Ok(Redownloaded::Refused("Garmin holds no FIT original".into())),
        Err(reason) => return Ok(Redownloaded::Unavailable(reason)),
    };
    if crate::fit::file_type(&fit).is_none() {
        return Ok(Redownloaded::Refused(
            "the download is not a FIT file".into(),
        ));
    }
    keep_original(conn, key, SourceKind::Garmin, &format, &fit, now)?;
    Ok(Redownloaded::Downloaded)
}

/// The Garmin key the app holds, drawing through the shared governor.
pub struct Live;

impl OriginalSource for Live {
    fn original(&self, garmin_id: i64) -> Result<Option<Vec<u8>>, String> {
        let client = crate::net::garmin_key::GARMIN_KEY
            .client()
            .ok_or_else(|| "no Garmin key is connected".to_string())?;
        crate::runtime::block_on(async move {
            let (tx, rx) = tokio::sync::oneshot::channel();
            crate::runtime::spawn(async move {
                let _ = tx.send(client.download_original(garmin_id, super::dispatch()).await);
            });
            rx.await
        })
        .map_err(|_| "the download ended without reporting".to_string())?
        .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
#[path = "redownload_tests.rs"]
mod tests;
