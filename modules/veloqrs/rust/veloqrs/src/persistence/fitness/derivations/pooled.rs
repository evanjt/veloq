//! Derivations answered from committed rows on a pooled reader, with no engine
//! lock and no memory tier. Each concern is a child, re-exported here so a
//! caller names `pooled::` alone.

mod efficiency;
mod routes;
mod stats;
mod totals;
mod trends;

pub(crate) use efficiency::*;
pub(crate) use routes::*;
pub(crate) use stats::*;
pub(crate) use totals::*;
pub(crate) use trends::*;
