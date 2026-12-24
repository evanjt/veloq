---
title: Which figure wins
description: What happens when two sources hold the same activity, or the same day's sleep, weight or heart rate.
sidebar:
  order: 1
claims:
  - says: An activity from a second source joins the row that already holds it, found by its source's own reference first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: Otherwise a file carrying both a recording device's serial number and creation time joins the row with the same pair.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: Failing that, an activity joins the row with the same sport that started within the tolerance, a sport the file could not name matches any, and an exact sport is tried first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: For a lift, one side of which this phone recorded, two lifts are one workout when they run at once for at least half of the shorter, even when their starts are apart.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#overlapping_lift_for
  - says: Garmin and intervals.icu each name an activity once, so a row that holds one of their activities does not take a second from the same source.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#exclusive
  - says: When more than one row fits, nothing is linked and the activity is stored as a row of its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#Ambiguous
  - says: Each part of an activity is stamped with the source that last wrote it, and the parts are the points, the sample series, the laps, the figures, the zones, the intervals.icu figures and the exercise sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A source that joins a row adds its reference to it, and each part it gives is stamped with it, while a part it does not give keeps the source that gave it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A phone lift paired by hand with a recording of the same day becomes one row, and the phone's session, sets and sources move onto it, with its file kept beside the other.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: A pairing made by hand is held by the row's sources, which are asked before anything else, so a later sync finds the pair rather than undoing it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#held
  - says: A phone recording of a lift that the athlete parted from its pair is never paired again by Veloq, from either side.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: The phone's own upload of a lift is that lift's copy on intervals.icu, so it is not a second workout beside the watch's copy.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#own_lift_upload
  - says: A source that stops serving an activity is marked gone, not deleted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: A wellness day resolves group by group, and the first source in the order that holds any value of the group gives the whole group.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Fitness, fatigue, ramp rate and eFTP come from intervals.icu alone, and are blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#LOCAL_LAST
  - says: HRV, resting heart rate, sleep, steps, VO2 max, weight and body fat are tried in intervals.icu, Garmin, Health Connect, Apple Health, then imported files.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#DEVICES
  - says: An account export's daily summaries, sleep, HRV, weighings and VO2 max are stored as imported files' wellness, one day at a time.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#read
  - says: The watch's own monitoring, sleep, HRV and weight files in an account export fill the days and figures its JSON lacks, and the JSON leads on a day both hold.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#into_days
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#SelfReport
  - says: Your connector order puts the connectors you list first, leaves the rest after them in the default order, and keeps Veloq's own figures last.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: Taking wellness from one connector only gives that connector's rows alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: The order is shown when two or more connectors are held, and changing it resolves every wellness day again.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx#WellnessConnectorOrder
---

A library holds each activity once, however it arrives, unless a source names an activity of its own. It also holds each day's figures once, however many sources report them. This page says how Veloq decides which is which, and what stays two.

## One activity, several sources

An activity can reach you from intervals.icu, from a Garmin key, from a file, and from a recording on this phone. Before an activity from one of them is stored, Veloq asks whether the library already holds it.

{{diagram ride-from-several-sources}}

Two things settle the question beyond the reference a source gives its own activity:

- A file written by a device carries the device's serial number and the time the file was created. If a stored activity has the same pair, they are one activity. That is how a head unit's own file and a copy of it meet.
- Otherwise the start and the sport decide. Two starts count as one when they are within {{fact rides.sameStartSeconds}} seconds of each other. A file that cannot name its sport matches any sport, but a match on an exact sport is tried first. For a lift this phone recorded, the time it ran is tried next, as the next section says.

When more than one stored activity fits, Veloq links nothing and stores the activity as a row of its own.

An activity that joins a row records that this source holds it. If the source later stops serving the activity, the record is marked gone and the activity stays.

## Lifts, matched by the time they ran

A watch and a phone recording of one strength session often start minutes apart, because the second one is started after the first. So when one side is a lift this phone recorded, Veloq tries the start rule first and, when that finds no row, this one: two lifts are one workout when they run at once for at least half of the shorter one.

The rule covers strength sessions, and any workout without a track that falls in the strength family. It does not cover endurance sessions, since two sessions can overlap without being one, so they keep the start rule alone. As with the start rule, when more than one stored lift fits, nothing is linked.

A pair Veloq does not find for you can be made by hand, from the lift's page. The [strength workouts](../../../recording/strength-workouts/) page has the steps.

## What stays two

Garmin and intervals.icu each name an activity once. So when a row already holds an activity from one of them, a second activity from the same source is another activity, and stays a row of its own. A file, a phone recording and a health session do not name an activity once, so two files of one activity share a row.

The phone's own upload of a lift to intervals.icu is that lift's copy, not a second workout beside the watch's copy. A phone recording the athlete parted from its pair is never matched again by Veloq, from either side, until the athlete pairs it by hand.

## Which source gave which part

An activity is not one thing. The row keeps, for each part, which source gave it: the stored points, the sample series (heart rate, power and the rest), the laps, the scored figures, the time in each zone, the figures intervals.icu served, and the exercise sets. A part carries the source that last wrote it. When the same source writes it again, nothing changes.

A source that joins a row adds its own reference to it. The parts it gives are stamped with that source, and a part it does not give keeps the source that gave it.

## One day, several sources

A wellness day can hold figures from intervals.icu, from Garmin, from Health Connect, from Apple Health, from imported files, and from Veloq itself. The day shows each **group** of figures from one source:

| Group | Tried in this order |
|---|---|
| Fitness, fatigue, ramp rate and eFTP | {{label sources.kind.intervals}} only, blank without it |
| HRV, resting heart rate, sleep, steps, VO2 max, weight, body fat | {{label sources.kind.intervals}}, {{label sources.kind.garmin}}, {{label sources.kind.healthConnect}}, {{label sources.kind.appleHealth}}, {{label sources.kind.files}} |
| Soreness, fatigue, stress, mood, motivation | {{label sources.kind.intervals}} only |

{{diagram wellness-day-resolves}}

Imported files come last because nothing refreshes them. An account export brings your old days with it, from its summaries and from the watch's own sleep, HRV, monitoring and weight files, and any live source still leads on a day both hold.

The first source in the list that holds any value of the group gives the whole group. A sleep length and a sleep score therefore never come from different sources, and an HRV keeps the method of the row it came from.

## Changing the order

With two or more connected sources the account page lists them and shows **{{label sources.wellnessOrder.title}}**. {{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

The order you set applies to every group that connector serves. A connector you leave out of the list follows the listed ones in the default order. Veloq's own figures stay last whatever you set. Setting **{{label sources.wellnessOrder.useFrom}}** to one connector goes further for the measured figures: HRV, resting heart rate, sleep, steps, VO2 max, weight and body fat then come from that connector's rows alone, and show no value on a day it does not hold. Fitness, fatigue, ramp rate, eFTP and the how-you-felt scores do not change. Figures the other sources hold are hidden, not deleted.

Changing the order updates every wellness day, and the app says so while it does.
