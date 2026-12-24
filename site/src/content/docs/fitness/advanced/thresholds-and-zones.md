---
title: Thresholds and zones
description: Which FTP, heart rates and paces Veloq judges an activity against, where each comes from, and where the zone edges sit.
sidebar:
  order: 4
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The library's sources are tried in order, then the newest wellness day for resting heart rate and weight. A figure none of them gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
---

Veloq judges an activity against thresholds: your FTP for power, your threshold heart rate and maximum heart rate for heart rate, your threshold pace for pace. This page says which figure it takes, and how the zones are cut from it.

The figures come from your sources. You see them under {{label settings.groupCollects}} in Settings, on **{{label thresholds.title}}**. The screen is read-only. To change a value, change it at its source.

{{walk settings-thresholds}}

## Which figure is used

A figure is read for the day of the activity, not for today. For one activity and one figure, Veloq takes the first of these that has one:

1. The library's sources, in order. The default order is intervals.icu, Garmin, imported files, the phone, Health Connect and Apple Health. If you set a wellness connector order, [it comes first](../../../sources/advanced/which-figure-wins/).
2. The newest wellness day, for resting heart rate and weight.

intervals.icu dates your FTP, threshold heart rate and maximum heart rate by the activities it scored. For a day between two of them, it gives the figure on the newer one at or before that day. From its newest one on, it gives its sport settings. For a day before the first of them, the figure another source gave by that day answers first, so an older activity from Garmin or a file is judged against the FTP it was done at, not today's.

When none of these has one, the figure is blank. Veloq does not estimate a threshold from your activities, so a figure no source gives is never filled in.

Heart rate zones on an activity with no maximum from anywhere assume {{fact thresholds.assumedMaxHr}} bpm, and the card says that it did.

### Where each value shows

Each row on the screen gives the value and the source that answered. When more than one source gives a value, the others are listed beside the first. A figure no source gives shows no value.

## The zones

Zone edges come from the sport settings in intervals.icu, and where none are set, from these defaults.

| Zones      | Upper edges                     | As a share of      |
| ---------- | ------------------------------- | ------------------ |
| Power      | {{fact zones.power}}, then open | FTP                |
| Heart rate | {{fact zones.heartRate}}        | Maximum heart rate |
| Pace       | {{fact zones.pace}}, then open  | Threshold speed    |
