---
title: Las páginas de análisis
description: Qué calculan en un ordenador Volumen, Curvas, Zonas, Periodos y Explorar, y los límites y reglas detrás de cada cifra.
sidebar:
  order: 1
translatedFrom: 5bfd95b778851f01aa1c52a9bc0b9dd51dd30d2c
claims:
  - says: The Analysis group lists Fitness, Volume, Curves, Zones, Periods, Explore and Insights.
    proof: web/connect/pages.ts#NAV
  - says: Volume groups by week, month or year, measures time, distance, climb, load or the count of activities, and draws totals or a running total through the year.
    proof: web/connect/volume.ts#MEASURES
  - says: A power curve is read for cycling, a pace curve for running and swimming, and a heart rate curve for cycling and running.
    proof: web/connect/curves.ts#KIND_SPORTS
  - says: Grade-adjusted pace is offered for a running pace curve.
    proof: web/connect/curves.ts
  - says: Power zones are set for cycling only, and the other sports are read by heart rate.
    proof: web/connect/zones.ts#hasPowerZones
  - says: Zones groups time by week or month and shows it as time or as a share.
    proof: web/connect/zones.ts#zonesChoices
  - says: Explore draws any of thirteen figures against another, or a figure against the date.
    proof: web/connect/explore.ts#FIGURES
  - says: Explore fits an ordinary least squares line, and its spread is the square root of the squared residuals over the points less two, and zero for two points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: No line is drawn for fewer than two points or for points that all share one horizontal value.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: Normalised power, efficiency factor and decoupling are intervals.icu's, and are blank for an activity it does not hold.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs
  - says: A change on Periods is marked only when it passes a deadband set for each figure, and fatigue, form, climb and load carry no good or bad.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend_table.rs#TREND_METRICS
  - says: The percentage change is the move over the earlier total, rounded, and absent when the earlier total is not above zero.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#stat_trend
  - says: No change is judged while either period is not fully on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#summary_comparison
---

Las páginas de análisis están en el grupo **{{label connectPage.nav.analysis}}** de la barra lateral. Leen la misma biblioteca que el teléfono y añaden las opciones que una pantalla ancha hace bien: cualquier periodo, varios deportes a la vez, y cada elección guardada en la dirección de la página, de modo que un marcador o un enlace copiado reabre el mismo gráfico.

{{walk connect-fitness}}

## Volumen

**{{label connectPage.volume.bucketLabel}}** es una semana, un mes o un año. **{{label connectPage.volume.measureLabel}}** es el tiempo, la distancia, el desnivel, la carga o el número de actividades. **{{label connectPage.volume.viewLabel}}** son los totales de cada tramo, o **{{label connectPage.volume.view.cumulative}}**, que corre a lo largo del año. Las actividades sin carga registrada se cuentan aparte, así que un total de carga nunca se lee como si ellas valieran cero.

## Curvas

Una curva es la mejor cifra que tuviste para cada duración, de un deporte cada vez: potencia en ciclismo, ritmo en carrera y natación, y frecuencia cardiaca en ciclismo y carrera. Una curva de ritmo de carrera puede ser **{{label connectPage.curves.gap}}**.

Un gráfico admite hasta {{fact link.curveWindows}} ventanas, cada una un periodo, así que este año puede ir sobre {{label connectPage.curves.lastYearSameDates}} del año pasado. Una ventana sin ningún esfuerzo lo dice, en vez de dibujar una línea plana.

## Zonas

**{{label connectPage.zones.kind}}** es potencia o frecuencia cardiaca. Las zonas de potencia se fijan solo para ciclismo, y todos los demás deportes se leen por frecuencia cardiaca. El tiempo en cada zona se agrupa por semana o por mes y se muestra como tiempo o como proporción. Las zonas son las de Ajustes, así que un cambio en un umbral mueve lo que cuenta esta página. [Umbrales y zonas](../../../fitness/advanced/thresholds-and-zones/) explica de dónde salen.

## Periodos

Dos periodos lado a lado, **{{label connectPage.periods.a}}** y **{{label connectPage.periods.b}}**, con el total de cada cifra y el cambio entre ellos. **{{label connectPage.periods.swap}}** los intercambia.

Los paneles de tiempo en zonas y de curvas leen un deporte, elegido encima de ellos y guardado en la dirección. La página empieza por el deporte con más tiempo entre los dos periodos. El ciclismo se lee por potencia. La carrera y la natación se leen por frecuencia cardiaca en las zonas y por ritmo en la curva.

Se dibuja una marca solo cuando el cambio supera una banda muerta propia de la cifra: el fitness y la fatiga tienen que moverse más de un punto, y la forma el doble, porque la forma es la diferencia de las dos. El porcentaje es el cambio sobre el total anterior, redondeado a un entero, y se omite cuando el total anterior es nulo.

La fatiga, la forma, el desnivel y la carga no llevan bueno ni malo, porque una cifra más alta no es ni lo uno ni lo otro. El fitness y las horas, actividades y distancia de una semana sí.

Cuando alguno de los periodos no está completo en el teléfono, la página dice **{{label connectPage.periods.partial}}** El total de lo que tiene el teléfono no es el total del periodo, así que un cambio frente a él sería un cambio que nunca hiciste.

## Explorar

**{{label connectPage.explore.xAxis}}** y **{{label connectPage.explore.yAxis}}** toman cada uno una de trece cifras, y el eje horizontal puede ser en cambio la **{{label connectPage.explore.figure.date}}**, que dibuja una cifra a través del tiempo. La lectura contiene las {{fact link.exploreMostActivities}} actividades más recientes del periodo, así que un periodo amplio sobre una biblioteca grande dibuja las recientes.

La línea es un ajuste de mínimos cuadrados ordinarios, `y = a + bx`. La dispersión a su lado es cuánto se alejan los puntos de la línea: la raíz cuadrada de la suma de los cuadrados de las diferencias dividida por el número de puntos menos dos. Una línea por un solo par se ajusta exactamente, así que su dispersión es cero. No se dibuja línea para un solo punto, ni cuando todos los puntos comparten un mismo valor horizontal.

Tres de las cifras son de intervals.icu, y Veloq no calcula ninguna: **{{label connectPage.explore.figure.normalisedPower}}**, **{{label connectPage.explore.figure.efficiencyFactor}}** y **{{label connectPage.explore.figure.decoupling}}**. Una actividad que intervals.icu no tiene queda en blanco en las tres, no en cero.
