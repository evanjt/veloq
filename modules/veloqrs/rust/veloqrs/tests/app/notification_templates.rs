//! The notification templates a push handler formats with, held where a
//! process that has never run JavaScript can read them.
//!
//! `set_name_translations` is the precedent and it is the wrong half: it puts
//! two resolved words in a process global, so a handler woken with the app
//! killed reads nothing. These fifteen go to the settings table, which is why
//! the durability case below is the one that matters.
//!
//! Run: `cargo test --test app -p veloqrs -- notification_templates::`
