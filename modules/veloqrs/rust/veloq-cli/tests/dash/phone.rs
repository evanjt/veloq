//! A phone whose answers and absences a test scripts, and a desk the dashboard
//! is drawn on.

use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use ratatui::Terminal;
use ratatui::backend::TestBackend;
use ratatui::crossterm::event::{
    KeyCode, KeyEvent, KeyModifiers, MouseButton, MouseEvent, MouseEventKind,
};
use ratatui::style::Color;
use serde_json::{Value, json};
use veloq_cli::copy::HeldCopy;
use veloq_cli::dash::Session;
use veloq_cli::dash::link::{Dial, Line, Pace};
use veloq_cli::dash::palette::Palette;
use veloq_link::client::{Digested, Error};
use veloq_link::digest::result_digest;

/// The wall clock every test draws at: 2024-06-12 09:00:00.
pub const NOW: i64 = 1_718_182_800;

/// Waits short enough for a test to see several.
pub fn quick() -> Pace {
    Pace {
        poll: Duration::from_millis(4),
        slice: Duration::from_millis(1),
        ask_wait: Duration::from_millis(50),
        poll_wait: Duration::from_millis(50),
        retry_first: Duration::from_millis(1),
        retry_last: Duration::from_millis(2),
    }
}

enum Reach {
    Front,
    Away(Error),
    Hanging,
}

struct Held {
    reach: Reach,
    /// What every ask on an open line fails with.
    cut: Option<Error>,
    answers: HashMap<&'static str, Value>,
    refused: HashMap<&'static str, Error>,
    held_back: &'static str,
    sections: Option<usize>,
    asked: Vec<(String, Value)>,
    moved: Vec<&'static str>,
    gone: Value,
    epoch: &'static str,
    revision: u64,
    /// The asks answered with the digest they named.
    stood: Vec<String>,
    dials: usize,
}

pub struct Phone {
    held: Mutex<Held>,
    turned: Condvar,
}

impl Phone {
    pub fn with(answers: HashMap<&'static str, Value>) -> Arc<Self> {
        Arc::new(Self {
            held: Mutex::new(Held {
                reach: Reach::Front,
                cut: None,
                answers,
                refused: HashMap::new(),
                held_back: "",
                sections: None,
                asked: Vec::new(),
                moved: Vec::new(),
                gone: json!({}),
                epoch: "library",
                revision: 1,
                stood: Vec::new(),
                dials: 0,
            }),
            turned: Condvar::new(),
        })
    }

    fn held(&self) -> MutexGuard<'_, Held> {
        self.held.lock().unwrap()
    }

    fn turn(&self, change: impl FnOnce(&mut Held)) {
        change(&mut self.held());
        self.turned.notify_all();
    }

    /// The open line ends with `cut` and every dial fails with `dialled`.
    pub fn leave(&self, cut: Error, dialled: Error) {
        self.turn(|held| {
            held.cut = Some(cut);
            held.reach = Reach::Away(dialled);
        });
    }

    pub fn come_back(&self) {
        self.turn(|held| {
            held.cut = None;
            held.reach = Reach::Front;
        });
    }

    /// No dial ends until the phone comes back.
    pub fn hang(&self) {
        self.turn(|held| held.reach = Reach::Hanging);
    }

    pub fn hanging(&self) -> bool {
        matches!(self.held().reach, Reach::Hanging)
    }

    pub fn answer(&self, method: &'static str, value: Value) {
        self.turn(|held| {
            held.answers.insert(method, value);
        });
    }

    pub fn refuse(&self, method: &'static str, error: Error) {
        self.turn(|held| {
            held.refused.insert(method, error);
        });
    }

    /// `method` is not answered until another is held back.
    pub fn hold_back(&self, method: &'static str) {
        self.turn(|held| held.held_back = method);
    }

    /// The library holds `count` sections, each named by its place.
    pub fn sections(&self, count: usize) {
        self.turn(|held| held.sections = Some(count));
    }

    pub fn moved(&self, domains: &[&'static str]) {
        self.turn(|held| {
            held.moved = domains.to_vec();
            held.revision += 1;
        });
    }

    /// The phone removed the activity `id`.
    pub fn removed(&self, id: &str) {
        self.turn(|held| {
            held.moved = vec!["activities"];
            held.gone = json!({ "activities": [id] });
            held.revision += 1;
        });
    }

    /// The phone holds another library than before.
    pub fn another_library(&self, epoch: &'static str) {
        self.turn(|held| held.epoch = epoch);
    }

    /// Whether an ask of `method` named the answer the phone still gives.
    pub fn stood(&self, method: &str) -> bool {
        self.held().stood.iter().any(|stood| stood == method)
    }

    pub fn dials(&self) -> usize {
        self.held().dials
    }

    pub fn params(&self, method: &str) -> Vec<Value> {
        self.held()
            .asked
            .iter()
            .filter(|(asked, _)| asked == method)
            .map(|(_, params)| params.clone())
            .collect()
    }

    pub fn count(&self, method: &str) -> usize {
        self.params(method).len()
    }

    pub fn methods(&self) -> Vec<String> {
        self.held().asked.iter().map(|(m, _)| m.clone()).collect()
    }
}

fn page_of_sections(count: usize, params: &Value) -> Value {
    let offset = params["sectionOffset"].as_u64().unwrap_or(0) as usize;
    let limit = params["sectionLimit"].as_u64().unwrap_or(0) as usize;
    let end = count.min(offset + limit);
    let rows: Vec<Value> = (offset..end)
        .map(|at| {
            json!({
                "id": format!("section-{at}"),
                "name": format!("Section {at} "),
                "visitCount": 14,
                "distanceMeters": 840.0,
                "bestTimeSecs": 238.0,
            })
        })
        .collect();
    json!({
        "sectionCount": count,
        "filteredSectionCount": count,
        "sections": rows,
        "hasMoreSections": end < count,
        "groups": [],
    })
}

pub struct Reached(Arc<Phone>);

impl Dial for Reached {
    type Line = Open;

    fn dial(&mut self) -> Result<Open, Error> {
        let mut held = self.0.held();
        held.dials += 1;
        while matches!(held.reach, Reach::Hanging) {
            held = self.0.turned.wait(held).unwrap();
        }
        match &held.reach {
            Reach::Away(error) => Err(error.clone()),
            _ => Ok(Open(self.0.clone())),
        }
    }
}

pub struct Open(Arc<Phone>);

impl Line for Open {
    fn ask(
        &mut self,
        method: &str,
        params: &Value,
        have: Option<&str>,
        _: Duration,
    ) -> Result<Option<Digested>, Error> {
        let value = self.answer(method, params)?;
        let digest = result_digest(&value.to_string());
        if have == Some(digest.as_str()) {
            self.0.held().stood.push(method.to_owned());
            return Ok(None);
        }
        Ok(Some(Digested { value, digest }))
    }

    fn serve(&mut self, wait: Duration) -> Result<(), Error> {
        let held = self.0.held();
        let (held, _) = self.0.turned.wait_timeout(held, wait).unwrap();
        held.cut.clone().map_or(Ok(()), Err)
    }
}

impl Open {
    fn answer(&self, method: &str, params: &Value) -> Result<Value, Error> {
        let mut held = self.0.held();
        while held.held_back == method {
            held = self.0.turned.wait(held).unwrap();
        }
        held.asked.push((method.to_owned(), params.clone()));
        if let Some(error) = held
            .cut
            .clone()
            .or_else(|| held.refused.get(method).cloned())
        {
            return Err(error);
        }
        let gone = held.gone["activities"].as_array();
        if gone.is_some_and(|gone| gone.contains(&params["id"])) {
            return Err(Error::Remote("no such activity".into()));
        }
        if method == "sync.changes" {
            let reset = params["epoch"] != held.epoch;
            let behind = params["revision"].as_u64().unwrap_or(0) < held.revision;
            let (domains, gone) = if !reset && behind {
                (json!(held.moved), held.gone.clone())
            } else {
                (json!([]), json!({}))
            };
            return Ok(json!({
                "epoch": held.epoch,
                "revision": held.revision,
                "reset": reset,
                "domains": domains,
                "changed": {},
                "gone": gone,
            }));
        }
        if let (Some(count), "routes.screen") = (held.sections, method) {
            return Ok(page_of_sections(count, params));
        }
        held.answers
            .get(method)
            .cloned()
            .ok_or_else(|| Error::Remote(format!("no answer scripted for {method}")))
    }
}

/// How many turns a test waits for what it expects, each up to `TURN`.
const TURNS: usize = 2_000;
const TURN: Duration = Duration::from_millis(5);

pub struct Desk {
    session: Session,
    terminal: Terminal<TestBackend>,
}

impl Desk {
    pub fn open(phone: &Arc<Phone>, width: u16, height: u16) -> Self {
        Self::over(phone, None, NOW, width, height)
    }

    /// A dashboard opening from `copy`, on a clock that reads `now`.
    pub fn over(
        phone: &Arc<Phone>,
        copy: Option<HeldCopy>,
        now: i64,
        width: u16,
        height: u16,
    ) -> Self {
        Self {
            session: Session::new(Reached(phone.clone()), quick(), copy, move || (now, now)),
            terminal: Terminal::new(TestBackend::new(width, height)).unwrap(),
        }
    }

    pub fn paint(&mut self, palette: Palette) {
        self.session.paint(palette);
        self.turn();
    }

    pub fn mouse(&mut self, kind: MouseEventKind, (column, row): (u16, u16)) {
        self.session.mouse(MouseEvent {
            kind,
            column,
            row,
            modifiers: KeyModifiers::NONE,
        });
        self.turn();
    }

    pub fn click(&mut self, at: (u16, u16)) {
        self.mouse(MouseEventKind::Down(MouseButton::Left), at);
    }

    /// The cell the first of `text` is drawn in.
    pub fn find(&self, text: &str) -> (u16, u16) {
        let height = self.terminal.backend().buffer().area.height;
        (0..height)
            .find_map(|y| {
                let row = self.row(y);
                let at = row.find(text)?;
                Some((u16::try_from(row[..at].chars().count()).unwrap(), y))
            })
            .unwrap_or_else(|| panic!("no {text}:\n{}", self.screen()))
    }

    /// Whether a mark of a plot, a braille dot, a block or an attempt, is drawn
    /// in `colour`.
    pub fn plots(&self, colour: Color) -> bool {
        self.terminal.backend().buffer().content.iter().any(|cell| {
            cell.fg == colour
                && cell.symbol().chars().all(|mark| {
                    ('\u{2801}'..='\u{28ff}').contains(&mark)
                        || ('▁'..='▏').contains(&mark)
                        || mark == '●'
                })
        })
    }

    /// Whether any cell carries a colour of its own.
    pub fn coloured(&self) -> bool {
        self.terminal
            .backend()
            .buffer()
            .content
            .iter()
            .any(|cell| cell.fg != Color::Reset || cell.bg != Color::Reset)
    }

    /// One turn drawn only when there is something new, and whether it was.
    pub fn rendered(&mut self) -> bool {
        self.session.step(TURN);
        self.session.render(&mut self.terminal).unwrap()
    }

    pub fn wants_mouse(&self) -> bool {
        self.session.wants_mouse()
    }

    pub fn press(&mut self, code: KeyCode) {
        self.key(KeyEvent::new(code, KeyModifiers::NONE));
    }

    pub fn key(&mut self, key: KeyEvent) {
        self.session.key(key);
        self.turn();
    }

    pub fn quitting(&self) -> bool {
        self.session.quitting()
    }

    pub fn close(self) {
        self.session.close();
    }

    fn turn(&mut self) {
        self.session.step(TURN);
        self.terminal
            .draw(|frame| self.session.draw(frame))
            .unwrap();
    }

    pub fn row(&self, y: u16) -> String {
        let buffer = self.terminal.backend().buffer();
        (0..buffer.area.width)
            .map(|x| buffer[(x, y)].symbol())
            .collect()
    }

    pub fn screen(&self) -> String {
        (0..self.terminal.backend().buffer().area.height)
            .map(|y| self.row(y) + "\n")
            .collect()
    }

    pub fn until_true(&mut self, what: &str, mut holds: impl FnMut(&str) -> bool) {
        for _ in 0..TURNS {
            if holds(&self.screen()) {
                return;
            }
            self.turn();
        }
        panic!("{what} never came:\n{}", self.screen());
    }

    pub fn until(&mut self, text: &str) {
        self.until_true(text, |screen| screen.contains(text));
    }

    pub fn until_gone(&mut self, text: &str) {
        self.until_true("the end of it", |screen| !screen.contains(text));
    }

    /// Until the open tab has every answer it asks for.
    pub fn settle(&mut self) {
        for _ in 0..TURNS {
            self.turn();
            if self.session.settled() {
                return;
            }
        }
        panic!("the tab never settled:\n{}", self.screen());
    }

    pub fn idle(&mut self, turns: usize) {
        for _ in 0..turns {
            self.turn();
        }
    }
}
