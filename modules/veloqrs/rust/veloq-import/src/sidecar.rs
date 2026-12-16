//! The names an export's index files give its rides.
//!
//! A bulk export lists its activity files in an index beside them: a CSV with
//! one row per activity, naming the activity, its description and the file that
//! holds it, or JSON summaries naming each activity by its start. The shapes are
//! told by their columns and keys, never by the product that wrote them, and an
//! index of any other shape is passed over, never an error.
//!
//! A CSV row joins to a file on its file name column, never on the activity id,
//! since the numbers in the file names are not the ids. A JSON summary has no
//! file name to join on, so it joins to the ride that starts when it says.

use crate::walk::{self, WalkError};
use std::collections::HashMap;
use std::path::Path;

/// The most index files read from one collection, so a folder of thousands of
/// CSVs is not read whole.
const MAX_INDEX_FILES: usize = 64;

/// What an index says of one ride.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Listing {
    pub name: Option<String>,
    pub description: Option<String>,
}

impl Listing {
    fn is_empty(&self) -> bool {
        self.name.is_none() && self.description.is_none()
    }
}

/// The names a collection's index files give its rides, by file and by start.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Index {
    files: HashMap<String, Listing>,
    starts: HashMap<i64, Listing>,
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
    let mut read = 0;
    let walked = walk::walk_indexes(root, &mut |name, bytes| {
        if read >= MAX_INDEX_FILES {
            return;
        }
        read += 1;
        if name.to_ascii_lowercase().ends_with(".csv") {
            index.add_csv(bytes);
        } else {
            index.add_json(bytes);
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

    /// What the index lists for the ride starting at `start_unix`.
    pub fn for_start(&self, start_unix: i64) -> Option<&Listing> {
        self.starts.get(&start_unix)
    }

    fn add_csv(&mut self, bytes: &[u8]) {
        let text = String::from_utf8_lossy(bytes);
        let rows = csv_rows(text.trim_start_matches('\u{feff}'));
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
            let Some(file) = cell(columns.file).filter(|f| f != "#error#") else {
                continue;
            };
            let listing = Listing {
                name: cell(columns.name),
                description: columns.description.and_then(cell),
            };
            if !listing.is_empty() {
                self.files.entry(file_key(&file)).or_insert(listing);
            }
        }
    }

    fn add_json(&mut self, bytes: &[u8]) {
        if let Ok(value) = serde_json::from_slice::<serde_json::Value>(bytes) {
            self.collect_summaries(&value, 0);
        }
    }

    /// Every object holding a name and a start in epoch milliseconds, found
    /// under the arrays and objects around them.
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
                let start = fields
                    .get("beginTimestamp")
                    .and_then(serde_json::Value::as_i64);
                let text = |key: &str| {
                    fields
                        .get(key)
                        .and_then(serde_json::Value::as_str)
                        .map(str::trim)
                        .filter(|t| !t.is_empty())
                        .map(str::to_string)
                };
                if let Some(start) = start {
                    let listing = Listing {
                        name: text("name"),
                        description: text("description"),
                    };
                    if !listing.is_empty() {
                        self.starts.entry(start / 1_000).or_insert(listing);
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
}

/// The columns' places in a header whose names the account's language gave no
/// match for: the layout the platform exports in every language.
const POSITIONAL: Columns = Columns {
    name: 2,
    description: Some(4),
    file: 12,
};

impl Columns {
    /// The columns by their header names, else by their usual places when the
    /// rows' file column holds file names.
    fn of(header: &[String], data: &[Vec<String>]) -> Option<Self> {
        let find = |names: &[&str]| {
            header.iter().position(|cell| {
                let cell = cell.trim().to_lowercase();
                names.contains(&cell.as_str())
            })
        };
        if let (Some(name), Some(file)) = (find(NAME_HEADERS), find(FILE_HEADERS)) {
            return Some(Self {
                name,
                description: find(DESCRIPTION_HEADERS),
                file,
            });
        }
        let files_at_file_column = header.len() > POSITIONAL.file
            && data.iter().any(|row| {
                row.get(POSITIONAL.file)
                    .is_some_and(|cell| names_a_ride_file(cell))
            });
        files_at_file_column.then_some(POSITIONAL)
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
            ',' => row.push(std::mem::take(&mut field)),
            '\r' => {}
            '\n' => {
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
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn a_json_summary_is_found_under_its_wrappers_by_whole_seconds() {
        let mut index = Index::default();
        index.add_json(
            br#"[{"summarizedActivitiesExport":[{"name":" Hill ","beginTimestamp":1700000123456}]}]"#,
        );
        let listed = index.for_start(1_700_000_123).expect("listed");
        assert_eq!(listed.name.as_deref(), Some("Hill"));
        assert!(index.for_start(1_700_000_124).is_none());
    }
}
