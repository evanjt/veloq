//! Pair with Veloq, list recent activities, read one, export it and reconnect.
//!
//! The first run draws a QR code to scan in Veloq, Linked devices. Every run after it
//! reconnects from the kept pairing and shows nothing. It asks for the `read` right only.

use std::error::Error;
use std::path::Path;
use std::time::Duration;

use serde_json::{Value, json};
use veloq_link::client::Connection;
use veloq_link_client::cli::open;

const WAIT: Duration = Duration::from_secs(30);

fn recent(phone: &mut Connection) -> Result<Vec<Value>, Box<dyn Error>> {
    let page = phone.ask("feed.page", &json!({ "limit": 5 }), WAIT)?;
    let cards = page["cards"].as_array().cloned().unwrap_or_default();
    for card in &cards {
        let start = card["startDateLocal"].as_str().unwrap_or_default();
        println!(
            "{}  {}  {}",
            &start[..start.len().min(10)],
            card["sportType"].as_str().unwrap_or("-"),
            card["name"].as_str().unwrap_or_default()
        );
    }
    Ok(cards)
}

fn main() -> Result<(), Box<dyn Error>> {
    let (mut phone, _) = open()?;
    let cards = recent(&mut phone)?;
    let newest = json!({ "id": cards.first().ok_or("the library is empty")?["id"] });

    let record = phone.ask("activity.record", &newest, WAIT)?["record"].take();
    println!(
        "Read {}: moving {} s",
        record["name"].as_str().unwrap_or_default(),
        record["movingTime"].as_f64().unwrap_or_default() as i64
    );

    let exported = phone.ask("export.activityGpx", &newest, WAIT)?;
    match exported["file"]["filename"].as_str() {
        Some(filename) => {
            let name = Path::new(filename).file_name().ok_or("no file name")?;
            let content = exported["file"]["content"].as_str().unwrap_or_default();
            std::fs::write(name, content)?;
            println!("Exported {}", name.to_string_lossy());
        }
        None => println!("Not exported: {}", exported["outcome"]),
    }
    drop(phone);

    let (mut again, _) = open()?;
    println!("Reconnected with no new pairing:");
    recent(&mut again)?;
    Ok(())
}
