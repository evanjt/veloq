//! Per-ID activity fetch for record restore dependencies.

use crate::GpsPoint;
use crate::net::governor::{Dispatch, Lane};
use crate::net::intervals::wire::ActivityRecord;
use crate::net::source::Source;
use crate::net::transport::NetError;
use crate::persistence::ElevationSeries;

pub(crate) enum FetchedRecordActivity {
    Found {
        record: Box<ActivityRecord>,
        body: String,
        points: Vec<GpsPoint>,
        /// The series `points` carries its elevation from.
        series: ElevationSeries,
    },
    Missing,
}

/// Fetch the named activity and track without walking a date window.
pub(crate) async fn fetch_one_record_activity(
    source: &impl Source,
    activity_id: &str,
) -> Result<FetchedRecordActivity, NetError> {
    let lane = Dispatch::from(Lane::Backfill);
    let body = match source.activity_body(activity_id, lane).await {
        Ok(body) => body,
        Err(NetError::Http {
            status: 404 | 403, ..
        }) => {
            return Ok(FetchedRecordActivity::Missing);
        }
        Err(error) => return Err(error),
    };
    let record: ActivityRecord = serde_json::from_str(&body)
        .map_err(|e| NetError::Decode(format!("activity {activity_id} detail: {e}")))?;
    if record.id != activity_id {
        return Err(NetError::Decode(format!(
            "activity {activity_id} detail named {}",
            record.id
        )));
    }
    let streams = match source.streams(activity_id, "latlng,altitude", lane).await {
        Ok(streams) => streams,
        Err(NetError::Http {
            status: 404 | 403, ..
        }) => {
            return Ok(FetchedRecordActivity::Missing);
        }
        Err(error) => return Err(error),
    };
    if streams.latlng.is_empty() {
        return Ok(FetchedRecordActivity::Missing);
    }
    let points = crate::net::tracks::run::parsed_points(&streams.latlng, &streams.altitude);
    Ok(FetchedRecordActivity::Found {
        record: Box::new(record),
        body,
        points,
        series: ElevationSeries::Device,
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use httpmock::prelude::*;
    use serde_json::json;

    use crate::net::Transport;
    use crate::net::governor::{AuthMethod, Governor, NoopPolicy};

    use super::{FetchedRecordActivity, fetch_one_record_activity};

    fn transport(base: String) -> Transport {
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(base, AuthMethod::ApiKey("test"), governor).unwrap()
    }

    #[test]
    fn test_fetch_one_record_activity_gets_exact_id_and_preserves_track_points() {
        let server = MockServer::start();
        let detail = server.mock(|when, then| {
            when.method(GET).path("/activity/old-ride");
            then.status(200).json_body(json!({
                "id": "old-ride", "type": "Ride", "name": "Old ride",
                "start_date_local": "2024-01-01T10:00:00", "distance": 1000.0
            }));
        });
        let streams = server.mock(|when, then| {
            when.method(GET).path("/activity/old-ride/streams.json");
            then.status(200).json_body(json!([
                {"type": "latlng", "data": [46.1, 46.2, 46.3, 46.4], "data2": [7.1, 7.2, 7.3, 7.4]},
                {"type": "altitude", "data": [400.0, 401.0, 402.0, 403.0]}
            ]));
        });
        let fetched = crate::runtime::block_on(fetch_one_record_activity(
            &crate::net::intervals::IntervalsSession::new(transport(server.base_url()), "i1"),
            "old-ride",
        ))
        .unwrap();
        let FetchedRecordActivity::Found { record, points, .. } = fetched else {
            panic!("activity must be found")
        };
        assert_eq!(record.id, "old-ride");
        assert_eq!(points.len(), 4);
        assert_eq!(points[1].latitude, 46.2);
        assert_eq!(points[1].longitude, 7.2);
        assert_eq!(points[1].elevation, Some(401.0));
        detail.assert_calls(1);
        streams.assert_calls(1);
    }

    /// A 403 is the activity's own refusal: it ends the wait like a 404, so
    /// the restore stops asking for it on every sync.
    #[test]
    fn test_a_403_on_the_streams_or_the_detail_is_missing_not_a_failure() {
        for refused in ["/activity/held", "/activity/held/streams.json"] {
            let server = MockServer::start();
            server.mock(|when, then| {
                when.method(GET).path("/activity/held");
                then.status(200).json_body(json!({
                    "id": "held", "type": "Ride",
                    "start_date_local": "2024-01-01T10:00:00"
                }));
            });
            server.mock(|when, then| {
                when.method(GET).path(refused);
                then.status(403);
            });
            let fetched = crate::runtime::block_on(fetch_one_record_activity(
                &crate::net::intervals::IntervalsSession::new(transport(server.base_url()), "i1"),
                "held",
            ));
            assert!(
                matches!(fetched, Ok(FetchedRecordActivity::Missing)),
                "{refused}"
            );
        }
    }
}
