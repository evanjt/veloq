//! The measured columns of a pass, carried across a catalogue rewrite.
//!
//! A detection apply deletes every derived section and writes its junction rows
//! again. The columns a measure fills in afterwards (coverage, lap time, pace,
//! projection and the marks that say a row cannot be measured) each cost a
//! track or stream decode, so taking them again for the whole library on every
//! apply is the largest time cost of the apply. Those columns are a function of
//! the pass (its span and direction), the section line it is measured against
//! and the activity's track and streams. A row whose pass and section line are
//! unchanged keeps them.
//!
//! The track and stream halves are owned where they change: a stored track that
//! differs from the one it replaces clears its rows ([`clear_for_replaced_track`]),
//! and a moved time stream clears the lap columns of its activity.
//!
//! The heart rate and power means of a traversal are a function of the span and
//! the two series alone, so they are carried by activity and span whatever line
//! the section has now. A series written with different bytes clears them
//! (`write_activity_streams`), and one dropped leaves them, since a pruned
//! ride's means cannot be worked out again.

use super::REWRITTEN_SECTION_PREDICATE;
use rusqlite::{Connection, Result as SqlResult, params};
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};

/// What a section line is measured against: the reference triple, the length
/// and the stored polyline. Equal fingerprints mean the same line.
pub(super) struct LineShape<'a> {
    pub reference_activity: Option<&'a str>,
    pub start_index: Option<u64>,
    pub end_index: Option<u64>,
    pub reversed: bool,
    pub distance_meters: f64,
    pub polyline_blob: &'a [u8],
}

impl LineShape<'_> {
    fn fingerprint(&self) -> u64 {
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        self.reference_activity.hash(&mut hasher);
        self.start_index.hash(&mut hasher);
        self.end_index.hash(&mut hasher);
        self.reversed.hash(&mut hasher);
        self.distance_meters.to_bits().hash(&mut hasher);
        self.polyline_blob.hash(&mut hasher);
        hasher.finish()
    }
}

/// The measured columns of one junction row.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) struct PassMeasure {
    pub coverage: Option<f64>,
    pub coverage_empty: bool,
    pub lap_time: Option<f64>,
    pub lap_pace: Option<f64>,
    pub projected_m: Option<f64>,
    pub time_empty: bool,
}

/// A pass inside its section: the span, the direction and the length it was
/// matched at.
#[derive(Hash, PartialEq, Eq)]
pub(super) struct PassKey {
    activity_id: String,
    start_index: i64,
    end_index: i64,
    direction: String,
    distance_bits: u64,
}

impl PassKey {
    pub(super) fn new(
        activity_id: &str,
        start_index: i64,
        end_index: i64,
        direction: &str,
        distance_meters: f64,
    ) -> Self {
        Self {
            activity_id: activity_id.to_owned(),
            start_index,
            end_index,
            direction: direction.to_owned(),
            distance_bits: distance_meters.to_bits(),
        }
    }
}

/// The stored heart rate and power means of one traversal span.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) struct SpanMeans {
    pub heart_rate: Option<f64>,
    pub power: Option<f64>,
}

struct SectionMeasures {
    line: u64,
    passes: HashMap<PassKey, PassMeasure>,
}

/// The measured passes of the derived sections, and the sensor means of the
/// activities whose passes are about to be written, read before the wipe.
#[derive(Default)]
pub(super) struct CarriedMeasures {
    sections: HashMap<String, SectionMeasures>,
    means: HashMap<String, HashMap<(u32, u32), SpanMeans>>,
}

impl CarriedMeasures {
    /// Only the wipe's own sections, the ones the catalogue write put in its
    /// rewrite table, carry a measure across it, and a span's
    /// means are asked for only for an activity whose passes are written, so
    /// the passes of the sections the wipe spares and of every other activity
    /// are not read.
    pub(super) fn capture(conn: &Connection, written: &HashSet<&str>) -> SqlResult<Self> {
        let mut carried = Self::default();
        let mut lines = conn.prepare(&format!(
            "SELECT id, representative_activity_id, rep_start_index, rep_end_index,
                    rep_reversed, distance_meters, polyline_blob
             FROM sections
             WHERE {REWRITTEN_SECTION_PREDICATE}
               AND EXISTS (SELECT 1 FROM section_activities
                           WHERE section_id = sections.id
                             AND (coverage IS NOT NULL OR coverage_empty = 1
                                  OR lap_time IS NOT NULL OR time_empty = 1))"
        ))?;
        let rows = lines.query_map([], |row| {
            let id: String = row.get(0)?;
            let reference: Option<String> = row.get(1)?;
            let blob: Option<Vec<u8>> = row.get(6)?;
            let shape = LineShape {
                reference_activity: reference.as_deref(),
                start_index: row
                    .get::<_, Option<i64>>(2)?
                    .and_then(|i| u64::try_from(i).ok()),
                end_index: row
                    .get::<_, Option<i64>>(3)?
                    .and_then(|i| u64::try_from(i).ok()),
                reversed: row.get(4)?,
                distance_meters: row.get::<_, Option<f64>>(5)?.unwrap_or(f64::NAN),
                polyline_blob: blob.as_deref().unwrap_or_default(),
            };
            Ok((id, shape.fingerprint()))
        })?;
        for row in rows {
            let (id, line) = row?;
            carried.sections.insert(
                id,
                SectionMeasures {
                    line,
                    passes: HashMap::new(),
                },
            );
        }
        drop(lines);

        let mut passes = conn.prepare(&format!(
            "SELECT section_id, activity_id, start_index, end_index, direction,
                    distance_meters, coverage, coverage_empty, lap_time, lap_pace,
                    projected_m, time_empty
             FROM section_activities
             WHERE section_id IN (SELECT id FROM sections WHERE {REWRITTEN_SECTION_PREDICATE})
               AND (coverage IS NOT NULL OR coverage_empty = 1
                    OR lap_time IS NOT NULL OR time_empty = 1)"
        ))?;
        let rows = passes.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                PassKey::new(
                    &row.get::<_, String>(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    &row.get::<_, String>(4)?,
                    row.get(5)?,
                ),
                PassMeasure {
                    coverage: row.get(6)?,
                    coverage_empty: row.get(7)?,
                    lap_time: row.get(8)?,
                    lap_pace: row.get(9)?,
                    projected_m: row.get(10)?,
                    time_empty: row.get(11)?,
                },
            ))
        })?;
        for row in rows {
            let (section_id, key, measure) = row?;
            if let Some(section) = carried.sections.get_mut(&section_id) {
                section.passes.insert(key, measure);
            }
        }
        drop(passes);

        let mut means = conn.prepare(
            "SELECT start_index, end_index, avg_hr, avg_power
             FROM section_activities
             WHERE activity_id = ?1 AND (avg_hr IS NOT NULL OR avg_power IS NOT NULL)",
        )?;
        for &activity_id in written {
            let rows = means.query_map([activity_id], |row| {
                Ok((
                    row.get::<_, u32>(0)?,
                    row.get::<_, u32>(1)?,
                    SpanMeans {
                        heart_rate: row.get(2)?,
                        power: row.get(3)?,
                    },
                ))
            })?;
            for row in rows {
                let (start, end, span) = row?;
                let held = carried
                    .means
                    .entry(activity_id.to_owned())
                    .or_default()
                    .entry((start, end))
                    .or_default();
                held.heart_rate = held.heart_rate.or(span.heart_rate);
                held.power = held.power.or(span.power);
            }
        }
        Ok(carried)
    }

    /// The means a traversal span held at the last write, `None` where it held
    /// neither.
    pub(super) fn span_means(&self, activity_id: &str, span: (u32, u32)) -> Option<SpanMeans> {
        self.means.get(activity_id)?.get(&span).copied()
    }

    /// The measure a pass held, when its section is still on the same line.
    pub(super) fn for_pass(
        &self,
        section_id: &str,
        line: &LineShape<'_>,
        pass: &PassKey,
    ) -> PassMeasure {
        let Some(section) = self.sections.get(section_id) else {
            return PassMeasure::default();
        };
        if section.line != line.fingerprint() {
            return PassMeasure::default();
        }
        section.passes.get(pass).copied().unwrap_or_default()
    }
}

/// Clear what was measured from an activity's track, when the track about to be
/// stored differs from the one stored. A track stored again unchanged leaves
/// its rows alone.
pub(crate) fn clear_for_replaced_track(
    conn: &Connection,
    activity_id: &str,
    track_data: &[u8],
) -> SqlResult<()> {
    conn.execute(
        "UPDATE section_activities
         SET coverage = NULL, coverage_empty = 0, lap_time = NULL, lap_pace = NULL,
             projected_m = NULL, time_empty = 0, avg_hr = NULL, avg_power = NULL
         WHERE activity_id = ?1
           AND EXISTS (SELECT 1 FROM gps_tracks
                       WHERE activity_id = ?1 AND track_data IS NOT ?2)",
        params![activity_id, track_data],
    )?;
    Ok(())
}
