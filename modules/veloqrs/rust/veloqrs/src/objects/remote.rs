//! The linked browsers, as the settings screen reads and edits them.

use std::net::IpAddr;

use crate::error::{VeloqError, with_engine_try, with_reader_try};
use crate::persistence::link::undo::{PutBack, PutBackRefusal};
use crate::persistence::linked_devices::{self, LinkedDevice, LinkedDevicesScreen, RemoteWrite};
use crate::remote::DisconnectReason;

/// How long a relay has to take the probe's socket.
const RELAY_PROBE_LIMIT: std::time::Duration = std::time::Duration::from_secs(5);

/// One entry of an announcement's TXT record.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkTxtEntry {
    pub key: String,
    pub value: String,
}

/// A private network name the phone answers and the address it resolves to.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkName {
    /// A `.local` host name.
    pub name: String,
    /// The IPv4 address of the listener the name resolves to, in dotted form.
    pub address: String,
}

/// A DNS-SD service the phone announces on the local network.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkAnnouncement {
    /// The service type, as the platforms name one: `_veloq._udp`.
    pub service_type: String,
    /// The instance name, which names no athlete.
    pub name: String,
    /// Unit: identifier.
    pub port: u16,
    pub txt: Vec<FfiLinkTxtEntry>,
    /// The private names to register with the system's responder where the
    /// engine may not answer them itself, one for each name and address.
    pub names: Vec<FfiLinkName>,
    /// Whether the system refused the listener a send, which is what a denied
    /// local network permission looks like. The app then connects through the
    /// helper server at once and tells the athlete.
    pub refused: bool,
}

impl FfiLinkAnnouncement {
    fn new(
        announced: veloq_link::discovery::Announcement,
        names: Vec<(String, IpAddr)>,
        refused: bool,
    ) -> Self {
        Self {
            refused,
            service_type: veloq_link::discovery::SERVICE_TYPE.into(),
            name: announced.name,
            port: announced.port,
            txt: announced
                .txt
                .into_iter()
                .map(|(key, value)| FfiLinkTxtEntry { key, value })
                .collect(),
            names: names
                .into_iter()
                .map(|(name, address)| FfiLinkName {
                    name,
                    address: address.to_string(),
                })
                .collect(),
        }
    }
}

/// The relay and STUN server the phone's links use in place of Veloq's own.
/// Each is none while the phone follows the default.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkEndpoints {
    /// A WebSocket address ending in `/`, to which a room id is appended.
    pub relay: Option<String>,
    /// A STUN server as `host:port`.
    pub stun: Option<String>,
}

impl From<veloq_link::endpoints::Endpoints> for FfiLinkEndpoints {
    fn from(endpoints: veloq_link::endpoints::Endpoints) -> Self {
        Self {
            relay: endpoints.relay,
            stun: endpoints.stun,
        }
    }
}

#[derive(uniffi::Object)]
pub struct RemoteManager {
    pub(crate) _private: (),
}

#[uniffi::export]
impl RemoteManager {
    /// Every linked browser, most recently linked first.
    fn list_linked_devices(&self) -> Result<Vec<LinkedDevice>, VeloqError> {
        let connections = crate::remote::service::connections();
        let now = crate::remote::service::now();
        with_reader_try(|conn| linked_devices::list(conn, &connections, now))
    }

    /// The most recent changes one linked browser made, newest first, read on
    /// the read connections so a list never waits behind a write.
    fn recent_writes(&self, device_id: String, limit: u32) -> Result<Vec<RemoteWrite>, VeloqError> {
        with_reader_try(|conn| linked_devices::recent_writes(conn, &device_id, limit))
    }

    /// Put back what one logged change of a linked device replaced, by the
    /// change's id. Refuses, changing nothing, when the change is gone from the
    /// log, kept no earlier state, was put back already, or its item has
    /// changed since. Answers the channel a screen re-reads.
    fn put_back_remote_write(&self, id: String) -> Result<PutBack, VeloqError> {
        let Ok(row) = id.parse::<i64>() else {
            return Ok(PutBack {
                refused: Some(PutBackRefusal::Gone),
                moved: String::new(),
            });
        };
        let now = crate::remote::service::now();
        with_engine_try(|engine| {
            engine
                .put_back_remote_write(row, now)
                .map_err(VeloqError::database)
        })
    }

    /// The linked-devices screen in one read: each browser with its recent
    /// changes and connections, and today's refused offers. Read on the read
    /// connections so the screen never waits behind a write.
    fn linked_devices_screen(
        &self,
        writes_limit: u32,
        connections_limit: u32,
    ) -> Result<LinkedDevicesScreen, VeloqError> {
        let up = crate::remote::service::live_connections();
        let now = crate::remote::service::now();
        with_reader_try(|conn| {
            linked_devices::screen(conn, &up, now, writes_limit, connections_limit)
        })
    }

    /// Unlink a browser so it can never reconnect, and end its connection
    /// if it has one. Written on the connection no engine lock stands in
    /// front of: an unlink is a tap, and must not wait behind a sync batch.
    /// Returns whether one was removed.
    fn remove_linked_device(&self, id: String) -> Result<bool, VeloqError> {
        crate::remote::service::unlink(&id)
    }

    /// End one linked browser's connection now, keeping its link, so it may
    /// connect again. Returns whether the device exists.
    fn disconnect_linked_device(&self, id: String) -> Result<bool, VeloqError> {
        crate::remote::service::disconnect_device(&id)
    }

    /// End one connection a linked device holds, keeping its link and its
    /// other connections. Returns whether a connection had that id.
    fn disconnect_linked_connection(&self, id: u32) -> bool {
        crate::remote::service::disconnect_connection(id)
    }

    /// Give a linked browser a new name. Returns whether it was renamed: a
    /// blank name or an unknown id renames nothing.
    fn rename_linked_device(&self, id: String, name: String) -> Result<bool, VeloqError> {
        crate::remote::service::rename_device(&id, &name)
    }

    /// Replace the rights a linked device holds; `read` is always kept. A
    /// device that loses a right is disconnected at once. Returns whether the
    /// device exists; a word that is not a scope is refused.
    fn set_linked_device_scope(&self, id: String, scope: Vec<String>) -> Result<bool, VeloqError> {
        crate::remote::service::set_device_scope(&id, &scope)
    }

    /// Answer a linked browser's connection offer, which arrived in `room`,
    /// and serve its requests. Refused for a browser that is not linked, and
    /// for a plain offer from a pair that sets up under a seal. Returns the
    /// answer, as the JSON the browser sets as its remote description, sealed
    /// when the offer was.
    async fn accept_offer(&self, room: String, offer: String) -> Result<String, VeloqError> {
        use crate::remote::peer::Refusal;
        let answered = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || crate::remote::service::accept_offer(&room, &offer))
            .await
            .unwrap_or_else(|e| Err(Refusal::Engine(format!("the offer thread died: {e}"))));
        answered.map_err(|refusal| match refusal {
            Refusal::NotPinned => VeloqError::NotFound {
                msg: "this browser is not linked".into(),
            },
            Refusal::Malformed(msg) => VeloqError::ParseError { msg },
            Refusal::Network(msg) | Refusal::Engine(msg) => VeloqError::database(msg),
            Refusal::NotSealed => VeloqError::ParseError {
                msg: "this browser must set up its connection sealed".into(),
            },
            Refusal::Busy => VeloqError::Busy {
                msg: "a connection for this browser is already being set up".into(),
            },
        })
    }

    /// Open or close the direct listener a linked client connects to with no
    /// offer and no relay. Open binds one UDP socket to each usable address of
    /// the phone and returns the one that routes to the internet; it opens only
    /// while the app is in front, and a call that finds it open at the same
    /// addresses changes nothing, so the app may call it on every poll. Closed
    /// ends the connections the listener carried. Off the JS thread because
    /// closing waits for each connection's farewell.
    async fn direct_listen(&self, open: bool) -> Option<crate::remote::protocol::FfiLinkDirect> {
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || crate::remote::service::direct_listen(open))
            .await
            .ok()
            .flatten()
            .map(Into::into)
    }

    /// Every address the direct listener is open on now, none when it is closed,
    /// the first being the one that routes to the internet.
    fn direct_addresses(&self) -> Vec<crate::remote::protocol::FfiLinkDirect> {
        crate::remote::service::direct_addresses()
            .into_iter()
            .map(Into::into)
            .collect()
    }

    /// The DNS-SD service the phone announces while the direct listener is
    /// open, none while it is closed. The app hands it to the platform's own
    /// service discovery as it is.
    fn direct_announcement(&self) -> Option<FfiLinkAnnouncement> {
        crate::remote::service::direct_announcement().map(|announced| {
            FfiLinkAnnouncement::new(
                announced,
                crate::remote::service::direct_names(),
                crate::remote::service::direct_refused(),
            )
        })
    }

    /// The relay rooms the phone waits in while open, one for each linked
    /// browser. Empty when none is linked, so the app never reaches the relay.
    fn linked_rooms(&self) -> Result<Vec<String>, VeloqError> {
        crate::remote::service::linked_rooms().map_err(VeloqError::database)
    }

    /// The relay address a room is joined on, to which the room id is appended:
    /// the one its invitation named, else the one its link was made at, else the
    /// phone's setting, else Veloq's own. Asked for a pairing room and for each
    /// of `linked_rooms`.
    fn relay_for_room(&self, room: String) -> Result<String, VeloqError> {
        crate::remote::service::relay_for_room(&room).map_err(VeloqError::database)
    }

    /// Set the relay and STUN server the phone's links use, a blank one meaning
    /// Veloq's own. An address of the wrong shape is refused and nothing changes.
    /// Links made at an address of their own keep it.
    fn set_link_endpoints(
        &self,
        relay: Option<String>,
        stun: Option<String>,
    ) -> Result<FfiLinkEndpoints, VeloqError> {
        let endpoints =
            veloq_link::endpoints::Endpoints::checked(relay.as_deref(), stun.as_deref()).map_err(
                |refused| VeloqError::ParseError {
                    msg: refused.to_string(),
                },
            )?;
        crate::persistence::settings_conn::with_settings_conn(|conn| {
            crate::persistence::link_endpoints::set_phone(conn, &endpoints)
        })
        .ok_or_else(crate::error::engine_refused)??;
        Ok(endpoints.into())
    }

    /// Keep whether the link `id` is reached only at the phone's address. Off,
    /// the phone waits for it in its relay room again. False when no such link
    /// exists.
    fn set_link_only_direct(&self, id: String, only_direct: bool) -> Result<bool, VeloqError> {
        crate::remote::service::set_link_only_direct(&id, only_direct).map_err(VeloqError::database)
    }

    /// Switch the phone's use of relay rooms on or off. Off, every room is
    /// left out and a linked browser reaches the phone only on the same
    /// network, and wakes stop. No wake record is removed.
    fn set_link_helper_server(&self, on: bool) -> Result<(), VeloqError> {
        crate::persistence::settings_conn::with_settings_conn(|conn| {
            crate::persistence::link_endpoints::set_helper_server(conn, on)
        })
        .ok_or_else(crate::error::engine_refused)??;
        Ok(())
    }

    /// Forget every removed computer and what it changed. The screen read
    /// lists them again as none.
    fn clear_removed_links(&self) -> Result<(), VeloqError> {
        crate::persistence::settings_conn::with_settings_conn(linked_devices::clear_removed)
            .ok_or_else(crate::error::engine_refused)??;
        Ok(())
    }

    /// Whether the relay the phone's setting names, Veloq's own while unset,
    /// takes a WebSocket within a few seconds.
    async fn probe_relay(&self) -> Result<bool, VeloqError> {
        let endpoints = crate::persistence::settings_conn::with_settings_conn(|conn| {
            crate::persistence::link_endpoints::phone(conn)
        })
        .ok_or_else(crate::error::engine_refused)??;
        crate::runtime::ASYNC_RUNTIME
            .spawn(async move {
                crate::remote::relay_probe::answers(endpoints.relay_base(), RELAY_PROBE_LIMIT).await
            })
            .await
            .map_err(|e| VeloqError::database(format!("the relay probe died: {e}")))
    }

    /// The relay room of the live link a wake id belongs to, none when no live
    /// link derives it. The wake key never crosses this boundary.
    fn wake_room(&self, id: String) -> Result<Option<String>, VeloqError> {
        crate::remote::service::wake_room(&id).map_err(VeloqError::database)
    }

    /// The name of the linked browser a wake id belongs to, none when no live
    /// link derives it.
    fn wake_name(&self, id: String) -> Result<Option<String>, VeloqError> {
        crate::remote::service::wake_name(&id).map_err(VeloqError::database)
    }

    /// Hand over the push token a linked browser's wake is sent to, or none
    /// when the remote link is switched off or no token can be had. The
    /// engine registers each live link's wake with the link relay, or removes
    /// every registration, on its own thread; this returns at once.
    fn set_wake_token(
        &self,
        token: Option<String>,
        platform: crate::remote::wake_registry::LinkWakePlatform,
    ) {
        crate::remote::wake_registry::set_token(token.as_deref(), platform);
    }

    /// End every linked browser's connection, telling each why first.
    fn disconnect_all(&self, reason: DisconnectReason) {
        crate::remote::service::disconnect(None, reason);
    }

    /// Say whether the app is in front. A linked browser's write is answered
    /// only while it is; reads are answered either way.
    fn set_in_front(&self, in_front: bool) {
        crate::remote::service::set_in_front(in_front);
    }

    /// Hand the engine the 32-byte secret the platform keeps for this device.
    /// It seals the phone's private key, and is held for the life of the
    /// process. Fails unless it is 32 bytes.
    fn set_device_secret(&self, secret: Vec<u8>) -> Result<(), VeloqError> {
        crate::remote::service::set_device_secret(&secret).map_err(VeloqError::database)
    }

    /// The platform held no secret for this device and made `secret`: the
    /// identity sealed under the old one is forgotten with the links made under
    /// it, and each computer is linked again. Only a definite answer of no such
    /// key may call this; a store that did not answer changes nothing.
    fn replace_device_secret(&self, secret: Vec<u8>) -> Result<(), VeloqError> {
        crate::remote::service::replace_device_secret(&secret).map_err(VeloqError::database)
    }

    /// Set the name this phone gives a linked browser in its hello. A blank
    /// name sends none.
    fn set_device_name(&self, name: String) {
        crate::remote::protocol::set_device_name(&name);
    }

    /// Who is connected now, name and kind, for the connected banner.
    fn connected_clients(&self) -> Vec<crate::remote::service::ConnectedClient> {
        crate::remote::service::connected_clients()
    }

    /// The rooms of `linked_rooms` whose own device is connected to the
    /// listener now, which the phone leaves while that connection lasts.
    fn rooms_connected_directly(&self) -> Result<Vec<String>, VeloqError> {
        crate::remote::service::rooms_connected_directly().map_err(VeloqError::database)
    }

    /// Whether a linked device's import or export is under way, kept for a
    /// grace period after its link drops.
    fn transfer_under_way(&self) -> bool {
        crate::remote::service::transfer_under_way()
    }

    /// Open a pairing from the QR code a client shows, or a code typed. Returns the room the
    /// client waits in and its kind. Refused for a code that is malformed, expired or
    /// already used. A typed code runs a memory-hard key derivation, so the work runs on a
    /// worker thread and the caller is not held while it does.
    async fn begin_pairing(
        &self,
        qr: String,
    ) -> Result<crate::remote::service::PairingRoom, VeloqError> {
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || crate::remote::service::begin_pairing(&qr))
            .await
            .map_err(|e| VeloqError::database(e.to_string()))?
            .map_err(|refusal| VeloqError::ParseError {
                msg: format!("pairing refused: {refusal:?}"),
            })
    }

    /// The name, kind and asked rights of a proved client waiting for the
    /// athlete to accept or decline it. None when nothing is waiting.
    fn pairing_ask(&self) -> Option<crate::remote::service::PairingAsk> {
        crate::remote::service::pairing_ask()
    }

    /// The athlete's answer to the pairing prompt, granting only the rights in
    /// `granted` that the client asked: `edit`, `import`. Read is always
    /// granted. A word that is not a scope is refused and the prompt stays
    /// open. Returns whether a client was linked.
    fn confirm_pairing_granting(
        &self,
        accept: bool,
        granted: Vec<String>,
    ) -> Result<bool, VeloqError> {
        crate::remote::service::confirm_pairing_granting(accept, &granted)
            .map_err(VeloqError::database)
    }

    /// Accept the proved client for one sitting, granting only the rights in
    /// `granted` that it asked. The link ends a few minutes after its
    /// connection closes or a few hours after now, and registers no wake.
    /// Returns whether a client was linked.
    fn confirm_pairing_once(&self, granted: Vec<String>) -> Result<bool, VeloqError> {
        crate::remote::service::confirm_pairing_once(&granted).map_err(VeloqError::database)
    }

    /// Accept the proved client as a new device beside the one it would renew,
    /// granting the rights in `granted` that it asked. Returns whether a client
    /// was linked.
    fn confirm_pairing_as_new(&self, granted: Vec<String>) -> Result<bool, VeloqError> {
        crate::remote::service::confirm_pairing_as_new(&granted).map_err(VeloqError::database)
    }

    /// The next request from a linked browser that waits for this app, or none.
    /// Each request is shown once.
    fn phone_request(&self) -> Option<crate::remote::phone_ask::FfiPhoneAsk> {
        crate::remote::phone_ask::request()
    }

    /// The Garmin key a waiting request carries. It is given once.
    fn phone_secret(&self, id: u32) -> Option<String> {
        crate::remote::phone_ask::take_secret(id)
    }

    /// Whether a request is still waiting for an answer. False once it has
    /// ended, so the app takes down what it asked the athlete.
    fn phone_open(&self, id: u32) -> bool {
        crate::remote::phone_ask::is_open(id)
    }

    /// The app's answer to a waiting request. False when it has ended.
    fn phone_answer(&self, id: u32, answer: crate::remote::phone_ask::FfiLinkGarminAnswer) -> bool {
        crate::remote::phone_ask::answer(id, answer)
    }

    /// Close the open pairing, ending its connection if it was not linked.
    fn cancel_pairing(&self) {
        crate::remote::service::cancel_pairing();
    }
}
