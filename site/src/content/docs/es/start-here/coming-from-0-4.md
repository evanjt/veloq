---
title: Si vienes de la 0.4
description: Qué cambia al actualizar desde la 0.4, qué sigue funcionando como antes y dónde se explica cada cambio.
sidebar:
  order: 5
translatedFrom: 894dec1863f8e9c536f023bb52b8a2d57f840e43
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

Actualizar conserva tu biblioteca en el teléfono. intervals.icu funciona como antes. Estos son los cambios que conviene conocer.

## Qué hay de nuevo

- **Más fuentes.** Garmin, Apple Health o Health Connect, y tus propios archivos pueden convivir con intervals.icu. [Fuentes](../../sources/) explica cómo llena cada una la biblioteca. Quitar una conserva lo que trajo.
- **Qué fuente va primero.** El orden del bienestar decide qué cifra se usa cuando dos fuentes dan la misma. [Qué cifra gana](../../sources/advanced/which-figure-wins/) explica la regla.
- **La forma como porcentaje de la forma física.** Pon **{{label settings.formDisplay}}** en porcentaje en **{{label settings.display}}**, o déjalo en Auto para seguir a intervals.icu. [Forma física, fatiga y forma](../../fitness/fitness-fatigue-and-form/) explica las cifras.
- **Las copias esperan una clave de recuperación.** Guarda una vez y las copias diarias siguen. [Clave de recuperación](../../backup-and-privacy/recovery-key/) muestra cómo.

{{walk settings-display}}

## Qué cambió

- La elevación viene solo de lo que registró el dispositivo. Los perfiles, las pendientes y las mejores marcas de ascenso pueden leerse distinto.
- Los conteos de pasadas se recalculan en la primera apertura, y las secciones pueden moverse la próxima vez que se ejecute la detección.
- Algunas cifras se calculan de otra forma: el ritmo de umbral, la velocidad media, la zona de potencia más alta y los periodos acumulados.

## Qué se fue

- La exportación GPX o GeoJSON de cada actividad.
- Buscar coincidencias en una actividad.
