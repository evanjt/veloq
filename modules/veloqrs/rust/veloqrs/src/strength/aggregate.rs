//! What a set of recorded strength sets adds up to: a session's groups and
//! totals, each muscle's volume and shade, the balance verdicts and the weekly
//! progressions. Pure over the sets handed in.

use crate::fit;
use crate::strength::muscles;
use crate::strength::volume::set_volume_kg;
use crate::{
    FfiExerciseContribution, FfiExerciseGroup, FfiExerciseSession, FfiExerciseSet,
    FfiMuscleGroupDetail, FfiMuscleVolume, FfiStrengthProgression, FfiStrengthSummary,
};
use std::collections::HashMap;

/// The one rule for what a session's active sets, exercise groups and totals
/// are. Rest, warmup and cooldown sets (`set_type != STORED_ACTIVE`) never count.
pub fn summarise_session(sets: Vec<FfiExerciseSet>) -> FfiExerciseSession {
    let mut groups: Vec<FfiExerciseGroup> = Vec::new();
    let mut names = std::collections::HashSet::new();
    let mut active_set_count = 0u32;
    let mut total_volume_kg = 0.0;
    let mut total_duration_secs = 0.0;

    for set in sets
        .iter()
        .filter(|s| s.set_type == crate::fit::STORED_ACTIVE)
    {
        active_set_count += 1;
        total_volume_kg += set_volume_kg(set.weight_kg, set.repetitions);
        total_duration_secs += set.duration_secs.unwrap_or(0.0);
        names.insert(set.display_name.clone());
        match groups.last_mut() {
            Some(g) if g.name == set.display_name => {
                add_to_group(g, set);
            }
            _ => groups.push(FfiExerciseGroup {
                name: set.display_name.clone(),
                exercise_category: set.exercise_category,
                sets: vec![set.clone()],
                best_set: set
                    .weight_kg
                    .filter(|weight| weight.is_finite())
                    .map(|_| set.clone()),
                rest_seconds: Vec::new(),
                has_reps: set.repetitions.is_some(),
                has_weight: set.weight_kg.is_some(),
                has_time: set.duration_secs.is_some(),
                best_set_stands_out: false,
            }),
        }
    }

    for group in &mut groups {
        group.best_set_stands_out = group.best_set.as_ref().is_some_and(|best| {
            group
                .sets
                .iter()
                .any(|s| s.weight_kg != best.weight_kg || s.repetitions != best.repetitions)
        });
    }

    FfiExerciseSession {
        sets,
        groups,
        active_set_count,
        exercise_count: names.len() as u32,
        total_volume_kg,
        total_duration_secs,
        phone_recorded: false,
    }
}

fn add_to_group(group: &mut FfiExerciseGroup, set: &FfiExerciseSet) {
    if let Some(previous) = group.sets.last()
        && let (Some(start), Some(next)) = (previous.start_time, set.start_time)
    {
        let end = start + previous.duration_secs.unwrap_or(0.0);
        if next >= end {
            group.rest_seconds.push(next - end);
        }
    }
    if let Some(weight) = set.weight_kg.filter(|weight| weight.is_finite()) {
        let best = group.best_set.as_ref();
        if best.is_none_or(|current| {
            weight > current.weight_kg.unwrap_or(0.0)
                || (weight == current.weight_kg.unwrap_or(0.0)
                    && set.repetitions.unwrap_or(0) > current.repetitions.unwrap_or(0))
        }) {
            group.best_set = Some(set.clone());
        }
    }
    group.has_reps |= set.repetitions.is_some();
    group.has_weight |= set.weight_kg.is_some();
    group.has_time |= set.duration_secs.is_some();
    group.sets.push(set.clone());
}

struct MuscleContribution {
    sets: f64,
    reps: f64,
    volume_kg: f64,
}

fn muscle_contribution(set: &fit::FitExerciseSet, intensity: u8) -> MuscleContribution {
    let share = match intensity {
        2 => 1.0,
        1 => 0.5,
        _ => 0.0,
    };
    MuscleContribution {
        sets: share,
        reps: f64::from(set.repetitions.unwrap_or(0)) * share,
        volume_kg: set_volume_kg(set.weight_kg, set.repetitions) * share,
    }
}

/// The number of shades the body diagram steps through, one per colour of
/// the strength ramp the front end draws them in.
pub const DIAGRAM_SHADES: u8 = 5;

/// A muscle's body-diagram shade: the first step of `diagram_shade_ceilings`
/// that covers its weighted sets. Every trained muscle is at least the
/// lightest shade, so none drawn disappears.
pub fn diagram_shade(weighted_sets: f64, max_weighted_sets: f64) -> u8 {
    if max_weighted_sets <= 0.0 || !weighted_sets.is_finite() {
        return 1;
    }
    let ceilings = diagram_shade_ceilings(max_weighted_sets);
    let step = ceilings
        .iter()
        .position(|&ceiling| weighted_sets <= ceiling)
        .unwrap_or(ceilings.len() - 1);
    step as u8 + 1
}

/// The most weighted sets each shade covers, lightest first. The ceilings are
/// `DIAGRAM_SHADES` multiples of one step, the smallest of 1, 2, 2.5 or 5
/// times a power of ten whose last ceiling reaches the maximum, so the key
/// reads in round numbers. A maximum that is zero, negative or not finite
/// covers no sets at any shade.
pub fn diagram_shade_ceilings(max_weighted_sets: f64) -> Vec<f64> {
    if !(max_weighted_sets.is_finite() && max_weighted_sets > 0.0) {
        return vec![0.0; usize::from(DIAGRAM_SHADES)];
    }
    let parts = f64::from(DIAGRAM_SHADES);
    let exponent = (max_weighted_sets / parts).log10().floor() as i32;
    let step = [exponent - 1, exponent, exponent + 1]
        .into_iter()
        .flat_map(|power| {
            [1.0, 2.0, 2.5, 5.0]
                .into_iter()
                .map(move |mantissa| mantissa * 10f64.powi(power))
        })
        .find(|step| step * parts >= max_weighted_sets * (1.0 - 1e-12))
        .unwrap_or(max_weighted_sets / parts);
    (1..=DIAGRAM_SHADES)
        .map(|k| (step * f64::from(k) * 1e6).round() / 1e6)
        .collect()
}

/// Aggregate a slice of (activity_id, exercise_set) into a strength summary.
/// It takes the rows rather than the engine, so the screen read aggregates
/// every window it was asked for under one lock.
pub fn aggregate_strength_sets(sets: &[(String, fit::FitExerciseSet)]) -> FfiStrengthSummary {
    struct MuscleAgg {
        primary_sets: u32,
        secondary_sets: u32,
        total_reps: f64,
        volume_kg: f64,
        exercise_names: std::collections::HashSet<String>,
    }

    let mut activity_ids = std::collections::HashSet::new();
    let mut total_active_sets: u32 = 0;
    let mut muscle_map: HashMap<String, MuscleAgg> = HashMap::new();

    for (activity_id, set) in sets {
        activity_ids.insert(activity_id.clone());
        total_active_sets += 1;

        let display_name = muscles::exercise_display_name(set.exercise_category, set.exercise_name);
        let muscles = muscles::exercise_muscle_groups(set.exercise_category);

        for muscle in &muscles {
            let agg = muscle_map.entry(muscle.slug.clone()).or_insert(MuscleAgg {
                primary_sets: 0,
                secondary_sets: 0,
                total_reps: 0.0,
                volume_kg: 0.0,
                exercise_names: std::collections::HashSet::new(),
            });

            agg.exercise_names.insert(display_name.clone());

            let contribution = muscle_contribution(set, muscle.intensity);
            if muscle.intensity == 2 {
                agg.primary_sets += 1;
            } else {
                agg.secondary_sets += 1;
            }
            agg.total_reps += contribution.reps;
            agg.volume_kg += contribution.volume_kg;
        }
    }

    let mut muscle_volumes: Vec<FfiMuscleVolume> = muscle_map
        .into_iter()
        .map(|(slug, agg)| {
            let weighted_sets = agg.primary_sets as f64 + agg.secondary_sets as f64 * 0.5;
            let mut names: Vec<String> = agg.exercise_names.into_iter().collect();
            names.sort();
            FfiMuscleVolume {
                slug,
                primary_sets: agg.primary_sets,
                secondary_sets: agg.secondary_sets,
                weighted_sets,
                total_reps: agg.total_reps,
                volume_kg: agg.volume_kg,
                exercise_names: names,
                shade: 1,
            }
        })
        .collect();

    // Ties go by slug, so two reads of one window rank it the same.
    muscle_volumes.sort_by(|a, b| {
        b.weighted_sets
            .total_cmp(&a.weighted_sets)
            .then_with(|| a.slug.cmp(&b.slug))
    });

    let max_weighted_sets = muscle_volumes.first().map_or(0.0, |m| m.weighted_sets);
    for muscle in &mut muscle_volumes {
        muscle.shade = diagram_shade(muscle.weighted_sets, max_weighted_sets);
    }

    let balance = balance_pairs(&muscle_volumes);

    FfiStrengthSummary {
        start_ts: 0.0,
        muscle_volumes,
        activity_count: activity_ids.len() as u32,
        total_sets: total_active_sets,
        balance,
        max_weighted_sets,
        shade_ceilings: diagram_shade_ceilings(max_weighted_sets),
        min_balance_weighted_sets: MIN_BALANCE_SIGNAL,
    }
}

/// How many sessions worked each muscle, primarily or secondarily: a session
/// counts once under a muscle however many of its sets reached it.
pub fn muscle_session_counts(sets: &[(String, fit::FitExerciseSet)]) -> HashMap<String, u32> {
    let mut sessions: HashMap<String, std::collections::HashSet<&str>> = HashMap::new();
    for (activity_id, set) in sets {
        for muscle in muscles::exercise_muscle_groups(set.exercise_category) {
            sessions
                .entry(muscle.slug)
                .or_default()
                .insert(activity_id.as_str());
        }
    }
    sessions
        .into_iter()
        .map(|(slug, ids)| (slug, ids.len() as u32))
        .collect()
}

/// Every muscle's exercises over one window, in one pass over the sets.
///
/// A set counts under each muscle its exercise reaches, primary or secondary,
/// and `is_primary` says whether any occurrence worked that muscle primarily.
pub fn exercises_by_muscle(
    sets: &[(String, fit::FitExerciseSet)],
) -> Vec<crate::FfiMuscleExercises> {
    struct ExAgg {
        total_sets: f64,
        total_reps: f64,
        volume_kg: f64,
        activity_ids: std::collections::HashSet<String>,
        has_primary: bool,
    }

    let mut by_muscle: std::collections::HashMap<String, std::collections::HashMap<u16, ExAgg>> =
        std::collections::HashMap::new();

    for (activity_id, set) in sets {
        for muscle in muscles::exercise_muscle_groups(set.exercise_category) {
            let agg = by_muscle
                .entry(muscle.slug.to_string())
                .or_default()
                .entry(set.exercise_category)
                .or_insert(ExAgg {
                    total_sets: 0.0,
                    total_reps: 0.0,
                    volume_kg: 0.0,
                    activity_ids: std::collections::HashSet::new(),
                    has_primary: false,
                });

            let contribution = muscle_contribution(set, muscle.intensity);
            agg.total_sets += contribution.sets;
            agg.total_reps += contribution.reps;
            agg.volume_kg += contribution.volume_kg;
            agg.activity_ids.insert(activity_id.clone());
            if muscle.intensity == 2 {
                agg.has_primary = true;
            }
        }
    }

    let mut muscles: Vec<crate::FfiMuscleExercises> = by_muscle
        .into_iter()
        .map(|(slug, exercise_map)| {
            let mut exercises: Vec<crate::FfiExerciseSummary> = exercise_map
                .into_iter()
                .map(|(category, agg)| {
                    let activity_count = agg.activity_ids.len() as u32;
                    crate::FfiExerciseSummary {
                        exercise_name: muscles::exercise_display_name(category, None),
                        exercise_category: category,
                        total_sets: agg.total_sets,
                        total_reps: agg.total_reps,
                        volume_kg: agg.volume_kg,
                        activity_count,
                        is_primary: agg.has_primary,
                    }
                })
                .collect();

            exercises.sort_by(|a, b| {
                b.activity_count
                    .cmp(&a.activity_count)
                    .then_with(|| b.total_sets.total_cmp(&a.total_sets))
            });

            crate::FfiMuscleExercises {
                muscle_slug: slug,
                exercises,
            }
        })
        .collect();

    // The order is the reader's own, by slug, so two reads of one library agree.
    muscles.sort_by(|a, b| a.muscle_slug.cmp(&b.muscle_slug));
    muscles
}

/// The strength tab's whole payload, out of the rows already read. The owed
/// count is a read of its own, so the caller sets it.
pub fn strength_screen_data(
    period_sets: &[(String, fit::FitExerciseSet)],
    weekly: Vec<FfiStrengthSummary>,
) -> crate::FfiStrengthScreenData {
    let progressions = strength_progressions_across(&weekly);
    crate::FfiStrengthScreenData {
        summary: aggregate_strength_sets(period_sets),
        exercises: exercises_by_muscle(period_sets),
        weekly,
        progressions,
        owed_count: 0,
    }
}

/// The opposing pairs the balance verdict is read over.
const BALANCE_PAIRS: [(&str, &str, &str); 3] = [
    ("quads_hamstrings", "quadriceps", "hamstring"),
    ("chest_back", "chest", "upper-back"),
    ("biceps_triceps", "biceps", "triceps"),
];

/// Below this many weighted sets across a pair there is nothing to judge: two
/// sets against one is the same ratio as twenty against ten and says far less.
const MIN_BALANCE_SIGNAL: f64 = 4.0;
/// Worth naming, not worth calling wrong.
const WATCH_RATIO: f64 = 1.35;
/// Twice the volume on one side of a pair.
const IMBALANCED_RATIO: f64 = 2.0;

/// Round to one decimal the way the reader did, so the two agree figure for
/// figure.
fn round_to_one(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// Rank every muscle in `monthly` over `weekly`, oldest week first.
///
/// The trailing two weeks against the leading two. Fewer than four weeks
/// overlaps the two halves rather than refusing, which is what the slices in
/// the reader did, and a muscle absent from a week counts as zero that week.
pub(crate) fn strength_progressions(
    monthly: &FfiStrengthSummary,
    weekly: &[FfiStrengthSummary],
) -> Vec<FfiStrengthProgression> {
    progressions_for(
        monthly.muscle_volumes.iter().map(|m| m.slug.as_str()),
        weekly,
    )
}

/// The same ranking for a caller that has no monthly window, which is the
/// volume screen: the muscles are whichever appear in any of the weeks, most
/// trained across them first. A muscle in no week at all is not a row, so the
/// screen never draws an empty chart for one.
pub(crate) fn strength_progressions_across(
    weekly: &[FfiStrengthSummary],
) -> Vec<FfiStrengthProgression> {
    let mut totals: Vec<(String, f64)> = Vec::new();
    for week in weekly {
        for muscle in &week.muscle_volumes {
            match totals.iter_mut().find(|(slug, _)| slug == &muscle.slug) {
                Some((_, total)) => *total += muscle.weighted_sets,
                None => totals.push((muscle.slug.clone(), muscle.weighted_sets)),
            }
        }
    }
    totals.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    progressions_for(totals.iter().map(|(slug, _)| slug.as_str()), weekly)
}

/// One progression per slug given, in the order given.
fn progressions_for<'a>(
    slugs: impl Iterator<Item = &'a str>,
    weekly: &[FfiStrengthSummary],
) -> Vec<FfiStrengthProgression> {
    slugs
        .map(|slug| {
            let weeks: Vec<f64> = weekly
                .iter()
                .map(|week| {
                    round_to_one(
                        week.muscle_volumes
                            .iter()
                            .find(|v| v.slug == slug)
                            .map(|v| v.weighted_sets)
                            .unwrap_or(0.0),
                    )
                })
                .collect();

            let half = |slice: &[f64]| slice.iter().sum::<f64>() / slice.len().max(1) as f64;
            let baseline_average = half(&weeks[..weeks.len().min(2)]);
            let recent_average = half(&weeks[weeks.len().saturating_sub(2)..]);

            let mut change_pct = None;
            let mut trend = "flat";
            if baseline_average > 0.0 {
                let change = (recent_average - baseline_average) / baseline_average * 100.0;
                change_pct = Some(round_to_one(change));
                if change >= 15.0 {
                    trend = "up";
                } else if change <= -15.0 {
                    trend = "down";
                }
            } else if recent_average > 0.0 {
                trend = "up";
            }

            let peak_weighted_sets = weeks.iter().fold(0.0_f64, |peak, week| peak.max(*week));
            let recent_average = round_to_one(recent_average);
            let baseline_average = round_to_one(baseline_average);
            // Over the figures the record reports, so the reading and the card
            // agree number for number.
            let signal_delta =
                crate::stats::signal::signal_delta(recent_average, baseline_average, &weeks);

            FfiStrengthProgression {
                muscle_slug: slug.to_string(),
                weekly_weighted_sets: weeks,
                recent_average,
                baseline_average,
                peak_weighted_sets,
                change_pct,
                trend: trend.to_string(),
                signal_delta,
            }
        })
        .collect()
}

/// The verdict for every pair, trained or not. A pair nobody trained is
/// reported as `insufficient` rather than omitted, so the screen draws the same
/// three rows whatever the month held.
fn balance_pairs(muscle_volumes: &[FfiMuscleVolume]) -> Vec<crate::FfiStrengthBalancePair> {
    let weighted = |slug: &str| -> f64 {
        muscle_volumes
            .iter()
            .find(|m| m.slug == slug)
            .map(|m| round_to_one(m.weighted_sets))
            .unwrap_or(0.0)
    };

    BALANCE_PAIRS
        .iter()
        .map(|(id, left_slug, right_slug)| {
            let left = weighted(left_slug);
            let right = weighted(right_slug);
            let total = left + right;
            let max_side = left.max(right);
            let min_side = left.min(right);

            let ratio = if min_side > 0.0 {
                Some(max_side / min_side)
            } else {
                None
            };

            let status = if total < MIN_BALANCE_SIGNAL {
                "insufficient"
            } else if min_side == 0.0 {
                "one-sided"
            } else if ratio.is_some_and(|r| r >= IMBALANCED_RATIO) {
                "imbalanced"
            } else if ratio.is_some_and(|r| r >= WATCH_RATIO) {
                "watch"
            } else {
                "balanced"
            };

            let dominant_slug = if left == right {
                None
            } else if left > right {
                Some((*left_slug).to_string())
            } else {
                Some((*right_slug).to_string())
            };

            crate::FfiStrengthBalancePair {
                id: (*id).to_string(),
                left_slug: (*left_slug).to_string(),
                right_slug: (*right_slug).to_string(),
                left_weighted_sets: left,
                right_weighted_sets: right,
                dominant_slug,
                ratio,
                status: status.to_string(),
            }
        })
        .collect()
}

/// Group active sets by exercise display name, resolve primary/secondary
/// role per exercise against `muscle_slug`, and return aggregated totals.
/// Skips warmup/cooldown/rest sets (`set_type != STORED_ACTIVE`). Primary role wins
/// over secondary when an exercise has multiple sets with differing roles.
pub(crate) fn aggregate_muscle_detail(
    muscle_slug: &str,
    sets: &[fit::FitExerciseSet],
) -> FfiMuscleGroupDetail {
    struct ExAgg {
        role: String, // "primary" | "secondary"
        sets: f64,
        reps: f64,
        volume_kg: f64,
    }

    let mut by_name: std::collections::BTreeMap<String, ExAgg> = std::collections::BTreeMap::new();

    for set in sets {
        if set.set_type != crate::fit::STORED_ACTIVE {
            continue;
        }
        let muscles = muscles::exercise_muscle_groups(set.exercise_category);
        let hit = muscles.iter().find(|m| m.slug == muscle_slug);
        let Some(muscle) = hit else { continue };

        let role = if muscle.intensity == 2 {
            "primary"
        } else {
            "secondary"
        };

        let name = muscles::exercise_display_name(set.exercise_category, set.exercise_name);
        let contribution = muscle_contribution(set, muscle.intensity);

        let entry = by_name.entry(name).or_insert(ExAgg {
            role: role.to_string(),
            sets: 0.0,
            reps: 0.0,
            volume_kg: 0.0,
        });
        entry.sets += contribution.sets;
        entry.reps += contribution.reps;
        entry.volume_kg += contribution.volume_kg;
        if role == "primary" {
            entry.role = "primary".to_string();
        }
    }

    let mut exercises: Vec<FfiExerciseContribution> = by_name
        .into_iter()
        .map(|(name, agg)| FfiExerciseContribution {
            name,
            role: agg.role,
            sets: agg.sets,
            reps: agg.reps,
            volume_kg: agg.volume_kg,
        })
        .collect();

    // Primary first, then by volume descending.
    exercises.sort_by(|a, b| match (a.role.as_str(), b.role.as_str()) {
        ("primary", "secondary") => std::cmp::Ordering::Less,
        ("secondary", "primary") => std::cmp::Ordering::Greater,
        _ => b
            .volume_kg
            .partial_cmp(&a.volume_kg)
            .unwrap_or(std::cmp::Ordering::Equal),
    });

    let total_sets: f64 = exercises.iter().map(|e| e.sets).sum();
    let total_reps: f64 = exercises.iter().map(|e| e.reps).sum();
    let total_volume_kg: f64 = exercises.iter().map(|e| e.volume_kg).sum();
    let primary_exercises = exercises.iter().filter(|e| e.role == "primary").count() as u32;
    let secondary_exercises = exercises.iter().filter(|e| e.role == "secondary").count() as u32;

    FfiMuscleGroupDetail {
        slug: muscle_slug.to_string(),
        exercises,
        total_sets,
        total_reps,
        volume_kg: total_volume_kg,
        primary_exercises,
        secondary_exercises,
    }
}

#[cfg(test)]
#[path = "tests/aggregate_shade.rs"]
mod shade_tests;

#[cfg(test)]
mod tests {
    use super::*;

    /// One set of an exercise in `category`, active rather than warmup.
    fn a_set(order: u32, category: u16) -> (String, fit::FitExerciseSet) {
        (
            "act-1".to_string(),
            fit::FitExerciseSet {
                set_order: order,
                exercise_category: category,
                exercise_name: None,
                set_type: 0,
                repetitions: Some(8),
                weight_kg: Some(40.0),
                duration_secs: None,
                start_time: None,
                corrected_from: None,
            },
        )
    }

    /// The same set, recorded against a second activity.
    fn other_activity(set: (String, fit::FitExerciseSet)) -> (String, fit::FitExerciseSet) {
        ("act-2".to_string(), set.1)
    }

    fn ffi_set(
        order: u32,
        name: &str,
        set_type: u8,
        reps: Option<u16>,
        kg: Option<f64>,
    ) -> FfiExerciseSet {
        FfiExerciseSet {
            activity_id: "act-1".to_string(),
            set_order: order,
            exercise_category: 0,
            exercise_name: None,
            display_name: name.to_string(),
            set_type,
            repetitions: reps,
            weight_kg: kg,
            duration_secs: Some(30.0),
            start_time: None,
            recorded_display_name: None,
        }
    }

    #[test]
    fn session_totals_skip_rest_sets_and_count_no_volume_for_a_set_without_reps() {
        let session = summarise_session(vec![
            ffi_set(0, "Squat", 2, Some(5), Some(20.0)),
            ffi_set(1, "Squat", 0, Some(10), Some(50.0)),
            ffi_set(2, "Squat", 1, None, None),
            ffi_set(3, "Squat", 0, None, Some(30.0)),
            ffi_set(4, "Press", 0, Some(8), None),
            ffi_set(5, "Squat", 0, Some(5), Some(60.0)),
        ]);
        assert_eq!(session.sets.len(), 6);
        assert_eq!(session.active_set_count, 4);
        assert_eq!(session.exercise_count, 2);
        assert_eq!(session.total_volume_kg, 500.0 + 0.0 + 0.0 + 300.0);
        assert_eq!(session.total_duration_secs, 120.0);
        let shape: Vec<(&str, usize)> = session
            .groups
            .iter()
            .map(|g| (g.name.as_str(), g.sets.len()))
            .collect();
        assert_eq!(shape, vec![("Squat", 2), ("Press", 1), ("Squat", 1)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_session_of_only_rest_sets_has_no_groups() {
        let session = summarise_session(vec![ffi_set(0, "Squat", 1, None, None)]);
        assert_eq!(session.active_set_count, 0);
        assert!(session.groups.is_empty());
        assert_eq!(session.total_volume_kg, 0.0);
    }

    fn for_muscle<'a>(
        by_muscle: &'a [crate::FfiMuscleExercises],
        slug: &str,
    ) -> &'a [crate::FfiExerciseSummary] {
        &by_muscle
            .iter()
            .find(|m| m.muscle_slug == slug)
            .expect("a muscle the sets reached is a row")
            .exercises
    }

    #[test]
    fn secondary_work_has_the_same_reps_and_volume_in_every_muscle_read() {
        let mut sets: Vec<_> = (0..3).map(|i| a_set(i, 0)).collect();
        for (_, set) in &mut sets {
            set.repetitions = Some(10);
            set.weight_kg = Some(60.0);
        }
        let summary = aggregate_strength_sets(&sets);
        let deltoids = summary
            .muscle_volumes
            .iter()
            .find(|m| m.slug == "deltoids")
            .unwrap();
        assert_eq!(deltoids.weighted_sets, 1.5);
        assert_eq!(deltoids.total_reps, 15.0);
        assert_eq!(deltoids.volume_kg, 900.0);

        let exercises = exercises_by_muscle(&sets);
        let exercise = &for_muscle(&exercises, "deltoids")[0];
        assert_eq!(exercise.total_sets, 1.5);
        assert_eq!(exercise.total_reps, 15.0);
        assert_eq!(exercise.volume_kg, 900.0);

        let detail_sets: Vec<_> = sets.into_iter().map(|(_, set)| set).collect();
        let detail = aggregate_muscle_detail("deltoids", &detail_sets);
        assert_eq!(detail.total_sets, 1.5);
        assert_eq!(detail.total_reps, 15.0);
        assert_eq!(detail.volume_kg, 900.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_without_reps_adds_no_volume() {
        let mut set = a_set(0, 0);
        set.1.repetitions = None;
        set.1.weight_kg = Some(60.0);
        let summary = aggregate_strength_sets(&[set.clone()]);
        let chest = summary
            .muscle_volumes
            .iter()
            .find(|m| m.slug == "chest")
            .unwrap();
        assert_eq!(chest.total_reps, 0.0);
        assert_eq!(chest.volume_kg, 0.0);
        assert_eq!(
            for_muscle(&exercises_by_muscle(&[set.clone()]), "chest")[0].volume_kg,
            0.0
        );
        assert_eq!(aggregate_muscle_detail("chest", &[set.1]).volume_kg, 0.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_without_reps_has_the_same_volume_in_the_session_and_the_muscle_reads() {
        let mut set = a_set(0, 0);
        set.1.repetitions = None;
        set.1.weight_kg = Some(40.0);
        let session = summarise_session(vec![ffi_set(0, "Carry", 0, None, Some(40.0))]);
        let summary = aggregate_strength_sets(&[set]);
        let chest = summary
            .muscle_volumes
            .iter()
            .find(|m| m.slug == "chest")
            .unwrap();
        assert_eq!(session.total_volume_kg, chest.volume_kg);
        assert_eq!(session.total_volume_kg, 0.0);
    }

    fn pair<'a>(summary: &'a FfiStrengthSummary, id: &str) -> &'a crate::FfiStrengthBalancePair {
        summary
            .balance
            .iter()
            .find(|p| p.id == id)
            .expect("every pair is reported, whether or not it was trained")
    }

    /// The verdict is what the screen reads, so it belongs beside the volumes
    /// it is a function of rather than being re-derived per mount.
    #[test]
    fn a_muscle_trained_far_more_than_its_opposite_reads_imbalanced() {
        // Curl is biceps primary; Triceps Extension (category 30) is triceps.
        let mut sets: Vec<_> = (0..8).map(|i| a_set(i, 7)).collect();
        sets.push(a_set(8, 30));

        let summary = aggregate_strength_sets(&sets);
        let arms = pair(&summary, "biceps_triceps");

        assert_eq!(arms.status, "imbalanced");
        assert_eq!(arms.dominant_slug.as_deref(), Some("biceps"));
        assert_eq!(arms.ratio, Some(8.0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pair_trained_on_one_side_alone_is_one_sided_and_carries_no_ratio() {
        let sets: Vec<_> = (0..6).map(|i| a_set(i, 7)).collect();

        let summary = aggregate_strength_sets(&sets);
        let arms = pair(&summary, "biceps_triceps");

        assert_eq!(arms.status, "one-sided");
        assert_eq!(arms.ratio, None, "a ratio against zero is not a number");
        assert_eq!(arms.dominant_slug.as_deref(), Some("biceps"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pair_with_too_few_sets_behind_it_says_so_rather_than_judging() {
        let sets = vec![a_set(0, 7), a_set(1, 30)];

        let summary = aggregate_strength_sets(&sets);

        assert_eq!(pair(&summary, "biceps_triceps").status, "insufficient");
        assert_eq!(
            pair(&summary, "quads_hamstrings").status,
            "insufficient",
            "a pair nobody trained is reported, not omitted"
        );
    }

    /// Scenario: a pair whose two sides total three weighted sets, then four.
    /// Expected behaviour: three is insufficient, four is judged, and the summary
    /// reports four as the total the verdict turned on, so the copy that quotes
    /// it cannot drift from the verdict.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_summary_reports_the_total_a_pair_must_reach_to_be_judged() {
        let three = aggregate_strength_sets(&[a_set(0, 7), a_set(1, 7), a_set(2, 30)]);
        assert_eq!(pair(&three, "biceps_triceps").status, "insufficient");

        let four = aggregate_strength_sets(&[a_set(0, 7), a_set(1, 7), a_set(2, 7), a_set(3, 30)]);
        assert_ne!(pair(&four, "biceps_triceps").status, "insufficient");
        assert_eq!(four.min_balance_weighted_sets, 4.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn two_sides_within_a_third_of_each_other_are_balanced() {
        let mut sets: Vec<_> = (0..4).map(|i| a_set(i, 7)).collect();
        sets.extend((4..8).map(|i| a_set(i, 30)));

        let summary = aggregate_strength_sets(&sets);
        let arms = pair(&summary, "biceps_triceps");

        assert_eq!(arms.status, "balanced");
        assert_eq!(
            arms.dominant_slug, None,
            "an even pair has no dominant side"
        );
    }

    fn volume(slug: &str, weighted_sets: f64) -> FfiMuscleVolume {
        FfiMuscleVolume {
            slug: slug.to_string(),
            primary_sets: 0,
            secondary_sets: 0,
            weighted_sets,
            total_reps: 0.0,
            volume_kg: 0.0,
            exercise_names: Vec::new(),
            shade: 1,
        }
    }

    fn summary(volumes: Vec<FfiMuscleVolume>) -> FfiStrengthSummary {
        FfiStrengthSummary {
            start_ts: 0.0,
            max_weighted_sets: volumes.first().map_or(0.0, |m| m.weighted_sets),
            shade_ceilings: diagram_shade_ceilings(
                volumes.first().map_or(0.0, |m| m.weighted_sets),
            ),
            balance: balance_pairs(&volumes),
            min_balance_weighted_sets: MIN_BALANCE_SIGNAL,
            muscle_volumes: volumes,
            activity_count: 1,
            total_sets: 1,
        }
    }

    fn progression_for<'a>(
        progressions: &'a [FfiStrengthProgression],
        slug: &str,
    ) -> &'a FfiStrengthProgression {
        progressions
            .iter()
            .find(|p| p.muscle_slug == slug)
            .unwrap_or_else(|| panic!("no progression for {slug}"))
    }

    /// Scenario: the four trailing weeks of one muscle, rising.
    /// Expected behaviour: the same figures `buildStrengthProgression` returned
    /// in TypeScript, which rounds each week to one decimal before averaging.
    #[test]
    fn test_progression_ranks_the_trailing_pair_against_the_leading_pair() {
        let weekly = vec![
            summary(vec![volume("biceps", 2.0)]),
            summary(vec![volume("biceps", 3.0)]),
            summary(vec![volume("biceps", 5.0)]),
            summary(vec![volume("biceps", 6.0)]),
        ];
        let monthly = summary(vec![volume("biceps", 16.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let biceps = progression_for(&progressions, "biceps");

        assert_eq!(biceps.weekly_weighted_sets, vec![2.0, 3.0, 5.0, 6.0]);
        assert_eq!(biceps.baseline_average, 2.5);
        assert_eq!(biceps.recent_average, 5.5);
        assert_eq!(biceps.peak_weighted_sets, 6.0);
        assert_eq!(biceps.change_pct, Some(120.0));
        assert_eq!(biceps.trend, "up");
    }

    /// A week the muscle was not trained at all is a zero in the series, not a
    /// gap: the TypeScript built the points from the monthly muscle list.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_muscle_missing_from_a_week_counts_as_zero_that_week() {
        let weekly = vec![
            summary(vec![volume("chest", 4.0)]),
            summary(vec![volume("chest", 4.0)]),
            summary(Vec::new()),
            summary(vec![volume("chest", 1.0)]),
        ];
        let monthly = summary(vec![volume("chest", 9.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let chest = progression_for(&progressions, "chest");

        assert_eq!(chest.weekly_weighted_sets, vec![4.0, 4.0, 0.0, 1.0]);
        assert_eq!(chest.baseline_average, 4.0);
        assert_eq!(chest.recent_average, 0.5);
        assert_eq!(chest.change_pct, Some(-87.5));
        assert_eq!(chest.trend, "down");
    }

    /// A baseline of zero has no percentage to report, and any recent volume
    /// at all is a rise rather than a flat month.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_zero_baseline_reports_no_change_pct_and_still_rises() {
        let weekly = vec![
            summary(Vec::new()),
            summary(Vec::new()),
            summary(vec![volume("triceps", 2.0)]),
            summary(vec![volume("triceps", 3.0)]),
        ];
        let monthly = summary(vec![volume("triceps", 5.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let triceps = progression_for(&progressions, "triceps");

        assert_eq!(triceps.baseline_average, 0.0);
        assert_eq!(triceps.change_pct, None);
        assert_eq!(triceps.trend, "up");
    }

    /// A zero baseline with nothing recent either is flat, not a rise.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_month_with_no_volume_at_all_is_flat() {
        let weekly = vec![summary(Vec::new()), summary(Vec::new())];
        let monthly = summary(vec![volume("calves", 0.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let calves = progression_for(&progressions, "calves");

        assert_eq!(calves.change_pct, None);
        assert_eq!(calves.trend, "flat");
    }

    /// Fewer than four weeks overlaps the two halves, which is what the
    /// TypeScript slices did, so the averages are equal rather than absent.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_single_week_compares_against_itself() {
        let weekly = vec![summary(vec![volume("hamstring", 3.0)])];
        let monthly = summary(vec![volume("hamstring", 3.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let hamstring = progression_for(&progressions, "hamstring");

        assert_eq!(hamstring.weekly_weighted_sets, vec![3.0]);
        assert_eq!(hamstring.baseline_average, 3.0);
        assert_eq!(hamstring.recent_average, 3.0);
        assert_eq!(hamstring.change_pct, Some(0.0));
        assert_eq!(hamstring.trend, "flat");
    }

    /// The rounding order is part of the contract: each week is rounded to one
    /// decimal before the averages, so rounding after would disagree.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_each_week_is_rounded_before_the_averages() {
        let weekly = vec![
            summary(vec![volume("quadriceps", 1.25)]),
            summary(vec![volume("quadriceps", 1.25)]),
            summary(vec![volume("quadriceps", 2.0)]),
            summary(vec![volume("quadriceps", 2.0)]),
        ];
        let monthly = summary(vec![volume("quadriceps", 6.5)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let quads = progression_for(&progressions, "quadriceps");

        assert_eq!(quads.weekly_weighted_sets, vec![1.3, 1.3, 2.0, 2.0]);
        assert_eq!(quads.baseline_average, 1.3);
        assert_eq!(quads.recent_average, 2.0);
    }

    /// Scenario: the HRV and efficiency insights take their distance from
    /// `crate::stats::signal::signal_delta`, and strength progression computed its own
    /// copy in TypeScript, so a change to the rule moved two categories and not
    /// the third.
    ///
    /// Expected behaviour: the progression carries the engine's reading, taken
    /// over the rounded weeks and the rounded averages it already reports.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_progression_carries_the_engine_signal_delta() {
        let weekly = vec![
            summary(vec![volume("biceps", 2.0)]),
            summary(vec![volume("biceps", 3.0)]),
            summary(vec![volume("biceps", 5.0)]),
            summary(vec![volume("biceps", 6.0)]),
        ];
        let monthly = summary(vec![volume("biceps", 16.0)]);

        let progressions = strength_progressions(&monthly, &weekly);
        let biceps = progression_for(&progressions, "biceps");

        // Weeks 2, 3, 5, 6: mean 4, population variance 2.5, so the 3-set
        // rise from 2.5 to 5.5 is 3 / sqrt(2.5) deviations.
        let expected = 3.0 / 2.5_f64.sqrt();
        let delta = biceps
            .signal_delta
            .expect("a series with spread has a reading");
        assert!(
            (delta - expected).abs() < 1e-12,
            "{delta} against {expected}"
        );
        assert_eq!(
            biceps.signal_delta,
            crate::stats::signal::signal_delta(
                biceps.recent_average,
                biceps.baseline_average,
                &biceps.weekly_weighted_sets
            )
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_flat_or_single_week_series_carries_no_signal_delta() {
        let flat = vec![
            summary(vec![volume("chest", 4.0)]),
            summary(vec![volume("chest", 4.0)]),
            summary(vec![volume("chest", 4.0)]),
            summary(vec![volume("chest", 4.0)]),
        ];
        let progressions = strength_progressions(&summary(vec![volume("chest", 16.0)]), &flat);
        assert_eq!(progression_for(&progressions, "chest").signal_delta, None);

        let single = vec![summary(vec![volume("hamstring", 3.0)])];
        let progressions = strength_progressions(&summary(vec![volume("hamstring", 3.0)]), &single);
        assert_eq!(
            progression_for(&progressions, "hamstring").signal_delta,
            None
        );
    }

    /// The rounded weeks are the samples, so an unrounded week does not move
    /// the reading off the figures the card shows.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_the_signal_delta_reads_the_rounded_weeks() {
        let weekly = vec![
            summary(vec![volume("quadriceps", 1.25)]),
            summary(vec![volume("quadriceps", 1.25)]),
            summary(vec![volume("quadriceps", 2.0)]),
            summary(vec![volume("quadriceps", 2.04)]),
        ];
        let progressions =
            strength_progressions(&summary(vec![volume("quadriceps", 6.5)]), &weekly);
        let quads = progression_for(&progressions, "quadriceps");

        assert_eq!(
            quads.signal_delta,
            crate::stats::signal::signal_delta(2.0, 1.3, &[1.3, 1.3, 2.0, 2.0])
        );
    }

    /// One entry per muscle in the monthly aggregate, in its order, so the
    /// caller does not re-find anything.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_one_progression_per_muscle_in_the_monthly_order() {
        let weekly = vec![summary(vec![volume("chest", 2.0), volume("biceps", 1.0)])];
        let monthly = summary(vec![volume("chest", 2.0), volume("biceps", 1.0)]);

        let progressions = strength_progressions(&monthly, &weekly);

        let slugs: Vec<&str> = progressions
            .iter()
            .map(|p| p.muscle_slug.as_str())
            .collect();
        assert_eq!(slugs, vec!["chest", "biceps"]);
    }

    /// Scenario: the volume screen reads four trailing weeks and no monthly
    /// window, so the muscles to rank are whichever appear across the weeks.
    /// Expected behaviour: one progression per muscle seen in any week, most
    /// trained first, with the weeks it was absent from counted as zero.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_every_muscle_across_the_ranges_is_ranked() {
        let weekly = vec![
            summary(vec![volume("chest", 2.0)]),
            summary(vec![volume("chest", 3.0), volume("biceps", 1.0)]),
            summary(vec![volume("biceps", 4.0)]),
            summary(vec![volume("chest", 6.0), volume("biceps", 5.0)]),
        ];

        let progressions = strength_progressions_across(&weekly);

        let slugs: Vec<&str> = progressions
            .iter()
            .map(|p| p.muscle_slug.as_str())
            .collect();
        assert_eq!(slugs, vec!["chest", "biceps"]);

        let chest = progression_for(&progressions, "chest");
        assert_eq!(chest.weekly_weighted_sets, vec![2.0, 3.0, 0.0, 6.0]);
        assert_eq!(chest.baseline_average, 2.5);
        assert_eq!(chest.recent_average, 3.0);

        let biceps = progression_for(&progressions, "biceps");
        assert_eq!(biceps.weekly_weighted_sets, vec![0.0, 1.0, 4.0, 5.0]);
        assert_eq!(biceps.baseline_average, 0.5);
        assert_eq!(biceps.recent_average, 4.5);
        assert_eq!(biceps.trend, "up");
    }

    /// A muscle trained in no week at all is not a row: the screen would draw
    /// an empty chart for it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_ranges_with_no_sets_rank_nothing() {
        let progressions =
            strength_progressions_across(&[summary(Vec::new()), summary(Vec::new())]);
        assert!(progressions.is_empty());
    }

    /// The two entry points agree. Given a monthly window naming the same
    /// muscles, the union ranking is the monthly ranking, so the insights
    /// series and the volume screen never disagree about one muscle's trend.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_the_union_ranking_matches_the_monthly_ranking() {
        let weekly = vec![
            summary(vec![volume("chest", 1.0)]),
            summary(vec![volume("chest", 2.0)]),
            summary(vec![volume("chest", 5.0)]),
            summary(vec![volume("chest", 6.0)]),
        ];
        let monthly = summary(vec![volume("chest", 14.0)]);

        let from_monthly = strength_progressions(&monthly, &weekly);
        let across = strength_progressions_across(&weekly);

        assert_eq!(across.len(), from_monthly.len());
        assert_eq!(
            across[0].weekly_weighted_sets,
            from_monthly[0].weekly_weighted_sets
        );
        assert_eq!(across[0].change_pct, from_monthly[0].change_pct);
        assert_eq!(across[0].trend, from_monthly[0].trend);
    }

    /// Averages that differ by less than the threshold are flat, even when the
    /// weeks themselves move about. Under 15 per cent either way is noise.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_similar_averages_are_flat_not_a_trend() {
        let weekly = vec![
            summary(vec![volume("upper-back", 4.0)]),
            summary(vec![volume("upper-back", 5.0)]),
            summary(vec![volume("upper-back", 4.0)]),
            summary(vec![volume("upper-back", 5.0)]),
        ];

        let progressions = strength_progressions_across(&weekly);
        let back = progression_for(&progressions, "upper-back");

        assert_eq!(back.baseline_average, 4.5);
        assert_eq!(back.recent_average, 4.5);
        assert_eq!(back.change_pct, Some(0.0));
        assert_eq!(back.trend, "flat");
    }

    /// Scenario: the diagram is scrubbed across one muscle after another, and
    /// each muscle's exercise list was its own pass over the same sets.
    ///
    /// Expected behaviour: one pass answers for every muscle, and a set counts
    /// under each muscle its exercise reaches.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_every_muscle_s_exercises_come_out_of_one_pass() {
        // Curl is biceps primary and forearm secondary; Triceps Extension is
        // triceps, so no muscle here reads both exercises.
        let mut sets: Vec<_> = (0..3).map(|i| a_set(i, 7)).collect();
        sets.extend((3..5).map(|i| a_set(i, 30)));

        let by_muscle = exercises_by_muscle(&sets);

        let biceps = for_muscle(&by_muscle, "biceps");
        assert_eq!(biceps.len(), 1);
        assert_eq!(biceps[0].exercise_category, 7);
        assert_eq!(biceps[0].total_sets, 3.0);
        assert!(biceps[0].is_primary);

        let forearm = for_muscle(&by_muscle, "forearm");
        assert_eq!(forearm.len(), 1);
        assert_eq!(
            forearm[0].exercise_category, 7,
            "the curl works the forearm too, secondarily"
        );
        assert!(!forearm[0].is_primary);

        assert!(
            by_muscle.iter().all(|m| !m.exercises.is_empty()),
            "a muscle no set reached is not a row"
        );
    }

    /// The most frequent exercise reads first, and sets break a tie.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_a_muscle_s_exercises_read_most_frequent_first() {
        let mut sets = vec![a_set(0, 7)];
        sets.push(other_activity(a_set(1, 7)));
        sets.push(a_set(2, 21)); // Pull Up, biceps primary alongside the upper back

        let by_muscle = exercises_by_muscle(&sets);
        let biceps = for_muscle(&by_muscle, "biceps");

        assert_eq!(
            biceps
                .iter()
                .map(|e| e.exercise_category)
                .collect::<Vec<_>>(),
            vec![7, 21]
        );
        assert_eq!(biceps[0].activity_count, 2);
    }

    /// The screen reads once, so the four things it draws are four aggregates
    /// of the one set of rows rather than four trips through the engine.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_the_screen_read_carries_the_period_the_weeks_and_the_ranking() {
        let period: Vec<_> = (0..4).map(|i| a_set(i, 7)).collect();
        let weekly = vec![
            summary(vec![volume("biceps", 1.0)]),
            summary(vec![volume("biceps", 4.0)]),
        ];

        let data = strength_screen_data(&period, weekly);

        let direct = aggregate_strength_sets(&period);
        assert_eq!(
            data.summary
                .muscle_volumes
                .iter()
                .map(|m| (m.slug.as_str(), m.weighted_sets))
                .collect::<Vec<_>>(),
            direct
                .muscle_volumes
                .iter()
                .map(|m| (m.slug.as_str(), m.weighted_sets))
                .collect::<Vec<_>>()
        );
        assert_eq!(data.weekly.len(), 2);
        assert_eq!(
            progression_for(&data.progressions, "biceps").weekly_weighted_sets,
            vec![1.0, 4.0]
        );
        assert_eq!(for_muscle(&data.exercises, "biceps")[0].total_sets, 4.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pair_is_worth_watching_from_one_point_three_five_times_the_other_side() {
        let (_, left, right) = BALANCE_PAIRS[0];
        let status = |a: f64| {
            balance_pairs(&[volume(left, a), volume(right, 10.0)])[0]
                .status
                .clone()
        };
        assert_eq!(status(13.4), "balanced");
        assert_eq!(status(13.5), "watch");
    }
}
