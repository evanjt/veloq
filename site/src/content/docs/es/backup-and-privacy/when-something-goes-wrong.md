---
title: Cuando algo sale mal
description: Qué significa cada error de copia de seguridad o de restauración, y qué hacer con cada uno.
sidebar:
  order: 8
translatedFrom: 7b6635bd70463dba5a1b765c50c1e8dc372394dc
claims:
  - says: A failed backup says why on the Backup & restore screen, with the time of the last failed attempt.
    proof: src/features/settings/lib/backup/backupFailure.ts
  - says: A server that did not respond or could not be reached is tried again later.
    proof: src/i18n/locales/en-GB.json#backupFailedServer
  - says: A wrong key does not open a backup, and nothing is changed.
    proof: src/i18n/locales/en-GB.json#recoveryKeyWrong
  - says: A destination that has not answered for three days is named on the Backup & restore screen with the day it last answered.
    proof: src/features/settings/components/BackupStatusLine.tsx
---

Abre **{{label backup.title}}**. Un fallo aparece en el destino que falló, con el día del último intento.

{{walk settings-backup}}

## Las copias están en pausa

**{{label backup.pausedForKey}}.** Abre [la clave de recuperación](../recovery-key/) y guárdala.

## Un destino se rechaza

- **El servidor rechazó tu usuario o contraseña.** Edita el destino y prueba la conexión otra vez.
- **El servidor no encontró la carpeta de copias.** La dirección del servidor está mal. Revísala.
- **El servidor se quedó sin espacio.** Libera algo, o elige otro destino.
- **Google Drive necesita que inicies sesión de nuevo.** Toca **{{label backup.carrierGoogleDriveSignIn}}** junto a Google Drive.
- **Veloq ya no puede llegar a la carpeta de copias.** Elige la carpeta otra vez.
- **Veloq no pudo escribir la copia en este teléfono.** El teléfono está lleno. Libera almacenamiento y luego haz la copia.

## Lo intentará de nuevo

**El servidor no respondió** y **Veloq no pudo llegar al servidor** no son culpa tuya y no necesitan nada de ti. Veloq lo intenta más tarde. Lo mismo vale para una copia que escribió pero no pudo volver a leer para comprobarla.

Una caída corta no se muestra. Si un destino lleva tres días o más sin responder, la pantalla Backup & restore lo nombra en una línea aparte con el día en que respondió por última vez, y el fallo aparece en ese destino. La línea de arriba nombra solo los lugares que tienen la copia más reciente. Cuando el destino vuelve a responder, su línea y el fallo desaparecen. La fila de copias en la pantalla de tareas en segundo plano da la misma respuesta: espera mientras se debe una copia y solo te necesita por un fallo que esta pantalla nombre.

## Una restauración no se completó

- **Esa clave no abre esta copia.** La clave que escribiste no es la que la selló. Si cambiaste la clave, la copia puede ser de antes. Prueba con la anterior.
- **Esta copia pertenece a otra cuenta.** Inicia sesión en esa cuenta para restaurarla.
- **El archivo de copia está vacío o falta.** El archivo no llegó completo. Vuelve a traerlo.

Nada de una restauración que se detuvo se aplica. Se reanuda sola en el próximo arranque, o puedes **{{label backup.discardImport}}** y tu biblioteca se queda como está.
