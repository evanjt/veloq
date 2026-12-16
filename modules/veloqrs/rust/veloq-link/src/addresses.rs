//! Which of this machine's addresses the link uses: the one that routes to a
//! given destination, and every one a peer might reach it at. The phone and
//! every client choose theirs here.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, UdpSocket};

/// The most addresses named to a peer. Connectivity checks run for every pair
/// of addresses, and eight a side stays below the hundred pairs an agent keeps.
pub const MAX_ADDRESSES: usize = 8;

/// An address no host holds, so the route to it is the default route.
const BEYOND: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(192, 0, 2, 1)), 9);

/// The address of this machine the system sends from towards `destination`,
/// such as the VPN's own for a destination on the VPN. Nothing is sent. Fails
/// when no route leads there.
pub fn address_toward(destination: SocketAddr) -> std::io::Result<IpAddr> {
    let any: IpAddr = if destination.is_ipv4() {
        Ipv4Addr::UNSPECIFIED.into()
    } else {
        Ipv6Addr::UNSPECIFIED.into()
    };
    let probe = UdpSocket::bind((any, 0))?;
    probe.connect(destination)?;
    let address = probe.local_addr()?.ip();
    if address.is_unspecified() {
        return Err(std::io::ErrorKind::NetworkUnreachable.into());
    }
    Ok(address)
}

/// Every address of this machine a peer may reach it at, the one that routes
/// to the internet first. Empty when no network is up.
#[must_use]
pub fn usable_addresses() -> Vec<IpAddr> {
    let held = if_addrs::get_if_addrs().unwrap_or_default();
    usable(
        address_toward(BEYOND).ok(),
        held.into_iter().map(|interface| interface.ip()),
    )
}

/// The addresses among `routed` and then `held` that mean something to another
/// machine, each once and at most [`MAX_ADDRESSES`]. A link-local address is
/// left out, since it names an interface only its own machine knows.
fn usable(routed: Option<IpAddr>, held: impl IntoIterator<Item = IpAddr>) -> Vec<IpAddr> {
    let mut kept: Vec<IpAddr> = Vec::new();
    for address in routed.into_iter().chain(held) {
        let link_local = match address {
            IpAddr::V4(v4) => v4.is_link_local(),
            IpAddr::V6(v6) => v6.is_unicast_link_local(),
        };
        if !link_local
            && !address.is_loopback()
            && !address.is_unspecified()
            && !kept.contains(&address)
        {
            kept.push(address);
        }
    }
    kept.truncate(MAX_ADDRESSES);
    kept
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    #[test]
    fn the_address_toward_a_destination_is_the_one_that_routes_to_it() {
        assert_eq!(
            address_toward("127.0.0.1:9".parse().unwrap()).unwrap(),
            ip("127.0.0.1")
        );
        // An address this machine holds routes to itself, whichever address
        // leads to the internet.
        for held in usable_addresses() {
            assert_eq!(address_toward(SocketAddr::new(held, 9)).unwrap(), held);
        }
    }

    #[test]
    fn a_machine_on_a_vpn_names_both_addresses_the_routed_one_first() {
        let held = ["127.0.0.1", "198.51.100.4", "203.0.113.7", "::1"].map(ip);
        assert_eq!(
            usable(Some(ip("203.0.113.7")), held),
            ["203.0.113.7", "198.51.100.4"].map(ip)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn addresses_that_name_no_machine_to_a_peer_are_left_out_and_the_rest_capped() {
        let unusable = ["169.254.3.4", "fe80::1", "0.0.0.0", "::"].map(ip);
        assert_eq!(usable(None, unusable), Vec::<IpAddr>::new());

        let many = (1..=20).map(|n| ip(&format!("198.51.100.{n}")));
        assert_eq!(usable(None, many).len(), MAX_ADDRESSES);
        assert_eq!(usable(None, [ip("2001:db8::7")]), [ip("2001:db8::7")]);
    }
}
