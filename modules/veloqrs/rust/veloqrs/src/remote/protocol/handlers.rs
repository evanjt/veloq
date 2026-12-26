use super::*;

mod calendar_fitness;
pub(in crate::remote::protocol) use calendar_fitness::*;
mod feed_reads;
pub(in crate::remote::protocol) use feed_reads::*;
mod geo;
pub(in crate::remote::protocol) use geo::*;
mod link_status;
pub(in crate::remote::protocol) use link_status::*;
mod section_writes;
pub(in crate::remote::protocol) use section_writes::*;
mod jobs;
pub(in crate::remote::protocol) use jobs::*;
mod detection;
pub(in crate::remote::protocol) use detection::*;
mod strength;
pub(crate) use strength::*;
mod strength_import;
pub(in crate::remote::protocol) use strength_import::*;

pub(in crate::remote) fn method(name: &str) -> Option<&'static Method> {
    METHODS.iter().find(|method| method.name == name)
}

/// Whether the write channel, not the read channel, answers this method.
pub fn is_write(name: &str) -> bool {
    method(name).is_some_and(Method::is_write)
}

/// Whether the write is one on a spool, which runs without the engine lock.
pub fn is_spool(name: &str) -> bool {
    method(name).is_some_and(|method| matches!(method.run, Run::Spool(..) | Run::SpoolRaw(..)))
}

/// Whether the method changes the link of the browser that asks.
pub fn is_link(name: &str) -> bool {
    method(name).is_some_and(|method| matches!(method.run, Run::Link(_)))
}

/// Answer a request that changes the link of the browser that presented
/// `browser`.
pub fn answer_link(browser: &str, request: &str) -> String {
    let Ok(request) = serde_json::from_str::<Request>(request) else {
        return malformed();
    };
    let result = match method(&request.method).map(|method| &method.run) {
        Some(Run::Link(run)) => run(browser, request.params),
        _ => Err(format!("unknown method: {}", request.method)),
    };
    reply(request.id, result)
}

/// Remove the asking browser from the linked devices, with its pairing and
/// what it holds. Its connection stays up so this answer reaches it; any
/// later request on it is refused as not linked.
pub(super) fn link_unlink(browser: &str, _ask: Value) -> Result<Value, String> {
    let removed = crate::remote::service::unlink_browser(browser)?;
    if !removed {
        return Err(crate::remote::scope::NOT_LINKED.into());
    }
    to_result(&FfiLinkWriteDone { ok: true })
}

/// The kind of phone-answered request `name` is, if it is one.
pub fn phone_kind(name: &str) -> Option<crate::remote::phone_ask::Kind> {
    match method(name).map(|method| &method.run) {
        Some(Run::Phone { kind, .. }) => Some(*kind),
        _ => None,
    }
}

/// The key a `garmin.connectKey` ask carries.
pub fn garmin_key_of(ask: Value) -> Result<String, String> {
    let ask: FfiLinkGarminKeyAsk = params(ask)?;
    Ok(ask.key)
}

/// Whether the method is a spool method whose answer is raw bytes.
pub fn is_spool_bytes(name: &str) -> bool {
    method(name).is_some_and(|method| matches!(method.run, Run::SpoolRaw(..)))
}

/// An example from `examples.rs` as the JSON it is written in.
fn example_value(text: &str) -> Value {
    serde_json::from_str(text).expect("an example ask is JSON")
}

/// The text of `web/connect/methods.json`: the newest and oldest version and
/// the table. Each row carries the smallest ask it accepts, and `askRecords`
/// the smallest value of each record an ask holds in a field, so the published
/// schema can mark as required only the fields the engine refuses to miss.
pub fn methods_json() -> String {
    let methods: Vec<Value> = METHODS
        .iter()
        .map(|method| {
            json!({
                "name": method.name,
                "doc": method.doc,
                "example": example(method.name).map(example_value),
                "params": method.params,
                "result": method.result,
                "write": method.is_write(),
                "scope": method.scope.word(),
                "reads": method.read.map_or_else(Vec::new, |read| {
                    read.reads.iter().map(|domain| domain.name()).collect()
                }),
                "item": method.read.and_then(|read| read.item).map(|(domain, argument)| {
                    json!({ "domain": domain.name(), "argument": argument })
                }),
                "clock": method.read.map_or(&[][..], |read| read.clock),
                "hold": method.read.map(|read| read.hold.name()),
            })
        })
        .collect();
    let asked_records: serde_json::Map<String, Value> = ASKED_RECORDS
        .iter()
        .map(|(name, text)| ((*name).to_owned(), example_value(text)))
        .collect();
    let mut text = serde_json::to_string_pretty(&json!({
        "protocol": PROTOCOL_VERSION,
        "minProtocol": MIN_PROTOCOL_VERSION,
        "askRecords": asked_records,
        "itemOmits": { "topLevel": LIBRARY_COUNTS, "anyDepth": LIBRARY_RANKS },
        "methods": methods,
    }))
    .expect("a table of strings serialises");
    text.push('\n');
    text
}

pub use veloq_link::frames::{
    FRAME_BYTES, FRAME_GZIP, FRAME_HEADER_BYTES, FRAME_LAST, FRAME_RAW, FRAME_VERSION, GZIP_OVER,
    frame_id, frames, raw_frames,
};

/// One message to write to the data channel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub binary: bool,
    pub bytes: Vec<u8>,
}

/// The request id a message carries: a frame's header names it, and a text
/// reply is the reply itself.
pub fn reply_id(message: &Message) -> Option<u32> {
    if message.binary {
        let bytes = message.bytes.get(2..6)?;
        return Some(u32::from_be_bytes(bytes.try_into().ok()?));
    }
    #[derive(Deserialize)]
    struct Replied {
        id: Option<u64>,
    }
    serde_json::from_slice::<Replied>(&message.bytes)
        .ok()?
        .id
        .and_then(frame_id)
}

/// A reply as the messages that carry it in the format of protocol `wire`: the
/// frames of [`frames`] from [`FRAMED_FROM`], and before that the reply text as
/// one text message.
pub fn messages(reply: &str, wire: u32) -> Vec<Message> {
    if wire >= FRAMED_FROM {
        return frames(reply)
            .into_iter()
            .map(|bytes| Message {
                binary: true,
                bytes,
            })
            .collect();
    }
    vec![Message {
        binary: false,
        bytes: reply.as_bytes().to_vec(),
    }]
}

#[derive(Deserialize)]
pub(super) struct Request {
    id: u64,
    method: String,
    #[serde(default)]
    params: Value,
    /// The digest of the result the client holds for this method and
    /// arguments. Only a read looks at it.
    #[serde(default)]
    have: Option<String>,
}

pub(super) fn params<T: for<'de> Deserialize<'de>>(params: Value) -> Result<T, String> {
    let params = if params.is_null() { json!({}) } else { params };
    serde_json::from_value(params).map_err(|error| format!("bad params: {error}"))
}

pub(super) fn to_result<T: Serialize>(value: &T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|error| error.to_string())
}

/// The figures a link answer carries that are read off the whole library: a
/// count of the library at the top of the answer, and a rank among all sections
/// at any depth. They move when any item is written, so they are left out of
/// every answer about one item. A nested count belongs to the nested item and
/// stays.
pub const LIBRARY_COUNTS: [&str; 2] = ["activityCount", "sectionCount"];
/// The ranks among all sections, which are left out at any depth of an answer.
pub const LIBRARY_RANKS: [&str; 2] = ["rankScore", "sportRankScore"];

/// Leaves the library figures out of a link answer about one item.
pub fn drop_library_figures(answer: &mut Value) {
    if let Value::Object(map) = answer {
        for name in LIBRARY_COUNTS {
            map.remove(name);
        }
    }
    drop_rank_scores(answer);
}

pub(super) fn drop_rank_scores(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for name in LIBRARY_RANKS {
                map.remove(name);
            }
            map.values_mut().for_each(drop_rank_scores);
        }
        Value::Array(items) => items.iter_mut().for_each(drop_rank_scores),
        _ => {}
    }
}

/// The answer a link client gets for `method`. A read that declares an `item`
/// answers from that item's rows and the settings, so storing one unrelated
/// activity moves no other item's answer, and its figures read off the whole
/// library are left out. The phone's screens read the same records through FFI,
/// where every read is asked fresh, and keep the figures.
pub(super) fn link_answer(method: &Method, mut answer: Value) -> Value {
    if method.read.is_some_and(|read| read.item.is_some()) {
        drop_library_figures(&mut answer);
    }
    answer
}

/// The changes since the copy the client holds. Settling the revision writes
/// the clock, so the phone runs this on its settings write connection.
pub(super) fn sync_changes(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkChangesAsk = params(ask)?;
    let changes =
        crate::persistence::link_feed::changes_since(conn, &ask.epoch, i64::from(ask.revision))
            .map_err(|error| error.to_string())?;
    let mut changed = std::collections::HashMap::new();
    let mut gone = std::collections::HashMap::new();
    let mut domains = Vec::new();
    for domain in changes.domains {
        let name = domain.domain.name().to_owned();
        domains.push(name.clone());
        if !domain.items.is_empty() {
            changed.insert(name.clone(), domain.items);
        }
        if !domain.gone.is_empty() {
            gone.insert(name, domain.gone);
        }
    }
    to_result(&FfiLinkChanges {
        epoch: changes.epoch,
        revision: u32::try_from(changes.revision).unwrap_or(u32::MAX),
        reset: changes.reset,
        domains,
        changed,
        gone,
    })
}

/// Every address the phone's direct listener is open at, while it is.
static DIRECT_ADDRESSES: std::sync::Mutex<Vec<std::net::SocketAddr>> =
    std::sync::Mutex::new(Vec::new());

/// Set where the hello says the direct listener is open, the address that
/// routes to the internet first, or nothing when it is closed.
pub fn set_direct_addresses(addresses: Vec<std::net::SocketAddr>) {
    *DIRECT_ADDRESSES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = addresses;
}

/// The name the phone gives itself in its hello.
pub(super) static DEVICE_NAME: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

/// Set the name the hello answer carries. An empty or blank name clears it.
pub fn set_device_name(name: &str) {
    let mut held = DEVICE_NAME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    name.trim().clone_into(&mut held);
}

pub(super) fn hello(_conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkHello = params(ask)?;
    let oldest = ask.min_protocol.unwrap_or(ask.protocol);
    let protocol = negotiate(oldest, ask.protocol).ok_or_else(|| VERSION.to_owned())?;
    let name = DEVICE_NAME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();
    let direct = DIRECT_ADDRESSES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();
    to_result(&hello_answer(&name, protocol, &direct))
}

/// The hello answer for a phone called `name` speaking `protocol`, which
/// carries no name when it is blank and no direct address when `direct` is
/// empty.
pub(crate) fn hello_answer(
    name: &str,
    protocol: u32,
    direct: &[std::net::SocketAddr],
) -> FfiLinkHelloAnswer {
    let name = name.trim();
    FfiLinkHelloAnswer {
        protocol,
        min_protocol: MIN_PROTOCOL_VERSION,
        max_protocol: PROTOCOL_VERSION,
        app: env!("CARGO_PKG_VERSION").to_owned(),
        methods: METHODS
            .iter()
            .map(|method| method.name.to_owned())
            .collect(),
        device: (!name.is_empty()).then(|| name.to_owned()),
        direct: direct.first().copied().map(FfiLinkDirect::from),
        direct_others: direct.iter().skip(1).copied().map(Into::into).collect(),
    }
}

/// The history outlives the route, so a route that merged away still reads
/// its own and no known-route check stands in front of it.
pub(super) fn route_history(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkRouteHistoryAsk = params(ask)?;
    to_result(&crate::persistence::screens::pooled::route_history(
        conn,
        &ask.id,
        ask.before,
        ask.limit.unwrap_or(20).min(100),
    ))
}

pub(super) fn section_rename(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionRenameAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    let (intents, row_before) = name_reading(engine, &ask.id)?;
    crate::objects::sections::rename_section(engine, &ask.id, &ask.name)
        .map_err(|error| error.to_string())?;
    let (now, row_after) = name_reading(engine, &ask.id)?;
    let change = NameChange::between(intents, &now, row_before, row_after);
    let summary = if ask.name.is_empty() {
        format!("Cleared the name of section {shown}")
    } else {
        format!("Renamed section {shown} to {}", ask.name)
    };
    Ok(Written {
        result: to_result(&FfiLinkWriteDone { ok: true })?,
        moved: "sections",
        target_id: ask.id,
        summary,
        starts_backfill: false,
        ranks: false,
        undo: Undo::Earlier(Earlier::SectionName { change }),
    })
}

/// Every named intent and the section row's own name, before or after a
/// change to the names.
fn name_reading(
    engine: &crate::persistence::PersistentEngine,
    section_id: &str,
) -> Result<(Vec<NamedIntentRow>, Option<String>), String> {
    let intents = engine
        .named_intent_rows()
        .map_err(|error| error.to_string())?;
    let row = engine
        .section_row_name(section_id)
        .map_err(|error| error.to_string())?;
    Ok((intents, row))
}

/// Takes a name back. An intent id that names no name, a second removal
/// included, is refused before anything changes.
pub(super) fn section_remove_name(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkNameRemoveAsk = params(ask)?;
    let name = engine
        .get_named_corridors()
        .into_iter()
        .find(|corridor| corridor.intent_id == ask.intent_id)
        .ok_or_else(|| format!("Name not found: {}", ask.intent_id))?;
    let intents = engine
        .named_intent_rows()
        .map_err(|error| error.to_string())?;
    engine
        .remove_named_corridor(&ask.intent_id)
        .map_err(|error| error.to_string())?;
    let now = engine
        .named_intent_rows()
        .map_err(|error| error.to_string())?;
    let change = NameChange::between(intents, &now, None, None);
    Ok(Written {
        result: to_result(&FfiLinkWriteDone { ok: true })?,
        moved: "sections",
        target_id: ask.intent_id,
        summary: format!("Removed the name {}", name.name),
        starts_backfill: false,
        ranks: false,
        undo: Undo::Earlier(Earlier::RemovedName { change }),
    })
}

/// The answer every edit gives: it was made.
pub(super) fn done(
    moved: &'static str,
    target_id: String,
    summary: String,
    undo: Undo,
) -> Result<Written, String> {
    Ok(Written {
        result: to_result(&FfiLinkWriteDone { ok: true })?,
        moved,
        target_id,
        summary,
        starts_backfill: false,
        ranks: false,
        undo,
    })
}

pub(super) fn calendar_fetch_window(_browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkCalendarFetchAsk = params(ask)?;
    let (oldest, newest) = crate::net::sync::fetch_calendar_window(&ask.oldest, &ask.newest)?;
    to_result(&FfiLinkCalendarFetched { oldest, newest })
}

pub(super) fn import_begin(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportBeginAsk = params(ask)?;
    if ask.size.fract() != 0.0
        || !(0.0..=crate::remote::import::MAX_BEGIN_BYTES as f64).contains(&ask.size)
    {
        return Err("size is not a whole number of bytes the phone takes".into());
    }
    let begun = crate::remote::import::begin(
        browser,
        &crate::remote::import::Begin {
            name: ask.name,
            size: ask.size as u64,
            sha256: ask.sha256,
        },
    )?;
    to_result(&FfiLinkImportBegun {
        import_id: begun.import_id,
        offset: begun.offset as f64,
    })
}

pub(super) fn import_commit(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    if crate::remote::import::commit(browser, ask.import_id)? {
        log_line(
            browser,
            "import.commit",
            "library",
            "Restored a library export",
        );
    }
    to_result(&FfiLinkImportCommitted {
        job_id: ask.import_id,
    })
}

pub(super) fn import_confirm(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    crate::remote::import::confirm(browser, ask.import_id)?;
    to_result(&FfiLinkWriteDone { ok: true })
}

pub(super) fn import_entries(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportEntriesAsk = params(ask)?;
    let page = match crate::remote::import::stage(ask.import_id) {
        Some(crate::remote::import::Stage::Scanned { run_id, .. }) => {
            crate::ffi_types::FfiImportEntriesPage::read(
                conn,
                run_id,
                &ask.filter,
                ask.offset,
                ask.limit,
            )
        }
        _ => None,
    };
    to_result(&FfiLinkImportEntries { page })
}

pub(super) fn import_summary(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    let summary = match crate::remote::import::stage(ask.import_id) {
        Some(crate::remote::import::Stage::Scanned { run_id, .. }) => {
            crate::ffi_types::FfiImportSummary::read(conn, run_id)
        }
        _ => None,
    };
    to_result(&FfiLinkImportSummary { summary })
}

/// The run `import_id` is, or `run_id` when no import is named.
fn run_asked(import_id: Option<u32>, run_id: Option<u32>) -> Option<i64> {
    match import_id {
        Some(import_id) => match crate::remote::import::stage(import_id) {
            Some(crate::remote::import::Stage::Scanned { run_id, .. }) => Some(run_id),
            _ => None,
        },
        None => run_id.map(i64::from),
    }
}

pub(super) fn import_result(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportResultAsk = params(ask)?;
    let result = run_asked(ask.import_id, ask.run_id)
        .and_then(|run_id| crate::ffi_types::FfiImportResult::read(conn, run_id));
    to_result(&FfiLinkImportResult { result })
}

pub(super) fn import_result_page(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportResultPageAsk = params(ask)?;
    let entries = run_asked(ask.import_id, ask.run_id)
        .map(|run_id| {
            crate::ffi_types::FfiImportResult::page(
                conn, run_id, ask.filter, ask.reason, ask.offset, ask.limit,
            )
        })
        .unwrap_or_default();
    to_result(&FfiLinkImportResultPage { entries })
}

pub(super) fn import_cancel(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    crate::remote::import::cancel(browser, ask.import_id)?;
    to_result(&FfiLinkWriteDone { ok: true })
}

pub(super) fn import_stop(_browser: &str, _ask: Value) -> Result<Value, String> {
    crate::net::import::cancel();
    to_result(&FfiLinkWriteDone { ok: true })
}

/// The most digests one `import.check` answers.
pub const IMPORT_CHECK_MAX: usize = 1000;

pub(super) fn import_check(conn: &Connection, ask: Value) -> Result<Value, String> {
    use crate::persistence::{import_runs, ride_sources};
    let ask: FfiLinkImportCheckAsk = params(ask)?;
    if ask.sha256s.len() > IMPORT_CHECK_MAX {
        return Err(format!(
            "import.check takes at most {IMPORT_CHECK_MAX} digests"
        ));
    }
    let mut files = Vec::with_capacity(ask.sha256s.len());
    for sha256 in ask.sha256s {
        let activity_id =
            ride_sources::settled_file_row(conn, &sha256).map_err(|e| e.to_string())?;
        let known = import_runs::seen(conn, &sha256).map_err(|e| e.to_string())?;
        let read_without_ride = known
            .is_some_and(|seen| matches!(seen.outcome.as_str(), "not_activity" | "unsupported"));
        files.push(FfiLinkImportKnown {
            held: activity_id.is_some() || read_without_ride,
            activity_id,
            sha256,
        });
    }
    to_result(&FfiLinkImportChecked { files })
}

pub(super) fn import_status(conn: &Connection, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkImportRef = params(ask)?;
    to_result(&import_status_of(
        conn,
        crate::remote::import::stage(ask.import_id),
    )?)
}

/// The status of an import at `stage`, its counts read from its run.
pub(super) fn import_status_of(
    conn: &Connection,
    stage: Option<crate::remote::import::Stage>,
) -> Result<FfiLinkImportStatus, String> {
    use crate::net::import::{Halt, Progress};
    use crate::persistence::import_runs::{self, RunState};
    use crate::remote::import::Stage;
    let halted = |halt: Halt| match halt {
        Halt::Cancelled => ("stopped", Some("cancelled"), None),
        Halt::Unreadable(unread) => ("stopped", Some("unreadable"), Some(unread.detail)),
        Halt::Unstorable => ("stopped", Some("unstorable"), None),
        Halt::Storage => ("stopped", Some("storage"), None),
    };
    // A scan's counts are the job's own, since its run holds no tally of them.
    let scan_progress = || {
        let snapshot = crate::net::import::progress_now();
        (snapshot.state == crate::net::import::State::Scanning).then_some(snapshot.progress)
    };
    let ((state, stopped, detail), progress) = match stage {
        None => (("idle", None, None), Progress::default()),
        Some(Stage::Receiving) => (("receiving", None, None), Progress::default()),
        Some(Stage::Scanning) => (
            ("scanning", None, None),
            scan_progress().unwrap_or_default(),
        ),
        Some(Stage::Halted(halt)) => (halted(halt), Progress::default()),
        Some(Stage::Restoring) => {
            let snapshot = crate::net::import::progress_now();
            (("running", None, None), snapshot.progress)
        }
        Some(Stage::Restored(Ok(progress))) => (("done", None, None), progress),
        Some(Stage::Restored(Err(halt))) => (halted(halt), Progress::default()),
        Some(Stage::Scanned { run_id, confirmed }) => {
            let read = |e: rusqlite::Error| e.to_string();
            let (Some(run), Some(progress)) = (
                import_runs::run(conn, run_id).map_err(read)?,
                crate::net::import::progress_of_run(conn, run_id).map_err(read)?,
            ) else {
                return import_status_of(conn, None);
            };
            let reason = run.halt_reason.unwrap_or_default();
            let progress = match (run.state, scan_progress()) {
                (RunState::Scanning, Some(scanning)) if scanning.run_id == Some(run_id) => scanning,
                _ => progress,
            };
            let state = match run.state {
                RunState::Scanning => ("scanning", None, None),
                // The job takes the run up on its own thread, so a confirmed
                // run reads previewed for a moment after the confirm answers.
                // A job that stopped before it took the run up leaves it
                // previewed, and says why only in this process.
                RunState::Previewed if confirmed => {
                    crate::net::import::halt_of_run(run_id).map_or(("running", None, None), halted)
                }
                RunState::Previewed => ("scanned", None, None),
                RunState::Running => ("running", None, None),
                RunState::Done => ("done", None, None),
                RunState::Stopped => halted(Halt::Cancelled),
                RunState::Failed => {
                    halted(Halt::of_run_reason(&reason).unwrap_or(Halt::unreadable(reason)))
                }
            };
            (state, progress)
        }
    };
    Ok(FfiLinkImportStatus {
        run_id: progress.run_id.and_then(|id| u32::try_from(id).ok()),
        state: state.to_owned(),
        stopped: stopped.map(str::to_owned),
        detail,
        seen: progress.seen,
        stored: progress.stored,
        already_stored: progress.already_stored,
        failed: progress.failed,
        not_activity: progress.not_activity,
        copies: progress.copies,
        other_format: progress.other_format,
        skipped: progress.skipped,
        ambiguous: progress.ambiguous,
        current: progress.current,
        failures: progress
            .failures
            .into_iter()
            .map(|failure| FfiLinkImportFailure {
                name: failure.name,
                key: failure.key,
                reason: failure.reason.reason,
                detail: failure.reason.detail,
            })
            .collect(),
    })
}

/// Log a successful spool or phone call under the browser that made it, as the
/// method's [`Logging`] says, and tell the phone's screens a change was made. A
/// method that states it is not logged does neither.
pub fn log_call(browser: &str, name: &str, ask: &Value) {
    let Some((target, summary)) = method(name)
        .and_then(|method| method.run.logging())
        .and_then(|logging| logging.line(ask))
    else {
        return;
    };
    log_line(browser, name, &target, summary);
}

/// Write one line under `browser` and tell the phone's screens a change was made.
pub fn log_line(browser: &str, name: &str, target: &str, summary: &str) {
    let logged = crate::persistence::settings_conn::with_settings_conn(|conn| {
        crate::persistence::linked_devices::record_write(
            conn,
            browser,
            name,
            target,
            summary,
            crate::remote::service::now(),
        )
    });
    if matches!(logged, Some(Ok(()))) {
        crate::observer::notify(crate::observer::Announcement::RemoteWrote(
            "library".to_owned(),
        ));
    } else {
        log::warn!("veloqrs: [remote] a write was made and not logged");
    }
}

/// Answer one write that works on a spool, from the browser that presented
/// `browser`. A write that succeeds is logged under it, as an engine write is.
pub fn answer_spool(browser: &str, request: &str) -> String {
    let Ok(request) = serde_json::from_str::<Request>(request) else {
        return malformed();
    };
    let result = match method(&request.method).map(|method| &method.run) {
        Some(Run::Spool(run, _)) => run(browser, request.params.clone()),
        _ => Err(format!("unknown method: {}", request.method)),
    };
    if result.is_ok() {
        log_call(browser, &request.method, &request.params);
    }
    reply(request.id, result)
}

/// What a worker answers an ask with: a reply text, or the bytes of a file
/// range for the request `id`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answer {
    Text(String),
    Raw { id: u32, bytes: Vec<u8> },
}

impl Answer {
    /// The messages that carry this answer in the format of protocol `wire`.
    /// Raw bytes need frames, so an older page is given an error text.
    pub fn messages(&self, wire: u32) -> Vec<Message> {
        match self {
            Self::Text(text) => messages(text, wire),
            Self::Raw { id, bytes } if wire >= FRAMED_FROM => raw_frames(*id, bytes)
                .into_iter()
                .map(|bytes| Message {
                    binary: true,
                    bytes,
                })
                .collect(),
            Self::Raw { id, .. } => messages(
                &reply(
                    u64::from(*id),
                    Err("raw replies need protocol 3 or later".to_owned()),
                ),
                wire,
            ),
        }
    }
}

/// Answer an ask of a spool method that returns bytes, from the browser that
/// presented `browser`: the bytes as an [`Answer::Raw`] under the request's
/// id, or the error as text. Any other method is answered as [`answer_spool`].
pub fn answer_spool_bytes(browser: &str, request: &str) -> Answer {
    let Ok(parsed) = serde_json::from_str::<Request>(request) else {
        return Answer::Text(malformed());
    };
    let Some(Run::SpoolRaw(run, _)) = method(&parsed.method).map(|method| &method.run) else {
        return Answer::Text(answer_spool(browser, request));
    };
    match (run(browser, parsed.params.clone()), frame_id(parsed.id)) {
        (Ok(bytes), Some(id)) => {
            log_call(browser, &parsed.method, &parsed.params);
            Answer::Raw { id, bytes }
        }
        (Ok(_), None) => Answer::Text(reply(
            parsed.id,
            Err("a raw reply needs a request id from 1 to 2^32 - 1".to_owned()),
        )),
        (Err(error), _) => Answer::Text(reply(parsed.id, Err(error))),
    }
}

/// The writer's options for an `export.begin` ask.
pub(super) fn export_options(
    ask: Value,
) -> Result<
    (
        crate::persistence::library_export::LibraryExportOptions,
        crate::persistence::library_export::RideNarrowing,
    ),
    String,
> {
    use crate::persistence::library_export::{
        LibraryExportForm, LibraryExportOptions, RideNarrowing,
    };
    let ask: FfiLinkExportBeginAsk = params(ask)?;
    if ask.since.is_some_and(|since| !since.is_finite()) {
        return Err("since is not a time".into());
    }
    if ask.until.is_some_and(|until| !until.is_finite()) {
        return Err("until is not a time".into());
    }
    let narrowing = RideNarrowing {
        sports: ask.sports.unwrap_or_default(),
        keys: ask.keys.unwrap_or_default(),
    };
    narrowing.check()?;
    Ok((
        LibraryExportOptions {
            since: ask.since,
            until: ask.until,
            form: match ask.form {
                FfiLinkExportForm::Encrypted => LibraryExportForm::Encrypted,
                FfiLinkExportForm::Decrypted => LibraryExportForm::Decrypted,
                FfiLinkExportForm::Gpx => LibraryExportForm::Gpx,
                FfiLinkExportForm::Fit => LibraryExportForm::Fit,
                FfiLinkExportForm::Table => LibraryExportForm::Table,
            },
        },
        narrowing,
    ))
}

pub(super) fn export_begin(browser: &str, ask: Value) -> Result<Value, String> {
    let (options, narrowing) = export_options(ask)?;
    let export_id = crate::remote::export::begin(browser, options, narrowing)?;
    to_result(&FfiLinkExportBegun { export_id })
}

pub(super) fn export_estimate(conn: &Connection, ask: Value) -> Result<Value, String> {
    let (options, narrowing) = export_options(ask)?;
    crate::remote::export::refuse_unsealed(options.form)?;
    let estimate =
        crate::persistence::library_export::estimate_library_export(conn, options, &narrowing)?;
    to_result(&FfiLinkExportEstimate {
        rides: estimate.rides,
        bytes: estimate.bytes,
    })
}

pub(super) fn export_status(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkExportRef = params(ask)?;
    let status = crate::remote::export::status(browser, &ask.export_id)?;
    to_result(&FfiLinkExportStatus {
        state: status.state.to_owned(),
        bytes: status.bytes as f64,
        rides: status.rides,
        rides_done: status.rides_done,
        sha256: status.sha256,
        error: status.error,
        unreadable_originals: status.unreadable_originals,
    })
}

/// A whole number of bytes from a field that arrives as a float.
pub(super) fn whole_bytes(value: f64, name: &str) -> Result<u64, String> {
    if value.fract() != 0.0 || !(0.0..9_007_199_254_740_992.0).contains(&value) {
        return Err(format!("{name} is not a whole number of bytes"));
    }
    Ok(value as u64)
}

pub(super) fn export_read(browser: &str, ask: Value) -> Result<Vec<u8>, String> {
    let ask: FfiLinkExportReadAsk = params(ask)?;
    crate::remote::export::read(
        browser,
        &ask.export_id,
        whole_bytes(ask.offset, "offset")?,
        whole_bytes(ask.length, "length")?,
    )
}

pub(super) fn export_done(browser: &str, ask: Value) -> Result<Value, String> {
    let ask: FfiLinkExportRef = params(ask)?;
    crate::remote::export::done(browser, &ask.export_id)?;
    to_result(&FfiLinkWriteDone { ok: true })
}

pub(super) fn error_message(error: crate::error::VeloqError) -> String {
    error.to_string()
}

/// The name a route is shown under now, else its id.
pub(super) fn route_label(engine: &crate::persistence::PersistentEngine, id: &str) -> String {
    crate::persistence::routes::pooled::all_route_names(&engine.db)
        .remove(id)
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| id.to_owned())
}

/// The name an activity is shown under, else its id.
pub(super) fn activity_label(engine: &crate::persistence::PersistentEngine, id: &str) -> String {
    engine
        .db
        .query_row(
            "SELECT name FROM activity_metrics WHERE activity_id = ?1",
            [id],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| id.to_owned())
}

/// The name a section is shown under now: its own name, else the one
/// detection gave it, else its id.
pub(super) fn section_label(engine: &crate::persistence::PersistentEngine, id: &str) -> String {
    crate::persistence::sections::naming::pooled::all_section_names(&engine.db)
        .remove(id)
        .or_else(|| {
            engine
                .db
                .query_row("SELECT name FROM sections WHERE id = ?1", [id], |row| {
                    row.get::<_, Option<String>>(0)
                })
                .ok()
                .flatten()
        })
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| id.to_owned())
}

/// What one text message from a browser is, read without running anything.
#[derive(Debug, PartialEq, Eq)]
pub enum Incoming {
    /// Withdraw the ask with this id.
    Cancel(u64),
    /// An ask to answer, under its id when it has one. A message that is not
    /// a request is an ask too, and is answered `malformed request`.
    Ask(Option<u64>),
    /// An ask whose id no frame can carry: zero, or past 32 bits. It is refused
    /// under the id it sent, and never run.
    Refuse(u64),
    /// A cancel that names no ask.
    Ignore,
}

/// The reply to an ask refused for its id.
pub fn refused(id: u64) -> String {
    json!({ "id": id, "error": BAD_ID }).to_string()
}

/// Read what a message from a browser is.
pub fn incoming(request: &str) -> Incoming {
    let Ok(value) = serde_json::from_str::<Value>(request) else {
        return Incoming::Ask(None);
    };
    if value["method"] == "cancel" {
        return value["params"]["id"]
            .as_u64()
            .map_or(Incoming::Ignore, Incoming::Cancel);
    }
    match value["id"].as_u64() {
        Some(id) if frame_id(id).is_none() => Incoming::Refuse(id),
        id => Incoming::Ask(id),
    }
}

/// The reply to an ask the connection has no room for.
pub fn busy(id: Option<u64>) -> String {
    json!({ "id": id, "error": BUSY }).to_string()
}

/// The reply to an ask whose answer panicked.
pub fn failed(id: Option<u64>) -> String {
    json!({ "id": id, "error": "internal error" }).to_string()
}

pub(crate) fn reply(id: u64, result: Result<Value, String>) -> String {
    match result {
        Ok(result) => json!({ "id": id, "result": result }),
        Err(error) => json!({ "id": id, "error": error }),
    }
    .to_string()
}

pub(super) fn malformed() -> String {
    json!({ "id": Value::Null, "error": "malformed request" }).to_string()
}

/// Answer one read from a linked browser. A write is unknown here, so the
/// pooled connection never runs one.
pub fn answer(conn: &Connection, request: &str) -> String {
    answer_from(conn, &Caller::default(), request)
}

/// Answer one read from the linked browser `caller` names.
pub fn answer_from(conn: &Connection, caller: &Caller, request: &str) -> String {
    let Ok(request) = serde_json::from_str::<Request>(request) else {
        return malformed();
    };
    let allowed = caller.reach == Reach::Linked || WATCH_METHODS.contains(&request.method.as_str());
    let result = match method(&request.method).filter(|_| allowed) {
        Some(found) => match &found.run {
            Run::Read(run) => run(conn, request.params).map(|answer| link_answer(found, answer)),
            Run::ReadAs(run) => {
                run(conn, caller, request.params).map(|answer| link_answer(found, answer))
            }
            _ => Err(format!("unknown method: {}", request.method)),
        },
        None => Err(format!("unknown method: {}", request.method)),
    };
    reply_having(request.id, result, request.have.as_deref())
}

/// A reply, or `same` in its place when the client holds the result this
/// read made. The digest is taken over the exact text the reply would carry.
pub(super) fn reply_having(id: u64, result: Result<Value, String>, have: Option<&str>) -> String {
    if let (Ok(result), Some(have)) = (&result, have)
        && veloq_link::digest::result_digest(&result.to_string()) == have
    {
        return json!({ "id": id, "same": true }).to_string();
    }
    reply(id, result)
}

/// Answer one write from the linked browser that presented `browser`, under
/// the engine lock the caller holds. `browser` is the fingerprint of the
/// browser that made the write: a write that succeeds is logged under it.
pub fn answer_write(
    engine: &mut crate::persistence::PersistentEngine,
    browser: &str,
    request: &str,
) -> Answered {
    let Ok(request) = serde_json::from_str::<Request>(request) else {
        return Answered {
            reply: malformed(),
            moved: None,
            starts_backfill: false,
            ranks: false,
        };
    };
    // Read under the engine lock, which the gate's own check ran before the
    // wait for. A device removed or lapsed in that wait holds nothing, and a
    // failed read is treated the same way.
    let held = crate::persistence::linked_devices::scope_of(
        &engine.db,
        browser,
        crate::remote::service::now(),
    )
    .ok()
    .flatten();
    if let Some(refusal) = crate::remote::scope::refusal(held, &request.method) {
        return Answered {
            reply: reply(request.id, Err(refusal)),
            moved: None,
            starts_backfill: false,
            ranks: false,
        };
    }
    let done = match method(&request.method).map(|method| &method.run) {
        Some(Run::Write(run)) => run(engine, request.params),
        _ => Err(format!("unknown method: {}", request.method)),
    };
    match done {
        Ok(written) if written.moved == NOTHING_MOVED => Answered {
            reply: reply(request.id, Ok(written.result)),
            moved: None,
            starts_backfill: false,
            ranks: false,
        },
        Ok(written) => {
            let logged = crate::persistence::linked_devices::record_write_undo(
                &engine.db,
                browser,
                &request.method,
                &written.target_id,
                &written.summary,
                Some(&undo::stored(&written.undo)),
                crate::remote::service::now(),
            );
            if let Err(error) = logged {
                log::warn!("veloqrs: [remote] a write was made and not logged: {error}");
            }
            Answered {
                reply: reply(request.id, Ok(written.result)),
                moved: Some(written.moved),
                starts_backfill: written.starts_backfill,
                ranks: written.ranks,
            }
        }
        Err(error) => Answered {
            reply: reply(request.id, Err(error)),
            moved: None,
            starts_backfill: false,
            ranks: false,
        },
    }
}
