//! A bulk ingest counts for the debounce as its rides one after another.
//!
//! Many rides stored before one detect are folded once, but the debounce is
//! credited as if each had arrived on its own in date order: a change counts
//! every ride dated at or after the first ride of the ingest that its cut
//! counted, so a change the earliest rides of a backfill support applies in
//! the same ingest, and a change only the last rides support waits as it
//! would have one sync at a time.
