//! What a linked browser may ask, and the answer to each ask.
//!
//! A request is `{"id": n, "method": "...", "params": {...}}` and its answer
//! `{"id": n, "result": ...}` or `{"id": n, "error": "..."}`. Every method is
//! a read the app's own screens make, answered by the same function, so the
//! browser never sees a number the app does not.
//!
//! Reads are answered from a pooled connection and can write nothing. Writes
//! are rows of the same table marked as writes, answered under the engine lock
//! by the function the phone's own screen calls. Asks are answered on worker
//! threads, so replies may come in any order; the id says which ask a reply
//! answers. A browser withdraws an ask it no longer wants with
//! `{"method": "cancel", "params": {"id": n}}`, which has no reply of its own:
//! an ask still queued is never run, and the reply of one already running is
//! dropped. A connection with [`MAX_OUTSTANDING`] asks outstanding answers the
//! next with the error [`BUSY`]. An ask whose id is zero or past 32 bits is
//! refused with [`BAD_ID`] as one text reply under the id it sent, since a
//! frame cannot carry that id. None of these is a
//! row of the table below: the table is the reads and writes, and a cancel is
//! not one. A method not in the table is `unknown method`, which is how a
//! phone-only operation (credentials, sign-out, clearing the library, backup,
//! restore, linked devices, pairing, experimental and debug switches) is
//! refused: it is never added. The deletes the table does carry are
//! recoverable on the phone: a section is retired and a saved workout is
//! marked removed, and the phone lists and restores either. No delete removes
//! rows outright. A screen that shows a phone-only operation's state is a read
//! and is answered; the operation itself is not.

use crate::persistence::tables::Domain;
use crate::strength::weight::{WeightUnit, display_weight, stored_weight_kg};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// The detail screen's own minimum, so the browser reads what the app reads.
const MIN_ROUTE_ACTIVITIES: u32 = 1;

/// The most points an activity preview's elevation profile carries.
const PREVIEW_PROFILE_POINTS: usize = 200;

/// The most points an activity preview's track carries.
const PREVIEW_TRACK_POINTS: usize = 100;

/// The largest feed page one request may ask for.
pub const MAX_PAGE: u32 = 100;

/// The most ids one `feed.totals` ask names, the size of a select-all over
/// the matching rows.
pub const MAX_TOTAL_IDS: usize = 10_000;

pub use veloq_link::request::{BAD_ID, BUSY, MAX_OUTSTANDING};

/// The settings a linked browser may read, by key: the preferences the
/// settings screens show. The map, summary card and notification objects are
/// not here: `settings.preferences` answers them as named fields, so the
/// stored JSON and the phone's own flags never cross the link. A key not
/// listed here is refused by name and its value is never read, so the credential, the account and the engine's own
/// bookkeeping keys can never cross the link.
pub const SETTING_KEYS: &[&str] = &[
    "veloq-theme-preference",
    "veloq-language-preference",
    "veloq-unit-preference",
    "veloq-resolved-unit-system",
    "veloq-primary-sport",
    "veloq-wellness-smoothing",
    "veloq-route-settings",
    "veloq-map-routes-visible",
    "veloq-map-heatmap-visible",
    "veloq-map-activities-visible",
    "veloq-heatmap-enabled",
    "veloq-recording-preferences",
    "veloq-experimental",
    "veloq-layout-fitness",
    "veloq-layout-activity",
    "veloq-layout-route",
    "veloq-layout-feed-card",
    "veloq-layout-insights",
];

/// A setting a linked browser may write: the one key, and every value the
/// phone's own control for it offers. Each is also in [`SETTING_KEYS`], so a
/// browser reads back what it wrote. The settings that carry a record rather
/// than a choice, and every credential, account and bookkeeping key, are not
/// here.
pub struct WritableSetting {
    pub key: &'static str,
    pub values: &'static [&'static str],
}

pub const WRITABLE_SETTINGS: &[WritableSetting] = &[
    WritableSetting {
        key: "veloq-theme-preference",
        values: &["system", "light", "dark"],
    },
    WritableSetting {
        key: "veloq-unit-preference",
        values: &["auto", "metric", "imperial"],
    },
    WritableSetting {
        key: "veloq-primary-sport",
        values: &["Cycling", "Running", "Swimming"],
    },
];

/// Who is asking: the fingerprint the browser presented, the athlete the phone
/// is signed in as and the connections that are up, for the reads that mark
/// the asker or keep to that athlete's rows.
#[derive(Debug, Clone, Copy, Default)]
pub struct Caller<'a> {
    pub browser: &'a str,
    /// The athlete the phone is signed in as, `None` when nobody is.
    pub athlete: Option<&'a str>,
    pub connections: &'a [(String, i64)],
    /// How far this caller may reach into the method table.
    pub reach: Reach,
}

/// The part of the method table a caller may read.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Reach {
    /// A linked browser or the phone itself: every read.
    #[default]
    Linked,
    /// A watch, which holds no certificate: only [`WATCH_METHODS`].
    Watch,
}

/// The reads a watch may make. Every other method, read or write, is unknown
/// to it.
pub const WATCH_METHODS: &[&str] = &[
    "link.hello",
    "nearby.places",
    "geo.section",
    "section.performance",
    "fitness.screen",
];

pub use veloq_link::request::{
    FRAMED_FROM, MIN_PROTOCOL_VERSION, PROTOCOL_VERSION, VERSION, in_window, negotiate,
};

/// The reply to a request this build cannot speak, or `None` for one it can.
/// A hello whose range does not meet this build's is refused, and so is an ask
/// whose `protocol` is present and is not a version in the window. The reply
/// names this build's range, so the page can tell whether an older build of
/// itself speaks the phone. It is one text message whatever the request named,
/// since the page may read no other format from a build it does not speak.
pub fn refusal(request: &str) -> Option<String> {
    let value = serde_json::from_str::<Value>(request).ok()?;
    let refused = if value["method"] == "link.hello" {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Range {
            protocol: u32,
            min_protocol: Option<u32>,
        }
        let range: Range = serde_json::from_value(value["params"].clone()).ok()?;
        negotiate(range.min_protocol.unwrap_or(range.protocol), range.protocol).is_none()
    } else {
        value
            .get("protocol")
            .filter(|named| !named.is_null())
            .is_some_and(|named| !named.as_u64().is_some_and(in_window))
    };
    refused.then(|| {
        json!({
            "id": value["id"],
            "error": VERSION,
            "minProtocol": MIN_PROTOCOL_VERSION,
            "maxProtocol": PROTOCOL_VERSION,
        })
        .to_string()
    })
}

/// The params fields a page built before this phone sends and this build no
/// longer reads, by method. Each was dropped within one protocol version, so
/// the version a page names cannot tell an older page from a current one: the
/// field itself does. A page that sends one is older than the phone, and a
/// reload fetches the build that matches it.
const RETIRED_FIELDS: &[(&str, &str)] = &[("export.begin", "originals")];

/// The reply to an ask from a page older than this phone, or `None` for any
/// other: one whose params carry a field this build retired. It names the
/// phone's build in a sentence an older page shows as it is, and carries
/// `reload` and `app` for a page that knows to reload itself.
pub fn stale_page(request: &str) -> Option<String> {
    let value = serde_json::from_str::<Value>(request).ok()?;
    let method = value["method"].as_str()?;
    let params = value["params"].as_object()?;
    RETIRED_FIELDS
        .iter()
        .any(|(retired_in, field)| *retired_in == method && params.contains_key(*field))
        .then(|| {
            let app = env!("CARGO_PKG_VERSION");
            json!({
                "id": value["id"],
                "error": format!(
                    "This Connect page is older than Veloq {app} on the phone: reload the page."
                ),
                "reload": true,
                "app": app,
            })
            .to_string()
        })
}

/// The version a request asks its reply in: its `protocol` field when it names
/// one in the window. A request with none, or one `refusal` turns away, is
/// answered in the oldest format.
pub fn wire_of(request: &str) -> u32 {
    #[derive(Deserialize)]
    struct Asked {
        protocol: Option<u32>,
    }
    serde_json::from_str::<Asked>(request)
        .ok()
        .and_then(|asked| asked.protocol)
        .filter(|version| in_window(u64::from(*version)))
        .unwrap_or(MIN_PROTOCOL_VERSION)
}

/// What `sync.changes` is asked: the epoch and revision of the copy the
/// client holds. A client with no copy asks with an empty epoch.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkChangesAsk {
    #[serde(default)]
    pub epoch: String,
    /// The revision the copy was last settled at. A plain count.
    /// Unit: count.
    #[serde(default)]
    pub revision: u32,
}

/// What moved in the library since the revision asked. `reset` says the copy
/// is not of this library and holds nothing in common with it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkChanges {
    pub epoch: String,
    /// The revision the answer is settled at; the client asks again from it.
    /// Unit: count.
    pub revision: u32,
    pub reset: bool,
    /// The domains that moved, in the feed's order.
    pub domains: Vec<String>,
    /// The items that moved and still exist, by domain.
    pub changed: std::collections::HashMap<String, Vec<String>>,
    /// The items removed, by domain.
    pub gone: std::collections::HashMap<String, Vec<String>>,
}

/// What `link.hello` is asked: the newest protocol the page speaks, the
/// oldest when it speaks more than one, and a name for the page. A page that
/// names no oldest speaks `protocol` alone.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHello {
    /// Unit: identifier.
    pub protocol: u32,
    /// Unit: identifier.
    #[serde(default)]
    pub min_protocol: Option<u32>,
    pub page: String,
    /// What the client says it is, when it says.
    #[serde(default)]
    pub client: Option<FfiLinkClient>,
}

/// What a client says it is in `link.hello`: a browser sends its user agent,
/// a computer tool its name and version. The phone shows it as the client's
/// own claim, never as verified.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkClient {
    /// `browser` or `tool`.
    pub kind: String,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub tool: Option<String>,
    #[serde(default)]
    pub tool_version: Option<String>,
    /// Whether a browser keeps a copy of the library on its computer. Absent
    /// from an older page, which reads as unknown.
    #[serde(default)]
    pub keeps_copy: Option<bool>,
}

/// What `link.hello` answers: the protocol the two will speak (the phone's own
/// newest when the ranges do not meet), the phone's range, the app version,
/// the name of every method it answers, and the name of the phone when it has
/// one. The name is optional, so a page reads an answer without it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHelloAnswer {
    /// Unit: identifier.
    pub protocol: u32,
    /// Unit: identifier.
    pub min_protocol: u32,
    /// Unit: identifier.
    pub max_protocol: u32,
    pub app: String,
    pub methods: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    /// The address and port the phone's direct listener is open at, while it
    /// is, so a client keeps where to reach the phone next time. Left out when
    /// the listener is closed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direct: Option<FfiLinkDirect>,
}

/// Where a phone's direct listener answers connectivity checks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDirect {
    /// The phone's address on the network it is on.
    pub address: String,
    /// Unit: identifier.
    pub port: u16,
}

impl From<std::net::SocketAddr> for FfiLinkDirect {
    fn from(address: std::net::SocketAddr) -> Self {
        Self {
            address: address.ip().to_string(),
            port: address.port(),
        }
    }
}

/// What `feed.page` is asked: a window of the feed, narrowed by a search, a
/// set of sport families and a span of start times, as the phone's own filter
/// chips narrow it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFeedPageAsk {
    /// Unit: count.
    #[serde(default)]
    pub offset: u32,
    /// None asks for the largest page the phone allows.
    /// Unit: count.
    pub limit: Option<u32>,
    #[serde(default)]
    pub needle: String,
    /// Empty matches every sport.
    #[serde(default)]
    pub sport_families: Vec<crate::FfiSportFamily>,
    /// Inclusive start time in epoch seconds; None reaches the oldest.
    /// Unit: epoch_second.
    #[serde(default)]
    pub oldest_ts: Option<f64>,
    /// Inclusive start time in epoch seconds; None reaches the newest.
    /// Unit: epoch_second.
    #[serde(default)]
    pub newest_ts: Option<f64>,
    /// Inclusive lower bound on distance in metres; None is unbounded.
    #[serde(default)]
    /// Unit: metre.
    pub min_distance: Option<f64>,
    /// Inclusive upper bound on distance in metres; None is unbounded.
    #[serde(default)]
    /// Unit: metre.
    pub max_distance: Option<f64>,
    /// Inclusive lower bound on moving time in seconds; None is unbounded.
    #[serde(default)]
    /// Unit: second.
    pub min_moving_time: Option<u32>,
    /// Inclusive upper bound on moving time in seconds; None is unbounded.
    #[serde(default)]
    /// Unit: second.
    pub max_moving_time: Option<u32>,
    /// The order of the whole match before the page is cut; None is newest
    /// first.
    #[serde(default)]
    pub sort: Option<crate::FfiFeedSort>,
    /// Bounds on stored figures, exact sports and devices, and yes-or-no
    /// flags, all of which a row passes. Absent narrows nothing.
    #[serde(default)]
    pub filters: crate::FfiFeedFilters,
    /// Answer `rows` in place of cards and previews.
    #[serde(default)]
    pub lean: bool,
}

/// What `feed.totals` is asked: the activities a feed filter matches, or
/// the ones named by `ids`, which the filter then does not narrow.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFeedTotalsAsk {
    /// Row keys of the activities to total; at most [`MAX_TOTAL_IDS`]. None
    /// totals whatever the filter matches.
    #[serde(default)]
    pub ids: Option<Vec<String>>,
    #[serde(default)]
    pub needle: String,
    /// Empty matches every sport.
    #[serde(default)]
    pub sport_families: Vec<crate::FfiSportFamily>,
    /// Unit: epoch_second.
    #[serde(default)]
    pub oldest_ts: Option<f64>,
    /// Unit: epoch_second.
    #[serde(default)]
    pub newest_ts: Option<f64>,
    /// Unit: metre.
    #[serde(default)]
    pub min_distance: Option<f64>,
    /// Unit: metre.
    #[serde(default)]
    pub max_distance: Option<f64>,
    /// Unit: second.
    #[serde(default)]
    pub min_moving_time: Option<u32>,
    /// Unit: second.
    #[serde(default)]
    pub max_moving_time: Option<u32>,
    #[serde(default)]
    pub filters: crate::FfiFeedFilters,
}

/// One activity as a client that does not draw cards reads it: the fields of
/// the card a list or a ranking needs, built from the card itself.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLeanRow {
    pub id: String,
    pub start_date_local: String,
    pub sport_type: Option<String>,
    pub name: String,
    /// Unit: metre.
    pub distance: Option<f64>,
    /// Unit: second.
    pub moving_time: Option<f64>,
    /// Unit: metre.
    pub elevation_gain: Option<f64>,
    /// Unit: tss.
    pub training_load: Option<f64>,
    pub has_track: bool,
    /// Unit: metre_per_second.
    pub average_speed: Option<f64>,
    /// Unit: metre_per_second.
    pub max_speed: Option<f64>,
    /// Unit: beat_per_minute.
    pub max_hr: Option<f64>,
    /// Unit: watt.
    pub max_power: Option<f64>,
    /// Unit: watt.
    pub normalised_power: Option<f64>,
    pub intensity: Option<f64>,
    pub cadence: Option<f64>,
    /// `spm` or `rpm`; None when there is no cadence.
    pub cadence_unit: Option<String>,
    /// Unit: second.
    pub elapsed_time: Option<f64>,
    pub effort: Option<f64>,
    pub feel: Option<f64>,
    pub device_name: Option<String>,
}

impl From<&crate::FfiFeedCard> for FfiLinkLeanRow {
    fn from(card: &crate::FfiFeedCard) -> Self {
        Self {
            id: card.id.clone(),
            start_date_local: card.start_date_local.clone(),
            sport_type: card.sport_type.clone(),
            name: card.name.clone(),
            distance: card.distance,
            moving_time: card.moving_time,
            elevation_gain: card.elevation_gain,
            training_load: card.training_load,
            has_track: card.has_gps,
            average_speed: card.average_speed,
            max_speed: card.max_speed,
            max_hr: card.max_hr,
            max_power: card.max_power,
            normalised_power: card.normalised_power,
            intensity: card.intensity,
            cadence: card.cadence,
            cadence_unit: card.cadence_unit.clone(),
            elapsed_time: card.elapsed_time,
            effort: card.effort,
            feel: card.feel,
            device_name: card.device_name.clone(),
        }
    }
}

/// What `feed.page` answers: the feed read the phone's own list draws, and the
/// preview line of each card on it that has a stored track.
///
/// The lines are the phone card's own (`get_preview_track`), so the browser
/// never simplifies a track itself, and they ride with the page so a row
/// never waits on a second ask.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFeedPage {
    pub cards: Vec<crate::FfiFeedCard>,
    /// Every stored activity the query matched, not only this page.
    /// Unit: count.
    pub matched_count: u32,
    pub has_more: bool,
    /// One per card with GPS and a stored track; a card with none is absent.
    pub previews: Vec<crate::FfiPreviewTrack>,
    /// Stored activities per sport family under the ask's search and window,
    /// whatever families it names, so a chip counts what it would add. A
    /// family with none is absent.
    pub family_counts: Vec<FfiLinkFamilyCount>,
    /// The lean rows of a lean ask, in the order of the cards they replace.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rows: Vec<FfiLinkLeanRow>,
}

/// One sport family and how many stored activities fall in it.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFamilyCount {
    pub family: crate::FfiSportFamily,
    /// Unit: count.
    pub count: u32,
}

/// What `feed.summary` is asked: the phone's wall-clock time in seconds, from
/// which the engine resolves this week and the one before.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSummaryAsk {
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
}

/// What `feed.sparklines` is asked: how many days the series reach back.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSparklinesAsk {
    /// Unit: day.
    pub days: u32,
}

/// What `feed.highlights` is asked: the cards a page shows, at most one page.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHighlightsAsk {
    pub ids: Vec<String>,
}

/// What `settings.get` is asked: the keys to read.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSettingsAsk {
    pub keys: Vec<String>,
}

/// One setting as stored; `value` is none when no row is stored.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSettingValue {
    pub key: String,
    pub value: Option<String>,
}

/// What `settings.get` answers: the allowed keys with their values, and the
/// keys refused, which were not read.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSettingsAnswer {
    pub values: Vec<FfiLinkSettingValue>,
    pub refused: Vec<String>,
}

/// What `settings.set` is asked: a setting from [`WRITABLE_SETTINGS`] and one
/// of the values it offers.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSettingSetAsk {
    pub key: String,
    pub value: String,
}

/// What `settings.setThreshold` is asked: the sport the figure belongs to,
/// the figure, and its value, or `null` to clear the athlete's own figure so
/// the one before it answers again. `value` has to be present. `effectiveFrom`
/// is the day, `YYYY-MM-DD`, the figure holds from, so rides before it keep
/// the figure in force on their own date; absent, the figure holds from the
/// start of history.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkThresholdAsk {
    pub sport: String,
    pub field: crate::FfiThresholdField,
    /// Unit: varies.
    #[serde(deserialize_with = "Option::deserialize")]
    pub value: Option<f64>,
    #[serde(default)]
    pub effective_from: Option<String>,
}

/// What `settings.setZones` is asked: the sport the zones belong to, their
/// kind, and the upper edge of each zone in ascending order, or `null` to
/// clear the athlete's own so the sport settings or the defaults answer again.
/// `upper` has to be present. Power edges are percents of FTP and pace edges
/// percents of threshold pace, 999 for an open top zone; heart rate edges are bpm.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkZoneBoundsAsk {
    pub sport: String,
    pub kind: crate::FfiZoneKind,
    /// Unit: varies.
    #[serde(deserialize_with = "Option::deserialize")]
    pub upper: Option<Vec<f64>>,
}

/// What `garmin.connectKey` is asked. The key is a credential, so the record
/// has no `Debug` that prints it.
#[derive(Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGarminKeyAsk {
    pub key: String,
}

impl std::fmt::Debug for FfiLinkGarminKeyAsk {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FfiLinkGarminKeyAsk")
            .field("key", &"<hidden>")
            .finish()
    }
}

/// What a read that takes nothing is asked.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNoAsk {
    #[serde(default)]
    pub unused: Option<bool>,
}

/// What `status.linkedDevices` answers: every linked device and the id of the
/// one that asked.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDevicesAnswer {
    pub devices: Vec<crate::persistence::linked_devices::LinkedDevice>,
    pub this_browser: Option<String>,
}

/// What `status.connections` is asked: how many of the asking browser's
/// connections to answer, at most the history keeps.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkConnectionsAsk {
    /// None asks for every connection the history keeps.
    /// Unit: count.
    pub limit: Option<u32>,
}

/// What `status.connections` answers: the asking browser's own connections,
/// newest first.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkConnectionsAnswer {
    pub connections: Vec<crate::persistence::linked_devices::LinkedConnection>,
}

/// What `map.screen` is asked: the phone's map filters. The date window is in
/// epoch seconds, as the phone reads it; an empty `sportTypes` keeps every sport.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMapAsk {
    /// Unit: epoch_second.
    pub start_date: f64,
    /// Unit: epoch_second.
    pub end_date: f64,
    #[serde(default)]
    pub sport_types: Vec<String>,
    pub distance_band: crate::MapDistanceBand,
    #[serde(default)]
    pub is_metric: bool,
    #[serde(default)]
    pub name_needle: String,
}

/// What `geo.tracks` is asked: the map's filters, as `map.screen` takes them, and how
/// many of the newest activities to draw.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoTracksAsk {
    /// Unit: epoch_second.
    pub start_date: f64,
    /// Unit: epoch_second.
    pub end_date: f64,
    #[serde(default)]
    pub sport_types: Vec<String>,
    pub distance_band: crate::MapDistanceBand,
    #[serde(default)]
    pub is_metric: bool,
    #[serde(default)]
    pub name_needle: String,
    /// The most lines to draw, the newest first. The engine draws no more than
    /// its own ceiling whatever this says.
    /// Unit: count.
    pub limit: u32,
}

/// What `geo.tracks` answers: the filtered activities' lines as GeoJSON text, and how many
/// the filter kept against how many the text draws.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoTracks {
    /// A `FeatureCollection` of `LineString`s, each with `id`, `sport` and `date`.
    pub text: String,
    /// The activities the filter keeps, whether or not their lines are in `text`.
    /// Unit: count.
    pub count: u32,
    /// The lines in `text`: none when `count` is over the engine's ceiling.
    /// Unit: count.
    pub drawn: u32,
}

/// What `map.screen` answers: the phone's map read without its line layers,
/// and the revisions of the two layers the page fetches by URL, so a filter
/// change that leaves a layer alone refetches nothing.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMapScreen {
    pub screen: crate::FfiMapScreenData,
    /// The route group generation the route-line layer is built from; `None`
    /// while there is no layer.
    /// Unit: identifier.
    pub route_generation: Option<f64>,
    /// The database state the section layer and the tracks layer are read in, so a
    /// copy of either is current while it holds; `None` when the read cannot
    /// vouch for one.
    /// Unit: identifier.
    pub section_stamp: Option<f64>,
}

/// One activity's FIT file, with the export privacy trim applied.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityFit {
    /// `ready`, `noRows` when the library holds no samples for the activity, or
    /// `trimmedAway` when the trim leaves too little of its track.
    pub outcome: String,
    /// The file to save, set when the outcome is `ready`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<crate::persistence::export::FitCourseFile>,
}

/// One activity's GPX file, with the export privacy trim applied.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityGpx {
    /// `ready`, `noTrack` when the activity has no stored track, or `trimmedAway`
    /// when the trim leaves too little of it to be a track.
    pub outcome: String,
    /// The file to save, set when the outcome is `ready`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<crate::persistence::export::GpxFile>,
}

/// One route's or section's GPX file, with the export privacy trim applied. `file` is null when
/// the line has no finite point or the trim leaves too little of it to be a track.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGpxFile {
    pub file: Option<crate::persistence::export::GpxFile>,
}

/// One route's or section's FIT course, with the export privacy trim applied. `file` is null when
/// the trim leaves too little of the line to be a course.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFitFile {
    pub file: Option<crate::persistence::export::FitCourseFile>,
}

/// A GeoJSON `FeatureCollection` as its text.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoText {
    pub text: String,
    /// The line as one integer array, when the ask was `packed`: then `text` is empty. See
    /// [`pack_line`](crate::persistence::codec::pack_line) for the layout.
    #[serde(skip_serializing_if = "Option::is_none")]
    /// Unit: varies.
    pub packed_line: Option<Vec<i32>>,
}

/// What `geo.route`, `geo.routeLatest` and `geo.routeAttempts` are asked: one route group.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoGroupAsk {
    pub group_id: String,
}

/// What `geo.section` and `geo.sectionPasses` are asked: one section.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoSectionAsk {
    pub section_id: String,
}

/// What `geo.section` is asked: one section, and how its line comes back. With neither field the
/// reply is the GeoJSON it has always been.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoSectionLineAsk {
    pub section_id: String,
    /// Cap the line to at most this many points, first and last kept. Absent or zero keeps it
    /// whole.
    #[serde(default)]
    /// Unit: count.
    pub max_points: u32,
    /// Answer the line as `packedLine`, one integer array, in place of GeoJSON text.
    #[serde(default)]
    pub packed: bool,
}

/// What `nearby.places` is asked: the point and sport, the route followed, and how each line
/// comes back.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNearbyAsk {
    /// Unit: degree.
    pub latitude: f64,
    /// Unit: degree.
    pub longitude: f64,
    pub sport: String,
    #[serde(default)]
    pub followed_route_id: Option<String>,
    /// Cap each line to at most this many points. Absent or zero keeps the read's default.
    #[serde(default)]
    /// Unit: count.
    pub max_points: u32,
    /// Carry each line as `packedLine` in place of `encodedCoords`.
    #[serde(default)]
    pub packed: bool,
}

/// The routes and sections near a point, nearest first.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNearbyPlaces {
    pub places: Vec<crate::persistence::nearby_routes::NearbyPlace>,
}

/// What `geo.sectionVersion` is asked: one stored geometry version of one section.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGeoSectionVersionAsk {
    pub section_id: String,
    /// A version number from `section.history`'s geometry versions.
    /// Unit: identifier.
    pub version: f64,
}

/// What `heatmap.tile` is asked: one tile and the base map it is painted for.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapTileAsk {
    /// Unit: index.
    pub z: u32,
    /// Unit: index.
    pub x: u32,
    /// Unit: index.
    pub y: u32,
    /// `light`, `dark` or `satellite`.
    pub base: String,
}

/// What `heatmap.tile` answers: the PNG, or `None` for a tile with no heat or
/// one the pass has not drawn yet.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapTile {
    #[serde(with = "crate::remote::bytes::option")]
    pub png: Option<Vec<u8>>,
}

/// What `heatmap.progress` answers: the tiles the pass has drawn of the tiles
/// it owes, both 0 while no pass runs.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapProgress {
    /// Unit: count.
    pub processed: u32,
    /// Unit: count.
    pub total: u32,
}

/// What `heatmap.underPoint` is asked: the point clicked and the whole zoom
/// the page's camera is at.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapUnderPointAsk {
    /// Unit: degree.
    pub latitude: f64,
    /// Unit: degree.
    pub longitude: f64,
    /// Unit: index.
    pub zoom: u32,
}

/// What a method that reads one activity is asked.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityAsk {
    pub id: String,
}

/// What the route and section export methods are asked: the route or section, and the sport its
/// line is written under, as the phone's own screen passes it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCourseAsk {
    pub id: String,
    #[serde(default)]
    pub sport: Option<String>,
}

/// What `activity.streams` is asked: the activity and the series the chart
/// draws, in any order.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStreamsAsk {
    pub id: String,
    pub types: Vec<String>,
    /// Answer each series but the track in the store's quantised encoding, which
    /// records its sample count and scale, instead of as float runs. Protocol 4.
    #[serde(default)]
    pub packed: bool,
}

/// What `activity.range` is asked: the activity and an inclusive pair of sample indices.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRangeAsk {
    pub id: String,
    pub from: u32,
    pub to: u32,
}

/// What `activity.range` answers: the figures of the part, or none when the
/// activity has no samples there.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityRange {
    pub range: Option<crate::persistence::fitness::activity_range::FfiActivityRange>,
}

/// What `activity.record` answers: the stored body typed as the detail screen
/// reads it, or none when nothing is stored.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityRecord {
    pub record: Option<crate::FfiActivityRecord>,
}

/// What `activity.neighbours` answers: the activities either side of the one
/// asked, in the feed's order. Each is none at an end of the feed, and both
/// are none for an activity the library does not hold.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityNeighbours {
    /// The row above it in the feed, which is the next newer activity.
    pub newer: Option<String>,
    /// The row below it in the feed, which is the next older activity.
    pub older: Option<String>,
}

/// What `activity.intervals` answers: the laps, or none when the body was
/// never fetched or will not parse.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityIntervals {
    pub intervals: Option<crate::persistence::intervals::FfiActivityIntervals>,
}

/// What `activity.sections` answers: the visible custom sections that name
/// the activity.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivitySections {
    pub sections: Vec<crate::FfiSection>,
}

/// What `route.detail` and `route.attempts` are asked about, and what
/// `route.attempts` narrows by: the route, the activity being viewed and a sport.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRouteAttemptsAsk {
    pub id: String,
    #[serde(default)]
    pub current_activity_id: Option<String>,
    #[serde(default)]
    pub sport_type_filter: Option<String>,
}

/// What `route.performance` and `section.performance` are asked: the route or
/// section, how many days back the range reaches and where it ends, the sport
/// and the activity to mark.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPerformanceAsk {
    pub id: String,
    /// Unit: day.
    pub time_range_days: u32,
    /// Where the range ends, epoch seconds on the activity dates' wall clock,
    /// inclusive. Absent, the range ends now. A float so TypeScript reads a
    /// number, and whole seconds stay exact to 2^53.
    /// Unit: epoch_second.
    #[serde(default)]
    pub time_range_end: Option<f64>,
    #[serde(default)]
    pub sport_filter: Option<String>,
    #[serde(default)]
    pub highlight_activity_id: Option<String>,
}

/// One lap a series read is asked for.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSeriesLap {
    pub activity_id: String,
    /// Unit: index.
    pub start_index: u32,
}

/// What `section.series` and `route.series` are asked: the section or route,
/// the sport its laps are read under, the laps (at most ten) and the streams
/// to read for each. A route's attempt is the lap at start index 0.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSeriesAsk {
    pub id: String,
    #[serde(default)]
    pub sport_type: Option<String>,
    pub laps: Vec<FfiLinkSeriesLap>,
    pub series: Vec<crate::FfiLapSeriesKind>,
}

/// What `section.standing` is asked: the section, how many days back the
/// trend and the attempts reach and where they end, the sport, and how many recent attempts to
/// return (at most one page).
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionStandingAsk {
    pub id: String,
    /// Unit: day.
    pub time_range_days: u32,
    /// Where the range ends, epoch seconds on the activity dates' wall clock,
    /// inclusive. Absent, the range ends now. A float so TypeScript reads a
    /// number, and whole seconds stay exact to 2^53.
    /// Unit: epoch_second.
    #[serde(default)]
    pub time_range_end: Option<f64>,
    #[serde(default)]
    pub sport_filter: Option<String>,
    /// Unit: count.
    #[serde(default)]
    pub recent_limit: Option<u32>,
}

/// One attempt on a section: the activity, when it was ridden, its time and
/// which way it ran.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionAttempt {
    pub activity_id: String,
    pub activity_name: String,
    /// Unix seconds.
    pub date: crate::WholeNumber,
    /// Unit: second.
    pub time_secs: f64,
    /// Metres per second.
    /// Unit: metre_per_second.
    pub speed: f64,
    /// "same" or "reverse".
    pub direction: String,
}

/// The quickest attempt in each direction over the range.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionBests {
    pub forward: Option<FfiLinkSectionBest>,
    pub reverse: Option<FfiLinkSectionBest>,
}

/// A best time with the activity and date that set it. `is_record` is the
/// section's record: the best over the whole included history.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionBest {
    pub activity_id: String,
    pub activity_name: String,
    /// Unix seconds.
    pub date: crate::WholeNumber,
    /// Unit: second.
    pub time_secs: f64,
    pub is_record: bool,
}

/// How one direction's counted attempts in the window have moved: how many,
/// their mean time, and the trend curve's first and last times.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionDirectionTrend {
    /// Unit: count.
    pub count: u32,
    /// Unit: second.
    pub avg_time_secs: Option<f64>,
    /// The trend curve's time at the window's first attempt.
    /// Unit: second.
    pub trend_start_secs: Option<f64>,
    /// The trend curve's time at the window's last attempt.
    /// Unit: second.
    pub trend_end_secs: Option<f64>,
}

/// The trend of each direction over the window.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionTrend {
    /// Unit: day.
    pub window_days: u32,
    pub forward: Option<FfiLinkSectionDirectionTrend>,
    pub reverse: Option<FfiLinkSectionDirectionTrend>,
}

/// What `section.standing` answers: where one section stands, in a few
/// kilobytes.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionStanding {
    pub id: String,
    pub name: Option<String>,
    /// The sport the answer is for.
    pub sport_type: Option<String>,
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: metre.
    pub elevation_gain_m: Option<f64>,
    /// Counted traversals over the whole record, whatever the window.
    /// Unit: count.
    pub traversal_count: u32,
    pub best: FfiLinkSectionBests,
    /// Attempts inside the window, newest first, at most one page.
    pub recent: Vec<FfiLinkSectionAttempt>,
    pub trend: FfiLinkSectionTrend,
}

/// What `route.standing` answers: where one route stands, in a few kilobytes.
/// `attempts` counts the outings the best and the trend are read over; `recent`
/// holds the newest of them, one by default.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRouteStanding {
    pub id: String,
    pub name: Option<String>,
    /// The sport the answer is for.
    pub sport_type: Option<String>,
    /// The representative activity's distance.
    /// Unit: metre.
    pub distance_meters: Option<f64>,
    /// Outings over the window.
    /// Unit: count.
    pub attempts: u32,
    pub best: FfiLinkSectionBests,
    /// Attempts inside the window, newest first, at most `recent_limit`.
    pub recent: Vec<FfiLinkSectionAttempt>,
    pub trend: FfiLinkSectionTrend,
}

/// A section an activity ran, with its time and whether it is the record.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPreviewSection {
    pub id: String,
    pub name: String,
    /// "same" or "reverse".
    pub direction: String,
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: second.
    pub lap_time_secs: f64,
    pub is_record: bool,
}

/// The route an activity belongs to and where it ranks by moving time among
/// the route's outings, 1 the quickest.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPreviewRoute {
    pub id: String,
    pub name: Option<String>,
    /// Unit: index.
    pub rank: u32,
    /// Unit: count.
    pub attempts: u32,
    /// Whether the athlete has left this activity out of the route.
    pub excluded: bool,
}

/// What `activity.preview` answers: enough of one activity to draw a hover
/// card, in one read.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityPreview {
    pub id: String,
    pub name: String,
    pub sport_type: String,
    /// Unix seconds.
    pub date: crate::WholeNumber,
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: second.
    pub moving_time_secs: f64,
    /// Unit: metre.
    pub elevation_gain_m: f64,
    /// Unit: beat_per_minute.
    pub avg_hr: Option<u16>,
    /// Unit: watt.
    pub avg_power: Option<u16>,
    /// Unit: tss.
    pub training_load: Option<f64>,
    /// The stored track thinned to at most `PREVIEW_TRACK_POINTS` points, in
    /// the engine's track encoding. Empty without a track.
    /// Whether the GPX export has a track to write.
    pub has_gps_track: bool,
    /// Whether the FIT export has timed samples to write.
    pub has_samples: bool,
    #[serde(with = "crate::remote::bytes")]
    pub track: Vec<u8>,
    /// Elevation along the track, at most `PREVIEW_PROFILE_POINTS` values.
    /// Empty when the track carries none.
    /// Unit: metre.
    pub profile: Vec<f64>,
    pub sections: Vec<FfiLinkPreviewSection>,
    pub route: Option<FfiLinkPreviewRoute>,
}

/// What `section.excluded` answers: the activities whose every traversal of
/// the section is excluded.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionExcluded {
    pub activity_ids: Vec<String>,
}

/// What `section.history` answers: the change ledger, oldest first, the
/// stored geometry versions with the pinned one flagged, and the names of the
/// activities the ledger's chips draw, so the page asks once.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionHistory {
    pub history: Vec<crate::FfiSectionHistoryEvent>,
    pub geometry_versions: Vec<crate::FfiSectionGeometryVersion>,
    /// Unit: identifier.
    pub pinned_version: Option<f64>,
    pub names: Vec<crate::FfiActivityName>,
}

/// What `section.extensionTrack` answers: the activity the section is cut from, that
/// activity's whole stored track, and the inclusive indices where the section's line runs on it.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionExtension {
    pub activity_id: String,
    #[serde(with = "crate::remote::bytes")]
    pub encoded_track: Vec<u8>,
    /// Unit: index.
    pub section_start_idx: u32,
    /// Unit: index.
    pub section_end_idx: u32,
}

/// How many activities of one ledger row get a name. The history panel draws
/// this many chips per row, so the names it is never going to draw are not read.
const LEDGER_CHIPS_PER_ROW: usize = 3;

/// What `section.rename` is asked: the section and its new name, where an
/// empty name clears it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionRenameAsk {
    pub id: String,
    pub name: String,
}

/// What `section.removeName` is asked: the name to take back, by its intent id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNameRemoveAsk {
    pub intent_id: String,
}

/// What `sections.names` answers: every name given to ground. A name whose
/// section is not visible carries no section id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNamedCorridors {
    pub names: Vec<crate::FfiNamedCorridor>,
}

/// What a method that edits one section is asked.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionAsk {
    pub id: String,
}

/// What `section.unaccept` and `section.acceptMany` are asked: the sections to
/// hand back to detection, or to accept.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionIdsAsk {
    pub ids: Vec<String>,
}

/// What `section.setEnabledMany` is asked: the sections and whether they are
/// all shown or all hidden. The write is one change: every id takes the choice
/// or none does.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionIdsEnabledAsk {
    pub ids: Vec<String>,
    pub enabled: bool,
}

/// What `section.acceptAll` and `section.acceptMany` answer: the sections the
/// call accepted, which are the ones `section.unaccept` takes back.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionsAccepted {
    pub ok: bool,
    pub ids: Vec<String>,
}

/// What `section.setLift` is asked: the section and whether it is a lift.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionLiftAsk {
    pub id: String,
    pub is_lift: bool,
}

/// What the exclude and include methods are asked: the section or route and
/// the activity.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExcludeAsk {
    pub id: String,
    pub activity_id: String,
}

/// What `section.excludeLap` and `section.includeLap` are asked: the
/// traversal, addressed by the activity and its start index.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLapAsk {
    pub id: String,
    pub activity_id: String,
    /// Unit: index.
    pub start_index: u32,
}

/// The edits `section.editBounds` makes to a section's line.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLinkBoundsEdit {
    /// Cut the line to `startIndex..=endIndex` of itself.
    Trim,
    /// Put back the line the section had before its first edit.
    Reset,
    /// Take `startIndex..=endIndex` of an activity's track as the line.
    Expand,
    /// Take the stretch of an activity's track that runs the line as the line.
    SetReference,
    /// Put back the line the section had before its reference was set.
    ResetReference,
    /// Put a stored geometry version back as the line.
    Revert,
}

/// What `section.editBounds` is asked: the section, the edit and the
/// parameters that edit reads. `trim` reads both indices, `expand` reads the
/// activity and both indices, `setReference` the activity and `revert` the
/// version. Any other parameter is ignored, and one the edit needs and the
/// ask lacks is refused.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionBoundsAsk {
    pub id: String,
    pub edit: FfiLinkBoundsEdit,
    #[serde(default)]
    pub activity_id: Option<String>,
    /// Unit: index.
    #[serde(default)]
    pub start_index: Option<u32>,
    /// Unit: index.
    #[serde(default)]
    pub end_index: Option<u32>,
    /// Unit: identifier.
    #[serde(default)]
    pub version: Option<f64>,
}

/// What a section edit that can take rides out of the section answers: it was
/// made, and the rides it left out. The rides stay in the library.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionEdited {
    pub ok: bool,
    pub departed: Vec<crate::FfiDepartedRide>,
}

/// What `section.boundsPreview` answers: the distance and grade the section
/// would store after the same `trim` or `expand`, read from the line the edit
/// would write, and the laps the edit re-cuts against it. The grade is null
/// when the line carries no altitude.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkBoundsPreview {
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: percent.
    pub avg_grade_percent: Option<f64>,
    /// Unit: count.
    pub laps_remeasured: u32,
}

/// What `section.create` is asked: the stored activity whose track is cut,
/// the inclusive index range and the sport, with an optional name.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionCreateAsk {
    pub activity_id: String,
    /// Unit: index.
    pub start_index: u32,
    /// Unit: index.
    pub end_index: u32,
    pub sport: String,
    #[serde(default)]
    pub name: Option<String>,
}

/// What `section.create` answers: the section it made.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionCreated {
    pub section_id: String,
}

/// What `section.mergePreview` and `section.merge` are asked: the section kept
/// and the one merged into it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMergeAsk {
    pub primary_id: String,
    pub secondary_id: String,
}

/// What `section.mergePreview` answers: the rides a merge would leave out of
/// the kept section, and the laps it measures on the kept line for the rides
/// it takes in.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMergePreview {
    pub dropped: Vec<crate::FfiMergeDropped>,
    /// Unit: count.
    pub laps_remeasured: u32,
}

/// What `route.resetReference` is asked: the route.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRouteAsk {
    pub id: String,
}

/// What `route.rename` is asked: the route and its new name, where an empty
/// name clears it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRouteRenameAsk {
    pub id: String,
    pub name: String,
}

/// What `heatmap.setHidden` is asked: the activity and whether the heatmap
/// leaves it out.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapHiddenAsk {
    pub activity_id: String,
    pub hidden: bool,
}

/// What `heatmap.setHiddenMany` is asked: the activities and whether the
/// heatmap leaves them all out. The write is one change: every id takes the
/// choice or none does.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapHiddenManyAsk {
    pub activity_ids: Vec<String>,
    pub hidden: bool,
}

/// What `activity.readyMany` is asked: the activities to fetch again.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkReadyManyAsk {
    pub activity_ids: Vec<String>,
}

/// What `detection.setEnabled` is asked: whether route matching is on.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionEnabledAsk {
    pub enabled: bool,
}

/// The two numbers route grouping is matched by, as the phone's grouping
/// preview sets them: how much of a route has to match, in percent, and how
/// far apart the two ends may be, in metres.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrictness {
    /// Unit: percent.
    pub min_match_pct: f64,
    /// Unit: metre.
    pub endpoint_threshold: f64,
}

/// What `detection.settings` answers: the switch, the match strictness and the
/// section config, each as the engine reads it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionSettings {
    pub enabled: bool,
    pub strictness: FfiLinkStrictness,
    pub section_config: crate::FfiSectionConfig,
}

/// What `detection.previewAreas` is asked: how many riding areas to rank.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewAreasAsk {
    /// Unit: count.
    pub limit: u32,
}

/// What `detection.previewAreas` answers: the ranked riding areas, most visited first.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewAreas {
    pub areas: Vec<crate::persistence::sections::preview::PreviewCentre>,
}

/// What `detection.previewCurrent` is asked: a point inside the riding area.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewPointAsk {
    /// Unit: degree.
    pub lat: f64,
    /// Unit: degree.
    pub lng: f64,
}

/// One section of a preview, with its line packed as `geo.section`'s `packed` form packs it.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewSection {
    pub id: String,
    /// The live section this one was paired with, when it was paired.
    pub live_id: Option<String>,
    /// "unchanged" | "changed" | "new" | "gone"
    pub status: String,
    pub name: Option<String>,
    /// The line as one integer array, capped to [`PREVIEW_LINE_POINTS`] points.
    /// Unit: varies.
    pub packed_line: Vec<i32>,
    /// Unit: count.
    pub visits: u32,
    /// Unit: metre.
    pub distance_m: f64,
    /// Unit: metre.
    pub elevation_gain_m: Option<f64>,
    /// Unit: percent.
    pub avg_grade_percent: Option<f64>,
    pub pinned: bool,
}

/// What `detection.previewCurrent` answers: the live catalogue of the area, none when no activity
/// covers the point.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewCurrent {
    pub sections: Option<Vec<FfiLinkDetectionPreviewSection>>,
}

/// What `detection.previewStart` is asked: the point, and the five numbers the run overlays on
/// the live section config. Nothing is stored.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewStartAsk {
    /// Unit: degree.
    pub lat: f64,
    /// Unit: degree.
    pub lng: f64,
    pub config: crate::FfiSectionConfig,
}

/// What `detection.previewStart` answers: the start's verdict as a word, and when a failed
/// component may be asked again.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewStarted {
    /// "started" | "busy" | "held" | "notReady" | "notConfigured" | "notOwed" | "failed" | "offline"
    pub outcome: String,
    /// Unit: epoch_millisecond.
    pub retry_at_ms: Option<f64>,
}

/// What `detection.previewProgress` answers: where the run stands.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewProgress {
    /// "idle" | "running" | "complete" | "cancelled" | "failed" | "refused"
    pub state: String,
    pub phase: String,
    /// Unit: count.
    pub completed: u32,
    /// Unit: count.
    pub total: u32,
    /// Unit: percent.
    pub percent: u32,
}

/// How a proposed catalogue compares with the live one.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewCounts {
    /// Unit: count.
    pub current: u32,
    /// Unit: count.
    pub proposed: u32,
    /// Unit: count.
    pub unchanged: u32,
    /// Unit: count.
    pub changed: u32,
    /// Unit: count.
    pub new: u32,
    /// Unit: count.
    pub gone: u32,
}

/// One finished preview run.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewPayload {
    pub pool: crate::FfiPreviewPool,
    /// Unit: millisecond.
    pub elapsed_ms: f64,
    pub config: crate::FfiSectionConfig,
    pub counts: FfiLinkDetectionPreviewCounts,
    pub sections: Vec<FfiLinkDetectionPreviewSection>,
}

/// What `detection.previewTake` answers: the run's payload the first time, none after.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewTaken {
    pub payload: Option<FfiLinkDetectionPreviewPayload>,
}

/// What `detection.previewCancel` answers: whether a run was there to be asked to stop.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDetectionPreviewCancelled {
    pub cancelled: bool,
}

/// What `detection.groupingPreview` is asked: the strictness to group the library at.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGroupingPreviewAsk {
    pub strictness: FfiLinkStrictness,
}

/// What `detection.groupingPreview` answers: how the run ended and, when it grouped, the groups
/// and how today's routes spread over them.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGroupingPreview {
    /// "grouped" | "cancelled" | "refused"
    pub outcome: String,
    pub groups: Vec<crate::objects::preview::FfiRouteGroupPreview>,
    pub spreads: Vec<crate::persistence::route_grouping_preview::RouteSpread>,
}

/// What `strength.screen` is asked: the phone's wall clock in seconds and the span
/// of days the period reads, as the strength tab picks it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthAsk {
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
    /// Unit: day.
    pub period_days: u32,
}

/// What `strength.exercise` is asked: the exercise category.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseAsk {
    /// Unit: identifier.
    pub exercise_category: u16,
}

/// What `strength.muscle` is asked: one activity and the muscle the diagram
/// was tapped on.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMuscleAsk {
    pub activity_id: String,
    pub muscle_slug: String,
}

/// What `recordings.list` is asked: nothing, the library is the signed-in
/// athlete's.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRecordingsAsk {}

/// What `recordings.get` is asked: the recording's id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRecordingAsk {
    pub id: String,
}

/// What `recordings.list` answers: the rows the signed-in athlete may see, newest first.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRecordingsAnswer {
    pub recordings: Vec<crate::persistence::recordings::FfiRecordingEntry>,
}

/// What `recordings.get` answers: the row, or `None` when it is absent or held by
/// another athlete, as the phone's own read answers `null`.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRecordingAnswer {
    pub recording: Option<crate::persistence::recordings::FfiRecordingEntry>,
}

/// What `strength.picker` is asked: the picker's filters and typed query, the
/// exercise just done whose usual followers lead, and the phone's wall clock in
/// seconds, as the phone's exercise picker asks.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPickerAsk {
    #[serde(default)]
    pub equipment: Vec<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub muscle: Option<String>,
    #[serde(default)]
    pub query: String,
    /// Unit: identifier.
    #[serde(default)]
    pub after_category: Option<u16>,
    /// Unit: identifier.
    #[serde(default)]
    pub after_name: Option<u16>,
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
}

/// What `strength.lastTime` is asked: one exercise and the phone's wall clock
/// in seconds.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLastTimeAsk {
    /// Unit: identifier.
    pub category: u16,
    /// Unit: identifier.
    #[serde(default)]
    pub name: Option<u16>,
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
}

/// What `strength.groups` is asked: the phone's wall clock in seconds.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGroupsAsk {
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
}

/// What `strength.workout` and the workout writes that name one are asked.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutAsk {
    pub id: String,
}

/// What `strength.live` answers: the session being recorded and what the focus
/// view shows of it, both `None` when no session is live.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLiveAnswer {
    pub session: Option<crate::FfiLiveStrengthSession>,
    pub focus: Option<crate::FfiFocusState>,
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    /// Each session exercise's volume over its done sets (weight times repetitions), in the
    /// athlete's unit and in the session's order. Empty when no session is live.
    /// Unit: varies.
    pub exercise_volumes: Vec<f64>,
}

/// What `strength.liveEdit` is asked: the one change the phone's own recorder
/// makes, in the athlete's unit.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLiveEditAsk {
    pub edit: crate::FfiLiveEdit,
}

/// What `strength.correctSets` is asked: the sets of one watch-recorded session
/// to take one exercise, the name absent for an exercise with none.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCorrectSetsAsk {
    pub activity_id: String,
    /// The `set_order` of each set to change.
    /// Unit: identifier.
    pub set_orders: Vec<u32>,
    /// Unit: identifier.
    pub category: u16,
    /// Unit: identifier.
    #[serde(default)]
    pub name: Option<u16>,
}

/// What `strength.revertSets` is asked: the sets of one watch-recorded session
/// to put back to the exercise the watch wrote.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRevertSetsAsk {
    pub activity_id: String,
    /// The `set_order` of each set to put back.
    /// Unit: identifier.
    pub set_orders: Vec<u32>,
}

/// What `strength.renameWorkout` is asked: the workout and its new name.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutRenameAsk {
    pub id: String,
    pub name: String,
}

/// One set of a workout as the builder holds it: what the athlete means to
/// do, with the optional side and warm-up behind the set's "more".
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDraftSet {
    /// Unit: count.
    #[serde(default)]
    pub reps: Option<u32>,
    /// In the athlete's weight unit, which the answer that carries the set names.
    /// Unit: varies.
    #[serde(default)]
    pub weight: Option<f64>,
    /// Unit: second.
    #[serde(default)]
    pub duration_secs: Option<f64>,
    #[serde(default)]
    pub side: Option<String>,
    #[serde(default)]
    pub warm_up: bool,
}

/// One exercise of a workout: the FIT category and name pair, the group it is
/// done with, the rest after it and its sets.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDraftExercise {
    /// Unit: identifier.
    pub category: u16,
    /// Unit: identifier.
    #[serde(default)]
    pub name: Option<u16>,
    /// Unit: identifier.
    #[serde(default)]
    pub group_no: Option<u32>,
    /// Unit: second.
    #[serde(default)]
    pub rest_secs: Option<u32>,
    #[serde(default)]
    pub sets: Vec<FfiLinkDraftSet>,
}

/// The rest planned after a group of exercises.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDraftGroup {
    /// Unit: identifier.
    pub group_no: u32,
    /// Unit: second.
    #[serde(default)]
    pub rest_secs: Option<u32>,
}

/// What `strength.saveWorkout` is asked: the workout the builder holds. With an
/// `id` it replaces that saved workout.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSaveWorkoutAsk {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub exercises: Vec<FfiLinkDraftExercise>,
    #[serde(default)]
    pub groups: Vec<FfiLinkDraftGroup>,
}

/// What `strength.restoreWorkout` is asked: a deleted workout as it was read
/// before the delete, to be put back under its id with its times.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRestoreWorkoutAsk {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub exercises: Vec<FfiLinkDraftExercise>,
    #[serde(default)]
    pub groups: Vec<FfiLinkDraftGroup>,
    /// Unit: epoch_second.
    pub created_at: f64,
    /// Unit: epoch_second.
    #[serde(default)]
    pub last_used_at: Option<f64>,
}

/// What `strength.saveWorkout` answers: the workout's id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutSaved {
    pub id: String,
}

/// An exercise as the latest session that did it left it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLastTime {
    /// Whole days from that session to now.
    /// Unit: day.
    pub days_ago: u32,
    pub sets: Vec<FfiLinkDraftSet>,
}

/// What `strength.lastTime` answers: `None` for an exercise never done.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLastTimeAnswer {
    /// The athlete's weight unit as a symbol, `kg` or `lb`, which the sets' weights are in.
    pub weight_symbol: String,
    pub last_time: Option<FfiLinkLastTime>,
}

/// Sessions that did the same exercises, with the sets a new session of them
/// starts from.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthGroup {
    pub signature: String,
    /// Unit: count.
    pub times: u32,
    /// The day of the latest session of the group, in wall-clock seconds.
    /// Unit: epoch_second.
    pub last_done: f64,
    pub latest_activity_id: String,
    pub muscles: Vec<crate::FfiMuscleGroup>,
    pub equipment: Vec<String>,
    pub exercises: Vec<FfiLinkDraftExercise>,
}

/// What `strength.groups` answers: the recent groups, newest first.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthGroups {
    /// The athlete's weight unit as a symbol, `kg` or `lb`, which the sets' weights are in.
    pub weight_symbol: String,
    pub groups: Vec<FfiLinkStrengthGroup>,
}

/// A saved workout as the list shows it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutRow {
    pub id: String,
    pub name: String,
    /// Unit: count.
    pub exercise_count: u32,
    /// Unit: count.
    pub set_count: u32,
    /// Unit: epoch_second.
    pub last_used_at: Option<f64>,
    /// Unit: epoch_second.
    pub created_at: f64,
}

/// What `strength.workouts` answers: the saved workouts, last started first.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkouts {
    pub workouts: Vec<FfiLinkWorkoutRow>,
}

/// A saved workout in full.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkout {
    pub id: String,
    pub name: String,
    pub exercises: Vec<FfiLinkDraftExercise>,
    pub groups: Vec<FfiLinkDraftGroup>,
}

/// What `strength.workout` answers: `None` when no saved workout has the id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutAnswer {
    /// The athlete's weight unit as a symbol, `kg` or `lb`, which the sets' weights are in.
    pub weight_symbol: String,
    pub workout: Option<FfiLinkWorkout>,
}

/// The best set of one session of an exercise, its weight in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkBestSet {
    /// Unit: count.
    pub repetitions: Option<u16>,
    /// Unit: varies.
    pub weight: Option<f64>,
}

/// One session of an exercise, with its heaviest set and one-rep estimate in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseSession {
    pub activity_id: String,
    pub activity_name: String,
    /// Unit: epoch_second.
    pub date: f64,
    pub best_set: FfiLinkBestSet,
    /// Unit: varies.
    pub estimated_one_rep_max: Option<f64>,
    /// Every working set of the session, in set order, weights in the athlete's unit.
    pub sets: Vec<FfiLinkSessionSet>,
    /// Weight times repetitions over the session's sets, in the athlete's unit.
    /// Unit: varies.
    pub volume: f64,
    /// Unit: count.
    pub set_count: u32,
    pub set_best_set_record: bool,
    pub set_one_rep_record: bool,
    pub set_volume_record: bool,
}

/// One working set of an exercise session, its weights in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSessionSet {
    /// Unit: identifier.
    pub set_order: u32,
    /// Unit: count.
    pub repetitions: Option<u16>,
    /// Unit: varies.
    pub weight: Option<f64>,
    /// Unit: second.
    pub duration_secs: Option<f64>,
    /// Unit: varies.
    pub estimated_one_rep_max: Option<f64>,
}

/// A best value of one exercise, in the athlete's unit, and the session it came from.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseRecord {
    pub activity_id: String,
    /// Unit: epoch_second.
    pub date: f64,
    /// Unit: varies.
    pub value: f64,
}

/// The records of one exercise: the heaviest set, the highest one-rep estimate and the session
/// with the most volume.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseRecords {
    pub best_set: Option<FfiLinkExerciseSession>,
    pub one_rep_max: Option<FfiLinkExerciseRecord>,
    pub best_volume: Option<FfiLinkExerciseRecord>,
}

/// What `strength.exercise` answers: the exercise's sessions and records, every weight in the
/// athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseDetail {
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    /// Unit: identifier.
    pub exercise_category: u16,
    pub exercise_name: String,
    pub sessions: Vec<FfiLinkExerciseSession>,
    pub records: FfiLinkExerciseRecords,
}

/// One exercise of the index, every weight in the athlete's unit. The row is the category the
/// detail opens, and its records are the detail's.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseIndexRow {
    /// Unit: identifier.
    pub exercise_category: u16,
    pub exercise_name: String,
    /// Muscle slugs the exercise works hardest.
    pub primary_muscles: Vec<String>,
    /// Muscle slugs the exercise works less.
    pub secondary_muscles: Vec<String>,
    /// Unit: count.
    pub sessions: u32,
    /// Unit: epoch_second.
    pub first_done: f64,
    /// Unit: epoch_second.
    pub last_done: f64,
    pub best_set: Option<FfiLinkExerciseSession>,
    pub one_rep_max: Option<FfiLinkExerciseRecord>,
    pub best_volume: Option<FfiLinkExerciseRecord>,
    /// The one-rep estimates of the latest sessions that have one, at most eight, oldest first.
    pub recent_one_rep_max: Vec<FfiLinkExerciseRecord>,
}

/// What `strength.exercises` answers: every exercise ever done, latest first, with every weight
/// in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseIndex {
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    pub exercises: Vec<FfiLinkExerciseIndexRow>,
}

/// One exercise under a muscle on the strength screen, its volume in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseSummary {
    pub exercise_name: String,
    /// Unit: identifier.
    pub exercise_category: u16,
    /// Unit: count.
    pub total_sets: f64,
    /// Unit: count.
    pub total_reps: f64,
    /// Weight times repetitions, summed.
    /// Unit: varies.
    pub volume: f64,
    /// Unit: count.
    pub activity_count: u32,
    pub is_primary: bool,
}

/// One muscle's exercises over the period.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMuscleExercises {
    pub muscle_slug: String,
    pub exercises: Vec<FfiLinkExerciseSummary>,
}

/// What `strength.picker` answers: the picker's list and filter vocabulary, with the athlete's
/// weight unit the builder's weight field is in.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExercisePicker {
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    pub rows: Vec<crate::FfiExercisePickerRow>,
    pub equipment: Vec<String>,
    pub muscles: Vec<crate::FfiPickerMuscle>,
}

/// One muscle's volume over a period, in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMuscleVolume {
    pub slug: String,
    /// Unit: count.
    pub primary_sets: u32,
    /// Unit: count.
    pub secondary_sets: u32,
    /// Unit: count.
    pub weighted_sets: f64,
    /// Unit: count.
    pub total_reps: f64,
    /// Weight times repetitions with secondary work at half.
    /// Unit: varies.
    pub volume: f64,
    pub exercise_names: Vec<String>,
    /// Unit: code.
    pub shade: u8,
}

/// The strength summary of one period, muscle volumes in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthSummary {
    /// Unit: epoch_second.
    pub start_ts: f64,
    pub muscle_volumes: Vec<FfiLinkMuscleVolume>,
    /// Unit: count.
    pub activity_count: u32,
    /// Unit: count.
    pub total_sets: u32,
    pub balance: Vec<crate::FfiStrengthBalancePair>,
    /// Unit: count.
    pub max_weighted_sets: f64,
    /// Unit: count.
    pub shade_ceilings: Vec<f64>,
}

/// What `strength.screen` answers: the strength read, with each exercise's volume in the
/// athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthScreen {
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    pub summary: FfiLinkStrengthSummary,
    pub weekly: Vec<FfiLinkStrengthSummary>,
    pub progressions: Vec<crate::FfiStrengthProgression>,
    pub exercises: Vec<FfiLinkMuscleExercises>,
    /// Unit: count.
    pub owed_count: u32,
}

/// The trailing weeks the strength tab draws, which the page asks for.
pub const STRENGTH_WEEKS: u32 = 4;

/// What `views.save` is asked: a name and the address of the page to keep
/// under it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkViewSaveAsk {
    pub name: String,
    /// The page's address, which starts `#/`.
    pub address: String,
}

/// What `views.rename` is asked: the view and its new name.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkViewRenameAsk {
    pub id: String,
    pub name: String,
}

/// What `views.reorder` is asked: the id of every view, in the order wanted.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkViewReorderAsk {
    /// Unit: identifier.
    pub ids: Vec<String>,
}

/// What `views.remove` is asked: the view to take out.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkViewRemoveAsk {
    pub id: String,
}

/// What `views.list` answers: every saved view, in the athlete's order.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkViewList {
    pub views: Vec<crate::persistence::saved_views::SavedView>,
}

/// What a write answers once it is made.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWriteDone {
    pub ok: bool,
}

/// Which archive `export.begin` writes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLinkExportForm {
    /// The sealed objects a backup carrier holds. The phone seals them, and the
    /// keys never leave it.
    Encrypted,
    /// Open files: the record as JSON and each ride as a FIT file. The phone
    /// unseals them, so the page holds no key.
    Decrypted,
    /// A zip of one GPX file a ride that has a track, shortened by the export
    /// privacy trim.
    Gpx,
    /// A zip of one FIT file a ride that has samples, shortened by the same trim.
    Fit,
    /// One CSV of the activity list: a row an activity, the stored summary
    /// figures in base units.
    Table,
}

/// What `export.begin` is asked: which rides the library export carries and
/// in which form.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FfiLinkExportBeginAsk {
    /// Keep the rides that start at this Unix time or later; the record and the
    /// library tables are written whole whatever this says.
    /// Unit: second.
    pub since: Option<f64>,
    /// Keep the rides that start at this Unix time or earlier; the record and the
    /// library tables are written whole whatever this says.
    /// Unit: second.
    pub until: Option<f64>,
    /// Which archive to write.
    pub form: FfiLinkExportForm,
    /// Keep the rides in these sport families, named as the activity feed
    /// groups them (`Ride`, `Winter`, `Run`, `Water`, `Foot`, `Strength`,
    /// `Other`). Absent or empty keeps every sport. With `keys`, a ride must
    /// be in both. The record and the library tables are written whole.
    pub sports: Option<Vec<String>>,
    /// Keep the rides with these activity keys. Absent or empty keeps every
    /// ride. At most 5000 keys; a longer list is refused.
    pub keys: Option<Vec<String>>,
}

/// What `export.estimate` answers for the options an `export.begin` would take.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportEstimate {
    /// The rides the export would keep.
    /// Unit: count.
    pub rides: u32,
    /// An upper estimate of the bytes the kept rides' entries take: the size of
    /// their stored rows and kept originals with a margin for the files built
    /// from them. The record and the library tables are not in it.
    /// Unit: byte.
    pub bytes: f64,
}

/// What `export.begin` answers: the id of the spool the export is written to.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportBegun {
    pub export_id: String,
}

/// What `export.status` and `export.done` are asked: which export.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportRef {
    pub export_id: String,
}

/// What `export.status` answers. `state` is `building`, `ready` or `failed`.
/// `bytes` is the archive's length once it is ready and what is written so far
/// before, and `sha256` is the lowercase hex digest of the ready archive.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportStatus {
    pub state: String,
    /// Bytes, a whole number below 2^53.
    /// Unit: byte.
    pub bytes: f64,
    /// Unit: count.
    pub rides: u32,
    /// Unit: count.
    pub rides_done: u32,
    pub sha256: Option<String>,
    /// Why a failed export failed.
    pub error: Option<String>,
    /// Rides whose kept original failed its check, so the archive carries the
    /// FIT built from their rows and no original. Known once the export is ready.
    pub unreadable_originals: Vec<crate::persistence::library_export::UnreadableOriginal>,
}

/// What `export.read` is asked: a range of the finished archive.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportReadAsk {
    pub export_id: String,
    /// Bytes from the start of the archive, a whole number below 2^53.
    /// Unit: byte.
    pub offset: f64,
    /// At most 1 MiB, a whole number.
    /// Unit: byte.
    pub length: f64,
}

/// What `export.read` answers: not JSON. The reply is binary frames carrying
/// the bytes of the range under [`FRAME_RAW`], and a failure is a text reply
/// with an `error`. The record names the one field that describes the frames.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExportBytes {
    /// Unit: byte.
    pub length: f64,
}

/// What `import.begin` is asked: the archive the page will send, by name,
/// size and the SHA-256 of its bytes in lowercase hex.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportBeginAsk {
    pub name: String,
    /// Bytes, a whole number below 2^53.
    /// Unit: byte.
    pub size: f64,
    pub sha256: String,
}

/// What `import.begin` answers: the id the binary frames carry, and how many
/// bytes of this archive the phone already holds, so a page whose link dropped
/// sends only the rest.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportBegun {
    /// Unit: identifier.
    pub import_id: u32,
    /// Bytes, a whole number below 2^53.
    /// Unit: byte.
    pub offset: f64,
}

/// What `import.check` is asked: the SHA-256 of each file the page holds, in
/// lowercase hex.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportCheckAsk {
    /// At most 1000 digests.
    pub sha256s: Vec<String>,
}

/// One digest `import.check` was asked about.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportKnown {
    pub sha256: String,
    /// Whether the phone holds this file, so the page need not send it.
    pub held: bool,
    /// The row the file was read into, when it is held as a ride.
    pub activity_id: Option<String>,
}

/// What `import.check` answers: one entry per digest asked, in the order asked.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportChecked {
    pub files: Vec<FfiLinkImportKnown>,
}

/// What `import.commit`, `import.confirm`, `import.cancel` and `import.status`
/// are asked: which import, by the id `import.begin` answered.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportRef {
    /// Unit: identifier.
    pub import_id: u32,
}

/// What `import.commit` answers once the archive is whole and its scan has
/// begun. The scan and the job that stores it are named by the import id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportCommitted {
    /// Unit: identifier.
    pub job_id: u32,
}

/// What `import.preview` is asked: which import, and which page of which
/// class of its entries.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportPreviewAsk {
    /// Unit: identifier.
    pub import_id: u32,
    pub kind: crate::ffi_types::FfiImportClass,
    /// Unit: count.
    pub offset: u32,
    /// At most 500.
    /// Unit: count.
    pub limit: u32,
}

/// What `import.preview` answers: the scan's totals by class and one page of
/// one class, as the app's own preview reads them. `preview` is null until the
/// import has been scanned.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportPreview {
    pub preview: Option<crate::ffi_types::FfiImportPreview>,
}

/// A file the import job could not make a ride of.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportFailure {
    pub name: String,
    pub key: Option<String>,
    pub reason: String,
}

/// One ride an import stored, as the result table draws it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportRow {
    pub key: String,
    pub name: String,
    pub sport_type: String,
    /// Unix seconds.
    pub date: crate::WholeNumber,
    /// `stored`, or `duplicate` for a ride stored although more than one row
    /// could be it.
    pub outcome: String,
}

/// What `import.status` answers: where one import stands and what its job has
/// walked. `state` is `idle` for an id the phone does not hold, `receiving`
/// while its bytes arrive, `scanning`, `scanned` once its preview can be read,
/// then `running`, `done` or `stopped` once the athlete confirmed it. A stopped
/// import says why in `stopped`: `cancelled`, `unreadable` or `unstorable`.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkImportStatus {
    pub state: String,
    pub stopped: Option<String>,
    pub detail: Option<String>,
    /// Unit: count.
    pub seen: u32,
    /// Unit: count.
    pub stored: u32,
    /// Unit: count.
    pub already_stored: u32,
    /// Unit: count.
    pub failed: u32,
    /// Unit: count.
    pub other_format: u32,
    /// Unit: count.
    pub skipped: u32,
    /// Files stored as a row of their own although more than one row could be
    /// their ride. Unit: count.
    #[serde(default)]
    pub ambiguous: u32,
    pub current: Option<String>,
    pub failures: Vec<FfiLinkImportFailure>,
    /// The keys of the rows the job stored, the first few hundred.
    #[serde(default)]
    pub stored_keys: Vec<String>,
    /// The keys of the stored rows that are counted in `ambiguous`.
    #[serde(default)]
    pub ambiguous_keys: Vec<String>,
    /// The import run the job is, the id `feed.page` narrows to by
    /// `filters.importRun`. None before a scan has made one.
    #[serde(default)]
    pub run_id: Option<i64>,
    /// The first few hundred rides the job stored, newest start first, each
    /// with what a table needs to sort and draw it.
    #[serde(default)]
    pub rows: Vec<FfiLinkImportRow>,
}

/// What `fitness.screen` is asked: the spans the decoupling ride and the
/// strip's activities are read for, and the windows the calendar, the weekly
/// card and the year comparison are read over.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFitnessScreenAsk {
    /// Unit: day.
    #[serde(default)]
    pub span_days: Vec<u32>,
    pub windows: crate::FfiFitnessScreenWindows,
}

/// What `fitness.wellness` is asked: an inclusive window of `YYYY-MM-DD` days.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWellnessAsk {
    pub oldest: String,
    pub newest: String,
}

/// What `settings.thresholdHistory` is asked: an inclusive window of
/// `YYYY-MM-DD` days, either end open.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkThresholdHistoryAsk {
    #[serde(default)]
    pub oldest: Option<String>,
    #[serde(default)]
    pub newest: Option<String>,
}

/// What `insights.plannedEvents` is asked: an inclusive window of wall-clock
/// seconds, as the phone's calendar read takes it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPlannedEventsAsk {
    /// Unit: epoch_second.
    pub oldest_ts: f64,
    /// Unit: epoch_second.
    pub newest_ts: f64,
}

/// What `insights.plannedEvents` answers: the calendar events in the window,
/// oldest first.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPlannedEvents {
    pub events: Vec<crate::persistence::calendar::FfiPlannedEvent>,
}

/// What `calendar.fetchWindow` is asked: an inclusive window of local days,
/// `YYYY-MM-DD`, of at most 400 days.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCalendarFetchAsk {
    pub oldest: String,
    pub newest: String,
}

/// What `calendar.fetchWindow` answers once the window is stored: the days it
/// stored, so the page reads the calendar again over them.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCalendarFetched {
    pub oldest: String,
    pub newest: String,
}

/// What `insights.workoutSections` is asked: the sport and how many sections
/// the list holds at most.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutSectionsAsk {
    pub sport_type: String,
    /// Unit: count.
    pub limit: u32,
}

/// What `insights.workoutSections` answers: the ranked sections for the sport.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutSections {
    pub sections: Vec<crate::FfiWorkoutSection>,
}

/// What `fitness.loads` is asked: an inclusive window of wall-clock seconds.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLoadsAsk {
    /// Unit: epoch_second.
    pub start_ts: f64,
    /// Unit: epoch_second.
    pub end_ts: f64,
}

/// What `fitness.loads` answers: a load for each day with activities.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDayLoads {
    pub days: Vec<crate::FfiDayLoad>,
    /// The sum of the days' recorded loads, a day with none adding nothing.
    /// Unit: tss.
    pub total: f64,
}

impl FfiLinkDayLoads {
    /// The days with their total, summed here so the page prints one figure
    /// the engine stands behind rather than adding its own.
    pub fn of(days: Vec<crate::FfiDayLoad>) -> Self {
        let total = days.iter().filter_map(|day| day.total).sum();
        Self { days, total }
    }
}

/// The span a totals bucket covers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiTotalsBucket {
    /// Monday to Sunday.
    Week,
    Month,
    Year,
}

/// What `fitness.totals` is asked: an inclusive window of wall-clock seconds,
/// the bucket to group it in and the sport families to count. No families
/// counts them all.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkTotalsAsk {
    /// Unit: epoch_second.
    pub start_ts: f64,
    /// Unit: epoch_second.
    pub end_ts: f64,
    pub bucket: FfiTotalsBucket,
    pub sport_families: Vec<crate::FfiSportFamily>,
}

/// The five measures a totals cell, bucket total or running total carries.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiTotalsFigures {
    /// Unit: count.
    pub count: u32,
    /// Unit: second.
    pub moving_seconds: f64,
    /// Unit: metre.
    pub metres: f64,
    /// Unit: metre.
    pub climb_metres: f64,
    /// The recorded loads summed, an activity with none adding nothing.
    /// Unit: tss.
    pub load: f64,
    /// How many of `count` carry no recorded load.
    /// Unit: count.
    pub loadless_count: u32,
}

/// One sport family's figures in a bucket.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiTotalsCell {
    pub family: crate::FfiSportFamily,
    pub figures: FfiTotalsFigures,
}

/// One bucket of the series. A bucket with no activity keeps its place.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiTotalsBucketRow {
    /// The bucket's first day, `YYYY-MM-DD`.
    pub start_day: String,
    /// The bucket has not ended, so its figures are still growing.
    pub partial: bool,
    pub cells: Vec<FfiTotalsCell>,
    pub total: FfiTotalsFigures,
}

/// The running total after a day with activity.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiTotalsRunningDay {
    /// 1 for 1 January.
    /// Unit: day.
    pub day_of_year: u32,
    pub figures: FfiTotalsFigures,
}

/// A calendar year's running total over the part of it the window holds.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiTotalsYear {
    /// Unit: year.
    pub year: i32,
    pub days: Vec<FfiTotalsRunningDay>,
}

/// What `fitness.totals` answers.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkTotals {
    pub buckets: Vec<FfiTotalsBucketRow>,
    pub cumulative: Vec<FfiTotalsYear>,
    /// Whether the window's days were downloaded, so an empty chart says why.
    pub coverage: crate::RangeCoverage,
}

/// The figures `fitness.activities` packs as columns, and the ones a trend
/// pairs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiActivityColumn {
    Distance,
    MovingTime,
    Climb,
    Load,
    AverageHeartRate,
    MaxHeartRate,
    AveragePower,
    NormalisedPower,
    Intensity,
    EfficiencyFactor,
    Decoupling,
    AverageSpeed,
    Calories,
}

/// The two columns a trend runs through: `y` as a line of `x`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityColumnPair {
    pub x: FfiActivityColumn,
    pub y: FfiActivityColumn,
}

/// What `fitness.activities` is asked: an inclusive window of wall-clock
/// seconds, the sport families to read (none reads them all) and the pair of
/// columns to fit a line through.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivitiesAsk {
    /// Unit: epoch_second.
    pub start_ts: f64,
    /// Unit: epoch_second.
    pub end_ts: f64,
    #[serde(default)]
    pub sport_families: Vec<crate::FfiSportFamily>,
    #[serde(default)]
    pub pair: Option<FfiActivityColumnPair>,
}

/// The least-squares line of one column through another, and the spread of
/// the rows about it.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityColumnTrend {
    /// The change in `y` per unit of `x`.
    pub slope: f64,
    /// The line's `y` where `x` is zero.
    pub intercept: f64,
    /// The standard deviation of `y` about the line, zero for two rows.
    pub spread: f64,
    /// How many rows held both figures.
    /// Unit: count.
    pub rows: u32,
}

/// What `fitness.activities` answers: one entry per activity in each column,
/// oldest first. A figure is a run of little-endian 64-bit floats, one per
/// row, with NaN where the activity has none.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityColumns {
    pub ids: Vec<String>,
    pub names: Vec<String>,
    /// Wall-clock start, `YYYY-MM-DDTHH:MM:SS`.
    pub start_date_local: Vec<String>,
    pub sports: Vec<String>,
    /// The sport's family, lower case: `ride`, `winter`, `run`, `water`,
    /// `foot`, `strength` or `other`.
    pub families: Vec<String>,
    #[serde(with = "crate::remote::bytes")]
    pub distance: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub moving_time: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub climb: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub load: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub average_heart_rate: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub max_heart_rate: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub average_power: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub normalised_power: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub intensity: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub efficiency_factor: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub decoupling: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub average_speed: Vec<u8>,
    #[serde(with = "crate::remote::bytes")]
    pub calories: Vec<u8>,
    /// Every activity the window and families match, which is more than the
    /// rows when it passes the cap.
    /// Unit: count.
    pub matched_count: u32,
    /// Absent under two rows holding both figures, or with no spread in `x`.
    pub trend: Option<FfiActivityColumnTrend>,
}

/// What `fitness.zones` is asked: a sport, a zone kind (`power` or `hr`) and an
/// inclusive window of wall-clock seconds.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkZonesAsk {
    pub sport_type: String,
    pub zone_type: String,
    /// Unit: epoch_second.
    pub start_ts: f64,
    /// Unit: epoch_second.
    pub end_ts: f64,
}

/// What `fitness.zoneSeries` is asked: `fitness.zones`' ask and a bucket, `week`
/// (Monday to Sunday) or `month`.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkZoneSeriesAsk {
    pub sport_type: String,
    pub zone_type: String,
    /// Unit: epoch_second.
    pub start_ts: f64,
    /// Unit: epoch_second.
    pub end_ts: f64,
    pub bucket: String,
}

/// What `fitness.powerCurve` is asked: a sport and a window in days, where 0
/// is all time, ending at `end_ts` or today. A window that ended before today
/// is worked out from the rides in it, since a stored curve ends today.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPowerCurveAsk {
    pub sport: String,
    /// Unit: day.
    pub days: f64,
    /// The last second of the window, in the wall-clock epoch seconds
    /// activities are dated in; absent is today.
    /// Unit: epoch_second.
    #[serde(default)]
    pub end_ts: Option<f64>,
}

/// What `fitness.paceCurve` is asked: a sport, a window in days ending at
/// `end_ts` or today, and whether the pace is grade adjusted. A window that
/// ended before today has no grade adjusted curve.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPaceCurveAsk {
    pub sport: String,
    /// Unit: day.
    pub days: f64,
    #[serde(default)]
    pub gap: bool,
    /// The last second of the window, in the wall-clock epoch seconds
    /// activities are dated in; absent is today.
    /// Unit: epoch_second.
    #[serde(default)]
    pub end_ts: Option<f64>,
}

/// What `fitness.powerCurve` answers: the stored curve, or none when it was
/// never fetched.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPowerCurve {
    pub curve: Option<crate::persistence::curves::FfiPowerCurve>,
}

/// What `fitness.paceCurve` answers: the stored curve, or none when it was
/// never fetched.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPaceCurve {
    pub curve: Option<crate::persistence::curves::FfiPaceCurve>,
}

/// What `fitness.hrCurve` is asked: a sport, and a window in days ending at
/// `end_ts` or today. The curve is worked out from the activities of the
/// sport's family in the window, in any library.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeartRateCurveAsk {
    pub sport: String,
    /// Unit: day.
    pub days: f64,
    /// The last second of the window, in the wall-clock epoch seconds
    /// activities are dated in; absent is today.
    /// Unit: epoch_second.
    #[serde(default)]
    pub end_ts: Option<f64>,
}

/// What `fitness.hrCurve` answers. `curve.secs` is empty when no activity of
/// the window holds a figure, and `curve.owed` says how many are still to be
/// worked out.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeartRateCurve {
    pub curve: crate::persistence::fitness::hr_curve::FfiHeartRateCurve,
}

/// What `fitness.bestEfforts` is asked: a window in days, where 0 is all time,
/// ending at `end_ts` or today.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkBestEffortsAsk {
    /// Unit: day.
    pub days: f64,
    /// The last second of the window, in the wall-clock epoch seconds
    /// activities are dated in; absent is today.
    /// Unit: epoch_second.
    #[serde(default)]
    pub end_ts: Option<f64>,
}

/// How a method is answered: a read from a pooled connection, or a write
/// under the engine lock.
enum Run {
    Read(fn(&Connection, Value) -> Result<Value, String>),
    ReadAs(fn(&Connection, &Caller, Value) -> Result<Value, String>),
    Write(fn(&mut crate::persistence::PersistentEngine, Value) -> Result<Written, String>),
    /// A write that never touches the library's rows: it works on the spool
    /// of a collection on its way in, for the browser that made it, and so
    /// runs without the engine lock.
    Spool(fn(&str, Value) -> Result<Value, String>),
    /// A spool method whose answer is bytes, not JSON, and goes back as raw
    /// frames.
    SpoolRaw(fn(&str, Value) -> Result<Vec<u8>, String>),
    /// A request only the phone's app can answer, since it works on the
    /// keychain: held in `phone_ask` until the app answers. `writes` says
    /// whether it changes what the phone keeps.
    Phone {
        kind: super::phone_ask::Kind,
        writes: bool,
    },
}

/// What a write did, for the answer, the log and the announcement.
struct Written {
    result: Value,
    /// The fact that moved, the name of the channel a screen re-reads.
    moved: &'static str,
    target_id: String,
    /// The write in words, naming its target and its new value.
    summary: String,
    /// Whether the write owes the elevation backfill a start, as the phone's
    /// switch gives it when route matching turns on.
    starts_backfill: bool,
}

/// The answer to a write, and the announcement it owes. The announcement is
/// made by [`Answered::announce`] once the caller has released the engine
/// lock, since the screens it wakes read through that lock.
pub struct Answered {
    reply: String,
    moved: Option<&'static str>,
    starts_backfill: bool,
}

impl Answered {
    /// Announce what moved, if the write succeeded, and return the reply.
    pub fn announce(self) -> String {
        if let Some(kind) = self.moved {
            crate::objects::observer::notify(crate::objects::observer::Announcement::RemoteWrote(
                kind.to_owned(),
            ));
        }
        if self.starts_backfill {
            crate::net::elevation_backfill::start_elevation_backfill();
        }
        self.reply
    }

    /// Whether [`Answered::announce`] starts the elevation backfill.
    pub fn starts_backfill(&self) -> bool {
        self.starts_backfill
    }
}

/// One method of the protocol: its name, the records its ask and its answer
/// are, and the read or write that answers it.
pub struct Method {
    pub name: &'static str,
    /// What the method does, in a sentence the published reference quotes.
    pub doc: &'static str,
    /// The `uniffi::Record` the params deserialise into.
    pub params: &'static str,
    /// The `uniffi::Record` the result serialises from.
    pub result: &'static str,
    /// What a read's answer depends on and how a client may keep it. A write
    /// and a spool declare none.
    pub read: Option<Reading>,
    run: Run,
}

/// How a client may keep a read's answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hold {
    /// The answer never changes once its item is stored.
    Stored,
    /// A client keeps the answer and asks the change feed whether it moved.
    Held,
    /// A client never keeps the answer.
    Live,
}

impl Hold {
    pub const fn name(self) -> &'static str {
        match self {
            Hold::Stored => "stored",
            Hold::Held => "held",
            Hold::Live => "live",
        }
    }
}

/// What a read's answer depends on. A domain in `reads` moves the answer when
/// anything in it is written. `item` names the one item the answer is about,
/// by its domain and the argument that carries its id, so a change to another
/// item of that domain leaves the answer alone. `clock` lists the argument
/// paths that name the present, so a copy keyed by the arguments is looked up
/// by what they mean, not by the instant they were built.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Reading {
    pub reads: &'static [Domain],
    pub item: Option<(Domain, &'static str)>,
    pub clock: &'static [&'static str],
    pub hold: Hold,
}

impl Reading {
    /// An answer a client never keeps.
    pub const LIVE: Reading = Reading {
        reads: &[],
        item: None,
        clock: &[],
        hold: Hold::Live,
    };

    /// An answer a client keeps and checks against the domains it reads.
    pub const fn held(reads: &'static [Domain]) -> Reading {
        Reading {
            reads,
            item: None,
            clock: &[],
            hold: Hold::Held,
        }
    }

    pub const fn item(mut self, domain: Domain, argument: &'static str) -> Reading {
        self.item = Some((domain, argument));
        self
    }

    pub const fn clock(mut self, paths: &'static [&'static str]) -> Reading {
        self.clock = paths;
        self
    }

    pub const fn stored(mut self) -> Reading {
        self.hold = Hold::Stored;
        self
    }
}

impl Method {
    /// Whether the write channel, not the read channel, answers this method.
    pub fn is_write(&self) -> bool {
        match self.run {
            Run::Write(_) | Run::Spool(_) | Run::SpoolRaw(_) => true,
            Run::Phone { writes, .. } => writes,
            Run::Read(_) | Run::ReadAs(..) => false,
        }
    }
}

/// Every method a linked browser may ask. `answer` and `answer_write`
/// dispatch through it, the `link.hello` answer lists it and
/// `web/connect/methods.json` is rendered from it, so a method is a row here
/// and an arm nowhere else. The pairing methods are not rows: they are
/// answered before a browser is linked. Adding a write is a change to the
/// test that pins the writes.
pub const METHODS: &[Method] = &[
    Method {
        name: "link.hello",
        doc: "Negotiates the protocol version: the page names the newest and oldest it speaks and the phone answers with the highest both hold, its app version, its device name and the methods it answers. A page sends it first.",
        params: "FfiLinkHello",
        result: "FfiLinkHelloAnswer",
        read: Some(Reading::LIVE),
        run: Run::Read(hello),
    },
    Method {
        name: "sync.changes",
        doc: "What moved in the library since a revision: the domains, and the items of each that changed or are gone. A client with no copy asks with an empty epoch and is told to reset with the current epoch and revision, as is one whose epoch is not this library's.",
        params: "FfiLinkChangesAsk",
        result: "FfiLinkChanges",
        read: Some(Reading::LIVE),
        run: Run::Read(sync_changes),
    },
    Method {
        name: "feed.page",
        doc: "One page of the activity feed, narrowed by a search, sport families, a span of start times, size bounds and the stored-figure, sport, device and flag filters.",
        params: "FfiLinkFeedPageAsk",
        result: "FfiLinkFeedPage",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Series,
            Domain::Settings,
        ])),
        run: Run::Read(feed_page),
    },
    Method {
        name: "feed.totals",
        doc: "The count of a set of activities and the sum of their distance, moving time, elapsed time, climb, load and calories, each with how many rows carried it. The set is what a feed filter matches or a list of row keys.",
        params: "FfiLinkFeedTotalsAsk",
        result: "FfiFeedTotals",
        read: Some(Reading::held(&[Domain::Activities, Domain::Settings])),
        run: Run::Read(feed_totals),
    },
    Method {
        name: "feed.summary",
        doc: "The feed's summary card for a span of dates.",
        params: "FfiLinkSummaryAsk",
        result: "FfiSummaryCardData",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Settings, Domain::Wellness])
                .clock(&["nowWallSeconds"]),
        ),
        run: Run::Read(feed_summary),
    },
    Method {
        name: "feed.sparklines",
        doc: "The wellness sparklines the feed shows above its list.",
        params: "FfiLinkSparklinesAsk",
        result: "FfiWellnessSparklines",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Settings,
            Domain::Wellness,
        ])),
        run: Run::Read(feed_sparklines),
    },
    Method {
        name: "feed.highlights",
        doc: "The highlights bundle the feed shows for a span of dates.",
        params: "FfiLinkHighlightsAsk",
        result: "FfiActivityHighlightsBundle",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Sections,
            Domain::Routes,
            Domain::Settings,
        ])),
        run: Run::Read(feed_highlights),
    },
    Method {
        name: "feed.filterBounds",
        doc: "The span of dates, distances, durations and every other stored figure the library holds, and the sports and devices with their counts, which the feed filter bars and pickers draw.",
        params: "FfiLinkNoAsk",
        result: "FfiFeedFilterBounds",
        read: Some(Reading::held(&[Domain::Activities, Domain::Settings])),
        run: Run::Read(feed_filter_bounds),
    },
    Method {
        name: "activity.summary",
        doc: "One activity's summary fields.",
        params: "FfiLinkActivityAsk",
        result: "FfiActivitySummary",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Settings]).item(Domain::Activities, "id"),
        ),
        run: Run::Read(activity_summary),
    },
    Method {
        name: "activity.preview",
        doc: "A hover card's worth of one activity in one read: its figures, a thinned track, an elevation profile of at most 200 points, its sections with lap times and record flags, and its route with its rank.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkActivityPreview",
        read: Some(Reading::LIVE),
        run: Run::Read(activity_preview),
    },
    Method {
        name: "activity.detail",
        doc: "The activity detail screen's data for one activity.",
        params: "FfiLinkActivityAsk",
        result: "FfiActivityDetailData",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Sections,
                Domain::Routes,
                Domain::Settings,
            ])
            .item(Domain::Activities, "id"),
        ),
        run: Run::Read(activity_detail),
    },
    Method {
        name: "activity.record",
        doc: "One activity's stored body typed as the detail screen reads it, or none when nothing is stored.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkActivityRecord",
        read: Some(
            Reading::held(&[Domain::Activities])
                .item(Domain::Activities, "id")
                .stored(),
        ),
        run: Run::Read(activity_record),
    },
    Method {
        name: "activity.streams",
        doc: "The chart series of one activity as little-endian 64-bit float runs, a gap being NaN, with the track in the engine's own encoding. Asked packed (protocol 4), each series but the track is instead in the store's quantised encoding, which carries its sample count and scale.",
        params: "FfiLinkStreamsAsk",
        result: "FfiActivityStreams",
        read: Some(
            Reading::held(&[Domain::Series])
                .item(Domain::Series, "id")
                .stored(),
        ),
        run: Run::Read(activity_streams),
    },
    Method {
        name: "activity.range",
        doc: "The figures of an inclusive range of sample indices of one activity, worked out from its stored streams: elapsed and moving time, distance, climb, descent, average grade, heart rate, power, normalised power, speed with the sport's pace text and cadence, each absent where the stream is. A range past the end is clamped; one with no samples answers none.",
        params: "FfiLinkRangeAsk",
        result: "FfiLinkActivityRange",
        read: Some(
            Reading::held(&[Domain::Series])
                .item(Domain::Series, "id")
                .stored(),
        ),
        run: Run::Read(activity_range),
    },
    Method {
        name: "activity.neighbours",
        doc: "The activities either side of one in the feed's order, newest first with a tie on the date broken by the key: the next newer and the next older, each none at an end of the feed.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkActivityNeighbours",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Settings]).item(Domain::Activities, "id"),
        ),
        run: Run::Read(activity_neighbours),
    },
    Method {
        name: "activity.intervals",
        doc: "The laps of one activity, or none when its body was never fetched or will not parse.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkActivityIntervals",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Series]).item(Domain::Activities, "id"),
        ),
        run: Run::Read(activity_intervals),
    },
    Method {
        name: "activity.sections",
        doc: "The visible custom sections that name one activity.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkActivitySections",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Sections, Domain::Settings])
                .item(Domain::Activities, "id"),
        ),
        run: Run::Read(activity_sections),
    },
    Method {
        name: "activity.exerciseSets",
        doc: "The exercise sets of one strength activity, grouped by exercise.",
        params: "FfiLinkActivityAsk",
        result: "FfiExerciseSession",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Strength, Domain::Settings])
                .item(Domain::Activities, "id"),
        ),
        run: Run::Read(activity_exercise_sets),
    },
    Method {
        name: "insights.data",
        doc: "The insights screen's data for the period and sports asked.",
        params: "FfiInsightsParams",
        result: "FfiInsightsData",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Series,
                Domain::Sections,
                Domain::Routes,
                Domain::Wellness,
                Domain::Strength,
                Domain::Calendar,
                Domain::Settings,
            ])
            .clock(&[
                "currentStart",
                "currentEnd",
                "prevStart",
                "prevEnd",
                "chronicStart",
                "todayStart",
                "strengthMonth.startTs",
                "strengthMonth.endTs",
                "wellnessOldest",
                "wellnessNewest",
            ]),
        ),
        run: Run::Read(insights_data),
    },
    Method {
        name: "insights.plannedEvents",
        doc: "The calendar events in an inclusive window of wall-clock seconds, oldest first.",
        params: "FfiLinkPlannedEventsAsk",
        result: "FfiLinkPlannedEvents",
        read: Some(Reading::held(&[Domain::Calendar, Domain::Settings])),
        run: Run::Read(insights_planned_events),
    },
    Method {
        name: "calendar.screen",
        doc: "A window of at most 400 local days with each day's activities, load and planned events, and each week the window touches with its totals done and planned against the week before. The weeks grain leaves each day's activities and events out. The planned window is the span of days that have a stored event; a day outside it has never had a plan fetched.",
        params: "FfiCalendarScreenAsk",
        result: "FfiCalendarScreen",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Wellness,
                Domain::Strength,
                Domain::Calendar,
                Domain::Settings,
            ])
            .clock(&["nowWallSeconds"]),
        ),
        run: Run::Read(calendar_screen),
    },
    Method {
        name: "insights.workoutSections",
        doc: "The ranked sections for a sport, at most the count asked.",
        params: "FfiLinkWorkoutSectionsAsk",
        result: "FfiLinkWorkoutSections",
        read: Some(Reading::held(&[Domain::Sections, Domain::Settings])),
        run: Run::Read(insights_workout_sections),
    },
    Method {
        name: "routes.screen",
        doc: "The routes screen's data: the route groups and sections the phone has found, narrowed by the query.",
        params: "FfiRoutesScreenQuery",
        result: "FfiRoutesScreenData",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Sections,
            Domain::Routes,
            Domain::Settings,
        ])),
        run: Run::Read(routes_screen),
    },
    Method {
        name: "route.detail",
        doc: "One route group's detail screen data.",
        params: "FfiLinkActivityAsk",
        result: "FfiRouteDetailData",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Sections,
                Domain::Routes,
                Domain::Settings,
            ])
            .item(Domain::Routes, "id"),
        ),
        run: Run::Read(route_detail),
    },
    Method {
        name: "route.performance",
        doc: "The lap reads of one route over a range of days for one sport, as the section detail reads them.",
        params: "FfiLinkPerformanceAsk",
        result: "FfiSectionPerformanceData",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Sections,
                Domain::Routes,
                Domain::Settings,
            ])
            .item(Domain::Routes, "id"),
        ),
        run: Run::Read(route_performance),
    },
    Method {
        name: "route.series",
        doc: "The speed, heart rate, power, cadence and time gap behind the leading one of up to ten chosen attempts at one route on the distance grid of its representative's track, with that track's elevation profile.",
        params: "FfiLinkSeriesAsk",
        result: "FfiLapSeriesRead",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Series,
                Domain::Routes,
                Domain::Settings,
            ])
            .item(Domain::Routes, "id"),
        ),
        run: Run::Read(route_series),
    },
    Method {
        name: "route.attempts",
        doc: "The attempts at one route, narrowed by the activity being viewed and a sport, with the route's performance.",
        params: "FfiLinkRouteAttemptsAsk",
        result: "FfiRoutePerformanceResult",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Sections,
                Domain::Routes,
                Domain::Settings,
            ])
            .item(Domain::Routes, "id"),
        ),
        run: Run::Read(route_attempts),
    },
    Method {
        name: "route.standing",
        doc: "Where one route stands: its best time, its outings, its trend and its newest attempt over a range of days, in a few kilobytes.",
        params: "FfiLinkSectionStandingAsk",
        result: "FfiLinkRouteStanding",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Sections,
                Domain::Routes,
                Domain::Settings,
            ])
            .item(Domain::Routes, "id"),
        ),
        run: Run::Read(route_standing),
    },
    Method {
        name: "section.detail",
        doc: "One section's detail screen data.",
        params: "FfiLinkActivityAsk",
        result: "FfiSectionDetailData",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Sections, Domain::Settings])
                .item(Domain::Sections, "id"),
        ),
        run: Run::Read(section_detail),
    },
    Method {
        name: "section.performance",
        doc: "The lap reads of one section over a range of days for one sport.",
        params: "FfiLinkPerformanceAsk",
        result: "FfiSectionPerformanceData",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Sections, Domain::Settings])
                .item(Domain::Sections, "id"),
        ),
        run: Run::Read(section_performance),
    },
    Method {
        name: "section.series",
        doc: "The speed, heart rate, power, cadence and time gap behind the leading one of up to ten chosen laps of one section on the lap curves' distance grid, with the line's elevation profile.",
        params: "FfiLinkSeriesAsk",
        result: "FfiLapSeriesRead",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Series,
                Domain::Sections,
                Domain::Settings,
            ])
            .item(Domain::Sections, "id"),
        ),
        run: Run::Read(section_series),
    },
    Method {
        name: "section.standing",
        doc: "Where one section stands: its trend and a page of recent attempts over a range of days, in a few kilobytes.",
        params: "FfiLinkSectionStandingAsk",
        result: "FfiLinkSectionStanding",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Sections, Domain::Settings])
                .item(Domain::Sections, "id"),
        ),
        run: Run::Read(section_standing),
    },
    Method {
        name: "section.history",
        doc: "One section's change ledger oldest first, its stored geometry versions with the pinned one flagged, and the names of the activities the ledger names.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkSectionHistory",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Sections, Domain::Settings])
                .item(Domain::Sections, "id"),
        ),
        run: Run::Read(section_history),
    },
    Method {
        name: "section.extensionTrack",
        doc: "The activity a section is cut from, its whole stored track and the inclusive indices where the section's line runs on it.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkSectionExtension",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Series,
                Domain::Sections,
                Domain::Settings,
            ])
            .item(Domain::Sections, "id"),
        ),
        run: Run::Read(section_extension_track),
    },
    Method {
        name: "section.excluded",
        doc: "The activities whose every traversal of one section is excluded.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkSectionExcluded",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Sections, Domain::Settings])
                .item(Domain::Sections, "id"),
        ),
        run: Run::Read(section_excluded),
    },
    Method {
        name: "sections.retired",
        doc: "The sections the athlete retired, which the phone lists and can restore.",
        params: "FfiLinkNoAsk",
        result: "FfiRetiredMapData",
        read: Some(Reading::held(&[Domain::Sections, Domain::Settings])),
        run: Run::Read(sections_retired),
    },
    Method {
        name: "sections.names",
        doc: "Every name the athlete gave to ground, with the section showing each now, or none while the name is dormant.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkNamedCorridors",
        read: Some(Reading::held(&[Domain::Sections, Domain::Settings])),
        run: Run::Read(sections_names),
    },
    Method {
        name: "fitness.screen",
        doc: "The fitness screen's data: fitness, fatigue and form over the span asked.",
        params: "FfiLinkFitnessScreenAsk",
        result: "FfiFitnessScreenData",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Wellness, Domain::Settings]).clock(&[
                "windows.heatmapFirstDay",
                "windows.heatmapLastDay",
                "windows.months.startTs",
                "windows.months.endTs",
                "windows.nowWallSeconds",
            ]),
        ),
        run: Run::Read(fitness_screen),
    },
    Method {
        name: "fitness.wellness",
        doc: "The daily wellness rows over a span of dates.",
        params: "FfiLinkWellnessAsk",
        result: "FfiWellnessDays",
        read: Some(Reading::held(&[Domain::Wellness, Domain::Settings])),
        run: Run::Read(fitness_wellness),
    },
    Method {
        name: "fitness.loads",
        doc: "The training load of each day over a span of dates.",
        params: "FfiLinkLoadsAsk",
        result: "FfiLinkDayLoads",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Wellness,
            Domain::Settings,
        ])),
        run: Run::Read(fitness_loads),
    },
    Method {
        name: "fitness.periods",
        doc: "Any two windows compared, the totals and each sport family, each move judged by the trend table.",
        params: "FfiLinkPeriodsAsk",
        result: "FfiLinkPeriods",
        read: Some(Reading::held(&[Domain::Activities, Domain::Settings])),
        run: Run::Read(periods::fitness_periods),
    },
    Method {
        name: "fitness.totals",
        doc: "Count, time, distance, climb and load per week, month or year and sport family over a span of dates.",
        params: "FfiLinkTotalsAsk",
        result: "FfiLinkTotals",
        read: Some(Reading::held(&[Domain::Activities, Domain::Settings])),
        run: Run::Read(fitness_totals),
    },
    Method {
        name: "fitness.activities",
        doc: "Every activity of a span of dates as columns of figures, with the line through a chosen pair.",
        params: "FfiLinkActivitiesAsk",
        result: "FfiLinkActivityColumns",
        read: Some(Reading::held(&[Domain::Activities, Domain::Settings])),
        run: Run::Read(fitness_activities),
    },
    Method {
        name: "fitness.zones",
        doc: "The time spent in each zone over a span of dates.",
        params: "FfiLinkZonesAsk",
        result: "FfiZoneDistribution",
        read: Some(Reading::held(&[Domain::Activities, Domain::Settings])),
        run: Run::Read(fitness_zones),
    },
    Method {
        name: "fitness.zoneSeries",
        doc: "The time spent in each zone for each week or month over a span of dates.",
        params: "FfiLinkZoneSeriesAsk",
        result: "FfiZoneSeries",
        read: Some(Reading::held(&[Domain::Activities, Domain::Settings])),
        run: Run::Read(fitness_zone_series),
    },
    Method {
        name: "fitness.powerCurve",
        doc: "The best power at each duration over a span of dates.",
        params: "FfiLinkPowerCurveAsk",
        result: "FfiLinkPowerCurve",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Series,
            Domain::Settings,
            Domain::Wellness,
        ])),
        run: Run::Read(fitness_power_curve),
    },
    Method {
        name: "fitness.paceCurve",
        doc: "The best pace at each distance over a span of dates.",
        params: "FfiLinkPaceCurveAsk",
        result: "FfiLinkPaceCurve",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Series,
            Domain::Settings,
            Domain::Wellness,
        ])),
        run: Run::Read(fitness_pace_curve),
    },
    Method {
        name: "fitness.hrCurve",
        doc: "The highest heart rate held for each duration over a span of dates, with the activity behind each figure and how many activities of the span are still owed theirs.",
        params: "FfiLinkHeartRateCurveAsk",
        result: "FfiLinkHeartRateCurve",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Series,
            Domain::Settings,
            Domain::Wellness,
        ])),
        run: Run::Read(fitness_hr_curve),
    },
    Method {
        name: "fitness.curveSet",
        doc: "Up to six windows of a power or pace curve, with each checkpoint's best per window and its change against the first.",
        params: "FfiLinkCurveSetAsk",
        result: "FfiLinkCurveSet",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Series,
            Domain::Settings,
            Domain::Wellness,
        ])),
        run: Run::Read(fitness_curve_set),
    },
    Method {
        name: "compare.series",
        doc: "Two to ten activities' speed, heart rate, power, cadence or altitude on one grid of distance or time, resampled here: a line is NaN outside its own range and across a gap.",
        params: "FfiLinkCompareSeriesAsk",
        result: "FfiLinkCompareSeries",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Series,
            Domain::Settings,
        ])),
        run: Run::Read(compare_series),
    },
    Method {
        name: "compare.curves",
        doc: "Two to ten activities' stored power or pace curves, each at the standard durations or distances; an activity with none is absent.",
        params: "FfiLinkCompareCurvesAsk",
        result: "FfiLinkCompareCurves",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Series,
            Domain::Settings,
            Domain::Wellness,
        ])),
        run: Run::Read(compare_curves),
    },
    Method {
        name: "fitness.bestEfforts",
        doc: "The best efforts screen's data over a window of days, where 0 is all time.",
        params: "FfiLinkBestEffortsAsk",
        result: "FfiBestEffortsData",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Series,
            Domain::Settings,
            Domain::Wellness,
        ])),
        run: Run::Read(fitness_best_efforts),
    },
    Method {
        name: "strength.screen",
        doc: "The strength screen's data over the weeks asked.",
        params: "FfiLinkStrengthAsk",
        result: "FfiLinkStrengthScreen",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Strength, Domain::Settings])
                .clock(&["nowWallSeconds"]),
        ),
        run: Run::Read(strength_screen),
    },
    Method {
        name: "strength.exercise",
        doc: "The detail of one exercise: its history and records.",
        params: "FfiLinkExerciseAsk",
        result: "FfiLinkExerciseDetail",
        read: Some(Reading::held(&[Domain::Strength, Domain::Settings])),
        run: Run::Read(strength_exercise),
    },
    Method {
        name: "strength.exercises",
        doc: "Every exercise the athlete has done, all time, latest first, with its sessions, dates, records and recent one-rep estimates.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkExerciseIndex",
        read: Some(Reading::held(&[Domain::Strength, Domain::Settings])),
        run: Run::Read(strength_exercises),
    },
    Method {
        name: "strength.muscle",
        doc: "The sets of one muscle group in one activity, grouped by exercise, primary and secondary work classed apart.",
        params: "FfiLinkMuscleAsk",
        result: "FfiMuscleGroupDetail",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Strength, Domain::Settings])
                .item(Domain::Activities, "activityId"),
        ),
        run: Run::Read(strength_muscle),
    },
    Method {
        name: "strength.picker",
        doc: "The exercise picker's narrowed list and the vocabulary its filters use, for the filters and query asked.",
        params: "FfiLinkPickerAsk",
        result: "FfiLinkExercisePicker",
        read: Some(Reading::held(&[Domain::Strength, Domain::Settings]).clock(&["nowWallSeconds"])),
        run: Run::Read(strength_picker),
    },
    Method {
        name: "strength.lastTime",
        doc: "What the athlete did last time for one exercise, or none for an exercise never done.",
        params: "FfiLinkLastTimeAsk",
        result: "FfiLinkLastTimeAnswer",
        read: Some(Reading::held(&[Domain::Strength, Domain::Settings]).clock(&["nowWallSeconds"])),
        run: Run::Read(strength_last_time),
    },
    Method {
        name: "strength.groups",
        doc: "The recent strength groups, newest first.",
        params: "FfiLinkGroupsAsk",
        result: "FfiLinkStrengthGroups",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Strength, Domain::Settings])
                .clock(&["nowWallSeconds"]),
        ),
        run: Run::Read(strength_groups),
    },
    Method {
        name: "strength.workouts",
        doc: "The saved strength workouts.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkWorkouts",
        read: Some(Reading::held(&[Domain::Strength, Domain::Settings])),
        run: Run::Read(strength_workouts),
    },
    Method {
        name: "strength.workout",
        doc: "One saved strength workout.",
        params: "FfiLinkWorkoutAsk",
        result: "FfiLinkWorkoutAnswer",
        read: Some(
            Reading::held(&[Domain::Strength, Domain::Settings]).item(Domain::Strength, "id"),
        ),
        run: Run::Read(strength_workout),
    },
    Method {
        name: "strength.live",
        doc: "The strength session being recorded and what the focus view shows of it, both none when no session is live.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkLiveAnswer",
        read: Some(Reading::LIVE),
        run: Run::Read(strength_live),
    },
    Method {
        name: "recordings.list",
        doc: "The recordings the signed-in athlete may see, newest first.",
        params: "FfiLinkRecordingsAsk",
        result: "FfiLinkRecordingsAnswer",
        read: Some(Reading::LIVE),
        run: Run::ReadAs(recordings_list),
    },
    Method {
        name: "recordings.get",
        doc: "One recording by id, or none when it is absent or held by another athlete.",
        params: "FfiLinkRecordingAsk",
        result: "FfiLinkRecordingAnswer",
        read: Some(Reading::LIVE),
        run: Run::ReadAs(recordings_get),
    },
    Method {
        name: "map.screen",
        doc: "The map screen's data without its line layers, for the date window in epoch seconds, sports and filters asked, with the revisions of the layers the page fetches by URL.",
        params: "FfiLinkMapAsk",
        result: "FfiLinkMapScreen",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Settings,
            Domain::Sections,
        ])),
        run: Run::Read(map_screen),
    },
    Method {
        name: "geo.routeLines",
        doc: "The route lines of every route group, as GeoJSON text.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkGeoText",
        read: Some(Reading::held(&[Domain::Activities, Domain::Routes])),
        run: Run::Read(geo_route_lines),
    },
    Method {
        name: "geo.tracks",
        doc: "The lines of the activities the map filters keep, newest first, as GeoJSON text, with the number kept and the number drawn; a filter that keeps more than the engine draws answers no lines.",
        params: "FfiLinkGeoTracksAsk",
        result: "FfiLinkGeoTracks",
        read: Some(Reading::held(&[
            Domain::Activities,
            Domain::Series,
            Domain::Settings,
        ])),
        run: Run::Read(geo_tracks),
    },
    Method {
        name: "geo.track",
        doc: "One activity's track, as GeoJSON text.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkGeoText",
        read: Some(Reading::held(&[Domain::Activities, Domain::Series]).item(Domain::Series, "id")),
        run: Run::Read(geo_track),
    },
    Method {
        name: "export.activityGpx",
        doc: "One activity's GPX file with its elevation, shortened by the export privacy trim; the outcome tells no track from a track the trim removed.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkActivityGpx",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Series]).item(Domain::Activities, "id"),
        ),
        run: Run::Read(export_activity_gpx),
    },
    Method {
        name: "export.activityFit",
        doc: "One activity's FIT file written from its stored samples, shortened by the export privacy trim; the outcome tells an activity with no samples from a track the trim removed.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkActivityFit",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Series]).item(Domain::Activities, "id"),
        ),
        run: Run::Read(export_activity_fit),
    },
    Method {
        name: "export.routeGpx",
        doc: "One route's representative track as the GPX file the phone shares, with its elevation, shortened by the export privacy trim; `file` is null when the trim leaves too little of it to be a track.",
        params: "FfiLinkCourseAsk",
        result: "FfiLinkGpxFile",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Series, Domain::Routes])
                .item(Domain::Routes, "id"),
        ),
        run: Run::Read(export_route_gpx),
    },
    Method {
        name: "export.routeFit",
        doc: "One route's representative line as the FIT course file the phone shares, shortened by the export privacy trim; `file` is null when the trim leaves too little of it to be a course.",
        params: "FfiLinkCourseAsk",
        result: "FfiLinkFitFile",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Series, Domain::Routes])
                .item(Domain::Routes, "id"),
        ),
        run: Run::Read(export_route_fit),
    },
    Method {
        name: "export.sectionGpx",
        doc: "One section's stored line as the GPX file the phone shares, with its elevation, shortened by the export privacy trim; `file` is null when the trim leaves too little of it to be a track.",
        params: "FfiLinkCourseAsk",
        result: "FfiLinkGpxFile",
        read: Some(Reading::held(&[Domain::Sections]).item(Domain::Sections, "id")),
        run: Run::Read(export_section_gpx),
    },
    Method {
        name: "export.sectionFit",
        doc: "One section's stored line as the FIT course file the phone shares, shortened by the export privacy trim; `file` is null when the trim leaves too little of it to be a course.",
        params: "FfiLinkCourseAsk",
        result: "FfiLinkFitFile",
        read: Some(Reading::held(&[Domain::Sections]).item(Domain::Sections, "id")),
        run: Run::Read(export_section_fit),
    },
    Method {
        name: "geo.activityOverlay",
        doc: "The overlay drawn over one activity, as GeoJSON text.",
        params: "FfiLinkActivityAsk",
        result: "FfiLinkGeoText",
        read: Some(
            Reading::held(&[
                Domain::Activities,
                Domain::Series,
                Domain::Sections,
                Domain::Routes,
            ])
            .item(Domain::Activities, "id"),
        ),
        run: Run::Read(geo_activity_overlay),
    },
    Method {
        name: "geo.sections",
        doc: "Every section's line, as GeoJSON text.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkGeoText",
        read: Some(Reading::held(&[Domain::Sections])),
        run: Run::Read(geo_sections),
    },
    Method {
        name: "geo.route",
        doc: "One route group's reference line, as GeoJSON text.",
        params: "FfiLinkGeoGroupAsk",
        result: "FfiLinkGeoText",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Series, Domain::Routes])
                .item(Domain::Routes, "groupId"),
        ),
        run: Run::Read(geo_route),
    },
    Method {
        name: "geo.routeLatest",
        doc: "The latest attempt at one route group, as GeoJSON text.",
        params: "FfiLinkGeoGroupAsk",
        result: "FfiLinkGeoText",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Series, Domain::Routes])
                .item(Domain::Routes, "groupId"),
        ),
        run: Run::Read(geo_route_latest),
    },
    Method {
        name: "geo.routeAttempts",
        doc: "Every attempt at one route group, as GeoJSON text.",
        params: "FfiLinkGeoGroupAsk",
        result: "FfiLinkGeoText",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Series, Domain::Routes])
                .item(Domain::Routes, "groupId"),
        ),
        run: Run::Read(geo_route_attempts),
    },
    Method {
        name: "geo.section",
        doc: "One section's line, as GeoJSON text, or packed and capped when asked.",
        params: "FfiLinkGeoSectionLineAsk",
        result: "FfiLinkGeoText",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Sections])
                .item(Domain::Sections, "sectionId"),
        ),
        run: Run::Read(geo_section),
    },
    Method {
        name: "geo.sectionVersion",
        doc: "One earlier version of a section's line, as GeoJSON text.",
        params: "FfiLinkGeoSectionVersionAsk",
        result: "FfiLinkGeoText",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Sections])
                .item(Domain::Sections, "sectionId"),
        ),
        run: Run::Read(geo_section_version),
    },
    Method {
        name: "geo.sectionPasses",
        doc: "The passes made of one section, as GeoJSON text.",
        params: "FfiLinkGeoSectionAsk",
        result: "FfiLinkGeoText",
        read: Some(
            Reading::held(&[Domain::Activities, Domain::Sections])
                .item(Domain::Sections, "sectionId"),
        ),
        run: Run::Read(geo_section_passes),
    },
    Method {
        name: "nearby.places",
        doc: "Routes and sections near a point, nearest first, each line packed and capped when asked.",
        params: "FfiLinkNearbyAsk",
        result: "FfiLinkNearbyPlaces",
        read: Some(Reading::LIVE),
        run: Run::Read(nearby_places),
    },
    Method {
        name: "heatmap.tile",
        doc: "One heatmap tile as a PNG for the base map asked, or none for a tile with no heat or one not yet drawn.",
        params: "FfiLinkHeatmapTileAsk",
        result: "FfiLinkHeatmapTile",
        read: Some(Reading::LIVE),
        run: Run::Read(heatmap_tile),
    },
    Method {
        name: "heatmap.progress",
        doc: "How far the heatmap has been built.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkHeatmapProgress",
        read: Some(Reading::LIVE),
        run: Run::Read(heatmap_progress),
    },
    Method {
        name: "heatmap.underPoint",
        doc: "The activities whose tracks pass under a point on the heatmap at a whole zoom, grouped by route and by section, newest first, with the figures the phone's sheet shows. A heatmap that is off answers none.",
        params: "FfiLinkHeatmapUnderPointAsk",
        result: "FfiActivitiesUnderPoint",
        read: Some(Reading::LIVE),
        run: Run::Read(heatmap_under_point),
    },
    Method {
        name: "settings.get",
        doc: "The values of the listed settings. A key outside the allowed list is refused by name.",
        params: "FfiLinkSettingsAsk",
        result: "FfiLinkSettingsAnswer",
        read: Some(Reading::held(&[Domain::Settings])),
        run: Run::Read(settings_get),
    },
    Method {
        name: "settings.profile",
        doc: "The signed-in athlete's profile.",
        params: "FfiLinkNoAsk",
        result: "AthleteProfile",
        read: Some(Reading::held(&[Domain::Settings])),
        run: Run::Read(settings_profile),
    },
    Method {
        name: "settings.preferences",
        doc: "The map, summary card and notification choices the phone holds, each as named fields. Consent flags and the pending unregister stay on the phone.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkPreferences",
        read: Some(Reading::held(&[Domain::Settings])),
        run: Run::Read(settings_preferences),
    },
    Method {
        name: "settings.thresholds",
        doc: "The thresholds settings screen's data.",
        params: "FfiLinkNoAsk",
        result: "FfiThresholdsScreenData",
        read: Some(Reading::held(&[Domain::Settings])),
        run: Run::Read(settings_thresholds),
    },
    Method {
        name: "settings.thresholdHistory",
        doc: "Each sport's thresholds over a window: the figures its stored activities carried, the cycling eFTP and the stored threshold paces.",
        params: "FfiLinkThresholdHistoryAsk",
        result: "FfiThresholdHistory",
        read: Some(Reading::held(&[Domain::Settings])),
        run: Run::Read(settings_threshold_history),
    },
    Method {
        name: "status.backgroundJobs",
        doc: "The background jobs the phone is running and their progress.",
        params: "FfiLinkNoAsk",
        result: "FfiBackgroundJobsData",
        read: Some(Reading::LIVE),
        run: Run::Read(status_background_jobs),
    },
    Method {
        name: "status.cache",
        doc: "The cache screen's data.",
        params: "FfiLinkNoAsk",
        result: "FfiCacheScreenData",
        read: Some(Reading::LIVE),
        run: Run::Read(status_cache),
    },
    Method {
        name: "status.library",
        doc: "The library by year and source: activities, tracks, streams and kept originals.",
        params: "FfiLinkNoAsk",
        result: "FfiLibraryStatus",
        read: Some(Reading::LIVE),
        run: Run::Read(status_library),
    },
    Method {
        name: "status.backup",
        doc: "The backup screen's data.",
        params: "FfiLinkNoAsk",
        result: "FfiBackupScreenData",
        read: Some(Reading::LIVE),
        run: Run::Read(status_backup),
    },
    Method {
        name: "status.linkedDevices",
        doc: "Every linked device and the id of the one that asked.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkDevicesAnswer",
        read: Some(Reading::LIVE),
        run: Run::ReadAs(status_linked_devices),
    },
    Method {
        name: "status.connections",
        doc: "The asking browser's own connections, newest first: when each came up and ended, why it ended, and the address it came from. Another browser's connections are never answered.",
        params: "FfiLinkConnectionsAsk",
        result: "FfiLinkConnectionsAnswer",
        read: Some(Reading::LIVE),
        run: Run::ReadAs(status_connections),
    },
    Method {
        name: "status.coverage",
        doc: "The counts of activities and tracks the library holds against those the sync has seen.",
        params: "FfiLinkNoAsk",
        result: "LibraryCoverage",
        read: Some(Reading::LIVE),
        run: Run::Read(status_coverage),
    },
    Method {
        name: "status.sync",
        doc: "The state of the phone's sync with intervals.icu.",
        params: "FfiLinkNoAsk",
        result: "FfiSyncStatus",
        read: Some(Reading::LIVE),
        run: Run::Read(status_sync),
    },
    Method {
        name: "section.rename",
        doc: "Renames a section.",
        params: "FfiLinkSectionRenameAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_rename),
    },
    Method {
        name: "section.removeName",
        doc: "Takes a name given to ground back, by its intent id. No other write restores it.",
        params: "FfiLinkNameRemoveAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_remove_name),
    },
    Method {
        name: "section.setLift",
        doc: "Sets whether a section is a lift.",
        params: "FfiLinkSectionLiftAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_set_lift),
    },
    Method {
        name: "section.accept",
        doc: "Accepts a suggested section.",
        params: "FfiLinkSectionAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_accept),
    },
    Method {
        name: "section.acceptMany",
        doc: "Accepts several suggested sections.",
        params: "FfiLinkSectionIdsAsk",
        result: "FfiLinkSectionsAccepted",
        read: None,
        run: Run::Write(section_accept_many),
    },
    Method {
        name: "section.acceptAll",
        doc: "Accepts every suggested section.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkSectionsAccepted",
        read: None,
        run: Run::Write(section_accept_all),
    },
    Method {
        name: "section.unaccept",
        doc: "Returns accepted sections to suggested.",
        params: "FfiLinkSectionIdsAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_unaccept),
    },
    Method {
        name: "section.enable",
        doc: "Turns a section on.",
        params: "FfiLinkSectionAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_enable),
    },
    Method {
        name: "section.disable",
        doc: "Turns a section off.",
        params: "FfiLinkSectionAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_disable),
    },
    Method {
        name: "section.setEnabledMany",
        doc: "Turns several sections on or off.",
        params: "FfiLinkSectionIdsEnabledAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_set_enabled_many),
    },
    Method {
        name: "section.delete",
        doc: "Retires a section. The phone lists it and can restore it.",
        params: "FfiLinkSectionAsk",
        result: "FfiLinkSectionEdited",
        read: None,
        run: Run::Write(section_delete),
    },
    Method {
        name: "section.excludeActivity",
        doc: "Leaves one activity out of a section.",
        params: "FfiLinkExcludeAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_exclude_activity),
    },
    Method {
        name: "section.includeActivity",
        doc: "Counts one activity in a section again.",
        params: "FfiLinkExcludeAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_include_activity),
    },
    Method {
        name: "section.excludeLap",
        doc: "Leaves one traversal of a section out, addressed by the activity and its start index.",
        params: "FfiLinkLapAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_exclude_lap),
    },
    Method {
        name: "section.includeLap",
        doc: "Counts one traversal of a section again, addressed by the activity and its start index.",
        params: "FfiLinkLapAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(section_include_lap),
    },
    Method {
        name: "section.editBounds",
        doc: "Edits a section's bounds: trim, expand, set the reference activity or revert to a version. It answers the rides the edit left out, which stay in the library.",
        params: "FfiLinkSectionBoundsAsk",
        result: "FfiLinkSectionEdited",
        read: None,
        run: Run::Write(section_edit_bounds),
    },
    Method {
        name: "section.boundsPreview",
        doc: "What a section would hold if its bounds were moved, without writing it.",
        params: "FfiLinkSectionBoundsAsk",
        result: "FfiLinkBoundsPreview",
        read: Some(Reading::LIVE),
        run: Run::Read(section_bounds_preview),
    },
    Method {
        name: "section.create",
        doc: "Creates a section from an inclusive index range of one stored activity's track, for a sport, with an optional name.",
        params: "FfiLinkSectionCreateAsk",
        result: "FfiLinkSectionCreated",
        read: None,
        run: Run::Write(section_create),
    },
    Method {
        name: "section.mergePreview",
        doc: "What merging sections would produce, without writing it.",
        params: "FfiLinkMergeAsk",
        result: "FfiLinkMergePreview",
        read: Some(Reading::LIVE),
        run: Run::Read(section_merge_preview),
    },
    Method {
        name: "section.merge",
        doc: "Merges sections into one.",
        params: "FfiLinkMergeAsk",
        result: "FfiMergeOutcome",
        read: None,
        run: Run::Write(section_merge),
    },
    Method {
        name: "section.restore",
        doc: "Restores a retired section.",
        params: "FfiLinkSectionAsk",
        result: "FfiLinkSectionEdited",
        read: None,
        run: Run::Write(section_restore),
    },
    Method {
        name: "route.rename",
        doc: "Renames a route group.",
        params: "FfiLinkRouteRenameAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(route_rename),
    },
    Method {
        name: "route.excludeActivity",
        doc: "Leaves one activity out of a route group.",
        params: "FfiLinkExcludeAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(route_exclude_activity),
    },
    Method {
        name: "route.includeActivity",
        doc: "Counts one activity in a route group again.",
        params: "FfiLinkExcludeAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(route_include_activity),
    },
    Method {
        name: "route.setReference",
        doc: "Makes one activity the route group's reference.",
        params: "FfiLinkExcludeAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(route_set_reference),
    },
    Method {
        name: "route.resetReference",
        doc: "Returns a route group's reference to the one the phone chose.",
        params: "FfiLinkRouteAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(route_reset_reference),
    },
    Method {
        name: "heatmap.setHidden",
        doc: "Hides or shows one activity on the heatmap.",
        params: "FfiLinkHeatmapHiddenAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(heatmap_set_hidden),
    },
    Method {
        name: "heatmap.setHiddenMany",
        doc: "Hides or shows several activities on the heatmap.",
        params: "FfiLinkHeatmapHiddenManyAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(heatmap_set_hidden_many),
    },
    Method {
        name: "activity.readyMany",
        doc: "Starts one background job on the phone that fetches each named activity again, in turn. It answers at once; `status.backgroundJobs` reports how many are done, failed and left. A second start while one runs is refused.",
        params: "FfiLinkReadyManyAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(activity_ready_many),
    },
    Method {
        name: "activity.stopReadyMany",
        doc: "Stops the running fetch of activities before its next activity.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(activity_stop_ready_many),
    },
    Method {
        name: "detection.settings",
        doc: "The section and route detection settings.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkDetectionSettings",
        read: Some(Reading::held(&[Domain::Settings])),
        run: Run::Read(detection_settings),
    },
    Method {
        name: "detection.setEnabled",
        doc: "Turns detection on or off.",
        params: "FfiLinkDetectionEnabledAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(detection_set_enabled),
    },
    Method {
        name: "detection.setStrictness",
        doc: "Sets how much of a route has to match, in percent, and how far apart the two ends may be, in metres.",
        params: "FfiLinkStrictness",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(detection_set_strictness),
    },
    Method {
        name: "detection.setSectionConfig",
        doc: "Sets the section detection configuration.",
        params: "FfiSectionConfig",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(detection_set_section_config),
    },
    Method {
        name: "detection.previewAreas",
        doc: "The riding areas a section setting can be previewed on, most visited first, at most `limit` of them. Reads only.",
        params: "FfiLinkDetectionPreviewAreasAsk",
        result: "FfiLinkDetectionPreviewAreas",
        read: Some(Reading::LIVE),
        run: Run::Read(detection_preview_areas),
    },
    Method {
        name: "detection.previewCurrent",
        doc: "The live section catalogue of the riding area holding a point, each line packed and capped, or none when no activity covers the point.",
        params: "FfiLinkDetectionPreviewPointAsk",
        result: "FfiLinkDetectionPreviewCurrent",
        read: Some(Reading::LIVE),
        run: Run::Read(detection_preview_current),
    },
    Method {
        name: "detection.previewProgress",
        doc: "Where the section preview run stands: idle, running, complete, cancelled, failed or refused, with its phase and percent.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkDetectionPreviewProgress",
        read: Some(Reading::LIVE),
        run: Run::Read(detection_preview_progress),
    },
    Method {
        name: "detection.previewTake",
        doc: "The finished section preview, once: the counts against the live catalogue and each section with its line packed and capped. Answers none while the run goes on and after it was taken.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkDetectionPreviewTaken",
        read: Some(Reading::LIVE),
        run: Run::Read(detection_preview_take),
    },
    Method {
        name: "detection.groupingPreview",
        doc: "Groups the library at a strictness without keeping it, and answers the groups and how today's routes spread over them. The phone's own preview and this one share one slot: a run already going is superseded. Stores nothing.",
        params: "FfiLinkGroupingPreviewAsk",
        result: "FfiLinkGroupingPreview",
        read: Some(Reading::LIVE),
        run: Run::Read(detection_grouping_preview),
    },
    Method {
        name: "detection.previewStart",
        doc: "Starts a section preview over the riding area holding a point, with the five section numbers given, and answers how the start went: started, busy, held, notReady, notConfigured, notOwed, failed or offline. Stores nothing; the phone's screen and a linked page share one slot, so each sees the other's run as busy.",
        params: "FfiLinkDetectionPreviewStartAsk",
        result: "FfiLinkDetectionPreviewStarted",
        read: None,
        run: Run::Spool(detection_preview_start),
    },
    Method {
        name: "detection.previewCancel",
        doc: "Asks the section preview run to stop, and answers whether there was one.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkDetectionPreviewCancelled",
        read: None,
        run: Run::Spool(detection_preview_cancel),
    },
    Method {
        name: "settings.set",
        doc: "Writes one setting. Only a setting the phone's own control offers is accepted, with a value that control offers.",
        params: "FfiLinkSettingSetAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(settings_set),
    },
    Method {
        name: "calendar.fetchWindow",
        doc: "Fetches the calendar events of a window of local days from the source and replaces what the phone held for those days, then answers the window stored. A window of more than 400 days is refused; an ask for a window already being fetched answers with that fetch. A failing source answers the failure and leaves the stored days as they were.",
        params: "FfiLinkCalendarFetchAsk",
        result: "FfiLinkCalendarFetched",
        read: None,
        run: Run::Spool(calendar_fetch_window),
    },
    Method {
        name: "settings.setThreshold",
        doc: "Sets one sport's threshold.",
        params: "FfiLinkThresholdAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(settings_set_threshold),
    },
    Method {
        name: "settings.setZones",
        doc: "Sets one sport's zone bounds of a kind.",
        params: "FfiLinkZoneBoundsAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(settings_set_zones),
    },
    Method {
        name: "strength.saveWorkout",
        doc: "Saves a strength workout.",
        params: "FfiLinkSaveWorkoutAsk",
        result: "FfiLinkWorkoutSaved",
        read: None,
        run: Run::Write(strength_save_workout),
    },
    Method {
        name: "strength.renameWorkout",
        doc: "Renames a saved strength workout.",
        params: "FfiLinkWorkoutRenameAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(strength_rename_workout),
    },
    Method {
        name: "strength.deleteWorkout",
        doc: "Marks a saved strength workout removed. The phone lists it and can restore it.",
        params: "FfiLinkWorkoutAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(strength_delete_workout),
    },
    Method {
        name: "strength.restoreWorkout",
        doc: "Restores a removed strength workout.",
        params: "FfiLinkRestoreWorkoutAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(strength_restore_workout),
    },
    Method {
        name: "strength.liveEdit",
        doc: "Edits the strength session in progress on the phone.",
        params: "FfiLinkLiveEditAsk",
        result: "FfiLiveStrengthOutcome",
        read: None,
        run: Run::Write(strength_live_edit),
    },
    Method {
        name: "strength.correctSets",
        doc: "Takes the given sets of a watch-recorded session to one exercise, and answers the session as the activity's exercise sets read it.",
        params: "FfiLinkCorrectSetsAsk",
        result: "FfiExerciseSession",
        read: None,
        run: Run::Write(strength_correct_sets),
    },
    Method {
        name: "strength.revertSets",
        doc: "Puts the given sets of a watch-recorded session back to the exercise the watch wrote, and answers the session as the activity's exercise sets read it.",
        params: "FfiLinkRevertSetsAsk",
        result: "FfiExerciseSession",
        read: None,
        run: Run::Write(strength_revert_sets),
    },
    Method {
        name: "views.list",
        doc: "Every saved view, a name and a page address each, in the order the athlete arranged them.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkViewList",
        read: Some(Reading::held(&[Domain::Settings])),
        run: Run::Read(views_list),
    },
    Method {
        name: "views.save",
        doc: "Keeps a page address under a name. The name is trimmed, one to 80 characters, and one view whatever its case: saving under a name already kept replaces that view's address and answers `replaced`. The address starts `#/` and is at most 2,000 bytes. A library keeps at most 100 views.",
        params: "FfiLinkViewSaveAsk",
        result: "FfiSavedViewSaved",
        read: None,
        run: Run::Write(views_save),
    },
    Method {
        name: "views.rename",
        doc: "Gives a saved view another name. A name another view holds is refused.",
        params: "FfiLinkViewRenameAsk",
        result: "FfiSavedView",
        read: None,
        run: Run::Write(views_rename),
    },
    Method {
        name: "views.reorder",
        doc: "Puts the saved views in the order the ids name. The ids have to be every view once, so an order made against a list another browser changed is refused.",
        params: "FfiLinkViewReorderAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(views_reorder),
    },
    Method {
        name: "views.remove",
        doc: "Takes a saved view out of the list.",
        params: "FfiLinkViewRemoveAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Write(views_remove),
    },
    Method {
        name: "import.begin",
        doc: "Starts an import of an archive the page will send, named by name, size and the SHA-256 of its bytes. It answers the id the binary frames carry and how many bytes the phone already holds, so a dropped link sends only the rest.",
        params: "FfiLinkImportBeginAsk",
        result: "FfiLinkImportBegun",
        read: None,
        run: Run::Spool(import_begin),
    },
    Method {
        name: "import.check",
        doc: "Which of the files the page holds the phone already holds, asked by the SHA-256 of each before any byte is sent. A file is held when a ride was read from it or the library has read it and found it holds no activity; the answer names the ride. The page sends only the files that are not held.",
        params: "FfiLinkImportCheckAsk",
        result: "FfiLinkImportChecked",
        read: Some(Reading::LIVE),
        run: Run::Read(import_check),
    },
    Method {
        name: "import.commit",
        doc: "Checks a sent archive against its digest and scans it, storing nothing. Its status reads scanning, then scanned once import.preview can read what it found.",
        params: "FfiLinkImportRef",
        result: "FfiLinkImportCommitted",
        read: None,
        run: Run::Spool(import_commit),
    },
    Method {
        name: "import.preview",
        doc: "What the scan of a committed import found: its entries counted by class (new, enhances, held, not an activity, unsupported, unreadable) and one page of one class with the span of its starts and its sports. Null until the import has been scanned.",
        params: "FfiLinkImportPreviewAsk",
        result: "FfiLinkImportPreview",
        read: Some(Reading::LIVE),
        run: Run::Read(import_preview),
    },
    Method {
        name: "import.confirm",
        doc: "Stores what the scan of an import classed new or enhances, once the athlete has confirmed its preview. Refused while another import or a Garmin pull runs.",
        params: "FfiLinkImportRef",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Spool(import_confirm),
    },
    Method {
        name: "import.cancel",
        doc: "Discards an import that was not confirmed: the bytes sent so far, a scan under way, or a scanned archive. Nothing is stored.",
        params: "FfiLinkImportRef",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Spool(import_cancel),
    },
    Method {
        name: "import.stop",
        doc: "Stops the import job the phone is running at its next entry. What the job stored stays, and so does its checkpoint.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Spool(import_stop),
    },
    Method {
        name: "export.begin",
        doc: "Starts writing the library export to a spool on the phone and answers its export id at once. One export builds per device at a time, and a second begin while one builds is refused as busy.",
        params: "FfiLinkExportBeginAsk",
        result: "FfiLinkExportBegun",
        read: None,
        run: Run::Spool(export_begin),
    },
    Method {
        name: "export.estimate",
        doc: "The rides an export of the same options as export.begin would keep and an upper estimate of the bytes their entries take, answered before anything is written. It refuses a form, a sport family or a key list the phone does not take, by name.",
        params: "FfiLinkExportBeginAsk",
        result: "FfiLinkExportEstimate",
        read: Some(Reading::LIVE),
        run: Run::Read(export_estimate),
    },
    Method {
        name: "export.status",
        doc: "How far an export has got: building, ready or failed, its length and rides, and the SHA-256 of the archive once it is ready.",
        params: "FfiLinkExportRef",
        result: "FfiLinkExportStatus",
        read: None,
        run: Run::Spool(export_status),
    },
    Method {
        name: "export.read",
        doc: "Reads up to 1 MiB of a ready export from a byte offset. The answer is binary frames carrying the bytes under the raw flag, not JSON; a failure is a text reply with an error. A read past the end, or on an export still building, is an error.",
        params: "FfiLinkExportReadAsk",
        result: "FfiLinkExportBytes",
        read: None,
        run: Run::SpoolRaw(export_read),
    },
    Method {
        name: "export.done",
        doc: "Deletes an export's spool.",
        params: "FfiLinkExportRef",
        result: "FfiLinkWriteDone",
        read: None,
        run: Run::Spool(export_done),
    },
    Method {
        name: "import.status",
        doc: "Where one import stands, by the id import.begin answered: idle for an id the phone does not hold, receiving, scanning, scanned, then running, done or stopped once confirmed, with what its job has walked and the reason a stopped import gives.",
        params: "FfiLinkImportRef",
        result: "FfiLinkImportStatus",
        read: Some(Reading::LIVE),
        run: Run::Read(import_status),
    },
    Method {
        name: "garmin.connectKey",
        doc: "Keeps a Garmin Personal key the athlete pasted, after the athlete allows it on the phone. The answer names the status and the account, never the key.",
        params: "FfiLinkGarminKeyAsk",
        result: "FfiLinkGarminAnswer",
        read: None,
        run: Run::Phone {
            kind: super::phone_ask::Kind::ConnectKey,
            writes: true,
        },
    },
    Method {
        name: "garmin.disconnect",
        doc: "Forgets the Garmin key on the phone. Rides already fetched stay.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkGarminAnswer",
        read: None,
        run: Run::Phone {
            kind: super::phone_ask::Kind::Disconnect,
            writes: true,
        },
    },
    Method {
        name: "garmin.state",
        doc: "Where the Garmin connector stands: connected, key needed or off, with the account when there is one, and the Garmin pull's phase and counts while a key is held.",
        params: "FfiLinkNoAsk",
        result: "FfiLinkGarminAnswer",
        read: Some(Reading::LIVE),
        run: Run::Phone {
            kind: super::phone_ask::Kind::State,
            writes: false,
        },
    },
];

fn method(name: &str) -> Option<&'static Method> {
    METHODS.iter().find(|method| method.name == name)
}

/// Whether the write channel, not the read channel, answers this method.
pub fn is_write(name: &str) -> bool {
    method(name).is_some_and(Method::is_write)
}

/// Whether the write is one on a spool, which runs without the engine lock.
pub fn is_spool(name: &str) -> bool {
    method(name).is_some_and(|method| matches!(method.run, Run::Spool(_) | Run::SpoolRaw(_)))
}

/// The kind of phone-answered request `name` is, if it is one.
pub fn phone_kind(name: &str) -> Option<super::phone_ask::Kind> {
    match method(name).map(|method| &method.run) {
        Some(Run::Phone { kind, .. }) => Some(*kind),
        _ => None,
    }
}

/// The key a `garmin.connectKey` ask carries.
pub fn garmin_key_of(ask: Value) -> Result<String, String> {
    let ask: FfiLinkGarminKeyAsk = params(ask)?;
    Ok(ask.key)
}

/// Whether the method is a spool method whose answer is raw bytes.
pub fn is_spool_bytes(name: &str) -> bool {
    method(name).is_some_and(|method| matches!(method.run, Run::SpoolRaw(_)))
}

/// The text of `web/connect/methods.json`: the newest and oldest version and
/// the table.
pub fn methods_json() -> String {
    let methods: Vec<Value> = METHODS
        .iter()
        .map(|method| {
            json!({
                "name": method.name,
                "doc": method.doc,
                "params": method.params,
                "result": method.result,
                "write": method.is_write(),
                "reads": method.read.map_or_else(Vec::new, |read| {
                    read.reads.iter().map(|domain| domain.name()).collect()
                }),
                "item": method.read.and_then(|read| read.item).map(|(domain, argument)| {
                    json!({ "domain": domain.name(), "argument": argument })
                }),
                "clock": method.read.map_or(&[][..], |read| read.clock),
                "hold": method.read.map(|read| read.hold.name()),
            })
        })
        .collect();
    let mut text = serde_json::to_string_pretty(&json!({
        "protocol": PROTOCOL_VERSION,
        "minProtocol": MIN_PROTOCOL_VERSION,
        "itemOmits": { "topLevel": LIBRARY_COUNTS, "anyDepth": LIBRARY_RANKS },
        "methods": methods,
    }))
    .expect("a table of strings serialises");
    text.push('\n');
    text
}

pub use veloq_link::frames::{
    FRAME_BYTES, FRAME_GZIP, FRAME_HEADER_BYTES, FRAME_LAST, FRAME_RAW, FRAME_VERSION, GZIP_OVER,
    frame_id, frames, raw_frames,
};

/// One message to write to the data channel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub binary: bool,
    pub bytes: Vec<u8>,
}

/// The request id a message carries: a frame's header names it, and a text
/// reply is the reply itself.
pub fn reply_id(message: &Message) -> Option<u32> {
    if message.binary {
        let bytes = message.bytes.get(2..6)?;
        return Some(u32::from_be_bytes(bytes.try_into().ok()?));
    }
    #[derive(Deserialize)]
    struct Replied {
        id: Option<u64>,
    }
    serde_json::from_slice::<Replied>(&message.bytes)
        .ok()?
        .id
        .and_then(frame_id)
}

/// A reply as the messages that carry it in the format of protocol `wire`: the
/// frames of [`frames`] from [`FRAMED_FROM`], and before that the reply text as
/// one text message.
pub fn messages(reply: &str, wire: u32) -> Vec<Message> {
    if wire >= FRAMED_FROM {
        return frames(reply)
            .into_iter()
            .map(|bytes| Message {
                binary: true,
                bytes,
            })
            .collect();
    }
    vec![Message {
        binary: false,
        bytes: reply.as_bytes().to_vec(),
    }]
}

#[derive(Deserialize)]
struct Request {
    id: u64,
    method: String,
    #[serde(default)]
    params: Value,
    /// The digest of the result the client holds for this method and
    /// arguments. Only a read looks at it.
    #[serde(default)]
    have: Option<String>,
}

#[path = "periods.rs"]
mod periods;
pub use periods::*;

fn params<T: for<'de> Deserialize<'de>>(params: Value) -> Result<T, String> {
    let params = if params.is_null() { json!({}) } else { params };
    serde_json::from_value(params).map_err(|error| format!("bad params: {error}"))
}

fn to_result<T: Serialize>(value: &T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|error| error.to_string())
}

/// The figures a link answer carries that are read off the whole library: a
/// count of the library at the top of the answer, and a rank among all sections
/// at any depth. They move when any item is written, so they are left out of
/// every answer about one item. A nested count belongs to the nested item and
/// stays.
pub const LIBRARY_COUNTS: [&str; 2] = ["activityCount", "sectionCount"];
/// The ranks among all sections, which are left out at any depth of an answer.
pub const LIBRARY_RANKS: [&str; 2] = ["rankScore", "sportRankScore"];

/// Leaves the library figures out of a link answer about one item.
pub fn drop_library_figures(answer: &mut Value) {
    if let Value::Object(map) = answer {
        for name in LIBRARY_COUNTS {
            map.remove(name);
        }
    }
    drop_rank_scores(answer);
}

fn drop_rank_scores(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for name in LIBRARY_RANKS {
                map.remove(name);
            }
            map.values_mut().for_each(drop_rank_scores);
        }
        Value::Array(items) => items.iter_mut().for_each(drop_rank_scores),
        _ => {}
    }
}

/// The answer a link client gets for `method`. A read that declares an `item`
/// answers from that item's rows and the settings, so storing one unrelated
/// activity moves no other item's answer, and its figures read off the whole
/// library are left out. The phone's screens read the same records through FFI,
/// where every read is asked fresh, and keep the figures.
fn link_answer(method: &Method, mut answer: Value) -> Value {
    if method.read.is_some_and(|read| read.item.is_some()) {
        drop_library_figures(&mut answer);
    }
    answer
}

/// The changes since the copy the client holds. Settling the revision writes
/// the clock, so the phone runs this on its settings write connection.
fn sync_changes(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkChangesAsk = params(ask)?;
    let changes =
        crate::persistence::link_feed::changes_since(conn, &ask.epoch, i64::from(ask.revision))
            .map_err(|error| error.to_string())?;
    let mut changed = std::collections::HashMap::new();
    let mut gone = std::collections::HashMap::new();
    let mut domains = Vec::new();
    for domain in changes.domains {
        let name = domain.domain.name().to_owned();
        domains.push(name.clone());
        if !domain.items.is_empty() {
            changed.insert(name.clone(), domain.items);
        }
        if !domain.gone.is_empty() {
            gone.insert(name, domain.gone);
        }
    }
    to_result(&FfiLinkChanges {
        epoch: changes.epoch,
        revision: u32::try_from(changes.revision).unwrap_or(u32::MAX),
        reset: changes.reset,
        domains,
        changed,
        gone,
    })
}

/// Where the phone's direct listener is open, while it is.
static DIRECT_ADDRESS: std::sync::Mutex<Option<std::net::SocketAddr>> = std::sync::Mutex::new(None);

/// Set where the hello says the direct listener is open, or nothing when it is
/// closed.
pub fn set_direct_address(address: Option<std::net::SocketAddr>) {
    *DIRECT_ADDRESS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = address;
}

/// Where the direct listener is open, while it is.
pub fn direct_address() -> Option<std::net::SocketAddr> {
    *DIRECT_ADDRESS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// The name the phone gives itself in its hello.
static DEVICE_NAME: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

/// Set the name the hello answer carries. An empty or blank name clears it.
pub fn set_device_name(name: &str) {
    let mut held = DEVICE_NAME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    name.trim().clone_into(&mut held);
}

fn hello(_conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkHello = params(ask)?;
    let oldest = ask.min_protocol.unwrap_or(ask.protocol);
    let protocol = negotiate(oldest, ask.protocol).ok_or_else(|| VERSION.to_owned())?;
    let name = DEVICE_NAME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();
    to_result(&hello_answer(&name, protocol, direct_address()))
}

/// The hello answer for a phone called `name` speaking `protocol`, which
/// carries no name when it is blank and no direct address when `direct` is none.
pub(crate) fn hello_answer(
    name: &str,
    protocol: u32,
    direct: Option<std::net::SocketAddr>,
) -> FfiLinkHelloAnswer {
    let name = name.trim();
    FfiLinkHelloAnswer {
        protocol,
        min_protocol: MIN_PROTOCOL_VERSION,
        max_protocol: PROTOCOL_VERSION,
        app: env!("CARGO_PKG_VERSION").to_owned(),
        methods: METHODS
            .iter()
            .map(|method| method.name.to_owned())
            .collect(),
        device: (!name.is_empty()).then(|| name.to_owned()),
        direct: direct.map(FfiLinkDirect::from),
    }
}

/// The deepest zoom a heatmap tile is drawn at, and the shallowest.
const HEATMAP_ZOOMS: std::ops::RangeInclusive<u32> = 1..=17;

/// The phone's map read with its line layers left out. The layers are
/// fetched by URL as GeoJSON written in Rust, so no polyline crosses the link.
fn map_screen(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkMapAsk = params(ask)?;
    let screen = crate::persistence::screens::pooled::map_screen_data(
        conn,
        crate::ffi_types::int_from_wire(ask.start_date),
        crate::ffi_types::int_from_wire(ask.end_date),
        ask.sport_types,
        ask.distance_band,
        ask.is_metric,
        crate::persistence::screens::pooled::MapLayers::default(),
        ask.name_needle,
    );
    let route_generation = crate::persistence::route_lines::pooled::counted_generation(conn)
        .ok()
        .flatten()
        .map(|(generation, _)| generation as f64);
    let section_stamp = crate::persistence::read_cache::stamp(conn).map(|stamp| stamp as f64);
    to_result(&FfiLinkMapScreen {
        screen,
        route_generation,
        section_stamp,
    })
}

fn geo_route_lines(conn: &Connection, ask: Value) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let text = crate::basemap::route_lines_collection(conn).map_err(|error| error.to_string())?;
    to_result(&FfiLinkGeoText {
        text,
        packed_line: None,
    })
}

/// The lines of the activities the map filters keep, from the one filter `map.screen` reads
/// through, so the marks and the lines cannot disagree.
fn geo_tracks(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoTracksAsk = params(ask)?;
    let filter = crate::persistence::screens::pooled::MapFilter::new(
        ask.sport_types,
        ask.distance_band,
        ask.is_metric,
        &ask.name_needle,
    );
    let kept = crate::persistence::screens::pooled::map_kept_activities(
        conn,
        crate::ffi_types::int_from_wire(ask.start_date),
        crate::ffi_types::int_from_wire(ask.end_date),
        &filter,
    )
    .map_err(|error| error.to_string())?;
    let layer = crate::basemap::tracks_collection(conn, &kept, ask.limit as usize);
    to_result(&FfiLinkGeoTracks {
        text: layer.text,
        count: layer.count,
        drawn: layer.drawn,
    })
}

/// One activity's stored line as the phone's `veloq-geo` track URL answers it.
fn geo_track(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::track_collection(conn, &ask.id),
    })
}

/// One activity's GPX file as the phone's own share builds it.
fn export_activity_gpx(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::persistence::export::{ActivityGpx, activity_gpx_file_from};

    let ask: FfiLinkActivityAsk = params(ask)?;
    let (outcome, file) = match activity_gpx_file_from(conn, &ask.id)? {
        ActivityGpx::Ready(file) => ("ready", Some(file)),
        ActivityGpx::NoTrack => ("noTrack", None),
        ActivityGpx::TrimmedAway => ("trimmedAway", None),
    };
    to_result(&FfiLinkActivityGpx {
        outcome: outcome.to_string(),
        file,
    })
}

/// One activity's FIT file as the phone's own share builds it.
fn export_activity_fit(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::persistence::export::{ActivityFit, activity_fit_file_from};

    let ask: FfiLinkActivityAsk = params(ask)?;
    let (outcome, file) = match activity_fit_file_from(conn, &ask.id)? {
        ActivityFit::Ready(file) => ("ready", Some(file)),
        ActivityFit::NoRows => ("noRows", None),
        ActivityFit::TrimmedAway => ("trimmedAway", None),
    };
    to_result(&FfiLinkActivityFit {
        outcome: outcome.to_string(),
        file,
    })
}

/// One route's representative track as the phone's GPX share writes it. An id that is not a route
/// is an error, so a line the trim removes is told apart from a route that is not there.
fn export_route_gpx(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    let file =
        crate::persistence::export::route_gpx_file_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkGpxFile { file })
}

/// One route's representative line as the phone's FIT share writes it.
fn export_route_fit(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    let file =
        crate::persistence::export::route_fit_course_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkFitFile { file })
}

/// One section's stored line as the phone's GPX share writes it.
fn export_section_gpx(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    let file =
        crate::persistence::export::section_gpx_file_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkGpxFile { file })
}

/// One section's stored line as the phone's FIT share writes it.
fn export_section_fit(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    let file =
        crate::persistence::export::section_fit_course_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkFitFile { file })
}

/// One activity's matched sections, its portions of them and its record
/// holdings, from the detail read's own fields.
fn geo_activity_overlay(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let detail = crate::persistence::screens::pooled::activity_detail_data(
        conn,
        &ask.id,
        MIN_ROUTE_ACTIVITIES,
    );
    let sections: Vec<_> = detail
        .matched_sections
        .iter()
        .map(|s| crate::basemap::OverlaySection {
            id: &s.id,
            name: s.name.as_deref(),
            polyline: &s.encoded_polyline,
        })
        .collect();
    let traces: Vec<(&str, &[u8])> = detail
        .section_traces
        .iter()
        .map(|t| (t.section_id.as_str(), t.encoded_coords.as_slice()))
        .collect();
    let encounters: Vec<_> = detail
        .encounters
        .iter()
        .map(|e| crate::basemap::OverlayEncounter {
            section_id: &e.section_id,
            direction: &e.direction,
            is_pr: e.is_pr,
        })
        .collect();
    let pr_ids: Vec<&str> = detail.pr_section_ids.iter().map(String::as_str).collect();
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::activity_overlay_features(&sections, &traces, &encounters, &pr_ids),
    })
}

fn geo_sections(conn: &Connection, ask: Value) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::sections_collection(conn),
    })
}

fn geo_route(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoGroupAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::route_feature(conn, &ask.group_id),
    })
}

fn geo_route_latest(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoGroupAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::route_latest_feature(conn, &ask.group_id),
    })
}

fn geo_route_attempts(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoGroupAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::route_attempts_collection(conn, &ask.group_id),
    })
}

fn geo_section(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoSectionLineAsk = params(ask)?;
    if !ask.packed {
        return to_result(&FfiLinkGeoText {
            text: crate::basemap::section_feature(conn, &ask.section_id),
            packed_line: None,
        });
    }
    let line = crate::persistence::sections::geometry::stored_line(conn, &ask.section_id)?;
    let line = crate::persistence::screens::capped_line(&line, ask.max_points as usize);
    to_result(&FfiLinkGeoText {
        text: String::new(),
        packed_line: Some(crate::persistence::codec::pack_line(&line)),
    })
}

fn nearby_places(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkNearbyAsk = params(ask)?;
    if !ask.latitude.is_finite() || !ask.longitude.is_finite() {
        return Err("the point is not finite".to_owned());
    }
    to_result(&FfiLinkNearbyPlaces {
        places: crate::persistence::nearby_routes::pooled::nearby_places(
            conn,
            ask.latitude,
            ask.longitude,
            &ask.sport,
            crate::persistence::nearby_routes::ALL_KINDS,
            ask.followed_route_id.as_deref(),
            crate::persistence::nearby_routes::LineAsk {
                max_points: ask.max_points,
                packed: ask.packed,
            },
        ),
    })
}

fn geo_section_version(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoSectionVersionAsk = params(ask)?;
    if !ask.version.is_finite() || ask.version.fract() != 0.0 {
        return Err("version is not a whole number".to_owned());
    }
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::section_version_feature(
            conn,
            &ask.section_id,
            crate::ffi_types::int_from_wire(ask.version),
        ),
    })
}

fn geo_section_passes(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoSectionAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::section_passes_collection(conn, &ask.section_id),
    })
}

/// The tile the heatmap serves over a base, as the phone's own tile source
/// answers it, so a tile the pass drew is the same bytes on both.
fn heatmap_tile(_conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkHeatmapTileAsk = params(ask)?;
    let base = crate::tiles::HeatmapBase::from_name(&ask.base)
        .ok_or_else(|| format!("no heatmap base {}", ask.base))?;
    if !HEATMAP_ZOOMS.contains(&ask.z) {
        return Err(format!("zoom {} is outside the heatmap's range", ask.z));
    }
    let z = ask.z as u8;
    let span = 1u32 << z;
    if ask.x >= span || ask.y >= span {
        return Err(format!("tile {z}/{}/{} is off the world", ask.x, ask.y));
    }
    to_result(&FfiLinkHeatmapTile {
        png: crate::basemap::heatmap_tile(base, z, ask.x, ask.y),
    })
}

/// What lies under a click on the heatmap, as the phone's own tap reads it.
fn heatmap_under_point(_conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkHeatmapUnderPointAsk = params(ask)?;
    if !HEATMAP_ZOOMS.contains(&ask.zoom) {
        return Err(format!("zoom {} is outside the heatmap's range", ask.zoom));
    }
    if !ask.latitude.is_finite()
        || !ask.longitude.is_finite()
        || ask.latitude.abs() > 90.0
        || ask.longitude.abs() > 180.0
    {
        return Err("the point is not a coordinate".to_owned());
    }
    let found = crate::persistence::under_point::activities_under_point(
        ask.latitude,
        ask.longitude,
        ask.zoom as u8,
    )
    .map_err(|error| error.to_string())?;
    to_result(&found)
}

fn heatmap_progress(_conn: &Connection, ask: Value) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let (processed, total) = crate::objects::tiles::tile_generation_progress();
    to_result(&FfiLinkHeatmapProgress { processed, total })
}

fn feed_page(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkFeedPageAsk = params(ask)?;
    let query = crate::FfiActivityBodiesQuery {
        oldest_ts: ask.oldest_ts,
        newest_ts: ask.newest_ts,
        needle: ask.needle,
        sport_families: ask.sport_families,
        offset: ask.offset,
        limit: Some(ask.limit.unwrap_or(MAX_PAGE).min(MAX_PAGE)),
        min_distance: ask.min_distance,
        max_distance: ask.max_distance,
        min_moving_time: ask.min_moving_time,
        max_moving_time: ask.max_moving_time,
        sort: ask.sort,
        filters: ask.filters,
    };
    let page = crate::persistence::activities::pooled::feed_card_page(conn, &query)
        .map_err(|error| error.to_string())?;
    let family_counts = crate::persistence::activities::pooled::family_counts(conn, &query)
        .map_err(|error| error.to_string())?
        .into_iter()
        .map(|(family, count)| FfiLinkFamilyCount { family, count })
        .collect();
    if ask.lean {
        return to_result(&FfiLinkFeedPage {
            rows: page.cards.iter().map(FfiLinkLeanRow::from).collect(),
            cards: Vec::new(),
            matched_count: page.matched_count,
            has_more: page.has_more,
            previews: Vec::new(),
            family_counts,
        });
    }
    let previews = page
        .cards
        .iter()
        .filter(|card| card.has_gps)
        .filter_map(|card| crate::persistence::screens::pooled::preview_track(conn, &card.id))
        .collect();
    to_result(&FfiLinkFeedPage {
        cards: page.cards,
        matched_count: page.matched_count,
        has_more: page.has_more,
        previews,
        family_counts,
        rows: Vec::new(),
    })
}

fn feed_totals(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::persistence::activities::pooled::{TotalsOf, feed_totals};
    let ask: FfiLinkFeedTotalsAsk = params(ask)?;
    let query = crate::FfiActivityBodiesQuery {
        oldest_ts: ask.oldest_ts,
        newest_ts: ask.newest_ts,
        needle: ask.needle,
        sport_families: ask.sport_families,
        offset: 0,
        limit: None,
        min_distance: ask.min_distance,
        max_distance: ask.max_distance,
        min_moving_time: ask.min_moving_time,
        max_moving_time: ask.max_moving_time,
        sort: None,
        filters: ask.filters,
    };
    let of = match &ask.ids {
        Some(ids) if ids.len() > MAX_TOTAL_IDS => {
            return Err(format!("at most {MAX_TOTAL_IDS} ids may be totalled"));
        }
        Some(ids) => TotalsOf::Ids(ids),
        None => TotalsOf::Match(&query),
    };
    let totals = feed_totals(conn, of).map_err(|error| error.to_string())?;
    to_result(&totals)
}

fn feed_summary(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkSummaryAsk = params(ask)?;
    let (current_start, current_end, prev_start, prev_end) =
        crate::widget_snapshot::week_bounds(crate::ffi_types::int_from_wire(ask.now_wall_seconds));
    to_result(&crate::persistence::screens::pooled::summary_card(
        conn,
        current_start,
        current_end,
        prev_start,
        prev_end,
    ))
}

/// The series answer is `null` when the athlete has no wellness rows, as the
/// phone's read is `None`.
fn feed_sparklines(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkSparklinesAsk = params(ask)?;
    let lines = crate::persistence::wellness::pooled::sparklines_to(
        conn,
        ask.days,
        &crate::persistence::wellness::today_iso(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&lines)
}

fn feed_filter_bounds(conn: &Connection, ask: Value) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let bounds = crate::persistence::screens::pooled::feed_filter_bounds(conn)
        .map_err(|error| error.to_string())?;
    to_result(&bounds)
}

fn feed_highlights(conn: &Connection, ask: Value) -> Result<Value, String> {
    let mut ask: FfiLinkHighlightsAsk = params(ask)?;
    ask.ids.truncate(MAX_PAGE as usize);
    to_result(&crate::objects::activities::highlights_bundle(
        conn, &ask.ids,
    ))
}

fn activity_summary(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let detail = crate::persistence::screens::pooled::activity_detail_data(
        conn,
        &ask.id,
        MIN_ROUTE_ACTIVITIES,
    );
    to_result(&detail.summary)
}

fn activity_detail(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    to_result(&crate::persistence::screens::pooled::activity_detail_data(
        conn,
        &ask.id,
        MIN_ROUTE_ACTIVITIES,
    ))
}

fn activity_neighbours(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let neighbours = crate::persistence::activities::pooled::activity_neighbours(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkActivityNeighbours {
        newer: neighbours.newer,
        older: neighbours.older,
    })
}

fn activity_record(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let record = crate::persistence::activities::pooled::activity_record(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkActivityRecord { record })
}

/// The series the chart draws. An activity with none answers every series
/// empty, as the phone's read answers `None` and draws no chart. The cached
/// body's touch is a write, so the link leaves it to the phone.
fn activity_streams(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkStreamsAsk = params(ask)?;
    let mut types = ask.types;
    types.sort();
    let (streams, _) =
        crate::objects::activities::chart_streams_read(conn, &ask.id, &types.join(","), ask.packed)
            .map_err(|error| error.to_string())?;
    to_result(&streams.unwrap_or_default())
}

fn activity_range(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkRangeAsk = params(ask)?;
    let range = crate::persistence::fitness::activity_range::activity_range(
        conn, &ask.id, ask.from, ask.to,
    );
    to_result(&FfiLinkActivityRange { range })
}

fn activity_intervals(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let intervals = crate::persistence::intervals::activity_intervals(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkActivityIntervals { intervals })
}

fn activity_sections(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let names = crate::persistence::sections::named::pooled::overlay_names(conn);
    let sections = crate::persistence::sections::queries::pooled::custom_sections_naming_activity(
        conn, &ask.id, &names,
    )
    .into_iter()
    .map(crate::FfiSection::from)
    .collect();
    to_result(&FfiLinkActivitySections { sections })
}

/// The routes and sections lists, paged as the phone pages them. A page is cut
/// to [`MAX_PAGE`] rows of each list.
fn routes_screen(conn: &Connection, ask: Value) -> Result<Value, String> {
    let mut query: crate::FfiRoutesScreenQuery = params(ask)?;
    query.group_limit = query.group_limit.min(MAX_PAGE);
    query.section_limit = query.section_limit.min(MAX_PAGE);
    to_result(&crate::persistence::pooled_routes_screen_data(conn, query))
}

fn known_route(conn: &Connection, id: &str) -> Result<(), String> {
    crate::persistence::routes::pooled::group_by_id(conn, id)
        .map(|_| ())
        .ok_or_else(|| format!("unknown route: {id}"))
}

fn known_section(conn: &Connection, id: &str) -> Result<(), String> {
    crate::persistence::sections::queries::pooled::section_raw(conn, id)
        .map(|_| ())
        .ok_or_else(|| format!("unknown section: {id}"))
}

fn route_detail(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    to_result(&crate::persistence::screens::pooled::route_detail_data(
        conn, &ask.id,
    ))
}

/// The route's attempts with the delta curves computed. The ask runs on a
/// worker thread like every other, so a slow one holds no other ask back.
fn route_performance(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkPerformanceAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    to_result(
        &crate::persistence::screens::pooled::route_detail_performance_to(
            conn,
            &ask.id,
            ask.time_range_days,
            ask.time_range_end.map(|end| end as i64),
            ask.sport_filter.as_deref(),
            ask.highlight_activity_id.as_deref(),
            crate::persistence::sections::lap_curves::pooled::CurveRead::Computed,
        ),
    )
}

fn route_attempts(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkRouteAttemptsAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    to_result(&crate::FfiRoutePerformanceResult::from(
        crate::persistence::fitness::performances::route_performances_of(
            conn,
            &ask.id,
            ask.current_activity_id.as_deref(),
            ask.sport_type_filter.as_deref(),
        ),
    ))
}

/// A section that left the catalogue still answers with how it left; an id
/// that was never a section is an error.
fn section_detail(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let detail = crate::persistence::screens::pooled::section_detail_data(conn, &ask.id);
    if detail.section.is_none() && detail.retirement.is_none() {
        return Err(format!("unknown section: {}", ask.id));
    }
    to_result(&detail)
}

/// The section's attempts with the delta curves computed, on a worker thread
/// like every other ask.
fn section_performance(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkPerformanceAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    to_result(
        &crate::persistence::screens::pooled::section_detail_performance_to(
            conn,
            &ask.id,
            ask.time_range_days,
            ask.time_range_end.map(|end| end as i64),
            ask.sport_filter.as_deref(),
            ask.highlight_activity_id.as_deref(),
            crate::persistence::sections::lap_curves::pooled::CurveRead::Computed,
        ),
    )
}

/// The chosen laps' streams along the section's line. An answer that was held
/// is served as it was; the first ask decodes each lap's track and streams.
fn section_series(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkSeriesAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    let laps: Vec<(String, u32)> = ask
        .laps
        .into_iter()
        .map(|lap| (lap.activity_id, lap.start_index))
        .collect();
    let answer = crate::persistence::sections::lap_curves::pooled::cached_section_lap_series(
        conn,
        &ask.id,
        ask.sport_type.as_deref(),
        &laps,
        &ask.series,
    );
    to_result((*answer).as_ref().map_err(Clone::clone)?)
}

/// The chosen attempts' streams along the route's representative track.
fn route_series(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkSeriesAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    let laps: Vec<(String, u32)> = ask
        .laps
        .into_iter()
        .map(|lap| (lap.activity_id, lap.start_index))
        .collect();
    let answer = crate::persistence::sections::lap_curves::pooled::cached_route_lap_series(
        conn,
        &ask.id,
        ask.sport_type.as_deref(),
        &laps,
        &ask.series,
    );
    to_result((*answer).as_ref().map_err(Clone::clone)?)
}

/// One section's standing, projected from the performance read the detail
/// screen makes, so no figure is computed a second time. The lap curves are
/// not asked for.
fn section_standing(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkSectionStandingAsk = params(ask)?;
    let section = crate::persistence::sections::queries::pooled::section_raw(conn, &ask.id)
        .ok_or_else(|| format!("unknown section: {}", ask.id))?;
    let name = section.name.clone().or_else(|| {
        crate::persistence::sections::named::pooled::overlay_names_for(conn, &[ask.id.as_str()])
            .remove(&ask.id)
    });
    let data = crate::persistence::screens::pooled::section_detail_performance_to(
        conn,
        &ask.id,
        ask.time_range_days,
        ask.time_range_end.map(|end| end as i64),
        ask.sport_filter.as_deref(),
        None,
        crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
    );
    let limit = ask.recent_limit.unwrap_or(MAX_PAGE).min(MAX_PAGE) as usize;
    let (best, recent, trend) = standing_parts(&data, limit, ask.time_range_days);
    // Counted over the whole record in the sport the answer names. The window
    // only narrows the attempts and the trend shown beside the count.
    let whole = crate::persistence::fitness::performances::pooled::cached_section_performances(
        conn,
        &ask.id,
        data.sport_type.as_deref(),
    );
    let traversals: usize = [false, true]
        .into_iter()
        .map(|reverse| crate::persistence::records::charted_laps(&whole, reverse).len())
        .sum();
    to_result(&FfiLinkSectionStanding {
        id: ask.id.clone(),
        name,
        sport_type: data.sport_type.clone(),
        distance_meters: section.distance_meters,
        elevation_gain_m: section.elevation_gain_m,
        traversal_count: u32::try_from(traversals).unwrap_or(u32::MAX),
        best,
        recent,
        trend,
    })
}

/// The best, the newest attempts and the trend of a performance read, the
/// projection a section and a route standing share.
fn standing_parts(
    data: &crate::FfiSectionPerformanceData,
    limit: usize,
    window_days: u32,
) -> (
    FfiLinkSectionBests,
    Vec<FfiLinkSectionAttempt>,
    FfiLinkSectionTrend,
) {
    let mut recent: Vec<FfiLinkSectionAttempt> = data
        .chart_data
        .points
        .iter()
        .map(|point| FfiLinkSectionAttempt {
            activity_id: point.activity_id.clone(),
            activity_name: point.activity_name.clone(),
            date: crate::WholeNumber(crate::ffi_types::int_from_wire(point.activity_date)),
            time_secs: f64::from(point.section_time),
            speed: point.speed,
            direction: point.direction.clone(),
        })
        .collect();
    recent.sort_by_key(|attempt| std::cmp::Reverse(attempt.date));
    recent.truncate(limit);
    let best = |record: &Option<crate::SectionPerformanceRecord>, is_record: bool| {
        record.as_ref().map(|r| FfiLinkSectionBest {
            activity_id: r.activity_id.clone(),
            activity_name: r.activity_name.clone(),
            date: r.activity_date,
            time_secs: r.best_time,
            is_record,
        })
    };
    let direction = |stats: &Option<crate::DirectionStats>,
                     curve: &Option<Vec<crate::FfiTrendBandPoint>>| {
        let stats = stats.as_ref().filter(|s| s.count > 0)?;
        Some(FfiLinkSectionDirectionTrend {
            count: stats.count,
            avg_time_secs: stats.avg_time,
            trend_start_secs: curve.as_ref().and_then(|c| c.first()).map(|p| p.value),
            trend_end_secs: curve.as_ref().and_then(|c| c.last()).map(|p| p.value),
        })
    };
    (
        FfiLinkSectionBests {
            forward: best(
                &data.performances.best_forward_record,
                data.best_forward_is_record,
            ),
            reverse: best(
                &data.performances.best_reverse_record,
                data.best_reverse_is_record,
            ),
        },
        recent,
        FfiLinkSectionTrend {
            window_days,
            forward: direction(
                &data.performances.forward_stats,
                &data.trend_curves.forward_time,
            ),
            reverse: direction(
                &data.performances.reverse_stats,
                &data.trend_curves.reverse_time,
            ),
        },
    )
}

/// One route's standing, projected from the performance read the route screen
/// makes. The lap curves are not asked for.
fn route_standing(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkSectionStandingAsk = params(ask)?;
    let group = crate::persistence::routes::pooled::group_by_id(conn, &ask.id)
        .ok_or_else(|| format!("unknown route: {}", ask.id))?;
    let data = crate::persistence::screens::pooled::route_detail_performance_to(
        conn,
        &ask.id,
        ask.time_range_days,
        ask.time_range_end.map(|end| end as i64),
        ask.sport_filter.as_deref(),
        None,
        crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
    );
    let limit = ask.recent_limit.unwrap_or(1).min(MAX_PAGE) as usize;
    let (best, recent, trend) = standing_parts(&data, limit, ask.time_range_days);
    let attempts = [
        &data.performances.forward_stats,
        &data.performances.reverse_stats,
    ]
    .into_iter()
    .flatten()
    .map(|stats| stats.count)
    .sum();
    let distance_meters =
        crate::persistence::activities::pooled::metrics_of(conn, &group.representative_id)
            .map(|metrics| metrics.distance);
    to_result(&FfiLinkRouteStanding {
        id: ask.id.clone(),
        name: group.custom_name.clone(),
        sport_type: data.sport_type.clone(),
        distance_meters,
        attempts,
        best,
        recent,
        trend,
    })
}

/// Every `step`th of `count` indices, the first and last included, so at most
/// `limit` of them.
fn thinned_indices(count: usize, limit: usize) -> Vec<usize> {
    if count <= limit {
        return (0..count).collect();
    }
    (0..limit).map(|i| i * (count - 1) / (limit - 1)).collect()
}

/// One activity's preview: its metrics row, a thinned track and elevation
/// profile, its sections and its route, all from the detail read's own fields.
fn activity_preview(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let metrics = crate::persistence::activities::pooled::metrics_of(conn, &ask.id)
        .ok_or_else(|| format!("unknown activity: {}", ask.id))?;
    let detail = crate::persistence::screens::pooled::activity_detail_data(
        conn,
        &ask.id,
        MIN_ROUTE_ACTIVITIES,
    );
    let points =
        crate::persistence::activities::pooled::gps_track(conn, &ask.id).unwrap_or_default();
    let track: Vec<crate::GpsPoint> = thinned_indices(points.len(), PREVIEW_TRACK_POINTS)
        .into_iter()
        .map(|i| points[i])
        .collect();
    let profile: Vec<f64> = if points.iter().any(|p| p.elevation.is_some()) {
        thinned_indices(points.len(), PREVIEW_PROFILE_POINTS)
            .into_iter()
            .filter_map(|i| points[i].elevation)
            .collect()
    } else {
        Vec::new()
    };
    let sections = detail
        .encounters
        .iter()
        .map(|e| FfiLinkPreviewSection {
            id: e.section_id.clone(),
            name: e.section_name.clone(),
            direction: e.direction.clone(),
            distance_meters: e.distance_meters,
            lap_time_secs: e.lap_time,
            is_record: e.is_pr,
        })
        .collect();
    let route = detail.route_groups.first().map(|group| {
        let times =
            crate::persistence::activities::pooled::metrics_for_ids(conn, &group.activity_ids);
        let faster = times
            .values()
            .filter(|m| m.moving_time < metrics.moving_time)
            .count();
        FfiLinkPreviewRoute {
            id: group.group_id.clone(),
            name: group.custom_name.clone(),
            rank: u32::try_from(faster + 1).unwrap_or(u32::MAX),
            attempts: u32::try_from(group.activity_ids.len()).unwrap_or(u32::MAX),
            excluded: crate::persistence::routes::pooled::excluded_route_activity_ids(
                conn,
                &group.group_id,
            )
            .iter()
            .any(|id| id == &ask.id),
        }
    });
    let sources = crate::persistence::export::activity_export_sources(conn, &ask.id);
    to_result(&FfiLinkActivityPreview {
        id: metrics.activity_id.clone(),
        has_gps_track: sources.has_gps_track,
        has_samples: sources.has_samples,
        name: metrics.name.clone(),
        sport_type: metrics.sport_type.clone(),
        date: crate::WholeNumber(metrics.date),
        distance_meters: metrics.distance,
        moving_time_secs: f64::from(metrics.moving_time),
        elevation_gain_m: metrics.elevation_gain,
        avg_hr: metrics.avg_hr,
        avg_power: metrics.avg_power,
        training_load: metrics.training_load,
        track: if track.len() < 2 {
            Vec::new()
        } else {
            crate::persistence::codec::encode_polyline(&track)
        },
        profile,
        sections,
        route,
    })
}

/// The track the section's ends are dragged along: the reference activity's, with the range the
/// line holds on it.
fn section_extension_track(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let config = crate::persistence::settings::section_config_from(conn)
        .map_err(|error| error.to_string())?;
    let (track, start, end) =
        crate::persistence::sections::queries::pooled::section_extension_track(
            conn, &ask.id, &config,
        )?;
    let activity_id: String = conn
        .query_row(
            "SELECT representative_activity_id FROM sections WHERE id = ?",
            [&ask.id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkSectionExtension {
        activity_id,
        encoded_track: crate::persistence::codec::encode_polyline(&track),
        section_start_idx: start,
        section_end_idx: end,
    })
}

fn section_history(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let detail = crate::persistence::screens::pooled::section_detail_data(conn, &ask.id);
    if detail.section.is_none() && detail.retirement.is_none() {
        return Err(format!("unknown section: {}", ask.id));
    }
    let mut seen = std::collections::HashSet::new();
    let ids: Vec<String> = detail
        .history
        .iter()
        .filter_map(|event| event.details.as_ref())
        .flat_map(|details| details.around.iter().take(LEDGER_CHIPS_PER_ROW))
        .filter(|id| seen.insert((*id).clone()))
        .cloned()
        .collect();
    let named = crate::persistence::strength::pooled::activity_names(conn, &ids)
        .map_err(|error| error.to_string())?;
    let names = ids
        .into_iter()
        .filter_map(|id| {
            let (name, date) = named.get(&id)?;
            Some(crate::FfiActivityName {
                name: name.clone(),
                date: *date as f64,
                activity_id: id,
            })
        })
        .collect();
    to_result(&FfiLinkSectionHistory {
        history: detail.history,
        geometry_versions: detail.geometry_versions,
        pinned_version: detail.pinned_version,
        names,
    })
}

fn section_excluded(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    to_result(&FfiLinkSectionExcluded {
        activity_ids: crate::persistence::sections::queries::pooled::excluded_activity_ids(
            conn, &ask.id,
        ),
    })
}

fn sections_retired(conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&*crate::persistence::screens::pooled::retired_map_data(
        conn,
    ))
}

fn sections_names(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let names = crate::persistence::sections::named::pooled::named_corridors(conn)
        .into_iter()
        .map(crate::FfiNamedCorridor::from)
        .collect();
    to_result(&FfiLinkNamedCorridors { names })
}

fn activity_exercise_sets(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let session = crate::objects::strength::exercise_session_from(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&session)
}

/// The insights bundle. The week windows are the engine's: whatever the ask
/// carries in them is replaced from its clock, as the phone's own read does.
fn insights_data(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: crate::FfiInsightsParams = params(ask)?;
    let ask = crate::objects::fitness::with_week_bounds(ask);
    to_result(&crate::persistence::screens::pooled::insights_data(
        conn, &ask,
    ))
}

fn insights_planned_events(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkPlannedEventsAsk = params(ask)?;
    let events = crate::persistence::calendar::pooled::planned_events(
        conn,
        crate::ffi_types::int_from_wire(ask.oldest_ts),
        crate::ffi_types::int_from_wire(ask.newest_ts),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkPlannedEvents { events })
}

fn calendar_screen(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::persistence::screens::pooled::CalendarScreenError;
    let ask: crate::FfiCalendarScreenAsk = params(ask)?;
    match crate::persistence::screens::pooled::calendar_screen_data(conn, &ask) {
        Ok(screen) => to_result(&screen),
        Err(CalendarScreenError::BadWindow(reason)) => Err(bad(reason)),
        Err(CalendarScreenError::Database(error)) => Err(error.to_string()),
    }
}

fn insights_workout_sections(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkWorkoutSectionsAsk = params(ask)?;
    let sections =
        crate::objects::sections::workout_sections_read(conn, &ask.sport_type, ask.limit);
    to_result(&FfiLinkWorkoutSections { sections })
}

fn bad(reason: &str) -> String {
    format!("bad params: {reason}")
}

/// The whole-second window the phone's own reads take, refused when it ends
/// before it starts or is not a number.
fn seconds_window(start: f64, end: f64) -> Result<(i64, i64), String> {
    if !start.is_finite() || !end.is_finite() {
        return Err(bad("a window edge is not a number"));
    }
    if end < start {
        return Err(bad("the window ends before it starts"));
    }
    Ok((
        crate::ffi_types::int_from_wire(start),
        crate::ffi_types::int_from_wire(end),
    ))
}

/// A window in days, 0 for all time.
fn day_window(days: f64) -> Result<i64, String> {
    if !days.is_finite() || days < 0.0 {
        return Err(bad("days is negative or not a number"));
    }
    Ok(crate::ffi_types::int_from_wire(days))
}

fn iso_day(day: &str) -> Result<chrono::NaiveDate, String> {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .map_err(|_| bad(&format!("{day:?} is not a YYYY-MM-DD day")))
}

fn fitness_screen(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkFitnessScreenAsk = params(ask)?;
    let screen = crate::persistence::screens::pooled::fitness_screen_data(
        conn,
        &crate::persistence::wellness::today_iso(),
        &ask.span_days,
        &ask.windows,
    )
    .map_err(|error| error.to_string())?;
    to_result(&screen)
}

fn fitness_wellness(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkWellnessAsk = params(ask)?;
    if iso_day(&ask.newest)? < iso_day(&ask.oldest)? {
        return Err(bad("the window ends before it starts"));
    }
    let days =
        crate::persistence::wellness::pooled::days_with_coverage(conn, &ask.oldest, &ask.newest)
            .map_err(|error| error.to_string())?;
    to_result(&days)
}

fn fitness_loads(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkLoadsAsk = params(ask)?;
    let (start, end) = seconds_window(ask.start_ts, ask.end_ts)?;
    let days =
        crate::persistence::fitness::derivations::pooled::daily_activity_loads(conn, start, end);
    to_result(&FfiLinkDayLoads::of(days))
}

fn fitness_totals(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkTotalsAsk = params(ask)?;
    let (start, end) = seconds_window(ask.start_ts, ask.end_ts)?;
    let today =
        chrono::NaiveDate::parse_from_str(&crate::persistence::wellness::today_iso(), "%Y-%m-%d")
            .map_err(|error| error.to_string())?;
    let totals = crate::persistence::fitness::derivations::pooled::totals_series(
        conn,
        start,
        end,
        ask.bucket,
        &ask.sport_families,
        today,
    )
    .map_err(|reason| bad(&reason))?;
    to_result(&totals)
}

fn fitness_activities(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivitiesAsk = params(ask)?;
    let (start, end) = seconds_window(ask.start_ts, ask.end_ts)?;
    let columns = crate::persistence::fitness::activity_columns::activity_columns(
        conn,
        start,
        end,
        &ask.sport_families,
        ask.pair,
    )
    .map_err(|error| error.to_string())?;
    to_result(&columns)
}

fn fitness_zones(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkZonesAsk = params(ask)?;
    let (start, end) = seconds_window(ask.start_ts, ask.end_ts)?;
    let zones = crate::persistence::fitness::derivations::pooled::zone_distribution_named(
        conn,
        &ask.sport_type,
        &ask.zone_type,
        start,
        end,
    );
    to_result(&zones)
}

fn fitness_zone_series(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkZoneSeriesAsk = params(ask)?;
    let (start, end) = seconds_window(ask.start_ts, ask.end_ts)?;
    let bucket = crate::persistence::fitness::derivations::pooled::ZoneBucket::parse(&ask.bucket)
        .ok_or_else(|| bad("bucket is week or month"))?;
    let series = crate::persistence::fitness::derivations::pooled::zone_series(
        conn,
        &ask.sport_type,
        &ask.zone_type,
        start,
        end,
        bucket,
    )?;
    to_result(&series)
}

/// The wall-clock second a curve window ends at, when the ask names one.
fn window_end(end_ts: Option<f64>) -> Result<Option<i64>, String> {
    match end_ts {
        None => Ok(None),
        Some(end) if end.is_finite() => Ok(Some(crate::ffi_types::int_from_wire(end))),
        Some(_) => Err(bad("endTs is not a number")),
    }
}

fn fitness_power_curve(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkPowerCurveAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let end = window_end(ask.end_ts)?;
    let (_, curve) = crate::persistence::curves::pooled::power_curve_ending(
        conn,
        &ask.sport,
        days,
        end,
        crate::widget_snapshot::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkPowerCurve { curve })
}

fn fitness_pace_curve(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkPaceCurveAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let end = window_end(ask.end_ts)?;
    let (_, curve) = crate::persistence::curves::pooled::pace_curve_ending(
        conn,
        &ask.sport,
        days,
        ask.gap,
        end,
        crate::widget_snapshot::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkPaceCurve { curve })
}

fn fitness_hr_curve(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkHeartRateCurveAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let clock = crate::widget_snapshot::Clock::now();
    let end = window_end(ask.end_ts)?.unwrap_or(clock.now_wall_seconds);
    let curve = crate::persistence::fitness::hr_curve::heart_rate_curve_ending(
        conn,
        &ask.sport,
        days,
        end,
        clock.now_seconds,
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkHeartRateCurve { curve })
}

fn fitness_curve_set(conn: &Connection, ask: Value) -> Result<Value, String> {
    use super::curve_set::{FfiLinkCurveSetAsk, MAX_WINDOWS, Window, curve_set};
    let ask: FfiLinkCurveSetAsk = params(ask)?;
    if ask.windows.is_empty() || ask.windows.len() > MAX_WINDOWS {
        return Err(bad(&format!("windows takes one to {MAX_WINDOWS}")));
    }
    let windows = ask
        .windows
        .iter()
        .map(|window| {
            Ok(Window {
                days: day_window(window.days)?,
                end: window_end(window.end_ts)?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let set = curve_set(
        conn,
        ask.kind,
        &ask.sport,
        ask.gap,
        &windows,
        crate::widget_snapshot::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&set)
}

fn compare_ids(ids: &[String]) -> Result<(), String> {
    use super::compare::{MAX_IDS, MIN_IDS};
    if (MIN_IDS..=MAX_IDS).contains(&ids.len()) {
        Ok(())
    } else {
        Err(bad(&format!("ids takes {MIN_IDS} to {MAX_IDS}")))
    }
}

fn compare_series(conn: &Connection, ask: Value) -> Result<Value, String> {
    use super::compare::{FfiLinkCompareSeriesAsk, MAX_POINTS};
    let ask: FfiLinkCompareSeriesAsk = params(ask)?;
    compare_ids(&ask.ids)?;
    if ask.types.is_empty() {
        return Err(bad("types takes at least one"));
    }
    if !(1..=MAX_POINTS).contains(&ask.points) {
        return Err(bad(&format!("points takes 1 to {MAX_POINTS}")));
    }
    let series = super::compare::compare_series(conn, &ask).map_err(|error| error.to_string())?;
    to_result(&series)
}

fn compare_curves(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: super::compare::FfiLinkCompareCurvesAsk = params(ask)?;
    compare_ids(&ask.ids)?;
    let curves = super::compare::compare_curves(conn, &ask).map_err(|error| error.to_string())?;
    to_result(&curves)
}

fn fitness_best_efforts(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkBestEffortsAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let end = window_end(ask.end_ts)?;
    let data = crate::persistence::screens::pooled::best_efforts_data_ending(
        conn,
        days,
        end,
        crate::widget_snapshot::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&data)
}

fn strength_screen(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkStrengthAsk = params(ask)?;
    let (start, end, weeks) = crate::objects::strength::screen_windows(
        crate::ffi_types::int_from_wire(ask.now_wall_seconds),
        ask.period_days,
        STRENGTH_WEEKS,
    );
    let screen = crate::objects::strength::strength_screen_from(conn, start, end, weeks)
        .map_err(|error| error.to_string())?;
    let unit = athlete_unit(conn)?;
    to_result(&link_screen(screen, unit))
}

fn athlete_unit(conn: &Connection) -> Result<WeightUnit, String> {
    crate::persistence::strength_sessions::athlete_weight_unit_on(conn)
        .map_err(|error| error.to_string())
}

fn link_screen(screen: crate::FfiStrengthScreenData, unit: WeightUnit) -> FfiLinkStrengthScreen {
    FfiLinkStrengthScreen {
        weight_symbol: unit.symbol().to_string(),
        summary: link_summary(screen.summary, unit),
        weekly: screen
            .weekly
            .into_iter()
            .map(|week| link_summary(week, unit))
            .collect(),
        progressions: screen.progressions,
        exercises: screen
            .exercises
            .into_iter()
            .map(|muscle| FfiLinkMuscleExercises {
                muscle_slug: muscle.muscle_slug,
                exercises: muscle
                    .exercises
                    .into_iter()
                    .map(|exercise| FfiLinkExerciseSummary {
                        exercise_name: exercise.exercise_name,
                        exercise_category: exercise.exercise_category,
                        total_sets: exercise.total_sets,
                        total_reps: exercise.total_reps,
                        volume: display_weight(exercise.volume_kg, unit),
                        activity_count: exercise.activity_count,
                        is_primary: exercise.is_primary,
                    })
                    .collect(),
            })
            .collect(),
        owed_count: screen.owed_count,
    }
}

fn link_summary(summary: crate::FfiStrengthSummary, unit: WeightUnit) -> FfiLinkStrengthSummary {
    FfiLinkStrengthSummary {
        start_ts: summary.start_ts,
        muscle_volumes: summary
            .muscle_volumes
            .into_iter()
            .map(|muscle| FfiLinkMuscleVolume {
                slug: muscle.slug,
                primary_sets: muscle.primary_sets,
                secondary_sets: muscle.secondary_sets,
                weighted_sets: muscle.weighted_sets,
                total_reps: muscle.total_reps,
                volume: display_weight(muscle.volume_kg, unit),
                exercise_names: muscle.exercise_names,
                shade: muscle.shade,
            })
            .collect(),
        activity_count: summary.activity_count,
        total_sets: summary.total_sets,
        balance: summary.balance,
        max_weighted_sets: summary.max_weighted_sets,
        shade_ceilings: summary.shade_ceilings,
    }
}

fn link_session(
    session: crate::FfiExerciseHistorySession,
    unit: WeightUnit,
) -> FfiLinkExerciseSession {
    FfiLinkExerciseSession {
        activity_id: session.activity_id,
        activity_name: session.activity_name,
        date: session.date,
        best_set: FfiLinkBestSet {
            repetitions: session.best_set.repetitions,
            weight: session
                .best_set
                .weight_kg
                .map(|kg| display_weight(kg, unit)),
        },
        estimated_one_rep_max: session
            .estimated_one_rep_max_kg
            .map(|kg| display_weight(kg, unit)),
        sets: session
            .sets
            .into_iter()
            .map(|set| FfiLinkSessionSet {
                set_order: set.set_order,
                repetitions: set.repetitions,
                weight: set.weight_kg.map(|kg| display_weight(kg, unit)),
                duration_secs: set.duration_secs,
                estimated_one_rep_max: set
                    .estimated_one_rep_max_kg
                    .map(|kg| display_weight(kg, unit)),
            })
            .collect(),
        volume: display_weight(session.volume_kg, unit),
        set_count: session.set_count,
        set_best_set_record: session.set_best_set_record,
        set_one_rep_record: session.set_one_rep_record,
        set_volume_record: session.set_volume_record,
    }
}

fn link_record(record: crate::FfiExerciseRecord, unit: WeightUnit) -> FfiLinkExerciseRecord {
    FfiLinkExerciseRecord {
        activity_id: record.activity_id,
        date: record.date,
        value: display_weight(record.value, unit),
    }
}

fn link_exercise(detail: crate::FfiExerciseDetailData, unit: WeightUnit) -> FfiLinkExerciseDetail {
    FfiLinkExerciseDetail {
        weight_symbol: unit.symbol().to_string(),
        exercise_category: detail.exercise_category,
        exercise_name: detail.exercise_name,
        sessions: detail
            .sessions
            .into_iter()
            .map(|session| link_session(session, unit))
            .collect(),
        records: FfiLinkExerciseRecords {
            best_set: detail
                .records
                .best_set
                .map(|session| link_session(session, unit)),
            one_rep_max: detail
                .records
                .one_rep_max
                .map(|record| link_record(record, unit)),
            best_volume: detail
                .records
                .best_volume
                .map(|record| link_record(record, unit)),
        },
    }
}

fn strength_exercise(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkExerciseAsk = params(ask)?;
    let detail = crate::persistence::screens::exercise_detail_data(conn, ask.exercise_category)
        .map_err(|error| error.to_string())?;
    to_result(&link_exercise(detail, athlete_unit(conn)?))
}

fn link_index_row(
    row: crate::persistence::screens::ExerciseIndexRow,
    unit: WeightUnit,
) -> FfiLinkExerciseIndexRow {
    let records = row.detail.records;
    FfiLinkExerciseIndexRow {
        exercise_category: row.category,
        exercise_name: row.name,
        primary_muscles: row.primary_muscles,
        secondary_muscles: row.secondary_muscles,
        sessions: row.sessions,
        first_done: row.first_done as f64,
        last_done: row.last_done as f64,
        best_set: records.best_set.map(|session| link_session(session, unit)),
        one_rep_max: records.one_rep_max.map(|record| link_record(record, unit)),
        best_volume: records.best_volume.map(|record| link_record(record, unit)),
        recent_one_rep_max: row
            .recent_one_rep_max
            .into_iter()
            .map(|record| link_record(record, unit))
            .collect(),
    }
}

fn strength_exercises(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let unit = athlete_unit(conn)?;
    let rows = crate::persistence::screens::exercise_index_data(conn)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkExerciseIndex {
        weight_symbol: unit.symbol().to_string(),
        exercises: rows
            .into_iter()
            .map(|row| link_index_row(row, unit))
            .collect(),
    })
}

fn strength_muscle(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkMuscleAsk = params(ask)?;
    let detail =
        crate::objects::strength::muscle_detail_from(conn, &ask.activity_id, &ask.muscle_slug)
            .map_err(|error| error.to_string())?;
    to_result(&detail)
}

fn draft_set(
    set: &crate::persistence::strength_sessions::SessionSet,
    unit: WeightUnit,
) -> FfiLinkDraftSet {
    FfiLinkDraftSet {
        reps: set.reps.or(set.planned_reps),
        weight: set
            .weight_kg
            .or(set.planned_weight_kg)
            .map(|kg| display_weight(kg, unit)),
        duration_secs: set.duration_secs.or(set.planned_duration_secs),
        side: set.side.clone(),
        warm_up: set.warm_up,
    }
}

fn last_time_sets(
    last: &crate::persistence::exercise_usage::LastTime,
    unit: WeightUnit,
) -> Vec<FfiLinkDraftSet> {
    last.sets
        .iter()
        .map(|set| FfiLinkDraftSet {
            reps: set.reps,
            weight: set.weight_kg.map(|kg| display_weight(kg, unit)),
            duration_secs: set.duration_secs,
            side: None,
            warm_up: false,
        })
        .collect()
}

fn strength_picker(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkPickerAsk = params(ask)?;
    let data = crate::persistence::screens::exercise_picker_data(
        conn,
        &ask.equipment,
        ask.region.as_deref(),
        ask.muscle.as_deref(),
        &ask.query,
        ask.after_category.zip(ask.after_name),
        crate::ffi_types::int_from_wire(ask.now_wall_seconds),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkExercisePicker {
        weight_symbol: athlete_unit(conn)?.symbol().to_string(),
        rows: data.rows,
        equipment: data.equipment,
        muscles: data.muscles,
    })
}

fn strength_last_time(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkLastTimeAsk = params(ask)?;
    let last = crate::persistence::exercise_usage::last_time(
        conn,
        ask.category,
        ask.name,
        crate::ffi_types::int_from_wire(ask.now_wall_seconds),
    )
    .map_err(|error| error.to_string())?;
    let unit = athlete_unit(conn)?;
    to_result(&FfiLinkLastTimeAnswer {
        weight_symbol: unit.symbol().to_string(),
        last_time: last.map(|last| FfiLinkLastTime {
            days_ago: last.days_ago,
            sets: last_time_sets(&last, unit),
        }),
    })
}

fn strength_groups(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::persistence::{exercise_usage, strength_signature};
    let ask: FfiLinkGroupsAsk = params(ask)?;
    let now = crate::ffi_types::int_from_wire(ask.now_wall_seconds);
    let unit = athlete_unit(conn)?;
    let recent = strength_signature::recent(conn, strength_signature::RECENT_GROUP_LIMIT)
        .map_err(|error| error.to_string())?;
    let mut groups = Vec::with_capacity(recent.len());
    for group in recent {
        let mut exercises = Vec::new();
        for (category, name) in strength_signature::exercises_of(&group.signature) {
            let last = exercise_usage::last_time(conn, category, name, now)
                .map_err(|error| error.to_string())?;
            exercises.push(FfiLinkDraftExercise {
                category,
                name,
                group_no: None,
                rest_secs: None,
                sets: last
                    .map(|last| last_time_sets(&last, unit))
                    .unwrap_or_default(),
            });
        }
        groups.push(FfiLinkStrengthGroup {
            signature: group.signature,
            times: group.times,
            last_done: group.last_done as f64,
            latest_activity_id: group.latest_activity_id,
            muscles: group.muscles,
            equipment: group
                .equipment
                .iter()
                .map(|kind| kind.slug().to_string())
                .collect(),
            exercises,
        });
    }
    to_result(&FfiLinkStrengthGroups {
        weight_symbol: unit.symbol().to_string(),
        groups,
    })
}

fn strength_workouts(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let workouts = crate::persistence::strength_saved::saved_workouts(conn)
        .map_err(|error| error.to_string())?
        .into_iter()
        .map(|row| FfiLinkWorkoutRow {
            id: row.id,
            name: row.name,
            exercise_count: row.exercise_count,
            set_count: row.set_count,
            last_used_at: row.last_used_at.map(|at| at as f64),
            created_at: row.created_at as f64,
        })
        .collect();
    to_result(&FfiLinkWorkouts { workouts })
}

fn strength_live(conn: &Connection, _ask: Value) -> Result<Value, String> {
    use crate::persistence::strength_live::read_live;
    let unit = crate::persistence::strength_sessions::athlete_weight_unit_on(conn)
        .map_err(|e| e.to_string())?;
    let live = read_live(conn).map_err(|error| error.to_string())?;
    let session = live
        .as_ref()
        .map(|session| crate::objects::strength_live::session_to_ffi(session, unit));
    let exercise_volumes = session
        .as_ref()
        .map(|session| {
            session
                .exercises
                .iter()
                .map(|exercise| crate::objects::strength_live::done_volume(exercise, unit))
                .collect()
        })
        .unwrap_or_default();
    to_result(&FfiLinkLiveAnswer {
        session,
        focus: live
            .map(|session| crate::objects::strength_live::focus_to_ffi(session.focus_state(unit))),
        weight_symbol: unit.symbol().to_string(),
        exercise_volumes,
    })
}

fn strength_workout(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkWorkoutAsk = params(ask)?;
    let found = crate::persistence::strength_saved::saved_workout_of(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    let unit = athlete_unit(conn)?;
    let workout = found.map(|session| FfiLinkWorkout {
        id: session.id,
        name: session.name.unwrap_or_default(),
        exercises: session
            .exercises
            .iter()
            .map(|exercise| FfiLinkDraftExercise {
                category: exercise.exercise_category,
                name: exercise.exercise_name,
                group_no: exercise.group_no,
                rest_secs: exercise.rest_secs,
                sets: exercise
                    .sets
                    .iter()
                    .map(|set| draft_set(set, unit))
                    .collect(),
            })
            .collect(),
        groups: session
            .groups
            .iter()
            .map(|group| FfiLinkDraftGroup {
                group_no: group.group_no,
                rest_secs: group.rest_secs,
            })
            .collect(),
    });
    to_result(&FfiLinkWorkoutAnswer {
        weight_symbol: unit.symbol().to_string(),
        workout,
    })
}

/// The engine's exercises and groups from the builder's.
fn session_parts(
    exercises: Vec<FfiLinkDraftExercise>,
    groups: Vec<FfiLinkDraftGroup>,
    unit: WeightUnit,
) -> (
    Vec<crate::persistence::strength_sessions::SessionExercise>,
    Vec<crate::persistence::strength_sessions::SessionGroup>,
) {
    use crate::persistence::strength_sessions::{SessionExercise, SessionGroup, SessionSet};
    let exercises = exercises
        .into_iter()
        .map(|exercise| SessionExercise {
            exercise_category: exercise.category,
            exercise_name: exercise.name,
            group_no: exercise.group_no,
            rest_secs: exercise.rest_secs,
            sets: exercise
                .sets
                .into_iter()
                .map(|set| SessionSet {
                    reps: set.reps,
                    weight_kg: set.weight.map(|entered| stored_weight_kg(entered, unit)),
                    duration_secs: set.duration_secs,
                    side: set.side,
                    warm_up: set.warm_up,
                    ..SessionSet::default()
                })
                .collect(),
        })
        .collect();
    let groups = groups
        .into_iter()
        .map(|group| SessionGroup {
            group_no: group.group_no,
            rest_secs: group.rest_secs,
        })
        .collect();
    (exercises, groups)
}

fn strength_restore_workout(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkRestoreWorkoutAsk = params(ask)?;
    let unit = athlete_unit(&engine.db)?;
    let (exercises, groups) = session_parts(ask.exercises, ask.groups, unit);
    engine
        .restore_strength_workout(
            &ask.id,
            &ask.name,
            exercises,
            groups,
            ask.created_at as i64,
            ask.last_used_at.map(|at| at as i64),
        )
        .map_err(|error| error.to_string())?;
    done(
        "strength",
        ask.id,
        format!("Restored a strength workout called {}", ask.name.trim()),
    )
}

fn strength_save_workout(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSaveWorkoutAsk = params(ask)?;
    let unit = athlete_unit(&engine.db)?;
    let (exercises, groups) = session_parts(ask.exercises, ask.groups, unit);
    let now = crate::widget_snapshot::Clock::now().now_seconds;
    let saved = engine
        .save_strength_draft(ask.id.as_deref(), &ask.name, exercises, groups, now)
        .map_err(|error| error.to_string())?;
    let name = saved.name.clone().unwrap_or_default();
    Ok(Written {
        result: to_result(&FfiLinkWorkoutSaved {
            id: saved.id.clone(),
        })?,
        moved: "strength",
        summary: format!("Saved strength workout {name}"),
        target_id: saved.id,
        starts_backfill: false,
    })
}

fn strength_live_edit(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLiveEditAsk = params(ask)?;
    let now = crate::widget_snapshot::Clock::now().now_seconds;
    let outcome = crate::objects::strength_live::edit_session(engine, &ask.edit, now)
        .map_err(|error| error.to_string())?;
    let id = outcome.session.id.clone();
    Ok(Written {
        result: to_result(&outcome)?,
        moved: "strength",
        summary: format!("Changed the live strength session ({:?})", ask.edit.kind),
        target_id: id,
        starts_backfill: false,
    })
}

fn strength_correct_sets(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkCorrectSetsAsk = params(ask)?;
    let session = crate::objects::strength::correct_session(
        &engine.db,
        &ask.activity_id,
        &ask.set_orders,
        ask.category,
        ask.name,
    )
    .map_err(|error| error.to_string())?;
    Ok(Written {
        result: to_result(&session)?,
        moved: "strength",
        summary: format!("Changed the exercise on {} sets", ask.set_orders.len()),
        target_id: ask.activity_id,
        starts_backfill: false,
    })
}

fn strength_revert_sets(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkRevertSetsAsk = params(ask)?;
    let session =
        crate::objects::strength::revert_session(&engine.db, &ask.activity_id, &ask.set_orders)
            .map_err(|error| error.to_string())?;
    Ok(Written {
        result: to_result(&session)?,
        moved: "strength",
        summary: format!(
            "Put the watch's exercise back on {} sets",
            ask.set_orders.len()
        ),
        target_id: ask.activity_id,
        starts_backfill: false,
    })
}

fn strength_rename_workout(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkWorkoutRenameAsk = params(ask)?;
    engine
        .rename_strength_workout(&ask.id, &ask.name)
        .map_err(|error| error.to_string())?;
    done(
        "strength",
        ask.id,
        format!("Renamed a strength workout to {}", ask.name.trim()),
    )
}

fn views_list(conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&FfiLinkViewList {
        views: crate::persistence::saved_views::list(conn)?,
    })
}

fn views_save(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewSaveAsk = params(ask)?;
    let now = crate::widget_snapshot::Clock::now().now_seconds;
    let saved = crate::persistence::saved_views::save(&engine.db, &ask.name, &ask.address, now)?;
    let verb = if saved.replaced { "Replaced" } else { "Saved" };
    Ok(Written {
        result: to_result(&saved)?,
        moved: "views",
        summary: format!("{verb} the view {}", saved.view.name),
        target_id: saved.view.id.clone(),
        starts_backfill: false,
    })
}

fn views_rename(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewRenameAsk = params(ask)?;
    let now = crate::widget_snapshot::Clock::now().now_seconds;
    let view = crate::persistence::saved_views::rename(&engine.db, &ask.id, &ask.name, now)?;
    Ok(Written {
        result: to_result(&view)?,
        moved: "views",
        summary: format!("Renamed a view to {}", view.name),
        target_id: ask.id,
        starts_backfill: false,
    })
}

fn views_reorder(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewReorderAsk = params(ask)?;
    crate::persistence::saved_views::reorder(&engine.db, &ask.ids)?;
    done(
        "views",
        String::new(),
        format!("Arranged {} views", ask.ids.len()),
    )
}

fn views_remove(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewRemoveAsk = params(ask)?;
    let name = crate::persistence::saved_views::remove(&engine.db, &ask.id)?;
    done("views", ask.id, format!("Removed the view {name}"))
}

fn strength_delete_workout(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkWorkoutAsk = params(ask)?;
    let removed = engine
        .delete_strength_workout(&ask.id)
        .map_err(|error| error.to_string())?;
    done(
        "strength",
        ask.id,
        format!(
            "Deleted a strength workout of {} exercises and {} sets",
            removed.exercise_count, removed.set_count
        ),
    )
}

/// The library as the signed-in athlete sees it: their own rows and the
/// unstamped ones, never another athlete's held ride.
fn recordings_list(conn: &Connection, caller: &Caller, ask: Value) -> Result<Value, String> {
    let _: FfiLinkRecordingsAsk = params(ask)?;
    let recordings = crate::persistence::recordings::pooled::list_visible(conn, caller.athlete)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkRecordingsAnswer { recordings })
}

/// One recording the signed-in athlete may see. Another athlete's, or an id
/// with no row, answers `null`.
fn recordings_get(conn: &Connection, caller: &Caller, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkRecordingAsk = params(ask)?;
    let recording =
        crate::persistence::recordings::pooled::recording_visible(conn, &ask.id, caller.athlete)
            .map_err(|error| error.to_string())?;
    to_result(&FfiLinkRecordingAnswer { recording })
}

fn settings_get(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkSettingsAsk = params(ask)?;
    let mut answer = FfiLinkSettingsAnswer {
        values: Vec::new(),
        refused: Vec::new(),
    };
    for key in ask.keys {
        if !SETTING_KEYS.contains(&key.as_str()) {
            answer.refused.push(key);
            continue;
        }
        let value = crate::persistence::settings::setting_from(conn, &key)
            .map_err(|error| error.to_string())?;
        answer.values.push(FfiLinkSettingValue { key, value });
    }
    to_result(&answer)
}

fn settings_preferences(conn: &Connection, _ask: Value) -> Result<Value, String> {
    use super::preferences::{
        FfiLinkPreferences, MAP_PREFERENCES_KEY, NOTIFICATION_PREFERENCES_KEY, decode_maps,
        decode_notifications,
    };
    let stored = |key: &str| {
        crate::persistence::settings::setting_from(conn, key).map_err(|error| error.to_string())
    };
    to_result(&FfiLinkPreferences {
        maps: decode_maps(stored(MAP_PREFERENCES_KEY)?.as_deref()),
        summary_card: crate::persistence::summary_card_choice::read(conn).into(),
        notifications: decode_notifications(stored(NOTIFICATION_PREFERENCES_KEY)?.as_deref()),
    })
}

fn settings_profile(conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&crate::persistence::settings::athlete_profile(conn))
}

fn settings_thresholds(conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&crate::persistence::screens::thresholds_screen_data(conn))
}

fn settings_threshold_history(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkThresholdHistoryAsk = params(ask)?;
    let day = |day: &Option<String>| day.as_deref().map(iso_day).transpose();
    let (oldest, newest) = (day(&ask.oldest)?, day(&ask.newest)?);
    if let (Some(oldest), Some(newest)) = (oldest, newest)
        && newest < oldest
    {
        return Err(bad("the window ends before it starts"));
    }
    let today = iso_day(&crate::persistence::wellness::today_iso())?;
    to_result(&crate::persistence::threshold_history::threshold_history(
        conn,
        crate::persistence::threshold_history::Window::new(oldest, newest),
        today,
    ))
}

fn status_background_jobs(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let data = crate::persistence::screens::background_jobs_data(conn)
        .map_err(|error| error.to_string())?;
    to_result(&data)
}

fn status_cache(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let data =
        crate::persistence::screens::cache_screen_data(conn).map_err(|error| error.to_string())?;
    to_result(&data)
}

fn status_library(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let data =
        crate::persistence::screens::library_status(conn).map_err(|error| error.to_string())?;
    to_result(&data)
}

fn status_backup(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let data =
        crate::persistence::screens::backup_screen_data(conn).map_err(|error| error.to_string())?;
    to_result(&data)
}

fn status_linked_devices(conn: &Connection, caller: &Caller, _ask: Value) -> Result<Value, String> {
    let devices = crate::persistence::linked_devices::list(
        conn,
        caller.connections,
        crate::remote::service::now(),
    )
    .map_err(|error| error.to_string())?;
    let this_browser = crate::persistence::linked_devices::id_of(conn, caller.browser)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkDevicesAnswer {
        devices,
        this_browser,
    })
}

/// The asking browser's own connections, newest first, at most the limit it
/// names and the history keeps. A browser that is not linked is refused.
fn status_connections(conn: &Connection, caller: &Caller, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkConnectionsAsk = params(ask)?;
    let Some(device) = crate::persistence::linked_devices::id_of(conn, caller.browser)
        .map_err(|error| error.to_string())?
    else {
        return Err(super::scope::NOT_LINKED.into());
    };
    let limit = ask
        .limit
        .unwrap_or(crate::persistence::linked_devices::CONNECTION_ROWS)
        .min(crate::persistence::linked_devices::CONNECTION_ROWS);
    let connections = crate::persistence::linked_devices::recent_connections(conn, &device, limit)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkConnectionsAnswer { connections })
}

fn status_coverage(conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&crate::objects::sync::library_coverage_of(conn))
}

fn status_sync(_conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&crate::objects::sync::sync_status())
}

fn section_rename(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionRenameAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    crate::objects::sections::rename_section(engine, &ask.id, &ask.name)
        .map_err(|error| error.to_string())?;
    let summary = if ask.name.is_empty() {
        format!("Cleared the name of section {shown}")
    } else {
        format!("Renamed section {shown} to {}", ask.name)
    };
    Ok(Written {
        result: to_result(&FfiLinkWriteDone { ok: true })?,
        moved: "sections",
        target_id: ask.id,
        summary,
        starts_backfill: false,
    })
}

/// Takes a name back. An intent id that names no name, a second removal
/// included, is refused before anything changes.
fn section_remove_name(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkNameRemoveAsk = params(ask)?;
    let name = engine
        .get_named_corridors()
        .into_iter()
        .find(|corridor| corridor.intent_id == ask.intent_id)
        .ok_or_else(|| format!("Name not found: {}", ask.intent_id))?;
    engine
        .remove_named_corridor(&ask.intent_id)
        .map_err(|error| error.to_string())?;
    Ok(Written {
        result: to_result(&FfiLinkWriteDone { ok: true })?,
        moved: "sections",
        target_id: ask.intent_id,
        summary: format!("Removed the name {}", name.name),
        starts_backfill: false,
    })
}

/// The answer every edit gives: it was made.
fn done(moved: &'static str, target_id: String, summary: String) -> Result<Written, String> {
    Ok(Written {
        result: to_result(&FfiLinkWriteDone { ok: true })?,
        moved,
        target_id,
        summary,
        starts_backfill: false,
    })
}

fn calendar_fetch_window(_browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCalendarFetchAsk = params(ask)?;
    let (oldest, newest) = crate::objects::sync::fetch_calendar_window(&ask.oldest, &ask.newest)?;
    to_result(&FfiLinkCalendarFetched { oldest, newest })
}

fn import_begin(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportBeginAsk = params(ask)?;
    if ask.size.fract() != 0.0 || !(0.0..=super::import::MAX_BEGIN_BYTES as f64).contains(&ask.size)
    {
        return Err("size is not a whole number of bytes the phone takes".into());
    }
    let begun = super::import::begin(
        browser,
        &super::import::Begin {
            name: ask.name,
            size: ask.size as u64,
            sha256: ask.sha256,
        },
    )?;
    to_result(&FfiLinkImportBegun {
        import_id: begun.import_id,
        offset: begun.offset as f64,
    })
}

fn import_commit(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    super::import::commit(browser, ask.import_id)?;
    to_result(&FfiLinkImportCommitted {
        job_id: ask.import_id,
    })
}

fn import_confirm(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    super::import::confirm(browser, ask.import_id)?;
    to_result(&FfiLinkWriteDone { ok: true })
}

fn import_preview(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportPreviewAsk = params(ask)?;
    let preview = match super::import::stage(ask.import_id) {
        Some(super::import::Stage::Scanned { run_id, .. }) => {
            crate::ffi_types::FfiImportPreview::read(conn, run_id, ask.kind, ask.offset, ask.limit)
        }
        _ => None,
    };
    to_result(&FfiLinkImportPreview { preview })
}

fn import_cancel(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    super::import::cancel(browser, ask.import_id)?;
    to_result(&FfiLinkWriteDone { ok: true })
}

fn import_stop(_browser: &str, _ask: Value) -> Result<Value, String> {
    crate::net::import::cancel();
    to_result(&FfiLinkWriteDone { ok: true })
}

/// The most digests one `import.check` answers.
pub const IMPORT_CHECK_MAX: usize = 1000;

fn import_check(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::persistence::{import_runs, ride_sources};
    let ask: FfiLinkImportCheckAsk = params(ask)?;
    if ask.sha256s.len() > IMPORT_CHECK_MAX {
        return Err(format!(
            "import.check takes at most {IMPORT_CHECK_MAX} digests"
        ));
    }
    let mut files = Vec::with_capacity(ask.sha256s.len());
    for sha256 in ask.sha256s {
        let activity_id =
            ride_sources::settled_file_row(conn, &sha256).map_err(|e| e.to_string())?;
        let known = import_runs::seen(conn, &sha256).map_err(|e| e.to_string())?;
        let read_without_ride = known
            .is_some_and(|seen| matches!(seen.outcome.as_str(), "not_activity" | "unsupported"));
        files.push(FfiLinkImportKnown {
            held: activity_id.is_some() || read_without_ride,
            activity_id,
            sha256,
        });
    }
    to_result(&FfiLinkImportChecked { files })
}

fn import_status(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    to_result(&import_status_of(
        conn,
        super::import::stage(ask.import_id),
    )?)
}

/// The rides named by `stored_keys` as table rows, newest start first. A key
/// whose row is gone is left out.
fn import_rows(
    conn: &Connection,
    stored_keys: &[String],
    ambiguous_keys: &[String],
) -> Vec<FfiLinkImportRow> {
    let mut rows: Vec<FfiLinkImportRow> = stored_keys
        .iter()
        .filter_map(|key| {
            let metrics = crate::persistence::activities::pooled::metrics_of(conn, key)?;
            Some(FfiLinkImportRow {
                key: key.clone(),
                name: metrics.name.clone(),
                sport_type: metrics.sport_type.clone(),
                date: crate::WholeNumber(metrics.date),
                outcome: if ambiguous_keys.contains(key) {
                    "duplicate"
                } else {
                    "stored"
                }
                .to_owned(),
            })
        })
        .collect();
    rows.sort_by(|a, b| b.date.cmp(&a.date).then_with(|| a.key.cmp(&b.key)));
    rows
}

/// The status of an import at `stage`, its counts read from its run.
fn import_status_of(
    conn: &Connection,
    stage: Option<super::import::Stage>,
) -> Result<FfiLinkImportStatus, String> {
    use super::import::Stage;
    use crate::net::import::{Halt, Progress};
    use crate::persistence::import_runs::{self, RunState};
    let halted = |halt: Halt| match halt {
        Halt::Cancelled => ("stopped", Some("cancelled"), None),
        Halt::Unreadable(why) => ("stopped", Some("unreadable"), Some(why)),
        Halt::Unstorable => ("stopped", Some("unstorable"), None),
    };
    let ((state, stopped, detail), progress) = match stage {
        None => (("idle", None, None), Progress::default()),
        Some(Stage::Receiving) => (("receiving", None, None), Progress::default()),
        Some(Stage::Scanning) => (("scanning", None, None), Progress::default()),
        Some(Stage::Halted(halt)) => (halted(halt), Progress::default()),
        Some(Stage::Scanned { run_id, confirmed }) => {
            let read = |e: rusqlite::Error| e.to_string();
            let (Some(run), Some(progress)) = (
                import_runs::run(conn, run_id).map_err(read)?,
                crate::net::import::progress_of_run(conn, run_id).map_err(read)?,
            ) else {
                return import_status_of(conn, None);
            };
            let reason = run.halt_reason.unwrap_or_default();
            let state = match run.state {
                RunState::Scanning => ("scanning", None, None),
                // The job takes the run up on its own thread, so a confirmed
                // run reads previewed for a moment after the confirm answers.
                // A job that stopped before it took the run up leaves it
                // previewed, and says why only in this process.
                RunState::Previewed if confirmed => {
                    crate::net::import::halt_of_run(run_id).map_or(("running", None, None), halted)
                }
                RunState::Previewed => ("scanned", None, None),
                RunState::Running => ("running", None, None),
                RunState::Done => ("done", None, None),
                RunState::Stopped => halted(Halt::Cancelled),
                RunState::Failed => match reason.strip_prefix("unreadable: ") {
                    Some(why) => halted(Halt::Unreadable(why.to_owned())),
                    None if reason == "unstorable" => halted(Halt::Unstorable),
                    None => halted(Halt::Unreadable(reason)),
                },
            };
            (state, progress)
        }
    };
    let rows = import_rows(conn, &progress.stored_keys, &progress.ambiguous_keys);
    Ok(FfiLinkImportStatus {
        rows,
        run_id: progress.run_id,
        state: state.to_owned(),
        stopped: stopped.map(str::to_owned),
        detail,
        seen: progress.seen,
        stored: progress.stored,
        already_stored: progress.already_stored,
        failed: progress.failed,
        other_format: progress.other_format,
        skipped: progress.skipped,
        ambiguous: progress.ambiguous,
        stored_keys: progress.stored_keys,
        ambiguous_keys: progress.ambiguous_keys,
        current: progress.current,
        failures: progress
            .failures
            .into_iter()
            .map(|failure| FfiLinkImportFailure {
                name: failure.name,
                key: failure.key,
                reason: failure.reason,
            })
            .collect(),
    })
}

/// Answer one write that works on a spool, from the browser that presented
/// `browser`. A write that succeeds is logged under it, as an engine write is.
pub fn answer_spool(browser: &str, request: &str) -> String {
    let Ok(request) = serde_json::from_str::<Request>(request) else {
        return malformed();
    };
    let result = match method(&request.method).map(|method| &method.run) {
        Some(Run::Spool(run)) => run(browser, request.params.clone()),
        _ => Err(format!("unknown method: {}", request.method)),
    };
    if result.is_ok() && request.method == "export.begin" {
        let logged = crate::persistence::settings_conn::with_settings_conn(|conn| {
            crate::persistence::linked_devices::record_write(
                conn,
                browser,
                &request.method,
                "library",
                "Began an export of the library",
                super::service::now(),
            )
        });
        if !matches!(logged, Some(Ok(()))) {
            log::warn!("veloqrs: [remote] a write was made and not logged");
        }
    }
    if result.is_ok() && request.method == "import.confirm" {
        let target = request.params["importId"].to_string();
        let logged = crate::persistence::settings_conn::with_settings_conn(|conn| {
            crate::persistence::linked_devices::record_write(
                conn,
                browser,
                &request.method,
                &target,
                "Imported a collection of rides it sent",
                super::service::now(),
            )
        });
        if !matches!(logged, Some(Ok(()))) {
            log::warn!("veloqrs: [remote] a write was made and not logged");
        }
    }
    reply(request.id, result)
}

/// What a worker answers an ask with: a reply text, or the bytes of a file
/// range for the request `id`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answer {
    Text(String),
    Raw { id: u32, bytes: Vec<u8> },
}

impl Answer {
    /// The messages that carry this answer in the format of protocol `wire`.
    /// Raw bytes need frames, so an older page is given an error text.
    pub fn messages(&self, wire: u32) -> Vec<Message> {
        match self {
            Self::Text(text) => messages(text, wire),
            Self::Raw { id, bytes } if wire >= FRAMED_FROM => raw_frames(*id, bytes)
                .into_iter()
                .map(|bytes| Message {
                    binary: true,
                    bytes,
                })
                .collect(),
            Self::Raw { id, .. } => messages(
                &reply(
                    u64::from(*id),
                    Err("raw replies need protocol 3 or later".to_owned()),
                ),
                wire,
            ),
        }
    }
}

/// Answer an ask of a spool method that returns bytes, from the browser that
/// presented `browser`: the bytes as an [`Answer::Raw`] under the request's
/// id, or the error as text. Any other method is answered as [`answer_spool`].
pub fn answer_spool_bytes(browser: &str, request: &str) -> Answer {
    let Ok(parsed) = serde_json::from_str::<Request>(request) else {
        return Answer::Text(malformed());
    };
    let Some(Run::SpoolRaw(run)) = method(&parsed.method).map(|method| &method.run) else {
        return Answer::Text(answer_spool(browser, request));
    };
    match (run(browser, parsed.params.clone()), frame_id(parsed.id)) {
        (Ok(bytes), Some(id)) => Answer::Raw { id, bytes },
        (Ok(_), None) => Answer::Text(reply(
            parsed.id,
            Err("a raw reply needs a request id from 1 to 2^32 - 1".to_owned()),
        )),
        (Err(error), _) => Answer::Text(reply(parsed.id, Err(error))),
    }
}

/// The writer's options for an `export.begin` ask.
fn export_options(
    ask: Value,
) -> Result<
    (
        crate::persistence::library_export::LibraryExportOptions,
        crate::persistence::library_export::RideNarrowing,
    ),
    String,
> {
    use crate::persistence::library_export::{
        LibraryExportForm, LibraryExportOptions, RideNarrowing,
    };
    let ask: FfiLinkExportBeginAsk = params(ask)?;
    if ask.since.is_some_and(|since| !since.is_finite()) {
        return Err("since is not a time".into());
    }
    if ask.until.is_some_and(|until| !until.is_finite()) {
        return Err("until is not a time".into());
    }
    let narrowing = RideNarrowing {
        sports: ask.sports.unwrap_or_default(),
        keys: ask.keys.unwrap_or_default(),
    };
    narrowing.check()?;
    Ok((
        LibraryExportOptions {
            since: ask.since,
            until: ask.until,
            form: match ask.form {
                FfiLinkExportForm::Encrypted => LibraryExportForm::Encrypted,
                FfiLinkExportForm::Decrypted => LibraryExportForm::Decrypted,
                FfiLinkExportForm::Gpx => LibraryExportForm::Gpx,
                FfiLinkExportForm::Fit => LibraryExportForm::Fit,
                FfiLinkExportForm::Table => LibraryExportForm::Table,
            },
        },
        narrowing,
    ))
}

fn export_begin(browser: &str, ask: Value) -> Result<Value, String> {
    let (options, narrowing) = export_options(ask)?;
    let export_id = super::export::begin(browser, options, narrowing)?;
    to_result(&FfiLinkExportBegun { export_id })
}

fn export_estimate(conn: &Connection, ask: Value) -> Result<Value, String> {
    let (options, narrowing) = export_options(ask)?;
    let estimate =
        crate::persistence::library_export::estimate_library_export(conn, options, &narrowing)?;
    to_result(&FfiLinkExportEstimate {
        rides: estimate.rides,
        bytes: estimate.bytes,
    })
}

fn export_status(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkExportRef = params(ask)?;
    let status = super::export::status(browser, &ask.export_id)?;
    to_result(&FfiLinkExportStatus {
        state: status.state.to_owned(),
        bytes: status.bytes as f64,
        rides: status.rides,
        rides_done: status.rides_done,
        sha256: status.sha256,
        error: status.error,
        unreadable_originals: status.unreadable_originals,
    })
}

/// A whole number of bytes from a field that arrives as a float.
fn whole_bytes(value: f64, name: &str) -> Result<u64, String> {
    if value.fract() != 0.0 || !(0.0..9_007_199_254_740_992.0).contains(&value) {
        return Err(format!("{name} is not a whole number of bytes"));
    }
    Ok(value as u64)
}

fn export_read(browser: &str, ask: Value) -> Result<Vec<u8>, String> {
    let ask: FfiLinkExportReadAsk = params(ask)?;
    super::export::read(
        browser,
        &ask.export_id,
        whole_bytes(ask.offset, "offset")?,
        whole_bytes(ask.length, "length")?,
    )
}

fn export_done(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkExportRef = params(ask)?;
    super::export::done(browser, &ask.export_id)?;
    to_result(&FfiLinkWriteDone { ok: true })
}

fn error_message(error: crate::objects::error::VeloqError) -> String {
    error.to_string()
}

/// The name a route is shown under now, else its id.
fn route_label(engine: &crate::persistence::PersistentEngine, id: &str) -> String {
    crate::persistence::routes::pooled::all_route_names(&engine.db)
        .remove(id)
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| id.to_owned())
}

/// The name an activity is shown under, else its id.
fn activity_label(engine: &crate::persistence::PersistentEngine, id: &str) -> String {
    engine
        .db
        .query_row(
            "SELECT name FROM activity_metrics WHERE activity_id = ?1",
            [id],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| id.to_owned())
}

fn section_set_lift(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionLiftAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    engine.set_section_is_lift(&ask.id, ask.is_lift)?;
    let summary = if ask.is_lift {
        format!("Marked section {shown} as a lift")
    } else {
        format!("Unmarked section {shown} as a lift")
    };
    done("sections", ask.id, summary)
}

fn section_accept(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    engine.accept_section(&ask.id)?;
    done("sections", ask.id, format!("Accepted section {shown}"))
}

fn section_accept_many(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionIdsAsk = params(ask)?;
    let ids = engine.accept_sections(&ask.ids)?;
    sections_accepted(ids)
}

fn section_accept_all(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let ids = engine.accept_all_sections_listed()?;
    sections_accepted(ids)
}

/// The answer to a write that accepted these sections.
fn sections_accepted(ids: Vec<String>) -> Result<Written, String> {
    let summary = match ids.len() {
        1 => "Accepted 1 section".to_owned(),
        count => format!("Accepted {count} sections"),
    };
    Ok(Written {
        result: to_result(&FfiLinkSectionsAccepted { ok: true, ids })?,
        moved: "sections",
        target_id: String::new(),
        summary,
        starts_backfill: false,
    })
}

fn section_unaccept(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionIdsAsk = params(ask)?;
    engine.unaccept_sections(&ask.ids)?;
    let summary = match ask.ids.len() {
        1 => "Took back the acceptance of 1 section".to_owned(),
        count => format!("Took back the acceptance of {count} sections"),
    };
    done("sections", String::new(), summary)
}

fn section_enable(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    engine.enable_section(&ask.id)?;
    done("sections", ask.id, format!("Enabled section {shown}"))
}

/// A hidden custom section is counted as removed and the link has no way to
/// bring it back that deletes it, so hiding one is refused. Delete is the
/// removal a custom section has.
fn refuse_hiding_custom(
    engine: &crate::persistence::PersistentEngine,
    ids: &[String],
) -> Result<(), String> {
    use rusqlite::OptionalExtension;
    for id in ids {
        let custom: Option<bool> = engine
            .db
            .query_row(
                "SELECT section_type = 'custom' FROM sections WHERE id = ?",
                [id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to read the section type: {e}"))?;
        if custom == Some(true) {
            return Err(format!(
                "Section {id} was made by you, so it can be deleted but not disabled"
            ));
        }
    }
    Ok(())
}

fn section_disable(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    refuse_hiding_custom(engine, std::slice::from_ref(&ask.id))?;
    let shown = section_label(engine, &ask.id);
    engine.disable_section(&ask.id)?;
    done("sections", ask.id, format!("Disabled section {shown}"))
}

fn section_set_enabled_many(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionIdsEnabledAsk = params(ask)?;
    if !ask.enabled {
        refuse_hiding_custom(engine, &ask.ids)?;
    }
    engine.set_sections_enabled(&ask.ids, ask.enabled)?;
    let verb = if ask.enabled { "Enabled" } else { "Disabled" };
    let summary = match ask.ids.len() {
        1 => format!("{verb} 1 section"),
        count => format!("{verb} {count} sections"),
    };
    done("sections", String::new(), summary)
}

fn section_delete(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    engine.delete_user_made_section(&ask.id)?;
    edited(
        "sections",
        ask.id,
        format!("Deleted section {shown}"),
        engine,
        &[],
    )
}

fn section_exclude_activity(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::exclude_activity_from(engine, &ask.id, &ask.activity_id)
        .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Excluded {activity} from section {section}"),
    )
}

fn section_include_activity(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::include_activity_in(engine, &ask.id, &ask.activity_id)
        .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Included {activity} in section {section}"),
    )
}

fn section_exclude_lap(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLapAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::exclude_lap_from(engine, &ask.id, &ask.activity_id, ask.start_index)
        .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Excluded a lap of {activity} from section {section}"),
    )
}

fn section_include_lap(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLapAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::include_lap_in(engine, &ask.id, &ask.activity_id, ask.start_index)
        .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Included a lap of {activity} in section {section}"),
    )
}

/// A parameter an edit reads, refused by name when the ask lacks it.
fn needed<T>(value: Option<T>, edit: &str, name: &str) -> Result<T, String> {
    value.ok_or_else(|| bad(&format!("{edit} needs {name}")))
}

/// The engine edit a bounds ask names, with the parameters it reads.
fn bounds_edit(
    ask: FfiLinkSectionBoundsAsk,
) -> Result<crate::objects::sections::FfiSectionBoundsEdit, String> {
    use crate::objects::sections::FfiSectionBoundsEdit as Edit;
    let section_id = ask.id;
    Ok(match ask.edit {
        FfiLinkBoundsEdit::Trim => Edit::Trim {
            section_id,
            start_index: needed(ask.start_index, "trim", "startIndex")?,
            end_index: needed(ask.end_index, "trim", "endIndex")?,
        },
        FfiLinkBoundsEdit::Reset => Edit::Reset { section_id },
        FfiLinkBoundsEdit::Expand => Edit::Expand {
            section_id,
            activity_id: needed(ask.activity_id, "expand", "activityId")?,
            start_index: needed(ask.start_index, "expand", "startIndex")?,
            end_index: needed(ask.end_index, "expand", "endIndex")?,
        },
        FfiLinkBoundsEdit::SetReference => Edit::SetReference {
            section_id,
            activity_id: needed(ask.activity_id, "setReference", "activityId")?,
        },
        FfiLinkBoundsEdit::ResetReference => Edit::ResetReference { section_id },
        FfiLinkBoundsEdit::Revert => {
            let version = needed(ask.version, "revert", "version")?;
            if !version.is_finite() || version.fract() != 0.0 {
                return Err(bad("version is not a whole number"));
            }
            Edit::Revert {
                section_id,
                version,
            }
        }
    })
}

/// What a `trim` or `expand` ask would leave the section measuring, read
/// without writing. The other edits take a stored line or a reference rather
/// than a range, and are refused.
fn section_bounds_preview(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::persistence::sections::editing::pooled::{ProposedLine, bounds_preview};
    let ask: FfiLinkSectionBoundsAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    let proposed = match ask.edit {
        FfiLinkBoundsEdit::Trim => ProposedLine::Trim {
            start_index: needed(ask.start_index, "trim", "startIndex")?,
            end_index: needed(ask.end_index, "trim", "endIndex")?,
        },
        FfiLinkBoundsEdit::Expand => ProposedLine::Expand {
            activity_id: needed(ask.activity_id.as_deref(), "expand", "activityId")?,
            start_index: needed(ask.start_index, "expand", "startIndex")?,
            end_index: needed(ask.end_index, "expand", "endIndex")?,
        },
        _ => return Err(bad("boundsPreview reads trim and expand")),
    };
    let preview = bounds_preview(conn, &ask.id, &proposed)?;
    to_result(&FfiLinkBoundsPreview {
        distance_meters: preview.distance_meters,
        avg_grade_percent: preview.avg_grade_percent,
        laps_remeasured: preview.laps_remeasured,
    })
}

fn section_edit_bounds(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionBoundsAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    let edit = ask.edit;
    let id = ask.id.clone();
    let departed = bounds_edit(ask)?.apply(engine)?;
    let summary = match edit {
        FfiLinkBoundsEdit::Trim => format!("Trimmed section {shown}"),
        FfiLinkBoundsEdit::Reset => format!("Reset the bounds of section {shown}"),
        FfiLinkBoundsEdit::Expand => format!("Expanded section {shown}"),
        FfiLinkBoundsEdit::SetReference => format!("Set the reference of section {shown}"),
        FfiLinkBoundsEdit::ResetReference => format!("Reset the reference of section {shown}"),
        FfiLinkBoundsEdit::Revert => format!("Reverted section {shown} to a stored version"),
    };
    edited("sections", id, summary, engine, &departed)
}

/// The answer a section edit gives: it was made, and these rides left.
fn edited(
    moved: &'static str,
    target_id: String,
    summary: String,
    engine: &crate::persistence::PersistentEngine,
    departed: &[String],
) -> Result<Written, String> {
    Ok(Written {
        result: to_result(&FfiLinkSectionEdited {
            ok: true,
            departed: crate::objects::sections::departed_rides(engine, departed),
        })?,
        moved,
        target_id,
        summary,
        starts_backfill: false,
    })
}

fn section_create(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionCreateAsk = params(ask)?;
    let activity = activity_label(engine, &ask.activity_id);
    let name = ask.name.filter(|name| !name.is_empty());
    let shown = name.clone();
    let id = crate::objects::sections::create_section_from_range(
        engine,
        ask.sport,
        name,
        ask.activity_id,
        ask.start_index,
        ask.end_index,
    )
    .map_err(error_message)?;
    let summary = match shown {
        Some(name) => format!("Cut section {name} from {activity}"),
        None => format!("Cut a section from {activity}"),
    };
    Ok(Written {
        result: to_result(&FfiLinkSectionCreated {
            section_id: id.clone(),
        })?,
        moved: "sections",
        target_id: id,
        summary,
        starts_backfill: false,
    })
}

fn section_merge_preview(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkMergeAsk = params(ask)?;
    known_section(conn, &ask.primary_id)?;
    known_section(conn, &ask.secondary_id)?;
    let (dropped, laps_remeasured) =
        crate::persistence::sections::merging::pooled::merge_preview_counted(
            conn,
            &ask.primary_id,
            &ask.secondary_id,
        )
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkMergePreview {
        dropped,
        laps_remeasured,
    })
}

fn section_merge(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkMergeAsk = params(ask)?;
    let primary = section_label(engine, &ask.primary_id);
    let secondary = section_label(engine, &ask.secondary_id);
    let outcome =
        crate::objects::sections::merge_sections(engine, &ask.primary_id, &ask.secondary_id)?;
    Ok(Written {
        result: to_result(&outcome)?,
        moved: "sections",
        target_id: outcome.section_id,
        summary: format!("Merged section {secondary} into section {primary}"),
        starts_backfill: false,
    })
}

fn section_restore(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    let retired = crate::persistence::sections::history::pooled::retirement_of(&engine.db, &ask.id)
        .ok_or_else(|| format!("section {} is not retired", ask.id))?;
    let version = retired
        .restorable_version
        .ok_or_else(|| format!("section {} has no version to restore", ask.id))?;
    let shown = retired.name.unwrap_or_else(|| ask.id.clone());
    let departed = engine.revert_section_to_version(&ask.id, version.0)?;
    edited(
        "sections",
        ask.id,
        format!("Restored section {shown}"),
        engine,
        &departed,
    )
}

fn route_set_reference(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let route = route_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    engine.set_route_representative(&ask.id, &ask.activity_id)?;
    done(
        "groups",
        ask.id,
        format!("Set {activity} as the reference of route {route}"),
    )
}

fn route_reset_reference(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkRouteAsk = params(ask)?;
    let route = route_label(engine, &ask.id);
    engine.reset_route_representative(&ask.id)?;
    done(
        "groups",
        ask.id,
        format!("Reset the reference of route {route}"),
    )
}

fn route_rename(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkRouteRenameAsk = params(ask)?;
    let shown = route_label(engine, &ask.id);
    crate::objects::routes::rename_route(engine, &ask.id, &ask.name).map_err(error_message)?;
    let summary = if ask.name.is_empty() {
        format!("Cleared the name of route {shown}")
    } else {
        format!("Renamed route {shown} to {}", ask.name)
    };
    done("groups", ask.id, summary)
}

fn route_exclude_activity(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let route = route_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    engine.exclude_activity_from_route(&ask.id, &ask.activity_id)?;
    done(
        "groups",
        ask.id,
        format!("Excluded {activity} from route {route}"),
    )
}

fn route_include_activity(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let route = route_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    engine.include_activity_in_route(&ask.id, &ask.activity_id)?;
    done(
        "groups",
        ask.id,
        format!("Included {activity} in route {route}"),
    )
}

fn heatmap_set_hidden(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkHeatmapHiddenAsk = params(ask)?;
    let activity = activity_label(engine, &ask.activity_id);
    engine
        .set_heatmap_hidden(&ask.activity_id, ask.hidden)
        .map_err(|error| error.to_string())?;
    let summary = if ask.hidden {
        format!("Hid {activity} from the heatmap")
    } else {
        format!("Showed {activity} on the heatmap")
    };
    done("activities", ask.activity_id, summary)
}

fn heatmap_set_hidden_many(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkHeatmapHiddenManyAsk = params(ask)?;
    let distinct: std::collections::HashSet<&str> =
        ask.activity_ids.iter().map(String::as_str).collect();
    if distinct.is_empty() {
        return Err("no activities to hide or show".into());
    }
    let count = distinct.len();
    engine
        .set_heatmap_hidden_many(&ask.activity_ids, ask.hidden)
        .map_err(|error| error.to_string())?;
    let noun = if count == 1 { "activity" } else { "activities" };
    let summary = if ask.hidden {
        format!("Hid {count} {noun} from the heatmap")
    } else {
        format!("Showed {count} {noun} on the heatmap")
    };
    done("activities", String::new(), summary)
}

fn activity_ready_many(
    _engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkReadyManyAsk = params(ask)?;
    let count = ask
        .activity_ids
        .iter()
        .collect::<std::collections::HashSet<_>>()
        .len();
    crate::objects::ready_many::start(ask.activity_ids)?;
    let noun = if count == 1 { "activity" } else { "activities" };
    done(
        "activities",
        String::new(),
        format!("Started fetching {count} {noun} again"),
    )
}

fn activity_stop_ready_many(
    _engine: &mut crate::persistence::PersistentEngine,
    _ask: Value,
) -> Result<Written, String> {
    crate::objects::ready_many::READY_MANY.stop();
    done(
        "activities",
        String::new(),
        "Stopped fetching activities again".into(),
    )
}

fn detection_settings(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let strictness =
        crate::persistence::settings::match_config_from(conn).map_err(|error| error.to_string())?;
    let section_config = crate::persistence::settings::section_config_from(conn)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkDetectionSettings {
        enabled: crate::persistence::settings::detection_enabled_from(conn),
        strictness: FfiLinkStrictness {
            min_match_pct: strictness.min_match_percentage,
            endpoint_threshold: strictness.endpoint_threshold,
        },
        section_config: crate::FfiSectionConfig::from(&section_config),
    })
}

/// Whether a detection number is one the phone's numeric box accepts: a
/// distance, a count or a divergence is positive or it is nothing. The
/// sliders' ranges are where a slider reaches, not a limit: a value past them
/// is allowed, so only what the phone's input refuses is refused here.
fn positive(name: &str, value: f64) -> Result<(), String> {
    if value.is_finite() && value > 0.0 {
        Ok(())
    } else {
        Err(format!("{name} must be a positive number"))
    }
}

/// The checks the phone's grouping input makes: a match percentage past 100
/// can never be met.
fn check_strictness(ask: &FfiLinkStrictness) -> Result<(), String> {
    positive("minMatchPct", ask.min_match_pct)?;
    positive("endpointThreshold", ask.endpoint_threshold)?;
    if ask.min_match_pct > 100.0 {
        return Err("minMatchPct must be at most 100".to_owned());
    }
    Ok(())
}

/// The checks the phone's detection input makes: every parameter positive, and
/// a visit count of at least one.
fn check_section_config(config: &crate::FfiSectionConfig) -> Result<(), String> {
    positive("proximityThreshold", config.proximity_threshold)?;
    positive("minSectionLength", config.min_section_length)?;
    positive("maxSectionLength", config.max_section_length)?;
    positive("divergenceThreshold", config.divergence_threshold)?;
    if config.min_activities == 0 {
        return Err("minActivities must be at least 1".to_owned());
    }
    Ok(())
}

fn on_off(on: bool) -> &'static str {
    if on { "on" } else { "off" }
}

fn detection_set_enabled(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkDetectionEnabledAsk = params(ask)?;
    let was = engine.detection_enabled();
    engine
        .set_detection_enabled(ask.enabled)
        .map_err(|error| error.to_string())?;
    let mut written = done(
        "settings",
        String::new(),
        format!(
            "Switched route matching from {} to {}",
            on_off(was),
            on_off(ask.enabled)
        ),
    )?;
    written.starts_backfill = ask.enabled;
    Ok(written)
}

fn detection_set_strictness(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkStrictness = params(ask)?;
    check_strictness(&ask)?;
    let (was_pct, was_metres) = engine.match_strictness();
    engine.set_match_strictness(ask.min_match_pct, ask.endpoint_threshold);
    done(
        "settings",
        String::new(),
        format!(
            "Changed route matching from {was_pct}% and {was_metres} m to {}% and {} m",
            ask.min_match_pct, ask.endpoint_threshold
        ),
    )
}

fn detection_set_section_config(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: crate::FfiSectionConfig = params(ask)?;
    check_section_config(&ask)?;
    let was = engine.get_section_config();
    let config: tracematch::SectionConfig = ask.into();
    let summary = format!(
        "Changed section detection: proximity {} to {} m, minimum length {} to {} m, \
         maximum length {} to {} m, minimum activities {} to {}, divergence {} to {}",
        was.proximity_threshold,
        config.proximity_threshold,
        was.min_section_length,
        config.min_section_length,
        was.max_section_length,
        config.max_section_length,
        was.min_activities,
        config.min_activities,
        was.divergence_threshold,
        config.divergence_threshold,
    );
    engine
        .set_section_config(config)
        .map_err(|refusal| crate::objects::detection::refusal_reason(refusal).to_owned())?;
    done("settings", String::new(), summary)
}

/// The points a preview line is capped to on the link.
const PREVIEW_LINE_POINTS: usize = 400;

/// The longest the link waits on one grouping run before it asks the run to stop.
const GROUPING_PREVIEW_CEILING: std::time::Duration = std::time::Duration::from_secs(60);

fn link_preview_section(section: crate::FfiPreviewSection) -> FfiLinkDetectionPreviewSection {
    let line = crate::persistence::codec::decode_polyline(&section.polyline).unwrap_or_default();
    let line = crate::persistence::screens::capped_line(&line, PREVIEW_LINE_POINTS);
    FfiLinkDetectionPreviewSection {
        id: section.id,
        live_id: section.live_id,
        status: section.status,
        name: section.name,
        packed_line: crate::persistence::codec::pack_line(&line),
        visits: section.visits,
        distance_m: section.distance_m,
        elevation_gain_m: section.elevation_gain_m,
        avg_grade_percent: section.avg_grade_percent,
        pinned: section.pinned,
    }
}

/// The word a serialised enum variant is spelled as on the wire.
fn wire_word<T: Serialize>(value: &T) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|word| word.as_str().map(str::to_owned))
        .unwrap_or_default()
}

fn detection_preview_areas(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkDetectionPreviewAreasAsk = params(ask)?;
    let areas = crate::persistence::sections::preview::pooled::preview_centres(conn, ask.limit);
    to_result(&FfiLinkDetectionPreviewAreas { areas })
}

fn detection_preview_current(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkDetectionPreviewPointAsk = params(ask)?;
    if !ask.lat.is_finite() || !ask.lng.is_finite() {
        return Err("the point is not finite".to_owned());
    }
    let sections =
        crate::persistence::sections::preview::pooled::preview_current(conn, ask.lat, ask.lng);
    to_result(&FfiLinkDetectionPreviewCurrent {
        sections: sections.map(|sections| sections.into_iter().map(link_preview_section).collect()),
    })
}

fn detection_preview_progress(_conn: &Connection, _ask: Value) -> Result<Value, String> {
    let progress = crate::objects::preview::SectionPreview::new().progress();
    to_result(&FfiLinkDetectionPreviewProgress {
        state: wire_word(&progress.state),
        phase: progress.phase,
        completed: progress.completed,
        total: progress.total,
        percent: progress.percent,
    })
}

fn detection_preview_take(_conn: &Connection, _ask: Value) -> Result<Value, String> {
    let payload = crate::objects::preview::SectionPreview::new()
        .take()
        .map(|result| FfiLinkDetectionPreviewPayload {
            pool: result.pool,
            elapsed_ms: result.elapsed_ms,
            config: result.config,
            counts: FfiLinkDetectionPreviewCounts {
                current: result.counts.current,
                proposed: result.counts.proposed,
                unchanged: result.counts.unchanged,
                changed: result.counts.changed,
                new: result.counts.new,
                gone: result.counts.gone,
            },
            sections: result
                .sections
                .into_iter()
                .map(link_preview_section)
                .collect(),
        });
    to_result(&FfiLinkDetectionPreviewTaken { payload })
}

fn detection_grouping_preview(_conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::objects::preview::{FfiGroupingOutcome, RouteGroupingPreview};
    let ask: FfiLinkGroupingPreviewAsk = params(ask)?;
    check_strictness(&ask.strictness)?;
    let preview = RouteGroupingPreview::new();
    let run = preview.run(
        ask.strictness.min_match_pct,
        ask.strictness.endpoint_threshold,
    );
    // The grouping itself cannot be interrupted, so past the ceiling the link asks the run to
    // discard its result and answers that it was cancelled.
    let outcome = crate::runtime::block_on(async {
        tokio::time::timeout(GROUPING_PREVIEW_CEILING, run).await
    });
    let outcome = match outcome {
        Ok(outcome) => outcome.map_err(|error| error.to_string())?,
        Err(_) => {
            let _ = preview.cancel();
            FfiGroupingOutcome::Cancelled
        }
    };
    to_result(&match outcome {
        FfiGroupingOutcome::Grouped { groups, spreads } => FfiLinkGroupingPreview {
            outcome: "grouped".to_owned(),
            groups,
            spreads,
        },
        FfiGroupingOutcome::Cancelled => FfiLinkGroupingPreview {
            outcome: "cancelled".to_owned(),
            groups: Vec::new(),
            spreads: Vec::new(),
        },
        FfiGroupingOutcome::Refused => FfiLinkGroupingPreview {
            outcome: "refused".to_owned(),
            groups: Vec::new(),
            spreads: Vec::new(),
        },
    })
}

fn detection_preview_start(_browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkDetectionPreviewStartAsk = params(ask)?;
    if !ask.lat.is_finite() || !ask.lng.is_finite() {
        return Err("the point is not finite".to_owned());
    }
    check_section_config(&ask.config)?;
    let started = crate::objects::preview::SectionPreview::new()
        .start(ask.lat, ask.lng, ask.config)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkDetectionPreviewStarted {
        outcome: wire_word(&started.outcome),
        retry_at_ms: started.retry_at_ms,
    })
}

fn detection_preview_cancel(_browser: &str, _ask: Value) -> Result<Value, String> {
    to_result(&FfiLinkDetectionPreviewCancelled {
        cancelled: crate::objects::preview::SectionPreview::new().cancel(),
    })
}

fn settings_set(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSettingSetAsk = params(ask)?;
    let setting = WRITABLE_SETTINGS
        .iter()
        .find(|setting| setting.key == ask.key)
        .ok_or_else(|| format!("{} is not a setting the link writes", ask.key))?;
    if !setting.values.contains(&ask.value.as_str()) {
        return Err(format!("{} is not a value of {}", ask.value, ask.key));
    }
    let was = engine
        .get_setting(&ask.key)
        .map_err(|error| error.to_string())?;
    engine
        .set_setting(&ask.key, &ask.value)
        .map_err(|error| error.to_string())?;
    let summary = match was {
        Some(was) => format!("Changed {} from {was} to {}", ask.key, ask.value),
        None => format!("Set {} to {}", ask.key, ask.value),
    };
    done("settings", ask.key, summary)
}

fn threshold_label(field: crate::FfiThresholdField) -> &'static str {
    use crate::FfiThresholdField::{Ftp, MaxHr, RestingHr, ThresholdHr, ThresholdPace, WeightKg};
    match field {
        Ftp => "FTP",
        ThresholdHr => "threshold heart rate",
        MaxHr => "maximum heart rate",
        RestingHr => "resting heart rate",
        WeightKg => "weight",
        ThresholdPace => "threshold pace",
    }
}

fn settings_set_threshold(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkThresholdAsk = params(ask)?;
    if !crate::persistence::screens::THRESHOLD_SPORTS.contains(&ask.sport.as_str()) {
        return Err(format!("{} has no thresholds on the phone", ask.sport));
    }
    crate::persistence::fitness::sport_settings::set_threshold_override(
        &engine.db,
        &ask.sport,
        ask.field.into(),
        ask.value,
        crate::persistence::fitness::sport_settings::parse_effective_from(
            ask.effective_from.as_deref(),
        )?,
    )?;
    let label = threshold_label(ask.field);
    let from = ask
        .effective_from
        .as_deref()
        .map(|day| format!(" from {day}"))
        .unwrap_or_default();
    let summary = match ask.value {
        Some(value) => format!("Set {} {label} to {value}{from}", ask.sport),
        None => format!("Cleared the {} {label} set by hand{from}", ask.sport),
    };
    done("settings", ask.sport, summary)
}

fn settings_set_zones(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkZoneBoundsAsk = params(ask)?;
    if !crate::persistence::screens::THRESHOLD_SPORTS.contains(&ask.sport.as_str()) {
        return Err(format!("{} has no zones on the phone", ask.sport));
    }
    crate::persistence::fitness::zone_settings::set_zones(
        &engine.db,
        &ask.sport,
        ask.kind.into(),
        ask.upper.as_deref(),
    )?;
    let label = match ask.kind {
        crate::FfiZoneKind::Power => "power zones",
        crate::FfiZoneKind::HeartRate => "heart rate zones",
        crate::FfiZoneKind::Pace => "pace zones",
    };
    let summary = match &ask.upper {
        Some(upper) => {
            let edges: Vec<String> = upper.iter().map(f64::to_string).collect();
            format!("Set {} {label} to {}", ask.sport, edges.join(", "))
        }
        None => format!("Cleared the {} {label} set by hand", ask.sport),
    };
    done("settings", ask.sport, summary)
}

/// The name a section is shown under now: its own name, else the one
/// detection gave it, else its id.
fn section_label(engine: &crate::persistence::PersistentEngine, id: &str) -> String {
    crate::persistence::sections::naming::pooled::all_section_names(&engine.db)
        .remove(id)
        .or_else(|| {
            engine
                .db
                .query_row("SELECT name FROM sections WHERE id = ?1", [id], |row| {
                    row.get::<_, Option<String>>(0)
                })
                .ok()
                .flatten()
        })
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| id.to_owned())
}

/// What one text message from a browser is, read without running anything.
#[derive(Debug, PartialEq, Eq)]
pub enum Incoming {
    /// Withdraw the ask with this id.
    Cancel(u64),
    /// An ask to answer, under its id when it has one. A message that is not
    /// a request is an ask too, and is answered `malformed request`.
    Ask(Option<u64>),
    /// An ask whose id no frame can carry: zero, or past 32 bits. It is refused
    /// under the id it sent, and never run.
    Refuse(u64),
    /// A cancel that names no ask.
    Ignore,
}

/// The reply to an ask refused for its id.
pub fn refused(id: u64) -> String {
    json!({ "id": id, "error": BAD_ID }).to_string()
}

/// Read what a message from a browser is.
pub fn incoming(request: &str) -> Incoming {
    let Ok(value) = serde_json::from_str::<Value>(request) else {
        return Incoming::Ask(None);
    };
    if value["method"] == "cancel" {
        return value["params"]["id"]
            .as_u64()
            .map_or(Incoming::Ignore, Incoming::Cancel);
    }
    match value["id"].as_u64() {
        Some(id) if frame_id(id).is_none() => Incoming::Refuse(id),
        id => Incoming::Ask(id),
    }
}

/// The reply to an ask the connection has no room for.
pub fn busy(id: Option<u64>) -> String {
    json!({ "id": id, "error": BUSY }).to_string()
}

/// The reply to an ask whose answer panicked.
pub fn failed(id: Option<u64>) -> String {
    json!({ "id": id, "error": "internal error" }).to_string()
}

pub(crate) fn reply(id: u64, result: Result<Value, String>) -> String {
    match result {
        Ok(result) => json!({ "id": id, "result": result }),
        Err(error) => json!({ "id": id, "error": error }),
    }
    .to_string()
}

fn malformed() -> String {
    json!({ "id": Value::Null, "error": "malformed request" }).to_string()
}

/// Answer one read from a linked browser. A write is unknown here, so the
/// pooled connection never runs one.
pub fn answer(conn: &Connection, request: &str) -> String {
    answer_from(conn, &Caller::default(), request)
}

/// Answer one read from the linked browser `caller` names.
pub fn answer_from(conn: &Connection, caller: &Caller, request: &str) -> String {
    let Ok(request) = serde_json::from_str::<Request>(request) else {
        return malformed();
    };
    let allowed = caller.reach == Reach::Linked || WATCH_METHODS.contains(&request.method.as_str());
    let result = match method(&request.method).filter(|_| allowed) {
        Some(found) => match &found.run {
            Run::Read(run) => run(conn, request.params).map(|answer| link_answer(found, answer)),
            Run::ReadAs(run) => {
                run(conn, caller, request.params).map(|answer| link_answer(found, answer))
            }
            _ => Err(format!("unknown method: {}", request.method)),
        },
        None => Err(format!("unknown method: {}", request.method)),
    };
    reply_having(request.id, result, request.have.as_deref())
}

/// A reply, or `same` in its place when the client holds the result this
/// read made. The digest is taken over the exact text the reply would carry.
fn reply_having(id: u64, result: Result<Value, String>, have: Option<&str>) -> String {
    if let (Ok(result), Some(have)) = (&result, have)
        && veloq_link::digest::result_digest(&result.to_string()) == have
    {
        return json!({ "id": id, "same": true }).to_string();
    }
    reply(id, result)
}

/// Answer one write from the linked browser that presented `browser`, under
/// the engine lock the caller holds. `browser` is the fingerprint of the
/// browser that made the write: a write that succeeds is logged under it.
pub fn answer_write(
    engine: &mut crate::persistence::PersistentEngine,
    browser: &str,
    request: &str,
) -> Answered {
    let Ok(request) = serde_json::from_str::<Request>(request) else {
        return Answered {
            reply: malformed(),
            moved: None,
            starts_backfill: false,
        };
    };
    // The gate has already refused a peer that is not linked; a linked one is
    // held to the scopes the athlete granted it.
    let held = crate::persistence::linked_devices::scope_of(
        &engine.db,
        browser,
        crate::remote::service::now(),
    )
    .ok()
    .flatten();
    if let Some(refusal) = held.and_then(|held| super::scope::refusal(Some(held), &request.method))
    {
        return Answered {
            reply: reply(request.id, Err(refusal)),
            moved: None,
            starts_backfill: false,
        };
    }
    let done = match method(&request.method).map(|method| &method.run) {
        Some(Run::Write(run)) => run(engine, request.params),
        _ => Err(format!("unknown method: {}", request.method)),
    };
    match done {
        Ok(written) => {
            let logged = crate::persistence::linked_devices::record_write(
                &engine.db,
                browser,
                &request.method,
                &written.target_id,
                &written.summary,
                super::service::now(),
            );
            if let Err(error) = logged {
                log::warn!("veloqrs: [remote] a write was made and not logged: {error}");
            }
            Answered {
                reply: reply(request.id, Ok(written.result)),
                moved: Some(written.moved),
                starts_backfill: written.starts_backfill,
            }
        }
        Err(error) => Answered {
            reply: reply(request.id, Err(error)),
            moved: None,
            starts_backfill: false,
        },
    }
}

#[cfg(test)]
#[path = "tests/protocol.rs"]
mod tests;
