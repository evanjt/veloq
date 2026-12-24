---
title: Sleep and wellness
description: Where your HRV, resting heart rate, sleep, weight, steps and Garmin figures come from, how the trend lines are smoothed, and how to choose a source.
sidebar:
  order: 5
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

Under the fitness chart there is a card for how your body is doing: **{{label metrics.hrv}}**, **{{label wellness.restingHR}}**, **{{label wellness.sleep}}**, **{{label wellness.sleepScore}}** and **{{label wellness.weight}}**.

{{walk fitness-wellness}}

If nothing gives Veloq wellness data, the card is not there at all. Pick a range and each row shows the low, high and average for it. Drag to read a day.

## Where each figure comes from

Four things can supply wellness: intervals.icu, a Garmin connection, Health Connect on Android, and Apple Health on iPhone and iPad. For each day, Veloq takes each figure from the **first source in your order that has that figure**. HRV can come from Garmin while weight comes from intervals.icu on the same day. Weight also reads the activity files you have imported, after the four sources.

By default the order is intervals.icu, Garmin, Health Connect, Apple Health. With two or more connectors on, a **{{label sources.wellnessOrder.title}}** control appears on the Account screen. Move a connector up or down, or set **{{label sources.wellnessOrder.useFrom}}** to one connector.

What each can give:

- **Garmin** (needs your Garmin key): resting heart rate, HRV as last night's average, sleep, sleep score, weight, body fat, VO2max and steps. Garmin alone also gives Body Battery, its own stress, respiration and pulse ox.
- **Health Connect** (Android): resting heart rate, HRV, sleep and weight.
- **Apple Health** (iPhone and iPad): resting heart rate, HRV, sleep, weight and steps.
- **intervals.icu** is the only source of soreness, fatigue, stress, mood and motivation.

## Steps and Garmin's figures

Below the five measures the card adds a row for each of these that your days hold: **{{label wellness.steps}}**, **{{label wellness.vo2max}}**, **{{label wellness.bodyFat}}**, **{{label wellness.bodyBattery}}**, **{{label wellness.garminStress}}**, **{{label wellness.respiration}}** and **{{label wellness.pulseOx}}**. A row with no figure in the range is left out. Drag to a day and the card names where that day's steps and VO2max came from, and says which figures are Garmin's.

**{{label wellness.garminStress}}** is what the watch measured. It is not the stress score you log yourself on intervals.icu, and the two never share a row. The same figures appear when you select a day on the activity calendar.

## HRV is not one number

Garmin, Apple Health and the others measure HRV in different ways. Veloq labels each ("HRV, overnight average", "HRV by SDNN"). If your sources change method partway through, every reading stays drawn, but the line breaks where the method changes, and smoothing never reaches across the break. The range and average beside the row cover the method of the day on show.

## Smoothing

Daily readings are noisy. Tap the smoothing chip to choose **{{label wellness.smoothingNone}}**, a window from 3 to 28 days, or **{{label wellness.smoothingAuto}}**. Auto uses no smoothing for a week and widens as the range does. The line is smoothed, but when you drag to a day the reading is that day's own.

## Arrows on the summary

On the summary card and the widget, an arrow compares today with the nearest reading a day back (a week for weight). It needs earlier readings to compare with, and it ignores changes too small to mean something: 2 ms of HRV, 1 bpm of resting heart rate, 0.3 kg of weight. Weight, fatigue and form never read as better or worse.
