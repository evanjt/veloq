//! Route names and numbers: the label a route is shown under, the numbers
//! minted for routes that have none, and the order they are minted in.

use super::get_route_word;
use crate::RouteGroup;
use crate::persistence::record_restore::HELD_NUMBER_PREFIX;
use crate::persistence::sql::question_marks;
use rusqlite::{Connection, Result as SqlResult, params};
use std::collections::{HashMap, HashSet};

/// The ride that completed `group` when its rides arrive in date order: the
/// second earliest member, by start date then id, or the only one of a group
/// of one. `None` when no member has a stored start date.
pub(super) fn formation_key(conn: &Connection, group: &RouteGroup) -> Option<(i64, String)> {
    let mut stmt = conn
        .prepare_cached("SELECT start_date FROM activities WHERE id = ?1")
        .ok()?;
    let mut dated: Vec<(i64, &String)> = group
        .activity_ids
        .iter()
        .filter_map(|id| {
            stmt.query_row([id], |row| row.get::<_, Option<i64>>(0))
                .ok()
                .flatten()
                .map(|date| (date, id))
        })
        .collect();
    dated.sort();
    let (date, id) = dated.get(1).or_else(|| dated.first())?;
    Some((*date, (*id).clone()))
}

/// The order route numbers are handed out in: the order the groups would have
/// formed had their rides arrived one at a time in date order, so one batch
/// and the same rides a few at a time number alike. A group with no dated
/// member goes last, and the most activities then the id close each tie, so
/// two runs number the same way.
pub(super) fn formation_order(
    a: (&RouteGroup, &Option<(i64, String)>),
    b: (&RouteGroup, &Option<(i64, String)>),
) -> std::cmp::Ordering {
    (a.1.is_none(), a.1)
        .cmp(&(b.1.is_none(), b.1))
        .then_with(|| mint_order(a.0, b.0))
}

/// The order the route rows are written in: most activities first, the id
/// closing it so two groups tied on the count do not swap places between
/// runs.
pub(super) fn mint_order(
    a: &tracematch::RouteGroup,
    b: &tracematch::RouteGroup,
) -> std::cmp::Ordering {
    b.activity_ids
        .len()
        .cmp(&a.activity_ids.len())
        .then_with(|| a.group_id.cmp(&b.group_id))
}

/// The route word of every shipped language. A released build stored a minted
/// label in `route_names` in whichever of these was current at the time.
pub(super) const SHIPPED_ROUTE_WORDS: [&str; 10] = [
    "Route",
    "Strecke",
    "Rute",
    "Ruta",
    "Trasa",
    "Rota",
    "Percorso",
    "Itinéraire",
    "ルート",
    "路线",
];

/// The number a stored name shows, when it reads as a route word and a
/// number, bare or behind a sport as released builds once minted it.
pub(crate) fn label_number(name: &str, route_word: &str) -> Option<u32> {
    let (label, digits) = name.rsplit_once(' ')?;
    let number: u32 = digits.parse().ok().filter(|n: &u32| *n > 0)?;
    if number.to_string() != digits {
        return None;
    }
    let word = label.rsplit_once(' ').map_or(label, |(sport, word)| {
        let sports = [
            "Ride",
            "Run",
            "Hike",
            "Walk",
            "Swim",
            "VirtualRide",
            "VirtualRun",
        ];
        if sports.contains(&sport) { word } else { label }
    });
    (word == route_word || SHIPPED_ROUTE_WORDS.contains(&word)).then_some(number)
}

pub(super) fn stored_route_names(conn: &Connection) -> SqlResult<HashMap<String, String>> {
    let mut stmt = conn.prepare("SELECT route_id, custom_name FROM route_names")?;
    Ok(stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .filter_map(|row| match row {
            Ok(name) => Some(name),
            Err(error) => {
                log::warn!("Skipping malformed route name: {error:?}");
                None
            }
        })
        .collect())
}

pub(in crate::persistence) fn stored_route_numbers(
    conn: &Connection,
) -> SqlResult<HashMap<String, u32>> {
    let mut stmt = conn.prepare("SELECT route_id, number FROM route_numbers")?;
    Ok(stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .filter_map(|row| match row {
            Ok(number) => Some(number),
            Err(error) => {
                log::warn!("Skipping malformed route number: {error:?}");
                None
            }
        })
        .collect())
}

/// Why `set_route_name` changed nothing.
#[derive(Debug, PartialEq, Eq)]
pub enum RouteNameError {
    /// Another route is already shown under the name.
    Taken(String),
    /// No route in the catalogue has this id, so there is nothing to name.
    NotFound(String),
    Failed(String),
}

impl From<rusqlite::Error> for RouteNameError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Failed(error.to_string())
    }
}

impl std::fmt::Display for RouteNameError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Taken(name) => write!(f, "Another route is already named {name}"),
            Self::NotFound(id) => write!(f, "No route {id} to name"),
            Self::Failed(msg) => f.write_str(msg),
        }
    }
}

/// The label a route with no typed name is shown under.
pub(super) fn numbered_label(route_word: &str, number: u32) -> String {
    format!("{route_word} {number}")
}

/// The name every route is shown under: the one the athlete typed, otherwise
/// its number behind `route_word`.
pub(super) fn route_display_names(
    conn: &Connection,
    route_word: &str,
) -> SqlResult<HashMap<String, String>> {
    let mut names = stored_route_names(conn)?;
    for (route_id, number) in stored_route_numbers(conn)? {
        if route_id.starts_with(HELD_NUMBER_PREFIX) || names.contains_key(&route_id) {
            continue;
        }
        names.insert(route_id, numbered_label(route_word, number));
    }
    Ok(names)
}

/// `route_display_names` for `ids` alone, so a page of the list reads the
/// names it shows and not every route's.
pub(super) fn route_display_names_for(
    conn: &Connection,
    route_word: &str,
    ids: &[&str],
) -> SqlResult<HashMap<String, String>> {
    let mut names = HashMap::new();
    let mut numbers = Vec::new();
    for chunk in ids.chunks(500) {
        let marks = question_marks(chunk.len());
        let bound = rusqlite::params_from_iter(chunk.iter());
        let mut stmt = conn.prepare(&format!(
            "SELECT route_id, custom_name FROM route_names WHERE route_id IN ({marks})"
        ))?;
        for row in stmt.query_map(bound, |row| Ok((row.get(0)?, row.get(1)?)))? {
            let (id, name): (String, String) = row?;
            names.insert(id, name);
        }
        let bound = rusqlite::params_from_iter(chunk.iter());
        let mut stmt = conn.prepare(&format!(
            "SELECT route_id, number FROM route_numbers WHERE route_id IN ({marks})"
        ))?;
        for row in stmt.query_map(bound, |row| Ok((row.get(0)?, row.get(1)?)))? {
            numbers.push(row?);
        }
    }
    for (route_id, number) in numbers {
        let route_id: String = route_id;
        if route_id.starts_with(HELD_NUMBER_PREFIX) || names.contains_key(&route_id) {
            continue;
        }
        names.insert(route_id, numbered_label(route_word, number));
    }
    Ok(names)
}

/// Give every group without a number one, within the caller's transaction.
/// A number stays with its route id when the group leaves, so a number is
/// never reissued to other ground and a group that returns keeps its own. A
/// number held for a restored route whose rides are not grouped here yet stays
/// held the same way.
///
/// A group whose stored name reads as a route word and a number holds that
/// number first when it is free, so a label kept from a released build never
/// shows beside an unnamed route minted to the same number. Every other group
/// takes the lowest number no route has held and no stored name shows, in
/// the order the groups would have formed had their rides arrived in date
/// order (`formation_order`). A restore lays names onto routes already numbered, so
/// a name's number is not always the one its own route holds.
///
/// With `prior`, a catalogue whose every group is numbered, only the groups it
/// does not hold are looked up by key, and the numbers and names are read
/// whole only when one of them has none.
pub(super) fn mint_route_numbers(
    conn: &Connection,
    groups: &[RouteGroup],
    prior: Option<&[RouteGroup]>,
) -> SqlResult<()> {
    if let Some(prior) = prior {
        let held: HashSet<&str> = prior.iter().map(|g| g.group_id.as_str()).collect();
        let mut numbered =
            conn.prepare_cached("SELECT 1 FROM route_numbers WHERE route_id = ?1")?;
        let mut owed = false;
        for group in groups
            .iter()
            .filter(|g| !held.contains(g.group_id.as_str()))
        {
            if !numbered.exists([&group.group_id])? {
                owed = true;
                break;
            }
        }
        if !owed {
            return Ok(());
        }
    }
    let numbers = stored_route_numbers(conn)?;
    let names = stored_route_names(conn)?;
    let route_word = get_route_word();
    let mut taken: HashSet<u32> = numbers.values().copied().collect();
    let mut unnumbered: Vec<&RouteGroup> = groups
        .iter()
        .filter(|group| !numbers.contains_key(&group.group_id))
        .collect();
    let formed: HashMap<&str, Option<(i64, String)>> = unnumbered
        .iter()
        .map(|group| (group.group_id.as_str(), formation_key(conn, group)))
        .collect();
    unnumbered.sort_by(|a, b| {
        formation_order(
            (a, &formed[a.group_id.as_str()]),
            (b, &formed[b.group_id.as_str()]),
        )
    });

    let mut insert = conn.prepare("INSERT INTO route_numbers (route_id, number) VALUES (?, ?)")?;
    let mut rest = Vec::new();
    for group in unnumbered {
        let kept = names
            .get(&group.group_id)
            .and_then(|name| label_number(name, &route_word));
        match kept {
            Some(number) if taken.insert(number) => {
                insert.execute(params![group.group_id, number])?;
            }
            _ => rest.push(group),
        }
    }
    let shown: HashSet<u32> = names
        .values()
        .filter_map(|name| label_number(name, &route_word))
        .collect();
    let mut candidate = 1;
    for group in rest {
        while taken.contains(&candidate) || shown.contains(&candidate) {
            candidate += 1;
        }
        insert.execute(params![group.group_id, candidate])?;
        taken.insert(candidate);
    }
    Ok(())
}
