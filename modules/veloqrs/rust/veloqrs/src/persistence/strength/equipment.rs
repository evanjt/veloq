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

/// The field at fault and why, or `None` when the piece can be owned. Loading works in whole
/// grams, so a weight under half a gram is none.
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::PersistentEngine;
    use crate::persistence::record_backup::collect_record_payload;
    use crate::strength::loading::{Bar, BarKind, FixedKind, FixedPiece, PlateStock};

    fn bar(kind: BarKind, weight_kg: f64, count: u32) -> Bar {
        Bar {
            kind,
            weight_kg,
            count,
        }
    }

    fn plate(weight_kg: f64, count: u32) -> PlateStock {
        PlateStock { weight_kg, count }
    }

    fn fixed(kind: FixedKind, weight_kg: f64, count: u32) -> FixedPiece {
        FixedPiece {
            kind,
            weight_kg,
            count,
        }
    }

    /// Bars in an order neither weight nor kind gives, and a plate converted from pounds.
    fn setup() -> EquipmentSetup {
        EquipmentSetup {
            bars: vec![
                bar(BarKind::Barbell, 20.0, 1),
                bar(BarKind::DumbbellHandle, 6.0, 2),
                bar(BarKind::EzBar, 10.0, 1),
            ],
            plates: vec![plate(20.411_656_65, 2), plate(5.0, 8), plate(1.25, 4)],
            fixed: vec![
                fixed(FixedKind::Dumbbell, 12.5, 2),
                fixed(FixedKind::Kettlebell, 16.0, 1),
                fixed(FixedKind::Kettlebell, 12.5, 1),
            ],
        }
    }

    fn other_setup() -> EquipmentSetup {
        EquipmentSetup {
            bars: vec![bar(BarKind::EzBar, 8.0, 1)],
            plates: vec![plate(10.0, 2), plate(5.0, 2)],
            fixed: vec![fixed(FixedKind::Dumbbell, 30.0, 2)],
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_setup_is_read_back_as_stored_until_an_empty_one_replaces_it() {
        let engine = PersistentEngine::in_memory().unwrap();
        assert_eq!(read(&engine.db).unwrap(), EquipmentSetup::default());

        replace(&engine.db, &other_setup()).unwrap();
        replace(&engine.db, &setup()).unwrap();
        assert_eq!(read(&engine.db).unwrap(), setup());

        replace(&engine.db, &EquipmentSetup::default()).unwrap();
        assert_eq!(read(&engine.db).unwrap(), EquipmentSetup::default());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_setup_leaves_the_stored_one_as_it_was() {
        let engine = PersistentEngine::in_memory().unwrap();
        replace(&engine.db, &setup()).unwrap();

        let mut no_plates = other_setup();
        no_plates.plates[1].count = 0;
        assert!(replace(&engine.db, &no_plates).is_err());
        let mut no_fixed = other_setup();
        no_fixed.fixed[0].count = 0;
        assert!(replace(&engine.db, &no_fixed).is_err());

        assert_eq!(read(&engine.db).unwrap(), setup());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_weight_or_count_nobody_can_own_and_a_repeated_piece_are_refused() {
        let engine = PersistentEngine::in_memory().unwrap();
        for weight_kg in [0.0, -5.0, f64::NAN, f64::INFINITY, 0.000_4] {
            let mut bars = other_setup();
            bars.bars[0].weight_kg = weight_kg;
            let mut plates = other_setup();
            plates.plates[0].weight_kg = weight_kg;
            let mut pieces = other_setup();
            pieces.fixed[0].weight_kg = weight_kg;
            for bad in [bars, plates, pieces] {
                assert!(replace(&engine.db, &bad).is_err(), "{bad:?}");
            }
        }
        let mut no_bar = other_setup();
        no_bar.bars[0].count = 0;
        assert!(replace(&engine.db, &no_bar).is_err());

        let mut twice = other_setup();
        twice.plates.push(plate(10.000_1, 2));
        assert!(replace(&engine.db, &twice).is_err());
        let mut twice = other_setup();
        twice.fixed.push(fixed(FixedKind::Dumbbell, 30.0, 1));
        assert!(replace(&engine.db, &twice).is_err());
        assert_eq!(read(&engine.db).unwrap(), EquipmentSetup::default());

        // Two bars alike are two entries, and a weight may be both kinds of fixed piece.
        let mut alike = other_setup();
        alike.bars.push(bar(BarKind::EzBar, 8.0, 1));
        alike.fixed.push(fixed(FixedKind::Kettlebell, 30.0, 1));
        replace(&engine.db, &alike).unwrap();
        assert_eq!(read(&engine.db).unwrap(), alike);
    }

    fn backup_of(engine: &PersistentEngine) -> String {
        serde_json::to_string(&collect_record_payload(&engine.db).unwrap()).unwrap()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_record_backup_carries_the_setup_across_a_restore() {
        let source = PersistentEngine::in_memory().unwrap();
        replace(&source.db, &setup()).unwrap();

        let mut fresh = PersistentEngine::in_memory().unwrap();
        let result = fresh.restore_record_json(&backup_of(&source)).unwrap();
        assert_eq!(result.unplaced, 0);
        assert_eq!(read(&fresh.db).unwrap(), setup());
    }

    /// Two setups merged row by row describe equipment the athlete never had.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_restore_takes_the_backed_up_setup_whole_and_a_backup_without_one_takes_nothing() {
        let source = PersistentEngine::in_memory().unwrap();
        let without = backup_of(&source);
        replace(&source.db, &setup()).unwrap();

        let mut held = PersistentEngine::in_memory().unwrap();
        replace(&held.db, &other_setup()).unwrap();
        held.restore_record_json(&without).unwrap();
        assert_eq!(read(&held.db).unwrap(), other_setup());
        held.restore_record_json(&backup_of(&source)).unwrap();
        assert_eq!(read(&held.db).unwrap(), setup());
    }
}
