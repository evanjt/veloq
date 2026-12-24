//! The entries of a collection, one at a time.
//!
//! A collection is a directory, a file, or an archive of any of them: a zip, a
//! 7z or a tar, whose entries may be archives or compressed files in turn, and a
//! file compressed with gzip, bzip2, xz or Zstandard, which holds one file. A
//! zip and a 7z are read through their own directory and a tar front to back,
//! and an entry is read into memory only when it is the next one to import,
//! never the archive whole. A nested zip or 7z too large for the memory budget
//! is copied to an unnamed temporary file and walked from there, as far as the
//! spill allowance, and refused past it.
//!
//! Every file that is not a container is one entry, numbered from zero in a
//! fixed order (directories by name, archives in their own order, a nested
//! archive in place), so a count of entries is a place in the walk that a later
//! walk of the same collection reaches again. Entries before `resume_at` are
//! numbered and not read.
//!
//! What an entry is comes from its first bytes when they carry a known magic
//! number, and from its name otherwise, so a zip saved as `rides.bin` is opened
//! and a file that is nothing the import reads is skipped rather than failed.
//! [`READABLE`] is the one list of the names the walk knows.
//!
//! An entry is named by its path below the collection, joined with `/`: a
//! file in a picked folder is `sub/ride.fit`, an entry of an archive in it is
//! `pack.zip/ride.fit`, and an archive that is the collection names its entries
//! from itself, `ride.fit`. The names are what the import screen shows.

use crate::space::{FREE_SPACE_MARGIN, free_space};
use sevenz_rust2::{EntryDecision, Password};
use std::fs::File;
use std::io::{BufRead, BufReader, Cursor, Read, Seek, SeekFrom, Write};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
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

/// The most one nested archive past the memory budget may copy to temporary
/// storage, and the cap on [`spill_allowance`] where the volume has room.
pub const MAX_SPILL_BYTES: u64 = 4 * 1024 * 1024 * 1024;

/// Containers inside containers, counting the outermost. A compressed layer
/// counts as one, so a stream that decompresses to itself ends here.
const MAX_DEPTH: u32 = 4;

/// The most memory one decoder may take for its window. The xz and Zstandard
/// decoders are sized to the largest window either tool writes at its highest
/// preset, 64 MiB for xz and 128 MiB for Zstandard's long mode. The zip
/// LZMA decoder takes the same limit, and the 7z decoder has its own.
const DECODER_WINDOW_BYTES: u64 = 128 * 1024 * 1024;

/// The same window in KiB, the unit the 7z decoder takes its limit in.
const WINDOW_KB: usize = (DECODER_WINDOW_BYTES / 1024) as usize;

/// The most memory a 7z decoder may take. 7-Zip writes dictionaries of 256 MiB at
/// its highest presets, and the decoder's charge adds the coder's own buffers and
/// model to the dictionary, so the limit leaves room above it. The window grows only
/// with the bytes produced, so a small crafted file cannot claim it up front.
const SEVEN_WINDOW_KB: usize = (256 + 8) * 1024;

/// The most one 7z entry the import does not read may run past, to reach the next
/// entry of its solid block. Its bytes are discarded as they are decoded, so only the
/// time they take is bounded, by this.
const MAX_DRAIN_BYTES: u64 = 1 << 30;

/// How much of an entry is read to say what it is: past the tar magic at 257,
/// and as far as a GPX or TCX root is looked for.
pub const HEAD_BYTES: usize = 2048;

/// What one entry is, and the bytes of a FIT.
#[derive(Debug)]
pub enum Entry {
    /// A file to decode as a FIT, or the reason it could not be read.
    Fit {
        name: String,
        bytes: Result<Vec<u8>, Failure>,
    },
    /// A GPX or TCX file, or the reason it could not be read.
    OtherFormat {
        name: String,
        bytes: Result<Vec<u8>, Failure>,
    },
    /// Not a ride and not a format the import knows.
    Skipped { name: String },
}

/// What the walk knows of why an entry could not be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cause {
    /// The entry is under a password the import has no way to take.
    Encrypted,
    /// The entry, or the archive holding it, is past what the import reads.
    TooLarge,
    /// The archive stores the entry in a way the import does not read.
    UnsupportedFormat,
    /// Anything else: damaged, truncated, a failing read.
    Other,
}

/// An entry that could not be read: its cause, and the words for a report.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    pub cause: Cause,
    pub detail: String,
}

impl Failure {
    fn of(cause: Cause, detail: impl Into<String>) -> Self {
        Self {
            cause,
            detail: detail.into(),
        }
    }
}

impl From<String> for Failure {
    fn from(detail: String) -> Self {
        Self::of(Cause::Other, detail)
    }
}

impl From<&str> for Failure {
    fn from(detail: &str) -> Self {
        Self::of(Cause::Other, detail)
    }
}

impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.detail)
    }
}

/// Why the walk could not go on.
#[derive(Debug)]
pub struct WalkError(pub String);

impl From<std::io::Error> for WalkError {
    fn from(e: std::io::Error) -> Self {
        Self(e.to_string())
    }
}

/// A format the walk reads: a container it opens or a ride file it hands over.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Zip,
    Tar,
    SevenZip,
    Gzip,
    Bzip2,
    Xz,
    Zstd,
    Fit,
    Gpx,
    Tcx,
}

impl Format {
    /// Whether the format holds other files rather than being a ride.
    pub fn is_container(self) -> bool {
        !matches!(self, Format::Fit | Format::Gpx | Format::Tcx)
    }
}

/// One name the walk reads, with the types a platform gives a file of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Readable {
    /// The lowercase end of a file name, with its dot.
    pub suffix: &'static str,
    pub format: Format,
    /// The suffix the name takes once the compressed layer is opened: a `.tgz`
    /// holds a `.tar`. `None` strips the suffix.
    pub opens_to: Option<&'static str>,
    /// The MIME types a file of this suffix is shared or picked as.
    pub mime_types: &'static [&'static str],
    /// The uniform type identifiers a file of this suffix carries on Apple
    /// platforms. A format with no system type has the app's own identifier.
    pub uttypes: &'static [&'static str],
}

const fn readable(
    suffix: &'static str,
    format: Format,
    opens_to: Option<&'static str>,
    mime_types: &'static [&'static str],
    uttypes: &'static [&'static str],
) -> Readable {
    Readable {
        suffix,
        format,
        opens_to,
        mime_types,
        uttypes,
    }
}

/// Every name the walk reads. Every entry point that offers files to the
/// import reads this list rather than keeping its own. A compressed tar written
/// in full, `.tar.gz`, is read through `.gz`.
pub const READABLE: &[Readable] = &[
    readable(
        ".zip",
        Format::Zip,
        None,
        &["application/zip", "application/x-zip-compressed"],
        &["public.zip-archive"],
    ),
    readable(
        ".7z",
        Format::SevenZip,
        None,
        &["application/x-7z-compressed"],
        &["org.7-zip.7-zip-archive"],
    ),
    readable(
        ".tar",
        Format::Tar,
        None,
        &["application/x-tar"],
        &["public.tar-archive"],
    ),
    readable(
        ".gz",
        Format::Gzip,
        None,
        &["application/gzip", "application/x-gzip"],
        &["org.gnu.gnu-zip-archive"],
    ),
    readable(
        ".tgz",
        Format::Gzip,
        Some(".tar"),
        &["application/x-compressed-tar", "application/gzip"],
        &["org.gnu.gnu-zip-tar-archive"],
    ),
    readable(
        ".bz2",
        Format::Bzip2,
        None,
        &["application/x-bzip2", "application/x-bzip"],
        &["public.bzip2-archive"],
    ),
    readable(
        ".tbz2",
        Format::Bzip2,
        Some(".tar"),
        &["application/x-bzip-compressed-tar"],
        &["public.bzip2-archive"],
    ),
    readable(
        ".tbz",
        Format::Bzip2,
        Some(".tar"),
        &["application/x-bzip-compressed-tar"],
        &["public.bzip2-archive"],
    ),
    readable(
        ".xz",
        Format::Xz,
        None,
        &["application/x-xz"],
        &["org.tukaani.xz-archive"],
    ),
    readable(
        ".txz",
        Format::Xz,
        Some(".tar"),
        &["application/x-xz-compressed-tar"],
        &["org.tukaani.xz-archive"],
    ),
    readable(
        ".zst",
        Format::Zstd,
        None,
        &["application/zstd"],
        &["com.veloq.app.zstd-archive"],
    ),
    readable(
        ".tzst",
        Format::Zstd,
        Some(".tar"),
        &["application/x-zstd-compressed-tar"],
        &["com.veloq.app.zstd-archive"],
    ),
    readable(
        ".fit",
        Format::Fit,
        None,
        &["application/vnd.ant.fit", "application/fit"],
        &["com.veloq.app.fit-activity"],
    ),
    readable(
        ".gpx",
        Format::Gpx,
        None,
        &["application/gpx+xml"],
        &["com.topografix.gpx"],
    ),
    readable(
        ".tcx",
        Format::Tcx,
        None,
        &["application/vnd.garmin.tcx+xml"],
        &["com.veloq.app.tcx-activity"],
    ),
];

/// The row of [`READABLE`] a name ends with, the longest when two do.
pub fn readable_row(name: &str) -> Option<&'static Readable> {
    let lower = name.to_ascii_lowercase();
    READABLE
        .iter()
        .filter(|row| lower.ends_with(row.suffix))
        .max_by_key(|row| row.suffix.len())
}

/// A stream compression the walk opens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Codec {
    Gzip,
    Bzip2,
    Xz,
    Zstd,
}

impl Codec {
    fn label(self) -> &'static str {
        match self {
            Codec::Gzip => "gzip",
            Codec::Bzip2 => "bzip2",
            Codec::Xz => "xz",
            Codec::Zstd => "zstd",
        }
    }
}

/// What a name or a head says an entry is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Named {
    Zip,
    SevenZip,
    Tar,
    Compressed(Codec),
    Fit,
    Other,
    Unknown,
}

impl Named {
    fn of(format: Format) -> Self {
        match format {
            Format::Zip => Named::Zip,
            Format::SevenZip => Named::SevenZip,
            Format::Tar => Named::Tar,
            Format::Gzip => Named::Compressed(Codec::Gzip),
            Format::Bzip2 => Named::Compressed(Codec::Bzip2),
            Format::Xz => Named::Compressed(Codec::Xz),
            Format::Zstd => Named::Compressed(Codec::Zstd),
            Format::Fit => Named::Fit,
            Format::Gpx | Format::Tcx => Named::Other,
        }
    }

    fn is_container(self) -> bool {
        matches!(
            self,
            Named::Zip | Named::SevenZip | Named::Tar | Named::Compressed(_)
        )
    }
}

fn named(name: &str) -> Named {
    readable_row(name).map_or(Named::Unknown, |row| Named::of(row.format))
}

/// What the first bytes of a file say it is, by the magic number each format
/// opens with, or `None` when they carry none the walk knows.
fn magic(head: &[u8]) -> Option<Named> {
    let starts = |magic: &[u8]| head.starts_with(magic);
    let zip = head.starts_with(b"PK") && matches!(head.get(2..4), Some([3, 4] | [5, 6] | [7, 8]));
    // A Zstandard frame, or a skippable frame ahead of one.
    let zstd = starts(&[0x28, 0xB5, 0x2F, 0xFD])
        || (head.first().is_some_and(|b| b & 0xF0 == 0x50)
            && head.get(1..4) == Some(&[0x2A, 0x4D, 0x18]));
    if zip {
        Some(Named::Zip)
    } else if starts(&[0x1F, 0x8B]) {
        Some(Named::Compressed(Codec::Gzip))
    } else if starts(&[0xFD, b'7', b'z', b'X', b'Z', 0x00]) {
        Some(Named::Compressed(Codec::Xz))
    } else if starts(b"BZh") && head.get(3).is_some_and(|b| (b'1'..=b'9').contains(b)) {
        Some(Named::Compressed(Codec::Bzip2))
    } else if zstd {
        Some(Named::Compressed(Codec::Zstd))
    } else if starts(&[b'7', b'z', 0xBC, 0xAF, 0x27, 0x1C]) {
        Some(Named::SevenZip)
    } else if head.get(257..262) == Some(b"ustar") {
        // Before the FIT magic: a tar whose first entry is named `ABCD1234.FIT`
        // carries `.FIT` at byte 8.
        Some(Named::Tar)
    } else if has_fit_magic(head) {
        Some(Named::Fit)
    } else if has_xml_ride_root(head) {
        Some(Named::Other)
    } else {
        None
    }
}

/// What an entry is: its magic when it has one, else its name.
fn kind_of(name: &str, head: &[u8]) -> Named {
    magic(head).unwrap_or_else(|| named(name))
}

/// The name of the one file a compressed `name` holds: the name without its
/// compression suffix, or the name itself when the magic, not the name, said it
/// was compressed.
fn opened_name(name: &str) -> String {
    match readable_row(name) {
        Some(row) if matches!(Named::of(row.format), Named::Compressed(_)) => {
            let stem = &name[..name.len() - row.suffix.len()];
            format!("{stem}{}", row.opens_to.unwrap_or(""))
        }
        _ => name.to_string(),
    }
}

/// The suffix a file whose first bytes say it is `kind` is named by.
fn suffix_of(kind: Named, head: &[u8]) -> Option<&'static str> {
    let format = match kind {
        Named::Zip => Format::Zip,
        Named::SevenZip => Format::SevenZip,
        Named::Tar => Format::Tar,
        Named::Compressed(Codec::Gzip) => Format::Gzip,
        Named::Compressed(Codec::Bzip2) => Format::Bzip2,
        Named::Compressed(Codec::Xz) => Format::Xz,
        Named::Compressed(Codec::Zstd) => Format::Zstd,
        Named::Fit => Format::Fit,
        Named::Other if has_tcx_root(head) => Format::Tcx,
        Named::Other => Format::Gpx,
        Named::Unknown => return None,
    };
    READABLE
        .iter()
        .find(|row| row.format == format)
        .map(|row| row.suffix)
}

/// The name a file handed to the app as `name`, whose first bytes are `head`,
/// is kept under so the walk reads it as what it is: `name` itself when its
/// suffix says what the bytes are, else `name` with the suffix of what they
/// are. `None` when neither the bytes nor the name are something the walk
/// reads. A `.tgz` keeps its name, so the tar inside keeps its own.
pub fn staged_name(name: &str, head: &[u8]) -> Option<String> {
    let head = &head[..head.len().min(HEAD_BYTES)];
    let by_name = named(name);
    match magic(head) {
        Some(kind) if kind == by_name => Some(name.to_owned()),
        Some(kind) => {
            let stem = if name.is_empty() { "activity" } else { name };
            suffix_of(kind, head).map(|suffix| format!("{stem}{suffix}"))
        }
        None => (by_name != Named::Unknown).then(|| name.to_owned()),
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

/// Whether the head of a file opens a TCX document.
fn has_tcx_root(head: &[u8]) -> bool {
    let head = crate::xml_ride::utf8_text(&head[..head.len().min(HEAD_BYTES)]);
    head.windows(23).any(|w| w == b"<TrainingCenterDatabase")
}

/// Whether the head of a file opens a GPX or a TCX document.
pub fn has_xml_ride_root(bytes: &[u8]) -> bool {
    let head = crate::xml_ride::utf8_text(&bytes[..bytes.len().min(HEAD_BYTES)]);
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
/// high bit of its first byte is set. A size no file holds, one whose padded
/// length does not fit a signed 64-bit offset, is unreadable.
fn tar_size(header: &[u8; TAR_BLOCK]) -> Option<u64> {
    tar_size_field(header).filter(|size| *size <= i64::MAX as u64 - TAR_BLOCK as u64)
}

fn tar_size_field(header: &[u8; TAR_BLOCK]) -> Option<u64> {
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
    /// The most one archive past the budget may copy to temporary storage.
    spill: u64,
    /// The directory holding the unnamed files that spills go to.
    spill_dir: PathBuf,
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
        self.entry_as(name, name, reader, depth)
    }

    /// An entry shown as `shown`, whose kind its head and `name` decide. The two
    /// differ for the file a compressed stream holds: `run.gpx.gz` holds
    /// `run.gpx`, is shown by its own name when it holds a ride, and names the
    /// entries of an archive it holds under the inner name.
    fn entry_as(
        &mut self,
        shown: &str,
        name: &str,
        reader: &mut dyn Read,
        depth: u32,
    ) -> Result<ControlFlow<()>, WalkError> {
        if is_litter(name) {
            return Ok(ControlFlow::Continue(()));
        }
        let mut head = Vec::with_capacity(HEAD_BYTES);
        if let Err(e) = reader.take(HEAD_BYTES as u64).read_to_end(&mut head) {
            return Ok(self.emit(|| failed(shown, &e.to_string())));
        }
        let kind = kind_of(name, &head);
        let mut reader = Cursor::new(head).chain(reader);
        if let Some(indexes) = self.indexes.as_mut()
            && kind == Named::Unknown
        {
            if crate::sidecar::is_index_name(name)
                && let Ok(Some(bytes)) = read_capped(&mut reader, MAX_ENTRY_BYTES)
            {
                // An index that panics while it parses is skipped, as one that does not parse is.
                let _ = guarded(|| indexes(name, &bytes));
            }
            return Ok(ControlFlow::Continue(()));
        }
        if kind.is_container() && depth >= MAX_DEPTH {
            return Ok(self.emit(|| failed(name, "archives nest deeper than the import reads")));
        }
        Ok(match kind {
            Named::Zip | Named::SevenZip => self.nested_archive(name, kind, &mut reader, depth)?,
            Named::Tar => self.tar(name, &mut reader, depth + 1)?,
            Named::Compressed(codec) => self.compressed(shown, name, codec, &mut reader, depth)?,
            Named::Fit => self.emit(|| {
                guarded(|| fit_entry(shown, &mut reader))
                    .unwrap_or_else(|reason| failed(shown, &reason))
            }),
            Named::Other => self.emit(|| {
                guarded(|| other_entry(shown, &mut reader)).unwrap_or_else(|reason| {
                    Entry::OtherFormat {
                        name: shown.to_string(),
                        bytes: Err(Failure::from(reason)),
                    }
                })
            }),
            Named::Unknown => self.emit(|| Entry::Skipped {
                name: shown.to_string(),
            }),
        })
    }

    /// A zip or 7z entry, read through the directory at its end: held in
    /// memory while the budget has room, else copied to a temporary file.
    fn nested_archive(
        &mut self,
        name: &str,
        kind: Named,
        reader: &mut dyn Read,
        depth: u32,
    ) -> Result<ControlFlow<()>, WalkError> {
        let room = self.budget - self.held;
        let mut head = Vec::new();
        if let Err(e) = reader.take(room + 1).read_to_end(&mut head) {
            return Ok(self.emit(|| failed(name, &e.to_string())));
        }
        if head.len() as u64 <= room {
            let charged = head.len() as u64;
            self.held += charged;
            self.peak = self.peak.max(self.held);
            let flow = self.seekable(kind, name, name, Cursor::new(head), depth + 1);
            self.held -= charged;
            return flow;
        }
        match spill(head, reader, self.spill, &self.spill_dir) {
            Ok(file) => self.seekable(kind, name, name, BufReader::new(file), depth + 1),
            Err(reason) => Ok(self.emit(|| failed_with(name, reason))),
        }
    }

    /// A zip or a 7z read from `source`, named `name` when it fails to open and
    /// with its entries named under `prefix`.
    fn seekable<R: Read + Seek>(
        &mut self,
        kind: Named,
        name: &str,
        prefix: &str,
        source: R,
        depth: u32,
    ) -> Result<ControlFlow<()>, WalkError> {
        if kind == Named::SevenZip {
            self.seven(name, prefix, source, depth)
        } else {
            self.archive(name, prefix, source, depth)
        }
    }

    /// A compressed stream, which holds one file: a ride is shown under the
    /// stream's own name, and an archive names its entries under the name of
    /// the file the stream holds.
    fn compressed(
        &mut self,
        shown: &str,
        name: &str,
        codec: Codec,
        reader: &mut dyn Read,
        depth: u32,
    ) -> Result<ControlFlow<()>, WalkError> {
        let mut opened = open_stream(codec, reader);
        self.entry_as(shown, &opened_name(name), &mut opened, depth + 1)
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
            // Checked, so a length past 64 bits is an unreadable entry in a build with
            // overflow checks, not a panic that unwinds past the guard.
            let Some(padded) = size.checked_next_multiple_of(TAR_BLOCK as u64) else {
                return Ok(self.emit(|| failed(prefix, "the tar has an unreadable entry size")));
            };
            let padding = padded - size;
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
                if skip(reader, padded).is_err() {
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
            let Some(rest) = unread.checked_add(padding) else {
                return Ok(
                    self.emit(|| failed(&entry_name, "the tar has an unreadable entry size"))
                );
            };
            if skip(reader, rest).is_err() {
                return Ok(self.emit(|| failed(&entry_name, "the tar ends inside this entry")));
            }
        }
    }

    /// A zip read from `source`, named `name` when it fails to open and with
    /// its entries named under `prefix`.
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
            let stored = archive
                .by_index_data(i)
                .map(|data| (data.encrypted(), data.compression()));
            let opened = match stored {
                Ok((true, _)) => Err(Failure::of(Cause::Encrypted, ENCRYPTED_ENTRY)),
                Ok((false, method)) if is_zip_zstd(method) => archive
                    .by_index_raw(i)
                    .map(|raw| open_stream(Codec::Zstd, raw))
                    .map_err(|e| Failure::from(format!("the entry did not open: {e}"))),
                Ok((false, zip::CompressionMethod::XZ)) => archive
                    .by_index_raw(i)
                    .map(|raw| open_stream(Codec::Xz, raw))
                    .map_err(|e| Failure::from(format!("the entry did not open: {e}"))),
                Ok((false, method)) if method == zip::CompressionMethod::LZMA => {
                    lzma_within_window(&mut archive, i).and_then(|()| {
                        archive
                            .by_index(i)
                            .map(|file| Box::new(file) as Box<dyn Read + '_>)
                            .map_err(|e| Failure::from(format!("the entry did not open: {e}")))
                    })
                }
                Ok(_) => archive
                    .by_index(i)
                    .map(|file| Box::new(file) as Box<dyn Read + '_>)
                    .map_err(|e| {
                        let cause = match e {
                            zip::result::ZipError::UnsupportedArchive(_) => {
                                Cause::UnsupportedFormat
                            }
                            _ => Cause::Other,
                        };
                        Failure::of(cause, format!("the entry did not open: {e}"))
                    }),
                Err(e) => Err(Failure::from(format!("the entry did not open: {e}"))),
            };
            let flow = match opened {
                Ok(mut file) => self.entry(&entry_name, &mut file, depth)?,
                Err(reason) => self.emit(|| failed_with(&entry_name, reason)),
            };
            if flow.is_break() {
                return Ok(flow);
            }
        }
        Ok(ControlFlow::Continue(()))
    }

    /// A 7z read from `source`, named `name` when it fails to open and with its
    /// entries named under `prefix`. Entries come in the archive's own order, a
    /// solid block decoded front to back.
    fn seven<R: Read + Seek>(
        &mut self,
        name: &str,
        prefix: &str,
        source: R,
        depth: u32,
    ) -> Result<ControlFlow<()>, WalkError> {
        let mut archive = match sevenz_rust2::ArchiveReader::new_with_memory_limit(
            source,
            Password::empty(),
            SEVEN_WINDOW_KB,
        ) {
            Ok(archive) => archive,
            Err(e) => {
                let reason = seven_reason("the archive did not open", &e);
                return Ok(self.emit(|| failed_with(name, reason)));
            }
        };
        // The files that hold data, in the order a walk visits them: a block at a
        // time, each block front to back. A block given up leaves the files after
        // it in this order unread, and this is where they are named.
        let ordered: Vec<(usize, String)> = {
            let listing = archive.archive();
            let mut held: Vec<(usize, usize)> = listing
                .stream_map
                .file_block_index
                .iter()
                .enumerate()
                .filter_map(|(file, block)| block.map(|block| (block, file)))
                .collect();
            held.sort();
            held.into_iter()
                .filter(|(_, file)| {
                    let entry = &listing.files[*file];
                    !entry.is_directory() && !entry.is_anti_item()
                })
                .map(|(block, file)| (block, within(prefix, listing.files[file].name())))
                .collect()
        };
        let mut visited = 0usize;
        let mut outcome = Ok(ControlFlow::Continue(()));
        let walked = archive.for_each_entries_with_decision(|entry, data| {
            if entry.is_directory() || entry.is_anti_item() {
                return Ok(EntryDecision::Continue);
            }
            let position = visited;
            visited += 1;
            let entry_name = within(prefix, entry.name());
            let mut watched = Watched {
                inner: data,
                failed: false,
            };
            outcome = self.entry(&entry_name, &mut watched, depth);
            if !matches!(outcome, Ok(ControlFlow::Continue(()))) {
                return Ok(EntryDecision::Stop);
            }
            // The next entry of a solid block starts where this one ends, so
            // what the entry left unread is read through, up to the cap. An
            // entry that cannot be read through is one failed entry, and the
            // blocks after it are still read.
            // Read before the drain, which sets it on any error: it says whether
            // the entry's own read already reported a failure.
            let reported = watched.failed;
            match drained_within(&mut watched, MAX_DRAIN_BYTES) {
                Ok(true) => Ok(EntryDecision::Continue),
                Ok(false) => Err(sevenz_rust2::Error::Other(
                    format!(
                        "an entry the import does not read runs past {} MiB",
                        MAX_DRAIN_BYTES >> 20
                    )
                    .into(),
                )),
                Err(e) => {
                    if !reported {
                        let reason = e.to_string();
                        outcome = Ok(self.emit(|| failed(&entry_name, &reason)));
                        if !matches!(outcome, Ok(ControlFlow::Continue(()))) {
                            return Ok(EntryDecision::Stop);
                        }
                    }
                    // A checksum failure comes after the entry's declared length is
                    // read, so the entries after it in the block are still sound.
                    let checksum = matches!(
                        e.get_ref()
                            .and_then(|inner| inner.downcast_ref::<sevenz_rust2::Error>()),
                        Some(sevenz_rust2::Error::ChecksumVerificationFailed)
                    );
                    if checksum {
                        return Ok(EntryDecision::Continue);
                    }
                    // Any other error gives the block up, and the files after
                    // this one in it are never visited, so each is reported here.
                    if let Some((block, _)) = ordered.get(position) {
                        for (_, left) in ordered[position + 1..]
                            .iter()
                            .take_while(|(later, _)| later == block)
                        {
                            outcome = Ok(self.emit(|| {
                                failed(
                                    left,
                                    "the entry was not read, the block of the archive holding it did not decode",
                                )
                            }));
                            if !matches!(outcome, Ok(ControlFlow::Continue(()))) {
                                return Ok(EntryDecision::Stop);
                            }
                        }
                    }
                    Ok(EntryDecision::SkipBlock)
                }
            }
        });
        if let Err(e) = walked {
            let reason = seven_reason("the archive did not decode", &e);
            return Ok(self.emit(|| failed_with(name, reason)));
        }
        outcome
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
        let opened = File::open(path).and_then(|mut file| {
            let mut head = Vec::with_capacity(HEAD_BYTES);
            (&mut file).take(HEAD_BYTES as u64).read_to_end(&mut head)?;
            file.seek(SeekFrom::Start(0))?;
            Ok((kind_of(&name, &head), BufReader::new(file)))
        });
        let (kind, mut file) = match opened {
            Ok(opened) => opened,
            Err(e) => return Ok(self.emit(|| failed(&name, &e.to_string()))),
        };
        // An archive that is the collection names its entries from itself, not
        // under its own name, and a zip or 7z on disk is read where it lies.
        let prefix = if path == self.root.as_path() {
            ""
        } else {
            name.as_str()
        };
        match kind {
            Named::Zip | Named::SevenZip => self.seekable(kind, &name, prefix, file, depth + 1),
            Named::Tar => self.tar(prefix, &mut file, depth + 1),
            _ => self.entry(&name, &mut file, depth),
        }
    }
}

/// Copies an archive past the memory budget into an unnamed temporary file, its
/// `head` first and no more than `limit` bytes in all. Refusing drops the file,
/// which frees its space at once, so the copy never fills the volume.
fn spill(head: Vec<u8>, reader: &mut dyn Read, limit: u64, dir: &Path) -> Result<File, Failure> {
    let too_large = || {
        Failure::of(
            Cause::TooLarge,
            format!(
                "the archive is larger than the {} MiB this import copies to storage",
                limit >> 20
            ),
        )
    };
    let could_not =
        |e: std::io::Error| Failure::from(format!("the archive could not be spilled: {e}"));
    let Some(remaining) = limit.checked_sub(head.len() as u64) else {
        return Err(too_large());
    };
    let mut file = tempfile::tempfile_in(dir).map_err(could_not)?;
    file.write_all(&head).map_err(could_not)?;
    drop(head);
    std::io::copy(&mut (&mut *reader).take(remaining), &mut file).map_err(could_not)?;
    let mut probe = [0u8; 1];
    if reader.read(&mut probe).map_err(could_not)? > 0 {
        return Err(too_large());
    }
    file.seek(SeekFrom::Start(0)).map_err(could_not)?;
    Ok(file)
}

fn failed(name: &str, reason: &str) -> Entry {
    failed_with(name, Failure::from(reason))
}

fn failed_with(name: &str, failure: Failure) -> Entry {
    Entry::Fit {
        name: name.to_string(),
        bytes: Err(failure),
    }
}

/// Run one read of an entry's bytes, or an index file, so a panic in a decoder
/// comes back as its reason and the walk goes on with the next entry. The
/// visitor stays outside: a panic while an entry is stored does not make the
/// entry unreadable.
fn guarded<T>(read: impl FnOnce() -> T) -> Result<T, String> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(read))
        .map_err(|_| "the reader panicked on this entry".to_string())
}

fn fit_entry(name: &str, reader: &mut dyn Read) -> Entry {
    match read_capped(reader, MAX_ENTRY_BYTES) {
        Ok(Some(bytes)) => Entry::Fit {
            name: name.to_string(),
            bytes: Ok(bytes),
        },
        Ok(None) => failed_with(name, Failure::of(Cause::TooLarge, FILE_TOO_LARGE)),
        Err(e) => failed(name, &e.to_string()),
    }
}

fn other_entry(name: &str, reader: &mut dyn Read) -> Entry {
    let bytes = match read_capped(reader, MAX_ENTRY_BYTES) {
        Ok(Some(bytes)) => Ok(bytes),
        Ok(None) => Err(Failure::of(Cause::TooLarge, FILE_TOO_LARGE)),
        Err(e) => Err(Failure::from(e.to_string())),
    };
    Entry::OtherFormat {
        name: name.to_string(),
        bytes,
    }
}

/// Why a file past the read cap is not read.
const FILE_TOO_LARGE: &str = "the file is larger than the import reads";

/// Why an encrypted zip entry is not read.
const ENCRYPTED_ENTRY: &str = "the entry is encrypted, and the import reads no password";

/// Whether a zip entry is stored with Zstandard, under its current method
/// number or the one it had before.
fn is_zip_zstd(method: zip::CompressionMethod) -> bool {
    method == zip::CompressionMethod::ZSTD || method == zip::CompressionMethod::ZSTD_DEPRECATED
}

/// What a 7z failure says to the athlete, an encrypted archive named as one.
fn seven_reason(context: &str, error: &sevenz_rust2::Error) -> Failure {
    match error {
        sevenz_rust2::Error::PasswordRequired | sevenz_rust2::Error::MaybeBadPassword(_) => {
            Failure::of(
                Cause::Encrypted,
                "the archive is encrypted, and the import reads no password",
            )
        }
        sevenz_rust2::Error::MaxMemLimited { max_kb, actaul_kb } => Failure::of(
            Cause::TooLarge,
            window_reason(*actaul_kb as u64, *max_kb as u64),
        ),
        sevenz_rust2::Error::Other(message) => Failure::from(format!("{context}: {message}")),
        other => Failure::from(format!("{context}: {other}")),
    }
}

/// The refusal for a decoder that would need more memory than the window the
/// import allows, or Ok when it fits.
fn window_check(declared_bytes: u64) -> Result<(), Failure> {
    let needed_kb = declared_bytes.div_ceil(1024);
    let limit_kb = WINDOW_KB as u64;
    if needed_kb > limit_kb {
        return Err(Failure::of(
            Cause::TooLarge,
            window_reason(needed_kb, limit_kb),
        ));
    }
    Ok(())
}

fn window_reason(needed_kb: u64, limit_kb: u64) -> String {
    format!(
        "the decoder needs {needed_kb} KiB of memory, past the import's limit of {limit_kb} KiB"
    )
}

/// Reads `reader` to its end, discarding what it yields, and says whether it ended
/// within `cap` bytes. Memory stays flat whatever the length.
/// A reader that notes whether any read of it failed, so an entry that already
/// reported its own failure is not reported again when it is drained.
struct Watched<'a> {
    inner: &'a mut dyn Read,
    failed: bool,
}

impl Read for Watched<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let read = self.inner.read(buf);
        self.failed |= read.is_err();
        read
    }
}

fn drained_within(reader: &mut dyn Read, cap: u64) -> std::io::Result<bool> {
    let drained = std::io::copy(&mut reader.take(cap + 1), &mut std::io::sink())?;
    Ok(drained <= cap)
}

/// Refuses an LZMA zip member whose header declares a window past the import's limit.
/// The zip crate builds its LZMA decoder with no limit, so the header is read here,
/// before the member is opened for inflating.
fn lzma_within_window<R: Read + Seek>(
    archive: &mut zip::ZipArchive<R>,
    index: usize,
) -> Result<(), Failure> {
    let mut raw = archive
        .by_index_raw(index)
        .map_err(|e| Failure::from(format!("the entry did not open: {e}")))?;
    let mut head = [0u8; 9];
    raw.read_exact(&mut head)
        .map_err(|e| Failure::from(format!("the entry did not open: {e}")))?;
    if head[2..4] != [5, 0] {
        return Err(Failure::from(
            "the LZMA header does not carry five bytes of properties",
        ));
    }
    window_check(u64::from(u32::from_le_bytes([
        head[5], head[6], head[7], head[8],
    ])))
}

/// The decoder of a compressed stream, its failures named for the format.
fn open_stream<'a>(codec: Codec, reader: impl Read + 'a) -> Box<dyn Read + 'a> {
    let decoder: Box<dyn Read + 'a> = match codec {
        Codec::Gzip => Box::new(flate2::read::MultiGzDecoder::new(reader)),
        Codec::Bzip2 => Box::new(bzip2::read::MultiBzDecoder::new(reader)),
        Codec::Xz => Box::new(lzma_rust2::XzReader::new_mem_limit(
            reader,
            true,
            (DECODER_WINDOW_BYTES / 1024) as u32,
        )),
        Codec::Zstd => Box::new(ZstdFrames::new(reader)),
    };
    Box::new(Labelled {
        inner: decoder,
        label: codec.label(),
    })
}

/// A decoder whose errors say which format failed to inflate.
struct Labelled<R> {
    inner: R,
    label: &'static str,
}

impl<R: Read> Read for Labelled<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.inner.read(buf).map_err(|e| {
            std::io::Error::new(e.kind(), format!("the {} did not inflate: {e}", self.label))
        })
    }
}

/// A Zstandard stream of one frame or several, skippable frames passed over,
/// as a parallel compressor writes it.
struct ZstdFrames<R: Read> {
    source: BufReader<R>,
    frame: ruzstd::decoding::FrameDecoder,
    /// Whether `frame` is decoding a frame, rather than waiting for the next.
    live: bool,
}

impl<R: Read> ZstdFrames<R> {
    fn new(reader: R) -> Self {
        let mut frame = ruzstd::decoding::FrameDecoder::new();
        frame.set_max_window_size(DECODER_WINDOW_BYTES);
        Self {
            source: BufReader::new(reader),
            frame,
            live: false,
        }
    }
}

impl<R: Read> Read for ZstdFrames<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        use ruzstd::decoding::BlockDecodingStrategy;
        use ruzstd::decoding::errors::{FrameDecoderError, ReadFrameHeaderError};
        loop {
            if !self.live {
                if self.source.fill_buf()?.is_empty() {
                    return Ok(0);
                }
                match self.frame.init(&mut self.source) {
                    Ok(()) => self.live = true,
                    Err(FrameDecoderError::ReadFrameHeaderError(
                        ReadFrameHeaderError::SkipFrame { length, .. },
                    )) => skip(&mut self.source, u64::from(length))?,
                    Err(e) => return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, e)),
                }
                continue;
            }
            while self.frame.can_collect() == 0 && !self.frame.is_finished() {
                self.frame
                    .decode_blocks(&mut self.source, BlockDecodingStrategy::UptoBlocks(1))
                    .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
            }
            let read = self.frame.read(buf)?;
            if read > 0 || buf.is_empty() {
                return Ok(read);
            }
            if self.frame.is_finished() {
                self.live = false;
            }
        }
    }
}

/// Walk the collection at `root` from entry `resume_at`, handing each entry
/// to `visit` with its number until it breaks.
pub fn walk(
    root: &Path,
    resume_at: u64,
    visit: &mut dyn FnMut(u64, Entry) -> ControlFlow<()>,
) -> Result<ControlFlow<()>, WalkError> {
    walk_within(
        root,
        resume_at,
        MAX_NESTED_ARCHIVE_BYTES,
        spill_allowance(),
        &spill_dir(),
        visit,
    )
    .0
}

/// The most a walk may copy to temporary storage: [`MAX_SPILL_BYTES`], or the
/// free space on the volume holding temporary files less [`FREE_SPACE_MARGIN`]
/// when that is less. Where the free space cannot be read, the cap alone holds.
pub fn spill_allowance() -> u64 {
    spill_allowance_within(free_space(&spill_dir()))
}

static SPILL_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Sets the directory spills go to for every walk that follows. Android before
/// 13 sets no temporary directory a process may write, so the engine names one
/// of the app's own. Unset, spills go to the system temporary directory.
pub fn set_spill_dir(dir: PathBuf) {
    *SPILL_DIR.lock().unwrap_or_else(|e| e.into_inner()) = Some(dir);
}

/// The one owner of where spills go and where their free space is read.
fn spill_dir() -> PathBuf {
    SPILL_DIR
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .unwrap_or_else(std::env::temp_dir)
}

fn spill_allowance_within(free: Option<u64>) -> u64 {
    free.map_or(MAX_SPILL_BYTES, |free| {
        MAX_SPILL_BYTES.min(free.saturating_sub(FREE_SPACE_MARGIN))
    })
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
        spill: spill_allowance(),
        spill_dir: spill_dir(),
        held: 0,
        peak: 0,
        root: root.to_path_buf(),
    };
    walk.path(root, 0)
}

/// [`walk`] under a given nested-archive budget and spill limit, with the most
/// bytes the nested archives held at once.
pub fn walk_within(
    root: &Path,
    resume_at: u64,
    budget: u64,
    spill: u64,
    spill_dir: &Path,
    visit: &mut dyn FnMut(u64, Entry) -> ControlFlow<()>,
) -> (Result<ControlFlow<()>, WalkError>, u64) {
    let mut walk = Walk {
        index: 0,
        resume_at,
        wanted: None,
        visit,
        indexes: None,
        budget,
        spill,
        spill_dir: spill_dir.to_path_buf(),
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
        spill: spill_allowance(),
        spill_dir: spill_dir(),
        held: 0,
        peak: 0,
        root: root.to_path_buf(),
    };
    walk.path(root, 0).map(|_| ())
}

/// How many entries the walk of `root` will number, when the collection says
/// so without being walked: the files of a folder holding no container, or the
/// files of a zip's central directory when none is a container. `None` for
/// anything else, since an archive nested in the collection opens only when
/// the walk reaches it. A file is a container by its magic or its name, as the
/// walk reads it.
pub fn entry_total(root: &Path) -> Option<u64> {
    let file_kind = |path: &Path, name: &str| -> Option<Named> {
        let mut head = Vec::with_capacity(HEAD_BYTES);
        File::open(path)
            .ok()?
            .take(HEAD_BYTES as u64)
            .read_to_end(&mut head)
            .ok()?;
        Some(kind_of(name, &head))
    };
    if std::fs::metadata(root).ok()?.is_dir() {
        let mut listing = Vec::new();
        list(root, root, &mut listing).ok()?;
        let mut total = 0_u64;
        for (relative, _) in listing {
            if is_litter(&relative) {
                continue;
            }
            if file_kind(&root.join(&relative), &relative)?.is_container() {
                return None;
            }
            total += 1;
        }
        return Some(total);
    }
    if file_kind(root, &root.file_name()?.to_string_lossy())? != Named::Zip {
        return None;
    }
    let mut archive = zip::ZipArchive::new(BufReader::new(File::open(root).ok()?)).ok()?;
    let mut total = 0_u64;
    for i in 0..archive.len() {
        let name = archive.name_for_index(i)?.ok()?.into_owned();
        if name.ends_with('/') || is_litter(&name) {
            continue;
        }
        if named(&name).is_container() {
            return None;
        }
        // An entry that does not open is one failed entry; one that opens is a
        // container when its head says so.
        if let Ok(file) = archive.by_index(i) {
            let mut head = Vec::with_capacity(HEAD_BYTES);
            if file.take(HEAD_BYTES as u64).read_to_end(&mut head).is_ok()
                && kind_of(&name, &head).is_container()
            {
                return None;
            }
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

#[cfg(test)]
mod tests {
    use super::{
        Entry, FREE_SPACE_MARGIN, MAX_SPILL_BYTES, drained_within, fit_entry, guarded, spill,
        spill_allowance_within, walk_within,
    };
    use std::io::{Read, Write};
    use std::ops::ControlFlow;
    use std::path::Path;

    #[test]
    fn a_drain_is_refused_one_byte_past_its_cap() {
        assert!(drained_within(&mut &[0u8; 10][..], 10).unwrap());
        assert!(!drained_within(&mut &[0u8; 11][..], 10).unwrap());
    }

    /// Scenario: a zip holds a zip of two mebibytes of incompressible bytes, the
    /// walk has no memory budget for it and may copy one mebibyte to storage.
    ///
    /// Expected behaviour: the inner zip is one failed entry naming the limit.
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    #[test]
    fn a_nested_archive_past_the_spill_limit_is_one_failed_entry() {
        let dir = tempfile::TempDir::new().unwrap();
        let inner = zip_of(&[("ride.bin", noise(2 << 20))]);
        std::fs::write(
            dir.path().join("outer.zip"),
            zip_of(&[("inner.zip", inner)]),
        )
        .unwrap();

        let mut entries = Vec::new();
        let (walked, _) = walk_within(dir.path(), 0, 0, 1 << 20, dir.path(), &mut |_, entry| {
            entries.push(entry);
            ControlFlow::Continue(())
        });

        assert!(walked.is_ok(), "{walked:?}");
        let [
            Entry::Fit {
                bytes: Err(reason), ..
            },
        ] = entries.as_slice()
        else {
            panic!("{entries:?}");
        };
        assert!(reason.detail.contains("1 MiB"), "{reason}");
    }

    /// Scenario: an archive nested past the memory budget is walked with a
    /// spill directory that exists, and again with one that does not, as the
    /// system temporary directory does not on Android before 13.
    ///
    /// Expected behaviour: the argument decides where the copy goes. The
    /// existing directory spills and the inner archive is read, the missing
    /// one fails the entry with the spill error.
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    #[test]
    fn a_nested_archive_spills_to_the_given_directory_not_the_system_one() {
        let dir = tempfile::TempDir::new().unwrap();
        let spill_dir = tempfile::TempDir::new().unwrap();
        let inner = zip_of(&[("ride.fit", noise(2 << 20))]);
        std::fs::write(
            dir.path().join("outer.zip"),
            zip_of(&[("inner.zip", inner)]),
        )
        .unwrap();

        let walk_spilling_to = |spill: &Path| {
            let mut entries = Vec::new();
            let (walked, _) = walk_within(dir.path(), 0, 0, 4 << 20, spill, &mut |_, entry| {
                entries.push(entry);
                ControlFlow::Continue(())
            });
            assert!(walked.is_ok(), "{walked:?}");
            entries
        };

        let spilled = walk_spilling_to(spill_dir.path());
        assert!(
            matches!(spilled.as_slice(), [Entry::Fit { bytes: Ok(_), .. }]),
            "{spilled:?}"
        );

        let refused = walk_spilling_to(&dir.path().join("missing"));
        let [
            Entry::Fit {
                bytes: Err(reason), ..
            },
        ] = refused.as_slice()
        else {
            panic!("{refused:?}");
        };
        assert!(
            reason.detail.contains("could not be spilled"),
            "{}",
            reason.detail
        );
    }

    /// Scenario: an archive of one mebibyte, and one a byte longer, are each
    /// copied to storage under a limit of one mebibyte.
    ///
    /// Expected behaviour: the one that fits is copied whole, and the one a
    /// byte over is refused, naming the limit.
    #[test]
    fn a_spill_is_copied_up_to_its_limit_and_refused_past_it() {
        let limit = 1u64 << 20;
        for (total, fits) in [(limit, true), (limit + 1, false)] {
            let bytes = vec![7u8; total as usize];
            match spill(
                bytes[..1024].to_vec(),
                &mut &bytes[1024..],
                limit,
                &std::env::temp_dir(),
            ) {
                Ok(mut file) => {
                    assert!(fits, "{total} bytes spilled past the limit");
                    let mut copied = Vec::new();
                    file.read_to_end(&mut copied).unwrap();
                    assert_eq!(copied.len(), total as usize);
                }
                Err(reason) => {
                    assert!(!fits, "{total} bytes refused under the limit: {reason}");
                    assert!(reason.detail.contains("1 MiB"), "{reason}");
                }
            }
        }
    }

    /// Scenario: the volume holding temporary files has none, a little, or a
    /// great deal of free space, or its free space cannot be read.
    ///
    /// Expected behaviour: the allowance is the free space less the margin, never
    /// more than the cap, and the cap alone where the free space is unknown.
    #[test]
    fn the_spill_allowance_is_the_cap_or_the_free_space_less_the_margin() {
        let mebibyte = 1u64 << 20;
        assert_eq!(spill_allowance_within(None), MAX_SPILL_BYTES);
        assert_eq!(spill_allowance_within(Some(1 << 40)), MAX_SPILL_BYTES);
        assert_eq!(
            spill_allowance_within(Some(FREE_SPACE_MARGIN + mebibyte)),
            mebibyte
        );
        assert_eq!(spill_allowance_within(Some(FREE_SPACE_MARGIN)), 0);
        assert_eq!(spill_allowance_within(Some(1)), 0);
    }

    /// Scenario: a tar whose first header gives the largest 64-bit size, in the
    /// base-256 field a writer uses past eight gibibytes, and nothing after it.
    ///
    /// Expected behaviour: the archive is one unreadable entry, the walk returns,
    /// and nothing panics.
    #[test]
    fn a_tar_entry_of_the_largest_size_is_one_unreadable_entry() {
        let mut header = [0u8; 512];
        header[..7].copy_from_slice(b"big.gpx");
        header[124] = 0x80;
        header[128..136].fill(0xFF);
        header[156] = b'0';
        header[257..263].copy_from_slice(b"ustar\0");
        let dir = tempfile::TempDir::new().unwrap();
        std::fs::write(dir.path().join("big.tar"), header).unwrap();

        let mut entries = Vec::new();
        let (walked, _) = walk_within(dir.path(), 0, 0, 1 << 20, dir.path(), &mut |_, entry| {
            entries.push(entry);
            ControlFlow::Continue(())
        });

        assert!(walked.is_ok(), "{walked:?}");
        assert!(
            matches!(entries.as_slice(), [Entry::Fit { bytes: Err(_), .. }]),
            "{entries:?}"
        );
    }

    /// Scenario: the decoder under one entry panics on its first read, and the
    /// entry after it is read.
    ///
    /// Expected behaviour: the panic is the reason its own entry is unreadable,
    /// and the next read returns its bytes.
    #[test]
    fn a_panicking_read_fails_its_own_entry_and_the_next_is_read() {
        struct Exploding;
        impl Read for Exploding {
            fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
                panic!("decoder fault")
            }
        }

        let reason = guarded(|| fit_entry("bad.fit", &mut Exploding)).unwrap_err();
        assert!(reason.contains("panicked"), "{reason}");

        let next = guarded(|| fit_entry("good.fit", &mut &b"ride"[..])).unwrap();
        assert!(
            matches!(&next, Entry::Fit { bytes: Ok(bytes), .. } if bytes == b"ride"),
            "{next:?}"
        );
    }

    fn zip_of(files: &[(&str, Vec<u8>)]) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (name, bytes) in files {
            writer
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            writer.write_all(bytes).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    fn noise(len: usize) -> Vec<u8> {
        let mut state = 0x9e37_79b9_7f4a_7c15_u64;
        (0..len)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                state as u8
            })
            .collect()
    }
}
