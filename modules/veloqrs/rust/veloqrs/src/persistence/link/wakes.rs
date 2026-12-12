//! What the phone has registered with the link relay for each link's wake.
//!
//! One row per registration, written by `remote::wake_registry` alone. A row
//! is written before its registration is sent, with no token digest, and the
//! digest is set once the relay has answered, so a registration whose answer
//! was lost is sent again and is still removed if its link goes. A row stays
//! after its link is unlinked, lapses or is wiped, until the relay has been
//! told to remove it.

use rusqlite::{Connection, Result as SqlResult, params};

/// One registration as the phone last sent it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Held {
    pub id: String,
    pub key: [u8; 32],
    /// Digest of the push token and platform the relay holds, none while a
    /// registration is on its way or its answer was not a success.
    pub token_digest: Option<[u8; 32]>,
    /// Unix seconds the registration was sent to expire at.
    pub expires_at: i64,
}

fn bytes32(bytes: Vec<u8>) -> Option<[u8; 32]> {
    bytes.try_into().ok()
}

/// Every registration held, in id order. A row whose key is not 32 bytes can
/// be neither renewed nor removed, so it is not listed.
pub fn held(conn: &Connection) -> SqlResult<Vec<Held>> {
    let rows = conn
        .prepare_cached(
            "SELECT id, wake_key, token_digest, expires_at FROM link_wakes ORDER BY id",
        )?
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Vec<u8>>(1)?,
                row.get::<_, Option<Vec<u8>>>(2)?,
                row.get::<_, i64>(3)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, key, digest, expires_at)| {
            Some(Held {
                id,
                key: bytes32(key)?,
                token_digest: digest.and_then(bytes32),
                expires_at,
            })
        })
        .collect())
}

/// Record that a registration is about to be sent: the relay may hold it from
/// now on, so the row exists to remove it, and its digest is cleared until
/// the relay answers.
pub fn sending(conn: &Connection, id: &str, key: &[u8; 32], expires_at: i64) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT INTO link_wakes (id, wake_key, token_digest, expires_at)
         VALUES (?1, ?2, NULL, ?3)
         ON CONFLICT(id) DO UPDATE SET
             wake_key = excluded.wake_key,
             token_digest = NULL,
             expires_at = excluded.expires_at",
    )?
    .execute(params![id, &key[..], expires_at])?;
    Ok(())
}

/// Record that the relay accepted a registration with the token whose digest
/// is `token_digest`.
pub fn sent(conn: &Connection, id: &str, token_digest: &[u8; 32]) -> SqlResult<()> {
    conn.prepare_cached("UPDATE link_wakes SET token_digest = ?2 WHERE id = ?1")?
        .execute(params![id, &token_digest[..]])?;
    Ok(())
}

/// Forget a registration the relay no longer holds.
pub fn removed(conn: &Connection, id: &str) -> SqlResult<()> {
    conn.prepare_cached("DELETE FROM link_wakes WHERE id = ?1")?
        .execute([id])?;
    Ok(())
}
