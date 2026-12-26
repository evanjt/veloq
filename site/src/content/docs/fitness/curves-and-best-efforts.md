---
title: Curves and best efforts
description: The power and pace curves on the Performance page, and the best efforts screen that lists your records.
sidebar:
  order: 6
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
  - says: A new best shines on its row, and a line under the period chips names the sports with something new.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx
  - says: An activity's page lists the one year and all time bests it holds or held, and a best it gave up says when and why.
    proof: src/features/activity/lib/activityBests.ts
---

The {{label fitnessScreen.places.performance}} page answers "what is the best I can do?", for every length of effort at once.

{{walk tab-fitness}}

## The curve

Pick a sport and a range. The **{{label stats.powerCurve}}** (cycling) draws your best power for every duration, from a few seconds to a couple of hours, along the bottom. Short efforts are on the left, long ones on the right, so a good sprinter and a good time triallist have differently shaped lines. Switch to watts per kilogram if Veloq knows your weight.

Running has a **{{label stats.paceCurve}}** the same way, with distance in place of duration, and swimming has its own. Tap a point to open the activity that set it.

Two things sit on the curve:

- A dashed **FTP line**, labelled "FTP setting". It reads the FTP in your intervals.icu sport settings.
- A **model**, with critical power (CP) and W' (D' for running). These are intervals.icu's models, shown only where it serves the curve. Veloq fits none of its own, so a curve worked out on your phone shows your bests and no model.

The chart says plainly when the curve was worked out on your phone from your own activities.

**Estimated FTP** (eFTP) is the figure intervals.icu served, and is blank without it.

For running, a **grade adjusted pace** switch swaps in intervals.icu's curve. Veloq does not work out its own, so with no intervals.icu there is nothing to show.

## Best efforts

Tap the trophy at the top of the Fitness tab to open **{{label bestEffortsScreen.title}}**.

{{walk fitness-best-efforts}}

Pick a period (a week to all time) and you get a card for each sport:

- **Cycling:** from 5 seconds to 2 hours. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Running:** from 400 m to the marathon, including the mile and the half marathon. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Swimming:** from 100 m to 1500 m. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

Cycling leads with watts, running and swimming with time. A row opens the activity that set it. A sport your library has never held gets no card: a runner sees running alone, and cycling appears once a cycling activity carries power. A library with none of them shows one line instead.

A best that is new since you last looked is marked: the trophy shines, the period chip is picked out, the value on its row shines in gold, and the date takes the record colour. A screen reader hears "{{label common.newBest}}" on that row. A line under the chips reads "{{label bestEffortsScreen.newSince_other}}" with the sports that have one, or "{{label bestEffortsScreen.nothingNew}}". A best is new only when a different activity now holds it, that activity started within a week of your last visit or later, and its figure beats the one you saw. Older history that reaches the phone later is not marked, and a best that ages out of its window, a figure worked out higher, or a window that empties does not lower the figure you saw.

An experimental **{{label bestEffortsScreen.climbingBests}}** card can be switched on under experimental features. See [experimental features](../../data/advanced/experimental-features/).

## On the activity

An activity that holds a one year or all time best, or once did, lists it on its first page under **{{label activityDetail.bestHeld.title}}**. Each line gives the checkpoint and the figure, then whether the activity still holds it. A best it gave up says on which day and why: beaten, the activity removed, its data source changed, or the best aged out of the year. A beaten best names the activity that took it and opens it. A best Veloq first saw already held claims no start day.

## The detail

[Power and pace curves](../advanced/power-and-pace-curves/) gives the fit, the windows and the daily eFTP.
