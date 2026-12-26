---
title: Constantes
description: Tous les chiffres derrière les itinéraires et les sections, avec le fichier d'où ils sont lus.
sidebar:
  order: 5
translatedFrom: 12abf4e6252e0e204653c61faae7262d6cc8087a
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---

Chaque chiffre ci-dessous est lu dans le code à la construction de ce site, donc il ne peut pas s'écarter de l'appli.

## Appariement des itinéraires

| Quoi | Valeur |
|---|---|
| Distance moyenne qui donne 100 % | {{fact matching.closeMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Distance moyenne qui donne 0 % | {{fact matching.farMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Score minimal pour regrouper deux activités | {{fact matching.minMatchPercent}} % |
| Activité la plus courte qui peut faire partie d'un itinéraire | {{fact matching.minRouteMetres}} m |
| Plus grand écart de longueur dans un itinéraire | {{fact matching.lengthDifferencePercent}} % |
| Distance entre extrémités, et taille d'une boucle | {{fact matching.endpointMetres}} m |

## Détection des sections

| Quoi | Valeur |
|---|---|
| Proximité | {{fact sections.proximityMetres}} m |
| Section la plus courte | {{fact sections.minLengthMetres}} m |
| Passages pour être une section | {{fact sections.minVisits}} |

## Records d'itinéraire

| Quoi | Valeur |
|---|---|
| Bande de distance autour de la médiane d'un itinéraire, vélo et course à pied | {{fact routes.recordBandPercent}} % |
| Bande de distance, tous les autres sports | {{fact routes.recordBandOtherPercent}} % |

## Chronométrer une section

| Quoi | Valeur |
|---|---|
| Projection qui marque un temps comme estimation | {{fact sections.estimatedFromMetres}} m |
| Meilleurs efforts listés par sens | {{fact sections.bestEfforts}} |

## Suivre un itinéraire

| Quoi | Valeur |
|---|---|
| Distance à laquelle une activité rejoint l'itinéraire | {{fact routes.joinMetres}} m |
| Distance à laquelle une activité est hors itinéraire | {{fact routes.offRouteMetres}} m, pendant {{fact routes.offRouteFixes}} positions de suite |
| Distance à laquelle une activité est de retour | {{fact routes.returnMetres}} m |
| Distance le long de l'itinéraire qui décide du sens | {{fact routes.directionMetres}} m |
| Changement de cap qui fait un virage | {{fact routes.turnDegrees}} degrés |
| Distance sur laquelle un virage est cumulé | {{fact routes.turnWindowMetres}} m |
