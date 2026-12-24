//! The link to the phone, held for as long as the dashboard is open.
//!
//! A link client blocks the thread it is asked on and answers the phone only
//! while it is driven, so one thread of its own dials, serves the connection
//! between asks and asks what moved. The drawing thread hands it the open tab's
//! asks and reads what came back.

use std::collections::{HashSet, VecDeque};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, TryRecvError, channel};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use veloq_link::client::{Connection, Digested, Error};
use veloq_link::driver::{Away, Connector};
use veloq_link::request::Farewell;
use veloq_link_client::relay::Relay;

use crate::copy::Place;
use crate::link::Link;

/// The read that serves an idle link and names what changed.
const CHANGES: &str = "sync.changes";

/// An open connection to the phone.
pub trait Line {
    /// One read, waiting at most `wait` for its answer. None when the answer is
    /// still the one whose digest is `have`.
    ///
    /// # Errors
    ///
    /// When the phone refuses the read, does not answer in time or is gone.
    fn ask(
        &mut self,
        method: &str,
        params: &Value,
        have: Option<&str>,
        wait: Duration,
    ) -> Result<Option<Digested>, Error>;

    /// Answer the phone for `wait` with nothing asked.
    ///
    /// # Errors
    ///
    /// When the connection has ended.
    fn serve(&mut self, wait: Duration) -> Result<(), Error>;
}

impl Line for Connection {
    fn ask(
        &mut self,
        method: &str,
        params: &Value,
        have: Option<&str>,
        wait: Duration,
    ) -> Result<Option<Digested>, Error> {
        self.ask_unless(method, params, have, wait)
    }

    fn serve(&mut self, wait: Duration) -> Result<(), Error> {
        Self::serve(self, wait)
    }
}

/// Opens a line to the paired phone.
pub trait Dial: Send + 'static {
    type Line: Line;

    /// # Errors
    ///
    /// When the phone cannot be reached.
    fn dial(&mut self) -> Result<Self::Line, Error>;
}

impl<R: Relay + Send + 'static> Dial for Link<R> {
    type Line = Connection;

    fn dial(&mut self) -> Result<Connection, Error> {
        self.connect()
    }
}

/// How the link is kept.
#[derive(Debug, Clone, Copy)]
pub struct Pace {
    /// Between two asks of what moved.
    pub poll: Duration,
    /// The longest one wait on the connection before the open tab's asks are looked for.
    pub slice: Duration,
    /// How long a read may take.
    pub ask_wait: Duration,
    /// How long the phone may take to say what moved before it counts as gone.
    pub poll_wait: Duration,
    /// Before the first dial after a failed one, doubling to `retry_last`. A
    /// relayed dial waits for the phone itself, so this only spaces the failures.
    pub retry_first: Duration,
    pub retry_last: Duration,
}

impl Default for Pace {
    fn default() -> Self {
        Self {
            poll: Duration::from_secs(2),
            slice: Duration::from_millis(20),
            ask_wait: Duration::from_secs(20),
            poll_wait: Duration::from_secs(10),
            retry_first: Duration::from_secs(1),
            retry_last: Duration::from_secs(8),
        }
    }
}

/// Why there is no line, while it is being dialled.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Absent {
    /// The app left the front of the phone.
    Background,
    /// Nothing answers: the app is closed or the phone cannot be reached.
    Silent,
    /// The phone answered, and no path to it opened.
    NoPath,
    /// The dial failed on this computer's side.
    Failed(String),
}

/// Why the line ended for good, or until the athlete asks again.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ended {
    /// This computer is no longer linked.
    Removed,
    /// The athlete ended the connection on the phone.
    Disconnected,
    /// The link is switched off on the phone.
    SwitchedOff,
    /// The phone and this client speak no common version.
    Refused(String),
}

/// Where the link stands.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    /// The first dial, or one the athlete asked for, is under way.
    Dialling,
    Online,
    Away(Absent),
    Ended(Ended),
}

impl State {
    /// What `error` leaves the link in, `before` being where it stood. A phone
    /// that said it left the front is still named so once it stops answering.
    fn after(error: &Error, before: &Self) -> Self {
        match error {
            Error::Lost(Some(Farewell::Removed)) => Self::Ended(Ended::Removed),
            Error::Lost(Some(Farewell::SwitchedOff)) => Self::Ended(Ended::SwitchedOff),
            Error::Lost(Some(Farewell::Disconnected | Farewell::Declined)) => {
                Self::Ended(Ended::Disconnected)
            }
            Error::Refused { .. } => Self::Ended(Ended::Refused(error.to_string())),
            Error::NoPath => Self::Away(Absent::NoPath),
            _ => Self::Away(match Away::of(error) {
                Some(Away::Background) => Absent::Background,
                Some(_) if *before == Self::Away(Absent::Background) => Absent::Background,
                Some(_) => Absent::Silent,
                None => Absent::Failed(error.to_string()),
            }),
        }
    }

    /// What the dashboard says about it, none while the link is up.
    #[must_use]
    pub fn words(&self) -> Option<String> {
        Some(match self {
            Self::Online => return None,
            Self::Dialling => "Reaching the phone. Open Veloq on it if it is closed.".into(),
            Self::Away(Absent::Background) => {
                "Veloq is in the background on the phone. Waiting for it to come back.".into()
            }
            Self::Away(Absent::Silent) => {
                "Waiting for Veloq: it seems closed, the phone is out of reach, or the versions differ and \
                 Veloq or this client needs an update. Retrying."
                    .into()
            }
            Self::Away(Absent::NoPath) => {
                "The phone answered, but no path to it opened. Try one network or VPN. Retrying."
                    .into()
            }
            Self::Away(Absent::Failed(why)) => format!("No link yet, retrying: {why}"),
            Self::Ended(Ended::Removed) => {
                "This computer was removed in Veloq. Quit, then pair again: veloq pair".into()
            }
            Self::Ended(Ended::Disconnected) => {
                "The connection was ended on the phone. Press c to reconnect.".into()
            }
            Self::Ended(Ended::SwitchedOff) => {
                "The link is switched off in Veloq. Switch it on, then press c.".into()
            }
            Self::Ended(Ended::Refused(why)) => why.clone(),
        })
    }
}

/// One read of the open tab. The key names the place its answer is kept, and
/// the serial tells an ask from the same one asked again.
#[derive(Debug, Clone, PartialEq)]
pub struct Wanted {
    pub key: String,
    pub serial: u64,
    pub method: &'static str,
    pub params: Value,
    /// The digest of the answer held, for the phone to say whether it stands.
    pub have: Option<String>,
}

/// What moved in the library since the dashboard last asked.
#[derive(Debug, Default)]
pub struct Moved {
    /// The phone's library, and where its change feed now stands.
    pub epoch: String,
    pub revision: u64,
    /// The whole library moved, or it is another one than before.
    pub reset: bool,
    pub domains: Vec<String>,
    /// The items removed, by domain.
    pub gone: Value,
}

/// What the drawing thread tells the link.
#[derive(Debug)]
pub enum Order {
    /// The reads wanted now, in order, in place of any not yet asked.
    Want(Vec<Wanted>),
    /// Dial again after an end the athlete can undo.
    Reconnect,
}

/// What the link tells the drawing thread.
#[derive(Debug)]
pub enum News {
    Link(State),
    Answer {
        key: String,
        serial: u64,
        /// None when the answer held still stands.
        answer: Result<Option<Digested>, String>,
    },
    /// Told once on every connection, and then whenever something moved.
    Moved(Moved),
}

/// The thread that holds the link. Dropping it ends the thread at its next
/// look at the orders and never waits for a dial.
pub struct Keeper {
    orders: Sender<Order>,
    news: Receiver<News>,
}

impl Keeper {
    /// Hold the link through `dial`, `place` being where in the phone's change
    /// feed the answers held already stand.
    pub fn start<D: Dial>(dial: D, pace: Pace, place: &Place) -> Self {
        let seen = Seen {
            epoch: place.epoch.clone(),
            revision: place.revision,
        };
        let (orders, taken) = channel();
        let (told, news) = channel();
        std::thread::spawn(move || keep(dial, pace, seen, &taken, &told));
        Self { orders, news }
    }

    pub fn order(&self, order: Order) {
        // The thread outlives every order but the drop; there is none to tell.
        let _ = self.orders.send(order);
    }

    /// The next news, waiting at most `wait` for it.
    #[must_use]
    pub fn news(&self, wait: Duration) -> Option<News> {
        self.news.recv_timeout(wait).ok()
    }

    /// End the link, giving an open connection up to `wait` to tell the phone.
    pub fn close(self, wait: Duration) {
        let Self { orders, news } = self;
        drop(orders);
        let until = Instant::now() + wait;
        while news
            .recv_timeout(until.saturating_duration_since(Instant::now()))
            .is_ok()
        {}
    }
}

/// Why a held line was let go.
enum Gone {
    Quit,
    Lost(Error),
}

impl From<Error> for Gone {
    fn from(error: Error) -> Self {
        Self::Lost(error)
    }
}

/// The place in the phone's change feed this client last settled at.
struct Seen {
    epoch: String,
    revision: u64,
}

impl Seen {
    /// Nothing moved since.
    fn still(&self) -> Moved {
        Moved {
            epoch: self.epoch.clone(),
            revision: self.revision,
            ..Moved::default()
        }
    }
}

fn keep<D: Dial>(
    mut dial: D,
    pace: Pace,
    mut seen: Seen,
    orders: &Receiver<Order>,
    news: &Sender<News>,
) {
    let mut state = State::Dialling;
    let mut delay = pace.retry_first;
    loop {
        let error = match dial.dial() {
            Ok(mut line) => match hold(&mut line, pace, &mut seen, orders, news, &mut state) {
                Gone::Quit => return,
                Gone::Lost(error) => error,
            },
            Err(error) => error,
        };
        if state == State::Online {
            delay = pace.retry_first;
        }
        let next = State::after(&error, &state);
        if next != state {
            state = next;
            if news.send(News::Link(state.clone())).is_err() {
                return;
            }
        }
        let again = match &state {
            State::Ended(_) => asked_again(orders, None),
            _ => asked_again(orders, Some(delay)),
        };
        delay = (delay * 2).min(pace.retry_last);
        match again {
            Again::Quit => return,
            Again::Asked => {
                state = State::Dialling;
                if news.send(News::Link(State::Dialling)).is_err() {
                    return;
                }
            }
            Again::Due => {}
        }
    }
}

enum Again {
    Quit,
    Asked,
    Due,
}

/// Wait for the athlete to ask for another dial, or for `delay` to pass when
/// one is due anyway. Reads wanted meanwhile are dropped: the dashboard asks
/// afresh once the link is up.
fn asked_again(orders: &Receiver<Order>, delay: Option<Duration>) -> Again {
    let until = delay.map(|delay| Instant::now() + delay);
    loop {
        let order = match until {
            Some(until) => {
                match orders.recv_timeout(until.saturating_duration_since(Instant::now())) {
                    Err(RecvTimeoutError::Timeout) => return Again::Due,
                    Err(RecvTimeoutError::Disconnected) => return Again::Quit,
                    Ok(order) => order,
                }
            }
            None => match orders.recv() {
                Err(_) => return Again::Quit,
                Ok(order) => order,
            },
        };
        if let Order::Reconnect = order {
            return Again::Asked;
        }
    }
}

/// Serve `line` until it ends: the wanted reads in order, what moved every
/// `pace.poll`, and the phone's own traffic in between.
fn hold(
    line: &mut impl Line,
    pace: Pace,
    seen: &mut Seen,
    orders: &Receiver<Order>,
    news: &Sender<News>,
    state: &mut State,
) -> Gone {
    let mut queue: VecDeque<Wanted> = VecDeque::new();
    // An order crosses the answers on their way back, so it may name a read
    // already served.
    let mut served: HashSet<u64> = HashSet::new();
    let mut poll_at = Instant::now();
    loop {
        loop {
            match orders.try_recv() {
                Ok(Order::Want(wanted)) => {
                    served.retain(|serial| wanted.iter().any(|want| want.serial == *serial));
                    queue = wanted
                        .into_iter()
                        .filter(|want| !served.contains(&want.serial))
                        .collect();
                }
                Ok(Order::Reconnect) => {}
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => return Gone::Quit,
            }
        }
        let step = if Instant::now() >= poll_at {
            let moved = changes(line, pace, seen);
            poll_at = Instant::now() + pace.poll;
            moved.map(|moved| {
                if *state == State::Online {
                    return moved.map(News::Moved).into_iter().collect();
                }
                *state = State::Online;
                let moved = moved.unwrap_or_else(|| seen.still());
                vec![News::Link(State::Online), News::Moved(moved)]
            })
        } else if let Some(want) = queue.pop_front() {
            served.insert(want.serial);
            read(line, pace, seen, want)
        } else {
            line.serve(pace.slice).map(|()| Vec::new())
        };
        match step {
            Ok(told) => {
                for each in told {
                    if news.send(each).is_err() {
                        return Gone::Quit;
                    }
                }
            }
            Err(error) => return error.into(),
        }
    }
}

/// One wanted read. A read the phone does not answer in time costs the line
/// only when the phone does not answer a small one either.
fn read(
    line: &mut impl Line,
    pace: Pace,
    seen: &mut Seen,
    want: Wanted,
) -> Result<Vec<News>, Error> {
    let mut moved = None;
    let answer = match line.ask(
        want.method,
        &want.params,
        want.have.as_deref(),
        pace.ask_wait,
    ) {
        Ok(answer) => Ok(answer),
        Err(error @ (Error::Remote(_) | Error::Unreadable(_))) => Err(error.to_string()),
        Err(Error::TimedOut) => {
            moved = changes(line, pace, seen)?;
            Err("the phone did not answer in time".to_owned())
        }
        Err(error) => return Err(error),
    };
    let answered = News::Answer {
        key: want.key,
        serial: want.serial,
        answer,
    };
    Ok(std::iter::once(answered)
        .chain(moved.map(News::Moved))
        .collect())
}

/// Ask what moved since `seen`, none when nothing did. A phone that refuses the
/// ask is still there, so a refusal is no change.
fn changes(line: &mut impl Line, pace: Pace, seen: &mut Seen) -> Result<Option<Moved>, Error> {
    let params = json!({ "epoch": seen.epoch, "revision": seen.revision });
    let answer = match line.ask(CHANGES, &params, None, pace.poll_wait) {
        Ok(answer) => answer.map_or(Value::Null, |answer| answer.value),
        Err(Error::Remote(_)) => return Ok(None),
        Err(error) => return Err(error),
    };
    let before = seen.revision;
    seen.epoch = answer["epoch"].as_str().unwrap_or_default().to_owned();
    seen.revision = answer["revision"].as_u64().unwrap_or(before);
    let moved = Moved {
        reset: answer["reset"] == true,
        domains: answer["domains"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|domain| domain.as_str().map(str::to_owned))
            .collect(),
        gone: answer["gone"].clone(),
        ..seen.still()
    };
    let named = moved.reset || !moved.domains.is_empty() || seen.revision != before;
    Ok(named.then_some(moved))
}
