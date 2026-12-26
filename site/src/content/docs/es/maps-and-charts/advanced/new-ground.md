---
title: Terreno nuevo
description: Qué cuenta la cifra de terreno nuevo de una actividad, por qué son teselas y no distancia, y cuándo cambia.
sidebar:
  order: 6
translatedFrom: 1c8b38f485699629da8f6ab396140be3a2113abc
claims:
  - says: An activity's ground is the set of map tiles at one fixed zoom that its track touches, including the tiles a segment crosses.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: New ground is the share of those tiles that no earlier activity touched, with activities taken in the order they started.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Covered
  - says: An activity with a stored track that cannot be read, or holds no valid point, has no fraction and adds nothing to the ground later activities are compared against.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Novelty
  - says: The figures are rewritten whole, since an activity's value depends on every activity before it, and removing an activity clears and recomputes them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: The activity's stats card shows the share, the tiles touched and the tiles not touched before, with the share rounded down to a whole number.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Una actividad puede decir cuánto de su terreno era nuevo: la parte de por donde fuiste que ninguna actividad anterior había recorrido.

{{diagram new-ground-measured}}

## Teselas, no carreteras

El terreno no se mide en metros de carretera nueva. El mapa se corta en una cuadrícula fija de teselas con zoom {{fact maps.newGroundZoom}}, y el terreno de una actividad es el conjunto de teselas que toca su trazado, incluidas las que la línea solo cruza. El terreno nuevo es la parte de esas teselas que ninguna actividad anterior tocó.

La app lo dice junto a la cifra: "{{label activity.explanations.newGround}}"

Como la cuadrícula es fija, el lugar donde cae el límite de una tesela decide si dos carreteras cercanas comparten tesela. Dos calles paralelas pueden caer en una tesela, y entonces la segunda no cuenta como nueva. Una calle puede cabalgar un límite y tocar dos. La cifra mide cobertura frente a la cuadrícula, que es lo que dice ser.

## El orden importa

Las actividades se toman en el orden en que empezaron. La primera actividad es totalmente nueva, y cada actividad posterior se mide frente a todo lo anterior. Así que la cifra de una actividad depende de toda tu biblioteca anterior, no de la actividad sola, y las cifras se vuelven a calcular, en conjunto, cada vez que cambia la biblioteca.

Quitar una actividad las borra y empieza de nuevo, porque el terreno que solo cubría esa actividad es nuevo para las que vienen después.

## Qué muestra la tarjeta

Las estadísticas de la actividad muestran **{{label activity.stats.newGround}}** como porcentaje, redondeado hacia abajo, con **{{label activity.stats.newGroundTiles}}** y **{{label activity.stats.newGroundNewTiles}}** debajo.

{{walk activity-new-ground}}

Una actividad sin trazado guardado no tiene cifra. Tampoco la tiene una cuyo trazado no se puede leer o no contiene ningún punto válido, y no añade nada al terreno con el que se comparan las actividades posteriores.
