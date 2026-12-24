//! Reading an answer's members, and the figures as text.

use base64::Engine as _;
use serde_json::Value;
use veloq_link::window::{civil_from_days, days_from_civil, year_differs};

const METRES_PER_MILE: f64 = 1_609.344;
const METRES_PER_FOOT: f64 = 0.3048;
const KILOGRAMS_PER_POUND: f64 = 0.453_592_37;

/// What a figure the phone did not answer is shown as.
pub const NONE: &str = "–";

const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/// The members of an answer, each absent or empty rather than an error when the
/// phone left it out or a newer one spells it otherwise.
pub trait Read {
    fn num(&self, name: &str) -> Option<f64>;
    fn word(&self, name: &str) -> &str;
    fn rows(&self, name: &str) -> &[Value];
    fn yes(&self, name: &str) -> bool;
    /// The numbers of a list, a null being none.
    fn nums(&self, name: &str) -> Vec<Option<f64>>;
}

impl Read for Value {
    fn num(&self, name: &str) -> Option<f64> {
        self[name].as_f64().filter(|number| number.is_finite())
    }

    fn word(&self, name: &str) -> &str {
        self[name].as_str().unwrap_or_default()
    }

    fn rows(&self, name: &str) -> &[Value] {
        self[name].as_array().map_or(&[], Vec::as_slice)
    }

    fn yes(&self, name: &str) -> bool {
        self[name] == true
    }

    fn nums(&self, name: &str) -> Vec<Option<f64>> {
        self.rows(name).iter().map(Value::as_f64).collect()
    }
}

fn bytes(text: &str) -> Vec<u8> {
    base64::engine::general_purpose::STANDARD
        .decode(text)
        .unwrap_or_default()
}

/// A run of 64-bit floats as the phone packs a stream, a gap being none.
#[must_use]
pub fn floats64(text: &str) -> Vec<Option<f64>> {
    bytes(text)
        .as_chunks::<8>()
        .0
        .iter()
        .map(|each| Some(f64::from_le_bytes(*each)).filter(|value| value.is_finite()))
        .collect()
}

/// A run of 32-bit floats as the phone packs a comparison's grid.
#[must_use]
pub fn floats32(text: &str) -> Vec<Option<f64>> {
    bytes(text)
        .as_chunks::<4>()
        .0
        .iter()
        .map(|each| Some(f64::from(f32::from_le_bytes(*each))).filter(|value| value.is_finite()))
        .collect()
}

/// A whole number with its thousands parted by commas.
#[must_use]
pub fn whole(value: f64) -> String {
    let digits = format!("{:.0}", value.abs().round());
    let mut text = String::with_capacity(digits.len() + digits.len() / 3 + 1);
    if value.round() < 0.0 {
        text.push('-');
    }
    for (at, digit) in digits.chars().enumerate() {
        if at > 0 && (digits.len() - at).is_multiple_of(3) {
            text.push(',');
        }
        text.push(digit);
    }
    text
}

/// `value` as `text` writes it, or the mark of a figure not answered.
pub fn or_none(value: Option<f64>, text: impl Fn(f64) -> String) -> String {
    value.map_or_else(|| NONE.to_owned(), text)
}

#[must_use]
pub fn count(value: Option<f64>) -> String {
    or_none(value, whole)
}

/// A count of `thing`, in the singular for one.
#[must_use]
pub fn many(number: Option<f64>, thing: &str) -> String {
    let counted = count(number);
    match thing.strip_suffix('y') {
        _ if number == Some(1.0) => format!("{counted} {thing}"),
        Some(stem) if !thing.ends_with("day") => format!("{counted} {stem}ies"),
        _ => format!("{counted} {thing}s"),
    }
}

/// A whole figure with its unit.
#[must_use]
pub fn with_unit(value: Option<f64>, unit: &str) -> String {
    or_none(value, |value| format!("{} {unit}", whole(value)))
}

/// A signed whole figure with its unit.
#[must_use]
pub fn signed(value: f64, unit: &str) -> String {
    let sign = if value.round() > 0.0 { "+" } else { "" };
    format!("{sign}{}{unit}", whole(value))
}

/// Hours and minutes of a total, such as `5h 20m`.
#[must_use]
pub fn hours(seconds: Option<f64>) -> String {
    or_none(seconds, |seconds| {
        let minutes = (seconds / 60.0).round() as i64;
        match (minutes / 60, minutes % 60) {
            _ if seconds < 60.0 => format!("{seconds:.0}s"),
            (0, minutes) => format!("{minutes}m"),
            (hours, minutes) => format!("{hours}h {minutes:02}m"),
        }
    })
}

/// The time of one effort, such as `3:58` or `1:02:33`.
#[must_use]
pub fn clock(seconds: Option<f64>) -> String {
    or_none(seconds, |seconds| {
        let total = seconds.round() as i64;
        let (hours, minutes, seconds) = (total / 3_600, total / 60 % 60, total % 60);
        if hours > 0 {
            format!("{hours}:{minutes:02}:{seconds:02}")
        } else {
            format!("{minutes}:{seconds:02}")
        }
    })
}

/// The day of a wall-clock second, such as `12 Jun 2024`.
#[must_use]
pub fn day(wall: Option<f64>) -> String {
    or_none(wall.filter(|wall| *wall > 0.0), |wall| {
        let (year, month, day) = civil_from_days((wall as i64).div_euclid(86_400));
        format!("{day} {} {year}", month_name(month))
    })
}

/// The day and time of an instant in the seconds an activity is dated in.
#[must_use]
pub fn moment(wall: i64) -> String {
    let minutes = wall.rem_euclid(86_400) / 60;
    format!(
        "{} {:02}:{:02}",
        day(Some(wall as f64)),
        minutes / 60,
        minutes % 60
    )
}

#[must_use]
pub fn month_name(month: i64) -> &'static str {
    usize::try_from(month - 1)
        .ok()
        .and_then(|at| MONTHS.get(at))
        .copied()
        .unwrap_or(NONE)
}

/// The year, month and day a text starting `YYYY-MM-DD` names.
#[must_use]
pub fn civil(text: &str) -> Option<(i64, i64, i64)> {
    let mut parts = text.get(..10)?.split('-').map(|part| part.parse().ok());
    Some((parts.next()??, parts.next()??, parts.next()??))
}

/// The day count since 1970-01-01 of a text starting `YYYY-MM-DD`.
#[must_use]
pub fn day_number(text: &str) -> Option<i64> {
    civil(text).map(|(year, month, day)| days_from_civil(year, month, day))
}

/// A text starting `YYYY-MM-DD` as `12 Jun`, with a two-digit year, `12 Jun '24`,
/// when it falls in another year than the reference day `on`.
#[must_use]
pub fn short_day(text: &str, on: &str) -> String {
    let Some((year, month, day)) = civil(text) else {
        return NONE.to_owned();
    };
    let name = month_name(month);
    let short = format!("{day:>2} {name}");
    let Some(reference) = day_number(on) else {
        return short;
    };
    if name != NONE && year_differs(days_from_civil(year, month, day), reference) {
        format!("{short} '{:02}", year.rem_euclid(100))
    } else {
        short
    }
}

/// A member of a closed set as words: `quadriceps-left` as `quadriceps left`,
/// `appleHealth` as `apple health`.
#[must_use]
pub fn spelled(word: &str) -> String {
    let mut text = String::with_capacity(word.len() + 2);
    for letter in word.chars() {
        match letter {
            '-' | '_' => text.push(' '),
            letter if letter.is_uppercase() => {
                if !text.is_empty() && !text.ends_with(' ') {
                    text.push(' ');
                }
                text.extend(letter.to_lowercase());
            }
            letter => text.push(letter),
        }
    }
    text
}

/// The same with its first letter raised, for a title or a column.
#[must_use]
pub fn titled(word: &str) -> String {
    let words = spelled(word);
    let mut letters = words.chars();
    letters.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(letters).collect()
    })
}

/// The unit system the athlete reads on the phone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Units {
    Metric,
    Imperial,
}

/// The sports the engine reads as a pace on foot (its running and walking
/// families), lowercased because callers pass either case. The water side is
/// matched on the word `swim`, which both of its sports carry.
const ON_FOOT: &[&str] = &[
    "run",
    "virtualrun",
    "trailrun",
    "treadmill",
    "walk",
    "hike",
];

impl Units {
    fn pick<T>(self, metric: T, imperial: T) -> T {
        match self {
            Self::Metric => metric,
            Self::Imperial => imperial,
        }
    }

    /// A distance to a tenth of a kilometre or mile.
    #[must_use]
    pub fn distance(self, metres: Option<f64>) -> String {
        let (length, unit) = self.pick((1_000.0, "km"), (METRES_PER_MILE, "mi"));
        or_none(metres, |metres| {
            let value = metres / length;
            if value >= 1_000.0 {
                format!("{} {unit}", whole(value))
            } else {
                format!("{value:.1} {unit}")
            }
        })
    }

    /// A length that may be under a kilometre or mile.
    #[must_use]
    pub fn length(self, metres: Option<f64>) -> String {
        match (self, metres) {
            (Self::Metric, Some(metres)) if metres < 1_000.0 => format!("{} m", whole(metres)),
            (Self::Imperial, Some(metres)) if metres < METRES_PER_MILE / 4.0 => {
                format!("{} ft", whole(metres / METRES_PER_FOOT))
            }
            _ => self.distance(metres),
        }
    }

    #[must_use]
    pub fn climb(self, metres: Option<f64>) -> String {
        let (length, unit) = self.pick((1.0, "m"), (METRES_PER_FOOT, "ft"));
        with_unit(metres.map(|metres| metres / length), unit)
    }

    #[must_use]
    pub fn weight(self, kilograms: Option<f64>) -> String {
        let (mass, unit) = self.pick((1.0, "kg"), (KILOGRAMS_PER_POUND, "lb"));
        or_none(kilograms, |kilograms| {
            format!("{:.1} {unit}", kilograms / mass)
        })
    }

    /// Metres a second in kilometres or miles an hour.
    #[must_use]
    pub fn speed(self, metres_a_second: f64) -> f64 {
        metres_a_second * 3_600.0 / self.pick(1_000.0, METRES_PER_MILE)
    }

    #[must_use]
    pub fn speed_unit(self) -> &'static str {
        self.pick("km/h", "mph")
    }

    /// An altitude in the unit climbing is read in.
    #[must_use]
    pub fn altitude(self, metres: f64) -> f64 {
        metres / self.pick(1.0, METRES_PER_FOOT)
    }

    #[must_use]
    pub fn altitude_unit(self) -> &'static str {
        self.pick("m", "ft")
    }

    /// The pace text a row holds under two names, one a unit system.
    #[must_use]
    pub fn text(self, row: &Value, metric: &str, imperial: &str) -> Option<String> {
        let text = row.word(self.pick(metric, imperial));
        (!text.is_empty()).then(|| text.to_owned())
    }

    /// Metres a second as the athlete reads the speed of `sport`: a pace on foot
    /// and in the water, else a speed.
    #[must_use]
    pub fn speed_text(self, sport: &str, metres_a_second: Option<f64>) -> String {
        or_none(metres_a_second.filter(|speed| *speed > 0.0), |speed| {
            let sport = sport.to_lowercase();
            let over = if sport.contains("swim") {
                self.pick(100.0, 91.44)
            } else if ON_FOOT.contains(&sport.as_str()) {
                self.pick(1_000.0, METRES_PER_MILE)
            } else {
                return format!("{:.1} {}", self.speed(speed), self.speed_unit());
            };
            format!("{} {}", clock(Some(over / speed)), self.pace_unit(&sport))
        })
    }

    /// What a pace in `sport` is counted over.
    #[must_use]
    pub fn pace_unit(self, sport: &str) -> &'static str {
        if sport.to_lowercase().contains("swim") {
            self.pick("/100 m", "/100 yd")
        } else {
            self.pick("/km", "/mi")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whole_figures_part_their_thousands_and_keep_their_sign() {
        assert_eq!(whole(999.4), "999");
        assert_eq!(whole(1_204.0), "1,204");
        assert_eq!(whole(-1_234_567.0), "-1,234,567");
        assert_eq!(whole(-0.4), "0");
        assert_eq!(signed(12.0, "%"), "+12%");
        assert_eq!(signed(-0.2, "%"), "0%");
    }

    #[test]
    fn times_carry_into_hours() {
        assert_eq!(clock(Some(238.0)), "3:58");
        assert_eq!(clock(Some(3_599.6)), "1:00:00");
        assert_eq!(hours(Some(19_200.0)), "5h 20m");
        assert_eq!(hours(Some(3_599.0)), "1h 00m");
        assert_eq!(hours(Some(20.0)), "20s");
        assert_eq!(hours(None), NONE);
    }

    #[test]
    fn distances_follow_the_unit_system() {
        assert_eq!(Units::Metric.distance(Some(142_300.0)), "142.3 km");
        assert_eq!(Units::Imperial.distance(Some(142_300.0)), "88.4 mi");
        assert_eq!(Units::Metric.length(Some(840.0)), "840 m");
        assert_eq!(Units::Metric.length(Some(1_240.0)), "1.2 km");
        assert_eq!(Units::Metric.distance(None), NONE);
        assert_eq!(Units::Metric.speed_text("Ride", Some(7.5)), "27.0 km/h");
        assert_eq!(Units::Metric.speed_text("TrailRun", Some(4.0)), "4:10 /km");
        assert_eq!(Units::Metric.speed_text("Run", Some(0.0)), NONE);
        assert_eq!(Units::Metric.speed_text("Hike", Some(1.25)), "13:20 /km");
        assert_eq!(Units::Metric.speed_text("Walk", Some(1.25)), "13:20 /km");
        assert_eq!(Units::Metric.speed_text("Treadmill", Some(4.0)), "4:10 /km");
        assert_eq!(Units::Metric.speed_text("run", Some(4.0)), "4:10 /km");
        assert_eq!(Units::Metric.speed_text("OpenWaterSwim", Some(1.0)), "1:40 /100 m");
        assert_eq!(Units::Metric.speed_text("Kayaking", Some(2.0)), "7.2 km/h");
    }

    #[test]
    fn a_gap_in_a_packed_stream_is_none_and_a_torn_one_ends_early() {
        let pack = |values: &[f64]| {
            let raw: Vec<u8> = values.iter().flat_map(|v| v.to_le_bytes()).collect();
            base64::engine::general_purpose::STANDARD.encode(raw)
        };
        assert_eq!(
            floats64(&pack(&[1.5, f64::NAN, 3.0])),
            [Some(1.5), None, Some(3.0)]
        );
        assert!(floats64("AAAA").is_empty());
        assert!(floats64("not base64!").is_empty());
    }

    #[test]
    fn words_of_a_closed_set_are_spelled_out() {
        assert_eq!(spelled("appleHealth"), "apple health");
        assert_eq!(titled("lower-back"), "Lower back");
        assert_eq!(titled(""), "");
    }

    #[test]
    fn days_are_read_from_a_date_with_or_without_a_time() {
        assert_eq!(short_day("2024-06-12T09:00:00", "2024-06-12"), "12 Jun");
        assert_eq!(day(Some(1_718_182_800.0)), "12 Jun 2024");
        assert_eq!(short_day("2024-06", "2024-06-12"), NONE);
        assert_eq!(short_day("2024-99-12", "2024-06-12"), format!("12 {NONE}"));
    }
}
