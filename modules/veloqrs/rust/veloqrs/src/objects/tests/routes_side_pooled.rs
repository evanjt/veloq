//! The route side reads that answer from committed rows: one group, the names
//! and the exclusions, so a sync page in flight does not hold them behind its
//! write.
