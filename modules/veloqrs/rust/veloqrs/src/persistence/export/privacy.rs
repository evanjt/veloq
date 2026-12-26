use super::*;

/// Where the athlete lives, and how much of a track around it never leaves the
/// device in an export.
///
/// A ride's first and last fix are the most repeated coordinates in a library,
/// so an export handed to a coach or attached to a support thread carries the
/// door. Trimming happens here and nowhere else: the stored track, the
/// reference triple and every `start_index` are untouched, so the detector's
/// output does not move and a section's geometry on the device is unchanged.
#[derive(Debug, Clone, Copy)]
pub struct PrivacyTrim {
    /// Where the athlete lives. `None` is a home that was chosen and is not
    /// held here, as after a restore: the trim then fails closed and cuts
    /// around where each track itself starts and stops.
    pub home: Option<(f64, f64)>,
    /// Metres. Zero is off, which is exactly the behaviour before this existed.
    pub radius_m: f64,
    /// The library's secret for placing the hidden zone, drawn again whenever
    /// the home changes. It never leaves the device in a record or an export.
    pub seed: u64,
}

/// The circle an export cuts out. It is not centred on the home: every cut
/// end of every file would then lie on one circle around the front door, and
/// a few files fix it. The centre is displaced from the anchor by between 30%
/// and 60% of the chosen radius, and the radius grows by the same distance, so
/// the chosen distance around the anchor is always inside it.
#[derive(Debug, Clone, Copy)]
pub(super) struct Zone {
    pub(super) centre: (f64, f64),
    pub(super) radius_m: f64,
}

impl Zone {
    pub(super) fn contains(&self, p: &GpsPoint) -> bool {
        super::super::haversine_distance_meters(
            p.latitude,
            p.longitude,
            self.centre.0,
            self.centre.1,
        ) <= self.radius_m
    }

    pub(super) fn contains_at(&self, lat: f64, lng: f64) -> bool {
        super::super::haversine_distance_meters(lat, lng, self.centre.0, self.centre.1)
            <= self.radius_m
    }
}

/// One step of a 64-bit mixing function, so a seed and a cell give offsets
/// that do not depend on the toolchain's hasher.
pub(super) fn mix(value: u64) -> u64 {
    let mut z = value.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// A value in `[0, 1)` from the top bits of `bits`.
pub(super) fn unit(bits: u64) -> f64 {
    (bits >> 11) as f64 / (1u64 << 53) as f64
}

/// Fewer points than this is not a track, so the activity is named in the skip
/// ledger rather than exported as a degenerate one.
pub(super) const MIN_EXPORTABLE_POINTS: usize = 2;

/// The displacement of the zone, as a share of the chosen radius.
pub(super) const ZONE_OFFSET_MIN: f64 = 0.3;
pub(super) const ZONE_OFFSET_SPAN: f64 = 0.3;

/// A grid cell about a kilometre wide, so that tracks starting at one place
/// share one displacement when no home is held.
pub(super) fn cell_key((lat, lng): (f64, f64)) -> u64 {
    let cell = |degrees: f64| (degrees * 100.0).floor() as i64 as u64;
    mix(cell(lat)) ^ cell(lng).rotate_left(32)
}

/// Metres cut from each end of an activity's or a route's track while the
/// athlete has not said whether to leave the start and end out.
pub const UNANSWERED_RADIUS_M: f64 = 250.0;

impl PrivacyTrim {
    /// The same trim, read through a connection, for a single export that
    /// takes no engine lock.
    pub fn from_connection(conn: &rusqlite::Connection) -> Result<Option<Self>, String> {
        Self::from_reader(|key| super::super::settings::setting_from(conn, key))
    }

    /// The trim for an activity's track, and for a route's representative
    /// track, which is one track an athlete may have started at home. An
    /// athlete who has not yet answered whether to leave the start and end out
    /// has no radius row, and that state shares the least: each end is cut
    /// around where the track itself starts and stops, at
    /// [`UNANSWERED_RADIUS_M`]. A stored radius, zero included, is an answer
    /// and is read as stored. A section line reads [`Self::from_connection`],
    /// which answers no trim until asked, because a section is a shared stretch
    /// of road.
    pub fn for_activity(conn: &rusqlite::Connection) -> Result<Option<Self>, String> {
        Self::activity_from_reader(|key| super::super::settings::setting_from(conn, key))
    }

    pub(super) fn activity_from_reader(
        read: impl Fn(&str) -> SqlResult<Option<String>>,
    ) -> Result<Option<Self>, String> {
        if let Some(trim) = Self::from_reader(&read)? {
            return Ok(Some(trim));
        }
        let answered = read(super::super::settings_keys::EXPORT_PRIVACY_RADIUS_M)
            .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?
            .is_some();
        if answered {
            return Ok(None);
        }
        // The zone is displaced by the library's own seed, so the cut ends of
        // the files it shares do not sit on a circle anyone can place.
        let seed = read(super::super::settings_keys::EXPORT_ZONE_SEED)
            .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?
            .and_then(|raw| raw.parse::<u64>().ok())
            .ok_or_else(|| "The export zone seed could not be read".to_string())?;
        Ok(Some(Self {
            home: None,
            radius_m: UNANSWERED_RADIUS_M,
            seed,
        }))
    }

    /// Reads the radius, then the home when the radius asks for a trim. A row
    /// that is absent, or a radius of zero, is no trim and reads no further.
    pub(super) fn from_reader(
        read: impl Fn(&str) -> SqlResult<Option<String>>,
    ) -> Result<Option<Self>, String> {
        let number = |key: &str| -> Result<Option<f64>, String> {
            let stored = read(key)
                .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?;
            let Some(raw) = stored else {
                return Ok(None);
            };
            raw.parse::<f64>()
                .ok()
                .filter(|value| value.is_finite())
                .map(Some)
                .ok_or_else(|| {
                    "The export privacy settings hold a value that is not a number".to_string()
                })
        };
        let Some(radius_m) = number(super::super::settings_keys::EXPORT_PRIVACY_RADIUS_M)? else {
            return Ok(None);
        };
        if radius_m <= 0.0 {
            return Ok(None);
        }
        let (home_lat, home_lng) = (
            number(super::super::settings_keys::EXPORT_HOME_LAT)?,
            number(super::super::settings_keys::EXPORT_HOME_LNG)?,
        );
        let home = match (home_lat, home_lng) {
            (Some(lat), Some(lng)) => Some((lat, lng)),
            _ => {
                // A home that was chosen and is not held leaves no door to
                // cut around, and an export that went out whole would give it
                // away, so the ends of each track stand in for it.
                let chosen = read(super::super::settings_keys::EXPORT_HOME_CHOSEN)
                    .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?
                    .is_some();
                if !chosen {
                    return Ok(None);
                }
                None
            }
        };
        let seed = match read(super::super::settings_keys::EXPORT_ZONE_SEED)
            .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?
        {
            Some(raw) => raw.parse::<u64>().map_err(|_| {
                "The export privacy settings hold a value that is not a number".to_string()
            })?,
            None => 0,
        };
        Ok(Some(Self {
            home,
            radius_m,
            seed,
        }))
    }

    /// The zone around `anchor`: the home itself, or with no home the track's
    /// own end.
    pub(super) fn zone(&self, anchor: (f64, f64)) -> Zone {
        let key = match self.home {
            Some(_) => 0,
            None => cell_key(anchor),
        };
        let drawn = mix(self.seed ^ key);
        let share = ZONE_OFFSET_MIN + ZONE_OFFSET_SPAN * unit(drawn);
        let angle = std::f64::consts::TAU * unit(mix(drawn));
        let offset_m = share * self.radius_m;
        let lat = anchor.0 + offset_m * angle.cos() / METRES_PER_DEGREE;
        let lng = anchor.1
            + offset_m * angle.sin()
                / (METRES_PER_DEGREE * anchor.0.to_radians().cos().abs().max(1e-6));
        Zone {
            centre: (lat, lng),
            radius_m: self.radius_m * (1.0 + share),
        }
    }

    /// The zones the start and the end of a track are cut by: the one zone of
    /// the home for both, or with no home one around each end.
    pub(super) fn zones(&self, first: (f64, f64), last: (f64, f64)) -> (Zone, Zone) {
        match self.home {
            Some(home) => {
                let zone = self.zone(home);
                (zone, zone)
            }
            None => (self.zone(first), self.zone(last)),
        }
    }

    /// The track with its two ends cut and no hole in it, for a line that is
    /// one navigable path, or `None` when too little is left.
    pub fn apply(&self, points: &[GpsPoint]) -> Option<Vec<GpsPoint>> {
        if self.radius_m <= 0.0 || points.is_empty() {
            return Some(points.to_vec());
        }
        let points = finite_points(points);
        let points = points.as_slice();
        let (head, tail) = (points.first()?, points.last()?);
        let (start, end) = self.zones(
            (head.latitude, head.longitude),
            (tail.latitude, tail.longitude),
        );
        let first = points.iter().position(|p| !start.contains(p))?;
        let last = points.iter().rposition(|p| !end.contains(p))?;
        let kept = &points[first..=last];
        (kept.len() >= MIN_EXPORTABLE_POINTS).then(|| kept.to_vec())
    }

    /// The track as separate runs of points, with every point inside the zone
    /// removed wherever it lies, so a ride that passes the door mid-way does
    /// not carry it. `None` when too little is left to be a track.
    pub fn apply_segments(&self, points: &[GpsPoint]) -> Option<Vec<Vec<GpsPoint>>> {
        if self.radius_m <= 0.0 || points.is_empty() {
            return Some(vec![points.to_vec()]);
        }
        let points = finite_points(points);
        let (head, tail) = (points.first()?, points.last()?);
        let (start, end) = self.zones(
            (head.latitude, head.longitude),
            (tail.latitude, tail.longitude),
        );
        let mut segments: Vec<Vec<GpsPoint>> = Vec::new();
        let mut open = false;
        for point in &points {
            if start.contains(point) || end.contains(point) {
                open = false;
                continue;
            }
            if !open {
                segments.push(Vec::new());
                open = true;
            }
            if let Some(run) = segments.last_mut() {
                run.push(*point);
            }
        }
        let kept: usize = segments.iter().map(Vec::len).sum();
        (kept >= MIN_EXPORTABLE_POINTS).then_some(segments)
    }
}

/// The fixes that have a position. One with none is neither inside nor
/// outside a zone, and would stop a cut at the door, so the writers drop it
/// first.
pub(super) fn finite_points(points: &[GpsPoint]) -> Vec<GpsPoint> {
    points
        .iter()
        .filter(|p| p.latitude.is_finite() && p.longitude.is_finite())
        .cloned()
        .collect()
}

/// What the trim would do to the library as it stands.
///
/// A radius in metres means nothing on its own. The number that makes the
/// setting concrete is how many rides it reaches, and how many it would leave
/// out of the archive altogether.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct ExportPrivacyPreview {
    /// Activities an export would write at all, the denominator.
    pub with_track: u32,
    /// Activities whose first or last fix lies inside the radius, so the
    /// exported copy is shorter than the stored one.
    pub touched: u32,
    /// Activities the export would leave out and name in the skip ledger.
    pub dropped: u32,
    /// The cut zone's centre, so the map draws the circle the export cuts and
    /// not the one around the home. The home itself when the radius is zero.
    pub zone_lat: f64,
    pub zone_lng: f64,
    /// The cut zone's radius in metres; zero when there is no trim.
    pub zone_radius_m: f64,
}

/// Longitude degrees spanning `radius_m` at this latitude, bounded so a
/// latitude near the pole widens the box rather than dividing by zero.
pub(super) fn lng_span_degrees(lat: f64, radius_m: f64) -> f64 {
    let shrink = lat.to_radians().cos().abs().max(1e-6);
    (radius_m / (METRES_PER_DEGREE * shrink)).min(180.0)
}

/// What a trim at this home and radius would do to the current library.
///
/// Counts by the zone an export cuts, built from the library's stored seed, so
/// the number matches the files: the displaced circle, and every point of a
/// track, so a ride that passes the door mid-way is touched. Stored bounding
/// boxes choose the candidates, and only a track whose box meets the zone is
/// decoded. `dropped` is the rides the cut leaves too short to export.
pub(crate) fn export_privacy_preview_from(
    conn: &rusqlite::Connection,
    home_lat: f64,
    home_lng: f64,
    radius_m: f64,
) -> SqlResult<ExportPrivacyPreview> {
    let with_track: u32 =
        conn.query_row("SELECT COUNT(*) FROM gps_tracks", [], |row| row.get(0))?;
    let none = ExportPrivacyPreview {
        with_track,
        touched: 0,
        dropped: 0,
        zone_lat: home_lat,
        zone_lng: home_lng,
        zone_radius_m: 0.0,
    };

    if radius_m.is_nan() || radius_m <= 0.0 || !home_lat.is_finite() || !home_lng.is_finite() {
        return Ok(none);
    }

    let seed =
        super::super::settings::setting_from(conn, super::super::settings_keys::EXPORT_ZONE_SEED)?
            .and_then(|raw| raw.parse::<u64>().ok())
            .unwrap_or(0);
    let trim = PrivacyTrim {
        home: Some((home_lat, home_lng)),
        radius_m,
        seed,
    };
    let zone = trim.zone((home_lat, home_lng));

    let lat_span = zone.radius_m / METRES_PER_DEGREE;
    let lng_span = lng_span_degrees(zone.centre.0, zone.radius_m);
    let (lat_lo, lat_hi) = (zone.centre.0 - lat_span, zone.centre.0 + lat_span);
    let (lng_lo, lng_hi) = (zone.centre.1 - lng_span, zone.centre.1 + lng_span);

    let mut stmt = conn.prepare(
        "SELECT a.id
         FROM activities a
         JOIN gps_tracks g ON g.activity_id = a.id
         WHERE a.max_lat >= ?1 AND a.min_lat <= ?2 AND a.max_lng >= ?3 AND a.min_lng <= ?4",
    )?;
    let ids = stmt
        .query_map([lat_lo, lat_hi, lng_lo, lng_hi], |row| {
            row.get::<_, String>(0)
        })?
        .collect::<SqlResult<Vec<_>>>()?;

    let mut touched: u32 = 0;
    let mut dropped: u32 = 0;
    for id in ids {
        let super::super::codec::TrackRead::Present(points) =
            super::super::codec::read_track(conn, &id)
        else {
            continue;
        };
        if !points.iter().any(|p| zone.contains(p)) {
            continue;
        }
        touched += 1;
        if trim.apply_segments(&points).is_none() {
            dropped += 1;
        }
    }

    Ok(ExportPrivacyPreview {
        touched,
        dropped,
        zone_lat: zone.centre.0,
        zone_lng: zone.centre.1,
        zone_radius_m: zone.radius_m,
        ..none
    })
}

/// The trim [`PrivacyTrim::for_activity`] would apply, read in one settings pass so
/// the phone never re-derives it from the rows.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct ExportTrimState {
    /// False when exports carry the full track.
    pub trims: bool,
    /// True when cut around the stored home, false when around each track's own
    /// start and end, whether chosen or the unanswered default.
    pub around_home: bool,
    /// Metres cut from each end, zero when `trims` is false.
    pub radius_m: f64,
    /// False while the athlete has not answered the share question.
    pub answered: bool,
}

pub(crate) fn export_trim_state_from(
    conn: &rusqlite::Connection,
) -> Result<ExportTrimState, String> {
    let answered = super::super::settings::setting_from(
        conn,
        super::super::settings_keys::EXPORT_PRIVACY_RADIUS_M,
    )
    .map_err(|e| format!("Failed to read the export privacy settings: {}", e))?
    .is_some();
    Ok(match PrivacyTrim::for_activity(conn)? {
        None => ExportTrimState {
            trims: false,
            around_home: false,
            radius_m: 0.0,
            answered,
        },
        Some(trim) => ExportTrimState {
            trims: true,
            around_home: trim.home.is_some(),
            radius_m: trim.radius_m,
            answered,
        },
    })
}

impl PrivacyTrim {
    /// The trim [`Self::for_activity`] applies, as a screen reports it.
    pub fn activity_state(conn: &rusqlite::Connection) -> Result<crate::FfiExportTrim, String> {
        let state = export_trim_state_from(conn)?;
        let around = match (state.trims, state.around_home) {
            (false, _) => crate::FfiExportTrimAround::Nothing,
            (true, true) => crate::FfiExportTrimAround::Home,
            (true, false) => crate::FfiExportTrimAround::Ends,
        };
        Ok(crate::FfiExportTrim {
            around,
            radius_m: state.radius_m,
            chosen: state.answered,
        })
    }
}

impl PersistentEngine {
    /// What a trim at this home and radius would do to the current library.
    /// The count is `export_privacy_preview_from` over the engine's connection.
    pub fn export_privacy_preview(
        &self,
        home_lat: f64,
        home_lng: f64,
        radius_m: f64,
    ) -> SqlResult<ExportPrivacyPreview> {
        export_privacy_preview_from(&self.db, home_lat, home_lng, radius_m)
    }
}

/// A home the athlete can confirm, and how sure the guess is.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedHome {
    /// Unit: degree.
    pub latitude: f64,
    /// Unit: degree.
    pub longitude: f64,
    /// Rides whose first or last fix falls in the cluster.
    /// Unit: count.
    pub activity_count: u32,
    /// Endpoints in the cluster, of every endpoint in the library.
    /// Unit: ratio.
    pub endpoint_share: f64,
}

/// The cell edge the suggestion clusters on, and the radius the trim defaults
/// to. A ride's endpoints scatter by tens of metres around one door, so a
/// hundred is wide enough to gather them and narrow enough not to swallow the
/// next street.
pub(super) const HOME_CELL_M: f64 = 100.0;

/// Where the athlete's rides start and finish most often, or none when
/// there is not enough to guess from.
///
/// A guess, not an answer: it is offered for confirmation and the trim
/// stays off until someone confirms it. Endpoints are the first and last
/// fix of every stored track, which is the pair a bulk export would carry.
pub(crate) fn suggest_export_home_from(conn: &rusqlite::Connection) -> Option<SuggestedHome> {
    let endpoints = track_endpoints(conn);
    if endpoints.len() < 2 {
        return None;
    }

    // A cell grid rather than a clustering pass: the question is which
    // hundred metres, and every endpoint is one row.
    let mut cells: std::collections::HashMap<(i64, i64), Vec<(f64, f64)>> =
        std::collections::HashMap::new();
    let lat_cell = HOME_CELL_M / 111_320.0;
    for (lat, lng) in &endpoints {
        let lng_cell = HOME_CELL_M / (111_320.0 * lat.to_radians().cos().abs().max(0.01));
        cells
            .entry(((lat / lat_cell) as i64, (lng / lng_cell) as i64))
            .or_default()
            .push((*lat, *lng));
    }

    // Ties go to the lower cell key, so the same library suggests the same
    // home every time it is asked.
    let (_, densest) = cells
        .into_iter()
        .max_by_key(|(key, points)| (points.len(), std::cmp::Reverse(*key)))?;
    if densest.len() < 2 {
        return None;
    }

    // The cell picks the neighbourhood, distance picks the cluster. A door
    // near a cell edge scatters its endpoints across two cells, so counting
    // the cell alone undercounts it and pulls the centre to one side.
    let seed_lat = densest.iter().map(|(lat, _)| lat).sum::<f64>() / densest.len() as f64;
    let seed_lng = densest.iter().map(|(_, lng)| lng).sum::<f64>() / densest.len() as f64;
    let cluster: Vec<&(f64, f64)> = endpoints
        .iter()
        .filter(|(lat, lng)| {
            super::super::haversine_distance_meters(*lat, *lng, seed_lat, seed_lng) <= HOME_CELL_M
        })
        .collect();
    if cluster.len() < 2 {
        return None;
    }

    let count = cluster.len() as f64;
    Some(SuggestedHome {
        latitude: cluster.iter().map(|(lat, _)| lat).sum::<f64>() / count,
        longitude: cluster.iter().map(|(_, lng)| lng).sum::<f64>() / count,
        activity_count: cluster.len() as u32,
        endpoint_share: count / endpoints.len() as f64,
    })
}

/// The first and last fix of every stored track, as columns.
///
/// `signatures` holds both endpoints already, and the privacy preview this
/// suggestion is offered for reads them from there, so reading the same
/// rows keeps the suggestion and the trim looking at one set of
/// activities. Decoding every `gps_tracks` blob instead was a full-table
/// decode from a settings-row mount, for two points a row.
pub(super) fn track_endpoints(conn: &rusqlite::Connection) -> Vec<(f64, f64)> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT s.start_point_lat, s.start_point_lng, s.end_point_lat, s.end_point_lng
         FROM signatures s
         JOIN gps_tracks g ON g.activity_id = s.activity_id",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((
            row.get::<_, f64>(0)?,
            row.get::<_, f64>(1)?,
            row.get::<_, f64>(2)?,
            row.get::<_, f64>(3)?,
        ))
    }) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (start_lat, start_lng, end_lat, end_lng) in rows.flatten() {
        out.push((start_lat, start_lng));
        out.push((end_lat, end_lng));
    }
    out
}

impl PersistentEngine {
    /// Where the athlete's rides start and finish most often, or none when
    /// there is not enough to guess from. The guess is
    /// `suggest_export_home_from` over the engine's connection.
    #[cfg(test)]
    pub fn suggest_export_home(&self) -> Option<SuggestedHome> {
        suggest_export_home_from(&self.db)
    }
}
