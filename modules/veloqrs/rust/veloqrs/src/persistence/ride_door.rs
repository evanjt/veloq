//! Whether an arriving ride is one the library already holds, decided in one
//! place.
//!
//! Every source that brings a ride asks [`place`] before it writes a row. The
//! door answers in four steps, the first that finds a row deciding:
//!
//! 1. **Held.** The source's own reference is already held in `ride_sources`,
//!    or the row is keyed by it: an intervals.icu id that is its own key, or a
//!    Garmin key minted from that id.
//! 2. **Declared.** A row holds one of the references the arrival names for
//!    other sources, such as the intervals.icu copy that names a Garmin id,
//!    unless it holds another reference of the arrival's own exclusive kind.
//! 3. **Same.** [`existing_ride_for`] finds the ride by its identity, and
//!    failing that, for a lift one side of which this phone recorded,
//!    [`overlapping_lift_for`] finds it by the time the two ran at once. A row
//!    that already holds another reference of the arrival's kind, or of a kind
//!    the arrival declares, is another ride when that kind is exclusive:
//!    intervals.icu and Garmin each name a ride once, save that the phone's
//!    own upload of a lift does not make its row another workout than the
//!    watch's copy of it. Files, phone recordings
//!    and health sessions are not exclusive, so two files or two sessions of
//!    one ride share a row. A phone recording the athlete parted from its pair
//!    by hand is placed by none of this ([`super::lift_pairing`]).
//! 4. **New.** No row holds it. The candidates the identity found, when there
//!    were several, are returned so the caller can count the ambiguity.
//!
//! A claimed row keeps its key and gains the arrival's source. The door only
//! reads: what joining or storing writes is the caller's.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde::{Deserialize, Serialize};

use super::origin::{garmin_id_named, garmin_source_key};
use super::ride_identity::{
    Existing, RideIdentity, existing_ride_for, legs_within, overlapping_lift_for, zoned_rivals,
};
use super::ride_sources::{garmin_id_of, live_holder_sql};
use super::source_kind::SourceKind;

/// A ride arriving from one source.
#[derive(Debug, Clone, Copy)]
pub struct Arrival<'a> {
    /// The source it comes from.
    pub kind: SourceKind,
    /// What that source calls the ride.
    pub upstream_ref: &'a str,
    /// The references other sources hold the ride by that the arrival names,
    /// as kind and reference.
    pub declared: &'a [(SourceKind, String)],
    /// What the ride is compared to stored rows by, none for an arrival that
    /// did not decode.
    pub identity: Option<&'a RideIdentity>,
}

/// Where an arriving ride belongs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Placed {
    /// The row already holds this source's reference.
    Held(String),
    /// The row holds a reference the arrival names for another source.
    Declared(String),
    /// The row holds the same ride by identity.
    Same(String),
    /// No row holds the ride. `rivals` are the candidates when more than one
    /// row could have been it, so none was chosen; empty otherwise.
    New { rivals: Vec<String> },
}

/// Whether a source names a ride once, so a row holding another reference of
/// that kind is another ride.
#[must_use]
pub fn exclusive(kind: SourceKind) -> bool {
    matches!(kind, SourceKind::Intervals | SourceKind::Garmin)
}

/// The row that holds the ride the source `kind` calls `upstream_ref`: the
/// door's first step, for a caller that asks before it decodes the ride.
///
/// # Errors
///
/// A read of the library that failed.
pub fn held(conn: &Connection, kind: SourceKind, upstream_ref: &str) -> SqlResult<Option<String>> {
    holder_of(conn, kind, upstream_ref)
}

fn holder_of(conn: &Connection, kind: SourceKind, upstream_ref: &str) -> SqlResult<Option<String>> {
    let held = conn
        .prepare_cached(
            "SELECT s.activity_id FROM ride_sources s
             WHERE s.kind = ?1 AND s.upstream_ref = ?2
               AND (EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = s.activity_id)
                    OR EXISTS (SELECT 1 FROM activities a WHERE a.id = s.activity_id))
             LIMIT 1",
        )?
        .query_row(params![kind, upstream_ref], |row| row.get(0))
        .optional()?;
    if held.is_some() {
        return Ok(held);
    }
    if kind == SourceKind::Garmin {
        // A Garmin original is stored under a key minted from its id.
        let Ok(id) = upstream_ref.parse::<i64>() else {
            return Ok(None);
        };
        return conn
            .prepare_cached(
                "SELECT activity_id FROM activity_bodies WHERE activity_id = ?1
                 UNION ALL SELECT id FROM activities WHERE id = ?1
                 LIMIT 1",
            )?
            .query_row(params![garmin_source_key(id)], |row| row.get(0))
            .optional();
    }
    Ok(None)
}

/// The Garmin id the stored body of `key` names, from its `source` and
/// `external_id`.
fn garmin_id_in_body(conn: &Connection, key: &str) -> SqlResult<Option<i64>> {
    let raw: Option<String> = conn
        .prepare_cached("SELECT raw FROM activity_bodies WHERE activity_id = ?1")?
        .query_row(params![key], |row| row.get(0))
        .optional()?;
    let named = raw
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|body| {
            let field = |name: &str| body.get(name).and_then(|v| v.as_str()).map(str::to_string);
            garmin_id_named(field("source").as_deref(), field("external_id").as_deref())
        });
    Ok(named)
}

/// Whether the row `key` holds a reference of `kind` from elsewhere: any but
/// the intervals.icu id the phone's own upload of a lift landed as, which is
/// the lift's own copy ([`super::lift_pairing::own_lift_upload`]).
///
/// # Errors
///
/// A read of the library that failed.
pub fn held_from_elsewhere(conn: &Connection, key: &str, kind: SourceKind) -> SqlResult<bool> {
    let own = own_copy(conn, key, kind)?;
    conn.prepare_cached(
        "SELECT 1 FROM ride_sources
         WHERE activity_id = ?1 AND kind = ?2 AND (?3 IS NULL OR upstream_ref <> ?3)",
    )?
    .exists(params![key, kind, own])
}

/// The reference of `kind` that is the row's own copy, as the phone's upload
/// of a lift is, none for any other kind.
fn own_copy(conn: &Connection, key: &str, kind: SourceKind) -> SqlResult<Option<String>> {
    if kind != SourceKind::Intervals {
        return Ok(None);
    }
    super::lift_pairing::own_lift_upload(conn, key)
}

/// Whether the row `key` already holds a live reference of the exclusive
/// `kind` other than `upstream_ref`, so it is another ride than the arrival's.
/// A reference that has departed, or that sits under an account the source no
/// longer names, no longer makes the row another ride, and neither does the
/// phone's own upload of a lift: the watch's copy of that lift is the same
/// workout, held by intervals.icu a second time.
fn holds_another(
    conn: &Connection,
    key: &str,
    kind: SourceKind,
    upstream_ref: &str,
) -> SqlResult<bool> {
    let own = own_copy(conn, key, kind)?;
    let other_source = conn
        .prepare_cached(concat!(
            "SELECT 1 FROM ride_sources rs
                 WHERE rs.activity_id = ?1 AND rs.kind = ?2 AND rs.upstream_ref <> ?3
                   AND (?4 IS NULL OR rs.upstream_ref <> ?4) AND ",
            live_holder_sql!("rs")
        ))?
        .exists(params![key, kind, upstream_ref, own])?;
    if other_source {
        return Ok(true);
    }
    let differs = |id: i64| id.to_string() != upstream_ref;
    if kind == SourceKind::Garmin {
        return Ok(garmin_id_of(conn, key).is_some_and(differs)
            || garmin_id_in_body(conn, key)?.is_some_and(differs));
    }
    Ok(false)
}

/// Whether the row `key` holds another reference than one the arrival names,
/// of a kind that is exclusive: its own kind, or a kind it declares.
fn names_another_ride(conn: &Connection, key: &str, arrival: &Arrival<'_>) -> SqlResult<bool> {
    let named = std::iter::once((arrival.kind, arrival.upstream_ref)).chain(
        arrival
            .declared
            .iter()
            .map(|(kind, upstream_ref)| (*kind, upstream_ref.as_str())),
    );
    for (kind, upstream_ref) in named {
        if exclusive(kind) && holds_another(conn, key, kind, upstream_ref)? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Where the arriving ride belongs: the row that holds it, or none.
///
/// # Errors
///
/// A read of the library that failed.
pub fn place(conn: &Connection, arrival: &Arrival<'_>) -> SqlResult<Placed> {
    if let Some(row) = holder_of(conn, arrival.kind, arrival.upstream_ref)? {
        return Ok(Placed::Held(row));
    }
    for (kind, upstream_ref) in arrival.declared {
        if let Some(row) = holder_of(conn, *kind, upstream_ref)?
            && !(exclusive(arrival.kind)
                && holds_another(conn, &row, arrival.kind, arrival.upstream_ref)?)
        {
            return Ok(Placed::Declared(row));
        }
    }
    let from_phone = arrival.kind == SourceKind::Phone;
    if from_phone && super::lift_pairing::parted(conn, arrival.upstream_ref)? {
        return Ok(Placed::New { rivals: Vec::new() });
    }
    same_by_identity(conn, arrival.identity, from_phone, |key| {
        Ok(
            names_another_ride(conn, key, arrival)?
                || super::lift_pairing::holds_parted(conn, key)?,
        )
    })
}

/// Where a ride that names no source belongs: the row that holds it by
/// identity, or none.
///
/// # Errors
///
/// A read of the library that failed.
pub fn place_by_identity(conn: &Connection, identity: Option<&RideIdentity>) -> SqlResult<Placed> {
    same_by_identity(conn, identity, false, |key| {
        super::lift_pairing::holds_parted(conn, key)
    })
}

/// The door's last two steps: the row `identity` finds, less any that `other`
/// says is another ride. `from_phone` says the arrival is a phone recording,
/// which a lift it overlaps can be.
fn same_by_identity(
    conn: &Connection,
    identity: Option<&RideIdentity>,
    from_phone: bool,
    other: impl Fn(&str) -> SqlResult<bool>,
) -> SqlResult<Placed> {
    let Some(identity) = identity else {
        return Ok(Placed::New { rivals: Vec::new() });
    };
    let by_start = match existing_ride_for(conn, identity)? {
        Existing::Nothing => overlapping_lift_for(conn, identity, from_phone)?,
        found => found,
    };
    let found = match by_start {
        Existing::Nothing => Vec::new(),
        Existing::One(key) => vec![key],
        Existing::Ambiguous(keys) => keys,
    };
    let mut candidates = Vec::with_capacity(found.len());
    for key in found {
        if !other(&key)? {
            candidates.push(key);
        }
    }
    Ok(match candidates.len() {
        1 => Placed::Same(candidates.remove(0)),
        0 => {
            let mut rivals = legs_within(conn, identity)?;
            for key in zoned_rivals(conn, identity)? {
                if !rivals.contains(&key) {
                    rivals.push(key);
                }
            }
            Placed::New { rivals }
        }
        _ => Placed::New { rivals: candidates },
    })
}

/// One source that holds or held a ride: what the source calls it, under which
/// account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HolderRef {
    #[serde(serialize_with = "stored_word")]
    pub kind: SourceKind,
    pub account_ref: String,
    pub upstream_ref: String,
}

/// A backup spells a source with the word the tables store.
fn stored_word<S: serde::Serializer>(kind: &SourceKind, out: S) -> Result<S::Ok, S::Error> {
    out.serialize_str(kind.as_str())
}

/// A holder as a backup or a table spells it, its kind any word a build has
/// written.
#[derive(Deserialize)]
struct SpelledHolder {
    kind: String,
    account_ref: String,
    upstream_ref: String,
}

impl SpelledHolder {
    /// The holder, or none for a source this build does not know: the word is
    /// named in the log and the ride keeps its other holders and its start.
    fn known(self) -> Option<HolderRef> {
        let Some(kind) = SourceKind::parse_any(&self.kind) else {
            log::warn!(
                "veloqrs: [rides] a holder of the source {} was left out, which this build does not know",
                self.kind
            );
            return None;
        };
        Some(HolderRef {
            kind,
            account_ref: self.account_ref,
            upstream_ref: self.upstream_ref,
        })
    }
}

fn known_holders<'de, D: serde::Deserializer<'de>>(from: D) -> Result<Vec<HolderRef>, D::Error> {
    let spelled = Vec::<SpelledHolder>::deserialize(from)?;
    Ok(spelled
        .into_iter()
        .filter_map(SpelledHolder::known)
        .collect())
}

/// What names a ride without its key: the sources that hold it and its start
/// and sport. A backup carries one for each ride it names, and [`find`] places
/// it on the row a library holds the same ride as.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RideRef {
    /// Every holder, a departed one included, in the order the ride first
    /// met them. The first is the arrival, the rest are declared.
    #[serde(deserialize_with = "known_holders")]
    pub holders: Vec<HolderRef>,
    /// The start on the athlete's wall clock, in seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_local: Option<i64>,
    /// The start as a UTC instant, in Unix seconds, when it is known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_utc: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sport: Option<String>,
    /// The recording device's serial number. [`RideRef::of`] leaves it out,
    /// as a plain export does; a pack sets it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_serial: Option<u64>,
    /// When the recorded file was created, in Unix seconds. Left out by
    /// [`RideRef::of`] with the serial.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_unix: Option<i64>,
}

fn table_present(conn: &Connection, name: &str) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT 1 FROM sqlite_master WHERE name = ?1 AND type IN ('table', 'view')",
    )?
    .exists(params![name])
}

impl RideRef {
    /// The reference of the ride stored under `key`, none when no ride is.
    ///
    /// # Errors
    ///
    /// A read of the library that failed.
    pub fn of(conn: &Connection, key: &str) -> SqlResult<Option<Self>> {
        if !table_present(conn, "activities")? || !table_present(conn, "activity_bodies")? {
            return Ok(None);
        }
        let stored = conn
            .prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)
                     OR EXISTS (SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
            )?
            .query_row(params![key], |row| row.get::<_, bool>(0))?;
        if !stored {
            return Ok(None);
        }
        let mut reference = Self::default();
        if table_present(conn, "ride_sources")? {
            reference.holders = conn
                .prepare_cached(
                    "SELECT kind, account_ref, upstream_ref FROM ride_sources
                     WHERE activity_id = ?1 ORDER BY first_seen, rowid",
                )?
                .query_map(params![key], |row| {
                    Ok(SpelledHolder {
                        kind: row.get(0)?,
                        account_ref: row.get(1)?,
                        upstream_ref: row.get(2)?,
                    })
                })?
                .filter_map(|holder| holder.map(SpelledHolder::known).transpose())
                .collect::<SqlResult<_>>()?;
        }
        if table_present(conn, "ride_identity")? {
            let identity = conn
                .prepare_cached(
                    "SELECT start_local, start_utc, sport FROM ride_identity WHERE activity_id = ?1",
                )?
                .query_row(params![key], |row| {
                    Ok((row.get(0)?, row.get(1)?, row.get(2)?))
                })
                .optional()?;
            if let Some((start_local, start_utc, sport)) = identity {
                reference.start_local = Some(start_local);
                reference.start_utc = start_utc;
                reference.sport = sport;
            }
        }
        Ok(Some(reference))
    }
}

/// Where the ride `reference` names belongs in this library: the door's four
/// steps with the first holder as the arrival, the others declared, and the
/// start and sport as the identity. A reference with no holder is placed by
/// its identity alone.
///
/// # Errors
///
/// A read of the library that failed.
pub fn find(conn: &Connection, reference: &RideRef) -> SqlResult<Placed> {
    let declared: Vec<(SourceKind, String)> = reference
        .holders
        .iter()
        .skip(1)
        .map(|h| (h.kind, h.upstream_ref.clone()))
        .collect();
    let identity = reference.start_local.map(|start_local| RideIdentity {
        device_serial: reference.device_serial,
        created_unix: reference.created_unix,
        start_local,
        start_utc: reference.start_utc,
        sport: reference
            .sport
            .clone()
            .unwrap_or_else(|| "Other".to_string()),
        elapsed_secs: None,
        multisport: false,
    });
    let Some(first) = reference.holders.first() else {
        return place_by_identity(conn, identity.as_ref());
    };
    place(
        conn,
        &Arrival {
            kind: first.kind,
            upstream_ref: &first.upstream_ref,
            declared: &declared,
            identity: identity.as_ref(),
        },
    )
}

#[cfg(test)]
#[path = "tests/ride_door.rs"]
mod tests;
