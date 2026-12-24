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

/// The answers to `reads` over the connection kept in `open`, or over one `dial`
/// makes. A kept connection the phone has ended meanwhile (it drops a link whose checks
/// stop between two tool calls) is dialled again once and the reads asked afresh: every
/// read is safe to repeat. A connection that was just dialled is not retried, and neither
/// is one a farewell ended for good.
fn read_kept<L: Connector, K>(
    open: &mut Option<(L, K)>,
    mut dial: impl FnMut() -> Result<(L, K), String>,
    mut ask: impl FnMut(&mut K) -> Result<Vec<Result<Value, String>>, Error>,
    mut ended: impl FnMut(&mut L, &Error) -> String,
) -> Result<Vec<Value>, String> {
    let mut kept = open.take();
    loop {
        let was_kept = kept.is_some();
        let (mut link, mut connection) = match kept.take() {
            Some(pair) => pair,
            None => dial()?,
        };
        match ask(&mut connection) {
            Ok(answers) => {
                *open = Some((link, connection));
                return answers
                    .into_iter()
                    .collect::<Result<_, _>>()
                    .map_err(|e| format!("The phone refused the read: {e}"));
            }
            Err(error) => {
                let lost = matches!(error, Error::Lost(_) | Error::TimedOut);
                if lost && was_kept && Away::of(&error).is_some() {
                    continue;
                }
                let words = ended(&mut link, &error);
                if !lost {
                    *open = Some((link, connection));
                }
                return Err(words);
            }
        }
    }
}

impl<C: Connector, F: FnMut() -> Result<C, String>> Phone for Agent<C, F> {
    fn read(&mut self, reads: &[(&str, Value)]) -> Result<Vec<Value>, String> {
        let link = &mut self.link;
        read_kept(
            &mut self.open,
            || {
                let mut link = link()?;
                let connection = link.connect().map_err(|error| failed(&mut link, &error))?;
                Ok((link, connection))
            },
            |connection| connection.ask_all(reads, WAIT),
            failed,
        )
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

    /// A link that has heard nothing of any ending.
    struct Quiet;

    impl Connector for Quiet {
        fn connect(&mut self) -> Result<Connection, Error> {
            Err(Error::NoPath)
        }
    }

    /// Scenario: the phone ended a kept connection while the agent was idle, and the
    /// next dial works. Expected behaviour: the next read dials again and is answered,
    /// with no error.
    #[test]
    fn a_kept_connection_the_phone_ended_is_dialled_again_for_the_next_read() {
        let mut open = Some((Quiet, 0_u32));
        let mut dials = 0;
        let answers = read_kept(
            &mut open,
            || {
                dials += 1;
                Ok((Quiet, 1))
            },
            |connection| match *connection {
                0 => Err(Error::Lost(None)),
                _ => Ok(vec![Ok(json!("answer"))]),
            },
            |_, error| error.to_string(),
        );
        assert_eq!(answers, Ok(vec![json!("answer")]));
        assert_eq!(dials, 1);
        assert!(open.is_some());
    }

    #[test]
    fn a_connection_just_dialled_that_is_lost_is_not_dialled_again() {
        let mut open: Option<(Quiet, u32)> = None;
        let mut dials = 0;
        let answers = read_kept(
            &mut open,
            || {
                dials += 1;
                Ok((Quiet, 1))
            },
            |_| Err(Error::TimedOut),
            |_, error| error.to_string(),
        );
        assert_eq!(answers, Err(Error::TimedOut.to_string()));
        assert_eq!(dials, 1);
        assert!(open.is_none());
    }

    #[test]
    fn a_kept_connection_removed_by_the_phone_is_not_dialled_again() {
        let mut open = Some((Quiet, 0_u32));
        let answers = read_kept(
            &mut open,
            || panic!("a removed pairing is not dialled"),
            |_| Err(Error::Lost(Some(Farewell::Removed))),
            |_, error| error.to_string(),
        );
        assert!(answers.is_err());
        assert!(open.is_none());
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
