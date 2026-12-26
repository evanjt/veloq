---
title: Rutas y secciones
description: Cómo encuentra Veloq los caminos que recorres una y otra vez, y qué hace con ellos.
sidebar:
  order: 1
translatedFrom: ff3547f94807a8dbf2445dd309441f3c779304f2
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

Recorres los mismos caminos. Veloq se da cuenta.

Una **ruta** es una salida completa que has hecho más de una vez, como la vuelta del domingo. Una **sección** es un tramo de camino dentro de tus salidas que cruzas una y otra vez, como la cuesta a la salida del pueblo. Las rutas responden a "¿cómo me fue en esta actividad en comparación?". Las secciones responden a "¿cómo subí esa cuesta, cada vez?".

Ambas se calculan en tu teléfono, a partir de recorridos que ya tienes. No se envía nada a ninguna parte para encontrarlas.

## Empieza aquí

- [En cinco minutos](in-five-minutes/): qué vas a ver y qué tocar.
- [Leer una sección](reading-a-section/): los tiempos, el récord, la tendencia.
- [Arreglar una sección](fixing-a-section/): renombrar, recortar, fusionar, desactivar.
- [Seguir una ruta](following-a-route/): recorrer una ruta guardada con el teléfono llevando la cuenta.

## El detalle

Para cuando quieras el método y los números.

- [Cómo se encuentran las secciones](advanced/how-sections-are-found/)
- [Cómo se emparejan las rutas](advanced/how-routes-are-matched/)
- [Cuándo un tiempo es un récord](advanced/when-a-time-is-a-record/)
- [Ajustes finos](advanced/tuning/)
- [Constantes](advanced/constants/)
