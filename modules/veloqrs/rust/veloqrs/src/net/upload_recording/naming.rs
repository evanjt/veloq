//! What an upload is called upstream, and how a landed one is matched back to its ride.

use super::*;

pub(super) fn file_upload_name(ride: &FfiRecordingEntry) -> String {
    format!("{}.fit", ride.id)
}

/// Where the bytes an upload sends come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Bytes {
    /// The recording's own file.
    File,
    /// The ride's kept original, staged into the file the row names.
    Original,
    /// The manual entry's body, which has no file.
    Manual,
}

/// What a ride is sent as, resolved once per upload: the recording's file when
/// a recording names the ride and its file is there, else the ride's original,
/// else its manual entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Resolution {
    pub(crate) bytes: Bytes,
    /// Whether a recording names the ride, so the athlete named it and wrote
    /// its notes. A ride no recording names carries only its original's own
    /// name and device.
    pub(super) recorded: bool,
}

impl Resolution {
    pub(crate) fn resolve(manual: bool, recorded: bool, file_on_disk: bool) -> Self {
        let bytes = if manual {
            Bytes::Manual
        } else if recorded && file_on_disk {
            Bytes::File
        } else {
            Bytes::Original
        };
        Self { bytes, recorded }
    }

    /// Resolve `ride` against the recordings the library holds.
    pub(super) fn of(install: u64, ride: &FfiRecordingEntry) -> Self {
        let recorded = under(install, |e| {
            e.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM recordings WHERE id = ?1)",
                [&ride.id],
                |row| row.get::<_, bool>(0),
            )
            .unwrap_or(true)
        })
        .unwrap_or(true);
        Self::resolve(ride.kind == "manual", recorded, fit_on_disk(ride))
    }

    /// The bytes are written from the ride's original before they are sent.
    pub(crate) fn is_staged_from_original(&self) -> bool {
        self.bytes == Bytes::Original
    }

    /// The upload carries the name the athlete gave the ride.
    pub(crate) fn names_upload(&self) -> bool {
        self.recorded
    }
}

/// The Garmin id of the live Garmin holder of `key`, for a ride no recording
/// names. Such an upload is sent under that id and its file is the one Garmin
/// kept, so the Garmin file is the only file of the ride it may send or delete.
/// `None` for a recorded ride and for one no live Garmin holder names.
pub(super) fn garmin_upload_id(install: u64, key: &str, resolution: &Resolution) -> Option<i64> {
    if resolution.names_upload() {
        return None;
    }
    under(install, |e| {
        crate::persistence::ride_sources::garmin_id_of(&e.db, key)
    })
    .flatten()
}

/// The external id the ride is uploaded under, which is how a look for it and
/// intervals.icu's own import tell it apart. A ride no recording names carries
/// the Garmin id its live Garmin holder names, in the form the import links
/// on, whatever key its row carries; every other ride carries its id.
pub(super) fn external_id_of(
    install: u64,
    ride: &FfiRecordingEntry,
    resolution: &Resolution,
) -> String {
    match garmin_upload_id(install, &ride.id, resolution) {
        Some(garmin_id) => format!("garmin:{garmin_id}"),
        None => ride.id.clone(),
    }
}

/// The name the upload carries, none when the athlete named nothing: the
/// original's own name stays on the file.
pub(super) fn upload_name_of(ride: &FfiRecordingEntry, resolution: &Resolution) -> Option<String> {
    resolution.names_upload().then(|| ride.name.clone())
}

/// The device the file was recorded on, read from an original nobody named.
pub(super) fn device_name_of(ride: &FfiRecordingEntry, resolution: &Resolution) -> Option<String> {
    if resolution.names_upload() {
        return None;
    }
    let bytes = std::fs::read(&ride.fit_path).ok()?;
    crate::fit::parse_fit_activity(&bytes).ok()?.device
}

/// The activity among `listed` that an earlier attempt at the ride created.
///
/// Every upload carries the ride's id as its external id, and the server may
/// keep it as sent or as the file's name, so either form is the ride. A manual
/// entry whose activity came back with no external id at all is matched on
/// its start and type instead, which an activity from any other source cannot
/// meet: those carry an external id of their own.
pub(super) fn landed_match(
    ride_id: &str,
    manual: Option<&ManualEntry>,
    listed: &[ListedUpload],
) -> Option<String> {
    let file_name = format!("{ride_id}.fit");
    let by_external_id = listed.iter().find(|a| {
        a.external_ref
            .as_deref()
            .is_some_and(|ext| ext == ride_id || ext == file_name)
    });
    let by_start_and_type = || {
        let body = manual?;
        listed.iter().find(|a| {
            a.external_ref.as_deref().is_none_or(str::is_empty)
                && a.sport.as_deref() == Some(body.sport.as_str())
                && a.start_local
                    .as_deref()
                    .is_some_and(|start| same_second(start, &body.start_local))
        })
    };
    by_external_id
        .or_else(by_start_and_type)
        .map(|a| a.upstream_ref.clone())
}

/// Whether two local start times name the same second, whatever either adds
/// after it.
pub(super) fn same_second(a: &str, b: &str) -> bool {
    const SECOND: usize = "YYYY-MM-DDTHH:MM:SS".len();
    a.get(..SECOND)
        .is_some_and(|second| b.get(..SECOND) == Some(second))
}

/// The local dates to list activities between when looking for a ride's
/// activity: the day it started, by its own local start when it has one, and a
/// day either side, which covers any offset between the device's clock and the
/// local time the server files the activity under.
pub(super) fn search_window(
    ride: &FfiRecordingEntry,
    manual: Option<&ManualEntry>,
) -> (String, String) {
    let day = manual
        .and_then(|body| body.start_local.get(..10))
        .and_then(|date| chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").ok())
        .or_else(|| {
            chrono::DateTime::from_timestamp_millis(ride.start_time as i64)
                .map(|start| start.date_naive())
        })
        .unwrap_or_default();
    let day_off = |days: i64| {
        (day + chrono::TimeDelta::days(days))
            .format("%Y-%m-%d")
            .to_string()
    };
    (day_off(-1), day_off(1))
}

/// The body a manual entry holds, `None` when the device cannot produce it. A
/// file an earlier build left is read into its row first. It carries the
/// ride's id as its external id.
pub(super) fn read_manual_body(install: u64, ride: &FfiRecordingEntry) -> Option<ManualEntry> {
    under(install, |e| {
        if e.manual_entry_of(ride).ok().flatten().is_none()
            && let Some(file) = ride.streams_path.as_deref().map(Path::new)
        {
            crate::persistence::manual_entries::adopt_file(&e.db, ride, file);
        }
        let stored = e.manual_entry_of(ride).ok().flatten()?;
        let edit = crate::persistence::activity::edits::unsent_for(&e.db, ride);
        Some((stored, edit))
    })
    .flatten()
    .map(|(entry, edit)| {
        let mut body = ManualEntry::from_stored(&entry, &ride.id);
        if let Some(edit) = edit {
            body.name = edit.name.unwrap_or(body.name);
            body.sport = edit.sport.unwrap_or(body.sport);
            if let Some(text) = edit.description {
                body.description = Some(text).filter(|text| !text.is_empty());
            }
        }
        body
    })
}
