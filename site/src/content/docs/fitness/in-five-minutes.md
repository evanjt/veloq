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
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

The **{{label navigation.fitness}}** tab is where the numbers about _you_ live, as opposed to the numbers about one activity. How fit you are, how tired, how your best efforts stack up, what your thresholds are.

{{walk tab-fitness}}

## Four pages

Swipe sideways, or tap the name at the top.

- **{{label fitnessScreen.places.fitness}}** holds the {{label fitnessScreen.fitnessAndFatigue}} chart and your wellness trends. [Fitness, fatigue and form](../fitness-fatigue-and-form/) says how to read it.
- **{{label fitnessScreen.places.calendar}}** is your own plan for the week, the week card, and a year of days coloured by how long you moved. [The Plan screen](../the-plan-screen/) covers the plan.
- **{{label fitnessScreen.places.performance}}** is your power or pace curve. [Curves and best efforts](../curves-and-best-efforts/) covers it.
- **{{label fitnessScreen.places.trends}}** is what you have been doing: your {{label fitnessScreen.volume}} over the range, training zones, and this year against last.

With no intervals.icu and no wellness source there is no fitness to show, so the tab opens on **{{label fitnessScreen.places.calendar}}**, which has your own totals.

One range picker (a week up to a year) sets the span for Fitness, Performance and Trends together. On the Fitness page the picker sits over a strip of the year's days, one block for each, shaded by how long you moved, with the chosen range tinted behind them. Press or drag on the strip to pick a day: the fitness and wellness charts read that day, and **{{label fitnessScreen.clearDay}}** puts them back. The Calendar page pins the same picker and strip, so a day picked on either page is the day both show. Its week card has a picker of its own, for a week, a month and longer. Performance has a row of three sport icons (cycling, running and swimming) and names the one you pick. Until you pick one, Veloq takes whichever of the three you have done most lately, or you can set **{{label settings.primarySport}}** in Settings. Trends has an icon for every kind of sport you have done. Tap as many as you like, or none at all to count the lot. Picking cycling, running or swimming there moves Performance to the same curve. A sport with no curve, like a gym session, leaves Performance where it was.

The **{{label fitnessScreen.volume}}** card draws a bar a day for a week or a month, and a bar a week, Monday to Sunday, for anything longer. Each bar is stacked by sport in that sport's colour, so a brick week of riding and running shows both. Pick a sport in the row above and only its bars stay, with the scale redrawn to fit. The two figures over the bars are the average a day or a week and the range's total. The average counts only bars that have ended, so the one still running is drawn in outline and left out. Tap or drag across a bar to put its dates and figures in the same two spots. **{{label stats.hours}}**, **{{label activity.distance}}** or **{{label metrics.load}}** is one choice for the page, and the year comparison follows it. Strength has no distance, so that pairing gets an empty plot that says so.

## Your week plan

The **{{label fitnessScreen.places.calendar}}** page holds the **{{label weekPlan.title}}** card, below the week card until you reorder them. It is the plan you write for the week, in eight rows: Monday to Sunday, then **{{label weekPlan.anyDay}}**. Each row is one line high, empty or full, so the card never changes height as data arrives. It holds the plan and nothing else. What you did is on the week card below it and on the Fitness page. Planning ahead, going back and assigning what you did are on [planning your training](../planning/).

{{walk fitness-calendar}}

- Tap a row with an entry to open its day.
- Tap an empty row to add an entry to that day.
- Use the arrows at the top to step to another week.
- **{{label plan.open}}**, at the foot, opens the [Plan screen](../the-plan-screen/) on the week the card shows, with what you planned beside what you did.

The plan is kept on your phone and in its backup. It works with no intervals.icu account, and a Veloq library with only files, Garmin or a health source has one just the same.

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
