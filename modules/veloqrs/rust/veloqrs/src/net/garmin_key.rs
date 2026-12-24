//! The Garmin Personal key the athlete pasted, held in process memory.
//!
//! The key is kept in the device keychain by the app and handed here once the
//! library is open. It is never written to the database, so no backup carries
//! it, and it is never logged. Only the Garmin client reads it, and the client
//! sends it to Garmin's token endpoint and nowhere else.

use crate::poison::Recover;
use std::future::Future;
use std::sync::{Arc, LazyLock, Mutex};

use crate::net::garmin::{GarminClient, GarminError};
use crate::net::transport::NetError;

/// What Garmin said about a key the athlete pasted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum GarminKeyStatus {
    /// Garmin exchanged the key for a token.
    Connected,
    /// Garmin refused the key: deleted, expired or mistyped.
    Rejected,
    /// The text is not a key; Garmin answered 400, or nothing was pasted.
    Malformed,
    /// Garmin could not be reached, so nothing is known about the key.
    Unreachable,
    /// Garmin accepted the key but refused it the account's activities.
    NoActivityAccess,
}

/// The client for the held key, if any, and how many times it has been
/// cleared. A check reads the count when it starts and holds its key only if
/// no clear has come in since, so a sign-out during the check is not undone.
#[derive(Default)]
pub(crate) struct GarminKeyHolder {
    slot: Mutex<Slot>,
}

#[derive(Default)]
struct Slot {
    client: Option<Arc<GarminClient>>,
    clears: u64,
}

impl GarminKeyHolder {
    fn slot(&self) -> std::sync::MutexGuard<'_, Slot> {
        self.slot.lock_recover()
    }

    /// The client for the held key, for a caller that talks to Garmin with it.
    pub(crate) fn client(&self) -> Option<Arc<GarminClient>> {
        self.slot().client.clone()
    }

    pub(crate) fn hold(&self, client: GarminClient) {
        self.slot().client = Some(Arc::new(client));
    }

    /// Hold `client` unless one is held already, and say whether it was taken.
    /// The one held keeps the token it has exchanged.
    pub(crate) fn hold_if_absent(&self, client: impl FnOnce() -> GarminClient) -> bool {
        let mut slot = self.slot();
        if slot.client.is_some() {
            return false;
        }
        slot.client = Some(Arc::new(client()));
        true
    }

    pub(crate) fn clear(&self) {
        let mut slot = self.slot();
        slot.client = None;
        slot.clears += 1;
    }

    /// Hold `client` only if nothing has been cleared since `clears` was read,
    /// and say whether it was taken. The check and the hold share one lock.
    fn hold_unless_cleared_since(&self, clears: u64, client: GarminClient) -> bool {
        let mut slot = self.slot();
        if slot.clears != clears {
            return false;
        }
        slot.client = Some(Arc::new(client));
        true
    }

    /// Ask Garmin whether `pasted` is a key, and hold it only when it is.
    ///
    /// A key Garmin refuses replaces nothing: the key already held keeps
    /// working until the athlete's new one is accepted. A clear that lands
    /// while Garmin is answering holds nothing, and the answer is
    /// `Unreachable`, so the caller keeps nothing either.
    pub(crate) fn connect<'a, F>(
        &'a self,
        pasted: &str,
        make_client: F,
    ) -> impl Future<Output = GarminKeyStatus> + use<'a, F>
    where
        F: FnOnce(String) -> GarminClient,
    {
        let clears = self.slot().clears;
        let key = pasted.trim().to_string();
        async move {
            if key.is_empty() {
                return GarminKeyStatus::Malformed;
            }
            let client = make_client(key);
            let status = key_status(&client).await;
            if status != GarminKeyStatus::Connected {
                return status;
            }
            if self.hold_unless_cleared_since(clears, client) {
                GarminKeyStatus::Connected
            } else {
                GarminKeyStatus::Unreachable
            }
        }
    }
}

/// What Garmin says about the key `client` carries: whether it exchanges for a
/// token and whether that token can read the account's activities.
async fn key_status(client: &GarminClient) -> GarminKeyStatus {
    match client.check_key(crate::net::garmin::dispatch()).await {
        Ok(()) => match client
            .check_activity_access(crate::net::garmin::dispatch())
            .await
        {
            Ok(()) => GarminKeyStatus::Connected,
            Err(GarminError::KeyRejected)
            | Err(GarminError::Net(NetError::Http { status: 403, .. })) => {
                GarminKeyStatus::NoActivityAccess
            }
            Err(GarminError::KeyMalformed) => GarminKeyStatus::Malformed,
            Err(GarminError::Net(_)) => GarminKeyStatus::Unreachable,
        },
        Err(GarminError::KeyRejected) => GarminKeyStatus::Rejected,
        Err(GarminError::KeyMalformed) => GarminKeyStatus::Malformed,
        Err(GarminError::Net(_)) => GarminKeyStatus::Unreachable,
    }
}

/// A pasted key checked on its own, before any library is open: what Garmin
/// said and, when it accepted the key, the id it keeps for the account.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct GarminKeyCheck {
    pub status: GarminKeyStatus,
    /// The account's id. `None` unless the key was accepted, and also when
    /// Garmin accepted it but names no account id anywhere the app reads.
    pub account_id: Option<String>,
}

impl GarminKeyHolder {
    /// Check `pasted` with a client of its own and hold nothing. A sign-in screen
    /// has no engine and no key held, and a refused key must leave nothing
    /// behind.
    pub(crate) async fn inspect<F>(pasted: &str, make_client: F) -> GarminKeyCheck
    where
        F: FnOnce(String) -> GarminClient,
    {
        let key = pasted.trim().to_string();
        if key.is_empty() {
            return GarminKeyCheck {
                status: GarminKeyStatus::Malformed,
                account_id: None,
            };
        }
        let client = make_client(key);
        let status = key_status(&client).await;
        let account_id = if status == GarminKeyStatus::Connected {
            client
                .account_id(crate::net::garmin::dispatch())
                .await
                .ok()
                .flatten()
        } else {
            None
        };
        GarminKeyCheck { status, account_id }
    }
}

/// [`GarminKeyHolder::inspect`] with the live client, on the runtime.
pub(crate) async fn check_garmin_key(pasted: String) -> GarminKeyCheck {
    let (tx, rx) = tokio::sync::oneshot::channel();
    crate::runtime::spawn(async move {
        let _ = tx.send(GarminKeyHolder::inspect(&pasted, GarminClient::new).await);
    });
    rx.await.unwrap_or(GarminKeyCheck {
        status: GarminKeyStatus::Unreachable,
        account_id: None,
    })
}

pub(crate) static GARMIN_KEY: LazyLock<GarminKeyHolder> = LazyLock::new(Default::default);

/// Validate a pasted key against Garmin and hold it on success.
pub(crate) async fn connect_garmin(pasted: String) -> GarminKeyStatus {
    let (tx, rx) = tokio::sync::oneshot::channel();
    // Asked for here, not when the spawned task first runs, so a clear that
    // lands between the two cannot pass unnoticed.
    let check = GARMIN_KEY.connect(&pasted, GarminClient::new);
    crate::runtime::spawn(async move {
        let status = check.await;
        if status == GarminKeyStatus::Connected {
            forget_refusal();
            record_connected_account().await;
        }
        let _ = tx.send(status);
    });
    rx.await.unwrap_or(GarminKeyStatus::Unreachable)
}

/// What the last accepted key did to the library's Garmin source, until the
/// app reads it. Only a replaced account is kept: any other outcome needs no
/// notice.
static LAST_CONNECT: Mutex<Option<crate::persistence::library_sources::FfiSourceAdd>> =
    Mutex::new(None);

fn remember_connect(added: crate::persistence::library_sources::FfiSourceAdd) {
    use crate::persistence::library_sources::FfiSourceAdd;
    *LAST_CONNECT.lock_recover() = matches!(added, FfiSourceAdd::Replaced { .. }).then_some(added);
}

/// The replacement the last connect made, once. `None` when that key joined
/// the account the source already named, or no connect has replaced one.
pub(crate) fn take_garmin_replacement() -> Option<crate::persistence::library_sources::FfiSourceAdd>
{
    LAST_CONNECT.lock_recover().take()
}

/// Name the account the key just accepted belongs to on the library's Garmin
/// source, so another account's checkpoints are not read as this one's. A pass
/// still running on the key it replaced is stopped, and waited for, first, or
/// its checkpoints would land on the new account's row; one that was running
/// starts again on the new key once the row is written. An account Garmin does not name
/// leaves a row that names one as it is.
async fn record_connected_account() {
    use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme, connect_account};
    let Some(client) = GARMIN_KEY.client() else {
        return;
    };
    let account = client
        .account_id(crate::net::garmin::dispatch())
        .await
        .ok()
        .flatten();
    let stopped = crate::net::garmin::pull::stop_and_wait().await;
    let now = chrono::Utc::now().timestamp();
    let written = crate::persistence::settings_conn::with_settings_conn(|conn| {
        connect_account(
            conn,
            FfiSourceKind::Garmin,
            FfiSourceScheme::PersonalKey,
            account.as_deref(),
            now,
        )
    });
    match written {
        Some(Ok(added)) => remember_connect(added),
        Some(Err(error)) => {
            log::warn!("veloqrs: [garmin_key] the connected account was not recorded: {error}");
        }
        None => {}
    }
    if stopped {
        // The pass this stopped was on the key just replaced: its walk goes on
        // from the new account's own checkpoints now the row names it.
        let _ = crate::net::garmin::pull::start(crate::persistence::engine_install());
    }
}

/// Clear the refusal the last key left on the Garmin source, so the key just
/// accepted does not read as one still needed until its first pull ends.
fn forget_refusal() {
    use crate::persistence::library_sources::{FfiSourceKind, clear_refusal};
    let cleared = crate::persistence::settings_conn::with_settings_conn(|conn| {
        clear_refusal(conn, FfiSourceKind::Garmin)
    });
    if let Some(Err(error)) = cleared {
        log::warn!("veloqrs: [garmin_key] the refused key's error was not cleared: {error}");
    }
}

/// Hold a key read back from the keychain, unchecked: a launch asks Garmin
/// nothing until a pass needs a token.
pub(crate) fn hold_garmin_key(key: &str) {
    let key = key.trim();
    if !key.is_empty() {
        GARMIN_KEY.hold(GarminClient::new(key));
        name_account_of_kept_key();
    }
}

/// An upgraded library's Garmin row names no account, so a key of another
/// account connecting first would read the row's checkpoints as its own. Ask
/// Garmin whose key the kept one is and write that on the row, unless the
/// row already names an account. Nothing is asked when it does, and a key
/// that was replaced or cleared while Garmin answered names nothing.
fn name_account_of_kept_key() {
    use crate::persistence::library_sources::{
        FfiSourceKind, name_blank_account, names_no_account,
    };
    let blank = crate::persistence::settings_conn::with_settings_conn(|conn| {
        names_no_account(conn, FfiSourceKind::Garmin)
    });
    if !matches!(blank, Some(Ok(true))) {
        return;
    }
    let Some(client) = GARMIN_KEY.client() else {
        return;
    };
    crate::runtime::spawn(async move {
        let account = client
            .account_id(crate::net::garmin::dispatch())
            .await
            .ok()
            .flatten();
        if account.is_none()
            || !GARMIN_KEY
                .client()
                .is_some_and(|held| Arc::ptr_eq(&held, &client))
        {
            return;
        }
        let stopped = crate::net::garmin::pull::stop_and_wait().await;
        let now = chrono::Utc::now().timestamp();
        let written = crate::persistence::settings_conn::with_settings_conn(|conn| {
            name_blank_account(conn, FfiSourceKind::Garmin, account.as_deref(), now)
        });
        if let Some(Err(error)) = written {
            log::warn!("veloqrs: [garmin_key] the kept key's account was not recorded: {error}");
        }
        if stopped {
            let _ = crate::net::garmin::pull::start(crate::persistence::engine_install());
        }
    });
}

/// Hold a key a native handler read from the keychain, unless the process
/// already holds one: the app's own key is the fresher of the two and has
/// the token it exchanged.
pub(crate) fn hold_garmin_key_if_absent(key: &str) {
    let key = key.trim();
    if !key.is_empty() {
        GARMIN_KEY.hold_if_absent(|| GarminClient::new(key));
    }
}

pub(crate) fn clear_garmin_key() {
    crate::net::garmin::pull::stop();
    GARMIN_KEY.clear();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::governor::{Governor, NoopPolicy};
    use base64::Engine;
    use chrono::{Duration, Utc};
    use httpmock::prelude::*;
    use serde_json::json;

    const TOKEN_PATH: &str = "/personalapitoken-service/personal-api/personal-api-key/token";
    const LIST_PATH: &str = "/activitylist-service/activities/search/activities";

    #[test]
    fn a_replaced_account_is_read_once_and_the_same_account_reads_none() {
        use crate::persistence::library_sources::FfiSourceAdd;
        remember_connect(FfiSourceAdd::Replaced {
            previous_account: "first".into(),
            rides_kept: 4,
        });
        assert_eq!(
            take_garmin_replacement(),
            Some(FfiSourceAdd::Replaced {
                previous_account: "first".into(),
                rides_kept: 4
            })
        );
        assert_eq!(take_garmin_replacement(), None);
        remember_connect(FfiSourceAdd::Replaced {
            previous_account: "first".into(),
            rides_kept: 4,
        });
        remember_connect(FfiSourceAdd::Unchanged);
        assert_eq!(take_garmin_replacement(), None);
    }

    fn mock_list(server: &MockServer, status: u16) -> httpmock::Mock<'_> {
        server.mock(|when, then| {
            when.method(GET).path(LIST_PATH);
            then.status(status).json_body(json!([]));
        })
    }

    fn token() -> String {
        let b64 = |v: serde_json::Value| {
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string())
        };
        let exp = (Utc::now() + Duration::hours(24)).timestamp();
        format!(
            "{}.{}.sig",
            b64(json!({"alg": "RS256"})),
            b64(json!({"exp": exp}))
        )
    }

    fn maker(server: &MockServer) -> impl FnOnce(String) -> GarminClient + '_ {
        move |key| {
            let gov = Arc::new(
                Governor::new(1000, Box::new(NoopPolicy))
                    .with_garmin_gap(std::time::Duration::ZERO)
                    .without_backoff_waits(),
            );
            GarminClient::with_governor(server.base_url(), key, gov)
        }
    }

    fn connect(holder: &GarminKeyHolder, server: &MockServer, pasted: &str) -> GarminKeyStatus {
        crate::runtime::block_on(holder.connect(pasted, maker(server)))
    }

    #[test]
    fn an_accepted_key_is_held_and_reaches_garmin_trimmed() {
        let server = MockServer::start();
        let exchange = server.mock(|when, then| {
            when.method(POST)
                .path(TOKEN_PATH)
                .header("authorization", "ApiKey pasted-key");
            then.status(200).body(token());
        });
        mock_list(&server, 200);
        let holder = GarminKeyHolder::default();
        assert_eq!(
            connect(&holder, &server, "  pasted-key\n"),
            GarminKeyStatus::Connected
        );
        exchange.assert_calls(1);
        assert!(holder.client().is_some());
    }

    #[test]
    fn a_rejected_key_is_not_held() {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(POST).path(TOKEN_PATH);
            then.status(401);
        });
        let holder = GarminKeyHolder::default();
        assert_eq!(
            connect(&holder, &server, "stale"),
            GarminKeyStatus::Rejected
        );
        assert!(holder.client().is_none());
    }

    #[test]
    fn a_rejected_key_leaves_the_held_one_working() {
        let server = MockServer::start();
        let mut ok = server.mock(|when, then| {
            when.method(POST)
                .path(TOKEN_PATH)
                .header("authorization", "ApiKey good");
            then.status(200).body(token());
        });
        mock_list(&server, 200);
        let holder = GarminKeyHolder::default();
        assert_eq!(
            connect(&holder, &server, "good"),
            GarminKeyStatus::Connected
        );
        ok.delete();
        server.mock(|when, then| {
            when.method(POST).path(TOKEN_PATH);
            then.status(401);
        });
        assert_eq!(connect(&holder, &server, "bad"), GarminKeyStatus::Rejected);
        assert!(holder.client().is_some());
    }

    #[test]
    fn a_sign_out_during_the_check_holds_nothing_and_answers_other_than_connected() {
        let server = MockServer::start();
        let token_request = server.mock(|when, then| {
            when.method(POST).path(TOKEN_PATH);
            then.status(200)
                .body(token())
                .delay(std::time::Duration::from_millis(300));
        });
        mock_list(&server, 200);
        let holder = GarminKeyHolder::default();
        let check = holder.connect("k", maker(&server));
        let sign_out = async {
            while token_request.calls() == 0 {
                tokio::time::sleep(std::time::Duration::from_millis(1)).await;
            }
            holder.clear();
        };
        let (status, ()) = crate::runtime::block_on(futures::future::join(check, sign_out));
        assert_eq!(status, GarminKeyStatus::Unreachable);
        assert!(holder.client().is_none());
    }
}
