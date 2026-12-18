// Worked examples of the record rules, printed from the owning functions.
use super::*;

#[test]
fn docs_rules() {
    println!("RULE|record|300.00 s against 300.01, 300.005 and nothing|{}, {}, {}", is_personal_record(300.0, Some(300.01)), is_personal_record(300.0, Some(300.005)), is_personal_record(300.0, None));
    for (sport, d) in [("Ride", 10_500.0), ("Ride", 10_501.0), ("Hike", 11_000.0), ("Hike", 11_001.0)] {
        println!("RULE|route-band|{sport} of {d} m on a 10,000 m route|{}", within_route_distance_band(sport, d, Some(10_000.0)));
    }
    println!("RULE|coverage|a lap covering 90 % and 89 %|{}, {}", covers_enough_for_record(Some(0.9), 0.0, 1000.0), covers_enough_for_record(Some(0.89), 0.0, 1000.0));
    println!("RULE|percentile|slower than 3 of 4 others, then of 3 others|{:?}, {:?}", share_slower(3, 5), share_slower(3, 4));
    println!("RULE|podium|301 s among 300, 302, 303|{:?}", podium_place(301.0, &[300.0, 302.0, 303.0]));
}
