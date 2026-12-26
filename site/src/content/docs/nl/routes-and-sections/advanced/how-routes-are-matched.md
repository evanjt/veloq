---
title: Hoe routes worden gematcht
description: Hoe een paar activiteiten als dezelfde route wordt beoordeeld, met de afstanden en percentages.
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

Een route is een groep hele activiteiten. Een paar activiteiten komt in een groep als elke test hieronder slaagt.

{{diagram ride-becomes-route}}

## De tests, op volgorde

1. **Lengte.** Elke activiteit is minstens {{fact matching.minRouteMetres}} meter lang.
2. **Vergelijkbare lengte.** De twee lengtes verschillen niet meer dan {{fact matching.lengthDifferencePercent}} procent van de langste.
3. **Eindpunten.** Start en eind van de ene liggen binnen {{fact matching.endpointMetres}} meter van start en eind van de andere, in beide richtingen. Een lus, waarvan start en eind binnen die afstand van elkaar liggen, mag overal op de lus beginnen, zolang elke start dicht bij het pad van de andere activiteit ligt.
4. **Vorm.** Beide activiteiten worden opnieuw bemonsterd en elk wordt langs de ander gemeten.

## De vormscore

Neem voor elk punt van de ene activiteit de afstand tot het dichtstbijzijnde punt van de andere. Het gemiddelde van die afstanden is de gemiddelde minimale afstand. Die wordt in beide richtingen genomen en de twee uitkomsten worden gemiddeld.

De score is dan een rechte lijn tussen twee afstanden:

| Gemiddelde afstand | Score |
|---|---|
| {{fact matching.closeMetres}} m of minder | 100% <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} m of meer | 0% <!-- figure: the end of the score's own scale, not a tunable --> |
| ertussen | naar verhouding |

Activiteiten met {{fact matching.minMatchPercent}} procent of meer zijn kandidaat voor dezelfde groep. Onder {{fact matching.partialPercent}} procent heet een match gedeeltelijk en heeft hij geen richting.

## Richting

Richting vergelijkt twee koppelingen van eindpunten: start met start en eind met eind, tegenover start met eind en eind met start. Een paar heet omgekeerd alleen als de tweede koppeling minstens {{fact matching.reverseMarginMetres}} meter dichterbij is. Anders zegt hij hetzelfde. Twee lussen zijn altijd hetzelfde.

## Groepen

Activiteiten komen via een ketting in een groep: als A bij B past en B bij C, zijn alle drie één route, ook als A niet zelf bij C past. Eén losse schakel kan dus twee groepen verbinden.
