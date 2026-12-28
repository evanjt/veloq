//! The route or section the athlete chose for a planned entry: one row an entry, written by the
//! plan's `Place` command, read on the entry by the week read and marked in the fit list.
//!
//! An event Veloq sent for a line is the line, so its choice is held under the line. A place that
//! has since gone, a section retired or a route regrouped away, reads as none and its row stays,
//! so a restore or a later detection that brings it back shows it again.

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use super::calendar::FfiPlanOwner;
use super::nearby_routes::NearbyKind;
use super::plan_pairs::{owner_word, parse_owner};

/// A route or a section, by its kind and id.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlaceRef")]
pub struct PlaceRef {
    pub kind: NearbyKind,
    /// The route group's id, or the section's.
    pub id: String,
}

/// The athlete's choice of place for one entry, as the table holds it and a change carries it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPlanPlace")]
pub struct PlanPlace {
    /// Whose entry it is. An event Veloq sent for a line is held under the line.
    pub owner: FfiPlanOwner,
    pub entry: String,
    pub place: PlaceRef,
    /// Unit: epoch_second.
    pub chosen_at: f64,
}

/// The place chosen for an entry, as the plan draws it. Only a place still held is drawn.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiChosenPlace")]
pub struct ChosenPlace {
    pub kind: NearbyKind,
    pub id: String,
    /// The name the route or section is shown under.
    pub name: String,
}

fn kind_word(kind: NearbyKind) -> &'static str {
    match kind {
        NearbyKind::Route => "route",
        NearbyKind::Section => "section",
    }
}

fn parse_kind(stored: &str) -> Option<NearbyKind> {
    [NearbyKind::Route, NearbyKind::Section]
        .into_iter()
        .find(|kind| kind_word(*kind) == stored)
}

/// The owner and key a choice for the entry is held under: an event Veloq sent for a line is
/// the line.
pub(crate) fn held_key(
    conn: &Connection,
    owner: FfiPlanOwner,
    entry: &str,
) -> rusqlite::Result<(FfiPlanOwner, String)> {
    if owner == FfiPlanOwner::Source
        && let Some(line) = super::plan_links::line_of_event(conn, entry)?
    {
        return Ok((FfiPlanOwner::Athlete, line));
    }
    Ok((owner, entry.to_owned()))
}

/// The row held under exactly this owner and key, gone place or not.
pub(crate) fn read(
    conn: &Connection,
    owner: FfiPlanOwner,
    entry: &str,
) -> rusqlite::Result<Option<PlanPlace>> {
    let row = conn
        .prepare_cached(
            "SELECT place_kind, place_id, chosen_at FROM plan_places
             WHERE owner = ?1 AND entry = ?2",
        )?
        .query_row(params![owner_word(owner), entry], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })
        .optional()?;
    Ok(row.and_then(|(kind, id, chosen_at)| {
        Some(PlanPlace {
            owner,
            entry: entry.to_owned(),
            place: PlaceRef {
                kind: parse_kind(&kind)?,
                id,
            },
            chosen_at: chosen_at as f64,
        })
    }))
}

/// The name a held place is shown under, `None` when it is not held: a route group that is gone,
/// or a section that is gone, disabled or superseded.
fn held_name(conn: &Connection, place: &PlaceRef) -> Option<String> {
    match place.kind {
        NearbyKind::Route => {
            conn.query_row(
                "SELECT 1 FROM route_groups WHERE id = ?1",
                [&place.id],
                |_| Ok(()),
            )
            .optional()
            .ok()??;
            Some(
                super::routes::pooled::route_names_for(conn, &[place.id.as_str()])
                    .remove(&place.id)
                    .unwrap_or_else(|| place.id.clone()),
            )
        }
        NearbyKind::Section => {
            let sql = format!(
                "SELECT 1 FROM sections WHERE id = ?1 AND {}",
                super::PersistentEngine::VISIBLE_FILTER
            );
            conn.query_row(&sql, [&place.id], |_| Ok(()))
                .optional()
                .ok()??;
            Some(
                super::sections::naming::pooled::section_name(conn, &place.id)
                    .unwrap_or_else(|| place.id.clone()),
            )
        }
    }
}

/// Choose a place for an entry, or take the choice off with `None`, answering the row as it stood
/// before and as it stands after. A choice needs a held session or race and a held place; taking
/// one off is never refused.
pub(crate) fn choose(
    conn: &Connection,
    owner: FfiPlanOwner,
    entry: &str,
    place: Option<&PlaceRef>,
    now: i64,
) -> Result<(Option<PlanPlace>, Option<PlanPlace>), String> {
    let (owner, entry) = held_key(conn, owner, entry).map_err(|e| e.to_string())?;
    let before = read(conn, owner, &entry).map_err(|e| e.to_string())?;
    let Some(place) = place else {
        put_back(conn, owner, &entry, None)?;
        return Ok((before, None));
    };
    if super::week_plan::fit_session::fit_session(conn, owner, &entry).is_none() {
        return Err(format!("{entry} is not a planned session or race"));
    }
    if held_name(conn, place).is_none() {
        return Err(format!("{} is not held", place.id));
    }
    let after = PlanPlace {
        owner,
        entry: entry.clone(),
        place: place.clone(),
        chosen_at: now as f64,
    };
    put_back(conn, owner, &entry, Some(&after))?;
    Ok((before, Some(after)))
}

/// Make the row under this owner and key exactly `was`: written as given, or taken away.
pub(crate) fn put_back(
    conn: &Connection,
    owner: FfiPlanOwner,
    entry: &str,
    was: Option<&PlanPlace>,
) -> Result<(), String> {
    match was {
        Some(place) => conn
            .prepare_cached(
                "INSERT INTO plan_places (owner, entry, place_kind, place_id, chosen_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (owner, entry) DO UPDATE SET
                     place_kind = excluded.place_kind,
                     place_id = excluded.place_id,
                     chosen_at = excluded.chosen_at",
            )
            .and_then(|mut stmt| {
                stmt.execute(params![
                    owner_word(owner),
                    entry,
                    kind_word(place.place.kind),
                    place.place.id,
                    place.chosen_at as i64
                ])
            })
            .map(|_| ()),
        None => conn
            .prepare_cached("DELETE FROM plan_places WHERE owner = ?1 AND entry = ?2")
            .and_then(|mut stmt| stmt.execute(params![owner_word(owner), entry]))
            .map(|_| ()),
    }
    .map_err(|e| e.to_string())
}

/// The place chosen for each entry named whose place is still held, by the owner's stored word
/// and the key, the keys as the plan reads them. An event Veloq sent for a line reads the line's.
pub(crate) fn chosen_for(
    conn: &Connection,
    entries: &[(FfiPlanOwner, String)],
) -> Result<HashMap<(&'static str, String), ChosenPlace>, String> {
    let mut chosen = HashMap::new();
    if entries.is_empty() {
        return Ok(chosen);
    }
    let held: i64 = conn
        .query_row("SELECT COUNT(*) FROM plan_places", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if held == 0 {
        return Ok(chosen);
    }
    for (owner, entry) in entries {
        let (held_owner, held_entry) =
            held_key(conn, *owner, entry).map_err(|e| e.to_string())?;
        let Some(row) = read(conn, held_owner, &held_entry).map_err(|e| e.to_string())? else {
            continue;
        };
        if let Some(name) = held_name(conn, &row.place) {
            chosen.insert(
                (owner_word(*owner), entry.clone()),
                ChosenPlace {
                    kind: row.place.kind,
                    id: row.place.id,
                    name,
                },
            );
        }
    }
    Ok(chosen)
}

/// The place chosen for one entry, when it is still held.
pub(crate) fn chosen_of(conn: &Connection, owner: FfiPlanOwner, entry: &str) -> Option<PlaceRef> {
    chosen_for(conn, &[(owner, entry.to_owned())])
        .ok()?
        .into_values()
        .next()
        .map(|chosen| PlaceRef {
            kind: chosen.kind,
            id: chosen.id,
        })
}

/// Place one row a backup carried. A choice already held for the entry wins, and a row this
/// build cannot read is dropped as placed.
pub(crate) fn place(
    conn: &Connection,
    values: &serde_json::Map<String, Value>,
) -> Result<bool, String> {
    let text = |key: &str| values.get(key).and_then(Value::as_str);
    let (Some(owner), Some(entry), Some(kind), Some(id)) = (
        text("owner").and_then(parse_owner),
        text("entry"),
        text("place_kind").and_then(parse_kind),
        text("place_id"),
    ) else {
        return Ok(true);
    };
    if read(conn, owner, entry).map_err(|e| e.to_string())?.is_some() {
        return Ok(true);
    }
    let chosen_at = values.get("chosen_at").and_then(Value::as_i64).unwrap_or(0);
    put_back(
        conn,
        owner,
        entry,
        Some(&PlanPlace {
            owner,
            entry: entry.to_owned(),
            place: PlaceRef {
                kind,
                id: id.to_owned(),
            },
            chosen_at: chosen_at as f64,
        }),
    )?;
    Ok(true)
}
