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

use super::originals::kept_formatted_files_of;
use super::recordings::provisional_activity_id;
use super::source_kind::Origin;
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
/// FIT with the exercise each file gave, not the one the athlete corrected to,
/// so parting stores them and their corrections apply again. Clears a parting
/// of `recording`. Run inside the caller's transaction, before the phone's
/// session moves.
///
/// # Errors
///
/// A read or write of the library that failed.
pub(crate) fn set_aside_partner_sets(
    conn: &Connection,
    recording: &str,
    partner: &str,
) -> SqlResult<()> {
    let sets = crate::persistence::export::activity_strength_as_file(conn, partner)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?
        .filter(|session| !session.sets.is_empty())
        .map(|session| session.to_fit());
    conn.execute(
        // An upsert: the answer to a watch's question outlives a re-pair.
        "INSERT INTO lift_pairs (recording_id, partner_sets, parted_at) VALUES (?1, ?2, NULL)
         ON CONFLICT (recording_id) DO UPDATE SET partner_sets = excluded.partner_sets,
            parted_at = NULL",
        params![recording, sets],
    )?;
    Ok(())
}

/// Place a pair a backup carries: the parting and the sets set aside, each a
/// part of the row that may arrive apart from the other. The library's own
/// parting and sets stand over a carried one.
///
/// `sets_hex` is the sets as the backup writes them, hex text. Text that is not
/// hex places no sets. The answer to a watch's question travels with its key.
///
/// # Errors
///
/// A write of the library that failed.
pub(crate) fn place(
    conn: &Connection,
    recording: &str,
    parted_at: Option<i64>,
    sets_hex: Option<&str>,
    answer: Option<(&str, &str)>,
) -> SqlResult<()> {
    let sets = sets_hex.and_then(from_hex);
    let (answer, answer_key) = answer.unzip();
    conn.execute(
        "INSERT INTO lift_pairs (recording_id, partner_sets, parted_at, watch_answer, watch_answer_key)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (recording_id) DO UPDATE SET
            partner_sets = COALESCE(lift_pairs.partner_sets, excluded.partner_sets),
            parted_at = COALESCE(lift_pairs.parted_at, excluded.parted_at),
            watch_answer = COALESCE(lift_pairs.watch_answer, excluded.watch_answer),
            watch_answer_key = CASE WHEN lift_pairs.watch_answer IS NULL
                THEN excluded.watch_answer_key ELSE lift_pairs.watch_answer_key END",
        params![recording, sets, parted_at, answer, answer_key],
    )?;
    Ok(())
}

fn from_hex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(text.get(at..at + 2)?, 16).ok())
        .collect()
}

/// Set aside the sets of a FIT file from elsewhere that joined the row `key`,
/// when the phone's lift was saved first and holds the row: the order in which
/// the pair formed does not change what parting gives back. The first file to
/// bring sets is kept, and a file with none sets nothing aside.
///
/// # Errors
///
/// A read or write of the library that failed.
pub(crate) fn set_aside_arrived_sets(conn: &Connection, key: &str, fit: &[u8]) -> SqlResult<()> {
    let Some(recording) = phone_recording_of(conn, key)? else {
        return Ok(());
    };
    if !crate::persistence::strength_sessions::claims(conn, key)?
        || partner_sets(conn, &recording)?.is_some()
    {
        return Ok(());
    }
    let reads = matches!(
        crate::persistence::strength::ParsedFit::read(crate::persistence::strength::FitIntake::Strength, fit),
        Ok(crate::persistence::strength::ParsedFit::Sets(sets)) if !sets.is_empty()
    );
    if reads {
        conn.execute(
            "INSERT INTO lift_pairs (recording_id, partner_sets, parted_at) VALUES (?1, ?2, NULL)
             ON CONFLICT (recording_id) DO UPDATE SET partner_sets = excluded.partner_sets",
            params![recording, fit],
        )?;
    }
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

/// The intervals.icu id the phone's own upload of the lift `key` landed as,
/// read from the landed `ride_uploads` row (not one a join closed as held), which follows the lift into the
/// row it joins and outlives the recording that sent it. That holder is the
/// lift's own copy, not a recording of it from elsewhere. None for a row that
/// holds no phone recording or is not a lift.
///
/// # Errors
///
/// A read of the library that failed.
pub fn own_lift_upload(conn: &Connection, key: &str) -> SqlResult<Option<String>> {
    let landed: Option<(String, Option<String>)> = conn
        .prepare_cached(
            "SELECT u.upstream_ref, i.sport FROM ride_uploads u
             JOIN ride_identity i ON i.activity_id = u.activity_id
             WHERE u.activity_id = ?1 AND u.target = ?2 AND u.state = 'uploaded'
               AND u.held = 0
               AND u.upstream_ref IS NOT NULL
               AND EXISTS (SELECT 1 FROM ride_sources s
                           WHERE s.activity_id = ?1 AND s.kind = 'phone')
             ORDER BY u.confirmed_at IS NULL, u.account_ref
             LIMIT 1",
        )?
        .query_row(params![key, super::ride_uploads::INTERVALS], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .optional()?;
    Ok(landed.and_then(|(upstream, sport)| {
        (crate::sport::sport_family(sport.as_deref().unwrap_or_default()) == "Strength")
            .then_some(upstream)
    }))
}

/// A source that holds a ride: its kind, account and reference.
type Holding = (SourceKind, String, String);

/// The sources of `key` that came with the phone recording `recording`: the
/// phone's own, and the intervals.icu id its upload landed as. An id that is
/// the row's own key is never the phone's: the row was stored from that copy,
/// and a join that closed the phone's unsent upload under it did not send
/// anything.
fn phone_holders(conn: &Connection, key: &str, recording: &str) -> SqlResult<Vec<Holding>> {
    let upload = own_lift_upload(conn, key)?;
    Ok(all_holders(conn, key)?
        .into_iter()
        .filter(|(kind, _, upstream)| match kind {
            SourceKind::Phone => upstream == recording,
            SourceKind::Intervals => {
                upstream != key && upload.as_deref() == Some(upstream.as_str())
            }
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

/// The question a watch's file raises about a lift: it holds finished sets
/// after every set the phone has.
#[derive(Debug, Clone, PartialEq)]
pub struct WatchQuestion {
    /// Names the file's extra sets, so an answer is given once for them.
    pub key: String,
    pub extras: Vec<crate::strength::watch_link::WatchExtra>,
}

/// What the activity page shows of an open [`WatchQuestion`]: the sets only
/// the watch's file holds, and the sets each side has.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWatchQuestion {
    /// The sets the watch's file holds past the phone's.
    pub extras: Vec<crate::strength::watch_link::WatchExtra>,
    /// Done working sets the phone holds.
    /// Unit: count.
    pub phone_sets: u32,
}

/// The open question of the lift `key` as the page reads it.
///
/// # Errors
///
/// A read of the library that failed.
pub fn ffi_watch_question_of(conn: &Connection, key: &str) -> SqlResult<Option<FfiWatchQuestion>> {
    let Some(question) = watch_question_of(conn, key)? else {
        return Ok(None);
    };
    let phone_sets = crate::persistence::strength_sessions::finished_session_claiming(conn, key)?
        .map_or(0, |session| {
            session
                .exercises
                .iter()
                .flat_map(|e| e.sets.iter())
                .filter(|set| set.done && !set.warm_up)
                .count()
        });
    Ok(Some(FfiWatchQuestion {
        extras: question.extras,
        phone_sets: u32::try_from(phone_sets).unwrap_or(u32::MAX),
    }))
}

/// Count one more correction to the lift `key` that the intervals.icu copy
/// Garmin supplied lacks. A lift with no phone recording owes nothing.
///
/// # Errors
///
/// A write of the library that failed.
pub(crate) fn mark_garmin_owed(conn: &Connection, key: &str) -> SqlResult<()> {
    let Some(recording) = phone_recording_of(conn, key)? else {
        return Ok(());
    };
    conn.execute(
        "INSERT INTO lift_pairs (recording_id, garmin_owed) VALUES (?1, 1)
         ON CONFLICT (recording_id) DO UPDATE SET garmin_owed = lift_pairs.garmin_owed + 1",
        params![recording],
    )?;
    Ok(())
}

/// How many corrections to the lift `key` its Garmin copy on intervals.icu
/// lacks, the revision a send is settled against. Zero when none.
///
/// # Errors
///
/// A read of the library that failed.
pub fn garmin_owed_of(conn: &Connection, key: &str) -> SqlResult<i64> {
    let Some(recording) = phone_recording_of(conn, key)? else {
        return Ok(0);
    };
    Ok(conn
        .prepare_cached("SELECT garmin_owed FROM lift_pairs WHERE recording_id = ?1")?
        .query_row(params![recording], |row| row.get(0))
        .optional()?
        .unwrap_or(0))
}

/// A file built at `revision` landed: the Garmin copy of the lift `key` owes
/// nothing, unless a correction made since counted it on.
///
/// # Errors
///
/// A write of the library that failed.
pub(crate) fn settle_garmin_owed(conn: &Connection, key: &str, revision: i64) -> SqlResult<bool> {
    let Some(recording) = phone_recording_of(conn, key)? else {
        return Ok(false);
    };
    Ok(conn.execute(
        "UPDATE lift_pairs SET garmin_owed = 0 WHERE recording_id = ?1 AND garmin_owed = ?2",
        params![recording, revision],
    )? > 0)
}

/// The word stored when the athlete keeps the phone's sets.
pub const ANSWER_KEPT: &str = "kept";
/// The word stored when the athlete adds the watch's sets.
pub const ANSWER_ADDED: &str = "added";

/// Record the answer to the question of the lift `key`, for the file whose
/// extra sets `answer_key` names. A lift with no phone recording records
/// nothing.
///
/// # Errors
///
/// A write of the library that failed.
pub(crate) fn record_watch_answer(
    conn: &Connection,
    key: &str,
    answer: &str,
    answer_key: &str,
) -> SqlResult<()> {
    let Some(recording) = phone_recording_of(conn, key)? else {
        return Ok(());
    };
    conn.execute(
        "INSERT INTO lift_pairs (recording_id, watch_answer, watch_answer_key)
         VALUES (?1, ?2, ?3)
         ON CONFLICT (recording_id) DO UPDATE SET
            watch_answer = excluded.watch_answer, watch_answer_key = excluded.watch_answer_key",
        params![recording, answer, answer_key],
    )?;
    Ok(())
}

/// The open question of the lift `key`: the sets the watch's file holds past
/// the phone's, unless the athlete already answered for that file. None for a
/// lift no watch followed, one with no such sets, or one answered. Nothing is
/// asked while the lift holds an undone working set, since the athlete's word
/// stands when they un-ticked one.
///
/// # Errors
///
/// A read of the library that failed.
pub fn watch_question_of(conn: &Connection, key: &str) -> SqlResult<Option<WatchQuestion>> {
    let Some(session) =
        crate::persistence::strength_sessions::finished_session_claiming(conn, key)?
    else {
        return Ok(None);
    };
    watch_question_for(conn, key, &session, false)
}

/// The question the watch's file raises about `session`, the lift under `key`
/// as it stands now or as an edit would leave it. With `ignore_answer` the
/// answer already stored is not read, so the key an edit must answer is found.
pub(crate) fn watch_question_for(
    conn: &Connection,
    key: &str,
    session: &crate::persistence::strength_sessions::StrengthSession,
    ignore_answer: bool,
) -> SqlResult<Option<WatchQuestion>> {
    let lift = super::originals::kept_files_of(conn, key)?
        .into_iter()
        .filter(|(source, _)| *source != SourceKind::Phone)
        .filter_map(|(_, bytes)| {
            crate::fit::parse::parse_fit_watch_lift(&bytes)
                .ok()
                .flatten()
        })
        .find(|lift| lift.session_id == session.id);
    let Some(lift) = lift else {
        return Ok(None);
    };
    let unticked = session
        .exercises
        .iter()
        .flat_map(|e| e.sets.iter())
        .any(|set| !set.done && !set.warm_up);
    if unticked {
        return Ok(None);
    }
    let extras = crate::strength::watch_link::extra_file_sets(session, &lift.active_sets);
    let Some(first) = extras.first() else {
        return Ok(None);
    };
    let question_key = format!("{}:{}", first.end_at.0, extras.len());
    let answered: Option<String> = match phone_recording_of(conn, key)?.filter(|_| !ignore_answer) {
        Some(recording) => conn
            .prepare_cached(
                "SELECT watch_answer_key FROM lift_pairs
                 WHERE recording_id = ?1 AND watch_answer IS NOT NULL",
            )?
            .query_row(params![recording], |row| row.get(0))
            .optional()?
            .flatten(),
        None => None,
    };
    Ok(
        (answered.as_deref() != Some(question_key.as_str())).then_some(WatchQuestion {
            key: question_key,
            extras,
        }),
    )
}

/// A recording of the day the athlete can pair a phone lift with.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiftPartner {
    pub activity_id: String,
    pub name: String,
    pub sport: String,
    /// The start on the athlete's wall clock, in seconds.
    /// Unit: epoch_second.
    pub start_local: f64,
    /// Seconds, none when the source gave no length.
    /// Unit: second.
    pub elapsed_secs: Option<f64>,
    /// The i18next key of the name of the source that holds the recording,
    /// none when no source is recorded for it.
    pub source: Option<String>,
}

/// Whether a lift is paired with a recording from elsewhere, and what the
/// athlete can do about it on its page.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiftPairing {
    /// The phone's recording and one from elsewhere are this one activity.
    pub paired: bool,
    /// The pair can be parted: the side that joined still has its own file.
    pub can_part: bool,
    /// The recordings of the day this lift can be paired with, empty when it
    /// is paired.
    pub partners: Vec<FfiLiftPartner>,
    /// The i18next key of the name of the source the recording that joined
    /// came from, set while paired.
    pub source: Option<String>,
    /// How many intervals.icu activities the pair is held under, so the page
    /// can say intervals.icu lists it more than once. Zero when not paired.
    pub intervals_copies: u32,
}

/// The number of intervals.icu ids `key` is held under now: a copy that has
/// departed, or that belongs to an account since replaced, is not counted.
fn intervals_copies_of(conn: &Connection, key: &str) -> SqlResult<u32> {
    conn.query_row(
        concat!(
            "SELECT COUNT(DISTINCT rs.upstream_ref) FROM ride_sources rs
             WHERE rs.activity_id = ?1 AND rs.kind = 'intervals' AND ",
            super::ride_sources::live_holder_sql!("rs")
        ),
        params![key],
        |row| row.get(0),
    )
}

/// The i18next key of the first source other than the phone among `holders`.
fn elsewhere_source_label(holders: &[Holding]) -> Option<String> {
    holders
        .iter()
        .map(|(kind, _, _)| *kind)
        .find(|kind| *kind != SourceKind::Phone)
        .map(|kind| kind.label_key().to_string())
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
    if crate::sport::sport_family(sport.as_deref().unwrap_or_default()) != "Strength"
        && !crate::persistence::strength_sessions::claims(conn, key)?
    {
        return Ok(None);
    }
    if !other_holders(conn, key, &recording)?.is_empty() {
        return Ok(Some(FfiLiftPairing {
            paired: true,
            can_part: parting_plan(conn, key)?.is_some(),
            partners: Vec::new(),
            source: elsewhere_source_label(&other_holders(conn, key, &recording)?),
            intervals_copies: intervals_copies_of(conn, key)?,
        }));
    }
    // The day on the wall clock the lift started on.
    let day = start_local.div_euclid(86_400) * 86_400;
    let intervals_held = super::ride_door::held_from_elsewhere(conn, key, SourceKind::Intervals)?;
    let partners = conn
        .prepare_cached(
            "SELECT i.activity_id, COALESCE(json_extract(b.raw, '$.name'), ''),
                    COALESCE(i.sport, ''), i.start_local, i.elapsed_secs,
                    EXISTS (SELECT 1 FROM gps_tracks g WHERE g.activity_id = i.activity_id)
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
            let tracked: bool = row.get(5)?;
            Ok((
                tracked,
                FfiLiftPartner {
                    activity_id: row.get(0)?,
                    name: row.get(1)?,
                    sport: row.get(2)?,
                    start_local: row.get(3)?,
                    elapsed_secs: row.get(4)?,
                    source: None,
                },
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?
        .into_iter()
        .filter(|(tracked, partner)| can_be_lift(&partner.sport, *tracked))
        .map(|(_, mut partner)| {
            partner.source = elsewhere_source_label(&all_holders(conn, &partner.activity_id)?);
            Ok(partner)
        })
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(Some(FfiLiftPairing {
        paired: false,
        can_part: false,
        partners,
        source: None,
        intervals_copies: 0,
    }))
}

/// Whether a recording of `sport` can be a phone lift's other half: a strength
/// session, or a workout of the strength family or with no sport named that
/// has no track.
fn can_be_lift(sport: &str, tracked: bool) -> bool {
    let unnamed = sport.is_empty() || sport == crate::sport::UNKNOWN;
    super::ride_identity::lifts(sport, tracked) || (unnamed && !tracked)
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
    /// Its file, the format the file is stored as, and the source it came from.
    file: Vec<u8>,
    format: String,
    source: SourceKind,
    /// The other files the recordings from elsewhere kept beside it: they
    /// leave with it, so no file the row held for them is lost.
    also: Vec<super::originals::KeptFile>,
}

/// The kept files of `key` from `source`, or from any source but the phone
/// when `source` is none: the original first, then those held beside it.
fn kept_files(
    conn: &Connection,
    key: &str,
    source: Option<SourceKind>,
) -> SqlResult<Vec<(SourceKind, Vec<u8>)>> {
    let wanted = |kind: SourceKind| source.map_or(kind != SourceKind::Phone, |s| s == kind);
    Ok(super::originals::kept_files_of(conn, key)?
        .into_iter()
        .filter(|(kind, _)| wanted(*kind))
        .collect())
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
            format: "fit".to_string(),
            source: SourceKind::Phone,
            also: Vec::new(),
        }));
    }
    // A recording from elsewhere joined the phone's row: it leaves under the
    // key its own source mints, from the file that source kept.
    let mut files: Vec<_> = super::originals::kept_formatted_files_of(conn, key)?
        .into_iter()
        .filter(|(kind, ..)| *kind != SourceKind::Phone)
        .collect();
    let minted_of = |source: SourceKind| -> Option<String> {
        let (_, _, upstream) = others.iter().find(|(kind, ..)| *kind == source)?;
        match source {
            SourceKind::Garmin => upstream
                .parse::<i64>()
                .ok()
                .map(super::origin::garmin_source_key),
            SourceKind::Files => Some(super::origin::file_source_key_of_digest(upstream)),
            kind if kind.is_health_store() => Some(super::health_session::key_of(kind, upstream)),
            _ => None,
        }
    };
    let Some(chosen) = files
        .iter()
        .position(|(source, ..)| minted_of(*source).is_some())
    else {
        return Ok(None);
    };
    let (source, format, file) = files.remove(chosen);
    let Some(minted) = minted_of(source) else {
        return Ok(None);
    };
    // The files that stay behind the chosen one leave with it. A copy of the
    // chosen file's own bytes is the same file and is not kept twice.
    files.retain(|(_, _, bytes)| *bytes != file);
    Ok(Some(Parting {
        recording,
        phone_leaves: false,
        key: minted,
        file,
        format,
        source,
        also: files,
    }))
}

/// Delete the kept files of `key` from the side that leaves: the phone's when
/// `phone` is set, every other otherwise. A file held beside the original
/// takes its place when the original goes.
fn release_files(conn: &Connection, key: &str, phone: bool) -> SqlResult<()> {
    super::originals::release_kept_files(conn, key, |kind| (kind == SourceKind::Phone) == phone)
}

/// What a pairing carried from the phone's row onto the partner's, kept in
/// `lift_pairs.carried` so parting can hand it back.
#[derive(Debug, Default, serde::Serialize, serde::Deserialize)]
struct Carried {
    edit: super::activity::edits::ActivityEdit,
    /// Label text, its key and when it was added.
    labels: Vec<(String, String, i64)>,
    /// The plan lines a note made before pairs were carried whole names.
    #[serde(default)]
    recorded: Vec<String>,
    /// What the phone row's pairs said, whoever's entry and a word that it was
    /// in no plan included.
    #[serde(default)]
    pairs: Vec<super::plan_pairs::Word>,
    copied: Vec<String>,
}

fn ids_of(conn: &Connection, sql: &str, key: &str) -> SqlResult<Vec<String>> {
    conn.prepare(sql)?
        .query_map([key], |row| row.get(0))?
        .collect()
}

/// Make the notes and effort the athlete saved with the phone's recording
/// `recording` the edit of its row `phone_key`, where it holds none, so the
/// pairing carries them as it carries an edit and parting hands them back.
/// Run inside the caller's transaction before the rows move.
fn lay_recording_values(conn: &Connection, recording: &str, phone_key: &str) -> SqlResult<()> {
    let saved: Option<(Option<String>, Option<u32>)> = conn
        .query_row(
            "SELECT notes, rpe FROM recordings WHERE id = ?1",
            params![recording],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let Some((notes, rpe)) = saved else {
        return Ok(());
    };
    let mut edit = super::activity::edits::of(conn, phone_key)?.edited;
    let before = edit.clone();
    if edit.description.is_none() {
        edit.description = notes
            .map(|notes| notes.trim().to_string())
            .filter(|notes| !notes.is_empty());
    }
    if edit.rpe.is_none() {
        edit.rpe = rpe;
    }
    if edit == before {
        return Ok(());
    }
    // A value the edit rules refuse is left on the recording, not carried.
    let Ok(edit) = super::activity::edits::checked(&edit) else {
        return Ok(());
    };
    super::activity::edits::write(
        conn,
        phone_key,
        &edit,
        &super::activity::edits::ActivityEdit::default(),
        chrono::Utc::now().timestamp(),
        Some(super::activity::edits::Editor::Athlete),
    )?;
    Ok(())
}

/// Note what moving the phone row `phone_key` onto `partner` will carry that
/// the partner does not hold: the edit fields it has none of, the labels it
/// lacks and the plan lines that name the phone's row. Run inside the caller's
/// transaction after the sets are set aside and before the rows move.
fn note_carried(
    conn: &Connection,
    recording: &str,
    phone_key: &str,
    partner: &str,
) -> SqlResult<()> {
    let mut edit = super::activity::edits::of(conn, phone_key)?.edited;
    let held = super::activity::edits::of(conn, partner)?.edited;
    if held.name.is_some() {
        edit.name = None;
    }
    if held.sport.is_some() {
        edit.sport = None;
    }
    if held.description.is_some() {
        edit.description = None;
    }
    if held.rpe.is_some() {
        edit.rpe = None;
    }
    let labels = conn
        .prepare(
            "SELECT label, label_key, added_at FROM activity_labels
             WHERE activity_id = ?1 AND label_key NOT IN
                 (SELECT label_key FROM activity_labels WHERE activity_id = ?2)",
        )?
        .query_map(params![phone_key, partner], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let carried = Carried {
        edit,
        labels,
        recorded: Vec::new(),
        pairs: super::plan_pairs::words_of(conn, phone_key)?,
        copied: ids_of(
            conn,
            "SELECT id FROM week_plan_lines WHERE copied_from_activity_id = ?1",
            phone_key,
        )?,
    };
    conn.execute(
        "UPDATE lift_pairs SET carried = ?2 WHERE recording_id = ?1",
        params![recording, serde_json::to_string(&carried).ok()],
    )?;
    Ok(())
}

/// Note the edit fields a join at save laid on the row `recording` joined, so
/// parting hands them back. The pair's row is the one the sets were set aside
/// under, and a join that set none aside has no pair to part. Run inside the
/// caller's transaction after the sets are set aside.
pub(crate) fn note_laid(
    conn: &Connection,
    recording: &str,
    laid: &super::activity::edits::ActivityEdit,
) -> SqlResult<()> {
    if *laid == super::activity::edits::ActivityEdit::default() {
        return Ok(());
    }
    let carried = Carried {
        edit: laid.clone(),
        ..Carried::default()
    };
    conn.execute(
        "UPDATE lift_pairs SET carried = ?2 WHERE recording_id = ?1",
        params![recording, serde_json::to_string(&carried).ok()],
    )?;
    Ok(())
}

/// The note of what the pair of `recording` carried.
fn read_carried(conn: &Connection, recording: &str) -> SqlResult<Carried> {
    let text = conn
        .query_row(
            "SELECT carried FROM lift_pairs WHERE recording_id = ?1",
            [recording],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten();
    Ok(text
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default())
}

/// Hand the labels and plan lines a pairing carried back from `from` to `to`,
/// inside the caller's transaction.
fn hand_back_rows(conn: &Connection, carried: &Carried, from: &str, to: &str) -> SqlResult<()> {
    for (label, label_key, added_at) in &carried.labels {
        let moved = conn.execute(
            "DELETE FROM activity_labels WHERE activity_id = ?1 AND label_key = ?2",
            params![from, label_key],
        )?;
        if moved > 0 {
            conn.execute(
                "INSERT OR IGNORE INTO activity_labels (activity_id, label, label_key, added_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![to, label, label_key, added_at],
            )?;
        }
    }
    for id in &carried.recorded {
        super::plan_pairs::hand_back(conn, from, to, id)?;
    }
    for word in &carried.pairs {
        super::plan_pairs::hand_back_word(conn, from, to, word)?;
    }
    for id in &carried.copied {
        conn.execute(
            "UPDATE week_plan_lines SET copied_from_activity_id = ?2
             WHERE id = ?3 AND copied_from_activity_id = ?1",
            params![from, to, id],
        )?;
    }
    Ok(())
}

impl PersistentEngine {
    /// Answer the open question of the lift `key`: keep the phone's sets, or
    /// add the watch's extra sets with their reps blank. Either closes the
    /// question for that file. Answers whether a set was added. Nothing is
    /// recorded when no question is open.
    ///
    /// # Errors
    ///
    /// The lift's file could not be written, or the library failed.
    pub fn answer_watch_question(
        &self,
        key: &str,
        add: bool,
        files_root: &std::path::Path,
    ) -> Result<bool, crate::persistence::strength_sessions::RecordedEditError> {
        let Some(question) = watch_question_of(&self.db, key)? else {
            return Ok(false);
        };
        let edits: Vec<_> = if add {
            question
                .extras
                .iter()
                .map(|extra| {
                    crate::persistence::strength_sessions::RecordedSetEdit::FromWatchFile {
                        end_at: extra.end_at.0,
                        duration_secs: extra.duration_secs,
                    }
                })
                .collect()
        } else {
            Vec::new()
        };
        let word = if add { ANSWER_ADDED } else { ANSWER_KEPT };
        self.edit_recorded_strength_sets(key, &edits, files_root, Some((word, &question.key)))?;
        Ok(add)
    }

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
        crate::persistence::begin_write_txn(conn)?;
        let paired = (|| -> Result<(), PairingRefusal> {
            crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
                set_aside_partner_sets(&self.db, &recording, partner)?;
                self.rehome_sessions_held_by(phone_key, partner, None)?;
                lay_recording_values(&self.db, &recording, phone_key)?;
                super::ride_uploads::settle_on_join(
                    &self.db,
                    phone_key,
                    partner,
                    chrono::Utc::now().timestamp_millis(),
                )?;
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
                note_carried(&self.db, &recording, phone_key, partner)?;
                super::ride_rows::move_record_rows(&self.db, phone_key, partner)?;
                // An alert or an open page that names the phone's key still opens
                // the lift.
                super::ride_sources::record_merge(&self.db, phone_key, partner)?;
                super::activity::history::note_joined(
                    &self.db,
                    partner,
                    phone_key,
                    Some(SourceKind::Phone.as_str()),
                )?;
                Ok(())
            })?;
            self.load_heatmap_hidden()?;
            self.load_groups()?;
            self.remove_activity_for(
                phone_key,
                super::activity::removal::RemovalCause::JoinedAnother,
            )?;
            Ok(())
        })()
        .and_then(|()| Ok(crate::persistence::commit_write_txn(&self.db)?));
        if let Err(error) = paired {
            // Nothing moved: the phone's row and the partner's are as they
            // were, and the tiers are put right from them.
            crate::persistence::rollback_write_txn(&self.db);
            self.reload_cached_metrics(phone_key);
            self.reload_cached_metrics(partner);
            self.load_heatmap_hidden()?;
            self.load_groups()?;
            return Err(error);
        }
        self.reload_cached_metrics(partner);
        Ok(partner.to_string())
    }

    /// Take from the row `key` the series, laps and measured figures that a
    /// source in `gave` supplied, and lay those its own file `own` holds in
    /// their place, so a figure the leaving side measured is counted by the
    /// side that left and not twice. A body intervals.icu serves keeps its
    /// figures. Parts a source in `gave` did not supply are left alone.
    fn take_back_given(
        &mut self,
        key: &str,
        gave: &[Origin],
        own: Option<(SourceKind, String, Vec<u8>)>,
    ) -> SqlResult<()> {
        use super::ride_parts::{self, Part};
        let supplied = |part: Part| -> SqlResult<bool> {
            Ok(ride_parts::origin_of(&self.db, key, part)?.is_some_and(|o| gave.contains(&o)))
        };
        let series = supplied(Part::Series)?;
        let laps = supplied(Part::Laps)?;
        let body = supplied(Part::Body)?;
        if !(series || laps || body) {
            return Ok(());
        }
        let own_kind = own.as_ref().map(|(kind, ..)| *kind);
        let prepared = own.and_then(|(_, format, bytes)| {
            crate::net::import::rebuild::prepare_kept(key, &format, &bytes).ok()
        });
        if series {
            self.db.execute(
                "DELETE FROM activity_streams WHERE activity_id = ?1",
                params![key],
            )?;
            ride_parts::clear(&self.db, key, Part::Series)?;
            if let Some(prepared) = &prepared
                && let Some(kind) = own_kind
                && !prepared.streams.is_empty()
            {
                self.rederive_stored_series(key, &prepared.streams, Origin::Source(kind))?;
            }
            self.invalidate_perf_cache();
        }
        if laps {
            self.drop_file_laps(key)?;
        }
        if (series || body) && !super::ride_supply::served(&self.db, key)? {
            let none = crate::FfiActivityBody {
                activity_id: key.to_string(),
                date: 0.0,
                raw: "{}".to_string(),
            };
            let offered = prepared.as_ref().map_or(&none, |p| &p.body);
            self.take_file_body(key, offered, (None, None), true)?;
            match own_kind {
                Some(kind) if prepared.is_some() => {
                    ride_parts::stamp_now(&self.db, key, Part::Body, Origin::Source(kind))?;
                }
                _ => ride_parts::clear(&self.db, key, Part::Body)?,
            }
        }
        Ok(())
    }

    /// Give the edit fields a pairing carried back: the row `from` drops those
    /// that still read as carried, and `to` takes them.
    fn hand_back_edit(
        &mut self,
        from: &str,
        to: &str,
        carried: &super::activity::edits::ActivityEdit,
    ) -> Result<(), PairingRefusal> {
        use super::activity::edits::ActivityEdit;
        if *carried == ActivityEdit::default() {
            return Ok(());
        }
        let mut held = super::activity::edits::of(&self.db, from)?.edited;
        if held.name == carried.name {
            held.name = None;
        }
        if held.sport == carried.sport {
            held.sport = None;
        }
        if held.description == carried.description {
            held.description = None;
        }
        if held.rpe == carried.rpe {
            held.rpe = None;
        }
        self.set_activity_edit(from, &held)
            .and_then(|()| self.set_activity_edit(to, carried))
            .map_err(PairingRefusal::Storage)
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
        let mut prepared = if parting.format == "fit" {
            prepare_file(&parting.key, &parting.file)
        } else {
            crate::net::import::rebuild::prepare_kept(&parting.key, &parting.format, &parting.file)
        }
        .map_err(|e| PairingRefusal::Storage(e.to_string()))?;
        if parting.phone_leaves
            && let Some((name, notes, rpe)) = self
                .db
                .query_row(
                    "SELECT name, notes, rpe FROM recordings WHERE id = ?1",
                    params![parting.recording],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, Option<String>>(1)?,
                            row.get::<_, Option<u32>>(2)?,
                        ))
                    },
                )
                .optional()?
            && let Ok(serde_json::Value::Object(mut body)) =
                serde_json::from_str::<serde_json::Value>(&prepared.body.raw)
        {
            // What the athlete saved with the recording goes back beside its
            // name: a file holds neither notes nor effort.
            if !name.trim().is_empty() {
                body.insert("name".into(), name.trim().into());
            }
            if let Some(notes) = notes.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
                body.insert("description".into(), notes.into());
            }
            if let Some(rpe) = rpe.filter(|rpe| super::activity::edits::RPE_RANGE.contains(rpe)) {
                body.insert("icu_rpe".into(), rpe.into());
            }
            prepared.body.raw = serde_json::Value::Object(body).to_string();
        }
        let leaving = if parting.phone_leaves {
            phone_holders(&self.db, key, &parting.recording)?
        } else {
            other_holders(&self.db, key, &parting.recording)?
        };
        let now = chrono::Utc::now().timestamp();
        let carried = if parting.phone_leaves {
            read_carried(&self.db, &parting.recording)?
        } else {
            Carried::default()
        };
        crate::persistence::begin_write_txn(&self.db)?;
        let outcome = (|| -> Result<(), PairingRefusal> {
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
                // The record of the phone's own upload leaves with it.
                for (_, _, upstream) in leaving
                    .iter()
                    .filter(|(kind, ..)| *kind == SourceKind::Intervals)
                {
                    self.db.execute(
                        "UPDATE OR IGNORE ride_uploads SET activity_id = ?3
                         WHERE activity_id = ?1 AND target = ?4 AND upstream_ref = ?2",
                        params![key, upstream, parting.key, super::ride_uploads::INTERVALS],
                    )?;
                }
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
        for (kind, account, upstream) in &leaving {
            super::ride_sources::record(&self.db, &parting.key, *kind, account, upstream, now)?;
        }
        for (source, format, bytes) in &parting.also {
            super::originals::set_aside(&self.db, &parting.key, *source, format, bytes, now)?;
        }
        // The key stored again is no longer one that joined another row.
        self.db.execute(
            "DELETE FROM merged_rides WHERE gone_key = ?1",
            params![parting.key],
        )?;
        if parting.phone_leaves {
            // The session goes with the phone, and the row takes back the
            // sets its own file holds, or those set aside when it joined.
            self.rehome_sessions_held_by(key, &parting.key, None)?;
            super::activity::edits::release_joined_sport(&self.db, key)?;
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
        // What the side that left gave the row's series, laps and measured
        // figures goes with it, and the row's own file gives its own back.
        let gave: Vec<Origin> = if parting.phone_leaves {
            vec![Origin::Source(SourceKind::Phone)]
        } else {
            std::iter::once(parting.source)
                .chain(parting.also.iter().map(|(source, ..)| *source))
                .filter(|kind| !matches!(kind, SourceKind::Phone | SourceKind::Intervals))
                .map(Origin::Source)
                .collect()
        };
        let own_file = if parting.phone_leaves {
            kept_formatted_files_of(&self.db, key)?
                .into_iter()
                .find(|(kind, ..)| *kind != SourceKind::Phone)
                .map(|(kind, format, bytes)| (kind, format, bytes))
        } else {
            phone_file(&self.db, key, &parting.recording)?
                .map(|bytes| (SourceKind::Phone, "fit".to_string(), bytes))
        };
        self.take_back_given(key, &gave, own_file)?;
        if parting.phone_leaves {
            crate::persistence::climb_bests::in_connection_write_txn(&self.db, |_| {
                hand_back_rows(&self.db, &carried, key, &parting.key)?;
                self.db.execute(
                    "UPDATE lift_pairs SET carried = NULL WHERE recording_id = ?1",
                    [&parting.recording],
                )?;
                Ok(())
            })?;
            self.hand_back_edit(key, &parting.key, &carried.edit)?;
        }
        let left = parting.source.as_str();
        super::activity::history::note_separated(&self.db, key, &parting.key, Some(left))?;
        super::activity::history::note_separated(&self.db, &parting.key, key, Some(left))?;
        Ok(())
        })()
        .and_then(|()| Ok(crate::persistence::commit_write_txn(&self.db)?));
        if let Err(error) = outcome {
            // The rows are back as they were; the tiers that took the leaving
            // row and the moved sets in are put right from them.
            crate::persistence::rollback_write_txn(&self.db);
            self.forget_activity_in_memory(&parting.key);
            self.reload_cached_metrics(key);
            self.load_groups()?;
            return Err(error);
        }
        self.reload_cached_metrics(key);
        finish_batch(self, std::slice::from_ref(&parting.key));
        Ok(parting.key)
    }
}

#[cfg(test)]
#[path = "tests/lift_pairing.rs"]
mod tests;
