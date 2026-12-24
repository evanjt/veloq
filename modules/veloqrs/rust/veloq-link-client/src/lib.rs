//! A client of the Veloq link in Rust, on the shared `veloq-link` crate.
//!
//! [`flow::pair`] shows an invitation and links this computer once. After that
//! [`flow::reconnect`] needs no QR. Either way the setup travels through a
//! [`relay::Relay`], and the reads then go straight to the phone.

#![forbid(unsafe_code)]

pub mod atomic;
#[cfg(feature = "relay")]
pub mod cli;
pub mod flow;
pub mod mcp;
#[cfg(feature = "relay")]
pub mod qr;
pub mod relay;
pub mod saved;
pub mod tools;
#[cfg(feature = "relay")]
pub mod ws;

/// The name this client gives the phone in `link.hello` and when it pairs.
pub const TOOL: &str = "veloq-link-example";
