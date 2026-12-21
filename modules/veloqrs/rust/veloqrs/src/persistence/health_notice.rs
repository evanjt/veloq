//! The notice owed before health-platform data goes to storage outside the phone.
//!
//! A ride or a wellness day read from a health platform travels in sealed
//! backups like every other source's. When a backup would carry it to a
//! destination outside the phone, the athlete is told once, and the engine
//! holds the answer for each platform: accepted or not. Until a platform's
//! notice is accepted, [`owed`] names it and the front end keeps the sealed
//! objects back from every outside destination, which stay owed them.
//!
//! The answer is an ordinary setting, so a record backup carries it and a
//! restore keeps it. A metadata-only backup carries no health data and owes
//! no notice.

use rusqlite::Connection;

use crate::persistence::library_sources::{self, FfiSourceKind};
use crate::persistence::seal::scope_choice::chosen_scopes;
use crate::persistence::tables::BackupScope;

/// The health platforms, each with a notice of its own.
const HEALTH_KINDS: [FfiSourceKind; 2] = [FfiSourceKind::HealthConnect, FfiSourceKind::AppleHealth];

fn key_of(kind: FfiSourceKind) -> String {
    format!("health_backup_notice_{}", kind.as_str())
}

/// Whether the athlete has accepted the notice for `kind`.
pub fn accepted(conn: &Connection, kind: FfiSourceKind) -> rusqlite::Result<bool> {
    Ok(crate::persistence::settings::setting_from(conn, &key_of(kind))?.as_deref() == Some("1"))
}

/// Record that the athlete accepted the notice for `kind`. Accepting for one
/// platform leaves the other's notice owed. A kind that is not a health
/// platform has no notice and writes nothing.
pub fn accept(conn: &Connection, kind: FfiSourceKind) -> rusqlite::Result<()> {
    if !HEALTH_KINDS.contains(&kind) {
        return Ok(());
    }
    crate::persistence::settings::set_settings_on(conn, &[(key_of(kind), "1".to_string())])
        .map(|_| ())
}

/// The platforms whose notice is owed: each connected one, and `connecting`
/// when the athlete is about to connect it, whose notice is not accepted,
/// while `outside_destinations` destinations outside the phone are set up and
/// the backup scopes carry activity data or wellness.
pub fn owed(
    conn: &Connection,
    outside_destinations: u32,
    connecting: Option<FfiSourceKind>,
    ios: bool,
) -> rusqlite::Result<Vec<FfiSourceKind>> {
    if outside_destinations == 0 {
        return Ok(Vec::new());
    }
    let scopes = chosen_scopes(conn, ios)?;
    if !scopes.contains(&BackupScope::Activity) && !scopes.contains(&BackupScope::Wellness) {
        return Ok(Vec::new());
    }
    let mut owing = Vec::new();
    for kind in HEALTH_KINDS {
        let in_play = connecting == Some(kind) || library_sources::is_enabled(conn, kind)?;
        if in_play && !accepted(conn, kind)? {
            owing.push(kind);
        }
    }
    Ok(owing)
}
