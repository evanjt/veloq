---
title: How sections are found
description: The detector's rule for what a section is, step by step.
sidebar:
  order: 1
claims:
  - says: A section is a maximal corridor stretch of near-constant traffic composition.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: Tracks are rasterised into a coverage grid of cells about 100 metres across, recording which tracks pass through each cell and how many times.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A boundary between two stretches survives only where the diverging branch is itself a section.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A section's line is the medoid activity's own points, never an average.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#FrequentSection
  - says: A fork must carry 15 percent of the traffic by default to split a stretch.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#default_divergence_threshold
  - says: Detection is run over one pool of all sports by default, and the sport is derived from the traversals afterwards.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#pool_sports
  - says: The visit floor depends on length, from two visits for 800 metres and over to six under 200 metres, with one more when the library holds over 200 activities.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: A line that moves more than 10 metres sideways is redrawn only after three activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
---

One rule defines a section: **a maximal corridor stretch of near-constant traffic composition.** The rest of this page is that sentence, taken apart.

{{diagram stretch-becomes-section}}

## 1. Evidence

Every track is laid over a grid of cells about {{fact sections.cellMetres}} metres across. For each cell the detector records which tracks pass through it, and whether each passes once, twice or three or more times. The count is elevation-aware, so the legs of a switchback do not inflate it.

## 2. Traffic partition

Neighbouring cells are joined when the same tracks pass through them, give or take one track for GPS wobble, and those tracks pass the same number of times. Two cells side by side on one wide road join. A fork splits the stretch. So does a change in how often the road is used: a lollipop's stem is covered twice and its loop once, and the stem and the loop are different stretches.

The split sensitivity is the share of traffic a branch must carry before it counts as a fork. The default is {{fact sections.divergencePercent}} percent.

## 3. Only visible boundaries survive

A cut between two stretches stays only where the branch is itself a section. A cut nobody could see on the map would end a section for no reason you could point to. Turnarounds, loop mouths and places where many activities start or stop are the exceptions, since each is a visible reason to end. The section's page names the reason it kept for each end, as [Reading a section](../../reading-a-section/) describes.

Sections are disjoint by construction. No overlap is removed afterwards.

## 4. Support

A stretch becomes a section when enough activities cover it, and the number depends on its length:

| Length | Visits needed |
|---|---|
| under {{fact sections.visitTiers.edge1}} m | {{fact sections.visitTiers.visits1}} |
| {{fact sections.visitTiers.edge1}} to {{fact sections.visitTiers.edge2}} m | {{fact sections.visitTiers.visits2}} |
| {{fact sections.visitTiers.edge2}} to {{fact sections.visitTiers.edge3}} m | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} m and over | {{fact sections.visitTiers.visits4}} |

A library of more than {{fact sections.visitTiers.libraryOver}} activities needs {{fact sections.visitTiers.libraryExtra}} more visit in every row. There is also a minimum length, {{fact sections.minLengthMetres}} metres by default.

## 5. Geometry

Each activity's piece of the stretch is reduced to one pass. The detector picks the medoid, the activity closest to all the others, and draws the section along that activity's own points. The other passes are measured against that line for the section's confidence and spread. A section is always ground someone rode. It is never an average, and never stitched from several activities.

## 6. When a line moves

A new activity can make the detector prefer a slightly different line for a section. A line that shifts by up to {{fact sections.sidewaysWaitMetres}} metres sideways, and whose ends move by less than {{fact sections.endWaitMetres}} metres, is redrawn at once. A line that moves further sideways, or whose end moves further, waits until {{fact sections.changeConfirmations}} activities in a row draw it there. A section whose use moves to a path beside the old one follows it, but two paths a few metres apart cannot take turns being drawn. Activities synced together count one each, so a library synced in one go ends on the same line as one synced ride by ride.

## One pool

By default all sports are detected together, so a road a runner and a rider share carries the passes of both. The section's sport is worked out from the passes after the cut.
