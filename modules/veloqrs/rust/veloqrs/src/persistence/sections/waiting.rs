//! What a section's line is waiting on, kept in `section_waiting`.
//!
//! Two sources say it. A detect's fold reports the redraws a pin held back
//! (`IncrementalResult::held`), and the identity registry's debounce counts
//! the re-cuts and removals it has not yet applied. Both are written in the
//! transaction that writes the catalogue they describe, and the section page
//! reads the rows, so nothing decodes the registry on a screen read.
//!
//! A held row stands for a pinned section only: the fold's report is read
//! against the pins the run started with, and a row whose pin has gone is
//! cleared on the next write. A pending row is replaced on every catalogue
//! write, since the registry blob written beside it holds the whole debounce.

use std::collections::{BTreeMap, HashSet};

use rusqlite::{Connection, Result as SqlResult, params};
use tracematch::GpsPoint;

/// A move of an end shorter than this is no move: the identity layer's own
/// same-corridor tolerance, so an end the debounce reads as the same ground
/// is not named as moving.
const END_MOVE_M: f64 = tracematch::sections::GROUND_TOL_M;

/// What a section's row says it is waiting on.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum WaitingKind {
    /// The detector would draw this pinned section's line differently.
    HeldRedraw,
    /// The detector would draw a new section on ground this pin claims.
    HeldGround,
    /// A material re-cut the debounce is counting.
    PendingRecut,
    /// A removal the debounce is counting.
    PendingRemoval,
}

impl WaitingKind {
    const ALL: [WaitingKind; 4] = [
        Self::HeldRedraw,
        Self::HeldGround,
        Self::PendingRecut,
        Self::PendingRemoval,
    ];

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::HeldRedraw => "held_redraw",
            Self::HeldGround => "held_ground",
            Self::PendingRecut => "pending_recut",
            Self::PendingRemoval => "pending_removal",
        }
    }

    fn parse(kind: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.as_str() == kind)
    }

    fn is_held(self) -> bool {
        matches!(self, Self::HeldRedraw | Self::HeldGround)
    }
}

/// One row of `section_waiting`, as a write states it.
#[derive(Clone, Debug, PartialEq)]
pub struct Waiting {
    pub section_id: String,
    pub kind: WaitingKind,
    /// The length the line would take, in metres. `None` for a removal.
    pub length_m: Option<f64>,
    /// How far the start and the end would move, in metres, read along the
    /// line as it stands. `None` for a removal.
    pub moves_m: Option<(f64, f64)>,
    /// The confirmations counted and the count at which the change applies.
    /// `None` for a held row, which no count releases.
    pub confirmations: Option<(u32, u32)>,
}

/// How far each end of `held` would move to become `next`, read in the
/// orientation that moves them least, as `(start, end)` of `held`.
fn end_moves(held: &[GpsPoint], next: &[GpsPoint]) -> Option<(f64, f64)> {
    let (a0, a1) = (held.first()?, held.last()?);
    let (b0, b1) = (next.first()?, next.last()?);
    let d = tracematch::geo_utils::haversine_distance;
    let same = (d(a0, b0), d(a1, b1));
    let turned = (d(a0, b1), d(a1, b0));
    Some(if same.0.max(same.1) <= turned.0.max(turned.1) {
        same
    } else {
        turned
    })
}

/// The held rows of one fold: each redraw or new cut the fold withheld for a
/// section in `pinned`. A section the fold withheld several cuts for keeps
/// the longest of each kind.
pub(crate) fn held_rows(
    held: &[tracematch::SectionGeometryChange],
    pinned: &HashSet<String>,
) -> Vec<Waiting> {
    let mut rows: BTreeMap<(String, WaitingKind), Waiting> = BTreeMap::new();
    for change in held {
        if !pinned.contains(&change.previous.id) {
            continue;
        }
        let kind = if change.withheld_ground {
            WaitingKind::HeldGround
        } else {
            WaitingKind::HeldRedraw
        };
        let length = tracematch::matching::calculate_route_distance(&change.current.polyline);
        let row = Waiting {
            section_id: change.previous.id.clone(),
            kind,
            length_m: Some(length),
            moves_m: end_moves(&change.previous.polyline, &change.current.polyline),
            confirmations: None,
        };
        let key = (row.section_id.clone(), kind);
        if rows
            .get(&key)
            .is_none_or(|kept| kept.length_m.unwrap_or(0.0) < length)
        {
            rows.insert(key, row);
        }
    }
    rows.into_values().collect()
}

/// The pending rows of one visible section: what its debounce counts, with
/// `held` its line as it stands.
pub(crate) fn pending_rows(
    section_id: &str,
    held: &[GpsPoint],
    count: &tracematch::PendingCount<'_>,
) -> Vec<Waiting> {
    let mut rows = Vec::new();
    if let Some(target) = count.target.filter(|_| count.recut > 0) {
        rows.push(Waiting {
            section_id: section_id.to_string(),
            kind: WaitingKind::PendingRecut,
            length_m: Some(tracematch::matching::calculate_route_distance(target)),
            moves_m: end_moves(held, target),
            confirmations: Some((u32::from(count.recut), u32::from(count.needed))),
        });
    }
    if count.removal > 0 {
        rows.push(Waiting {
            section_id: section_id.to_string(),
            kind: WaitingKind::PendingRemoval,
            length_m: None,
            moves_m: None,
            confirmations: Some((u32::from(count.removal), u32::from(count.needed))),
        });
    }
    rows
}

type Stored = (
    Option<f64>,
    Option<f64>,
    Option<f64>,
    Option<i64>,
    Option<i64>,
);

fn stored_of(row: &Waiting) -> Stored {
    (
        row.length_m,
        row.moves_m.map(|m| m.0),
        row.moves_m.map(|m| m.1),
        row.confirmations.map(|c| i64::from(c.0)),
        row.confirmations.map(|c| i64::from(c.1)),
    )
}

/// Write the rows on `tx`, the catalogue's transaction. `pending` replaces
/// every pending row. `held` replaces every held row when the write follows a
/// fold, and `None` keeps the held rows a fold before it wrote. Either way a
/// held row whose section is no longer pinned goes, and so does every row
/// whose section has left the catalogue. A row that stays as it was is not
/// written, so it keeps the second it was first seen and marks no change.
pub(crate) fn write_on(
    tx: &Connection,
    pending: &[Waiting],
    held: Option<&[Waiting]>,
) -> SqlResult<()> {
    let mut wanted: BTreeMap<(String, WaitingKind), &Waiting> = pending
        .iter()
        .chain(held.unwrap_or(&[]))
        .map(|row| ((row.section_id.clone(), row.kind), row))
        .collect();
    let replaced = |kind: WaitingKind| !kind.is_held() || held.is_some();

    let stored: Vec<(String, WaitingKind, Stored)> = {
        let mut stmt = tx.prepare_cached(
            "SELECT section_id, kind, length_m, start_move_m, end_move_m, confirmations, needed
             FROM section_waiting",
        )?;
        stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                (r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?),
            ))
        })?
        .filter_map(|row| match row {
            Ok((id, kind, values)) => WaitingKind::parse(&kind).map(|k| Ok((id, k, values))),
            Err(e) => Some(Err(e)),
        })
        .collect::<SqlResult<_>>()?
    };
    for (section_id, kind, values) in stored {
        if !replaced(kind) {
            continue;
        }
        match wanted.get(&(section_id.clone(), kind)) {
            Some(row) if stored_of(row) == values => {
                wanted.remove(&(section_id, kind));
            }
            Some(_) => {}
            None => {
                tx.execute(
                    "DELETE FROM section_waiting WHERE section_id = ? AND kind = ?",
                    params![section_id, kind.as_str()],
                )?;
            }
        }
    }
    for row in wanted.into_values() {
        let (length, start, end, confirmations, needed) = stored_of(row);
        tx.execute(
            "INSERT INTO section_waiting
                 (section_id, kind, length_m, start_move_m, end_move_m, confirmations, needed,
                  first_seen_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, CAST(strftime('%s', 'now') AS INTEGER))
             ON CONFLICT(section_id, kind) DO UPDATE SET
                 length_m = excluded.length_m,
                 start_move_m = excluded.start_move_m,
                 end_move_m = excluded.end_move_m,
                 confirmations = excluded.confirmations,
                 needed = excluded.needed",
            params![
                row.section_id,
                row.kind.as_str(),
                length,
                start,
                end,
                confirmations,
                needed
            ],
        )?;
    }
    tx.execute(
        "DELETE FROM section_waiting
         WHERE kind IN ('held_redraw', 'held_ground')
           AND section_id NOT IN (SELECT section_id FROM section_pins)",
        [],
    )?;
    tx.execute(
        "DELETE FROM section_waiting WHERE section_id NOT IN (SELECT id FROM sections)",
        [],
    )?;
    Ok(())
}

/// Drop the held rows of a section whose pin the athlete let go: nothing
/// holds its line back any more.
pub(crate) fn clear_held(conn: &Connection, section_id: &str) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM section_waiting
         WHERE section_id = ? AND kind IN ('held_redraw', 'held_ground')",
        params![section_id],
    )?;
    Ok(())
}

/// Which end of the line a change moves, from how far each would go.
fn moved_ends(start: Option<f64>, end: Option<f64>) -> Option<&'static str> {
    let start = start.is_some_and(|m| m >= END_MOVE_M);
    let end = end.is_some_and(|m| m >= END_MOVE_M);
    match (start, end) {
        (true, true) => Some("both"),
        (true, false) => Some("start"),
        (false, true) => Some("end"),
        (false, false) => None,
    }
}

/// What `section_id` is waiting on, the held rows first.
pub(crate) fn read(conn: &Connection, section_id: &str) -> Vec<crate::FfiSectionWaiting> {
    let rows = conn
        .prepare_cached(
            "SELECT w.kind, w.length_m, s.distance_meters, w.start_move_m, w.end_move_m,
                    w.confirmations, w.needed, w.first_seen_at
             FROM section_waiting w JOIN sections s ON s.id = w.section_id
             WHERE w.section_id = ?",
        )
        .and_then(|mut stmt| {
            stmt.query_map(params![section_id], |r| {
                let kind: String = r.get(0)?;
                Ok(WaitingKind::parse(&kind).map(|kind| {
                    let start: Option<f64> = r.get(3).ok().flatten();
                    let end: Option<f64> = r.get(4).ok().flatten();
                    let at: i64 = r.get(7).unwrap_or(0);
                    (
                        kind,
                        crate::FfiSectionWaiting {
                            kind: kind.as_str().to_string(),
                            length_meters: r.get(1).ok().flatten(),
                            current_length_meters: r.get(2).unwrap_or(0.0),
                            ends: moved_ends(start, end).map(str::to_string),
                            confirmations: r
                                .get::<_, Option<i64>>(5)
                                .ok()
                                .flatten()
                                .and_then(|n| u32::try_from(n).ok()),
                            needed: r
                                .get::<_, Option<i64>>(6)
                                .ok()
                                .flatten()
                                .and_then(|n| u32::try_from(n).ok()),
                            first_seen_at: at as f64,
                        },
                    )
                }))
            })?
            .collect::<SqlResult<Vec<_>>>()
        });
    match rows {
        Ok(rows) => {
            let mut rows: Vec<_> = rows.into_iter().flatten().collect();
            rows.sort_by_key(|(kind, _)| *kind);
            rows.into_iter().map(|(_, row)| row).collect()
        }
        Err(e) => {
            log::warn!("veloqrs: [section_waiting] read failed for {section_id}: {e}");
            Vec::new()
        }
    }
}
