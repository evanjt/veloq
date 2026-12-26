---
title: De quién es el número
description: Cuándo una cifra es de intervals.icu y cuándo la calculó Veloq en tu teléfono, y qué no tienes sin intervals.icu.
sidebar:
  order: 3
translatedFrom: 4a477b00ba9f695121a535293cfe95cf668e8061
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: Veloq counts an activity's time in zones only against the zones and threshold a source gave.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A library with no intervals.icu has its curves worked out by Veloq on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
---

Los números de entrenamiento valen lo que valga su fuente, así que Veloq sigue una sola regla, y explica casi todo lo que ves en la pestaña {{label navigation.fitness}}.

## La regla

La carga, la intensidad, la forma física, la fatiga y la forma vienen de intervals.icu, o se dejan en blanco. Veloq no las calcula en el teléfono. Una actividad que intervals.icu no tiene no lleva carga, y Veloq no muestra ninguna cifra para ella en lugar de un cero.

{{walk tab-fitness}}

| Tu biblioteca | Carga e intensidad | Forma física, fatiga y forma | Tiempo en zonas | Curvas |
| --- | --- | --- | --- | --- |
| Solo intervals.icu | de intervals.icu | de intervals.icu | de intervals.icu | de intervals.icu |
| intervals.icu y otras fuentes | de intervals.icu donde tiene la actividad, ninguna para el resto | de intervals.icu | de intervals.icu donde tiene la actividad, de Veloq para el resto | de intervals.icu, con las mejores marcas de las otras actividades encima |
| Sin intervals.icu | ninguna | ninguna | de Veloq, según las zonas que fijaste tú o una fuente | de Veloq, en el teléfono |

Si intervals.icu tiene una actividad, sus cifras para esa actividad siempre ganan. Veloq nunca las contradice.

Veloq cuenta por su cuenta el tiempo en cada zona solo cuando una fuente dio las zonas y, para la potencia, el FTP. Sin eso, una actividad no muestra tiempos por zona.

## Lo que no tienes sin intervals.icu

Veloq no calcula todo lo que calcula intervals.icu. Si no hay intervals.icu en tu biblioteca, esto falta, y la app lo deja fuera en lugar de adivinar:

- la carga, la intensidad, la potencia normalizada, la eficiencia y el desacople de una actividad
- la forma física, la fatiga, la forma y el ritmo de aumento
- la curva de ritmo ajustado por pendiente, y el canal de pendiente ajustada en una carrera
- el balance de W', el TRIMP, el esfuerzo acumulado, la recuperación de la frecuencia cardiaca y el clima
- todos los modelos de potencia, incluidos la potencia crítica y W′
- una puntuación de sueño de Apple Health o Health Connect, porque ninguno la da
- el dolor muscular, la fatiga, el estrés, el ánimo y la motivación

Nada de esto te impide usar la pestaña. Los totales, el calendario, las curvas, los mejores esfuerzos y el bienestar siguen estando.

## Donde se pone técnico

[Cómo se cuenta el tiempo en zonas](../advanced/how-a-ride-is-scored/) y [Qué cifra gana](../../sources/advanced/which-figure-wins/) dan la aritmética y el orden de las fuentes.
