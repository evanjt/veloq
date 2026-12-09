pub mod activities;
mod basemap;
pub mod coverage;
pub(crate) mod detection;
mod engine;
pub mod error;
pub(crate) mod fitness;
pub(crate) mod garmin_account;
pub(crate) mod garmin_key;
pub(crate) mod gps_pass;
pub mod init;
pub mod library;
mod maps;
pub mod observer;
pub mod preview;
pub mod quarantine;
pub(crate) mod ready_many;
mod record_dependency;
mod recordings;
mod remote;
pub(crate) mod routes;
pub mod run;
pub mod sections;
mod settings;
pub mod start;
pub mod strength;
pub(crate) mod strength_live;
pub(crate) mod sync;
pub(crate) mod tiles;
pub mod track_stage;
pub(crate) mod tracks;

pub use coverage::RangeCoverage;
pub use detection::DetectionManager;
pub use engine::VeloqEngine;
pub(crate) use engine::{
    cancel_stoppable_run, import_prepared, next_stoppable_run, record_backup_run,
};
pub use error::VeloqError;
pub use init::{FfiInitOutcome, FfiStorageShortfall};
pub use library::LibraryCoverage;
pub use maps::MapManager;
pub use preview::SectionPreview;
pub use quarantine::{FfiQuarantineReport, take_quarantine_report};
pub use run::{FfiRunProgress, FfiRunState};
pub use start::{FfiStartOutcome, FfiStartResult};
pub(crate) use sync::credentials_held;
pub use sync::{
    FfiCallKind, FfiCallOutcome, FfiSyncStatus, SYNC_SERVICE, SyncManager, SyncState,
    clear_credentials_from_native, current_session, current_transport, park_auth_expired,
    set_credentials_from_native,
};
pub(crate) use sync::{WELLNESS_REFRESH_DAYS, refresh_wellness};
#[cfg(test)]
pub(crate) use sync::{clear_test_credentials, test_base_url, test_credentials};
pub use tiles::CacheSizeRun;
