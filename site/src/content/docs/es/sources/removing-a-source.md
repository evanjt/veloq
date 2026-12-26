---
title: Quitar una fuente
description: Qué pasa cuando quitas una fuente, qué se queda y cómo volver a añadirla.
sidebar:
  order: 6
translatedFrom: a22c3b9e0613afdae6a3437cc92ecb9dcf9d83c3
claims:
  - says: Removing a source disables its row and stamps it rather than deleting it, so adding it back is the same row, and it touches no row of any other table.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: The removal asks once, says every activity and figure it brought stays and still counts in sections, records and the heatmap, and then lists what stops, what is hidden, what is refused and how its activities are held.
    proof: src/features/settings/lib/sourceRemoval.ts#removalLines
  - says: The things that can stop are planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures.
    proof: src/features/settings/lib/sourceRemoval.ts#stoppedWords
  - says: Recordings waiting to upload are refused when intervals.icu is removed.
    proof: src/features/settings/lib/sourceRemoval.ts
  - says: Removing the Garmin source deletes the Garmin key from the phone, and removing the intervals.icu OAuth source also ends Veloq's access at intervals.icu.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: A removed source stays in the list with its activities kept, and adding it back goes through the add sheet.
    proof: src/i18n/locales/en-GB.json#removedKeeps
---

Puedes quitar una fuente cuando quieras, de una en una. La biblioteca está en tu teléfono, así que quitar una cambia lo que la biblioteca sigue recibiendo, no lo que ya tiene.

## Qué se queda

Cada actividad y cifra que trajo la fuente se queda y sigue contando en tus secciones, récords y mapa de calor. Quitar intervals.icu no saca tus actividades del teléfono, y quitar Garmin no saca de él tus actividades de Garmin.

## Qué te dice la confirmación

{{gallery source-detail intervals}}

La página de la fuente tiene una fila, **{{label sources.remove}}**, que la quita. Pregunta una vez y lista, para esa fuente:

- qué se detiene: entrenamientos planificados, búsqueda, subidas, alertas, cómo te sentiste, y el clima y otras cifras de actividad, donde vienen solo de esa fuente
- los entrenamientos planificados de hoy en adelante, que quedan ocultos hasta que vuelvas a añadir intervals.icu. Los días ya pasados conservan lo que se planificó para ellos
- las grabaciones que esperan subirse, que se rechazan
- cuántas actividades tiene también otra fuente, y cuántas no están en ninguna otra y se quedan en el teléfono
- los datos de perfil y los umbrales que aportó, lo único que se borra

Quitar Garmin también borra la clave del teléfono. La clave sigue funcionando en Garmin hasta que la borres allí. Quitar un inicio de sesión OAuth de intervals.icu también termina el acceso de Veloq en intervals.icu, lo que cierra la sesión de otros teléfonos que usen la cuenta. Si no se puede contactar con intervals.icu para terminarlo, Veloq lo dice y puedes quitar el acceso en los ajustes de intervals.icu.

## Volver a añadirla

Una fuente quitada se queda en la lista marcada como quitada, con sus actividades conservadas. Al elegirla se abre la hoja para añadir, y al añadirla otra vez se reutiliza la misma fila. Garmin necesita una clave nueva.

## Almacenes de salud

Quitar Health Connect o Apple Health conserva sus entrenamientos. En cambio, borrar un entrenamiento en la app de salud lo quita de Veloq, salvo que le hayas añadido algo.

Un reloj con cable no es una fuente que se añade o se quita. Desactiva **{{label experimental.usbWatch.title}}** en la página de funciones experimentales para pararlo, y lo que trajo se queda, como con cualquier archivo. Mira [Un reloj Garmin con cable](../garmin-watch-cable/).

Para saber qué te da cada fuente, mira [intervals.icu](../intervals-icu/), [Garmin](../garmin/), [archivos](../files-and-whole-exports/), [Apple Health](../apple-health/) y [Health Connect](../health-connect/).
