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
    /// Fitness, fatigue and form. A source gives its own figures; the phone
    /// folds them from the activities when none does.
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
    /// Scoring of a recorded ride, always computed on the phone.
    RideScoring,
    /// The heart rate curve, always computed on the phone.
    HrCurve,
    /// Writing an edit back to the source.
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
/// fitness fold, ride scoring, the local curves and the heart rate curve.
const VELOQ: &[FfiDataKind] = &[
    K::Fitness,     // stats::fitness
    K::RideScoring, // metrics
    K::Curves,      // stats
    K::HrCurve,     // stats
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
            supplies: &[K::Activities, K::Streams, K::Originals],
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

    fn held(intervals: bool, garmin: bool) -> HeldCredentials {
        HeldCredentials { intervals, garmin }
    }

    fn with_credentials(
        mut sources: Vec<FfiLibrarySourceEntry>,
        credentials: HeldCredentials,
    ) -> Vec<FfiLibrarySourceEntry> {
        apply_credentials(&mut sources, credentials);
        sources
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn intervals_enabled_without_a_credential_needs_sign_in_and_offers_no_pull_or_write() {
        let lib = with_credentials(
            vec![source(FfiSourceKind::Intervals, true)],
            held(false, false),
        );
        assert_eq!(lib[0].state, FfiSourceState::SignInNeeded);
        assert_eq!(answer(&lib, K::WriteBack), FfiAvailability::Absent);
        assert_eq!(answer(&lib, K::Activities), FfiAvailability::Absent);
        assert_eq!(answer(&lib, K::RemotePush), FfiAvailability::Absent);
        assert_eq!(answer(&lib, K::Fitness), FfiAvailability::Computed);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn intervals_enabled_with_its_credential_is_connected_and_offers_write_back() {
        let lib = with_credentials(
            vec![source(FfiSourceKind::Intervals, true)],
            held(true, false),
        );
        assert_eq!(lib[0].state, FfiSourceState::Connected);
        assert_eq!(answer(&lib, K::WriteBack), FfiAvailability::Supplied);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_source_with_no_credential_is_connected_whenever_enabled() {
        let lib = with_credentials(
            vec![
                source(FfiSourceKind::Files, true),
                source(FfiSourceKind::Phone, true),
                source(FfiSourceKind::HealthConnect, true),
                source(FfiSourceKind::AppleHealth, true),
            ],
            held(false, false),
        );
        assert!(lib.iter().all(|s| s.state == FfiSourceState::Connected));
        assert_eq!(answer(&lib, K::Activities), FfiAvailability::Supplied);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn health_connect_supplies_wellness() {
        let lib = [source(FfiSourceKind::HealthConnect, true)];
        assert_eq!(answer(&lib, K::Wellness), FfiAvailability::Supplied);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn garmin_enabled_without_its_key_needs_sign_in_and_the_other_credential_does_not_help() {
        let lib = with_credentials(vec![source(FfiSourceKind::Garmin, true)], held(true, false));
        assert_eq!(lib[0].state, FfiSourceState::SignInNeeded);
        assert_eq!(answer(&lib, K::Wellness), FfiAvailability::Absent);
        let lib = with_credentials(vec![source(FfiSourceKind::Garmin, true)], held(false, true));
        assert_eq!(lib[0].state, FfiSourceState::Connected);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_removed_source_stays_removed_whatever_credential_is_held() {
        let lib = with_credentials(
            vec![source(FfiSourceKind::Intervals, false)],
            held(true, true),
        );
        assert_eq!(lib[0].state, FfiSourceState::Removed);
    }

    fn source(kind: FfiSourceKind, enabled: bool) -> FfiLibrarySourceEntry {
        FfiLibrarySourceEntry {
            kind,
            scheme: None,
            account_ref: None,
            enabled,
            needs_access: false,
            state: if enabled {
                FfiSourceState::Connected
            } else {
                FfiSourceState::Removed
            },
            added_at: 0.0,
            removed_at: None,
            last_success_at: None,
            last_error: None,
            last_error_reason: None,
            run: FfiSourceRun::Idle,
        }
    }

    fn answer(sources: &[FfiLibrarySourceEntry], kind: FfiDataKind) -> FfiAvailability {
        library_capabilities(sources)
            .into_iter()
            .find(|c| c.kind == kind)
            .expect("every kind is answered")
            .availability
    }

    fn intervals_by(scheme: FfiSourceScheme) -> FfiLibrarySourceEntry {
        FfiLibrarySourceEntry {
            scheme: Some(scheme),
            ..source(FfiSourceKind::Intervals, true)
        }
    }

    fn push_and_notify(sources: &[FfiLibrarySourceEntry]) -> (FfiAvailability, FfiAvailability) {
        (
            answer(sources, K::RemotePush),
            answer(sources, K::LocalNotify),
        )
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_with_no_background_delivery_offers_no_local_alert() {
        let lib = [source(FfiSourceKind::Files, true)];
        assert_eq!(answer(&lib, K::LocalNotify), FfiAvailability::Absent);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_api_key_gets_no_push_or_alert_and_still_writes_back() {
        let lib = [intervals_by(FfiSourceScheme::ApiKey)];
        assert_eq!(
            push_and_notify(&lib),
            (FfiAvailability::Absent, FfiAvailability::Absent)
        );
        assert_eq!(answer(&lib, K::WriteBack), FfiAvailability::Supplied);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn garmin_beside_an_api_key_alerts_without_push() {
        let lib = [
            intervals_by(FfiSourceScheme::ApiKey),
            source(FfiSourceKind::Garmin, true),
        ];
        assert_eq!(
            push_and_notify(&lib),
            (FfiAvailability::Absent, FfiAvailability::Supplied)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn oauth_supplies_push_and_alert_only_while_signed_in() {
        let lib = vec![intervals_by(FfiSourceScheme::Oauth)];
        assert_eq!(
            push_and_notify(&with_credentials(lib.clone(), held(true, false))),
            (FfiAvailability::Supplied, FfiAvailability::Supplied)
        );
        assert_eq!(
            push_and_notify(&with_credentials(lib, held(false, false))),
            (FfiAvailability::Absent, FfiAvailability::Absent)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_removed_garmin_source_offers_no_local_alert() {
        let lib = [source(FfiSourceKind::Garmin, false)];
        assert_eq!(answer(&lib, K::LocalNotify), FfiAvailability::Absent);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn files_only_library_has_no_calendar_or_write_back_and_computes_fitness() {
        let lib = [source(FfiSourceKind::Files, true)];
        assert_eq!(answer(&lib, K::Calendar), FfiAvailability::Absent);
        assert_eq!(answer(&lib, K::Fitness), FfiAvailability::Computed);
        assert_eq!(answer(&lib, K::WriteBack), FfiAvailability::Absent);
        assert_eq!(answer(&lib, K::Activities), FfiAvailability::Supplied);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn files_and_intervals_library_has_calendar_and_write_back() {
        let lib = [
            source(FfiSourceKind::Files, true),
            source(FfiSourceKind::Intervals, true),
        ];
        assert_eq!(answer(&lib, K::Calendar), FfiAvailability::Supplied);
        assert_eq!(answer(&lib, K::WriteBack), FfiAvailability::Supplied);
        assert_eq!(answer(&lib, K::Fitness), FfiAvailability::Supplied);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn empty_library_answers_only_what_the_phone_computes() {
        let answers = library_capabilities(&[]);
        assert_eq!(answers.len(), FfiDataKind::ALL.len());
        for c in answers {
            assert_ne!(c.availability, FfiAvailability::Supplied, "{:?}", c.kind);
            assert_eq!(
                c.availability == FfiAvailability::Computed,
                VELOQ.contains(&c.kind),
                "{:?}",
                c.kind
            );
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn removed_source_supplies_nothing() {
        let lib = [source(FfiSourceKind::Intervals, false)];
        assert_eq!(answer(&lib, K::Calendar), FfiAvailability::Absent);
        assert_eq!(answer(&lib, K::Fitness), FfiAvailability::Computed);
    }

    fn row(set: &FfiSourceSet, kind: FfiDataKind) -> FfiAvailability {
        set.rows
            .iter()
            .find(|c| c.kind == kind)
            .expect("every kind is a row")
            .availability
    }

    fn compared(set: &[SourceChoice]) -> FfiSourceSet {
        compare_sources(&[set]).remove(0)
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn garmin_alone_alerts_on_open_and_lacks_the_calendar_and_self_report() {
        let set = compared(&[(FfiSourceKind::Garmin, None)]);
        assert_eq!(set.notify, FfiNotifyTiming::OnOpen);
        assert_eq!(row(&set, K::Calendar), FfiAvailability::Absent);
        assert_eq!(row(&set, K::SelfReport), FfiAvailability::Absent);
        assert_eq!(row(&set, K::ActivityExtras), FfiAvailability::Absent);
        assert_eq!(row(&set, K::Fitness), FfiAvailability::Computed);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn intervals_by_oauth_beside_garmin_pushes_and_supplies_the_calendar() {
        let set = compared(&[
            (FfiSourceKind::Garmin, None),
            (FfiSourceKind::Intervals, Some(FfiSourceScheme::Oauth)),
        ]);
        assert_eq!(set.notify, FfiNotifyTiming::Push);
        assert_eq!(row(&set, K::Calendar), FfiAvailability::Supplied);
        assert_eq!(row(&set, K::SelfReport), FfiAvailability::Supplied);
        assert_eq!(row(&set, K::ActivityExtras), FfiAvailability::Supplied);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_api_key_or_files_alone_never_notify() {
        let key = compared(&[(FfiSourceKind::Intervals, Some(FfiSourceScheme::ApiKey))]);
        assert_eq!(key.notify, FfiNotifyTiming::None);
        let files = compared(&[(FfiSourceKind::Files, None)]);
        assert_eq!(files.notify, FfiNotifyTiming::None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn each_set_is_compared_apart_in_the_order_given() {
        let sets = compare_sources(&[
            &[(FfiSourceKind::Files, None)],
            &[(FfiSourceKind::Garmin, None)],
        ]);
        assert_eq!(sets.len(), 2);
        assert_eq!(sets[0].notify, FfiNotifyTiming::None);
        assert_eq!(sets[1].notify, FfiNotifyTiming::OnOpen);
        assert_eq!(sets[0].rows.len(), FfiDataKind::ALL.len());
    }

    fn start_set(starts: &[FfiStartSet], start: FfiStart) -> &FfiSourceSet {
        &starts
            .iter()
            .find(|s| s.start == start)
            .expect("every start is answered")
            .set
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_first_screen_compares_each_start_with_no_database() {
        let starts = compare_starts(Some(FfiSourceKind::HealthConnect));
        let order: Vec<_> = starts.iter().map(|s| s.start).collect();
        assert_eq!(
            order,
            [
                FfiStart::Intervals,
                FfiStart::Garmin,
                FfiStart::Both,
                FfiStart::Files,
                FfiStart::PlatformStore,
            ]
        );
        assert_eq!(
            start_set(&starts, FfiStart::Intervals).notify,
            FfiNotifyTiming::Push
        );
        assert_eq!(
            start_set(&starts, FfiStart::Garmin).notify,
            FfiNotifyTiming::OnOpen
        );
        let both = start_set(&starts, FfiStart::Both);
        assert_eq!(both.notify, FfiNotifyTiming::Push);
        assert_eq!(row(both, K::Wellness), FfiAvailability::Supplied);
        assert_eq!(
            start_set(&starts, FfiStart::Files).notify,
            FfiNotifyTiming::None
        );
        let store = start_set(&starts, FfiStart::PlatformStore);
        assert_eq!(row(store, K::Wellness), FfiAvailability::Supplied);
        assert_eq!(row(store, K::Calendar), FfiAvailability::Absent);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_phone_with_no_health_store_is_not_offered_one() {
        let starts = compare_starts(None);
        assert!(starts.iter().all(|s| s.start != FfiStart::PlatformStore));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn refill_declaration_matches_the_ride_holder_rule() {
        for kind in [
            FfiSourceKind::Intervals,
            FfiSourceKind::Garmin,
            FfiSourceKind::Files,
            FfiSourceKind::Phone,
            FfiSourceKind::HealthConnect,
            FfiSourceKind::AppleHealth,
        ] {
            assert_eq!(
                declared(kind).refills_cleared_ride,
                crate::persistence::ride_sources::refills_whole_ride(kind),
                "{kind:?}"
            );
        }
    }
}
