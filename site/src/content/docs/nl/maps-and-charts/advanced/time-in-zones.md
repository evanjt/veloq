---
title: Tijd in zones
description: "Waar de hartslag- en vermogenszones van een activiteit vandaan komen en hoe de tijd in elk wordt geteld."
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

Het tabblad Grafieken van een activiteit heeft **{{label activity.timeInHRZones}}** en **{{label activity.timeInPowerZones}}**: per zone het bereik dat het dekt en de tijd en het aandeel dat je erin zat. Deze pagina zegt waar die bereiken en tijden vandaan komen.

{{walk activity-zones}}

## Hartslagzones

Elke zone is een bereik in slagen per minuut, geschreven als zijn bovengrens. De grenzen komen uit de eerste van deze die er een heeft:

1. de eigen zones van de activiteit, zoals de activiteit is bewaard;
2. de zones van de sport in je sportinstellingen;
3. een standaard: de zones lopen tot 0,6, 0,7, 0,8, 0,9 en 1,0 van max HR.

Een grens hoort bij de zone die hij afsluit, dus een meting precies op een grens zit in de lagere zone. Een meting boven de bovenste grens zit in de bovenste zone. Een meting die geen positief getal is, zit in geen enkele.

### Welke max HR

De standaardzones hebben een max HR nodig, en de kaart zegt welke hij gebruikte. Veloq neemt de eerste die hij heeft, in deze volgorde:

1. de bovengrens van de eigen zones van de activiteit;
2. een cijfer uit een bestand of een connector;
3. de max HR in je sportinstellingen voor die sport;
4. een terugval van {{fact zones.defaultMaxHr}} bpm.

De kop zegt **{{label activity.zoneMaxFromActivity}}** of **{{label activity.zoneMaxFromSettings}}** voor de eerste en de derde. Is de terugval gebruikt, dan zegt de kaart dat, "{{label activity.zoneMaxDefault}}", en linkt hij naar de drempelinstellingen, want {{label activity.zoneMaxDefaultHint}}.

### De tijd in elke zone

Heeft de activiteit zelf de tijd in elke zone meegekregen en tellen die tijden op tot iets, dan toont de kaart die. Zo niet, dan sorteert Veloq de hartslagstroom in de banden, waarbij elke meting telt voor de tijd dat hij werd aangehouden. De aandelen zijn hele getallen die optellen tot het totaal.

## Vermogenszones

Vermogenszones zijn percentages van de FTP van de activiteit. De bovengrenzen van de zones worden bewaard als percentages ervan, en de zone na de laatste grens heeft geen bovenlimiet. De tijden zijn die van de activiteit zelf, één per zone. Een activiteit zonder FTP heeft geen vermogensbanden, want er is niets om de percentages van te nemen.
