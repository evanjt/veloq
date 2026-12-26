---
title: Curvas de potencia y de ritmo
description: Cómo se calculan en el teléfono la curva de potencia y las curvas de ritmo, y qué da solo intervals.icu.
sidebar:
  order: 3
translatedFrom: bf963e7165bb89cd6fe444861945e5130ed1754d
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

Una curva de potencia responde a una pregunta: ¿cuál es la mayor potencia que has mantenido durante cada lapso de tiempo? Una curva de ritmo responde lo mismo para carrera y natación: ¿cuál es lo más rápido que has cubierto cada distancia?

Donde intervals.icu sirve las curvas, Veloq dibuja las de intervals.icu, con sus modelos de potencia. Para las actividades que no sirve, Veloq calcula las curvas en el teléfono, y lo dice en el gráfico.

## Las curvas

De cada actividad Veloq guarda su mejor marca en {{fact curves.durations.length}} duraciones, desde el esfuerzo más corto hasta dos horas, y en {{fact curves.distances.length}} distancias. Una curva de la biblioteca toma lo mejor de cada actividad de la ventana. Las ventanas son los últimos 7, 30, 42, 90, 180 y 365 días, y todo el tiempo.

Veloq lee como máximo {{fact curves.maxRideHours}} horas de una actividad, porque más que eso es una grabación que se dejó corriendo. Una lectura de potencia ausente cuenta como cero vatios. Una lectura vale por los segundos hasta la siguiente, a través del hueco que suele dejar el reloj de la actividad: el paso medio, o el paso más largo de hasta diez segundos que se repite, así que un reloj que solo escribe cuando hay un cambio, con uno a ocho segundos de separación, se lee como continuo. Un hueco más largo, o una sola parada del dispositivo, es una caída: cuenta como cero vatios en potencia y termina la racha en frecuencia cardiaca. En el ritmo, un paso más rápido de lo que puede moverse una persona (12,5 m/s corriendo, 8 m/s caminando, 4 m/s nadando) es una mala posición de GPS, y el esfuerzo se corta ahí en vez de acreditar el salto. <!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## Modelos

Veloq no ajusta ningún modelo propio. Donde intervals.icu sirve una curva, sus modelos (potencia crítica, W′ y el resto, y velocidad crítica y D′ para carrera) se muestran tal como los envió. Una curva calculada en el teléfono muestra tus mejores marcas y ningún modelo, y lo mismo una curva servida cuyas mejores marcas se movieron después de quitar intervals.icu, porque el modelo ya no las describe.

## FTP estimado

En el teléfono no se calcula ningún FTP estimado. Un día muestra la cifra que sirvió intervals.icu, o ninguna, y una estimación nunca se toma como tu FTP. Lo mismo vale para el ritmo umbral: una lectura es una que sirvió intervals.icu.

Una versión que ajustaba estas cifras por su cuenta dejó algunas en una biblioteca. La próxima vez que se refresquen las cifras de la biblioteca, Veloq borra las velocidades críticas que ajustó, tomando las lecturas de ritmo umbral de los días que contienen una carrera o una natación que intervals.icu no sirve, y deja todas las demás lecturas.

## La línea de FTP

La línea discontinua de FTP en la curva de potencia se rotula "FTP setting". Lee el FTP de ciclismo que muestra {{label thresholds.title}}, de tus ajustes de deporte de intervals.icu o de un archivo de actividad, y nunca una estimación. Una cifra que escribas en {{label thresholds.title}} mueve la línea solo donde Veloq puntuó esa actividad. Donde intervals.icu sirve el FTP, no la mueve.

## Lo que se queda con intervals.icu

Algunas curvas y cifras son siempre solo de intervals.icu: la curva de ritmo ajustado por pendiente, el balance de W′, TRIMP y strain, la recuperación de la frecuencia cardiaca, y los modelos de potencia adicionales. Una biblioteca sin intervals.icu no los muestra.
