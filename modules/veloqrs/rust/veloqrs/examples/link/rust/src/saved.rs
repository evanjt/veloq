//! What a paired client keeps on disk: its certificate and the secret and
//! fingerprint it reconnects with. The file is private to the user.

use std::net::SocketAddr;
use std::path::Path;

use serde_json::{Value, json};
use veloq_link::client::{Hello, Identity};
use veloq_link::pairing::{SECRET_BYTES, decode_unpadded, encode_secret};

/// A paired client.
pub struct Saved {
    pub identity: Identity,
    pub secret: [u8; SECRET_BYTES],
    /// The phone's certificate fingerprint, which a reconnect checks.
    pub phone: String,
    /// Where the phone's direct listener last said it was open, which a
    /// reconnect tries before the relay.
    pub phone_address: Option<SocketAddr>,
}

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
            phone_address: value["phoneAddress"]
                .as_str()
                .map(|text| {
                    text.parse()
                        .map_err(|_| format!("{} holds an unreadable phoneAddress", path.display()))
                })
                .transpose()?,
        }))
    }

    /// Keep the address a hello names, when it names one that differs from the
    /// kept one. True when the pairing changed and is worth writing again.
    pub fn keep(&mut self, hello: &Hello) -> bool {
        match hello.direct {
            Some(address) if self.phone_address != Some(address) => {
                self.phone_address = Some(address);
                true
            }
            _ => false,
        }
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
        if let Some(address) = self.phone_address {
            text["phoneAddress"] = json!(address.to_string());
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        write_private(path, text.to_string().as_bytes()).map_err(|e| e.to_string())
    }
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
