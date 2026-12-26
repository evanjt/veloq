---
title: Funciones experimentales
description: Las cinco funciones sin terminar que están tras un interruptor, qué añade cada una y a qué te compromete activar una.
sidebar:
  order: 5
translatedFrom: 62299247a6e7d7087dbf17092f86ca2f8e3a93bc
claims:
  - says: There are five experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: The same switch lets Veloq send a Garmin watch the sections it is owed while Veloq is closed, and only to a watch that has taken sections before.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_sections.rs#owed_watches
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---

Cinco funciones de Veloq son versiones preliminares. Están desactivadas, están ocultas mientras lo están, y cada una se activa con su propio interruptor. Esta página es el único lugar donde se describen. Las demás páginas las dejan fuera y enlazan aquí.

Abre **{{label experimental.title}}** en el grupo **{{label about.developer}}**, al final de Ajustes. La fila muestra cuántas están activadas.

La página empieza con una nota: {{label experimental.previewNote}} Cada interruptor es solo de esa función, y no hay un interruptor general.

## Qué hay tras un interruptor

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} Al activarla se añade a las páginas de sección una tarjeta que pone valores de bienestar, como el sueño o la frecuencia cardiaca en reposo, junto a tu velocidad en la sección, y un indicador en la lista de secciones. El indicador necesita una fuente que sirva bienestar.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Cuatro cosas cambian **tu cuenta de intervals.icu** y por eso están tras este interruptor: cambiar una copia por el archivo de Garmin, actualizar una actividad provisional, el cambio automático y subir archivos originales. La conexión con Garmin en sí, con su inicio de sesión y su descarga, no está tras él. Solo una biblioteca de demostración mantiene sus pantallas de Garmin tras el interruptor, porque una demostración no tiene ningún Garmin al que conectarse.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} Está desactivada hasta que la actives, y sin una clave de Garmin la comprobación lo dice y no le pide nada a Garmin.

El mismo interruptor mantiene al día las secciones de tu reloj mientras Veloq está cerrado. Marca un mejor tiempo en una carrera del martes, no abras nunca Veloq, y en cuanto la carrera queda guardada el teléfono le envía a la pantalla de Veloq de tu Garmin el nuevo mejor tiempo a batir. Solo llega a un reloj que ya haya tomado secciones de la pantalla de Veloq, no publica ninguna notificación, y si el reloj está fuera de alcance lo intenta de nuevo más tarde.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} Añade una sección de ascensos a la pantalla de mejores esfuerzos, para los deportes que suben.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} Los gráficos de una sección o una ruta de carrera ganan una vista que pone ambos sentidos en un mismo trazado, como ritmo equivalente en llano.

## A qué te compromete activar una

La nota de la página dice que, al activar una, aceptas que sus datos se puedan borrar en una actualización futura, porque son versiones preliminares. Cada fila tiene un enlace, {{label experimental.open}}, al lugar donde se ve la función. Para las correlaciones de sección y el ajuste por pendiente es una sección de ejemplo de tu biblioteca, y la fila lo dice cuando nada de tu biblioteca muestra todavía la función. Para las demás es la pantalla de Garmin, que abren las dos funciones de Garmin, y la pantalla de mejores esfuerzos.

## Modo de depuración

El modo de depuración no es una función experimental. Añade un panel para desarrolladores y diagnósticos en las páginas de actividad, sección y ruta, y se desbloquea tocando la línea de versión al final de Ajustes. [La referencia de Ajustes](../settings-reference/) explica cómo.
