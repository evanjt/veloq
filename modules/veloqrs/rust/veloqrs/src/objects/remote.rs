//! The linked browsers, as the settings screen reads and edits them.

use super::error::{VeloqError, with_reader};
use crate::persistence::linked_devices::{self, LinkedDevice, LinkedDevicesScreen, RemoteWrite};
use crate::remote::DisconnectReason;
use std::sync::Arc;

fn db(error: rusqlite::Error) -> VeloqError {
    VeloqError::database(error.to_string())
}

#[derive(uniffi::Object)]
pub struct RemoteManager {
    pub(crate) _private: (),
}

#[uniffi::export]
impl RemoteManager {
    #[uniffi::constructor]
    fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }

    /// Every linked browser, most recently linked first.
    fn list_linked_devices(&self) -> Result<Vec<LinkedDevice>, VeloqError> {
        let connections = crate::remote::service::connections();
        with_reader(|conn| linked_devices::list(conn, &connections).map_err(db))?
    }

    /// The most recent changes one linked browser made, newest first, read on
    /// the read connections so a list never waits behind a write.
    fn recent_writes(&self, device_id: String, limit: u32) -> Result<Vec<RemoteWrite>, VeloqError> {
        with_reader(|conn| linked_devices::recent_writes(conn, &device_id, limit).map_err(db))?
    }

    /// The linked-devices screen in one read: each browser with its recent
    /// changes and connections, and today's refused offers. Read on the read
    /// connections so the screen never waits behind a write.
    fn linked_devices_screen(
        &self,
        writes_limit: u32,
        connections_limit: u32,
    ) -> Result<LinkedDevicesScreen, VeloqError> {
        let up = crate::remote::service::connections();
        let now = crate::remote::service::now();
        with_reader(|conn| {
            linked_devices::screen(conn, &up, now, writes_limit, connections_limit).map_err(db)
        })?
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

    /// Give a linked browser a new name. Returns whether it was renamed: a
    /// blank name or an unknown id renames nothing.
    fn rename_linked_device(&self, id: String, name: String) -> Result<bool, VeloqError> {
        crate::remote::service::rename_device(&id, &name)
    }

    /// Answer a linked browser's connection offer and serve its requests.
    /// Refused for a browser that is not linked. Returns the answer, as the
    /// JSON the browser sets as its remote description.
    async fn accept_offer(&self, offer: String) -> Result<String, VeloqError> {
        use crate::remote::peer::Refusal;
        let answered = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || crate::remote::service::accept_offer(&offer))
            .await
            .unwrap_or_else(|e| Err(Refusal::Engine(format!("the offer thread died: {e}"))));
        answered.map_err(|refusal| match refusal {
            Refusal::NotPinned => VeloqError::NotFound {
                msg: "this browser is not linked".into(),
            },
            Refusal::Malformed(msg) => VeloqError::ParseError { msg },
            Refusal::Network(msg) | Refusal::Engine(msg) => VeloqError::database(msg),
        })
    }

    /// The relay rooms the phone waits in while open, one for each linked
    /// browser. Empty when none is linked, so the app never reaches the relay.
    fn linked_rooms(&self) -> Result<Vec<String>, VeloqError> {
        crate::remote::service::linked_rooms().map_err(VeloqError::database)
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

    /// Set the name this phone gives a linked browser in its hello. A blank
    /// name sends none.
    fn set_device_name(&self, name: String) {
        crate::remote::protocol::set_device_name(&name);
    }

    /// How many linked browsers are connected now, for the connected badge.
    fn connected_count(&self) -> u32 {
        crate::remote::service::connected_count()
    }

    /// Open a pairing from the QR code a browser shows. Returns the room the
    /// browser waits in. Refused for a code that is malformed, expired or
    /// already used.
    fn begin_pairing(&self, qr: String) -> Result<String, VeloqError> {
        crate::remote::service::begin_pairing(&qr).map_err(|refusal| VeloqError::ParseError {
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

    /// The next request from a linked browser that waits for this app, or none.
    /// Each request is shown once.
    fn phone_request(&self) -> Option<crate::remote::phone_ask::FfiPhoneAsk> {
        crate::remote::phone_ask::request()
    }

    /// The Garmin key a waiting request carries. It is given once.
    fn phone_secret(&self, id: u32) -> Option<String> {
        crate::remote::phone_ask::take_secret(id)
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
