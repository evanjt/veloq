//! What a paired client keeps on disk: its certificate and the secret and
//! fingerprint it reconnects with. The file is private to the user.

use std::io::Write;
use std::net::SocketAddr;
use std::path::Path;

use serde_json::{Value, json};
use veloq_link::client::{Hello, Identity};
use veloq_link::pairing::{SECRET_BYTES, decode_unpadded, encode_secret};

use crate::atomic::write_atomic;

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
    /// The rights the pairing asked for. The phone may have granted less, and it
    /// never grants more, so a pairing that asked to read alone holds no more than
    /// that. Empty for a file written before rights were kept.
    pub scope: Vec<String>,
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
            scope: value["scope"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect(),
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

    /// Write the file, readable by its owner alone. The bytes reach the path
    /// only once complete, so a reader sees the old file or the new one, and a
    /// failed save leaves the old one in place.
    pub fn save(&self, path: &Path) -> Result<(), String> {
        let (certificate, private_key) = self.identity.to_der();
        let mut text = json!({
            "certificate": encode_secret(certificate),
            "privateKey": encode_secret(private_key),
            "secret": encode_secret(&self.secret),
            "phone": self.phone,
            "scope": self.scope,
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
        let bytes = text.to_string();
        write_atomic(
            path,
            |out| out.write_all(bytes.as_bytes()).map_err(|e| e.to_string()),
            |e| e.to_string(),
        )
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

#[cfg(test)]
mod tests {
    use super::*;

    fn saved(phone: &str) -> Saved {
        Saved {
            identity: Identity::generate().unwrap(),
            secret: [7; SECRET_BYTES],
            phone: phone.to_owned(),
            phone_addresses: vec!["192.0.2.20:29170".parse().unwrap()],
            scope: Vec::new(),
        }
    }

    /// Scenario: a pairing is saved after it asked for reading and editing, and a
    /// file written before rights were kept is read again.
    /// Expected behaviour: the rights asked come back as saved, and a file that
    /// names none reads as holding none.
    #[test]
    fn a_pairing_keeps_the_rights_it_asked_and_an_older_file_holds_none() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("pairing.json");
        let mut asked = saved("phone");
        asked.scope = vec!["read".into(), "edit".into()];

        asked.save(&path).unwrap();
        assert_eq!(Saved::load(&path).unwrap().unwrap().scope, ["read", "edit"]);

        let mut text: Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        text.as_object_mut().unwrap().remove("scope");
        std::fs::write(&path, text.to_string()).unwrap();
        assert!(Saved::load(&path).unwrap().unwrap().scope.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn saving_over_a_file_others_can_read_leaves_it_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("pairing.json");
        std::fs::write(&path, b"an older pairing").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();

        saved("new-phone").save(&path).unwrap();

        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert_eq!(Saved::load(&path).unwrap().unwrap().phone, "new-phone");
    }

    #[cfg(unix)]
    #[test]
    fn a_save_that_cannot_write_leaves_the_pairing_it_would_replace() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("pairing.json");
        saved("old-phone").save(&path).unwrap();
        std::fs::set_permissions(folder.path(), std::fs::Permissions::from_mode(0o500)).unwrap();

        let result = saved("new-phone").save(&path);

        std::fs::set_permissions(folder.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
        assert!(result.is_err());
        assert_eq!(Saved::load(&path).unwrap().unwrap().phone, "old-phone");
    }
}
