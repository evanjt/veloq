// Worked examples of the strength rules, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    let volume = |slug: &str, sets: f64| FfiMuscleVolume { slug: slug.into(), weighted_sets: sets, primary_sets: 0, secondary_sets: 0, total_reps: 0.0, volume_kg: Default::default(), shade: Default::default(), exercise_names: Default::default() };
    for (l, r) in [(10.0, 8.0), (13.5, 10.0), (20.0, 10.0), (6.0, 0.0), (2.0, 1.5), (3.0, 1.0)] {
        let p = &balance_pairs(&[volume("chest", l), volume("upper-back", r)])[1];
        println!("RULE|balance|chest {l}, upper back {r} weighted sets|{} at {:?}", p.status, p.ratio);
    }
    println!("RULE|shades|busiest muscle 14 weighted sets|ceilings {:?}, 6 sets is shade {}", diagram_shade_ceilings(14.0), diagram_shade(6.0, 14.0));
    println!("RULE|set-volume|80 kg for 8|{} kg", crate::strength::volume::set_volume_kg(Some(80.0), Some(8)));
}
