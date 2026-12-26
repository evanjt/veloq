---
title: Reading a section
description: What the times on a section's page mean, and why some of them are marked as estimates.
sidebar:
  order: 3
claims:
  - says: Every pass is timed between two gates, one across the start of the section and one across the end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A pass that stops short of a gate has the missing ground added at its own speed, and a long reach marks the time as estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs#ESTIMATED_FROM_PROJECTED_M
  - says: The section page lists the quickest five efforts in each direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#BEST_EFFORTS
  - says: With six or more efforts the trend compares the median of the latest three with the median of the three before. With three to five it compares the latest with the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#improvement_signal
  - says: The trend on the page reads the efforts in the chosen range and names the month of the oldest one it compared.
    proof: src/features/routes/lib/sectionProgress.ts
  - says: The section's trend on Insights counts only efforts within a number of days of the latest.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A pass that is further from a gate than the matcher's slack has no time and is never ranked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: The page says why an end stops where it does from the reason the last detect kept nearest that end, and draws no line for an end with none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ledger_details.rs#end_reasons
---

A section's page is a list of every time you crossed it, put in order.

## How a time is taken

Veloq draws a line across the road at the start of the section and another at the end. Your time is how long you took between the two. It does not matter where your device happened to log a point, because the crossing is worked out between the two points either side of the line. <!-- figure: a count of the fixes either side of a crossing, not a constant -->

If you started recording a few metres late or stopped a few metres early, Veloq adds the missing ground at the speed you were going at that end. When it had to add {{fact sections.estimatedFromMetres}} metres or more, the time is marked **{{label sections.estimated}}** in the laps list. Less than that is inside the noise of a crossing, so the time stays plain.

{{gallery section-lap-list estimated-lap}}

An activity that never got close enough to a gate has no time. It still counts as a visit, but it is not ranked.

## Where it starts and stops

When many of your activities begin or stop at an end of the section, the page says so: how many of the activities on that stretch start or stop there, and how many carry on, with the section beyond one tap away. A section ends at such a place only while enough of the traffic runs on, so a longer line can follow once more of it does. [How sections are found](../advanced/how-sections-are-found/) explains the rule. An end with no reason on record shows no line, as does a section you named, pinned or drew by hand, until a later detect has kept one.

## Best efforts

The page lists the quickest {{fact sections.bestEfforts}} efforts for each direction. Riding a section the other way is a separate list, because up and down are not the same hill.

{{walk section-best-efforts}}

## The trend

The trend says how the latest efforts compare with the ones before. With six or more efforts it sets the median of the latest three against the median of the three before. With three to five it sets the latest against the first. With fewer than three it says nothing, since two points are not a trend. <!-- figure: the sentence counts efforts, not a constant -->

The page reads the efforts in the range you chose, and the sentence names the month of the oldest effort it compared, such as "back to December 2025". The section's card on Insights counts back the same way but stops at {{fact routes.trendReachDays}} days before the latest effort, so a section ridden a lot years ago and once this month is not called faster on the strength of those years.

## Small redraws

Now and then the detector redraws a section's line and the ground hardly moves. The history does not list each of those. It folds a run of them into one muted line that gives the dates the run spans, counts the redraws and says the ground is the same. It tells only the redraws that moved the ground or an end.

## Confidence

Each section carries a confidence score from how many other activities lie on its line, and how closely. More activities on the line, lying closer to it, raise the score.
