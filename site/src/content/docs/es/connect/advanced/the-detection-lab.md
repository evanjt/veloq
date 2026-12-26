---
title: El laboratorio de detección
description: Cómo un ordenador prueba ajustes de secciones y de agrupación de rutas sobre una zona de salidas antes de conservar alguno.
sidebar:
  order: 2
translatedFrom: cc5f4882069cb01673fab747db34195b7ff04537
claims:
  - says: The lab offers the section settings or the route grouping, and the address holds the mode, the riding area and each value under trial.
    proof: web/connect/detectionLab.ts#labMode
  - says: The phone is asked for the riding areas, ranked by visits, and the first is chosen unless the address names another.
    proof: web/connect/detectionLab.ts#labArea
  - says: The lab is offered only when the phone lists every method it asks.
    proof: web/connect/detectionLab.ts#labListed
  - says: A section run is one slot on the phone, shared with its own preview screen, so a release while a run is in flight cancels it and starts another, and an answer about a superseded run changes nothing.
    proof: web/connect/detectionLab.ts
  - says: A value the engine would refuse is the held one.
    proof: web/connect/detectionLab.ts#trialOf
  - says: The before and after lists and the pairing of their sections come from the engine, and the page compares nothing.
    proof: web/connect/detectionLab.ts
  - says: Leaving the lab with values tried drops them, and keeping them asks first, because it analyses the whole library again.
    proof: web/connect/pages/DetectionLab.tsx
  - says: Detection is held while the phone finishes other work, and the lab says so and lifts by itself.
    proof: web/connect/pages/DetectionLab.tsx
---

El laboratorio es donde puedes ver qué haría un ajuste de detección antes de que lo haga. Cambiar un ajuste de verdad significa que el teléfono vuelve a analizar toda la biblioteca. El laboratorio ejecuta la misma detección sobre una zona de salidas y dibuja el resultado junto a lo que tienes ahora.

{{walk connect-detection-lab}}

## Qué muestra

**{{label connectPage.detectionLab.mode}}** elige qué se prueba: los ajustes de secciones, o **{{label connectPage.detectionLab.modeGrouping}}**. **{{label connectPage.detectionLab.area}}** lista los lugares donde más sales, cada uno con su nombre y sus visitas, y el primero queda elegido hasta que eliges otro. **{{label connectPage.detectionLab.values}}** son deslizadores sobre los rangos en que se ejecutó el motor, y empiezan en los valores que tiene el teléfono ahora.

En el modo de secciones, el mapa dibuja las secciones que tiene ahora el teléfono, y lo que cambiarían los valores nuevos. La leyenda nombra las tres cosas que puedes leer en los colores: **{{label connectPage.detectionLab.legendRidden}}**, **{{label connectPage.detectionLab.legendMerged}}** y **{{label connectPage.detectionLab.legendDropped}}**. **{{label connectPage.detectionLab.changes}}** lista cada sección y lo que cambia en ella, o dice **{{label connectPage.detectionLab.noChanges}}**

En el modo de agrupación la página cuenta las rutas: **{{label connectPage.detectionLab.groupingNowThen}}**.

## Cómo corre una prueba

Soltar un deslizador inicia una ejecución en el teléfono, y la página muestra su progreso. El teléfono tiene un solo hueco para una ejecución de secciones, y su propia pantalla de vista previa usa el mismo. Así que soltar un deslizador mientras hay una ejecución en marcha cancela esa y empieza otra, y una respuesta que llegue de la anterior se descarta, de modo que el mapa nunca dibuja una mezcla de dos.

Si el teléfono está ejecutando una vista previa propia, el laboratorio dice **{{label connectPage.detectionLab.busy}}** Si está reteniendo la detección mientras termina otro trabajo, dice **{{label connectPage.detectionLab.held}}** y una vista previa que no terminó indica la hora a la que puede volver a correr.

El laboratorio no compara nada por sí mismo. El motor construye la lista de antes y la de después, y dice qué sección se corresponde con cuál, así que el laboratorio y la vista previa del propio teléfono coinciden.

Un valor que escribes y que el motor rechazaría no se prueba. El laboratorio conserva el que tiene el teléfono.

## Conservar o dejar

**{{label settings.previewKeep}}** aplica los valores al teléfono, tras una confirmación que dice lo que cuesta: **{{label settings.previewKeepWarning}}** Para la agrupación dice **{{label settings.groupingKeepWarning}}** **{{label settings.previewDiscard}}** los descarta. Salir de la página con valores probados pregunta antes, y los valores no se conservan.

Qué significan los valores, y qué hace cada uno con las secciones, está en [Ajustes finos](../../../routes-and-sections/advanced/tuning/). La misma prueba corre en el teléfono, en Ajustes, en la vista previa de secciones.
