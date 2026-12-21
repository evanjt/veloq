//! One tile pass at a time.
//!
//! There is a single handle slot, so a second pass started while one is in
//! flight drops the first pass's handle: the first becomes unobservable, and
//! the two workers write the same tile files. The engine spawns a pass at load
//! when the set is stale and the GPS sync spawns one whenever it stores a
//! track, so the two overlap on the ordinary shape of a cold launch that then
//! syncs.
