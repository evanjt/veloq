//! Pairing: how a browser becomes linked.
//!
//! The browser shows a QR code holding a room id, a one-time secret, its own
//! certificate fingerprint and an expiry. The phone scans it, the browser
//! connects, and each side proves it holds the secret with an HMAC over both
//! certificates. A relay that swapped either certificate cannot make a proof
//! that verifies. The secret is spent on its first use, good or bad, and an
//! invitation lasts at most two minutes. The athlete then confirms on the
//! phone, and only then is the browser pinned.
//!
//! An invitation names the kind of client and the scope it asks, and the
//! athlete grants all of it or less. A first-version invitation carries
//! neither, so it is a browser asking what a linked browser had before scopes.
//! A second-version one is refused by a phone that predates scopes, which
//! reads only the first version, so no older phone grants a scope unasked.

#[cfg(test)]
use std::collections::HashSet;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Deserialize;

use crate::remote::scope::{Scope, Scopes};
use veloq_link::pairing::proofs_match;
pub use veloq_link::pairing::{
    PAIRING_TTL_SECS, Role, SECRET_BYTES, encode_secret, fingerprint_of, proof, room_for, spelled,
};

/// Why a pairing was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PairingRefusal {
    Malformed,
    Expired,
    Spent,
    /// Another certificate than the QR code named connected.
    WrongBrowser,
    BadProof,
}

/// A scanned QR code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Invitation {
    pub room: String,
    pub secret: [u8; SECRET_BYTES],
    /// The browser's certificate fingerprint, in the spelling pins use.
    pub browser: String,
    pub expires_at: i64,
    /// What the client says it is: `browser` or `computer`.
    pub kind: String,
    /// The rights it asks for, which always include `read`.
    pub scope: Scopes,
}

#[derive(Deserialize)]
struct Scanned {
    v: u32,
    room: String,
    secret: String,
    fp: String,
    exp: i64,
    kind: Option<String>,
    scope: Option<Vec<String>>,
}

/// The kinds of client an invitation may name.
const KINDS: [&str; 2] = ["browser", "computer"];

/// The kind and scope a scanned invitation asks. A first-version invitation
/// is a browser asking every right a linked browser had before scopes, and
/// names neither field. A second-version one asks `read` unless it names more,
/// and may not ask `delete`, which stays with the phone.
fn asked(scanned: &Scanned) -> Result<(String, Scopes), PairingRefusal> {
    match scanned.v {
        1 if scanned.kind.is_none() && scanned.scope.is_none() => {
            Ok(("browser".into(), Scopes::LEGACY))
        }
        2 => {
            let kind = scanned.kind.as_deref().unwrap_or("browser");
            let scope = Scopes::parse(scanned.scope.iter().flatten().map(String::as_str))
                .filter(|scope| !scope.allows(Scope::Delete))
                .ok_or(PairingRefusal::Malformed)?;
            KINDS
                .contains(&kind)
                .then(|| (kind.to_owned(), scope))
                .ok_or(PairingRefusal::Malformed)
        }
        _ => Err(PairingRefusal::Malformed),
    }
}

impl Invitation {
    /// Read a QR code scanned at `now`. Its expiry is cut to the cap.
    pub fn parse(qr: &str, now: i64) -> Result<Self, PairingRefusal> {
        let scanned: Scanned = serde_json::from_str(qr).map_err(|_| PairingRefusal::Malformed)?;
        if !crate::remote::is_room_id(&scanned.room) {
            return Err(PairingRefusal::Malformed);
        }
        let (kind, scope) = asked(&scanned)?;
        let secret: [u8; SECRET_BYTES] = URL_SAFE_NO_PAD
            .decode(scanned.secret.as_bytes())
            .ok()
            .and_then(|bytes| bytes.try_into().ok())
            .ok_or(PairingRefusal::Malformed)?;
        let browser = spelled(&scanned.fp).ok_or(PairingRefusal::Malformed)?;
        if scanned.exp <= now {
            return Err(PairingRefusal::Expired);
        }
        Ok(Self {
            room: scanned.room,
            secret,
            browser,
            expires_at: scanned.exp.min(now + PAIRING_TTL_SECS),
            kind,
            scope,
        })
    }
}

/// The pairing secrets already spent, so none is used twice. The engine keeps
/// them in its library, so a restart cannot forget one.
pub trait SpentSecrets {
    /// Record a secret as spent until `expires_at`, at `now`. Returns false
    /// when it was spent already, or when the record cannot be kept: a secret
    /// that cannot be recorded is refused rather than used.
    fn spend(&mut self, secret: &[u8; SECRET_BYTES], expires_at: i64, now: i64) -> bool;
}

/// A set held by a test stands in for the library's record.
#[cfg(test)]
impl SpentSecrets for HashSet<[u8; SECRET_BYTES]> {
    fn spend(&mut self, secret: &[u8; SECRET_BYTES], _expires_at: i64, _now: i64) -> bool {
        self.insert(*secret)
    }
}

/// Decide a browser's proof. `presented` is the certificate the browser's
/// connection presented and `phone` the phone's own. The secret is spent
/// whatever the outcome, so a wrong guess cannot be followed by another.
pub fn verify(
    invitation: &Invitation,
    presented: &str,
    phone: &str,
    browser_proof: &[u8],
    now: i64,
    spent: &mut impl SpentSecrets,
) -> Result<(), PairingRefusal> {
    if !spent.spend(&invitation.secret, invitation.expires_at, now) {
        return Err(PairingRefusal::Spent);
    }
    if now > invitation.expires_at {
        return Err(PairingRefusal::Expired);
    }
    if spelled(presented).as_deref() != Some(invitation.browser.as_str()) {
        return Err(PairingRefusal::WrongBrowser);
    }
    let expected = proof(
        &invitation.secret,
        Role::Browser,
        &invitation.browser,
        phone,
    );
    if proofs_match(&expected, browser_proof) {
        Ok(())
    } else {
        Err(PairingRefusal::BadProof)
    }
}

/// The longest name a browser may give itself.
const MAX_NAME_CHARS: usize = 64;

/// Where one pairing stands.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stage {
    /// Scanned; the browser has not proved the secret yet.
    Invited,
    /// Proved; the athlete has not answered the prompt yet.
    AwaitingConfirm {
        name: String,
    },
    Confirmed,
    Declined,
    Refused(PairingRefusal),
}

/// One pairing in progress, from the scan to the athlete's answer.
#[derive(Debug, Clone)]
pub struct Pairing {
    pub invitation: Invitation,
    pub stage: Stage,
}

#[derive(Deserialize)]
struct Prove {
    proof: String,
    #[serde(default)]
    name: String,
}

fn browser_name(name: &str) -> String {
    let name: String = name
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_NAME_CHARS)
        .collect();
    if name.is_empty() {
        "Browser".into()
    } else {
        name
    }
}

impl Pairing {
    pub fn new(invitation: Invitation) -> Self {
        Self {
            invitation,
            stage: Stage::Invited,
        }
    }

    /// Whether a connection presenting `presented` may reach the pairing
    /// methods. Only the browser the QR code named, and only while the
    /// pairing is open.
    pub fn admits(&self, presented: &str, now: i64) -> bool {
        let open = match self.stage {
            Stage::Invited => now <= self.invitation.expires_at,
            Stage::AwaitingConfirm { .. } | Stage::Confirmed => true,
            Stage::Declined | Stage::Refused(_) => false,
        };
        open && spelled(presented).as_deref() == Some(self.invitation.browser.as_str())
    }

    /// Answer one pairing method: `pair.prove` with the browser's proof and
    /// name, which answers the phone's own proof, or `pair.status`.
    pub fn answer(
        &mut self,
        presented: &str,
        phone: &str,
        method: &str,
        params: serde_json::Value,
        now: i64,
        spent: &mut impl SpentSecrets,
    ) -> Result<serde_json::Value, String> {
        match method {
            "pair.prove" => {
                if self.stage != Stage::Invited {
                    return Err("already proved".into());
                }
                let ask: Prove = serde_json::from_value(params).map_err(|_| "bad params")?;
                let given = URL_SAFE_NO_PAD
                    .decode(ask.proof.as_bytes())
                    .map_err(|_| "bad params")?;
                match verify(&self.invitation, presented, phone, &given, now, spent) {
                    Ok(()) => {
                        self.stage = Stage::AwaitingConfirm {
                            name: browser_name(&ask.name),
                        };
                        let mine = proof(
                            &self.invitation.secret,
                            Role::Phone,
                            &self.invitation.browser,
                            phone,
                        );
                        Ok(serde_json::json!({ "phoneProof": URL_SAFE_NO_PAD.encode(mine) }))
                    }
                    Err(refusal) => {
                        self.stage = Stage::Refused(refusal);
                        Err(format!("refused: {refusal:?}"))
                    }
                }
            }
            "pair.status" => Ok(serde_json::json!(match self.stage {
                Stage::Invited | Stage::AwaitingConfirm { .. } => "waiting",
                Stage::Confirmed => "confirmed",
                Stage::Declined => "declined",
                Stage::Refused(_) => "refused",
            })),
            other => Err(format!("unknown method: {other}")),
        }
    }

    /// The name the browser gave, while the athlete is being asked.
    pub fn asking(&self) -> Option<&str> {
        match &self.stage {
            Stage::AwaitingConfirm { name } => Some(name),
            _ => None,
        }
    }

    /// What the athlete is asked while a proved client waits: its name, its
    /// kind and the rights it asks for.
    pub fn ask(&self) -> Option<Ask> {
        self.asking().map(|name| Ask {
            name: name.to_owned(),
            kind: self.invitation.kind.clone(),
            scope: self.invitation.scope,
        })
    }

    /// The athlete's answer to the prompt, granting everything asked. Returns
    /// what to link when they accepted a proved client.
    pub fn confirm(&mut self, accept: bool) -> Option<Linked> {
        self.confirm_granting(accept, self.invitation.scope)
    }

    /// The athlete's answer to the prompt, granting `granted` as far as it
    /// was asked. Returns what to link when they accepted a proved client.
    pub fn confirm_granting(&mut self, accept: bool, granted: Scopes) -> Option<Linked> {
        let Stage::AwaitingConfirm { name } = &self.stage else {
            return None;
        };
        let name = name.clone();
        if accept {
            self.stage = Stage::Confirmed;
            Some(Linked {
                name,
                fingerprint: self.invitation.browser.clone(),
                kind: self.invitation.kind.clone(),
                scope: self.invitation.scope.narrowed_to(granted),
            })
        } else {
            self.stage = Stage::Declined;
            None
        }
    }
}

/// What the athlete is asked to accept.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ask {
    pub name: String,
    pub kind: String,
    pub scope: Scopes,
}

/// A client the athlete accepted, with what it is linked as.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Linked {
    pub name: String,
    pub fingerprint: String,
    pub kind: String,
    pub scope: Scopes,
}

#[cfg(test)]
#[path = "tests/pairing.rs"]
mod tests;
