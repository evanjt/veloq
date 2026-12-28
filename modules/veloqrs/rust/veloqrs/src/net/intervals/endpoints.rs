//! One async fetcher per intervals.icu endpoint: build request → transport →
//! serde parse → convert.
//! Credentials live on the `Transport`; callers pass only ids and params.

use super::wire::*;
use crate::net::governor::Dispatch;
use crate::net::transport::{FilePart, NetError, Transport};
use crate::net::types::*;
use std::time::Duration;

/// Streams requested for the library: the series the server computes only
/// when asked for by name, and the ones the screens read. The request also
/// carries `includeDefaults=true` (see [`stream_params`]), which returns every
/// series the server holds for the activity, custom ones included, so a series
/// whose name this list has never heard of is still fetched and stored. The
/// server refuses a request naming a type it does not know, so the list holds
/// only names it has accepted.
pub const DEFAULT_STREAM_TYPES: &str = "time,distance,latlng,velocity_smooth,heartrate,watts,altitude,fixed_altitude,cadence,grade_smooth,temp,w_bal,ga_velocity,raw_watts,fixed_watts,raw_heartrate,fixed_heartrate,bearing,stride_length,strain,flight_time,moving,vertical_speed,dfa_a1,artifacts,yaw,wind_speed,wind_gust,wind_deg,weather_temp,feels_like";

/// Series the stream pass asks for an activity stocked before the library ask
/// named weather: the five weather series, and the coordinates whose mask lines
/// them up with the stored track. Named alone, with no `includeDefaults`, so the
/// answer carries nothing the store already holds.
pub const WEATHER_STREAM_TYPES: &str =
    "latlng,wind_speed,wind_gust,wind_deg,weather_temp,feels_like";

/// Series the bulk track ingest asks for: the coordinates, the altitude the
/// device recorded, and the clock the section lap times are read off, which
/// would otherwise cost a second `time,latlng` request per activity.
pub const TRACK_STREAM_TYPES: &str = "latlng,altitude,time";

/// Series the elevation backfill asks for. The coordinates of every row in
/// its queue are already on the device, so asking for them again costs about
/// five times the bytes and buys nothing. The corrected series is asked for
/// beside the recorded one because its presence, with no recorded one, is the
/// answer that the device recorded none; without it that answer would be empty
/// and cost a second request.
pub const ELEVATION_STREAM_TYPES: &str = "fixed_altitude,altitude";

/// `GET /athlete/{id}` as the untyped body. `AthleteRecord` models three
/// fields; the profile screens read unit preferences beyond them, so the body
/// is what gets persisted.
pub async fn fetch_athlete_body(
    t: &Transport,
    athlete_id: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<String, NetError> {
    let bytes = t
        .get_bytes(&format!("/athlete/{}", athlete_id), &[], dispatch)
        .await?;
    decode_body(bytes)
}

/// `GET /athlete/{id}/sport-settings` as the untyped body, for the same reason
/// as `fetch_athlete_body`.
pub async fn fetch_sport_settings_body(
    t: &Transport,
    athlete_id: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<String, NetError> {
    let bytes = t
        .get_bytes(
            &format!("/athlete/{}/sport-settings", athlete_id),
            &[],
            dispatch,
        )
        .await?;
    decode_body(bytes)
}

/// `GET /athlete/{id}/fitness-model-events` as the untyped body. The engine
/// reads only the fitness and fatigue days out of it.
pub async fn fetch_fitness_model_events_body(
    t: &Transport,
    athlete_id: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<String, NetError> {
    let bytes = t
        .get_bytes(
            &format!("/athlete/{}/fitness-model-events", athlete_id),
            &[],
            dispatch,
        )
        .await?;
    decode_body(bytes)
}

/// `GET /athlete/{id}/wellness` returning each day both typed and as its own
/// body, from a single request. Rust computes on the typed values; the UI
/// reads fields the record does not model.
pub async fn fetch_wellness_with_bodies(
    t: &Transport,
    athlete_id: &str,
    oldest: &str,
    newest: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<(WellnessRecord, String)>, NetError> {
    let bytes = t
        .get_bytes(
            &format!("/athlete/{}/wellness", athlete_id),
            &[("oldest", oldest), ("newest", newest)],
            dispatch,
        )
        .await?;
    split_page(&bytes)
}

/// A JSON array page split into each item typed and as its own body, the body
/// being the item's bytes exactly as the server sent them.
///
/// Each item is held as a slice of the page and parsed on its own, so the
/// page is never built into a tree: a 200-activity page of several megabytes
/// costs its bodies and one record at a time rather than a tree several times
/// its size. The stored text keeps the server's key order.
pub fn split_page<T: serde::de::DeserializeOwned>(
    bytes: &[u8],
) -> Result<Vec<(T, String)>, NetError> {
    let items: Vec<&serde_json::value::RawValue> =
        serde_json::from_slice(bytes).map_err(|e| NetError::Decode(e.to_string()))?;

    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let raw = item.get();
        let record: T = serde_json::from_str(raw).map_err(|e| NetError::Decode(e.to_string()))?;
        out.push((record, raw.to_owned()));
    }
    Ok(out)
}

/// Response bytes as UTF-8. intervals.icu always answers JSON, so a body that
/// is not valid UTF-8 is a decode failure rather than something to store.
fn decode_body(bytes: Vec<u8>) -> Result<String, NetError> {
    String::from_utf8(bytes).map_err(|e| NetError::Decode(e.to_string()))
}

/// `GET /athlete/me` - discover the current athlete from the credential alone.
pub async fn fetch_current_athlete(
    t: &Transport,
    dispatch: impl Into<Dispatch>,
) -> Result<AthleteRecord, NetError> {
    t.get_json("/athlete/me", &[], dispatch).await
}

/// `GET /athlete/{id}/activities` returning each activity both typed and as
/// its own body. Rust aggregates on the typed values; the feed and detail
/// screens read fields the record does not model.
/// `limit` caps the answer at that many, newest first. The endpoint requires
/// the date range either way, so a count is a narrowing of a window and never
/// a replacement for one.
pub async fn fetch_activities_with_bodies(
    t: &Transport,
    athlete_id: &str,
    oldest: &str,
    newest: &str,
    include_stats: bool,
    limit: Option<u32>,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<(ActivityRecord, String)>, NetError> {
    let fields = activity_list_fields(include_stats);
    let mut params: Vec<(&str, &str)> =
        vec![("oldest", oldest), ("newest", newest), ("fields", &fields)];
    let limit = limit.map(|n| n.to_string());
    if let Some(limit) = limit.as_deref() {
        params.push(("limit", limit));
    }
    let bytes = t
        .get_bytes(
            &format!("/athlete/{}/activities", athlete_id),
            &params,
            dispatch,
        )
        .await?;
    split_page(&bytes)
}

/// The whole history as five fields an activity: the oldest date, the year
/// counts and the census, all from one pull.
pub async fn fetch_activity_history_summary(
    t: &Transport,
    athlete_id: &str,
    today: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<ActivityHistorySummary, NetError> {
    let acts: Vec<CensusRecord> = t
        .get_json(
            &format!("/athlete/{}/activities", athlete_id),
            &[
                ("oldest", "2000-01-01"),
                ("newest", today),
                (
                    "fields",
                    "id,start_date_local,created,icu_sync_date,stream_types",
                ),
            ],
            dispatch,
        )
        .await?;
    Ok(ActivityHistorySummary {
        oldest: oldest_activity_date(&acts),
        counts_by_year: activity_counts_by_year(&acts),
        entries: acts.iter().map(ActivityCensusEntry::from).collect(),
    })
}

/// `GET /activity/{id}/streams.json` → parsed streams, every series reduced to
/// the `latlng` index space. A ragged series is reduced to that space with its
/// gaps as NaN, never shifted, so it costs its own samples and not the
/// response. A `latlng` series that disagrees with itself is rejected: it
/// defines the index space, so nothing in the response can be trusted.
pub async fn fetch_streams(
    t: &Transport,
    activity_id: &str,
    types: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<ParsedStreams, NetError> {
    let raw = fetch_stream_series(t, activity_id, types, dispatch).await?;
    let parsed = parse_streams(raw);
    if !parsed.misaligned.is_empty() {
        let detail = parsed
            .misaligned
            .iter()
            .map(|m| format!("{} has {} of {}", m.series, m.len, m.expected))
            .collect::<Vec<_>>()
            .join(", ");
        if parsed.misaligned.iter().any(|m| m.series == "latlng") {
            return Err(NetError::Decode(format!(
                "activity {} streams misaligned: {}",
                activity_id, detail
            )));
        }
        log::warn!(
            "[Streams] activity {} carries misaligned series: {}",
            activity_id,
            detail
        );
    }
    Ok(parsed)
}

/// The altitude series the device recorded for one activity, in the index
/// space upstream holds.
///
/// `None` is a response that carried no altitude series at all, which is
/// upstream saying nothing yet rather than saying there is none. A recorded
/// series that cannot be filled, or a corrected one with none beside it, comes
/// back as `Some` with no sample, and that is final.
pub async fn fetch_altitude(
    t: &Transport,
    activity_id: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Option<ParsedStreams>, NetError> {
    let raw = fetch_stream_series(t, activity_id, ELEVATION_STREAM_TYPES, dispatch).await?;
    if !raw
        .iter()
        .any(|s| s.kind == "altitude" || s.kind == "fixed_altitude")
    {
        return Ok(None);
    }
    // `parse_streams` owns which of the two is the elevation, here as in the
    // full track ingest.
    Ok(Some(parse_streams(raw)))
}

/// `GET /activity/{id}/streams.json` as the untyped body. The read parses it
/// with `parse_streams`, the single transform, so the cache keeps what the
/// server sent.
pub async fn fetch_streams_body(
    t: &Transport,
    activity_id: &str,
    types: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<String, NetError> {
    decode_body(fetch_streams_bytes(t, activity_id, types, dispatch).await?)
}

/// `GET /activity/{id}/streams.json` as the bytes the server sent, for a
/// caller that decodes or reduces the answer itself.
pub async fn fetch_streams_bytes(
    t: &Transport,
    activity_id: &str,
    types: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<u8>, NetError> {
    t.get_bytes(&streams_path(activity_id), &stream_params(types), dispatch)
        .await
}

/// `GET /activity/{id}/streams.json` as the series the server listed, typed
/// and in its own index space, with nothing reduced.
pub async fn fetch_stream_series(
    t: &Transport,
    activity_id: &str,
    types: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<StreamDto>, NetError> {
    t.get_json(&streams_path(activity_id), &stream_params(types), dispatch)
        .await
}

/// The query of a streams request. The library-wide ask adds
/// `includeDefaults=true`, so the answer holds every series the server has for
/// the activity and not only the ones named; the narrow asks (track,
/// elevation) name what they need and nothing else.
fn stream_params(types: &str) -> Vec<(&str, &str)> {
    let mut params = vec![("types", types)];
    if types == DEFAULT_STREAM_TYPES {
        params.push(("includeDefaults", "true"));
    }
    params
}

fn streams_path(activity_id: &str) -> String {
    format!("/activity/{}/streams.json", activity_id)
}

/// `GET /activity/{id}/file`, the original file uploaded for the activity, as
/// the bytes the server sent.
pub async fn fetch_original_file(
    t: &Transport,
    activity_id: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<u8>, NetError> {
    t.get_bytes(&format!("/activity/{}/file", activity_id), &[], dispatch)
        .await
}

/// `GET /activity/{id}` as the untyped body. The detail screen reads far more
/// than `ActivityRecord` models.
pub async fn fetch_activity_body(
    t: &Transport,
    activity_id: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<String, NetError> {
    let bytes = t
        .get_bytes(&format!("/activity/{}", activity_id), &[], dispatch)
        .await?;
    decode_body(bytes)
}

/// An activity's `time` stream as whole seconds, for the section-performance
/// lap maths. A section addresses this array with the indices it holds into the
/// stored track, so `latlng` is requested alongside `time` to put both in the
/// one index space. Without it a single dropped coordinate shifts every lap
/// time on the activity. A negative sample is clamped rather than dropped.
///
/// Empty when upstream has no `time`. With no coordinates there is no mask,
/// so the series comes back as upstream sent it and the store's length check
/// judges it. A `time` out of step with coordinates that did come back is an
/// error rather than a series padded or cut to fit, so the activity stays
/// owed rather than timed off the wrong samples.
pub async fn fetch_time_stream(
    t: &Transport,
    activity_id: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<u32>, NetError> {
    use crate::net::types::{TrackClock, track_clock};
    let parsed = fetch_streams(t, activity_id, "time,latlng", dispatch).await?;
    match track_clock(&parsed) {
        TrackClock::Fits(times) => Ok(times),
        TrackClock::Absent => Ok(Vec::new()),
        TrackClock::OutOfStep if parsed.latlng.is_empty() => {
            Ok(parsed.time.iter().map(|v| (*v).max(0) as u32).collect())
        }
        TrackClock::OutOfStep => Err(NetError::Decode(format!(
            "activity {activity_id} time is out of step with its coordinates"
        ))),
    }
}

/// `GET /athlete/{id}/events` - calendar events (planned workouts, notes,
/// targets) over a date window, as untyped bodies. `resolve=true` expands the
/// workout document the planner screens render.
pub async fn fetch_calendar_events_bodies(
    t: &Transport,
    athlete_id: &str,
    oldest: &str,
    newest: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<(String, String, String)>, NetError> {
    let bytes = t
        .get_bytes(
            &format!("/athlete/{}/events", athlete_id),
            &[("oldest", oldest), ("newest", newest), ("resolve", "true")],
            dispatch,
        )
        .await?;
    split_event_page(&bytes)
}

/// `GET /athlete/{id}/events/{event_id}`: the event's body, or `None` when
/// the source answers not found.
pub async fn fetch_calendar_event(
    t: &Transport,
    athlete_id: &str,
    event_id: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Option<String>, NetError> {
    match t
        .get_bytes(
            &format!("/athlete/{}/events/{}", athlete_id, event_id),
            &[],
            dispatch,
        )
        .await
    {
        Ok(bytes) => decode_body(bytes).map(Some),
        Err(NetError::Http { status: 404, .. }) => Ok(None),
        Err(e) => Err(e),
    }
}

/// `POST /athlete/{id}/events/bulk?upsert=true`: each event made, or replaced
/// where its external id is already there. `events` is the array the
/// connector built. Answers `(id, start_date_local, body)` for each event the
/// server answered.
pub async fn upsert_calendar_events(
    t: &Transport,
    athlete_id: &str,
    events: &serde_json::Value,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<(String, String, String)>, NetError> {
    let bytes = t
        .post_json(
            &format!("/athlete/{}/events/bulk?upsert=true", athlete_id),
            events,
            dispatch,
        )
        .await?;
    split_event_page(&bytes)
}

/// `PUT /athlete/{id}/events/{event_id}` with only the fields given, so every
/// other field stays as the server holds it. Answers the event's body as it
/// now stands, `None` when the source answers not found.
pub async fn update_calendar_event(
    t: &Transport,
    athlete_id: &str,
    event_id: &str,
    fields: &serde_json::Value,
    dispatch: impl Into<Dispatch>,
) -> Result<Option<String>, NetError> {
    match t
        .put_json(
            &format!("/athlete/{}/events/{}", athlete_id, event_id),
            fields,
            dispatch,
        )
        .await
    {
        Ok(bytes) => decode_body(bytes).map(Some),
        Err(NetError::Http { status: 404, .. }) => Ok(None),
        Err(e) => Err(e),
    }
}

/// `DELETE /athlete/{id}/events/{event_id}`, that event alone. It never asks
/// for `others`, so the events made with it stay, and there is no range
/// delete. `false` when the source answers not found.
pub async fn delete_calendar_event(
    t: &Transport,
    athlete_id: &str,
    event_id: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<bool, NetError> {
    match t
        .delete(
            &format!("/athlete/{}/events/{}", athlete_id, event_id),
            dispatch,
        )
        .await
    {
        Ok(_) => Ok(true),
        Err(NetError::Http { status: 404, .. }) => Ok(false),
        Err(e) => Err(e),
    }
}

/// The fields the calendar index asks for. The end and category come back
/// with the rest, though the index is judged by its start day alone, as the
/// list is.
const CALENDAR_INDEX_FIELDS: &str =
    "id,updated,start_date_local,end_date_local,category,paired_activity_id";

/// `GET /athlete/{id}/events` with only the index fields: every event's id,
/// `updated`, start day and paired activity over the window, a tenth of the
/// bytes of the bodies.
pub async fn fetch_calendar_index(
    t: &Transport,
    athlete_id: &str,
    oldest: &str,
    newest: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<crate::persistence::calendar_store::IndexRow>, NetError> {
    let bytes = t
        .get_bytes(
            &format!("/athlete/{}/events", athlete_id),
            &[
                ("oldest", oldest),
                ("newest", newest),
                ("fields", CALENDAR_INDEX_FIELDS),
            ],
            dispatch,
        )
        .await?;
    split_calendar_index(&bytes)
}

/// An index page as one row per event. An event with no id is skipped, as
/// the list skips it. A row that leaves out `paired_activity_id` is held as
/// saying nothing of its pair, and one that sends it empty as unpaired.
pub fn split_calendar_index(
    bytes: &[u8],
) -> Result<Vec<crate::persistence::calendar_store::IndexRow>, NetError> {
    let items: Vec<serde_json::Map<String, serde_json::Value>> =
        serde_json::from_slice(bytes).map_err(|e| NetError::Decode(e.to_string()))?;
    // Read as the stored body's columns are, so an unchanged event compares
    // equal.
    let text = |value: &serde_json::Value| match value {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Number(n) => Some(n.to_string()),
        _ => None,
    };
    Ok(items
        .into_iter()
        .filter_map(|item| {
            let event_id = item.get("id").map(value_to_id)?;
            Some(crate::persistence::calendar_store::IndexRow {
                event_id,
                updated: item.get("updated").and_then(text),
                first_day: item
                    .get("start_date_local")
                    .and_then(serde_json::Value::as_str)
                    .and_then(|start| start.get(..10))
                    .map(str::to_owned),
                paired: item
                    .get("paired_activity_id")
                    .map(|pair| crate::persistence::calendar::paired_activity_id(Some(pair))),
            })
        })
        .collect())
}

/// The two fields an event is stored under. Left as values so an event whose
/// date is not a string is skipped like one with no date, rather than failing
/// the page.
#[derive(serde::Deserialize)]
struct EventKey {
    #[serde(default)]
    id: Option<serde_json::Value>,
    #[serde(default)]
    start_date_local: Option<serde_json::Value>,
}

/// An events page as `(id, start_date_local, body)` per event, each body the
/// event's bytes as sent.
pub fn split_event_page(bytes: &[u8]) -> Result<Vec<(String, String, String)>, NetError> {
    let items: Vec<(EventKey, String)> = split_page(bytes)?;
    Ok(items
        .into_iter()
        .filter_map(|(key, body)| {
            // An event with no id cannot be keyed, and one with no date cannot be
            // windowed. Either way it would be unreachable, so skip it.
            let id = key.id.as_ref().map(value_to_id)?;
            let start = key.start_date_local?.as_str()?.to_string();
            Some((id, start, body))
        })
        .collect())
}

/// intervals.icu sends event ids as numbers; the store keys them as text.
fn value_to_id(v: &serde_json::Value) -> String {
    v.as_str()
        .map(str::to_string)
        .unwrap_or_else(|| v.to_string())
}

/// `GET /athlete/{id}/power-curves.json` as the untyped body.
pub async fn fetch_power_curve_body(
    t: &Transport,
    athlete_id: &str,
    sport: &str,
    curves: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<String, NetError> {
    let bytes = t
        .get_bytes(
            &format!("/athlete/{}/power-curves.json", athlete_id),
            &[("type", sport), ("curves", curves)],
            dispatch,
        )
        .await?;
    decode_body(bytes)
}

/// `GET /athlete/{id}/pace-curves.json` as the untyped body. `gap=true` is sent
/// only for the `Run` sport.
pub async fn fetch_pace_curve_body(
    t: &Transport,
    athlete_id: &str,
    sport: &str,
    curves: &str,
    gap: bool,
    dispatch: impl Into<Dispatch>,
) -> Result<String, NetError> {
    let mut query: Vec<(&str, &str)> = vec![("type", sport), ("curves", curves)];
    if gap && sport == "Run" {
        query.push(("gap", "true"));
    }
    let bytes = t
        .get_bytes(
            &format!("/athlete/{}/pace-curves.json", athlete_id),
            &query,
            dispatch,
        )
        .await?;
    decode_body(bytes)
}

/// `GET /activity/{id}/intervals` as the untyped body.
pub async fn fetch_intervals_body(
    t: &Transport,
    activity_id: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<String, NetError> {
    let bytes = t
        .get_bytes(
            &format!("/activity/{}/intervals", activity_id),
            &[],
            dispatch,
        )
        .await?;
    decode_body(bytes)
}

/// The most activities one bulk request names. Measured against the live
/// server, which answers 200 in one request at about 670 KB gzipped.
pub const BULK_ACTIVITIES_MAX: usize = 200;

/// One activity from the bulk answer, split into the bodies the single
/// endpoints answer for it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BulkActivityBodies {
    /// The activity's id upstream.
    pub id: String,
    /// What `GET /activity/{id}` answers: the item with its interval fields
    /// left out, every other field as sent and in the order sent.
    pub detail: String,
    /// What `GET /activity/{id}/intervals` answers. A null `icu_intervals` is
    /// that answer and is kept; `None` only when the item has no
    /// `icu_intervals` field at all.
    pub intervals: Option<String>,
}

/// The fields of the interval body, in the order the single endpoint sends them.
const INTERVAL_BODY_FIELDS: [&str; 4] = ["id", "analyzed", "icu_intervals", "icu_groups"];

/// The fields the bulk answer adds to the detail body.
const INTERVAL_ONLY_FIELDS: [&str; 2] = ["icu_intervals", "icu_groups"];

/// `GET /athlete/{id}/activities/{ids}?intervals=true`: the detail and
/// interval bodies of up to [`BULK_ACTIVITIES_MAX`] activities in one request.
///
/// The answer is sorted by id whatever order the ids were asked in, and an id
/// the server does not know is left out rather than refused, so a caller
/// matches on id and decides for itself what a missing one means.
pub async fn fetch_activity_bodies_in_bulk(
    t: &Transport,
    athlete_id: &str,
    ids: &[String],
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<BulkActivityBodies>, NetError> {
    let bytes = t
        .get_bytes(
            &format!("/athlete/{}/activities/{}", athlete_id, ids.join(",")),
            &[("intervals", "true")],
            dispatch,
        )
        .await?;
    split_bulk_activities(&bytes)
}

/// Split a bulk answer into each activity's detail and interval bodies.
///
/// Each field is copied as the text the server sent, never re-serialised, so
/// key order, number formatting and string escapes match the single
/// endpoints byte for byte.
fn split_bulk_activities(bytes: &[u8]) -> Result<Vec<BulkActivityBodies>, NetError> {
    let items: Vec<OrderedFields<'_>> =
        serde_json::from_slice(bytes).map_err(|e| NetError::Decode(e.to_string()))?;
    items.iter().map(OrderedFields::split).collect()
}

/// A JSON object's fields in the order they were sent, each value as its text.
struct OrderedFields<'a>(Vec<(String, &'a serde_json::value::RawValue)>);

impl<'de> serde::Deserialize<'de> for OrderedFields<'de> {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Fields;
        impl<'de> serde::de::Visitor<'de> for Fields {
            type Value = OrderedFields<'de>;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("an activity object")
            }
            fn visit_map<M: serde::de::MapAccess<'de>>(
                self,
                mut map: M,
            ) -> Result<Self::Value, M::Error> {
                let mut fields = Vec::with_capacity(map.size_hint().unwrap_or(0));
                while let Some(field) =
                    map.next_entry::<String, &'de serde_json::value::RawValue>()?
                {
                    fields.push(field);
                }
                Ok(OrderedFields(fields))
            }
        }
        deserializer.deserialize_map(Fields)
    }
}

impl OrderedFields<'_> {
    fn field(&self, name: &str) -> Option<&serde_json::value::RawValue> {
        self.0
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| *value)
    }

    fn split(&self) -> Result<BulkActivityBodies, NetError> {
        let id = self
            .field("id")
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw.get()).ok())
            .and_then(|id| match id {
                serde_json::Value::String(id) => Some(id),
                serde_json::Value::Number(id) => Some(id.to_string()),
                _ => None,
            })
            .ok_or_else(|| NetError::Decode("bulk activity without an id".into()))?;
        let detail = object_text(
            self.0
                .iter()
                .filter(|(key, _)| !INTERVAL_ONLY_FIELDS.contains(&key.as_str())),
        );
        let intervals = self.field("icu_intervals").map(|_| {
            object_text(
                INTERVAL_BODY_FIELDS
                    .iter()
                    .filter_map(|name| self.0.iter().find(|(key, _)| key == name)),
            )
        });
        Ok(BulkActivityBodies {
            id,
            detail,
            intervals,
        })
    }
}

/// An object written back from its fields, each value as its sent text.
fn object_text<'a, 'b: 'a>(
    fields: impl Iterator<Item = &'a (String, &'b serde_json::value::RawValue)>,
) -> String {
    let mut text = String::from("{");
    for (index, (key, value)) in fields.enumerate() {
        if index > 0 {
            text.push(',');
        }
        // A key is a plain string, so serialising it cannot fail.
        text.push_str(&serde_json::to_string(key).unwrap_or_default());
        text.push(':');
        text.push_str(value.get());
    }
    text.push('}');
    text
}

/// The multipart field holding the activity file. Taken from the upload path
/// the app has been shipping, not from documentation.
const UPLOAD_FILE_FIELD: &str = "file";

/// What intervals.icu records as the source of an uploaded activity.
const DEVICE_NAME: &str = "Veloq";

/// Uploads get 60 seconds per attempt instead of the interactive lane's 8 s
/// ceiling. A large FIT on a slow connection needs the headroom, and a timeout
/// here costs the athlete a retry. The lane's 10 s budget still bounds the 429
/// retries.
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(60);

/// The text an upload carries beside its file. Each is left out when unset.
#[derive(Debug, Default, Clone, Copy)]
pub(super) struct UploadDetails<'a> {
    pub external_id: Option<&'a str>,
    pub name: Option<&'a str>,
    /// The documented description, which is where the review screen's notes go.
    pub description: Option<&'a str>,
    pub paired_event_id: Option<i64>,
    /// The device the file was recorded on, when it names one. An upload with
    /// none is recorded as sent by this app.
    pub device_name: Option<&'a str>,
}

/// `POST /athlete/{id}/activities` with the file streamed from disk.
///
/// Returns the created activity id when the response carries one. An
/// unreadable body is not a failure: the upload already succeeded, and
/// reporting otherwise would have the queue post the same ride twice.
pub(super) async fn upload_activity(
    t: &Transport,
    athlete_id: &str,
    file_path: &str,
    filename: &str,
    details: UploadDetails<'_>,
    dispatch: impl Into<Dispatch>,
) -> Result<Option<String>, NetError> {
    let mut fields: Vec<(&str, String)> = Vec::new();
    if let Some(name) = details.name.filter(|n| !n.is_empty()) {
        fields.push(("name", name.to_string()));
    }
    if let Some(description) = details.description.filter(|d| !d.trim().is_empty()) {
        fields.push(("description", description.to_string()));
    }
    if let Some(event) = details.paired_event_id.filter(|id| *id != 0) {
        fields.push(("paired_event_id", event.to_string()));
    }
    fields.push((
        "device_name",
        details
            .device_name
            .filter(|d| !d.is_empty())
            .unwrap_or(DEVICE_NAME)
            .to_string(),
    ));
    let query = details
        .external_id
        .map(|id| vec![("external_id", id)])
        .unwrap_or_default();

    let part = FilePart {
        field: UPLOAD_FILE_FIELD,
        path: file_path,
        filename,
    };
    let body = t
        .post_multipart(
            &format!("/athlete/{}/activities", athlete_id),
            &part,
            &fields,
            &query,
            dispatch,
            UPLOAD_TIMEOUT,
        )
        .await?;
    Ok(created_activity_id(&body))
}

/// What intervals.icu answered a file replacement with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Replacement {
    /// The file was replaced and the activity reprocessed, under this id.
    Replaced(String),
    /// The file was the one already held: nothing changed.
    Unchanged,
}

/// `POST /activity/{id}/file`, which replaces the activity's file in place and
/// reprocesses it. The activity keeps its id, name, notes, gear and tags.
///
/// `keep_intervals` keeps intervals the athlete edited and
/// `keep_custom_fields` keeps their custom field values; both are sent
/// explicitly. A 200 whose `activity` is null says the file was unchanged. A 200
/// that is empty, is not JSON or has no `activity` field says nothing about
/// whether the file landed, so it is a decode error and not `Unchanged`.
pub(super) async fn replace_activity_file(
    t: &Transport,
    activity_id: &str,
    file_path: &str,
    filename: &str,
    keep_intervals: bool,
    dispatch: impl Into<Dispatch>,
) -> Result<Replacement, NetError> {
    let keep_intervals = keep_intervals.to_string();
    let part = FilePart {
        field: UPLOAD_FILE_FIELD,
        path: file_path,
        filename,
    };
    let body = t
        .post_multipart(
            &format!("/activity/{activity_id}/file"),
            &part,
            &[],
            &[
                ("keep_intervals", keep_intervals.as_str()),
                ("keep_custom_fields", "true"),
            ],
            dispatch,
            UPLOAD_TIMEOUT,
        )
        .await?;
    let answer: serde_json::Value =
        serde_json::from_slice(&body).map_err(|e| NetError::Decode(e.to_string()))?;
    Ok(match answer.get("activity") {
        Some(serde_json::Value::Null) => Replacement::Unchanged,
        None => {
            return Err(NetError::Decode(
                "the replacement answer carries no activity field".into(),
            ));
        }
        Some(activity) => Replacement::Replaced(
            created_activity_id(activity.to_string().as_bytes())
                .unwrap_or_else(|| activity_id.to_string()),
        ),
    })
}

/// `PUT /activity/{id}` pairing an activity with the planned workout `event`,
/// and nothing else. A manual create takes no pairing, so it goes up once the
/// create has returned the activity's id.
pub async fn update_activity_paired(
    t: &Transport,
    activity_id: &str,
    event: i64,
    dispatch: impl Into<Dispatch>,
) -> Result<(), NetError> {
    t.put_json(
        &format!("/activity/{}", activity_id),
        &serde_json::json!({ "paired_event_id": event }),
        dispatch,
    )
    .await?;
    Ok(())
}

/// `PUT /activity/{id}` setting the effort the athlete gave a ride, as
/// `icu_rpe`, and nothing else. The upload has no field for it, so it goes up
/// once the upload has returned the activity's id.
pub async fn update_activity_rpe(
    t: &Transport,
    activity_id: &str,
    rpe: u32,
    dispatch: impl Into<Dispatch>,
) -> Result<(), NetError> {
    t.put_json(
        &format!("/activity/{}", activity_id),
        &serde_json::json!({ "icu_rpe": rpe }),
        dispatch,
    )
    .await?;
    Ok(())
}

/// `PUT /activity/{id}` setting the description, and nothing else.
pub async fn update_activity_description(
    t: &Transport,
    activity_id: &str,
    description: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<(), NetError> {
    t.put_json(
        &format!("/activity/{}", activity_id),
        &serde_json::json!({ "description": description }),
        dispatch,
    )
    .await?;
    Ok(())
}

/// `DELETE /disconnect-app`: end the athlete's link between intervals.icu and
/// the application the bearer token belongs to, which ends every token the
/// application holds for them and the webhooks it registered.
pub async fn disconnect_app(t: &Transport, dispatch: impl Into<Dispatch>) -> Result<(), NetError> {
    t.delete("/disconnect-app", dispatch).await?;
    Ok(())
}

/// `POST /athlete/{id}/activities/manual` with a JSON body for an entry with no file.
pub async fn create_activity(
    t: &Transport,
    athlete_id: &str,
    activity: &ManualActivityBody,
    dispatch: impl Into<Dispatch>,
) -> Result<Option<String>, NetError> {
    let body = serde_json::to_value(activity).map_err(|e| NetError::Decode(e.to_string()))?;
    let response = t
        .post_json(
            &format!("/athlete/{}/activities/manual", athlete_id),
            &body,
            dispatch,
        )
        .await?;
    Ok(created_activity_id(&response))
}

/// `GET /athlete/{id}/activities` between two local dates, inclusive, asking
/// only for the fields the upload's duplicate check matches on.
pub async fn list_activities_between(
    t: &Transport,
    athlete_id: &str,
    oldest: &str,
    newest: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<ListedActivity>, NetError> {
    t.get_json(
        &format!("/athlete/{}/activities", athlete_id),
        &[
            ("oldest", oldest),
            ("newest", newest),
            ("fields", "id,external_id,source,start_date_local,type"),
        ],
        dispatch,
    )
    .await
}

/// The most rows the name search answers in one request; the server refuses a
/// larger `limit`.
pub const SEARCH_LIMIT: u32 = 200;

/// `GET /athlete/{id}/activities/search` for the activities whose name holds
/// `query` (case-insensitive), newest first, at most `limit` of them.
pub async fn search_activities(
    t: &Transport,
    athlete_id: &str,
    query: &str,
    limit: u32,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<RemoteActivitySummary>, NetError> {
    t.get_json(
        &format!("/athlete/{}/activities/search", athlete_id),
        &[("q", query), ("limit", &limit.to_string())],
        dispatch,
    )
    .await
}

/// `GET /athlete/{id}/activities` between two local dates, inclusive, asking
/// only for the fields a row of the remote search draws.
pub async fn list_activity_summaries(
    t: &Transport,
    athlete_id: &str,
    oldest: &str,
    newest: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<RemoteActivitySummary>, NetError> {
    t.get_json(
        &format!("/athlete/{}/activities", athlete_id),
        &[
            ("oldest", oldest),
            ("newest", newest),
            (
                "fields",
                "id,name,type,start_date_local,distance,moving_time",
            ),
        ],
        dispatch,
    )
    .await
}

/// Best-effort id from a create response, which comes back as either the
/// activity object or a one-element list of them.
fn created_activity_id(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let object = match &value {
        serde_json::Value::Array(items) => items.first()?,
        other => other,
    };
    match object.get("id")? {
        serde_json::Value::String(s) => Some(s.clone()),
        other => Some(other.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::governor::{AuthMethod, Governor, Lane, NoopPolicy};
    use httpmock::prelude::*;
    use serde_json::json;
    use std::sync::Arc;

    fn fast_transport(base: String) -> Transport {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).unwrap()
    }

    /// Expected behaviour: the name search sends the name and the cap as query
    /// parameters, and reads the fields a row draws, tolerating a null name.
    #[test]
    fn the_name_search_sends_the_name_and_cap_and_reads_each_row() {
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities/search")
                .query_param("q", "harbour")
                .query_param("limit", "200");
            then.status(200).json_body(json!([
                {"id": "i5", "name": "Harbour loop", "type": "Ride",
                 "start_date_local": "2024-03-02T08:00:00",
                 "distance": 40000.5, "moving_time": 5400},
                {"id": "i6", "name": null, "type": "Run"}
            ]));
        });
        let t = fast_transport(server.base_url());

        let rows = crate::runtime::block_on(search_activities(
            &t,
            "i1",
            "harbour",
            SEARCH_LIMIT,
            crate::net::governor::Lane::Interactive,
        ))
        .unwrap();

        mock.assert();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].name, "Harbour loop");
        assert_eq!(rows[0].moving_time, Some(5400.0));
        assert_eq!(rows[1].name, "");
        assert_eq!(rows[1].distance, None);
    }

    /// Expected behaviour: ending the link sends one DELETE to the path with
    /// the bearer token and no body.
    #[test]
    fn disconnecting_sends_one_delete_with_the_token_and_no_body() {
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(DELETE)
                .path("/disconnect-app")
                .header("Authorization", "Bearer tok")
                .body("");
            then.status(200);
        });
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        let t =
            Transport::with_governor(server.base_url(), AuthMethod::Bearer("tok"), gov).unwrap();

        crate::runtime::block_on(disconnect_app(&t, Lane::Interactive)).unwrap();

        mock.assert_calls(1);
    }

    /// Expected behaviour: a server error is the HTTP error.
    #[test]
    fn a_refused_disconnect_is_an_http_error() {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(DELETE).path("/disconnect-app");
            then.status(500).body("down");
        });
        let t = fast_transport(server.base_url());

        let refused = crate::runtime::block_on(disconnect_app(&t, Lane::Interactive));

        assert!(matches!(refused, Err(NetError::Http { status: 500, .. })));
    }

    /// Expected behaviour: a refused limit is the HTTP error, not an empty list.
    #[test]
    fn a_refused_search_is_an_http_error() {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/activities/search");
            then.status(422).body("Max limit is 200");
        });
        let t = fast_transport(server.base_url());

        let refused = crate::runtime::block_on(search_activities(
            &t,
            "i1",
            "harbour",
            201,
            crate::net::governor::Lane::Interactive,
        ));

        assert!(matches!(refused, Err(NetError::Http { status: 422, .. })));
    }

    /// Expected behaviour: the dated listing asks for the fields a row draws
    /// and nothing else.
    #[test]
    fn the_dated_listing_asks_for_the_fields_a_row_draws() {
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", "2024-03-01")
                .query_param("newest", "2024-03-31")
                .query_param(
                    "fields",
                    "id,name,type,start_date_local,distance,moving_time",
                );
            then.status(200)
                .json_body(json!([{"id": "i5", "type": "Ride"}]));
        });
        let t = fast_transport(server.base_url());

        let rows = crate::runtime::block_on(list_activity_summaries(
            &t,
            "i1",
            "2024-03-01",
            "2024-03-31",
            crate::net::governor::Lane::Interactive,
        ))
        .unwrap();

        mock.assert();
        assert_eq!(rows[0].id, "i5");
    }

    /// Expected behaviour: the original file is asked for on its own path, and
    /// its bytes come back as sent, never read as text.
    #[test]
    fn the_original_file_comes_back_as_raw_bytes() {
        let server = MockServer::start();
        let file: Vec<u8> = vec![0x0e, 0x10, 0xff, 0xfe, 0x00, 0x80, b'.', b'F'];
        let sent = file.clone();
        let mock = server.mock(|when, then| {
            when.method(GET).path("/activity/i42/file");
            then.status(200).body(sent);
        });
        let t = fast_transport(server.base_url());

        let got =
            crate::runtime::block_on(fetch_original_file(&t, "i42", Lane::Interactive)).unwrap();

        mock.assert();
        assert_eq!(got, file);
    }

    /// Expected behaviour: the series come back as the server listed them,
    /// typed but not reduced, so a caller that reduces them itself sees every
    /// series and its own length.
    #[test]
    fn the_stream_series_come_back_unreduced() {
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET)
                .path("/activity/i8/streams.json")
                .query_param("types", DEFAULT_STREAM_TYPES);
            then.status(200).body(
                r#"[{"type":"latlng","data":[1.0,2.0],"data2":[3.0,4.0]},{"type":"watts","data":[100,110,120]}]"#,
            );
        });
        let t = fast_transport(server.base_url());

        let raw = crate::runtime::block_on(fetch_stream_series(
            &t,
            "i8",
            DEFAULT_STREAM_TYPES,
            Lane::Backfill,
        ))
        .unwrap();

        mock.assert();
        let kinds: Vec<&str> = raw.iter().map(|s| s.kind.as_str()).collect();
        assert_eq!(kinds, ["latlng", "watts"]);
        assert_eq!(raw[1].data.len(), 3);
    }

    /// A value round-tripped through `serde_json::Value` loses its key order
    /// and rewrites `1.0E-4` and `\u00e9`, so the split body would not be the
    /// one the single endpoint answers.
    #[test]
    fn a_split_body_keeps_every_field_as_the_server_sent_it() {
        let answer = r#"[{"id":"i5","name":"Caf\u00e9","icu_intervals":[{"type":"WORK","gradient":-1.5E-4}],"zeta":1.0E-4,"analyzed":"2025-03-01T08:00:00.000+00:00","alpha":[1,2.50],"icu_groups":null,"icu_athlete_id":"i1"}]"#;

        let items = split_bulk_activities(answer.as_bytes()).unwrap();

        assert_eq!(
            items,
            vec![BulkActivityBodies {
                id: "i5".into(),
                detail: r#"{"id":"i5","name":"Caf\u00e9","zeta":1.0E-4,"analyzed":"2025-03-01T08:00:00.000+00:00","alpha":[1,2.50],"icu_athlete_id":"i1"}"#.into(),
                intervals: Some(
                    r#"{"id":"i5","analyzed":"2025-03-01T08:00:00.000+00:00","icu_intervals":[{"type":"WORK","gradient":-1.5E-4}],"icu_groups":null}"#.into()
                ),
            }]
        );
    }

    #[test]
    fn streams_endpoint_parses_latlng() {
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(GET).path("/activity/77/streams.json");
            then.status(200).json_body(json!([
                {"type": "time", "data": [0, 1]},
                {"type": "latlng", "data": [42.5, 42.6], "data2": [1.1, 1.2]}
            ]));
        });
        let t = fast_transport(server.base_url());
        let s = crate::runtime::block_on(fetch_streams(
            &t,
            "77",
            DEFAULT_STREAM_TYPES,
            Lane::Interactive,
        ))
        .unwrap();
        mock.assert();
        assert_eq!(s.latlng, vec![[42.5, 1.1], [42.6, 1.2]]);
    }

    #[test]
    fn a_ragged_series_costs_its_own_samples_and_not_the_response() {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/77/streams.json");
            then.status(200).json_body(json!([
                {"type": "latlng", "data": [42.5, 42.6, 42.7], "data2": [1.1, 1.2, 1.3]},
                {"type": "altitude", "data": [400.0, 401.0]},
                {"type": "time", "data": [0, 1, 2]}
            ]));
        });
        let t = fast_transport(server.base_url());
        let s = crate::runtime::block_on(fetch_streams(
            &t,
            "77",
            DEFAULT_STREAM_TYPES,
            Lane::Interactive,
        ))
        .unwrap();
        assert_eq!(s.latlng.len(), 3);
        assert_eq!(s.time, vec![0, 1, 2]);
        assert_eq!(s.altitude.len(), 3);
        assert_eq!(s.altitude[1], 401.0);
        assert!(s.altitude[2].is_nan());
    }

    #[test]
    fn a_latlng_series_that_disagrees_with_itself_rejects_the_response() {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/77/streams.json");
            then.status(200).json_body(json!([
                {"type": "latlng", "data": [42.5, 42.6, 42.7], "data2": [1.1]},
                {"type": "altitude", "data": [400.0, 401.0, 402.0]}
            ]));
        });
        let t = fast_transport(server.base_url());
        let r = crate::runtime::block_on(fetch_streams(
            &t,
            "77",
            DEFAULT_STREAM_TYPES,
            Lane::Interactive,
        ));
        assert!(r.is_err(), "a broken index space cannot be trusted");
    }

    /// An activity page as the server writes it: keys out of alphabetical
    /// order, an escape inside a string and a number with a trailing zero.
    const ACTIVITY_PAGE: &str = r#"[
  {"id":"i9","type":"Ride","name":"Col du L\u00e9man \"loop\"","distance":42000.0,"average_speed":7.50},
  {"name":"Harbour run","id":"i8","start_date_local":"2026-05-01T07:00:00","moving_time":1800}
]"#;

    /// The bytes of each item as it appears in the page.
    fn item_slices(page: &str) -> Vec<&str> {
        let items: Vec<&serde_json::value::RawValue> = serde_json::from_str(page).unwrap();
        items.into_iter().map(|item| item.get()).collect()
    }

    #[test]
    fn an_activity_page_stores_each_body_as_sent() {
        let split: Vec<(ActivityRecord, String)> = split_page(ACTIVITY_PAGE.as_bytes()).unwrap();
        let bodies: Vec<&str> = split.iter().map(|(_, body)| body.as_str()).collect();
        assert_eq!(bodies, item_slices(ACTIVITY_PAGE));
        assert!(bodies[1].starts_with(r#"{"name":"Harbour run","id":"i8""#));
        assert_eq!(split[0].0.id, "i9");
        assert_eq!(split[0].0.name.as_deref(), Some("Col du Léman \"loop\""));
        assert_eq!(split[0].0.average_speed, Some(7.5));
        assert_eq!(split[1].0.moving_time, Some(1800));
    }

    #[test]
    fn a_string_number_in_one_activity_keeps_every_row_of_the_page() {
        let page = r#"[{"id":"i1","distance":1000.0},{"id":"i2","distance":"NaN"},{"id":"i3","distance":3000.0}]"#;
        let split: Vec<(ActivityRecord, String)> = split_page(page.as_bytes()).unwrap();
        let ids: Vec<&str> = split.iter().map(|(record, _)| record.id.as_str()).collect();
        assert_eq!(ids, ["i1", "i2", "i3"]);
        assert_eq!(split[1].0.distance, None);
        assert_eq!(split[2].0.distance, Some(3000.0));
    }

    #[test]
    fn a_wellness_page_stores_each_body_as_sent() {
        let page = r#"[{"restingHR":48,"id":"2026-05-01","ctl":50.0},{"id":"2026-05-02"}]"#;
        let split: Vec<(WellnessRecord, String)> = split_page(page.as_bytes()).unwrap();
        let bodies: Vec<&str> = split.iter().map(|(_, body)| body.as_str()).collect();
        assert_eq!(bodies, item_slices(page));
        assert_eq!(split[0].0.resting_hr, Some(48.0));
        assert_eq!(split[1].0.id, "2026-05-02");
    }

    #[test]
    fn an_events_page_keys_each_event_and_stores_its_body_as_sent() {
        let page = r#"[
  {"start_date_local":"2026-06-01T00:00:00","id":101,"name":"Tempo"},
  {"id":"note-7","start_date_local":"2026-06-02T00:00:00"},
  {"name":"no id","start_date_local":"2026-06-03T00:00:00"},
  {"id":102,"name":"no date"},
  {"id":103,"start_date_local":20260604}
]"#;
        let events = split_event_page(page.as_bytes()).unwrap();
        let slices = item_slices(page);
        assert_eq!(
            events,
            vec![
                (
                    "101".to_string(),
                    "2026-06-01T00:00:00".to_string(),
                    slices[0].to_string()
                ),
                (
                    "note-7".to_string(),
                    "2026-06-02T00:00:00".to_string(),
                    slices[1].to_string()
                ),
            ]
        );
    }

    /// A FIT file on disk, plus the handle keeping it alive for the test.
    fn staged_fit() -> (tempfile::NamedTempFile, String) {
        use std::io::Write;
        let mut f = tempfile::NamedTempFile::new().unwrap();
        f.write_all(&[0x0e, 0x20, 0x00, 0x00, 0x2e, 0x46, 0x49, 0x54])
            .unwrap();
        f.flush().unwrap();
        let path = f.path().to_string_lossy().into_owned();
        (f, path)
    }

    #[test]
    fn a_replacement_sends_the_file_with_both_keep_flags_and_names_the_activity() {
        let server = MockServer::start();
        let mock = server.mock(|when, then| {
            when.method(POST)
                .path("/activity/i77/file")
                .query_param("keep_intervals", "true")
                .query_param("keep_custom_fields", "true")
                .body_includes("name=\"file\"");
            then.status(200)
                .json_body(json!({"activity": {"id": "i77"}}));
        });
        let (_file, path) = staged_fit();
        let t = fast_transport(server.base_url());
        let got = crate::runtime::block_on(replace_activity_file(
            &t,
            "i77",
            &path,
            "g.fit",
            true,
            Lane::Interactive,
        ))
        .unwrap();
        mock.assert();
        assert_eq!(got, Replacement::Replaced("i77".into()));
    }
}
