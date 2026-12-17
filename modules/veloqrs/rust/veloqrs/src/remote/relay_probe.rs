//! Whether a relay answers at the address the athlete saved.

use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use reqwest::{StatusCode, header};

/// Open a WebSocket on the relay at `base` and report whether it took it
/// within `limit`. A relay admits only a room id after its path, so the socket
/// is opened in a room drawn for this probe and dropped at once.
pub async fn answers(base: &str, limit: Duration) -> bool {
    // A WebSocket opens as an HTTP/1.1 upgrade, over TLS for `wss`.
    let address = if let Some(rest) = base.strip_prefix("wss://") {
        format!("https://{rest}")
    } else if let Some(rest) = base.strip_prefix("ws://") {
        format!("http://{rest}")
    } else {
        return false;
    };
    let mut drawn = [0_u8; 32];
    if getrandom::fill(&mut drawn).is_err() {
        return false;
    }
    let (room, key) = drawn.split_at(16);
    let room = URL_SAFE_NO_PAD.encode(room);
    let Ok(client) = reqwest::Client::builder()
        .http1_only()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(limit)
        .build()
    else {
        return false;
    };
    client
        .get(format!("{address}{room}"))
        .header(header::CONNECTION, "Upgrade")
        .header(header::UPGRADE, "websocket")
        .header(header::SEC_WEBSOCKET_VERSION, "13")
        .header(header::SEC_WEBSOCKET_KEY, STANDARD.encode(key))
        .send()
        .await
        .is_ok_and(|response| response.status() == StatusCode::SWITCHING_PROTOCOLS)
}
