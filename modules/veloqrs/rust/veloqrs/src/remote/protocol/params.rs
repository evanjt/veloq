use super::*;

mod activity_standing;
pub use activity_standing::*;
mod geo;
pub use geo::*;
mod library_writes;
pub use library_writes::*;
mod transfer;
pub use transfer::*;
mod detection;
pub use detection::*;
mod strength;
pub use strength::*;

/// The detail screen's own minimum, so the browser reads what the app reads.
pub(super) const MIN_ROUTE_ACTIVITIES: u32 = 1;

/// The most points an activity preview's elevation profile carries.
pub(super) const PREVIEW_PROFILE_POINTS: usize = 200;

/// The most points an activity preview's track carries.
pub(super) const PREVIEW_TRACK_POINTS: usize = 100;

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
    "veloq-strength-set-rest",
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
pub(super) const RETIRED_FIELDS: &[(&str, &str)] = &[("export.begin", "originals")];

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
    /// Whether the client is set to connect only directly. The phone then
    /// never waits for it in a relay room. Absent from an older page, which
    /// leaves the link as it was.
    #[serde(default)]
    pub only_direct: Option<bool>,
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
    /// The other addresses the listener is open at, such as the phone's
    /// address on a VPN. Empty when it has one address or is closed, and left
    /// out by an app older than this field.
    #[serde(default)]
    pub direct_others: Vec<FfiLinkDirect>,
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

/// What `feed.labelTotals` is asked: the feed filter whose matches are
/// totalled per label.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFeedLabelTotalsAsk {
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
    /// Unit: percent.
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

/// What `route.history` is asked: the route and the page to read. `before` is
/// the `nextBefore` of the page before; absent, the read starts at the newest.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRouteHistoryAsk {
    pub id: String,
    /// Unit: identifier.
    #[serde(default)]
    pub before: Option<f64>,
    /// Lines in the page; absent, twenty.
    /// Unit: count.
    #[serde(default)]
    pub limit: Option<u32>,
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

/// What `calendar.weekAdd` is asked: the line to add at the end of its week.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWeekAddAsk {
    pub draft: crate::persistence::week_plan::WeekPlanDraft,
}

/// What `calendar.weekEdit` is asked: the line, what it becomes, and the
/// fields to empty. A field the draft leaves unset and `clear` does not name
/// stays as it was.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWeekEditAsk {
    pub id: String,
    pub draft: crate::persistence::week_plan::WeekPlanDraft,
    #[serde(default)]
    pub clear: Vec<crate::persistence::week_plan::WeekPlanField>,
}

/// What `calendar.weekRemove` is asked: the line to take off its week.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWeekRemoveAsk {
    pub id: String,
}

/// What `calendar.weekMove` is asked: the line, how many days to move it, and
/// whether the dated lines after it move too.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWeekMoveAsk {
    pub id: String,
    /// Unit: count.
    pub days: i32,
    #[serde(default)]
    pub with_later: bool,
}

/// What `calendar.weekFillPreview` is asked: the week to fill and the week
/// the lines come from, each any day of it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWeekFillPreviewAsk {
    /// Unit: iso_date.
    pub week: String,
    /// Unit: iso_date.
    pub from_week: String,
    /// Lines or activities. Unset takes the lines when the week held any.
    #[serde(default)]
    pub source: Option<crate::persistence::week_plan::WeekPlanSource>,
}

/// What `calendar.weekFillAccept` is asked: the week and the lines a preview
/// offered, as many of them as the athlete keeps.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWeekFillAcceptAsk {
    /// Unit: iso_date.
    pub week: String,
    pub drafts: Vec<crate::persistence::week_plan::WeekPlanDraft>,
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
    Day,
    /// Monday to Sunday.
    Week,
    Month,
    Year,
}

/// What `fitness.totals` is asked: an inclusive window of wall-clock seconds,
/// the bucket to group it in and the sport families to count. No families
/// counts them all. No start is all time: the window opens at the library's
/// first activity.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkTotalsAsk {
    /// The window's first second, or none for all time.
    /// Unit: epoch_second.
    pub start_ts: Option<f64>,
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

/// What `jobs.command` is asked: one background job and the control to take on it, from the
/// controls its row in `status.jobsList` offers.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkJobCommandAsk {
    pub job: crate::persistence::job_runs::BackgroundJob,
    pub control: crate::persistence::job_registry::FfiJobControl,
}

/// What `jobs.command` answers: whether the job took the control, and when it did not the reason
/// its row gives, as `status.jobsList` words a control it cannot take.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkJobCommandAnswer {
    pub done: bool,
    pub reason: Option<crate::persistence::job_registry::FfiControlReason>,
}

impl From<crate::persistence::job_registry::FfiJobCommandOutcome> for FfiLinkJobCommandAnswer {
    fn from(outcome: crate::persistence::job_registry::FfiJobCommandOutcome) -> Self {
        use crate::persistence::job_registry::FfiJobCommandOutcome as Outcome;
        match outcome {
            Outcome::Done => Self {
                done: true,
                reason: None,
            },
            Outcome::Refused { reason } => Self {
                done: false,
                reason: Some(reason),
            },
        }
    }
}

/// How a method is answered: a read from a pooled connection, or a write
/// under the engine lock.
#[derive(Clone, Copy)]
pub(super) enum Run {
    Read(fn(&Connection, Value) -> Result<Value, String>),
    ReadAs(fn(&Connection, &Caller, Value) -> Result<Value, String>),
    Write(fn(&mut crate::persistence::PersistentEngine, Value) -> Result<Written, String>),
    /// A write that never touches the library's rows: it works on the spool
    /// of a collection on its way in, for the browser that made it, and so
    /// runs without the engine lock.
    Spool(fn(&str, Value) -> Result<Value, String>, Logging),
    /// A spool method whose answer is bytes, not JSON, and goes back as raw
    /// frames.
    SpoolRaw(fn(&str, Value) -> Result<Vec<u8>, String>, Logging),
    /// A request that changes the link itself, for the browser that made it:
    /// answered at once on its own connection, whether or not the app is in
    /// front, and not a write to the library.
    Link(fn(&str, Value) -> Result<Value, String>),
    /// A request only the phone's app can answer, since it works on the
    /// keychain: held in `phone_ask` until the app answers. `writes` says
    /// whether it changes what the phone keeps.
    Phone {
        kind: crate::remote::phone_ask::Kind,
        writes: bool,
        logging: Logging,
    },
}

/// What a spool or phone method leaves in the device's change list when it
/// succeeds. Every such row says one or the other, so a new method cannot be
/// added without a decision.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Logging {
    /// One line naming what changed.
    Line {
        target: LogTarget,
        summary: &'static str,
    },
    /// Nothing is logged, for the stated reason.
    NotLogged(&'static str),
}

/// What a logged line names as its target.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum LogTarget {
    /// The whole library.
    Library,
    /// The text of one of the ask's parameters.
    Param(&'static str),
}

impl Logging {
    /// The target and summary of the line a successful call logs, none when
    /// the method is not logged.
    pub(super) fn line(self, ask: &Value) -> Option<(String, &'static str)> {
        match self {
            Self::Line { target, summary } => Some((
                match target {
                    LogTarget::Library => "library".to_owned(),
                    LogTarget::Param(name) => ask[name].to_string(),
                },
                summary,
            )),
            Self::NotLogged(_) => None,
        }
    }
}

impl Run {
    /// How a spool or phone method is logged, none for any other kind.
    pub(super) fn logging(self) -> Option<Logging> {
        match self {
            Run::Spool(_, logging) | Run::SpoolRaw(_, logging) => Some(logging),
            Run::Phone { logging, .. } => Some(logging),
            _ => None,
        }
    }
}

/// The `moved` of a write that stored nothing, which is neither logged nor announced.
pub(super) const NOTHING_MOVED: &str = "";
/// The `moved` of a write that made a finished recording.
pub(super) const RECORDING_STORED: &str = "recording";

/// What a write did, for the answer, the log and the announcement.
pub(super) struct Written {
    pub(super) result: Value,
    /// The fact that moved, the name of the channel a screen re-reads.
    pub(super) moved: &'static str,
    pub(super) target_id: String,
    /// The write in words, naming its target and its new value.
    pub(super) summary: String,
    /// Whether the write owes the elevation backfill a start, as the phone's
    /// switch gives it when route matching turns on.
    pub(super) starts_backfill: bool,
    /// Whether the write added a section the catalogue's ranking has not
    /// scored, as a cut by hand does.
    pub(super) ranks: bool,
    /// What the write replaced, for the phone to put back, or why it cannot.
    /// Every write decides: there is no default.
    pub(super) undo: crate::persistence::link::undo::Undo,
}

/// The answer to a write, and the announcement it owes. The announcement is
/// made by [`Answered::announce`] once the caller has released the engine
/// lock, since the screens it wakes read through that lock.
pub struct Answered {
    pub(super) reply: String,
    pub(super) moved: Option<&'static str>,
    pub(super) starts_backfill: bool,
    pub(super) ranks: bool,
}

impl Answered {
    /// Announce what moved, if the write succeeded, and return the reply. A
    /// write that added a section ranks the catalogue first, off the lock, so
    /// the screens it wakes read the new section's scores.
    pub fn announce(self) -> String {
        if self.ranks {
            crate::persistence::sections::rank_off_lock(crate::persistence::engine_install());
        }
        let mut moved = self.moved;
        if moved == Some(RECORDING_STORED) {
            // The feed, the recordings list and the upload queue all hold it now.
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
            crate::observer::notify(crate::observer::Announcement::RecordingsChanged);
            crate::net::upload_schedule::start_or_wake();
            moved = Some("activities");
        }
        if let Some(kind) = moved {
            crate::observer::notify(crate::observer::Announcement::RemoteWrote(kind.to_owned()));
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
#[derive(Clone, Copy)]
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
    /// The scope a linked device needs to call it. Every row names one.
    pub scope: crate::remote::scope::Scope,
    pub(super) run: Run,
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
            Run::Write(_) | Run::Spool(..) | Run::SpoolRaw(..) | Run::Link(_) => true,
            Run::Phone { writes, .. } => writes,
            Run::Read(_) | Run::ReadAs(..) => false,
        }
    }
}
