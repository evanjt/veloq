---
title: Arreglar una sección
description: Renombrar, recortar, fusionar, desactivar, y qué le hace cada cosa a tus tiempos.
sidebar:
  order: 4
translatedFrom: 38f29ebf0dd98d60d80d7466f86eb6b36bf12b6c
claims:
  - says: A trim must keep at least five points of the section's line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing.rs#trimmed_line
  - says: A merge rebuilds the kept section's passes against its own line over the activities of both sections.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs
  - says: A merge can leave out activities that never pass over the kept line, and the preview lists them before anything is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs#merge_preview
  - says: A section can be switched off and back on.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing/enabled.rs
  - says: Finding sections again leaves trimmed, accepted and switched-off sections as they are.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/mod.rs#is_user_defined
---

La detección acierta con la mayoría de las secciones y falla con unas pocas. Cada arreglo de abajo es tuyo para hacerlo y tuyo para deshacerlo.

## Renombrar

Toca **{{label sections.renameTitle}}** y escribe un nombre que reconozcas.

{{walk section-rename}}

## Recortar

Arrastra los tiradores de inicio y de final para cortar la sección donde quieras. Un recorte tiene que conservar al menos {{fact sections.minTrimPoints}} puntos de la línea, o se rechaza. Una sección recortada es un tramo de camino distinto, así que sus tiempos se miden sobre la línea nueva.

{{walk section-trim}}

## Fusionar

Dos secciones que en realidad son un mismo camino se pueden unir. Cuando una sección tiene otra parecida cerca, su página muestra un aviso que lo dice. Toca el aviso y se abre la hoja **{{label sections.mergeSections}}**. Elige la otra sección. Veloq reconstruye la sección que se conserva sobre las actividades de ambas.

{{gallery merge-confirm candidates}}

Antes de escribir nada, la vista previa lista las actividades que una fusión dejaría fuera. Son actividades sin ningún paso por la línea que se conserva. La actividad sigue en tu biblioteca. Solo que no cuenta en esa sección.

## Desactivar

Una sección que no quieres se puede desactivar, y volver a activar más tarde. Abre el menú de la sección y elige **{{label sections.removeSection}}**.

{{walk section-switch-off}}

## Cuando un arreglo no se mantiene

Volver a buscar secciones es una acción aparte, **{{label settings.reanalyzeSections}}**. Deja en paz las secciones que has recortado o desactivado.

{{walk detection-rescan}}
