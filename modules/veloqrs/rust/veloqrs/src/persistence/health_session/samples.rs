//! A session's series joined second by second, and the activity the FIT writer takes from them.

use super::*;

fn finite(value: f64) -> Option<f64> {
    value.is_finite().then_some(value)
}

fn second_of(ms: i64) -> i64 {
    ms.div_euclid(1000)
}

impl HealthSession {
    /// Whether the session carries its series apart rather than joined.
    #[must_use]
    pub fn has_series(&self) -> bool {
        !(self.route.is_empty()
            && self.heart_rate.is_empty()
            && self.power.is_empty()
            && self.speed.is_empty()
            && self.cadence.is_empty()
            && self.distance.is_empty())
    }
}

fn at(by_second: &mut BTreeMap<i64, HealthSample>, ms: i64) -> &mut HealthSample {
    let second = second_of(ms);
    by_second.entry(second).or_insert_with(|| HealthSample {
        unix: second,
        ..HealthSample::default()
    })
}

fn by_start(readings: &[HealthReading]) -> Vec<&HealthReading> {
    let mut sorted: Vec<&HealthReading> = readings.iter().collect();
    sorted.sort_by_key(|r| r.start_ms);
    sorted
}

/// The session's series joined to one sample a second, in time order. A time
/// lands on the second it falls in (floor). A rate lands on the second its
/// reading starts, and the later reading wins a second; a distance reading is
/// an increment, so the running sum lands on the second it ends. A location
/// gives the position and altitude, and its speed only where no speed series
/// reading starts in that second. A value that is not finite is left out.
#[must_use]
pub fn join(session: &HealthSession) -> Vec<HealthSample> {
    let mut by_second: BTreeMap<i64, HealthSample> = BTreeMap::new();
    for r in by_start(&session.heart_rate) {
        if let Some(v) = finite(r.value) {
            at(&mut by_second, r.start_ms).heart_rate = Some(v);
        }
    }
    for r in by_start(&session.power) {
        if let Some(v) = finite(r.value) {
            at(&mut by_second, r.start_ms).power = Some(v);
        }
    }
    let mut covered_speed = BTreeSet::new();
    for r in by_start(&session.speed) {
        if let Some(v) = finite(r.value) {
            at(&mut by_second, r.start_ms).speed = Some(v);
            covered_speed.insert(second_of(r.start_ms));
        }
    }
    let mut cadence: Vec<&HealthCadenceReading> = session.cadence.iter().collect();
    cadence.sort_by_key(|r| r.start_ms);
    for r in cadence {
        if let Some(v) = finite(r.value) {
            at(&mut by_second, r.start_ms).cadence = Some(v);
        }
    }
    let mut spans: Vec<&HealthDistance> = session.distance.iter().collect();
    spans.sort_by_key(|d| d.end_ms);
    let mut walked = 0.0;
    for d in spans {
        if d.metres.is_finite() && d.metres >= 0.0 {
            walked += d.metres;
            at(&mut by_second, d.end_ms).distance = Some(walked);
        }
    }
    let mut route: Vec<&HealthRoutePoint> = session.route.iter().collect();
    route.sort_by_key(|p| p.time_ms);
    for p in route {
        if !(p.lat.is_finite() && p.lon.is_finite()) {
            continue;
        }
        let covered = covered_speed.contains(&second_of(p.time_ms));
        let sample = at(&mut by_second, p.time_ms);
        sample.lat = Some(p.lat);
        sample.lon = Some(p.lon);
        sample.altitude = p
            .altitude
            .filter(|_| p.vertical_accuracy.is_none_or(|accuracy| accuracy >= 0.0))
            .and_then(finite);
        if !covered
            && sample.speed.is_none()
            && let Some(v) = p.speed.filter(|v| *v >= 0.0).and_then(finite)
        {
            sample.speed = Some(v);
        }
    }
    by_second.into_values().collect()
}

/// The session as the one canonical JSON text its original is kept as: fixed
/// key order, the shortest numbers that read back to the same bits, absent
/// fields left out, and no joined samples (the join is rebuilt from the
/// series). `None` when the session holds no series apart, or a value JSON
/// cannot carry exactly, since only what reads back to the same session is
/// claimed.
#[must_use]
pub fn canonical_text(session: &HealthSession) -> Option<String> {
    if !session.has_series() {
        return None;
    }
    let bare = HealthSession {
        samples: Vec::new(),
        changed: None,
        ..session.clone()
    };
    let text = serde_json::to_string(&bare).ok()?;
    (serde_json::from_str::<HealthSession>(&text).ok()? == bare).then_some(text)
}

pub(super) fn valid_fix(lat: f64, lon: f64) -> bool {
    (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon)
}

fn mean(values: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, n) = values.fold((0.0, 0_u32), |(s, n), v| (s + v, n + 1));
    (n > 0).then(|| sum / f64::from(n))
}

/// The metres the samples covered across a lap that carries its times: the
/// running distance at its end less the running distance at its start, each
/// the last one at or before that second. `None` when the lap has no times,
/// the samples hold no distance, or the difference is negative.
fn lap_distance(lap: &HealthLap, timed: &[&HealthSample]) -> Option<f64> {
    let (start, end) = (second_of(lap.start_ms?), second_of(lap.end_ms?));
    let at = |second: i64| {
        timed
            .iter()
            .rev()
            .find(|s| s.unix <= second && s.distance.is_some())
            .and_then(|s| s.distance)
    };
    let covered = at(end)? - at(start).unwrap_or(0.0);
    (covered >= 0.0).then_some(covered)
}

/// The activity a session describes, in the shape a decoded FIT has. The
/// device serial, the developer fields, temperature, power balance and
/// training load stay empty: a health store does not carry them.
pub fn activity_of(session: &HealthSession) -> FitActivity {
    let (sport, sub_sport) = crate::sport::to_fit(sport_for(session));
    let joined;
    let source: &[HealthSample] = if session.has_series() {
        joined = join(session);
        &joined
    } else {
        &session.samples
    };
    let mut timed: Vec<&HealthSample> = source.iter().collect();
    timed.sort_by_key(|s| s.unix);

    let given = timed.iter().any(|s| s.distance.is_some());
    // With no readings and no position there is nothing to measure a distance
    // from, and a series of zeros would give a chart an axis of no length.
    let routed = timed.iter().any(|s| {
        s.lat
            .zip(s.lon)
            .is_some_and(|(lat, lon)| valid_fix(lat, lon))
    });
    let mut walked = 0.0;
    let mut previous: Option<(f64, f64)> = None;
    let samples: Vec<FitSample> = timed
        .iter()
        .map(|s| {
            let position = s
                .lat
                .zip(s.lon)
                .filter(|(lat, lon)| lat.is_finite() && lon.is_finite() && valid_fix(*lat, *lon));
            if let (Some(from), Some(to)) = (previous, position) {
                walked += crate::persistence::haversine_distance_meters(from.0, from.1, to.0, to.1);
            }
            previous = position.or(previous);
            FitSample {
                timestamp: s.unix,
                position,
                altitude: s.altitude,
                heart_rate: s.heart_rate.filter(|v| *v > 0.0),
                cadence: s.cadence,
                distance: if given {
                    s.distance
                } else {
                    routed.then_some(walked)
                },
                speed: s.speed,
                power: s.power,
                temperature: None,
            }
        })
        .collect();

    let end = session
        .end_unix
        .or_else(|| samples.last().map(|s| s.timestamp))
        .unwrap_or(session.start_unix);
    let elapsed = (end - session.start_unix).max(0) as f64;
    let heart = || samples.iter().filter_map(|s| s.heart_rate);
    let power = || samples.iter().filter_map(|s| s.power);
    // A session with no track and no distance has nothing to measure a
    // moving time from, and its elapsed time is the time it took. One with a
    // track or a distance that cannot be measured stays unknown, which keeps
    // it out of route records.
    let unmeasurable_by_nature = !routed && !given;
    // The samples may stop long before the session's own end, so a moving
    // time is only trusted when they span at least half of the session.
    let sampled = match (samples.first(), samples.last()) {
        (Some(first), Some(last)) => (last.timestamp - first.timestamp) as f64,
        _ => 0.0,
    };
    let covers_session = sampled * 2.0 >= elapsed;
    let totals = FitTotals {
        moving_secs: veloq_import::fit::moving_seconds(&samples, Some(sport))
            .filter(|_| covers_session)
            .or((unmeasurable_by_nature && elapsed > 0.0).then_some(elapsed)),
        elapsed_secs: Some(elapsed),
        distance: samples
            .iter()
            .rev()
            .find_map(|s| s.distance)
            .filter(|d| *d > 0.0),
        ascent: veloq_import::fit::ascent(&samples),
        max_heart_rate: heart().reduce(f64::max),
        avg_heart_rate: mean(heart()),
        avg_cadence: veloq_import::fit::average_cadence(&samples),
        max_power: power().reduce(f64::max),
        avg_power: mean(power()),
        ..FitTotals::default()
    };
    FitActivity {
        start_unix: session.start_unix,
        utc_offset_secs: session.utc_offset_secs,
        sport: Some(sport),
        sub_sport: Some(sub_sport),
        samples,
        totals,
        laps: session
            .laps
            .iter()
            .map(|lap| FitLap {
                start_unix: lap.start_unix,
                elapsed_secs: Some(lap.elapsed_secs),
                timer_secs: Some(lap.elapsed_secs),
                distance: lap.distance.or_else(|| lap_distance(lap, &timed)),
                ..FitLap::default()
            })
            .collect(),
        ..FitActivity::default()
    }
}
