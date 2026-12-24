//! Requests a linked browser makes that only the phone's own app can answer.
//!
//! The Garmin key is kept in the phone's keychain, which the engine cannot
//! reach. A request waits here, in memory, while the app polls for it, asks
//! the athlete where the request needs consent, does the work and answers.
//! The key a request carries is held until the app takes it once, is never
//! logged, and no answer that repeats it is sent to the browser.

use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::poison::Recover;

/// How long a request that needs the athlete's consent waits for the phone.
pub const CONSENT_WAIT: Duration = Duration::from_secs(58);
/// How long a request the app answers by itself waits for the phone.
pub const QUICK_WAIT: Duration = Duration::from_secs(10);

/// What the browser is told when the wait ends with no answer. The page words
/// it in the athlete's language, so the text is a token it matches exactly.
pub const NO_ANSWER: &str = "the phone did not answer";

/// What the browser asked of the connector.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Keep a pasted key, after the athlete allows it.
    ConnectKey,
    /// Forget the key.
    Disconnect,
    /// Say where the connector stands.
    State,
}

impl Kind {
    fn word(self) -> &'static str {
        match self {
            Kind::ConnectKey => "connectKey",
            Kind::Disconnect => "disconnect",
            Kind::State => "state",
        }
    }
}

/// A request waiting for the app, without the key it may carry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPhoneAsk {
    pub id: u32,
    /// `connectKey`, `disconnect` or `state`.
    pub kind: String,
    /// The name of the linked browser that asked.
    pub browser: String,
}

/// What the app answers, and what the browser is told.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGarminAnswer {
    /// `connected`, `keyNeeded` or `off` for where the connector stands;
    /// `rejected`, `malformed`, `unreachable` or `noActivityAccess` for a key
    /// Garmin did not take; `notKept` for a key Garmin took that the phone's
    /// keychain would not keep; `refused` when the athlete declined on the phone;
    /// `unread` when the phone could not read where the connector stands.
    pub status: String,
    /// The Garmin account behind the key, when one was read.
    pub account: Option<String>,
    /// The Garmin pull the phone reads, for the browser's status line. `None`
    /// while no Garmin key is held.
    pub pull: Option<crate::FfiGarminPull>,
    /// What removing the Garmin source keeps and deletes, for the browser's
    /// confirm. `None` while no Garmin source is held. Only the app writes it.
    #[serde(default, skip_deserializing)]
    pub removal: Option<crate::FfiProviderRemoval>,
    /// How many of another account's activities stayed when this key's account
    /// took the Garmin source, for the browser's notice. `None` when no other
    /// account's activities were kept. Only the app writes it.
    #[serde(default, skip_deserializing)]
    pub replaced: Option<u32>,
}

const STATUSES: [&str; 10] = [
    "connected",
    "keyNeeded",
    "off",
    "rejected",
    "malformed",
    "unreachable",
    "noActivityAccess",
    "notKept",
    "refused",
    "unread",
];

struct Slot {
    id: u32,
    kind: Kind,
    browser: String,
    /// The key, until the app takes it.
    secret: Option<String>,
    shown: bool,
    answer: Option<FfiLinkGarminAnswer>,
}

#[derive(Default)]
struct Board {
    next: u32,
    slots: Vec<Slot>,
}

static BOARD: Mutex<Board> = Mutex::new(Board {
    next: 0,
    slots: Vec::new(),
});
static ANSWERED: Condvar = Condvar::new();

/// Hold a request until the app answers it or `wait` passes, and give the
/// browser's reply. `secret` never appears in the reply: an answer that
/// repeats it is replaced by an error.
pub fn ask(
    kind: Kind,
    browser: &str,
    secret: Option<String>,
    wait: Duration,
) -> Result<Value, String> {
    let guard = secret.clone();
    let deadline = Instant::now() + wait;
    let id = {
        let mut board = BOARD.lock_recover();
        board.next += 1;
        let id = board.next;
        board.slots.push(Slot {
            id,
            kind,
            browser: browser.to_owned(),
            secret,
            shown: false,
            answer: None,
        });
        id
    };
    let mut board = BOARD.lock_recover();
    let answer = loop {
        let at = board.slots.iter().position(|slot| slot.id == id);
        let Some(at) = at else {
            break None;
        };
        if let Some(answer) = board.slots[at].answer.take() {
            board.slots.remove(at);
            break Some(answer);
        }
        let now = Instant::now();
        if now >= deadline {
            board.slots.remove(at);
            break None;
        }
        board = ANSWERED
            .wait_timeout(board, deadline - now)
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .0;
    };
    drop(board);
    let answer = answer.ok_or_else(|| NO_ANSWER.to_owned())?;
    let value = serde_json::to_value(&answer).map_err(|error| error.to_string())?;
    if let Some(secret) = guard.as_deref()
        && !secret.trim().is_empty()
        && value.to_string().contains(secret.trim())
    {
        return Err("the phone's answer was refused".to_owned());
    }
    Ok(value)
}

/// Whether the browser's request did what it asked, so that it is listed under the linked
/// computer. A key is listed only when the phone kept it, and a disconnect only when the state
/// read afterwards is no longer connected. A state the phone could not read is not an `off`, so
/// it lists nothing. A state read changes nothing and keeps the method's own logging.
pub fn changed(kind: Kind, answer: &Value) -> bool {
    let status = answer["status"].as_str().unwrap_or_default();
    match kind {
        Kind::ConnectKey => status == "connected",
        Kind::Disconnect => matches!(status, "off" | "keyNeeded"),
        Kind::State => true,
    }
}

/// The next request nobody has been shown, or none.
pub fn request() -> Option<FfiPhoneAsk> {
    let mut board = BOARD.lock_recover();
    let slot = board
        .slots
        .iter_mut()
        .find(|slot| !slot.shown && slot.answer.is_none())?;
    slot.shown = true;
    Some(FfiPhoneAsk {
        id: slot.id,
        kind: slot.kind.word().to_owned(),
        browser: slot.browser.clone(),
    })
}

/// The key a request carries, once. None when it has none, was taken, or has
/// ended.
pub fn take_secret(id: u32) -> Option<String> {
    BOARD
        .lock_recover()
        .slots
        .iter_mut()
        .find(|slot| slot.id == id)
        .and_then(|slot| slot.secret.take())
}

/// Whether request `id` is still held for an answer. False once it was
/// answered or its wait passed, so the app withdraws what it showed for it.
pub fn is_open(id: u32) -> bool {
    BOARD
        .lock_recover()
        .slots
        .iter()
        .any(|slot| slot.id == id && slot.answer.is_none())
}

/// The app's answer to request `id`. False when the request has ended or the
/// status is not one the protocol names.
pub fn answer(id: u32, answer: FfiLinkGarminAnswer) -> bool {
    if !STATUSES.contains(&answer.status.as_str()) {
        return false;
    }
    let mut board = BOARD.lock_recover();
    let Some(slot) = board.slots.iter_mut().find(|slot| slot.id == id) else {
        return false;
    };
    slot.secret = None;
    slot.answer = Some(answer);
    drop(board);
    ANSWERED.notify_all();
    true
}

#[cfg(test)]
#[path = "tests/phone_ask.rs"]
mod tests;
