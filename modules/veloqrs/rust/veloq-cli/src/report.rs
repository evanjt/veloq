//! What a command says as it goes: a line for a person, or one JSON object a
//! line for a script with `--json`.

use std::io::Write;
use std::path::PathBuf;

use serde_json::{Value, json};
use veloq_link::driver::{Away, Progress};

/// Something a command has to say.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// The local scan: ride files found, how many the phone already holds, how
    /// many will be sent, and the files that could not be read.
    Scanned {
        files: usize,
        held: usize,
        sending: usize,
        unreadable: Vec<(String, String)>,
    },
    /// Where a transfer stands, or that it waits for the phone.
    Transfer(Progress),
    /// The phone's scan of what was sent, before anything is stored.
    Preview(Value),
    /// The preview was not confirmed, so nothing was stored.
    Declined,
    /// The import ended; the phone's last `import.status`.
    Imported(Value),
    /// What a watched folder's file came to.
    Watched { path: String, outcome: Outcome },
    /// The export was written: the files, the rides and the bytes read.
    Exported {
        files: Vec<PathBuf>,
        rides: u32,
        bytes: u64,
    },
}

/// What became of one file a watched folder gained.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// The phone lacked it and it was stored.
    Sent,
    /// The phone already held it, so nothing crossed the link.
    Held,
    /// It is a ride the phone already held under another name, or was sent a
    /// moment ago.
    Duplicate,
    /// It holds no ride, or could not be read.
    Unreadable(String),
    /// The phone did not store it, with its reason.
    Rejected(String),
    /// The phone cannot be reached; the file waits and is sent when it can.
    Waiting(String),
}

impl Outcome {
    fn word(&self) -> &'static str {
        match self {
            Outcome::Sent => "sent",
            Outcome::Held => "held",
            Outcome::Duplicate => "duplicate",
            Outcome::Unreadable(_) => "unreadable",
            Outcome::Rejected(_) => "rejected",
            Outcome::Waiting(_) => "waiting",
        }
    }

    fn reason(&self) -> Option<&str> {
        match self {
            Outcome::Unreadable(reason) | Outcome::Rejected(reason) | Outcome::Waiting(reason) => {
                Some(reason)
            }
            _ => None,
        }
    }
}

/// Where a command's events go.
pub trait Report {
    fn event(&mut self, event: Event);
}

/// The reason a wait names, in the words the line shows.
#[must_use]
pub fn away_words(reason: Away) -> &'static str {
    match reason {
        Away::Background => "Veloq left the front of the phone",
        Away::Dropped => "the connection dropped",
        Away::Silent => "the phone did not answer",
        Away::Locked => "the phone refuses imports and exports while Veloq is not in front",
    }
}

fn away_word(reason: Away) -> &'static str {
    match reason {
        Away::Background => "background",
        Away::Dropped => "dropped",
        Away::Silent => "silent",
        Away::Locked => "locked",
    }
}

/// The line a person reads while the phone is away.
#[must_use]
pub fn waiting_line(reason: Away) -> String {
    format!(
        "Waiting for the phone: open Veloq on it to continue ({}).",
        away_words(reason)
    )
}

/// Prints events for a person on stderr, the results on stdout, or every event
/// as JSON on stdout. A transfer's progress is said at each tenth of the way,
/// not at every frame.
pub struct Printer<O: Write, E: Write> {
    out: O,
    err: E,
    json: bool,
    tenth: Option<u64>,
}

impl<O: Write, E: Write> Printer<O, E> {
    pub fn new(out: O, err: E, json: bool) -> Self {
        Self {
            out,
            err,
            json,
            tenth: None,
        }
    }

    /// Whether `done` of `size` crosses into a tenth not yet said.
    fn crosses(&mut self, done: u64, size: u64) -> bool {
        let tenth = done.saturating_mul(10).checked_div(size).unwrap_or(10);
        if self.tenth == Some(tenth) {
            return false;
        }
        self.tenth = Some(tenth);
        true
    }

    fn json_of(event: &Event) -> Value {
        match event {
            Event::Scanned {
                files,
                held,
                sending,
                unreadable,
            } => json!({
                "event": "scanned",
                "files": files,
                "held": held,
                "sending": sending,
                "unreadable": unreadable
                    .iter()
                    .map(|(name, reason)| json!({ "name": name, "reason": reason }))
                    .collect::<Vec<_>>(),
            }),
            Event::Transfer(progress) => match progress {
                Progress::Sending { done, size } => {
                    json!({ "event": "sending", "done": done, "size": size })
                }
                Progress::Building { rides, rides_done } => {
                    json!({ "event": "building", "rides": rides, "ridesDone": rides_done })
                }
                Progress::Reading { written, bytes } => {
                    json!({ "event": "reading", "written": written, "bytes": bytes })
                }
                Progress::Importing(status) => json!({ "event": "importing", "status": status }),
                Progress::Waiting { reason } => json!({
                    "event": "waiting",
                    "reason": away_word(*reason),
                    "message": waiting_line(*reason),
                }),
                Progress::Resumed => json!({ "event": "resumed" }),
            },
            Event::Preview(preview) => json!({ "event": "preview", "preview": preview }),
            Event::Declined => json!({ "event": "declined" }),
            Event::Imported(status) => json!({ "event": "imported", "status": status }),
            Event::Watched { path, outcome } => json!({
                "event": "watched",
                "path": path,
                "outcome": outcome.word(),
                "reason": outcome.reason(),
            }),
            Event::Exported {
                files,
                rides,
                bytes,
            } => json!({
                "event": "exported",
                "files": files.iter().map(|path| path.display().to_string()).collect::<Vec<_>>(),
                "rides": rides,
                "bytes": bytes,
            }),
        }
    }

    fn person(&mut self, event: &Event) -> std::io::Result<()> {
        match event {
            Event::Scanned {
                files,
                held,
                sending,
                unreadable,
            } => {
                writeln!(
                    self.err,
                    "Found {files} ride files: the phone holds {held}, {sending} to send."
                )?;
                for (name, reason) in unreadable {
                    writeln!(self.err, "Not read: {name}: {reason}")?;
                }
            }
            Event::Transfer(progress) => match progress {
                Progress::Sending { done, size } if self.crosses(*done, *size) => {
                    writeln!(self.err, "Sending {}", share(*done, *size))?;
                }
                Progress::Reading { written, bytes } if self.crosses(*written, *bytes) => {
                    writeln!(self.err, "Reading {}", share(*written, *bytes))?;
                }
                Progress::Building { rides, rides_done }
                    if self.crosses(u64::from(*rides_done), u64::from(*rides)) =>
                {
                    writeln!(
                        self.err,
                        "The phone is writing the export: {rides_done} of {rides} rides"
                    )?;
                }
                Progress::Waiting { reason } => writeln!(self.err, "{}", waiting_line(*reason))?,
                Progress::Resumed => {
                    self.tenth = None;
                    writeln!(self.err, "The phone is back; carrying on.")?;
                }
                _ => {}
            },
            Event::Preview(preview) => {
                let totals = &preview["totals"];
                let count = |key: &str| totals[key].as_u64().unwrap_or(0);
                writeln!(
                    self.err,
                    "The phone read {} new, {} adding to rides it holds, {} it holds, {} not rides, {} unsupported, {} unreadable.",
                    count("new"),
                    count("enhances"),
                    count("held"),
                    count("notActivity"),
                    count("unsupported"),
                    count("unreadable"),
                )?;
            }
            Event::Declined => writeln!(
                self.err,
                "Nothing was imported: the preview was not confirmed. Pass --yes to confirm from a script."
            )?,
            Event::Imported(status) => {
                let count = |key: &str| status[key].as_u64().unwrap_or(0);
                match status["state"].as_str() {
                    Some("done") => writeln!(
                        self.out,
                        "Imported {} rides ({} already held, {} failed).",
                        count("stored"),
                        count("alreadyStored"),
                        count("failed"),
                    )?,
                    state => writeln!(
                        self.out,
                        "The import ended {}: {}",
                        state.unwrap_or("unread"),
                        status["stopped"]
                            .as_str()
                            .or(status["detail"].as_str())
                            .unwrap_or("no reason given"),
                    )?,
                }
                let failures = status["failures"].as_array().map_or(&[][..], Vec::as_slice);
                for failure in failures {
                    writeln!(
                        self.err,
                        "Not stored: {}: {}",
                        failure["name"].as_str().unwrap_or("unnamed"),
                        failure["reason"].as_str().unwrap_or("no reason given"),
                    )?;
                }
                let unnamed = count("failed").saturating_sub(failures.len() as u64);
                if unnamed > 0 {
                    writeln!(
                        self.err,
                        "Not stored: {unnamed} more files the phone did not name."
                    )?;
                }
            }
            Event::Watched { path, outcome } => match outcome.reason() {
                Some(reason) => writeln!(self.out, "{}: {path}: {reason}", outcome.word())?,
                None => writeln!(self.out, "{}: {path}", outcome.word())?,
            },
            Event::Exported {
                files,
                rides,
                bytes,
            } => {
                writeln!(
                    self.out,
                    "Exported {rides} rides, {bytes} bytes, into {} files.",
                    files.len()
                )?;
                for file in files {
                    writeln!(self.out, "{}", file.display())?;
                }
            }
        }
        Ok(())
    }
}

/// `done` of `size` as a percentage.
fn share(done: u64, size: u64) -> String {
    if size == 0 {
        return "100%".into();
    }
    format!("{}%", done.saturating_mul(100) / size)
}

impl<O: Write, E: Write> Report for Printer<O, E> {
    fn event(&mut self, event: Event) {
        // Output that cannot be written, a closed pipe, does not stop the
        // transfer it reports on.
        if self.json {
            let quiet = match &event {
                Event::Transfer(Progress::Sending { done, size }) => !self.crosses(*done, *size),
                Event::Transfer(Progress::Reading { written, bytes }) => {
                    !self.crosses(*written, *bytes)
                }
                Event::Transfer(Progress::Resumed) => {
                    self.tenth = None;
                    false
                }
                _ => false,
            };
            if !quiet {
                let _ = writeln!(self.out, "{}", Self::json_of(&event));
            }
        } else {
            let _ = self.person(&event);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn printed(json: bool, events: Vec<Event>) -> (String, String) {
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let mut printer = Printer::new(&mut out, &mut err, json);
        for event in events {
            printer.event(event);
        }
        (
            String::from_utf8(out).unwrap(),
            String::from_utf8(err).unwrap(),
        )
    }

    #[test]
    fn a_wait_is_one_json_event_naming_the_reason() {
        let away = Event::Transfer(Progress::Waiting {
            reason: Away::Background,
        });
        let (out, err) = printed(true, vec![away]);
        assert_eq!(err, "");
        let event: Value = serde_json::from_str(out.trim()).unwrap();
        assert_eq!(event["event"], "waiting");
        assert_eq!(event["reason"], "background");
        assert_eq!(event["message"], waiting_line(Away::Background));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_send_is_said_at_each_tenth_and_again_after_a_resume() {
        let sending = |done| Event::Transfer(Progress::Sending { done, size: 100 });
        let (_, err) = printed(
            false,
            vec![
                sending(0),
                sending(3),
                sending(10),
                sending(15),
                Event::Transfer(Progress::Resumed),
                sending(15),
                sending(100),
            ],
        );
        let lines: Vec<&str> = err.lines().collect();
        assert_eq!(
            lines,
            [
                "Sending 0%",
                "Sending 10%",
                "The phone is back; carrying on.",
                "Sending 15%",
                "Sending 100%"
            ]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_finished_import_names_each_failed_file_and_counts_the_unnamed() {
        let status = json!({
            "state": "done",
            "stored": 0,
            "alreadyStored": 0,
            "failed": 3,
            "failures": [{ "name": "bad.gpx", "reason": "cut short" }],
        });
        let (_, err) = printed(false, vec![Event::Imported(status)]);
        assert_eq!(
            err,
            "Not stored: bad.gpx: cut short\nNot stored: 2 more files the phone did not name.\n"
        );
    }
}
