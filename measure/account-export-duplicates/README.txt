# Whole-account archives and duplicates across sources

Measures what the file import and the sync's page writer keep when one real
library arrives as archives and as synced pages, in each order.

1. `python3 fetch.py <.env> <data>` fetches the activity list, each upload as
   received and each re-encoded copy.
2. `python3 build_archives.py <data>` packs them into the shapes whole-account
   exports take. The layouts are written from the public description of such
   exports, so a real archive may differ.
3. Copy `account_exports_scratch.rs` to
   `modules/veloqrs/rust/veloqrs/src/net/import/tests/`, add
   `mod account_exports_scratch;` at the end of `net/import/tests.rs`, and run
   `CARGO_PROFILE_DEV_OPT_LEVEL=2 ACCOUNT_EXPORTS_DATA=<data> cargo test -p veloqrs --lib account_exports -- --ignored --nocapture`.
   Each scenario's library is kept under `<data>/db`. Remove the two again.
4. `python3 count.py <data> <scenario> orig|recoded` counts rides kept once,
   twice or merged with another; `signals.py` and `family_rule.py` compare
   identity rules over the same files.

The data directory holds an athlete's rides: keep it out of the repository.
