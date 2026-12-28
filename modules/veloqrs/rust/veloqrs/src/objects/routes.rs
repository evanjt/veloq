use super::engine::InFlight;
use crate::error::{VeloqError, with_engine, with_engine_try, with_reader};
use crate::persistence::sections::lap_curves::pooled::CurveRead;
use std::sync::Arc;

/// Give a route a name, or clear it with an empty one. The phone's rename and
/// the linked browser's both end here, so a taken name is refused the same way
/// on each.
pub(crate) fn rename_route(
    engine: &mut crate::persistence::PersistentEngine,
    route_id: &str,
    name: &str,
) -> Result<(), VeloqError> {
    let name = (!name.is_empty()).then_some(name);
    engine
        .set_route_name(route_id, name)
        .map_err(|error| match error {
            crate::persistence::RouteNameError::Taken(name) => VeloqError::RouteNameTaken { name },
            crate::persistence::RouteNameError::NotFound(id) => VeloqError::NotFound {
                msg: format!("No route {id} to name"),
            },
            crate::persistence::RouteNameError::Failed(msg) => VeloqError::database(msg),
        })
}

/// One representative choice at a time. Cleared by the choice itself rather
/// than by the caller's future, so a caller that stops waiting does not free
/// the slot while the choice still holds the engine.
static REPRESENTATIVE_EDIT_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Choose the representative in the library open at `install`, holding `slot`
/// until the choice ends. A library installed since, by a restore or a wipe,
/// is not written, and the choice resolves as the closed engine's error.
async fn representative_edit_for(
    install: u64,
    route_id: String,
    activity_id: Option<String>,
    slot: InFlight,
) -> Result<(), VeloqError> {
    crate::persistence::with_persistent_engine_blocking_for(install, move |e| {
        let done = match activity_id {
            Some(activity_id) => e.set_route_representative(&route_id, &activity_id),
            None => e.reset_route_representative(&route_id),
        }
        .map_err(VeloqError::database);
        drop(slot);
        done
    })
    .await
    .ok_or(VeloqError::NotInitialized)?
}

#[derive(uniffi::Object)]
pub struct RouteManager {
    pub(crate) _private: (),
}

/// A route being followed by a ride. Built once by [`RouteManager::follow`]; each fix
/// is then placed on the route with one `advance` call.
#[derive(uniffi::Object)]
pub struct RouteFollower {
    core: std::sync::Mutex<crate::persistence::routes::follower::FollowerCore>,
}

#[uniffi::export]
impl RouteFollower {
    /// Place one fix. A fix that is not a recorded position answers the previous record.
    pub fn advance(&self, latitude: f64, longitude: f64) -> crate::FfiRouteFollow {
        let mut core = self
            .core
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        core.advance(latitude, longitude).into()
    }

    /// The route's turns in its own direction, nearest the start first, for the map to mark.
    pub fn turns(&self) -> Vec<crate::persistence::routes::follower::RouteTurn> {
        self.core
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .turns()
            .to_vec()
    }
}

#[derive(serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct LiveRouteOverlap {
    pub group_id: String,
    pub percentage: f64,
}

#[cfg(test)]
impl RouteManager {
    fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }
}

#[uniffi::export]
impl RouteManager {
    /// Group summaries with the total count beside them.
    ///
    /// `sort_key` accepts "count" and "name"; anything else, and `None`,
    /// leaves the engine's own order.
    fn get_summaries(
        &self,
        min_activities: Option<u32>,
        sort_key: Option<String>,
    ) -> Result<crate::FfiGroupSummariesResult, VeloqError> {
        with_reader(|conn| {
            let total_count = conn
                .query_row("SELECT COUNT(*) FROM route_groups", [], |row| row.get(0))
                .unwrap_or(0);
            let mut summaries = crate::persistence::routes::pooled::group_summaries(conn);
            if let Some(min_activities) = min_activities {
                summaries.retain(|g| g.activity_count >= min_activities);
            }
            match sort_key.as_deref() {
                Some("name") => summaries.sort_by(|a, b| {
                    let a_name = a.custom_name.as_deref().unwrap_or(&a.group_id);
                    let b_name = b.custom_name.as_deref().unwrap_or(&b.group_id);
                    a_name
                        .to_lowercase()
                        .cmp(&b_name.to_lowercase())
                        .then_with(|| a.group_id.cmp(&b.group_id))
                }),
                Some("count") => summaries.sort_by_key(|b| std::cmp::Reverse(b.activity_count)),
                _ => {}
            }
            crate::FfiGroupSummariesResult {
                total_count,
                summaries,
            }
        })
    }

    /// Follow the route's representative line: a handle whose `advance` places each fix of a
    /// ride on it. Fails when the route is unknown or its track holds no line.
    fn follow(&self, route_id: String) -> Result<Arc<RouteFollower>, VeloqError> {
        let track = with_reader(|conn| {
            crate::persistence::routes::pooled::representative_route(conn, &route_id)
        })?
        .ok_or_else(|| VeloqError::NotFound {
            msg: format!("route {route_id} has no track"),
        })?;
        let core =
            crate::persistence::routes::follower::FollowerCore::build(&track).map_err(|error| {
                VeloqError::ParseError {
                    msg: format!("route {route_id}: {error}"),
                }
            })?;
        Ok(Arc::new(RouteFollower {
            core: std::sync::Mutex::new(core),
        }))
    }

    /// The routes and sections of `sport`'s family, of the `kinds` asked for, that start near the
    /// point, nearest start first, each with its best and latest time, passes, elevation gain and
    /// a thinned line. The followed route comes back too, wherever it starts. The line ask caps
    /// each line, zero `max_points` keeping the default cap, and `packed` carries it as integers
    /// in place of a polyline.
    fn get_nearby_places(
        &self,
        latitude: f64,
        longitude: f64,
        sport: String,
        kinds: Vec<crate::persistence::nearby_routes::NearbyKind>,
        followed_route_id: Option<String>,
        line_ask: crate::persistence::nearby_routes::LineAsk,
    ) -> Result<Vec<crate::persistence::nearby_routes::NearbyPlace>, VeloqError> {
        with_reader(|conn| {
            crate::persistence::nearby_routes::pooled::nearby_places(
                conn,
                latitude,
                longitude,
                &sport,
                &kinds,
                followed_route_id.as_deref(),
                line_ask,
            )
        })
    }

    /// The routes and sections of the planned entry's sport family that start within 25 km of
    /// the point, best fit for the session first, at most ten, each with why it fits. With no
    /// point it looks around where the athlete most often starts that sport, and the answer
    /// names which anchor it used, never a position. The entry
    /// is read from the plan by its owner and key. The terrain keeps flat sections or climbs,
    /// and the line ask caps and packs each line as the nearby read does.
    fn get_fitting_places(
        &self,
        owner: crate::persistence::calendar::FfiPlanOwner,
        key: String,
        latitude: Option<f64>,
        longitude: Option<f64>,
        terrain: crate::persistence::screens::fitting_places::FfiFitTerrain,
        line_ask: crate::persistence::nearby_routes::LineAsk,
    ) -> Result<crate::persistence::screens::fitting_places::FfiFittingPlaces, VeloqError> {
        with_reader(|conn| {
            crate::persistence::screens::fitting_places::fitting_places(
                conn,
                owner,
                &key,
                latitude.zip(longitude),
                terrain,
                line_ask,
            )
        })
    }

    /// Measure the recorded line against the listed groups off the JS thread.
    pub async fn live_overlaps(
        &self,
        group_ids: Vec<String>,
        coordinates: Vec<f64>,
    ) -> Result<Vec<LiveRouteOverlap>, VeloqError> {
        let track = recorded_fixes(&coordinates)?;
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                with_reader(|conn| {
                    let config =
                        crate::persistence::settings::match_config_from(conn).unwrap_or_default();
                    group_ids
                        .into_iter()
                        .map(|group_id| {
                            let percentage =
                                crate::persistence::routes::pooled::representative_route(
                                    conn, &group_id,
                                )
                                .map_or(0.0, |route| {
                                    crate::persistence::routes::live_overlap_percentage(
                                        &track, &route, &config,
                                    )
                                });
                            LiveRouteOverlap {
                                group_id,
                                percentage,
                            }
                        })
                        .collect()
                })
            })
            .await
            .map_err(|e| VeloqError::database(e.to_string()))?
    }

    fn get_performances(
        &self,
        group_id: String,
        current_activity_id: Option<String>,
        sport_type: Option<String>,
    ) -> Result<crate::RoutePerformanceResult, VeloqError> {
        with_reader(|conn| {
            crate::persistence::fitness::performances::route_performance_page_of(
                conn,
                &group_id,
                current_activity_id.as_deref(),
                sport_type.as_deref(),
            )
        })
    }

    /// How many sections the ledger retired and how many of those it archived,
    /// counted in SQL for the entry points to the retired screen.
    fn get_retired_counts(&self) -> Result<crate::FfiRetiredCounts, VeloqError> {
        with_reader(|conn| {
            let (ledger, archived) =
                crate::persistence::sections::history::pooled::retired_counts(conn);
            crate::FfiRetiredCounts { ledger, archived }
        })
    }

    fn get_screen_data(
        &self,
        query: crate::FfiRoutesScreenQuery,
    ) -> Result<crate::FfiRoutesScreenData, VeloqError> {
        with_reader(|conn| crate::persistence::pooled_routes_screen_data(conn, query.clone()))
    }

    fn set_name(&self, route_id: String, name: String) -> Result<(), VeloqError> {
        with_engine(|e| rename_route(e, &route_id, &name))?
    }

    fn exclude_activity(&self, route_id: String, activity_id: String) -> Result<(), VeloqError> {
        // No indicator rebuild: the flag lands on `activity_matches` and the
        // indicator table holds section rows read from `section_activities`,
        // so a route edit cannot move a row the rebuild would rewrite. The
        // rebuild was 31 to 39 ms of the JS thread plus a time-stream read,
        // for nothing.
        with_engine_try(|e| e.exclude_activity_from_route(&route_id, &activity_id))
    }

    fn include_activity(&self, route_id: String, activity_id: String) -> Result<(), VeloqError> {
        with_engine_try(|e| e.include_activity_in_route(&route_id, &activity_id))
    }

    /// Everything the route detail screen paints with that one sport and one
    /// range do not change: engine counts, the route and its shown name, the
    /// representative polyline and headline, exclusions and signatures.
    fn get_detail_data(&self, group_id: String) -> Result<crate::FfiRouteDetailData, VeloqError> {
        // Off the engine lock: every read behind this is committed rows. The
        // route is the last saved grouping rather than one a regroup would
        // produce on the way past, which is the deferred-regroup staleness the
        // app already announces to the athlete.
        with_reader(|conn| crate::persistence::screens::pooled::route_detail_data(conn, &group_id))
    }

    /// A page of the route's history, newest first, read from the rows before
    /// the line `before` names. The history outlives the route, so a route
    /// that merged away still reads its own.
    fn get_history(
        &self,
        route_id: String,
        before: Option<f64>,
        limit: u32,
    ) -> Result<crate::FfiRouteHistoryPage, VeloqError> {
        with_reader(|conn| {
            crate::persistence::screens::pooled::route_history(conn, &route_id, before, limit)
        })
    }

    /// The route detail reads that answer one sport and one range, in the
    /// section performance read's shape: the chart, calendar, ranged bests,
    /// trend, histogram, correlations, sport counts and excluded attempts.
    /// `highlight_activity_id` is the attempt the scatter's focus range always
    /// holds.
    fn get_detail_performance(
        &self,
        group_id: String,
        time_range_days: u32,
        sport_filter: Option<String>,
        highlight_activity_id: Option<String>,
    ) -> Result<crate::FfiSectionPerformanceData, VeloqError> {
        // Off the engine lock: every read behind this is committed rows. The
        // delta curves come only once held, since computing them can take
        // longer than a tap may block, and `curves_pending` says they are owed:
        // `SectionManager::load_detail_performance` computes them.
        with_reader(|conn| {
            crate::persistence::screens::pooled::route_detail_performance(
                conn,
                &group_id,
                time_range_days,
                sport_filter.as_deref(),
                highlight_activity_id.as_deref(),
                CurveRead::Held,
            )
        })
    }

    /// Choose the route's representative, or with no activity restore the
    /// one grouping chose, off the JS thread. Every member is measured again
    /// against the new representative's full track, which on a well-ridden
    /// route runs past a tap's budget.
    async fn set_representative(
        &self,
        route_id: String,
        activity_id: Option<String>,
    ) -> Result<(), VeloqError> {
        let slot = InFlight::claim(
            &REPRESENTATIVE_EDIT_IN_FLIGHT,
            "A route representative is already being chosen",
        )?;
        representative_edit_for(
            crate::persistence::engine_install(),
            route_id,
            activity_id,
            slot,
        )
        .await
    }
}

/// The recorded fixes of a flat `[lat, lng, lat, lng, ...]` line. An odd length
/// is a caller that lost a value, so it is refused rather than measured with
/// its last coordinate dropped.
fn recorded_fixes(coordinates: &[f64]) -> Result<Vec<crate::GpsPoint>, VeloqError> {
    let (pairs, rest) = coordinates.as_chunks::<2>();
    if !rest.is_empty() {
        return Err(VeloqError::ParseError {
            msg: format!(
                "the live line has {} values, which is not whole lat/lng pairs",
                coordinates.len()
            ),
        });
    }
    Ok(pairs
        .iter()
        .filter(|&&[lat, lng]| crate::net::types::is_recorded_fix(lat, lng))
        .map(|&[lat, lng]| crate::GpsPoint::new(lat, lng))
        .collect())
}

#[cfg(test)]
mod recorded_fixes_tests {
    use super::*;

    #[test]
    fn an_odd_trailing_value_is_refused_not_dropped() {
        assert!(recorded_fixes(&[46.5, 6.6, 46.6]).is_err());
    }

    #[test]
    fn placeholder_and_whole_pairs_are_handled() {
        assert!(recorded_fixes(&[]).unwrap().is_empty());
        let fixes = recorded_fixes(&[0.0, 0.0, 46.5, 6.6]).unwrap();
        assert_eq!(fixes.len(), 1);
    }
}

#[cfg(test)]
#[path = "tests/routes_pooled.rs"]
mod pooled_tests;

#[cfg(test)]
#[path = "tests/route_representative_edit.rs"]
mod route_representative_edit_tests;
