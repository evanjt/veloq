//! Pairing once, reconnecting without a QR, and reading the library.

use std::net::IpAddr;
use std::time::Duration;

use serde_json::{Value, json};
use veloq_link::client::{Connection, Error, Hello, Identity, invite};
use veloq_link::pairing::{
    PAIRING_TTL_SECS, Role, decode_unpadded, encode_proof, proof, proofs_match, room_for,
};
use veloq_link::request::Farewell;
use veloq_link::stun::Stun;
use veloq_link::window::{fitness_screen_params, summary_params};

use crate::TOOL;
use crate::relay::Relay;
use crate::saved::Saved;

/// What a run needs to know about its machine and its patience.
pub struct Settings {
    /// The address the client's socket binds, one the phone can reach.
    pub bind: IpAddr,
    /// The server that reports the client's public address, when it resolves.
    pub stun: Option<Stun>,
    /// How long to wait for the phone to join and for a read to answer.
    pub wait: Duration,
    /// What to call this client on the phone's prompt.
    pub name: String,
    /// The version this client reports.
    pub version: String,
}

const CHANNEL_WAIT: Duration = Duration::from_secs(15);
const RECONNECT_WAIT: Duration = Duration::from_secs(20);
const POLL: Duration = Duration::from_millis(500);

/// Link this computer to the phone. `show` is handed the invitation text to
/// print as a QR code; the athlete scans it with Veloq and accepts the prompt.
/// Returns what to keep for reconnecting, and the open connection.
pub fn pair(
    relay: &mut dyn Relay,
    settings: &Settings,
    now: i64,
    show: impl FnOnce(&str),
) -> Result<(Saved, Connection, Hello), Error> {
    let identity = Identity::generate()?;
    let invitation = invite(&identity, now, &["read"])?;
    show(&invitation.text);
    let (mut connection, offer) = Connection::offer(&identity, settings.bind, settings.stun)?;
    let wait = Duration::from_secs(PAIRING_TTL_SECS as u64);
    let answer = relay.exchange(&invitation.room, &offer, wait)?;
    let phone = connection.accept_answer(&answer, None)?;
    connection.open(CHANNEL_WAIT)?;

    let mine = proof(
        &invitation.secret,
        Role::Browser,
        &identity.fingerprint(),
        &phone,
    );
    let prove = json!({ "proof": encode_proof(&mine), "name": settings.name });
    let reply = connection.ask_pairing("pair.prove", &prove, settings.wait)?;
    let theirs = proof(
        &invitation.secret,
        Role::Phone,
        &identity.fingerprint(),
        &phone,
    );
    let given = reply["phoneProof"].as_str().and_then(decode_unpadded);
    if !given.is_some_and(|given| proofs_match(&theirs, &given)) {
        return Err(Error::Answer("the phone could not prove the secret".into()));
    }
    let deadline = std::time::Instant::now() + wait;
    loop {
        match connection
            .ask_pairing("pair.status", &Value::Null, settings.wait)?
            .as_str()
        {
            Some("confirmed") => break,
            Some("declined" | "refused") => return Err(Error::Lost(Some(Farewell::Declined))),
            _ if std::time::Instant::now() > deadline => return Err(Error::TimedOut),
            _ => std::thread::sleep(POLL),
        }
    }
    let hello = connection.hello(TOOL, &settings.version, settings.wait)?;
    let saved = Saved {
        identity,
        secret: invitation.secret,
        phone,
    };
    Ok((saved, connection, hello))
}

/// Connect to the phone paired earlier, with no QR. A phone that is not in the
/// foreground does not join its room, so the wait ends in [`Error::TimedOut`].
pub fn reconnect(
    relay: &mut dyn Relay,
    settings: &Settings,
    saved: &Saved,
) -> Result<(Connection, Hello), Error> {
    let room = room_for(&saved.secret, &saved.identity.fingerprint(), &saved.phone);
    let (mut connection, offer) = Connection::offer(&saved.identity, settings.bind, settings.stun)?;
    let answer = relay.exchange(&room, &offer, RECONNECT_WAIT)?;
    connection.accept_answer(&answer, Some(&saved.phone))?;
    connection.open(CHANNEL_WAIT)?;
    let hello = connection.hello(TOOL, &settings.version, settings.wait)?;
    Ok((connection, hello))
}

/// What a first look at the library reads.
pub struct Library {
    /// `feed.page`: the activities the ask names.
    pub page: Value,
    /// `feed.summary`: this week against last.
    pub summary: Value,
    /// `fitness.screen`: fitness, fatigue and form.
    pub fitness: Value,
    /// `activity.record` for the first activity of the page, when it has one.
    pub activity: Option<Value>,
}

/// Read the page of activities `feed` asks for, the summary and the fitness
/// screen in one batch, then the newest activity of the page. `now_wall` is the
/// client's clock in wall-clock seconds.
pub fn read_library(
    connection: &mut Connection,
    feed: &Value,
    now_wall: i64,
    wait: Duration,
) -> Result<Library, Error> {
    let asks = [
        ("feed.page", feed.clone()),
        ("feed.summary", summary_params(now_wall)),
        ("fitness.screen", fitness_screen_params(now_wall)),
    ];
    let mut read = connection.ask_all(&asks, wait)?.into_iter();
    let mut next = || {
        read.next()
            .expect("one result for each ask")
            .map_err(Error::Remote)
    };
    let (page, summary, fitness) = (next()?, next()?, next()?);
    let activity = match page["cards"][0]["id"].as_str() {
        Some(id) => Some(connection.ask("activity.record", &json!({ "id": id }), wait)?),
        None => None,
    };
    Ok(Library {
        page,
        summary,
        fitness,
        activity,
    })
}
