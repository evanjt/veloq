//! Decoding and storing the entries of a walk in batches, one transaction each.

use super::*;

/// A decoded file waiting for its batch's transaction.
pub(super) struct Decoded {
    pub(super) key: String,
    pub(super) digest: String,
    pub(super) bytes: Vec<u8>,
    pub(super) prepared: Result<Prepared, IngestError>,
}

/// An entry walked and not yet written: its record, and what storing it takes
/// when it is a ride to store.
pub(super) struct Pending {
    pub(super) record: EntryRecord,
    pub(super) decoded: Option<Decoded>,
    pub(super) held: Option<HeldText>,
}

/// Entries walked and not yet written. A batch commits its rows, their
/// checkpoints on the run and what its rides owe the library as one
/// transaction, so a kill leaves a whole batch or none of it.
#[derive(Default)]
pub(super) struct Batch {
    pub(super) pending: Vec<Pending>,
    /// The bytes of the rides waiting in `pending`.
    pub(super) held: usize,
    pub(super) tracked: u32,
    /// The names the collection's index files give its rides.
    pub(super) index: sidecar::Index,
    /// Whether each entry is written as soon as it is read.
    pub(super) careful: bool,
    /// The entry of the run that first held each file read, so the same
    /// bytes again are a copy of it.
    pub(super) firsts: HashMap<String, u64>,
    /// The wellness days read so far.
    pub(super) wellness: Wellness,
}

impl Batch {
    pub(super) fn push(
        &mut self,
        record: EntryRecord,
        decoded: Option<Decoded>,
        held: Option<HeldText>,
    ) {
        self.held += decoded.as_ref().map_or(0, |d| d.bytes.len());
        self.pending.push(Pending {
            record,
            decoded,
            held,
        });
    }

    pub(super) fn is_full(&self) -> bool {
        self.careful || self.pending.len() >= FILES_PER_BATCH || self.held >= BATCH_BYTES
    }

    /// Write every pending entry and its checkpoint in one transaction, then
    /// tell the feed the stored rides are there.
    pub(super) fn finish(
        &mut self,
        install: u64,
        run_id: Option<i64>,
        progress: &mut Progress,
    ) -> Result<(), Halt> {
        if self.pending.is_empty() {
            return Ok(());
        }
        let pending = std::mem::take(&mut self.pending);
        self.held = 0;
        let now = now();
        let mut stored_keys = Vec::new();
        let mut owed = Vec::new();
        let mut tracked = 0u32;
        let mut full = false;
        let before = progress.clone();
        let written = write(install, |e| {
            crate::persistence::begin_write_txn(&e.db)?;
            for entry in pending {
                let Pending {
                    mut record,
                    decoded,
                    held,
                } = entry;
                if let Some(decoded) = decoded {
                    store_decoded(
                        e,
                        &mut record,
                        decoded,
                        progress,
                        &mut stored_keys,
                        &mut owed,
                        &mut tracked,
                        &mut full,
                    );
                    // SQLite may have rolled the transaction back already, and
                    // each write after that would commit alone.
                    if full {
                        break;
                    }
                }
                if let Some(held) = held {
                    fill_listed(
                        e,
                        &held.row,
                        held.name.as_deref(),
                        held.description.as_deref(),
                    );
                }
                progress.current = Some(record.path.clone());
                if let Some(run_id) = run_id
                    && let Err(error) = import_runs::record_entry(&e.db, run_id, &record, now)
                {
                    // The ride is stored either way. Unrecorded, the entry is
                    // read again by a resume and found held by its key.
                    log::warn!(
                        "veloqrs: [import] {} was not recorded: {error}",
                        record.path
                    );
                }
            }
            if full {
                crate::persistence::rollback_write_txn(&e.db);
                return Err(rusqlite::Error::SqliteFailure(
                    rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL),
                    None,
                ));
            }
            // The rows the batch joined are owed the same work as those it stored,
            // once for the batch.
            let mut finished = stored_keys.clone();
            finished.extend(owed);
            finish_batch(e, &finished);
            crate::persistence::commit_write_txn(&e.db)
        });
        match written {
            None => return Err(Halt::Unstorable),
            Some(Err(e)) => {
                log::warn!("veloqrs: [import] a batch was not written: {e}");
                // The batch rolled back whole, so its rows are not stored.
                *progress = before;
                return Err(if crate::persistence::is_disk_full(&e) {
                    Halt::Storage
                } else {
                    Halt::Unstorable
                });
            }
            Some(Ok(())) => {}
        }
        self.tracked += tracked;
        if !stored_keys.is_empty() {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
        Ok(())
    }

    /// Note the tracked rows once for section detection and let it run.
    pub(super) fn condition(&mut self, install: u64) {
        if self.tracked == 0 {
            return;
        }
        use crate::persistence::sections::conditioning;
        conditioning::note_stored_for(install, std::mem::take(&mut self.tracked));
        conditioning::condition_pending();
    }
}

/// Whether the library holds a row under `key`, read off the engine's lock.
/// The store checks again, so this only spares the decode of a repeat.
pub(super) fn holds(key: &str) -> bool {
    crate::error::with_reader(|conn| {
        conn.query_row(
            "SELECT 1 FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |_| Ok(()),
        )
        .is_ok()
    })
    .unwrap_or(false)
}

/// The row `import_seen` keeps for a file of this digest that was refused as
/// not an activity, read off the engine's lock. The file's type is a function
/// of its bytes, so a repeat takes the refusal from that row, as a held ride is
/// taken by its digest. Which refusals hold is `settled_refusal`'s to say, the
/// same as the scan's.
pub(super) fn refused_before(digest: &str) -> Option<import_runs::Seen> {
    crate::error::with_reader(|conn| import_runs::seen(conn, digest).ok().flatten())
        .ok()
        .flatten()
        .filter(|seen| import_runs::settled_refusal(seen) == Some(Outcome::NotActivity))
}

pub(super) fn note_failure(
    progress: &mut Progress,
    name: &str,
    key: Option<String>,
    reason: Refusal,
) {
    progress.failed += 1;
    if progress.failures.len() < MAX_LISTED_FAILURES {
        progress.failures.push(Failure {
            name: name.to_string(),
            key,
            reason,
        });
    }
}

/// An entry's record with no bytes behind it.
pub(super) fn unread(
    idx: u64,
    name: String,
    outcome: Outcome,
    reason: Option<Refusal>,
) -> EntryRecord {
    EntryRecord {
        idx,
        path: name,
        size: None,
        sha256: None,
        outcome,
        activity_id: None,
        reason,
        facts: FileFacts::default(),
        rivals: Vec::new(),
        copy_of: None,
    }
}

/// Count entry `idx` and read what it is, then queue it on the batch with its
/// record, which moves run past it when the batch is written. A file whose
/// digest is not `expected`, when that is given, is failed unread.
pub(super) fn settle_entry(
    idx: u64,
    entry: Entry,
    expected: Option<&str>,
    progress: &mut Progress,
    batch: &mut Batch,
) {
    let (record, decoded, held) = match entry {
        Entry::Skipped { name } => {
            progress.skipped += 1;
            (unread(idx, name, Outcome::Unsupported, None), None, None)
        }
        Entry::Fit { name, bytes } | Entry::OtherFormat { name, bytes } => match bytes {
            Err(failure) => {
                let reason = Refusal::of_failure(failure);
                note_failure(progress, &name, None, reason.clone());
                (
                    unread(idx, name, Outcome::Unreadable, Some(reason)),
                    None,
                    None,
                )
            }
            Ok(bytes) => read_file(
                idx,
                name,
                bytes,
                expected,
                progress,
                &batch.index,
                &mut batch.firsts,
                &mut batch.wellness,
            ),
        },
    };
    batch.push(record, decoded, held);
}

/// Queue entry `idx`, which ended the app twice, on the batch as failed,
/// without reading it.
pub(super) fn settle_left_out(idx: u64, entry: Entry, progress: &mut Progress, batch: &mut Batch) {
    let name = entry_name(entry);
    let reason = Refusal::of(FfiImportReason::LeftOut);
    note_failure(progress, &name, None, reason.clone());
    let record = unread(idx, name, Outcome::Unreadable, Some(reason));
    batch.push(record, None, None);
}

/// Decode `bytes` as the format they are: a GPX or TCX by the root element at
/// their head, else a FIT.
///
/// `name` is the entry's name in the collection, which an index may list.
pub(super) fn prepare_any(
    key: &str,
    name: &str,
    bytes: &[u8],
    index: &sidecar::Index,
) -> Result<Prepared, IngestError> {
    prepare_decoded(key, name, veloq_import::read_text_ride(bytes), bytes, index)
}

/// The track of the file `bytes`, from its positions alone: what
/// [`prepare_any`] would give as `coords`, without the streams, laps and body
/// a placement has no use for.
pub(super) fn positions_any(key: &str, bytes: &[u8]) -> Result<Vec<crate::GpsPoint>, IngestError> {
    let positions: Vec<Option<(f64, f64)>> = match veloq_import::read_text_ride(bytes) {
        Some(text) => {
            let (activity, _) = text.map_err(|fault| IngestError::Storage(fault.to_string()))?;
            activity.samples.iter().map(|s| s.position).collect()
        }
        None => veloq_import::fit::read_positions(bytes).map_err(IngestError::Fit)?,
    };
    crate::net::garmin::ingest::track_of_positions(key, &positions)
}

/// [`prepare_any`] with the text decode of `bytes` already read, so a caller
/// that has classed the file by it decodes it once.
pub(super) fn prepare_decoded(
    key: &str,
    name: &str,
    text: Option<Result<(veloq_import::fit::FitActivity, &'static str), veloq_import::TextFault>>,
    bytes: &[u8],
    index: &sidecar::Index,
) -> Result<Prepared, IngestError> {
    let Some(text) = text else {
        let listing = listing_of_fit(index, name, bytes);
        return prepare_file_listed(key, bytes, listing.map(listed).as_ref());
    };
    let (activity, format) = text.map_err(|fault| IngestError::Storage(fault.to_string()))?;
    let listing = index.listing(
        name,
        Some(activity.start_unix),
        activity.totals.elapsed_secs,
    );
    prepare_activity(
        key.to_string(),
        &activity,
        listing.map(listed).as_ref(),
        format,
    )
}

/// The entry of `index` a FIT file named `name` is listed by: its name, else
/// the one whose start and length the file's own header matches.
pub(super) fn listing_of_fit<'a>(
    index: &'a sidecar::Index,
    name: &str,
    bytes: &[u8],
) -> Option<&'a sidecar::Listing> {
    index.for_file(name).or_else(|| {
        let peeked = crate::fit::peek(bytes).ok()?;
        index.for_ride(peeked.start_unix?, peeked.elapsed_secs)
    })
}

/// The row a file of this digest is held as, or the row a ride with this key
/// is held under.
pub(super) fn held_row(key: &str, digest: &str) -> Option<String> {
    if holds(key) {
        return Some(key.to_string());
    }
    crate::error::with_reader(|conn| {
        crate::persistence::ride_sources::settled_file_row(conn, digest).ok()
    })
    .ok()
    .flatten()
    .flatten()
}

/// What an index lists for a file the library already holds as `row`, and
/// which the batch writes onto that row. A text ride is decoded only when the
/// collection has an index at all, since its entry may match by start.
pub(super) fn held_text(
    row: String,
    index: &sidecar::Index,
    name: &str,
    bytes: &[u8],
) -> Option<HeldText> {
    if index.is_empty() {
        return None;
    }
    let listing = match veloq_import::read_text_ride(bytes) {
        None => listing_of_fit(index, name, bytes),
        Some(Ok((activity, _))) => index.listing(
            name,
            Some(activity.start_unix),
            activity.totals.elapsed_secs,
        ),
        Some(Err(_)) => None,
    }?;
    Some(HeldText {
        row,
        name: listing.name.clone(),
        description: listing.description.clone(),
    })
}

/// What a collection's index gives a held ride, to be written after the
/// batch's rides are stored.
pub(super) struct HeldText {
    pub(super) row: String,
    pub(super) name: Option<String>,
    pub(super) description: Option<String>,
}

/// Fill the listed name and description onto `row`, as far as the athlete's
/// own words and the row's existing name allow. A failure is logged; the ride
/// keeps the name it had.
pub(super) fn fill_listed(
    e: &mut crate::persistence::PersistentEngine,
    row: &str,
    name: Option<&str>,
    description: Option<&str>,
) {
    if let Err(error) = e.fill_listed_text(row, name, description) {
        log::warn!("veloqrs: [import] the listed names of {row} were not written: {error}");
    }
}

/// What a decoded file says about its ride.
pub(super) fn facts_of(prepared: &Prepared) -> FileFacts {
    let raw = serde_json::from_str::<serde_json::Value>(&prepared.body.raw).ok();
    let elapsed_s = raw
        .as_ref()
        .and_then(|raw| raw.get("elapsed_time").and_then(serde_json::Value::as_i64));
    let distance_m = raw
        .as_ref()
        .and_then(|raw| raw.get("distance").and_then(serde_json::Value::as_f64));
    FileFacts {
        file_type: Some(prepared.format.to_string()),
        start_utc: Some(prepared.start_unix),
        start_local: Some(prepared.identity.start_local),
        sport: Some(prepared.sport.clone()),
        elapsed_s,
        distance_m,
        device_serial: prepared.identity.device_serial,
        created_unix: prepared.identity.created_unix,
    }
}

/// Read the file `name` holds, entry `idx` of the walk, as far as the library
/// need not be written to: what it already holds or refuses is settled here,
/// and a ride to store comes back decoded. A file whose digest is not
/// `expected`, when that is given, is failed and not stored. A file an earlier
/// entry of the run held, as `firsts` records, is a copy of it and read no
/// further.
pub(super) fn read_file(
    idx: u64,
    name: String,
    bytes: Vec<u8>,
    expected: Option<&str>,
    progress: &mut Progress,
    index: &sidecar::Index,
    firsts: &mut HashMap<String, u64>,
    wellness: &mut Wellness,
) -> (EntryRecord, Option<Decoded>, Option<HeldText>) {
    let digest = file_digest(&bytes);
    if expected.is_some_and(|expected| expected != digest) {
        let reason = Refusal::of(FfiImportReason::ChangedSinceScan);
        note_failure(progress, &name, None, reason.clone());
        return (
            unread(idx, name, Outcome::Unreadable, Some(reason)),
            None,
            None,
        );
    }
    let key = file_source_key_of_digest(&digest);
    let mut record = EntryRecord {
        idx,
        path: name,
        size: u64::try_from(bytes.len()).ok(),
        sha256: Some(digest.clone()),
        outcome: Outcome::Held,
        activity_id: Some(key.clone()),
        reason: None,
        facts: FileFacts::default(),
        rivals: Vec::new(),
        copy_of: None,
    };
    match firsts.get(&digest) {
        Some(&first) if first != idx => {
            progress.copies += 1;
            record.activity_id = None;
            record.copy_of = Some(first);
            return (record, None, None);
        }
        Some(_) => {}
        None => {
            firsts.insert(digest.clone(), idx);
        }
    }
    // Read before what the library recorded of the file, so a collection
    // imported again gives its days again.
    if veloq_import::wellness_fit::is_wellness_fit(&bytes) {
        wellness.add_fit(&bytes);
        progress.not_activity += 1;
        record.outcome = Outcome::NotActivity;
        record.activity_id = None;
        record.reason = Some(Refusal::with(
            FfiImportReason::NotActivity,
            import_runs::WELLNESS_REASON,
        ));
        record.facts.file_type = crate::fit::file_type(&bytes).map(crate::fit::file_type_name);
        return (record, None, None);
    }
    if let Some(row) = held_row(&key, &digest) {
        progress.already_stored += 1;
        let held = held_text(row, index, &record.path, &bytes);
        return (record, None, held);
    }
    if let Some(refused) = refused_before(&digest) {
        progress.not_activity += 1;
        record.outcome = Outcome::NotActivity;
        record.activity_id = None;
        record.reason = refused.reason;
        record.facts = refused.facts;
        return (record, None, None);
    }
    if let Some(kind) =
        crate::fit::file_type(&bytes).filter(|kind| *kind != crate::fit::FILE_TYPE_ACTIVITY)
    {
        progress.not_activity += 1;
        record.outcome = Outcome::NotActivity;
        record.activity_id = None;
        record.reason = Some(Refusal::of(FfiImportReason::NotActivity));
        record.facts.file_type = Some(crate::fit::file_type_name(kind));
        return (record, None, None);
    }
    let text = veloq_import::read_text_ride(&bytes);
    if let Some(Err(veloq_import::TextFault::NoRecording { format })) = &text {
        progress.not_activity += 1;
        record.outcome = Outcome::NotActivity;
        record.activity_id = None;
        record.reason = Some(Refusal::of(FfiImportReason::Route));
        record.facts.file_type = Some((*format).to_string());
        return (record, None, None);
    }
    // The decode runs before the engine is taken, so the lock is held for the
    // writes alone.
    let prepared = prepare_decoded(&key, &record.path, text, &bytes, index);
    if let Err(IngestError::Fit(no_activity @ crate::fit::FitParseError::NoActivity)) = &prepared {
        progress.not_activity += 1;
        record.outcome = Outcome::NotActivity;
        record.activity_id = None;
        record.reason = Some(Refusal::of(FfiImportReason::NotActivity));
        record.facts.file_type = Some("fit".to_string());
        return (record, None, None);
    }
    if let Ok(prepared) = &prepared {
        record.facts = facts_of(prepared);
    }
    let decoded = Decoded {
        key,
        digest,
        bytes,
        prepared,
    };
    (record, Some(decoded), None)
}

/// Write one decoded file inside the batch's transaction and say what became
/// of it on its `record`. A stored ride's key joins `stored_keys`.
pub(super) fn store_decoded(
    e: &mut crate::persistence::PersistentEngine,
    record: &mut EntryRecord,
    decoded: Decoded,
    progress: &mut Progress,
    stored_keys: &mut Vec<String>,
    owed: &mut Vec<String>,
    tracked: &mut u32,
    full: &mut bool,
) {
    let Decoded {
        key,
        digest,
        bytes,
        prepared,
    } = decoded;
    let mut ambiguous = false;
    let decoded = prepared.is_ok();
    let file = crate::persistence::SourceKind::Files;
    let stored = match place_file(e, &prepared, file, &digest, &[]) {
        Placed::Held(row) | Placed::Declared(row) | Placed::Same(row) | Placed::Within(row) => {
            let linked = link_to_row_owing(
                e,
                &row,
                file,
                &bytes,
                &prepared,
                (file, digest.as_str()),
                owed,
            );
            // A race lying on its first leg names nothing of the leg.
            if let Ok(prepared) = &prepared
                && !lies_on_leg(&e.db, prepared, &row).unwrap_or(true)
            {
                fill_listed(
                    e,
                    &row,
                    prepared.listed_name.as_deref(),
                    prepared.listed_description.as_deref(),
                );
            }
            linked
        }
        Placed::New { rivals } => {
            ambiguous = !rivals.is_empty();
            record.rivals = rivals;
            settle(e, &key, Kept::Table { source: file }, &bytes, prepared)
        }
    };
    match stored {
        Ok(Ingested::Stored { tracked: has_track }) => {
            progress.stored += 1;
            progress.ambiguous += u32::from(ambiguous);
            if progress.stored_keys.len() < MAX_LISTED_KEYS {
                progress.stored_keys.push(key.clone());
            }
            if ambiguous && progress.ambiguous_keys.len() < MAX_LISTED_KEYS {
                progress.ambiguous_keys.push(key.clone());
            }
            stored_keys.push(key);
            *tracked += u32::from(has_track);
            record.outcome = if ambiguous {
                Outcome::Ambiguous
            } else {
                Outcome::Stored
            };
        }
        Ok(Ingested::AlreadyStored) => progress.already_stored += 1,
        Ok(Ingested::Linked { to }) => {
            progress.already_stored += 1;
            progress.linked += 1;
            record.outcome = Outcome::Linked;
            record.activity_id = Some(to);
        }
        Err(IngestError::EngineClosed) => {}
        Err(error) => {
            log::warn!("veloqrs: [import] {} did not store: {error}", record.path);
            if matches!(&error, IngestError::Storage(why) if why.contains("disk is full")) {
                *full = true;
            }
            let reason = refusal_of(&error, decoded);
            note_failure(progress, &record.path, Some(key), reason.clone());
            record.outcome = Outcome::Unreadable;
            record.activity_id = None;
            record.reason = Some(reason);
        }
    }
}

/// The refusal of a file whose store failed with `error`. A file that had not
/// decoded before the store was tried did not decode, whatever the error is
/// called.
pub(super) fn refusal_of(error: &IngestError, decoded: bool) -> Refusal {
    match error {
        IngestError::Fit(e) => Refusal::with(FfiImportReason::DidNotDecode, e.to_string()),
        IngestError::Undecodable(e) => Refusal::with(FfiImportReason::DidNotDecode, e.clone()),
        IngestError::Storage(e) if !decoded => {
            Refusal::with(FfiImportReason::DidNotDecode, e.clone())
        }
        IngestError::Storage(e) => Refusal::with(FfiImportReason::NotStored, e.clone()),
        IngestError::EngineClosed => Refusal::with(FfiImportReason::NotStored, error.to_string()),
    }
}
