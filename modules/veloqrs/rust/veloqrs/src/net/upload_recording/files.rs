//! The recordings root, the files under it, and the originals staged beside an upload.

use super::*;

/// The app's documents directory, which the file names a row stores are
/// relative to. On iOS an update can move the app's data container and keep
/// its files, so no absolute path outlives one: the app hands the live
/// directory over with every call that can start an upload.
pub(super) static DOCUMENTS_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The directory under the documents directory a recording's files sit in.
pub(crate) const RECORDINGS_DIR: &str = "recordings";

/// Take the documents directory, as a path or a `file://` URI. An empty one
/// forgets it.
pub(crate) fn set_files_root(root: &str) {
    let root = crate::net::transport::strip_file_scheme(root);
    *DOCUMENTS_DIR.lock_recover() = (!root.is_empty()).then(|| PathBuf::from(root));
}

/// The documents directory the app last handed over, `None` until it has.
pub(crate) fn files_root() -> Option<PathBuf> {
    DOCUMENTS_DIR.lock_recover().clone()
}

/// Where a file a row names sits now, `None` while it cannot be known.
///
/// A name relative to the documents directory resolves against the live one,
/// and waits until the app has said where that is. An absolute path under a
/// `recordings` directory was stored by an earlier build and may name a
/// container an update has moved, so it resolves by its file name under the
/// live `recordings/`. Any other absolute path is taken as it is.
pub(crate) fn recording_file(stored: &str) -> Option<PathBuf> {
    recording_file_under(DOCUMENTS_DIR.lock_recover().clone(), stored)
}

/// Where a file a row names sits under the documents directory `root`, as
/// [`recording_file`] resolves it against the live one.
pub(crate) fn recording_file_under(root: Option<PathBuf>, stored: &str) -> Option<PathBuf> {
    let stored = crate::net::transport::strip_file_scheme(stored);
    if stored.is_empty() {
        return None;
    }
    let path = Path::new(stored);
    if path.is_relative() {
        return root.map(|root| root.join(path));
    }
    let in_recordings = path
        .parent()
        .and_then(Path::file_name)
        .is_some_and(|dir| dir == RECORDINGS_DIR);
    match (root, path.file_name()) {
        (Some(root), Some(name)) if in_recordings => Some(root.join(RECORDINGS_DIR).join(name)),
        _ => Some(path.to_path_buf()),
    }
}

/// The ride with each file it names resolved to where it sits now, `None`
/// when one cannot be resolved yet. A manual entry's empty FIT path stays
/// empty.
pub(super) fn with_live_paths(mut ride: FfiRecordingEntry) -> Option<FfiRecordingEntry> {
    let live = |stored: &str| recording_file(stored).map(|p| p.to_string_lossy().into_owned());
    if !ride.fit_path.is_empty() {
        ride.fit_path = live(&ride.fit_path)?;
    }
    if let Some(body) = ride.streams_path.take().filter(|body| !body.is_empty()) {
        ride.streams_path = Some(live(&body)?);
    }
    Some(ride)
}

/// Write a ride's kept original to the file its row names, which is
/// where the upload streams from. A Garmin upload stages Garmin's file, whatever
/// else the ride holds. False when no such file is kept or it cannot be written.
pub(super) fn stage_original(
    install: u64,
    ride: &FfiRecordingEntry,
    resolution: &Resolution,
) -> bool {
    let Some(key) = ride.engine_activity_id.as_deref() else {
        return false;
    };
    let kept = if garmin_upload_id(install, key, resolution).is_some() {
        under(install, |e| original_from(&e.db, key, SourceKind::Garmin))
    } else {
        under(install, |e| original_of(&e.db, key))
    };
    let Some(Ok(Some(bytes))) = kept else {
        return false;
    };
    let path = Path::new(&ride.fit_path);
    if let Some(parent) = path.parent()
        && std::fs::create_dir_all(parent).is_err()
    {
        return false;
    }
    crate::atomic_file::write_atomically(path, &bytes).is_ok()
}

/// Whether the ride's kept original holds the FIT its file no longer does,
/// as it does for a restored recording.
pub(super) fn original_kept(install: u64, ride: &FfiRecordingEntry) -> bool {
    ride.engine_activity_id.as_deref().is_some_and(|key| {
        matches!(
            under(install, |e| original_of(&e.db, key)),
            Some(Ok(Some(_)))
        )
    })
}

/// A lift the phone recorded that another source also holds is one activity, and the file it is
/// sent as is the pair's: the phone's sets and the watch's heart rate, not the recording's file
/// alone. The file is staged beside the recording and `ride` names it for the request. `None`
/// when the ride is not such a pair, or the file could not be staged, and the recording's own
/// file is sent.
pub(super) fn stage_shared_lift(
    install: u64,
    ride: &mut FfiRecordingEntry,
    resolution: &Resolution,
) -> Option<StagedFit> {
    if resolution.bytes != Bytes::File {
        return None;
    }
    let key = ride.engine_activity_id.as_deref()?;
    let bytes = under(install, |e| {
        crate::persistence::export::paired_lift_fit(&e.db, key)
    })?
    .ok()??;
    let path = Path::new(&ride.fit_path).with_file_name(format!("shared-{}.fit", ride.id));
    crate::atomic_file::write_atomically(&path, &bytes).ok()?;
    ride.fit_path = path.to_string_lossy().into_owned();
    Some(StagedFit(ride.fit_path.clone()))
}

/// The file an upload is sent as when the athlete changed the sport of a
/// recording that has not landed: the file's bytes with that sport written
/// into them, beside the file and removed when the attempt ends. The file the
/// row names and the kept original are not touched. `None` when no sport was
/// edited, it is the one the file holds, or the file cannot be rewritten, and
/// the file is sent as it is.
pub(super) fn stage_edited_sport(
    install: u64,
    ride: &mut FfiRecordingEntry,
    resolution: &Resolution,
) -> Option<StagedFit> {
    if resolution.bytes == Bytes::Manual {
        return None;
    }
    let sport = under(install, |e| {
        crate::persistence::activity::edits::unsent_for(&e.db, ride)
    })??
    .sport
    .filter(|sport| *sport != ride.activity_type)?;
    let bytes = crate::fit::write::with_sport(&std::fs::read(&ride.fit_path).ok()?, &sport)?;
    let path = Path::new(&ride.fit_path).with_file_name(format!("sport-{}.fit", ride.id));
    crate::atomic_file::write_atomically(&path, &bytes).ok()?;
    ride.fit_path = path.to_string_lossy().into_owned();
    Some(StagedFit(ride.fit_path.clone()))
}

/// The file an upload was staged in, removed when the attempt ends.
pub(super) struct StagedFit(pub(super) String);

impl Drop for StagedFit {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

pub(super) fn fit_on_disk(ride: &FfiRecordingEntry) -> bool {
    recording_file(&ride.fit_path).is_some_and(|path| path.is_file())
}
