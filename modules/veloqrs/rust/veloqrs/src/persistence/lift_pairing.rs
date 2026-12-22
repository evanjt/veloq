//! A lift this phone recorded and a recording of it from elsewhere, paired or
//! parted by hand.
//!
//! The door pairs a lift by itself when that is certain
//! ([`super::ride_identity::overlapping_lift_for`]). When it is not, the
//! athlete pairs the phone's lift with another recording of the day, and the
//! phone's recording joins that row as it joins one the door found: its
//! session, its sets, its sources and its file move there and its own row
//! goes. Parting gives both back as they were: the side that joined leaves
//! the row it joined and is stored again from its own file, and the row keeps
//! the rest.
//!
//! A pairing by hand is held by the row's sources, which the door asks before
//! anything else, so a later sync finds the pair. Every pairing, by hand or by
//! the door, sets the partner's own sets aside in `lift_pairs` before the
//! phone's replace them ([`set_aside_partner_sets`]), so parting gives them
//! back when the row keeps no file to read them from. A parting is remembered
//! there too, by the phone's recording: a parted recording is never paired by
//! the door again, from either side, and only a pairing by hand clears it.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::recordings::provisional_activity_id;
use super::{PersistentEngine, SourceKind};

/// Whether the athlete parted the phone recording `recording_id` from its pair.
///
/// # Errors
///
/// A read of the library that failed.
pub fn parted(conn: &Connection, recording_id: &str) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT 1 FROM lift_pairs WHERE recording_id = ?1 AND parted_at IS NOT NULL",
    )?
    .exists(params![recording_id])
}

/// Whether the row `key` holds a phone recording the athlete parted from its
/// pair, so the door pairs nothing with it.
///
/// # Errors
///
/// A read of the library that failed.
pub fn holds_parted(conn: &Connection, key: &str) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT 1 FROM ride_sources s JOIN lift_pairs p ON p.recording_id = s.upstream_ref
         WHERE s.activity_id = ?1 AND s.kind = 'phone' AND p.parted_at IS NOT NULL",
    )?
    .exists(params![key])
}

/// Set aside the sets the row `partner` holds before the phone recording
/// `recording` joins it and its own sets replace them, written as a strength
/// FIT. Clears a parting of `recording`. Run inside the caller's transaction,
/// before the phone's session moves.
///
/// # Errors
///
/// A read or write of the library that failed.
pub(crate) fn set_aside_partner_sets(
    conn: &Connection,
    recording: &str,
    partner: &str,
) -> SqlResult<()> {
    let sets = crate::persistence::export::activity_strength(conn, partner)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?
        .filter(|session| !session.sets.is_empty())
        .map(|session| session.to_fit());
    conn.execute(
        "INSERT OR REPLACE INTO lift_pairs (recording_id, partner_sets, parted_at)
         VALUES (?1, ?2, NULL)",
        params![recording, sets],
    )?;
    Ok(())
}

/// The sets set aside for the partner of `recording`, as a strength FIT.
fn partner_sets(conn: &Connection, recording: &str) -> SqlResult<Option<Vec<u8>>> {
    Ok(conn
        .prepare_cached("SELECT partner_sets FROM lift_pairs WHERE recording_id = ?1")?
        .query_row(params![recording], |row| row.get::<_, Option<Vec<u8>>>(0))
        .optional()?
        .flatten())
}

/// The phone recording the row `key` holds, the first it met.
fn phone_recording_of(conn: &Connection, key: &str) -> SqlResult<Option<String>> {
    conn.prepare_cached(
        "SELECT upstream_ref FROM ride_sources WHERE activity_id = ?1 AND kind = 'phone'
         ORDER BY first_seen, rowid LIMIT 1",
    )?
    .query_row(params![key], |row| row.get(0))
    .optional()
}

/// The intervals.icu id the phone recording's own upload landed as, if it
/// has: that holder is the phone's, not a recording from elsewhere.
fn own_upload_ref(conn: &Connection, recording: &str) -> SqlResult<Option<String>> {
    conn.prepare_cached(
        "SELECT u.upstream_ref FROM ride_uploads u JOIN recordings r ON r.id = ?1
         WHERE u.target = ?2 AND u.upstream_ref IS NOT NULL
           AND u.activity_id IN (r.engine_activity_id, 'local-recording-' || r.id)
         LIMIT 1",
    )?
    .query_row(params![recording, super::ride_uploads::INTERVALS], |row| {
        row.get(0)
    })
    .optional()
}

/// A source that holds a ride: its kind, account and reference.
type Holding = (SourceKind, String, String);

/// The sources of `key` that came with the phone recording `recording`: the
/// phone's own, and the intervals.icu id its upload landed as.
fn phone_holders(conn: &Connection, key: &str, recording: &str) -> SqlResult<Vec<Holding>> {
    let upload = own_upload_ref(conn, recording)?;
    Ok(all_holders(conn, key)?
        .into_iter()
        .filter(|(kind, _, upstream)| match kind {
            SourceKind::Phone => upstream == recording,
            SourceKind::Intervals => upload.as_deref() == Some(upstream.as_str()),
            _ => false,
        })
        .collect())
}

/// The sources of `key` that did not come with the phone recording
/// `recording`.
fn other_holders(conn: &Connection, key: &str, recording: &str) -> SqlResult<Vec<Holding>> {
    let phone = phone_holders(conn, key, recording)?;
    Ok(all_holders(conn, key)?
        .into_iter()
        .filter(|holder| !phone.contains(holder))
        .collect())
}

fn all_holders(conn: &Connection, key: &str) -> SqlResult<Vec<Holding>> {
    conn.prepare_cached(
        "SELECT kind, account_ref, upstream_ref FROM ride_sources
         WHERE activity_id = ?1 ORDER BY first_seen, rowid",
    )?
    .query_map(params![key], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?))
    })?
    .collect()
}

/// Whether `key` holds a reference of `kind`.
fn holds_kind(conn: &Connection, key: &str, kind: SourceKind) -> SqlResult<bool> {
    super::ride_door::held_by(conn, key, kind)
}

/// A recording of the day the athlete can pair a phone lift with.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiftPartner {
    pub activity_id: String,
    pub name: String,
    pub sport: String,
    /// The start on the athlete's wall clock, in seconds.
    /// Unit: epoch_second.
    pub start_local: i64,
    /// Seconds, none when the source gave no length.
    /// Unit: second.
    pub elapsed_secs: Option<i64>,
}

/// Whether a lift is paired with a recording from elsewhere, and what the
/// athlete can do about it on its page.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiftPairing {
    /// The phone's recording and one from elsewhere are this one activity.
    pub paired: bool,
    /// The pair can be parted: the side that joined still has its own file.
    pub can_part: bool,
    /// The recordings of the day this lift can be paired with, empty when it
    /// is paired.
    pub partners: Vec<FfiLiftPartner>,
}

/// What the page of the lift `key` offers: none for an activity this phone
/// did not record or that is not a lift.
///
/// # Errors
///
/// A read of the library that failed.
pub fn lift_pairing_of(conn: &Connection, key: &str) -> SqlResult<Option<FfiLiftPairing>> {
    let Some(recording) = phone_recording_of(conn, key)? else {
        return Ok(None);
    };
    let identity: Option<(i64, Option<String>)> = conn
        .prepare_cached("SELECT start_local, sport FROM ride_identity WHERE activity_id = ?1")?
        .query_row(params![key], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?;
    let Some((start_local, sport)) = identity else {
        return Ok(None);
    };
    if crate::sport::sport_family(sport.as_deref().unwrap_or_default()) != "Strength" {
        return Ok(None);
    }
    if !other_holders(conn, key, &recording)?.is_empty() {
        return Ok(Some(FfiLiftPairing {
            paired: true,
            can_part: parting_plan(conn, key)?.is_some(),
            partners: Vec::new(),
        }));
    }
    // The day on the wall clock the lift started on.
    let day = start_local.div_euclid(86_400) * 86_400;
    let intervals_held = holds_kind(conn, key, SourceKind::Intervals)?;
    let partners = conn
        .prepare_cached(
            "SELECT i.activity_id, COALESCE(json_extract(b.raw, '$.name'), ''),
                    COALESCE(i.sport, ''), i.start_local, i.elapsed_secs
             FROM ride_identity i
             JOIN activity_bodies b ON b.activity_id = i.activity_id
             WHERE i.start_local >= ?1 AND i.start_local < ?1 + 86400
               AND i.activity_id <> ?2
               AND NOT EXISTS (SELECT 1 FROM ride_sources s
                               WHERE s.activity_id = i.activity_id AND s.kind = 'phone')
               AND NOT (?3 AND EXISTS (SELECT 1 FROM ride_sources s
                               WHERE s.activity_id = i.activity_id AND s.kind = 'intervals'))
             ORDER BY i.start_local, i.activity_id",
        )?
        .query_map(params![day, key, intervals_held], |row| {
            Ok(FfiLiftPartner {
                activity_id: row.get(0)?,
                name: row.get(1)?,
                sport: row.get(2)?,
                start_local: row.get(3)?,
                elapsed_secs: row.get(4)?,
            })
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(Some(FfiLiftPairing {
        paired: false,
        can_part: false,
        partners,
    }))
}

/// Why a pairing or a parting was refused. Nothing is changed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PairingRefusal {
    /// The activity is not a lift this phone recorded on its own.
    NotPhoneLift,
    /// The activity to pair with is missing, is the lift itself, holds a
    /// phone recording, or is held by intervals.icu as the lift is.
    NotPartner,
    /// The activity is not a pair.
    NotPaired,
    /// The side that joined has no file of its own to be stored from again.
    NoFile,
    Storage(String),
}

impl std::fmt::Display for PairingRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotPhoneLift => write!(f, "the activity is not a lift this phone recorded"),
            Self::NotPartner => write!(f, "the lift cannot be paired with that activity"),
            Self::NotPaired => write!(f, "the activity is not a pair"),
            Self::NoFile => write!(f, "the recording that joined has no file of its own"),
            Self::Storage(msg) => write!(f, "{msg}"),
        }
    }
}

impl From<rusqlite::Error> for PairingRefusal {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error.to_string())
    }
}

/// How a pair is parted: which side leaves, under which key, from which file.
struct Parting {
    recording: String,
    /// The side that leaves is the phone's recording; otherwise it is the
    /// recording from elsewhere that joined the phone's row.
    phone_leaves: bool,
    /// The key the side that leaves is stored under again.
    key: String,
    /// Its file, and the source the file came from.
    file: Vec<u8>,
    source: SourceKind,
}

/// The kept files of `key` from `source`, or from any source but the phone
/// when `source` is none: the original first, then those held beside it.
fn kept_files(
    conn: &Connection,
    key: &str,
    source: Option<SourceKind>,
) -> SqlResult<Vec<(SourceKind, Vec<u8>)>> {
    let wanted = |kind: SourceKind| source.map_or(kind != SourceKind::Phone, |s| s == kind);
    let mut files = Vec::new();
    let main: Option<String> = conn
        .prepare_cached("SELECT source FROM ride_originals WHERE activity_id = ?1")?
        .query_row(params![key], |row| row.get(0))
        .optional()?;
    if let Some(kind) = main.as_deref().and_then(SourceKind::parse_any)
        && wanted(kind)
        && let Some(bytes) = super::originals::original_of(conn, key)?
    {
        files.push((kind, bytes));
    }
    for (word, _, bytes) in super::originals::extra_files_by_source_of(conn, key)? {
        if let Some(kind) = SourceKind::parse_any(&word)
            && wanted(kind)
        {
            files.push((kind, bytes));
        }
    }
    Ok(files)
}

/// The FIT the phone recording `recording` wrote, from the row's kept files
/// or the recording's file on disk.
fn phone_file(conn: &Connection, key: &str, recording: &str) -> SqlResult<Option<Vec<u8>>> {
    if let Some((_, bytes)) = kept_files(conn, key, Some(SourceKind::Phone))?
        .into_iter()
        .next()
    {
        return Ok(Some(bytes));
    }
    let path: Option<String> = conn
        .prepare_cached("SELECT fit_path FROM recordings WHERE id = ?1 AND fit_path <> ''")?
        .query_row(params![recording], |row| row.get(0))
        .optional()?;
    Ok(path
        .and_then(|path| crate::net::upload_recording::recording_file(&path))
        .and_then(|path| std::fs::read(path).ok()))
}

/// How the pair `key` would be parted, none when it is not a pair or the side
/// that joined has no file to be stored from again.
fn parting_plan(conn: &Connection, key: &str) -> SqlResult<Option<Parting>> {
    let Some(recording) = phone_recording_of(conn, key)? else {
        return Ok(None);
    };
    let others = other_holders(conn, key, &recording)?;
    if others.is_empty() {
        return Ok(None);
    }
    let own_key = provisional_activity_id(&recording);
    if own_key != key {
        // The phone joined a row from elsewhere, and it leaves.
        return Ok(phone_file(conn, key, &recording)?.map(|file| Parting {
            recording,
            phone_leaves: true,
            key: own_key,
            file,
            source: SourceKind::Phone,
        }));
    }
    // A recording from elsewhere joined the phone's row: it leaves under the
    // key its own source mints.
    let Some((source, file)) = kept_files(conn, key, None)?.into_iter().next() else {
        return Ok(None);
    };
    let minted = others.iter().find_map(|(kind, _, upstream)| match kind {
        SourceKind::Garmin => upstream
            .parse::<i64>()
            .ok()
            .map(super::origin::garmin_source_key),
        SourceKind::Files => Some(super::origin::file_source_key_of_digest(upstream)),
        _ => None,
    });
    Ok(minted.map(|key| Parting {
        recording,
        phone_leaves: false,
        key,
        file,
        source,
    }))
}

/// Delete the kept files of `key` from the side that leaves: the phone's when
/// `phone` is set, every other otherwise. A file held beside the original
/// takes its place when the original goes.
fn release_files(conn: &Connection, key: &str, phone: bool) -> SqlResult<()> {
    let leaves = |kind: SourceKind| (kind == SourceKind::Phone) == phone;
    let staying: Vec<(SourceKind, Vec<u8>)> = kept_files(conn, key, None)?
        .into_iter()
        .chain(kept_files(conn, key, Some(SourceKind::Phone))?)
        .filter(|(kind, _)| !leaves(*kind))
        .collect();
    let kept_at = super::originals::original_kept_at(conn, key)?.unwrap_or_default();
    conn.execute(
        "DELETE FROM ride_originals WHERE activity_id = ?1",
        params![key],
    )?;
    conn.execute(
        "DELETE FROM ride_original_extras WHERE activity_id = ?1",
        params![key],
    )?;
    for (kind, bytes) in staying {
        let format = super::originals::format_of(&bytes);
        super::originals::keep_fuller(conn, key, kind, format, &bytes, kept_at)?;
    }
    Ok(())
}

impl PersistentEngine {
    /// Pair the lift `phone_key` this phone recorded with the recording
    /// `partner` of the same workout from elsewhere: the phone's session, its
    /// sets, its sources and its file move to `partner`, and its own row goes.
    /// Clears a parting the athlete made before. Answers the key the pair is
    /// held under.
    ///
    /// # Errors
    ///
    /// A refusal names why, and nothing is changed.
    pub fn pair_lift(&mut self, phone_key: &str, partner: &str) -> Result<String, PairingRefusal> {
        let conn = &self.db;
        let Some(recording) = phone_recording_of(conn, phone_key)? else {
            return Err(PairingRefusal::NotPhoneLift);
        };
        let pairing = lift_pairing_of(conn, phone_key)?;
        let Some(pairing) = pairing.filter(|p| !p.paired) else {
            return Err(PairingRefusal::NotPhoneLift);
        };
        if !pairing.partners.iter().any(|p| p.activity_id == partner) {
            return Err(PairingRefusal::NotPartner);
        }
        let file = phone_file(conn, phone_key, &recording)?;
        crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
            set_aside_partner_sets(&self.db, &recording, partner)?;
            self.rehome_sessions_held_by(phone_key, partner, None)?;
            self.db.execute(
                "UPDATE OR IGNORE ride_sources SET activity_id = ?2 WHERE activity_id = ?1",
                params![phone_key, partner],
            )?;
            if let Some(bytes) = &file {
                super::originals::keep_fuller(
                    &self.db,
                    partner,
                    SourceKind::Phone,
                    "fit",
                    bytes,
                    chrono::Utc::now().timestamp(),
                )?;
            }
            self.db.execute(
                "UPDATE recordings SET engine_activity_id = ?2 WHERE id = ?1",
                params![recording, partner],
            )?;
            Ok(())
        })?;
        self.remove_activity(phone_key)?;
        Ok(partner.to_string())
    }

    /// Part the pair `key`: the side that joined it leaves and is stored again
    /// from its own file under its own key, with its sources, and its session
    /// when it is the phone's; the row keeps the rest. The phone's recording is
    /// remembered as parted, so the door does not pair it again. Answers the
    /// key the side that left is stored under.
    ///
    /// # Errors
    ///
    /// A refusal names why, and nothing is changed.
    pub fn part_lift(&mut self, key: &str) -> Result<String, PairingRefusal> {
        use crate::net::garmin::ingest::{Kept, finish_batch, prepare_file, store};

        let Some(parting) = parting_plan(&self.db, key)? else {
            let paired = match phone_recording_of(&self.db, key)? {
                Some(recording) => !other_holders(&self.db, key, &recording)?.is_empty(),
                None => false,
            };
            return Err(if paired {
                PairingRefusal::NoFile
            } else {
                PairingRefusal::NotPaired
            });
        };
        let mut prepared = prepare_file(&parting.key, &parting.file)
            .map_err(|e| PairingRefusal::Storage(e.to_string()))?;
        if parting.phone_leaves
            && let Some(name) = self
                .db
                .query_row(
                    "SELECT name FROM recordings WHERE id = ?1",
                    params![parting.recording],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
                .filter(|name| !name.trim().is_empty())
            && let Ok(serde_json::Value::Object(mut body)) =
                serde_json::from_str::<serde_json::Value>(&prepared.body.raw)
        {
            body.insert("name".into(), name.trim().into());
            prepared.body.raw = serde_json::Value::Object(body).to_string();
        }
        let leaving = if parting.phone_leaves {
            phone_holders(&self.db, key, &parting.recording)?
        } else {
            other_holders(&self.db, key, &parting.recording)?
        };
        let now = chrono::Utc::now().timestamp();
        crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
            for (kind, account, upstream) in &leaving {
                self.db.execute(
                    "DELETE FROM ride_sources
                     WHERE activity_id = ?1 AND kind = ?2 AND account_ref = ?3 AND upstream_ref = ?4",
                    params![key, kind, account, upstream],
                )?;
            }
            release_files(&self.db, key, parting.phone_leaves)?;
            if parting.phone_leaves {
                self.db.execute(
                    "UPDATE recordings SET engine_activity_id = ?2 WHERE id = ?1",
                    params![parting.recording, parting.key],
                )?;
            }
            self.db.execute(
                "INSERT INTO lift_pairs (recording_id, parted_at) VALUES (?1, ?2)
                 ON CONFLICT (recording_id) DO UPDATE SET parted_at = excluded.parted_at",
                params![parting.recording, now],
            )?;
            Ok(())
        })?;
        store(
            self,
            &prepared,
            &parting.file,
            Kept::Table {
                source: parting.source,
            },
        )
        .map_err(|e| PairingRefusal::Storage(e.to_string()))?;
        crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
            for (kind, account, upstream) in &leaving {
                super::ride_sources::record(&self.db, &parting.key, *kind, account, upstream, now)?;
            }
            if parting.phone_leaves {
                // The session goes with the phone, and the row takes back the
                // sets its own file holds, or those set aside when it joined.
                self.rehome_sessions_held_by(key, &parting.key, None)?;
                let own = kept_files(&self.db, key, None)?.into_iter().next();
                // The sets set aside came from the source that holds the row.
                let origin = other_holders(&self.db, key, &parting.recording)?
                    .first()
                    .map(|(kind, ..)| super::Origin::from(*kind));
                match own {
                    Some((source, bytes)) => {
                        self.settle_fit_bytes(key, &bytes, super::Origin::from(source))?;
                    }
                    None => {
                        if let Some(bytes) = partner_sets(&self.db, &parting.recording)?
                            && let Some(origin) = origin
                        {
                            self.settle_fit_bytes(key, &bytes, origin)?;
                        }
                    }
                }
            }
            Ok(())
        })?;
        finish_batch(self, std::slice::from_ref(&parting.key));
        Ok(parting.key)
    }
}

#[cfg(test)]
#[path = "tests/lift_pairing.rs"]
mod tests;
