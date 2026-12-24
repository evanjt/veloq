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
//!   "part","parts","done","sets"}`. `done` is how many sets of the session
//!   are done outside `sets`, which a watch adds to its own count; a field
//!   that predates it reads none. `sets` lists the sets still to do in the order
//!   the session walks them, each one array `[exercise, set, name, side,
//!   target, rest secs, place, of, last time, weights, count, timed]`. `count` is
//!   the set's reps, or a hold's seconds when `timed` is 1, and 0 for neither. `exercise` and `set` are the
//!   set's address, which events and places name it by. `side` is `left`,
//!   `right` or empty, `target` the reps, weight or hold with the unit, `rest
//!   secs` the rest after the set (0 for none, and for the next set of the same
//!   round), `place` and `of` the set's number among its exercise's sets, and
//!   `last time` what was done on the matching set of the latest session that
//!   did the exercise, or empty, and `weights` the weights the athlete can load
//!   near the target, in their unit, lightest first, or empty for a set with no
//!   weight. No message holds a null: the watch library cannot hash one, so a
//!   row's missing value is empty and a dictionary leaves its key out. A plan comes in `parts` messages of one `rev`;
//!   the watch uses a plan once every part is in, and keeps the highest `rev`.
//!   A changed list is a new plan with a higher `rev`. `at` is when it was made,
//!   epoch seconds.
//! - **place**, phone to watch: `{"k":"place","v":1,"id","rev","at","q","p",
//!   "e","s","rest","rs","r","left"}`. Where the session is: the set at `e`,
//!   `s` in plan `rev`, to do now, or the rest before it when `rest` is 1. The
//!   rest began at `rs` and runs `r` seconds, 0 for an open rest that counts
//!   up, and `left` seconds were left at `at`. `e` and `s` are left out when no set
//!   is left, and `rs` when no rest runs. Sent after each plan and whenever the phone moves the place.
//! - **ev**, watch to phone: `{"k":"ev","v":1,"id","q","p","t","e","s","m",
//!   "hr","n"}`. `q` counts from 1 for each session and the watch keeps it with
//!   the plan; it sends the oldest unacknowledged event first. `p` is the place
//!   number of the latest plan or place the watch took, `t` its clock at the
//!   press in epoch seconds, `e` and `s` the set the press is about. `m` is
//!   `end` (the set is done, a rest starts), `start` (the rest is over, the set
//!   begins), `undoEnd` and `undoStart` (a correction takes back that step),
//!   `reps` (the done set's count is `n`), `weight` (the done set's weight is `w`,
//!   in the athlete's unit), `pause` (the timer stopped, the
//!   field still runs), `resume` (the timer started again) or `stop`. A
//!   correction that repeats a
//!   step is sent as that step. `hr` is the watch's heart rate at the press, 0
//!   or absent when it has none.
//! - **hr**, watch to phone: `{"k":"hr","v":1,"id","t","b"}`. The watch's
//!   current heart rate `b` at its clock `t`, sent about every 5 seconds while
//!   a lift is live. It is never queued, acknowledged or sent again, so it
//!   carries no `q` and is never answered; an event always goes first. A
//!   reading no newer than the latest one kept for the session is dropped.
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
//! - **over**, phone to watch: `{"k":"over","v":1,"id","at"}`. The lift `id`
//!   was finished or discarded on the phone. A watch holding that session
//!   drops the lift, its plan and its waiting presses; an `over` for another
//!   session changes nothing. Sent once, on a finish or a discard only: a stop
//!   the review can undo sends nothing.
//! - **hello**, both ways: `{"k":"hello","v":1}` from the phone asks the field
//!   to answer, and the field's own is `{"k":"hello","v":1,"app","id","rev"}`.
//!   `app` is the field's version, and `id` and `rev` the session and plan
//!   revision it holds, when it names them. A field that names a plan other
//!   than the live one is owed the live one. The sets field's hello adds
//!   `"field":"sets"`: it is kept apart, owes nothing and never counts as the
//!   lift field being heard.
//!
//! An event already applied, or after a gap, is acknowledged up to the last
//! one taken. An event of another session is acknowledged and changes nothing.
//! A press is judged by what it says. A stop and a pause always apply, and a
//! resume always ends a pause the watch made and never reopens a lift the
//! phone stopped. A press about a set is stale when its `p` is below the place
//! number at which the phone last moved the set in hand, ended or carried on
//! the lift, or changed which set an address names, as removing, moving or
//! inserting an exercise above does. A changed weight, count or rest, or a set
//! added at the end, leaves every address as it was. A stale press is taken
//! and changes nothing, and the plan and the place are owed again, so the
//! watch goes back to where the phone is. A press older than the phone's
//! latest move that applies is owed a place after it, since the plan of that
//! move put the watch back. An event made before the watch last joined and
//! applied after it is owed a place for the same reason: the join's place went
//! out without it, and the watch drops a place that is not newer than its own
//! count.
//!
//! An event with a readable session and number is always answered. One whose
//! meaning this engine does not know, or whose value it cannot use, is taken
//! in turn, changes nothing and is acknowledged: the watch removes a press only
//! when it is named, so an unanswered one would hold back every press after it.
//! A later field may therefore add a meaning within version 1, and an older
//! phone still keeps the order. A message with no usable session or number
//! stays unanswered.
//!
//! The plan and the place are whole on their own, so a page that only shows
//! the session reads them and never answers.

use serde::Deserialize;
use serde_json::{Value, json};

use crate::fit::FitExerciseSet;
use crate::persistence::exercise_usage::LastTime;
use crate::persistence::strength_sessions::{SessionSet, StrengthSession};
use crate::strength::catalogue::{self, Equipment};
use crate::strength::loading::{self, EquipmentSetup};
use crate::strength::muscles::exercise_display_name;
use crate::strength::summary::set_text_with_unit;
use crate::strength::weight::{WeightUnit, display_plate_weight, step_sizes, stored_weight_kg};
use crate::types::WholeNumber;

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
    /// The weights the athlete can load near the target, in their unit,
    /// lightest first. Empty for a set with no weight.
    pub weights: Vec<f64>,
    /// What the set asks for as a number: its reps, or the seconds of a hold,
    /// 0 when it names neither. A watch lists corrections around it and does
    /// not read it out of `target`.
    pub count: u32,
    /// The count is seconds, for a hold, and not reps.
    pub timed: bool,
}

/// How many weights the list holds on each side of the target.
const WEIGHTS_EACH_SIDE: usize = 3;

/// The most a corrected weight can be, in kilograms.
const MOST_WEIGHT_KG: f64 = 1000.0;

/// The weights the athlete can load near `target_kg`, in their unit: what
/// their bars, plates and fixed pieces make, else the ordinary step either
/// side of the target.
fn weight_choices(
    found: &crate::persistence::strength_sessions::SessionExercise,
    target_kg: f64,
    unit: WeightUnit,
    setup: &EquipmentSetup,
) -> Vec<f64> {
    let entry = found
        .exercise_name
        .and_then(|name| catalogue::lookup(found.exercise_category, name));
    let equipment = entry.as_ref().map_or(Equipment::Other, |e| e.equipment);
    let one_sided = entry.as_ref().is_some_and(|e| e.one_sided);
    let ez_bar_lift = entry.as_ref().is_some_and(|e| e.is_ez_bar());
    if let Some(kgs) = loading::loadable_near(
        setup,
        equipment,
        one_sided,
        ez_bar_lift,
        target_kg,
        WEIGHTS_EACH_SIDE,
    ) {
        return kgs
            .into_iter()
            .map(|kg| display_plate_weight(kg, unit))
            .collect();
    }
    let step = step_sizes(equipment, unit).weight;
    let shown = display_plate_weight(target_kg, unit);
    let each = WEIGHTS_EACH_SIDE as i32;
    (-each..=each)
        .map(|n| shown + step * f64::from(n))
        .filter(|weight| *weight >= 0.0)
        .collect()
}

/// The reps of a set, or the seconds of a hold with none, else 0.
fn set_count(row: &SessionSet) -> u32 {
    match (row.reps, row.duration_secs) {
        (Some(reps), _) => reps,
        (None, Some(secs)) => secs.max(0.0).round() as u32,
        (None, None) => 0,
    }
}

impl WatchSet {
    fn wire(&self) -> Value {
        json!([
            self.exercise,
            self.set,
            self.name,
            self.side.as_deref().unwrap_or(""),
            self.target,
            self.rest_secs,
            self.place,
            self.of,
            self.last.as_deref().unwrap_or(""),
            self.weights,
            self.count,
            u32::from(self.timed)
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
    /// The done set's weight, from the watch's own correction.
    Weight,
    Stop,
    /// The timer stopped while the field still runs. The lift ends at the press.
    Pause,
    /// The timer started again after a pause.
    Resume,
    /// A press this engine has no meaning for, or whose value it cannot use.
    /// It is acknowledged in turn and changes nothing.
    Unknown,
}

impl Meaning {
    fn read(word: &str) -> Option<Self> {
        Some(match word {
            "end" => Meaning::SetEnd,
            "start" => Meaning::SetStart,
            "undoEnd" => Meaning::UndoSetEnd,
            "undoStart" => Meaning::UndoSetStart,
            "reps" => Meaning::Reps,
            "weight" => Meaning::Weight,
            "stop" => Meaning::Stop,
            "pause" => Meaning::Pause,
            "resume" => Meaning::Resume,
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
    /// The weight a `weight` event gives the set, in kilograms.
    pub weight_kg: Option<f64>,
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
    w: Option<f64>,
}

/// A count or index that came as any JSON number: `None` unless it is whole,
/// zero or more and fits.
fn whole(value: f64) -> Option<u32> {
    (value.fract() == 0.0 && (0.0..=f64::from(u32::MAX)).contains(&value)).then_some(value as u32)
}

/// The event a message carries, a weight read in the athlete's `unit`. `None` for a message that is not an event of
/// this version, which the engine leaves alone: a watch speaking a later
/// version keeps its events until a phone that reads them answers.
pub fn read_message(text: &str, unit: WeightUnit) -> Result<Option<WatchEvent>, ReadError> {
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
    let session_id = incoming.id.clone().ok_or_else(|| missing("a session"))?;
    let seq = count(incoming.q, "a sequence number")?;
    let place = incoming.p.and_then(whole).unwrap_or(0);
    let heart_rate = incoming
        .hr
        .filter(|bpm| bpm.is_finite())
        .and_then(|bpm| whole(bpm.round()))
        .filter(|bpm| *bpm > 0);
    let rest = || -> Result<WatchEvent, ReadError> {
        let word = incoming.m.as_deref().ok_or_else(|| missing("a meaning"))?;
        let meaning = Meaning::read(word).ok_or_else(|| ReadError(format!("no meaning {word}")))?;
        let reps = match meaning {
            Meaning::Reps => Some(count(incoming.n, "a count")?),
            _ => None,
        };
        let weight_kg = match meaning {
            Meaning::Weight => Some(stored_weight_kg(
                incoming
                    .w
                    .filter(|weight| weight.is_finite())
                    .ok_or_else(|| missing("a weight"))?,
                unit,
            )),
            _ => None,
        };
        let at = incoming.t.ok_or_else(|| missing("a time"))?;
        if !at.is_finite() {
            return Err(missing("a time"));
        }
        Ok(WatchEvent {
            session_id: session_id.clone(),
            seq,
            at: at.floor() as i64,
            exercise: count(incoming.e, "an exercise")?,
            set: count(incoming.s, "a set")?,
            meaning,
            heart_rate,
            place,
            reps,
            weight_kg,
        })
    };
    Ok(Some(rest().unwrap_or_else(|error| {
        log::warn!("[watch] Took press {seq} with no effect: {error}");
        WatchEvent {
            session_id: session_id.clone(),
            seq,
            at: 0,
            exercise: 0,
            set: 0,
            meaning: Meaning::Unknown,
            heart_rate: None,
            place,
            reps: None,
            weight_kg: None,
        }
    })))
}

/// One heart rate reading the watch sent between presses.
#[derive(Debug, Clone, PartialEq)]
pub struct WatchReading {
    pub session_id: String,
    /// The watch's clock at the reading, epoch seconds.
    pub at: i64,
    pub bpm: u32,
}

#[derive(Deserialize)]
struct IncomingReading {
    k: Option<String>,
    v: Option<f64>,
    id: Option<String>,
    t: Option<f64>,
    b: Option<f64>,
}

/// The reading a message carries. `None` for a message that is not a reading
/// of this version.
pub fn read_reading(text: &str) -> Result<Option<WatchReading>, ReadError> {
    let incoming: IncomingReading =
        serde_json::from_str(text).map_err(|error| ReadError(error.to_string()))?;
    if incoming.k.as_deref() != Some("hr") || incoming.v.and_then(whole) != Some(VERSION) {
        return Ok(None);
    }
    let missing = |field: &str| ReadError(format!("a reading needs {field}"));
    let at = incoming
        .t
        .filter(|at| at.is_finite())
        .ok_or_else(|| missing("a time"))?;
    let bpm = incoming
        .b
        .filter(|bpm| bpm.is_finite())
        .and_then(|bpm| whole(bpm.round()))
        .ok_or_else(|| missing("a heart rate"))?;
    Ok(Some(WatchReading {
        session_id: incoming.id.ok_or_else(|| missing("a session"))?,
        at: at.floor() as i64,
        bpm,
    }))
}

/// A plan as one session's revision: what the field says it holds, or the
/// live session's latest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeldPlan {
    pub session_id: String,
    pub rev: u32,
}

/// What a field's hello says of itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hello {
    pub version: Option<String>,
    /// The plan the field holds, when it names both the session and the
    /// revision.
    pub holds: Option<HeldPlan>,
    /// The hello is an old sets-ahead field's, which the lift field replaced.
    /// It is read so it can be ignored: it never says the lift field is open.
    pub sets_field: bool,
    /// The screen's role as the watch read it from the activity profile:
    /// `lift` or none for the lift screen, `sections` for a run, `none` for any
    /// other sport. A hello from another role is read and never says the lift
    /// screen is open.
    pub role: Option<String>,
    /// What the field says it can do, such as `lift` and `sections`. A field
    /// that lists nothing is one published before the list existed.
    pub can: Vec<String>,
    /// The hello is of a later `v` than this phone reads. Only the version and
    /// what it lists are taken from it, since the rest may mean another thing.
    pub newer: bool,
}

impl Hello {
    /// Whether the hello is the lift screen's own, and so may count it open.
    pub fn is_lift_screen(&self) -> bool {
        !self.sets_field && self.role.as_deref().is_none_or(|role| role == "lift")
    }
}

impl Hello {
    /// Whether the field lists `ability`.
    pub fn can(&self, ability: &str) -> bool {
        self.can.iter().any(|listed| listed == ability)
    }

    /// Whether the field is owed section messages: it reads them only when its
    /// hello lists them.
    pub fn owed_sections(&self) -> bool {
        !self.newer && self.can(CAN_SECTIONS)
    }
}

/// What a hello lists for a field that reads section messages.
pub const CAN_SECTIONS: &str = "sections";

#[derive(Deserialize)]
struct IncomingHello {
    can: Option<Vec<String>>,
    k: Option<String>,
    field: Option<String>,
    role: Option<String>,
    v: Option<f64>,
    app: Option<String>,
    id: Option<String>,
    rev: Option<f64>,
}

/// The hello a message carries. `None` for a message that is not a hello. A
/// hello is read before its version is judged, so a field of a later version is
/// heard and told apart by [`Hello::newer`], and the athlete can be told to
/// update it.
pub fn read_hello(text: &str) -> Result<Option<Hello>, ReadError> {
    let incoming: IncomingHello =
        serde_json::from_str(text).map_err(|error| ReadError(error.to_string()))?;
    if incoming.k.as_deref() != Some("hello") {
        return Ok(None);
    }
    let Some(version) = incoming.v.and_then(whole).filter(|v| *v >= VERSION) else {
        return Ok(None);
    };
    if version > VERSION {
        return Ok(Some(Hello {
            version: incoming.app,
            holds: None,
            sets_field: false,
            role: None,
            can: incoming.can.unwrap_or_default(),
            newer: true,
        }));
    }
    let rev = incoming.rev.and_then(whole);
    Ok(Some(Hello {
        can: incoming.can.unwrap_or_default(),
        newer: false,
        version: incoming.app,
        holds: incoming
            .id
            .zip(rev)
            .map(|(session_id, rev)| HeldPlan { session_id, rev }),
        sets_field: incoming.field.as_deref() == Some("sets"),
        role: incoming.role,
    }))
}

/// What the engine heard from the watch since it opened, in memory only. Times
/// are the phone's clock when each message arrived.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct WatchHeard {
    /// When the latest message of any kind arrived.
    pub at: Option<i64>,
    /// The field's latest hello and when it arrived.
    pub hello: Option<(i64, Hello)>,
}

impl WatchHeard {
    /// A message of any kind arrived at `now`.
    pub fn message(&mut self, now: i64) {
        self.at = Some(now);
    }

    /// The field's hello arrived at `now`.
    pub fn hello(&mut self, hello: Hello, now: i64) {
        if !hello.is_lift_screen() {
            return;
        }
        self.message(now);
        self.hello = Some((now, hello));
    }
}

/// The link's own state, as the phone's side of it reports it.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, Deserialize, uniffi::Enum,
)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchLinkPhase")]
pub enum LinkPhase {
    /// No Garmin Connect, or its library failed or shut down.
    Unavailable,
    #[default]
    Stopped,
    Starting,
    /// The link is up and no watch is connected.
    NoWatch,
    Connected,
}

/// What only the phone's link knows. A fact the link cannot give yet is
/// `None`, and the status never guesses it. Times are epoch seconds on the
/// phone's clock.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchLinkFacts")]
pub struct LinkFacts {
    pub phase: LinkPhase,
    /// Whether Garmin Connect is on the phone.
    pub garmin_connect_installed: Option<bool>,
    pub watch_name: Option<String>,
    /// Whether the connected watch has the lift field, read at the connect. A field
    /// heard since the connect is installed whatever this says.
    pub lift_field_installed: Option<bool>,
    /// When every message the watch was owed last went through, `None` while
    /// one the watch did not take is owed again.
    /// Unit: epoch_second.
    pub delivered_at: Option<WholeNumber>,
    /// When the link last became connected.
    /// Unit: epoch_second.
    pub connected_at: Option<WholeNumber>,
    /// Whether the grant that finds nearby devices is held.
    pub nearby_granted: Option<bool>,
    /// Whether Android kept the link held through the phone locking when it
    /// started. `None` where that grant does not apply, or before the link has
    /// started.
    pub held_locked: Option<bool>,
}

/// Where the link stands, in the order an athlete meets the stages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchStage")]
pub enum WatchStage {
    GarminConnectMissing,
    /// Garmin Connect is there and its library did not start.
    GarminConnectNotAnswering,
    Starting,
    /// No watch is in reach and none was heard.
    NoWatch,
    /// The watch is connected without the lift screen.
    FieldNotInstalled,
    /// The watch is connected and the lift screen has not spoken since.
    FieldNotOpen,
    /// The lift screen is open and no lift is live.
    OpenNoLift,
    /// The lift screen is open and the live plan is not known to be on it.
    PlanOnItsWay,
    /// The live plan is on the watch.
    PlanOnWatch,
    /// The watch was heard and is out of reach now.
    WatchGone,
    /// The lift screen is open and speaks another version than this phone
    /// reads, so it needs an update.
    FieldNeedsUpdate,
}

/// The one thing the athlete can do about a stage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchAction")]
pub enum WatchAction {
    /// Nothing the athlete can do helps, or nothing is needed.
    Nothing,
    SendPlanAgain,
    TryAgain,
    AllowNearby,
    HowToAddScreens,
}

/// The link's status, as the lift's mark and Settings both show it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchStatus")]
pub struct WatchStatus {
    pub stage: WatchStage,
    pub action: WatchAction,
    /// When the watch was last heard, by the phone's clock.
    /// Unit: epoch_second.
    pub last_heard_at: Option<WholeNumber>,
    /// The lift screen has spoken since the link last connected.
    pub field_open: bool,
    /// The plan on the watch is the live one. False with no lift live.
    pub plan_on_watch: bool,
    /// The lift screen's version, from its latest hello.
    pub field_version: Option<String>,
    pub watch_name: Option<String>,
}

/// Whether the open field holds the live plan. A hello naming the live plan
/// says so. A hello naming another plan, or none, says not, unless the plan
/// went after it. With neither, the plan is held once every part was delivered and the
/// field has spoken since.
fn plan_held(facts: &LinkFacts, heard: &WatchHeard, live: &HeldPlan) -> bool {
    let delivered = facts.delivered_at.map(i64::from);
    match &heard.hello {
        Some((
            _,
            Hello {
                holds: Some(held), ..
            },
        )) if held == live => true,
        Some((at, Hello { holds: Some(_), .. } | Hello { holds: None, .. }))
            if delivered.is_none_or(|d| *at >= d) =>
        {
            false
        }
        _ => delivered.zip(heard.at).is_some_and(|(d, h)| h >= d),
    }
}

/// Whether the field's latest hello is of a later version than this phone
/// reads.
fn heard_newer(heard: &WatchHeard) -> bool {
    heard.hello.as_ref().is_some_and(|(_, hello)| hello.newer)
}

/// The link's status from what the phone's link knows, what the engine heard
/// from the watch, and the live lift's plan, `None` with no lift live.
pub fn watch_status(facts: &LinkFacts, heard: &WatchHeard, live: Option<&HeldPlan>) -> WatchStatus {
    let field_open = facts.phase == LinkPhase::Connected
        && facts
            .connected_at
            .zip(heard.at)
            .is_some_and(|(connected, at)| at >= connected.0);
    let plan_on_watch = field_open && live.is_some_and(|live| plan_held(facts, heard, live));
    let reach = if facts.nearby_granted == Some(false) {
        WatchAction::AllowNearby
    } else {
        WatchAction::TryAgain
    };
    // Linked without the grant that keeps the link with the phone locked, the
    // stage holds and the one action asks for nearby devices. The grant's own
    // reading decides when it is known, and the link's start when it is not.
    let ungranted = facts
        .nearby_granted
        .map_or(facts.held_locked == Some(false), |granted| !granted);
    let linked = if ungranted {
        WatchAction::AllowNearby
    } else {
        WatchAction::Nothing
    };
    let (stage, action) = match facts.phase {
        LinkPhase::Unavailable if facts.garmin_connect_installed == Some(true) => {
            (WatchStage::GarminConnectNotAnswering, WatchAction::TryAgain)
        }
        LinkPhase::Unavailable => (WatchStage::GarminConnectMissing, WatchAction::Nothing),
        LinkPhase::Stopped | LinkPhase::Starting => (WatchStage::Starting, WatchAction::Nothing),
        LinkPhase::NoWatch if heard.at.is_some() => (WatchStage::WatchGone, reach),
        LinkPhase::NoWatch => (WatchStage::NoWatch, reach),
        LinkPhase::Connected if facts.lift_field_installed == Some(false) && !field_open => {
            (WatchStage::FieldNotInstalled, WatchAction::HowToAddScreens)
        }
        LinkPhase::Connected if field_open && heard_newer(heard) => {
            (WatchStage::FieldNeedsUpdate, WatchAction::Nothing)
        }
        LinkPhase::Connected => match live {
            None if field_open => (WatchStage::OpenNoLift, linked),
            None => (WatchStage::FieldNotOpen, WatchAction::Nothing),
            Some(_) if plan_on_watch => (WatchStage::PlanOnWatch, linked),
            Some(_) if field_open => (WatchStage::PlanOnItsWay, WatchAction::SendPlanAgain),
            Some(_) => (WatchStage::FieldNotOpen, WatchAction::SendPlanAgain),
        },
    };
    WatchStatus {
        stage,
        action,
        last_heard_at: heard.at.map(WholeNumber),
        field_open,
        plan_on_watch: stage == WatchStage::PlanOnWatch,
        field_version: heard
            .hello
            .as_ref()
            .and_then(|(_, hello)| hello.version.clone()),
        watch_name: facts.watch_name.clone(),
    }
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
    /// The text for a field that does not write its own words.
    pub detail: String,
    /// The numbers the detail is made of, which a field words in its own
    /// language: a workout's exercises then sets, an activity's times, none
    /// for a blank lift.
    pub counts: Vec<u32>,
}

/// The start list as a message, cut to the entries that fit [`PART_BYTES`]
/// and never empty of entries unless the list is.
pub fn start_list_message(entries: &[StartEntry], made_at: i64) -> Value {
    let mut size = 0;
    let mut wire = Vec::new();
    for entry in entries {
        let mut one = vec![
            json!(entry.kind.word()),
            json!(entry.id),
            json!(entry.name),
            json!(entry.detail),
        ];
        one.extend(entry.counts.iter().map(|count| json!(count)));
        let one = Value::Array(one);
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

/// Tells the watch the lift `session_id` is over, finished or discarded on the
/// phone, so it drops the lift and its waiting presses.
pub fn over_message(session_id: &str, made_at: i64) -> Value {
    json!({"k": "over", "v": VERSION, "id": session_id, "at": made_at})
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
    setup: &EquipmentSetup,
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
            weights: row
                .weight_kg
                .map(|kg| weight_choices(found, kg, unit, setup))
                .unwrap_or_default(),
            count: set_count(row),
            timed: row.reps.is_none() && row.duration_secs.is_some(),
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

/// How far the end of a set the phone holds as done may sit from the end of
/// the file's set that is the same press, in seconds: the two clocks differ
/// and a press can arrive late.
const FILE_MATCH_SECS: i64 = 20;

/// The end of a file set, `None` for one with no start or a usable length.
fn file_end(set: &FitExerciseSet) -> Option<i64> {
    let (start, length) = (set.start_time?, set.duration_secs?);
    (length.is_finite() && length >= 0.0).then(|| start + length.round() as i64)
}

/// Fill the sets the phone never heard from the file the watch saved for the
/// same lift. A file set whose end matches a set the phone holds as done,
/// within [`FILE_MATCH_SECS`], is that set and fills nothing. Each file set
/// left is placed in the sets the session holds as undone, in the order the
/// watch walks them, between the neighbours it sits between in time: an
/// undone set past the file's last set, or between two matched sets that have
/// no file set between them, was skipped and stays as it is. A set the
/// session holds as done is never changed. One filled is done at the end of
/// the file's set, takes the file's length as its own, keeps the reps and
/// weight it was planned with, since the watch's are guesses, and is marked
/// as filled from the file. A file set with no start or length fills
/// nothing but keeps its place. Answers how many sets were filled.
pub fn fill_from_watch_file(session: &mut StrengthSession, active: &[FitExerciseSet]) -> usize {
    let order = walk_order(session);
    let mut taken = vec![false; active.len()];
    // For each walk position, the file set a done set is, when it has one.
    let mut anchor: Vec<Option<usize>> = vec![None; order.len()];
    for (at, &(exercise, set)) in order.iter().enumerate() {
        let row = &session.exercises[exercise as usize].sets[set as usize];
        let Some(done_at) = row.done.then_some(row.done_at).flatten() else {
            continue;
        };
        let nearest = active
            .iter()
            .enumerate()
            .filter(|(i, _)| !taken[*i])
            .filter_map(|(i, f)| Some((i, (file_end(f)? - done_at).abs())))
            .filter(|&(_, gap)| gap <= FILE_MATCH_SECS)
            .min_by_key(|&(_, gap)| gap);
        if let Some((i, _)) = nearest {
            taken[i] = true;
            anchor[at] = Some(i);
        }
    }
    let mut filled = 0;
    for (at, &(exercise, set)) in order.iter().enumerate() {
        if session.exercises[exercise as usize].sets[set as usize].done {
            continue;
        }
        let low = anchor[..at].iter().rev().flatten().next().map_or(0, |i| i + 1);
        let high = anchor[at..].iter().flatten().next().copied().unwrap_or(active.len());
        let Some(index) = (low..high.max(low)).find(|&i| !taken[i]) else {
            continue;
        };
        taken[index] = true;
        let Some(end) = file_end(&active[index]) else {
            continue;
        };
        let row = &mut session.exercises[exercise as usize].sets[set as usize];
        row.done = true;
        row.done_at = Some(end);
        row.duration_secs = active[index].duration_secs;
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
pub fn plan_messages(
    session_id: &str,
    made_at: i64,
    done: u32,
    link: &LinkState,
) -> Vec<Value> {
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
                "done": done,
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
    /// The lift is ended, by a pause, a stop or a finish. A resume on the phone
    /// changes it, which is a move the watch must hear.
    #[serde(default)]
    pub ended: bool,
}

/// The session's place. Two places that differ are a move the watch must hear:
/// a tick, a reopened set, a rest skipped, lengthened or shortened.
pub fn place_of(session: &StrengthSession) -> Place {
    Place {
        set: session.current_exercise.zip(session.current_set),
        rest_started_at: session.rest_started_at,
        rest_secs: session.running_rest_secs(),
        ended: session.ended_at.is_some(),
    }
}

/// What the phone owes the watch.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Owed {
    #[default]
    Nothing,
    Place,
    /// A plan, which a place follows.
    Plan,
}

impl Owed {
    /// Stored as is, so the codes never change: a code is never reused. Code 3 was a place for a
    /// second screen that is gone: it reads as nothing owed and is never written.
    pub fn code(self) -> u8 {
        match self {
            Owed::Nothing => 0,
            Owed::Place => 1,
            Owed::Plan => 2,
        }
    }

    pub fn from_code(code: u8) -> Self {
        match code {
            1 => Owed::Place,
            2 => Owed::Plan,
            _ => Owed::Nothing,
        }
    }

    /// How much of the watch's state the debt covers, so the larger one wins.
    fn rank(self) -> u8 {
        match self {
            Owed::Nothing => 0,
            Owed::Place => 1,
            Owed::Plan => 2,
        }
    }
}

impl PartialOrd for Owed {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Owed {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.rank().cmp(&other.rank())
    }
}

/// One exercise as the addresses of its sets read it: which exercise sits at
/// its index, and how many sets it has.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, Deserialize)]
pub struct ExerciseAddress {
    pub category: u16,
    pub name: Option<u16>,
    pub sets: u32,
}

/// What the addresses of a session's sets name, exercise by exercise.
pub fn addresses_of(session: &StrengthSession) -> Vec<ExerciseAddress> {
    session
        .exercises
        .iter()
        .map(|found| ExerciseAddress {
            category: found.exercise_category,
            name: found.exercise_name,
            sets: found.sets.len() as u32,
        })
        .collect()
}

/// Whether an address that named a set under `before` names another set, or
/// none, under `now`: an exercise at an index changed, or one lost sets. An
/// exercise or a set added at the end leaves every old address as it was.
fn readdressed(before: &[ExerciseAddress], now: &[ExerciseAddress]) -> bool {
    before.iter().enumerate().any(|(index, old)| {
        now.get(index).is_none_or(|new| {
            (new.category, new.name) != (old.category, old.name) || new.sets < old.sets
        })
    })
}

/// Where the watch link of a session stands.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct LinkState {
    /// The last event applied.
    pub last_seq: u32,
    /// The phone's moves so far. A plan is a move.
    pub place_no: u32,
    /// The place number at which the phone last moved the set in hand, ended
    /// or carried on the lift, or changed which set an address names. A press
    /// about a set made below it is stale.
    pub address_no: u32,
    /// What the addresses named when the phone last took the session.
    pub addresses: Vec<ExerciseAddress>,
    pub plan_rev: u32,
    /// The plan as last made, in its wire form.
    pub plan: Vec<Value>,
    /// The place the watch was last told of, or reached by its own presses.
    pub place: Place,
    pub owed: Owed,
    /// When the watch's timer paused the lift, while that pause stands.
    pub paused_at: Option<i64>,
    /// When the latest event the watch sent was made.
    pub heard_at: Option<i64>,
}

/// How long the watch must be silent after a pause before the phone offers to
/// finish the lift. Unit: seconds.
pub const PAUSE_SILENCE_SECS: i64 = 180;

/// A lift the watch's timer holds paused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WatchPause {
    /// When the watch paused. A finish from the offer ends the lift here.
    pub at: i64,
    /// The watch has been silent long enough that the lift is likely over.
    pub offer: bool,
}

impl LinkState {
    /// The pause the watch holds the session in at `now`, none when the lift
    /// runs, was stopped, or was resumed on the phone since.
    pub fn pause(&self, session: &StrengthSession, now: i64) -> Option<WatchPause> {
        let at = self.paused_at.filter(|_| session.ended_at.is_some())?;
        let heard = self.heard_at.unwrap_or(at).max(at);
        Some(WatchPause {
            at,
            offer: now - heard >= PAUSE_SILENCE_SECS,
        })
    }

    /// Take the session as it stands after a change made on the phone. A list
    /// the watch's plan no longer holds, or addresses that name other sets, is
    /// a new plan; else a moved place is a place. Either raises the place
    /// number. A moved set in hand, a lift ended or carried on, or a changed
    /// address raises the address number with it, so a press the watch made
    /// about a set before it is stale. A lift the phone ended or carried on
    /// ends any pause the watch made.
    pub fn phone_changed(&mut self, session: &StrengthSession, plan: &[WatchSet]) {
        let wire = plan_wire(plan);
        let place = place_of(session);
        let addresses = addresses_of(session);
        let renamed = readdressed(&self.addresses, &addresses);
        if renamed || !follows(&self.plan, &wire) {
            self.plan = wire;
            self.plan_rev += 1;
            self.place_no += 1;
            self.owed = Owed::Plan;
        } else if place != self.place {
            self.place_no += 1;
            self.owed = self.owed.max(Owed::Place);
        }
        if place.ended != self.place.ended {
            self.paused_at = None;
        }
        if renamed || place.set != self.place.set || place.ended != self.place.ended {
            self.address_no = self.place_no;
        }
        self.place = place;
        self.addresses = addresses;
    }

    /// Take a field's hello for the live `session_id`: a plan it names that is
    /// not the live one makes the plan owed, above the revision the field holds
    /// of this lift. Answers whether it did.
    pub fn hello_holds(&mut self, session_id: &str, hello: &Hello) -> bool {
        let Some(held) = hello.holds.as_ref().filter(|_| !hello.newer) else {
            return false;
        };
        let same_lift = held.session_id == session_id;
        if same_lift && held.rev == self.plan_rev {
            return false;
        }
        // The field takes a plan for the lift it holds only at a revision above
        // the one it holds.
        if same_lift && held.rev > self.plan_rev {
            self.plan_rev = held.rev.saturating_add(1);
        }
        self.owed = Owed::Plan;
        true
    }

    /// Take a field's hello that names no plan, for the live `session`: the
    /// field holds none. A lift running, or one the watch holds paused, owes
    /// it the plan. A lift ended and not paused is in review, which owes a new
    /// watch activity nothing. Answers whether the plan became owed.
    pub fn hello_holds_none(&mut self, session: &StrengthSession, now: i64) -> bool {
        if session.ended_at.is_some() && self.pause(session, now).is_none() {
            return false;
        }
        self.owed = Owed::Plan;
        true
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
            let done = session
                .exercises
                .iter()
                .flat_map(|found| found.sets.iter())
                .filter(|row| row.done)
                .count() as u32;
            messages.extend(plan_messages(&session.id, now, done, self));
        }
        if owed >= Owed::Place {
            messages.push(place_message(session, self, now));
        }
        messages
    }
}

/// The set a watch is told the lift is at. The plan holds only sets still to
/// do, so while the phone looks at a done set the watch is told the next set
/// still to do, which its plan carries, and none when every set is done.
fn watched_set(session: &StrengthSession, set: Option<(u32, u32)>) -> Option<(u32, u32)> {
    let (exercise, index) = set?;
    let done = session
        .exercises
        .get(exercise as usize)
        .and_then(|found| found.sets.get(index as usize))
        .is_some_and(|row| row.done);
    if done {
        session.position_after(exercise, index)
    } else {
        set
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
    let mut message = json!({
        "k": "place",
        "v": VERSION,
        "id": session.id,
        "rev": link.plan_rev,
        "at": made_at,
        "q": link.last_seq,
        "p": link.place_no,
        "rest": u32::from(place.rest_started_at.is_some()),
        "r": place.rest_secs.unwrap_or(0),
        "run": u32::from(!place.ended),
        "left": left,
    });
    if let Some((exercise, set)) = watched_set(session, place.set) {
        message["e"] = json!(exercise);
        message["s"] = json!(set);
    }
    if let Some(started) = place.rest_started_at {
        message["rs"] = json!(started);
    }
    message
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
/// acknowledged, so the watch stops sending it. A stop or a pause always
/// applies, and a resume ends only a pause the watch made. A press about a set
/// made before the phone moved the set in hand or changed what its address
/// names is taken, changes nothing, and owes the plan and the place again. One
/// made before a later move of the phone applies and owes the place after it.
/// The watch is where its own presses put it, so the link's place follows them.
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
    let stale = match event.meaning {
        Meaning::Stop | Meaning::Pause | Meaning::Resume => false,
        _ => event.place < link.address_no,
    };
    let changed = match event.meaning {
        // The watch sends a pause before the stop of a save, so the stop finds
        // the lift ended and changes nothing. It still ends the pause the
        // phone holds.
        Meaning::Stop => press(session, event) || link.paused_at.is_some(),
        // A lift ended with no pause of the watch's standing was stopped on
        // the phone, and stays stopped.
        Meaning::Resume => link.paused_at.is_some() && press(session, event),
        // A set ended while the watch's own pause holds the lift is the athlete's: it is done at
        // the press and the lift stays paused. A lift the phone stopped refuses it.
        Meaning::SetEnd if !stale && link.paused_at.is_some() && session.ended_at.is_some() => {
            let held = session.ended_at.take();
            let changed = press(session, event);
            session.ended_at = held;
            changed
        }
        _ => !stale && press(session, event),
    };
    link.last_seq = event.seq;
    if event.meaning != Meaning::Unknown {
        link.heard_at = Some(event.at);
    }
    match event.meaning {
        Meaning::Pause if changed => link.paused_at = Some(event.at),
        Meaning::Stop | Meaning::Resume => link.paused_at = None,
        _ => {}
    }
    if changed {
        link.place = place_of(session);
    }
    if stale {
        link.owed = Owed::Plan;
    } else if event.place < link.place_no {
        link.owed = link.owed.max(Owed::Place);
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
    // The timer's own presses name no set, so a lift with none still takes them.
    match event.meaning {
        Meaning::Resume => {
            let held = session.ended_at.is_some();
            if held {
                session.resume();
            }
            return held;
        }
        Meaning::Stop | Meaning::Pause => {
            let running = session.ended_at.is_none();
            if running {
                session.stop(false, at);
            }
            return running;
        }
        _ => {}
    }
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
                && session
                    .complete_set_counting(exercise, set, None, at, true)
                    .is_ok()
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
        Meaning::Weight => {
            let Some(weight) = event
                .weight_kg
                .filter(|kg| (0.0..=MOST_WEIGHT_KG).contains(kg))
            else {
                return false;
            };
            let row = &mut session.exercises[exercise as usize].sets[set as usize];
            if !done || row.weight_kg.is_none() {
                return false;
            }
            let changed = row.weight_kg != Some(weight);
            row.weight_kg = Some(weight);
            changed
        }
        Meaning::Resume | Meaning::Stop | Meaning::Pause | Meaning::Unknown => false,
    }
}

#[cfg(test)]
#[path = "tests/watch_link.rs"]
mod tests;
