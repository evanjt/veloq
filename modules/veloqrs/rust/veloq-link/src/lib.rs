//! The remote link's protocol, in the pieces the phone and every client share.
//!
//! The engine serves the link and depends on this crate for what both ends
//! derive and read: the pairing proof, the room a linked pair meets in, the
//! certificate fingerprint, the reply frames and the STUN binding request. With
//! the `client` feature it also holds a WebRTC client, which pairs, reconnects
//! and asks the phone for reads, and sends and reads archives, so a program in
//! Rust speaks the link, imports and exports without the engine.
//!
//! Clients in other languages repeat the derivations and check them against
//! `examples/link/vectors.json`, which the engine writes from this crate.

#[cfg(feature = "sockets")]
pub mod addresses;
#[cfg(target_vendor = "apple")]
#[allow(
    unsafe_code,
    reason = "CryptoKit's AES-GCM is called through the Swift bridge's C entry points"
)]
pub mod aes_gcm;
pub mod digest;
pub mod discovery;
pub mod endpoints;
pub mod frames;
pub mod invite;
pub mod local_name;
pub mod pairing;
pub mod pairing_certificate;
pub mod request;
pub mod setup;
pub mod stun;
pub mod window;

#[cfg(feature = "client")]
pub mod client;
#[cfg(feature = "client")]
pub mod driver;
#[cfg(feature = "relay")]
pub mod relay;
#[cfg(feature = "sockets")]
pub mod sockets;
#[cfg(feature = "client")]
pub mod transfer;

/// An opaque id two peers meet under at the relay: 22 to 128 characters of
/// URL-safe base64, the rule the relay itself holds.
pub fn is_room_id(id: &str) -> bool {
    (22..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The default relay's address: a room is a WebSocket at this path plus its id.
/// [`endpoints::Endpoints`] overrides it.
pub const RELAY: &str = "wss://auth.veloq.fit/link/";
