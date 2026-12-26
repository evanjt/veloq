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

use super::{Halt, HaltReason, now, write};
use crate::net::garmin::ingest::{FileRide, named_row_on, watch_lift_of};
use crate::persistence::import_runs::{
    self, Class, ClassCounts, FfiImportReason, FileFacts, Origin, Outcome, Refusal, ScannedEntry,
};
use crate::persistence::origin::{file_digest, file_source_key_of_digest};
use crate::persistence::ride_door::{self, Arrival, Placed};
use crate::persistence::ride_supply;
use crate::persistence::ride_zone::ride_zone;
use rusqlite::{Connection, OptionalExtension};
use std::collections::HashMap;
use std::ops::ControlFlow;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use veloq_import::sidecar;
use veloq_import::walk::{self, Entry};
use veloq_import::wellness::Wellness;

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
/// set. The run is labelled `label`, else the path's file name. A scan the athlete cancels, or whose collection cannot be read, leaves
/// no run; one that stops because the library cannot be written, or because
/// `observe` breaks, keeps its run, which [`resume`] goes on with.
pub(crate) fn scan(
    install: u64,
    path: &Path,
    origin: Origin,
    label: Option<&str>,
    cancel: &AtomicBool,
    observe: Observer<'_>,
) -> Result<Scan, Halt> {
    let collection = walk::identity(path).map_err(|e| Halt::unreadable(e.0))?;
    let label = label.map(str::to_owned).or_else(|| {
        path.file_name()
            .map(|name| name.to_string_lossy().into_owned())
    });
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
            firsts: HashMap::new(),
            watch: origin == Origin::Watch,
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
    let same = walk::identity(path).map_err(|e| Halt::unreadable(e.0));
    let held = write(install, |e| {
        let run = import_runs::run(&e.db, run_id)?;
        let counts = import_runs::class_counts(&e.db, run_id)?;
        let firsts = import_runs::first_copies(&e.db, run_id)?;
        Ok::<_, rusqlite::Error>((run, counts, firsts))
    })
    .ok_or(Halt::Unstorable)?;
    let (run, counts, firsts) = held.map_err(|e| {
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
            Halt::because(
                HaltReason::Changed,
                "the collection changed since the scan began",
            )
        }));
    }
    walk_run(
        install,
        path,
        Start {
            run_id,
            next_entry: run.next_entry,
            counts,
            firsts: firsts
                .into_iter()
                .filter_map(|(digest, (idx, class))| Some((digest, (idx, class?))))
                .collect(),
            watch: Origin::from_token(&run.origin) == Some(Origin::Watch),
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
    /// The entry that first held each file the run has read, and its class,
    /// so the same bytes again are a copy of it.
    firsts: HashMap<String, (u64, Class)>,
    /// Whether the collection was copied from a watch, whose files must each
    /// end on a closing checksum that matches them.
    watch: bool,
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
        mut firsts,
        watch,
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
    let (mut wellness, wellness_unread) = super::read_wellness(path);
    let mut entries = next_entry;
    let mut pending: Vec<ScannedEntry> = Vec::new();
    let mut last_commit = Instant::now();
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
            let scanned = if plan.skip == Some(idx) {
                let reason = Refusal::of(FfiImportReason::LeftOut);
                unread(
                    idx,
                    super::entry_name(entry),
                    Class::Unreadable,
                    Some(reason),
                )
            } else {
                if plan.careful && !super::mark_entry(install, run_id, idx) {
                    halt = Some(Halt::Unstorable);
                    return ControlFlow::Break(());
                }
                classify(idx, entry, &mut firsts, &index, &mut wellness, watch)
            };
            counts.note(&scanned);
            entries = idx + 1;
            let path = scanned.path.clone();
            pending.push(scanned);
            if plan.careful
                || pending.len() >= ENTRIES_PER_COMMIT
                || last_commit.elapsed() >= COMMIT_EVERY
            {
                if !flush(install, run_id, &mut pending) {
                    halt = Some(Halt::Unstorable);
                    return ControlFlow::Break(());
                }
                last_commit = Instant::now();
            }
            if observe(&reading(entries, Some(path))).is_break() {
                halt = Some(Halt::Unstorable);
                return ControlFlow::Break(());
            }
            ControlFlow::Continue(())
        })
    };
    let halt = match walked {
        Err(e) => Some(Halt::unreadable(e.0)),
        Ok(_) => halt,
    };
    if matches!(halt, None | Some(Halt::Unstorable)) {
        // What is waiting is written before the walk returns, so a stop
        // leaves the run at the last entry read. A cancel or an unreadable
        // collection forgets the run, so those write nothing.
        if !flush(install, run_id, &mut pending) {
            return Err(Halt::Unstorable);
        }
    }
    match halt {
        Some(Halt::Unstorable) => return Err(Halt::Unstorable),
        Some(halt) => {
            forget(install, run_id);
            return Err(halt);
        }
        None => {}
    }
    let found = u32::try_from(super::upstream_days(wellness).len()).unwrap_or(u32::MAX);
    write(install, |e| {
        import_runs::set_wellness_found(&e.db, run_id, found, wellness_unread)?;
        import_runs::end_scan(&e.db, run_id, entries, now())
    })
    .ok_or(Halt::Unstorable)?
    .map_err(|_| Halt::Unstorable)?;
    Ok(Scan { run_id, counts })
}

/// The entries a walk holds before it writes them, and the longest it holds
/// them. A kill loses at most one batch, which the resume reads again.
const ENTRIES_PER_COMMIT: usize = 200;
const COMMIT_EVERY: Duration = Duration::from_secs(1);

/// Write the waiting entries, and the run's next entry with them, in one
/// transaction. False when they were not written; they stay waiting.
fn flush(install: u64, run_id: i64, pending: &mut Vec<ScannedEntry>) -> bool {
    if pending.is_empty() {
        return true;
    }
    let at = now();
    let written = write(install, |e| -> rusqlite::Result<()> {
        let tx = crate::persistence::WriteTxn::begin(&e.db)?;
        for entry in pending.iter() {
            import_runs::record_scanned(&tx, run_id, entry, at)?;
        }
        tx.commit()
    });
    match written {
        Some(Ok(())) => {
            pending.clear();
            true
        }
        Some(Err(e)) => {
            log::warn!(
                "veloqrs: [import] {} scanned entries were not recorded: {e}",
                pending.len()
            );
            false
        }
        None => false,
    }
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
fn unread(idx: u64, path: String, class: Class, reason: Option<Refusal>) -> ScannedEntry {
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
        copy_of: None,
    }
}

/// Class one entry. `firsts` holds the entry that first held each file this
/// scan has read, with its class: the same bytes again are a copy of it,
/// carrying that class, and are read no further. `index` is what the
/// collection's index files list. A FIT copied from a watch (`watch`) that
/// does not end on a matching checksum is refused before anything else.
fn classify(
    idx: u64,
    entry: Entry,
    firsts: &mut HashMap<String, (u64, Class)>,
    index: &sidecar::Index,
    wellness: &mut Wellness,
    watch: bool,
) -> ScannedEntry {
    let (path, bytes, fit) = match entry {
        Entry::Skipped { name } => return unread(idx, name, Class::Unsupported, None),
        Entry::Fit { name, bytes } => (name, bytes, true),
        Entry::OtherFormat { name, bytes } => (name, bytes, false),
    };
    let bytes = match bytes {
        Ok(bytes) => bytes,
        Err(failure) => {
            let reason = Refusal::of_failure(failure);
            return unread(idx, path, Class::Unreadable, Some(reason));
        }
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
        copy_of: None,
    };
    if watch
        && fit
        && let Some(refusal) = super::watch::refusal_of(&bytes)
    {
        scanned.class = Class::Unreadable;
        scanned.activity_id = None;
        scanned.reason = Some(refusal);
        return scanned;
    }
    if let Some(&(first, class)) = firsts.get(&digest) {
        scanned.class = class;
        scanned.activity_id = None;
        scanned.copy_of = Some(first);
        return scanned;
    }
    let scanned = classify_first(scanned, &bytes, &digest, index, wellness);
    firsts.insert(digest, (idx, scanned.class));
    scanned
}

/// Class the first entry of a run to hold the file of `digest`.
fn classify_first(
    mut scanned: ScannedEntry,
    bytes: &[u8],
    digest: &str,
    index: &sidecar::Index,
    wellness: &mut Wellness,
) -> ScannedEntry {
    // Read before what the library recorded of the file, so a collection
    // scanned again counts its days again and its confirm finds the file.
    if veloq_import::wellness_fit::is_wellness_fit(bytes) {
        wellness.add_fit(bytes);
        scanned.class = Class::NotActivity;
        scanned.activity_id = None;
        scanned.reason = Some(Refusal::with(
            FfiImportReason::NotActivity,
            import_runs::WELLNESS_REASON,
        ));
        return scanned;
    }
    let known = crate::error::with_reader(|conn| known(conn, digest));
    match known {
        Ok(Ok(Some(known))) => {
            scanned.class = known.class;
            scanned.activity_id = known.activity_id;
            scanned.reason = known.reason;
            name_held(&mut scanned, bytes, index);
            return scanned;
        }
        Ok(Ok(None)) => {}
        Ok(Err(e)) => log::warn!("veloqrs: [import] {digest} was not looked up: {e}"),
        Err(e) => log::warn!("veloqrs: [import] {digest} was not looked up: {e:?}"),
    }
    scanned.activity_id = None;
    if crate::fit::file_type(bytes).is_some_and(|kind| kind != crate::fit::FILE_TYPE_ACTIVITY) {
        scanned.class = Class::NotActivity;
        scanned.reason = Some(Refusal::of(FfiImportReason::NotActivity));
        return scanned;
    }
    let read = match read_ride(bytes) {
        Ok(mut read) => {
            let listing = index.listing(
                &scanned.path,
                Some(read.ride.start_unix),
                read.ride.elapsed_secs.map(|s| s as f64),
            );
            if let Some(listing) = listing {
                scanned.listed_name = listing.name.clone();
                // The file's own wall clock stands; with none, the index's
                // goes before any inferred one, as the store takes them.
                if read.file_offset.is_none() && listing.utc_offset_secs.is_some() {
                    read.ride.zone = ride_zone(read.ride.start_unix, None, listing.utc_offset_secs);
                }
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
        Err(ReadFault::NotActivity { format, reason }) => {
            scanned.class = Class::NotActivity;
            scanned.reason = Some(Refusal::of(reason));
            scanned.facts.file_type = Some(format.to_string());
            return scanned;
        }
        Err(ReadFault::Undecoded(detail)) => {
            scanned.class = Class::Unreadable;
            scanned.reason = Some(Refusal::with(FfiImportReason::DidNotDecode, detail));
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
    let file_key = file_source_key_of_digest(&digest);
    let lift = (read.format == "fit")
        .then(|| watch_lift_of(&bytes, &identity.sport, &scanned.path))
        .flatten();
    let placed = crate::error::with_reader(|conn| {
        let arrival = Arrival {
            kind: crate::persistence::SourceKind::Files,
            upstream_ref: digest,
            declared: &[],
            identity: Some(&identity),
        };
        // A file that names a finished session is that session's row unless
        // the library holds the file itself, as the store places it.
        ride_door::place(conn, &arrival).map(|placed| {
            let named = named_row_on(
                conn,
                lift.as_ref(),
                identity.start_utc.unwrap_or(identity.start_local),
                identity.elapsed_secs,
            );
            match (placed, named) {
                (held @ Placed::Held(_), _) => (held, false),
                (_, Some(row)) => (Placed::Same(row), true),
                (placed, None) => (placed, false),
            }
        })
    });
    let placed = match placed {
        Ok(Ok(placed)) => placed,
        Ok(Err(e)) => {
            log::warn!("veloqrs: [import] {} was not matched: {e}", scanned.path);
            scanned.class = Class::New;
            return scanned;
        }
        Err(e) => {
            log::warn!("veloqrs: [import] {} was not matched: {e:?}", scanned.path);
            scanned.class = Class::New;
            return scanned;
        }
    };
    let (placed, named) = placed;
    let placed = match placed {
        Placed::Same(row)
            if !named && read.positioned && apart_by_track(&row, &identity, &file_key, &bytes) =>
        {
            Placed::New { rivals: vec![row] }
        }
        placed => placed,
    };
    match placed {
        Placed::Held(row) | Placed::Declared(row) | Placed::Same(row) => {
            let agrees = agrees_by_track(&row, &file_key, &bytes);
            match crate::error::with_reader(|conn| adds(conn, &row, &read, &bytes, agrees)) {
                Ok(Ok(adds)) => {
                    scanned.class = Class::Enhances;
                    scanned.activity_id = Some(row);
                    scanned.adds = adds;
                }
                Ok(Err(e)) => {
                    log::warn!("veloqrs: [import] {} was not matched: {e}", scanned.path);
                    scanned.class = Class::New;
                }
                Err(e) => {
                    log::warn!("veloqrs: [import] {} was not matched: {e:?}", scanned.path);
                    scanned.class = Class::New;
                }
            }
        }
        // A race whose legs the library holds lies on its first leg and fills
        // nothing there.
        Placed::Within(row) => {
            scanned.class = Class::Enhances;
            scanned.activity_id = Some(row);
            scanned.adds = Vec::new();
        }
        Placed::New { rivals } => {
            scanned.rivals = rivals;
            scanned.class = Class::New;
        }
    }
    scanned
}

/// A file the library holds, which the collection's index lists by a name or
/// description the held ride lacks, is classed as enhancing that ride, so the
/// preview offers it and a confirm walks it. What may be filled is
/// `fill_listed_text`'s rule, asked of it without writing.
fn name_held(scanned: &mut ScannedEntry, bytes: &[u8], index: &sidecar::Index) {
    if scanned.class != Class::Held {
        return;
    }
    let Some(row) = scanned.activity_id.clone() else {
        return;
    };
    let Some(listed) = super::held_text(row.clone(), index, &scanned.path, bytes) else {
        return;
    };
    let fills = crate::error::with_reader(|conn| {
        crate::persistence::activity::would_fill_listed_text(
            conn,
            &row,
            listed.name.as_deref(),
            listed.description.as_deref(),
        )
    });
    match fills {
        Ok(Ok(true)) => {
            scanned.class = Class::Enhances;
            scanned.listed_name = listed.name;
        }
        Ok(Ok(false)) => {}
        Ok(Err(e)) => log::warn!("veloqrs: [import] {} was not matched: {e}", scanned.path),
        Err(e) => log::warn!("veloqrs: [import] {} was not matched: {e:?}", scanned.path),
    }
}

/// Whether the file joined `row` by its start alone, not by a device
/// pair, and is another ride: the row holds a track and the file's track is not its path. The
/// file's track is decoded only when the row holds one, since that decode is
/// the costly part of a placement.
fn apart_by_track(
    row: &str,
    identity: &crate::persistence::ride_identity::RideIdentity,
    key: &str,
    bytes: &[u8],
) -> bool {
    let named = crate::error::with_reader(|conn| {
        crate::persistence::ride_identity::names_device(conn, identity, row)
    })
    .unwrap_or(Ok(false))
    .unwrap_or(false);
    if named {
        return false;
    }
    let held =
        crate::error::with_reader(|conn| ride_supply::held_track(conn, row)).unwrap_or_default();
    if held.is_empty() {
        return false;
    }
    let Ok(coords) = super::positions_any(key, bytes) else {
        return false;
    };
    ride_supply::apart_tracks(&held, &coords)
}

/// Whether the file's track is the path the row holds. A row with no track
/// agrees with any file, and the file's track is decoded only when the row
/// holds one. A file whose track cannot be read disagrees.
fn agrees_by_track(row: &str, key: &str, bytes: &[u8]) -> bool {
    let held =
        crate::error::with_reader(|conn| ride_supply::held_track(conn, row)).unwrap_or_default();
    if held.is_empty() {
        return true;
    }
    super::positions_any(key, bytes).is_ok_and(|coords| ride_supply::tracks_agree(&held, &coords))
}

/// What the library knows of a file it has read before.
pub(super) struct Known {
    pub(super) class: Class,
    /// The row the file is held as.
    pub(super) activity_id: Option<String>,
    /// Why it was refused, when it was.
    reason: Option<Refusal>,
}

/// What the library already knows of the file of `digest`: from what an
/// earlier read recorded, else from a row held under its key or its source. A
/// digest whose row has since been removed is not known, so the file is read
/// again.
pub(super) fn known(conn: &Connection, digest: &str) -> rusqlite::Result<Option<Known>> {
    let held = |row: &str| -> rusqlite::Result<bool> {
        conn.prepare_cached("SELECT 1 FROM activity_bodies WHERE activity_id = ?1")?
            .exists([row])
    };
    if let Some(seen) = import_runs::seen(conn, digest)? {
        let class = match import_runs::settled_refusal(&seen) {
            Some(Outcome::NotActivity) => Some(Class::NotActivity),
            Some(Outcome::Unsupported) => Some(Class::Unsupported),
            Some(Outcome::Unreadable) => Some(Class::Unreadable),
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
    /// The wall clock against UTC the file itself gave, if any.
    file_offset: Option<i64>,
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
    /// A GPX or TCX with no timed recording, or a FIT with no session and no
    /// start, which is not an activity.
    NotActivity {
        format: &'static str,
        reason: FfiImportReason,
    },
    /// The file does not decode.
    Undecoded(String),
}

/// Read a file's ride: a GPX or TCX by the root element at its head, decoded
/// whole since it is text, else a FIT by a peek.
fn read_ride(bytes: &[u8]) -> Result<ReadRide, ReadFault> {
    if let Some(decoded) = veloq_import::read_text_ride(bytes) {
        let (mut activity, format) = decoded.map_err(|fault| match fault {
            veloq_import::TextFault::NoRecording { format } => ReadFault::NotActivity {
                format,
                reason: FfiImportReason::Route,
            },
            veloq_import::TextFault::Failed(reason) => ReadFault::Undecoded(reason),
        })?;
        if activity.sport.is_none()
            && let Some((sport, sub_sport)) = activity
                .track_type
                .as_deref()
                .and_then(crate::sport::listed_fit)
        {
            activity.sport = Some(sport);
            activity.sub_sport = Some(sub_sport);
        }
        return Ok(ReadRide {
            ride: FileRide {
                start_unix: activity.start_unix,
                zone: ride_zone(activity.start_unix, activity.utc_offset_secs, None),
                sport: activity.sport,
                sub_sport: activity.sub_sport,
                multisport: activity.multisport,
                device_serial: activity.serial_number,
                created_unix: activity.time_created,
                elapsed_secs: whole_seconds(activity.totals.elapsed_secs),
                distance_m: activity.totals.distance,
            },
            format,
            records: u32::try_from(activity.samples.len()).unwrap_or(u32::MAX),
            positioned: activity.samples.iter().any(|s| s.position.is_some()),
            file_offset: activity.utc_offset_secs,
            elapsed_s: whole_seconds(activity.totals.elapsed_secs),
            distance_m: activity.totals.distance,
        });
    }
    let peeked = crate::fit::peek(bytes).map_err(|e| match e {
        crate::fit::FitParseError::NoActivity => ReadFault::NotActivity {
            format: "fit",
            reason: FfiImportReason::NotActivity,
        },
        e => ReadFault::Undecoded(e.to_string()),
    })?;
    let start_unix = peeked
        .start_unix
        .ok_or_else(|| ReadFault::Undecoded("the file holds no start time".to_string()))?;
    Ok(ReadRide {
        ride: FileRide {
            start_unix,
            zone: ride_zone(start_unix, peeked.utc_offset_secs, None),
            sport: peeked.sport,
            sub_sport: peeked.sub_sport,
            multisport: peeked.multisport,
            device_serial: peeked.serial_number,
            created_unix: peeked.time_created,
            elapsed_secs: whole_seconds(peeked.elapsed_secs),
            distance_m: peeked.distance,
        },
        file_offset: peeked.utc_offset_secs,
        format: "fit",
        records: peeked.records,
        positioned: peeked.positioned,
        elapsed_s: whole_seconds(peeked.elapsed_secs),
        distance_m: peeked.distance,
    })
}

/// What linking the file to `row` would give the row, asked of the rules the
/// link itself follows: the file as its original by
/// [`ride_supply::would_become_original`], the track and series by
/// [`ride_supply::joining`], and, for a row holding neither, the file's own
/// when its record count does not contradict the server's. `agrees` is whether
/// the file's track is the row's path.
fn adds(
    conn: &Connection,
    row: &str,
    read: &ReadRide,
    bytes: &[u8],
    agrees: bool,
) -> rusqlite::Result<Vec<String>> {
    let source = crate::persistence::SourceKind::Files;
    let supply = ride_supply::joining(conn, row, source, read.positioned, agrees, read.elapsed_s)?;
    let mut adds = Vec::new();
    if ride_supply::would_become_original(conn, row, source, bytes, supply.any())? {
        adds.push("original".to_string());
    }
    if read.records == 0 {
        return Ok(adds);
    }
    let fills = !ride_supply::holds_track(conn, row)? && {
        let server_records = crate::persistence::bodies::pooled::interval_body(conn, row)?
            .as_deref()
            .and_then(crate::persistence::file_track_checks::server_records_of);
        crate::persistence::file_track_checks::counts_match(read.records, server_records)
    };
    if supply.track || fills {
        if read.positioned {
            adds.push("track".to_string());
        }
        adds.push("series".to_string());
    }
    Ok(adds)
}
