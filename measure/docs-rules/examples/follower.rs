// Worked examples of route guidance, printed from the owning follower.
use super::*;

#[test]
fn docs_rules() {
    let at = |e: f64, n: f64| GpsPoint::new(47.0 + n / 111_195.0, 7.0 + e / (111_195.0 * 47f64.to_radians().cos()));
    let mut line: Vec<GpsPoint> = (0..=50).map(|i| at(f64::from(i) * 10.0, 0.0)).collect();
    line.extend((1..=50).map(|i| at(500.0, f64::from(i) * 10.0)));
    let mut f = FollowerCore::build(&line).unwrap();
    let go = |f: &mut FollowerCore, e: f64, n: f64| { let p = at(e, n); f.advance(p.latitude, p.longitude) };
    let mut settled = None;
    for i in 0..=20 {
        let fix = go(&mut f, f64::from(i) * 10.0, 5.0);
        if settled.is_none() && fix.direction != FollowDirection::Undecided { settled = Some(i * 10); }
    }
    let fix = go(&mut f, 380.0, 0.0);
    println!("RULE|follow-turn|a 1 km route turning left at 500 m, ridden to 380 m|direction settled at {settled:?} m, remaining {:.0} m, next turn {:?}", fix.remaining_m, fix.next_turn);
    let mut off = None;
    for i in 1..=20 { if off.is_none() && go(&mut f, 380.0, -80.0).status == FollowStatus::OffRoute { off = Some(i); } }
    println!("RULE|follow-off|80 m from the line, fix after fix|off route at fix {off:?}");
    println!("RULE|follow-return|40 m then 25 m from the line|{:?}, {:?}", go(&mut f, 380.0, -40.0).status, go(&mut f, 380.0, -25.0).status);
}
