---
title: Editar una actividad
description: Cambiar el nombre, el deporte y el esfuerzo, añadir etiquetas, exportar, ocultar una del mapa de calor y qué se queda en tu teléfono.
sidebar:
  order: 6
translatedFrom: f172cea0b198402b0cb215bc0fb1505812fb0bcc
claims:
  - says: Edit details changes the name, sport, description and effort, and the changes stay on the phone and are never sent to the source.
    proof: src/features/activity/lib/activityEdit.ts
  - says: The edit sheet shows the day the activity was last edited, and lists each edit with what it was and who made it.
    proof: src/features/activity/screens/ActivityEditSheet.tsx
  - says: A name takes up to 200 characters and a description up to 10,000.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/edits.rs
  - says: A label takes up to 40 characters, an activity carries up to 20, and case does not matter.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/labels.rs
  - says: GPX needs a track, FIT needs a track, recorded samples or strength sets, and JSON and CSV need strength sets.
    proof: src/features/activity/lib/activityExportAvailability.ts
  - says: Hiding an activity from the heatmap leaves it in lists, totals and sections.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: There is no way to delete a single activity on the phone outside Debug mode.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
---

Todo esto empieza en el menú **More options** de la actividad. Contiene editar, etiquetas, exportar, crear sección, ocultar del mapa de calor y un enlace a la actividad en intervals.icu cuando intervals.icu la nombró.

{{walk activity-more-options}}

## Editar detalles

Cambia el nombre, el deporte, la descripción y el esfuerzo, de 1 a 10. Un nombre puede llegar a 200 caracteres y una descripción a 10.000.

Tus cambios se quedan en este teléfono. Sobreviven a una sincronización y nunca se devuelven a la fuente. Un campo que dejas igual que en la fuente sigue a la fuente, así que un cambio de nombre en intervals.icu aún llega a una actividad cuyo nombre no tocaste. **Restore original** deshace tu edición.

{{walk activity-edit}}

La hoja muestra el día en que cambiaste la actividad por última vez. Un deporte que fijó una serie de pesas emparejada queda marcado como **set by pairing**, para que veas que no fue elección tuya. Bajo el formulario, **Changes** lista cada edición con qué fue y quién la hizo: tú, un ordenador vinculado o un emparejamiento.

## Etiquetas

Escribe una etiqueta o elige una que la biblioteca ya tenga. Son tuyas, viven en este teléfono y aparecen como fichas en los filtros del feed. Una etiqueta admite hasta 40 caracteres, una actividad lleva hasta 20 y las mayúsculas no importan. Las etiquetas de intervals.icu no se leen como etiquetas.

{{walk activity-labels}}

Renombrar o quitar una etiqueta en toda la biblioteca solo es posible desde Veloq Connect, la página a la que llegas desde un ordenador. Mira [Connect](../../connect/).

## Exportar

Una actividad se puede guardar como:

| Formato | Necesita |
|---|---|
| GPX | un recorrido |
| FIT | un recorrido, muestras grabadas o series de fuerza |
| JSON, CSV | series de fuerza |

Un formato que la actividad no puede generar aparece en gris, con el motivo al lado.

{{walk activity-export}}

## Crear una sección

**Create section** pone la actividad en el mapa: toca donde empieza la sección, toca donde termina y guarda. Mira [rutas y secciones](../../routes-and-sections/).

## Ocultar del mapa de calor

Oculta una actividad del mapa de calor y se queda en tus listas, tus totales y tus secciones. Solo se deja fuera del resplandor. Ajustes, luego Mapas, lista lo que has ocultado, cada una con un botón para volver a mostrarla.

{{walk settings-maps}}

## Borrar

No hay borrado de una sola actividad en la app, ni a través de un ordenador vinculado. Lo que existe es ocultar una del mapa de calor, dejarla fuera de una ruta y borrar toda la biblioteca. Mira [borrar](../../backup-and-privacy/deleting/).
