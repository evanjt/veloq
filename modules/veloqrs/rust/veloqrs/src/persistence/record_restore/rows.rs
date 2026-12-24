//! The rows a record carries: reading, checking and merging them, and the
//! activities each one names.

use super::*;

/// An intent's line, or `None` when the row lacks what placing it needs.
///
/// A kind the table does not allow is refused here, since placing it would
/// fail on the table's constraint rather than on storage.
pub(super) fn intent_line(row: &RecordRow) -> Result<Option<Vec<GpsPoint>>, String> {
    let (Some(_), Some(kind), Some(polyline)) = (
        string(&row.values, "id"),
        string(&row.values, "kind"),
        string(&row.values, "polyline_json"),
    ) else {
        return Ok(None);
    };
    if !sections::SECTION_INTENT_KINDS.contains(&kind) {
        return Err(format!("Unknown section intent kind {kind}"));
    }
    serde_json::from_str(polyline)
        .map(Some)
        .map_err(|e| format!("Unreadable section line: {e}"))
}

/// The undo line an edited auto section carries, when it carries one.
pub(super) fn original_line(row: &RecordRow) -> Result<Option<Vec<GpsPoint>>, String> {
    string(&row.values, "original_polyline_json")
        .map(|original| {
            serde_json::from_str(original)
                .map_err(|e| format!("Unreadable original section ground: {e}"))
        })
        .transpose()
}

/// Refuse a row whose own content no library could ever place.
///
/// Placement reads these lines through the same two helpers, so a row that
/// passes here fails placement only on storage, and only storage pauses an
/// import.
pub(super) fn check_record_row(row: &RecordRow) -> Result<(), String> {
    match row.table.as_str() {
        "section_intents" => intent_line(row).map(drop),
        "sections" if string(&row.values, "section_type") == Some("auto") => {
            original_line(row).map(drop)
        }
        super::super::strength_sessions::HEART_RATE_TABLE
            if row.values.contains_key("offsets")
                && super::super::strength_sessions::packed_heart_rate_readings(row).is_none() =>
        {
            Err("Unreadable heart rate row".to_string())
        }
        "section_numbers" | "route_numbers" => recorded_number_row(row)
            .map(drop)
            .ok_or_else(|| format!("Unreadable {} row", row.table)),
        _ => Ok(()),
    }
}

/// Parse record JSON into the one payload type both restore paths take.
pub(crate) fn parse_record_payload(json: &str) -> Result<RecordPayload, String> {
    serde_json::from_str(json).map_err(|e| format!("Unreadable record payload: {e}"))
}

/// The content check a restore of this payload runs, writing nothing.
pub(crate) fn check_record_rows(payload: &RecordPayload) -> Result<(), String> {
    payload.entries.iter().try_for_each(check_record_row)
}

/// How many rows of each kind a record would place.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct RecordCounts {
    /// Route names, section names, and hand-cut sections that carry a name.
    pub(crate) names: u32,
    pub(crate) settings: u32,
    /// Every other row.
    pub(crate) decisions: u32,
}

pub(crate) fn record_counts(payload: &RecordPayload) -> RecordCounts {
    let mut counts = RecordCounts::default();
    for row in &payload.entries {
        let named = match row.table.as_str() {
            "route_names" | "legacy_section_name" => true,
            "sections" => string(&row.values, "name").is_some_and(|name| !name.is_empty()),
            _ => false,
        };
        let count = if named {
            &mut counts.names
        } else if row.table == "settings" {
            &mut counts.settings
        } else {
            &mut counts.decisions
        };
        *count = count.saturating_add(1);
    }
    counts
}

/// Rows an earlier build stored, paused or waiting, less any that fail on
/// content: such a row can never be placed, and carried along it would stop
/// every later import.
pub(super) fn readable_rows(rows: Vec<RecordRow>) -> Vec<RecordRow> {
    rows.into_iter()
        .filter(|row| match check_record_row(row) {
            Ok(()) => true,
            Err(reason) => {
                log::warn!("[record] Dropped a stored {} row: {reason}", row.table);
                false
            }
        })
        .collect()
}

/// One row per serialised form, first occurrence kept, so importing the same
/// record again adds nothing to what is waiting.
pub(super) fn distinct_rows(rows: Vec<RecordRow>) -> Result<Vec<RecordRow>, String> {
    let mut seen = std::collections::HashSet::new();
    let mut distinct = Vec::with_capacity(rows.len());
    for row in rows {
        if seen.insert(serde_json::to_string(&row).map_err(|e| e.to_string())?) {
            distinct.push(row);
        }
    }
    Ok(distinct)
}

/// The columns of a recording row that its measured part carries.
pub(super) fn measured_columns() -> &'static [&'static str] {
    super::super::tables::part_columns_of("recordings", super::super::tables::BackupScope::Activity)
}

/// One row per recording and per lift pair: the record's part (the athlete's
/// words, the parting) and the activity object's part (the measured columns,
/// the sets set aside) of the same id are joined, so a row that waits for its
/// ride places with both. A row that holds the whole recording, as an earlier
/// record wrote it, is unchanged.
pub(super) fn merge_recording_parts(rows: Vec<RecordRow>) -> Vec<RecordRow> {
    let mut first: BTreeMap<String, usize> = BTreeMap::new();
    let mut merged: Vec<RecordRow> = Vec::with_capacity(rows.len());
    for row in rows {
        let id = match row.table.as_str() {
            "recordings" => string(&row.values, "id").map(|id| format!("recordings/{id}")),
            "lift_pairs" => {
                string(&row.values, "recording_id").map(|id| format!("lift_pairs/{id}"))
            }
            _ => None,
        };
        match id.map(|id| first.get(&id).copied().ok_or(id)) {
            Some(Ok(at)) => {
                for (key, value) in row.values {
                    merged[at].values.entry(key).or_insert(value);
                }
            }
            Some(Err(id)) => {
                first.insert(id, merged.len());
                merged.push(row);
            }
            None => merged.push(row),
        }
    }
    merged
}

pub(super) fn record_activity_ids(row: &RecordRow) -> Vec<String> {
    let mut ids = Vec::new();
    if let Some(id) = row
        .ground
        .as_ref()
        .and_then(|g| g.rep_activity_id.as_deref())
    {
        ids.push(id.to_string());
    }
    if matches!(
        row.table.as_str(),
        "sections" | "section_activities" | "activity_matches" | "section_forced_matches"
    ) {
        for key in [
            "activity_id",
            "source_activity_id",
            "representative_activity_id",
        ] {
            if let Some(id) = string(&row.values, key) {
                ids.push(id.to_string());
            }
        }
    }
    if row.table == "section_history" {
        let details = row.values.get("details").and_then(|value| match value {
            Value::String(raw) => serde_json::from_str::<Value>(raw).ok(),
            Value::Object(_) => Some(value.clone()),
            _ => None,
        });
        if let Some(details) = details.as_ref() {
            collect_ledger_activity_ids(details, &mut ids);
        }
    }
    ids
}

/// Visit every string in a serialised record row that can be an activity key,
/// the ledger's details included whether they travel as an object or as JSON
/// text. A section or route id is never a device key, so matching on the key
/// itself is exact.
pub(crate) fn for_each_activity_key(value: &mut Value, visit: &mut dyn FnMut(&mut String)) {
    match value {
        Value::String(text) => visit(text),
        Value::Array(values) => {
            for value in values {
                for_each_activity_key(value, visit);
            }
        }
        Value::Object(fields) => {
            for (key, value) in fields.iter_mut() {
                if key == "details"
                    && let Value::String(raw) = value
                    && let Ok(mut details) = serde_json::from_str::<Value>(raw)
                {
                    let before = details.clone();
                    for_each_activity_key(&mut details, visit);
                    if details != before {
                        *raw = details.to_string();
                    }
                    continue;
                }
                for_each_activity_key(value, visit);
            }
        }
        _ => {}
    }
}

pub(super) fn collect_ledger_activity_ids(value: &Value, ids: &mut Vec<String>) {
    let Value::Object(fields) = value else { return };
    for (key, value) in fields {
        match key.as_str() {
            "pr_activity_id" | "activity_id" | "rep_activity_id" | "source_activity_id" => {
                if let Some(id) = value.as_str() {
                    ids.push(id.to_string());
                }
            }
            "around" | "fork_around" | "activity_ids" => {
                if let Some(values) = value.as_array() {
                    ids.extend(values.iter().filter_map(Value::as_str).map(str::to_string));
                }
            }
            _ => collect_ledger_activity_ids(value, ids),
        }
    }
}
