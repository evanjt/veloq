//! Scenario: a stored activity is re-stored with a track that no longer
//! passes a section the athlete defined or accepted.
//!
//! Expected behaviour: when the track changed, the attach owns all of the
//! activity's rows. Rows on sections the new track no longer passes are gone,
//! rows on sections it still passes are rewritten, a hand attachment keeps the
//! relaxed bar, and an unchanged track leaves the rows alone.
