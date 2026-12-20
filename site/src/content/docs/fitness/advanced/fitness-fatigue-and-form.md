---
title: Fitness, fatigue and form
description: How fitness, fatigue, form and ramp rate are calculated, and whose loads they are built from.
sidebar:
  order: 2
claims:
  - says: Fitness and fatigue are exponentially weighted averages of each day's load, and a day's weight is one minus the exponential of minus one over the days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#smoothing_weight
  - says: Both averages start at nothing the day before the first load.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#series
  - says: A strength session adds its load to fatigue and nothing to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#daily_loads
  - says: Ramp rate is fitness today minus fitness a week earlier.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#RAMP_DAYS
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Your own days apply only while intervals.icu is not a connected source, and otherwise the days in force on the date from intervals.icu's fitness model events apply, then the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#FitnessDaysModel
  - says: Your own days must be whole numbers within a limit, with fatigue days fewer than fitness days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#check_days
  - says: Form is rounded fitness minus rounded fatigue, or that as a share of rounded fitness, and has no figure when fitness rounds to nothing.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#form_in_unit
  - says: The same four edges place absolute form and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day served by intervals.icu shows its figure plus the share from rides it does not serve, and a run of unserved days continues from the day before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#fold_around_served
  - says: Veloq's own figures can be switched off in Settings, and a day Veloq folded then shows none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#hide_veloq_fold
  - says: The Display settings carry the switch for Veloq's own fitness figures and the Form choice.
    proof: src/features/settings/components/DisplaySettings.tsx
---

Fitness, fatigue and form come from one thing: the load of each day. This page says how the three are built from it, and whose loads they are.

## Two moving averages

Both fitness and fatigue are an average of your daily load that gives recent days more say than old ones. Each day, the average moves toward that day's load by a share of the gap:

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

Fitness uses a long run of days, so it moves slowly. Fatigue uses a short run, so it moves quickly. With nothing set, fitness uses {{fact fitness.defaultDays.fitness}} days and fatigue {{fact fitness.defaultDays.fatigue}}. Both averages start at nothing the day before your first load, so a new library climbs from zero.

A strength session adds its load to fatigue and nothing to fitness.

**Ramp rate** is today's fitness minus fitness {{fact fitness.rampDays}} days earlier.

### Which days are used

Where intervals.icu is not one of your sources, you can set your own days on {{label thresholds.title}}. They must be whole numbers from 1 to {{fact fitness.mostDays}}, with fatigue shorter than fitness. Where intervals.icu is a source, the days it holds for each date apply, and the page there shows them without letting you edit them. With neither, the defaults above apply.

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

Which loads feed the averages depends on the library:

- With only intervals.icu as a source, the figures are intervals.icu's.
- With intervals.icu and other sources, a day intervals.icu serves shows its figure plus the share from the rides it does not serve. A ride that intervals.icu names counts as served even when it holds only a stub of it, since whether the stub's load is in its day is not known. A run of days it does not serve carries on from the day before.
- With no intervals.icu, Veloq builds the series itself from the loads it scored on the phone. [How a ride is scored](../how-a-ride-is-scored/) gives the arithmetic.

**{{label settings.computedFigures}}** in {{label settings.display}} settings switches Veloq's share off. A day Veloq worked out then shows no fitness, fatigue or ramp rate, and the chart says why.

When two sources report the same day, [Which figure wins](../../../sources/advanced/which-figure-wins/) says which one the day shows.
