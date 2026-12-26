//! The running sections Veloq keeps on the athlete's watches, and what each watch holds.
//!
//! The pick ranks the sections most recently and most often run as the likeliest to be met, and
//! keeps a share for every area the athlete has run in, so a trip back to a place run long ago
//! finds its sections on the watch. The area sent first is the one the phone is in, else the one
//! the latest activity started in. Each watch's holdings are kept by section and revision, so a
//! lost message, a repeat, a fresh install and a second watch are all one case: compare what the
//! watch names with what it should hold.

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, Result as SqlResult, params};
use serde_json::{Value, json};

use tracematch::sections::Tunables;

use super::nearby_routes::SectionGuide;
use super::nearby_routes::pooled::section_guide;
use super::sections::geometry::section_start;
use super::sections::preview::linked_regions;
use super::sections::ranking::{
    ENGAGEMENT_WEIGHT, RECENCY_WEIGHT, engagement_score, pooled::traversals_in, recency_score,
};
use super::settings::settings_keys::DEMO_LIBRARY;

/// The most sections a watch holds: 40 guides at 32 points measured 24.5 KB, inside the
/// field's memory beside a 30-set lift.
pub(crate) const WATCH_SECTION_CAP: usize = 40;

/// How far apart two section starts may lie and share an area: the gap the catalogue's areas are
/// linked by, so a chain of sections each within it of the next is one area.
const AREA_GAP_METERS: f64 = Tunables::DEFAULT.cluster_gap_m;

/// What each area beyond the one sent first keeps of its best-ranked sections, so a busier home
/// never crowds out a place run long ago.
pub(crate) const AREA_SHARE: usize = WATCH_SECTION_CAP / 10;

/// The most the shares take together: the area sent first keeps at least the other half.
pub(crate) const AREA_SHARES_MOST: usize = WATCH_SECTION_CAP / 2;

/// The sport a watch section is composed for: its family decides which passes count.
const RUN_SPORT: &str = "Run";

/// The serialised bytes a sync message stays under. The link refuses one over 4,000, and the watch
/// keeps about 8 KB waiting in all, so two batches fit while the field is busy.
pub(crate) const BATCH_LIMIT_BYTES: usize = 4_000;

/// The most characters of a section's name the watch is sent: its screen shows fewer, and a name
/// of any length then leaves room in a batch for a section of the most points.
pub(crate) const WATCH_NAME_CHARS: usize = 32;

/// The kind a section batch carries, which the field reads.
const BATCH_KIND: &str = "sec";

/// What the athlete chose for one section on the watch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WatchChoice {
    /// Always held, ahead of every ranked section.
    Always,
    /// Never sent.
    Never,
}

impl WatchChoice {
    fn as_str(self) -> &'static str {
        match self {
            Self::Always => "always",
            Self::Never => "never",
        }
    }
}

/// A choice as the app sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum FfiWatchChoice {
    Always,
    Never,
}

impl From<FfiWatchChoice> for WatchChoice {
    fn from(c: FfiWatchChoice) -> Self {
        match c {
            FfiWatchChoice::Always => Self::Always,
            FfiWatchChoice::Never => Self::Never,
        }
    }
}

impl From<WatchChoice> for FfiWatchChoice {
    fn from(c: WatchChoice) -> Self {
        match c {
            WatchChoice::Always => Self::Always,
            WatchChoice::Never => Self::Never,
        }
    }
}

/// One section and what the athlete chose for it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FfiWatchSectionChoice {
    pub section_id: String,
    pub choice: FfiWatchChoice,
}

/// Every section the athlete chose for, by id.
pub(crate) fn load_choices(conn: &Connection) -> SqlResult<HashMap<String, WatchChoice>> {
    conn.prepare("SELECT section_id, choice FROM watch_section_choices")?
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .filter_map(|row| match row {
            Ok((id, choice)) => match choice.as_str() {
                "always" => Some(Ok((id, WatchChoice::Always))),
                "never" => Some(Ok((id, WatchChoice::Never))),
                _ => None,
            },
            Err(e) => Some(Err(e)),
        })
        .collect()
}

/// Set the athlete's choice for a section, or clear it with `None` so the ranking decides.
pub(crate) fn set_choice(
    conn: &Connection,
    section_id: &str,
    choice: Option<WatchChoice>,
) -> SqlResult<()> {
    match choice {
        Some(choice) => conn.execute(
            "INSERT INTO watch_section_choices (section_id, choice) VALUES (?1, ?2)
             ON CONFLICT (section_id) DO UPDATE SET choice = excluded.choice",
            params![section_id, choice.as_str()],
        ),
        None => conn.execute(
            "DELETE FROM watch_section_choices WHERE section_id = ?1",
            [section_id],
        ),
    }
    .map(|_| ())
}

/// One section the pick weighs: its id, how many counted runs it has and the date of the last.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Candidate {
    pub id: String,
    pub runs: u32,
    pub last_date: i64,
}

/// What a watch is owed against what it named as held.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct WatchOwed {
    /// Every section the watch should hold, likeliest first, as (id, revision): the list a
    /// sync carries so the watch drops whatever it holds beyond it.
    pub wanted: Vec<(String, i64)>,
    /// The sections the watch does not hold at their revision, likeliest first.
    pub send: Vec<SectionGuide>,
    /// The sections the watch holds that it should not, by id.
    pub drop: Vec<String>,
}

/// Every section in the order the watch should take them: each one always included, then the
/// rest by the relevance score's recency and engagement terms, none left out. The improvement
/// and anomaly terms are left out: the watch shows a section the athlete is likely to run, not
/// one that moved. Ties go to the lower id, so the order never wavers between reads.
pub(crate) fn rank(
    candidates: Vec<Candidate>,
    choices: &HashMap<String, WatchChoice>,
    now: i64,
) -> Vec<String> {
    let most_runs = candidates.iter().map(|c| c.runs).max().unwrap_or(0) as usize;
    let mut scored: Vec<(bool, f64, String)> = candidates
        .into_iter()
        .filter(|c| choices.get(&c.id) != Some(&WatchChoice::Never))
        .map(|c| {
            let days = crate::calendar_days_between(c.last_date, now);
            let score = RECENCY_WEIGHT * recency_score(days)
                + ENGAGEMENT_WEIGHT * engagement_score(c.runs, most_runs);
            (
                choices.get(&c.id) == Some(&WatchChoice::Always),
                score,
                c.id,
            )
        })
        .collect();
    scored.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.total_cmp(&a.1))
            .then_with(|| a.2.cmp(&b.2))
    });
    scored.into_iter().map(|(_, _, id)| id).collect()
}

/// Whether the library holds the demo fixtures, which are no athlete's own.
fn is_demo(conn: &Connection) -> bool {
    super::settings::setting_from(conn, DEMO_LIBRARY)
        .ok()
        .flatten()
        .is_some_and(|value| value == "1")
}

/// One ranked section as the area pick reads it: its id, the area it starts in (none when its
/// start cannot be read) and whether the athlete always includes it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Placed {
    pub id: String,
    pub area: Option<usize>,
    pub always: bool,
}

/// The sections the watch should hold, from `ranked` in rank order with `areas` ordered from the
/// one sent first. Each section always included is taken first, then each later area's share of
/// its best-ranked sections, then the first area's own, then the rest by rank, up to `cap`. A
/// section `compose` cannot make is passed over for the next of its kind. Answers them in the
/// order sent: always included, then the first area's, each in rank order.
pub(crate) fn pick_by_area<G>(
    ranked: &[Placed],
    areas: &[usize],
    cap: usize,
    mut compose: impl FnMut(&str) -> Option<G>,
) -> Vec<G> {
    let mut made: Vec<Option<G>> = ranked.iter().map(|_| None).collect();
    let mut tried = vec![false; ranked.len()];
    let mut held = 0;
    let mut take = |i: usize, made: &mut Vec<Option<G>>, held: &mut usize| -> bool {
        if tried[i] || *held >= cap {
            return false;
        }
        tried[i] = true;
        made[i] = compose(&ranked[i].id);
        *held += usize::from(made[i].is_some());
        made[i].is_some()
    };
    for (i, placed) in ranked.iter().enumerate() {
        if placed.always {
            take(i, &mut made, &mut held);
        }
    }
    let mut shares = 0;
    for &area in areas.iter().skip(1) {
        let mut share = 0;
        for (i, placed) in ranked.iter().enumerate() {
            if share == AREA_SHARE.min(AREA_SHARES_MOST - shares) {
                break;
            }
            if placed.area == Some(area) && take(i, &mut made, &mut held) {
                share += 1;
            }
        }
        shares += share;
    }
    let first = areas.first().copied();
    for (i, placed) in ranked.iter().enumerate() {
        if first.is_some() && placed.area == first {
            take(i, &mut made, &mut held);
        }
    }
    for i in 0..ranked.len() {
        take(i, &mut made, &mut held);
    }
    let mut order: Vec<usize> = (0..ranked.len()).filter(|&i| made[i].is_some()).collect();
    order.sort_by_key(|&i| {
        (
            !ranked[i].always,
            first.is_none() || ranked[i].area != first,
            i,
        )
    });
    order.into_iter().filter_map(|i| made[i].take()).collect()
}

/// Where the latest activity began that was not in a simulated world, if any did.
fn latest_start(conn: &Connection) -> Option<(f64, f64)> {
    let mut stmt = conn
        .prepare(
            "SELECT m.sport_type, s.start_point_lat, s.start_point_lng
             FROM activity_metrics m JOIN signatures s ON s.activity_id = m.activity_id
             WHERE s.start_point_lat IS NOT NULL AND s.start_point_lng IS NOT NULL
             ORDER BY m.date DESC, m.activity_id",
        )
        .ok()?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, f64>(2)?,
            ))
        })
        .ok()?;
    rows.flatten()
        .find(|(sport, _, _)| !crate::sport::is_virtual(sport))
        .map(|(_, lat, lng)| (lat, lng))
}

/// The area of the section start nearest `point`, when one lies within an area's gap of it.
fn area_at(
    starts: &[Option<(f64, f64)>],
    area_of: &[Option<usize>],
    point: (f64, f64),
) -> Option<usize> {
    starts
        .iter()
        .zip(area_of)
        .filter_map(|(start, area)| {
            let (lat, lng) = (*start)?;
            let metres = crate::persistence::haversine_distance_meters(point.0, point.1, lat, lng);
            (metres <= AREA_GAP_METERS).then_some((metres, (*area)?))
        })
        .min_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.cmp(&b.1)))
        .map(|(_, area)| area)
}

/// Every section the watch should hold, composed, in the order sent, each carrying its revision,
/// at most [`WATCH_SECTION_CAP`], picked across the areas the athlete has run in. `here` is the
/// phone's position when the athlete already allows it to be read. The area sent first is the one
/// at `here`, else the one the latest activity began in, else the one run in most recently; the
/// others follow by their most recent run. A section with no clock to follow is passed over for
/// the next. Empty in demo, where the library is not the athlete's.
pub(crate) fn wanted(
    conn: &Connection,
    choices: &HashMap<String, WatchChoice>,
    now: i64,
    here: Option<(f64, f64)>,
) -> Vec<SectionGuide> {
    if is_demo(conn) {
        return Vec::new();
    }
    let family = crate::sport::family_of(RUN_SPORT);
    let candidates: Vec<Candidate> = traversals_in(conn, &family)
        .into_iter()
        .map(|(id, runs, last_date)| Candidate {
            id,
            runs,
            last_date,
        })
        .collect();
    let last_of: HashMap<String, i64> = candidates
        .iter()
        .map(|c| (c.id.clone(), c.last_date))
        .collect();
    let ranked = rank(candidates, choices, now);
    let starts: Vec<Option<(f64, f64)>> = ranked.iter().map(|id| section_start(conn, id)).collect();
    let placed_at: Vec<usize> = (0..ranked.len()).filter(|&i| starts[i].is_some()).collect();
    let points: Vec<(f64, f64)> = placed_at.iter().filter_map(|&i| starts[i]).collect();
    let mut area_of: Vec<Option<usize>> = vec![None; ranked.len()];
    for (k, root) in linked_regions(&points, AREA_GAP_METERS)
        .into_iter()
        .enumerate()
    {
        area_of[placed_at[k]] = Some(root);
    }

    let mut latest: HashMap<usize, i64> = HashMap::new();
    for (id, area) in ranked.iter().zip(&area_of) {
        if let Some(area) = area {
            let last = last_of.get(id).copied().unwrap_or(i64::MIN);
            let entry = latest.entry(*area).or_insert(i64::MIN);
            *entry = (*entry).max(last);
        }
    }
    let mut areas: Vec<usize> = latest.keys().copied().collect();
    areas.sort_by(|a, b| latest[b].cmp(&latest[a]).then_with(|| a.cmp(b)));
    let first = here
        .and_then(|point| area_at(&starts, &area_of, point))
        .or_else(|| latest_start(conn).and_then(|point| area_at(&starts, &area_of, point)));
    if let Some(first) = first {
        areas.retain(|&area| area != first);
        areas.insert(0, first);
    }

    let placed: Vec<Placed> = ranked
        .into_iter()
        .zip(area_of)
        .map(|(id, area)| Placed {
            always: choices.get(&id) == Some(&WatchChoice::Always),
            id,
            area,
        })
        .collect();
    pick_by_area(&placed, &areas, WATCH_SECTION_CAP, |id| {
        section_guide(conn, id, RUN_SPORT)
    })
}

/// Records what the watch named as held, all of it: a section it did not name is held no
/// longer.
pub(crate) fn record_held(
    conn: &Connection,
    watch_id: &str,
    held: &[(String, i64)],
    now: i64,
) -> SqlResult<()> {
    super::in_write_txn(conn, || {
        conn.execute(
            "UPDATE watch_sections SET held_revision = NULL, held_at = NULL WHERE watch_id = ?1",
            [watch_id],
        )?;
        let mut upsert = conn.prepare(
            "INSERT INTO watch_sections (watch_id, section_id, held_revision, held_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (watch_id, section_id) DO UPDATE
             SET held_revision = excluded.held_revision, held_at = excluded.held_at",
        )?;
        for (id, revision) in held {
            upsert.execute(params![watch_id, id, revision, now])?;
        }
        conn.execute(
            "DELETE FROM watch_sections
             WHERE watch_id = ?1 AND made_revision IS NULL AND held_revision IS NULL",
            [watch_id],
        )?;
        Ok(())
    })
}

/// Records the revisions composed for the watch, as a sync sends them. A section sent and not yet
/// named by the watch is sent and not confirmed, never held.
pub(crate) fn record_made(
    conn: &Connection,
    watch_id: &str,
    made: &[(String, i64)],
) -> SqlResult<()> {
    super::in_write_txn(conn, || {
        let mut upsert = conn.prepare(
            "INSERT INTO watch_sections (watch_id, section_id, made_revision) VALUES (?1, ?2, ?3)
             ON CONFLICT (watch_id, section_id) DO UPDATE SET made_revision = excluded.made_revision",
        )?;
        for (id, revision) in made {
            upsert.execute(params![watch_id, id, revision])?;
        }
        Ok(())
    })
}

/// What the watch is owed against what it last named as held.
pub(crate) fn owed(
    conn: &Connection,
    watch_id: &str,
    choices: &HashMap<String, WatchChoice>,
    now: i64,
    here: Option<(f64, f64)>,
) -> SqlResult<WatchOwed> {
    let held: HashMap<String, i64> = conn
        .prepare(
            "SELECT section_id, held_revision FROM watch_sections
             WHERE watch_id = ?1 AND held_revision IS NOT NULL",
        )?
        .query_map([watch_id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<SqlResult<_>>()?;
    let guides = wanted(conn, choices, now, here);
    let kept: HashSet<&str> = guides.iter().map(|g| g.id.as_str()).collect();
    let mut drop: Vec<String> = held
        .keys()
        .filter(|id| !kept.contains(id.as_str()))
        .cloned()
        .collect();
    drop.sort();
    let wanted = guides.iter().map(|g| (g.id.clone(), g.revision)).collect();
    let send = guides
        .into_iter()
        .filter(|g| held.get(&g.id) != Some(&g.revision))
        .collect();
    Ok(WatchOwed { wanted, send, drop })
}

/// The answer to a watch naming what it holds: recorded, then compared with what it should
/// hold.
#[allow(
    dead_code,
    reason = "the link records and composes in two calls; tests take both at once"
)]
pub(crate) fn answer_held(
    conn: &Connection,
    watch_id: &str,
    held: &[(String, i64)],
    choices: &HashMap<String, WatchChoice>,
    now: i64,
    here: Option<(f64, f64)>,
) -> SqlResult<WatchOwed> {
    record_held(conn, watch_id, held, now)?;
    owed(conn, watch_id, choices, now, here)
}

/// Reads one `held` message from a watch, `{"k":"held","w":watch,"s":[{"i":section,"r":revision}]}`,
/// and records what it names as held. A message that is not one, or that names a section with no
/// revision, changes nothing, so a half-read list never reads as the watch dropping the rest.
/// Returns how many sections it named.
pub(crate) fn apply_held_message(conn: &Connection, text: &str, now: i64) -> Result<usize, String> {
    let value: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    if value.get("k").and_then(|k| k.as_str()) != Some("held") {
        return Err("not a held message".to_string());
    }
    let watch = match value.get("w") {
        Some(serde_json::Value::String(id)) if !id.is_empty() => id.clone(),
        Some(serde_json::Value::Number(id)) => id.to_string(),
        _ => return Err("the message names no watch".to_string()),
    };
    let named = value
        .get("s")
        .and_then(|s| s.as_array())
        .ok_or("the message lists no sections")?;
    let mut held = Vec::with_capacity(named.len());
    for entry in named {
        let id = entry.get("i").and_then(|i| i.as_str());
        let revision = entry.get("r").and_then(|r| r.as_i64());
        let (Some(id), Some(revision)) = (id, revision) else {
            return Err("a section is named with no revision".to_string());
        };
        held.push((id.to_string(), revision));
    }
    record_held(conn, &watch, &held, now).map_err(|e| e.to_string())?;
    Ok(held.len())
}

/// The bytes Garmin's companion library serialises `value` to, which is what the link and the
/// watch measure. Measured against the library: a number, a string reference, a list header and a
/// dictionary header take 5 bytes, a long or a double 9 and a boolean 2. Each distinct string is
/// written once, in a table of its own with 3 bytes beside its UTF-8, and the table and the data
/// each carry an 8-byte header, the table's left out when it is empty. A whole number in the
/// integer range goes as an integer and one past it as a long. Any other number goes as a float
/// when a float holds it within 0.00001, and as a double otherwise.
pub(crate) fn serialised_size(value: &Value) -> usize {
    fn walk<'a>(value: &'a Value, strings: &mut HashSet<&'a str>) -> usize {
        match value {
            Value::Null => 1,
            Value::Bool(_) => 2,
            Value::Number(n) => {
                let value = n.as_f64().unwrap_or(f64::MAX);
                let integer = n.is_i64() || (value.is_finite() && value.fract() == 0.0);
                let fits_int = value >= f64::from(i32::MIN) && value <= f64::from(i32::MAX);
                let fits_float = (f64::from(value as f32) - value).abs() < 1e-5;
                match (integer, fits_int, fits_float) {
                    (true, true, _) | (false, _, true) => 5,
                    _ => 9,
                }
            }
            Value::String(text) => {
                strings.insert(text.as_str());
                5
            }
            Value::Array(items) => 5 + items.iter().map(|i| walk(i, strings)).sum::<usize>(),
            Value::Object(entries) => {
                5 + entries
                    .iter()
                    .map(|(key, item)| {
                        strings.insert(key.as_str());
                        5 + walk(item, strings)
                    })
                    .sum::<usize>()
            }
        }
    }
    let mut strings = HashSet::new();
    let data = walk(value, &mut strings);
    let table: usize = strings.iter().map(|s| s.len() + 3).sum();
    8 + data + if table > 0 { 8 + table } else { 0 }
}

fn tenths(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// One section as the field stores it and its follower reads it: `id`, its revision `r`, `name`,
/// the first point `at` as latitude and longitude in millionths of a degree, which crosses whole
/// where degrees would cross as a float and lose a metre, the points `p` in whole metres east and
/// north of it, flat, the gate headings `h`, and per direction `d` as [reverse, best, last, the
/// best pass's whole seconds at each point].
pub(crate) fn wire_section(guide: &SectionGuide) -> Value {
    let name: String = guide.name.chars().take(WATCH_NAME_CHARS).collect();
    let points: Vec<i64> = guide
        .points
        .iter()
        .flat_map(|[east, north]| [east.round() as i64, north.round() as i64])
        .collect();
    let headings: Vec<f64> = guide
        .headings
        .iter()
        .map(|h| (h * 1000.0).round() / 1000.0)
        .collect();
    let directions: Vec<Vec<f64>> = guide
        .directions
        .iter()
        .map(|d| {
            let mut row = vec![
                if d.reverse { 1.0 } else { 0.0 },
                tenths(d.best_seconds),
                tenths(d.last_seconds),
            ];
            // Whole seconds cross as integers, half the bytes of a double, and the screen shows
            // the gap in whole seconds.
            row.extend(d.seconds.iter().map(|s| s.round()));
            row
        })
        .collect();
    json!({
        "id": guide.id,
        "r": guide.revision,
        "name": name,
        "at": [
            (guide.origin[0] * 1e6).round() as i64,
            (guide.origin[1] * 1e6).round() as i64,
        ],
        "p": points,
        "h": headings,
        "d": directions,
    })
}

fn batch_message(sync: i64, place: u32, wanted: Option<&Value>, sections: &[Value]) -> Value {
    let mut message = json!({
        "k": BATCH_KIND,
        "v": 1,
        "n": sync,
        "i": place,
        "s": sections,
    });
    if let Some(wanted) = wanted {
        message["w"] = wanted.clone();
    }
    message
}

/// One batch of a sync: its number `n`, its place `i` in the sync, every section the watch should
/// hold as `w`, flat id then revision, likeliest first, and as many of `send` as fit under
/// [`BATCH_LIMIT_BYTES`], in order, at least one. Answers the batch and how many of `send` it
/// carries. A lone section the list leaves no room for goes without the list, which the field
/// reads as nothing to drop. A section of the most points, both directions and the longest name
/// fits beside the list of [`WATCH_SECTION_CAP`] ids.
pub(crate) fn compose_batch(
    sync: i64,
    place: u32,
    wanted: &[(String, i64)],
    send: &[SectionGuide],
) -> (Value, usize) {
    let list = Value::Array(
        wanted
            .iter()
            .flat_map(|(id, revision)| [json!(id), json!(revision)])
            .collect(),
    );
    let mut sections = Vec::new();
    for guide in send {
        sections.push(wire_section(guide));
        if serialised_size(&batch_message(sync, place, Some(&list), &sections)) >= BATCH_LIMIT_BYTES
        {
            sections.pop();
            break;
        }
    }
    if sections.is_empty()
        && let Some(first) = send.first()
    {
        let alone = [wire_section(first)];
        return (batch_message(sync, place, None, &alone), 1);
    }
    let taken = sections.len();
    (batch_message(sync, place, Some(&list), &sections), taken)
}

/// The next batch the watch is owed in sync `sync`, at `place`, or `None` when it holds what it
/// should. Composed from what the watch last named, so with no answer the same first batch is
/// owed again and a later one never is: the phone cannot run ahead of the watch. The sections it
/// carries are recorded as sent.
pub(crate) fn next_batch(
    conn: &Connection,
    watch_id: &str,
    choices: &HashMap<String, WatchChoice>,
    now: i64,
    here: Option<(f64, f64)>,
    sync: i64,
    place: u32,
) -> SqlResult<Option<Value>> {
    let owed = owed(conn, watch_id, choices, now, here)?;
    if owed.send.is_empty() && owed.drop.is_empty() {
        return Ok(None);
    }
    let (batch, taken) = compose_batch(sync, place, &owed.wanted, &owed.send);
    let made: Vec<(String, i64)> = owed.send[..taken]
        .iter()
        .map(|g| (g.id.clone(), g.revision))
        .collect();
    record_made(conn, watch_id, &made)?;
    Ok(Some(batch))
}

/// Where a watch's sections stand: how many it should hold, how many it confirmed at their
/// revision, and how many were sent and not confirmed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Record)]
pub struct FfiWatchSectionCounts {
    pub wanted: u32,
    pub confirmed: u32,
    pub unconfirmed: u32,
}

/// The counts for `watch_id`. Only the watch's own answer confirms a section: one sent and not
/// named since reads unconfirmed, never held.
pub(crate) fn counts(
    conn: &Connection,
    watch_id: &str,
    choices: &HashMap<String, WatchChoice>,
    now: i64,
    here: Option<(f64, f64)>,
) -> SqlResult<FfiWatchSectionCounts> {
    let rows: HashMap<String, (Option<i64>, Option<i64>)> = conn
        .prepare(
            "SELECT section_id, made_revision, held_revision FROM watch_sections
             WHERE watch_id = ?1",
        )?
        .query_map([watch_id], |row| {
            Ok((row.get(0)?, (row.get(1)?, row.get(2)?)))
        })?
        .collect::<SqlResult<_>>()?;
    let mut counts = FfiWatchSectionCounts::default();
    for guide in wanted(conn, choices, now, here) {
        counts.wanted += 1;
        match rows.get(&guide.id) {
            Some((_, Some(held))) if *held == guide.revision => counts.confirmed += 1,
            Some((Some(made), _)) if *made == guide.revision => counts.unconfirmed += 1,
            _ => {}
        }
    }
    Ok(counts)
}
