//! Playback (drip) against batch: if activities arrive one at a time (the
//! daily drip) instead of one big batch, does the catalogue converge to the
//! from-scratch batch answer? The cost of each is the `playback_vs_batch_cost`
//! bench.
