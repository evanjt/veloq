//! Which bytes a ride packs, and how a pack's bytes become a ride again.
//!
//! This is the one owner of the `streams.bin` body. [`packed_entries`] says
//! what goes into a ride's pack entries, [`unpack_rows`] reads the rows entry
//! back and [`store_packed_ride`] writes it into a library. The pack module
//! frames and seals bytes and never chooses them.
//!
//! Every ride packs its decoded rows, so a library with no stored original for
//! a ride (every ride an account can serve again) still has its ride in the
//! pack. A ride that holds an original packs that file as well. The rows are
//! what a reinstall shows without a fetch: the stored columns of the ride's
//! rows in each table, carried as they are stored, so a track or a series is
//! written once, in the codec that stores it.
//!
//! The body is one version byte, then one postcard value, deflated:
//!
//! ```text
//! deflate( version u8 = 6 | postcard(PackedRide) )
//! ```
//!
//! A reader refuses a version it does not know by name. Version 1, which
//! carries no sources, and version 2, which carries no ride-keyed tables
//! beyond the fixed fields, and version 3, whose body carries no stored time,
//! and version 4, whose sources carry no account and no departure, and version 5,
//! whose series carry no record of what filled them, stay readable for good.

use std::io::Read;

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::pack::{ENTRY_LIMIT, EntryKind};
use crate::persistence::activities::census_fetch_mark;
use crate::persistence::originals::{deflate, extra_files_by_source_of, original_with_format_of};
use crate::persistence::ride_door::{self, HolderRef, Placed, RideRef};
use crate::persistence::ride_identity::RideIdentity;
use crate::persistence::ride_parts::{self, Part, Stamped};
use crate::persistence::{Origin, SourceKind, ride_sources};

/// The version of the rows body this build writes.
pub const ROWS_FORMAT_VERSION: u8 = 6;

/// The first version of the rows body, written before a ride carried its sources.
const ROWS_FORMAT_V1: u8 = 1;

/// The second version of the rows body, written before a ride carried its
/// ride-keyed tables.
const ROWS_FORMAT_V2: u8 = 2;

/// The third version of the rows body, written before a ride's body carried
/// when it was stored.
const ROWS_FORMAT_V3: u8 = 3;

/// The fourth version of the rows body, written before a ride's sources
/// carried their account and when they left.
const ROWS_FORMAT_V4: u8 = 4;

/// The fifth version of the rows body, written before a series carried what
/// filled it.
const ROWS_FORMAT_V5: u8 = 5;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RowsError {
    #[error("The ride's rows could not be read or written: {0}")]
    Sql(String),
    #[error("The ride's rows are version {0}, which is newer than this build reads")]
    NewerVersion(u8),
    #[error("The ride's rows are version {0}, which no build wrote")]
    UnsupportedVersion(u8),
    #[error("The ride's rows are damaged: {0}")]
    Damaged(String),
    #[error("The ride's rows name the source {0}, which this build does not know")]
    UnknownSource(String),
}

/// The source a packed word names, read as every word a build has written.
fn source_kind_of(word: &str) -> Result<SourceKind, RowsError> {
    SourceKind::parse_any(word).ok_or_else(|| RowsError::UnknownSource(word.to_string()))
}

impl From<rusqlite::Error> for RowsError {
    fn from(e: rusqlite::Error) -> Self {
        RowsError::Sql(e.to_string())
    }
}

/// The `activities` row, less the key.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ActivityRow {
    pub sport_type: String,
    pub min_lat: f64,
    pub max_lat: f64,
    pub min_lng: f64,
    pub max_lng: f64,
    pub created_at: Option<i64>,
    pub start_date: Option<i64>,
    pub name: Option<String>,
    pub distance_meters: Option<f64>,
    pub duration_secs: Option<i64>,
    pub intervals_id: Option<String>,
}

/// The `activity_bodies` row, less the key: the body as the server sent it, and
/// when this library stored it, which a restore keeps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BodyRow {
    pub date: i64,
    pub raw: String,
    pub intervals_id: Option<String>,
    pub updated_at: Option<i64>,
}

/// The `activity_bodies` row as rows versions 1 and 2 wrote it, before the
/// time it was stored travelled.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct LegacyBodyRow {
    date: i64,
    raw: String,
    intervals_id: Option<String>,
}

impl From<LegacyBodyRow> for BodyRow {
    fn from(row: LegacyBodyRow) -> Self {
        BodyRow {
            date: row.date,
            raw: row.raw,
            intervals_id: row.intervals_id,
            updated_at: None,
        }
    }
}

/// The `gps_tracks` row, less the key. `track_data` is the polyline codec's
/// blob as stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrackRow {
    pub track_data: Vec<u8>,
    pub point_count: i64,
    pub elevation_source: i64,
    pub elevation_settled_version: Option<String>,
    pub elevation_state: i64,
    pub elevation_attempts: i64,
}

/// The `time_streams` row, less the key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimeStreamRow {
    pub times: Vec<u8>,
    pub point_count: i64,
}

/// One `activity_streams` row, less the key. `data` is the series codec's blob
/// as stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StreamRow {
    pub kind: String,
    pub data: Vec<u8>,
    pub sample_count: i64,
    /// The source a second recording filled this series from, `None` for a
    /// series the ride's own source gave.
    pub filled_from: Option<String>,
    /// The seconds the filling recording was shifted to line up.
    pub filled_lag: Option<i64>,
}

/// A [`StreamRow`] as bodies before version 6 carried it, with no record of
/// what filled it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct LegacyStreamRow {
    kind: String,
    data: Vec<u8>,
    sample_count: i64,
}

impl From<LegacyStreamRow> for StreamRow {
    fn from(row: LegacyStreamRow) -> Self {
        StreamRow {
            kind: row.kind,
            data: row.data,
            sample_count: row.sample_count,
            filled_from: None,
            filled_lag: None,
        }
    }
}

#[cfg(test)]
impl From<&StreamRow> for LegacyStreamRow {
    fn from(row: &StreamRow) -> Self {
        LegacyStreamRow {
            kind: row.kind.clone(),
            data: row.data.clone(),
            sample_count: row.sample_count,
        }
    }
}

/// What a row made from a file is compared by, beyond the start and the sport
/// the body gives.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdentityRow {
    pub device_serial: Option<i64>,
    pub created_unix: Option<i64>,
}

/// The ride's `activity_census` row: what the server said about it when it was
/// last listed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CensusRow {
    pub athlete_id: String,
    pub intervals_id: String,
    pub start_date_local: Option<String>,
    pub created: Option<String>,
    pub icu_sync_date: Option<String>,
    pub has_latlng: bool,
    pub has_series: bool,
}

/// One `ride_sources` row, less the ride's key: an upstream the ride is known by.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceRow {
    pub kind: String,
    /// The account the source holds the ride under. None for a row packed
    /// before sources carried one, which a restore files under the account
    /// the library names for the kind, as the upgrade did.
    pub account_ref: Option<String>,
    pub upstream_ref: String,
    pub first_seen: i64,
    /// When the source stopped serving the ride, none while it holds it.
    /// Unit: epoch_second.
    pub gone_at: Option<i64>,
}

/// A source row as versions 2 to 4 wrote it, with no account and no departure.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct LegacySourceRow {
    kind: String,
    upstream_ref: String,
    first_seen: i64,
}

impl From<LegacySourceRow> for SourceRow {
    fn from(row: LegacySourceRow) -> Self {
        SourceRow {
            kind: row.kind,
            account_ref: None,
            upstream_ref: row.upstream_ref,
            first_seen: row.first_seen,
            gone_at: None,
        }
    }
}

#[cfg(test)]
impl From<&SourceRow> for LegacySourceRow {
    fn from(row: &SourceRow) -> Self {
        LegacySourceRow {
            kind: row.kind.clone(),
            upstream_ref: row.upstream_ref.clone(),
            first_seen: row.first_seen,
        }
    }
}

fn from_legacy_sources(rows: Vec<LegacySourceRow>) -> Vec<SourceRow> {
    rows.into_iter().map(SourceRow::from).collect()
}

#[cfg(test)]
fn to_legacy_sources(rows: &[SourceRow]) -> Vec<LegacySourceRow> {
    rows.iter().map(LegacySourceRow::from).collect()
}

/// One stored value of a ride-keyed table row, as SQLite holds it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum Cell {
    Null,
    Integer(i64),
    Real(f64),
    Text(String),
    Blob(Vec<u8>),
}

/// A ride's rows in one ride-keyed table the fixed fields do not name. `columns`
/// are the table's columns less `activity_id`, and each row holds one cell per
/// column, in that order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PackedTable {
    pub table: String,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Cell>>,
}

/// A ride's decoded rows, under the key it is stored by.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PackedRide {
    pub key: String,
    pub activity: Option<ActivityRow>,
    pub body: Option<BodyRow>,
    pub track: Option<TrackRow>,
    pub time_stream: Option<TimeStreamRow>,
    pub streams: Vec<StreamRow>,
    pub interval_body: Option<String>,
    pub identity: Option<IdentityRow>,
    pub census: Option<CensusRow>,
    pub sources: Vec<SourceRow>,
    /// Every other ride-keyed mirror table the ride has rows in, from
    /// [`packed_tables`].
    pub tables: Vec<PackedTable>,
}

/// The body version 1 wrote: a [`PackedRide`] without its sources.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct PackedRideV1 {
    key: String,
    activity: Option<ActivityRow>,
    body: Option<LegacyBodyRow>,
    track: Option<TrackRow>,
    time_stream: Option<TimeStreamRow>,
    streams: Vec<LegacyStreamRow>,
    interval_body: Option<String>,
    identity: Option<IdentityRow>,
    census: Option<CensusRow>,
}

impl From<PackedRideV1> for PackedRide {
    fn from(v1: PackedRideV1) -> Self {
        PackedRide {
            key: v1.key,
            activity: v1.activity,
            body: v1.body.map(BodyRow::from),
            track: v1.track,
            time_stream: v1.time_stream,
            streams: v1.streams.into_iter().map(StreamRow::from).collect(),
            interval_body: v1.interval_body,
            identity: v1.identity,
            census: v1.census,
            sources: Vec::new(),
            tables: Vec::new(),
        }
    }
}

/// The body version 2 wrote: a [`PackedRide`] without its extra tables.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct PackedRideV2 {
    key: String,
    activity: Option<ActivityRow>,
    body: Option<LegacyBodyRow>,
    track: Option<TrackRow>,
    time_stream: Option<TimeStreamRow>,
    streams: Vec<LegacyStreamRow>,
    interval_body: Option<String>,
    identity: Option<IdentityRow>,
    census: Option<CensusRow>,
    sources: Vec<LegacySourceRow>,
}

impl From<PackedRideV2> for PackedRide {
    fn from(v2: PackedRideV2) -> Self {
        PackedRide {
            key: v2.key,
            activity: v2.activity,
            body: v2.body.map(BodyRow::from),
            track: v2.track,
            time_stream: v2.time_stream,
            streams: v2.streams.into_iter().map(StreamRow::from).collect(),
            interval_body: v2.interval_body,
            identity: v2.identity,
            census: v2.census,
            sources: from_legacy_sources(v2.sources),
            tables: Vec::new(),
        }
    }
}

/// The body version 3 wrote: a [`PackedRide`] without when its body was stored.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct PackedRideV3 {
    key: String,
    activity: Option<ActivityRow>,
    body: Option<LegacyBodyRow>,
    track: Option<TrackRow>,
    time_stream: Option<TimeStreamRow>,
    streams: Vec<LegacyStreamRow>,
    interval_body: Option<String>,
    identity: Option<IdentityRow>,
    census: Option<CensusRow>,
    sources: Vec<LegacySourceRow>,
    tables: Vec<PackedTable>,
}

impl From<PackedRideV3> for PackedRide {
    fn from(v3: PackedRideV3) -> Self {
        PackedRide {
            key: v3.key,
            activity: v3.activity,
            body: v3.body.map(BodyRow::from),
            track: v3.track,
            time_stream: v3.time_stream,
            streams: v3.streams.into_iter().map(StreamRow::from).collect(),
            interval_body: v3.interval_body,
            identity: v3.identity,
            census: v3.census,
            sources: from_legacy_sources(v3.sources),
            tables: v3.tables,
        }
    }
}

#[cfg(test)]
impl From<&PackedRide> for PackedRideV3 {
    fn from(ride: &PackedRide) -> Self {
        let ride = ride.clone();
        PackedRideV3 {
            key: ride.key,
            activity: ride.activity,
            body: ride.body.as_ref().map(LegacyBodyRow::from),
            track: ride.track,
            time_stream: ride.time_stream,
            streams: ride.streams.iter().map(LegacyStreamRow::from).collect(),
            interval_body: ride.interval_body,
            identity: ride.identity,
            census: ride.census,
            sources: to_legacy_sources(&ride.sources),
            tables: ride.tables,
        }
    }
}

/// The body version 4 wrote: a [`PackedRide`] whose sources carry no account
/// and no departure.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct PackedRideV4 {
    key: String,
    activity: Option<ActivityRow>,
    body: Option<BodyRow>,
    track: Option<TrackRow>,
    time_stream: Option<TimeStreamRow>,
    streams: Vec<LegacyStreamRow>,
    interval_body: Option<String>,
    identity: Option<IdentityRow>,
    census: Option<CensusRow>,
    sources: Vec<LegacySourceRow>,
    tables: Vec<PackedTable>,
}

impl From<PackedRideV4> for PackedRide {
    fn from(v4: PackedRideV4) -> Self {
        PackedRide {
            key: v4.key,
            activity: v4.activity,
            body: v4.body,
            track: v4.track,
            time_stream: v4.time_stream,
            streams: v4.streams.into_iter().map(StreamRow::from).collect(),
            interval_body: v4.interval_body,
            identity: v4.identity,
            census: v4.census,
            sources: from_legacy_sources(v4.sources),
            tables: v4.tables,
        }
    }
}

#[cfg(test)]
impl From<&PackedRide> for PackedRideV4 {
    fn from(ride: &PackedRide) -> Self {
        let ride = ride.clone();
        PackedRideV4 {
            key: ride.key,
            activity: ride.activity,
            body: ride.body,
            track: ride.track,
            time_stream: ride.time_stream,
            streams: ride.streams.iter().map(LegacyStreamRow::from).collect(),
            interval_body: ride.interval_body,
            identity: ride.identity,
            census: ride.census,
            sources: to_legacy_sources(&ride.sources),
            tables: ride.tables,
        }
    }
}

/// The body version 5 wrote: a [`PackedRide`] whose series carry no record of
/// what filled them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct PackedRideV5 {
    key: String,
    activity: Option<ActivityRow>,
    body: Option<BodyRow>,
    track: Option<TrackRow>,
    time_stream: Option<TimeStreamRow>,
    streams: Vec<LegacyStreamRow>,
    interval_body: Option<String>,
    identity: Option<IdentityRow>,
    census: Option<CensusRow>,
    sources: Vec<SourceRow>,
    tables: Vec<PackedTable>,
}

impl From<PackedRideV5> for PackedRide {
    fn from(v5: PackedRideV5) -> Self {
        PackedRide {
            key: v5.key,
            activity: v5.activity,
            body: v5.body,
            track: v5.track,
            time_stream: v5.time_stream,
            streams: v5.streams.into_iter().map(StreamRow::from).collect(),
            interval_body: v5.interval_body,
            identity: v5.identity,
            census: v5.census,
            sources: v5.sources,
            tables: v5.tables,
        }
    }
}

#[cfg(test)]
impl From<&PackedRide> for PackedRideV5 {
    fn from(ride: &PackedRide) -> Self {
        let ride = ride.clone();
        PackedRideV5 {
            key: ride.key,
            activity: ride.activity,
            body: ride.body,
            track: ride.track,
            time_stream: ride.time_stream,
            streams: ride.streams.iter().map(LegacyStreamRow::from).collect(),
            interval_body: ride.interval_body,
            identity: ride.identity,
            census: ride.census,
            sources: ride.sources,
            tables: ride.tables,
        }
    }
}

#[cfg(test)]
impl From<&BodyRow> for LegacyBodyRow {
    fn from(row: &BodyRow) -> Self {
        LegacyBodyRow {
            date: row.date,
            raw: row.raw.clone(),
            intervals_id: row.intervals_id.clone(),
        }
    }
}

#[cfg(test)]
impl From<&PackedRide> for PackedRideV1 {
    fn from(ride: &PackedRide) -> Self {
        let ride = ride.clone();
        PackedRideV1 {
            key: ride.key,
            activity: ride.activity,
            body: ride.body.as_ref().map(LegacyBodyRow::from),
            track: ride.track,
            time_stream: ride.time_stream,
            streams: ride.streams.iter().map(LegacyStreamRow::from).collect(),
            interval_body: ride.interval_body,
            identity: ride.identity,
            census: ride.census,
        }
    }
}

#[cfg(test)]
impl From<&PackedRide> for PackedRideV2 {
    fn from(ride: &PackedRide) -> Self {
        let ride = ride.clone();
        PackedRideV2 {
            key: ride.key,
            activity: ride.activity,
            body: ride.body.as_ref().map(LegacyBodyRow::from),
            track: ride.track,
            time_stream: ride.time_stream,
            streams: ride.streams.iter().map(LegacyStreamRow::from).collect(),
            interval_body: ride.interval_body,
            identity: ride.identity,
            census: ride.census,
            sources: to_legacy_sources(&ride.sources),
        }
    }
}

fn read_sources(conn: &Connection, key: &str) -> Result<Vec<SourceRow>, RowsError> {
    Ok(conn
        .prepare_cached(
            "SELECT kind, account_ref, upstream_ref, first_seen, gone_at FROM ride_sources
             WHERE activity_id = ?1 ORDER BY kind, account_ref, upstream_ref",
        )?
        .query_map(params![key], |r| {
            Ok(SourceRow {
                kind: r.get(0)?,
                account_ref: Some(r.get(1)?),
                upstream_ref: r.get(2)?,
                first_seen: r.get(3)?,
                gone_at: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?)
}

/// The ride-keyed mirror tables a pack carries beyond the fixed fields: every
/// one the plain export writes as a table file, so a table added later
/// travels with no change here, less the tables named in
/// [`NOT_CARRIED_RIDE_TABLES`].
fn packed_tables(conn: &Connection) -> Result<Vec<&'static str>, RowsError> {
    let mut names =
        crate::persistence::library_export::ride_tables(conn).map_err(RowsError::Sql)?;
    names.retain(|name| !NOT_CARRIED_RIDE_TABLES.iter().any(|(held, _)| held == name));
    names.extend(KEPT_FIGURE_TABLES);
    Ok(names)
}

/// The ride-keyed tables [`read_tables`] reads, for a stamp of what a pack is
/// made from.
pub(super) fn stamped_mirror_tables(conn: &Connection) -> Result<Vec<&'static str>, RowsError> {
    packed_tables(conn)
}

/// Derived ride-keyed tables whose rows a ride carries once the series they
/// came from is gone, as a retention prune leaves it: nothing rebuilds them
/// then. A ride that still has its series carries none of them, since they
/// are rebuilt from it.
const KEPT_FIGURE_TABLES: &[&str] = &["activity_curves"];

/// The rows of `table` this ride carries, as a condition on its rows.
fn carried_rows_of(table: &str) -> &'static str {
    if KEPT_FIGURE_TABLES.contains(&table) {
        "AND NOT EXISTS (SELECT 1 FROM activity_streams s WHERE s.activity_id = ?1)"
    } else {
        ""
    }
}

/// A table's columns less `activity_id`, in declaration order.
fn table_columns(conn: &Connection, table: &str) -> Result<Vec<String>, RowsError> {
    let mut columns = Vec::new();
    let mut statement = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let names = statement.query_map([], |r| r.get::<_, String>(1))?;
    for name in names {
        let name = name?;
        if name != "activity_id" {
            columns.push(name);
        }
    }
    Ok(columns)
}

fn read_tables(conn: &Connection, key: &str) -> Result<Vec<PackedTable>, RowsError> {
    let mut tables = Vec::new();
    for table in packed_tables(conn)? {
        let columns = table_columns(conn, table)?;
        let mut statement = conn.prepare_cached(&format!(
            "SELECT {} FROM {table} WHERE activity_id = ?1 {} ORDER BY rowid",
            columns.join(", "),
            carried_rows_of(table)
        ))?;
        let rows = statement
            .query_map(params![key], |r| {
                (0..columns.len())
                    .map(|i| {
                        Ok(match r.get_ref(i)? {
                            ValueRef::Null => Cell::Null,
                            ValueRef::Integer(v) => Cell::Integer(v),
                            ValueRef::Real(v) => Cell::Real(v),
                            ValueRef::Text(v) => {
                                Cell::Text(String::from_utf8(v.to_vec()).map_err(|e| {
                                    rusqlite::Error::FromSqlConversionFailure(
                                        i,
                                        rusqlite::types::Type::Text,
                                        Box::new(e),
                                    )
                                })?)
                            }
                            ValueRef::Blob(v) => Cell::Blob(v.to_vec()),
                        })
                    })
                    .collect::<rusqlite::Result<Vec<_>>>()
            })?
            .collect::<Result<Vec<_>, _>>()?;
        if !rows.is_empty() {
            tables.push(PackedTable {
                table: table.to_string(),
                columns,
                rows,
            });
        }
    }
    Ok(tables)
}

/// Write one table's rows under `key`. A table or a column this library does
/// not have as a carried ride table is refused, so a damaged body never
/// reaches a statement.
fn write_table(conn: &Connection, key: &str, packed: &PackedTable) -> Result<(), RowsError> {
    let Some(table) = packed_tables(conn)?
        .into_iter()
        .find(|name| *name == packed.table)
    else {
        return Err(RowsError::Damaged(format!(
            "the rows name the table {}, which holds no ride's rows here",
            packed.table
        )));
    };
    let known = table_columns(conn, table)?;
    if let Some(unknown) = packed.columns.iter().find(|c| !known.contains(c)) {
        return Err(RowsError::Damaged(format!(
            "the rows name the column {unknown} of {table}, which it does not have"
        )));
    }
    let marks = (2..packed.columns.len() + 2)
        .map(|n| format!("?{n}"))
        .collect::<Vec<_>>()
        .join(", ");
    // A row the library already holds under the key is the ride's own, put there
    // by a record that carried the finished session before its ride arrived.
    let mut statement = conn.prepare_cached(&format!(
        "INSERT OR REPLACE INTO {table} (activity_id{}) VALUES (?1{}{marks})",
        packed
            .columns
            .iter()
            .fold(String::new(), |a, c| a + ", " + c),
        if packed.columns.is_empty() { "" } else { ", " },
    ))?;
    for row in &packed.rows {
        if row.len() != packed.columns.len() {
            return Err(RowsError::Damaged(format!(
                "a row of {table} is the wrong width"
            )));
        }
        let mut values: Vec<rusqlite::types::Value> = vec![key.to_string().into()];
        values.extend(row.iter().map(|cell| match cell {
            Cell::Null => rusqlite::types::Value::Null,
            Cell::Integer(v) => (*v).into(),
            Cell::Real(v) => (*v).into(),
            Cell::Text(v) => v.clone().into(),
            Cell::Blob(v) => v.clone().into(),
        }));
        statement.execute(rusqlite::params_from_iter(values))?;
    }
    Ok(())
}

/// The table that names what gave each part, which a ride carries among its
/// [`PackedRide::tables`] and `ride_parts` alone writes.
const PARTS_TABLE: &str = "ride_parts";

/// What gave each part of the packed ride. Empty for a ride packed before its
/// parts were named, and for one of the sample library.
///
/// A source this build does not know refuses the ride, as a holder's does.
fn packed_parts(ride: &PackedRide) -> Result<Vec<Stamped>, RowsError> {
    let Some(table) = ride.tables.iter().find(|t| t.table == PARTS_TABLE) else {
        return Ok(Vec::new());
    };
    let damaged = || RowsError::Damaged("a row naming what gave a part does not read".to_string());
    let column = |name: &str| {
        table
            .columns
            .iter()
            .position(|column| column == name)
            .ok_or_else(damaged)
    };
    let (part, origin, stamped_at) = (column("part")?, column("origin")?, column("stamped_at")?);
    let derivation = column("derivation").ok();
    table
        .rows
        .iter()
        .map(|row| {
            let (Some(Cell::Text(part)), Some(Cell::Text(origin)), Some(Cell::Integer(at))) =
                (row.get(part), row.get(origin), row.get(stamped_at))
            else {
                return Err(damaged());
            };
            Ok(Stamped {
                part: Part::parse(part).ok_or_else(damaged)?,
                origin: Origin::parse(origin)
                    .ok_or_else(|| RowsError::UnknownSource(origin.clone()))?,
                stamped_at: *at,
                derivation: match derivation.and_then(|i| row.get(i)) {
                    Some(Cell::Integer(version)) => *version,
                    _ => 0,
                },
            })
        })
        .collect()
}

/// Whether intervals.icu served the body a packed ride carries, `None` when the
/// ride was packed before its parts were named.
pub(crate) fn body_served(ride: &PackedRide) -> Option<bool> {
    let parts = packed_parts(ride).ok()?;
    (!parts.is_empty()).then(|| parts.iter().any(|s| s.part == Part::ServerFigures))
}

fn read_activity(conn: &Connection, key: &str) -> Result<Option<ActivityRow>, RowsError> {
    Ok(conn
        .prepare_cached(concat!(
            "SELECT sport_type, min_lat, max_lat, min_lng, max_lng, created_at, start_date,
                    name, distance_meters, duration_secs, ",
            crate::persistence::ride_sources::intervals_ref_sql!("id"),
            " FROM activities WHERE id = ?1"
        ))?
        .query_row(params![key], |r| {
            Ok(ActivityRow {
                sport_type: r.get(0)?,
                min_lat: r.get(1)?,
                max_lat: r.get(2)?,
                min_lng: r.get(3)?,
                max_lng: r.get(4)?,
                created_at: r.get(5)?,
                start_date: r.get(6)?,
                name: r.get(7)?,
                distance_meters: r.get(8)?,
                duration_secs: r.get(9)?,
                intervals_id: r.get(10)?,
            })
        })
        .optional()?)
}

fn read_body(conn: &Connection, key: &str) -> Result<Option<BodyRow>, RowsError> {
    Ok(conn
        .prepare_cached(
            "SELECT date, raw, NULL, updated_at FROM activity_bodies WHERE activity_id = ?1",
        )?
        .query_row(params![key], |r| {
            Ok(BodyRow {
                date: r.get(0)?,
                raw: r.get(1)?,
                intervals_id: r.get(2)?,
                updated_at: r.get(3)?,
            })
        })
        .optional()?)
}

fn read_track(conn: &Connection, key: &str) -> Result<Option<TrackRow>, RowsError> {
    Ok(conn
        .prepare_cached(
            "SELECT track_data, point_count, elevation_source, elevation_settled_version,
                    elevation_state, elevation_attempts
             FROM gps_tracks WHERE activity_id = ?1",
        )?
        .query_row(params![key], |r| {
            Ok(TrackRow {
                track_data: r.get(0)?,
                point_count: r.get(1)?,
                elevation_source: r.get(2)?,
                elevation_settled_version: r.get(3)?,
                elevation_state: r.get(4)?,
                elevation_attempts: r.get(5)?,
            })
        })
        .optional()?)
}

fn read_time_stream(conn: &Connection, key: &str) -> Result<Option<TimeStreamRow>, RowsError> {
    Ok(conn
        .prepare_cached("SELECT times, point_count FROM time_streams WHERE activity_id = ?1")?
        .query_row(params![key], |r| {
            Ok(TimeStreamRow {
                times: r.get(0)?,
                point_count: r.get(1)?,
            })
        })
        .optional()?)
}

fn read_streams(conn: &Connection, key: &str) -> Result<Vec<StreamRow>, RowsError> {
    Ok(conn
        .prepare_cached(
            "SELECT kind, data, sample_count, filled_from, filled_lag FROM activity_streams
             WHERE activity_id = ?1 ORDER BY kind",
        )?
        .query_map(params![key], |r| {
            Ok(StreamRow {
                kind: r.get(0)?,
                data: r.get(1)?,
                sample_count: r.get(2)?,
                filled_from: r.get(3)?,
                filled_lag: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?)
}

fn read_interval_body(conn: &Connection, key: &str) -> Result<Option<String>, RowsError> {
    Ok(conn
        .prepare_cached("SELECT raw FROM interval_bodies WHERE activity_id = ?1")?
        .query_row(params![key], |r| r.get(0))
        .optional()?)
}

fn read_identity(conn: &Connection, key: &str) -> Result<Option<IdentityRow>, RowsError> {
    Ok(conn
        .prepare_cached(
            "SELECT device_serial, created_unix FROM ride_identity
             WHERE activity_id = ?1 AND (device_serial IS NOT NULL OR created_unix IS NOT NULL)",
        )?
        .query_row(params![key], |r| {
            Ok(IdentityRow {
                device_serial: r.get(0)?,
                created_unix: r.get(1)?,
            })
        })
        .optional()?)
}

pub(super) fn read_census(conn: &Connection, key: &str) -> Result<Option<CensusRow>, RowsError> {
    Ok(conn
        .prepare_cached(concat!(
            "SELECT athlete_id, intervals_id, start_date_local, created, icu_sync_date,
                    has_latlng, has_series
             FROM activity_census
             WHERE (intervals_id = ?1 OR ",
            crate::persistence::ride_sources::intervals_names_sql!("?1", "intervals_id"),
            ")
             ORDER BY athlete_id, intervals_id LIMIT 1"
        ))?
        .query_row(params![key], |r| {
            Ok(CensusRow {
                athlete_id: r.get(0)?,
                intervals_id: r.get(1)?,
                start_date_local: r.get(2)?,
                created: r.get(3)?,
                icu_sync_date: r.get(4)?,
                has_latlng: r.get(5)?,
                has_series: r.get(6)?,
            })
        })
        .optional()?)
}

/// The rows the library holds for `key`, or `None` when it holds neither an
/// `activities` row nor a body for it.
fn collect_ride(conn: &Connection, key: &str) -> Result<Option<PackedRide>, RowsError> {
    let activity = read_activity(conn, key)?;
    let mut body = read_body(conn, key)?;
    if activity.is_none() && body.is_none() {
        return Ok(None);
    }
    // The link is held in `ride_sources`. The pack names it on the track row,
    // or on the body of a ride with none, as it always has.
    if activity.is_none()
        && let Some(body) = body.as_mut()
    {
        body.intervals_id = crate::persistence::ride_sources::intervals_ref_of(conn, key);
    }
    Ok(Some(PackedRide {
        key: key.to_string(),
        activity,
        body,
        track: read_track(conn, key)?,
        time_stream: read_time_stream(conn, key)?,
        streams: read_streams(conn, key)?,
        interval_body: read_interval_body(conn, key)?,
        identity: read_identity(conn, key)?,
        census: read_census(conn, key)?,
        sources: read_sources(conn, key)?,
        tables: read_tables(conn, key)?,
    }))
}

/// Deflate a rows body.
///
/// # Errors
///
/// Fails when the encoder does, which a write to memory does not.
pub fn deflate_rows(body: &[u8]) -> Result<Vec<u8>, RowsError> {
    deflate(body).map_err(|e| RowsError::Damaged(e.to_string()))
}

/// Inflate a rows body, refusing one that inflates past the pack's entry limit.
///
/// # Errors
///
/// Fails when the bytes are not a deflate stream or inflate past the limit.
pub fn inflate_rows(bytes: &[u8]) -> Result<Vec<u8>, RowsError> {
    let mut out = Vec::new();
    let read = flate2::read::DeflateDecoder::new(bytes)
        .take(ENTRY_LIMIT + 1)
        .read_to_end(&mut out)
        .map_err(|e| RowsError::Damaged(e.to_string()))?;
    if read as u64 > ENTRY_LIMIT {
        return Err(RowsError::Damaged("the rows inflate past the limit".into()));
    }
    Ok(out)
}

/// The bytes of the rows entry for `ride`.
fn pack_rows(ride: &PackedRide) -> Result<Vec<u8>, RowsError> {
    let body = postcard::to_extend(ride, vec![ROWS_FORMAT_VERSION])
        .map_err(|e| RowsError::Damaged(e.to_string()))?;
    deflate_rows(&body)
}

/// Ride-keyed mirror tables the pack leaves out, each with the reason. A
/// restore leaves them empty and the library refills them on use.
pub const NOT_CARRIED_RIDE_TABLES: &[(&str, &str)] = &[(
    "stream_bodies",
    "a bounded cache of the raw stream payload, which activity_streams holds decoded",
)];

/// The ride-keyed mirror tables whose rows [`PackedRide`] carries in its fixed fields. Every other
/// mirror table keyed by `activity_id` is written beside the pack by the plain
/// library export.
pub const PACKED_RIDE_TABLES: &[&str] = &[
    "activity_bodies",
    "gps_tracks",
    "time_streams",
    "activity_streams",
    "interval_bodies",
];

/// The deflated rows entry for `key` as the plain export writes it: the same
/// rows without the identity row, whose device serial the export keeps out.
///
/// # Errors
///
/// Fails when a table cannot be read or the rows cannot be encoded.
pub fn exported_rows(conn: &Connection, key: &str) -> Result<Option<Vec<u8>>, RowsError> {
    collect_ride(conn, key)?
        .map(|ride| {
            pack_rows(&PackedRide {
                identity: None,
                ..ride
            })
        })
        .transpose()
}

/// An entry of a packed ride: its kind, its bytes and, for a file held beside the
/// original, the source it was kept from.
pub type PackedEntry = (EntryKind, Vec<u8>, Option<String>);

/// What a ride puts in its pack: the original under `original.fit`, or
/// `original.gpx`, `original.tcx` or `original.health.json` when that is what it is, when one is
/// kept, then each file held beside it under `original-<n>` with its own extension, then the decoded rows under
/// `streams.bin`, then, for a ride with no
/// original, a standard file built from those rows under `activity.fit`. Empty
/// for a key the library holds nothing for.
///
/// # Errors
///
/// Fails when a table cannot be read or the rows cannot be encoded.
pub fn packed_entries_with_sources(
    conn: &Connection,
    key: &str,
) -> Result<Vec<PackedEntry>, RowsError> {
    let Some(ride) = collect_ride(conn, key)? else {
        return Ok(Vec::new());
    };
    let mut entries = Vec::with_capacity(3);
    let original = original_with_format_of(conn, key)?;
    if let Some((format, original)) = &original {
        // A format the pack names no entry for is left out, so a later format
        // is never filed under a name that says another; the pack run counts
        // the ride as kept with no original.
        if let Some(kind) = EntryKind::original_of_format(format) {
            entries.push((kind, original.clone(), None));
        }
        for (n, (source, format, extra)) in
            extra_files_by_source_of(conn, key)?.into_iter().enumerate()
        {
            let n = u16::try_from(n + 1).unwrap_or(u16::MAX);
            // A file of a format the pack names no entry for is left out, never
            // filed as a FIT: a restore reads the format from the entry's name.
            let Some(kind) = EntryKind::extra_of_format(&format, n) else {
                log::warn!(
                    "veloqrs: [pack] a {format} file beside {key} has no entry kind, left out"
                );
                continue;
            };
            entries.push((kind, extra, Some(source)));
        }
    }
    entries.push((EntryKind::StreamsBin, pack_rows(&ride)?, None));
    if original.is_none()
        && let Some(fit) = super::ride_fit::activity_fit(&ride)
    {
        entries.push((EntryKind::ActivityFit, fit, None));
    }
    Ok(entries)
}

/// [`packed_entries_with_sources`] without the sources.
///
/// # Errors
///
/// Fails when a table cannot be read or the rows cannot be encoded.
pub fn packed_entries(
    conn: &Connection,
    key: &str,
) -> Result<Vec<(EntryKind, Vec<u8>)>, RowsError> {
    Ok(packed_entries_with_sources(conn, key)?
        .into_iter()
        .map(|(kind, bytes, _)| (kind, bytes))
        .collect())
}

/// The recording the library's rows for `key` make, the one the standard file
/// of a pack is written from. `None` for a key the library holds nothing for,
/// or whose rows hold no start or no samples.
///
/// # Errors
///
/// Fails when a table cannot be read.
pub fn activity_recording_of(
    conn: &Connection,
    key: &str,
) -> Result<Option<crate::fit::recording::FfiRecordingFit>, RowsError> {
    Ok(collect_ride(conn, key)?
        .as_ref()
        .and_then(super::ride_fit::activity_recording))
}

/// Whether the library's rows for `key` hold a track with no times to write it with, so no
/// recording can be made of it. `false` for a key the library holds nothing for.
///
/// # Errors
///
/// Fails when a table cannot be read.
pub(crate) fn track_without_times_of(conn: &Connection, key: &str) -> Result<bool, RowsError> {
    Ok(collect_ride(conn, key)?
        .as_ref()
        .is_some_and(super::ride_fit::track_without_times))
}

/// Read a rows entry back into the ride it was packed from.
///
/// # Errors
///
/// Names a version this build does not read, and refuses bytes that do not
/// inflate, do not decode, or carry anything after the ride.
pub fn unpack_rows(bytes: &[u8]) -> Result<PackedRide, RowsError> {
    let body = inflate_rows(bytes)?;
    let Some((&version, rest)) = body.split_first() else {
        return Err(RowsError::Damaged("the rows are empty".into()));
    };
    let damaged = |e: postcard::Error| RowsError::Damaged(e.to_string());
    let (ride, left) = match version {
        0 => return Err(RowsError::UnsupportedVersion(version)),
        ROWS_FORMAT_V1 => {
            let (ride, left) = postcard::take_from_bytes::<PackedRideV1>(rest).map_err(damaged)?;
            (PackedRide::from(ride), left)
        }
        ROWS_FORMAT_V2 => {
            let (ride, left) = postcard::take_from_bytes::<PackedRideV2>(rest).map_err(damaged)?;
            (PackedRide::from(ride), left)
        }
        ROWS_FORMAT_V3 => {
            let (ride, left) = postcard::take_from_bytes::<PackedRideV3>(rest).map_err(damaged)?;
            (PackedRide::from(ride), left)
        }
        ROWS_FORMAT_V4 => {
            let (ride, left) = postcard::take_from_bytes::<PackedRideV4>(rest).map_err(damaged)?;
            (PackedRide::from(ride), left)
        }
        ROWS_FORMAT_V5 => {
            let (ride, left) = postcard::take_from_bytes::<PackedRideV5>(rest).map_err(damaged)?;
            (PackedRide::from(ride), left)
        }
        ROWS_FORMAT_VERSION => postcard::take_from_bytes::<PackedRide>(rest).map_err(damaged)?,
        newer => return Err(RowsError::NewerVersion(newer)),
    };
    if !left.is_empty() {
        return Err(RowsError::Damaged("bytes follow the ride".into()));
    }
    let mut ride = ride;
    for source in &mut ride.sources {
        source.kind = source_kind_of(&source.kind)?.as_str().to_string();
    }
    Ok(ride)
}

/// The intervals.icu id the packed ride carries, from its activity or body.
fn packed_intervals_id(ride: &PackedRide) -> Option<&str> {
    ride.activity
        .as_ref()
        .and_then(|a| a.intervals_id.as_deref())
        .or_else(|| ride.body.as_ref().and_then(|b| b.intervals_id.as_deref()))
}

/// What the packed ride is compared to stored rows by: the start and sport of
/// its body, read as the table's triggers read them, and the device figures it
/// was packed with. None for a ride packed with no body.
fn packed_identity(
    conn: &Connection,
    ride: &PackedRide,
) -> Result<Option<RideIdentity>, RowsError> {
    let Some(body) = &ride.body else {
        return Ok(None);
    };
    let (start_utc, sport): (Option<i64>, Option<String>) = conn.query_row(
        "SELECT CASE WHEN json_valid(?1)
                     THEN CAST(strftime('%s', json_extract(?1, '$.start_date')) AS INTEGER) END,
                CASE WHEN json_valid(?1) THEN json_extract(?1, '$.type') END",
        params![body.raw],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok(Some(RideIdentity {
        device_serial: ride
            .identity
            .as_ref()
            .and_then(|i| i.device_serial)
            .map(|n| n as u64),
        created_unix: ride.identity.as_ref().and_then(|i| i.created_unix),
        start_local: body.date,
        start_utc,
        sport: sport.unwrap_or_else(|| "Other".to_string()),
        elapsed_secs: None,
        multisport: false,
        distance_m: None,
        zone_inferred: false,
    }))
}

/// The row the library already holds the packed ride as: the row under its
/// key, else the one the ride door places it on by its sources, its
/// intervals.icu id and its identity.
fn held_as(conn: &Connection, ride: &PackedRide) -> Result<Option<String>, RowsError> {
    let under_key: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)
             OR EXISTS (SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
        params![ride.key],
        |r| r.get(0),
    )?;
    if under_key {
        return Ok(Some(ride.key.clone()));
    }
    let mut holders: Vec<HolderRef> = ride
        .sources
        .iter()
        .map(|s| {
            Ok(HolderRef {
                kind: source_kind_of(&s.kind)?,
                account_ref: s.account_ref.clone().unwrap_or_default(),
                upstream_ref: s.upstream_ref.clone(),
            })
        })
        .collect::<Result<_, RowsError>>()?;
    if let Some(id) = packed_intervals_id(ride)
        && !holders
            .iter()
            .any(|h| h.kind == SourceKind::Intervals && h.upstream_ref == id)
    {
        holders.push(HolderRef {
            kind: SourceKind::Intervals,
            account_ref: String::new(),
            upstream_ref: id.to_string(),
        });
    }
    let identity = packed_identity(conn, ride)?;
    let reference = RideRef {
        holders,
        start_local: identity.as_ref().map(|i| i.start_local),
        start_utc: identity.as_ref().and_then(|i| i.start_utc),
        sport: identity.as_ref().map(|i| i.sport.clone()),
        device_serial: identity.as_ref().and_then(|i| i.device_serial),
        created_unix: identity.as_ref().and_then(|i| i.created_unix),
    };
    Ok(match ride_door::find(conn, &reference)? {
        Placed::Held(row) | Placed::Declared(row) | Placed::Same(row) | Placed::Within(row) => {
            Some(row)
        }
        Placed::New { .. } => None,
    })
}

fn write_ride(conn: &Connection, ride: &PackedRide) -> Result<(), RowsError> {
    let key = ride.key.as_str();
    if let Some(a) = &ride.activity {
        conn.execute(
            "INSERT INTO activities
                (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at, start_date,
                 name, distance_meters, duration_secs)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                key,
                a.sport_type,
                a.min_lat,
                a.max_lat,
                a.min_lng,
                a.max_lng,
                a.created_at,
                a.start_date,
                a.name,
                a.distance_meters,
                a.duration_secs
            ],
        )?;
    }
    if let Some(b) = &ride.body {
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw, updated_at)
             VALUES (?1, ?2, ?3, COALESCE(?4, CAST(strftime('%s', 'now') AS INTEGER)))",
            params![key, b.date, b.raw, b.updated_at],
        )?;
        crate::persistence::body_check::stamp(conn, key)?;
        crate::persistence::activity_edits::settle_identity_sport(conn, key)?;
    }
    if let Some(i) = &ride.identity {
        conn.execute(
            "UPDATE ride_identity SET device_serial = ?2, created_unix = ?3
             WHERE activity_id = ?1",
            params![key, i.device_serial, i.created_unix],
        )?;
    }
    // A track and a time index hang off the `activities` row.
    if ride.activity.is_some() {
        if let Some(t) = &ride.track {
            conn.execute(
                "INSERT INTO gps_tracks
                    (activity_id, track_data, point_count, elevation_source,
                     elevation_settled_version, elevation_state, elevation_attempts)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    key,
                    t.track_data,
                    t.point_count,
                    t.elevation_source,
                    t.elevation_settled_version,
                    t.elevation_state,
                    t.elevation_attempts
                ],
            )?;
        }
        if let Some(t) = &ride.time_stream {
            conn.execute(
                "INSERT INTO time_streams (activity_id, times, point_count) VALUES (?1, ?2, ?3)",
                params![key, t.times, t.point_count],
            )?;
        }
    }
    for s in &ride.streams {
        conn.execute(
            "INSERT INTO activity_streams
                (activity_id, kind, data, sample_count, filled_from, filled_lag)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                key,
                s.kind,
                s.data,
                s.sample_count,
                s.filled_from,
                s.filled_lag
            ],
        )?;
    }
    if let Some(raw) = &ride.interval_body {
        conn.execute(
            "INSERT INTO interval_bodies (activity_id, raw) VALUES (?1, ?2)",
            params![key, raw],
        )?;
    }
    if let Some(c) = &ride.census {
        // `fetched_sync_date` is the version this device came away with, or
        // `''` when the ride names none, built by the same mark the page
        // download writes. The next census pull owes the ride only when that
        // version moves. A row a pull wrote first is marked fetched only when
        // it names the same version.
        conn.execute(
            &format!(
                "INSERT INTO activity_census
                    (athlete_id, intervals_id, start_date_local, created, icu_sync_date,
                     fetched_sync_date, has_latlng, has_series)
                 VALUES (?1, ?2, ?3, ?4, ?5, {mark}, ?6, ?7)
                 ON CONFLICT(athlete_id, intervals_id) DO UPDATE SET
                     fetched_sync_date = excluded.fetched_sync_date
                 WHERE activity_census.fetched_sync_date IS NULL
                   AND activity_census.icu_sync_date IS excluded.icu_sync_date",
                mark = census_fetch_mark("?5")
            ),
            params![
                c.athlete_id,
                c.intervals_id,
                c.start_date_local,
                c.created,
                c.icu_sync_date,
                c.has_latlng,
                c.has_series
            ],
        )?;
    }
    for s in &ride.sources {
        restore_source(conn, key, s)?;
    }
    // A pack from before sources travelled names the link on the track row or
    // the body only. A link the sources carried is already held, with its
    // departure, which linking again would undo.
    let named = ride
        .activity
        .as_ref()
        .and_then(|a| Some((a.intervals_id.as_deref()?, a.created_at)))
        .or_else(|| {
            let body = ride.body.as_ref()?;
            Some((body.intervals_id.as_deref()?, body.updated_at))
        })
        .filter(|_| !sources_carry_intervals(ride));
    if let Some((id, seen)) = named {
        crate::persistence::ride_sources::link_intervals(conn, key, id, seen.unwrap_or(0))?;
    }
    for table in ride.tables.iter().filter(|t| t.table != PARTS_TABLE) {
        write_table(conn, key, table)?;
    }
    for stamped in packed_parts(ride)? {
        ride_parts::restore(conn, key, &stamped)?;
    }
    Ok(())
}

/// Whether the packed ride carries its intervals.icu holder among its sources,
/// so the id on its track row or body names nothing the sources do not.
fn sources_carry_intervals(ride: &PackedRide) -> bool {
    ride.sources
        .iter()
        .any(|s| source_kind_of(&s.kind) == Ok(SourceKind::Intervals))
}

/// Write a packed source as a holder of `key`, under the account it was packed
/// with, or under the account the library names for its kind when it was packed
/// before sources carried one, and stamped gone when it had left.
fn restore_source(conn: &Connection, key: &str, s: &SourceRow) -> Result<(), RowsError> {
    let kind = source_kind_of(&s.kind)?;
    let account = match &s.account_ref {
        Some(account) => account.clone(),
        None => ride_sources::account_for(conn, kind)?,
    };
    ride_sources::record(conn, key, kind, &account, &s.upstream_ref, s.first_seen)?;
    if let Some(gone_at) = s.gone_at {
        ride_sources::depart(conn, kind, &account, &s.upstream_ref, gone_at)?;
    }
    Ok(())
}

/// Where a restored ride lives.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Restored {
    /// No row held it: written under the key it was packed with.
    Stored,
    /// A row already holds it, under this key, which it keeps. The row gained
    /// what it lacked of the packed ride.
    Joined(String),
}

impl Restored {
    /// The key the ride lives under now, given the key it was packed with.
    #[must_use]
    pub fn key<'a>(&'a self, packed: &'a str) -> &'a str {
        match self {
            Self::Stored => packed,
            Self::Joined(row) => row,
        }
    }
}

/// The tables a file gives a ride that no other source can fill: a strength
/// workout's sets, a pool swim's lengths and pool length, and the fitness
/// estimate the ride moved.
const FILE_TABLES: [&str; 4] = [
    "exercise_sets",
    "swim_lengths",
    "pool_swims",
    "eftp_changes",
];

/// Give `target` each of [`FILE_TABLES`] it holds no row in, from the packed
/// ride, and with them the verdict the file was read under. A ride a finished
/// phone session claims keeps no packed sets. Whether the packed sets were
/// written, for the strength part's stamp.
fn join_file_tables(conn: &Connection, ride: &PackedRide, target: &str) -> Result<bool, RowsError> {
    let claimed = crate::persistence::strength::sessions::claims(conn, target)?;
    let mut read_from_file = false;
    let mut sets = false;
    for table in ride
        .tables
        .iter()
        .filter(|t| FILE_TABLES.contains(&t.table.as_str()) && !t.rows.is_empty())
    {
        if table.table == "exercise_sets" && claimed {
            continue;
        }
        if holds_rows(conn, &table.table, target)? {
            continue;
        }
        write_table(conn, target, table)?;
        if table.table != "eftp_changes" {
            read_from_file = true;
        }
        sets |= table.table == "exercise_sets";
    }
    if read_from_file
        && let Some(verdict) = ride.tables.iter().find(|t| t.table == "fit_file_status")
        && !holds_rows(conn, "fit_file_status", target)?
    {
        write_table(conn, target, verdict)?;
    }
    Ok(sets)
}

/// Whether `table` holds a row for `key`. `table` is one of this module's own
/// names, never a packed one.
fn holds_rows(conn: &Connection, table: &str, key: &str) -> Result<bool, RowsError> {
    Ok(conn.query_row(
        &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE activity_id = ?1)"),
        params![key],
        |r| r.get(0),
    )?)
}

/// Give the row `target`, which already holds the packed ride, what it lacks of
/// it: the sources, the intervals.icu id, and each part the row holds none of.
/// A part the row holds is never overwritten.
fn join_ride(conn: &Connection, ride: &PackedRide, target: &str) -> Result<(), RowsError> {
    for s in &ride.sources {
        restore_source(conn, target, s)?;
    }
    if let Some(id) = packed_intervals_id(ride).filter(|_| !sources_carry_intervals(ride)) {
        let account = ride_sources::account_for(conn, SourceKind::Intervals)?;
        ride_sources::record(conn, target, SourceKind::Intervals, &account, id, 0)?;
    }
    if let Some(a) = &ride.activity {
        conn.execute(
            "INSERT OR IGNORE INTO activities
                (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at, start_date,
                 name, distance_meters, duration_secs)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                target,
                a.sport_type,
                a.min_lat,
                a.max_lat,
                a.min_lng,
                a.max_lng,
                a.created_at,
                a.start_date,
                a.name,
                a.distance_meters,
                a.duration_secs
            ],
        )?;
    }
    let has_activity: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)",
        params![target],
        |r| r.get(0),
    )?;
    if has_activity {
        if let Some(t) = &ride.track {
            conn.execute(
                "INSERT OR IGNORE INTO gps_tracks
                    (activity_id, track_data, point_count, elevation_source,
                     elevation_settled_version, elevation_state, elevation_attempts)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    target,
                    t.track_data,
                    t.point_count,
                    t.elevation_source,
                    t.elevation_settled_version,
                    t.elevation_state,
                    t.elevation_attempts
                ],
            )?;
        }
        if let Some(t) = &ride.time_stream {
            conn.execute(
                "INSERT OR IGNORE INTO time_streams (activity_id, times, point_count)
                 VALUES (?1, ?2, ?3)",
                params![target, t.times, t.point_count],
            )?;
        }
    }
    for s in &ride.streams {
        conn.execute(
            "INSERT OR IGNORE INTO activity_streams
                (activity_id, kind, data, sample_count, filled_from, filled_lag)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                target,
                s.kind,
                s.data,
                s.sample_count,
                s.filled_from,
                s.filled_lag
            ],
        )?;
    }
    if let Some(raw) = &ride.interval_body {
        conn.execute(
            "INSERT OR IGNORE INTO interval_bodies (activity_id, raw) VALUES (?1, ?2)",
            params![target, raw],
        )?;
    }
    if let Some(i) = &ride.identity {
        conn.execute(
            "UPDATE ride_identity SET device_serial = ?2, created_unix = ?3
             WHERE activity_id = ?1 AND device_serial IS NULL AND created_unix IS NULL",
            params![target, i.device_serial, i.created_unix],
        )?;
    }
    let strength_joined = join_file_tables(conn, ride, target)?;
    // The other parts are never joined, and a part the row held before this
    // keeps the source it names.
    for stamped in packed_parts(ride)? {
        let joined = match stamped.part {
            Part::Strength => strength_joined,
            Part::Track => has_activity && ride.track.is_some(),
            Part::Series => !ride.streams.is_empty(),
            Part::Laps => ride.interval_body.is_some(),
            Part::Figures | Part::Zones | Part::ServerFigures | Part::Body => false,
        };
        if joined {
            ride_parts::restore(conn, target, &stamped)?;
        }
    }
    Ok(())
}

/// Place a packed ride in the library: under the key it was packed with when
/// no row holds it, else on the row that does. The key is never re-minted.
///
/// A row holds the ride when it has its key, one of its sources, its
/// intervals.icu id, or the same identity (`ride_door::place`). That row keeps
/// its key and gains the sources and parts it lacks.
///
/// The ride's file, when it was packed with one, is not part of the rows: the
/// caller keeps it through `keep_original`, on the key [`Restored::key`] gives.
///
/// # Errors
///
/// Fails when a row cannot be written, in which case none of the ride is.
pub fn restore_packed_ride(conn: &Connection, ride: &PackedRide) -> Result<Restored, RowsError> {
    // The write transaction opens before the placement is decided, so a sync
    // page that stores the same activity is either seen by the placement or
    // waits behind it, and the insert never meets a row the placement missed.
    // Inside a transaction already open it is a savepoint.
    crate::persistence::begin_write_txn(conn)?;
    let placed = held_as(conn, ride).and_then(|held| {
        let written = match &held {
            Some(row) => join_ride(conn, ride, row),
            None => write_ride(conn, ride),
        };
        written.map(|()| held)
    });
    match placed {
        Ok(held) => {
            crate::persistence::commit_write_txn(conn)?;
            Ok(held.map_or(Restored::Stored, Restored::Joined))
        }
        Err(e) => {
            crate::persistence::rollback_write_txn(conn);
            Err(e)
        }
    }
}

/// Write a packed ride; whether it was written as a row of its own rather than
/// joined to one the library held. See [`restore_packed_ride`].
///
/// # Errors
///
/// Fails when a row cannot be written, in which case none of the ride is.
pub fn store_packed_ride(conn: &Connection, ride: &PackedRide) -> Result<bool, RowsError> {
    Ok(restore_packed_ride(conn, ride)? == Restored::Stored)
}

#[cfg(test)]
#[path = "ride_bytes_tests.rs"]
pub(super) mod tests;
