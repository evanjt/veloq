//! Running the plan's commands in one transaction, folding their changes, and undoing them.

use super::*;

/// Fold a later change into the one before it: the first `before` each line
/// or pair had, the last `after`, and no `after` for one that was removed.
pub(super) fn fold(into: &mut WeekPlanChange, next: WeekPlanChange) {
    for line in &next.before {
        let known = into.before.iter().any(|l| l.id == line.id)
            || into.after.iter().any(|l| l.id == line.id);
        if !known {
            into.before.push(line.clone());
        }
    }
    let gone: Vec<&str> = next
        .before
        .iter()
        .map(|l| l.id.as_str())
        .filter(|id| !next.after.iter().any(|l| l.id == *id))
        .collect();
    into.after.retain(|l| !gone.contains(&l.id.as_str()));
    for line in next.after {
        match into.after.iter_mut().find(|l| l.id == line.id) {
            Some(held) => *held = line,
            None => into.after.push(line),
        }
    }
    let touched: Vec<String> = next
        .pairs_before
        .iter()
        .chain(&next.pairs_after)
        .map(|p| p.activity_id.clone())
        .collect();
    for pair in &next.pairs_before {
        let known = into
            .pairs_before
            .iter()
            .any(|p| p.activity_id == pair.activity_id)
            || into
                .pairs_after
                .iter()
                .any(|p| p.activity_id == pair.activity_id);
        if !known {
            into.pairs_before.push(pair.clone());
        }
    }
    into.pairs_after
        .retain(|p| !touched.contains(&p.activity_id));
    into.pairs_after.extend(next.pairs_after);
    let touched: Vec<String> = next
        .stand_ins_before
        .iter()
        .chain(&next.stand_ins_after)
        .map(|s| s.event_id.clone())
        .collect();
    for stand_in in &next.stand_ins_before {
        let known = into
            .stand_ins_before
            .iter()
            .chain(&into.stand_ins_after)
            .any(|s| s.event_id == stand_in.event_id);
        if !known {
            into.stand_ins_before.push(stand_in.clone());
        }
    }
    into.stand_ins_after
        .retain(|s| !touched.contains(&s.event_id));
    into.stand_ins_after.extend(next.stand_ins_after);
    let touched: Vec<String> = next
        .same_before
        .iter()
        .chain(&next.same_after)
        .map(|s| s.line_id.clone())
        .collect();
    for mark in &next.same_before {
        let known = into
            .same_before
            .iter()
            .chain(&into.same_after)
            .any(|s| s.line_id == mark.line_id);
        if !known {
            into.same_before.push(mark.clone());
        }
    }
    into.same_after.retain(|s| !touched.contains(&s.line_id));
    into.same_after.extend(next.same_after);
    let same_entry = |a: &crate::persistence::plan_places::PlanPlace,
                      b: &crate::persistence::plan_places::PlanPlace| {
        a.owner == b.owner && a.entry == b.entry
    };
    let touched: Vec<crate::persistence::plan_places::PlanPlace> = next
        .places_before
        .iter()
        .chain(&next.places_after)
        .cloned()
        .collect();
    for place in &next.places_before {
        let known = into
            .places_before
            .iter()
            .chain(&into.places_after)
            .any(|p| same_entry(p, place));
        if !known {
            into.places_before.push(place.clone());
        }
    }
    into.places_after
        .retain(|p| !touched.iter().any(|t| same_entry(p, t)));
    into.places_after.extend(next.places_after);
}

/// The mark a line holds, as the list a change carries.
fn same_marks(
    conn: &Connection,
    line: &str,
) -> Result<Vec<crate::persistence::plan_links::SameMark>, String> {
    crate::persistence::plan_links::same_mark_of(conn, line)
        .map(|mark| mark.into_iter().collect())
        .map_err(|e| e.to_string())
}

/// A change to one received event's stand-in, as a write answers it.
pub(super) fn stand_in_change(
    (before, after): (
        Option<crate::persistence::plan_stand_ins::PlanStandIn>,
        Option<crate::persistence::plan_stand_ins::PlanStandIn>,
    ),
) -> WeekPlanChange {
    WeekPlanChange {
        stand_ins_before: before.into_iter().collect(),
        stand_ins_after: after.into_iter().collect(),
        ..WeekPlanChange::default()
    }
}

/// The athlete's note on the draft's week and no day, when the draft is one too.
fn held_week_note(conn: &Connection, draft: &WeekPlanDraft) -> Result<Option<String>, String> {
    if draft.kind != Some(WeekPlanKind::Note) || draft.day.is_some() || draft.end_day.is_some() {
        return Ok(None);
    }
    let week = week_of(&draft.week)?;
    Ok(list_week(conn, &week)?
        .into_iter()
        .find(|line| {
            line.kind == WeekPlanKind::Note && line.day.is_none() && line.end_day.is_none()
        })
        .map(|line| line.id))
}

fn run_one(
    tx: &Connection,
    command: &WeekPlanCommand,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    Ok(match command {
        WeekPlanCommand::Add { draft } => match held_week_note(tx, draft)? {
            // A week has one note: saving a second edits the first.
            Some(first) => edit_line(tx, &first, draft, &[], now)?,
            None => WeekPlanChange {
                after: vec![add_line(tx, draft, now)?],
                ..WeekPlanChange::default()
            },
        },
        WeekPlanCommand::AddSteps { draft, body } => {
            let added = add_line(tx, draft, now)?;
            let stepped = set_steps(tx, &added.id, body, now)?;
            // The line did not exist before this write, so an Undo removes it.
            WeekPlanChange {
                after: stepped.after,
                ..WeekPlanChange::default()
            }
        }
        WeekPlanCommand::Edit { id, draft, clear } => edit_line(tx, id, draft, clear, now)?,
        WeekPlanCommand::Remove { id } => remove_line(tx, id, now)?,
        WeekPlanCommand::Restore { lines } => restore_lines(tx, lines)?,
        WeekPlanCommand::Move { .. }
        | WeekPlanCommand::MoveTo { .. }
        | WeekPlanCommand::CopyTo { .. }
        | WeekPlanCommand::MoveWeeks { .. }
        | WeekPlanCommand::CopyWeeks { .. }
        | WeekPlanCommand::MoveSeries { .. } => relocate(tx, command, now)?,
        WeekPlanCommand::Repeat { .. } => series::repeat(tx, command, now)?,
        WeekPlanCommand::EditSeries {
            id,
            draft,
            clear,
            today,
        } => series::edit_later(tx, id, draft, clear, today, now)?,
        WeekPlanCommand::RemoveSeries { id, today } => series::remove_later(tx, id, today, now)?,
        WeekPlanCommand::StepsSeries { id, body, today } => {
            series::steps_later(tx, id, body, today, now)?
        }
        WeekPlanCommand::Fill { week, drafts } => fill_week(tx, week, drafts, now)?,
        WeekPlanCommand::Record { id, activity_id } => record_line(tx, id, activity_id, now)?,
        WeekPlanCommand::Refresh { ids, today } => refresh_lines(tx, ids, today, now)?,
        WeekPlanCommand::TimeOff { draft, inside } => time_off::time_off(tx, draft, *inside, now)?,
        WeekPlanCommand::Steps { id, body } => set_steps(tx, id, body, now)?,
        WeekPlanCommand::Assign {
            activity_id,
            owner,
            entry,
        } => assign_activity(tx, activity_id, *owner, entry, now)?,
        WeekPlanCommand::Clear { activity_id } => {
            let activity = activity_key(activity_id)?;
            pairs_change(tx, &[activity.to_owned()], || {
                crate::persistence::plan_pairs::clear(tx, activity)
            })?
        }
        WeekPlanCommand::Part { activity_id } => {
            let activity = activity_key(activity_id)?;
            pairs_change(tx, &[activity.to_owned()], || {
                crate::persistence::plan_pairs::part(tx, activity, now)
            })?
        }
        WeekPlanCommand::AssignMany { pairs } => assign_many(tx, pairs, now)?,
        WeekPlanCommand::StandIn {
            event_id,
            change,
            restore,
        } => stand_in_change(crate::persistence::plan_stand_ins::change(
            tx, event_id, change, restore, now,
        )?),
        WeekPlanCommand::Hide { event_id } => {
            stand_in_change(crate::persistence::plan_stand_ins::hide(tx, event_id, now)?)
        }
        WeekPlanCommand::DeleteEvent { event_id } => {
            crate::persistence::plan_links::owe_event_deletion(tx, event_id, now)?;
            stand_in_change(crate::persistence::plan_stand_ins::hide(tx, event_id, now)?)
        }
        WeekPlanCommand::UseOriginal { event_id } => stand_in_change(
            crate::persistence::plan_stand_ins::use_original(tx, event_id)?,
        ),
        WeekPlanCommand::Same { line_id, event_id } => {
            let before = same_marks(tx, line_id)?;
            crate::persistence::plan_links::mark_same(tx, line_id, event_id, now)?;
            WeekPlanChange {
                same_before: before,
                same_after: same_marks(tx, line_id)?,
                ..WeekPlanChange::default()
            }
        }
        WeekPlanCommand::NotSame { line_id } => {
            let before = same_marks(tx, line_id)?;
            crate::persistence::plan_links::unmark_same(tx, line_id).map_err(|e| e.to_string())?;
            WeekPlanChange {
                same_before: before,
                ..WeekPlanChange::default()
            }
        }
        WeekPlanCommand::UsePlan { id, anchor } => plan_use::use_plan(tx, id, anchor, now)?,
        WeekPlanCommand::Place {
            owner,
            entry,
            place,
        } => {
            let (before, after) = crate::persistence::plan_places::choose(
                tx,
                *owner,
                entry,
                place.as_ref(),
                now,
            )?;
            WeekPlanChange {
                places_before: before.into_iter().collect(),
                places_after: after.into_iter().collect(),
                ..WeekPlanChange::default()
            }
        }
        WeekPlanCommand::AddFor { activity_id, draft } => {
            let added = add_line(tx, draft, now)?;
            let pairs = assign_activity(
                tx,
                activity_id,
                crate::persistence::calendar::FfiPlanOwner::Athlete,
                &added.id,
                now,
            )?;
            WeekPlanChange {
                after: vec![added],
                ..pairs
            }
        }
        WeekPlanCommand::AssignOpen { pairs, today } => {
            open_entries::assign_open(tx, pairs, today, now)?
        }
    })
}

/// Make one write to the week plan, in one transaction: refused whole, with
/// the list as it was, or done whole.
pub fn apply(
    conn: &Connection,
    command: WeekPlanCommand,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    apply_all(conn, vec![command], now)
}

/// Make one write the calendar asked for, in one transaction, and mark no
/// link asked: it agrees with the calendar already, so nothing goes back.
pub(crate) fn apply_unasked(
    conn: &Connection,
    command: WeekPlanCommand,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let change = run_one(&tx, &command, now)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(change)
}

/// Make a list of writes as one change, in one transaction: one refusal
/// writes none of them. The change holds every line as it stood before the
/// first write touched it and as it stands after the last.
pub fn apply_all(
    conn: &Connection,
    commands: Vec<WeekPlanCommand>,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    // Only a write that can grow the plan is held to its budget: an Undo puts
    // back what was there, and a remove or a move adds nothing.
    let budgeted = commands.iter().any(|command| {
        matches!(
            command,
            WeekPlanCommand::Add { .. }
                | WeekPlanCommand::AddFor { .. }
                | WeekPlanCommand::Edit { .. }
                | WeekPlanCommand::Fill { .. }
                | WeekPlanCommand::CopyTo { .. }
                | WeekPlanCommand::CopyWeeks { .. }
                | WeekPlanCommand::UsePlan { .. }
                | WeekPlanCommand::Refresh { .. }
                | WeekPlanCommand::TimeOff { .. }
                | WeekPlanCommand::Steps { .. }
                | WeekPlanCommand::AddSteps { .. }
                | WeekPlanCommand::Repeat { .. }
                | WeekPlanCommand::EditSeries { .. }
                | WeekPlanCommand::StepsSeries { .. }
                | WeekPlanCommand::StandIn { .. }
                | WeekPlanCommand::Hide { .. }
                | WeekPlanCommand::DeleteEvent { .. }
        )
    });
    let bytes_before = if budgeted {
        plan_workouts::bytes_used(&tx).map_err(|e| e.to_string())?
    } else {
        0
    };
    let mut change = WeekPlanChange::default();
    for command in &commands {
        fold(&mut change, run_one(&tx, command, now)?);
    }
    mark_asked(&tx, &change, true, now)?;
    if budgeted {
        let bytes_after = plan_workouts::bytes_used(&tx).map_err(|e| e.to_string())?;
        if bytes_after > plan_workouts::PLAN_BYTE_BUDGET && bytes_after > bytes_before {
            return Err(WeekPlanRefusal::PlanFull);
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(change)
}

/// Whether a line is still as a change left it. Its place among its week's
/// lines is not compared, and neither are the activities paired to it, which
/// the pairs compare.
fn as_left(held: &WeekPlanLine, left: &WeekPlanLine) -> bool {
    let mut held = held.clone();
    held.position = left.position;
    held.activity_ids = left.activity_ids.clone();
    held == *left
}

/// Put the lines of a change back as they were, in one transaction. An entry
/// that is not as the change left it, or is gone, refuses the whole Undo and
/// is named. An added entry goes, a removed one returns under its id with its
/// pairs and workout, and a pair follows its activity's current key.
pub fn undo(
    conn: &Connection,
    change: WeekPlanChange,
    now: i64,
) -> Result<WeekPlanChange, WeekPlanRefusal> {
    use crate::persistence::plan_pairs::rows_of;
    let tx = crate::persistence::WriteTxn::begin(conn).map_err(|e| e.to_string())?;
    let mut current = WeekPlanChange::default();
    for left in &change.after {
        match find(&tx, &left.id)? {
            Some(held) if as_left(&held, left) => {}
            _ => return Err(WeekPlanRefusal::Changed(left.id.clone())),
        }
    }
    // A removed entry must still be gone, or it was put back another way.
    for gone in change
        .before
        .iter()
        .filter(|b| !change.after.iter().any(|a| a.id == b.id))
    {
        if find(&tx, &gone.id)?.is_some() {
            return Err(WeekPlanRefusal::Changed(gone.id.clone()));
        }
    }
    // A pair is compared by its activity's key. A key that has since moved
    // has no row here, and the Undo leaves that pair to where it went.
    let activities: Vec<String> = change
        .pairs_before
        .iter()
        .chain(&change.pairs_after)
        .map(|p| p.activity_id.clone())
        .collect();
    let rows = rows_of(&tx, &activities).map_err(|e| e.to_string())?;
    let row_of = |activity: &str| rows.iter().find(|p| p.activity_id == activity);
    let mut put = Vec::new();
    let mut clear = Vec::new();
    for activity in change
        .pairs_before
        .iter()
        .chain(&change.pairs_after)
        .map(|p| p.activity_id.as_str())
        .collect::<std::collections::BTreeSet<_>>()
    {
        let left = change
            .pairs_after
            .iter()
            .find(|p| p.activity_id == activity);
        let was = change
            .pairs_before
            .iter()
            .find(|p| p.activity_id == activity);
        let now_row = row_of(activity);
        match (left, now_row) {
            (Some(left), Some(row)) if row != left => {
                return Err(WeekPlanRefusal::Changed(activity.to_owned()));
            }
            (Some(_), None) => continue,
            (None, Some(_)) => return Err(WeekPlanRefusal::Changed(activity.to_owned())),
            _ => {}
        }
        match was {
            Some(was) => put.push(was.clone()),
            None => clear.push(activity.to_owned()),
        }
    }
    // A received event's change must still be as the change left it.
    let stand_in_events: std::collections::BTreeSet<&str> = change
        .stand_ins_before
        .iter()
        .chain(&change.stand_ins_after)
        .map(|s| s.event_id.as_str())
        .collect();
    for event in &stand_in_events {
        let left = change.stand_ins_after.iter().find(|s| s.event_id == *event);
        let held =
            crate::persistence::plan_stand_ins::read(&tx, event).map_err(|e| e.to_string())?;
        if held.as_ref() != left {
            return Err(WeekPlanRefusal::Changed((*event).to_owned()));
        }
    }
    for event in &stand_in_events {
        let was = change
            .stand_ins_before
            .iter()
            .find(|s| s.event_id == *event);
        let held =
            crate::persistence::plan_stand_ins::read(&tx, event).map_err(|e| e.to_string())?;
        crate::persistence::plan_stand_ins::put_back(&tx, event, was)?;
        let now_row =
            crate::persistence::plan_stand_ins::read(&tx, event).map_err(|e| e.to_string())?;
        // An Undo before the deletion went takes the debt with it.
        crate::persistence::plan_links::withdraw_event_deletion(&tx, event)
            .map_err(|e| e.to_string())?;
        fold(
            &mut current,
            WeekPlanChange {
                stand_ins_before: held.into_iter().collect(),
                stand_ins_after: now_row.into_iter().collect(),
                ..WeekPlanChange::default()
            },
        );
    }
    // A word about an entry must still be as the change left it.
    let said: std::collections::BTreeSet<&str> = change
        .same_before
        .iter()
        .chain(&change.same_after)
        .map(|s| s.line_id.as_str())
        .collect();
    for line in &said {
        let left = change.same_after.iter().find(|s| s.line_id == *line);
        if same_marks(&tx, line)?.first() != left {
            return Err(WeekPlanRefusal::Changed((*line).to_owned()));
        }
    }
    for line in &said {
        let was = change.same_before.iter().find(|s| s.line_id == *line);
        crate::persistence::plan_links::put_back_same(&tx, line, was, now)?;
        fold(
            &mut current,
            WeekPlanChange {
                same_before: change
                    .same_after
                    .iter()
                    .filter(|s| s.line_id == *line)
                    .cloned()
                    .collect(),
                same_after: was.cloned().into_iter().collect(),
                ..WeekPlanChange::default()
            },
        );
    }
    // A chosen place must still be as the change left it.
    let mut chosen: Vec<(crate::persistence::calendar::FfiPlanOwner, &str)> = Vec::new();
    for place in change.places_before.iter().chain(&change.places_after) {
        if !chosen
            .iter()
            .any(|(owner, entry)| *owner == place.owner && *entry == place.entry)
        {
            chosen.push((place.owner, place.entry.as_str()));
        }
    }
    let left_of = |list: &[crate::persistence::plan_places::PlanPlace],
                   owner: crate::persistence::calendar::FfiPlanOwner,
                   entry: &str| {
        list.iter()
            .find(|p| p.owner == owner && p.entry == entry)
            .cloned()
    };
    for &(owner, entry) in &chosen {
        let held =
            crate::persistence::plan_places::read(&tx, owner, entry).map_err(|e| e.to_string())?;
        if held != left_of(change.places_after.as_slice(), owner, entry) {
            return Err(WeekPlanRefusal::Changed(entry.to_owned()));
        }
    }
    for &(owner, entry) in &chosen {
        let was = left_of(change.places_before.as_slice(), owner, entry);
        crate::persistence::plan_places::put_back(&tx, owner, entry, was.as_ref())?;
        fold(
            &mut current,
            WeekPlanChange {
                places_before: left_of(change.places_after.as_slice(), owner, entry)
                    .into_iter()
                    .collect(),
                places_after: was.into_iter().collect(),
                ..WeekPlanChange::default()
            },
        );
    }
    current.resent = deletion_went(&tx, &change)?;
    for added in change
        .after
        .iter()
        .filter(|a| !change.before.iter().any(|b| b.id == a.id))
    {
        let command = WeekPlanCommand::Remove {
            id: added.id.clone(),
        };
        fold(&mut current, run_one(&tx, &command, now)?);
    }
    if !change.before.is_empty() {
        let command = WeekPlanCommand::Restore {
            lines: change.before.clone(),
        };
        fold(&mut current, run_one(&tx, &command, now)?);
    }
    if !put.is_empty() {
        let command = WeekPlanCommand::AssignMany { pairs: put };
        fold(&mut current, run_one(&tx, &command, now)?);
    }
    for activity_id in clear {
        let command = WeekPlanCommand::Clear { activity_id };
        fold(&mut current, run_one(&tx, &command, now)?);
    }
    // An entry an Undo brings back is not a new one: only its own link, if
    // it has one, is asked.
    mark_asked(&tx, &current, false, now)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(current)
}

/// Whether an entry the change removed has its deletion already landed on
/// intervals.icu, which an Undo then answers by sending it again as new.
fn deletion_went(conn: &Connection, change: &WeekPlanChange) -> Result<bool, String> {
    use crate::persistence::plan_links::{self, INTERVALS, LinkState};
    let Some(account) = plan_links::on_for(conn).map_err(|e| e.to_string())? else {
        return Ok(false);
    };
    for gone in change
        .before
        .iter()
        .filter(|b| !change.after.iter().any(|a| a.id == b.id))
    {
        let link =
            plan_links::read(conn, INTERVALS, &account, &gone.id).map_err(|e| e.to_string())?;
        if link.is_some_and(|l| l.state == LinkState::RemovedThere && l.remote_id.is_none()) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Say the athlete asked for what a change of theirs touched, inside its own
/// write: the links of the entries it wrote or removed and of the received
/// events it changed, and, when `adds` and the change made an entry, a link
/// owed for it. A received event changed where nothing was changed before is
/// owed by id, and one left with no change loses its link. Nothing is marked
/// while the exchange is off.
fn mark_asked(
    conn: &Connection,
    change: &WeekPlanChange,
    adds: bool,
    now: i64,
) -> Result<(), String> {
    use crate::persistence::plan_links::{self, Touched};
    let added: Vec<&str> = change
        .after
        .iter()
        .filter(|after| !change.before.iter().any(|before| before.id == after.id))
        .map(|line| line.id.as_str())
        .collect();
    let mut touched = Touched {
        changed: change.before.iter().map(|line| line.id.as_str()).collect(),
        events: change
            .stand_ins_before
            .iter()
            .chain(&change.stand_ins_after)
            .map(|stand_in| stand_in.event_id.as_str())
            .collect(),
        ..Touched::default()
    };
    // An earlier change kept in Veloq only waits for "Send this change", so
    // only a change where none could go before is owed.
    for after in &change.stand_ins_after {
        let none_before = !change
            .stand_ins_before
            .iter()
            .any(|before| before.event_id == after.event_id && before.may_go());
        if none_before && after.may_go() {
            touched.new_events.push(after.event_id.as_str());
        }
    }
    for before in &change.stand_ins_before {
        let left = change
            .stand_ins_after
            .iter()
            .any(|after| after.event_id == before.event_id);
        if !left {
            touched.cleared_events.push(before.event_id.as_str());
        }
    }
    if adds {
        touched.added = added;
    } else {
        touched.changed.extend(added);
    }
    plan_links::mark_asked(conn, &touched, now).map_err(|e| e.to_string())
}
