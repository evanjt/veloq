---
title: Cuándo un tiempo es un récord
description: Por qué una actividad logró o no un récord personal en una ruta o una sección.
sidebar:
  order: 3
translatedFrom: d9c66e8151b6110d092fb4420a7d8701951bdd8c
claims:
  - says: Passes are ranked within their direction, with 1 for the quickest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass counts when it is inside the route's distance band and its time is positive and finite.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#counts
  - says: Equal times rank the older pass first, since it set the mark first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass has a time only when it reaches both gates within the matcher's slack.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A route's record counts an attempt only when its distance is within the sport's band of the median distance of the route's attempts in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#counted_for_route_record
  - says: A route's record needs at least three counted outings in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: The band is 5% for cycling and running and 10% for every other sport.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#route_distance_band
  - says: The stored counts and times are recounted when the pass rule changes between versions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/pass_rule.rs#PASS_RULE_VERSION
---

Recorriste una ruta o una sección más rápido que antes y no recibió un récord, o una actividad que esperabas más lenta sí lo recibió. Esta página dice qué tiempos cuentan y por qué.

{{diagram effort-counts-for-record}}

Un récord es tu esfuerzo contado más rápido en un sentido, para un deporte. Una actividad en el otro sentido, o en otro deporte, se clasifica por separado.

Una pasada fuera de la banda de distancia no se clasifica. La tabla de vueltas la marca "Outside the distance band", y sigue en la lista.

Una pasada cuyo tiempo se proyectó sobre terreno que la grabación no cubrió se dibuja, pero solo se clasifica cuando ninguna pasada de su sentido se cronometró sobre el terreno. Si no, queda fuera del orden, para que nunca ocupe un puesto por encima de la pasada que tiene el récord.

{{walk section-laps-outside-band}}

## En una sección

Cuenta cada pasada cronometrada. Una pasada se cronometra cuando llegas a la puerta de cada extremo de la sección, una al cruzar su línea al inicio y otra al final. Una pasada que nunca llega a las dos puertas no tiene tiempo, así que se dibuja pero no se clasifica. [Leer una sección](../../reading-a-section/) muestra cómo se trata una pasada que se queda corta.

Una sección no tiene límite de distancia, porque sus dos puertas fijan el terreno que se cronometra.

## En una ruta

Una ruta se cronometra sobre una actividad entera, así que una actividad que cortara una esquina batiría el récord recorriendo menos terreno. Para evitarlo, un intento cuenta para el récord de una ruta solo cuando su distancia es parecida a la distancia habitual de la ruta.

La distancia habitual es la mediana de las distancias de los intentos de la ruta en ese deporte y sentido. La banda a su alrededor es del {{fact routes.recordBandPercent}} % para ciclismo y carrera, y del {{fact routes.recordBandOtherPercent}} % para cualquier otro deporte. El borde cuenta como dentro.

Por ejemplo, un circuito cuyos intentos tienen una mediana de 40 km, recorrido en bici, tiene una banda de 38 a 42 km. <!-- figure: a worked example at the current band; the band itself is the fact above -->

| Intento | Distancia | Cuenta |
|---|---|---|
| Acortado | 38,5 km | No, fuera de la banda, así que se dibuja pero nunca se lleva el récord <!-- figure: an attempt in the worked example --> |
| Recorrido como siempre | 40,2 km | Sí <!-- figure: an attempt in the worked example --> |
| Con un pequeño desvío | 41 km | Sí <!-- figure: an attempt in the worked example --> |
| Dando un gran rodeo | 43 km | No <!-- figure: an attempt in the worked example --> |

Un intento fuera de la banda sigue en tu lista, con su propio tiempo. No puede ser tu récord.

Una ruta también necesita al menos tres salidas contadas en ese deporte y sentido antes de que alguna sea un récord. La más rápida de dos todavía no lo es. Las copias de la misma salida cuentan una vez. La página de la ruta, el feed, la notificación e Insights usan todos esta regla. Una sección no tiene ese mínimo.

## Empates y dos vueltas

Dos esfuerzos con el mismo tiempo clasifican primero al más antiguo, porque fue el primero en fijar la marca. Dos vueltas de una misma salida se clasifican en el orden en que se recorrieron.

## Cuando cambia la regla

Cuando una versión cambia lo que cuenta como pasada, la app recuenta todas las secciones en la siguiente apertura y muestra los recuentos antiguos hasta que están listos los nuevos.
