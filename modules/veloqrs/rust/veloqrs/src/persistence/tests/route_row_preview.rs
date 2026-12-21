//! Scenario: a route group's representative has a stored track but no
//! signatures row, so the routes list had no line for its row and the row
//! fetched the representative's whole track to draw a 48 by 36 thumbnail.
//!
//! Expected behaviour: the routes screen read carries the row's line itself,
//! strided to the thumbnail's point budget, in every list order, and a
//! representative with neither a signature nor a track still has no line.
