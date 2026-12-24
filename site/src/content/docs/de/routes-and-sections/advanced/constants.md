---
title: Konstanten
description: Jede Zahl hinter Routen und Abschnitten, mit der Datei, aus der sie gelesen wird.
sidebar:
  order: 5
translatedFrom: 12abf4e6252e0e204653c61faae7262d6cc8087a
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---

Jede der folgenden Zahlen wird beim Bauen dieser Seite aus dem Code gelesen, sie kann also nicht von der App abweichen.

## Routen abgleichen

| Was | Wert |
|---|---|
| Mittlerer Abstand, der 100 % ergibt | {{fact matching.closeMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Mittlerer Abstand, der 0 % ergibt | {{fact matching.farMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Niedrigster Wert, der ein Paar Aktivitäten gruppieren kann | {{fact matching.minMatchPercent}} % |
| Kürzeste Aktivität, die zu einer Route gehören kann | {{fact matching.minRouteMetres}} m |
| Größter Längenunterschied in einer Route | {{fact matching.lengthDifferencePercent}} % |
| Abstand der Endpunkte, und die Größe einer Schleife | {{fact matching.endpointMetres}} m |

## Abschnitte erkennen

| Was | Wert |
|---|---|
| Nähe | {{fact sections.proximityMetres}} m |
| Kürzester Abschnitt | {{fact sections.minLengthMetres}} m |
| Besuche, um ein Abschnitt zu sein | {{fact sections.minVisits}} |

## Routenrekorde

| Was | Wert |
|---|---|
| Entfernungsband um den Median einer Route, Radfahren und Laufen | {{fact routes.recordBandPercent}} % |
| Entfernungsband, jede andere Sportart | {{fact routes.recordBandOtherPercent}} % |

## Einen Abschnitt zeitnehmen

| Was | Wert |
|---|---|
| Ergänzte Strecke, ab der eine Zeit als Schätzung gilt | {{fact sections.estimatedFromMetres}} m |
| Beste Versuche, die je Richtung gelistet werden | {{fact sections.bestEfforts}} |

## Einer Route folgen

| Was | Wert |
|---|---|
| Abstand, bei dem eine Aktivität einsteigt | {{fact routes.joinMetres}} m |
| Abstand, bei dem eine Aktivität abseits der Route ist | {{fact routes.offRouteMetres}} m, für {{fact routes.offRouteFixes}} Positionen hintereinander |
| Abstand, bei dem eine Aktivität wieder auf der Route ist | {{fact routes.returnMetres}} m |
| Strecke entlang der Route, die die Richtung entscheidet | {{fact routes.directionMetres}} m |
| Richtungsänderung, die eine Abbiegung ergibt | {{fact routes.turnDegrees}} Grad |
| Strecke, über die eine Abbiegung aufsummiert wird | {{fact routes.turnWindowMetres}} m |
