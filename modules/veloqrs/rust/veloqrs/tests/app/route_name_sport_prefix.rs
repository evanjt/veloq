//! Scenario: a route group is minted, then the app is reopened.
//! Expected behaviour: the minted name carries no sport word, and the number
//! it was given survives the reload. `save_groups` used to mint
//! "Walk Route 3" while the loader's migration stripped the prefix and
//! renumbered, so the name depended on whether the app had been reopened.
