//! A stand-in for the tile listener: the same tile body over plain HTTP/1.1 on
//! four ports, over TLS offering HTTP/2 on one, and over TLS with HTTP/1.1 only
//! on another. `?d=<ms>` holds a tile back the way an upstream miss does.

use bytes::Bytes;
use http_body_util::Full;
use hyper::body::Incoming;
use hyper::service::service_fn;
use hyper::{Request, Response};
use hyper_util::rt::{TokioExecutor, TokioIo};
use hyper_util::server::conn::auto;
use std::convert::Infallible;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_rustls::TlsAcceptor;

const PLAIN: [u16; 4] = [47610, 47611, 47612, 47613];
const TLS_H2: u16 = 47620;
const TLS_H1: u16 = 47621;

fn body(len: usize) -> Bytes {
    let mut state = 0x9e37_79b9_7f4a_7c15_u64;
    let mut out = Vec::with_capacity(len);
    while out.len() < len {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        out.push(state as u8);
    }
    Bytes::from(out)
}

async fn tile(req: Request<Incoming>) -> Result<Response<Full<Bytes>>, Infallible> {
    let query = req.uri().query().unwrap_or("").to_owned();
    let number = |key: &str, default: u64| {
        query
            .split('&')
            .find_map(|pair| pair.strip_prefix(key)?.strip_prefix('=')?.parse().ok())
            .unwrap_or(default)
    };
    let delay = number("d", 0);
    if delay > 0 {
        tokio::time::sleep(Duration::from_millis(delay)).await;
    }
    let response = Response::builder()
        .header("Content-Type", "application/octet-stream")
        .header("Access-Control-Allow-Origin", "https://veloq.fit")
        .header("Access-Control-Expose-Headers", "X-Proto")
        .header("Cache-Control", "no-store")
        .header("X-Proto", format!("{:?}", req.version()))
        .body(Full::new(body(number("s", 30_000) as usize)))
        .unwrap();
    Ok(response)
}

async fn serve(port: u16, tls: Option<TlsAcceptor>) {
    let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).await.unwrap();
    loop {
        let Ok((stream, _)) = listener.accept().await else { continue };
        let _ = stream.set_nodelay(true);
        let tls = tls.clone();
        tokio::spawn(async move {
            let builder = auto::Builder::new(TokioExecutor::new());
            match tls {
                None => {
                    let _ = builder.serve_connection(TokioIo::new(stream), service_fn(tile)).await;
                }
                Some(acceptor) => {
                    let Ok(stream) = acceptor.accept(stream).await else { return };
                    let _ = builder.serve_connection(TokioIo::new(stream), service_fn(tile)).await;
                }
            }
        });
    }
}

fn acceptor(
    cert: &rustls::pki_types::CertificateDer<'static>,
    key: &[u8],
    alpn: &[&[u8]],
) -> TlsAcceptor {
    let key = rustls::pki_types::PrivateKeyDer::Pkcs8(key.to_vec().into());
    let mut config = rustls::ServerConfig::builder()
        .with_no_client_auth()
        .with_single_cert(vec![cert.clone()], key)
        .unwrap();
    config.alpn_protocols = alpn.iter().map(|name| name.to_vec()).collect();
    TlsAcceptor::from(Arc::new(config))
}

#[tokio::main]
async fn main() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let started = std::time::Instant::now();
    let made = rcgen::generate_simple_self_signed(vec!["127.0.0.1".to_owned()]).unwrap();
    let cert = made.cert.der().clone();
    let key = made.signing_key.serialize_der();
    let print = ring::digest::digest(&ring::digest::SHA256, &cert);
    let hex: String = print.as_ref().iter().map(|byte| format!("{byte:02x}")).collect();
    println!("FP {hex}");
    println!("CERT_MS {:.2}", started.elapsed().as_secs_f64() * 1000.0);

    let mut tasks = Vec::new();
    for port in PLAIN {
        tasks.push(tokio::spawn(serve(port, None)));
    }
    tasks.push(tokio::spawn(serve(TLS_H2, Some(acceptor(&cert, &key, &[b"h2", b"http/1.1"])))));
    tasks.push(tokio::spawn(serve(TLS_H1, Some(acceptor(&cert, &key, &[b"http/1.1"])))));
    println!("READY");
    for task in tasks {
        let _ = task.await;
    }
}
