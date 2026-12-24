//! What the account page reads: the library's providers and the kinds to add.

use crate::net::sync::FfiSyncErrorReason;
use crate::persistence::library::capabilities::{FfiDataKind, FfiSourceSet, FfiUpdateTiming};
use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme, SourceOverlap};

/// The account page's providers, read in one go.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiAccountScreenData {
    /// Every connected provider once, in the library's order.
    pub providers: Vec<FfiProvider>,
    /// The providers the library had and no longer reads, in the same order.
    pub removed: Vec<FfiRemovedProvider>,
    /// The kinds this build offers that are not connected, in kind order.
    pub addable: Vec<FfiAddableProvider>,
    /// What the connected sources bring now and what each addable one would add.
    pub compare: FfiSourceComparison,
    /// Set once both intervals.icu and Garmin have answered in full, when they
    /// hold rides on the same days and share almost none of them.
    pub overlap: Option<SourceOverlap>,
}

/// What the library's sources bring, beside what adding each addable kind brings.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSourceComparison {
    pub now: FfiSourceSet,
    /// One per addable provider, in the same order.
    pub adding: Vec<FfiAddingProvider>,
}

/// What the library would bring with one more provider connected.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiAddingProvider {
    pub kind: FfiSourceKind,
    /// The library with the provider added.
    pub set: FfiSourceSet,
    /// The data kinds the provider newly supplies.
    pub adds: Vec<FfiDataKind>,
}

/// One connected provider of the library.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiProvider {
    pub kind: FfiSourceKind,
    /// The i18next key of the provider's name.
    pub label_key: String,
    /// How the provider signs in. `None` for one with no credential.
    pub scheme: Option<FfiSourceScheme>,
    /// The account the provider reads, named only while another kind is
    /// connected too, since one source alone has nothing to be told from.
    /// `None` when it is alone or its account is not known.
    pub account: Option<String>,
    pub state: FfiProviderState,
    /// When the provider last answered in full. `None` before it has.
    /// Unit: epoch_second.
    pub last_read_at: Option<f64>,
    /// What the provider last failed with. `None` since it last answered.
    pub last_error_reason: Option<FfiSyncErrorReason>,
    /// What the athlete can do with the provider now, in the order a row
    /// offers it.
    pub actions: Vec<FfiProviderAction>,
    /// What removing the provider leaves and deletes, read before it is asked.
    pub removal: FfiProviderRemoval,
    /// The data kinds the provider supplies, in kind order, once connected.
    pub brings: Vec<FfiDataKind>,
    /// When the provider's new data reaches the library.
    pub updates: FfiUpdateTiming,
}

/// What removing a connected provider would do. Every ride it brought stays in
/// the library, whichever count it falls under.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiProviderRemoval {
    /// The provider's rides another connected provider holds too, by that
    /// provider. A ride two others hold counts under both.
    pub shared: Vec<FfiSharedRides>,
    /// The provider's rides no other connected provider holds. They stay in the
    /// library with no connected provider left to send them again.
    /// Unit: count.
    pub only_here: u32,
    /// Whether the removal deletes profile details or thresholds the provider
    /// supplied.
    pub forgets_profile: bool,
    /// What the library stops supplying once the provider is gone, which no
    /// other connected provider supplies. Rides and wellness already stored
    /// stay and are not listed.
    pub stops: Vec<crate::persistence::library::capabilities::FfiDataKind>,
    /// Stored planned workouts from today on that stay hidden until a
    /// provider that supplies the calendar is connected again. Zero unless
    /// the calendar stops.
    /// Unit: count.
    pub hidden_planned: u32,
    /// Recordings not yet confirmed by the provider, which are refused once it
    /// is removed. Zero unless writing back stops.
    /// Unit: count.
    pub waiting_uploads: u32,
}

/// Rides of one provider that another connected provider holds too.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSharedRides {
    /// The other provider.
    pub kind: FfiSourceKind,
    /// The i18next key of the other provider's name.
    pub label_key: String,
    /// Unit: count.
    pub rides: u32,
}

/// A provider the athlete removed. What it brought stays in the library.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRemovedProvider {
    pub kind: FfiSourceKind,
    /// The i18next key of the provider's name.
    pub label_key: String,
    /// How the provider signed in. `None` for one with no credential.
    pub scheme: Option<FfiSourceScheme>,
    /// When the provider last answered in full. `None` when it never did.
    /// Unit: epoch_second.
    pub last_read_at: Option<f64>,
}

/// A provider the athlete can add to the library.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiAddableProvider {
    pub kind: FfiSourceKind,
    /// The i18next key of the provider's name.
    pub label_key: String,
}

/// Where a connected provider stands.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiProviderState {
    Connected,
    /// The provider reads nothing until its key or sign-in is given again: no
    /// credential is held for it, or the one held was refused.
    KeyNeeded,
    /// The provider reads nothing until the athlete allows it on this phone: a
    /// health source a restore placed, whose permission did not travel.
    AccessNeeded,
    /// The provider's run is held back and resumes by itself.
    Paused {
        /// Unit: epoch_millisecond.
        resumes_at_ms: f64,
    },
    /// The provider is being read now.
    Reading,
    /// This phone cannot read the provider at all: a health store of the other
    /// platform, or one this phone does not carry. It can only be removed.
    Unavailable,
}

/// A thing the athlete can do with a connected provider.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiProviderAction {
    /// Read the provider now.
    PullNow = 1,
    /// Give the key, the sign-in or the phone's permission again.
    Reconnect = 2,
    /// Sign in to intervals.icu with OAuth in place of the API key.
    UseOauth = 3,
    /// Sign in to intervals.icu with an API key in place of OAuth.
    UseApiKey = 4,
    /// Disconnect the provider and keep what it brought.
    Remove = 5,
}
