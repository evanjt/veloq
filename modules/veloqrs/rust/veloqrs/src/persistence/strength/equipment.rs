//! The athlete's equipment setup as the library stores it: bars, plates and fixed-weight
//! pieces, always read and written whole. No rows means no setup.

use std::collections::HashSet;

use rusqlite::{Connection, Result as SqlResult, params};
use serde_json::Value;

use crate::error::VeloqError;
use crate::persistence::WriteTxn;
use crate::persistence::record_backup::RecordRow;
use crate::strength::loading::{
    Bar, BarKind, EquipmentSetup, FixedKind, FixedPiece, PlateStock, grams,
};

const BARS: &str = "strength_equipment_bars";
const PLATES: &str = "strength_equipment_plates";
const FIXED: &str = "strength_equipment_fixed";

/// The tables that together hold one setup.
pub(crate) const TABLES: [&str; 3] = [BARS, PLATES, FIXED];

/// The word a bar's row carries for its kind.
fn bar_word(kind: BarKind) -> &'static str {
    match kind {
        BarKind::DumbbellHandle => "dumbbell_handle",
        BarKind::Barbell => "barbell",
        BarKind::EzBar => "ez_bar",
    }
}

fn bar_kind(word: &str) -> Option<BarKind> {
    [BarKind::DumbbellHandle, BarKind::Barbell, BarKind::EzBar]
        .into_iter()
        .find(|kind| bar_word(*kind) == word)
}

/// The word a fixed piece's row carries for its kind.
fn fixed_word(kind: FixedKind) -> &'static str {
    match kind {
        FixedKind::Dumbbell => "dumbbell",
        FixedKind::Kettlebell => "kettlebell",
    }
}

fn fixed_kind(word: &str) -> Option<FixedKind> {
    [FixedKind::Dumbbell, FixedKind::Kettlebell]
        .into_iter()
        .find(|kind| fixed_word(*kind) == word)
}

/// Read as one statement, so a setup replaced meanwhile is never read half old and half new.
const READ: &str = "
    SELECT 0 AS part, '' AS kind_order, position AS place, id, kind, weight_kg, count
        FROM strength_equipment_bars
    UNION ALL
    SELECT 1, '', -weight_kg, 0, '', weight_kg, count FROM strength_equipment_plates
    UNION ALL
    SELECT 2, kind, -weight_kg, 0, kind, weight_kg, count FROM strength_equipment_fixed
    ORDER BY part, kind_order, place, id";

/// The setup the athlete stored, empty when there is none. Bars are in the athlete's order,
/// plates heaviest first, and fixed pieces by kind, then heaviest first.
pub fn read(conn: &Connection) -> SqlResult<EquipmentSetup> {
    let mut setup = EquipmentSetup::default();
    let mut statement = conn.prepare_cached(READ)?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let table = TABLES[usize::from(row.get::<_, u8>("part")?)];
        let kind: String = row.get("kind")?;
        add_piece(
            &mut setup,
            table,
            &kind,
            row.get("weight_kg")?,
            row.get("count")?,
        );
    }
    Ok(setup)
}

/// Add the piece a row of `table` holds. A kind this build does not know is left out.
fn add_piece(setup: &mut EquipmentSetup, table: &str, kind: &str, weight_kg: f64, count: u32) {
    match table {
        BARS => setup.bars.extend(bar_kind(kind).map(|kind| Bar {
            kind,
            weight_kg,
            count,
        })),
        PLATES => setup.plates.push(PlateStock { weight_kg, count }),
        FIXED => setup.fixed.extend(fixed_kind(kind).map(|kind| FixedPiece {
            kind,
            weight_kg,
            count,
        })),
        _ => {}
    }
}

/// The field at fault and why, or `None` when the piece can be owned. A weight that rounds to no
/// whole gram is none.
fn piece_refusal(weight_kg: f64, count: u32) -> Option<(&'static str, String)> {
    if !weight_kg.is_finite() || grams(weight_kg) <= 0 {
        return Some((
            "weightKg",
            format!("{weight_kg} kg is not a positive weight"),
        ));
    }
    (count == 0).then(|| {
        (
            "count",
            format!("{weight_kg} kg is listed with a count of 0"),
        )
    })
}

/// Why `setup` cannot be stored, with the field at fault as a path such as `plates[1].count`.
pub(crate) fn refusal(setup: &EquipmentSetup) -> Option<(String, String)> {
    let pieces = (setup.bars.iter().enumerate())
        .map(|(i, b)| ("bars", i, b.weight_kg, b.count))
        .chain((setup.plates.iter().enumerate()).map(|(i, p)| ("plates", i, p.weight_kg, p.count)))
        .chain((setup.fixed.iter().enumerate()).map(|(i, f)| ("fixed", i, f.weight_kg, f.count)));
    for (list, index, weight_kg, count) in pieces {
        if let Some((field, why)) = piece_refusal(weight_kg, count) {
            return Some((format!("{list}[{index}].{field}"), why));
        }
    }
    let mut plates = HashSet::new();
    if let Some((index, twice)) = setup
        .plates
        .iter()
        .enumerate()
        .find(|(_, plate)| !plates.insert(grams(plate.weight_kg)))
    {
        return Some((
            format!("plates[{index}].weightKg"),
            format!("{} kg plates are listed twice", twice.weight_kg),
        ));
    }
    let mut fixed = HashSet::new();
    let (index, twice) = setup
        .fixed
        .iter()
        .enumerate()
        .find(|(_, piece)| !fixed.insert((fixed_word(piece.kind), grams(piece.weight_kg))))?;
    Some((
        format!("fixed[{index}].weightKg"),
        format!(
            "a {} kg {} is listed twice",
            twice.weight_kg,
            fixed_word(twice.kind)
        ),
    ))
}

fn write(conn: &Connection, setup: &EquipmentSetup) -> SqlResult<()> {
    let tx = WriteTxn::begin(conn)?;
    for table in TABLES {
        tx.execute(&format!("DELETE FROM {table}"), [])?;
    }
    for (position, bar) in setup.bars.iter().enumerate() {
        tx.execute(
            "INSERT INTO strength_equipment_bars (kind, weight_kg, count, position)
             VALUES (?1, ?2, ?3, ?4)",
            params![
                bar_word(bar.kind),
                bar.weight_kg,
                bar.count,
                position as i64
            ],
        )?;
    }
    for plate in &setup.plates {
        tx.execute(
            "INSERT INTO strength_equipment_plates (weight_kg, count) VALUES (?1, ?2)",
            params![plate.weight_kg, plate.count],
        )?;
    }
    for piece in &setup.fixed {
        tx.execute(
            "INSERT INTO strength_equipment_fixed (kind, weight_kg, count) VALUES (?1, ?2, ?3)",
            params![fixed_word(piece.kind), piece.weight_kg, piece.count],
        )?;
    }
    tx.commit()
}

/// Put `setup` in place of the one stored, an empty one to clear it. A weight or count that is
/// not positive, a plate weight listed twice, and a fixed piece of one kind and weight listed
/// twice are refused, and the stored setup stays.
pub fn replace(conn: &Connection, setup: &EquipmentSetup) -> Result<(), VeloqError> {
    if let Some((_, msg)) = refusal(setup) {
        return Err(VeloqError::Refused { msg });
    }
    write(conn, setup).map_err(|e| VeloqError::database(e.to_string()))
}

/// Put the setup a backup carried in place of the one stored. A backup with no equipment row
/// leaves the stored setup, and a row this build cannot read is dropped from the one it places.
pub(crate) fn place(conn: &Connection, rows: &[RecordRow]) -> Result<(), String> {
    let mut setup = EquipmentSetup::default();
    for row in rows {
        let kind = row.values.get("kind").and_then(Value::as_str).unwrap_or("");
        let weight_kg = row.values.get("weight_kg").and_then(Value::as_f64);
        let count = row.values.get("count").and_then(Value::as_u64);
        let (Some(weight_kg), Some(count)) = (weight_kg, count.and_then(|n| u32::try_from(n).ok()))
        else {
            continue;
        };
        if piece_refusal(weight_kg, count).is_some() {
            continue;
        }
        add_piece(&mut setup, &row.table, kind, weight_kg, count);
    }
    if setup == EquipmentSetup::default() {
        return Ok(());
    }
    // A setup the rules refuse whole is not worth the rest of the restore.
    match replace(conn, &setup) {
        Err(VeloqError::Refused { msg }) => {
            log::warn!("[record] Skipped the backed-up equipment setup: {msg}");
            Ok(())
        }
        placed => placed.map_err(|e| e.to_string()),
    }
}
