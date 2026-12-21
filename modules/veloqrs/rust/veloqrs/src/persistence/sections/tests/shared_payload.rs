//! The identity registry and the visible catalogue hold one payload per auto
//! section, not a copy each.
//!
//! Scenario: a library is detected and applied, the engine is closed and
//! opened again, more rides arrive and are detected, the catalogue is ranked,
//! and a section is renamed.
//!
//! Expected behaviour: after every step each visible auto section is the same
//! allocation as its identity row's payload, so the row carries the visible
//! rank and name. The registry blob encodes exactly as it did when a row held
//! its section by value.
