//! The watch link's storage: where the watch following the live strength
//! session stands, and the engine calls that join a watch, apply what it sends
//! and hand over what the phone owes it. The messages and what each does are
//! in `strength::watch_link`.

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde_json::Value;

use crate::persistence::PersistentEngine;
use crate::persistence::climb_bests::in_connection_write_txn;
use crate::persistence::plan_workouts::sets_of;
use crate::persistence::strength::saved::SavedError;
use crate::persistence::strength::saved::saved_workouts;
use crate::persistence::strength::signature::{RECENT_GROUP_LIMIT, exercises_of, recent};
use crate::persistence::strength::watch_press::{self, Outcome, Turn, forget_settled};
use crate::persistence::strength_live::last_times;
use crate::persistence::strength_sessions::{
    SessionKind, StrengthSession, athlete_weight_unit_on, read_session,
};
use crate::persistence::watch_plan::line_handle;
use crate::persistence::watch_sections::is_demo;
use crate::persistence::week_plan::{self, STRENGTH_SPORT, WeekPlanKind, WeekPlanLine};
use crate::strength::live_edit::LiveError;
use crate::strength::live_edit::StartFrom;
use crate::strength::muscles::exercise_display_name;
use crate::strength::watch_link::{
    Addressing, ExerciseAddress, HeldPlan, Hello, KeptSet, LinkFacts, LinkState, Meaning, Owed,
    StartChoice, StartEntry, StartKind, Taken, WatchEvent, WatchPause, WatchReading, WatchSet,
    WatchStatus, ack_message, loose_ack_message, over_message, place_loose, plan_sets, read_hello,
    read_loose, read_message, read_reading, read_start, start_list_message, take_press, unknown_message, watch_status,
};

/// The longest a plan entry's name is on the start list.
const PLANNED_NAME_CHARS: usize = 40;

/// What a message from the watch did.
#[derive(Debug, Clone, PartialEq)]
pub struct WatchAnswer {
    /// The message to send back, an acknowledgement, or none for a message
    /// that is not an event this engine reads.
    pub reply: Option<Value>,
    /// The live session after the message, none when no session is live.
    pub session: Option<StrengthSession>,
    pub changed: bool,
    /// Whether the watch is owed a plan or a place after the message, which
    /// `watch_owed` hands over.
    pub owed: bool,
}

/// The addressings a link row holds: the list it writes, or, from a row
/// written before the list, the one set of addresses in force from its
/// address number.
fn read_addressings(text: &str, address_no: u32) -> Vec<Addressing> {
    if let Ok(list) = serde_json::from_str::<Vec<Addressing>>(text) {
        return list;
    }
    match serde_json::from_str::<Vec<ExerciseAddress>>(text) {
        Ok(exercises) if !exercises.is_empty() => vec![Addressing {
            from: address_no,
            exercises,
        }],
        _ => Vec::new(),
    }
}

fn read_link(conn: &Connection, session_id: &str) -> SqlResult<Option<LinkState>> {
    let unit = athlete_weight_unit_on(conn)?;
    conn.query_row(
        "SELECT last_seq, place_no, plan_rev, plan, place, owed, paused_at, heard_at,
                address_no, addresses, moved_no, kept
         FROM strength_watch_link WHERE session_id = ?1",
        [session_id],
        |row| {
            let plan: String = row.get(3)?;
            let place: String = row.get(4)?;
            let addresses: String = row.get(9)?;
            let kept: String = row.get(11)?;
            Ok(LinkState {
                last_seq: row.get(0)?,
                place_no: row.get(1)?,
                plan_rev: row.get(2)?,
                plan: serde_json::from_str(&plan).unwrap_or_default(),
                place: serde_json::from_str(&place).unwrap_or_default(),
                owed: Owed::from_code(row.get(5)?),
                paused_at: row.get(6)?,
                heard_at: row.get(7)?,
                addressings: read_addressings(&addresses, row.get(8)?),
                moved_no: row.get(10)?,
                kept: serde_json::from_str(&kept).unwrap_or_default(),
                unit: Some(unit),
            })
        },
    )
    .optional()
}

fn write_link(conn: &Connection, session_id: &str, link: &LinkState) -> SqlResult<()> {
    let text = |value: serde_json::Result<String>| {
        value.map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))
    };
    conn.execute(
        "INSERT OR REPLACE INTO strength_watch_link
             (session_id, last_seq, place_no, plan_rev, plan, place, owed,
              paused_at, heard_at, address_no, addresses, moved_no, kept)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            session_id,
            link.last_seq,
            link.place_no,
            link.plan_rev,
            text(serde_json::to_string(&link.plan))?,
            text(serde_json::to_string(&link.place))?,
            link.owed.code(),
            link.paused_at,
            link.heard_at,
            // The place number of the latest readdressing, as a row before the list held it.
            link.addressings.last().map_or(0, |latest| latest.from),
            text(serde_json::to_string(&link.addressings))?,
            link.moved_no,
            text(serde_json::to_string(&link.kept))?,
        ],
    )?;
    Ok(())
}

/// The pause the watch holds `session` in at `now`, none when no watch follows it.
pub(crate) fn watch_pause(
    conn: &Connection,
    session: &StrengthSession,
    now: i64,
) -> SqlResult<Option<WatchPause>> {
    Ok(read_link(conn, &session.id)?.and_then(|link| link.pause(session, now)))
}

/// Whether the watch's pause still holds the live `session` at `now`: a pause it has said
/// nothing after for [`crate::strength::live_edit::FORGOTTEN_AFTER_SECS`] ends the lift at the
/// pause, as an assumed ending.
pub(crate) fn pause_holds(
    conn: &Connection,
    session: &StrengthSession,
    now: i64,
) -> SqlResult<bool> {
    Ok(read_link(conn, &session.id)?.is_some_and(|link| {
        link.pause(session, now).is_some_and(|pause| {
            let heard = link.heard_at.unwrap_or(pause.at).max(pause.at);
            now - heard < crate::strength::live_edit::FORGOTTEN_AFTER_SECS
        })
    }))
}

/// Whether a watch follows `session_id`.
pub(crate) fn is_followed(conn: &Connection, session_id: &str) -> SqlResult<bool> {
    Ok(read_link(conn, session_id)?.is_some())
}

/// Whether the live `session` has ended and is not held paused on the watch,
/// so a new start saves it.
fn lift_has_ended(conn: &Connection, session: &StrengthSession, now: i64) -> SqlResult<bool> {
    Ok(session.ended_at.is_some() && watch_pause(conn, session, now)?.is_none())
}

/// Whether the library holds `session_id` as a lift that is over: finished,
/// or discarded while a watch followed it.
fn lift_is_over(conn: &Connection, session_id: &str) -> SqlResult<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM strength_sessions
                        WHERE id = ?1 AND kind IN ('finished', 'dropped'))",
        [session_id],
        |row| row.get(0),
    )
}

/// Run `work` with each commit written through to the disk, then put the
/// setting back. SQLite refuses the change inside a transaction, so inside one
/// the work runs as the transaction's own setting has it.
fn with_full_sync<T>(conn: &Connection, work: impl FnOnce() -> SqlResult<T>) -> SqlResult<T> {
    if !conn.is_autocommit() {
        return work();
    }
    let held: i64 = conn.query_row("PRAGMA synchronous", [], |row| row.get(0))?;
    conn.pragma_update(None, "synchronous", "FULL")?;
    let result = work();
    conn.pragma_update(None, "synchronous", held)?;
    result
}

/// The plan of the session as it stands, in the athlete's unit, with what was
/// done last time from the history the live screen reads.
fn plan_now(conn: &Connection, session: &StrengthSession) -> SqlResult<Vec<WatchSet>> {
    let unit = athlete_weight_unit_on(conn)?;
    let setup = crate::persistence::strength::equipment::read(conn)?;
    Ok(plan_sets(
        session,
        unit,
        &last_times(conn, session)?,
        &setup,
    ))
}

/// The sets of `before` that `session` no longer holds, each with what it was.
fn removed_sets(before: &StrengthSession, session: &StrengthSession) -> Vec<KeptSet> {
    before
        .exercises
        .iter()
        .flat_map(|found| found.sets.iter().map(move |row| (found, row)))
        .filter(|(_, row)| row.key > 0 && session.set_keyed(row.key).is_none())
        .map(|(found, row)| KeptSet {
            key: row.key,
            name: exercise_display_name(found.exercise_category, found.exercise_name),
            reps: row.reps,
            weight_kg: row.weight_kg,
            duration_secs: row.duration_secs,
            done: row.done,
        })
        .collect()
}

/// Take a change the phone made to the live session, from `before`, when a
/// watch follows it: a moved place or a changed list becomes owed to the
/// watch, and a removed set is kept with what it was. Called in the edit's own
/// transaction, so an event the watch made before the change is judged
/// against it from the moment the change is stored.
pub(crate) fn note_phone_change(
    conn: &Connection,
    before: &StrengthSession,
    session: &StrengthSession,
) -> SqlResult<()> {
    let Some(mut link) = read_link(conn, &session.id)? else {
        return Ok(());
    };
    link.keep_removed(removed_sets(before, session));
    link.phone_changed(session, &plan_now(conn, session)?);
    write_link(conn, &session.id, &link)
}

/// The name a plan entry is listed under: its words, else its workout's name.
fn planned_name(line: &WeekPlanLine) -> String {
    let name = if line.text.is_empty() {
        line.saved_workout_name.clone().unwrap_or_default()
    } else {
        line.text.clone()
    };
    name.chars().take(PLANNED_NAME_CHARS).collect()
}

/// Today in the athlete's timezone at `now`.
fn today_at(now: i64) -> String {
    chrono::DateTime::from_timestamp(now, 0)
        .map(|at| at.with_timezone(&chrono::Local).date_naive().to_string())
        .unwrap_or_else(crate::persistence::wellness::today_iso)
}

/// The unanswered strength entries that hold sets, today's first, then those on any day of this
/// week, each with whether it is today's. An entry of words alone has no sets to start from. A
/// handle that two entries share names neither. Empty in demo.
fn planned_lines(conn: &Connection, now: i64) -> SqlResult<Vec<(WeekPlanLine, bool)>> {
    if is_demo(conn) {
        return Ok(Vec::new());
    }
    let today = today_at(now);
    let Ok(week) = week_plan::week_of(&today) else {
        return Ok(Vec::new());
    };
    let open = |line: &WeekPlanLine| {
        line.kind == WeekPlanKind::Session
            && line.sport == STRENGTH_SPORT
            && line.activity_ids.is_empty()
            && line
                .workout
                .as_ref()
                .and_then(sets_of)
                .is_some_and(|(exercises, _)| exercises.iter().any(|e| !e.sets.is_empty()))
    };
    let mut lines: Vec<(WeekPlanLine, bool)> = week_plan::dated_between(conn, &today, &today)?
        .into_iter()
        .map(|line| (line, true))
        .chain(
            week_plan::undated_between(conn, &week, &week)?
                .into_iter()
                .map(|line| (line, false)),
        )
        .filter(|(line, _)| open(line))
        .collect();
    let mut by_handle: HashMap<String, usize> = HashMap::new();
    for (line, _) in &lines {
        *by_handle.entry(line_handle(&line.id)).or_default() += 1;
    }
    lines.retain(|(line, _)| by_handle[&line_handle(&line.id)] == 1);
    Ok(lines)
}

/// What the start screen offers, as the watch lists it: a blank lift, the strength entries of
/// the plan, the saved workouts, then the lifts done the same way before. The plan's entries sit
/// ahead of the rest so the cut to one message never drops them.
fn start_entries(conn: &Connection, now: i64) -> SqlResult<Vec<StartEntry>> {
    let mut entries = vec![StartEntry {
        kind: StartKind::Blank,
        id: String::new(),
        name: "Empty".to_string(),
        detail: String::new(),
        counts: Vec::new(),
    }];
    for (line, today) in planned_lines(conn, now)? {
        entries.push(StartEntry {
            kind: StartKind::Planned,
            id: line_handle(&line.id),
            name: planned_name(&line),
            detail: if today { "Today" } else { "Any day" }.to_string(),
            counts: vec![u32::from(!today)],
        });
    }
    for workout in saved_workouts(conn)? {
        entries.push(StartEntry {
            kind: StartKind::Workout,
            id: workout.id,
            name: workout.name,
            detail: format!(
                "{} exercises, {} sets",
                workout.exercise_count, workout.set_count
            ),
            counts: vec![workout.exercise_count, workout.set_count],
        });
    }
    for group in recent(conn, RECENT_GROUP_LIMIT)? {
        let names: Vec<String> = exercises_of(&group.signature)
            .map(|(category, name)| exercise_display_name(category, name))
            .collect();
        entries.push(StartEntry {
            kind: StartKind::Activity,
            id: group.latest_activity_id,
            name: names.join(", "),
            detail: format!("{} times", group.times),
            counts: vec![group.times],
        });
    }
    Ok(entries)
}

impl PersistentEngine {
    /// A watch joins the live session, or joins it again after the link
    /// dropped: answer the plan, made afresh when the list changed, and the
    /// place, as the messages to send. With no lift live, the answer is the
    /// start list the watch chooses from.
    pub fn watch_join(&self, now: i64) -> Result<Vec<Value>, LiveError> {
        let messages = in_connection_write_txn(&self.db, |_| {
            let Some(session) = self.live_strength_session()? else {
                forget_settled(&self.db, None, now)?;
                return Ok(Ok::<_, LiveError>(vec![start_list_message(
                    &start_entries(&self.db, now)?,
                    now,
                )]));
            };
            forget_settled(&self.db, Some(&session.id), now)?;
            let mut link = read_link(&self.db, &session.id)?.unwrap_or_default();
            link.joined(&session, &plan_now(&self.db, &session)?);
            let messages = link.take_owed(&session, now);
            write_link(&self.db, &session.id, &link)?;
            Ok(Ok(messages))
        })??;
        // After the transaction, as a press takes the two in that order.
        self.live_undo().joined_at = Some(now);
        Ok(messages)
    }

    /// The messages the phone owes the watch after its own changes, which are
    /// then no longer owed. Empty when no watch follows the live session.
    pub fn watch_owed(&self, now: i64) -> Result<Vec<Value>, LiveError> {
        let mut over = self
            .live_undo()
            .over_due
            .take()
            .map(|id| vec![over_message(&id, now)])
            .unwrap_or_default();
        let mut owed = in_connection_write_txn(&self.db, |_| {
            let Some(session) = self.live_strength_session()? else {
                return Ok(Vec::new());
            };
            let Some(mut link) = read_link(&self.db, &session.id)? else {
                return Ok(Vec::new());
            };
            let messages = link.take_owed(&session, now);
            write_link(&self.db, &session.id, &link)?;
            Ok(messages)
        })
        .map_err(LiveError::from)?;
        over.append(&mut owed);
        Ok(over)
    }

    /// The `over` the watch is owed after the phone finished or discarded the
    /// lift it followed: one message, then no longer owed. Empty otherwise.
    pub fn watch_over(&self, now: i64) -> Result<Vec<Value>, LiveError> {
        let id = self.live_undo().over.take();
        Ok(id
            .map(|id| vec![over_message(&id, now)])
            .unwrap_or_default())
    }

    /// Start the lift a watch chose from the start list, once: while a lift
    /// runs or is paused, or when the entry is gone, nothing starts. A lift that
    /// has ended is saved by the start. The new lift owes the watch its plan.
    fn watch_start(&self, choice: &StartChoice, now: i64) -> Result<WatchAnswer, LiveError> {
        in_connection_write_txn(&self.db, |_| {
            if let Some(session) = self.live_strength_session()?
                && !lift_has_ended(&self.db, &session, now)?
            {
                return Ok(Ok(WatchAnswer {
                    reply: None,
                    session: Some(session),
                    changed: false,
                    owed: false,
                }));
            }
            let started = match choice.kind {
                StartKind::Blank => self.start_live_strength_session(&StartFrom::Blank, now),
                StartKind::Activity => {
                    self.start_live_strength_session(&StartFrom::Activity(choice.id.clone()), now)
                }
                StartKind::Planned => match planned_lines(&self.db, now)?
                    .into_iter()
                    .find(|(line, _)| line_handle(&line.id) == choice.id)
                {
                    Some((line, _)) => {
                        self.start_live_strength_session(&StartFrom::Entry(line.id), now)
                    }
                    None => Err(LiveError::NoSuchSource(choice.id.clone())),
                },
                StartKind::Workout => {
                    self.start_strength_workout(&choice.id, now)
                        .map_err(|error| match error {
                            SavedError::Live(live) => live,
                            other => LiveError::WatchMessage(other.to_string()),
                        })
                }
            };
            let Ok(session) = started else {
                return Ok(Ok(WatchAnswer {
                    reply: Some(start_list_message(&start_entries(&self.db, now)?, now)),
                    session: None,
                    changed: false,
                    owed: false,
                }));
            };
            let mut link = LinkState::default();
            link.joined(&session, &plan_now(&self.db, &session)?);
            write_link(&self.db, &session.id, &link)?;
            Ok(Ok(WatchAnswer {
                reply: None,
                session: Some(session),
                changed: true,
                owed: true,
            }))
        })?
    }

    /// Keep what a field's hello says of itself. A plan it names that is not
    /// the live one, or none while a lift runs or is held paused, makes the
    /// live plan owed. With no lift live, or a lift in review and none held,
    /// the answer is the start list, since a start saves the lift in review.
    fn watch_hello(&self, hello: Hello, now: i64) -> Result<WatchAnswer, LiveError> {
        let answer = in_connection_write_txn(&self.db, |_| {
            let session = self.live_strength_session()?;
            let mut owed = false;
            let mut reply = None;
            if hello.is_lift_screen() {
                match &session {
                    Some(session)
                        if hello.holds.is_none() && lift_has_ended(&self.db, session, now)? =>
                    {
                        reply = Some(start_list_message(&start_entries(&self.db, now)?, now));
                    }
                    Some(session) => {
                        if let Some(mut link) = read_link(&self.db, &session.id)? {
                            let wanted = if hello.holds.is_some() {
                                link.hello_holds(&session.id, &hello)
                            } else {
                                link.hello_holds_none(session, now)
                            };
                            if wanted {
                                write_link(&self.db, &session.id, &link)?;
                                owed = true;
                            }
                        }
                    }
                    None => {
                        reply = Some(start_list_message(&start_entries(&self.db, now)?, now));
                    }
                }
            }
            let mut session = session;
            let mut changed = false;
            if hello.is_lift_screen()
                && let Some(placed) = self.place_loose_in_live(&session)?
            {
                session = Some(placed);
                changed = true;
                owed = true;
            }
            Ok(WatchAnswer {
                reply,
                session,
                changed,
                owed,
            })
        })
        .map_err(LiveError::from)?;
        let mut answer = answer;
        // The library, not memory, says the lift is over, so a restart still owes the `over`.
        let over = match hello.holds.as_ref().filter(|_| !hello.sets_field) {
            Some(held) => {
                lift_is_over(&self.db, &held.session_id)?.then(|| held.session_id.clone())
            }
            None => None,
        };
        let mut undo = self.live_undo();
        if !hello.sets_field {
            if over.is_some() {
                answer.owed = true;
            }
            undo.over_due = over;
        }
        undo.heard.hello(hello, now);
        Ok(answer)
    }

    /// The link's status from the facts only the phone's link has, what was
    /// heard from the watch, and the live lift's plan.
    pub fn watch_status(&self, facts: &LinkFacts) -> Result<WatchStatus, LiveError> {
        let live = match self.live_strength_session()? {
            Some(session) => {
                let rev = read_link(&self.db, &session.id)?.map_or(0, |link| link.plan_rev);
                Some(HeldPlan {
                    session_id: session.id,
                    rev,
                })
            }
            None => None,
        };
        let heard = self.live_undo().heard.clone();
        Ok(watch_status(facts, &heard, live.as_ref()))
    }

    /// Keep a heart rate reading the watch sent between presses, by the rule a
    /// strap's reading is kept, when it is for the live lift and newer than
    /// every reading already on it. It is never answered.
    fn watch_reading(&self, reading: &WatchReading) -> Result<WatchAnswer, LiveError> {
        // Taken before the transaction, in the order a press takes the two.
        let undo = self.live_undo();
        in_connection_write_txn(&self.db, |_| {
            let session = self.live_strength_session()?;
            let kept = match &session {
                Some(session)
                    if session.id == reading.session_id
                        && session
                            .heart_rate
                            .last()
                            .is_none_or(|last| reading.at > last.at) =>
                {
                    self.keep_watch_heart_rate(&undo, session, reading.bpm, reading.at)?
                }
                _ => false,
            };
            Ok(WatchAnswer {
                reply: None,
                session: if kept {
                    self.live_strength_session()?
                } else {
                    session
                },
                changed: kept,
                owed: false,
            })
        })
        .map_err(LiveError::from)
    }

    /// Keep the laps the watch pressed with no plan, answer so it drops them,
    /// and place them in the live lift when one began in that activity.
    fn watch_loose(
        &self,
        activity: i64,
        laps: &[i64],
        now: i64,
    ) -> Result<WatchAnswer, LiveError> {
        in_connection_write_txn(&self.db, |_| {
            watch_press::store_loose(&self.db, activity, laps, now)?;
            let live = self.live_strength_session()?;
            let placed = self.place_loose_in_live(&live)?;
            let changed = placed.is_some();
            Ok(WatchAnswer {
                reply: Some(loose_ack_message(activity, laps.len())),
                session: placed.or(live),
                changed,
                owed: changed,
            })
        })
        .map_err(LiveError::from)
    }

    /// Place the stored loose laps in the live lift when it began in their
    /// activity, as sets done at the laps' times, and give each placed lap to
    /// the lift. The lift after it, or none when nothing was placed. Laps with
    /// no set left to take stay held for the athlete.
    fn place_loose_in_live(
        &self,
        live: &Option<StrengthSession>,
    ) -> SqlResult<Option<StrengthSession>> {
        let Some(session) = live.as_ref().filter(|s| s.kind == SessionKind::Live) else {
            return Ok(None);
        };
        let began = session.started_at.unwrap_or(session.created_at);
        let laps = watch_press::unplaced_loose(&self.db, began)?;
        if laps.is_empty() {
            return Ok(None);
        }
        let mut session = session.clone();
        let placed = place_loose(&mut session, &laps);
        if placed == 0 {
            return Ok(None);
        }
        self.save_strength_session(&session)?;
        watch_press::take_loose(&self.db, &session.id, &laps[..placed])?;
        if let Some(mut link) = read_link(&self.db, &session.id)? {
            link.place = crate::strength::watch_link::place_of(&session);
            link.owed = link.owed.max(Owed::Place);
            write_link(&self.db, &session.id, &link)?;
        }
        Ok(Some(session))
    }

    /// Apply one message from the watch and answer the acknowledgement to send
    /// with the session after it. A press keeps the watch's heart rate as a
    /// sensor reading is kept.
    pub fn watch_message(&self, text: &str) -> Result<WatchAnswer, LiveError> {
        self.watch_message_at(text, chrono::Utc::now().timestamp())
    }

    /// [`Self::watch_message`] for a message that arrived at `now`. Any message
    /// counts as hearing the watch, even one this engine cannot read.
    pub(crate) fn watch_message_at(&self, text: &str, now: i64) -> Result<WatchAnswer, LiveError> {
        let read = read_hello(text);
        if !matches!(&read, Ok(Some(hello)) if !hello.is_lift_screen()) {
            self.live_undo().heard.message(now);
        }
        let hello = read.map_err(|e| LiveError::WatchMessage(e.0))?;
        if let Some(hello) = hello {
            return self.watch_hello(hello, now);
        }
        if let Some(loose) = read_loose(text).map_err(|e| LiveError::WatchMessage(e.0))? {
            return self.watch_loose(loose.activity, &loose.laps, now);
        }
        if let Some(choice) = read_start(text).map_err(|e| LiveError::WatchMessage(e.0))? {
            return self.watch_start(&choice, now);
        }
        if let Some(reading) = read_reading(text).map_err(|e| LiveError::WatchMessage(e.0))? {
            return self.watch_reading(&reading);
        }
        let unit = athlete_weight_unit_on(&self.db)?;
        let Some(event) = read_message(text, unit).map_err(|e| LiveError::WatchMessage(e.0))?
        else {
            return Ok(WatchAnswer {
                reply: None,
                session: self.live_strength_session()?,
                changed: false,
                owed: false,
            });
        };
        self.watch_press(&event, text, now)
    }

    /// Store one press and take it into the lift it names, in one transaction
    /// written through to the disk before the acknowledgement goes: a power cut
    /// after the answer cannot lose it. A press for the live lift applies to it,
    /// running or in review. One for a finished lift corrects its sets and its
    /// file. One for a lift discarded here is held against it. One for a lift
    /// this phone never held is not acknowledged, so the watch keeps it.
    fn watch_press(
        &self,
        event: &WatchEvent,
        text: &str,
        now: i64,
    ) -> Result<WatchAnswer, LiveError> {
        // Taken before the transaction, in the order a phone edit takes them.
        let mut undo = self.live_undo();
        // The file as it was, put back when the database does not take the change.
        let mut written: Option<(std::path::PathBuf, Option<Vec<u8>>)> = None;
        let outcome = with_full_sync(&self.db, || {
            in_connection_write_txn(&self.db, |_| {
                let live = self.live_strength_session()?;
                let named = match &live {
                    Some(session) if session.id == event.session_id => Some(session.clone()),
                    _ => read_session(&self.db, &event.session_id)?.filter(|found| {
                        matches!(found.kind, SessionKind::Finished | SessionKind::Dropped)
                    }),
                };
                let Some(mut session) = named else {
                    // A field with no install tag cannot send past an unanswered press.
                    if event.src.is_none() {
                        watch_press::store(&self.db, event, text, Outcome::Held, now)?;
                        return Ok(WatchAnswer {
                            reply: Some(ack_message(&event.session_id, event.seq)),
                            session: live,
                            changed: false,
                            owed: false,
                        });
                    }
                    return Ok(WatchAnswer {
                        reply: Some(unknown_message(&event.session_id)),
                        session: live,
                        changed: false,
                        owed: false,
                    });
                };
                let is_live = session.kind == SessionKind::Live;
                let held_link = read_link(&self.db, &session.id)?;
                let mut link = held_link.clone().unwrap_or_default();
                let answered = |ack: u32, session: Option<StrengthSession>| WatchAnswer {
                    reply: Some(ack_message(&event.session_id, ack)),
                    session,
                    changed: false,
                    owed: false,
                };
                let gap = match watch_press::judge(&self.db, event, link.last_seq)? {
                    Turn::Repeat { ack } | Turn::Wait { ack } => return Ok(answered(ack, live)),
                    Turn::Used { ack } => {
                        watch_press::store(&self.db, event, text, Outcome::Repeat, now)?;
                        return Ok(answered(ack, live));
                    }
                    Turn::Take { gap } => gap,
                };
                if let Some(gap) = gap {
                    watch_press::store_gap(&self.db, event, gap, now)?;
                }
                let before = session.clone();
                let taken = if session.kind == SessionKind::Dropped {
                    Taken {
                        changed: false,
                        held: true,
                    }
                } else {
                    take_press(&mut session, &mut link, event)
                };
                link.last_seq = event.seq;
                let outcome = if taken.held {
                    Outcome::Held
                } else {
                    Outcome::Applied
                };
                watch_press::store(&self.db, event, text, outcome, now)?;
                if !is_live {
                    if taken.changed {
                        crate::persistence::strength::sessions::mark_sets_corrected(
                            &self.db,
                            &session.id,
                        )?;
                        // The phone's file follows the corrected sets, and nothing goes upstream here.
                        let root = crate::net::upload_recording::files_root();
                        if let Err(refused) =
                            self.rewrite_recorded_files(&session, root.as_deref(), &mut written)?
                        {
                            log::warn!(
                                "veloqrs: [strength] file of {} not rewritten: {refused}",
                                session.id
                            );
                            self.save_strength_session(&session)?;
                        }
                    }
                    if held_link.is_some() {
                        write_link(&self.db, &session.id, &link)?;
                    }
                    return Ok(answered(event.seq, live));
                }
                // A press made before the watch last joined was waiting while the join's place
                // went out, which the watch took or dropped without it: the place after it is owed.
                if taken.changed && undo.joined_at.is_some_and(|joined| event.at <= joined) {
                    link.owed = link.owed.max(Owed::Place);
                }
                // Whatever the link owes after the press, a stale one's plan included, goes now.
                let owed = link.owed != Owed::Nothing;
                if taken.changed {
                    self.save_strength_session(&session)?;
                    if matches!(event.meaning, Meaning::Stop | Meaning::Resume) {
                        crate::persistence::strength_sessions::mark_end_proved(
                            &self.db,
                            &session.id,
                            event.meaning == Meaning::Stop && session.ended_at.is_some(),
                        )?;
                    }
                    undo.edits += 1;
                    let edits = undo.edits;
                    // A stop ends the lift and the link with it, so there is no watch left to move.
                    undo.watch = (!matches!(
                        event.meaning,
                        Meaning::Stop | Meaning::Pause | Meaning::Resume
                    ))
                    .then_some((edits, before));
                }
                if let Some(bpm) = event.heart_rate {
                    self.keep_watch_heart_rate(&undo, &session, bpm, event.at)?;
                }
                write_link(&self.db, &session.id, &link)?;
                Ok(WatchAnswer {
                    reply: Some(ack_message(&event.session_id, event.seq)),
                    session: Some(session),
                    changed: taken.changed,
                    owed,
                })
            })
        });
        if outcome.is_err()
            && let Some((path, before)) = written
        {
            crate::persistence::strength_sessions::restore_file(&path, before.as_deref());
        }
        outcome.map_err(LiveError::from)
    }
}

impl PersistentEngine {
    /// Whether the last watch press changed the lift and nothing has changed it since.
    pub fn watch_can_undo(&self) -> bool {
        let undo = self.live_undo();
        matches!(undo.watch, Some((at, _)) if at == undo.edits)
    }

    /// Put the sets, rests and place back where the last watch press found them, owing the watch.
    pub fn watch_undo(&self) -> Result<StrengthSession, LiveError> {
        let mut undo = self.live_undo();
        let edits = undo.edits;
        let Some((_, before)) = undo.watch.take_if(|(at, _)| *at == edits) else {
            return Err(LiveError::NothingToUndo);
        };
        let session = in_connection_write_txn(&self.db, |_| {
            let Some(mut session) = self.live_strength_session()? else {
                return Ok(Err(LiveError::NoLiveSession));
            };
            if session.id != before.id {
                return Ok(Err(LiveError::NothingToUndo));
            }
            let held = session.clone();
            session.exercises = before.exercises;
            session.rests = before.rests;
            session.current_exercise = before.current_exercise;
            session.current_set = before.current_set;
            session.rest_started_at = before.rest_started_at;
            session.rest_target_secs = before.rest_target_secs;
            session.key_sets();
            self.save_strength_session(&session)?;
            note_phone_change(&self.db, &held, &session)?;
            Ok(Ok(session))
        })??;
        undo.edits += 1;
        Ok(session)
    }
}

#[cfg(test)]
#[path = "tests/watch_link.rs"]
mod tests;
