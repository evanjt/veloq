//! Strength weight and the athlete's units. Weight is stored in kilograms; a pound athlete
//! enters and sees pounds, rounded for display only. This module is the one owner of the
//! conversion and of the stepper sizes by equipment.

use super::catalogue::Equipment;

const POUNDS_PER_KILOGRAM: f64 = 2.204_622_621_848_776;

/// The unit an athlete reads and enters strength weight in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeightUnit")]
pub enum WeightUnit {
    Kilogram,
    Pound,
}

impl WeightUnit {
    /// The unit for the athlete's resolved unit system, `"imperial"` or anything else.
    pub fn for_system(system: Option<&str>) -> WeightUnit {
        if system == Some("imperial") {
            WeightUnit::Pound
        } else {
            WeightUnit::Kilogram
        }
    }

    /// The unit's symbol, the label beside a weight the athlete reads.
    pub fn symbol(self) -> &'static str {
        match self {
            WeightUnit::Kilogram => "kg",
            WeightUnit::Pound => "lb",
        }
    }

    /// The profile's `weight_display_unit` enum value.
    pub fn fit_value(self) -> u8 {
        match self {
            WeightUnit::Kilogram => 0,
            WeightUnit::Pound => 1,
        }
    }

    pub fn from_fit_value(value: i64) -> Option<WeightUnit> {
        match value {
            0 => Some(WeightUnit::Kilogram),
            1 => Some(WeightUnit::Pound),
            _ => None,
        }
    }
}

/// Kilograms in the athlete's unit, unrounded.
pub fn weight_in_unit(kg: f64, unit: WeightUnit) -> f64 {
    match unit {
        WeightUnit::Kilogram => kg,
        WeightUnit::Pound => kg * POUNDS_PER_KILOGRAM,
    }
}

/// Kilograms to the value the athlete reads: two decimals in kilograms, so a quarter kilo keeps
/// its figure, and one in pounds. A whole or half figure carries no trailing zeros as a number.
pub fn display_weight(kg: f64, unit: WeightUnit) -> f64 {
    match unit {
        WeightUnit::Kilogram => (kg * 100.0).round() / 100.0,
        WeightUnit::Pound => (weight_in_unit(kg, unit) * 10.0).round() / 10.0,
    }
}

/// A plate or fixed piece in the athlete's unit, to two decimals so a 1.25 kg plate keeps its
/// name.
pub fn display_plate_weight(kg: f64, unit: WeightUnit) -> f64 {
    (weight_in_unit(kg, unit) * 100.0).round() / 100.0
}

/// Kilograms to the figure an editor holds and writes back, to three decimals, so a 0.125 kg
/// plate is not changed by a save and a pound figure that went through kilograms comes back
/// whole.
pub fn entered_weight(kg: f64, unit: WeightUnit) -> f64 {
    (weight_in_unit(kg, unit) * 1000.0).round() / 1000.0
}

/// What the athlete typed, in their unit, to the kilograms that are stored.
pub fn stored_weight_kg(entered: f64, unit: WeightUnit) -> f64 {
    match unit {
        WeightUnit::Kilogram => entered,
        WeightUnit::Pound => entered / POUNDS_PER_KILOGRAM,
    }
}

/// The unit for the athlete's metric flag: kilograms when metric, pounds otherwise.
pub fn unit_for_metric(is_metric: bool) -> WeightUnit {
    if is_metric {
        WeightUnit::Kilogram
    } else {
        WeightUnit::Pound
    }
}

/// One tap of a stepper, in the athlete's unit.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StepSizes {
    pub weight: f64,
    pub reps: u32,
    pub duration_secs: u32,
    pub rest_secs: u32,
}

pub fn step_sizes(equipment: Equipment, unit: WeightUnit) -> StepSizes {
    let weight = match (unit, equipment) {
        (WeightUnit::Pound, _) => 5.0,
        (WeightUnit::Kilogram, Equipment::Dumbbell | Equipment::Kettlebell) => 2.0,
        (WeightUnit::Kilogram, _) => 2.5,
    };
    StepSizes {
        weight,
        reps: 1,
        duration_secs: 5,
        rest_secs: 15,
    }
}

/// The stored kilograms after one tap up (`direction` 1) or down (`-1`) from `current_kg`.
/// The step is taken in the athlete's unit and the result never goes below zero.
pub fn step_weight_kg(
    current_kg: f64,
    equipment: Equipment,
    unit: WeightUnit,
    direction: i32,
) -> f64 {
    let step = step_sizes(equipment, unit).weight;
    let base = match unit {
        WeightUnit::Kilogram => entered_weight(current_kg, unit),
        WeightUnit::Pound => display_weight(current_kg, unit),
    };
    let next = (base + step * f64::from(direction.signum())).max(0.0);
    stored_weight_kg(next, unit)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pounds_entered_store_as_kilograms_and_show_again() {
        let kg = stored_weight_kg(45.0, WeightUnit::Pound);
        assert!((kg - 20.41).abs() < 0.005, "{kg}");
        assert_eq!(display_weight(kg, WeightUnit::Pound), 45.0);
    }

    #[test]
    fn a_quarter_kilo_shows_and_steps_unrounded() {
        assert_eq!(display_weight(61.25, WeightUnit::Kilogram), 61.25);
        let up = step_weight_kg(61.25, Equipment::Barbell, WeightUnit::Kilogram, 1);
        assert_eq!(up, 63.75);
        let up = step_weight_kg(16.25, Equipment::Barbell, WeightUnit::Kilogram, 1);
        assert_eq!(up, 18.75);
    }

    #[test]
    fn a_kilogram_athlete_sees_what_is_stored() {
        assert_eq!(display_weight(62.5, WeightUnit::Kilogram), 62.5);
        assert_eq!(stored_weight_kg(62.5, WeightUnit::Kilogram), 62.5);
    }

    #[test]
    fn stepper_sizes_follow_the_equipment() {
        let kg = WeightUnit::Kilogram;
        assert_eq!(step_weight_kg(20.0, Equipment::Dumbbell, kg, 1), 22.0);
        assert_eq!(step_weight_kg(20.0, Equipment::Kettlebell, kg, 1), 22.0);
        assert_eq!(step_weight_kg(20.0, Equipment::Barbell, kg, 1), 22.5);
        assert_eq!(step_weight_kg(20.0, Equipment::Machine, kg, 1), 22.5);
        assert_eq!(step_weight_kg(20.0, Equipment::Cable, kg, -1), 17.5);
    }

    #[test]
    fn a_pound_stepper_steps_five_pounds_from_the_shown_value() {
        let lb = WeightUnit::Pound;
        let start = stored_weight_kg(45.0, lb);
        let up = step_weight_kg(start, Equipment::Dumbbell, lb, 1);
        assert_eq!(display_weight(up, lb), 50.0);
        let down = step_weight_kg(up, Equipment::Barbell, lb, -1);
        assert_eq!(display_weight(down, lb), 45.0);
    }

    #[test]
    fn reps_and_duration_steps_are_fixed() {
        let s = step_sizes(Equipment::Bodyweight, WeightUnit::Kilogram);
        assert_eq!((s.reps, s.duration_secs), (1, 5));
    }

    #[test]
    fn the_unit_follows_the_resolved_system() {
        assert_eq!(WeightUnit::for_system(Some("imperial")), WeightUnit::Pound);
        assert_eq!(WeightUnit::for_system(Some("metric")), WeightUnit::Kilogram);
        assert_eq!(WeightUnit::for_system(None), WeightUnit::Kilogram);
    }
}
