//! The target, cadence and part of a session that a placed step's own words name.
//!
//! The line's reader has already found every target so that its digits are not read as a size.
//! Here each one found in a step's words is placed as a measure for the sport, or left as words.
//! A step whose words place two targets keeps both as words: neither is the one to follow.

use super::*;
use crate::persistence::plan_steps::{
    BPM, Cadence, HR_ZONE, Metric, PERCENT_FTP, PERCENT_LTHR, PERCENT_MAX_HR, PERCENT_PACE,
    POWER_ZONE, SECS_PER_100M, SECS_PER_KM, SECS_PER_MILE, Target, WATTS,
};

/// The highest zone a typed zone may name.
const TOP_TYPED_ZONE: f64 = 7.0;
/// The lowest heart rate read as beats per minute rather than as a zone.
const LOWEST_BPM: f64 = 40.0;

#[derive(Clone, Copy)]
enum Found {
    Pace,
    Percent,
    Rated,
    Zone,
}

enum Placed {
    Target(Target),
    Cadence(Cadence),
    Words,
}

/// The words as the line's reader sees them, warm up, cool down and `w/` spelled one way.
fn normalised(words: &str) -> Vec<char> {
    let mut text = normalise(words);
    text.sub(warm_up, " warmup ");
    text.sub(cool_down, " cooldown ");
    text.sub(calm, " cooldown ");
    text.sub(with_slash, " with ");
    text.chars
}

/// The one target and the one cadence `words` name for `sport`.
pub(super) fn read(words: &str, sport: EnduranceSport) -> (Option<Target>, Option<Cadence>) {
    let c = normalised(words);
    let mut taken: Vec<(usize, usize)> = Vec::new();
    let mut targets: Vec<Target> = Vec::new();
    let mut cadences: Vec<Cadence> = Vec::new();
    for (found, matcher) in [
        (Found::Pace, clock_pace as Matcher),
        (Found::Percent, percent as Matcher),
        (Found::Rated, rated_unit as Matcher),
        (Found::Zone, zone as Matcher),
    ] {
        for (start, end) in find_all(&c, matcher) {
            if taken.iter().any(|&(s, e)| start < e && s < end) {
                continue;
            }
            taken.push((start, end));
            match place(found, &c[start..end], heart_named_before(&c, start), sport) {
                Placed::Target(target) => targets.push(target),
                Placed::Cadence(cadence) => cadences.push(cadence),
                Placed::Words => {}
            }
        }
    }
    let target = match targets.as_slice() {
        [one] => Some(one.clone()),
        _ => None,
    };
    let cadence = match cadences.as_slice() {
        [one] => Some(*one),
        _ => None,
    };
    (target, cadence)
}

/// Which part of a session the words name: a warm up, a cool down, or neither when they name
/// both or none.
pub(super) fn part(words: &str) -> EndurancePart {
    let c = normalised(words);
    let mut runs: Vec<String> = Vec::new();
    let mut current = String::new();
    for &ch in &c {
        if ch.is_alphabetic() {
            current.push(ch);
        } else if !current.is_empty() {
            runs.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        runs.push(current);
    }
    let runs: Vec<&str> = runs.iter().map(String::as_str).collect();
    match (has(&runs, WARM, WARM_PARTS), has(&runs, COOL, COOL_PARTS)) {
        (true, false) => EndurancePart::WarmUp,
        (false, true) => EndurancePart::CoolDown,
        _ => EndurancePart::Main,
    }
}

/// The words that name heart rate before a zone, as in `hr zone 2`.
const HEART_WORDS: &[&str] = &["hr", "fc", "hf", "puls"];

/// Whether the word just before `at` names heart rate.
fn heart_named_before(c: &[char], at: usize) -> bool {
    let before: String = c[..at]
        .iter()
        .rev()
        .skip_while(|ch| ch.is_whitespace())
        .take_while(|ch| ch.is_alphabetic())
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    HEART_WORDS.contains(&before.as_str())
}

fn place(found: Found, span: &[char], heart: bool, sport: EnduranceSport) -> Placed {
    let placed = match found {
        Found::Pace => pace(span),
        Found::Percent => percentage(span, sport),
        Found::Rated => return rated(span),
        Found::Zone => zoned(span, heart, sport),
    };
    placed.map_or(Placed::Words, Placed::Target)
}

/// One figure, or a range of two as written.
fn range(figures: &[f64]) -> Option<(f64, f64)> {
    let (from, to) = match figures {
        [one] => (*one, *one),
        [from, to] => (*from, *to),
        _ => return None,
    };
    (from.is_finite() && to.is_finite() && from > 0.0 && to > 0.0).then_some((from, to))
}

fn numbers(span: &[char]) -> Vec<f64> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < span.len() {
        match number(span, i) {
            Some(end) => {
                out.push(parse(span, i, end));
                i = end;
            }
            None => i += 1,
        }
    }
    out
}

/// Each `m:ss` in the span, in seconds.
fn clocks(span: &[char]) -> Vec<f64> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < span.len() {
        match clock(span, i) {
            Some(end) => {
                let colon = end - 3;
                let minutes = parse(span, i, colon);
                let seconds = parse(span, colon + 1, end);
                out.push(minutes * 60.0 + seconds);
                i = end;
            }
            None => i += 1,
        }
    }
    out
}

fn target(metric: Metric, units: &str, (from, to): (f64, f64)) -> Target {
    Target {
        metric,
        units: units.to_owned(),
        from,
        to,
    }
}

/// `4:30/km`, `5:00-5:30 min per mile`, `1:45/100m`.
fn pace(span: &[char]) -> Option<Target> {
    let figures = range(&clocks(span))?;
    let text: String = span.iter().collect();
    let units = if text.contains("km") {
        SECS_PER_KM
    } else if text.contains("100") {
        SECS_PER_100M
    } else if text.contains("mi") {
        SECS_PER_MILE
    } else {
        return None;
    };
    Some(target(Metric::Pace, units, figures))
}

/// `95%`, `85-90% ftp`, `80% of max hr`. A bare percentage is power only on a bike.
fn percentage(span: &[char], sport: EnduranceSport) -> Option<Target> {
    let figures = range(&numbers(span))?;
    let text: String = span.iter().collect();
    let after = text.split_once('%').map_or("", |(_, after)| after);
    let (metric, units) = if after.contains("lthr") {
        (Metric::HeartRate, PERCENT_LTHR)
    } else if after.contains("ftp") {
        (Metric::Power, PERCENT_FTP)
    } else if ["hrmax", "maxhr", "max hr", "fcm", "hfmax"]
        .iter()
        .any(|word| after.contains(word))
    {
        (Metric::HeartRate, PERCENT_MAX_HR)
    } else if after.contains("css") {
        (Metric::Pace, PERCENT_PACE)
    } else if after.trim().is_empty() && sport == EnduranceSport::Bike {
        (Metric::Power, PERCENT_FTP)
    } else {
        return None;
    };
    Some(target(metric, units, figures))
}

/// `150bpm`, `200-250w`, `90rpm`.
fn rated(span: &[char]) -> Placed {
    let Some(figures) = range(&numbers(span)) else {
        return Placed::Words;
    };
    let unit: String = span.iter().filter(|ch| ch.is_ascii_lowercase()).collect();
    match unit.as_str() {
        "bpm" => Placed::Target(target(Metric::HeartRate, BPM, figures)),
        "w" | "watt" | "watts" => Placed::Target(target(Metric::Power, WATTS, figures)),
        "rpm" | "spm" => Placed::Cadence(Cadence {
            from: figures.0,
            to: figures.1,
        }),
        _ => Placed::Words,
    }
}

/// `zone 2`, `z3-4`, `hr 140-150`, `hr zone 2`. A zone with no measure named is power only on a
/// bike. A bound such as `hr under 150` and an effort such as `rpe 7` are not a range to hold.
fn zoned(span: &[char], heart: bool, sport: EnduranceSport) -> Option<Target> {
    let text: String = span.iter().collect();
    if text.contains('/')
        || ["under", "below", "over", "above", "max", "<", ">"]
            .iter()
            .any(|word| text.contains(word))
    {
        return None;
    }
    let word: String = span.iter().take_while(|ch| ch.is_alphabetic()).collect();
    let (from, to) = range(&numbers(span))?;
    let zones = from <= TOP_TYPED_ZONE && to <= TOP_TYPED_ZONE;
    let heart_word = HEART_WORDS.contains(&word.as_str());
    let zone_word = ["zone", "zona", "level", "z", "l"].contains(&word.as_str());
    if (heart_word || (zone_word && heart)) && zones {
        Some(target(Metric::HeartRate, HR_ZONE, (from, to)))
    } else if heart_word && from >= LOWEST_BPM && to >= LOWEST_BPM {
        Some(target(Metric::HeartRate, BPM, (from, to)))
    } else if zone_word && zones && sport == EnduranceSport::Bike {
        Some(target(Metric::Power, POWER_ZONE, (from, to)))
    } else {
        None
    }
}
