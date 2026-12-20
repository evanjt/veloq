---
title: Following a route
description: How the phone knows where you are on a saved route, and what it means by on, off and back.
sidebar:
  order: 5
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

Pick a saved route and ride it. The phone answers four questions for every position it gets: how far along you are, how far is left, how far off the line you are, and which way you are riding it.

## On the route

You **join** the route at your first position within {{fact routes.joinMetres}} metres of it. Before that you are just riding to the start.

{{gallery followed-route on-route}}

## Off the route

You are **off** once {{fact routes.offRouteFixes}} positions in a row are more than {{fact routes.offRouteMetres}} metres from the line. One stray position does not count, since GPS wanders.

{{gallery followed-route off-route}}

You are **back on** when you are within {{fact routes.returnMetres}} metres again.

{{gallery followed-route back-on-route}}

## Which way

After {{fact routes.directionMetres}} metres along the route, Veloq decides whether you are riding it the way it was saved or the other way round.

## Turns

A turn is a change of heading of {{fact routes.turnDegrees}} degrees or more, added up over at most {{fact routes.turnWindowMetres}} metres of route. A hairpin is one turn, not two. Turns are counted on a simplified line, because the raw track wiggles and would report far more turns than a rider would.
