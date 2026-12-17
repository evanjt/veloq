//! What the dashboard knows: the open tab, the answers it holds and where the
//! link stands. It is driven by keys and by the link's news, and draws itself.
//!
//! With a [`HeldCopy`] an answer is also kept on this computer, so a tab drawn
//! once is drawn again while the phone is away, with the time it was read.

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use ratatui::Frame;
use ratatui::crossterm::event::{
    KeyCode, KeyEvent, KeyModifiers, MouseButton, MouseEvent, MouseEventKind,
};
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::Stylize;
use ratatui::text::{Line, Span};
use ratatui::widgets::Paragraph;
use serde_json::{Value, json};
use veloq_link::client::Digested;
use veloq_link::window::day_of;

use super::figures::{Read, Units, day, moment};
use super::link::{Ended, Moved, News, Order, State, Wanted};
use super::palette::{Hue, Palette};
use super::parts::{
    Attempt, Column, Drawn, Measure, Spread, Total, areas, attempts, bars, chart, table,
};
use super::tabs::{Act, TABS, Tab, View};
use crate::copy::{Held, HeldCopy, Item, Place};
use crate::methods;

/// How often the answers that name no domain, such as the state of a sync, are
/// asked again while their tab is open.
const LIVE_EVERY: Duration = Duration::from_secs(10);

/// The most answers kept beside the open tab's own.
const KEPT: usize = 96;

/// One read a tab wants. The key names the place its answer is kept, so a read
/// whose params carry the clock is still found once the clock has moved.
#[derive(Debug, Clone, PartialEq)]
pub struct Ask {
    pub key: String,
    pub method: &'static str,
    pub params: Value,
}

impl Ask {
    pub fn new(method: &'static str, params: Value) -> Self {
        Self {
            key: method.to_owned(),
            method,
            params,
        }
    }

    /// The same ask kept in the place `name` names among the method's own.
    #[must_use]
    pub fn named(mut self, name: impl std::fmt::Display) -> Self {
        self.key = format!("{}:{name}", self.method);
        self
    }
}

/// What the pointer finds where it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hit {
    Tab(usize),
    /// A row of the open tab's list.
    Row(usize),
    /// A column title that orders the list.
    Sort(&'static str),
    /// Something the wheel scrolls, the list being zero.
    Pane(u8),
    Plot,
}

/// An activity marked for the compare tab.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Marked {
    pub id: String,
    pub name: String,
}

#[derive(Default)]
struct Entry {
    method: &'static str,
    /// The item the answer is about.
    item: Option<Item>,
    held: Option<Held>,
    error: Option<String>,
    /// Whether the answer still stands.
    fresh: bool,
    /// Whether it was read from the copy and not heard of since.
    kept: bool,
    /// Whether a tab that draws it was opened, which is what the copy keeps.
    opened: bool,
    /// When it was last wanted, in turns of the store.
    used: u64,
}

/// What a tab draws from: the answers held, the clock, the athlete's units and
/// the marked activities.
pub struct Desk {
    entries: HashMap<String, Entry>,
    turn: u64,
    /// The computer's wall clock, in the seconds an activity is dated in.
    pub now: i64,
    /// How far that clock is ahead of UTC, in seconds.
    pub offset: i64,
    pub marked: Vec<Marked>,
    pub paint: Palette,
    /// Where the pointer was last seen.
    pointer: Option<(u16, u16)>,
    /// What the last draw put where, the later over the earlier.
    hits: RefCell<Vec<(Rect, Hit)>>,
}

impl Desk {
    /// The answer kept at `key`, null until there is one.
    #[must_use]
    pub fn at(&self, key: &str) -> &Value {
        self.entries
            .get(key)
            .and_then(|entry| entry.held.as_ref())
            .map_or(&Value::Null, |held| &held.value)
    }

    /// What to say in place of the answer at `key`, none once there is one.
    #[must_use]
    pub fn missing(&self, key: &str) -> Option<String> {
        match self.entries.get(key) {
            Some(Entry { held: Some(_), .. }) => None,
            Some(Entry {
                error: Some(why), ..
            }) => Some(format!("Not answered: {why}")),
            _ => Some("Waiting for the phone…".into()),
        }
    }

    #[must_use]
    pub fn units(&self) -> Units {
        if self.at(PROFILE).word("unitSystem") == "imperial" {
            Units::Imperial
        } else {
            Units::Metric
        }
    }

    /// The day of an instant in UTC seconds, on this computer's clock.
    #[must_use]
    pub fn day_of(&self, utc: Option<f64>) -> String {
        day(utc.map(|utc| utc + self.offset as f64))
    }

    /// Whether sections and routes are detected on the phone, as the insights
    /// read asks, none until the phone has said.
    #[must_use]
    pub fn route_matching(&self) -> Option<bool> {
        let answered = self
            .entries
            .get(SETTINGS)
            .is_some_and(|entry| entry.held.is_some() || entry.error.is_some());
        answered.then(|| self.matches_routes())
    }

    fn matches_routes(&self) -> bool {
        self.at(SETTINGS)
            .rows("values")
            .iter()
            .find(|row| row.word("key") == ROUTE_SETTINGS)
            .and_then(|row| serde_json::from_str::<Value>(row.word("value")).ok())
            .is_none_or(|routes| routes["enabled"] != false)
    }
}

impl Desk {
    pub fn hit(&self, area: Rect, hit: Hit) {
        self.hits.borrow_mut().push((area, hit));
    }

    /// The last drawn thing at `at` that `wanted` picks.
    fn found<T>(&self, at: (u16, u16), wanted: impl Fn(Hit) -> Option<T>) -> Option<T> {
        self.hits
            .borrow()
            .iter()
            .rev()
            .filter(|(area, _)| area.contains(at.into()))
            .find_map(|(_, hit)| wanted(*hit))
    }

    /// The open tab's list: `chosen` filled, its rows and ordering titles open
    /// to a click and the whole of it to the wheel.
    pub fn list<C: Into<Line<'static>>>(
        &self,
        frame: &mut Frame,
        area: Rect,
        columns: &[Column],
        rows: impl IntoIterator<Item = Vec<C>>,
        (top, chosen): (&Cell<usize>, Option<usize>),
    ) {
        let shown = table(self.paint, frame, area, columns, rows, Some((top, chosen)));
        self.hit(area, Hit::Pane(0));
        for (area, row) in shown.rows {
            self.hit(area, Hit::Row(row));
        }
        for (area, order) in shown.titles {
            self.hit(area, Hit::Sort(order));
        }
    }

    /// A chart the pointer reads.
    pub fn chart(
        &self,
        frame: &mut Frame,
        area: Rect,
        lines: &[Drawn],
        at: impl Fn(f64) -> String,
        up: impl Fn(f64) -> String,
    ) {
        self.hit(area, Hit::Plot);
        chart(self.paint, frame, area, lines, at, up, self.pointer);
    }

    /// Filled areas over the same steps, which the pointer reads.
    pub fn areas(
        &self,
        frame: &mut Frame,
        area: Rect,
        measures: &[Measure],
        step: impl Fn(usize) -> String,
    ) {
        self.hit(area, Hit::Plot);
        areas(self.paint, frame, area, measures, step, self.pointer);
    }

    /// Totals as bars, which the pointer reads.
    #[allow(clippy::too_many_arguments)]
    pub fn bars(
        &self,
        frame: &mut Frame,
        area: Rect,
        name: &str,
        hue: Hue,
        totals: &[Total],
        span: &str,
        said: impl Fn(f64) -> String,
        under: impl Fn(f64) -> String,
    ) {
        self.hit(area, Hit::Plot);
        let (paint, pointer) = (self.paint, self.pointer);
        bars(
            paint, frame, area, name, hue, totals, span, said, under, pointer,
        );
    }

    /// Attempts over time, which the pointer reads.
    #[allow(clippy::too_many_arguments)]
    pub fn attempts(
        &self,
        frame: &mut Frame,
        area: Rect,
        name: &str,
        dots: &[Attempt],
        trend: &[Spread],
        said: impl Fn(f64) -> String,
        day: impl Fn(f64) -> String,
    ) {
        self.hit(area, Hit::Plot);
        let (paint, pointer) = (self.paint, self.pointer);
        attempts(paint, frame, area, name, dots, trend, said, day, pointer);
    }
}

const PROFILE: &str = "settings.profile";
const SETTINGS: &str = "settings.get";
const ROUTE_SETTINGS: &str = "veloq-route-settings";

/// The reads every tab is drawn with.
fn common() -> Vec<Ask> {
    vec![
        Ask::new(PROFILE, json!({})),
        Ask::new(SETTINGS, json!({ "keys": [ROUTE_SETTINGS] })),
    ]
}

/// Keep the answer of `entry` in `copy`, unless it is live or there is none.
fn keep(copy: Option<&HeldCopy>, key: &str, entry: &Entry) {
    if let (Some(copy), Some(held)) = (copy, &entry.held)
        && HeldCopy::keeps(entry.method)
    {
        copy.write(key, entry.item.as_ref(), held);
    }
}

/// The words being typed after `/`.
struct Typing {
    text: String,
}

pub struct App {
    clock: Box<dyn Fn() -> (i64, i64)>,
    desk: Desk,
    copy: Option<HeldCopy>,
    /// The places looked for in the copy already.
    looked: HashSet<String>,
    /// Why a copy that is to be gone is still there.
    left: Option<String>,
    link: State,
    open: usize,
    views: [Box<dyn View>; TABS.len()],
    typing: Option<Typing>,
    /// The serial of each ask sent and not yet answered, by key.
    pending: HashMap<String, u64>,
    serial: u64,
    live_at: Option<Instant>,
    quit: bool,
    /// Whether the terminal is asked to report the mouse.
    mouse: bool,
}

impl App {
    /// Answers are kept in `copy` when there is one. `clock` names the seconds
    /// now in UTC and on the wall.
    pub fn new(copy: Option<HeldCopy>, clock: impl Fn() -> (i64, i64) + 'static) -> Self {
        let (utc, now) = clock();
        Self {
            clock: Box::new(clock),
            desk: Desk {
                entries: HashMap::new(),
                turn: 0,
                now,
                offset: now - utc,
                marked: Vec::new(),
                paint: Palette::default(),
                pointer: None,
                hits: RefCell::default(),
            },
            copy,
            looked: HashSet::new(),
            left: None,
            link: State::Dialling,
            open: 0,
            views: TABS.map(Tab::view),
            typing: None,
            pending: HashMap::new(),
            serial: 0,
            live_at: None,
            quit: false,
            mouse: true,
        }
    }

    #[must_use]
    pub fn link(&self) -> &State {
        &self.link
    }

    #[must_use]
    pub fn quitting(&self) -> bool {
        self.quit
    }

    #[must_use]
    pub fn wants_mouse(&self) -> bool {
        self.mouse
    }

    pub fn set_mouse(&mut self, on: bool) {
        self.mouse = on;
    }

    pub fn paint(&mut self, palette: Palette) {
        self.desk.paint = palette;
    }

    /// The reads of the open tab, the ones every tab is drawn with first.
    fn asks(&self) -> Vec<Ask> {
        let mut asks = common();
        asks.extend(self.views[self.open].asks(&self.desk));
        asks
    }

    #[must_use]
    pub fn settled(&self) -> bool {
        self.asks()
            .iter()
            .all(|ask| self.desk.entries.get(&ask.key).is_some_and(|e| e.fresh))
    }

    /// Take one piece of news from the link, and say whether anything drawn
    /// may differ.
    pub fn take(&mut self, news: News) -> bool {
        match news {
            News::Link(state) => {
                self.pending.clear();
                if state == State::Online {
                    self.stale(|_| true);
                }
                if state == State::Ended(Ended::Removed) {
                    self.left = self.copy.take().and_then(|copy| copy.erase().err());
                }
                let turned = self.link != state;
                self.link = state;
                turned
            }
            News::Answer {
                key,
                serial,
                answer,
            } => {
                if self.pending.get(&key) != Some(&serial) {
                    return false;
                }
                self.pending.remove(&key);
                let read_at = self.utc();
                let entry = self.desk.entries.entry(key.clone()).or_default();
                match answer {
                    Ok(answer) => {
                        entry.fresh = true;
                        let mut turned = entry.error.take().is_some();
                        turned |= std::mem::take(&mut entry.kept);
                        match (answer, &mut entry.held) {
                            (Some(Digested { value, digest }), held) => {
                                turned |= held.as_ref().is_none_or(|held| held.value != value);
                                *held = Some(Held {
                                    value,
                                    digest,
                                    read_at,
                                });
                            }
                            (None, Some(held)) => held.read_at = read_at,
                            // Let go since it was asked, so it is asked again whole.
                            (None, None) => entry.fresh = false,
                        }
                        if entry.opened {
                            keep(self.copy.as_ref(), &key, entry);
                        }
                        turned
                    }
                    Err(why) => {
                        entry.fresh = true;
                        let turned = entry.error.as_ref() != Some(&why);
                        entry.error = Some(why);
                        turned
                    }
                }
            }
            News::Moved(moved) => self.moved(moved),
        }
    }

    /// The seconds now in UTC.
    fn utc(&self) -> i64 {
        self.desk.now - self.desk.offset
    }

    fn moved(&mut self, moved: Moved) -> bool {
        let mut turned = false;
        if moved.reset {
            self.stale(|_| true);
            // The copy was of another library, and so is what was drawn from it.
            for entry in self.desk.entries.values_mut().filter(|entry| entry.kept) {
                *entry = Entry {
                    method: entry.method,
                    ..Entry::default()
                };
                turned = true;
            }
        } else if !moved.domains.is_empty() {
            self.stale(|method| {
                methods::find(method).is_none_or(|row| {
                    row.reads.is_empty()
                        || row.reads.iter().any(|read| moved.domains.contains(read))
                })
            });
        }
        let linked_at = self.utc();
        if let Some(copy) = &mut self.copy {
            if moved.reset {
                copy.empty();
            } else {
                copy.drop_gone(&moved.gone);
            }
            copy.set_place(Place {
                epoch: moved.epoch,
                revision: moved.revision,
                linked_at,
            });
        }
        turned
    }

    /// Ask again for the answers of the methods `moved` names.
    fn stale(&mut self, moved: impl Fn(&str) -> bool) {
        for entry in self.desk.entries.values_mut() {
            if moved(entry.method) {
                entry.fresh = false;
            }
        }
    }

    /// Move the clock on, and say whether anything drawn may differ. Answers
    /// over days are asked again when the day turns.
    pub fn tick(&mut self, at: Instant) -> bool {
        let (utc, now) = (self.clock)();
        self.desk.offset = now - utc;
        let turned = day_of(now) != day_of(self.desk.now);
        self.desk.now = now;
        if turned {
            self.stale(|_| true);
        }
        let live_at = *self.live_at.get_or_insert(at + LIVE_EVERY);
        if at >= live_at {
            self.live_at = Some(at + LIVE_EVERY);
            self.stale(|method| methods::find(method).is_some_and(|row| row.reads.is_empty()));
        }
        turned
    }

    /// Take what the open tab lacks from the copy, and say whether there was
    /// any. One answer may name the next read, so it looks until none is found.
    /// What the phone answered before the tab was opened is kept from now on.
    pub fn recall(&mut self) -> bool {
        let mut recalled = false;
        while self.asks().iter().any(|ask| self.look(ask)) {
            recalled = true;
        }
        for ask in self.asks() {
            if let Some(entry) = self.desk.entries.get_mut(&ask.key)
                && !std::mem::replace(&mut entry.opened, true)
            {
                keep(self.copy.as_ref(), &ask.key, entry);
            }
        }
        recalled
    }

    /// Take the answer to `ask` from the copy, unless one is held or the copy
    /// was looked in for it already. It is asked again once the phone is there.
    fn look(&mut self, ask: &Ask) -> bool {
        let Some(copy) = &self.copy else {
            return false;
        };
        if self.desk.missing(&ask.key).is_none()
            || !HeldCopy::keeps(ask.method)
            || !self.looked.insert(ask.key.clone())
        {
            return false;
        }
        let Some(held) = copy.read(&ask.key) else {
            return false;
        };
        let used = self.desk.turn;
        let entry = self.desk.entries.entry(ask.key.clone()).or_default();
        entry.method = ask.method;
        entry.held = Some(held);
        entry.kept = true;
        entry.opened = true;
        entry.used = used;
        true
    }

    /// What the other tabs would draw now of what the copy holds, so a change
    /// reaches it with its tab closed. What was never drawn is left out.
    fn behind(&mut self) -> Vec<Ask> {
        if self.copy.is_none() {
            return Vec::new();
        }
        let mut behind: Vec<Ask> = Vec::new();
        for at in (0..self.views.len()).filter(|at| *at != self.open) {
            behind.extend(self.views[at].asks(&self.desk));
        }
        behind.retain(|ask| {
            self.look(ask);
            let entry = self.desk.entries.get(&ask.key);
            HeldCopy::keeps(ask.method)
                && entry.is_some_and(|entry| entry.opened && entry.held.is_some())
        });
        behind
    }

    /// What the open tab lacks, to ask the phone for, and once it lacks nothing
    /// what the tabs beside it do and what the copy holds of the others. None
    /// when that was asked already or the link is down.
    pub fn wants(&mut self) -> Option<Order> {
        if self.link != State::Online {
            return None;
        }
        self.desk.turn += 1;
        let turn = self.desk.turn;
        let mut lacking = self.lacking(self.asks(), turn);
        // Marked as wanted whatever the open tab lacks, so none is let go.
        let behind = self.behind();
        let behind = self.lacking(behind, turn);
        if lacking.is_empty() {
            for beside in [(self.open + 1) % TABS.len(), self.before()] {
                let asks = self.views[beside].asks(&self.desk);
                lacking.extend(self.lacking(asks, turn));
            }
            for ask in behind {
                if lacking.iter().all(|lacked| lacked.key != ask.key) {
                    lacking.push(ask);
                }
            }
        }
        self.forget(turn);
        if lacking
            .iter()
            .all(|ask| self.pending.contains_key(&ask.key))
        {
            return None;
        }
        let mut pending = HashMap::with_capacity(lacking.len());
        let wanted = lacking
            .into_iter()
            .map(|ask| {
                let serial = self.pending.get(&ask.key).copied().unwrap_or_else(|| {
                    self.serial += 1;
                    self.serial
                });
                pending.insert(ask.key.clone(), serial);
                let held = self.desk.entries.get(&ask.key);
                let digest = held.and_then(|entry| Some(&entry.held.as_ref()?.digest));
                Wanted {
                    have: digest.filter(|digest| !digest.is_empty()).cloned(),
                    key: ask.key,
                    serial,
                    method: ask.method,
                    params: ask.params,
                }
            })
            .collect();
        self.pending = pending;
        Some(Order::Want(wanted))
    }

    /// Those of `asks` with no answer that still stands, every one of `asks`
    /// marked wanted at `turn`.
    fn lacking(&mut self, mut asks: Vec<Ask>, turn: u64) -> Vec<Ask> {
        asks.retain(|ask| {
            let entry = self.desk.entries.entry(ask.key.clone()).or_default();
            entry.method = ask.method;
            entry.used = turn;
            if !entry.fresh {
                entry.item = Item::of(ask.method, &ask.params);
            }
            !entry.fresh
        });
        asks
    }

    fn before(&self) -> usize {
        (self.open + TABS.len() - 1) % TABS.len()
    }

    /// Take one of the mouse's events, and say whether anything drawn may
    /// differ.
    pub fn mouse(&mut self, event: MouseEvent) -> bool {
        let at = (event.column, event.row);
        let plot = |at| {
            self.desk
                .found(at, |hit| (hit == Hit::Plot).then_some(()))
                .is_some()
        };
        let read = self.desk.pointer.is_some_and(plot) || plot(at);
        self.desk.pointer = Some(at);
        match event.kind {
            MouseEventKind::Moved | MouseEventKind::Drag(_) => read,
            MouseEventKind::Down(MouseButton::Left) => {
                let found = self.desk.found(at, |hit| match hit {
                    Hit::Tab(_) | Hit::Row(_) | Hit::Sort(_) => Some(hit),
                    Hit::Pane(_) | Hit::Plot => None,
                });
                match found {
                    Some(Hit::Tab(tab)) => self.open = tab,
                    Some(Hit::Row(row)) => {
                        let act = self.views[self.open].click(row, &self.desk);
                        self.act(act);
                    }
                    Some(Hit::Sort(order)) => self.views[self.open].sort(order),
                    _ => return read,
                }
                true
            }
            MouseEventKind::Down(MouseButton::Right) => {
                self.key(KeyEvent::new(KeyCode::Esc, KeyModifiers::NONE));
                true
            }
            MouseEventKind::ScrollDown | MouseEventKind::ScrollUp => {
                let down = event.kind == MouseEventKind::ScrollDown;
                let pane = self.desk.found(at, |hit| match hit {
                    Hit::Pane(pane) => Some(pane),
                    _ => None,
                });
                if let Some(pane) = pane {
                    self.views[self.open].wheel(pane, down, &self.desk);
                }
                pane.is_some()
            }
            _ => false,
        }
    }

    fn act(&mut self, act: Act) {
        match act {
            Act::None => {}
            Act::Mark(marked) => self.mark(marked),
            Act::Unmark => self.desk.marked.clear(),
        }
    }

    /// Drop the answers longest unused, past [`KEPT`]. One the copy holds is
    /// looked for there when it is wanted again.
    fn forget(&mut self, turn: u64) {
        let idle = |entry: &Entry| entry.used != turn;
        let mut used: Vec<u64> = self
            .desk
            .entries
            .values()
            .filter(|entry| idle(entry))
            .map(|entry| entry.used)
            .collect();
        if used.len() <= KEPT {
            return;
        }
        used.sort_unstable();
        let oldest_kept = used[used.len() - KEPT];
        self.desk
            .entries
            .retain(|_, entry| !idle(entry) || entry.used >= oldest_kept);
        self.looked
            .retain(|key| self.desk.entries.contains_key(key));
    }

    /// Take one key, and say what the link is to be told.
    pub fn key(&mut self, key: KeyEvent) -> Option<Order> {
        if key.modifiers.contains(KeyModifiers::CONTROL) {
            self.quit |= key.code == KeyCode::Char('c');
            return None;
        }
        if let Some(typing) = &mut self.typing {
            match key.code {
                KeyCode::Char(letter) => typing.text.push(letter),
                KeyCode::Backspace => {
                    typing.text.pop();
                }
                KeyCode::Esc => self.typing = None,
                KeyCode::Enter => {
                    let text = self.typing.take().map(|typing| typing.text);
                    self.views[self.open].search(text.unwrap_or_default().trim().to_owned());
                }
                _ => {}
            }
            return None;
        }
        match key.code {
            KeyCode::Char('q') => self.quit = true,
            KeyCode::Char('c') if self.link != State::Ended(Ended::Removed) => {
                return (self.link != State::Online).then_some(Order::Reconnect);
            }
            KeyCode::Char('r') => {
                let asks = self.asks();
                for ask in asks {
                    if let Some(entry) = self.desk.entries.get_mut(&ask.key) {
                        entry.fresh = false;
                    }
                }
            }
            KeyCode::Char('/') if self.views[self.open].searched().is_some() => {
                self.typing = Some(Typing {
                    text: String::new(),
                });
            }
            KeyCode::Tab | KeyCode::Right => self.open = (self.open + 1) % TABS.len(),
            KeyCode::BackTab | KeyCode::Left => {
                self.open = (self.open + TABS.len() - 1) % TABS.len();
            }
            KeyCode::Char('m') => self.mouse = !self.mouse,
            KeyCode::Char(letter) if Tab::of_key(letter).is_some() => {
                self.open = Tab::of_key(letter).unwrap_or(self.open);
            }
            code => {
                let act = self.views[self.open].key(code, &self.desk);
                self.act(act);
            }
        }
        None
    }

    /// Mark an activity for comparing, or take its mark away. The phone
    /// compares at most ten, so an eleventh takes the oldest's place.
    fn mark(&mut self, marked: Marked) {
        let held = &mut self.desk.marked;
        if let Some(at) = held.iter().position(|each| each.id == marked.id) {
            held.remove(at);
            return;
        }
        if held.len() == super::asks::MOST_COMPARED {
            held.remove(0);
        }
        held.push(marked);
    }

    pub fn draw(&self, frame: &mut Frame) {
        self.desk.hits.borrow_mut().clear();
        let area = frame.area();
        let said = match (&self.left, self.link.words()) {
            (Some(left), words) => Some(format!("{left}. {}", words.unwrap_or_default())),
            (None, words) => words.or_else(|| self.failed()),
        };
        let age = self.age();
        let height = said.as_ref().map_or(0, |words| {
            let width = usize::from(area.width.saturating_sub(1)).max(1);
            words.chars().count().div_ceil(width).min(2) as u16
        });
        let [bar, body, read, line, hint] = Layout::vertical([
            Constraint::Length(1),
            Constraint::Min(0),
            Constraint::Length(u16::from(age.is_some())),
            Constraint::Length(height),
            Constraint::Length(1),
        ])
        .areas(area);
        frame.render_widget(self.bar(bar), bar);
        self.draw_body(frame, body);
        if let Some(words) = age {
            frame.render_widget(Paragraph::new(words).dim(), read);
        }
        if let Some(words) = said {
            frame.render_widget(
                Paragraph::new(words)
                    .wrap(ratatui::widgets::Wrap { trim: true })
                    .style(self.desk.paint.fg(Hue::Warning)),
                line,
            );
        }
        frame.render_widget(self.hint(), hint);
    }

    /// When the open tab's answers were read, told once they may not be the
    /// phone's of now: it is away, or they are the copy's and it has not
    /// answered them yet. The oldest speaks for them all.
    fn age(&self) -> Option<String> {
        let away = self.link != State::Online;
        let oldest = self.views[self.open]
            .asks(&self.desk)
            .iter()
            .filter_map(|ask| self.desk.entries.get(&ask.key))
            .filter(|entry| away || entry.kept)
            .filter_map(|entry| Some(entry.held.as_ref()?.read_at))
            .min()?;
        Some(format!(
            "Read from the phone {}.",
            moment(oldest + self.desk.offset)
        ))
    }

    /// What a reload of the open tab failed with, while the answer before it is
    /// still drawn.
    fn failed(&self) -> Option<String> {
        self.asks().iter().find_map(|ask| {
            let entry = self.desk.entries.get(&ask.key)?;
            entry.held.as_ref()?;
            let why = entry.error.as_ref()?;
            Some(format!("Not reloaded: {why}. Press r to try again."))
        })
    }

    fn draw_body(&self, frame: &mut Frame, area: Rect) {
        if !area.is_empty() {
            self.views[self.open].draw(&self.desk, frame, area);
        }
    }

    fn hint(&self) -> Paragraph<'_> {
        if let Some(typing) = &self.typing {
            return Paragraph::new(Line::from(vec![
                Span::from("Search: ").bold(),
                Span::from(typing.text.as_str()),
                Span::from("▏"),
                Span::from("  Enter search, Esc cancel").dim(),
            ]));
        }
        let view = &self.views[self.open];
        let search = match view.searched() {
            Some("") => "/ search  ".to_owned(),
            Some(text) => format!("/ search ({text})  "),
            None => String::new(),
        };
        let mouse = if self.mouse {
            "m mouse"
        } else {
            "m mouse (off)"
        };
        Paragraph::new(format!(
            "{}  {search}r reload  {mouse}  q quit",
            view.hint()
        ))
        .dim()
    }

    /// The tab bar: every title when they fit, and otherwise the stretch of it
    /// that holds the open one, with a mark on the side that runs on.
    fn bar(&self, area: Rect) -> Line<'static> {
        let width = usize::from(area.width);
        let cell = |at: usize| format!(" {} {} ", TABS[at].key(), TABS[at].title());
        let wide = |at: usize| cell(at).chars().count();
        let (mut first, mut last) = (self.open, self.open);
        let mut used = wide(self.open) + 2;
        loop {
            let after = last + 1 < TABS.len() && used + wide(last + 1) <= width;
            if after {
                last += 1;
                used += wide(last);
            }
            let before = first > 0 && used + wide(first - 1) <= width;
            if before {
                first -= 1;
                used += wide(first);
            }
            if !after && !before {
                break;
            }
        }
        let mut spans = vec![Span::from(if first > 0 { "‹" } else { " " })];
        let mut x = area.x + 1;
        for at in first..=last {
            let width = u16::try_from(wide(at)).unwrap_or(u16::MAX);
            let room = area.right().saturating_sub(x).min(width);
            self.desk.hit(
                Rect {
                    x,
                    width: room,
                    ..area
                },
                Hit::Tab(at),
            );
            x = x.saturating_add(width);
            spans.push(if at == self.open {
                Span::styled(cell(at), self.desk.paint.chosen())
            } else {
                Span::from(cell(at))
            });
        }
        spans.push(Span::from(if last + 1 < TABS.len() { "›" } else { " " }));
        Line::from(spans)
    }
}
