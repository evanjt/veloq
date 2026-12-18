// Worked examples of the one-rep max estimate, printed from the owning function.
use super::*;

#[test]
fn docs_rules() {
    let set = |kg: f64, reps: u16| crate::FfiExerciseSet { activity_id: String::new(), set_order: 0, exercise_category: 0, exercise_name: None, display_name: String::new(), set_type: 0, repetitions: Some(reps), weight_kg: Some(kg), duration_secs: None, start_time: None, recorded_display_name: None };
    for (kg, reps) in [(100.0, 1), (100.0, 5), (100.0, 10), (100.0, 11)] {
        println!("RULE|one-rep-max|{kg} kg for {reps}|{:?} kg", estimated_one_rep_max(&set(kg, reps)).map(|v| (v * 10.0).round() / 10.0));
    }
}
