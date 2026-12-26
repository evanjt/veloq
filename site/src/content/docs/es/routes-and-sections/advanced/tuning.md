---
title: Ajustes finos
description: Los cinco ajustes de detección, qué hace cada uno y los preajustes.
sidebar:
  order: 4
translatedFrom: 9ae1f792bea992526a9db31af4399608a393a3f6
claims:
  - says: The settings page has three presets, Default, Relaxed and Strict, and each sets all five values.
    proof: src/features/routes/lib/detectionParams.ts#DETECTION_PRESETS
  - says: The sliders cover the range the detector was tested over, and a value outside it is typed in.
    proof: src/features/routes/lib/detectionParams.ts#DETECTION_PARAM_RANGES
  - says: The default split sensitivity is 0.15.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#default_divergence_threshold
  - says: Proximity has no effect on the catalogue below 100 metres or above 300 metres, and the split sensitivity none below 0.05 or above 0.5.
    proof: src/features/routes/lib/detectionParams.ts#clamp
---

Abre **{{label settings.routesAndSections}}**. Cinco valores guían la detección, y tres preajustes fijan todos a la vez: **{{label settings.sectionPresetDefault}}**, **{{label settings.sectionPresetRelaxed}}** y **{{label settings.sectionPresetStrict}}**.

{{walk detection-preview}}

| Ajuste | Por defecto | Rango del deslizador | Qué hace |
|---|---|---|---|
| {{label settings.sectionProximityName}} | {{fact sections.proximityMetres}} m | {{fact detection.ranges.proximityThreshold.min}} a {{fact detection.ranges.proximityThreshold.max}} m | Cuán cerca deben estar dos trazados para contar como la misma carretera. |
| {{label settings.sectionMinLengthName}} | {{fact sections.minLengthMetres}} m | {{fact detection.ranges.minSectionLength.min}} a {{fact detection.ranges.minSectionLength.max}} m | El tramo más corto que puede ser una sección. |
| {{label settings.sectionMaxLengthName}} | {{fact sections.maxLengthMetres}} m | {{fact detection.ranges.maxSectionLength.min}} a {{fact detection.ranges.maxSectionLength.max}} m | El más largo, para que una sección nunca se convierta en una ruta entera. |
| {{label settings.sectionMinActivitiesName}} | {{fact sections.minVisits}} | {{fact detection.ranges.minActivities.min}} a {{fact detection.ranges.minActivities.max}} | Visitas necesarias para que un tramo sea una sección. |
| {{label settings.sectionSameTrafficName}} | {{fact sections.divergenceShare}} | {{fact detection.ranges.divergenceThreshold.min}} a {{fact detection.ranges.divergenceThreshold.max}} | La parte del tráfico que debe llevar una bifurcación para dividir una sección. |

## Donde un ajuste deja de importar

El detector no distingue algunos valores. Una proximidad por debajo de {{fact detection.ranges.proximityThreshold.clamp.min}} m da las mismas secciones que {{fact detection.ranges.proximityThreshold.clamp.min}} m, y por encima de {{fact detection.ranges.proximityThreshold.clamp.max}} m las mismas que {{fact detection.ranges.proximityThreshold.clamp.max}} m. La sensibilidad de división es la misma por debajo de {{fact detection.ranges.divergenceThreshold.clamp.min}} y por encima de {{fact detection.ranges.divergenceThreshold.clamp.max}}. Los deslizadores se detienen en esos puntos. Puedes escribir un valor fuera del rango del deslizador, y la app te avisa de que el detector no lo distingue.

## Primero, la vista previa

La pantalla de ajustes puede mostrar una vista previa de un nuevo análisis. Elige un preajuste o suelta un deslizador, y la vista previa cuenta cuántas secciones se quedan como están, cambian, aparecen y desaparecen. No se escribe nada hasta que conservas el resultado.

{{gallery preview-diff-strip after-rescan}}

Las distancias que deciden si un par de actividades es la misma ruta no son ajustes. Están en las [constantes](../constants/).
