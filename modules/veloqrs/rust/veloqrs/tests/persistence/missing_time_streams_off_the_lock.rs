//! Which activities still owe a time stream is answered from SQLite alone.
//!
//! Scenario: a sync page holds the engine write lock while the section detail
//! screen mounts and asks which activities owe a stream.
//! Expected behaviour: the answer comes from the read pool while the writer
//! still holds the engine, and it is the same answer the engine's own method
//! gives.
