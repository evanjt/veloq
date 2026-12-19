---
title: Time in zones
description: Where the heart-rate and power zones of an activity come from, and how the time in each is counted.
sidebar:
  order: 5
claims:
  - says: The heart-rate bands of an activity are the first of the activity's own zones, the zones you set by hand, the sport's zones in your sport settings, and a default fraction of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_bounds
  - says: The default zones top out at 0.6, 0.7, 0.8, 0.9 and 1.0 of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
  - says: A bound belongs to the zone it closes, and a reading above the top bound is in the top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_index
  - says: Max HR is taken from the activity's own zones, then your own figure, a file's or a connector's, then the sport settings, then Veloq's estimate, then the default.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#max_hr_for
  - says: The time in each heart-rate zone is the activity's own recorded times when they add up to something, and otherwise the heart-rate stream sorted into the bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: Power zones are percentages of the activity's FTP, and the zone after the last edge is open at the top; an activity with no FTP has no power bands.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_power_zones
  - says: The shares shown are whole numbers that add up to the total.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_hr_zones
  - says: The card names where max HR came from for the activity's own zones and for the sport settings, and for the default shows a note that links to the thresholds.
    proof: src/features/activity/components/HRZonesChart.tsx#HRZonesChart
---

An activity's Charts tab has **{{label activity.timeInHRZones}}** and **{{label activity.timeInPowerZones}}**: for each zone, the range it covers and the time and share spent in it. This page says where those ranges and times come from.

{{walk activity-zones}}

## Heart-rate zones

Each zone is a range of beats per minute, written as its upper edge. The edges come from the first of these that has any:

1. the activity's own zones, as the activity was stored;
2. zones you set by hand for that sport;
3. the sport's zones in your sport settings;
4. a default: the zones top out at 0.6, 0.7, 0.8, 0.9 and 1.0 of max HR.

An edge belongs to the zone it closes, so a reading exactly on an edge is in the lower zone. A reading above the top edge is in the top zone. A reading that is not a positive number is in none.

### Which max HR

The default zones need a max HR, and the card says which one it used. Veloq takes the first it has, in this order:

1. the top edge of the activity's own zones;
2. your own figure, or one from a file or a connector;
3. the max HR in your sport settings for that sport;
4. Veloq's estimate, from the highest peak stored for the sport;
5. a fallback of {{fact zones.defaultMaxHr}} bpm.

The header says **{{label activity.zoneMaxFromActivity}}** or **{{label activity.zoneMaxFromSettings}}** for the first and third. When the fallback was used the card says so, "{{label activity.zoneMaxDefault}}", and links to the threshold settings, since {{label activity.zoneMaxDefaultHint}}.

### The time in each zone

If the activity carries its own time in each zone, and those times add up to something, they are what the card shows. If not, Veloq sorts the heart-rate stream into the bands, each reading counting for the time it was held. The shares are whole numbers that add up to the total.

## Power zones

Power zones are percentages of the activity's FTP. The zones' upper edges are stored as percentages of it, and the zone after the last edge has no upper limit. The times are the activity's own, one per zone. An activity with no FTP has no power bands, since there is nothing to take the percentages of.
