//! Where the pairing is kept, how the command reaches the phone, and pairing
//! this computer once.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::time::Duration;

use veloq_link::client::{Connection, Error, Hello, offered_addresses};
use veloq_link::driver::Connector;
use veloq_link::endpoints::Endpoints;
use veloq_link::stun::Stun;
use veloq_link_example::flow::{Settings, browse, pair_asking, reconnect_kept};
use veloq_link_example::relay::Relay;
use veloq_link_example::saved::Saved;

/// How long one ask may take, and how long a relayed setup waits for the phone.
pub const ASK_WAIT: Duration = Duration::from_secs(20);

/// Where the pairing is kept: `$VELOQ_STATE`, else `veloq/pairing.json` in the
/// user's configuration directory.
#[must_use]
pub fn state_path() -> PathBuf {
    if let Some(path) = std::env::var_os("VELOQ_STATE") {
        return path.into();
    }
    config_dir().join("veloq").join("pairing.json")
}

fn config_dir() -> PathBuf {
    let from = |name: &str| std::env::var_os(name).map(PathBuf::from);
    if cfg!(windows) {
        return from("APPDATA").unwrap_or_default();
    }
    from("XDG_CONFIG_HOME")
        .or_else(|| {
            let home = from("HOME")?;
            Some(if cfg!(target_os = "macos") {
                home.join("Library").join("Application Support")
            } else {
                home.join(".config")
            })
        })
        .unwrap_or_default()
}

/// How the athlete asked to reach the phone: the flags every subcommand takes.
#[derive(Debug, Clone, Default)]
pub struct Reach {
    /// The phone's direct listener, tried before the relay.
    pub phone: Option<SocketAddr>,
    /// A relay of the athlete's own, in place of the default.
    pub relay: Option<String>,
    /// A STUN server of the athlete's own, in place of the default.
    pub stun: Option<String>,
    /// Never use the relay.
    pub direct_only: bool,
}

impl Reach {
    /// The settings a pairing or a reconnect runs with, and the endpoints the
    /// relay client is pointed at. A flag beats the environment, which beats
    /// the default.
    ///
    /// # Errors
    ///
    /// When a relay or STUN address, given or in the environment, is refused.
    pub fn settings(&self) -> Result<(Settings, Endpoints), String> {
        let env = Endpoints::from_env().map_err(|e| e.to_string())?;
        let endpoints = Endpoints::checked(
            self.relay.as_deref().or(env.relay.as_deref()),
            self.stun.as_deref().or(env.stun.as_deref()),
        )
        .map_err(|e| e.to_string())?;
        let host = std::env::var("HOSTNAME")
            .or_else(|_| std::env::var("COMPUTERNAME"))
            .unwrap_or_else(|_| "a computer".into());
        let settings = Settings {
            addresses: offered_addresses,
            stun: Stun::resolve_named(endpoints.stun_server(), false),
            wait: ASK_WAIT,
            name: format!("veloq on {host}"),
            version: env!("CARGO_PKG_VERSION").into(),
            phone_address: self.phone,
            direct_only: self.direct_only,
            direct_wait: veloq_link_example::flow::DIRECT_WAIT,
            discover_wait: veloq_link_example::flow::DISCOVER_WAIT,
            endpoints: endpoints.clone(),
        };
        Ok((settings, endpoints))
    }
}

/// The paired phone, reached again on every connect in the order
/// `reconnect_kept` owns. Addresses that worked are written back to the
/// pairing file.
pub struct Link<R: Relay> {
    relay: R,
    settings: Settings,
    saved: Saved,
    path: Option<PathBuf>,
}

impl<R: Relay> Link<R> {
    /// A link through `relay` with the pairing `saved`, written back to `path`
    /// when the phone moves, or kept in memory when `path` is none.
    pub fn new(relay: R, settings: Settings, saved: Saved, path: Option<PathBuf>) -> Self {
        Self {
            relay,
            settings,
            saved,
            path,
        }
    }
}

impl<R: Relay> Connector for Link<R> {
    fn connect(&mut self) -> Result<Connection, Error> {
        let before = self.saved.phone_addresses.clone();
        let (connection, _) = reconnect_kept(
            &mut self.relay,
            &self.settings,
            &mut self.saved,
            &mut browse,
        )?;
        if self.saved.phone_addresses != before
            && let Some(path) = &self.path
        {
            // A pairing that cannot be written again still connects; the next
            // run tries the old address first and falls back to the relay.
            let _ = self.saved.save(path);
        }
        Ok(connection)
    }
}

/// The pairing kept at `path`.
///
/// # Errors
///
/// A message saying to pair first when there is none, or why the file could
/// not be read.
pub fn load(path: &Path) -> Result<Saved, String> {
    Saved::load(path)?.ok_or_else(|| {
        format!(
            "This computer is not paired with a phone: run `veloq pair` first ({} holds no pairing).",
            path.display()
        )
    })
}

/// Link this computer to the phone asking `scope`, show the invitation through
/// `show`, and keep the pairing at `path`.
///
/// # Errors
///
/// When the pairing fails or is declined, or the file cannot be written.
pub fn pair(
    relay: &mut dyn Relay,
    settings: &Settings,
    now: i64,
    scope: &[&str],
    path: &Path,
    show: impl FnOnce(&str),
) -> Result<Hello, String> {
    let (saved, _connection, hello) =
        pair_asking(relay, settings, now, scope, show).map_err(|e| e.to_string())?;
    saved.save(path)?;
    Ok(hello)
}
