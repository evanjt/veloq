//! What the engine heard from the watch, what the phone's link knows, and where the link stands.

use super::*;

/// What the engine heard from the watch since it opened, in memory only. Times
/// are the phone's clock when each message arrived.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct WatchHeard {
    /// When the latest message of any kind arrived.
    pub at: Option<i64>,
    /// The field's latest hello and when it arrived.
    pub hello: Option<(i64, Hello)>,
}

impl WatchHeard {
    /// A message of any kind arrived at `now`.
    pub fn message(&mut self, now: i64) {
        self.at = Some(now);
    }

    /// The field's hello arrived at `now`.
    pub fn hello(&mut self, hello: Hello, now: i64) {
        if !hello.is_lift_screen() {
            return;
        }
        self.message(now);
        self.hello = Some((now, hello));
    }
}

/// The link's own state, as the phone's side of it reports it.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, Deserialize, uniffi::Enum,
)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchLinkPhase")]
pub enum LinkPhase {
    /// No Garmin Connect, or its library failed or shut down.
    Unavailable,
    #[default]
    Stopped,
    Starting,
    /// The link is up and no watch is connected.
    NoWatch,
    Connected,
}

/// What only the phone's link knows. A fact the link cannot give yet is
/// `None`, and the status never guesses it. Times are epoch seconds on the
/// phone's clock.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchLinkFacts")]
pub struct LinkFacts {
    pub phase: LinkPhase,
    /// Whether Garmin Connect is on the phone.
    pub garmin_connect_installed: Option<bool>,
    pub watch_name: Option<String>,
    /// Whether the connected watch has the lift field, read at the connect. A field
    /// heard since the connect is installed whatever this says.
    pub lift_field_installed: Option<bool>,
    /// When every message the watch was owed last went through, `None` while
    /// one the watch did not take is owed again.
    /// Unit: epoch_second.
    pub delivered_at: Option<WholeNumber>,
    /// When the link last became connected.
    /// Unit: epoch_second.
    pub connected_at: Option<WholeNumber>,
    /// The phone's clock now, which ends the wait for the field's answer to a new
    /// connect. `None` never waits.
    /// Unit: epoch_second.
    pub now: Option<WholeNumber>,
    /// Whether the grant that finds nearby devices is held.
    pub nearby_granted: Option<bool>,
    /// Whether Android kept the link held through the phone locking when it
    /// started. `None` where that grant does not apply, or before the link has
    /// started.
    pub held_locked: Option<bool>,
}

/// Where the link stands, in the order an athlete meets the stages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchStage")]
pub enum WatchStage {
    GarminConnectMissing,
    /// Garmin Connect is there and its library did not start.
    GarminConnectNotAnswering,
    Starting,
    /// No watch is in reach and none was heard.
    NoWatch,
    /// The watch is connected without the lift screen.
    FieldNotInstalled,
    /// The watch is connected and the lift screen has not spoken since.
    FieldNotOpen,
    /// The lift screen is open and no lift is live.
    OpenNoLift,
    /// The lift screen is open and the live plan is not known to be on it.
    PlanOnItsWay,
    /// The live plan is on the watch.
    PlanOnWatch,
    /// The watch was heard and is out of reach now.
    WatchGone,
    /// The lift screen is open and speaks another version than this phone
    /// reads, so it needs an update.
    FieldNeedsUpdate,
}

/// The one thing the athlete can do about a stage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchAction")]
pub enum WatchAction {
    /// Nothing the athlete can do helps, or nothing is needed.
    Nothing,
    SendPlanAgain,
    TryAgain,
    AllowNearby,
    HowToAddScreens,
}

/// The link's status, as the lift's mark and Settings both show it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchStatus")]
pub struct WatchStatus {
    pub stage: WatchStage,
    pub action: WatchAction,
    /// When the watch was last heard, by the phone's clock.
    /// Unit: epoch_second.
    pub last_heard_at: Option<WholeNumber>,
    /// The lift screen has spoken since the link last connected.
    pub field_open: bool,
    /// The plan on the watch is the live one. False with no lift live.
    pub plan_on_watch: bool,
    /// The lift screen's version, from its latest hello.
    pub field_version: Option<String>,
    pub watch_name: Option<String>,
}

/// How long a new connect waits for the field's answer to the phone's hello, in seconds. A field
/// open all along says nothing of its own then, so silence this short is not a closed field.
const HELLO_WAIT_SECONDS: i64 = 6;

/// Whether the link connected so lately that the field may still be answering.
fn awaiting_hello(facts: &LinkFacts) -> bool {
    facts
        .connected_at
        .zip(facts.now)
        .is_some_and(|(connected, now)| (0..HELLO_WAIT_SECONDS).contains(&(now.0 - connected.0)))
}

/// Whether the open field holds the live plan. A hello naming the live plan
/// says so. A hello naming another plan, or none, says not, unless the plan
/// went after it. With neither, the plan is held once every part was delivered and the
/// field has spoken since.
fn plan_held(facts: &LinkFacts, heard: &WatchHeard, live: &HeldPlan) -> bool {
    let delivered = facts.delivered_at.map(i64::from);
    match &heard.hello {
        Some((
            _,
            Hello {
                holds: Some(held), ..
            },
        )) if held == live => true,
        Some((at, Hello { holds: Some(_), .. } | Hello { holds: None, .. }))
            if delivered.is_none_or(|d| *at >= d) =>
        {
            false
        }
        _ => delivered.zip(heard.at).is_some_and(|(d, h)| h >= d),
    }
}

/// Whether the field's latest hello is of a later version than this phone
/// reads.
fn heard_newer(heard: &WatchHeard) -> bool {
    heard.hello.as_ref().is_some_and(|(_, hello)| hello.newer)
}

/// The link's status from what the phone's link knows, what the engine heard
/// from the watch, and the live lift's plan, `None` with no lift live.
pub fn watch_status(facts: &LinkFacts, heard: &WatchHeard, live: Option<&HeldPlan>) -> WatchStatus {
    let field_open = facts.phase == LinkPhase::Connected
        && facts
            .connected_at
            .zip(heard.at)
            .is_some_and(|(connected, at)| at >= connected.0);
    let plan_on_watch = field_open && live.is_some_and(|live| plan_held(facts, heard, live));
    let reach = if facts.nearby_granted == Some(false) {
        WatchAction::AllowNearby
    } else {
        WatchAction::TryAgain
    };
    // Linked without the grant that keeps the link with the phone locked, the
    // stage holds and the one action asks for nearby devices. The grant's own
    // reading decides when it is known, and the link's start when it is not.
    let ungranted = facts
        .nearby_granted
        .map_or(facts.held_locked == Some(false), |granted| !granted);
    let linked = if ungranted {
        WatchAction::AllowNearby
    } else {
        WatchAction::Nothing
    };
    let (stage, action) = match facts.phase {
        LinkPhase::Unavailable if facts.garmin_connect_installed == Some(true) => {
            (WatchStage::GarminConnectNotAnswering, WatchAction::TryAgain)
        }
        LinkPhase::Unavailable => (WatchStage::GarminConnectMissing, WatchAction::Nothing),
        LinkPhase::Stopped | LinkPhase::Starting => (WatchStage::Starting, WatchAction::Nothing),
        LinkPhase::NoWatch if heard.at.is_some() => (WatchStage::WatchGone, reach),
        LinkPhase::NoWatch => (WatchStage::NoWatch, reach),
        LinkPhase::Connected if facts.lift_field_installed == Some(false) && !field_open => {
            (WatchStage::FieldNotInstalled, WatchAction::HowToAddScreens)
        }
        LinkPhase::Connected if field_open && heard_newer(heard) => {
            (WatchStage::FieldNeedsUpdate, WatchAction::Nothing)
        }
        LinkPhase::Connected if !field_open && awaiting_hello(facts) => {
            (WatchStage::Starting, WatchAction::Nothing)
        }
        LinkPhase::Connected => match live {
            None if field_open => (WatchStage::OpenNoLift, linked),
            None => (WatchStage::FieldNotOpen, WatchAction::Nothing),
            Some(_) if plan_on_watch => (WatchStage::PlanOnWatch, linked),
            Some(_) if field_open => (WatchStage::PlanOnItsWay, WatchAction::SendPlanAgain),
            Some(_) => (WatchStage::FieldNotOpen, WatchAction::SendPlanAgain),
        },
    };
    WatchStatus {
        stage,
        action,
        last_heard_at: heard.at.map(WholeNumber),
        field_open,
        plan_on_watch: stage == WatchStage::PlanOnWatch,
        field_version: heard
            .hello
            .as_ref()
            .and_then(|(_, hello)| hello.version.clone()),
        watch_name: facts.watch_name.clone(),
    }
}
