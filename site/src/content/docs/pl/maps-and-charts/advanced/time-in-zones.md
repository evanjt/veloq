---
title: "Czas w strefach"
description: "Skąd biorą się strefy tętna i mocy aktywności i jak liczony jest czas w każdej."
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

Zakładka Wykresy aktywności ma **{{label activity.timeInHRZones}}** i **{{label activity.timeInPowerZones}}**: dla każdej strefy zakres, który obejmuje, oraz czas i udział w niej spędzony. Ta strona mówi, skąd biorą się te zakresy i czasy.

{{walk activity-zones}}

## Strefy tętna

Każda strefa to zakres uderzeń na minutę, zapisany jako jej górna granica. Granice pochodzą z pierwszego z tych źródeł, które cokolwiek ma:

1. własne strefy aktywności, tak jak aktywność została zapisana,
2. strefy sportu z twoich ustawień sportu,
3. wartość domyślna: strefy kończą się na 0,6, 0,7, 0,8, 0,9 i 1,0 tętna maksymalnego.

Granica należy do strefy, którą zamyka, więc odczyt dokładnie na granicy jest w niższej strefie. Odczyt powyżej górnej granicy jest w najwyższej strefie. Odczyt, który nie jest liczbą dodatnią, nie jest w żadnej.

### Które tętno maksymalne

Strefy domyślne potrzebują tętna maksymalnego, a karta mówi, którego użyła. Veloq bierze pierwsze, jakie ma, w tej kolejności:

1. górna granica własnych stref aktywności,
2. wartość z pliku albo z konektora,
3. tętno maksymalne z twoich ustawień sportu dla tego sportu,
4. wartość zapasowa {{fact zones.defaultMaxHr}} bpm.

Nagłówek mówi **{{label activity.zoneMaxFromActivity}}** albo **{{label activity.zoneMaxFromSettings}}** dla pierwszego i trzeciego. Gdy użyto wartości zapasowej, karta mówi o tym: „{{label activity.zoneMaxDefault}}”, i linkuje do ustawień progów, ponieważ {{label activity.zoneMaxDefaultHint}}.

### Czas w każdej strefie

Jeśli aktywność niesie własny czas w każdej strefie i te czasy w sumie coś dają, karta pokazuje właśnie je. Jeśli nie, Veloq sortuje strumień tętna do pasm, a każdy odczyt liczy się za czas, przez jaki był utrzymany. Udziały to liczby całkowite, które sumują się do całości.

## Strefy mocy

Strefy mocy to procenty FTP aktywności. Górne granice stref są zapisane jako jego procenty, a strefa po ostatniej granicy nie ma górnego limitu. Czasy są własne dla aktywności, po jednym na strefę. Aktywność bez FTP nie ma pasm mocy, bo nie ma z czego brać procentów.
