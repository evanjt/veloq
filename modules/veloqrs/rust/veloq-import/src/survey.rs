//! What a collection holds, counted, with no phone and no database.
//!
//! The walk, the index and the wellness readers run over the collection and
//! tally what they find: entries per kind of container, rides by format and
//! FIT sport, the rides the index names, the entries that are not rides, the
//! failures by reason and the wellness days per field. Nothing is stored, and
//! each file's bytes are read once and dropped. The names are kept so a report
//! can print them when the athlete asks, and are not printed otherwise, since an
//! export's names carry the account.

use std::collections::{BTreeMap, HashSet};
use std::ops::ControlFlow;
use std::path::PathBuf;

use serde_json::{Value, json};

use crate::fit;
use crate::sidecar;
use crate::walk::{self, Entry, READABLE};
use crate::wellness::{self, WellnessDay};
use crate::{TextFault, file_digest, read_text_ride};

/// The wellness fields a day can carry, in the order a report lists them.
const WELLNESS_FIELDS: [&str; 8] = [
    "steps",
    "resting_hr",
    "sleep_secs",
    "sleep_score",
    "hrv_rmssd",
    "weight_kg",
    "body_fat",
    "vo2max",
];

/// What one collection, or every collection named, holds.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Survey {
    /// Every entry the walk visited, ride or not.
    pub entries: u64,
    /// Entries per kind of container they sit in: a zip, a tar, a folder, or
    /// `root` for a file the collection names from itself.
    pub containers: BTreeMap<String, u64>,
    /// Ride files read, by format and FIT sport, `none` when the file names none.
    pub rides: BTreeMap<String, u64>,
    /// Rides whose bytes an earlier entry already had.
    pub repeated: u64,
    /// Rides the index files list by name.
    pub named_by_index: u64,
    /// Rides the index files list with a sport where the file names none.
    pub sport_by_index: u64,
    /// Rows the index files list.
    pub index_rows: u64,
    /// Entries that are not rides, by kind.
    pub other: BTreeMap<String, u64>,
    /// Entries that failed to read, by reason.
    pub failures: BTreeMap<String, u64>,
    /// Every ride's name, for a report that prints names.
    pub ride_names: Vec<String>,
    /// Every failed entry's name and reason, for a report that prints names.
    pub failed_names: Vec<(String, String)>,
    /// Wellness days read, across the collections.
    pub wellness_days: u64,
    /// Each wellness field that any day carries.
    pub wellness_fields: Vec<FieldSpan>,
    /// What the walk, the index or the wellness readers could not read to the end.
    pub unread: Vec<String>,
}

/// How many wellness days carry one field, and the first and last day among them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FieldSpan {
    pub field: &'static str,
    pub days: u64,
    pub first: String,
    pub last: String,
}

/// Survey each of `paths`, a folder, a file or an archive.
///
/// # Errors
///
/// When a path cannot be walked, numbering it from one in the order given.
pub fn survey(paths: &[PathBuf]) -> Result<Survey, String> {
    let mut out = Survey::default();
    let mut digests = HashSet::new();
    let mut days: Vec<WellnessDay> = Vec::new();
    for (number, path) in paths.iter().enumerate() {
        let number = number + 1;
        let (index, unread) = sidecar::read(path);
        out.index_rows += index.rows() as u64;
        if let Some(e) = unread {
            out.unread.push(format!(
                "the index of path {number} was not read to its end: {}",
                e.0
            ));
        }
        walk::walk(path, 0, &mut |_, entry| {
            out.record(entry, &index, &mut digests);
            ControlFlow::Continue(())
        })
        .map(drop)
        .map_err(|e| format!("path {number} could not be walked: {}", e.0))?;
        let (found, unread) = wellness::read(path);
        if let Some(e) = unread {
            out.unread.push(format!(
                "the wellness files of path {number} were not read to their end: {}",
                e.0
            ));
        }
        days.extend(found.into_days());
    }
    out.wellness_days = days.len() as u64;
    out.wellness_fields = wellness_spans(&days);
    Ok(out)
}

/// The days each wellness field is carried by, with the first and last of them.
fn wellness_spans(days: &[WellnessDay]) -> Vec<FieldSpan> {
    let mut spans: [Option<FieldSpan>; WELLNESS_FIELDS.len()] = Default::default();
    for day in days {
        let carried = [
            day.steps.is_some(),
            day.resting_hr.is_some(),
            day.sleep_secs.is_some(),
            day.sleep_score.is_some(),
            day.hrv_rmssd.is_some(),
            day.weight_kg.is_some(),
            day.body_fat.is_some(),
            day.vo2max.is_some(),
        ];
        for (at, (slot, has)) in spans.iter_mut().zip(carried).enumerate() {
            if !has {
                continue;
            }
            match slot {
                Some(span) => {
                    span.days += 1;
                    if day.date < span.first {
                        span.first.clone_from(&day.date);
                    }
                    if day.date > span.last {
                        span.last.clone_from(&day.date);
                    }
                }
                None => {
                    *slot = Some(FieldSpan {
                        field: WELLNESS_FIELDS[at],
                        days: 1,
                        first: day.date.clone(),
                        last: day.date.clone(),
                    });
                }
            }
        }
    }
    spans.into_iter().flatten().collect()
}

/// One ride file read: its format, its name and bytes, and what the file says
/// of its sport, start and elapsed time.
struct Found<'a> {
    format: &'static str,
    name: &'a str,
    bytes: &'a [u8],
    sport: Option<u8>,
    start: Option<i64>,
    elapsed: Option<f64>,
}

impl Survey {
    fn record(&mut self, entry: Entry, index: &sidecar::Index, digests: &mut HashSet<String>) {
        self.entries += 1;
        let (name, is_fit, bytes) = match entry {
            Entry::Skipped { name } => {
                *self
                    .containers
                    .entry(container_of(&name).to_owned())
                    .or_default() += 1;
                *self.other.entry(extension_of(&name)).or_default() += 1;
                return;
            }
            Entry::Fit { name, bytes } => (name, true, bytes),
            Entry::OtherFormat { name, bytes } => (name, false, bytes),
        };
        *self
            .containers
            .entry(container_of(&name).to_owned())
            .or_default() += 1;
        let bytes = match bytes {
            Ok(bytes) => bytes,
            Err(reason) => return self.fail(name, reason.detail),
        };
        if is_fit {
            self.record_fit(name, &bytes, index, digests);
        } else {
            self.record_text(name, &bytes, index, digests);
        }
    }

    fn record_fit(
        &mut self,
        name: String,
        bytes: &[u8],
        index: &sidecar::Index,
        digests: &mut HashSet<String>,
    ) {
        if let Some(kind) = fit::file_type(bytes).filter(|kind| *kind != fit::FILE_TYPE_ACTIVITY) {
            let key = format!("fit {}", fit::file_type_name(kind));
            *self.other.entry(key).or_default() += 1;
            return;
        }
        match fit::peek(bytes) {
            Ok(peek) => self.ride(
                &Found {
                    format: "fit",
                    name: &name,
                    bytes,
                    sport: peek.sport,
                    start: peek.start_unix,
                    elapsed: peek.elapsed_secs,
                },
                index,
                digests,
            ),
            Err(e) => self.fail(name, e.to_string()),
        }
    }

    fn record_text(
        &mut self,
        name: String,
        bytes: &[u8],
        index: &sidecar::Index,
        digests: &mut HashSet<String>,
    ) {
        match read_text_ride(bytes) {
            Some(Ok((activity, format))) => self.ride(
                &Found {
                    format,
                    name: &name,
                    bytes,
                    sport: activity.sport,
                    start: Some(activity.start_unix),
                    elapsed: activity.totals.elapsed_secs,
                },
                index,
                digests,
            ),
            Some(Err(TextFault::NoRecording { format })) => {
                let key = format!("{format} without a timed recording");
                *self.other.entry(key).or_default() += 1;
            }
            Some(Err(TextFault::Failed(reason))) => self.fail(name, reason),
            None => *self.other.entry("not a ride file".to_owned()).or_default() += 1,
        }
    }

    fn ride(&mut self, found: &Found<'_>, index: &sidecar::Index, digests: &mut HashSet<String>) {
        let sport = found
            .sport
            .map_or_else(|| "none".to_owned(), |sport| sport.to_string());
        *self
            .rides
            .entry(format!("{}/{sport}", found.format))
            .or_default() += 1;
        if !digests.insert(file_digest(found.bytes)) {
            self.repeated += 1;
        }
        self.ride_names.push(found.name.to_owned());
        if let Some(listing) = index.listing(found.name, found.start, found.elapsed) {
            if listing.name.is_some() {
                self.named_by_index += 1;
            }
            if sport == "none" && listing.sport.is_some() {
                self.sport_by_index += 1;
            }
        }
    }

    fn fail(&mut self, name: String, reason: String) {
        *self.failures.entry(reason.clone()).or_default() += 1;
        self.failed_names.push((name, reason));
    }

    /// The report `veloq import --dry-run` prints: counts, and the names only
    /// when `names` asks for them.
    #[must_use]
    pub fn render(&self, names: bool) -> String {
        let mut lines = vec![
            format!("Entries: {}", self.entries),
            format!("  by container: {}", counts(&self.containers)),
            format!(
                "Rides: {}, {} of them a repeat of an earlier ride",
                total(&self.rides),
                self.repeated
            ),
        ];
        lines.extend(counted(&self.rides));
        lines.push(format!(
            "Named by the index: {} with a name, {} with a sport the file lacks",
            self.named_by_index, self.sport_by_index
        ));
        lines.push(format!("Index rows: {}", self.index_rows));
        lines.push(format!("Not rides: {}", total(&self.other)));
        lines.extend(counted(&self.other));
        lines.push(format!("Failed to read: {}", total(&self.failures)));
        lines.extend(counted(&self.failures));
        lines.push(format!("Wellness days: {}", self.wellness_days));
        for span in &self.wellness_fields {
            let days = if span.days == 1 { "day" } else { "days" };
            lines.push(format!(
                "  {}: {} {days}, {} to {}",
                span.field, span.days, span.first, span.last
            ));
        }
        if names {
            lines.push("Ride names:".to_owned());
            lines.extend(self.ride_names.iter().map(|name| format!("  {name}")));
            lines.push("Failed files:".to_owned());
            lines.extend(
                self.failed_names
                    .iter()
                    .map(|(name, reason)| format!("  {name}: {reason}")),
            );
        }
        lines.extend(
            self.unread
                .iter()
                .map(|line| format!("Not read to the end: {line}")),
        );
        lines.join("\n") + "\n"
    }

    /// The same figures as [`Survey::render`], as one JSON object, with the
    /// names only when `names` asks for them.
    #[must_use]
    pub fn to_json(&self, names: bool) -> Value {
        let mut object = json!({
            "entries": self.entries,
            "containers": self.containers,
            "rides": self.rides,
            "repeated": self.repeated,
            "namedByIndex": self.named_by_index,
            "sportByIndex": self.sport_by_index,
            "indexRows": self.index_rows,
            "notRides": self.other,
            "failures": self.failures,
            "wellnessDays": self.wellness_days,
            "wellness": self.wellness_fields.iter().map(|span| {
                (span.field.to_owned(), json!({"days": span.days, "first": span.first, "last": span.last}))
            }).collect::<serde_json::Map<String, Value>>(),
            "unread": self.unread,
        });
        if names {
            object["rideNames"] = json!(self.ride_names);
            object["failedNames"] = json!(self.failed_names);
        }
        object
    }
}

fn total(counts: &BTreeMap<String, u64>) -> u64 {
    counts.values().sum()
}

fn counts(counts: &BTreeMap<String, u64>) -> String {
    counts
        .iter()
        .map(|(key, n)| format!("{key} {n}"))
        .collect::<Vec<_>>()
        .join(", ")
}

fn counted(counts: &BTreeMap<String, u64>) -> Vec<String> {
    counts
        .iter()
        .map(|(key, n)| format!("  {key}: {n}"))
        .collect()
}

/// The kind of container an entry sits in, from the segment above it: its
/// suffix when the walk opens that as a container, else `folder`. An entry the
/// collection names from itself is in `root`.
fn container_of(name: &str) -> &'static str {
    let Some((parent, _)) = name.rsplit_once('/') else {
        return "root";
    };
    let segment = parent
        .rsplit('/')
        .next()
        .unwrap_or(parent)
        .to_ascii_lowercase();
    READABLE
        .iter()
        .find(|readable| readable.format.is_container() && segment.ends_with(readable.suffix))
        .map_or("folder", |readable| readable.suffix.trim_start_matches('.'))
}

/// The lowercase extension of a file that is not a ride, `no extension` when it
/// has none.
fn extension_of(name: &str) -> String {
    let leaf = name.rsplit('/').next().unwrap_or(name);
    match leaf.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() => extension.to_ascii_lowercase(),
        _ => "no extension".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::{ActivitiesCsvExport, ExportRide, RideFile, gpx_ride, tcx_ride};
    use std::fs;

    fn ride(id: u64, name: &str, sport: &str, start_unix: i64, file: RideFile) -> ExportRide {
        ExportRide {
            id,
            name: name.to_owned(),
            sport: sport.to_owned(),
            start_unix,
            utc_offset_secs: 0,
            elapsed_secs: 1_800.0,
            distance_m: 9_000.0,
            file,
        }
    }

    /// Scenario: an export of two recorded rides, a manual activity with no
    /// file, a copy of one ride under another name, a text file that is not a
    /// ride, a FIT that does not decode, and wellness files with two days.
    ///
    /// Expected behaviour: every entry is counted once under its container, the
    /// export's own index, profile and media files included; the copy is a
    /// repeat of a ride already read and takes its listing by start; the index
    /// lists its three rows; the wellness days are read per field with their
    /// first and last date; nothing is unread.
    #[test]
    fn an_export_is_counted_by_kind_with_no_phone() {
        let gpx = gpx_ride(1_700_000_000, 30, None);
        let export = ActivitiesCsvExport::new(vec![
            ride(1, "Morning ride", "Ride", 1_700_000_000, RideFile::Gpx(gpx.clone())),
            ride(
                2,
                "Lunch run",
                "Run",
                1_700_100_000,
                RideFile::Tcx(tcx_ride(1_700_100_000, 20, "Running")),
            ),
            ride(3, "Gym", "WeightTraining", 1_700_200_000, RideFile::Manual),
        ])
        .entry("activities/copy.gpx", gpx)
        .entry("activities/notes.txt", b"not a ride".to_vec())
        .entry("activities/broken.fit", b"not a fit file".to_vec())
        .entry(
            "DI_CONNECT/DI-Connect-Wellness/steps.json",
            br#"[{"calendarDate":"2026-03-01","totalSteps":11234,"currentDayRestingHeartRate":48},{"calendarDate":"2026-03-02","totalSteps":9000}]"#
                .to_vec(),
        );
        let dir = tempfile::tempdir().unwrap();
        let zip = dir.path().join("export.zip");
        fs::write(&zip, export.zip()).unwrap();

        let found = survey(&[zip]).unwrap();

        assert_eq!(found.entries, 10);
        assert_eq!(found.containers.get("folder"), Some(&7));
        assert_eq!(found.containers.get("root"), Some(&3));
        assert_eq!(found.rides.values().sum::<u64>(), 3);
        assert_eq!(found.rides.get("tcx/1"), Some(&1));
        assert_eq!(found.repeated, 1);
        assert_eq!(found.named_by_index, 3);
        assert_eq!(found.sport_by_index, 2);
        assert_eq!(found.index_rows, 3);
        assert_eq!(found.other.values().sum::<u64>(), 6);
        assert_eq!(found.other.get("csv"), Some(&3));
        assert_eq!(found.other.get("txt"), Some(&1));
        assert_eq!(found.other.get("json"), Some(&1));
        assert_eq!(found.failures.values().sum::<u64>(), 1);
        assert_eq!(found.failed_names.len(), 1);
        assert_eq!(found.failed_names[0].0, "activities/broken.fit");
        assert_eq!(found.wellness_days, 2);
        assert_eq!(
            found.wellness_fields,
            vec![
                FieldSpan {
                    field: "steps",
                    days: 2,
                    first: "2026-03-01".to_owned(),
                    last: "2026-03-02".to_owned(),
                },
                FieldSpan {
                    field: "resting_hr",
                    days: 1,
                    first: "2026-03-01".to_owned(),
                    last: "2026-03-01".to_owned(),
                },
            ]
        );
        assert!(found.unread.is_empty());
    }
    /// Scenario: an export holding one recorded ride and a FIT that does not
    /// decode, reported once without names and once with them.
    ///
    /// Expected behaviour: the report counts the rides and failures and names
    /// neither unless asked, and with `names` it lists each ride and each failed
    /// file by its name.
    #[test]
    fn the_report_prints_counts_and_names_only_when_asked() {
        let recorded = ride(
            1,
            "Morning ride",
            "Ride",
            1_700_000_000,
            RideFile::Gpx(gpx_ride(1_700_000_000, 30, None)),
        );
        let file = ActivitiesCsvExport::file_path(&recorded).unwrap();
        let export = ActivitiesCsvExport::new(vec![recorded])
            .entry("activities/broken.fit", b"not a fit file".to_vec());
        let dir = tempfile::tempdir().unwrap();
        let zip = dir.path().join("export.zip");
        fs::write(&zip, export.zip()).unwrap();
        let found = survey(&[zip]).unwrap();

        let plain = found.render(false);
        assert!(plain.contains("Rides: 1, 0 of them a repeat of an earlier ride\n"));
        assert!(plain.contains("Failed to read: 1\n"));
        assert!(plain.contains("Index rows: 1\n"));
        assert!(!plain.contains(&file));
        assert!(!plain.contains("broken.fit"));
        assert!(!plain.contains("Ride names:"));

        let named = found.render(true);
        assert!(named.contains(&format!("Ride names:\n  {file}\n")));
        assert!(named.contains("Failed files:\n  activities/broken.fit: "));
        assert_eq!(
            found.to_json(false).get("rideNames"),
            None,
            "names are left out of the JSON unless asked"
        );
        assert_eq!(found.to_json(true)["rideNames"], serde_json::json!([file]));
    }
}
