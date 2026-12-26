---
title: Cambiar de teléfono
description: Qué llevarte al teléfono nuevo y cómo restaurar tu biblioteca en él.
sidebar:
  order: 4
translatedFrom: c0571691edff3f46b3a7d968af8dfe51dcf08441
claims:
  - says: On a signed-in library with no activities, a found backup is offered once, and is never applied before it shows which one it is and when it was written.
    proof: src/features/settings/lib/backup/restorePrompt.ts#restorePromptDue
  - says: A sealed record from another library on the phone holds backups until you restore it or replace it, and is never offered on the feed.
    proof: src/features/settings/lib/backup/foreignRecord.ts
  - says: Restoring replaces settings and section names with the backup's.
    proof: src/i18n/locales/en-GB.json#restoreInfo
  - says: A backup can be opened from a file with Import backup.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: The device copy is not listed in Find backups.
    proof: src/i18n/locales/en-GB.json#noBrowsableDestination
  - says: On a new iPhone the device copy comes back from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android nothing on the phone moves to a new one, since Android's own backup is off for Veloq.
    proof: src/plugins/with-android-backup.js#configureManifest
  - says: Each phone keeps its own library, so names and sections changed on one phone do not reach another.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/naming.rs#set_section_name
  - says: Activities arrive on each phone by sync from the services you connect.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_activities_window
  - says: Google Drive backups restore on Android only, so a folder or server is the way back on an iPhone.
    proof: src/i18n/locales/en-GB.json#carrierGoogleDriveDescription
---

Necesitas dos cosas en el teléfono nuevo: tu inicio de sesión y la clave de recuperación. Saca la clave antes de borrar el teléfono viejo.

## La forma fácil

Inicia sesión en el teléfono nuevo, o empieza sin cuenta. Si Veloq encuentra una copia de seguridad, una tarjeta en el feed lo avisa y muestra cuándo se escribió. No se aplica nada hasta que digas que sí. Si dices que no, puedes restaurar cuando quieras desde **{{label backup.title}}**.

Si la copia está sellada, Veloq pide la clave de recuperación. Escríbela con o sin los espacios.

## Restaurar a mano

Abre **{{label backup.sectionRestore}}**.

{{walk backup-restore}}

- **{{label backup.importBackup}}** abre un archivo de copia que guardaste.
- **{{label backup.history}}** lista las copias de cada destino que configuraste. Primero configura el mismo lugar en el teléfono nuevo y luego toca **{{label backup.restoreFromDestination}}**.

La copia del dispositivo no aparece en esa lista. En un iPhone vuelve sola, en un teléfono nuevo, desde la copia del propio iPhone. En Android nada del teléfono pasa a uno nuevo, así que añade una carpeta, un servidor o Google Drive. Para restaurar en un teléfono que ya tiene una biblioteca, añade una carpeta o un servidor e importa desde ahí.

Google Drive se ofrece solo en Android, y sus copias están en una carpeta que solo Veloq puede abrir. No se pueden restaurar en un iPhone. Si es posible que pases de Android a un iPhone, añade una carpeta o un servidor además de Drive. Tus actividades igual se sincronizan de nuevo desde intervals.icu o Garmin.

## Qué vuelve

Restaurar reemplaza tus ajustes y los nombres de tus secciones por los de la copia. Tus actividades vuelven desde donde vinieron, intervals.icu o Garmin, a medida que se sincronizan de nuevo, y los nombres de tus secciones las encuentran cuando llegan. Las actividades que ninguna fuente conectada tiene están en la copia solo si activaste los datos de actividad en **{{label backup.sectionDestinations}}**.

Cada teléfono tiene su propia biblioteca. Los nombres, las secciones, las etiquetas y los levantamientos vinculados que cambies en un teléfono no llegan al otro. Las actividades sí, a través de los servicios que conectes.

## Una copia de otra biblioteca en el teléfono

Si el teléfono ya tiene una copia escrita bajo otra biblioteca, Veloq deja de escribir sus propias copias para no sobrescribirla. Nunca ofrece esa copia en el feed de una biblioteca en uso. Abre **{{label backup.title}}** y el registro aparece con el nombre **{{label backup.foreignRecordTitle}}**. **{{label backup.foreignRecordRestore}}** abre ese registro y pregunta antes de reemplazar nada. **{{label backup.foreignRecordReplace}}** pregunta una vez más y luego deja que la próxima copia lo sobrescriba.

## Una cosa que no se lleva

Una copia nunca guarda la ubicación de tu casa. Después de restaurar, Veloq te avisa de que la casa se dejó fuera y te ofrece **{{label backup.setExportHome}}**. Hasta que la vuelvas a fijar, las exportaciones omiten el inicio y el final de cada actividad. [Dejar tu casa fuera](../leaving-home-out/) explica por qué.
