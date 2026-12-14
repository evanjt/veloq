//! What Garmin says about the key the athlete connected: the name on it, and
//! the id Garmin keeps for it. The name is kept as the profile's Garmin value
//! while the Garmin source is connected, and the id is handed to the app,
//! which keeps the library's identity.

use crate::persistence::library_sources::FfiSourceKind;
use crate::persistence::profile::{self, FfiProfileField};

/// The account behind the key Garmin accepted.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct GarminAccount {
    /// The name Garmin gives the account, when its settings name one.
    pub display_name: Option<String>,
    /// The id Garmin keeps for the account, when the key's token or the
    /// account settings carry one.
    pub account_id: Option<String>,
}

/// Keep the account's name as the profile's Garmin value. Nothing is written
/// while the Garmin source is not connected, so a removed source's name is not
/// brought back by a read in flight, and nothing is written for a name that is
/// absent or not a name. Returns whether a value was written.
pub(crate) fn record_name(
    conn: &rusqlite::Connection,
    account: &GarminAccount,
    now: i64,
) -> rusqlite::Result<bool> {
    let Some(name) = account.display_name.as_deref() else {
        return Ok(false);
    };
    if !crate::persistence::library_sources::is_enabled(conn, FfiSourceKind::Garmin)? {
        return Ok(false);
    }
    let today = chrono::Local::now().date_naive();
    profile::record_source_value(
        conn,
        FfiSourceKind::Garmin,
        FfiProfileField::Name,
        name,
        today,
        now,
    )
}

/// [`record_name`] on the engine's settings connection. A failed write is
/// logged, and the read still answers the account it was given.
fn keep_name(account: &GarminAccount) {
    let now = chrono::Utc::now().timestamp();
    if let Some(Err(e)) = crate::persistence::settings_conn::with_settings_conn(|conn| {
        record_name(conn, account, now)
    }) {
        log::warn!("veloqrs: [garmin] account name was not kept: {e}");
    }
}

/// The account behind the key held in this process, or `None` when no key is
/// held.
pub(crate) async fn garmin_account() -> Option<GarminAccount> {
    let client = crate::net::garmin_key::GARMIN_KEY.client()?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    crate::runtime::spawn(async move {
        let display_name = client
            .display_name(crate::net::garmin::dispatch())
            .await
            .ok()
            .flatten();
        let account_id = client
            .account_id(crate::net::garmin::dispatch())
            .await
            .ok()
            .flatten();
        let account = GarminAccount {
            display_name,
            account_id,
        };
        keep_name(&account);
        let _ = tx.send(account);
    });
    rx.await.ok()
}
