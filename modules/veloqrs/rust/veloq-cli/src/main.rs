//! `veloq`: see `veloq --help`.

use std::io::{BufRead, IsTerminal, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use clap::Parser;
use serde_json::{Value, json};
use veloq_cli::args::{Cli, Command, Global, moment};
use veloq_cli::commands::{self, Answer, ExportAsk};
use veloq_cli::link::{self, Link};
use veloq_cli::methods;
use veloq_cli::report::Printer;
use veloq_cli::serve::{DEFAULT_PORT, Phones, Site, bind, serve};
use veloq_cli::watch::{self, Linked, Watch, notifier};
use veloq_link::discovery::{browse, fingerprint_tag};
use veloq_link::driver::{Driver, Options};
use veloq_link_example::cli::clock;
use veloq_link_example::saved::Saved;
use veloq_link_example::ws::WsRelay;

fn main() -> ExitCode {
    let cli = Cli::parse();
    let json = cli.global.json;
    match run(cli) {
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

/// The driver over the kept pairing, waiting at most `--wait-limit`.
fn driver(global: &Global, limit: Option<Duration>) -> Result<Driver<Link<WsRelay>>, String> {
    let path = global.state.clone().unwrap_or_else(link::state_path);
    let saved = link::load(&path)?;
    let (settings, endpoints) = global.reach().settings()?;
    let relay = WsRelay {
        base: endpoints.relay_base().into(),
    };
    let options = Options {
        limit: global.wait_limit.map(Duration::from_secs).or(limit),
        ..Options::default()
    };
    Ok(Driver::new(
        Link::new(relay, settings, saved, Some(path)),
        options,
    ))
}

fn run(cli: Cli) -> Result<ExitCode, String> {
    let global = &cli.global;
    match cli.command {
        Command::Pair { scope } => pair(global, &scope),
        Command::Phones { listen } => phones(global, Duration::from_secs(listen)),
        Command::Import {
            yes,
            watch,
            settle,
            rescan,
            paths,
        } => {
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
            let (utc, wall) = clock();
            let offset = wall - utc;
            let ask = ExportAsk {
                form: form.into(),
                since: since.map(|t| moment(&t, offset, false)).transpose()?,
                until: until.map(|t| moment(&t, offset, true)).transpose()?,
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
            Ok(ExitCode::SUCCESS)
        }
        Command::Methods => {
            list_methods(global.json);
            Ok(ExitCode::SUCCESS)
        }
        Command::Connect { port, no_open } => connect(port, no_open),
        Command::Relay { listen } => {
            let listener = TcpListener::bind(&listen)
                .map_err(|e| format!("could not listen on {listen}: {e}"))?;
            eprintln!(
                "Relay listening on ws://{listen}{}. Put a TLS proxy in front of it to offer wss.",
                veloq_link::relay::PATH
            );
            veloq_link::relay::serve_forever(listener).map_err(|e| e.to_string())?;
            Ok(ExitCode::SUCCESS)
        }
    }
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
    paths: &[std::path::PathBuf],
    settle: u64,
    rescan: u64,
) -> Result<ExitCode, String> {
    for path in paths {
        if !path.exists() {
            return Err(format!("{} does not exist.", path.display()));
        }
    }
    link::load(&global.state.clone().unwrap_or_else(link::state_path))?;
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
    let path = global.state.clone().unwrap_or_else(link::state_path);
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
            veloq_link_example::qr::render(text).unwrap_or_else(|e| e)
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
    let path = global.state.clone().unwrap_or_else(link::state_path);
    let saved = Saved::load(&path)?;
    let found = browse(listen)?;
    let paired_tag = saved.as_ref().map(|saved| fingerprint_tag(&saved.phone));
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
            "fingerprint": paired_tag,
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
