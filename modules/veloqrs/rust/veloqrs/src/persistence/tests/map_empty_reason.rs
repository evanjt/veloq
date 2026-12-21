//! Scenario: the map tab draws a bare basemap whenever nothing in the window
//! has a track, and an empty map has several causes that end differently: an
//! empty period needs a wider one, trainer sessions never draw, a download in
//! flight will, and filters that hide every track need loosening.
//!
//! Expected behaviour: the map read names the cause once, from the window's
//! own counts, and names none while the map draws anything.
