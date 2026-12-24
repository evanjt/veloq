//! How a target weight is loaded from the athlete's bars and plates. This module is the one
//! owner of the arithmetic. It works in integer micrograms (a billionth of a kilogram). A pound
//! plate at half a pound is a whole number of micrograms, so summing such plates adds no rounding.
//! A pound setup is converted once, on the way in, through `weight::stored_weight_kg`.

use super::catalogue::Equipment;
use super::weight::{WeightUnit, stored_weight_kg};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiBarKind")]
pub enum BarKind {
    DumbbellHandle,
    Barbell,
    EzBar,
}

/// A bar the athlete owns, `count` of them, each `weight_kg`.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiBar")]
pub struct Bar {
    pub kind: BarKind,
    /// Unit: kilogram.
    pub weight_kg: f64,
    /// Unit: count.
    pub count: u32,
}

/// Plates of one size the athlete owns, `count` in total across every side.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlateStock")]
pub struct PlateStock {
    /// Unit: kilogram.
    pub weight_kg: f64,
    /// Unit: count.
    pub count: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiFixedKind")]
pub enum FixedKind {
    Dumbbell,
    Kettlebell,
}

/// Fixed-weight pieces the athlete owns: `count` single pieces of `weight_kg`, so a pair is 2.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiFixedPiece")]
pub struct FixedPiece {
    pub kind: FixedKind,
    /// Unit: kilogram.
    pub weight_kg: f64,
    /// Unit: count.
    pub count: u32,
}

/// What the athlete loads a weight from. Empty lists are no setup.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiEquipmentSetup")]
pub struct EquipmentSetup {
    pub bars: Vec<Bar>,
    pub plates: Vec<PlateStock>,
    pub fixed: Vec<FixedPiece>,
}

/// A bar and plates as the athlete typed them, in their unit.
pub type EnteredBar = (BarKind, f64, u32);
pub type EnteredPlate = (f64, u32);
pub type EnteredFixed = (FixedKind, f64, u32);

impl EquipmentSetup {
    /// A setup entered in the athlete's unit, stored in kilograms.
    pub fn from_entered(
        unit: WeightUnit,
        bars: &[EnteredBar],
        plates: &[EnteredPlate],
        fixed: &[EnteredFixed],
    ) -> Self {
        EquipmentSetup {
            bars: bars
                .iter()
                .map(|&(kind, w, count)| Bar {
                    kind,
                    weight_kg: stored_weight_kg(w, unit),
                    count,
                })
                .collect(),
            plates: plates
                .iter()
                .map(|&(w, count)| PlateStock {
                    weight_kg: stored_weight_kg(w, unit),
                    count,
                })
                .collect(),
            fixed: fixed
                .iter()
                .map(|&(kind, w, count)| FixedPiece {
                    kind,
                    weight_kg: stored_weight_kg(w, unit),
                    count,
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Loading {
    /// The bar to use and the plates on each side, heaviest first.
    Exact {
        bar: Bar,
        plates_per_side: Vec<PlateStock>,
    },
    /// A fixed piece that is the target weight, needing no plates.
    Fixed { piece: FixedPiece },
    /// The nearest weights the setup can make either side of the target.
    Unreachable {
        below: Option<f64>,
        above: Option<f64>,
    },
}

const MICROGRAMS_PER_KILOGRAM: f64 = 1_000_000_000.0;

/// A weight converted from pounds lands within two grams of the plates that make it.
const ROUNDING: i64 = 2_000_000;

/// The whole micrograms a weight is compared in.
fn micrograms(kg: f64) -> i64 {
    (kg * MICROGRAMS_PER_KILOGRAM).round() as i64
}

fn kg(micrograms: i64) -> f64 {
    micrograms as f64 / MICROGRAMS_PER_KILOGRAM
}

/// The whole grams a listed weight is identified by when a setup is stored: a duplicate is one
/// that rounds to the same gram, and a weight under half a gram is none.
pub(crate) fn grams(kg: f64) -> i64 {
    (kg * 1000.0).round() as i64
}

/// Plates on one side: `(micrograms, count)` heaviest first, with the plate total.
struct SideLoad {
    plates: Vec<(i64, u32)>,
    plate_count: u32,
}

impl SideLoad {
    /// True when `self` is the better way to make the same sum: fewer plates, then heavier first.
    fn beats(&self, other: &SideLoad) -> bool {
        if self.plate_count != other.plate_count {
            return self.plate_count < other.plate_count;
        }
        self.plates
            .iter()
            .map(|p| p.1)
            .gt(other.plates.iter().map(|p| p.1))
    }
}

/// The bars a lift takes, the one it is done on first. A later kind is loaded only when no bar of
/// an earlier one makes the weight.
fn bar_kinds(equipment: Equipment, ez_bar_lift: bool) -> Option<&'static [BarKind]> {
    match equipment {
        Equipment::Dumbbell => Some(&[BarKind::DumbbellHandle]),
        Equipment::Barbell if ez_bar_lift => Some(&[BarKind::EzBar, BarKind::Barbell]),
        Equipment::Barbell => Some(&[BarKind::Barbell, BarKind::EzBar]),
        _ => None,
    }
}

fn fixed_kind(equipment: Equipment) -> Option<FixedKind> {
    match equipment {
        Equipment::Dumbbell => Some(FixedKind::Dumbbell),
        Equipment::Kettlebell => Some(FixedKind::Kettlebell),
        _ => None,
    }
}

/// Every per-side sum the pool can make, each with its best plate choice. Only the best load per
/// sum is kept after each plate size, so the work grows with the sums and not the combinations.
/// Extending two loads of one sum by the same plates never changes which of them is better.
fn side_sums(pool: &[(i64, u32)]) -> std::collections::BTreeMap<i64, SideLoad> {
    let mut out = std::collections::BTreeMap::from([(
        0,
        SideLoad {
            plates: Vec::new(),
            plate_count: 0,
        },
    )]);
    for &(weight, available) in pool {
        let mut next: std::collections::BTreeMap<i64, SideLoad> = Default::default();
        for (&sum, load) in &out {
            for count in 0..=available {
                let mut plates = load.plates.clone();
                plates.push((weight, count));
                let candidate = SideLoad {
                    plates,
                    plate_count: load.plate_count + count,
                };
                let total = sum + weight * i64::from(count);
                match next.get(&total) {
                    Some(best) if !candidate.beats(best) => {}
                    _ => {
                        next.insert(total, candidate);
                    }
                }
            }
        }
        out = next;
    }
    out
}

/// What a setup can make for one lift: the fixed pieces that fit, the bars that fit and every
/// per-side plate sum.
struct Kit {
    fixed: Vec<FixedPiece>,
    bars: Vec<Bar>,
    sums: std::collections::BTreeMap<i64, SideLoad>,
}

/// The pieces, bars and plate sums `setup` offers a lift on `equipment`. `None` for equipment with
/// neither bar nor fixed piece, and for a setup holding neither of the right kind in the count the
/// lift needs.
fn kit(
    setup: &EquipmentSetup,
    equipment: Equipment,
    one_sided: bool,
    ez_bar_lift: bool,
) -> Option<Kit> {
    let kinds = bar_kinds(equipment, ez_bar_lift).unwrap_or(&[]);
    let fixed_needed = if equipment == Equipment::Dumbbell && !one_sided {
        2
    } else {
        1
    };
    let mut fixed: Vec<FixedPiece> = fixed_kind(equipment)
        .map(|fk| {
            setup
                .fixed
                .iter()
                .copied()
                .filter(|f| f.kind == fk && f.count >= fixed_needed)
                .collect()
        })
        .unwrap_or_default();
    fixed.sort_by_key(|f| micrograms(f.weight_kg));
    // Plates are shared by every side loaded at once: two dumbbells have four.
    let (sides, bars_needed) = match equipment {
        Equipment::Dumbbell if one_sided => (2, 1),
        Equipment::Dumbbell => (4, 2),
        _ => (2, 1),
    };
    let mut bars: Vec<Bar> = setup
        .bars
        .iter()
        .copied()
        .filter(|b| kinds.contains(&b.kind) && b.count >= bars_needed)
        .collect();
    if bars.is_empty() && fixed.is_empty() {
        return None;
    }
    // The lift's own kind first, the lightest of a kind first.
    bars.sort_by_key(|b| {
        (
            kinds.iter().position(|&kind| kind == b.kind),
            micrograms(b.weight_kg),
        )
    });

    let mut pool: Vec<(i64, u32)> = setup
        .plates
        .iter()
        .map(|p| (micrograms(p.weight_kg), p.count / sides))
        .filter(|&(w, c)| w > 0 && c > 0)
        .collect();
    pool.sort_by_key(|p| std::cmp::Reverse(p.0));
    let sums = side_sums(&pool);
    Some(Kit { fixed, bars, sums })
}

/// Up to `each_side` weights below and `each_side` above `target_kg` that the setup can make, and
/// the target itself when it can, lightest first, in kilograms. `None` when [`load`] would be.
pub fn loadable_near(
    setup: &EquipmentSetup,
    equipment: Equipment,
    one_sided: bool,
    ez_bar_lift: bool,
    target_kg: f64,
    each_side: usize,
) -> Option<Vec<f64>> {
    let Kit { fixed, bars, sums } = kit(setup, equipment, one_sided, ez_bar_lift)?;
    let mut totals: Vec<i64> = fixed.iter().map(|f| micrograms(f.weight_kg)).collect();
    for bar in &bars {
        let bar_ug = micrograms(bar.weight_kg);
        totals.extend(sums.keys().map(|side| bar_ug + 2 * side));
    }
    totals.sort_unstable();
    totals.dedup_by(|b, a| (*b - *a).abs() <= ROUNDING);
    let target = micrograms(target_kg);
    let below = totals.iter().filter(|&&t| t < target - ROUNDING).count();
    let at = totals
        .iter()
        .filter(|&&t| (t - target).abs() <= ROUNDING)
        .count();
    let from = below.saturating_sub(each_side);
    let to = (below + at + each_side).min(totals.len());
    Some(totals[from..to].iter().map(|&t| kg(t)).collect())
}

/// How to load `target_kg` for a lift on `equipment`, `ez_bar_lift` when the lift is named for the
/// EZ bar. For a dumbbell lift the target is one
/// dumbbell. A fixed piece makes its own weight with no plates: a two-handed dumbbell lift needs
/// two of them, a one-sided or kettlebell lift one. `None` for equipment with neither bar nor
/// fixed piece, and for a setup holding neither of the right kind in the count the lift needs.
pub fn load(
    setup: &EquipmentSetup,
    equipment: Equipment,
    one_sided: bool,
    ez_bar_lift: bool,
    target_kg: f64,
) -> Option<Loading> {
    let Kit { fixed, bars, sums } = kit(setup, equipment, one_sided, ez_bar_lift)?;
    let target = micrograms(target_kg);
    let (mut below, mut above): (Option<i64>, Option<i64>) = (None, None);
    for piece in &fixed {
        let piece_ug = micrograms(piece.weight_kg);
        if (piece_ug - target).abs() <= ROUNDING {
            return Some(Loading::Fixed { piece: *piece });
        }
        if piece_ug < target {
            below = Some(below.map_or(piece_ug, |b| b.max(piece_ug)));
        } else {
            above = Some(above.map_or(piece_ug, |a| a.min(piece_ug)));
        }
    }
    for bar in &bars {
        let bar_ug = micrograms(bar.weight_kg);
        let wanted = target - bar_ug;
        let near = sums
            .range((wanted - ROUNDING + 1).div_euclid(2)..=(wanted + ROUNDING).div_euclid(2))
            .find(|&(&side, _)| (2 * side - wanted).abs() <= ROUNDING);
        if let (Some((_, found)), true) = (near, target >= bar_ug) {
            return Some(Loading::Exact {
                bar: *bar,
                plates_per_side: found
                    .plates
                    .iter()
                    .filter(|p| p.1 > 0)
                    .map(|&(w, c)| PlateStock {
                        weight_kg: kg(w),
                        count: c,
                    })
                    .collect(),
            });
        }
        for &side in sums.keys() {
            let total = bar_ug + 2 * side;
            if total < target {
                below = Some(below.map_or(total, |b| b.max(total)));
            } else if total > target {
                above = Some(above.map_or(total, |a| a.min(total)));
            }
        }
    }
    Some(Loading::Unreachable {
        below: below.map(kg),
        above: above.map(kg),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn handles() -> EquipmentSetup {
        EquipmentSetup {
            bars: vec![Bar {
                kind: BarKind::DumbbellHandle,
                weight_kg: 6.0,
                count: 2,
            }],
            plates: vec![
                PlateStock {
                    weight_kg: 5.0,
                    count: 8,
                },
                PlateStock {
                    weight_kg: 2.5,
                    count: 4,
                },
                PlateStock {
                    weight_kg: 1.25,
                    count: 4,
                },
            ],
            fixed: Vec::new(),
        }
    }

    fn with_both_bars() -> EquipmentSetup {
        let mut setup = handles();
        setup.bars.push(Bar {
            kind: BarKind::Barbell,
            weight_kg: 20.0,
            count: 1,
        });
        setup.bars.push(Bar {
            kind: BarKind::EzBar,
            weight_kg: 10.0,
            count: 1,
        });
        setup.plates.push(PlateStock {
            weight_kg: 20.0,
            count: 2,
        });
        setup
    }

    fn bar_of(loading: Option<Loading>) -> (BarKind, f64) {
        match loading {
            Some(Loading::Exact { bar, .. }) => (bar.kind, bar.weight_kg),
            other => panic!("expected exact, got {other:?}"),
        }
    }

    #[test]
    fn a_barbell_lift_is_loaded_on_the_barbell_when_both_bars_make_the_weight() {
        let got = load(&with_both_bars(), Equipment::Barbell, false, false, 60.0);
        assert_eq!(bar_of(got), (BarKind::Barbell, 20.0));
    }

    #[test]
    fn pound_plates_load_every_five_pound_target_they_sum_to() {
        let setup = EquipmentSetup::from_entered(
            WeightUnit::Pound,
            &[(BarKind::Barbell, 45.0, 1)],
            &[
                (45.0, 10),
                (35.0, 2),
                (25.0, 2),
                (10.0, 4),
                (5.0, 2),
                (2.5, 2),
            ],
            &[],
        );
        for lb in (45..=600).step_by(5).map(f64::from) {
            let target = stored_weight_kg(lb, WeightUnit::Pound);
            match load(&setup, Equipment::Barbell, false, false, target) {
                Some(Loading::Exact { .. }) => {}
                other => panic!("{lb} lb: expected exact, got {other:?}"),
            }
        }
    }
}
