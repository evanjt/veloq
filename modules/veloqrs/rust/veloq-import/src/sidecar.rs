//! What an export's index files say of its rides.
//!
//! A bulk export lists its activity files in an index beside them: a CSV with
//! one row per activity, or JSON summaries of each activity. Either names the
//! activity, its sport, its start, its elapsed time and its distance. The
//! shapes are told by their columns and keys, never by the product that wrote
//! them, and an index of any other shape is passed over, never an error.
//!
//! A CSV row joins to a file on its file name column, never on the activity id,
//! since the numbers in the file names are not the ids. A JSON summary has no
//! file name to join on, so it joins to the ride that starts within a minute of
//! when it says, and so does a CSV row whose file is missing or renamed.
//!
//! Each figure is converted to seconds and metres here, where its unit is
//! known: a CSV's start is UTC with no zone, its first `Distance` column is in
//! the athlete's display units and the second in metres; a summary's times are
//! milliseconds since the epoch, its durations milliseconds and its distance
//! centimetres.

use crate::walk::{self, WalkError};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

/// The most index files that list a ride read from one collection.
const MAX_INDEX_FILES: usize = 64;

/// The most files that may be an index looked at in one collection, whether
/// they list a ride or not, so a folder of thousands of JSON or CSV files is
/// not read whole. An account export holds a few hundred.
const MAX_INDEX_CANDIDATES: usize = 2048;

/// How far a ride's start may sit from the start an index gives it and still
/// be that ride, when no other listed start is as near.
pub const START_TOLERANCE_SECS: i64 = 60;

/// What an index says of one ride.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Listing {
    pub name: Option<String>,
    pub description: Option<String>,
    /// The index's own word for the sport, such as `Virtual Ride` or
    /// `road_biking`, which the engine maps to its sports.
    pub sport: Option<String>,
    /// The start in Unix seconds, UTC.
    pub start_unix: Option<i64>,
    /// Wall clock minus UTC, when the index gives both.
    pub utc_offset_secs: Option<i64>,
    pub elapsed_secs: Option<f64>,
    pub distance_m: Option<f64>,
}

impl Listing {
    fn is_empty(&self) -> bool {
        self.name.is_none() && self.description.is_none() && self.sport.is_none()
    }
}

/// What a collection's index files list, by file and by start.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Index {
    files: HashMap<String, Listing>,
    starts: BTreeMap<i64, Listing>,
    rows: usize,
}

/// Whether a file of this name may be an index.
pub fn is_index_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".csv") || lower.ends_with(".json")
}

/// Read the index files of the collection at `root`, with the error that
/// stopped the walk early, if one did. What was read before it is kept.
pub fn read(root: &Path) -> (Index, Option<WalkError>) {
    let mut index = Index::default();
    let mut listing = 0;
    let mut looked = 0;
    let walked = walk::walk_indexes(root, &mut |name, bytes| {
        if listing >= MAX_INDEX_FILES || looked >= MAX_INDEX_CANDIDATES {
            return;
        }
        looked += 1;
        let before = index.len();
        if name.to_ascii_lowercase().ends_with(".csv") {
            index.add_csv(bytes);
        } else {
            index.add_json(bytes);
        }
        if index.len() > before {
            listing += 1;
        }
    });
    (index, walked.err())
}

impl Index {
    /// Whether the index lists no ride.
    pub fn is_empty(&self) -> bool {
        self.files.is_empty() && self.starts.is_empty()
    }

    /// What the index lists for the file named `entry`, an entry name of the
    /// walk: the index's file name is matched against the entry's trailing path
    /// components, since the index sits at the export's root and the entry may
    /// be named under an archive.
    pub fn for_file(&self, entry: &str) -> Option<&Listing> {
        if self.files.is_empty() {
            return None;
        }
        let lower = entry.to_lowercase();
        let mut from = 0;
        loop {
            if let Some(listing) = self.files.get(&lower[from..]) {
                return Some(listing);
            }
            from += lower[from..].find('/')? + 1;
        }
    }

    /// What the index lists for the ride starting at `start_unix`: the
    /// listing starting then, else the one listing starting within
    /// [`START_TOLERANCE_SECS`] of it.
    pub fn for_start(&self, start_unix: i64) -> Option<&Listing> {
        self.for_ride(start_unix, None)
    }

    /// [`Index::for_start`] that, when several listings start near enough,
    /// takes the one whose elapsed time is within a twentieth of `elapsed_secs`
    /// if only one is.
    pub fn for_ride(&self, start_unix: i64, elapsed_secs: Option<f64>) -> Option<&Listing> {
        if let Some(exact) = self.starts.get(&start_unix) {
            return Some(exact);
        }
        let near: Vec<&Listing> = self
            .starts
            .range(start_unix - START_TOLERANCE_SECS..=start_unix + START_TOLERANCE_SECS)
            .map(|(_, listing)| listing)
            .collect();
        if let [only] = near.as_slice() {
            return Some(only);
        }
        let elapsed = elapsed_secs.filter(|e| e.is_finite() && *e > 0.0)?;
        let mut alike = near.into_iter().filter(|listing| {
            listing
                .elapsed_secs
                .is_some_and(|listed| (listed - elapsed).abs() <= elapsed / 20.0)
        });
        let first = alike.next()?;
        alike.next().is_none().then_some(first)
    }

    /// What the index lists for the file named `entry` whose ride starts at
    /// `start_unix` and lasts `elapsed_secs`: by its file name first, else by
    /// its start.
    pub fn listing(
        &self,
        entry: &str,
        start_unix: Option<i64>,
        elapsed_secs: Option<f64>,
    ) -> Option<&Listing> {
        self.for_file(entry)
            .or_else(|| self.for_ride(start_unix?, elapsed_secs))
    }

    fn len(&self) -> usize {
        self.files.len() + self.starts.len()
    }

    /// The rows the index files list that name something, counted as read: a
    /// ride an export says it holds, once for each index file that lists it.
    #[must_use]
    pub fn rows(&self) -> usize {
        self.rows
    }

    fn add_start(&mut self, listing: &Listing) {
        if let Some(start) = listing.start_unix {
            self.starts.entry(start).or_insert_with(|| listing.clone());
        }
    }

    fn add_csv(&mut self, bytes: &[u8]) {
        let text = String::from_utf8_lossy(bytes);
        let Some(rows) = csv_rows_within(text.trim_start_matches('\u{feff}'), MAX_CSV_CELLS) else {
            return;
        };
        let Some((header, data)) = rows.split_first() else {
            return;
        };
        let Some(columns) = Columns::of(header, data) else {
            return;
        };
        for row in data {
            let cell = |at: usize| {
                row.get(at)
                    .map(|c| c.trim())
                    .filter(|c| !c.is_empty())
                    .map(str::to_string)
            };
            let at = |column: Option<usize>| column.and_then(cell);
            let listing = Listing {
                name: cell(columns.name),
                description: at(columns.description),
                sport: at(columns.sport),
                start_unix: at(columns.date).and_then(|d| csv_date(&d)),
                utc_offset_secs: None,
                elapsed_secs: at(columns.elapsed).and_then(|e| number(&e)),
                distance_m: at(columns.distance_m).and_then(|d| number(&d)),
            };
            if listing.is_empty() {
                continue;
            }
            self.rows += 1;
            self.add_start(&listing);
            if let Some(file) = cell(columns.file).filter(|f| f != "#error#") {
                self.files.entry(file_key(&file)).or_insert(listing);
            }
        }
    }

    fn add_json(&mut self, bytes: &[u8]) {
        let names_a_start = START_KEYS
            .iter()
            .any(|key| bytes.windows(key.len()).any(|w| w == key.as_bytes()));
        if !names_a_start {
            return;
        }
        if let Ok(value) = serde_json::from_slice::<serde_json::Value>(bytes) {
            self.collect_summaries(&value, 0);
        }
    }

    /// Every object holding a start in epoch milliseconds, found under the
    /// arrays and objects around them.
    fn collect_summaries(&mut self, value: &serde_json::Value, depth: u32) {
        if depth > 4 {
            return;
        }
        match value {
            serde_json::Value::Array(items) => {
                for item in items {
                    self.collect_summaries(item, depth + 1);
                }
            }
            serde_json::Value::Object(fields) => {
                let millis = |key: &str| {
                    fields
                        .get(key)
                        .and_then(serde_json::Value::as_f64)
                        .filter(|v| v.is_finite())
                };
                let start_ms = START_KEYS.iter().find_map(|key| millis(key));
                let text = |key: &str| {
                    fields
                        .get(key)
                        .and_then(serde_json::Value::as_str)
                        .map(str::trim)
                        .filter(|t| !t.is_empty())
                        .map(str::to_string)
                };
                if let Some(start_ms) = start_ms {
                    let start_unix = (start_ms / 1_000.0).floor() as i64;
                    let sport = fields.get("activityType").and_then(|kind| match kind {
                        serde_json::Value::String(key) => Some(key.trim().to_string()),
                        serde_json::Value::Object(inner) => inner
                            .get("typeKey")
                            .and_then(serde_json::Value::as_str)
                            .map(|key| key.trim().to_string()),
                        _ => None,
                    });
                    let listing = Listing {
                        name: text("name"),
                        description: text("description"),
                        sport: sport.filter(|s| !s.is_empty()),
                        start_unix: Some(start_unix),
                        utc_offset_secs: millis("startTimeLocal")
                            .map(|local| ((local - start_ms) / 1_000.0).round() as i64),
                        elapsed_secs: millis("elapsedDuration")
                            .or_else(|| millis("duration"))
                            .map(|ms| ms / 1_000.0),
                        distance_m: millis("distance").map(|cm| cm / 100.0),
                    };
                    if !listing.is_empty() {
                        self.rows += 1;
                        self.add_start(&listing);
                    }
                    return;
                }
                for inner in fields.values() {
                    self.collect_summaries(inner, depth + 1);
                }
            }
            _ => {}
        }
    }
}

/// The keys a JSON summary gives its start under, in epoch milliseconds, the
/// first one present taken.
const START_KEYS: &[&str] = &["startTimeGmt", "beginTimestamp"];

/// A CSV start, which the index writes in UTC with no zone: month first with a
/// meridiem, day first, or dotted, a no-break space read as a space.
fn csv_date(cell: &str) -> Option<i64> {
    let text: String = cell
        .chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .collect();
    const FORMS: &[&str] = &[
        "%b %d, %Y, %I:%M:%S %p",
        "%d %b %Y, %H:%M:%S",
        "%d.%m.%Y, %H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M:%S",
    ];
    FORMS.iter().find_map(|form| {
        chrono::NaiveDateTime::parse_from_str(text.trim(), form)
            .ok()
            .map(|at| at.and_utc().timestamp())
    })
}

/// A CSV number: a decimal point, a comma grouping thousands, or a decimal
/// comma.
fn number(cell: &str) -> Option<f64> {
    let text = cell.trim();
    if let Ok(value) = text.parse::<f64>() {
        return value.is_finite().then_some(value);
    }
    let grouped = text.contains('.')
        || text
            .rsplit_once(',')
            .is_some_and(|(_, tail)| tail.len() == 3 && tail.bytes().all(|b| b.is_ascii_digit()));
    let plain = if grouped {
        text.replace(',', "")
    } else {
        text.replace(',', ".")
    };
    plain.parse::<f64>().ok().filter(|v| v.is_finite())
}

/// A file name as an index and a walk both write it: forward slashes, no
/// leading `./` or `/`, lower case.
fn file_key(name: &str) -> String {
    let slashed = name.replace('\\', "/");
    slashed
        .trim_start_matches("./")
        .trim_start_matches('/')
        .to_lowercase()
}

/// Header cells the activity name, description and file name go by, in the
/// languages an account may be set to.
const NAME_HEADERS: &[&str] = &[
    "activity name",
    "name der aktivität",
    "nom de l'activité",
    "nombre de la actividad",
    "nome dell'attività",
    "nome da atividade",
    "naam activiteit",
];
const DESCRIPTION_HEADERS: &[&str] = &[
    "activity description",
    "beschreibung der aktivität",
    "description de l'activité",
    "descripción de la actividad",
    "descrizione dell'attività",
    "descrição da atividade",
    "beschrijving activiteit",
];
const FILE_HEADERS: &[&str] = &[
    "filename",
    "dateiname",
    "nom du fichier",
    "nombre de archivo",
    "nome del file",
    "nome do arquivo",
    "bestandsnaam",
];

/// Where the columns an index is read by sit, from the header.
#[derive(Debug, PartialEq, Eq)]
struct Columns {
    name: usize,
    description: Option<usize>,
    file: usize,
    sport: Option<usize>,
    date: Option<usize>,
    /// Elapsed seconds.
    elapsed: Option<usize>,
    /// The distance in metres, never the one in display units.
    distance_m: Option<usize>,
}

/// The columns' places in the layout the platform exports in every language
/// and at every width seen, from 86 to 103 columns. `Elapsed Time` and
/// `Distance` each appear twice: the second `Elapsed Time` is the precise one,
/// and only the second `Distance` is in metres.
const POSITIONAL: Columns = Columns {
    name: 2,
    description: Some(4),
    file: 12,
    sport: Some(3),
    date: Some(1),
    elapsed: Some(15),
    distance_m: Some(17),
};

impl Columns {
    /// The columns by their header names, else by their usual places when the
    /// rows' file column holds file names. A column the header does not name
    /// in a language read here is taken from its usual place when the named
    /// columns sit in theirs.
    fn of(header: &[String], data: &[Vec<String>]) -> Option<Self> {
        let cells: Vec<String> = header.iter().map(|c| c.trim().to_lowercase()).collect();
        let find = |names: &[&str]| cells.iter().position(|cell| names.contains(&cell.as_str()));
        let nth = |name: &str, occurrence: usize| {
            cells
                .iter()
                .enumerate()
                .filter(|(_, cell)| *cell == name)
                .nth(occurrence)
                .map(|(at, _)| at)
        };
        let usual = |column: Option<usize>| column.filter(|at| *at < header.len());
        // The second `Elapsed Time` and `Distance` repeat the names of the
        // fifth and sixth columns in whatever language the header is in, which
        // is how their places are known without their names.
        let repeats = |column: Option<usize>, first: usize| {
            usual(column).filter(|at| cells.get(first).is_some_and(|name| *name == cells[*at]))
        };
        let elapsed = repeats(POSITIONAL.elapsed, 5);
        let distance_m = repeats(POSITIONAL.distance_m, 6);
        if let (Some(name), Some(file)) = (find(NAME_HEADERS), find(FILE_HEADERS)) {
            let in_place = name == POSITIONAL.name && file == POSITIONAL.file;
            let or_usual = |found: Option<usize>, place: Option<usize>| {
                found.or_else(|| if in_place { usual(place) } else { None })
            };
            return Some(Self {
                name,
                description: find(DESCRIPTION_HEADERS),
                file,
                sport: or_usual(find(&["activity type"]), POSITIONAL.sport),
                date: or_usual(find(&["activity date"]), POSITIONAL.date),
                elapsed: nth("elapsed time", 1)
                    .or(elapsed)
                    .or_else(|| nth("elapsed time", 0)),
                distance_m: nth("distance", 1).or(distance_m),
            });
        }
        let files_at_file_column = header.len() > POSITIONAL.file
            && data.iter().any(|row| {
                row.get(POSITIONAL.file)
                    .is_some_and(|cell| names_a_ride_file(cell))
            });
        files_at_file_column.then(|| Self {
            sport: usual(POSITIONAL.sport),
            date: usual(POSITIONAL.date),
            elapsed,
            distance_m,
            ..POSITIONAL
        })
    }
}

/// Whether a cell names a file of a format the import reads.
fn names_a_ride_file(cell: &str) -> bool {
    let lower = cell.trim().to_lowercase();
    let stem = lower.strip_suffix(".gz").unwrap_or(&lower);
    [".fit", ".gpx", ".tcx"]
        .iter()
        .any(|ext| stem.ends_with(ext))
}

/// The rows of a CSV text: fields split on commas, quoted fields holding
/// commas, doubled quotes and line breaks, rows ending at a line break.
pub fn csv_rows(text: &str) -> Vec<Vec<String>> {
    csv_rows_within(text, usize::MAX).unwrap_or_default()
}

/// The most cells an export index may hold, each a string the rows keep.
pub const MAX_CSV_CELLS: usize = 4_000_000;

/// As [`csv_rows`], and `None` once the text holds more than `max_cells` cells.
pub fn csv_rows_within(text: &str, max_cells: usize) -> Option<Vec<Vec<String>>> {
    let mut cells = 0usize;
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            match c {
                '"' if chars.peek() == Some(&'"') => {
                    field.push('"');
                    chars.next();
                }
                '"' => quoted = false,
                _ => field.push(c),
            }
            continue;
        }
        match c {
            '"' if field.is_empty() => quoted = true,
            ',' => {
                cells += 1;
                if cells > max_cells {
                    return None;
                }
                row.push(std::mem::take(&mut field));
            }
            '\r' => {}
            '\n' => {
                cells += 1;
                if cells > max_cells {
                    return None;
                }
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
            }
            _ => field.push(c),
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    Some(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    #[test]
    fn a_csv_of_more_cells_than_the_cap_is_refused() {
        let commas = ",".repeat(1000);
        assert!(csv_rows_within(&commas, 999).is_none());
        assert_eq!(
            csv_rows_within(&commas, 1000).map(|r| r[0].len()),
            Some(1001)
        );
        assert!(csv_rows_within("a,b\nc,d\n", 3).is_none());
        assert_eq!(csv_rows_within("a,b\nc,d\n", 4).map(|r| r.len()), Some(2));
    }

    fn index_of_csv(text: &str) -> Index {
        let mut index = Index::default();
        index.add_csv(text.as_bytes());
        index
    }

    #[test]
    fn quoted_fields_keep_commas_quotes_and_line_breaks() {
        let rows = csv_rows("a,\"b, \"\"c\"\"\nd\",e\r\nf,,g");
        assert_eq!(
            rows,
            vec![
                vec!["a".to_string(), "b, \"c\"\nd".to_string(), "e".to_string()],
                vec!["f".to_string(), String::new(), "g".to_string()],
            ]
        );
    }

    #[test]
    fn a_row_joins_to_a_file_under_any_prefix_and_case() {
        let index = index_of_csv("Activity Name,Filename\nLoop,Activities/1.FIT.gz\n");
        let named = |entry: &str| index.for_file(entry).and_then(|l| l.name.clone());
        assert_eq!(named("activities/1.fit.gz").as_deref(), Some("Loop"));
        assert_eq!(
            named("export.zip/Activities/1.fit.gz").as_deref(),
            Some("Loop")
        );
        assert_eq!(named("other/1.fit.gz"), None);
        assert_eq!(named("1.fit.gz"), None);
    }

    #[test]
    fn the_file_name_not_the_activity_id_is_the_join() {
        let index = index_of_csv("Activity ID,Activity Name,Filename\n123,Loop,activities/9.fit\n");
        assert!(index.for_file("activities/123.fit").is_none());
        assert!(index.for_file("activities/9.fit").is_some());
    }

    #[test]
    fn error_markers_blank_files_and_unknown_shapes_list_nothing() {
        assert!(index_of_csv("Activity Name,Filename\nA,#error#\nB,\n").is_empty());
        assert!(index_of_csv("Brand,Model\nA,B\n").is_empty());
        assert!(index_of_csv("").is_empty());
        let mut index = Index::default();
        index.add_json(b"not json");
        index.add_json(br#"{"unrelated": [1, 2]}"#);
        assert!(index.is_empty());
    }

    #[test]
    fn the_usual_columns_are_read_by_place_when_no_header_name_matches() {
        let mut header = vec![String::new(); 13];
        header[0] = "id".into();
        let row = "1,d,Mont loop,t,Foggy,,,,,,,,rides/1.gpx.gz";
        let index = index_of_csv(&format!("{}\n{row}\n", header.join(",")));
        let listed = index.for_file("rides/1.gpx.gz").expect("listed");
        assert_eq!(listed.name.as_deref(), Some("Mont loop"));
        assert_eq!(listed.description.as_deref(), Some("Foggy"));
    }

    mod exports {
        use super::*;
        use crate::testkit::{
            ActivitiesCsvExport, DateForm, DiConnectExport, ExportRide, HeaderLanguage, RideFile,
            gpx_ride,
        };

        const START: i64 = 1_697_876_008;

        fn ride(id: u64, sport: &str, day: i64, distance_m: f64, file: bool) -> ExportRide {
            let start_unix = START + day * 86_400 + 3_600 * (id as i64 % 13);
            ExportRide {
                id,
                name: format!("Ride {id}, the \"long\" one"),
                sport: sport.to_string(),
                start_unix,
                utc_offset_secs: -18_000,
                elapsed_secs: 1_955.0 + id as f64,
                distance_m,
                file: if file {
                    RideFile::Gpx(gpx_ride(start_unix, 1, None))
                } else {
                    RideFile::Manual
                },
            }
        }

        fn rides() -> Vec<ExportRide> {
            vec![
                ride(1, "Run", 0, 4_551.319_824_218_75, true),
                ride(2, "VirtualRide", 1, 31_002.5, true),
                ride(3, "Swim", 2, 1_500.0, true),
                ride(4, "WeightTraining", 3, 0.0, false),
            ]
        }

        /// Scenario: the same rides exported with each header language, each
        /// start form and each display unit.
        ///
        /// Expected behaviour: every row reads to its name, sport label, UTC
        /// start, precise elapsed time and distance in metres, a row with a
        /// file by its file and a row with none by its start.
        #[test]
        fn every_csv_form_reads_to_the_same_figures() {
            let forms = [
                DateForm::MonthFirst,
                DateForm::MonthFirstNarrowSpace,
                DateForm::DayFirst,
                DateForm::Dotted,
            ];
            for header in [HeaderLanguage::English, HeaderLanguage::German] {
                for dates in forms {
                    for miles in [false, true] {
                        let mut export = ActivitiesCsvExport::new(rides())
                            .header(header)
                            .dates(dates);
                        if miles {
                            export = export.miles();
                        }
                        let index = index_of_csv(&export.csv());
                        let case = format!("{header:?} {dates:?} miles {miles}");
                        for ride in rides() {
                            let listed = match ActivitiesCsvExport::file_path(&ride) {
                                Some(path) => index.for_file(&path),
                                None => index.for_start(ride.start_unix),
                            }
                            .unwrap_or_else(|| panic!("{case}: ride {} listed", ride.id));
                            assert_eq!(listed.name.as_ref(), Some(&ride.name), "{case}");
                            let label = listed.sport.as_deref().unwrap_or_default();
                            assert_eq!(label.replace(' ', ""), ride.sport, "{case}");
                            assert_eq!(listed.start_unix, Some(ride.start_unix), "{case}");
                            assert_eq!(listed.elapsed_secs, Some(ride.elapsed_secs), "{case}");
                            assert_eq!(listed.distance_m, Some(ride.distance_m), "{case}");
                        }
                    }
                }
            }
        }

        /// Scenario: a row whose file failed to export, and a header naming
        /// the columns in another order with `Distance` twice.
        ///
        /// Expected behaviour: the failed row is listed by its start alone,
        /// and the reordered header reads its second `Distance` as metres.
        #[test]
        fn a_failed_file_and_a_reordered_header_still_list_their_rides() {
            let failed = ride(9, "Ride", 5, 20_000.0, true);
            let export = ActivitiesCsvExport::new(Vec::new()).broken(failed.clone());
            let index = index_of_csv(&export.csv());
            assert!(index.for_file("#error#").is_none());
            assert_eq!(
                index
                    .for_start(failed.start_unix)
                    .and_then(|l| l.name.clone()),
                Some(failed.name)
            );

            let index = index_of_csv(
                "Filename,Activity Type,Distance,Activity Name,Distance,Activity Date,Elapsed Time\n\
                 a/1.fit,Ride,\"1,234.50\",Loop,1234500.0,\"Oct 21, 2023, 8:13:28 AM\",3600\n",
            );
            let listed = index.for_file("a/1.fit").expect("listed");
            assert_eq!(listed.distance_m, Some(1_234_500.0));
            assert_eq!(listed.sport.as_deref(), Some("Ride"));
            assert_eq!(listed.start_unix, Some(1_697_876_008));
            assert_eq!(listed.elapsed_secs, Some(3_600.0));
        }

        /// Scenario: the same rides as JSON summaries, their type a bare key
        /// and a `typeKey` object.
        ///
        /// Expected behaviour: each reads to its UTC start from milliseconds,
        /// its offset, its elapsed seconds and its metres from centimetres.
        #[test]
        fn summaries_read_their_units_and_both_type_forms() {
            for typed in [false, true] {
                let mut export = DiConnectExport::new(rides());
                if typed {
                    export = export.typed_objects();
                }
                let mut index = Index::default();
                index.add_json(export.summaries().as_bytes());
                for ride in rides() {
                    let listed = index.for_start(ride.start_unix).expect("listed");
                    assert_eq!(listed.name.as_ref(), Some(&ride.name));
                    assert!(listed.sport.is_some(), "typed {typed}");
                    assert_eq!(listed.utc_offset_secs, Some(ride.utc_offset_secs));
                    assert_eq!(listed.elapsed_secs, Some(ride.elapsed_secs));
                    let metres = listed.distance_m.expect("distance");
                    assert!((metres - ride.distance_m).abs() < 1e-6, "{metres}");
                }
            }
        }

        /// Scenario: a ride whose file starts 30 s from its listing, and two
        /// listings 40 s apart around another file.
        ///
        /// Expected behaviour: a lone listing within a minute is the ride; of
        /// two, only the one whose elapsed time agrees is, and with no elapsed
        /// time to tell them apart neither is.
        #[test]
        fn a_start_matches_within_a_minute_only_when_one_listing_can_be_it() {
            let mut index = Index::default();
            index.add_json(
                br#"[{"summarizedActivitiesExport":[
                    {"name":"Alone","startTimeGmt":1700000000000.0},
                    {"name":"Short","startTimeGmt":1700100000000,"elapsedDuration":600000},
                    {"name":"Long","startTimeGmt":1700100040000,"elapsedDuration":3600000}]}]"#,
            );
            let named = |listing: Option<&Listing>| listing.and_then(|l| l.name.clone());
            assert_eq!(named(index.for_start(1_700_000_030)), Some("Alone".into()));
            assert_eq!(named(index.for_start(1_700_000_061)), None);
            assert_eq!(named(index.for_start(1_700_100_020)), None);
            assert_eq!(
                named(index.for_ride(1_700_100_020, Some(3_590.0))),
                Some("Long".into())
            );
            assert_eq!(named(index.for_ride(1_700_100_020, Some(1_800.0))), None);
        }
    }

    #[test]
    fn numbers_read_points_thousands_and_decimal_commas() {
        let cases = [
            ("4.55", Some(4.55)),
            (" 4551.31982421875 ", Some(4_551.319_824_218_75)),
            ("1,500", Some(1_500.0)),
            ("1,234.50", Some(1_234.5)),
            ("4551,3", Some(4_551.3)),
            ("", None),
            ("n/a", None),
        ];
        for (cell, expected) in cases {
            assert_eq!(number(cell), expected, "{cell:?}");
        }
    }

    #[test]
    fn a_json_summary_is_found_under_its_wrappers_by_whole_seconds() {
        let mut index = Index::default();
        index.add_json(
            br#"[{"summarizedActivitiesExport":[{"name":" Hill ","beginTimestamp":1700000123456}]}]"#,
        );
        let listed = index.for_start(1_700_000_123).expect("listed");
        assert_eq!(listed.name.as_deref(), Some("Hill"));
        assert!(index.for_start(1_700_000_184).is_none());
    }
}
