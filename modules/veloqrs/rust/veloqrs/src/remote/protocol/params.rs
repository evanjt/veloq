use super::*;

mod detection;
pub use detection::*;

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

/// One activity's strength session as a document.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthFile {
    /// `ready`, or `noSets` when the activity holds no strength set.
    pub outcome: String,
    /// The file to save, set when the outcome is `ready`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<crate::persistence::export::strength::StrengthFile>,
}

/// The most bytes of a strength session document the link takes. One request
/// travels as one message, so the text has to fit it with its escaping.
pub const STRENGTH_DOCUMENT_MAX_BYTES: usize = 128 * 1024;

/// What `strength.readSession` is asked: a session document, JSON or CSV.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthDocumentAsk {
    pub text: String,
    pub file_name: String,
}

/// What `strength.importSession` is asked. `as` is `workout`, a saved workout
/// to start from, or `finished`, training already done; any other value, or
/// none, is refused. `start` and `lengthSecs` are read only for a document that
/// holds none.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthImportAsk {
    pub text: String,
    pub file_name: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub r#as: Option<String>,
    /// Unit: epoch_second.
    #[serde(default)]
    pub start: Option<f64>,
    /// Unit: second.
    #[serde(default)]
    pub length_secs: Option<u32>,
}

/// Why a document was not read.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthRefusal {
    /// The reason, such as `unreadable`, `missingColumn` or `unmatchedExercise`.
    pub kind: String,
    /// The column at fault, where the reason names one.
    pub column: Option<String>,
    /// The row at fault, where the reason names one.
    /// Unit: index.
    pub row: Option<u32>,
    /// The exercise name that matched none.
    pub name: Option<String>,
}

/// What `strength.readSession` answers. Nothing is stored.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthRead {
    /// `read`, or `refused` with `refusal` set.
    pub outcome: String,
    pub preview: Option<crate::persistence::export::strength::StrengthDocumentPreview>,
    pub refusal: Option<FfiLinkStrengthRefusal>,
    /// A finished import needs a start to be given.
    pub needs_start: bool,
    /// A finished import needs a length to be given.
    pub needs_length: bool,
    /// Why a finished session would stay on the phone, `sourceCannotUpload`,
    /// `noUploadScope` or `autoUploadOff`; none when it would be uploaded.
    pub kept_reason: Option<String>,
}

/// What `strength.importSession` answers. Only `saved` and `imported` store anything.
#[derive(Debug, Clone, Default, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthImported {
    /// `saved`, `imported`, `refused`, `noSets`, `alreadyHeld`, `missingStart`,
    /// `missingLength` or `futureStart`.
    pub outcome: String,
    /// The saved workout made, when the outcome is `saved`.
    pub workout_id: Option<String>,
    /// The activity made when `imported`, or the one that holds the session
    /// when `alreadyHeld`.
    pub activity_id: Option<String>,
    /// Why an imported session stays on the phone; none when it is queued for upload.
    pub kept_reason: Option<String>,
    pub refusal: Option<FfiLinkStrengthRefusal>,
}

/// The saved workout to write and the form to write it in.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutFileAsk {
    pub id: String,
    /// `json` or `fit`.
    pub form: String,
}

/// A saved workout as a file.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutFile {
    pub filename: String,
    #[serde(with = "crate::remote::bytes")]
    pub content: Vec<u8>,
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
    /// Whether the FIT export has timed samples or strength sets to write.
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
pub(super) const LEDGER_CHIPS_PER_ROW: usize = 3;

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

/// What `activity.setEdit` is asked: the activity and the edit the athlete
/// sets on it. A field left out is the source's value; every field out clears
/// the edit.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityEditAsk {
    pub activity_id: String,
    pub edit: crate::persistence::activity_edits::ActivityEdit,
}

/// What `activity.setLabels` is asked: the activities and the labels to add
/// to and take off all of them, as one change; at most [`MAX_TOTAL_IDS`]
/// activities.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelsSetAsk {
    pub activity_ids: Vec<String>,
    #[serde(default)]
    pub add: Vec<String>,
    #[serde(default)]
    pub remove: Vec<String>,
}

/// What `labels.rename` is asked: the label and the text it takes, which
/// merges it into a label already held.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelRenameAsk {
    pub from: String,
    pub to: String,
}

/// What `labels.remove` is asked: the label to take off every activity.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelRemoveAsk {
    pub label: String,
}

/// What `activity.setLabels` answers: for each label of the change, the
/// activities it changed.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelChanges {
    pub changes: Vec<crate::persistence::activity_labels::LabelChange>,
}

/// What `labels.rename` and `labels.remove` answer: the activities that
/// carried the label.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelIds {
    pub activity_ids: Vec<String>,
}

/// What `labels.list` answers: every label of the library with how many
/// activities carry it, the most used first.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelList {
    pub labels: Vec<crate::persistence::activity_labels::LibraryLabel>,
}

/// What `activity.readyMany` is asked: the activities to fetch again.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkReadyManyAsk {
    pub activity_ids: Vec<String>,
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

/// What `recordings.list` answers: every recording in the library, newest first.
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

/// A bar the athlete owns, `count` of them.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkBar {
    pub kind: crate::strength::loading::BarKind,
    /// In the athlete's weight unit, which the answer that carries the bar names.
    /// Unit: varies.
    pub weight: f64,
    /// Unit: count.
    pub count: u32,
}

/// Plates of one size, `count` in total across every side.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPlate {
    /// In the athlete's weight unit.
    /// Unit: varies.
    pub weight: f64,
    /// Unit: count.
    pub count: u32,
}

/// Fixed-weight dumbbells or kettlebells, `count` single pieces.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFixedPiece {
    pub kind: crate::strength::loading::FixedKind,
    /// In the athlete's weight unit.
    /// Unit: varies.
    pub weight: f64,
    /// Unit: count.
    pub count: u32,
}

/// The bars, plates and fixed-weight pieces the athlete owns.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkEquipment {
    pub bars: Vec<FfiLinkBar>,
    pub plates: Vec<FfiLinkPlate>,
    pub fixed: Vec<FfiLinkFixedPiece>,
}

/// What `strength.equipment` answers: `None` when no setup is stored.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkEquipmentAnswer {
    /// The athlete's weight unit as a symbol, `kg` or `lb`, which the setup's weights are in.
    pub weight_symbol: String,
    pub setup: Option<FfiLinkEquipment>,
}

/// What `strength.setEquipment` is asked: the whole setup, weights in the athlete's unit, or the
/// shared setup document, which holds kilograms. A document replaces the lists.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSetEquipmentAsk {
    #[serde(default)]
    pub bars: Vec<FfiLinkBar>,
    #[serde(default)]
    pub plates: Vec<FfiLinkPlate>,
    #[serde(default)]
    pub fixed: Vec<FfiLinkFixedPiece>,
    #[serde(default)]
    pub document: Option<String>,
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
    /// their ride.
    /// Unit: count.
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
    /// Unit: identifier.
    #[serde(default)]
    pub run_id: Option<u32>,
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
#[derive(Clone, Copy)]
pub(super) enum Run {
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
    },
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
            Run::Write(_) | Run::Spool(_) | Run::SpoolRaw(_) | Run::Link(_) => true,
            Run::Phone { writes, .. } => writes,
            Run::Read(_) | Run::ReadAs(..) => false,
        }
    }
}
