//! The heatmap rasteriser and its colour ramp.

/// Raster tile generation for activity heatmaps.
#[allow(
    unsafe_code,
    reason = "rebuilds the colour table from the raw pointer it was leaked as"
)]
pub mod raster;

/// The heatmap colour ramp, generated from the colour token file.
pub(crate) mod ramp;
