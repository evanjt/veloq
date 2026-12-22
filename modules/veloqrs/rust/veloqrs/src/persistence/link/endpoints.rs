//! The relay and STUN server the phone's links use.
//!
//! The phone has one setting, two optional addresses that replace Veloq's own
//! for every link that names none. A link made from an invitation that named
//! its own keeps those on its row, so its reconnect room is on the relay its
//! pairing used and a later change of the phone's setting does not strand it.
//! An address is checked once, by [`Endpoints::checked`], before it is stored.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use veloq_link::endpoints::Endpoints;

use crate::persistence::settings::setting_from;

const RELAY_KEY: &str = "link-relay";
const STUN_KEY: &str = "link-stun";
const HELPER_SERVER_KEY: &str = "link-helper-server";

/// What a link meets its client at: its own addresses where it has them, the
/// phone's setting for the rest, Veloq's own for what neither names.
pub fn effective(own: &Endpoints, phone: &Endpoints) -> Endpoints {
    Endpoints {
        relay: own.relay.clone().or_else(|| phone.relay.clone()),
        stun: own.stun.clone().or_else(|| phone.stun.clone()),
    }
}

/// The phone's setting. A stored address that no longer passes the check is
/// read as unset rather than joined.
pub fn phone(conn: &Connection) -> SqlResult<Endpoints> {
    let relay = setting_from(conn, RELAY_KEY)?;
    let stun = setting_from(conn, STUN_KEY)?;
    Ok(Endpoints::checked(relay.as_deref(), stun.as_deref()).unwrap_or_default())
}

/// Store the phone's setting. A blank address clears it.
pub fn set_phone(conn: &Connection, endpoints: &Endpoints) -> SqlResult<()> {
    for (key, value) in [(RELAY_KEY, &endpoints.relay), (STUN_KEY, &endpoints.stun)] {
        match value {
            Some(value) => {
                conn.execute(
                    "INSERT INTO settings (key, value, updated_at)
                     VALUES (?1, ?2, strftime('%s', 'now'))
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value,
                         updated_at = excluded.updated_at",
                    params![key, value],
                )?;
            }
            None => {
                conn.execute("DELETE FROM settings WHERE key = ?1", params![key])?;
            }
        }
    }
    Ok(())
}

/// Whether the phone waits in relay rooms. On unless the athlete turned it off.
pub fn helper_server(conn: &Connection) -> SqlResult<bool> {
    Ok(setting_from(conn, HELPER_SERVER_KEY)?.as_deref() != Some("off"))
}

/// Store whether the phone waits in relay rooms.
pub fn set_helper_server(conn: &Connection, on: bool) -> SqlResult<()> {
    if on {
        conn.execute(
            "DELETE FROM settings WHERE key = ?1",
            params![HELPER_SERVER_KEY],
        )?;
    } else {
        conn.execute(
            "INSERT INTO settings (key, value, updated_at)
             VALUES (?1, 'off', strftime('%s', 'now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value,
                 updated_at = excluded.updated_at",
            params![HELPER_SERVER_KEY],
        )?;
    }
    Ok(())
}

/// The addresses the link pinned by `fingerprint` was made at.
pub fn of_link(conn: &Connection, fingerprint: &str) -> SqlResult<Endpoints> {
    let stored = conn
        .prepare_cached("SELECT relay, stun FROM linked_devices WHERE fingerprint = ?1")?
        .query_row(params![fingerprint], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
            ))
        })
        .optional()?;
    let (relay, stun) = stored.unwrap_or_default();
    Ok(Endpoints::checked(relay.as_deref(), stun.as_deref()).unwrap_or_default())
}

/// Keep `endpoints` on the link pinned by `fingerprint`.
pub fn set_of_link(conn: &Connection, fingerprint: &str, endpoints: &Endpoints) -> SqlResult<()> {
    conn.prepare_cached("UPDATE linked_devices SET relay = ?2, stun = ?3 WHERE fingerprint = ?1")?
        .execute(params![fingerprint, endpoints.relay, endpoints.stun])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::linked_devices;

    const RELAY: &str = "wss://relay.example.org/link/";
    const OTHER: &str = "wss://other.example.net/rooms/";

    struct Library {
        _dir: tempfile::TempDir,
        engine: crate::persistence::PersistentEngine,
    }

    impl std::ops::Deref for Library {
        type Target = Connection;
        fn deref(&self) -> &Connection {
            &self.engine.db
        }
    }

    fn library() -> Library {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let engine = crate::persistence::PersistentEngine::new(path.to_str().unwrap()).unwrap();
        Library { _dir: dir, engine }
    }

    fn endpoints(relay: Option<&str>, stun: Option<&str>) -> Endpoints {
        Endpoints::checked(relay, stun).unwrap()
    }

    #[test]
    fn an_unset_phone_follows_the_default_addresses() {
        let conn = library();
        assert!(phone(&conn).unwrap().is_default());
    }

    #[test]
    fn the_phone_setting_is_kept_and_cleared_by_blanks() {
        let conn = library();
        let set = endpoints(Some(RELAY), Some("203.0.113.9:3478"));
        set_phone(&conn, &set).unwrap();
        assert_eq!(phone(&conn).unwrap(), set);
        set_phone(&conn, &endpoints(Some("  "), None)).unwrap();
        assert!(phone(&conn).unwrap().is_default());
    }

    #[test]
    fn a_stored_address_that_fails_the_check_reads_as_unset() {
        let conn = library();
        conn.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES ('link-relay', 'https://x/', 0)",
            [],
        )
        .unwrap();
        assert!(phone(&conn).unwrap().is_default());
    }

    #[test]
    fn a_link_keeps_the_addresses_its_pairing_used_beside_the_phone_setting() {
        let conn = library();
        set_phone(&conn, &endpoints(Some(RELAY), None)).unwrap();
        linked_devices::add(&conn, "client", "AA:BB", Some(&[1u8; 32]), 100).unwrap();
        assert!(of_link(&conn, "AA:BB").unwrap().is_default());
        set_of_link(&conn, "AA:BB", &endpoints(Some(OTHER), None)).unwrap();
        let own = of_link(&conn, "AA:BB").unwrap();
        let used = effective(&own, &phone(&conn).unwrap());
        assert_eq!(used.relay.as_deref(), Some(OTHER));
        assert_eq!(
            effective(&Endpoints::default(), &phone(&conn).unwrap())
                .relay
                .as_deref(),
            Some(RELAY)
        );
    }

    #[test]
    fn an_unknown_link_has_no_addresses_of_its_own() {
        assert!(of_link(&library(), "ZZ").unwrap().is_default());
    }
}
