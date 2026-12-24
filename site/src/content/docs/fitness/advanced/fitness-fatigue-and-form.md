---
title: Fitness, fatigue and form
description: Where fitness, fatigue, form and ramp rate come from, what one activity adds to them, and how form is read.
sidebar:
  order: 2
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: What one activity adds to fitness and fatigue is its load times one minus the exponential of minus one over the days, and a strength session adds nothing to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_load_impact
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, or that as a share of rounded fitness, and has no figure when fitness rounds to nothing.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#form_in_unit
  - says: The same four edges place absolute form and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
---

Fitness, fatigue and form are intervals.icu's. It works them out from the load of each day it holds, and Veloq shows each day as intervals.icu served it. Veloq works none of them out on the phone, so an activity intervals.icu does not hold adds nothing, and a library without intervals.icu has no fitness, fatigue or form at all.

## Two moving averages

Both fitness and fatigue are an average of daily load that gives recent days more say than old ones. Each day, the average moves toward that day's load by a share of the gap:

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

Fitness uses a long run of days, so it moves slowly. Fatigue uses a short run, so it moves quickly. The days are the ones intervals.icu holds for each date, and {{label thresholds.title}} shows them. With none, the defaults apply: {{fact fitness.defaultDays.fitness}} days for fitness and {{fact fitness.defaultDays.fatigue}} for fatigue. The days are not set in Veloq.

An activity's page shows what that one activity added: its load times the weight above, for fitness and for fatigue on its date. A strength session adds to fatigue and nothing to fitness. An activity with no load from intervals.icu shows no share.

**Ramp rate** is how much fitness changed over the past week, as intervals.icu gives it for the day.

{{walk fitness-chart}}

## Form

Form is fitness minus fatigue, each rounded first, so the three numbers on a day always add up. As a percentage, it is that difference as a share of rounded fitness. A day whose fitness rounds to nothing has no percentage.

| Form                                                           | Zone                           |
| -------------------------------------------------------------- | ------------------------------ |
| Below {{fact form.edges.highRisk}}                             | {{label formZones.highRisk}}   |
| {{fact form.edges.highRisk}} up to {{fact form.edges.optimal}} | {{label formZones.optimal}}    |
| {{fact form.edges.optimal}} up to {{fact form.edges.greyZone}} | {{label formZones.greyZone}}   |
| {{fact form.edges.greyZone}} up to {{fact form.edges.fresh}}   | {{label formZones.fresh}}      |
| {{fact form.edges.fresh}} and above                            | {{label formZones.transition}} |

The same edges apply whether form reads as a number or as a percentage. The **{{label settings.formDisplay}}** choice in {{label settings.display}} settings picks which: **{{label settings.formDisplayAuto}}** follows your intervals.icu profile, and reads as a number when there is none.

## Whose loads

The loads behind every day are intervals.icu's. An activity it does not hold (a file, a Garmin activity, a recording from the phone) has no load, and the chart is the same with or without it. [Whose number it is](../../whose-number-it-is/) sets out what a library without intervals.icu still shows.

When two sources report the same day, [Which figure wins](../../../sources/advanced/which-figure-wins/) says which one the day shows.
