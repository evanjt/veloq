//! The name, sport, description and effort the athlete set on an activity.
//!
//! The one owner of the athlete's edits. A source writes an activity's body
//! again on every sync, and a file row is named by its sport, so the athlete's
//! word is kept in `activity_edits` rather than on the body. The table's
//! triggers lay it over the body whichever writer stores one, and over the
//! metrics row's name and sport, so every read of either sees the edit without
//! asking for it. The athlete's own word beats any source's value until they
//! clear it. An upload not yet landed carries the edit; one made after landing
//! stays on the phone.
//!
//! A field left `None` is the source's value. The row keeps what the source
//! last said for each field, so a cleared field shows the source's value
//! straight away. A row whose every field is cleared is removed.
//!
//! The row is keyed by the activity, so when two rows of one ride are settled
//! into one, [`rehome`] moves the edit onto the row that stays.

use rusqlite::{Connection, OptionalExtension, params};

use super::history::{Change, write_on};
use crate::types::ActivityMetrics;

/// The longest a name may be, in characters after it is trimmed.
pub const MAX_NAME_CHARS: usize = 200;
/// The longest a description may be, in characters.
pub const MAX_DESCRIPTION_CHARS: usize = 10_000;
/// The longest a sport's name may be.
/// Unit: byte.
pub const MAX_SPORT_BYTES: usize = 64;
/// The effort scale, inclusive.
pub const RPE_RANGE: std::ops::RangeInclusive<u32> = 1..=10;

/// What the athlete set on an activity. A `None` field is the source's value.
#[derive(
    Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Record,
)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiActivityEdit")]
pub struct ActivityEdit {
    pub name: Option<String>,
    /// The sport, as intervals.icu names it.
    pub sport: Option<String>,
    /// An empty description is the athlete removing the source's.
    pub description: Option<String>,
    /// The effort from 1 to 10.
    /// Unit: point.
    pub rpe: Option<u32>,
}

/// One of the four things the athlete can set on an activity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiActivityEditField")]
pub enum ActivityEditField {
    Name,
    Sport,
    Description,
    Rpe,
}

impl ActivityEdit {
    /// `self` with the listed fields taken from `from` and every other field kept.
    pub fn with_fields_of(
        &self,
        fields: &[ActivityEditField],
        from: &ActivityEdit,
    ) -> ActivityEdit {
        let mut merged = self.clone();
        for field in fields {
            match field {
                ActivityEditField::Name => merged.name.clone_from(&from.name),
                ActivityEditField::Sport => merged.sport.clone_from(&from.sport),
                ActivityEditField::Description => {
                    merged.description.clone_from(&from.description);
                }
                ActivityEditField::Rpe => merged.rpe = from.rpe,
            }
        }
        merged
    }

    fn is_empty(&self) -> bool {
        self.name.is_none()
            && self.sport.is_none()
            && self.description.is_none()
            && self.rpe.is_none()
    }
}

/// An activity's edits as the edit sheet reads them: what the athlete set, and
/// what the source says for each field, which a cleared field shows.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiActivityEdits")]
pub struct ActivityEdits {
    pub edited: ActivityEdit,
    /// Each edit the athlete or a pairing made, newest first. Filled by the
    /// screen read only; empty everywhere else.
    pub changes: Vec<ActivityEditChange>,
    pub source: ActivityEdit,
    /// When the edit was last written, in epoch seconds. `None` with no edit.
    /// Unit: epoch_second.
    pub edited_at: Option<f64>,
    /// Whether a paired lift set the sport, not the athlete.
    pub joined: bool,
}

/// Who made an edit, as its history row names them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Editor {
    /// The athlete on the phone, or what they typed when they saved a recording.
    Athlete,
    /// The athlete on a linked computer.
    Linked,
    /// A paired lift that set or cleared the sport.
    Pairing,
}

impl Editor {
    fn token(self) -> &'static str {
        match self {
            Editor::Athlete => "athlete",
            Editor::Linked => "linked",
            Editor::Pairing => "pairing",
        }
    }
}

/// One edit made to an activity, as the edit sheet names it.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiActivityEditChange")]
pub struct ActivityEditChange {
    /// When the change was noticed, in epoch seconds.
    /// Unit: epoch_second.
    pub at: f64,
    /// The field changed: `name`, `sport`, `description` or `rpe`.
    pub field: String,
    /// The value the athlete saw before, `None` when it had none.
    pub before: Option<String>,
    /// The value the athlete sees after, `None` when it has none.
    pub after: Option<String>,
    /// Who made it: `athlete`, `linked` or `pairing`.
    pub actor: String,
}

/// Lay what the athlete typed at save onto the row a recording joined, as
/// their edit of it, filling only the fields they have not edited there. A
/// typed value that fails the checks is left out and the rest still land.
/// Answers the fields it filled, none of which the athlete had edited there.
/// Inside the caller's transaction.
pub(crate) fn lay_typed(
    conn: &Connection,
    activity_id: &str,
    typed: &ActivityEdit,
) -> rusqlite::Result<ActivityEdit> {
    let held = of(conn, activity_id)?.edited;
    let fresh = ActivityEdit {
        name: typed.name.clone(),
        sport: None,
        description: typed.description.clone().filter(|text| !text.is_empty()),
        rpe: typed.rpe,
    };
    let Ok(fresh) = checked(&fresh) else {
        return Ok(ActivityEdit::default());
    };
    let filled = ActivityEdit {
        name: fresh.name.filter(|_| held.name.is_none()),
        sport: None,
        description: fresh.description.filter(|_| held.description.is_none()),
        rpe: fresh.rpe.filter(|_| held.rpe.is_none()),
    };
    let merged = ActivityEdit {
        name: held.name.clone().or_else(|| filled.name.clone()),
        sport: held.sport.clone(),
        description: held
            .description
            .clone()
            .or_else(|| filled.description.clone()),
        rpe: held.rpe.or(filled.rpe),
    };
    if merged == held {
        return Ok(ActivityEdit::default());
    }
    let now = chrono::Utc::now().timestamp();
    write(
        conn,
        activity_id,
        &merged,
        &ActivityEdit::default(),
        now,
        Some(Editor::Athlete),
    )?;
    settle_metrics_row(conn, activity_id)?;
    Ok(filled)
}

/// The edit as it is stored: a name trimmed, and empty read as the source's,
/// since an activity is never without one; a description kept as typed; a
/// sport and an effort checked.
pub fn checked(edit: &ActivityEdit) -> Result<ActivityEdit, String> {
    let name = edit
        .name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned);
    if name
        .as_deref()
        .is_some_and(|name| name.chars().count() > MAX_NAME_CHARS)
    {
        return Err(format!("a name is at most {MAX_NAME_CHARS} characters"));
    }
    if edit
        .description
        .as_deref()
        .is_some_and(|text| text.chars().count() > MAX_DESCRIPTION_CHARS)
    {
        return Err(format!(
            "a description is at most {MAX_DESCRIPTION_CHARS} characters"
        ));
    }
    let sport = edit.sport.as_deref().map(str::trim);
    if let Some(sport) = sport
        && (sport.is_empty()
            || sport.len() > MAX_SPORT_BYTES
            || !sport.chars().all(|c| c.is_ascii_alphanumeric()))
    {
        return Err(format!("{sport:?} is not a sport"));
    }
    if let Some(rpe) = edit.rpe
        && !RPE_RANGE.contains(&rpe)
    {
        return Err(format!("an effort is from 1 to 10, not {rpe}"));
    }
    Ok(ActivityEdit {
        name,
        sport: sport.map(str::to_owned),
        description: edit.description.clone(),
        rpe: edit.rpe,
    })
}

pub(crate) fn rpe_of(value: Option<f64>) -> Option<u32> {
    value
        .filter(|v| v.is_finite() && *v >= 0.0)
        .map(|v| v.round() as u32)
}

/// The edits of one activity. An activity the athlete never edited reads its
/// source's values from the stored body, with nothing edited.
pub fn of(conn: &Connection, activity_id: &str) -> rusqlite::Result<ActivityEdits> {
    let row = conn
        .query_row(
            "SELECT name, sport, description, rpe,
                    source_name, source_sport, source_description, source_rpe,
                    edited_at, joined
             FROM activity_edits WHERE activity_id = ?1",
            [activity_id],
            |row| {
                Ok(ActivityEdits {
                    edited: ActivityEdit {
                        name: row.get(0)?,
                        sport: row.get(1)?,
                        description: row.get(2)?,
                        rpe: row.get(3)?,
                    },
                    changes: Vec::new(),
                    source: ActivityEdit {
                        name: row.get(4)?,
                        sport: row.get(5)?,
                        description: row.get(6)?,
                        rpe: rpe_of(number(row.get_ref(7)?)),
                    },
                    edited_at: Some(row.get::<_, i64>(8)? as f64),
                    joined: row.get(9)?,
                })
            },
        )
        .optional()?;
    if let Some(edits) = row {
        return Ok(edits);
    }
    Ok(ActivityEdits {
        edited: ActivityEdit::default(),
        changes: Vec::new(),
        source: body_values(conn, activity_id)?.unwrap_or_default(),
        edited_at: None,
        joined: false,
    })
}

/// `of` with the edits made to the activity's rides, for the screen that
/// shows them. Every other reader takes `of`, which leaves the history out.
pub fn of_with_changes(conn: &Connection, activity_id: &str) -> rusqlite::Result<ActivityEdits> {
    let mut edits = of(conn, activity_id)?;
    edits.changes = super::history::edit_rows_of(conn, activity_id)?
        .into_iter()
        .filter_map(|row| {
            let at = chrono::NaiveDateTime::parse_from_str(&row.at, "%Y-%m-%d %H:%M:%S").ok()?;
            let change = row.change;
            Some(ActivityEditChange {
                at: at.and_utc().timestamp() as f64,
                field: change.field.unwrap_or_default(),
                before: change.before_value,
                after: change.after_value,
                actor: change.actor.unwrap_or_else(|| "athlete".to_string()),
            })
        })
        .collect();
    Ok(edits)
}

/// The part of the athlete's edit that an upload of `ride` still carries.
///
/// A ride not yet landed sends every field the athlete set. A landed ride sends
/// only the effort, and only while intervals.icu has none: an edit made after
/// the upload landed stays on the phone. `None` when nothing is to be laid
/// over the recording.
pub(crate) fn unsent_for(
    conn: &Connection,
    ride: &crate::persistence::recordings::FfiRecordingEntry,
) -> Option<ActivityEdit> {
    let key = ride
        .engine_activity_id
        .clone()
        .unwrap_or_else(|| crate::persistence::recordings::provisional_activity_id(&ride.id));
    let edit = of(conn, &key).ok()?.edited;
    if ride.upload_status != "uploaded" {
        return Some(edit);
    }
    if ride.effort_sent() || edit.rpe.is_none() {
        return None;
    }
    Some(ActivityEdit {
        rpe: edit.rpe,
        ..ActivityEdit::default()
    })
}

/// `ride` as an upload sends it: the athlete's unsent edit over its name,
/// notes and effort. The sport is not carried here: an upload writes it into
/// the bytes it sends and leaves the recorded file as it was.
pub(crate) fn laid_over(
    conn: &Connection,
    mut ride: crate::persistence::recordings::FfiRecordingEntry,
) -> crate::persistence::recordings::FfiRecordingEntry {
    let Some(edit) = unsent_for(conn, &ride) else {
        return ride;
    };
    if let Some(name) = edit.name {
        ride.name = name;
    }
    if let Some(text) = edit.description {
        ride.notes = Some(text).filter(|text| !text.is_empty());
    }
    if let Some(rpe) = edit.rpe {
        ride.rpe = Some(rpe);
    }
    ride
}

/// The four fields as the stored body holds them, `None` with no body.
fn body_values(conn: &Connection, activity_id: &str) -> rusqlite::Result<Option<ActivityEdit>> {
    conn.query_row(
        "SELECT json_extract(raw, '$.name'), json_extract(raw, '$.type'),
                json_extract(raw, '$.description'), json_extract(raw, '$.icu_rpe')
         FROM activity_bodies WHERE activity_id = ?1 AND json_valid(raw)",
        [activity_id],
        |row| {
            Ok(ActivityEdit {
                name: text(row.get_ref(0)?),
                sport: text(row.get_ref(1)?),
                description: text(row.get_ref(2)?),
                rpe: rpe_of(number(row.get_ref(3)?)),
            })
        },
    )
    .optional()
}

/// A JSON value read as a number, whether it is stored whole or not.
fn number(value: rusqlite::types::ValueRef<'_>) -> Option<f64> {
    match value {
        rusqlite::types::ValueRef::Integer(n) => Some(n as f64),
        rusqlite::types::ValueRef::Real(n) => Some(n),
        _ => None,
    }
}

/// A JSON value read as text only when it is text, so a number stored where a
/// name belongs is no name.
fn text(value: rusqlite::types::ValueRef<'_>) -> Option<String> {
    match value {
        rusqlite::types::ValueRef::Text(bytes) => Some(String::from_utf8_lossy(bytes).into_owned()),
        _ => None,
    }
}

/// Put the source's values back on the stored body, so the triggers read them
/// as the source's and lay the edit over them again.
fn reapply(conn: &Connection, activity_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE activity_bodies SET raw = (
             SELECT json_patch(activity_bodies.raw, json_object(
                 'name', e.source_name, 'type', e.source_sport,
                 'description', e.source_description, 'icu_rpe', e.source_rpe))
             FROM activity_edits e WHERE e.activity_id = activity_bodies.activity_id)
         WHERE activity_id = ?1 AND json_valid(raw)
           AND EXISTS (SELECT 1 FROM activity_edits WHERE activity_id = ?1)",
        [activity_id],
    )?;
    crate::persistence::body_check::stamp(conn, activity_id)?;
    Ok(())
}

/// What the metrics row should now say for a field: the athlete's value, the
/// source's once cleared, and `None` for a field neither touched.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct Settled {
    pub name: Option<String>,
    pub sport: Option<String>,
}

/// Store the athlete's edit of one activity, inside the caller's transaction,
/// and lay it over the stored body. Answers what the metrics row's name and
/// sport now are.
///
/// `carried` is the source's values the caller already holds for the row, used
/// only when the row starts here: a field it leaves `None` is read from the
/// stored body instead. `by` names who made the change, and each field whose
/// value the athlete sees change is written to the history. `None` writes no
/// history, which is a restore: the backup carries its history rows.
pub(crate) fn write(
    conn: &Connection,
    activity_id: &str,
    edit: &ActivityEdit,
    carried: &ActivityEdit,
    edited_at: i64,
    by: Option<Editor>,
) -> rusqlite::Result<Settled> {
    let before = of(conn, activity_id)?;
    let prior = conn
        .query_row(
            "SELECT name, sport FROM activity_edits WHERE activity_id = ?1",
            [activity_id],
            |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, Option<String>>(1)?,
                ))
            },
        )
        .optional()?;
    if prior.is_none() {
        if edit.is_empty() {
            return Ok(Settled::default());
        }
        // No edit has touched the body, so it holds the source's values.
        let body = body_values(conn, activity_id)?.unwrap_or_default();
        conn.execute(
            "INSERT INTO activity_edits (activity_id, edited_at,
                 source_name, source_sport, source_description, source_rpe)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                activity_id,
                edited_at,
                carried.name.clone().or(body.name),
                carried.sport.clone().or(body.sport),
                carried.description.clone().or(body.description),
                carried.rpe.or(body.rpe),
            ],
        )?;
    }
    conn.execute(
        "UPDATE activity_edits
         SET joined = CASE WHEN sport IS ?3 THEN joined ELSE 0 END,
             name = ?2, sport = ?3, description = ?4, rpe = ?5, edited_at = ?6
         WHERE activity_id = ?1",
        params![
            activity_id,
            edit.name,
            edit.sport,
            edit.description,
            edit.rpe,
            edited_at
        ],
    )?;
    reapply(conn, activity_id)?;
    let source = of(conn, activity_id)?.source;
    let (prior_name, prior_sport) = prior.unwrap_or_default();
    let settle = |now: &Option<String>,
                  before: Option<String>,
                  source: Option<String>,
                  empty: &str| match (now, before) {
        (Some(value), _) => Some(value.clone()),
        (None, Some(_)) => Some(source.unwrap_or_else(|| empty.to_owned())),
        (None, None) => None,
    };
    let settled = Settled {
        name: settle(&edit.name, prior_name, source.name, ""),
        sport: settle(
            &edit.sport,
            prior_sport,
            source.sport,
            crate::sport::UNKNOWN,
        ),
    };
    if edit.is_empty() {
        conn.execute(
            "DELETE FROM activity_edits WHERE activity_id = ?1",
            [activity_id],
        )?;
    }
    if let Some(by) = by {
        note_changes(conn, activity_id, &before, &of(conn, activity_id)?, by)?;
    }
    Ok(settled)
}

/// The value each field reads as the athlete sees it: their own, else the
/// source's.
fn seen(edits: &ActivityEdits) -> ActivityEdit {
    ActivityEdit {
        name: edits.edited.name.clone().or_else(|| edits.source.name.clone()),
        sport: edits.edited.sport.clone().or_else(|| edits.source.sport.clone()),
        description: edits
            .edited
            .description
            .clone()
            .or_else(|| edits.source.description.clone()),
        rpe: edits.edited.rpe.or(edits.source.rpe),
    }
}

/// Write a history row for each field whose seen value changed, inside the
/// caller's transaction. Clearing a field writes its change back to the
/// source's value, which is what the athlete now sees.
fn note_changes(
    conn: &Connection,
    activity_id: &str,
    before: &ActivityEdits,
    after: &ActivityEdits,
    by: Editor,
) -> rusqlite::Result<()> {
    let (was, now) = (seen(before), seen(after));
    let fields = [
        ("name", was.name, now.name),
        ("sport", was.sport, now.sport),
        ("description", was.description, now.description),
        (
            "rpe",
            was.rpe.map(|rpe| rpe.to_string()),
            now.rpe.map(|rpe| rpe.to_string()),
        ),
    ];
    for (field, before_value, after_value) in fields {
        if before_value == after_value {
            continue;
        }
        write_on(
            conn,
            None,
            &Change {
                activity_id: activity_id.to_string(),
                event: "edited".to_string(),
                field: Some(field.to_string()),
                before_value,
                after_value,
                actor: Some(by.token().to_string()),
                ..Change::default()
            },
        )?;
    }
    Ok(())
}

/// Place an edit a record restore carries, unless this library holds a later
/// one of its own for the activity. `source` is what the source last said for
/// each field as the record carried it, so the row keeps what the backup read
/// before the ride's body arrives; a record written before those columns
/// existed carries none, and the body supplies them. `joined` is whether the
/// carried row's sport was set by a paired lift, and it is kept only when the
/// carried edit is the one that lands and still carries that sport.
pub(crate) fn place(
    conn: &Connection,
    activity_id: &str,
    edit: &ActivityEdit,
    source: &ActivityEdit,
    edited_at: i64,
    joined: bool,
) -> rusqlite::Result<()> {
    let held: Option<i64> = conn
        .query_row(
            "SELECT edited_at FROM activity_edits WHERE activity_id = ?1",
            [activity_id],
            |row| row.get(0),
        )
        .optional()?;
    if held.is_some_and(|held| held > edited_at) {
        return Ok(());
    }
    write(conn, activity_id, edit, source, edited_at, None)?;
    if joined && edit.sport.is_some() {
        conn.execute(
            "UPDATE activity_edits SET joined = 1 WHERE activity_id = ?1",
            [activity_id],
        )?;
    }
    settle_metrics_row(conn, activity_id)
}

/// Give a ride the sport its source last said, once a body carrying the
/// athlete's sport is stored beside an edit. The triggers do this for a body
/// written over an edit, but a body stored after its edit was placed comes in
/// with the athlete's sport on it, and the ride-identity trigger that runs
/// after them keeps that one. A ride with no edit keeps the body's sport.
pub(crate) fn settle_identity_sport(conn: &Connection, activity_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE ride_identity
         SET sport = (SELECT source_sport FROM activity_edits WHERE activity_id = ?1)
         WHERE activity_id = ?1 AND EXISTS (SELECT 1 FROM activity_edits WHERE activity_id = ?1)",
        [activity_id],
    )?;
    Ok(())
}

/// The sport a row reads as once a finished phone session is held by it.
const LIFT_SPORT: &str = "WeightTraining";

/// A finished phone session now sits on the row `key`: a row of the strength
/// family, or one with no sport named, reads as a lift, since the sets and the
/// strength totals are counted on that sport alone. A sport the athlete chose
/// is left. The source's sport stays under the edit, so parting puts it back.
/// Inside the caller's transaction.
pub(crate) fn join_sport(conn: &Connection, key: &str) -> rusqlite::Result<()> {
    let edits = of(conn, key)?;
    if edits.edited.sport.is_some() || body_values(conn, key)?.is_none() {
        return Ok(());
    }
    let source = edits
        .source
        .sport
        .as_deref()
        .unwrap_or(crate::sport::UNKNOWN);
    if source == LIFT_SPORT
        || !(crate::sport::sport_family(source) == "Strength" || source == crate::sport::UNKNOWN)
    {
        return Ok(());
    }
    let edit = ActivityEdit {
        sport: Some(LIFT_SPORT.to_owned()),
        ..edits.edited
    };
    let now = chrono::Utc::now().timestamp();
    write(
        conn,
        key,
        &edit,
        &ActivityEdit::default(),
        now,
        Some(Editor::Pairing),
    )?;
    conn.execute(
        "UPDATE activity_edits SET joined = 1 WHERE activity_id = ?1",
        [key],
    )?;
    settle_metrics_row(conn, key)
}

/// A source's body has just been stored over the row `key`. When a finished
/// phone session sits on that row, the row is a lift whatever sport the body
/// names, so the join is settled again here: every writer of a source's body
/// calls this once the row's metrics are written. Answers the sport the row
/// now reads as when it is held by a session, so a cached copy can follow.
/// Inside the caller's transaction.
pub(crate) fn join_sport_of_held_session(
    conn: &Connection,
    key: &str,
) -> rusqlite::Result<Option<String>> {
    let held: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM strength_sessions
                        WHERE kind = 'finished' AND activity_key = ?1)",
        [key],
        |row| row.get(0),
    )?;
    if !held {
        return Ok(None);
    }
    join_sport(conn, key)?;
    conn.query_row(
        "SELECT sport_type FROM activity_metrics WHERE activity_id = ?1",
        [key],
        |row| row.get(0),
    )
    .optional()
}

/// The session that joined the row `key` has left it: a sport the join set is
/// cleared and the source's read again. Inside the caller's transaction.
pub(crate) fn release_joined_sport(conn: &Connection, key: &str) -> rusqlite::Result<()> {
    let joined: bool = conn
        .query_row(
            "SELECT joined <> 0 FROM activity_edits WHERE activity_id = ?1",
            [key],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or(false);
    if !joined {
        return Ok(());
    }
    let edits = of(conn, key)?;
    let edit = ActivityEdit {
        sport: None,
        ..edits.edited
    };
    let now = chrono::Utc::now().timestamp();
    let settled = write(
        conn,
        key,
        &edit,
        &ActivityEdit::default(),
        now,
        Some(Editor::Pairing),
    )?;
    if let Some(sport) = settled.sport {
        conn.execute(
            "UPDATE activity_metrics SET sport_type = ?2 WHERE activity_id = ?1",
            params![key, sport],
        )?;
    }
    Ok(())
}

/// Lay the edit over the stored metrics row of one activity.
fn settle_metrics_row(conn: &Connection, activity_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE activity_metrics SET
             name = COALESCE((SELECT name FROM activity_edits WHERE activity_id = ?1), name),
             sport_type = COALESCE((SELECT sport FROM activity_edits WHERE activity_id = ?1),
                                   sport_type)
         WHERE activity_id = ?1",
        [activity_id],
    )?;
    Ok(())
}

/// Move the edit of a row that is going onto the row of the same ride that
/// stays, inside the caller's transaction. A field both rows set keeps the
/// staying row's value; a field only the going row set is filled in.
pub(crate) fn rehome(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<()> {
    if from == to {
        return Ok(());
    }
    let exists = |id: &str| -> rusqlite::Result<bool> {
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM activity_edits WHERE activity_id = ?1)",
            [id],
            |row| row.get(0),
        )
    };
    if !exists(from)? {
        return Ok(());
    }
    if exists(to)? {
        let going = of(conn, from)?.edited;
        conn.execute(
            "UPDATE activity_edits SET
                 name = COALESCE(name, ?2), sport = COALESCE(sport, ?3),
                 description = COALESCE(description, ?4), rpe = COALESCE(rpe, ?5)
             WHERE activity_id = ?1",
            params![to, going.name, going.sport, going.description, going.rpe],
        )?;
        conn.execute("DELETE FROM activity_edits WHERE activity_id = ?1", [from])?;
        reapply(conn, to)?;
        return settle_metrics_row(conn, to);
    }
    // The staying row was never edited, so its body holds its source's values.
    let source = body_values(conn, to)?.unwrap_or_default();
    conn.execute(
        "UPDATE activity_edits SET activity_id = ?2,
             source_name = ?3, source_sport = ?4, source_description = ?5, source_rpe = ?6
         WHERE activity_id = ?1",
        params![
            from,
            to,
            source.name,
            source.sport,
            source.description,
            source.rpe
        ],
    )?;
    reapply(conn, to)?;
    settle_metrics_row(conn, to)
}

/// The athlete's name and sport of one activity, when either is set.
fn metrics_edit(
    conn: &Connection,
    activity_id: &str,
) -> rusqlite::Result<Option<(Option<String>, Option<String>)>> {
    conn.prepare_cached(
        "SELECT name, sport FROM activity_edits
         WHERE activity_id = ?1 AND (name IS NOT NULL OR sport IS NOT NULL)",
    )?
    .query_row([activity_id], |row| Ok((row.get(0)?, row.get(1)?)))
    .optional()
}

/// Lay the athlete's name and sport over a metrics row held in memory.
pub(crate) fn overlay_metrics(
    conn: &Connection,
    metrics: &mut ActivityMetrics,
) -> rusqlite::Result<()> {
    if let Some((name, sport)) = metrics_edit(conn, &metrics.activity_id)? {
        if let Some(name) = name {
            metrics.name = name;
        }
        if let Some(sport) = sport {
            metrics.sport_type = sport;
        }
    }
    Ok(())
}

/// The metrics row about to be written with the athlete's name and sport on
/// it, `None` when the athlete set neither. The writer compares the sport with
/// the stored one to tell a retype, so it has to see the edit rather than have
/// a trigger lay it on after.
pub(crate) fn edited_metrics(
    conn: &Connection,
    metrics: &ActivityMetrics,
) -> rusqlite::Result<Option<ActivityMetrics>> {
    if metrics_edit(conn, &metrics.activity_id)?.is_none() {
        return Ok(None);
    }
    let mut edited = metrics.clone();
    overlay_metrics(conn, &mut edited)?;
    Ok(Some(edited))
}

impl crate::persistence::PersistentEngine {
    /// Set the athlete's name, sport, description and effort on one activity,
    /// each `None` for the source's value. The stored body and the metrics row
    /// take the edit in one transaction, so every read after it sees it. A sport
    /// moved out of its family is written as a retype from the source is.
    pub fn set_activity_edit(
        &mut self,
        activity_id: &str,
        edit: &ActivityEdit,
    ) -> Result<(), String> {
        self.set_activity_edit_fields(activity_id, None, edit)
    }

    /// Like [`Self::set_activity_edit`], but with `fields` given only those
    /// fields of `edit` are written, over the edit the activity holds when the
    /// write begins; the other fields keep what was set meanwhile. `None`
    /// replaces the whole edit.
    pub fn set_activity_edit_fields(
        &mut self,
        activity_id: &str,
        fields: Option<&[ActivityEditField]>,
        edit: &ActivityEdit,
    ) -> Result<(), String> {
        self.set_activity_edit_by(activity_id, fields, edit, Editor::Athlete)
    }

    /// Like [`Self::set_activity_edit_fields`], and names `by` as who made the
    /// change in the activity's history.
    pub(crate) fn set_activity_edit_by(
        &mut self,
        activity_id: &str,
        fields: Option<&[ActivityEditField]>,
        edit: &ActivityEdit,
        by: Editor,
    ) -> Result<(), String> {
        let now = chrono::Utc::now().timestamp();
        crate::persistence::begin_write_txn(&self.db).map_err(|e| e.to_string())?;
        let edit = match self.edit_to_store(activity_id, fields, edit) {
            Ok(edit) => edit,
            Err(refusal) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(refusal);
            }
        };
        let result = (|| -> rusqlite::Result<Option<(ActivityMetrics, bool)>> {
            let sport_before =
                crate::persistence::activities::pooled::metrics_of(&self.db, activity_id)
                    .map(|m| m.sport_type);
            let settled = write(
                &self.db,
                activity_id,
                &edit,
                &ActivityEdit::default(),
                now,
                Some(by),
            )?;
            let Some(mut metrics) =
                crate::persistence::activities::pooled::metrics_of(&self.db, activity_id)
            else {
                return Ok(None);
            };
            if let Some(name) = settled.name {
                metrics.name = name;
            }
            if let Some(sport) = settled.sport {
                metrics.sport_type = sport;
            }
            self.write_activity_metrics(&[&metrics], true)?;
            let retyped = sport_before.is_some_and(|before| before != metrics.sport_type);
            Ok(Some((metrics, retyped)))
        })();
        let committed = match result {
            Ok(metrics) => crate::persistence::commit_write_txn(&self.db).map(|()| metrics),
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                Err(error)
            }
        };
        let metrics = committed.map_err(|error| error.to_string())?;
        if let Some((metrics, retyped)) = metrics {
            self.activity_metrics
                .insert(metrics.activity_id.clone(), metrics);
            if retyped {
                self.settle_after_retype(activity_id);
            }
        }
        self.invalidate_perf_cache();
        Ok(())
    }

    /// The edit to store: `edit` checked, or with `fields` given the held edit
    /// with those fields of `edit` laid over it, read inside the write.
    fn edit_to_store(
        &self,
        activity_id: &str,
        fields: Option<&[ActivityEditField]>,
        edit: &ActivityEdit,
    ) -> Result<ActivityEdit, String> {
        match fields {
            Some(fields) => {
                let held = of(&self.db, activity_id).map_err(|e| e.to_string())?.edited;
                checked(&held.with_fields_of(fields, edit))
            }
            None => checked(edit),
        }
    }

    /// The sport of `activity_id` changed: its zones and bests belong to the
    /// new sport. A ride whose zone times Veloq binned, or that nobody has
    /// binned and intervals.icu does not serve, is binned again against the new
    /// sport's zones, and the curves are built again either way. Zone times
    /// intervals.icu served stay as served.
    pub(super) fn settle_after_retype(&mut self, activity_id: &str) {
        let zones = crate::persistence::ride_parts::origin_of(
            &self.db,
            activity_id,
            crate::persistence::ride_parts::Part::Zones,
        )
        .ok()
        .flatten();
        let served =
            crate::persistence::ride_sources::served_figures(&self.db, activity_id).unwrap_or(true);
        let ours = match zones {
            Some(origin) => origin == crate::persistence::Origin::Veloq,
            None => !served,
        };
        let keys: Vec<String> = if ours {
            vec![activity_id.to_owned()]
        } else {
            Vec::new()
        };
        // The streams stay, so the figures of the new sport's kind are worked
        // out now rather than left to a later import.
        let _ =
            crate::persistence::fitness::curves_local::summarise_streamed(&self.db, activity_id);
        crate::net::garmin::ingest::finish_batch(self, &keys);
    }

    /// Read the metrics row of `key` again into memory, after a join or a
    /// parting changed its sport in the library.
    pub(crate) fn reload_cached_metrics(&mut self, key: &str) {
        if let Some(metrics) = crate::persistence::activities::pooled::metrics_of(&self.db, key) {
            self.cache_metrics(metrics);
            self.invalidate_perf_cache();
        }
    }

    /// Hold a metrics row in memory with the athlete's name and sport on it.
    pub(crate) fn cache_metrics(&mut self, mut metrics: ActivityMetrics) {
        if let Err(error) = overlay_metrics(&self.db, &mut metrics) {
            log::warn!(
                "veloqrs: [edits] {} held without its edit: {error}",
                metrics.activity_id
            );
        }
        if let Err(error) =
            crate::persistence::recorded_climbs::overlay_metrics(&self.db, &mut metrics)
        {
            log::warn!(
                "veloqrs: [climbs] {} held without its recorded total: {error}",
                metrics.activity_id
            );
        }
        self.activity_metrics
            .insert(metrics.activity_id.clone(), metrics);
    }
}

#[cfg(test)]
#[path = "../tests/activity_edits.rs"]
mod tests;
