---
title: Reading fitness, fatigue and form
description: What the three lines on the Fitness chart mean, how to read the form zones, and what the calendar and week card add.
sidebar:
  order: 4
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, and the same four edges place absolute and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day picked on the grid under the period opens its activity, or a picker when it holds several.
    proof: src/app/sheets/day-activities.tsx
---

The {{label fitnessScreen.fitnessAndFatigue}} chart is the first thing on the {{label fitnessScreen.places.fitness}} page, and the one most people open Veloq for.

{{walk tab-fitness}}

## The three numbers

- **Fitness** is your training load averaged over a long stretch, {{fact fitness.defaultDays.fitness}} days unless intervals.icu says otherwise. It climbs slowly and falls slowly. It is what you have built.
- **Fatigue** is the same load averaged over a short stretch, {{fact fitness.defaultDays.fatigue}} days. It jumps after a hard week and drops after a rest. It is what you are carrying.
- **Form** is fitness minus fatigue. Positive means you are carrying less than you have built. Negative means you are digging into it.

All three are intervals.icu's, worked out there from the loads it holds. Veloq shows them as they are and adds nothing, so an activity intervals.icu does not hold moves none of them. A library without intervals.icu has no fitness chart.

## The zones

The form chart under the lines is shaded in zones:

- **{{label formZones.highRisk}}**, very negative: a lot of fatigue for the fitness behind it.
- **{{label formZones.optimal}}**: the range where hard training is usually done.
- **{{label formZones.greyZone}}**, around zero: neither tired nor fresh.
- **{{label formZones.fresh}}**: rested, ready to race.
- **{{label formZones.transition}}**: so rested you have probably lost fitness.

The exact edges, and the arithmetic, are in [fitness, fatigue and form](../advanced/fitness-fatigue-and-form/). They are guides, not rules. Plenty of people feel fine at the edge of a zone and rough in the middle of one.

**{{label settings.formDisplay}}** in {{label settings.display}} settings picks whether form reads as a number or as a percentage of fitness. **{{label settings.formDisplayAuto}}** follows your intervals.icu profile, and reads as a number if you have none.

## Reading a day

Drag along the chart to read any day. The little grid under the period is your last year, one square a day, and the tinted squares are the period you picked. Press or drag on it and the day's date, activities and moving time take the period's place. Tap that line and the day opens. If you did more than one thing that day, you pick which. The cross brings the period back.

**{{label fitnessScreen.rampRate}}** is how much your fitness changed over the past week, as intervals.icu gives it. A steep climb is how people get hurt, so watch it after a block of hard weeks.

Tap **{{label fitnessScreen.understandingMetrics}}** for the days in force and where the figures come from. [Whose number it is](../whose-number-it-is/) explains why that matters.

## The calendar page

**{{label fitnessScreen.places.calendar}}** gives you a different view of the same weeks:

- The **week card** compares this week, month or longer with the same stretch before it: activities, time, distance and load. It shows no arrow unless both stretches are fully on your phone.
- The **activity calendar** is up to a year of days, coloured by total moving time. Touch and drag to read fitness, fatigue, form, sleep and weight for a day.
- The **year comparison** sets this year against last, month by month.

If a message says part of the range is not downloaded yet, tap it and the history sheet lets you fetch the rest.
