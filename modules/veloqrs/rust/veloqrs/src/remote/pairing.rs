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
//! A typed code carries no scope. The client that holds it states the rights
//! it asks with its proof, and one that states none asks `read`.
//!
//! An invitation of any version may also name the relay and STUN server the
//! client uses, so a client that runs its own relay is met there. A phone that
//! predates the fields ignores them and waits at the default relay.
//!
//! An invitation of any version may carry the key and signature of the
//! certificate the phone presents while that client pairs at the direct
//! listener (`veloq_link::pairing_certificate`), so a client that cannot learn
//! the phone's certificate before its handshake can name one. The phone's own
//! certificate is what the proofs bind, and the answer to the client's proof
//! names it. A phone that predates the field ignores it and is reached through
//! the relay as before.

#[cfg(test)]
use std::collections::HashSet;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Deserialize;

use crate::remote::direct::DirectLink;
use crate::remote::scope::Scopes;
use str0m::config::DtlsCert;
use veloq_link::endpoints::Endpoints;
pub use veloq_link::pairing::{
    CODE_CHARS, DIRECT_PORT, DirectCredentials, LINK_TTL_SECS, PAIRING_TTL_SECS, Role,
    SECRET_BYTES, WAKE_SKEW_SECS, WakeKind, direct_credentials, direct_credentials_answered,
    direct_description, encode_secret, fingerprint_of, lapsed, link_host, link_hosts, proof,
    room_for, spelled, utc_day, wake_id, wake_key, wake_proof,
};
use veloq_link::pairing::{pairing_credentials, pairing_host, proofs_match};
use veloq_link::pairing_certificate::PairingKey;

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
    /// Empty for an invitation made from a typed code, which cannot know the
    /// script's certificate until it connects; the first connection to prove
    /// the code is bound here.
    pub browser: String,
    pub expires_at: i64,
    /// What the client says it is: `browser` or `computer`.
    pub kind: String,
    /// The rights it asks for, which always include `read`.
    pub scope: Scopes,
    /// The relay the client waits at, none for the default.
    pub relay: Option<String>,
    /// The STUN server the client asks, none for the default.
    pub stun: Option<String>,
    /// The certificate the phone presents at its direct listener while this
    /// client pairs, when the client named one.
    pub presented: Option<PairingKey>,
    /// The client connects only at the phone's listener and never waits in the
    /// room, so the phone does not either. Read only beside `presented`.
    pub only_direct: bool,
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
    relay: Option<String>,
    stun: Option<String>,
    dtls: Option<String>,
    /// `only` from a client that never meets in the room.
    direct: Option<String>,
}

/// The kinds of client an invitation may name.
const KINDS: [&str; 2] = ["browser", "computer"];

/// The kind and scope a scanned invitation asks. A first-version invitation
/// is a browser asking `read`, `edit` and `import`, and names neither field;
/// it cannot ask `delete`. A second- or third-version one asks `read` unless
/// it names more, and may ask `delete`; the athlete grants it separately.
fn asked(scanned: &Scanned) -> Result<(String, Scopes), PairingRefusal> {
    match scanned.v {
        1 if scanned.kind.is_none() && scanned.scope.is_none() => {
            Ok(("browser".into(), Scopes::WITHOUT_DELETE))
        }
        2 | 3 => {
            let kind = scanned.kind.as_deref().unwrap_or("browser");
            let scope = Scopes::parse(scanned.scope.iter().flatten().map(String::as_str))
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
        if !qr.trim_start().starts_with('{') {
            return Self::from_code(qr, now);
        }
        let scanned: Scanned = serde_json::from_str(qr).map_err(|_| PairingRefusal::Malformed)?;
        if !crate::remote::is_room_id(&scanned.room) {
            return Err(PairingRefusal::Malformed);
        }
        let (kind, scope) = asked(&scanned)?;
        let endpoints = Endpoints::checked(scanned.relay.as_deref(), scanned.stun.as_deref())
            .map_err(|_| PairingRefusal::Malformed)?;
        let secret: [u8; SECRET_BYTES] = URL_SAFE_NO_PAD
            .decode(scanned.secret.as_bytes())
            .ok()
            .and_then(|bytes| bytes.try_into().ok())
            .ok_or(PairingRefusal::Malformed)?;
        let browser = spelled(&scanned.fp).ok_or(PairingRefusal::Malformed)?;
        let presented = match &scanned.dtls {
            None => None,
            Some(text) => Some(
                URL_SAFE_NO_PAD
                    .decode(text.as_bytes())
                    .ok()
                    .and_then(|bytes| PairingKey::from_bytes(&bytes))
                    .ok_or(PairingRefusal::Malformed)?,
            ),
        };
        if scanned.exp <= now {
            return Err(PairingRefusal::Expired);
        }
        let only_direct = presented.is_some() && scanned.direct.as_deref() == Some("only");
        Ok(Self {
            room: scanned.room,
            secret,
            browser,
            expires_at: scanned.exp.min(now + PAIRING_TTL_SECS),
            kind,
            scope,
            relay: endpoints.relay,
            stun: endpoints.stun,
            presented,
            only_direct,
        })
    }
}

impl Invitation {
    /// Read a code the athlete typed from what a script printed. The code
    /// names the room and the secret. It asks `read` until the script states
    /// its rights with its proof.
    fn from_code(typed: &str, now: i64) -> Result<Self, PairingRefusal> {
        let code = veloq_link::pairing::normalised_code(typed).ok_or(PairingRefusal::Malformed)?;
        Ok(Self {
            room: veloq_link::pairing::code_room(&code),
            secret: veloq_link::pairing::code_secret(&code),
            browser: String::new(),
            expires_at: now + PAIRING_TTL_SECS,
            kind: "computer".into(),
            scope: Scopes::parse(["read"]).ok_or(PairingRefusal::Malformed)?,
            relay: None,
            stun: None,
            presented: None,
            only_direct: false,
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
/// connection presented and `phone` the phone's own. The proof is over the
/// phone's certificate the browser's handshake showed: the phone's own, or the
/// one the invitation named for the phone to present at its listener. The
/// secret is spent whatever the outcome, so a wrong guess cannot be followed
/// by another.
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
    let shown = std::iter::once(phone.to_owned())
        .chain(invitation.presented.as_ref().map(PairingKey::fingerprint));
    let mut matched = false;
    for phone in shown {
        let expected = proof(
            &invitation.secret,
            Role::Browser,
            &invitation.browser,
            &phone,
        );
        matched |= proofs_match(&expected, browser_proof);
    }
    if matched {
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
        /// The certificate the browser says it was linked by before, in the
        /// spelling pins use, when it kept one.
        previous: Option<String>,
        /// Whether the client said it can hold a link for one sitting.
        once_able: bool,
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
    /// Whether the athlete linked the client for one sitting.
    pub once: bool,
}

#[derive(Deserialize)]
struct Prove {
    proof: String,
    #[serde(default)]
    name: String,
    /// The certificate the browser held before this one, when its link was
    /// lost and it kept the old fingerprint.
    #[serde(default)]
    previous: Option<String>,
    /// The rights a client paired by typed code asks. A scanned invitation
    /// has already named them, so this is not read for one.
    #[serde(default)]
    scope: Option<Vec<String>>,
    /// Whether the client holds a link for one sitting in memory only, so the
    /// athlete may be offered that choice for it.
    #[serde(default)]
    once: bool,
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
            once: false,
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
        let named = self.invitation.browser.is_empty() && self.stage == Stage::Invited;
        open && (named || spelled(presented).as_deref() == Some(self.invitation.browser.as_str()))
    }

    /// Whether the invitation names `presented` as its browser, which an
    /// invitation that leaves the browser open does not.
    pub fn names(&self, presented: &str) -> bool {
        !self.invitation.browser.is_empty()
            && spelled(presented).as_deref() == Some(self.invitation.browser.as_str())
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
                let typed = self.invitation.browser.is_empty();
                if typed {
                    let Some(bound) = spelled(presented) else {
                        self.stage = Stage::Refused(PairingRefusal::Malformed);
                        return Err("refused: Malformed".into());
                    };
                    self.invitation.browser = bound;
                }
                let given = URL_SAFE_NO_PAD
                    .decode(ask.proof.as_bytes())
                    .map_err(|_| "bad params")?;
                let verified = verify(&self.invitation, presented, phone, &given, now, spent)
                    .and_then(|()| match &ask.scope {
                        Some(words) if typed => {
                            self.invitation.scope = Scopes::parse(words.iter().map(String::as_str))
                                .ok_or(PairingRefusal::Malformed)?;
                            Ok(())
                        }
                        _ => Ok(()),
                    });
                match verified {
                    Ok(()) => {
                        self.stage = Stage::AwaitingConfirm {
                            name: browser_name(&ask.name),
                            previous: ask.previous.as_deref().and_then(spelled),
                            once_able: ask.once,
                        };
                        let mine = proof(
                            &self.invitation.secret,
                            Role::Phone,
                            &self.invitation.browser,
                            phone,
                        );
                        // The phone's own certificate, which a client that paired
                        // through a presented one cannot read from its handshake.
                        Ok(serde_json::json!({
                            "phoneProof": URL_SAFE_NO_PAD.encode(mine),
                            "phone": phone,
                        }))
                    }
                    Err(refusal) => {
                        self.stage = Stage::Refused(refusal);
                        Err(format!("refused: {refusal:?}"))
                    }
                }
            }
            "pair.status" => Ok(serde_json::json!(match self.stage {
                Stage::Invited | Stage::AwaitingConfirm { .. } => "waiting",
                Stage::Confirmed if self.once => "confirmed-once",
                Stage::Confirmed => "confirmed",
                Stage::Declined => "declined",
                Stage::Refused(_) => "refused",
            })),
            other => Err(format!("unknown method: {other}")),
        }
    }

    /// The link a check at the direct listener may name for this pairing while
    /// it is open: the invited client, under the credentials the invitation's
    /// secret and its fingerprint give. None once it has closed, and for a
    /// typed code, whose client is unknown until it proves.
    pub fn direct_link(&self, now: i64) -> Option<DirectLink> {
        let client = &self.invitation.browser;
        (!client.is_empty() && self.admits(client, now)).then(|| DirectLink {
            client: client.clone(),
            credentials: pairing_credentials(&self.invitation.secret, client),
            presented: self.invitation.presented.as_ref().map(|key| {
                let made = key.certificate();
                DtlsCert {
                    certificate: made.certificate,
                    private_key: made.private_key,
                }
            }),
        })
    }

    /// The private network name the invited client asks for while the
    /// pairing is open, which the phone answers with its listener's address.
    /// None when [`Pairing::direct_link`] is none: once it has closed, and for
    /// a typed code.
    pub fn private_name(&self, now: i64) -> Option<String> {
        let client = &self.invitation.browser;
        (!client.is_empty() && self.admits(client, now))
            .then(|| pairing_host(&self.invitation.secret, client))
    }

    /// The name the browser gave, while the athlete is being asked.
    pub fn asking(&self) -> Option<&str> {
        match &self.stage {
            Stage::AwaitingConfirm { name, .. } => Some(name),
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
            previous: self.previous().map(str::to_owned),
            once_able: matches!(
                self.stage,
                Stage::AwaitingConfirm {
                    once_able: true,
                    ..
                }
            ),
        })
    }

    /// The certificate the browser says it was linked by before, once proved.
    pub fn previous(&self) -> Option<&str> {
        match &self.stage {
            Stage::AwaitingConfirm { previous, .. } => previous.as_deref(),
            _ => None,
        }
    }

    /// The athlete's answer to the prompt, granting everything asked. Returns
    /// what to link when they accepted a proved client.
    pub fn confirm(&mut self, accept: bool) -> Option<Linked> {
        self.confirm_granting(accept, self.invitation.scope)
    }

    /// The athlete's answer to the prompt, granting `granted` as far as it
    /// was asked. Returns what to link when they accepted a proved client.
    pub fn confirm_granting(&mut self, accept: bool, granted: Scopes) -> Option<Linked> {
        self.confirm_for(accept, granted, false)
    }

    /// The athlete's answer to the prompt as [`Pairing::confirm_granting`],
    /// linking the client for one sitting when `once` is asked and the client
    /// said it can hold that. The client is told in its status answer.
    pub fn confirm_for(&mut self, accept: bool, granted: Scopes, once: bool) -> Option<Linked> {
        let Stage::AwaitingConfirm {
            name,
            previous,
            once_able,
        } = &self.stage
        else {
            return None;
        };
        let (name, previous, once) = (name.clone(), previous.clone(), once && *once_able);
        if accept {
            self.stage = Stage::Confirmed;
            self.once = once;
            Some(Linked {
                name,
                fingerprint: self.invitation.browser.clone(),
                kind: self.invitation.kind.clone(),
                scope: self.invitation.scope.narrowed_to(granted),
                previous,
                once,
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
    /// The certificate the client says it was linked by before.
    pub previous: Option<String>,
    /// Whether the client can hold a link for one sitting, so the athlete may
    /// choose it.
    pub once_able: bool,
}

/// A client the athlete accepted, with what it is linked as.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Linked {
    pub name: String,
    pub fingerprint: String,
    pub kind: String,
    pub scope: Scopes,
    /// The certificate the client says it was linked by before.
    pub previous: Option<String>,
    /// Whether the athlete linked it for one sitting.
    pub once: bool,
}

#[cfg(test)]
#[path = "tests/pairing.rs"]
mod tests;
