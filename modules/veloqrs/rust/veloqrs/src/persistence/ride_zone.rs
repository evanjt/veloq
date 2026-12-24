//! A ride's wall clock against UTC, decided in one place.
//!
//! A file stamps its start as a UTC instant, and a FIT may add the wall clock
//! it was recorded on. A GPX or TCX stamped in `Z` carries no wall clock, and
//! neither does a FIT with no local timestamp. The feed, the calendar and the
//! weekly totals read the wall clock, so a ride shown at its UTC start outside
//! UTC can land on the wrong day and in the wrong week.
//!
//! [`ride_zone`] takes the file's offset, else its listing's. With neither it
//! takes the offset of the library ride nearest in time that holds both clocks,
//! within [`NEIGHBOUR_SECS`], else the phone's zone at that instant, daylight
//! saving included. Those two are guesses, since the phone's zone is wrong for
//! a ride recorded while travelling, so the body records that its wall clock
//! was inferred ([`INFERRED_KEY`]) and a body a better source serves replaces
//! it, and the ride's identity carries the mark so the duplicate check still
//! treats the zone as open.

use rusqlite::{Connection, OptionalExtension, params};

/// How far in time a library ride may be from the arrival for its zone to be
/// taken.
pub const NEIGHBOUR_SECS: i64 = 3 * 86_400;

/// The farthest a zone sits from UTC, in seconds.
const MAX_OFFSET_SECS: i64 = 14 * 3_600;

/// The body key marking a wall clock as inferred rather than read from the
/// file or its listing.
pub(crate) const INFERRED_KEY: &str = "veloq_zone_inferred";

/// Where a ride's wall clock came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ZoneSource {
    /// The file's own local timestamp.
    File,
    /// The list entry or export index the file came with.
    Listing,
    /// The library ride nearest in time that holds both clocks.
    Library,
    /// The phone's zone at the ride's start.
    Phone,
}

/// A ride's wall clock minus its UTC start, and where that came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RideZone {
    pub offset_secs: i64,
    pub source: ZoneSource,
}

impl RideZone {
    /// Whether the offset is a guess rather than what the ride's source said.
    pub fn inferred(self) -> bool {
        matches!(self.source, ZoneSource::Library | ZoneSource::Phone)
    }
}

/// The wall clock of a ride that started at `start_unix`, from the offset the
/// file gave, else the one its listing gave, else inferred.
pub fn ride_zone(start_unix: i64, file: Option<i64>, listed: Option<i64>) -> RideZone {
    if let Some(offset_secs) = file {
        return RideZone {
            offset_secs,
            source: ZoneSource::File,
        };
    }
    if let Some(offset_secs) = listed {
        return RideZone {
            offset_secs,
            source: ZoneSource::Listing,
        };
    }
    let library = match crate::error::with_reader(|conn| library_offset(conn, start_unix)) {
        Ok(Ok(found)) => found,
        Ok(Err(e)) => {
            log::warn!("veloqrs: [zone] the library was not asked for a zone: {e}");
            None
        }
        // No engine is open, as for a file prepared outside one.
        Err(_) => None,
    };
    match library {
        Some(offset_secs) => RideZone {
            offset_secs,
            source: ZoneSource::Library,
        },
        None => RideZone {
            offset_secs: phone_offset(start_unix),
            source: ZoneSource::Phone,
        },
    }
}

/// The offset of the library ride that started nearest `start_unix`, within
/// [`NEIGHBOUR_SECS`], whose wall clock was not itself inferred.
///
/// A row holding a kept original with a zero offset is passed over: a file
/// stamped in UTC was stored at its UTC start before the wall clock was
/// inferred, so its zero is not a zone.
pub fn library_offset(conn: &Connection, start_unix: i64) -> rusqlite::Result<Option<i64>> {
    conn.prepare_cached(
        "SELECT i.start_local - i.start_utc
         FROM ride_identity i
         JOIN activity_bodies b ON b.activity_id = i.activity_id
         WHERE i.start_utc BETWEEN ?1 - ?2 AND ?1 + ?2
           AND ABS(i.start_local - i.start_utc) <= ?3
           AND (CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, ?4) END) IS NULL
           AND NOT (i.start_local = i.start_utc
                    AND EXISTS (SELECT 1 FROM ride_originals o
                                WHERE o.activity_id = i.activity_id))
         ORDER BY ABS(i.start_utc - ?1), i.activity_id
         LIMIT 1",
    )?
    .query_row(
        params![
            start_unix,
            NEIGHBOUR_SECS,
            MAX_OFFSET_SECS,
            format!("$.{INFERRED_KEY}")
        ],
        |row| row.get(0),
    )
    .optional()
}

/// Record in the body `raw` whether its wall clock was inferred.
pub(crate) fn mark(raw: &mut serde_json::Map<String, serde_json::Value>, zone: RideZone) {
    if zone.inferred() {
        raw.insert(INFERRED_KEY.into(), true.into());
    } else {
        raw.remove(INFERRED_KEY);
    }
}

/// The phone's offset from UTC at `unix`, daylight saving included.
#[cfg(not(test))]
fn phone_offset(unix: i64) -> i64 {
    use chrono::TimeZone;
    chrono::Local
        .timestamp_opt(unix, 0)
        .single()
        .map_or(0, |at| i64::from(at.offset().local_minus_utc()))
}

/// The phone's offset from UTC at `unix`: the zone a test set on its thread, and
/// UTC otherwise, so no test reads the zone of the machine it runs on.
#[cfg(test)]
fn phone_offset(unix: i64) -> i64 {
    PHONE_ZONE
        .with(|zone| zone.get())
        .map_or(0, |zone| zone(unix))
}

#[cfg(test)]
thread_local! {
    static PHONE_ZONE: std::cell::Cell<Option<fn(i64) -> i64>> = const { std::cell::Cell::new(None) };
}

/// The phone's zone on this thread while the guard lives.
#[cfg(test)]
pub(crate) struct PhoneZone(Option<fn(i64) -> i64>);

#[cfg(test)]
impl Drop for PhoneZone {
    fn drop(&mut self) {
        PHONE_ZONE.with(|zone| zone.set(self.0));
    }
}

/// Set the phone's zone on this thread to `zone`, its offset at each instant,
/// until the returned guard drops.
#[cfg(test)]
pub(crate) fn set_phone_zone(zone: fn(i64) -> i64) -> PhoneZone {
    PhoneZone(PHONE_ZONE.with(|held| held.replace(Some(zone))))
}

#[cfg(test)]
#[path = "tests/ride_zone.rs"]
mod tests;
