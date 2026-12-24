//! A relay given a certificate serves `wss`, and a client that trusts the certificate meets a
//! second one through it.

use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::time::Duration;

use tungstenite::{Connector, Message, WebSocket, stream::MaybeTlsStream};
use veloq_link::relay::{Tls, serve_with};

const ROOM: &str = "room-0123456789abcdefghij";

fn certificate() -> (String, String, Vec<u8>) {
    let made = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
    (
        made.cert.pem(),
        made.signing_key.serialize_pem(),
        made.cert.der().to_vec(),
    )
}

fn client(port: u16, trusted: &[u8]) -> WebSocket<MaybeTlsStream<TcpStream>> {
    let mut roots = rustls::RootCertStore::empty();
    roots
        .add(rustls::pki_types::CertificateDer::from(trusted.to_vec()))
        .unwrap();
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_root_certificates(roots)
    .with_no_client_auth();
    let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let url = format!("wss://localhost:{port}/link/{ROOM}");
    tungstenite::client_tls_with_config(
        url,
        stream,
        None,
        Some(Connector::Rustls(Arc::new(config))),
    )
    .unwrap()
    .0
}

#[test]
fn two_clients_pass_a_setup_message_over_wss() {
    let (cert, key, der) = certificate();
    let tls = Tls::from_pem(cert.as_bytes(), key.as_bytes()).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let _server = serve_with(listener, Arc::new(|_| {}), Some(tls)).unwrap();

    let mut first = client(port, &der);
    let mut second = client(port, &der);
    for socket in [&mut first, &mut second] {
        let told = socket.read().unwrap().into_text().unwrap();
        assert_eq!(told.as_str(), r#"{"type":"peer"}"#);
    }
    first
        .send(Message::text(r#"{"type":"offer","sdp":"x"}"#))
        .unwrap();
    let got = second.read().unwrap().into_text().unwrap();
    assert_eq!(got.as_str(), r#"{"type":"offer","sdp":"x"}"#);
}

#[test]
fn a_key_that_is_not_pem_is_refused() {
    let (cert, _, _) = certificate();
    let error = Tls::from_pem(cert.as_bytes(), b"not a key").err().unwrap();
    assert!(error.contains("key"), "{error}");
    assert!(Tls::from_pem(b"", b"").is_err());
}
