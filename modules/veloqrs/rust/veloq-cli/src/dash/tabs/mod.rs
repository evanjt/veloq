//! The twelve tabs. Each names the reads it draws from and holds only what the
//! athlete chose on it: a period, a place in a list, the words searched for.

mod activities;
mod calendar;
mod compare;
mod curves;
mod fitness;
mod insights;
mod library;
mod records;
mod sections;
mod strength;
mod summary;
mod zones;

use std::cell::Cell;

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::Rect;
use ratatui::text::Line;
use ratatui::widgets::Paragraph;

use super::app::{Ask, Desk, Marked};
use super::asks;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tab {
    Summary,
    Activities,
    Fitness,
    Insights,
    Records,
    Sections,
    Calendar,
    Zones,
    Curves,
    Strength,
    Compare,
    Library,
}

/// The tabs in the order of the bar, each opened by the key in its place.
pub const TABS: [Tab; 12] = [
    Tab::Summary,
    Tab::Activities,
    Tab::Fitness,
    Tab::Insights,
    Tab::Records,
    Tab::Sections,
    Tab::Calendar,
    Tab::Zones,
    Tab::Curves,
    Tab::Strength,
    Tab::Compare,
    Tab::Library,
];

const KEYS: [char; TABS.len()] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];

impl Tab {
    #[must_use]
    pub fn title(self) -> &'static str {
        match self {
            Self::Summary => "Summary",
            Self::Activities => "Activities",
            Self::Fitness => "Fitness",
            Self::Insights => "Insights",
            Self::Records => "Records",
            Self::Sections => "Sections",
            Self::Calendar => "Calendar",
            Self::Zones => "Zones",
            Self::Curves => "Curves",
            Self::Strength => "Strength",
            Self::Compare => "Compare",
            Self::Library => "Library",
        }
    }

    #[must_use]
    pub fn key(self) -> char {
        KEYS[self as usize]
    }

    /// The place in the bar of the tab `key` opens.
    #[must_use]
    pub fn of_key(key: char) -> Option<usize> {
        KEYS.iter().position(|each| *each == key)
    }

    pub(super) fn view(self) -> Box<dyn View> {
        match self {
            Self::Summary => Box::new(summary::Summary),
            Self::Activities => Box::new(activities::Activities::default()),
            Self::Fitness => Box::new(fitness::Fitness::default()),
            Self::Insights => Box::new(insights::Insights::default()),
            Self::Records => Box::new(records::Records::default()),
            Self::Sections => Box::new(sections::Sections::default()),
            Self::Calendar => Box::new(calendar::Calendar::default()),
            Self::Zones => Box::new(zones::Zones::default()),
            Self::Curves => Box::new(curves::Curves::default()),
            Self::Strength => Box::new(strength::Strength::default()),
            Self::Compare => Box::new(compare::Compare::default()),
            Self::Library => Box::new(library::Library::default()),
        }
    }
}

/// What a key on a tab does beyond the tab itself.
pub enum Act {
    None,
    /// Mark an activity for comparing, or take its mark away.
    Mark(Marked),
    /// Take every mark away.
    Unmark,
}

pub trait View {
    /// What the tab reads now, most wanted first. A read that needs another's
    /// answer is left out until that is there.
    fn asks(&self, desk: &Desk) -> Vec<Ask>;

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect);

    fn key(&mut self, _code: KeyCode, _desk: &Desk) -> Act {
        Act::None
    }

    /// A click on row `row` of the list, which opens it where the tab opens rows.
    fn click(&mut self, _row: usize, _desk: &Desk) -> Act {
        Act::None
    }

    /// A click on the column title that orders by `order`.
    fn sort(&mut self, _order: &str) {}

    /// The wheel over `pane`, the list being zero.
    fn wheel(&mut self, pane: u8, down: bool, desk: &Desk) {
        if pane == 0 {
            for _ in 0..WHEEL {
                self.key(if down { KeyCode::Down } else { KeyCode::Up }, desk);
            }
        }
    }

    /// The tab's own keys.
    fn hint(&self) -> &'static str;

    /// The words the tab is narrowed by, none on a tab that is not searched.
    fn searched(&self) -> Option<&str> {
        None
    }

    fn search(&mut self, _words: String) {}
}

/// The rows one notch of the wheel moves.
const WHEEL: usize = 1;

/// One of a few options, turned by `[` and `]` or another pair of keys.
#[derive(Clone, Copy)]
struct Choice<T: 'static> {
    options: &'static [T],
    at: usize,
}

impl<T: Copy> Choice<T> {
    const fn of(options: &'static [T], at: usize) -> Self {
        Self { options, at }
    }

    fn get(&self) -> T {
        self.options[self.at]
    }

    fn next(&mut self) {
        self.at = (self.at + 1) % self.options.len();
    }

    /// Take the first option `wanted` picks, and say whether that changed it.
    fn pick(&mut self, wanted: impl Fn(T) -> bool) -> bool {
        let found = self.options.iter().position(|each| wanted(*each));
        let changed = found.is_some_and(|at| at != self.at);
        self.at = found.unwrap_or(self.at);
        changed
    }

    fn turn(&mut self, code: KeyCode) {
        match code {
            KeyCode::Char(']') => self.next(),
            KeyCode::Char('[') => {
                self.at = (self.at + self.options.len() - 1) % self.options.len();
            }
            _ => {}
        }
    }
}

/// A period in days, as its title reads. Zero is all time.
fn period(days: i64) -> String {
    match days {
        0 => "all time".into(),
        365 => "1 year".into(),
        days => format!("{days} days"),
    }
}

/// The place of the chosen row in a list, and how far the list is scrolled.
#[derive(Default)]
struct Cursor {
    chosen: usize,
    top: Cell<usize>,
}

impl Cursor {
    fn of(chosen: usize) -> Self {
        Self {
            chosen,
            top: Cell::new(0),
        }
    }

    /// The chosen row of a list `len` long, which may have shrunk since.
    fn at(&self, len: usize) -> Option<usize> {
        len.checked_sub(1).map(|last| self.chosen.min(last))
    }

    /// What a list is drawn with.
    fn place(&self, len: usize) -> (&Cell<usize>, Option<usize>) {
        (&self.top, self.at(len))
    }

    fn turn(&mut self, code: KeyCode, len: usize) {
        let Some(at) = self.at(len) else {
            self.chosen = 0;
            return;
        };
        self.chosen = match code {
            KeyCode::Down | KeyCode::Char('j') => at + 1,
            KeyCode::Up | KeyCode::Char('k') => at.saturating_sub(1),
            KeyCode::PageDown => at + 10,
            KeyCode::PageUp => at.saturating_sub(10),
            KeyCode::Home => 0,
            KeyCode::End => len - 1,
            _ => at,
        }
        .min(len - 1);
    }
}

/// The pages of a list read so far. Another is wanted once the chosen row nears
/// the end of the last.
#[derive(Clone, Copy)]
struct Pages(usize);

impl Default for Pages {
    fn default() -> Self {
        Self(1)
    }
}

impl Pages {
    fn offsets(self) -> impl Iterator<Item = usize> {
        (0..self.0).map(|page| page * asks::PAGE)
    }

    fn turn(&mut self, at: Option<usize>, len: usize, more: bool) {
        if more && at.is_some_and(|at| at + asks::PAGE / 5 >= len) {
            self.0 += 1;
        }
    }
}

/// Lines longer than the screen, scrolled by the list keys.
#[derive(Default)]
struct Scroll {
    top: Cell<usize>,
    /// How far down the last draw could go.
    end: Cell<usize>,
}

impl Scroll {
    fn turn(&self, code: KeyCode) {
        let mut cursor = Cursor::of(self.top.get());
        cursor.turn(code, self.end.get() + 1);
        self.top.set(cursor.chosen);
    }

    fn wheel(&self, down: bool) {
        for _ in 0..3 {
            self.turn(if down { KeyCode::Down } else { KeyCode::Up });
        }
    }

    fn draw(&self, frame: &mut Frame, area: Rect, lines: Vec<Line>) {
        self.end
            .set(lines.len().saturating_sub(usize::from(area.height)));
        self.top.set(self.top.get().min(self.end.get()));
        let top = u16::try_from(self.top.get()).unwrap_or(u16::MAX);
        frame.render_widget(Paragraph::new(lines).scroll((top, 0)), area);
    }
}

const FITNESS: &str = "fitness.screen";
const INSIGHTS: &str = "insights.data";

fn fitness_screen(desk: &Desk) -> Ask {
    Ask::new(FITNESS, veloq_link::window::fitness_screen_params(desk.now))
}

/// The insights bundle, left out until the phone has said whether it detects
/// sections, which the ask states.
fn insights_data(desk: &Desk) -> Option<Ask> {
    desk.route_matching()
        .map(|sections| Ask::new(INSIGHTS, asks::insights(desk.now, sections)).named(sections))
}

/// Where the insights bundle is kept.
fn insights_key(desk: &Desk) -> String {
    insights_data(desk).map_or_else(|| INSIGHTS.to_owned(), |ask| ask.key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cursor_stays_in_a_list_that_shrank_and_an_empty_one_has_none() {
        let mut cursor = Cursor::default();
        cursor.turn(KeyCode::End, 5);
        assert_eq!(cursor.at(5), Some(4));
        assert_eq!(cursor.at(2), Some(1));
        cursor.turn(KeyCode::Down, 2);
        assert_eq!(cursor.chosen, 1);
        cursor.turn(KeyCode::Down, 0);
        assert_eq!(cursor.at(0), None);
    }

    #[test]
    fn another_page_is_wanted_near_the_end_of_the_last_and_only_while_there_is_one() {
        let mut pages = Pages::default();
        pages.turn(Some(10), 100, true);
        assert_eq!(pages.0, 1);
        pages.turn(Some(85), 100, false);
        assert_eq!(pages.0, 1);
        pages.turn(Some(85), 100, true);
        assert_eq!(pages.offsets().collect::<Vec<_>>(), [0, 100]);
    }
}
