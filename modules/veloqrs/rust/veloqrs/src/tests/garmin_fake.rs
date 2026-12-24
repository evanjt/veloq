//! One fake Garmin server for every test that talks to Garmin's endpoints.
//!
//! It answers the token exchange, the activity listing and the original-file
//! download, so a test arranges only what it needs and no file keeps its own
//! copy of the paths, the token shape or the zip wrapper.

use base64::Engine;
use httpmock::prelude::*;
use serde_json::json;
use std::io::Write;

pub(crate) const TOKEN_PATH: &str = "/personalapitoken-service/personal-api/personal-api-key/token";
pub(crate) const LIST_PATH: &str = "/activitylist-service/activities/search/activities";

/// A token in Garmin's shape that expires at `exp`, Unix seconds.
pub(crate) fn token_expiring(exp: i64, signature: &str) -> String {
    let b64 = |v: serde_json::Value| {
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string())
    };
    format!(
        "{}.{}.{signature}",
        b64(json!({"alg": "RS256"})),
        b64(json!({"exp": exp}))
    )
}

pub(crate) fn zip_entry(name: &str, bytes: &[u8]) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    writer
        .start_file(name, zip::write::SimpleFileOptions::default())
        .unwrap();
    writer.write_all(bytes).unwrap();
    writer.finish().unwrap().into_inner()
}

pub(crate) fn zip_of(bytes: &[u8]) -> Vec<u8> {
    zip_entry("ride.fit", bytes)
}

pub(crate) fn listing(ids: &[i64]) -> serde_json::Value {
    json!(
        ids.iter()
            .map(|id| json!({
                "activityId": id,
                "startTimeLocal": "2026-10-20 07:00:00",
                "startTimeGMT": "2026-10-20 05:00:00",
                "activityType": {"typeKey": "cycling"}
            }))
            .collect::<Vec<_>>()
    )
}

pub(crate) fn listing_on(rides: &[(i64, &str)]) -> serde_json::Value {
    json!(
        rides
            .iter()
            .map(|(id, local_day)| json!({
                "activityId": id,
                "startTimeLocal": format!("{local_day} 07:00:00"),
                "startTimeGMT": format!("{local_day} 05:00:00"),
                "activityType": {"typeKey": "cycling"}
            }))
            .collect::<Vec<_>>()
    )
}

/// A Garmin that lists and serves what a test arranges.
pub(crate) struct FakeGarmin {
    pub(crate) server: MockServer,
}

impl FakeGarmin {
    pub(crate) fn start() -> Self {
        Self {
            server: MockServer::start(),
        }
    }

    /// Exchange any key for `token`.
    pub(crate) fn exchanges_for(&self, token: String) -> httpmock::Mock<'_> {
        self.server.mock(move |when, then| {
            when.method(POST).path(TOKEN_PATH);
            then.status(200).body(token);
        })
    }

    /// Exchange only `key` for `token`.
    pub(crate) fn exchanges_key(&self, key: &str, token: String) -> httpmock::Mock<'_> {
        let header = format!("ApiKey {key}");
        self.server.mock(move |when, then| {
            when.method(POST)
                .path(TOKEN_PATH)
                .header("authorization", header);
            then.status(200).body(token);
        })
    }

    pub(crate) fn lists<'a>(
        &'a self,
        from: &'a str,
        to: &'a str,
        ids: &[i64],
    ) -> httpmock::Mock<'a> {
        self.server.mock(|when, then| {
            when.method(GET)
                .path(LIST_PATH)
                .query_param("startDate", from)
                .query_param("endDate", to);
            then.status(200).json_body(listing(ids));
        })
    }

    /// The whole-history listing, from which a backfill reads where Garmin's
    /// history begins.
    pub(crate) fn lists_history(&self, rides: &[(i64, &str)]) -> httpmock::Mock<'_> {
        self.server.mock(|when, then| {
            when.method(GET)
                .path(LIST_PATH)
                .query_param("startDate", "2000-01-01");
            then.status(200).json_body(listing_on(rides));
        })
    }

    /// Anything not arranged lists empty. Created last, so it only answers
    /// what the others do not.
    pub(crate) fn lists_nothing_else(&self) {
        self.server.mock(|when, then| {
            when.method(GET).path(LIST_PATH);
            then.status(200).json_body(json!([]));
        });
    }

    /// Serve `fit` zipped as the original of `id`.
    pub(crate) fn serves_fit(&self, id: i64, fit: &[u8]) -> httpmock::Mock<'_> {
        let zipped = zip_of(fit);
        self.server.mock(move |when, then| {
            when.method(GET)
                .path(format!("/download-service/files/activity/{id}"));
            then.status(200).body(zipped);
        })
    }
}
