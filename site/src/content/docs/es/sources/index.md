---
title: Fuentes
description: De dónde vienen tus actividades y tus cifras diarias, y qué hace Veloq cuando dos fuentes tienen lo mismo.
sidebar:
  order: 2
translatedFrom: 968a4fe401296a078d1defea682961795825cfc0
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Veloq guarda tu biblioteca en el teléfono. Lo que la llena es una **fuente**: una cuenta de intervals.icu, una clave de Garmin, archivos de actividad que importas, actividades que grabas en el teléfono, un reloj con cable o el almacén de salud del propio teléfono. Puedes tener varias a la vez.

Tus fuentes aparecen en la página de tu cuenta, en **{{label sources.title}}**, y **{{label feed.emptyLibrary.addSource}}** ahí añade otra. Al elegir una fuente se abre su propia página.

{{gallery sources-screen held}}

## Cada fuente

- [Archivos y exportaciones completas](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [Un reloj Garmin con cable](garmin-watch-cable/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [Quitar una fuente](removing-a-source/)

## El detalle

Para cuando quieras saber qué cifra gana y cómo trae cada fuente sus datos.

- [Qué cifra gana](advanced/which-figure-wins/), con el orden en que entran las fuentes de bienestar
- [Cómo funciona la sincronización](advanced/how-sync-works/)
- [Qué funciona sin intervals.icu](advanced/without-intervals-icu/)
