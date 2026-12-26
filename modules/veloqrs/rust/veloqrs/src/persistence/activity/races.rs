//! A race the library holds with its legs counts once.
//!
//! A multisport recording, the watch's one file for a triathlon, is no
//! activity of its own once the single-sport rows inside its span cover it
//! ([`ride_identity::covering_first_leg`]): the legs are the activities. The
//! door lays a race that arrives after its legs on the first of them. A race
//! stored before its legs is retired here once the last of them lands: what
//! the athlete made on it follows to the first leg by the merge rule, its
//! files are held beside that leg's, its sources hold the race there, and its
//! row goes.

use super::*;
use crate::persistence::{originals, ride_door, ride_identity, ride_rows};

impl PersistentEngine {
    /// Retire every stored race the legs the library holds now cover onto its
    /// first leg, and answer how many went. A race intervals.icu serves stays
    /// a row, since nothing it serves is overridden, and so does one a section
    /// has nothing else to be cut from.
    pub fn retire_covered_races(&mut self) -> SqlResult<usize> {
        let mut retired = 0;
        for (race, leg) in ride_identity::covered_races(&self.db)? {
            if ride_door::held_from_elsewhere(
                &self.db,
                &race,
                crate::persistence::SourceKind::Intervals,
            )? {
                continue;
            }
            if self.retire_race(&race, &leg)? {
                retired += 1;
            }
        }
        Ok(retired)
    }

    /// [`Self::retire_covered_races`] after a write that stored rides, logging
    /// what went and a failure, which leaves the races for the next write.
    pub(crate) fn settle_covered_races(&mut self) {
        match self.retire_covered_races() {
            Ok(0) => {}
            Ok(retired) => log::info!("veloqrs: [races] {retired} races now held as their legs"),
            Err(e) => log::warn!("veloqrs: [races] covered races not retired: {e}"),
        }
    }

    /// Retire the stored race `race` onto `leg`, the row of its first leg, in
    /// one transaction. False when a section cut from the race has nothing
    /// else to be cut from, and the race stays.
    fn retire_race(&mut self, race: &str, leg: &str) -> SqlResult<bool> {
        crate::persistence::begin_write_txn(&self.db)?;
        let result: SqlResult<bool> = (|| {
            // The first leg is not the race's track, so no section moves onto it.
            if !self.release_section_references(race, None) {
                log::info!(
                    "veloqrs: [races] {race} is covered by {leg} but a section has nothing else to cut from, kept"
                );
                crate::persistence::commit_write_txn(&self.db)?;
                return Ok(false);
            }
            let pair = crate::persistence::plan_pairs::rows_of(&self.db, &[race.to_owned()])?
                .into_iter()
                .next();
            let legs = match ride_identity::identity_of(&self.db, race)? {
                Some(identity) => ride_identity::covering_legs(&self.db, &identity)?,
                None => Vec::new(),
            };
            ride_rows::move_athlete_rows(self, race, leg)?;
            if let Some(pair) = pair {
                crate::persistence::plan_pairs::give_legs(
                    &self.db,
                    &crate::persistence::plan_pairs::PlanPair {
                        activity_id: leg.to_owned(),
                        ..pair
                    },
                    &legs,
                )?;
            }
            ride_door::hold_race_row(&self.db, race, leg)?;
            originals::set_files_beside(&self.db, race, leg)?;
            let memory =
                self.remove_activity_rows(race, super::removal::RemovalCause::CoveredByLegs, None)?;
            self.commit_activity_removal(memory)?;
            Ok(true)
        })();
        let retired = match result {
            Ok(retired) => retired,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                // The rollback put every re-anchored section back on the race.
                for section_id in self.sections_anchored_to(race) {
                    self.invalidate_section_cache(&section_id);
                    self.refresh_section_in_memory(&section_id);
                }
                return Err(error);
            }
        };
        if !retired {
            return Ok(false);
        }
        let bounds = self.activity_metadata.get(race).map(|m| m.bounds);
        self.forget_activity_in_memory(race);
        self.rebuild_spatial_index();
        if let Some(bounds) = bounds {
            self.sweep_tiles_for(vec![bounds], "retired race");
        }
        Ok(true)
    }
}
