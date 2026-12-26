---
title: Garmin
description: Leer tus actividades y tu bienestar de Garmin con una clave que creas en Garmin Connect, sola o junto a intervals.icu.
sidebar:
  order: 3
translatedFrom: b600ade856a10351ab897ad75d8cbe878492e706
claims:
  - says: The Garmin source brings every activity back to your first, and your wellness, and needs a key you make in Garmin Connect.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: The key is kept on the phone and sent only to Garmin, never to Veloq's server.
    proof: src/features/settings/components/GarminConnector.tsx
  - says: A Garmin key needs no intervals.icu account.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Garmin is checked for new activities when the app opens, and by a pull in the background.
    proof: src/features/settings/components/SourcesList.tsx#UPDATES_KEY
  - says: A Garmin key added beside an intervals.icu sign-in never replaces it.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Activities intervals.icu does not have are kept in the library and shown in the lists, and do not change the fitness figures.
    proof: src/i18n/locales/en-GB.json#feedHintIntervals
  - says: When intervals.icu and Garmin hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.
    proof: src/i18n/locales/en-GB.json#overlapTitle
  - says: Removing Garmin deletes the key from the phone, and the key keeps working at Garmin until you delete it there.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: An activity deleted on Garmin stays in the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Algunas actividades de Garmin nunca llegan a intervals.icu, y otras llegan sin sus datos. Una clave de Garmin deja que Veloq las lea directamente de Garmin. Trae de vuelta todas las actividades hasta la primera, y tu bienestar.

## Crear la clave

La clave se crea en Garmin Connect. La hoja de Garmin en Veloq enlaza a esa página, recibe la clave que pegues y dice de inmediato si Garmin la aceptó, si se copió completa y si puede leer tus actividades. La clave se queda en el teléfono y va solo a Garmin. Úsala dentro de los términos de Garmin.

## Sola, o junto a intervals.icu

No necesita una cuenta de intervals.icu. Si además inicias sesión con intervals.icu, la clave se añade a su lado y nunca la reemplaza, así que las alertas y el calendario de intervals.icu siguen activos. Las actividades que intervals.icu no tiene se conservan en tu biblioteca y se muestran en tus listas, pero no cambian las cifras de forma física. Si las dos guardan actividades de los mismos días pero casi ninguna coincide, la lista de Fuentes avisa de que cada actividad puede aparecer dos veces.

## Cuándo se actualiza

Garmin no envía push. Veloq consulta cuando se abre la app, al refrescar y en segundo plano, así que la actividad de esta mañana está ahí cuando abres la app, aunque no en el segundo en que termina. La primera consulta retrocede un mes cada vez y puede tardar un rato. Puedes pausarla desde su página, en Tareas en segundo plano, y Reanudar sigue desde el mes al que llegó. Una pausa se mantiene hasta que la quites, y refrescar no la quita. Cancelar ejecución termina la pasada en curso sin dejar una pausa. Si Garmin rechaza la clave, la página ofrece Abrir la página de Garmin, donde la reemplazas. El detalle está en [cómo funciona la sincronización](../advanced/how-sync-works/).

## Quitarla

Quitar Garmin borra la clave del teléfono y conserva todas las actividades que trajo. Necesitarás una clave nueva para conectarte otra vez, y la anterior sigue funcionando en Garmin hasta que la borres allí. Una actividad que borras en Garmin no se quita de Veloq. Mira [quitar una fuente](../removing-a-source/).
