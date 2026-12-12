#[path = "../fixture_support/mod.rs"]
#[allow(dead_code)]
mod fixture_support;

#[path = "../lifecycle_support/mod.rs"]
mod lifecycle_support;

mod pinned_section_survives_pool_loss;

mod section_attribution;

mod section_blob_is_droppable;

mod section_count_matches_the_list;

mod section_enrichment;

mod section_events;

mod section_geometry_reference;

mod section_history;

mod section_portions_roundtrip;

mod section_sport_membership;

mod section_zero_visit_guard;
