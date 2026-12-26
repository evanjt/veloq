//! `veloq import --watch`: folders kept imported as ride files arrive in them.
//!
//! A file is taken once its size and modification time have not changed for
//! the settle interval, so a file still being written is not read half done.
//! It is scanned here, its digest is checked against the phone and it is sent
//! only when the phone lacks it. A digest the phone holds, or that was sent
//! earlier in the run, is never sent again, whatever the file is named. While
//! the phone cannot be reached the scanned files wait in memory and go at the
//! next connection that works. A waiting file that has left its folder or
//! changed is no longer waiting: it is reported, and a changed file is read
//! again once it settles.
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

use crate::commands::{Fate, ImportSummary, fates, import_scanned};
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
    /// The digests the phone did not store, each with why.
    pub rejected: HashMap<String, String>,
    /// The waiting files, by place in the batch, whose bytes changed after
    /// they were scanned. None of their rides were sent.
    pub changed: HashSet<usize>,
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
        Ok(delivery_of(summary))
    }
}

/// What the phone's answer to one import settles for the files it was sent.
fn delivery_of(summary: ImportSummary) -> Delivery {
    let mut delivery = Delivery {
        held: summary.on_phone,
        changed: summary.changed.into_iter().collect(),
        ..Delivery::default()
    };
    let Some(driven) = summary.driven else {
        return delivery;
    };
    for (file, fate) in summary.sent.iter().zip(fates(&driven, &summary.sent)) {
        match fate {
            Fate::Stored => {
                delivery.stored.insert(file.sha256.clone());
            }
            Fate::Rejected(why) | Fate::Unknown(why) => {
                delivery.rejected.insert(file.sha256.clone(), why);
            }
        }
    }
    delivery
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

/// A scanned file waiting for the phone, with each ride in it the phone lacks
/// and the stamp it was scanned at.
struct Waiting {
    path: PathBuf,
    stamp: Stamp,
    rides: Vec<Local>,
}

/// A file taken: the stamp it was taken at, and every digest it held then.
struct Taken {
    stamp: Stamp,
    digests: Vec<String>,
}

/// A file's stamp as a listing reports it, or `None` when it is not there.
fn stamp_of(path: &Path) -> Option<Stamp> {
    let meta = std::fs::metadata(path).ok()?;
    meta.is_file().then(|| stamp_from(&meta))
}

fn stamp_from(meta: &std::fs::Metadata) -> Stamp {
    Stamp {
        len: meta.len(),
        modified: meta.modified().ok(),
    }
}

fn said(report: &mut dyn Report, path: &Path, outcome: Outcome) {
    report.event(Event::Watched {
        path: path.display().to_string(),
        outcome,
    });
}

/// What became of one file's rides: sent when the phone stored at least one
/// and holds all of them, held when it held all of them, and rejected naming
/// each ride it neither stored nor held.
fn outcome_of(file: &Waiting, delivery: &Delivery) -> Outcome {
    let mut stored = false;
    let mut refused = Vec::new();
    for ride in &file.rides {
        if delivery.held.contains(&ride.sha256) {
            continue;
        }
        if delivery.stored.contains(&ride.sha256) {
            stored = true;
            continue;
        }
        let why = delivery
            .rejected
            .get(&ride.sha256)
            .cloned()
            .unwrap_or_else(|| "the phone did not store it".into());
        refused.push(if file.rides.len() == 1 {
            why
        } else {
            format!("{}: {why}", ride.name)
        });
    }
    if !refused.is_empty() {
        Outcome::Rejected(refused.join("; "))
    } else if stored {
        Outcome::Sent
    } else {
        Outcome::Held
    }
}

/// The state of a watch: what is still settling, what was taken, what waits.
pub struct Watch {
    settle: Duration,
    retry: Duration,
    /// Each file's stamp and when that stamp was first seen.
    observed: HashMap<PathBuf, (Stamp, Instant)>,
    /// Each file as it was taken, so it is taken once per stamp.
    taken: HashMap<PathBuf, Taken>,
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
                .any(|(path, (stamp, _))| self.taken.get(path).map(|t| &t.stamp) != Some(stamp))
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
        let now_listed: HashMap<&Path, Stamp> = seen
            .iter()
            .map(|file| (file.path.as_path(), file.stamp))
            .collect();
        self.drop_changed(|path| now_listed.get(path).copied(), report);
        for file in seen {
            let since = match self.observed.get(&file.path) {
                Some((stamp, since)) if *stamp == file.stamp => *since,
                _ => now,
            };
            self.observed.insert(file.path.clone(), (file.stamp, since));
            let settled = now.saturating_duration_since(since) >= self.settle;
            let taken_at = self.taken.get(&file.path).map(|t| &t.stamp);
            if settled && taken_at != Some(&file.stamp) {
                let digests = self.take(&file.path, file.stamp, report);
                self.taken.insert(
                    file.path.clone(),
                    Taken {
                        stamp: file.stamp,
                        digests,
                    },
                );
            }
        }
        if !self.ended && !self.waiting.is_empty() && self.next_try.is_none_or(|at| now >= at) {
            self.flush(now, phone, report);
        }
    }

    /// Stop waiting for each waiting file that is no longer at the stamp it was
    /// taken at, reporting each, and read again every file that was passed over
    /// because of a dropped one's digest. `current` answers a file's stamp now,
    /// or `None` when it is gone. Returns whether any file was dropped.
    fn drop_changed(
        &mut self,
        current: impl Fn(&Path) -> Option<Stamp>,
        report: &mut dyn Report,
    ) -> bool {
        let mut dropped = Vec::new();
        let mut kept = Vec::with_capacity(self.waiting.len());
        for file in std::mem::take(&mut self.waiting) {
            match current(&file.path) {
                Some(stamp) if stamp == file.stamp => kept.push(file),
                Some(_) => {
                    said(
                        report,
                        &file.path,
                        Outcome::Dropped("changed before it was sent; it is read again".into()),
                    );
                    dropped.push(file);
                }
                None => {
                    said(
                        report,
                        &file.path,
                        Outcome::Dropped("left its folder before it was sent".into()),
                    );
                    dropped.push(file);
                }
            }
        }
        self.waiting = kept;
        if dropped.is_empty() {
            return false;
        }
        self.release(&dropped);
        true
    }

    fn release(&mut self, dropped: &[Waiting]) {
        // A file passed over because a digest was already waiting, as a copy or
        // a moved file is, has no other route to the phone once that waiting
        // file is dropped: it is read again.
        let released: HashSet<String> = dropped
            .iter()
            .flat_map(|file| file.rides.iter().map(|ride| ride.sha256.clone()))
            .filter(|sha256| {
                !self.known.contains(sha256)
                    && !self
                        .waiting
                        .iter()
                        .any(|w| w.rides.iter().any(|r| &r.sha256 == sha256))
            })
            .collect();
        self.taken
            .retain(|_, taken| !taken.digests.iter().any(|d| released.contains(d)));
    }

    /// Scan the file at `path`, taken at `stamp`, and queue the rides the phone
    /// lacks. Returns every digest the file held, whether or not it was queued.
    fn take(&mut self, path: &Path, stamp: Stamp, report: &mut dyn Report) -> Vec<String> {
        let found = match scan(&[path.to_path_buf()]) {
            Ok(found) => found,
            Err(reason) => {
                said(report, path, Outcome::Unreadable(reason));
                return Vec::new();
            }
        };
        let digests: Vec<String> = found.files.iter().map(|f| f.sha256.clone()).collect();
        if let Some((_, reason)) = found.unreadable.first() {
            said(report, path, Outcome::Unreadable(reason.clone()));
            return digests;
        }
        if found.files.is_empty() {
            said(report, path, Outcome::Unreadable("holds no ride".into()));
            return digests;
        }
        let rides: Vec<Local> = found
            .files
            .into_iter()
            .filter(|local| {
                !self.known.contains(&local.sha256)
                    && !self
                        .waiting
                        .iter()
                        .any(|w| w.rides.iter().any(|r| r.sha256 == local.sha256))
            })
            .collect();
        if rides.is_empty() {
            said(report, path, Outcome::Duplicate);
        } else {
            self.waiting.push(Waiting {
                path: path.to_path_buf(),
                stamp,
                rides,
            });
        }
        digests
    }

    fn flush(&mut self, now: Instant, phone: &mut dyn Phone, report: &mut dyn Report) {
        let found = Scan {
            roots: self.waiting.iter().map(|w| w.path.clone()).collect(),
            files: self
                .waiting
                .iter()
                .enumerate()
                .flat_map(|(root, w)| {
                    w.rides.iter().map(move |local| Local {
                        root,
                        ..local.clone()
                    })
                })
                .collect(),
            unreadable: Vec::new(),
        };
        match phone.deliver(&found, report) {
            Ok(delivery) => {
                self.said_waiting = false;
                self.next_try = None;
                let mut changed = Vec::new();
                for (at, file) in std::mem::take(&mut self.waiting).into_iter().enumerate() {
                    if delivery.changed.contains(&at) {
                        said(
                            report,
                            &file.path,
                            Outcome::Dropped(
                                "changed while it was being sent; it is read again".into(),
                            ),
                        );
                        changed.push(file);
                        continue;
                    }
                    for ride in &file.rides {
                        if delivery.held.contains(&ride.sha256)
                            || delivery.stored.contains(&ride.sha256)
                        {
                            self.known.insert(ride.sha256.clone());
                        }
                    }
                    let outcome = outcome_of(&file, &delivery);
                    report.event(Event::Watched {
                        path: file.path.display().to_string(),
                        outcome,
                    });
                }
                // Its stamp may not have moved, so the file is read again by
                // forgetting that it was taken.
                for file in &changed {
                    self.taken.remove(&file.path);
                }
                self.release(&changed);
            }
            Err(reason) => {
                self.ended = reason == Farewell::Disconnected.advice();
                // A file that changed or left its folder while the batch was
                // packed is what failed the pack. It is that file's outcome, and
                // the rest are offered again at once rather than after a wait.
                let moved = self.drop_changed(stamp_of, report);
                self.next_try = if moved { None } else { Some(now + self.retry) };
                if self.waiting.is_empty() {
                    self.said_waiting = false;
                    return;
                }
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
                stamp: stamp_from(&meta),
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
    use crate::scan::Sent;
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
        /// A file name whose bytes change during the next delivery's pack.
        changes: Option<&'static str>,
    }

    impl Phone for FakePhone {
        fn deliver(&mut self, found: &Scan, _: &mut dyn Report) -> Result<Delivery, String> {
            self.asked += 1;
            if !self.up {
                return Err("the phone is not reachable".into());
            }
            let mut delivery = Delivery::default();
            let changing = self.changes.take();
            for (at, root) in found.roots.iter().enumerate() {
                if changing.is_some_and(|name| root.ends_with(name)) {
                    delivery.changed.insert(at);
                }
            }
            for file in &found.files {
                if delivery.changed.contains(&file.root) {
                    continue;
                }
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

    fn zip_of(path: &Path, rides: &[(&str, &[u8])]) {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        for (name, bytes) in rides {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap();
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
    fn a_waiting_file_removed_before_the_phone_returns_is_not_sent_and_the_rest_are() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut phone = FakePhone::default();
        let mut report = Recorder::default();
        write(&dir.path().join("a.fit"), b"morning ride");
        write(&dir.path().join("b.fit"), b"evening ride");
        tick(&mut watch, t0, dir.path(), &mut phone, &mut report);
        tick(&mut watch, t0 + SETTLE, dir.path(), &mut phone, &mut report);
        assert_eq!(phone.asked, 1);

        std::fs::remove_file(dir.path().join("a.fit")).unwrap();
        phone.up = true;
        tick(
            &mut watch,
            t0 + SETTLE + RETRY,
            dir.path(),
            &mut phone,
            &mut report,
        );
        assert_eq!(phone.received, [digest_of(b"evening ride")]);
        let outcomes = report.outcomes();
        assert!(matches!(outcomes[0], Outcome::Waiting(_)), "{outcomes:?}");
        assert!(matches!(outcomes[1], Outcome::Dropped(_)), "{outcomes:?}");
        assert_eq!(outcomes[2..], [Outcome::Sent]);
    }

    /// Scenario: two files wait, and one has its bytes changed inside the pack
    /// window with its stamp unmoved, so the pack names it.
    /// Expected behaviour: that file is reported dropped and read again, the
    /// other is sent in the same batch, and the first goes on the next pass.
    #[test]
    fn a_file_changed_inside_the_pack_is_dropped_alone_and_read_again() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut phone = FakePhone {
            up: true,
            changes: Some("a.fit"),
            ..FakePhone::default()
        };
        let mut report = Recorder::default();
        write(&dir.path().join("a.fit"), b"morning ride");
        write(&dir.path().join("b.fit"), b"evening ride");
        tick(&mut watch, t0, dir.path(), &mut phone, &mut report);
        tick(&mut watch, t0 + SETTLE, dir.path(), &mut phone, &mut report);
        assert_eq!(phone.received, [digest_of(b"evening ride")]);
        assert!(
            matches!(report.outcomes()[0], Outcome::Dropped(_)),
            "{:?}",
            report.outcomes()
        );

        tick(
            &mut watch,
            t0 + SETTLE * 2,
            dir.path(),
            &mut phone,
            &mut report,
        );
        assert_eq!(phone.received.len(), 2);
        assert_eq!(report.outcomes()[1..], [Outcome::Sent, Outcome::Sent]);
    }

    #[test]
    fn a_waiting_file_edited_before_the_phone_returns_is_sent_once_as_its_new_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut phone = FakePhone::default();
        let mut report = Recorder::default();
        let path = dir.path().join("a.fit");
        write(&path, b"first draft");
        tick(&mut watch, t0, dir.path(), &mut phone, &mut report);
        tick(&mut watch, t0 + SETTLE, dir.path(), &mut phone, &mut report);
        assert_eq!(phone.asked, 1);

        write(&path, b"second draft");
        tick(
            &mut watch,
            t0 + Duration::from_secs(3),
            dir.path(),
            &mut phone,
            &mut report,
        );
        tick(
            &mut watch,
            t0 + Duration::from_secs(5),
            dir.path(),
            &mut phone,
            &mut report,
        );
        phone.up = true;
        tick(
            &mut watch,
            t0 + SETTLE + RETRY,
            dir.path(),
            &mut phone,
            &mut report,
        );
        assert_eq!(phone.received, [digest_of(b"second draft")]);
        assert!(!watch.busy());
    }

    #[test]
    fn a_waiting_file_moved_to_a_subfolder_is_sent_from_its_new_path() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut phone = FakePhone::default();
        let mut report = Recorder::default();
        let old = dir.path().join("a.fit");
        write(&old, b"a ride");
        tick(&mut watch, t0, dir.path(), &mut phone, &mut report);
        tick(&mut watch, t0 + SETTLE, dir.path(), &mut phone, &mut report);
        assert_eq!(phone.asked, 1);

        std::fs::create_dir(dir.path().join("sub")).unwrap();
        let moved = dir.path().join("sub").join("a.fit");
        std::fs::rename(&old, &moved).unwrap();
        phone.up = true;
        tick(
            &mut watch,
            t0 + Duration::from_secs(3),
            dir.path(),
            &mut phone,
            &mut report,
        );
        tick(
            &mut watch,
            t0 + SETTLE + RETRY,
            dir.path(),
            &mut phone,
            &mut report,
        );
        assert_eq!(phone.received, [digest_of(b"a ride")]);
        let sent_from: Vec<String> = report
            .0
            .iter()
            .filter_map(|event| match event {
                Event::Watched {
                    path,
                    outcome: Outcome::Sent,
                } => Some(path.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(sent_from, [moved.display().to_string()]);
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

    /// A phone that stores every file sent but the one holding `<gpx>`.
    struct Refusing;

    impl Phone for Refusing {
        fn deliver(&mut self, found: &Scan, _: &mut dyn Report) -> Result<Delivery, String> {
            let bad = digest_of(b"<gpx>");
            let sent: Vec<Sent> = found
                .files
                .iter()
                .map(|file| Sent {
                    sha256: file.sha256.clone(),
                    name: if file.sha256 == bad {
                        "bad.gpx/bad.gpx".into()
                    } else {
                        "good.fit/good.fit".into()
                    },
                })
                .collect();
            Ok(delivery_of(crate::commands::tests::finished(
                sent,
                1,
                &[("bad.gpx/bad.gpx", "the file is cut short")],
            )))
        }
    }

    #[test]
    fn a_file_the_phone_could_not_read_is_rejected_with_its_reason_beside_one_sent() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut report = Recorder::default();
        write(&dir.path().join("bad.gpx"), b"<gpx>");
        write(&dir.path().join("good.fit"), b"a ride");
        for at in [t0, t0 + SETTLE] {
            watch.tick(
                at,
                &list(&[dir.path().to_path_buf()]),
                &mut Refusing,
                &mut report,
            );
        }
        let mut outcomes = report.outcomes();
        outcomes.sort_by_key(|outcome| matches!(outcome, Outcome::Sent));
        assert_eq!(
            outcomes,
            [
                Outcome::Rejected("the file is cut short".into()),
                Outcome::Sent
            ]
        );
        assert!(!watch.known.contains(&digest_of(b"<gpx>")));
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

    #[test]
    fn every_ride_in_an_archive_is_sent_and_the_archive_is_reported_sent_once_all_are_stored() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut phone = FakePhone {
            up: true,
            ..FakePhone::default()
        };
        let mut report = Recorder::default();
        zip_of(
            &dir.path().join("rides.zip"),
            &[
                ("morning.fit", b"morning ride"),
                ("evening.fit", b"evening ride"),
            ],
        );
        tick(&mut watch, t0, dir.path(), &mut phone, &mut report);
        tick(&mut watch, t0 + SETTLE, dir.path(), &mut phone, &mut report);
        let mut received = phone.received.clone();
        received.sort();
        let mut expected = vec![digest_of(b"morning ride"), digest_of(b"evening ride")];
        expected.sort();
        assert_eq!(received, expected);
        assert_eq!(report.outcomes(), [Outcome::Sent]);
    }

    #[test]
    fn a_ride_the_phone_holds_beside_a_new_one_is_not_sent_again_and_the_new_one_is_sent() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut phone = FakePhone {
            up: true,
            ..FakePhone::default()
        };
        phone.holds.insert(digest_of(b"morning ride"));
        let mut report = Recorder::default();
        zip_of(
            &dir.path().join("rides.zip"),
            &[
                ("morning.fit", b"morning ride"),
                ("evening.fit", b"evening ride"),
            ],
        );
        tick(&mut watch, t0, dir.path(), &mut phone, &mut report);
        tick(&mut watch, t0 + SETTLE, dir.path(), &mut phone, &mut report);
        assert_eq!(phone.received, [digest_of(b"evening ride")]);
        assert_eq!(report.outcomes(), [Outcome::Sent]);
    }

    #[test]
    fn an_archive_with_a_ride_the_phone_refuses_is_rejected_naming_that_ride() {
        let dir = tempfile::tempdir().unwrap();
        let t0 = Instant::now();
        let mut watch = Watch::new(SETTLE, RETRY);
        let mut report = Recorder::default();
        zip_of(
            &dir.path().join("rides.zip"),
            &[("good.fit", b"a ride"), ("bad.gpx", b"<gpx>")],
        );
        for at in [t0, t0 + SETTLE] {
            watch.tick(
                at,
                &list(&[dir.path().to_path_buf()]),
                &mut Refusing,
                &mut report,
            );
        }
        assert_eq!(
            report.outcomes(),
            [Outcome::Rejected("bad.gpx: the file is cut short".into())]
        );
        assert!(watch.known.contains(&digest_of(b"a ride")));
        assert!(!watch.known.contains(&digest_of(b"<gpx>")));
    }
}
