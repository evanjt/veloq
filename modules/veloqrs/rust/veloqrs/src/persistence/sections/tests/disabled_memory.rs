//! A removed section is held in memory only while it is enabled, the same rule
//! `load_sections` applies at startup. Every write that refreshes one section
//! goes through `refresh_section_in_memory`, so that refresh must drop the
//! in-memory copy of a disabled row rather than append it. Otherwise the attach
//! matcher keeps writing junction rows on a section the athlete removed.
