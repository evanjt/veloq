//! What both terminal tools share: where the pairing is kept, the clock, and
//! opening a connection, pairing first when this computer has not yet.

use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use veloq_link::client::{Connection, Error, Hello, local_address};
use veloq_link::stun::Stun;
use veloq_link::window::wall_seconds;

use crate::flow::{Settings, pair, reconnect};
use crate::saved::Saved;
use crate::ws::WsRelay;

/// Where the pairing is kept: `$VELOQ_LINK_STATE`, else `veloq-link.json` in the
/// user's config directory.
pub fn state_path() -> PathBuf {
    if let Some(path) = std::env::var_os("VELOQ_LINK_STATE") {
        return path.into();
    }
    let config = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
        .unwrap_or_default();
    config.join("veloq-link.json")
}

/// The local zone's offset from UTC in seconds, from `$VELOQ_UTC_OFFSET_SECONDS`
/// or else `date +%z`. Zero when neither says: the std library has no zone.
fn utc_offset() -> i64 {
    if let Some(set) = std::env::var("VELOQ_UTC_OFFSET_SECONDS")
        .ok()
        .and_then(|v| v.parse().ok())
    {
        return set;
    }
    let out = std::process::Command::new("date").arg("+%z").output().ok();
    let text = out
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .unwrap_or_default();
    let text = text.trim();
    let (sign, rest) = text.split_at(text.len().min(1));
    match (
        rest.get(..2).and_then(|h| h.parse::<i64>().ok()),
        rest.get(2..4).and_then(|m| m.parse::<i64>().ok()),
    ) {
        (Some(hours), Some(minutes)) => {
            (hours * 3600 + minutes * 60) * if sign == "-" { -1 } else { 1 }
        }
        _ => 0,
    }
}

/// The clock: seconds since the epoch, and as wall-clock seconds in this zone.
pub fn clock() -> (i64, i64) {
    let utc = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64);
    (utc, wall_seconds(utc, utc_offset()))
}

/// Open the connection the state file names, or pair first when it names none.
/// The invitation is drawn on stderr, which leaves stdout to a caller's output.
pub fn open() -> Result<(Connection, Hello), String> {
    let path = state_path();
    let settings = Settings {
        bind: local_address(),
        stun: Stun::resolve_default(false),
        wait: Duration::from_secs(20),
        name: format!(
            "{} on {}",
            crate::TOOL,
            std::env::var("HOSTNAME").unwrap_or_else(|_| "a computer".into())
        ),
        version: env!("CARGO_PKG_VERSION").into(),
    };
    let mut relay = WsRelay {
        base: veloq_link::RELAY.into(),
    };
    let shown = |error: Error| error.to_string();
    match Saved::load(&path)? {
        Some(saved) => reconnect(&mut relay, &settings, &saved).map_err(shown),
        None => {
            let show = |text: &str| {
                eprintln!("Scan this in Veloq, Linked devices, within two minutes:\n");
                eprintln!("{}", crate::qr::render(text).unwrap_or_else(|e| e));
            };
            let (saved, connection, hello) =
                pair(&mut relay, &settings, clock().0, show).map_err(shown)?;
            saved.save(&path)?;
            eprintln!("Paired. The pairing is kept in {}.", path.display());
            Ok((connection, hello))
        }
    }
}
