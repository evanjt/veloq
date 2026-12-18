// Worked examples of the heatmap's colour steps, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    for (ink, z) in [(5u16, 13u8), (20, 13), (40, 13), (80, 13), (20, 17), (20, 5)] {
        let v = normalised_intensity(ink, exposure_for_zoom(z));
        println!("RULE|heatmap|ink {ink} at zoom {z}|intensity {v:.2}, step {} of {HEAT_STEPS}", heat_step(v));
    }
}
