---
title: Come si abbinano i percorsi
description: Come si decide che due attività sono lo stesso percorso, con distanze e percentuali.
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

Un percorso è un gruppo di attività intere. Una coppia di attività finisce in un gruppo quando tutti i controlli qui sotto vengono superati.

{{diagram ride-becomes-route}}

## I controlli, in ordine

1. **Lunghezza.** Ogni attività è lunga almeno {{fact matching.minRouteMetres}} metri.
2. **Lunghezza simile.** Le due lunghezze differiscono di non più del {{fact matching.lengthDifferencePercent}} percento della più lunga.
3. **Estremi.** Partenza e arrivo di una stanno entro {{fact matching.endpointMetres}} metri da partenza e arrivo dell'altra, in un verso o nell'altro. Un anello, i cui punti di partenza e arrivo stanno entro quella distanza l'uno dall'altro, può iniziare in qualsiasi punto dell'anello, purché ogni partenza stia vicino al tracciato dell'altra attività.
4. **Forma.** Entrambe le attività vengono ricampionate e ognuna viene misurata rispetto all'altra.

## Il punteggio di forma

Per ogni punto di un'attività si prende la distanza dal punto più vicino dell'altra. La media di quelle distanze è la distanza minima media. Si calcola nei due sensi e i due risultati si mediano.

Il punteggio è poi una retta tra due distanze:

| Distanza media | Punteggio |
|---|---|
| {{fact matching.closeMetres}} m o meno | 100% <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} m o più | 0% <!-- figure: the end of the score's own scale, not a tunable --> |
| in mezzo | in proporzione |

Le attività a {{fact matching.minMatchPercent}} percento o più sono candidate per lo stesso gruppo. Sotto il {{fact matching.partialPercent}} percento un abbinamento si dice parziale e non porta con sé un verso.

## Verso

Il verso confronta due accoppiamenti degli estremi: partenza con partenza e arrivo con arrivo, contro partenza con arrivo e arrivo con partenza. Dice che una coppia è inversa solo quando il secondo accoppiamento è più vicino di almeno {{fact matching.reverseMarginMetres}} metri. Altrimenti dice uguale. Due anelli sono sempre uguali.

## Gruppi

Le attività entrano in un gruppo a catena: se A corrisponde a B e B corrisponde a C, tutte e tre sono un unico percorso, che A corrisponda o no a C da sola. Quindi un solo anello debole può unire due gruppi.
