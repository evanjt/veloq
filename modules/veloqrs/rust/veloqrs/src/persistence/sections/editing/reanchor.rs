//! Moving a section's reference line onto another ride when the one it was
//! cut from goes, so the section keeps its line.

use super::*;

impl PersistentEngine {
    /// Move a section's reference to another member, because the activity its
    /// line was sliced from has left intervals.icu.
    ///
    /// A section's line is a triple into one stored stream, so an anchor whose
    /// activity is about to be deleted leaves geometry that cannot be read.
    /// The replacement is a lookup rather than a match: `section_activities`
    /// already holds every member's own start and end, so the new line is that
    /// member's own slice of its own track. Among the members the section
    /// counts, the one whose pass is closest in length wins, with the activity
    /// id as a total tie-break so the choice is deterministic.
    ///
    /// **Call this before the delete.** `section_activities` cascades on
    /// `activities(id)`, so removing the activity first takes the candidate
    /// list with it.
    ///
    /// `successor` is a stored copy of the same ride that may carry the line
    /// when no member can. It is tried after every member, and its line is
    /// located in its track rather than read from a junction row, because the
    /// section may not have matched it yet.
    ///
    /// Returns the activity the section now points at, or `None` when nothing
    /// can carry it, after every candidate has been tried, in which case
    /// nothing is touched and the caller protects the row.
    pub fn reanchor_section_reference(
        &mut self,
        section_id: &str,
        vanished_activity_id: &str,
        successor: Option<&str>,
    ) -> rusqlite::Result<Option<String>> {
        let done = self.in_write_txn(|e| {
            e.reanchor_rows(section_id, vanished_activity_id, successor)
                .map_err(|e| e.to_string())
        });
        self.resync_section_after_edit(section_id, done.is_err());
        done.map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))
    }

    pub(super) fn reanchor_track(&self, id: &str) -> Option<Vec<GpsPoint>> {
        #[cfg(test)]
        REANCHOR_DECODES.with(|count| count.set(count.get() + 1));
        self.get_gps_track(id)
    }

    pub(super) fn reanchor_rows(
        &mut self,
        section_id: &str,
        vanished_activity_id: &str,
        successor: Option<&str>,
    ) -> rusqlite::Result<Option<String>> {
        let anchored_here = self
            .section_source_activity(section_id)
            .is_some_and(|activity_id| activity_id == vanished_activity_id)
            || self
                .section_representative(section_id)
                .is_some_and(|activity_id| activity_id == vanished_activity_id);
        if !anchored_here {
            return Ok(None);
        }

        let section_distance: f64 = self
            .db
            .query_row(
                "SELECT distance_meters FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .unwrap_or(0.0);

        let members: Vec<(String, u32, u32, bool)> = {
            let mut stmt = self.db.prepare(
                "SELECT activity_id, start_index, end_index, direction = 'reverse'
                 FROM section_activities
                 WHERE section_id = ? AND activity_id <> ? AND excluded = 0
                 ORDER BY abs(COALESCE(distance_meters, 0) - ?) ASC, activity_id ASC",
            )?;
            stmt.query_map(
                params![section_id, vanished_activity_id, section_distance],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )?
            .collect::<rusqlite::Result<_>>()?
        };

        // Member rows and the located range are half-open: `end` is one past
        // the last point. The section's own source columns are inclusive, so
        // they store `end - 1`. Each member in order is tried, so a closest member with no stored
        // track or a slice past its end does not strand a section another
        // member can carry. A member's own slice wins; failing that, the line
        // the row holds is located in a member's track, which covers a member
        // whose stored range is unusable. A member that rode against the line gives its slice
        // read backwards, so the line keeps the direction it ran.
        // Tracks decode on first use, so the usual case (the closest member
        // carries the line) reads one stream, not every member's.
        let mut tracks: Vec<(String, Option<Vec<GpsPoint>>)> = Vec::new();
        let track_of =
            |engine: &Self, tracks: &mut Vec<(String, Option<Vec<GpsPoint>>)>, id: &str| {
                tracks
                    .iter()
                    .position(|(known, _)| known == id)
                    .unwrap_or_else(|| {
                        tracks.push((id.to_string(), engine.reanchor_track(id)));
                        tracks.len() - 1
                    })
            };
        let mut located = None;
        for (member_id, start, end, reversed) in &members {
            let at = track_of(self, &mut tracks, member_id);
            let (lo, hi) = (*start as usize, *end as usize);
            if tracks[at]
                .1
                .as_ref()
                .is_some_and(|track| lo + 1 < hi && hi <= track.len())
            {
                located = Some((member_id.clone(), *start, *end, *reversed));
                break;
            }
        }
        if located.is_none()
            && let Ok(line) = self.stored_section_polyline(section_id)
        {
            let others = successor.filter(|id| {
                *id != vanished_activity_id
                    && !members.iter().any(|(member_id, _, _, _)| member_id == id)
            });
            let candidates = members
                .iter()
                .map(|(member_id, _, _, _)| member_id.as_str())
                .chain(others);
            for id in candidates {
                let at = track_of(self, &mut tracks, id);
                if let Some((start, end, reversed)) = tracks[at]
                    .1
                    .as_ref()
                    .and_then(|track| geometry::locate_reference(track, &line))
                {
                    located = Some((id.to_string(), start, end, reversed));
                    break;
                }
            }
        }
        let Some((new_id, start, end, reversed)) = located else {
            return Ok(None);
        };
        let Some(track) = tracks
            .iter()
            .find(|(id, _)| *id == new_id)
            .and_then(|(_, track)| track.as_ref())
        else {
            return Ok(None);
        };
        let Some(polyline) = geometry::slice(track, (new_id.as_str(), start, end, reversed)) else {
            return Ok(None);
        };

        // The outgoing line is kept as stored points before the row moves,
        // because the stream it was cut from is deleted straight after and a
        // version that only names that stream could never be rebuilt.
        let outgoing = self.stored_section_polyline(section_id).ok();
        if let Some(prior) = super::super::history::milestone_prior_geometry_on(
            &self.db,
            section_id,
            outgoing.as_deref(),
        )? && let Some(line) = outgoing.as_deref().filter(|line| !line.is_empty())
        {
            self.db.execute(
                "UPDATE section_geometry SET blob = ?
                 WHERE section_id = ? AND version = ? AND length(blob) = 0",
                params![
                    crate::persistence::codec::encode_polyline(line),
                    section_id,
                    prior
                ],
            )?;
        }

        let version = self.record_section_geometry(
            section_id,
            &polyline,
            true,
            Some((new_id.as_str(), start, end, reversed)),
        )?;

        self.write_section_line(
            section_id,
            &polyline,
            Some((new_id.as_str(), start, end, reversed)),
            LineWrite {
                is_user_defined: None,
                clear_backup: false,
                source: crate::persistence::sections::SOURCE_EXACT,
                anchor: SourceAnchor::Set(Some((new_id.as_str(), start, end - 1))),
                updated_at: &super::super::stamp_now(),
            },
        )?;
        let details = serde_json::json!({
            "from": vanished_activity_id,
            "to": new_id,
            "cause": super::super::history::REANCHOR_CAUSE_ACTIVITY_REMOVED,
        })
        .to_string();
        // The census and the upload answer remove the activity, never the
        // athlete's own delete, which refuses one a section is cut from.
        super::super::changes::write_change_on(
            &self.db,
            super::super::changes::ChangeDraft::new(
                section_id,
                super::super::history::KIND_REFERENCE_REANCHORED,
                super::super::changes::Actor::Source,
            )
            .details(Some(details))
            .version(Some(version)),
        )?;

        self.invalidate_section_cache(section_id);
        self.refresh_section_in_memory(section_id);

        Ok(Some(new_id))
    }
}
