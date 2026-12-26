---
title: Constantes
description: Cada cifra detrás de las rutas y las secciones, con el archivo del que se lee.
sidebar:
  order: 5
translatedFrom: 12abf4e6252e0e204653c61faae7262d6cc8087a
claims:
  - says: Every figure in the tables is read from the tree when the docs are built, from the files named in the facts file.
    proof: site/src/facts.json
---

Cada cifra de abajo se lee del código cuando se compila este sitio, así que no puede desviarse de la app.

## Emparejar rutas

| Qué | Valor |
|---|---|
| Distancia media que puntúa 100 % | {{fact matching.closeMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Distancia media que puntúa 0 % | {{fact matching.farMetres}} m <!-- figure: the end of the score's own scale, not a tunable --> |
| Puntuación más baja que puede agrupar un par de actividades | {{fact matching.minMatchPercent}} % |
| Actividad más corta que puede estar en una ruta | {{fact matching.minRouteMetres}} m |
| Mayor diferencia de longitud en una ruta | {{fact matching.lengthDifferencePercent}} % |
| Distancia entre extremos, y tamaño de un circuito | {{fact matching.endpointMetres}} m |

## Detectar secciones

| Qué | Valor |
|---|---|
| Proximidad | {{fact sections.proximityMetres}} m |
| Sección más corta | {{fact sections.minLengthMetres}} m |
| Visitas para ser una sección | {{fact sections.minVisits}} |

## Récords de ruta

| Qué | Valor |
|---|---|
| Banda de distancia alrededor de la mediana de una ruta, ciclismo y carrera | {{fact routes.recordBandPercent}} % |
| Banda de distancia, cualquier otro deporte | {{fact routes.recordBandOtherPercent}} % |

## Cronometrar una sección

| Qué | Valor |
|---|---|
| Proyección que marca un tiempo como estimado | {{fact sections.estimatedFromMetres}} m |
| Mejores esfuerzos listados por sentido | {{fact sections.bestEfforts}} |

## Seguir una ruta

| Qué | Valor |
|---|---|
| Distancia a la que una actividad se incorpora | {{fact routes.joinMetres}} m |
| Distancia a la que una actividad está fuera de la ruta | {{fact routes.offRouteMetres}} m, durante {{fact routes.offRouteFixes}} posiciones seguidas |
| Distancia a la que una actividad ha vuelto | {{fact routes.returnMetres}} m |
| Distancia a lo largo de la ruta que decide el sentido | {{fact routes.directionMetres}} m |
| Cambio de rumbo que hace un giro | {{fact routes.turnDegrees}} grados |
| Distancia sobre la que se suma un giro | {{fact routes.turnWindowMetres}} m |
