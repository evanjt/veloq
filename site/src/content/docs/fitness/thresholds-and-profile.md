---
title: Thresholds and profile
description: Where your FTP, heart rates and zones are set, whose figure counts, and what Veloq guesses when you have not told it.
sidebar:
  order: 7
claims:
  - says: A threshold is read for the day of the ride, taking your own figure in force that day first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure set by hand holds from the day chosen and leaves earlier days alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#set_threshold_override
  - says: An estimate can be kept as your own figure.
    proof: src/features/settings/lib/thresholdEditor.ts#offersKeep
  - says: Cycling FTP is estimated as the highest daily eFTP of the year ending on the ride's day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#highest_eftp_of_year
  - says: Threshold heart rate is a share of maximum heart rate when no source gives one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#THRESHOLD_HR_SHARE_OF_MAX
  - says: Zone edges are your own, else the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

Your activities are scored against your thresholds: the power, heart rate or pace you could hold for about an hour. Get them roughly right and your load, zones and form mean something.

Open **{{label thresholds.title}}** from Settings, under **{{label settings.groupCollects}}**. You can also reach it from an empty threshold card on Trends, and from the note on an activity's heart rate zones that asks for your maximum.

{{walk settings-thresholds}}

## What is on it

- **About you:** name, sex and birth date.
- **Fitness and fatigue days,** which you can change unless intervals.icu holds them. [Reading fitness, fatigue and form](../fitness-fatigue-and-form/) says what they do.
- **Resting heart rate and weight.**
- **For cycling, running and swimming:** FTP, threshold heart rate, maximum heart rate and threshold pace.
- **Zone edges** for power, heart rate and pace.

Every row says where its figure came from, such as "Set by you", "From your sport settings", "From Garmin" or "{{label thresholds.profileSource.estimate}}".

## Setting one

Tap a row and type a figure. **{{label thresholds.holdsFrom}}** is today unless you pick another day. The figure counts from that day on, and your activities from then are scored again. Earlier ones keep the figure they had, so last year's activities are not rewritten by today's FTP.

To undo, empty the field.

## Whose figure counts

For an activity on a given day, Veloq takes the first of these it has:

1. Your own figure in force that day.
2. A source, in order: intervals.icu, Garmin, activity files, the phone, Health Connect, Apple Health.
3. For resting heart rate and weight, the newest wellness day.
4. Your earliest later figure.
5. Veloq's own estimate.

## When Veloq guesses

With nothing else, Veloq estimates from your own activities:

- **Cycling FTP:** the highest estimated FTP of the past year.
- **Running threshold pace:** your critical speed over the past three months.
- **Maximum heart rate:** the highest peak it has seen, ignoring impossible readings.
- **Threshold heart rate:** a share of maximum heart rate.

An estimate is marked as one, and the activity page says when a load was judged against an FTP Veloq estimated. If you like the guess, tap **{{label thresholds.keepEstimate}}** and it becomes yours, and stops moving.

Swimming threshold pace and running power are never estimated.

## Zones

Zones are cut from your thresholds by default: power from your FTP, heart rate from your maximum, pace from your threshold. Type your own edges, from lowest to highest, to replace them. An activity that already carries intervals.icu's zones keeps them.

[Thresholds and zones](../advanced/thresholds-and-zones/) gives the default edges and the order in full.
