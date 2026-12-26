use super::*;
use crate::persistence::seal::{OsRandom, PlatformKey, device_secret};

/// What the athlete is told when the phone's identity cannot be opened and the
/// links made under it are gone.
pub const NEEDS_RELINK: &str = "this phone needs to be linked again";

/// Why no identity can be read or made yet: the platform has not handed over
/// the device secret in this process. Nothing is changed.
pub const NO_DEVICE_SECRET: &str = "the device secret is not available yet";

/// The stored form begins with this tag, then the certificate's length, the
/// certificate, and the private key sealed under the device secret. A stored
/// value without the tag is the older plain form: the certificate's length, the
/// certificate, then the private key as it was.
pub(super) const IDENTITY_TAG: &[u8; 4] = b"VQI1";

/// The device secret the platform keeps, handed over at each native open.
pub(super) static DEVICE_SECRET: Mutex<Option<PlatformKey>> = Mutex::new(None);

/// Hand the engine the 32-byte secret the platform keeps for this device.
///
/// # Errors
///
/// Fails unless `bytes` is 32 bytes long.
pub fn set_device_secret(bytes: &[u8]) -> Result<(), String> {
    let key = PlatformKey::from_slice(bytes).map_err(|error| error.to_string())?;
    *DEVICE_SECRET.lock_recover() = Some(key);
    Ok(())
}

/// The platform answered that it holds no secret for this device and made a
/// new one, `bytes`. The identity sealed under the old secret cannot be opened,
/// so it goes, and every link made under it with it: each computer is linked
/// again. Only a definite answer of no such key calls this; a timeout or a
/// locked store changes nothing.
///
/// # Errors
///
/// Fails unless `bytes` is 32 bytes long, or when the engine is not open.
pub fn replace_device_secret(bytes: &[u8]) -> Result<(), String> {
    let key = PlatformKey::from_slice(bytes).map_err(|error| error.to_string())?;
    // Answered by the next Linked devices read, which says so while the flag stands.
    settings_conn::with_settings_conn(linked_devices::reset_identity)
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())?;
    super::super::wake_registry::kick();
    *DEVICE_SECRET.lock_recover() = Some(key);
    Ok(())
}

pub(super) fn device_secret() -> Result<PlatformKey, String> {
    DEVICE_SECRET
        .lock_recover()
        .clone()
        .ok_or_else(|| NO_DEVICE_SECRET.to_owned())
}

pub(super) fn identity_aad(certificate: &[u8]) -> Vec<u8> {
    let mut aad = b"veloq-remote-identity".to_vec();
    aad.extend_from_slice(certificate);
    aad
}

pub(super) fn encode(cert: &DtlsCert, secret: &PlatformKey) -> Result<Vec<u8>, String> {
    let sealed = device_secret::seal_with_device_secret(
        secret,
        &identity_aad(&cert.certificate),
        &cert.private_key,
        &mut OsRandom,
    )
    .map_err(|error| error.to_string())?;
    let mut bytes = IDENTITY_TAG.to_vec();
    bytes.extend_from_slice(&(cert.certificate.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&cert.certificate);
    bytes.extend_from_slice(&sealed);
    Ok(bytes)
}

/// What a stored identity holds: the certificate, and the sealed private key
/// when the form is the sealed one.
pub(super) enum Stored<'a> {
    Sealed {
        certificate: &'a [u8],
        sealed_key: &'a [u8],
    },
    Plain,
}

pub(super) fn parse(bytes: &[u8]) -> Stored<'_> {
    let Some(rest) = bytes.strip_prefix(IDENTITY_TAG) else {
        return Stored::Plain;
    };
    let Some((len, rest)) = rest.split_first_chunk::<4>() else {
        return Stored::Plain;
    };
    let len = u32::from_le_bytes(*len) as usize;
    if rest.len() <= len {
        return Stored::Plain;
    }
    let (certificate, sealed_key) = rest.split_at(len);
    Stored::Sealed {
        certificate,
        sealed_key,
    }
}

pub(super) fn read_identity() -> Result<Option<Vec<u8>>, String> {
    read_pool::with_read_conn(linked_devices::identity)
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())
}

/// Make the certificate and keep it sealed. A plain identity from a build that
/// kept the key unsealed is replaced, with the links made under it, because
/// its old bytes cannot be taken back out of the file.
pub(super) fn make_identity(replace_plain: bool) -> Result<Vec<u8>, String> {
    let secret = device_secret()?;
    super::super::install_crypto();
    let made = str0m::crypto::from_feature_flags()
        .dtls_provider
        .generate_certificate()
        .ok_or("could not make a certificate")?;
    let bytes = encode(&made, &secret)?;
    settings_conn::with_settings_conn(|conn| {
        if replace_plain {
            let _ = linked_devices::reset_identity(conn)?;
        }
        linked_devices::store_identity_if_absent(conn, &bytes)
    })
    .ok_or("engine not initialised")?
    .map_err(|error| error.to_string())?;
    read_identity()?.ok_or_else(|| "the kept certificate does not read back".into())
}

/// The stored identity, made when none is kept.
pub(super) fn stored_identity() -> Result<Vec<u8>, String> {
    match read_identity()? {
        Some(bytes) if matches!(parse(&bytes), Stored::Sealed { .. }) => Ok(bytes),
        Some(_) => make_identity(true),
        None => make_identity(false),
    }
}

/// The phone's public certificate, which a browser pins. Made and kept on first
/// use so a browser that pinned it recognises the phone on every later
/// connection. Reading it needs no device secret once it is kept.
pub(crate) fn public_certificate() -> Result<Vec<u8>, String> {
    match parse(&stored_identity()?) {
        Stored::Sealed { certificate, .. } => Ok(certificate.to_vec()),
        Stored::Plain => Err("the kept certificate does not read back".into()),
    }
}

/// The phone's certificate with its private key, which only the device secret
/// opens. A key that does not open under the secret is [`NEEDS_RELINK`] and
/// nothing is changed: the platform alone says whether the secret is gone.
pub(crate) fn certificate() -> Result<DtlsCert, String> {
    let bytes = stored_identity()?;
    let Stored::Sealed {
        certificate,
        sealed_key,
    } = parse(&bytes)
    else {
        return Err("the kept certificate does not read back".into());
    };
    let secret = device_secret()?;
    let private_key =
        device_secret::open_with_device_secret(&secret, &identity_aad(certificate), sealed_key)
            .map_err(|_| NEEDS_RELINK.to_owned())?;
    Ok(DtlsCert {
        certificate: certificate.to_vec(),
        private_key: private_key.to_vec(),
    })
}

/// Every address a client may reach this phone at, the one the system sends
/// from towards the internet first. Nothing is sent.
pub(super) fn local_addresses() -> Result<Vec<IpAddr>, String> {
    let usable = veloq_link::addresses::usable_addresses();
    if usable.is_empty() {
        return Err("no network address".into());
    }
    Ok(usable)
}
