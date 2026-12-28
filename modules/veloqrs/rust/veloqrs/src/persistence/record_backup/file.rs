//! Writing a record into its ZIP, sealed or not, and reading one back: the
//! version check, the conversion of a legacy database, and the engine's export.

use super::*;

/// A writer that stops at the size a restore will read, so a record the
/// restore would refuse is refused when it is written.
pub(super) struct BoundedWriter<W> {
    pub(super) inner: W,
    pub(super) written: u64,
}

impl<W: std::io::Write> std::io::Write for BoundedWriter<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let next = self.written + buf.len() as u64;
        if next > RECORD_JSON_LIMIT {
            self.written = next;
            return Err(std::io::Error::other("record over the size limit"));
        }
        let n = self.inner.write(buf)?;
        self.written += n as u64;
        Ok(n)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

/// Write `payload` into `writer` as the record zip: one deflated `record.json`.
pub(super) fn write_record_zip_into<W: std::io::Write + Seek>(
    payload: &RecordPayload,
    writer: W,
) -> Result<W, String> {
    let mut zip = zip::ZipWriter::new(writer);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(6));
    zip.start_file("record.json", options)
        .map_err(|e| e.to_string())?;
    let mut bounded = BoundedWriter {
        inner: &mut zip,
        written: 0,
    };
    serde_json::to_writer(&mut bounded, payload).map_err(|e| {
        if bounded.written > RECORD_JSON_LIMIT {
            format!("Record backup is over the {RECORD_JSON_LIMIT} byte size limit")
        } else {
            e.to_string()
        }
    })?;
    zip.finish().map_err(|e| e.to_string())
}

/// The record zip of `payload`, in memory.
pub(crate) fn record_zip_bytes(payload: &RecordPayload) -> Result<Vec<u8>, String> {
    write_record_zip_into(payload, std::io::Cursor::new(Vec::new()))
        .map(std::io::Cursor::into_inner)
}

/// Write one deflated JSON entry beside `path`, ready to replace it.
pub(super) fn stage_record_zip(
    payload: &RecordPayload,
    path: &str,
) -> Result<tempfile::NamedTempFile, String> {
    let mut temporary = record_temporary(Path::new(path))?;
    write_record_zip_into(payload, temporary.as_file_mut())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    Ok(temporary)
}

/// Write one deflated JSON entry, replacing the destination after completion.
pub(crate) fn write_record_zip(payload: &RecordPayload, path: &str) -> Result<(), String> {
    stage_record_zip(payload, path)?
        .persist(path)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Whether the athlete stopped the run, as the error that ends it.
pub(super) fn stop_if_cancelled(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        return Err(super::super::export::JOB_CANCELLED.to_string());
    }
    Ok(())
}

/// The record zip bytes sealed as a record container, in memory.
pub(super) fn seal_record_zip(
    plaintext: &[u8],
    sealing: &super::super::seal::Sealing,
    rng: &mut dyn super::super::seal::Randomness,
) -> Result<Vec<u8>, String> {
    super::super::seal::seal(plaintext, super::super::seal::Kind::Record, sealing, rng)
        .map_err(|e| e.to_string())
}

/// The sealed container of a record zip held in memory, in a file beside its
/// destination, ready to replace it.
pub(super) fn stage_sealed_record(
    plaintext: &[u8],
    sealing: &super::super::seal::Sealing,
    sealed_path: &Path,
) -> Result<tempfile::NamedTempFile, String> {
    let sealed = seal_record_zip(plaintext, sealing, &mut super::super::seal::OsRandom)?;
    let mut temporary = record_temporary(sealed_path)?;
    std::io::Write::write_all(temporary.as_file_mut(), &sealed).map_err(|e| e.to_string())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    Ok(temporary)
}

/// The record `payload` as the sealed container a record backup writes,
/// returned as bytes. The plain zip it is sealed from stays in memory.
///
/// # Errors
///
/// Fails when the record cannot be written or sealed.
pub(crate) fn sealed_record_bytes(
    payload: &RecordPayload,
    sealing: &super::super::seal::Sealing,
    rng: &mut dyn super::super::seal::Randomness,
) -> Result<Vec<u8>, String> {
    seal_record_zip(&record_zip_bytes(payload)?, sealing, rng)
}

/// Publish under the engine lock so a wipe either removes or refuses the file.
/// A stop that lands while the lock is awaited drops the temporary unrenamed,
/// so the destination keeps whatever it held before.
///
/// The record goes out as a sealed container under the destination's `.sealed`
/// name and the plain zip of that name is removed once the sealed file is in
/// place, so no plain copy of a sealed library is left beside it.
pub(super) fn write_record_zip_for(
    install: u64,
    payload: &RecordPayload,
    path: &str,
    cancel: &AtomicBool,
    sealing: &super::super::seal::Sealing,
) -> Result<(), String> {
    let plaintext = record_zip_bytes(payload)?;
    let sealed_path = PathBuf::from(record_output_path(path, true));
    let sealed = stage_sealed_record(&plaintext, sealing, &sealed_path)?;
    check_sealed_record(sealed.path(), &plaintext, sealing)?;
    drop(plaintext);
    publish_record(install, cancel, || {
        sealed.persist(&sealed_path).map_err(|e| e.to_string())?;
        if sealed_path != Path::new(path) {
            match std::fs::remove_file(path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.to_string()),
            }
        }
        Ok(())
    })
}

/// What a run answers when the sealed record it wrote does not open again.
pub(crate) const SEALED_DID_NOT_OPEN: &str =
    "The sealed backup did not open again, so the previous backup was kept";

/// Read the staged sealed file back from disk and open it with the data key.
/// It replaces the previous backup only when it opens to the same record under
/// the same key id and wraps, so a backup that does not open never overwrites
/// one that does.
pub(super) fn check_sealed_record(
    path: &Path,
    plaintext: &[u8],
    sealing: &super::super::seal::Sealing,
) -> Result<(), String> {
    let refused = || SEALED_DID_NOT_OPEN.to_string();
    let bytes = std::fs::read(path).map_err(|_| refused())?;
    let opened =
        super::super::seal::open_with_dek(&bytes, sealing.dek.clone()).map_err(|_| refused())?;
    let same = opened.plaintext == plaintext
        && opened.sealing.key_id == sealing.key_id
        && opened.sealing.wraps == sealing.wraps;
    if same { Ok(()) } else { Err(refused()) }
}

pub(super) fn publish_record(
    install: u64,
    cancel: &AtomicBool,
    publish: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    super::super::with_persistent_engine_for(install, |_| {
        stop_if_cancelled(cancel)?;
        publish()
    })
    .unwrap_or_else(|| Err("The library changed while the backup was written".to_string()))
}

/// Read a plain record zip and reject versions this build cannot restore.
#[cfg(test)]
pub(crate) fn read_record_zip(path: &str) -> Result<RecordPayload, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    read_record_archive(zip::ZipArchive::new(file).map_err(|e| e.to_string())?, true)
}

/// A record read from a file, and whether the file was a sealed container.
#[derive(Debug)]
pub(crate) struct OpenedRecord {
    pub payload: RecordPayload,
    pub sealed: bool,
    /// The data key and wraps of a sealed file, which also opens the ride packs
    /// sealed beside it. `None` for a plain zip.
    pub sealing: Option<super::super::seal::Sealing>,
}

/// Read a record file of either kind. The first bytes decide, never the name:
/// `VQSEALED` is a sealed container, which opens with `secret`, and anything
/// else is the plain zip, which restores without one.
///
/// A secret is tried as given and then as a recovery key, which the athlete
/// types back with the spacing and case they wrote it down in.
pub(crate) fn read_record_file(path: &str, secret: Option<&[u8]>) -> Result<OpenedRecord, String> {
    read_record_file_by(path, |bytes| {
        match secret.filter(|secret| !secret.is_empty()) {
            Some(secret) => open_with_typed_secret(bytes, secret).map_err(seal_refusal),
            None => Err(SEALED_NEEDS_SECRET.to_string()),
        }
    })
}

pub(super) fn open_with_typed_secret(
    bytes: &[u8],
    secret: &[u8],
) -> Result<super::super::seal::Opened, super::super::seal::SealError> {
    match super::super::seal::open(bytes, secret) {
        Err(super::super::seal::SealError::WrongSecret) => {
            let Ok(text) = std::str::from_utf8(secret) else {
                return Err(super::super::seal::SealError::WrongSecret);
            };
            if super::super::seal::normalise_recovery_key(text).as_bytes() == secret {
                return Err(super::super::seal::SealError::WrongSecret);
            }
            super::super::seal::open_with_recovery_key(bytes, text)
        }
        other => other,
    }
}

/// The same read for a restore that holds the platform key and no typed
/// secret. A plain zip reads without it, and a sealed file with no platform
/// wrap the key opens is refused as a wrong secret.
pub(crate) fn read_record_file_with_platform_key(
    path: &str,
    key: &super::super::seal::PlatformKey,
) -> Result<OpenedRecord, String> {
    read_record_file_by(path, |bytes| {
        super::super::seal::open_with_platform_key(bytes, key).map_err(seal_refusal)
    })
}

/// The id of the data key a sealed file is sealed under, read from its header,
/// or `None` for a file that is not sealed. A file that is a zip holding a
/// sealed record, as an encrypted export does, is read at that record.
pub(crate) fn sealed_key_id(path: &str) -> Result<Option<[u8; 8]>, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.by_ref()
        .take(RECORD_SEALED_LIMIT)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if !bytes.starts_with(super::super::seal::MAGIC) {
        if super::super::archive_import::archive_form(Path::new(path))
            != super::super::archive_import::ArchiveForm::Encrypted
        {
            return Ok(None);
        }
        file.rewind().map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        bytes =
            super::super::archive_import::sealed_record_object(&mut archive, RECORD_SEALED_LIMIT)?;
    }
    super::super::seal::key_id(&bytes)
        .map(Some)
        .map_err(|e| e.to_string())
}

pub(super) fn seal_refusal(error: super::super::seal::SealError) -> String {
    match error {
        super::super::seal::SealError::WrongSecret => SEALED_WRONG_SECRET.to_string(),
        other => other.to_string(),
    }
}

pub(super) fn read_record_file_by(
    path: &str,
    open: impl FnOnce(&[u8]) -> Result<super::super::seal::Opened, String>,
) -> Result<OpenedRecord, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut magic = [0u8; 8];
    let is_sealed = file.read_exact(&mut magic).is_ok() && &magic == super::super::seal::MAGIC;
    file.rewind().map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    if is_sealed {
        file.take(RECORD_SEALED_LIMIT)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
    } else {
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        match super::super::archive_import::form_of_archive(&mut archive) {
            super::super::archive_import::ArchiveForm::Encrypted => {
                bytes = super::super::archive_import::sealed_record_object(
                    &mut archive,
                    RECORD_SEALED_LIMIT,
                )?;
            }
            form => {
                // A library export holds the record beside its rides; any
                // other zip is the record alone.
                let alone = form != super::super::archive_import::ArchiveForm::Decrypted;
                return read_record_archive(archive, alone).map(|payload| OpenedRecord {
                    payload,
                    sealed: false,
                    sealing: None,
                });
            }
        }
    }
    let opened = open(&bytes)?;
    if opened.kind != super::super::seal::Kind::Record {
        return Err("This sealed file is not a record backup".to_string());
    }
    let inner =
        zip::ZipArchive::new(std::io::Cursor::new(opened.plaintext)).map_err(|e| e.to_string())?;
    read_record_archive(inner, true).map(|payload| OpenedRecord {
        payload,
        sealed: true,
        sealing: Some(opened.sealing),
    })
}

/// The record in `archive`. `alone` demands it be the archive's only entry,
/// which a record backup is and a library export is not.
pub(crate) fn read_record_archive<R: Read + Seek>(
    mut archive: zip::ZipArchive<R>,
    alone: bool,
) -> Result<RecordPayload, String> {
    if alone && archive.len() != 1 {
        return Err("Record backup must contain one entry".to_string());
    }
    let entry = archive.by_name("record.json").map_err(|e| e.to_string())?;
    let too_large = || format!("Record backup is over the {RECORD_JSON_LIMIT} byte size limit");
    if entry.size() > RECORD_JSON_LIMIT {
        return Err(too_large());
    }
    // The declared size is the archive's own claim, so the read is bounded too.
    let mut json = Vec::new();
    entry
        .take(RECORD_JSON_LIMIT + 1)
        .read_to_end(&mut json)
        .map_err(|e| e.to_string())?;
    if json.len() as u64 > RECORD_JSON_LIMIT {
        return Err(too_large());
    }
    let payload: RecordPayload = serde_json::from_slice(&json).map_err(|e| e.to_string())?;
    check_record_version(payload.version)?;
    Ok(payload)
}

/// Refuse a record format this build cannot restore, whichever path the
/// payload arrived by.
pub(crate) fn check_record_version(version: u32) -> Result<(), String> {
    if version > RECORD_VERSION {
        return Err(format!(
            "Record backup version {version} is newer than supported version {RECORD_VERSION}"
        ));
    }
    if version != RECORD_VERSION {
        return Err(format!("Unsupported record backup version {version}"));
    }
    Ok(())
}

/// Export a live database without exposing its mirror tables, refusing the
/// final rename once `install` is no longer the open library.
pub(super) fn write_record_from_database(
    install: u64,
    source_path: &str,
    dest_path: &str,
    scope: RecordScope,
    cancel: &AtomicBool,
    sealing: &super::super::seal::Sealing,
) -> Result<(), String> {
    stop_if_cancelled(cancel)?;
    let payload = {
        // Taken before the connection opens so it drops after it closes: the
        // read is one snapshot, and the suspension waits for it to end.
        let _read = super::super::suspension::begin_read()
            .ok_or_else(|| "The backup was refused while the engine is suspended".to_string())?;
        let db = super::super::library_file::open_library(
            source_path,
            super::super::library_file::Access::ReadOnly,
        )
        .map_err(|e| e.to_string())?;
        db.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|e| e.to_string())?;
        db.execute_batch("BEGIN DEFERRED")
            .map_err(|e| e.to_string())?;
        let payload = collect_record_payload_for(&db, scope)?;
        db.execute_batch("COMMIT").map_err(|e| e.to_string())?;
        payload
    };
    stop_if_cancelled(cancel)?;
    write_record_zip_for(install, &payload, dest_path, cancel, sealing)
}

/// Settings that belong to a connection and not to the file, applied to every
/// connection that reads a file from outside the app: the file's own schema
/// code is not trusted, its cells are bounds-checked, and nothing is
/// memory-mapped.
pub(in crate::persistence) fn harden_foreign_connection(db: &Connection) -> rusqlite::Result<()> {
    db.set_db_config(
        rusqlite::config::DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA,
        false,
    )?;
    db.set_db_config(rusqlite::config::DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    db.pragma_update(None, "cell_size_check", "ON")?;
    db.query_row("PRAGMA mmap_size = 0", [], |_| Ok(()))
}

/// Make a copy of an outside file safe to hand to the engine: refuse one whose
/// structure is damaged or that holds a view or a virtual table, and drop every
/// trigger, since none of the author's can be told from the app's own by name.
/// Constraint violations alone do not refuse it, so a slightly damaged backup
/// that converts today still does.
fn sanitise_foreign_copy(copy_path: &Path) -> Result<(), String> {
    let db = super::super::library_file::open_foreign(
        copy_path,
        super::super::library_file::Access::Create,
    )
    .map_err(|e| e.to_string())?;
    harden_foreign_connection(&db).map_err(|e| e.to_string())?;
    let mut check = db
        .prepare("PRAGMA quick_check")
        .map_err(|e| e.to_string())?;
    let findings: Vec<String> = check
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    drop(check);
    let structural = findings.iter().any(|line| {
        line != "ok"
            && !line.starts_with("NULL value in ")
            && !line.starts_with("CHECK constraint failed")
    });
    if structural {
        return Err("The backup file is damaged".to_string());
    }
    let mut stored = db
        .prepare(
            "SELECT type, name, sql FROM sqlite_master WHERE type IN ('view', 'trigger', 'table')",
        )
        .map_err(|e| e.to_string())?;
    let rows: Vec<(String, String, Option<String>)> = stored
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    drop(stored);
    let mut triggers = Vec::new();
    for (kind, name, sql) in rows {
        match kind.as_str() {
            "view" => return Err("The backup file holds a view".to_string()),
            "table"
                if sql.as_deref().is_some_and(|sql| {
                    sql.trim_start()
                        .to_uppercase()
                        .starts_with("CREATE VIRTUAL")
                }) =>
            {
                return Err("The backup file holds a virtual table".to_string());
            }
            "trigger" => triggers.push(name),
            _ => {}
        }
    }
    for name in triggers {
        db.execute_batch(&format!("DROP TRIGGER \"{}\"", name.replace('"', "\"\"")))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Migrate an older SQLite backup in a temporary copy, then export its record.
pub(crate) fn convert_legacy_database(source_path: &str, dest_path: &str) -> Result<(), String> {
    let directory = conversion_directory(Path::new(dest_path))?;
    let copy_path = directory.path().join("import.db");
    let source = super::super::library_file::open_foreign(
        source_path,
        super::super::library_file::Access::ReadOnly,
    )
    .map_err(|e| e.to_string())?;
    let mut copy = super::super::library_file::open_foreign(
        &copy_path,
        super::super::library_file::Access::Create,
    )
    .map_err(|e| e.to_string())?;
    let backup = rusqlite::backup::Backup::new(&source, &mut copy).map_err(|e| e.to_string())?;
    backup
        .run_to_completion(100, std::time::Duration::from_millis(10), None)
        .map_err(|e| e.to_string())?;
    drop(backup);
    drop(copy);
    sanitise_foreign_copy(&copy_path)?;
    let engine =
        PersistentEngine::open_foreign(copy_path.to_str().ok_or("Invalid temporary path")?)
            .map_err(|e| e.to_string())?;
    let payload = collect_record_payload(&engine.db)?;
    write_record_zip(&payload, dest_path)
}

impl PersistentEngine {
    /// Export the record on a worker thread, independent of the JS thread.
    ///
    /// `install` is the library the backup was asked of, and the zip is only
    /// put in place while it is still the one open.
    ///
    /// `scope` is where the zip is going, which decides what it leaves out.
    ///
    /// `cancel` is the run's own latch. Set, the worker stops at its next stage
    /// and the destination is left as it was.
    pub fn record_backup_background(
        &self,
        dest_path: &str,
        scope: RecordScope,
        install: u64,
        cancel: Arc<AtomicBool>,
        seal: super::super::seal::Sealing,
    ) -> super::super::BackupHandle {
        let source_path = self.db_path.clone();
        let dest_path = dest_path.to_string();
        let (tx, rx) = std::sync::mpsc::channel();
        crate::threads::spawn_named("veloq-record", move || {
            let result = write_record_from_database(
                install,
                &source_path,
                &dest_path,
                scope,
                &cancel,
                &seal,
            );
            let _ = tx.send(result);
        });
        super::super::BackupHandle { receiver: rx }
    }

    /// The record a whole backup of this library carries, as the JSON a
    /// restore reads. Test-only, behind `synthetic`.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn record_backup_json(&self) -> Result<String, String> {
        serde_json::to_string(&collect_record_payload(&self.db)?).map_err(|e| e.to_string())
    }
}
