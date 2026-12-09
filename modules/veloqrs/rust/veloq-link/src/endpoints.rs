//! The relay and STUN addresses a link uses.
//!
//! Both default to Veloq's own. An athlete who runs a relay of their own names
//! it, and an invitation carries the choice to the phone so both ends meet
//! at the same place. Only the shape is checked here: whether the address
//! answers is for the connection to find out.

use serde_json::{Map, Value};

use crate::{RELAY, stun};

/// The longest address an invitation carries.
pub const MAX_ADDRESS: usize = 200;

/// The addresses a link names, each none while it follows the default.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Endpoints {
    /// A WebSocket address ending in `/`, to which a room id is appended.
    pub relay: Option<String>,
    /// A STUN server as `host:port`.
    pub stun: Option<String>,
}

/// Why an address was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    Relay(String),
    Stun(String),
}

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Relay(text) => write!(
                f,
                "the relay is not a ws:// or wss:// address ending in /: {text}"
            ),
            Self::Stun(text) => write!(f, "the STUN server is not host:port: {text}"),
        }
    }
}

impl std::error::Error for Refused {}

/// A relay address: `ws://` or `wss://`, a host, and a path ending in `/`.
pub fn valid_relay(text: &str) -> bool {
    let rest = text
        .strip_prefix("wss://")
        .or_else(|| text.strip_prefix("ws://"));
    text.len() <= MAX_ADDRESS
        && rest.is_some_and(|rest| {
            rest.ends_with('/')
                && !rest.starts_with('/')
                && rest.bytes().all(|b| b.is_ascii_graphic())
                && !rest.contains(['?', '#'])
        })
}

/// A STUN server: a host name or address, a colon and a port.
pub fn valid_stun(text: &str) -> bool {
    let Some((host, port)) = text.rsplit_once(':') else {
        return false;
    };
    let bracketed = host
        .strip_prefix('[')
        .and_then(|inner| inner.strip_suffix(']'));
    let host = bracketed.unwrap_or(host);
    text.len() <= MAX_ADDRESS
        && port.parse::<u16>().is_ok_and(|port| port > 0)
        && !host.is_empty()
        && host.bytes().all(|b| {
            b.is_ascii_alphanumeric()
                || matches!(b, b'.' | b'-')
                || (b == b':' && bracketed.is_some())
        })
}

fn pick(text: Option<&str>) -> Option<&str> {
    text.map(str::trim).filter(|t| !t.is_empty())
}

impl Endpoints {
    /// Endpoints from what a person typed, each blank meaning the default.
    pub fn checked(relay: Option<&str>, stun: Option<&str>) -> Result<Self, Refused> {
        let relay = pick(relay);
        let stun = pick(stun);
        if let Some(text) = relay
            && !valid_relay(text)
        {
            return Err(Refused::Relay(text.into()));
        }
        if let Some(text) = stun
            && !valid_stun(text)
        {
            return Err(Refused::Stun(text.into()));
        }
        Ok(Self {
            relay: relay.map(Into::into),
            stun: stun.map(Into::into),
        })
    }

    /// The endpoints the environment names: `VELOQ_RELAY` and `VELOQ_STUN`.
    pub fn from_env() -> Result<Self, Refused> {
        let relay = std::env::var("VELOQ_RELAY").ok();
        let stun = std::env::var("VELOQ_STUN").ok();
        Self::checked(relay.as_deref(), stun.as_deref())
    }

    /// Endpoints read from an invitation's fields. A field that is not an
    /// address of the right shape refuses the whole invitation, since a phone
    /// that fell back to the default would meet the client nowhere.
    pub fn from_fields(fields: &Map<String, Value>) -> Result<Self, Refused> {
        let read = |key: &str| fields.get(key).map(|v| v.as_str().unwrap_or_default());
        Self::checked(read("relay"), read("stun"))
    }

    /// Whether neither address is set.
    pub fn is_default(&self) -> bool {
        self.relay.is_none() && self.stun.is_none()
    }

    /// The relay address a room id is appended to.
    pub fn relay_base(&self) -> &str {
        self.relay.as_deref().unwrap_or(RELAY)
    }

    /// The STUN server to resolve.
    pub fn stun_server(&self) -> &str {
        self.stun.as_deref().unwrap_or(stun::SERVER)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_relay_must_be_a_websocket_address_ending_in_a_slash() {
        for good in ["wss://relay.example.org/link/", "ws://203.0.113.5:8787/"] {
            assert!(valid_relay(good), "{good}");
        }
        for bad in [
            "https://relay.example.org/link/",
            "wss://relay.example.org/link",
            "wss:///link/",
            "wss://relay.example.org/link/?x=1",
            "wss://relay example.org/",
            "",
        ] {
            assert!(!valid_relay(bad), "{bad}");
        }
    }

    #[test]
    fn a_stun_server_must_be_a_host_and_a_port() {
        for good in [
            "stun.example.org:3478",
            "203.0.113.9:3478",
            "[2001:db8::1]:3478",
        ] {
            assert!(valid_stun(good), "{good}");
        }
        for bad in [
            "stun:stun.example.org:3478",
            "stun.example.org",
            "x:0",
            ":3478",
            "a b:1",
        ] {
            assert!(!valid_stun(bad), "{bad}");
        }
    }

    #[test]
    fn blank_means_the_default_and_a_bad_address_is_named() {
        let blank = Endpoints::checked(Some(" "), None).unwrap();
        assert!(blank.is_default());
        assert_eq!(blank.relay_base(), RELAY);
        assert_eq!(blank.stun_server(), stun::SERVER);
        let error = Endpoints::checked(Some("nope"), None).unwrap_err();
        assert!(error.to_string().contains("nope"));
    }
}
