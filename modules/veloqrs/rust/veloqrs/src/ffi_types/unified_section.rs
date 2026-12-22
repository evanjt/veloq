//! Unified Section Type.

use super::*;
use serde::{Deserialize, Serialize};

/// Which sections a read wants. Every field is a narrowing, and an empty
/// filter is every visible section.
///
/// One record rather than a call per narrowing: every read returns the same
/// list, and the corridor-name overlay is applied once behind it.
#[derive(Debug, Clone, Default, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionFilter {
    /// Only this sport's sections.
    #[uniffi(default = None)]
    pub sport_type: Option<String>,
    /// Only sections visited at least this many times.
    #[uniffi(default = None)]
    pub min_visits: Option<u32>,
    /// Only "auto" or only "custom" sections.
    #[uniffi(default = None)]
    pub section_type: Option<String>,
    /// Only sections this activity passes through.
    #[uniffi(default = None)]
    pub activity_id: Option<String>,
}

/// Unified section for FFI. Represents both auto-detected and custom sections
/// with the same structure.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSection {
    pub id: String,
    pub section_type: String,
    pub name: Option<String>,
    /// Every sport whose included outings have taken the section, sorted. A
    /// section has no sport of its own, so this set is the whole answer.
    pub sport_types: Vec<String>,
    #[serde(with = "crate::remote::bytes")]
    pub encoded_polyline: Vec<u8>,
    /// Unit: metre.
    pub distance_meters: f64,
    pub representative_activity_id: Option<String>,
    pub activity_ids: Vec<String>,
    /// Each activity's portion of the section. Only the in-memory catalogue
    /// carries these, so the database path sends an empty list.
    pub activity_portions: Vec<FfiSectionPortion>,
    /// Unit: count.
    pub visit_count: u32,
    /// Start of the newest included, complete traversal; None when it has none
    /// or the read did not date it.
    /// Unit: epoch_second.
    pub last_date: Option<f64>,
    // Auto-specific metadata (None for custom sections)
    /// Unit: ratio.
    pub confidence: Option<f64>,
    /// Unit: count.
    pub observation_count: Option<u32>,
    /// Unit: ratio.
    pub average_spread: Option<f64>,
    /// Unit: count.
    pub point_density: Option<Vec<u32>>,
    pub scale: Option<String>,
    pub is_user_defined: bool,
    /// Unit: ratio.
    pub stability: Option<f64>,
    /// Unit: metre.
    pub elevation_gain_m: Option<f64>,
    /// Unit: percent.
    pub avg_grade_percent: Option<f64>,
    /// Unit: identifier.
    pub version: Option<u32>,
    pub updated_at: Option<String>,
    pub created_at: String,
    /// Routes the section's activities are grouped into, from the junction join
    pub route_ids: Option<Vec<String>>,
    // Custom-specific fields (None for auto sections)
    pub source_activity_id: Option<String>,
    /// Unit: index.
    pub start_index: Option<u32>,
    /// Unit: index.
    pub end_index: Option<u32>,
    // Visibility state
    pub disabled: bool,
    pub superseded_by: Option<String>,
    /// Unit: metre.
    pub elevation_loss_m: Option<f64>,
    /// The vertical the section's header and row print, chosen once by
    /// `sections::shown_elevation`, the same figure the list row carries.
    /// Unit: metre.
    pub elevation_m: Option<f64>,
    /// Whether `elevation_m` is the loss rather than the gain.
    pub elevation_is_loss: bool,
    /// Unit: percent.
    pub max_grade_percent: Option<f64>,
    pub klass: Option<String>,
    pub is_lift: bool,
    /// Unit: point.
    pub rank_score: Option<f64>,
    /// Unit: point.
    pub sport_rank_score: Option<f64>,
}

impl From<crate::sections::Section> for FfiSection {
    fn from(s: crate::sections::Section) -> Self {
        let shown = crate::sections::shown_elevation(
            s.elevation_gain_m,
            s.elevation_loss_m,
            s.klass.as_deref(),
        );
        Self {
            id: s.id,
            section_type: s.section_type.as_str().to_string(),
            name: s.name,
            sport_types: s.sport_types,
            encoded_polyline: crate::persistence::codec::encode_polyline(&s.polyline),
            distance_meters: s.distance_meters,
            representative_activity_id: s.representative_activity_id,
            activity_ids: s.activity_ids,
            activity_portions: Vec::new(),
            visit_count: s.visit_count,
            last_date: None,
            confidence: s.confidence,
            observation_count: s.observation_count,
            average_spread: s.average_spread,
            point_density: s.point_density,
            scale: s.scale,
            is_user_defined: s.is_user_defined,
            stability: s.stability,
            elevation_gain_m: s.elevation_gain_m,
            avg_grade_percent: s.avg_grade_percent,
            elevation_loss_m: s.elevation_loss_m,
            elevation_m: shown.map(|(metres, _)| metres),
            elevation_is_loss: shown.is_some_and(|(_, loss)| loss),
            max_grade_percent: s.max_grade_percent,
            klass: s.klass,
            is_lift: s.is_lift,
            rank_score: s.rank_score,
            sport_rank_score: s.sport_rank_score,
            version: s.version,
            updated_at: s.updated_at,
            created_at: s.created_at,
            route_ids: s.route_ids,
            source_activity_id: s.source_activity_id,
            start_index: s.start_index,
            end_index: s.end_index,
            disabled: s.disabled,
            superseded_by: s.superseded_by,
        }
    }
}

impl FfiSection {
    pub(crate) fn with_last_date(mut self, last_date: Option<f64>) -> Self {
        self.last_date = last_date;
        self
    }

    pub(crate) fn with_portions(mut self, portions: Vec<tracematch::SectionPortion>) -> Self {
        self.activity_portions = portions.into_iter().map(FfiSectionPortion::from).collect();
        self
    }
}

/// Catalogue-only conversion. The catalogue does not model stored type,
/// visibility, source slice, route ids or the sports its outings were, so
/// row-backed reads use `Section`.
impl From<&tracematch::FrequentSection> for FfiSection {
    fn from(s: &tracematch::FrequentSection) -> Self {
        let klass = s.enrichment.klass.map(|k| k.as_str().to_string());
        let shown = crate::sections::shown_elevation(
            s.elevation_gain_m,
            s.enrichment.elevation_loss_m,
            klass.as_deref(),
        );
        Self {
            id: s.id.clone(),
            section_type: crate::sections::SectionType::Auto.as_str().to_string(),
            name: s.name.clone(),
            sport_types: Vec::new(),
            encoded_polyline: crate::persistence::codec::encode_polyline(&s.polyline),
            distance_meters: s.distance_meters,
            representative_activity_id: Some(s.representative_activity_id.clone()),
            activity_ids: s.activity_ids.clone(),
            activity_portions: s
                .activity_portions
                .iter()
                .cloned()
                .map(FfiSectionPortion::from)
                .collect(),
            visit_count: s.visit_count,
            last_date: None,
            confidence: Some(s.confidence),
            observation_count: Some(s.observation_count),
            average_spread: Some(s.average_spread),
            point_density: Some(s.point_density.clone()),
            scale: s.scale.clone(),
            is_user_defined: s.is_user_defined,
            stability: Some(s.stability),
            elevation_gain_m: s.elevation_gain_m,
            avg_grade_percent: s.avg_grade_percent,
            version: Some(s.version),
            updated_at: s.updated_at.clone(),
            created_at: s.created_at.clone().unwrap_or_default(),
            route_ids: None,
            source_activity_id: None,
            start_index: None,
            end_index: None,
            disabled: false,
            superseded_by: None,
            elevation_loss_m: s.enrichment.elevation_loss_m,
            elevation_m: shown.map(|(metres, _)| metres),
            elevation_is_loss: shown.is_some_and(|(_, loss)| loss),
            max_grade_percent: s.enrichment.max_grade_percent,
            klass,
            is_lift: s.enrichment.is_lift,
            rank_score: s.rank.as_ref().map(|r| r.score),
            sport_rank_score: s.rank.as_ref().map(|r| r.sport_score),
        }
    }
}

impl From<tracematch::FrequentSection> for FfiSection {
    fn from(s: tracematch::FrequentSection) -> Self {
        Self::from(&s)
    }
}

// ============================================================================
