---
title: Copia de seguridad y privacidad en cinco minutos
description: Dónde vive la copia de seguridad en la app, la clave de recuperación que pide primero y adónde va una copia.
sidebar:
  order: 2
translatedFrom: 7d53679b204c099f96cdbd6fec85e62533eaaa12
claims:
  - says: A backup runs each day after sync when Automatic backup is on.
    proof: src/i18n/locales/en-GB.json#autoBackupScope
  - says: Backups wait until the recovery key is saved, and the screen leads with Save recovery key until it is. Exports do not wait.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Backup can go to this device, a folder, a WebDAV or Nextcloud server, and Google Drive; iPhones also offer iCloud Drive.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: On an iPhone the device copy comes back on a new phone from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android the device copy is off until you turn it on, and then it is kept in Documents/Veloq unless you pick another folder.
    proof: src/shared/native/backupFolder.ts#SHARED_BACKUP_FOLDER
  - says: Under Catching up, the screen says why the original files download, a few at a time in the background, and that nothing else waits for them.
    proof: src/features/settings/components/backup/CatchUpSection.tsx
---

Abre **{{label backup.title}}** en Ajustes.

{{walk settings-backup}}

## Lo primero que pide

Una instalación nueva muestra **{{label backup.pausedForKeyAction}}** y te dice que las copias esperan hasta que lo hagas. No es una insistencia sin sentido. Cada copia se sella con una clave de recuperación, y una copia que no puedes abrir no es una copia. Guarda la clave una vez y la copia en espera se ejecuta. Una exportación que hagas antes es un archivo que eliges tú, y solo su forma cifrada necesita la clave. [La clave de recuperación](../recovery-key/) explica cómo.

## Luego, actívala

**{{label backup.autoBackup}}** hace una copia cada día después de sincronizar. Los nombres de tus secciones, tus ediciones y tus ajustes siempre van incluidos. Los archivos de actividad, los flujos de datos y el bienestar son opciones aparte en **{{label backup.sectionDestinations}}**.

{{walk backup-destinations}}

Una copia va solo adonde tú la dirijas: este dispositivo, una carpeta, un servidor WebDAV o Nextcloud, o Google Drive. En un iPhone también está iCloud Drive, solo para nombres, secciones y ajustes, porque Apple no permite datos de salud y fitness en iCloud.

La copia en el dispositivo es la que hay que recordar. En un iPhone se guarda dentro de la app, así que desinstalar Veloq la borra, y lo que la lleva a un iPhone nuevo es la copia propia del iPhone. En Android está desactivada hasta que la actives, y entonces va por defecto a Documents/Veloq, lo que sobrevive a una desinstalación pero no a perder el móvil, y nada de un móvil Android pasa a uno nuevo. Una carpeta, un servidor o Drive es lo que sobrevive a perder el móvil, así que añade uno. Drive solo existe en Android y sus copias no se pueden restaurar en un iPhone, así que elige una carpeta o un servidor si puedes cambiar de plataforma.

## Ponerse al día

Desde la versión 0.5, Veloq guarda en tu teléfono el archivo original de cada actividad, para que tu biblioteca sea tuya y puedas respaldarla. Mientras aún se deben archivos, **{{label backup.catchUpTitle}}** lo dice y da el ritmo. Llegan de a pocos en segundo plano, y nada más espera por ellos.

## Dos cosas que conviene hacer primero

1. Guarda la clave de recuperación.
2. Añade un destino que no sea el móvil.

## Cuando algo se ve mal

Una copia que falla dice por qué en esta pantalla. [Cuando algo sale mal](../when-something-goes-wrong/) explica cada mensaje.
