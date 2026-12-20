//! Catalogue ranking: the interestingness score on every visible section,
//! pooled across the catalogue and within the section's sport, written
//! back as columns beside the profile the detector computed.

use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{Result as SqlResult, Row, params};
use tracematch::{
    Direction, Enrichment, GpsPoint, RankCandidate, RankFeatures, RankMember, RankOuting,
    RankTraversal, SectionClass,
};

use crate::persistence::PersistentEngine;

/// Rankings that read the tracks on the caller's engine lock rather than on a
/// connection of the worker's own. A work counter for the tests that hold a
/// path to the off-lock shape.
pub(crate) static LOCKED_RANK_PASSES: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);

/// How many rankings have read the tracks under the engine lock since process
/// start.
pub fn locked_rank_passes() -> usize {
    LOCKED_RANK_PASSES.load(std::sync::atomic::Ordering::SeqCst)
}

/// Read the profile columns: gain and grade at `gain_idx`, the rest of the
/// enrichment from `base` in migration order.
pub(crate) fn enrichment_from_row(
    row: &Row,
    gain_idx: usize,
    base: usize,
) -> SqlResult<Enrichment> {
    Ok(Enrichment {
        elevation_gain_m: row.get(gain_idx)?,
        avg_grade_percent: row.get(gain_idx + 1)?,
        elevation_loss_m: row.get(base)?,
        max_grade_percent: row.get(base + 1)?,
        straightness: row.get(base + 2)?,
        klass: row
            .get::<_, Option<String>>(base + 3)?
            .as_deref()
            .and_then(SectionClass::parse),
        is_lift: row.get::<_, Option<i32>>(base + 4)?.unwrap_or(0) != 0,
    })
}

/// Read the two score columns from `base`. Only the scores persist; the
/// feature breakdown is recomputed by the next rank.
pub(crate) fn rank_from_row(row: &Row, base: usize) -> SqlResult<Option<RankFeatures>> {
    let score: Option<f64> = row.get(base)?;
    let sport_score: Option<f64> = row.get(base + 1)?;
    Ok(score.map(|score| RankFeatures {
        score,
        sport_score: sport_score.unwrap_or(score),
        ..Default::default()
    }))
}

/// Whether any value the line alone decides is missing from `e`.
fn lacks_profile(e: &Enrichment) -> bool {
    e.elevation_gain_m.is_none()
        || e.avg_grade_percent.is_none()
        || e.elevation_loss_m.is_none()
        || e.max_grade_percent.is_none()
        || e.straightness.is_none()
        || e.klass.is_none()
}

/// Take each value `stored` lacks from `computed`, keeping every stored value
/// and the stored lift flag.
fn fill_profile(stored: &mut Enrichment, computed: Enrichment) {
    stored.elevation_gain_m = stored.elevation_gain_m.or(computed.elevation_gain_m);
    stored.avg_grade_percent = stored.avg_grade_percent.or(computed.avg_grade_percent);
    stored.elevation_loss_m = stored.elevation_loss_m.or(computed.elevation_loss_m);
    stored.max_grade_percent = stored.max_grade_percent.or(computed.max_grade_percent);
    stored.straightness = stored.straightness.or(computed.straightness);
    stored.klass = stored.klass.or(computed.klass);
}

/// Rank of `v` in a sorted sample, 0..1, ties at their midpoint.
fn percentile(sorted: &[f64], v: f64) -> f64 {
    if sorted.is_empty() {
        return 0.5;
    }
    let below = sorted.partition_point(|&x| x < v);
    let equal = sorted[below..].iter().take_while(|&&x| x == v).count();
    (below as f64 + 0.5 * equal as f64) / sorted.len() as f64
}

/// Epoch seconds to a civil date, `YYYY-MM-DD`.
fn iso_date(epoch: i64) -> String {
    let z = epoch.div_euclid(86_400) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

impl PersistentEngine {
    fn unflagged_lift_ids(&self) -> SqlResult<HashSet<String>> {
        let mut stmt = self
            .db
            .prepare("SELECT id FROM section_intents WHERE kind = 'lift'")?;
        let ids = stmt
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<SqlResult<HashSet<_>>>()?;
        Ok(ids)
    }

    pub(super) fn apply_lift_intents_to_memory(&mut self) -> SqlResult<()> {
        let unflagged = self.unflagged_lift_ids()?;
        let lifted: Vec<usize> = self
            .sections
            .iter()
            .enumerate()
            .filter(|(_, s)| s.enrichment.is_lift && unflagged.contains(&s.id))
            .map(|(idx, _)| idx)
            .collect();
        let changed: Vec<String> = lifted
            .iter()
            .map(|&idx| self.sections[idx].id.clone())
            .collect();
        self.edit_sections(lifted, |_, section| section.enrichment.is_lift = false);
        for id in changed {
            self.invalidate_section_cache(&id);
        }
        Ok(())
    }

    /// The stored profile and scores of one section, defaults when the row
    /// predates the columns.
    pub(super) fn read_enrichment(&self, section_id: &str) -> (Enrichment, Option<RankFeatures>) {
        self.db
            .query_row(
                "SELECT elevation_gain_m, avg_grade_percent, elevation_loss_m, max_grade_percent,
                        straightness, klass, is_lift, rank_score, sport_rank_score
                 FROM sections WHERE id = ?",
                params![section_id],
                |row| Ok((enrichment_from_row(row, 0, 2)?, rank_from_row(row, 7)?)),
            )
            .unwrap_or_default()
    }

    /// Re-rank every visible section from the stored passes, tracks and
    /// dates: a pooled score and a within-sport score, both percentiles.
    /// The whole pass runs on the caller's lock; a worker that holds a
    /// connection of its own takes the plan, computes on that connection and
    /// writes the result back, which keeps the track reads off the lock.
    pub(crate) fn rank_catalogue(&mut self) -> SqlResult<()> {
        let Some(plan) = self.rank_plan() else {
            return Ok(());
        };
        LOCKED_RANK_PASSES.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let ranked = plan.compute(&self.db)?;
        self.write_rank(ranked)
    }

    /// The catalogue as ranking needs it, or none when there is nothing to
    /// rank. Copies only the section lines, not any track.
    pub(crate) fn rank_plan(&self) -> Option<RankPlan> {
        if self.sections.is_empty() {
            return None;
        }
        Some(RankPlan {
            sections: self
                .sections
                .iter()
                .map(|s| RankSection {
                    id: s.id.clone(),
                    polyline: s.polyline.clone(),
                    distance_meters: s.distance_meters,
                    sport_type: s.sport_type.clone(),
                    enrichment: s.enrichment.clone(),
                })
                .collect(),
            proximity: self.section_config.proximity_threshold,
        })
    }

    /// Persist and adopt a ranking computed from an earlier plan.
    ///
    /// The scores describe the catalogue the plan was taken from. A section
    /// that was deleted or redrawn since is skipped, and so keeps the score it
    /// had, because a score for a line that no longer exists would describe
    /// nothing. A section added since has no score until the next ranking, the
    /// state every newly detected section is in until ranking has run.
    pub(crate) fn write_rank(&mut self, ranked: Vec<RankedSection>) -> SqlResult<()> {
        let unflagged_lifts = self.unflagged_lift_ids()?;
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let mut applied: Vec<(usize, RankedSection)> = Vec::with_capacity(ranked.len());
        {
            let mut stmt = tx.prepare(&format!(
                "UPDATE sections SET elevation_gain_m = COALESCE(elevation_gain_m, ?),
                        avg_grade_percent = COALESCE(avg_grade_percent, ?),
                        elevation_loss_m = ?, max_grade_percent = ?, straightness = ?,
                        klass = ?, is_lift = {IS_LIFT_UNLESS_UNFLAGGED}, rank_score = ?,
                        sport_rank_score = ?
                 WHERE id = ?"
            ))?;
            // A section deleted since the plan was taken has no measure to
            // keep: its measure left with it.
            let mut keep_measure = tx.prepare(
                "INSERT OR REPLACE INTO section_rank_measures (section_id, inputs, apex, converge)
                 SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM sections WHERE id = ?1)",
            )?;
            for r in ranked {
                // A measure stands on the inputs its digest names, so one taken
                // from a line redrawn since is kept and simply not matched.
                if r.measure.fresh {
                    keep_measure.execute(params![
                        r.id,
                        r.measure.inputs,
                        r.measure.apex,
                        r.measure.converge,
                    ])?;
                }
                let Some(idx) = self.sections.iter().position(|s| {
                    s.id == r.id
                        && s.polyline.len() == r.polyline_len
                        && s.distance_meters == r.distance_meters
                }) else {
                    continue;
                };
                let mut enrichment = r.enrichment.clone();
                if unflagged_lifts.contains(&r.id) {
                    enrichment.is_lift = false;
                }
                // A section whose profile and scores came out as it holds them
                // is not written, so a ranking that moves one section's scores
                // writes one row and marks no other section as changed.
                let held = &self.sections[idx];
                let unchanged = held.enrichment == enrichment
                    && held.rank.as_ref().is_some_and(|rank| {
                        rank.score == r.rank.score && rank.sport_score == r.rank.sport_score
                    });
                if unchanged {
                    applied.push((idx, RankedSection { enrichment, ..r }));
                    continue;
                }
                stmt.execute(params![
                    enrichment.elevation_gain_m,
                    enrichment.avg_grade_percent,
                    enrichment.elevation_loss_m,
                    enrichment.max_grade_percent,
                    enrichment.straightness,
                    enrichment.klass.map(SectionClass::as_str),
                    r.id,
                    i32::from(enrichment.is_lift),
                    r.rank.score,
                    r.rank.sport_score,
                    r.id,
                ])?;
                applied.push((idx, RankedSection { enrichment, ..r }));
            }
        }
        tx.commit()?;
        let ranked: HashMap<usize, RankedSection> = applied.into_iter().collect();
        let indices: Vec<usize> = ranked.keys().copied().collect();
        self.edit_sections(indices, |idx, s| {
            let r = &ranked[&idx];
            s.enrichment = r.enrichment.clone();
            s.rank = Some(r.rank.clone());
        });
        Ok(())
    }
}

/// One section's line and profile, as ranking reads them.
pub(crate) struct RankSection {
    id: String,
    polyline: Vec<GpsPoint>,
    distance_meters: f64,
    sport_type: String,
    enrichment: Enrichment,
}

/// A catalogue snapshot ranking is computed from.
pub(crate) struct RankPlan {
    sections: Vec<RankSection>,
    proximity: f64,
}

/// One section's computed profile and scores, with the line they describe.
pub(crate) struct RankedSection {
    id: String,
    polyline_len: usize,
    distance_meters: f64,
    enrichment: Enrichment,
    rank: RankFeatures,
    measure: TrackMeasure,
}

impl RankPlan {
    /// Compute the pooled and within-sport scores from the stored passes,
    /// tracks and dates on `conn`. A section loaded with part of its profile
    /// missing (a row older than the columns, or one an earlier ranking wrote
    /// only in part) has the missing values computed here from its own line.
    /// A stored value stays, and so does the stored lift flag, which only the
    /// detector decides. Effort per pass is the pass's average heart rate as a
    /// percentile of the athlete's own activities in that sport; a pass
    /// without one sits at neutral.
    ///
    /// Only two features read a track, and each is measured section by
    /// section, holding the tracks of that section's riders and of no other.
    /// A section whose stored measure was taken from the same line, passes and
    /// tracks is not measured again. The rest of the features are measured
    /// over the whole catalogue at once, from the passes and dates alone.
    pub(crate) fn compute(mut self, conn: &rusqlite::Connection) -> SqlResult<Vec<RankedSection>> {
        for s in self.sections.iter_mut() {
            if lacks_profile(&s.enrichment) && s.polyline.len() >= 2 {
                fill_profile(
                    &mut s.enrichment,
                    tracematch::enrich(&s.polyline, s.distance_meters),
                );
            }
        }

        let mut norms: HashMap<String, Vec<f64>> = HashMap::new();
        {
            let mut stmt = conn.prepare(
                "SELECT sport_type, avg_hr FROM activity_metrics WHERE avg_hr IS NOT NULL",
            )?;
            for r in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?)))? {
                let (sport, hr) = r?;
                norms.entry(sport).or_default().push(hr);
            }
        }
        for v in norms.values_mut() {
            v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        }

        let mut meta: HashMap<String, (String, Option<String>)> = HashMap::new();
        {
            let sport = crate::persistence::records::activity_sport_sql();
            let mut stmt = conn.prepare(&format!(
                "SELECT a.id, {sport}, a.start_date
                 FROM activities a LEFT JOIN activity_metrics am ON am.activity_id = a.id"
            ))?;
            for r in stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<i64>>(2)?,
                ))
            })? {
                let (id, sport, start) = r?;
                let date = start.filter(|&s| s > 0).map(iso_date);
                meta.insert(id, (sport, date));
            }
        }

        // Riders in id order, so a section's features are summed in one order
        // on every ranking and a stored measure is comparable with a new one.
        let mut passes: HashMap<String, BTreeMap<String, Vec<RankTraversal>>> = HashMap::new();
        {
            let mut stmt = conn.prepare(&format!(
                "SELECT sa.section_id, sa.activity_id, sa.direction, sa.start_index,
                        sa.end_index, sa.avg_hr
                 FROM section_activities sa JOIN sections s ON s.id = sa.section_id
                 WHERE sa.excluded = 0{}
                 ORDER BY sa.section_id, sa.activity_id, sa.start_index, sa.end_index",
                crate::persistence::records::complete_traversal_clause("sa", "s")
            ))?;
            for r in stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, Option<f64>>(5)?,
                ))
            })? {
                let (sid, aid, dir, start, end, hr) = r?;
                let effort = hr.and_then(|h| {
                    let sport = meta.get(&aid).map(|m| m.0.as_str())?;
                    norms.get(sport).map(|n| percentile(n, h))
                });
                passes
                    .entry(sid)
                    .or_default()
                    .entry(aid)
                    .or_default()
                    .push(RankTraversal {
                        start: start.max(0) as usize,
                        end: end.max(0) as usize,
                        direction: match dir.as_str() {
                            "reverse" => Direction::Reverse,
                            "partial" => Direction::Partial,
                            _ => Direction::Same,
                        },
                        effort,
                    });
            }
        }

        let needed: HashSet<&str> = passes
            .values()
            .flat_map(|m| m.keys().map(String::as_str))
            .collect();
        let stored_tracks = stored_track_sizes(conn, &needed)?;
        let measures = self.measures(conn, &passes, &meta, &stored_tracks)?;

        let candidates: Vec<RankCandidate> = self
            .sections
            .iter()
            .map(|s| RankCandidate {
                id: &s.id,
                polyline: &s.polyline,
                distance_meters: s.distance_meters,
                members: passes.get(&s.id).map(rank_members).unwrap_or_default(),
            })
            .collect();
        // Every rider with a stored track, by date and with no points: the
        // dates decide the months, the recency and the newest outing the
        // recency counts from, and no feature they feed reads a point.
        let dated: HashMap<String, RankOuting> = stored_tracks
            .keys()
            .map(|id| {
                (
                    (*id).to_string(),
                    RankOuting {
                        date: meta.get(*id).and_then(|m| m.1.as_deref()),
                        points: &[],
                    },
                )
            })
            .collect();
        // The pooled and per-sport scores are two percentiles over the same
        // measurements, so the features are measured once for both.
        let mut measured = tracematch::rank_features(&candidates, &dated, self.proximity, None);
        for ((_, f), m) in measured.iter_mut().zip(&measures) {
            f.apex = m.apex;
            f.converge = m.converge;
        }
        let features: HashMap<&str, &RankFeatures> =
            measured.iter().map(|(id, f)| (id.as_str(), f)).collect();

        let mut pooled_scored = measured.clone();
        tracematch::score_features(&mut pooled_scored);
        let pooled: HashMap<String, RankFeatures> = pooled_scored.into_iter().collect();

        let mut by_sport: HashMap<&str, Vec<(String, RankFeatures)>> = HashMap::new();
        for (c, s) in candidates.iter().zip(&self.sections) {
            let Some(f) = features.get(c.id) else {
                continue;
            };
            by_sport
                .entry(s.sport_type.as_str())
                .or_default()
                .push((c.id.to_string(), (*f).clone()));
        }
        let mut sport_scores: HashMap<String, f64> = HashMap::new();
        for group in by_sport.values_mut() {
            tracematch::score_features(group);
            for (id, f) in group.drain(..) {
                sport_scores.insert(id, f.score);
            }
        }

        Ok(self
            .sections
            .iter()
            .zip(measures)
            .map(|(s, measure)| {
                let mut rank = pooled.get(&s.id).cloned().unwrap_or_default();
                rank.sport_score = sport_scores.get(&s.id).copied().unwrap_or(rank.score);
                RankedSection {
                    id: s.id.clone(),
                    polyline_len: s.polyline.len(),
                    distance_meters: s.distance_meters,
                    enrichment: s.enrichment.clone(),
                    rank,
                    measure,
                }
            })
            .collect())
    }

    /// The track measures of every section, in section order: the stored one
    /// where it was taken from the same inputs, else one taken now.
    ///
    /// A section is measured holding its own riders' tracks. A track stays
    /// read while a section still to be measured is ridden by it, and the
    /// lot is let go once more than [`HELD_TRACK_POINTS`] are held, so the
    /// peak is bounded by that and one section's riders, never by the
    /// library.
    fn measures(
        &self,
        conn: &rusqlite::Connection,
        passes: &HashMap<String, BTreeMap<String, Vec<RankTraversal>>>,
        meta: &HashMap<String, (String, Option<String>)>,
        stored_tracks: &HashMap<&str, (i64, i64)>,
    ) -> SqlResult<Vec<TrackMeasure>> {
        let no_riders = BTreeMap::new();
        let riders = |s: &RankSection| passes.get(&s.id).unwrap_or(&no_riders);
        let stored = stored_measures(conn)?;
        let mut out: Vec<TrackMeasure> = Vec::with_capacity(self.sections.len());
        let mut owed: Vec<usize> = Vec::new();
        for (idx, s) in self.sections.iter().enumerate() {
            let inputs = measure_inputs(s, riders(s), stored_tracks, self.proximity);
            match stored.get(s.id.as_str()) {
                Some(m) if m.inputs == inputs => out.push(TrackMeasure {
                    fresh: false,
                    ..m.clone()
                }),
                _ => {
                    out.push(TrackMeasure {
                        inputs,
                        apex: 0.0,
                        converge: 0.0,
                        fresh: true,
                    });
                    owed.push(idx);
                }
            }
        }

        // Sections on the same ground in turn, so a rider shared by
        // neighbours is read once while the shelf has room.
        owed.sort_by_key(|&idx| (ground_cell(&self.sections[idx].polyline), idx));
        let mut rides_left: HashMap<&str, usize> = HashMap::new();
        for &idx in &owed {
            for aid in riders(&self.sections[idx]).keys() {
                *rides_left.entry(aid.as_str()).or_default() += 1;
            }
        }
        let mut shelf: HashMap<&str, Vec<GpsPoint>> = HashMap::new();
        let mut held_points = 0usize;
        for idx in owed {
            let s = &self.sections[idx];
            let by_activity = riders(s);
            for aid in by_activity.keys() {
                let aid = aid.as_str();
                if shelf.contains_key(aid) || !stored_tracks.contains_key(aid) {
                    continue;
                }
                let points = match crate::persistence::codec::read_track(conn, aid) {
                    crate::persistence::codec::TrackRead::Present(points) => points,
                    _ => Vec::new(),
                };
                held_points += points.len();
                shelf.insert(aid, points);
            }
            let outings: HashMap<String, RankOuting> = by_activity
                .keys()
                .filter_map(|aid| {
                    let points = shelf.get(aid.as_str())?;
                    Some((
                        aid.clone(),
                        RankOuting {
                            date: meta.get(aid).and_then(|m| m.1.as_deref()),
                            points,
                        },
                    ))
                })
                .collect();
            let candidate = RankCandidate {
                id: &s.id,
                polyline: &s.polyline,
                distance_meters: s.distance_meters,
                members: rank_members(by_activity),
            };
            let features = tracematch::rank_features(
                std::slice::from_ref(&candidate),
                &outings,
                self.proximity,
                None,
            );
            drop(outings);
            if let Some((_, f)) = features.first() {
                out[idx].apex = f.apex;
                out[idx].converge = f.converge;
            }
            SECTIONS_MEASURED.with(|n| n.set(n.get() + 1));

            for aid in by_activity.keys() {
                let aid = aid.as_str();
                let left = rides_left.get_mut(aid).map_or(0, |n| {
                    *n -= 1;
                    *n
                });
                if left == 0
                    && let Some(points) = shelf.remove(aid)
                {
                    held_points -= points.len();
                }
            }
            if held_points > HELD_TRACK_POINTS {
                shelf.clear();
                held_points = 0;
            }
        }
        Ok(out)
    }
}

/// A section's riders as ranking reads them, in id order.
fn rank_members(riders: &BTreeMap<String, Vec<RankTraversal>>) -> Vec<RankMember<'_>> {
    riders
        .iter()
        .map(|(aid, traversals)| RankMember {
            activity_id: aid,
            traversals: traversals.clone(),
        })
        .collect()
}

/// The track points ranking holds at once across sections: about 8 MB of
/// fixes. One section's riders are held whatever their size.
const HELD_TRACK_POINTS: usize = 250_000;

thread_local! {
    /// Sections measured from their riders' tracks on this thread, a work
    /// counter for the tests that hold a ranking to measuring only what
    /// changed.
    static SECTIONS_MEASURED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// How many sections this thread has measured from tracks.
#[cfg(test)]
pub(crate) fn sections_measured_on_this_thread() -> usize {
    SECTIONS_MEASURED.with(std::cell::Cell::get)
}

/// The two features of a section that read its riders' tracks, and the digest
/// of what they were measured from.
#[derive(Clone)]
pub(crate) struct TrackMeasure {
    inputs: Vec<u8>,
    apex: f64,
    converge: f64,
    /// Measured by this ranking, so owed a write.
    fresh: bool,
}

/// The point count and byte length of each stored track among `wanted`. A
/// ride with a stored track is one ranking dates, and its size stands for the
/// track in a measure's digest.
fn stored_track_sizes<'a>(
    conn: &rusqlite::Connection,
    wanted: &HashSet<&'a str>,
) -> SqlResult<HashMap<&'a str, (i64, i64)>> {
    let mut stmt =
        conn.prepare("SELECT activity_id, point_count, length(track_data) FROM gps_tracks")?;
    let mut out = HashMap::with_capacity(wanted.len());
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        if let Some(&id) = wanted.get(id.as_str()) {
            out.insert(id, (row.get(1)?, row.get(2)?));
        }
    }
    Ok(out)
}

/// The measures earlier rankings stored, by section.
fn stored_measures(conn: &rusqlite::Connection) -> SqlResult<HashMap<String, TrackMeasure>> {
    let mut stmt =
        conn.prepare("SELECT section_id, inputs, apex, converge FROM section_rank_measures")?;
    stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            TrackMeasure {
                inputs: r.get(1)?,
                apex: r.get(2)?,
                converge: r.get(3)?,
                fresh: false,
            },
        ))
    })?
    .collect()
}

/// The digest of everything a section's track measures read: the proximity,
/// the line's positions, and for each rider in id order its passes' indices
/// and its stored track's size.
fn measure_inputs(
    s: &RankSection,
    riders: &BTreeMap<String, Vec<RankTraversal>>,
    stored_tracks: &HashMap<&str, (i64, i64)>,
    proximity: f64,
) -> Vec<u8> {
    fn word(digest: &mut crate::remote::digest::Sha256Stream, v: u64) {
        digest.update(&v.to_le_bytes());
    }
    let mut digest = crate::remote::digest::Sha256Stream::new();
    word(&mut digest, proximity.to_bits());
    word(&mut digest, s.polyline.len() as u64);
    for p in &s.polyline {
        word(&mut digest, p.latitude.to_bits());
        word(&mut digest, p.longitude.to_bits());
    }
    word(&mut digest, riders.len() as u64);
    for (aid, traversals) in riders {
        word(&mut digest, aid.len() as u64);
        digest.update(aid.as_bytes());
        match stored_tracks.get(aid.as_str()) {
            Some(&(points, bytes)) => {
                word(&mut digest, 1);
                word(&mut digest, points as u64);
                word(&mut digest, bytes as u64);
            }
            None => word(&mut digest, 0),
        }
        word(&mut digest, traversals.len() as u64);
        for t in traversals {
            word(&mut digest, t.start as u64);
            word(&mut digest, t.end as u64);
        }
    }
    digest.finish().to_vec()
}

/// A tenth of a degree square holding the line's first point, so sections on
/// the same ground are measured one after another.
fn ground_cell(polyline: &[GpsPoint]) -> (i64, i64) {
    polyline.first().map_or((0, 0), |p| {
        (
            (p.latitude * 10.0).floor() as i64,
            (p.longitude * 10.0).floor() as i64,
        )
    })
}

/// The `is_lift` column of the enrichment write, as SQL.
///
/// A `lift` intent overrides a detected flag on inserts and rank updates.
pub(crate) const IS_LIFT_UNLESS_UNFLAGGED: &str = "CASE WHEN EXISTS(
        SELECT 1 FROM section_intents i WHERE i.id = ? AND i.kind = 'lift'
    ) THEN 0 ELSE ? END";

impl PersistentEngine {
    /// Mark or unmark a section as a lift.
    ///
    /// Unmarking writes an intent as well as the column, because the column
    /// alone does not survive the next enrichment pass. Re-marking takes the
    /// intent away again, or the section could never be a lift once unflagged.
    /// The intent suppresses nothing: every other reader of `section_intents`
    /// is scoped to its own kind, so the section stays in the catalogue.
    pub fn set_section_is_lift(&mut self, section_id: &str, is_lift: bool) -> Result<(), String> {
        self.in_write_txn(|e| {
            if is_lift {
                e.db.execute(
                    "DELETE FROM section_intents WHERE id = ? AND kind = 'lift'",
                    rusqlite::params![section_id],
                )
                .map_err(|e| e.to_string())?;
            } else {
                e.try_record_section_intent(section_id, "lift")?;
            }
            e.db.execute(
                "UPDATE sections SET is_lift = ? WHERE id = ?",
                rusqlite::params![i32::from(is_lift), section_id],
            )
            .map_err(|e| e.to_string())?;
            Ok(())
        })?;
        self.edit_section(section_id, |section| section.enrichment.is_lift = is_lift);
        self.invalidate_section_cache(section_id);
        Ok(())
    }

    /// Rank the catalogue now on the caller's lock, as a detection apply does,
    /// so a test can read what one ranking costs without a detection run.
    #[doc(hidden)]
    pub fn rank_catalogue_for_test(&mut self) -> Result<(), String> {
        self.rank_catalogue().map_err(|e| e.to_string())
    }

    /// Run the enrichment pass's `is_lift` write alone, with the detector's
    /// answer, so a test can prove the intent survives it without standing up a
    /// whole detection run.
    #[doc(hidden)]
    pub fn restamp_lift_flag_for_test(
        &self,
        section_id: &str,
        detected: bool,
    ) -> Result<(), String> {
        self.db
            .execute(
                &format!("UPDATE sections SET is_lift = {IS_LIFT_UNLESS_UNFLAGGED} WHERE id = ?"),
                rusqlite::params![section_id, i32::from(detected), section_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(points: i32) -> Vec<GpsPoint> {
        (0..points)
            .map(|i| GpsPoint {
                latitude: 46.2 + f64::from(i) * 0.0001,
                longitude: 7.3,
                elevation: Some(400.0 + f64::from(i)),
            })
            .collect()
    }

    /// A file-backed engine, so a second connection sees the same library,
    /// with one ride that passes both of two sections.
    fn engine_with_two_ranked_sections(dir: &std::path::Path) -> PersistentEngine {
        let path = dir.join("rank.db");
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        engine
            .add_activity("a1".to_string(), line(200), "Ride".to_string())
            .unwrap();
        for (id, points) in [("s0", 120), ("s1", 60)] {
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES (?, 'auto', ?, 'Ride', ?, 1000.0, 0, 1, '2026-01-01T00:00:00Z',
                        46.2, 46.22, 7.3, 7.3)",
                    params![id, id, serde_json::to_string(&line(points)).unwrap()],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters)
                     VALUES (?, 'a1', 'same', 0, ?, 1000.0)",
                    params![id, points - 1],
                )
                .unwrap();
        }
        engine.load_sections().unwrap();
        engine
    }

    fn scores(engine: &PersistentEngine) -> Vec<(String, Option<(f64, f64)>)> {
        let mut out: Vec<_> = engine
            .sections
            .iter()
            .map(|s| {
                (
                    s.id.clone(),
                    s.rank.as_ref().map(|r| (r.score, r.sport_score)),
                )
            })
            .collect();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn fragments_do_not_change_catalogue_rank_features() {
        let dir = tempfile::tempdir().unwrap();
        let mut engine = engine_with_two_ranked_sections(dir.path());
        let track = line(200);
        let middle = &track[50..150];
        engine
            .db
            .execute(
                "UPDATE sections SET polyline_json = ? WHERE id = 's0'",
                params![serde_json::to_string(middle).unwrap()],
            )
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE section_activities SET start_index = 50, end_index = 149,
                    avg_hr = 100 WHERE section_id = 's0'",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE activities SET start_date = 1767225600 WHERE id = 'a1'",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                    elapsed_time, elevation_gain, avg_hr, sport_type)
                 VALUES ('a1', 'First', 1767225600, 2000, 600, 600, 0, 100, 'Ride')",
                [],
            )
            .unwrap();
        engine.load_sections().unwrap();
        for id in ["a2", "a3"] {
            engine
                .add_activity(id.to_string(), track.clone(), "Ride".to_string())
                .unwrap();
            engine
                .db
                .execute(
                    "UPDATE activities SET start_date = 1772323200 WHERE id = ?",
                    params![id],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                        elapsed_time, elevation_gain, avg_hr, sport_type)
                     VALUES (?, 'Later', 1772323200, 2000, 600, 600, 0, 200, 'Ride')",
                    params![id],
                )
                .unwrap();
        }
        let baseline = engine.rank_plan().unwrap().compute(&engine.db).unwrap();
        for (id, direction, distance, coverage) in
            [("a2", "partial", 1000.0, 1.0), ("a3", "same", 200.0, 0.2)]
        {
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters, coverage, avg_hr)
                     VALUES ('s0', ?, ?, 50, 149, ?, ?, 200)",
                    params![id, direction, distance, coverage],
                )
                .unwrap();
        }
        let with_fragments = engine.rank_plan().unwrap().compute(&engine.db).unwrap();
        let original = &baseline.iter().find(|s| s.id == "s0").unwrap().rank;
        let current = &with_fragments.iter().find(|s| s.id == "s0").unwrap().rank;
        assert_eq!(current.effort, original.effort);
        assert_eq!(current.months, original.months);
        assert_eq!(current.recency_days, original.recency_days);
        assert_eq!(current.converge, original.converge);
        assert_eq!(current.apex, original.apex);
    }

    /// A ride of 300 fixes heading north from `origin`, a lane to the east of
    /// it per `lane`.
    fn ride_from(origin: (f64, f64), lane: u32) -> Vec<GpsPoint> {
        (0..300)
            .map(|i| GpsPoint {
                latitude: origin.0 + f64::from(i) * 0.0001,
                longitude: origin.1 + f64::from(lane) * 0.000_02,
                elevation: Some(400.0 + f64::from(i % 40)),
            })
            .collect()
    }

    /// Sections on three separate grounds, each cut from a different stretch
    /// of the rides that pass it, with the passes each holds.
    const GROUNDS: [(&str, (f64, f64), usize); 3] = [
        ("g0", (46.0, 7.0), 40),
        ("g1", (46.5, 7.5), 120),
        ("g2", (47.0, 8.0), 200),
    ];

    /// Store a ride over `ground` dated `start`, passing its section.
    fn ride_over(engine: &mut PersistentEngine, ground: usize, id: &str, lane: u32, start: i64) {
        let (section, origin, from) = GROUNDS[ground];
        engine
            .add_activity(id.to_string(), ride_from(origin, lane), "Ride".to_string())
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE activities SET start_date = ? WHERE id = ?",
                params![start, id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters)
                 VALUES (?, ?, 'same', ?, ?, 1000.0)",
                params![
                    section,
                    id,
                    i64::try_from(from).unwrap(),
                    i64::try_from(from + 59).unwrap()
                ],
            )
            .unwrap();
    }

    fn engine_on_three_grounds(dir: &std::path::Path) -> PersistentEngine {
        let mut engine = PersistentEngine::new(dir.join("grounds.db").to_str().unwrap()).unwrap();
        for (section, origin, from) in GROUNDS {
            let cut = &ride_from(origin, 0)[from..from + 60];
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES (?, 'auto', ?, 'Ride', ?, 1000.0, 0, 1, '2026-01-01T00:00:00Z',
                        ?, ?, ?, ?)",
                    params![
                        section,
                        section,
                        serde_json::to_string(cut).unwrap(),
                        cut[0].latitude,
                        cut[59].latitude,
                        origin.1,
                        origin.1
                    ],
                )
                .unwrap();
        }
        let day = 86_400;
        for (n, ground) in [0, 0, 1, 1, 1, 2, 2].into_iter().enumerate() {
            let n = u32::try_from(n).unwrap();
            ride_over(
                &mut engine,
                ground,
                &format!("r{n}"),
                n,
                1_767_225_600 + i64::from(n) * 9 * day,
            );
        }
        engine.load_sections().unwrap();
        engine
    }

    /// Every visible section's pooled score, by id, from one ranking over the
    /// whole library at once with every rider's track held.
    fn whole_library_scores(engine: &PersistentEngine) -> Vec<(String, f64)> {
        let mut by_section: BTreeMap<String, Vec<(String, usize, usize)>> = BTreeMap::new();
        let mut stmt = engine
            .db
            .prepare(
                "SELECT section_id, activity_id, start_index, end_index FROM section_activities",
            )
            .unwrap();
        for row in stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
        {
            let (sid, aid, start, end): (String, String, i64, i64) = row.unwrap();
            let index = |i: i64| usize::try_from(i).unwrap();
            by_section
                .entry(sid)
                .or_default()
                .push((aid, index(start), index(end)));
        }
        let mut tracks: HashMap<String, (Option<String>, Vec<GpsPoint>)> = HashMap::new();
        for (aid, _, _) in by_section.values().flatten() {
            let start: i64 = engine
                .db
                .query_row(
                    "SELECT start_date FROM activities WHERE id = ?",
                    [aid],
                    |r| r.get(0),
                )
                .unwrap();
            let points = crate::persistence::codec::read_track(&engine.db, aid)
                .points()
                .to_vec();
            tracks.insert(aid.clone(), (Some(iso_date(start)), points));
        }
        let outings: HashMap<String, RankOuting> = tracks
            .iter()
            .map(|(id, (date, points))| {
                (
                    id.clone(),
                    RankOuting {
                        date: date.as_deref(),
                        points,
                    },
                )
            })
            .collect();
        let candidates: Vec<RankCandidate> = engine
            .sections
            .iter()
            .map(|s| {
                let mut riders = by_section.get(&s.id).cloned().unwrap_or_default();
                riders.sort();
                RankCandidate {
                    id: &s.id,
                    polyline: &s.polyline,
                    distance_meters: s.distance_meters,
                    members: riders
                        .iter()
                        .map(|(aid, start, end)| RankMember {
                            activity_id: tracks.get_key_value(aid).unwrap().0,
                            traversals: vec![RankTraversal {
                                start: *start,
                                end: *end,
                                direction: Direction::Same,
                                effort: None,
                            }],
                        })
                        .collect(),
                }
            })
            .collect();
        let mut scored = tracematch::rank(
            &candidates,
            &outings,
            engine.section_config.proximity_threshold,
            None,
        );
        scored.sort_by(|a, b| a.0.cmp(&b.0));
        scored.into_iter().map(|(id, f)| (id, f.score)).collect()
    }

    fn pooled_scores(engine: &PersistentEngine) -> Vec<(String, f64)> {
        scores(engine)
            .into_iter()
            .map(|(id, r)| (id, r.expect("a ranked section").0))
            .collect()
    }

    /// Scenario: three sections on separate ground are ranked, then one new
    /// ride passes one of them and the catalogue is ranked again.
    ///
    /// Expected behaviour: each ranking's scores are the scores of one pass
    /// over the whole library holding every track, to the last bit. The
    /// second measures only the section the new ride crosses, and a ranking
    /// that has lost every stored measure measures all three again and scores
    /// the same.
    #[test]
    fn a_new_ride_measures_only_its_sections_and_ranks_as_the_whole_library_does() {
        let dir = tempfile::tempdir().unwrap();
        let mut engine = engine_on_three_grounds(dir.path());

        let before = sections_measured_on_this_thread();
        engine.rank_catalogue().unwrap();
        assert_eq!(sections_measured_on_this_thread() - before, 3);
        assert_eq!(pooled_scores(&engine), whole_library_scores(&engine));

        ride_over(&mut engine, 1, "r9", 9, 1_767_225_600 + 200 * 86_400);
        let before = sections_measured_on_this_thread();
        engine.rank_catalogue().unwrap();
        assert_eq!(sections_measured_on_this_thread() - before, 1);
        let incremental = pooled_scores(&engine);
        assert_eq!(incremental, whole_library_scores(&engine));

        engine
            .db
            .execute("DELETE FROM section_rank_measures", [])
            .unwrap();
        let before = sections_measured_on_this_thread();
        engine.rank_catalogue().unwrap();
        assert_eq!(sections_measured_on_this_thread() - before, 3);
        assert_eq!(pooled_scores(&engine), incremental);
    }

    #[test]
    fn ranking_computed_on_a_separate_connection_matches_ranking_under_the_lock() {
        let (da, db) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut inline = engine_with_two_ranked_sections(da.path());
        inline.rank_catalogue().unwrap();

        let mut split = engine_with_two_ranked_sections(db.path());
        let plan = split.rank_plan().unwrap();
        let reader = rusqlite::Connection::open(db.path().join("rank.db")).unwrap();
        let ranked = plan.compute(&reader).unwrap();
        assert!(scores(&split).iter().all(|(_, r)| r.is_none()));
        split.write_rank(ranked).unwrap();

        assert!(scores(&inline).iter().all(|(_, r)| r.is_some()));
        assert_eq!(scores(&split), scores(&inline));
        let stored: Option<f64> = split
            .db
            .query_row("SELECT rank_score FROM sections WHERE id = 's0'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert!(stored.is_some());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ranking_written_after_a_section_was_removed_skips_only_that_section() {
        let dir = tempfile::tempdir().unwrap();
        let mut engine = engine_with_two_ranked_sections(dir.path());
        let plan = engine.rank_plan().unwrap();
        let reader = rusqlite::Connection::open(dir.path().join("rank.db")).unwrap();
        let ranked = plan.compute(&reader).unwrap();

        engine.sections.retain(|s| s.id != "s0");
        engine.write_rank(ranked).unwrap();

        assert_eq!(engine.sections.len(), 1);
        assert!(engine.sections[0].rank.is_some());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ranking_written_after_a_section_was_redrawn_leaves_it_unscored() {
        let dir = tempfile::tempdir().unwrap();
        let mut engine = engine_with_two_ranked_sections(dir.path());
        let plan = engine.rank_plan().unwrap();
        let reader = rusqlite::Connection::open(dir.path().join("rank.db")).unwrap();
        let ranked = plan.compute(&reader).unwrap();

        std::sync::Arc::make_mut(engine.sections.iter_mut().find(|s| s.id == "s1").unwrap())
            .polyline
            .truncate(30);
        engine.write_rank(ranked).unwrap();

        let by_id = scores(&engine);
        assert!(by_id[0].1.is_some());
        assert!(by_id[1].1.is_none());
    }

    /// A file-backed engine holding one stored ride and a custom section cut
    /// from points 20 to 119 of it.
    fn engine_with_custom_section(path: &std::path::Path, ride: Vec<GpsPoint>) -> String {
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        engine
            .add_activity("a1".to_string(), ride.clone(), "Ride".to_string())
            .unwrap();
        let cut = ride[20..120].to_vec();
        let distance = tracematch::matching::calculate_route_distance(&cut);
        engine
            .create_section(crate::sections::CreateSectionParams {
                sport_type: "Ride".to_string(),
                polyline: cut,
                distance_meters: distance,
                name: Some("Climb".to_string()),
                source_activity_id: Some("a1".to_string()),
                start_index: Some(20),
                end_index: Some(119),
            })
            .unwrap()
    }

    fn rank_after_reopen(path: &std::path::Path) {
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        engine.load_sections().unwrap();
        engine.rank_catalogue().unwrap();
    }

    fn stored_profile(path: &std::path::Path, id: &str) -> crate::sections::Section {
        PersistentEngine::new(path.to_str().unwrap())
            .unwrap()
            .get_section(id)
            .unwrap()
    }

    /// Scenario: the athlete cuts a custom section from a ride with
    /// elevation, ranking runs, and the app is restarted.
    ///
    /// Expected behaviour: the row carries the climb's gain and average
    /// grade, as it carries the rest of the profile.
    #[test]
    fn a_custom_section_keeps_its_gain_and_grade_after_ranking_and_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom.db");
        let id = engine_with_custom_section(&path, line(200));
        rank_after_reopen(&path);

        let section = stored_profile(&path, &id);
        let gain = section.elevation_gain_m.expect("a stored gain");
        assert!((90.0..=100.0).contains(&gain), "gain {gain}");
        assert!(section.avg_grade_percent.expect("a stored grade") > 0.0);
        assert!(section.elevation_loss_m.is_some());
    }

    /// Scenario: a custom section a previous release ranked holds loss, max
    /// grade, straightness and class, and no gain or average grade.
    ///
    /// Expected behaviour: the next ranking fills in the two that are missing
    /// and leaves the stored ones as they were.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn ranking_fills_the_gain_and_grade_a_ranked_custom_row_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("upgrade.db");
        let id = engine_with_custom_section(&path, line(200));
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute(
            "UPDATE sections SET elevation_gain_m = NULL, avg_grade_percent = NULL,
                elevation_loss_m = 7.0, max_grade_percent = 3.0, straightness = 0.5,
                klass = 'flat'
             WHERE id = ?",
            params![id],
        )
        .unwrap();
        drop(conn);

        rank_after_reopen(&path);
        let section = stored_profile(&path, &id);
        assert!(section.elevation_gain_m.is_some());
        assert!(section.avg_grade_percent.is_some());
        assert_eq!(section.elevation_loss_m, Some(7.0));

        rank_after_reopen(&path);
        let again = stored_profile(&path, &id);
        assert_eq!(again.elevation_gain_m, section.elevation_gain_m);
        assert_eq!(again.avg_grade_percent, section.avg_grade_percent);
    }

    /// Scenario: a section's row already holds a gain and grade the detector
    /// stored, and ranking computes its own from the line.
    ///
    /// Expected behaviour: the stored values stay.
    #[test]
    fn ranking_keeps_a_stored_gain_and_grade() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("kept.db");
        let id = engine_with_custom_section(&path, line(200));
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute(
            "UPDATE sections SET elevation_gain_m = 555.0, avg_grade_percent = 5.5,
                elevation_loss_m = NULL, max_grade_percent = NULL, straightness = NULL,
                klass = NULL
             WHERE id = ?",
            params![id],
        )
        .unwrap();
        drop(conn);

        rank_after_reopen(&path);
        let section = stored_profile(&path, &id);
        assert_eq!(section.elevation_gain_m, Some(555.0));
        assert_eq!(section.avg_grade_percent, Some(5.5));
        assert!(section.elevation_loss_m.is_some());
    }

    /// Scenario: the ride a custom section is cut from has no elevation.
    ///
    /// Expected behaviour: ranking stores no gain or grade rather than a zero,
    /// and still stores the shape of the line.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_custom_section_from_a_flat_file_ride_stores_no_gain() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("flat.db");
        let ride: Vec<GpsPoint> = line(200)
            .into_iter()
            .map(|p| GpsPoint {
                elevation: None,
                ..p
            })
            .collect();
        let id = engine_with_custom_section(&path, ride);
        rank_after_reopen(&path);

        let section = stored_profile(&path, &id);
        assert_eq!(section.elevation_gain_m, None);
        assert_eq!(section.avg_grade_percent, None);
        let straightness: Option<f64> = rusqlite::Connection::open(&path)
            .unwrap()
            .query_row(
                "SELECT straightness FROM sections WHERE id = ?",
                params![id],
                |r| r.get(0),
            )
            .unwrap();
        assert!(straightness.is_some());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn epoch_dates_are_civil() {
        assert_eq!(iso_date(0), "1970-01-01");
        assert_eq!(iso_date(1_740_000_000), "2025-02-19");
        assert_eq!(iso_date(951_782_400), "2000-02-29");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn percentile_ranks_inside_the_sample() {
        let s = [100.0, 120.0, 140.0, 160.0];
        assert_eq!(percentile(&s, 90.0), 0.0);
        assert_eq!(percentile(&s, 120.0), 0.375);
        assert_eq!(percentile(&s, 200.0), 1.0);
        assert_eq!(percentile(&[], 1.0), 0.5);
    }
}
