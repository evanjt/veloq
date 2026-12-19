---
title: Whose number it is
description: When a figure is intervals.icu's and when Veloq worked it out on your phone, and what you do not get without intervals.icu.
sidebar:
  order: 3
claims:
  - says: Where intervals.icu serves an activity its figures stand, and Veloq works out the rest on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_ride_metrics
  - says: A library with no intervals.icu has its curves worked out by Veloq on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs
  - says: A library with no intervals.icu has its fitness series built by Veloq from the loads it scored.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#fold_around_served
  - says: Veloq's own figures can be switched off in Display settings, and a day Veloq worked out then shows none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#hide_veloq_fold
  - says: The Display settings carry the switch for Veloq's own fitness figures.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: The activity page says when a figure was worked out on the phone.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Training numbers are only as good as their source, so Veloq tells you which it is. It is a simple rule, and it explains most of what you see on the {{label navigation.fitness}} tab.

{{diagram which-load-is-used}}

## The rule

Where intervals.icu holds an activity or a day, its figure stands. Veloq works out the rest. So the answer depends on where your library came from.

{{walk tab-fitness}}

| Your library | Load, zones and efficiency | Fitness, fatigue and form | Curves |
| --- | --- | --- | --- |
| Only intervals.icu | intervals.icu's | intervals.icu's | intervals.icu's |
| intervals.icu and other sources | intervals.icu's where it holds the activity, Veloq's for the rest | intervals.icu's, plus Veloq's share for the activities it does not hold | intervals.icu's, with the other activities' bests laid over it |
| No intervals.icu | Veloq's, on the phone | Veloq's, on the phone | Veloq's, on the phone |

If intervals.icu holds an activity, its figures for that activity always win. Veloq never overrules it.

## Seeing which it is

- On an activity, a line says **{{label activity.provenance.veloqNumbers}}** when Veloq scored it.
- Under the {{label fitnessScreen.fitnessAndFatigue}} chart, a note says how many activities Veloq scored and added, or how many it left out.
- The **{{label fitnessScreen.understandingMetrics}}** sheet names who worked out the loads.

## Switching Veloq's share off

Under **{{label settings.display}}** in Settings, **{{label settings.computedFigures}}** is on by default. Turn it off and Veloq stops adding its own share to fitness, fatigue and form. A day Veloq would have worked out shows nothing, and the chart says why. Nothing is deleted. Turn it on again and it is back.

## What you do not get without intervals.icu

Veloq does not work out everything intervals.icu does. With no intervals.icu in your library, these are missing, and the app leaves them out rather than guessing:

- the grade adjusted pace curve, and the grade adjusted channel on a run
- W' balance, TRIMP, strain, heart rate recovery and weather
- the extra power models beyond Veloq's one straight-line fit
- a sleep score from Apple Health or Health Connect, since neither gives one
- soreness, fatigue, stress, mood and motivation

None of this stops you using the tab. It just means a handful of cards stay quiet.

## Where it gets technical

[How a ride is scored](../advanced/how-a-ride-is-scored/) and [Which figure wins](../../sources/advanced/which-figure-wins/) give the arithmetic and the order of sources.
