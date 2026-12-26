//! Consolidated intervals.icu networking.
//!
//! One pooled transport carries every request through the shared governor
//! (`crate::net::governor`), so all outbound traffic obeys a single dispatch pace and
//! unified retry. Endpoint fetchers (`endpoints`) build requests and parse
//! responses with serde, replacing the per-endpoint axios methods in TypeScript.
//!
//! The `SyncManager` service (`crate::net::sync`) owns a `Transport` plus
//! credentials and drives these fetchers; TypeScript only issues commands and
//! reads status.

pub(crate) mod client;
/// The networking governor: the single choke point for outbound requests.
pub mod governor;
pub mod transport;
pub use transport::{FailedAsk, FilePart, NetError, Transport};

pub mod types;

pub mod chart_streams;

pub mod intervals;
pub use intervals::endpoints;

/// What Garmin's Personal API speaks, behind the same governor.
pub mod garmin;

/// Rides read from files that no connector can serve again.
pub mod import;

/// The one claim on the library's bulk writers.
pub mod writer;

/// The source the app runs, named once for every caller.
pub mod live;
pub use live::LiveSource;
pub(crate) use live::{LIVE_BASE_URL, live_source};

/// What the sync and an upload ask the athlete's source, implemented by the
/// session.
pub mod source;
pub use source::{Source, SourceWrites};

#[cfg(test)]
#[path = "tests/recording_source.rs"]
pub(crate) mod recording_source;

/// The search of the athlete's account the feed offers past its local results.
pub(crate) mod remote_search;

/// The intervals.icu sync service and its pipeline.
pub mod sync;

/// What one pass of the plan exchange owes a calendar: one pure answer.
pub(crate) mod exchange;

#[cfg(test)]
#[path = "tests/fake_calendar.rs"]
pub(crate) mod fake_calendar;

#[cfg(test)]
#[path = "tests/exchange.rs"]
mod exchange_pass_tests;

#[cfg(test)]
#[path = "tests/exchange_two_phones.rs"]
mod exchange_two_phones_tests;

/// The track download queue, fetcher and fetch-and-store runner.
pub mod tracks;

pub(crate) mod backfill_pass;
pub mod elevation_backfill;
/// The owed work an open or a credential asks for, off the caller's thread.
pub(crate) mod owed_work;

pub mod original_backfill;
pub mod stream_backfill;

/// The engine's own wake-up when a refusal lifts.
pub mod resume;

pub mod offline_prefetch;
pub(crate) mod record_dependency_fetch;

/// The connectivity state TypeScript pushes, and the only thing in this crate
/// that knows whether there is a network at all.
pub mod connectivity;

/// Whether the athlete is touching the screen, and the gap a background pass
/// leaves at its boundaries while they are.
pub mod pacing;

/// When the recording upload queue is due, and the drain that follows.
pub mod upload_schedule;

/// One recording's upload, from the begin to the effort.
pub mod upload_recording;

/// Swapping Garmin's file into an activity intervals.icu imported, and undoing it.
pub mod garmin_swap;

/// The athlete's switch that swaps Garmin's file into each new Garmin ride.
pub(crate) mod garmin_auto_swap;

/// The Garmin account the connected key names.
pub(crate) mod garmin_account;
/// The Garmin Personal key, held in process memory.
pub(crate) mod garmin_key;
/// The bulk GPS track pass over a date range.
pub(crate) mod gps_pass;
/// The background job that fetches a list of activities again.
pub(crate) mod ready_many;
/// Fetching the activities a restored record names.
pub(crate) mod record_dependency;
/// Where the track work behind a sync stands.
pub mod track_stage;
