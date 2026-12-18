//! Scenario: the Rust link client pairs with the engine's own gate asking the
//! import scope, sends a zip of two rides as binary frames, loses the link
//! after the first frame and resumes from what the phone holds, then exports
//! the library back as FIT files read from raw frames.
//!
//! Expected behaviour: the phone stores both rides, the second begin answers
//! the bytes the first frame carried and only the rest is sent, and the export
//! holds one FIT file a ride, the two as far apart as the rides sent.

use super::*;
use std::collections::BTreeSet;
use std::io::{Read, Write};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use veloq_link::client::{Connection, DRAIN_TO, Error};
use veloq_link::driver::{Away, Connector, Driver, Options, Progress};
use veloq_link::frames::{IMPORT_PAYLOAD_BYTES, import_frame};
use veloq_link::transfer;
use veloq_link_client::flow::{Settings, pair_asking};
use veloq_link_client::relay::Relay;
use veloq_link_client::saved::Saved;

const WAIT: Duration = Duration::from_secs(20);

/// The relay's job done in process: the offer goes to the engine's own service.
struct ToEngine;

impl Relay for ToEngine {
    fn exchange(&mut self, _room: &str, offer: &str, _wait: Duration) -> Result<String, Error> {
        accept_offer_with(offer, Arc::new(EngineGate), || {
            let cert = certificate().map_err(Refusal::Engine)?;
            Ok((cert, vec![IpAddr::from([127, 0, 0, 1])], None))
        })
        .map_err(|refusal| Error::Setup(format!("{refusal:?}")))
    }
}

/// An hour's ride, long enough that two of them, stored uncompressed, are more
/// than the channel holds unsent, starting at `start_unix`.
fn ride_starting(start_unix: i64) -> Vec<u8> {
    let mut ride = crate::fit::synthetic::outdoor_ride();
    ride.start_unix = start_unix;
    let template = ride.samples[0].clone();
    ride.samples = (0..3_600u32)
        .map(|i| crate::fit::synthetic::Sample {
            at: i,
            position: Some((46.5 + f64::from(i) * 0.0001, 7.25 + f64::from(i) * 0.00005)),
            altitude: Some(500.0 + f64::from(i % 60) * 0.5),
            heart_rate: Some(120 + (i % 40) as u8),
            distance: Some(f64::from(i) * 6.0),
            ..template.clone()
        })
        .collect();
    ride.totals.elapsed_secs = Some(3_600.0);
    ride.totals.timer_secs = Some(3_600.0);
    ride.totals.distance = Some(21_594.0);
    ride.to_fit()
}

fn zip_of(rides: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    let mut writer = zip::ZipWriter::new(&mut out);
    let stored =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, fit) in rides {
        writer.start_file(*name, stored).unwrap();
        writer.write_all(fit).unwrap();
    }
    writer.finish().unwrap();
    out.into_inner()
}

/// The athlete accepts the next pairing prompt, granting `scope`, and the
/// prompt is answered back.
fn athlete_accepts(scope: &'static [&'static str]) -> std::thread::JoinHandle<PairingAsk> {
    std::thread::spawn(move || {
        let deadline = Instant::now() + WAIT;
        let ask = loop {
            if let Some(ask) = pairing_ask() {
                break ask;
            }
            assert!(Instant::now() < deadline, "the phone never asked");
            std::thread::sleep(Duration::from_millis(10));
        };
        let granted: Vec<String> = scope.iter().map(|word| (*word).to_owned()).collect();
        assert_eq!(confirm_pairing_granting(true, &granted), Ok(true));
        ask
    })
}

/// Follow import `import_id` through its scan, confirm its preview, and
/// answer its status once the job is done.
fn import_finished(connection: &mut Connection, import_id: u32) -> Value {
    let poll = Duration::from_millis(20);
    let scanned = transfer::import_settled(connection, import_id, WAIT, poll, |_| {})
        .expect("the status reads");
    assert_eq!(scanned["state"], "scanned", "{scanned}");
    transfer::confirm_import(connection, import_id, WAIT).expect("the import is confirmed");
    transfer::import_settled(connection, import_id, WAIT, poll, |_| {}).expect("the status reads")
}

/// The start of every FIT file in an export zip, each holding samples.
fn starts_in(export: &[u8]) -> BTreeSet<i64> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(export)).expect("a zip");
    (0..zip.len())
        .map(|at| {
            let mut entry = zip.by_index(at).unwrap();
            let name = entry.name().unwrap().into_owned();
            assert!(name.ends_with(".fit"), "{name}");
            let mut fit = Vec::new();
            entry.read_to_end(&mut fit).unwrap();
            let ride = crate::fit::parse_fit_activity(&fit).expect("a readable FIT");
            assert!(!ride.samples.is_empty(), "{name} holds no samples");
            ride.start_unix
        })
        .collect()
}

#[test]
fn a_client_paired_for_import_sends_two_rides_resumes_a_dropped_send_and_exports_them_back() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("transfer.db");
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
            path.to_str().unwrap().to_string()
        )
    );
    set_in_front(true);
    let settings = Settings {
        addresses: || vec![IpAddr::from([127, 0, 0, 1])],
        stun: None,
        wait: WAIT,
        name: "Transfer test".into(),
        version: "test".into(),
        phone_address: None,
        discover_wait: Duration::ZERO,
        direct_only: false,
        direct_wait: Duration::from_secs(3),
        endpoints: veloq_link::endpoints::Endpoints::default(),
    };

    let athlete = athlete_accepts(&["import"]);
    let (_saved, mut connection, hello) =
        pair_asking(&mut ToEngine, &settings, now(), &["read", "import"], |qr| {
            begin_pairing(qr).expect("the invitation opens a pairing");
        })
        .expect("the client pairs");
    athlete.join().unwrap();
    assert!(hello.methods.iter().any(|name| name == "import.begin"));

    let (first, second) = (1_773_471_600, 1_773_558_000);
    let archive = zip_of(&[
        ("first.fit", ride_starting(first)),
        ("second.fit", ride_starting(second)),
    ]);
    assert!(archive.len() > 2 * DRAIN_TO, "{}", archive.len());
    let file = dir.path().join("rides.zip");
    std::fs::write(&file, &archive).unwrap();

    // The first frame arrives, then the send stops as a dropped link stops it.
    let digest = veloq_link::digest::sha256(&[&archive])
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let begun = connection
        .ask(
            "import.begin",
            &json!({ "name": "rides.zip", "size": archive.len(), "sha256": digest }),
            WAIT,
        )
        .expect("the import begins");
    let import_id = u32::try_from(begun["importId"].as_u64().unwrap()).unwrap();
    connection
        .send_binary(
            &import_frame(import_id, 0, &archive[..IMPORT_PAYLOAD_BYTES]),
            WAIT,
        )
        .expect("the frame is sent");

    let mut progress = Vec::new();
    let imported = transfer::import_file(&mut connection, &file, WAIT, |sent, size| {
        progress.push((sent, size));
    })
    .expect("the archive is sent and committed");
    assert_eq!(imported.resumed_from, IMPORT_PAYLOAD_BYTES as u64);
    assert_eq!(
        progress.first(),
        Some(&(IMPORT_PAYLOAD_BYTES as u64, archive.len() as u64))
    );
    assert_eq!(
        progress.last(),
        Some(&(archive.len() as u64, archive.len() as u64))
    );

    let status = import_finished(&mut connection, imported.import_id);
    assert_eq!(status["state"], "done", "{status}");
    assert_eq!(status["stored"], 2, "{status}");
    assert_eq!(status["failed"], 0, "{status}");

    let mut export = Vec::new();
    let exported = transfer::export(
        &mut connection,
        &json!({ "form": "fit" }),
        &mut export,
        WAIT,
        |_| {},
    )
    .expect("the library exports");
    assert_eq!(exported.bytes, export.len() as u64);
    assert_eq!(
        exported.sha256,
        veloq_link::digest::sha256(&[&export])
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    );
    assert_eq!(exported.rides, 2);
    let starts: Vec<i64> = starts_in(&export).into_iter().collect();
    assert_eq!(starts.len(), 2, "{starts:?}");
    assert_eq!(starts[1] - starts[0], second - first, "{starts:?}");

    disconnect(None, DisconnectReason::Disconnected);
}

/// A client that reaches the phone only while the app is in front, as a
/// backgrounded phone does not join its room.
struct Reconnecting {
    saved: Saved,
    settings: Settings,
}

impl Connector for Reconnecting {
    fn connect(&mut self) -> Result<Connection, Error> {
        if !IN_FRONT.load(std::sync::atomic::Ordering::Acquire) {
            return Err(Error::TimedOut);
        }
        veloq_link_client::flow::reconnect(&mut ToEngine, &self.settings, &self.saved)
            .map(|(connection, _)| connection)
    }
}

fn quick() -> Options {
    Options {
        wait: WAIT,
        retry_first: Duration::from_millis(20),
        retry_last: Duration::from_millis(100),
        status_poll: Duration::from_millis(10),
        range: 4 * 1024,
        limit: None,
    }
}

/// An engine with the link on, a client paired for import, and the phone in
/// front.
fn paired_client(dir: &std::path::Path) -> Reconnecting {
    paired_client_holding(dir, &["import"], &["read", "import"])
}

/// [`paired_client`] with the rights the client asks and the athlete grants.
fn paired_client_holding(
    dir: &std::path::Path,
    granted: &'static [&'static str],
    asked: &[&str],
) -> Reconnecting {
    let path = dir.join("transfer.db");
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
            path.to_str().unwrap().to_string()
        )
    );
    set_in_front(true);
    let settings = Settings {
        addresses: || vec![IpAddr::from([127, 0, 0, 1])],
        stun: None,
        wait: WAIT,
        name: "Transfer test".into(),
        version: "test".into(),
        phone_address: None,
        discover_wait: Duration::ZERO,
        direct_only: false,
        direct_wait: Duration::from_secs(3),
        endpoints: veloq_link::endpoints::Endpoints::default(),
    };
    let athlete = athlete_accepts(granted);
    let (saved, _first, _) = pair_asking(&mut ToEngine, &settings, now(), asked, |qr| {
        begin_pairing(qr).expect("the invitation opens a pairing");
    })
    .expect("the client pairs");
    athlete.join().unwrap();
    Reconnecting { saved, settings }
}

fn two_rides() -> Vec<u8> {
    zip_of(&[
        ("first.fit", ride_starting(1_773_471_600)),
        ("second.fit", ride_starting(1_773_558_000)),
    ])
}

/// Put two rides in the phone's library over a plain connection.
fn stock_library(client: &mut Reconnecting, dir: &std::path::Path) {
    let file = dir.join("stock.zip");
    std::fs::write(&file, two_rides()).unwrap();
    let mut connection = client.connect().expect("the client connects");
    let imported =
        transfer::import_file(&mut connection, &file, WAIT, |_, _| {}).expect("the rides are sent");
    assert_eq!(
        import_finished(&mut connection, imported.import_id)["state"],
        "done"
    );
}

#[test]
fn an_import_cut_by_the_phone_leaving_the_front_waits_and_sends_only_the_rest() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let client = paired_client(dir.path());
    let names: Vec<String> = (0..12).map(|day| format!("ride-{day}.fit")).collect();
    let rides: Vec<(&str, Vec<u8>)> = names
        .iter()
        .enumerate()
        .map(|(day, name)| {
            (
                name.as_str(),
                ride_starting(1_773_471_600 + day as i64 * 86_400),
            )
        })
        .collect();
    let archive = zip_of(&rides);
    assert!(archive.len() > 1024 * 1024, "{}", archive.len());
    let file = dir.path().join("rides.zip");
    std::fs::write(&file, &archive).unwrap();

    let (mut events, mut cut) = (Vec::new(), false);
    let imported = Driver::new(client, quick())
        .import(
            &file,
            |_| true,
            |event| {
                match &event {
                    Progress::Sending { done, .. } if *done >= 512 * 1024 && !cut => {
                        cut = true;
                        set_in_front(false);
                        disconnect(None, DisconnectReason::Background);
                    }
                    Progress::Waiting { .. } => set_in_front(true),
                    _ => {}
                }
                events.push(event);
            },
        )
        .expect("the import runs to the end across the cut");

    let waiting = events
        .iter()
        .position(|event| {
            matches!(
                event,
                Progress::Waiting {
                    reason: Away::Background
                }
            )
        })
        .unwrap_or_else(|| panic!("never waited for the background: {events:?}"));
    let resumed = events[waiting..]
        .iter()
        .position(|event| matches!(event, Progress::Resumed))
        .map(|at| at + waiting)
        .unwrap_or_else(|| panic!("never resumed: {events:?}"));
    let Some(Progress::Sending { done, size }) = events[resumed..]
        .iter()
        .find(|event| matches!(event, Progress::Sending { .. }))
    else {
        panic!("nothing sent after the resume: {events:?}");
    };
    assert_eq!(*size, archive.len() as u64);
    assert!(*done > 0 && *done < *size, "{done} of {size}");
    assert_eq!(imported.imported.resumed_from, *done);
    assert_eq!(
        imported.preview["totals"]["new"], 12,
        "{:?}",
        imported.preview
    );
    assert!(imported.confirmed);
    assert_eq!(imported.status["state"], "done", "{:?}", imported.status);
    assert_eq!(imported.status["stored"], 12, "{:?}", imported.status);
    disconnect(None, DisconnectReason::Disconnected);
}

fn export_cut(cut: impl Fn(), reason: Away) {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let mut client = paired_client(dir.path());
    stock_library(&mut client, dir.path());

    let (mut events, mut cut_once) = (Vec::new(), false);
    let mut export = Vec::new();
    let exported = Driver::new(client, quick())
        .export(&json!({ "form": "fit" }), &mut export, |event| {
            match &event {
                Progress::Reading { .. } if !cut_once => {
                    cut_once = true;
                    cut();
                }
                Progress::Waiting { .. } => set_in_front(true),
                _ => {}
            }
            events.push(event);
        })
        .expect("the export runs to the end across the cut");

    assert!(
        events.contains(&Progress::Waiting { reason }),
        "never waited: {events:?}"
    );
    assert!(events.contains(&Progress::Resumed), "{events:?}");
    let written: Vec<u64> = events
        .iter()
        .filter_map(|event| match event {
            Progress::Reading { written, .. } => Some(*written),
            _ => None,
        })
        .collect();
    assert!(written.len() > 2, "{written:?}");
    assert!(
        written.windows(2).all(|pair| pair[0] < pair[1]),
        "a range was read twice: {written:?}"
    );
    assert_eq!(exported.bytes, export.len() as u64);
    assert_eq!(
        exported.sha256,
        veloq_link::digest::sha256(&[&export])
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    );
    assert_eq!(starts_in(&export).len(), 2);
    disconnect(None, DisconnectReason::Disconnected);
}

#[test]
fn an_export_cut_by_the_phone_leaving_the_front_resumes_from_its_byte_count() {
    export_cut(
        || {
            set_in_front(false);
            disconnect(None, DisconnectReason::Background);
        },
        Away::Background,
    );
}

#[test]
fn a_phone_locked_answer_to_one_read_waits_on_the_same_connection_and_resumes() {
    export_cut(|| set_in_front(false), Away::Locked);
}

#[test]
fn a_removed_client_ends_the_transfer_with_its_reason() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let client = paired_client(dir.path());
    let file = dir.path().join("rides.zip");
    std::fs::write(&file, two_rides()).unwrap();
    let mut cut = false;
    let failure = Driver::new(client, quick())
        .import(
            &file,
            |_| true,
            |event| {
                if matches!(event, Progress::Sending { .. }) && !cut {
                    cut = true;
                    disconnect(None, DisconnectReason::Disconnected);
                }
            },
        )
        .expect_err("a disconnect by the athlete is final");
    assert_eq!(
        failure,
        Error::Lost(Some(veloq_link::request::Farewell::Disconnected))
    );
}

#[test]
fn a_wait_limit_ends_the_transfer_with_a_timeout() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let client = paired_client(dir.path());
    set_in_front(false);
    let file = dir.path().join("rides.zip");
    std::fs::write(&file, two_rides()).unwrap();
    let options = Options {
        limit: Some(Duration::from_millis(150)),
        ..quick()
    };
    let failure = Driver::new(client, options)
        .import(&file, |_| true, |_| {})
        .expect_err("the phone never comes back");
    assert_eq!(failure, Error::TimedOut);
}

/// Scenario: a script pairs by a code the athlete types on the phone, through
/// the relay, and reads with the connection it opened.
/// Expected behaviour: the code shown is spelled in groups the phone reads
/// back, the engine links the client, and a read answers on the connection.
#[test]
fn a_client_pairs_by_a_typed_code_and_reads() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("code.db");
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
            path.to_str().unwrap().to_string()
        )
    );
    set_in_front(true);
    let settings = Settings {
        addresses: || vec![IpAddr::from([127, 0, 0, 1])],
        stun: None,
        wait: WAIT,
        name: "Code test".into(),
        version: "test".into(),
        phone_address: None,
        discover_wait: Duration::ZERO,
        direct_only: false,
        direct_wait: Duration::from_secs(3),
        endpoints: veloq_link::endpoints::Endpoints::default(),
    };
    let athlete = athlete_accepts(&[]);
    let mut shown = String::new();
    let (saved, mut connection, hello) =
        veloq_link_client::flow::pair_by_code(&mut ToEngine, &settings, &["read"], |code| {
            shown = code.to_owned();
            begin_pairing(code).expect("the typed code opens a pairing");
        })
        .expect("the client pairs by code");
    athlete.join().unwrap();

    assert_eq!(shown.len(), 14, "{shown}");
    assert_eq!(shown.matches('-').count(), 2, "{shown}");
    assert!(hello.methods.iter().any(|name| name == "feed.page"));
    assert_eq!(Some(saved.phone.as_str()), connection.phone());
    let page = connection
        .ask("feed.page", &json!({ "limit": 1 }), WAIT)
        .expect("the linked client reads");
    assert!(page["cards"].is_array(), "{page}");
    disconnect(None, DisconnectReason::Disconnected);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_client_pairing_by_code_holds_the_import_right_it_asked() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("code.db");
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
            path.to_str().unwrap().to_string()
        )
    );
    set_in_front(true);
    let settings = Settings {
        addresses: || vec![IpAddr::from([127, 0, 0, 1])],
        stun: None,
        wait: WAIT,
        name: "Code test".into(),
        version: "test".into(),
        phone_address: None,
        discover_wait: Duration::ZERO,
        direct_only: false,
        direct_wait: Duration::from_secs(3),
        endpoints: veloq_link::endpoints::Endpoints::default(),
    };
    let athlete = athlete_accepts(&["import"]);
    let (_saved, mut connection, _) = veloq_link_client::flow::pair_by_code(
        &mut ToEngine,
        &settings,
        &["read", "import"],
        |code| {
            begin_pairing(code).expect("the typed code opens a pairing");
        },
    )
    .expect("the client pairs by code");
    let ask = athlete.join().unwrap();

    assert_eq!(ask.scope, ["read", "import"]);
    let archive = two_rides();
    let file = dir.path().join("rides.zip");
    std::fs::write(&file, &archive).unwrap();
    transfer::import_file(&mut connection, &file, WAIT, |_, _| {})
        .expect("the granted right sends rides");
    disconnect(None, DisconnectReason::Disconnected);
}

/// A relay that reaches the phone only while the app is in front, as a
/// backgrounded phone does not join its room.
struct FrontOnly;

impl Relay for FrontOnly {
    fn exchange(&mut self, room: &str, offer: &str, wait: Duration) -> Result<String, Error> {
        if !IN_FRONT.load(std::sync::atomic::Ordering::Acquire) {
            return Err(Error::TimedOut);
        }
        ToEngine.exchange(room, offer, wait)
    }
}

/// The `veloq` command's driver over the client's pairing.
fn command_driver(client: Reconnecting) -> Driver<veloq_cli::link::Link<FrontOnly>> {
    let Reconnecting { saved, settings } = client;
    Driver::new(
        veloq_cli::link::Link::new(FrontOnly, settings, saved, None),
        quick(),
    )
}

/// Keeps what a command reports, running `on` on each event first.
struct Watching<F: FnMut(&veloq_cli::report::Event)> {
    events: Vec<veloq_cli::report::Event>,
    on: F,
}

impl<F: FnMut(&veloq_cli::report::Event)> veloq_cli::report::Report for Watching<F> {
    fn event(&mut self, event: veloq_cli::report::Event) {
        (self.on)(&event);
        self.events.push(event);
    }
}

fn watching() -> Watching<impl FnMut(&veloq_cli::report::Event)> {
    Watching {
        events: Vec::new(),
        on: |_: &veloq_cli::report::Event| {},
    }
}

/// Scenario: a folder of three rides, one of which the phone already holds,
/// imported with the `veloq` command; the phone leaves the front once the send
/// is under way and comes back.
/// Expected behaviour: the command sends the two the phone lacks, says it is
/// waiting, carries on from what the phone holds, and ends with both stored
/// once and the third never sent again.
#[test]
fn the_import_command_sends_only_what_the_phone_lacks_and_carries_on_across_the_background() {
    use veloq_cli::report::Event;
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let mut driver = command_driver(paired_client(dir.path()));
    let folder = dir.path().join("rides");
    std::fs::create_dir(&folder).unwrap();
    let starts = [1_773_471_600, 1_773_558_000, 1_773_644_400];
    for (name, start) in ["a.fit", "b.fit", "c.fit"].into_iter().zip(starts) {
        std::fs::write(folder.join(name), ride_starting(start)).unwrap();
    }
    let held_first = veloq_cli::commands::import(
        &mut driver,
        &[folder.join("a.fit")],
        |_| true,
        &mut watching(),
    )
    .expect("the first ride imports");
    assert!(held_first.stored(), "{held_first:?}");

    let mut cut = false;
    let mut report = Watching {
        events: Vec::new(),
        on: |event: &Event| match event {
            Event::Transfer(Progress::Sending { done, size })
                if *done > 0 && done < size && !cut =>
            {
                cut = true;
                set_in_front(false);
                disconnect(None, DisconnectReason::Background);
            }
            Event::Transfer(Progress::Waiting { .. }) => set_in_front(true),
            _ => {}
        },
    };
    let summary = veloq_cli::commands::import(
        &mut driver,
        std::slice::from_ref(&folder),
        |_| true,
        &mut report,
    )
    .expect("the command ends well across the wait");

    assert_eq!((summary.files, summary.held, summary.sent.len()), (3, 1, 2));
    assert!(summary.stored(), "{summary:?}");
    let events = &report.events;
    assert!(
        events.contains(&Event::Transfer(Progress::Waiting {
            reason: Away::Background
        })),
        "never waited for the phone: {events:?}"
    );
    assert!(
        events.contains(&Event::Transfer(Progress::Resumed)),
        "{events:?}"
    );
    let driven = summary.driven.expect("two files were sent");
    assert_eq!(driven.preview["totals"]["new"], 2, "{:?}", driven.preview);
    assert_eq!(driven.preview["totals"]["held"], 0, "{:?}", driven.preview);
    assert_eq!(driven.status["seen"], 2, "{:?}", driven.status);
    assert_eq!(driven.status["stored"], 2, "{:?}", driven.status);
    assert_eq!(driven.status["alreadyStored"], 0, "{:?}", driven.status);

    let again = veloq_cli::commands::import(
        &mut driver,
        std::slice::from_ref(&folder),
        |_| panic!("nothing is left to preview"),
        &mut watching(),
    )
    .expect("a second run reads the folder");
    assert_eq!((again.files, again.held, again.sent.len()), (3, 3, 0));
    assert!(again.driven.is_none());
    disconnect(None, DisconnectReason::Disconnected);
}

/// Scenario: the `veloq` command exports a library of two rides as FIT.
/// Expected behaviour: the folder holds one FIT file a ride, the two as far
/// apart as the rides, and no partial file.
#[test]
fn the_export_command_writes_one_fit_file_a_ride() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let mut client = paired_client(dir.path());
    stock_library(&mut client, dir.path());
    let mut driver = command_driver(client);
    let out = dir.path().join("export");
    let ask = veloq_cli::commands::ExportAsk {
        form: veloq_cli::commands::Form::Fit,
        since: None,
        until: None,
        sports: Vec::new(),
    };

    let summary =
        veloq_cli::commands::export(&mut driver, &ask, &out, "2026-03-14", &mut watching())
            .expect("the library exports");

    assert_eq!(summary.rides, 2);
    assert_eq!(summary.files.len(), 2, "{:?}", summary.files);
    let mut starts: Vec<i64> = summary
        .files
        .iter()
        .map(|path| {
            assert_eq!(path.extension().and_then(|e| e.to_str()), Some("fit"));
            let ride = crate::fit::parse_fit_activity(&std::fs::read(path).unwrap())
                .expect("a readable FIT");
            ride.start_unix
        })
        .collect();
    starts.sort_unstable();
    assert_eq!(starts[1] - starts[0], 1_773_558_000 - 1_773_471_600);
    let left: Vec<_> = std::fs::read_dir(&out)
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .filter(|name| name.to_string_lossy().ends_with(".part"))
        .collect();
    assert!(left.is_empty(), "{left:?}");
    disconnect(None, DisconnectReason::Disconnected);
}

/// A connector for a command that must end before anything reaches the phone.
struct NeverConnects;

impl Connector for NeverConnects {
    fn connect(&mut self) -> Result<Connection, Error> {
        panic!("the command reached for the phone");
    }
}

/// Scenario: a write handed to `veloq get`, which is for reads.
/// Expected behaviour: it is refused naming `veloq call`, before the command
/// connects.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_get_command_refuses_a_write_before_anything_is_sent() {
    let refused = veloq_cli::commands::get(
        &mut Driver::new(NeverConnects, quick()),
        "section.rename",
        &json!({ "id": "s_a", "name": "Col" }),
        &mut watching(),
    )
    .expect_err("get refuses a write");
    assert!(refused.contains("veloq call section.rename"), "{refused}");
}

/// Add one section named `Climb 1` to the phone's library.
fn stock_section() {
    crate::error::with_engine(|engine| {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES ('s_a', 'auto', 'Climb 1', 'Ride', '[[46.2,7.3],[46.21,7.3]]', 400.0,
                    0, 1, '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
                [],
            )
            .expect("insert the section");
    })
    .expect("the engine");
}

fn section_name() -> Option<String> {
    crate::error::with_engine(|engine| {
        crate::persistence::sections::naming::pooled::all_section_names(&engine.db).remove("s_a")
    })
    .expect("the engine")
}

/// Run `veloq call section.rename` as a client granted `granted`.
fn renamed_by_call(
    granted: &'static [&'static str],
    asked: &[&str],
) -> (Result<veloq_cli::commands::Answer, String>, Option<String>) {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let mut driver = command_driver(paired_client_holding(dir.path(), granted, asked));
    stock_section();
    let answer = veloq_cli::commands::call(
        &mut driver,
        "section.rename",
        &json!({ "id": "s_a", "name": "Col" }),
        &mut watching(),
    );
    let name = section_name();
    disconnect(None, DisconnectReason::Disconnected);
    (answer, name)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_call_command_writes_when_the_right_is_held() {
    let (answer, name) = renamed_by_call(&["edit"], &["read", "edit"]);
    assert_eq!(
        answer,
        Ok(veloq_cli::commands::Answer::Json(json!({ "ok": true })))
    );
    assert_eq!(name.as_deref(), Some("Col"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_call_command_names_the_missing_right_and_where_to_grant_it() {
    let (answer, name) = renamed_by_call(&["import"], &["read", "import"]);
    let refused = answer.expect_err("edit is not held");
    assert!(refused.contains("no edit scope"), "{refused}");
    assert!(refused.contains("Linked devices"), "{refused}");
    assert!(refused.contains("Allow changes"), "{refused}");
    assert_eq!(name.as_deref(), Some("Climb 1"));
}

/// Scenario: the dashboard over the engine's own link, on a library of two
/// rides and a section, with every tab opened, its first row entered, and the
/// two rides compared.
/// Expected behaviour: the engine takes the params of every read, so no tab
/// says one was not answered, and a dashboard with no phone opens from them.
#[test]
fn the_dashboards_reads_are_all_answered_by_the_engine() {
    use veloq_cli::copy::HeldCopy;
    use veloq_cli::dash::ratatui::Terminal;
    use veloq_cli::dash::ratatui::backend::TestBackend;
    use veloq_cli::dash::ratatui::crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
    use veloq_cli::dash::{
        Session,
        link::{Dial, Pace},
        tabs::TABS,
    };

    struct Nobody;

    impl Dial for Nobody {
        type Line = Connection;

        fn dial(&mut self) -> Result<Connection, Error> {
            Err(Error::NeverJoined)
        }
    }

    fn settled(session: &mut Session) -> String {
        let deadline = Instant::now() + WAIT;
        let mut terminal = Terminal::new(TestBackend::new(140, 50)).unwrap();
        loop {
            session.step(Duration::from_millis(10));
            if session.settled() {
                break;
            }
            terminal.draw(|frame| session.draw(frame)).unwrap();
            assert!(
                Instant::now() < deadline,
                "a tab never settled:\n{}",
                terminal.backend()
            );
        }
        terminal.draw(|frame| session.draw(frame)).unwrap();
        terminal.backend().to_string()
    }

    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let mut client = paired_client(dir.path());
    stock_library(&mut client, dir.path());
    stock_section();
    // Detection runs after the import and replaces the sections it found, so
    // the one listed is the athlete's own.
    crate::error::with_engine(|engine| {
        engine
            .db
            .execute(
                "UPDATE sections SET section_type = 'custom', is_user_defined = 1",
                [],
            )
            .expect("the section is the athlete's");
    })
    .expect("the engine");
    let Reconnecting { saved, settings } = client;
    let secret = saved.secret;
    let link = veloq_cli::link::Link::new(FrontOnly, settings, saved, None);
    let wall = 1_773_565_200;
    let copy = || HeldCopy::open(dir.path().join("pairing.copy"), &secret, wall).ok();
    let mut session = Session::new(link, Pace::default(), copy(), move || (wall, wall));
    let press = |session: &mut Session, code| {
        session.key(KeyEvent::new(code, KeyModifiers::NONE));
        let screen = settled(session);
        assert!(!screen.contains("Not answered"), "{code:?}:\n{screen}");
        assert!(!screen.contains("Not reloaded"), "{code:?}:\n{screen}");
        screen
    };

    for tab in TABS {
        press(&mut session, KeyCode::Char(tab.key()));
        press(&mut session, KeyCode::Enter);
        press(&mut session, KeyCode::Esc);
    }
    press(&mut session, KeyCode::Char('2'));
    press(&mut session, KeyCode::Char(' '));
    press(&mut session, KeyCode::Down);
    press(&mut session, KeyCode::Char(' '));
    let compared = press(&mut session, KeyCode::Char('-'));
    assert!(compared.contains("Heart rate (bpm)"), "{compared}");
    let listed = press(&mut session, KeyCode::Char('6'));
    assert!(listed.contains("Climb 1"), "{listed}");
    let opened = press(&mut session, KeyCode::Enter);
    assert!(opened.contains("No timed attempt."), "{opened}");
    press(&mut session, KeyCode::Esc);
    for key in ['v', '9', 's', 's', '8', 's'] {
        press(&mut session, KeyCode::Char(key));
    }
    session.close();
    disconnect(None, DisconnectReason::Disconnected);

    let mut alone = Session::new(Nobody, Pace::default(), copy(), move || (wall, wall));
    alone.key(KeyEvent::new(KeyCode::Char('6'), KeyModifiers::NONE));
    alone.step(Duration::from_millis(10));
    let mut terminal = Terminal::new(TestBackend::new(140, 50)).unwrap();
    terminal.draw(|frame| alone.draw(frame)).unwrap();
    let held = terminal.backend().to_string();
    assert!(held.contains("Climb 1"), "{held}");
    assert!(held.contains("Read from the phone"), "{held}");
}
