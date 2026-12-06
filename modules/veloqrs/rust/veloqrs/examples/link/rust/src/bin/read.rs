//! Pair this computer with the phone once, then read the library: the newest
//! activities, this week against last, the fitness screen and one activity.
//!
//! The first run draws an invitation in the terminal for Veloq to scan. Every
//! run after it reconnects with no QR, through the saved pairing.

use std::time::Duration;

use serde_json::json;
use veloq_link::window::recent_feed_params;
use veloq_link_example::cli::{clock, open};
use veloq_link_example::flow::read_library;

fn main() {
    let (mut connection, hello) = match open() {
        Ok(opened) => opened,
        Err(words) => return fail(&words),
    };
    println!(
        "Connected to {} (Veloq {}).",
        hello.device.as_deref().unwrap_or("the phone"),
        hello.app
    );
    let (_, now_wall) = clock();
    let feed = recent_feed_params(now_wall, 30, 5);
    match read_library(&mut connection, &feed, now_wall, Duration::from_secs(30)) {
        Ok(library) => {
            let shown = json!({
                "activities": library.page["cards"],
                "thisWeek": library.summary,
                "fitness": library.fitness,
                "newestActivity": library.activity,
            });
            println!(
                "{}",
                serde_json::to_string_pretty(&shown).unwrap_or_default()
            );
        }
        Err(error) => fail(&error.to_string()),
    }
}

fn fail(words: &str) {
    eprintln!("{words}");
    std::process::exit(1);
}
