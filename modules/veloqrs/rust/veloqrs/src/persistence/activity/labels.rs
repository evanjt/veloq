//! The labels the athlete puts on activities.
//!
//! The one owner of the fact "this activity carries this label". A label is
//! the athlete's own word, kept in `activity_labels` beside the activity
//! rather than on its body, so a sync that writes the body again leaves it,
//! and kept past the activity's removal so a sync that stores the activity
//! again finds it. Nothing here is sent to a source, and a source's own tags
//! are never read into this table.
//!
//! A label is held under its folded key, so "Gravel" and " gravel " are one
//! label. The library holds one spelling per key: a label added takes the
//! spelling already held, and a rename re-spells every row.
//!
//! Every write passes its text through [`checked`] and changes every activity
//! it names or none.

use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, params};

/// The longest a label may be, in characters after its spaces are settled.
pub const MAX_LABEL_CHARS: usize = 40;
/// The most labels one activity may carry.
pub const MAX_LABELS_PER_ACTIVITY: usize = 20;

/// A label as it is stored: the text the athlete typed with its spaces
/// settled, and the key it is held under.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Checked {
    pub text: String,
    pub key: String,
}

/// What one label in a change did: the spelling the library holds for it,
/// whether it was added or removed, and the activities it changed, which an
/// undo reverses exactly.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiLabelChange")]
pub struct LabelChange {
    pub label: String,
    pub added: bool,
    /// The activities that gained or lost the label. One that already stood
    /// as asked is not here.
    pub activity_ids: Vec<String>,
}

/// One label of the library and how many activities carry it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiLibraryLabel")]
pub struct LibraryLabel {
    pub label: String,
    /// Unit: count.
    pub activity_count: u32,
}

/// The label as it is stored: trimmed, each run of spaces inside it made one
/// space, 1 to [`MAX_LABEL_CHARS`] characters and no control character. The
/// key is its lowercase. A refusal is a sentence the caller shows.
pub fn checked(text: &str) -> Result<Checked, String> {
    let text = settled(text);
    if text.is_empty() {
        return Err("a label needs at least one character".to_owned());
    }
    if text.chars().count() > MAX_LABEL_CHARS {
        return Err(format!("a label is at most {MAX_LABEL_CHARS} characters"));
    }
    if text.chars().any(char::is_control) {
        return Err("a label cannot hold a control character".to_owned());
    }
    let key = key_of(&text);
    Ok(Checked { text, key })
}

/// The text with its spaces settled: trimmed, each run made one space.
fn settled(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The key a label is held under, for text that may not be a valid label: a
/// filter naming one that is out of bounds matches nothing rather than
/// failing.
pub fn key_of(text: &str) -> String {
    settled(text).to_lowercase()
}

/// The labels of one activity, as the library spells them, in the order they
/// were added.
pub fn of(conn: &Connection, activity_id: &str) -> rusqlite::Result<Vec<String>> {
    conn.prepare_cached(
        "SELECT label FROM activity_labels WHERE activity_id = ?1
         ORDER BY added_at, rowid",
    )?
    .query_map([activity_id], |row| row.get(0))?
    .collect()
}

/// Every label of the library with how many activities carry it, the most
/// used first, then by key.
pub fn library_labels(conn: &Connection) -> rusqlite::Result<Vec<LibraryLabel>> {
    conn.prepare_cached(
        "SELECT MIN(label), COUNT(*) FROM activity_labels
         GROUP BY label_key ORDER BY COUNT(*) DESC, label_key",
    )?
    .query_map([], |row| {
        Ok(LibraryLabel {
            label: row.get(0)?,
            activity_count: row.get(1)?,
        })
    })?
    .collect()
}

/// The spelling the library holds for a key, if any activity carries it.
fn held_spelling(conn: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    conn.prepare_cached("SELECT label FROM activity_labels WHERE label_key = ?1 LIMIT 1")?
        .query_row([key], |row| row.get(0))
        .optional()
}

/// The activities that carry a key, in order.
fn carrying(conn: &Connection, key: &str) -> rusqlite::Result<Vec<String>> {
    conn.prepare_cached(
        "SELECT activity_id FROM activity_labels WHERE label_key = ?1 ORDER BY activity_id",
    )?
    .query_map([key], |row| row.get(0))?
    .collect()
}

/// Whether the library holds the activity, tracked or not.
fn holds_activity(conn: &Connection, activity_id: &str) -> rusqlite::Result<bool> {
    conn.prepare_cached(
        "SELECT EXISTS(SELECT 1 FROM activity_metrics WHERE activity_id = ?1)
             OR EXISTS(SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
    )?
    .query_row([activity_id], |row| row.get(0))
}

/// The texts checked and folded, one per key, in the order given.
fn checked_all(texts: &[String]) -> Result<Vec<Checked>, String> {
    let mut seen = HashSet::new();
    let mut labels = Vec::new();
    for text in texts {
        let label = checked(text)?;
        if seen.insert(label.key.clone()) {
            labels.push(label);
        }
    }
    Ok(labels)
}

/// What a write answers: a refusal the athlete reads, checked before anything
/// is written, or what it did.
type Outcome<T> = rusqlite::Result<Result<T, String>>;

/// Run `work` in one write transaction, so it changes everything or nothing.
/// A refusal comes before the first write, so the transaction it ends holds
/// none.
fn in_write_txn<T>(
    conn: &Connection,
    work: impl FnOnce(&Connection) -> Outcome<T>,
) -> Result<T, String> {
    crate::persistence::climb_bests::in_connection_write_txn(conn, work)
        .map_err(|error| error.to_string())?
}

/// The keys one activity carries.
fn keys_of(conn: &Connection, activity_id: &str) -> rusqlite::Result<HashSet<String>> {
    conn.prepare_cached("SELECT label_key FROM activity_labels WHERE activity_id = ?1")?
        .query_map([activity_id], |row| row.get(0))?
        .collect()
}

/// Add and remove labels on activities, as one change.
fn set_labels(
    conn: &Connection,
    activity_ids: &[String],
    add: &[String],
    remove: &[String],
    now: i64,
) -> Outcome<Vec<LabelChange>> {
    let (add, remove) = match (checked_all(add), checked_all(remove)) {
        (Ok(add), Ok(remove)) => (add, remove),
        (Err(reason), _) | (_, Err(reason)) => return Ok(Err(reason)),
    };
    if let Some(both) = add
        .iter()
        .find(|label| remove.iter().any(|r| r.key == label.key))
    {
        return Ok(Err(format!(
            "\"{}\" cannot be added and removed in one change",
            both.text
        )));
    }
    let mut seen = HashSet::new();
    let ids: Vec<&String> = activity_ids
        .iter()
        .filter(|id| seen.insert(id.as_str()))
        .collect();
    for id in &ids {
        if !holds_activity(conn, id)? {
            return Ok(Err(format!("the library holds no activity {id}")));
        }
        let held = keys_of(conn, id)?;
        let kept = held
            .iter()
            .filter(|key| !remove.iter().any(|r| &r.key == *key))
            .count();
        let gained = add
            .iter()
            .filter(|label| !held.contains(&label.key))
            .count();
        if gained > 0 && kept + gained > MAX_LABELS_PER_ACTIVITY {
            return Ok(Err(format!(
                "an activity carries at most {MAX_LABELS_PER_ACTIVITY} labels"
            )));
        }
    }
    let mut changes = Vec::new();
    for label in &remove {
        let spelling = held_spelling(conn, &label.key)?.unwrap_or_else(|| label.text.clone());
        let mut statement = conn.prepare_cached(
            "DELETE FROM activity_labels WHERE activity_id = ?1 AND label_key = ?2",
        )?;
        let mut changed = Vec::new();
        for id in &ids {
            if statement.execute(params![id, label.key])? > 0 {
                changed.push((*id).clone());
            }
        }
        changes.push(LabelChange {
            label: spelling,
            added: false,
            activity_ids: changed,
        });
    }
    for label in &add {
        let spelling = held_spelling(conn, &label.key)?.unwrap_or_else(|| label.text.clone());
        let mut statement = conn.prepare_cached(
            "INSERT OR IGNORE INTO activity_labels (activity_id, label, label_key, added_at)
             VALUES (?1, ?2, ?3, ?4)",
        )?;
        let mut changed = Vec::new();
        for id in &ids {
            if statement.execute(params![id, spelling, label.key, now])? > 0 {
                changed.push((*id).clone());
            }
        }
        changes.push(LabelChange {
            label: spelling,
            added: true,
            activity_ids: changed,
        });
    }
    Ok(Ok(changes))
}

/// Rename a label, merging it into `to` where an activity carries both.
fn rename(conn: &Connection, from: &str, to: &str) -> Outcome<Vec<String>> {
    let (from, to) = match (checked(from), checked(to)) {
        (Ok(from), Ok(to)) => (from, to),
        (Err(reason), _) | (_, Err(reason)) => return Ok(Err(reason)),
    };
    let changed = carrying(conn, &from.key)?;
    if changed.is_empty() {
        return Ok(Ok(changed));
    }
    // A rename onto another label takes the spelling held for it; one onto its
    // own key is the athlete re-spelling it.
    let spelling = if to.key == from.key {
        to.text
    } else {
        held_spelling(conn, &to.key)?.unwrap_or(to.text)
    };
    if to.key != from.key {
        conn.execute(
            "DELETE FROM activity_labels WHERE label_key = ?1 AND activity_id IN (
                 SELECT activity_id FROM activity_labels WHERE label_key = ?2)",
            params![from.key, to.key],
        )?;
    }
    conn.execute(
        "UPDATE activity_labels SET label = ?3, label_key = ?2
         WHERE label_key IN (?1, ?2)",
        params![from.key, to.key, spelling],
    )?;
    Ok(Ok(changed))
}

/// Take a label off every activity, answering the ones that carried it.
fn remove_everywhere(conn: &Connection, label: &str) -> Outcome<Vec<String>> {
    let label = match checked(label) {
        Ok(label) => label,
        Err(reason) => return Ok(Err(reason)),
    };
    let changed = carrying(conn, &label.key)?;
    conn.execute(
        "DELETE FROM activity_labels WHERE label_key = ?1",
        [&label.key],
    )?;
    Ok(Ok(changed))
}

/// Move the labels of a row that is going onto the row of the same ride that
/// stays, inside the caller's transaction. The staying row keeps its own and
/// gains the rest; a label both carry is kept once, with the earlier date.
/// The union may pass [`MAX_LABELS_PER_ACTIVITY`]: a settle drops none of the
/// athlete's labels, and the bound holds for what the athlete adds next.
pub(crate) fn rehome(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<()> {
    if from == to {
        return Ok(());
    }
    conn.execute(
        "UPDATE activity_labels AS staying SET added_at = going.added_at
         FROM activity_labels AS going
         WHERE staying.activity_id = ?2 AND going.activity_id = ?1
           AND going.label_key = staying.label_key AND going.added_at < staying.added_at",
        params![from, to],
    )?;
    conn.execute(
        "DELETE FROM activity_labels WHERE activity_id = ?1 AND label_key IN (
             SELECT label_key FROM activity_labels WHERE activity_id = ?2)",
        params![from, to],
    )?;
    conn.execute(
        "UPDATE activity_labels SET activity_id = ?2 WHERE activity_id = ?1",
        params![from, to],
    )?;
    Ok(())
}

/// Place a label a record restore carries, in the spelling this library holds
/// for it. A row that fails [`checked`], or would be a label past the bound,
/// is dropped. Answers whether it was placed.
pub(crate) fn place(
    conn: &Connection,
    activity_id: &str,
    text: &str,
    added_at: i64,
) -> rusqlite::Result<bool> {
    let Ok(label) = checked(text) else {
        return Ok(false);
    };
    let held: i64 = conn.query_row(
        "SELECT COUNT(*) FROM activity_labels WHERE activity_id = ?1",
        [activity_id],
        |row| row.get(0),
    )?;
    if usize::try_from(held).is_ok_and(|held| held >= MAX_LABELS_PER_ACTIVITY) {
        return Ok(false);
    }
    let spelling = held_spelling(conn, &label.key)?.unwrap_or(label.text);
    conn.execute(
        "INSERT OR IGNORE INTO activity_labels (activity_id, label, label_key, added_at)
         VALUES (?1, ?2, ?3, ?4)",
        params![activity_id, spelling, label.key, added_at],
    )?;
    Ok(true)
}

/// One activity's labels before a change and the keys the change left it, so
/// the change can be put back.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelsBefore {
    pub activity_id: String,
    /// Each label as it was spelled, with when it was added, in the order added.
    pub before: Vec<(String, i64)>,
    /// The keys the change left the activity with, sorted.
    pub after: Vec<String>,
}

/// The activities a change of `label` reaches: those carrying it, none for
/// text that is no label.
pub(crate) fn carrying_text(conn: &Connection, label: &str) -> rusqlite::Result<Vec<String>> {
    match checked(label) {
        Ok(label) => carrying(conn, &label.key),
        Err(_) => Ok(Vec::new()),
    }
}

/// The labels of each activity, each once in the order given, before a change
/// reaches them. [`settle_after`] fills in what the change left.
pub(crate) fn labels_before(
    conn: &Connection,
    activity_ids: &[String],
) -> rusqlite::Result<Vec<LabelsBefore>> {
    let mut seen = HashSet::new();
    let mut statement = conn.prepare_cached(
        "SELECT label, added_at FROM activity_labels WHERE activity_id = ?1
         ORDER BY added_at, rowid",
    )?;
    let mut held = Vec::new();
    for id in activity_ids {
        if !seen.insert(id.as_str()) {
            continue;
        }
        let before = statement
            .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<Vec<(String, i64)>>>()?;
        held.push(LabelsBefore {
            activity_id: id.clone(),
            before,
            after: Vec::new(),
        });
    }
    Ok(held)
}

/// Record the keys each activity holds once the change is made.
pub(crate) fn settle_after(conn: &Connection, held: &mut [LabelsBefore]) -> rusqlite::Result<()> {
    for activity in held {
        activity.after = sorted_keys(conn, &activity.activity_id)?;
    }
    Ok(())
}

fn sorted_keys(conn: &Connection, activity_id: &str) -> rusqlite::Result<Vec<String>> {
    let mut keys: Vec<String> = keys_of(conn, activity_id)?.into_iter().collect();
    keys.sort();
    Ok(keys)
}

/// Give each activity back the labels it held before a change, in one
/// transaction. Answers false, changing nothing, when an activity has left the
/// library or no longer holds what the change left it, so a later edit is
/// never overwritten. A label takes the spelling the library holds for it.
fn put_back(conn: &Connection, held: &[LabelsBefore]) -> Outcome<bool> {
    for activity in held {
        if !holds_activity(conn, &activity.activity_id)?
            || sorted_keys(conn, &activity.activity_id)? != activity.after
        {
            return Ok(Ok(false));
        }
    }
    for activity in held {
        conn.execute(
            "DELETE FROM activity_labels WHERE activity_id = ?1",
            [&activity.activity_id],
        )?;
    }
    let mut insert = conn.prepare_cached(
        "INSERT OR IGNORE INTO activity_labels (activity_id, label, label_key, added_at)
         VALUES (?1, ?2, ?3, ?4)",
    )?;
    for activity in held {
        for (text, added_at) in &activity.before {
            let key = key_of(text);
            let spelling = held_spelling(conn, &key)?.unwrap_or_else(|| text.clone());
            insert.execute(params![activity.activity_id, spelling, key, added_at])?;
        }
    }
    Ok(Ok(true))
}

impl crate::persistence::PersistentEngine {
    /// Add `add` to every activity in `activity_ids` and take `remove` off
    /// them, as one change: every activity changes or none does. Answers, for
    /// each label, the activities it changed. An activity the library does not
    /// hold, a label out of bounds, one label both added and removed, or an
    /// activity left with more than [`MAX_LABELS_PER_ACTIVITY`] labels refuses
    /// the whole change.
    pub fn set_activity_labels(
        &mut self,
        activity_ids: &[String],
        add: &[String],
        remove: &[String],
    ) -> Result<Vec<LabelChange>, String> {
        let now = chrono::Utc::now().timestamp();
        in_write_txn(&self.db, |conn| {
            set_labels(conn, activity_ids, add, remove, now)
        })
    }

    /// Rename a label on every activity that carries it, merging it into `to`
    /// where `to` is held already. Answers the activities that carried `from`.
    pub fn rename_label(&mut self, from: &str, to: &str) -> Result<Vec<String>, String> {
        in_write_txn(&self.db, |conn| rename(conn, from, to))
    }

    /// Take a label off every activity, answering the ones that carried it.
    pub fn remove_label(&mut self, label: &str) -> Result<Vec<String>, String> {
        in_write_txn(&self.db, |conn| remove_everywhere(conn, label))
    }

    /// Give each activity back the labels it held before a change. Answers
    /// false, changing nothing, when one has changed since.
    pub(crate) fn put_back_labels(&mut self, held: &[LabelsBefore]) -> Result<bool, String> {
        in_write_txn(&self.db, |conn| put_back(conn, held))
    }
}

#[cfg(test)]
#[path = "../tests/activity_labels.rs"]
mod tests;
