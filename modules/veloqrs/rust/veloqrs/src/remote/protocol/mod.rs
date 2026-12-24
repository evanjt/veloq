//! What a linked browser may ask, and the answer to each ask.
//!
//! A request is `{"id": n, "method": "...", "params": {...}}` and its answer
//! `{"id": n, "result": ...}` or `{"id": n, "error": "..."}`. Every method is
//! a read the app's own screens make, answered by the same function, so the
//! browser never sees a number the app does not.
//!
//! Reads are answered from a pooled connection and can write nothing. Writes
//! are rows of the same table marked as writes, answered under the engine lock
//! by the function the phone's own screen calls. Asks are answered on worker
//! threads, so replies may come in any order; the id says which ask a reply
//! answers. A browser withdraws an ask it no longer wants with
//! `{"method": "cancel", "params": {"id": n}}`, which has no reply of its own:
//! an ask still queued is never run, and the reply of one already running is
//! dropped. A connection with [`MAX_OUTSTANDING`] asks outstanding answers the
//! next with the error [`BUSY`]. An ask whose id is zero or past 32 bits is
//! refused with [`BAD_ID`] as one text reply under the id it sent, since a
//! frame cannot carry that id. None of these is a
//! row of the table below: the table is the reads and writes, and a cancel is
//! not one. A method not in the table is `unknown method`, which is how a
//! phone-only operation (credentials, sign-out, clearing the library, backup,
//! restore, linked devices, pairing, experimental and debug switches) is
//! refused: it is never added. The deletes the table does carry are
//! recoverable on the phone: a section is retired and a saved workout is
//! marked removed, and the phone lists and restores either. No delete removes
//! rows outright. A screen that shows a phone-only operation's state is a read
//! and is answered; the operation itself is not.

mod examples;
mod handlers;
mod methods;
mod params;
mod periods;
#[cfg(test)]
mod tests;

use examples::{ASKED_RECORDS, example};
pub use handlers::*;
pub use methods::*;
pub use params::*;
pub use periods::*;

use crate::persistence::link::undo::{self, Earlier, Undo};
use crate::persistence::sections::named::{NameChange, NamedIntentRow};
use crate::persistence::tables::Domain;
use crate::strength::loading::EquipmentSetup;
use crate::strength::weight::{WeightUnit, display_weight, entered_weight, stored_weight_kg};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
