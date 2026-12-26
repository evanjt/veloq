use super::super::direct::{DirectLink, DirectLinks};
use super::super::local_name::LocalNames;
use super::*;

/// The links a check at the direct listener may name, read from the library
/// each time so an unlinked or lapsed browser is a stranger at once, and the
/// client of the pairing open now, so a first pairing needs no relay.
pub(super) struct EngineLinks {
    phone: String,
}

impl DirectLinks for EngineLinks {
    fn live(&self) -> Vec<DirectLink> {
        let now = now();
        let mut links = read_pool::with_read_conn(|conn| linked_devices::room_keys(conn, now))
            .and_then(Result::ok)
            .map(|browsers| direct_for(&browsers, &self.phone, pairing::utc_day(now)))
            .unwrap_or_default();
        links.extend(
            PAIRING
                .lock_recover()
                .as_ref()
                .and_then(|pairing| pairing.direct_link(now)),
        );
        links
    }
}

/// The private names the phone answers: each live link's for the days it
/// answers, and the open pairing's, read from the library each time as the
/// links a check may name are.
impl LocalNames for EngineLinks {
    fn names(&self) -> Vec<String> {
        let now = now();
        let today = pairing::utc_day(now);
        let mut names: Vec<String> =
            read_pool::with_read_conn(|conn| linked_devices::room_keys(conn, now))
                .and_then(Result::ok)
                .unwrap_or_default()
                .iter()
                .filter_map(|(browser, secret)| Some((browser, secret.as_ref()?)))
                .flat_map(|(browser, secret)| {
                    pairing::link_hosts(secret, browser, &self.phone, today)
                })
                .collect();
        names.extend(
            PAIRING
                .lock_recover()
                .as_ref()
                .and_then(|pairing| pairing.private_name(now)),
        );
        names
    }
}

/// Open or close the direct listeners. Open binds one UDP socket to each of
/// this phone's usable addresses, and returns the one on the address that
/// routes to the internet. They open only while the app is in front, and a
/// call that finds them open at the same addresses changes nothing, so the app
/// may call it on every poll. An address the phone no longer has closes its
/// listener, ending the connections that one carried, and a new address opens
/// one. Closed ends every connection they carried and returns nothing.
pub fn direct_listen(open: bool) -> Option<SocketAddr> {
    direct_listen_on(open, local_addresses)
}

/// The setting that switches the direct listener, and the value that turns it
/// off. Unset reads as on, so an athlete who never chose has it.
pub(super) const DIRECT_SETTING: &str = "link_direct";
pub(super) const DIRECT_OFF: &str = "0";

/// Whether the direct listener has a reason to be open: the setting is not
/// off, and a link is live or a pairing is pending. Read from the library on
/// each call, so a link added or lapsed and a pairing started or ended change
/// the answer at the next call.
pub(super) fn direct_wanted() -> bool {
    let off = read_pool::with_read_conn(|conn| {
        crate::persistence::settings::setting_from(conn, DIRECT_SETTING)
    })
    .and_then(Result::ok)
    .flatten()
    .is_some_and(|value| value == DIRECT_OFF);
    if off {
        return false;
    }
    let Ok(cert) = certificate() else {
        return false;
    };
    let links = EngineLinks {
        phone: pairing::fingerprint_of(&cert.certificate),
    };
    !links.live().is_empty()
}

/// [`direct_listen`] with the addresses to bind given.
pub fn direct_listen_on(
    open: bool,
    addresses: impl FnOnce() -> Result<Vec<IpAddr>, String>,
) -> Option<SocketAddr> {
    let _calls = DIRECT_CALLS.lock_recover();
    let in_front = IN_FRONT.load(Ordering::Acquire);
    let wanted = if open && in_front && direct_wanted() {
        addresses().unwrap_or_default()
    } else {
        Vec::new()
    };
    if wanted.is_empty() {
        // A lost network is no one's choice either.
        close_direct(if !open {
            Some(DisconnectReason::SwitchedOff)
        } else if !in_front {
            Some(DisconnectReason::Background)
        } else if !direct_wanted() {
            Some(DisconnectReason::SwitchedOff)
        } else {
            None
        });
        return None;
    }
    let (gone, kept): (Vec<_>, Vec<_>) = {
        let mut held = DIRECT.lock_recover();
        let gone = held
            .extract_if(.., |listener| !wanted.contains(&listener.address().ip()))
            .collect();
        (gone, held.iter().map(Listener::address).collect())
    };
    // A moved or lost address is no one's choice to end a connection, so it
    // says nothing and the client dials again.
    for listener in gone {
        listener.close_silently();
    }
    let mut missing: Vec<IpAddr> = wanted
        .iter()
        .filter(|ip| !kept.iter().any(|at| at.ip() == **ip))
        .copied()
        .collect();
    if kept.is_empty() {
        // A listener that opens from nothing draws the salt its announcement
        // carries. Without one, nothing opens.
        match announce_salt() {
            Some(salt) => *ANNOUNCE_SALT.lock_recover() = Some(salt),
            None => missing.clear(),
        }
    }
    if !missing.is_empty()
        && let Ok(cert) = certificate()
    {
        open_listeners(&missing, kept.first().map(SocketAddr::port), &cert);
    }
    let bound = {
        let mut held = DIRECT.lock_recover();
        held.sort_by_key(|listener| wanted.iter().position(|ip| *ip == listener.address().ip()));
        held.iter().map(Listener::address).collect::<Vec<_>>()
    };
    let first = bound.first().copied();
    sync_names(&bound);
    super::super::protocol::set_direct_addresses(bound);
    if !IN_FRONT.load(Ordering::Acquire) {
        // The app left the foreground while the sockets were being opened.
        close_direct(Some(DisconnectReason::Background));
        return None;
    }
    first
}

/// A fresh salt for an opening of the direct listeners, or None when the system
/// will not draw one.
pub(super) fn announce_salt() -> Option<[u8; veloq_link::discovery::SALT_BYTES]> {
    let mut salt = [0; veloq_link::discovery::SALT_BYTES];
    getrandom::fill(&mut salt).ok()?;
    Some(salt)
}

/// Open a listener on each of `missing` that can be bound, on the port
/// `beside` when it is free there, else the one the first of them takes.
pub(super) fn open_listeners(missing: &[IpAddr], mut beside: Option<u16>, cert: &DtlsCert) {
    let links = Arc::new(EngineLinks {
        phone: pairing::fingerprint_of(&cert.certificate),
    });
    for ip in missing {
        let Ok(listener) = Listener::open(
            *ip,
            beside,
            cert.clone(),
            Arc::new(EngineGate),
            links.clone(),
            peer::SETUP_LIMIT,
        ) else {
            continue;
        };
        beside = beside.or(Some(listener.address().port()));
        DIRECT.lock_recover().push(listener);
    }
}

/// Keep the name responder open on the interfaces of the listeners `bound`,
/// opening it again when they changed, and announce a pairing scanned before
/// it opened. On Apple platforms the system's own responder answers the
/// names, since an app there may not hold a multicast socket of its own. A
/// responder that cannot be opened leaves the listeners as they are.
pub(super) fn sync_names(bound: &[SocketAddr]) {
    if cfg!(target_vendor = "apple") {
        return;
    }
    let interfaces = super::super::local_name::interfaces_of(bound);
    {
        let mut names = NAMES.lock_recover();
        let current = names
            .as_ref()
            .is_some_and(|responder| responder.interfaces() == interfaces.as_slice());
        if !current {
            names.take();
            if interfaces.is_empty() {
                return;
            }
            let Ok(cert) = certificate() else {
                return;
            };
            let links = Arc::new(EngineLinks {
                phone: pairing::fingerprint_of(&cert.certificate),
            });
            *names = Responder::open(super::super::local_name::wanted_port(), interfaces, links).ok();
        }
    }
    announce_pairing();
}

/// The port the name responder is bound to, while it is open.
#[cfg(test)]
pub(crate) fn name_responder_port() -> Option<u16> {
    NAMES.lock_recover().as_ref().map(Responder::port)
}

/// Where the direct listener is open, while it is: the address that routes to
/// the internet when the phone has several.
pub fn direct_address() -> Option<SocketAddr> {
    DIRECT.lock_recover().first().map(Listener::address)
}

/// Every address a direct listener is open on, in the order the system listed
/// them. Empty while the listener is closed, so none is shown that does not
/// answer.
pub fn direct_addresses() -> Vec<SocketAddr> {
    DIRECT
        .lock_recover()
        .iter()
        .map(Listener::address)
        .collect()
}

/// Whether the system refused a send from an open direct listener, which is
/// what a denied local network permission looks like where the platform says so.
pub fn direct_refused() -> bool {
    DIRECT.lock_recover().iter().any(Listener::refused)
}

/// What the phone announces on the local network while the direct listener is
/// open: the listener's port, the salt drawn when it opened and the phone's
/// fingerprint tag under that salt, nothing else. None while it is closed, so
/// nothing is announced that no listener answers.
pub fn direct_announcement() -> Option<veloq_link::discovery::Announcement> {
    let port = direct_address()?.port();
    let cert = certificate().ok()?;
    let salt = (*ANNOUNCE_SALT.lock_recover())?;
    Some(veloq_link::discovery::announcement(
        &pairing::fingerprint_of(&cert.certificate),
        port,
        &salt,
    ))
}

/// The private names the phone answers while the direct listener is open,
/// each with the address of every IPv4 listener, which is where the name
/// resolves. Apple's system responder answers for these in place of the
/// engine's own, so the app registers exactly this list. Empty while the
/// listener is closed, so no name outlives the listener that answers it.
pub fn direct_names() -> Vec<(String, IpAddr)> {
    let addresses: Vec<IpAddr> = DIRECT
        .lock_recover()
        .iter()
        .map(|listener| listener.address().ip())
        .filter(IpAddr::is_ipv4)
        .collect();
    if addresses.is_empty() {
        return Vec::new();
    }
    let Ok(cert) = certificate() else {
        return Vec::new();
    };
    let links = EngineLinks {
        phone: pairing::fingerprint_of(&cert.certificate),
    };
    let mut listed: Vec<(String, IpAddr)> = links
        .names()
        .into_iter()
        .flat_map(|name| {
            addresses
                .iter()
                .map(move |address| (name.clone(), *address))
        })
        .collect();
    listed.sort();
    listed.dedup();
    listed
}

/// Close every direct listener, telling every client they carried `reason`,
/// when there is one. The ports are free when this returns.
pub(super) fn close_direct(reason: Option<DisconnectReason>) {
    NAMES.lock_recover().take();
    let held = std::mem::take(&mut *DIRECT.lock_recover());
    super::super::protocol::set_direct_addresses(Vec::new());
    for listener in held {
        match reason {
            Some(reason) => listener.close(reason),
            None => listener.close_silently(),
        }
    }
}
