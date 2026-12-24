//! Training Center XML activities.
//!
//! Every `Trackpoint` of the file's one `Activity` is a point, in file order. A
//! file holding several separate activities is refused, since one activity
//! spanning all of them would be false; the legs of a `MultiSportSession` are
//! one activity and stay together.
//!
//! A trackpoint carries its time, position, altitude, cumulative distance,
//! heart rate and bike cadence as children, and run cadence, speed and power
//! in its `TPX` extension. The sport is the first activity's `Sport` attribute
//! when it is Running or Biking: the format's third value, Other, names none.
//!
//! Every `Lap` is a lap, with its start, its `TotalTimeSeconds` as the timer,
//! distance, maximum speed, heart rates and cadence, and the laps' `Calories`
//! add up to the activity's. A file whose laps carry a start, and a time or a
//! distance, but no trackpoint, is a recording built from the laps alone.

use super::xml_ride::{self, Item, Point};
use crate::TextFault;
use crate::fit::{FitActivity, FitLap, FitTotals};

fn sport_of(name: &str) -> Option<u8> {
    match name.trim().to_ascii_lowercase().as_str() {
        "running" => Some(1),
        "biking" => Some(2),
        _ => None,
    }
}

/// What one `Lap` element wrote, before it is a [`FitLap`].
#[derive(Default)]
struct LapRead {
    start: Option<(i64, i64)>,
    time: Option<f64>,
    distance: Option<f64>,
    max_speed: Option<f64>,
    avg_heart_rate: Option<f64>,
    max_heart_rate: Option<f64>,
    cadence: Option<f64>,
    calories: Option<f64>,
}

impl LapRead {
    fn holds_something(&self) -> bool {
        self.time.is_some_and(|t| t > 0.0) || self.distance.is_some_and(|d| d > 0.0)
    }
}

/// The laps as `FitLap`s. A lap with no start of its own begins where the
/// one before it ended, or at `fallback` for the first.
fn fit_laps(reads: &[LapRead], fallback: i64) -> Vec<FitLap> {
    let mut next = fallback;
    reads
        .iter()
        .filter(|lap| lap.holds_something())
        .map(|lap| {
            let start_unix = lap.start.map_or(next, |t| t.0);
            next = start_unix + lap.time.unwrap_or(0.0) as i64;
            FitLap {
                start_unix,
                elapsed_secs: lap.time,
                timer_secs: lap.time,
                distance: lap.distance,
                max_speed: lap.max_speed,
                avg_heart_rate: lap.avg_heart_rate,
                max_heart_rate: lap.max_heart_rate,
                avg_cadence: lap.cadence,
                ..FitLap::default()
            }
        })
        .collect()
}

fn sum(values: impl Iterator<Item = Option<f64>>) -> Option<f64> {
    values.fold(None, |total, v| match (total, v) {
        (Some(t), Some(v)) => Some(t + v),
        (None, v) => v,
        (t, None) => t,
    })
}

/// The activity of a file that holds laps and no trackpoint, or `fault` when
/// the laps give no start.
fn from_laps(
    reads: &[LapRead],
    sport: Option<u8>,
    fault: TextFault,
) -> Result<FitActivity, TextFault> {
    let first = reads.iter().find(|lap| lap.holds_something());
    let Some((start_unix, offset)) = first.and_then(|lap| lap.start) else {
        return Err(fault);
    };
    if !xml_ride::plausible_start(start_unix) {
        return Err(TextFault::Failed(
            "the file's first lap is dated outside 1970 to now, so it is not a recording of a ride"
                .to_string(),
        ));
    }
    let laps = fit_laps(reads, start_unix);
    let timer = sum(laps.iter().map(|l| l.timer_secs));
    let end = laps
        .iter()
        .map(|l| l.start_unix + l.timer_secs.unwrap_or(0.0) as i64)
        .max()
        .unwrap_or(start_unix);
    let elapsed = ((end - start_unix) as f64).max(timer.unwrap_or(0.0));
    Ok(FitActivity {
        start_unix,
        utc_offset_secs: (offset != 0).then_some(offset),
        sport,
        totals: FitTotals {
            moving_secs: timer,
            elapsed_secs: Some(elapsed),
            distance: sum(laps.iter().map(|l| l.distance)).filter(|d| *d > 0.0),
            max_speed: laps.iter().filter_map(|l| l.max_speed).reduce(f64::max),
            max_heart_rate: laps
                .iter()
                .filter_map(|l| l.max_heart_rate)
                .reduce(f64::max),
            ..FitTotals::default()
        },
        laps,
        ..FitActivity::default()
    })
}

pub(crate) fn parse(bytes: &[u8]) -> Result<FitActivity, TextFault> {
    let mut points = Vec::new();
    let mut current: Option<Point> = None;
    let mut position: (Option<f64>, Option<f64>) = (None, None);
    let mut sport = None;
    let mut seen_activity = false;
    let mut course_points = false;
    let mut separate = 0_usize;
    let mut laps: Vec<LapRead> = Vec::new();
    let mut lap: Option<LapRead> = None;
    xml_ride::scan(bytes, |stack, item| {
        let name = stack.last().map_or("", String::as_str);
        // A course holds trackpoints and laps of its own, which are a plan and
        // not a recording, so only those under an `Activity` are read.
        let in_activity = stack.iter().any(|e| e == "Activity");
        match item {
            Item::Start(start) if name == "Activity" => {
                if !stack.iter().any(|e| e == "MultiSportSession") {
                    separate += 1;
                }
                if !seen_activity {
                    seen_activity = true;
                    sport = xml_ride::attribute(start, "Sport").and_then(|s| sport_of(&s));
                }
            }
            Item::Start(start) if name == "Lap" && in_activity => {
                lap = Some(LapRead {
                    start: xml_ride::attribute(start, "StartTime")
                        .and_then(|t| xml_ride::parse_time(&t)),
                    ..LapRead::default()
                });
            }
            Item::End if name == "Lap" => laps.extend(lap.take()),
            Item::Start(_) if name == "Trackpoint" && !in_activity => course_points = true,
            Item::Start(_) if name == "Trackpoint" => {
                current = Some(Point::default());
                position = (None, None);
            }
            Item::End if name == "Trackpoint" => {
                if let Some(mut point) = current.take() {
                    point.position = position.0.zip(position.1);
                    points.push(point);
                }
            }
            Item::Text(text) => {
                let parent = stack.len().checked_sub(2).map_or("", |i| stack[i].as_str());
                let value = xml_ride::number(text);
                let Some(point) = current.as_mut() else {
                    if let Some(lap) = lap.as_mut() {
                        match (parent, name) {
                            ("Lap", "TotalTimeSeconds") => lap.time = value,
                            ("Lap", "DistanceMeters") => lap.distance = value,
                            ("Lap", "MaximumSpeed") => lap.max_speed = value,
                            ("Lap", "Calories") => lap.calories = value,
                            ("Lap", "Cadence") => lap.cadence = value,
                            ("AverageHeartRateBpm", "Value") => lap.avg_heart_rate = value,
                            ("MaximumHeartRateBpm", "Value") => lap.max_heart_rate = value,
                            _ => {}
                        }
                    }
                    return;
                };
                match (parent, name) {
                    ("Trackpoint", "Time") => {
                        point.time_written = true;
                        point.time = xml_ride::parse_time(text);
                    }
                    ("Trackpoint", "AltitudeMeters") => point.altitude = value,
                    ("Trackpoint", "DistanceMeters") => point.distance = value,
                    ("Trackpoint", "Cadence") => point.cadence = value,
                    ("Position", "LatitudeDegrees") => position.0 = value,
                    ("Position", "LongitudeDegrees") => position.1 = value,
                    ("HeartRateBpm", "Value") => point.heart_rate = value,
                    ("TPX", "Watts") => point.power = value,
                    ("TPX", "Speed") => point.speed = value,
                    ("TPX", "RunCadence") => point.cadence = point.cadence.or(value),
                    _ => {}
                }
            }
            _ => {}
        }
    })
    .map_err(TextFault::Failed)?;
    if separate > 1 {
        return Err(TextFault::Failed(format!(
            "the TCX holds {separate} separate activities, which would be stored as one"
        )));
    }
    if points.is_empty() && course_points {
        return Err(TextFault::NoRecording { format: "tcx" });
    }
    let built = if points.is_empty() {
        from_laps(
            &laps,
            sport,
            TextFault::Failed("the TCX holds no trackpoints".to_string()),
        )
    } else {
        match xml_ride::activity(points, sport, "tcx") {
            Err(fault @ TextFault::NoRecording { .. }) => from_laps(&laps, sport, fault),
            other => other,
        }
    };
    let mut ride = built?;
    if ride.laps.is_empty() {
        ride.laps = fit_laps(&laps, ride.start_unix);
    }
    ride.totals.calories = sum(laps.iter().map(|l| l.calories));
    // A timer that ran for less than the span between the first and last
    // point stopped for a pause, which the samples cannot see.
    let timer = sum(ride.laps.iter().map(|l| l.timer_secs));
    if let (Some(timer), Some(elapsed)) = (timer, ride.totals.elapsed_secs)
        && timer > 0.0
        && (timer < elapsed || ride.totals.moving_secs.is_none())
    {
        ride.totals.moving_secs = Some(timer);
    }
    Ok(ride)
}
