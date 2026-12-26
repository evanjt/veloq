---
title: Fitness in five minutes
description: The Fitness tab, its four pages, and the one idea that explains whose number you are looking at.
sidebar:
  order: 2
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---

The **{{label navigation.fitness}}** tab is where the numbers about _you_ live, as opposed to the numbers about one activity. How fit you are, how tired, how your best efforts stack up, what your thresholds are.

{{walk tab-fitness}}

## Four pages

Swipe sideways, or tap the name at the top.

- **{{label fitnessScreen.places.fitness}}** holds the {{label fitnessScreen.fitnessAndFatigue}} chart and your wellness trends. [Fitness, fatigue and form](../fitness-fatigue-and-form/) says how to read it.
- **{{label fitnessScreen.places.calendar}}** is the week card, a year of days coloured by how long you moved, and this year against last.
- **{{label fitnessScreen.places.performance}}** is your power or pace curve. [Curves and best efforts](../curves-and-best-efforts/) covers it.
- **{{label fitnessScreen.places.trends}}** is training zones, estimated FTP, threshold and aerobic decoupling.

With no intervals.icu and no wellness source there is no fitness to show, so the tab opens on **{{label fitnessScreen.places.calendar}}**, which has your own totals.

One range picker (a week up to a year) sets the span for Fitness, Performance and Trends together. On the Fitness page the picker sits over a strip of the year's days, one block for each, shaded by how long you moved, with the chosen range tinted behind them. Press or drag on the strip to pick a day: the fitness and wellness charts read that day, and **{{label fitnessScreen.clearDay}}** puts them back. The Calendar page has none, and its week card has its own week, month and longer picker. Performance has a row of three sport icons (cycling, running and swimming) and names the one you pick. Until you pick one, Veloq takes whichever of the three you have done most lately, or you can set **{{label settings.primarySport}}** in Settings. Trends has an icon for every kind of sport you have done. Tap as many as you like, or none at all to count the lot. Picking cycling, running or swimming there moves Performance to the same curve. A sport with no curve, like a gym session, leaves Performance where it was.

Pull down to ask for a sync.

## The one idea: whose number is it

Load, fitness, fatigue and form are intervals.icu's. Veloq shows them as intervals.icu serves them and works none of them out itself:

- **Only intervals.icu.** Every figure is intervals.icu's.
- **intervals.icu plus other sources** (files, Garmin, the phone's own recordings). Fitness, fatigue and form are intervals.icu's days. An activity intervals.icu does not hold has no load, and adds nothing to them.
- **No intervals.icu.** There is no load, fitness, fatigue or form. Totals, the calendar, curves, best efforts and wellness are still there.

[Whose number it is](../whose-number-it-is/) gives the detail, and the short list of things you do not get without intervals.icu.

## Two things worth doing first

1. Open the **{{label fitnessScreen.understandingMetrics}}** button on the chart. It says what the figures are and where they come from.
2. Check your thresholds. They come from your sources, and your zones and the time spent in each follow them. [Thresholds and profile](../thresholds-and-profile/) says where each comes from.

## The detail

When you want the method behind a number, the [advanced pages](../#the-detail) give the arithmetic.
