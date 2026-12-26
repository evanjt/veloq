---
title: Leer una sección
description: Qué significan los tiempos de la página de una sección y por qué algunos se marcan como estimaciones.
sidebar:
  order: 3
translatedFrom: fd27476e682fe477973a2efed1ccaa3277e45433
claims:
  - says: Every pass is timed between two gates, one across the start of the section and one across the end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A pass that stops short of a gate has the missing ground added at its own speed, and a long reach marks the time as estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs#ESTIMATED_FROM_PROJECTED_M
  - says: The section page lists the quickest five efforts in each direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#BEST_EFFORTS
  - says: With six or more efforts the trend compares the median of the latest three with the median of the three before. With three to five it compares the latest with the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#improvement_signal
  - says: The trend on the page reads the efforts in the chosen range and names the month of the oldest one it compared.
    proof: src/features/routes/lib/sectionProgress.ts
  - says: The section's trend on Insights counts only efforts within a number of days of the latest.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A pass that is further from a gate than the matcher's slack has no time and is never ranked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
---

La página de una sección es una lista de todas las veces que la cruzaste, puestas en orden.

## Cómo se toma un tiempo

Veloq traza una línea a través del camino al comienzo de la sección y otra al final. Tu tiempo es lo que tardaste entre las dos. No importa dónde tu dispositivo haya registrado un punto, porque el cruce se calcula entre los dos puntos a cada lado de la línea. <!-- figure: a count of the fixes either side of a crossing, not a constant -->

Si empezaste a grabar unos metros tarde o paraste unos metros antes, Veloq añade el tramo que falta a la velocidad que llevabas en ese extremo. Cuando tuvo que añadir {{fact sections.estimatedFromMetres}} metros o más, el tiempo se marca como **{{label sections.estimated}}** en la lista de vueltas. Menos que eso está dentro del ruido de un cruce, así que el tiempo se queda sin marca.

{{gallery section-lap-list estimated-lap}}

Una actividad que nunca se acercó lo suficiente a una puerta no tiene tiempo. Cuenta como visita, pero no entra en la clasificación.

## Mejores esfuerzos

La página lista los {{fact sections.bestEfforts}} esfuerzos más rápidos de cada sentido. Recorrer una sección en sentido contrario es una lista aparte, porque subir y bajar no son la misma cuesta.

{{walk section-best-efforts}}

## La tendencia

La tendencia dice cómo se comparan los últimos esfuerzos con los anteriores. Con seis esfuerzos o más, compara la mediana de los tres últimos con la mediana de los tres anteriores. Con tres a cinco, compara el último con el primero. Con menos de tres no dice nada, porque dos puntos no son una tendencia. <!-- figure: the sentence counts efforts, not a constant -->

La página lee los esfuerzos del rango que elegiste, y la frase nombra el mes del esfuerzo más antiguo que comparó, como "de vuelta a diciembre de 2025". La tarjeta de la sección en Insights cuenta hacia atrás de la misma manera, pero se detiene {{fact routes.trendReachDays}} días antes del último esfuerzo, así que una sección que recorriste mucho hace años y una vez este mes no se declara más rápida por el peso de esos años.

## Confianza

Cada sección lleva una puntuación de confianza que sale de cuántas otras actividades caen sobre su trazado y de qué tan cerca. Cuantas más actividades sobre el trazado, y más cerca de él, más sube la puntuación.
