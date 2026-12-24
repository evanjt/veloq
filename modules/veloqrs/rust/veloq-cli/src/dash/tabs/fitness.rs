//! Fitness, fatigue and the body's readings over a period, with the thresholds
//! and the hours of each week.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::text::{Line, Span};
use ratatui::widgets::Paragraph;
use serde_json::Value;
use veloq_link::window::{civil_from_days, day_of, wellness_params};

use super::{Act, Choice, FITNESS, Scroll, View, fitness_screen, period};
use crate::dash::app::{Ask, Desk, Hit};
use crate::dash::figures::{
    NONE, Read, count, day_number, hours, month_name, or_none, short_day, signed, spelled, whole,
    with_unit,
};
use crate::dash::palette::Hue;
use crate::dash::parts::{Measure, bar, headed, note, spark, titled};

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

/// A value for each day from the first the phone answered to the last, none for
/// a day it left out, with the number of the first.
fn daily(days: &[Value], value: impl Fn(usize) -> Option<f64>) -> (i64, Vec<Option<f64>>) {
    let dated: Vec<(usize, i64)> = days
        .iter()
        .enumerate()
        .filter_map(|(at, day)| Some((at, day_number(day.word("date"))?)))
        .collect();
    let first = dated.iter().map(|(_, date)| *date).min().unwrap_or(0);
    let last = dated.iter().map(|(_, date)| *date).max().unwrap_or(first);
    let len = usize::try_from(last - first).unwrap_or(0) + 1;
    let mut values = vec![None; if dated.is_empty() { 0 } else { len }];
    for (at, date) in dated {
        if let Some(held) = values.get_mut(usize::try_from(date - first).unwrap_or(0)) {
            *held = value(at);
        }
    }
    (first, values)
}

/// The day and month `at` days after day number `first`.
fn day_after(first: i64, at: usize) -> String {
    let (_, month, day) = civil_from_days(first + at as i64);
    format!("{day} {}", month_name(month))
}

/// Fitness, fatigue and form over the period, as the phone figures them, one
/// above the other on the same days.
pub(super) fn draw_load(days: i64, desk: &Desk, frame: &mut Frame, area: Rect) {
    let key = wellness(days, desk).key;
    if let Some(words) = desk.missing(&key) {
        let below = headed(
            frame,
            area,
            "Fitness and fatigue",
            Vec::new(),
            &period(days),
        );
        return note(frame, below, words);
    }
    let answer = desk.at(&key);
    let held = answer.rows("days");
    let form = answer.nums("form");
    let latest = |texts: &str| {
        answer
            .rows(texts)
            .iter()
            .rev()
            .find_map(Value::as_str)
            .unwrap_or(NONE)
            .to_owned()
    };
    let measure = |name: &str, hue, texts: &str, signed, value: &dyn Fn(usize) -> Option<f64>| {
        let (first, values) = daily(held, value);
        let measure = Measure {
            name: name.to_owned(),
            latest: latest(texts),
            period: period(days),
            hue,
            values,
            signed,
            said: &whole,
        };
        (first, measure)
    };
    let (first, fitness) = measure("Fitness", Hue::Fitness, "fitnessText", false, &|at| {
        held[at].num("ctl")
    });
    let (_, fatigue) = measure("Fatigue", Hue::Fatigue, "fatigueText", false, &|at| {
        held[at].num("atl")
    });
    let (_, form) = measure("Form", Hue::Form, "formText", true, &|at| {
        form.get(at).copied().flatten()
    });
    if fitness.values.iter().all(Option::is_none) {
        return note(frame, area, "Nothing to draw for this period.");
    }
    desk.areas(frame, area, &[fitness, fatigue, form], |at| {
        day_after(first, at)
    });
}

/// A reading of the body by its member of a day.
type Reading<'a> = (&'a str, &'a str, Hue, &'a dyn Fn(f64) -> String);

impl Fitness {
    fn draw_body(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let inner = titled(desk.paint, frame, area, "Body");
        let key = wellness(self.days.get(), desk).key;
        if let Some(words) = desk.missing(&key) {
            return note(frame, inner, words);
        }
        let days = desk.at(&key).rows("days");
        let units = desk.units();
        let ms = |v| with_unit(Some(v), "ms");
        let bpm = |v| with_unit(Some(v), "bpm");
        let sleep = |v| hours(Some(v));
        let weight = |v| units.weight(Some(v));
        let readings: [Reading; 4] = [
            ("HRV", "hrv", Hue::Speed, &ms),
            ("Resting heart", "restingHr", Hue::HeartRate, &bpm),
            ("Sleep", "sleepSecs", Hue::Cadence, &sleep),
            ("Weight", "weight", Hue::Elevation, &weight),
        ];
        let rows: [Rect; 2] = Layout::vertical([Constraint::Fill(1); 2])
            .spacing(u16::from(inner.height >= 7))
            .areas(inner);
        let cells = rows.iter().flat_map(|row| {
            let halves: [Rect; 2] = Layout::horizontal([Constraint::Fill(1); 2])
                .spacing(2)
                .areas(*row);
            halves
        });
        for ((name, member, hue, said), cell) in readings.into_iter().zip(cells) {
            let (first, values) = daily(days, |at| days[at].num(member));
            let newest = values.iter().rev().copied().flatten().next();
            let measure = Measure {
                name: name.to_owned(),
                latest: newest.map_or_else(|| NONE.to_owned(), said),
                period: period(self.days.get()),
                hue,
                values,
                signed: false,
                said,
            };
            desk.areas(frame, cell, &[measure], |at| day_after(first, at));
        }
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
    let today = day_of(desk.now);
    let lines: Vec<Line> = weeks
        .iter()
        .rev()
        .map(|week| {
            let mut spans = vec![Span::from(format!(
                "{}  ",
                short_day(week.word("weekStart"), &today)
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
            Constraint::Length(if area.height >= 30 { 8 } else { 7 }),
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
