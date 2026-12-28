//! A collection a linked browser sends to the phone.
//!
//! The browser sends one file (an archive, a compressed file or a ride file,
//! any the walk reads) as binary frames on the data channel, after asking `import.begin` over the text
//! channel. Each frame is appended to a spool file under the files root as it
//! arrives and is not kept in memory past the write. The page keeps nothing but
//! its file handle, so after a dropped link only the phone knows how much
//! arrived: `import.begin` for the same digest answers the length of the spool
//! already there, and the page sends the rest.
//!
//! `import.commit` checks the whole spool against the digest `begin` named and
//! hands the file to a scan, which classes each entry and stores nothing; a
//! spool that does not match is deleted. The page reads the scan's preview and
//! stores what it found only when the athlete confirms it, through
//! `import.confirm`. Each step answers under the import id `begin` gave, so the
//! page asks after its own import and no other. A spool nobody commits, and an
//! archive nobody confirms, is deleted by [`sweep`] when it has not been
//! written to for a day.
//!
//! An inbound frame is `[u8 version, u8 flags, u32 import id, u32 seq, bytes]`,
//! the numbers big-endian like a reply frame's, with at most [`MAX_PAYLOAD`]
//! bytes after the header. `seq` counts from 0 for each `begin`, and a frame
//! is appended only when it is the next one expected, so a frame that was
//! lost, repeated or reordered is dropped and the spool is never written
//! out of place.

use crate::poison::Recover;
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde::Deserialize;

use crate::persistence::library_key::LibraryKeyMaterial;

use super::digest::Sha256Stream;
use super::spool_seal::{self, Appender};

/// The directory under the files root the spools live in.
pub const IMPORTS: &str = "imports";

/// The most bytes of the archive one frame carries.
pub const MAX_PAYLOAD: usize = veloq_link::frames::IMPORT_PAYLOAD_BYTES;

/// The bytes before the payload.
pub const HEADER_BYTES: usize = veloq_link::frames::IMPORT_HEADER_BYTES;

/// The frame layout this build reads.
pub const FRAME_VERSION: u8 = veloq_link::frames::FRAME_VERSION;

/// The largest archive the phone sends back out.
pub const MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;

/// The largest size a begin may name: the largest whole number a JSON number
/// carries exactly. The free-space check bounds an archive well before this.
pub const MAX_BEGIN_BYTES: u64 = (1 << 53) - 1;

/// How long a spool may go unwritten before [`sweep`] deletes it.
pub const STALE_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

/// The free space an import leaves untouched, owned by the walk that copies
/// archives to storage so both stop at one line.
pub use veloq_import::space::FREE_SPACE_MARGIN;

/// What a begin refused for lack of room starts its error with, followed by
/// the bytes free on the phone's volume, so the page can draw the figure.
pub const NO_ROOM: &str = "no room on the phone: ";

/// The longest name a begin carries.
const MAX_NAME_BYTES: usize = 255;

/// The committed imports kept by id. The oldest is forgotten past this, and its
/// status then answers idle.
const MAX_HANDED: usize = 64;

/// What `import.begin` asks.
#[derive(Debug, Clone, Deserialize)]
pub struct Begin {
    /// The archive's name on the athlete's computer, which says what it is.
    pub name: String,
    pub size: u64,
    /// The lowercase hex SHA-256 of the whole archive.
    pub sha256: String,
}

/// What `import.begin` answers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Begun {
    pub import_id: u32,
    /// The bytes of this archive already on the phone.
    pub offset: u64,
}

/// What became of one inbound frame.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Frame {
    Appended,
    Dropped(&'static str),
}

/// One import in progress.
struct Import {
    id: u32,
    /// The fingerprint of the browser that began it, the only one whose
    /// frames, commit and cancel it takes.
    browser: String,
    sha256: String,
    size: u64,
    received: u64,
    next_seq: u32,
    /// The extension the archive is handed over under, which the walk reads
    /// to know what it is.
    extension: &'static str,
    part: PathBuf,
    sink: Sink,
}

/// Where an import's bytes go: straight to the spool, or sealed under the
/// library key when the process holds one.
enum Sink {
    Plain(File),
    Sealed(Appender, LibraryKeyMaterial),
}

/// Where an import stands, by its id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stage {
    /// Its bytes are still arriving.
    Receiving,
    /// Its archive is whole and the phone is scanning it.
    Scanning,
    /// The scan ended as run `run_id`, which the preview reads and a confirm
    /// stores.
    Scanned { run_id: i64, confirmed: bool },
    /// The scan stopped before its end and left nothing.
    Halted(crate::net::import::Halt),
    /// Its archive is a library export, being restored as one.
    Restoring,
    /// The restore of a library export ended.
    Restored(Result<crate::net::import::Progress, crate::net::import::Halt>),
}

/// An import whose archive is whole, from its commit on.
struct Handed {
    id: u32,
    browser: String,
    /// The archive as the scan reads it.
    path: PathBuf,
    stage: Stage,
}

/// The imports in progress and a count of the frames dropped.
#[derive(Default)]
pub struct Spools {
    /// The library key the process holds, which seals a new spool. Refreshed
    /// by each begin.
    key: Option<LibraryKeyMaterial>,
    last_id: u32,
    imports: Vec<Import>,
    handed: std::collections::VecDeque<Handed>,
    dropped: u64,
}

pub(super) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn is_digest(text: &str) -> bool {
    text.len() == 64
        && text
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

/// The extension a name says its file has, among those the walk reads.
fn extension_of(name: &str) -> Option<&'static str> {
    veloq_import::walk::readable_row(name).map(|row| row.suffix.trim_start_matches('.'))
}

pub(super) use veloq_import::space::free_space;

fn spool_dir(root: &Path) -> PathBuf {
    root.join(IMPORTS)
}

impl Spools {
    const fn new() -> Self {
        Self {
            key: None,
            last_id: 0,
            imports: Vec::new(),
            handed: std::collections::VecDeque::new(),
            dropped: 0,
        }
    }

    /// Where import `id` stands, `None` for an id this registry does not hold.
    pub fn stage(&self, id: u32) -> Option<Stage> {
        if self.imports.iter().any(|import| import.id == id) {
            return Some(Stage::Receiving);
        }
        self.handed
            .iter()
            .find(|handed| handed.id == id)
            .map(|handed| handed.stage.clone())
    }

    /// Keep import `id` of `browser`, whose archive at `path` a scan is about
    /// to read.
    pub fn hand(&mut self, browser: &str, id: u32, path: PathBuf) {
        self.hand_as(browser, id, path, Stage::Scanning);
    }

    /// Keep import `id` of `browser`, whose archive at `path` starts at `stage`.
    fn hand_as(&mut self, browser: &str, id: u32, path: PathBuf, stage: Stage) {
        if self.handed.len() >= MAX_HANDED {
            self.handed.pop_front();
        }
        self.handed.push_back(Handed {
            id,
            browser: browser.to_owned(),
            path,
            stage,
        });
    }

    /// Record how the restore of import `id` ended.
    fn restored(
        &mut self,
        id: u32,
        ended: Result<crate::net::import::Progress, crate::net::import::Halt>,
    ) {
        if let Some(handed) = self.handed.iter_mut().find(|handed| handed.id == id) {
            handed.stage = Stage::Restored(ended);
        }
    }

    /// Record how the scan of import `id` ended: as run `run_id`, or halted.
    /// An import cancelled while it scanned is no longer held and stays gone,
    /// and the answer is then false.
    pub fn scanned(&mut self, id: u32, ended: Result<i64, crate::net::import::Halt>) -> bool {
        let Some(handed) = self.handed.iter_mut().find(|handed| handed.id == id) else {
            return false;
        };
        handed.stage = match ended {
            Ok(run_id) => Stage::Scanned {
                run_id,
                confirmed: false,
            },
            Err(halt) => Stage::Halted(halt),
        };
        true
    }

    /// The scanned run of `browser`'s import `id`, for its confirm.
    pub fn run_to_confirm(&self, browser: &str, id: u32) -> Result<i64, String> {
        let handed = self
            .handed
            .iter()
            .find(|handed| handed.id == id && handed.browser == browser)
            .ok_or("no such import")?;
        match handed.stage {
            Stage::Scanned { run_id, .. } => Ok(run_id),
            Stage::Scanning | Stage::Receiving => Err("the import is still being scanned".into()),
            Stage::Halted(_) => Err("the scan of this import stopped before its end".into()),
            Stage::Restoring | Stage::Restored(_) => {
                Err("the import is a library export, restored without a preview".into())
            }
        }
    }

    /// Mark import `id` confirmed, so a cancel no longer deletes what the job
    /// reads.
    pub fn confirmed(&mut self, id: u32) {
        if let Some(handed) = self.handed.iter_mut().find(|handed| handed.id == id)
            && let Stage::Scanned { confirmed, .. } = &mut handed.stage
        {
            *confirmed = true;
        }
    }

    /// Frames dropped since this registry began.
    pub fn dropped(&self) -> u64 {
        self.dropped
    }

    /// Begin, or resume, the import of the archive `ask` names for `browser`.
    /// The answer's offset is the length of a spool of that digest already
    /// under `root`, 0 for a new one. Any import of the same digest begun
    /// before is replaced, so only the newest id takes frames. A browser has
    /// one import in flight: a begin for another digest is refused until that
    /// one is committed or cancelled. A begin whose bytes still to come do not
    /// fit in the free space less [`FREE_SPACE_MARGIN`] is refused.
    pub fn begin(&mut self, root: &Path, browser: &str, ask: &Begin) -> Result<Begun, String> {
        let free = free_space(root);
        self.begin_with_free(root, browser, ask, free)
    }

    /// [`Spools::begin`] with the free space on the volume given, `None` when
    /// it cannot be read, which skips that check.
    pub(crate) fn begin_with_free(
        &mut self,
        root: &Path,
        browser: &str,
        ask: &Begin,
        free: Option<u64>,
    ) -> Result<Begun, String> {
        if !is_digest(&ask.sha256) {
            return Err("sha256 is not 64 lowercase hex digits".into());
        }
        if ask.size == 0 || ask.size > MAX_BEGIN_BYTES {
            return Err(format!("size must be 1 to {MAX_BEGIN_BYTES} bytes"));
        }
        if ask.name.len() > MAX_NAME_BYTES {
            return Err("name is too long".into());
        }
        let extension = extension_of(&ask.name).ok_or(
            "only a FIT, GPX or TCX file, or an archive or compressed file of them, can be imported",
        )?;

        if self
            .imports
            .iter()
            .any(|held| held.browser == browser && held.sha256 != ask.sha256)
        {
            return Err("another import from this browser is in progress".into());
        }
        let dir = spool_dir(root);
        let part = dir.join(format!("{}.part", ask.sha256));
        // A spool of the other kind, left from before the key was held or lost, is deleted.
        if part.exists() && spool_seal::is_sealed(&part) != self.key.is_some() {
            std::fs::remove_file(&part).map_err(|error| error.to_string())?;
        }
        let on_disk = if self.key.is_some() {
            0
        } else {
            std::fs::metadata(&part)
                .map(|meta| meta.len())
                .ok()
                .filter(|len| *len <= ask.size)
                .unwrap_or(0)
        };
        if let Some(free) = free
            && free.saturating_sub(FREE_SPACE_MARGIN) < ask.size - on_disk
        {
            return Err(format!("{NO_ROOM}{free} bytes free"));
        }
        self.imports.retain(|held| held.sha256 != ask.sha256);
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let (sink, offset) = if let Some(key) = &self.key {
            let (appender, offset) =
                Appender::open(&part, key, ask.size).map_err(|error| error.to_string())?;
            (Sink::Sealed(appender, key.clone()), offset)
        } else {
            let held = std::fs::metadata(&part).map_or(0, |meta| meta.len());
            if held > ask.size {
                std::fs::remove_file(&part).map_err(|error| error.to_string())?;
            }
            let file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&part)
                .map_err(|error| error.to_string())?;
            let offset = file.metadata().map_err(|error| error.to_string())?.len();
            (Sink::Plain(file), offset)
        };

        self.last_id = self.last_id.wrapping_add(1).max(1);
        let import_id = self.last_id;
        self.imports.push(Import {
            id: import_id,
            browser: browser.to_owned(),
            sha256: ask.sha256.clone(),
            size: ask.size,
            received: offset,
            next_seq: 0,
            extension,
            part,
            sink,
        });
        Ok(Begun { import_id, offset })
    }

    /// Append one inbound frame from `browser` to its spool when it is the
    /// next one that browser's import expects. Anything else is dropped and
    /// counted.
    pub fn frame(&mut self, browser: &str, bytes: &[u8]) -> Frame {
        let outcome = self.append(browser, bytes);
        if matches!(outcome, Frame::Dropped(_)) {
            self.dropped += 1;
        }
        outcome
    }

    fn append(&mut self, browser: &str, bytes: &[u8]) -> Frame {
        if bytes.len() <= HEADER_BYTES || bytes.len() > HEADER_BYTES + MAX_PAYLOAD {
            return Frame::Dropped("a frame carries 1 to 16 KiB after its header");
        }
        if bytes[0] != FRAME_VERSION {
            return Frame::Dropped("unknown frame version");
        }
        let id = u32::from_be_bytes([bytes[2], bytes[3], bytes[4], bytes[5]]);
        let seq = u32::from_be_bytes([bytes[6], bytes[7], bytes[8], bytes[9]]);
        let payload = &bytes[HEADER_BYTES..];
        let Some(import) = self
            .imports
            .iter_mut()
            .find(|import| import.id == id && import.browser == browser)
        else {
            return Frame::Dropped("no such import for this browser");
        };
        if seq != import.next_seq {
            return Frame::Dropped("not the next frame");
        }
        if import.received + payload.len() as u64 > import.size {
            return Frame::Dropped("past the size begun");
        }
        let written = match &mut import.sink {
            Sink::Plain(file) => file.write_all(payload),
            Sink::Sealed(appender, _) => appender.push(payload),
        };
        if written.is_err() {
            return Frame::Dropped("the spool could not be written");
        }
        import.received += payload.len() as u64;
        import.next_seq += 1;
        Frame::Appended
    }

    fn position(&self, browser: &str, id: u32) -> Result<usize, String> {
        self.imports
            .iter()
            .position(|import| import.id == id && import.browser == browser)
            .ok_or_else(|| "no such import".to_owned())
    }

    /// Take import `id` out of the registry for a commit, so the hash and the
    /// hand-over run without the registry held. An import not yet whole stays.
    fn take(&mut self, browser: &str, id: u32) -> Result<Import, String> {
        let at = self.position(browser, id)?;
        let import = &self.imports[at];
        if import.received != import.size {
            return Err(format!(
                "incomplete: {} of {} bytes",
                import.received, import.size
            ));
        }
        Ok(self.imports.remove(at))
    }

    /// Put back an import a commit took and did not finish. One whose spool is
    /// gone, or whose digest has since been begun again, is not put back.
    fn restore(&mut self, import: Import) {
        if import.part.exists() && self.imports.iter().all(|held| held.sha256 != import.sha256) {
            self.imports.push(import);
        }
    }

    /// Check the spool of import `id` against its digest and give the file to
    /// `hand_over`, under a name that says what it is. A spool that does not
    /// match is deleted. A spool not yet whole, or one `hand_over` refuses, is
    /// kept for a later commit. Returns the path handed over.
    pub fn commit(
        &mut self,
        browser: &str,
        id: u32,
        hand_over: impl FnOnce(&Path) -> Result<(), String>,
    ) -> Result<PathBuf, String> {
        let import = self.take(browser, id)?;
        match finish(import, digest_of, hand_over) {
            Ok(ready) => Ok(ready),
            Err((kept, error)) => {
                if let Some(import) = kept {
                    self.restore(*import);
                }
                Err(error)
            }
        }
    }

    /// Forget the imports `browser` began, deleting their spools and every
    /// archive not confirmed. Imports of other browsers stay.
    pub fn forget(&mut self, browser: &str) {
        let (gone, kept): (Vec<Import>, Vec<Import>) = std::mem::take(&mut self.imports)
            .into_iter()
            .partition(|import| import.browser == browser);
        self.imports = kept;
        for import in gone {
            let _ = std::fs::remove_file(&import.part);
        }
        self.handed.retain(|handed| {
            if handed.browser != browser {
                return true;
            }
            if !matches!(
                handed.stage,
                Stage::Scanned {
                    confirmed: true,
                    ..
                } | Stage::Restoring
            ) {
                let _ = std::fs::remove_file(&handed.path);
            }
            false
        });
    }

    /// Discard import `id`: delete its spool, or the archive it scanned and
    /// nothing was stored from. An import the athlete confirmed is stopped
    /// with `import.stop`, not cancelled. Answers whether it was scanning, so
    /// the caller stops the scan.
    pub fn cancel(&mut self, browser: &str, id: u32) -> Result<Cancelled, String> {
        if let Ok(at) = self.position(browser, id) {
            let import = self.imports.remove(at);
            std::fs::remove_file(&import.part).map_err(|error| error.to_string())?;
            return Ok(Cancelled::Spool);
        }
        let at = self
            .handed
            .iter()
            .position(|handed| handed.id == id && handed.browser == browser)
            .ok_or("no such import")?;
        if matches!(
            self.handed[at].stage,
            Stage::Scanned {
                confirmed: true,
                ..
            } | Stage::Restoring
        ) {
            return Err("the import was confirmed: stop it instead".into());
        }
        let handed = self.handed.remove(at).ok_or("no such import")?;
        match std::fs::remove_file(&handed.path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
        Ok(if handed.stage == Stage::Scanning {
            Cancelled::Scan
        } else {
            Cancelled::Archive
        })
    }
}

/// What a cancel discarded.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cancelled {
    /// The bytes received so far.
    Spool,
    /// An archive a scan was still reading.
    Scan,
    /// An archive scanned and not confirmed.
    Archive,
}

/// The commit of an import already taken out of the registry: hash its spool,
/// compare, rename and hand it over. On failure the import comes back with the
/// error when its spool is still whole enough to commit again.
fn finish(
    import: Import,
    digest: impl FnOnce(&Path) -> std::io::Result<[u8; 32]>,
    hand_over: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<PathBuf, (Option<Box<Import>>, String)> {
    if let Sink::Sealed(_, key) = &import.sink {
        return finish_sealed(import.part.clone(), key.clone(), import, digest, hand_over);
    }
    let digest = match digest(&import.part) {
        Ok(digest) => digest,
        Err(error) => return Err((Some(Box::new(import)), error.to_string())),
    };
    if hex(&digest) != import.sha256 {
        let _ = std::fs::remove_file(&import.part);
        return Err((
            None,
            "checksum mismatch: the archive was not received intact".into(),
        ));
    }
    let ready = import.part.with_extension(import.extension);
    if let Err(error) = std::fs::rename(&import.part, &ready) {
        return Err((Some(Box::new(import)), error.to_string()));
    }
    if let Err(error) = hand_over(&ready) {
        return match std::fs::rename(&ready, &import.part) {
            Ok(()) => Err((Some(Box::new(import)), error)),
            Err(rename_error) => Err((None, rename_error.to_string())),
        };
    }
    Ok(ready)
}

/// [`finish`] for a sealed spool: the scan reads a plain file, so the whole
/// spool is opened to its ready name and the sealed one is deleted once the
/// job holds it. A chunk that does not open is a stale spool, deleted.
fn finish_sealed(
    part: PathBuf,
    key: LibraryKeyMaterial,
    import: Import,
    digest: impl FnOnce(&Path) -> std::io::Result<[u8; 32]>,
    hand_over: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<PathBuf, (Option<Box<Import>>, String)> {
    let ready = part.with_extension(import.extension);
    if let Err(error) = spool_seal::open_to(&part, &ready, &key, import.size) {
        let _ = std::fs::remove_file(&ready);
        let _ = std::fs::remove_file(&part);
        return Err((None, format!("the spool did not open: {error}")));
    }
    let digest = match digest(&ready) {
        Ok(digest) => digest,
        Err(error) => {
            let _ = std::fs::remove_file(&ready);
            return Err((Some(Box::new(import)), error.to_string()));
        }
    };
    if hex(&digest) != import.sha256 {
        let _ = std::fs::remove_file(&ready);
        let _ = std::fs::remove_file(&part);
        return Err((
            None,
            "checksum mismatch: the archive was not received intact".into(),
        ));
    }
    if let Err(error) = hand_over(&ready) {
        let _ = std::fs::remove_file(&ready);
        return Err((Some(Box::new(import)), error));
    }
    let _ = std::fs::remove_file(&part);
    Ok(ready)
}

/// [`Spools::commit`] on a shared registry, holding its lock only to take the
/// import out and to put it back: the hash of up to [`MAX_BYTES`] runs outside
/// it, so frames for every other import keep arriving meanwhile.
fn commit_shared(
    registry: &Mutex<Spools>,
    browser: &str,
    id: u32,
    digest: impl FnOnce(&Path) -> std::io::Result<[u8; 32]>,
    hand_over: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<PathBuf, String> {
    let lock = || registry.lock_recover();
    let import = lock().take(browser, id)?;
    finish(import, digest, hand_over).map_err(|(kept, error)| {
        if let Some(import) = kept {
            lock().restore(*import);
        }
        error
    })
}

pub(super) fn digest_of(path: &Path) -> std::io::Result<[u8; 32]> {
    let mut file = File::open(path)?;
    let mut stream = Sha256Stream::new();
    let mut buffer = vec![0u8; 256 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            return Ok(stream.finish());
        }
        stream.update(&buffer[..read]);
    }
}

/// Delete every file under `root`'s spool directory that has not been written
/// to for [`STALE_AFTER`] before `now`. Returns how many were deleted.
pub fn sweep(root: &Path, now: SystemTime) -> usize {
    sweep_dir(&spool_dir(root), now)
}

/// Delete every file in `dir` that has not been written to for [`STALE_AFTER`]
/// before `now`. Returns how many were deleted.
pub(super) fn sweep_dir(dir: &Path, now: SystemTime) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|entry| {
            let Ok(modified) = entry.metadata().and_then(|meta| meta.modified()) else {
                return false;
            };
            now.duration_since(modified)
                .is_ok_and(|age| age > STALE_AFTER)
        })
        .filter(|entry| std::fs::remove_file(entry.path()).is_ok())
        .count()
}

/// The imports in progress in this process.
static SPOOLS: Mutex<Spools> = Mutex::new(Spools::new());

fn with_spools<R>(work: impl FnOnce(&mut Spools) -> R) -> R {
    let mut held = SPOOLS.lock_recover();
    work(&mut held)
}

/// Forget every import in progress and delete every spool beside the database
/// at `db_path`, as a wipe of the library does. A database with no directory
/// of its own, such as an in-memory one, has no spools.
pub fn forget_all_beside(db_path: &str) {
    with_spools(|spools| {
        spools.imports.clear();
        spools.handed.clear();
    });
    let Some(dir) = Path::new(db_path)
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
    else {
        return;
    };
    let _ = std::fs::remove_dir_all(spool_dir(dir));
}

/// Forget every import in progress without touching any file, so a test
/// starts with the registry empty.
#[cfg(test)]
pub(crate) fn reset_for_test() {
    with_spools(|spools| spools.imports.clear());
}

/// The directory the library's files live in: the one holding its database.
pub fn files_root() -> Result<PathBuf, String> {
    let (_, db) = crate::persistence::read_pool::binding().ok_or("engine not initialised")?;
    Path::new(&db)
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "the database has no directory".to_owned())
}

/// `import.begin` for `browser`.
pub fn begin(browser: &str, ask: &Begin) -> Result<Begun, String> {
    super::service::touch_transfer();
    let root = files_root()?;
    with_spools(|spools| {
        spools.key = crate::persistence::library_key::held_library_key();
        spools.begin(&root, browser, ask)
    })
}

/// One inbound binary frame from `browser`.
pub fn frame(browser: &str, bytes: &[u8]) -> Frame {
    super::service::touch_transfer();
    let outcome = with_spools(|spools| spools.frame(browser, bytes));
    if let Frame::Dropped(reason) = outcome {
        log::debug!("remote link: an import frame was dropped: {reason}");
    }
    outcome
}

/// `import.commit` for `browser`: the whole archive goes to a scan on a thread
/// of its own, which stores nothing. Its status reads `scanning` until the scan
/// ends. A library export is restored instead, as one picked on the phone is,
/// and its status reads `running` until the restore ends. A library export
/// that arrives while another import runs is kept for a later commit. A restore replaces
/// settings and names, so it needs the edit right beside the import right, and a link without it
/// is refused with the missing right named before anything starts. Answers whether a restore
/// started.
pub fn commit(browser: &str, id: u32) -> Result<bool, String> {
    let install = crate::persistence::engine_install();
    let mut restoring = false;
    let path = commit_shared(&SPOOLS, browser, id, digest_of, |ready| {
        if !crate::net::import::is_library_export(ready) {
            return Ok(());
        }
        if let Some(refusal) = restore_refusal(browser) {
            return Err(refusal);
        }
        let ready = ready.to_path_buf();
        // The stage is in place before the restore can end and record itself.
        with_spools(|spools| spools.hand_as(browser, id, ready.clone(), Stage::Restoring));
        let gone = ready.clone();
        let started = crate::net::import::restore_export(ready, move |ended| {
            with_spools(|spools| spools.restored(id, ended));
            let _ = std::fs::remove_file(&gone);
        });
        if !started {
            with_spools(|spools| spools.handed.retain(|handed| handed.id != id));
            return Err("an import or a Garmin pull is already running".to_owned());
        }
        restoring = true;
        Ok(())
    })?;
    if restoring {
        return Ok(true);
    }
    with_spools(|spools| spools.hand(browser, id, path.clone()));
    crate::threads::spawn_named("veloq-link-scan", move || {
        let scanned =
            crate::net::import::scan_collection(install, &path, crate::net::import::Origin::Link);
        let ended = scanned.map(|scanned| scanned.scan.run_id);
        let halted = ended.is_err();
        let held = with_spools(|spools| spools.scanned(id, ended));
        if halted || !held {
            let _ = std::fs::remove_file(&path);
        }
    });
    Ok(false)
}

/// The reply that refuses a library restore from `browser`, none when its link holds the right
/// a restore needs. The rights table owns which right that is.
fn restore_refusal(browser: &str) -> Option<String> {
    let held = crate::persistence::settings_conn::with_settings_conn(|conn| {
        crate::persistence::linked_devices::scope_of(conn, browser, super::service::now())
    })
    .and_then(Result::ok)
    .flatten();
    super::scope::refusal_for(held, super::scope::LIBRARY_RESTORE)
}

/// `import.confirm` for `browser`: store what the scan of import `id` classed
/// new or enhances, on the import job's thread.
pub fn confirm(browser: &str, id: u32) -> Result<(), String> {
    let run_id = with_spools(|spools| spools.run_to_confirm(browser, id))?;
    if let Err(held) = crate::net::import::confirm(crate::persistence::engine_install(), run_id) {
        return Err(format!("not confirmed: {held} is running"));
    }
    with_spools(|spools| spools.confirmed(id));
    Ok(())
}

/// Where import `id` stands in this process, `None` for an id it never gave
/// or has forgotten.
pub fn stage(id: u32) -> Option<Stage> {
    with_spools(|spools| spools.stage(id))
}

/// Forget every import in progress that `browser` began, as an unlink does.
pub fn forget_browser(browser: &str) {
    with_spools(|spools| spools.forget(browser));
}

/// `import.cancel` for `browser`.
pub fn cancel(browser: &str, id: u32) -> Result<(), String> {
    if with_spools(|spools| spools.cancel(browser, id))? == Cancelled::Scan {
        crate::net::import::cancel_scan();
    }
    Ok(())
}

/// Delete the spools nobody finished, which the link does as it starts.
pub fn sweep_stale() {
    if let Ok(root) = files_root() {
        sweep(&root, SystemTime::now());
    }
}

#[cfg(test)]
#[path = "tests/import.rs"]
mod tests;
