//! The index and wellness files of a collection, and the listing built from a sidecar.

use super::*;

/// The names the index files of the collection at `root` give its rides. An
/// index the walk stopped reading keeps what it read before.
pub(super) fn read_index(root: &Path) -> sidecar::Index {
    let (index, unread) = sidecar::read(root);
    if let Some(e) = unread {
        log::warn!("veloqrs: [import] the index files were not read: {}", e.0);
    }
    index
}

/// The wellness days the JSON files of the collection at `root` hold, which
/// its FIT files then fill as the walk reads them, and whether the walk of
/// the JSON stopped early. A walk that stopped keeps what it read.
pub(in crate::net) fn read_wellness(root: &Path) -> (Wellness, bool) {
    let (wellness, unread) = veloq_import::wellness::read(root);
    if let Some(e) = &unread {
        log::warn!(
            "veloqrs: [import] the wellness files were not read: {}",
            e.0
        );
    }
    (wellness, unread.is_some())
}

/// Wellness days as the library stores them.
pub(in crate::net) fn upstream_days(wellness: Wellness) -> Vec<UpstreamDay> {
    wellness
        .into_days()
        .into_iter()
        .map(|day| UpstreamDay {
            date: day.date,
            hrv_method: day.hrv_rmssd.map(|_| "rmssd".to_string()),
            hrv: day.hrv_rmssd,
            resting_hr: day.resting_hr,
            weight: day.weight_kg,
            sleep_secs: day.sleep_secs,
            sleep_score: day.sleep_score,
            steps: day.steps.map(f64::from),
            vo2max: day.vo2max,
            body_fat: day.body_fat,
            raw: None,
        })
        .collect()
}

/// Store the wellness days read under files, and note
/// on run `run_id` how many the files held, whether every file was read, and
/// how many were stored. A refused day write still notes the days found, so
/// the run holds them found and none stored. The rides go on whether or not
/// the days were written. Once the days are committed, a wellness read that is
/// already open is told of the change, and none is told when no shown day
/// moved.
pub(super) fn store_wellness(install: u64, run_id: i64, wellness: Wellness, unread: bool) {
    let days = upstream_days(wellness);
    let count = u32::try_from(days.len()).unwrap_or(u32::MAX);
    let mut shown_changed = Vec::new();
    let written = write(install, |e| -> rusqlite::Result<()> {
        let tx = crate::persistence::WriteTxn::begin(&e.db)?;
        import_runs::set_wellness_found(&tx, run_id, count, unread)?;
        shown_changed = wellness_store::write_file_days(&tx, &days)?;
        import_runs::set_wellness_days(&tx, run_id, count)?;
        tx.commit()
    });
    if matches!(written, Some(Ok(()))) && !shown_changed.is_empty() {
        crate::observer::notify(crate::observer::Announcement::BodyStored {
            kind: "wellness".to_string(),
            activity_id: String::new(),
        });
    }
    let Some(Err(e)) = written else {
        return;
    };
    log::warn!("veloqrs: [import] the wellness days were not written: {e}");
    let noted = write(install, |e| {
        import_runs::set_wellness_found(&e.db, run_id, count, unread)
    });
    if let Some(Err(e)) = noted {
        log::warn!("veloqrs: [import] the wellness days found were not noted: {e}");
    }
}

/// What an index says of a ride, as the list entry a stored ride takes its
/// name, description and sport from, and its offset, elapsed time and
/// distance when its file gives none.
pub(super) fn listed(listing: &sidecar::Listing) -> ListedActivity {
    let wall = |unix: i64| {
        chrono::DateTime::from_timestamp(unix, 0)
            .map(|at| at.format("%Y-%m-%d %H:%M:%S").to_string())
    };
    let start = listing.start_unix;
    ListedActivity {
        activity_id: 0,
        start_time_local: start
            .zip(listing.utc_offset_secs)
            .and_then(|(start, offset)| wall(start + offset)),
        start_time_gmt: listing.utc_offset_secs.and(start).and_then(wall),
        activity_name: listing.name.clone(),
        description: listing.description.clone(),
        activity_type: listing
            .sport
            .clone()
            .map(|type_key| crate::net::garmin::wire::ActivityType { type_key }),
        duration: None,
        elapsed_duration: listing.elapsed_secs,
        distance: listing.distance_m,
        manual_activity: None,
    }
}
