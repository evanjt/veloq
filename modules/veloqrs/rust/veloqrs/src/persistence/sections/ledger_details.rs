//! Reading a ledger row's stored payload into the record a screen shows.
//!
//! Storage stays free-form JSON, so a row written by any build is kept as it
//! was written. This is the one place that knows its keys: the engine parses a
//! row here once and TypeScript receives the fields typed.

use serde_json::Value;

use tracematch::GpsPoint;
use tracematch::geo_utils::{LineTie, project_onto_line};

use super::history::{KIND_FORMED, KIND_REFERENCE_REANCHORED, KIND_SPORT_CHANGED};

use crate::{
    FfiBoundaryReason, FfiChangeReason, FfiSectionChangeSummary, FfiSectionEraRecord,
    FfiSectionEventDetails, FfiSectionLink,
};

const KIND_SPLIT: &str = "split";

/// The record for one row's stored payload. `kind` decides which lineage the
/// row resolves through `link`: a birth names the section it was carved from,
/// a split names the pieces it left. Absent when the row stored no payload or
/// stored something that is not a JSON object.
pub(crate) fn event_details(
    raw: Option<&str>,
    kind: &str,
    link: &mut dyn FnMut(&str) -> FfiSectionLink,
) -> Option<FfiSectionEventDetails> {
    let Value::Object(stored) = serde_json::from_str(raw?).ok()? else {
        return None;
    };
    let siblings = strings(stored.get("siblings"));
    let split_from = (kind == KIND_FORMED)
        .then(|| text(stored.get("split_from")))
        .flatten()
        .map(|id| link(&id));
    let reanchored = kind == KIND_REFERENCE_REANCHORED;
    let sport_changed = kind == KIND_SPORT_CHANGED;
    let split_into = if kind == KIND_SPLIT {
        siblings.iter().map(|id| link(id)).collect()
    } else {
        Vec::new()
    };
    Some(FfiSectionEventDetails {
        around: strings(stored.get("around")),
        fork_around: strings(stored.get("fork_around")),
        prs: era_records(&stored),
        pr_from: number(stored.get("from_time")),
        pr_to: number(stored.get("to_time")),
        pr_sport: text(stored.get("sport")),
        pr_direction: text(stored.get("direction")),
        siblings,
        version: number(stored.get("version")),
        reanchored_from: reanchored.then(|| text(stored.get("from"))).flatten(),
        reanchored_to: reanchored.then(|| text(stored.get("to"))).flatten(),
        moved: stored.get("moved").and_then(Value::as_bool),
        split_from,
        split_into,
        boundaries: boundary_reasons(stored.get("boundaries")),
        summary: None,
        member_count: stored
            .get("activities_after")
            .and_then(Value::as_u64)
            .and_then(|count| u32::try_from(count).ok()),
        sport_from: sport_changed
            .then(|| text(stored.get("from_sport")))
            .flatten(),
        sport_to: sport_changed
            .then(|| text(stored.get("to_sport")))
            .flatten(),
    })
}

fn text(value: Option<&Value>) -> Option<String> {
    value.and_then(Value::as_str).map(str::to_string)
}

fn number(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64)
}

/// The string elements of a list; anything else in it, or a value that is not
/// a list, is skipped.
fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// The era's records: a list of entries naming their sport and direction on
/// a current row, a map of sport to record on one written before records were
/// held per direction, a single `pr_time` on one written before they were held
/// per sport.
fn era_records(stored: &serde_json::Map<String, Value>) -> Vec<FfiSectionEraRecord> {
    let mut records: Vec<FfiSectionEraRecord> = match stored.get("prs") {
        Some(Value::Array(entries)) => entries
            .iter()
            .filter_map(|entry| {
                Some(FfiSectionEraRecord {
                    sport: text(entry.get("sport")),
                    direction: text(entry.get("direction")),
                    time: number(entry.get("time"))?,
                })
            })
            .collect(),
        Some(Value::Object(by_sport)) => by_sport
            .iter()
            .filter_map(|(sport, record)| {
                Some(FfiSectionEraRecord {
                    sport: Some(sport.clone()),
                    direction: None,
                    time: number(record.get("time"))?,
                })
            })
            .collect(),
        _ => {
            return number(stored.get("pr_time"))
                .map(|time| FfiSectionEraRecord {
                    sport: None,
                    direction: None,
                    time,
                })
                .into_iter()
                .collect();
        }
    };
    records.sort_by(|a, b| (&a.sport, &a.direction).cmp(&(&b.sport, &b.direction)));
    records
}

/// Why the detector cut the line, one entry per record the change stored:
/// its serde tag and, for a seam clip, how much of the line it took. An entry
/// with no tag is skipped.
fn boundary_reasons(value: Option<&Value>) -> Vec<FfiBoundaryReason> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    Some(FfiBoundaryReason {
                        kind: text(item.get("kind"))?,
                        clipped_metres: number(item.get("clipped_metres")),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The kinds a detector run writes, which get a headline. A row the athlete
/// made, and the baseline and algorithm rows, carry none.
const SUMMARISED: [&str; 8] = [
    "formed",
    "restored",
    "split",
    "recut",
    "dissolved",
    "merged",
    "superseded",
    "absorbed",
];

/// Whether a row of this kind gets a headline, so a reader decodes no line for
/// one that does not.
pub(crate) fn is_summarised(kind: &str) -> bool {
    SUMMARISED.contains(&kind)
}

/// How far an end of the line has to move between two versions to count as
/// moved. Re-drawing the same ground from another ride shifts an end by a few
/// metres, and the detector does not narrate that.
const END_MOVED_METRES: f64 = 25.0;

/// What the row did to the line, from the version before and the row's own
/// version, and the one record the detector stored nearest the part that moved.
/// Absent for a kind that is not a detector change.
///
/// A row the writer measured carries a `measured` object and reads it as
/// stored, whatever lines survive. A row without one reads the adopted pair
/// where it has one, else measures `before` and `after`, which the caller
/// passes only when both are the row's own stored lines: an empty one gives no
/// length, no moved end and no split distance.
///
/// A record is the reason only when it sits within the matcher's reach of the
/// part that moved: a record stored without a place, by a build before
/// records carried one, is the reason only when it is the row's only record.
///
/// `told` is whether the writer judged the row a change worth telling. A told
/// re-cut whose ends stayed was judged on its sideways move, so it reads as
/// moved to the side; a quiet one with the same offset reads as no move.
pub(crate) fn change_summary(
    raw: Option<&str>,
    kind: &str,
    before: &[GpsPoint],
    after: &[GpsPoint],
    told: bool,
    link: &mut dyn FnMut(&str) -> FfiSectionLink,
) -> Option<FfiSectionChangeSummary> {
    if !is_summarised(kind) {
        return None;
    }
    let stored = stored_object(raw);
    let records = records_of(&stored);
    let (mut summary, found) = if let Some(Value::Object(measured)) = stored.get("measured") {
        let adopted = adopted_lengths(&stored);
        let summary = FfiSectionChangeSummary {
            length_before: number(measured.get("length_before")).or(adopted.map(|a| a.0)),
            length_after: number(measured.get("length_after")).or(adopted.map(|a| a.1)),
            moved: text(measured.get("moved")),
            at_metres: number(measured.get("at_metres")),
            offset_metres: number(measured.get("sideways_m")),
            ..Default::default()
        };
        let found = measured
            .get("record")
            .and_then(Value::as_u64)
            .and_then(|index| records.get(index as usize).copied());
        (summary, found)
    } else if let Some(lengths) = adopted_lengths(&stored) {
        (
            FfiSectionChangeSummary {
                length_before: Some(lengths.0),
                length_after: Some(lengths.1),
                ..Default::default()
            },
            None,
        )
    } else {
        let (summary, index) = measure_lines(kind, &records, before, after);
        (summary, index.map(|i| records[i]))
    };
    if kind == "recut" && told && summary.moved.is_none() && summary.offset_metres.is_some() {
        summary.moved = Some(MOVED_SIDE.to_string());
    }
    if matches!(kind, "recut" | "split") {
        summary.reason = found.and_then(|record| reason(record, link));
    }
    if kind == KIND_SPLIT {
        let pieces = strings(stored.get("siblings")).len();
        summary.piece_count = (pieces > 0).then_some(pieces as u32);
    }
    if let Some((role, other)) = hand_over(&stored, kind) {
        summary.role = Some(role.to_string());
        summary.other = Some(link(&other));
    }
    if matches!(kind, "recut" | "split") {
        let count = |key: &str| {
            stored
                .get(key)
                .and_then(Value::as_u64)
                .and_then(|n| u32::try_from(n).ok())
        };
        summary.passes_new_line = count(PASSES_NEW_LINE);
        summary.passes_old_line = count(PASSES_OLD_LINE);
        summary.confirmed = count(CONFIRMED);
        summary.confirmations_needed = count(CONFIRMATIONS_NEEDED);
    }
    Some(summary)
}

/// The part that moved on a told re-cut whose ends stayed where they were.
const MOVED_SIDE: &str = "side";

/// The keys under which a moved line's row stores the section's passes nearer
/// each line, and the confirmations it reached and needed before it was shown.
pub(crate) const PASSES_NEW_LINE: &str = "passes_new_line";
pub(crate) const PASSES_OLD_LINE: &str = "passes_old_line";
pub(crate) const CONFIRMED: &str = "confirmed";
pub(crate) const CONFIRMATIONS_NEEDED: &str = "confirmations_needed";

/// Which side of a hand-over a row is, and the id of the other section. A
/// replaced section stored `superseded_by`, the one that stayed stored
/// `supersedes`, a merged section stored `into`, and the survivor stored the
/// sections it `absorbed`.
fn hand_over(
    stored: &serde_json::Map<String, Value>,
    kind: &str,
) -> Option<(&'static str, String)> {
    match kind {
        "superseded" => text(stored.get("superseded_by"))
            .map(|id| ("replaced", id))
            .or_else(|| text(stored.get("supersedes")).map(|id| ("took_over", id))),
        "merged" => text(stored.get("into")).map(|id| ("merged_into", id)),
        "absorbed" => strings(stored.get("absorbed"))
            .into_iter()
            .next()
            .map(|id| ("absorbed", id)),
        _ => None,
    }
}

/// The payload a writer stores at the moment of a detector change: the length
/// either side, which end moved, the split distance and the index in
/// `boundaries` of the record chosen as the reason. `before` and `after` are
/// the lines either side of the change as the writer holds them, so the read
/// never has to find them again. Absent for a kind that is not a re-cut or a
/// split.
pub(crate) fn measure(
    raw: Option<&str>,
    kind: &str,
    before: &[GpsPoint],
    after: &[GpsPoint],
) -> Option<Value> {
    if !matches!(kind, "recut" | "split") {
        return None;
    }
    let stored = stored_object(raw);
    let records = records_of(&stored);
    let (summary, index) = measure_lines(kind, &records, before, after);
    let mut measured = serde_json::Map::new();
    let mut put = |key: &str, value: Option<Value>| {
        if let Some(value) = value {
            measured.insert(key.to_string(), value);
        }
    };
    put("length_before", summary.length_before.map(Value::from));
    put("length_after", summary.length_after.map(Value::from));
    put("moved", summary.moved.map(Value::from));
    put("at_metres", summary.at_metres.map(Value::from));
    put(
        "sideways_m",
        sideways_metres(before, after).map(Value::from),
    );
    put("record", index.map(Value::from));
    Some(Value::Object(measured))
}

/// The `measured` object of a row that names only its own line, as a baseline
/// does: its length, when the line has one.
pub(crate) fn measure_own(line: &[GpsPoint]) -> Value {
    let mut measured = serde_json::Map::new();
    if line.len() >= 2 {
        measured.insert("length_after".to_string(), length(line).into());
    }
    Value::Object(measured)
}

/// The `measured` object of an adoption, which stored the lengths of the line
/// it gave up and the one it took. `None` for a row that stored no such pair.
pub(crate) fn adopted_measure(raw: Option<&str>) -> Option<Value> {
    let (before, after) = adopted_lengths(&stored_object(raw))?;
    Some(serde_json::json!({ "length_before": before, "length_after": after }))
}

/// How far the new line runs beside the old over the ground they share: the
/// mean distance of the new line's covered points from the old one. `None`
/// when either line is missing or they share no ground.
fn sideways_metres(before: &[GpsPoint], after: &[GpsPoint]) -> Option<f64> {
    if before.len() < 2 || after.len() < 2 {
        return None;
    }
    let (_, offset) = tracematch::sections::coverage_and_offset(after, before);
    offset.is_finite().then_some(offset)
}

/// The stored payload with its `measured` object written in, for a writer to
/// store. A payload that is not an object, or a kind that is not measured, is
/// returned as it was.
pub(crate) fn with_measure(
    raw: Option<&str>,
    kind: &str,
    before: &[GpsPoint],
    after: &[GpsPoint],
) -> Option<String> {
    let Some(measured) = measure(raw, kind, before, after) else {
        return raw.map(str::to_string);
    };
    let mut stored = match raw {
        None => serde_json::Map::new(),
        Some(raw) => match serde_json::from_str(raw) {
            Ok(Value::Object(stored)) => stored,
            _ => return Some(raw.to_string()),
        },
    };
    stored.insert("measured".to_string(), measured);
    Some(Value::Object(stored).to_string())
}

fn stored_object(raw: Option<&str>) -> serde_json::Map<String, Value> {
    match raw.and_then(|r| serde_json::from_str(r).ok()) {
        Some(Value::Object(stored)) => stored,
        _ => serde_json::Map::new(),
    }
}

fn records_of(stored: &serde_json::Map<String, Value>) -> Vec<&Value> {
    stored
        .get("boundaries")
        .and_then(Value::as_array)
        .map(|items| items.iter().collect())
        .unwrap_or_default()
}

/// The lengths an outright adoption stored, before and after.
fn adopted_lengths(stored: &serde_json::Map<String, Value>) -> Option<(f64, f64)> {
    Some((
        number(stored.get("from_distance_m"))?,
        number(stored.get("to_distance_m"))?,
    ))
}

/// The summary two lines give, and the index in `records` of the one that is
/// the reason. A line shorter than two points gives no length.
fn measure_lines(
    kind: &str,
    records: &[&Value],
    before: &[GpsPoint],
    after: &[GpsPoint],
) -> (FfiSectionChangeSummary, Option<usize>) {
    let has_line = |line: &[GpsPoint]| line.len() >= 2;
    let mut summary = FfiSectionChangeSummary {
        length_before: has_line(before).then(|| length(before)),
        length_after: has_line(after).then(|| length(after)),
        ..Default::default()
    };
    if !has_line(after) {
        return (summary, None);
    }
    let found = match kind {
        "recut" if has_line(before) => {
            let start_moved = apart(&before[0], &after[0]);
            let end_moved = apart(&before[before.len() - 1], &after[after.len() - 1]);
            let (moved, places) = match (start_moved, end_moved) {
                (false, false) => return (summary, None),
                (true, false) => ("start", vec![(&after[0], &before[0])]),
                (false, true) => (
                    "end",
                    vec![(&after[after.len() - 1], &before[before.len() - 1])],
                ),
                (true, true) => (
                    "both",
                    vec![
                        (&after[0], &before[0]),
                        (&after[after.len() - 1], &before[before.len() - 1]),
                    ],
                ),
            };
            summary.moved = Some(moved.to_string());
            nearest_to_ends(records, &places)
        }
        "split" => split_point(records, after)
            .inspect(|&(_, along)| {
                summary.moved = Some("split".to_string());
                summary.at_metres = along;
            })
            .map(|(record, _)| record),
        _ => None,
    };
    let index = found.and_then(|f| records.iter().position(|r| std::ptr::eq(*r, f)));
    (summary, index)
}

/// Why each end of `line` stops where it does, from the stored records of the
/// cut the line stands on: the record nearest that end, within the matcher's
/// reach, read as a change reason is. `(start, end)`; an end no record sits
/// beside has none, and so does a line too short to have two.
pub(crate) fn end_reasons(
    raw: &[String],
    line: &[GpsPoint],
    link: &mut dyn FnMut(&str) -> FfiSectionLink,
) -> (Option<FfiChangeReason>, Option<FfiChangeReason>) {
    let stored: Vec<Value> = raw
        .iter()
        .filter_map(|record| serde_json::from_str(record).ok())
        .collect();
    let (Some(first), Some(last)) = (line.first(), line.last()) else {
        return (None, None);
    };
    if line.len() < 2 || stored.is_empty() {
        return (None, None);
    }
    let records: Vec<&Value> = stored.iter().collect();
    let mut at = |end: &GpsPoint| {
        nearest_to_ends(&records, &[(end, end)]).and_then(|record| reason(record, link))
    };
    let start = at(first);
    (start, at(last))
}

/// The record nearest any of the places an end moved between, `(now, was)`.
/// Records are tried in the detector's order, so two at one distance read as
/// the first.
fn nearest_to_ends<'a>(
    records: &[&'a Value],
    places: &[(&GpsPoint, &GpsPoint)],
) -> Option<&'a Value> {
    if let Some(lone) = lone_unplaced(records) {
        return Some(lone);
    }
    let mut best: Option<(f64, &'a Value)> = None;
    for record in records {
        let Some(at) = place(record) else { continue };
        let reach = reach_of(record);
        let gap = places
            .iter()
            .flat_map(|(now, was)| [now, was])
            .map(|p| tracematch::geo_utils::haversine_distance(&at, p))
            .fold(f64::INFINITY, f64::min);
        if gap <= reach && best.is_none_or(|(g, _)| gap < g) {
            best = Some((gap, record));
        }
    }
    best.map(|(_, record)| record)
}

/// The record a split was cut at and how far along the line that is: the fork
/// lying on the line, else the placed record nearest it. A lone record with no
/// place is the reason without a point.
fn split_point<'a>(records: &[&'a Value], line: &[GpsPoint]) -> Option<(&'a Value, Option<f64>)> {
    if let Some(lone) = lone_unplaced(records) {
        return Some((lone, None));
    }
    let mut best: Option<(bool, f64, f64, &'a Value)> = None;
    for record in records {
        let Some(at) = place(record) else { continue };
        let Some((gap, along)) = project_onto_line(line, &at, LineTie::Earliest) else {
            continue;
        };
        if gap > reach_of(record) {
            continue;
        }
        let fork = text(record.get("kind")).as_deref() == Some("fork");
        let better = best
            .is_none_or(|(was_fork, g, _, _)| (fork && !was_fork) || (fork == was_fork && gap < g));
        if better {
            best = Some((fork, gap, along, record));
        }
    }
    best.map(|(_, _, along, record)| (record, Some(along)))
}

/// The row's only record when it carries no place.
fn lone_unplaced<'a>(records: &[&'a Value]) -> Option<&'a Value> {
    match records {
        [only] if place(only).is_none() => Some(only),
        _ => None,
    }
}

fn place(record: &Value) -> Option<GpsPoint> {
    Some(GpsPoint::new(
        number(record.get("latitude"))?,
        number(record.get("longitude"))?,
    ))
}

/// How far a record may sit from the part that moved. The detector measured it
/// on its grid before the drawn end was clipped back, so a seam clip adds the
/// metres it took.
fn reach_of(record: &Value) -> f64 {
    tracematch::SectionConfig::default().proximity_threshold
        + number(record.get("clipped_metres")).unwrap_or(0.0)
}

/// A stored record as the one reason a row shows. A kind this build does not
/// explain reads as no reason.
fn reason(record: &Value, link: &mut dyn FnMut(&str) -> FfiSectionLink) -> Option<FfiChangeReason> {
    let kind = text(record.get("kind"))?;
    let count = |key: &str| record.get(key).and_then(Value::as_u64).map(|n| n as u32);
    let (count_of, of, metres) = match kind.as_str() {
        "usage_change" => (count("mismatched"), count("shared"), None),
        "fork" => (count("branch_leavers"), count("through"), None),
        "terminus" => (count("ending"), count("through"), None),
        "traffic_cliff" => {
            let thick = count("thick");
            (
                thick
                    .zip(count("thin"))
                    .map(|(thick, thin)| thick.saturating_sub(thin)),
                thick,
                None,
            )
        }
        "low_support" => (None, count("floor"), None),
        "trim" => (None, None, number(record.get("dropped_metres"))),
        "seam_clip" => (None, None, number(record.get("clipped_metres"))),
        "pass_end" => (None, None, None),
        _ => return None,
    };
    let neighbour = strings(record.get("neighbours")).first().map(|id| link(id));
    Some(FfiChangeReason {
        kind,
        count: count_of,
        of,
        metres,
        neighbour,
    })
}

fn apart(a: &GpsPoint, b: &GpsPoint) -> bool {
    tracematch::geo_utils::haversine_distance(a, b) > END_MOVED_METRES
}

fn length(line: &[GpsPoint]) -> f64 {
    tracematch::matching::calculate_route_distance(line)
}

/// Fold the record moves a re-cut wrote beside it onto its summary, so the
/// re-cut row says whose record moved and by how much. A `pr_rebased` row
/// folds onto the nearest earlier re-cut row of the same instant, in
/// `events` order, and keeps a pointer to it. A rebase row with no such re-cut
/// stays as it was.
pub(crate) fn fold_record_moves(events: &mut [crate::FfiSectionHistoryEvent]) {
    let mut recut: Option<usize> = None;
    for index in 0..events.len() {
        match events[index].kind.as_str() {
            "recut" => recut = Some(index),
            "pr_rebased" => {
                let Some(target) = recut.filter(|&t| events[t].at == events[index].at) else {
                    continue;
                };
                let (id, moved) = {
                    let event = &events[index];
                    let Some(details) = event.details.as_ref() else {
                        continue;
                    };
                    (
                        events[target].id,
                        crate::FfiRecordMove {
                            sport: details.pr_sport.clone(),
                            direction: details.pr_direction.clone(),
                            from: details.pr_from,
                            to: details.pr_to,
                        },
                    )
                };
                if let Some(summary) = events[target]
                    .details
                    .as_mut()
                    .and_then(|d| d.summary.as_mut())
                {
                    summary.records.push(moved);
                }
                if let Some(details) = events[index].details.as_mut() {
                    details.summary = Some(FfiSectionChangeSummary {
                        folded_into: Some(id),
                        ..Default::default()
                    });
                }
            }
            _ => recut = None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn length_sums_great_circle_steps() {
        let line = [
            GpsPoint::new(0.0, 0.0),
            GpsPoint::new(0.0, 1.0),
            GpsPoint::new(1.0, 1.0),
        ];
        let step = tracematch::geo_utils::haversine_distance(&line[0], &line[1]);
        assert!((length(&line) - (step + 111_195.0)).abs() < 10.0);
        assert_eq!(length(&line[..1]), 0.0);
        assert_eq!(length(&[]), 0.0);
    }

    fn read(kind: &str, raw: &str) -> Option<FfiSectionEventDetails> {
        event_details(Some(raw), kind, &mut |id| FfiSectionLink {
            id: id.to_string(),
            name: Some(format!("name of {id}")),
            available: id != "gone",
        })
    }

    fn strings(ids: &[&str]) -> Vec<String> {
        ids.iter().map(|id| id.to_string()).collect()
    }

    #[test]
    fn a_row_from_before_records_were_per_sport_reads_one_unlabelled_record() {
        let details = read("dissolved", r#"{"pr_time":412.5}"#).expect("details");
        assert_eq!(
            details.prs,
            vec![FfiSectionEraRecord {
                sport: None,
                direction: None,
                time: 412.5
            }]
        );
    }

    #[test]
    fn a_row_from_before_the_snapshot_was_trimmed_still_reads() {
        let details = read(
            "split",
            r#"{"prs":{"Ride":{"activity_id":"r1","time":65.0}},"avg_time":105.6,
                "visits_per_month":3.0,"unknown_future_key":{"a":1},"siblings":["c1"]}"#,
        )
        .expect("details");
        assert_eq!(details.prs.len(), 1);
        assert_eq!(details.siblings, strings(&["c1"]));
    }

    #[test]
    fn a_row_reads_its_member_count_and_a_sport_row_both_sports() {
        let formed = read("formed", r#"{"activities_after":14,"around":["a1"]}"#).expect("d");
        assert_eq!(formed.member_count, Some(14));
        let sport = read(
            "sport_changed",
            r#"{"from_sport":"Ride","to_sport":"Run","activities_after":21}"#,
        )
        .expect("details");
        assert_eq!(
            (sport.sport_from.as_deref(), sport.sport_to.as_deref()),
            (Some("Ride"), Some("Run"))
        );
        let older = read("recut", r#"{"around":["a1"]}"#).expect("details");
        assert_eq!(older.member_count, None, "a row from before the counts");
    }

    #[test]
    fn wrongly_typed_values_read_as_absent_and_the_rest_still_reads() {
        let details = read(
            "recut",
            r#"{"around":"a1","fork_around":["f1",2,null],"pr_time":"fast","version":"3",
                "from":7,"moved":"no","prs":[1,2]}"#,
        )
        .expect("details");
        assert!(details.around.is_empty());
        assert_eq!(details.fork_around, strings(&["f1"]));
        assert!(details.prs.is_empty());
        assert_eq!(details.version, None);
        assert_eq!(details.reanchored_from, None);
        assert_eq!(details.moved, None);
    }

    #[test]
    fn no_payload_and_unreadable_payloads_read_as_absent() {
        let mut link = |id: &str| FfiSectionLink {
            id: id.into(),
            name: None,
            available: true,
        };
        assert_eq!(event_details(None, "formed", &mut link), None);
        assert_eq!(read("formed", "not json a1"), None);
        assert_eq!(read("formed", r#"["a1"]"#), None);
        assert_eq!(read("formed", "null"), None);
    }

    const METRES_PER_DEGREE: f64 = 111_194.9;

    /// A line due north from the origin, `from` to `to` metres along the
    /// meridian, a point every 20 m.
    fn line(from: f64, to: f64) -> Vec<GpsPoint> {
        let steps = ((to - from) / 20.0).round() as usize;
        (0..=steps)
            .map(|i| {
                let metres = from + (to - from) * i as f64 / steps as f64;
                GpsPoint::new(metres / METRES_PER_DEGREE, 0.0)
            })
            .collect()
    }

    fn summarise(
        kind: &str,
        raw: &str,
        before: &[GpsPoint],
        after: &[GpsPoint],
    ) -> Option<FfiSectionChangeSummary> {
        change_summary(Some(raw), kind, before, after, true, &mut |id| {
            FfiSectionLink {
                id: id.to_string(),
                name: Some(format!("name of {id}")),
                available: true,
            }
        })
    }

    fn reason_of(summary: &FfiSectionChangeSummary) -> &FfiChangeReason {
        summary.reason.as_ref().expect("a reason")
    }

    #[test]
    fn a_row_written_before_records_carried_a_place_names_a_lone_record_only() {
        let lone = r#"{"boundaries":[{"kind":"traffic_cliff","thin":4,"thick":15}]}"#;
        let summary = summarise("recut", lone, &line(0.0, 1240.0), &line(0.0, 1480.0)).expect("s");
        assert_eq!(reason_of(&summary).kind, "traffic_cliff");
        let two = r#"{"boundaries":[{"kind":"traffic_cliff","thin":4,"thick":15},
            {"kind":"usage_change","shared":12,"mismatched":9}]}"#;
        let summary = summarise("recut", two, &line(0.0, 1240.0), &line(0.0, 1480.0)).expect("s");
        assert!(summary.reason.is_none());
    }

    fn at(metres: f64) -> (f64, f64) {
        (metres / METRES_PER_DEGREE, 0.0)
    }

    fn record(kind: &str, metres: f64) -> String {
        let (latitude, longitude) = at(metres);
        format!(r#"{{"kind":"{kind}","latitude":{latitude},"longitude":{longitude}}}"#)
    }

    fn with_records(records: &[String]) -> String {
        format!(r#"{{"boundaries":[{}]}}"#, records.join(","))
    }

    #[test]
    fn a_measured_row_reads_its_own_figures_with_no_line_stored() {
        let raw = format!(
            r#"{{"boundaries":[{},{}],"measured":{{"length_before":1240.0,"length_after":1480.0,"moved":"end","record":1}}}}"#,
            record("traffic_cliff", 90_000.0),
            record("seam_clip", 1480.0),
        );
        let summary = summarise("recut", &raw, &[], &[]).expect("summary");
        assert_eq!(summary.length_before, Some(1240.0));
        assert_eq!(summary.length_after, Some(1480.0));
        assert_eq!(summary.moved.as_deref(), Some("end"));
        assert_eq!(reason_of(&summary).kind, "seam_clip");
    }

    /// Scenario: a told re-cut moved the line beside the old one by 28 m with
    /// both ends staying put, and a quiet redraw stored the same offset.
    /// Expected behaviour: the told row reads its offset and says the line
    /// moved to the side; the quiet one states the offset and no move; a row
    /// from before the offset was stored states neither.
    #[test]
    fn a_told_re_cut_whose_ends_stayed_reads_as_moved_to_the_side() {
        let sideways =
            r#"{"measured":{"length_before":1000.0,"length_after":1004.0,"sideways_m":28.0}}"#;
        let read = |raw: &str, told: bool| {
            change_summary(Some(raw), "recut", &[], &[], told, &mut |id| {
                FfiSectionLink {
                    id: id.to_string(),
                    name: None,
                    available: true,
                }
            })
            .expect("summary")
        };
        let told = read(sideways, true);
        assert_eq!(told.offset_metres, Some(28.0));
        assert_eq!(told.moved.as_deref(), Some("side"));
        let quiet = read(sideways, false);
        assert_eq!(quiet.offset_metres, Some(28.0));
        assert_eq!(quiet.moved, None);
        let end = read(
            r#"{"measured":{"length_before":1000.0,"length_after":1400.0,"moved":"end","sideways_m":3.0}}"#,
            true,
        );
        assert_eq!(end.moved.as_deref(), Some("end"));
        let older = read(
            r#"{"measured":{"length_before":1000.0,"length_after":1004.0}}"#,
            true,
        );
        assert_eq!((older.offset_metres, older.moved), (None, None));
    }

    #[test]
    fn a_measured_row_ignores_the_lines_it_is_handed() {
        let raw = r#"{"measured":{"length_before":500.0,"length_after":600.0}}"#;
        let summary =
            summarise("recut", raw, &line(0.0, 1240.0), &line(0.0, 1480.0)).expect("summary");
        assert_eq!(summary.length_before, Some(500.0));
        assert_eq!(summary.length_after, Some(600.0));
        assert_eq!(summary.moved, None);
    }

    #[test]
    fn an_unmeasured_row_with_no_line_states_no_figure() {
        let raw = with_records(&[record("trim", 1480.0)]);
        let summary = summarise("recut", &raw, &[], &[]).expect("summary");
        assert_eq!(summary.length_before, None);
        assert_eq!(summary.length_after, None);
        assert_eq!(summary.moved, None);
        assert_eq!(summary.at_metres, None);
        assert!(summary.reason.is_none());
        let summary = summarise("split", &raw, &[], &[]).expect("summary");
        assert_eq!(summary.at_metres, None);
    }

    #[test]
    fn an_adopted_row_without_a_measure_reads_the_pair_it_stored() {
        let raw = r#"{"reason":"adopted","from_distance_m":1000.0,"to_distance_m":1300.0}"#;
        let summary = summarise("recut", raw, &[], &[]).expect("summary");
        assert_eq!(summary.length_before, Some(1000.0));
        assert_eq!(summary.length_after, Some(1300.0));
        assert_eq!(summary.moved, None);
    }

    #[test]
    fn the_writer_measures_which_end_moved_and_which_record_is_the_reason() {
        let raw = with_records(&[record("traffic_cliff", 90_000.0), record("trim", 1480.0)]);
        let measured =
            measure(Some(&raw), "recut", &line(0.0, 1240.0), &line(0.0, 1480.0)).expect("measured");
        assert_eq!(measured["moved"], "end");
        assert_eq!(measured["record"], 1);
        assert!((measured["length_before"].as_f64().unwrap() - 1240.0).abs() < 5.0);
        assert!((measured["length_after"].as_f64().unwrap() - 1480.0).abs() < 5.0);
    }

    #[test]
    fn the_writer_stores_no_record_when_none_is_within_reach() {
        let raw = with_records(&[record("trim", 3000.0)]);
        let measured =
            measure(Some(&raw), "recut", &line(0.0, 1240.0), &line(0.0, 1480.0)).expect("measured");
        assert_eq!(measured["moved"], "end");
        assert!(measured.get("record").is_none());
    }

    #[test]
    fn the_writer_measures_the_start_moving_and_both_ends() {
        let raw = with_records(&[]);
        let start = measure(
            Some(&raw),
            "recut",
            &line(0.0, 1240.0),
            &line(200.0, 1240.0),
        )
        .expect("m");
        assert_eq!(start["moved"], "start");
        let both = measure(
            Some(&raw),
            "recut",
            &line(0.0, 1240.0),
            &line(200.0, 1500.0),
        )
        .expect("m");
        assert_eq!(both["moved"], "both");
        let same = measure(Some(&raw), "recut", &line(0.0, 1240.0), &line(5.0, 1240.0)).expect("m");
        assert!(same.get("moved").is_none());
    }

    #[test]
    fn a_split_is_measured_at_the_fork_over_a_nearer_record() {
        let raw = with_records(&[record("usage_change", 620.0), record("fork", 600.0)]);
        let measured = measure(Some(&raw), "split", &[], &line(0.0, 1200.0)).expect("measured");
        assert_eq!(measured["moved"], "split");
        assert_eq!(measured["record"], 1);
        assert!((measured["at_metres"].as_f64().unwrap() - 600.0).abs() < 5.0);
        let summary = summarise("split", &with_measured(&raw, &measured), &[], &[]).expect("s");
        assert_eq!(summary.at_metres, measured["at_metres"].as_f64());
        assert_eq!(reason_of(&summary).kind, "fork");
    }

    fn with_measured(raw: &str, measured: &Value) -> String {
        let mut stored: serde_json::Map<String, Value> = serde_json::from_str(raw).unwrap();
        stored.insert("measured".into(), measured.clone());
        Value::Object(stored).to_string()
    }

    #[test]
    fn a_kind_that_is_not_a_re_cut_or_a_split_is_not_measured() {
        assert!(measure(None, "formed", &[], &line(0.0, 1000.0)).is_none());
        assert_eq!(
            with_measure(Some("[1]"), "recut", &[], &[]).as_deref(),
            Some("[1]")
        );
        let stored = with_measure(
            Some(r#"{"a":1}"#),
            "recut",
            &line(0.0, 900.0),
            &line(0.0, 1000.0),
        )
        .expect("payload");
        let value: Value = serde_json::from_str(&stored).unwrap();
        assert_eq!(value["a"], 1);
        assert!(value["measured"]["length_after"].is_number());
    }

    fn hand_over_of(kind: &str, raw: &str) -> Option<(String, String)> {
        let summary = summarise(kind, raw, &[], &[]).expect("summary");
        summary.role.zip(summary.other.map(|o| o.id))
    }

    #[test]
    fn each_side_of_a_hand_over_names_its_role_and_the_other_section() {
        let cases = [
            (
                "superseded",
                r#"{"superseded_by":"new1"}"#,
                "replaced",
                "new1",
            ),
            (
                "superseded",
                r#"{"supersedes":"old1"}"#,
                "took_over",
                "old1",
            ),
            ("merged", r#"{"into":"keep1"}"#, "merged_into", "keep1"),
            ("absorbed", r#"{"absorbed":["gone1"]}"#, "absorbed", "gone1"),
        ];
        for (kind, raw, role, other) in cases {
            assert_eq!(
                hand_over_of(kind, raw),
                Some((role.to_string(), other.to_string())),
                "{kind} {raw}"
            );
        }
    }

    #[test]
    fn a_hand_over_row_that_names_no_other_section_reads_no_role() {
        assert_eq!(
            hand_over_of("superseded", r#"{"overlap_fraction":0.5}"#),
            None
        );
        assert_eq!(hand_over_of("merged", "{}"), None);
        assert_eq!(hand_over_of("absorbed", r#"{"absorbed":[]}"#), None);
        assert_eq!(hand_over_of("recut", r#"{"into":"x"}"#), None);
    }

    #[test]
    fn a_split_states_how_many_pieces_it_left() {
        let summary = summarise("split", r#"{"siblings":["a","b","c"]}"#, &[], &[]).expect("s");
        assert_eq!(summary.piece_count, Some(3));
        let summary = summarise("split", "{}", &[], &[]).expect("s");
        assert_eq!(summary.piece_count, None);
    }

    #[test]
    fn only_a_reference_re_anchor_reads_activity_ids_from_and_to() {
        let raw = r#"{"from":"Hill climb","to":"Hill climb long"}"#;
        let renamed = read("renamed", raw).expect("details");
        assert_eq!(renamed.reanchored_from, None);
        assert_eq!(renamed.reanchored_to, None);
        let moved = read("reference_reanchored", r#"{"from":"a1","to":"a2"}"#).expect("details");
        assert_eq!(moved.reanchored_from.as_deref(), Some("a1"));
        assert_eq!(moved.reanchored_to.as_deref(), Some("a2"));
    }
}
