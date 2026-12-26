---
title: Comment les itinéraires sont appariés
description: Comment deux activités sont jugées être le même itinéraire, avec les distances et les pourcentages.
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

Un itinéraire est un groupe d'activités entières. Deux activités entrent dans un même groupe quand tous les tests ci-dessous passent.

{{diagram ride-becomes-route}}

## Les tests, dans l'ordre

1. **Longueur.** Chaque activité fait au moins {{fact matching.minRouteMetres}} mètres.
2. **Longueur proche.** Les deux longueurs diffèrent d'au plus {{fact matching.lengthDifferencePercent}} pour cent de la plus longue.
3. **Extrémités.** Le départ et l'arrivée de l'une sont à moins de {{fact matching.endpointMetres}} mètres du départ et de l'arrivée de l'autre, dans un sens comme dans l'autre. Une boucle, dont le départ et l'arrivée sont à cette distance l'un de l'autre, peut commencer n'importe où sur la boucle, tant que chaque départ se trouve près du tracé de l'autre activité.
4. **Forme.** Les deux activités sont rééchantillonnées et chacune est mesurée par rapport à l'autre.

## Le score de forme

Pour chaque point d'une activité, on prend la distance au point le plus proche de l'autre. La moyenne de ces distances est la distance minimale moyenne. Elle est calculée dans les deux sens, puis les deux résultats sont moyennés.

Le score est ensuite une droite entre deux distances :

| Distance moyenne | Score |
|---|---|
| {{fact matching.closeMetres}} m ou moins | 100 % <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} m ou plus | 0 % <!-- figure: the end of the score's own scale, not a tunable --> |
| entre les deux | proportionnel |

Les activités à {{fact matching.minMatchPercent}} pour cent ou plus sont candidates au même groupe. Sous {{fact matching.partialPercent}} pour cent, la correspondance est dite partielle et ne porte aucun sens de parcours.

## Sens

Le sens compare deux appariements d'extrémités : départ avec départ et arrivée avec arrivée, contre départ avec arrivée et arrivée avec départ. Une paire est dite inverse seulement quand le second appariement est plus proche d'au moins {{fact matching.reverseMarginMetres}} mètres. Sinon, c'est le même sens. Deux boucles ont toujours le même sens.

## Groupes

Les activités rejoignent un groupe par chaîne : si A correspond à B et B à C, les trois forment un seul itinéraire, que A corresponde à C seule ou non. Un seul maillon lâche peut donc relier deux groupes.
