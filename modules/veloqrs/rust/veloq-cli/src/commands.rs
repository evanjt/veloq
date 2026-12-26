//! The subcommands that talk to the phone, each through the link library's
//! transfer driver, which waits for the phone whenever it leaves the front and
//! carries on where it stopped.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};
use veloq_link::client::Error;
use veloq_link::driver::{Connector, Driven, Driver};
use veloq_link_client::atomic::write_atomic;

use crate::methods;
use crate::report::{Event, Report};
use crate::scan::{Local, Scan, Sent, pack, scan};

/// The most digests one `import.check` takes.
pub const CHECK_BATCH: usize = 1000;

/// What `veloq import` came to.
#[derive(Debug)]
pub struct ImportSummary {
    /// Ride files found on this computer.
    pub files: usize,
    /// Of those, the ones the phone already held, which were not sent.
    pub held: usize,
    /// The ones sent, under the names the phone was given.
    pub sent: Vec<Sent>,
    /// The import the phone ran, when anything was sent.
    pub driven: Option<Driven>,
    /// The digests the phone already held.
    pub on_phone: HashSet<String>,
    /// The paths, by number, holding a file that changed after the scan. Its
    /// rides were not sent.
    pub changed: Vec<usize>,
}

impl ImportSummary {
    /// Whether anything sent was stored: nothing to send, or a confirmed import
    /// the phone finished holding at least one of the files sent.
    #[must_use]
    pub fn stored(&self) -> bool {
        let Some(driven) = &self.driven else {
            return true;
        };
        let count = |key: &str| driven.status[key].as_u64().unwrap_or(0);
        let fates = fates(driven, &self.sent);
        fates.contains(&Fate::Stored)
            // Among files the phone did not name, its counts say whether any
            // was stored.
            || (fates.iter().any(|fate| matches!(fate, Fate::Unknown(_)))
                && count("stored") + count("alreadyStored") > 0)
    }
}

/// What the phone did with one file sent to it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fate {
    /// The phone holds it now.
    Stored,
    /// The phone did not store it, with its reason.
    Rejected(String),
    /// The phone failed more files than it names, so this one may be among them.
    Unknown(String),
}

/// What became of each file of `sent`, in that order, read from the final
/// status of the import that carried them.
#[must_use]
pub fn fates(driven: &Driven, sent: &[Sent]) -> Vec<Fate> {
    let status = &driven.status;
    if !driven.confirmed || status["state"] != "done" {
        let why = status["stopped"]
            .as_str()
            .or(status["detail"].as_str())
            .unwrap_or("the import did not finish");
        return vec![Fate::Rejected(why.to_owned()); sent.len()];
    }
    let failures = status["failures"].as_array().map_or(&[][..], Vec::as_slice);
    let reasons: HashMap<&str, &str> = failures
        .iter()
        .filter_map(|failure| {
            let reason = failure["reason"].as_str().unwrap_or("no reason given");
            Some((failure["name"].as_str()?, reason))
        })
        .collect();
    let unnamed = status["failed"]
        .as_u64()
        .is_some_and(|failed| failed > failures.len() as u64);
    sent.iter()
        .map(|file| match reasons.get(file.name.as_str()) {
            Some(reason) => Fate::Rejected((*reason).to_owned()),
            None if unnamed => Fate::Unknown(format!(
                "the phone names only the first {} files it failed, so whether it stored this one is not known",
                failures.len()
            )),
            None => Fate::Stored,
        })
        .collect()
}

/// The digests among `digests` the phone already holds, asked before any byte
/// is sent so a file it has read never crosses the link.
///
/// # Errors
///
/// When the phone ends the link or the wait limit passes, or its answer
/// lists no files.
pub fn held<C: Connector>(
    driver: &mut Driver<C>,
    digests: &[&str],
    report: &mut dyn Report,
) -> Result<HashSet<String>, String> {
    let mut held = HashSet::new();
    for batch in digests.chunks(CHECK_BATCH) {
        let answer = driver
            .ask("import.check", &json!({ "sha256s": batch }), |progress| {
                report.event(Event::Transfer(progress));
            })
            .map_err(|e| e.to_string())?;
        let files = answer["files"]
            .as_array()
            .ok_or("the phone's import.check answer lists no files")?;
        for file in files {
            if file["held"] == true
                && let Some(sha256) = file["sha256"].as_str()
            {
                held.insert(sha256.to_owned());
            }
        }
    }
    Ok(held)
}

/// Scan `paths` here, ask the phone which files it holds, send the rest as one
/// archive and show the phone's preview to `confirm`, which stores the rides
/// when it answers true.
///
/// # Errors
///
/// When a path cannot be walked, the archive cannot be written, or the phone
/// ends the transfer.
pub fn import<C: Connector>(
    driver: &mut Driver<C>,
    paths: &[PathBuf],
    mut confirm: impl FnMut(&Value) -> bool,
    report: &mut dyn Report,
) -> Result<ImportSummary, String> {
    let found = scan(paths)?;
    import_scanned(driver, &found, &mut confirm, report)
}

/// Ask the phone which of the files of `found` it holds, send the rest as one
/// archive and show the phone's preview to `confirm`, as [`import`] does after
/// its scan.
///
/// # Errors
///
/// When the archive cannot be written, or the phone ends the transfer.
pub fn import_scanned<C: Connector>(
    driver: &mut Driver<C>,
    found: &Scan,
    mut confirm: impl FnMut(&Value) -> bool,
    report: &mut dyn Report,
) -> Result<ImportSummary, String> {
    let digests: Vec<&str> = found.files.iter().map(|f| f.sha256.as_str()).collect();
    let on_phone = held(driver, &digests, report)?;
    let unknown: Vec<&Local> = found
        .files
        .iter()
        .filter(|file| !on_phone.contains(&file.sha256))
        .collect();
    report.event(Event::Scanned {
        files: found.files.len(),
        held: found.files.len() - unknown.len(),
        sending: unknown.len(),
        unreadable: found.unreadable.clone(),
    });
    let mut summary = ImportSummary {
        files: found.files.len(),
        held: found.files.len() - unknown.len(),
        sent: Vec::new(),
        driven: None,
        on_phone,
        changed: Vec::new(),
    };
    if unknown.is_empty() {
        return Ok(summary);
    }
    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let archive = dir.path().join("veloq-import.zip");
    let packed = pack(found, &unknown, &archive)?;
    summary.sent = packed.sent;
    summary.changed = packed.changed;
    if summary.sent.is_empty() {
        return Ok(summary);
    }
    let report = RefCell::new(report);
    let outcome = driver
        .import(
            &archive,
            |preview| {
                report.borrow_mut().event(Event::Preview(preview.clone()));
                confirm(preview)
            },
            |progress| report.borrow_mut().event(Event::Transfer(progress)),
        )
        .map_err(|e| e.to_string())?;
    let report = report.into_inner();
    if outcome.confirmed {
        report.event(Event::Imported(outcome.status.clone()));
    } else {
        report.event(Event::Declined);
    }
    summary.driven = Some(outcome);
    Ok(summary)
}

/// Which archive an export writes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Form {
    /// One FIT file a ride.
    Fit,
    /// One GPX file a ride.
    Gpx,
    /// One CSV row a ride.
    Table,
    /// The whole library as an archive Veloq imports again.
    Decrypted,
}

impl Form {
    /// The word `export.begin` takes.
    #[must_use]
    pub fn word(self) -> &'static str {
        match self {
            Form::Fit => "fit",
            Form::Gpx => "gpx",
            Form::Table => "table",
            Form::Decrypted => "decrypted",
        }
    }
}

/// What `veloq export` asks the phone for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportAsk {
    pub form: Form,
    /// Rides starting at this Unix time or later.
    pub since: Option<i64>,
    /// Rides starting at this Unix time or earlier.
    pub until: Option<i64>,
    /// Sport families, as the activity feed groups them; empty keeps every one.
    pub sports: Vec<String>,
}

impl ExportAsk {
    /// The `export.begin` options.
    #[must_use]
    pub fn options(&self) -> Value {
        let mut options = json!({ "form": self.form.word() });
        if let Some(since) = self.since {
            options["since"] = json!(since);
        }
        if let Some(until) = self.until {
            options["until"] = json!(until);
        }
        if !self.sports.is_empty() {
            options["sports"] = json!(self.sports);
        }
        options
    }
}

/// What `veloq export` wrote.
#[derive(Debug)]
pub struct ExportSummary {
    pub files: Vec<PathBuf>,
    pub rides: u32,
    pub bytes: u64,
}

/// Export the library as `ask` says into the folder `dir`, `stamp` naming the
/// files that are not one a ride. A FIT or GPX export is unpacked into one
/// file a ride; a table is one CSV and the whole library one zip.
///
/// # Errors
///
/// When the folder cannot be written, or the phone ends the transfer. A
/// partial file is removed.
pub fn export<C: Connector>(
    driver: &mut Driver<C>,
    ask: &ExportAsk,
    dir: &Path,
    stamp: &str,
    report: &mut dyn Report,
) -> Result<ExportSummary, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let target = match ask.form {
        Form::Fit | Form::Gpx => dir.join(format!(".veloq-export-{stamp}.part")),
        Form::Table => dir.join(format!("veloq-activities-{stamp}.csv")),
        Form::Decrypted => dir.join(format!("veloq-export-{stamp}.zip")),
    };
    let exported = write_atomic(
        &target,
        |out| {
            driver
                .export(&ask.options(), out, |progress| {
                    report.event(Event::Transfer(progress));
                })
                .map_err(|e| e.to_string())
        },
        |e| e.to_string(),
    )?;
    let files = match ask.form {
        Form::Fit | Form::Gpx => {
            let files = unpack(&target, dir);
            let _ = std::fs::remove_file(&target);
            files?
        }
        Form::Table | Form::Decrypted => vec![target],
    };
    let summary = ExportSummary {
        files,
        rides: exported.rides,
        bytes: exported.bytes,
    };
    report.event(Event::Exported {
        files: summary.files.clone(),
        rides: summary.rides,
        bytes: summary.bytes,
    });
    Ok(summary)
}

/// Write every file of the zip at `archive` into `dir`, refusing an entry whose
/// name would leave it.
fn unpack(archive: &Path, dir: &Path) -> Result<Vec<PathBuf>, String> {
    let file = File::open(archive).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    let mut files = Vec::with_capacity(zip.len());
    for at in 0..zip.len() {
        let mut entry = zip.by_index(at).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.enclosed_name().ok_or_else(|| {
            format!(
                "the export holds an entry named outside its folder: {}",
                entry.name().unwrap_or_default()
            )
        })?;
        let path = dir.join(name);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        std::fs::write(&path, bytes).map_err(|e| format!("{}: {e}", path.display()))?;
        files.push(path);
    }
    Ok(files)
}

/// Ask the phone any read, `params` an object or null.
///
/// # Errors
///
/// When `method` changes something, before anything is sent, or the phone
/// refuses the read or ends the link.
pub fn get<C: Connector>(
    driver: &mut Driver<C>,
    method: &str,
    params: &Value,
    report: &mut dyn Report,
) -> Result<Value, String> {
    if methods::find(method).is_some_and(|row| row.write) {
        return Err(format!(
            "{method} is a write, and get only reads. Use `veloq call {method}`."
        ));
    }
    driver
        .ask(method, params, |progress| {
            report.event(Event::Transfer(progress));
        })
        .map_err(|e| refusal(method, &e))
}

/// What a method answers.
#[derive(Debug, Clone, PartialEq)]
pub enum Answer {
    Json(Value),
    /// The bytes of a method that answers no JSON.
    Bytes(Vec<u8>),
}

/// Call any method, read or write, `params` an object. A method this build
/// does not know is sent too, for a phone newer than the command.
///
/// # Errors
///
/// When the phone refuses the method, naming the right it lacks, or ends the
/// link.
pub fn call<C: Connector>(
    driver: &mut Driver<C>,
    method: &str,
    params: &Value,
    report: &mut dyn Report,
) -> Result<Answer, String> {
    let progress = |progress| report.event(Event::Transfer(progress));
    let answer = if methods::find(method).is_some_and(|row| row.raw) {
        driver.ask_raw(method, params, progress).map(Answer::Bytes)
    } else {
        driver.ask(method, params, progress).map(Answer::Json)
    };
    answer.map_err(|e| refusal(method, &e))
}

/// The words for a failed ask. A missing right also says where the phone
/// grants it.
fn refusal(method: &str, error: &Error) -> String {
    let Error::Remote(why) = error else {
        return error.to_string();
    };
    let switch = why
        .starts_with("not permitted")
        .then(|| methods::find(method))
        .flatten()
        .and_then(|row| match row.scope.as_str() {
            "edit" => Some("Allow changes"),
            "import" => Some("Allow imports"),
            "delete" => Some("Allow deleting"),
            _ => None,
        });
    match switch {
        Some(switch) => format!(
            "{why}. In Veloq on the phone, open Linked devices, choose this computer and turn on {switch}."
        ),
        None if why.starts_with("bad params") => format!(
            "the phone refused {method}: {why}. veloq methods {method} lists its parameters."
        ),
        None => format!("the phone refused {method}: {why}"),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use veloq_link::transfer::Imported;

    /// A confirmed import of `sent` that the phone finished, having stored
    /// `stored` of them and failed each of `failures`.
    pub(crate) fn finished(
        sent: Vec<Sent>,
        stored: u32,
        failures: &[(&str, &str)],
    ) -> ImportSummary {
        let listed: Vec<Value> = failures
            .iter()
            .map(|(name, reason)| json!({ "name": name, "key": null, "reason": reason }))
            .collect();
        ImportSummary {
            files: sent.len(),
            held: 0,
            sent,
            driven: Some(Driven {
                imported: Imported {
                    import_id: 1,
                    resumed_from: 0,
                    job_id: 1,
                },
                status: json!({
                    "state": "done",
                    "stored": stored,
                    "alreadyStored": 0,
                    "failed": listed.len(),
                    "failures": listed,
                }),
                preview: Value::Null,
                confirmed: true,
            }),
            on_phone: HashSet::new(),
            changed: Vec::new(),
        }
    }

    fn packed(name: &str) -> Sent {
        Sent {
            sha256: format!("digest of {name}"),
            name: name.into(),
        }
    }

    #[test]
    fn an_import_whose_every_file_failed_stored_nothing() {
        let summary = finished(vec![packed("bad.gpx")], 0, &[("bad.gpx", "cut short")]);
        assert!(!summary.stored());
    }

    #[test]
    fn an_import_with_one_file_stored_and_one_failed_stored_something() {
        let sent = vec![packed("bad.gpx"), packed("1-bad.gpx")];
        let summary = finished(sent.clone(), 1, &[("1-bad.gpx", "cut short")]);
        assert!(summary.stored());
        assert_eq!(
            fates(summary.driven.as_ref().unwrap(), &sent),
            [Fate::Stored, Fate::Rejected("cut short".into())]
        );
    }

    #[test]
    fn a_file_the_phone_failed_but_did_not_name_is_not_called_stored() {
        let sent = vec![packed("a.fit"), packed("b.fit")];
        let mut summary = finished(sent.clone(), 0, &[("a.fit", "cut short")]);
        let driven = summary.driven.as_mut().unwrap();
        driven.status["failed"] = json!(2);
        assert!(matches!(fates(driven, &sent)[1], Fate::Unknown(_)));
        assert!(!summary.stored());
    }

    #[test]
    fn a_bad_params_refusal_points_at_the_methods_command() {
        let refused = refusal(
            "routes.screen",
            &Error::Remote("bad params: unknown field `grouping`".into()),
        );
        assert!(refused.ends_with("veloq methods routes.screen lists its parameters."));
        let other = refusal("routes.screen", &Error::Remote("busy".into()));
        assert!(!other.contains("veloq methods"));
    }

    #[test]
    fn routes_screen_lists_its_sort_values_and_marks_nothing_required() {
        let fields = methods::fields("routes.screen");
        let sort = fields.iter().find(|f| f.name == "groupSort").unwrap();
        assert!(sort.kind.contains("nearby, activities, distance, name"));
        let away = fields.iter().find(|f| f.name == "maxAwayM").unwrap();
        assert_eq!((away.unit.as_deref(), away.depth), (Some("metre"), 1));
        assert!(fields.iter().any(|f| f.name == "userLat"));
        assert!(fields.iter().filter(|f| f.depth == 0).all(|f| !f.required));
    }

    #[test]
    fn nearby_places_marks_its_point_and_sport_required() {
        let text = methods::describe(methods::find("nearby.places").unwrap());
        for name in ["latitude", "longitude", "sport"] {
            let line = text
                .lines()
                .find(|l| l.trim_start().starts_with(name))
                .unwrap();
            assert!(line.contains("required"), "{line}");
        }
        let kinds = text
            .lines()
            .find(|l| l.trim_start().starts_with("kinds"))
            .unwrap();
        assert!(kinds.contains("optional"));
        assert!(text.contains("veloq get nearby.places '{"));
        assert!(text.contains("Answers: FfiLinkNearbyPlaces"));
    }

    #[test]
    fn an_unknown_method_name_has_neighbours() {
        assert!(methods::nearest("routes.scren").contains(&"routes.screen"));
        assert!(methods::find("routes.scren").is_none());
    }
}
