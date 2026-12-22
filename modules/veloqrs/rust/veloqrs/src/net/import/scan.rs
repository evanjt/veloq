//! A collection read entry by entry and classed before anything is stored.
//!
//! The scan walks the collection as the import does and writes no ride. Each
//! entry is hashed, and a file the library has read before is classed by its
//! digest alone: from what `import_seen` recorded of it, or because a row is
//! held under its key or its source. Every other file is peeked, its start,
//! sport and device figures read from the messages that carry them without
//! decoding its records, and the library is asked on a reader whether it holds
//! that ride under another row. The entries land in `import_entries` with
//! their class, so the preview is a read and confirming stores only the
//! entries classed new or enhances, without asking again what the scan
//! settled.
//!
//! The collection's index files are read once before its entries, so an entry
//! an export lists is shown by the name its index gives it, and a file that
//! names no sport takes the index's.
//!
//! A scan is not an import, and no history keeps it. One the athlete cancels,
//! or whose collection cannot be read or has changed, is removed with its
//! entries. One a process ends inside keeps its run as `scanning`, each entry
//! it recorded advancing the run's next entry, and [`resume`] walks it on from
//! there.

use super::{Halt, ROUTE_REASON, now, write};
use crate::net::garmin::ingest::FileRide;
use crate::persistence::import_runs::{self, Class, ClassCounts, FileFacts, Origin, ScannedEntry};
use crate::persistence::origin::{file_digest, file_source_key_of_digest};
use crate::persistence::ride_door::{self, Arrival, Placed};
use rusqlite::{Connection, OptionalExtension};
use std::collections::HashSet;
use std::ops::ControlFlow;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use veloq_import::sidecar;
use veloq_import::walk::{self, Entry};

/// What a scan found, entry by entry, under its run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scan {
    pub run_id: i64,
    pub counts: ClassCounts,
}

/// Where a scan stands, handed to its observer when its run opens and after
/// each entry it records.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Reading {
    pub run_id: i64,
    /// Entries read, over every walk of the run.
    pub read: u32,
    /// Entries in the collection when it says so before it is walked.
    pub total: Option<u32>,
    /// The entry last recorded.
    pub current: Option<String>,
}

/// Told where the scan stands. Breaking stops the scan and keeps its run, as
/// a process ending would.
pub(crate) type Observer<'a> = &'a mut dyn FnMut(&Reading) -> ControlFlow<()>;

/// Scan the collection at `path`, handed over through `origin`, into the
/// library open at `install`. Stops before the next entry when `cancel` is
/// set. A scan the athlete cancels, or whose collection cannot be read, leaves
/// no run; one that stops because the library cannot be written, or because
/// `observe` breaks, keeps its run, which [`resume`] goes on with.
pub(crate) fn scan(
    install: u64,
    path: &Path,
    origin: Origin,
    cancel: &AtomicBool,
    observe: Observer<'_>,
) -> Result<Scan, Halt> {
    let collection = walk::identity(path).map_err(|e| Halt::Unreadable(e.0))?;
    let label = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned());
    let location = path.to_string_lossy().into_owned();
    let run_id = write(install, |e| {
        import_runs::open_scan(
            &e.db,
            origin,
            label.as_deref(),
            &location,
            &collection,
            now(),
        )
    })
    .ok_or(Halt::Unstorable)?
    .map_err(|e| {
        log::warn!("veloqrs: [import] the scan's run did not open: {e}");
        Halt::Unstorable
    })?;
    walk_run(
        install,
        path,
        Start {
            run_id,
            next_entry: 0,
            counts: ClassCounts::default(),
            digests: HashSet::new(),
        },
        cancel,
        observe,
    )
}

/// Go on with the scan `run_id` a process ended inside, from its next entry,
/// when its collection is still the one it began. A collection that changed or
/// cannot be read leaves no run.
pub(crate) fn resume(
    install: u64,
    run_id: i64,
    path: &Path,
    cancel: &AtomicBool,
    observe: Observer<'_>,
) -> Result<Scan, Halt> {
    let same = walk::identity(path).map_err(|e| Halt::Unreadable(e.0));
    let held = write(install, |e| {
        let run = import_runs::run(&e.db, run_id)?;
        let counts = import_runs::class_counts(&e.db, run_id)?;
        let digests = import_runs::scanned_digests(&e.db, run_id)?;
        Ok::<_, rusqlite::Error>((run, counts, digests))
    })
    .ok_or(Halt::Unstorable)?;
    let (run, counts, digests) = held.map_err(|e| {
        log::warn!("veloqrs: [import] the scan to resume was not read: {e}");
        Halt::Unstorable
    })?;
    let Some(run) = run else {
        return Err(Halt::Unstorable);
    };
    let changed = match &same {
        Ok(digest) => run.collection_digest.as_deref() != Some(digest.as_str()),
        Err(_) => true,
    };
    if changed {
        forget(install, run_id);
        return Err(same.err().unwrap_or_else(|| {
            Halt::Unreadable("the collection changed since the scan began".to_string())
        }));
    }
    walk_run(
        install,
        path,
        Start {
            run_id,
            next_entry: run.next_entry,
            counts,
            digests,
        },
        cancel,
        observe,
    )
}

/// Where a walk of a scan's run begins.
struct Start {
    run_id: i64,
    next_entry: u64,
    counts: ClassCounts,
    /// Every file the run has read, so the same bytes twice are one ride.
    digests: HashSet<String>,
}

fn walk_run(
    install: u64,
    path: &Path,
    start: Start,
    cancel: &AtomicBool,
    observe: Observer<'_>,
) -> Result<Scan, Halt> {
    let Start {
        run_id,
        next_entry,
        mut counts,
        mut digests,
    } = start;
    let plan = super::begin_walk(install, run_id, true)?;
    let total = walk::entry_total(path).and_then(|total| u32::try_from(total).ok());
    let reading = |entries: u64, current: Option<String>| Reading {
        run_id,
        read: u32::try_from(entries).unwrap_or(u32::MAX),
        total,
        current,
    };
    let index = super::read_index(path);
    let mut entries = next_entry;
    let mut halt = observe(&reading(entries, None))
        .is_break()
        .then_some(Halt::Unstorable);
    let walked = if halt.is_some() {
        Ok(ControlFlow::Break(()))
    } else {
        walk::walk(path, next_entry, &mut |idx, entry| {
            if cancel.load(Ordering::SeqCst) {
                halt = Some(Halt::Cancelled);
                return ControlFlow::Break(());
            }
            let entry = if plan.skip == Some(idx) {
                super::left_out(entry)
            } else {
                if plan.careful && !super::mark_entry(install, run_id, idx) {
                    halt = Some(Halt::Unstorable);
                    return ControlFlow::Break(());
                }
                entry
            };
            let scanned = classify(idx, entry, &mut digests, &index);
            let written = write(install, |e| {
                import_runs::record_scanned(&e.db, run_id, &scanned, now())
            });
            match written {
                Some(Ok(())) => {}
                Some(Err(e)) => {
                    log::warn!("veloqrs: [import] {} was not recorded: {e}", scanned.path);
                    halt = Some(Halt::Unstorable);
                    return ControlFlow::Break(());
                }
                None => {
                    halt = Some(Halt::Unstorable);
                    return ControlFlow::Break(());
                }
            }
            counts.add(scanned.class);
            entries = idx + 1;
            if observe(&reading(entries, Some(scanned.path))).is_break() {
                halt = Some(Halt::Unstorable);
                return ControlFlow::Break(());
            }
            ControlFlow::Continue(())
        })
    };
    let halt = match walked {
        Err(e) => Some(Halt::Unreadable(e.0)),
        Ok(_) => halt,
    };
    match halt {
        Some(Halt::Unstorable) => return Err(Halt::Unstorable),
        Some(halt) => {
            forget(install, run_id);
            return Err(halt);
        }
        None => {}
    }
    let wellness_days = u32::try_from(super::read_wellness(path).len()).unwrap_or(u32::MAX);
    write(install, |e| {
        import_runs::set_wellness_days(&e.db, run_id, wellness_days)?;
        import_runs::end_scan(&e.db, run_id, entries, now())
    })
    .ok_or(Halt::Unstorable)?
    .map_err(|_| Halt::Unstorable)?;
    Ok(Scan { run_id, counts })
}

/// Remove a scan that did not reach its end, with its entries.
pub(super) fn forget(install: u64, run_id: i64) {
    let removed = write(install, |e| {
        e.db.execute("DELETE FROM import_entries WHERE run_id = ?1", [run_id])?;
        e.db.execute("DELETE FROM import_runs WHERE id = ?1", [run_id])
    });
    if let Some(Err(e)) = removed {
        log::warn!("veloqrs: [import] a stopped scan was not removed: {e}");
    }
}

/// An entry with no bytes the scan read.
fn unread(idx: u64, path: String, class: Class, reason: Option<String>) -> ScannedEntry {
    ScannedEntry {
        idx,
        path,
        size: None,
        sha256: None,
        class,
        activity_id: None,
        adds: Vec::new(),
        rivals: Vec::new(),
        reason,
        facts: FileFacts::default(),
        listed_name: None,
    }
}

/// Class one entry. `digests` holds every file this scan has read, so the
/// same bytes twice in one collection are one ride. `index` is what the
/// collection's index files list.
fn classify(
    idx: u64,
    entry: Entry,
    digests: &mut HashSet<String>,
    index: &sidecar::Index,
) -> ScannedEntry {
    let (path, bytes) = match entry {
        Entry::Skipped { name } => return unread(idx, name, Class::Unsupported, None),
        Entry::Fit { name, bytes } | Entry::OtherFormat { name, bytes } => (name, bytes),
    };
    let bytes = match bytes {
        Ok(bytes) => bytes,
        Err(reason) => return unread(idx, path, Class::Unreadable, Some(reason)),
    };
    let digest = file_digest(&bytes);
    let mut scanned = ScannedEntry {
        idx,
        path,
        size: u64::try_from(bytes.len()).ok(),
        sha256: Some(digest.clone()),
        class: Class::Held,
        activity_id: Some(file_source_key_of_digest(&digest)),
        adds: Vec::new(),
        rivals: Vec::new(),
        reason: None,
        facts: FileFacts::default(),
        listed_name: None,
    };
    if !digests.insert(digest.clone()) {
        return scanned;
    }
    let known = crate::error::with_reader(|conn| known(conn, &digest));
    match known {
        Ok(Ok(Some(known))) => {
            scanned.class = known.class;
            scanned.activity_id = known.activity_id;
            scanned.reason = known.reason;
            return scanned;
        }
        Ok(Ok(None)) => {}
        Ok(Err(e)) => log::warn!("veloqrs: [import] {digest} was not looked up: {e}"),
        Err(e) => log::warn!("veloqrs: [import] {digest} was not looked up: {e:?}"),
    }
    scanned.activity_id = None;
    if crate::fit::file_type(&bytes).is_some_and(|kind| kind != crate::fit::FILE_TYPE_ACTIVITY) {
        scanned.class = Class::NotActivity;
        scanned.reason = Some("the file is not an activity".to_string());
        return scanned;
    }
    let read = match read_ride(&bytes) {
        Ok(mut read) => {
            let listing = index.listing(
                &scanned.path,
                Some(read.ride.start_unix),
                read.ride.elapsed_secs.map(|s| s as f64),
            );
            if let Some(listing) = listing {
                scanned.listed_name = listing.name.clone();
                if read.ride.sport.is_none()
                    && read.format != "fit"
                    && let Some((sport, sub_sport)) =
                        listing.sport.as_deref().and_then(crate::sport::listed_fit)
                {
                    read.ride.sport = Some(sport);
                    read.ride.sub_sport = Some(sub_sport);
                }
            }
            read
        }
        Err(ReadFault::NotActivity { format }) => {
            scanned.class = Class::NotActivity;
            scanned.reason = Some(ROUTE_REASON.to_string());
            scanned.facts.file_type = Some(format.to_string());
            return scanned;
        }
        Err(ReadFault::Unreadable(reason)) => {
            scanned.class = Class::Unreadable;
            scanned.reason = Some(reason);
            return scanned;
        }
    };
    let identity = read.ride.identity();
    scanned.facts = FileFacts {
        file_type: Some(read.format.to_string()),
        start_utc: Some(read.ride.start_unix),
        start_local: Some(identity.start_local),
        sport: Some(identity.sport.clone()),
        elapsed_s: read.elapsed_s,
        distance_m: read.distance_m,
        device_serial: read.ride.device_serial,
        created_unix: read.ride.created_unix,
    };
    let matched = crate::error::with_reader(|conn| -> rusqlite::Result<_> {
        let arrival = Arrival {
            kind: crate::persistence::SourceKind::Files,
            upstream_ref: &digest,
            declared: &[],
            identity: Some(&identity),
        };
        Ok(match ride_door::place(conn, &arrival)? {
            Placed::Held(row) | Placed::Declared(row) | Placed::Same(row) => {
                Some((adds(conn, &row, &read)?, row))
            }
            Placed::New { rivals } => {
                scanned.rivals = rivals;
                None
            }
        })
    });
    match matched {
        Ok(Ok(Some((adds, row)))) => {
            scanned.class = Class::Enhances;
            scanned.activity_id = Some(row);
            scanned.adds = adds;
        }
        Ok(Ok(None)) => scanned.class = Class::New,
        Ok(Err(e)) => {
            log::warn!("veloqrs: [import] {} was not matched: {e}", scanned.path);
            scanned.class = Class::New;
        }
        Err(e) => {
            log::warn!("veloqrs: [import] {} was not matched: {e:?}", scanned.path);
            scanned.class = Class::New;
        }
    }
    scanned
}

/// What the library knows of a file it has read before.
struct Known {
    class: Class,
    /// The row the file is held as.
    activity_id: Option<String>,
    /// Why it was refused, when it was.
    reason: Option<String>,
}

/// What the library already knows of the file of `digest`: from what an
/// earlier read recorded, else from a row held under its key or its source. A
/// digest whose row has since been removed is not known, so the file is read
/// again.
fn known(conn: &Connection, digest: &str) -> rusqlite::Result<Option<Known>> {
    let held = |row: &str| -> rusqlite::Result<bool> {
        conn.prepare_cached("SELECT 1 FROM activity_bodies WHERE activity_id = ?1")?
            .exists([row])
    };
    if let Some(seen) = import_runs::seen(conn, digest)? {
        let class = match seen.outcome.as_str() {
            "not_activity" => Some(Class::NotActivity),
            "unsupported" => Some(Class::Unsupported),
            "unreadable" => Some(Class::Unreadable),
            _ => match &seen.activity_id {
                Some(row) if held(row)? => Some(Class::Held),
                _ => None,
            },
        };
        if let Some(class) = class {
            return Ok(Some(Known {
                class,
                activity_id: seen.activity_id,
                reason: seen.reason,
            }));
        }
    }
    let key = file_source_key_of_digest(digest);
    if held(&key)? {
        return Ok(Some(Known {
            class: Class::Held,
            activity_id: Some(key),
            reason: None,
        }));
    }
    if crate::persistence::ride_sources::file_is_settled(conn, digest)? {
        let row: Option<String> = conn
            .query_row(
                "SELECT activity_id FROM ride_sources WHERE kind = ?1 AND upstream_ref = ?2",
                rusqlite::params![crate::persistence::SourceKind::Files, digest],
                |row| row.get(0),
            )
            .optional()?;
        return Ok(Some(Known {
            class: Class::Held,
            activity_id: row,
            reason: None,
        }));
    }
    Ok(None)
}

/// What a file says about its ride, without its records decoded.
struct ReadRide {
    ride: FileRide,
    format: &'static str,
    records: u32,
    positioned: bool,
    elapsed_s: Option<i64>,
    distance_m: Option<f64>,
}

/// A duration as the whole seconds the store keeps, as the store's own
/// `elapsed_time` reads.
fn whole_seconds(secs: Option<f64>) -> Option<i64> {
    secs.filter(|s| s.is_finite()).map(|s| s.round() as i64)
}

/// Why a file's ride could not be read.
enum ReadFault {
    /// A GPX or TCX with no timed recording, which is not an activity.
    NotActivity { format: &'static str },
    /// The file does not read.
    Unreadable(String),
}

/// Read a file's ride: a GPX or TCX by the root element at its head, decoded
/// whole since it is text, else a FIT by a peek.
fn read_ride(bytes: &[u8]) -> Result<ReadRide, ReadFault> {
    if let Some(decoded) = veloq_import::read_text_ride(bytes) {
        let (activity, format) = decoded.map_err(|fault| match fault {
            veloq_import::TextFault::NoRecording { format } => ReadFault::NotActivity { format },
            veloq_import::TextFault::Failed(reason) => ReadFault::Unreadable(reason),
        })?;
        return Ok(ReadRide {
            ride: FileRide {
                start_unix: activity.start_unix,
                offset_secs: activity.utc_offset_secs.unwrap_or(0),
                sport: activity.sport,
                sub_sport: activity.sub_sport,
                device_serial: activity.serial_number,
                created_unix: activity.time_created,
                elapsed_secs: whole_seconds(activity.totals.elapsed_secs),
            },
            format,
            records: u32::try_from(activity.samples.len()).unwrap_or(u32::MAX),
            positioned: activity.samples.iter().any(|s| s.position.is_some()),
            elapsed_s: whole_seconds(activity.totals.elapsed_secs),
            distance_m: activity.totals.distance,
        });
    }
    let peeked = crate::fit::peek(bytes).map_err(|e| ReadFault::Unreadable(e.to_string()))?;
    let start_unix = peeked
        .start_unix
        .ok_or_else(|| ReadFault::Unreadable("the file holds no start time".to_string()))?;
    Ok(ReadRide {
        ride: FileRide {
            start_unix,
            offset_secs: peeked.utc_offset_secs.unwrap_or(0),
            sport: peeked.sport,
            sub_sport: peeked.sub_sport,
            device_serial: peeked.serial_number,
            created_unix: peeked.time_created,
            elapsed_secs: whole_seconds(peeked.elapsed_secs),
        },
        format: "fit",
        records: peeked.records,
        positioned: peeked.positioned,
        elapsed_s: whole_seconds(peeked.elapsed_secs),
        distance_m: peeked.distance,
    })
}

/// What linking the file to `row` would give the row: the file as its
/// original when it keeps none, and the track and the series when it holds
/// neither and the file's record count does not contradict the server's.
fn adds(conn: &Connection, row: &str, read: &ReadRide) -> rusqlite::Result<Vec<String>> {
    let mut adds = Vec::new();
    let has_original = conn
        .prepare_cached("SELECT 1 FROM ride_originals WHERE activity_id = ?1")?
        .exists([row])?;
    if !has_original {
        adds.push("original".to_string());
    }
    let holds_series: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM gps_tracks WHERE activity_id = ?1)
             OR EXISTS (SELECT 1 FROM activity_streams WHERE activity_id = ?1)",
        [row],
        |r| r.get(0),
    )?;
    if holds_series || read.records == 0 {
        return Ok(adds);
    }
    let server_records = crate::persistence::bodies::pooled::interval_body(conn, row)?
        .as_deref()
        .and_then(crate::persistence::file_track_checks::server_records_of);
    if crate::persistence::file_track_checks::counts_match(read.records, server_records) {
        if read.positioned {
            adds.push("track".to_string());
        }
        adds.push("series".to_string());
    }
    Ok(adds)
}
