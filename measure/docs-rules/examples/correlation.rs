// Worked examples of the section correlations, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    let day: Vec<Option<f64>> = (0..11).map(|i| Some(f64::from(i))).collect();
    let y: Vec<Option<f64>> = [0.0, 2.0, 1.0, 3.0, 5.0, 4.0, 6.0, 5.0, 8.0, 7.0, 9.0].map(Some).to_vec();
    let x: Vec<Option<f64>> = [1.0, 3.5, 1.0, 3.0, 5.5, 3.0, 6.5, 4.0, 9.0, 6.0, 9.5].map(Some).to_vec();
    println!("RULE|correlation-plain|11 pairs|{:?}", correlate(&x, &y, 11));
    println!("RULE|correlation-date-held|the same 11 pairs with the date held fixed|{:?}", correlate_controlled(&x, &y, &day, 11));
    println!("RULE|correlation-floor|10 pairs|{:?}", correlate(&x[..10], &y[..10], 11));
    println!("RULE|holm|p values 0.004, 0.03, 0.2 at 0.05|{:?}", holm(&[0.004, 0.03, 0.2], 0.05));
}
