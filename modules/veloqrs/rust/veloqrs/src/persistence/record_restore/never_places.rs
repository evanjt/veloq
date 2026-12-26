//! Which recorded rows this library can never place.

use super::*;

impl PersistentEngine {
    /// Whether a history row can never be placed in this library, for a
    /// section the athlete never pinned. A row with no line to match, and none
    /// coming, never places. A row whose line is here places only on a section
    /// detection cuts over it, so it is given up once detection has cut the
    /// catalogue with its ride, or has settled when the row names no ride.
    pub(super) fn history_never_places(
        &self,
        row: &RecordRow,
        pinned: &BTreeSet<String>,
        settled: bool,
        unavailable: &BTreeSet<String>,
    ) -> Result<bool, String> {
        if matches!(
            row.table.as_str(),
            "section_forced_matches" | "watch_section_choices"
        ) {
            return Ok(row.ground.is_none());
        }
        if row.table != "section_history" {
            return Ok(false);
        }
        if string(&row.values, "at").is_none() || string(&row.values, "kind").is_none() {
            return Ok(!string(&row.values, "section_id").is_some_and(|id| pinned.contains(id)));
        }
        self.ground_never_places(row, pinned, settled, unavailable)
    }

    /// The ground rule history and section numbers share, for a section the
    /// athlete never pinned. Route numbers follow route groups, not cuts, so
    /// they keep waiting.
    pub(super) fn ground_never_places(
        &self,
        row: &RecordRow,
        pinned: &BTreeSet<String>,
        settled: bool,
        unavailable: &BTreeSet<String>,
    ) -> Result<bool, String> {
        if !matches!(row.table.as_str(), "section_history" | "section_numbers")
            || string(&row.values, "section_id").is_some_and(|id| pinned.contains(id))
        {
            return Ok(false);
        }
        let Some(ground) = row.ground.as_ref() else {
            return Ok(true);
        };
        // A row of a version the record no longer holds is placed on the
        // section that holds its id, with or without a line to match.
        if ground.version_missing
            && let Some(id) = string(&row.values, "section_id")
            && self.holds_section(id)?
        {
            return Ok(false);
        }
        let ride = ground
            .rep_activity_id
            .as_deref()
            .filter(|id| !id.is_empty());
        let Some(points) = ground_line(&self.db, ground) else {
            return Ok(ride.is_none_or(|id| self.has_activity(id) || unavailable.contains(id)));
        };
        let detected = match ride {
            Some(id) if self.has_activity(id) || unavailable.contains(id) => {
                settled || self.processed_activity_ids.contains(id)
            }
            Some(_) => false,
            None => settled,
        };
        Ok(detected && matching_section(&self.db, &points, MatchScope::Any)?.is_none())
    }

    pub(super) fn holds_section(&self, id: &str) -> Result<bool, String> {
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sections WHERE id = ?1)",
                [id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())
    }

    /// The section holding the id a recorded pin names, or none when the pin
    /// goes by ground. A pin does not wait for its section's number: a pinned
    /// section the catalogue no longer cuts comes back from its pin, and its
    /// number then lands on it.
    pub(super) fn pinned_section(&self, row: &RecordRow) -> Result<Option<String>, String> {
        match string(&row.values, "section_id") {
            Some(id) if self.holds_section(id)? => Ok(Some(id.to_string())),
            _ => Ok(None),
        }
    }

    /// Whether a section of this library of the kind a section number looks
    /// for covers the ground it names.
    pub(super) fn ground_cut(&self, row: &RecordRow) -> Result<bool, String> {
        let Some(points) = row.ground.as_ref().and_then(|g| ground_line(&self.db, g)) else {
            return Ok(false);
        };
        Ok(matching_section(&self.db, &points, number_scope(row))?.is_some())
    }
}
