//! What a linked computer's write replaced, and putting it back.
//!
//! Every write a linked computer makes decides, as part of its answer, whether
//! the phone can take it back: it hands over the earlier state the engine needs,
//! or says why there is none. The log row keeps that decision beside the line
//! the athlete reads, and [`PersistentEngine::put_back_remote_write`] is the one
//! function that takes a row back.
//!
//! The earlier state is kept for the writes that overwrite or drop text the
//! athlete typed and that nothing else on the phone holds a copy of: an
//! activity's edits, its labels, a label renamed or removed across the library,
//! a section's or a route's name, and a section name taken away. Every other
//! write is not kept.
//!
//! A put back refuses when the item no longer stands as the write left it, so
//! a later edit is never overwritten, and a row is put back once.

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::persistence::PersistentEngine;
use crate::persistence::activity_edits::ActivityEdit;
use crate::persistence::activity_labels::LabelsBefore;
use crate::persistence::sections::named::NameChange;

/// The most bytes of earlier state one log row keeps. A write whose earlier
/// state is larger is logged as not kept, so a bulk change over thousands of
/// activities cannot grow the log past a few megabytes.
pub const MAX_UNDO_BYTES: usize = 64 * 1024;

/// Why a write keeps no earlier state, when it is the kind the phone does not
/// keep one for.
pub const NOT_KEPT: &str = "the phone keeps no earlier state for this change";
/// Why a write keeps no earlier state, when its earlier state passed
/// [`MAX_UNDO_BYTES`].
pub const TOO_LARGE: &str = "the earlier state was too large to keep";

/// Whether a write can be put back: the earlier state it replaced, or why
/// there is none. Every write answers one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Undo {
    Earlier(Earlier),
    Irreversible(String),
}

impl Undo {
    /// A write the phone keeps no earlier state for.
    pub fn not_kept() -> Self {
        Self::Irreversible(NOT_KEPT.to_owned())
    }
}

/// The state a write replaced, enough to put it back and to tell whether the
/// item has changed since.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Earlier {
    /// The labels of every activity the write changed.
    Labels { activities: Vec<LabelsBefore> },
    /// One activity's edits, before and after.
    ActivityEdit {
        activity_id: String,
        before: ActivityEdit,
        after: ActivityEdit,
    },
    /// What a rename did to the names of the section the row names.
    SectionName { change: NameChange },
    /// The name the athlete typed for the route the row names, none for its
    /// number, before and after.
    RouteName {
        before: Option<String>,
        after: Option<String>,
    },
    /// A section name taken away, as it was stored.
    RemovedName { change: NameChange },
}

impl Earlier {
    /// The channel a screen re-reads once this is put back.
    pub fn moved(&self) -> &'static str {
        match self {
            Self::Labels { .. } | Self::ActivityEdit { .. } => "activities",
            Self::SectionName { .. } | Self::RemovedName { .. } => "sections",
            Self::RouteName { .. } => "groups",
        }
    }
}

/// The text a log row stores for a write's undo: the earlier state, or why it
/// cannot be put back, [`TOO_LARGE`] when the state passes [`MAX_UNDO_BYTES`].
pub fn stored(undo: &Undo) -> String {
    let text = serde_json::to_string(undo).unwrap_or_default();
    if text.len() <= MAX_UNDO_BYTES {
        return text;
    }
    serde_json::to_string(&Undo::Irreversible(TOO_LARGE.to_owned())).unwrap_or_default()
}

/// Why a log row was not put back.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPutBackRefusal")]
pub enum PutBackRefusal {
    /// The log holds no such row: it was trimmed, or its device removed.
    Gone,
    /// The write kept no earlier state.
    NotKept,
    /// The row was put back already.
    AlreadyPutBack,
    /// The item has changed since the write, so putting it back would
    /// overwrite a later edit.
    ChangedSince,
}

/// What a put back did.
#[derive(Debug, Clone, PartialEq, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPutBack")]
pub struct PutBack {
    /// Why nothing was put back, none when it was.
    pub refused: Option<PutBackRefusal>,
    /// The channel a screen re-reads, empty when nothing was put back.
    pub moved: String,
}

impl PutBack {
    fn refused(reason: PutBackRefusal) -> Self {
        Self {
            refused: Some(reason),
            moved: String::new(),
        }
    }
}

/// Whether a stored undo can be put back: the earlier state, or none.
pub fn earlier_of(stored: Option<&str>) -> Option<Earlier> {
    match serde_json::from_str::<Undo>(stored?).ok()? {
        Undo::Earlier(earlier) => Some(earlier),
        Undo::Irreversible(_) => None,
    }
}

/// The name the athlete typed for a route, none while it shows its number.
pub fn route_name(conn: &Connection, route_id: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT custom_name FROM route_names WHERE route_id = ?1",
        [route_id],
        |row| row.get(0),
    )
    .optional()
    .map(Option::flatten)
}

/// Whether `query`, asked of `id`, finds a row.
fn holds(conn: &Connection, query: &str, id: &str) -> Result<bool, String> {
    conn.query_row(query, [id], |_| Ok(()))
        .optional()
        .map(|found| found.is_some())
        .map_err(|e| e.to_string())
}

impl PersistentEngine {
    /// Put back what the logged write `row_id` replaced, and mark the row put
    /// back at `now`. Refuses, changing nothing, when the row is gone, kept no
    /// earlier state, was put back already, or its item has changed since.
    pub fn put_back_remote_write(&mut self, row_id: i64, now: i64) -> Result<PutBack, String> {
        let row = self
            .db
            .query_row(
                "SELECT target_id, undo, put_back_at FROM remote_writes WHERE id = ?1",
                [row_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<i64>>(2)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some((target_id, undo, put_back_at)) = row else {
            return Ok(PutBack::refused(PutBackRefusal::Gone));
        };
        if put_back_at.is_some() {
            return Ok(PutBack::refused(PutBackRefusal::AlreadyPutBack));
        }
        let Some(earlier) = earlier_of(undo.as_deref()) else {
            return Ok(PutBack::refused(PutBackRefusal::NotKept));
        };
        if !self.put_back(&earlier, &target_id)? {
            return Ok(PutBack::refused(PutBackRefusal::ChangedSince));
        }
        self.db
            .execute(
                "UPDATE remote_writes SET put_back_at = ?2 WHERE id = ?1",
                params![row_id, now],
            )
            .map_err(|e| e.to_string())?;
        Ok(PutBack {
            refused: None,
            moved: earlier.moved().to_owned(),
        })
    }

    /// Put `earlier` back over the item `target_id` names. Answers false,
    /// changing nothing, when the item no longer stands as the write left it.
    fn put_back(&mut self, earlier: &Earlier, target_id: &str) -> Result<bool, String> {
        match earlier {
            Earlier::Labels { activities } => self.put_back_labels(activities),
            Earlier::ActivityEdit {
                activity_id,
                before,
                after,
            } => {
                let held = crate::persistence::activity_edits::of(&self.db, activity_id)
                    .map_err(|e| e.to_string())?;
                if held.edited != *after {
                    return Ok(false);
                }
                self.set_activity_edit(activity_id, before)?;
                Ok(true)
            }
            Earlier::SectionName { change } => self.put_back_name_change(Some(target_id), change),
            Earlier::RouteName { before, after } => {
                if !holds(
                    &self.db,
                    "SELECT 1 FROM route_groups WHERE id = ?1",
                    target_id,
                )? || route_name(&self.db, target_id).map_err(|e| e.to_string())? != *after
                {
                    return Ok(false);
                }
                match self.set_route_name(target_id, before.as_deref()) {
                    Ok(()) => Ok(true),
                    Err(crate::persistence::RouteNameError::Taken(_))
                    | Err(crate::persistence::RouteNameError::NotFound(_)) => Ok(false),
                    Err(crate::persistence::RouteNameError::Failed(error)) => Err(error),
                }
            }
            Earlier::RemovedName { change } => self.put_back_name_change(None, change),
        }
    }
}
