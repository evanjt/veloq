//! A Model Context Protocol server on stdio that reads the athlete's library
//! from the phone, for an agent to answer questions with.
//!
//! Pair first with `veloq-link-read`. The server then connects to the phone on
//! the agent's first call, and again after the phone is lost, saying in the
//! tool's error to open Veloq on the phone.

use std::io::{BufRead, Write};
use std::time::Duration;

use serde_json::Value;
use veloq_link::client::{Connection, Error};
use veloq_link_example::cli::{clock, open};
use veloq_link_example::mcp::{Phone, respond};
use veloq_link_example::saved::Saved;

const WAIT: Duration = Duration::from_secs(30);

#[derive(Default)]
struct Link(Option<Connection>);

impl Phone for Link {
    fn read(&mut self, reads: &[(&str, Value)]) -> Result<Vec<Value>, String> {
        if self.0.is_none() {
            if !matches!(
                Saved::load(&veloq_link_example::cli::state_path()),
                Ok(Some(_))
            ) {
                return Err("This computer is not paired: run `veloq-link-read` once.".into());
            }
            self.0 = Some(open()?.0);
        }
        let connection = self.0.as_mut().expect("opened above");
        match connection.ask_all(reads, WAIT) {
            Ok(answers) => answers
                .into_iter()
                .collect::<Result<_, _>>()
                .map_err(|e| format!("The phone refused the read: {e}")),
            Err(error) => {
                if matches!(error, Error::Lost(_) | Error::TimedOut) {
                    self.0 = None;
                }
                Err(error.to_string())
            }
        }
    }
}

fn main() {
    let mut link = Link::default();
    let mut out = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(answer) = respond(&message, &mut link, clock().1) {
            let _ = writeln!(out, "{answer}");
            let _ = out.flush();
        }
    }
}
