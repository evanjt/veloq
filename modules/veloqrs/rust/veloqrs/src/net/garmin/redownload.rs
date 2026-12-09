//! Fetching a damaged kept original from Garmin again.
//!
//! A kept original whose body no longer matches its digest reads as absent.
//! When the ride came from Garmin, Garmin serves the file again, so it is
//! downloaded and stored through [`keep_original`] under the row's own key. A
//! ride from a source that does not serve originals, or a download Garmin
//! refuses or answers with something that is not a FIT file, leaves the ride as
//! it was and says so.

use crate::persistence::origin::garmin_id_of_source_key;
use crate::persistence::originals::{keep_original, original_of};
use crate::persistence::ride_sources::GARMIN;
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
    /// The source did not give a usable file; the ride is unchanged.
    Refused(String),
}

/// The Garmin activity id of the ride `key`: the one its key was minted from, or
/// the one a linked Garmin source names.
fn garmin_id_of(conn: &Connection, key: &str) -> rusqlite::Result<Option<i64>> {
    if let Some(id) = garmin_id_of_source_key(key) {
        return Ok(Some(id));
    }
    let named: Option<String> = conn
        .prepare_cached(
            "SELECT upstream_ref FROM ride_sources WHERE activity_id = ?1 AND kind = ?2",
        )?
        .query_row(params![key, GARMIN], |row| row.get(0))
        .optional()?;
    Ok(named
        .and_then(|id| id.parse::<i64>().ok())
        .filter(|id| *id > 0))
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
    let Some(garmin_id) = garmin_id_of(conn, key)? else {
        return Ok(Redownloaded::NotServed);
    };
    let fit = match source.original(garmin_id) {
        Ok(Some(fit)) => fit,
        Ok(None) => return Ok(Redownloaded::Refused("Garmin holds no FIT original".into())),
        Err(reason) => return Ok(Redownloaded::Refused(reason)),
    };
    if crate::fit::file_type(&fit).is_none() {
        return Ok(Redownloaded::Refused(
            "the download is not a FIT file".into(),
        ));
    }
    keep_original(conn, key, GARMIN, &format, &fit, now)?;
    Ok(Redownloaded::Downloaded)
}

/// The Garmin key the app holds, drawing through the shared governor.
pub struct Live;

impl OriginalSource for Live {
    fn original(&self, garmin_id: i64) -> Result<Option<Vec<u8>>, String> {
        let client = crate::objects::garmin_key::GARMIN_KEY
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
