---
title: Einer Route folgen
description: Woher das Telefon weiß, wo du auf einer gespeicherten Route bist, und was es mit auf, abseits und zurück meint.
sidebar:
  order: 6
translatedFrom: 17acafc4fe1dcc49028f2a605589594ba8db77a3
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

Wähle eine gespeicherte Route und fahre sie. Das Telefon beantwortet für jede Position, die es bekommt, vier Fragen: wie weit du bist, wie weit es noch ist, wie weit du von der Linie entfernt bist und in welche Richtung du sie fährst.

## Auf der Route

Du **steigst ein**, sobald du dich zum ersten Mal innerhalb von {{fact routes.joinMetres}} Metern der Route befindest. Davor fährst du nur zum Start.

{{gallery followed-route on-route}}

## Abseits der Route

Du bist **abseits**, sobald {{fact routes.offRouteFixes}} Positionen hintereinander mehr als {{fact routes.offRouteMetres}} Meter von der Linie entfernt sind. Eine einzelne verirrte Position zählt nicht, denn GPS wandert.

{{gallery followed-route off-route}}

Du bist **wieder auf der Route**, wenn du erneut innerhalb von {{fact routes.returnMetres}} Metern bist.

{{gallery followed-route back-on-route}}

## Welche Richtung

Nach {{fact routes.directionMetres}} Metern entlang der Route entscheidet Veloq, ob du sie so fährst, wie sie gespeichert wurde, oder andersherum.

## Abbiegungen

Eine Abbiegung ist eine Richtungsänderung von {{fact routes.turnDegrees}} Grad oder mehr, aufsummiert über höchstens {{fact routes.turnWindowMetres}} Meter Route. Eine Haarnadelkurve ist eine Abbiegung, nicht zwei. Abbiegungen werden auf einer vereinfachten Linie gezählt, denn die Rohspur zappelt und würde weit mehr Abbiegungen melden, als ein Fahrer zählen würde.
