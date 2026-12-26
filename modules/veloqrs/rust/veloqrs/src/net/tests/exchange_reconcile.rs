//! Scenario: the plan exchange keeps an athlete's entries and an intervals.icu
//! calendar in step, and every pass works out again what is still owed.
//!
//! Expected behaviour: each row of the exchange's tables answers as it reads,
//! a send read back owes nothing more, the words either side wrote survive a
//! pass, and the first pass after a restore touches no event made elsewhere.

use super::*;
use crate::net::fake_calendar::{FakeCalendar, FakeEvent, Reply};
use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::plan_pairs::FfiPairOrigin;
use serde_json::json;

const ACCOUNT: &str = "athlete-1";
const TODAY: &str = "2026-06-15";
const PAST: &str = "2026-06-10";
const AHEAD: &str = "2026-06-20";
const FIRST: &str = "2026-01-01";
const LAST: &str = "2026-12-31";
const NOW: i64 = 1_000_000;
/// Old enough that a deletion's Undo has gone.
const ASKED: i64 = NOW - 100;

fn fields(pairs: &[(&str, Value)]) -> Fields {
    pairs
        .iter()
        .map(|(key, value)| ((*key).to_owned(), value.clone()))
        .collect()
}

/// Timed steps beside a distance, so the server answers the distance as 0.
fn plan(words: &str) -> Fields {
    fields(&[
        ("words", json!(words)),
        ("distance", json!(5000)),
        ("steps", json!("10m")),
        ("target", json!("Z2")),
    ])
}

fn link(subject: &str, state: LinkState) -> PlanLink {
    PlanLink {
        connector: INTERVALS.to_owned(),
        account_ref: ACCOUNT.to_owned(),
        subject: subject.to_owned(),
        remote_id: None,
        external_id: None,
        made_here: true,
        state,
        agreed_local: None,
        agreed_remote: None,
        theirs: None,
        last_body: None,
        asked_at: None,
        reason: None,
        updated_at: 0,
    }
}

fn paired(entry: &str) -> PlanPair {
    PlanPair {
        activity_id: "ride-1".to_owned(),
        owner: Some(FfiPlanOwner::Athlete),
        entry: Some(entry.to_owned()),
        origin: FfiPairOrigin::Recording,
        decided_at: 0.0,
    }
}

/// A seeded generator, so a failing seed replays.
struct Rng(u64);

impl Rng {
    fn draw(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn below(&mut self, n: usize) -> usize {
        (self.draw() % n as u64) as usize
    }

    fn chance(&mut self, one_in: usize) -> bool {
        self.below(one_in) == 0
    }
}

/// The athlete's side, the links and the fake calendar, as one pass reads them.
struct Fx {
    cal: FakeCalendar,
    entries: Vec<Entry>,
    links: Vec<PlanLink>,
    stand_ins: Vec<StandIn>,
    pairs: Vec<PlanPair>,
    switch: Switch,
}

impl Fx {
    fn new() -> Self {
        Self {
            cal: FakeCalendar::new(),
            entries: Vec::new(),
            links: Vec::new(),
            stand_ins: Vec::new(),
            pairs: Vec::new(),
            switch: Switch {
                exchange: Some(Exchange {
                    account: ACCOUNT.to_owned(),
                    leaving: false,
                }),
                paused: false,
                may_write: true,
            },
        }
    }

    fn add(&mut self, id: &str, day: Option<&str>, fields: Fields) {
        self.entries.push(Entry {
            id: id.to_owned(),
            day: day.map(str::to_owned),
            fields,
            ..Entry::default()
        });
    }

    fn e(&mut self, id: &str) -> &mut Entry {
        self.entries
            .iter_mut()
            .find(|entry| entry.id == id)
            .expect("the entry is held")
    }

    fn l(&mut self, subject: &str) -> &mut PlanLink {
        self.links
            .iter_mut()
            .find(|row| row.subject == subject)
            .expect("the link is held")
    }

    fn say(&mut self, id: &str, words: &str) {
        self.e(id).fields.insert("words".to_owned(), json!(words));
    }

    /// An entry chosen to go and never sent.
    fn owed(&mut self, id: &str, day: &str, fields: Fields) {
        self.add(id, Some(day), fields);
        let mut row = link(id, LinkState::Owed);
        row.asked_at = Some(ASKED);
        self.links.push(row);
    }

    /// An entry sent, read back and agreed. Returns its event's id.
    fn linked(&mut self, id: &str, day: &str, fields: Fields) -> String {
        self.add(id, Some(day), fields.clone());
        let Reply::Made(event) = self.cal.create(&external_id_of(id), Some(day), &fields) else {
            panic!("the calendar made the event");
        };
        let mut row = link(id, LinkState::Linked);
        row.remote_id = Some(event.clone());
        row.external_id = Some(external_id_of(id));
        row.agreed_local = text(&fields);
        row.agreed_remote = text(&self.cal.event(&event).expect("made").fields);
        self.links.push(row);
        event
    }

    /// An event made elsewhere, with the athlete's pending change to it.
    fn foreign(&mut self) -> String {
        let event = self.cal.made_there(
            AHEAD,
            fields(&[
                ("name", json!("Tempo")),
                ("words", json!("original")),
                ("target", json!("Z3")),
            ]),
        );
        let mut row = link(&format!("{EVENT_PREFIX}{event}"), LinkState::Linked);
        row.remote_id = Some(event.clone());
        row.made_here = false;
        self.links.push(row);
        self.stand_ins.push(StandIn {
            event_id: event.clone(),
            changes: fields(&[("name", json!("Mine"))]),
            base: fields(&[("name", json!("Tempo"))]),
            ..StandIn::default()
        });
        event
    }

    fn ask(&mut self, subject: &str) {
        self.l(subject).asked_at = Some(ASKED);
    }

    fn ids(&self) -> Vec<String> {
        self.links
            .iter()
            .filter_map(|row| row.remote_id.clone())
            .collect()
    }

    fn answer(&self) -> Answer {
        self.answer_with(|_| {})
    }

    fn answer_with(&self, edit: impl FnOnce(&mut Remote)) -> Answer {
        let mut remote = self.cal.remote(FIRST, LAST, &self.ids());
        edit(&mut remote);
        let today = Today {
            day: TODAY.to_owned(),
            now: NOW,
        };
        reconcile(
            &self.entries,
            &self.stand_ins,
            &self.pairs,
            &self.links,
            &remote,
            &today,
            ACCOUNT,
            &self.switch,
        )
    }
}

fn upsert(links: &mut Vec<PlanLink>, row: PlanLink) {
    match links.iter_mut().find(|held| held.subject == row.subject) {
        Some(held) => *held = row,
        None => links.push(row),
    }
}

/// Write what a pass answered, as the engine does once its requests are made.
fn apply(fx: &mut Fx, answer: &Answer, replies: &[Reply]) {
    for (action, reply) in answer.actions.iter().zip(replies) {
        match action {
            Action::Create { link, .. } => {
                let mut row = link.clone();
                if let Reply::Made(id) = reply {
                    row.remote_id = Some(id.clone());
                }
                upsert(&mut fx.links, row);
            }
            Action::Patch { link, .. } | Action::Hold { link, .. } => {
                upsert(&mut fx.links, link.clone());
            }
            Action::Pull {
                subject,
                fields,
                link,
            } => {
                if let Some(entry) = fx.entries.iter_mut().find(|entry| &entry.id == subject) {
                    entry.fields.extend(fields.clone());
                }
                upsert(&mut fx.links, link.clone());
            }
            Action::Delete { .. } => {}
            Action::DropStandIn { event_id, subject } => {
                fx.stand_ins
                    .retain(|stand_in| &stand_in.event_id != event_id);
                fx.links.retain(|row| &row.subject != subject);
            }
            Action::MarkGone { subject, .. } => fx.links.retain(|row| &row.subject != subject),
        }
    }
    for row in &answer.links {
        upsert(&mut fx.links, row.clone());
    }
    for subject in &answer.dropped {
        fx.links.retain(|row| &row.subject != subject);
    }
}

/// One pass: answered, carried out on the calendar and written.
fn pass(fx: &mut Fx) -> Answer {
    let answer = fx.answer();
    let replies = fx.cal.carry_out(&answer.actions);
    apply(fx, &answer, &replies);
    answer
}

fn expect(name: &str, holds: bool, answer: &Answer) {
    assert!(holds, "{name}: {answer:#?}");
}

fn creates(a: &Answer) -> usize {
    a.actions
        .iter()
        .filter(|action| matches!(action, Action::Create { .. }))
        .count()
}

fn patches(a: &Answer) -> usize {
    a.actions
        .iter()
        .filter(|action| matches!(action, Action::Patch { .. }))
        .count()
}

fn deletes(a: &Answer) -> usize {
    a.actions
        .iter()
        .filter(|action| matches!(action, Action::Delete { .. }))
        .count()
}

fn pulls(a: &Answer) -> usize {
    a.actions
        .iter()
        .filter(|action| matches!(action, Action::Pull { .. }))
        .count()
}

fn holds(a: &Answer) -> usize {
    a.actions
        .iter()
        .filter(|action| matches!(action, Action::Hold { .. }))
        .count()
}

fn stays(a: &Answer, subject: &str, why: Stay) -> bool {
    a.stays.contains(&(subject.to_owned(), why))
}

fn patch_keys(a: &Answer) -> Vec<String> {
    a.actions
        .iter()
        .find_map(|action| match action {
            Action::Patch { fields, .. } => Some(fields.keys().cloned().collect()),
            _ => None,
        })
        .unwrap_or_default()
}

fn pull_keys(a: &Answer) -> Vec<String> {
    a.actions
        .iter()
        .find_map(|action| match action {
            Action::Pull { fields, .. } => Some(fields.keys().cloned().collect()),
            _ => None,
        })
        .unwrap_or_default()
}

/// The row a pass writes for a subject: its last action's, else its own.
fn row<'a>(a: &'a Answer, subject: &str) -> Option<&'a PlanLink> {
    a.actions
        .iter()
        .rev()
        .find_map(|action| match action {
            Action::Create {
                subject: s, link, ..
            }
            | Action::Patch {
                subject: s, link, ..
            }
            | Action::Pull {
                subject: s, link, ..
            }
            | Action::Hold { subject: s, link }
                if s == subject =>
            {
                Some(link)
            }
            _ => None,
        })
        .or_else(|| a.links.iter().rev().find(|row| row.subject == subject))
}

fn state_of(a: &Answer, subject: &str) -> Option<LinkState> {
    row(a, subject).map(|row| row.state)
}

fn field_of(raw: Option<&str>, key: &str) -> Value {
    value(&parse(raw), key).clone()
}

// Before anything

fn switch_off(name: &str) {
    let mut fx = Fx::new();
    fx.owed("a", AHEAD, plan("x"));
    fx.switch.exchange = None;
    let a = fx.answer();
    expect(name, a.is_empty() && a.stays.is_empty(), &a);
}

fn demo_restore_or_opening(name: &str) {
    let mut fx = Fx::new();
    fx.owed("a", AHEAD, plan("x"));
    fx.switch.paused = true;
    let a = fx.answer();
    expect(name, a.is_empty() && a.stays.is_empty(), &a);
}

fn other_account(name: &str) {
    let mut fx = Fx::new();
    fx.owed("a", AHEAD, plan("x"));
    fx.l("a").account_ref = "someone-else".to_owned();
    let a = fx.answer();
    expect(name, a.actions.is_empty() && a.links.is_empty(), &a);
}

fn writing_not_held(name: &str) {
    let mut fx = Fx::new();
    fx.owed("a", AHEAD, plan("x"));
    fx.switch.may_write = false;
    let a = fx.answer();
    expect(name, a.permission_needed && a.actions.is_empty(), &a);
}

fn day_past_twenty(name: &str) {
    let mut fx = Fx::new();
    for i in 0..25 {
        fx.owed(&format!("l{i:02}"), AHEAD, plan("x"));
    }
    let a = fx.answer();
    let refused = a
        .links
        .iter()
        .filter(|row| {
            row.state == LinkState::Refused && row.reason.as_deref() == Some(reason::DAY_FULL)
        })
        .count();
    expect(name, creates(&a) == DAY_LIMIT && refused == 5, &a);
}

fn day_already_holds_twenty(name: &str) {
    let mut fx = Fx::new();
    for _ in 0..DAY_LIMIT {
        fx.cal.made_there(AHEAD, plan("theirs"));
    }
    fx.owed("a", AHEAD, plan("x"));
    let a = fx.answer();
    expect(
        name,
        creates(&a) == 0 && state_of(&a, "a") == Some(LinkState::Refused),
        &a,
    );
}

fn external_id_twice(name: &str) {
    let mut fx = Fx::new();
    fx.owed("a", AHEAD, plan("x"));
    fx.owed("b", AHEAD, plan("y"));
    fx.l("a").external_id = Some("veloq:same".to_owned());
    fx.l("b").external_id = Some("veloq:same".to_owned());
    let a = fx.answer();
    let refused = a
        .links
        .iter()
        .filter(|row| row.reason.as_deref() == Some(reason::EXTERNAL_ID_TWICE))
        .count();
    expect(name, creates(&a) == 1 && refused == 1, &a);
}

// An entry with no agreed event

fn owed_asked_none_there(name: &str) {
    for day in [AHEAD, PAST] {
        let mut fx = Fx::new();
        fx.owed("a", day, plan("x"));
        let a = fx.answer();
        let sent = state_of(&a, "a") == Some(LinkState::Unconfirmed);
        expect(name, creates(&a) == 1 && sent, &a);
    }
}

fn no_link_stays(name: &str) {
    let mut fx = Fx::new();
    fx.add("a", Some(AHEAD), plan("x"));
    fx.add("b", Some(PAST), plan("y"));
    let a = fx.answer();
    let said = stays(&a, "a", Stay::NotChosen) && stays(&a, "b", Stay::NotChosen);
    expect(name, a.actions.is_empty() && a.links.is_empty() && said, &a);
}

fn owed_from_restore_not_asked(name: &str) {
    let mut fx = Fx::new();
    fx.owed("a", AHEAD, plan("x"));
    fx.l("a").asked_at = None;
    let a = fx.answer();
    expect(
        name,
        a.actions.is_empty() && stays(&a, "a", Stay::WaitsForTick),
        &a,
    );
}

fn any_day_target_or_away(name: &str) {
    for why in [Stay::AnyDay, Stay::Target, Stay::StillAway] {
        let mut fx = Fx::new();
        fx.owed("a", AHEAD, plan("x"));
        fx.e("a").cannot = Some(why);
        let a = fx.answer();
        expect(name, a.actions.is_empty() && stays(&a, "a", why), &a);
    }
}

fn only_in_veloq_none_there(name: &str) {
    let mut fx = Fx::new();
    fx.owed("a", AHEAD, plan("x"));
    fx.e("a").only_in_veloq = true;
    let a = fx.answer();
    expect(
        name,
        a.actions.is_empty() && stays(&a, "a", Stay::OnlyInVeloq),
        &a,
    );
}

fn external_id_found_joins(name: &str) {
    let mut fx = Fx::new();
    fx.add("a", Some(AHEAD), plan("x"));
    let event = fx.cal.create(&external_id_of("a"), Some(AHEAD), &plan("x"));
    let a = fx.answer();
    let joined = row(&a, "a").is_some_and(|row| {
        row.state == LinkState::Linked
            && row.remote_id.is_some()
            && row.made_here
            && matches!(event, Reply::Made(_))
    });
    expect(name, a.actions.is_empty() && joined, &a);
}

fn unconfirmed_equal_found(name: &str) {
    let mut fx = Fx::new();
    fx.owed("a", AHEAD, plan("x"));
    pass(&mut fx);
    let a = fx.answer();
    let row = row(&a, "a").expect("the read back is written");
    let ours = fx.entries[0].fields.get("distance") == Some(&json!(5000));
    let theirs = field_of(row.agreed_remote.as_deref(), "distance") == json!(0);
    let agreed = row.state == LinkState::Linked && row.asked_at.is_none();
    expect(name, a.actions.is_empty() && ours && theirs && agreed, &a);
}

fn unconfirmed_restored_different(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Unconfirmed;
    fx.cal.edit_there(&event, "words", json!("theirs"));
    let a = fx.answer();
    let only_pulled = pulls(&a) == 1 && creates(&a) + patches(&a) + deletes(&a) == 0;
    expect(name, only_pulled, &a);
}

fn unconfirmed_restored_changed_here_not_asked(name: &str) {
    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Unconfirmed;
    fx.say("a", "mine");
    let a = fx.answer();
    expect(
        name,
        creates(&a) + patches(&a) == 0 && stays(&a, "a", Stay::WaitsForTick),
        &a,
    );
}

fn unconfirmed_never_landed(name: &str) {
    let mut fx = Fx::new();
    fx.owed("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Unconfirmed;
    let a = fx.answer();
    expect(name, creates(&a) == 1, &a);
}

fn unconfirmed_restored_gone(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Unconfirmed;
    fx.cal.delete_there(&event);
    let a = fx.answer();
    let kept = state_of(&a, "a") == Some(LinkState::RemovedThere);
    expect(
        name,
        a.actions.is_empty() && kept && stays(&a, "a", Stay::NoLongerThere),
        &a,
    );
}

fn unconfirmed_unreadable(name: &str) {
    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Unconfirmed;
    fx.l("a").remote_id = Some("unread".to_owned());
    let a = fx.answer();
    expect(name, a.is_empty() && a.stays.is_empty(), &a);
}

// A linked entry

fn same_same(name: &str) {
    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    let a = fx.answer();
    expect(name, a.is_empty() && a.stays.is_empty(), &a);
}

fn changed_asked_same_sends_whatever_the_day(name: &str) {
    for day in [AHEAD, PAST] {
        let mut fx = Fx::new();
        fx.linked("a", day, plan("x"));
        fx.say("a", "edited offline");
        fx.ask("a");
        let a = fx.answer();
        expect(name, patches(&a) == 1 && patch_keys(&a) == ["words"], &a);
    }
}

fn changed_then_recorded_offline_sends(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", PAST, plan("x"));
    fx.say("a", "edited then recorded");
    fx.ask("a");
    fx.pairs.push(paired("a"));
    let a = fx.answer();
    expect(name, patches(&a) == 1 && patch_keys(&a) == ["words"], &a);
    fx.pairs.clear();
    fx.cal.set_paired(&event, true);
    let a = fx.answer();
    expect(name, patches(&a) == 1 && patch_keys(&a) == ["words"], &a);
}

fn changed_not_asked_waits(name: &str) {
    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    fx.say("a", "edited while off");
    let a = fx.answer();
    expect(
        name,
        a.actions.is_empty() && stays(&a, "a", Stay::WaitsForTick),
        &a,
    );
}

fn there_changed_free_is_pulled(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.cal.edit_there(&event, "words", json!("theirs"));
    let a = fx.answer();
    expect(name, pulls(&a) == 1 && pull_keys(&a) == ["words"], &a);
}

fn there_changed_past_or_paired_is_not_written(name: &str) {
    for variant in 0..3 {
        let mut fx = Fx::new();
        let day = if variant == 0 { PAST } else { AHEAD };
        let event = fx.linked("a", day, plan("x"));
        match variant {
            1 => fx.pairs.push(paired("a")),
            2 => fx.cal.set_paired(&event, true),
            _ => {}
        }
        fx.cal.edit_there(&event, "words", json!("theirs"));
        let a = fx.answer();
        expect(
            name,
            a.actions.is_empty() && stays(&a, "a", Stay::ChangedThere),
            &a,
        );
    }
}

fn changed_asked_there_other_fields(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.say("a", "mine");
    fx.ask("a");
    fx.cal.edit_there(&event, "target", json!("Z5"));
    let a = fx.answer();
    let both = pulls(&a) == 1 && pull_keys(&a) == ["target"] && patch_keys(&a) == ["words"];
    expect(name, both && holds(&a) == 0, &a);
}

fn changed_asked_there_same_field(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.say("a", "mine");
    fx.ask("a");
    fx.cal.edit_there(&event, "words", json!("theirs"));
    let a = fx.answer();
    let hold_first = matches!(a.actions.first(), Some(Action::Hold { .. }))
        && matches!(a.actions.last(), Some(Action::Patch { .. }));
    let kept = row(&a, "a").is_some_and(|row| {
        field_of(row.theirs.as_deref(), "words") == json!("theirs")
            && row.state == LinkState::Unconfirmed
    });
    let held = a.actions.iter().find_map(|action| match action {
        Action::Hold { link, .. } => Some(link.state),
        _ => None,
    });
    expect(
        name,
        hold_first && kept && held == Some(LinkState::KeptBoth),
        &a,
    );
}

fn both_changed_to_the_same_value(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.say("a", "same");
    fx.ask("a");
    fx.cal.edit_there(&event, "words", json!("same"));
    let a = fx.answer();
    let agreed = row(&a, "a").is_some_and(|row| {
        field_of(row.agreed_local.as_deref(), "words") == json!("same")
            && field_of(row.agreed_remote.as_deref(), "words") == json!("same")
    });
    expect(name, a.actions.is_empty() && agreed, &a);
}

fn lost_or_worked_out_field(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.cal.edit_there(&event, "target", json!("Z5"));
    fx.e("a").lost.insert("target".to_owned());
    let a = fx.answer();
    expect(name, a.actions.is_empty(), &a);

    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.cal.edit_there(&event, "target", json!("Z5"));
    let a = fx.answer_with(|remote| {
        remote.events[0].worked_out.insert("target".to_owned());
    });
    expect(name, a.actions.is_empty(), &a);

    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    fx.e("a").lost.insert("target".to_owned());
    fx.e("a").fields.insert("target".to_owned(), json!("Z6"));
    fx.ask("a");
    let a = fx.answer();
    expect(name, patches(&a) == 0, &a);
}

fn steps_equal_to_read_back(name: &str) {
    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    let a = fx.answer();
    expect(name, pulls(&a) + patches(&a) == 0, &a);
}

fn words_that_cannot_be_divided(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.cal.edit_there(&event, "words", json!("theirs"));
    let a = fx.answer_with(|remote| {
        remote.events[0].whole.insert("words".to_owned());
    });
    let held = row(&a, "a").is_some_and(|row| {
        row.state == LinkState::KeptBoth
            && field_of(row.theirs.as_deref(), "words") == json!("theirs")
    });
    expect(name, pulls(&a) == 0 && holds(&a) == 1 && held, &a);
}

fn kept_both_changed_again(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::KeptBoth;
    fx.l("a").theirs = text(&fields(&[("words", json!("held"))]));
    fx.cal.edit_there(&event, "words", json!("again"));
    let a = fx.answer();
    let kept =
        row(&a, "a").is_some_and(|row| field_of(row.theirs.as_deref(), "words") == json!("held"));
    expect(name, pulls(&a) == 1 && kept, &a);
}

fn moved_to_any_day(name: &str) {
    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    fx.e("a").day = None;
    fx.e("a").cannot = Some(Stay::AnyDay);
    fx.ask("a");
    let a = fx.answer();
    expect(
        name,
        a.actions.is_empty() && stays(&a, "a", Stay::LeaveOrRemove),
        &a,
    );
}

// Removing

fn deleted_same_is_removed_after_undo(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Removing;
    fx.ask("a");
    fx.entries.clear();
    let a = fx.answer();
    let by_id = a
        .actions
        .iter()
        .any(|action| matches!(action, Action::Delete { remote_id, .. } if *remote_id == event));
    expect(name, deletes(&a) == 1 && by_id, &a);
    fx.l("a").asked_at = Some(NOW - 3);
    let a = fx.answer();
    expect(name, a.actions.is_empty(), &a);
}

fn deleted_changed_since_agreed(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Removing;
    fx.ask("a");
    fx.entries.clear();
    fx.cal.edit_there(&event, "words", json!("theirs"));
    let a = fx.answer();
    let dropped = a.dropped == ["a"] && stays(&a, "a", Stay::KeptTheirs);
    expect(name, deletes(&a) == 0 && dropped, &a);
}

fn deleted_owed_never_sent(name: &str) {
    let mut fx = Fx::new();
    fx.owed("a", AHEAD, plan("x"));
    fx.entries.clear();
    let a = fx.answer();
    expect(name, a.actions.is_empty() && a.dropped == ["a"], &a);
}

fn deleted_unconfirmed_found_equal(name: &str) {
    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Unconfirmed;
    fx.ask("a");
    fx.entries.clear();
    let a = fx.answer();
    expect(name, deletes(&a) == 1, &a);
}

fn deleted_unconfirmed_not_read(name: &str) {
    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Unconfirmed;
    fx.l("a").remote_id = Some("unread".to_owned());
    fx.ask("a");
    fx.entries.clear();
    let a = fx.answer();
    expect(name, a.is_empty(), &a);
}

fn deleted_exchange_off(name: &str) {
    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    fx.entries.clear();
    let a = fx.answer();
    expect(name, a.is_empty(), &a);
    fx.ask("a");
    fx.switch.exchange = None;
    let a = fx.answer();
    expect(name, a.is_empty(), &a);
}

fn removing_404(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Removing;
    fx.ask("a");
    fx.entries.clear();
    fx.cal.delete_there(&event);
    let a = fx.answer();
    let done = row(&a, "a")
        .is_some_and(|row| row.state == LinkState::RemovedThere && row.remote_id.is_none());
    expect(name, a.actions.is_empty() && done, &a);
}

fn removing_403(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Removing;
    fx.ask("a");
    fx.entries.clear();
    let a = fx.answer_with(|remote| {
        remote.events.clear();
        remote
            .checks
            .insert(event.clone(), Check::Refused("no".to_owned()));
    });
    expect(
        name,
        state_of(&a, "a") == Some(LinkState::Refused) && stays(&a, "a", Stay::Refused),
        &a,
    );
}

fn removing_undo_before_sent(name: &str) {
    let mut fx = Fx::new();
    fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Removing;
    fx.l("a").asked_at = Some(NOW - 3);
    let a = fx.answer();
    let back =
        row(&a, "a").is_some_and(|row| row.state == LinkState::Linked && row.asked_at.is_none());
    expect(name, a.actions.is_empty() && back, &a);
}

fn undo_after_deleted_there(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::Removing;
    fx.ask("a");
    fx.cal.delete_there(&event);
    let a = fx.answer();
    let same_id = a.actions.iter().any(|action| {
        matches!(action, Action::Create { external_id, .. } if *external_id == external_id_of("a"))
    });
    let fresh = row(&a, "a")
        .is_some_and(|row| row.state == LinkState::Unconfirmed && row.remote_id.is_none());
    expect(name, creates(&a) == 1 && same_id && fresh, &a);
}

fn only_in_veloq_leave_it_there(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.e("a").only_in_veloq = true;
    fx.cal.edit_there(&event, "words", json!("theirs"));
    let a = fx.answer();
    expect(
        name,
        a.actions.is_empty() && stays(&a, "a", Stay::OnlyInVeloq),
        &a,
    );
}

// Gone there

fn held_confirmed_gone(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.cal.delete_there(&event);
    let a = fx.answer();
    let kept = state_of(&a, "a") == Some(LinkState::RemovedThere);
    let said = stays(&a, "a", Stay::NoLongerThere);
    expect(name, a.actions.is_empty() && kept && said, &a);
}

fn removed_there_send_again(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.cal.delete_there(&event);
    fx.l("a").state = LinkState::RemovedThere;
    fx.ask("a");
    let a = fx.answer();
    let fresh = row(&a, "a").is_some_and(|row| row.remote_id.is_none());
    expect(name, creates(&a) == 1 && fresh, &a);
}

fn removed_there_listed_again(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    fx.l("a").state = LinkState::RemovedThere;
    let a = fx.answer();
    let joined = row(&a, "a").is_some_and(|row| {
        row.state == LinkState::Linked && row.remote_id.as_deref() == Some(event.as_str())
    });
    expect(name, a.actions.is_empty() && joined, &a);
}

fn held_absent_or_hidden(name: &str) {
    let mut fx = Fx::new();
    let event = fx.linked("a", AHEAD, plan("x"));
    let a = fx.answer_with(|remote| {
        remote.events.clear();
        remote.checks.insert(event.clone(), Check::Hidden);
    });
    expect(name, a.is_empty() && a.stays.is_empty(), &a);
    let a = fx.answer_with(|remote| remote.events.clear());
    expect(name, a.is_empty() && a.stays.is_empty(), &a);
}

fn more_than_five_gone(name: &str) {
    for (count, asks) in [(BRAKE + 1, true), (BRAKE, false)] {
        let mut fx = Fx::new();
        for i in 0..count {
            let event = fx.linked(&format!("l{i}"), AHEAD, plan("x"));
            fx.cal.delete_there(&event);
        }
        let a = fx.answer();
        if asks {
            let all = a.question.len() == count && a.links.is_empty();
            expect(name, all && a.actions.is_empty(), &a);
        } else {
            let all = a.question.is_empty() && a.links.len() == count;
            expect(name, all && a.actions.is_empty(), &a);
        }
    }
}

fn twelve_deletions_and_twelve_events_gone(name: &str) {
    let mut fx = Fx::new();
    for i in 0..12 {
        fx.linked(&format!("l{i}"), AHEAD, plan("x"));
        fx.l(&format!("l{i}")).state = LinkState::Removing;
        fx.ask(&format!("l{i}"));
    }
    fx.entries.clear();
    let a = fx.answer();
    expect(name, deletes(&a) == 12 && a.question.is_empty(), &a);

    let mut fx = Fx::new();
    for i in 0..12 {
        let event = fx.linked(&format!("l{i}"), AHEAD, plan("x"));
        fx.cal.delete_there(&event);
    }
    let a = fx.answer();
    expect(name, a.question.len() == 12 && a.actions.is_empty(), &a);
}

// An event made elsewhere

fn foreign_not_asked(name: &str) {
    let mut fx = Fx::new();
    fx.foreign();
    let a = fx.answer();
    expect(name, a.actions.is_empty() && a.stays.is_empty(), &a);
}

fn foreign_asked_then_read_back(name: &str) {
    let mut fx = Fx::new();
    let event = fx.foreign();
    let subject = format!("{EVENT_PREFIX}{event}");
    fx.ask(&subject);
    let a = pass(&mut fx);
    let sent = patches(&a) == 1
        && patch_keys(&a) == ["name"]
        && state_of(&a, &subject) == Some(LinkState::Unconfirmed);
    expect(name, sent, &a);
    let a = fx.answer();
    let dropped = a
        .actions
        .iter()
        .any(|action| matches!(action, Action::DropStandIn { event_id, .. } if *event_id == event));
    expect(name, dropped, &a);
}

fn foreign_other_field_changed(name: &str) {
    let mut fx = Fx::new();
    let event = fx.foreign();
    fx.ask(&format!("{EVENT_PREFIX}{event}"));
    fx.cal.edit_there(&event, "target", json!("Z5"));
    let a = fx.answer();
    expect(name, patches(&a) == 1 && patch_keys(&a) == ["name"], &a);
}

fn foreign_edited_field_changed(name: &str) {
    for asked in [true, false] {
        let mut fx = Fx::new();
        let event = fx.foreign();
        let subject = format!("{EVENT_PREFIX}{event}");
        if asked {
            fx.ask(&subject);
        }
        fx.cal.edit_there(&event, "name", json!("Theirs"));
        let a = fx.answer();
        expect(
            name,
            patches(&a) == 0 && stays(&a, &subject, Stay::BothChanged),
            &a,
        );
    }
}

fn foreign_move(name: &str) {
    let mut fx = Fx::new();
    let event = fx.foreign();
    fx.ask(&format!("{EVENT_PREFIX}{event}"));
    fx.stand_ins[0].day = Some("2026-06-22".to_owned());
    let a = fx.answer();
    let moved = a.actions.iter().any(
        |action| matches!(action, Action::Patch { day, .. } if day.as_deref() == Some("2026-06-22")),
    );
    expect(name, moved, &a);
}

fn foreign_words(name: &str) {
    let mut fx = Fx::new();
    let event = fx.foreign();
    let subject = format!("{EVENT_PREFIX}{event}");
    fx.ask(&subject);
    fx.stand_ins[0]
        .changes
        .insert("words".to_owned(), json!("spliced"));
    fx.stand_ins[0].words = Some(Words {
        field: "words".to_owned(),
        made_on: "h1".to_owned(),
    });
    let a = fx.answer_with(|remote| remote.events[0].words_hash = Some("h1".to_owned()));
    expect(
        name,
        patch_keys(&a) == ["name", "words"] && !stays(&a, &subject, Stay::WordsStay),
        &a,
    );
    let a = fx.answer_with(|remote| remote.events[0].words_hash = Some("h2".to_owned()));
    expect(
        name,
        patch_keys(&a) == ["name"] && stays(&a, &subject, Stay::WordsStay),
        &a,
    );
}

fn foreign_read_back(name: &str) {
    let unconfirmed = |fx: &mut Fx, event: &str| {
        let subject = format!("{EVENT_PREFIX}{event}");
        fx.l(&subject).state = LinkState::Unconfirmed;
        fx.l(&subject).agreed_local = text(&fields(&[("name", json!("Mine"))]));
        subject
    };
    let dropped = |a: &Answer| {
        a.actions
            .iter()
            .any(|action| matches!(action, Action::DropStandIn { .. }))
    };

    let mut fx = Fx::new();
    let event = fx.foreign();
    unconfirmed(&mut fx, &event);
    fx.cal.edit_there(&event, "name", json!("Mine"));
    let a = fx.answer();
    expect(name, dropped(&a), &a);

    let mut fx = Fx::new();
    let event = fx.foreign();
    unconfirmed(&mut fx, &event);
    let a = fx.answer_with(|remote| {
        remote.events[0].worked_out.insert("name".to_owned());
    });
    expect(name, dropped(&a), &a);

    let mut fx = Fx::new();
    let event = fx.foreign();
    let subject = unconfirmed(&mut fx, &event);
    let a = fx.answer();
    expect(
        name,
        !dropped(&a) && stays(&a, &subject, Stay::ChangedThere),
        &a,
    );
}

fn foreign_refused_or_locked(name: &str) {
    let mut fx = Fx::new();
    let event = fx.foreign();
    let subject = format!("{EVENT_PREFIX}{event}");
    fx.ask(&subject);
    let a = fx.answer_with(|remote| {
        remote.events.clear();
        remote
            .checks
            .insert(event.clone(), Check::Refused("no".to_owned()));
    });
    expect(name, state_of(&a, &subject) == Some(LinkState::Refused), &a);

    fx.cal.set_locked(&event, true);
    let a = fx.answer();
    let locked = row(&a, &subject).is_some_and(|row| row.reason.as_deref() == Some(reason::LOCKED));
    expect(
        name,
        patches(&a) == 0 && locked && stays(&a, &subject, Stay::Locked),
        &a,
    );
}

fn foreign_gone(name: &str) {
    let mut fx = Fx::new();
    let event = fx.foreign();
    let subject = format!("{EVENT_PREFIX}{event}");
    fx.ask(&subject);
    fx.cal.delete_there(&event);
    let a = fx.answer();
    expect(
        name,
        a.actions.is_empty() && stays(&a, &subject, Stay::NoLongerThere),
        &a,
    );
}

fn foreign_deleted(name: &str) {
    let mut fx = Fx::new();
    let event = fx.foreign();
    let subject = format!("{EVENT_PREFIX}{event}");
    fx.l(&subject).state = LinkState::Removing;
    fx.l(&subject).asked_at = Some(NOW - 3);
    let a = fx.answer();
    expect(name, a.actions.is_empty(), &a);

    fx.ask(&subject);
    let a = fx.answer();
    let by_id = a
        .actions
        .iter()
        .any(|action| matches!(action, Action::Delete { remote_id, .. } if *remote_id == event));
    expect(name, deletes(&a) == 1 && by_id, &a);

    fx.cal.delete_there(&event);
    let a = fx.answer();
    let marked = a
        .actions
        .iter()
        .any(|action| matches!(action, Action::MarkGone { .. }));
    expect(name, marked, &a);

    let mut fx = Fx::new();
    let event = fx.foreign();
    let subject = format!("{EVENT_PREFIX}{event}");
    fx.l(&subject).state = LinkState::Removing;
    fx.ask(&subject);
    let a = fx.answer_with(|remote| {
        remote.events.clear();
        remote
            .checks
            .insert(event.clone(), Check::Refused("no".to_owned()));
    });
    expect(name, a.dropped == [subject], &a);
}

fn foreign_same(name: &str) {
    let mut fx = Fx::new();
    let event = fx.foreign();
    let subject = format!("{EVENT_PREFIX}{event}");
    fx.l(&subject).state = LinkState::Same;
    fx.ask(&subject);
    fx.cal.edit_there(&event, "name", json!("Theirs"));
    let a = fx.answer();
    expect(name, a.actions.is_empty() && a.links.is_empty(), &a);
}

// Turning it off with "Remove the ones Veloq added"

fn leaving(name: &str) {
    let mut fx = Fx::new();
    let made = fx.linked("a", AHEAD, plan("x"));
    fx.linked("b", AHEAD, plan("y"));
    fx.l("a").state = LinkState::Leaving;
    fx.l("b").state = LinkState::Leaving;
    fx.l("b").made_here = false;
    fx.linked("c", AHEAD, plan("z"));
    fx.l("c").state = LinkState::Same;
    fx.say("a", "edited");
    fx.switch.exchange = Some(Exchange {
        account: ACCOUNT.to_owned(),
        leaving: true,
    });
    let a = fx.answer();
    let by_id = a
        .actions
        .iter()
        .any(|action| matches!(action, Action::Delete { remote_id, .. } if *remote_id == made));
    let only_deletes = deletes(&a) == a.actions.len();
    expect(
        name,
        deletes(&a) == 1 && by_id && only_deletes && !a.off && a.dropped == ["b", "c"],
        &a,
    );

    fx.cal.delete_there(&made);
    let a = fx.answer();
    expect(name, a.off && a.dropped.contains(&"a".to_owned()), &a);
}

const ROWS: &[(&str, fn(&str))] = &[
    ("Switch off, nothing leaving: nothing", switch_off),
    (
        "Demo, a restore running, the library opening: nothing",
        demo_restore_or_opening,
    ),
    (
        "The link's account is not the held one: nothing for that link",
        other_account,
    ),
    (
        "Calendar writing not held: nothing, Permission needed",
        writing_not_held,
    ),
    (
        "More than 20 entries would land on one day: those past 20 are refused",
        day_past_twenty,
    ),
    (
        "A day that already holds 20 events refuses the send",
        day_already_holds_twenty,
    ),
    (
        "Two entries with one external id: refused before sending",
        external_id_twice,
    ),
    (
        "Owed and asked, none there: sent whatever its day, written unconfirmed",
        owed_asked_none_there,
    ),
    (
        "No link, not ticked or past and never asked: Stays in Veloq",
        no_link_stays,
    ),
    (
        "Owed from a restore, not asked: nothing, listed with its box",
        owed_from_restore_not_asked,
    ),
    (
        "Any day, a target, or still away: nothing, says why",
        any_day_target_or_away,
    ),
    (
        "Set to Only in Veloq, none there: nothing",
        only_in_veloq_none_there,
    ),
    (
        "No usable link and an event carries its external id: joined, never made twice",
        external_id_found_joins,
    ),
    (
        "Unconfirmed, agreed_local equal here, found: linked, nothing sent",
        unconfirmed_equal_found,
    ),
    (
        "Unconfirmed from a restore, found different: only a pull can follow",
        unconfirmed_restored_different,
    ),
    (
        "Unconfirmed from a restore, changed here and not asked: nothing sent",
        unconfirmed_restored_changed_here_not_asked,
    ),
    (
        "Unconfirmed, asked, never answered with an id: sent again",
        unconfirmed_never_landed,
    ),
    (
        "Unconfirmed from a restore, gone: removed_there, entry kept",
        unconfirmed_restored_gone,
    ),
    (
        "Unconfirmed, could not be read: wait",
        unconfirmed_unreadable,
    ),
    ("Linked, same and same: nothing", same_same),
    (
        "Changed and asked, same there: the changed fields are sent, whatever the day",
        changed_asked_same_sends_whatever_the_day,
    ),
    (
        "Edited offline then recorded offline: still sent",
        changed_then_recorded_offline_sends,
    ),
    (
        "Changed, not asked: nothing until it is ticked",
        changed_not_asked_waits,
    ),
    (
        "Same here, not past, not paired, changed there: pulled",
        there_changed_free_is_pulled,
    ),
    (
        "Same here, past or paired, changed there: nothing written",
        there_changed_past_or_paired_is_not_written,
    ),
    (
        "Changed and asked, other fields changed there: theirs pulled, ours sent",
        changed_asked_there_other_fields,
    ),
    (
        "Changed and asked, the same field changed there: theirs held, then ours sent",
        changed_asked_there_same_field,
    ),
    (
        "Changed to the same value on both sides: agreed",
        both_changed_to_the_same_value,
    ),
    (
        "A field lost or worked out by the server: never pulled, never sent",
        lost_or_worked_out_field,
    ),
    (
        "The server's steps equal those last read back: not pulled",
        steps_equal_to_read_back,
    ),
    (
        "Words that cannot be divided and joined again: not pulled, held whole",
        words_that_cannot_be_divided,
    ),
    (
        "Kept both, changed again there: pulled as linked, the held copy stays",
        kept_both_changed_again,
    ),
    (
        "Moved to Any day: leave it there or remove it there",
        moved_to_any_day,
    ),
    (
        "Deleted, exchange on, same there: sent by id once the Undo has gone",
        deleted_same_is_removed_after_undo,
    ),
    (
        "Deleted, changed since agreed: theirs kept, link dropped",
        deleted_changed_since_agreed,
    ),
    (
        "Deleted, owed and never sent: link dropped",
        deleted_owed_never_sent,
    ),
    (
        "Deleted, unconfirmed, found and equal: removed as the first row",
        deleted_unconfirmed_found_equal,
    ),
    (
        "Deleted, unconfirmed, not read yet: wait",
        deleted_unconfirmed_not_read,
    ),
    (
        "Deleted, exchange off: nothing is sent",
        deleted_exchange_off,
    ),
    ("Removing, 404: done", removing_404),
    ("Removing, 403: refused, said on the day", removing_403),
    (
        "Removing, Undo before it is sent: the link goes back as it was",
        removing_undo_before_sent,
    ),
    (
        "Undo after it was deleted there: sent as a new event under the same external id",
        undo_after_deleted_there,
    ),
    (
        "Only in Veloq on a sent entry: never sent, never pulled into",
        only_in_veloq_leave_it_there,
    ),
    (
        "Held, confirmed gone: removed_there, entry kept, said once",
        held_confirmed_gone,
    ),
    (
        "Removed there, Send again, gone: a new event, a new remote id",
        removed_there_send_again,
    ),
    (
        "Removed there, listed again: joined again and compared",
        removed_there_listed_again,
    ),
    ("Held, absent or hidden: nothing", held_absent_or_hidden),
    (
        "More than five held and gone in one pass: none applied, one question",
        more_than_five_gone,
    ),
    (
        "12 deletions made here give 12 deletions, 12 events gone there give one question",
        twelve_deletions_and_twelve_events_gone,
    ),
    (
        "Made elsewhere, changed here, not asked: nothing",
        foreign_not_asked,
    ),
    (
        "Made elsewhere, asked: only the changed fields are sent, then read back",
        foreign_asked_then_read_back,
    ),
    (
        "Made elsewhere, another field changed there: theirs left alone",
        foreign_other_field_changed,
    ),
    (
        "Made elsewhere, a field being edited changed there: nothing sent, both shown",
        foreign_edited_field_changed,
    ),
    (
        "Made elsewhere, a move: the new day goes with the change",
        foreign_move,
    ),
    (
        "Made elsewhere, an edit of the words: spliced only while the hash matches",
        foreign_words,
    ),
    (
        "Made elsewhere, read back: equal or worked out drops the stand-in",
        foreign_read_back,
    ),
    (
        "Made elsewhere, refused or locked: the stand-in stays with the reason",
        foreign_refused_or_locked,
    ),
    (
        "Made elsewhere, changed here, gone there: nothing sent, No longer there",
        foreign_gone,
    ),
    (
        "Made elsewhere, deleted: sent by id after the Undo, 404 marks it gone, 403 drops the link",
        foreign_deleted,
    ),
    ("Made elsewhere, same: nothing sent or pulled", foreign_same),
    (
        "Leaving, made here: deletions by id only, then off",
        leaving,
    ),
];

#[test]
fn every_row_of_the_exchange_tables_answers_as_it_reads() {
    for (name, case) in ROWS {
        case(name);
    }
}

#[test]
fn a_send_read_back_owes_nothing_and_leaves_the_athletes_figures() {
    let steps = ["10m", "5km", "3x2m", "warm up"];
    let targets = ["Z2", "140bpm", "Z4", "90% FTP"];
    for seed in 0..300u64 {
        let mut rng = Rng(seed);
        let mut fx = Fx::new();
        let count = 1 + rng.below(6);
        for i in 0..count {
            let day = [PAST, TODAY, AHEAD][rng.below(3)];
            let mut held = fields(&[
                ("words", json!(format!("w{i}"))),
                ("steps", json!(steps[rng.below(steps.len())])),
                ("target", json!(targets[rng.below(targets.len())])),
            ]);
            if !rng.chance(4) {
                held.insert("distance".to_owned(), json!(1000 * (1 + rng.below(40))));
            }
            fx.owed(&format!("l{i}"), day, held);
        }
        let before = fx.entries.clone();

        let first = pass(&mut fx);
        assert_eq!(creates(&first), count, "seed {seed}: {first:#?}");
        let second = pass(&mut fx);
        assert!(
            second.actions.is_empty() && second.question.is_empty(),
            "seed {seed}: {second:#?}"
        );
        let third = pass(&mut fx);
        assert!(third.is_empty(), "seed {seed}: {third:#?}");
        assert_eq!(fx.entries, before, "seed {seed}");
        assert_eq!(fx.cal.writes, count, "seed {seed}");
    }
}

#[test]
fn no_words_written_on_either_side_are_missing_from_both_results_and_theirs() {
    for seed in 0..300u64 {
        let mut rng = Rng(seed);
        let mut fx = Fx::new();
        fx.owed("a", if rng.chance(2) { PAST } else { AHEAD }, plan("start"));
        pass(&mut fx);
        pass(&mut fx);
        let event = fx.l("a").remote_id.clone().expect("the send was answered");

        let gone = rng.chance(5);
        let here = rng.chance(2).then(|| format!("here-{seed}"));
        let there = rng
            .chance(2)
            .then(|| format!("there-{seed}"))
            .filter(|_| !gone);
        if let Some(words) = &here {
            fx.say("a", words);
        }
        if gone {
            fx.cal.delete_there(&event);
        } else if let Some(words) = &there {
            fx.cal.edit_there(&event, "words", json!(words));
        }
        if rng.chance(3) {
            fx.cal.set_paired(&event, true);
        }
        if rng.chance(2) {
            fx.ask("a");
        }
        for _ in 0..3 {
            pass(&mut fx);
        }

        let mut kept: Vec<Value> = fx
            .entries
            .iter()
            .filter_map(|entry| entry.fields.get("words").cloned())
            .collect();
        kept.extend(
            fx.cal
                .events()
                .filter_map(|event| event.fields.get("words").cloned()),
        );
        kept.extend(
            fx.links
                .iter()
                .filter_map(|row| parse(row.theirs.as_deref()).get("words").cloned()),
        );
        for words in here.iter().chain(&there) {
            assert!(
                kept.contains(&Value::from(words.as_str())),
                "seed {seed}: {words} is lost from {kept:?}"
            );
        }
    }
}

#[test]
fn the_first_pass_after_a_restore_changes_no_event_and_removes_nothing() {
    for seed in 0..300u64 {
        let mut rng = Rng(seed);
        let mut fx = Fx::new();
        for i in 0..1 + rng.below(8) {
            let id = format!("l{i}");
            let day = [PAST, TODAY, AHEAD][rng.below(3)];
            let event = fx.linked(&id, day, plan(&format!("w{i}")));
            if rng.chance(3) {
                fx.say(&id, "edited here");
            }
            if rng.chance(3) {
                fx.cal.edit_there(&event, "words", json!("edited there"));
            }
            if rng.chance(4) {
                fx.cal.delete_there(&event);
            }
            if rng.chance(5) {
                fx.cal.set_paired(&event, true);
            }
            let held = fx.l(&id);
            held.state = held.state.restored();
            held.asked_at = None;
        }
        for i in 0..rng.below(4) {
            let id = format!("o{i}");
            fx.owed(&id, [PAST, AHEAD][rng.below(2)], plan("owed"));
            fx.l(&id).asked_at = None;
        }
        for _ in 0..rng.below(5) {
            let event = fx.foreign();
            if rng.chance(3) {
                fx.cal.edit_there(&event, "name", json!("Theirs"));
            }
            if rng.chance(4) {
                fx.cal.delete_there(&event);
            }
            if rng.chance(4) {
                fx.cal.set_locked(&event, true);
            }
        }

        let before: Vec<FakeEvent> = fx.cal.events().cloned().collect();
        let first = fx.answer();
        assert_eq!(
            creates(&first) + patches(&first) + deletes(&first),
            0,
            "seed {seed}: {first:#?}"
        );
        let _ = fx.cal.carry_out(&first.actions);
        let after: Vec<FakeEvent> = fx.cal.events().cloned().collect();
        assert_eq!(before, after, "seed {seed}");
    }
}
