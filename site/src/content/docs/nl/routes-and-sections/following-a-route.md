---
title: Een route volgen
description: Hoe de telefoon weet waar je op een opgeslagen route bent, en wat hij bedoelt met erop, eraf en terug.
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

Kies een opgeslagen route en rijd hem. De telefoon beantwoordt voor elke positie die hij krijgt vier vragen: hoe ver je bent, hoe ver er nog is, hoe ver je van de lijn af zit en welke kant je hem op rijdt.

## Op de route

Je **sluit aan** op de route bij je eerste positie binnen {{fact routes.joinMetres}} meter ervan. Daarvoor rijd je gewoon naar de start.

{{gallery followed-route on-route}}

## Van de route af

Je bent **eraf** zodra {{fact routes.offRouteFixes}} posities achter elkaar meer dan {{fact routes.offRouteMetres}} meter van de lijn liggen. Eén dwaalpositie telt niet, want gps zwalkt.

{{gallery followed-route off-route}}

Je bent **terug op** de route als je weer binnen {{fact routes.returnMetres}} meter zit.

{{gallery followed-route back-on-route}}

## Welke kant

Na {{fact routes.directionMetres}} meter langs de route besluit Veloq of je hem rijdt zoals hij is opgeslagen of andersom.

## Bochten

Een bocht is een koersverandering van {{fact routes.turnDegrees}} graden of meer, opgeteld over hooguit {{fact routes.turnWindowMetres}} meter route. Een haarspeldbocht is één bocht, niet twee. Bochten worden geteld op een vereenvoudigde lijn, omdat de ruwe track kronkelt en veel meer bochten zou melden dan een rijder zou tellen.
