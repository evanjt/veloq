---
title: Suivre un itinéraire
description: Comment le téléphone sait où tu es sur un itinéraire enregistré, et ce qu'il entend par sur l'itinéraire, hors itinéraire et de retour.
sidebar:
  order: 5
translatedFrom: 37890105e98add70172cf68bbc04a079235bebfe
claims:
  - says: Each fix is matched against a window of the route around the last match, so a route that crosses itself is followed along and not across.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes/follower.rs
  - says: An activity joins the route at its first fix within the join distance, and is off it after a run of fixes beyond the off-route distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes/follower.rs#OFF_ROUTE_FIXES
  - says: The direction is decided once the activity has covered the direction distance along the route.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes/follower.rs#DIRECTION_M
  - says: A turn is a heading change over the turn angle, added up across the turn window, measured on the simplified line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes/follower.rs#TURN_MIN_ANGLE_DEG
---

Choisis un itinéraire enregistré et parcours-le. Le téléphone répond à quatre questions pour chaque position reçue : où tu en es, combien il reste, à quelle distance de la ligne tu te trouves, et dans quel sens tu le parcours.

## Sur l'itinéraire

Tu **rejoins** l'itinéraire à ta première position à moins de {{fact routes.joinMetres}} mètres de lui. Avant cela, tu roules simplement vers le départ.

{{gallery followed-route on-route}}

## Hors itinéraire

Tu es **hors itinéraire** dès que {{fact routes.offRouteFixes}} positions de suite sont à plus de {{fact routes.offRouteMetres}} mètres de la ligne. Une position isolée ne compte pas, car le GPS vagabonde.

{{gallery followed-route off-route}}

Tu es **de retour** quand tu repasses à moins de {{fact routes.returnMetres}} mètres.

{{gallery followed-route back-on-route}}

## Dans quel sens

Après {{fact routes.directionMetres}} mètres le long de l'itinéraire, Veloq décide si tu le parcours dans le sens où il a été enregistré ou dans l'autre.

## Virages

Un virage est un changement de cap de {{fact routes.turnDegrees}} degrés ou plus, additionné sur au plus {{fact routes.turnWindowMetres}} mètres d'itinéraire. Une épingle compte pour un virage, pas deux. Les virages sont comptés sur une ligne simplifiée, parce que la trace brute zigzague et en signalerait bien plus qu'un cycliste n'en verrait.
