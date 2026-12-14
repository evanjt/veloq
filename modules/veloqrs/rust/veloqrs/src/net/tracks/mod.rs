//! Bulk GPS-track downloads for intervals.icu.
//!
//! Everything here goes through the shared `Transport`, so there is one client
//! in the process: one connection pool, one governor choke point, one retry
//! and `Retry-After` policy, and one place that classifies a 401. This module
//! keeps only what `Transport` does not do - fanning a batch out across
//! `MAX_CONCURRENCY` tasks and reporting progress to the FFI poll.
//!
//! Tracks come from `streams.json` rather than the map endpoint, because the
//! map endpoint carries coordinates alone. `parse_streams` reduces every series
//! to one validity mask taken from `latlng`, so `latlngs[i]` and `elevations[i]`
//! describe the same sample and stored section indices keep addressing the same
//! ground.
//!
//! `queue` is which run holds the network, `fetcher` is one batch of requests,
//! and `run` is the thread that fetches, stores and indexes what comes back.

pub(crate) mod attempts;
pub mod fetcher;
pub mod queue;
pub mod run;

pub use fetcher::{ActivityFetcher, ActivityMapResult};

#[cfg(test)]
#[path = "../tests/tracks.rs"]
mod tests;

#[cfg(test)]
#[path = "../tests/tracks_auth.rs"]
mod auth_tests;

#[cfg(test)]
#[path = "../tests/tracks_source.rs"]
mod source_tests;

#[cfg(test)]
#[path = "tests/track_auth.rs"]
mod track_auth_tests;

#[cfg(test)]
#[path = "tests/fetch_retention.rs"]
mod fetch_retention_tests;

#[cfg(test)]
#[path = "tests/fetch_retry.rs"]
mod fetch_retry_tests;

#[cfg(test)]
#[path = "tests/fetch_and_store_results.rs"]
mod fetch_and_store_results;
