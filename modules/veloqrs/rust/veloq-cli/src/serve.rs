//! `veloq connect`: serves the connect page the binary carries on the loopback address, and
//! answers the phones the library's browse found.
//!
//! The server binds loopback only and refuses any request whose `Host` is not a loopback name
//! with the port it bound, so another site cannot reach it by rebinding a name to this address.
//! A phone it lists is a candidate address only: the pairing code and the pinned fingerprint still
//! decide trust.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use serde_json::json;
use veloq_link::discovery::Phone;

mod embedded {
    include!(concat!(env!("OUT_DIR"), "/connect_page.rs"));
}

/// The path the page asks for the phones found.
pub const PHONES_PATH: &str = "/local/phones";

/// The port `veloq connect` binds unless told otherwise. The browser keeps the page's pairing keys
/// per origin, so a port that changes each run would start unpaired each run.
pub const DEFAULT_PORT: u16 = 29_171;

/// Finds the phones announcing the link, called once per request to [`PHONES_PATH`].
pub type Phones = Arc<dyn Fn() -> Vec<Phone> + Send + Sync>;

/// The files of the page, by path under its root.
#[derive(Debug, Default)]
pub struct Site {
    files: BTreeMap<String, Vec<u8>>,
}

impl Site {
    #[must_use]
    pub fn new(files: impl IntoIterator<Item = (String, Vec<u8>)>) -> Self {
        Self {
            files: files.into_iter().collect(),
        }
    }

    /// The page built into this binary. Empty when the build found none.
    #[must_use]
    pub fn embedded() -> Self {
        Self::new(
            embedded::FILES
                .iter()
                .map(|(name, body)| ((*name).to_string(), body.to_vec())),
        )
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        !self.files.contains_key("index.html")
    }

    /// The content policy the page's own markup declares.
    fn policy(&self) -> Option<String> {
        let page = String::from_utf8_lossy(self.files.get("index.html")?);
        let at = page.find("Content-Security-Policy")?;
        let rest = &page[at..];
        let start = rest.find("content=\"")? + "content=\"".len();
        let end = rest[start..].find('"')?;
        Some(
            rest[start..start + end]
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" "),
        )
    }
}

/// Binds `addr`, which must be a loopback address.
///
/// # Errors
///
/// When `addr` is not loopback, or the bind fails.
pub fn bind(addr: SocketAddr) -> Result<TcpListener, String> {
    if !addr.ip().is_loopback() {
        return Err(format!(
            "{} is not a loopback address: the page is served on this computer only",
            addr.ip()
        ));
    }
    TcpListener::bind(addr).map_err(|e| format!("could not listen on {addr}: {e}"))
}

/// A reply, before it is written.
#[derive(Debug)]
pub struct Reply {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

fn plain(status: u16, words: &str) -> Reply {
    Reply {
        status,
        headers: vec![
            ("Content-Type", "text/plain; charset=utf-8".into()),
            ("Cache-Control", "no-store".into()),
        ],
        body: words.as_bytes().to_vec(),
    }
}

fn content_type(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "woff2" => "font/woff2",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Whether a file name carries a content hash, `name-<hex>.ext`, so its bytes never change.
fn hashed(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    stem.rsplit_once('-')
        .is_some_and(|(_, hash)| hash.len() >= 6 && hash.bytes().all(|b| b.is_ascii_alphanumeric()))
}

/// Whether `host` is a loopback name with `port`.
fn host_allowed(host: &str, port: u16) -> bool {
    ["127.0.0.1", "localhost", "[::1]"]
        .iter()
        .any(|name| host.eq_ignore_ascii_case(&format!("{name}:{port}")))
}

/// The reply to a request for `target` by `method` carrying `host`, on a server bound to `port`.
pub fn respond(
    site: &Site,
    phones: &dyn Fn() -> Vec<Phone>,
    port: u16,
    method: &str,
    target: &str,
    host: Option<&str>,
) -> Reply {
    if !host.is_some_and(|host| host_allowed(host, port)) {
        return plain(403, "Forbidden: this server answers its own address only.");
    }
    if method != "GET" && method != "HEAD" {
        return plain(405, "Method not allowed.");
    }
    let path = target.split(['?', '#']).next().unwrap_or("/");
    let mut reply = if path == PHONES_PATH {
        let list: Vec<_> = phones()
            .iter()
            .filter_map(|phone| {
                phone.address().map(|address| {
                    json!({
                        "address": address.to_string(),
                        "protocol": phone.protocol,
                        "fingerprint": phone.fingerprint,
                    })
                })
            })
            .collect();
        Reply {
            status: 200,
            headers: vec![
                ("Content-Type", "application/json".into()),
                ("Cache-Control", "no-store".into()),
            ],
            body: serde_json::Value::from(list).to_string().into_bytes(),
        }
    } else {
        let name = if path == "/" {
            "index.html"
        } else {
            path.trim_start_matches('/')
        };
        match site.files.get(name) {
            None if site.is_empty() && name == "index.html" => plain(
                404,
                "This build of veloq carries no connect page. Build the release binary with the page.",
            ),
            None => plain(404, "Not found."),
            Some(body) => {
                let mut headers = vec![
                    ("Content-Type", content_type(name).into()),
                    (
                        "Cache-Control",
                        if hashed(name) {
                            "public, max-age=31536000, immutable".into()
                        } else {
                            "no-cache".into()
                        },
                    ),
                ];
                if name == "index.html"
                    && let Some(policy) = site.policy()
                {
                    headers.push(("Content-Security-Policy", policy));
                }
                Reply {
                    status: 200,
                    headers,
                    body: body.clone(),
                }
            }
        }
    };
    reply
        .headers
        .push(("Referrer-Policy", "no-referrer".into()));
    reply
        .headers
        .push(("X-Content-Type-Options", "nosniff".into()));
    if method == "HEAD" {
        reply.body.clear();
    }
    reply
}

fn write_reply(stream: &mut TcpStream, reply: &Reply, length: usize) -> std::io::Result<()> {
    let reason = match reply.status {
        200 => "OK",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "Bad Request",
    };
    let mut head = format!("HTTP/1.1 {} {reason}\r\n", reply.status);
    for (name, value) in &reply.headers {
        let _ = write!(head, "{name}: {value}\r\n");
    }
    let _ = write!(
        head,
        "Content-Length: {length}\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(&reply.body)?;
    stream.flush()
}

fn handle(mut stream: TcpStream, site: &Site, phones: &dyn Fn() -> Vec<Phone>, port: u16) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut raw = Vec::new();
    let mut chunk = [0_u8; 1024];
    while !raw.windows(4).any(|w| w == b"\r\n\r\n") && raw.len() < 16 * 1024 {
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => raw.extend_from_slice(&chunk[..n]),
        }
    }
    let text = String::from_utf8_lossy(&raw);
    let mut lines = text.split("\r\n");
    let mut first = lines.next().unwrap_or_default().split_whitespace();
    let (Some(method), Some(target)) = (first.next(), first.next()) else {
        let _ = write_reply(&mut stream, &plain(400, "Bad request."), 12);
        return;
    };
    let host = lines.take_while(|line| !line.is_empty()).find_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.eq_ignore_ascii_case("host")
            .then(|| value.trim().to_string())
    });
    let reply = respond(site, phones, port, method, target, host.as_deref());
    let length = if method == "HEAD" {
        site.files
            .get(if target == "/" {
                "index.html"
            } else {
                target.trim_start_matches('/')
            })
            .map_or(reply.body.len(), Vec::len)
    } else {
        reply.body.len()
    };
    let _ = write_reply(&mut stream, &reply, length);
}

/// Serves `listener` until the process ends, one thread to a connection.
///
/// # Errors
///
/// When the listener's address cannot be read.
pub fn serve(listener: &TcpListener, site: &Arc<Site>, phones: &Phones) -> std::io::Result<()> {
    let port = listener.local_addr()?.port();
    for stream in listener.incoming().flatten() {
        let site = Arc::clone(site);
        let phones = Arc::clone(phones);
        thread::spawn(move || handle(stream, &site, &*phones, port));
    }
    Ok(())
}
