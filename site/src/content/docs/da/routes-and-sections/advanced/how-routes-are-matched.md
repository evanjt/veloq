---
title: Hvordan ruter matches
description: Hvordan et par aktiviteter vurderes til at være den samme rute, med afstandene og procenterne.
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

En rute er en gruppe af hele aktiviteter. Et par aktiviteter lægges i en gruppe, når hver prøve nedenfor bestås.

{{diagram ride-becomes-route}}

## Prøverne, i rækkefølge

1. **Længde.** Hver aktivitet er mindst {{fact matching.minRouteMetres}} meter lang.
2. **Ens længde.** De to længder afviger højst {{fact matching.lengthDifferencePercent}} procent af den længste.
3. **Endepunkter.** Starten og slutningen af den ene ligger inden for {{fact matching.endpointMetres}} meter fra starten og slutningen af den anden, begge veje rundt. En rundtur, hvis start og slutning ligger inden for den afstand af hinanden, må starte hvor som helst på rundturen, så længe hver start ligger tæt på den anden aktivitets vej.
4. **Form.** Begge aktiviteter genudtages, og hver måles mod den anden.

## Formscoren

For hvert punkt i den ene aktivitet tages afstanden til det nærmeste punkt i den anden. Gennemsnittet af de afstande er den gennemsnitlige mindsteafstand. Den tages begge veje, og de to resultater gennemsnittes.

Scoren er så en ret linje mellem to afstande:

| Gennemsnitlig afstand | Score |
|---|---|
| {{fact matching.closeMetres}} m eller mindre | 100 % <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} m eller mere | 0 % <!-- figure: the end of the score's own scale, not a tunable --> |
| imellem | i forhold |

Aktiviteter på eller over {{fact matching.minMatchPercent}} procent er kandidater til den samme gruppe. Under {{fact matching.partialPercent}} procent kaldes et match delvist og har ingen retning.

## Retning

Retning sammenligner to parringer af endepunkter: start til start og slut til slut, mod start til slut og slut til start. Den kalder først et par omvendt, når den anden parring er tættere med mindst {{fact matching.reverseMarginMetres}} meter. Ellers siger den samme. To rundture er altid samme.

## Grupper

Aktiviteter kommer med i en gruppe som en kæde: hvis A matcher B og B matcher C, er alle tre én rute, uanset om A matcher C alene. Ét løst led kan derfor forbinde to grupper.
