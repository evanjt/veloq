//! The messages between the phone and a watch that follows the live strength
//! session, version 1, and what each message does to the session.
//!
//! The watch holds the whole plan and moves on by itself. It reports each
//! press as an event and sends it again until the phone acknowledges it, so
//! the engine sees some events more than once and applies each at most once.
//! The phone moves the session too, and each of its moves reaches the watch as
//! a place or a new plan. The phone carries the messages as they are: this
//! module reads and writes them and decides what each does, and nothing here
//! touches the database.
//!
//! Every message is a JSON object with a kind `k` and the version `v`. `id` is
//! the session, `q` the last event the engine applied for it, and `p` the
//! place number, which counts the phone's moves.
//!
//! - **plan**, phone to watch: `{"k":"plan","v":1,"id","rev","at","q","p",
//!   "part","parts","sets"}`. `sets` lists the sets still to do in the order
//!   the session walks them, each one array `[exercise, set, name, side,
//!   target, rest secs, place, of, last time]`. `exercise` and `set` are the
//!   set's address, which events and places name it by. `side` is `left`,
//!   `right` or null, `target` the reps, weight or hold with the unit, `rest
//!   secs` the rest after the set (0 for none, and for the next set of the same
//!   round), `place` and `of` the set's number among its exercise's sets, and
//!   `last time` what was done on the matching set of the latest session that
//!   did the exercise, or null. A plan comes in `parts` messages of one `rev`;
//!   the watch uses a plan once every part is in, and keeps the highest `rev`.
//!   A changed list is a new plan with a higher `rev`. `at` is when it was made,
//!   epoch seconds.
//! - **place**, phone to watch: `{"k":"place","v":1,"id","rev","at","q","p",
//!   "e","s","rest","rs","r","left"}`. Where the session is: the set at `e`,
//!   `s` in plan `rev`, to do now, or the rest before it when `rest` is 1. The
//!   rest began at `rs` and runs `r` seconds, 0 for an open rest that counts
//!   up, and `left` seconds were left at `at`. `e` and `s` are null when no set
//!   is left. Sent after each plan and whenever the phone moves the place.
//! - **ev**, watch to phone: `{"k":"ev","v":1,"id","q","p","t","e","s","m",
//!   "hr","n"}`. `q` counts from 1 for each session and the watch keeps it with
//!   the plan; it sends the oldest unacknowledged event first. `p` is the place
//!   number of the latest plan or place the watch took, `t` its clock at the
//!   press in epoch seconds, `e` and `s` the set the press is about. `m` is
//!   `end` (the set is done, a rest starts), `start` (the rest is over, the set
//!   begins), `undoEnd` and `undoStart` (a correction takes back that step),
//!   `reps` (the done set's count is `n`) or `stop`. A correction that repeats a
//!   step is sent as that step. `hr` is the watch's heart rate at the press, 0
//!   or absent when it has none.
//! - **starts**, phone to watch, while no lift is live: `{"k":"starts","v":1,
//!   "at","entries"}`. `entries` lists what the phone's start screen offers,
//!   each one array `[kind, id, name, detail]`. `kind` is `blank`, `workout`
//!   (a saved workout) or `activity` (a lift done before). The list is cut to
//!   fit one message.
//! - **begin**, watch to phone: `{"k":"begin","v":1,"c","i"}`. Starts the
//!   entry of kind `c` and id `i` as the live lift. It starts nothing while a
//!   lift is live, so a repeat is harmless. The lift's plan follows.
//! - **ack**, phone to watch: `{"k":"ack","v":1,"id","q"}`. Every event of that
//!   session up to `q` is in hand and can leave the watch.
//!
//! An event already applied, or after a gap, is acknowledged up to the last
//! one taken. An event of another session is acknowledged and changes nothing.
//! An event made before the phone's latest move, its `p` below the engine's,
//! is taken and changes nothing: the place the phone sent stands.
//!
//! The plan and the place are whole on their own, so a page that only shows
//! the session reads them and never answers.

use serde::Deserialize;
use serde_json::{Value, json};

use crate::fit::FitExerciseSet;
use crate::persistence::exercise_usage::LastTime;
use crate::persistence::strength_sessions::{SessionSet, StrengthSession};
use crate::strength::muscles::exercise_display_name;
use crate::strength::summary::set_text_with_unit;
use crate::strength::weight::WeightUnit;

pub const VERSION: u32 = 1;

/// The most a part of a plan holds, as JSON text. A data field has little
/// memory, so a long workout goes in several small messages.
pub const PART_BYTES: usize = 1024;

/// One set as the watch shows it.
#[derive(Debug, Clone, PartialEq)]
pub struct WatchSet {
    pub exercise: u32,
    pub set: u32,
    pub name: String,
    pub side: Option<String>,
    /// Reps, weight or hold as the athlete reads them, with the unit.
    pub target: String,
    /// The rest after this set, 0 for none.
    pub rest_secs: u32,
    /// The set's number among its exercise's sets, from 1.
    pub place: u32,
    pub of: u32,
    /// The matching set of the latest session that did the exercise.
    pub last: Option<String>,
}

impl WatchSet {
    fn wire(&self) -> Value {
        json!([
            self.exercise,
            self.set,
            self.name,
            self.side,
            self.target,
            self.rest_secs,
            self.place,
            self.of,
            self.last
        ])
    }
}

/// What a press on the watch meant.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Meaning {
    SetEnd,
    SetStart,
    UndoSetEnd,
    UndoSetStart,
    /// The done set's count, from the watch's own correction.
    Reps,
    Stop,
}

impl Meaning {
    fn read(word: &str) -> Option<Self> {
        Some(match word {
            "end" => Meaning::SetEnd,
            "start" => Meaning::SetStart,
            "undoEnd" => Meaning::UndoSetEnd,
            "undoStart" => Meaning::UndoSetStart,
            "reps" => Meaning::Reps,
            "stop" => Meaning::Stop,
            _ => return None,
        })
    }
}

/// One press as the watch reported it.
#[derive(Debug, Clone, PartialEq)]
pub struct WatchEvent {
    pub session_id: String,
    pub seq: u32,
    /// The watch's clock at the press, epoch seconds.
    pub at: i64,
    pub exercise: u32,
    pub set: u32,
    pub meaning: Meaning,
    pub heart_rate: Option<u32>,
    /// The place number the watch was at when it made the event.
    pub place: u32,
    /// The count a `reps` event gives the set.
    pub reps: Option<u32>,
}

/// Why a message from the watch could not be read.
#[derive(Debug, PartialEq)]
pub struct ReadError(pub String);

impl std::fmt::Display for ReadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

#[derive(Deserialize)]
/// Numbers are read as JSON numbers of either kind: the phone's bridge hands
/// a whole number over as an integer or as a decimal, so `31` and `31.0` are
/// the same count.
struct Incoming {
    k: Option<String>,
    v: Option<f64>,
    id: Option<String>,
    q: Option<f64>,
    t: Option<f64>,
    e: Option<f64>,
    s: Option<f64>,
    m: Option<String>,
    hr: Option<f64>,
    p: Option<f64>,
    n: Option<f64>,
}

/// A count or index that came as any JSON number: `None` unless it is whole,
/// zero or more and fits.
fn whole(value: f64) -> Option<u32> {
    (value.fract() == 0.0 && (0.0..=f64::from(u32::MAX)).contains(&value)).then_some(value as u32)
}

/// The event a message carries. `None` for a message that is not an event of
/// this version, which the engine leaves alone: a watch speaking a later
/// version keeps its events until a phone that reads them answers.
pub fn read_message(text: &str) -> Result<Option<WatchEvent>, ReadError> {
    let incoming: Incoming =
        serde_json::from_str(text).map_err(|error| ReadError(error.to_string()))?;
    if incoming.k.as_deref() != Some("ev") || incoming.v.and_then(whole) != Some(VERSION) {
        return Ok(None);
    }
    let missing = |field: &str| ReadError(format!("an event needs {field}"));
    let count = |value: Option<f64>, field: &str| -> Result<u32, ReadError> {
        let value = value.ok_or_else(|| missing(field))?;
        whole(value).ok_or_else(|| ReadError(format!("an event needs {field} as a whole number")))
    };
    let word = incoming.m.ok_or_else(|| missing("a meaning"))?;
    let meaning = Meaning::read(&word).ok_or_else(|| ReadError(format!("no meaning {word}")))?;
    let reps = match meaning {
        Meaning::Reps => Some(count(incoming.n, "a count")?),
        _ => None,
    };
    let at = incoming.t.ok_or_else(|| missing("a time"))?;
    if !at.is_finite() {
        return Err(missing("a time"));
    }
    Ok(Some(WatchEvent {
        session_id: incoming.id.ok_or_else(|| missing("a session"))?,
        seq: count(incoming.q, "a sequence number")?,
        at: at.floor() as i64,
        exercise: count(incoming.e, "an exercise")?,
        set: count(incoming.s, "a set")?,
        meaning,
        heart_rate: incoming
            .hr
            .filter(|bpm| bpm.is_finite())
            .and_then(|bpm| whole(bpm.round()))
            .filter(|bpm| *bpm > 0),
        place: incoming.p.and_then(whole).unwrap_or(0),
        reps,
    }))
}

/// What a start entry begins from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartKind {
    Blank,
    Workout,
    Activity,
}

impl StartKind {
    fn word(self) -> &'static str {
        match self {
            StartKind::Blank => "blank",
            StartKind::Workout => "workout",
            StartKind::Activity => "activity",
        }
    }

    fn read(word: &str) -> Option<Self> {
        Some(match word {
            "blank" => StartKind::Blank,
            "workout" => StartKind::Workout,
            "activity" => StartKind::Activity,
            _ => return None,
        })
    }
}

/// One thing the watch can start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartEntry {
    pub kind: StartKind,
    /// The saved workout or library activity, empty for a blank lift.
    pub id: String,
    pub name: String,
    pub detail: String,
}

/// The start list as a message, cut to the entries that fit [`PART_BYTES`]
/// and never empty of entries unless the list is.
pub fn start_list_message(entries: &[StartEntry], made_at: i64) -> Value {
    let mut size = 0;
    let mut wire = Vec::new();
    for entry in entries {
        let one = json!([entry.kind.word(), entry.id, entry.name, entry.detail]);
        let length = one.to_string().len() + 1;
        if !wire.is_empty() && size + length > PART_BYTES {
            break;
        }
        size += length;
        wire.push(one);
    }
    json!({"k": "starts", "v": VERSION, "at": made_at, "entries": wire})
}

/// The entry the watch chose to start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartChoice {
    pub kind: StartKind,
    pub id: String,
}

#[derive(Deserialize)]
struct Begin {
    k: Option<String>,
    v: Option<f64>,
    c: Option<String>,
    i: Option<String>,
}

/// The start choice a message carries. `None` for a message that is not a
/// start choice of this version.
pub fn read_start(text: &str) -> Result<Option<StartChoice>, ReadError> {
    let begin: Begin = serde_json::from_str(text).map_err(|error| ReadError(error.to_string()))?;
    if begin.k.as_deref() != Some("begin") || begin.v.and_then(whole) != Some(VERSION) {
        return Ok(None);
    }
    let word = begin
        .c
        .ok_or_else(|| ReadError("a start needs a kind".to_string()))?;
    let kind = StartKind::read(&word).ok_or_else(|| ReadError(format!("no start kind {word}")))?;
    let id = begin.i.unwrap_or_default();
    if kind != StartKind::Blank && id.is_empty() {
        return Err(ReadError("a start needs an id".to_string()));
    }
    Ok(Some(StartChoice { kind, id }))
}

/// The acknowledgement of every event of a session up to `seq`.
pub fn ack_message(session_id: &str, seq: u32) -> Value {
    json!({"k": "ack", "v": VERSION, "id": session_id, "q": seq})
}

/// The sets still to do, in the order the session walks them from where it
/// is. `last` holds, for each exercise by index, the latest session that did
/// it.
pub fn plan_sets(
    session: &StrengthSession,
    unit: WeightUnit,
    last: &[Option<LastTime>],
) -> Vec<WatchSet> {
    let mut walk = session.clone();
    walk.settle_position();
    let mut at = walk.current_exercise.zip(walk.current_set);
    if let Some((exercise, set)) = at
        && walk.exercises[exercise as usize].sets[set as usize].done
    {
        at = walk.position_after(exercise, set);
    }
    let mut sets = Vec::new();
    while let Some((exercise, set)) = at {
        let found = &walk.exercises[exercise as usize];
        let row = &found.sets[set as usize];
        let before = working_no(&found.sets, set as usize).and_then(|no| {
            last.get(exercise as usize)?
                .as_ref()?
                .sets
                .get(no as usize - 1)
        });
        let entry = WatchSet {
            exercise,
            set,
            name: exercise_display_name(found.exercise_category, found.exercise_name),
            side: row.side.clone(),
            target: set_text_with_unit(row, unit),
            rest_secs: 0,
            place: set + 1,
            of: found.sets.len() as u32,
            last: before.map(|before| {
                let done = SessionSet {
                    reps: before.reps,
                    weight_kg: before.weight_kg,
                    duration_secs: before.duration_secs,
                    ..SessionSet::default()
                };
                set_text_with_unit(&done, unit)
            }),
        };
        walk.exercises[exercise as usize].sets[set as usize].done = true;
        let next = walk.position_after(exercise, set);
        let rest_secs = match next {
            Some((next_exercise, _)) if !walk.round_goes_on(exercise, next_exercise) => {
                walk.rest_secs_after(exercise).unwrap_or(0)
            }
            _ => 0,
        };
        sets.push(WatchSet { rest_secs, ..entry });
        at = next;
    }
    sets
}

/// Every set of the session in the order a watch walks them from the start
/// of the plan, as if none were done: the order the watch's lap presses end
/// them in.
pub(crate) fn walk_order(session: &StrengthSession) -> Vec<(u32, u32)> {
    let mut walk = session.clone();
    for set in walk.exercises.iter_mut().flat_map(|e| e.sets.iter_mut()) {
        set.done = false;
    }
    walk.put_position(None);
    walk.settle_position();
    let mut at = walk.current_exercise.zip(walk.current_set);
    let mut order = Vec::new();
    while let Some((exercise, set)) = at {
        order.push((exercise, set));
        walk.exercises[exercise as usize].sets[set as usize].done = true;
        at = walk.position_after(exercise, set);
    }
    order
}

/// Fill the sets the phone never heard from the file the watch saved for the
/// same lift. The file's active sets, in order, are the session's sets in the
/// order the watch walks them, and each pair is taken until either list ends,
/// so when the counts differ the sets past the shorter stay as they are. A set
/// the session holds as done is never changed. One left undone is done at the
/// end of the file's set, takes the file's length as its own, keeps the reps
/// and weight it was planned with, since the watch's are guesses, and is
/// marked as filled from the file. A file set with no start or length fills
/// nothing. Answers how many sets were filled.
pub fn fill_from_watch_file(session: &mut StrengthSession, active: &[FitExerciseSet]) -> usize {
    let mut filled = 0;
    for ((exercise, set), from_file) in walk_order(session).into_iter().zip(active) {
        let row = &mut session.exercises[exercise as usize].sets[set as usize];
        let (Some(start), Some(length)) = (from_file.start_time, from_file.duration_secs) else {
            continue;
        };
        if row.done || !length.is_finite() || length < 0.0 {
            continue;
        }
        row.done = true;
        row.done_at = Some(start + length.round() as i64);
        row.duration_secs = Some(length);
        row.from_watch_file = true;
        filled += 1;
    }
    filled
}

/// The number of a set among its exercise's working sets, from 1, which is
/// the set of an earlier session it matches. `None` for a warm-up.
pub(crate) fn working_no(sets: &[SessionSet], index: usize) -> Option<u32> {
    let row = sets.get(index)?;
    (!row.warm_up).then(|| sets[..=index].iter().filter(|s| !s.warm_up).count() as u32)
}

/// A plan's sets as they go over the link.
pub fn plan_wire(sets: &[WatchSet]) -> Vec<Value> {
    sets.iter().map(WatchSet::wire).collect()
}

/// Whether a watch holding the plan `held` can follow the session to `now`
/// by a place alone: `now` is what is left of `held` from one of its sets on.
pub fn follows(held: &[Value], now: &[Value]) -> bool {
    now.len() <= held.len() && held[held.len() - now.len()..] == *now
}

/// The plan as the messages that carry it, each at most [`PART_BYTES`] of
/// sets and never empty of sets unless the plan is.
pub fn plan_messages(session_id: &str, made_at: i64, link: &LinkState) -> Vec<Value> {
    let mut parts: Vec<Vec<Value>> = vec![Vec::new()];
    let mut size = 0;
    for wire in &link.plan {
        let length = wire.to_string().len() + 1;
        let current = parts.last_mut().expect("one part at least");
        if !current.is_empty() && size + length > PART_BYTES {
            parts.push(Vec::new());
            size = 0;
        }
        parts
            .last_mut()
            .expect("one part at least")
            .push(wire.clone());
        size += length;
    }
    let count = parts.len();
    parts
        .into_iter()
        .enumerate()
        .map(|(part, sets)| {
            json!({
                "k": "plan",
                "v": VERSION,
                "id": session_id,
                "rev": link.plan_rev,
                "at": made_at,
                "q": link.last_seq,
                "p": link.place_no,
                "part": part,
                "parts": count,
                "sets": sets,
            })
        })
        .collect()
}

/// Where a session is, as a place message says it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, Deserialize)]
pub struct Place {
    /// The set to do, or the one the running rest leads to.
    pub set: Option<(u32, u32)>,
    pub rest_started_at: Option<i64>,
    /// How long the running rest lasts, `None` for an open one.
    pub rest_secs: Option<u32>,
}

/// The session's place. Two places that differ are a move the watch must hear:
/// a tick, a reopened set, a rest skipped, lengthened or shortened.
pub fn place_of(session: &StrengthSession) -> Place {
    Place {
        set: session.current_exercise.zip(session.current_set),
        rest_started_at: session.rest_started_at,
        rest_secs: session.running_rest_secs(),
    }
}

/// What the phone owes the watch.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum Owed {
    #[default]
    Nothing,
    Place,
    /// A plan, which a place follows.
    Plan,
}

impl Owed {
    pub fn code(self) -> u8 {
        self as u8
    }

    pub fn from_code(code: u8) -> Self {
        match code {
            1 => Owed::Place,
            2 => Owed::Plan,
            _ => Owed::Nothing,
        }
    }
}

/// Where the watch link of a session stands.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct LinkState {
    /// The last event applied.
    pub last_seq: u32,
    /// The phone's moves so far. A plan is a move.
    pub place_no: u32,
    pub plan_rev: u32,
    /// The plan as last made, in its wire form.
    pub plan: Vec<Value>,
    /// The place the watch was last told of, or reached by its own presses.
    pub place: Place,
    pub owed: Owed,
}

impl LinkState {
    /// Take the session as it stands after a change made on the phone. A list
    /// the watch's plan no longer holds is a new plan; else a moved place is a
    /// place. Either raises the place number, so an event the watch made
    /// before it is stale.
    pub fn phone_changed(&mut self, session: &StrengthSession, plan: &[WatchSet]) {
        let wire = plan_wire(plan);
        let place = place_of(session);
        if !follows(&self.plan, &wire) {
            self.plan = wire;
            self.plan_rev += 1;
            self.place_no += 1;
            self.owed = Owed::Plan;
        } else if place != self.place {
            self.place_no += 1;
            self.owed = self.owed.max(Owed::Place);
        }
        self.place = place;
    }

    /// A new plan for a watch joining the session or joining it again: made
    /// afresh when the list changed, and owed with its place either way.
    pub fn joined(&mut self, session: &StrengthSession, plan: &[WatchSet]) {
        self.phone_changed(session, plan);
        self.owed = Owed::Plan;
    }

    /// The messages owed, which are then no longer owed.
    pub fn take_owed(&mut self, session: &StrengthSession, now: i64) -> Vec<Value> {
        let owed = std::mem::take(&mut self.owed);
        let mut messages = Vec::new();
        if owed == Owed::Plan {
            messages.extend(plan_messages(&session.id, now, self));
        }
        if owed >= Owed::Place {
            messages.push(place_message(session, self, now));
        }
        messages
    }
}

/// The place message for a session as it stands.
pub fn place_message(session: &StrengthSession, link: &LinkState, made_at: i64) -> Value {
    let place = place_of(session);
    let left = place
        .rest_started_at
        .zip(place.rest_secs)
        .map_or(0, |(start, secs)| {
            (start + i64::from(secs) - made_at).max(0)
        });
    json!({
        "k": "place",
        "v": VERSION,
        "id": session.id,
        "rev": link.plan_rev,
        "at": made_at,
        "q": link.last_seq,
        "p": link.place_no,
        "e": place.set.map(|(exercise, _)| exercise),
        "s": place.set.map(|(_, set)| set),
        "rest": u32::from(place.rest_started_at.is_some()),
        "rs": place.rest_started_at,
        "r": place.rest_secs.unwrap_or(0),
        "left": left,
    })
}

/// What one event did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Applied {
    /// The sequence number to acknowledge: every event of the event's session
    /// up to it is in hand.
    pub ack: u32,
    /// Whether this event is the next in order and was taken, so its number
    /// is now the last applied.
    pub taken: bool,
    /// Whether the session changed.
    pub changed: bool,
}

/// Apply one event to the live session and its link. Events are taken in
/// order: one already applied, or one after a gap, changes nothing, and the
/// acknowledgement names the last one taken so the watch sends the missing
/// one again. An event of another session changes nothing and is
/// acknowledged, so the watch stops sending it. An event made before the
/// phone's latest move is taken and changes nothing. The watch is where its
/// own presses put it, so the link's place follows them.
pub fn apply_event(
    session: &mut StrengthSession,
    link: &mut LinkState,
    event: &WatchEvent,
) -> Applied {
    if event.session_id != session.id {
        return Applied {
            ack: event.seq,
            taken: false,
            changed: false,
        };
    }
    if event.seq != link.last_seq + 1 {
        return Applied {
            ack: link.last_seq,
            taken: false,
            changed: false,
        };
    }
    let changed = event.place >= link.place_no && press(session, event);
    link.last_seq = event.seq;
    if changed {
        link.place = place_of(session);
    }
    Applied {
        ack: event.seq,
        taken: true,
        changed,
    }
}

/// What a press does to the session, and whether it changed it. Each meaning
/// checks the set it names first, so a step the session already holds, such
/// as a set ticked on the phone, is not made again.
fn press(session: &mut StrengthSession, event: &WatchEvent) -> bool {
    let (exercise, set, at) = (event.exercise, event.set, event.at);
    let Some(row) = session
        .exercises
        .get(exercise as usize)
        .and_then(|found| found.sets.get(set as usize))
    else {
        return false;
    };
    let done = row.done;
    match event.meaning {
        Meaning::SetEnd => {
            !done
                && session.ended_at.is_none()
                && session.complete_set(exercise, set, None, at).is_ok()
        }
        Meaning::SetStart => {
            let resting = session.rest_started_at.is_some();
            session.end_rest(at);
            let moved = !done && place_of(session).set != Some((exercise, set));
            if moved {
                session.put_position(Some((exercise, set)));
            }
            resting || moved
        }
        Meaning::UndoSetEnd => done && session.reopen_set(exercise, set).is_ok(),
        Meaning::UndoSetStart => {
            if done || session.rest_started_at.is_some() {
                return false;
            }
            match session.rests.last().and_then(|rest| rest.started_at) {
                Some(started) => {
                    session.rests.pop();
                    session.rest_started_at = Some(started);
                    true
                }
                None => false,
            }
        }
        Meaning::Reps => {
            let Some(count) = event.reps.filter(StrengthSession::recordable_reps) else {
                return false;
            };
            let row = &mut session.exercises[exercise as usize].sets[set as usize];
            if !done {
                return false;
            }
            if row.reps.is_none() && row.duration_secs.is_some() {
                let secs = Some(f64::from(count));
                let changed = row.duration_secs != secs;
                row.duration_secs = secs;
                changed
            } else {
                let changed = row.reps != Some(count);
                row.reps = Some(count);
                changed
            }
        }
        Meaning::Stop => {
            let running = session.ended_at.is_none();
            if running {
                session.stop(false, at);
            }
            running
        }
    }
}

#[cfg(test)]
#[path = "tests/watch_link.rs"]
mod tests;
