//! Section Detection Types.

use serde::{Deserialize, Serialize};

/// Section config for FFI
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionConfig {
    /// Unit: metre.
    pub proximity_threshold: f64,
    /// Unit: metre.
    pub min_section_length: f64,
    /// Unit: metre.
    pub max_section_length: f64,
    /// Unit: count.
    pub min_activities: u32,
    /// Unit: metre.
    pub divergence_threshold: f64,
}

impl From<FfiSectionConfig> for tracematch::SectionConfig {
    fn from(c: FfiSectionConfig) -> Self {
        Self {
            proximity_threshold: c.proximity_threshold,
            min_section_length: c.min_section_length,
            max_section_length: c.max_section_length,
            min_activities: c.min_activities,
            divergence_threshold: c.divergence_threshold,
            // Pooling is not a user setting, so it stays off the FFI record.
            pool_sports: tracematch::SectionConfig::default().pool_sports,
        }
    }
}

impl From<&tracematch::SectionConfig> for FfiSectionConfig {
    fn from(c: &tracematch::SectionConfig) -> Self {
        Self {
            proximity_threshold: c.proximity_threshold,
            min_section_length: c.min_section_length,
            max_section_length: c.max_section_length,
            min_activities: c.min_activities,
            divergence_threshold: c.divergence_threshold,
        }
    }
}

impl Default for FfiSectionConfig {
    fn default() -> Self {
        Self::from(&tracematch::SectionConfig::default())
    }
}

/// Section portion for FFI
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionPortion {
    pub activity_id: String,
    /// Unit: index.
    pub start_index: u32,
    /// Unit: index.
    pub end_index: u32,
    /// Unit: metre.
    pub distance_meters: f64,
    pub direction: String,
}

impl From<tracematch::SectionPortion> for FfiSectionPortion {
    fn from(p: tracematch::SectionPortion) -> Self {
        Self {
            activity_id: p.activity_id,
            start_index: p.start_index,
            end_index: p.end_index,
            distance_meters: p.distance_meters,
            direction: p.direction.to_string(),
        }
    }
}

/// A named corridor: a durable user name keyed to ground, with its current
/// resolution onto the visible catalogue. `section_id` is None while the
/// name is dormant (no visible section covers its ground).
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiNamedCorridor {
    pub intent_id: String,
    pub name: String,
    #[serde(with = "crate::remote::bytes")]
    pub encoded_footprint: Vec<u8>,
    pub sport_type: Option<String>,
    pub created_at: String,
    pub section_id: Option<String>,
    /// Core coverage of the resolved section, 0 while the name is dormant.
    /// Unit: ratio.
    pub coverage: f64,
    pub primary: bool,
}

impl From<crate::persistence::sections::NamedCorridor> for FfiNamedCorridor {
    fn from(c: crate::persistence::sections::NamedCorridor) -> Self {
        Self {
            intent_id: c.intent_id,
            name: c.name,
            encoded_footprint: crate::persistence::codec::encode_polyline(&c.footprint),
            sport_type: c.sport_type,
            created_at: c.created_at,
            section_id: c.section_id,
            coverage: c.coverage,
            primary: c.primary,
        }
    }
}
