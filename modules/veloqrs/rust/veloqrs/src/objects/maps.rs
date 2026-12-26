use crate::error::{VeloqError, with_reader};
use std::sync::Arc;
#[cfg(test)]
use tracematch::Bounds;

#[derive(uniffi::Object)]
pub struct MapManager {
    pub(crate) _private: (),
}

impl MapManager {
    pub fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }
}

#[uniffi::export]
impl MapManager {
    /// Everything the map tab paints with: the engine total, the sport types
    /// the filter chips offer, and the activities inside the window.
    ///
    /// `heatmap_follows_filter` says whether the filter also narrows the
    /// heatmap. Off, the heatmap is the whole library's and a tap under it lists
    /// the whole library too.
    ///
    /// `held_route_lines` and `held_sections` are the stamps of the layers the
    /// caller already holds. A layer whose stamp is still current comes back
    /// without its lines, so a filter change does not ship them again.
    fn get_screen_data(
        &self,
        filter: crate::FfiMapFilter,
        route_lines: bool,
        sections: bool,
        heatmap_follows_filter: bool,
        held_route_lines: Option<f64>,
        held_sections: Option<f64>,
    ) -> Result<crate::FfiMapScreenData, VeloqError> {
        // Off the engine lock: the map tab is dragged, and this read needs
        // nothing the engine holds in memory.
        with_reader(|conn| {
            crate::persistence::screens::pooled::map_screen_data(
                conn,
                &filter,
                crate::persistence::screens::pooled::MapLayers {
                    route_lines: route_lines.then_some(held_route_lines),
                    sections: sections.then_some(held_sections),
                    heatmap_follows_filter,
                },
            )
        })
    }

    /// The library's sections and routes alone, for a detail map that draws
    /// them under its subject: the two layers `get_screen_data` carries, from
    /// the same builders, without the activities.
    ///
    /// `held_sections` and `held_routes` are the stamps of the layers the
    /// caller already holds. A layer whose stamp is still current comes back
    /// without its lines, so a card push re-reads nothing.
    fn get_context_layers(
        &self,
        held_sections: Option<f64>,
        held_routes: Option<f64>,
    ) -> Result<crate::FfiMapContextLayers, VeloqError> {
        with_reader(|conn| {
            crate::persistence::screens::pooled::map_context_layers(
                conn,
                held_sections,
                held_routes,
            )
        })
    }

    /// The activities whose tracks pass under a point on the heatmap, grouped
    /// by route and capped, newest first.
    ///
    /// Async because it decodes the tracks whose boxes hold the point: 7 to 9
    /// ms in release at the densest cell of a 2,077-activity library, 33 to
    /// 40 ms in debug, on a tap whose transition is already running. It takes
    /// no engine lock. A heatmap that is off answers an empty result.
    pub async fn activities_under_point(
        &self,
        latitude: f64,
        longitude: f64,
        zoom: u8,
    ) -> Result<crate::FfiActivitiesUnderPoint, VeloqError> {
        crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                crate::persistence::under_point::activities_under_point(latitude, longitude, zoom)
            })
            .await
            .unwrap_or_else(|e| {
                log::warn!("veloqrs: [MapManager] the under-point thread died: {e}");
                Err(VeloqError::NotInitialized)
            })
    }

    /// One activity the map draws, by id, for a tap, a link or a search choice.
    /// `None` while it is unknown or has no stored track.
    fn get_activity(
        &self,
        activity_id: String,
    ) -> Result<Option<crate::persistence::MapActivityComplete>, VeloqError> {
        with_reader(|conn| crate::persistence::screens::pooled::map_activity(conn, &activity_id))?
            .map_err(VeloqError::from)
    }

    fn get_all_signatures(&self) -> Result<Vec<crate::ffi_types::FfiMapSignature>, VeloqError> {
        with_reader(crate::persistence::activities::pooled::all_map_signatures)
    }
}

#[cfg(test)]
impl MapManager {
    pub(crate) fn query_viewport(
        &self,
        min_lat: f64,
        max_lat: f64,
        min_lng: f64,
        max_lng: f64,
    ) -> Result<Vec<String>, VeloqError> {
        // Off the engine lock: this runs on every viewport change of a pan,
        // and the stored bounds it reads are indexed columns.
        with_reader(|conn| {
            crate::persistence::activities::pooled::activities_in_viewport(
                conn,
                &Bounds {
                    min_lat,
                    max_lat,
                    min_lng,
                    max_lng,
                },
            )
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_globals::{init_global_engine, serial_global_state};
    use crate::with_persistent_engine;
    use tracematch::GpsPoint;

    #[test]
    fn the_viewport_and_the_screen_read_the_seeded_activity() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("maps.db");
        let maps = MapManager::new();
        assert!(
            maps.query_viewport(46.0, 47.0, 7.0, 8.0)
                .unwrap()
                .is_empty()
        );
        assert!(maps.get_all_signatures().unwrap().is_empty());

        with_persistent_engine(|e| {
            let track: Vec<GpsPoint> = (0..8)
                .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.35))
                .collect();
            e.add_activity("a1".into(), track, "Ride".into()).unwrap();
            e.update_activity_metadata(
                "a1",
                Some(1_700_000_000),
                Some("ride"),
                Some(1000.0),
                Some(600),
            )
            .unwrap();
            // The sport chips and the window read the metrics a sync fills.
            e.set_activity_metrics(vec![crate::types::ActivityMetrics {
                activity_id: "a1".into(),
                name: "ride".into(),
                date: 1_700_000_000,
                distance: 1000.0,
                moving_time: 600,
                elapsed_time: 600,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".into(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .unwrap();
        })
        .unwrap();

        assert_eq!(
            maps.query_viewport(46.0, 47.0, 7.0, 8.0).unwrap(),
            vec!["a1"]
        );
        assert!(
            maps.query_viewport(48.0, 49.0, 7.0, 8.0)
                .unwrap()
                .is_empty()
        );
        assert_eq!(maps.get_all_signatures().unwrap().len(), 1);

        let screen = maps
            .get_screen_data(
                crate::FfiMapFilter {
                    oldest_ts: Some(1_600_000_000.0),
                    newest_ts: Some(1_800_000_000.0),
                    sport_types: vec!["Ride".into()],
                    is_metric: true,
                    ..Default::default()
                },
                false,
                false,
                true,
                None,
                None,
            )
            .unwrap();
        assert_eq!(screen.activity_count, 1);
        assert_eq!(screen.available_sport_types, vec!["Ride"]);
        // The read answers the count, the bounds and a capped result list, no list of
        // every kept activity; one activity is read by its id.
        assert_eq!(screen.kept_count, 1);
        assert_eq!(screen.results.len(), 1);
        let kept = screen.kept_bounds.expect("the kept activity's bounds");
        assert!((kept.min_lat - 46.2).abs() < 1e-9 && (kept.max_lat - 46.207).abs() < 1e-9);
        let one = maps.get_activity("a1".into()).unwrap().expect("a1 is on the map");
        assert_eq!((one.activity_id.as_str(), one.sport_type.as_str()), ("a1", "Ride"));
        assert!(maps.get_activity("missing".into()).unwrap().is_none());
        let outside = maps
            .get_screen_data(
                crate::FfiMapFilter {
                    oldest_ts: Some(1_800_000_000.0),
                    newest_ts: Some(1_900_000_000.0),
                    is_metric: true,
                    ..Default::default()
                },
                false,
                false,
                true,
                None,
                None,
            )
            .unwrap();
        assert_eq!(
            outside.activity_count, 1,
            "the total is the library, not the window"
        );
        assert_eq!(outside.kept_count, 0);
        assert!(outside.results.is_empty() && outside.kept_bounds.is_none());
    }

    /// Two places ridden four times each, a section on each place, so the map
    /// read carries both layers.
    fn seed_layers(e: &mut crate::persistence::PersistentEngine) {
        for i in 0..8u32 {
            let id = format!("a{i}");
            let base = f64::from(i / 4) * 0.05;
            let track: Vec<GpsPoint> = (0..100)
                .map(|p| GpsPoint {
                    latitude: 46.0 + base + f64::from(p) * 0.0001,
                    longitude: 7.0,
                    elevation: Some(500.0 + f64::from(p)),
                })
                .collect();
            e.add_activity(id.clone(), track.clone(), "Ride".into())
                .unwrap();
            // The map's window reads the metrics a sync fills.
            e.set_activity_metrics(vec![crate::types::ActivityMetrics {
                activity_id: id.clone(),
                name: format!("ride {i}"),
                date: 1_700_000_000 - i64::from(i) * 86_400,
                distance: 12_345.0,
                moving_time: 3_600,
                elapsed_time: 3_600,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".into(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .unwrap();
            if i % 4 == 0 {
                e.create_section(crate::sections::CreateSectionParams {
                    sport_type: "Ride".into(),
                    polyline: track,
                    distance_meters: 1_100.0,
                    name: Some(format!("Section {i}")),
                    source_activity_id: Some(id.clone()),
                    start_index: Some(0),
                    end_index: Some(99),
                })
                .unwrap();
            }
        }
        assert!(!e.get_groups().is_empty(), "the seed has no route groups");
    }

    fn read_layers(
        maps: &MapManager,
        needle: &str,
        held_route_lines: Option<f64>,
        held_sections: Option<f64>,
    ) -> crate::FfiMapScreenData {
        maps.get_screen_data(
            crate::FfiMapFilter {
                oldest_ts: Some(1_600_000_000.0),
                newest_ts: Some(1_800_000_000.0),
                is_metric: true,
                name_needle: needle.into(),
                ..Default::default()
            },
            true,
            true,
            true,
            held_route_lines,
            held_sections,
        )
        .unwrap()
    }

    fn stamps(screen: &crate::FfiMapScreenData) -> (Option<f64>, Option<f64>) {
        (
            screen.route_lines.as_ref().and_then(|layer| layer.stamp),
            screen.sections.as_ref().and_then(|layer| layer.stamp),
        )
    }

    /// Scenario: a detail map draws the library's sections and routes under
    /// its subject and asks for those two layers alone.
    ///
    /// Expected behaviour: the read returns the same sections and routes the
    /// map read returns for the same library, ships neither layer when handed
    /// the stamps it returned, and ships the one whose stamp is not current.
    #[test]
    fn the_context_layers_are_the_map_reads_layers_and_honour_held_stamps() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("map_context_layers.db");
        let maps = MapManager::new();
        with_persistent_engine(seed_layers).unwrap();

        let screen = read_layers(&maps, "", None, None);
        let context = maps.get_context_layers(None, None).unwrap();

        let ids = |sections: &Option<crate::FfiMapSectionLayer>| {
            sections
                .as_ref()
                .and_then(|layer| layer.sections.as_ref())
                .map(|list| list.iter().map(|s| s.id.clone()).collect::<Vec<_>>())
        };
        assert_eq!(ids(&context.sections), ids(&screen.sections));
        assert_eq!(ids(&context.sections).map(|list| list.len()), Some(2));
        let route_ids = |layer: &Option<crate::ffi_types::FfiRouteLineLayer>| {
            layer
                .as_ref()
                .and_then(|layer| layer.routes.as_ref())
                .map(|list| list.iter().map(|r| r.route_id.clone()).collect::<Vec<_>>())
        };
        assert_eq!(route_ids(&context.routes), route_ids(&screen.route_lines));
        assert!(route_ids(&context.routes).is_some_and(|list| !list.is_empty()));
        let (route_stamp, section_stamp) = stamps(&screen);
        assert_eq!(context.sections.as_ref().unwrap().stamp, section_stamp);
        assert_eq!(context.routes.as_ref().unwrap().stamp, route_stamp);

        let held = maps.get_context_layers(section_stamp, route_stamp).unwrap();
        assert!(held.sections.unwrap().sections.is_none());
        assert!(held.routes.unwrap().routes.is_none());

        let stale = maps
            .get_context_layers(
                section_stamp.map(|stamp| stamp + 1.0),
                route_stamp.map(|stamp| stamp + 1.0),
            )
            .unwrap();
        assert!(stale.sections.unwrap().sections.is_some());
        assert!(stale.routes.unwrap().routes.is_some());
    }
}
