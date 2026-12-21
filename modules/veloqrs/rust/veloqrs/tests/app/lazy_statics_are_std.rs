//! One lazy static, `std::sync::LazyLock`.
//!
//! The crate had both: eight `once_cell::sync::Lazy` sites beside eleven std
//! `LazyLock` and `OnceLock` ones, which is a choice every new static has to
//! make and nothing to make it on. `LazyLock` has been stable since 1.80 and
//! this crate is edition 2024, so the external one buys nothing.
//!
//! Run: `cargo test --test app -p veloqrs -- lazy_statics_are_std::`
