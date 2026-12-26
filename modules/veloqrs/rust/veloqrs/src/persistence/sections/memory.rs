//! The engine's in-memory section set: its reads by sport and id, and the
//! refresh and removal that keep it in step with the stored rows.

use super::*;

impl PersistentEngine {
    /// Get sections (must call detect_sections first or load from DB). The whole
    /// catalogue, superseded entries included: they are still detection priors,
    /// so dropping them here would re-mint their ground under a new id. Reads
    /// that answer a user use [`get_visible_sections`](Self::get_visible_sections).
    pub fn get_sections(&self) -> &[Arc<FrequentSection>] {
        &self.sections
    }

    /// Re-read which sections a custom section has replaced. Queries `self.db`,
    /// so it needs the engine; every path that writes `superseded_by` calls it
    /// so the memory-only views stay pure memory.
    pub(crate) fn refresh_superseded_ids(&mut self) {
        let Ok(mut stmt) = self
            .db
            .prepare("SELECT id FROM sections WHERE superseded_by IS NOT NULL")
        else {
            return;
        };
        self.superseded_ids = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
            .unwrap_or_default();
    }

    /// The catalogue as a user should see it: superseded sections hidden, matching
    /// the DB visible view. Disabled sections are already absent (the loader
    /// filters them). Pure memory, so it never touches `self.db`.
    pub fn get_visible_sections(&self) -> Vec<&FrequentSection> {
        self.sections
            .iter()
            .filter(|s| !self.superseded_ids.contains(&s.id))
            .map(|s| &**s)
            .collect()
    }

    /// The outing floor a section list applies: enough distinct outings, or
    /// a pin, which freezes the section's existence whatever its support.
    pub(crate) fn meets_section_floor(outings: u32, pinned: bool, min: u32) -> bool {
        outings >= min || pinned
    }

    /// The activity's sport, read through the one owner: the synced metrics
    /// sport, else the track's, else the stored body's type.
    pub(crate) fn sport_of_activity(&self, activity_id: &str) -> Option<String> {
        crate::persistence::activities::pooled::activity_sport(&self.db, activity_id)
    }

    /// The stored catalogue narrowed by sport and distinct outings, through
    /// the one filter the sections export reads. A pin exempts only the
    /// outing floor, never the sport filter.
    pub fn get_sections_filtered(
        &self,
        sport_type: Option<&str>,
        min_visits: Option<u32>,
    ) -> Vec<FrequentSection> {
        pooled::catalogue_sections(&self.db, sport_type, min_visits)
    }

    /// An accepted section leaves the registry's care, so the flag is set on
    /// the visible copy alone and the registry row keeps the auto payload it
    /// relinquishes.
    pub fn mark_sections_accepted_in_memory(&mut self, section_ids: &[String]) {
        let accepted: HashSet<&str> = section_ids.iter().map(String::as_str).collect();
        for section in &mut self.sections {
            if accepted.contains(section.id.as_str()) {
                Arc::make_mut(section).is_user_defined = true;
            }
        }
    }

    /// Refresh a section in memory from the database. Auto and custom
    /// sections are both cached in `self.sections`, so this applies to any
    /// row. A disabled row is dropped from memory instead, as `load_sections`
    /// leaves it out. Call it after modifying a section's polyline or activity
    /// list.
    pub fn refresh_section_in_memory(&mut self, section_id: &str) {
        self.refresh_sections_in_memory(&[section_id.to_owned()]);
    }

    /// Refresh each of the sections from the database in one pass over the
    /// catalogue: one index of where each section sits, instead of a walk to
    /// find each.
    pub fn refresh_sections_in_memory(&mut self, section_ids: &[String]) {
        let mut at: HashMap<String, usize> = self
            .sections
            .iter()
            .enumerate()
            .map(|(i, s)| (s.id.clone(), i))
            .collect();
        let mut disabled: HashSet<&str> = HashSet::new();
        for id in section_ids {
            match self.load_section_for_memory(id) {
                SectionLoad::Skip => {}
                SectionLoad::Disabled => {
                    disabled.insert(id.as_str());
                }
                SectionLoad::Fresh(section) => match at.get(id) {
                    Some(&i) => self.sections[i] = section,
                    None => {
                        at.insert(id.clone(), self.sections.len());
                        self.sections.push(section);
                    }
                },
            }
        }
        if !disabled.is_empty() {
            self.sections.retain(|s| !disabled.contains(s.id.as_str()));
            self.invalidate_perf_cache();
        }
    }

    /// Read a section as memory holds it. Auto and custom
    /// sections are both cached in `self.sections`, so this applies to any
    /// row. A disabled row is dropped from memory instead, as `load_sections`
    /// leaves it out. Call it after modifying a section's polyline or activity
    /// list.
    pub(super) fn load_section_for_memory(&self, section_id: &str) -> SectionLoad {
        type SectionRow = (
            String,
            String,
            Option<String>,
            Option<String>,
            f64,
            Option<String>,
            Option<f64>,
            Option<u32>,
            Option<f64>,
            Option<String>,
            Option<String>,
            Option<u32>,
            Option<i32>,
            Option<f64>,
            Option<String>,
            Option<String>,
            Option<Vec<u8>>,
            Option<Vec<u8>>,
            Option<f64>,
            Option<f64>,
            Option<u32>,
            Option<u32>,
            bool,
            bool,
        );
        let section_data: Option<SectionRow> = {
            // Cached: the attach loop refreshes one section per match and the
            // parse of these twenty-three columns is the cost, not the row.
            let mut stmt = match self.db.prepare_cached(
                "SELECT section_type, sport_type, name, polyline_json, distance_meters,
                        representative_activity_id, confidence, observation_count, average_spread,
                        point_density_json, scale, version, is_user_defined, stability,
                        created_at, updated_at, polyline_blob, point_density_blob,
                        elevation_gain_m, avg_grade_percent,
                        rep_start_index, rep_end_index, rep_reversed, disabled
                 FROM sections WHERE id = ?",
            ) {
                Ok(s) => s,
                Err(_) => return SectionLoad::Skip,
            };

            stmt.query_row(params![section_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,           // section_type
                    row.get::<_, String>(1)?,           // sport_type
                    row.get::<_, Option<String>>(2)?,   // name
                    row.get::<_, Option<String>>(3)?,   // polyline_json
                    row.get::<_, f64>(4)?,              // distance_meters
                    row.get::<_, Option<String>>(5)?,   // representative_activity_id
                    row.get::<_, Option<f64>>(6)?,      // confidence
                    row.get::<_, Option<u32>>(7)?,      // observation_count
                    row.get::<_, Option<f64>>(8)?,      // average_spread
                    row.get::<_, Option<String>>(9)?,   // point_density_json
                    row.get::<_, Option<String>>(10)?,  // scale
                    row.get::<_, Option<u32>>(11)?,     // version
                    row.get::<_, Option<i32>>(12)?,     // is_user_defined
                    row.get::<_, Option<f64>>(13)?,     // stability
                    row.get::<_, Option<String>>(14)?,  // created_at
                    row.get::<_, Option<String>>(15)?,  // updated_at
                    row.get::<_, Option<Vec<u8>>>(16)?, // polyline_blob
                    row.get::<_, Option<Vec<u8>>>(17)?, // point_density_blob
                    row.get::<_, Option<f64>>(18)?,     // elevation_gain_m
                    row.get::<_, Option<f64>>(19)?,     // avg_grade_percent
                    row.get::<_, Option<u32>>(20)?,     // rep_start_index
                    row.get::<_, Option<u32>>(21)?,     // rep_end_index
                    row.get::<_, bool>(22)?,            // rep_reversed
                    row.get::<_, bool>(23)?,            // disabled
                ))
            })
            .ok()
        };

        let (
            _section_type,
            sport_type,
            name,
            polyline_json,
            distance_meters,
            representative_activity_id,
            confidence,
            observation_count,
            average_spread,
            point_density_json,
            scale,
            version,
            is_user_defined,
            stability,
            created_at,
            updated_at,
            polyline_blob,
            point_density_blob,
            elevation_gain_m,
            avg_grade_percent,
            rep_start_index,
            rep_end_index,
            rep_reversed,
            disabled,
        ) = match section_data {
            Some(data) => data,
            None => return SectionLoad::Skip, // Section not found
        };

        // load_sections holds only the rows with disabled = 0, so a removed
        // section leaves memory here and comes back only through enable_section.
        if disabled {
            return SectionLoad::Disabled;
        }

        // Both auto and custom sections are cached in memory now: the in-memory
        // matcher (index_new_activity) scans get_sections(), so a custom section
        // must be there for a new activity to join it. save_sections_over skips
        // user-defined rows, so caching custom here cannot round-trip into an
        // 'auto' re-insert.

        // Get activity IDs from junction table (deduplicated)
        let activity_ids: Vec<String> = {
            let mut stmt = match self.db.prepare(
                "SELECT DISTINCT sa.activity_id FROM section_activities sa
                 WHERE sa.section_id = ? AND sa.excluded = 0
                 ORDER BY sa.activity_id",
            ) {
                Ok(s) => s,
                Err(_) => return SectionLoad::Skip,
            };
            stmt.query_map(params![section_id], |row| row.get(0))
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
                .unwrap_or_default()
        };

        // The cached blob first, then the reference triple, so a refresh after a
        // cleared cache reads the same line the load does.
        let polyline: Vec<GpsPoint> = match geometry::line(
            &self.db,
            polyline_blob.as_deref(),
            polyline_json.as_deref(),
            geometry::reference(
                representative_activity_id.as_deref(),
                rep_start_index,
                rep_end_index,
                rep_reversed,
            ),
        ) {
            Ok(p) => p,
            Err(e) => {
                log::error!(
                    "veloqrs: [refresh_section_in_memory] Failed to decode polyline for {}: {}",
                    section_id,
                    e
                );
                return SectionLoad::Skip;
            }
        };
        let Ok(point_density) = decode_point_density(
            point_density_blob.as_deref(),
            point_density_json.as_deref(),
            section_id,
            9,
            17,
        ) else {
            return SectionLoad::Skip;
        };
        let point_density = point_density.unwrap_or_default();

        // The trigger-maintained column: one row per pass, no lap_time gate.
        let visit_count: u32 = self
            .db
            .query_row(
                "SELECT visit_count FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .unwrap_or(activity_ids.len() as u32);

        let (enrichment, rank) = self.read_enrichment(section_id);
        let updated_section = FrequentSection {
            id: section_id.to_string(),
            name,
            sport_type,
            polyline,
            representative_activity_id: representative_activity_id.unwrap_or_default(),
            // Dropping this here would demote an exact section to consensus on
            // the next save, permanently.
            representative_range: rep_start_index.zip(rep_end_index),
            representative_reversed: rep_reversed,
            activity_ids,
            // From the junction table: `save_sections_over` writes junction rows
            // FROM this field, so a blank here turns the next save into a
            // wipe of the section's traversals.
            activity_portions: self.get_section_portions(section_id),
            visit_count,
            distance_meters,
            activity_traces: std::collections::HashMap::new(), // Not stored in DB
            confidence: confidence.unwrap_or(0.0),
            observation_count: observation_count.unwrap_or(0),
            average_spread: average_spread.unwrap_or(0.0),
            point_density,
            scale,
            is_user_defined: is_user_defined.unwrap_or(0) != 0,
            stability: stability.unwrap_or(0.0),
            elevation_gain_m,
            avg_grade_percent,
            version: version.unwrap_or(1),
            updated_at,
            created_at,
            enrichment,
            rank,
        };

        SectionLoad::Fresh(Arc::new(updated_section))
    }

    /// Remove a section from in-memory cache.
    /// Call this after deleting a section.
    pub fn remove_section_from_memory(&mut self, section_id: &str) {
        self.remove_sections_from_memory(&[section_id.to_owned()]);
    }

    /// Remove each of the sections from the in-memory cache in one pass.
    pub fn remove_sections_from_memory(&mut self, section_ids: &[String]) {
        let gone: HashSet<&str> = section_ids.iter().map(String::as_str).collect();
        self.sections.retain(|s| !gone.contains(s.id.as_str()));
        self.invalidate_perf_cache();
        log::debug!(
            "veloqrs: [remove_sections_from_memory] Removed {} sections from memory",
            section_ids.len()
        );
    }
}
