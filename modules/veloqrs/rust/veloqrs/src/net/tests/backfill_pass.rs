//! Expected behaviour: the slot admits one pass and frees on drop, a phase
//! change is announced, the record reads the settled phase, and a fetch asks
//! only the activities a connected holder names, under that id, and keeps the
//! local key.
