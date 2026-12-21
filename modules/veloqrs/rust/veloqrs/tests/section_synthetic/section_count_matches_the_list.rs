//! The count beside a summaries list has to be a count of that list. A
//! disabled or superseded section is hidden from every section view, so
//! counting it makes the two halves of one record disagree, and the rescan
//! result reads "512 sections" over a list of 509.

#![cfg(feature = "synthetic")]
