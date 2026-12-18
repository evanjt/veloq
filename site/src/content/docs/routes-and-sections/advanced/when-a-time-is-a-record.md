---
title: When a time is a record
description: Which passes count, how they are ranked, and what makes a PR.
sidebar:
  order: 3
claims:
  - says: Passes are ranked within their direction, with 1 for the quickest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass counts when it is inside the route's distance band and its time is positive and finite.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#counts
  - says: Equal times rank the older pass first, since it set the mark first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass has a time only when it reaches both gates within the matcher's slack.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: The stored counts and times are recounted when the pass rule changes between versions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/pass_rule.rs#PASS_RULE_VERSION
---

A time is a record when it is the quickest counted pass in its direction so far.

## What counts

A pass counts when it has a positive time and sits inside the distance band. A pass with no time, because it never reached a gate, is not ranked. A pass outside the band is not ranked either.

## Ranking

Passes are ranked within their own direction, 1 for the quickest. Two passes with the same time rank the older one first, since it set the mark first. Two laps of one outing keep the order they were ridden in.

## How a pass is timed

Between two gates, one across the section at each end, perpendicular to its line. See [reading a section](/routes-and-sections/reading-a-section/) for how a pass that stops short is handled.

## When the rule changes

Stored passes were counted under a rule. When a release changes what counts as a pass, or how one is timed, the app recounts every section on the next open. Screens show the old counts until each section's new rows are ready, and the swap for each section is one step.
