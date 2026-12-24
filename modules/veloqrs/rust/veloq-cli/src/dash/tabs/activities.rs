//! The feed, searched, filtered and ordered, beside the chosen activity's
//! figures, streams, laps and sections.

use std::cell::Cell;

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::Stylize;
use ratatui::text::{Line, Span};
use ratatui::widgets::Paragraph;
use serde_json::{Value, json};
use veloq_link::window::day_of;

use super::{Act, Choice, Cursor, Pages, View};
use crate::dash::app::{Ask, Desk, Hit, Marked};
use crate::dash::asks::PAGE;
use crate::dash::figures::{
    Read, Units, clock, count, floats64, hours, many, or_none, short_day, spelled,
    titled as raised, whole, with_unit,
};
use crate::dash::palette::Hue;
use crate::dash::parts::{Column, Measure, bounds, note, spark, table, titled};

/// The sport families a feed is narrowed to, empty for every one.
const FAMILIES: [&str; 8] = [
    "", "ride", "run", "water", "foot", "winter", "strength", "other",
];
const ORDERS: [(&str, &str); 5] = [
    ("date", "newest first"),
    ("distance", "longest first"),
    ("movingTime", "by time"),
    ("elevationGain", "by climb"),
    ("trainingLoad", "by load"),
];

/// A stream by its name in the ask, its member in the answer and its title.
struct Stream {
    asked: &'static str,
    answered: &'static str,
    title: &'static str,
    hue: Hue,
}

/// The least height the side of the list draws each stream as a plot in.
const PLOTTED: u16 = 32;

const STREAMS: [Stream; 5] = [
    Stream {
        asked: "heartrate",
        answered: "heartrate",
        title: "Heart rate",
        hue: Hue::HeartRate,
    },
    Stream {
        asked: "watts",
        answered: "watts",
        title: "Power",
        hue: Hue::Power,
    },
    Stream {
        asked: "cadence",
        answered: "cadence",
        title: "Cadence",
        hue: Hue::Cadence,
    },
    Stream {
        asked: "altitude",
        answered: "altitude",
        title: "Altitude",
        hue: Hue::Elevation,
    },
    Stream {
        asked: "velocity_smooth",
        answered: "velocitySmooth",
        title: "Speed",
        hue: Hue::Speed,
    },
];

impl Stream {
    /// The stream's samples in the unit they are read in, with that unit.
    fn read(&self, streams: &Value, units: Units) -> (Vec<Option<f64>>, &'static str) {
        let samples = floats64(streams.word(self.answered)).into_iter();
        match self.asked {
            "heartrate" => (samples.collect(), "bpm"),
            "watts" => (samples.collect(), "W"),
            "cadence" => (samples.collect(), "per min"),
            "altitude" => (
                samples.map(|v| v.map(|v| units.altitude(v))).collect(),
                units.altitude_unit(),
            ),
            _ => (
                samples.map(|v| v.map(|v| units.speed(v))).collect(),
                units.speed_unit(),
            ),
        }
    }
}

pub struct Activities {
    words: String,
    family: Choice<&'static str>,
    order: Choice<(&'static str, &'static str)>,
    cursor: Cursor,
    pages: Pages,
    /// Whether the chosen activity has the whole tab.
    whole: bool,
    /// How far the chosen activity's laps are scrolled.
    laps: Cell<usize>,
}

impl Default for Activities {
    fn default() -> Self {
        Self {
            words: String::new(),
            family: Choice::of(&FAMILIES, 0),
            order: Choice::of(&ORDERS, 0),
            cursor: Cursor::default(),
            pages: Pages::default(),
            whole: false,
            laps: Cell::new(0),
        }
    }
}

impl Activities {
    fn page(&self, offset: usize) -> Ask {
        let family = self.family.get();
        let families = if family.is_empty() {
            vec![]
        } else {
            vec![family]
        };
        let order = self.order.get().0;
        Ask::new(
            "feed.page",
            json!({
                "offset": offset,
                "limit": PAGE,
                "needle": self.words,
                "sportFamilies": families,
                "sort": { "key": order, "descending": true },
            }),
        )
        .named(format!("{offset}:{family}:{order}:{}", self.words))
    }

    fn cards<'a>(&self, desk: &'a Desk) -> Vec<&'a Value> {
        self.pages
            .offsets()
            .flat_map(|offset| desk.at(&self.page(offset).key).rows("cards"))
            .collect()
    }

    /// Whether the phone holds more than the pages read.
    fn more(&self, desk: &Desk) -> bool {
        self.pages
            .offsets()
            .last()
            .is_some_and(|offset| desk.at(&self.page(offset).key).yes("hasMore"))
    }

    fn chosen<'a>(&self, desk: &'a Desk) -> Option<&'a Value> {
        let cards = self.cards(desk);
        self.cursor.at(cards.len()).map(|at| cards[at])
    }

    fn back_to_top(&mut self) {
        self.cursor = Cursor::default();
        self.pages = Pages::default();
        self.whole = false;
    }

    fn draw_list(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let first = self.page(0).key;
        let matched = many(desk.at(&first).num("matchedCount"), "activity");
        let family = match self.family.get() {
            "" => String::new(),
            family => format!(", {family}"),
        };
        let title = format!("{matched}{family}, {}", self.order.get().1);
        let inner = titled(desk.paint, frame, area, title);
        if let Some(words) = desk.missing(&first) {
            return note(frame, inner, words);
        }
        let cards = self.cards(desk);
        if cards.is_empty() {
            return note(frame, inner, "No activity matches.");
        }
        let today = day_of(desk.now);
        let rows = cards.iter().map(|card| {
            let marked = desk
                .marked
                .iter()
                .any(|marked| marked.id == card.word("id"));
            let sport = desk.paint.fg(Hue::sport(card.word("sportType")));
            vec![
                Line::from(if marked { "●" } else { "" }),
                Line::styled(short_day(card.word("startDateLocal"), &today), sport),
                Line::from(card.word("name").to_owned()),
                Line::from(desk.units().distance(card.num("distance"))),
                Line::from(hours(card.num("movingTime"))),
                Line::from(desk.units().climb(card.num("elevationGain"))),
                Line::from(count(card.num("trainingLoad"))),
            ]
        });
        let columns = [
            Column::word(""),
            Column::word("Day").sorted("date"),
            Column::text("Name", 16),
            Column::figure("Distance").sorted("distance"),
            Column::figure("Time").sorted("movingTime"),
            Column::figure("Climb").sorted("elevationGain"),
            Column::figure("Load").sorted("trainingLoad"),
        ];
        desk.list(frame, inner, &columns, rows, self.cursor.place(cards.len()));
    }

    fn draw_activity(&self, desk: &Desk, card: &Value, frame: &mut Frame, area: Rect) {
        desk.hit(area, Hit::Pane(1));
        let inner = titled(desk.paint, frame, area, card.word("name"));
        let [figures, charts, laps, sections] = Layout::vertical([
            Constraint::Length(5),
            if self.whole || inner.height >= PLOTTED {
                Constraint::Fill(4)
            } else {
                Constraint::Length(STREAMS.len() as u16)
            },
            Constraint::Fill(2),
            Constraint::Fill(1),
        ])
        .areas(inner);
        frame.render_widget(Paragraph::new(figure_lines(card, desk.units())), figures);
        let id = card.word("id");
        self.draw_streams(desk, id, frame, charts);
        draw_laps(desk, id, card.word("sportType"), &self.laps, frame, laps);
        draw_sections(desk, id, frame, sections);
    }

    fn draw_streams(&self, desk: &Desk, id: &str, frame: &mut Frame, area: Rect) {
        let key = streams(id).key;
        if let Some(words) = desk.missing(&key) {
            return note(frame, area, words);
        }
        let held: Vec<_> = STREAMS
            .iter()
            .map(|stream| (stream, stream.read(desk.at(&key), desk.units())))
            .filter(|(_, (samples, _))| samples.iter().any(Option::is_some))
            .collect();
        if held.is_empty() {
            return note(frame, area, "No streams on the phone for this activity.");
        }
        if !self.whole && usize::from(area.height) < held.len() * 3 {
            let width = usize::from(area.width).saturating_sub(12 + 14);
            let lines: Vec<Line> = held
                .iter()
                .map(|(stream, (samples, unit))| {
                    let range = bounds(samples.iter().copied().flatten())
                        .map_or_else(String::new, |(low, high)| {
                            format!("{}-{} {unit}", whole(low), whole(high))
                        });
                    Line::from(vec![
                        Span::from(format!("{:<11} ", stream.title)),
                        Span::styled(spark(samples, width), desk.paint.fg(stream.hue)),
                        Span::from(format!(" {range}")),
                    ])
                })
                .collect();
            return frame.render_widget(Paragraph::new(lines), area);
        }
        let shown = held.len().min(usize::from(area.height / 3).max(1));
        let measures: Vec<Measure> = held
            .iter()
            .take(shown)
            .map(|(stream, (samples, unit))| {
                let newest = samples.iter().rev().copied().flatten().next();
                let range = bounds(samples.iter().copied().flatten())
                    .map_or_else(String::new, |(low, high)| {
                        format!("{}-{}", whole(low), whole(high))
                    });
                Measure {
                    name: format!("{} ({unit})", stream.title),
                    latest: count(newest),
                    period: range,
                    hue: stream.hue,
                    values: samples.clone(),
                    signed: false,
                    said: &whole,
                }
            })
            .collect();
        let last = measures
            .iter()
            .map(|measure| measure.values.len())
            .max()
            .unwrap_or(0)
            .saturating_sub(1);
        desk.areas(frame, area, &measures, |at| match at {
            0 => "start".to_owned(),
            at if at >= last => "end".to_owned(),
            at => format!("{:.0}% in", at as f64 / last as f64 * 100.0),
        });
    }
}

fn streams(id: &str) -> Ask {
    let types = STREAMS.map(|stream| stream.asked);
    Ask::new("activity.streams", json!({ "id": id, "types": types })).named(id)
}

fn of_activity(method: &'static str, id: &str) -> Ask {
    Ask::new(method, json!({ "id": id })).named(id)
}

fn figure_lines(card: &Value, units: Units) -> Vec<Line<'static>> {
    let sport = card.word("sportType");
    let start = card.word("startDateLocal").replace('T', " ");
    let part = |name: &str, unit: &str| with_unit(card.num(name), unit);
    vec![
        Line::from(format!(
            "{}, {}",
            spelled(sport),
            start.get(..16).unwrap_or(&start)
        ))
        .dim(),
        Line::from(format!(
            "{}   {}   {}   {} up",
            units.distance(card.num("distance")),
            hours(card.num("movingTime")),
            units.speed_text(sport, card.num("averageSpeed")),
            units.climb(card.num("elevationGain")),
        )),
        Line::from(format!(
            "Heart rate {}, max {}",
            part("avgHr", "bpm"),
            count(card.num("maxHr")),
        )),
        Line::from(format!(
            "Power {}, normalised {}",
            part("avgPower", "W"),
            count(card.num("normalisedPower")),
        )),
        Line::from(format!(
            "Load {}   Intensity {}   Energy {}",
            count(card.num("trainingLoad")),
            or_none(card.num("intensity"), |percent| format!("{percent:.0}%")),
            part("calories", "kcal"),
        )),
    ]
}

fn draw_laps(desk: &Desk, id: &str, sport: &str, top: &Cell<usize>, frame: &mut Frame, area: Rect) {
    let key = of_activity("activity.intervals", id).key;
    let laps = desk.at(&key)["intervals"].rows("intervals");
    let inner = titled(desk.paint, frame, area, "Laps");
    if let Some(words) = desk.missing(&key) {
        return note(frame, inner, words);
    }
    if laps.is_empty() {
        return note(frame, inner, "No laps.");
    }
    let rows = laps.iter().enumerate().map(|(at, lap)| {
        let name = match (lap.word("label"), lap.word("kind")) {
            ("", "" | "lap" | "other") => format!("Lap {}", at + 1),
            ("", kind) => raised(kind),
            (label, _) => label.to_owned(),
        };
        vec![
            name,
            clock(lap.num("movingTime")),
            desk.units().length(lap.num("distance")),
            desk.units().speed_text(sport, lap.num("averageSpeed")),
            count(lap.num("averageHeartrate")),
            count(lap.num("averageWatts")),
        ]
    });
    let columns = [
        Column::text("", 6),
        Column::figure("Time"),
        Column::figure("Length"),
        Column::figure("Speed"),
        Column::figure("bpm"),
        Column::figure("W"),
    ];
    table(desk.paint, frame, inner, &columns, rows, Some((top, None)));
}

fn draw_sections(desk: &Desk, id: &str, frame: &mut Frame, area: Rect) {
    let key = of_activity("activity.sections", id).key;
    let sections = desk.at(&key).rows("sections");
    let inner = titled(desk.paint, frame, area, "Sections the athlete drew");
    if let Some(words) = desk.missing(&key) {
        return note(frame, inner, words);
    }
    if sections.is_empty() {
        return note(frame, inner, "None on this activity.");
    }
    let rows = sections.iter().map(|section| {
        vec![
            section.word("name").to_owned(),
            desk.units().length(section.num("distanceMeters")),
            format!("{} times", count(section.num("visitCount"))),
        ]
    });
    let columns = [Column::text("", 8), Column::figure(""), Column::figure("")];
    table(desk.paint, frame, inner, &columns, rows, None);
}

impl View for Activities {
    fn asks(&self, desk: &Desk) -> Vec<Ask> {
        let mut asks: Vec<Ask> = self.pages.offsets().map(|at| self.page(at)).collect();
        if let Some(card) = self.chosen(desk) {
            let id = card.word("id");
            asks.push(streams(id));
            asks.push(of_activity("activity.intervals", id));
            asks.push(of_activity("activity.sections", id));
        }
        asks
    }

    fn hint(&self) -> &'static str {
        if self.whole {
            "Esc list  ↑↓ choose  Space mark"
        } else {
            "↑↓ Enter open  Space mark  f sport  s order"
        }
    }

    fn searched(&self) -> Option<&str> {
        Some(&self.words)
    }

    fn click(&mut self, row: usize, desk: &Desk) -> Act {
        self.cursor.chosen = row;
        self.key(KeyCode::Enter, desk)
    }

    fn sort(&mut self, order: &str) {
        if self.order.pick(|(key, _)| key == order) {
            self.back_to_top();
        }
    }

    fn wheel(&mut self, pane: u8, down: bool, desk: &Desk) {
        if pane == 0 {
            self.key(if down { KeyCode::Down } else { KeyCode::Up }, desk);
        } else {
            let top = self.laps.get();
            self.laps
                .set(if down { top + 1 } else { top.saturating_sub(1) });
        }
    }

    fn search(&mut self, words: String) {
        self.words = words;
        self.back_to_top();
    }

    fn key(&mut self, code: KeyCode, desk: &Desk) -> Act {
        match code {
            KeyCode::Enter => self.whole = self.chosen(desk).is_some(),
            KeyCode::Esc if self.whole => self.whole = false,
            KeyCode::Esc => self.search(String::new()),
            KeyCode::Char('f') => {
                self.family.next();
                self.back_to_top();
            }
            KeyCode::Char('s') => {
                self.order.next();
                self.back_to_top();
            }
            KeyCode::Char(' ') => {
                if let Some(card) = self.chosen(desk) {
                    return Act::Mark(Marked {
                        id: card.word("id").to_owned(),
                        name: card.word("name").to_owned(),
                    });
                }
            }
            code => {
                let len = self.cards(desk).len();
                self.cursor.turn(code, len);
                self.pages.turn(self.cursor.at(len), len, self.more(desk));
            }
        }
        Act::None
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let chosen = self.chosen(desk);
        if let Some(card) = chosen.filter(|_| self.whole) {
            return self.draw_activity(desk, card, frame, area);
        }
        let [list, _, detail] = Layout::horizontal([
            Constraint::Percentage(42),
            Constraint::Length(1),
            Constraint::Fill(1),
        ])
        .areas(area);
        self.draw_list(desk, frame, list);
        if let Some(card) = chosen {
            self.draw_activity(desk, card, frame, detail);
        }
    }
}
