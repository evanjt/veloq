//! Run a relay of your own: `veloq-link-relay [--listen ADDR:PORT]`.
//!
//! It joins a phone and a client long enough to swap the offer, the answer and
//! their ICE candidates, and keeps nothing. It speaks plain WebSocket at
//! `/link/<room>`, so put a TLS proxy in front of it to offer `wss`. Point
//! clients at it with `--relay` or `VELOQ_RELAY`, and the phone follows through
//! the invitation.

use std::net::TcpListener;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let listen = match args.as_slice() {
        [] => "0.0.0.0:8787".to_owned(),
        [flag, value] if flag == "--listen" => value.clone(),
        [one] if one.starts_with("--listen=") => one["--listen=".len()..].to_owned(),
        _ => return fail("usage: veloq-link-relay [--listen ADDR:PORT]"),
    };
    let listener = match TcpListener::bind(&listen) {
        Ok(listener) => listener,
        Err(error) => return fail(&format!("could not listen on {listen}: {error}")),
    };
    eprintln!(
        "Relay listening on ws://{listen}{}",
        veloq_link::relay::PATH
    );
    if let Err(error) = veloq_link::relay::serve_forever(listener) {
        fail(&error.to_string());
    }
}

fn fail(words: &str) {
    eprintln!("{words}");
    std::process::exit(1);
}
