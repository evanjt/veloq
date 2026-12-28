//! The coming week's plan as a watch holds it, and what each watch holds of it.
//!
//! The engine composes up to [`MOST_ENTRIES`] open sessions and races for the seven days from
//! today, the dated ones first and the ones for any day last. Each entry crosses as a short
//! handle, a revision, its day, sport, a name, its planned time and distance, and its steps with
//! repeats kept and targets converted to watts, beats or pace by the stored threshold. A step
//! with no figure to convert by carries its words and none. Notes never cross, and neither do
//! illness and injury marks. A revision is a digest of what was composed, so an edit or a change
//! of threshold owes that entry alone, and what a watch holds is compared with what it should as
//! the sections are.
#![allow(
    dead_code,
    reason = "the plan's sync lane and its page call these as they land"
)]

use std::collections::{HashMap, HashSet};

use chrono::{Days, NaiveDate};
use rusqlite::{Connection, Result as SqlResult};
use serde_json::{Value, json};

use super::calendar::{FfiPlanOwner, FfiPlannedCategory, FfiPlannedEvent};
use super::plan_steps::{self, Item, Length, Metric, Step, StepKind, Target, Thresholds};
use super::watch_sections::{BATCH_LIMIT_BYTES, Ledger, is_demo, owed_against, serialised_size};
use super::week_plan::{self, STRENGTH_SPORT, WeekPlanKind};

/// The most entries a watch holds.
pub(crate) const MOST_ENTRIES: usize = 14;

/// The days from today an entry is held for, today the first.
pub(crate) const WINDOW_DAYS: u64 = 7;

/// The most characters of an entry's name the watch is sent.
pub(crate) const NAME_CHARS: usize = 40;

/// The most characters of a step's words, sent only when no figure is.
const STEP_WORDS_CHARS: usize = 40;

/// The most characters of a long workout's words.
const WORKOUT_WORDS_CHARS: usize = 120;

/// The most bytes one entry takes. Past it the workout goes as words, so an entry always fits a
/// batch beside the list of every handle.
pub(crate) const ENTRY_MAX_BYTES: usize = 2_400;

/// How many characters of a line's id make its handle.
const HANDLE_CHARS: usize = 16;

/// The kind a plan batch carries, which the field reads.
const BATCH_KIND: &str = "days";

/// The kind the field answers a plan batch with.
pub(crate) const HELD_KIND: &str = "daysHeld";

/// One open entry the plan offers a watch, before it is composed.
#[derive(Debug, Clone)]
pub(crate) struct Planned {
    /// Names the entry among both plans, so one with two sides goes once.
    pub key: String,
    pub handle: String,
    /// Whose entry it is: the athlete's own line or an event the source sent.
    pub owner: FfiPlanOwner,
    /// `YYYY-MM-DD`, `None` for any day of its week.
    pub day: Option<String>,
    pub sport: String,
    pub name: String,
    pub seconds: Option<f64>,
    pub metres: Option<f64>,
    pub items: Vec<Item>,
    /// The thresholds the workout carries itself, which convert before the stored ones.
    pub carried: Thresholds,
}

#[derive(Debug, Clone, PartialEq)]
struct WatchStep {
    kind: u8,
    /// 0 a time, 1 a distance, 2 the press of a button.
    by: u8,
    length: i64,
    /// 0 none, 1 watts, 2 beats, 3 seconds a kilometre.
    metric: u8,
    low: i64,
    high: i64,
    words: String,
}

#[derive(Debug, Clone, PartialEq)]
enum WatchItem {
    Step(WatchStep),
    Repeat(u32, Vec<WatchStep>),
}

/// One entry as the watch is sent it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct WatchEntry {
    pub handle: String,
    pub revision: i64,
    pub day: Option<String>,
    pub sport: String,
    pub name: String,
    pub seconds: Option<i64>,
    pub metres: Option<i64>,
    items: Vec<WatchItem>,
    /// The workout as words, for one too long to cross as steps: the page says so.
    pub words: Option<String>,
}

fn clip(text: &str, most: usize) -> String {
    text.trim().chars().take(most).collect()
}

fn whole(value: f64) -> i64 {
    value.round() as i64
}

fn step_kind(kind: StepKind) -> u8 {
    match kind {
        StepKind::WarmUp => 0,
        StepKind::Work => 1,
        StepKind::Recover => 2,
        StepKind::CoolDown => 3,
        StepKind::Open => 4,
    }
}

/// A target as a figure the watch follows: its metric and its range, `None` when the stored
/// threshold it needs is missing or the unit is one with no figure (a zone, a percentage of pace).
fn figure(target: &Target, ramp: bool, by: Thresholds) -> Option<(u8, f64, f64)> {
    let scale = |base: Option<f64>| {
        base.filter(|b| b.is_finite() && *b > 0.0)
            .map(|b| b / 100.0)
    };
    let (metric, factor) = match (target.metric, target.units.as_str()) {
        (Metric::Power, plan_steps::WATTS) => (1, 1.0),
        (Metric::Power, plan_steps::PERCENT_FTP) => (1, scale(by.ftp)?),
        (Metric::HeartRate, plan_steps::BPM) => (2, 1.0),
        (Metric::HeartRate, plan_steps::PERCENT_LTHR) => (2, scale(by.lthr)?),
        (Metric::HeartRate, plan_steps::PERCENT_MAX_HR) => (2, scale(by.max_hr)?),
        (Metric::Pace, plan_steps::SECS_PER_KM) => (3, 1.0),
        (Metric::Pace, plan_steps::SECS_PER_MILE) => (3, 1.0 / 1.609_344),
        (Metric::Pace, plan_steps::SECS_PER_100M) => (3, 10.0),
        _ => return None,
    };
    let (from, to) = (target.from * factor, target.to * factor);
    let (low, high) = if ramp {
        (from, to)
    } else {
        (from.min(to), from.max(to))
    };
    (low.is_finite() && high.is_finite()).then_some((metric, low, high))
}

fn watch_step(step: &Step, by: Thresholds) -> WatchStep {
    let (kind_by, length) = match step.length {
        Length::Time { seconds } => (0, whole(seconds)),
        Length::Distance { metres } => (1, whole(metres)),
        Length::Press => (2, 0),
    };
    let figured = step
        .target
        .as_ref()
        .and_then(|target| figure(target, step.ramp, by));
    let (metric, low, high, words) = match figured {
        Some((metric, low, high)) => (metric, whole(low), whole(high), String::new()),
        None => (0, 0, 0, clip(&step.words, STEP_WORDS_CHARS)),
    };
    WatchStep {
        kind: step_kind(step.kind),
        by: kind_by,
        length,
        metric,
        low,
        high,
        words,
    }
}

fn step_wire(step: &WatchStep) -> Value {
    let mut parts = vec![
        json!(step.kind),
        json!(step.by),
        json!(step.length),
        json!(step.metric),
        json!(step.low),
        json!(step.high),
    ];
    if !step.words.is_empty() {
        parts.push(json!(step.words));
    }
    Value::Array(parts)
}

/// One entry as the field stores it: `h` handle, `r` revision, `d` day, `f` sport, `n` name, `t`
/// seconds, `m` metres, `s` steps (a step is a list, a repeat is `{"x": count, "s": steps}`), and
/// `w` the workout as words for one too long to cross as steps.
pub(crate) fn wire_entry(entry: &WatchEntry) -> Value {
    let mut wire = json!({
        "h": entry.handle,
        "r": entry.revision,
        "f": entry.sport,
        "n": entry.name,
    });
    if let Some(day) = &entry.day {
        wire["d"] = json!(day);
    }
    if let Some(seconds) = entry.seconds {
        wire["t"] = json!(seconds);
    }
    if let Some(metres) = entry.metres {
        wire["m"] = json!(metres);
    }
    match &entry.words {
        Some(words) => wire["w"] = json!(words),
        None => {
            wire["s"] = Value::Array(
                entry
                    .items
                    .iter()
                    .map(|item| match item {
                        WatchItem::Step(step) => step_wire(step),
                        WatchItem::Repeat(count, steps) => json!({
                            "x": count,
                            "s": steps.iter().map(step_wire).collect::<Vec<_>>(),
                        }),
                    })
                    .collect(),
            );
        }
    }
    wire
}

/// The first 31 bits of a SHA-256 over the entry's wire form with its revision at 0, so the same
/// entry composed again answers the same number.
fn revision_of(entry: &WatchEntry) -> i64 {
    let mut unrevised = entry.clone();
    unrevised.revision = 0;
    let bytes = serde_json::to_vec(&wire_entry(&unrevised)).unwrap_or_default();
    let digest = veloq_link::digest::sha256(&[&bytes]);
    i64::from(u32::from_be_bytes([digest[0], digest[1], digest[2], digest[3]]) & 0x7fff_ffff)
}

fn compose(planned: &Planned, stored: Thresholds) -> WatchEntry {
    let by = Thresholds {
        ftp: planned.carried.ftp.or(stored.ftp),
        lthr: planned.carried.lthr.or(stored.lthr),
        max_hr: planned.carried.max_hr.or(stored.max_hr),
    };
    let items = planned
        .items
        .iter()
        .filter_map(|item| match item {
            Item::Step(step) => Some(WatchItem::Step(watch_step(step, by))),
            Item::Repeat(repeat) if repeat.count > 0 && !repeat.steps.is_empty() => {
                Some(WatchItem::Repeat(
                    repeat.count,
                    repeat.steps.iter().map(|s| watch_step(s, by)).collect(),
                ))
            }
            Item::Repeat(_) => None,
        })
        .collect();
    let name = clip(&planned.name, NAME_CHARS);
    let mut entry = WatchEntry {
        handle: planned.handle.clone(),
        revision: 0,
        day: planned.day.clone(),
        sport: planned.sport.clone(),
        name: if name.is_empty() {
            clip(&planned.sport, NAME_CHARS)
        } else {
            name
        },
        seconds: planned.seconds.filter(|s| *s > 0.0).map(whole),
        metres: planned.metres.filter(|m| *m > 0.0).map(whole),
        items,
        words: None,
    };
    if serialised_size(&wire_entry(&entry)) > ENTRY_MAX_BYTES {
        let words: Vec<String> = planned
            .items
            .iter()
            .flat_map(|item| match item {
                Item::Step(step) => vec![step],
                Item::Repeat(repeat) => repeat.steps.iter().collect(),
            })
            .map(|step| step.words.trim().to_string())
            .filter(|w| !w.is_empty())
            .collect();
        entry.items = Vec::new();
        entry.words = Some(clip(&words.join("; "), WORKOUT_WORDS_CHARS));
    }
    entry.revision = revision_of(&entry);
    entry
}

/// The entries a watch should hold: up to [`MOST_ENTRIES`] of `entries` falling in the seven days
/// from `today`, dated ones first by day and any-day ones last, each once. `thresholds` answers
/// the stored figures for a sport. An entry whose handle another shares is left out, so a handle
/// never finds two.
pub(crate) fn wanted(
    entries: &[Planned],
    thresholds: &dyn Fn(&str) -> Thresholds,
    today: &str,
) -> Vec<WatchEntry> {
    held_entries(entries, today)
        .into_iter()
        .map(|p| compose(p, thresholds(&p.sport)))
        .collect()
}

/// The entries of `entries` a watch is sent, as [`wanted`] picks them, before they are composed.
pub(crate) fn held_entries<'a>(entries: &'a [Planned], today: &str) -> Vec<&'a Planned> {
    let Ok(first) = NaiveDate::parse_from_str(today, "%Y-%m-%d") else {
        return Vec::new();
    };
    let last = first + Days::new(WINDOW_DAYS - 1);
    let mut seen = HashSet::new();
    let mut held: Vec<&Planned> = entries
        .iter()
        .filter(|p| seen.insert(p.key.as_str()))
        .filter(|p| match &p.day {
            Some(day) => NaiveDate::parse_from_str(day, "%Y-%m-%d")
                .is_ok_and(|day| day >= first && day <= last),
            None => true,
        })
        .collect();
    let mut by_handle: HashMap<&str, usize> = HashMap::new();
    for p in &held {
        *by_handle.entry(p.handle.as_str()).or_default() += 1;
    }
    held.retain(|p| by_handle[p.handle.as_str()] == 1);
    // Stable, so entries of a day keep the order they were offered in.
    held.sort_by(|a, b| match (&a.day, &b.day) {
        (Some(a), Some(b)) => a.cmp(b),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => std::cmp::Ordering::Equal,
    });
    held.truncate(MOST_ENTRIES);
    held
}

/// The one entry a handle names, or none when it names more than one.
pub(crate) fn find<'a>(entries: &'a [WatchEntry], handle: &str) -> Option<&'a WatchEntry> {
    let mut found = entries.iter().filter(|e| e.handle == handle);
    let one = found.next()?;
    found.next().is_none().then_some(one)
}

/// The handle of an athlete's line: the last characters of its id.
pub(crate) fn line_handle(line_id: &str) -> String {
    let chars: Vec<char> = line_id.chars().collect();
    chars[chars.len().saturating_sub(HANDLE_CHARS)..]
        .iter()
        .collect()
}

/// The handle of a received event: `e` and its number.
pub(crate) fn event_handle(id: f64) -> String {
    format!("e{}", id as i64)
}

fn day_start(day: &NaiveDate) -> i64 {
    day.and_hms_opt(0, 0, 0)
        .map(|at| at.and_utc().timestamp())
        .unwrap_or_default()
}

fn offered(event: &FfiPlannedEvent) -> bool {
    matches!(
        event.category,
        FfiPlannedCategory::Workout | FfiPlannedCategory::Race
    ) && event.paired_activity_id.is_none()
        && event.sport != STRENGTH_SPORT
}

fn from_line(
    line: &week_plan::WeekPlanLine,
    units: crate::strength::endurance_line::DistanceUnits,
) -> Option<Planned> {
    let open = matches!(line.kind, WeekPlanKind::Session | WeekPlanKind::Race)
        && line.activity_ids.is_empty()
        && line.sport != STRENGTH_SPORT
        && line
            .workout
            .as_ref()
            .is_none_or(|w| w.shape == plan_steps::STEPS);
    open.then(|| Planned {
        key: line.id.clone(),
        handle: line_handle(&line.id),
        owner: FfiPlanOwner::Athlete,
        day: line.day.clone(),
        sport: line.sport.clone(),
        name: if line.text.is_empty() {
            line.saved_workout_name.clone().unwrap_or_default()
        } else {
            line.text.clone()
        },
        seconds: week_plan::planned_seconds_of(line),
        metres: line.planned_metres,
        items: week_plan::followed_items(line, units),
        carried: Thresholds::default(),
    })
}

/// Every open entry of the seven days from `today` and of the weeks they fall in that are for any
/// day, as both plans hold them. Empty in demo, where the library is not the athlete's.
pub(crate) fn gather(conn: &Connection, today: &str) -> SqlResult<Vec<Planned>> {
    let Ok(first) = NaiveDate::parse_from_str(today, "%Y-%m-%d") else {
        return Ok(Vec::new());
    };
    if is_demo(conn) {
        return Ok(Vec::new());
    }
    let last = first + Days::new(WINDOW_DAYS - 1);
    let units = week_plan::distance_units(conn);
    let events = super::calendar::pooled::planned_events(
        conn,
        day_start(&first),
        day_start(&last) + 86_399,
    )?;
    let raw: HashMap<String, serde_json::Value> = super::calendar_store::Offer::now(conn)?
        .touching(conn, today, &last.to_string())?
        .into_iter()
        .filter_map(|row| serde_json::from_str::<Value>(&row.raw).ok())
        .filter_map(|body| {
            let id = body.get("id").and_then(Value::as_f64)?;
            Some((format!("{id}"), body))
        })
        .collect();
    let mut planned = Vec::new();
    for event in events.iter().filter(|e| offered(e)) {
        match (event.owner, &event.line) {
            (FfiPlanOwner::Athlete, Some(line)) => planned.extend(from_line(line, units)),
            (FfiPlanOwner::Source, _) => {
                let Some(id) = event.id else { continue };
                let body = raw.get(&event.key);
                let doc = body.and_then(|b| b.get("workout_doc"));
                let prefer = plan_steps::received_metric(
                    body.and_then(|b| b.get("target")).and_then(Value::as_str),
                );
                planned.push(Planned {
                    key: event.key.clone(),
                    handle: event_handle(id),
                    owner: FfiPlanOwner::Source,
                    day: Some(event.day.clone()),
                    sport: event.sport.clone(),
                    name: event.name.clone(),
                    seconds: event.moving_time,
                    metres: event.distance,
                    items: doc
                        .map(|doc| plan_steps::received_items(doc, prefer))
                        .unwrap_or_default(),
                    carried: doc.map(plan_steps::received_thresholds).unwrap_or_default(),
                });
            }
            _ => {}
        }
    }
    if let (Ok(from), Ok(to)) = (
        week_plan::week_of(today),
        week_plan::week_of(&last.to_string()),
    ) {
        for line in week_plan::undated_between(conn, &from, &to)? {
            planned.extend(from_line(&line, units));
        }
    }
    Ok(planned)
}

/// The stored thresholds a sport's targets convert by now.
pub(crate) fn stored_thresholds(conn: &Connection, sport: &str) -> Thresholds {
    let now = super::fitness::sport_settings::thresholds_now(conn, sport);
    Thresholds {
        ftp: now.ftp.map(|f| f.value),
        lthr: now.threshold_hr.map(|f| f.value),
        max_hr: now.max_hr.map(|f| f.value),
    }
}

/// The settings the plan carries to a watch, as the field reads them: the plan switch, then the
/// step buzz, each 0 or 1. Both are off until the athlete turns them on.
pub(crate) type DaysSettings = [i64; 2];

/// What a watch is owed of the plan against what it named as held.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct PlanOwed {
    /// Every entry the watch should hold, as (handle, revision), in the order sent. Empty with
    /// the plan switched off, so the watch drops what it held.
    pub wanted: Vec<(String, i64)>,
    /// The entries the watch does not hold at their revision.
    pub send: Vec<WatchEntry>,
    /// The handles the watch holds that it should not.
    pub drop: Vec<String>,
    /// The settings a batch carries now.
    pub settings: DaysSettings,
    /// Whether the watch has not named those settings as held.
    pub settings_owed: bool,
}

impl PlanOwed {
    /// True when the watch holds the plan and the settings as they should be.
    pub(crate) fn nothing(&self) -> bool {
        self.send.is_empty() && self.drop.is_empty() && !self.settings_owed
    }
}

fn flag(conn: &Connection, key: &str) -> bool {
    super::settings::setting_from(conn, key).ok().flatten().as_deref() == Some("1")
}

/// Whether the plan goes to watches.
pub(crate) fn plan_on(conn: &Connection) -> bool {
    flag(conn, super::settings::settings_keys::PLAN_ON_WATCH)
}

/// The settings every batch carries now. The step buzz is the phone's own setting, read here and
/// never copied.
pub(crate) fn current_settings(conn: &Connection) -> DaysSettings {
    [
        i64::from(plan_on(conn)),
        i64::from(flag(conn, super::settings::settings_keys::PLAN_STEP_VIBRATE)),
    ]
}

fn held_settings_key(watch_id: &str) -> String {
    format!(
        "{}{watch_id}",
        super::settings::settings_keys::WATCH_DAYS_SETTINGS_PREFIX
    )
}

/// The settings the watch last named, both off when it never has.
pub(crate) fn held_settings(conn: &Connection, watch_id: &str) -> DaysSettings {
    let text = super::settings::setting_from(conn, &held_settings_key(watch_id))
        .ok()
        .flatten()
        .unwrap_or_default();
    let mut bits = text.chars().map(|c| i64::from(c == '1'));
    [bits.next().unwrap_or(0), bits.next().unwrap_or(0)]
}

fn record_held_settings(
    conn: &Connection,
    watch_id: &str,
    held: DaysSettings,
) -> SqlResult<()> {
    let text: String = held.iter().map(|b| if *b == 1 { '1' } else { '0' }).collect();
    super::settings::set_settings_on(conn, &[(held_settings_key(watch_id), text)]).map(|_| ())
}

/// The entries the library offers a watch today.
pub(crate) fn wanted_now(conn: &Connection, today: &str) -> SqlResult<Vec<WatchEntry>> {
    let planned = gather(conn, today)?;
    Ok(wanted(
        &planned,
        &|sport| stored_thresholds(conn, sport),
        today,
    ))
}

/// What the watch is owed against what it last named as held. With the plan switched off the
/// wanted list is empty, so every entry the watch held is dropped.
pub(crate) fn owed(conn: &Connection, watch_id: &str, today: &str) -> SqlResult<PlanOwed> {
    let held = Ledger::PLAN.held(conn, watch_id)?;
    let settings = current_settings(conn);
    let settings_owed = held_settings(conn, watch_id) != settings;
    let entries = if settings[0] == 1 {
        wanted_now(conn, today)?
    } else {
        Vec::new()
    };
    let wanted: Vec<(String, i64)> = entries
        .iter()
        .map(|e| (e.handle.clone(), e.revision))
        .collect();
    let (send_at, drop) = owed_against(&held, &wanted);
    let send = entries
        .into_iter()
        .enumerate()
        .filter(|(i, _)| send_at.contains(i))
        .map(|(_, e)| e)
        .collect();
    Ok(PlanOwed {
        wanted,
        send,
        drop,
        settings,
        settings_owed,
    })
}

/// Records what the watch named as held, all of it.
pub(crate) fn record_held(
    conn: &Connection,
    watch_id: &str,
    held: &[(String, i64)],
    now: i64,
) -> SqlResult<()> {
    Ledger::PLAN.record_held(conn, watch_id, held, now)
}

fn batch_message(
    sync: i64,
    place: u32,
    wanted: Option<&Value>,
    entries: &[Value],
    settings: DaysSettings,
) -> Value {
    let mut message = json!({
        "k": BATCH_KIND,
        "v": 1,
        "n": sync,
        "i": place,
        "e": entries,
        "u": settings,
    });
    if let Some(wanted) = wanted {
        message["w"] = wanted.clone();
    }
    message
}

/// One batch of a sync: its number `n`, its place `i`, every handle the watch should hold as `w`,
/// flat handle then revision, and as many of `send` as fit under [`BATCH_LIMIT_BYTES`], in order,
/// at least one, and the settings `u` in every one. Answers the batch and how many entries it
/// carries.
pub(crate) fn compose_batch(
    sync: i64,
    place: u32,
    wanted: &[(String, i64)],
    send: &[WatchEntry],
    settings: DaysSettings,
) -> (Value, usize) {
    let list = Value::Array(
        wanted
            .iter()
            .flat_map(|(handle, revision)| [json!(handle), json!(revision)])
            .collect(),
    );
    let mut entries = Vec::new();
    for entry in send {
        entries.push(wire_entry(entry));
        if serialised_size(&batch_message(
            sync,
            place,
            Some(&list),
            &entries,
            settings,
        )) >= BATCH_LIMIT_BYTES
        {
            entries.pop();
            break;
        }
    }
    if entries.is_empty()
        && let Some(first) = send.first()
    {
        let alone = [wire_entry(first)];
        return (batch_message(sync, place, None, &alone, settings), 1);
    }
    let taken = entries.len();
    (
        batch_message(sync, place, Some(&list), &entries, settings),
        taken,
    )
}

/// The next batch of the plan the watch is owed, or `None` when it holds what it should. The
/// entries it carries are recorded as sent, never as held.
pub(crate) fn next_batch(
    conn: &Connection,
    watch_id: &str,
    today: &str,
    sync: i64,
    place: u32,
) -> SqlResult<Option<Value>> {
    let owed = owed(conn, watch_id, today)?;
    if owed.nothing() {
        return Ok(None);
    }
    let (batch, taken) = compose_batch(sync, place, &owed.wanted, &owed.send, owed.settings);
    let made: Vec<(String, i64)> = owed.send[..taken]
        .iter()
        .map(|e| (e.handle.clone(), e.revision))
        .collect();
    Ledger::PLAN.record_made(conn, watch_id, &made)?;
    Ok(Some(batch))
}

/// Reads one `daysHeld` message from a watch,
/// `{"k":"daysHeld","w":watch,"s":[{"i":handle,"r":revision}],"u":[plan,buzz]}`, and records what
/// it names as held, the settings with it. A message that is not one, or that names an entry with
/// no revision or settings that are not two flags, changes nothing, so a half-read answer never
/// reads as the watch dropping the rest. Returns how many entries it named.
pub(crate) fn apply_days_held(conn: &Connection, text: &str, now: i64) -> Result<usize, String> {
    let value: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    if value.get("k").and_then(Value::as_str) != Some(HELD_KIND) {
        return Err("not a daysHeld message".to_string());
    }
    let watch = match value.get("w") {
        Some(Value::String(id)) if !id.is_empty() => id.clone(),
        Some(Value::Number(id)) => id.to_string(),
        _ => return Err("the message names no watch".to_string()),
    };
    let named = value
        .get("s")
        .and_then(Value::as_array)
        .ok_or("the message lists no entries")?;
    let mut held = Vec::with_capacity(named.len());
    for entry in named {
        let handle = entry.get("i").and_then(Value::as_str);
        let revision = entry.get("r").and_then(Value::as_i64);
        let (Some(handle), Some(revision)) = (handle, revision) else {
            return Err("an entry is named with no revision".to_string());
        };
        held.push((handle.to_string(), revision));
    }
    let settings = match value.get("u") {
        None => None,
        Some(Value::Array(flags)) if flags.len() == 2 => {
            let flag = |v: &Value| v.as_i64().filter(|n| *n == 0 || *n == 1);
            match (flag(&flags[0]), flag(&flags[1])) {
                (Some(plan), Some(buzz)) => Some([plan, buzz]),
                _ => return Err("the settings are not two flags".to_string()),
            }
        }
        Some(_) => return Err("the settings are not two flags".to_string()),
    };
    record_held(conn, &watch, &held, now).map_err(|e| e.to_string())?;
    if let Some(settings) = settings {
        record_held_settings(conn, &watch, settings).map_err(|e| e.to_string())?;
    }
    Ok(held.len())
}

/// Where a watch's plan stands: how many entries it should hold, how many it confirmed at their
/// revision, and how many were sent and not confirmed.
pub(crate) fn counts(
    conn: &Connection,
    watch_id: &str,
    today: &str,
) -> SqlResult<(u32, u32, u32)> {
    let rows: HashMap<String, (Option<i64>, Option<i64>)> = conn
        .prepare(
            "SELECT entry_handle, made_revision, held_revision FROM watch_plan_entries
             WHERE watch_id = ?1",
        )?
        .query_map([watch_id], |row| {
            Ok((row.get(0)?, (row.get(1)?, row.get(2)?)))
        })?
        .collect::<SqlResult<_>>()?;
    let entries = if plan_on(conn) {
        wanted_now(conn, today)?
    } else {
        Vec::new()
    };
    let (mut wanted, mut confirmed, mut unconfirmed) = (0, 0, 0);
    for entry in entries {
        wanted += 1;
        match rows.get(&entry.handle) {
            Some((_, Some(held))) if *held == entry.revision => confirmed += 1,
            Some((Some(made), _)) if *made == entry.revision => unconfirmed += 1,
            _ => {}
        }
    }
    Ok((wanted, confirmed, unconfirmed))
}

/// Where one entry stands on a watch: the watch named its revision, named an older one, was sent
/// it and has not named it, or has been sent nothing of it yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiWatchEntryState {
    Confirmed,
    NewerWaits,
    SentNotConfirmed,
    NotSent,
}

/// One entry the watch should hold, as the page lists it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWatchPlanRow {
    pub handle: String,
    pub name: String,
    /// `YYYY-MM-DD`, `None` for any day of its week.
    pub day: Option<String>,
    pub state: FfiWatchEntryState,
    /// The workout is too long to cross as steps, so it went as words.
    pub as_words: bool,
}

/// The plan as one watch holds it, for the watch page.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWatchPlan {
    /// The athlete's "Plan on the watch" choice.
    pub on: bool,
    /// Whether the watch named the settings the batches carry as it holds them.
    pub settings_confirmed: bool,
    /// Unit: count.
    pub confirmed: u32,
    /// Unit: count.
    pub unconfirmed: u32,
    /// When the watch last named its plan, `None` before it ever has.
    /// Unit: epoch_second.
    pub confirmed_at: Option<crate::WholeNumber>,
    pub rows: Vec<FfiWatchPlanRow>,
}

/// The page's read of `watch_id`'s plan. Counts come from the watch's answers only.
pub(crate) fn plan_view(conn: &Connection, watch_id: &str, today: &str) -> SqlResult<FfiWatchPlan> {
    let ledger: HashMap<String, (Option<i64>, Option<i64>)> = conn
        .prepare(
            "SELECT entry_handle, made_revision, held_revision FROM watch_plan_entries
             WHERE watch_id = ?1",
        )?
        .query_map([watch_id], |row| {
            Ok((row.get(0)?, (row.get(1)?, row.get(2)?)))
        })?
        .collect::<SqlResult<_>>()?;
    let confirmed_at: Option<i64> = conn.query_row(
        "SELECT MAX(held_at) FROM watch_plan_entries WHERE watch_id = ?1",
        [watch_id],
        |row| row.get(0),
    )?;
    let on = plan_on(conn);
    let entries = if on {
        wanted_now(conn, today)?
    } else {
        Vec::new()
    };
    let (mut confirmed, mut unconfirmed) = (0, 0);
    let rows = entries
        .into_iter()
        .map(|entry| {
            let (made, held) = ledger.get(&entry.handle).copied().unwrap_or((None, None));
            let state = if held == Some(entry.revision) {
                confirmed += 1;
                FfiWatchEntryState::Confirmed
            } else if held.is_some() {
                FfiWatchEntryState::NewerWaits
            } else if made == Some(entry.revision) {
                unconfirmed += 1;
                FfiWatchEntryState::SentNotConfirmed
            } else {
                FfiWatchEntryState::NotSent
            };
            FfiWatchPlanRow {
                as_words: entry.words.is_some(),
                handle: entry.handle,
                name: entry.name,
                day: entry.day,
                state,
            }
        })
        .collect();
    Ok(FfiWatchPlan {
        on,
        settings_confirmed: held_settings(conn, watch_id) == current_settings(conn),
        confirmed,
        unconfirmed,
        confirmed_at: confirmed_at.map(crate::WholeNumber),
        rows,
    })
}
