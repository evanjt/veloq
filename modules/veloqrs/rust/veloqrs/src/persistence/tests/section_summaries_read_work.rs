//! Scenario: the Routes list calls `get_summaries_with_count` on every open,
//! and an aggregation over the junction table inside it would make the open
//! cost grow with every activity ever matched to a section, while nothing
//! else failed.
//!
//! Expected behaviour: the count and the summaries (and the sport-filtered
//! variant the sport tabs use) execute the same number of SQLite virtual
//! machine steps against a library with four times the junction rows, because
//! they are column reads. `get_sections` returns the loaded sections and costs
//! no more steps for the extra junction rows either. The steps
//! come from SQLite's progress handler, which reads no clock.
