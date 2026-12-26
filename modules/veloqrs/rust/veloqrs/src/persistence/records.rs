//! The one personal-record rule.
//!
//! A traversal is a PR when it **beats** every other effort over its (section
//! or route, direction) pair. A tie is not a beat and goes unmarked, and an
//! effort with nothing beside it has beaten nothing, so a first outing is
//! never a record. Float noise is not a beat either, a whole second is.
//! Four sites once carried four thresholds: 1 ms, 10 ms, exact integer seconds,
//! and a 0.5 % relative band. All four now ask this one question.
//!
//! The band was the last to go. It asked "did you match your best", which the
//! activity screen's encounter list badged as a record on efforts up to half a
//! per cent off. Matching is not beating.

/// Widest gap, in seconds, that still reads as the same time. Integer-second
/// sources compare exactly under it, and f64 seconds absorb their own noise.
/// A beat has to clear it, so the two readings partition the line.
pub const PR_TOLERANCE_SECS: f64 = 0.01;

/// True when `time_secs` beats every other effort over the same ground.
///
/// `rival_secs` is the best of those other efforts, and `None` says there are
/// none: a first outing has beaten nothing and is not a record. Non-finite or
/// non-positive inputs are never a record either.
pub fn is_personal_record(time_secs: f64, rival_secs: Option<f64>) -> bool {
    let Some(rival_secs) = rival_secs else {
        return false;
    };
    if !time_secs.is_finite() || !rival_secs.is_finite() {
        return false;
    }
    if time_secs <= 0.0 || rival_secs <= 0.0 {
        return false;
    }
    rival_secs - time_secs >= PR_TOLERANCE_SECS
}

/// How many days a record stays recent after its holder started. One window
/// for every read that marks a record, so a mark shines or not by one rule.
pub const RECENT_RECORD_WINDOW_DAYS: u32 = 14;

/// True when a record's holder started no more than `window_days` before
/// `now_secs`, and not after it. Both are epoch seconds in the same clock.
/// The edge is recent. A start in the future, or one that is not finite, is
/// never recent.
///
/// This judges the date alone: a caller that has no record passes nothing
/// here, so a time that is not a record is never recent whatever its date.
pub fn is_recent_record(holder_start_secs: f64, now_secs: i64, window_days: u32) -> bool {
    if !holder_start_secs.is_finite() {
        return false;
    }
    let age = now_secs as f64 - holder_start_secs;
    (0.0..=f64::from(window_days) * 86_400.0).contains(&age)
}

/// A record whose holder is recent: `is_record` and [`is_recent_record`].
pub fn is_recent_when_record(
    is_record: bool,
    holder_start_secs: f64,
    now_secs: i64,
    window_days: u32,
) -> bool {
    is_record && is_recent_record(holder_start_secs, now_secs, window_days)
}

/// The podium place, 1 to 3, an effort takes among the other outings over the
/// same ground, or `None` for fourth and below.
///
/// A place is one plus the number of other outings that beat the effort, so a
/// tie for second is second for both. An effort with no other outing has
/// beaten nothing and takes no place, and a tie for first beats nobody, so it
/// takes none either: `Some(1)` is exactly [`is_personal_record`].
/// Attempts a route or a section needs before a percentile is stated. Fewer
/// are too few for a share to mean anything.
pub const MIN_PERCENTILE_ATTEMPTS: u32 = 5;

/// The share, 0 to 100, of the other attempts that `slower` counts, for a
/// route or section with `attempts` comparable ones including the one asked
/// about. `None` below [`MIN_PERCENTILE_ATTEMPTS`]. Route and section standings
/// both read it, so the two never disagree on the same times.
pub fn share_slower(slower: usize, attempts: u32) -> Option<f64> {
    (attempts >= MIN_PERCENTILE_ATTEMPTS).then(|| slower as f64 * 100.0 / f64::from(attempts - 1))
}

pub fn podium_place(time_secs: f64, rivals: &[f64]) -> Option<u32> {
    rank_among(time_secs, rivals).filter(|place| *place <= 3)
}

/// The rank, 1 or more, an effort takes among the other outings over the same
/// ground: one plus the number of them that beat it by [`PR_TOLERANCE_SECS`].
///
/// A tie below first is the same rank for both. An effort with no other outing
/// has beaten nothing, and a tie for first beats nobody, so neither has a
/// rank: `Some(1)` is exactly [`is_personal_record`].
pub fn rank_among(time_secs: f64, rivals: &[f64]) -> Option<u32> {
    if rivals.is_empty() || !time_secs.is_finite() || time_secs <= 0.0 {
        return None;
    }
    let faster = rivals
        .iter()
        .filter(|r| r.is_finite() && **r > 0.0 && time_secs - **r >= PR_TOLERANCE_SECS)
        .count() as u32;
    let place = faster + 1;
    if place == 1 {
        let best = rivals
            .iter()
            .copied()
            .filter(|r| r.is_finite() && *r > 0.0)
            .fold(None, |b: Option<f64>, r| Some(b.map_or(r, |b| b.min(r))));
        return is_personal_record(time_secs, best).then_some(1);
    }
    Some(place)
}

/// The rank a route page shows for an effort: [`rank_among`], except that a
/// tie for first, which is no record, shows second so that only a strict
/// record is first. `None` when the effort or every other outing is unusable.
pub fn tie_aware_rank(time_secs: f64, rivals: &[f64]) -> Option<u32> {
    rank_among(time_secs, rivals).or_else(|| {
        let usable = |t: f64| t.is_finite() && t > 0.0;
        (usable(time_secs) && rivals.iter().any(|r| usable(*r))).then_some(2)
    })
}

/// The band for cycling and running, as a fraction of the route's usual distance.
pub const ROUTE_BAND_CYCLING_RUNNING: f64 = 0.05;

/// The band for every other sport, as a fraction of the route's usual distance.
pub const ROUTE_BAND_OTHER: f64 = 0.10;

/// How far from a route's usual distance an attempt may be and still count
/// toward the route's record, as a fraction of that distance.
///
/// A route groups attempts whose distances differ by up to half, so a corner
/// cut or a GPS drop is a faster time over less ground, not a faster time.
/// Cycling and running attempts sit within five per cent of their route's
/// usual distance, and every other sport has the wider ten per cent until its
/// own spread is measured.
pub fn route_distance_band(sport: &str) -> f64 {
    if crate::sport::is_cycling(sport) || crate::sport::is_running(sport) {
        ROUTE_BAND_CYCLING_RUNNING
    } else {
        ROUTE_BAND_OTHER
    }
}

/// The statistical median of the finite, positive distances, which is the
/// mean of the two middle values for an even count. `None` when there are
/// none.
pub fn median_distance(distances: impl IntoIterator<Item = f64>) -> Option<f64> {
    let mut sorted: Vec<f64> = distances
        .into_iter()
        .filter(|d| d.is_finite() && *d > 0.0)
        .collect();
    if sorted.is_empty() {
        return None;
    }
    sorted.sort_by(f64::total_cmp);
    let mid = sorted.len() / 2;
    Some(if sorted.len() % 2 == 1 {
        sorted[mid]
    } else {
        (sorted[mid - 1] + sorted[mid]) / 2.0
    })
}

/// True when an attempt's distance is within the sport's band around the
/// route's usual distance. The edge is inside. A route with no usual distance
/// leaves every attempt inside.
pub fn within_route_distance_band(sport: &str, distance: f64, centre: Option<f64>) -> bool {
    let Some(centre) = centre else {
        return true;
    };
    (distance - centre).abs() <= route_distance_band(sport) * centre
}

/// The distances that count toward one bucket's record, given every timed
/// attempt's distance in the bucket (one sport, one direction): the ones
/// inside the band around the bucket's median. The median is taken over every
/// timed attempt, so the band judges each attempt against the route as it is
/// usually run.
pub fn counted_for_route_record(sport: &str, distances: &[f64]) -> Vec<bool> {
    let centre = median_distance(distances.iter().copied());
    distances
        .iter()
        .map(|d| within_route_distance_band(sport, *d, centre))
        .collect()
}

/// The best and the second best of a set of times, ignoring the unusable.
///
/// Two efforts tied at the fastest time give the same value twice, which is
/// what makes a tie leave both of them facing it.
pub fn best_two(times: impl IntoIterator<Item = f64>) -> (Option<f64>, Option<f64>) {
    let mut best: Option<f64> = None;
    let mut second: Option<f64> = None;
    for t in times {
        if !t.is_finite() || t <= 0.0 {
            continue;
        }
        match best {
            Some(b) if t < b => {
                second = Some(b);
                best = Some(t);
            }
            Some(_) => {
                if second.is_none_or(|s| t < s) {
                    second = Some(t);
                }
            }
            None => best = Some(t),
        }
    }
    (best, second)
}

/// The best of the efforts other than the one being judged, given the best and
/// the second best of the whole set.
///
/// For the effort holding the best time that is the second best, and for any
/// other it is the best, which it cannot beat. `None` when there is nothing
/// else, which is the single-effort case.
pub fn rival_of(
    time_secs: f64,
    best_secs: Option<f64>,
    second_best_secs: Option<f64>,
) -> Option<f64> {
    let best = best_secs?;
    if (time_secs - best).abs() < PR_TOLERANCE_SECS {
        second_best_secs
    } else {
        Some(best)
    }
}

/// One activity's place on the clock, what decides whether two rows are one
/// outing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutingSpan {
    pub activity_id: String,
    /// The sport family, so a ride and a run that overlap stay two outings.
    pub family: String,
    /// The start as a Unix instant in seconds.
    pub start: i64,
    /// The seconds the activity lasted on the clock.
    pub elapsed: i64,
}

/// Which activities are one outing for a record judgement.
///
/// Two activities of one sport family whose clock spans run at once for at
/// least half of the shorter are two copies of one outing, as two laps of one
/// activity already are. Activities join one outing only when every one of
/// them ran at once with every other, so a long recording does not make one
/// outing of the separate activities inside it. Each outing is named by the least id among its
/// copies, so [`Outings::key`] gives every copy the same key and a record
/// judgement that compares keys never takes a copy for a rival.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Outings {
    key_of: std::collections::HashMap<String, String>,
}

impl Outings {
    /// Every activity its own outing: the rule for rows with no span known.
    pub fn none() -> Self {
        Self::default()
    }

    pub fn from_spans(spans: &[OutingSpan]) -> Self {
        let mut spans: Vec<&OutingSpan> = spans.iter().filter(|s| s.elapsed > 0).collect();
        spans.sort_by(|a, b| (&a.family, a.start).cmp(&(&b.family, b.start)));
        let mut parent: Vec<usize> = (0..spans.len()).collect();
        fn root(parent: &mut [usize], mut i: usize) -> usize {
            while parent[i] != i {
                parent[i] = parent[parent[i]];
                i = parent[i];
            }
            i
        }
        let mut members: Vec<Vec<usize>> = (0..spans.len()).map(|i| vec![i]).collect();
        let runs_together = |a: &OutingSpan, b: &OutingSpan| {
            b.start < a.start + a.elapsed && a.start < b.start + b.elapsed
        };
        for i in 0..spans.len() {
            for j in (i + 1)..spans.len() {
                let (a, b) = (spans[i], spans[j]);
                // Sorted by start within a family: nothing later reaches `a`.
                if a.family != b.family || b.start >= a.start + a.elapsed {
                    break;
                }
                let overlap = (a.start + a.elapsed).min(b.start + b.elapsed) - b.start;
                if overlap * 2 >= a.elapsed.min(b.elapsed) {
                    let (ra, rb) = (root(&mut parent, i), root(&mut parent, j));
                    if ra == rb {
                        continue;
                    }
                    // A long span must not chain activities that never ran
                    // at once into one outing.
                    let all_together = members[ra].iter().all(|&m| {
                        members[rb]
                            .iter()
                            .all(|&n| runs_together(spans[m], spans[n]))
                    });
                    if !all_together {
                        continue;
                    }
                    let (keep, fold) = (ra.min(rb), ra.max(rb));
                    parent[fold] = keep;
                    let moved = std::mem::take(&mut members[fold]);
                    members[keep].extend(moved);
                }
            }
        }
        let mut least: std::collections::HashMap<usize, &str> = std::collections::HashMap::new();
        for (i, span) in spans.iter().enumerate() {
            let r = root(&mut parent, i);
            let id = span.activity_id.as_str();
            least
                .entry(r)
                .and_modify(|held| {
                    if id < *held {
                        *held = id;
                    }
                })
                .or_insert(id);
        }
        let mut key_of = std::collections::HashMap::new();
        for (i, span) in spans.iter().enumerate() {
            let r = root(&mut parent, i);
            let key = least[&r];
            if key != span.activity_id {
                key_of.insert(span.activity_id.clone(), key.to_string());
            }
        }
        Self { key_of }
    }

    /// The outings a section result names.
    pub fn of_result(result: &crate::SectionPerformanceResult) -> Self {
        Self {
            key_of: result
                .outing_copies
                .iter()
                .map(|c| (c.activity_id.clone(), c.outing_id.clone()))
                .collect(),
        }
    }

    /// The copies, in the shape a result carries them, ordered by activity.
    pub fn copies(&self) -> Vec<crate::OutingCopy> {
        let mut copies: Vec<crate::OutingCopy> = self
            .key_of
            .iter()
            .map(|(activity_id, outing_id)| crate::OutingCopy {
                activity_id: activity_id.clone(),
                outing_id: outing_id.clone(),
            })
            .collect();
        copies.sort_by(|a, b| a.activity_id.cmp(&b.activity_id));
        copies
    }

    /// The key of the outing `activity_id` belongs to.
    pub fn key<'a>(&'a self, activity_id: &'a str) -> &'a str {
        self.key_of
            .get(activity_id)
            .map_or(activity_id, String::as_str)
    }
}

/// The best time among `laps`, given as `(activity, time)`, of any outing but
/// the one `activity_id` belongs to.
///
/// A second lap of the same outing is not a rival: the record is the
/// athlete's best outing over the ground, so a lapped session cannot hold it
/// against itself, and two tied laps of one session against slower outings
/// elsewhere are that session's record. A copy of the same outing is no rival
/// either, however its row reached the library.
pub fn best_of_other_activities<'a>(
    laps: impl IntoIterator<Item = (&'a str, f64)>,
    activity_id: &str,
    outings: &Outings,
) -> Option<f64> {
    let own = outings.key(activity_id);
    laps.into_iter()
        .filter(|(activity, time)| outings.key(activity) != own && time.is_finite() && *time > 0.0)
        .map(|(_, time)| time)
        .reduce(f64::min)
}

/// The one section record judgement: a lap of `activity_id` taking `time_secs`
/// holds the record when it strictly beats the best of `laps`, the eligible
/// laps of its section, sport and direction, from any other outing.
///
/// Every surface that marks a section record asks this: the scatter's ring,
/// the stats row's and the calendar's trophy, the lap list, the activity's
/// encounters and the PR notification.
pub fn holds_section_record<'a>(
    time_secs: f64,
    activity_id: &str,
    laps: impl IntoIterator<Item = (&'a str, f64)>,
    outings: &Outings,
) -> bool {
    is_personal_record(
        time_secs,
        best_of_other_activities(laps, activity_id, outings),
    )
}

/// The laps of a result that can hold its record in one direction: timed,
/// included, not a `partial` overlap, and covering enough of the section.
///
/// A lap timed on the ground always outranks an estimated one, so the
/// estimated laps stand only in a direction that has no other. Every record
/// figure reads this set, which is how an estimate can never take one.
pub(crate) fn record_eligible_laps(
    result: &crate::SectionPerformanceResult,
    reverse: bool,
) -> impl Iterator<Item = (&crate::SectionPerformanceRecord, &crate::SectionLap)> {
    record_eligible_laps_in(&result.records, reverse)
}

/// [`record_eligible_laps`] over a bare list of records.
pub(crate) fn record_eligible_laps_in(
    records: &[crate::SectionPerformanceRecord],
    reverse: bool,
) -> impl Iterator<Item = (&crate::SectionPerformanceRecord, &crate::SectionLap)> {
    standing_tier(charted_laps_in(records, reverse), |(_, lap)| lap.estimated).into_iter()
}

/// Every lap in one direction that counts as a traversal, timed or
/// estimated: the set a chart and a traversal count read. The record figures
/// read only its standing tier, [`record_eligible_laps`].
pub(crate) fn charted_laps(
    result: &crate::SectionPerformanceResult,
    reverse: bool,
) -> Vec<(&crate::SectionPerformanceRecord, &crate::SectionLap)> {
    charted_laps_in(&result.records, reverse)
}

/// [`charted_laps`] over a bare list of records.
pub(crate) fn charted_laps_in(
    records: &[crate::SectionPerformanceRecord],
    reverse: bool,
) -> Vec<(&crate::SectionPerformanceRecord, &crate::SectionLap)> {
    let direction = if reverse { "reverse" } else { "same" };
    records
        .iter()
        .flat_map(move |record| {
            record
                .laps
                .iter()
                .filter(move |lap| {
                    lap.direction == direction
                        && !lap.excluded
                        && lap.time.is_finite()
                        && lap.time > 0.0
                        && lap.counts_for_record(record.section_distance)
                })
                .map(move |lap| (record, lap))
        })
        .collect()
}

/// One outing's best counted lap in a record's direction, oldest outing
/// first: the points a record's chart draws, so its fastest point is the
/// record and an outing with no counted lap is absent rather than zero.
///
/// It reads [`record_eligible_laps_in`], so the other direction, laps short
/// of the coverage rule and estimated laps beside a timed one never reach it.
pub(crate) fn record_direction_efforts(
    records: &[crate::SectionPerformanceRecord],
    reverse: bool,
) -> Vec<(&crate::SectionPerformanceRecord, f64)> {
    let mut efforts: Vec<(&crate::SectionPerformanceRecord, f64)> = Vec::new();
    for (record, lap) in record_eligible_laps_in(records, reverse) {
        match efforts
            .iter_mut()
            .find(|(held, _)| held.activity_id == record.activity_id)
        {
            Some((_, time)) => *time = time.min(lap.time),
            None => efforts.push((record, lap.time)),
        }
    }
    efforts.sort_by_key(|(record, _)| record.activity_date);
    efforts
}

/// The outings counted in the direction whose record lap took `time`, or
/// `None` when no direction's record did.
///
/// A best that [`section_record_lap`] does not name, a lone outing's, a tie's
/// or a lap that is not eligible, is not a record and has no count. The count
/// is of the record's own direction: a section climbed often and descended
/// once offers the descent a count of one, not of every pass.
pub(crate) fn standing_record_outings(
    result: &crate::SectionPerformanceResult,
    time: f64,
) -> Option<u32> {
    [false, true].into_iter().find_map(|reverse| {
        section_record_lap(result, reverse)
            .filter(|(_, lap)| lap.time == time)
            .map(|_| record_direction_efforts(&result.records, reverse).len() as u32)
    })
}

/// The chart series of a record already standing: the counted laps of the
/// direction the record was set in, oldest outing first, cut to the last
/// `limit` points. The direction is the one whose record lap is
/// `activity_id` at `time`; with no such lap the section has no series, so
/// the chart never draws the other direction's laps against this record.
pub(crate) fn standing_record_efforts(
    result: &crate::SectionPerformanceResult,
    activity_id: &str,
    time: f64,
    limit: u32,
) -> Vec<crate::FfiSeriesPoint> {
    let Some(reverse) = [false, true].into_iter().find(|&reverse| {
        section_record_lap(result, reverse)
            .is_some_and(|(holder, lap)| holder.activity_id == activity_id && lap.time == time)
    }) else {
        return Vec::new();
    };
    crate::persistence::screens::activity_series_tail(
        record_direction_efforts(&result.records, reverse),
        limit,
        |(r, time)| (time, r.activity_date.0 as f64, Some(r.activity_id.clone())),
    )
}

/// One pass of a section that may stand for its figures.
pub(crate) struct RecordPass {
    pub(crate) time: f64,
    pub(crate) date: i64,
    pub(crate) activity_id: String,
    pub(crate) start_index: usize,
    pub(crate) end_index: usize,
}

/// The passes of a section that the record rule admits, oldest first: timed,
/// included, covering enough of the section, and in each direction timed on
/// the ground when any is. This is [`record_eligible_laps`] read from the
/// junction table for the surfaces that need no performance bundle.
pub(crate) fn record_eligible_passes(
    conn: &rusqlite::Connection,
    section_id: &str,
) -> Vec<RecordPass> {
    directed_record_passes(conn, section_id, None)
        .into_iter()
        .map(|(pass, _)| pass)
        .collect()
}

/// [`record_eligible_passes`] with the direction each pass ran, `true` for
/// reverse.
pub(crate) fn directed_record_passes(
    conn: &rusqlite::Connection,
    section_id: &str,
    sport: Option<&str>,
) -> Vec<(RecordPass, bool)> {
    let sql = format!(
        "SELECT sa.lap_time, m.date, sa.activity_id, sa.start_index, sa.end_index,
                sa.direction, sa.projected_m
         FROM section_activities sa
         JOIN activity_metrics m ON m.activity_id = sa.activity_id
         JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = ?1 AND sa.excluded = 0 AND sa.lap_time > 0
           AND (?2 IS NULL OR m.sport_type = ?2)
           AND sa.direction IN ('same', 'reverse') AND ({})
         ORDER BY m.date",
        complete_traversal_sql_for("sa", "s")
    );
    let Ok(mut stmt) = conn.prepare(&sql) else {
        return Vec::new();
    };
    let rows: Vec<(RecordPass, bool, bool)> = stmt
        .query_map(rusqlite::params![section_id, sport], |row| {
            let projected: Option<f64> = row.get(6)?;
            Ok((
                RecordPass {
                    time: row.get(0)?,
                    date: row.get(1)?,
                    activity_id: row.get(2)?,
                    start_index: row.get::<_, u32>(3)? as usize,
                    end_index: row.get::<_, u32>(4)? as usize,
                },
                row.get::<_, String>(5)? == "reverse",
                crate::persistence::sections::lap_timing::is_estimated(projected),
            ))
        })
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default();
    let mut passes: Vec<(RecordPass, bool)> = Vec::new();
    for reverse in [false, true] {
        let direction: Vec<_> = rows.iter().filter(|r| r.1 == reverse).collect();
        let timed_on_ground = direction.iter().any(|r| !r.2);
        passes.extend(
            direction
                .into_iter()
                .filter(|r| !timed_on_ground || !r.2)
                .map(|r| {
                    (
                        RecordPass {
                            time: r.0.time,
                            date: r.0.date,
                            activity_id: r.0.activity_id.clone(),
                            start_index: r.0.start_index,
                            end_index: r.0.end_index,
                        },
                        reverse,
                    )
                }),
        );
    }
    passes.sort_by_key(|(pass, _)| pass.date);
    passes
}

/// One outing's best time in the direction a section's record was set in,
/// oldest first: the points a record's small chart draws, the minimum of
/// which is the record. Read from the same passes as
/// [`record_eligible_passes`], so the other direction, laps short of the
/// coverage rule and estimated laps beside a timed one never reach it.
/// Only `sport`'s passes are read. Empty when the section has none eligible.
pub(crate) fn record_direction_series(
    conn: &rusqlite::Connection,
    section_id: &str,
    sport: &str,
) -> Vec<RecordPass> {
    let passes = directed_record_passes(conn, section_id, Some(sport));
    let Some(reverse) = passes
        .iter()
        .min_by(|a, b| a.0.time.total_cmp(&b.0.time))
        .map(|(_, reverse)| *reverse)
    else {
        return Vec::new();
    };
    let mut outings: Vec<RecordPass> = Vec::new();
    for (pass, _) in passes.into_iter().filter(|(_, r)| *r == reverse) {
        match outings
            .iter_mut()
            .find(|held| held.activity_id == pass.activity_id)
        {
            Some(held) if pass.time < held.time => *held = pass,
            Some(_) => {}
            None => outings.push(pass),
        }
    }
    outings.sort_by(|a, b| {
        a.date
            .cmp(&b.date)
            .then_with(|| a.activity_id.cmp(&b.activity_id))
    });
    outings
}

/// The part of `candidates` that may stand for a record: those timed on the
/// ground when there are any, else the estimated ones.
pub(crate) fn standing_tier<T>(candidates: Vec<T>, estimated: impl Fn(&T) -> bool) -> Vec<T> {
    if candidates.iter().any(|candidate| !estimated(candidate)) {
        candidates
            .into_iter()
            .filter(|candidate| !estimated(candidate))
            .collect()
    } else {
        candidates
    }
}

/// The lap holding a section's record in one direction, with the outing it
/// belongs to, or `None` when no lap holds one.
///
/// The record is the eligible lap with the shortest time, compared on its
/// float time, and only when it [`holds_section_record`]. A tie between two
/// outings, a lone outing and a direction with no eligible lap have none.
/// Two tied laps of one outing are one record, held by the first of them.
pub fn section_record_lap(
    result: &crate::SectionPerformanceResult,
    reverse: bool,
) -> Option<(&crate::SectionPerformanceRecord, &crate::SectionLap)> {
    let (record, lap) =
        record_eligible_laps(result, reverse).min_by(|(_, a), (_, b)| a.time.total_cmp(&b.time))?;
    let laps = record_eligible_laps(result, reverse).map(|(r, l)| (r.activity_id.as_str(), l.time));
    holds_section_record(
        lap.time,
        &record.activity_id,
        laps,
        &Outings::of_result(result),
    )
    .then_some((record, lap))
}

/// A route record needs this many counted outings. Two make a pair, and the
/// faster of a pair is not a record the athlete would call one. Sections keep
/// their own rule, which has no such floor.
pub const MIN_ROUTE_RECORD_ATTEMPTS: u32 = 3;

/// Whether `outings` counted outings are enough for a route to hold a record.
/// The one owner of the floor: the route page, the route chart, the feed, the
/// notification and Insights all ask it, counting outings and not copies.
pub fn route_record_floor_met(outings: u32) -> bool {
    outings >= MIN_ROUTE_RECORD_ATTEMPTS
}

/// Whether a route result's direction holds enough outings to have a record
/// at all, counted over the laps that can hold one.
pub(crate) fn route_direction_floor_met(
    result: &crate::SectionPerformanceResult,
    reverse: bool,
) -> bool {
    let outings = Outings::of_result(result);
    let counted: std::collections::HashSet<&str> =
        record_direction_efforts(&result.records, reverse)
            .iter()
            .map(|(record, _)| outings.key(&record.activity_id))
            .collect();
    route_record_floor_met(counted.len() as u32)
}

/// [`section_record_lap`] for a route, which names none until the direction
/// has [`MIN_ROUTE_RECORD_ATTEMPTS`] outings.
pub fn route_record_lap(
    result: &crate::SectionPerformanceResult,
    reverse: bool,
) -> Option<(&crate::SectionPerformanceRecord, &crate::SectionLap)> {
    section_record_lap(result, reverse).filter(|_| route_direction_floor_met(result, reverse))
}

/// [`section_record_progression`] for a route: none below the floor.
pub fn route_record_progression(
    result: &crate::SectionPerformanceResult,
    reverse: bool,
) -> Vec<crate::FfiRecordStep> {
    if route_direction_floor_met(result, reverse) {
        section_record_progression(result, reverse)
    } else {
        Vec::new()
    }
}

/// Whether a route's per-direction best is that direction's record: the lap
/// [`route_record_lap`] names.
pub fn is_route_record_pr(
    result: &crate::SectionPerformanceResult,
    record: &crate::SectionPerformanceRecord,
) -> bool {
    route_record_lap(result, record.direction == "reverse").is_some_and(|(holder, lap)| {
        holder.activity_id == record.activity_id && lap.time == record.best_time
    })
}

/// A direction's record progression, oldest step first: each eligible lap
/// faster, by more than the tolerance, than the last step before it, over the whole included
/// history.
///
/// Eligibility is [`section_record_lap`]'s, and so is the tie rule: a lap
/// equal to the level standing adds no step. The progression ends at the lap
/// that judgement names, so a direction with no record, a lone outing or a
/// tie at the top, has none.
///
/// The last step carries the record's gain over the laps
/// [`section_record_comparison`] names, the best other outing dated before the
/// record, rather than over the step before it. With no earlier outing it
/// carries no gain.
pub fn section_record_progression(
    result: &crate::SectionPerformanceResult,
    reverse: bool,
) -> Vec<crate::FfiRecordStep> {
    let Some((holder, record_lap)) = section_record_lap(result, reverse) else {
        return Vec::new();
    };
    let mut laps: Vec<_> = record_eligible_laps(result, reverse).collect();
    // Stable, so two laps of one outing keep the order they were ridden in.
    laps.sort_by(|(a, _), (b, _)| {
        crate::persistence::fitness::performances::laps::record_order(a, b)
    });
    let outings = Outings::of_result(result);
    let mut steps: Vec<crate::FfiRecordStep> = Vec::new();
    for (record, lap) in laps {
        // A faster copy of the outing that holds the last step replaces that
        // step: copies are one outing, so they are not two improvements.
        if let Some(last) = steps.last() {
            if last.activity_id != record.activity_id
                && outings.key(&last.activity_id) == outings.key(&record.activity_id)
            {
                if last.section_time - lap.time >= PR_TOLERANCE_SECS {
                    steps.pop();
                } else {
                    let is_holder =
                        record.activity_id == holder.activity_id && lap.id == record_lap.id;
                    if !is_holder {
                        continue;
                    }
                }
            }
        }
        let previous = steps.last();
        let is_holder = record.activity_id == holder.activity_id && lap.id == record_lap.id;
        let gained = previous.is_none_or(|step| step.section_time - lap.time >= PR_TOLERANCE_SECS);
        if !gained && !is_holder {
            continue;
        }
        steps.push(crate::FfiRecordStep {
            activity_id: record.activity_id.clone(),
            lap_id: lap.id.clone(),
            activity_date: record.activity_date.0 as f64,
            section_time: lap.time,
            speed: lap.pace,
            improvement_secs: previous.map(|step| step.section_time - lap.time),
            improvement_speed: previous.map(|step| lap.pace - step.speed),
            improvement_pace: None,
        });
        if is_holder {
            break;
        }
    }
    if let Some(step) = steps.last_mut() {
        let gain = record_gain(result, reverse);
        step.improvement_secs = gain.map(|(secs, _)| secs);
        step.improvement_speed = gain.map(|(_, speed)| speed);
    }
    steps
}

/// The record lap's gain over the best earlier other outing as `(seconds, speed)`,
/// where a speed is metres per second and positive means faster, or `None`
/// when no lap holds the record.
///
/// It is measured from the best lap of another activity, never from the step
/// before the record: that step can be an earlier lap of the same outing,
/// which is not a rival.
fn record_gain(result: &crate::SectionPerformanceResult, reverse: bool) -> Option<(f64, f64)> {
    let (_, record_lap, _, rival) = record_and_rival(result, reverse)?;
    Some((rival.time - record_lap.time, record_lap.pace - rival.pace))
}

/// A direction's record as the push states it: the gain over the best other
/// outing, and whether the record lap or that rival is an estimate.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SectionStanding {
    pub gain: f64,
    /// True when the record lap or the rival it beat was projected rather
    /// than timed on the ground, so the gain is an estimate too.
    pub estimated: bool,
}

/// The fastest lap a record is measured against: the best lap of another
/// outing, dated before the record. A later effort is not what the record
/// beat, so it never shrinks the gain. `None` when no earlier outing rode the
/// direction.
///
/// Every surface that states a record's margin reads this: the section chart's
/// last step, the record notification, the ranked read's previous best and
/// the Insights standing.
fn record_rival_lap<'a>(
    result: &'a crate::SectionPerformanceResult,
    reverse: bool,
    record_activity_id: &str,
    record_date: i64,
) -> Option<(&'a crate::SectionPerformanceRecord, &'a crate::SectionLap)> {
    let outings = Outings::of_result(result);
    let own = outings.key(record_activity_id);
    record_eligible_laps(result, reverse)
        .filter(|(record, lap)| {
            outings.key(&record.activity_id) != own
                && record.activity_date.0 < record_date
                && lap.time.is_finite()
                && lap.time > 0.0
        })
        .min_by(|(_, a), (_, b)| a.time.total_cmp(&b.time))
}

/// The direction's record lap and the best lap of another outing before it,
/// each with the outing that rode it.
fn record_and_rival(
    result: &crate::SectionPerformanceResult,
    reverse: bool,
) -> Option<(
    &crate::SectionPerformanceRecord,
    &crate::SectionLap,
    &crate::SectionPerformanceRecord,
    &crate::SectionLap,
)> {
    let (holder, record_lap) = section_record_lap(result, reverse)?;
    let (rival_record, rival) =
        record_rival_lap(result, reverse, &holder.activity_id, holder.activity_date.0)?;
    Some((holder, record_lap, rival_record, rival))
}

/// The two laps a direction's record gain is taken between: the record lap
/// and the best lap of another outing.
#[derive(Debug, Clone, PartialEq)]
pub struct RecordComparison {
    pub lap_time: f64,
    pub lap_estimated: bool,
    pub rival_time: f64,
    pub rival_activity_id: String,
    pub rival_estimated: bool,
}

/// The laps a direction's record is measured between, or `None` when no lap
/// holds the record or no other outing rode the direction.
///
/// The rival lap minus the record lap is the gain a record notification
/// states, and the record's step on the section chart carries the same
/// gain, so both are taken between these two laps.
pub fn section_record_comparison(
    result: &crate::SectionPerformanceResult,
    reverse: bool,
) -> Option<RecordComparison> {
    let (_, record_lap, rival_record, rival) = record_and_rival(result, reverse)?;
    Some(RecordComparison {
        lap_time: record_lap.time,
        lap_estimated: record_lap.estimated,
        rival_time: rival.time,
        rival_activity_id: rival_record.activity_id.clone(),
        rival_estimated: rival.estimated,
    })
}

impl RecordComparison {
    /// The gain these two laps give, and whether either is an estimate.
    pub fn standing(&self) -> SectionStanding {
        SectionStanding {
            gain: self.rival_time - self.lap_time,
            estimated: self.lap_estimated || self.rival_estimated,
        }
    }
}

/// The best other outing dated before `record`, in a section result's
/// selected sport and direction: [`record_rival_lap`]'s time.
pub fn section_record_rival(
    result: &crate::SectionPerformanceResult,
    record: &crate::SectionPerformanceRecord,
) -> Option<f64> {
    record_rival_lap(
        result,
        record.direction == "reverse",
        &record.activity_id,
        record.activity_date.0,
    )
    .map(|(_, lap)| lap.time)
}

/// Whether a section's per-direction best is that direction's record: the
/// lap [`section_record_lap`] names.
pub fn is_section_record_pr(
    result: &crate::SectionPerformanceResult,
    record: &crate::SectionPerformanceRecord,
) -> bool {
    section_record_lap(result, record.direction == "reverse").is_some_and(|(holder, lap)| {
        holder.activity_id == record.activity_id && lap.time == record.best_time
    })
}

/// Marks which of a result's per-direction bests is that direction's record.
pub(crate) fn stamp_section_bests(result: &mut crate::SectionPerformanceResult) {
    let is_pr = |best: &Option<crate::SectionPerformanceRecord>| {
        best.as_ref()
            .is_some_and(|b| is_section_record_pr(result, b))
    };
    let forward = is_pr(&result.best_forward_record);
    let reverse = is_pr(&result.best_reverse_record);
    result.best_forward_is_pr = forward;
    result.best_reverse_is_pr = reverse;
}

/// A section's headline record, with the direction it was set in: of the two
/// directions' records that strictly beat another outing in their own
/// direction, the most recently set.
///
/// A descent is never measured against climbs, a faster record set long ago
/// does not hide a fresh one in the other direction, and a section with no
/// strict record has none.
pub fn headline_section_record(
    result: &crate::SectionPerformanceResult,
) -> Option<(bool, &crate::SectionPerformanceRecord)> {
    [
        (false, result.best_forward_record.as_ref()),
        (true, result.best_reverse_record.as_ref()),
    ]
    .into_iter()
    .filter_map(|(reverse, record)| record.map(|record| (reverse, record)))
    .filter(|(_, record)| is_section_record_pr(result, record))
    .max_by_key(|(_, record)| record.activity_date)
}

/// Share of a section a traversal must cover before it can be its record.
///
/// The rule this replaced compared the lap's own track length against the
/// section's. GPS wobble makes that ratio 1.05 at p50 and 1.34 at p95 on laps
/// squarely on the ground, so a lap joining a third of the way along cleared a
/// 0.7 bar and was crowned fastest on a fragment.
pub const MIN_SECTION_COVERAGE: f64 = 0.9;

/// The length ratio the coverage rule replaced. Still the answer for a row
/// whose coverage has not been measured yet, so an install that has not run
/// the backfill keeps the records it had rather than losing all of them.
pub const MIN_LENGTH_RATIO: f64 = 0.7;

/// True when a traversal covers enough of its section to stand as a record.
///
/// `coverage` is the fraction of the section the lap spans, `None` until the
/// backfill measures it. `lap_metres` and `section_metres` are the fallback,
/// and a section with no length of its own admits everything.
pub fn covers_enough_for_record(
    coverage: Option<f64>,
    lap_metres: f64,
    section_metres: f64,
) -> bool {
    if let Some(coverage) = coverage
        && coverage.is_finite()
    {
        return coverage >= MIN_SECTION_COVERAGE;
    }
    if !section_metres.is_finite() || section_metres <= 0.0 {
        return true;
    }
    lap_metres >= section_metres * MIN_LENGTH_RATIO
}

/// [`covers_enough_for_record`] as a SQL predicate over `section_activities sa`
/// joined to `sections s`, so the indicator queries cannot drift from the Rust.
pub fn complete_traversal_sql() -> String {
    complete_traversal_sql_for("sa", "s")
}

/// An activity's sport as SQL over `activities a` left-joined to
/// `activity_metrics am`: the synced sport, else the one stored with the track.
///
/// An upstream retype rewrites the metrics row and leaves the activity row's
/// sport as it was, so a read that takes `a.sport_type` alone judges a lap
/// under a sport every other section read has moved it out of. Each read that
/// groups, filters or labels by an activity's sport takes it from here.
pub fn activity_sport_sql() -> String {
    activity_sport_sql_for("a", "am")
}

/// The same sport over whichever aliases the caller joined under.
pub fn activity_sport_sql_for(a: &str, am: &str) -> String {
    format!("COALESCE({am}.sport_type, {a}.sport_type)")
}

/// A complete traversal as a `WHERE` fragment, to append after a condition:
/// not a `partial` overlap, and covering enough of the section to stand as a
/// traversal of it. The ranking, the section ledger and the encounters share
/// it, so none of them can take a fragment the record screen refuses.
pub fn complete_traversal_clause(sa: &str, s: &str) -> String {
    format!(
        " AND {sa}.direction != 'partial' AND ({})",
        complete_traversal_sql_for(sa, s)
    )
}

/// The same predicate over whichever aliases the caller joined under.
///
/// A query that reaches the junction twice, as the stale read's subquery does,
/// cannot use `sa` for both halves, and writing the `CASE` out a second time
/// is how the rule drifts from the Rust it mirrors.
pub fn complete_traversal_sql_for(sa: &str, s: &str) -> String {
    format!(
        "CASE WHEN {sa}.coverage IS NOT NULL THEN {sa}.coverage >= {MIN_SECTION_COVERAGE} \
              WHEN {s}.distance_meters IS NULL OR {s}.distance_meters <= 0 THEN 1 \
              ELSE {sa}.distance_meters >= {s}.distance_meters * {MIN_LENGTH_RATIO} END"
    )
}

#[cfg(test)]
mod tests {
    fn effort_lap(
        activity: &str,
        time: f64,
        direction: &str,
        estimated: bool,
        coverage: f64,
    ) -> crate::SectionLap {
        crate::SectionLap {
            pace_text: None,
            id: format!("{activity}-{time}"),
            activity_id: activity.to_string(),
            time,
            pace: 1000.0 / time,
            distance: 1000.0 * coverage,
            direction: direction.to_string(),
            start_index: 0,
            end_index: 10,
            avg_hr: None,
            avg_power: None,
            coverage: Some(coverage),
            excluded: false,
            outside_distance_band: false,
            match_percentage: None,
            is_record: false,
            is_recent_record: false,
            estimated,
            vam_m_per_h: None,
            vertical_w_per_kg: None,
        }
    }

    fn effort_outing(
        activity: &str,
        day: i64,
        laps: Vec<crate::SectionLap>,
    ) -> crate::SectionPerformanceRecord {
        crate::SectionPerformanceRecord {
            activity_id: activity.to_string(),
            activity_name: activity.to_string(),
            activity_date: crate::WholeNumber(day * 86_400),
            lap_count: laps.len() as u32,
            best_time: laps.first().map_or(0.0, |l| l.time),
            best_pace: 0.0,
            best_pace_text: None,
            best_forward_time: None,
            best_reverse_time: None,
            best_estimated: false,
            avg_time: 0.0,
            avg_pace: 0.0,
            avg_pace_text: None,
            direction: "same".to_string(),
            section_distance: 1000.0,
            laps,
        }
    }

    fn span(id: &str, family: &str, start: i64, elapsed: i64) -> OutingSpan {
        OutingSpan {
            activity_id: id.to_string(),
            family: family.to_string(),
            start,
            elapsed,
        }
    }

    fn outings_result(
        efforts: &[(&str, i64, f64)],
        copies: &Outings,
    ) -> crate::SectionPerformanceResult {
        crate::SectionPerformanceResult {
            records: efforts
                .iter()
                .map(|(id, day, time)| {
                    effort_outing(id, *day, vec![effort_lap(id, *time, "same", false, 1.0)])
                })
                .collect(),
            outing_copies: copies.copies(),
            ..Default::default()
        }
    }

    #[test]
    fn two_copies_of_one_outing_each_hold_the_record_over_an_older_outing() {
        let copies = Outings::from_spans(&[
            span("copy_a", "Run", 100_000, 3000),
            span("copy_b", "Run", 100_000, 3000),
            span("older", "Run", 10_000, 3000),
        ]);
        let result = outings_result(
            &[
                ("older", 1, 320.0),
                ("copy_a", 5, 300.0),
                ("copy_b", 5, 300.0),
            ],
            &copies,
        );
        let (holder, lap) = section_record_lap(&result, false).expect("a record");
        assert_eq!(lap.time, 300.0);
        assert!(holder.activity_id.starts_with("copy_"));
        let comparison = section_record_comparison(&result, false).expect("a rival");
        assert_eq!(comparison.rival_activity_id, "older");
        assert_eq!(comparison.standing().gain, 20.0);
        for copy in ["copy_a", "copy_b"] {
            assert!(holds_section_record(
                300.0,
                copy,
                [("older", 320.0), ("copy_a", 300.0), ("copy_b", 300.0)],
                &copies
            ));
        }
    }

    #[test]
    fn copies_of_one_outing_are_one_step_of_the_progression() {
        let copies = Outings::from_spans(&[
            span("copy_a", "Run", 100_000, 3000),
            span("copy_b", "Run", 100_000, 3000),
            span("older", "Run", 10_000, 3000),
            span("slower", "Run", 1_000, 3000),
        ]);
        let result = outings_result(
            &[
                ("slower", 0, 330.0),
                ("older", 1, 320.0),
                ("copy_a", 5, 301.0),
                ("copy_b", 5, 299.0),
            ],
            &copies,
        );
        let steps = section_record_progression(&result, false);
        let times: Vec<f64> = steps.iter().map(|s| s.section_time).collect();
        assert_eq!(times, vec![330.0, 320.0, 299.0]);
        assert_eq!(steps[2].activity_id, "copy_b");
        assert_eq!(steps[2].improvement_secs, Some(21.0));
    }

    #[test]
    fn a_long_span_does_not_join_activities_that_never_ran_at_once() {
        let day = 86_400;
        let copies = Outings::from_spans(&[
            span("long", "Run", 0, 2 * day),
            span("a", "Run", 10_000, 300),
            span("b", "Run", 50_000, 310),
        ]);
        assert_ne!(copies.key("a"), copies.key("b"));
    }

    #[test]
    fn a_copy_with_a_second_longer_time_is_a_record_over_the_older_outing_only() {
        let copies = Outings::from_spans(&[
            span("copy_a", "Run", 100_000, 3000),
            span("copy_b", "Run", 100_001, 3000),
            span("older", "Run", 10_000, 3000),
        ]);
        let result = outings_result(
            &[
                ("older", 1, 320.0),
                ("copy_a", 5, 300.0),
                ("copy_b", 5, 301.0),
            ],
            &copies,
        );
        let comparison = section_record_comparison(&result, false).expect("a record");
        assert_eq!(comparison.rival_activity_id, "older");
        assert_eq!(comparison.standing().gain, 20.0);
    }

    #[test]
    fn two_tied_outings_that_do_not_overlap_stay_a_tie_with_no_record() {
        let copies = Outings::from_spans(&[
            span("morning", "Run", 100_000, 3000),
            span("evening", "Run", 140_000, 3000),
        ]);
        let result = outings_result(&[("morning", 5, 300.0), ("evening", 5, 300.0)], &copies);
        assert!(section_record_lap(&result, false).is_none());
    }

    #[test]
    fn overlapping_rows_of_two_sports_or_with_no_span_stay_two_outings() {
        let copies = Outings::from_spans(&[
            span("ride", "Ride", 100_000, 3000),
            span("run", "Run", 100_000, 3000),
        ]);
        assert_ne!(copies.key("ride"), copies.key("run"));
        assert_eq!(Outings::from_spans(&[span("a", "Run", 1, 0)]).key("a"), "a");
        let nothing = Outings::none();
        assert!(!holds_section_record(
            300.0,
            "a",
            [("a", 300.0), ("b", 300.0)],
            &nothing
        ));
    }

    #[test]
    fn overlap_below_half_of_the_shorter_is_two_outings() {
        let two = Outings::from_spans(&[span("a", "Run", 0, 1000), span("b", "Run", 900, 1000)]);
        assert_ne!(two.key("a"), two.key("b"));
        let one = Outings::from_spans(&[span("a", "Run", 0, 1000), span("b", "Run", 500, 1000)]);
        assert_eq!(one.key("a"), one.key("b"));
    }

    #[test]
    fn two_tied_laps_of_one_activity_are_still_one_record() {
        let result = crate::SectionPerformanceResult {
            records: vec![
                effort_outing(
                    "older",
                    1,
                    vec![effort_lap("older", 320.0, "same", false, 1.0)],
                ),
                effort_outing(
                    "twice",
                    5,
                    vec![
                        effort_lap("twice", 300.0, "same", false, 1.0),
                        effort_lap("twice", 300.0, "same", false, 1.0),
                    ],
                ),
            ],
            ..Default::default()
        };
        assert!(section_record_lap(&result, false).is_some());
    }

    #[test]
    fn a_records_efforts_hold_only_its_direction_and_counted_laps() {
        let records = vec![
            effort_outing("a", 1, vec![effort_lap("a", 100.0, "same", false, 1.0)]),
            effort_outing("b", 2, vec![effort_lap("b", 95.0, "same", false, 1.0)]),
            effort_outing("c", 3, vec![effort_lap("c", 60.0, "reverse", false, 1.0)]),
            effort_outing("d", 4, vec![effort_lap("d", 50.0, "same", false, 0.5)]),
            effort_outing("e", 5, vec![effort_lap("e", 80.0, "same", true, 1.0)]),
            effort_outing("f", 6, vec![effort_lap("f", 90.0, "same", false, 1.0)]),
        ];
        let efforts = record_direction_efforts(&records, false);
        let times: Vec<f64> = efforts.iter().map(|(_, t)| *t).collect();
        assert_eq!(times, vec![100.0, 95.0, 90.0]);
        let (record, best) = efforts
            .iter()
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .expect("an effort");
        assert_eq!(record.activity_id, "f");
        assert_eq!(*best, 90.0);
    }

    #[test]
    fn an_outing_with_two_directions_gives_each_its_own_best() {
        let records = vec![effort_outing(
            "a",
            1,
            vec![
                effort_lap("a", 450.0, "same", false, 1.0),
                effort_lap("a", 400.0, "reverse", false, 1.0),
            ],
        )];
        assert_eq!(record_direction_efforts(&records, true)[0].1, 400.0);
        assert_eq!(record_direction_efforts(&records, false)[0].1, 450.0);
    }

    #[test]
    fn an_outing_with_no_counted_lap_is_absent_and_two_laps_make_one_point() {
        let records = vec![
            effort_outing("a", 1, vec![effort_lap("a", 0.0, "same", false, 1.0)]),
            effort_outing(
                "b",
                2,
                vec![
                    effort_lap("b", 99.0, "same", false, 1.0),
                    effort_lap("b", 97.0, "same", false, 1.0),
                ],
            ),
        ];
        let efforts = record_direction_efforts(&records, false);
        assert_eq!(efforts.len(), 1);
        assert_eq!(efforts[0].1, 97.0);
    }

    #[test]
    fn a_standing_records_series_holds_only_the_direction_it_was_set_in() {
        let records = vec![
            effort_outing("a", 1, vec![effort_lap("a", 100.0, "same", false, 1.0)]),
            effort_outing("b", 2, vec![effort_lap("b", 60.0, "reverse", false, 1.0)]),
            effort_outing("c", 3, vec![effort_lap("c", 90.0, "same", false, 1.0)]),
            effort_outing("d", 4, vec![effort_lap("d", 70.0, "reverse", false, 1.0)]),
        ];
        let result = crate::SectionPerformanceResult {
            records,
            ..Default::default()
        };
        let forward = standing_record_efforts(&result, "c", 90.0, 20);
        let values: Vec<f64> = forward.iter().map(|p| p.value).collect();
        assert_eq!(values, vec![100.0, 90.0]);
        let reverse = standing_record_efforts(&result, "b", 60.0, 20);
        assert_eq!(
            reverse.iter().map(|p| p.value).collect::<Vec<_>>(),
            vec![60.0, 70.0]
        );
        assert!(standing_record_efforts(&result, "c", 91.0, 20).is_empty());
        assert_eq!(standing_record_efforts(&result, "c", 90.0, 1).len(), 1);
    }

    #[test]
    fn podium_places_follow_the_strictly_faster_count() {
        let others = [100.0, 110.0, 120.0, 130.0];
        assert_eq!(podium_place(95.0, &others), Some(1));
        assert_eq!(podium_place(105.0, &others), Some(2));
        assert_eq!(podium_place(115.0, &others), Some(3));
        assert_eq!(podium_place(125.0, &others), None);
        assert_eq!(podium_place(200.0, &others), None);
    }

    #[test]
    fn a_tie_for_second_is_second_for_both_and_a_tie_for_first_is_unplaced() {
        assert_eq!(podium_place(110.0, &[100.0, 110.0, 130.0]), Some(2));
        assert_eq!(podium_place(100.0, &[100.0, 110.0]), None);
    }

    #[test]
    fn a_tie_for_first_shows_second_on_the_route_page() {
        assert_eq!(tie_aware_rank(612.0, &[0.0, 612.0, 620.0]), Some(2));
        assert_eq!(tie_aware_rank(590.0, &[600.0]), Some(1));
        assert_eq!(tie_aware_rank(650.0, &[600.0, 610.0]), Some(3));
        assert_eq!(tie_aware_rank(612.0, &[0.0]), None);
        assert_eq!(tie_aware_rank(0.0, &[612.0]), None);
        assert_eq!(tie_aware_rank(600.0, &[]), None);
    }

    #[test]
    fn rank_counts_only_strictly_faster_rivals_and_a_tie_for_first_has_none() {
        assert_eq!(rank_among(612.0, &[0.0, 612.0, 620.0, 630.0]), None);
        assert_eq!(rank_among(610.0, &[600.0, 610.0]), Some(2));
        assert_eq!(rank_among(610.005, &[600.0, 610.0]), Some(2));
        assert_eq!(rank_among(650.0, &[600.0, 610.0, 620.0, 630.0]), Some(5));
        assert_eq!(rank_among(590.0, &[600.0, 610.0]), Some(1));
        assert_eq!(rank_among(600.0, &[]), None);
    }

    #[test]
    fn a_lone_or_unmeasured_effort_takes_no_place() {
        assert_eq!(podium_place(100.0, &[]), None);
        assert_eq!(podium_place(0.0, &[90.0]), None);
        assert_eq!(podium_place(f64::NAN, &[90.0]), None);
    }

    use super::*;

    #[test]
    fn the_median_of_an_even_count_is_the_mean_of_the_middle_two() {
        assert_eq!(
            median_distance([4000.0, 5000.0, 6000.0, 9000.0]),
            Some(5500.0)
        );
        assert_eq!(median_distance([4000.0, 5000.0, 6000.0]), Some(5000.0));
        assert_eq!(median_distance([0.0, f64::NAN]), None);
    }

    #[test]
    fn the_band_is_five_per_cent_for_cycling_and_running_and_ten_otherwise() {
        assert_eq!(route_distance_band("Ride"), 0.05);
        assert_eq!(route_distance_band("Run"), 0.05);
        assert_eq!(route_distance_band("Walk"), 0.10);
    }

    #[test]
    fn a_record_is_recent_inside_the_window_and_on_its_edge() {
        let now = 10_000_000_i64;
        let day = 86_400.0;
        let window = RECENT_RECORD_WINDOW_DAYS;
        assert_eq!(window, 14);
        assert!(is_recent_record(now as f64 - 13.0 * day, now, window));
        assert!(is_recent_record(now as f64 - 14.0 * day, now, window));
        assert!(!is_recent_record(now as f64 - 15.0 * day, now, window));
        assert!(is_recent_record(now as f64, now, window));
    }

    #[test]
    fn a_future_or_non_finite_start_is_never_recent() {
        let now = 10_000_000_i64;
        assert!(!is_recent_record(now as f64 + 1.0, now, 14));
        assert!(!is_recent_record(f64::NAN, now, 14));
        assert!(!is_recent_record(f64::INFINITY, now, 14));
        assert!(!is_recent_record(f64::NEG_INFINITY, now, 14));
    }

    #[test]
    fn a_time_that_is_not_a_record_is_never_recent_whatever_its_date() {
        let now = 10_000_000_i64;
        assert!(!is_recent_when_record(false, now as f64, now, 14));
        assert!(is_recent_when_record(true, now as f64, now, 14));
        assert!(!is_recent_when_record(
            true,
            now as f64 - 15.0 * 86_400.0,
            now,
            14
        ));
    }

    #[test]
    fn beating_the_best_time_is_a_record() {
        assert!(is_personal_record(611.4, Some(612.4)));
    }

    #[test]
    fn a_time_that_does_not_beat_the_best_is_not_a_record() {
        // (label, time, best)
        let cases = [
            ("matching_the_best_time_is_not_a_record", 612.4, 612.4),
            // 0.4 % of a 30 minute climb is 7 seconds. The old section rule called
            // that a PR, the route rule did not.
            (
                "a_relative_band_does_not_reopen_on_long_efforts",
                1807.0,
                1800.0,
            ),
        ];
        for (label, time, best) in cases {
            assert!(!is_personal_record(time, Some(best)), "{label}");
        }
    }

    #[test]
    fn float_noise_is_not_a_beat() {
        assert!(!is_personal_record(612.4 - 1e-9, Some(612.4)));
        assert!(!is_personal_record(612.4 + 1e-9, Some(612.4)));
    }

    #[test]
    fn having_beaten_nothing_is_not_a_record() {
        assert!(!is_personal_record(612.4, None));
    }

    /// Expected behaviour: the near miss the retired 0.5 % band called a record
    /// is not one at either end of the range it was built to serve.
    #[test]
    fn a_whole_second_off_the_best_or_a_near_miss_is_not_a_record() {
        // (label, time, best)
        let cases = [
            ("a_whole_second_off_the_best_is_not_a_record", 613.0, 612.0),
            (
                "a_whole_second_off_the_best_is_not_a_record",
                1801.0,
                1800.0,
            ),
            (
                "a_near_miss_is_not_a_record_at_any_length_of_effort",
                5.0,
                4.99,
            ),
            (
                "a_near_miss_is_not_a_record_at_any_length_of_effort",
                1800.0,
                1799.0,
            ),
        ];
        for (label, time, best) in cases {
            assert!(
                !is_personal_record(time, Some(best)),
                "{label}: {time} against {best}"
            );
        }
    }

    #[test]
    fn the_tolerance_partitions_the_line_rather_than_leaving_a_gap() {
        // Exactly the tolerance is a beat, anything under it is the same time.
        assert!(is_personal_record(100.0 - PR_TOLERANCE_SECS, Some(100.0)));
        assert!(!is_personal_record(
            100.0 - PR_TOLERANCE_SECS / 2.0,
            Some(100.0)
        ));
    }

    /// Expected behaviour: only the holder of the best time is measured against
    /// the second best. Everyone else is measured against the best and loses.
    #[test]
    fn the_rival_is_the_best_of_the_others() {
        assert_eq!(rival_of(90.0, Some(90.0), Some(100.0)), Some(100.0));
        assert_eq!(rival_of(100.0, Some(90.0), Some(100.0)), Some(90.0));
        assert_eq!(rival_of(90.0, Some(90.0), None), None);
        assert_eq!(rival_of(90.0, None, None), None);
    }

    /// Expected behaviour: the pair is read straight off the set, a tie at the
    /// front gives the same time twice, and an unusable time is not one of them.
    #[test]
    fn the_best_two_are_the_two_fastest_usable_times() {
        assert_eq!(best_two([100.0, 90.0, 110.0]), (Some(90.0), Some(100.0)));
        assert_eq!(best_two([90.0, 90.0]), (Some(90.0), Some(90.0)));
        assert_eq!(best_two([90.0]), (Some(90.0), None));
        assert_eq!(best_two([]), (None, None));
        assert_eq!(best_two([f64::NAN, 0.0, -1.0, 90.0]), (Some(90.0), None));
    }

    /// Expected behaviour: two efforts tied at the best each face the other, so
    /// neither beats it.
    #[test]
    fn a_tie_at_the_best_leaves_both_facing_that_time() {
        assert_eq!(rival_of(90.0, Some(90.0), Some(90.0)), Some(90.0));
        assert!(!is_personal_record(
            90.0,
            rival_of(90.0, Some(90.0), Some(90.0))
        ));
    }

    #[test]
    fn degenerate_inputs_are_never_a_record() {
        assert!(!is_personal_record(0.0, Some(0.0)));
        assert!(!is_personal_record(-5.0, Some(-5.0)));
        assert!(!is_personal_record(f64::NAN, Some(100.0)));
        assert!(!is_personal_record(100.0, Some(f64::INFINITY)));
        // A sentinel best used to have to be rejected here. Absence is `None`
        // now, so no caller can express it as a number at all, and the case
        // that assertion guarded is gone from the type rather than the body.
    }

    /// Expected behaviour: a measured lap is judged on how much of the section
    /// it covers, and an unmeasured one falls back to the length rule rather
    /// than losing its record.
    #[test]
    fn coverage_decides_a_record_once_it_is_measured() {
        assert!(covers_enough_for_record(Some(0.9), 1.0, 1000.0));
        assert!(covers_enough_for_record(Some(1.0), 1.0, 1000.0));
        assert!(!covers_enough_for_record(Some(0.89), 5000.0, 1000.0));

        // The measured case that opened this: 86 per cent of the section's
        // length, 59 per cent of its ground.
        assert!(!covers_enough_for_record(Some(0.59), 860.0, 1000.0));
    }

    #[test]
    fn an_unmeasured_lap_falls_back_to_the_length_rule() {
        assert!(covers_enough_for_record(None, 700.0, 1000.0));
        assert!(!covers_enough_for_record(None, 699.0, 1000.0));
    }

    #[test]
    fn a_section_with_no_length_admits_everything_unmeasured() {
        assert!(covers_enough_for_record(None, 10.0, 0.0));
        assert!(covers_enough_for_record(None, 10.0, f64::NAN));
        assert!(!covers_enough_for_record(Some(0.1), 10.0, 0.0));
    }

    #[test]
    fn a_non_finite_coverage_is_not_a_measurement() {
        assert!(covers_enough_for_record(Some(f64::NAN), 700.0, 1000.0));
        assert!(!covers_enough_for_record(Some(f64::NAN), 699.0, 1000.0));
    }
}
