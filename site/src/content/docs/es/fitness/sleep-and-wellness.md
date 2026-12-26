---
title: Sueño y bienestar
description: De dónde salen tu HRV, frecuencia cardíaca en reposo, sueño, peso, pasos y cifras de Garmin, cómo se suavizan las líneas de tendencia y cómo elegir una fuente.
sidebar:
  order: 5
translatedFrom: a5a39684936f3d5857434f4f8e4d22ab82a533f0
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

Bajo el gráfico de forma física hay una tarjeta sobre cómo está tu cuerpo: **{{label metrics.hrv}}**, **{{label wellness.restingHR}}**, **{{label wellness.sleep}}**, **{{label wellness.sleepScore}}** y **{{label wellness.weight}}**.

{{walk fitness-wellness}}

Si nada le da datos de bienestar a Veloq, la tarjeta no aparece. Elige un rango y cada fila muestra el mínimo, el máximo y el promedio de ese rango. Arrastra para leer un día.

## De dónde sale cada cifra

Cuatro cosas pueden aportar bienestar: intervals.icu, una conexión de Garmin, Health Connect en Android y Apple Health en iPhone y iPad. Para cada día, Veloq toma cada cifra de la **primera fuente de tu orden que la tenga**. El HRV puede venir de Garmin mientras el peso viene de intervals.icu el mismo día. El peso también lee los archivos de actividad que hayas importado, después de las cuatro fuentes.

Por defecto el orden es intervals.icu, Garmin, Health Connect, Apple Health. Con dos o más conectores activos, aparece un control **{{label sources.wellnessOrder.title}}** en la pantalla de la cuenta. Sube o baja un conector, o pon **{{label sources.wellnessOrder.useFrom}}** en un solo conector.

Lo que puede dar cada una:

- **Garmin** (necesita tu clave de Garmin): frecuencia cardíaca en reposo, HRV como el promedio de anoche, sueño, puntuación de sueño, peso, grasa corporal, VO2max y pasos. Solo Garmin da además Body Battery, su propio estrés, respiración y oxígeno en sangre.
- **Health Connect** (Android): frecuencia cardíaca en reposo, HRV, sueño y peso.
- **Apple Health** (iPhone y iPad): frecuencia cardíaca en reposo, HRV, sueño, peso y pasos.
- **intervals.icu** es la única fuente de dolor muscular, fatiga, estrés, ánimo y motivación.

## Pasos y cifras de Garmin

Bajo las cinco medidas, la tarjeta añade una fila por cada una de estas que tengan tus días: **{{label wellness.steps}}**, **{{label wellness.vo2max}}**, **{{label wellness.bodyFat}}**, **{{label wellness.bodyBattery}}**, **{{label wellness.garminStress}}**, **{{label wellness.respiration}}** y **{{label wellness.pulseOx}}**. Una fila sin ninguna cifra en el rango se omite. Arrastra hasta un día y la tarjeta nombra de dónde salieron los pasos y el VO2max de ese día, y dice qué cifras son de Garmin.

**{{label wellness.garminStress}}** es lo que midió el reloj. No es la puntuación de estrés que registras tú en intervals.icu, y las dos nunca comparten fila. Las mismas cifras aparecen cuando seleccionas un día en el calendario de actividades.

## El HRV no es un solo número

Garmin, Apple Health y los demás miden el HRV de maneras distintas. Veloq etiqueta cada una ("HRV, overnight average", "HRV by SDNN"). Si tus fuentes cambian de método a mitad de camino, todas las lecturas se siguen dibujando, pero la línea se corta donde cambia el método, y el suavizado nunca cruza el corte. El rango y el promedio junto a la fila cubren el método del día que estás viendo.

## Suavizado

Las lecturas diarias tienen ruido. Toca la ficha de suavizado para elegir **{{label wellness.smoothingNone}}**, una ventana de 3 a 28 días o **{{label wellness.smoothingAuto}}**. Auto no suaviza durante una semana y se ensancha a medida que crece el rango. La línea se suaviza, pero cuando arrastras hasta un día la lectura es la propia de ese día.

## Flechas en el resumen

En la tarjeta de resumen y en el widget, una flecha compara hoy con la lectura más cercana de un día atrás (una semana en el peso). Necesita lecturas anteriores con las que comparar, e ignora los cambios demasiado pequeños para significar algo: 2 ms de HRV, 1 lpm de frecuencia cardíaca en reposo, 0,3 kg de peso. El peso, la fatiga y la forma nunca se leen como mejor o peor.
