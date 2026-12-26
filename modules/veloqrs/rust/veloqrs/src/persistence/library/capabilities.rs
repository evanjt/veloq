//! The data a library can supply, by source kind.
//!
//! The one owner of which data kinds each source kind supplies, whether a
//! cleared ride comes back from it, and how it is pulled. A library's answer
//! is the sources connected now plus what the phone computes itself, so a
//! surface asks the answer and never a source kind by name.

use super::sources::{
    FfiLibrarySourceEntry, FfiSourceKind, FfiSourceRun, FfiSourceScheme, FfiSourceState,
};

/// One kind of data a library can hold or do.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiDataKind {
    /// The activity list.
    Activities,
    /// The count of activities a source holds, taken before a pull.
    Census,
    /// An activity's detail body.
    DetailBodies,
    /// An activity's intervals.
    Intervals,
    /// An activity's time series.
    Streams,
    /// The file an activity was recorded in.
    Originals,
    /// Daily wellness values.
    Wellness,
    /// Fitness, fatigue and form, which only a source gives.
    Fitness,
    /// The athlete's profile.
    Profile,
    /// Sport settings and zones.
    SportSettings,
    /// The training calendar.
    Calendar,
    /// Power and pace curves. A source gives its own; the phone computes them
    /// from the streams it holds when none does.
    Curves,
    /// Search over activities the source holds and the library does not.
    Search,
    /// Load scoring of a recorded ride, which only a source gives.
    RideScoring,
    /// The heart rate curve, always computed on the phone.
    HrCurve,
    /// Uploading a recording to the source, with the effort set after it and
    /// the read-back that follows.
    WriteBack,
    /// The source telling the phone something changed, without a pull.
    RemotePush,
    /// The phone telling the athlete something changed.
    LocalNotify,
    /// How the athlete felt, entered on an activity or a day.
    SelfReport,
    /// Per-activity figures beyond the streams: strain, heart rate recovery
    /// and weather.
    ActivityExtras,
}

/// What kind of thing a [`FfiDataKind`] is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DataClass {
    Read,
    Computed,
    Write,
    RemotePush,
    LocalNotify,
}

impl FfiDataKind {
    /// Every kind, in the order a library answers them.
    pub const ALL: [FfiDataKind; 20] = [
        FfiDataKind::Activities,
        FfiDataKind::Census,
        FfiDataKind::DetailBodies,
        FfiDataKind::Intervals,
        FfiDataKind::Streams,
        FfiDataKind::Originals,
        FfiDataKind::Wellness,
        FfiDataKind::Fitness,
        FfiDataKind::Profile,
        FfiDataKind::SportSettings,
        FfiDataKind::Calendar,
        FfiDataKind::Curves,
        FfiDataKind::Search,
        FfiDataKind::RideScoring,
        FfiDataKind::HrCurve,
        FfiDataKind::WriteBack,
        FfiDataKind::RemotePush,
        FfiDataKind::LocalNotify,
        FfiDataKind::SelfReport,
        FfiDataKind::ActivityExtras,
    ];

    pub const fn class(self) -> DataClass {
        match self {
            FfiDataKind::Fitness
            | FfiDataKind::Curves
            | FfiDataKind::RideScoring
            | FfiDataKind::HrCurve => DataClass::Computed,
            FfiDataKind::WriteBack => DataClass::Write,
            FfiDataKind::RemotePush => DataClass::RemotePush,
            FfiDataKind::LocalNotify => DataClass::LocalNotify,
            _ => DataClass::Read,
        }
    }
}

/// How a source's data reaches the library.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pull {
    /// The engine fetches it.
    Engine,
    /// The phone's platform hands it over.
    Platform,
    /// Nothing is pulled: the data arrives by an import or a recording.
    None,
}

/// What one source kind declares.
#[derive(Debug, Clone, Copy)]
pub struct Declaration {
    pub supplies: &'static [FfiDataKind],
    /// Whether the source sends a ride whole again after a clear.
    pub refills_cleared_ride: bool,
    pub pull: Pull,
}

use FfiDataKind as K;

/// What the phone computes itself, and the module that owns each: the
/// local curves and the heart rate curve. Load, fitness, fatigue and form
/// are never computed here: only a source that supplies them has them.
const VELOQ: &[FfiDataKind] = &[
    K::Curves,  // stats
    K::HrCurve, // stats
];

/// What a source kind supplies. A kind absent from `supplies` is not offered.
pub const fn declared(kind: FfiSourceKind) -> Declaration {
    match kind {
        FfiSourceKind::Intervals => Declaration {
            supplies: &[
                K::Activities,
                K::Census,
                K::DetailBodies,
                K::Intervals,
                K::Streams,
                K::Originals,
                K::Wellness,
                K::Fitness,
                K::Profile,
                K::SportSettings,
                K::Calendar,
                K::Curves,
                K::Search,
                K::WriteBack,
                K::RemotePush,
                K::SelfReport,
                K::ActivityExtras,
            ],
            refills_cleared_ride: true,
            pull: Pull::Engine,
        },
        FfiSourceKind::Garmin => Declaration {
            supplies: &[K::Activities, K::Originals, K::Wellness, K::LocalNotify],
            refills_cleared_ride: false,
            pull: Pull::Engine,
        },
        FfiSourceKind::Files => Declaration {
            supplies: &[K::Activities, K::Streams, K::Originals, K::Wellness],
            refills_cleared_ride: false,
            pull: Pull::None,
        },
        FfiSourceKind::Phone => Declaration {
            supplies: &[K::Activities, K::Streams, K::Originals],
            refills_cleared_ride: false,
            pull: Pull::None,
        },
        FfiSourceKind::HealthConnect => Declaration {
            supplies: &[K::Activities, K::Wellness],
            refills_cleared_ride: false,
            pull: Pull::Platform,
        },
        FfiSourceKind::AppleHealth => Declaration {
            supplies: &[K::Activities, K::Wellness],
            refills_cleared_ride: false,
            pull: Pull::Platform,
        },
    }
}

/// The source kinds whose declaration supplies `kind`, in declaration order.
pub fn suppliers_of(kind: FfiDataKind) -> impl Iterator<Item = FfiSourceKind> {
    FfiSourceKind::ALL
        .into_iter()
        .filter(move |&source| declared(source).supplies.contains(&kind))
}

/// Who answers a data kind in a library.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiAvailability {
    /// A connected source supplies it.
    Supplied,
    /// The phone computes it.
    Computed,
    /// Nothing in this library does.
    Absent,
}

/// One data kind and who answers it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDataCapability {
    pub kind: FfiDataKind,
    pub availability: FfiAvailability,
}

/// The credentials the engine holds now.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HeldCredentials {
    /// The intervals.icu credential.
    pub intervals: bool,
    /// The Garmin key.
    pub garmin: bool,
}

impl HeldCredentials {
    /// Whether a source of `kind` can sign in. A kind with no credential
    /// always can.
    pub const fn covers(self, kind: FfiSourceKind) -> bool {
        match kind {
            FfiSourceKind::Intervals => self.intervals,
            FfiSourceKind::Garmin => self.garmin,
            FfiSourceKind::Files
            | FfiSourceKind::Phone
            | FfiSourceKind::HealthConnect
            | FfiSourceKind::AppleHealth => true,
        }
    }
}

/// Settles each source's state: removed, sign-in needed, or connected.
pub fn apply_credentials(sources: &mut [FfiLibrarySourceEntry], held: HeldCredentials) {
    for source in sources {
        source.state = if !source.enabled {
            FfiSourceState::Removed
        } else if held.covers(source.kind) {
            FfiSourceState::Connected
        } else {
            FfiSourceState::SignInNeeded
        };
    }
}

/// Whether `source` supplies `kind`: what its kind declares, narrowed by how
/// it signs in. Push needs an OAuth token, the only proof of the athlete the
/// push server takes, and a source that can push can raise an alert.
fn supplies(source: &FfiLibrarySourceEntry, kind: FfiDataKind) -> bool {
    let declares = declared(source.kind).supplies.contains(&kind);
    match kind {
        FfiDataKind::RemotePush => declares && source.scheme == Some(FfiSourceScheme::Oauth),
        FfiDataKind::LocalNotify => declares || supplies(source, FfiDataKind::RemotePush),
        _ => declares,
    }
}

/// What a library answers: every data kind, from the connected sources and
/// what the phone computes. A source supplying a computed kind wins it. A
/// source that needs sign-in supplies nothing until it has its credential.
pub fn library_capabilities(sources: &[FfiLibrarySourceEntry]) -> Vec<FfiDataCapability> {
    FfiDataKind::ALL
        .iter()
        .map(|&kind| {
            let supplied = sources
                .iter()
                .filter(|source| source.state == FfiSourceState::Connected)
                .any(|source| supplies(source, kind));
            let availability = if supplied {
                FfiAvailability::Supplied
            } else if VELOQ.contains(&kind) {
                FfiAvailability::Computed
            } else {
                FfiAvailability::Absent
            };
            FfiDataCapability { kind, availability }
        })
        .collect()
}

/// When the athlete hears that something changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiNotifyTiming {
    /// The source pushes, so the alert comes as the change happens.
    Push,
    /// The phone finds out when the app next opens or runs in the background.
    OnOpen,
    /// Nothing tells the athlete.
    None,
}

/// What one set of sources brings: every data kind and when changes are told.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSourceSet {
    pub rows: Vec<FfiDataCapability>,
    pub notify: FfiNotifyTiming,
}

/// When a set of connected sources tells the athlete of a change, read from
/// the answers for push and for a local alert.
fn notify_timing(rows: &[FfiDataCapability]) -> FfiNotifyTiming {
    let supplied = |kind| {
        rows.iter()
            .any(|c| c.kind == kind && c.availability == FfiAvailability::Supplied)
    };
    if supplied(FfiDataKind::RemotePush) {
        FfiNotifyTiming::Push
    } else if supplied(FfiDataKind::LocalNotify) {
        FfiNotifyTiming::OnOpen
    } else {
        FfiNotifyTiming::None
    }
}

/// What `sources` bring, answered as [`library_capabilities`] does.
pub fn source_set(sources: &[FfiLibrarySourceEntry]) -> FfiSourceSet {
    let rows = library_capabilities(sources);
    let notify = notify_timing(&rows);
    FfiSourceSet { rows, notify }
}

/// When a source's new data reaches the library.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiUpdateTiming {
    /// The source pushes a change as it happens.
    Push,
    /// The phone reads its health store when the app opens or wakes.
    Open,
    /// The engine pulls the source on a refresh, when the app opens, or when it wakes.
    Pull,
    /// Nothing reads it: it arrives by an import or a recording.
    None,
}

/// The data kinds `source` supplies once connected, in kind order. What its
/// kind declares, narrowed by how it signs in, as [`library_capabilities`] reads it.
pub fn brings(source: &FfiLibrarySourceEntry) -> Vec<FfiDataKind> {
    FfiDataKind::ALL
        .into_iter()
        .filter(|&kind| supplies(source, kind))
        .collect()
}

/// When `source`'s new data reaches the library. A source that pushes tells the
/// phone as it changes; otherwise the way its kind is read decides it.
pub fn update_timing(source: &FfiLibrarySourceEntry) -> FfiUpdateTiming {
    if supplies(source, FfiDataKind::RemotePush) {
        return FfiUpdateTiming::Push;
    }
    match declared(source.kind).pull {
        Pull::Engine => FfiUpdateTiming::Pull,
        Pull::Platform => FfiUpdateTiming::Open,
        Pull::None => FfiUpdateTiming::None,
    }
}

/// A source of `kind` signed in by `scheme`, as it would stand once added.
pub fn hypothetical_source(
    kind: FfiSourceKind,
    scheme: Option<FfiSourceScheme>,
) -> FfiLibrarySourceEntry {
    FfiLibrarySourceEntry {
        kind,
        scheme,
        account_ref: None,
        enabled: true,
        needs_access: false,
        state: FfiSourceState::Connected,
        added_at: 0.0,
        removed_at: None,
        last_success_at: None,
        last_error: None,
        last_error_reason: None,
        run: FfiSourceRun::Idle,
    }
}

/// A source kind and how it signs in.
type SourceChoice = (FfiSourceKind, Option<FfiSourceScheme>);

/// What each set of sources brings, with no database: each set is a list of
/// source kinds and how they sign in, all connected.
pub fn compare_sources(sets: &[&[SourceChoice]]) -> Vec<FfiSourceSet> {
    sets.iter()
        .map(|set| {
            let sources: Vec<_> = set
                .iter()
                .map(|&(kind, scheme)| hypothetical_source(kind, scheme))
                .collect();
            source_set(&sources)
        })
        .collect()
}

/// A way of starting a library the first screen offers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiStart {
    /// intervals.icu, signed in by OAuth.
    Intervals,
    /// A Garmin Personal key.
    Garmin,
    /// intervals.icu by OAuth and a Garmin Personal key.
    Both,
    /// Activity files, with no account.
    Files,
    /// The phone's own health store: Health Connect or Apple Health.
    PlatformStore,
    /// Recordings made on this phone, with no account.
    Record,
}

/// What one start brings.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStartSet {
    pub start: FfiStart,
    pub set: FfiSourceSet,
}

/// What each start brings, answered before any library exists. `platform_store`
/// is the health store this phone has, if any; with none, that start is not
/// listed.
#[uniffi::export]
pub fn compare_starts(platform_store: Option<FfiSourceKind>) -> Vec<FfiStartSet> {
    let intervals = (FfiSourceKind::Intervals, Some(FfiSourceScheme::Oauth));
    let garmin = (FfiSourceKind::Garmin, Some(FfiSourceScheme::PersonalKey));
    let mut starts: Vec<(FfiStart, Vec<SourceChoice>)> = vec![
        (FfiStart::Record, vec![(FfiSourceKind::Phone, None)]),
        (FfiStart::Intervals, vec![intervals]),
        (FfiStart::Garmin, vec![garmin]),
        (FfiStart::Both, vec![intervals, garmin]),
        (FfiStart::Files, vec![(FfiSourceKind::Files, None)]),
    ];
    if let Some(kind) = platform_store {
        starts.push((FfiStart::PlatformStore, vec![(kind, None)]));
    }
    let sets: Vec<&[_]> = starts.iter().map(|(_, set)| set.as_slice()).collect();
    let compared = compare_sources(&sets);
    starts
        .iter()
        .zip(compared)
        .map(|((start, _), set)| FfiStartSet { start: *start, set })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn availability(set: &FfiSourceSet, kind: FfiDataKind) -> FfiAvailability {
        set.rows
            .iter()
            .find(|row| row.kind == kind)
            .expect("every kind is answered")
            .availability
    }

    #[test]
    fn sources_without_intervals_name_no_load_or_fitness() {
        let sets = compare_sources(&[
            &[(FfiSourceKind::Garmin, None)],
            &[(FfiSourceKind::Files, None)],
            &[(FfiSourceKind::Phone, None)],
            &[(FfiSourceKind::HealthConnect, None)],
        ]);
        for set in &sets {
            for kind in [FfiDataKind::Fitness, FfiDataKind::RideScoring] {
                assert_eq!(availability(set, kind), FfiAvailability::Absent, "{kind:?}");
            }
        }
    }

    #[test]
    fn update_timing_follows_how_each_source_arrives() {
        let cases = [
            (
                (FfiSourceKind::Intervals, Some(FfiSourceScheme::Oauth)),
                FfiUpdateTiming::Push,
            ),
            (
                (FfiSourceKind::Intervals, Some(FfiSourceScheme::ApiKey)),
                FfiUpdateTiming::Pull,
            ),
            (
                (FfiSourceKind::Garmin, Some(FfiSourceScheme::PersonalKey)),
                FfiUpdateTiming::Pull,
            ),
            ((FfiSourceKind::HealthConnect, None), FfiUpdateTiming::Open),
            ((FfiSourceKind::Files, None), FfiUpdateTiming::None),
        ];
        for ((kind, scheme), timing) in cases {
            let source = hypothetical_source(kind, scheme);
            assert_eq!(update_timing(&source), timing, "{kind:?}");
        }
    }

    #[test]
    fn only_oauth_intervals_brings_pushed_changes() {
        let oauth = hypothetical_source(FfiSourceKind::Intervals, Some(FfiSourceScheme::Oauth));
        let key = hypothetical_source(FfiSourceKind::Intervals, Some(FfiSourceScheme::ApiKey));
        assert!(brings(&oauth).contains(&FfiDataKind::RemotePush));
        assert!(!brings(&key).contains(&FfiDataKind::RemotePush));
        assert!(brings(&key).contains(&FfiDataKind::Activities));
    }

    #[test]
    fn intervals_supplies_fitness() {
        let sets = compare_sources(&[&[(FfiSourceKind::Intervals, Some(FfiSourceScheme::Oauth))]]);
        assert_eq!(
            availability(&sets[0], FfiDataKind::Fitness),
            FfiAvailability::Supplied
        );
    }
}
