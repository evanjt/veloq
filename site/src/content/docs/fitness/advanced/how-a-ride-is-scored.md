---
title: How time in zones is counted
description: How Veloq counts the time in each zone on the phone for an activity intervals.icu does not hold, and why it works out no load.
sidebar:
  order: 1
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: An activity intervals.icu serves keeps the zone times intervals.icu gave, and Veloq counts none for it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A reading is held across the gap to the next one up to a limit, and a longer gap counts as one second.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#held_seconds
  - says: Time in zones is counted per second, with up to seven power zones, against the zones the athlete or the sport settings gave, and power zones only with an FTP.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#zone_times
  - says: Normalised power for a range picked on an activity is the fourth root of the mean fourth power of a rolling mean, and a range shorter than the window has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#range_normalised_power
  - says: Older activities are counted in pages, newest first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#run_pass
---

When intervals.icu holds an activity, its load, intensity and zone times are intervals.icu's, and Veloq shows them as they are. For every other activity (a file you imported, a recording from the phone, an activity from a Garmin key) Veloq works out no load, intensity, normalised power, efficiency or decoupling, and shows no figure rather than a zero. It counts one thing itself: the time spent in each zone. This page gives the arithmetic.

## The seconds

A recorder may log a reading every second or every few. Veloq spreads each reading over the seconds up to the next one, so a recorder that logs every few seconds still counts them all. A gap longer than {{fact rideScore.holdSeconds}} seconds is a stop of the recorder, and none of it counts as moving.

## Time in zones

Each second of power goes into a zone, up to {{fact rideScore.zoneSlots}} of them, and each second of heart rate into a heart rate zone. The edges are your own where you set them, then the sport settings from intervals.icu. Power zones are set against an FTP, so an activity counts power zones only when an FTP applies on its day. An activity with neither zones nor an FTP from a source has no zone times: Veloq does not fall back to zones of its own.

Where the zones and thresholds come from is on [Thresholds and zones](../thresholds-and-zones/).

## Normalised power for a range

When you pick a range on an activity's chart, Veloq gives the normalised power for that range. It takes the rolling mean of power over {{fact rideScore.rollingSeconds}} seconds, raises each mean to the fourth power, takes the average of those, and then the fourth root. A range shorter than the window has none. It is a figure for the range you picked, and it goes into no load.

## Catching up a large library

Veloq counts older activities {{fact rideScore.pageSize}} at a time, newest first, so the phone stays responsive while a large library catches up.
