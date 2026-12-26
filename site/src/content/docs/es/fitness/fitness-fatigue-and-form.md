---
title: Forma, fatiga y estado
description: Las tres líneas del gráfico de Fitness, qué significan y cómo leer un día.
sidebar:
  order: 4
translatedFrom: 9947ec04f6eb243dad02803acbd0443e3a782851
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, and the same four edges place absolute and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day picked on the grid under the period opens its activity, or a picker when it holds several.
    proof: src/app/sheets/day-activities.tsx
---

El gráfico {{label fitnessScreen.fitnessAndFatigue}} es lo primero en la página {{label fitnessScreen.places.fitness}}, y por lo que mucha gente abre Veloq.

{{walk tab-fitness}}

## Los tres números

- **Fitness** es tu carga de entrenamiento promediada en un tramo largo, {{fact fitness.defaultDays.fitness}} días salvo que intervals.icu diga otra cosa. Sube despacio y baja despacio. Es lo que has construido.
- **Fatiga** es la misma carga promediada en un tramo corto, {{fact fitness.defaultDays.fatigue}} días. Salta tras una semana dura y baja tras un descanso. Es lo que llevas encima.
- **Forma** es fitness menos fatiga. Positiva significa que llevas menos de lo que has construido. Negativa significa que estás tirando de tu reserva.

Los tres son de intervals.icu, calculados allí a partir de las cargas que tiene. Veloq los muestra tal cual y no añade nada, así que una actividad que intervals.icu no tiene no mueve ninguno. Una biblioteca sin intervals.icu no tiene gráfico de fitness.

## Las zonas

El gráfico de forma bajo las líneas está sombreado por zonas:

- **{{label formZones.highRisk}}**, muy negativa: mucha fatiga para la forma que la respalda.
- **{{label formZones.optimal}}**: el rango donde normalmente se hace el entrenamiento duro.
- **{{label formZones.greyZone}}**, cerca de cero: ni cansado ni fresco.
- **{{label formZones.fresh}}**: descansado, listo para competir.
- **{{label formZones.transition}}**: tan descansado que probablemente perdiste forma.

Los límites exactos, y la aritmética, están en [forma, fatiga y estado](../advanced/fitness-fatigue-and-form/). Son guías, no reglas. Mucha gente se siente bien en el borde de una zona y mal en medio de otra.

**{{label settings.formDisplay}}** en los ajustes de {{label settings.display}} elige si la forma se lee como un número o como un porcentaje de fitness. **{{label settings.formDisplayAuto}}** sigue tu perfil de intervals.icu, y se lee como número si no tienes ninguno.

## Leer un día

Arrastra por el gráfico para leer cualquier día. La cuadrícula pequeña bajo el periodo es tu último año, un cuadrado por día, y los cuadrados teñidos son el periodo que elegiste. Mantén pulsado o arrastra sobre ella y la fecha del día, sus actividades y el tiempo en movimiento ocupan el lugar del periodo. Toca esa línea y se abre el día. Si hiciste más de una cosa ese día, eliges cuál. La cruz devuelve el periodo.

**{{label fitnessScreen.rampRate}}** es cuánto cambió tu fitness en la última semana, tal como lo da intervals.icu. Una subida empinada es como se lesiona la gente, así que vigílala después de un bloque de semanas duras.

Toca **{{label fitnessScreen.understandingMetrics}}** para ver los días en vigor y de dónde salen las cifras. [De quién es el número](../whose-number-it-is/) explica por qué importa.

## La página del calendario

**{{label fitnessScreen.places.calendar}}** te da otra vista de las mismas semanas:

- La **tarjeta de la semana** compara esta semana, mes o más con el mismo tramo anterior: actividades, tiempo, distancia y carga. No muestra flecha salvo que ambos tramos estén completos en tu teléfono.
- El **calendario de actividad** son hasta un año de días, coloreados por el tiempo total en movimiento. Toca y arrastra para leer fitness, fatiga, forma, sueño y peso de un día.
- La **comparación de años** pone este año frente al pasado, mes a mes.

Si un mensaje dice que parte del rango aún no se ha descargado, tócalo y la hoja de historial te deja traer el resto.
