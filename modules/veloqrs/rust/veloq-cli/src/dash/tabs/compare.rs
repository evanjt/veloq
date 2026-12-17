//! The activities marked in the feed, their streams on one grid the phone
//! resampled.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::Stylize;
use ratatui::text::Span;
use ratatui::widgets::{Paragraph, Wrap};
use serde_json::{Value, json};

use super::{Act, Choice, View};
use crate::dash::app::{Ask, Desk, Hit};
use crate::dash::figures::{Read, Units, clock, floats32, whole};
use crate::dash::palette::Hue;
use crate::dash::parts::{Drawn, bounds, headed, legend, note};

/// A stream by its name in the ask and its title.
const SERIES: [(&str, &str); 4] = [
    ("velocity", "Speed"),
    ("heartrate", "Heart rate"),
    ("watts", "Power"),
    ("altitude", "Altitude"),
];

/// The grid points asked for, two for each column of a wide terminal.
const POINTS: usize = 400;

/// The least height a chart is drawn in.
const CHART: u16 = 6;

pub struct Compare {
    axis: Choice<&'static str>,
    /// The first chart in sight when not all of them fit.
    first: usize,
}

impl Default for Compare {
    fn default() -> Self {
        Self {
            axis: Choice::of(&["distance", "time"], 0),
            first: 0,
        }
    }
}

/// The scale and unit a stream is read in.
fn scale(series: &str, units: Units) -> (Box<dyn Fn(f64) -> f64>, &'static str) {
    match series {
        "velocity" => (Box::new(move |v| units.speed(v)), units.speed_unit()),
        "altitude" => (Box::new(move |v| units.altitude(v)), units.altitude_unit()),
        "heartrate" => (Box::new(|v| v), "bpm"),
        _ => (Box::new(|v| v), "W"),
    }
}

impl Compare {
    fn ask(&self, desk: &Desk) -> Option<Ask> {
        if desk.marked.len() < 2 {
            return None;
        }
        let ids: Vec<&str> = desk.marked.iter().map(|each| each.id.as_str()).collect();
        let axis = self.axis.get();
        let params = json!({
            "ids": ids,
            "axis": axis,
            "types": SERIES.map(|(series, _)| series),
            "points": POINTS,
        });
        Some(Ask::new("compare.series", params).named(format!("{axis}:{}", ids.join(","))))
    }

    /// One stream's line for each activity that has it, in the activity's colour.
    fn lines(series: &str, answer: &Value, desk: &Desk) -> Vec<Drawn> {
        let xs = floats32(answer.word("xs"));
        let (read, _) = scale(series, desk.units());
        desk.marked
            .iter()
            .enumerate()
            .filter_map(|(at, marked)| {
                let line = answer
                    .rows("activities")
                    .iter()
                    .find(|each| each.word("id") == marked.id)?
                    .rows("lines")
                    .iter()
                    .find(|line| line.word("series") == series)?;
                let points: Vec<(f64, Option<f64>)> = xs
                    .iter()
                    .zip(floats32(line.word("values")))
                    .filter_map(|(x, y)| Some(((*x)?, y.map(&read))))
                    .collect();
                points.iter().any(|(_, y)| y.is_some()).then(|| Drawn {
                    name: marked.name.clone(),
                    latest: String::new(),
                    hue: Hue::Series(at),
                    points,
                })
            })
            .collect()
    }
}

impl View for Compare {
    fn asks(&self, desk: &Desk) -> Vec<Ask> {
        self.ask(desk).into_iter().collect()
    }

    fn hint(&self) -> &'static str {
        "a axis  ↑↓ charts  x clear marks"
    }

    fn key(&mut self, code: KeyCode, _: &Desk) -> Act {
        match code {
            KeyCode::Char('a') => self.axis.next(),
            KeyCode::Char('x') => return Act::Unmark,
            KeyCode::Down => self.first = (self.first + 1).min(SERIES.len() - 1),
            KeyCode::Up => self.first = self.first.saturating_sub(1),
            _ => {}
        }
        Act::None
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        desk.hit(area, Hit::Pane(0));
        let Some(ask) = self.ask(desk) else {
            let marked = desk.marked.len();
            let words = format!(
                "Compare draws activities on one grid. Mark two to ten in Activities with \
                 Space; {marked} marked so far."
            );
            return frame.render_widget(Paragraph::new(words).wrap(Wrap { trim: true }), area);
        };
        let named: Vec<Drawn> = desk
            .marked
            .iter()
            .enumerate()
            .map(|(at, marked)| Drawn {
                name: marked.name.clone(),
                latest: String::new(),
                hue: Hue::Series(at),
                points: Vec::new(),
            })
            .collect();
        let names = Paragraph::new(legend(desk.paint, &named)).wrap(Wrap { trim: true });
        let [top, rest] = Layout::vertical([
            Constraint::Length(if area.height > 12 { 2 } else { 1 }),
            Constraint::Min(0),
        ])
        .areas(area);
        frame.render_widget(names, top);
        if let Some(words) = desk.missing(&ask.key) {
            return note(frame, rest, words);
        }
        let answer = desk.at(&ask.key);
        let held: Vec<_> = SERIES
            .iter()
            .map(|(series, title)| (series, title, Self::lines(series, answer, desk)))
            .filter(|(.., lines)| !lines.is_empty())
            .collect();
        if held.is_empty() {
            return note(frame, rest, "These activities hold no streams to compare.");
        }
        let shown = usize::from(rest.height / CHART).clamp(1, held.len());
        let first = self.first.min(held.len() - shown);
        let areas = Layout::vertical(vec![Constraint::Fill(1); shown]).split(rest);
        let along = |x: f64| {
            let value = Some(x);
            match self.axis.get() {
                "time" => clock(value),
                _ => desk.units().distance(value),
            }
        };
        for ((series, title, lines), area) in held.iter().skip(first).zip(areas.iter()) {
            let (_, unit) = scale(series, desk.units());
            let newest = lines.iter().flat_map(|line| {
                let value = line.points.iter().rev().find_map(|(_, y)| *y);
                value.map(|value| {
                    Span::styled(format!("{}  ", whole(value)), desk.paint.fg(line.hue)).bold()
                })
            });
            let end = bounds(
                lines
                    .iter()
                    .flat_map(|line| line.points.iter().map(|p| p.0)),
            )
            .map_or_else(String::new, |(_, end)| along(end));
            let name = format!("{title} ({unit})");
            let inner = headed(frame, *area, &name, newest.collect(), &end);
            desk.chart(frame, inner, lines, along, whole);
        }
    }
}
