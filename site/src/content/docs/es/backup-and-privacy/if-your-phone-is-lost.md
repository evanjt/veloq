---
title: Si pierdes el teléfono
description: Qué cortar, y en qué orden, cuando se pierde o te roban un teléfono con tu biblioteca.
sidebar:
  order: 9
translatedFrom: 2c85a7474d4ba052aa2a597688cc562942ffee26
claims:
  - says: Nobody can reach into a lost phone from outside, Veloq included.
    proof: site/static/privacy/index.html
  - says: Find My and Find My Device are the platform's own services. Erasing the phone removes Veloq and the library on it.
    proof: site/static/privacy/index.html
  - says: Removing Veloq in intervals.icu settings stops the phone reading your account, and does not delete your activities there.
    proof: site/static/privacy/index.html
  - says: The WebDAV login for automatic backup is kept on the phone, so a new password stops it writing there.
    proof: src/features/settings/lib/autobackup/backends/webdavBackend.ts
  - says: Removing Veloq at Google gives back the Drive access automatic backup uses. Backups already written stay in Drive.
    proof: src/features/settings/lib/autobackup/backends/googleDriveBackend.ts#forgetGoogleDrive
  - says: A Garmin Personal key signs the phone in to Garmin, and is deleted at Garmin.
    proof: src/features/auth/lib/garminSignIn.ts
  - says: A computer linked to the phone stays linked until it is unlinked on that computer.
    proof: web/connect/UnlinkDialog.tsx
  - says: A restore brings back the library from a destination you set up, or from a backup file.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: Changing the recovery key keeps the old key in use until the new one is saved.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A file exported or copied before the change still opens with the old key.
    proof: src/i18n/locales/en-GB.json#recoveryKeyChangeMessage
  - says: A lost recovery key leaves nobody able to open the backups it sealed, Veloq included.
    proof: src/i18n/locales/en-GB.json#recoveryKeyLostFinal
  - says: On a first launch, Start without it begins an empty library, and activities come back from the sources you connect.
    proof: src/i18n/locales/en-GB.json#recoveryKeyStartWithoutNote
---

Haz esto en orden. Cada paso cierra un sitio al que el teléfono perdido todavía puede llegar. El teléfono va primero, porque solo la plataforma puede alcanzarlo.

## En orden

1. **Bloquea o borra el teléfono.** Usa Buscar en un iPhone, o Encontrar mi dispositivo en Android. Borrar el teléfono elimina Veloq y la biblioteca que contiene.
2. **Quita Veloq en los ajustes de intervals.icu.** El teléfono puede leer tu cuenta hasta que lo hagas. Tus actividades se quedan en intervals.icu, intactas.
3. **Cambia la contraseña de tu servidor WebDAV.** Sáltate este paso si no hiciste copias en un servidor WebDAV. La copia automática guarda el inicio de sesión en el teléfono.
4. **Quita Veloq de tu cuenta de Google.** Sáltate este paso si no hiciste copias en Google Drive. Las copias ya escritas se quedan en tu Drive hasta que las borres.
5. **Borra la clave de Garmin en Garmin.** Sáltate este paso si no iniciaste sesión en Garmin con una clave. La clave se guarda en el teléfono.
6. **Desvincula el teléfono antiguo en cada ordenador.** Abre la lista de dispositivos en [Connect](../../connect/linking-a-computer/) en cada ordenador que estuviera vinculado, y desvincula ahí el teléfono.
7. **Restaura en el teléfono nuevo.** Inicia sesión y sigue [Pasar a otro teléfono](../moving-phones/). Restaura cuando el teléfono perdido ya no pueda escribir en tu copia de seguridad.
8. **Cambia la clave de recuperación si estaba guardada en el teléfono perdido.** Crea una clave nueva después de la restauración. Las copias siguen usando la clave anterior hasta que guardes la nueva. Un archivo que exportaste o copiaste a otro sitio sigue abriéndose con la clave anterior.

## Lo que no se puede deshacer

Nadie puede meterse desde fuera en un teléfono perdido. Veloq no puede borrarlo, bloquearlo ni detenerlo desde aquí. Los pasos anteriores cierran lo que el teléfono puede alcanzar. No quitan lo que el teléfono ya contiene.

Si la clave de recuperación estaba solo en el teléfono perdido, nadie puede abrir las copias que selló. Veloq tampoco.

## Empezar sin la clave

En un teléfono nuevo, Veloq pide la clave de recuperación cuando encuentra una copia sellada. Si no tienes la clave, elige **I don't have this key** y luego **Start without it**. Veloq empieza con una biblioteca vacía y no se borra nada. Las actividades vuelven desde intervals.icu y las otras fuentes que conectes. Las ediciones, los nombres de sección y los ajustes que solo guardaba esa copia no vuelven. La copia se queda donde está, así que una clave encontrada más tarde aún puede abrirla desde Ajustes.
