//! The exercise picker's list: the catalogue narrowed by equipment, body region, muscle and a
//! typed query, ordered by what the athlete does, with when each was last done.
//!
//! Ordering: results of the search by match quality; among equal matches, the exercises that
//! usually follow the one just done, then the athlete's exercises by relevance, then the rest
//! of the catalogue in its own order.

use super::catalogue::{self, Equipment, Region};
use super::exercise_search::ExerciseSearch;
use crate::persistence::exercise_usage::{FollowingExercise, RankedExercise};
use std::collections::HashMap;

/// Added to the relevance of an exercise that usually follows the last one, so it outranks
/// every exercise ranked by use alone.
const FOLLOWER_BONUS: f64 = 1.0e9;

/// What the picker is narrowed by. Every filter that is set must hold.
#[derive(Debug, Clone, Default)]
pub struct PickerFilter {
    /// Any of these; empty allows every equipment.
    pub equipment: Vec<Equipment>,
    pub region: Option<Region>,
    /// A muscle slug the exercise works as a primary muscle.
    pub muscle: Option<String>,
    pub query: String,
}

/// One exercise in the list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PickerRow {
    pub category: u16,
    pub name: u16,
    pub label_key: &'static str,
    /// Whole days since the athlete last did it; `None` when never.
    pub last_done_days: Option<u32>,
    /// It has followed the exercise just done in the athlete's sessions.
    pub usually_next: bool,
}

/// An exercise's region: its own, else its category's.
fn region_of(e: &catalogue::Exercise) -> Option<Region> {
    e.region.or_else(|| catalogue::category_region(e.category))
}

fn works_muscle(category: u16, name: u16, slug: &str) -> bool {
    crate::strength::muscles::exercise_muscle_groups(category, Some(name))
        .iter()
        .any(|m| m.intensity == 2 && m.slug == slug)
}

/// The picker list. `ranked` is the athlete's exercises by relevance, `followers` those that
/// followed the exercise just done (empty outside a session).
pub fn pick(
    filter: &PickerFilter,
    search: &dyn Fn(&str, &HashMap<String, f64>) -> Vec<&'static str>,
    ranked: &[RankedExercise],
    followers: &[FollowingExercise],
) -> Vec<PickerRow> {
    let mut last_done: HashMap<&'static str, u32> = HashMap::new();
    let mut relevance: HashMap<String, f64> = HashMap::new();
    for used in ranked {
        let Some(exercise) = used.name.and_then(|n| catalogue::lookup(used.category, n)) else {
            continue;
        };
        last_done
            .entry(exercise.label_key)
            .and_modify(|d| *d = (*d).min(used.last_done_days))
            .or_insert(used.last_done_days);
        *relevance
            .entry(exercise.label_key.to_string())
            .or_insert(0.0) += used.relevance;
    }
    let mut next: HashMap<&'static str, bool> = HashMap::new();
    for follower in followers {
        let Some(exercise) = follower
            .name
            .and_then(|n| catalogue::lookup(follower.category, n))
        else {
            continue;
        };
        next.insert(exercise.label_key, true);
        *relevance
            .entry(exercise.label_key.to_string())
            .or_insert(0.0) += FOLLOWER_BONUS + f64::from(follower.times);
    }

    // One entry for each label: the movement pair, the one `catalogue` names.
    let mut by_key: HashMap<&'static str, catalogue::Exercise> = HashMap::new();
    for e in catalogue::all() {
        let rank =
            |x: &catalogue::Exercise| (x.category > catalogue::LAST_MOVEMENT_CATEGORY, x.category);
        by_key
            .entry(e.label_key)
            .and_modify(|held| {
                if rank(&e) < rank(held) {
                    *held = e;
                }
            })
            .or_insert(e);
    }
    // A muscle alone settles the list: its region is the body's label for it, and an exercise
    // that works the muscle may sit in another region.
    search(&filter.query, &relevance)
        .into_iter()
        .filter_map(|key| by_key.get(key))
        .filter(|e| {
            (filter.equipment.is_empty() || filter.equipment.contains(&e.equipment))
                && (filter.muscle.is_some()
                    || filter.region.is_none_or(|r| region_of(e) == Some(r)))
                && filter
                    .muscle
                    .as_deref()
                    .is_none_or(|m| works_muscle(e.category, e.name, m))
        })
        .map(|e| PickerRow {
            category: e.category,
            name: e.name,
            label_key: e.label_key,
            last_done_days: last_done.get(e.label_key).copied(),
            usually_next: next.contains_key(e.label_key),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::strength::muscles::{MUSCLES, muscle_region};

    const BARBELL_CURL: (u16, u16) = (7, 0);

    fn key_of(category: u16, name: u16) -> &'static str {
        catalogue::lookup(category, name).unwrap().label_key
    }

    fn used(category: u16, name: u16, days: u32, relevance: f64) -> RankedExercise {
        RankedExercise {
            category,
            name: Some(name),
            last_done_days: days,
            relevance,
            sessions: 1,
        }
    }

    fn run(
        filter: PickerFilter,
        ranked: &[RankedExercise],
        followers: &[FollowingExercise],
    ) -> Vec<PickerRow> {
        let search = ExerciseSearch::new(&HashMap::new());
        pick(
            &filter,
            &|query, relevance| search.search(query, relevance),
            ranked,
            followers,
        )
    }

    #[test]
    fn unfiltered_list_is_the_whole_catalogue_with_the_athletes_exercises_first() {
        let curl = catalogue::all().find(|e| e.category == 7).unwrap();
        let ranked = [used(curl.category, curl.name, 3, 2.0)];
        let rows = run(PickerFilter::default(), &ranked, &[]);
        let labels: std::collections::HashSet<_> = catalogue::all().map(|e| e.label_key).collect();
        assert_eq!(rows.len(), labels.len());
        assert_eq!(rows[0].label_key, curl.label_key);
        assert_eq!(rows[0].last_done_days, Some(3));
        assert!(rows[1..].iter().all(|r| r.last_done_days.is_none()));
    }

    fn row_for(rows: &[PickerRow], label: &str) -> Vec<(u16, u16)> {
        rows.iter()
            .filter(|r| r.label_key == label)
            .map(|r| (r.category, r.name))
            .collect()
    }

    #[test]
    fn an_unfiltered_pick_holds_no_label_twice() {
        let rows = run(PickerFilter::default(), &[], &[]);
        let mut seen = std::collections::HashSet::new();
        assert!(rows.iter().all(|r| seen.insert(r.label_key)));
    }

    #[test]
    fn a_label_shared_by_categories_is_one_row_at_its_movement_pair() {
        let rows = run(PickerFilter::default(), &[], &[]);
        assert_eq!(row_for(&rows, "squat"), vec![(28, 61)]);
        assert_eq!(row_for(&rows, "plank"), vec![(19, 43)]);
        assert!(rows.iter().all(|r| {
            r.category <= catalogue::LAST_MOVEMENT_CATEGORY
                || catalogue::canonical_of_label(r.label_key).unwrap().category == r.category
        }));
    }

    #[test]
    fn the_quadriceps_filter_includes_plain_squat() {
        let rows = run(
            PickerFilter {
                muscle: Some("quadriceps".into()),
                ..Default::default()
            },
            &[],
            &[],
        );
        assert_eq!(row_for(&rows, "squat"), vec![(28, 61)]);
    }

    #[test]
    fn last_done_collects_across_the_pairs_of_a_label() {
        let ranked = [used(49, 31, 4, 1.0), used(28, 61, 9, 1.0)];
        let rows = run(PickerFilter::default(), &ranked, &[]);
        let squat = rows.iter().find(|r| r.label_key == "squat").unwrap();
        assert_eq!(squat.last_done_days, Some(4));
        assert_eq!((squat.category, squat.name), (28, 61));
    }

    #[test]
    fn region_then_muscle_then_equipment_narrow_the_list() {
        let arms = run(
            PickerFilter {
                region: Some(Region::Arms),
                ..Default::default()
            },
            &[],
            &[],
        );
        let biceps = run(
            PickerFilter {
                region: Some(Region::Arms),
                muscle: Some("biceps".into()),
                ..Default::default()
            },
            &[],
            &[],
        );
        let dumbbell_biceps = run(
            PickerFilter {
                region: Some(Region::Arms),
                muscle: Some("biceps".into()),
                equipment: vec![Equipment::Dumbbell],
                ..Default::default()
            },
            &[],
            &[],
        );
        assert!(!dumbbell_biceps.is_empty());
        assert!(dumbbell_biceps.len() < biceps.len());
        assert!(biceps.len() < arms.len());
        let equipment_of = |r: &PickerRow| catalogue::lookup(r.category, r.name).unwrap().equipment;
        assert!(
            dumbbell_biceps
                .iter()
                .all(|r| equipment_of(r) == Equipment::Dumbbell)
        );
        assert!(
            biceps
                .iter()
                .all(|r| works_muscle(r.category, r.name, "biceps"))
        );
        assert!(arms.iter().all(|r| {
            region_of(&catalogue::lookup(r.category, r.name).unwrap()) == Some(Region::Arms)
        }));
    }

    #[test]
    fn several_equipment_chips_allow_any_of_them() {
        let both = run(
            PickerFilter {
                equipment: vec![Equipment::Dumbbell, Equipment::Barbell],
                ..Default::default()
            },
            &[],
            &[],
        );
        let barbell = run(
            PickerFilter {
                equipment: vec![Equipment::Barbell],
                ..Default::default()
            },
            &[],
            &[],
        );
        assert!(both.len() > barbell.len());
    }

    #[test]
    fn exercises_that_follow_the_last_one_lead_even_over_more_used_ones() {
        let (bc, bn) = BARBELL_CURL;
        let most_used = catalogue::all().find(|e| e.category == 0).unwrap();
        let ranked = [
            used(most_used.category, most_used.name, 1, 50.0),
            used(bc, bn, 9, 0.5),
        ];
        let followers = [FollowingExercise {
            category: bc,
            name: Some(bn),
            times: 4,
        }];
        let rows = run(PickerFilter::default(), &ranked, &followers);
        assert_eq!(rows[0].label_key, key_of(bc, bn));
        assert!(rows[0].usually_next);
        assert_eq!(rows[1].label_key, most_used.label_key);
        assert!(!rows[1].usually_next);
    }

    #[test]
    fn a_query_narrows_inside_the_other_filters() {
        let rows = run(
            PickerFilter {
                query: "curl".into(),
                muscle: Some("biceps".into()),
                ..Default::default()
            },
            &[],
            &[],
        );
        assert!(!rows.is_empty());
        assert!(rows.iter().all(|r| r.label_key.contains("curl")));
    }

    /// Every muscle some category works as a main one, held with its own region as the body
    /// sends it, lists every exercise that works it, whatever region that exercise sits in.
    #[test]
    fn a_muscle_lists_every_exercise_that_works_it_whatever_the_region() {
        for muscle in MUSCLES {
            let expected: std::collections::HashSet<_> = catalogue::all()
                .filter(|e| works_muscle(e.category, e.name, muscle))
                .map(|e| e.label_key)
                .collect();
            if expected.is_empty() {
                continue;
            }
            let rows = run(
                PickerFilter {
                    region: muscle_region(muscle),
                    muscle: Some((*muscle).into()),
                    ..Default::default()
                },
                &[],
                &[],
            );
            let listed: std::collections::HashSet<_> = rows.iter().map(|r| r.label_key).collect();
            assert_eq!(listed, expected, "{muscle}");
        }
        let forearm = run(
            PickerFilter {
                region: muscle_region("forearm"),
                muscle: Some("forearm".into()),
                ..Default::default()
            },
            &[],
            &[],
        );
        assert!(!forearm.is_empty());
        let lower_back = run(
            PickerFilter {
                region: muscle_region("lower-back"),
                muscle: Some("lower-back".into()),
                ..Default::default()
            },
            &[],
            &[],
        );
        assert!(lower_back.iter().any(|r| r.label_key.contains("deadlift")));
    }

    #[test]
    fn every_muscle_has_a_region() {
        assert!(MUSCLES.iter().all(|m| muscle_region(m).is_some()));
    }
}
