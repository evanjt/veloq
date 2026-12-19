---
title: How a ride is scored
description: How Veloq works out a ride's load, intensity, efficiency and zone times on the phone, and when it leaves that to intervals.icu.
sidebar:
  order: 1
claims:
  - says: A ride whose body already carries a training load from intervals.icu keeps every figure it has, and Veloq scores nothing for it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_ride_metrics
  - says: A reading is held across the gap to the next one up to a limit, and a longer gap counts as one second.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#held_seconds
  - says: Normalised power is the fourth root of the mean fourth power of a rolling mean, and a ride shorter than the window has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#normalised_power
  - says: Intensity is normalised power over FTP, and load from power is hours times normalised power times intensity over FTP times a hundred.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#compute
  - says: Load from heart rate weights each second by the fraction of heart rate reserve times an exponential of that fraction, and an hour at threshold heart rate is a hundred.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#heart_rate_load
  - says: Load from pace sums the square of each second's speed over threshold speed, and an hour at threshold pace is a hundred.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#pace_load
  - says: A load is taken from power first, then heart rate, then pace.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#compute
  - says: Pace scores only the sports the thresholds screen offers a pace for.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#scored_by_pace
  - says: Efficiency factor is normalised power over mean heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#efficiency
  - says: Decoupling is the fall in efficiency factor from the first half of the ride to the second, as a share of the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#compute
  - says: Time in zones is counted per second, with up to seven power zones, and the edges are the athlete's, the sport settings' or the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#compute
  - says: Older rides are scored in pages, newest first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#run_pass
  - says: Rides scored on an estimated threshold are owed a new score when a threshold is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#note_threshold_written
  - says: A ride judged against an FTP Veloq estimated is marked, and the activity page says so.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#estimated_ftp
---

When intervals.icu holds a ride, the load, intensity and zone times on it are intervals.icu's, and Veloq shows them as they are. For every other ride (a file you imported, a recording from the phone, a ride from a Garmin key) Veloq works the figures out itself, from the second-by-second readings in the ride and your thresholds on the day. This page gives the arithmetic.

{{diagram which-load-is-used}}

The activity page says whose figures you are reading: "{{label activity.provenance.veloqNumbers}}"

## The seconds

A recorder may log a reading every second or every few. Veloq spreads each reading over the seconds up to the next one, so a recorder that logs every few seconds still counts them all. A gap longer than {{fact rideScore.holdSeconds}} seconds is a stop of the recorder, and none of it counts as riding.

## Normalised power

Normalised power smooths the ride before it averages it, so a hard surge counts for more than its plain average. Veloq takes the rolling mean of power over {{fact rideScore.rollingSeconds}} seconds, raises each mean to the fourth power, takes the average of those, and then the fourth root. A ride shorter than the window has no normalised power.

## Load

Load is a number where one hour at your threshold is a hundred. Veloq takes it from the first of these a ride can give:

| From       | How                                                                                                                                                                                                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Power      | hours × normalised power × intensity ÷ FTP × 100, with intensity as normalised power ÷ FTP                                                                                                                                              |
| Heart rate | each second weighted by _f_ × e^({{fact rideScore.heartRateSteepness}} _f_), where _f_ is how far the heart rate sits between resting and maximum, held between 0 and 1, summed and set against the weight at your threshold heart rate |
| Pace       | each second's speed ÷ threshold speed, squared, summed, over an hour                                                                                                                                                                    |

A ride with power and an FTP is scored by power. Failing that, a ride with heart rate and a resting, maximum and threshold heart rate is scored by heart rate. Failing that, a run or a swim with a threshold pace is scored by pace, and a second with no speed adds nothing. A ride none of these can score has no load, and Veloq shows no figure rather than a zero.

Where the thresholds come from is on [Thresholds and zones](../thresholds-and-zones/).

## Efficiency and decoupling

Efficiency factor is normalised power divided by mean heart rate, so it rises when you make more power for the same heart rate. Decoupling compares the two halves of the ride: it is the fall in efficiency factor from the first half to the second, as a share of the first. A positive figure means your heart rate rose against your power as the ride went on.

## Time in zones

Each second of power goes into a zone, up to {{fact rideScore.zoneSlots}} of them, and each second of heart rate into a heart rate zone. The edges are your own where you set them, then the sport settings from intervals.icu, then the defaults on [Thresholds and zones](../thresholds-and-zones/).

## When a figure is scored again

Veloq scores older rides {{fact rideScore.pageSize}} at a time, newest first, so the phone stays responsive while a large library catches up. A ride judged against an FTP that Veloq itself estimated is scored again when a threshold changes. The activity page says when this applies: it names the FTP the load was judged against and says that Veloq estimated it from your rides.
