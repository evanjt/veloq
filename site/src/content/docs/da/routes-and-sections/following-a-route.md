---
title: At følge en rute
description: Hvordan telefonen ved, hvor du er på en gemt rute, og hvad den mener med på, af og tilbage.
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

Vælg en gemt rute og kør den. Telefonen svarer på fire spørgsmål for hver position, den får: hvor langt du er kommet, hvor langt der er tilbage, hvor langt du er fra linjen, og hvilken vej du kører den.

## På ruten

Du **kommer på** ruten ved din første position inden for {{fact routes.joinMetres}} meter fra den. Før det kører du bare hen til starten.

{{gallery followed-route on-route}}

## Af ruten

Du er **af** ruten, når {{fact routes.offRouteFixes}} positioner i træk ligger mere end {{fact routes.offRouteMetres}} meter fra linjen. Én vildfaren position tæller ikke, for GPS'en driver.

{{gallery followed-route off-route}}

Du er **tilbage på** ruten, når du igen er inden for {{fact routes.returnMetres}} meter.

{{gallery followed-route back-on-route}}

## Hvilken vej

Efter {{fact routes.directionMetres}} meter langs ruten afgør Veloq, om du kører den i samme retning, som den blev gemt i, eller den modsatte vej.

## Sving

Et sving er en retningsændring på {{fact routes.turnDegrees}} grader eller mere, lagt sammen over højst {{fact routes.turnWindowMetres}} meter rute. Et hårnålesving er ét sving, ikke to. Sving tælles på en forenklet linje, for det rå spor sitrer og ville melde langt flere sving, end en rytter ville gøre.
