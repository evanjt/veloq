//! The pool a detect reads while elevation is still owed.
//!
//! A pool that mixes tracks with elevation and tracks without lets a flat
//! track veto a real climb, so while the elevation download can still run a
//! detect reads only the tracks whose elevation is decided, and leaves the
//! others unprocessed for the next detect.
