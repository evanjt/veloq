//! The UDP sockets one connection uses, one on each address of this machine it
//! offers. A datagram arrives with the address it came in at and leaves from
//! the address the ICE agent chose, so each pair of addresses is a path of its
//! own.

use std::io::ErrorKind;
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use mio::net::UdpSocket;
use mio::{Events, Interest, Poll, Token};
use str0m::{Candidate, Rtc};

use crate::stun::{Stun, mapped_address};

/// What one wait on the sockets gave.
#[derive(Debug, PartialEq, Eq)]
pub enum Arrival {
    /// A datagram of `len` bytes, now in the buffer.
    Packet {
        len: usize,
        source: SocketAddr,
        local: SocketAddr,
    },
    /// Nothing arrived within the wait.
    Idle,
    /// No socket can be read any more.
    Ended,
}

struct Bound {
    socket: UdpSocket,
    local: SocketAddr,
}

/// A connection's sockets.
pub struct Sockets {
    poll: Poll,
    events: Events,
    bound: Vec<Bound>,
    /// The socket the next read tries first, so none is starved.
    next: usize,
    /// The public address a STUN server reported and the socket it is for.
    public: Option<(SocketAddr, SocketAddr)>,
}

impl Sockets {
    /// A socket on each of `addresses` that can be bound, failing when none
    /// can. With `stun`, the server is asked for the public address of the
    /// first socket of its family; a silent server leaves the local addresses.
    pub fn open(addresses: &[IpAddr], stun: Option<Stun>) -> std::io::Result<Self> {
        let mut refused = None;
        let mut opened = Vec::with_capacity(addresses.len());
        for address in addresses {
            match std::net::UdpSocket::bind((*address, 0)) {
                Ok(socket) => opened.push((socket.local_addr()?, socket)),
                Err(error) => refused = Some(error),
            }
        }
        if opened.is_empty() {
            return Err(refused.unwrap_or_else(|| ErrorKind::AddrNotAvailable.into()));
        }
        let public = stun.and_then(|stun| {
            let (local, socket) = opened
                .iter()
                .find(|(local, _)| local.is_ipv4() == stun.server.is_ipv4())?;
            Some((mapped_address(socket, stun)?, *local))
        });
        let poll = Poll::new()?;
        let mut bound = Vec::with_capacity(opened.len());
        for (at, (local, socket)) in opened.into_iter().enumerate() {
            socket.set_nonblocking(true)?;
            let mut socket = UdpSocket::from_std(socket);
            poll.registry()
                .register(&mut socket, Token(at), Interest::READABLE)?;
            bound.push(Bound { socket, local });
        }
        Ok(Self {
            poll,
            events: Events::with_capacity(bound.len()),
            bound,
            next: 0,
            public,
        })
    }

    /// The first socket's address.
    #[must_use]
    pub fn first(&self) -> SocketAddr {
        self.bound[0].local
    }

    /// Offer every socket's address to the peer, and the public one a STUN
    /// server reported.
    pub fn offer_in(&self, rtc: &mut Rtc) -> Result<(), String> {
        for bound in &self.bound {
            let host = Candidate::host(bound.local, "udp").map_err(|error| error.to_string())?;
            rtc.add_local_candidate(host);
        }
        if let Some((public, local)) = self.public
            && let Ok(reflexive) = Candidate::server_reflexive(public, local, "udp")
        {
            rtc.add_local_candidate(reflexive);
        }
        Ok(())
    }

    /// Send one datagram from the socket at `from`. One that cannot be sent is
    /// dropped, as a network drops it.
    pub fn send(&self, contents: &[u8], from: SocketAddr, to: SocketAddr) {
        if let Some(bound) = self.bound.iter().find(|bound| bound.local == from) {
            let _ = bound.socket.send_to(contents, to);
        }
    }

    /// Wait up to `wait` for a datagram on any socket, leaving it in `buffer`.
    pub fn receive(&mut self, buffer: &mut [u8], wait: Duration) -> Arrival {
        // Every socket is read until it has nothing before the poll, which
        // reports only what arrives after that.
        match self.read(buffer) {
            Arrival::Idle => {}
            other => return other,
        }
        if self.poll.poll(&mut self.events, Some(wait)).is_err() {
            return Arrival::Idle;
        }
        self.read(buffer)
    }

    fn read(&mut self, buffer: &mut [u8]) -> Arrival {
        let count = self.bound.len();
        let mut broken = 0;
        for at in (0..count).map(|offset| (self.next + offset) % count) {
            let bound = &self.bound[at];
            match bound.socket.recv_from(buffer) {
                Ok((len, source)) => {
                    self.next = (at + 1) % count;
                    return Arrival::Packet {
                        len,
                        source,
                        local: bound.local,
                    };
                }
                // Some systems report an earlier send nobody took here.
                Err(error)
                    if matches!(
                        error.kind(),
                        ErrorKind::WouldBlock | ErrorKind::Interrupted | ErrorKind::ConnectionReset
                    ) => {}
                Err(_) => broken += 1,
            }
        }
        if broken == count {
            Arrival::Ended
        } else {
            Arrival::Idle
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WAIT: Duration = Duration::from_secs(5);

    fn two() -> Sockets {
        let addresses: [IpAddr; 2] = [[127, 0, 0, 1].into(), [127, 0, 0, 2].into()];
        Sockets::open(&addresses, None).expect("both bind")
    }

    /// Scenario: datagrams arrive at both of two sockets, and each is answered.
    /// Expected behaviour: each names the address it arrived at, and a reply
    /// leaves from the address it is sent from.
    #[test]
    #[cfg(target_os = "linux")]
    fn a_datagram_names_the_socket_it_arrived_at_and_a_reply_leaves_from_it() {
        let mut sockets = two();
        let far = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        far.set_read_timeout(Some(WAIT)).unwrap();
        let mut buffer = [0u8; 64];
        for local in [sockets.bound[0].local, sockets.bound[1].local] {
            far.send_to(b"ask", local).unwrap();
            assert_eq!(
                sockets.receive(&mut buffer, WAIT),
                Arrival::Packet {
                    len: 3,
                    source: far.local_addr().unwrap(),
                    local,
                }
            );
            sockets.send(b"reply", local, far.local_addr().unwrap());
            assert_eq!(far.recv_from(&mut buffer).unwrap(), (5, local));
        }
        assert_eq!(
            sockets.receive(&mut buffer, Duration::from_millis(5)),
            Arrival::Idle
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_address_that_cannot_be_bound_is_passed_over_and_none_at_all_fails() {
        let gone: IpAddr = "192.0.2.9".parse().unwrap();
        let sockets = Sockets::open(&[gone, [127, 0, 0, 1].into()], None).unwrap();
        assert_eq!(sockets.first().ip(), IpAddr::from([127, 0, 0, 1]));
        assert!(Sockets::open(&[gone], None).is_err());
        assert!(Sockets::open(&[], None).is_err());
    }
}
