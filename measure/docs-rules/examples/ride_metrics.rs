// Worked examples of the ride scoring rules, printed from the owning functions.
use super::*;

fn ride(seconds: usize, watts: impl Fn(usize) -> f64, hr: impl Fn(usize) -> f64) -> Samples {
    Samples {
        time: (0..seconds).map(|s| s as f64).collect(),
        watts: (0..seconds).map(|s| Some(watts(s))).collect(),
        heart_rate: (0..seconds).map(|s| Some(hr(s))).collect(),
        speed: Vec::new(),
    }
}

#[test]
fn docs_rules() {
    let judged = Judged {
        ftp: Some(250.0),
        threshold_hr: Some(165.0),
        max_hr: Some(190.0),
        resting_hr: Some(50.0),
        threshold_pace: Some(4.0),
        ..Judged::default()
    };
    let m = compute(&ride(3600, |s| if s < 1800 { 150.0 } else { 250.0 }, |_| 140.0), &judged);
    println!("RULE|np|1 h, 30 min at 150 W then 30 min at 250 W (mean 200 W), FTP 250|NP {:.1} W, intensity {:.3}, load {:.1}", m.normalised_power.unwrap(), m.intensity.unwrap(), m.training_load.unwrap());
    let m = compute(&ride(3600, |_| 250.0, |_| 140.0), &judged);
    println!("RULE|power-load|1 h at 250 W, FTP 250|load {:.1}", m.training_load.unwrap());
    let m = compute(&ride(29, |_| 250.0, |_| 140.0), &judged);
    println!("RULE|np-short|29 s at 250 W|NP {:?}, load basis {:?}", m.normalised_power, m.load_basis);
    let hr_only = |bpm: f64| Samples { watts: Vec::new(), ..ride(3600, |_| 0.0, |_| bpm) };
    for bpm in [120.0, 150.0, 165.0, 180.0] {
        let m = compute(&hr_only(bpm), &judged);
        println!("RULE|hr-load|1 h at {bpm} bpm, rest 50, max 190, threshold 165|load {:.1}, basis {:?}", m.training_load.unwrap(), m.load_basis.unwrap());
    }
    let run = Samples { time: (0..3600).map(f64::from).collect(), watts: Vec::new(), heart_rate: Vec::new(), speed: vec![Some(3.5); 3600] };
    let m = compute(&run, &judged);
    println!("RULE|pace-load|1 h at 3.5 m/s, threshold 4.0 m/s|load {:.1}, basis {:?}", m.training_load.unwrap(), m.load_basis.unwrap());
    let m = compute(&ride(3600, |_| 200.0, |s| if s < 1800 { 140.0 } else { 147.0 }), &judged);
    println!("RULE|ef-decoupling|1 h at 200 W, 140 bpm then 147 bpm|EF {:.3}, decoupling {:.2} %", m.efficiency_factor.unwrap(), m.decoupling.unwrap());
    for gap in [10.0, 11.0] {
        let s = Samples { time: vec![0.0, gap], watts: Vec::new(), heart_rate: vec![Some(120.0); 2], speed: Vec::new() };
        let m = compute(&s, &judged);
        println!("RULE|hold|two readings {gap} s apart|{} s counted", m.hr_zone_seconds.unwrap().iter().sum::<u32>());
    }
    let s = Samples { watts: Vec::new(), ..ride(100, |_| 0.0, |_| 114.0) };
    let m = compute(&s, &judged);
    println!("RULE|hr-edge-scorer|100 s at 114 bpm, max 190 (edges {:?})|seconds by zone {:?}", m.hr_zone_bpm.unwrap(), m.hr_zone_seconds.unwrap());
    let m = compute(&ride(100, |_| 225.0, |_| 100.0), &judged);
    println!("RULE|power-edge|100 s at 225 W, FTP 250 (90 %)|seconds by zone {:?}", m.power_zone_seconds.unwrap());
}
