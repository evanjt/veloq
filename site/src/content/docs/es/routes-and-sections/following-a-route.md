---
title: Seguir una ruta
description: Cómo sabe el teléfono dónde estás en una ruta guardada, y qué significan estar en ella, fuera de ella y de vuelta.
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

Elige una ruta guardada y recórrela. El teléfono responde cuatro preguntas con cada posición que recibe: cuánto llevas, cuánto falta, a qué distancia estás de la línea y en qué sentido la recorres.

## En la ruta

Te **unes** a la ruta en tu primera posición a menos de {{fact routes.joinMetres}} metros de ella. Antes de eso solo vas camino al inicio.

{{gallery followed-route on-route}}

## Fuera de la ruta

Estás **fuera** cuando {{fact routes.offRouteFixes}} posiciones seguidas están a más de {{fact routes.offRouteMetres}} metros de la línea. Una posición suelta no cuenta, porque el GPS se desvía.

{{gallery followed-route off-route}}

Estás **de vuelta** cuando otra vez estás a menos de {{fact routes.returnMetres}} metros.

{{gallery followed-route back-on-route}}

## En qué sentido

Tras {{fact routes.directionMetres}} metros por la ruta, Veloq decide si la recorres como se guardó o al revés.

## Giros

Un giro es un cambio de rumbo de {{fact routes.turnDegrees}} grados o más, sumado a lo largo de como máximo {{fact routes.turnWindowMetres}} metros de ruta. Una horquilla es un giro, no dos. Los giros se cuentan sobre una línea simplificada, porque el recorrido en bruto zigzaguea y daría muchos más giros de los que notaría quien lo recorre.
