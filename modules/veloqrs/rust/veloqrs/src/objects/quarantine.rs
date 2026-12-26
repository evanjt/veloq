//! That the library was replaced, and what survived it.
//!
//! A database that cannot be opened or migrated is renamed aside and a fresh
//! one takes its place, which is the right call: the alternative is an engine
//! that is bricked on every launch. But init then reports success, so the
//! athlete opens the app to an empty library, no message, and a sync that
//! starts from scratch. The only record was a `log::warn`, which release keeps
//! and nobody reads.
//!
//! `salvage_ledger_from` already counts what it rescued, so the engine knows
//! both that a quarantine happened and how much came across. The rebuild
//! record keeps it until the app asks, once.

/// One quarantine, and what came out of the file it replaced.
///
/// Every count is a row a rebuild cannot re-derive. The catalogue is not here
/// because it is a cache the next sync refills, which is the whole reason a
/// quarantine is safe.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiQuarantineReport {
    /// Section lifecycle events carried over.
    /// Unit: count.
    pub history: u32,
    /// Section geometry versions carried over.
    /// Unit: count.
    pub geometry: u32,
    /// Pinned geometry versions carried over.
    /// Unit: count.
    pub pins: u32,
    /// User-owned sections: drawn, accepted, renamed, trimmed.
    /// Unit: count.
    pub sections: u32,
    /// Suppressions, whose contract is that a removed corridor stays removed.
    /// Unit: count.
    pub intents: u32,
    /// Handset recordings whose FIT files stay on disk.
    /// Unit: count.
    pub recordings: u32,
    /// Route names the athlete typed.
    /// Unit: count.
    pub route_names: u32,
    /// Rides read from a file or recorded on the phone, carried whole: no
    /// source serves them again, so the resync would not bring them back.
    /// Unit: count.
    pub rides_carried: u32,
    /// Rides read from a file that kept neither their rows nor their original.
    /// Their files are no longer marked as read, so importing them again
    /// brings them back.
    /// Unit: count.
    pub rides_lost: u32,
    /// Export and backup choices carried over: the export home and its radius,
    /// automatic backup, the backup folder and scopes.
    /// Unit: count.
    pub settings: u32,
    /// The old file's settings could not be read, so the export home radius
    /// and the backup switches may need setting again.
    pub settings_unread: bool,
    /// Section lifecycle events the old file held and the rebuild could not
    /// read. The same goes for each count below: keys of that kind the
    /// damaged-table reader could not read.
    /// Unit: count.
    pub history_unread: u32,
    /// Unit: count.
    pub geometry_unread: u32,
    /// Unit: count.
    pub pins_unread: u32,
    /// Unit: count.
    pub sections_unread: u32,
    /// Unit: count.
    pub intents_unread: u32,
    /// Unit: count.
    pub recordings_unread: u32,
    /// Unit: count.
    pub route_names_unread: u32,
    /// Rows of what the athlete set on activities (edits, labels, entries
    /// typed by hand) the rebuild could not read.
    /// Unit: count.
    pub activity_details_unread: u32,
    /// Rows of strength sessions, sets, rests, equipment and set corrections
    /// the rebuild could not read.
    /// Unit: count.
    pub lifts_unread: u32,
    /// Rows of kept original files the rebuild could not read.
    /// Unit: count.
    pub files_unread: u32,
    /// Rows of any other table of the athlete's own records the rebuild could
    /// not read: thresholds, zones, profile values, saved views, week plans,
    /// forced matches.
    /// Unit: count.
    pub others_unread: u32,
    /// Rows of the tables no sync fills again (wellness days from a file or a
    /// health platform, a removed account's planned workouts) the rebuild
    /// could not read. Known only once the catalogue copy has ended.
    /// Unit: count.
    pub unrefillable_unread: u32,
    /// Whether anything the athlete owns was lost: a recording, a file
    /// activity with no original, a named route, an own section, a section
    /// event, a pin, a removed corridor, a setting, an activity's edits, a lift, a kept file or any other record. The catalogue and the
    /// geometry versions are never counted, since a sync refills them.
    pub anything_lost: bool,
}

impl FfiQuarantineReport {
    /// The one rule behind `anything_lost`, so no reader decides it again.
    pub(crate) fn lost_anything(&self) -> bool {
        self.rides_lost > 0
            || self.settings_unread
            || self.history_unread > 0
            || self.pins_unread > 0
            || self.sections_unread > 0
            || self.intents_unread > 0
            || self.recordings_unread > 0
            || self.route_names_unread > 0
            || self.activity_details_unread > 0
            || self.lifts_unread > 0
            || self.files_unread > 0
            || self.others_unread > 0
            || self.unrefillable_unread > 0
    }
}

/// The quarantine this launch did, if there was one, and never twice.
///
/// Taken rather than read: what it feeds is a one-time notice, and a notice
/// that survives its own dismissal is the shape a banner takes when it outlives
/// the resync. It is read from the rebuild record in the library file, so a
/// process that died before the app asked still owes it. A launch that opened
/// the file it was given answers `None`.
#[uniffi::export]
pub fn take_quarantine_report() -> Option<FfiQuarantineReport> {
    crate::persistence::with_persistent_engine(|engine| {
        crate::persistence::library_rebuild::take_owed(&engine.db)
    })?
    .unwrap_or_else(|e| {
        log::warn!("veloqrs: [rebuild] Could not read the rebuild report: {e}");
        None
    })
}
