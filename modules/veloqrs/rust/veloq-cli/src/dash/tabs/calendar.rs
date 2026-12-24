//! Five weeks of days, with what was done in each against what was planned, and
//! the chosen week's activities and planned events beside the fortnight ahead.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::Stylize;
use ratatui::text::{Line, Span};
use serde_json::{Value, json};
use veloq_link::window::{day_of, end_of_day, start_of_day};

use super::{Act, Cursor, Scroll, View};
use crate::dash::app::{Ask, Desk, Hit};
use crate::dash::asks::DAY;
use crate::dash::figures::{Read, count, day_number, hours, short_day, whole};
use crate::dash::palette::Hue;
use crate::dash::parts::{Column, Total, bar, note, titled};

/// The weeks drawn at once, and how many of them lie behind the one now.
const WEEKS: i64 = 5;
const BEHIND: i64 = 3;

/// How far ahead the planned events are listed, in days.
const AHEAD: i64 = 14;

pub struct Calendar {
    /// Weeks moved from where the calendar opens.
    moved: i64,
    chosen: Cursor,
    week: Scroll,
    ahead: Scroll,
}

impl Default for Calendar {
    fn default() -> Self {
        Self {
            moved: 0,
            chosen: Cursor::of(BEHIND as usize),
            week: Scroll::default(),
            ahead: Scroll::default(),
        }
    }
}

/// The first second of the Monday of the week `now` is in.
fn monday(now: i64) -> i64 {
    let days = now.div_euclid(DAY);
    (days - (days + 3).rem_euclid(7)) * DAY
}

const PLANNED: &str = "insights.plannedEvents";

fn planned(desk: &Desk) -> Ask {
    Ask::new(
        PLANNED,
        json!({
            "oldestTs": start_of_day(desk.now) as f64,
            "newestTs": end_of_day(desk.now + AHEAD * DAY) as f64,
        }),
    )
}

/// An event's name with its planned time and load.
fn event_line(event: &Value) -> String {
    let mut text = event.word("name").to_owned();
    if event.num("movingTime").is_some() {
        text += &format!("  {}", hours(event.num("movingTime")));
    }
    if event.num("trainingLoad").is_some() {
        text += &format!("  load {}", count(event.num("trainingLoad")));
    }
    text
}

impl Calendar {
    fn screen(&self, desk: &Desk) -> Ask {
        let first = monday(desk.now) + (self.moved - BEHIND) * 7 * DAY;
        Ask::new(
            "calendar.screen",
            json!({
                "oldest": day_of(first),
                "newest": day_of(first + (WEEKS * 7 - 1) * DAY),
                "nowWallSeconds": desk.now as f64,
                "grain": "days",
            }),
        )
        .named(self.moved)
    }

    fn draw_weeks(&self, answer: &Value, desk: &Desk, frame: &mut Frame, area: Rect) {
        let title = "Load each day, ○ planned and not done";
        let inner = titled(desk.paint, frame, area, title);
        let load = |week: &Value| week["comparison"]["currentStats"].num("totalTss");
        let most = answer
            .rows("weeks")
            .iter()
            .filter_map(load)
            .fold(0.0, f64::max);
        let today = answer.word("today");
        let rows = answer.rows("weeks").iter().map(|week| {
            let done = &week["comparison"]["currentStats"];
            let mut cells = vec![short_day(week.word("start"), today)];
            let start = day_number(week.word("start"));
            cells.extend((0..7).map(|weekday| {
                let date = start.map(|start| start + weekday);
                days_of(answer, week)
                    .find(|day| date.is_some() && day_number(day.word("date")) == date)
                    .map_or_else(String::new, |day| day_cell(day, today))
            }));
            let mut cells: Vec<Line> = cells.into_iter().map(Line::from).collect();
            let share = load(week).unwrap_or(0.0) / most;
            cells.push(Line::styled(bar(share, 6), desk.paint.fg(Hue::Fitness)));
            cells.push(Line::from(format!(
                "{} {:>4}",
                hours(done.num("totalDuration")),
                count(done.num("totalTss"))
            )));
            cells.push(Line::from(format!(
                "{} {:>4}",
                hours(week.num("plannedDuration")),
                count(week.num("plannedLoad"))
            )));
            cells
        });
        let columns = [
            Column::word("Week"),
            Column::figure("Mon"),
            Column::figure("Tue"),
            Column::figure("Wed"),
            Column::figure("Thu"),
            Column::figure("Fri"),
            Column::figure("Sat"),
            Column::figure("Sun"),
            Column::word(""),
            Column::figure("Done, load"),
            Column::figure("Planned, load"),
        ];
        let weeks = answer.rows("weeks").len();
        desk.list(frame, inner, &columns, rows, self.chosen.place(weeks));
    }

    fn draw_week(&self, answer: &Value, desk: &Desk, frame: &mut Frame, area: Rect) {
        let weeks = answer.rows("weeks");
        let Some(week) = self.chosen.at(weeks.len()).map(|at| &weeks[at]) else {
            return;
        };
        let today = answer.word("today");
        let title = format!(
            "{} to {}",
            short_day(week.word("start"), today).trim_start(),
            short_day(week.word("end"), today).trim_start()
        );
        desk.hit(area, Hit::Pane(1));
        let inner = titled(desk.paint, frame, area, title);
        let lines: Vec<Line> = days_of(answer, week)
            .flat_map(|day| {
                let date = short_day(day.word("date"), today);
                let done = day.rows("activities").iter().map({
                    let date = date.clone();
                    move |activity| {
                        let sport = desk.paint.fg(Hue::sport(activity.word("sportType")));
                        Line::from(vec![
                            Span::styled(format!("{date}  "), sport),
                            Span::from(format!(
                                "{}  {}  {}",
                                activity.word("name"),
                                hours(activity.num("movingTime")),
                                desk.units().distance(activity.num("distance")),
                            )),
                        ])
                    }
                });
                let owed = day
                    .rows("events")
                    .iter()
                    .filter(|event| event.word("pairedActivityId").is_empty())
                    .map(move |event| Line::from(format!("{date}  ○ {}", event_line(event))).dim());
                done.chain(owed).collect::<Vec<_>>()
            })
            .collect();
        if lines.is_empty() {
            let words = if plan_reaches(answer, week.word("end")) {
                "Nothing done or planned."
            } else {
                "Nothing done. The phone holds no plan here."
            };
            return note(frame, inner, words);
        }
        self.week.draw(frame, inner, lines);
    }
}

/// The load done each week of the window, a week still to come having none.
fn draw_loads(answer: &Value, desk: &Desk, frame: &mut Frame, area: Rect) {
    let today = answer.word("today");
    let totals: Vec<Total> = answer
        .rows("weeks")
        .iter()
        .map(|week| Total {
            period: short_day(week.word("start"), today).trim_start().to_owned(),
            value: week["comparison"]["currentStats"]
                .num("totalTss")
                .filter(|_| week.word("start") <= today),
        })
        .collect();
    // A blank row parts the bars from the days above them.
    let below = Rect {
        y: area.y.saturating_add(1).min(area.bottom()),
        height: area.height.saturating_sub(1),
        ..area
    };
    let span = format!("{} weeks", totals.len());
    desk.bars(
        frame,
        below,
        "Weekly load",
        Hue::Fitness,
        &totals,
        &span,
        whole,
        whole,
    );
}

/// Whether the plans on the phone span `date`. One outside them was never
/// fetched, so an empty day there may still hold one.
fn plan_reaches(answer: &Value, date: &str) -> bool {
    let window = &answer["plannedWindow"];
    let (oldest, newest) = (window.word("oldest"), window.word("newest"));
    !oldest.is_empty() && oldest <= date && date <= newest
}

/// The days of a week that the window holds.
fn days_of<'a>(answer: &'a Value, week: &'a Value) -> impl Iterator<Item = &'a Value> {
    answer.rows("days").iter().filter(|day| {
        let date = day.word("date");
        !date.is_empty() && date >= week.word("start") && date <= week.word("end")
    })
}

/// A day as its load, or a dot for an activity with none, with what is still
/// planned marked and today in brackets.
fn day_cell(day: &Value, today: &str) -> String {
    let load = &day["load"];
    let done = match (load.num("total"), load.num("activityCount")) {
        (Some(total), _) => count(Some(total)),
        (None, Some(activities)) if activities > 0.0 => "·".to_owned(),
        _ => String::new(),
    };
    let owed = day
        .rows("events")
        .iter()
        .any(|event| event.word("pairedActivityId").is_empty() && event.word("category") != "note");
    let cell = format!("{done}{}", if owed { "○" } else { "" });
    if day.word("date") == today {
        format!("[{cell}]")
    } else {
        cell
    }
}

fn draw_ahead(desk: &Desk, scroll: &Scroll, frame: &mut Frame, area: Rect) {
    desk.hit(area, Hit::Pane(2));
    let inner = titled(desk.paint, frame, area, "Planned, next 14 days");
    if let Some(words) = desk.missing(PLANNED) {
        return note(frame, inner, words);
    }
    let events = desk.at(PLANNED).rows("events");
    if events.is_empty() {
        return note(frame, inner, "Nothing planned.");
    }
    let today = day_of(desk.now);
    let lines: Vec<Line> = events
        .iter()
        .map(|event| {
            let day = short_day(event.word("day"), &today);
            let paired = !event.word("pairedActivityId").is_empty();
            let mark = if paired { "✓" } else { "○" };
            Line::from(format!("{day}  {mark} {}", event_line(event)))
        })
        .collect();
    scroll.draw(frame, inner, lines);
}

impl View for Calendar {
    fn asks(&self, desk: &Desk) -> Vec<Ask> {
        vec![self.screen(desk), planned(desk)]
    }

    fn hint(&self) -> &'static str {
        "↑↓ week  [ ] four weeks"
    }

    fn key(&mut self, code: KeyCode, desk: &Desk) -> Act {
        match code {
            KeyCode::Char('[') => self.moved -= 4,
            KeyCode::Char(']') => self.moved += 4,
            code => {
                let weeks = desk.at(&self.screen(desk).key).rows("weeks").len();
                if weeks > 0 {
                    self.chosen.turn(code, weeks);
                }
            }
        }
        Act::None
    }

    fn click(&mut self, row: usize, _: &Desk) -> Act {
        self.chosen.chosen = row;
        Act::None
    }

    fn wheel(&mut self, pane: u8, down: bool, desk: &Desk) {
        match pane {
            0 => {
                self.key(if down { KeyCode::Down } else { KeyCode::Up }, desk);
            }
            1 => self.week.wheel(down),
            _ => self.ahead.wheel(down),
        }
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let key = self.screen(desk).key;
        if let Some(words) = desk.missing(&key) {
            return note(frame, area, words);
        }
        let answer = desk.at(&key);
        let tall = area.height >= WEEKS as u16 + 2 + 14;
        let [weeks, loads, rest] = Layout::vertical([
            Constraint::Length(WEEKS as u16 + 2),
            Constraint::Length(if tall { 7 } else { 0 }),
            Constraint::Min(0),
        ])
        .areas(area);
        self.draw_weeks(answer, desk, frame, weeks);
        draw_loads(answer, desk, frame, loads);
        let [week, _, ahead] = Layout::horizontal([
            Constraint::Fill(1),
            Constraint::Length(1),
            Constraint::Fill(1),
        ])
        .areas(rest);
        self.draw_week(answer, desk, frame, week);
        draw_ahead(desk, &self.ahead, frame, ahead);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_week_starts_on_its_monday() {
        for (day, start) in [
            (1_718_182_800, "2024-06-10"),
            (1_717_977_600, "2024-06-10"),
            (1_717_977_599, "2024-06-03"),
        ] {
            assert_eq!(day_of(monday(day)), start);
        }
    }

    #[test]
    fn a_day_cell_shows_load_what_is_owed_and_today() {
        let day = json!({
            "date": "2024-06-12",
            "load": { "total": 88.0, "activityCount": 1 },
            "events": [{ "name": "Tempo", "category": "workout", "pairedActivityId": null }],
        });
        assert_eq!(day_cell(&day, "2024-06-12"), "[88○]");
        assert_eq!(day_cell(&day, "2024-06-13"), "88○");
        let unloaded = json!({ "load": { "total": null, "activityCount": 1 } });
        assert_eq!(day_cell(&unloaded, "2024-06-13"), "·");
    }
}
