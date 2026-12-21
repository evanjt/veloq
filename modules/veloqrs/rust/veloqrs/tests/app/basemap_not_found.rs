//! Scenario: a regional orthophoto source is asked for a tile outside the
//! country it serves, so the host answers 404. The map pans, zooms and comes
//! back, and every one of those asks the host again.
//!
//! Expected behaviour: a 404 is remembered for that tile and for everything
//! under it. Panning back to a tile the host has already refused costs nothing,
//! and zooming into a refused tile costs nothing either, because no child of a
//! tile a source has not got can exist.
