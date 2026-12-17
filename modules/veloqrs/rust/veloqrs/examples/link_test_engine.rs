//! The engine serving the link on loopback, for the tests of clients written in
//! other languages.
//!
//! It opens a fresh library in the folder given as its one argument, with the
//! app in front, and accepts every pairing prompt granting what the client
//! asked. It prints `ready PORT` once started, the port the direct listener
//! binds on 127.0.0.1 when a pairing opens it, and answers each line on stdin
//! with one line on stdout. Nothing listens until a pairing is open, because
//! the direct listener is closed while neither a link nor a pairing exists:
//!
//! - `invite TEXT`: the athlete scans the invitation TEXT, which opens the
//!   pairing and the direct listener. Answers `listening ADDRESS:PORT`, the
//!   address the listener bound, which is `ready`'s port unless that port was
//!   taken.
//! - `background`: the app leaves the front, ending every connection.
//! - `disconnect`: the athlete disconnects every client on the phone.
//! - `connected`: answers `connected N`, the number of clients connected.
//! - `front`: the app comes back; answers `listening ADDRESS:PORT` while the
//!   listener is wanted.
//! - `ride PATH START [SECONDS]`: writes a ride starting at START, Unix
//!   seconds, lasting SECONDS (half an hour unless given), as a FIT file at PATH.
//! - `quit`: ends the process.
//!
//! A refusal answers `error REASON`.

use std::io::{BufRead, Write};
use std::net::IpAddr;
use std::time::Duration;

use veloq_link::pairing::DIRECT_PORT;
use veloqrs::fit::recording::{FfiRecordingFit, FfiRecordingStreams};
use veloqrs::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work;
use veloqrs::remote::DisconnectReason;
use veloqrs::remote::service::{
    begin_pairing, confirm_pairing_granting, connected_clients, direct_listen_on, disconnect,
    pairing_ask, set_in_front,
};

fn loopback() -> Result<Vec<IpAddr>, String> {
    Ok(vec![IpAddr::from([127, 0, 0, 1])])
}

/// The port the listener asks for first. The listener binds it, or the next
/// free port, so the address `invite` answers is the one to dial.
fn ready() -> String {
    format!("ready {DIRECT_PORT}")
}

fn listening() -> String {
    match direct_listen_on(true, loopback) {
        Some(address) => format!("listening {address}"),
        None => "error the direct listener did not open".into(),
    }
}

/// A ride of `seconds` along a meridian with heart rate, power and cadence.
fn ride(start_unix: i64, seconds: usize) -> Vec<u8> {
    let time: Vec<f64> = (0..seconds).map(|at| at as f64).collect();
    let each = |value: &dyn Fn(f64) -> f64| time.iter().map(|at| value(*at)).collect::<Vec<_>>();
    FfiRecordingFit {
        activity_type: "Ride".into(),
        start_unix_millis: start_unix as f64 * 1000.0,
        streams: FfiRecordingStreams {
            latitude: each(&|at| 46.5 + at * 0.00005),
            longitude: each(&|_| 6.6),
            altitude: each(&|at| 400.0 + (at / 60.0).sin() * 5.0),
            heartrate: each(&|at| 130.0 + (at / 90.0).sin() * 10.0),
            power: time
                .iter()
                .map(|at| Some(180.0 + (at / 30.0).sin() * 40.0))
                .collect(),
            cadence: each(&|_| 88.0),
            speed: each(&|_| 5.5),
            distance: each(&|at| at * 5.5),
            time: time.clone(),
        },
        laps: Vec::new(),
        paused_seconds: 0.0,
    }
    .to_fit()
}

fn answer(line: &str) -> Option<String> {
    let (command, rest) = line.split_once(' ').unwrap_or((line, ""));
    Some(match command {
        "invite" => match begin_pairing(rest) {
            Ok(_) => listening(),
            Err(refusal) => format!("error {refusal:?}"),
        },
        "background" => {
            set_in_front(false);
            disconnect(None, DisconnectReason::Background);
            "ok".into()
        }
        "disconnect" => {
            disconnect(None, DisconnectReason::Disconnected);
            "ok".into()
        }
        "connected" => format!("connected {}", connected_clients().len()),
        "front" => {
            set_in_front(true);
            listening()
        }
        "ride" => {
            let mut words = rest.split_whitespace();
            let path = words.next();
            let start = words.next().and_then(|start| start.parse().ok());
            let seconds = words
                .next()
                .map_or(Some(1_800), |seconds| seconds.parse().ok());
            match (path, start, seconds) {
                (Some(path), Some(start), Some(seconds)) => {
                    match std::fs::write(path, ride(start, seconds)) {
                        Ok(()) => "ok".into(),
                        Err(error) => format!("error {error}"),
                    }
                }
                _ => "error ride takes a path, a start and a length in seconds".into(),
            }
        }
        "quit" => return None,
        _ => format!("error unknown command {command}"),
    })
}

fn main() {
    let Some(folder) = std::env::args().nth(1) else {
        eprintln!("usage: link_test_engine FOLDER");
        std::process::exit(2);
    };
    let database = std::path::Path::new(&folder).join("engine.db");
    if !persistent_engine_init_without_owed_work(database.to_string_lossy().into_owned()) {
        eprintln!("the engine did not open {}", database.display());
        std::process::exit(1);
    }
    set_in_front(true);
    std::thread::spawn(|| {
        loop {
            if let Some(ask) = pairing_ask() {
                let _ = confirm_pairing_granting(true, &ask.scope);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    });
    let mut out = std::io::stdout();
    let _ = writeln!(out, "{}", ready());
    let _ = out.flush();
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let Some(reply) = answer(line.trim()) else {
            break;
        };
        let _ = writeln!(out, "{reply}");
        let _ = out.flush();
    }
    disconnect(None, DisconnectReason::Disconnected);
}
