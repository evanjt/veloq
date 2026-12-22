//! The registry's members cut over the line their section holds.
//!
//! An arrival folded into a carried section used to be given the passes of the
//! run's own cut, counted over that run's line, so a section that kept one line
//! through several arrivals holds rows cut over several lines. The registry
//! payload is the source the stored rows are written from, so the repair is
//! made there, once per install.

use super::*;
use crate::persistence::schema_info;

/// `schema_info` key set once every registered section's members are cut over
/// the line the section holds.
const RECUT_KEY: &str = "registry_portions_recut";

/// A pass is its span and direction on the activity's own track. Its distance
/// follows from them, so a stored distance that differs only in rounding is not
/// a pass cut over another line, and re-timing it would move the athlete's
/// laps for nothing.
fn same_pass(a: &tracematch::SectionPortion, b: &tracematch::SectionPortion) -> bool {
    a.start_index == b.start_index && a.end_index == b.end_index && a.direction == b.direction
}

fn same_passes(a: &[&tracematch::SectionPortion], b: &[tracematch::SectionPortion]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same_pass(x, y))
}

impl SectionIdentity {
    /// Re-cut every member of every visible row over the row's own line.
    ///
    /// A member's portions are replaced when the cut gives a pass and it
    /// differs, and kept when it gives none or the track does not read: that is
    /// unknown, not departed. Returns the members changed.
    pub(super) fn recut_portions(
        &mut self,
        track_of: &mut dyn FnMut(&str) -> Option<Vec<GpsPoint>>,
        config: &SectionConfig,
    ) -> usize {
        let mut changed = 0;
        for row in self.rows.values_mut() {
            let Some(line) = tracematch::PreparedLine::new(&row.section.polyline, config) else {
                continue;
            };
            let mut replacements: Vec<(String, Vec<tracematch::SectionPortion>)> = Vec::new();
            for aid in &row.section.activity_ids {
                let Some(track) = track_of(aid) else { continue };
                let cut = line.portions(aid, &track);
                if cut.is_empty() {
                    continue;
                }
                let held: Vec<_> = row
                    .section
                    .activity_portions
                    .iter()
                    .filter(|p| p.activity_id == *aid)
                    .collect();
                if !same_passes(&held, &cut) {
                    replacements.push((aid.clone(), cut));
                }
            }
            if replacements.is_empty() {
                continue;
            }
            changed += replacements.len();
            let section = Arc::make_mut(&mut row.section);
            for (aid, cut) in replacements {
                let at = section
                    .activity_portions
                    .iter()
                    .position(|p| p.activity_id == aid)
                    .unwrap_or(section.activity_portions.len());
                section.activity_portions.retain(|p| p.activity_id != aid);
                let at = at.min(section.activity_portions.len());
                section.activity_portions.splice(at..at, cut);
            }
        }
        changed
    }
}

impl PersistentEngine {
    /// Re-cut the registry's members over their sections' own lines and write
    /// the registry's view of the catalogue, so the stored rows follow and the
    /// changed passes are timed afresh. Returns the members changed.
    pub(crate) fn recut_registry_portions(&mut self) -> usize {
        self.identity_restore_if_owed();
        let config = self.section_config.clone();
        let mut identity = std::mem::take(&mut self.identity);
        let changed = identity.recut_portions(&mut |aid| self.get_gps_track(aid), &config);
        self.identity = identity;
        if changed == 0 {
            return 0;
        }
        if let Err(e) = self.apply_section_registry_view() {
            log::warn!("veloqrs: [registry recut] could not write the catalogue: {e}");
            return 0;
        }
        self.backfill_section_coverage();
        // Rewriting a section's row drops its stored ranking inputs, and this
        // runs outside the write path that would restore them.
        self.refresh_section_rank_inputs();
        changed
    }

    /// Run the re-cut once per install. A library with no registered section
    /// holds nothing cut over another line and is stamped without a read.
    /// Returns whether it ran.
    pub(crate) fn recut_registry_portions_once(&mut self) -> bool {
        self.identity_restore_if_owed();
        if schema_info::get(&self.db, RECUT_KEY)
            .ok()
            .flatten()
            .is_some()
        {
            return false;
        }
        if !self.identity.rows.is_empty() {
            self.recut_registry_portions();
        }
        if let Err(e) = schema_info::set(&self.db, RECUT_KEY, "1") {
            log::warn!("veloqrs: [registry recut] could not stamp: {e}");
        }
        true
    }
}
