//! Where an activity sits: this library's copy and each service or store that
//! holds it, held it or was sent it, with the status each can honestly claim.
//!
//! The engine picks every status here and the app picks the words, so the
//! activity's "Where it is" row and its sheet read one answer. The row's
//! summary is cut from the same answer, so the two cannot disagree.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use crate::persistence::ride_parts::{self, Part};
use crate::persistence::ride_uploads::{self, RideUpload};
use crate::persistence::{Origin, SourceKind};

/// What a place can claim about the activity. Each claims only what was read
/// or sent, never more: a holder that left is noticed gone, not deleted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiPlaceStatus {
    /// Veloq has not sent it: no upload, or one kept on this phone.
    NotUploaded,
    /// The upload is queued and waits its turn, a sign-in or a connection.
    Waiting,
    /// A request is in flight.
    Uploading,
    /// The target took it and has not yet read it back, or an attempt may
    /// have created it without saying so.
    SentNotConfirmed,
    /// The target refused the write for want of a permission.
    NeedsPermission,
    /// The upload parked as failed, with its stored reason.
    UploadFailed,
    /// The target read the upload back on the place's day.
    Uploaded,
    /// The service listed it in the last whole list, on the place's day. No
    /// day before the first whole list was read.
    Listed,
    /// It left the service's list under the connected account, noticed on the
    /// place's day.
    Gone,
    /// It is held under an account that is not the connected one.
    OtherAccount,
    /// The source is off or removed, so nothing is claimed about now.
    NotConnected,
    /// intervals.icu names Garmin as its source, and no Garmin copy was read.
    CameFromGarmin,
    /// The source served it on the place's day.
    Read,
}

/// One service or store an activity sits in, was read from or was sent to.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FfiActivityPlace {
    pub kind: SourceKind,
    pub status: FfiPlaceStatus,
    /// The day the status names, none where it names none. Unit: epoch_second.
    pub day: Option<f64>,
    /// The upload's stored reason, under a failed or waiting upload.
    pub reason: Option<String>,
    /// The parts this place gave, as `ride_parts` and the filled series name
    /// them. A part nobody stamped is not listed.
    pub gave: Vec<String>,
    /// Live copies under the connected account. Two or more is listed twice.
    pub copies: u32,
    /// intervals.icu lists the activity and withholds its details.
    pub withheld: bool,
    /// The id the service holds it under, for opening it there. Set only for
    /// a live copy under the connected account.
    pub open_ref: Option<String>,
    /// An upload can be started or retried from the activity.
    pub can_upload: bool,
    /// The source is not connected and can be.
    pub can_connect: bool,
    /// The app that wrote a health store's session, as the store named it.
    pub writer: Option<String>,
}

/// This library's own copy of the activity.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FfiPlaceHere {
    /// The source whose original file is kept here, none when none is.
    pub original_from: Option<SourceKind>,
    /// The day the first holder named it here, none when no holder dates it.
    /// Unit: epoch_second.
    pub added_on: Option<f64>,
    /// Veloq recorded it. The phone that did may not be this one.
    pub recorded_here: bool,
    /// The day it was recorded, none when the holder carries no day.
    /// Unit: epoch_second.
    pub recorded_on: Option<f64>,
    /// The parts the recording gave.
    pub gave: Vec<String>,
}

/// The activity row's one line: the places it is held, or the one thing that
/// needs attention.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPlacesSummary {
    /// The services or stores that hold it now, beside this phone.
    pub held_at: Vec<SourceKind>,
    /// The intervals.icu status to show in place of the list, none when
    /// nothing needs attention.
    pub attention: Option<FfiPlaceStatus>,
}

/// Every place of one activity, for its "Where it is" sheet.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FfiActivityPlaces {
    pub summary: FfiPlacesSummary,
    pub here: FfiPlaceHere,
    /// Each service or store, in the sheet's order.
    pub places: Vec<FfiActivityPlace>,
    /// The sources that share this one activity. Two or more are linked.
    pub linked_sources: u32,
    /// Garmin has a match Veloq could not settle.
    pub garmin_unresolved: bool,
    /// Set for a paired lift: whether it can be unpaired.
    pub lift_can_part: Option<bool>,
}

/// The order places are listed in.
const PLACE_ORDER: [SourceKind; 5] = [
    SourceKind::Intervals,
    SourceKind::Garmin,
    SourceKind::HealthConnect,
    SourceKind::AppleHealth,
    SourceKind::Files,
];

/// The body `source` intervals.icu writes for an activity Garmin sent it.
const GARMIN_ROUTE: &str = "GARMIN_CONNECT";

/// One holder row, with the day it first named the activity.
struct HolderRow {
    kind: SourceKind,
    account_ref: String,
    upstream_ref: String,
    first_seen: i64,
    gone_at: Option<i64>,
    connected: bool,
}

/// A library source as the places read it.
#[derive(Default)]
struct LibrarySource {
    enabled: bool,
    account_ref: String,
}

fn holders_of(conn: &Connection, activity_id: &str) -> SqlResult<Vec<HolderRow>> {
    let mut statement = conn.prepare_cached(
        "SELECT kind, account_ref, upstream_ref, first_seen, gone_at, connected
         FROM ride_holders WHERE activity_id = ?1
         ORDER BY kind, first_seen, upstream_ref",
    )?;
    let rows = statement.query_map(params![activity_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            HolderRow {
                kind: SourceKind::Intervals,
                account_ref: row.get(1)?,
                upstream_ref: row.get(2)?,
                first_seen: row.get(3)?,
                gone_at: row.get(4)?,
                connected: row.get(5)?,
            },
        ))
    })?;
    let mut holders = Vec::new();
    for row in rows {
        let (word, mut holder) = row?;
        let Some(kind) = SourceKind::parse(&word) else {
            continue;
        };
        holder.kind = kind;
        holders.push(holder);
    }
    Ok(holders)
}

fn library_source(conn: &Connection, kind: SourceKind) -> SqlResult<LibrarySource> {
    Ok(conn
        .prepare_cached("SELECT enabled, account_ref FROM library_sources WHERE kind = ?1")?
        .query_row(params![kind], |row| {
            Ok(LibrarySource {
                enabled: row.get(0)?,
                account_ref: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
            })
        })
        .optional()?
        .unwrap_or_default())
}

/// The day a holder names, none for one written with no day.
fn dated(at: i64) -> Option<i64> {
    (at > 0).then_some(at)
}

/// A day as the app reads it. Exact: epoch seconds sit far below 2^53.
fn seconds(at: i64) -> f64 {
    at as f64
}

/// When the last whole list that names `upstream_ref` was read, under
/// `account` or, for a holder recorded under none, any athlete. `Some(None)`
/// is listed before the stamp was kept. `None` is not listed.
fn listed_on(
    conn: &Connection,
    account: &str,
    upstream_ref: &str,
) -> SqlResult<Option<Option<i64>>> {
    // The census key leads with the athlete, so each athlete it holds is named
    // rather than the table scanned.
    let athlete: Option<String> = conn
        .prepare_cached(
            "SELECT athlete_id FROM activity_census
             WHERE athlete_id IN (SELECT DISTINCT athlete_id FROM activity_census
                                  WHERE ?2 = '' OR athlete_id = ?2)
               AND intervals_id = ?1
             ORDER BY athlete_id LIMIT 1",
        )?
        .query_row(params![upstream_ref, account], |row| row.get(0))
        .optional()?;
    Ok(athlete.map(|athlete| crate::persistence::activity::census_checked_at(conn, &athlete)))
}

/// What each source gave, by kind, from the stamped parts and the series a
/// second recording filled. The body intervals.icu serves is its figures, so
/// it is not listed apart.
fn parts_given(conn: &Connection, activity_id: &str) -> SqlResult<Vec<(SourceKind, String)>> {
    let mut given: Vec<(SourceKind, String)> = ride_parts::origins_of(conn, activity_id)?
        .into_iter()
        .filter(|stamped| stamped.part != Part::ServerFigures)
        .filter_map(|stamped| match stamped.origin {
            Origin::Source(kind) => Some((kind, stamped.part.as_str().to_string())),
            Origin::Veloq => None,
        })
        .collect();
    for (series, kind, _) in crate::persistence::ride_supply::filled_series(conn, activity_id)? {
        given.push((kind, series));
    }
    given.sort_by(|a, b| (a.0 as u8, &a.1).cmp(&(b.0 as u8, &b.1)));
    given.dedup();
    Ok(given)
}

fn gave_by(given: &[(SourceKind, String)], kind: SourceKind) -> Vec<String> {
    given
        .iter()
        .filter(|(from, _)| *from == kind)
        .map(|(_, part)| part.clone())
        .collect()
}

/// The intervals.icu upload to judge: the one under the connected account,
/// else the first.
fn intervals_upload(uploads: &[RideUpload], account: &str) -> Option<RideUpload> {
    let to_intervals = || {
        uploads
            .iter()
            .filter(|upload| upload.target == ride_uploads::INTERVALS)
    };
    to_intervals()
        .find(|upload| upload.account_ref == account)
        .or_else(|| to_intervals().next())
        .cloned()
}

/// The status an upload still under way claims, none for one that landed or
/// was kept on this phone.
fn upload_in_progress(upload: &RideUpload) -> Option<FfiPlaceStatus> {
    match upload.state.as_str() {
        "pending" => Some(FfiPlaceStatus::Waiting),
        "uploading" => Some(FfiPlaceStatus::Uploading),
        "failed" => Some(FfiPlaceStatus::UploadFailed),
        "permissionBlocked" => Some(FfiPlaceStatus::NeedsPermission),
        "uploaded" if upload.in_doubt || upload.confirmed_at.is_none() => {
            Some(FfiPlaceStatus::SentNotConfirmed)
        }
        _ => None,
    }
}

/// The intervals.icu place, or none when nothing ties the activity to it and
/// no account is connected.
fn intervals_place(
    conn: &Connection,
    activity_id: &str,
    holders: &[HolderRow],
    given: &[(SourceKind, String)],
    recorded_here: bool,
) -> SqlResult<Option<FfiActivityPlace>> {
    let source = library_source(conn, SourceKind::Intervals)?;
    let uploads = ride_uploads::of_ride(conn, activity_id)?;
    let upload = intervals_upload(&uploads, &source.account_ref);
    let held: Vec<&HolderRow> = holders
        .iter()
        .filter(|holder| holder.kind == SourceKind::Intervals)
        .collect();
    if !source.enabled && held.is_empty() && upload.is_none() {
        return Ok(None);
    }
    let live: Vec<&&HolderRow> = held.iter().filter(|holder| holder.connected).collect();
    let mut place = FfiActivityPlace {
        kind: SourceKind::Intervals,
        status: FfiPlaceStatus::NotUploaded,
        day: None,
        reason: None,
        gave: gave_by(given, SourceKind::Intervals),
        copies: u32::try_from(live.len()).unwrap_or(u32::MAX),
        withheld: crate::persistence::activity_held_back::of(conn, activity_id)?.is_some(),
        open_ref: None,
        can_upload: false,
        can_connect: false,
        writer: None,
    };
    let in_progress = upload.as_ref().and_then(upload_in_progress);
    let confirmed = upload
        .as_ref()
        .filter(|upload| upload.state == "uploaded" && !upload.held)
        .and_then(|upload| upload.confirmed_at)
        .map(|at| at.div_euclid(1000));
    if !live.is_empty() {
        place.open_ref = crate::persistence::ride_sources::named_upstream(conn, activity_id)
            .or_else(|| live.first().map(|holder| holder.upstream_ref.clone()));
        let mut listed = None;
        for holder in &live {
            if let Some(day) = listed_on(conn, &holder.account_ref, &holder.upstream_ref)? {
                listed = Some(day);
                break;
            }
        }
        let day;
        (place.status, day) = match (listed, in_progress, confirmed) {
            (Some(day), _, _) => (FfiPlaceStatus::Listed, day),
            (None, Some(FfiPlaceStatus::SentNotConfirmed), _) => {
                (FfiPlaceStatus::SentNotConfirmed, None)
            }
            (None, _, Some(day)) => (FfiPlaceStatus::Uploaded, Some(day)),
            (None, _, None) => (FfiPlaceStatus::Listed, None),
        };
        place.day = day.map(seconds);
        return Ok(Some(place));
    }
    let gone_here = held
        .iter()
        .filter(|holder| {
            source.enabled && holder.gone_at.is_some() && holder.account_ref == source.account_ref
        })
        .filter_map(|holder| holder.gone_at)
        .max();
    // A holder under another account says nothing about now, gone or not.
    let elsewhere = held.iter().any(|holder| {
        source.enabled && !holder.account_ref.is_empty() && holder.account_ref != source.account_ref
    });
    let day;
    (place.status, day) = if let Some(status) = in_progress {
        (status, None)
    } else if let Some(day) = gone_here {
        (FfiPlaceStatus::Gone, Some(day))
    } else if elsewhere {
        (FfiPlaceStatus::OtherAccount, None)
    } else if !held.is_empty() && !source.enabled {
        (FfiPlaceStatus::NotConnected, None)
    } else if let Some(day) = confirmed {
        (FfiPlaceStatus::Uploaded, Some(day))
    } else {
        (FfiPlaceStatus::NotUploaded, None)
    };
    place.day = day.map(seconds);
    if matches!(
        place.status,
        FfiPlaceStatus::Waiting | FfiPlaceStatus::UploadFailed
    ) {
        place.reason = upload.as_ref().and_then(|upload| upload.last_error.clone());
    }
    place.can_upload = recorded_here
        && source.enabled
        && matches!(
            place.status,
            FfiPlaceStatus::NotUploaded
                | FfiPlaceStatus::Waiting
                | FfiPlaceStatus::UploadFailed
                | FfiPlaceStatus::NeedsPermission
        );
    Ok(Some(place))
}

/// Whether intervals.icu's body names Garmin as where it came from.
fn came_from_garmin(conn: &Connection, activity_id: &str) -> bool {
    crate::persistence::activities::pooled::activity_body(conn, activity_id)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .is_some_and(|body| body.get("source").and_then(|v| v.as_str()) == Some(GARMIN_ROUTE))
}

/// A place read from a source that holds no account status of its own:
/// Garmin, a health store or an imported file.
fn read_place(
    conn: &Connection,
    activity_id: &str,
    kind: SourceKind,
    holders: &[HolderRow],
    given: &[(SourceKind, String)],
) -> SqlResult<Option<FfiActivityPlace>> {
    let held: Vec<&HolderRow> = holders
        .iter()
        .filter(|holder| holder.kind == kind)
        .collect();
    let source = library_source(conn, kind)?;
    let mut place = FfiActivityPlace {
        kind,
        status: FfiPlaceStatus::Read,
        day: None,
        reason: None,
        gave: gave_by(given, kind),
        copies: 0,
        withheld: false,
        open_ref: None,
        can_upload: false,
        can_connect: kind == SourceKind::Garmin && !source.enabled,
        writer: None,
    };
    if held.is_empty() {
        if kind == SourceKind::Garmin && came_from_garmin(conn, activity_id) {
            place.status = FfiPlaceStatus::CameFromGarmin;
            return Ok(Some(place));
        }
        return Ok(None);
    }
    place.day = held
        .iter()
        .map(|holder| holder.first_seen)
        .min()
        .and_then(dated)
        .map(seconds);
    if kind.is_health_store() {
        place.writer = crate::persistence::health_session::writing_app_of(conn, activity_id);
    }
    if kind != SourceKind::Files && !source.enabled {
        place.status = FfiPlaceStatus::NotConnected;
    }
    Ok(Some(place))
}

/// Whether an intervals.icu holder is the phone's own upload, which is the
/// recording sent rather than a second source.
fn own_upload(uploads: &[RideUpload], holder: &HolderRow) -> bool {
    uploads.iter().any(|upload| {
        upload.target == ride_uploads::INTERVALS
            && upload.state == "uploaded"
            && upload.upstream_ref.as_deref() == Some(holder.upstream_ref.as_str())
    })
}

/// Every place of `activity_id`.
///
/// # Errors
///
/// A read of the library that failed.
pub fn activity_places(conn: &Connection, activity_id: &str) -> SqlResult<FfiActivityPlaces> {
    let holders = holders_of(conn, activity_id)?;
    let given = parts_given(conn, activity_id)?;
    let phone: Vec<&HolderRow> = holders
        .iter()
        .filter(|holder| holder.kind == SourceKind::Phone)
        .collect();
    let original_from = conn
        .prepare_cached("SELECT source FROM ride_originals WHERE activity_id = ?1")?
        .query_row(params![activity_id], |row| row.get::<_, String>(0))
        .optional()?
        .and_then(|word| SourceKind::parse_any(&word));
    let here = FfiPlaceHere {
        original_from,
        added_on: holders
            .iter()
            .map(|holder| holder.first_seen)
            .filter(|at| *at > 0)
            .min()
            .map(seconds),
        recorded_here: !phone.is_empty(),
        recorded_on: phone
            .iter()
            .map(|holder| holder.first_seen)
            .min()
            .and_then(dated)
            .map(seconds),
        gave: gave_by(&given, SourceKind::Phone),
    };
    let mut places = Vec::new();
    for kind in PLACE_ORDER {
        let place = if kind == SourceKind::Intervals {
            intervals_place(conn, activity_id, &holders, &given, here.recorded_here)?
        } else {
            read_place(conn, activity_id, kind, &holders, &given)?
        };
        places.extend(place);
    }
    let uploads = ride_uploads::of_ride(conn, activity_id)?;
    let mut linked: Vec<SourceKind> = holders
        .iter()
        .filter(|holder| holder.gone_at.is_none())
        .filter(|holder| holder.kind != SourceKind::Intervals || !own_upload(&uploads, holder))
        .map(|holder| holder.kind)
        .collect();
    linked.sort_by_key(|kind| *kind as u8);
    linked.dedup();
    let lift_can_part = crate::persistence::lift_pairing::lift_pairing_of(conn, activity_id)?
        .filter(|pairing| pairing.paired)
        .map(|pairing| pairing.can_part);
    Ok(FfiActivityPlaces {
        summary: summary_of(&here, &places),
        here,
        places,
        linked_sources: u32::try_from(linked.len()).unwrap_or(u32::MAX),
        garmin_unresolved: crate::persistence::garmin_link::unresolved_candidates(
            conn,
            activity_id,
        )?
        .is_some(),
        lift_can_part,
    })
}

/// The row's line, cut from the sheet's answer.
fn summary_of(here: &FfiPlaceHere, places: &[FfiActivityPlace]) -> FfiPlacesSummary {
    let attention = places
        .iter()
        .find(|place| place.kind == SourceKind::Intervals)
        .map(|place| place.status)
        .filter(|status| match status {
            FfiPlaceStatus::NotUploaded => here.recorded_here,
            FfiPlaceStatus::Waiting
            | FfiPlaceStatus::Uploading
            | FfiPlaceStatus::SentNotConfirmed
            | FfiPlaceStatus::NeedsPermission
            | FfiPlaceStatus::UploadFailed
            | FfiPlaceStatus::Gone => true,
            _ => false,
        });
    let held_at = places
        .iter()
        .filter(|place| {
            matches!(
                (place.kind, place.status),
                (
                    SourceKind::Intervals,
                    FfiPlaceStatus::Listed | FfiPlaceStatus::Uploaded
                ) | (
                    SourceKind::Garmin | SourceKind::HealthConnect | SourceKind::AppleHealth,
                    FfiPlaceStatus::Read
                )
            )
        })
        .map(|place| place.kind)
        .collect();
    FfiPlacesSummary { held_at, attention }
}

/// The row's line alone, for the detail read.
pub fn places_summary(conn: &Connection, activity_id: &str) -> FfiPlacesSummary {
    activity_places(conn, activity_id)
        .map(|places| places.summary)
        .unwrap_or_else(|e| {
            log::warn!("veloqrs: [places] the places of {activity_id} were not read: {e}");
            FfiPlacesSummary {
                held_at: Vec::new(),
                attention: None,
            }
        })
}
