//! The route highlight computation, over whatever loaded its inputs.
//!
//! The engine answers it from its in-memory tier and a pooled reader answers
//! it from the tables that tier is loaded from, so the arithmetic lives here
//! once rather than twice.

use std::collections::{HashMap, HashSet};

use rusqlite::Connection;
use tracematch::Direction;

/// One route group, as this computation needs it.
pub(crate) struct GroupView<'a> {
    pub group_id: &'a str,
    pub activity_ids: &'a [String],
}

/// One member's effort on a route.
#[derive(Clone)]
pub(crate) struct Effort {
    pub distance: f64,
    pub moving_time: u32,
    pub date: i64,
    pub sport_type: String,
}

impl From<&crate::ActivityMetrics> for Effort {
    fn from(m: &crate::ActivityMetrics) -> Self {
        Effort {
            distance: m.distance,
            moving_time: m.moving_time,
            date: m.date,
            sport_type: m.sport_type.clone(),
        }
    }
}

/// One attempt in a route bucket.
pub(crate) struct BucketMember<'a> {
    pub id: &'a str,
    pub moving_time: u32,
    pub date: i64,
    pub counted: bool,
}

fn bucket_direction(directions: Option<&HashMap<&str, Direction>>, id: &str) -> Option<bool> {
    match directions
        .and_then(|m| m.get(id).copied())
        .unwrap_or(Direction::Same)
    {
        Direction::Same => Some(true),
        Direction::Reverse => Some(false),
        Direction::Partial => None,
    }
}

/// The attempts at one route in one sport and one direction, oldest first.
///
/// Excluded and partial members are not attempts, an activity with no
/// match row reads as forward, and `counted` says whether the distance sits
/// inside the band around the bucket's usual one, the only attempts that
/// hold or contest the record or stand in the trend. The one place the
/// bucket is drawn, for the per-activity highlight and the insights read.
pub(crate) fn bucket_members<'a, F>(
    group: &GroupView<'a>,
    directions: Option<&HashMap<&str, Direction>>,
    excluded: Option<&HashSet<String>>,
    sport: &str,
    forward: bool,
    effort_of: &F,
) -> Vec<BucketMember<'a>>
where
    F: Fn(&str) -> Option<Effort>,
{
    let mut members: Vec<(BucketMember<'a>, f64)> = group
        .activity_ids
        .iter()
        .filter_map(|id| {
            if excluded.is_some_and(|ids| ids.contains(id)) {
                return None;
            }
            if bucket_direction(directions, id)? != forward {
                return None;
            }
            let m = effort_of(id)?;
            if m.sport_type != sport || m.moving_time == 0 || m.distance <= 0.0 {
                return None;
            }
            Some((
                BucketMember {
                    id: id.as_str(),
                    moving_time: m.moving_time,
                    date: m.date,
                    counted: false,
                },
                m.distance,
            ))
        })
        .collect();
    members.sort_by_key(|(m, _)| m.date);
    let counted = crate::persistence::records::counted_for_route_record(
        sport,
        &members.iter().map(|(_, d)| *d).collect::<Vec<f64>>(),
    );
    members
        .into_iter()
        .zip(counted)
        .map(|((mut m, _), counted)| {
            m.counted = counted;
            m
        })
        .collect()
}

/// The clock and limits the insights read judges route buckets by.
pub(crate) struct RouteInsightWindow {
    pub now: i64,
    /// A record is recent when its attempt is on or after this.
    pub recent_since: i64,
    /// A trend is shown only for a bucket whose newest attempt is this
    /// many days old or less.
    pub active_window_days: u32,
    pub history_limit: u32,
}

/// The trend's deadband, the one the section trend uses.
const ROUTE_TREND_DEADBAND: f64 = 0.02;

/// A route's trend over counted moving times, oldest to newest: the sign and
/// the size (recent median minus previous median, in seconds) from the same
/// two medians. Every reader of a route's trend, the insights read and the
/// highlight a notification is judged by, takes it from here.
fn route_trend(times: &[f64]) -> (i8, Option<f64>) {
    let Some((previous, recent)) = crate::stats::trend::median_window_medians(times) else {
        return (0, None);
    };
    let trend =
        crate::stats::trend::classify_time(previous, recent, ROUTE_TREND_DEADBAND).unwrap_or(0);
    (trend, (trend != 0).then_some(recent - previous))
}

/// Every route bucket (route, sport, direction) holding a recent record or
/// an eligible trend, recent records first and then newest attempt.
///
/// Both verdicts read the bucket's counted attempts only, on moving time,
/// the series the record rule is on. A record is the fastest counted
/// attempt beating every other counted one. A trend is the section median
/// window rule, and is withheld when the newest attempt is older than the
/// active window.
pub(crate) fn route_insights<'a, F>(
    groups: &[GroupView<'a>],
    directions: &HashMap<&'a str, HashMap<&'a str, Direction>>,
    excluded: &HashMap<String, HashSet<String>>,
    route_names: &HashMap<String, String>,
    effort_of: F,
    window: &RouteInsightWindow,
) -> Vec<crate::FfiRouteInsight>
where
    F: Fn(&str) -> Option<Effort>,
{
    let mut rows: Vec<(crate::FfiRouteInsight, i64)> = Vec::new();
    for group in groups {
        let gid = group.group_id;
        let dir_map = directions.get(gid);
        let skipped = excluded.get(gid);
        let mut buckets: std::collections::BTreeSet<(String, bool)> =
            std::collections::BTreeSet::new();
        for id in group.activity_ids {
            if skipped.is_some_and(|ids| ids.contains(id)) {
                continue;
            }
            let Some(effort) = effort_of(id) else {
                continue;
            };
            if let Some(forward) = bucket_direction(dir_map, id) {
                buckets.insert((effort.sport_type, forward));
            }
        }
        for (sport, forward) in buckets {
            let members = bucket_members(group, dir_map, skipped, &sport, forward, &effort_of);
            let counted: Vec<&BucketMember<'_>> = members.iter().filter(|m| m.counted).collect();
            let (Some(newest), Some((best_at, best))) = (
                counted.last(),
                counted
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, m)| m.moving_time),
            ) else {
                continue;
            };
            let rival = counted
                .iter()
                .enumerate()
                .filter(|(at, _)| *at != best_at)
                .map(|(_, m)| f64::from(m.moving_time))
                .reduce(f64::min);
            let is_recent_record = best.date >= window.recent_since
                && crate::persistence::records::is_personal_record(
                    f64::from(best.moving_time),
                    rival,
                );
            let days_since_last = crate::calendar_days_between(newest.date, window.now);
            let times: Vec<f64> = counted.iter().map(|m| f64::from(m.moving_time)).collect();
            let (verdict, size) = route_trend(&times);
            let trend = crate::persistence::sections::ranking::eligible_trend(
                verdict,
                days_since_last,
                window.active_window_days,
            )
            .unwrap_or(0);
            let trend_seconds = size.filter(|_| trend != 0);
            if !is_recent_record && trend == 0 {
                continue;
            }
            rows.push((
                crate::FfiRouteInsight {
                    route_id: gid.to_string(),
                    route_name: route_names.get(gid).cloned().unwrap_or_default(),
                    sport_type: sport,
                    is_reverse: !forward,
                    is_recent_record,
                    trend,
                    trend_seconds,
                    best_time: f64::from(best.moving_time),
                    days_since_last,
                    attempt_count: counted.len() as u32,
                    recent_efforts: crate::persistence::screens::series_tail(
                        counted.iter(),
                        window.history_limit,
                        |m| (f64::from(m.moving_time), m.date as f64),
                    ),
                },
                newest.date,
            ));
        }
    }
    rows.sort_by(|(a, a_newest), (b, b_newest)| {
        b.is_recent_record
            .cmp(&a.is_recent_record)
            .then(b_newest.cmp(a_newest))
            .then_with(|| a.route_id.cmp(&b.route_id))
            .then_with(|| a.sport_type.cmp(&b.sport_type))
            .then(a.is_reverse.cmp(&b.is_reverse))
    });
    rows.into_iter().map(|(row, _)| row).collect()
}

pub(crate) fn excluded_members(conn: &Connection) -> HashMap<String, HashSet<String>> {
    let mut excluded: HashMap<String, HashSet<String>> = HashMap::new();
    let Ok(mut stmt) =
        conn.prepare("SELECT route_id, activity_id FROM activity_matches WHERE excluded = 1")
    else {
        return excluded;
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    }) else {
        return excluded;
    };
    for (route_id, activity_id) in rows.flatten() {
        excluded.entry(route_id).or_default().insert(activity_id);
    }
    excluded
}

/// The name each route is shown under, keyed by group.
pub(crate) fn route_names(conn: &Connection) -> HashMap<String, String> {
    crate::persistence::routes::pooled::all_route_names(conn)
}

/// The highlights for `activity_ids`, one per activity that is in a group.
///
/// `groups` may be every group or only the ones holding a requested
/// activity: a group holding none contributes to neither the membership
/// map nor any cache key, so narrowing it does not change the answer.
/// `effort_of` stays a lookup rather than a map so the engine path reads
/// its own metrics tier without copying it.
pub(crate) fn route_highlights<'a, F>(
    groups: &[GroupView<'a>],
    directions: &HashMap<&'a str, HashMap<&'a str, Direction>>,
    excluded: &HashMap<String, HashSet<String>>,
    route_names: &HashMap<String, String>,
    effort_of: F,
    activity_ids: &[String],
) -> Vec<crate::FfiActivityRouteHighlight>
where
    F: Fn(&str) -> Option<Effort>,
{
    let requested: std::collections::HashSet<&str> =
        activity_ids.iter().map(|s| s.as_str()).collect();

    // Which group each requested activity belongs to.
    let mut activity_to_group: HashMap<&str, &GroupView<'a>> = HashMap::new();
    for group in groups {
        for aid in group.activity_ids {
            if requested.contains(aid.as_str())
                && bucket_direction(directions.get(group.group_id), aid).is_some()
                && !excluded
                    .get(group.group_id)
                    .is_some_and(|ids| ids.contains(aid))
            {
                activity_to_group.insert(aid.as_str(), group);
            }
        }
    }

    if activity_to_group.is_empty() {
        log::debug!("route_highlights: groups=0 members=0 prs=0 trends=0");
        return vec![];
    }
    let groups_considered = activity_to_group
        .values()
        .map(|group| group.group_id)
        .collect::<HashSet<_>>()
        .len();

    // Cache keyed by group, direction and sport.
    // (best_moving_time, second_best_moving_time, per-activity data)
    type GroupCache<'a> = HashMap<
        (&'a str, bool, String),
        (u32, u32, HashMap<&'a str, (i8, Option<f64>, u32, bool)>),
    >;
    let mut group_cache: GroupCache<'_> = HashMap::new();
    let mut results = Vec::new();
    let mut members_ranked = 0usize;

    for (&aid, group) in &activity_to_group {
        let gid = group.group_id;
        let Some(this_is_forward) = bucket_direction(directions.get(gid), aid) else {
            continue;
        };

        let Some(this_effort) = effort_of(aid) else {
            continue;
        };

        let cache_key = (gid, this_is_forward, this_effort.sport_type.clone());

        if let std::collections::hash_map::Entry::Vacant(e) = group_cache.entry(cache_key.clone()) {
            let members = bucket_members(
                group,
                directions.get(gid),
                excluded.get(gid),
                &this_effort.sport_type,
                this_is_forward,
                &effort_of,
            );
            members_ranked += members.len();
            let counts: Vec<bool> = members.iter().map(|m| m.counted).collect();

            if members.is_empty() {
                e.insert((0u32, u32::MAX, HashMap::new()));
            } else {
                let mut best_moving_time: u32 = u32::MAX;
                let mut second_best_moving_time: u32 = u32::MAX;
                let mut trends: HashMap<&str, (i8, Option<f64>, u32, bool)> = HashMap::new();
                let mut counted_times: Vec<f64> = Vec::new();
                for (
                    n,
                    BucketMember {
                        id: mid,
                        moving_time,
                        ..
                    },
                ) in members.iter().enumerate()
                {
                    if counts[n] {
                        counted_times.push(f64::from(*moving_time));
                    }
                    // The verdict the route insights give, over the counted
                    // attempts up to and including this one.
                    let (trend, trend_seconds) = if counts[n] {
                        route_trend(&counted_times)
                    } else {
                        (0, None)
                    };
                    trends.insert(mid, (trend, trend_seconds, *moving_time, counts[n]));
                    if !counts[n] {
                        continue;
                    }
                    if *moving_time < best_moving_time {
                        second_best_moving_time = best_moving_time;
                        best_moving_time = *moving_time;
                    } else if *moving_time < second_best_moving_time {
                        second_best_moving_time = *moving_time;
                    }
                }

                if best_moving_time == u32::MAX {
                    best_moving_time = 0;
                }
                e.insert((best_moving_time, second_best_moving_time, trends));
            }
        }

        if let Some((best_moving_time, second_best_moving_time, trends)) =
            group_cache.get(&cache_key)
        {
            let (trend, trend_seconds, moving_time, counted) =
                trends.get(aid).copied().unwrap_or((0, None, 0, false));
            // The record is beaten, not matched, so this effort is judged
            // against the best of the others: the second best when it holds
            // the best itself, and nothing at all when it is alone.
            let rival = crate::persistence::records::rival_of(
                moving_time as f64,
                (*best_moving_time > 0).then_some(*best_moving_time as f64),
                (*second_best_moving_time != u32::MAX).then_some(*second_best_moving_time as f64),
            );
            let is_pr = crate::persistence::records::is_personal_record(moving_time as f64, rival);
            let is_pr = is_pr && counted;
            // An attempt outside the distance band is no attempt at the record, so
            // it has no gap to it.
            let time_delta_seconds = if counted && moving_time > 0 && *best_moving_time > 0 {
                Some(moving_time as i32 - *best_moving_time as i32)
            } else {
                None
            };
            let pr_improvement_seconds = if is_pr
                && *second_best_moving_time != u32::MAX
                && *second_best_moving_time > moving_time
            {
                Some(*second_best_moving_time - moving_time)
            } else {
                None
            };
            let route_name = route_names.get(gid).cloned().unwrap_or_default();
            results.push(crate::FfiActivityRouteHighlight {
                activity_id: aid.to_string(),
                route_id: gid.to_string(),
                label: crate::route_chip_label(&route_name, is_pr),
                route_name,
                is_pr,
                trend,
                trend_seconds,
                time_delta_seconds,
                pr_improvement_seconds,
            });
        }
    }

    log::debug!(
        "route_highlights: groups={} members={} prs={} trends={}",
        groups_considered,
        members_ranked,
        results.iter().filter(|r| r.is_pr).count(),
        results.iter().filter(|r| r.trend != 0).count()
    );
    results
}
