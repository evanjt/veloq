//! `veloq-unseal INPUT OUTPUT_DIR`: write the rides of a sealed Veloq backup out
//! as the files they were recorded in.
//!
//! INPUT is a backup carrier's folder, the encrypted export zip or one sealed
//! file. The recovery key is read from the `VELOQ_RECOVERY_KEY` variable, from
//! the file named by `--key-file`, or typed on a prompt. It is never taken from
//! the command line, where a process list and a shell history would keep it.

#![forbid(unsafe_code)]

use std::io::{BufRead, IsTerminal, Write};
use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str = "usage: veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR\n\
INPUT is a backup folder, the encrypted export zip or one sealed file.\n\
The recovery key is read from VELOQ_RECOVERY_KEY, from FILE, or from a prompt.";

fn read_key(key_file: Option<PathBuf>) -> Result<String, String> {
    if let Some(path) = key_file {
        return std::fs::read_to_string(&path)
            .map(|text| text.trim().to_string())
            .map_err(|e| format!("{}: {e}", path.display()));
    }
    if let Ok(key) = std::env::var("VELOQ_RECOVERY_KEY")
        && !key.trim().is_empty()
    {
        return Ok(key);
    }
    let stdin = std::io::stdin();
    if stdin.is_terminal() {
        eprint!("Recovery key: ");
        let _ = std::io::stderr().flush();
    }
    let mut line = String::new();
    stdin
        .lock()
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    Ok(line.trim().to_string())
}

fn main() -> ExitCode {
    let mut key_file = None;
    let mut paths = Vec::new();
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--key-file" {
            let Some(value) = args.next() else {
                eprintln!("{USAGE}");
                return ExitCode::from(2);
            };
            key_file = Some(PathBuf::from(value));
        } else if arg == "--help" || arg == "-h" {
            println!("{USAGE}");
            return ExitCode::SUCCESS;
        } else {
            paths.push(PathBuf::from(arg));
        }
    }
    let [input, out] = paths.as_slice() else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    let key = match read_key(key_file) {
        Ok(key) if !key.is_empty() => key,
        Ok(_) => {
            eprintln!("veloq-unseal: no recovery key was given");
            return ExitCode::from(2);
        }
        Err(e) => {
            eprintln!("veloq-unseal: {e}");
            return ExitCode::from(1);
        }
    };
    match veloq_unseal::unseal(input, &key, out) {
        Ok(report) => {
            println!(
                "{} rides written to {}{}",
                report.rides_written,
                out.display(),
                {
                    let files: Vec<&str> = [
                        (report.record_written, "record.json"),
                        (report.activity_written, "activity.json"),
                        (report.wellness_written, "wellness.json"),
                    ]
                    .into_iter()
                    .filter_map(|(written, name)| written.then_some(name))
                    .collect();
                    if files.is_empty() {
                        String::new()
                    } else {
                        format!(", with {}", files.join(", "))
                    }
                }
            );
            if !report.record_used.is_empty() {
                println!(
                    "read {}, passing over {} older {}",
                    report.record_used,
                    report.records_passed_over,
                    if report.records_passed_over == 1 {
                        "record"
                    } else {
                        "records"
                    }
                );
            }
            for folder in &report.other_libraries {
                println!("another key id under this recovery key is in {folder}/");
            }
            if !report.rides_without_fit.is_empty() {
                println!(
                    "{} rides are held only as Veloq's own rows, with no file written: {}",
                    report.rides_without_fit.len(),
                    report.rides_without_fit.join(", ")
                );
            }
            for problem in &report.problems {
                eprintln!("veloq-unseal: {problem}");
            }
            if report.problems.is_empty() {
                ExitCode::SUCCESS
            } else {
                ExitCode::from(1)
            }
        }
        Err(e) => {
            eprintln!("veloq-unseal: {e}");
            ExitCode::from(1)
        }
    }
}
