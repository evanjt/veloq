---
title: Fitness, fatiga y forma
description: De dónde salen el fitness, la fatiga, la forma y el ritmo de subida, qué les suma una actividad y cómo se lee la forma.
sidebar:
  order: 2
translatedFrom: cf86dde65d743c6aac9dc800eebb7487518f8198
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: What one activity adds to fitness and fatigue is its load times one minus the exponential of minus one over the days, and a strength session adds nothing to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_load_impact
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, or that as a share of rounded fitness, and has no figure when fitness rounds to nothing.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#form_in_unit
  - says: The same four edges place absolute form and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
---

El fitness, la fatiga y la forma son de intervals.icu. Los calcula a partir de la carga de cada día que tiene, y Veloq muestra cada día tal como lo sirvió intervals.icu. Veloq no calcula ninguno en el teléfono, así que una actividad que intervals.icu no tiene no suma nada, y una biblioteca sin intervals.icu no tiene fitness, fatiga ni forma en absoluto.

## Dos medias móviles

Tanto el fitness como la fatiga son una media de la carga diaria que da a los días recientes más peso que a los antiguos. Cada día, la media se mueve hacia la carga de ese día en una fracción de la diferencia:

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

El fitness usa una racha larga de días, así que se mueve despacio. La fatiga usa una racha corta, así que se mueve rápido. Los días son los que tiene intervals.icu para cada fecha, y {{label thresholds.title}} los muestra. Sin ninguno, valen los de por defecto: {{fact fitness.defaultDays.fitness}} días para el fitness y {{fact fitness.defaultDays.fatigue}} para la fatiga. Los días no se fijan en Veloq.

La página de una actividad muestra lo que sumó esa actividad: su carga por el peso de arriba, para el fitness y para la fatiga en su fecha. Una sesión de fuerza suma a la fatiga y nada al fitness. Una actividad sin carga de intervals.icu no muestra ninguna parte.

El **ritmo de subida** es cuánto cambió el fitness en la última semana, tal como lo da intervals.icu para ese día.

{{walk fitness-chart}}

## Forma

La forma es el fitness menos la fatiga, cada uno redondeado antes, así que las tres cifras de un día siempre cuadran. En porcentaje, es esa diferencia como fracción del fitness redondeado. Un día cuyo fitness se redondea a nada no tiene porcentaje.

| Forma                                                          | Zona                           |
| -------------------------------------------------------------- | ------------------------------ |
| Por debajo de {{fact form.edges.highRisk}}                     | {{label formZones.highRisk}}   |
| De {{fact form.edges.highRisk}} hasta {{fact form.edges.optimal}} | {{label formZones.optimal}}    |
| De {{fact form.edges.optimal}} hasta {{fact form.edges.greyZone}} | {{label formZones.greyZone}}   |
| De {{fact form.edges.greyZone}} hasta {{fact form.edges.fresh}}   | {{label formZones.fresh}}      |
| {{fact form.edges.fresh}} y más                                | {{label formZones.transition}} |

Los mismos límites valen tanto si la forma se lee como número como si se lee como porcentaje. La opción **{{label settings.formDisplay}}** de los ajustes de {{label settings.display}} elige cuál: **{{label settings.formDisplayAuto}}** sigue tu perfil de intervals.icu, y se lee como número cuando no hay ninguno.

## De quién son las cargas

Las cargas detrás de cada día son de intervals.icu. Una actividad que no tiene (un archivo, una actividad de Garmin, una grabación del teléfono) no tiene carga, y el gráfico es el mismo con ella o sin ella. [De quién es el número](../../whose-number-it-is/) explica lo que una biblioteca sin intervals.icu sigue mostrando.

Cuando dos fuentes informan del mismo día, [Qué cifra gana](../../../sources/advanced/which-figure-wins/) dice cuál muestra el día.
