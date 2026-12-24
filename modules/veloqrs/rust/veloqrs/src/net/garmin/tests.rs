use super::*;
use crate::net::governor::NoopPolicy;
use httpmock::prelude::*;
use serde_json::json;
use std::io::Write;

const TOKEN_PATH: &str = "/personalapitoken-service/personal-api/personal-api-key/token";
const LIST_PATH: &str = "/activitylist-service/activities/search/activities";

fn token_expiring_in(secs: i64) -> String {
    token_with(secs, json!({}))
}

fn token_with(secs: i64, extra: serde_json::Value) -> String {
    let b64 = |v: serde_json::Value| {
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string())
    };
    let exp = (Utc::now() + Duration::seconds(secs)).timestamp();
    format!(
        "{}.{}.sig",
        b64(json!({"alg": "RS256"})),
        b64(merge_claims(
            json!({"iat": exp - 86_400, "exp": exp}),
            extra
        ))
    )
}

fn merge_claims(mut claims: serde_json::Value, extra: serde_json::Value) -> serde_json::Value {
    claims
        .as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    claims
}

fn client(server: &MockServer) -> GarminClient {
    let gov = Arc::new(
        Governor::new(1000, Box::new(NoopPolicy)).with_garmin_gap(std::time::Duration::ZERO),
    );
    GarminClient::with_governor(server.base_url(), "pasted-key", gov)
}

fn day() -> Duration {
    Duration::hours(24)
}

fn activities(first: i64, n: usize) -> serde_json::Value {
    let rows: Vec<_> = (0..n as i64)
        .map(|i| {
            json!({
                "activityId": first + i,
                "startTimeLocal": "2026-10-20 07:00:00",
                "startTimeGMT": "2026-10-20 05:00:00",
                "activityType": {"typeKey": "cycling"},
                "duration": 3600.5,
                "elapsedDuration": 3700.0,
                "distance": 30000.0,
                "manualActivity": false,
                "unreadField": 1
            })
        })
        .collect();
    json!(rows)
}

fn zip_of(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, bytes) in entries {
        writer
            .start_file(*name, zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(bytes).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

#[test]
fn a_full_page_asks_for_the_next_and_a_short_one_stops() {
    let server = MockServer::start();
    let token = token_expiring_in(day().num_seconds());
    server.mock(|when, then| {
        when.method(POST).path(TOKEN_PATH);
        then.status(200).body(&token);
    });
    let first = server.mock(|when, then| {
        when.method(GET)
            .path(LIST_PATH)
            .query_param("start", "0")
            .query_param("limit", "99")
            .query_param("startDate", "2026-01-01")
            .query_param("endDate", "2026-10-25");
        then.status(200).json_body(activities(1000, 99));
    });
    let second = server.mock(|when, then| {
        when.method(GET).path(LIST_PATH).query_param("start", "99");
        then.status(200).json_body(activities(2000, 3));
    });
    let third = server.mock(|when, then| {
        when.method(GET).path(LIST_PATH).query_param("start", "102");
        then.status(200).json_body(json!([]));
    });
    let all = crate::runtime::block_on(client(&server).list_activities(
        "2026-01-01",
        "2026-10-25",
        dispatch(),
    ))
    .unwrap();
    assert_eq!(all.len(), 102);
    first.assert_calls(1);
    second.assert_calls(1);
    third.assert_calls(0);
}

#[test]
fn a_download_yields_the_fit_inside_the_zip() {
    let server = MockServer::start();
    let token = token_expiring_in(day().num_seconds());
    server.mock(|when, then| {
        when.method(POST).path(TOKEN_PATH);
        then.status(200).body(&token);
    });
    let fit = b"\x0e\x10fit-bytes".to_vec();
    let archive = zip_of(&[("readme.txt", b"x"), ("4242_ACTIVITY.fit", &fit)]);
    let download = server.mock(|when, then| {
        when.method(GET)
            .path("/download-service/files/activity/4242");
        then.status(200).body(archive);
    });
    let got =
        crate::runtime::block_on(client(&server).download_original(4242, dispatch())).unwrap();
    assert_eq!(got, Some(fit));
    download.assert_calls(1);
}

#[test]
fn a_fit_entry_that_inflates_past_the_import_cap_is_refused() {
    let inflated = vec![0u8; veloq_import::walk::MAX_ENTRY_BYTES as usize + 1];
    let archive = zip_of(&[("4242_ACTIVITY.fit", &inflated)]);
    assert!(endpoints::unzip_fit(&archive).is_err());
}

const SUMMARIES_PATH: &str = "/usersummary-service/v2/dailysummaries";
const SLEEP_SUMMARIES_PATH: &str = "/sleep-service/sleep/dailySleepSummariesByDate";

fn token_server() -> MockServer {
    let server = MockServer::start();
    let token = token_expiring_in(day().num_seconds());
    server.mock(|when, then| {
        when.method(POST).path(TOKEN_PATH);
        then.status(200).body(&token);
    });
    server
}

fn empty_wellness_paths(server: &MockServer, except: &[&str]) {
    for path in [
        SUMMARIES_PATH,
        SLEEP_SUMMARIES_PATH,
        "/hrv-service/hrv/daily/2026-03-01/2026-03-03",
        "/weight-service/weight/range/2026-03-01/2026-03-03",
        "/metrics-service/metrics/maxmet/daily/2026-03-01/2026-03-03",
    ] {
        if except.contains(&path) {
            continue;
        }
        server.mock(|when, then| {
            when.method(GET).path(path);
            then.status(200).json_body(json!([]));
        });
    }
}

#[test]
fn the_five_answers_fold_into_one_record_a_day_with_weight_in_kilograms() {
    let server = token_server();
    server.mock(|when, then| {
        when.method(GET)
            .path(SUMMARIES_PATH)
            .query_param("startDate", "2026-03-01")
            .query_param("endDate", "2026-03-03");
        then.status(200).json_body(json!({"data": [
            {"calendarDate": "2026-03-01", "heartRate": {"restingValue": 52.0},
             "movement": {"steps": {"value": 8000.0}}, "extra": 1},
            {"calendarDate": "2026-03-02", "movement": {"steps": {"value": 1200.0}}}
        ]}));
    });
    server.mock(|when, then| {
        when.method(GET)
            .path("/hrv-service/hrv/daily/2026-03-01/2026-03-03");
        then.status(200).json_body(json!({"hrvSummaries": [
            {"calendarDate": "2026-03-01", "lastNightAvg": 61.0}]}));
    });
    server.mock(|when, then| {
        when.method(GET).path(SLEEP_SUMMARIES_PATH);
        then.status(200).json_body(json!([
            {"calendarDate": "2026-03-01", "sleepTimeSeconds": 27000.0,
             "sleepScores": {"overall": {"value": 80.0}}}]));
    });
    server.mock(|when, then| {
        when.method(GET)
            .path("/weight-service/weight/range/2026-03-01/2026-03-03")
            .query_param("includeAll", "true");
        then.status(200).json_body(json!({"dailyWeightSummaries": [
            {"summaryDate": "2026-03-03", "latestWeight": {"weight": 71500.0, "bodyFat": 18.5}}]}));
    });
    server.mock(|when, then| {
        when.method(GET).path("/metrics-service/metrics/maxmet/daily/2026-03-01/2026-03-03");
        then.status(200).json_body(json!([
            {"generic": {"calendarDate": "2026-03-01", "vo2MaxPreciseValue": 48.2}, "cycling": null}]));
    });
    let days = crate::runtime::block_on(client(&server).wellness_days(
        "2026-03-01",
        "2026-03-03",
        dispatch(),
    ))
    .unwrap()
    .days;
    assert_eq!(days.len(), 3);
    assert_eq!(days[0].date, "2026-03-01");
    assert_eq!(days[0].resting_hr, Some(52.0));
    assert_eq!(days[0].steps, Some(8000.0));
    assert_eq!(days[0].hrv, Some(61.0));
    assert_eq!(days[0].sleep_secs, Some(27000.0));
    assert_eq!(days[0].sleep_score, Some(80.0));
    assert_eq!(days[0].vo2max, Some(48.2));
    assert_eq!(days[1].resting_hr, None);
    assert_eq!(days[1].steps, Some(1200.0));
    assert_eq!(days[2].weight_kg, Some(71.5));
    assert_eq!(days[2].body_fat, Some(18.5));
}

#[test]
fn a_bare_array_of_daily_summaries_reads_like_the_wrapped_one() {
    let server = token_server();
    server.mock(|when, then| {
        when.method(GET).path(SUMMARIES_PATH);
        then.status(200).json_body(
            json!([{"calendarDate": "2026-03-01", "heartRate": {"restingValue": 50.0}}]),
        );
    });
    empty_wellness_paths(&server, &[SUMMARIES_PATH]);
    let days = crate::runtime::block_on(client(&server).wellness_days(
        "2026-03-01",
        "2026-03-03",
        dispatch(),
    ))
    .unwrap()
    .days;
    assert_eq!(days.len(), 1);
    assert_eq!(days[0].resting_hr, Some(50.0));
}

#[test]
fn an_hrv_204_with_no_body_is_an_empty_answer() {
    let server = token_server();
    let hrv = server.mock(|when, then| {
        when.method(GET)
            .path("/hrv-service/hrv/daily/2026-03-01/2026-03-03");
        then.status(204);
    });
    empty_wellness_paths(&server, &["/hrv-service/hrv/daily/2026-03-01/2026-03-03"]);
    let days = crate::runtime::block_on(client(&server).wellness_days(
        "2026-03-01",
        "2026-03-03",
        dispatch(),
    ))
    .unwrap()
    .days;
    hrv.assert_calls(1);
    assert!(days.is_empty());
}

#[test]
fn a_seventy_day_sleep_range_sends_three_requests_of_at_most_thirty_one_days() {
    let pieces = endpoints::split_range("2026-01-01", "2026-03-11", endpoints::SLEEP_RANGE_DAYS);
    assert_eq!(
        pieces,
        vec![
            ("2026-01-01".to_string(), "2026-01-31".to_string()),
            ("2026-02-01".to_string(), "2026-03-03".to_string()),
            ("2026-03-04".to_string(), "2026-03-11".to_string()),
        ]
    );

    let server = token_server();
    let sleep = server.mock(|when, then| {
        when.method(GET).path(SLEEP_SUMMARIES_PATH);
        then.status(200).json_body(json!([]));
    });
    let t = Transport::credentialed(
        server.base_url(),
        AuthMethod::Bearer("t"),
        client(&server).governor().clone(),
        false,
    )
    .unwrap();
    crate::runtime::block_on(endpoints::fetch_sleep(
        &t,
        "2026-01-01",
        "2026-03-11",
        dispatch(),
    ))
    .unwrap();
    sleep.assert_calls(3);
}

#[test]
fn a_range_inside_the_cap_is_one_piece_and_a_reversed_one_is_none() {
    assert_eq!(
        endpoints::split_range("2026-01-01", "2026-01-01", 31),
        vec![("2026-01-01".to_string(), "2026-01-01".to_string())]
    );
    assert!(endpoints::split_range("2026-01-02", "2026-01-01", 31).is_empty());
    let cap = endpoints::LONG_RANGE_DAYS;
    assert_eq!(
        endpoints::split_range("2025-01-01", "2026-01-01", cap).len(),
        1
    );
    assert_eq!(
        endpoints::split_range("2025-01-01", "2026-01-02", cap).len(),
        2
    );
}
