//! What a terminal client shares: where the pairing is kept, the clock, and
//! opening a connection, pairing first when this computer has not yet.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use veloq_link::client::{Connection, Error, Hello, offered_addresses};
use veloq_link::endpoints::Endpoints;
use veloq_link::stun::Stun;
use veloq_link::window::wall_seconds;

use crate::flow::{Settings, browse, pair, reconnect_kept};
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

/// What the athlete typed on the command line.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Flags {
    pub phone: Option<SocketAddr>,
    pub relay: Option<String>,
    pub stun: Option<String>,
}

/// The flags `--phone ADDR:PORT`, `--relay URL` and `--stun HOST:PORT`, each in
/// the spaced and the `=` form. Any other argument is refused, so a misspelt
/// flag never runs against the kept address.
pub fn flags(args: &[String]) -> Result<Flags, String> {
    let mut found = Flags::default();
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        let (name, inline) = match arg.split_once('=') {
            Some((name, text)) => (name, Some(text)),
            None => (arg.as_str(), None),
        };
        if !matches!(name, "--phone" | "--relay" | "--stun") {
            return Err(format!("unknown argument: {arg}"));
        }
        let text = match inline {
            Some(text) => text,
            None => rest
                .next()
                .ok_or_else(|| format!("{name} takes a value"))?
                .as_str(),
        };
        match name {
            "--phone" => {
                found.phone = Some(
                    text.parse()
                        .map_err(|_| format!("--phone is not an address and port: {text}"))?,
                );
            }
            "--relay" => found.relay = Some(text.to_owned()),
            _ => found.stun = Some(text.to_owned()),
        }
    }
    Ok(found)
}

/// The address the athlete typed with `--phone`, or none when the flag is
/// absent.
pub fn phone_flag(args: &[String]) -> Result<Option<SocketAddr>, String> {
    flags(args).map(|found| found.phone)
}

/// The address `VELOQ_LINK_PHONE` names, or none when it is unset.
fn env_phone() -> Result<Option<SocketAddr>, String> {
    std::env::var("VELOQ_LINK_PHONE")
        .ok()
        .map(|text| {
            text.parse()
                .map_err(|_| format!("VELOQ_LINK_PHONE is not an address and port: {text}"))
        })
        .transpose()
}

/// Open the connection the state file names, or pair first when it names none.
/// The invitation is drawn on stderr, which leaves stdout to a caller's output.
pub fn open() -> Result<(Connection, Hello), String> {
    let path = state_path();
    let typed = flags(&std::env::args().skip(1).collect::<Vec<_>>())?;
    // A flag beats the environment, which beats the default.
    let env = Endpoints::from_env().map_err(|e| e.to_string())?;
    let endpoints = Endpoints::checked(
        typed.relay.as_deref().or(env.relay.as_deref()),
        typed.stun.as_deref().or(env.stun.as_deref()),
    )
    .map_err(|e| e.to_string())?;
    let settings = Settings {
        addresses: offered_addresses,
        stun: Stun::resolve_named(endpoints.stun_server(), false),
        wait: Duration::from_secs(20),
        name: format!(
            "{} on {}",
            crate::TOOL,
            std::env::var("HOSTNAME").unwrap_or_else(|_| "a computer".into())
        ),
        version: env!("CARGO_PKG_VERSION").into(),
        phone_address: match typed.phone {
            Some(address) => Some(address),
            None => env_phone()?,
        },
        direct_only: std::env::var("VELOQ_LINK_DIRECT_ONLY").is_ok_and(|v| v == "1"),
        direct_wait: crate::flow::DIRECT_WAIT,
        discover_wait: crate::flow::DISCOVER_WAIT,
        lookup: crate::flow::lookup_names,
        endpoints: endpoints.clone(),
    };
    let mut relay = WsRelay {
        base: endpoints.relay_base().into(),
    };
    let shown = |error: Error| error.to_string();
    match Saved::load(&path)? {
        Some(mut saved) => {
            let before = saved.phone_addresses.clone();
            let (connection, hello) =
                reconnect_kept(&mut relay, &settings, &mut saved, &mut browse).map_err(shown)?;
            if saved.phone_addresses != before {
                saved.save(&path)?;
            }
            Ok((connection, hello))
        }
        None => {
            let show = |text: &str| {
                eprintln!("Scan this in Veloq, Linked devices, within two minutes:\n");
                eprintln!("{}", crate::qr::render(text).unwrap_or_else(|e| e));
                eprintln!("{text}"); // what the code carries
            };
            let (saved, connection, hello) =
                pair(&mut relay, &settings, clock().0, show).map_err(shown)?;
            saved.save(&path)?;
            eprintln!("Paired. The pairing is kept in {}.", path.display());
            Ok((connection, hello))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::phone_flag;

    fn args(words: &[&str]) -> Vec<String> {
        words.iter().map(|word| word.to_string()).collect()
    }

    #[test]
    fn a_typed_address_is_read_from_the_phone_flag_in_either_form() {
        let typed = "192.0.2.20:29170".parse().unwrap();
        assert_eq!(
            phone_flag(&args(&["--phone", "192.0.2.20:29170"])),
            Ok(Some(typed))
        );
        assert_eq!(
            phone_flag(&args(&["--phone=192.0.2.20:29170"])),
            Ok(Some(typed))
        );
        assert_eq!(
            phone_flag(&args(&["--phone", "[2001:db8::7]:29170"])),
            Ok(Some("[2001:db8::7]:29170".parse().unwrap()))
        );
    }

    #[test]
    fn the_relay_and_stun_flags_are_read_beside_the_phone_in_either_form() {
        let found = super::flags(&args(&[
            "--relay",
            "ws://203.0.113.5:8787/link/",
            "--stun=203.0.113.9:3478",
        ]))
        .unwrap();
        assert_eq!(found.relay.as_deref(), Some("ws://203.0.113.5:8787/link/"));
        assert_eq!(found.stun.as_deref(), Some("203.0.113.9:3478"));
        assert_eq!(found.phone, None);
        assert!(
            super::flags(&args(&["--relay"]))
                .unwrap_err()
                .contains("--relay")
        );
    }

    #[test]
    fn no_flag_names_no_address() {
        assert_eq!(phone_flag(&args(&[])), Ok(None));
    }

    #[test]
    fn a_value_that_is_not_an_address_and_port_is_refused_naming_it() {
        for text in [
            "192.0.2.20",
            "not-an-address",
            "192.0.2.20:65536",
            "192.0.2.20:",
        ] {
            let error = phone_flag(&args(&["--phone", text])).unwrap_err();
            assert!(error.contains(text), "{error}");
        }
    }

    #[test]
    fn a_flag_with_no_value_is_refused() {
        assert!(
            phone_flag(&args(&["--phone"]))
                .unwrap_err()
                .contains("--phone")
        );
    }

    #[test]
    fn an_unknown_argument_is_refused_naming_it() {
        let error = phone_flag(&args(&["--phnoe", "192.0.2.20:29170"])).unwrap_err();
        assert!(error.contains("--phnoe"), "{error}");
    }
}
