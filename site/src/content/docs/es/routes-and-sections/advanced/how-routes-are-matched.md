---
title: Cómo se emparejan las rutas
description: Cómo se juzga que un par de actividades son la misma ruta, con las distancias y los porcentajes.
sidebar:
  order: 2
translatedFrom: e3cdf5c1323e4bfb9e164fc202282aca72cc59ba
claims:
  - says: Two routes are compared by the average of each route's mean distance to the other.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: A mean distance at or under the close distance scores 100 percent and at or over the far distance scores 0, with a straight line between.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#amd_to_percentage
  - says: Routes whose lengths differ by more than a factor of two are never compared.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#MIN_LENGTH_RATIO
  - says: A pair below the minimum match percentage is not grouped.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: Both routes must reach the minimum length, differ in length by no more than the allowed share, and have matching endpoints, or be loops.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#geometry_allows_grouping
  - says: Direction is called reverse only when the reversed endpoint pairing is closer by at least 100 metres.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#determine_direction_by_endpoints
  - says: A match under 70 percent is a partial match and carries no direction.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#PARTIAL_MATCH_PERCENTAGE
---

Una ruta es un grupo de actividades completas. Un par de actividades entra en un grupo cuando pasan todas las pruebas de abajo.

{{diagram ride-becomes-route}}

## Las pruebas, en orden

1. **Longitud.** Cada actividad mide al menos {{fact matching.minRouteMetres}} metros.
2. **Longitud parecida.** Las dos longitudes difieren como mucho en un {{fact matching.lengthDifferencePercent}} por ciento de la mayor.
3. **Extremos.** El inicio y el final de una están a menos de {{fact matching.endpointMetres}} metros del inicio y el final de la otra, en un sentido o en el otro. Un circuito, cuyo inicio y final están a esa distancia entre sí, puede empezar en cualquier punto del circuito, siempre que cada inicio quede cerca del trazado de la otra actividad.
4. **Forma.** Las dos actividades se remuestrean y cada una se mide frente a la otra.

## La puntuación de forma

Para cada punto de una actividad, se toma la distancia al punto más cercano de la otra. La media de esas distancias es la distancia mínima media. Se calcula en los dos sentidos y se promedian los dos resultados.

La puntuación es entonces una línea recta entre dos distancias:

| Distancia media | Puntuación |
|---|---|
| {{fact matching.closeMetres}} m o menos | 100 % <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} m o más | 0 % <!-- figure: the end of the score's own scale, not a tunable --> |
| entre medias | en proporción |

Las actividades con un {{fact matching.minMatchPercent}} por ciento o más son candidatas al mismo grupo. Por debajo del {{fact matching.partialPercent}} por ciento una coincidencia se llama parcial y no lleva sentido.

## Sentido

El sentido compara dos emparejamientos de extremos: inicio con inicio y final con final, frente a inicio con final y final con inicio. Llama inverso a un par solo cuando el segundo emparejamiento está más cerca por al menos {{fact matching.reverseMarginMetres}} metros. Si no, dice mismo. Dos circuitos son siempre el mismo.

## Grupos

Las actividades se unen a un grupo en cadena: si A coincide con B y B coincide con C, las tres son una misma ruta, coincida o no A con C por sí sola. Un solo enlace flojo puede así unir dos grupos.
