//! `veloq import --watch`: folders kept imported as ride files arrive in them.
//!
//! A file is taken once its size and modification time have not changed for
//! the settle interval, so a file still being written is not read half done.
//! It is scanned here, its digest is checked against the phone and it is sent
//! only when the phone lacks it. A digest the phone holds, or that was sent
//! earlier in the run, is never sent again, whatever the file is named. While
//! the phone cannot be reached the scanned files wait in memory and go at the
//! next connection that works.
//!
//! The folders are listed again every rescan interval, which is the only
//! thing a network or removable drive offers; the operating system's change
//! notifications, where there are any, only wake the loop sooner.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant, SystemTime};
use veloq_link::request::Farewell;

use veloq_import::walk::reads_name;
use veloq_link::driver::{Connector, Driver};

use crate::commands::import_scanned;
use crate::report::{Event, Outcome, Report};
use crate::scan::{Local, Scan, scan};

/// What a file looked like when it was listed: it is still being written while
/// either of these keeps changing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stamp {
    pub len: u64,
    pub modified: Option<SystemTime>,
}

/// One file a listing found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Seen {
    pub path: PathBuf,
    pub stamp: Stamp,
}

/// What one delivery to the phone settled.
#[derive(Debug, Default)]
pub struct Delivery {
    /// The digests the phone already held.
    pub held: HashSet<String>,
    /// The digests the phone stored.
    pub stored: HashSet<String>,
    /// Why the phone did not store the rest, when it refused them.
    pub rejected: Option<String>,
}

/// The phone, reached once for everything that waits.
pub trait Phone {
    /// Ask which of the files of `found` the phone holds and send the rest.
    ///
    /// # Errors
    ///
    /// When the phone cannot be reached or the transfer ends; the files are
    /// offered again later.
    fn deliver(&mut self, found: &Scan, report: &mut dyn Report) -> Result<Delivery, String>;
}

/// The paired phone over the link: each delivery opens its own connection and
/// lets it go when the delivery ends, so the link is held only while there is
/// something to send.
pub struct Linked<C: Connector, F: FnMut() -> Result<Driver<C>, String>> {
    open: F,
}

impl<C: Connector, F: FnMut() -> Result<Driver<C>, String>> Linked<C, F> {
    pub fn new(open: F) -> Self {
        Self { open }
    }
}

/// Discards what a transfer says as it goes: a watch prints one line a file.
struct Quiet;

impl Report for Quiet {
    fn event(&mut self, _: Event) {}
}

impl<C: Connector, F: FnMut() -> Result<Driver<C>, String>> Phone for Linked<C, F> {
    fn deliver(&mut self, found: &Scan, _: &mut dyn Report) -> Result<Delivery, String> {
        let mut driver = (self.open)()?;
        let summary = import_scanned(&mut driver, found, |_| true, &mut Quiet)?;
        let mut delivery = Delivery {
            held: summary.on_phone,
            ..Delivery::default()
        };
        let Some(driven) = summary.driven else {
            return Ok(delivery);
        };
        if driven.confirmed && driven.status["state"] == "done" {
            delivery.stored = found
                .files
                .iter()
                .map(|file| file.sha256.clone())
                .filter(|sha256| !delivery.held.contains(sha256))
                .collect();
        } else {
            delivery.rejected = Some(
                driven.status["stopped"]
                    .as_str()
                    .or(driven.status["detail"].as_str())
                    .unwrap_or("the import did not finish")
                    .to_owned(),
            );
        }
        Ok(delivery)
    }
}

/// Start the operating system's change notifications for `roots`. The watcher
/// must be kept alive; `None` when the system offers none, and the rescan
/// carries the watch alone.
#[must_use]
pub fn notifier(roots: &[PathBuf]) -> (Option<notify::RecommendedWatcher>, Receiver<()>) {
    use notify::Watcher;
    let (send, receive) = std::sync::mpsc::channel();
    let started = notify::recommended_watcher(move |_| {
        let _ = send.send(());
    })
    .and_then(|mut watcher| {
        for root in roots {
            watcher.watch(root, notify::RecursiveMode::Recursive)?;
        }
        Ok(watcher)
    });
    (started.ok(), receive)
}

/// A scanned file waiting for the phone.
struct Waiting {
    path: PathBuf,
    local: Local,
}

/// The state of a watch: what is still settling, what was taken, what waits.
pub struct Watch {
    settle: Duration,
    retry: Duration,
    /// Each file's stamp and when that stamp was first seen.
    observed: HashMap<PathBuf, (Stamp, Instant)>,
    /// The stamp each file was taken at, so it is taken once.
    taken: HashMap<PathBuf, Stamp>,
    /// Digests the phone holds or was sent.
    known: HashSet<String>,
    waiting: Vec<Waiting>,
    next_try: Option<Instant>,
    said_waiting: bool,
    /// The athlete ended the connection on the phone.
    ended: bool,
}

impl Watch {
    #[must_use]
    pub fn new(settle: Duration, retry: Duration) -> Self {
        Self {
            settle,
            retry,
            observed: HashMap::new(),
            taken: HashMap::new(),
            known: HashSet::new(),
            waiting: Vec::new(),
            next_try: None,
            said_waiting: false,
            ended: false,
        }
    }

    /// Whether the phone ended the link, after which nothing is delivered
    /// until a new watch is started.
    #[must_use]
    pub fn ended(&self) -> bool {
        self.ended
    }

    /// Whether anything still needs a tick before the next rescan: a file
    /// settling, or files waiting for the phone.
    #[must_use]
    pub fn busy(&self) -> bool {
        !self.waiting.is_empty()
            || self
                .observed
                .iter()
                .any(|(path, (stamp, _))| self.taken.get(path) != Some(stamp))
    }

    /// Take the files of `seen` that have settled, scan them, and deliver what
    /// waits to `phone`.
    pub fn tick(
        &mut self,
        now: Instant,
        seen: &[Seen],
        phone: &mut dyn Phone,
        report: &mut dyn Report,
    ) {
        let listed: HashSet<&Path> = seen.iter().map(|file| file.path.as_path()).collect();
        self.observed
            .retain(|path, _| listed.contains(path.as_path()));
        self.taken.retain(|path, _| listed.contains(path.as_path()));
        for file in seen {
            let since = match self.observed.get(&file.path) {
                Some((stamp, since)) if *stamp == file.stamp => *since,
                _ => now,
            };
            self.observed.insert(file.path.clone(), (file.stamp, since));
            let settled = now.saturating_duration_since(since) >= self.settle;
            if settled && self.taken.get(&file.path) != Some(&file.stamp) {
                self.taken.insert(file.path.clone(), file.stamp);
                self.take(&file.path, report);
            }
        }
        if !self.ended && !self.waiting.is_empty() && self.next_try.is_none_or(|at| now >= at) {
            self.flush(now, phone, report);
        }
    }

    fn take(&mut self, path: &Path, report: &mut dyn Report) {
        let name = path.display().to_string();
        let said = |report: &mut dyn Report, outcome| {
            report.event(Event::Watched {
                path: name.clone(),
                outcome,
            });
        };
        let found = match scan(&[path.to_path_buf()]) {
            Ok(found) => found,
            Err(reason) => return said(report, Outcome::Unreadable(reason)),
        };
        if let Some((_, reason)) = found.unreadable.first() {
            return said(report, Outcome::Unreadable(reason.clone()));
        }
        let Some(local) = found.files.into_iter().next() else {
            return said(report, Outcome::Unreadable("holds no ride".into()));
        };
        let waiting_already = self.waiting.iter().any(|w| w.local.sha256 == local.sha256);
        if self.known.contains(&local.sha256) || waiting_already {
            return said(report, Outcome::Duplicate);
        }
        self.waiting.push(Waiting {
            path: path.to_path_buf(),
            local,
        });
    }

    fn flush(&mut self, now: Instant, phone: &mut dyn Phone, report: &mut dyn Report) {
        let found = Scan {
            roots: self.waiting.iter().map(|w| w.path.clone()).collect(),
            files: self
                .waiting
                .iter()
                .enumerate()
                .map(|(root, w)| Local {
                    root,
                    ..w.local.clone()
                })
                .collect(),
            unreadable: Vec::new(),
        };
        match phone.deliver(&found, report) {
            Ok(delivery) => {
                self.said_waiting = false;
                self.next_try = None;
                for file in std::mem::take(&mut self.waiting) {
                    let sha256 = &file.local.sha256;
                    let outcome = if delivery.held.contains(sha256) {
                        Outcome::Held
                    } else if delivery.stored.contains(sha256) {
                        Outcome::Sent
                    } else {
                        Outcome::Rejected(
                            delivery
                                .rejected
                                .clone()
                                .unwrap_or_else(|| "the phone did not store it".into()),
                        )
                    };
                    if matches!(outcome, Outcome::Held | Outcome::Sent) {
                        self.known.insert(sha256.clone());
                    }
                    report.event(Event::Watched {
                        path: file.path.display().to_string(),
                        outcome,
                    });
                }
            }
            Err(reason) => {
                self.ended = reason == Farewell::Disconnected.advice();
                self.next_try = Some(now + self.retry);
                if self.ended || !self.said_waiting {
                    self.said_waiting = true;
                    let count = self.waiting.len();
                    report.event(Event::Watched {
                        path: format!("{count} files"),
                        outcome: Outcome::Waiting(reason),
                    });
                }
            }
        }
    }
}

/// Every file below `roots` that the import reads by name, with its stamp. A
/// root that is itself a file is listed as that file; what cannot be read is
/// left out, and a later listing finds it again.
#[must_use]
pub fn list(roots: &[PathBuf]) -> Vec<Seen> {
    let mut seen = Vec::new();
    let mut stack: Vec<PathBuf> = roots.to_vec();
    while let Some(path) = stack.pop() {
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        if meta.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&path) {
                stack.extend(entries.flatten().map(|entry| entry.path()));
            }
        } else if meta.is_file()
            && path
                .file_name()
                .is_some_and(|name| reads_name(&name.to_string_lossy()))
        {
            seen.push(Seen {
                path,
                stamp: Stamp {
                    len: meta.len(),
                    modified: meta.modified().ok(),
                },
            });
        }
    }
    seen
}

/// Watch `roots` until the process ends or the phone ends the link. `wake` carries the operating
/// system's change notifications, which only end a wait early.
pub fn run(
    roots: &[PathBuf],
    watch: &mut Watch,
    rescan: Duration,
    wake: &Receiver<()>,
    phone: &mut dyn Phone,
    report: &mut dyn Report,
) {
    loop {
        watch.tick(Instant::now(), &list(roots), phone, report);
        if watch.ended() {
            return;
        }
        let wait = if watch.busy() {
            (watch.settle / 2).clamp(Duration::from_millis(50), rescan)
        } else {
            rescan
        };
        match wake.recv_timeout(wait) {
            Ok(()) | Err(RecvTimeoutError::Timeout) => {}
            // No notifier: the rescan alone carries the watch.
            Err(RecvTimeoutError::Disconnected) => std::thread::sleep(wait),
        }
        while wake.try_recv().is_ok() {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[derive(Default)]
    struct Recorder(Vec<Event>);

    impl Report for Recorder {
        fn event(&mut self, event: Event) {
            self.0.push(event);
        }
    }

    impl Recorder {
        fn outcomes(&self) -> Vec<Outcome> {
            self.0
                .iter()
                .filter_map(|event| match event {
                    Event::Watched { outcome, .. } => Some(outcome.clone()),
                    _ => None,
                })
                .collect()
        }
    }

    /// A phone counting what crosses to it, reachable or not.
    #[derive(Default)]
    struct FakePhone {
        up: bool,
        holds: HashSet<String>,
        received: Vec<String>,
        asked: usize,
    }

    impl Phone for FakePhone {
        fn deliver(&mut self, found: &Scan, _: &mut dyn Report) -> Result<Delivery, String> {
            self.asked += 1;
            if !self.up {
                return Err("the phone is not reachable".into());
            }
            let mut delivery = Delivery::default();
            for file in &found.files {
                if self.holds.contains(&file.sha256) {
                    delivery.held.insert(file.sha256.clone());
                } else {
                    self.holds.insert(file.sha256.clone());
                    self.received.push(file.sha256.clone());
                    delivery.stored.insert(file.sha256.clone());
                }
            }
            Ok(delivery)
        }
    }

    const SETTLE: Duration = Duration::from_secs(2);
    const RETRY: Duration = Duration::from_secs(5);

    /// A phone whose athlete ends the connection on the first delivery.
    #[derive(Default)]
    struct Disconnecting {
        asked: usize,
    }

    impl Phone for Disconnecting {
        fn deliver(&mut self, _: &Scan, _: &mut dyn Report) -> Result<Delivery, String> {
            self.asked += 1;
            Err(Farewell::Disconnected.advice().to_owned())
        }
    }

    fn digest_of(bytes: &[u8]) -> String {
        veloq_import::file_digest(bytes)
    }

    fn write(path: &Path, bytes: &[u8]) {
        std::fs::write(path, bytes).unwrap();
    }

    fn append(path: &Path, bytes: &[u8]) {
        let mut file = std::fs::OpenOptions::new().append(true).open(path).unwrap();
        file.write_all(bytes).unwrap();
        // A coarse clock can leave the stamp's time unchanged; the length
        // moves, which is the part the test controls.
        file.sync_all().unwrap();
    }

    fn tick(
        watch: &mut Watch,
        at: Instant,
        dir: &Path,
        phone: &mut FakePhone,
        report: &mut Recorder,
    ) {
        watch.tick(at, &list(&[dir.to_path_buf()]), phone, report);
    }

    #[test]
    fn a_file_written_in_two_halves_is_sent_once_whole_and_its_copy_is_not_sent() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut phone = FakePhone {
            up: true,
            ..FakePhone::default()
        };
        let mut report = Recorder::default();
        let ride = dir.path().join("morning.fit");
        write(&ride, b"first half of the ride, ");
        tick(&mut watch, t0, dir.path(), &mut phone, &mut report);
        append(&ride, b"second half of the ride");
        // The first half had been still for a second; the second half moves
        // the stamp, so the clock restarts.
        tick(
            &mut watch,
            t0 + Duration::from_secs(1),
            dir.path(),
            &mut phone,
            &mut report,
        );
        tick(
            &mut watch,
            t0 + Duration::from_secs(2),
            dir.path(),
            &mut phone,
            &mut report,
        );
        assert_eq!(phone.received.len(), 0, "sent before the file settled");
        tick(
            &mut watch,
            t0 + Duration::from_secs(3),
            dir.path(),
            &mut phone,
            &mut report,
        );
        let whole = digest_of(b"first half of the ride, second half of the ride");
        assert_eq!(phone.received, std::slice::from_ref(&whole));
        assert_eq!(report.outcomes(), [Outcome::Sent]);

        let copy = dir.path().join("morning copy.fit");
        std::fs::copy(&ride, &copy).unwrap();
        tick(
            &mut watch,
            t0 + Duration::from_secs(4),
            dir.path(),
            &mut phone,
            &mut report,
        );
        tick(
            &mut watch,
            t0 + Duration::from_secs(7),
            dir.path(),
            &mut phone,
            &mut report,
        );
        assert_eq!(phone.received, [whole], "the copy crossed the link");
        assert_eq!(phone.asked, 1, "the copy was asked about");
        assert_eq!(report.outcomes(), [Outcome::Sent, Outcome::Duplicate]);
    }

    #[test]
    fn a_file_waiting_for_an_unreachable_phone_is_sent_when_it_returns_and_only_once() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut phone = FakePhone::default();
        let mut report = Recorder::default();
        write(&dir.path().join("evening.fit"), b"an evening ride");
        tick(&mut watch, t0, dir.path(), &mut phone, &mut report);
        tick(&mut watch, t0 + SETTLE, dir.path(), &mut phone, &mut report);
        assert_eq!(phone.asked, 1);
        assert_eq!(phone.received.len(), 0);
        assert!(watch.busy(), "the file is no longer remembered");

        // Still inside the retry interval: the phone is not asked again.
        tick(
            &mut watch,
            t0 + SETTLE + Duration::from_secs(1),
            dir.path(),
            &mut phone,
            &mut report,
        );
        assert_eq!(phone.asked, 1);

        phone.up = true;
        tick(
            &mut watch,
            t0 + SETTLE + RETRY,
            dir.path(),
            &mut phone,
            &mut report,
        );
        assert_eq!(phone.received, [digest_of(b"an evening ride")]);
        tick(
            &mut watch,
            t0 + SETTLE + RETRY * 3,
            dir.path(),
            &mut phone,
            &mut report,
        );
        assert_eq!(phone.received.len(), 1);
        assert_eq!(phone.asked, 2);
        assert!(!watch.busy());
        let outcomes = report.outcomes();
        assert!(matches!(outcomes[0], Outcome::Waiting(_)), "{outcomes:?}");
        assert_eq!(outcomes[1..], [Outcome::Sent]);
    }

    #[test]
    fn a_file_the_phone_holds_is_reported_held_and_a_changed_file_is_taken_again() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut phone = FakePhone {
            up: true,
            ..FakePhone::default()
        };
        phone.holds.insert(digest_of(b"already there"));
        let mut report = Recorder::default();
        let path = dir.path().join("a.fit");
        write(&path, b"already there");
        tick(&mut watch, t0, dir.path(), &mut phone, &mut report);
        tick(&mut watch, t0 + SETTLE, dir.path(), &mut phone, &mut report);
        assert_eq!(phone.received.len(), 0);

        write(&path, b"already there, then changed");
        tick(
            &mut watch,
            t0 + SETTLE * 2,
            dir.path(),
            &mut phone,
            &mut report,
        );
        tick(
            &mut watch,
            t0 + SETTLE * 4,
            dir.path(),
            &mut phone,
            &mut report,
        );
        assert_eq!(phone.received, [digest_of(b"already there, then changed")]);
        assert_eq!(report.outcomes(), [Outcome::Held, Outcome::Sent]);
    }

    #[test]
    fn a_listing_names_only_files_the_import_reads_and_finds_them_in_subfolders() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        write(&dir.path().join("sub").join("run.GPX"), b"<gpx/>");
        write(&dir.path().join("notes.txt"), b"not a ride");
        let names: Vec<String> = list(&[dir.path().to_path_buf()])
            .iter()
            .map(|seen| {
                seen.path
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(names, ["run.GPX"]);
    }

    #[test]
    fn a_phone_that_ends_the_link_is_not_dialled_again() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut phone = Disconnecting::default();
        let mut report = Recorder::default();
        write(&dir.path().join("evening.fit"), b"a ride");
        for after in [0, 3, 20, 60] {
            watch.tick(
                t0 + Duration::from_secs(after),
                &list(&[dir.path().to_path_buf()]),
                &mut phone,
                &mut report,
            );
        }
        assert_eq!(phone.asked, 1);
        assert!(watch.ended());
    }
}
