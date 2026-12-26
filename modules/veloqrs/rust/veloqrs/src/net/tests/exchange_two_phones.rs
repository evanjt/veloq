//! Scenario: two phones hold one account, and the second was restored from the
//! first's older backup. Both change the plan while apart, and both sync
//! against one calendar, in each order.
//!
//! Expected behaviour: both phones and the calendar end on the same plan, with
//! one event for each entry and no entry twice. Words both changed are in the
//! entry or held as "Changed on both", a move and a new time both stand, an
//! entry deleted on the first phone is not sent again by the second and reads
//! "Removed on intervals.icu", and an event made elsewhere is never written by
//! the restored phone. More than five events gone there raise one question
//! and remove nothing.

use std::path::PathBuf;

use serde_json::{Value, json};

use super::exchange_pass_tests::{
    ACCOUNT, Calendar, FULL_GRANT, Lost, WRITES, day, grant, now, on, plan, run, session,
    stored_links,
};
use crate::net::exchange::Fields;
use crate::net::fake_calendar::FakeEvent;
use crate::net::intervals::connector;
use crate::net::sync::plan_exchange::{Cause, Ended};
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::plan_links::{self, ExchangeTurnOn};
use crate::persistence::plan_stand_ins::StandInChange;
use crate::persistence::settings::settings_keys;
use crate::persistence::week_plan::{self, WeekPlanCommand, WeekPlanDraft};

/// One phone's library file. Opening it points the process-wide engine at it.
struct Phone {
    path: PathBuf,
}

impl Phone {
    fn open(&self) {
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                self.path.to_string_lossy().into_owned()
            ),
            "{} opens",
            self.path.display()
        );
    }

    fn signed_in(&self) {
        self.open();
        on(|engine| {
            engine.sign_in_for_test(ACCOUNT).expect("signed in");
            grant(engine, FULL_GRANT);
        });
    }
}

fn phones(dir: &tempfile::TempDir) -> (Phone, Phone) {
    (
        Phone {
            path: dir.path().join("first.db"),
        },
        Phone {
            path: dir.path().join("second.db"),
        },
    )
}

/// The athlete's own change, made a minute ago so its Undo has gone.
fn change(command: WeekPlanCommand, ago: i64) {
    on(|engine| week_plan::apply(&engine.db, command, now() - ago)).expect("the change is made");
}

/// One entry as a phone holds it.
#[derive(Debug, Clone, PartialEq)]
struct Held {
    id: String,
    day: Option<String>,
    text: String,
    starts_at: Option<String>,
}

fn entries() -> Vec<Held> {
    on(|engine| {
        let mut statement = engine
            .db
            .prepare("SELECT id, day, text, starts_at FROM week_plan_lines ORDER BY id")?;
        let held = statement
            .query_map([], |row| {
                Ok(Held {
                    id: row.get(0)?,
                    day: row.get(1)?,
                    text: row.get(2)?,
                    starts_at: row.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>();
        held
    })
    .expect("the entries read")
}

fn entry(id: &str) -> Held {
    entries()
        .into_iter()
        .find(|held| held.id == id)
        .unwrap_or_else(|| panic!("{id} is held"))
}

/// Every word the links hold as the other side's.
fn held_words() -> String {
    on(|engine| {
        let mut statement = engine
            .db
            .prepare("SELECT COALESCE(theirs, '') FROM plan_links")?;
        let words = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>();
        words.map(|rows| rows.join("\n"))
    })
    .expect("the links read")
}

fn edit_entry(id: &str, ago: i64, edit: impl FnOnce(&mut WeekPlanDraft)) {
    let held = entry(id);
    let first = held.day.clone().expect("a dated entry");
    let mut draft = WeekPlanDraft {
        week: first.clone(),
        day: Some(first),
        sport: "Ride".to_owned(),
        text: held.text,
        starts_at: held.starts_at,
        ..WeekPlanDraft::default()
    };
    edit(&mut draft);
    change(
        WeekPlanCommand::Edit {
            id: id.to_owned(),
            draft,
            clear: Vec::new(),
        },
        ago,
    );
}

fn say(id: &str, words: &str, ago: i64) {
    edit_entry(id, ago, |draft| draft.text = words.to_owned());
}

fn retime(id: &str, time: &str, ago: i64) {
    edit_entry(id, ago, |draft| draft.starts_at = Some(time.to_owned()));
}

fn move_on(id: &str, days: i32, ago: i64) {
    change(
        WeekPlanCommand::Move {
            id: id.to_owned(),
            days,
            with_later: false,
        },
        ago,
    );
}

fn remove(id: &str, ago: i64) {
    change(WeekPlanCommand::Remove { id: id.to_owned() }, ago);
}

fn pair(id: &str, activity: &str, ago: i64) {
    change(
        WeekPlanCommand::Assign {
            activity_id: activity.to_owned(),
            owner: FfiPlanOwner::Athlete,
            entry: id.to_owned(),
        },
        ago,
    );
}

fn writes(calendar: &Calendar) -> usize {
    calendar
        .asked()
        .iter()
        .filter(|asked| WRITES.contains(asked))
        .count()
}

fn pass_on(phone: &Phone, calendar: &Calendar) -> Ended {
    phone.open();
    run(calendar, Cause::SendNow)
}

/// Both phones sync in `order`, and again until a whole round writes nothing.
/// Four rounds are the most allowed.
fn settle(order: [&Phone; 2], calendar: &Calendar) {
    for round in 1..=4 {
        let before = writes(calendar);
        for phone in order {
            let ended = pass_on(phone, calendar);
            assert_eq!(ended, Ended::Done, "round {round}");
        }
        if writes(calendar) == before {
            return;
        }
    }
    panic!("a fourth round still wrote: {:?}", calendar.asked());
}

fn field(event: &FakeEvent, key: &str) -> String {
    event
        .fields
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn event_of_line(calendar: &Calendar, line: &str) -> Option<FakeEvent> {
    let external = plan_links::external_id_of(line);
    calendar
        .events()
        .into_iter()
        .find(|event| event.external_id.as_deref() == Some(external.as_str()))
}

/// The ground both stories start from: the first phone's five entries, sent,
/// and a coach's event that the first phone holds a waiting change to. The
/// second phone is restored from the backup taken then, with the exchange on.
struct Ground {
    _dir: tempfile::TempDir,
    first: Phone,
    second: Phone,
    calendar: Calendar,
    lines: Vec<String>,
    coach: String,
}

fn coach_fields(words: &str) -> Fields {
    [
        (connector::CATEGORY, json!("WORKOUT")),
        (connector::TYPE, json!("Ride")),
        (connector::NAME, json!("Tempo")),
        (connector::DESCRIPTION, json!(words)),
        (
            connector::START,
            json!(format!("{}T06:00:00", day(7))),
        ),
    ]
    .into_iter()
    .map(|(key, value)| (key.to_owned(), value))
    .collect()
}

fn ground(entries: usize) -> Ground {
    let dir = tempfile::TempDir::new().expect("a directory");
    let (first, second) = phones(&dir);
    let calendar = Calendar::new(ACCOUNT);

    first.signed_in();
    on(|engine| {
        plan_links::set_exchange(
            &engine.db,
            Some(&plan_links::Exchange {
                account: ACCOUNT.to_owned(),
                leaving: false,
            }),
        )
        .expect("the switch stores")
    });
    let lines = plan(
        (0..entries)
            .map(|i| session(&day(2 + i as i64), &format!("Session {i}")))
            .collect(),
        now() - 3_600,
    );
    let coach = calendar
        .server
        .lock()
        .expect("the calendar is free")
        .calendar
        .made_there(&day(7), coach_fields("Coach words"));
    assert_eq!(run(&calendar, Cause::SendNow), Ended::Done);

    // The change to the coach's event waits: it is asked, and not yet sent.
    change(
        WeekPlanCommand::StandIn {
            event_id: coach.clone(),
            change: StandInChange {
                name: Some("My tempo".to_owned()),
                ..StandInChange::default()
            },
            restore: Vec::new(),
        },
        3_000,
    );
    let record = on(|engine| {
        crate::persistence::record_backup::collect_record_payload(&engine.db)
            .map(|payload| serde_json::to_string(&payload).expect("the record serialises"))
    })
    .expect("the record is written");
    // The first phone changes its mind before it syncs again.
    change(WeekPlanCommand::UseOriginal { event_id: coach.clone() }, 2_900);

    second.signed_in();
    on(|engine| {
        engine
            .restore_record_json(&record)
            .expect("the record restores");
    });
    on(|engine| {
        plan_links::turn_on(
            &engine.db,
            &ExchangeTurnOn {
                lines: Vec::new(),
                pairings: false,
            },
            now(),
        )
    })
    .expect("the exchange turns on");
    assert_eq!(entries_count(), entries, "the restore holds every entry");

    Ground {
        _dir: dir,
        first,
        second,
        calendar,
        lines,
        coach,
    }
}

fn entries_count() -> usize {
    entries().len()
}

/// The coach has moved on since the backup.
fn coach_edits(ground: &Ground) -> FakeEvent {
    let mut server = ground.calendar.server.lock().expect("the calendar is free");
    server
        .calendar
        .edit_there(&ground.coach, connector::DESCRIPTION, json!("Coach words, newer"));
    server
        .calendar
        .event(&ground.coach)
        .cloned()
        .expect("the coach's event")
}

/// The phones and the calendar agree, one event for each entry the first
/// phone still holds, and none for one removed.
fn assert_one_plan(ground: &Ground, removed: &[&str], case: &str) {
    ground.first.open();
    let first = entries();
    ground.second.open();
    let second = entries();
    for held in &first {
        let other = second
            .iter()
            .find(|other| other.id == held.id)
            .unwrap_or_else(|| panic!("{case}: {} is on both phones", held.id));
        assert_eq!(held, other, "{case}: {} is the same on both phones", held.id);
        let event = event_of_line(&ground.calendar, &held.id)
            .unwrap_or_else(|| panic!("{case}: {} has an event", held.id));
        assert_eq!(
            field(&event, connector::START).get(..10),
            held.day.as_deref(),
            "{case}: {} is on its day there",
            held.id
        );
        assert_eq!(
            field(&event, connector::NAME),
            held.text,
            "{case}: {} says the same there",
            held.id
        );
        if let Some(time) = &held.starts_at {
            assert_eq!(
                field(&event, connector::START).get(11..16),
                Some(time.as_str()),
                "{case}: {} starts at the same time there",
                held.id
            );
        }
    }
    let mut externals: Vec<Option<String>> = ground
        .calendar
        .events()
        .into_iter()
        .filter_map(|event| event.external_id.map(Some))
        .collect();
    let all = externals.len();
    externals.sort();
    externals.dedup();
    assert_eq!(externals.len(), all, "{case}: no event twice");
    assert_eq!(all, first.len(), "{case}: one event for each entry");
    for line in removed {
        assert!(
            event_of_line(&ground.calendar, line).is_none(),
            "{case}: {line} is not sent again"
        );
    }
}

fn link_of(line: &str) -> Option<String> {
    stored_links()
        .into_iter()
        .find(|link| link.subject == line)
        .map(|link| link.state)
}

fn story(a_first: bool, case: &str) {
    let ground = ground(5);
    let [deleted, worded, moved, paired, still] = [
        ground.lines[0].as_str(),
        ground.lines[1].as_str(),
        ground.lines[2].as_str(),
        ground.lines[3].as_str(),
        ground.lines[4].as_str(),
    ];
    let coach_before = coach_edits(&ground);
    let moved_to = day(5);
    let still_before = event_of_line(&ground.calendar, still).expect("the last entry is there");

    // The second phone is offline while the first changes the plan.
    ground.first.open();
    remove(deleted, 600);
    say(worded, "First phone's words", 600);
    move_on(moved, 1, 600);
    pair(paired, "ride-paired", 600);
    ground.second.open();
    say(worded, "Second phone's words", 300);
    retime(moved, "07:30", 300);

    let order = if a_first {
        [&ground.first, &ground.second]
    } else {
        [&ground.second, &ground.first]
    };
    settle(order, &ground.calendar);

    assert_one_plan(&ground, &[deleted], case);

    // The move and the time both stand.
    let held = entry(moved);
    assert_eq!(held.day.as_deref(), Some(moved_to.as_str()), "{case}: the move");
    assert_eq!(held.starts_at.as_deref(), Some("07:30"), "{case}: the time");

    // Neither set of words is lost.
    ground.first.open();
    let first_says = entry(worded).text;
    let first_holds = held_words();
    ground.second.open();
    let second_says = entry(worded).text;
    let second_holds = held_words();
    for words in ["First phone's words", "Second phone's words"] {
        let kept = [&first_says, &second_says, &first_holds, &second_holds]
            .iter()
            .any(|place| place.contains(words));
        assert!(kept, "{case}: {words:?} is in an entry or in Changed on both");
    }

    // The deleted entry reads removed there, and was not sent again.
    assert_eq!(
        link_of(deleted).as_deref(),
        Some("removed_there"),
        "{case}: Removed on intervals.icu"
    );
    assert_eq!(entry(deleted).id, deleted, "{case}: the entry stays here");

    // The entry paired on the first phone, and the one nobody touched, are as sent.
    let still_after = event_of_line(&ground.calendar, still).expect("the last entry is there");
    assert_eq!(still_before, still_after, "{case}: an untouched entry is not written");

    // The coach's event has had no write.
    let coach_after = ground
        .calendar
        .events()
        .into_iter()
        .find(|event| event.id == ground.coach)
        .expect("the coach's event is there");
    assert_eq!(coach_before, coach_after, "{case}: the coach's event is not written");
}

#[test]
fn two_phones_one_restored_from_an_older_backup_end_on_one_plan_whichever_syncs_first() {
    let _serial = crate::test_globals::serial_global_state();
    story(true, "first phone first");
    story(false, "second phone first");
}

#[test]
fn six_events_gone_there_raise_one_question_on_the_other_phone_and_remove_nothing() {
    let _serial = crate::test_globals::serial_global_state();
    let ground = ground(8);
    // The second phone reads every event once, so each link is confirmed.
    assert_eq!(pass_on(&ground.second, &ground.calendar), Ended::Done);

    ground.first.open();
    for line in &ground.lines[..6] {
        remove(line, 600);
    }
    assert_eq!(pass_on(&ground.first, &ground.calendar), Ended::Done);
    let events_left = ground.calendar.events().len();

    let before = ground.calendar.asked().len();
    assert_eq!(pass_on(&ground.second, &ground.calendar), Ended::Done);
    assert!(
        ground.calendar.asked()[before..]
            .iter()
            .all(|asked| !WRITES.contains(asked)),
        "the second phone writes nothing"
    );
    assert_eq!(entries_count(), 8, "the second phone removes nothing by itself");
    assert_eq!(ground.calendar.events().len(), events_left);
    let question = on(|engine| {
        crate::persistence::settings::setting_from(
            &engine.db,
            settings_keys::PLAN_EXCHANGE_QUESTION,
        )
    })
    .expect("the question reads");
    let asked: Vec<String> = serde_json::from_str(&question.expect("one question is asked"))
        .expect("the question is a list");
    assert_eq!(asked.len(), 6, "{asked:?}");
    for link in stored_links().iter().filter(|link| !link.subject.starts_with("event:")) {
        assert_ne!(link.state, "removed_there", "{}: none is applied", link.subject);
    }
}

/// A small seeded generator, so a failing draw can be run again.
struct Draw(u64);

impl Draw {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn any_draw_of_changes_order_and_kill_points_loses_no_words_doubles_no_event_and_settles() {
    let _serial = crate::test_globals::serial_global_state();
    for seed in 1..=12u64 {
        let mut draw = Draw(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let case = format!("seed {seed}");
        let ground = ground(6);
        let coach_before = coach_edits(&ground);
        let lines = ground.lines.clone();
        let mut removed: Vec<&str> = Vec::new();
        let mut worded: Vec<&str> = Vec::new();

        // What each phone does to each entry: nothing, words, a move or a time,
        // and the first phone may delete. The second leaves a deleted entry alone.
        let mut firsts = Vec::new();
        for line in &lines {
            firsts.push((line.as_str(), draw.below(5)));
        }
        ground.first.open();
        for (line, what) in &firsts {
            match *what {
                1 => say(line, &format!("First {seed} {line}"), 600),
                2 => move_on(line, 1, 600),
                3 => {
                    remove(line, 600);
                    removed.push(*line);
                }
                _ => {}
            }
        }
        ground.second.open();
        for (line, what) in &firsts {
            if removed.contains(line) {
                continue;
            }
            match draw.below(4) {
                1 => {
                    say(line, &format!("Second {seed} {line}"), 300);
                    if *what == 1 {
                        worded.push(*line);
                    }
                }
                2 => retime(line, "07:30", 300),
                _ => {}
            }
        }

        if draw.below(2) == 0 {
            // Killed part way, on the first request that writes, landing or not.
            let method = WRITES[draw.below(WRITES.len())];
            ground.calendar.fault(method, 1, draw.below(2) == 0, Lost::NoSignal);
        }
        let order = if draw.below(2) == 0 {
            [&ground.first, &ground.second]
        } else {
            [&ground.second, &ground.first]
        };
        // A pass that is killed ends stopped, and the next one goes on.
        for phone in order {
            let ended = pass_on(phone, &ground.calendar);
            assert!(
                matches!(ended, Ended::Done | Ended::Stopped(_)),
                "{case}: {ended:?}"
            );
        }
        settle(order, &ground.calendar);

        assert_one_plan(&ground, &removed, &case);
        for line in &worded {
            ground.first.open();
            let first = format!("{} {}", entry(line).text, held_words());
            ground.second.open();
            let second = format!("{} {}", entry(line).text, held_words());
            for words in [format!("First {seed} {line}"), format!("Second {seed} {line}")] {
                assert!(
                    first.contains(&words) || second.contains(&words),
                    "{case}: {words:?} is not lost"
                );
            }
        }
        let coach_after = ground
            .calendar
            .events()
            .into_iter()
            .find(|event| event.id == ground.coach)
            .expect("the coach's event is there");
        assert_eq!(coach_before, coach_after, "{case}: the coach's event is not written");
    }
}
