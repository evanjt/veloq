//! What this computer keeps of the phone's answers, so the dashboard opens
//! while the phone is away: the one owner of that copy.
//!
//! Each answer is one file, sealed with AES-256-GCM under a key derived from
//! the pairing secret and named by an HMAC under a second derived key, so
//! nothing of an answer, its method or its arguments is on disk in the clear.
//! The phone is the only writer: an answer is kept as the phone gave it and is
//! replaced by a later one, and nothing is edited or queued here. A link that
//! ends takes its copy with it.

use std::ffi::OsString;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, Key, KeyInit};
use serde_json::{Value, json};
use veloq_link::digest::hmac_sha256;
use veloq_link::pairing::{SECRET_BYTES, lapsed};

use crate::methods;

const NONCE_BYTES: usize = 12;

/// The most answers kept. Opening a copy drops the ones read longest ago past it.
const MOST: usize = 512;

/// What the place is named by. No answer's key, which starts with its method,
/// is spelled so.
const PLACE: &str = " place";

/// Where the copy of the link paired in the file `state` is kept.
#[must_use]
pub fn beside(state: &Path) -> PathBuf {
    let mut name = state.file_name().map_or_else(OsString::new, OsString::from);
    name.push(".copy");
    state.with_file_name(name)
}

/// Delete the copy at `dir`, whichever pairing sealed it.
///
/// # Errors
///
/// When something of it is left.
pub fn erase(dir: &Path) -> Result<(), String> {
    let left = |why: &dyn std::fmt::Display| {
        format!(
            "The copy of the library on this computer was not deleted ({why}). Delete {}",
            dir.display()
        )
    };
    match fs::remove_dir_all(dir) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(left(&error)),
        _ if dir.exists() => Err(left(&"it is still there")),
        _ => Ok(()),
    }
}

/// An answer as the phone gave it.
#[derive(Debug, Clone, PartialEq)]
pub struct Held {
    pub value: Value,
    /// The digest of the text it arrived as, by which the phone is asked
    /// whether it still stands.
    pub digest: String,
    /// When the phone last gave it or said it stands, in UTC seconds.
    pub read_at: i64,
}

/// The item of the library an answer is about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Item {
    pub domain: String,
    pub id: String,
}

impl Item {
    /// The item `method` answers about when asked `params`.
    #[must_use]
    pub fn of(method: &str, params: &Value) -> Option<Self> {
        let item = methods::find(method)?.item.as_ref()?;
        Some(Self {
            domain: item.domain.clone(),
            id: params[&item.argument].as_str()?.to_owned(),
        })
    }

    /// Whether `gone`, the removed items by domain, names this one. An
    /// activity's series go with the activity and are never named themselves.
    fn is_in(&self, gone: &Value) -> bool {
        let names = |domain: &str| {
            gone[domain]
                .as_array()
                .is_some_and(|ids| ids.iter().any(|id| *id == self.id))
        };
        names(&self.domain) || (self.domain == "series" && names("activities"))
    }
}

/// Where in the phone's change feed the copy stands.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Place {
    /// The phone's library the answers are of, empty before it has named one.
    pub epoch: String,
    pub revision: u64,
    /// When the link was last up, in UTC seconds.
    pub linked_at: i64,
}

/// The copy of one link.
pub struct HeldCopy {
    dir: PathBuf,
    sealing: Key<Aes256Gcm>,
    naming: [u8; 32],
    place: Place,
}

impl HeldCopy {
    /// The copy at `dir` under the pairing `secret`, as of `now` in UTC
    /// seconds. One another pairing sealed, and one whose link has lapsed, are
    /// deleted first.
    ///
    /// # Errors
    ///
    /// When a copy that is to be deleted cannot be.
    pub fn open(dir: PathBuf, secret: &[u8; SECRET_BYTES], now: i64) -> Result<Self, String> {
        let mut copy = Self {
            dir,
            sealing: hmac_sha256(secret, &[b"veloq terminal copy seal"]).into(),
            naming: hmac_sha256(secret, &[b"veloq terminal copy name"]),
            place: Place::default(),
        };
        match copy.kept_place() {
            Some(place) if !lapsed(place.linked_at, now) => copy.place = place,
            _ => erase(&copy.dir)?,
        }
        copy.prune();
        Ok(copy)
    }

    #[must_use]
    pub fn place(&self) -> &Place {
        &self.place
    }

    pub fn set_place(&mut self, place: Place) {
        self.put(
            PLACE,
            &json!({
                "epoch": place.epoch,
                "revision": place.revision,
                "linkedAt": place.linked_at,
            }),
        );
        self.place = place;
    }

    /// Whether answers to `method` are kept: never one that is live.
    #[must_use]
    pub fn keeps(method: &str) -> bool {
        methods::find(method).is_some_and(|row| row.held)
    }

    /// The answer kept at `key`. One that cannot be opened is dropped.
    #[must_use]
    pub fn read(&self, key: &str) -> Option<Held> {
        let path = self.path(key);
        let mut record = self.opened(&path).or_else(|| {
            let _ = fs::remove_file(&path);
            None
        })?;
        Some(Held {
            value: record["value"].take(),
            digest: record["digest"].as_str().unwrap_or_default().to_owned(),
            read_at: record["readAt"].as_i64()?,
        })
    }

    /// Keep `held` at `key` in place of the one there. One that cannot be
    /// written, such as to a full disk, leaves the earlier answer.
    pub fn write(&self, key: &str, item: Option<&Item>, held: &Held) {
        self.put(
            key,
            &json!({
                "readAt": held.read_at,
                "digest": held.digest,
                "item": item.map(|item| json!({ "domain": item.domain, "id": item.id })),
                "value": held.value,
            }),
        );
    }

    /// Drop the answers about the items the phone removed, `gone` naming them
    /// by domain.
    pub fn drop_gone(&self, gone: &Value) {
        let named = gone
            .as_object()
            .is_some_and(|gone| gone.values().any(|ids| ids != &json!([])));
        if !named {
            return;
        }
        for path in self.files() {
            let about = self.opened(&path).and_then(|record| {
                Some(Item {
                    domain: record["item"]["domain"].as_str()?.to_owned(),
                    id: record["item"]["id"].as_str()?.to_owned(),
                })
            });
            if about.is_some_and(|item| item.is_in(gone)) {
                let _ = fs::remove_file(path);
            }
        }
    }

    /// Drop every answer: the phone's library is another.
    pub fn empty(&self) {
        for path in self.files() {
            let _ = fs::remove_file(path);
        }
    }

    /// Delete the copy: the link has ended.
    ///
    /// # Errors
    ///
    /// When something of it is left.
    pub fn erase(self) -> Result<(), String> {
        erase(&self.dir)
    }

    fn kept_place(&self) -> Option<Place> {
        let kept = self.opened(&self.path(PLACE))?;
        Some(Place {
            epoch: kept["epoch"].as_str()?.to_owned(),
            revision: kept["revision"].as_u64()?,
            linked_at: kept["linkedAt"].as_i64()?,
        })
    }

    fn path(&self, key: &str) -> PathBuf {
        let name = hmac_sha256(&self.naming, &[key.as_bytes()]);
        self.dir.join(
            name.iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>(),
        )
    }

    /// Every file of the copy but the place.
    fn files(&self) -> Vec<PathBuf> {
        let place = self.path(PLACE);
        fs::read_dir(&self.dir)
            .into_iter()
            .flatten()
            .filter_map(|entry| Some(entry.ok()?.path()))
            .filter(|path| *path != place)
            .collect()
    }

    fn prune(&self) {
        let mut files = self.files();
        if files.len() <= MOST {
            return;
        }
        files.sort_by_cached_key(|path| {
            fs::metadata(path)
                .and_then(|about| about.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH)
        });
        for path in &files[..files.len() - MOST] {
            let _ = fs::remove_file(path);
        }
    }

    /// The record in the file at `path`, none when there is none this link sealed
    /// under that name.
    fn opened(&self, path: &Path) -> Option<Value> {
        let bytes = fs::read(path).ok()?;
        let (nonce, sealed) = bytes.split_first_chunk::<NONCE_BYTES>()?;
        let record = Aes256Gcm::new(&self.sealing)
            .decrypt(
                &(*nonce).into(),
                Payload {
                    msg: sealed,
                    aad: path.file_name()?.as_encoded_bytes(),
                },
            )
            .ok()?;
        serde_json::from_slice(&record).ok()
    }

    fn put(&self, key: &str, record: &Value) {
        // The copy only spares an ask: what is not kept is asked again.
        let _ = self.sealed(&self.path(key), record);
    }

    fn sealed(&self, path: &Path, record: &Value) -> Option<()> {
        let mut nonce = [0u8; NONCE_BYTES];
        getrandom::fill(&mut nonce).ok()?;
        let sealed = Aes256Gcm::new(&self.sealing)
            .encrypt(
                &nonce.into(),
                Payload {
                    msg: record.to_string().as_bytes(),
                    aad: path.file_name()?.as_encoded_bytes(),
                },
            )
            .ok()?;
        private_dir(&self.dir).ok()?;
        // Written whole beside the one it replaces, so a run cut short leaves
        // the earlier answer. The file is readable by its owner alone.
        let mut file = tempfile::NamedTempFile::new_in(&self.dir).ok()?;
        file.write_all(&nonce).ok()?;
        file.write_all(&sealed).ok()?;
        file.persist(path).ok()?;
        Some(())
    }
}

/// Make `dir`, open to its owner alone where the system has such a mode.
fn private_dir(dir: &Path) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(dir)
}
