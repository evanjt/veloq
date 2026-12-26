---
title: "Stałe"
description: "Każda liczba stojąca za trasami i odcinkami, razem z plikiem, z którego jest czytana."
sidebar:
  order: 5
translatedFrom: 12abf4e6252e0e204653c61faae7262d6cc8087a
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---

Każda liczba poniżej jest czytana z kodu podczas budowania tej strony, więc nie może rozjechać się z aplikacją.

## Dopasowywanie tras

| Co | Wartość |
|---|---|
| Średnia odległość dająca 100% | {{fact matching.closeMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Średnia odległość dająca 0% | {{fact matching.farMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Najniższy wynik, który może zgrupować parę aktywności | {{fact matching.minMatchPercent}}% |
| Najkrótsza aktywność, która może być w trasie | {{fact matching.minRouteMetres}} m |
| Największa różnica długości w trasie | {{fact matching.lengthDifferencePercent}}% |
| Odległość punktów końcowych i rozmiar pętli | {{fact matching.endpointMetres}} m |

## Wykrywanie odcinków

| Co | Wartość |
|---|---|
| Bliskość | {{fact sections.proximityMetres}} m |
| Najkrótszy odcinek | {{fact sections.minLengthMetres}} m |
| Przejazdy potrzebne, żeby powstał odcinek | {{fact sections.minVisits}} |

## Rekordy tras

| Co | Wartość |
|---|---|
| Pasmo dystansu wokół mediany trasy, kolarstwo i bieganie | {{fact routes.recordBandPercent}}% |
| Pasmo dystansu, każdy inny sport | {{fact routes.recordBandOtherPercent}}% |

## Mierzenie czasu na odcinku

| Co | Wartość |
|---|---|
| Rzutowanie, przy którym czas jest oznaczany jako szacunek | {{fact sections.estimatedFromMetres}} m |
| Najlepsze wyniki na kierunek | {{fact sections.bestEfforts}} |

## Podążanie trasą

| Co | Wartość |
|---|---|
| Odległość, przy której aktywność dołącza | {{fact routes.joinMetres}} m |
| Odległość, przy której aktywność zjeżdża z trasy | {{fact routes.offRouteMetres}} m, przez {{fact routes.offRouteFixes}} pozycji z rzędu |
| Odległość, przy której aktywność wraca | {{fact routes.returnMetres}} m |
| Odcinek trasy, który rozstrzyga o kierunku | {{fact routes.directionMetres}} m |
| Zmiana kierunku, która liczy się jako zakręt | {{fact routes.turnDegrees}} stopni |
| Odległość, na której sumuje się zakręt | {{fact routes.turnWindowMetres}} m |
