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

#[cfg(test)]
mod tests {
    use super::*;

    fn at(id: &str, lat: f64, lng: f64, visits: u32, name: Option<&str>) -> AreaSection {
        AreaSection {
            id: id.to_string(),
            member: CentreMember {
                lat,
                lng,
                visits,
                name: name.map(str::to_string),
            },
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_first_band_is_the_fewest_sections_reaching_half_the_traversals() {
        assert_eq!(first_band_len(&[]), 0);
        assert_eq!(first_band_len(&[0, 0]), 0);
        assert_eq!(first_band_len(&[7]), 1);
        // 50 of 100 is half exactly.
        assert_eq!(first_band_len(&[10, 50, 10, 10, 10, 10]), 1);
        // 49 of 100 falls short, so a second section joins.
        assert_eq!(first_band_len(&[10, 49, 11, 10, 10, 10]), 2);
        // Even traversals need half the sections.
        assert_eq!(first_band_len(&[5, 5, 5, 5]), 2);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn sections_are_placed_in_areas_ranked_by_traversals_and_the_band_marks_the_busiest() {
        let sections = [
            at("far", 47.000, 7.000, 4, None),
            at("a", 46.500, 6.770, 30, Some("Mont Pèlerin climb")),
            at("b", 46.501, 6.771, 20, Some("Mont Pèlerin descent")),
            at("c", 46.502, 6.772, 1, None),
        ];
        let areas = section_areas(&sections);
        let of = |id: &str| areas.iter().find(|a| a.section_id == id).unwrap();
        assert!(of("a").has_typed_name);
        assert!(!of("c").has_typed_name);
        assert_eq!(of("a").area_rank, 0);
        assert_eq!(of("c").area_rank, 0);
        assert_eq!(of("a").area_name.as_deref(), Some("Mont Pèlerin"));
        assert_eq!(of("a").area_traversals, 51);
        assert_eq!(of("a").area_sections, 3);
        assert_eq!(of("far").area_rank, 1);
        assert_eq!(of("far").area_sections, 1);
        // 30 of 55 is past half: only "a" is in the band.
        assert!(of("a").in_first_band);
        assert!(!of("b").in_first_band);
        assert!(!of("far").in_first_band);
    }
}
