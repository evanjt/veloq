// Worked examples of plate loading, printed from the owning function.
use super::*;

#[test]
fn docs_rules() {
    let setup = EquipmentSetup {
        bars: vec![Bar { kind: BarKind::Barbell, weight_kg: 20.0, count: 1 }],
        plates: vec![PlateStock { weight_kg: 20.0, count: 2 }, PlateStock { weight_kg: 10.0, count: 4 }, PlateStock { weight_kg: 2.5, count: 2 }],
        fixed: Vec::new(),
    };
    for kg in [65.0, 62.0] {
        println!("RULE|plates|{kg} kg on a 20 kg bar, plates 2 x 20, 4 x 10, 2 x 2.5|{:?}", load(&setup, Equipment::Barbell, false, false, kg));
    }
}
