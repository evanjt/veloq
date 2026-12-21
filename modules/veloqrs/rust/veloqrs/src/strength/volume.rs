//! A set's volume, the one rule every reported volume goes through.

/// A set's volume is weight × reps, so a set with no rep count, such as a
/// carry or a hold, adds none, and neither does a weight that is not a finite
/// number. A session total, its muscles and an exercise's history all use this,
/// so they never disagree.
pub(crate) fn set_volume_kg(weight_kg: Option<f64>, repetitions: Option<u16>) -> f64 {
    let weight = weight_kg.filter(|weight| weight.is_finite()).unwrap_or(0.0);
    weight * f64::from(repetitions.unwrap_or(0))
}
