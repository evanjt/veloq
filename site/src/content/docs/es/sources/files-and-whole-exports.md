---
title: Archivos y exportaciones completas
description: Traer a Veloq archivos de actividad, carpetas, archivos comprimidos y una exportación completa de cuenta, y qué se omite.
sidebar:
  order: 1
translatedFrom: 5e586a16e1b3ce2e1c975c3f46b2c30e60c43704
claims:
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: One pick takes files and archives together, and the picker, a file shared into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
  - says: The import screen is reached from Settings, under the group that keeps your data, and says files already in the library are skipped.
    proof: src/features/settings/components/ImportCollection.tsx
  - says: The screen has a guide to getting a whole history, with a row per service, from an account export that holds activities and any wellness days in one file, which arrives as a zip to save on the phone and choose.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: Several zips can be chosen at once.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

Los archivos son la única fuente que no necesita una cuenta. Traes lo que ya tienes y Veloq lo lee en la biblioteca del teléfono.

## Qué lee

**{{label importCollection.chooseFiles}}** acepta archivos FIT, GPX y TCX, cada uno también en gzip, y archivos comprimidos con ellos, en una sola selección. **{{label importCollection.chooseFolder}}** acepta una carpeta entera. Los archivos que ya están en la biblioteca se omiten, así que elegir la misma carpeta otra vez solo añade lo nuevo.

{{walk settings-import}}

La pantalla está en Ajustes, en el grupo **{{label settings.groupKeeps}}**, y se abre como **{{label importCollection.title}}**. Un archivo compartido con Veloq desde otra app, o abierto en él, sigue el mismo camino. Los archivos copiados de un reloj Garmin con cable siguen también el mismo camino: mira [Un reloj Garmin con cable](../garmin-watch-cable/).

## Una exportación completa de cuenta

Una exportación de un servicio de cuentas contiene tus actividades, y a veces tu bienestar diario, en un solo archivo. Pídesela al servicio, desde su página de privacidad o de datos. Llega como un correo con un zip: guarda el zip en el teléfono y elígelo aquí. Se pueden elegir varios zips a la vez. **{{label importCollection.guideTitle}}**, en la misma pantalla, tiene una fila por servicio, **{{label importCollection.guideActivitiesTitle}}** y **{{label importCollection.guideDeviceTitle}}**, que dice dónde pedirla.

Antes de guardar nada, la pantalla muestra lo que encontró: cuántas actividades son nuevas, cuántas coinciden con una que ya tienes y solo rellenan lo que le falta, y las que no pudo leer.

## Lo que no hace

Los archivos traen actividades, y bienestar cuando la exportación lo incluye. No traen calendario, ni cifras de forma física, ni alertas, porque nada alimenta la biblioteca después de la importación. Cómo se ordena cada fuente cuando dos dan la misma cifra está en [qué cifra gana](../advanced/which-figure-wins/), y cómo se leen los archivos está en [archivos que Veloq lee y escribe](../../data/advanced/file-formats/).
