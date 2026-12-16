//! A set's volume, the one rule every reported volume goes through.

/// A set's volume is weight × reps, so a set with no rep count, such as a
/// carry or a hold, adds none, and neither does a weight that is not a finite
/// number. A session total, its muscles and an exercise's history all use this,
/// so they never disagree.
pub(crate) fn set_volume_kg(weight_kg: Option<f64>, repetitions: Option<u16>) -> f64 {
    let weight = weight_kg.filter(|weight| weight.is_finite()).unwrap_or(0.0);
    weight * f64::from(repetitions.unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::set_volume_kg;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_weight_that_is_not_finite_adds_no_volume() {
        assert_eq!(set_volume_kg(Some(f64::NAN), Some(5)), 0.0);
        assert_eq!(set_volume_kg(Some(f64::INFINITY), Some(5)), 0.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_with_no_reps_or_no_weight_adds_none() {
        assert_eq!(set_volume_kg(Some(40.0), None), 0.0);
        assert_eq!(set_volume_kg(None, Some(8)), 0.0);
        assert_eq!(set_volume_kg(Some(40.0), Some(8)), 320.0);
    }
}
