//! Scenario: the Rust example client, on the shared link crate, pairs with the
//! phone's side of the link in process, reconnects without a QR, and reads the
//! library over the data channel.
//!
//! Expected behaviour: each read answers what the engine's own read answers for
//! the same ask, and a phone that leaves tells the client why.

use super::*;
use crate::persistence::PersistentEngine;
use crate::remote::pairing::{Invitation, Pairing, Stage};
use crate::remote::protocol::answer;
use serde_json::{Value, json};
use std::collections::HashSet;
use veloq_link::client::Error;
use veloq_link::pairing::room_for;
use veloq_link::request::Farewell;
use veloq_link_example::flow::{Settings, pair, read_library, reconnect};
use veloq_link_example::relay::Relay;

const FEED: &str = r#"{"limit":5}"#;
const NOW_WALL: i64 = 1_737_100_000;

/// The phone's side: an engine with two rides, the pairing a scanned invitation
/// opens, and the athlete accepting it the moment the client asks its status.
struct Phone {
    engine: Mutex<PersistentEngine>,
    pairing: Mutex<Option<Pairing>>,
    spent: Mutex<HashSet<[u8; 32]>>,
    pinned: Mutex<Vec<String>>,
}

impl Phone {
    fn new() -> Arc<Self> {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[
                (
                    "i1".into(),
                    1_736_940_000,
                    r#"{"id":"i1","type":"Ride","name":"Morning loop","moving_time":3600}"#.into(),
                ),
                (
                    "i2".into(),
                    1_737_040_000,
                    r#"{"id":"i2","type":"Run","name":"Track session","moving_time":1800}"#.into(),
                ),
            ])
            .expect("bodies");
        Arc::new(Self {
            engine: Mutex::new(engine),
            pairing: Mutex::new(None),
            spent: Mutex::new(HashSet::new()),
            pinned: Mutex::new(Vec::new()),
        })
    }

    fn scan(&self, qr: &str) {
        let invitation = Invitation::parse(qr, now_utc()).expect("a readable invitation");
        *self.pairing.lock().unwrap() = Some(Pairing::new(invitation));
    }

    /// What the engine's own read answers for `request`.
    fn engine_reply(&self, request: &str) -> Value {
        let engine = self.engine.lock().unwrap();
        serde_json::from_str(&answer(&engine.db, request)).expect("a JSON reply")
    }
}

fn now_utc() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

impl Gate for Phone {
    fn is_pinned(&self, fingerprint: &str) -> bool {
        self.pinned.lock().unwrap().iter().any(|f| f == fingerprint)
            || self
                .pairing
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|pairing| pairing.admits(fingerprint, now_utc()))
    }

    fn answer(&self, presented: &str, local: &str, request: &str) -> String {
        let parsed: Value = serde_json::from_str(request).unwrap();
        let method = parsed["method"].as_str().unwrap_or_default();
        if !method.starts_with("pair.") {
            return answer(&self.engine.lock().unwrap().db, request);
        }
        let mut held = self.pairing.lock().unwrap();
        let pairing = held.as_mut().expect("a scanned invitation");
        let reply = pairing.answer(
            presented,
            local,
            method,
            parsed["params"].clone(),
            now_utc(),
            &mut *self.spent.lock().unwrap(),
        );
        if method == "pair.status"
            && let Stage::AwaitingConfirm { .. } = pairing.stage
            && let Some(linked) = pairing.confirm(true)
        {
            self.pinned.lock().unwrap().push(linked.fingerprint);
        }
        match reply {
            Ok(result) => json!({ "id": parsed["id"], "result": result }),
            Err(error) => json!({ "id": parsed["id"], "error": error }),
        }
        .to_string()
    }

    fn connected(&self, _: &str, _: Option<SocketAddr>, _: SocketAddr) {}
    fn disconnected(&self, _: &str, _: Option<DisconnectReason>) {}
    fn changed(&self) -> Option<u64> {
        None
    }
}

/// The relay's job done in process: the offer goes straight to the phone.
struct InProcess {
    phone: Arc<Phone>,
    /// The phone's own certificate, which stays the same across connections.
    certificate: DtlsCert,
    rooms: Vec<String>,
    peers: Vec<Peer>,
}

impl Relay for InProcess {
    fn exchange(&mut self, room: &str, offer: &str, _wait: Duration) -> Result<String, Error> {
        self.rooms.push(room.to_owned());
        let (answer, peer) = accept(
            offer,
            self.certificate.clone(),
            loopback(),
            self.phone.clone(),
            None,
        )
        .map_err(|refusal| Error::Setup(format!("{refusal:?}")))?;
        self.peers.push(peer);
        Ok(answer)
    }
}

fn in_process(phone: &Arc<Phone>) -> InProcess {
    InProcess {
        phone: phone.clone(),
        certificate: certificate(),
        rooms: Vec::new(),
        peers: Vec::new(),
    }
}

fn settings() -> Settings {
    Settings {
        bind: loopback(),
        stun: None,
        wait: Duration::from_secs(10),
        name: "Example client".into(),
        version: "test".into(),
    }
}

fn paired() -> (Arc<Phone>, InProcess, veloq_link_example::saved::Saved) {
    let phone = Phone::new();
    let mut relay = in_process(&phone);
    let (saved, connection, hello) =
        pair(&mut relay, &settings(), now_utc(), |qr| phone.scan(qr)).expect("the client pairs");
    assert_eq!(hello.protocol, crate::remote::protocol::PROTOCOL_VERSION);
    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    drop(connection);
    (phone, relay, saved)
}

#[test]
fn the_example_client_pairs_and_reads_the_page_the_engine_answers() {
    let phone = Phone::new();
    let mut relay = in_process(&phone);
    let (_, mut connection, _) =
        pair(&mut relay, &settings(), now_utc(), |qr| phone.scan(qr)).expect("the client pairs");

    let feed: Value = serde_json::from_str(FEED).unwrap();
    let library = read_library(&mut connection, &feed, NOW_WALL, Duration::from_secs(10))
        .expect("the library reads");

    let expected = phone.engine_reply(&format!(
        r#"{{"id":1,"method":"feed.page","params":{FEED}}}"#
    ));
    assert_eq!(library.page, expected["result"]);
    assert_eq!(library.page["cards"].as_array().unwrap().len(), 2);
    let newest = library.page["cards"][0]["id"].as_str().unwrap();
    let record = phone.engine_reply(&format!(
        r#"{{"id":2,"method":"activity.record","params":{{"id":"{newest}"}}}}"#
    ));
    assert_eq!(library.activity.as_ref(), Some(&record["result"]));
    assert!(library.fitness.is_object() && library.summary.is_object());
    for peer in relay.peers {
        peer.stop(DisconnectReason::Disconnected);
    }
}

#[test]
fn a_paired_client_reconnects_in_the_room_its_secret_names_with_no_invitation() {
    let (phone, mut relay, saved) = paired();
    let invitation_room = relay.rooms[0].clone();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));

    let (mut connection, hello) =
        reconnect(&mut relay, &settings(), &saved).expect("the client reconnects");

    let room = room_for(&saved.secret, &saved.identity.fingerprint(), &saved.phone);
    assert_eq!(relay.rooms, vec![invitation_room, room]);
    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    let feed: Value = serde_json::from_str(FEED).unwrap();
    let page = connection
        .ask("feed.page", &feed, Duration::from_secs(10))
        .unwrap();
    let expected = phone.engine_reply(&format!(
        r#"{{"id":1,"method":"feed.page","params":{FEED}}}"#
    ));
    assert_eq!(page, expected["result"]);
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn more_asks_than_the_phone_allows_in_flight_all_answer() {
    let (_phone, mut relay, saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let (mut connection, _) = reconnect(&mut relay, &settings(), &saved).unwrap();

    let asks: Vec<(&str, Value)> = (0..40).map(|_| ("feed.filterBounds", json!({}))).collect();
    let answers = connection
        .ask_all(&asks, Duration::from_secs(20))
        .expect("sent");

    assert_eq!(answers.len(), 40);
    assert!(answers.iter().all(|answer| answer.is_ok()), "{answers:?}");
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_phone_that_ends_the_connection_tells_the_client_why() {
    let (_phone, mut relay, saved) = paired();
    relay
        .peers
        .drain(..)
        .for_each(|p| p.stop(DisconnectReason::Disconnected));
    let (mut connection, _) = reconnect(&mut relay, &settings(), &saved).unwrap();

    relay
        .peers
        .pop()
        .unwrap()
        .stop(DisconnectReason::Background);
    let lost = connection.ask("feed.filterBounds", &json!({}), Duration::from_secs(10));

    assert_eq!(lost, Err(Error::Lost(Some(Farewell::Background))));
}
