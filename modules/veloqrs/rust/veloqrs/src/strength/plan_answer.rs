//! The plan entry a live lift answers.
//!
//! Two facts stay apart on the session. One is the entry it was started from: `paired_event_id`
//! for an event the source sent, `line_id` for a line of the week plan. The other is the entry it
//! answers, which the review may change or drop. The second is empty until the athlete chooses,
//! and the lift then answers the entry it was started from.

use crate::persistence::calendar::FfiPlanOwner;
use crate::persistence::plan_pairs::FfiPairOrigin;

/// A choice made in a lift's review: an entry of one plan, or none.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiPlanAnswer {
    /// An entry of one plan. `key` is the line's id, or the received event's id as text.
    Entry { owner: FfiPlanOwner, key: String },
    /// The lift answered no entry.
    None,
}

const NONE_STORED: &str = "none";
const ATHLETE_PREFIX: &str = "athlete:";
const SOURCE_PREFIX: &str = "source:";

impl FfiPlanAnswer {
    /// The answer as the `plan_answer` column holds it.
    pub(crate) fn stored(&self) -> String {
        match self {
            Self::None => NONE_STORED.to_string(),
            Self::Entry {
                owner: FfiPlanOwner::Athlete,
                key,
            } => format!("{ATHLETE_PREFIX}{key}"),
            Self::Entry {
                owner: FfiPlanOwner::Source,
                key,
            } => format!("{SOURCE_PREFIX}{key}"),
        }
    }

    /// Reads the column back. Anything malformed reads as no choice, so the lift answers the entry
    /// it was started from.
    pub(crate) fn parse(stored: &str) -> Option<Self> {
        if stored == NONE_STORED {
            return Some(Self::None);
        }
        let (owner, key) = if let Some(key) = stored.strip_prefix(ATHLETE_PREFIX) {
            (FfiPlanOwner::Athlete, key)
        } else {
            (FfiPlanOwner::Source, stored.strip_prefix(SOURCE_PREFIX)?)
        };
        let key = key.trim();
        (!key.is_empty()).then(|| Self::Entry {
            owner,
            key: key.to_string(),
        })
    }

    /// A choice the review may keep: an entry with no key is refused.
    pub(crate) fn is_valid(&self) -> bool {
        match self {
            Self::None => true,
            Self::Entry { key, .. } => !key.trim().is_empty(),
        }
    }
}

/// What a lift's save writes for its activity.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlanWrite {
    /// The activity answered this entry.
    Assign {
        owner: FfiPlanOwner,
        key: String,
        origin: FfiPairOrigin,
    },
    /// The activity was in no plan, so the source's pairing cannot bring one back.
    Part,
}

/// The entry a lift was started from, or `None` for one started from nothing. A line wins over
/// an event, as the start reads it.
pub(crate) fn started_from(
    paired_event_id: Option<i64>,
    line_id: Option<&str>,
) -> Option<FfiPlanAnswer> {
    if let Some(line) = line_id.filter(|line| !line.is_empty()) {
        return Some(FfiPlanAnswer::Entry {
            owner: FfiPlanOwner::Athlete,
            key: line.to_string(),
        });
    }
    paired_event_id.map(|event| FfiPlanAnswer::Entry {
        owner: FfiPlanOwner::Source,
        key: event.to_string(),
    })
}

/// The answer the lift stands on: the athlete's choice, else the entry it was started from.
fn standing(
    chosen: Option<&FfiPlanAnswer>,
    started: Option<&FfiPlanAnswer>,
) -> Option<FfiPlanAnswer> {
    chosen.or(started).cloned()
}

/// The event number the recording carries to the source: only the received event the lift was
/// started from, and only while it is still the entry answered. Any other choice, or none, sends
/// no number.
pub(crate) fn sent_event(
    chosen: Option<&FfiPlanAnswer>,
    paired_event_id: Option<i64>,
    line_id: Option<&str>,
) -> Option<i64> {
    let event = paired_event_id?;
    let started = started_from(paired_event_id, line_id);
    let from_event = FfiPlanAnswer::Entry {
        owner: FfiPlanOwner::Source,
        key: event.to_string(),
    };
    (standing(chosen, started.as_ref()) == Some(from_event)).then_some(event)
}

/// What to write for the saved activity. The origin is `Recording` for the entry the lift was
/// started from and `Athlete` for any other. None after starting from an entry parts the
/// activity. None from nothing writes nothing.
pub(crate) fn plan_write(
    chosen: Option<&FfiPlanAnswer>,
    paired_event_id: Option<i64>,
    line_id: Option<&str>,
) -> Option<PlanWrite> {
    let started = started_from(paired_event_id, line_id);
    match standing(chosen, started.as_ref())? {
        FfiPlanAnswer::None => started.map(|_| PlanWrite::Part),
        FfiPlanAnswer::Entry { owner, key } => {
            let from_start = started.as_ref().is_some_and(|started| {
                *started
                    == FfiPlanAnswer::Entry {
                        owner,
                        key: key.clone(),
                    }
            });
            Some(PlanWrite::Assign {
                owner,
                key,
                origin: if from_start {
                    FfiPairOrigin::Recording
                } else {
                    FfiPairOrigin::Athlete
                },
            })
        }
    }
}
