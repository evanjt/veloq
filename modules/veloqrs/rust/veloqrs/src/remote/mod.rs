//! The remote link: a linked browser reading the library over WebRTC.

mod asks;
pub mod bounds;
pub mod bytes;
pub mod client;
pub mod compare;
pub mod country;
pub mod curve_set;
pub mod direct;
pub mod export;
pub mod import;
pub mod local_name;
pub mod pairing;
pub mod peer;
pub mod phone_ask;
pub mod preferences;
pub mod protocol;
pub mod relay_probe;
pub mod scope;
pub mod service;
pub mod spool_seal;
pub mod stun;
pub mod vectors;
pub mod wake_registry;

/// Why the phone ends a connection, which it tells the browser before it
/// hangs up so the page can say so at once. The farewell line carries it in
/// camelCase.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum DisconnectReason {
    /// The app left the foreground.
    Background,
    /// The remote link was switched off.
    SwitchedOff,
    /// The browser was removed from the linked devices.
    Removed,
    /// The athlete ended the connection.
    Disconnected,
    /// The athlete declined or cancelled the pairing.
    Declined,
    /// The window the system gave a wake out of front closed, so the browser's
    /// sync was cut short rather than ended by the athlete.
    WindowClosed,
}

/// How a linked device's connection reached the phone: set up through the
/// relay, or straight to the phone's own address on its network. The data
/// travels between the two ends either way.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Route {
    /// The browser dialled the address the phone shows while direct
    /// connection is on.
    Direct,
    /// The two ends met in a room on the relay.
    Relay,
}

impl Route {
    /// The word the connection history keeps.
    pub fn word(self) -> &'static str {
        match self {
            Route::Direct => "direct",
            Route::Relay => "relay",
        }
    }
}

/// Install the crypto the WebRTC stack uses, once per process.
pub(crate) fn install_crypto() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| str0m::crypto::from_feature_flags().install_process_default());
}

pub use veloq_link::digest;
pub use veloq_link::is_room_id;
