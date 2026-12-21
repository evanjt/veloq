//! Where each section sits in the catalogue's riding areas, and which sections
//! form the first band: the fewest that together hold half the traversals.

use super::*;
use crate::persistence::sections::preview::{CentreMember, riding_regions};
use tracematch::sections::Tunables;

/// How many of the most-travelled sections make the first band: the fewest
/// whose traversals reach half the catalogue's total. `visits` is in any order;
/// an empty catalogue, or one with no traversals, has no band.
pub(crate) fn first_band_len(visits: &[u32]) -> usize {
    let total: u64 = visits.iter().map(|&v| u64::from(v)).sum();
    if total == 0 {
        return 0;
    }
    let mut descending: Vec<u32> = visits.to_vec();
    descending.sort_unstable_by(|a, b| b.cmp(a));
    let mut held = 0u64;
    for (n, visits) in descending.iter().enumerate() {
        held += u64::from(*visits);
        if held * 2 >= total {
            return n + 1;
        }
    }
    descending.len()
}

/// One catalogue section as the area read sees it.
pub(crate) struct AreaSection {
    pub(crate) id: String,
    pub(crate) member: CentreMember,
}

/// Each section's area and band. Areas are the riding regions of the sections'
/// centres, ranked by traversals; a section belongs to the nearest region
/// centre. The band orders sections by traversals, then id.
pub(crate) fn section_areas(sections: &[AreaSection]) -> Vec<crate::FfiSectionArea> {
    if sections.is_empty() {
        return Vec::new();
    }
    let members: Vec<CentreMember> = sections
        .iter()
        .map(|s| CentreMember {
            lat: s.member.lat,
            lng: s.member.lng,
            visits: s.member.visits,
            name: s.member.name.clone(),
        })
        .collect();
    let centres = riding_regions(
        &members,
        &[],
        Tunables::DEFAULT.cluster_gap_m,
        true,
        "sections",
    );

    let mut order: Vec<usize> = (0..sections.len()).collect();
    order.sort_by(|&a, &b| {
        sections[b]
            .member
            .visits
            .cmp(&sections[a].member.visits)
            .then_with(|| sections[a].id.cmp(&sections[b].id))
    });
    let band = first_band_len(&members.iter().map(|m| m.visits).collect::<Vec<_>>());
    let mut in_band = vec![false; sections.len()];
    for &i in order.iter().take(band) {
        in_band[i] = true;
    }

    sections
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let (rank, centre) = centres
                .iter()
                .enumerate()
                .min_by(|(_, a), (_, b)| {
                    let da = crate::persistence::haversine_distance_meters(
                        s.member.lat,
                        s.member.lng,
                        a.lat,
                        a.lng,
                    );
                    let db = crate::persistence::haversine_distance_meters(
                        s.member.lat,
                        s.member.lng,
                        b.lat,
                        b.lng,
                    );
                    da.total_cmp(&db)
                })
                .expect("a non-empty catalogue has a region");
            crate::FfiSectionArea {
                section_id: s.id.clone(),
                area_rank: rank as u32,
                area_name: centre.name.clone(),
                area_traversals: centre.visit_total,
                area_sections: centre.section_count,
                in_first_band: in_band[i],
                has_typed_name: s.member.name.is_some(),
            }
        })
        .collect()
}

/// The visible catalogue's sections that carry bounds, read for the area read.
pub(crate) fn pooled_area_sections(conn: &Connection) -> Vec<AreaSection> {
    let names = sections::named::pooled::overlay_names(conn);
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT id, bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng, visit_count
         FROM sections
         WHERE bounds_min_lat IS NOT NULL AND {}
         ORDER BY id",
        sections::queries::pooled::VISIBLE_FILTER,
    )) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, f64>(1)?,
            row.get::<_, f64>(2)?,
            row.get::<_, f64>(3)?,
            row.get::<_, f64>(4)?,
            row.get::<_, Option<u32>>(5)?.unwrap_or(0),
        ))
    }) else {
        return Vec::new();
    };
    rows.flatten()
        .map(
            |(id, min_lat, max_lat, min_lng, max_lng, visits)| AreaSection {
                member: CentreMember {
                    lat: (min_lat + max_lat) * 0.5,
                    lng: (min_lng + max_lng) * 0.5,
                    visits,
                    name: names
                        .get(&id)
                        .filter(|n| !sections::named::is_section_handle(n))
                        .cloned(),
                },
                id,
            },
        )
        .collect()
}

/// The areas of the sections named in `ids`, in the order asked; an id the
/// catalogue does not hold is left out.
pub(crate) fn pooled_section_areas(
    conn: &Connection,
    ids: &[String],
) -> Vec<crate::FfiSectionArea> {
    let mut by_id: HashMap<String, crate::FfiSectionArea> =
        section_areas(&pooled_area_sections(conn))
            .into_iter()
            .map(|a| (a.section_id.clone(), a))
            .collect();
    ids.iter().filter_map(|id| by_id.remove(id)).collect()
}
