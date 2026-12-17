//! `veloq agent`: a Model Context Protocol server on stdio that reads the athlete's
//! library from the phone, for an agent to answer questions with.

use std::io::{BufRead, Write};
use std::time::Duration;

use serde_json::Value;
use veloq_link::client::{Connection, Error};
use veloq_link::driver::{Away, Connector};
use veloq_link_client::mcp::{Phone, respond};

/// How long one tool's reads may take.
const WAIT: Duration = Duration::from_secs(30);

/// The phone as the agent's tools see it: connected on the first read, and again after
/// the phone is lost.
pub struct Agent<C: Connector, F: FnMut() -> Result<C, String>> {
    link: F,
    open: Option<(C, Connection)>,
}

impl<C: Connector, F: FnMut() -> Result<C, String>> Agent<C, F> {
    /// An agent's phone reached through what `link` gives, asked again for every
    /// connection.
    pub fn new(link: F) -> Self {
        Self { link, open: None }
    }

    /// Answer each JSON-RPC line of `input` on `output` until `input` ends.
    ///
    /// # Errors
    ///
    /// When `output` cannot be written.
    pub fn serve(
        &mut self,
        input: impl BufRead,
        mut output: impl Write,
        now_wall: impl Fn() -> i64,
    ) -> std::io::Result<()> {
        for line in input.lines().map_while(Result::ok) {
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if let Some(answer) = respond(&message, self, now_wall()) {
                writeln!(output, "{answer}")?;
                output.flush()?;
            }
        }
        Ok(())
    }
}

/// The words for `error`, once `link` has heard of one that ends it.
fn failed(link: &mut impl Connector, error: &Error) -> String {
    if Away::of(error).is_none() {
        link.ended(error);
    }
    error.to_string()
}

impl<C: Connector, F: FnMut() -> Result<C, String>> Phone for Agent<C, F> {
    fn read(&mut self, reads: &[(&str, Value)]) -> Result<Vec<Value>, String> {
        let (mut link, mut connection) = match self.open.take() {
            Some(open) => open,
            None => {
                let mut link = (self.link)()?;
                let connection = link.connect().map_err(|error| failed(&mut link, &error))?;
                (link, connection)
            }
        };
        match connection.ask_all(reads, WAIT) {
            Ok(answers) => {
                self.open = Some((link, connection));
                answers
                    .into_iter()
                    .collect::<Result<_, _>>()
                    .map_err(|e| format!("The phone refused the read: {e}"))
            }
            Err(error) => {
                let words = failed(&mut link, &error);
                if !matches!(error, Error::Lost(_) | Error::TimedOut) {
                    self.open = Some((link, connection));
                }
                Err(words)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use serde_json::json;
    use veloq_link::request::Farewell;

    use super::*;

    /// A phone that fails every dial, and what its link was told had ended it.
    struct Failing<'a>(Error, &'a RefCell<Vec<Error>>);

    impl Connector for Failing<'_> {
        fn connect(&mut self) -> Result<Connection, Error> {
            Err(self.0.clone())
        }

        fn ended(&mut self, error: &Error) {
            self.1.borrow_mut().push(error.clone());
        }
    }

    /// What one tool call answers over the phone `link` gives.
    fn called<C: Connector>(link: impl FnMut() -> Result<C, String>) -> Value {
        let call = json!({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": { "name": "library", "arguments": {} },
        });
        let mut out = Vec::new();
        Agent::new(link)
            .serve(format!("not json\n{call}\n").as_bytes(), &mut out, || 0)
            .unwrap();
        let answer: Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(answer["result"]["isError"], true, "{answer}");
        answer["result"]["content"][0]["text"].clone()
    }

    #[test]
    fn a_tool_call_with_no_phone_to_reach_tells_the_agent_why() {
        let unpaired = || Err::<Failing, _>("run `veloq pair` first".to_owned());
        assert_eq!(called(unpaired), "run `veloq pair` first");
    }

    #[test]
    fn the_link_hears_that_it_was_removed_and_not_that_the_phone_is_away() {
        let told = RefCell::default();
        let removed = Error::Lost(Some(Farewell::Removed));
        for error in [Error::TimedOut, removed.clone()] {
            let words = called(|| Ok(Failing(error.clone(), &told)));
            assert_eq!(words, error.to_string());
        }
        assert_eq!(*told.borrow(), [removed]);
    }
}
