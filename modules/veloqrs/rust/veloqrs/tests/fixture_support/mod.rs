//! Geometry builders, corpus presets and census entries shared by integration
//! tests.

use tracematch::GpsPoint;
#[cfg(feature = "synthetic")]
use tracematch::scenarios::{LifecycleConfig, LifecycleCorpus};
use veloqrs::net::types::ActivityCensusEntry;

/// Metres per degree of latitude.
const METRES_PER_DEGREE: f64 = 111_320.0;

/// The corpus a test gets from `LifecycleConfig::default()`.
#[cfg(feature = "synthetic")]
pub fn default_corpus() -> LifecycleCorpus {
    LifecycleCorpus::generate(&LifecycleConfig::default())
}

/// A corpus with `bucket_a_count` bucket-A routes, three bucket-D deltas,
/// `parallel_street_count` parallel streets, and no bucket-B or bucket-E
/// deltas.
#[cfg(feature = "synthetic")]
pub fn bucket_corpus(bucket_a_count: usize, parallel_street_count: usize) -> LifecycleCorpus {
    LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count,
        bucket_b_delta_count: 0,
        bucket_d_delta_count: 3,
        bucket_e_delta_count: 0,
        parallel_street_count,
        ..LifecycleConfig::default()
    })
}

/// A census row for an activity on `day` (`YYYY-MM-DD`) that was synced at
/// `synced`, with no GPS track and no series.
pub fn census_entry(id: &str, day: &str, synced: &str) -> ActivityCensusEntry {
    ActivityCensusEntry {
        id: id.to_string(),
        start_date_local: Some(format!("{day}T06:00:00")),
        created: Some(format!("{day}T00:00:00Z")),
        icu_sync_date: Some(synced.to_string()),
        has_latlng: false,
        has_series: false,
    }
}

/// A north-running line of 200 points about 11 m apart, shifted east by
/// `jitter` degrees so each activity gets its own lateral offset.
pub fn line_track(jitter: f64) -> Vec<GpsPoint> {
    (0..200)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.0001,
            longitude: 7.0 + jitter,
            elevation: None,
        })
        .collect()
}

/// Degrees of latitude spanned by `m` metres.
pub fn deg_lat(m: f64) -> f64 {
    m / METRES_PER_DEGREE
}

/// Degrees of longitude spanned by `m` metres at `base_lat` degrees north.
pub fn deg_lon(m: f64, base_lat: f64) -> f64 {
    m / (METRES_PER_DEGREE * base_lat.to_radians().cos())
}

/// Connect intervals.icu and mark every activity a sync would have stored as
/// held by it, for tests that seed activities directly and need the rows to
/// be ones intervals.icu can send again.
#[allow(dead_code)]
pub fn hold_synced_rows_for_intervals(conn: &rusqlite::Connection) {
    conn.execute_batch(
        "INSERT INTO library_sources (kind, enabled, added_at) VALUES ('intervals', 1, 0)
             ON CONFLICT(kind) DO UPDATE SET enabled = 1, removed_at = NULL;
         INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
             SELECT id, 'intervals', id, 0 FROM activities
              WHERE id NOT LIKE 'local-%' AND id NOT LIKE 'src-%' AND id NOT LIKE 'demo-%';",
    )
    .expect("hold the synced rows for intervals.icu");
}
