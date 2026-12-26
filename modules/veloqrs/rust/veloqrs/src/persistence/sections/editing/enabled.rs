//! Enabling and disabling sections.

use super::*;

impl PersistentEngine {
    pub(super) fn write_sections_enabled(
        &mut self,
        section_ids: &[String],
        enabled: bool,
    ) -> Result<(), String> {
        let mut seen = HashSet::new();
        for id in section_ids {
            let exists: Option<i64> = self
                .db
                .query_row("SELECT 1 FROM sections WHERE id = ?", params![id], |row| {
                    row.get(0)
                })
                .optional()
                .map_err(|e| format!("Failed to read section: {}", e))?;
            if exists.is_none() {
                return Err(format!("Section not found: {}", id));
            }
            if !seen.insert(id.as_str()) {
                return Err(format!("Section named twice: {}", id));
            }
        }
        let listed = serde_json::to_string(section_ids)
            .map_err(|e| format!("Failed to list sections: {}", e))?;
        let statement = if enabled {
            "UPDATE sections SET disabled = 0, superseded_by = NULL
             WHERE id IN (SELECT value FROM json_each(?1))"
        } else {
            "UPDATE sections SET disabled = 1
             WHERE id IN (SELECT value FROM json_each(?1))"
        };
        self.db.execute(statement, params![listed]).map_err(|e| {
            format!(
                "Failed to {} sections: {}",
                if enabled { "enable" } else { "disable" },
                e
            )
        })?;
        for id in section_ids {
            if enabled {
                self.clear_section_intent(id)?;
            } else {
                self.try_record_section_intent(id, "disabled")?;
            }
            let kind = if enabled {
                super::super::history::KIND_SHOWN
            } else {
                super::super::history::KIND_HIDDEN
            };
            self.record_edit_event(id, kind, serde_json::json!({}), None)?;
        }
        Ok(())
    }
}
