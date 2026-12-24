//! `veloq`: see `veloq --help`.

#![forbid(unsafe_code)]

use std::io::{BufRead, IsTerminal, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use clap::Parser;
use serde_json::{Value, json};
use veloq_cli::agent::Agent;
use veloq_cli::args::{Cli, Command, Global, RelayCli, moment};
use veloq_cli::commands::{self, Answer, ExportAsk};
use veloq_cli::copy::{self, HeldCopy};
use veloq_cli::link::{self, Link};
use veloq_cli::methods;
use veloq_cli::report::Printer;
use veloq_cli::serve::{DEFAULT_PORT, Phones, Site, bind, serve};
use veloq_cli::watch::{self, Linked, Watch, notifier};
use veloq_link::discovery::browse;
use veloq_link::driver::{Driver, Options};
use veloq_link::relay::{Notice, Observer, Tls};
use veloq_link_client::cli::clock;
use veloq_link_client::saved::Saved;
use veloq_link_client::ws::WsRelay;

/// The method that ends this computer's own link.
const UNLINK: &str = "link.unlink";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).is_some_and(|word| word == "relay") {
        // Parsed on its own, so `veloq relay --help` lists the relay's flags only.
        let relay = RelayCli::parse_from(
            std::iter::once("veloq relay".to_owned()).chain(args.into_iter().skip(2)),
        );
        return finish(relay_command(&relay), relay.json);
    }
    let cli = Cli::parse();
    let json = cli.global.json;
    finish(run(cli), json)
}

fn finish(outcome: Result<ExitCode, String>, json: bool) -> ExitCode {
    match outcome {
        Ok(code) => code,
        Err(words) => {
            if json {
                println!("{}", json!({ "event": "error", "message": words }));
            } else {
                eprintln!("{words}");
            }
            ExitCode::FAILURE
        }
    }
}

fn printer(global: &Global) -> Printer<std::io::Stdout, std::io::Stderr> {
    Printer::new(std::io::stdout(), std::io::stderr(), global.json)
}

/// The file the pairing is kept in.
fn state(global: &Global) -> PathBuf {
    global.state.clone().unwrap_or_else(link::state_path)
}

/// The link over the kept pairing.
fn kept(global: &Global) -> Result<Link<WsRelay>, String> {
    kept_at(global, &state(global))
}

/// The link over the pairing kept at `path`.
fn kept_at(global: &Global, path: &Path) -> Result<Link<WsRelay>, String> {
    let saved = link::load(path)?;
    let (settings, endpoints) = global.reach().settings()?;
    let relay = WsRelay {
        base: endpoints.relay_base().into(),
    };
    Ok(Link::new(relay, settings, saved, Some(path.to_path_buf())))
}

/// The driver over the kept pairing, waiting at most `--wait-limit`.
fn driver(global: &Global, limit: Option<Duration>) -> Result<Driver<Link<WsRelay>>, String> {
    let options = Options {
        limit: global.wait_limit.map(Duration::from_secs).or(limit),
        ..Options::default()
    };
    Ok(Driver::new(kept(global)?, options))
}

fn run(cli: Cli) -> Result<ExitCode, String> {
    let global = &cli.global;
    match cli.command {
        Command::Pair { scope } => pair(global, &scope),
        Command::Phones { listen } => phones(global, Duration::from_secs(listen)),
        Command::Import {
            yes,
            dry_run,
            names,
            watch,
            settle,
            rescan,
            paths,
        } => {
            if dry_run {
                let survey = veloq_import::survey::survey(&paths)?;
                if global.json {
                    println!("{}", survey.to_json(names));
                } else {
                    print!("{}", survey.render(names));
                }
                return Ok(ExitCode::SUCCESS);
            }
            if watch {
                return watching(global, &paths, settle, rescan);
            }
            let mut driver = driver(global, None)?;
            let mut report = printer(global);
            let asking = !yes && !global.json && std::io::stdin().is_terminal();
            let confirm = |_: &Value| yes || (asking && ask_yes("Import these rides?"));
            let summary = commands::import(&mut driver, &paths, confirm, &mut report)?;
            if summary.files == 0 {
                return Err("No ride files were found in the paths given.".into());
            }
            Ok(if summary.stored() {
                ExitCode::SUCCESS
            } else {
                ExitCode::from(2)
            })
        }
        Command::Export {
            form,
            since,
            until,
            sports,
            dir,
        } => {
            let (_, wall) = clock();
            let ask = ExportAsk {
                form: form.into(),
                since: since.map(|t| moment(&t, false)).transpose()?,
                until: until.map(|t| moment(&t, true)).transpose()?,
                sports,
            };
            let stamp = chrono::DateTime::from_timestamp(wall, 0)
                .map(|at| at.format("%Y-%m-%d-%H%M%S").to_string())
                .unwrap_or_default();
            let mut driver = driver(global, None)?;
            commands::export(&mut driver, &ask, &dir, &stamp, &mut printer(global))?;
            Ok(ExitCode::SUCCESS)
        }
        Command::Get { method, params } => {
            let params = object(params)?;
            let mut driver = driver(global, None)?;
            let answer = commands::get(&mut driver, &method, &params, &mut printer(global))?;
            print_answer(global, &answer);
            Ok(ExitCode::SUCCESS)
        }
        Command::Call { method, params } => {
            let params = object(params)?;
            let mut driver = driver(global, None)?;
            match commands::call(&mut driver, &method, &params, &mut printer(global))? {
                Answer::Json(answer) => print_answer(global, &answer),
                Answer::Bytes(bytes) => std::io::stdout()
                    .write_all(&bytes)
                    .map_err(|e| e.to_string())?,
            }
            if method == UNLINK {
                copy::erase(&copy::beside(&state(global)))?;
            }
            Ok(ExitCode::SUCCESS)
        }
        Command::Dash { no_mouse, no_copy } => dash(global, !no_mouse, no_copy),
        Command::Agent { pair } => agent(global, pair),
        Command::Methods { name } => {
            match name {
                Some(name) => show_method(&name, global.json)?,
                None => list_methods(global.json),
            }
            Ok(ExitCode::SUCCESS)
        }
        Command::Connect { port, no_open } => connect(port, no_open),
        Command::Relay => relay_command(&RelayCli::parse_from(["veloq relay"])),
    }
}

/// Listen as a relay, saying what it is and how to reach it, then serve until the process ends.
fn relay_command(options: &RelayCli) -> Result<ExitCode, String> {
    let (listen, json) = (options.listen.as_str(), options.json);
    let tls = match options.tls_files()? {
        Some((cert, key)) => {
            let read = |path: &Path| {
                std::fs::read(path).map_err(|e| format!("could not read {}: {e}", path.display()))
            };
            Some(Tls::from_pem(&read(cert)?, &read(key)?)?)
        }
        None => None,
    };
    let secure = tls.is_some();
    let listener =
        TcpListener::bind(listen).map_err(|e| format!("could not listen on {listen}: {e}"))?;
    let bound = listener.local_addr().map_err(|e| e.to_string())?;
    let address = relay_address(bound, network_address(), secure);
    if json {
        println!(
            "{}",
            json!({ "event": "listening", "listen": bound.to_string(), "address": address })
        );
    } else {
        print!("{}", guidance(bound, address.as_deref(), secure));
        println!("Press Ctrl-C to stop.");
    }
    let observe: Observer = Arc::new(move |notice| {
        let (event, words) = match notice {
            Notice::Joined => ("joined", "A device joined this relay."),
            Notice::Met => (
                "met",
                "Two devices met through this relay, so they can connect now.",
            ),
        };
        if json {
            println!("{}", json!({ "event": event }));
        } else {
            println!("{words}");
        }
    });
    veloq_link::relay::serve_forever_with(listener, observe, tls).map_err(|e| e.to_string())?;
    Ok(ExitCode::SUCCESS)
}

/// This computer's address on the network it reaches others through. A UDP socket connected to
/// an address elsewhere sends nothing, and the address the system gives it is the one.
fn network_address() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(203, 0, 113, 1), 9)).ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_unspecified() && !ip.is_loopback() => Some(ip),
        _ => None,
    }
}

/// The relay address a phone or another computer dials for a relay bound to `bound`: `ws://` and
/// the path a room id is appended to. A listener on every interface is dialled at this computer's
/// network address, and when there is none, no address is named. A relay serving TLS is dialled
/// by the name its certificate is for, which is not known here, so none is named.
fn relay_address(bound: SocketAddr, network: Option<Ipv4Addr>, secure: bool) -> Option<String> {
    if secure {
        return None;
    }
    let dial = if bound.ip().is_unspecified() {
        SocketAddr::new(IpAddr::V4(network?), bound.port())
    } else {
        bound
    };
    Some(format!("ws://{dial}{}", veloq_link::relay::PATH))
}

/// What `veloq relay` says before it serves: what a relay is, the address to give the phone, the
/// steps on the phone in its own words, and the command that pairs through it.
fn guidance(bound: SocketAddr, address: Option<&str>, secure: bool) -> String {
    let mut lines = vec![
        "This relay introduces a phone and a computer to each other. It carries no library data and writes nothing down.".to_owned(),
        String::new(),
    ];
    match address {
        Some(address) => lines.extend([
            format!("Give the phone this address: {address}"),
            "On the phone, open Settings, then Linked devices, then Advanced. Under Relay address, type the address above and tap Save addresses.".to_owned(),
            String::new(),
            "Then pair this computer through the relay:".to_owned(),
            format!("    veloq pair --relay {address}"),
            String::new(),
            "The address works on this network only. To reach this relay from elsewhere, put a TLS proxy in front of it and give the phone a wss:// address the internet can reach.".to_owned(),
        ]),
        None if secure => {
            let path = veloq_link::relay::PATH;
            let port = bound.port();
            lines.extend([
                format!(
                    "This relay serves TLS on port {port}. Give the phone its address as wss://NAME:{port}{path}, where NAME is a name the certificate is for."
                ),
                "On the phone, open Settings, then Linked devices, then Advanced. Under Relay address, type that address and tap Save addresses.".to_owned(),
                String::new(),
                "Then pair this computer through the relay:".to_owned(),
                format!("    veloq pair --relay wss://NAME:{port}{path}"),
            ]);
        }
        None => {
            let path = veloq_link::relay::PATH;
            let port = bound.port();
            lines.push("No network address was found for this computer, so no address can be given.".to_owned());
            lines.push(format!(
                "Give the phone this computer's address on its network with the port {port} and the path {path}, as ws://ADDRESS:{port}{path}."
            ));
        }
    }
    lines.iter().map(|line| format!("{line}\n")).collect()
}

/// Answer an agent on stdio until it closes the pipe, or with `pair`, link the
/// agent to the phone for reading and stop.
fn agent(global: &Global, pair: bool) -> Result<ExitCode, String> {
    let path = link::agent_path(&state(global));
    if pair {
        return agent_pair(global, &path);
    }
    link::load_agent(&path)?;
    Agent::new(|| kept_at(global, &path))
        .serve(std::io::stdin().lock(), std::io::stdout().lock(), || {
            clock().1
        })
        .map_err(|e| e.to_string())?;
    Ok(ExitCode::SUCCESS)
}

/// Show the invitation for the agent to read the library, and keep the agent's
/// pairing at `path`.
fn agent_pair(global: &Global, path: &Path) -> Result<ExitCode, String> {
    let (settings, endpoints) = global.reach().settings()?;
    let mut relay = WsRelay {
        base: endpoints.relay_base().into(),
    };
    let show = |text: &str| {
        eprintln!(
            "Scan this in Veloq, Linked devices, within two minutes. It lets an agent read your library:\n"
        );
        eprintln!(
            "{}",
            veloq_link_client::qr::render(text).unwrap_or_else(|e| e)
        );
    };
    let hello = link::pair_agent(&mut relay, settings, clock().0, path, show)?;
    let device = hello.device.unwrap_or_else(|| "the phone".into());
    println!(
        "Paired the agent with {device} (Veloq {}), reading only. The pairing is kept in {}.",
        hello.app,
        path.display()
    );
    Ok(ExitCode::SUCCESS)
}

/// The dashboard on this terminal, until the athlete quits it.
fn dash(global: &Global, mouse: bool, no_copy: bool) -> Result<ExitCode, String> {
    if global.json || !std::io::stdin().is_terminal() || !std::io::stdout().is_terminal() {
        return Err("The dashboard needs a terminal. Scripts read with: veloq get METHOD".into());
    }
    let link = kept(global)?;
    let (utc, wall) = clock();
    let offset = wall - utc;
    let path = state(global);
    let dir = copy::beside(&path);
    let copy = if no_copy {
        copy::erase(&dir)?;
        None
    } else {
        Some(HeldCopy::open(dir, &link::load(&path)?.secret, utc)?)
    };
    veloq_cli::dash::run(
        link,
        copy,
        move || {
            let utc = chrono::Utc::now().timestamp();
            (utc, utc + offset)
        },
        mouse,
    )
    .map_err(|e| format!("the terminal could not be drawn on: {e}"))?;
    Ok(ExitCode::SUCCESS)
}

/// The params a command was given, an empty object when it was given none.
fn object(params: Option<String>) -> Result<Value, String> {
    match params {
        Some(text) => {
            serde_json::from_str(&text).map_err(|e| format!("the params are not JSON: {e}"))
        }
        None => Ok(json!({})),
    }
}

fn print_answer(global: &Global, answer: &Value) {
    let text = if global.json {
        answer.to_string()
    } else {
        serde_json::to_string_pretty(answer).unwrap_or_default()
    };
    println!("{text}");
}

fn list_methods(json: bool) {
    for method in methods::METHODS.iter() {
        if json {
            println!(
                "{}",
                json!({ "name": method.name, "right": method.scope, "write": method.write, "doc": method.doc })
            );
        } else {
            println!("{}  [{}]\n    {}", method.name, method.scope, method.doc);
        }
    }
    if !json {
        println!("\n`veloq methods NAME` shows a method's parameters.");
    }
}

/// One method in full: its parameters, a call that works and the record that answers.
fn show_method(name: &str, json: bool) -> Result<(), String> {
    let Some(method) = methods::find(name) else {
        return Err(format!(
            "There is no method {name}. The nearest are: {}.",
            methods::nearest(name).join(", ")
        ));
    };
    if json {
        let fields: Vec<Value> = methods::fields(name)
            .iter()
            .map(|field| {
                json!({
                    "name": field.name, "depth": field.depth, "type": field.kind,
                    "unit": field.unit, "required": field.required, "doc": field.doc,
                })
            })
            .collect();
        println!(
            "{}",
            json!({
                "name": method.name, "right": method.scope, "write": method.write,
                "doc": method.doc, "params": method.params, "result": method.result,
                "example": method.example, "fields": fields,
            })
        );
    } else {
        print!("{}", methods::describe(method));
    }
    Ok(())
}

fn connect(port: u16, no_open: bool) -> Result<ExitCode, String> {
    let site = Site::embedded();
    if site.is_empty() {
        return Err("This build of veloq carries no connect page.".into());
    }
    let listener = bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port)))?;
    let address = format!(
        "http://127.0.0.1:{}/",
        listener.local_addr().map_err(|e| e.to_string())?.port()
    );
    println!("Connect is at {address}");
    if port != DEFAULT_PORT {
        println!("Port {port} is not the default, so the browser starts unpaired on it.");
    }
    println!("Press Ctrl-C to stop.");
    if !no_open && open_browser(&address).is_err() {
        println!("The browser did not open. Open the address above.");
    }
    let phones: Phones = Arc::new(|| browse(Duration::from_secs(2)).unwrap_or_default());
    serve(&listener, &Arc::new(site), &phones).map_err(|e| e.to_string())?;
    Ok(ExitCode::SUCCESS)
}

fn open_browser(address: &str) -> std::io::Result<()> {
    let (program, args): (&str, &[&str]) = if cfg!(target_os = "macos") {
        ("open", &[])
    } else if cfg!(windows) {
        ("cmd", &["/C", "start", ""])
    } else {
        ("xdg-open", &[])
    };
    std::process::Command::new(program)
        .args(args)
        .arg(address)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
}

/// Keep `paths` imported until the process is stopped. A delivery gives up on
/// an unreachable phone after half a minute unless `--wait-limit` says
/// otherwise, so the files wait in memory and the folders are still watched.
fn watching(
    global: &Global,
    paths: &[PathBuf],
    settle: u64,
    rescan: u64,
) -> Result<ExitCode, String> {
    for path in paths {
        if !path.exists() {
            return Err(format!("{} does not exist.", path.display()));
        }
    }
    link::load(&state(global))?;
    let rescan = Duration::from_secs(rescan.max(1));
    let mut watch = Watch::new(Duration::from_secs(settle), rescan);
    let (_watcher, wake) = notifier(paths);
    let mut phone = Linked::new(|| driver(global, Some(Duration::from_secs(30))));
    let mut report = printer(global);
    watch::run(paths, &mut watch, rescan, &wake, &mut phone, &mut report);
    Ok(ExitCode::SUCCESS)
}

fn ask_yes(question: &str) -> bool {
    eprint!("{question} [y/N] ");
    let _ = std::io::stderr().flush();
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line).is_ok()
        && matches!(line.trim(), "y" | "Y" | "yes" | "Yes")
}

fn pair(global: &Global, scope: &[String]) -> Result<ExitCode, String> {
    let path = state(global);
    let (settings, endpoints) = global.reach().settings()?;
    let mut relay = WsRelay {
        base: endpoints.relay_base().into(),
    };
    let mut asked = vec!["read"];
    asked.extend(
        scope
            .iter()
            .map(String::as_str)
            .filter(|word| *word != "read"),
    );
    let json = global.json;
    let show = |text: &str| {
        if json {
            println!("{}", json!({ "event": "invitation", "text": text }));
        }
        eprintln!("Scan this in Veloq, Linked devices, within two minutes:\n");
        eprintln!(
            "{}",
            veloq_link_client::qr::render(text).unwrap_or_else(|e| e)
        );
    };
    let hello = link::pair(&mut relay, &settings, clock().0, &asked, &path, show)?;
    let device = hello.device.unwrap_or_else(|| "the phone".into());
    if json {
        println!(
            "{}",
            json!({ "event": "paired", "device": device, "app": hello.app, "state": path.display().to_string() })
        );
    } else {
        println!(
            "Paired with {device} (Veloq {}). The pairing is kept in {}.",
            hello.app,
            path.display()
        );
    }
    Ok(ExitCode::SUCCESS)
}

fn phones(global: &Global, listen: Duration) -> Result<ExitCode, String> {
    let path = state(global);
    let saved = Saved::load(&path)?;
    let found = browse(listen)?;
    let mut lines = Vec::new();
    for phone in &found {
        let paired = saved.as_ref().is_some_and(|saved| phone.is(&saved.phone));
        lines.push(json!({
            "found": true,
            "paired": paired,
            "address": phone.address().map(|a| a.to_string()),
            "protocol": phone.protocol,
            "fingerprint": phone.fingerprint,
        }));
    }
    if let Some(saved) = &saved
        && !found.iter().any(|phone| phone.is(&saved.phone))
    {
        lines.push(json!({
            "found": false,
            "paired": true,
            "address": saved.phone_addresses.first().map(|a| a.to_string()),
            "protocol": Value::Null,
            "fingerprint": Value::Null,
        }));
    }
    if global.json {
        for line in &lines {
            println!("{line}");
        }
    } else if lines.is_empty() {
        println!(
            "No phone announced the link, and this computer is not paired. Open Linked devices in Veloq on the same network."
        );
    } else {
        for line in &lines {
            println!(
                "{}  {}  {}",
                line["address"].as_str().unwrap_or("no address kept"),
                line["fingerprint"].as_str().unwrap_or_default(),
                match (line["found"] == true, line["paired"] == true) {
                    (true, true) => "paired, on this network",
                    (true, false) => "on this network, not paired",
                    _ => "paired, not seen on this network",
                }
            );
        }
    }
    Ok(ExitCode::SUCCESS)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAN: Ipv4Addr = Ipv4Addr::new(192, 0, 2, 10);

    #[test]
    fn a_listener_on_every_interface_is_dialled_at_this_computers_address() {
        let bound: SocketAddr = "0.0.0.0:8787".parse().unwrap();
        let address = relay_address(bound, Some(LAN), false).unwrap();
        assert_eq!(address, "ws://192.0.2.10:8787/link/");
        assert!(!address.contains("0.0.0.0"));
        assert!(veloq_link::endpoints::valid_relay(&address));
    }

    #[test]
    fn a_listener_on_one_address_is_dialled_there() {
        let bound: SocketAddr = "198.51.100.4:9000".parse().unwrap();
        let address = relay_address(bound, None, false).unwrap();
        assert_eq!(address, "ws://198.51.100.4:9000/link/");
        assert!(veloq_link::endpoints::valid_relay(&address));
    }

    #[test]
    fn without_a_network_address_none_is_named_rather_than_guessed() {
        let bound: SocketAddr = "0.0.0.0:8787".parse().unwrap();
        assert_eq!(relay_address(bound, None, false), None);
    }

    #[test]
    fn the_guidance_names_the_phone_steps_and_the_pair_command() {
        let bound: SocketAddr = "0.0.0.0:8787".parse().unwrap();
        let text = guidance(bound, Some("ws://192.0.2.10:8787/link/"), false);
        let shared: Value = serde_json::from_str(include_str!(
            "../../veloqrs/examples/link/relay-guidance.json"
        ))
        .unwrap();
        for label in shared["labels"].as_object().unwrap().values() {
            let label = label.as_str().unwrap();
            assert!(text.contains(label), "missing {label:?} in:\n{text}");
        }
        let command = shared["command"].as_str().unwrap();
        assert!(Cli::try_parse_from(command.split(' ')).is_ok(), "{command}");
        for words in [
            "veloq pair --relay ws://192.0.2.10:8787/link/",
            "wss://",
            "this network",
        ] {
            assert!(text.contains(words), "missing {words:?} in:\n{text}");
        }
        assert!(!text.contains("0.0.0.0"), "{text}");
    }

    #[test]
    fn with_no_network_address_the_guidance_says_so() {
        let bound: SocketAddr = "0.0.0.0:8787".parse().unwrap();
        let text = guidance(bound, None, false);
        assert!(text.contains("No network address"), "{text}");
        assert!(!text.contains("0.0.0.0"), "{text}");
    }

    #[test]
    fn a_relay_serving_tls_names_wss_and_no_plain_address() {
        let bound: SocketAddr = "0.0.0.0:8787".parse().unwrap();
        assert_eq!(relay_address(bound, Some(LAN), true), None);
        let text = guidance(bound, None, true);
        assert!(text.contains("wss://NAME:8787/link/"), "{text}");
        assert!(!text.contains("ws://"), "{text}");
        assert!(!text.contains("0.0.0.0"), "{text}");
    }

    #[test]
    fn one_of_cert_and_key_without_the_other_is_refused_by_name() {
        let parse = |args: &[&str]| {
            RelayCli::parse_from(std::iter::once("veloq relay").chain(args.iter().copied()))
        };
        let missing_key = parse(&["--cert", "chain.pem"]).tls_files().unwrap_err();
        assert!(missing_key.contains("--key"), "{missing_key}");
        let missing_cert = parse(&["--key", "key.pem"]).tls_files().unwrap_err();
        assert!(missing_cert.contains("--cert"), "{missing_cert}");
        assert_eq!(parse(&[]).tls_files(), Ok(None));
        let both = parse(&["--cert", "a.pem", "--key", "b.pem"]);
        assert!(both.tls_files().unwrap().is_some());
    }
}
