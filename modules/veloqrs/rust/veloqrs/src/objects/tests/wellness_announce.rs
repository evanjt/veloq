//! Scenario: a health platform writes wellness outside a sync.
//!
//! Expected behaviour: a write that changes a day announces wellness once, and
//! the same write again announces nothing, so the screens that read wellness
//! refresh exactly when it changed.
