//! Asking Garmin whether it still serves one activity, and dating the answer.
//!
//! The check runs on the athlete's tap only. A served activity stamps the
//! holder checked and clears its gone mark, a 404 stamps both, and any other
//! failure changes nothing and says why. The ride is never removed.

use super::{GarminClient, GarminError, Presence};
use crate::net::transport::NetError;
use crate::persistence::SourceKind;
use crate::persistence::ride_sources::record_check;
use rusqlite::Connection;

/// What a check found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CheckedGarmin {
    /// Garmin serves the activity.
    Present,
    /// Garmin answered 404: it no longer serves the activity.
    Gone,
    /// The key was refused (401 or 403): nothing is known about the activity.
    KeyRefused,
    /// The request was rate limited: try again later.
    RateLimited,
    /// No answer came, with the reason: nothing is known about the activity.
    Unavailable(String),
}

/// Ask Garmin for `garmin_id` and stamp the holder under `account_ref`.
///
/// # Errors
///
/// Fails when the library cannot be written.
pub async fn check_garmin_holder(
    conn: &Connection,
    client: &GarminClient,
    account_ref: &str,
    garmin_id: i64,
    now: i64,
) -> rusqlite::Result<CheckedGarmin> {
    let upstream = garmin_id.to_string();
    let present = match client.check_activity(garmin_id, super::dispatch()).await {
        Ok(found) => found == Presence::Present,
        Err(e) => return Ok(refusal(e)),
    };
    record_check(
        conn,
        SourceKind::Garmin,
        account_ref,
        &upstream,
        present,
        now,
    )?;
    Ok(if present {
        CheckedGarmin::Present
    } else {
        CheckedGarmin::Gone
    })
}

fn refusal(e: GarminError) -> CheckedGarmin {
    match e {
        GarminError::KeyRejected
        | GarminError::KeyMalformed
        | GarminError::Net(NetError::Unauthorized | NetError::Http { status: 403, .. }) => {
            CheckedGarmin::KeyRefused
        }
        GarminError::Net(NetError::RateLimited | NetError::Http { status: 429, .. }) => {
            CheckedGarmin::RateLimited
        }
        other => CheckedGarmin::Unavailable(other.to_string()),
    }
}

#[cfg(test)]
mod tests;
