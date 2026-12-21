//! The detect and the preview hand tracematch the stored time streams.
//!
//! Scenario: five activities share one straight 25% climb, each arriving and
//! leaving on its own bearing. The climb is geometrically indistinguishable
//! from a cable car, so untimed the lift veto marks it and its ground
//! contributes no evidence, leaving nothing to cut. The stored streams say it
//! was walked at 1 m/s, which is the only thing that can tell the two apart.
//!
//! Expected behaviour: the untimed pool yields no section over the climb and
//! the timed pool does. A detect that passes `&[]` for seconds cannot tell
//! them apart, so both arms read as untimed and the test fails on the second.
