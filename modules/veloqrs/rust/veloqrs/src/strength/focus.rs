//! What a live strength session shows on a screen that can only be read at a
//! glance: the focus view, and the notification that carries the rest
//! countdown and the next set while the phone is locked.
//!
//! One function reads the session and answers with a [`FocusState`]. The
//! screens draw it and keep none of it, so the focus view and the lock screen
//! cannot disagree about which set is next or when the rest ends. Times are
//! epoch seconds, the clock the session itself records in.

use crate::persistence::strength_sessions::{SessionSet, StrengthSession};
use crate::strength::catalogue::{self, Equipment};
use crate::strength::loading::{self, BarKind, EquipmentSetup, FixedKind, Loading};
use crate::strength::muscles::exercise_muscle_groups;
use crate::strength::weight::{
    WeightUnit, display_plate_weight, display_weight, step_sizes, step_weight_kg,
};

/// Where the session is, as the athlete would say it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiFocusPhase")]
pub enum FocusPhase {
    /// A set is to be done now.
    Set,
    /// A rest is running; `current` is the set it leads to.
    Rest,
    /// The list holds no set at all.
    Empty,
    /// No set is left to do.
    Finished,
}

/// What a set's weight is made of.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiFocusLoadingKind")]
pub enum FocusLoadingKind {
    /// A bar with plates on each side.
    Plates,
    /// A one-piece dumbbell or a kettlebell.
    Fixed,
    /// The athlete's equipment cannot make the weight.
    Unreachable,
}

/// Plates of one size on each side of a bar.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiFocusPlate")]
pub struct FocusPlate {
    /// Unit: kilogram.
    pub weight_kg: f64,
    /// The weight as the athlete reads it, in the set's `weight_unit`.
    /// Unit: varies.
    pub display_weight: f64,
    /// Unit: count.
    pub count: u32,
}

/// How the set in hand is loaded from the athlete's equipment.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiFocusLoading")]
pub struct FocusLoading {
    pub kind: FocusLoadingKind,
    /// The bar to load, for plates.
    pub bar: Option<BarKind>,
    /// That bar's own weight, in the set's `weight_unit`.
    /// Unit: varies.
    pub bar_weight: Option<f64>,
    /// The piece to pick up, for a fixed weight.
    pub fixed: Option<FixedKind>,
    /// Heaviest first, the order they go on from the middle. Empty unless loaded with plates.
    pub plates_per_side: Vec<FocusPlate>,
    /// How many dumbbells, bars or bells to get ready: 2 for a two-handed dumbbell lift.
    /// Unit: count.
    pub pieces: u32,
    /// A fixed piece's weight, in the set's `weight_unit`.
    /// Unit: varies.
    pub weight: Option<f64>,
    /// The nearest weight below one that cannot be made, in the set's `weight_unit`.
    /// Unit: varies.
    pub below: Option<f64>,
    /// The nearest weight above one that cannot be made, in the set's `weight_unit`.
    /// Unit: varies.
    pub above: Option<f64>,
    /// Whether plates are what an unreachable weight would have been made of.
    pub from_plates: bool,
}

fn focus_loading(
    setup: &EquipmentSetup,
    equipment: Equipment,
    one_sided: bool,
    ez_bar_lift: bool,
    target_kg: f64,
    unit: WeightUnit,
) -> Option<FocusLoading> {
    let found = loading::load(setup, equipment, one_sided, ez_bar_lift, target_kg)?;
    let shown = |kg| display_plate_weight(kg, unit);
    let base = FocusLoading {
        kind: FocusLoadingKind::Unreachable,
        bar: None,
        bar_weight: None,
        fixed: None,
        plates_per_side: Vec::new(),
        pieces: if equipment == Equipment::Dumbbell && !one_sided {
            2
        } else {
            1
        },
        weight: None,
        below: None,
        above: None,
        from_plates: equipment != Equipment::Kettlebell && !setup.plates.is_empty(),
    };
    Some(match found {
        Loading::Exact {
            bar,
            plates_per_side,
        } => FocusLoading {
            kind: FocusLoadingKind::Plates,
            bar: Some(bar.kind),
            bar_weight: Some(shown(bar.weight_kg)),
            plates_per_side: plates_per_side
                .into_iter()
                .map(|p| FocusPlate {
                    weight_kg: p.weight_kg,
                    display_weight: shown(p.weight_kg),
                    count: p.count,
                })
                .collect(),
            ..base
        },
        Loading::Fixed { piece } => FocusLoading {
            kind: FocusLoadingKind::Fixed,
            fixed: Some(piece.kind),
            weight: Some(shown(piece.weight_kg)),
            ..base
        },
        Loading::Unreachable { below, above } => FocusLoading {
            below: below.map(shown),
            above: above.map(shown),
            ..base
        },
    })
}

/// The set to do, with its place in its exercise.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiFocusSet")]
pub struct FocusSet {
    /// Unit: identifier.
    pub exercise_category: u16,
    /// Unit: identifier.
    pub exercise_name: Option<u16>,
    /// One-based, so a screen can say "set 2 of 3".
    /// Unit: index.
    pub set_number: u32,
    /// Unit: count.
    pub set_count: u32,
    /// Unit: count.
    pub reps: Option<u32>,
    /// Unit: kilogram.
    pub weight_kg: Option<f64>,
    /// The weight as the athlete reads it, in `weight_unit`, to one decimal.
    /// Unit: varies.
    pub display_weight: Option<f64>,
    pub weight_unit: WeightUnit,
    /// One tap of the weight stepper, in `weight_unit`.
    /// Unit: varies.
    pub weight_step: f64,
    /// The stored kilograms after one tap down and one tap up; an unset weight steps from zero.
    /// Unit: kilogram.
    pub weight_down_kg: f64,
    /// Unit: kilogram.
    pub weight_up_kg: f64,
    /// Unit: second.
    pub duration_secs: Option<f64>,
    pub warm_up: bool,
    /// The muscles the exercise's category works, primary and secondary. Empty
    /// for a category with none, such as cardio.
    pub muscles: Vec<crate::FfiMuscleGroup>,
    /// How to make the weight from the athlete's equipment. None with no setup, no weight, or
    /// equipment that takes neither plates nor a fixed piece.
    pub loading: Option<FocusLoading>,
}

/// A neighbouring exercise, shown small beside the current one.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiFocusNeighbour")]
pub struct FocusNeighbour {
    /// Unit: identifier.
    pub exercise_category: u16,
    /// Unit: identifier.
    pub exercise_name: Option<u16>,
    /// Unit: count.
    pub sets_done: u32,
    /// Unit: count.
    pub set_count: u32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FocusState {
    pub phase: FocusPhase,
    /// When the session began. None while it is being prepared.
    pub started_at: Option<i64>,
    /// The set to do now, or after the rest. None once the session is finished.
    pub current: Option<FocusSet>,
    pub previous: Option<FocusNeighbour>,
    pub next: Option<FocusNeighbour>,
    /// When the running rest began. None outside a rest.
    pub rest_started_at: Option<i64>,
    /// How long the running rest lasts, in seconds. None when no rest is
    /// planned after the set just done: the rest then counts up and has no end.
    pub rest_secs: Option<u32>,
    /// When the running rest ends: the moment the lock screen counts down to
    /// and the phone vibrates. None unless a rest with a planned length runs.
    pub rest_ends_at: Option<i64>,
    /// When the workout was stopped. None while it runs.
    pub ended_at: Option<i64>,
}

fn neighbour(session: &StrengthSession, index: i64) -> Option<FocusNeighbour> {
    let exercise = session.exercises.get(usize::try_from(index).ok()?)?;
    Some(FocusNeighbour {
        exercise_category: exercise.exercise_category,
        exercise_name: exercise.exercise_name,
        sets_done: exercise.sets.iter().filter(|s| s.done).count() as u32,
        set_count: exercise.sets.len() as u32,
    })
}

fn focus_set(
    session: &StrengthSession,
    exercise: u32,
    set: u32,
    unit: WeightUnit,
    setup: &EquipmentSetup,
) -> Option<FocusSet> {
    let found = session.exercises.get(exercise as usize)?;
    let row: &SessionSet = found.sets.get(set as usize)?;
    let entry = found
        .exercise_name
        .and_then(|name| catalogue::lookup(found.exercise_category, name));
    let equipment = entry.as_ref().map_or(Equipment::Other, |e| e.equipment);
    let one_sided = entry.as_ref().is_some_and(|e| e.one_sided);
    let ez_bar_lift = entry.as_ref().is_some_and(|e| e.is_ez_bar());
    let current_kg = row.weight_kg.unwrap_or(0.0);
    Some(FocusSet {
        exercise_category: found.exercise_category,
        exercise_name: found.exercise_name,
        set_number: set + 1,
        set_count: found.sets.len() as u32,
        reps: row.reps,
        weight_kg: row.weight_kg,
        display_weight: row.weight_kg.map(|kg| display_weight(kg, unit)),
        weight_unit: unit,
        weight_step: step_sizes(equipment, unit).weight,
        weight_down_kg: step_weight_kg(current_kg, equipment, unit, -1),
        weight_up_kg: step_weight_kg(current_kg, equipment, unit, 1),
        duration_secs: row.duration_secs,
        warm_up: row.warm_up,
        muscles: exercise_muscle_groups(found.exercise_category)
            .into_iter()
            .map(|m| crate::FfiMuscleGroup {
                slug: m.slug,
                intensity: m.intensity,
            })
            .collect(),
        loading: row
            .weight_kg
            .filter(|&kg| kg > 0.0)
            .and_then(|kg| focus_loading(setup, equipment, one_sided, ez_bar_lift, kg, unit)),
    })
}

/// The exercise whose set was done last: the one whose planned rest the
/// running rest is.
pub(crate) fn last_done_exercise(session: &StrengthSession) -> Option<u32> {
    session
        .exercises
        .iter()
        .enumerate()
        .flat_map(|(i, e)| {
            e.sets
                .iter()
                .filter_map(move |s| s.done_at.map(|at| (at, i)))
        })
        .max_by_key(|&(at, i)| (at, i))
        .map(|(_, i)| i as u32)
}

impl StrengthSession {
    /// The focus read with weights in the athlete's `unit`, loaded from their stored `setup`.
    pub fn focus_state(&self, unit: WeightUnit, setup: &EquipmentSetup) -> FocusState {
        let position = self.current_exercise.zip(self.current_set);
        let current = position.and_then(|(e, s)| focus_set(self, e, s, unit, setup));
        let (previous, next) = match position {
            Some((e, _)) => (
                neighbour(self, i64::from(e) - 1),
                neighbour(self, i64::from(e) + 1),
            ),
            None => (None, None),
        };
        let phase = match (&current, self.rest_started_at) {
            (None, _) if self.exercises.iter().all(|e| e.sets.is_empty()) => FocusPhase::Empty,
            (None, _) => FocusPhase::Finished,
            (Some(_), Some(_)) => FocusPhase::Rest,
            (Some(_), None) => FocusPhase::Set,
        };
        let resting = phase == FocusPhase::Rest;
        let rest_secs = self.running_rest_secs();
        let rest_ends_at = self
            .rest_started_at
            .zip(rest_secs)
            .filter(|_| resting)
            .map(|(start, secs)| start + i64::from(secs));
        FocusState {
            phase,
            started_at: self.started_at,
            current,
            previous,
            next,
            rest_started_at: self.rest_started_at.filter(|_| resting),
            rest_secs,
            rest_ends_at,
            ended_at: self.ended_at,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::strength_sessions::{SessionExercise, SessionKind};
    use crate::strength::loading::{Bar, FixedPiece, PlateStock};

    const NOW: i64 = 1_800_000_000;

    fn exercise(category: u16, sets: u32) -> SessionExercise {
        SessionExercise {
            exercise_category: category,
            exercise_name: Some(1),
            sets: (0..sets)
                .map(|_| SessionSet {
                    reps: Some(8),
                    weight_kg: Some(40.0),
                    ..SessionSet::default()
                })
                .collect(),
            ..SessionExercise::default()
        }
    }

    fn session(exercises: Vec<SessionExercise>) -> StrengthSession {
        let mut session = StrengthSession {
            id: "live-1".to_string(),
            kind: SessionKind::Live,
            name: None,
            activity_key: None,
            intervals_id: None,
            started_at: Some(NOW),
            ended_at: None,
            last_used_at: None,
            created_at: NOW,
            exercises,
            groups: Vec::new(),
            rests: Vec::new(),
            current_exercise: None,
            current_set: None,
            rest_started_at: None,
            rest_target_secs: None,
            heart_rate: Vec::new(),
            notes: Vec::new(),
        };
        session.settle_position();
        session
    }

    fn handles() -> EquipmentSetup {
        EquipmentSetup {
            bars: vec![Bar {
                kind: BarKind::DumbbellHandle,
                weight_kg: 6.0,
                count: 2,
            }],
            plates: [(5.0, 8), (2.5, 4), (1.25, 4)]
                .map(|(weight_kg, count)| PlateStock { weight_kg, count })
                .to_vec(),
            fixed: Vec::new(),
        }
    }

    fn loading_of(
        setup: &EquipmentSetup,
        (category, name): (u16, u16),
        weight_kg: f64,
    ) -> Option<FocusLoading> {
        let mut lift = exercise(category, 1);
        lift.exercise_name = Some(name);
        lift.sets[0].weight_kg = Some(weight_kg);
        session(vec![lift])
            .focus_state(WeightUnit::Kilogram, setup)
            .current
            .unwrap()
            .loading
    }

    fn with_equipment(equipment: Equipment, one_sided: bool) -> (u16, u16) {
        (0..64)
            .flat_map(|category| (0..256).map(move |name| (category, name)))
            .find(|&(category, name)| {
                catalogue::lookup(category, name)
                    .is_some_and(|e| e.equipment == equipment && e.one_sided == one_sided)
            })
            .unwrap()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_dumbbell_set_carries_one_handle_with_its_plates_and_how_many_to_load() {
        let pair = with_equipment(Equipment::Dumbbell, false);
        let loading = loading_of(&handles(), pair, 21.0).unwrap();
        assert_eq!(loading.kind, FocusLoadingKind::Plates);
        assert_eq!(loading.bar, Some(BarKind::DumbbellHandle));
        assert_eq!(loading.bar_weight, Some(6.0));
        assert_eq!(loading.pieces, 2);
        let side: Vec<_> = loading
            .plates_per_side
            .iter()
            .map(|p| (p.display_weight, p.count))
            .collect();
        assert_eq!(side, vec![(5.0, 1), (2.5, 1)]);

        let single = with_equipment(Equipment::Dumbbell, true);
        assert_eq!(loading_of(&handles(), single, 21.0).unwrap().pieces, 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_weight_the_plates_cannot_make_carries_the_nearest_either_side() {
        let pair = with_equipment(Equipment::Dumbbell, false);
        let loading = loading_of(&handles(), pair, 22.0).unwrap();
        assert_eq!(loading.kind, FocusLoadingKind::Unreachable);
        assert_eq!((loading.below, loading.above), (Some(21.0), Some(23.5)));
        assert!(loading.from_plates);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_fixed_dumbbell_pair_and_a_kettlebell_carry_their_weight_and_no_plates() {
        let mut setup = handles();
        setup.fixed = vec![
            FixedPiece {
                kind: FixedKind::Dumbbell,
                weight_kg: 20.0,
                count: 2,
            },
            FixedPiece {
                kind: FixedKind::Kettlebell,
                weight_kg: 16.0,
                count: 1,
            },
        ];
        for (lift, kind, weight, pieces) in [
            (
                with_equipment(Equipment::Dumbbell, false),
                FixedKind::Dumbbell,
                20.0,
                2,
            ),
            (
                with_equipment(Equipment::Kettlebell, false),
                FixedKind::Kettlebell,
                16.0,
                1,
            ),
        ] {
            let loading = loading_of(&setup, lift, weight).unwrap();
            assert_eq!(loading.kind, FocusLoadingKind::Fixed);
            assert_eq!(loading.fixed, Some(kind));
            assert_eq!(loading.weight, Some(weight));
            assert_eq!(loading.pieces, pieces);
            assert!(loading.plates_per_side.is_empty());
        }
        let bell = with_equipment(Equipment::Kettlebell, false);
        assert!(!loading_of(&setup, bell, 18.0).unwrap().from_plates);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_with_no_setup_or_no_weight_or_no_bar_carries_no_loading() {
        let pair = with_equipment(Equipment::Dumbbell, false);
        assert_eq!(loading_of(&EquipmentSetup::default(), pair, 21.0), None);
        assert_eq!(loading_of(&handles(), pair, 0.0), None);
        let machine = with_equipment(Equipment::Machine, false);
        assert_eq!(loading_of(&handles(), machine, 40.0), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_curl_named_for_the_ez_bar_is_loaded_on_it_and_a_bench_press_on_the_barbell() {
        let mut setup = handles();
        setup.bars = [(BarKind::Barbell, 20.0), (BarKind::EzBar, 10.0)]
            .map(|(kind, weight_kg)| Bar {
                kind,
                weight_kg,
                count: 1,
            })
            .to_vec();
        for (lift, bar, weight) in [
            ((0, 1), BarKind::Barbell, 20.0),
            ((7, 19), BarKind::EzBar, 10.0),
        ] {
            let loading = loading_of(&setup, lift, 30.0).unwrap();
            assert_eq!((loading.bar, loading.bar_weight), (Some(bar), Some(weight)));
        }
    }

    #[test]
    fn the_focus_read_carries_display_weight_and_equipment_steps() {
        let (category, name) = (0, 0); // a dumbbell exercise
        let mut dumbbell = exercise(category, 1);
        dumbbell.exercise_name = Some(name);
        dumbbell.sets[0].weight_kg = Some(20.0);
        let s = session(vec![dumbbell]);

        let kg = s
            .focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
            .current
            .unwrap();
        assert_eq!(kg.display_weight, Some(20.0));
        assert_eq!(kg.weight_step, 2.0);
        assert_eq!(kg.weight_up_kg, 22.0);
        assert_eq!(kg.weight_down_kg, 18.0);

        let lb = s
            .focus_state(WeightUnit::Pound, &EquipmentSetup::default())
            .current
            .unwrap();
        assert_eq!(lb.display_weight, Some(44.1));
        assert_eq!(lb.weight_step, 5.0);
        assert_eq!(display_weight(lb.weight_up_kg, WeightUnit::Pound), 49.1);
        assert_eq!(display_weight(lb.weight_down_kg, WeightUnit::Pound), 39.1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_set_in_hand_lists_the_muscles_it_works_and_cardio_lists_none() {
        let worked = |category| {
            session(vec![exercise(category, 1)])
                .focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
                .current
                .unwrap()
                .muscles
                .into_iter()
                .map(|m| (m.slug, m.intensity))
                .collect::<Vec<_>>()
        };
        let bench: Vec<(String, u8)> = [("chest", 2), ("triceps", 2), ("deltoids", 1)]
            .map(|(slug, intensity)| (slug.to_string(), intensity))
            .to_vec();
        assert_eq!(worked(0), bench);
        assert_eq!(worked(2), Vec::new());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unset_weight_steps_up_from_zero() {
        let mut bare = exercise(0, 1);
        bare.exercise_name = Some(0);
        bare.sets[0].weight_kg = None;
        let focus = session(vec![bare])
            .focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
            .current
            .unwrap();
        assert_eq!(focus.display_weight, None);
        assert_eq!(focus.weight_down_kg, 0.0);
        assert_eq!(focus.weight_up_kg, 2.0);
    }

    #[test]
    fn a_set_to_do_names_its_place_and_the_exercises_either_side() {
        let mut s = session(vec![exercise(0, 3), exercise(7, 2), exercise(23, 2)]);
        s.complete_set(0, 0, None, NOW).unwrap();
        s.complete_set(0, 1, None, NOW + 60).unwrap();
        s.complete_set(0, 2, None, NOW + 120).unwrap();
        s.end_rest(NOW + 150);
        let focus = s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default());
        assert_eq!(focus.phase, FocusPhase::Set);
        let current = focus.current.unwrap();
        assert_eq!(
            (
                current.exercise_category,
                current.set_number,
                current.set_count
            ),
            (7, 1, 2)
        );
        let previous = focus.previous.unwrap();
        assert_eq!(
            (
                previous.exercise_category,
                previous.sets_done,
                previous.set_count
            ),
            (0, 3, 3)
        );
        assert_eq!(focus.next.unwrap().exercise_category, 23);
        assert_eq!(focus.rest_ends_at, None);
    }

    #[test]
    fn a_rest_carries_the_next_set_and_the_moment_it_ends() {
        let mut s = session(vec![exercise(0, 2), exercise(7, 1)]);
        s.set_exercise_rest(0, Some(90)).unwrap();
        s.complete_set(0, 0, None, NOW + 5).unwrap();
        let focus = s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default());
        assert_eq!(focus.phase, FocusPhase::Rest);
        assert_eq!(focus.started_at, Some(NOW));
        assert_eq!(focus.current.unwrap().set_number, 2);
        assert_eq!(focus.rest_started_at, Some(NOW + 5));
        assert_eq!(focus.rest_secs, Some(90));
        assert_eq!(focus.rest_ends_at, Some(NOW + 95));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn adjusting_a_running_rest_moves_its_end_and_leaves_the_planned_rest() {
        let mut s = session(vec![exercise(0, 3)]);
        s.set_exercise_rest(0, Some(90)).unwrap();
        s.complete_set(0, 0, None, NOW).unwrap();

        s.adjust_rest(1);
        let focus = s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default());
        assert_eq!(focus.rest_secs, Some(105));
        assert_eq!(focus.rest_ends_at, Some(NOW + 105));
        assert_eq!(focus.rest_started_at, Some(NOW));
        assert_eq!(s.rest_secs_after(0), Some(90));

        s.adjust_rest(-1);
        s.adjust_rest(-1);
        assert_eq!(
            s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
                .rest_ends_at,
            Some(NOW + 75)
        );

        s.end_rest(NOW + 40);
        assert_eq!(s.rest_target_secs, None);
        assert_eq!(s.rests[0].duration_secs, Some(40.0));
        s.complete_set(0, 1, None, NOW + 100).unwrap();
        assert_eq!(
            s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
                .rest_ends_at,
            Some(NOW + 190)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_rest_never_steps_below_the_floor() {
        let mut s = session(vec![exercise(0, 2)]);
        s.set_exercise_rest(0, Some(20)).unwrap();
        s.complete_set(0, 0, None, NOW).unwrap();
        s.adjust_rest(-1);
        s.adjust_rest(-1);
        assert_eq!(
            s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
                .rest_secs,
            Some(15)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn adjusting_with_no_timed_rest_running_does_nothing() {
        let mut idle = session(vec![exercise(0, 2)]);
        idle.set_exercise_rest(0, Some(90)).unwrap();
        idle.adjust_rest(1);
        assert_eq!(idle.rest_target_secs, None);

        let mut open_ended = session(vec![exercise(0, 2)]);
        open_ended.set_exercise_rest(0, Some(0)).unwrap();
        open_ended.complete_set(0, 0, None, NOW).unwrap();
        open_ended.start_rest(NOW);
        open_ended.adjust_rest(1);
        assert_eq!(open_ended.rest_target_secs, None);

        let mut finished = session(vec![exercise(0, 1)]);
        finished.set_exercise_rest(0, Some(90)).unwrap();
        finished.complete_set(0, 0, None, NOW).unwrap();
        finished.start_rest(NOW);
        finished.adjust_rest(1);
        assert_eq!(finished.rest_target_secs, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_rest_started_by_hand_or_taken_back_keeps_no_stale_target() {
        let mut s = session(vec![exercise(0, 3)]);
        s.set_exercise_rest(0, Some(90)).unwrap();
        s.complete_set(0, 0, None, NOW).unwrap();
        s.adjust_rest(1);
        s.reopen_set(0, 0).unwrap();
        assert_eq!(s.rest_target_secs, None);

        s.complete_set(0, 0, None, NOW).unwrap();
        s.end_rest(NOW + 1);
        s.start_rest(NOW + 2);
        s.adjust_rest(1);
        assert_eq!(
            s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
                .rest_ends_at,
            Some(NOW + 2 + 105)
        );
    }

    #[test]
    fn a_rest_after_a_grouped_exercise_takes_the_groups_length() {
        let mut s = session(vec![exercise(0, 1), exercise(7, 1), exercise(23, 1)]);
        s.set_exercise_rest(1, Some(30)).unwrap();
        s.group_exercises(1, 0).unwrap();
        let group = s.exercises[0].group_no.unwrap();
        s.set_group_rest(group, Some(150)).unwrap();
        s.complete_set(1, 0, None, NOW).unwrap();
        assert_eq!(
            s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
                .rest_ends_at,
            Some(NOW + 150)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_rest_set_to_off_has_no_end() {
        let mut s = session(vec![exercise(0, 2)]);
        s.set_exercise_rest(0, Some(0)).unwrap();
        s.complete_set(0, 0, None, NOW).unwrap();
        s.start_rest(NOW);
        let focus = s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default());
        assert_eq!(focus.phase, FocusPhase::Rest);
        assert_eq!(focus.rest_secs, None);
        assert_eq!(focus.rest_ends_at, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_session_with_no_set_left_is_finished() {
        let mut s = session(vec![exercise(0, 1)]);
        s.complete_set(0, 0, None, NOW).unwrap();
        s.start_rest(NOW);
        let focus = s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default());
        assert_eq!(focus.phase, FocusPhase::Finished);
        assert_eq!(focus.current, None);
        assert_eq!(focus.rest_ends_at, None);
        assert_eq!((focus.previous, focus.next), (None, None));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_workout_with_no_set_reads_empty_not_finished() {
        let blank = session(vec![]);
        assert_eq!(
            blank
                .focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
                .phase,
            FocusPhase::Empty
        );
        let setless = session(vec![exercise(0, 0)]);
        assert_eq!(
            setless
                .focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
                .phase,
            FocusPhase::Empty
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_first_exercise_has_no_previous_and_the_last_has_no_next() {
        let s = session(vec![exercise(0, 1)]);
        let focus = s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default());
        assert_eq!((focus.previous, focus.next), (None, None));
    }
}
