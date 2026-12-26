//! Strength reference data: the name an exercise is shown under and the muscle groups it
//! works, by exercise category with a table of named exercises that differ from theirs.

use super::catalogue::Region;
use crate::fit::FitExerciseSet;
use std::collections::HashMap;

/// Every muscle slug a strength set can credit, in a fixed order. It is the set of names the
/// translation bundle carries under `strength.muscles`, and each has a region.
pub const MUSCLES: &[&str] = &[
    "biceps",
    "triceps",
    "forearm",
    "deltoids",
    "trapezius",
    "chest",
    "upper-back",
    "lower-back",
    "abs",
    "obliques",
    "quadriceps",
    "hamstring",
    "gluteal",
    "calves",
    "adductors",
];

/// The region a muscle belongs to.
pub fn muscle_region(slug: &str) -> Option<Region> {
    match slug {
        "biceps" | "triceps" | "forearm" => Some(Region::Arms),
        "deltoids" | "trapezius" => Some(Region::Shoulders),
        "chest" => Some(Region::Chest),
        "upper-back" | "lower-back" => Some(Region::Back),
        "abs" | "obliques" => Some(Region::Core),
        "quadriceps" | "hamstring" | "gluteal" | "calves" | "adductors" => Some(Region::Legs),
        _ => None,
    }
}

/// The translation key of a muscle's name: `lower-back` is `strength.muscles.lowerBack`.
pub fn muscle_name_key(slug: &str) -> String {
    let mut key = String::from("strength.muscles.");
    let mut upper = false;
    for c in slug.chars() {
        if c == '-' {
            upper = true;
            continue;
        }
        key.push(if upper { c.to_ascii_uppercase() } else { c });
        upper = false;
    }
    key
}

/// Get a human-readable display name for a FIT exercise category and optional sub-type.
/// Category IDs follow FIT SDK Profile v21.133 ExerciseCategory enum.
/// A (category, name) pair the exercise catalogue holds is named exactly; any other pair
/// takes its category's name.
pub fn exercise_display_name(category: u16, subcategory: Option<u16>) -> String {
    if let Some(exact) =
        subcategory.and_then(|n| crate::strength::catalogue::display_name(category, n))
    {
        return exact;
    }
    match category {
        0 => "Bench Press".into(),
        1 => "Calf Raise".into(),
        2 => "Cardio".into(),
        3 => "Carry".into(),
        4 => "Chop".into(),
        5 => "Core".into(),
        6 => "Crunch".into(),
        7 => "Curl".into(),
        8 => "Deadlift".into(),
        9 => "Flye".into(),
        10 => "Hip Raise".into(),
        11 => "Hip Stability".into(),
        12 => "Hip Swing".into(),
        13 => "Hyperextension".into(),
        14 => "Lateral Raise".into(),
        15 => "Leg Curl".into(),
        16 => "Leg Raise".into(),
        17 => "Lunge".into(),
        18 => "Olympic Lift".into(),
        19 => "Plank".into(),
        20 => "Plyo".into(),
        21 => "Pull Up".into(),
        22 => "Push Up".into(),
        23 => "Row".into(),
        24 => "Shoulder Press".into(),
        25 => "Shoulder Stability".into(),
        26 => "Shrug".into(),
        27 => "Sit Up".into(),
        28 => "Squat".into(),
        29 => "Total Body".into(),
        30 => "Triceps Extension".into(),
        31 => "Warm Up".into(),
        32 => "Run".into(),
        0xFFFF | 0xFFFE => "Unknown Exercise".into(),
        other => format!("Exercise {}", other),
    }
}

type Muscles = (&'static [&'static str], &'static [&'static str]);

/// Muscle group with activation level.
#[derive(Debug, Clone)]
pub struct MuscleActivation {
    /// Slug matching react-native-body-highlighter format
    pub slug: String,
    /// 1 = secondary, 2 = primary
    pub intensity: u8,
}

/// Get muscle groups targeted by an exercise: its entry in `NAMED_MUSCLES` when it has one,
/// else its category's row. A pair above the movement categories reads as the movement pair
/// that shares its label first.
/// Returns slugs matching react-native-body-highlighter's data format.
///
/// Category IDs follow FIT SDK Profile v21.133 ExerciseCategory enum.
/// A slug added here needs its English name in `exerciseMuscleMap.ts`, which
/// the contract table in `nativeContracts.test.ts` checks.
pub fn exercise_muscle_groups(category: u16, name: Option<u16>) -> Vec<MuscleActivation> {
    let (category, name) = crate::strength::catalogue::canonical_pair(category, name);
    let (primary, secondary) = name
        .and_then(|n| crate::strength::catalogue::lookup(category, n))
        .and_then(|e| named_muscles(e.label_key))
        .unwrap_or_else(|| category_muscles(category));

    let mut groups = Vec::new();
    for slug in primary {
        groups.push(MuscleActivation {
            slug: slug.to_string(),
            intensity: 2,
        });
    }
    for slug in secondary {
        groups.push(MuscleActivation {
            slug: slug.to_string(),
            intensity: 1,
        });
    }
    groups
}

/// The muscles a category's exercises work, the default for a named one with no entry.
fn category_muscles(category: u16) -> Muscles {
    match category {
        0 => (&["chest", "triceps"], &["deltoids"]), // Bench Press
        1 => (&["calves"], &[]),                     // Calf Raise
        2 => (&[], &[]),                             // Cardio
        3 => (&["forearm", "trapezius"], &["abs", "obliques"]), // Carry
        4 => (&["obliques", "abs"], &["deltoids"]),  // Chop
        5 => (&["abs", "obliques"], &["lower-back"]), // Core
        6 => (&["abs"], &["obliques"]),              // Crunch
        7 => (&["biceps"], &["forearm"]),            // Curl
        8 => (
            &["hamstring", "gluteal", "lower-back"],
            &["trapezius", "forearm"],
        ), // Deadlift
        9 => (&["chest"], &["deltoids"]),            // Flye
        10 => (&["gluteal"], &["hamstring"]),        // Hip Raise
        11 => (&["gluteal"], &["adductors"]),        // Hip Stability
        12 => (&["gluteal", "hamstring"], &["abs"]), // Hip Swing
        13 => (&["lower-back"], &["gluteal", "hamstring"]), // Hyperextension
        14 => (&["deltoids"], &["trapezius"]),       // Lateral Raise
        15 => (&["hamstring"], &["calves"]),         // Leg Curl
        16 => (&["abs"], &["obliques"]),             // Leg Raise
        17 => (&["quadriceps", "gluteal"], &["hamstring", "calves"]), // Lunge
        18 => (
            &["quadriceps", "gluteal", "trapezius"],
            &["deltoids", "hamstring"],
        ), // Olympic Lift
        19 => (&["abs", "obliques"], &["lower-back"]), // Plank
        20 => (&["quadriceps", "calves"], &["hamstring", "gluteal"]), // Plyo
        21 => (&["upper-back", "biceps"], &["forearm", "deltoids"]), // Pull Up
        22 => (&["chest", "triceps"], &["deltoids", "abs"]), // Push Up
        23 => (&["upper-back", "biceps"], &["lower-back", "forearm"]), // Row
        24 => (&["deltoids", "triceps"], &["trapezius"]), // Shoulder Press
        25 => (&["deltoids"], &["trapezius"]),       // Shoulder Stability
        26 => (&["trapezius"], &[]),                 // Shrug
        27 => (&["abs"], &["obliques"]),             // Sit Up
        28 => (
            &["quadriceps", "gluteal"],
            &["hamstring", "calves", "lower-back"],
        ), // Squat
        29 => (&["quadriceps", "chest", "deltoids"], &["abs", "triceps"]), // Total Body
        30 => (&["triceps"], &[]),                   // Triceps Extension
        31 | 32 => (&[], &[]),                       // Warm Up / Run (no strength muscles)
        0xFFFF | 0xFFFE => (&[], &[]),               // Unknown / Invalid
        other => {
            log::debug!("[fit] Unknown exercise category {other}, no muscle mapping available");
            (&[], &[])
        }
    }
}

/// Named exercises whose muscles differ from their category's row, or whose category (the
/// equipment: banded, suspension, sandbag, sled) names no muscle. Each entry is the exercises
/// that share its primary and secondary muscles, by catalogue label. Exercises with no clear
/// target, such as around the world, sprint and agility, have none.
const NAMED_MUSCLES: &[(&[&str], &[&str], &[&str])] = &[
    (
        &[
            "barbell_reverse_wrist_curl",
            "barbell_wrist_curl",
            "behind_the_back_barbell_reverse_wrist_curl",
            "dumbbell_reverse_wrist_curl",
            "dumbbell_wrist_curl",
            "plate_pinch_curl",
            "reverse_grip_wrist_curl",
        ],
        &["forearm"],
        &[],
    ),
    (
        &[
            "swiss_ball_dumbbell_overhead_triceps_extension",
            "tricep_extension",
            "tricep_kickback",
            "triceps_extension_wheelchair",
            "tricep_press",
        ],
        &["triceps"],
        &[],
    ),
    (
        &[
            "kneeling_rear_flye",
            "single_arm_standing_cable_reverse_flye",
            "face_down_incline_reverse_flye",
            "incline_reverse_flye",
            "rear_delt_fly_wheelchair",
            "face_pull",
            "face_pull_with_external_rotation",
            "banded_face_pulls",
            "face_pull_wheelchair",
            "pull_apart",
            "pull_apart_wheelchair",
            "y_fly",
        ],
        &["deltoids", "upper-back"],
        &["trapezius"],
    ),
    (
        &["single_leg_decline_push_up", "push_ups"],
        &["chest", "triceps"],
        &["deltoids", "abs"],
    ),
    (
        &[
            "single_leg_hip_raise_with_knee_hold",
            "glute_bridge",
            "hip_extension",
            "donkey_kick",
        ],
        &["gluteal"],
        &["hamstring"],
    ),
    (
        &[
            "bar_muscle_up",
            "muscle_up",
            "ring_muscle_up",
            "weighted_ring_muscle_up",
            "rope_climb",
            "weighted_rope_climb",
        ],
        &["upper-back", "biceps"],
        &["deltoids", "forearm", "triceps"],
    ),
    (
        &["ring_dip", "weighted_ring_dip", "ring_dip_kipping", "dip"],
        &["chest", "triceps"],
        &["deltoids"],
    ),
    (
        &["suspended_row", "calorie_row"],
        &["upper-back", "biceps"],
        &["lower-back", "forearm"],
    ),
    (
        &[
            "ez_bar_pullover",
            "standing_cable_pullover",
            "swiss_ball_ez_bar_pullover",
            "lat_pullover",
        ],
        &["upper-back"],
        &["chest", "triceps"],
    ),
    (
        &["straight_arm_pulldown", "straight_arm_pull_down_wheelchair"],
        &["upper-back"],
        &["triceps"],
    ),
    (
        &[
            "lat_pull_down_with_row",
            "latpull",
            "pull_down_wheelchair",
            "power_pull",
        ],
        &["upper-back"],
        &["biceps", "lower-back"],
    ),
    (
        &["one_arm_one_leg_row"],
        &["upper-back", "lower-back"],
        &["gluteal", "biceps"],
    ),
    (
        &["one_arm_row_with_band"],
        &["upper-back", "biceps"],
        &["forearm"],
    ),
    (
        &[
            "overhead_lunge_with_medicine_ball",
            "rotational_lunge",
            "split",
        ],
        &["quadriceps", "gluteal"],
        &["hamstring", "deltoids"],
    ),
    (
        &[
            "plank_knee_tucks",
            "weighted_plank_knee_tucks",
            "knee_to_chest",
            "pike",
            "kneeling_crunch",
            "deadbug",
        ],
        &["abs"],
        &["obliques", "deltoids"],
    ),
    (
        &[
            "ghd_back_extensions",
            "weighted_ghd_back_extensions",
            "back_extension",
        ],
        &["lower-back"],
        &["gluteal", "hamstring"],
    ),
    (
        &[
            "inner_thigh_lift",
            "weighted_inner_thigh_lift",
            "sliding_hip_adduction",
            "weighted_sliding_hip_adduction",
            "standing_adduction",
            "weighted_standing_adduction",
            "inner_thigh_circles",
            "inner_thigh_side_lift",
            "leg_adduction",
        ],
        &["adductors"],
        &[],
    ),
    (
        &["barbell_upright_row", "dumbbell_upright_row", "upright_row"],
        &["deltoids", "trapezius"],
        &["biceps"],
    ),
    (
        &["weight_plate_front_raise", "dumbbell_front_raise"],
        &["deltoids"],
        &["chest"],
    ),
    (
        &["medicine_ball_overhead_throws"],
        &["abs", "deltoids"],
        &["obliques", "upper-back"],
    ),
    (
        &[
            "medicine_ball_side_throw",
            "medicine_ball_slam",
            "side_to_side_medicine_ball_throws",
        ],
        &["obliques", "abs"],
        &["deltoids", "upper-back"],
    ),
    (&["calf_raises"], &["calves"], &[]),
    (
        &["ab_twist", "side_curl_wheelchair"],
        &["obliques", "abs"],
        &[],
    ),
    (&["chest_press"], &["chest", "triceps"], &["deltoids"]),
    (
        &[
            "chest_fly",
            "fly",
            "chest_fly_incline_wheelchair",
            "chest_fly_decline_wheelchair",
        ],
        &["chest"],
        &["deltoids"],
    ),
    (
        &["curl", "curl_wheelchair", "overhead_curl_wheelchair"],
        &["biceps"],
        &["forearm"],
    ),
    (
        &["deadlift", "single_leg_deadlift"],
        &["hamstring", "gluteal"],
        &["lower-back", "trapezius", "forearm"],
    ),
    (
        &[
            "clam_shells",
            "fire_hydrant",
            "leg_abduction",
            "lateral_band_walks",
        ],
        &["gluteal"],
        &[],
    ),
    (
        &[
            "external_rotation",
            "external_rotation_at_90_degree_abduction",
            "shoulder_external_rotation",
            "internal_rotation",
            "wall_crawl_with_external_rotation",
            "shoulder_abduction",
            "side_raise",
            "lateral_raise",
            "lateral_raise_wheelchair",
        ],
        &["deltoids"],
        &["trapezius"],
    ),
    (&["shoulder_flexion_to_90_degrees"], &["deltoids"], &[]),
    (&["shoulder_extension"], &["upper-back"], &["deltoids"]),
    (
        &["hamstring_curls", "hamstring_curl"],
        &["hamstring"],
        &["calves"],
    ),
    (
        &["high_plank_leg_lifts", "reverse_plank"],
        &["abs", "gluteal"],
        &["obliques", "lower-back"],
    ),
    (&["leg_extension"], &["quadriceps"], &[]),
    (
        &["side_plank_leg_lifts", "hip_drop"],
        &["obliques"],
        &["gluteal"],
    ),
    (
        &["squat_to_press"],
        &["quadriceps", "gluteal", "deltoids"],
        &["hamstring", "triceps"],
    ),
    (
        &["overhead_press", "overhead_press_wheelchair"],
        &["deltoids", "triceps"],
        &["trapezius"],
    ),
    (
        &["reverse_mountain_climber", "rollout"],
        &["abs"],
        &["obliques", "quadriceps"],
    ),
    (
        &[
            "single_leg_squat",
            "back_squat",
            "front_squat",
            "bear_hug_squat",
        ],
        &["quadriceps", "gluteal"],
        &["hamstring", "calves", "lower-back"],
    ),
    (
        &["squat_jump"],
        &["quadriceps", "calves"],
        &["hamstring", "gluteal"],
    ),
    (
        &["bear_crawl_pull_through", "plank_pull_through"],
        &["abs", "obliques"],
        &["deltoids", "upper-back"],
    ),
    (
        &["front_carry"],
        &["forearm", "trapezius"],
        &["abs", "obliques"],
    ),
    (&["shouldering"], &["deltoids", "trapezius"], &["triceps"]),
    (
        &["shoveling"],
        &["lower-back", "gluteal"],
        &["hamstring", "deltoids"],
    ),
    (
        &["forward_drag", "backward_drag"],
        &["quadriceps", "gluteal"],
        &["hamstring", "calves"],
    ),
    (
        &["low_push", "push"],
        &["quadriceps", "gluteal"],
        &["calves", "chest", "deltoids"],
    ),
];

/// The muscles of a named exercise, by its catalogue label.
fn named_muscles(label: &str) -> Option<Muscles> {
    NAMED_MUSCLES
        .iter()
        .find(|(labels, _, _)| labels.contains(&label))
        .map(|&(_, primary, secondary)| (primary, secondary))
}

/// Aggregate muscle groups across multiple exercise sets.
/// For each muscle slug, keeps the highest intensity (primary wins over secondary).
pub fn aggregate_muscle_groups(sets: &[FitExerciseSet]) -> Vec<MuscleActivation> {
    let mut map: HashMap<String, u8> = HashMap::new();

    for set in sets {
        // Only count active sets (not rest/warmup)
        if set.set_type != crate::fit::STORED_ACTIVE {
            continue;
        }
        for activation in exercise_muscle_groups(set.exercise_category, set.exercise_name) {
            let entry = map.entry(activation.slug.clone()).or_insert(0);
            if activation.intensity > *entry {
                *entry = activation.intensity;
            }
        }
    }

    let mut result: Vec<MuscleActivation> = map
        .into_iter()
        .map(|(slug, intensity)| MuscleActivation { slug, intensity })
        .collect();
    result.sort_by(|a, b| b.intensity.cmp(&a.intensity).then(a.slug.cmp(&b.slug)));
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::strength::catalogue;

    fn pair(category: u16, label: &str) -> u16 {
        catalogue::all()
            .find(|e| e.category == category && e.label_key == label)
            .unwrap_or_else(|| panic!("no {label} in category {category}"))
            .name
    }

    fn of(category: u16, label: &str, intensity: u8) -> Vec<String> {
        exercise_muscle_groups(category, Some(pair(category, label)))
            .into_iter()
            .filter(|m| m.intensity == intensity)
            .map(|m| m.slug)
            .collect()
    }

    fn primary(category: u16, label: &str) -> Vec<String> {
        of(category, label, 2)
    }

    #[test]
    fn a_wrist_curl_works_the_forearm_and_not_the_biceps() {
        assert_eq!(primary(7, "dumbbell_wrist_curl"), ["forearm"]);
        assert!(of(7, "dumbbell_wrist_curl", 1).is_empty());
        assert_eq!(primary(7, "plate_pinch_curl"), ["forearm"]);
        assert_eq!(
            primary(7, "swiss_ball_dumbbell_overhead_triceps_extension"),
            ["triceps"]
        );
        assert_eq!(primary(7, "dumbbell_biceps_curl"), ["biceps"]);
    }

    #[test]
    fn named_exercises_override_the_row_of_their_category() {
        assert!(!primary(9, "incline_reverse_flye").contains(&"chest".into()));
        assert!(primary(9, "incline_reverse_flye").contains(&"upper-back".into()));
        assert!(primary(1, "single_leg_decline_push_up").contains(&"chest".into()));
        assert_eq!(primary(11, "standing_adduction"), ["adductors"]);
        assert!(primary(14, "suspended_row").contains(&"upper-back".into()));
        assert!(primary(14, "muscle_up").contains(&"biceps".into()));
        assert!(primary(23, "face_pull").contains(&"deltoids".into()));
        assert!(!primary(23, "face_pull").contains(&"biceps".into()));
        assert!(!of(21, "straight_arm_pulldown", 2).contains(&"biceps".into()));
    }

    #[test]
    fn an_exercise_under_the_equipment_categories_credits_its_muscles() {
        assert_eq!(primary(37, "leg_extension"), ["quadriceps"]);
        assert_eq!(primary(37, "latpull"), ["upper-back"]);
        assert!(primary(49, "chest_press").contains(&"chest".into()));
        assert!(primary(44, "front_squat").contains(&"quadriceps".into()));
        assert_eq!(primary(37, "lateral_raise"), ["deltoids"]);
        assert!(exercise_muscle_groups(43, Some(pair(43, "agility"))).is_empty());
    }

    #[test]
    fn a_pair_without_a_name_takes_its_category_row() {
        let slugs: Vec<_> = exercise_muscle_groups(7, None)
            .into_iter()
            .map(|m| m.slug)
            .collect();
        assert_eq!(slugs, ["biceps", "forearm"]);
    }

    #[test]
    fn every_named_entry_is_a_catalogue_label_with_known_muscles_and_listed_once() {
        let mut seen = std::collections::HashSet::new();
        for (labels, primary, secondary) in NAMED_MUSCLES {
            assert!(!primary.is_empty());
            for slug in primary.iter().chain(secondary.iter()) {
                assert!(MUSCLES.contains(slug), "{slug}");
            }
            for label in *labels {
                assert!(catalogue::all().any(|e| e.label_key == *label), "{label}");
                assert!(seen.insert(*label), "{label} listed twice");
            }
        }
    }

    #[test]
    fn no_banded_suspension_sandbag_or_sled_exercise_is_left_without_muscles_but_the_unaimed() {
        let unaimed = [
            "around_the_world",
            "around_the_world_wheelchair",
            "jumping_jack",
            "knee_drive_jump",
            "pendulum",
            "sprint",
        ];
        let bare: Vec<_> = catalogue::all()
            .filter(|e| [37, 44, 45, 49].contains(&e.category))
            .filter(|e| exercise_muscle_groups(e.category, Some(e.name)).is_empty())
            .map(|e| e.label_key)
            .filter(|l| !unaimed.contains(l))
            .collect();
        assert!(bare.is_empty(), "{bare:?}");
    }
}
