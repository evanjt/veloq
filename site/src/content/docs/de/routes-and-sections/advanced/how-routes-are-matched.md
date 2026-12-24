---
title: Wie Routen abgeglichen werden
description: Wie ein Paar Aktivitäten als dieselbe Route gilt, mit den Abständen und Prozenten.
sidebar:
  order: 2
translatedFrom: e3cdf5c1323e4bfb9e164fc202282aca72cc59ba
claims:
  - says: Two routes are compared by the average of each route's mean distance to the other.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: A mean distance at or under the close distance scores 100 percent and at or over the far distance scores 0, with a straight line between.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#amd_to_percentage
  - says: Routes whose lengths differ by more than a factor of two are never compared.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#MIN_LENGTH_RATIO
  - says: A pair below the minimum match percentage is not grouped.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: Both routes must reach the minimum length, differ in length by no more than the allowed share, and have matching endpoints, or be loops.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#geometry_allows_grouping
  - says: Direction is called reverse only when the reversed endpoint pairing is closer by at least 100 metres.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#determine_direction_by_endpoints
  - says: A match under 70 percent is a partial match and carries no direction.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#PARTIAL_MATCH_PERCENTAGE
---

Eine Route ist eine Gruppe ganzer Aktivitäten. Ein Paar Aktivitäten kommt in eine Gruppe, wenn es alle folgenden Prüfungen besteht.

{{diagram ride-becomes-route}}

## Die Prüfungen der Reihe nach

1. **Länge.** Jede Aktivität ist mindestens {{fact matching.minRouteMetres}} Meter lang.
2. **Ähnliche Länge.** Die beiden Längen unterscheiden sich um höchstens {{fact matching.lengthDifferencePercent}} Prozent der längeren.
3. **Endpunkte.** Start und Ziel der einen liegen innerhalb von {{fact matching.endpointMetres}} Metern von Start und Ziel der anderen, in beliebiger Richtung. Eine Schleife, deren Start und Ziel innerhalb dieses Abstands zueinander liegen, darf irgendwo auf der Schleife beginnen, solange jeder Start nahe am Weg der anderen Aktivität liegt.
4. **Form.** Beide Aktivitäten werden neu abgetastet, und jede wird an der anderen gemessen.

## Der Formwert

Für jeden Punkt der einen Aktivität wird der Abstand zum nächsten Punkt der anderen genommen. Der Mittelwert dieser Abstände ist der durchschnittliche Mindestabstand. Er wird in beide Richtungen bestimmt, und die beiden Ergebnisse werden gemittelt.

Der Wert ist dann eine gerade Linie zwischen zwei Abständen:

| Mittlerer Abstand | Wert |
|---|---|
| {{fact matching.closeMetres}} m oder weniger | 100 % <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} m oder mehr | 0 % <!-- figure: the end of the score's own scale, not a tunable --> |
| dazwischen | im Verhältnis |

Aktivitäten ab {{fact matching.minMatchPercent}} Prozent kommen für dieselbe Gruppe infrage. Unter {{fact matching.partialPercent}} Prozent heißt eine Übereinstimmung teilweise und trägt keine Richtung.

## Richtung

Die Richtung vergleicht zwei Zuordnungen der Endpunkte: Start zu Start und Ziel zu Ziel gegen Start zu Ziel und Ziel zu Start. Ein Paar heißt umgekehrt, nur wenn die zweite Zuordnung um mindestens {{fact matching.reverseMarginMetres}} Meter näher ist. Sonst heißt es gleich. Zwei Schleifen sind immer gleich.

## Gruppen

Aktivitäten kommen über eine Kette in eine Gruppe: Passt A zu B und B zu C, sind alle drei eine Route, ob A allein zu C passt oder nicht. Ein einzelnes loses Glied kann deshalb zwei Gruppen verbinden.
