//! Pages the athlete named and kept: a name and the address of a page.
//!
//! The one owner of the list. The engine stores an address as text and never
//! reads into it, so any page may be saved; what it checks is the shape of the
//! name and of the address, and the size of the list.

use rusqlite::{Connection, OptionalExtension, params};

use super::name_fold::fold_name;

/// The most views one library keeps.
pub const MAX_VIEWS: usize = 100;
/// The longest a name may be, counted in characters after it is trimmed.
pub const MAX_NAME_CHARS: usize = 80;
/// The longest an address may be.
/// Unit: byte.
pub const MAX_ADDRESS_BYTES: usize = 2000;
/// What every address starts with: a page of the browser app, by its hash.
pub const ADDRESS_PREFIX: &str = "#/";

/// A page the athlete named and kept.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiSavedView")]
pub struct SavedView {
    pub id: String,
    pub name: String,
    /// The page's address, starting `#/`.
    pub address: String,
    /// Where the view sits in the list, from zero.
    /// Unit: count.
    pub position: u32,
    /// Unit: epoch_second.
    pub created_at: f64,
    /// Unit: epoch_second.
    pub updated_at: f64,
}

/// What a save did.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiSavedViewSaved")]
pub struct SavedViewSaved {
    pub view: SavedView,
    /// Whether a view of that name already existed and took the new address.
    pub replaced: bool,
}

/// The name as it is stored: trimmed, and between one and
/// [`MAX_NAME_CHARS`] characters.
fn checked_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    let length = name.chars().count();
    if length == 0 {
        return Err("a view needs a name".into());
    }
    if length > MAX_NAME_CHARS {
        return Err(format!(
            "a view's name is at most {MAX_NAME_CHARS} characters"
        ));
    }
    Ok(name.to_owned())
}

fn checked_address(address: &str) -> Result<(), String> {
    if !address.starts_with(ADDRESS_PREFIX) {
        return Err(format!("a view's address starts with {ADDRESS_PREFIX}"));
    }
    if address.len() > MAX_ADDRESS_BYTES {
        return Err(format!(
            "a view's address is at most {MAX_ADDRESS_BYTES} bytes"
        ));
    }
    Ok(())
}

fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<SavedView> {
    Ok(SavedView {
        id: row.get(0)?,
        name: row.get(1)?,
        address: row.get(2)?,
        position: row.get(3)?,
        created_at: row.get::<_, i64>(4)? as f64,
        updated_at: row.get::<_, i64>(5)? as f64,
    })
}

/// Every view, in the order the athlete arranged them.
pub fn list(conn: &Connection) -> Result<Vec<SavedView>, String> {
    let mut statement = conn
        .prepare_cached(
            "SELECT id, name, address, position, created_at, updated_at
             FROM saved_views ORDER BY position, id",
        )
        .map_err(|e| e.to_string())?;
    statement
        .query_map([], read)
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<_>>()
        .map_err(|e| e.to_string())
}

/// The id of the view other than `except` that holds `name` under the fold.
fn holder_of(views: &[SavedView], name: &str, except: Option<&str>) -> Option<String> {
    let wanted = fold_name(name);
    views
        .iter()
        .find(|view| Some(view.id.as_str()) != except && fold_name(&view.name) == wanted)
        .map(|view| view.id.clone())
}

/// Keep `address` under `name`. A name already held, under the fold, keeps
/// its view and takes the new address; a new name goes to the end of the list.
pub fn save(
    conn: &Connection,
    name: &str,
    address: &str,
    now: i64,
) -> Result<SavedViewSaved, String> {
    let name = checked_name(name)?;
    checked_address(address)?;
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let views = list(&tx)?;
    let id = if let Some(id) = holder_of(&views, &name, None) {
        tx.execute(
            "UPDATE saved_views SET address = ?1, updated_at = ?2 WHERE id = ?3",
            params![address, now, id],
        )
        .map_err(|e| e.to_string())?;
        (id, true)
    } else {
        if views.len() >= MAX_VIEWS {
            return Err(format!("a library keeps at most {MAX_VIEWS} views"));
        }
        let id = format!("view-{}", super::mint_local_activity_id());
        tx.execute(
            "INSERT INTO saved_views (id, name, address, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![id, name, address, views.len() as i64, now],
        )
        .map_err(|e| e.to_string())?;
        (id, false)
    };
    let view = tx
        .query_row(
            "SELECT id, name, address, position, created_at, updated_at
             FROM saved_views WHERE id = ?1",
            [&id.0],
            read,
        )
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(SavedViewSaved {
        view,
        replaced: id.1,
    })
}

/// Put a view a backup carried back at the end of the list, under the id it
/// had. A view already held under that id, or under that name by the fold,
/// is the athlete's newer choice and is kept as it is; a list already full
/// takes no more. Answers whether the row is dealt with, which is false only
/// for a row that breaks the rules and so can never be placed.
pub fn place(
    conn: &Connection,
    id: &str,
    name: &str,
    address: &str,
    (created_at, updated_at): (i64, i64),
) -> Result<bool, String> {
    let (Ok(name), Ok(())) = (checked_name(name), checked_address(address)) else {
        return Ok(false);
    };
    let views = list(conn)?;
    if views.len() < MAX_VIEWS
        && !views.iter().any(|view| view.id == id)
        && holder_of(&views, &name, None).is_none()
    {
        conn.execute(
            "INSERT INTO saved_views (id, name, address, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                id,
                name,
                address,
                views.len() as i64,
                created_at,
                updated_at
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(true)
}

/// Give a view another name. A name another view holds, under the fold, is
/// refused; the view's own name in another case is not.
pub fn rename(conn: &Connection, id: &str, name: &str, now: i64) -> Result<SavedView, String> {
    let name = checked_name(name)?;
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let views = list(&tx)?;
    if !views.iter().any(|view| view.id == id) {
        return Err("no such view".into());
    }
    if holder_of(&views, &name, Some(id)).is_some() {
        return Err("another view has that name".into());
    }
    tx.execute(
        "UPDATE saved_views SET name = ?1, updated_at = ?2 WHERE id = ?3",
        params![name, now, id],
    )
    .map_err(|e| e.to_string())?;
    let view = tx
        .query_row(
            "SELECT id, name, address, position, created_at, updated_at
             FROM saved_views WHERE id = ?1",
            [id],
            read,
        )
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(view)
}

/// Put the views in the order `ids` names. It has to name every view once
/// and nothing else, so a list another browser changed meanwhile is refused
/// rather than half applied.
pub fn reorder(conn: &Connection, ids: &[String]) -> Result<(), String> {
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let mut held: Vec<String> = list(&tx)?.into_iter().map(|view| view.id).collect();
    let mut asked: Vec<String> = ids.to_vec();
    held.sort();
    asked.sort();
    if held != asked {
        return Err("the order has to name every view once".into());
    }
    for (position, id) in ids.iter().enumerate() {
        tx.execute(
            "UPDATE saved_views SET position = ?1 WHERE id = ?2",
            params![position as i64, id],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

/// Take a view out of the list, closing the gap it leaves in the order, and
/// answer the name it had.
pub fn remove(conn: &Connection, id: &str) -> Result<String, String> {
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let name: Option<String> = tx
        .query_row("SELECT name FROM saved_views WHERE id = ?1", [id], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    let Some(name) = name else {
        return Err("no such view".into());
    };
    tx.execute("DELETE FROM saved_views WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    for (position, view) in list(&tx)?.iter().enumerate() {
        tx.execute(
            "UPDATE saved_views SET position = ?1 WHERE id = ?2",
            params![position as i64, view.id],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(name)
}

#[cfg(test)]
#[path = "tests/saved_views.rs"]
mod tests;
