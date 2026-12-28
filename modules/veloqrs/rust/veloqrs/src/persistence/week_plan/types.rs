//! The plan's lines, steps, commands and changes as the engine and the app exchange them.

use super::*;

/// What an entry of the plan is. Each kind needs some fields and refuses
/// others, as [`checked`] holds them.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum,
)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanKind")]
pub enum WeekPlanKind {
    /// Something to do: a sport, and words, a workout, a time or a distance.
    #[default]
    Session,
    /// A race on a day, with its priority.
    Race,
    /// Words on a day, a span, or the week.
    Note,
    /// Time away from a first day, to a last day or still going.
    Away,
    /// A figure for the week: one of a time, a distance or a load.
    Target,
}

impl WeekPlanKind {
    pub(super) fn stored(self) -> &'static str {
        match self {
            Self::Session => "session",
            Self::Race => "race",
            Self::Note => "note",
            Self::Away => "away",
            Self::Target => "target",
        }
    }

    pub(super) fn parse(stored: &str) -> Option<Self> {
        [
            Self::Session,
            Self::Race,
            Self::Note,
            Self::Away,
            Self::Target,
        ]
        .into_iter()
        .find(|kind| kind.stored() == stored)
    }
}

/// How much a race matters, A the most.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanPriority")]
pub enum WeekPlanPriority {
    // The letters as a calendar writes them, as they are stored.
    #[serde(rename = "A")]
    A,
    #[serde(rename = "B")]
    B,
    #[serde(rename = "C")]
    C,
}

impl WeekPlanPriority {
    pub(crate) fn stored(self) -> &'static str {
        match self {
            Self::A => "A",
            Self::B => "B",
            Self::C => "C",
        }
    }

    pub(crate) fn parse(stored: &str) -> Option<Self> {
        [Self::A, Self::B, Self::C]
            .into_iter()
            .find(|priority| priority.stored() == stored)
    }
}

/// A field an edit empties. An edit leaves a field it does not name and does
/// not set as it was, so a page that knows nothing of a field never blanks it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanField")]
pub enum WeekPlanField {
    EndDay,
    StartsAt,
    PlannedSeconds,
    PlannedMetres,
    TargetLoad,
    Note,
    WorkoutId,
    Priority,
    GoalSeconds,
    SeriesId,
}

/// One line of the athlete's week plan.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanLine")]
pub struct WeekPlanLine {
    pub id: String,
    /// The Monday of the line's week.
    /// Unit: iso_date.
    pub week: String,
    /// The day inside the week the line is on, `None` for any day of it.
    /// Unit: iso_date.
    pub day: Option<String>,
    /// The activity type the line is for, `Ride`, `Run` and so on.
    pub sport: String,
    /// What the athlete wrote, trimmed. Empty for a line that is only a
    /// workout.
    pub text: String,
    /// The saved workout the line's own workout was copied from, kept when
    /// that one changes or is deleted. An edit naming it again changes nothing.
    pub saved_workout_id: Option<String>,
    /// The name of the line's own workout, as it was copied, `None` when the
    /// line holds no workout.
    pub saved_workout_name: Option<String>,
    /// The past activity a fill copied the line from, so a copied strength
    /// session can start from its sets.
    pub copied_from_activity_id: Option<String>,
    /// The activities that answered the line, in the order the athlete paired
    /// them. Read from the pairs, never written through the line.
    pub activity_ids: Vec<String>,
    /// The steps the line's text reads as for its sport, read from the stored
    /// text each time and never stored. Empty when the line stays text.
    pub steps: Vec<WeekPlanStep>,
    /// Whether the athlete accepted `steps`, so a recording of the line follows
    /// them. Never true for a line with no steps.
    pub follow: bool,
    /// What a recording of the line follows: its own workout's steps, or its
    /// words' once the athlete accepted them, with their targets, expanded.
    /// Empty for a line with nothing to follow. Read each time, never stored.
    pub lines: Vec<FfiPlanLine>,
    /// The step bar, one block a line.
    pub bar: Vec<FfiStepBlock>,
    pub kind: WeekPlanKind,
    /// The last day, inclusive: the line's own day for a one-day entry. `None`
    /// for a line on no day, and for time away that is still going.
    /// Unit: iso_date.
    pub end_day: Option<String>,
    /// The local time it starts, `HH:MM`.
    pub starts_at: Option<String>,
    /// The time the athlete typed.
    /// Unit: second.
    pub planned_seconds: Option<f64>,
    /// The distance the athlete typed.
    /// Unit: metre.
    pub planned_metres: Option<f64>,
    /// The load a target asks for, as the athlete typed it.
    /// Unit: tss.
    pub target_load: Option<f64>,
    /// The athlete's note, trimmed. Empty for none.
    pub note: String,
    /// The entry's own workout.
    pub workout_id: Option<String>,
    /// That workout in full, so an Undo of a remove puts it back.
    pub workout: Option<PlanWorkout>,
    /// A race's priority.
    pub priority: Option<WeekPlanPriority>,
    /// A race's goal time.
    /// Unit: second.
    pub goal_seconds: Option<f64>,
    /// Shared by the entries one repeat made.
    pub series_id: Option<String>,
    /// Kept in Veloq and never sent to a calendar.
    pub only_in_veloq: bool,
    /// Where the line sits among its week's lines, in the order they were added.
    /// Unit: count.
    pub position: u32,
    /// Unit: epoch_second.
    pub created_at: f64,
    /// Unit: epoch_second.
    pub updated_at: f64,
}

/// One step a line's text reads as.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanStep")]
pub struct WeekPlanStep {
    /// A rest between works, not a work.
    pub rest: bool,
    /// The step's time, `None` when it is set by distance or waits.
    /// Unit: second.
    pub seconds: Option<f64>,
    /// The step's distance, `None` when it is set by time or waits.
    /// Unit: metre.
    pub metres: Option<f64>,
    /// The words of the line the step came from, targets included.
    pub text: String,
}

/// A line as the athlete writes it, or as a fill offers it.
///
/// In an edit the first seven fields say what the line becomes, as they
/// always have. Every field after them left `None` keeps what the line holds,
/// and an edit's `clear` empties one, so a page that predates a field never
/// blanks it. In an add a `None` is empty, and the kind a session.
#[derive(
    Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record,
)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanDraft")]
pub struct WeekPlanDraft {
    /// Any day of the line's week.
    /// Unit: iso_date.
    pub week: String,
    /// A day inside that week, `None` for any day of it.
    /// Unit: iso_date.
    #[serde(default)]
    pub day: Option<String>,
    pub sport: String,
    #[serde(default)]
    pub text: String,
    /// A saved workout to copy into the line, as it stands now. In an edit the
    /// one the line's copy came from, or none, changes nothing.
    #[serde(default)]
    pub saved_workout_id: Option<String>,
    #[serde(default)]
    pub copied_from_activity_id: Option<String>,
    /// The athlete's yes to following the line's steps. `None` leaves an
    /// edited line's yes as it is while its reading is the same, and a new
    /// line without one. A yes on a line with no steps is not kept.
    #[serde(default)]
    pub follow: Option<bool>,
    #[serde(default)]
    pub kind: Option<WeekPlanKind>,
    /// The last day, inclusive. An add with none on a dated entry ends on its
    /// day, except time away, which is then still going.
    /// Unit: iso_date.
    #[serde(default)]
    pub end_day: Option<String>,
    /// Local `HH:MM`.
    #[serde(default)]
    pub starts_at: Option<String>,
    /// Unit: second.
    #[serde(default)]
    pub planned_seconds: Option<f64>,
    /// Unit: metre.
    #[serde(default)]
    pub planned_metres: Option<f64>,
    /// Unit: tss.
    #[serde(default)]
    pub target_load: Option<f64>,
    #[serde(default)]
    pub note: Option<String>,
    /// An entry's workout to copy into the line. In an edit the line's own
    /// changes nothing, and `clear` takes the workout off.
    #[serde(default)]
    pub workout_id: Option<String>,
    #[serde(default)]
    pub priority: Option<WeekPlanPriority>,
    /// Unit: second.
    #[serde(default)]
    pub goal_seconds: Option<f64>,
    #[serde(default)]
    pub series_id: Option<String>,
    #[serde(default)]
    pub only_in_veloq: Option<bool>,
}

/// A write to the week plan.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanCommand")]
pub enum WeekPlanCommand {
    /// Add a line at the end of its week.
    Add { draft: WeekPlanDraft },
    /// Change a line's text, sport, saved workout, week or day, any field the
    /// draft sets, and empty the fields `clear` names. The activities that
    /// answered it stay paired.
    Edit {
        id: String,
        draft: WeekPlanDraft,
        clear: Vec<WeekPlanField>,
    },
    /// Take a line off the list, with every pair that names it.
    Remove { id: String },
    /// Put lines back exactly as a write's `before` answered them. Their pairs
    /// come back through [`WeekPlanCommand::AssignMany`].
    Restore { lines: Vec<WeekPlanLine> },
    /// Move a dated line by a number of days, into another week when it
    /// crosses one. With `with_later` the dated lines after it move too, all
    /// but those already recorded from.
    Move {
        id: String,
        days: i32,
        with_later: bool,
    },
    /// Move entries to a week and a day of it, or to any day of it with
    /// `day` none. A span keeps its length. Refused whole when the week is full.
    MoveTo {
        ids: Vec<String>,
        /// Any day of the week.
        /// Unit: iso_date.
        week: String,
        /// Unit: iso_date.
        day: Option<String>,
    },
    /// Copy entries to each of the days, as entries of their own: no pair,
    /// no link to an activity and no repeat. An equal entry already there is
    /// left out.
    CopyTo {
        ids: Vec<String>,
        /// Unit: iso_date.
        days: Vec<String>,
    },
    /// Move whole weeks by a number of weeks, with everything the athlete
    /// wrote in them but the entries an activity answered.
    MoveWeeks {
        /// Any day of each week.
        /// Unit: iso_date.
        weeks: Vec<String>,
        /// Unit: week.
        by: i32,
    },
    /// Copy whole weeks, the first onto `to` and the rest the same distance
    /// on: sessions and dated notes only, each without pair, link or repeat.
    CopyWeeks {
        /// Unit: iso_date.
        weeks: Vec<String>,
        /// Any day of the week the first one lands on.
        /// Unit: iso_date.
        to: String,
    },
    /// Add the drafts a fill offered for `week`, in one transaction, leaving
    /// out any already on the list.
    Fill {
        week: String,
        drafts: Vec<WeekPlanDraft>,
    },
    /// Pair the activity recorded from a line with it, as a recording. A line
    /// that is not on the list is refused.
    Record { id: String, activity_id: String },
    /// Say an activity answered an entry: a line, or an event the source sent.
    /// It leaves any entry it answered before. A line that is not on the list
    /// is refused.
    Assign {
        activity_id: String,
        owner: crate::persistence::calendar::FfiPlanOwner,
        entry: String,
    },
    /// Add a line and pair the activity with it, as one change. The line is
    /// the draft as given, so a figure the draft leaves out stays blank.
    AddFor {
        activity_id: String,
        draft: WeekPlanDraft,
    },
    /// Take the athlete's word on an activity back, so the source's pairing
    /// reads again.
    Clear { activity_id: String },
    /// Say an activity was in no plan, whatever the source pairs it with.
    Part { activity_id: String },
    /// Write each pair as given: several activities at once, or a write's
    /// `pairs_before` put back.
    AssignMany {
        pairs: Vec<crate::persistence::plan_pairs::PlanPair>,
    },
    /// Answer past entries with the activities the athlete ticked, as their
    /// own word. Each pair names an activity and an entry. Anything answered
    /// since the page read is refused with nothing written, and named in the
    /// message. `today` is the athlete's local day.
    AssignOpen {
        pairs: Vec<crate::persistence::plan_pairs::PlanPair>,
        /// Unit: iso_date.
        today: String,
    },
    /// Take the saved workout each line's copy came from, as it stands now,
    /// into each line named. Only a line still to come and not answered by an
    /// activity: any other is refused, with nothing changed. `today` is the
    /// athlete's local day.
    Refresh {
        ids: Vec<String>,
        /// Unit: iso_date.
        today: String,
    },
    /// Mark days away: one `away` entry from the draft's day to its last day,
    /// or still going with none, and `inside` for the athlete's open entries
    /// in those days. One change, so one Undo.
    TimeOff {
        draft: WeekPlanDraft,
        inside: TimeOffInside,
    },
    /// Give an endurance line its own workout of steps, read from `body`
    /// (versioned JSON), in place of the one it held. Its link to a saved
    /// workout is dropped, since it is no longer that one.
    Steps { id: String, body: String },
    /// Add a run, ride or swim line that holds the steps in `body` (versioned
    /// JSON), as one change, so one Undo takes the line and its workout away.
    AddSteps { draft: WeekPlanDraft, body: String },
    /// Repeat a session every week or every second week, for `weeks` weeks
    /// (52 at most), on `days` (0 is Monday) as well as its own day. With `id`
    /// that entry becomes the first of the series and `draft` is ignored.
    /// Each entry is its own, with its own workout, and they share a series.
    /// Refused whole when a week would be full. An equal entry already on a
    /// day is still added.
    Repeat {
        id: Option<String>,
        draft: WeekPlanDraft,
        every: u32,
        days: Vec<u32>,
        weeks: u32,
    },
    /// [`WeekPlanCommand::Edit`] on the entry and on the later ones of its
    /// series, which take only the fields that changed. `today` is the
    /// athlete's local day.
    EditSeries {
        id: String,
        draft: WeekPlanDraft,
        clear: Vec<WeekPlanField>,
        /// Unit: iso_date.
        today: String,
    },
    /// [`WeekPlanCommand::Move`] on the entry and the later ones of its
    /// series, each by the same number of days. An entry on no day moves by
    /// the whole weeks in `days`.
    MoveSeries {
        id: String,
        days: i32,
        /// Unit: iso_date.
        today: String,
    },
    /// [`WeekPlanCommand::Remove`] on the entry and the later ones of its series.
    RemoveSeries {
        id: String,
        /// Unit: iso_date.
        today: String,
    },
    /// [`WeekPlanCommand::Steps`] on the entry and the later ones of its series.
    StepsSeries {
        id: String,
        body: String,
        /// Unit: iso_date.
        today: String,
    },
    /// Change an event a source sent, in Veloq only: the source's event is
    /// never touched, and the change is drawn in its place. A field `restore`
    /// names goes back to the event's own. Refused for an illness or injury
    /// mark, and for a kind only shown.
    StandIn {
        event_id: String,
        change: crate::persistence::plan_stand_ins::StandInChange,
        restore: Vec<crate::persistence::plan_stand_ins::StandInField>,
    },
    /// Hide an event a source sent, in Veloq only. It is in no read and no
    /// total until the change is undone or taken away.
    Hide { event_id: String },
    /// Delete an event a source sent, on the source. It is hidden in Veloq at
    /// once and its deletion is owed: the pass sends it by id once the Undo
    /// has gone. Refused while the exchange is off and for an event that may
    /// not be changed there. The Undo before it is sent drops the debt.
    DeleteEvent { event_id: String },
    /// Take every change made in Veloq to an event a source sent, so it is
    /// drawn as the source holds it.
    UseOriginal { event_id: String },
    /// Say an own entry and a received event are the same session. Nothing
    /// is sent and no text moves. Refused when either already has a link.
    Same { line_id: String, event_id: String },
    /// Say an own entry is not the same as the event it was said to be.
    NotSame { line_id: String },
    /// Lay the saved plan `id` on weeks from `anchor`: each of its entries a
    /// new entry with a workout row of its own. It only adds, leaving out an
    /// entry equal to one already there, and is refused whole, naming the
    /// week, when a week would be over full.
    UsePlan { id: String, anchor: PlanAnchor },
    /// Choose the route or section the athlete means to do a planned session
    /// or race on, or take the choice off with `place` none. Refused for an
    /// entry that is not a held session or race, and for a place not held.
    Place {
        owner: crate::persistence::calendar::FfiPlanOwner,
        entry: String,
        place: Option<crate::persistence::plan_places::PlaceRef>,
    },
}

/// What a write did: the lines it touched as they stood before, and as they
/// stand after. A line added has no before, a line removed no after. The same
/// for the athlete's pairs of every activity it touched: an activity with no
/// row before, or none after, is missing from that side.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanChange")]
pub struct WeekPlanChange {
    pub before: Vec<WeekPlanLine>,
    pub after: Vec<WeekPlanLine>,
    pub pairs_before: Vec<crate::persistence::plan_pairs::PlanPair>,
    pub pairs_after: Vec<crate::persistence::plan_pairs::PlanPair>,
    /// The athlete's changes to received events it touched, as they stood
    /// before and after. An event with no change on one side is missing from
    /// that side.
    pub stand_ins_before: Vec<crate::persistence::plan_stand_ins::PlanStandIn>,
    pub stand_ins_after: Vec<crate::persistence::plan_stand_ins::PlanStandIn>,
    /// The entries the athlete said are a received event's same session, as
    /// they stood before and after. An entry with none on one side is missing
    /// from that side.
    pub same_before: Vec<crate::persistence::plan_links::SameMark>,
    pub same_after: Vec<crate::persistence::plan_links::SameMark>,
    /// The places chosen for the entries it touched, as they stood before and
    /// after. An entry with no choice on one side is missing from that side.
    pub places_before: Vec<crate::persistence::plan_places::PlanPlace>,
    pub places_after: Vec<crate::persistence::plan_places::PlanPlace>,
    /// Set by an Undo only: it brought back an entry whose deletion already
    /// went to intervals.icu, so the entry is sent there again as a new event.
    pub resent: bool,
}

/// Where a fill takes its lines from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanSource")]
pub enum WeekPlanSource {
    /// The week's own list of lines.
    Planned,
    /// The week's activities, each as a line.
    Done,
    /// What intervals.icu planned for the week, as the Plan screen shows it:
    /// a changed entry as changed and a hidden one not at all.
    Received,
}

/// A week a fill can copy from, with what it holds.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanFillWeek")]
pub struct WeekPlanFillWeek {
    /// The Monday of the week.
    /// Unit: iso_date.
    pub week: String,
    /// Lines on the week's list.
    /// Unit: count.
    pub planned: u32,
    /// Activities done in the week.
    /// Unit: count.
    pub done: u32,
    /// Sessions and dated notes the source planned in the week.
    /// Unit: count.
    pub received: u32,
}

/// What filling a week from another would add. Nothing is written.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanFill")]
pub struct WeekPlanFill {
    /// The Monday of the week the lines come from.
    /// Unit: iso_date.
    pub from_week: String,
    /// The Sunday of that week.
    /// Unit: iso_date.
    pub from_end: String,
    /// Whether the lines are that week's activities.
    pub from_activities: bool,
    /// The lines on offer, each on the same weekday of the week filled, none
    /// already on its list.
    pub lines: Vec<WeekPlanDraft>,
    /// The weeks a fill can copy from, newest first, each with what it holds,
    /// so a choice of week is offered beside the lines.
    pub weeks: Vec<WeekPlanFillWeek>,
}
