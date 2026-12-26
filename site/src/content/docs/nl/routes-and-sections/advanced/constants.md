---
title: Constanten
description: Elk cijfer achter routes en secties, met het bestand waaruit het wordt gelezen.
sidebar:
  order: 5
translatedFrom: 12abf4e6252e0e204653c61faae7262d6cc8087a
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---

Elk cijfer hieronder wordt uit de code gelezen als deze site wordt gebouwd, dus het loopt nooit uit de pas met de app.

## Routes matchen

| Wat | Waarde |
|---|---|
| Gemiddelde afstand die 100% scoort | {{fact matching.closeMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Gemiddelde afstand die 0% scoort | {{fact matching.farMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Laagste score waarmee een paar activiteiten gegroepeerd kan worden | {{fact matching.minMatchPercent}}% |
| Kortste activiteit die in een route kan zitten | {{fact matching.minRouteMetres}} m |
| Grootste lengteverschil in een route | {{fact matching.lengthDifferencePercent}}% |
| Afstand tussen eindpunten, en de grootte van een lus | {{fact matching.endpointMetres}} m |

## Secties vinden

| Wat | Waarde |
|---|---|
| Nabijheid | {{fact sections.proximityMetres}} m |
| Kortste sectie | {{fact sections.minLengthMetres}} m |
| Bezoeken om een sectie te zijn | {{fact sections.minVisits}} |

## Routerecords

| Wat | Waarde |
|---|---|
| Afstandsband rond de mediaan van een route, wielrennen en hardlopen | {{fact routes.recordBandPercent}}% |
| Afstandsband, elke andere sport | {{fact routes.recordBandOtherPercent}}% |

## Een sectie timen

| Wat | Waarde |
|---|---|
| Projectie waarmee een tijd als schatting wordt gemarkeerd | {{fact sections.estimatedFromMetres}} m |
| Beste inspanningen per richting in de lijst | {{fact sections.bestEfforts}} |

## Een route volgen

| Wat | Waarde |
|---|---|
| Afstand waarop een activiteit aansluit | {{fact routes.joinMetres}} m |
| Afstand waarop een activiteit van de route af is | {{fact routes.offRouteMetres}} m, voor {{fact routes.offRouteFixes}} posities achter elkaar |
| Afstand waarop een activiteit terug is | {{fact routes.returnMetres}} m |
| Afstand langs de route die de richting bepaalt | {{fact routes.directionMetres}} m |
| Koersverandering die een bocht is | {{fact routes.turnDegrees}} graden |
| Afstand waarover een bocht wordt opgeteld | {{fact routes.turnWindowMetres}} m |
