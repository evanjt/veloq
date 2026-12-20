---
title: Curves and best efforts
description: The power and pace curves on the Performance page, and the best efforts screen that lists your records.
sidebar:
  order: 6
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Critical power is the slope of a straight-line fit through work against time, and a fit needs at least three points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#critical_fit
  - says: eFTP is the critical power of the fit, or a share of the 20 minute best when no fit is supported.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#eftp_of
  - says: The FTP line on the power curve is the FTP in the intervals.icu sport settings, else the FTP the newest ride was judged against.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside its fit.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
---

The {{label fitnessScreen.places.performance}} page answers "what is the best I can do?", for every length of effort at once.

{{walk tab-fitness}}

## The curve

Pick a sport and a range. The **{{label stats.powerCurve}}** (cycling) draws your best power for every duration, from a few seconds to a couple of hours, along the bottom. Short efforts are on the left, long ones on the right, so a good sprinter and a good time triallist have differently shaped lines. Switch to watts per kilogram if Veloq knows your weight.

Running has a **{{label stats.paceCurve}}** the same way, with distance in place of duration, and swimming has its own. Tap a point to open the activity that set it.

Two things sit on the curve:

- A dashed **FTP line**, labelled "FTP setting". It reads the FTP in your intervals.icu sport settings. If intervals.icu serves your cycling, a figure you type into **{{label thresholds.title}}** does not move this line. Where Veloq scores your activities, it follows your own figure.
- A **model**, with critical power (CP) and W'. Where intervals.icu serves the curve, these are its models. With no intervals.icu, Veloq fits one straight line through your 3 to 20 minute bests and shows that as CP, with W' (D' for running) and how well the line fits.

The chart says plainly when the curve was worked out on your phone from your own activities. A line fit through three bests is an estimate, and you should read it like one.

**Estimated FTP** (eFTP) is that critical power. With too few bests to fit a line, Veloq takes a share of your best 20 minutes.

For running, a **grade adjusted pace** switch swaps in intervals.icu's curve. Veloq does not work out its own, so with no intervals.icu there is nothing to show.

## Best efforts

Tap the trophy at the top of the Fitness tab to open **{{label bestEffortsScreen.title}}**.

{{walk fitness-best-efforts}}

Pick a period (a week to all time) and you get a card for each sport:

- **Cycling:** from 5 seconds to 2 hours. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Running:** from 400 m to the marathon, including the mile and the half marathon. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Swimming:** from 100 m to 1500 m. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

Cycling leads with watts, running and swimming with time. A row opens the activity that set it.

A best that is new since you last looked is marked: the trophy shines, the period chip is picked out, and the date takes the record colour. A best is new only when a different activity now holds it, that activity reached the phone after your last visit, and its figure beats the one you saw. A best that ages out of its window, a figure worked out higher, or a window that empties is not marked.

An experimental **{{label bestEffortsScreen.climbingBests}}** card can be switched on under experimental features. See [experimental features](../../data/advanced/experimental-features/).

## The detail

[Power and pace curves](../advanced/power-and-pace-curves/) gives the fit, the windows and the daily eFTP.
