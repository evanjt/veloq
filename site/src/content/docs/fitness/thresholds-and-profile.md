---
title: Thresholds and profile
description: Where your FTP, heart rates and zones come from, whose figure counts, and what shows when no one has given one.
sidebar:
  order: 7
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure no source gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: An activity's time in each zone is counted against the zones cut from the thresholds.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
---

Your activities are scored against your thresholds: the power, heart rate or pace you could hold for about an hour. Get them roughly right and your load, zones and form mean something.

Veloq takes these from your sources. You do not type them in Veloq. Open **{{label thresholds.title}}** from Settings, under **{{label settings.groupCollects}}**, to see each value and where it came from. You can also reach it from an empty threshold card on Trends, and from the note on an activity's heart rate zones that asks for your maximum.

{{walk settings-thresholds}}

Open **{{label thresholds.changes.title}}** at the top of the page for a dated list of every change of your FTP, threshold heart rate, maximum heart rate and threshold pace, grouped by sport and newest first. A change opens the activity that first carried it. When some activities are not downloaded, the list says earlier changes may be missing.

The first activity scored against a changed FTP, threshold heart rate or maximum heart rate says so under **{{label activity.places.changes.scored.title}}** in its **{{label activity.places.title}}** sheet. It gives the figure and the one before it, and nothing more.

## What is on it

- **{{label thresholds.profileHeading}}:** name, sex, birth date, weight and resting heart rate.
- **Fitness and fatigue days,** from intervals.icu where it holds them. [Reading fitness, fatigue and form](../fitness-fatigue-and-form/) says what they do.
- **For cycling, running and swimming:** FTP, threshold heart rate, maximum heart rate and threshold pace.
- **Zone edges** for power, heart rate and pace.

Each row shows its value, with a line under it that names the source, such as {{label thresholds.profileSource.intervals}}. A value that another source also gives is listed beside the first.

## Changing a value

Change it at its source, such as intervals.icu or Garmin. Veloq reads the new figure at its next sync.

## Whose figure counts

For an activity on a given day, Veloq takes the first of these it has:

1. A source, in order: intervals.icu, Garmin, activity files, the phone, Health Connect, Apple Health. [Which figure wins](../../sources/advanced/which-figure-wins/) says how to change the order.
2. For resting heart rate and weight, the newest wellness day.

## When no one has given one

With none of these, the figure is blank. Veloq does not estimate a threshold from your activities. A row with no figure shows no value and no source line.

What a threshold does give is time in zones: an activity's time in each zone is counted against the zones cut from it. Load does not come from a threshold. It is intervals.icu's, so an activity intervals.icu does not hold shows no load, not a guessed one.

## Zones

Zones are cut from your thresholds by default: power from your FTP, heart rate from your maximum, pace from your threshold. The zone edges come from the sport settings in intervals.icu. Where none are set, Veloq uses its defaults. An activity that already carries intervals.icu's zones keeps them.

[Thresholds and zones](../advanced/thresholds-and-zones/) gives the default edges and the order in full.
