//! The entries of a collection, one at a time.
//!
//! A collection is a directory, a file, or an archive of any of them: a `.zip`
//! or a `.tar` whose entries may be archives or gzipped files in turn. A zip is
//! read through its central directory and a tar front to back, and an entry is
//! read into memory only when it is the next one to import, never the archive
//! whole. A nested archive too large for the memory budget is copied to an
//! unnamed temporary file and walked from there.
//!
//! Every file that is not a container is one entry, numbered from zero in a
//! fixed order (directories by name, archives in their own order, a nested
//! archive in place), so a count of entries is a place in the walk that a later
//! walk of the same collection reaches again. Entries before `resume_at` are
//! numbered and not read.
//!
//! An entry is named by its extension and then, when the extension is not one
//! it knows, by the `.FIT` magic at byte 8 of the file header, so a misnamed
//! ride is tried and a file that is nothing the import reads is skipped rather
//! than failed.
//!
//! An entry is named by its path below the collection, joined with `/`: a
//! file in a picked folder is `sub/ride.fit`, an entry of an archive in it is
//! `pack.zip/ride.fit`, and an archive that is the collection names its entries
//! from itself, `ride.fit`. The names are what the import screen shows.

use std::fs::File;
use std::io::{BufReader, Cursor, Read, Seek, Write};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use veloq_link::digest::Sha256Stream;

/// The most one entry may inflate to. The largest ride file measured is
/// 1.4 MB, so this refuses an archive built to exhaust memory and nothing an
/// athlete recorded.
pub const MAX_ENTRY_BYTES: u64 = 32 * 1024 * 1024;

/// The most the nested archives of one walk may hold in memory at once, at
/// every depth together. An inner archive is read whole while the archive that
/// holds it is still held, so a cap per level alone would multiply by depth. An
/// archive past what is left spills to disk instead.
const MAX_NESTED_ARCHIVE_BYTES: u64 = 256 * 1024 * 1024;

/// Archives inside archives, counting the outermost.
const MAX_DEPTH: u32 = 4;

/// What one entry is, and the bytes of a FIT.
#[derive(Debug)]
pub enum Entry {
    /// A file to decode as a FIT, or the reason it could not be read.
    Fit {
        name: String,
        bytes: Result<Vec<u8>, String>,
    },
    /// A GPX or TCX file, or the reason it could not be read.
    OtherFormat {
        name: String,
        bytes: Result<Vec<u8>, String>,
    },
    /// Not a ride and not a format the import knows.
    Skipped { name: String },
}

/// Why the walk could not go on.
#[derive(Debug)]
pub struct WalkError(pub String);

impl From<std::io::Error> for WalkError {
    fn from(e: std::io::Error) -> Self {
        Self(e.to_string())
    }
}

/// What a name says an entry is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Named {
    Zip,
    Tar,
    Gzip,
    Fit,
    Other,
    Unknown,
}

fn named(name: &str) -> Named {
    let lower = name.to_ascii_lowercase();
    let ends = |suffix: &str| lower.ends_with(suffix);
    if ends(".zip") {
        Named::Zip
    } else if ends(".tar") {
        Named::Tar
    } else if ends(".gz") || ends(".tgz") {
        Named::Gzip
    } else if ends(".fit") {
        Named::Fit
    } else if ends(".gpx") || ends(".tcx") {
        Named::Other
    } else {
        Named::Unknown
    }
}

/// Junk a platform leaves in an archive, which is not part of the collection.
fn is_litter(name: &str) -> bool {
    let base = name.rsplit('/').next().unwrap_or(name);
    name.starts_with("__MACOSX/") || base.starts_with("._") || base == ".DS_Store"
}

/// Whether an entry of this name is one the walk decodes: a named format that is not litter.
pub fn reads_name(name: &str) -> bool {
    named(name) != Named::Unknown && !is_litter(name)
}

fn has_fit_magic(prefix: &[u8]) -> bool {
    prefix.get(8..12) == Some(b".FIT")
}

/// Whether the head of a file opens a GPX or a TCX document.
pub fn has_xml_ride_root(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(2048)];
    let contains = |needle: &[u8]| head.windows(needle.len()).any(|w| w == needle);
    contains(b"<gpx") || contains(b"<TrainingCenterDatabase")
}

fn read_capped(reader: &mut dyn Read, limit: u64) -> std::io::Result<Option<Vec<u8>>> {
    let mut bytes = Vec::new();
    reader.take(limit + 1).read_to_end(&mut bytes)?;
    Ok((bytes.len() as u64 <= limit).then_some(bytes))
}

/// Where an index file's name and bytes go.
type IndexSink<'a> = &'a mut dyn FnMut(&str, &[u8]);

const TAR_BLOCK: usize = 512;

/// The most a tar name record may hold.
const TAR_NAME_BYTES: u64 = 64 * 1024;

/// Fill `buf` from `reader`, returning how many bytes it got before the end.
fn read_full(reader: &mut dyn Read, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut filled = 0;
    while filled < buf.len() {
        let n = reader.read(&mut buf[filled..])?;
        if n == 0 {
            break;
        }
        filled += n;
    }
    Ok(filled)
}

/// Read and drop `count` bytes, failing when the stream ends first.
fn skip(reader: &mut dyn Read, count: u64) -> std::io::Result<()> {
    let copied = std::io::copy(&mut reader.take(count), &mut std::io::sink())?;
    if copied == count {
        Ok(())
    } else {
        Err(std::io::ErrorKind::UnexpectedEof.into())
    }
}

/// The size field of a tar header: octal text, or big-endian binary when the
/// high bit of its first byte is set.
fn tar_size(header: &[u8; TAR_BLOCK]) -> Option<u64> {
    let field = &header[124..136];
    if field[0] & 0x80 != 0 {
        let mut value = u64::from(field[0] & 0x7f);
        for byte in &field[1..] {
            value = value.checked_mul(256)?.checked_add(u64::from(*byte))?;
        }
        return Some(value);
    }
    let text = std::str::from_utf8(field).ok()?;
    let text = text.trim_matches(|c: char| c == '\0' || c == ' ');
    if text.is_empty() {
        return Some(0);
    }
    u64::from_str_radix(text, 8).ok()
}

fn tar_text(bytes: &[u8]) -> String {
    let end = bytes.iter().position(|b| *b == 0).unwrap_or(bytes.len());
    String::from_utf8_lossy(&bytes[..end]).into_owned()
}

/// The name in a header, with the ustar prefix field in front when it has one.
fn tar_name(header: &[u8; TAR_BLOCK]) -> String {
    let name = tar_text(&header[..100]);
    if &header[257..262] == b"ustar" {
        let prefix = tar_text(&header[345..500]);
        if !prefix.is_empty() {
            return format!("{prefix}/{name}");
        }
    }
    name
}

/// The `path` of a pax extended header, whose records are `LEN KEY=VALUE\n`.
fn pax_path(data: &[u8]) -> Option<String> {
    let mut rest = data;
    let mut found = None;
    while let Some(space) = rest.iter().position(|b| *b == b' ') {
        let len: usize = std::str::from_utf8(&rest[..space]).ok()?.parse().ok()?;
        if len <= space || len > rest.len() {
            break;
        }
        let record = &rest[space + 1..len];
        let record = record.strip_suffix(b"\n").unwrap_or(record);
        if let Some(value) = record.strip_prefix(b"path=") {
            found = Some(String::from_utf8_lossy(value).into_owned());
        }
        rest = &rest[len..];
    }
    found
}

struct Walk<'a> {
    index: u64,
    resume_at: u64,
    /// The entries to read, every one past `resume_at` when unset.
    wanted: Option<&'a dyn Fn(u64) -> bool>,
    visit: &'a mut dyn FnMut(u64, Entry) -> ControlFlow<()>,
    /// Where the bytes of each index file go, when the walk is one that reads
    /// the index files and no ride.
    indexes: Option<IndexSink<'a>>,
    /// What nested archives may hold at once, and what they hold now.
    budget: u64,
    held: u64,
    peak: u64,
    /// The collection's root, which entry names are relative to.
    root: PathBuf,
}

/// The name of an entry inside an archive whose entries are named under
/// `prefix`, which is empty when the archive is the collection itself.
fn within(prefix: &str, inner: &str) -> String {
    if prefix.is_empty() {
        inner.to_string()
    } else {
        format!("{prefix}/{inner}")
    }
}

impl Walk<'_> {
    /// Hand one entry over, or pass it when the walk is not there yet.
    fn emit(&mut self, entry: impl FnOnce() -> Entry) -> ControlFlow<()> {
        let index = self.index;
        self.index += 1;
        if index < self.resume_at || self.wanted.is_some_and(|wanted| !wanted(index)) {
            return ControlFlow::Continue(());
        }
        (self.visit)(index, entry())
    }

    /// The name of a file on disk as the collection names it: its path below
    /// the root, joined with `/`. The root names itself by its file name.
    fn relative_name(&self, path: &Path) -> String {
        let relative = path.strip_prefix(&self.root).unwrap_or(path);
        let parts: Vec<_> = relative
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect();
        if parts.is_empty() {
            let base = path.file_name().unwrap_or(path.as_os_str());
            return base.to_string_lossy().into_owned();
        }
        parts.join("/")
    }

    /// A file on disk or an entry of an archive, whose bytes `reader` gives.
    fn entry(
        &mut self,
        name: &str,
        reader: &mut dyn Read,
        depth: u32,
    ) -> Result<ControlFlow<()>, WalkError> {
        if is_litter(name) {
            return Ok(ControlFlow::Continue(()));
        }
        if let Some(indexes) = self.indexes.as_mut()
            && named(name) == Named::Unknown
        {
            if crate::sidecar::is_index_name(name)
                && let Ok(Some(bytes)) = read_capped(reader, MAX_ENTRY_BYTES)
            {
                indexes(name, &bytes);
            }
            return Ok(ControlFlow::Continue(()));
        }
        Ok(match named(name) {
            Named::Zip | Named::Tar => self.nested_archive(name, named(name), reader, depth)?,
            Named::Gzip => self.gzipped(name, reader, depth)?,
            Named::Fit => self.emit(|| fit_entry(name, reader)),
            Named::Other => self.emit(|| other_entry(name, reader)),
            Named::Unknown => self.emit(|| sniffed(name, reader)),
        })
    }

    /// An archive entry: held in memory while the budget has room, else copied
    /// to a temporary file. A tar is read as a stream and needs neither.
    fn nested_archive(
        &mut self,
        name: &str,
        kind: Named,
        reader: &mut dyn Read,
        depth: u32,
    ) -> Result<ControlFlow<()>, WalkError> {
        if depth >= MAX_DEPTH {
            return Ok(self.emit(|| failed(name, "archives nest deeper than the import reads")));
        }
        if kind == Named::Tar {
            return self.tar(name, reader, depth + 1);
        }
        let room = self.budget - self.held;
        let mut head = Vec::new();
        if let Err(e) = reader.take(room + 1).read_to_end(&mut head) {
            return Ok(self.emit(|| failed(name, &e.to_string())));
        }
        if head.len() as u64 <= room {
            let charged = head.len() as u64;
            self.held += charged;
            self.peak = self.peak.max(self.held);
            let flow = self.archive(name, name, Cursor::new(head), depth + 1);
            self.held -= charged;
            return flow;
        }
        let spilled = tempfile::tempfile().and_then(|mut file| {
            file.write_all(&head)?;
            drop(head);
            std::io::copy(reader, &mut file)?;
            Ok(file)
        });
        match spilled {
            Ok(file) => self.archive(name, name, BufReader::new(file), depth + 1),
            Err(e) => {
                Ok(self.emit(|| failed(name, &format!("the archive could not be spilled: {e}"))))
            }
        }
    }

    fn gzipped(
        &mut self,
        name: &str,
        reader: &mut dyn Read,
        depth: u32,
    ) -> Result<ControlFlow<()>, WalkError> {
        let inner = match name.to_ascii_lowercase().strip_suffix(".tgz") {
            Some(stem) => format!("{}.tar", &name[..stem.len()]),
            None => name[..name.len() - ".gz".len()].to_string(),
        };
        let inner = inner.as_str();
        if matches!(named(inner), Named::Zip | Named::Tar) {
            let mut inflated = flate2::read::GzDecoder::new(reader);
            return self.nested_archive(inner, named(inner), &mut inflated, depth);
        }
        Ok(self.emit(|| {
            let mut inflated = flate2::read::GzDecoder::new(reader);
            let bytes = match read_capped(&mut inflated, MAX_ENTRY_BYTES) {
                Ok(Some(bytes)) => bytes,
                Ok(None) => return failed(name, "the file inflates past what the import reads"),
                Err(e) => return failed(name, &format!("the gzip did not inflate: {e}")),
            };
            match named(inner) {
                Named::Other => Entry::OtherFormat {
                    name: name.to_string(),
                    bytes: Ok(bytes),
                },
                Named::Fit => Entry::Fit {
                    name: name.to_string(),
                    bytes: Ok(bytes),
                },
                _ if has_fit_magic(&bytes) => Entry::Fit {
                    name: name.to_string(),
                    bytes: Ok(bytes),
                },
                _ if has_xml_ride_root(&bytes) => Entry::OtherFormat {
                    name: name.to_string(),
                    bytes: Ok(bytes),
                },
                _ => Entry::Skipped {
                    name: name.to_string(),
                },
            }
        }))
    }

    /// A tar read front to back from `reader`, its entries named under
    /// `prefix`. A tar cut off inside an entry fails that entry and ends.
    fn tar(
        &mut self,
        prefix: &str,
        reader: &mut dyn Read,
        depth: u32,
    ) -> Result<ControlFlow<()>, WalkError> {
        let mut long_name: Option<String> = None;
        let mut pax_name: Option<String> = None;
        loop {
            let mut header = [0u8; TAR_BLOCK];
            match read_full(reader, &mut header) {
                Ok(0) => return Ok(ControlFlow::Continue(())),
                Ok(n) if n == TAR_BLOCK => {}
                Ok(_) => {
                    return Ok(self.emit(|| failed(prefix, "the tar ends inside a header")));
                }
                Err(e) => return Ok(self.emit(|| failed(prefix, &e.to_string()))),
            }
            if header.iter().all(|b| *b == 0) {
                return Ok(ControlFlow::Continue(()));
            }
            let Some(size) = tar_size(&header) else {
                return Ok(self.emit(|| failed(prefix, "the tar has an unreadable entry size")));
            };
            let kind = header[156];
            let padding = size.next_multiple_of(TAR_BLOCK as u64) - size;
            if matches!(kind, b'L' | b'x') {
                let mut data = Vec::new();
                if size > TAR_NAME_BYTES || reader.take(size).read_to_end(&mut data).is_err() {
                    return Ok(self.emit(|| failed(prefix, "the tar has an unreadable name")));
                }
                if skip(reader, padding).is_err() {
                    return Ok(self.emit(|| failed(prefix, "the tar ends inside an entry")));
                }
                if kind == b'L' {
                    long_name = Some(tar_text(&data));
                } else {
                    pax_name = pax_path(&data);
                }
                continue;
            }
            let own = tar_name(&header);
            let inner = pax_name.take().or(long_name.take()).unwrap_or(own);
            if !matches!(kind, b'0' | 0) {
                // A directory, a link or a header of extended attributes.
                if skip(reader, size + padding).is_err() {
                    return Ok(self.emit(|| failed(prefix, "the tar ends inside an entry")));
                }
                continue;
            }
            let entry_name = within(prefix, &inner);
            let mut limited = (&mut *reader).take(size);
            let flow = self.entry(&entry_name, &mut limited, depth)?;
            if flow.is_break() {
                return Ok(flow);
            }
            let unread = limited.limit();
            if skip(reader, unread + padding).is_err() {
                return Ok(self.emit(|| failed(&entry_name, "the tar ends inside this entry")));
            }
        }
    }

    /// An archive read from `source`, named `name` when it fails to open and
    /// with its entries named under `prefix`.
    fn archive<R: Read + Seek>(
        &mut self,
        name: &str,
        prefix: &str,
        source: R,
        depth: u32,
    ) -> Result<ControlFlow<()>, WalkError> {
        let mut archive = match zip::ZipArchive::new(source) {
            Ok(archive) => archive,
            Err(e) => {
                return Ok(self.emit(|| failed(name, &format!("the archive did not open: {e}"))));
            }
        };
        for i in 0..archive.len() {
            let inner = archive.name_for_index(i).and_then(Result::ok);
            if inner.as_deref().is_some_and(|n| n.ends_with('/')) {
                continue;
            }
            let entry_name = match inner {
                Some(inner) => within(prefix, &inner),
                None => within(prefix, &format!("entry {i}")),
            };
            let mut file = match archive.by_index(i) {
                Ok(file) => file,
                Err(e) => {
                    let flow =
                        self.emit(|| failed(&entry_name, &format!("the entry did not open: {e}")));
                    if flow.is_break() {
                        return Ok(flow);
                    }
                    continue;
                }
            };
            let flow = self.entry(&entry_name, &mut file, depth)?;
            if flow.is_break() {
                return Ok(flow);
            }
        }
        Ok(ControlFlow::Continue(()))
    }

    fn directory(&mut self, dir: &Path, depth: u32) -> Result<ControlFlow<()>, WalkError> {
        let mut paths: Vec<_> = std::fs::read_dir(dir)?
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .map(|e| e.path())
            .collect();
        paths.sort();
        for path in paths {
            let flow = self.path(&path, depth)?;
            if flow.is_break() {
                return Ok(flow);
            }
        }
        Ok(ControlFlow::Continue(()))
    }

    fn path(&mut self, path: &Path, depth: u32) -> Result<ControlFlow<()>, WalkError> {
        let meta = std::fs::symlink_metadata(path)?;
        if meta.is_dir() {
            return self.directory(path, depth);
        }
        if !meta.is_file() {
            return Ok(ControlFlow::Continue(()));
        }
        let name = self.relative_name(path);
        if is_litter(&name) {
            return Ok(ControlFlow::Continue(()));
        }
        if named(&name) == Named::Zip {
            // The collection itself is an archive, so its entries are named
            // from it and not under its own name.
            let prefix = if path == self.root.as_path() {
                ""
            } else {
                name.as_str()
            };
            let file = File::open(path)?;
            return self.archive(&name, prefix, BufReader::new(file), depth + 1);
        }
        if named(&name) == Named::Tar {
            let prefix = if path == self.root.as_path() {
                ""
            } else {
                name.as_str()
            };
            return match File::open(path) {
                Ok(file) => self.tar(prefix, &mut BufReader::new(file), depth + 1),
                Err(e) => Ok(self.emit(|| failed(&name, &e.to_string()))),
            };
        }
        match File::open(path) {
            Ok(file) => self.entry(&name, &mut BufReader::new(file), depth),
            Err(e) => Ok(self.emit(|| failed(&name, &e.to_string()))),
        }
    }
}

fn failed(name: &str, reason: &str) -> Entry {
    Entry::Fit {
        name: name.to_string(),
        bytes: Err(reason.to_string()),
    }
}

fn fit_entry(name: &str, reader: &mut dyn Read) -> Entry {
    match read_capped(reader, MAX_ENTRY_BYTES) {
        Ok(Some(bytes)) => Entry::Fit {
            name: name.to_string(),
            bytes: Ok(bytes),
        },
        Ok(None) => failed(name, "the file is larger than the import reads"),
        Err(e) => failed(name, &e.to_string()),
    }
}

fn other_entry(name: &str, reader: &mut dyn Read) -> Entry {
    let bytes = match read_capped(reader, MAX_ENTRY_BYTES) {
        Ok(Some(bytes)) => Ok(bytes),
        Ok(None) => Err("the file is larger than the import reads".to_string()),
        Err(e) => Err(e.to_string()),
    };
    Entry::OtherFormat {
        name: name.to_string(),
        bytes,
    }
}

/// An entry whose name says nothing: a FIT by its header, a GPX or TCX by the
/// root element at its head, else not a ride.
fn sniffed(name: &str, reader: &mut dyn Read) -> Entry {
    let skipped = || Entry::Skipped {
        name: name.to_string(),
    };
    let mut prefix = Vec::new();
    if reader.take(2048).read_to_end(&mut prefix).is_err() {
        return skipped();
    }
    let fit = has_fit_magic(&prefix);
    if !fit && !has_xml_ride_root(&prefix) {
        return skipped();
    }
    match read_capped(reader, MAX_ENTRY_BYTES) {
        Ok(Some(rest)) => {
            prefix.extend_from_slice(&rest);
            if fit {
                Entry::Fit {
                    name: name.to_string(),
                    bytes: Ok(prefix),
                }
            } else {
                Entry::OtherFormat {
                    name: name.to_string(),
                    bytes: Ok(prefix),
                }
            }
        }
        Ok(None) => failed(name, "the file is larger than the import reads"),
        Err(e) => failed(name, &e.to_string()),
    }
}

/// Walk the collection at `root` from entry `resume_at`, handing each entry
/// to `visit` with its number until it breaks.
pub fn walk(
    root: &Path,
    resume_at: u64,
    visit: &mut dyn FnMut(u64, Entry) -> ControlFlow<()>,
) -> Result<ControlFlow<()>, WalkError> {
    walk_within(root, resume_at, MAX_NESTED_ARCHIVE_BYTES, visit).0
}

/// [`walk`] that reads only the entries `wanted` names, numbering the rest
/// as it passes them.
pub fn walk_only(
    root: &Path,
    resume_at: u64,
    wanted: &dyn Fn(u64) -> bool,
    visit: &mut dyn FnMut(u64, Entry) -> ControlFlow<()>,
) -> Result<ControlFlow<()>, WalkError> {
    let mut walk = Walk {
        index: 0,
        resume_at,
        wanted: Some(wanted),
        visit,
        indexes: None,
        budget: MAX_NESTED_ARCHIVE_BYTES,
        held: 0,
        peak: 0,
        root: root.to_path_buf(),
    };
    walk.path(root, 0)
}

/// [`walk`] under a given nested-archive budget, with the most bytes the
/// nested archives held at once.
pub fn walk_within(
    root: &Path,
    resume_at: u64,
    budget: u64,
    visit: &mut dyn FnMut(u64, Entry) -> ControlFlow<()>,
) -> (Result<ControlFlow<()>, WalkError>, u64) {
    let mut walk = Walk {
        index: 0,
        resume_at,
        wanted: None,
        visit,
        indexes: None,
        budget,
        held: 0,
        peak: 0,
        root: root.to_path_buf(),
    };
    let flow = walk.path(root, 0);
    (flow, walk.peak)
}

/// Walk the collection at `root` reading the index files in it and no ride,
/// handing each one's name and bytes to `index`. An index file larger than an
/// entry may be is passed over.
pub(crate) fn walk_indexes(
    root: &Path,
    index: &mut dyn FnMut(&str, &[u8]),
) -> Result<(), WalkError> {
    let mut rides = |_: u64, _: Entry| ControlFlow::Continue(());
    let mut walk = Walk {
        index: 0,
        resume_at: 0,
        wanted: Some(&|_| false),
        visit: &mut rides,
        indexes: Some(index),
        budget: MAX_NESTED_ARCHIVE_BYTES,
        held: 0,
        peak: 0,
        root: root.to_path_buf(),
    };
    walk.path(root, 0).map(|_| ())
}

/// How many entries the walk of `root` will number, when the collection says
/// so without being walked: the files of a folder holding no archive, or the
/// files of a zip's central directory. `None` for anything else, since an
/// archive nested in the collection opens only when the walk reaches it.
pub fn entry_total(root: &Path) -> Option<u64> {
    if std::fs::metadata(root).ok()?.is_dir() {
        let mut listing = Vec::new();
        list(root, root, &mut listing).ok()?;
        let mut total = 0_u64;
        for (relative, _) in listing {
            if is_litter(&relative) {
                continue;
            }
            if matches!(named(&relative), Named::Zip | Named::Tar | Named::Gzip) {
                return None;
            }
            total += 1;
        }
        return Some(total);
    }
    if named(&root.file_name()?.to_string_lossy()) != Named::Zip {
        return None;
    }
    let archive = zip::ZipArchive::new(BufReader::new(File::open(root).ok()?)).ok()?;
    let mut total = 0_u64;
    for i in 0..archive.len() {
        let name = archive.name_for_index(i)?.ok()?;
        let name = name.as_ref();
        if name.ends_with('/') || is_litter(name) {
            continue;
        }
        if matches!(named(name), Named::Zip | Named::Tar | Named::Gzip) {
            return None;
        }
        total += 1;
    }
    Some(total)
}

/// What the collection is, so a checkpoint is read back only against the same
/// one: the digest of a file's bytes, and for a directory the digest of every
/// file's relative path and size.
pub fn identity(root: &Path) -> Result<String, WalkError> {
    let mut digest = Sha256Stream::new();
    if std::fs::metadata(root)?.is_dir() {
        let mut listing = Vec::new();
        list(root, root, &mut listing)?;
        listing.sort();
        for (relative, size) in listing {
            digest.update(format!("{relative}\t{size}\n").as_bytes());
        }
    } else {
        let mut file = BufReader::new(File::open(root)?);
        let mut block = vec![0u8; 64 * 1024];
        loop {
            let read = file.read(&mut block)?;
            if read == 0 {
                break;
            }
            digest.update(&block[..read]);
        }
    }
    Ok(digest.finish().iter().map(|b| format!("{b:02x}")).collect())
}

fn list(root: &Path, dir: &Path, out: &mut Vec<(String, u64)>) -> Result<(), WalkError> {
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        let meta = std::fs::symlink_metadata(&path)?;
        if meta.is_dir() {
            list(root, &path, out)?;
        } else if meta.is_file() {
            let relative = path.strip_prefix(root).unwrap_or(&path);
            out.push((relative.to_string_lossy().into_owned(), meta.len()));
        }
    }
    Ok(())
}
