//! The sections and the routes the phone found, searched and ordered there, and
//! one of them opened with its attempts.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::text::Line;
use ratatui::widgets::{Paragraph, Wrap};
use serde_json::{Value, json};

use super::{Act, Choice, Cursor, Pages, View};
use crate::dash::app::{Ask, Desk};
use crate::dash::asks::PAGE;
use crate::dash::figures::{Read, clock, count, day, many, or_none, spelled};
use crate::dash::parts::{Attempt, Column, Off, Spread, note, titled};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Sections,
    Routes,
}

/// Each order as the phone spells it and as the title reads.
const SECTION_ORDERS: [(&str, &str); 6] = [
    ("visits", "most visited first"),
    ("signature", "by rank"),
    ("last", "latest first"),
    ("best", "by best time"),
    ("distance", "by length"),
    ("name", "by name"),
];
const ROUTE_ORDERS: [(&str, &str); 3] = [
    ("activities", "most activities first"),
    ("distance", "by length"),
    ("name", "by name"),
];

struct Opened {
    id: String,
    name: String,
    cursor: Cursor,
}

pub struct Sections {
    kind: Kind,
    words: String,
    section_order: Choice<(&'static str, &'static str)>,
    route_order: Choice<(&'static str, &'static str)>,
    cursor: Cursor,
    pages: Pages,
    opened: Option<Opened>,
}

impl Default for Sections {
    fn default() -> Self {
        Self {
            kind: Kind::Sections,
            words: String::new(),
            section_order: Choice::of(&SECTION_ORDERS, 0),
            route_order: Choice::of(&ROUTE_ORDERS, 0),
            cursor: Cursor::default(),
            pages: Pages::default(),
            opened: None,
        }
    }
}

impl Kind {
    /// The members of a page's answer: its rows, its count and whether more follow.
    fn members(self) -> (&'static str, &'static str, &'static str) {
        match self {
            Self::Sections => ("sections", "filteredSectionCount", "hasMoreSections"),
            Self::Routes => ("groups", "filteredGroupCount", "hasMoreGroups"),
        }
    }

    fn detail(self, id: &str) -> Ask {
        let method = match self {
            Self::Sections => "section.detail",
            Self::Routes => "route.detail",
        };
        Ask::new(method, json!({ "id": id })).named(id)
    }

    fn attempts(self, id: &str) -> Ask {
        let method = match self {
            Self::Sections => "section.performance",
            Self::Routes => "route.performance",
        };
        Ask::new(method, json!({ "id": id, "timeRangeDays": 0 })).named(id)
    }

    fn id(self, row: &Value) -> &str {
        row.word(match self {
            Self::Sections => "id",
            Self::Routes => "groupId",
        })
    }

    fn name(self, row: &Value) -> String {
        let name = row.word(match self {
            Self::Sections => "name",
            Self::Routes => "customName",
        });
        if name.is_empty() {
            self.id(row).to_owned()
        } else {
            name.to_owned()
        }
    }
}

impl Sections {
    fn order(&self) -> (&'static str, &'static str) {
        match self.kind {
            Kind::Sections => self.section_order.get(),
            Kind::Routes => self.route_order.get(),
        }
    }

    fn page(&self, offset: usize) -> Ask {
        let order = self.order().0;
        let params = match self.kind {
            Kind::Sections => json!({
                "groupLimit": 0,
                "sectionLimit": PAGE,
                "sectionOffset": offset,
                "sectionSort": order,
                "sectionSearch": self.words,
                "sectionFilters": {
                    "hideCustom": false,
                    "hideAuto": false,
                    "hideDisabled": true,
                    "hideUnaccepted": false,
                    "onlyUnaccepted": false,
                    "recentRecordDays": 0,
                    "recentRecordMinOutings": 0,
                    "onlyWellnessLinks": false,
                    "markWellnessLinks": false,
                },
            }),
            Kind::Routes => json!({
                "sectionLimit": 0,
                "groupLimit": PAGE,
                "groupOffset": offset,
                "groupSort": order,
                "groupSearch": self.words,
            }),
        };
        let kind = self.kind.members().0;
        Ask::new("routes.screen", params).named(format!("{kind}:{offset}:{order}:{}", self.words))
    }

    fn rows<'a>(&self, desk: &'a Desk) -> Vec<&'a Value> {
        let (rows, ..) = self.kind.members();
        self.pages
            .offsets()
            .flat_map(|offset| desk.at(&self.page(offset).key).rows(rows))
            .collect()
    }

    fn more(&self, desk: &Desk) -> bool {
        let (.., more) = self.kind.members();
        self.pages
            .offsets()
            .last()
            .is_some_and(|offset| desk.at(&self.page(offset).key).yes(more))
    }

    fn back_to_top(&mut self) {
        self.cursor = Cursor::default();
        self.pages = Pages::default();
        self.opened = None;
    }

    fn draw_list(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let first = self.page(0).key;
        let (_, matched, _) = self.kind.members();
        let title = format!(
            "Sections and routes: {}, {}",
            many(
                desk.at(&first).num(matched),
                match self.kind {
                    Kind::Sections => "section",
                    Kind::Routes => "route",
                }
            ),
            self.order().1
        );
        let inner = titled(desk.paint, frame, area, title);
        if let Some(words) = desk.missing(&first) {
            return note(frame, inner, words);
        }
        let rows = self.rows(desk);
        if rows.is_empty() {
            return note(frame, inner, "None found on the phone.");
        }
        let units = desk.units();
        let place = self.cursor.place(rows.len());
        match self.kind {
            Kind::Sections => {
                let cells = rows.iter().map(|row| {
                    vec![
                        self.kind.name(row),
                        count(row.num("visitCount")),
                        units.length(row.num("distanceMeters")),
                        or_none(row.num("avgGradePercent"), |grade| format!("{grade:.1}%")),
                        clock(row.num("bestTimeSecs")),
                        day(row.num("lastAttempt")),
                    ]
                });
                let columns = [
                    Column::text("Section", 16).sorted("name"),
                    Column::figure("Visits").sorted("visits"),
                    Column::figure("Length").sorted("distance"),
                    Column::figure("Grade"),
                    Column::figure("Best").sorted("best"),
                    Column::figure("Last").sorted("last"),
                ];
                desk.list(frame, inner, &columns, cells, place);
            }
            Kind::Routes => {
                let cells = rows.iter().map(|row| {
                    vec![
                        self.kind.name(row),
                        count(row.num("activityCount")),
                        units.length(row.num("distanceMeters")),
                        clock(row.num("bestTime")),
                    ]
                });
                let columns = [
                    Column::text("Route", 16).sorted("name"),
                    Column::figure("Activities").sorted("activities"),
                    Column::figure("Length").sorted("distance"),
                    Column::figure("Best"),
                ];
                desk.list(frame, inner, &columns, cells, place);
            }
        }
    }

    fn draw_opened(&self, opened: &Opened, desk: &Desk, frame: &mut Frame, area: Rect) {
        let inner = titled(desk.paint, frame, area, opened.name.as_str());
        let [about, rest] =
            Layout::vertical([Constraint::Length(2), Constraint::Min(0)]).areas(inner);
        let (detail, attempts) = (
            self.kind.detail(&opened.id).key,
            self.kind.attempts(&opened.id).key,
        );
        let records = attempts_of(desk.at(&attempts));
        let line = Line::from(
            desk.missing(&detail)
                .unwrap_or_else(|| self.about(desk.at(&detail), desk)),
        );
        frame.render_widget(Paragraph::new(line).wrap(Wrap { trim: true }), about);
        if let Some(words) = desk.missing(&attempts) {
            return note(frame, rest, words);
        }
        if records.is_empty() {
            return note(frame, rest, "No timed attempt.");
        }
        let rest = draw_times(desk, desk.at(&attempts), frame, rest);
        let performances = &desk.at(&attempts)["performances"];
        let is_best = |record: &Value| {
            ["bestForwardRecord", "bestReverseRecord"]
                .iter()
                .any(|best| {
                    let best = &performances[*best];
                    !best.word("activityId").is_empty()
                        && best.word("activityId") == record.word("activityId")
                })
        };
        let rows = records.iter().map(|record| {
            let laps = record.num("lapCount").filter(|laps| *laps > 1.0);
            vec![
                day(record.num("activityDate")),
                record.word("activityName").to_owned(),
                clock(record.num("bestTime")),
                if is_best(record) { "best" } else { "" }.to_owned(),
                laps.map_or_else(String::new, |laps| format!("{} laps", count(Some(laps)))),
                match record.word("direction") {
                    "reverse" => "reverse".to_owned(),
                    _ => String::new(),
                },
            ]
        });
        let columns = [
            Column::word("Day"),
            Column::text("Activity", 16),
            Column::figure("Time"),
            Column::word(""),
            Column::figure(""),
            Column::word(""),
        ];
        desk.list(
            frame,
            rest,
            &columns,
            rows,
            opened.cursor.place(records.len()),
        );
    }

    fn about(&self, detail: &Value, desk: &Desk) -> String {
        let units = desk.units();
        match self.kind {
            Kind::Sections => {
                let section = &detail["section"];
                let sports: Vec<String> = section
                    .rows("sportTypes")
                    .iter()
                    .filter_map(Value::as_str)
                    .map(spelled)
                    .collect();
                format!(
                    "{}   {} up   {} average grade   {} visits   {}",
                    units.length(section.num("distanceMeters")),
                    units.climb(section.num("elevationGainM")),
                    or_none(section.num("avgGradePercent"), |grade| format!(
                        "{grade:.1}%"
                    )),
                    count(section.num("visitCount")),
                    sports.join(", "),
                )
            }
            Kind::Routes => {
                let group = &detail["group"];
                format!(
                    "{}   {} up   {} activities   best {}, average {}",
                    units.length(detail.num("distanceMeters")),
                    units.climb(detail.num("elevationGainMeters")),
                    count(Some(group.rows("activityIds").len() as f64)),
                    clock(group.num("bestTime")),
                    clock(group.num("avgTime")),
                )
            }
        }
    }
}

/// The tallest a plot of attempts is drawn.
const TIMES: u16 = 16;

/// The engine's attempts of each direction over its trend of them, and what of
/// `area` is left for the list.
fn draw_times(desk: &Desk, answer: &Value, frame: &mut Frame, area: Rect) -> Rect {
    let points = answer["chartData"].rows("points");
    let held: Vec<(&str, Vec<Attempt>, Vec<Spread>)> = [
        ("Times", "forwardTime", false),
        ("Reverse times", "reverseTime", true),
    ]
    .into_iter()
    .filter_map(|(name, curve, reverse)| {
        let dots: Vec<Attempt> = points
            .iter()
            .filter(|point| (point.word("direction") == "reverse") == reverse)
            .filter_map(|point| {
                Some(Attempt {
                    at: point.num("activityDate")?,
                    secs: point.num("sectionTime")?,
                    best: point.yes("isBest"),
                    off: match point.word("offScale") {
                        "slow" => Off::Slow,
                        "fast" => Off::Fast,
                        _ => Off::No,
                    },
                })
            })
            .collect();
        let trend = answer["trendCurves"]
            .rows(curve)
            .iter()
            .filter_map(|point| {
                Some(Spread {
                    at: point.num("time")?,
                    value: point.num("value")?,
                    lower: point.num("lower")?,
                    upper: point.num("upper")?,
                })
            })
            .collect();
        (!dots.is_empty()).then_some((name, dots, trend))
    })
    .collect();
    if held.is_empty() {
        return area;
    }
    let count = u16::try_from(held.len()).unwrap_or(1);
    let height = (area.height / 2).min(TIMES * count);
    let [plots, _, list] = Layout::vertical([
        Constraint::Length(height),
        Constraint::Length(1),
        Constraint::Min(0),
    ])
    .areas(area);
    let parts = Layout::vertical(vec![Constraint::Fill(1); held.len()])
        .spacing(1)
        .split(plots);
    for ((name, dots, trend), part) in held.iter().zip(parts.iter()) {
        desk.attempts(
            frame,
            *part,
            name,
            dots,
            trend,
            |secs| clock(Some(secs)),
            |at| day(Some(at)),
        );
    }
    list
}

/// The attempts of a section or a route, newest first.
fn attempts_of(answer: &Value) -> Vec<&Value> {
    let mut records: Vec<&Value> = answer["performances"].rows("records").iter().collect();
    records
        .sort_by_key(|record| std::cmp::Reverse(record.num("activityDate").unwrap_or(0.0) as i64));
    records
}

impl View for Sections {
    fn asks(&self, _: &Desk) -> Vec<Ask> {
        if let Some(opened) = &self.opened {
            return vec![self.kind.detail(&opened.id), self.kind.attempts(&opened.id)];
        }
        self.pages.offsets().map(|at| self.page(at)).collect()
    }

    fn hint(&self) -> &'static str {
        match (&self.opened, self.kind) {
            (Some(_), _) => "Esc list  ↑↓ scroll",
            (None, Kind::Sections) => "↑↓ Enter open  v routes  s order",
            (None, Kind::Routes) => "↑↓ Enter open  v sections  s order",
        }
    }

    fn searched(&self) -> Option<&str> {
        self.opened.is_none().then_some(&self.words)
    }

    fn click(&mut self, row: usize, desk: &Desk) -> Act {
        if let Some(opened) = &mut self.opened {
            opened.cursor.chosen = row;
            return Act::None;
        }
        self.cursor.chosen = row;
        self.key(KeyCode::Enter, desk)
    }

    fn sort(&mut self, order: &str) {
        let turned = match self.kind {
            Kind::Sections => self.section_order.pick(|(key, _)| key == order),
            Kind::Routes => self.route_order.pick(|(key, _)| key == order),
        };
        if turned {
            self.back_to_top();
        }
    }

    fn search(&mut self, words: String) {
        self.words = words;
        self.back_to_top();
    }

    fn key(&mut self, code: KeyCode, desk: &Desk) -> Act {
        if let Some(opened) = &mut self.opened {
            if code == KeyCode::Esc {
                self.opened = None;
            } else {
                let key = self.kind.attempts(&opened.id).key;
                opened.cursor.turn(code, attempts_of(desk.at(&key)).len());
            }
            return Act::None;
        }
        match code {
            KeyCode::Enter => {
                let rows = self.rows(desk);
                self.opened = self.cursor.at(rows.len()).map(|at| Opened {
                    id: self.kind.id(rows[at]).to_owned(),
                    name: self.kind.name(rows[at]),
                    cursor: Cursor::default(),
                });
            }
            KeyCode::Esc => self.search(String::new()),
            KeyCode::Char('v') => {
                self.kind = match self.kind {
                    Kind::Sections => Kind::Routes,
                    Kind::Routes => Kind::Sections,
                };
                self.back_to_top();
            }
            KeyCode::Char('s') => {
                match self.kind {
                    Kind::Sections => self.section_order.next(),
                    Kind::Routes => self.route_order.next(),
                }
                self.back_to_top();
            }
            code => {
                let len = self.rows(desk).len();
                self.cursor.turn(code, len);
                self.pages.turn(self.cursor.at(len), len, self.more(desk));
            }
        }
        Act::None
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        match &self.opened {
            Some(opened) => self.draw_opened(opened, desk, frame, area),
            None => self.draw_list(desk, frame, area),
        }
    }
}
