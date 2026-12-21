//! Scenario: a ride arrives from one source while the library holds rows from
//! others.
//!
//! Expected behaviour: a reference already held decides first, then a
//! reference the arrival names for another source, then the ride's identity,
//! where a row holding another id of an exclusive kind is another ride; two
//! candidates place the ride nowhere and are returned.
