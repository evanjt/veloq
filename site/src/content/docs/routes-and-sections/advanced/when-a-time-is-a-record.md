---
title: When a time is a record
description: Why an activity did or did not set a personal record on a route or a section.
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
  - says: A route's record counts an attempt only when its distance is within the sport's band of the median distance of the route's attempts in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#counted_for_route_record
  - says: A route's record needs at least three counted outings in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: The band is 5% for cycling and running and 10% for every other sport.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#route_distance_band
  - says: The stored counts and times are recounted when the pass rule changes between versions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/pass_rule.rs#PASS_RULE_VERSION
---

You rode a route or a section faster than before and it did not get a record, or an activity you
expected to be slower did. This page says which times count and why.

{{diagram effort-counts-for-record}}

A record is your quickest counted effort in one direction, for one sport. An activity in the other
direction, or in another sport, is ranked on its own.

A pass outside the distance band is not ranked. The laps table marks it "Outside the distance band", and it stays listed.

A pass whose time was projected over ground the recording did not cover is drawn, but it is ranked only when no pass in its direction was timed on the ground. Otherwise it sits outside the order, so it never takes a place above the pass that holds the record.

{{walk section-laps-outside-band}}

## On a section

Every timed pass counts. A pass is timed when you reach the gate at each end of the section, one
across its line at the start and one at the finish. A pass that never reaches both gates has no
time, so it is drawn but not ranked. [Reading a section](../../reading-a-section/) shows how a pass
that stops short is handled.

A section has no distance limit, because its two gates fix the ground that is timed.

## On a route

A route is timed over a whole activity, so an activity that cut a corner would beat the record by riding less
ground. To stop that, an attempt counts toward a route's record only when its distance is close to
the route's usual distance.

The usual distance is the median distance of the route's attempts in that sport and direction. The
band around it is {{fact routes.recordBandPercent}}% for cycling and running, and
{{fact routes.recordBandOtherPercent}}% for every other sport. The edge is inside.

For example, a loop whose attempts have a median of 40 km, ridden by bike, has a band of 38 to 42 km. <!-- figure: a worked example at the current band; the band itself is the fact above -->

| Attempt | Distance | Counts |
|---|---|---|
| Cut short | 38.5 km | No, outside the band, so it is drawn but never takes the record <!-- figure: an attempt in the worked example --> |
| Ridden as usual | 40.2 km | Yes <!-- figure: an attempt in the worked example --> |
| With a small detour | 41 km | Yes <!-- figure: an attempt in the worked example --> |
| Long way round | 43 km | No <!-- figure: an attempt in the worked example --> |

An attempt outside the band is still in your list, with its own time. It cannot be your record.

A route also needs at least three counted outings in that sport and direction before any of them is a
record. The faster of two is not one yet. Copies of the same outing count once. The route page, the
feed, the notification and Insights all use this rule. A section has no such minimum.

## Ties and two laps

Two efforts with the same time rank the older one first, since it set the mark first. Two laps of
one outing are ranked in the order they were ridden.

## When the rule changes

When a release changes what counts as a pass, the app recounts every section on the next open and
shows the old counts until the new ones are ready.
