use super::super::direct::DirectLink;
use super::*;

/// The room of each pinned browser that holds a pairing secret, for the phone
/// whose certificate is `certificate`. The one place the phone's side of a room is derived, from the
/// same certificate every answer presents. A browser with no secret has no room,
/// so it must pair again.
pub(super) fn rooms_for(browsers: &[(String, Option<Vec<u8>>)], certificate: &[u8]) -> Vec<String> {
    let phone = pairing::fingerprint_of(certificate);
    browsers
        .iter()
        .filter_map(|(browser, secret)| {
            let secret = secret.as_ref()?;
            Some(pairing::room_for(secret, browser, &phone))
        })
        .collect()
}

/// What the phone registers with the link relay for one live link: the id
/// that names it, the key a wake proof is made under and when the link lapses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Wake {
    pub id: String,
    pub key: [u8; 32],
    /// Unix seconds at which the link lapses unless renewed.
    pub expires_at: i64,
}

/// A live link's room, wake and the browser's name, derived together so the
/// phone's side of all three comes from one place. A browser with no secret
/// has none.
pub(in crate::remote) fn derive_links(
    browsers: &[linked_devices::LiveBrowser],
    certificate: &[u8],
) -> Vec<(String, Wake, String)> {
    let phone = pairing::fingerprint_of(certificate);
    browsers
        .iter()
        .filter_map(|live| {
            let (browser, renewed_at) = (&live.fingerprint, live.renewed_at);
            let secret = live.secret.as_ref().filter(|_| !live.once)?;
            let wake = Wake {
                id: pairing::wake_id(secret, browser, &phone),
                key: pairing::wake_key(secret, browser, &phone),
                expires_at: renewed_at.saturating_add(pairing::LINK_TTL_SECS),
            };
            Some((
                pairing::room_for(secret, browser, &phone),
                wake,
                live.name.clone(),
            ))
        })
        .collect()
}

/// The direct credentials of each pinned browser that holds a secret, for the
/// phone whose fingerprint is `phone`: the same set [`rooms_for`] gives rooms,
/// each under the credentials of every day the phone answers on UTC `today`.
pub(super) fn direct_for(
    browsers: &[(String, Option<Vec<u8>>)],
    phone: &str,
    today: i64,
) -> Vec<DirectLink> {
    browsers
        .iter()
        .filter_map(|(browser, secret)| Some((browser, secret.as_ref()?)))
        .flat_map(|(browser, secret)| {
            pairing::direct_credentials_answered(secret, browser, phone, today).map(|credentials| {
                DirectLink {
                    client: browser.clone(),
                    credentials,
                    presented: None,
                }
            })
        })
        .collect()
}

pub(super) fn live_links() -> Result<Vec<(String, Wake, String)>, String> {
    sweep_lapsed()?;
    let now = now();
    let browsers = read_pool::with_read_conn(|conn| linked_devices::live_secrets(conn, now))
        .ok_or("engine not initialised")?
        .map_err(|error| error.to_string())?;
    if browsers.is_empty() {
        return Ok(Vec::new());
    }
    Ok(derive_links(&browsers, &public_certificate()?))
}

/// The wake of every live link that holds a pairing secret.
pub fn wakes() -> Result<Vec<Wake>, String> {
    Ok(live_links()?.into_iter().map(|(_, wake, _)| wake).collect())
}

/// The room of the live link whose wake id is `id`, none for an id no live
/// link derives. Every id is compared in constant time.
pub fn wake_room(id: &str) -> Result<Option<String>, String> {
    Ok(wake_link(id)?.map(|(room, _)| room))
}

/// The name of the linked browser whose wake id is `id`, none for an id no
/// live link derives.
pub fn wake_name(id: &str) -> Result<Option<String>, String> {
    Ok(wake_link(id)?.map(|(_, name)| name))
}

/// The room and the browser's name of the live link whose wake id is `id`.
/// Every id is compared in constant time.
pub(super) fn wake_link(id: &str) -> Result<Option<(String, String)>, String> {
    use subtle::ConstantTimeEq;
    let mut found = None;
    for (room, wake, name) in live_links()? {
        if bool::from(wake.id.as_bytes().ct_eq(id.as_bytes())) {
            found = Some((room, name));
        }
    }
    Ok(found)
}
