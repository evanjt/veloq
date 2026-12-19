---
title: Power and pace curves
description: How the power curve, the pace curves and the estimated FTP are worked out on the phone, and what only intervals.icu gives.
sidebar:
  order: 3
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of a ride, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside its fit.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: Critical power is the slope of a least-squares line through work against time, and W' is its intercept, and a fit needs at least three points, a positive slope and a non-negative intercept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#critical_fit
  - says: The power fit takes the bests between two durations, and the pace fit the distances reached between two times.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#power_fit
  - says: eFTP is the critical power of the fit, or a share of the 20 minute best when no fit is supported.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#eftp_of
  - says: A day's eFTP is fitted over the trailing days ending that day, one for each day with a ride, and a day intervals.icu serves keeps its figure.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#rebuild_daily_eftp
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the FTP in the intervals.icu sport settings, else the FTP the newest ride was judged against.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The local fit is stored under the model name CP_LINEAR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#MODEL_KIND
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

A power curve answers one question: what is the most power you have held for each length of time? A pace curve answers the same for running and swimming: what is the quickest you have covered each distance?

Where intervals.icu serves the curves, Veloq draws intervals.icu's, with its own power models. For rides it does not serve, Veloq works the curves out on the phone, and says so on the chart.

## The curves

For every ride Veloq keeps its best at {{fact curves.durations.length}} lengths of time, from the shortest burst up to two hours, and at {{fact curves.distances.length}} distances. A library curve takes the best of every ride in the window. The windows are the last 7, 30, 42, 90, 180 and 365 days, and all time.

Veloq reads at most {{fact curves.maxRideHours}} hours of one ride, since more than that is a recording left running. A missing power reading, or a gap in the ride's clock, counts as zero watts.

{{walk fitness-power-curve}}

## The straight-line fit

Over a few minutes to about twenty, the work you can do is close to a straight line against time. Veloq fits that line by least squares through your bests from {{fact curves.fitFromSeconds}} to {{fact curves.fitToSeconds}} seconds:

- The slope is **critical power**, the most you can hold without tiring on the line's reckoning.
- The intercept is **W′**, a store of work above critical power.

A fit needs at least three bests, a rising line and a W′ that is not negative. Where those fail, there is no fit. The pace curves take the same fit through distance against time, giving **critical speed** and **D′**, with the R² of the line shown beside them.

The local fit is stored under the model name `CP_LINEAR`, and the chart labels it as one straight-line fit. It does not offer the three-parameter, FFT or extended models. Those are intervals.icu's, and only appear where intervals.icu serves the curve.

## Estimated FTP

Estimated FTP is the critical power of that fit. Where no fit is supported but the curve holds a twenty minute best, it is {{fact curves.eftpFallbackPercent}} per cent of that best.

Each day with a ride gets its own estimate, fitted over the {{fact curves.eftpWindowDays}} days ending that day. A day intervals.icu serves keeps intervals.icu's figure. Those daily estimates are what [Thresholds and zones](../thresholds-and-zones/) reads when it needs an FTP for a library with none set.

## The FTP line

The dashed FTP line on the power curve is labelled "FTP setting". It reads the FTP in your intervals.icu sport settings, and without one, the FTP the newest cycling ride was judged against. A figure you type under {{label thresholds.title}} moves the line only where Veloq scored that ride. Where intervals.icu serves the FTP, it does not.

## What stays with intervals.icu

Some curves and figures are only ever intervals.icu's: the grade adjusted pace curve, W′ balance, TRIMP and strain, heart rate recovery, and the extra power models. A library with no intervals.icu does not show them.
