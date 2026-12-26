---
title: Power and pace curves
description: How the power curve and the pace curves are worked out on the phone, and what only intervals.icu gives.
sidebar:
  order: 3
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

A power curve answers one question: what is the most power you have held for each length of time? A pace curve answers the same for running and swimming: what is the quickest you have covered each distance?

Where intervals.icu serves the curves, Veloq draws intervals.icu's, with its power models. For activities it does not serve, Veloq works the curves out on the phone, and says so on the chart.

## The curves

For every activity Veloq keeps its best at {{fact curves.durations.length}} lengths of time, from the shortest burst up to two hours, and at {{fact curves.distances.length}} distances. A library curve takes the best of every activity in the window. The windows are the last 7, 30, 42, 90, 180 and 365 days, and all time.

Veloq reads at most {{fact curves.maxRideHours}} hours of one activity, since more than that is a recording left running. A missing power reading counts as zero watts. A reading stands for the seconds up to the next one, across the gap the activity's clock usually leaves: the middle step, or the longest step of up to ten seconds that keeps recurring, so a watch that writes only on a change, one to eight seconds apart, is read as unbroken. A longer gap, or a single stop of the recorder, is a dropout: it counts as zero watts for power and ends the run for heart rate. For pace, a step faster than a person can move (12.5 m/s running, 8 m/s walking, 4 m/s swimming) is a bad GPS fix, and the effort is broken there rather than credited with the jump. <!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## Models

Veloq fits no model of its own. Where intervals.icu serves a curve, its models (critical power, W′ and the rest, and critical speed and D′ for running) are shown as it sent them. A curve worked out on the phone shows your bests and no model, and so does a served curve whose bests moved after intervals.icu was removed, since the model no longer describes them.

## Estimated FTP

No estimated FTP is worked out on the phone. A day shows the figure intervals.icu served, or none, and an estimate is never taken as your FTP. The same holds for threshold pace: a reading is one intervals.icu served.

A version that fitted these figures itself left some behind in a library. The next time the library's figures are refreshed, Veloq clears the critical speeds it fitted, taking the threshold pace readings on days that hold a run or swim intervals.icu does not serve, and leaves every other reading.

## The FTP line

The dashed FTP line on the power curve is labelled "FTP setting". It reads the cycling FTP {{label thresholds.title}} shows, from your intervals.icu sport settings or an activity file, and never an estimate. A figure you type under {{label thresholds.title}} moves the line only where Veloq scored that activity. Where intervals.icu serves the FTP, it does not.

## What stays with intervals.icu

Some curves and figures are only ever intervals.icu's: the grade adjusted pace curve, W′ balance, TRIMP and strain, heart rate recovery, and the extra power models. A library with no intervals.icu does not show them.
