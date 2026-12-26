---
title: Curvas y mejores esfuerzos
description: Las curvas de potencia y de ritmo en la página Rendimiento, y la pantalla de mejores esfuerzos que lista tus récords.
sidebar:
  order: 6
translatedFrom: c9e55712c7fe8282b2dc43e43b6a3d018476c10e
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
  - says: A new best shines on its row, and a line under the period chips names the sports with something new.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx
  - says: An activity's page lists the one year and all time bests it holds or held, and a best it gave up says when and why.
    proof: src/features/activity/lib/activityBests.ts
---

La página {{label fitnessScreen.places.performance}} responde a "¿cuál es lo mejor que puedo hacer?", para todas las duraciones de esfuerzo a la vez.

{{walk tab-fitness}}

## La curva

Elige un deporte y un rango. La **{{label stats.powerCurve}}** (ciclismo) dibuja tu mejor potencia para cada duración, desde unos pocos segundos hasta un par de horas, a lo largo de la parte inferior. Los esfuerzos cortos quedan a la izquierda y los largos a la derecha, así que un buen velocista y un buen contrarrelojista tienen líneas de forma distinta. Cambia a vatios por kilo si Veloq conoce tu peso.

Correr tiene una **{{label stats.paceCurve}}** del mismo modo, con la distancia en lugar de la duración, y la natación tiene la suya. Toca un punto para abrir la actividad que lo marcó.

Hay dos cosas sobre la curva:

- Una **línea de FTP** discontinua, rotulada "FTP setting". Lee la FTP de los ajustes de deporte de tu intervals.icu.
- Un **modelo**, con potencia crítica (CP) y W' (D' al correr). Son los modelos de intervals.icu, y solo se muestran donde él sirve la curva. Veloq no ajusta ninguno propio, así que una curva calculada en tu móvil muestra tus mejores marcas y ningún modelo.

El gráfico avisa con claridad cuando la curva se calculó en tu móvil a partir de tus propias actividades.

La **FTP estimada** (eFTP) es la cifra que sirvió intervals.icu, y queda en blanco sin él.

Al correr, un interruptor de **ritmo ajustado por pendiente** cambia a la curva de intervals.icu. Veloq no calcula la suya, así que sin intervals.icu no hay nada que mostrar.

## Mejores esfuerzos

Toca el trofeo en la parte superior de la pestaña Fitness para abrir **{{label bestEffortsScreen.title}}**.

{{walk fitness-best-efforts}}

Elige un periodo (de una semana a toda la historia) y obtienes una tarjeta por deporte:

- **Ciclismo:** de 5 segundos a 2 horas. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Carrera:** de 400 m al maratón, incluidos la milla y el medio maratón. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Natación:** de 100 m a 1500 m. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

El ciclismo destaca los vatios, la carrera y la natación el tiempo. Una fila abre la actividad que lo logró. Un deporte que tu biblioteca nunca ha tenido no recibe tarjeta: quien solo corre ve solo la carrera, y el ciclismo aparece cuando una actividad de ciclismo lleva potencia. Una biblioteca sin ninguno de ellos muestra una sola línea.

Una mejor marca nueva desde la última vez que miraste se señala: el trofeo brilla, el chip del periodo se resalta, el valor de su fila brilla en dorado y la fecha toma el color del récord. Un lector de pantalla dice "{{label common.newBest}}" en esa fila. Una línea bajo los chips dice "{{label bestEffortsScreen.newSince_other}}" con los deportes que tienen una, o "{{label bestEffortsScreen.nothingNew}}". Una mejor marca es nueva solo cuando ahora la tiene otra actividad, esa actividad empezó una semana antes de tu última visita o después, y su cifra supera la que viste. El historial más antiguo que llega después al móvil no se señala, y una marca que sale de su ventana, una cifra recalculada al alza o una ventana que se vacía no bajan la cifra que viste.

Una tarjeta experimental de **{{label bestEffortsScreen.climbingBests}}** se puede activar en las funciones experimentales. Mira [funciones experimentales](../../data/advanced/experimental-features/).

## En la actividad

Una actividad que tiene una mejor marca de un año o de todos los tiempos, o la tuvo alguna vez, la lista en su primera página bajo **{{label activityDetail.bestHeld.title}}**. Cada línea da el punto de control y la cifra, y luego si la actividad aún la tiene. Una marca que cedió dice en qué día y por qué: superada, actividad quitada, cambió su fuente de datos, o la marca salió del año. Una marca superada nombra la actividad que se la quitó y la abre. Una marca que Veloq vio por primera vez ya tenida no declara día de inicio.

## El detalle

[Curvas de potencia y de ritmo](../advanced/power-and-pace-curves/) da el ajuste, las ventanas y la eFTP diaria.
