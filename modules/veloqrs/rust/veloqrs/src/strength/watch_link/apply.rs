//! Applying a watch event to the session and taking a press.

use super::*;
use crate::persistence::strength_sessions::SessionKind;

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

/// What a press taken in turn did to its session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Taken {
    /// Whether the session changed.
    pub changed: bool,
    /// The engine has no set for the press, or no meaning: it is kept for the
    /// athlete and changes nothing.
    pub held: bool,
}

/// Apply one event to the live session and its link, in order. One already
/// applied, or one after a gap, changes nothing, and the acknowledgement names
/// the last one taken so the watch sends the missing one again. An event of
/// another session changes nothing and is acknowledged. The engine orders a
/// watch's presses by its journal and takes each through [`take_press`]; this
/// is the order of a field that tags none.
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
    let taken = take_press(session, link, event);
    link.last_seq = event.seq;
    Applied {
        ack: event.seq,
        taken: true,
        changed: taken.changed,
    }
}

/// Take one press, in turn, into the session it names, live, in review or
/// finished, and its link. A stop or a pause always applies to a live lift,
/// and a resume ends only a pause the watch made. A press about a set finds it
/// by key, and one for a set the phone removed is held, and owes the plan and
/// the place again. A press that moves the set in hand made before the phone
/// moved it is held the same way. A set end applies whatever the phone did
/// since: done work stands. A press older than the phone's own change to the
/// same thing changes nothing. One made before a later move of the phone
/// applies and owes the place after it. The watch is where its own presses put
/// it, so the link's place follows them. A finished lift takes the press as a
/// correction of its sets.
pub fn take_press(
    session: &mut StrengthSession,
    link: &mut LinkState,
    event: &WatchEvent,
) -> Taken {
    let live = session.kind == SessionKind::Live;
    let stale = match event.meaning {
        Meaning::Stop
        | Meaning::Pause
        | Meaning::Resume
        | Meaning::SetEnd
        | Meaning::Reps
        | Meaning::Weight
        | Meaning::Unknown => false,
        Meaning::SetStart | Meaning::UndoSetEnd | Meaning::UndoSetStart => {
            event.place < link.moved_no
        }
    };
    let names_a_set = event.meaning.names_a_set() && event.meaning != Meaning::Unknown;
    let found = names_a_set
        .then(|| link.set_named(session, event))
        .flatten();
    let held = event.meaning == Meaning::Unknown || (names_a_set && (stale || found.is_none()));
    let resolved;
    let event = match found {
        Some((exercise, set)) => {
            resolved = WatchEvent {
                exercise,
                set,
                ..event.clone()
            };
            &resolved
        }
        None => event,
    };
    let was_done = found.is_some_and(|(exercise, set)| {
        session.exercises[exercise as usize].sets[set as usize].done
    });
    let paused = link.paused_at.is_some();
    let phone_won = !held && names_a_set && phone_said_later(session, event);
    let changed = if held || phone_won {
        false
    } else if !live {
        correct_finished(session, event)
    } else {
        match event.meaning {
            // The watch sends a pause before the stop of a save, so the stop finds
            // the lift ended and changes nothing. It still ends the pause the
            // phone holds.
            Meaning::Stop => press(session, event) || paused,
            // A lift ended with no pause of the watch's standing was stopped on
            // the phone, and stays stopped.
            Meaning::Resume => paused && press(session, event),
            Meaning::SetEnd => end_set(session, paused, event),
            _ => press(session, event),
        }
    };
    if live {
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
        if held && names_a_set {
            link.owed = Owed::Plan;
        } else if event.place < link.place_no
            || phone_won
            || (was_done && matches!(event.meaning, Meaning::SetEnd | Meaning::SetStart))
        {
            // The watch moved on by itself, or holds a figure the phone's later word replaced.
            link.owed = link.owed.max(Owed::Place);
        }
    }
    Taken { changed, held }
}

/// How close a watch press may follow a phone edit of the same thing and still
/// lose to it, in seconds: the two clocks differ.
const PHONE_WINS_SECS: i64 = 5;

/// Whether the phone changed what the press changes at or after the press was
/// made: the later word stands, each of done, count and weight judged alone,
/// and within [`PHONE_WINS_SECS`] the phone's.
fn phone_said_later(session: &StrengthSession, event: &WatchEvent) -> bool {
    let Some(row) = session
        .exercises
        .get(event.exercise as usize)
        .and_then(|found| found.sets.get(event.set as usize))
    else {
        return false;
    };
    let edited = match event.meaning {
        Meaning::Reps => row.reps_edited_at,
        Meaning::Weight => row.weight_edited_at,
        Meaning::SetEnd | Meaning::UndoSetEnd => row.done_edited_at,
        _ => None,
    };
    edited.is_some_and(|edited| event.at <= edited + PHONE_WINS_SECS)
}

/// A set end on a live lift. On time it ticks the set as the phone would. A
/// set ended while the watch's own pause holds the lift is done at the press
/// and the lift stays paused. One ended before a set or rest the phone already
/// holds, or while the lift is in review, is done at the press without
/// touching the running rest, and a review's end moves to it.
pub(super) fn end_set(session: &mut StrengthSession, paused: bool, event: &WatchEvent) -> bool {
    let (exercise, set, at) = (event.exercise, event.set, event.at);
    let Some(row) = session
        .exercises
        .get(exercise as usize)
        .and_then(|found| found.sets.get(set as usize))
    else {
        return false;
    };
    if row.done {
        return false;
    }
    if paused && session.ended_at.is_some() {
        let held = session.ended_at.take();
        let changed = press(session, event);
        session.ended_at = held;
        return changed;
    }
    let late = session.rest_started_at.is_some_and(|rest| at < rest)
        || session.last_tick().is_some_and(|tick| at < tick);
    if session.ended_at.is_none() && !late {
        return press(session, event);
    }
    mark_done(session, exercise, set, at);
    if place_of(session).set == Some((exercise, set)) {
        let next = session
            .round_mate_undone(exercise, set)
            .or_else(|| session.position_after(exercise, set));
        session.put_position(next);
    }
    if let Some(end) = session.ended_at {
        session.ended_at = Some(end.max(at));
    }
    true
}

pub(super) fn mark_done(session: &mut StrengthSession, exercise: u32, set: u32, at: i64) {
    session.started_at.get_or_insert(at);
    let row = &mut session.exercises[exercise as usize].sets[set as usize];
    row.done = true;
    row.done_at = Some(at);
}

/// A press about a finished lift, as a correction of its sets: a set end
/// makes the set done at the press, a take-back undoes it, and a count or a
/// weight corrects a done set. The timer's presses and a rest's start change
/// nothing in a lift that is over.
pub(super) fn correct_finished(session: &mut StrengthSession, event: &WatchEvent) -> bool {
    let (exercise, set) = (event.exercise as usize, event.set as usize);
    match event.meaning {
        Meaning::SetEnd => {
            if session.exercises[exercise].sets[set].done {
                return false;
            }
            mark_done(session, event.exercise, event.set, event.at);
            true
        }
        Meaning::UndoSetEnd => {
            let row = &mut session.exercises[exercise].sets[set];
            if !row.done {
                return false;
            }
            row.done = false;
            row.done_at = None;
            row.from_watch_file = false;
            true
        }
        Meaning::Reps | Meaning::Weight => press(session, event),
        _ => false,
    }
}

/// What a press does to the session, and whether it changed it. Each meaning
/// checks the set it names first, so a step the session already holds, such
/// as a set ticked on the phone, is not made again.
pub(super) fn press(session: &mut StrengthSession, event: &WatchEvent) -> bool {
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

/// Place laps the watch pressed with no plan as sets done at those times: the
/// laps in time order take the sets still to do, in the order the lift walks
/// them. Laps past the sets to do are not placed. Returns how many were placed.
pub fn place_loose(session: &mut StrengthSession, laps: &[i64]) -> usize {
    let mut laps = laps.to_vec();
    laps.sort_unstable();
    let open: Vec<(u32, u32)> = session
        .done_order()
        .into_iter()
        .filter(|&(e, s)| !session.exercises[e as usize].sets[s as usize].done)
        .collect();
    let placed = laps.len().min(open.len());
    for (&at, &(exercise, set)) in laps.iter().zip(&open) {
        mark_done(session, exercise, set, at);
    }
    if placed > 0 {
        session.put_position(open.get(placed).copied());
    }
    placed
}
