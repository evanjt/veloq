//! Where the Map tab's camera opens over the activities a read keeps.
//!
//! An athlete who has ridden on two continents should not be shown the ocean
//! between them, so the camera fits where most of their activities are rather
//! than all of them. Comparing every activity with every other was 240k
//! iterations at 490 activities and 9M at 3,000, so the search is linear on
//! two observations. Most libraries sit inside one region, and then every
//! activity is in the cluster and there is nothing to search for. The rest are
//! a handful of regions far apart, and binning centres into cells the width of
//! the search radius means only the cells next to a point can hold its
//! neighbours.

use std::collections::HashMap;

use crate::persistence::MapActivityComplete;

/// Width of one search cell, in degrees. About 200 km of latitude.
pub(crate) const CLUSTER_RADIUS_DEG: f64 = 2.0;

/// The bounds of the densest cluster of `kept`'s outdoor activities, with the
/// zoom they fit at. `None` when nothing is kept.
///
/// A virtual ride's track is drawn where the virtual route is, so a winter of
/// them in one simulated world would outnumber the real rides and open the map
/// over an ocean. They are left out of the search and nowhere else. A set with
/// nothing outdoor keeps every activity, so the map still opens somewhere.
pub(crate) fn opening_frame(kept: &[MapActivityComplete]) -> Option<crate::FfiMapOpeningFrame> {
    if kept.is_empty() {
        return None;
    }
    let outdoor: Vec<&MapActivityComplete> = kept.iter().filter(|a| !a.is_virtual).collect();
    let framed: Vec<&MapActivityComplete> = if outdoor.is_empty() {
        kept.iter().collect()
    } else {
        outdoor
    };
    let centres: Vec<(f64, f64)> = framed
        .iter()
        .map(|a| {
            (
                (a.bounds.min_lat + a.bounds.max_lat) / 2.0,
                (a.bounds.min_lng + a.bounds.max_lng) / 2.0,
            )
        })
        .collect();

    let (mut south, mut north) = (f64::INFINITY, f64::NEG_INFINITY);
    let (mut west, mut east) = (f64::INFINITY, f64::NEG_INFINITY);
    for index in densest_cluster(&centres) {
        let bounds = &framed[index].bounds;
        south = south.min(bounds.min_lat);
        north = north.max(bounds.max_lat);
        west = west.min(bounds.min_lng);
        east = east.max(bounds.max_lng);
    }

    // A set on one point spans nothing, and fits as though it spanned a degree.
    let span = |degrees: f64| {
        if degrees == 0.0 || degrees.is_nan() {
            1.0
        } else {
            degrees
        }
    };
    let lat_zoom = (180.0 / span(north - south)).log2() - 0.5;
    let lng_zoom = (360.0 / span(east - west)).log2() - 0.5;
    let zoom = lat_zoom.min(lng_zoom).max(1.0);

    Some(crate::FfiMapOpeningFrame {
        south,
        west,
        north,
        east,
        centre_lat: (south + north) / 2.0,
        centre_lng: (west + east) / 2.0,
        world_spanning: zoom < 3.0,
        cluster_zoom: zoom.clamp(5.0, 9.0),
    })
}

/// Indices of the centres, `(lat, lng)`, in the densest cluster, ascending.
///
/// Every index when the whole set already fits one cluster. Otherwise the 3 by
/// 3 block of cells around the occupied cell whose block holds the most
/// centres, the first such cell in input order on a tie. That block is six
/// degrees across and aligned to the cell grid.
pub(crate) fn densest_cluster(centres: &[(f64, f64)]) -> Vec<usize> {
    let all: Vec<usize> = (0..centres.len()).collect();
    if centres.is_empty() || spans(centres) <= CLUSTER_RADIUS_DEG * 2.0 {
        return all;
    }

    let cell_of = |degrees: f64| (degrees / CLUSTER_RADIUS_DEG).floor() as i64;
    let mut order: Vec<(i64, i64)> = Vec::new();
    let mut cells: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
    for (index, &(lat, lng)) in centres.iter().enumerate() {
        let key = (cell_of(lat), cell_of(lng));
        cells
            .entry(key)
            .or_insert_with(|| {
                order.push(key);
                Vec::new()
            })
            .push(index);
    }

    let mut best = all;
    let mut best_count: Option<usize> = None;
    for &(row, col) in &order {
        let mut block: Vec<usize> = Vec::new();
        for d_row in -1..=1 {
            for d_col in -1..=1 {
                if let Some(cell) = cells.get(&(row + d_row, col + d_col)) {
                    block.extend_from_slice(cell);
                }
            }
        }
        if best_count.is_none_or(|count| block.len() > count) {
            best_count = Some(block.len());
            best = block;
        }
    }
    best.sort_unstable();
    best
}

/// The larger of the latitude and longitude spans the centres cover.
fn spans(centres: &[(f64, f64)]) -> f64 {
    let (mut south, mut north) = (f64::INFINITY, f64::NEG_INFINITY);
    let (mut west, mut east) = (f64::INFINITY, f64::NEG_INFINITY);
    for &(lat, lng) in centres {
        south = south.min(lat);
        north = north.max(lat);
        west = west.min(lng);
        east = east.max(lng);
    }
    (north - south).max(east - west)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `count` centres scattered inside a tenth of a degree of one spot.
    fn near(lat: f64, lng: f64, count: usize) -> Vec<(f64, f64)> {
        (0..count)
            .map(|i| (lat + (i % 10) as f64 * 0.01, lng + (i % 7) as f64 * 0.01))
            .collect()
    }

    fn kept(id: &str, lat: f64, lng: f64, is_virtual: bool) -> MapActivityComplete {
        MapActivityComplete {
            activity_id: id.into(),
            sport_type: if is_virtual { "VirtualRide" } else { "Ride" }.into(),
            is_virtual,
            bounds: crate::Bounds {
                min_lat: lat,
                max_lat: lat + 0.01,
                min_lng: lng,
                max_lng: lng + 0.01,
            },
            start_lat: Some(lat),
            start_lng: Some(lng),
            date: 1_700_000_000.0,
            name: id.into(),
            distance: 10_000.0,
            duration: 1_800,
        }
    }

    /// Scenario: a set with nothing in it, or one activity.
    ///
    /// Expected behaviour: no cluster for none, and the one there is.
    #[test]
    fn the_cluster_of_none_is_empty_and_of_one_is_that_one() {
        assert!(densest_cluster(&[]).is_empty());
        assert_eq!(densest_cluster(&[(46.2, 7.35)]), [0]);
    }

    /// Scenario: a library that sits inside one region.
    ///
    /// Expected behaviour: every activity, with no search.
    #[test]
    fn a_library_inside_one_region_is_one_cluster() {
        let centres = near(46.2, 7.35, 400);
        assert_eq!(densest_cluster(&centres), (0..400).collect::<Vec<_>>());
    }

    /// Scenario: 300 rides in the Alps and 4 in New Zealand.
    ///
    /// Expected behaviour: the cluster is the Alps and nothing else.
    #[test]
    fn the_populous_continent_wins_over_the_sparse_one() {
        let mut centres = near(46.2, 7.35, 300);
        centres.extend(near(-45.0, 168.7, 4));

        let cluster = densest_cluster(&centres);

        assert_eq!(cluster.len(), 300);
        assert!(cluster.iter().all(|&i| i < 300));
    }

    /// Scenario: one activity far from the rest.
    ///
    /// Expected behaviour: it is left out of the frame.
    #[test]
    fn a_far_flung_activity_is_left_out() {
        let mut centres = near(46.2, 7.35, 60);
        centres.push((0.0, 0.0));
        assert!(!densest_cluster(&centres).contains(&60));
    }

    /// Scenario: two groups half a degree apart either side of a cell edge,
    /// and two far away.
    ///
    /// Expected behaviour: both groups are in the cluster, which the ring of
    /// cells around each cell covers.
    #[test]
    fn a_cluster_straddling_a_cell_edge_is_kept_whole() {
        let edge = CLUSTER_RADIUS_DEG * 23.0;
        let mut centres = near(edge - 0.25, 7.35, 20);
        centres.extend(near(edge + 0.25, 7.35, 20));
        centres.extend(near(-45.0, 168.7, 2));
        assert_eq!(densest_cluster(&centres).len(), 40);
    }

    /// Scenario: the map read keeps nothing.
    ///
    /// Expected behaviour: there is no frame to open on.
    #[test]
    fn no_activities_open_no_frame() {
        assert_eq!(opening_frame(&[]), None);
    }

    /// Scenario: rides around one town.
    ///
    /// Expected behaviour: the frame is their bounds, fitted rather than
    /// jumped to.
    #[test]
    fn rides_around_one_town_frame_their_bounds() {
        let rides = [kept("a", 46.94, 7.44, false), kept("b", 46.95, 7.45, false)];

        let frame = opening_frame(&rides).expect("a frame");

        assert_eq!((frame.south, frame.west), (46.94, 7.44));
        assert!((frame.north - 46.96).abs() < 1e-9);
        assert!((frame.east - 7.46).abs() < 1e-9);
        assert!((frame.centre_lat - 46.95).abs() < 1e-9);
        assert!((frame.centre_lng - 7.45).abs() < 1e-9);
        assert!(!frame.world_spanning);
        assert!((5.0..=9.0).contains(&frame.cluster_zoom));
    }

    /// Scenario: one activity whose bounds span most of the globe.
    ///
    /// Expected behaviour: the frame is world-spanning, so the camera jumps
    /// to its centre rather than fitting an ocean.
    #[test]
    fn bounds_across_the_globe_are_world_spanning() {
        let mut wide = kept("w", 0.0, 0.0, false);
        wide.bounds = crate::Bounds {
            min_lat: -40.0,
            max_lat: 60.0,
            min_lng: -120.0,
            max_lng: 120.0,
        };

        let frame = opening_frame(&[wide]).expect("a frame");

        assert!(frame.world_spanning);
        assert_eq!(frame.cluster_zoom, 5.0);
    }

    /// Scenario: a winter of virtual rides in one simulated world outnumbers
    /// the real rides at home.
    ///
    /// Expected behaviour: the frame is the real rides; a set of virtual rides
    /// alone still opens on them.
    #[test]
    fn virtual_rides_are_left_out_of_the_frame_unless_nothing_else_is_kept() {
        let mut library: Vec<MapActivityComplete> = (0..20)
            .map(|i| kept(&format!("v{i}"), -11.64, 166.95, true))
            .collect();
        library.push(kept("home", 46.94, 7.44, false));

        let frame = opening_frame(&library).expect("a frame");
        assert_eq!((frame.south, frame.west), (46.94, 7.44));

        let only_virtual = opening_frame(&library[..20]).expect("a frame");
        assert_eq!((only_virtual.south, only_virtual.west), (-11.64, 166.95));
    }
}
