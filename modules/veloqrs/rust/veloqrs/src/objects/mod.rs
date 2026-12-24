pub mod activities;
mod basemap;
pub(crate) mod detection;
mod engine;
pub(crate) mod fitness;
mod maps;
pub mod preview;
pub mod quarantine;
mod recordings;
mod remote;
pub(crate) mod routes;
pub mod sections;
pub(crate) mod settings;
pub mod strength;
pub(crate) mod strength_live;
pub(crate) mod tiles;

pub use detection::DetectionManager;
pub use engine::VeloqEngine;
pub(crate) use engine::{
    backup_running, bulk_export_now, cancel_bulk_export, cancel_running_backup,
    cancel_stoppable_run, import_prepared, import_prepared_counted, next_stoppable_run,
    record_backup_run,
};
pub use maps::MapManager;
pub use preview::SectionPreview;
pub use quarantine::{FfiQuarantineReport, take_quarantine_report};
pub use tiles::CacheSizeRun;
