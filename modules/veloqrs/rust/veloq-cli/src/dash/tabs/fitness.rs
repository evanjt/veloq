//! Fitness, fatigue and the body's readings over a period, with the thresholds
//! and the hours of each week.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::text::{Line, Span};
use ratatui::widgets::Paragraph;
use serde_json::Value;
use veloq_link::window::{civil_from_days, wellness_params};

use super::{Act, Choice, FITNESS, Scroll, View, fitness_screen, period};
use crate::dash::app::{Ask, Desk, Hit};
use crate::dash::figures::{
    Read, count, day_number, hours, month_name, or_none, short_day, signed, spelled, whole,
    with_unit,
};
use crate::dash::palette::Hue;
use crate::dash::parts::{Drawn, bar, legend, note, spark, titled};

pub struct Fitness {
    days: Choice<i64>,
    weeks: Scroll,
}

impl Default for Fitness {
    fn default() -> Self {
        Self {
            days: Choice::of(&[42, 90, 180, 365], 1),
            weeks: Scroll::default(),
        }
    }
}

/// The wellness days of the `days` ending today.
pub(super) fn wellness(days: i64, desk: &Desk) -> Ask {
    Ask::new("fitness.wellness", wellness_params(desk.now, days as u32)).named(days)
}

/// Fitness, fatigue and form over the period, as the phone figures them.
pub(super) fn draw_load(days: i64, desk: &Desk, frame: &mut Frame, area: Rect) {
    let title = format!("Fitness and fatigue, {}", period(days));
    let inner = titled(desk.paint, frame, area, title);
    let key = wellness(days, desk).key;
    if let Some(words) = desk.missing(&key) {
        return note(frame, inner, words);
    }
    let answer = desk.at(&key);
    let held = answer.rows("days");
    let dated: Vec<(usize, f64)> = held
        .iter()
        .enumerate()
        .filter_map(|(at, day)| Some((at, day_number(day.word("date"))? as f64)))
        .collect();
    let line = |name: &str, hue: Hue, texts: &str, value: &dyn Fn(usize) -> Option<f64>| {
        let latest = answer
            .rows(texts)
            .iter()
            .rev()
            .find_map(Value::as_str)
            .unwrap_or_default();
        Drawn {
            name: name.to_owned(),
            latest: latest.to_owned(),
            hue,
            points: dated.iter().map(|(at, date)| (*date, value(*at))).collect(),
        }
    };
    let form = answer.nums("form");
    let lines = [
        line("Fitness", Hue::Fitness, "fitnessText", &|at| {
            held[at].num("ctl")
        }),
        line("Fatigue", Hue::Fatigue, "fatigueText", &|at| {
            held[at].num("atl")
        }),
        line("Form", Hue::Form, "formText", &|at| {
            form.get(at).copied().flatten()
        }),
    ];
    let along = |x: f64| {
        let (_, month, day) = civil_from_days(x.round() as i64);
        format!("{day} {}", month_name(month))
    };
    let [names, plot] = Layout::vertical([Constraint::Length(1), Constraint::Min(0)]).areas(inner);
    frame.render_widget(legend(desk.paint, &lines), names);
    desk.chart(frame, plot, &lines, along, whole);
}

impl Fitness {
    fn draw_body(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let inner = titled(desk.paint, frame, area, "Body");
        let key = wellness(self.days.get(), desk).key;
        if let Some(words) = desk.missing(&key) {
            return note(frame, inner, words);
        }
        let days = desk.at(&key).rows("days");
        let units = desk.units();
        let width = usize::from(inner.width).saturating_sub(14 + 10);
        let line = |name: &str, member: &str, hue, text: &dyn Fn(Option<f64>) -> String| {
            let values: Vec<Option<f64>> = days.iter().map(|day| day.num(member)).collect();
            let latest = values.iter().rev().copied().flatten().next();
            Line::from(vec![
                Span::from(format!("{name:<13} {:>8} ", text(latest))),
                Span::styled(spark(&values, width), desk.paint.fg(hue)),
            ])
        };
        let lines = vec![
            line("HRV", "hrv", Hue::Speed, &|v| with_unit(v, "ms")),
            line("Resting heart", "restingHr", Hue::HeartRate, &|v| {
                with_unit(v, "bpm")
            }),
            line("Sleep", "sleepSecs", Hue::Cadence, &hours),
            line("Weight", "weight", Hue::Elevation, &|v| units.weight(v)),
        ];
        frame.render_widget(Paragraph::new(lines), inner);
    }

    fn draw_thresholds(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let inner = titled(desk.paint, frame, area, "Thresholds");
        if let Some(words) = desk.missing(FITNESS) {
            return note(frame, inner, words);
        }
        let screen = desk.at(FITNESS);
        let trend = &screen["ftpTrend"];
        let step = trend.num("deltaWatts").map_or_else(String::new, |watts| {
            format!(
                "  {} in {} days",
                signed(watts, " W"),
                count(trend.num("lookbackDays"))
            )
        });
        let mut lines = vec![Line::from(format!(
            "Estimated FTP    {}{step}",
            with_unit(trend.num("latestFtp"), "W")
        ))];
        let days = self.days.get() as f64;
        let paces = screen
            .rows("thresholdPaces")
            .iter()
            .find(|span| span.num("days") == Some(days))
            .unwrap_or(&Value::Null);
        for (name, member) in [("Running pace", "run"), ("Swimming pace", "swim")] {
            let pace = desk
                .units()
                .text(&paces[member], "metricText", "imperialText")
                .map_or_else(
                    || count(None),
                    |text| format!("{text} {}", desk.units().pace_unit(member)),
                );
            lines.push(Line::from(format!("{name:<16} {pace}")));
        }
        let history: Vec<Option<f64>> = trend
            .rows("history")
            .iter()
            .map(|point| point.num("value"))
            .collect();
        let width = usize::from(inner.width).saturating_sub(17);
        lines.push(Line::from(vec![
            Span::from("FTP estimates    "),
            Span::styled(spark(&history, width), desk.paint.fg(Hue::Power)),
        ]));
        frame.render_widget(Paragraph::new(lines), inner);
    }
}

/// The cells of the longest week's bar.
const BAR: usize = 20;

fn draw_weeks(desk: &Desk, scroll: &Scroll, frame: &mut Frame, area: Rect) {
    desk.hit(area, Hit::Pane(1));
    let inner = titled(desk.paint, frame, area, "Hours a week");
    if let Some(words) = desk.missing(FITNESS) {
        return note(frame, inner, words);
    }
    let weeks = desk.at(FITNESS).rows("weeklyHours");
    if weeks.is_empty() {
        return note(frame, inner, "No activity yet.");
    }
    let total = |week: &Value| -> f64 {
        week.rows("hours")
            .iter()
            .filter_map(|family| family.num("hours"))
            .sum()
    };
    let most = weeks.iter().map(total).fold(0.0, f64::max);
    let lines: Vec<Line> = weeks
        .iter()
        .rev()
        .map(|week| {
            let mut spans = vec![Span::from(format!(
                "{}  ",
                short_day(week.word("weekStart"))
            ))];
            let mut drawn = 0;
            let mut words = Vec::new();
            for family in week.rows("hours") {
                let paint = desk.paint.fg(Hue::sport(family.word("family")));
                let share = family.num("hours").unwrap_or(0.0) / most;
                let part = bar(share, BAR);
                drawn += part.chars().count();
                spans.push(Span::styled(part, paint));
                let time = or_none(family.num("hours"), |h| hours(Some(h * 3_600.0)));
                let said = format!("{} {time}", spelled(family.word("family")));
                words.push(Span::styled(said, paint));
                words.push(Span::from(", "));
            }
            words.pop();
            spans.push(Span::from(" ".repeat(BAR.saturating_sub(drawn) + 1)));
            spans.extend(words);
            Line::from(spans)
        })
        .collect();
    scroll.draw(frame, inner, lines);
}

impl View for Fitness {
    fn asks(&self, desk: &Desk) -> Vec<Ask> {
        vec![wellness(self.days.get(), desk), fitness_screen(desk)]
    }

    fn hint(&self) -> &'static str {
        "[ ] period"
    }

    fn key(&mut self, code: KeyCode, _: &Desk) -> Act {
        self.days.turn(code);
        Act::None
    }

    fn wheel(&mut self, pane: u8, down: bool, _: &Desk) {
        if pane == 1 {
            self.weeks.wheel(down);
        }
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let [load, middle, weeks] = Layout::vertical([
            Constraint::Fill(2),
            Constraint::Length(5),
            Constraint::Fill(1),
        ])
        .areas(area);
        draw_load(self.days.get(), desk, frame, load);
        let [body, _, thresholds] = Layout::horizontal([
            Constraint::Fill(1),
            Constraint::Length(1),
            Constraint::Fill(1),
        ])
        .areas(middle);
        self.draw_body(desk, frame, body);
        self.draw_thresholds(desk, frame, thresholds);
        draw_weeks(desk, &self.weeks, frame, weeks);
    }
}
