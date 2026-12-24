//! Whole-account exports built in a test from invented rides.
//!
//! Two layouts are built, each as the entries of its archive: an
//! [`ActivitiesCsvExport`], an `activities.csv` index at the root with the ride
//! files under `activities/`, and a [`DiConnectExport`], a `DI_CONNECT` folder
//! holding JSON activity summaries and the ride files in nested
//! `UploadedFiles_*.zip` archives beside files that are not rides. Every number
//! is invented, and no real export is read. Both builders take further entries,
//! so a test can add what its reader needs beside the rides.

use std::io::Write;

/// The bytes of one ride file, in the format they are.
#[derive(Debug, Clone)]
pub enum RideFile {
    Fit(Vec<u8>),
    Gpx(Vec<u8>),
    Tcx(Vec<u8>),
    /// An activity entered by hand, which an export lists and holds no file for.
    Manual,
}

/// One ride an export lists: what its index says, and its file.
#[derive(Debug, Clone)]
pub struct ExportRide {
    /// The activity's number, which names its file.
    pub id: u64,
    pub name: String,
    /// The sport in the engine's words, such as `Ride` or `VirtualRide`. Each
    /// layout writes it in its own form.
    pub sport: String,
    pub start_unix: i64,
    /// Wall clock minus UTC.
    pub utc_offset_secs: i64,
    pub elapsed_secs: f64,
    pub distance_m: f64,
    pub file: RideFile,
}

/// How an `activities.csv` writes a ride's start, which it always gives in UTC.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DateForm {
    /// `Oct 21, 2023, 8:13:28 AM`.
    MonthFirst,
    /// `Oct 21, 2023, 8:13:28\u{202f}AM`, a narrow no-break space before the
    /// meridiem.
    MonthFirstNarrowSpace,
    /// `21 Oct 2023, 08:13:28`.
    DayFirst,
    /// `21.10.2023, 08:13:28`.
    Dotted,
}

/// The language of an `activities.csv` header.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HeaderLanguage {
    English,
    German,
}

/// The 103 column header of an English `activities.csv`, in order. Five names
/// appear twice. A newer layout adds a 104th, [`CSV_TAG_COLUMN`].
pub const CSV_HEADER_EN: &[&str] = &[
    "Activity ID",
    "Activity Date",
    "Activity Name",
    "Activity Type",
    "Activity Description",
    "Elapsed Time",
    "Distance",
    "Max Heart Rate",
    "Relative Effort",
    "Commute",
    "Activity Private Note",
    "Activity Gear",
    "Filename",
    "Athlete Weight",
    "Bike Weight",
    "Elapsed Time",
    "Moving Time",
    "Distance",
    "Max Speed",
    "Average Speed",
    "Elevation Gain",
    "Elevation Loss",
    "Elevation Low",
    "Elevation High",
    "Max Grade",
    "Average Grade",
    "Average Positive Grade",
    "Average Negative Grade",
    "Max Cadence",
    "Average Cadence",
    "Max Heart Rate",
    "Average Heart Rate",
    "Max Watts",
    "Average Watts",
    "Calories",
    "Max Temperature",
    "Average Temperature",
    "Relative Effort",
    "Total Work",
    "Number of Runs",
    "Uphill Time",
    "Downhill Time",
    "Other Time",
    "Perceived Exertion",
    "Type",
    "Start Time",
    "Weighted Average Power",
    "Power Count",
    "Prefer Perceived Exertion",
    "Perceived Relative Effort",
    "Commute",
    "Total Weight Lifted",
    "From Upload",
    "Grade Adjusted Distance",
    "Weather Observation Time",
    "Weather Condition",
    "Weather Temperature",
    "Apparent Temperature",
    "Dewpoint",
    "Humidity",
    "Weather Pressure",
    "Wind Speed",
    "Wind Gust",
    "Wind Bearing",
    "Precipitation Intensity",
    "Sunrise Time",
    "Sunset Time",
    "Moon Phase",
    "Bike",
    "Gear",
    "Precipitation Probability",
    "Precipitation Type",
    "Cloud Cover",
    "Weather Visibility",
    "UV Index",
    "Weather Ozone",
    "Jump Count",
    "Total Grit",
    "Average Flow",
    "Flagged",
    "Average Elapsed Speed",
    "Dirt Distance",
    "Newly Explored Distance",
    "Newly Explored Dirt Distance",
    "Activity Count",
    "Total Steps",
    "Carbon Saved",
    "Pool Length",
    "Training Load",
    "Intensity",
    "Average Grade Adjusted Pace",
    "Timer Time",
    "Total Cycles",
    "Recovery",
    "With Pet",
    "Competition",
    "Long Run",
    "For a Cause",
    "With Kid",
    "Downhill Distance",
    "Total Sets",
    "Total Reps",
    "Media",
];

/// The column a newer layout writes after `Media`.
pub const CSV_TAG_COLUMN: &str = "Tag";

/// The German names of the columns before the second `Distance`, in the same
/// places as the English ones. The rest stay in English, which the reader
/// does not need.
const CSV_HEADER_DE_PREFIX: &[&str] = &[
    "Aktivitäts-ID",
    "Aktivitätsdatum",
    "Name der Aktivität",
    "Aktivitätsart",
    "Beschreibung der Aktivität",
    "Verstrichene Zeit",
    "Distanz",
    "Maximale Herzfrequenz",
    "Relative Leistung",
    "Pendeln",
    "Private Notiz zur Aktivität",
    "Aktivitätsausrüstung",
    "Dateiname",
    "Athletengewicht",
    "Fahrradgewicht",
    "Verstrichene Zeit",
    "Bewegungszeit",
    "Distanz",
];

/// The column of each figure the builder writes, by place in the header.
const COL_ID: usize = 0;
const COL_DATE: usize = 1;
const COL_NAME: usize = 2;
const COL_TYPE: usize = 3;
const COL_DESCRIPTION: usize = 4;
const COL_ELAPSED: usize = 5;
const COL_DISTANCE: usize = 6;
const COL_FILENAME: usize = 12;
const COL_ELAPSED_2: usize = 15;
const COL_MOVING: usize = 16;
const COL_DISTANCE_2: usize = 17;
const COL_MEDIA: usize = 102;

/// An export whose index is an `activities.csv` at its root.
#[derive(Debug, Clone)]
pub struct ActivitiesCsvExport {
    pub rides: Vec<ExportRide>,
    pub dates: DateForm,
    pub header: HeaderLanguage,
    /// The first `Distance` column is in miles rather than kilometres.
    pub miles: bool,
    /// Rows naming a file the export could not include.
    pub broken: Vec<ExportRide>,
    /// The header ends with the `Tag` column, 104 in all.
    pub tagged: bool,
    extra: Vec<(String, Vec<u8>)>,
}

impl ActivitiesCsvExport {
    pub fn new(rides: Vec<ExportRide>) -> Self {
        Self {
            rides,
            dates: DateForm::MonthFirst,
            header: HeaderLanguage::English,
            miles: false,
            broken: Vec::new(),
            tagged: true,
            extra: Vec::new(),
        }
    }

    /// The 103 column layout, which ends at `Media`.
    pub fn untagged(mut self) -> Self {
        self.tagged = false;
        self
    }

    pub fn dates(mut self, dates: DateForm) -> Self {
        self.dates = dates;
        self
    }

    pub fn header(mut self, header: HeaderLanguage) -> Self {
        self.header = header;
        self
    }

    pub fn miles(mut self) -> Self {
        self.miles = true;
        self
    }

    /// A row whose file name the export wrote as `#error#`.
    pub fn broken(mut self, ride: ExportRide) -> Self {
        self.broken.push(ride);
        self
    }

    /// A further entry of the archive, at `path` below its root.
    pub fn entry(mut self, path: &str, bytes: Vec<u8>) -> Self {
        self.extra.push((path.to_string(), bytes));
        self
    }

    /// Where a ride's file sits in the archive, `None` for a manual entry.
    pub fn file_path(ride: &ExportRide) -> Option<String> {
        match &ride.file {
            RideFile::Fit(_) => Some(format!("activities/{}.fit.gz", ride.id)),
            RideFile::Gpx(_) => Some(format!("activities/{}.gpx", ride.id)),
            RideFile::Tcx(_) => Some(format!("activities/{}.tcx.gz", ride.id)),
            RideFile::Manual => None,
        }
    }

    /// The index's text.
    pub fn csv(&self) -> String {
        let mut header: Vec<&str> = match self.header {
            HeaderLanguage::English => CSV_HEADER_EN.to_vec(),
            HeaderLanguage::German => CSV_HEADER_DE_PREFIX
                .iter()
                .chain(&CSV_HEADER_EN[CSV_HEADER_DE_PREFIX.len()..])
                .copied()
                .collect(),
        };
        if self.tagged {
            header.push(CSV_TAG_COLUMN);
        }
        let mut out = header
            .iter()
            .map(|c| csv_cell(c))
            .collect::<Vec<_>>()
            .join(",");
        out.push('\n');
        let rows = self
            .rides
            .iter()
            .map(|r| (r, Self::file_path(r)))
            .chain(self.broken.iter().map(|r| (r, Some("#error#".to_string()))));
        for (ride, file) in rows {
            let mut cells = vec![String::new(); header.len()];
            cells[COL_ID] = (ride.id + 1_000_000).to_string();
            cells[COL_DATE] = csv_date(ride.start_unix, self.dates);
            cells[COL_NAME] = ride.name.clone();
            cells[COL_TYPE] = display_label(&ride.sport);
            cells[COL_DESCRIPTION] = String::new();
            cells[COL_ELAPSED] = format!("{}", ride.elapsed_secs.round() as i64);
            cells[COL_DISTANCE] = display_distance(ride, self.miles);
            cells[COL_FILENAME] = file.unwrap_or_default();
            cells[COL_ELAPSED_2] = format!("{:.1}", ride.elapsed_secs);
            cells[COL_MOVING] = format!("{:.1}", ride.elapsed_secs * 0.9);
            cells[COL_DISTANCE_2] = format!("{}", ride.distance_m);
            cells[COL_MEDIA] = String::new();
            out.push_str(
                &cells
                    .iter()
                    .map(|c| csv_cell(c))
                    .collect::<Vec<_>>()
                    .join(","),
            );
            out.push('\n');
        }
        out
    }

    /// Every entry of the archive, by path below its root.
    pub fn entries(&self) -> Vec<(String, Vec<u8>)> {
        let mut entries = vec![("activities.csv".to_string(), self.csv().into_bytes())];
        entries.push((
            "profile.csv".to_string(),
            b"Athlete ID,Email Address,First Name\n1,athlete@example.com,Sam\n".to_vec(),
        ));
        entries.push((
            "bikes.csv".to_string(),
            b"Bike Name,Bike Brand,Bike Model\nRoad,Acme,One\n".to_vec(),
        ));
        for ride in &self.rides {
            let Some(path) = Self::file_path(ride) else {
                continue;
            };
            let bytes = match &ride.file {
                RideFile::Fit(bytes) => gzip(bytes),
                RideFile::Gpx(bytes) => bytes.clone(),
                RideFile::Tcx(bytes) => gzip(&with_leading_whitespace(bytes)),
                RideFile::Manual => continue,
            };
            entries.push((path, bytes));
        }
        entries.push((
            "media/1.jpg".to_string(),
            vec![0xFF, 0xD8, 0xFF, 0xE0, 0, 0],
        ));
        entries.extend(self.extra.iter().cloned());
        entries
    }

    /// The export as one zip.
    pub fn zip(&self) -> Vec<u8> {
        zip_of(&self.entries())
    }
}

/// An export holding a `DI_CONNECT` folder: JSON activity summaries paged
/// across several files, the ride files inside nested `UploadedFiles_*.zip`
/// archives among files that are not rides and repeated uploads of the same
/// ride, and archives beside them that hold no rides at all.
#[derive(Debug, Clone)]
pub struct DiConnectExport {
    pub rides: Vec<ExportRide>,
    /// The FIT file types of files beside the rides that are not activities,
    /// such as 32 for monitoring, 49 for sleep and 68 for heart rate
    /// variability.
    pub not_rides: Vec<u8>,
    /// How many ride files each nested archive holds.
    pub per_part: usize,
    /// Summaries carry the activity type as `{"typeKey": ...}` rather than a
    /// bare string.
    pub typed_objects: bool,
    /// How many summaries each summaries file holds.
    pub page_size: usize,
    /// Each FIT ride is uploaded a second time, in a later archive.
    pub repeat_uploads: bool,
    extra: Vec<(String, Vec<u8>)>,
}

/// The folder the nested ride archives sit in.
const UPLOADED_FILES: &str = "DI_CONNECT/DI-Connect-Uploaded-Files";

/// The folder the activity summaries sit in.
pub const FITNESS: &str = "DI_CONNECT/DI-Connect-Fitness";

/// The nested ride archives a group of upload parts holds before the next
/// group's numbering starts.
const PARTS_PER_GROUP: usize = 2;

impl DiConnectExport {
    pub fn new(rides: Vec<ExportRide>) -> Self {
        Self {
            rides,
            not_rides: vec![32, 49, 68],
            per_part: 2,
            typed_objects: false,
            page_size: 1500,
            repeat_uploads: true,
            extra: Vec::new(),
        }
    }

    pub fn page_size(mut self, page_size: usize) -> Self {
        self.page_size = page_size.max(1);
        self
    }

    pub fn typed_objects(mut self) -> Self {
        self.typed_objects = true;
        self
    }

    pub fn per_part(mut self, per_part: usize) -> Self {
        self.per_part = per_part.max(1);
        self
    }

    /// A further entry of the export, at `path` below its root, such as a
    /// wellness file under `DI_CONNECT/DI-Connect-Wellness/`.
    pub fn entry(mut self, path: &str, bytes: Vec<u8>) -> Self {
        self.extra.push((path.to_string(), bytes));
        self
    }

    /// The summaries files by path, each holding [`DiConnectExport::page_size`]
    /// of them and named by the number of its first, counted from one.
    pub fn summary_files(&self) -> Vec<(String, Vec<u8>)> {
        let all = self.summary_values();
        let pages: Vec<&[serde_json::Value]> = if all.is_empty() {
            vec![&[]]
        } else {
            all.chunks(self.page_size).collect()
        };
        pages
            .into_iter()
            .enumerate()
            .map(|(n, page)| {
                (
                    format!(
                        "{FITNESS}/athlete@example.com_{}_summarizedActivities.json",
                        n * self.page_size + 1
                    ),
                    serde_json::json!([{ "summarizedActivitiesExport": page }])
                        .to_string()
                        .into_bytes(),
                )
            })
            .collect()
    }

    /// Every summary in one file's text, its figures in the units the layout
    /// writes: milliseconds since the epoch and of duration, centimetres of
    /// distance. The first summary has no `beginTimestamp`.
    pub fn summaries(&self) -> String {
        serde_json::json!([{ "summarizedActivitiesExport": self.summary_values() }]).to_string()
    }

    fn summary_values(&self) -> Vec<serde_json::Value> {
        self.rides
            .iter()
            .enumerate()
            .map(|(n, ride)| {
                let start_ms = ride.start_unix as f64 * 1000.0;
                let key = type_key(&ride.sport);
                let activity_type = if self.typed_objects {
                    serde_json::json!({ "typeKey": key })
                } else {
                    serde_json::Value::from(key)
                };
                let mut summary = serde_json::json!({
                    "activityId": ride.id + 9_000_000,
                    "name": ride.name,
                    "activityType": activity_type,
                    "sportType": ride.sport.to_uppercase(),
                    "startTimeGmt": start_ms,
                    "startTimeLocal": start_ms + ride.utc_offset_secs as f64 * 1000.0,
                    "duration": ride.elapsed_secs * 900.0,
                    "elapsedDuration": ride.elapsed_secs * 1000.0,
                    "distance": ride.distance_m * 100.0,
                    "elevationGain": 12_300.0,
                    "avgSpeed": ride.distance_m / ride.elapsed_secs / 10.0,
                });
                if n > 0 {
                    summary["beginTimestamp"] = serde_json::Value::from(ride.start_unix * 1000);
                }
                summary
            })
            .collect()
    }

    /// A ride file's name inside its nested archive, `None` for a manual entry.
    fn file_name(ride: &ExportRide) -> Option<String> {
        let ext = match &ride.file {
            RideFile::Fit(_) => "fit",
            RideFile::Gpx(_) => "gpx",
            RideFile::Tcx(_) => "txt",
            RideFile::Manual => return None,
        };
        Some(format!("athlete@example.com_{}.{ext}", ride.id + 5_000_000))
    }

    /// The nested archives of ride files, by path below the export's root:
    /// `UploadedFiles_0-_Part1.zip` and on, a group of parts at a time, each
    /// group numbered from the count of files before it.
    pub fn uploaded_parts(&self) -> Vec<(String, Vec<u8>)> {
        let mut files: Vec<(String, Vec<u8>)> = Vec::new();
        for ride in &self.rides {
            let Some(name) = Self::file_name(ride) else {
                continue;
            };
            let bytes = match &ride.file {
                RideFile::Fit(bytes) | RideFile::Gpx(bytes) => bytes.clone(),
                RideFile::Tcx(bytes) => with_leading_whitespace(bytes),
                RideFile::Manual => continue,
            };
            files.push((name, bytes));
        }
        for (n, kind) in self.not_rides.iter().enumerate() {
            files.push((
                format!("athlete@example.com_{}.fit", 7_000_000 + n),
                not_activity_fit(*kind),
            ));
        }
        if self.repeat_uploads {
            for ride in &self.rides {
                if let RideFile::Fit(bytes) = &ride.file {
                    let name = format!("athlete@example.com_{}.fit", ride.id + 6_000_000);
                    files.push((name, bytes.clone()));
                }
            }
        }
        files
            .chunks(self.per_part)
            .enumerate()
            .map(|(n, chunk)| {
                let group = n / PARTS_PER_GROUP;
                (
                    format!(
                        "{UPLOADED_FILES}/UploadedFiles_{}-_Part{}.zip",
                        group * PARTS_PER_GROUP * self.per_part,
                        n % PARTS_PER_GROUP + 1
                    ),
                    zip_of(chunk),
                )
            })
            .collect()
    }

    /// The archives beside the rides that hold none: heart recordings, device
    /// backups and training backups.
    pub fn backup_archives() -> Vec<(String, Vec<u8>)> {
        let ecg = zip_of(&[
            (
                "ecg_1.csv".to_string(),
                b"Sample Rate,Lead
512,I
0.01
0.02
"
                .to_vec(),
            ),
            (
                "ecg_1.pdf".to_string(),
                b"%PDF-1.4
%%EOF
"
                .to_vec(),
            ),
        ]);
        let device = zip_of(&[
            ("Settings.fit".to_string(), not_activity_fit(2)),
            ("device.bin".to_string(), vec![0x5A; 64]),
        ]);
        let lha = zip_of(&[("lha.bin".to_string(), vec![0xA5; 64])]);
        let training = zip_of(&[(
            "trainingPlan.json".to_string(),
            br#"[{"planId":1,"weeks":[]}]"#.to_vec(),
        )]);
        vec![
            (
                "DI_CONNECT/DI-Connect-Health-Uploaded-Files/Health_UploadedFiles_ECG_0.zip"
                    .to_string(),
                ecg,
            ),
            (
                "DI_CONNECT/DI-Connect-Device/device-backups-files_Part1.zip".to_string(),
                device,
            ),
            (
                "DI_CONNECT/DI-Connect-Metrics/athlete@example.com_LhaBackup_Part1.zip".to_string(),
                lha,
            ),
            (
                format!("{FITNESS}/athlete@example.com_PrimaryTrainingBackup_Part1.zip"),
                training,
            ),
        ]
    }

    /// Every entry of the export, by path below its root.
    pub fn entries(&self) -> Vec<(String, Vec<u8>)> {
        let mut entries = vec![
            (
                "DI_CONNECT/DI-Connect-User/user_profile.json".to_string(),
                br#"{"userName":"athlete"}"#.to_vec(),
            ),
            (
                format!("{FITNESS}/athlete@example.com_gear.json"),
                br#"[{"gearDTOS":[]}]"#.to_vec(),
            ),
        ];
        entries.extend(self.summary_files());
        entries.extend(self.uploaded_parts());
        entries.extend(Self::backup_archives());
        entries.extend(self.extra.iter().cloned());
        entries
    }

    /// The export as one outer zip, named as the download names it.
    pub fn zip(&self) -> (String, Vec<u8>) {
        (
            "0a1b2c3d-0000-4000-8000-000000000000_1.zip".to_string(),
            zip_of(&self.entries()),
        )
    }

    /// The export as two outer zips: the summaries and everything else in the
    /// first, the nested ride archives in the second.
    pub fn split_zips(&self) -> Vec<(String, Vec<u8>)> {
        let (rides, rest): (Vec<_>, Vec<_>) = self
            .entries()
            .into_iter()
            .partition(|(path, _)| path.starts_with(UPLOADED_FILES));
        vec![
            (
                "0a1b2c3d-0000-4000-8000-000000000000_1.zip".to_string(),
                zip_of(&rest),
            ),
            (
                "0a1b2c3d-0000-4000-8000-000000000000_2.zip".to_string(),
                zip_of(&rides),
            ),
        ]
    }
}

/// A zip of `(path, bytes)` entries, deflated.
pub fn zip_of(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, bytes) in entries {
        writer
            .start_file(name.as_str(), zip::write::SimpleFileOptions::default())
            .expect("start a zip entry");
        writer.write_all(bytes).expect("write a zip entry");
    }
    writer.finish().expect("close the zip").into_inner()
}

pub fn gzip(bytes: &[u8]) -> Vec<u8> {
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(bytes).expect("gzip");
    encoder.finish().expect("gzip")
}

/// A GPX track of `minutes` with a point every ten seconds moving north, and
/// the track type given, if any.
pub fn gpx_ride(start_unix: i64, minutes: i64, track_type: Option<&str>) -> Vec<u8> {
    let mut points = String::new();
    for step in 0..=minutes * 6 {
        let lat = 45.0 + step as f64 * 0.0003;
        points.push_str(&format!(
            "<trkpt lat=\"{lat:.6}\" lon=\"7.000000\"><ele>400</ele><time>{}</time></trkpt>\n",
            iso(start_unix + step * 10)
        ));
    }
    let kind = track_type.map_or(String::new(), |t| format!("<type>{t}</type>"));
    format!(
        "<?xml version=\"1.0\"?>\n<gpx version=\"1.1\" creator=\"test\" \
         xmlns=\"http://www.topografix.com/GPX/1/1\">\n<trk>{kind}<trkseg>\n{points}</trkseg></trk>\n</gpx>\n"
    )
    .into_bytes()
}

/// A TCX activity of `minutes` with a trackpoint every ten seconds, under the
/// `Sport` attribute given.
pub fn tcx_ride(start_unix: i64, minutes: i64, sport: &str) -> Vec<u8> {
    let mut points = String::new();
    for step in 0..=minutes * 6 {
        let lat = 46.0 + step as f64 * 0.0003;
        points.push_str(&format!(
            "<Trackpoint><Time>{}</Time><Position><LatitudeDegrees>{lat:.6}</LatitudeDegrees>\
             <LongitudeDegrees>7.000000</LongitudeDegrees></Position></Trackpoint>\n",
            iso(start_unix + step * 10)
        ));
    }
    format!(
        "<?xml version=\"1.0\"?>\n<TrainingCenterDatabase \
         xmlns=\"http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2\">\n\
         <Activities><Activity Sport=\"{sport}\"><Lap><Track>\n{points}</Track></Lap></Activity></Activities>\n\
         </TrainingCenterDatabase>\n"
    )
    .into_bytes()
}

/// A FIT file whose `file_id` names `file_type` and which holds nothing else:
/// a monitoring, sleep or metrics file as a watch writes beside its rides.
pub fn not_activity_fit(file_type: u8) -> Vec<u8> {
    fit_of(file_type, &[])
}

/// Seconds since the FIT epoch, 1989-12-31T00:00:00Z, of a Unix time.
pub fn fit_time(unix: i64) -> u64 {
    u64::try_from(unix - 631_065_600).expect("a time after the FIT epoch")
}

/// One field of a message [`fit_of`] writes: its number, its size in bytes
/// (1, 2 or 4) and its value as the unsigned integer the file stores, scale
/// applied.
#[derive(Debug, Clone, Copy)]
pub struct FitField {
    pub number: u8,
    pub size: u8,
    pub value: u64,
}

impl FitField {
    pub fn u8(number: u8, value: u64) -> Self {
        Self {
            number,
            size: 1,
            value,
        }
    }
    pub fn u16(number: u8, value: u64) -> Self {
        Self {
            number,
            size: 2,
            value,
        }
    }
    pub fn u32(number: u8, value: u64) -> Self {
        Self {
            number,
            size: 4,
            value,
        }
    }
    /// The `timestamp` field every message numbers 253, at a Unix time.
    pub fn timestamp(unix: i64) -> Self {
        Self::u32(253, fit_time(unix))
    }
}

/// One message [`fit_of`] writes: its global number and fields, under a
/// definition of its own in local slot 0.
#[derive(Debug, Clone)]
pub struct FitMessage {
    pub global: u16,
    pub fields: Vec<FitField>,
}

impl FitMessage {
    pub fn new(global: u16, fields: Vec<FitField>) -> Self {
        Self { global, fields }
    }
}

/// A little-endian FIT file of `file_type` holding `messages` after its
/// `file_id`, each under its own definition.
pub fn fit_of(file_type: u8, messages: &[FitMessage]) -> Vec<u8> {
    let mut data = vec![0x40, 0, 0, 0, 0, 1, 0, 1, 0x00];
    data.extend_from_slice(&[0x00, file_type]);
    for message in messages {
        data.extend_from_slice(&[0x40, 0, 0]);
        data.extend_from_slice(&message.global.to_le_bytes());
        data.push(u8::try_from(message.fields.len()).expect("under 256 fields"));
        for field in &message.fields {
            let base_type = match field.size {
                1 => 0x02,
                2 => 0x84,
                4 => 0x86,
                other => panic!("no FIT base type of {other} bytes"),
            };
            data.extend_from_slice(&[field.number, field.size, base_type]);
        }
        data.push(0x00);
        for field in &message.fields {
            data.extend_from_slice(&field.value.to_le_bytes()[..usize::from(field.size)]);
        }
    }
    fit_wrap(&data)
}

/// `data`, a run of FIT messages, behind a 14-byte header and before the
/// file's CRC.
pub fn fit_wrap(data: &[u8]) -> Vec<u8> {
    let mut out = vec![14, 0x20];
    out.extend_from_slice(&2132u16.to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(b".FIT");
    let header_crc = fit_crc(&out);
    out.extend_from_slice(&header_crc.to_le_bytes());
    out.extend_from_slice(data);
    let crc = fit_crc(&out);
    out.extend_from_slice(&crc.to_le_bytes());
    out
}

/// The serial number `personal_fit` writes in its file id and device info.
pub const PERSONAL_FIT_SERIAL: u32 = 3_912_345_678;

/// A short ride as a watch writes it, with the messages that describe the athlete and the
/// watch: a user profile, zones, a serial number and an ANT sensor number beside the records.
pub fn personal_fit() -> Vec<u8> {
    fn define(data: &mut Vec<u8>, local: u8, global: u16, fields: &[(u8, u8, u8)]) {
        data.extend([0x40 | local, 0, 0]);
        data.extend(global.to_le_bytes());
        data.push(fields.len() as u8);
        for &(number, size, base) in fields {
            data.extend([number, size, base]);
        }
    }
    let mut data = Vec::new();
    // file_id: type, manufacturer, product, serial_number
    define(
        &mut data,
        0,
        0,
        &[(0, 1, 0x00), (1, 2, 0x84), (2, 2, 0x84), (3, 4, 0x8C)],
    );
    data.push(0x00);
    data.extend([4]);
    data.extend(1u16.to_le_bytes());
    data.extend(3_000u16.to_le_bytes());
    data.extend(PERSONAL_FIT_SERIAL.to_le_bytes());
    // user_profile: weight, gender, age, resting_heart_rate
    define(
        &mut data,
        1,
        3,
        &[(4, 1, 0x00), (1, 1, 0x00), (2, 1, 0x02), (8, 1, 0x02)],
    );
    data.extend([0x01, 1, 0, 41, 52]);
    // zones_target: max_heart_rate, threshold_heart_rate, functional_threshold_power
    define(&mut data, 2, 7, &[(1, 1, 0x02), (2, 1, 0x02), (3, 2, 0x84)]);
    data.extend([0x02, 188, 171]);
    data.extend(262u16.to_le_bytes());
    // device_info: timestamp, serial_number, ant_device_number, manufacturer
    define(
        &mut data,
        3,
        23,
        &[(253, 4, 0x86), (3, 4, 0x8C), (21, 2, 0x8B), (2, 2, 0x84)],
    );
    data.push(0x03);
    data.extend(1_000_000_000u32.to_le_bytes());
    data.extend(PERSONAL_FIT_SERIAL.to_le_bytes());
    data.extend(48_211u16.to_le_bytes());
    data.extend(1u16.to_le_bytes());
    // record: timestamp, heart_rate, power
    define(
        &mut data,
        4,
        20,
        &[(253, 4, 0x86), (3, 1, 0x02), (7, 2, 0x84)],
    );
    for second in 0..4u32 {
        data.push(0x04);
        data.extend((1_000_000_000 + second).to_le_bytes());
        data.push(140 + second as u8);
        data.extend((200 + second as u16).to_le_bytes());
    }
    // lap and session: timestamp, start_time, total_elapsed_time
    for (local, global) in [(5u8, 19u16), (6, 18)] {
        define(
            &mut data,
            local,
            global,
            &[(253, 4, 0x86), (2, 4, 0x86), (7, 4, 0x86)],
        );
        data.push(local);
        data.extend(1_000_000_003u32.to_le_bytes());
        data.extend(1_000_000_000u32.to_le_bytes());
        data.extend(3_000u32.to_le_bytes());
    }
    let mut out = vec![14, 0x20];
    out.extend_from_slice(&2132u16.to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(b".FIT");
    let header_crc = fit_crc(&out);
    out.extend_from_slice(&header_crc.to_le_bytes());
    out.extend_from_slice(&data);
    let crc = fit_crc(&out);
    out.extend_from_slice(&crc.to_le_bytes());
    out
}

/// A FIT file of one definition for global message `message` with `fields`
/// one-byte fields numbered from 0, then `messages` data messages of zeros.
pub fn wide_fit(message: u16, fields: u8, messages: usize) -> Vec<u8> {
    let mut data = vec![0x40, 0, 0];
    data.extend_from_slice(&message.to_le_bytes());
    data.push(fields);
    for number in 0..fields {
        data.extend_from_slice(&[number, 1, 0x02]);
    }
    for _ in 0..messages {
        data.push(0x00);
        data.resize(data.len() + usize::from(fields), 0);
    }
    let mut out = vec![14, 0x20];
    out.extend_from_slice(&2132u16.to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(b".FIT");
    let header_crc = fit_crc(&out);
    out.extend_from_slice(&header_crc.to_le_bytes());
    out.extend_from_slice(&data);
    let crc = fit_crc(&out);
    out.extend_from_slice(&crc.to_le_bytes());
    out
}

/// A FIT file that opens with a definition and a data message of global
/// `leading` before its `file_id` naming `file_type`, as a watch writes its
/// monitoring and metrics files: 105 and 324 are the leads seen. It holds no
/// session and no record.
pub fn led_fit(leading: u16, file_type: u8) -> Vec<u8> {
    let mut data = vec![0x40, 0, 0];
    data.extend_from_slice(&leading.to_le_bytes());
    data.extend_from_slice(&[1, 0, 1, 0x02]);
    data.extend_from_slice(&[0x00, 7]);
    data.extend_from_slice(&[0x41, 0, 0, 0, 0, 1, 0, 1, 0x00]);
    data.extend_from_slice(&[0x01, file_type]);
    fit_wrap(&data)
}

/// The FIT CRC-16 of `bytes`.
fn fit_crc(bytes: &[u8]) -> u16 {
    const TABLE: [u16; 16] = [
        0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800,
        0xB401, 0x5000, 0x9C01, 0x8801, 0x4400,
    ];
    let mut crc = 0u16;
    for byte in bytes {
        let mut tmp = TABLE[usize::from(crc & 0xF)];
        crc = (crc >> 4) & 0x0FFF;
        crc = crc ^ tmp ^ TABLE[usize::from(byte & 0xF)];
        tmp = TABLE[usize::from(crc & 0xF)];
        crc = (crc >> 4) & 0x0FFF;
        crc = crc ^ tmp ^ TABLE[usize::from((byte >> 4) & 0xF)];
    }
    crc
}

fn iso(unix: i64) -> String {
    chrono::DateTime::from_timestamp(unix, 0)
        .expect("a start in range")
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}

/// The spaces and line breaks some exports write before a TCX's declaration.
fn with_leading_whitespace(bytes: &[u8]) -> Vec<u8> {
    let mut out = b"   \n  ".to_vec();
    out.extend_from_slice(bytes);
    out
}

fn csv_cell(text: &str) -> String {
    if text.contains([',', '"', '\n']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text.to_string()
    }
}

fn csv_date(start_unix: i64, form: DateForm) -> String {
    let at = chrono::DateTime::from_timestamp(start_unix, 0).expect("a start in range");
    match form {
        DateForm::MonthFirst => at.format("%b %-d, %Y, %-I:%M:%S %p").to_string(),
        DateForm::MonthFirstNarrowSpace => at.format("%b %-d, %Y, %-I:%M:%S\u{202f}%p").to_string(),
        DateForm::DayFirst => at.format("%d %b %Y, %H:%M:%S").to_string(),
        DateForm::Dotted => at.format("%d.%m.%Y, %H:%M:%S").to_string(),
    }
}

/// The first `Distance` column: kilometres or miles with two places, and
/// metres with a thousands separator for a swim.
fn display_distance(ride: &ExportRide, miles: bool) -> String {
    if ride.sport.contains("Swim") {
        let metres = ride.distance_m.round() as i64;
        return if metres >= 1000 {
            format!("{},{:03}", metres / 1000, metres % 1000)
        } else {
            metres.to_string()
        };
    }
    let value = if miles {
        ride.distance_m / 1609.344
    } else {
        ride.distance_m / 1000.0
    };
    format!("{value:.2}")
}

/// A sport as the CSV layout labels it: the engine's words spaced apart, but
/// for the few the layout words differently.
fn display_label(sport: &str) -> String {
    if sport == "RockClimbing" {
        return "Rock Climb".to_string();
    }
    let mut out = String::new();
    for (i, c) in sport.chars().enumerate() {
        if i > 0 && c.is_ascii_uppercase() {
            out.push(' ');
        }
        out.push(c);
    }
    out
}

/// A sport as the summaries layout keys it.
fn type_key(sport: &str) -> String {
    match sport {
        "Ride" => "cycling".to_string(),
        "Run" => "running".to_string(),
        "TrailRun" => "trail_running".to_string(),
        "Walk" => "walking".to_string(),
        "Hike" => "hiking".to_string(),
        "Swim" => "lap_swimming".to_string(),
        "MountainBikeRide" => "mountain_biking".to_string(),
        "VirtualRide" => "virtual_ride".to_string(),
        "OpenWaterSwim" => "open_water_swimming".to_string(),
        "Snowboard" => "resort_snowboarding".to_string(),
        "AlpineSki" => "resort_skiing".to_string(),
        "WeightTraining" => "strength_training".to_string(),
        "RockClimbing" => "rock_climbing".to_string(),
        other => display_label(other).to_lowercase().replace(' ', "_"),
    }
}
