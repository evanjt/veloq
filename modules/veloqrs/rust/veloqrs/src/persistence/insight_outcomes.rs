//! Which insights the list showed or left out, kept for the full log.
//!
//! The one writer of `insight_outcomes`.

use rusqlite::{Connection, Result as SqlResult, params};

use super::insights::rank::Ranked;
use crate::FfiInsightCandidate;

/// The most outcomes kept.
/// Unit: count.
pub(crate) const KEPT_OUTCOMES: i64 = 200;

/// One card's outcome as a row holds it, without the time and the score.
type Outcome = (
    String,         // category
    String,         // message key
    String,         // arguments, as JSON
    Option<String>, // section
    Option<String>, // route
    Option<String>, // sport
    bool,           // kept
    Option<String>, // reason
);

fn outcome_of(card: &FfiInsightCandidate, reason: Option<&str>) -> Outcome {
    (
        card.category.clone(),
        card.key.clone(),
        serde_json::to_string(&card.args).unwrap_or_else(|_| "[]".to_string()),
        card.section_id.clone(),
        card.route_id.clone(),
        card.sport_type.clone(),
        reason.is_none(),
        reason.map(str::to_owned),
    )
}

/// The batch stored last, sorted so two reads of one list compare equal.
fn last_batch(conn: &Connection) -> SqlResult<Vec<Outcome>> {
    let mut rows: Vec<Outcome> = conn
        .prepare_cached(
            "SELECT category, message_key, args, section_id, route_id, sport_type, kept, reason
             FROM insight_outcomes
             WHERE batch = (SELECT MAX(batch) FROM insight_outcomes)",
        )?
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
                row.get(6)?,
                row.get(7)?,
            ))
        })?
        .collect::<SqlResult<_>>()?;
    rows.sort();
    Ok(rows)
}

/// Store the outcome of `ranked`, every card shown and every card left out,
/// unless it is the one stored last. Returns whether a batch was stored. Call
/// it where the engine writes, never from the read that builds the list.
pub(crate) fn record(
    conn: &Connection,
    run_key: Option<&str>,
    ranked: &Ranked,
) -> SqlResult<bool> {
    let mut batch: Vec<(Outcome, Option<f64>)> = ranked
        .cards
        .iter()
        .enumerate()
        .map(|(i, card)| (outcome_of(card, None), ranked.scores.get(i).map(|s| s.total)))
        .collect();
    batch.extend(ranked.dropped.iter().map(|d| {
        (
            outcome_of(&d.candidate, Some(&d.reason)),
            d.score.as_ref().map(|s| s.total),
        )
    }));
    if batch.is_empty() {
        return Ok(false);
    }
    let mut fingerprint: Vec<Outcome> = batch.iter().map(|(o, _)| o.clone()).collect();
    fingerprint.sort();
    if fingerprint == last_batch(conn)? {
        return Ok(false);
    }
    let number: i64 = conn.query_row(
        "SELECT COALESCE(MAX(batch), 0) + 1 FROM insight_outcomes",
        [],
        |row| row.get(0),
    )?;
    let mut insert = conn.prepare_cached(
        "INSERT INTO insight_outcomes (batch, at_ms, run_key, category, message_key, args,
                                       section_id, route_id, sport_type, kept, reason, score)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
    )?;
    let at = super::attempts::now_ms();
    for ((category, key, args, section, route, sport, kept, reason), score) in batch {
        insert.execute(params![
            number, at, run_key, category, key, args, section, route, sport, kept, reason, score
        ])?;
    }
    conn.execute(
        "DELETE FROM insight_outcomes
         WHERE id <= (SELECT MAX(id) FROM insight_outcomes) - ?1
           AND id NOT IN (SELECT id FROM insight_outcomes ORDER BY id DESC LIMIT ?1)",
        [KEPT_OUTCOMES],
    )?;
    Ok(true)
}

/// Store what one insights read decided, as the batch after it. The read stays
/// a read: the engine's write site calls this with the data it returned.
pub(crate) fn record_read(
    conn: &Connection,
    run_key: Option<&str>,
    data: &crate::FfiInsightsData,
) -> SqlResult<bool> {
    record(
        conn,
        run_key,
        &Ranked {
            cards: data.candidates.clone(),
            scores: data.scores.clone(),
            dropped: data.dropped.clone(),
        },
    )
}

/// One outcome a record backup carries.
pub(crate) struct Placed {
    pub at_ms: i64,
    pub category: String,
    pub message_key: String,
    pub args: String,
    pub section_id: Option<String>,
    pub route_id: Option<String>,
    pub sport_type: Option<String>,
    pub kept: bool,
    pub reason: Option<String>,
    pub score: Option<f64>,
}

/// Place an outcome a backup carried, once however often the backup is
/// restored. It joins the batch this library holds for its time, else starts
/// one, and carries no run: the run was the backed-up library's.
pub(crate) fn place(conn: &Connection, row: &Placed) -> SqlResult<()> {
    let held: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM insight_outcomes
         WHERE at_ms = ?1 AND category = ?2 AND message_key = ?3 AND args = ?4
           AND section_id IS ?5 AND route_id IS ?6 AND sport_type IS ?7 AND kept = ?8
           AND reason IS ?9)",
        params![
            row.at_ms,
            row.category,
            row.message_key,
            row.args,
            row.section_id,
            row.route_id,
            row.sport_type,
            row.kept,
            row.reason
        ],
        |r| r.get(0),
    )?;
    if held {
        return Ok(());
    }
    conn.execute(
        "INSERT INTO insight_outcomes (batch, at_ms, category, message_key, args, section_id,
                                       route_id, sport_type, kept, reason, score)
         VALUES (COALESCE((SELECT MIN(batch) FROM insight_outcomes WHERE at_ms = ?1),
                          (SELECT COALESCE(MAX(batch), 0) + 1 FROM insight_outcomes)),
                 ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            row.at_ms,
            row.category,
            row.message_key,
            row.args,
            row.section_id,
            row.route_id,
            row.sport_type,
            row.kept,
            row.reason,
            row.score
        ],
    )?;
    Ok(())
}

#[cfg(test)]
#[path = "tests/insight_outcomes.rs"]
mod tests;
