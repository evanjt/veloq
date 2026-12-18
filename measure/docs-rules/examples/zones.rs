// Worked examples of the heart rate zones and one ride's effect, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    let i = activity_load_impact(Some(100.0), "Ride", (42, 7)).unwrap();
    println!("RULE|impact|one ride of load 100|fitness +{:.2}, fatigue +{:.2}, form {:.2}", i.fitness, i.fatigue, i.form);
    let i = activity_load_impact(Some(100.0), "WeightTraining", (42, 7)).unwrap();
    println!("RULE|impact-strength|one strength session of load 100|fitness +{:.2}, fatigue +{:.2}", i.fitness, i.fatigue);
    let bounds = hr_zone_bounds(&[], &[], None, 190.0);
    println!("RULE|hr-zones|default zones at max 190|{bounds:?}");
    for bpm in [113.0, 114.0, 115.0] {
        println!("RULE|hr-edge-screen|{bpm} bpm at max 190|zone {:?}", hr_zone_index(&bounds, bpm));
    }
    let body = r#"{"type":"Ride","icu_hr_zones":[114,133,152,171,190]}"#;
    let hr = vec![Some(114.0); 101];
    let times: Vec<u32> = (0..101).collect();
    let z = activity_hr_zones(Some(body), None, &[], None, Some(&hr), Some(&times)).unwrap();
    println!("RULE|hr-edge-chart|100 s at 114 bpm drawn from the stream|seconds by zone {:?}", z.iter().map(|b| b.seconds).collect::<Vec<_>>());
    for gap in [10u32, 11, 59, 60] {
        let z = activity_hr_zones(Some(body), None, &[], None, Some(&[Some(120.0), Some(120.0)]), Some(&[0, gap]));
        println!("RULE|hr-gap-chart|two readings {gap} s apart drawn from the stream|{:?} s counted", z.map(|z| z.iter().map(|b| b.seconds).sum::<f64>()));
    }
}
