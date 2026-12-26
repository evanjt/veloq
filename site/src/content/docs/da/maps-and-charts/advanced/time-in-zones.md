---
title: Tid i zoner
description: Hvor en aktivitets pulszoner og effektzoner kommer fra, og hvordan tiden i hver tælles.
sidebar:
  order: 5
translatedFrom: 8c5f373e8a983acb88b7809c7c80c56c7509e34a
claims:
  - says: The heart-rate bands of an activity are the first of the activity's own zones, the sport's zones in your sport settings, and a default fraction of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_bounds
  - says: The default zones top out at 0.6, 0.7, 0.8, 0.9 and 1.0 of max HR.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
  - says: A bound belongs to the zone it closes, and a reading above the top bound is in the top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#hr_zone_index
  - says: Max HR is taken from the activity's own zones, then a file's or a connector's figure, then the sport settings, then the default.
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

En aktivitets fane Diagrammer har **{{label activity.timeInHRZones}}** og **{{label activity.timeInPowerZones}}**: for hver zone det interval, den dækker, og den tid og andel, der er brugt i den. Denne side siger, hvor de intervaller og tider kommer fra.

{{walk activity-zones}}

## Pulszoner

Hver zone er et interval af slag i minuttet, skrevet som sin øvre kant. Kanterne kommer fra den første af disse, som har nogen:

1. aktivitetens egne zoner, som aktiviteten blev gemt;
2. sportens zoner i dine sportsindstillinger;
3. en standard: zonerne topper ved 0,6, 0,7, 0,8, 0,9 og 1,0 af maksimalpuls.

En kant hører til den zone, den afslutter, så en måling præcis på en kant er i den nedre zone. En måling over den øverste kant er i den øverste zone. En måling, der ikke er et positivt tal, er i ingen.

### Hvilken maksimalpuls

Standardzonerne har brug for en maksimalpuls, og kortet siger, hvilken det brugte. Veloq tager den første, den har, i denne rækkefølge:

1. den øverste kant af aktivitetens egne zoner;
2. et tal fra en fil eller en connector;
3. maksimalpulsen i dine sportsindstillinger for den sport;
4. en reserve på {{fact zones.defaultMaxHr}} slag i minuttet.

Overskriften siger **{{label activity.zoneMaxFromActivity}}** eller **{{label activity.zoneMaxFromSettings}}** for den første og den tredje. Når reserven blev brugt, siger kortet det, "{{label activity.zoneMaxDefault}}", og linker til tærskelindstillingerne, da {{label activity.zoneMaxDefaultHint}}.

### Tiden i hver zone

Hvis aktiviteten selv har tiden i hver zone, og de tider giver noget i sum, er det dem, kortet viser. Hvis ikke sorterer Veloq pulsstrømmen i båndene, og hver måling tæller for den tid, den blev holdt. Andelene er hele tal, der giver totalen.

## Effektzoner

Effektzoner er procenter af aktivitetens FTP. Zonernes øvre kanter er gemt som procenter af den, og zonen efter den sidste kant har ingen øvre grænse. Tiderne er aktivitetens egne, én pr. zone. En aktivitet uden FTP har ingen effektbånd, da der ikke er noget at tage procenterne af.
