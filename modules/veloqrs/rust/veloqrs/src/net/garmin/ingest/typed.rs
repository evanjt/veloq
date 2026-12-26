//! An activity typed in on Garmin, prepared and stored from its list record alone.

use super::*;

/// Build what an activity typed in on Garmin stores, from its list record
/// alone: it has no original to download. The sport is the list's type, and the
/// ride is compared by its start, sport and elapsed time as any other is.
pub fn prepare_typed(listed: &ListedActivity) -> Result<Prepared, IngestError> {
    let parse = |text: Option<&str>| {
        text.and_then(|t| chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%d %H:%M:%S").ok())
            .map(|t| t.and_utc().timestamp())
    };
    let start_unix = parse(listed.start_time_gmt.as_deref())
        .ok_or_else(|| IngestError::Undecodable("the list entry has no start time".into()))?;
    let zone = ride_zone::ride_zone(start_unix, None, listed_offset(listed));
    let offset = zone.offset_secs;
    let key = garmin_source_key(listed.activity_id);
    let sport = listed
        .activity_type
        .as_ref()
        .map_or(crate::sport::UNKNOWN, |kind| {
            crate::sport::from_type_key(&kind.type_key)
        });
    let utc = |unix: i64| {
        chrono::DateTime::from_timestamp(unix, 0)
            .unwrap_or_default()
            .naive_utc()
    };
    let mut raw = serde_json::Map::new();
    raw.insert("id".into(), key.as_str().into());
    raw.insert(
        "name".into(),
        listed
            .activity_name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or(sport)
            .into(),
    );
    raw.insert("type".into(), sport.into());
    if let Some(kind) = &listed.activity_type {
        raw.insert(LISTED_TYPE.into(), kind.type_key.as_str().into());
    }
    if let Some(description) = listed
        .description
        .as_deref()
        .map(str::trim)
        .filter(|d| !d.is_empty())
    {
        raw.insert("description".into(), description.into());
    }
    raw.insert(
        "start_date".into(),
        utc(start_unix)
            .format("%Y-%m-%dT%H:%M:%SZ")
            .to_string()
            .into(),
    );
    raw.insert(
        "start_date_local".into(),
        utc(start_unix + offset)
            .format("%Y-%m-%dT%H:%M:%S")
            .to_string()
            .into(),
    );
    ride_zone::mark(&mut raw, zone);
    for (name, seconds) in [
        ("moving_time", listed.duration),
        ("elapsed_time", listed.elapsed_duration),
    ] {
        if let Some(seconds) = seconds.filter(|s| s.is_finite()) {
            raw.insert(name.into(), (seconds.round() as i64).into());
        }
    }
    if let Some(distance) = listed.distance.filter(|d| d.is_finite() && *d > 0.0) {
        raw.insert("distance".into(), distance.into());
    }
    raw.insert("stream_types".into(), serde_json::json!([]));
    let body = FfiActivityBody {
        activity_id: key.clone(),
        date: (start_unix + offset) as f64,
        raw: serde_json::Value::Object(raw).to_string(),
    };
    let identity = RideIdentity {
        device_serial: None,
        created_unix: None,
        start_local: start_unix + offset,
        start_utc: Some(start_unix),
        sport: sport.to_string(),
        elapsed_secs: listed
            .elapsed_duration
            .filter(|s| s.is_finite())
            .map(|s| s.round() as i64),
        multisport: false,
        distance_m: None,
        zone_inferred: zone.inferred(),
    };
    Ok(Prepared {
        key,
        listed_name: listed.activity_name.clone(),
        listed_description: listed.description.clone(),
        body,
        identity,
        samples: 0,
        coords: Vec::new(),
        streams: Vec::new(),
        clock: Vec::new(),
        sport: sport.to_string(),
        start_wall: start_unix + offset,
        start_unix,
        laps: None,
        thresholds: None,
        format: "typed",
        watch_lift: None,
        plan_handle: None,
        steps: Vec::new(),
    })
}

/// Store an activity typed in on Garmin from its list record, through the door
/// every other ride arrives by: a ride the library already holds, from Garmin
/// or another source, is not stored again.
pub fn ingest_typed_into(
    engine: &mut PersistentEngine,
    listed: &ListedActivity,
) -> Result<Ingested, IngestError> {
    let key = garmin_source_key(listed.activity_id);
    if engine.has_stored_activity(&key) {
        return Ok(Ingested::AlreadyStored);
    }
    let prepared = prepare_typed(listed);
    let id = listed.activity_id.to_string();
    match place_file(engine, &prepared, SourceKind::Garmin, &id, &[]) {
        Placed::Held(_) => return Ok(Ingested::AlreadyStored),
        Placed::Same(row) => {
            hold_typed_on(engine, &row, listed, &id)?;
            return Ok(Ingested::Linked { to: row });
        }
        Placed::Within(row) => {
            let now = chrono::Utc::now().timestamp();
            ride_door::hold_race(&engine.db, &row, SourceKind::Garmin, &id, now)
                .map_err(|e| IngestError::Storage(e.to_string()))?;
            return Ok(Ingested::Linked { to: row });
        }
        Placed::Declared(_) | Placed::New { .. } => {}
    }
    let kept = Kept::Nowhere {
        source: SourceKind::Garmin,
    };
    settle(engine, &key, kept, &[], prepared)
}

/// Record Garmin as a holder of `row`, the ride an activity typed in on Garmin
/// matches, and give the row the name and description it has none of. The
/// row's figures stay as they are: a typed entry carries none to add.
fn hold_typed_on(
    engine: &mut PersistentEngine,
    row: &str,
    listed: &ListedActivity,
    id: &str,
) -> Result<(), IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let now = chrono::Utc::now().timestamp();
    let account = ride_sources::account_for(&engine.db, SourceKind::Garmin).map_err(storage)?;
    ride_sources::record(&engine.db, row, SourceKind::Garmin, &account, id, now)
        .map_err(storage)?;
    if let Err(e) = engine.fill_listed_text(
        row,
        listed.activity_name.as_deref(),
        listed.description.as_deref(),
    ) {
        log::warn!("veloqrs: [garmin] the listed text of {row} not filled: {e}");
    }
    Ok(())
}
