//! The in-memory section refresh must carry the junction table's
//! traversals, because the catalogue save writes junction rows FROM the
//! in-memory portions. A refresh that blanks them turns the next save
//! into a wipe of every traversal, lap, and PR the section holds.

#![cfg(feature = "synthetic")]
