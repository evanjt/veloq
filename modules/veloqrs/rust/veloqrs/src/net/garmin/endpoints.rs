//! One fetcher per Garmin endpoint. Every Garmin path and query is built
//! here, and every request goes through the transport from here.

use super::wire::{
    ActivityPage, DailySummaries, DailySummary, HrvAnswer, HrvSummary, Kept, ListEntry, MaxMetDay,
    SleepSummary, WeightAnswer, WeightSummary,
};
use crate::net::governor::Dispatch;
use crate::net::transport::{NetError, Transport};
use chrono::{Duration, NaiveDate};
use serde::de::DeserializeOwned;
use std::io::Read;

/// The Garmin Personal API root.
pub(crate) const BASE_URL: &str = "https://personal.connectapi.garmin.com";

/// Entries Garmin returns for one page of the activity list, at most.
pub const PAGE_SIZE: usize = 99;

const TOKEN_PATH: &str = "/personalapitoken-service/personal-api/personal-api-key/token";
const LIST_PATH: &str = "/activitylist-service/activities/search/activities";
const SETTINGS_PATH: &str = "/userprofile-service/userprofile/settings";

const DAILY_SUMMARIES_PATH: &str = "/usersummary-service/v2/dailysummaries";
const SLEEP_PATH: &str = "/sleep-service/sleep/dailySleepSummariesByDate";

/// The longest range, in days, Garmin answers for the daily summaries, HRV,
/// weight and VO2max paths; a longer one is a 400.
pub const LONG_RANGE_DAYS: i64 = 366;
/// The longest range, in days, the sleep path answers.
pub const SLEEP_RANGE_DAYS: i64 = 31;

fn hrv_path(start: &str, end: &str) -> String {
    format!("/hrv-service/hrv/daily/{start}/{end}")
}

fn weight_path(start: &str, end: &str) -> String {
    format!("/weight-service/weight/range/{start}/{end}")
}

fn maxmet_path(start: &str, end: &str) -> String {
    format!("/metrics-service/metrics/maxmet/daily/{start}/{end}")
}

/// The inclusive `YYYY-MM-DD` range cut into pieces of at most `cap` days, in
/// order. An end before the start, or a date that does not read, is no range.
pub fn split_range(start: &str, end: &str, cap: i64) -> Vec<(String, String)> {
    let parse = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok();
    let (Some(mut from), Some(to)) = (parse(start), parse(end)) else {
        return Vec::new();
    };
    let mut pieces = Vec::new();
    while from <= to {
        let last = (from + Duration::days(cap - 1)).min(to);
        pieces.push((
            from.format("%Y-%m-%d").to_string(),
            last.format("%Y-%m-%d").to_string(),
        ));
        from = last + Duration::days(1);
    }
    pieces
}

/// A GET whose answer may be a 204 with no body, read as an empty answer.
async fn get_or_empty<T: DeserializeOwned + Default>(
    t: &Transport,
    path: &str,
    query: &[(&str, &str)],
    dispatch: Dispatch,
) -> Result<T, NetError> {
    let body = t.get_bytes(path, query, dispatch).await?;
    if body.iter().all(u8::is_ascii_whitespace) {
        return Ok(T::default());
    }
    serde_json::from_slice(&body).map_err(|e| NetError::Decode(e.to_string()))
}

/// Daily summaries for the inclusive range, in requests of at most
/// [`LONG_RANGE_DAYS`] days.
pub async fn fetch_daily_summaries(
    t: &Transport,
    start: &str,
    end: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<Kept<DailySummary>>, NetError> {
    let dispatch = dispatch.into();
    let mut days = Vec::new();
    for (from, to) in split_range(start, end, LONG_RANGE_DAYS) {
        let answer: Option<DailySummaries> = get_or_empty(
            t,
            DAILY_SUMMARIES_PATH,
            &[("startDate", &from), ("endDate", &to)],
            dispatch,
        )
        .await?;
        days.extend(answer.map(DailySummaries::into_days).unwrap_or_default());
    }
    Ok(days)
}

/// Overnight HRV for the inclusive range. A 204 is an empty answer.
pub async fn fetch_hrv(
    t: &Transport,
    start: &str,
    end: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<Kept<HrvSummary>>, NetError> {
    let dispatch = dispatch.into();
    let mut days = Vec::new();
    for (from, to) in split_range(start, end, LONG_RANGE_DAYS) {
        let answer: HrvAnswer = get_or_empty(t, &hrv_path(&from, &to), &[], dispatch).await?;
        days.extend(answer.hrv_summaries);
    }
    Ok(days)
}

/// Sleep summaries for the inclusive range, in requests of at most
/// [`SLEEP_RANGE_DAYS`] days.
pub async fn fetch_sleep(
    t: &Transport,
    start: &str,
    end: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<Kept<SleepSummary>>, NetError> {
    let dispatch = dispatch.into();
    let mut days = Vec::new();
    for (from, to) in split_range(start, end, SLEEP_RANGE_DAYS) {
        let answer: Vec<Kept<SleepSummary>> = get_or_empty(
            t,
            SLEEP_PATH,
            &[("startDate", &from), ("endDate", &to)],
            dispatch,
        )
        .await?;
        days.extend(answer);
    }
    Ok(days)
}

/// Weigh-ins for the inclusive range.
pub async fn fetch_weight(
    t: &Transport,
    start: &str,
    end: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<Kept<WeightSummary>>, NetError> {
    let dispatch = dispatch.into();
    let mut days = Vec::new();
    for (from, to) in split_range(start, end, LONG_RANGE_DAYS) {
        let answer: WeightAnswer = get_or_empty(
            t,
            &weight_path(&from, &to),
            &[("includeAll", "true")],
            dispatch,
        )
        .await?;
        days.extend(answer.daily_weight_summaries);
    }
    Ok(days)
}

/// VO2max for the inclusive range.
pub async fn fetch_maxmet(
    t: &Transport,
    start: &str,
    end: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<Vec<Kept<MaxMetDay>>, NetError> {
    let dispatch = dispatch.into();
    let mut days = Vec::new();
    for (from, to) in split_range(start, end, LONG_RANGE_DAYS) {
        let answer: Vec<Kept<MaxMetDay>> =
            get_or_empty(t, &maxmet_path(&from, &to), &[], dispatch).await?;
        days.extend(answer);
    }
    Ok(days)
}

fn download_path(activity_id: i64) -> String {
    format!("/download-service/files/activity/{activity_id}")
}

/// Exchange the Personal key the transport carries for a token. The answer is
/// the token as plain text.
pub async fn fetch_token(t: &Transport, dispatch: impl Into<Dispatch>) -> Result<String, NetError> {
    let bytes = t.post_empty(TOKEN_PATH, dispatch).await?;
    let text = String::from_utf8(bytes).map_err(|e| NetError::Decode(e.to_string()))?;
    let token = text.trim();
    if token.is_empty() {
        return Err(NetError::Decode("the token answer was empty".into()));
    }
    Ok(token.to_string())
}

/// One page of the activity list. `start_date` and `end_date` are local
/// `YYYY-MM-DD` days and inclusive; `start` is the index of the first entry
/// and `limit` the most entries the page holds.
pub async fn fetch_activity_page(
    t: &Transport,
    start: usize,
    limit: usize,
    start_date: &str,
    end_date: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<ActivityPage, NetError> {
    let start = start.to_string();
    let limit = limit.to_string();
    let entries: Vec<ListEntry> = t
        .get_json(
            LIST_PATH,
            &[
                ("start", start.as_str()),
                ("limit", limit.as_str()),
                ("startDate", start_date),
                ("endDate", end_date),
            ],
            dispatch,
        )
        .await?;
    Ok(ActivityPage::of(entries))
}

/// One activity by id, as a presence check: the answer's body is not read,
/// since only whether Garmin still serves the activity is used. A 404 comes
/// back as `NetError::Http { status: 404, .. }`.
pub async fn fetch_activity_exists(
    t: &Transport,
    activity_id: i64,
    dispatch: impl Into<Dispatch>,
) -> Result<(), NetError> {
    t.get_json::<serde_json::Value>(&activity_path(activity_id), &[], dispatch)
        .await
        .map(|_| ())
}

fn activity_path(activity_id: i64) -> String {
    format!("/activity-service/activity/{activity_id}")
}

/// The account's display settings, which name the account the key belongs to.
/// The answer is read as JSON whatever its shape, since only one field of it
/// is used.
pub async fn fetch_user_settings(
    t: &Transport,
    dispatch: impl Into<Dispatch>,
) -> Result<serde_json::Value, NetError> {
    t.get_json(SETTINGS_PATH, &[], dispatch).await
}

/// The original FIT of an activity, out of the zip Garmin answers with. `None`
/// when the zip reads and holds no FIT.
pub async fn fetch_original_fit(
    t: &Transport,
    activity_id: i64,
    dispatch: impl Into<Dispatch>,
) -> Result<Option<Vec<u8>>, NetError> {
    let zipped = t
        .get_bytes(&download_path(activity_id), &[], dispatch)
        .await?;
    unzip_fit(&zipped)
}

/// The first `.fit` entry of `zipped`, or `None` when the archive reads and
/// holds none. A ride imported into Garmin from another service keeps its
/// original as GPX or TCX, so that answer is a fact about the ride, not a
/// failed download. An archive that does not read is still a decode error.
pub(crate) fn unzip_fit(zipped: &[u8]) -> Result<Option<Vec<u8>>, NetError> {
    let decode = |e: &dyn std::fmt::Display| NetError::Decode(format!("download zip: {e}"));
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zipped)).map_err(|e| decode(&e))?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| decode(&e))?;
        if entry.is_file()
            && entry
                .name()
                .is_ok_and(|n| n.to_ascii_lowercase().ends_with(".fit"))
        {
            // The cap is the import's own, so an entry the import would refuse
            // is refused here too, before it is held whole.
            let limit = veloq_import::walk::MAX_ENTRY_BYTES;
            let mut fit = Vec::new();
            entry
                .by_ref()
                .take(limit + 1)
                .read_to_end(&mut fit)
                .map_err(|e| decode(&e))?;
            if fit.len() as u64 > limit {
                return Err(NetError::Decode(format!(
                    "download zip: the .fit entry is larger than {limit} bytes"
                )));
            }
            return Ok(Some(fit));
        }
    }
    Ok(None)
}
