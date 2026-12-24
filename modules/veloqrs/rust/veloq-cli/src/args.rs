//! The command line.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use chrono::NaiveDate;
use clap::{Args, Parser, Subcommand, ValueEnum};

use crate::commands::Form;
use crate::link::Reach;

#[derive(Debug, Parser)]
#[command(
    name = "veloq",
    version,
    about = "Reach the Veloq library on your phone from this computer"
)]
pub struct Cli {
    #[command(flatten)]
    pub global: Global,
    #[command(subcommand)]
    pub command: Command,
}

/// The flags every subcommand takes.
#[derive(Debug, Args)]
pub struct Global {
    /// Print one JSON object a line, for scripts.
    #[arg(long, global = true)]
    pub json: bool,
    /// The phone's direct address, as Linked devices shows it, tried before the relay.
    #[arg(
        long,
        global = true,
        value_name = "ADDR:PORT",
        env = "VELOQ_LINK_PHONE"
    )]
    pub phone: Option<SocketAddr>,
    /// A relay of your own, in place of the default.
    #[arg(long, global = true, value_name = "URL")]
    pub relay: Option<String>,
    /// A STUN server of your own, in place of the default.
    #[arg(long, global = true, value_name = "HOST:PORT")]
    pub stun: Option<String>,
    /// Never use the relay.
    #[arg(long, global = true)]
    pub direct_only: bool,
    /// The file the pairing is kept in.
    #[arg(long, global = true, value_name = "PATH")]
    pub state: Option<PathBuf>,
    /// The longest to wait for the phone to come back, in seconds. Waits for ever when absent.
    #[arg(long, global = true, value_name = "SECONDS")]
    pub wait_limit: Option<u64>,
}

impl Global {
    #[must_use]
    pub fn reach(&self) -> Reach {
        Reach {
            phone: self.phone,
            relay: self.relay.clone(),
            stun: self.stun.clone(),
            direct_only: self.direct_only,
        }
    }
}

#[derive(Debug, Subcommand)]
pub enum Command {
    /// Pair this computer with the phone: scan the code shown with Veloq.
    Pair {
        /// What to ask the phone for beside reading, comma separated.
        #[arg(
            long,
            value_delimiter = ',',
            default_value = "import",
            value_parser = ["read", "import", "edit", "delete"]
        )]
        scope: Vec<String>,
    },
    /// List the phones announcing the link on this network, and the paired one.
    Phones {
        /// How long to listen for announcements, in seconds.
        #[arg(long, default_value_t = 3)]
        listen: u64,
    },
    /// Import ride files: scan them here, send what the phone lacks, show its preview.
    Import {
        /// Confirm the phone's preview without asking.
        #[arg(long, short, conflicts_with = "dry_run")]
        yes: bool,
        /// Read the folders, files or archives with no phone and print what they hold, counted:
        /// entries per container, rides by format and sport, the rides the index names, what is
        /// not a ride, failures by reason and wellness days per field. Stores nothing.
        #[arg(long, conflicts_with_all = ["yes", "watch"])]
        dry_run: bool,
        /// With --dry-run, print the names of the rides and the failed files as well. Export
        /// names carry the account, so they are left out unless asked for.
        #[arg(long, requires = "dry_run")]
        names: bool,
        /// Keep running: import each ride file that appears or changes in the folders, with no
        /// preview to confirm, so it needs --yes.
        #[arg(long, requires = "yes", conflicts_with = "dry_run")]
        watch: bool,
        /// With --watch, how long a file's size and time must stay unchanged before it is
        /// taken, in seconds.
        #[arg(long, default_value_t = 2, value_name = "SECONDS", requires = "watch")]
        settle: u64,
        /// With --watch, how often the folders are listed again, in seconds, for drives that
        /// send no change notifications.
        #[arg(long, default_value_t = 10, value_name = "SECONDS", requires = "watch")]
        rescan: u64,
        /// Folders, files or archives of FIT, GPX and TCX files.
        #[arg(required = true, value_name = "PATH")]
        paths: Vec<PathBuf>,
    },
    /// Export the library into a folder.
    Export {
        #[arg(long, value_enum)]
        form: FormArg,
        /// Rides starting on this day or later (YYYY-MM-DD, this computer's zone) or Unix seconds.
        #[arg(long, value_name = "DATE")]
        since: Option<String>,
        /// Rides starting on this day or earlier (YYYY-MM-DD, this computer's zone) or Unix seconds.
        #[arg(long, value_name = "DATE")]
        until: Option<String>,
        /// Sport families, comma separated: Ride, Winter, Run, Water, Foot, Strength, Other.
        #[arg(long, value_delimiter = ',')]
        sports: Vec<String>,
        /// The folder to write into.
        #[arg(value_name = "DIR")]
        dir: PathBuf,
    },
    /// Ask the phone any read by its method name, with JSON params. A write is
    /// refused: use call.
    Get {
        #[arg(value_name = "METHOD")]
        method: String,
        #[arg(value_name = "JSON")]
        params: Option<String>,
    },
    /// Call any method of the phone, reads and writes, with JSON params.
    Call {
        #[arg(value_name = "METHOD")]
        method: String,
        #[arg(value_name = "JSON")]
        params: Option<String>,
    },
    /// Watch the library in the terminal: twelve tabs over one held link, reads only. What was
    /// opened is kept on this computer, sealed, and shown while the phone is away.
    Dash {
        /// Leave the mouse to the terminal, so text can be selected.
        #[arg(long)]
        no_mouse: bool,
        /// Keep no copy on this computer, and delete the one kept.
        #[arg(long)]
        no_copy: bool,
    },
    /// Serve the library to an agent: a Model Context Protocol server on stdio, reads only.
    /// Pair the agent first with `veloq agent --pair`, which keeps its pairing apart from the
    /// command's.
    Agent {
        /// Link the agent to the phone for reading alone, then stop, instead of serving.
        #[arg(long)]
        pair: bool,
    },
    /// List every method, the right it needs and what it does. Give a method's name to see its
    /// parameters, their units, which are required and a call that works.
    Methods {
        #[arg(value_name = "METHOD")]
        name: Option<String>,
    },
    /// Serve the Connect page on this computer and open it in the browser.
    Connect {
        /// The port to serve on. The browser keeps its pairing per address, so another port
        /// means pairing again.
        #[arg(long, default_value_t = crate::serve::DEFAULT_PORT)]
        port: u16,
        /// Print the address instead of opening the browser.
        #[arg(long)]
        no_open: bool,
    },
    /// Run a relay that a phone and a computer meet through, when they cannot reach each other
    /// directly. The flags are `veloq relay --help`.
    Relay,
}

/// The address `veloq relay` listens on when it is given none: every network address of this
/// computer, on the port the relay is known by.
pub const RELAY_LISTEN: &str = "0.0.0.0:8787";

/// The arguments of `veloq relay`. Parsed on their own, so its help lists the flags the relay
/// reads and none of the phone's.
#[derive(Debug, Parser)]
#[command(
    name = "veloq relay",
    about = "Run a relay that a phone and a computer meet through."
)]
pub struct RelayCli {
    /// Print one JSON object a line, for scripts.
    #[arg(long)]
    pub json: bool,
    /// The address and port to listen on. 0.0.0.0 takes every network address of this computer.
    #[arg(long, default_value = RELAY_LISTEN, value_name = "ADDR:PORT")]
    pub listen: String,
    /// A PEM certificate chain. With --key, the relay serves wss:// and not ws://.
    #[arg(long, value_name = "FILE")]
    pub cert: Option<PathBuf>,
    /// The PEM private key for --cert.
    #[arg(long, value_name = "FILE")]
    pub key: Option<PathBuf>,
}

impl RelayCli {
    /// The certificate and key to serve TLS with, none when neither was given. One without the
    /// other is refused with the name of the missing option.
    pub fn tls_files(&self) -> Result<Option<(&Path, &Path)>, String> {
        match (&self.cert, &self.key) {
            (Some(cert), Some(key)) => Ok(Some((cert, key))),
            (None, None) => Ok(None),
            (Some(_), None) => Err("--cert needs --key: give the private key file too".to_owned()),
            (None, Some(_)) => Err("--key needs --cert: give the certificate file too".to_owned()),
        }
    }
}

/// The help each command prints, by the id the docs name it with: `cli.veloq` for the command,
/// `cli.veloq.pair` for a subcommand. `veloq relay` parses its own flags, so its page is its own
/// parser's. A flag read from the environment shows the variable's name and not its value, so the
/// page is the same whatever this shell holds.
#[must_use]
pub fn help_pages() -> Vec<(String, String)> {
    use clap::CommandFactory;
    let mut cli = Cli::command().mut_args(|arg| arg.hide_env_values(true));
    cli.build();
    let mut pages = vec![("cli.veloq".to_owned(), cli.render_help().to_string())];
    let names: Vec<String> = cli
        .get_subcommands()
        .map(|sub| sub.get_name().to_owned())
        .filter(|name| name != "help")
        .collect();
    for name in names {
        let text = if name == "relay" {
            RelayCli::command().render_help().to_string()
        } else {
            cli.find_subcommand_mut(&name)
                .expect("listed above")
                .render_help()
                .to_string()
        };
        pages.push((format!("cli.veloq.{name}"), text));
    }
    pages
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum FormArg {
    Fit,
    Gpx,
    Table,
    Decrypted,
}

impl From<FormArg> for Form {
    fn from(form: FormArg) -> Self {
        match form {
            FormArg::Fit => Form::Fit,
            FormArg::Gpx => Form::Gpx,
            FormArg::Table => Form::Table,
            FormArg::Decrypted => Form::Decrypted,
        }
    }
}

/// The time `text` names: whole seconds, or a day at its first second or,
/// for `end`, its last. Activity dates are stored as the wall clock read as
/// UTC, so a day is its midnight read as UTC and no zone moves it.
///
/// # Errors
///
/// When `text` is neither, naming it.
pub fn moment(text: &str, end: bool) -> Result<i64, String> {
    if let Ok(seconds) = text.parse::<i64>() {
        return Ok(seconds);
    }
    let day = NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .map_err(|_| format!("{text} is not a day (YYYY-MM-DD) or Unix seconds"))?;
    let midnight = day
        .and_hms_opt(0, 0, 0)
        .ok_or_else(|| format!("{text} has no midnight"))?
        .and_utc()
        .timestamp();
    Ok(midnight + if end { 86_399 } else { 0 })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_day_is_its_midnight_read_as_utc_and_seconds_pass_through() {
        assert_eq!(moment("2026-03-14", false), Ok(1_773_446_400));
        assert_eq!(moment("2026-03-14", true), Ok(1_773_446_400 + 86_399));
        assert_eq!(moment("1773471600", true), Ok(1_773_471_600));
        assert!(moment("14/03/2026", false).is_err());
    }

    #[test]
    fn a_dry_run_reads_nothing_and_takes_no_confirmation() {
        let cli = Cli::try_parse_from(["veloq", "import", "--dry-run", "--names", "dir"]).unwrap();
        let Command::Import { dry_run, names, .. } = cli.command else {
            panic!("not an import");
        };
        assert!(dry_run);
        assert!(names);
        assert!(Cli::try_parse_from(["veloq", "import", "--dry-run", "--yes", "dir"]).is_err());
        assert!(
            Cli::try_parse_from(["veloq", "import", "--dry-run", "--watch", "--yes", "dir"])
                .is_err()
        );
        assert!(Cli::try_parse_from(["veloq", "import", "--names", "dir"]).is_err());
    }

    #[test]
    fn a_watch_needs_the_flag_that_confirms_for_scripts() {
        assert!(Cli::try_parse_from(["veloq", "import", "--watch", "dir"]).is_err());
        let cli = Cli::try_parse_from(["veloq", "import", "--watch", "--yes", "dir"]).unwrap();
        let Command::Import { watch, settle, .. } = cli.command else {
            panic!("not an import");
        };
        assert!(watch);
        assert_eq!(settle, 2);
        assert!(Cli::try_parse_from(["veloq", "import", "--settle", "3", "dir"]).is_err());
    }

    #[test]
    fn pairing_can_ask_every_right_a_method_needs_and_no_other() {
        use clap::CommandFactory;
        let pair = Cli::command();
        let scope = pair
            .find_subcommand("pair")
            .and_then(|pair| pair.get_arguments().find(|arg| arg.get_id() == "scope"))
            .expect("pair takes a scope");
        let mut asked: Vec<String> = scope
            .get_possible_values()
            .iter()
            .map(|value| value.get_name().to_owned())
            .collect();
        asked.sort_unstable();
        let mut needed: Vec<String> = crate::methods::METHODS
            .iter()
            .map(|method| method.scope.clone())
            .collect();
        needed.sort_unstable();
        needed.dedup();
        assert_eq!(asked, needed);
        for right in &needed {
            assert!(
                Cli::try_parse_from(["veloq", "pair", "--scope", right]).is_ok(),
                "{right}"
            );
        }
    }

    #[test]
    fn the_dashboard_takes_the_flags_that_reach_the_phone() {
        let cli = Cli::try_parse_from(["veloq", "dash", "--direct-only"]).unwrap();
        assert!(matches!(
            cli.command,
            Command::Dash {
                no_mouse: false,
                no_copy: false
            }
        ));
        assert!(cli.global.direct_only);
    }

    /// The docs take each command's help from the facts file, so a flag added, renamed or
    /// reworded without writing the file again would leave the docs describing the old command.
    #[test]
    fn the_docs_facts_hold_the_help_every_command_prints() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../../site/src/facts.json"
        );
        let text = std::fs::read_to_string(path).expect("the docs facts file");
        let facts: serde_json::Value = serde_json::from_str(&text).expect("JSON");
        let facts = facts.as_object().expect("an object of facts");
        let regenerate = "run npx tsx scripts/docs-facts.ts --cli";
        let pages = super::help_pages();
        for (id, help) in &pages {
            let held = facts
                .get(id)
                .and_then(|fact| fact.get("value"))
                .and_then(serde_json::Value::as_str);
            assert_eq!(held, Some(help.as_str()), "{id} differs: {regenerate}");
        }
        for id in facts.keys().filter(|id| id.starts_with("cli.")) {
            assert!(
                pages.iter().any(|(page, _)| page == id),
                "{id} names no command: {regenerate}"
            );
        }
    }

    #[test]
    fn the_command_line_parses() {
        use clap::CommandFactory;
        Cli::command().debug_assert();
        let cli = Cli::try_parse_from([
            "veloq", "export", "--form", "fit", "--sports", "Ride,Run", "out", "--json",
        ])
        .unwrap();
        assert!(cli.global.json);
        let Command::Export { form, sports, .. } = cli.command else {
            panic!("not an export");
        };
        assert_eq!(form, FormArg::Fit);
        assert_eq!(sports, ["Ride", "Run"]);
    }
}
