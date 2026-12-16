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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::PersistentEngine;
    use crate::persistence::record_backup::is_record_setting;
    use crate::persistence::seal::scope_choice::set_scope;

    fn connect(engine: &PersistentEngine, kind: FfiSourceKind) {
        library_sources::add(&engine.db, kind, None, None, 1_700_000_000).unwrap();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_connected_health_source_with_an_outside_destination_owes_the_notice_until_accepted() {
        let engine = PersistentEngine::in_memory().unwrap();
        connect(&engine, FfiSourceKind::HealthConnect);
        assert_eq!(
            owed(&engine.db, 1, None, false).unwrap(),
            [FfiSourceKind::HealthConnect]
        );
        accept(&engine.db, FfiSourceKind::HealthConnect).unwrap();
        assert!(owed(&engine.db, 1, None, false).unwrap().is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn no_outside_destination_owes_no_notice() {
        let engine = PersistentEngine::in_memory().unwrap();
        connect(&engine, FfiSourceKind::HealthConnect);
        assert!(owed(&engine.db, 0, None, false).unwrap().is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_metadata_only_backup_owes_no_notice() {
        let engine = PersistentEngine::in_memory().unwrap();
        connect(&engine, FfiSourceKind::HealthConnect);
        set_scope(&engine.db, BackupScope::Activity, false).unwrap();
        set_scope(&engine.db, BackupScope::Wellness, false).unwrap();
        assert!(owed(&engine.db, 1, None, false).unwrap().is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_wellness_only_backup_owes_the_notice() {
        let engine = PersistentEngine::in_memory().unwrap();
        connect(&engine, FfiSourceKind::HealthConnect);
        set_scope(&engine.db, BackupScope::Activity, false).unwrap();
        assert_eq!(
            owed(&engine.db, 1, None, false).unwrap(),
            [FfiSourceKind::HealthConnect]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn accepting_for_one_platform_leaves_the_other_owed() {
        let engine = PersistentEngine::in_memory().unwrap();
        connect(&engine, FfiSourceKind::HealthConnect);
        connect(&engine, FfiSourceKind::AppleHealth);
        accept(&engine.db, FfiSourceKind::HealthConnect).unwrap();
        assert_eq!(
            owed(&engine.db, 1, None, false).unwrap(),
            [FfiSourceKind::AppleHealth]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_source_about_to_connect_owes_the_notice_before_it_is_connected() {
        let engine = PersistentEngine::in_memory().unwrap();
        assert!(owed(&engine.db, 1, None, false).unwrap().is_empty());
        assert_eq!(
            owed(&engine.db, 1, Some(FfiSourceKind::AppleHealth), false).unwrap(),
            [FfiSourceKind::AppleHealth]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn sources_other_than_health_platforms_owe_and_accept_nothing() {
        let engine = PersistentEngine::in_memory().unwrap();
        connect(&engine, FfiSourceKind::Garmin);
        accept(&engine.db, FfiSourceKind::Garmin).unwrap();
        assert!(!accepted(&engine.db, FfiSourceKind::Garmin).unwrap());
        assert!(owed(&engine.db, 1, None, false).unwrap().is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_accepted_state_travels_in_a_record_backup() {
        assert!(is_record_setting(&key_of(FfiSourceKind::HealthConnect)));
        assert!(is_record_setting(&key_of(FfiSourceKind::AppleHealth)));
    }
}
