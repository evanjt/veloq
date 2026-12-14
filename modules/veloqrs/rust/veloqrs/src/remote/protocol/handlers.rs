use super::*;

pub(in crate::remote) fn method(name: &str) -> Option<&'static Method> {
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

/// Whether the method changes the link of the browser that asks.
pub fn is_link(name: &str) -> bool {
    method(name).is_some_and(|method| matches!(method.run, Run::Link(_)))
}

/// Answer a request that changes the link of the browser that presented
/// `browser`.
pub fn answer_link(browser: &str, request: &str) -> String {
    let Ok(request) = serde_json::from_str::<Request>(request) else {
        return malformed();
    };
    let result = match method(&request.method).map(|method| &method.run) {
        Some(Run::Link(run)) => run(browser, request.params),
        _ => Err(format!("unknown method: {}", request.method)),
    };
    reply(request.id, result)
}

/// Remove the asking browser from the linked devices, with its pairing and
/// what it holds. Its connection stays up so this answer reaches it; any
/// later request on it is refused as not linked.
pub(super) fn link_unlink(browser: &str, _ask: Value) -> Result<Value, String> {
    let removed = crate::remote::service::unlink_browser(browser)?;
    if !removed {
        return Err(crate::remote::scope::NOT_LINKED.into());
    }
    to_result(&FfiLinkWriteDone { ok: true })
}

/// The kind of phone-answered request `name` is, if it is one.
pub fn phone_kind(name: &str) -> Option<crate::remote::phone_ask::Kind> {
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
pub(super) struct Request {
    id: u64,
    method: String,
    #[serde(default)]
    params: Value,
    /// The digest of the result the client holds for this method and
    /// arguments. Only a read looks at it.
    #[serde(default)]
    have: Option<String>,
}

pub(super) fn params<T: for<'de> Deserialize<'de>>(params: Value) -> Result<T, String> {
    let params = if params.is_null() { json!({}) } else { params };
    serde_json::from_value(params).map_err(|error| format!("bad params: {error}"))
}

pub(super) fn to_result<T: Serialize>(value: &T) -> Result<Value, String> {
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

pub(super) fn drop_rank_scores(value: &mut Value) {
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
pub(super) fn link_answer(method: &Method, mut answer: Value) -> Value {
    if method.read.is_some_and(|read| read.item.is_some()) {
        drop_library_figures(&mut answer);
    }
    answer
}

/// The changes since the copy the client holds. Settling the revision writes
/// the clock, so the phone runs this on its settings write connection.
pub(super) fn sync_changes(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) static DIRECT_ADDRESS: std::sync::Mutex<Option<std::net::SocketAddr>> =
    std::sync::Mutex::new(None);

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
pub(super) static DEVICE_NAME: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

/// Set the name the hello answer carries. An empty or blank name clears it.
pub fn set_device_name(name: &str) {
    let mut held = DEVICE_NAME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    name.trim().clone_into(&mut held);
}

pub(super) fn hello(_conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) const HEATMAP_ZOOMS: std::ops::RangeInclusive<u32> = 1..=17;

/// The phone's map read with its line layers left out. The layers are
/// fetched by URL as GeoJSON written in Rust, so no polyline crosses the link.
pub(super) fn map_screen(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn geo_route_lines(conn: &Connection, ask: Value) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let text = crate::basemap::route_lines_collection(conn).map_err(|error| error.to_string())?;
    to_result(&FfiLinkGeoText {
        text,
        packed_line: None,
    })
}

/// The lines of the activities the map filters keep, from the one filter `map.screen` reads
/// through, so the marks and the lines cannot disagree.
pub(super) fn geo_tracks(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn geo_track(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::track_collection(conn, &ask.id),
    })
}

/// One activity's GPX file as the phone's own share builds it.
pub(super) fn export_activity_gpx(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn export_activity_fit(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn export_route_gpx(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    let file =
        crate::persistence::export::route_gpx_file_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkGpxFile { file })
}

/// One route's representative line as the phone's FIT share writes it.
pub(super) fn export_route_fit(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    let file =
        crate::persistence::export::route_fit_course_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkFitFile { file })
}

/// One section's stored line as the phone's GPX share writes it.
pub(super) fn export_section_gpx(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    let file =
        crate::persistence::export::section_gpx_file_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkGpxFile { file })
}

/// One section's stored line as the phone's FIT share writes it.
pub(super) fn export_section_fit(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    let file =
        crate::persistence::export::section_fit_course_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkFitFile { file })
}

/// One activity's matched sections, its portions of them and its record
/// holdings, from the detail read's own fields.
pub(super) fn geo_activity_overlay(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn geo_sections(conn: &Connection, ask: Value) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::sections_collection(conn),
    })
}

pub(super) fn geo_route(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoGroupAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::route_feature(conn, &ask.group_id),
    })
}

pub(super) fn geo_route_latest(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoGroupAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::route_latest_feature(conn, &ask.group_id),
    })
}

pub(super) fn geo_route_attempts(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoGroupAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::route_attempts_collection(conn, &ask.group_id),
    })
}

pub(super) fn geo_section(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn nearby_places(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn geo_section_version(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn geo_section_passes(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkGeoSectionAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::section_passes_collection(conn, &ask.section_id),
    })
}

/// The tile the heatmap serves over a base, as the phone's own tile source
/// answers it, so a tile the pass drew is the same bytes on both.
pub(super) fn heatmap_tile(_conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkHeatmapTileAsk = params(ask)?;
    let base = crate::heatmap::raster::HeatmapBase::from_name(&ask.base)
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
pub(super) fn heatmap_under_point(_conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn heatmap_progress(_conn: &Connection, ask: Value) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let (processed, total) = crate::objects::tiles::tile_generation_progress();
    to_result(&FfiLinkHeatmapProgress { processed, total })
}

pub(super) fn feed_page(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn feed_totals(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn feed_label_totals(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkFeedLabelTotalsAsk = params(ask)?;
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
    let totals = crate::persistence::activities::pooled::feed_label_totals(conn, &query)
        .map_err(|error| error.to_string())?;
    to_result(&totals)
}

pub(super) fn labels_list(conn: &Connection, ask: Value) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let labels = crate::persistence::activity_labels::library_labels(conn)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkLabelList { labels })
}

pub(super) fn feed_summary(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkSummaryAsk = params(ask)?;
    let (current_start, current_end, prev_start, prev_end) =
        crate::clock::week_bounds(crate::ffi_types::int_from_wire(ask.now_wall_seconds));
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
pub(super) fn feed_sparklines(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkSparklinesAsk = params(ask)?;
    let lines = crate::persistence::wellness::pooled::sparklines_to(
        conn,
        ask.days,
        &crate::persistence::wellness::today_iso(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&lines)
}

pub(super) fn feed_filter_bounds(conn: &Connection, ask: Value) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let bounds = crate::persistence::screens::pooled::feed_filter_bounds(conn)
        .map_err(|error| error.to_string())?;
    to_result(&bounds)
}

pub(super) fn feed_highlights(conn: &Connection, ask: Value) -> Result<Value, String> {
    let mut ask: FfiLinkHighlightsAsk = params(ask)?;
    ask.ids.truncate(MAX_PAGE as usize);
    to_result(&crate::objects::activities::highlights_bundle(
        conn, &ask.ids,
    ))
}

pub(super) fn activity_summary(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let detail = crate::persistence::screens::pooled::activity_detail_data(
        conn,
        &ask.id,
        MIN_ROUTE_ACTIVITIES,
    );
    to_result(&detail.summary)
}

pub(super) fn activity_detail(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    to_result(&crate::persistence::screens::pooled::activity_detail_data(
        conn,
        &ask.id,
        MIN_ROUTE_ACTIVITIES,
    ))
}

pub(super) fn activity_neighbours(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let neighbours = crate::persistence::activities::pooled::activity_neighbours(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkActivityNeighbours {
        newer: neighbours.newer,
        older: neighbours.older,
    })
}

pub(super) fn activity_record(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let record = crate::persistence::activities::pooled::activity_record(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkActivityRecord { record })
}

/// The series the chart draws. An activity with none answers every series
/// empty, as the phone's read answers `None` and draws no chart. The cached
/// body's touch is a write, so the link leaves it to the phone.
pub(super) fn activity_streams(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkStreamsAsk = params(ask)?;
    let mut types = ask.types;
    types.sort();
    let (streams, _) =
        crate::objects::activities::chart_streams_read(conn, &ask.id, &types.join(","), ask.packed)
            .map_err(|error| error.to_string())?;
    to_result(&streams.unwrap_or_default())
}

pub(super) fn activity_range(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkRangeAsk = params(ask)?;
    let range = crate::persistence::fitness::activity_range::activity_range(
        conn, &ask.id, ask.from, ask.to,
    );
    to_result(&FfiLinkActivityRange { range })
}

pub(super) fn activity_intervals(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let intervals = crate::persistence::intervals::activity_intervals(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkActivityIntervals { intervals })
}

pub(super) fn activity_sections(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn routes_screen(conn: &Connection, ask: Value) -> Result<Value, String> {
    let mut query: crate::FfiRoutesScreenQuery = params(ask)?;
    query.group_limit = query.group_limit.min(MAX_PAGE);
    query.section_limit = query.section_limit.min(MAX_PAGE);
    to_result(&crate::persistence::pooled_routes_screen_data(conn, query))
}

pub(super) fn known_route(conn: &Connection, id: &str) -> Result<(), String> {
    crate::persistence::routes::pooled::group_by_id(conn, id)
        .map(|_| ())
        .ok_or_else(|| format!("unknown route: {id}"))
}

pub(super) fn known_section(conn: &Connection, id: &str) -> Result<(), String> {
    crate::persistence::sections::queries::pooled::section_raw(conn, id)
        .map(|_| ())
        .ok_or_else(|| format!("unknown section: {id}"))
}

pub(super) fn route_detail(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    to_result(&crate::persistence::screens::pooled::route_detail_data(
        conn, &ask.id,
    ))
}

/// The route's attempts with the delta curves computed. The ask runs on a
/// worker thread like every other, so a slow one holds no other ask back.
pub(super) fn route_performance(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn route_attempts(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn section_detail(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let detail = crate::persistence::screens::pooled::section_detail_data(conn, &ask.id);
    if detail.section.is_none() && detail.retirement.is_none() {
        return Err(format!("unknown section: {}", ask.id));
    }
    to_result(&detail)
}

/// The section's attempts with the delta curves computed, on a worker thread
/// like every other ask.
pub(super) fn section_performance(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn section_series(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn route_series(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn section_standing(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn standing_parts(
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
pub(super) fn route_standing(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn thinned_indices(count: usize, limit: usize) -> Vec<usize> {
    if count <= limit {
        return (0..count).collect();
    }
    (0..limit).map(|i| i * (count - 1) / (limit - 1)).collect()
}

/// One activity's preview: its metrics row, a thinned track and elevation
/// profile, its sections and its route, all from the detail read's own fields.
pub(super) fn activity_preview(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn section_extension_track(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn section_history(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn section_excluded(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    to_result(&FfiLinkSectionExcluded {
        activity_ids: crate::persistence::sections::queries::pooled::excluded_activity_ids(
            conn, &ask.id,
        ),
    })
}

pub(super) fn sections_retired(conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&*crate::persistence::screens::pooled::retired_map_data(
        conn,
    ))
}

pub(super) fn sections_names(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let names = crate::persistence::sections::named::pooled::named_corridors(conn)
        .into_iter()
        .map(crate::FfiNamedCorridor::from)
        .collect();
    to_result(&FfiLinkNamedCorridors { names })
}

pub(super) fn activity_exercise_sets(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let session = crate::objects::strength::exercise_session_from(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&session)
}

/// The insights bundle. The week windows are the engine's: whatever the ask
/// carries in them is replaced from its clock, as the phone's own read does.
pub(super) fn insights_data(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: crate::FfiInsightsParams = params(ask)?;
    let ask = crate::objects::fitness::with_week_bounds(ask);
    to_result(&crate::persistence::screens::pooled::insights_data(
        conn, &ask,
    ))
}

pub(super) fn insights_planned_events(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkPlannedEventsAsk = params(ask)?;
    let events = crate::persistence::calendar::pooled::planned_events(
        conn,
        crate::ffi_types::int_from_wire(ask.oldest_ts),
        crate::ffi_types::int_from_wire(ask.newest_ts),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkPlannedEvents { events })
}

pub(super) fn calendar_screen(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::persistence::screens::pooled::CalendarScreenError;
    let ask: crate::FfiCalendarScreenAsk = params(ask)?;
    match crate::persistence::screens::pooled::calendar_screen_data(conn, &ask) {
        Ok(screen) => to_result(&screen),
        Err(CalendarScreenError::BadWindow(reason)) => Err(bad(reason)),
        Err(CalendarScreenError::Database(error)) => Err(error.to_string()),
    }
}

pub(super) fn insights_workout_sections(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkWorkoutSectionsAsk = params(ask)?;
    let sections =
        crate::objects::sections::workout_sections_read(conn, &ask.sport_type, ask.limit);
    to_result(&FfiLinkWorkoutSections { sections })
}

pub(super) fn bad(reason: &str) -> String {
    format!("bad params: {reason}")
}

/// The whole-second window the phone's own reads take, refused when it ends
/// before it starts or is not a number.
pub(super) fn seconds_window(start: f64, end: f64) -> Result<(i64, i64), String> {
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
pub(super) fn day_window(days: f64) -> Result<i64, String> {
    if !days.is_finite() || days < 0.0 {
        return Err(bad("days is negative or not a number"));
    }
    Ok(crate::ffi_types::int_from_wire(days))
}

pub(super) fn iso_day(day: &str) -> Result<chrono::NaiveDate, String> {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .map_err(|_| bad(&format!("{day:?} is not a YYYY-MM-DD day")))
}

pub(super) fn fitness_screen(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn fitness_wellness(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkWellnessAsk = params(ask)?;
    if iso_day(&ask.newest)? < iso_day(&ask.oldest)? {
        return Err(bad("the window ends before it starts"));
    }
    let days =
        crate::persistence::wellness::pooled::days_with_coverage(conn, &ask.oldest, &ask.newest)
            .map_err(|error| error.to_string())?;
    to_result(&days)
}

pub(super) fn fitness_loads(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkLoadsAsk = params(ask)?;
    let (start, end) = seconds_window(ask.start_ts, ask.end_ts)?;
    let days =
        crate::persistence::fitness::derivations::pooled::daily_activity_loads(conn, start, end);
    to_result(&FfiLinkDayLoads::of(days))
}

pub(super) fn fitness_totals(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn fitness_activities(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn fitness_zones(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn fitness_zone_series(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn window_end(end_ts: Option<f64>) -> Result<Option<i64>, String> {
    match end_ts {
        None => Ok(None),
        Some(end) if end.is_finite() => Ok(Some(crate::ffi_types::int_from_wire(end))),
        Some(_) => Err(bad("endTs is not a number")),
    }
}

pub(super) fn fitness_power_curve(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkPowerCurveAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let end = window_end(ask.end_ts)?;
    let (_, curve) = crate::persistence::curves::pooled::power_curve_ending(
        conn,
        &ask.sport,
        days,
        end,
        crate::clock::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkPowerCurve { curve })
}

pub(super) fn fitness_pace_curve(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkPaceCurveAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let end = window_end(ask.end_ts)?;
    let (_, curve) = crate::persistence::curves::pooled::pace_curve_ending(
        conn,
        &ask.sport,
        days,
        ask.gap,
        end,
        crate::clock::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkPaceCurve { curve })
}

pub(super) fn fitness_hr_curve(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkHeartRateCurveAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let clock = crate::clock::Clock::now();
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

pub(super) fn fitness_curve_set(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::remote::curve_set::{FfiLinkCurveSetAsk, MAX_WINDOWS, Window, curve_set};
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
        crate::clock::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&set)
}

pub(super) fn compare_ids(ids: &[String]) -> Result<(), String> {
    use crate::remote::compare::{MAX_IDS, MIN_IDS};
    if (MIN_IDS..=MAX_IDS).contains(&ids.len()) {
        Ok(())
    } else {
        Err(bad(&format!("ids takes {MIN_IDS} to {MAX_IDS}")))
    }
}

pub(super) fn compare_series(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::remote::compare::{FfiLinkCompareSeriesAsk, MAX_POINTS};
    let ask: FfiLinkCompareSeriesAsk = params(ask)?;
    compare_ids(&ask.ids)?;
    if ask.types.is_empty() {
        return Err(bad("types takes at least one"));
    }
    if !(1..=MAX_POINTS).contains(&ask.points) {
        return Err(bad(&format!("points takes 1 to {MAX_POINTS}")));
    }
    let series =
        crate::remote::compare::compare_series(conn, &ask).map_err(|error| error.to_string())?;
    to_result(&series)
}

pub(super) fn compare_curves(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: crate::remote::compare::FfiLinkCompareCurvesAsk = params(ask)?;
    compare_ids(&ask.ids)?;
    let curves =
        crate::remote::compare::compare_curves(conn, &ask).map_err(|error| error.to_string())?;
    to_result(&curves)
}

pub(super) fn fitness_best_efforts(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkBestEffortsAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let end = window_end(ask.end_ts)?;
    let data = crate::persistence::screens::pooled::best_efforts_data_ending(
        conn,
        days,
        end,
        crate::clock::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&data)
}

pub(super) fn strength_screen(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn athlete_unit(conn: &Connection) -> Result<WeightUnit, String> {
    crate::persistence::strength_sessions::athlete_weight_unit_on(conn)
        .map_err(|error| error.to_string())
}

pub(super) fn link_screen(
    screen: crate::FfiStrengthScreenData,
    unit: WeightUnit,
) -> FfiLinkStrengthScreen {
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

pub(super) fn link_summary(
    summary: crate::FfiStrengthSummary,
    unit: WeightUnit,
) -> FfiLinkStrengthSummary {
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

pub(super) fn link_session(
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

pub(super) fn link_record(
    record: crate::FfiExerciseRecord,
    unit: WeightUnit,
) -> FfiLinkExerciseRecord {
    FfiLinkExerciseRecord {
        activity_id: record.activity_id,
        date: record.date,
        value: display_weight(record.value, unit),
    }
}

pub(super) fn link_exercise(
    detail: crate::FfiExerciseDetailData,
    unit: WeightUnit,
) -> FfiLinkExerciseDetail {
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

pub(super) fn strength_exercise(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkExerciseAsk = params(ask)?;
    let detail = crate::persistence::screens::exercise_detail_data(conn, ask.exercise_category)
        .map_err(|error| error.to_string())?;
    to_result(&link_exercise(detail, athlete_unit(conn)?))
}

pub(super) fn link_index_row(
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

pub(super) fn strength_exercises(conn: &Connection, _ask: Value) -> Result<Value, String> {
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

pub(super) fn strength_muscle(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkMuscleAsk = params(ask)?;
    let detail =
        crate::objects::strength::muscle_detail_from(conn, &ask.activity_id, &ask.muscle_slug)
            .map_err(|error| error.to_string())?;
    to_result(&detail)
}

pub(super) fn draft_set(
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

pub(super) fn last_time_sets(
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

pub(super) fn strength_picker(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn strength_last_time(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn strength_groups(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn strength_workouts(conn: &Connection, _ask: Value) -> Result<Value, String> {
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

pub(super) fn strength_live(conn: &Connection, _ask: Value) -> Result<Value, String> {
    use crate::persistence::strength_live::read_live;
    let unit = crate::persistence::strength_sessions::athlete_weight_unit_on(conn)
        .map_err(|e| e.to_string())?;
    let live = read_live(conn).map_err(|error| error.to_string())?;
    let session = live
        .as_ref()
        .map(|session| crate::objects::strength_live::session_to_ffi(session, unit, conn))
        .transpose()
        .map_err(|error| error.to_string())?;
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

pub(super) fn strength_workout(conn: &Connection, ask: Value) -> Result<Value, String> {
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
pub(super) fn session_parts(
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

pub(super) fn strength_restore_workout(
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

pub(super) fn strength_save_workout(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSaveWorkoutAsk = params(ask)?;
    let unit = athlete_unit(&engine.db)?;
    let (exercises, groups) = session_parts(ask.exercises, ask.groups, unit);
    let now = crate::clock::Clock::now().now_seconds;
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
        ranks: false,
    })
}

pub(super) fn strength_live_edit(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLiveEditAsk = params(ask)?;
    let now = crate::clock::Clock::now().now_seconds;
    let outcome = crate::objects::strength_live::edit_session(engine, &ask.edit, now)
        .map_err(|error| error.to_string())?;
    let id = outcome.session.id.clone();
    Ok(Written {
        result: to_result(&outcome)?,
        moved: "strength",
        summary: format!("Changed the live strength session ({:?})", ask.edit.kind),
        target_id: id,
        starts_backfill: false,
        ranks: false,
    })
}

pub(super) fn strength_correct_sets(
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
        ranks: false,
    })
}

pub(super) fn strength_revert_sets(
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
        ranks: false,
    })
}

pub(super) fn strength_rename_workout(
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

pub(super) fn views_list(conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&FfiLinkViewList {
        views: crate::persistence::saved_views::list(conn)?,
    })
}

pub(super) fn views_save(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewSaveAsk = params(ask)?;
    let now = crate::clock::Clock::now().now_seconds;
    let saved = crate::persistence::saved_views::save(&engine.db, &ask.name, &ask.address, now)?;
    let verb = if saved.replaced { "Replaced" } else { "Saved" };
    Ok(Written {
        result: to_result(&saved)?,
        moved: "views",
        summary: format!("{verb} the view {}", saved.view.name),
        target_id: saved.view.id.clone(),
        starts_backfill: false,
        ranks: false,
    })
}

pub(super) fn views_rename(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewRenameAsk = params(ask)?;
    let now = crate::clock::Clock::now().now_seconds;
    let view = crate::persistence::saved_views::rename(&engine.db, &ask.id, &ask.name, now)?;
    Ok(Written {
        result: to_result(&view)?,
        moved: "views",
        summary: format!("Renamed a view to {}", view.name),
        target_id: ask.id,
        starts_backfill: false,
        ranks: false,
    })
}

pub(super) fn views_reorder(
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

pub(super) fn views_remove(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkViewRemoveAsk = params(ask)?;
    let name = crate::persistence::saved_views::remove(&engine.db, &ask.id)?;
    done("views", ask.id, format!("Removed the view {name}"))
}

pub(super) fn strength_delete_workout(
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

/// Every recording in the library, whichever account it queues to.
pub(super) fn recordings_list(conn: &Connection, ask: Value) -> Result<Value, String> {
    let _: FfiLinkRecordingsAsk = params(ask)?;
    let recordings =
        crate::persistence::recordings::pooled::list(conn).map_err(|error| error.to_string())?;
    to_result(&FfiLinkRecordingsAnswer { recordings })
}

/// One recording. An id with no row answers `null`.
pub(super) fn recordings_get(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkRecordingAsk = params(ask)?;
    let recording = crate::persistence::recordings::pooled::recording(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkRecordingAnswer { recording })
}

pub(super) fn settings_get(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn settings_preferences(conn: &Connection, _ask: Value) -> Result<Value, String> {
    use crate::remote::preferences::{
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

pub(super) fn settings_profile(conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&crate::persistence::profile::athlete_profile(conn))
}

pub(super) fn settings_thresholds(conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&crate::persistence::screens::thresholds_screen_data(conn))
}

pub(super) fn settings_threshold_history(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn status_background_jobs(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let data = crate::persistence::screens::background_jobs_data(conn)
        .map_err(|error| error.to_string())?;
    to_result(&data)
}

pub(super) fn status_cache(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let data =
        crate::persistence::screens::cache_screen_data(conn).map_err(|error| error.to_string())?;
    to_result(&data)
}

pub(super) fn status_library(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let data =
        crate::persistence::screens::library_status(conn).map_err(|error| error.to_string())?;
    to_result(&data)
}

pub(super) fn status_backup(conn: &Connection, _ask: Value) -> Result<Value, String> {
    let data =
        crate::persistence::screens::backup_screen_data(conn).map_err(|error| error.to_string())?;
    to_result(&data)
}

pub(super) fn status_linked_devices(
    conn: &Connection,
    caller: &Caller,
    _ask: Value,
) -> Result<Value, String> {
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
pub(super) fn status_connections(
    conn: &Connection,
    caller: &Caller,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkConnectionsAsk = params(ask)?;
    let Some(device) = crate::persistence::linked_devices::id_of(conn, caller.browser)
        .map_err(|error| error.to_string())?
    else {
        return Err(crate::remote::scope::NOT_LINKED.into());
    };
    let limit = ask
        .limit
        .unwrap_or(crate::persistence::linked_devices::CONNECTION_ROWS)
        .min(crate::persistence::linked_devices::CONNECTION_ROWS);
    let connections = crate::persistence::linked_devices::recent_connections(conn, &device, limit)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkConnectionsAnswer { connections })
}

pub(super) fn status_coverage(conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&crate::net::sync::library_coverage_of(conn))
}

pub(super) fn status_sync(_conn: &Connection, _ask: Value) -> Result<Value, String> {
    to_result(&crate::net::sync::sync_status())
}

pub(super) fn section_rename(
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
        ranks: false,
    })
}

/// Takes a name back. An intent id that names no name, a second removal
/// included, is refused before anything changes.
pub(super) fn section_remove_name(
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
        ranks: false,
    })
}

/// The answer every edit gives: it was made.
pub(super) fn done(
    moved: &'static str,
    target_id: String,
    summary: String,
) -> Result<Written, String> {
    Ok(Written {
        result: to_result(&FfiLinkWriteDone { ok: true })?,
        moved,
        target_id,
        summary,
        starts_backfill: false,
        ranks: false,
    })
}

pub(super) fn calendar_fetch_window(_browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCalendarFetchAsk = params(ask)?;
    let (oldest, newest) = crate::net::sync::fetch_calendar_window(&ask.oldest, &ask.newest)?;
    to_result(&FfiLinkCalendarFetched { oldest, newest })
}

pub(super) fn import_begin(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportBeginAsk = params(ask)?;
    if ask.size.fract() != 0.0
        || !(0.0..=crate::remote::import::MAX_BEGIN_BYTES as f64).contains(&ask.size)
    {
        return Err("size is not a whole number of bytes the phone takes".into());
    }
    let begun = crate::remote::import::begin(
        browser,
        &crate::remote::import::Begin {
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

pub(super) fn import_commit(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    crate::remote::import::commit(browser, ask.import_id)?;
    to_result(&FfiLinkImportCommitted {
        job_id: ask.import_id,
    })
}

pub(super) fn import_confirm(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    crate::remote::import::confirm(browser, ask.import_id)?;
    to_result(&FfiLinkWriteDone { ok: true })
}

pub(super) fn import_preview(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportPreviewAsk = params(ask)?;
    let preview = match crate::remote::import::stage(ask.import_id) {
        Some(crate::remote::import::Stage::Scanned { run_id, .. }) => {
            crate::ffi_types::FfiImportPreview::read(conn, run_id, ask.kind, ask.offset, ask.limit)
        }
        _ => None,
    };
    to_result(&FfiLinkImportPreview { preview })
}

pub(super) fn import_cancel(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    crate::remote::import::cancel(browser, ask.import_id)?;
    to_result(&FfiLinkWriteDone { ok: true })
}

pub(super) fn import_stop(_browser: &str, _ask: Value) -> Result<Value, String> {
    crate::net::import::cancel();
    to_result(&FfiLinkWriteDone { ok: true })
}

/// The most digests one `import.check` answers.
pub const IMPORT_CHECK_MAX: usize = 1000;

pub(super) fn import_check(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn import_status(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    to_result(&import_status_of(
        conn,
        crate::remote::import::stage(ask.import_id),
    )?)
}

/// The rides named by `stored_keys` as table rows, newest start first. A key
/// whose row is gone is left out.
pub(super) fn import_rows(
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
pub(super) fn import_status_of(
    conn: &Connection,
    stage: Option<crate::remote::import::Stage>,
) -> Result<FfiLinkImportStatus, String> {
    use crate::net::import::{Halt, Progress};
    use crate::persistence::import_runs::{self, RunState};
    use crate::remote::import::Stage;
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
        run_id: progress.run_id.and_then(|id| u32::try_from(id).ok()),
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
                crate::remote::service::now(),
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
                crate::remote::service::now(),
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
pub(super) fn export_options(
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

pub(super) fn export_begin(browser: &str, ask: Value) -> Result<Value, String> {
    let (options, narrowing) = export_options(ask)?;
    let export_id = crate::remote::export::begin(browser, options, narrowing)?;
    to_result(&FfiLinkExportBegun { export_id })
}

pub(super) fn export_estimate(conn: &Connection, ask: Value) -> Result<Value, String> {
    let (options, narrowing) = export_options(ask)?;
    let estimate =
        crate::persistence::library_export::estimate_library_export(conn, options, &narrowing)?;
    to_result(&FfiLinkExportEstimate {
        rides: estimate.rides,
        bytes: estimate.bytes,
    })
}

pub(super) fn export_status(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkExportRef = params(ask)?;
    let status = crate::remote::export::status(browser, &ask.export_id)?;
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
pub(super) fn whole_bytes(value: f64, name: &str) -> Result<u64, String> {
    if value.fract() != 0.0 || !(0.0..9_007_199_254_740_992.0).contains(&value) {
        return Err(format!("{name} is not a whole number of bytes"));
    }
    Ok(value as u64)
}

pub(super) fn export_read(browser: &str, ask: Value) -> Result<Vec<u8>, String> {
    let ask: FfiLinkExportReadAsk = params(ask)?;
    crate::remote::export::read(
        browser,
        &ask.export_id,
        whole_bytes(ask.offset, "offset")?,
        whole_bytes(ask.length, "length")?,
    )
}

pub(super) fn export_done(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkExportRef = params(ask)?;
    crate::remote::export::done(browser, &ask.export_id)?;
    to_result(&FfiLinkWriteDone { ok: true })
}

pub(super) fn error_message(error: crate::error::VeloqError) -> String {
    error.to_string()
}

/// The name a route is shown under now, else its id.
pub(super) fn route_label(engine: &crate::persistence::PersistentEngine, id: &str) -> String {
    crate::persistence::routes::pooled::all_route_names(&engine.db)
        .remove(id)
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| id.to_owned())
}

/// The name an activity is shown under, else its id.
pub(super) fn activity_label(engine: &crate::persistence::PersistentEngine, id: &str) -> String {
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

pub(super) fn section_set_lift(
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

pub(super) fn section_accept(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    engine.accept_section(&ask.id)?;
    done("sections", ask.id, format!("Accepted section {shown}"))
}

pub(super) fn section_accept_many(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionIdsAsk = params(ask)?;
    let ids = engine.accept_sections(&ask.ids)?;
    sections_accepted(ids)
}

pub(super) fn section_accept_all(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let ids = engine.accept_all_sections_listed()?;
    sections_accepted(ids)
}

/// The answer to a write that accepted these sections.
pub(super) fn sections_accepted(ids: Vec<String>) -> Result<Written, String> {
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
        ranks: false,
    })
}

pub(super) fn section_unaccept(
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

pub(super) fn section_enable(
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
pub(super) fn refuse_hiding_custom(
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

pub(super) fn section_disable(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    refuse_hiding_custom(engine, std::slice::from_ref(&ask.id))?;
    let shown = section_label(engine, &ask.id);
    engine.disable_section(&ask.id)?;
    done("sections", ask.id, format!("Disabled section {shown}"))
}

pub(super) fn section_set_enabled_many(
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

pub(super) fn section_delete(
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

pub(super) fn section_exclude_activity(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::set_exclusion(engine, &ask.id, &ask.activity_id, None, true)
        .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Excluded {activity} from section {section}"),
    )
}

pub(super) fn section_include_activity(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::set_exclusion(engine, &ask.id, &ask.activity_id, None, false)
        .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Included {activity} in section {section}"),
    )
}

pub(super) fn section_exclude_lap(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLapAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::set_exclusion(
        engine,
        &ask.id,
        &ask.activity_id,
        Some(ask.start_index),
        true,
    )
    .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Excluded a lap of {activity} from section {section}"),
    )
}

pub(super) fn section_include_lap(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLapAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::set_exclusion(
        engine,
        &ask.id,
        &ask.activity_id,
        Some(ask.start_index),
        false,
    )
    .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Included a lap of {activity} in section {section}"),
    )
}

/// A parameter an edit reads, refused by name when the ask lacks it.
pub(super) fn needed<T>(value: Option<T>, edit: &str, name: &str) -> Result<T, String> {
    value.ok_or_else(|| bad(&format!("{edit} needs {name}")))
}

/// The engine edit a bounds ask names, with the parameters it reads.
pub(super) fn bounds_edit(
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
pub(super) fn section_bounds_preview(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn section_edit_bounds(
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
pub(super) fn edited(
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
        ranks: false,
    })
}

pub(super) fn section_create(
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
        ranks: true,
    })
}

pub(super) fn section_merge_preview(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn section_merge(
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
        ranks: false,
    })
}

pub(super) fn section_restore(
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

pub(super) fn route_set_reference(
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

pub(super) fn route_reset_reference(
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

pub(super) fn route_rename(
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

pub(super) fn route_exclude_activity(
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

pub(super) fn route_include_activity(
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

pub(super) fn heatmap_set_hidden(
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

pub(super) fn heatmap_set_hidden_many(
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

pub(super) fn activity_set_edit(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkActivityEditAsk = params(ask)?;
    let activity = activity_label(engine, &ask.activity_id);
    let held = crate::persistence::activity_edits::of(&engine.db, &ask.activity_id)
        .map_err(|error| error.to_string())?;
    engine.set_activity_edit(&ask.activity_id, &ask.edit)?;
    let summary = if ask.edit == crate::persistence::activity_edits::ActivityEdit::default() {
        format!("Cleared the edits of {activity}")
    } else {
        format!("Edited {activity}")
    };
    Ok(Written {
        result: to_result(&held)?,
        moved: "activities",
        target_id: ask.activity_id,
        summary,
        starts_backfill: false,
        ranks: false,
    })
}

pub(super) fn activity_set_labels(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLabelsSetAsk = params(ask)?;
    if ask.activity_ids.len() > MAX_TOTAL_IDS {
        return Err(format!(
            "at most {MAX_TOTAL_IDS} activities may be labelled at once"
        ));
    }
    let count = ask
        .activity_ids
        .iter()
        .collect::<std::collections::HashSet<_>>()
        .len();
    let changes = engine.set_activity_labels(&ask.activity_ids, &ask.add, &ask.remove)?;
    let noun = if count == 1 { "activity" } else { "activities" };
    let part = |n: usize| format!("{n} {}", if n == 1 { "label" } else { "labels" });
    let summary = match (ask.add.is_empty(), ask.remove.is_empty()) {
        (false, true) => format!("Added {} to {count} {noun}", part(ask.add.len())),
        (true, false) => format!("Removed {} from {count} {noun}", part(ask.remove.len())),
        _ => format!("Changed the labels of {count} {noun}"),
    };
    Ok(Written {
        result: to_result(&FfiLinkLabelChanges { changes })?,
        moved: "activities",
        target_id: String::new(),
        summary,
        starts_backfill: false,
        ranks: false,
    })
}

pub(super) fn labels_rename(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLabelRenameAsk = params(ask)?;
    let activity_ids = engine.rename_label(&ask.from, &ask.to)?;
    Ok(Written {
        result: to_result(&FfiLinkLabelIds { activity_ids })?,
        moved: "activities",
        target_id: String::new(),
        summary: format!("Renamed the label {} to {}", ask.from.trim(), ask.to.trim()),
        starts_backfill: false,
        ranks: false,
    })
}

pub(super) fn labels_remove(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLabelRemoveAsk = params(ask)?;
    let activity_ids = engine.remove_label(&ask.label)?;
    Ok(Written {
        result: to_result(&FfiLinkLabelIds { activity_ids })?,
        moved: "activities",
        target_id: String::new(),
        summary: format!("Removed the label {}", ask.label.trim()),
        starts_backfill: false,
        ranks: false,
    })
}

pub(super) fn activity_ready_many(
    _engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkReadyManyAsk = params(ask)?;
    let count = ask
        .activity_ids
        .iter()
        .collect::<std::collections::HashSet<_>>()
        .len();
    crate::net::ready_many::start(ask.activity_ids)?;
    let noun = if count == 1 { "activity" } else { "activities" };
    done(
        "activities",
        String::new(),
        format!("Started fetching {count} {noun} again"),
    )
}

pub(super) fn activity_stop_ready_many(
    _engine: &mut crate::persistence::PersistentEngine,
    _ask: Value,
) -> Result<Written, String> {
    crate::net::ready_many::READY_MANY.stop();
    done(
        "activities",
        String::new(),
        "Stopped fetching activities again".into(),
    )
}

pub(super) fn detection_settings(conn: &Connection, _ask: Value) -> Result<Value, String> {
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
pub(super) fn positive(name: &str, value: f64) -> Result<(), String> {
    if value.is_finite() && value > 0.0 {
        Ok(())
    } else {
        Err(format!("{name} must be a positive number"))
    }
}

/// The checks the phone's grouping input makes: a match percentage past 100
/// can never be met.
pub(super) fn check_strictness(ask: &FfiLinkStrictness) -> Result<(), String> {
    positive("minMatchPct", ask.min_match_pct)?;
    positive("endpointThreshold", ask.endpoint_threshold)?;
    if ask.min_match_pct > 100.0 {
        return Err("minMatchPct must be at most 100".to_owned());
    }
    Ok(())
}

/// The checks the phone's detection input makes: every parameter positive, and
/// a visit count of at least one.
pub(super) fn check_section_config(config: &crate::FfiSectionConfig) -> Result<(), String> {
    positive("proximityThreshold", config.proximity_threshold)?;
    positive("minSectionLength", config.min_section_length)?;
    positive("maxSectionLength", config.max_section_length)?;
    positive("divergenceThreshold", config.divergence_threshold)?;
    if config.min_activities == 0 {
        return Err("minActivities must be at least 1".to_owned());
    }
    Ok(())
}

pub(super) fn on_off(on: bool) -> &'static str {
    if on { "on" } else { "off" }
}

pub(super) fn detection_set_enabled(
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

pub(super) fn detection_set_strictness(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkStrictness = params(ask)?;
    check_strictness(&ask)?;
    let (was_pct, was_metres) = engine.match_strictness();
    engine
        .set_match_strictness(ask.min_match_pct, ask.endpoint_threshold)
        .map_err(|e| e.to_string())?;
    done(
        "settings",
        String::new(),
        format!(
            "Changed route matching from {was_pct}% and {was_metres} m to {}% and {} m",
            ask.min_match_pct, ask.endpoint_threshold
        ),
    )
}

pub(super) fn detection_set_section_config(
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
pub(super) const PREVIEW_LINE_POINTS: usize = 400;

/// The longest the link waits on one grouping run before it asks the run to stop.
pub(super) const GROUPING_PREVIEW_CEILING: std::time::Duration = std::time::Duration::from_secs(60);

pub(super) fn link_preview_section(
    section: crate::FfiPreviewSection,
) -> FfiLinkDetectionPreviewSection {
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
pub(super) fn wire_word<T: Serialize>(value: &T) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|word| word.as_str().map(str::to_owned))
        .unwrap_or_default()
}

pub(super) fn detection_preview_areas(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkDetectionPreviewAreasAsk = params(ask)?;
    let areas = crate::persistence::sections::preview::pooled::preview_centres(conn, ask.limit);
    to_result(&FfiLinkDetectionPreviewAreas { areas })
}

pub(super) fn detection_preview_current(conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn detection_preview_progress(_conn: &Connection, _ask: Value) -> Result<Value, String> {
    let progress = crate::objects::preview::SectionPreview::new().progress();
    to_result(&FfiLinkDetectionPreviewProgress {
        state: wire_word(&progress.state),
        phase: progress.phase,
        completed: progress.completed,
        total: progress.total,
        percent: progress.percent,
    })
}

pub(super) fn detection_preview_take(_conn: &Connection, _ask: Value) -> Result<Value, String> {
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

pub(super) fn detection_grouping_preview(_conn: &Connection, ask: Value) -> Result<Value, String> {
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

pub(super) fn detection_preview_start(_browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkDetectionPreviewStartAsk = params(ask)?;
    if !ask.lat.is_finite() || !ask.lng.is_finite() {
        return Err("the point is not finite".to_owned());
    }
    check_section_config(&ask.config)?;
    let started = crate::objects::preview::SectionPreview::new()
        .start(ask.lat, ask.lng, ask.config)
        .map_err(|error| error.to_string())?;
    let outcome = wire_word(&started.outcome);
    let hold = if outcome == "held" {
        crate::error::with_reader(crate::persistence::empty_reason::current_hold)
            .ok()
            .flatten()
    } else {
        None
    };
    to_result(&FfiLinkDetectionPreviewStarted {
        outcome,
        retry_at_ms: started.retry_at_ms,
        hold,
    })
}

pub(super) fn detection_preview_cancel(_browser: &str, _ask: Value) -> Result<Value, String> {
    to_result(&FfiLinkDetectionPreviewCancelled {
        cancelled: crate::objects::preview::SectionPreview::new().cancel(),
    })
}

pub(super) fn settings_set(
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

pub(super) fn threshold_label(field: crate::FfiThresholdField) -> &'static str {
    use crate::FfiThresholdField::{
        FatigueDays, FitnessDays, Ftp, MaxHr, RestingHr, ThresholdHr, ThresholdPace, WeightKg,
    };
    match field {
        Ftp => "FTP",
        ThresholdHr => "threshold heart rate",
        MaxHr => "maximum heart rate",
        RestingHr => "resting heart rate",
        WeightKg => "weight",
        ThresholdPace => "threshold pace",
        FitnessDays => "fitness days",
        FatigueDays => "fatigue days",
    }
}

pub(super) fn settings_set_threshold(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkThresholdAsk = params(ask)?;
    if !crate::persistence::screens::THRESHOLD_SPORTS.contains(&ask.sport.as_str()) {
        return Err(format!("{} has no thresholds on the phone", ask.sport));
    }
    if !crate::persistence::screens::offered_figures(&ask.sport)
        .iter()
        .any(|(offered, _)| *offered == ask.field)
    {
        return Err(format!("{} has no such threshold on the phone", ask.sport));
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

pub(super) fn settings_set_zones(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkZoneBoundsAsk = params(ask)?;
    if !crate::persistence::screens::THRESHOLD_SPORTS.contains(&ask.sport.as_str()) {
        return Err(format!("{} has no zones on the phone", ask.sport));
    }
    if matches!(ask.kind, crate::FfiZoneKind::Power)
        && !crate::persistence::screens::offers_power(&ask.sport)
    {
        return Err(format!("{} has no power zones on the phone", ask.sport));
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
pub(super) fn section_label(engine: &crate::persistence::PersistentEngine, id: &str) -> String {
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

pub(super) fn malformed() -> String {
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
pub(super) fn reply_having(id: u64, result: Result<Value, String>, have: Option<&str>) -> String {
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
            ranks: false,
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
    if let Some(refusal) =
        held.and_then(|held| crate::remote::scope::refusal(Some(held), &request.method))
    {
        return Answered {
            reply: reply(request.id, Err(refusal)),
            moved: None,
            starts_backfill: false,
            ranks: false,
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
                crate::remote::service::now(),
            );
            if let Err(error) = logged {
                log::warn!("veloqrs: [remote] a write was made and not logged: {error}");
            }
            Answered {
                reply: reply(request.id, Ok(written.result)),
                moved: Some(written.moved),
                starts_backfill: written.starts_backfill,
                ranks: written.ranks,
            }
        }
        Err(error) => Answered {
            reply: reply(request.id, Err(error)),
            moved: None,
            starts_backfill: false,
            ranks: false,
        },
    }
}
