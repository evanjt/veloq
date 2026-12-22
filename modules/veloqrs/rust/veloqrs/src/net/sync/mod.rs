//! The intervals.icu sync service - the single first-class FFI contract for all
//! network I/O.
//!
//! TypeScript holds no axios client and constructs no per-call auth header. It
//! sets credentials once, issues commands (`sync_now`, `cancel`), and reads a
//! status snapshot (`get_sync_status`). The service owns a `Transport`, runs work
//! on the shared `ASYNC_RUNTIME`, and never blocks the JS thread: commands return
//! instantly after posting to the runtime; results surface through status.
//!
//! Reads follow that command + status boundary. Writes cannot: whether a
//! recording was accepted, rejected or merely delayed decides what happens to
//! the file on the device, and the caller needs that answer inline. So the
//! upload verbs are async and resolve to an `FfiCallOutcome` the caller branches
//! on, while still running their I/O on the shared runtime.

use crate::poison::Recover;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Arc;
use std::sync::LazyLock;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use rusqlite::Result as SqlResult;

use crate::error::{VeloqError, with_reader};
use crate::net::governor;
use crate::net::governor::{AuthMethod, Dispatch, Intent, Lane};
use crate::net::intervals::activity_metrics_row;
use crate::net::intervals::endpoints;
use crate::net::intervals::wire::ActivityRecord;
use crate::net::offline_prefetch::{
    ALL_TIME_CURVE_DAYS, CURVE_DAYS, CURVE_KEYS, CurveKey, curve_window, every_curve_window,
    split_curve_windows,
};
use crate::net::source::{
    ListedUpload, ManualEntry, Replaced, Source, SourceWrites, UploadFile, WriteSet,
};
use crate::net::transport::{NetError, Transport};
use crate::net::{LiveSource, live_source};
use crate::observer;
use crate::observer::Announcement;
use crate::persistence::PersistentEngine;
use crate::persistence::attempts::{Claim, JobKey, Release, now_ms};
use crate::persistence::bodies::CurveKind;
use crate::persistence::coverage::RangeCoverage;
use crate::persistence::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome, SyncCause};
use crate::persistence::library::pull::{FfiPullAll, FfiPullTrigger};
use crate::persistence::library_coverage::LibraryCoverage;
use crate::persistence::start::{FfiStartOutcome, FfiStartResult};

use crate::net::record_dependency::fetch_owed_record_activities;

mod types;
pub use self::types::*;
mod inner;
pub(crate) use self::inner::*;
mod service;
pub use self::service::*;
#[cfg(test)]
pub(crate) use service::{EndedSync, write_sync_end};
mod process;
pub use self::process::*;
mod spawn;
#[cfg(not(test))]
use self::spawn::*;
#[cfg(test)]
pub(crate) use self::spawn::*;
mod session;
pub use self::session::*;
mod steps;
pub(crate) use self::steps::*;
mod profile;
pub(crate) use self::profile::*;
mod windows;
pub(crate) use self::windows::*;
mod calendar;
pub use self::calendar::*;
mod bodies;
pub(crate) use self::bodies::*;
mod wellness;
pub(crate) use self::wellness::*;
mod manager;
pub use self::manager::*;

#[cfg(test)]
#[path = "tests/first_use_queue.rs"]
mod first_use_queue_tests;

#[cfg(test)]
#[path = "tests/bulk_bodies.rs"]
mod bulk_bodies_tests;
#[cfg(test)]
#[path = "tests/sync_window.rs"]
mod sync_window_tests;

#[cfg(test)]
#[path = "tests/sync_coverage.rs"]
mod sync_coverage_tests;
#[cfg(test)]
#[path = "tests/sync_refused.rs"]
mod sync_refused_tests;

#[cfg(test)]
#[path = "tests/sync_calendar.rs"]
mod sync_calendar_tests;

#[cfg(test)]
#[path = "tests/sync_profile_gate.rs"]
mod sync_profile_gate_tests;

#[cfg(test)]
#[path = "tests/sync_athlete_body.rs"]
mod sync_athlete_body_tests;

#[cfg(test)]
#[path = "tests/sync_install_stamp.rs"]
mod sync_install_stamp_tests;

#[cfg(test)]
#[path = "tests/sync_slot.rs"]
mod sync_slot_tests;

#[cfg(test)]
#[path = "tests/sync_request_counts.rs"]
mod sync_request_counts_tests;

#[cfg(test)]
#[path = "tests/sync_source_order.rs"]
mod sync_source_order_tests;

#[cfg(test)]
#[path = "tests/sync_verbs_source.rs"]
mod sync_verbs_source_tests;

#[cfg(test)]
#[path = "tests/record_dependency_auth.rs"]
mod record_dependency_auth;

#[cfg(test)]
#[path = "tests/curve_window_split.rs"]
mod curve_window_split;

#[cfg(test)]
#[path = "tests/sync_writes_source.rs"]
mod sync_writes_source_tests;

#[cfg(test)]
#[path = "tests/sync_tests.rs"]
mod tests;

/// The same fixtures are asserted in `src/__tests__/lib/startDateParity.test.ts`.
/// A change to either parser fails on both sides rather than drifting.
#[cfg(test)]
#[path = "tests/start_date_parity_tests.rs"]
mod start_date_parity_tests;

/// An on-demand body lands on a Rust thread that cannot reach the listener map.
///
/// Scenario: an activity screen opens for the first time, asks for its
/// intervals, and the fetch succeeds. The observer is what wakes the query
/// that asked, and the count is the cold-start reconciliation behind it, so
/// these pin both to what actually reached SQLite.
#[cfg(test)]
#[path = "tests/body_count_tests.rs"]
mod body_count_tests;

/// Scenario: a write is refused with 401 and the foreign caller polls the
/// returned future itself, on a thread that is not a tokio context.
///
/// Expected behaviour: the confirmation reaches the profile, the session parks,
/// and the caller gets an `Unauthorized` outcome rather than a panic.
#[cfg(test)]
#[path = "tests/write_auth_tests.rs"]
mod write_auth_tests;

#[cfg(test)]
#[path = "tests/metrics_repair_tests.rs"]
mod metrics_repair_tests;
