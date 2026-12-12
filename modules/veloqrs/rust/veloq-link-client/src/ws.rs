//! The relay over a WebSocket: a room at `<base><room>`.
//!
//! The relay forwards the two setup messages between the peers in a room and
//! tells both `{"type":"peer"}` once there are two. It keeps nothing.

use std::net::TcpStream;
use std::time::{Duration, Instant};

use serde_json::Value;
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message, WebSocket};
use veloq_link::client::Error;

use crate::relay::Relay;

/// The longest one read waits, so the deadline is checked between reads.
const SLICE: Duration = Duration::from_millis(500);

/// A relay reached over a WebSocket.
pub struct WsRelay {
    /// The address a room id is appended to, `veloq_link::RELAY` for the real one.
    pub base: String,
}

fn setup(error: impl std::fmt::Display) -> Error {
    Error::Setup(error.to_string())
}

/// Selects the process-level TLS provider before a `wss` relay is reached. It
/// is the only place this client opens TLS; a repeat call leaves the first
/// provider installed.
fn install_tls_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

fn slice(socket: &mut WebSocket<MaybeTlsStream<TcpStream>>) -> std::io::Result<()> {
    match socket.get_mut() {
        MaybeTlsStream::Plain(stream) => stream.set_read_timeout(Some(SLICE)),
        MaybeTlsStream::Rustls(stream) => stream.sock.set_read_timeout(Some(SLICE)),
        _ => Ok(()),
    }
}

impl Relay for WsRelay {
    fn exchange(&mut self, room: &str, offer: &str, wait: Duration) -> Result<String, Error> {
        install_tls_provider();
        let (mut socket, _) =
            tungstenite::connect(format!("{}{room}", self.base)).map_err(setup)?;
        slice(&mut socket).map_err(setup)?;
        let deadline = Instant::now() + wait;
        let mut offered = false;
        while Instant::now() < deadline {
            let text = match socket.read() {
                Ok(Message::Text(text)) => text,
                Ok(_) => continue,
                Err(tungstenite::Error::Io(error))
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    continue;
                }
                Err(error) => return Err(setup(error)),
            };
            let message: Value = serde_json::from_str(text.as_str()).unwrap_or_default();
            match message["type"].as_str() {
                Some("peer") if !offered => {
                    socket.send(Message::text(offer)).map_err(setup)?;
                    offered = true;
                }
                Some("answer") => {
                    let _ = socket.close(None);
                    return Ok(text.as_str().to_owned());
                }
                Some("bye") => return Err(Error::Lost(None)),
                _ => {}
            }
        }
        Err(Error::TimedOut)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// Scenario: a relay that tells the client a peer joined, takes its offer
    /// and answers it.
    /// Expected behaviour: the client sends the offer only after it is told a
    /// peer is there, and returns the answer message whole.
    #[test]
    fn the_offer_is_sent_once_a_peer_is_there_and_the_answer_comes_back() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let relay = std::thread::spawn(move || {
            let mut socket = tungstenite::accept(listener.accept().unwrap().0).unwrap();
            socket.send(Message::text(r#"{"type":"peer"}"#)).unwrap();
            let offer = socket.read().unwrap().into_text().unwrap();
            socket
                .send(Message::text(r#"{"type":"answer","sdp":"the answer"}"#))
                .unwrap();
            offer.as_str().to_owned()
        });
        let mut client = WsRelay {
            base: format!("ws://{address}/link/"),
        };

        let answer = client
            .exchange("room", r#"{"type":"offer"}"#, Duration::from_secs(5))
            .unwrap();

        assert_eq!(answer, r#"{"type":"answer","sdp":"the answer"}"#);
        assert_eq!(relay.join().unwrap(), r#"{"type":"offer"}"#);
    }

    /// Scenario: a relay reached over `wss`, on an address that accepts the
    /// connection and closes it before any TLS handshake.
    /// Expected behaviour: the exchange returns a setup error. It does not
    /// panic on the TLS crypto provider, which is what a relay reconnect hit.
    #[test]
    fn a_secure_relay_that_closes_before_the_handshake_is_a_setup_error() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let _closed = std::thread::spawn(move || {
            let _ = listener.accept();
        });
        let mut client = WsRelay {
            base: format!("wss://{address}/link/"),
        };

        let result = client.exchange("room", "{}", Duration::from_secs(5));

        assert!(matches!(result, Err(Error::Setup(_))), "{result:?}");
    }

    #[test]
    fn a_room_nobody_joins_times_out() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let _idle = std::thread::spawn(move || {
            let _socket = tungstenite::accept(listener.accept().unwrap().0).unwrap();
            std::thread::sleep(Duration::from_secs(2));
        });
        let mut client = WsRelay {
            base: format!("ws://{address}/link/"),
        };

        let lost = client.exchange("room", "{}", Duration::from_millis(800));

        assert_eq!(lost, Err(Error::TimedOut));
    }
}
