//! The name, sport, description and effort the athlete set on an activity.
//!
//! The one owner of the athlete's edits. A source writes an activity's body
//! again on every sync, and a file row is named by its sport, so the athlete's
//! word is kept in `activity_edits` rather than on the body. The table's
//! triggers lay it over the body whichever writer stores one, and over the
//! metrics row's name and sport, so every read of either sees the edit without
//! asking for it. The athlete's own word beats any source's value until they
//! clear it. Nothing here is sent to a source.
//!
//! A field left `None` is the source's value. The row keeps what the source
//! last said for each field, so a cleared field shows the source's value
//! straight away. A row whose every field is cleared is removed.
//!
//! The row is keyed by the activity, so when two rows of one ride are settled
//! into one, [`rehome`] moves the edit onto the row that stays.

use rusqlite::{Connection, OptionalExtension, params};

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

impl ActivityEdit {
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
    pub source: ActivityEdit,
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
                    source_name, source_sport, source_description, source_rpe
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
                    source: ActivityEdit {
                        name: row.get(4)?,
                        sport: row.get(5)?,
                        description: row.get(6)?,
                        rpe: rpe_of(number(row.get_ref(7)?)),
                    },
                })
            },
        )
        .optional()?;
    if let Some(edits) = row {
        return Ok(edits);
    }
    Ok(ActivityEdits {
        edited: ActivityEdit::default(),
        source: body_values(conn, activity_id)?.unwrap_or_default(),
    })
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
/// stored body instead.
pub(crate) fn write(
    conn: &Connection,
    activity_id: &str,
    edit: &ActivityEdit,
    carried: &ActivityEdit,
    edited_at: i64,
) -> rusqlite::Result<Settled> {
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
         SET name = ?2, sport = ?3, description = ?4, rpe = ?5, edited_at = ?6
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
    Ok(settled)
}

/// Place an edit a record restore carries, unless this library holds a later
/// one of its own for the activity. `source` is what the source last said for
/// each field as the record carried it, so the row keeps what the backup read
/// before the ride's body arrives; a record written before those columns
/// existed carries none, and the body supplies them.
pub(crate) fn place(
    conn: &Connection,
    activity_id: &str,
    edit: &ActivityEdit,
    source: &ActivityEdit,
    edited_at: i64,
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
    write(conn, activity_id, edit, source, edited_at)?;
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
/// stays, inside the caller's transaction. The staying row's own edit wins.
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
        conn.execute("DELETE FROM activity_edits WHERE activity_id = ?1", [from])?;
        return Ok(());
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
        let edit = checked(edit)?;
        let now = chrono::Utc::now().timestamp();
        crate::persistence::begin_write_txn(&self.db).map_err(|e| e.to_string())?;
        let result = (|| -> rusqlite::Result<Option<ActivityMetrics>> {
            let settled = write(&self.db, activity_id, &edit, &ActivityEdit::default(), now)?;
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
            Ok(Some(metrics))
        })();
        let committed = match result {
            Ok(metrics) => crate::persistence::commit_write_txn(&self.db).map(|()| metrics),
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                Err(error)
            }
        };
        let metrics = committed.map_err(|error| error.to_string())?;
        if let Some(metrics) = metrics {
            self.activity_metrics
                .insert(metrics.activity_id.clone(), metrics);
        }
        self.invalidate_perf_cache();
        Ok(())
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
