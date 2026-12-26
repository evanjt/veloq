//! The backup key and seal records the app holds, and the free functions that name backup objects.

use super::*;

/// One wrap of the data key in a seal: which secret opens it, its nonce and
/// the wrapped key.
// link-secret: a wrap of the data key, which every backup file already carries
#[derive(Debug, Clone, uniffi::Record)]
pub struct FfiSealWrap {
    /// `secret`, `recovery` or `platform`.
    pub by: String,
    pub nonce: Vec<u8>,
    pub wrapped: Vec<u8>,
}

/// What a run needs to write a sealed record: the data key, its id, the
/// derivation its wraps share and the wraps. Held in the keychain by the app,
/// and never logged.
// link-secret: the data key, which opens every backup sealed under it
#[derive(Clone, uniffi::Record)]
pub struct FfiSeal {
    pub dek: Vec<u8>,
    pub key_id: Vec<u8>,
    pub kdf_m_kib: u32,
    pub kdf_t: u32,
    pub kdf_p: u32,
    pub kdf_salt: Vec<u8>,
    pub wraps: Vec<FfiSealWrap>,
}

impl std::fmt::Debug for FfiSeal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("FfiSeal(..)")
    }
}

impl From<&crate::persistence::seal::Sealing> for FfiSeal {
    fn from(sealing: &crate::persistence::seal::Sealing) -> Self {
        use crate::persistence::seal::WrapBy;
        Self {
            dek: sealing.dek.as_bytes().to_vec(),
            key_id: sealing.key_id.to_vec(),
            kdf_m_kib: sealing.kdf.m_kib,
            kdf_t: sealing.kdf.t,
            kdf_p: sealing.kdf.p,
            kdf_salt: sealing.kdf.salt.to_vec(),
            wraps: sealing
                .wraps
                .iter()
                .map(|wrap| FfiSealWrap {
                    by: match wrap.by {
                        WrapBy::Secret => "secret",
                        WrapBy::Recovery => "recovery",
                        WrapBy::Platform => "platform",
                    }
                    .to_string(),
                    nonce: wrap.nonce.to_vec(),
                    wrapped: wrap.wrapped.to_vec(),
                })
                .collect(),
        }
    }
}

/// A new backup key: what a run seals with, and the recovery key to show the
/// athlete. Both are held by the app and never logged.
// link-secret: the data key and the recovery key, which open every backup sealed under them
#[derive(Clone, uniffi::Record)]
pub struct FfiBackupKey {
    pub seal: FfiSeal,
    /// 26 base32 characters.
    pub recovery_key: String,
}

pub(super) fn seal_error(error: crate::persistence::seal::SealError) -> VeloqError {
    VeloqError::database(error.to_string())
}

/// Make the data key and key id, with the recovery wrap and, when a platform
/// key is given, the platform wrap.
#[uniffi::export]
pub fn make_backup_key(platform_key: Option<Vec<u8>>) -> Result<FfiBackupKey, VeloqError> {
    use crate::persistence::seal::{
        KdfParams, OsRandom, PlatformKey, make_backup_key_with, make_recovery_key,
    };
    let mut rng = OsRandom;
    let platform = platform_key
        .map(|bytes| PlatformKey::from_slice(&bytes))
        .transpose()
        .map_err(seal_error)?;
    let recovery_key = make_recovery_key(&mut rng).map_err(seal_error)?;
    let kdf = KdfParams::standard(&mut rng).map_err(seal_error)?;
    let sealing = make_backup_key_with(kdf, &recovery_key, platform.as_ref(), &mut rng)
        .map_err(seal_error)?;
    Ok(FfiBackupKey {
        seal: FfiSeal::from(&sealing),
        recovery_key,
    })
}

/// A new data key and key id with a recovery wrap under `recovery_key`, as
/// typed or as shown, and a platform wrap when a platform key is given. A phone
/// that restored with a recovery key keeps it through this, with a data key of
/// its own.
#[uniffi::export]
pub fn make_backup_key_for(
    recovery_key: String,
    platform_key: Option<Vec<u8>>,
) -> Result<FfiSeal, VeloqError> {
    use crate::persistence::seal::{KdfParams, OsRandom, PlatformKey, make_backup_key_with};
    let mut rng = OsRandom;
    let platform = platform_key
        .map(|bytes| PlatformKey::from_slice(&bytes))
        .transpose()
        .map_err(seal_error)?;
    let kdf = KdfParams::standard(&mut rng).map_err(seal_error)?;
    let sealing = make_backup_key_with(kdf, &recovery_key, platform.as_ref(), &mut rng)
        .map_err(seal_error)?;
    Ok(FfiSeal::from(&sealing))
}

/// The same data key with a platform wrap under `platform_key`, replacing any
/// platform wrap it carried.
#[uniffi::export]
pub fn wrap_backup_key(seal: FfiSeal, platform_key: Vec<u8>) -> Result<FfiSeal, VeloqError> {
    use crate::persistence::seal::{OsRandom, PlatformKey, Sealing, rewrap_platform};
    let key = PlatformKey::from_slice(&platform_key).map_err(seal_error)?;
    let sealing = Sealing::try_from(seal)?;
    let next = rewrap_platform(&sealing, &key, &mut OsRandom).map_err(seal_error)?;
    Ok(FfiSeal::from(&next))
}

/// Hold the backup key a linked browser's sealed export seals under, or clear
/// it with `None` while the recovery key is not saved, so that export is
/// refused rather than written open.
///
/// # Errors
///
/// Fails when the key is malformed.
#[uniffi::export]
pub fn hold_link_export_seal(seal: Option<FfiSeal>) -> Result<(), VeloqError> {
    let sealing = seal
        .map(crate::persistence::seal::Sealing::try_from)
        .transpose()?;
    crate::remote::export::hold_seal(sealing);
    Ok(())
}

/// The name of the manifest object the library sealed under `seal` keeps at a
/// carrier, which a restore lists to find its packs.
#[uniffi::export]
pub fn pack_manifest_name(seal: FfiSeal) -> Result<String, VeloqError> {
    let sealing = crate::persistence::seal::Sealing::try_from(seal)?;
    Ok(crate::persistence::seal::pack::manifest_name(
        &sealing.key_id,
    ))
}

/// The start of every pack object's name the library sealed under `seal`
/// keeps at a carrier, which a restore lists to find its packs when the
/// manifest is missing.
#[uniffi::export]
pub fn pack_name_prefix(seal: FfiSeal) -> Result<String, VeloqError> {
    let sealing = crate::persistence::seal::Sealing::try_from(seal)?;
    Ok(crate::persistence::seal::pack::pack_name_prefix(
        &sealing.key_id,
    ))
}

/// The offer for the packs a carrier lists under [`pack_name_prefix`] when it
/// holds no manifest for them: each named by its month, without rides, since
/// the manifest is what counts them.
#[uniffi::export]
pub fn pack_offer_from_listing(
    listing: Vec<crate::persistence::seal::pack_restore::ListedObject>,
    seal: FfiSeal,
) -> Result<crate::persistence::seal::pack_restore::PackOffer, VeloqError> {
    let sealing = crate::persistence::seal::Sealing::try_from(seal)?;
    Ok(crate::persistence::seal::pack_restore::pack_offer_from_listing(&listing, &sealing.key_id))
}

/// The name of the wellness object the library sealed under `seal` keeps at a
/// carrier, which a restore lists to find it.
#[uniffi::export]
pub fn wellness_object_name(seal: FfiSeal) -> Result<String, VeloqError> {
    let sealing = crate::persistence::seal::Sealing::try_from(seal)?;
    Ok(crate::persistence::seal::pack::wellness_name(
        &sealing.key_id,
    ))
}

pub(super) fn fixed<const N: usize>(bytes: &[u8], what: &str) -> Result<[u8; N], VeloqError> {
    <[u8; N]>::try_from(bytes)
        .map_err(|_| VeloqError::database(format!("The backup key's {what} is not {N} bytes")))
}

impl TryFrom<FfiSeal> for crate::persistence::seal::Sealing {
    type Error = VeloqError;

    fn try_from(seal: FfiSeal) -> Result<Self, VeloqError> {
        use crate::persistence::seal::{Dek, KdfAlg, KdfParams, Sealing, Wrap, WrapBy};
        let wraps = seal
            .wraps
            .iter()
            .map(|wrap| {
                let by = match wrap.by.as_str() {
                    "secret" => WrapBy::Secret,
                    "recovery" => WrapBy::Recovery,
                    "platform" => WrapBy::Platform,
                    other => {
                        return Err(VeloqError::database(format!(
                            "The backup key has a wrap by {other}, which is not a role"
                        )));
                    }
                };
                Ok(Wrap {
                    by,
                    nonce: fixed(&wrap.nonce, "wrap nonce")?,
                    wrapped: fixed(&wrap.wrapped, "wrapped key")?,
                })
            })
            .collect::<Result<Vec<_>, VeloqError>>()?;
        Ok(Sealing {
            dek: Dek::from_bytes(fixed(&seal.dek, "data key")?),
            key_id: fixed(&seal.key_id, "id")?,
            kdf: KdfParams {
                alg: KdfAlg::Argon2id,
                version: crate::persistence::seal::ARGON2_VERSION,
                m_kib: seal.kdf_m_kib,
                t: seal.kdf_t,
                p: seal.kdf_p,
                salt: fixed(&seal.kdf_salt, "salt")?,
            },
            wraps,
        })
    }
}

impl From<crate::persistence::seal::Sealing> for FfiSeal {
    fn from(sealing: crate::persistence::seal::Sealing) -> Self {
        use crate::persistence::seal::WrapBy;
        FfiSeal {
            dek: sealing.dek.as_bytes().to_vec(),
            key_id: sealing.key_id.to_vec(),
            kdf_m_kib: sealing.kdf.m_kib,
            kdf_t: sealing.kdf.t,
            kdf_p: sealing.kdf.p,
            kdf_salt: sealing.kdf.salt.to_vec(),
            wraps: sealing
                .wraps
                .iter()
                .map(|wrap| FfiSealWrap {
                    by: match wrap.by {
                        WrapBy::Secret => "secret",
                        WrapBy::Recovery => "recovery",
                        WrapBy::Platform => "platform",
                    }
                    .to_string(),
                    nonce: wrap.nonce.to_vec(),
                    wrapped: wrap.wrapped.to_vec(),
                })
                .collect(),
        }
    }
}

pub(super) fn platform_key_from(
    bytes: &[u8],
) -> Result<crate::persistence::seal::PlatformKey, VeloqError> {
    crate::persistence::seal::PlatformKey::from_slice(bytes).map_err(seal_error)
}
