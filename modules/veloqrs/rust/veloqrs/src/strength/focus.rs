//! What a live strength session shows on a screen that can only be read at a
//! glance: the focus view, and the notification that carries the rest
//! countdown and the next set while the phone is locked.
//!
//! One function reads the session and answers with a [`FocusState`]. The
//! screens draw it and keep none of it, so the focus view and the lock screen
//! cannot disagree about which set is next or when the rest ends. Times are
//! epoch seconds, the clock the session itself records in.

use crate::persistence::strength_sessions::{SessionSet, StrengthSession, projected_sets};
use crate::strength::aggregate::aggregate_strength_sets;
use crate::strength::catalogue::{self, Equipment};
use crate::strength::loading::{self, BarKind, EquipmentSetup, FixedKind, Loading};
use crate::strength::muscles::exercise_muscle_groups;
use crate::strength::watch_link::working_no;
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
    /// The working number, one-based and skipping warm-ups, so a screen says "set 2 of 3" as
    /// the set's own row does. A warm-up has no working number: it holds its place among the
    /// warm-ups and `warm_up` says to name it so.
    /// Unit: index.
    pub set_number: u32,
    /// The working sets of the exercise, warm-ups left out.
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
    /// Whether a next set still to do lies elsewhere than the one in hand.
    pub can_next_set: bool,
    /// Whether a set lies before the one in hand.
    pub can_previous_set: bool,
    /// Whether another exercise has a set still to do.
    pub can_next_exercise: bool,
    /// The effort of the sets done so far on each muscle, by the rule a saved session's
    /// summary uses. Empty before the first set is done.
    pub session_volumes: Vec<crate::FfiMuscleVolume>,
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
        set_number: working_no(&found.sets, set as usize).unwrap_or_else(|| {
            found.sets[..=set as usize]
                .iter()
                .filter(|s| s.warm_up)
                .count() as u32
        }),
        set_count: found.sets.iter().filter(|s| !s.warm_up).count() as u32,
        reps: row.reps,
        weight_kg: row.weight_kg,
        display_weight: row.weight_kg.map(|kg| display_weight(kg, unit)),
        weight_unit: unit,
        weight_step: step_sizes(equipment, unit).weight,
        weight_down_kg: step_weight_kg(current_kg, equipment, unit, -1),
        weight_up_kg: step_weight_kg(current_kg, equipment, unit, 1),
        duration_secs: row.duration_secs,
        warm_up: row.warm_up,
        muscles: exercise_muscle_groups(found.exercise_category, found.exercise_name)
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
        let can_next_set = position.is_some_and(|here| {
            self.position_after(here.0, here.1)
                .is_some_and(|next| next != here)
        });
        let can_previous_set =
            position.is_some_and(|here| self.position_before(here.0, here.1).is_some());
        let can_next_exercise = position.is_some_and(|(e, _)| {
            (0..self.exercises.len())
                .filter(|&other| other != e as usize)
                .any(|other| self.first_undone(other, 0).is_some())
        });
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
            can_next_set,
            can_previous_set,
            can_next_exercise,
            session_volumes: self.session_volumes(),
        }
    }

    fn session_volumes(&self) -> Vec<crate::FfiMuscleVolume> {
        let rows: Vec<(String, crate::fit::FitExerciseSet)> = projected_sets(self)
            .into_iter()
            .map(|set| (self.id.clone(), set))
            .collect();
        aggregate_strength_sets(&rows).muscle_volumes
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::strength_sessions::{SessionExercise, SessionKind};
    use crate::strength::live_edit::LiveEdit;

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
            paired_event_id: None,
            line_id: None,
            heart_rate: Vec::new(),
            notes: Vec::new(),
            next_set_key: 0,
        };
        session.settle_position();
        session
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

    fn position(s: &StrengthSession) -> (u32, u32) {
        (s.current_exercise.unwrap(), s.current_set.unwrap())
    }

    /// Scenario: three exercises of three sets, focus on the first set.
    /// Expected behaviour: next set and next exercise move the focus and mark nothing done,
    /// a tick carries on from where the focus is, and skipped sets come round last.
    #[test]
    fn moving_the_focus_skips_sets_and_a_tick_carries_on_from_there() {
        let mut s = session(vec![exercise(0, 3), exercise(7, 3), exercise(23, 3)]);
        s.apply(&LiveEdit::NextSet, NOW).unwrap();
        assert_eq!(position(&s), (0, 1));
        s.apply(&LiveEdit::NextExercise, NOW).unwrap();
        assert_eq!(position(&s), (1, 0));
        assert!(
            s.exercises
                .iter()
                .flat_map(|e| &e.sets)
                .all(|set| !set.done)
        );

        s.complete_set(1, 0, None, NOW + 10).unwrap();
        assert_eq!(position(&s), (1, 1));
        for (e, set) in [(1, 1), (1, 2), (2, 0), (2, 1), (2, 2)] {
            s.complete_set(e, set, None, NOW + 20).unwrap();
        }
        assert_eq!(position(&s), (0, 0));
        assert!(!s.exercises[0].sets[0].done);

        s.apply(
            &LiveEdit::Focus {
                exercise: 2,
                set: 2,
            },
            NOW + 30,
        )
        .unwrap();
        assert_eq!(position(&s), (2, 2));
        assert!(
            s.apply(
                &LiveEdit::Focus {
                    exercise: 3,
                    set: 0
                },
                NOW
            )
            .is_err()
        );
    }

    #[test]
    fn a_set_after_a_warm_up_is_numbered_as_its_row_numbers_it() {
        let mut lift = exercise(0, 4);
        lift.sets[0].warm_up = true;
        let mut s = session(vec![lift]);
        s.complete_set(0, 0, None, NOW).unwrap();
        let focus = s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default());
        let current = focus.current.unwrap();
        assert_eq!((current.set_number, current.set_count), (1, 3));
        assert!(!current.warm_up);
    }

    #[test]
    fn next_set_in_a_superset_walks_the_rounds_and_stays_while_sets_remain() {
        let mut s = session(vec![exercise(0, 3), exercise(7, 3), exercise(23, 2)]);
        s.group_exercises(1, 0).unwrap();
        s.apply(&LiveEdit::NextSet, NOW).unwrap();
        assert_eq!(position(&s), (1, 0));
        s.apply(&LiveEdit::NextSet, NOW).unwrap();
        assert_eq!(position(&s), (0, 1));

        let mut s = session(vec![exercise(0, 3), exercise(7, 3), exercise(23, 2)]);
        s.group_exercises(1, 0).unwrap();
        for set in 0..3 {
            s.complete_set(0, set, None, NOW).unwrap();
        }
        s.apply(
            &LiveEdit::Focus {
                exercise: 1,
                set: 0,
            },
            NOW,
        )
        .unwrap();
        assert!(
            s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
                .can_next_set
        );
        s.apply(&LiveEdit::NextSet, NOW).unwrap();
        assert_eq!(position(&s), (1, 1));

        let mut s = session(vec![exercise(0, 3), exercise(7, 3)]);
        s.group_exercises(1, 0).unwrap();
        s.apply(
            &LiveEdit::Focus {
                exercise: 1,
                set: 0,
            },
            NOW,
        )
        .unwrap();
        s.complete_set(1, 0, None, NOW).unwrap();
        assert_eq!(position(&s), (0, 0));
        s.complete_set(0, 0, None, NOW).unwrap();
        assert_eq!(position(&s), (0, 1));
    }

    #[test]
    fn next_exercise_wraps_and_a_running_rest_ends_without_a_set_starting() {
        let mut s = session(vec![exercise(0, 2), exercise(7, 2)]);
        s.complete_set(0, 0, None, NOW).unwrap();
        assert!(s.rest_started_at.is_some());
        s.apply(&LiveEdit::NextExercise, NOW + 5).unwrap();
        assert_eq!(position(&s), (1, 0));
        assert!(s.rest_started_at.is_none());
        assert_eq!(s.rests.len(), 1);
        s.apply(&LiveEdit::NextExercise, NOW + 6).unwrap();
        assert_eq!(position(&s), (0, 1));
    }

    #[test]
    fn the_focus_read_says_whether_there_is_anywhere_to_move_on_to() {
        let read =
            |s: &StrengthSession| s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default());
        let mut s = session(vec![exercise(0, 1)]);
        let alone = read(&s);
        assert!(!alone.can_next_set && !alone.can_next_exercise);

        let mut s2 = session(vec![exercise(0, 2), exercise(7, 1)]);
        let both = read(&s2);
        assert!(both.can_next_set && both.can_next_exercise);
        s2.complete_set(1, 0, None, NOW).unwrap();
        s2.complete_set(0, 0, None, NOW).unwrap();
        let last = read(&s2);
        assert!(!last.can_next_set && !last.can_next_exercise);
        s.complete_set(0, 0, None, NOW).unwrap();
    }

    fn focus_on(s: &mut StrengthSession, exercise: u32, set: u32) {
        s.apply(&LiveEdit::Focus { exercise, set }, NOW).unwrap();
    }

    /// Scenario: two exercises of two sets, the first set done, focus on (0,1).
    /// Expected behaviour: previous set steps back through done sets and into the
    /// exercise before, changes no done mark or value, stops at the first set.
    #[test]
    fn previous_set_goes_back_over_done_sets_and_stops_at_the_first() {
        let read =
            |s: &StrengthSession| s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default());
        let mut s = session(vec![exercise(0, 2), exercise(7, 2)]);
        s.complete_set(0, 0, Some(6), NOW).unwrap();
        focus_on(&mut s, 0, 1);
        assert!(read(&s).can_previous_set);
        s.apply(&LiveEdit::PreviousSet, NOW + 5).unwrap();
        assert_eq!(position(&s), (0, 0));
        assert!(s.exercises[0].sets[0].done);
        assert_eq!(s.exercises[0].sets[0].reps, Some(6));
        assert_eq!(s.exercises[0].sets[0].weight_kg, Some(40.0));

        assert!(!read(&s).can_previous_set);
        s.apply(&LiveEdit::PreviousSet, NOW + 6).unwrap();
        assert_eq!(position(&s), (0, 0));

        focus_on(&mut s, 1, 0);
        s.apply(&LiveEdit::PreviousSet, NOW + 7).unwrap();
        assert_eq!(position(&s), (0, 1));
    }

    #[test]
    fn previous_set_ends_a_running_rest_without_a_set_starting() {
        let mut s = session(vec![exercise(0, 3)]);
        s.complete_set(0, 0, None, NOW).unwrap();
        assert!(s.rest_started_at.is_some());
        s.apply(&LiveEdit::PreviousSet, NOW + 20).unwrap();
        assert_eq!(position(&s), (0, 0));
        assert!(s.rest_started_at.is_none());
        assert!(s.exercises[0].sets[0].done);
    }

    /// Scenario: a superset of two exercises of two sets, then a lone exercise.
    /// Expected behaviour: going back retraces the rounds, A1 B1 A2 B2, and from
    /// the lone exercise into the last set of the round before.
    #[test]
    fn previous_set_goes_back_by_rounds_through_a_superset() {
        let mut s = session(vec![exercise(0, 2), exercise(7, 2), exercise(23, 1)]);
        s.group_exercises(1, 0).unwrap();
        focus_on(&mut s, 2, 0);
        for expected in [(1, 1), (0, 1), (1, 0), (0, 0), (0, 0)] {
            s.apply(&LiveEdit::PreviousSet, NOW).unwrap();
            assert_eq!(position(&s), expected);
        }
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

    fn chest_and_quads(focus: &FocusState) -> (Option<f64>, Option<f64>) {
        let volume = |slug: &str| {
            focus
                .session_volumes
                .iter()
                .find(|m| m.slug == slug)
                .map(|m| m.volume_kg)
        };
        (volume("chest"), volume("quadriceps"))
    }

    #[test]
    fn the_session_volumes_grow_with_each_done_set_by_the_saved_summary_rule() {
        let unit = WeightUnit::Kilogram;
        let setup = EquipmentSetup::default();
        let mut s = session(vec![exercise(0, 1), exercise(28, 1)]);
        assert!(s.focus_state(unit, &setup).session_volumes.is_empty());

        s.complete_set(0, 0, None, NOW).unwrap();
        let bench = s.focus_state(unit, &setup);
        let expected = crate::strength::aggregate::aggregate_strength_sets(&[(
            "live-1".to_string(),
            crate::fit::FitExerciseSet {
                set_order: 0,
                exercise_category: 0,
                exercise_name: Some(1),
                set_type: crate::fit::STORED_ACTIVE,
                repetitions: Some(8),
                weight_kg: Some(40.0),
                duration_secs: None,
                start_time: None,
                corrected_from: None,
                side: None,
            },
        )])
        .muscle_volumes;
        assert_eq!(bench.session_volumes, expected);
        assert_eq!(chest_and_quads(&bench), (Some(320.0), None));

        s.complete_set(1, 0, None, NOW + 60).unwrap();
        let both = s.focus_state(unit, &setup);
        assert_eq!(chest_and_quads(&both), (Some(320.0), Some(320.0)));

        s.reopen_set(0, 0).unwrap();
        let reopened = s.focus_state(unit, &setup);
        assert_eq!(chest_and_quads(&reopened), (None, Some(320.0)));
    }

    #[test]
    fn a_warm_up_set_adds_nothing_to_the_session_volumes() {
        let mut s = session(vec![exercise(0, 1)]);
        s.exercises[0].sets[0].warm_up = true;
        s.complete_set(0, 0, None, NOW).unwrap();
        assert!(
            s.focus_state(WeightUnit::Kilogram, &EquipmentSetup::default())
                .session_volumes
                .is_empty()
        );
    }
}
