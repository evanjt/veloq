---
title: Zeit in Zonen
description: Woher die Herzfrequenz- und Leistungszonen einer Aktivität kommen und wie die Zeit in jeder gezählt wird.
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

Der Tab „Diagramme“ einer Aktivität hat **{{label activity.timeInHRZones}}** und **{{label activity.timeInPowerZones}}**: für jede Zone der Bereich, den sie abdeckt, und die Zeit und der Anteil darin. Diese Seite sagt, woher diese Bereiche und Zeiten kommen.

{{walk activity-zones}}

## Herzfrequenzzonen

Jede Zone ist ein Bereich in Schlägen pro Minute, angegeben durch ihre Obergrenze. Die Grenzen stammen aus dem Ersten dieser Dinge, das überhaupt etwas hat:

1. den eigenen Zonen der Aktivität, so wie die Aktivität gespeichert wurde;
2. den Zonen der Sportart in deinen Sporteinstellungen;
3. einem Standard: Die Zonen enden bei 0,6, 0,7, 0,8, 0,9 und 1,0 der maximalen Herzfrequenz.

Eine Grenze gehört zu der Zone, die sie abschließt, ein Wert genau auf einer Grenze liegt also in der unteren Zone. Ein Wert über der obersten Grenze liegt in der obersten Zone. Ein Wert, der keine positive Zahl ist, liegt in keiner.

### Welche maximale Herzfrequenz

Die Standardzonen brauchen eine maximale Herzfrequenz, und die Karte sagt, welche sie verwendet hat. Veloq nimmt die erste, die es hat, in dieser Reihenfolge:

1. die oberste Grenze der eigenen Zonen der Aktivität;
2. eine Angabe aus einer Datei oder von einem Anbieter-Anschluss;
3. die maximale Herzfrequenz in deinen Sporteinstellungen für diese Sportart;
4. ein Ersatzwert von {{fact zones.defaultMaxHr}} bpm.

Die Kopfzeile sagt **{{label activity.zoneMaxFromActivity}}** oder **{{label activity.zoneMaxFromSettings}}** für die erste und die dritte. Wurde der Ersatzwert verwendet, sagt das die Karte, „{{label activity.zoneMaxDefault}}“, und verlinkt auf die Schwelleneinstellungen, denn {{label activity.zoneMaxDefaultHint}}.

### Die Zeit in jeder Zone

Trägt die Aktivität ihre eigene Zeit in jeder Zone und ergeben diese Zeiten zusammen etwas, zeigt die Karte sie. Wenn nicht, sortiert Veloq den Herzfrequenzstrom in die Bänder, wobei jeder Messwert für die Zeit zählt, die er gehalten wurde. Die Anteile sind ganze Zahlen, die zusammen die Summe ergeben.

## Leistungszonen

Leistungszonen sind Prozentwerte der FTP der Aktivität. Die Obergrenzen der Zonen sind als Prozent davon gespeichert, und die Zone nach der letzten Grenze hat keine Obergrenze. Die Zeiten sind die der Aktivität selbst, eine pro Zone. Eine Aktivität ohne FTP hat keine Leistungsbänder, denn es gibt nichts, wovon man die Prozente nehmen könnte.
