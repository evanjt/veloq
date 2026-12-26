---
title: Seguindo uma rota
description: Como o celular sabe onde você está numa rota salva, e o que ele quer dizer com na rota, fora e de volta.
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

Escolha uma rota salva e pedale. Para cada posição que recebe, o celular responde quatro perguntas: quanto você já andou, quanto falta, a que distância da linha você está e em que sentido você a percorre.

## Na rota

Você **entra** na rota na sua primeira posição a até {{fact routes.joinMetres}} metros dela. Antes disso você está só indo até o início.

{{gallery followed-route on-route}}

## Fora da rota

Você está **fora** quando {{fact routes.offRouteFixes}} posições seguidas ficam a mais de {{fact routes.offRouteMetres}} metros da linha. Uma posição perdida não conta, porque o GPS oscila.

{{gallery followed-route off-route}}

Você está **de volta** quando fica a até {{fact routes.returnMetres}} metros da linha de novo.

{{gallery followed-route back-on-route}}

## Em que sentido

Depois de {{fact routes.directionMetres}} metros ao longo da rota, o Veloq decide se você a percorre como foi salva ou no sentido contrário.

## Curvas

Uma curva é uma mudança de direção de {{fact routes.turnDegrees}} graus ou mais, somada ao longo de no máximo {{fact routes.turnWindowMetres}} metros de rota. Um cotovelo fechado é uma curva, não duas. As curvas são contadas numa linha simplificada, porque o trajeto bruto serpenteia e acusaria muito mais curvas do que um ciclista contaria.
