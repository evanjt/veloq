//! GPX 1.0 and 1.1 tracks.
//!
//! Every `trkpt` of every `trk` is a point, in file order. A point's elevation
//! and time are its own children; heart rate, cadence and power are read from
//! whichever extension element carries them by name (`hr`, `cad`, `power`),
//! whatever its namespace prefix. The sport comes from the track's `type` when
//! it names one; the engine resolves it.

use super::xml_ride::{self, Item, Point};
use crate::TextFault;
use crate::fit::FitActivity;

pub(crate) fn parse(bytes: &[u8]) -> Result<FitActivity, TextFault> {
    let mut points = Vec::new();
    let mut current: Option<Point> = None;
    let mut track_type: Option<String> = None;
    let mut route_points = false;
    xml_ride::scan(bytes, |stack, item| {
        let name = stack.last().map_or("", String::as_str);
        match item {
            Item::Start(start) if name == "trkpt" => {
                let coordinate =
                    |key: &str| xml_ride::attribute(start, key).and_then(|v| xml_ride::number(&v));
                current = Some(Point {
                    position: coordinate("lat").zip(coordinate("lon")),
                    ..Point::default()
                });
            }
            Item::End if name == "trkpt" => points.extend(current.take()),
            Item::Text(text) => {
                if let Some(point) = current.as_mut() {
                    match name {
                        "ele" => point.altitude = xml_ride::number(text),
                        "time" => {
                            point.time_written = true;
                            point.time = xml_ride::parse_time(text);
                        }
                        "hr" | "heartrate" => point.heart_rate = xml_ride::number(text),
                        "cad" | "cadence" => point.cadence = xml_ride::number(text),
                        "power" | "watts" => point.power = xml_ride::number(text),
                        "speed" => point.speed = xml_ride::number(text),
                        _ => {}
                    }
                } else if name == "type" && stack.len() >= 2 && stack[stack.len() - 2] == "trk" {
                    track_type.get_or_insert_with(|| text.to_string());
                }
            }
            Item::Start(_) if matches!(name, "rtept" | "wpt") => route_points = true,
            _ => {}
        }
    })
    .map_err(TextFault::Failed)?;
    if points.is_empty() {
        return Err(if route_points {
            TextFault::NoRecording { format: "gpx" }
        } else {
            TextFault::Failed("the GPX holds no track points".to_string())
        });
    }
    let mut ride = xml_ride::activity(points, None, "gpx")?;
    ride.track_type = track_type;
    Ok(ride)
}
