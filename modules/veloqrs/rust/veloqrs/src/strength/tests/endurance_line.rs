//! Scenario: typed lines for three sports are read into steps or kept as text.
//!
//! Expected behaviour: a line marked with steps reads as marked, by kind and size per step; a line
//! marked as text, or as a shape whose meaning needs context, never gives steps.

use super::*;
use DistanceUnits::{Imperial, Metric};
use EnduranceSport::{Bike, Run, Swim};
use EnduranceStepKind::{Rest, Work};

const TABLE: &str = include_str!("endurance_lines.tsv");

type Mark = (EnduranceStepKind, Option<f64>, Option<f64>);

fn read(line: &str, sport: EnduranceSport) -> EnduranceLineReading {
    read_endurance_line(line, sport, Metric)
}

fn marks_of(steps: &[EnduranceStep]) -> Vec<Mark> {
    steps.iter().map(|s| (s.kind, s.secs, s.metres)).collect()
}

fn mark_size(text: &str) -> (Option<f64>, Option<f64>) {
    if text == "?" {
        return (None, None);
    }
    let split = text.find(|c: char| c.is_ascii_alphabetic()).unwrap();
    let value: f64 = text[..split].parse().unwrap();
    match &text[split..] {
        "min" => (Some(value * 60.0), None),
        "s" => (Some(value), None),
        "h" => (Some(value * 3600.0), None),
        "km" => (None, Some(value * 1000.0)),
        "mi" => (None, Some(value * MILE_METRES)),
        "m" => (None, Some(value)),
        other => panic!("unit {other}"),
    }
}

/// The marked reading as a flat list of steps. `n*(...)` repeats, and a rest after `|` comes
/// between repeats only.
fn parse_mark(text: &str) -> Vec<Mark> {
    fn sequence(chars: &[char], pos: &mut usize, stop: Option<char>) -> (Vec<Mark>, Option<usize>) {
        let mut steps: Vec<Mark> = Vec::new();
        let mut between = None;
        while *pos < chars.len() && Some(chars[*pos]) != stop {
            match chars[*pos] {
                ' ' => *pos += 1,
                '|' => {
                    *pos += 1;
                    between = Some(steps.len());
                }
                digit if digit.is_ascii_digit() => {
                    let start = *pos;
                    while chars[*pos].is_ascii_digit() {
                        *pos += 1;
                    }
                    let count: usize = chars[start..*pos]
                        .iter()
                        .collect::<String>()
                        .parse()
                        .unwrap();
                    assert_eq!(&chars[*pos..*pos + 2], &['*', '(']);
                    *pos += 2;
                    let (body, cut) = sequence(chars, pos, Some(')'));
                    *pos += 1;
                    for i in 0..count {
                        let end = match cut {
                            Some(cut) if i == count - 1 => cut,
                            _ => body.len(),
                        };
                        steps.extend_from_slice(&body[..end]);
                    }
                }
                kind => {
                    let start = *pos + 1;
                    *pos = start;
                    while *pos < chars.len() && !matches!(chars[*pos], ' ' | ')' | '|') {
                        *pos += 1;
                    }
                    let size: String = chars[start..*pos].iter().collect();
                    let (secs, metres) = mark_size(&size);
                    let kind = if kind == 'W' { Work } else { Rest };
                    steps.push((kind, secs, metres));
                }
            }
        }
        (steps, between)
    }
    let chars: Vec<char> = text.chars().collect();
    sequence(&chars, &mut 0, None).0
}

fn close(a: &[Mark], b: &[Mark]) -> bool {
    let near = |x: Option<f64>, y: Option<f64>| match (x, y) {
        (None, None) => true,
        (Some(x), Some(y)) => (x - y).abs() < 1e-6,
        _ => false,
    };
    a.len() == b.len()
        && a.iter()
            .zip(b)
            .all(|(x, y)| x.0 == y.0 && near(x.1, y.1) && near(x.2, y.2))
}

fn rows() -> Vec<(String, [String; 3])> {
    TABLE
        .lines()
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(|l| {
            let cells: Vec<&str> = l.split('\t').collect();
            let run = cells[1].to_string();
            let mark = |i: usize| {
                if cells[i] == "=" {
                    run.clone()
                } else {
                    cells[i].to_string()
                }
            };
            (cells[0].to_string(), [mark(1), mark(2), mark(3)])
        })
        .collect()
}

#[test]
fn every_marked_line_reads_as_marked_and_no_text_line_gives_steps() {
    let mut wrong = Vec::new();
    for (line, marks) in rows() {
        for (sport, mark) in [Run, Bike, Swim].into_iter().zip(&marks) {
            let got = read(&line, sport);
            let is_text_mark = mark == "text" || mark == "text?";
            let expected = (!is_text_mark).then(|| parse_mark(mark));
            let ok = match (&got, &expected) {
                (EnduranceLineReading::Text, None) => true,
                (EnduranceLineReading::Steps(steps), Some(expected)) => {
                    close(&marks_of(steps), expected)
                }
                _ => false,
            };
            if !ok {
                wrong.push(format!("{sport:?} {line:?}: marked {mark}, got {got:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

fn kinds_and_secs(line: &str, sport: EnduranceSport) -> Option<Vec<(EnduranceStepKind, f64)>> {
    match read(line, sport) {
        EnduranceLineReading::Steps(steps) => Some(
            steps
                .iter()
                .map(|s| (s.kind, s.secs.unwrap_or(f64::NAN)))
                .collect(),
        ),
        EnduranceLineReading::Text => None,
    }
}

#[test]
fn a_bare_hard_and_easy_pair_is_minutes_on_a_bike_and_text_on_a_run_and_a_swim() {
    let got = kinds_and_secs("4x8 hard, 2 easy", Bike).unwrap();
    let want: Vec<_> = (0..4)
        .flat_map(|_| [(Work, 480.0), (Rest, 120.0)])
        .collect();
    assert_eq!(got, want);
    assert_eq!(read("4x8 hard, 2 easy", Run), EnduranceLineReading::Text);
    assert_eq!(read("4x8 hard, 2 easy", Swim), EnduranceLineReading::Text);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_step_keeps_the_words_and_target_of_its_part_of_the_line() {
    let EnduranceLineReading::Steps(steps) = read("3x5min @ 4:30/km, 2min jog", Run) else {
        panic!("expected steps");
    };
    assert_eq!(steps.len(), 6);
    assert_eq!(steps[0].text, "3x5min @ 4:30/km");
    assert_eq!(steps[1].text, "2min jog");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_target_is_never_a_duration() {
    let sizes = |reading: EnduranceLineReading| match reading {
        EnduranceLineReading::Steps(steps) => marks_of(&steps),
        EnduranceLineReading::Text => Vec::new(),
    };
    let with_power = sizes(read("5x3min @ 250w", Bike));
    assert_eq!(with_power.len(), 9);
    assert_eq!(with_power, sizes(read("5x3min", Bike)));
    let with_zone = sizes(read("20min zone 2", Run));
    assert_eq!(with_zone, vec![(Work, Some(1200.0), None)]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_swim_length_is_metres_in_metric_and_text_in_imperial() {
    let EnduranceLineReading::Steps(steps) = read_endurance_line("8x50", Swim, Metric) else {
        panic!("expected steps");
    };
    assert_eq!(steps.len(), 8 + 7);
    assert!(
        steps
            .iter()
            .all(|s| s.kind == Rest || s.metres == Some(50.0))
    );
    assert_eq!(
        read_endurance_line("8x50", Swim, Imperial),
        EnduranceLineReading::Text
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_very_long_line_and_a_huge_count_stay_text() {
    let long = "4x8min, ".repeat(2000);
    assert_eq!(read(&long, Run), EnduranceLineReading::Text);
    assert_eq!(read("10000x30s", Run), EnduranceLineReading::Text);
    let nested = format!("{}30s{}", "50x(".repeat(40), ")".repeat(40));
    assert_eq!(read(&nested, Run), EnduranceLineReading::Text);
}
