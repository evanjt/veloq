//! The one word each source of a ride is stored under.
//!
//! A library's sources, a ride's holders, a kept original and a wellness row
//! all name where something came from, and every table spells it the way
//! [`SourceKind::as_str`] does. Words an earlier build wrote, and the ones the
//! app's platform code still sends, are read through [`SourceKind::parse_any`]
//! and never stored again.

use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSql, ToSqlOutput, ValueRef};

/// What fills a library, and where a ride, a file or a figure came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiSourceKind")]
#[repr(u8)]
pub enum SourceKind {
    /// An intervals.icu account.
    Intervals = 1,
    /// A Garmin Personal key.
    Garmin = 2,
    /// Activity files the athlete imported.
    Files = 3,
    /// Rides recorded on this phone.
    Phone = 4,
    /// Sessions the phone's Health Connect store holds.
    HealthConnect = 5,
    /// Workouts the phone's Apple Health store holds.
    AppleHealth = 6,
}

impl SourceKind {
    /// Every kind, in declaration order.
    pub const ALL: [SourceKind; 6] = [
        SourceKind::Intervals,
        SourceKind::Garmin,
        SourceKind::Files,
        SourceKind::Phone,
        SourceKind::HealthConnect,
        SourceKind::AppleHealth,
    ];

    /// The kinds an athlete connects by hand, in the order they are offered. A
    /// recorded ride connects this phone by itself.
    pub(crate) const ADDABLE: [SourceKind; 5] = [
        SourceKind::Intervals,
        SourceKind::Garmin,
        SourceKind::Files,
        SourceKind::HealthConnect,
        SourceKind::AppleHealth,
    ];

    /// The i18next key of the kind's name in the app's bundles.
    pub(crate) const fn label_key(self) -> &'static str {
        match self {
            SourceKind::Intervals => "sources.kind.intervals",
            SourceKind::Garmin => "sources.kind.garmin",
            SourceKind::Files => "sources.kind.files",
            SourceKind::Phone => "sources.kind.phone",
            SourceKind::HealthConnect => "sources.kind.healthConnect",
            SourceKind::AppleHealth => "sources.kind.appleHealth",
        }
    }

    /// The word every table stores.
    pub const fn as_str(self) -> &'static str {
        match self {
            SourceKind::Intervals => "intervals",
            SourceKind::Garmin => "garmin",
            SourceKind::Files => "files",
            SourceKind::Phone => "phone",
            SourceKind::HealthConnect => "health_connect",
            SourceKind::AppleHealth => "apple_health",
        }
    }

    /// The kind a stored word names, or `None` for one this build does not know.
    pub fn parse(word: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.as_str() == word)
    }

    /// The kind any word a build has written or the app sends names: the stored
    /// word, the older `file`, `recording`, `health-connect` and
    /// `apple-health`, and the app's `healthConnect` and `appleHealth`. `None`
    /// for a word that names no source.
    pub fn parse_any(word: &str) -> Option<Self> {
        Self::parse(word).or(match word {
            "file" => Some(SourceKind::Files),
            "recording" => Some(SourceKind::Phone),
            "health-connect" | "healthConnect" => Some(SourceKind::HealthConnect),
            "apple-health" | "appleHealth" => Some(SourceKind::AppleHealth),
            _ => None,
        })
    }

    /// Whether the kind is a phone's health store.
    pub const fn is_health_store(self) -> bool {
        matches!(self, SourceKind::HealthConnect | SourceKind::AppleHealth)
    }
}

impl std::fmt::Display for SourceKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl ToSql for SourceKind {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        Ok(ToSqlOutput::from(self.as_str()))
    }
}

impl FromSql for SourceKind {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        let word = value.as_str()?;
        SourceKind::parse(word).ok_or_else(|| {
            FromSqlError::Other(
                format!("the source kind {word} is not one this build knows").into(),
            )
        })
    }
}

/// Where a part of a ride or a figure came from: a source, or Veloq's own
/// computation.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum Origin {
    Source(SourceKind),
    /// Figures Veloq computes from the athlete's activities.
    #[default]
    Veloq,
}

impl Origin {
    pub const INTERVALS: Origin = Origin::Source(SourceKind::Intervals);
    pub const GARMIN: Origin = Origin::Source(SourceKind::Garmin);
    pub const FILES: Origin = Origin::Source(SourceKind::Files);
    pub const PHONE: Origin = Origin::Source(SourceKind::Phone);
    pub const HEALTH_CONNECT: Origin = Origin::Source(SourceKind::HealthConnect);
    pub const APPLE_HEALTH: Origin = Origin::Source(SourceKind::AppleHealth);

    /// The word a table stores: the source's word, and `veloq` for a computed
    /// figure.
    pub const fn as_str(self) -> &'static str {
        match self {
            Origin::Source(kind) => kind.as_str(),
            Origin::Veloq => "veloq",
        }
    }

    /// The origin a stored word names, or `None` for one this build does not
    /// know.
    pub fn parse(word: &str) -> Option<Self> {
        if word == Origin::Veloq.as_str() {
            return Some(Origin::Veloq);
        }
        SourceKind::parse(word).map(Origin::Source)
    }
}

impl From<SourceKind> for Origin {
    fn from(kind: SourceKind) -> Self {
        Origin::Source(kind)
    }
}

#[cfg(test)]
mod tests {
    use super::{Origin, SourceKind};

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_kind_reads_back_from_its_word() {
        for kind in SourceKind::ALL {
            assert_eq!(SourceKind::parse_any(kind.as_str()), Some(kind));
            assert_eq!(SourceKind::parse(kind.as_str()), Some(kind));
            assert_eq!(Origin::parse(kind.as_str()), Some(Origin::Source(kind)));
        }
        assert_eq!(Origin::parse("veloq"), Some(Origin::Veloq));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn older_words_read_as_their_kind_and_nothing_else_does() {
        assert_eq!(SourceKind::parse_any("file"), Some(SourceKind::Files));
        assert_eq!(SourceKind::parse_any("recording"), Some(SourceKind::Phone));
        for word in ["health-connect", "healthConnect"] {
            assert_eq!(SourceKind::parse_any(word), Some(SourceKind::HealthConnect));
        }
        for word in ["apple-health", "appleHealth"] {
            assert_eq!(SourceKind::parse_any(word), Some(SourceKind::AppleHealth));
        }
        assert_eq!(SourceKind::parse_any("tablet"), None);
        assert_eq!(SourceKind::parse_any(""), None);
        assert_eq!(SourceKind::parse("file"), None);
        assert_eq!(Origin::parse("recording"), None);
    }
}
