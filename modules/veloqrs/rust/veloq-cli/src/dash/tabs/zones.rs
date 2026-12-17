//! The time in each heart rate and power zone of a sport over a period.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::text::{Line, Span};
use ratatui::widgets::Paragraph;
use serde_json::json;

use super::{Act, Choice, View, period};
use crate::dash::app::{Ask, Desk};
use crate::dash::asks::span;
use crate::dash::figures::{Read, count, hours};
use crate::dash::palette::Hue;
use crate::dash::parts::{bar, note, titled};

const SPORTS: [&str; 5] = ["Ride", "Run", "Swim", "Walk", "NordicSki"];
const KINDS: [(&str, &str); 2] = [("hr", "Heart rate"), ("power", "Power")];

pub struct Zones {
    sport: Choice<&'static str>,
    days: Choice<i64>,
}

impl Default for Zones {
    fn default() -> Self {
        Self {
            sport: Choice::of(&SPORTS, 0),
            days: Choice::of(&[7, 28, 90, 365], 2),
        }
    }
}

impl Zones {
    fn ask(&self, kind: &str, desk: &Desk) -> Ask {
        let (sport, days) = (self.sport.get(), self.days.get());
        let (start, end) = span(desk.now, days, 0);
        Ask::new(
            "fitness.zones",
            json!({
                "sportType": sport,
                "zoneType": kind,
                "startTs": start as f64,
                "endTs": end as f64,
            }),
        )
        .named(format!("{kind}:{sport}:{days}"))
    }

    fn draw_kind(&self, kind: &str, title: &str, desk: &Desk, frame: &mut Frame, area: Rect) {
        let title = format!("{title}, {}, {}", self.sport.get(), period(self.days.get()));
        let inner = titled(desk.paint, frame, area, title);
        let key = self.ask(kind, desk).key;
        if let Some(words) = desk.missing(&key) {
            return note(frame, inner, words);
        }
        let answer = desk.at(&key);
        let (seconds, shares) = (answer.nums("seconds"), answer.nums("shares"));
        if !seconds.iter().flatten().any(|seconds| *seconds > 0.0) {
            return note(frame, inner, "No time in zones for this period.");
        }
        let names = answer.rows("names");
        let width = usize::from(inner.width).saturating_sub(22 + 10 + 6);
        let lines: Vec<Line> = seconds
            .iter()
            .enumerate()
            .filter(|(at, seconds)| *at < names.len() || seconds.is_some_and(|held| held > 0.0))
            .map(|(at, seconds)| {
                let name = names
                    .get(at)
                    .and_then(|name| name.as_str())
                    .map_or_else(|| format!("Zone {}", at + 1), str::to_owned);
                let share = shares.get(at).copied().flatten();
                let name: String = name.chars().take(20).collect();
                let zone = desk.paint.fg(Hue::Zone(at));
                Line::from(vec![
                    Span::from(format!(
                        "{name:<21} {:>8} {:>4}% ",
                        hours(*seconds),
                        count(share),
                    )),
                    Span::styled(bar(share.unwrap_or(0.0) / 100.0, width), zone),
                ])
            })
            .collect();
        frame.render_widget(Paragraph::new(lines), inner);
    }
}

impl View for Zones {
    fn asks(&self, desk: &Desk) -> Vec<Ask> {
        KINDS.map(|(kind, _)| self.ask(kind, desk)).into()
    }

    fn hint(&self) -> &'static str {
        "[ ] period  s sport"
    }

    fn key(&mut self, code: KeyCode, _: &Desk) -> Act {
        match code {
            KeyCode::Char('s') => self.sport.next(),
            code => self.days.turn(code),
        }
        Act::None
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let halves: [Rect; 2] =
            Layout::vertical([Constraint::Fill(1), Constraint::Fill(1)]).areas(area);
        for ((kind, title), area) in KINDS.into_iter().zip(halves) {
            self.draw_kind(kind, title, desk, frame, area);
        }
    }
}
