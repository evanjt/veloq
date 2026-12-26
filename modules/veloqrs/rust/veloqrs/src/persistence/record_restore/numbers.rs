//! The route and section numbers and names a restore holds back, places and
//! releases.

use super::*;

/// The two number stores, each a key column and a number unique across it.
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, serde::Serialize, serde::Deserialize,
)]
pub(super) enum NumberStore {
    Routes,
    Sections,
}

impl NumberStore {
    pub(super) fn table(self) -> &'static str {
        match self {
            NumberStore::Routes => "route_numbers",
            NumberStore::Sections => "section_numbers",
        }
    }

    pub(super) fn key(self) -> &'static str {
        match self {
            NumberStore::Routes => "route_id",
            NumberStore::Sections => "section_id",
        }
    }

    pub(super) fn kind(self) -> &'static str {
        match self {
            NumberStore::Routes => "route",
            NumberStore::Sections => "section",
        }
    }
}

/// What holds a recorded ledger row back in one pass.
#[derive(Default)]
pub(super) struct HeldBack {
    /// Sections whose number waits for ground not cut here yet, which a row
    /// naming one waits for while no section holds its id.
    pub(super) numbers: BTreeSet<String>,
    /// Sections some row of whose ledger waits for its line. A ledger lands
    /// whole and in the record's order, so none of their rows lands yet.
    pub(super) ledgers: BTreeSet<String>,
    /// Sessions the library already holds. A session is placed whole or not at
    /// all, so every row of one of these keeps the library's copy.
    pub(super) sessions: BTreeSet<String>,
}

/// Where [`PersistentEngine::named_section`] puts a recorded ledger row.
pub(super) enum Named {
    /// On the section under this id, live or gone.
    Here(String),
    /// Nowhere yet: see [`HeldBack`].
    Waiting,
    /// On the section the row's ground resolves to.
    ByGround,
}

/// What became of a restored route name in one pass.
pub(super) enum NamePlacement {
    Placed,
    /// Its route already took another restored name, or another route shows
    /// the name, so it is not restored.
    Merged,
    Waiting,
}

/// The route names of one pass, resolved before any is written, so the
/// closest match to a route wins wherever it sits in the record.
pub(super) struct RouteNameClaims {
    /// The local route and the name of each resolvable row, by record index.
    pub(super) rows: BTreeMap<usize, (String, String)>,
    /// Each claimed route's closest match and the index of the row holding it.
    pub(super) winners: BTreeMap<String, (RouteMatch, usize)>,
}

pub(super) fn route_name_claims(
    conn: &Connection,
    entries: &[RecordRow],
) -> Result<RouteNameClaims, String> {
    let mut claims = RouteNameClaims {
        rows: BTreeMap::new(),
        winners: BTreeMap::new(),
    };
    for (index, row) in entries.iter().enumerate() {
        if row.table != "route_names" {
            continue;
        }
        let (Some(name), Some(ground)) = (string(&row.values, "custom_name"), row.ground.as_ref())
        else {
            continue;
        };
        let Some((route_id, rank)) = route_group_match(conn, ground, &|_| false)? else {
            continue;
        };
        // Ties go to the earlier row, so only a strictly closer match replaces it.
        if claims
            .winners
            .get(&route_id)
            .is_none_or(|(best, _)| rank > *best)
        {
            claims.winners.insert(route_id.clone(), (rank, index));
        }
        claims.rows.insert(index, (route_id, name.to_string()));
    }
    Ok(claims)
}

/// The local routes an earlier pass of this restore gave a name, and the name.
pub(super) fn restored_names_from_conn(
    conn: &Connection,
) -> Result<BTreeMap<String, String>, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            [RESTORED_NAMES_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match raw {
        Some(raw) if !raw.is_empty() => {
            serde_json::from_str(&raw).map_err(|e| format!("Unreadable {RESTORED_NAMES_KEY}: {e}"))
        }
        _ => Ok(BTreeMap::new()),
    }
}

/// Delete the number a waiting row held under its record key, so the number
/// can be given out again.
pub(super) fn release_held_number(conn: &Connection, row: &RecordRow) -> Result<(), String> {
    let Some((store, source_id, _)) = number_row(row) else {
        return Ok(());
    };
    let held = format!("{HELD_NUMBER_PREFIX}{}:{source_id}", store.kind());
    conn.execute(
        &format!("DELETE FROM {} WHERE {} = ?1", store.table(), store.key()),
        [held],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Whether a restore is still landing the rides its record was cut from.
/// Until it has, every change a detect finds is one the record's ledger
/// already tells, so a detect writes no ledger row or version.
pub(crate) fn replaying(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM settings WHERE key = ?1)",
        [REPLAY_KEY],
        |r| r.get(0),
    )
}

/// The sections a section number looks among: a hand-cut's among hand-cuts,
/// any other among detected ones.
pub(super) fn number_scope(row: &RecordRow) -> MatchScope {
    if string(&row.values, "section_type") == Some("custom") {
        MatchScope::Custom
    } else {
        MatchScope::Auto
    }
}

/// Whether `row` is the number of a section the backed-up library no longer
/// held: a record puts the section's type on the number of every section it
/// holds.
pub(super) fn is_retired_section_number(row: &RecordRow) -> bool {
    row.table == "section_numbers" && string(&row.values, "section_type").is_none()
}

/// Whether `row` is a ledger row, which lands on the section holding the id
/// it names.
pub(super) fn names_section_by_id(row: &RecordRow) -> bool {
    row.table == "section_history"
}

/// Every section id the record's numbers, ledger, pins and forced matches
/// name.
pub(super) fn recorded_section_ids(entries: &[RecordRow]) -> BTreeSet<String> {
    entries
        .iter()
        .filter(|row| {
            matches!(
                row.table.as_str(),
                "section_numbers"
                    | "section_history"
                    | "section_pins"
                    | "section_forced_matches"
                    | "watch_section_choices"
            )
        })
        .filter_map(|row| string(&row.values, "section_id"))
        .filter(|id| !id.starts_with(HELD_NUMBER_PREFIX))
        .map(str::to_owned)
        .collect()
}

pub(super) fn is_number_row(row: &RecordRow) -> bool {
    matches!(row.table.as_str(), "section_numbers" | "route_numbers")
}

/// The highest number a restore places. A row carrying a larger one places
/// nothing, and its ground takes a fresh number when it forms.
pub(super) const MAX_RESTORED_NUMBER: u32 = 1_000_000;

/// The store, the backed-up library's id and the number as the record wrote
/// it, when the row names a store and id and carries a positive whole number.
pub(super) fn recorded_number_row(row: &RecordRow) -> Option<(NumberStore, &str, i64)> {
    let store = match row.table.as_str() {
        "route_numbers" => NumberStore::Routes,
        "section_numbers" => NumberStore::Sections,
        _ => return None,
    };
    let id = string(&row.values, store.key())?;
    let number = integer(&row.values, "number").filter(|n| *n > 0)?;
    Some((store, id, number))
}

/// The store, the backed-up library's id and the number a number row places,
/// which is at most [`MAX_RESTORED_NUMBER`].
pub(super) fn number_row(row: &RecordRow) -> Option<(NumberStore, &str, u32)> {
    let (store, id, number) = recorded_number_row(row)?;
    let number = u32::try_from(number)
        .ok()
        .filter(|n| *n <= MAX_RESTORED_NUMBER)?;
    Some((store, id, number))
}

/// The local rows an earlier pass gave a restored number, less any that has
/// since lost it.
pub(super) fn restored_numbers_from_conn(
    conn: &Connection,
) -> Result<BTreeMap<(NumberStore, String), u32>, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            [RESTORED_NUMBERS_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some(raw) = raw.filter(|raw| !raw.is_empty()) else {
        return Ok(BTreeMap::new());
    };
    let placed: Vec<(NumberStore, String, u32)> = serde_json::from_str(&raw)
        .map_err(|e| format!("Unreadable {RESTORED_NUMBERS_KEY}: {e}"))?;
    let mut numbered = BTreeMap::new();
    for (store, local, number) in placed {
        let holds: Option<u32> = conn
            .query_row(
                &format!(
                    "SELECT number FROM {} WHERE {} = ?1",
                    store.table(),
                    store.key()
                ),
                [&local],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if holds == Some(number) {
            numbered.insert((store, local), number);
        }
    }
    Ok(numbered)
}

/// Take the detected sections out and reload the list, giving up the numbers
/// of the ones that went. True when any section was removed.
pub(super) fn replace_detected_sections(engine: &mut PersistentEngine) -> Result<bool, String> {
    let removed =
        super::super::sections::wipe_detected_sections(&engine.db).map_err(|e| e.to_string())? > 0;
    if removed {
        engine.load_sections().map_err(|e| e.to_string())?;
        forget_numbers_of_gone_sections(&engine.db)?;
    }
    Ok(removed)
}

/// Give up the numbers of sections this library no longer holds, the ones a
/// restore that replaces its catalogue is about to number again from the
/// record. A number outlives its section so detection never reissues it, but
/// the restored catalogue brings the numbering of the library it was backed up
/// from, and a number kept for a section only this library knew would stand in
/// its place beside it. A number held for restored ground not placed yet, and
/// one for an id an earlier restore keeps, stay.
pub(super) fn forget_numbers_of_gone_sections(conn: &Connection) -> Result<usize, String> {
    let kept = super::super::kept_ids::kept_ids(conn)
        .map_err(|e| e.to_string())?
        .sections;
    let mut stmt = conn
        .prepare(
            "SELECT section_id FROM section_numbers
             WHERE section_id NOT IN (SELECT id FROM sections)",
        )
        .map_err(|e| e.to_string())?;
    let gone: Vec<String> = stmt
        .query_map([], |row| row.get(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    let mut forgotten = 0;
    for id in gone
        .iter()
        .filter(|id| !id.starts_with(HELD_NUMBER_PREFIX) && !kept.contains(*id))
    {
        forgotten += conn
            .execute("DELETE FROM section_numbers WHERE section_id = ?1", [id])
            .map_err(|e| e.to_string())?;
    }
    Ok(forgotten)
}

/// Make `holder` the one holder of `number`, giving up any number it held,
/// and move whoever held `number` to the lowest number nobody holds.
pub(super) fn hold_number(
    conn: &Connection,
    store: NumberStore,
    holder: &str,
    number: u32,
) -> Result<(), String> {
    let (table, key) = (store.table(), store.key());
    let current: Option<String> = conn
        .query_row(
            &format!("SELECT {key} FROM {table} WHERE number = ?1"),
            [number],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if current.as_deref() == Some(holder) {
        return Ok(());
    }
    conn.execute(&format!("DELETE FROM {table} WHERE {key} = ?1"), [holder])
        .map_err(|e| e.to_string())?;
    if let Some(current) = current {
        let fresh = lowest_free_number(conn, store)?;
        conn.execute(
            &format!("UPDATE {table} SET number = ?1 WHERE {key} = ?2"),
            params![fresh, current],
        )
        .map_err(|e| e.to_string())?;
    }
    conn.execute(
        &format!("INSERT INTO {table} ({key}, number) VALUES (?1, ?2)"),
        params![holder, number],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub(super) fn lowest_free_number(conn: &Connection, store: NumberStore) -> Result<u32, String> {
    let mut stmt = conn
        .prepare(&format!(
            "SELECT number FROM {} ORDER BY number",
            store.table()
        ))
        .map_err(|e| e.to_string())?;
    let held = stmt
        .query_map([], |row| row.get::<_, u32>(0))
        .map_err(|e| e.to_string())?;
    let mut candidate = 1;
    for number in held {
        let number = number.map_err(|e| e.to_string())?;
        if number > candidate {
            break;
        }
        candidate = number + 1;
    }
    Ok(candidate)
}
