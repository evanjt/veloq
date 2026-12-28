//! The key the library file is sealed under: made here, held for the process
//! here, and kept recoverable beside the library.
//!
//! The key material is 48 random bytes, the 32-byte cipher key and then the
//! 16-byte salt the cipher reads from outside the file once the file's first 32
//! bytes are left plain. The two always travel together, so the salt is never
//! kept in one place only. The phone's key store holds the material. A lost key
//! store is not a lost library, because the material is also sealed under the
//! backup key's wraps in `routes.db.keys` beside the library, which the
//! recovery key or the platform key opens.
//!
//! The wrap is a sealed container of kind `library-key` (`seal::Kind`). Its
//! payload is the material followed by the library's id, so a wrap copied from
//! another library opens to an id that is not this one and is refused.
//!
//! The sidecar's layout:
//!
//! ```text
//! offset  size   field
//! 0       8      magic, ASCII `VQLIBKEY`
//! 8       2      format version, u16 little-endian, 1
//! 10      1      state: 0 plain, 1 converting, 2 keyed
//! 11      4      wrap length n, u32 little-endian, 0 when there is no wrap
//! 15      n      the wrap
//! ```
//!
//! The file is exactly `15 + n` bytes. One cut short, grown or of another
//! version reads as no sidecar, never as another key, and whether the library
//! is keyed is then read from the library file's own header.

use std::io::Read as _;
use std::path::Path;
use std::sync::Mutex;

use subtle::ConstantTimeEq as _;
use zeroize::Zeroizing;

use super::seal::{self, Kind, Randomness, SealError, Sealing};
use crate::poison::Recover;

/// The cipher key's length.
pub const KEY_LEN: usize = 32;
/// The salt's length.
pub const SALT_LEN: usize = 16;
/// The key and the salt together.
pub const MATERIAL_LEN: usize = KEY_LEN + SALT_LEN;

/// What sits after the database's name: `routes.db.keys`.
pub(crate) const SIDECAR_SUFFIX: &str = ".keys";

const MAGIC: &[u8; 8] = b"VQLIBKEY";
const FORMAT_VERSION: u16 = 1;
/// The magic, the version, the state and the wrap's length.
const PREFIX_LEN: usize = MAGIC.len() + 2 + 1 + 4;
/// A sidecar holds one short container, so this keeps a damaged file from
/// asking for a large read.
const MAX_SIDECAR_LEN: u64 = 64 * 1024;

const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";
/// Reserved by SQLite and always zero in a plain database. A keyed file leaves
/// only its first 32 bytes plain, so these are ciphertext there.
const RESERVED_START: usize = 72;
const RESERVED_END: usize = 92;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LibraryKeyError {
    #[error("The library key is not {MATERIAL_LEN} bytes")]
    BadMaterial,
    #[error("A different library key is already held for the open library")]
    KeyInUse,
    #[error("No library key is held")]
    NoKey,
    #[error("The library has no id to bind its key to")]
    NoLibraryId,
    #[error("There is no library key wrap beside the library")]
    NoWrap,
    #[error("This is not a library key wrap")]
    NotAWrap,
    #[error("This library key wrap belongs to another library")]
    OtherLibrary,
    #[error("The library key wrap could not be written: {0}")]
    Write(String),
    #[error(transparent)]
    Seal(#[from] SealError),
}

/// The library file's key and salt, cleared from memory when it drops.
pub struct LibraryKeyMaterial(Zeroizing<[u8; MATERIAL_LEN]>);

impl LibraryKeyMaterial {
    /// New random material.
    ///
    /// # Errors
    ///
    /// Fails when the random source does.
    pub fn generate(rng: &mut dyn Randomness) -> Result<Self, SealError> {
        let mut bytes = Zeroizing::new([0u8; MATERIAL_LEN]);
        rng.fill(&mut bytes[..])?;
        Ok(Self(bytes))
    }

    /// # Errors
    ///
    /// Fails unless `bytes` is exactly 48 bytes.
    pub fn from_slice(bytes: &[u8]) -> Result<Self, LibraryKeyError> {
        if bytes.len() != MATERIAL_LEN {
            return Err(LibraryKeyError::BadMaterial);
        }
        let mut material = Zeroizing::new([0u8; MATERIAL_LEN]);
        material.copy_from_slice(bytes);
        Ok(Self(material))
    }

    #[must_use]
    pub fn as_bytes(&self) -> &[u8; MATERIAL_LEN] {
        &self.0
    }

    /// The 32-byte cipher key.
    #[must_use]
    pub fn key(&self) -> &[u8] {
        &self.0[..KEY_LEN]
    }

    /// The 16-byte salt.
    #[must_use]
    pub fn salt(&self) -> &[u8] {
        &self.0[KEY_LEN..]
    }

    fn same_as(&self, other: &Self) -> bool {
        bool::from(self.0[..].ct_eq(&other.0[..]))
    }
}

impl Clone for LibraryKeyMaterial {
    fn clone(&self) -> Self {
        Self(Zeroizing::new(*self.0))
    }
}

impl std::fmt::Debug for LibraryKeyMaterial {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("LibraryKeyMaterial(..)")
    }
}

/// The one copy the process holds. Each process (the app, the push extension,
/// the widget refresh) is handed it by the platform before it opens a library.
static HELD: Mutex<Option<LibraryKeyMaterial>> = Mutex::new(None);

/// Whether this process has a library open or is opening one: the engine's lock
/// is taken by every open, so a held lock counts as open.
fn library_open() -> bool {
    match super::PERSISTENT_ENGINE.try_lock() {
        Ok(engine) => engine.is_some(),
        Err(std::sync::TryLockError::Poisoned(engine)) => engine.into_inner().is_some(),
        Err(std::sync::TryLockError::WouldBlock) => true,
    }
}

/// Hold `material` for the process. Handing over the key already held is
/// accepted at any time.
///
/// # Errors
///
/// [`LibraryKeyError::KeyInUse`] when a different key is held and a library is
/// open, since that library was opened under the held one.
pub fn set_library_key(material: LibraryKeyMaterial) -> Result<(), LibraryKeyError> {
    let mut held = HELD.lock_recover();
    let differs = held.as_ref().is_some_and(|key| !key.same_as(&material));
    if differs && library_open() {
        return Err(LibraryKeyError::KeyInUse);
    }
    *held = Some(material);
    Ok(())
}

/// Drop the held key, clearing it from memory.
pub fn clear_library_key() {
    *HELD.lock_recover() = None;
}

fn held_key() -> Option<LibraryKeyMaterial> {
    HELD.lock_recover().as_ref().cloned()
}

/// The key the library is opened under, for the opener.
pub(crate) fn held_library_key() -> Option<LibraryKeyMaterial> {
    held_key()
}

/// `material` sealed under the backup key's wraps, bound to `library_id`.
///
/// # Errors
///
/// Fails on an empty id, a seal with no wrap, or when the random source does.
pub fn wrap_library_key(
    material: &LibraryKeyMaterial,
    sealing: &Sealing,
    library_id: &str,
    rng: &mut dyn Randomness,
) -> Result<Vec<u8>, LibraryKeyError> {
    if library_id.is_empty() {
        return Err(LibraryKeyError::NoLibraryId);
    }
    let mut payload = Zeroizing::new(Vec::with_capacity(MATERIAL_LEN + library_id.len()));
    payload.extend_from_slice(material.as_bytes());
    payload.extend_from_slice(library_id.as_bytes());
    Ok(seal::seal(&payload, Kind::LibraryKey, sealing, rng)?)
}

/// The material a wrap holds, opened with the recovery key as the athlete
/// typed it, when the wrap belongs to the library `library_id`.
///
/// # Errors
///
/// As [`seal::open_with_recovery_key`], and [`LibraryKeyError::OtherLibrary`]
/// when the wrap was made for another library.
pub fn open_library_key_wrap(
    wrap: &[u8],
    recovery_key: &str,
    library_id: &str,
) -> Result<LibraryKeyMaterial, LibraryKeyError> {
    if seal::header(wrap)?.kind != Kind::LibraryKey {
        return Err(LibraryKeyError::NotAWrap);
    }
    let opened = seal::open_with_recovery_key(wrap, recovery_key)?;
    material_for(Zeroizing::new(opened.plaintext), library_id)
}

fn material_for(
    plaintext: Zeroizing<Vec<u8>>,
    library_id: &str,
) -> Result<LibraryKeyMaterial, LibraryKeyError> {
    let (material, id) = plaintext
        .split_at_checked(MATERIAL_LEN)
        .ok_or(LibraryKeyError::NotAWrap)?;
    if library_id.is_empty() || id != library_id.as_bytes() {
        return Err(LibraryKeyError::OtherLibrary);
    }
    LibraryKeyMaterial::from_slice(material)
}

/// Where a library stands on its way to being keyed, as its sidecar records.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
pub enum LibraryKeyState {
    Plain,
    /// A copy is being written under the key and has not replaced the file.
    Converting,
    Keyed,
}

impl LibraryKeyState {
    fn byte(self) -> u8 {
        match self {
            Self::Plain => 0,
            Self::Converting => 1,
            Self::Keyed => 2,
        }
    }

    fn from_byte(byte: u8) -> Option<Self> {
        match byte {
            0 => Some(Self::Plain),
            1 => Some(Self::Converting),
            2 => Some(Self::Keyed),
            _ => None,
        }
    }
}

/// What the library file's own header says, read without a key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
pub enum LibraryFileForm {
    /// No file, or an empty one SQLite has not written yet.
    Absent,
    Plain,
    Keyed,
    /// Too short to tell, unreadable, or not a database.
    Unrecognised,
}

/// What `routes.db.keys` holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sidecar {
    pub state: LibraryKeyState,
    pub wrap: Option<Vec<u8>>,
}

/// The sidecar beside `db_path`.
#[must_use]
pub fn sidecar_path(db_path: &str) -> String {
    format!("{db_path}{SIDECAR_SUFFIX}")
}

fn encode(sidecar: &Sidecar) -> Result<Vec<u8>, LibraryKeyError> {
    let wrap = sidecar.wrap.as_deref().unwrap_or_default();
    let wrap_len = u32::try_from(wrap.len()).map_err(|_| SealError::TooLarge)?;
    let mut out = Vec::with_capacity(PREFIX_LEN + wrap.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&FORMAT_VERSION.to_le_bytes());
    out.push(sidecar.state.byte());
    out.extend_from_slice(&wrap_len.to_le_bytes());
    out.extend_from_slice(wrap);
    Ok(out)
}

fn decode(bytes: &[u8]) -> Option<Sidecar> {
    let (magic, rest) = bytes.split_first_chunk::<8>()?;
    if magic != MAGIC {
        return None;
    }
    let (version, rest) = rest.split_first_chunk::<2>()?;
    if u16::from_le_bytes(*version) != FORMAT_VERSION {
        return None;
    }
    let (state, rest) = rest.split_first()?;
    let state = LibraryKeyState::from_byte(*state)?;
    let (len, wrap) = rest.split_first_chunk::<4>()?;
    if usize::try_from(u32::from_le_bytes(*len)).ok()? != wrap.len() {
        return None;
    }
    if wrap.is_empty() {
        return Some(Sidecar { state, wrap: None });
    }
    if seal::header(wrap).ok()?.kind != Kind::LibraryKey {
        return None;
    }
    Some(Sidecar {
        state,
        wrap: Some(wrap.to_vec()),
    })
}

/// The sidecar beside `db_path`, or `None` when there is none or it cannot be
/// read whole.
#[must_use]
pub fn read_sidecar(db_path: &str) -> Option<Sidecar> {
    let file = std::fs::File::open(sidecar_path(db_path)).ok()?;
    let mut bytes = Vec::new();
    file.take(MAX_SIDECAR_LEN + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    decode(&bytes)
}

/// Replace the sidecar beside `db_path` through a temporary file, a sync and a
/// rename, so a kill leaves the old sidecar or the new one and never part of
/// either.
///
/// # Errors
///
/// Fails when the file cannot be written.
pub fn write_sidecar(db_path: &str, sidecar: &Sidecar) -> Result<(), LibraryKeyError> {
    let bytes = encode(sidecar)?;
    crate::atomic_file::write_durably(Path::new(&sidecar_path(db_path)), &bytes)
        .map_err(|e| LibraryKeyError::Write(e.to_string()))?;
    super::backup_exclusion::keep_library_out_of_backup(db_path);
    Ok(())
}

/// Whether the file at `db_path` is a plain database, a keyed one or neither,
/// from its first 92 bytes alone, so a lost sidecar never makes a keyed library
/// read as plain or damaged.
#[must_use]
pub fn library_file_form(db_path: &str) -> LibraryFileForm {
    let file = match std::fs::File::open(db_path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return LibraryFileForm::Absent,
        Err(_) => return LibraryFileForm::Unrecognised,
    };
    let mut head = Vec::with_capacity(RESERVED_END);
    if file
        .take(RESERVED_END as u64)
        .read_to_end(&mut head)
        .is_err()
    {
        return LibraryFileForm::Unrecognised;
    }
    file_form(&head)
}

fn file_form(head: &[u8]) -> LibraryFileForm {
    if head.is_empty() {
        return LibraryFileForm::Absent;
    }
    let Some(reserved) = head.get(RESERVED_START..RESERVED_END) else {
        return LibraryFileForm::Unrecognised;
    };
    if !head.starts_with(SQLITE_MAGIC) {
        return LibraryFileForm::Unrecognised;
    }
    if reserved.iter().all(|&byte| byte == 0) {
        LibraryFileForm::Plain
    } else {
        LibraryFileForm::Keyed
    }
}

/// The held key sealed under `sealing` for the library `library_id`, written
/// to the sidecar beside `db_path` in place of any wrap it held. The sidecar
/// keeps the state it records, or takes it from the file when there is none.
///
/// A new recovery key is a new data key, so the wrap is written again under
/// the new seal, and the rename drops the old wrap with the old sidecar.
///
/// # Errors
///
/// Fails when no key is held, the id is empty, the seal has no wrap, or the
/// sidecar cannot be written.
pub fn wrap_held_library_key(
    db_path: &str,
    sealing: &Sealing,
    library_id: &str,
    rng: &mut dyn Randomness,
) -> Result<(), LibraryKeyError> {
    let material = held_key().ok_or(LibraryKeyError::NoKey)?;
    let wrap = wrap_library_key(&material, sealing, library_id, rng)?;
    let state = read_sidecar(db_path).map_or_else(
        || match library_file_form(db_path) {
            LibraryFileForm::Keyed => LibraryKeyState::Keyed,
            _ => LibraryKeyState::Plain,
        },
        |sidecar| sidecar.state,
    );
    write_sidecar(
        db_path,
        &Sidecar {
            state,
            wrap: Some(wrap),
        },
    )
}

/// The material the sidecar beside `db_path` holds, opened with the recovery
/// key, for the library `library_id`.
///
/// # Errors
///
/// [`LibraryKeyError::NoWrap`] when no readable sidecar holds a wrap, else as
/// [`open_library_key_wrap`].
pub fn open_sidecar_wrap(
    db_path: &str,
    recovery_key: &str,
    library_id: &str,
) -> Result<LibraryKeyMaterial, LibraryKeyError> {
    let wrap = read_sidecar(db_path)
        .and_then(|sidecar| sidecar.wrap)
        .ok_or(LibraryKeyError::NoWrap)?;
    open_library_key_wrap(&wrap, recovery_key, library_id)
}

/// Where the library at `db_path` stands, read without a key.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
pub struct FfiLibraryKeyState {
    /// What the sidecar records, or `None` when there is no readable sidecar.
    pub recorded: Option<LibraryKeyState>,
    /// What the library file's own header says.
    pub file: LibraryFileForm,
    /// Whether the sidecar holds a recovery wrap.
    pub has_wrap: bool,
}

/// The sidecar's state and the file's own form, side by side.
#[must_use]
pub fn library_key_state(db_path: &str) -> FfiLibraryKeyState {
    let sidecar = read_sidecar(db_path);
    FfiLibraryKeyState {
        recorded: sidecar.as_ref().map(|sidecar| sidecar.state),
        file: library_file_form(db_path),
        has_wrap: sidecar.is_some_and(|sidecar| sidecar.wrap.is_some()),
    }
}
