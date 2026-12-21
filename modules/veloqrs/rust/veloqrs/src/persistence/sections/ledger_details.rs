//! Reading a ledger row's stored payload into the record a screen shows.
//!
//! Storage stays free-form JSON, so a row written by any build is kept as it
//! was written. This is the one place that knows its keys: the engine parses a
//! row here once and TypeScript receives the fields typed.

use serde_json::Value;

use tracematch::GpsPoint;
use tracematch::geo_utils::{LineTie, project_onto_line};

use super::history::KIND_FORMED;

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
        reanchored_from: text(stored.get("from")),
        reanchored_to: text(stored.get("to")),
        moved: stored.get("moved").and_then(Value::as_bool),
        split_from,
        split_into,
        boundaries: boundary_reasons(stored.get("boundaries")),
        summary: None,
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

/// How far an end of the line has to move between two versions to count as
/// moved. Re-drawing the same ground from another ride shifts an end by a few
/// metres, and the detector does not narrate that.
const END_MOVED_METRES: f64 = 25.0;

/// What the row did to the line, from the version before and the row's own
/// version, and the one record the detector stored nearest the part that moved.
/// Absent for a kind that is not a detector change. `before` is empty when no
/// earlier version is stored, and `after` when the row has no line.
///
/// A record is the reason only when it sits within the matcher's reach of the
/// part that moved: a record stored without a place, by a build before
/// records carried one, is the reason only when it is the row's only record.
pub(crate) fn change_summary(
    raw: Option<&str>,
    kind: &str,
    before: &[GpsPoint],
    after: &[GpsPoint],
    link: &mut dyn FnMut(&str) -> FfiSectionLink,
) -> Option<FfiSectionChangeSummary> {
    if !SUMMARISED.contains(&kind) {
        return None;
    }
    let stored = match raw.and_then(|r| serde_json::from_str(r).ok()) {
        Some(Value::Object(stored)) => stored,
        _ => serde_json::Map::new(),
    };
    let records: Vec<&Value> = stored
        .get("boundaries")
        .and_then(Value::as_array)
        .map(|items| items.iter().collect())
        .unwrap_or_default();
    let has_line = |line: &[GpsPoint]| line.len() >= 2;
    let mut summary = FfiSectionChangeSummary {
        length_before: has_line(before).then(|| length(before)),
        length_after: has_line(after).then(|| length(after)),
        ..Default::default()
    };
    if !has_line(after) {
        return Some(summary);
    }
    let found = match kind {
        "recut" if has_line(before) => {
            let start_moved = apart(&before[0], &after[0]);
            let end_moved = apart(&before[before.len() - 1], &after[after.len() - 1]);
            let (moved, places) = match (start_moved, end_moved) {
                (false, false) => return Some(summary),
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
            nearest_to_ends(&records, &places)
        }
        "split" => split_point(&records, after)
            .inspect(|&(_, along)| {
                summary.moved = Some("split".to_string());
                summary.at_metres = along;
            })
            .map(|(record, _)| record),
        _ => None,
    };
    if matches!(kind, "recut" | "split") {
        summary.reason = found.and_then(|record| reason(record, link));
    }
    Some(summary)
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
        change_summary(Some(raw), kind, before, after, &mut |id| FfiSectionLink {
            id: id.to_string(),
            name: Some(format!("name of {id}")),
            available: true,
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
}
