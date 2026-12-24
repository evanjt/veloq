//! The library domain: its integrity check, the export over the link and the sources it is
//! built from.

pub mod capabilities;
pub mod carry;
pub mod check;
pub(crate) mod export;
pub(crate) mod identity;

pub use identity::RecordAccount;
pub mod pull;
pub mod rebuild;
pub mod sources;
