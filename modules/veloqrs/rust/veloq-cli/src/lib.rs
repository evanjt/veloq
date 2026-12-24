//! The `veloq` command: pairs this computer with the phone by a QR drawn in the
//! terminal, lists the phones on the network, imports ride files after a local
//! scan so only what the phone lacks is sent, exports the library, calls any
//! method, runs a relay and draws the library in the terminal. `import --watch` keeps
//! folders imported as files arrive.
//!
//! Imports and exports run only with Veloq in front of the phone. Every command
//! that talks to the phone goes through the link library's transfer driver, so
//! when the phone leaves the front the command says so on one line and carries
//! on when it comes back.

#![forbid(unsafe_code)]

pub mod agent;
pub mod args;
pub mod commands;
pub mod copy;
pub mod dash;
pub mod embed_check;
pub mod link;
pub mod methods;
pub mod report;
pub mod scan;
pub mod serve;
pub mod watch;
