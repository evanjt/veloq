---
title: Umbrales y perfil
description: De dónde saca Veloq tu FTP, tus frecuencias cardíacas y tu ritmo de umbral, y qué pasa cuando nadie da una cifra.
sidebar:
  order: 7
translatedFrom: 4c595938091e3d8244fb5544c01a945bff95b278
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure no source gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: An activity's time in each zone is counted against the zones cut from the thresholds.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
---

Tus actividades se puntúan contra tus umbrales: la potencia, la frecuencia cardíaca o el ritmo que podrías sostener durante más o menos una hora. Si los tienes más o menos bien, tu carga, tus zonas y tu forma significan algo.

Veloq los toma de tus fuentes. No los escribes en Veloq. Abre **{{label thresholds.title}}** desde Ajustes, en **{{label settings.groupCollects}}**, para ver cada valor y de dónde vino. También puedes llegar desde una tarjeta de umbral vacía en Trends, y desde la nota de las zonas de frecuencia cardíaca de una actividad que pide tu máximo.

{{walk settings-thresholds}}

Abre **{{label thresholds.changes.title}}** arriba de la página para ver una lista con fechas de cada cambio de tu FTP, frecuencia cardíaca de umbral, frecuencia cardíaca máxima y ritmo de umbral, agrupada por deporte y con lo más nuevo primero. Un cambio abre la actividad que lo trajo primero. Cuando algunas actividades no están descargadas, la lista avisa de que pueden faltar cambios anteriores.

La primera actividad puntuada con un FTP, una frecuencia cardíaca de umbral o una frecuencia cardíaca máxima que cambiaron lo dice bajo **{{label activity.places.changes.scored.title}}** en su hoja **{{label activity.places.title}}**. Da la cifra y la anterior, y nada más.

## Qué hay en la página

- **{{label thresholds.profileHeading}}:** nombre, sexo, fecha de nacimiento, peso y frecuencia cardíaca en reposo.
- **Días de fitness y fatiga,** de intervals.icu donde los tenga. [Leer fitness, fatiga y forma](../fitness-fatigue-and-form/) explica qué hacen.
- **Para ciclismo, carrera y natación:** FTP, frecuencia cardíaca de umbral, frecuencia cardíaca máxima y ritmo de umbral.
- **Límites de zona** para potencia, frecuencia cardíaca y ritmo.

Cada fila muestra su valor, con una línea debajo que nombra la fuente, como {{label thresholds.profileSource.intervals}}. Un valor que otra fuente también da aparece junto al primero.

## Cambiar un valor

Cámbialo en su fuente, como intervals.icu o Garmin. Veloq lee la cifra nueva en la próxima sincronización.

## Qué cifra cuenta

Para una actividad en un día dado, Veloq toma la primera de estas que tenga:

1. Una fuente, en orden: intervals.icu, Garmin, archivos de actividad, el teléfono, Health Connect, Apple Health. [Qué cifra gana](../../sources/advanced/which-figure-wins/) explica cómo cambiar el orden.
2. Para la frecuencia cardíaca en reposo y el peso, el día de bienestar más reciente.

## Cuando nadie ha dado una

Sin ninguna de estas, la cifra queda en blanco. Veloq no estima un umbral a partir de tus actividades. Una fila sin cifra no muestra valor ni línea de fuente.

Lo que sí da un umbral es el tiempo en zonas: el tiempo de una actividad en cada zona se cuenta contra las zonas cortadas a partir de él. La carga no sale de un umbral. Es de intervals.icu, así que una actividad que intervals.icu no tiene no muestra carga, no una carga inventada.

## Zonas

Las zonas se cortan por defecto a partir de tus umbrales: la potencia desde tu FTP, la frecuencia cardíaca desde tu máximo, el ritmo desde tu umbral. Los límites de zona vienen de los ajustes de deporte de intervals.icu. Donde no hay ninguno, Veloq usa los suyos por defecto. Una actividad que ya trae las zonas de intervals.icu las conserva.

[Umbrales y zonas](../advanced/thresholds-and-zones/) da los límites por defecto y el orden completo.
