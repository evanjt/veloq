---
title: Dejar tu casa fuera
description: Cómo mantener el inicio y el final de tus actividades, donde vives, fuera de un trazado compartido.
sidebar:
  order: 6
translatedFrom: 87ebba184ddbac39fc38a5dde9823dffbc2790e3
claims:
  - says: With a home set and a radius, GPX and FIT files leave out every part of each track inside a displaced circle that holds the radius around home, and only the exported copy is shortened.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: A library export of GPX or FIT files is trimmed the same way as a single share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is
  - says: The decrypted and encrypted library exports are complete copies that keep the home location.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius
  - says: No backup carries the home coordinates; a backup carries a marker that a home was chosen, and the restore asks for it again.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#home_as_marker
  - says: A home that was chosen and is not held trims around where each track starts and stops.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: With no radius chosen yet, each activity file leaves out its start and end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export/privacy.rs#UNANSWERED_RADIUS_M
---

Una actividad que empieza en tu puerta muestra tu puerta. Si compartes el trazado o publicas el archivo, ahí es donde vives.

## Configurarlo

En **{{label backup.sectionExport}}**, abre **{{label settings.exportPrivacyRowTitle}}**.

{{walk backup-export}}

Veloq mira dónde empiezan la mayoría de tus actividades. Si un lugar destaca, te lo ofrece, y **{{label settings.exportPrivacyConfirm}}** lo toma como casa. O toca el mapa para poner la casa donde corresponde. Luego elige un radio. Veloq te dice a cuántas de tus actividades acorta antes de que confíes en él.

{{walk backup-export-home}}

Con **{{label settings.exportPrivacyTitle}}** activado, los archivos GPX y FIT omiten toda parte de un trazado que caiga dentro de un círculo alrededor de tu casa, esté donde esté en la actividad. Ese círculo no está centrado en tu puerta: está desplazado entre un tercio y la mitad del radio y es más ancho en la misma medida, de modo que el radio que elegiste siempre queda dentro y los archivos compartidos con el tiempo no delatan dónde está tu casa. El desplazamiento lo fija un secreto guardado en el dispositivo y cambia cuando mueves la casa. El mapa muestra este círculo, y el recuento de actividades acortadas se calcula con él, incluidas las actividades que pasan por casa a mitad de camino. Solo se acorta la copia exportada. Nada de tu biblioteca cambia, y tus secciones y tiempos se miden sobre los trazados completos.

## Omitir el inicio y el final sin una casa

La primera vez que compartes una actividad, Veloq pregunta si quieres omitir el inicio y el final. Si lo eliges, cada archivo omite los primeros y los últimos 250 m del trazado y no se fija ninguna casa. **{{label settings.exportPrivacyRowTitle}}** pasa entonces a decir que el inicio y el final se omiten, y **{{label settings.exportPrivacyTitle}}** queda activado. Desactívalo para compartir archivos completos, sin necesidad de casa. Si más tarde fijas una casa, se recorta alrededor de ella. Si aún no has elegido, cada archivo de actividad omite su inicio y su final hasta que lo hagas, y la hoja lo indica. <!-- figure: the 250 m radius, UNANSWERED_RADIUS_M in persistence/export.rs -->

## Qué cubre

- Archivos GPX y FIT, tanto si compartes una actividad como si exportas muchas.
- Los mismos archivos hechos desde la página de Connect, que en su página de Exportar indica si hay un recorte configurado.

## Qué no cubre

- La exportación cifrada y la exportación descifrada son copias completas. Conservan la ubicación de tu casa y tus trazados completos, porque sirven para mover o guardar tu biblioteca, no para compartir.
- Una copia de seguridad. Nunca contiene las coordenadas de tu casa. Solo guarda una nota de que elegiste una, y tras una restauración Veloq te pide que la fijes de nuevo.

## Cuando una actividad es demasiado corta para compartir

Si el recorte deja muy poco del trazado, Veloq dice que no queda nada que exportar en lugar de escribir un archivo.
