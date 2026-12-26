---
title: Seguire un percorso
description: Come fa il telefono a sapere dove sei su un percorso salvato, e cosa intende per dentro, fuori e di nuovo dentro.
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

Scegli un percorso salvato e pedalaci sopra. Per ogni posizione che riceve, il telefono risponde a quattro domande: a che punto sei, quanto manca, quanto sei lontano dalla linea e in quale direzione lo stai percorrendo.

## Sul percorso

Entri nel percorso alla tua prima posizione entro {{fact routes.joinMetres}} metri da esso. Prima di allora stai solo andando verso la partenza.

{{gallery followed-route on-route}}

## Fuori dal percorso

Sei **fuori** quando {{fact routes.offRouteFixes}} posizioni di fila sono a più di {{fact routes.offRouteMetres}} metri dalla linea. Una posizione sbandata non conta, perché il GPS ogni tanto vaga.

{{gallery followed-route off-route}}

Sei **di nuovo dentro** quando torni entro {{fact routes.returnMetres}} metri.

{{gallery followed-route back-on-route}}

## In che verso

Dopo {{fact routes.directionMetres}} metri lungo il percorso, Veloq decide se lo stai facendo nel verso in cui è stato salvato o al contrario.

## Svolte

Una svolta è un cambio di direzione di {{fact routes.turnDegrees}} gradi o più, sommato su al massimo {{fact routes.turnWindowMetres}} metri di percorso. Un tornante è una svolta, non due. Le svolte si contano su una linea semplificata, perché la traccia grezza zigzaga e segnalerebbe molte più svolte di quante ne vedrebbe un ciclista.
