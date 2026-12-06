//! Learning the phone's public address with one STUN binding request. The
//! binding request, its parsing and the server both ends name are the shared
//! crate's, so the phone and a client ask the same way.

pub use veloq_link::stun::*;

#[cfg(test)]
#[path = "tests/stun.rs"]
mod tests;
