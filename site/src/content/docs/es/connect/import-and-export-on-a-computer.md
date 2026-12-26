---
title: Importar y exportar desde un ordenador
description: Suelta una carpeta de actividades antiguas en la página, o saca la biblioteca entera. El móvil hace el trabajo y tú lo confirmas.
sidebar:
  order: 4
translatedFrom: 862b802f6f46dc1721a68d8ff9ede853f85f5cda
claims:
  - says: Importing needs the import right, and a browser linked without it says so and does nothing on a drop.
    proof: src/i18n/locales/en-GB.json#noRightTitle
  - says: The page reads FIT, GPX and TCX files, folders of them, and every archive and compressed file the phone's import opens, and sends an export's CSV and JSON index files with the activities in its folder.
    proof: web/connect/importFiles.ts
  - says: A whole-library export dropped on the page is restored as one, as it is when picked on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#commit
  - says: The phone scans what was sent and shows a preview, and nothing is stored until the athlete confirms.
    proof: src/i18n/locales/en-GB.json#beforeStartBody
  - says: A transfer that breaks resumes where it stopped.
    proof: web/connect/upload.ts
  - says: A half-sent import is dropped after a day, and the phone keeps room free for itself.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#STALE_AFTER
  - says: An archive over the size cap is built and then refused, so a big library is exported in parts.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#MAX_BYTES
  - says: A sealed Veloq backup is not imported here; it is opened on the phone.
    proof: src/i18n/locales/en-GB.json#sealed
  - says: The open archive is not trimmed near home, and GPX and FIT files are trimmed as set on the phone.
    proof: web/connect/exportArchive.ts
  - says: The phone builds one export at a time for each device.
    proof: modules/veloqrs/rust/veloqrs/src/remote/export.rs
---

La página puede meter archivos en tu biblioteca y sacar la biblioteca fuera. El móvil se encarga de guardar y escribir. La página es donde eliges y vigilas.

Mantén Veloq abierto y en primer plano en el móvil durante todo el proceso, sea importar o exportar. Una transferencia es una escritura, y el móvil rechaza las escrituras cuando está bloqueado o en segundo plano.

## Importar

Abre **Biblioteca**, luego **Importar**, o suelta archivos en cualquier parte de la página.

{{walk connect-import}}

La página acepta archivos FIT, GPX y TCX, carpetas con ellos, y los mismos archivos comprimidos que abre el móvil (ZIP, 7z, TAR, gzip, bzip2, xz y Zstandard), incluida una exportación de otro servicio. En una carpeta se buscan los archivos de actividad que contenga, y las listas CSV y JSON que una exportación guarda junto a sus actividades viajan con ellas, así que cada actividad conserva el nombre que le dio la exportación. Una exportación de biblioteca de Veloq se restaura entera. Eso reemplaza los ajustes y los nombres del móvil, así que la vinculación necesita el permiso de editar además del de importar, y la restauración aparece como un solo cambio bajo el ordenador.

1. Suelta los archivos. Quedan en cola y todavía no se envía nada.
2. Pulsa **Iniciar**. La página comprueba qué archivos tiene ya el móvil y envía solo el resto.
3. El móvil los analiza y muestra lo que encontró: actividades nuevas, otras que complementan una actividad que ya tienes, otras que ya estaban, archivos sin actividad y archivos que no se pudieron leer. Un archivo que aparece dos veces en lo que soltaste cuenta una vez, y su segunda copia cuenta como copia, nunca como ya existente.
4. Lee la vista previa. Pulsa **Importar** para guardarlos, o sal y no se guarda nada.
5. El resultado lista cada archivo como guardado, guardado junto a un posible duplicado, archivo sin actividad o fallido con el motivo que da el móvil. Los archivos de monitorización y sueño de un reloj no contienen actividad, así que nunca se cuentan como fallos. **Abrir las actividades añadidas** te lleva a ellas.

Si el enlace se corta a medias, la transferencia continúa desde donde se detuvo. Una importación que quedó a medio enviar se descarta al cabo de un día.

### Cuando la página dice que no puede importar

Un navegador vinculado sin el permiso de importar muestra **{{label connectPage.import.noRightTitle}}**, y soltar archivos no hace nada.

{{walk connect-import-no-right}}

Los permisos se dan en el móvil cuando el navegador se vincula, así que vincúlalo de nuevo y permite las importaciones. Mira [vincular un ordenador](../linking-a-computer/).

### Lo que no entra por aquí

Una copia de seguridad sellada de Veloq restaura una biblioteca entera, así que se abre en el móvil, en Copia de seguridad y restauración, nunca aquí. Una sesión de fuerza entra por su cuenta, como entrenamiento guardado o como sesión terminada.

## Exportar

Abre **Biblioteca**, luego **Exportar**.

{{walk connect-export}}

Elige una forma:

| Forma | Qué contiene |
|---|---|
| **{{label connectPage.export.encrypted}}** | Los mismos objetos sellados que una copia de seguridad. Necesita tu clave de recuperación para abrirse. |
| **{{label connectPage.export.decrypted}}** | `library.json`, `record.json`, tablas y una carpeta por actividad con sus datos, su archivo FIT y el original. |
| **{{label connectPage.export.gpx}}** | Un archivo GPX por cada actividad que tiene trazado. |
| **{{label connectPage.export.fit}}** | Un archivo FIT por cada actividad que tiene muestras de datos. |
| **{{label connectPage.export.table}}** | Una fila por actividad, en CSV. |

Elige un periodo y los deportes, o llega desde una selección en Actividades para exportar solo esas. La página muestra el tamaño estimado. Pulsa **{{label connectPage.export.build}}** y elige dónde guardar.

Los archivos GPX y FIT omiten la parte de cada trazado cercana a tu casa, según lo configurado en el móvil. El archivo abierto no lo hace: contiene tus trazados sin recortar y la ubicación de tu casa, así que mantén ese archivo en privado. El [tema de copias de seguridad](../../backup-and-privacy/leaving-home-out/) explica cómo ajustar el radio.

### Límites que conviene conocer

Una exportación pesa como máximo {{fact import.exportMaxGiB}} GiB. Una biblioteca más grande se construye y luego se rechaza, así que expórtala por periodos y une las partes tú mismo. El móvil hace una sola exportación a la vez por cada dispositivo vinculado, y la rechaza cuando su propio almacenamiento está casi lleno.

Donde el navegador puede guardar directamente en disco, el archivo se escribe ahí en flujo. En los demás se mantiene primero en memoria, y puede que una biblioteca grande no quepa.
