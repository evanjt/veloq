//! Scenario: a record with byte fields goes to the browser as JSON.
//!
//! Expected behaviour: each byte field is one base64 string, an absent
//! optional one is `null`, and both read back to the same bytes.
