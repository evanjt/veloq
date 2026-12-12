use crate::poison::Recover;
use log::{Level, Log, Metadata, Record};
use std::sync::{Mutex, OnceLock};

static LINES: OnceLock<Mutex<Vec<(Level, String)>>> = OnceLock::new();

fn lines() -> &'static Mutex<Vec<(Level, String)>> {
    LINES.get_or_init(|| Mutex::new(Vec::new()))
}

struct Capture;

impl Log for Capture {
    fn enabled(&self, _: &Metadata) -> bool {
        true
    }
    fn log(&self, record: &Record) {
        lines()
            .lock_recover()
            .push((record.level(), record.args().to_string()));
    }
    fn flush(&self) {}
}

/// Install the capture. Idempotent: a second call keeps the first logger,
/// which is what a parallel test run does.
pub(crate) fn capturing() {
    let _ = log::set_boxed_logger(Box::new(Capture));
    log::set_max_level(log::LevelFilter::Trace);
}

/// Every warning captured so far carrying `fragment`.
pub(crate) fn warnings_with(fragment: &str) -> Vec<String> {
    lines()
        .lock_recover()
        .iter()
        .filter(|(level, line)| *level <= Level::Warn && line.contains(fragment))
        .map(|(_, line)| line.clone())
        .collect()
}

pub(crate) fn errors_with(fragment: &str) -> Vec<String> {
    lines()
        .lock_recover()
        .iter()
        .filter(|(level, line)| *level == Level::Error && line.contains(fragment))
        .map(|(_, line)| line.clone())
        .collect()
}
