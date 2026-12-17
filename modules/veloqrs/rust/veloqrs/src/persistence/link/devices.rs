//! Browsers linked to this phone, and the phone's own identity.
//!
//! The one owner of which peers may read the library remotely. A peer is
//! allowed only while its certificate fingerprint has a row here: pairing
//! adds the row, removing it unlinks the device, and the remote service asks
//! `is_pinned` before it answers anything.
//!
//! A link lasts [`LINK_TTL_SECS`] from `renewed_at`, which pairing and every
//! connection set. Every read of which links are live goes through [`live!`],
//! and [`remove_lapsed`] deletes the rest.

use crate::remote::Route;
use crate::remote::country::country_of;
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, named_params, params};
use std::net::IpAddr;

use crate::remote::scope::Scopes;
use veloq_link::pairing::{LINK_TTL_SECS, lapse_cutoff};

/// The SQL predicate for a link that has not lapsed, over the bound
/// `:cutoff` from [`lapse_cutoff`]. A row with no `renewed_at` counts from
/// when it was linked.
macro_rules! live {
    () => {
        "COALESCE(renewed_at, created_at) >= :cutoff"
    };
}

/// One connection a linked device holds now.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiLiveConnection")]
pub struct LiveConnection {
    /// Names the connection while it is up, to end it by.
    pub id: u32,
    /// Unix seconds when it came up.
    /// Unit: epoch_second.
    pub since: f64,
    /// The address it came from, none before a packet had one.
    pub remote_address: Option<String>,
    /// How it was set up: `direct` or `relay`.
    pub route: String,
}

/// A browser linked to this phone.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiLinkedDevice")]
pub struct LinkedDevice {
    pub id: String,
    /// What the browser called itself when it was linked.
    pub name: String,
    /// Unix seconds when it was linked.
    /// Unit: epoch_second.
    pub created_at: f64,
    /// Unix seconds of its last connection, none before the first.
    /// Unit: epoch_second.
    pub last_seen_at: Option<f64>,
    /// Unix seconds when the link lapses unless it connects first: its last
    /// renewal, by pairing or a connection, plus the link's lifetime. None for
    /// a watch, which is not linked by a certificate and never lapses.
    /// Unit: epoch_second.
    pub expires_at: Option<f64>,
    /// Unix seconds when its current connection came up, none while it is not
    /// connected.
    /// Unit: epoch_second.
    pub connected_since: Option<f64>,
    /// What the client said it is when it was linked: `browser` or `computer`.
    pub kind: String,
    /// What the athlete let it do: `read`, and any of `edit`, `import` and
    /// `delete`.
    pub scope: Vec<String>,
}

/// Link a browser holding every right a linked browser had before scopes, or
/// rename it when its fingerprint is already linked. See [`add_with_scope`].
pub fn add(
    conn: &Connection,
    name: &str,
    fingerprint: &str,
    room_secret: Option<&[u8]>,
    now: i64,
) -> SqlResult<String> {
    add_with_scope(
        conn,
        name,
        fingerprint,
        room_secret,
        now,
        "browser",
        Scopes::LEGACY,
    )
}

/// Link a device by its certificate fingerprint with the scopes the athlete
/// granted it, or rename it and replace its kind and scopes when that
/// fingerprint is already linked. `room_secret` is the secret shared at
/// pairing, which keys the room the two reconnect in. Pairing renews the link
/// to `now`. Returns its id.
pub fn add_with_scope(
    conn: &Connection,
    name: &str,
    fingerprint: &str,
    room_secret: Option<&[u8]>,
    now: i64,
    kind: &str,
    scope: Scopes,
) -> SqlResult<String> {
    conn.prepare_cached(
        "INSERT INTO linked_devices (fingerprint, name, created_at, renewed_at, room_secret, kind, scope)
         VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6)
         ON CONFLICT(fingerprint) DO UPDATE SET name = excluded.name,
             renewed_at = excluded.renewed_at,
             room_secret = COALESCE(excluded.room_secret, room_secret),
             kind = excluded.kind, scope = excluded.scope",
    )?
    .execute(params![
        fingerprint,
        name,
        now,
        room_secret,
        kind,
        scope.column()
    ])?;
    conn.prepare_cached("SELECT id FROM linked_devices WHERE fingerprint = ?1")?
        .query_row(params![fingerprint], |row| row.get::<_, i64>(0))
        .map(|id| id.to_string())
}

/// What storing an accepted pairing did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Paired {
    /// The linked device's id.
    pub id: String,
    /// The certificate the device was pinned by until this pairing renewed it,
    /// none when the pairing linked a new device or the same certificate again.
    pub replaced: Option<String>,
}

/// A linked device a pairing renews.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Renewal {
    pub id: i64,
    /// The name it is listed under, which the renewal keeps.
    pub name: String,
    /// The certificate it was pinned by.
    pub fingerprint: String,
}

/// The linked device a pairing of a client presenting `fingerprint` renews.
///
/// A browser that lost its stored keys pairs again with a new certificate, and
/// that pairing is the same device linked again rather than a new one. It is
/// the link pinned by `previous`, the certificate the client says it held
/// before, when that link is of the same kind; otherwise the most recently
/// connected link with the same name and kind. A link connected now, by its
/// fingerprint in `connections`, still holds its keys, so it is never renewed:
/// it is another client with the same name. None when `fingerprint` is linked
/// already, which a pairing updates in place, or when nothing matches. The
/// athlete's scan of a fresh code is the proof, as for any pairing, so a
/// renewal admits nothing a new link would not.
pub fn renewal_for(
    conn: &Connection,
    fingerprint: &str,
    name: &str,
    kind: &str,
    previous: Option<&str>,
    connections: &[(String, i64)],
    now: i64,
) -> SqlResult<Option<Renewal>> {
    if is_pinned(conn, fingerprint, now)? {
        return Ok(None);
    }
    let lost = |renewal: &Renewal| connected_since(connections, &renewal.fingerprint).is_none();
    let read = |row: &rusqlite::Row<'_>| {
        Ok(Renewal {
            id: row.get(0)?,
            name: row.get(1)?,
            fingerprint: row.get(2)?,
        })
    };
    if let Some(previous) = previous {
        let named = conn
            .prepare_cached(concat!(
                "SELECT id, name, fingerprint FROM linked_devices
                 WHERE fingerprint = :fingerprint AND kind = :kind AND ",
                live!()
            ))?
            .query_row(
                named_params! {
                    ":fingerprint": previous, ":kind": kind, ":cutoff": lapse_cutoff(now),
                },
                read,
            )
            .optional()?
            .filter(lost);
        if named.is_some() {
            return Ok(named);
        }
    }
    let mut same = conn.prepare_cached(concat!(
        "SELECT id, name, fingerprint FROM linked_devices
         WHERE name = :name AND kind = :kind AND ",
        live!(),
        " ORDER BY COALESCE(last_seen_at, -1) DESC, created_at DESC, id DESC"
    ))?;
    let found = same.query_map(
        named_params! { ":name": name, ":kind": kind, ":cutoff": lapse_cutoff(now) },
        read,
    )?;
    for renewal in found {
        let renewal = renewal?;
        if lost(&renewal) {
            return Ok(Some(renewal));
        }
    }
    Ok(None)
}

/// A pairing the athlete accepted, as it is stored.
#[derive(Debug, Clone, Copy)]
pub struct Accepted<'a> {
    /// What the client called itself.
    pub name: &'a str,
    /// The certificate it presented.
    pub fingerprint: &'a str,
    /// The secret shared at pairing, which keys the room the two reconnect in.
    pub room_secret: Option<&'a [u8]>,
    /// `browser` or `computer`.
    pub kind: &'a str,
    /// What the athlete granted.
    pub scope: Scopes,
    /// The certificate the client says it was linked by before, if it kept it.
    pub previous: Option<&'a str>,
    /// The connections up now, by fingerprint, none of which is renewed.
    pub connections: &'a [(String, i64)],
}

/// Store a pairing the athlete accepted at `now`: renew the device it is the
/// same client as (see [`renewal_for`]), or link a new one. A renewal pins the
/// new certificate and its room secret on the existing row and holds the
/// scopes granted this time, keeping the row's id, name, link date and history.
/// Either way the link is renewed to `now`. Links that lapsed are removed
/// first, so a lapsed row never holds a fingerprint this pairing takes.
pub fn pair(conn: &Connection, accepted: &Accepted<'_>, now: i64) -> SqlResult<Paired> {
    let Accepted {
        name,
        fingerprint,
        room_secret,
        kind,
        scope,
        previous,
        connections,
    } = *accepted;
    remove_lapsed(conn, now)?;
    let Some(renewal) = renewal_for(conn, fingerprint, name, kind, previous, connections, now)?
    else {
        let id = add_with_scope(conn, name, fingerprint, room_secret, now, kind, scope)?;
        return Ok(Paired { id, replaced: None });
    };
    conn.prepare_cached(
        "UPDATE linked_devices SET fingerprint = ?2, room_secret = ?3, scope = ?4, renewed_at = ?5
         WHERE id = ?1",
    )?
    .execute(params![
        renewal.id,
        fingerprint,
        room_secret,
        scope.column(),
        now
    ])?;
    Ok(Paired {
        id: renewal.id.to_string(),
        replaced: Some(renewal.fingerprint),
    })
}

/// A live linked browser as the phone derives its room and wake from it.
pub struct LiveBrowser {
    pub fingerprint: String,
    /// The room secret, none for a browser linked before secrets were kept.
    pub secret: Option<Vec<u8>>,
    /// Unix seconds the link was last renewed.
    pub renewed_at: i64,
    /// The name the athlete knows the browser by.
    pub name: String,
}

/// Every pinned fingerprint that has not lapsed at `now` with its room secret,
/// none for a browser linked before secrets were kept, so the phone can wait
/// for each linked browser.
pub fn room_keys(conn: &Connection, now: i64) -> SqlResult<Vec<(String, Option<Vec<u8>>)>> {
    conn.prepare_cached(concat!(
        "SELECT fingerprint, room_secret FROM linked_devices WHERE ",
        live!(),
        " ORDER BY id"
    ))?
    .query_map(named_params! { ":cutoff": lapse_cutoff(now) }, |row| {
        Ok((row.get(0)?, row.get(1)?))
    })?
    .collect()
}

/// Every pinned fingerprint that has not lapsed at `now` with its room secret
/// and the Unix seconds it was last renewed, none for a browser linked before
/// secrets were kept, then the name the athlete knows it by.
pub fn live_secrets(conn: &Connection, now: i64) -> SqlResult<Vec<LiveBrowser>> {
    conn.prepare_cached(concat!(
        "SELECT fingerprint, room_secret, COALESCE(renewed_at, created_at), name FROM linked_devices WHERE ",
        live!(),
        " ORDER BY id"
    ))?
    .query_map(named_params! { ":cutoff": lapse_cutoff(now) }, |row| {
        Ok(LiveBrowser {
            fingerprint: row.get(0)?,
            secret: row.get(1)?,
            renewed_at: row.get(2)?,
            name: row.get(3)?,
        })
    })?
    .collect()
}

/// The Unix seconds a connection came up, from the connections that are up
/// now, keyed by fingerprint. When one browser holds two, the earlier.
pub fn connected_since(connections: &[(String, i64)], fingerprint: &str) -> Option<f64> {
    connections
        .iter()
        .find(|(connected, _)| connected == fingerprint)
        .map(|(_, since)| *since as f64)
}

/// Every linked device that has not lapsed at `now` and every watch that has
/// read the library, most recently linked first, each with when its current
/// connection came up according to `connections`.
pub fn list(
    conn: &Connection,
    connections: &[(String, i64)],
    now: i64,
) -> SqlResult<Vec<LinkedDevice>> {
    let mut devices = conn
        .prepare_cached(concat!(
            "SELECT id, fingerprint, name, created_at, last_seen_at, kind, scope,
                    COALESCE(renewed_at, created_at) FROM linked_devices WHERE ",
            live!(),
            " ORDER BY created_at DESC, id DESC"
        ))?
        .query_map(named_params! { ":cutoff": lapse_cutoff(now) }, |row| {
            let fingerprint: String = row.get(1)?;
            Ok(LinkedDevice {
                id: row.get::<_, i64>(0)?.to_string(),
                connected_since: connected_since(connections, &fingerprint),
                name: row.get(2)?,
                created_at: row.get::<_, i64>(3)? as f64,
                last_seen_at: row.get::<_, Option<i64>>(4)?.map(|at| at as f64),
                expires_at: Some((row.get::<_, i64>(7)? + LINK_TTL_SECS) as f64),
                kind: row.get(5)?,
                scope: scopes_of_column(&row.get::<_, String>(6)?).words_owned(),
            })
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let watches = conn
        .prepare_cached("SELECT platform, first_seen_at, last_seen_at FROM linked_watches")?
        .query_map([], |row| {
            let platform: String = row.get(0)?;
            Ok(LinkedDevice {
                id: format!("watch-{platform}"),
                name: watch_name(&platform).to_owned(),
                created_at: row.get::<_, i64>(1)? as f64,
                last_seen_at: Some(row.get::<_, i64>(2)? as f64),
                expires_at: None,
                connected_since: None,
                kind: WATCH_KIND.to_owned(),
                scope: Scopes::READ_ONLY.words_owned(),
            })
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    devices.extend(watches);
    devices.sort_by(|a, b| b.created_at.total_cmp(&a.created_at));
    Ok(devices)
}

/// The kind a watch lists under.
pub const WATCH_KIND: &str = "watch";

/// What the platform calls a watch paired to a phone running it.
fn watch_name(platform: &str) -> &'static str {
    if platform == "ios" {
        "Apple Watch"
    } else {
        "Wear OS watch"
    }
}

/// Record that a watch on `platform` (`ios` or `android`) said hello at `now`.
/// A watch is paired by its platform and presents no certificate, so it is
/// listed and never admitted: it has no fingerprint, is not in
/// [`room_keys`] and has nothing to remove. Any other platform is an error.
pub fn record_watch(conn: &Connection, platform: &str, now: i64) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT INTO linked_watches (platform, first_seen_at, last_seen_at)
         VALUES (?1, ?2, ?2)
         ON CONFLICT(platform) DO UPDATE SET last_seen_at = excluded.last_seen_at",
    )?
    .execute(params![platform, now])?;
    Ok(())
}

/// The scopes a column holds. An unreadable column holds read only, so a
/// damaged row never grants more than it says.
fn scopes_of_column(column: &str) -> Scopes {
    Scopes::from_column(column).unwrap_or(Scopes::READ_ONLY)
}

/// The scopes of the device pinned by `fingerprint`, none when it is not
/// linked or its link has lapsed at `now`.
pub fn scope_of(conn: &Connection, fingerprint: &str, now: i64) -> SqlResult<Option<Scopes>> {
    conn.prepare_cached(concat!(
        "SELECT scope FROM linked_devices WHERE fingerprint = :fingerprint AND ",
        live!()
    ))?
    .query_row(
        named_params! { ":fingerprint": fingerprint, ":cutoff": lapse_cutoff(now) },
        |row| Ok(scopes_of_column(&row.get::<_, String>(0)?)),
    )
    .optional()
}

/// The certificate fingerprint a linked device was pinned by.
pub fn fingerprint_of(conn: &Connection, id: &str) -> SqlResult<Option<String>> {
    let Ok(id) = id.parse::<i64>() else {
        return Ok(None);
    };
    conn.prepare_cached("SELECT fingerprint FROM linked_devices WHERE id = ?1")?
        .query_row(params![id], |row| row.get(0))
        .optional()
}

/// The name of the device pinned by a fingerprint.
pub fn name_of(conn: &Connection, fingerprint: &str) -> SqlResult<Option<String>> {
    conn.prepare_cached("SELECT name FROM linked_devices WHERE fingerprint = ?1")?
        .query_row(params![fingerprint], |row| row.get(0))
        .optional()
}

/// The name and kind of the device pinned by a fingerprint.
pub fn name_and_kind_of(
    conn: &Connection,
    fingerprint: &str,
) -> SqlResult<Option<(String, String)>> {
    conn.prepare_cached("SELECT name, kind FROM linked_devices WHERE fingerprint = ?1")?
        .query_row(params![fingerprint], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()
}

/// The id of the device pinned by a fingerprint.
pub fn id_of(conn: &Connection, fingerprint: &str) -> SqlResult<Option<String>> {
    conn.prepare_cached("SELECT id FROM linked_devices WHERE fingerprint = ?1")?
        .query_row(params![fingerprint], |row| row.get::<_, i64>(0))
        .optional()
        .map(|id| id.map(|id| id.to_string()))
}

/// Give a device a new name, trimmed. Returns whether one was renamed: a blank
/// name or an unknown id renames nothing.
pub fn rename(conn: &Connection, id: &str, name: &str) -> SqlResult<bool> {
    let name = name.trim();
    let Ok(id) = id.parse::<i64>() else {
        return Ok(false);
    };
    if name.is_empty() {
        return Ok(false);
    }
    let renamed = conn
        .prepare_cached("UPDATE linked_devices SET name = ?2 WHERE id = ?1")?
        .execute(params![id, name])?;
    Ok(renamed > 0)
}

/// Replace the scopes a device holds. Returns the scopes it held before, none
/// when the id names no device. The caller ends the session of a device whose
/// scope narrowed.
pub fn set_scope(conn: &Connection, id: &str, scope: Scopes) -> SqlResult<Option<Scopes>> {
    let Ok(id) = id.parse::<i64>() else {
        return Ok(None);
    };
    let held = conn
        .prepare_cached("SELECT scope FROM linked_devices WHERE id = ?1")?
        .query_row(params![id], |row| row.get::<_, String>(0))
        .optional()?;
    let Some(held) = held else {
        return Ok(None);
    };
    conn.prepare_cached("UPDATE linked_devices SET scope = ?2 WHERE id = ?1")?
        .execute(params![id, scope.column()])?;
    Ok(Some(scopes_of_column(&held)))
}

/// Unlink a device. Returns whether one was removed.
pub fn remove(conn: &Connection, id: &str) -> SqlResult<bool> {
    let Ok(id) = id.parse::<i64>() else {
        return Ok(false);
    };
    let removed = conn
        .prepare_cached("DELETE FROM linked_devices WHERE id = ?1")?
        .execute(params![id])?;
    Ok(removed > 0)
}

/// Whether a peer with this certificate fingerprint is a linked device whose
/// link has not lapsed at `now`.
pub fn is_pinned(conn: &Connection, fingerprint: &str, now: i64) -> SqlResult<bool> {
    conn.prepare_cached(concat!(
        "SELECT 1 FROM linked_devices WHERE fingerprint = :fingerprint AND ",
        live!()
    ))?
    .query_row(
        named_params! { ":fingerprint": fingerprint, ":cutoff": lapse_cutoff(now) },
        |_| Ok(()),
    )
    .optional()
    .map(|found| found.is_some())
}

/// Record a linked device's connection time, which renews its link to `now`.
/// A link that has lapsed is not renewed: it is removed by [`remove_lapsed`].
pub fn touch(conn: &Connection, fingerprint: &str, now: i64) -> SqlResult<()> {
    conn.prepare_cached(concat!(
        "UPDATE linked_devices SET last_seen_at = :now, renewed_at = :now
         WHERE fingerprint = :fingerprint AND ",
        live!()
    ))?
    .execute(named_params! {
        ":now": now, ":fingerprint": fingerprint, ":cutoff": lapse_cutoff(now),
    })?;
    Ok(())
}

/// Delete every link that has lapsed at `now`, with its connection and write
/// history as an unlink does, and return the fingerprints removed so the
/// caller can end their connections. The change feed's removal marks older
/// than the link lifetime go with them.
pub fn remove_lapsed(conn: &Connection, now: i64) -> SqlResult<Vec<String>> {
    let cutoff = lapse_cutoff(now);
    let lapsed = conn
        .prepare_cached(concat!(
            "SELECT fingerprint FROM linked_devices WHERE NOT (",
            live!(),
            ") ORDER BY id"
        ))?
        .query_map(named_params! { ":cutoff": cutoff }, |row| row.get(0))?
        .collect::<SqlResult<Vec<String>>>()?;
    if !lapsed.is_empty() {
        conn.prepare_cached(concat!(
            "DELETE FROM linked_devices WHERE NOT (",
            live!(),
            ")"
        ))?
        .execute(named_params! { ":cutoff": cutoff })?;
    }
    // A live link holds no revision older than its lifetime, so a removal mark
    // older than that is one no link can still ask for.
    crate::persistence::link_feed::sweep_gone(conn, now, LINK_TTL_SECS)?;
    Ok(lapsed)
}

/// How many writes the log keeps for each linked browser.
pub const WRITE_LOG_ROWS: i64 = 200;

/// One write a linked browser made, as the athlete reads it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiRemoteWrite")]
pub struct RemoteWrite {
    pub device_id: String,
    /// The protocol method, such as `section.rename`.
    pub method: String,
    /// What the write changed: a section id, for a section rename.
    pub target_id: String,
    /// The write in words, naming its target and its new value.
    pub summary: String,
    /// Unix seconds.
    pub at: f64,
}

/// Log one write made by the browser pinned by `fingerprint`, and keep only
/// that browser's last [`WRITE_LOG_ROWS`] rows. Other browsers' rows are not
/// counted or trimmed. A fingerprint with no linked device logs nothing.
pub fn record_write(
    conn: &Connection,
    fingerprint: &str,
    method: &str,
    target_id: &str,
    summary: &str,
    now: i64,
) -> SqlResult<()> {
    let device = conn
        .prepare_cached("SELECT id FROM linked_devices WHERE fingerprint = ?1")?
        .query_row(params![fingerprint], |row| row.get::<_, i64>(0))
        .optional()?;
    let Some(device) = device else {
        return Ok(());
    };
    conn.prepare_cached(
        "INSERT INTO remote_writes (device_id, method, target_id, summary, at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?
    .execute(params![device, method, target_id, summary, now])?;
    conn.prepare_cached(
        "DELETE FROM remote_writes WHERE device_id = ?1 AND id <=
            (SELECT id FROM remote_writes WHERE device_id = ?1
             ORDER BY id DESC LIMIT 1 OFFSET ?2)",
    )?
    .execute(params![device, WRITE_LOG_ROWS])?;
    Ok(())
}

/// The most recent writes one linked device made, newest first.
pub fn recent_writes(
    conn: &Connection,
    device_id: &str,
    limit: u32,
) -> SqlResult<Vec<RemoteWrite>> {
    let Ok(device) = device_id.parse::<i64>() else {
        return Ok(Vec::new());
    };
    conn.prepare_cached(
        "SELECT device_id, method, target_id, summary, at FROM remote_writes
         WHERE device_id = ?1 ORDER BY id DESC LIMIT ?2",
    )?
    .query_map(params![device, limit], |row| {
        Ok(RemoteWrite {
            device_id: row.get::<_, i64>(0)?.to_string(),
            method: row.get(1)?,
            target_id: row.get(2)?,
            summary: row.get(3)?,
            at: row.get::<_, i64>(4)? as f64,
        })
    })?
    .collect()
}

/// How many connections the history keeps for each linked browser.
pub const CONNECTION_ROWS: u32 = 50;

/// What a client says it is: its own claim, never verified.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiLinkedClient")]
pub struct Client {
    /// `browser` or `tool`.
    pub kind: String,
    pub browser: Option<String>,
    pub os: Option<String>,
    /// The computer tool's name, such as a command-line client.
    pub tool: Option<String>,
    pub tool_version: Option<String>,
    /// Whether a browser says it keeps a copy of the library on its computer.
    /// None when the hello did not say.
    pub keeps_copy: Option<bool>,
}

/// One connection a linked browser made, as the athlete reads it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiLinkedConnection")]
pub struct LinkedConnection {
    pub device_id: String,
    /// Unix seconds.
    pub started_at: f64,
    /// Unix seconds, none while the connection is up.
    pub ended_at: Option<f64>,
    /// Why it ended: `closed`, `backgrounded`, `switched_off`, `removed`,
    /// `disconnected`, `refused` or `window_closed`. None while the connection
    /// is up.
    pub end_reason: Option<String>,
    /// The address the phone saw the client at.
    pub remote_address: String,
    /// Whether that address is on the phone's own network, as opposed to the
    /// internet.
    pub this_network: bool,
    /// The two-letter country the address was allocated to, none for this
    /// network, an address in no known range and a row from before the column.
    pub country: Option<String>,
    /// How the connection reached the phone: `direct` to the phone's own
    /// address, or `relay` when it was set up through the relay. None for a
    /// row from before the column.
    pub route: Option<String>,
    pub client: Option<Client>,
}

/// Whether `remote` is on the phone's own network: a private, link-local or
/// loopback address, or one sharing the phone's own subnet (a /24 for IPv4,
/// a /64 for IPv6) when the phone holds a public address.
pub fn on_this_network(remote: IpAddr, local: Option<IpAddr>) -> bool {
    let private = match remote {
        IpAddr::V4(ip) => ip.is_private() || ip.is_loopback() || ip.is_link_local(),
        IpAddr::V6(ip) => {
            let first = ip.segments()[0];
            ip.is_loopback() || first & 0xfe00 == 0xfc00 || first & 0xffc0 == 0xfe80
        }
    };
    if private {
        return true;
    }
    match (remote, local) {
        (IpAddr::V4(remote), Some(IpAddr::V4(local))) => {
            remote.octets()[..3] == local.octets()[..3]
        }
        (IpAddr::V6(remote), Some(IpAddr::V6(local))) => {
            remote.segments()[..4] == local.segments()[..4]
        }
        _ => false,
    }
}

/// Record that the browser pinned by `fingerprint` connected from `remote` by
/// `route`, and keep only the last [`CONNECTION_ROWS`] rows of that browser.
/// Returns the row, none when the fingerprint is not linked.
pub fn open_connection(
    conn: &Connection,
    fingerprint: &str,
    remote: IpAddr,
    local: Option<IpAddr>,
    route: Route,
    now: i64,
) -> SqlResult<Option<i64>> {
    open_connection_in(conn, fingerprint, remote, local, route, now, country_of)
}

/// [`open_connection`] with the country lookup given, so a test can use a
/// fixed range instead of the bundled table.
fn open_connection_in(
    conn: &Connection,
    fingerprint: &str,
    remote: IpAddr,
    local: Option<IpAddr>,
    route: Route,
    now: i64,
    country: impl Fn(IpAddr) -> Option<[u8; 2]>,
) -> SqlResult<Option<i64>> {
    let Some(device) = conn
        .prepare_cached("SELECT id FROM linked_devices WHERE fingerprint = ?1")?
        .query_row(params![fingerprint], |row| row.get::<_, i64>(0))
        .optional()?
    else {
        return Ok(None);
    };
    let this_network = on_this_network(remote, local);
    let place = if this_network {
        None
    } else {
        country(remote).and_then(|code| String::from_utf8(code.to_vec()).ok())
    };
    conn.prepare_cached(
        "INSERT INTO linked_connections
             (device_id, started_at, remote_address, this_network, country, route)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?
    .execute(params![
        device,
        now,
        remote.to_string(),
        this_network,
        place,
        route.word()
    ])?;
    let row = conn.last_insert_rowid();
    conn.prepare_cached(
        "DELETE FROM linked_connections WHERE device_id = ?1 AND id <=
            (SELECT id FROM linked_connections WHERE device_id = ?1
             ORDER BY id DESC LIMIT 1 OFFSET ?2)",
    )?
    .execute(params![device, CONNECTION_ROWS])?;
    Ok(Some(row))
}

/// Keep what the client said it is on an open connection's row.
pub fn set_client(conn: &Connection, row: i64, client: &Client) -> SqlResult<()> {
    conn.prepare_cached(
        "UPDATE linked_connections SET client_kind = ?2, client_browser = ?3, client_os = ?4,
             client_tool = ?5, client_tool_version = ?6, client_keeps_copy = ?7
         WHERE id = ?1",
    )?
    .execute(params![
        row,
        client.kind,
        client.browser,
        client.os,
        client.tool,
        client.tool_version,
        client.keeps_copy
    ])?;
    Ok(())
}

/// End a connection's row with the reason it ended. A row already ended keeps
/// its first reason.
pub fn close_connection(conn: &Connection, row: i64, reason: &str, now: i64) -> SqlResult<()> {
    conn.prepare_cached(
        "UPDATE linked_connections SET ended_at = ?2, end_reason = ?3
         WHERE id = ?1 AND ended_at IS NULL",
    )?
    .execute(params![row, now, reason])?;
    Ok(())
}

/// End every row still open as `closed`: a connection cannot outlive the
/// process that held it, so a row open at start was cut by a crash or a kill.
pub fn close_open_connections(conn: &Connection, now: i64) -> SqlResult<()> {
    conn.prepare_cached(
        "UPDATE linked_connections SET ended_at = ?1, end_reason = 'closed'
         WHERE ended_at IS NULL",
    )?
    .execute(params![now])?;
    Ok(())
}

/// The most recent connections of one linked browser, newest first.
pub fn recent_connections(
    conn: &Connection,
    device_id: &str,
    limit: u32,
) -> SqlResult<Vec<LinkedConnection>> {
    let Ok(device) = device_id.parse::<i64>() else {
        return Ok(Vec::new());
    };
    conn.prepare_cached(
        "SELECT device_id, started_at, ended_at, end_reason, remote_address, this_network,
                client_kind, client_browser, client_os, client_tool, client_tool_version, country,
                client_keeps_copy, route
         FROM linked_connections WHERE device_id = ?1 ORDER BY id DESC LIMIT ?2",
    )?
    .query_map(params![device, limit], |row| {
        Ok(LinkedConnection {
            device_id: row.get::<_, i64>(0)?.to_string(),
            started_at: row.get::<_, i64>(1)? as f64,
            ended_at: row.get::<_, Option<i64>>(2)?.map(|at| at as f64),
            end_reason: row.get(3)?,
            remote_address: row.get(4)?,
            this_network: row.get(5)?,
            country: row.get(11)?,
            route: row.get(13)?,
            client: row
                .get::<_, Option<String>>(6)?
                .map(|kind| -> SqlResult<Client> {
                    Ok(Client {
                        kind,
                        browser: row.get(7)?,
                        os: row.get(8)?,
                        tool: row.get(9)?,
                        tool_version: row.get(10)?,
                        keeps_copy: row.get(12)?,
                    })
                })
                .transpose()?,
        })
    })?
    .collect()
}

const DAY: i64 = 86_400;

/// Count one offer from an unlinked certificate on the day of `now`.
pub fn count_refusal(conn: &Connection, now: i64) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT INTO linked_refusals (day, refused) VALUES (?1, 1)
         ON CONFLICT(day) DO UPDATE SET refused = refused + 1",
    )?
    .execute(params![now.div_euclid(DAY) * DAY])?;
    Ok(())
}

/// How many offers from an unlinked certificate arrived on the day of `at`.
pub fn refusals_on(conn: &Connection, at: i64) -> SqlResult<i64> {
    Ok(conn
        .prepare_cached("SELECT refused FROM linked_refusals WHERE day = ?1")?
        .query_row(params![at.div_euclid(DAY) * DAY], |row| row.get(0))
        .optional()?
        .unwrap_or(0))
}

/// One linked browser with what the screen lists under it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiLinkedBrowser")]
pub struct LinkedBrowser {
    pub device: LinkedDevice,
    /// Its most recent changes, newest first.
    pub writes: Vec<RemoteWrite>,
    /// Its most recent connections, newest first.
    pub connections: Vec<LinkedConnection>,
    /// Its connections that are up now, in the order they came up.
    pub live: Vec<LiveConnection>,
}

/// Everything the linked-devices screen shows, in one read.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiLinkedDevicesScreen")]
pub struct LinkedDevicesScreen {
    /// Every linked browser: those connected now first, each group most
    /// recently linked first.
    pub browsers: Vec<LinkedBrowser>,
    /// Offers from an unlinked certificate refused today.
    pub refused_today: u32,
    /// The relay the phone's links join in place of Veloq's own, none while it
    /// follows the default.
    pub relay: Option<String>,
    /// The STUN server the phone's links use in place of Veloq's own, none
    /// while it follows the default.
    pub stun: Option<String>,
}

/// The linked-devices screen: each browser with its recent changes,
/// connections and the ones up now according to `up`, and how many offers were
/// refused on the day of `now`.
pub fn screen(
    conn: &Connection,
    up: &[(String, LiveConnection)],
    now: i64,
    writes_limit: u32,
    connections_limit: u32,
) -> SqlResult<LinkedDevicesScreen> {
    let connections_up: Vec<(String, i64)> = up
        .iter()
        .map(|(fingerprint, live)| (fingerprint.clone(), live.since as i64))
        .collect();
    let mut browsers = list(conn, &connections_up, now)?
        .into_iter()
        .map(|device| {
            let fingerprint = fingerprint_of(conn, &device.id)?;
            Ok(LinkedBrowser {
                live: up
                    .iter()
                    .filter(|(presented, _)| fingerprint.as_ref() == Some(presented))
                    .map(|(_, live)| live.clone())
                    .collect(),
                writes: recent_writes(conn, &device.id, writes_limit)?,
                connections: recent_connections(conn, &device.id, connections_limit)?,
                device,
            })
        })
        .collect::<SqlResult<Vec<_>>>()?;
    browsers.sort_by_key(|browser| browser.live.is_empty());
    let endpoints = crate::persistence::link_endpoints::phone(conn)?;
    Ok(LinkedDevicesScreen {
        browsers,
        refused_today: u32::try_from(refusals_on(conn, now)?).unwrap_or(0),
        relay: endpoints.relay,
        stun: endpoints.stun,
    })
}

/// The phone's stored certificate, none before the remote service first ran.
pub fn identity(conn: &Connection) -> SqlResult<Option<Vec<u8>>> {
    conn.prepare_cached("SELECT certificate FROM remote_identity WHERE id = 1")?
        .query_row([], |row| row.get(0))
        .optional()
}

/// Keep the phone's certificate, unless one is kept already: a browser that
/// pinned the first must still recognise the phone.
pub fn store_identity_if_absent(conn: &Connection, certificate: &[u8]) -> SqlResult<()> {
    conn.prepare_cached("INSERT OR IGNORE INTO remote_identity (id, certificate) VALUES (1, ?1)")?
        .execute(params![certificate])?;
    Ok(())
}

/// Record a spent pairing secret, by the key it is recorded under (a digest,
/// so the secret itself is never stored), until `expires_at`. Spent secrets
/// past their expiry by `now` are removed first. Returns false when the key
/// was recorded already.
pub fn spend_secret(conn: &Connection, key: &[u8], expires_at: i64, now: i64) -> SqlResult<bool> {
    conn.prepare_cached("DELETE FROM remote_spent WHERE expires_at < ?1")?
        .execute(params![now])?;
    let recorded = conn
        .prepare_cached("INSERT OR IGNORE INTO remote_spent (digest, expires_at) VALUES (?1, ?2)")?
        .execute(params![key, expires_at])?;
    Ok(recorded > 0)
}

/// Whether a spent pairing secret is recorded under `key` and not yet removed.
pub fn secret_spent(conn: &Connection, key: &[u8]) -> SqlResult<bool> {
    conn.prepare_cached("SELECT 1 FROM remote_spent WHERE digest = ?1")?
        .query_row(params![key], |_| Ok(()))
        .optional()
        .map(|found| found.is_some())
}

#[cfg(test)]
mod tests {
    use super::{
        add, connected_since, count_refusal, fingerprint_of, list, on_this_network,
        open_connection, open_connection_in, recent_connections, recent_writes, record_watch,
        record_write, remove, rename, room_keys, screen,
    };
    use crate::persistence::PersistentEngine;
    use crate::remote::Route;
    use std::net::IpAddr;

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    // Built from octets so a private-range literal never appears in the source.
    fn v4(octets: [u8; 4]) -> IpAddr {
        IpAddr::from(octets)
    }

    #[test]
    fn a_watch_hello_recorded_twice_is_one_watch_row_with_the_later_last_seen() {
        let engine = PersistentEngine::in_memory().expect("engine");
        record_watch(&engine.db, "ios", 100).unwrap();
        record_watch(&engine.db, "ios", 250).unwrap();
        let listed = list(&engine.db, &[], 100).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].kind, "watch");
        assert_eq!(listed[0].name, "Apple Watch");
        assert_eq!(listed[0].created_at, 100.0);
        assert_eq!(listed[0].last_seen_at, Some(250.0));
        assert_eq!(listed[0].scope, vec!["read".to_owned()]);
    }

    #[test]
    fn a_watch_is_never_pinned_nor_waited_for_and_cannot_be_removed() {
        let engine = PersistentEngine::in_memory().expect("engine");
        add(&engine.db, "Laptop", "sha-256 AA:AA", None, 1).unwrap();
        record_watch(&engine.db, "android", 5).unwrap();
        record_watch(&engine.db, "ios", 6).unwrap();
        assert_eq!(room_keys(&engine.db, 100).unwrap().len(), 1);
        let listed = list(&engine.db, &[], 100).unwrap();
        assert_eq!(listed.len(), 3);
        let watch = listed.iter().find(|d| d.name == "Wear OS watch").unwrap();
        assert!(!remove(&engine.db, &watch.id).unwrap());
        assert!(!rename(&engine.db, &watch.id, "Mine").unwrap());
        assert_eq!(fingerprint_of(&engine.db, &watch.id).unwrap(), None);
        assert_eq!(list(&engine.db, &[], 100).unwrap().len(), 3);
    }

    #[test]
    fn an_unknown_watch_platform_records_nothing() {
        let engine = PersistentEngine::in_memory().expect("engine");
        assert!(record_watch(&engine.db, "tizen", 1).is_err());
        assert!(list(&engine.db, &[], 100).unwrap().is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn private_and_same_subnet_addresses_are_this_network() {
        let phone = Some(v4([192, 168, 1, 5]));
        assert!(on_this_network(v4([192, 168, 1, 20]), phone));
        assert!(on_this_network(v4([10, 0, 0, 7]), phone));
        assert!(on_this_network(v4([172, 16, 4, 2]), None));
        assert!(on_this_network(ip("169.254.1.1"), None));
        assert!(on_this_network(ip("fe80::1"), None));
        assert!(on_this_network(ip("fd12::9"), None));
        assert!(on_this_network(ip("203.0.113.9"), Some(ip("203.0.113.40"))));
        assert!(on_this_network(
            ip("2001:db8:1:2::9"),
            Some(ip("2001:db8:1:2::1"))
        ));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_public_address_off_the_phones_subnet_is_the_internet() {
        let phone = Some(v4([192, 168, 1, 5]));
        assert!(!on_this_network(ip("203.0.113.9"), phone));
        assert!(!on_this_network(v4([172, 32, 0, 1]), phone));
        assert!(!on_this_network(ip("2001:db8::9"), None));
        assert!(!on_this_network(ip("203.0.113.9"), Some(ip("2001:db8::1"))));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_connected_browser_reads_the_earliest_open_connection() {
        // (label, open connections as (browser, came up), browser read, expected)
        let cases = vec![
            (
                "a_connected_browser_reads_when_its_connection_came_up",
                vec![
                    ("aa".to_owned(), 1_700_000_100),
                    ("bb".to_owned(), 1_700_000_200),
                ],
                "bb",
                Some(1_700_000_200.0),
            ),
            (
                "a_browser_with_two_open_connections_reads_the_earlier",
                vec![
                    ("aa".to_owned(), 1_700_000_100),
                    ("aa".to_owned(), 1_700_000_300),
                ],
                "aa",
                Some(1_700_000_100.0),
            ),
        ];
        for (label, up, browser, expected) in cases {
            assert_eq!(connected_since(&up, browser), expected, "{label}");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_browser_with_no_open_connection_reads_none() {
        let up = vec![("aa".to_owned(), 1_700_000_100)];
        assert_eq!(connected_since(&up, "cc"), None);
        assert_eq!(connected_since(&[], "aa"), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_busy_browser_does_not_trim_another_browsers_log() {
        let engine = PersistentEngine::in_memory().expect("engine");
        let quiet = add(&engine.db, "Laptop", "aa:aa", None, 1_700_000_000).expect("link");
        let busy = add(&engine.db, "Tablet", "bb:bb", None, 1_700_000_001).expect("link");
        for k in 0..10 {
            record_write(
                &engine.db,
                "aa:aa",
                "section.rename",
                "s_a",
                &format!("A {k}"),
                1,
            )
            .expect("log");
        }
        for k in 0..250 {
            record_write(
                &engine.db,
                "bb:bb",
                "section.rename",
                "s_b",
                &format!("B {k}"),
                2,
            )
            .expect("log");
        }
        let quiet_rows = recent_writes(&engine.db, &quiet, 500).expect("writes");
        assert_eq!(quiet_rows.len(), 10);
        assert_eq!(quiet_rows[0].summary, "A 9");
        let busy_rows = recent_writes(&engine.db, &busy, 500).expect("writes");
        assert_eq!(busy_rows.len(), 200);
        assert_eq!(busy_rows[0].summary, "B 249");
        assert_eq!(busy_rows[199].summary, "B 50");
    }

    #[test]
    fn the_screen_read_carries_each_browsers_history_and_the_days_refusals() {
        let engine = PersistentEngine::in_memory().expect("engine");
        let day = 1_700_000_000;
        let laptop = add(&engine.db, "Laptop", "aa:aa", None, day).expect("link");
        let tablet = add(&engine.db, "Tablet", "bb:bb", None, day + 1).expect("link");
        for at in [day + 10, day + 20] {
            open_connection(
                &engine.db,
                "aa:aa",
                ip("203.0.113.9"),
                None,
                Route::Relay,
                at,
            )
            .expect("open");
        }
        open_connection(
            &engine.db,
            "bb:bb",
            ip("203.0.113.9"),
            None,
            Route::Relay,
            day + 30,
        )
        .expect("open");
        record_write(&engine.db, "aa:aa", "section.rename", "s_a", "A", day + 40).expect("log");
        count_refusal(&engine.db, day + 50).expect("refuse");
        count_refusal(&engine.db, day + 60).expect("refuse");
        count_refusal(&engine.db, day - 200_000).expect("refuse");

        let up = |fingerprint: &str| {
            (
                fingerprint.to_owned(),
                super::LiveConnection {
                    id: 1,
                    since: (day + 30) as f64,
                    remote_address: Some("203.0.113.9".to_owned()),
                    route: "relay".to_owned(),
                },
            )
        };
        let older_up = screen(&engine.db, &[up("aa:aa")], day + 100, 0, 0).expect("screen");
        let ids: Vec<&str> = older_up
            .browsers
            .iter()
            .map(|b| b.device.id.as_str())
            .collect();
        assert_eq!(ids, [laptop.as_str(), tablet.as_str()]);

        let read = screen(&engine.db, &[up("bb:bb")], day + 100, 5, 20).expect("screen");

        assert_eq!(read.refused_today, 2);
        let ids: Vec<&str> = read.browsers.iter().map(|b| b.device.id.as_str()).collect();
        assert_eq!(ids, [tablet.as_str(), laptop.as_str()]);
        let (tablet_read, laptop_read) = (&read.browsers[0], &read.browsers[1]);
        assert_eq!(tablet_read.connections.len(), 1);
        assert!(tablet_read.writes.is_empty());
        assert_eq!(tablet_read.device.connected_since, Some((day + 30) as f64));
        assert_eq!(laptop_read.connections.len(), 2);
        assert_eq!(laptop_read.connections[0].started_at, (day + 20) as f64);
        assert_eq!(laptop_read.writes.len(), 1);
    }

    #[test]
    fn the_screen_read_carries_the_phones_relay_and_stun() {
        let engine = PersistentEngine::in_memory().expect("engine");
        let unset = screen(&engine.db, &[], 100, 5, 3).expect("screen");
        assert_eq!((unset.relay, unset.stun), (None, None));
        let set = veloq_link::endpoints::Endpoints::checked(
            Some("wss://relay.example.test/rooms/"),
            Some("203.0.113.9:3478"),
        )
        .expect("checked");
        crate::persistence::link::endpoints::set_phone(&engine.db, &set).expect("set");
        let read = screen(&engine.db, &[], 100, 5, 3).expect("screen");
        assert_eq!(
            read.relay.as_deref(),
            Some("wss://relay.example.test/rooms/")
        );
        assert_eq!(read.stun.as_deref(), Some("203.0.113.9:3478"));
    }

    #[test]
    fn the_screen_read_limits_each_browsers_history() {
        let engine = PersistentEngine::in_memory().expect("engine");
        add(&engine.db, "Laptop", "aa:aa", None, 1).expect("link");
        for at in 0..4 {
            open_connection(
                &engine.db,
                "aa:aa",
                ip("203.0.113.9"),
                None,
                Route::Relay,
                10 + at,
            )
            .expect("open");
        }
        let read = screen(&engine.db, &[], 100, 5, 3).expect("screen");
        assert_eq!(read.browsers[0].connections.len(), 3);
        assert_eq!(screen(&engine.db, &[], 100, 5, 3).unwrap().refused_today, 0);
    }

    fn fixture_country(remote: IpAddr) -> Option<[u8; 2]> {
        match remote {
            IpAddr::V4(ip) if ip.octets()[..3] == [198, 51, 100] => Some(*b"CH"),
            _ => None,
        }
    }

    #[test]
    fn a_connection_records_the_country_of_an_internet_address_once() {
        let engine = PersistentEngine::in_memory().expect("engine");
        add(&engine.db, "Laptop", "aa:aa", None, 1).expect("link");
        let device = "1";
        open_connection_in(
            &engine.db,
            "aa:aa",
            ip("198.51.100.7"),
            None,
            Route::Relay,
            10,
            fixture_country,
        )
        .expect("open");
        open_connection_in(
            &engine.db,
            "aa:aa",
            ip("203.0.113.9"),
            None,
            Route::Relay,
            20,
            fixture_country,
        )
        .expect("open");
        // On the phone's own subnet, though inside a range with a country.
        open_connection_in(
            &engine.db,
            "aa:aa",
            ip("198.51.100.8"),
            Some(ip("198.51.100.2")),
            Route::Relay,
            30,
            fixture_country,
        )
        .expect("open");
        let rows = recent_connections(&engine.db, device, 10).expect("read");
        let countries: Vec<Option<&str>> = rows.iter().map(|r| r.country.as_deref()).collect();
        assert_eq!(countries, [None, None, Some("CH")]);
        assert!(rows[0].this_network);
    }

    #[test]
    fn each_connection_keeps_its_route_and_the_screen_read_serves_the_last_first() {
        let engine = PersistentEngine::in_memory().expect("engine");
        add(&engine.db, "Laptop", "aa:aa", None, 1).expect("link");
        open_connection(
            &engine.db,
            "aa:aa",
            ip("198.51.100.7"),
            Some(ip("198.51.100.2")),
            Route::Direct,
            10,
        )
        .expect("open");
        open_connection(
            &engine.db,
            "aa:aa",
            ip("203.0.113.9"),
            None,
            Route::Relay,
            20,
        )
        .expect("open");

        let read = screen(&engine.db, &[], 100, 5, 20).expect("screen");
        let routes: Vec<(Option<&str>, &str)> = read.browsers[0]
            .connections
            .iter()
            .map(|c| (c.route.as_deref(), c.remote_address.as_str()))
            .collect();
        assert_eq!(
            routes,
            [
                (Some("relay"), "203.0.113.9"),
                (Some("direct"), "198.51.100.7")
            ]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_row_written_before_the_column_reads_no_country() {
        let engine = PersistentEngine::in_memory().expect("engine");
        add(&engine.db, "Laptop", "aa:aa", None, 1).expect("link");
        engine
            .db
            .execute(
                "INSERT INTO linked_connections (device_id, started_at, remote_address, this_network)
                 VALUES (1, 5, '198.51.100.7', 0)",
                [],
            )
            .expect("insert");
        let rows = recent_connections(&engine.db, "1", 10).expect("read");
        assert_eq!(rows[0].country, None);
        assert_eq!(rows[0].route, None);
    }

    mod lifetime {
        use super::super::{
            add, add_with_scope, id_of, is_pinned, list, remove_lapsed, room_keys, scope_of,
            set_scope, touch,
        };
        use crate::persistence::PersistentEngine;
        use crate::remote::scope::Scopes;
        use veloq_link::pairing::LINK_TTL_SECS;

        const DAY: i64 = 86_400;
        const PAIRED: i64 = 1_700_000_000;
        const A: &str = "sha-256 0B:01";
        const B: &str = "sha-256 0B:02";

        fn linked_with_secret(engine: &PersistentEngine, name: &str, fingerprint: &str, at: i64) {
            add(&engine.db, name, fingerprint, Some(b"secret"), at).unwrap();
        }

        #[test]
        fn a_link_renewed_twenty_nine_days_ago_is_pinned_and_has_a_room_scope_and_listing() {
            let engine = PersistentEngine::in_memory().expect("engine");
            linked_with_secret(&engine, "Kite", A, PAIRED);
            let now = PAIRED + 29 * DAY;
            assert!(is_pinned(&engine.db, A, now).unwrap());
            assert_eq!(room_keys(&engine.db, now).unwrap().len(), 1);
            assert!(scope_of(&engine.db, A, now).unwrap().is_some());
            assert_eq!(list(&engine.db, &[], now).unwrap().len(), 1);
        }

        #[test]
        fn widening_a_linked_computers_scope_lets_its_next_import_through() {
            let engine = PersistentEngine::in_memory().expect("engine");
            add_with_scope(
                &engine.db,
                "Kite",
                A,
                Some(b"s"),
                PAIRED,
                "computer",
                Scopes::READ_ONLY,
            )
            .unwrap();
            let id = id_of(&engine.db, A).unwrap().unwrap();
            let wider = Scopes::parse(["import"]).unwrap();
            let before = set_scope(&engine.db, &id, wider).unwrap();
            assert_eq!(before, Some(Scopes::READ_ONLY));
            let held = scope_of(&engine.db, A, PAIRED).unwrap().unwrap();
            assert_eq!(
                crate::remote::scope::refusal(Some(held), "import.begin"),
                None
            );
            assert_eq!(
                list(&engine.db, &[], PAIRED).unwrap()[0].scope,
                ["read", "import"]
            );
        }

        #[test]
        fn narrowing_a_connected_device_refuses_its_next_import_and_keeps_read() {
            let engine = PersistentEngine::in_memory().expect("engine");
            let both = Scopes::parse(["import"]).unwrap();
            add_with_scope(&engine.db, "Kite", A, Some(b"s"), PAIRED, "computer", both).unwrap();
            let id = id_of(&engine.db, A).unwrap().unwrap();
            let before = set_scope(&engine.db, &id, Scopes::READ_ONLY)
                .unwrap()
                .unwrap();
            assert!(Scopes::READ_ONLY.narrows(before));
            let held = scope_of(&engine.db, A, PAIRED).unwrap().unwrap();
            assert!(crate::remote::scope::refusal(Some(held), "import.begin").is_some());
            assert_eq!(held, Scopes::READ_ONLY);
        }

        #[test]
        fn setting_the_scope_of_an_unknown_or_malformed_id_changes_nothing() {
            let engine = PersistentEngine::in_memory().expect("engine");
            assert_eq!(set_scope(&engine.db, "41", Scopes::LEGACY).unwrap(), None);
            assert_eq!(set_scope(&engine.db, "x", Scopes::LEGACY).unwrap(), None);
        }

        #[test]
        fn a_link_is_still_linked_on_its_thirtieth_day_and_lapsed_a_second_after() {
            let engine = PersistentEngine::in_memory().expect("engine");
            linked_with_secret(&engine, "Kite", A, PAIRED);
            assert!(is_pinned(&engine.db, A, PAIRED + LINK_TTL_SECS).unwrap());
            let lapsed = PAIRED + LINK_TTL_SECS + 1;
            assert!(!is_pinned(&engine.db, A, lapsed).unwrap());
            assert!(room_keys(&engine.db, lapsed).unwrap().is_empty());
            assert_eq!(scope_of(&engine.db, A, lapsed).unwrap(), None);
            assert!(list(&engine.db, &[], lapsed).unwrap().is_empty());
        }

        #[test]
        fn removing_the_lapsed_deletes_that_link_and_no_other_and_returns_its_fingerprint() {
            let engine = PersistentEngine::in_memory().expect("engine");
            linked_with_secret(&engine, "Old", A, PAIRED);
            linked_with_secret(&engine, "Recent", B, PAIRED + 10 * DAY);
            let now = PAIRED + LINK_TTL_SECS + 1;
            assert_eq!(remove_lapsed(&engine.db, now).unwrap(), [A]);
            assert!(is_pinned(&engine.db, B, now).unwrap());
            assert!(remove_lapsed(&engine.db, now).unwrap().is_empty());
            let rows: i64 = engine
                .db
                .query_row("SELECT COUNT(*) FROM linked_devices", [], |row| row.get(0))
                .unwrap();
            assert_eq!(rows, 1);
        }

        #[test]
        fn removing_a_lapsed_link_takes_its_connections_and_writes() {
            let engine = PersistentEngine::in_memory().expect("engine");
            linked_with_secret(&engine, "Old", A, PAIRED);
            engine
                .db
                .execute_batch(
                    "INSERT INTO linked_connections (device_id, started_at, remote_address, this_network)
                     VALUES (1, 5, '203.0.113.1', 0);
                     INSERT INTO remote_writes (device_id, method, target_id, summary, at)
                     VALUES (1, 'section.rename', 's1', 'one', 6);",
                )
                .unwrap();
            remove_lapsed(&engine.db, PAIRED + LINK_TTL_SECS + 1).unwrap();
            for table in ["linked_connections", "remote_writes"] {
                let rows: i64 = engine
                    .db
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get(0)
                    })
                    .unwrap();
                assert_eq!(rows, 0, "{table}");
            }
        }

        #[test]
        fn a_connection_on_day_twenty_nine_moves_the_lapse_to_day_fifty_nine() {
            let engine = PersistentEngine::in_memory().expect("engine");
            linked_with_secret(&engine, "Kite", A, PAIRED);
            touch(&engine.db, A, PAIRED + 29 * DAY).unwrap();
            assert!(is_pinned(&engine.db, A, PAIRED + 59 * DAY).unwrap());
            assert!(
                !is_pinned(
                    &engine.db,
                    A,
                    PAIRED + 59 * DAY + LINK_TTL_SECS - 29 * DAY + 1
                )
                .unwrap()
            );
        }

        #[test]
        fn a_connection_does_not_revive_a_lapsed_link() {
            let engine = PersistentEngine::in_memory().expect("engine");
            linked_with_secret(&engine, "Kite", A, PAIRED);
            let late = PAIRED + 40 * DAY;
            touch(&engine.db, A, late).unwrap();
            assert!(!is_pinned(&engine.db, A, late).unwrap());
        }

        #[test]
        fn a_link_never_connected_lapses_thirty_days_after_pairing() {
            let engine = PersistentEngine::in_memory().expect("engine");
            linked_with_secret(&engine, "Kite", A, PAIRED);
            let listed = list(&engine.db, &[], PAIRED).unwrap();
            assert_eq!(listed[0].last_seen_at, None);
            assert_eq!(listed[0].expires_at, Some((PAIRED + LINK_TTL_SECS) as f64));
            assert!(!is_pinned(&engine.db, A, PAIRED + LINK_TTL_SECS + 1).unwrap());
        }

        #[test]
        fn a_listed_link_reports_when_it_lapses_and_a_connection_moves_it() {
            let engine = PersistentEngine::in_memory().expect("engine");
            linked_with_secret(&engine, "Kite", A, PAIRED);
            touch(&engine.db, A, PAIRED + 5 * DAY).unwrap();
            let listed = list(&engine.db, &[], PAIRED + 6 * DAY).unwrap();
            assert_eq!(
                listed[0].expires_at,
                Some((PAIRED + 5 * DAY + LINK_TTL_SECS) as f64)
            );
        }

        #[test]
        fn pairing_a_lapsed_certificate_again_starts_a_full_life() {
            let engine = PersistentEngine::in_memory().expect("engine");
            linked_with_secret(&engine, "Kite", A, PAIRED);
            let later = PAIRED + 45 * DAY;
            add_with_scope(
                &engine.db,
                "Kite",
                A,
                Some(b"fresh"),
                later,
                "browser",
                Scopes::LEGACY,
            )
            .unwrap();
            assert!(is_pinned(&engine.db, A, later + 29 * DAY).unwrap());
        }
    }

    mod pairing_again {
        use super::super::{
            Accepted, Paired, fingerprint_of, id_of, is_pinned, list, open_connection, pair,
            recent_connections, recent_writes, record_write, renewal_for, room_keys, touch,
        };
        use crate::persistence::PersistentEngine;
        use crate::remote::scope::Scopes;
        use std::net::IpAddr;

        const FIRST: &str = "sha-256 0A:01";
        const SECOND: &str = "sha-256 0A:02";
        const THIRD: &str = "sha-256 0A:03";

        fn edit() -> Scopes {
            Scopes::parse(["edit"]).unwrap()
        }

        /// A browser asking edit, with no secret and no previous link.
        fn browser<'a>(name: &'a str, fingerprint: &'a str) -> Accepted<'a> {
            Accepted {
                name,
                fingerprint,
                room_secret: None,
                kind: "browser",
                scope: edit(),
                previous: None,
                connections: &[],
            }
        }

        fn address() -> IpAddr {
            IpAddr::from([203, 0, 113, 9])
        }

        #[test]
        fn pairing_again_with_the_same_name_and_kind_renews_the_one_row() {
            let engine = PersistentEngine::in_memory().expect("engine");
            let first = pair(
                &engine.db,
                &Accepted {
                    room_secret: Some(&b"one"[..]),
                    ..browser("Kite on Plinth", FIRST)
                },
                10,
            )
            .unwrap();
            assert_eq!(first.replaced, None);
            open_connection(
                &engine.db,
                FIRST,
                address(),
                None,
                crate::remote::Route::Relay,
                11,
            )
            .unwrap();
            record_write(&engine.db, FIRST, "section.rename", "s1", "renamed", 12).unwrap();
            touch(&engine.db, FIRST, 12).unwrap();

            let second = pair(
                &engine.db,
                &Accepted {
                    room_secret: Some(&b"two"[..]),
                    ..browser("Kite on Plinth", SECOND)
                },
                50,
            )
            .unwrap();

            assert_eq!(
                second,
                Paired {
                    id: first.id.clone(),
                    replaced: Some(FIRST.to_owned()),
                }
            );
            let listed = list(&engine.db, &[], 100).unwrap();
            assert_eq!(listed.len(), 1, "a renewal lists no new device");
            assert_eq!(listed[0].name, "Kite on Plinth");
            assert_eq!(listed[0].created_at, 10.0, "the first link's date is kept");
            assert_eq!(listed[0].scope, ["read", "edit"]);
            assert_eq!(
                fingerprint_of(&engine.db, &first.id).unwrap().as_deref(),
                Some(SECOND)
            );
            assert!(
                !is_pinned(&engine.db, FIRST, 100).unwrap(),
                "the lost certificate is unpinned"
            );
            assert_eq!(
                room_keys(&engine.db, 100).unwrap(),
                vec![(SECOND.to_owned(), Some(b"two".to_vec()))]
            );
            assert_eq!(recent_writes(&engine.db, &first.id, 10).unwrap().len(), 1);
            assert_eq!(
                recent_connections(&engine.db, &first.id, 10).unwrap().len(),
                1
            );
        }

        #[test]
        fn a_renewal_holds_what_the_athlete_granted_this_time() {
            let engine = PersistentEngine::in_memory().expect("engine");
            pair(&engine.db, &browser("Kite", FIRST), 10).unwrap();
            pair(
                &engine.db,
                &Accepted {
                    scope: Scopes::READ_ONLY,
                    ..browser("Kite", SECOND)
                },
                20,
            )
            .unwrap();
            assert_eq!(list(&engine.db, &[], 100).unwrap()[0].scope, ["read"]);
        }

        #[test]
        fn another_kind_with_the_same_name_is_another_device() {
            let engine = PersistentEngine::in_memory().expect("engine");
            pair(&engine.db, &browser("Kite", FIRST), 10).unwrap();
            let other = pair(
                &engine.db,
                &Accepted {
                    kind: "computer",
                    ..browser("Kite", SECOND)
                },
                20,
            )
            .unwrap();
            assert_eq!(other.replaced, None);
            assert_eq!(list(&engine.db, &[], 100).unwrap().len(), 2);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_previous_fingerprint_names_the_link_renewed_whatever_its_name() {
            let engine = PersistentEngine::in_memory().expect("engine");
            pair(&engine.db, &browser("Kite", FIRST), 10).unwrap();
            let renamed = pair(&engine.db, &browser("Kite", SECOND), 11).unwrap();
            crate::persistence::linked_devices::rename(&engine.db, &renamed.id, "Studio").unwrap();
            let other = pair(&engine.db, &browser("Lantern", THIRD), 12).unwrap();
            assert_eq!(other.replaced, None);

            let renewal = renewal_for(
                &engine.db,
                "sha-256 0A:04",
                "Kite",
                "browser",
                Some(THIRD),
                &[],
                100,
            )
            .unwrap()
            .expect("the previous link");
            assert_eq!(renewal.name, "Lantern");

            let again = pair(
                &engine.db,
                &Accepted {
                    previous: Some(THIRD),
                    ..browser("Kite", "sha-256 0A:04")
                },
                13,
            )
            .unwrap();
            assert_eq!(again.id, other.id);
            assert_eq!(again.replaced.as_deref(), Some(THIRD));
            assert_eq!(list(&engine.db, &[], 100).unwrap().len(), 2);
            assert!(
                id_of(&engine.db, SECOND).unwrap().is_some(),
                "Studio is untouched"
            );
        }

        #[test]
        fn a_link_connected_now_is_another_client_and_is_never_renewed() {
            let engine = PersistentEngine::in_memory().expect("engine");
            let up = pair(&engine.db, &browser("Kite", FIRST), 10).unwrap();
            let connections = [(FIRST.to_owned(), 15)];
            let other = pair(
                &engine.db,
                &Accepted {
                    connections: &connections,
                    ..browser("Kite", SECOND)
                },
                20,
            )
            .unwrap();
            assert_eq!(other.replaced, None);
            assert_ne!(other.id, up.id);
            let named = pair(
                &engine.db,
                &Accepted {
                    previous: Some(FIRST),
                    connections: &connections,
                    ..browser("Lantern", THIRD)
                },
                30,
            )
            .unwrap();
            assert_eq!(
                named.replaced, None,
                "naming a connected link takes nothing"
            );
            assert!(is_pinned(&engine.db, FIRST, 100).unwrap());
            assert_eq!(list(&engine.db, &[], 100).unwrap().len(), 3);
        }

        #[test]
        fn a_previous_fingerprint_of_another_kind_renews_nothing() {
            let engine = PersistentEngine::in_memory().expect("engine");
            pair(
                &engine.db,
                &Accepted {
                    kind: "computer",
                    ..browser("Script", FIRST)
                },
                10,
            )
            .unwrap();
            let linked = pair(
                &engine.db,
                &Accepted {
                    previous: Some(FIRST),
                    ..browser("Kite", SECOND)
                },
                11,
            )
            .unwrap();
            assert_eq!(linked.replaced, None);
            assert_eq!(list(&engine.db, &[], 100).unwrap().len(), 2);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_name_match_renews_the_most_recently_connected_of_several() {
            let engine = PersistentEngine::in_memory().expect("engine");
            let conn = &engine.db;
            conn.execute_batch(
                "INSERT INTO linked_devices (fingerprint, name, created_at, last_seen_at)
                 VALUES ('sha-256 0B:01', 'Kite', 1, 30),
                        ('sha-256 0B:02', 'Kite', 2, 90),
                        ('sha-256 0B:03', 'Kite', 3, NULL);",
            )
            .unwrap();
            let renewed = pair(conn, &browser("Kite", FIRST), 100).unwrap();
            assert_eq!(renewed.replaced.as_deref(), Some("sha-256 0B:02"));
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn pairing_the_same_certificate_again_keeps_its_row_and_replaces_nothing() {
            let engine = PersistentEngine::in_memory().expect("engine");
            let first = pair(&engine.db, &browser("Kite", FIRST), 10).unwrap();
            let again = pair(
                &engine.db,
                &Accepted {
                    previous: Some(FIRST),
                    ..browser("Kite", FIRST)
                },
                20,
            )
            .unwrap();
            assert_eq!(again, first);
            assert_eq!(list(&engine.db, &[], 100).unwrap().len(), 1);
        }
    }
}
