//! The jobs screen polls how many activities wait for a detect. The count is
//! a query on committed rows, so a tick landing during a sync write answers
//! at once instead of stalling the JS thread for the write.
