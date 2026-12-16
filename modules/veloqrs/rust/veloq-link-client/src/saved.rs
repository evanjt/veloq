//! What a paired client keeps on disk: its certificate and the secret and
//! fingerprint it reconnects with. The file is private to the user.

use std::net::SocketAddr;
use std::path::Path;

use serde_json::{Value, json};
use veloq_link::client::{Hello, Identity};
use veloq_link::pairing::{SECRET_BYTES, decode_unpadded, encode_secret};

/// A paired client.
#[derive(Clone)]
pub struct Saved {
    pub identity: Identity,
    pub secret: [u8; SECRET_BYTES],
    /// The phone's certificate fingerprint, which a reconnect checks.
    pub phone: String,
    /// Where the phone's direct listener answered, newest first and at most
    /// [`KEPT_ADDRESSES`], which a reconnect tries before it browses or uses
    /// the relay.
    pub phone_addresses: Vec<SocketAddr>,
}

/// How many addresses a pairing keeps.
pub const KEPT_ADDRESSES: usize = 5;

impl Saved {
    /// Read the file, or none when there is not one yet.
    pub fn load(path: &Path) -> Result<Option<Self>, String> {
        let text = match std::fs::read_to_string(path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.to_string()),
        };
        let value: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        let field = |key: &str| {
            value[key]
                .as_str()
                .ok_or_else(|| format!("{} holds no {key}", path.display()))
        };
        let bytes =
            |key: &str| decode_unpadded(field(key)?).ok_or_else(|| format!("{key} is not base64"));
        Ok(Some(Self {
            identity: Identity::from_der(bytes("certificate")?, bytes("privateKey")?),
            secret: bytes("secret")?
                .try_into()
                .map_err(|_| "the secret is not 32 bytes".to_string())?,
            phone: field("phone")?.to_owned(),
            phone_addresses: kept_addresses(&value, path)?,
        }))
    }

    /// Keep every address a hello names ahead of those kept before, in its
    /// order. True when the pairing changed and is worth writing again.
    pub fn keep(&mut self, hello: &Hello) -> bool {
        let before = self.phone_addresses.clone();
        for address in hello.direct_others.iter().rev().chain(&hello.direct) {
            self.remember(*address);
        }
        self.phone_addresses != before
    }

    /// Put `address` first among the kept ones, dropping the oldest past
    /// [`KEPT_ADDRESSES`]. False when it was already first.
    pub fn remember(&mut self, address: SocketAddr) -> bool {
        if self.phone_addresses.first() == Some(&address) {
            return false;
        }
        self.phone_addresses.retain(|kept| *kept != address);
        self.phone_addresses.insert(0, address);
        self.phone_addresses.truncate(KEPT_ADDRESSES);
        true
    }

    /// Write the file, readable by its owner alone.
    pub fn save(&self, path: &Path) -> Result<(), String> {
        let (certificate, private_key) = self.identity.to_der();
        let mut text = json!({
            "certificate": encode_secret(certificate),
            "privateKey": encode_secret(private_key),
            "secret": encode_secret(&self.secret),
            "phone": self.phone,
        });
        if !self.phone_addresses.is_empty() {
            let kept: Vec<String> = self
                .phone_addresses
                .iter()
                .map(ToString::to_string)
                .collect();
            text["phoneAddresses"] = json!(kept);
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        write_private(path, text.to_string().as_bytes()).map_err(|e| e.to_string())
    }
}

/// The kept addresses: the list a newer file holds, else the one address an
/// older file kept.
fn kept_addresses(value: &Value, path: &Path) -> Result<Vec<SocketAddr>, String> {
    let unreadable = || format!("{} holds an unreadable phone address", path.display());
    let texts: Vec<&str> = match value["phoneAddresses"].as_array() {
        Some(list) => list.iter().filter_map(Value::as_str).collect(),
        None => value["phoneAddress"].as_str().into_iter().collect(),
    };
    texts
        .into_iter()
        .take(KEPT_ADDRESSES)
        .map(|text| text.parse().map_err(|_| unreadable()))
        .collect()
}

#[cfg(unix)]
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(bytes)
}

#[cfg(not(unix))]
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    std::fs::write(path, bytes)
}
