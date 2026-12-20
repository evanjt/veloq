---
title: Fitness in five minutes
description: The Fitness tab, its four pages, and the one idea that explains whose number you are looking at.
sidebar:
  order: 2
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and the sport chips sit on Performance and Trends.
    proof: src/features/fitness/components/SportToggleSelector.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Where intervals.icu serves a day its figure stands, and Veloq adds its own share for the activities intervals.icu does not hold.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#fold_around_served
---

The **{{label navigation.fitness}}** tab is where the numbers about *you* live, as opposed to the numbers about one activity. How fit you are, how tired, how your best efforts stack up, what your thresholds are.

{{walk tab-fitness}}

## Four pages

Swipe sideways, or tap the name at the top.

- **{{label fitnessScreen.places.fitness}}** holds the {{label fitnessScreen.fitnessAndFatigue}} chart and your wellness trends. [Fitness, fatigue and form](../fitness-fatigue-and-form/) says how to read it.
- **{{label fitnessScreen.places.calendar}}** is the week card, a year of days coloured by how long you moved, and this year against last.
- **{{label fitnessScreen.places.performance}}** is your power or pace curve. [Curves and best efforts](../curves-and-best-efforts/) covers it.
- **{{label fitnessScreen.places.trends}}** is training zones, estimated FTP, threshold and aerobic decoupling.

One range picker (a week up to a year) sets the span for Fitness, Performance and Trends together. On the Fitness page the picker sits over a strip of the year's days, one block for each, shaded by how long you moved, with the chosen range tinted behind them. Press or drag on the strip to pick a day: the fitness and wellness charts read that day, and **{{label fitnessScreen.clearDay}}** puts them back. The Calendar page has none, and its week card has its own week, month and longer picker. The sport chips (cycling, running, swimming) appear on Performance and Trends. Until you pick one, Veloq takes whichever of the three you have done most lately, or you can set **{{label settings.primarySport}}** in Settings.

Pull down to ask for a sync.

## The one idea: whose number is it

A figure on this tab is either intervals.icu's or Veloq's own, worked out on your phone from your activities. Which one depends on where your activities came from:

- **Only intervals.icu.** Every figure is intervals.icu's. Veloq shows them and works nothing out.
- **intervals.icu plus other sources** (files, Garmin, the phone's own recordings). intervals.icu's figures stand wherever it holds the activity. Veloq works out the rest and adds them in.
- **No intervals.icu.** Veloq works out all of it, on the phone.

[Whose number it is](../whose-number-it-is/) gives the detail, and the short list of things you do not get without intervals.icu.

## Two things worth doing first

1. Open the **{{label fitnessScreen.understandingMetrics}}** button on the chart. It says, for your library, who worked out the loads.
2. Check your thresholds. Veloq makes a decent guess, but your own figure scores your activities better. [Thresholds and profile](../thresholds-and-profile/) says where.

## The detail

When you want the method behind a number, the [advanced pages](../#the-detail) give the arithmetic.
