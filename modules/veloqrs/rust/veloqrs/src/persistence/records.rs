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

/// The best time among `laps`, given as `(activity, time)`, of any activity
/// but `activity_id`.
///
/// A second lap of the same outing is not a rival: the record is the
/// athlete's best outing over the ground, so a lapped session cannot hold it
/// against itself, and two tied laps of one session against slower outings
/// elsewhere are that session's record.
pub fn best_of_other_activities<'a>(
    laps: impl IntoIterator<Item = (&'a str, f64)>,
    activity_id: &str,
) -> Option<f64> {
    laps.into_iter()
        .filter(|(activity, time)| *activity != activity_id && time.is_finite() && *time > 0.0)
        .map(|(_, time)| time)
        .reduce(f64::min)
}

/// The one section record judgement: a lap of `activity_id` taking `time_secs`
/// holds the record when it strictly beats the best of `laps`, the eligible
/// laps of its section, sport and direction, from any other activity.
///
/// Every surface that marks a section record asks this: the scatter's ring,
/// the stats row's and the calendar's trophy, the lap list, the activity's
/// encounters and the PR notification.
pub fn holds_section_record<'a>(
    time_secs: f64,
    activity_id: &str,
    laps: impl IntoIterator<Item = (&'a str, f64)>,
) -> bool {
    is_personal_record(time_secs, best_of_other_activities(laps, activity_id))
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
    let sql = format!(
        "SELECT sa.lap_time, m.date, sa.activity_id, sa.start_index, sa.end_index,
                sa.direction, sa.projected_m
         FROM section_activities sa
         JOIN activity_metrics m ON m.activity_id = sa.activity_id
         JOIN sections s ON s.id = sa.section_id
         WHERE sa.section_id = ?1 AND sa.excluded = 0 AND sa.lap_time > 0
           AND sa.direction IN ('same', 'reverse') AND ({})
         ORDER BY m.date",
        complete_traversal_sql_for("sa", "s")
    );
    let Ok(mut stmt) = conn.prepare(&sql) else {
        return Vec::new();
    };
    let rows: Vec<(RecordPass, bool, bool)> = stmt
        .query_map([section_id], |row| {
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
    let mut passes = Vec::new();
    for reverse in [false, true] {
        let direction: Vec<_> = rows.iter().filter(|r| r.1 == reverse).collect();
        let timed_on_ground = direction.iter().any(|r| !r.2);
        passes.extend(
            direction
                .into_iter()
                .filter(|r| !timed_on_ground || !r.2)
                .map(|r| {
                    (
                        r.0.date,
                        r.0.time,
                        r.0.activity_id.clone(),
                        r.0.start_index,
                        r.0.end_index,
                    )
                }),
        );
    }
    passes.sort_by_key(|p| p.0);
    passes
        .into_iter()
        .map(
            |(date, time, activity_id, start_index, end_index)| RecordPass {
                time,
                date,
                activity_id,
                start_index,
                end_index,
            },
        )
        .collect()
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
    holds_section_record(lap.time, &record.activity_id, laps).then_some((record, lap))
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
/// [`section_record_comparison`] names, the best other outing, rather than
/// over the step before it.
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
    let mut steps: Vec<crate::FfiRecordStep> = Vec::new();
    for (record, lap) in laps {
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
    if let (Some(step), Some((gain_secs, gain_speed))) =
        (steps.last_mut(), record_gain(result, reverse))
    {
        step.improvement_secs = Some(gain_secs);
        step.improvement_speed = Some(gain_speed);
    }
    steps
}

/// The record lap's gain over the best other outing as `(seconds, speed)`,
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

/// The direction's record lap and the best lap of another outing it is
/// measured against, each with the outing that rode it.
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
    let (rival_record, rival) = record_eligible_laps(result, reverse)
        .filter(|(record, lap)| {
            record.activity_id != holder.activity_id && lap.time.is_finite() && lap.time > 0.0
        })
        .min_by(|(_, a), (_, b)| a.time.total_cmp(&b.time))?;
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

/// The best other outing in a section result's selected sport and direction.
pub fn section_record_rival(
    result: &crate::SectionPerformanceResult,
    record: &crate::SectionPerformanceRecord,
) -> Option<f64> {
    best_of_other_activities(
        record_eligible_laps(result, record.direction == "reverse")
            .map(|(r, lap)| (r.activity_id.as_str(), lap.time)),
        &record.activity_id,
    )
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
