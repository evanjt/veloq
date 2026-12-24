---
title: Whose number it is
description: When a figure is intervals.icu's and when Veloq worked it out on your phone, and what you do not get without intervals.icu.
sidebar:
  order: 3
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: Veloq counts an activity's time in zones only against the zones and threshold a source gave.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A library with no intervals.icu has its curves worked out by Veloq on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
---

Training numbers are only as good as their source, so Veloq keeps to one rule, and it explains most of what you see on the {{label navigation.fitness}} tab.

## The rule

Load, intensity, fitness, fatigue and form come from intervals.icu, or are blank. Veloq does not work them out on the phone. An activity intervals.icu does not hold has no load, and Veloq shows no figure for it rather than a zero.

{{walk tab-fitness}}

| Your library | Load and intensity | Fitness, fatigue and form | Time in zones | Curves |
| --- | --- | --- | --- | --- |
| Only intervals.icu | intervals.icu's | intervals.icu's | intervals.icu's | intervals.icu's |
| intervals.icu and other sources | intervals.icu's where it holds the activity, none for the rest | intervals.icu's | intervals.icu's where it holds the activity, Veloq's for the rest | intervals.icu's, with the other activities' bests laid over it |
| No intervals.icu | none | none | Veloq's, against the zones you or a source set | Veloq's, on the phone |

If intervals.icu holds an activity, its figures for that activity always win. Veloq never overrules it.

Veloq counts the time in each zone itself only where a source gave the zones and, for power, the FTP. With none, an activity shows no zone times.

## What you do not get without intervals.icu

Veloq does not work out everything intervals.icu does. With no intervals.icu in your library, these are missing, and the app leaves them out rather than guessing:

- load, intensity, normalised power, efficiency and decoupling for an activity
- fitness, fatigue, form and ramp rate
- the grade adjusted pace curve, and the grade adjusted channel on a run
- W' balance, TRIMP, strain, heart rate recovery and weather
- every power model, critical power and W′ included
- a sleep score from Apple Health or Health Connect, since neither gives one
- soreness, fatigue, stress, mood and motivation

None of this stops you using the tab. Totals, the calendar, curves, best efforts and wellness are still there.

## Where it gets technical

[How time in zones is counted](../advanced/how-a-ride-is-scored/) and [Which figure wins](../../sources/advanced/which-figure-wins/) give the arithmetic and the order of sources.
