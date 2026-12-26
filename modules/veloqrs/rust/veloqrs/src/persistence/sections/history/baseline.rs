//! The birth geometry of every section that pre-dates the ledger, written once
//! on upgrade and again for a salvaged catalogue.

use super::*;

/// `schema_info` key marking the one-off baseline seeding as done.
pub(super) const BASELINE_MARKER_KEY: &str = "section_geometry_baseline_v1";

/// Detector every catalogue that pre-dates the generation marker was cut under.
/// The marker's only writer is a detect, and no shipped build ran one, so a
/// migrating database would otherwise present as having always been current.
pub(super) const PRE_LEDGER_METHOD: &str = "corridor";

/// Digest stamped beside [`PRE_LEDGER_METHOD`]. [`super::super::section_config_digest`]
/// emits 16 hex digits, so this can never collide with a live config.
pub(super) const PRE_LEDGER_DIGEST: &str = "pre-ledger";

/// One section awaiting its birth geometry: the stored line in whichever form
/// it survives in, its earliest member ride, and how many rides it holds.
pub(super) struct PendingBaseline {
    id: String,
    blob: Option<Vec<u8>>,
    json: Option<String>,
    rep_activity_id: Option<String>,
    rep_start: Option<u32>,
    rep_end: Option<u32>,
    rep_reversed: bool,
    at: String,
    activity_count: i64,
}

/// Write the birth geometry of every section that pre-dates the ledger.
///
/// A database upgraded onto the history tables carries sections with no
/// versions and no events, so the first change to any of them has nothing to
/// sit beside. This writes each one's current polyline as version 1, a
/// milestone by construction, and appends one `baseline` event backdated to the
/// section's earliest member ride rather than to upgrade day.
///
/// The row names a triple only when the line was checked against it: a line
/// that is a contiguous slice of its representative activity's stream is
/// `exact` with that half-open range. Any other line was cut by a detector that
/// never recorded which activity it came from, and is `consensus` with a NULL
/// triple, because claiming a triple that was never checked would put a wrong
/// line under a prior-versus-current overlay. Runs once, guarded on [`BASELINE_MARKER_KEY`]; a fresh install
/// marks itself done over an empty catalogue and never seeds.
///
/// Seeding a non-empty catalogue also stamps the generation marker at
/// [`PRE_LEDGER_METHOD`], because the catalogue it just described was cut by
/// that detector and nothing else will ever say so. Without it the first
/// detect under a new detector sees no generation change and the flip goes
/// unexplained for exactly the users the ledger exists for.
///
/// Returns the number of sections seeded and the number skipped for an
/// undecodable or empty polyline.
pub(super) fn pending_baselines_on(
    conn: &rusqlite::Connection,
) -> rusqlite::Result<Vec<PendingBaseline>> {
    // Backdating reads the member rides, so a section whose junction rows are
    // gone falls back to now rather than claiming a date it cannot support.
    let mut stmt = conn.prepare(
        "SELECT s.id, s.polyline_blob, s.polyline_json,
                s.representative_activity_id, s.rep_start_index, s.rep_end_index,
                s.rep_reversed,
                COALESCE(
                    (SELECT datetime(MIN(a.start_date), 'unixepoch')
                     FROM section_activities sa JOIN activities a ON a.id = sa.activity_id
                     WHERE sa.section_id = s.id),
                    datetime('now')),
                (SELECT COUNT(*) FROM section_activities sa WHERE sa.section_id = s.id)
         FROM sections s
         WHERE NOT EXISTS (SELECT 1 FROM section_geometry g WHERE g.section_id = s.id)",
    )?;
    let rows = stmt
        .query_map([], |row| {
            Ok(PendingBaseline {
                id: row.get(0)?,
                blob: row.get(1)?,
                json: row.get(2)?,
                rep_activity_id: row.get(3)?,
                rep_start: row.get(4)?,
                rep_end: row.get(5)?,
                rep_reversed: row.get(6)?,
                at: row.get(7)?,
                activity_count: row.get(8)?,
            })
        })?
        .filter_map(|r| r.ok())
        .collect();
    drop(stmt);
    Ok(rows)
}

/// The half-open range of `activity_id`'s stored stream that `line` is a slice
/// of, whether the line reads it backwards, and the stream's point count, when
/// it is one. A reference the row already carries wins when it reproduces the
/// line, so a stream that holds the line twice does not lose a range that was
/// never ambiguous.
pub(super) fn exact_reference(
    conn: &rusqlite::Connection,
    activity_id: &str,
    stored: Option<(&str, u32, u32, bool)>,
    line: &[GpsPoint],
) -> Option<(String, u32, u32, bool, i64)> {
    let stream = geometry::stream(conn, activity_id)?;
    let (start, end, reversed) = match stored {
        Some((id, start, end, reversed))
            if id == activity_id
                && geometry::slice(&stream, (id, start, end, reversed)).is_some_and(|sliced| {
                    codec::encode_polyline(&sliced) == codec::encode_polyline(line)
                }) =>
        {
            (start, end, reversed)
        }
        _ => geometry::locate_reference(&stream, line)?,
    };
    Some((
        activity_id.to_string(),
        start,
        end,
        reversed,
        stream.len() as i64,
    ))
}

pub(super) fn seed_one_baseline_on(
    conn: &rusqlite::Connection,
    row: PendingBaseline,
    schema_from: i32,
    detector: Option<&str>,
) -> rusqlite::Result<bool> {
    let PendingBaseline {
        id,
        blob,
        json,
        rep_activity_id,
        rep_start,
        rep_end,
        rep_reversed,
        at,
        activity_count,
    } = row;
    let stored_reference =
        geometry::reference(rep_activity_id.as_deref(), rep_start, rep_end, rep_reversed);
    let Ok(polyline) = geometry::line(conn, blob.as_deref(), json.as_deref(), stored_reference)
    else {
        return Ok(false);
    };
    if polyline.is_empty() {
        return Ok(false);
    }
    let exact = rep_activity_id
        .as_deref()
        .and_then(|activity_id| exact_reference(conn, activity_id, stored_reference, &polyline));
    match &exact {
        Some((activity_id, start, end, reversed, point_count)) => conn.execute(
            "INSERT INTO section_geometry
                 (section_id, version, created_at, encoding, blob, milestone,
                  rep_activity_id, rep_start_index, rep_end_index, rep_reversed, source,
                  point_count)
             VALUES (?, 1, ?, ?, X'', 1, ?, ?, ?, ?, ?, ?)",
            params![
                id,
                at,
                ENCODING_QUANTISED,
                activity_id,
                start,
                end,
                reversed,
                SOURCE_EXACT,
                point_count,
            ],
        )?,
        None => conn.execute(
            "INSERT INTO section_geometry
                 (section_id, version, created_at, encoding, blob, milestone, source)
             VALUES (?, 1, ?, ?, ?, 1, ?)",
            params![
                id,
                at,
                ENCODING_QUANTISED,
                codec::encode_polyline(&polyline),
                SOURCE_CONSENSUS,
            ],
        )?,
    };
    let details = serde_json::json!({
        "source": "upgrade",
        "schema_from": schema_from,
        "detector": detector,
        "activity_count": activity_count,
    })
    .to_string();
    write_change_on(
        conn,
        ChangeDraft::new(&id, KIND_BASELINE, Actor::Upgrade)
            .details(Some(details))
            .version(Some(1))
            .at(Some(&at)),
    )?;
    Ok(true)
}

pub(in crate::persistence) fn seed_baseline_geometry_on(
    conn: &rusqlite::Connection,
    schema_from: i32,
) -> rusqlite::Result<(usize, usize)> {
    if schema_info::get(conn, BASELINE_MARKER_KEY)?.is_some() {
        return Ok((0, 0));
    }

    // One transaction over the whole seed, marker included, so a kill mid-run
    // leaves no half-written ledger and the next open starts over.
    let tx = crate::persistence::WriteTxn::begin(conn)?;
    let conn = &*tx;

    let stored_detector = schema_info::get(conn, super::super::CATALOGUE_METHOD_KEY)?;

    let rows = pending_baselines_on(conn)?;

    let detector = stored_detector
        .clone()
        .or_else(|| (!rows.is_empty()).then(|| PRE_LEDGER_METHOD.to_string()));

    let mut seeded = 0usize;
    let mut skipped = 0usize;
    for row in rows {
        if seed_one_baseline_on(conn, row, schema_from, detector.as_deref())? {
            seeded += 1;
        } else {
            skipped += 1;
        }
    }

    // The catalogue just described was cut by the pre-ledger detector, and a
    // save under the live one would otherwise be the first thing to name a
    // generation, hiding the change it is about to make.
    if seeded > 0 && stored_detector.is_none() {
        for (key, value) in [
            (super::super::CATALOGUE_METHOD_KEY, PRE_LEDGER_METHOD),
            (super::super::CATALOGUE_CONFIG_DIGEST_KEY, PRE_LEDGER_DIGEST),
        ] {
            schema_info::set(conn, key, value)?;
        }
    }

    // A name the athlete typed in 0.3.x marks the line as theirs: pin it at
    // the baseline so the first detect under the new detector leaves it whole.
    // The named-intent backfill runs earlier in the same open, so its
    // `ni_bf_<section id>` intents say which rows carried a typed name.
    conn.execute(
        "INSERT OR IGNORE INTO section_pins (section_id, version)
         SELECT s.id, 1
         FROM section_intents i
         JOIN sections s ON s.id = substr(i.id, 7)
         JOIN section_geometry g ON g.section_id = s.id AND g.version = 1
         WHERE i.kind = 'named' AND substr(i.id, 1, 6) = 'ni_bf_'",
        [],
    )?;

    conn.execute(
        "INSERT OR REPLACE INTO schema_info (key, value) VALUES (?, datetime('now'))",
        params![BASELINE_MARKER_KEY],
    )?;
    tx.commit()?;
    Ok((seeded, skipped))
}
