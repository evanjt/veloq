//! Spool files sealed under the library key, so a spool is unreadable on disk
//! exactly when the library is.
//!
//! A sealed spool is a header (the magic and a random 16-byte salt) then the
//! plain bytes in [`CHUNK`]-byte pieces, each sealed with AES-256-GCM. The key
//! is HKDF-SHA256 over the library key material with the salt in its info, so
//! no two spools share one. A chunk's nonce is its index, and its first byte
//! says whether it is the last, so a spool cut short at a chunk boundary does
//! not open. Every chunk but the last is whole, which is how a half-written
//! spool says how many plain bytes it holds.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

use zeroize::Zeroizing;

use crate::persistence::library_key::LibraryKeyMaterial;
use crate::persistence::seal::{OsRandom, Randomness, open_aead, seal_aead};
use crate::remote::digest::hmac_sha256;

/// The plain bytes in one sealed chunk, the size of an import frame's payload.
pub const CHUNK: usize = 16 * 1024;

const MAGIC: &[u8; 8] = b"VQSPOOL1";
const SALT_LEN: usize = 16;
const TAG_LEN: usize = 16;
/// The bytes before the first chunk.
const HEADER: u64 = (MAGIC.len() + SALT_LEN) as u64;
const SEALED_CHUNK: u64 = (CHUNK + TAG_LEN) as u64;
const INFO: &[u8] = b"veloq spool v1";

/// The cipher key of one spool.
struct SpoolKey(Zeroizing<[u8; 32]>);

impl SpoolKey {
    fn derive(material: &LibraryKeyMaterial, salt: &[u8; SALT_LEN]) -> Self {
        let prk = Zeroizing::new(hmac_sha256(&[0u8; 32], &[material.as_bytes()]));
        Self(Zeroizing::new(hmac_sha256(
            prk.as_slice(),
            &[INFO, salt, &[1u8]],
        )))
    }

    fn seal(&self, index: u64, last: bool, plain: &[u8]) -> std::io::Result<Vec<u8>> {
        seal_aead(&self.0, &nonce(index, last), &[], plain).map_err(|()| failed("sealing"))
    }

    fn open(&self, index: u64, last: bool, sealed: &[u8]) -> std::io::Result<Vec<u8>> {
        open_aead(&self.0, &nonce(index, last), &[], sealed)
            .map_err(|()| failed("a chunk did not open"))
    }
}

fn nonce(index: u64, last: bool) -> [u8; 12] {
    let mut nonce = [0u8; 12];
    nonce[0] = u8::from(last);
    nonce[4..].copy_from_slice(&index.to_be_bytes());
    nonce
}

fn failed(what: &str) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, what.to_owned())
}

fn read_salt(file: &mut File) -> std::io::Result<[u8; SALT_LEN]> {
    let mut header = [0u8; HEADER as usize];
    file.seek(SeekFrom::Start(0))?;
    file.read_exact(&mut header)?;
    if &header[..MAGIC.len()] != MAGIC {
        return Err(failed("not a sealed spool"));
    }
    let mut salt = [0u8; SALT_LEN];
    salt.copy_from_slice(&header[MAGIC.len()..]);
    Ok(salt)
}

/// Whether the file at `path` is a sealed spool.
#[must_use]
pub fn is_sealed(path: &Path) -> bool {
    File::open(path)
        .and_then(|mut file| read_salt(&mut file))
        .is_ok()
}

/// The plain bytes a sealed spool of `file_len` bytes holds in whole chunks.
fn plain_in(file_len: u64) -> u64 {
    let body = file_len.saturating_sub(HEADER);
    let rest = body % SEALED_CHUNK;
    body / SEALED_CHUNK * CHUNK as u64 + rest.saturating_sub(TAG_LEN as u64)
}

fn salt_header(salt: &[u8; SALT_LEN]) -> Vec<u8> {
    let mut header = MAGIC.to_vec();
    header.extend_from_slice(salt);
    header
}

fn fresh_salt() -> std::io::Result<[u8; SALT_LEN]> {
    let mut salt = [0u8; SALT_LEN];
    OsRandom
        .fill(&mut salt)
        .map_err(|error| failed(&error.to_string()))?;
    Ok(salt)
}

/// Seal the plain file `plain` into `dest`, which it replaces. Answers the
/// plain length.
///
/// # Errors
///
/// Fails when either file cannot be read or written.
pub fn seal_file(plain: &Path, dest: &Path, material: &LibraryKeyMaterial) -> std::io::Result<u64> {
    let mut source = File::open(plain)?;
    let total = source.metadata()?.len();
    let salt = fresh_salt()?;
    let key = SpoolKey::derive(material, &salt);
    let mut out = File::create(dest)?;
    out.write_all(&salt_header(&salt))?;
    let mut buffer = vec![0u8; CHUNK];
    let mut done = 0u64;
    let mut index = 0u64;
    while done < total {
        let take = usize::try_from((total - done).min(CHUNK as u64)).unwrap_or(CHUNK);
        source.read_exact(&mut buffer[..take])?;
        done += take as u64;
        out.write_all(&key.seal(index, done == total, &buffer[..take])?)?;
        index += 1;
    }
    out.sync_data()?;
    Ok(total)
}

/// Up to `length` plain bytes at `offset` of the sealed spool at `path`, whose
/// plain length is `total`.
///
/// # Errors
///
/// Fails when the file cannot be read or a chunk it covers does not open.
pub fn read_range(
    path: &Path,
    material: &LibraryKeyMaterial,
    total: u64,
    offset: u64,
    length: u64,
) -> std::io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    let key = SpoolKey::derive(material, &read_salt(&mut file)?);
    let end = total.min(offset.saturating_add(length));
    let mut out = Vec::new();
    let mut index = offset / CHUNK as u64;
    while index * (CHUNK as u64) < end {
        let start = index * CHUNK as u64;
        let plain_len = (total - start).min(CHUNK as u64);
        file.seek(SeekFrom::Start(HEADER + index * SEALED_CHUNK))?;
        let mut sealed = vec![0u8; usize::try_from(plain_len).unwrap_or(CHUNK) + TAG_LEN];
        file.read_exact(&mut sealed)?;
        let plain = key.open(index, start + plain_len == total, &sealed)?;
        let from = usize::try_from(offset.saturating_sub(start)).unwrap_or(0);
        let to = usize::try_from(end - start).unwrap_or(CHUNK).min(plain.len());
        out.extend_from_slice(&plain[from..to]);
        index += 1;
    }
    Ok(out)
}

/// Write the whole plain file of the sealed spool `path` to `dest`.
///
/// # Errors
///
/// Fails when a chunk does not open, which includes a spool cut short.
pub fn open_to(
    path: &Path,
    dest: &Path,
    material: &LibraryKeyMaterial,
    total: u64,
) -> std::io::Result<()> {
    let mut file = File::open(path)?;
    let key = SpoolKey::derive(material, &read_salt(&mut file)?);
    let mut out = File::create(dest)?;
    let mut index = 0u64;
    let mut done = 0u64;
    while done < total {
        let plain_len = (total - done).min(CHUNK as u64);
        let mut sealed = vec![0u8; usize::try_from(plain_len).unwrap_or(CHUNK) + TAG_LEN];
        file.read_exact(&mut sealed)?;
        done += plain_len;
        out.write_all(&key.open(index, done == total, &sealed)?)?;
        index += 1;
    }
    let mut trailing = [0u8; 1];
    if file.read(&mut trailing)? != 0 {
        return Err(failed("bytes past the last chunk"));
    }
    out.sync_data()
}

/// A sealed spool written as plain bytes arrive.
pub struct Appender {
    file: File,
    key: SpoolKey,
    index: u64,
    size: u64,
    /// Plain bytes not yet a whole chunk, lost with the process like an
    /// unwritten frame, which the client sends again from the offset the next
    /// begin answers.
    pending: Vec<u8>,
    written: u64,
}

impl Appender {
    /// Open the spool at `path` for a plain file of `size` bytes, keeping the
    /// whole chunks already there. Answers it and how many plain bytes it holds.
    ///
    /// # Errors
    ///
    /// Fails when the file cannot be made or written.
    pub fn open(
        path: &Path,
        material: &LibraryKeyMaterial,
        size: u64,
    ) -> std::io::Result<(Self, u64)> {
        let mut file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(path)?;
        let mut held = file.metadata()?.len();
        let reusable = held >= HEADER
            && read_salt(&mut file).is_ok()
            && plain_in(held) <= size;
        let salt = if reusable {
            read_salt(&mut file)?
        } else {
            let salt = fresh_salt()?;
            file.set_len(0)?;
            file.seek(SeekFrom::Start(0))?;
            file.write_all(&salt_header(&salt))?;
            held = HEADER;
            salt
        };
        // A torn last chunk is dropped unless it is the one that completes the spool.
        let all = plain_in(held);
        let written = if all == size { all } else { all - all % CHUNK as u64 };
        let whole = written.div_ceil(CHUNK as u64);
        file.set_len(HEADER + written + whole * TAG_LEN as u64)?;
        file.seek(SeekFrom::End(0))?;
        let key = SpoolKey::derive(material, &salt);
        Ok((
            Self {
                file,
                key,
                index: whole,
                size,
                pending: Vec::new(),
                written,
            },
            written,
        ))
    }

    /// Take `payload`, the next plain bytes, sealing every chunk it completes
    /// and the last one when it brings the spool to its size.
    ///
    /// # Errors
    ///
    /// Fails when the file cannot be written.
    pub fn push(&mut self, payload: &[u8]) -> std::io::Result<()> {
        self.pending.extend_from_slice(payload);
        let held = self.written + self.pending.len() as u64;
        while self.pending.len() >= CHUNK || (held == self.size && !self.pending.is_empty()) {
            let take = self.pending.len().min(CHUNK);
            let chunk: Vec<u8> = self.pending.drain(..take).collect();
            self.written += take as u64;
            let last = self.written == self.size;
            self.file.write_all(&self.key.seal(self.index, last, &chunk)?)?;
            self.index += 1;
        }
        Ok(())
    }
}
