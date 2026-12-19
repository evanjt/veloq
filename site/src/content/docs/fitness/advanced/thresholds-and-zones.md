---
title: Thresholds and zones
description: Which FTP, heart rates and paces Veloq judges a ride against, where each comes from, and where the zone edges sit.
sidebar:
  order: 4
claims:
  - says: A threshold is read for the day of the ride, taking your own figure in force that day first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Failing your own, the library's sources are tried in order, then the newest wellness day for resting heart rate and weight, then your earliest later figure, then Veloq's estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: A figure set by hand holds from the day chosen and leaves earlier days alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#set_threshold_override
  - says: Cycling FTP is estimated as the highest daily eFTP of the year ending on the ride's day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#highest_eftp_of_year
  - says: Running threshold pace is estimated as the critical speed over a trailing stretch of days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#critical_speed_of_trailing_days
  - says: Maximum heart rate is estimated as the highest peak the sport's family has stored, leaving out a peak above a limit.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#highest_peak_hr
  - says: Threshold heart rate is a share of maximum heart rate when no source gives one, and resting heart rate is assumed when none is known.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#THRESHOLD_HR_SHARE_OF_MAX
  - says: Swimming threshold pace and running power have no estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#estimate_figure
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are your own, else the sport settings', else the defaults, and a list holds a limited number of edges.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
  - says: An estimate can be kept as your own figure.
    proof: src/features/settings/lib/thresholdEditor.ts#offersKeep
---

Veloq judges a ride against thresholds: your FTP for power, your threshold heart rate and maximum heart rate for heart rate, your threshold pace for pace. This page says which figure it takes, and how the zones are cut from it.

You see and change them under {{label settings.groupCollects}} in Settings, on **{{label thresholds.title}}**.

{{walk settings-thresholds}}

## Which figure is used

A figure is read for the day of the ride, not for today, so a threshold you raise later does not rewrite how an old ride was judged. For one ride and one figure, Veloq takes the first of these that has one:

1. Your own figure, in force on that day.
2. The library's sources, in order. The default order is intervals.icu, Garmin, imported files, the phone, Health Connect and Apple Health. If you set a wellness connector order, [it comes first](../../../sources/advanced/which-figure-wins/).
3. The newest wellness day, for resting heart rate and weight.
4. Your earliest figure set after the ride, for a ride from before any figure was set.
5. Veloq's estimate.

Each row on the screen names where its figure came from, so you can see which of these answered. {{label thresholds.source.athlete}} is the first, and {{label thresholds.profileSource.estimate}} is the last.

### Setting your own

Tap a figure, type it, and pick **{{label thresholds.holdsFrom}}**, which is today unless you choose another day. The figure then holds from that day and leaves earlier days alone, and the rides from that day on are scored again. Emptying the field clears your figure, and whatever held before it answers again. An estimate offers **{{label thresholds.keepEstimate}}**, which turns it into your own.

## The estimates

When nothing else gives a figure, Veloq estimates it from your rides:

| Figure                                 | Estimate                                                                                                                                                    |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cycling FTP                            | The highest daily estimated FTP of the year ending on the ride's day. [Power and pace curves](../power-and-pace-curves/) says how each day's is worked out. |
| Running threshold pace                 | The critical speed fitted over the last {{fact thresholds.paceEstimateDays}} days.                                                                          |
| Maximum heart rate                     | The highest peak heart rate the sport has stored, leaving out any above {{fact thresholds.implausiblePeakHr}} bpm.                                          |
| Threshold heart rate                   | {{fact thresholds.thresholdHrPercentOfMax}} per cent of maximum heart rate.                                                                                 |
| Resting heart rate                     | {{fact thresholds.assumedRestingHr}} bpm, assumed.                                                                                                          |
| Swimming threshold pace, running power | No estimate.                                                                                                                                                |

Heart rate zones on an activity with no maximum from anywhere assume {{fact thresholds.assumedMaxHr}} bpm, and the card says that it did.

## The zones

Zone edges are your own where you set them, then the sport settings from intervals.icu, then these defaults. A list may hold up to {{fact zones.mostEdges}} edges.

| Zones      | Upper edges                     | As a share of      |
| ---------- | ------------------------------- | ------------------ |
| Power      | {{fact zones.power}}, then open | FTP                |
| Heart rate | {{fact zones.heartRate}}        | Maximum heart rate |
| Pace       | {{fact zones.pace}}, then open  | Threshold speed    |
