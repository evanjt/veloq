// Worked examples of the fitness and fatigue fold, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    println!("RULE|weights|42 and 7 days|{:.5} and {:.5}", smoothing_weight(42), smoothing_weight(7));
    let conn = Connection::open_in_memory().unwrap();
    let model = crate::persistence::screens::FitnessDaysModel::read(&conn);
    let first = NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
    let one: HashMap<NaiveDate, Load> = [(first, Load { all: 100.0, fitness: 100.0 })].into();
    let days = series(&one, first, first + Duration::days(7), &model);
    println!("RULE|one-ride|load 100 on day 1 after nothing|day 1 fitness {:.2}, fatigue {:.2}; day 8 fitness {:.2}, fatigue {:.2}", days[0].1.fitness, days[0].1.fatigue, days[7].1.fitness, days[7].1.fatigue);
    let steady: HashMap<NaiveDate, Load> = (0..42).map(|d| (first + Duration::days(d), Load { all: 50.0, fitness: 50.0 })).collect();
    let days = series(&steady, first, first + Duration::days(41), &model);
    println!("RULE|six-weeks|load 50 every day for 42 days|fitness {:.1}, fatigue {:.1}, ramp {:.2}", days[41].1.fitness, days[41].1.fatigue, days[41].1.ramp_rate);
    let gym: HashMap<NaiveDate, Load> = [(first, Load { all: 100.0, fitness: 0.0 })].into();
    let days = series(&gym, first, first, &model);
    println!("RULE|strength-day|strength load 100 on day 1|fitness {:.2}, fatigue {:.2}", days[0].1.fitness, days[0].1.fatigue);
}
