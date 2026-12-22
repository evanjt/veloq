//! The watch link's storage: where the watch following the live strength
//! session stands, and the engine calls that join a watch, apply what it sends
//! and hand over what the phone owes it. The messages and what each does are
//! in `strength::watch_link`.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde_json::Value;

use crate::persistence::PersistentEngine;
use crate::persistence::climb_bests::in_connection_write_txn;
use crate::persistence::strength::saved::SavedError;
use crate::persistence::strength::saved::saved_workouts;
use crate::persistence::strength::signature::{RECENT_GROUP_LIMIT, exercises_of, recent};
use crate::persistence::strength_live::{keep_heart_rate, last_times};
use crate::persistence::strength_sessions::{StrengthSession, athlete_weight_unit_on};
use crate::strength::live_edit::LiveError;
use crate::strength::live_edit::StartFrom;
use crate::strength::muscles::exercise_display_name;
use crate::strength::watch_link::{
    LinkState, Meaning, Owed, StartChoice, StartEntry, StartKind, WatchSet, ack_message,
    apply_event, plan_sets, read_message, read_start, start_list_message,
};

/// What a message from the watch did.
#[derive(Debug, Clone, PartialEq)]
pub struct WatchAnswer {
    /// The message to send back, an acknowledgement, or none for a message
    /// that is not an event this engine reads.
    pub reply: Option<Value>,
    /// The live session after the message, none when no session is live.
    pub session: Option<StrengthSession>,
    pub changed: bool,
}

fn read_link(conn: &Connection, session_id: &str) -> SqlResult<Option<LinkState>> {
    conn.query_row(
        "SELECT last_seq, place_no, plan_rev, plan, place, owed
         FROM strength_watch_link WHERE session_id = ?1",
        [session_id],
        |row| {
            let plan: String = row.get(3)?;
            let place: String = row.get(4)?;
            Ok(LinkState {
                last_seq: row.get(0)?,
                place_no: row.get(1)?,
                plan_rev: row.get(2)?,
                plan: serde_json::from_str(&plan).unwrap_or_default(),
                place: serde_json::from_str(&place).unwrap_or_default(),
                owed: Owed::from_code(row.get(5)?),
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
             (session_id, last_seq, place_no, plan_rev, plan, place, owed)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            session_id,
            link.last_seq,
            link.place_no,
            link.plan_rev,
            text(serde_json::to_string(&link.plan))?,
            text(serde_json::to_string(&link.place))?,
            link.owed.code(),
        ],
    )?;
    Ok(())
}

/// Drop the link of every session but `live`: a finished or discarded
/// session has no watch to answer.
pub(crate) fn forget_other_links(conn: &Connection, live: Option<&str>) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM strength_watch_link WHERE session_id IS NOT ?1",
        [live],
    )?;
    Ok(())
}

/// The plan of the session as it stands, in the athlete's unit, with what was
/// done last time from the history the live screen reads.
fn plan_now(conn: &Connection, session: &StrengthSession) -> SqlResult<Vec<WatchSet>> {
    let unit = athlete_weight_unit_on(conn)?;
    Ok(plan_sets(session, unit, &last_times(conn, session)?))
}

/// Take a change the phone made to the live session, when a watch follows
/// it: a moved place or a changed list becomes owed to the watch. Called in
/// the edit's own transaction, so an event the watch made before the change
/// is judged stale from the moment the change is stored.
pub(crate) fn note_phone_change(conn: &Connection, session: &StrengthSession) -> SqlResult<()> {
    let Some(mut link) = read_link(conn, &session.id)? else {
        return Ok(());
    };
    link.phone_changed(session, &plan_now(conn, session)?);
    write_link(conn, &session.id, &link)
}

/// What the start screen offers, as the watch lists it: a blank lift, the saved
/// workouts, then the lifts done the same way before.
fn start_entries(conn: &Connection) -> SqlResult<Vec<StartEntry>> {
    let mut entries = vec![StartEntry {
        kind: StartKind::Blank,
        id: String::new(),
        name: "Empty".to_string(),
        detail: String::new(),
    }];
    for workout in saved_workouts(conn)? {
        entries.push(StartEntry {
            kind: StartKind::Workout,
            id: workout.id,
            name: workout.name,
            detail: format!(
                "{} exercises, {} sets",
                workout.exercise_count, workout.set_count
            ),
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
        in_connection_write_txn(&self.db, |_| {
            let Some(session) = self.live_strength_session()? else {
                return Ok(Ok(vec![start_list_message(&start_entries(&self.db)?, now)]));
            };
            forget_other_links(&self.db, Some(&session.id))?;
            let mut link = read_link(&self.db, &session.id)?.unwrap_or_default();
            link.joined(&session, &plan_now(&self.db, &session)?);
            let messages = link.take_owed(&session, now);
            write_link(&self.db, &session.id, &link)?;
            Ok(Ok(messages))
        })?
    }

    /// The messages the phone owes the watch after its own changes, which are
    /// then no longer owed. Empty when no watch follows the live session.
    pub fn watch_owed(&self, now: i64) -> Result<Vec<Value>, LiveError> {
        in_connection_write_txn(&self.db, |_| {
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
        .map_err(LiveError::from)
    }

    /// Start the lift a watch chose from the start list, once: while a lift is
    /// live, or when the entry is gone, nothing starts. The new lift owes the
    /// watch its plan.
    fn watch_start(&self, choice: &StartChoice) -> Result<WatchAnswer, LiveError> {
        let now = chrono::Utc::now().timestamp();
        in_connection_write_txn(&self.db, |_| {
            if let Some(session) = self.live_strength_session()? {
                return Ok(Ok(WatchAnswer {
                    reply: None,
                    session: Some(session),
                    changed: false,
                }));
            }
            let started = match choice.kind {
                StartKind::Blank => self.start_live_strength_session(&StartFrom::Blank, now),
                StartKind::Activity => {
                    self.start_live_strength_session(&StartFrom::Activity(choice.id.clone()), now)
                }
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
                    reply: None,
                    session: None,
                    changed: false,
                }));
            };
            let mut link = LinkState::default();
            link.joined(&session, &plan_now(&self.db, &session)?);
            write_link(&self.db, &session.id, &link)?;
            Ok(Ok(WatchAnswer {
                reply: None,
                session: Some(session),
                changed: true,
            }))
        })?
    }

    /// Apply one message from the watch and answer the acknowledgement to send
    /// with the session after it. A press keeps the watch's heart rate as a
    /// sensor reading is kept.
    pub fn watch_message(&self, text: &str) -> Result<WatchAnswer, LiveError> {
        if let Some(choice) = read_start(text).map_err(|e| LiveError::WatchMessage(e.0))? {
            return self.watch_start(&choice);
        }
        let Some(event) = read_message(text).map_err(|e| LiveError::WatchMessage(e.0))? else {
            return Ok(WatchAnswer {
                reply: None,
                session: self.live_strength_session()?,
                changed: false,
            });
        };
        // Taken before the transaction, in the order a phone edit takes them.
        let mut undo = self.live_undo();
        in_connection_write_txn(&self.db, |_| {
            let Some(mut session) = self.live_strength_session()? else {
                return Ok(WatchAnswer {
                    reply: Some(ack_message(&event.session_id, event.seq)),
                    session: None,
                    changed: false,
                });
            };
            let before = session.clone();
            let mut link = read_link(&self.db, &session.id)?.unwrap_or_default();
            let applied = apply_event(&mut session, &mut link, &event);
            if applied.changed {
                self.save_strength_session(&session)?;
                undo.edits += 1;
                let edits = undo.edits;
                // A stop ends the lift and the link with it, so there is no watch left to move.
                undo.watch = (event.meaning != Meaning::Stop).then_some((edits, before));
            }
            if applied.taken {
                if let Some(bpm) = event.heart_rate {
                    keep_heart_rate(&self.db, &session, bpm, event.at)?;
                }
                write_link(&self.db, &session.id, &link)?;
            }
            Ok(WatchAnswer {
                reply: Some(ack_message(&event.session_id, applied.ack)),
                session: Some(session),
                changed: applied.changed,
            })
        })
        .map_err(LiveError::from)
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
            session.exercises = before.exercises;
            session.rests = before.rests;
            session.current_exercise = before.current_exercise;
            session.current_set = before.current_set;
            session.rest_started_at = before.rest_started_at;
            session.rest_target_secs = before.rest_target_secs;
            self.save_strength_session(&session)?;
            note_phone_change(&self.db, &session)?;
            Ok(Ok(session))
        })??;
        undo.edits += 1;
        Ok(session)
    }
}

#[cfg(test)]
#[path = "tests/watch_link.rs"]
mod tests;
