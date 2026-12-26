---
title: Bloqueo de la app
description: Pedir tu rostro, tu huella o el código del teléfono cuando abres Veloq, y qué cubre y qué no.
sidebar:
  order: 10
translatedFrom: 5d68c35dbb147de0a785473d1eacc38f271d8732
claims:
  - says: App lock asks the phone's own unlock, and Veloq keeps no passcode of its own.
    proof: src/shared/app/deviceAuthentication.ts#appUnlock
  - says: Turning the lock on or off, or choosing a longer time away, asks for the unlock first, and a refusal changes nothing.
    proof: src/features/settings/components/AppLockSection.tsx#AppLockSection
  - says: The lock is a cover over the screens. The library file is plain SQLite and is not encrypted by the app.
    proof: modules/veloqrs/rust/veloqrs/Cargo.toml
  - says: The recorder is never covered, so a recording can be paused and saved while Veloq is locked.
    proof: src/shared/app/appLock.ts#lockCovers
  - says: A linked computer or browser can read while Veloq is locked, and cannot write until it is unlocked.
    proof: src/shared/app/appLock.ts#isFrontUnlocked
  - says: On Android 12 and older the lock blocks screenshots of Veloq while it is on.
    proof: modules/veloq-app-lock/android/src/main/java/com/veloq/applock/PictureRule.kt#pictureRule
  - says: With no screen lock set, the library and the recovery key are open to anyone holding the phone.
    proof: src/features/settings/hooks/useScreenLock.ts#useScreenLock
  - says: The storage note and the recovery key screen say whether the phone has a screen lock, and say nothing when the lock cannot be read.
    proof: src/features/settings/components/StorageStatsPanel.tsx#DeviceLockLine
---

El bloqueo de la app te pide tu rostro, tu huella o el código del teléfono cuando abres Veloq. Está desactivado hasta que lo actives, y nada en Veloq te lo pide.

## Activarlo

Abre **{{label settings.title}}**, luego **{{label appLock.settings.title}}** en **{{label settings.groupKeeps}}**. Activa **{{label appLock.settings.switch}}**.

{{walk settings-app-lock}}

Primero el teléfono confirma que eres tú. Desactivarlo, o elegir un tiempo de ausencia más largo, vuelve a pedirlo. Si lo rechazas, no cambia nada. Un teléfono sin bloqueo de pantalla no puede usarlo: configura primero un código, un PIN o un patrón.

Elige cuánto tiempo puede Veloq quedarse en segundo plano antes de volver a pedirlo: cada vez que vuelves, o después de 1, 5 o 15 minutos. Por defecto es 1 minuto. Cerrar la app siempre lo pide.

## Qué detiene

Alguien que tenga tu teléfono desbloqueado no puede mirar dentro de Veloq. Las pantallas se ocultan, y también la imagen de Veloq en el selector de apps.

## Qué no detiene

- **Los archivos.** Oculta pantallas. No cifra la biblioteca del teléfono.
- **La grabación.** El grabador nunca se cubre. Puedes pausar, detener y guardar una actividad sin desbloquear. Los ajustes de sensores y de almacenamiento sí siguen esperando.
- **Widgets y notificaciones.** Muestran lo que elegiste para ellos.
- **Computadoras y navegadores vinculados.** Todavía pueden leer. No pueden cambiar nada hasta que desbloquees Veloq.
- **Capturas de pantalla en Android 12 y anteriores.** Mientras el bloqueo está activo, el teléfono no puede tomarlas de Veloq. Las versiones más nuevas de Android no se ven afectadas.

## El bloqueo del teléfono y la biblioteca

Veloq no cifra el archivo de la biblioteca. El bloqueo de pantalla de tu teléfono es lo que la protege de cualquiera que lo recoja. La nota bajo la barra de almacenamiento en **{{label settings.storage}}** dice en qué caso estás.

Sin bloqueo de pantalla, cualquiera que tenga el teléfono puede abrir Veloq y leer la biblioteca. También puede mostrar la clave de recuperación, que no pide nada. Configura un código, un PIN o un patrón para evitarlo.

El bloqueo no detiene esto:

- **Un teléfono con root**, o software con el mismo acceso que Veloq.
- **Software que se ejecuta como Veloq.** Puede leer lo que Veloq puede leer.
- **Equipo especial**, usado en un teléfono desbloqueado desde su último reinicio.

## El bloqueo del propio iPhone

Un iPhone reciente también puede exigir Face ID para cualquier app, desde su pantalla de inicio. Ese bloqueo es aparte de este. También mantiene el contenido de la app fuera de las vistas previas de notificaciones, como describe la guía de Apple para [bloquear u ocultar una app](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios). El bloqueo de Veloq no toca las notificaciones.
