//! Scenario: `veloq connect` serves the page it carries on loopback and answers the phones the
//! library's browse found.
//!
//! Expected behaviour: `/` answers the page with its content policy; `/local/phones` answers the
//! phones as JSON; a request whose `Host` is not the bound loopback name and port is refused with
//! 403; binding any address but loopback is refused.

use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::sync::Arc;
use std::thread;

use veloq_cli::serve::{Phones, Site, bind, serve};
use veloq_link::discovery::Phone;

const POLICY: &str = "default-src 'none'; script-src 'self'; connect-src 'self'";

fn page() -> Vec<u8> {
    format!(
        "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"{POLICY}\"><title>t</title>"
    )
    .into_bytes()
}

fn phone() -> Phone {
    Phone {
        addresses: vec![IpAddr::V4(Ipv4Addr::new(192, 0, 2, 10))],
        port: 29_170,
        protocol: 4,
        salt: "0123456789abcdef0123456789abcdef".into(),
        fingerprint: "0123456789abcdef".into(),
    }
}

fn start() -> SocketAddr {
    let listener = bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))).expect("bind");
    let at = listener.local_addr().expect("addr");
    let site = Site::new([
        ("index.html".to_string(), page()),
        ("boot-abc123.js".to_string(), b"export {}".to_vec()),
    ]);
    let phones: Phones = Arc::new(|| vec![phone()]);
    thread::spawn(move || serve(&listener, &Arc::new(site), &phones));
    at
}

fn get(at: SocketAddr, path: &str, host: &str) -> (u16, String, Vec<u8>) {
    let mut stream = TcpStream::connect(at).expect("connect");
    write!(
        stream,
        "GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"
    )
    .unwrap();
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).expect("read");
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("head");
    let head = String::from_utf8_lossy(&raw[..split]).into_owned();
    let status = head.split_whitespace().nth(1).unwrap().parse().unwrap();
    (status, head, raw[split + 4..].to_vec())
}

#[test]
fn the_root_answers_the_embedded_page_with_its_content_policy() {
    let at = start();
    let (status, head, body) = get(at, "/", &at.to_string());
    assert_eq!(status, 200);
    assert_eq!(body, page());
    assert!(
        head.contains(&format!("Content-Security-Policy: {POLICY}")),
        "{head}"
    );
    assert!(head.contains("Cache-Control: no-cache"), "{head}");
}

#[test]
fn a_hashed_file_is_cached_for_good_and_an_unknown_path_is_not_found() {
    let at = start();
    let (status, head, _) = get(at, "/boot-abc123.js", &at.to_string());
    assert_eq!(status, 200);
    assert!(head.contains("immutable"), "{head}");
    assert!(head.contains("text/javascript"), "{head}");
    assert_eq!(get(at, "/nothing", &at.to_string()).0, 404);
}

#[test]
fn the_phones_found_are_answered_as_candidate_addresses_only() {
    let at = start();
    let (status, head, body) = get(at, "/local/phones", &at.to_string());
    assert_eq!(status, 200);
    assert!(head.contains("no-store"), "{head}");
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json,
        serde_json::json!([{
            "address": "192.0.2.10:29170",
            "protocol": 4,
            "fingerprint": "0123456789abcdef",
        }])
    );
}

#[test]
fn a_foreign_host_is_refused_whatever_the_path() {
    let at = start();
    for host in [
        "evil.example",
        "evil.example:80",
        &format!("rebind.example:{}", at.port()),
    ] {
        assert_eq!(get(at, "/", host).0, 403, "{host}");
        assert_eq!(get(at, "/local/phones", host).0, 403, "{host}");
    }
    assert_eq!(get(at, "/", &format!("localhost:{}", at.port())).0, 200);
}

#[test]
fn only_loopback_can_be_bound() {
    assert!(bind(SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0))).is_err());
    assert!(bind(SocketAddr::from((Ipv4Addr::new(192, 0, 2, 1), 0))).is_err());
    assert!(bind(SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, 0))).is_ok());
}
