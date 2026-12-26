---
title: Konstanter
description: Hvert tal bag ruter og strækninger, med den fil, det læses fra.
sidebar:
  order: 5
translatedFrom: 12abf4e6252e0e204653c61faae7262d6cc8087a
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---

Hvert tal nedenfor læses fra koden, når dette site bygges, så det ikke kan glide væk fra appen.

## At matche ruter

| Hvad | Værdi |
|---|---|
| Gennemsnitlig afstand, der scorer 100 % | {{fact matching.closeMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Gennemsnitlig afstand, der scorer 0 % | {{fact matching.farMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Laveste score, der kan gruppere et par aktiviteter | {{fact matching.minMatchPercent}} % |
| Korteste aktivitet, der kan være i en rute | {{fact matching.minRouteMetres}} m |
| Største længdeforskel i en rute | {{fact matching.lengthDifferencePercent}} % |
| Afstand mellem endepunkter og størrelsen af en rundtur | {{fact matching.endpointMetres}} m |

## At finde strækninger

| Hvad | Værdi |
|---|---|
| Nærhed | {{fact sections.proximityMetres}} m |
| Korteste strækning | {{fact sections.minLengthMetres}} m |
| Besøg for at være en strækning | {{fact sections.minVisits}} |

## Ruterekorder

| Hvad | Værdi |
|---|---|
| Distancebånd omkring en ruters median, cykling og løb | {{fact routes.recordBandPercent}} % |
| Distancebånd, enhver anden sport | {{fact routes.recordBandOtherPercent}} % |

## At tage tid på en strækning

| Hvad | Værdi |
|---|---|
| Projektion, der markerer en tid som et estimat | {{fact sections.estimatedFromMetres}} m |
| Bedste indsatser pr. retning på listen | {{fact sections.bestEfforts}} |

## At følge en rute

| Hvad | Værdi |
|---|---|
| Afstand, hvor en aktivitet slutter sig til | {{fact routes.joinMetres}} m |
| Afstand, hvor en aktivitet er af ruten | {{fact routes.offRouteMetres}} m, i {{fact routes.offRouteFixes}} positioner i træk |
| Afstand, hvor en aktivitet er tilbage | {{fact routes.returnMetres}} m |
| Afstand langs ruten, der afgør retning | {{fact routes.directionMetres}} m |
| Kursændring, der giver et sving | {{fact routes.turnDegrees}} grader |
| Afstand, et sving lægges sammen over | {{fact routes.turnWindowMetres}} m |
