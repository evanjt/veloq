//! A memory database belongs to the connection that made it. A worker that
//! opens its own connection on the engine's path would open a second, empty
//! database and finish having read nothing, so a memory engine refuses to start one.

use super::*;
use crate::persistence::PersistentEngine;

#[test]
fn a_detection_run_on_a_memory_engine_is_refused_by_name() {
    let mut engine = PersistentEngine::in_memory().unwrap();

    let handle = engine.detect_sections_background_unchecked();

    assert_eq!(
        detection_refusal(&handle),
        Some(DetectionRefusal::MemoryEngine)
    );
    assert_eq!(
        crate::objects::detection::refusal_reason(DetectionRefusal::MemoryEngine),
        "a memory engine has no file for the worker to open"
    );
}

#[test]
fn a_forced_detection_run_on_a_memory_engine_is_refused_by_name() {
    let mut engine = PersistentEngine::in_memory().unwrap();

    let refused = engine.force_detect_sections_background_applying();

    assert!(matches!(refused, Err(DetectionRefusal::MemoryEngine)));
}

#[test]
fn a_worker_connection_on_a_memory_engine_names_the_reason() {
    let engine = PersistentEngine::in_memory().unwrap();

    let refused = engine.worker_db_path("regroup").unwrap_err();

    assert!(refused.contains("regroup") && refused.contains("memory engine"));
}
