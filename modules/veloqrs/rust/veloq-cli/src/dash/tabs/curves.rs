//! A power or pace curve over a period against the same span before it.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use serde_json::{Value, json};

use super::records::{best, checkpoint};
use super::{Act, Choice, View, period};
use crate::dash::app::{Ask, Desk};
use crate::dash::asks::span;
use crate::dash::figures::{Read, hours, whole};
use crate::dash::palette::Hue;
use crate::dash::parts::{Column, Drawn, legend, note, table, titled};

/// A curve by its kind, its sport and its title.
const CURVES: [(&str, &str, &str); 3] = [
    ("power", "Ride", "Power, riding"),
    ("pace", "Run", "Pace, running"),
    ("pace", "Swim", "Pace, swimming"),
];

pub struct Curves {
    curve: Choice<(&'static str, &'static str, &'static str)>,
    days: Choice<i64>,
}

impl Default for Curves {
    fn default() -> Self {
        Self {
            curve: Choice::of(&CURVES, 0),
            days: Choice::of(&[42, 90, 365], 1),
        }
    }
}

impl Curves {
    /// The period before is asked first, since each change is told against the
    /// first window.
    fn ask(&self, desk: &Desk) -> Ask {
        let ((kind, sport, _), days) = (self.curve.get(), self.days.get());
        let (_, before) = span(desk.now, days, 1);
        Ask::new(
            "fitness.curveSet",
            json!({
                "kind": kind,
                "sport": sport,
                "windows": [{ "days": days, "endTs": before as f64 }, { "days": days }],
            }),
        )
        .named(format!("{kind}:{sport}:{days}"))
    }

    /// The points of one window's curve: the time or distance on a log scale
    /// against the watts or the speed. A zero is a place with no sample.
    fn points(&self, curve: &Value, desk: &Desk) -> Vec<(f64, Option<f64>)> {
        let (across, up) = match self.curve.get().0 {
            "power" => ("secs", "watts"),
            _ => ("distances", "pace"),
        };
        let curve = &curve[self.curve.get().0];
        curve
            .nums(across)
            .into_iter()
            .zip(curve.nums(up))
            .filter_map(|(x, y)| {
                let x = x.filter(|x| *x > 0.0)?.log10();
                let y = y.filter(|y| *y > 0.0)?;
                Some((
                    x,
                    Some(if up == "pace" {
                        desk.units().speed(y)
                    } else {
                        y
                    }),
                ))
            })
            .collect()
    }

    fn draw_lines(&self, answer: &Value, desk: &Desk, frame: &mut Frame, area: Rect) {
        let unit = match self.curve.get().0 {
            "power" => "W",
            _ => desk.units().speed_unit(),
        };
        let [names, plot] =
            Layout::vertical([Constraint::Length(1), Constraint::Min(0)]).areas(area);
        let lines: Vec<Drawn> = answer
            .rows("curves")
            .iter()
            .zip(["The period before", "This period"])
            .enumerate()
            .map(|(at, (curve, name))| Drawn {
                name: name.to_owned(),
                latest: String::new(),
                hue: match (at, self.curve.get().0) {
                    (0, _) => Hue::Elevation,
                    (_, "power") => Hue::Power,
                    _ => Hue::Speed,
                },
                points: self.points(curve, desk),
            })
            .collect();
        frame.render_widget(legend(desk.paint, &lines), names);
        let along = |x: f64| {
            let value = Some(10f64.powf(x));
            match unit {
                "W" => hours(value),
                _ => desk.units().length(value),
            }
        };
        desk.chart(frame, plot, &lines, along, |v| {
            format!("{} {unit}", whole(v))
        });
    }
}

impl View for Curves {
    fn asks(&self, desk: &Desk) -> Vec<Ask> {
        vec![self.ask(desk)]
    }

    fn hint(&self) -> &'static str {
        "[ ] period  s curve"
    }

    fn key(&mut self, code: KeyCode, _: &Desk) -> Act {
        match code {
            KeyCode::Char('s') => self.curve.next(),
            code => self.days.turn(code),
        }
        Act::None
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let (_, sport, title) = self.curve.get();
        let title = format!("{title}, {}", period(self.days.get()));
        let inner = titled(desk.paint, frame, area, title);
        let key = self.ask(desk).key;
        if let Some(words) = desk.missing(&key) {
            return note(frame, inner, words);
        }
        let answer = desk.at(&key);
        let [plot, figures] =
            Layout::vertical([Constraint::Fill(1), Constraint::Fill(1)]).areas(inner);
        self.draw_lines(answer, desk, frame, plot);
        let rows = answer.rows("checkpoints").iter().map(|row| {
            let windows = row.rows("windows");
            let window = |at: usize| windows.get(at).unwrap_or(&Value::Null);
            let figure = |at: usize| best(&window(at)["effort"], sport, desk);
            let change = desk
                .units()
                .text(&window(1)["changeText"], "metricText", "imperialText")
                .unwrap_or_default();
            vec![checkpoint(row, desk), figure(1), figure(0), change]
        });
        let columns = [
            Column::text("", 13),
            Column::figure("This period"),
            Column::figure("The period before"),
            Column::figure("Change"),
        ];
        table(desk.paint, frame, figures, &columns, rows, None);
    }
}
