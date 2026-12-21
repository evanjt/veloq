//! Which scopes beside the metadata this install's backups carry.
//!
//! The athlete picks activity data and wellness, each on or off. Metadata is in
//! every backup and is not a choice. The choice is this install's own: the
//! keys start with `__`, so no record backup carries them and no restore
//! changes what this phone sends where.

use rusqlite::Connection;

use crate::persistence::tables::BackupScope;

/// Whether activity data (the ride packs) is on, as `1` or `0`.
pub const ACTIVITY_SCOPE_KEY: &str = "__backup_scope_activity";
/// Whether the wellness object is on, as `1` or `0`.
pub const WELLNESS_SCOPE_KEY: &str = "__backup_scope_wellness";

/// What a scope is when the athlete has not chosen. Android starts with both
/// on, iOS with both off. An install that has already sent packs keeps sending
/// them, so an upgrade does not stop what it sent.
fn default_on(scope: BackupScope, ios: bool, has_sent_packs: bool) -> bool {
    match scope {
        BackupScope::Metadata => true,
        BackupScope::Activity => !ios || has_sent_packs,
        BackupScope::Wellness => !ios,
    }
}

fn key_of(scope: BackupScope) -> Option<&'static str> {
    match scope {
        BackupScope::Metadata => None,
        BackupScope::Activity => Some(ACTIVITY_SCOPE_KEY),
        BackupScope::Wellness => Some(WELLNESS_SCOPE_KEY),
    }
}

/// Whether a carrier has already taken a ride pack from this library.
fn has_sent_packs(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM pack_carried)", [], |row| {
        row.get(0)
    })
}

/// The scopes a backup carries, metadata first, in the order a backup writes
/// them. `ios` picks the defaults for a choice that was never made.
pub fn chosen_scopes(conn: &Connection, ios: bool) -> rusqlite::Result<Vec<BackupScope>> {
    let sent = has_sent_packs(conn)?;
    let mut chosen = Vec::new();
    for scope in BackupScope::ALL {
        let on = match key_of(scope) {
            None => true,
            Some(key) => match crate::persistence::settings::setting_from(conn, key)?.as_deref() {
                Some("1") => true,
                Some("0") => false,
                _ => default_on(scope, ios, sent),
            },
        };
        if on {
            chosen.push(scope);
        }
    }
    Ok(chosen)
}

/// Store the athlete's choice for one scope. Metadata is always on and has no
/// key, so a choice for it writes nothing.
pub fn set_scope(conn: &Connection, scope: BackupScope, on: bool) -> rusqlite::Result<()> {
    let Some(key) = key_of(scope) else {
        return Ok(());
    };
    crate::persistence::settings::set_settings_on(
        conn,
        &[(key.to_string(), if on { "1" } else { "0" }.to_string())],
    )
    .map(|_| ())
}
