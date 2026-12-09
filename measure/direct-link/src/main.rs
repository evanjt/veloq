//! A stand-in for the phone's side of a link that connects with no signalling.
//!
//! It listens on one fixed UDP port with ICE credentials derived from a shared
//! secret, as an ICE-lite agent that only answers connectivity checks. A client
//! that holds the secret builds the remote description itself from the
//! credentials, the certificate fingerprint and the address, and no offer or
//! answer travels anywhere. The first connectivity check names the client's
//! username fragment, which is all this side needs of the client's credentials,
//! since an ICE-lite agent sends no checks of its own.
//!
//! One JSON line goes to stdout for each thing that happens.
//!
//!     direct-link-probe 192.0.2.20:47800 <64 hex secret> --pin "sha-256 AA:BB:…"
//!
//! Bind the address the client is given, not every address: a reply has to
//! leave from the address the check was sent to.

use std::io::ErrorKind;
use std::net::{SocketAddr, UdpSocket};
use std::time::{Duration, Instant};

use str0m::channel::ChannelId;
use str0m::config::Fingerprint;
use str0m::ice::IceCreds;
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event, Input, Output, Rtc, RtcConfig};
use veloq_link::digest::hmac_sha256;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(text.get(at..at + 2)?, 16).ok())
        .collect()
}

/// The username fragment and password both ends derive. Hex, because an ICE
/// credential takes letters, digits, `+` and `/` only.
fn credentials(secret: &[u8]) -> IceCreds {
    let ufrag = hmac_sha256(secret, &[b"veloq link direct ufrag"]);
    let pass = hmac_sha256(secret, &[b"veloq link direct pwd"]);
    IceCreds {
        ufrag: hex(&ufrag[..8]),
        pass: hex(&pass),
    }
}

/// The two halves of the USERNAME of a STUN binding request, or nothing when
/// the datagram is not one.
fn binding_username(datagram: &[u8]) -> Option<(String, String)> {
    if datagram.len() < 20 || datagram[..2] != [0x00, 0x01] {
        return None;
    }
    if datagram[4..8] != [0x21, 0x12, 0xA4, 0x42] {
        return None;
    }
    let length = usize::from(u16::from_be_bytes([datagram[2], datagram[3]]));
    let mut rest = datagram.get(20..20 + length)?;
    while rest.len() >= 4 {
        let kind = u16::from_be_bytes([rest[0], rest[1]]);
        let size = usize::from(u16::from_be_bytes([rest[2], rest[3]]));
        let value = rest.get(4..4 + size)?;
        if kind == 0x0006 {
            let text = std::str::from_utf8(value).ok()?;
            let (local, remote) = text.split_once(':')?;
            return Some((local.to_owned(), remote.to_owned()));
        }
        rest = rest.get(4 + size.div_ceil(4) * 4..)?;
    }
    None
}

struct Served {
    rtc: Rtc,
    begun: Instant,
    channel: Option<ChannelId>,
}

fn serve(
    local: SocketAddr,
    creds: &IceCreds,
    remote_ufrag: String,
    cert: &str0m::config::DtlsCert,
    pin: &Fingerprint,
) -> Served {
    let mut rtc = RtcConfig::new()
        .set_dtls_cert(cert.clone())
        .set_ice_lite(true)
        .set_local_ice_credentials(creds.clone())
        .build(Instant::now());
    rtc.add_local_candidate(Candidate::host(local, "udp").expect("a host candidate"));
    let mut api = rtc.direct_api();
    // The password is never used: an ICE-lite agent sends no checks.
    api.set_remote_ice_credentials(IceCreds {
        ufrag: remote_ufrag,
        pass: "unused-by-an-ice-lite-agent".into(),
    });
    api.set_remote_fingerprint(pin.clone());
    api.set_ice_controlling(false);
    // PROBE_DTLS_ACTIVE makes this side send the first DTLS message, for a
    // description that says `a=setup:active`.
    let active = std::env::var_os("PROBE_DTLS_ACTIVE").is_some();
    api.start_dtls(active).expect("dtls");
    api.start_sctp(active);
    Served {
        rtc,
        begun: Instant::now(),
        channel: None,
    }
}

/// The address of this machine that a datagram from `source` arrived at: the
/// one the system routes back to it from. A socket bound to every address does
/// not say which one a datagram came in on.
fn arrived_at(bound: SocketAddr, source: SocketAddr) -> SocketAddr {
    if !bound.ip().is_unspecified() {
        return bound;
    }
    let any: SocketAddr = if source.is_ipv4() {
        "0.0.0.0:0".parse().expect("an address")
    } else {
        "[::]:0".parse().expect("an address")
    };
    let route = UdpSocket::bind(any).and_then(|probe| {
        probe.connect(source)?;
        probe.local_addr()
    });
    route.map_or(bound, |address| SocketAddr::new(address.ip(), bound.port()))
}

fn main() {
    let mut args = std::env::args().skip(1);
    let bind: SocketAddr = args
        .next()
        .and_then(|text| text.parse().ok())
        .expect("a bind address");
    let secret = args.next().and_then(|text| unhex(&text)).expect("a secret");
    let pin: Fingerprint = match (args.next().as_deref(), args.next()) {
        (Some("--pin"), Some(value)) => value.parse().expect("a fingerprint"),
        _ => panic!("--pin <the client's certificate fingerprint>"),
    };

    str0m::crypto::from_feature_flags().install_process_default();
    let cert = str0m::crypto::from_feature_flags()
        .dtls_provider
        .generate_certificate()
        .expect("a certificate");
    let creds = credentials(&secret);
    let socket = UdpSocket::bind(bind).expect("bind");
    let local = socket.local_addr().expect("local address");
    println!(
        "{{\"listening\":\"{local}\",\"ufrag\":\"{}\",\"pwd\":\"{}\",\"fingerprint\":\"{}\"}}",
        creds.ufrag,
        creds.pass,
        veloq_link::pairing::fingerprint_of(&cert.certificate),
    );

    // With PROBE_TRACE set, every datagram in and out is listed by its length
    // and first byte: 0 or 1 is STUN, 20 to 63 is DTLS.
    let trace = std::env::var_os("PROBE_TRACE").is_some();
    let mut served: Option<Served> = None;
    let mut ignored = 0u64;
    let mut buf = vec![0u8; 2000];
    loop {
        let mut wait = Duration::from_secs(1);
        if let Some(current) = served.as_mut() {
            if !current.rtc.is_alive() {
                println!("{{\"ended\":true}}");
                served = None;
                continue;
            }
            match current.rtc.poll_output() {
                Ok(Output::Timeout(at)) => {
                    wait = at
                        .saturating_duration_since(Instant::now())
                        .min(Duration::from_secs(1));
                }
                Ok(Output::Transmit(out)) => {
                    if trace {
                        println!("{{\"sent\":{},\"first\":{}}}", out.contents.len(), out.contents[0]);
                    }
                    let _ = socket.send_to(&out.contents, out.destination);
                    continue;
                }
                Ok(Output::Event(event)) => {
                    let ms = current.begun.elapsed().as_secs_f64() * 1000.0;
                    match event {
                        Event::Connected => {
                            let presented = current
                                .rtc
                                .direct_api()
                                .remote_dtls_fingerprint()
                                .map(ToString::to_string)
                                .unwrap_or_default();
                            println!("{{\"connected_ms\":{ms:.1},\"presented\":\"{presented}\"}}");
                        }
                        Event::ChannelOpen(id, label) => {
                            current.channel = Some(id);
                            println!("{{\"channel_open_ms\":{ms:.1},\"label\":\"{label}\"}}");
                        }
                        Event::ChannelData(data) => {
                            let text = String::from_utf8_lossy(&data.data).into_owned();
                            println!("{{\"data_ms\":{ms:.1},\"bytes\":{}}}", data.data.len());
                            if let Some(mut channel) = current.rtc.channel(data.id) {
                                let _ = channel.write(false, format!("echo:{text}").as_bytes());
                            }
                        }
                        Event::IceConnectionStateChange(state) => {
                            println!("{{\"ice_ms\":{ms:.1},\"state\":\"{state:?}\"}}");
                        }
                        _ => {}
                    }
                    continue;
                }
                Err(error) => {
                    println!("{{\"refused\":\"{error}\",\"ignored\":{ignored}}}");
                    served = None;
                    continue;
                }
            }
        }
        if wait.is_zero() {
            if let Some(current) = served.as_mut() {
                let _ = current.rtc.handle_input(Input::Timeout(Instant::now()));
            }
            continue;
        }
        socket.set_read_timeout(Some(wait)).expect("timeout");
        buf.resize(2000, 0);
        match socket.recv_from(&mut buf) {
            Ok((n, source)) => {
                buf.truncate(n);
                let local = arrived_at(local, source);
                let Ok(contents) = buf.as_slice().try_into() else {
                    ignored += 1;
                    continue;
                };
                let input = Input::Receive(
                    Instant::now(),
                    Receive {
                        proto: Protocol::Udp,
                        source,
                        destination: local,
                        contents,
                    },
                );
                if let Some(current) = served.as_mut()
                    && current.rtc.accepts(&input)
                {
                    if trace {
                        println!("{{\"received\":{n},\"first\":{}}}", buf.first().copied().unwrap_or(0));
                    }
                    if let Err(error) = current.rtc.handle_input(input) {
                        println!("{{\"refused\":\"{error}\",\"ignored\":{ignored}}}");
                        served = None;
                    }
                    continue;
                }
                // Not for the connection held. Only a binding request under
                // this side's own username fragment, whose integrity verifies
                // under its own password, starts another.
                let Some((to, from)) = binding_username(&buf) else {
                    ignored += 1;
                    println!("{{\"ignored\":{ignored},\"why\":\"not a binding request\",\"bytes\":{n}}}");
                    continue;
                };
                if to != creds.ufrag {
                    ignored += 1;
                    println!("{{\"ignored\":{ignored},\"why\":\"another username\"}}");
                    continue;
                }
                let mut fresh = serve(local, &creds, from, &cert, &pin);
                if !fresh.rtc.accepts(&input) {
                    ignored += 1;
                    println!("{{\"ignored\":{ignored},\"why\":\"integrity\"}}");
                    continue;
                }
                println!("{{\"check_from\":\"{source}\"}}");
                let _ = fresh.rtc.handle_input(input);
                served = Some(fresh);
            }
            Err(error) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                if let Some(current) = served.as_mut() {
                    let _ = current.rtc.handle_input(Input::Timeout(Instant::now()));
                }
            }
            Err(error) => panic!("socket: {error}"),
        }
    }
}
