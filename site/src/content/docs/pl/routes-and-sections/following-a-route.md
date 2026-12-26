---
title: "Podążanie za trasą"
description: "Skąd telefon wie, gdzie jesteś na zapisanej trasie, i co znaczy na trasie, poza nią i z powrotem."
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

Wybierz zapisaną trasę i ją przejedź. Telefon odpowiada na cztery pytania dla każdej pozycji, którą dostaje: jak daleko jesteś, ile zostało, jak daleko jesteś od linii i w którą stronę nią jedziesz.

## Na trasie

**Dołączasz** do trasy w pierwszej pozycji w odległości {{fact routes.joinMetres}} metrów od niej. Wcześniej po prostu dojeżdżasz do startu.

{{gallery followed-route on-route}}

## Poza trasą

Jesteś **poza** nią, gdy {{fact routes.offRouteFixes}} pozycje z rzędu są dalej niż {{fact routes.offRouteMetres}} metrów od linii. Jedna zbłąkana pozycja się nie liczy, bo GPS się błąka.

{{gallery followed-route off-route}}

Jesteś **z powrotem na trasie**, gdy znów jesteś w odległości {{fact routes.returnMetres}} metrów.

{{gallery followed-route back-on-route}}

## W którą stronę

Po {{fact routes.directionMetres}} metrach trasy Veloq rozstrzyga, czy jedziesz nią tak, jak została zapisana, czy w drugą stronę.

## Zakręty

Zakręt to zmiana kierunku o {{fact routes.turnDegrees}} stopni lub więcej, zsumowana na najwyżej {{fact routes.turnWindowMetres}} metrach trasy. Agrafka to jeden zakręt, nie dwa. Zakręty są liczone na uproszczonej linii, bo surowy ślad się wije i zgłosiłby znacznie więcej zakrętów, niż zauważyłby kolarz.
