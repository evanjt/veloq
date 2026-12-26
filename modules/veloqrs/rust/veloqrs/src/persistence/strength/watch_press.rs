//! The journal of watch presses: every press a watch sent, stored before the
//! phone acknowledges it, with what became of it. A press is in turn when it is
//! the next of its install's count, and the journal is where the count stands,
//! so a lift that was finished, discarded or followed by two watches still
//! takes each press once.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use crate::strength::watch_link::WatchEvent;

/// How long a discarded lift, and the link of a lift that is over, wait for
/// the watch's last presses. Unit: seconds.
pub(crate) const KEEP_FOR_WATCH_SECS: i64 = 30 * 86_400;

/// What became of a stored press.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Outcome {
    /// It is in the lift, or the lift already held what it says.
    Applied,
    /// The engine has no set or no meaning for it, or its lift was discarded:
    /// it is kept for the athlete and changed nothing.
    Held,
    /// A field that tags no install sent a number already taken, which its
    /// order takes as a repeat.
    Repeat,
}

impl Outcome {
    fn word(self) -> &'static str {
        match self {
            Outcome::Applied => "applied",
            Outcome::Held => "held",
            Outcome::Repeat => "repeat",
        }
    }
}

/// Where a press stands in its install's order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Turn {
    /// The same press is stored. Acknowledge `ack` and change nothing.
    Repeat { ack: u32 },
    /// A press before it is still on the watch, which sends the oldest first.
    /// Acknowledge `ack`, the last taken, and store nothing.
    Wait { ack: u32 },
    /// A field that tags no install sent a number already taken. Store it as a
    /// repeat and acknowledge `ack`, as such a field always was.
    Used { ack: u32 },
    /// Take it. `gap` is the first and last number the watch no longer holds
    /// and the phone never took.
    Take { gap: Option<(u32, u32)> },
}

fn src_of(event: &WatchEvent) -> &str {
    event.src.as_deref().unwrap_or("")
}

/// The number of the press last taken from the install that made `event`, else
/// the link's count, which a field that tags no install kept before the journal.
fn last_taken(conn: &Connection, event: &WatchEvent, link_last: u32) -> SqlResult<u32> {
    let stored: Option<u32> = conn
        .query_row(
            "SELECT seq FROM strength_watch_press
             WHERE session_id = ?1 AND src = ?2 AND outcome IN ('applied', 'held')
             ORDER BY no DESC LIMIT 1",
            params![event.session_id, src_of(event)],
            |row| row.get(0),
        )
        .optional()?;
    Ok(stored.unwrap_or(link_last))
}

/// Where `event` stands. A press is the same as a stored one when its install,
/// number, time and meaning match; a different press under a used number is a
/// new one from a tagged install, whose count went back. A number past the
/// next is taken only when the watch says it holds nothing older, and the
/// numbers between are recorded as lost.
pub(crate) fn judge(conn: &Connection, event: &WatchEvent, link_last: u32) -> SqlResult<Turn> {
    let last = last_taken(conn, event, link_last)?;
    let stored: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM strength_watch_press
                        WHERE session_id = ?1 AND src = ?2 AND seq = ?3 AND at = ?4
                          AND meaning = ?5)",
        params![
            event.session_id,
            src_of(event),
            event.seq,
            event.at,
            event.meaning.word()
        ],
        |row| row.get(0),
    )?;
    if stored {
        return Ok(Turn::Repeat {
            ack: event.seq.max(last),
        });
    }
    let next = last.saturating_add(1);
    if event.seq == next {
        return Ok(Turn::Take { gap: None });
    }
    if event.src.is_none() {
        return Ok(if event.seq < next {
            Turn::Used { ack: last }
        } else {
            Turn::Wait { ack: last }
        });
    }
    if event.seq < next {
        return Ok(Turn::Take { gap: None });
    }
    Ok(match event.oldest {
        Some(oldest) if oldest > next && event.seq == oldest => Turn::Take {
            gap: Some((next, oldest - 1)),
        },
        _ => Turn::Wait { ack: last },
    })
}

/// Store a press as it came, with what became of it.
pub(crate) fn store(
    conn: &Connection,
    event: &WatchEvent,
    text: &str,
    outcome: Outcome,
    now: i64,
) -> SqlResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO strength_watch_press
             (session_id, src, seq, at, meaning, activity, message, outcome, received_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            event.session_id,
            src_of(event),
            event.seq,
            event.at,
            event.meaning.word(),
            event.activity,
            text,
            outcome.word(),
            now
        ],
    )?;
    Ok(())
}

/// Record that the numbers `from` to `to` of the install that made `event`
/// are gone: the watch let them go and the phone never stored them.
pub(crate) fn store_gap(
    conn: &Connection,
    event: &WatchEvent,
    (from, to): (u32, u32),
    now: i64,
) -> SqlResult<()> {
    log::warn!(
        "[watch] Presses {from} to {to} of {} were let go by the watch and never stored",
        event.session_id
    );
    conn.execute(
        "INSERT OR IGNORE INTO strength_watch_press
             (session_id, src, seq, at, meaning, activity, message, outcome, received_at)
         VALUES (?1, ?2, ?3, ?4, 'gap', ?5, ?6, 'lost', ?4)",
        params![
            event.session_id,
            src_of(event),
            from,
            now,
            event.activity,
            serde_json::json!({ "from": from, "to": to }).to_string(),
        ],
    )?;
    Ok(())
}

/// Let go of what no watch can still need at `now`: a discarded lift kept past
/// its wait, with its presses and link, every link but the live lift's whose
/// lift is gone or over past the wait, and the presses of a lift that is gone.
pub(crate) fn forget_settled(conn: &Connection, live: Option<&str>, now: i64) -> SqlResult<()> {
    let cutoff = now - KEEP_FOR_WATCH_SECS;
    let expired: Vec<String> = conn
        .prepare(
            "SELECT id FROM strength_sessions
             WHERE kind = 'dropped'
               AND COALESCE(last_used_at, ended_at, started_at, created_at) < ?1",
        )?
        .query_map([cutoff], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    for id in &expired {
        for table in crate::persistence::strength_sessions::SESSION_TABLES[1..].iter() {
            conn.execute(&format!("DELETE FROM {table} WHERE session_id = ?1"), [id])?;
        }
        conn.execute("DELETE FROM strength_sessions WHERE id = ?1", [id])?;
    }
    conn.execute(
        "DELETE FROM strength_watch_link
         WHERE session_id IS NOT ?1
           AND NOT EXISTS (SELECT 1 FROM strength_sessions s
                           WHERE s.id = strength_watch_link.session_id
                             AND s.kind IN ('live', 'finished', 'dropped')
                             AND COALESCE(s.last_used_at, s.ended_at, s.started_at, s.created_at)
                                 >= ?2)",
        params![live, cutoff],
    )?;
    // Loose laps wait under no session until a lift takes them, so a lift's going never takes them.
    conn.execute(
        "DELETE FROM strength_watch_press
         WHERE NOT (meaning = 'loose' AND session_id = '')
           AND NOT EXISTS (SELECT 1 FROM strength_sessions s
                           WHERE s.id = strength_watch_press.session_id)",
        [],
    )?;
    conn.execute(
        "DELETE FROM strength_watch_press
         WHERE meaning = 'loose' AND session_id = '' AND received_at < ?1",
        [cutoff],
    )?;
    Ok(())
}

/// Keep the laps a watch pressed with no plan, each under no lift until one
/// takes it. A lap already stored for that activity, placed or not, is not
/// stored again, so a resend after a lost answer places nothing twice.
pub(crate) fn store_loose(
    conn: &Connection,
    activity: i64,
    laps: &[i64],
    now: i64,
) -> SqlResult<()> {
    for (index, at) in laps.iter().enumerate() {
        conn.execute(
            "INSERT INTO strength_watch_press
                 (session_id, src, seq, at, meaning, activity, message, outcome, received_at)
             SELECT '', '', ?1, ?2, 'loose', ?3, '', 'held', ?4
             WHERE NOT EXISTS (SELECT 1 FROM strength_watch_press
                               WHERE meaning = 'loose' AND activity = ?3 AND at = ?2)",
            params![index as u32 + 1, at, activity, now],
        )?;
    }
    Ok(())
}

/// The loose laps no lift has taken that were pressed in an activity begun at
/// or before `began`, within a day of it, oldest first.
pub(crate) fn unplaced_loose(conn: &Connection, began: i64) -> SqlResult<Vec<i64>> {
    conn.prepare(
        "SELECT at FROM strength_watch_press
         WHERE meaning = 'loose' AND session_id = ''
           AND activity <= ?1 AND activity > ?1 - 86400
         ORDER BY at",
    )?
    .query_map([began], |row| row.get(0))?
    .collect()
}

/// Give the loose laps pressed at `laps` to the lift `session_id`, so they are
/// placed once and go with the lift.
pub(crate) fn take_loose(conn: &Connection, session_id: &str, laps: &[i64]) -> SqlResult<()> {
    for at in laps {
        conn.execute(
            "UPDATE strength_watch_press SET session_id = ?1, outcome = 'applied'
             WHERE meaning = 'loose' AND session_id = '' AND at = ?2",
            params![session_id, at],
        )?;
    }
    Ok(())
}
