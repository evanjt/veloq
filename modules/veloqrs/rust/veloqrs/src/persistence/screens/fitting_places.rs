//! The athlete's routes and sections near a point, best fit for one planned session first.
//!
//! The entry is read from the plan by its owner and key, never handed in as figures, so the
//! list cannot disagree with the plan. Candidates are ranked on stored rows read in two
//! statements, one for route groups and one for sections, and figures and lines are read only
//! for the places returned.

use rusqlite::Connection;
use tracematch::SectionClass;
use tracematch::sections::interestingness::CLIMB_GRADE_PCT;

use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::line_simplify::METRES_PER_DEGREE;
use crate::persistence::nearby_routes::pooled::{route_figures, section_place};
use crate::persistence::nearby_routes::{
    FIT_RADIUS_METRES, LineAsk, NEARBY_LIMIT, NearbyKind, NearbyPlace, USUAL_START_RADIUS_METRES,
    metres_to_point,
};
use crate::persistence::route_lines::MIN_ROUTE_ACTIVITIES;
use crate::persistence::week_plan::fit_session::{FitSession, fit_session};

/// The ground the athlete wants the places on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiFitTerrain {
    /// Every route and section.
    All,
    /// Sections classed flat whose steepest held grade stays under a climb's. A route holds no
    /// class or grade, so none is listed.
    Flat,
    /// Sections classed as climbs. A route holds no class, so none is listed.
    Climbs,
}

/// Why a place suits the session: the session's figure beside the place's.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiPlaceFit {
    /// The session plans no distance, time or work part, so places come nearest first.
    Nearest,
    /// The route's length beside the planned distance.
    Distance {
        /// Unit: metre.
        planned_meters: f64,
        /// Unit: metre.
        place_meters: f64,
    },
    /// The last counted time on the route beside the planned time.
    Time {
        /// Unit: second.
        planned_seconds: f64,
        /// Unit: second.
        last_seconds: f64,
    },
    /// The section's length beside the longest work part's distance, which it outlasts.
    WorkDistance {
        /// Unit: metre.
        planned_meters: f64,
        /// Unit: metre.
        place_meters: f64,
    },
    /// The best time on the section beside the longest work part's time, which it outlasts.
    WorkTime {
        /// Unit: second.
        planned_seconds: f64,
        /// Unit: second.
        best_seconds: f64,
    },
}

/// Where the places were looked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiFitAnchor {
    /// Around the point the caller gave.
    Fix,
    /// Around where the athlete most often starts the entry's sport. No position is carried.
    UsualStart,
    /// Nowhere to look: no point, and no start held in the sport's family.
    None,
}

/// The places offered for a planned session and where they were looked for.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFittingPlaces {
    pub anchor: FfiFitAnchor,
    pub places: Vec<FfiFittingPlace>,
}

impl FfiFittingPlaces {
    fn empty() -> Self {
        Self {
            anchor: FfiFitAnchor::None,
            places: Vec::new(),
        }
    }
}

/// One place offered for a planned session, with why it fits.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFittingPlace {
    /// The place as the nearby read carries it. Every place here is offered.
    pub place: NearbyPlace,
    pub fit: FfiPlaceFit,
    /// Whether the athlete chose this place for the entry.
    pub chosen: bool,
}

/// What a planned distance or time asks of a route.
#[derive(Debug, Clone, Copy, PartialEq)]
enum RouteRule {
    /// Unit: metre.
    Distance(f64),
    /// Unit: second.
    Time(f64),
}

/// What the longest work parts ask of a section: to outlast each that is set.
#[derive(Debug, Clone, Copy, PartialEq)]
struct WorkRule {
    /// Unit: metre.
    metres: Option<f64>,
    /// Unit: second.
    seconds: Option<f64>,
}

/// A route or section in reach, with the stored figures it is ranked on.
#[derive(Debug, Clone, PartialEq)]
struct Candidate {
    kind: NearbyKind,
    id: String,
    /// The route's representative, whose line the row carries. `None` for a section.
    representative: Option<String>,
    /// Unit: metre.
    away: f64,
    /// The route's representative's length, or the section's own.
    /// Unit: metre.
    metres: f64,
    /// A route's last counted time, or a section's best, as stored.
    /// Unit: second.
    seconds: Option<f64>,
}

fn route_rule(session: &FitSession) -> Option<RouteRule> {
    if let Some(metres) = session.planned_metres.filter(|m| *m > 0.0) {
        return Some(RouteRule::Distance(metres));
    }
    session
        .planned_seconds
        .filter(|s| *s > 0.0)
        .map(RouteRule::Time)
}

fn work_rule(session: &FitSession) -> Option<WorkRule> {
    (session.work_metres.is_some() || session.work_seconds.is_some()).then_some(WorkRule {
        metres: session.work_metres,
        seconds: session.work_seconds,
    })
}

/// A route fits a planned distance within this share of it.
const ROUTE_DISTANCE_TOLERANCE: f64 = 0.10;
/// A route's length is never held tighter than this to the planned distance.
/// Unit: metre.
const ROUTE_DISTANCE_FLOOR_METRES: f64 = 500.0;
/// A route fits a planned time within this share of it.
const ROUTE_TIME_TOLERANCE: f64 = 0.10;
/// A route's last time is never held tighter than this to the planned time.
/// Unit: second.
const ROUTE_TIME_FLOOR_SECONDS: f64 = 180.0;
/// Past this share a section fits any work part, so the list would tell nothing apart.
const WORK_OVERSHOOT_TOLERANCE: f64 = 0.25;

/// How far a route's figure lies from the planned one, as a share of it. `None` when the route
/// holds no figure to compare, when it lies outside the window the plan allows, and for a route
/// never timed when ranked on time.
fn route_misfit(rule: RouteRule, metres: f64, last_seconds: Option<f64>) -> Option<f64> {
    let (planned, actual, tolerance, floor) = match rule {
        RouteRule::Distance(planned) => (
            planned,
            Some(metres).filter(|m| *m > 0.0)?,
            ROUTE_DISTANCE_TOLERANCE,
            ROUTE_DISTANCE_FLOOR_METRES,
        ),
        RouteRule::Time(planned) => (
            planned,
            last_seconds.filter(|s| *s > 0.0)?,
            ROUTE_TIME_TOLERANCE,
            ROUTE_TIME_FLOOR_SECONDS,
        ),
    };
    let gap = (actual - planned).abs();
    (gap <= (planned * tolerance).max(floor)).then(|| gap / planned)
}

/// How far a section outlasts the longest work parts, as a share of the longer. `None` when it
/// falls short of one or outlasts it by more than [`WORK_OVERSHOOT_TOLERANCE`], and for a section
/// never timed when a part is set by time.
fn work_misfit(rule: WorkRule, metres: f64, best_seconds: Option<f64>) -> Option<f64> {
    let ceiling = 1.0 + WORK_OVERSHOOT_TOLERANCE;
    let mut misfit = 0.0_f64;
    if let Some(need) = rule.metres {
        if metres < need || metres > need * ceiling {
            return None;
        }
        misfit = misfit.max((metres - need) / need);
    }
    if let Some(need) = rule.seconds {
        let best = best_seconds?;
        if best < need || best > need * ceiling {
            return None;
        }
        misfit = misfit.max((best - need) / need);
    }
    Some(misfit)
}

/// The place's fit from the figures its row carries, with the misfit the list is ordered by.
fn fit_of(
    place: &NearbyPlace,
    route: Option<RouteRule>,
    work: Option<WorkRule>,
) -> Option<(f64, FfiPlaceFit)> {
    match place.kind {
        NearbyKind::Route => {
            let rule = route?;
            let last = place.last_time_seconds.map(f64::from);
            let misfit = route_misfit(rule, place.distance_meters, last)?;
            let fit = match rule {
                RouteRule::Distance(planned) => FfiPlaceFit::Distance {
                    planned_meters: planned,
                    place_meters: place.distance_meters,
                },
                RouteRule::Time(planned) => FfiPlaceFit::Time {
                    planned_seconds: planned,
                    last_seconds: last?,
                },
            };
            Some((misfit, fit))
        }
        NearbyKind::Section => {
            let rule = work?;
            let best = place.best_time_seconds.map(f64::from);
            let misfit = work_misfit(rule, place.distance_meters, best)?;
            let fit = match (rule.metres, rule.seconds) {
                (Some(need), _) => FfiPlaceFit::WorkDistance {
                    planned_meters: need,
                    place_meters: place.distance_meters,
                },
                (None, Some(need)) => FfiPlaceFit::WorkTime {
                    planned_seconds: need,
                    best_seconds: best?,
                },
                (None, None) => return None,
            };
            Some((misfit, fit))
        }
    }
}

/// The routes and sections of the entry's sport family whose start lies within
/// [`FIT_RADIUS_METRES`] of the point, best fit first, at most [`NEARBY_LIMIT`]. A planned
/// distance offers the routes within its window and ranks them by how close their length is, else
/// a planned time does the same on the last counted time. Equal gaps go most run first. Work parts
/// rank the sections that outlast the longest of them by no more than
/// [`WORK_OVERSHOOT_TOLERANCE`] of it. An entry with none of these lists the nearest places.
/// Empty for an entry that is not a held session or race, a virtual or strength entry, and while
/// detection is off.
pub(crate) fn fitting_places(
    conn: &Connection,
    owner: FfiPlanOwner,
    key: &str,
    point: Option<(f64, f64)>,
    terrain: FfiFitTerrain,
    line_ask: LineAsk,
) -> FfiFittingPlaces {
    if !crate::persistence::settings::detection_enabled_from(conn) {
        return FfiFittingPlaces::empty();
    }
    let Some(session) = fit_session(conn, owner, key) else {
        return FfiFittingPlaces::empty();
    };
    let sport = session.sport.as_str();
    if sport.is_empty() || crate::sport::is_virtual(sport) || crate::sport::is_strength(sport) {
        return FfiFittingPlaces::empty();
    }
    let family = crate::sport::family_of(sport);
    // A point that is not a position is no point, so the usual start answers.
    let point = point.filter(|(lat, lng)| lat.is_finite() && lng.is_finite());
    let (anchor, (latitude, longitude)) = match point {
        Some(fix) => (FfiFitAnchor::Fix, fix),
        None => match usual_start(conn, &family) {
            Some(start) => (FfiFitAnchor::UsualStart, start),
            None => return FfiFittingPlaces::empty(),
        },
    };
    let route = route_rule(&session);
    let work = work_rule(&session);
    let nearest = route.is_none() && work.is_none();

    let mut candidates: Vec<Candidate> = Vec::new();
    if terrain == FfiFitTerrain::All && (nearest || route.is_some()) {
        let timed = matches!(route, Some(RouteRule::Time(_)));
        candidates.extend(route_candidates(conn, &family, latitude, longitude, timed));
    }
    if nearest || work.is_some() {
        candidates.extend(section_candidates(
            conn, &family, latitude, longitude, terrain,
        ));
    }
    let mut ranked: Vec<(f64, Candidate)> = candidates
        .into_iter()
        .filter_map(|c| {
            let misfit = if nearest {
                Some(c.away)
            } else {
                match c.kind {
                    NearbyKind::Route => route.and_then(|r| route_misfit(r, c.metres, c.seconds)),
                    NearbyKind::Section => work.and_then(|w| work_misfit(w, c.metres, c.seconds)),
                }
            };
            misfit.map(|m| (m, c))
        })
        .collect();
    ranked.sort_by(|a, b| {
        a.0.total_cmp(&b.0)
            .then_with(|| a.1.away.total_cmp(&b.1.away))
            .then_with(|| a.1.id.cmp(&b.1.id))
    });

    // Stored figures rank the candidates, and the figures a row carries decide its fit.
    let chosen = crate::persistence::plan_places::chosen_of(conn, owner, key);
    let mut places: Vec<(f64, FfiFittingPlace)> = Vec::new();
    for (_, candidate) in ranked {
        if places.len() == NEARBY_LIMIT {
            break;
        }
        let built = match candidate.kind {
            NearbyKind::Route => route_place(conn, &family, &candidate, line_ask),
            NearbyKind::Section => {
                section_place(conn, sport, &candidate.id, candidate.away, line_ask)
            }
        };
        let Some(mut place) = built else {
            continue;
        };
        place.offered = true;
        let fitted = if nearest {
            Some((candidate.away, FfiPlaceFit::Nearest))
        } else {
            fit_of(&place, route, work)
        };
        if let Some((misfit, fit)) = fitted {
            let chosen = chosen
                .as_ref()
                .is_some_and(|c| c.kind == place.kind && c.id == place.id);
            places.push((misfit, FfiFittingPlace { place, fit, chosen }));
        }
    }
    places.sort_by(|a, b| {
        a.0.total_cmp(&b.0)
            .then_with(|| b.1.place.pass_count.cmp(&a.1.place.pass_count))
            .then_with(|| a.1.place.away_meters.total_cmp(&b.1.place.away_meters))
            .then_with(|| a.1.place.id.cmp(&b.1.place.id))
    });
    FfiFittingPlaces {
        anchor,
        places: places.into_iter().map(|(_, place)| place).collect(),
    }
}

/// The place the athlete starts from most: the start with the most starts of the sport family
/// within [`USUAL_START_RADIUS_METRES`] of it, simulated worlds left out, ties to the most recent
/// activity. The point is the mean of those starts. `None` when the family holds no start.
pub(crate) fn usual_start(conn: &Connection, family: &[&str]) -> Option<(f64, f64)> {
    let listed = serde_json::to_string(family).ok()?;
    let mut stmt = conn
        .prepare(
            "SELECT m.sport_type, s.start_point_lat, s.start_point_lng, m.date, m.activity_id
             FROM activity_metrics m JOIN signatures s ON s.activity_id = m.activity_id
             WHERE s.start_point_lat IS NOT NULL AND s.start_point_lng IS NOT NULL
               AND m.sport_type IN (SELECT value FROM json_each(?1))",
        )
        .ok()?;
    // Sorted by latitude so each start looks only at the band within the radius.
    let mut starts: Vec<(f64, f64, i64, String)> = stmt
        .query_map([listed], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, f64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, String>(4)?,
            ))
        })
        .ok()?
        .flatten()
        .filter(|(sport, lat, lng, ..)| {
            !crate::sport::is_virtual(sport) && lat.is_finite() && lng.is_finite()
        })
        .map(|(_, lat, lng, date, id)| (lat, lng, date, id))
        .collect();
    starts.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.3.cmp(&b.3)));
    let band = USUAL_START_RADIUS_METRES / METRES_PER_DEGREE;
    let within = |i: usize| -> Vec<usize> {
        let (lat, lng, ..) = starts[i];
        let from = starts.partition_point(|s| s.0 < lat - band);
        let at = crate::GpsPoint {
            latitude: lat,
            longitude: lng,
            elevation: None,
        };
        (from..starts.len())
            .take_while(|&j| starts[j].0 <= lat + band)
            .filter(|&j| {
                let other = crate::GpsPoint {
                    latitude: starts[j].0,
                    longitude: starts[j].1,
                    elevation: None,
                };
                metres_to_point(&other, at.latitude, at.longitude) <= USUAL_START_RADIUS_METRES
            })
            .collect()
    };
    let mut best: Option<(usize, i64, &str, Vec<usize>)> = None;
    for i in 0..starts.len() {
        let near = within(i);
        let key = (near.len(), starts[i].2);
        let better = match &best {
            None => true,
            Some((n, date, id, _)) => {
                key > (*n, *date) || (key == (*n, *date) && starts[i].3.as_str() < *id)
            }
        };
        if better {
            best = Some((near.len(), starts[i].2, starts[i].3.as_str(), near));
        }
    }
    let (_, _, _, near) = best?;
    let n = near.len() as f64;
    let (lat, lng) = near
        .iter()
        .fold((0.0, 0.0), |(a, b), &i| (a + starts[i].0, b + starts[i].1));
    Some((lat / n, lng / n))
}

/// The degrees of latitude and longitude the reach spans at `latitude`.
fn pads(latitude: f64) -> (f64, f64) {
    let lat_pad = FIT_RADIUS_METRES / METRES_PER_DEGREE;
    (
        lat_pad,
        lat_pad / latitude.to_radians().cos().abs().max(0.01),
    )
}

/// Every route done at least [`MIN_ROUTE_ACTIVITIES`] times with an attempt in the family whose
/// representative starts in reach, in one statement. With `timed`, each carries the moving time
/// of its latest counted attempt in the family.
fn route_candidates(
    conn: &Connection,
    family: &[&str],
    latitude: f64,
    longitude: f64,
    timed: bool,
) -> Vec<Candidate> {
    let (lat_pad, lng_pad) = pads(latitude);
    let listed = serde_json::to_string(family).unwrap_or_else(|_| "[]".to_owned());
    // A counted attempt is a timed member not taken out of the route and not a partial match.
    let last = if timed {
        "(SELECT lm.moving_time FROM route_members rm
          JOIN activity_metrics lm ON lm.activity_id = rm.activity_id
          LEFT JOIN activity_matches x ON x.route_id = rm.route_id
               AND x.activity_id = rm.activity_id
          WHERE rm.route_id = g.id AND lm.moving_time > 0
            AND lm.sport_type IN (SELECT value FROM json_each(?1))
            AND x.excluded IS NOT 1
            AND (x.direction IS NULL OR LOWER(x.direction) <> 'partial')
          ORDER BY lm.date DESC, lm.activity_id DESC LIMIT 1)"
    } else {
        "NULL"
    };
    let sql = format!(
        "SELECT g.id, g.representative_id, s.start_point_lat, s.start_point_lng,
                COALESCE(m.distance, 0.0), {last}
         FROM route_groups g
         JOIN signatures s ON s.activity_id = g.representative_id
         LEFT JOIN activity_metrics m ON m.activity_id = g.representative_id
         WHERE COALESCE(g.activity_count,
                        (SELECT COUNT(*) FROM route_members c WHERE c.route_id = g.id)) >= ?2
           AND g.bounds_max_lat >= ?3 AND g.bounds_min_lat <= ?4
           AND g.bounds_max_lng >= ?5 AND g.bounds_min_lng <= ?6
           AND (g.sport_type IN (SELECT value FROM json_each(?1))
                OR EXISTS (SELECT 1 FROM route_members f
                           JOIN activity_metrics fm ON fm.activity_id = f.activity_id
                           WHERE f.route_id = g.id
                             AND fm.sport_type IN (SELECT value FROM json_each(?1))))"
    );
    let Ok(mut stmt) = conn.prepare(&sql) else {
        return Vec::new();
    };
    let rows = stmt.query_map(
        rusqlite::params![
            listed,
            MIN_ROUTE_ACTIVITIES,
            latitude - lat_pad,
            latitude + lat_pad,
            longitude - lng_pad,
            longitude + lng_pad
        ],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, f64>(2)?,
                row.get::<_, f64>(3)?,
                row.get::<_, f64>(4)?,
                row.get::<_, Option<f64>>(5)?,
            ))
        },
    );
    let Ok(rows) = rows else {
        return Vec::new();
    };
    let candidates: Vec<Candidate> = rows
        .filter_map(Result::ok)
        .filter_map(|(id, representative, lat, lng, metres, seconds)| {
            let away = metres_to_point(&crate::GpsPoint::new(lat, lng), latitude, longitude);
            (away <= FIT_RADIUS_METRES).then_some(Candidate {
                kind: NearbyKind::Route,
                id,
                representative: Some(representative),
                away,
                metres,
                seconds,
            })
        })
        .collect();
    candidates
}

/// Whether a section's stored class and grade put it on the terrain asked for.
fn on_terrain(terrain: FfiFitTerrain, klass: Option<&str>, max_grade: Option<f64>) -> bool {
    match terrain {
        FfiFitTerrain::All => true,
        FfiFitTerrain::Flat => {
            klass == Some(SectionClass::Flat.as_str())
                && max_grade.is_none_or(|grade| grade.abs() < CLIMB_GRADE_PCT)
        }
        FfiFitTerrain::Climbs => klass == Some(SectionClass::Climb.as_str()),
    }
}

/// Every visible section of the family on the terrain asked for whose start lies in reach, each
/// with its best time in the family as the ranking holds it, in one statement. A section whose
/// start is not yet stored has it read from its line.
fn section_candidates(
    conn: &Connection,
    family: &[&str],
    latitude: f64,
    longitude: f64,
    terrain: FfiFitTerrain,
) -> Vec<Candidate> {
    let (lat_pad, lng_pad) = pads(latitude);
    let listed = serde_json::to_string(family).unwrap_or_else(|_| "[]".to_owned());
    let sql = format!(
        "SELECT id, distance_meters, klass, max_grade_percent, start_lat, start_lng,
                (SELECT MIN(r.best_time_secs) FROM section_rank_inputs r
                 WHERE r.section_id = sections.id
                   AND r.sport_type IN (SELECT value FROM json_each(?1)))
         FROM sections
         WHERE {} AND bounds_min_lat IS NOT NULL
           AND bounds_max_lat >= ?2 AND bounds_min_lat <= ?3
           AND bounds_max_lng >= ?4 AND bounds_min_lng <= ?5
           AND (sport_type IN (SELECT value FROM json_each(?1))
                OR EXISTS (SELECT 1 FROM section_activities sa
                           JOIN activity_metrics am ON am.activity_id = sa.activity_id
                           WHERE sa.section_id = sections.id
                             AND am.sport_type IN (SELECT value FROM json_each(?1))))",
        crate::persistence::PersistentEngine::VISIBLE_FILTER
    );
    let Ok(mut stmt) = conn.prepare(&sql) else {
        return Vec::new();
    };
    let rows = stmt.query_map(
        rusqlite::params![
            listed,
            latitude - lat_pad,
            latitude + lat_pad,
            longitude - lng_pad,
            longitude + lng_pad
        ],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<f64>>(3)?,
                row.get::<_, Option<f64>>(4)?,
                row.get::<_, Option<f64>>(5)?,
                row.get::<_, Option<f64>>(6)?,
            ))
        },
    );
    let Ok(rows) = rows else {
        return Vec::new();
    };
    let candidates: Vec<Candidate> = rows
        .filter_map(Result::ok)
        .filter(|(_, _, klass, max_grade, ..)| on_terrain(terrain, klass.as_deref(), *max_grade))
        .filter_map(|(id, metres, _, _, start_lat, start_lng, seconds)| {
            let (lat, lng) = match (start_lat, start_lng) {
                (Some(lat), Some(lng)) => (lat, lng),
                _ => crate::persistence::sections::geometry::section_start(conn, &id)?,
            };
            let away = metres_to_point(&crate::GpsPoint::new(lat, lng), latitude, longitude);
            (away <= FIT_RADIUS_METRES).then_some(Candidate {
                kind: NearbyKind::Section,
                id,
                representative: None,
                away,
                metres,
                seconds,
            })
        })
        .collect();
    candidates
}

/// A ranked route as a row: its figures in the family, its name and its representative's line.
fn route_place(
    conn: &Connection,
    family: &[&str],
    candidate: &Candidate,
    line_ask: LineAsk,
) -> Option<NearbyPlace> {
    let representative = candidate.representative.clone()?;
    let figures = route_figures(conn, &candidate.id, Some(family))?;
    let line =
        crate::persistence::activities::pooled::map_signatures_for_ids(conn, &[representative])
            .into_iter()
            .next()
            .and_then(|signature| {
                crate::persistence::codec::decode_polyline(&signature.encoded_coords)
            })
            .unwrap_or_default();
    let name = crate::persistence::routes::pooled::route_names_for(conn, &[candidate.id.as_str()])
        .remove(&candidate.id)
        .unwrap_or_else(|| candidate.id.clone());
    let (encoded_coords, packed_line) = line_ask.carry(&line);
    Some(NearbyPlace {
        kind: NearbyKind::Route,
        id: candidate.id.clone(),
        name,
        sport_type: figures.sport_types.first().cloned().unwrap_or_default(),
        distance_meters: candidate.metres,
        elevation_gain_meters: figures.elevation_gain_meters,
        away_meters: candidate.away,
        offered: true,
        best_time_seconds: figures.best.map(|b| b.0),
        best_date: figures.best.map(|b| b.1.into()),
        last_time_seconds: figures.last.map(|l| l.0),
        last_date: figures.last.map(|l| l.1.into()),
        pass_count: figures.passes,
        encoded_coords,
        packed_line,
    })
}

#[cfg(test)]
mod tests {
    use super::FfiPlaceFit;

    /// The link schema says a fit's fields in camelCase, so the engine must write them that way.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_place_fit_writes_its_fields_in_camel_case() {
        let fits = [
            (
                FfiPlaceFit::Distance {
                    planned_meters: 12000.0,
                    place_meters: 11800.0,
                },
                r#"{"distance":{"plannedMeters":12000.0,"placeMeters":11800.0}}"#,
            ),
            (
                FfiPlaceFit::Time {
                    planned_seconds: 600.0,
                    last_seconds: 590.0,
                },
                r#"{"time":{"plannedSeconds":600.0,"lastSeconds":590.0}}"#,
            ),
            (
                FfiPlaceFit::WorkDistance {
                    planned_meters: 800.0,
                    place_meters: 900.0,
                },
                r#"{"workDistance":{"plannedMeters":800.0,"placeMeters":900.0}}"#,
            ),
            (
                FfiPlaceFit::WorkTime {
                    planned_seconds: 240.0,
                    best_seconds: 251.0,
                },
                r#"{"workTime":{"plannedSeconds":240.0,"bestSeconds":251.0}}"#,
            ),
            (FfiPlaceFit::Nearest, r#""nearest""#),
        ];
        for (fit, written) in fits {
            assert_eq!(serde_json::to_string(&fit).unwrap(), written);
        }
    }
}
