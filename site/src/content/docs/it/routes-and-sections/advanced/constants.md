---
title: Costanti
description: Ogni cifra dietro percorsi e sezioni, con il file da cui viene letta.
sidebar:
  order: 5
translatedFrom: 12abf4e6252e0e204653c61faae7262d6cc8087a
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---

Ogni cifra qui sotto viene letta dal codice quando questo sito viene costruito, quindi non può scostarsi dall'app.

## Abbinare i percorsi

| Cosa | Valore |
|---|---|
| Distanza media che vale 100% | {{fact matching.closeMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Distanza media che vale 0% | {{fact matching.farMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Punteggio minimo per raggruppare una coppia di attività | {{fact matching.minMatchPercent}}% |
| Attività più corta che può stare in un percorso | {{fact matching.minRouteMetres}} m |
| Differenza di lunghezza massima in un percorso | {{fact matching.lengthDifferencePercent}}% |
| Distanza tra gli estremi, e dimensione di un anello | {{fact matching.endpointMetres}} m |

## Rilevare le sezioni

| Cosa | Valore |
|---|---|
| Prossimità | {{fact sections.proximityMetres}} m |
| Sezione più corta | {{fact sections.minLengthMetres}} m |
| Visite per essere una sezione | {{fact sections.minVisits}} |

## Record dei percorsi

| Cosa | Valore |
|---|---|
| Fascia di distanza attorno alla mediana di un percorso, ciclismo e corsa | {{fact routes.recordBandPercent}}% |
| Fascia di distanza, ogni altro sport | {{fact routes.recordBandOtherPercent}}% |

## Cronometrare una sezione

| Cosa | Valore |
|---|---|
| Proiezione che segna un tempo come stima | {{fact sections.estimatedFromMetres}} m |
| Migliori prestazioni elencate per direzione | {{fact sections.bestEfforts}} |

## Seguire un percorso

| Cosa | Valore |
|---|---|
| Distanza a cui un'attività si aggancia | {{fact routes.joinMetres}} m |
| Distanza a cui un'attività è fuori percorso | {{fact routes.offRouteMetres}} m, per {{fact routes.offRouteFixes}} posizioni di fila |
| Distanza a cui un'attività è rientrata | {{fact routes.returnMetres}} m |
| Distanza lungo il percorso che decide il verso | {{fact routes.directionMetres}} m |
| Cambio di direzione che fa una svolta | {{fact routes.turnDegrees}} gradi |
| Distanza su cui si somma una svolta | {{fact routes.turnWindowMetres}} m |
