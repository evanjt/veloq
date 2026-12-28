//! The library file's key: made, held for the process, and wrapped beside the
//! library under the backup key.

use super::*;
use crate::persistence::library_key::{self as key, FfiLibraryKeyState, LibraryKeyMaterial};

fn library_key_error(error: key::LibraryKeyError) -> VeloqError {
    VeloqError::database(error.to_string())
}

/// New key material for a library: the 32-byte key and its 16-byte salt, for
/// the phone's key store to keep. Never logged.
#[uniffi::export]
pub fn make_library_key() -> Result<Vec<u8>, VeloqError> {
    let material = LibraryKeyMaterial::generate(&mut crate::persistence::seal::OsRandom)
        .map_err(|e| VeloqError::database(e.to_string()))?;
    Ok(material.as_bytes().to_vec())
}

/// Hold the library key for this process, before it opens the library.
///
/// # Errors
///
/// Fails when the material is not 48 bytes, or when a different key is held
/// while a library is open.
#[uniffi::export]
pub fn set_library_key(material: Vec<u8>) -> Result<(), VeloqError> {
    let material = zeroize::Zeroizing::new(material);
    let held = LibraryKeyMaterial::from_slice(&material).map_err(library_key_error)?;
    key::set_library_key(held).map_err(library_key_error)
}

/// Drop the library key this process holds.
#[uniffi::export]
pub fn clear_library_key() {
    key::clear_library_key();
}

/// Seal the held library key under `seal`'s wraps for the library
/// `library_id`, and write it beside the library at `db_path` in place of any
/// wrap there. Called again under the new seal when a new recovery key is
/// saved, which drops the old wrap.
///
/// # Errors
///
/// Fails when no key is held, the id is empty, the seal is malformed or has no
/// wrap, or the file cannot be written.
#[uniffi::export]
pub fn wrap_library_key(
    seal: FfiSeal,
    db_path: String,
    library_id: String,
) -> Result<(), VeloqError> {
    let sealing = crate::persistence::seal::Sealing::try_from(seal)?;
    key::wrap_held_library_key(
        &db_path,
        &sealing,
        &library_id,
        &mut crate::persistence::seal::OsRandom,
    )
    .map_err(library_key_error)
}

/// The library key the wrap beside `db_path` holds, opened with the recovery
/// key as the athlete typed it, when the wrap belongs to `library_id`. The
/// derivation takes a few hundred milliseconds, so it runs off the caller's
/// thread.
///
/// # Errors
///
/// Fails when there is no wrap, the recovery key does not open it, or it was
/// made for another library.
#[uniffi::export]
pub async fn open_library_key_wrap(
    db_path: String,
    library_id: String,
    recovery_key: String,
) -> Result<Vec<u8>, VeloqError> {
    let recovery_key = zeroize::Zeroizing::new(recovery_key);
    crate::runtime::ASYNC_RUNTIME
        .spawn_blocking(move || {
            key::open_sidecar_wrap(&db_path, &recovery_key, &library_id)
                .map(|material| material.as_bytes().to_vec())
                .map_err(library_key_error)
        })
        .await
        .unwrap_or_else(|e| {
            Err(VeloqError::database(format!(
                "Library key thread died: {e}"
            )))
        })
}

/// Whether the library at `db_path` is plain, converting or keyed, as its
/// sidecar records and as its own header says, and whether a wrap is kept.
#[uniffi::export]
pub fn library_key_state(db_path: String) -> FfiLibraryKeyState {
    key::library_key_state(&db_path)
}
